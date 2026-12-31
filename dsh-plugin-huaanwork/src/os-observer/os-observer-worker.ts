import { deriveOsAppId } from './app-id.ts'
import { createForegroundWindowProbe, type ForegroundWindowResult } from './foreground-window.ts'
import type { WorkerInboundMessage, WorkerOutboundMessage } from './protocol.ts'
import { createOsSanitizer, isSensitiveOsAppName, SENSITIVE_TITLE_RE } from './sanitizer.ts'
import type { OsSemanticAction } from '../huaanwork-host/skill-discovery/types.ts'

type ParentPortLike = {
  on(event: 'message', listener: (ev: { data: unknown }) => void): void
  postMessage(msg: WorkerOutboundMessage): void
}

const parentPort = (process as unknown as { parentPort?: ParentPortLike }).parentPort

/** 连续多少次前景探针不可用才上报降级（避免单次瞬时 AX/CG 失败即误报）。 */
const PROBE_UNAVAILABLE_HEALTH_THRESHOLD = 3

// 非 utilityProcess 环境下导入不执行任何原生加载。
if (parentPort) {
  let stopFn: (() => void) | undefined
  let started = false
  let lastAppKey = ''
  let burstStartMs = 0
  let burstCount = 0
  let burstTimer: ReturnType<typeof setTimeout> | undefined
  /** 打字突发起点捕获的前景窗口快照：整段突发统一归因到它，绝不以 flush 时的新焦点补归因。 */
  let burstWindow: Extract<ForegroundWindowResult, { kind: 'ok' }> | undefined
  let lastScrollMs = 0
  let consecutiveProbeUnavailable = 0
  let lastReportedProbeAvailable: boolean | undefined

  const probe = createForegroundWindowProbe()

  const reportProbeHealth = (available: boolean) => {
    if (lastReportedProbeAvailable === available) return
    lastReportedProbeAvailable = available
    parentPort.postMessage({ type: 'probe-health', available })
  }

  /** 起点快照是否可用于归因：ok、非自身、可派生 appId 且未命中敏感应用/标题黑名单（捕获侧即刻丢弃）。 */
  const isAttributableWindow = (
    win: ForegroundWindowResult,
    selfPid: number,
  ): win is Extract<ForegroundWindowResult, { kind: 'ok' }> =>
    win.kind === 'ok' &&
    win.pid !== selfPid &&
    deriveOsAppId(win.appName).length > 0 &&
    !isSensitiveOsAppName(win.appName) &&
    !SENSITIVE_TITLE_RE.test(win.title)

  /** 以已取得的窗口快照产出事件（不查询、不驱动健康计数）；供原路径与打字突发共用。 */
  const emitActionWithWindow = (
    sanitizer: ReturnType<typeof createOsSanitizer>,
    action: OsSemanticAction,
    selfPid: number,
    win: ForegroundWindowResult,
    durationMs?: number,
  ) => {
    if (win.kind !== 'ok' || win.pid === selfPid) return
    const appSlug = deriveOsAppId(win.appName)
    if (appSlug.length === 0) return
    const appKey = `${win.pid}:${win.appName}`
    if (appKey !== lastAppKey) {
      lastAppKey = appKey
      sanitizer.push({
        timestamp: Date.now(),
        appId: win.appName,
        windowTitle: win.title,
        action: `app:${appSlug}`,
      })
    }
    sanitizer.push({
      timestamp: Date.now(),
      appId: win.appName,
      windowTitle: win.title,
      action,
      ...(durationMs !== undefined ? { durationMs } : {}),
    })
  }

  const emitAction = (
    sanitizer: ReturnType<typeof createOsSanitizer>,
    action: OsSemanticAction,
    selfPid: number,
    durationMs?: number,
  ) => {
    const win = probe.query()
    if (win.kind === 'unavailable') {
      // 持续不可用时通过有界健康信号让 supervisor 诚实进入 degraded（绝不假报 active）；
      // 首次恢复 ok/uipi-skipped 即上报 available=true。
      consecutiveProbeUnavailable += 1
      if (consecutiveProbeUnavailable >= PROBE_UNAVAILABLE_HEALTH_THRESHOLD) reportProbeHealth(false)
      return
    }
    consecutiveProbeUnavailable = 0
    reportProbeHealth(true)
    emitActionWithWindow(sanitizer, action, selfPid, win, durationMs)
  }

  const flushTypingBurst = (sanitizer: ReturnType<typeof createOsSanitizer>, selfPid: number) => {
    if (burstTimer) {
      clearTimeout(burstTimer)
      burstTimer = undefined
    }
    if (burstCount <= 0) return
    const count = burstCount
    const durationMs = Math.max(0, Date.now() - burstStartMs)
    const win = burstWindow
    burstCount = 0
    burstStartMs = 0
    burstWindow = undefined
    // 起点快照不可用（unavailable/uipi-skipped/自身/敏感）整段抑制；绝不以 flush 时的新焦点补归因，
    // 也不在 flush 路径重复驱动 probe-health 健康计数（健康语义只由 emitAction 的实时查询维护）。
    if (!win) return
    const bucket: OsSemanticAction =
      count < 8 ? 'os:typing-burst:short' : count < 32 ? 'os:typing-burst:medium' : 'os:typing-burst:long'
    emitActionWithWindow(sanitizer, bucket, selfPid, win, durationMs)
  }

  const mapShortcut = (
    ev: { keycode: number; metaKey?: boolean; ctrlKey?: boolean; altKey?: boolean },
    keys: typeof import('uiohook-napi').UiohookKey,
  ): OsSemanticAction | undefined => {
    const mod = Boolean(ev.metaKey || ev.ctrlKey)
    if (ev.keycode === keys.Tab && (ev.metaKey || ev.altKey)) return 'os:switch-app'
    if (!mod) return undefined
    if (ev.keycode === keys.C) return 'os:copy'
    if (ev.keycode === keys.V) return 'os:paste'
    if (ev.keycode === keys.S) return 'os:save'
    if (ev.keycode === keys.F) return 'os:find'
    return `os:shortcut:mod+${ev.keycode}`
  }

  const start = async (selfPid: number) => {
    if (started) return
    started = true
    try {
      const sanitizer = createOsSanitizer({
        selfPid,
        onBatch: (batch) => parentPort.postMessage({ type: 'batch', batch }),
      })
      const { uIOhook, UiohookKey } = await import('uiohook-napi')
      // 纯修饰键自身的 keycode（见 uiohook-napi UiohookKey）：其 keydown 既非快捷键也非字符输入。
      const modifierKeycodes = new Set<number>([
        UiohookKey.CapsLock, UiohookKey.Ctrl, UiohookKey.CtrlRight,
        UiohookKey.Alt, UiohookKey.AltRight, UiohookKey.Shift, UiohookKey.ShiftRight,
        UiohookKey.Meta, UiohookKey.MetaRight,
      ])
      let mouseDownPos: { x: number; y: number } | undefined
      let suppressClickUntil = 0
      uIOhook.on('keydown', (ev) => {
        // A1：忽略纯修饰键自身事件，否则单次 Cmd+C 会先冒出虚假的 os:shortcut:mod+<Meta keycode>，
        // 既不计入 burstCount 也不产 shortcut。
        if (modifierKeycodes.has(ev.keycode)) return
        // A2：Windows 国际布局把 AltGr 上报为 Ctrl+Alt（无 Meta），此时是普通字符输入而非组合键。
        // 规格 §6.2(2) 明确允许 os:shortcut:<mod>+<key>，故这是**信号质量**修复（消除 AltGr+字符噪声
        // 与 AltGr+Tab 误判 os:switch-app），不是字符脱盲违规修复；macOS/Linux 的 Ctrl+Alt+key 仍是
        // 合法组合键，行为保持不变。
        const isWinAltGr = process.platform === 'win32' && ev.ctrlKey && ev.altKey && !ev.metaKey
        const shortcut = isWinAltGr ? undefined : mapShortcut(ev, UiohookKey)
        if (shortcut) {
          flushTypingBurst(sanitizer, selfPid)
          emitAction(sanitizer, shortcut, selfPid)
          return
        }
        // 严格字符脱盲：绝不读取或发送 keychar / 原始文本，仅统计量级桶与时长。
        if (burstCount === 0) {
          burstStartMs = Date.now()
          // A3：起点捕获一次窗口快照用于整段归因（只读，不驱动健康计数）；不可用/自身/敏感窗整段抑制。
          const win = probe.query()
          burstWindow = isAttributableWindow(win, selfPid) ? win : undefined
        }
        burstCount += 1
        if (burstTimer) clearTimeout(burstTimer)
        burstTimer = setTimeout(() => flushTypingBurst(sanitizer, selfPid), 1_200)
      })
      // 零 mousemove 监听：仅以 mousedown/mouseup 位移 ≥ 12px 判定 os:drag，避免高频噪声。
      uIOhook.on('mousedown', (ev) => {
        // R6：1–11 px 微抖动切窗既不发 click 也不发 drag，mousedown 入口先按旧快照结算突发，
        // 避免新窗（含敏感应用）1.2 s 内的键入继续累加到原普通窗（零额外 probe.query()）。
        flushTypingBurst(sanitizer, selfPid)
        mouseDownPos = { x: ev.x, y: ev.y }
      })
      uIOhook.on('mouseup', (ev) => {
        const down = mouseDownPos
        mouseDownPos = undefined
        if (!down) return
        if (Math.hypot(ev.x - down.x, ev.y - down.y) >= 12) {
          flushTypingBurst(sanitizer, selfPid)
          suppressClickUntil = Date.now() + 250
          emitAction(sanitizer, 'os:drag', selfPid)
        }
      })
      uIOhook.on('click', (ev) => {
        if (Date.now() < suppressClickUntil) return
        flushTypingBurst(sanitizer, selfPid)
        const action: OsSemanticAction =
          ev.button === 2 ? 'os:rclick' : (ev.clicks ?? 1) >= 2 ? 'os:dblclick' : 'os:click'
        emitAction(sanitizer, action, selfPid)
      })
      uIOhook.on('wheel', () => {
        const now = Date.now()
        if (now - lastScrollMs < 500) return
        lastScrollMs = now
        emitAction(sanitizer, 'os:scroll', selfPid)
      })
      uIOhook.start()
      stopFn = () => {
        // 停机即丢弃未结算突发：下一行 sanitizer.dispose() 本就清空缓冲，flush 只会多做一次无意义前景探测。
        if (burstTimer) {
          clearTimeout(burstTimer)
          burstTimer = undefined
        }
        burstCount = 0
        burstStartMs = 0
        burstWindow = undefined
        sanitizer.dispose()
        try { uIOhook.stop() } catch { /* ignore */ }
        probe.dispose()
      }
      parentPort.postMessage({ type: 'ready' })
    } catch (error) {
      probe.dispose()
      parentPort.postMessage({
        type: 'error',
        message: error instanceof Error ? error.message : String(error),
      })
      process.exit(1)
    }
  }

  parentPort.on('message', (ev) => {
    const msg = ev.data as WorkerInboundMessage | undefined
    if (!msg || typeof msg !== 'object') return
    if (msg.type === 'start') {
      void start(msg.selfPid)
    } else if (msg.type === 'stop') {
      stopFn?.()
      probe.dispose()
      process.exit(0)
    }
  })
}
