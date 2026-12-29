import { deriveOsAppId } from './app-id.ts'
import { createForegroundWindowProbe } from './foreground-window.ts'
import type { WorkerInboundMessage, WorkerOutboundMessage } from './protocol.ts'
import { createOsSanitizer } from './sanitizer.ts'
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
  let lastScrollMs = 0
  let consecutiveProbeUnavailable = 0
  let lastReportedProbeAvailable: boolean | undefined

  const probe = createForegroundWindowProbe()

  const reportProbeHealth = (available: boolean) => {
    if (lastReportedProbeAvailable === available) return
    lastReportedProbeAvailable = available
    parentPort.postMessage({ type: 'probe-health', available })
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

  const flushTypingBurst = (sanitizer: ReturnType<typeof createOsSanitizer>, selfPid: number) => {
    if (burstTimer) {
      clearTimeout(burstTimer)
      burstTimer = undefined
    }
    if (burstCount <= 0) return
    const count = burstCount
    const durationMs = Math.max(0, Date.now() - burstStartMs)
    burstCount = 0
    burstStartMs = 0
    const bucket: OsSemanticAction =
      count < 8 ? 'os:typing-burst:short' : count < 32 ? 'os:typing-burst:medium' : 'os:typing-burst:long'
    emitAction(sanitizer, bucket, selfPid, durationMs)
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
      let mouseDownPos: { x: number; y: number } | undefined
      let suppressClickUntil = 0
      uIOhook.on('keydown', (ev) => {
        const shortcut = mapShortcut(ev, UiohookKey)
        if (shortcut) {
          flushTypingBurst(sanitizer, selfPid)
          emitAction(sanitizer, shortcut, selfPid)
          return
        }
        // 严格字符脱盲：绝不读取或发送 keychar / 原始文本，仅统计量级桶与时长。
        if (burstCount === 0) burstStartMs = Date.now()
        burstCount += 1
        if (burstTimer) clearTimeout(burstTimer)
        burstTimer = setTimeout(() => flushTypingBurst(sanitizer, selfPid), 1_200)
      })
      // 零 mousemove 监听：仅以 mousedown/mouseup 位移 ≥ 12px 判定 os:drag，避免高频噪声。
      uIOhook.on('mousedown', (ev) => {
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
        flushTypingBurst(sanitizer, selfPid)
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
