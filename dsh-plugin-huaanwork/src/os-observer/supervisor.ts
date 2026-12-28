/**
 * Electron Main 侧 OS 观察子进程托管器。
 *
 * 零 `'electron'` 导入：权限探测、`utilityProcess.fork`、时钟均经选项注入。
 * 生命周期不变量：
 * - 启停通过内部串行队列顺序执行，杜绝 stop 未完成即 fork 出第二个全局钩子进程；
 * - 停机前先解除 crash/message 监听并清空 current，再发 `{ type: 'stop' }`（监听先于 postMessage 挂载，
 *   同步响应 exit 也不会漏掉），timeoutMs 内未退出则 `kill()`；旧子进程的迟到 exit 绝不触发崩溃重启；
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

const CRASH_WINDOW_MS = 10 * 60_000
const MAX_CRASH_RESTARTS = 3
const FORK_RETRY_DELAY_MS = 250
const DEFAULT_STOP_TIMEOUT_MS = 150
const DEGRADED_DETAIL = '系统操作观察进程连续崩溃，已自动降级为仅应用内监测。'

type ListenerPair = {
  onMessage: (msg: WorkerOutboundMessage) => void
  onExit: (code: number) => void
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

  const startWorker = (): void => {
    if (current || !desiredEnabled) return
    let child: OsWorkerProcess
    try {
      child = options.fork()
    } catch {
      handleStartFailure()
      return
    }

    const onMessage = (msg: WorkerOutboundMessage): void => {
      if (current !== child || !desiredEnabled) return
      if (!msg || typeof msg !== 'object' || msg.type !== 'batch' || !msg.batch) return
      try { options.onBatch(msg.batch) } catch { /* 消费方异常不外溢到托管器 */ }
    }
    const onExit = (_code: number): void => {
      detachListeners(child)
      if (current !== child) return
      current = undefined
      if (!desiredEnabled) return
      if (recordCrash()) startWorker()
    }

    listenerPairs.set(child, { onMessage, onExit })
    current = child
    child.on('message', onMessage)
    child.on('exit', onExit)
    try {
      child.postMessage({ type: 'start', selfPid })
    } catch {
      if (current !== child) return // 同步 postMessage 期间已触发 exit 回调处理过
      detachListeners(child)
      current = undefined
      try { child.kill() } catch { /* ignore */ }
      handleStartFailure()
      return
    }
    if (current === child && desiredEnabled) {
      status = { platform, state: 'active' }
    }
  }

  const handleStartFailure = (): void => {
    if (!recordCrash()) return
    if (!retryTimer && desiredEnabled) {
      retryTimer = setTimeout(() => {
        retryTimer = undefined
        if (desiredEnabled && !current) startWorker()
      }, FORK_RETRY_DELAY_MS)
      retryTimer.unref?.()
    }
    // 重试窗口内子进程尚未运行：诚实处于 degraded（仅应用内监测），恢复后由 startWorker 置回 active。
    if (status.state !== 'active') {
      status = { platform, state: 'degraded', detail: '系统操作观察进程暂时无法启动，正在自动重试。' }
    }
  }

  const stopCurrentWorker = async (timeoutMs = DEFAULT_STOP_TIMEOUT_MS): Promise<void> => {
    clearRetryTimer()
    const target = current
    if (!target) return
    current = undefined
    // 先摘除 crash/message 监听：此后该子进程的同步或迟到 exit 绝不被当作崩溃重启。
    detachListeners(target)
    const budget = Number.isFinite(timeoutMs) && timeoutMs >= 0 ? timeoutMs : DEFAULT_STOP_TIMEOUT_MS

    await new Promise<void>((resolve) => {
      let settled = false
      const onExit = (): void => { done() }
      const cleanup = (): void => {
        clearTimeout(timer)
        try { target.off?.('exit', onExit) } catch { /* ignore */ }
      }
      const done = (): void => {
        if (settled) return
        settled = true
        cleanup()
        resolve()
      }
      const timer = setTimeout(() => {
        try { target.kill() } catch { /* ignore */ }
        done()
      }, budget)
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
      return enqueue(async (): Promise<OsObserverStatus> => {
        desiredEnabled = input.enabled
        if (!input.enabled) {
          await stopCurrentWorker(DEFAULT_STOP_TIMEOUT_MS)
          crashTimestamps = []
          status = { platform, state: 'disabled' }
          return status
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
          return status
        }
        if (platform === 'darwin' && !perm.tccGranted) {
          await stopCurrentWorker(DEFAULT_STOP_TIMEOUT_MS)
          status = {
            platform,
            state: 'permission-required',
            ...(perm.detail ? { detail: perm.detail } : {}),
          }
          return status
        }
        if (platform === 'win32' && !input.disclosureAcked) {
          await stopCurrentWorker(DEFAULT_STOP_TIMEOUT_MS)
          status = {
            platform,
            state: 'disclosure-required',
            ...(perm.detail ? { detail: perm.detail } : {}),
          }
          return status
        }
        if (status.state !== 'degraded') startWorker()
        return status
      })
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
