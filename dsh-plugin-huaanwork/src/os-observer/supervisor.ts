/**
 * Electron Main 侧 OS 观察子进程托管器。
 *
 * 零 `'electron'` 导入：权限探测、`utilityProcess.fork`、时钟均经选项注入。
 * 生命周期不变量：
 * - 启停通过内部串行队列顺序执行，杜绝 stop 未完成即 fork 出第二个全局钩子进程；
 * - `active` 只来自 worker 原生启动完成后的显式 `{ type: 'ready' }` 消息（worker 在原生 start()
 *   返回后才发 ready），fork/postMessage 本身绝不代表 active；启动失败（原生 error、ready 前退出、
 *   postMessage 抛错、启动超时）诚实进入 `degraded` 并附带有界诊断，晚到的 ready 不能复活失败子进程；
 * - 停机前先解除 crash/message 监听并清空 current，再发 `{ type: 'stop' }`（监听先于 postMessage 挂载，
 *   同步响应 exit 也不会漏掉）。`stop(timeoutMs)` 是总预算：预留退出回收时间在预算内提前 `kill()`，
 *   且 Promise 只在收到真实 exit（进程回收）后才 settle，绝不在 kill 时假报完成；
 * - 非主动退出在 10 分钟窗口内最多重启 3 次，第 4 次切入 `degraded` 并记录诊断。
 */

import type { OsActivityBatch, OsObserverStatus } from '../huaanwork-host/skill-discovery/types.ts'
import type { WorkerInboundMessage, WorkerOutboundMessage } from './protocol.ts'

export type OsWorkerProcess = {
  postMessage(msg: WorkerInboundMessage): void
  kill(): boolean
  on(event: 'message', listener: (msg: WorkerOutboundMessage) => void): void
  on(event: 'exit', listener: (code: number) => void): void
  off?(event: 'message' | 'exit', listener: (...args: any[]) => void): void
}

export type OsObserverSupervisorOptions = {
  platform?: NodeJS.Platform
  selfPid?: number
  probePermissions: (platform: NodeJS.Platform) => { supported: boolean; tccGranted: boolean; detail?: string }
  fork: () => OsWorkerProcess
  onBatch: (batch: OsActivityBatch) => void
  now?: () => number
  onDiagnostic?: (message: string) => void
}

export type OsObserverSupervisor = {
  syncState(input: { enabled: boolean; disclosureAcked: boolean }): Promise<OsObserverStatus>
  getStatus(): OsObserverStatus
  stop(timeoutMs?: number): Promise<void>
}

type StartAttempt = {
  status: OsObserverStatus
  ready?: Promise<OsObserverStatus>
}

const CRASH_WINDOW_MS = 10 * 60_000
const MAX_CRASH_RESTARTS = 3
const FORK_RETRY_DELAY_MS = 250
const DEFAULT_STOP_TIMEOUT_MS = 150
/** Native ready confirmation must arrive within this bounded window (healthy native start is tens of ms). */
const STARTUP_TIMEOUT_MS = 1_500
/** Exit-reap reserve kept inside a stop budget so forced kill is issued strictly before the deadline. */
const STOP_KILL_GRACE_MS = 50
const MAX_DIAGNOSTIC_REASON_LENGTH = 160
const MAX_STATUS_DETAIL_LENGTH = 300
const DEGRADED_DETAIL = '系统操作观察进程连续崩溃，已自动降级为仅应用内监测。'
const STARTING_DETAIL = '系统操作观察进程正在启动，等待原生就绪确认。'

type ListenerPair = {
  onMessage: (msg: WorkerOutboundMessage) => void
  onExit: (code: number) => void
}

function boundReason(raw: string): string {
  return raw.replace(/[\u0000-\u001F\u007F]+/gu, ' ').trim().slice(0, MAX_DIAGNOSTIC_REASON_LENGTH)
}

function boundDetail(text: string): string {
  return text.slice(0, MAX_STATUS_DETAIL_LENGTH)
}

function reasonFromError(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function createOsObserverSupervisor(options: OsObserverSupervisorOptions): OsObserverSupervisor {
  const platform = options.platform ?? process.platform
  const selfPid = options.selfPid ?? process.pid
  const now = options.now ?? (() => Date.now())
  let current: OsWorkerProcess | undefined
  let status: OsObserverStatus = { platform, state: 'disabled' }
  let crashTimestamps: number[] = []
  let desiredEnabled = false
  let retryTimer: ReturnType<typeof setTimeout> | undefined
  let chain: Promise<void> = Promise.resolve()
  const listenerPairs = new Map<OsWorkerProcess, ListenerPair>()
  const startupCleanups = new Map<OsWorkerProcess, () => void>()
  const readyPromises = new Map<OsWorkerProcess, Promise<OsObserverStatus>>()

  const detachListeners = (child: OsWorkerProcess): void => {
    const pair = listenerPairs.get(child)
    if (!pair) return
    listenerPairs.delete(child)
    try { child.off?.('message', pair.onMessage) } catch { /* ignore */ }
    try { child.off?.('exit', pair.onExit) } catch { /* ignore */ }
  }

  const clearRetryTimer = (): void => {
    if (!retryTimer) return
    clearTimeout(retryTimer)
    retryTimer = undefined
  }

  const enterDegraded = (): void => {
    status = { platform, state: 'degraded', detail: DEGRADED_DETAIL }
    try { options.onDiagnostic?.(DEGRADED_DETAIL) } catch { /* ignore */ }
  }

  /** 记录一次崩溃/启动失败；返回 true 表示仍在预算内可继续重启。 */
  const recordCrash = (): boolean => {
    const nowMs = now()
    crashTimestamps = crashTimestamps.filter(ts => nowMs - ts < CRASH_WINDOW_MS)
    if (crashTimestamps.length >= MAX_CRASH_RESTARTS) {
      enterDegraded()
      return false
    }
    crashTimestamps.push(nowMs)
    return true
  }

  const scheduleRetry = (): void => {
    if (retryTimer || !desiredEnabled) return
    retryTimer = setTimeout(() => {
      retryTimer = undefined
      if (desiredEnabled && !current) startWorker()
    }, FORK_RETRY_DELAY_MS)
    retryTimer.unref?.()
  }

  const handleStartFailure = (rawReason: string): void => {
    if (!recordCrash()) return
    scheduleRetry()
    // 重试窗口内子进程尚未运行：诚实处于 degraded（仅应用内监测），恢复后由 ready 置回 active。
    if (status.state !== 'active') {
      const reason = boundReason(rawReason)
      status = {
        platform,
        state: 'degraded',
        detail: boundDetail(`系统操作观察进程暂时无法启动，正在自动重试。${reason ? `（${reason}）` : ''}`),
      }
    }
  }

  /** Forks a worker and starts native init; `ready` settles on native ready, start failure or stop-abort. */
  function startWorker(): StartAttempt {
    if (current || !desiredEnabled) return { status }

    let child: OsWorkerProcess
    try {
      child = options.fork()
    } catch (error) {
      handleStartFailure(reasonFromError(error))
      return { status }
    }

    let phase: 'starting' | 'ready' | 'done' = 'starting'
    let startupTimer: ReturnType<typeof setTimeout> | undefined
    let resolveReady!: (value: OsObserverStatus) => void
    const readyPromise = new Promise<OsObserverStatus>((resolve) => {
      resolveReady = resolve
    })

    const clearStartupTimer = (): void => {
      if (startupTimer !== undefined) {
        clearTimeout(startupTimer)
        startupTimer = undefined
      }
    }

    const cleanupStartup = (): void => {
      clearStartupTimer()
      startupCleanups.delete(child)
      readyPromises.delete(child)
    }

    const settleReady = (): void => {
      resolveReady(status)
    }

    const failStartup = (rawReason: string, killChild: boolean): void => {
      if (phase === 'done') return
      phase = 'done'
      detachListeners(child)
      if (current === child) current = undefined
      cleanupStartup()
      if (killChild) {
        try { child.kill() } catch { /* ignore */ }
      }
      if (!desiredEnabled) {
        settleReady()
        return
      }
      const reason = boundReason(rawReason)
      const suffix = reason ? `（${reason}）` : ''
      if (recordCrash()) {
        scheduleRetry()
        status = {
          platform,
          state: 'degraded',
          detail: boundDetail(`系统操作观察进程暂时无法启动，正在自动重试。${suffix}`),
        }
      } else {
        // recordCrash 已触发 enterDegraded 并发诊断；detail 同样附上本次有界原因。
        status = { platform, state: 'degraded', detail: boundDetail(`${DEGRADED_DETAIL}${suffix}`) }
      }
      settleReady()
    }

    const onMessage = (msg: WorkerOutboundMessage): void => {
      if (current !== child || !desiredEnabled) return
      if (!msg || typeof msg !== 'object') return
      if (msg.type === 'ready') {
        if (phase !== 'starting') return
        phase = 'ready'
        cleanupStartup()
        status = { platform, state: 'active' }
        settleReady()
        return
      }
      if (msg.type === 'error') {
        const detail = typeof msg.message === 'string' && msg.message.length > 0
          ? msg.message
          : 'native worker reported startup error'
        failStartup(detail, true)
        return
      }
      if (msg.type === 'batch' && msg.batch) {
        try { options.onBatch(msg.batch) } catch { /* 消费方异常不外溢到托管器 */ }
      }
    }

    const onExit = (code: number): void => {
      detachListeners(child)
      if (current !== child) return
      if (phase === 'starting') {
        failStartup(`worker exited before native ready (code ${String(code)})`, false)
        return
      }
      // 已确认 active 后的运行期退出：不再谎报 active，预算内立即重启并等新 ready。
      current = undefined
      cleanupStartup()
      if (!desiredEnabled) return
      if (recordCrash()) {
        status = { platform, state: 'degraded', detail: '系统操作观察进程意外退出，正在重新启动。' }
        startWorker()
      }
    }

    listenerPairs.set(child, { onMessage, onExit })
    current = child
    readyPromises.set(child, readyPromise)
    status = { platform, state: 'degraded', detail: STARTING_DETAIL }

    startupCleanups.set(child, () => {
      if (phase === 'done') return
      phase = 'done'
      cleanupStartup()
      settleReady()
    })

    child.on('message', onMessage)
    child.on('exit', onExit)
    startupTimer = setTimeout(() => {
      if (phase !== 'starting') return
      failStartup('worker startup timed out waiting for native ready', true)
    }, STARTUP_TIMEOUT_MS)
    startupTimer.unref?.()

    try {
      child.postMessage({ type: 'start', selfPid })
    } catch (error) {
      failStartup(reasonFromError(error), true)
    }

    return { status, ready: readyPromise }
  }

  const stopCurrentWorker = async (timeoutMs = DEFAULT_STOP_TIMEOUT_MS): Promise<void> => {
    clearRetryTimer()
    const target = current
    if (!target) return
    current = undefined
    // 先摘除 crash/message 监听并取消启动等待：此后该子进程的迟到事件绝不被当作 active 或崩溃重启。
    detachListeners(target)
    const cancelStartup = startupCleanups.get(target)
    if (cancelStartup) cancelStartup()
    startupCleanups.delete(target)
    readyPromises.delete(target)
    const budget = Number.isFinite(timeoutMs) && timeoutMs >= 0 ? timeoutMs : DEFAULT_STOP_TIMEOUT_MS
    const killDelay = budget > STOP_KILL_GRACE_MS * 2
      ? budget - STOP_KILL_GRACE_MS
      : Math.floor(budget / 2)

    await new Promise<void>((resolve) => {
      let settled = false
      const cleanup = (): void => {
        clearTimeout(killTimer)
        try { target.off?.('exit', onExit) } catch { /* ignore */ }
      }
      const done = (): void => {
        if (settled) return
        settled = true
        cleanup()
        resolve()
      }
      const onExit = (): void => { done() }
      const killTimer = setTimeout(() => {
        if (settled) return
        try {
          options.onDiagnostic?.('系统操作观察进程未在宽限期内正常退出，已发送强制结束并等待真实退出回收。')
        } catch { /* ignore */ }
        try { target.kill() } catch { /* ignore */ }
        // 关键：不在 kill 时调用 done()；只有真实 exit 到达才 resolve。
      }, killDelay)
      target.on('exit', onExit)
      try { target.postMessage({ type: 'stop' }) } catch { /* ignore */ }
    })
  }

  const enqueue = <T>(task: () => Promise<T>): Promise<T> => {
    const run = chain.then(task, task)
    chain = run.then(() => undefined, () => undefined)
    return run
  }

  return {
    async syncState(input) {
      const attempt = await enqueue(async (): Promise<StartAttempt> => {
        desiredEnabled = input.enabled
        if (!input.enabled) {
          await stopCurrentWorker(DEFAULT_STOP_TIMEOUT_MS)
          crashTimestamps = []
          status = { platform, state: 'disabled' }
          return { status }
        }

        let perm: { supported: boolean; tccGranted: boolean; detail?: string }
        try {
          perm = options.probePermissions(platform)
        } catch {
          // 权限探测异常一律 fail-closed，绝不启动全局钩子。
          perm = { supported: false, tccGranted: false }
        }
        if (!perm.supported) {
          await stopCurrentWorker(DEFAULT_STOP_TIMEOUT_MS)
          status = { platform, state: 'unsupported', ...(perm.detail ? { detail: perm.detail } : {}) }
          return { status }
        }
        if (platform === 'darwin' && !perm.tccGranted) {
          await stopCurrentWorker(DEFAULT_STOP_TIMEOUT_MS)
          status = {
            platform,
            state: 'permission-required',
            ...(perm.detail ? { detail: perm.detail } : {}),
          }
          return { status }
        }
        if (platform === 'win32' && !input.disclosureAcked) {
          await stopCurrentWorker(DEFAULT_STOP_TIMEOUT_MS)
          status = {
            platform,
            state: 'disclosure-required',
            ...(perm.detail ? { detail: perm.detail } : {}),
          }
          return { status }
        }

        if (current) {
          const ready = readyPromises.get(current)
          return ready ? { status, ready } : { status }
        }
        if (status.state !== 'degraded') return startWorker()
        return { status }
      })

      // 在串行启停队列之外等待原生 ready，避免启动等待阻塞并发 stop() 的总停机预算。
      if (attempt.ready) await attempt.ready
      return { ...status }
    },
    getStatus: () => ({ ...status }),
    async stop(timeoutMs = DEFAULT_STOP_TIMEOUT_MS) {
      await enqueue(async () => {
        desiredEnabled = false
        await stopCurrentWorker(timeoutMs)
        crashTimestamps = []
        status = { platform, state: 'disabled' }
      })
    },
  }
}
