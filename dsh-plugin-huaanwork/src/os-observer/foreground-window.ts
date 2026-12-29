/**
 * 前台窗口 FFI 探针（零 `'electron'` 导入；仅复用既有 `koffi@3.1.5`）。
 *
 * 不调用 `osascript`（避免 Automation TCC 弹窗），不触发任何权限申请。
 * Windows 侧 UIPI 拦截与标题不可读一律静默返回 `uipi-skipped`（不携带进程名放行）；
 * macOS 侧每次查询在 `finally` 释放全部临时 CF/AX 句柄，`dispose()` 释放模块级句柄。
 */

import { createRequire } from 'node:module'
import { win32 } from 'node:path'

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
const K_CF_STRING_ENCODING_UTF8 = 0x08000100
// kAXErrorCannotComplete: AX server cold-start returns this until WindowServer state is warmed.
const K_AX_ERROR_CANNOT_COMPLETE = -25204
const K_CG_WINDOW_LIST_OPTION_ON_SCREEN_ONLY = 1
const K_CG_NULL_WINDOW_ID = 0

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
          const titleBuf = Buffer.alloc(512 * 2)
          const titleLen = getWindowTextW(hwnd, titleBuf, 512)
          if (titleLen <= 0) {
            // 标题不可读同样按 UIPI/受保护窗口静默跳过，避免泄露提权窗口进程名。
            return { kind: 'uipi-skipped' }
          }
          const pathBuf = Buffer.alloc(1024 * 2)
          const sizeOut = [1024]
          const ok = queryFullProcessImageNameW(hProc, 0, pathBuf, sizeOut)
          if (!ok) return { kind: 'uipi-skipped' }
          const fullPath = decodeUtf16Le(pathBuf, sizeOut[0] ?? 0)
          // 统一用 win32.basename，兼容 Windows 反斜杠路径与跨平台测试桩路径。
          const appName = win32.basename(fullPath).replace(/\.exe$/i, '') || 'unknown'
          const title = decodeUtf16Le(titleBuf, titleLen)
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
  const cfStringCreate = cf.func('void *CFStringCreateWithCString(void *, const char *, uint32)')
  const cfStringGetCString = cf.func('bool CFStringGetCString(void *, uint8 *, long, uint32)')
  const cfGetTypeID = cf.func('uint64 CFGetTypeID(void *)')
  const cfStringGetTypeID = cf.func('uint64 CFStringGetTypeID()')
  const cfRelease = cf.func('void CFRelease(void *)')

  const stringTypeId = cfStringGetTypeID()
  let systemWide: unknown = axCreateSystemWide()
  let attrFocusedApp: unknown = cfStringCreate(null, 'AXFocusedApplication', K_CF_STRING_ENCODING_UTF8)
  let attrFocusedWindow: unknown = cfStringCreate(null, 'AXFocusedWindow', K_CF_STRING_ENCODING_UTF8)
  let attrTitle: unknown = cfStringCreate(null, 'AXTitle', K_CF_STRING_ENCODING_UTF8)
  let disposed = false
  let warmUpDone = false
  let cgWindowListCopyWindowInfo: ((option: number, relativeToWindow: number) => unknown) | undefined

  const safeRelease = (ref: unknown): void => {
    if (!ref) return
    try { cfRelease(ref) } catch { /* 单个句柄释放异常不能阻塞其余句柄释放 */ }
  }

  // 冷启动预热：进程内首次 AXFocusedApplication 返回 -25204 时调用一次 CGWindowListCopyWindowInfo，
  // 唤醒 WindowServer/AX 会话状态后立即 CFRelease 返回的 CFArray，再重试一次 AX 查询。
  // 不在 worker 外部靠运气调用；预热与重试全程在 query 的 try/catch 与句柄 finally 释放内完成。
  const warmUpWindowServer = (): void => {
    if (warmUpDone) return
    warmUpDone = true
    let listRef: unknown = null
    try {
      const existing = cgWindowListCopyWindowInfo
      const copyWindowInfo = existing ?? (() => {
        const cg = loadLibrary('/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics')
        const fn = cg.func('void *CGWindowListCopyWindowInfo(uint32, uint32)') as (
          option: number,
          relativeToWindow: number,
        ) => unknown
        cgWindowListCopyWindowInfo = fn
        return fn
      })()
      listRef = copyWindowInfo(K_CG_WINDOW_LIST_OPTION_ON_SCREEN_ONLY, K_CG_NULL_WINDOW_ID)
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

  return {
    query(): ForegroundWindowResult {
      if (disposed || !systemWide || !attrFocusedApp || !attrFocusedWindow || !attrTitle) {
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

          let appName = 'unknown'
          const appTitleOut: unknown[] = [null]
          if (axCopyAttributeValue(appRef, attrTitle, appTitleOut) === 0 && appTitleOut[0]) {
            appTitleRef = appTitleOut[0]
            appName = readCfString(appTitleRef) || 'unknown'
          }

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
    },
    dispose() {
      if (disposed) return
      disposed = true
      const title = attrTitle
      const focusedWindow = attrFocusedWindow
      const focusedApp = attrFocusedApp
      const systemWideHandle = systemWide
      attrTitle = null
      attrFocusedWindow = null
      attrFocusedApp = null
      systemWide = null
      safeRelease(title)
      safeRelease(focusedWindow)
      safeRelease(focusedApp)
      safeRelease(systemWideHandle)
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
