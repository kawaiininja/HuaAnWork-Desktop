/**
 * 前台窗口 FFI 探针（零 `'electron'` 导入；仅复用既有 `koffi@3.1.5`）。
 *
 * 不调用 `osascript`（避免 Automation TCC 弹窗），不触发任何权限申请。
 * Windows 侧 UIPI 拦截与标题不可读一律静默返回 `uipi-skipped`（不携带进程名放行）；
 * macOS 侧每次查询在 `finally` 释放全部临时 CF/AX/CG 句柄，`dispose()` 释放模块级句柄。
 * macOS 以权限级 AX 查询为主；`AXFocusedApplication` 失败（含默认 Chromium/Electron 未启用
 * renderer accessibility 时返回的 `-25212 = kAXErrorNoValue`）时回退到
 * `CGWindowListCopyWindowInfo`（屏上、前到后、首个 layer-0 窗口）取得最前窗口 owner PID 与名称，
 * 再通过直接按 PID 创建的 `AXUIElementCreateApplication` 读取该应用 `AXFocusedWindow` 的 `AXTitle`
 * 作为窗口标题（同样不弹 TCC 弹窗）。不使用 `kCGWindowName`：实测默认 Chromium 的 CG 窗口名只有
 * 页面标题（如 `文档.txt`），不含 `（无痕）`/`InPrivate` 等完整窗口标题后缀，单独采用会绕过敏感
 * 标题检测；直接应用 AX 标题则与系统窗口标题一致（如 `文档.txt - Google Chrome for Testing（无痕）`）。
 * 回退结果与 AX 结果经过同一脱敏/黑名单路径；若无法取得非空直接 AX 窗口标题，则 fail-closed
 * 返回 `unavailable`，绝不产出可绕过敏感标题检测的结果。
 */

import { createRequire } from 'node:module'
import { win32 } from 'node:path'
import { isSensitiveOsAppName } from './sanitizer.ts'

export type ForegroundWindowResult =
  | { kind: 'ok'; pid: number; appName: string; title: string }
  | { kind: 'uipi-skipped' }
  | { kind: 'unavailable' }

export type ForegroundWindowProbe = { query(): ForegroundWindowResult; dispose(): void }

export type ForegroundLibrary = { func(definition: string): (...args: any[]) => any }

export type LoadForegroundLibrary = (name: string) => ForegroundLibrary

export type ForegroundWindowProbeOptions = {
  platform?: NodeJS.Platform
  customProbe?: ForegroundWindowProbe
  /** 可注入动态库加载桩，便于跨平台无原生环境测试 Win32 / macOS FFI 逻辑。 */
  loadLibrary?: LoadForegroundLibrary
}

// 使用 PROCESS_QUERY_INFORMATION (0x0400) 而非 PROCESS_QUERY_LIMITED_INFORMATION (0x1000)，
// 确保对更高完整性级别（管理员提权）进程稳定返回 NULL / ERROR_ACCESS_DENIED，触发静默跳过。
const PROCESS_QUERY_INFORMATION = 0x0400
// Win32 GetWindowTextW 缓冲上限（含 NUL）：4096 UTF-16 码元覆盖常见浏览器完整标题（含末尾无痕后缀）；
// 返回长度 >= 上限 - 1 视为潜在截断并 fail-closed，零新增 FFI 符号、无 length→text TOCTOU。
const WIN32_TITLE_MAX_CHARS = 4096
const K_CF_STRING_ENCODING_UTF8 = 0x08000100
// kAXErrorCannotComplete: AX server cold-start returns this until WindowServer state is warmed.
const K_AX_ERROR_CANNOT_COMPLETE = -25204
const K_CG_WINDOW_LIST_OPTION_ON_SCREEN_ONLY = 1
const K_CG_NULL_WINDOW_ID = 0
// CFNumberType: kCFNumberSInt32Type = 3（PID 与 window layer 均在 int32 范围）。
const K_CF_NUMBER_SINT32_TYPE = 3
const CG_WINDOW_OWNER_PID_KEY = 'kCGWindowOwnerPID'
const CG_WINDOW_OWNER_NAME_KEY = 'kCGWindowOwnerName'
const CG_WINDOW_LAYER_KEY = 'kCGWindowLayer'

const defaultLoadLibrary: LoadForegroundLibrary = (name) => {
  const koffi = createRequire(import.meta.url)('koffi') as typeof import('koffi').default
  return koffi.load(name)
}

function decodeUtf16Le(buf: Buffer, codeUnits: number): string {
  const len = Math.max(0, Math.min(codeUnits, buf.length >> 1))
  return buf.subarray(0, len * 2).toString('utf16le').replace(/\0+$/, '')
}

function createWin32Probe(loadLibrary: LoadForegroundLibrary): ForegroundWindowProbe {
  const user32 = loadLibrary('user32.dll')
  const kernel32 = loadLibrary('kernel32.dll')
  const getForegroundWindow = user32.func('void * __stdcall GetForegroundWindow()')
  const getWindowTextW = user32.func('int __stdcall GetWindowTextW(void *, uint16 *, int)')
  const getWindowThreadProcessId = user32.func(
    'uint32 __stdcall GetWindowThreadProcessId(void *, _Out_ uint32 *)',
  )
  const openProcess = kernel32.func('void * __stdcall OpenProcess(uint32, int, uint32)')
  const queryFullProcessImageNameW = kernel32.func(
    'int __stdcall QueryFullProcessImageNameW(void *, uint32, uint16 *, _Inout_ uint32 *)',
  )
  const closeHandle = kernel32.func('int __stdcall CloseHandle(void *)')

  return {
    query(): ForegroundWindowResult {
      try {
        const hwnd = getForegroundWindow()
        if (!hwnd) return { kind: 'unavailable' }
        const pidOut = [0]
        getWindowThreadProcessId(hwnd, pidOut)
        const pid = pidOut[0] ?? 0
        if (!Number.isFinite(pid) || pid <= 0) return { kind: 'unavailable' }

        const hProc = openProcess(PROCESS_QUERY_INFORMATION, 0, pid)
        if (!hProc) {
          // 受 Windows UIPI 保护（如管理员提权窗口）：静默跳过，不弹 UAC、不抛错。
          return { kind: 'uipi-skipped' }
        }
        try {
          const titleBuf = Buffer.alloc(WIN32_TITLE_MAX_CHARS * 2)
          const titleLen = getWindowTextW(hwnd, titleBuf, WIN32_TITLE_MAX_CHARS)
          if (titleLen <= 0) {
            // 标题不可读同样按 UIPI/受保护窗口静默跳过，避免泄露提权窗口进程名。
            return { kind: 'uipi-skipped' }
          }
          if (titleLen >= WIN32_TITLE_MAX_CHARS - 1) {
            // 标题达到缓冲上限时可能已截断末尾无痕/隐私标记：与 macOS A4 同口径 fail-closed。
            return { kind: 'unavailable' }
          }
          const pathBuf = Buffer.alloc(1024 * 2)
          const sizeOut = [1024]
          const ok = queryFullProcessImageNameW(hProc, 0, pathBuf, sizeOut)
          if (!ok) return { kind: 'uipi-skipped' }
          const fullPath = decodeUtf16Le(pathBuf, sizeOut[0] ?? 0)
          // 统一用 win32.basename，兼容 Windows 反斜杠路径与跨平台测试桩路径。
          // 隐私不变量：路径无文件名或进程名为空时无法套用敏感应用黑名单，fail-closed，绝不回落 'unknown'。
          const trimmedPath = fullPath.trim()
          const appName =
            trimmedPath.length === 0 || /[\\/]$/u.test(trimmedPath)
              ? ''
              : win32.basename(trimmedPath).replace(/\.exe$/i, '').trim()
          if (appName.length === 0) return { kind: 'unavailable' }
          const title = decodeUtf16Le(titleBuf, titleLen)
          // 隐私不变量：纯空白标题无法做敏感标题检测，与 macOS 同口径 fail-closed。
          if (title.trim().length === 0) return { kind: 'unavailable' }
          return { kind: 'ok', pid, appName, title }
        } finally {
          closeHandle(hProc)
        }
      } catch {
        return { kind: 'unavailable' }
      }
    },
    dispose() {
      // Win32 无模块级持久句柄。
    },
  }
}

function createDarwinProbe(loadLibrary: LoadForegroundLibrary): ForegroundWindowProbe {
  const ax = loadLibrary('/System/Library/Frameworks/ApplicationServices.framework/ApplicationServices')
  const cf = loadLibrary('/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation')
  const axCreateSystemWide = ax.func('void *AXUIElementCreateSystemWide()')
  const axCopyAttributeValue = ax.func(
    'int32 AXUIElementCopyAttributeValue(void *, void *, _Out_ void **)',
  )
  const axGetPid = ax.func('int32 AXUIElementGetPid(void *, _Out_ int32 *)')
  const axSetMessagingTimeout = ax.func('int32 AXUIElementSetMessagingTimeout(void *, float)')
  const cfStringCreate = cf.func('void *CFStringCreateWithCString(void *, const char *, uint32)')
  const cfStringGetCString = cf.func('bool CFStringGetCString(void *, uint8 *, long, uint32)')
  const cfGetTypeID = cf.func('uint64 CFGetTypeID(void *)')
  const cfStringGetTypeID = cf.func('uint64 CFStringGetTypeID()')
  const cfRelease = cf.func('void CFRelease(void *)')

  const stringTypeId = cfStringGetTypeID()
  let systemWide: unknown = axCreateSystemWide()
  // 约束本进程 AX 消息等待上限（0.2 s）：系统级元素设置对本进程所有 AX 消息生效，避免前台应用无响应时
  // 默认长超时击穿 150 ms 停机预算。尽力而为：FFI 异常不阻塞探针构建（supervisor 仅 SIGTERM，无 SIGKILL）。
  try { if (systemWide) axSetMessagingTimeout(systemWide, 0.2) } catch { /* ignore */ }
  let attrFocusedApp: unknown = cfStringCreate(null, 'AXFocusedApplication', K_CF_STRING_ENCODING_UTF8)
  let attrFocusedWindow: unknown = cfStringCreate(null, 'AXFocusedWindow', K_CF_STRING_ENCODING_UTF8)
  let attrTitle: unknown = cfStringCreate(null, 'AXTitle', K_CF_STRING_ENCODING_UTF8)
  let disposed = false
  let warmUpDone = false
  let cgWindowListCopyWindowInfo: ((option: number, relativeToWindow: number) => unknown) | undefined
  // 回退路径的 CoreFoundation 容器访问函数惰性绑定：AX 主路径正常时不额外加载（不触碰 TCC/新符号）。
  type CgFallbackApi = {
    copyWindowInfo(option: number, relativeToWindow: number): unknown
    arrayCount(array: unknown): number
    arrayValueAtIndex(array: unknown, index: number): unknown
    dictionaryGetValue(dictionary: unknown, key: unknown): unknown
    numberGetSInt32(numberRef: unknown, out: Buffer): boolean
  }
  let cgFallbackApi: CgFallbackApi | undefined
  let axCreateApplication: ((pid: number) => unknown) | undefined
  let cgKeyOwnerPid: unknown = null
  let cgKeyOwnerName: unknown = null
  let cgKeyWindowLayer: unknown = null

  const safeRelease = (ref: unknown): void => {
    if (!ref) return
    try { cfRelease(ref) } catch { /* 单个句柄释放异常不能阻塞其余句柄释放 */ }
  }

  const loadCgWindowListCopyWindowInfo = (): ((option: number, relativeToWindow: number) => unknown) => {
    const existing = cgWindowListCopyWindowInfo
    if (existing) return existing
    const cg = loadLibrary('/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics')
    const fn = cg.func('void *CGWindowListCopyWindowInfo(uint32, uint32)') as (
      option: number,
      relativeToWindow: number,
    ) => unknown
    cgWindowListCopyWindowInfo = fn
    return fn
  }

  // 冷启动预热：进程内首次 AXFocusedApplication 返回 -25204 时调用一次 CGWindowListCopyWindowInfo，
  // 唤醒 WindowServer/AX 会话状态后立即 CFRelease 返回的 CFArray，再重试一次 AX 查询。
  // 不在 worker 外部靠运气调用；预热与重试全程在 query 的 try/catch 与句柄 finally 释放内完成。
  const warmUpWindowServer = (): void => {
    if (warmUpDone) return
    warmUpDone = true
    let listRef: unknown = null
    try {
      listRef = loadCgWindowListCopyWindowInfo()(K_CG_WINDOW_LIST_OPTION_ON_SCREEN_ONLY, K_CG_NULL_WINDOW_ID)
    } catch {
      // 预热为尽力而为：失败仍走重试与 unavailable 降级，绝不抛出。
    } finally {
      safeRelease(listRef)
    }
  }

  const readCfString = (ref: unknown): string => {
    if (!ref || cfGetTypeID(ref) !== stringTypeId) return ''
    const out = Buffer.alloc(1024)
    if (!cfStringGetCString(ref, out, out.length, K_CF_STRING_ENCODING_UTF8)) return ''
    const nul = out.indexOf(0)
    return out.subarray(0, nul >= 0 ? nul : out.length).toString('utf8')
  }

  const loadCgFallbackApi = (): CgFallbackApi => {
    if (cgFallbackApi) return cgFallbackApi
    const copyWindowInfo = loadCgWindowListCopyWindowInfo()
    const arrayGetCount = cf.func('long CFArrayGetCount(void *)') as (array: unknown) => number
    const arrayGetValueAtIndex = cf.func('void *CFArrayGetValueAtIndex(void *, long)') as (
      array: unknown,
      index: number,
    ) => unknown
    const dictionaryGetValue = cf.func('void *CFDictionaryGetValue(void *, void *)') as (
      dictionary: unknown,
      key: unknown,
    ) => unknown
    const numberGetValue = cf.func('bool CFNumberGetValue(void *, long, void *)') as (
      numberRef: unknown,
      type: number,
      out: Buffer,
    ) => boolean
    const api: CgFallbackApi = {
      copyWindowInfo,
      arrayCount: (array) => Number(arrayGetCount(array)),
      arrayValueAtIndex: (array, index) => arrayGetValueAtIndex(array, index),
      dictionaryGetValue: (dictionary, key) => dictionaryGetValue(dictionary, key),
      numberGetSInt32: (numberRef, out) => Boolean(numberGetValue(numberRef, K_CF_NUMBER_SINT32_TYPE, out)),
    }
    cgFallbackApi = api
    return api
  }

  const ensureCgKeys = (): boolean => {
    if (!cgKeyOwnerPid) cgKeyOwnerPid = cfStringCreate(null, CG_WINDOW_OWNER_PID_KEY, K_CF_STRING_ENCODING_UTF8)
    if (!cgKeyOwnerName) cgKeyOwnerName = cfStringCreate(null, CG_WINDOW_OWNER_NAME_KEY, K_CF_STRING_ENCODING_UTF8)
    if (!cgKeyWindowLayer) cgKeyWindowLayer = cfStringCreate(null, CG_WINDOW_LAYER_KEY, K_CF_STRING_ENCODING_UTF8)
    return Boolean(cgKeyOwnerPid && cgKeyOwnerName && cgKeyWindowLayer)
  }

  const loadAxCreateApplication = (): ((pid: number) => unknown) => {
    if (axCreateApplication) return axCreateApplication
    const fn = ax.func('void *AXUIElementCreateApplication(int32)') as (pid: number) => unknown
    axCreateApplication = fn
    return fn
  }

  const readCfInt32 = (api: CgFallbackApi, ref: unknown): number | undefined => {
    if (!ref) return undefined
    try {
      const out = Buffer.alloc(4)
      if (!api.numberGetSInt32(ref, out)) return undefined
      const value = out.readInt32LE(0)
      return Number.isFinite(value) ? value : undefined
    } catch {
      return undefined
    }
  }

  const queryAx = (): ForegroundWindowResult => {
    if (!systemWide || !attrFocusedApp || !attrFocusedWindow || !attrTitle) {
      return { kind: 'unavailable' }
    }
    try {
      const appOut: unknown[] = [null]
      let focusedAppStatus = axCopyAttributeValue(systemWide, attrFocusedApp, appOut) as number
      if (focusedAppStatus === K_AX_ERROR_CANNOT_COMPLETE && !warmUpDone) {
        warmUpWindowServer()
        appOut[0] = null
        focusedAppStatus = axCopyAttributeValue(systemWide, attrFocusedApp, appOut) as number
      }
      if (focusedAppStatus !== 0 || !appOut[0]) {
        return { kind: 'unavailable' }
      }
      const appRef = appOut[0]
      let winRef: unknown = null
      let titleRef: unknown = null
      let appTitleRef: unknown = null
      try {
        const pidOut = [0]
        if (axGetPid(appRef, pidOut) !== 0) return { kind: 'unavailable' }
        const pid = pidOut[0] ?? 0
        if (!Number.isFinite(pid) || pid <= 0) return { kind: 'unavailable' }

        let appName = ''
        const appTitleOut: unknown[] = [null]
        if (axCopyAttributeValue(appRef, attrTitle, appTitleOut) === 0 && appTitleOut[0]) {
          appTitleRef = appTitleOut[0]
          appName = readCfString(appTitleRef)
        }
        // 隐私不变量：应用名不可读（失败/非 CFString/空）时无法套用敏感应用黑名单，fail-closed，
        // 绝不回落 'unknown' 放行（与 Win32 侧 uipi-skipped 口径一致）。
        if (appName.trim().length === 0) return { kind: 'unavailable' }

        let title = ''
        const winOut: unknown[] = [null]
        if (axCopyAttributeValue(appRef, attrFocusedWindow, winOut) === 0 && winOut[0]) {
          winRef = winOut[0]
          const titleOut: unknown[] = [null]
          if (axCopyAttributeValue(winRef, attrTitle, titleOut) === 0 && titleOut[0]) {
            titleRef = titleOut[0]
            title = readCfString(titleRef)
          }
        }
        // 隐私不变量：主路径同样要求非空窗口标题，否则空标题会绕过敏感标题检测；与 CG 回退口径一致 fail-closed。
        if (title.trim().length === 0) return { kind: 'unavailable' }
        return { kind: 'ok', pid, appName, title }
      } finally {
        safeRelease(titleRef)
        safeRelease(winRef)
        safeRelease(appTitleRef)
        safeRelease(appRef)
      }
    } catch {
      // AX API 在权限未授予、目标进程退出或受保护场景下可能返回错误甚至抛错：一律静默降级。
      return { kind: 'unavailable' }
    }
  }

  const queryCgFallback = (): ForegroundWindowResult => {
    if (disposed) return { kind: 'unavailable' }
    let listRef: unknown = null
    try {
      const api = loadCgFallbackApi()
      if (!ensureCgKeys()) return { kind: 'unavailable' }
      listRef = api.copyWindowInfo(K_CG_WINDOW_LIST_OPTION_ON_SCREEN_ONLY, K_CG_NULL_WINDOW_ID)
      if (!listRef) return { kind: 'unavailable' }
      const count = Number(api.arrayCount(listRef))
      if (!Number.isFinite(count) || count <= 0) return { kind: 'unavailable' }
      for (let i = 0; i < count; i += 1) {
        const windowDict = api.arrayValueAtIndex(listRef, i)
        if (!windowDict) continue
        const layer = readCfInt32(api, api.dictionaryGetValue(windowDict, cgKeyWindowLayer))
        if (layer !== 0) {
          // A12：落到首个 layer-0 窗口前，若前置高层窗口 owner 命中敏感/安全应用（SecurityAgent/loginwindow/
          // 密码管理器等），说明前台被安全弹窗占据，fail-closed 绝不把活动归因到其后的普通窗口（张冠李戴）。
          // 桌面/壁纸层为负值、读失败为 undefined，均按非 0 跳过；仅对可读的正层 owner 名做黑名单判定。
          if (layer !== undefined && layer > 0) {
            const owner = readCfString(api.dictionaryGetValue(windowDict, cgKeyOwnerName))
            if (owner && isSensitiveOsAppName(owner)) return { kind: 'unavailable' }
          }
          continue
        }
        // 首个可见 layer-0 窗口即最前窗：PID 无效必须 fail-closed，绝不跳到下一个窗口张冠李戴。
        const pid = readCfInt32(api, api.dictionaryGetValue(windowDict, cgKeyOwnerPid))
        if (pid === undefined || !Number.isInteger(pid) || pid <= 0) return { kind: 'unavailable' }
        const appName = readCfString(api.dictionaryGetValue(windowDict, cgKeyOwnerName))
        // 隐私不变量：owner 名不可读时无法套用敏感应用黑名单，fail-closed（与主路径 appName 口径一致）。
        if (appName.trim().length === 0) return { kind: 'unavailable' }
        // 窗口标题来自直接应用 AX（按 PID 的 AXFocusedWindow/AXTitle），与系统窗口标题一致并携带
        // 无痕/InPrivate 等敏感后缀；CG 的 kCGWindowName 只有页面标题，单用会绕过敏感标题检测。
        let appEl: unknown = null
        let winEl: unknown = null
        let titleRef: unknown = null
        try {
          appEl = loadAxCreateApplication()(pid)
          if (!appEl) return { kind: 'unavailable' }
          const winOut: unknown[] = [null]
          if (axCopyAttributeValue(appEl, attrFocusedWindow, winOut) !== 0 || !winOut[0]) {
            return { kind: 'unavailable' }
          }
          winEl = winOut[0]
          const titleOut: unknown[] = [null]
          if (axCopyAttributeValue(winEl, attrTitle, titleOut) !== 0 || !titleOut[0]) {
            return { kind: 'unavailable' }
          }
          titleRef = titleOut[0]
          const title = readCfString(titleRef)
          // 隐私不变量：无可用非空标题（直接 AX 不可用 / 受保护窗口标题为空）一律 fail-closed。
          if (title.trim().length === 0) return { kind: 'unavailable' }
          return { kind: 'ok', pid, appName, title }
        } finally {
          safeRelease(titleRef)
          safeRelease(winEl)
          safeRelease(appEl)
        }
      }
      return { kind: 'unavailable' }
    } catch {
      return { kind: 'unavailable' }
    } finally {
      safeRelease(listRef)
    }
  }

  return {
    query(): ForegroundWindowResult {
      if (disposed || !systemWide || !attrFocusedApp || !attrFocusedWindow || !attrTitle) {
        return { kind: 'unavailable' }
      }
      const axResult = queryAx()
      if (axResult.kind === 'ok') return axResult
      return queryCgFallback()
    },
    dispose() {
      if (disposed) return
      disposed = true
      const title = attrTitle
      const focusedWindow = attrFocusedWindow
      const focusedApp = attrFocusedApp
      const systemWideHandle = systemWide
      const ownerPidKey = cgKeyOwnerPid
      const ownerNameKey = cgKeyOwnerName
      const windowLayerKey = cgKeyWindowLayer
      attrTitle = null
      attrFocusedWindow = null
      attrFocusedApp = null
      systemWide = null
      cgKeyOwnerPid = null
      cgKeyOwnerName = null
      cgKeyWindowLayer = null
      safeRelease(title)
      safeRelease(focusedWindow)
      safeRelease(focusedApp)
      safeRelease(systemWideHandle)
      safeRelease(ownerPidKey)
      safeRelease(ownerNameKey)
      safeRelease(windowLayerKey)
    },
  }
}

export function createForegroundWindowProbe(
  options: ForegroundWindowProbeOptions = {},
): ForegroundWindowProbe {
  if (options.customProbe) return options.customProbe
  const platform = options.platform ?? process.platform
  const loadLibrary = options.loadLibrary ?? defaultLoadLibrary
  try {
    if (platform === 'win32') return createWin32Probe(loadLibrary)
    if (platform === 'darwin') return createDarwinProbe(loadLibrary)
  } catch {
    // 原生 FFI 加载失败时静默降级，绝不崩溃观察进程。
  }
  return { query: () => ({ kind: 'unavailable' }), dispose: () => undefined }
}
