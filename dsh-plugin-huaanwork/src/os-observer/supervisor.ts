/**
 * Electron Main 侧 OS 观察子进程托管器。
 *
 * 零 `'electron'` 导入：权限探测、`utilityProcess.fork`、时钟均经选项注入。
 * 生命周期不变量：
 * - 启停通过内部串行队列顺序执行；`chain` 在成功与失败时均释放，绝不被超时 reject 永久 wedge；
 * - `active` 只来自 worker 原生启动完成后的显式 `{ type: 'ready' }` 消息；启动失败（原生 error、ready 前退出、
 *   postMessage 抛错、启动超时）诚实进入 `degraded` 并附带有界诊断，晚到的 ready 不能复活失败子进程；
 * - 每个 fork 出来但尚未收到真实 `exit` 的子进程都在 `records`（unreaped 集合）中持续到真实退出：
 *   常驻 `exit` reaper 负责移除记录并摘除监听；启动失败/kill 不会把子进程从跟踪中丢弃；
 *   只要有未回收子进程存活，retry/`startWorker` 绝不 fork 新的全局 tap（杜绝两个 tap 重叠）；
 * - `stop(timeoutMs)` 与停机门禁（disabled/权限撤销/披露撤销/不支持）针对**所有**未回收子进程，而不只是 `current`：
 *   立即置非 active 状态、先发 `{ type: 'stop' }`、在预算内提前 `kill()`，并设 `budget` 硬 deadline；
 *   硬 deadline 内全部真实退出才 resolve；否则发出有界诊断并 reject（非成功、不假报完成），
 *   同时保留各子进程上的后台 exit reaper 继续非阻塞回收，并禁止新 tap 覆盖未回收旧进程。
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
  onStatusChanged?: (status: OsObserverStatus) => void
}

export type OsObserverSupervisor = {
  syncState(input: { enabled: boolean; disclosureAcked: boolean }): Promise<OsObserverStatus>
  recheckPermissions(): Promise<OsObserverStatus>
  getStatus(): OsObserverStatus
  stop(timeoutMs?: number): Promise<void>
}

type StartAttempt = {
  status: OsObserverStatus
  ready?: Promise<OsObserverStatus>
}

type ChildPhase = 'starting' | 'ready' | 'retiring'

type ChildRecord = {
  child: OsWorkerProcess
  phase: ChildPhase
  reaped: boolean
  messageAttached: boolean
  startupTimer?: ReturnType<typeof setTimeout>
  readyPromise: Promise<OsObserverStatus>
  resolveReady: (status: OsObserverStatus) => void
  stopWaiters: Set<() => void>
  onMessage: (msg: WorkerOutboundMessage) => void
  onExit: (code: number) => void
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
const PROBE_UNAVAILABLE_DETAIL = '前台窗口探针持续不可用，系统级操作观察已降级（仅保留应用内监测）。'
const STARTING_DETAIL = '系统操作观察进程正在启动，等待原生就绪确认。'
const WAIT_REAP_DETAIL = '等待未退出的旧观察进程回收后再启动。'
const FORCE_KILL_DIAGNOSTIC = '系统操作观察进程未在宽限期内正常退出，已发送强制结束。'
const STOP_TIMEOUT_DIAGNOSTIC = '系统操作观察进程停机超时，未退出进程转入后台继续回收。'
const STOP_TIMEOUT_STATUS_DETAIL = '系统操作观察进程停机超时，未退出进程仍在后台回收。'

function boundReason(raw: string): string {
  return raw.replace(CONTROL_CHAR_RUN_RE, ' ').trim().slice(0, MAX_DIAGNOSTIC_REASON_LENGTH)
}

const CONTROL_CHAR_RUN_RE = new RegExp('[\\u0000-\\u001F\\u007F]+', 'gu')

function boundDetail(text: string): string {
  return text.slice(0, MAX_STATUS_DETAIL_LENGTH)
}

function reasonFromError(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function sameStatus(a: OsObserverStatus, b: OsObserverStatus): boolean {
  return a.platform === b.platform && a.state === b.state && a.detail === b.detail
}

export function createOsObserverSupervisor(options: OsObserverSupervisorOptions): OsObserverSupervisor {
  const platform = options.platform ?? process.platform
  const selfPid = options.selfPid ?? process.pid
  const now = options.now ?? (() => Date.now())
  let current: OsWorkerProcess | undefined
  let status: OsObserverStatus = { platform, state: 'disabled' }
  let lastNotifiedStatus: OsObserverStatus = { ...status }
  let crashTimestamps: number[] = []
  let probeDegraded = false
  let desiredEnabled = false
  let desiredDisclosureAcked = false
  let retryTimer: ReturnType<typeof setTimeout> | undefined
  let chain: Promise<void> = Promise.resolve()
  /** Every forked child that has not yet emitted real exit; keyed by child handle. */
  const records = new Map<OsWorkerProcess, ChildRecord>()

  const clearRetryTimer = (): void => {
    if (!retryTimer) return
    clearTimeout(retryTimer)
    retryTimer = undefined
  }

  const clearStartupTimer = (record: ChildRecord): void => {
    if (record.startupTimer !== undefined) {
      clearTimeout(record.startupTimer)
      delete record.startupTimer
    }
  }

  const detachMessageListener = (record: ChildRecord): void => {
    if (!record.messageAttached) return
    record.messageAttached = false
    try { record.child.off?.('message', record.onMessage) } catch { /* ignore */ }
  }

  const detachAllListeners = (record: ChildRecord): void => {
    detachMessageListener(record)
    try { record.child.off?.('exit', record.onExit) } catch { /* ignore */ }
  }

  const enterDegraded = (): void => {
    probeDegraded = false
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

  const probeGateBlock = (): { state: OsObserverStatus['state']; detail?: string } | null => {
    let perm: { supported: boolean; tccGranted: boolean; detail?: string }
    try {
      perm = options.probePermissions(platform)
    } catch {
      perm = { supported: false, tccGranted: false }
    }
    if (!perm.supported) return perm.detail ? { state: 'unsupported', detail: perm.detail } : { state: 'unsupported' }
    if (platform === 'darwin' && !perm.tccGranted) {
      return perm.detail ? { state: 'permission-required', detail: perm.detail } : { state: 'permission-required' }
    }
    if (platform === 'win32' && !desiredDisclosureAcked) {
      return perm.detail ? { state: 'disclosure-required', detail: perm.detail } : { state: 'disclosure-required' }
    }
    return null
  }

  const applyGateBlock = (block: { state: OsObserverStatus['state']; detail?: string }): void => {
    probeDegraded = false
    status = block.detail
      ? { platform, state: block.state, detail: block.detail }
      : { platform, state: block.state }
  }

  const syncLastNotifiedStatus = (): void => {
    lastNotifiedStatus = { ...status }
  }

  const notifyStatusChanged = (): void => {
    if (sameStatus(lastNotifiedStatus, status)) return
    lastNotifiedStatus = { ...status }
    try { options.onStatusChanged?.({ ...status }) } catch { /* 监听异常不外溢到托管器 */ }
  }

  const scheduleRetry = (): void => {
    if (retryTimer || !desiredEnabled) return
    retryTimer = setTimeout(() => {
      retryTimer = undefined
      if (!desiredEnabled || current) return
      // 权限/披露门禁不再允许时终止重试并落到对应非 active 门禁状态。
      const block = probeGateBlock()
      if (block) {
        applyGateBlock(block)
        notifyStatusChanged()
        return
      }
      if (records.size > 0) {
        // 仍有未回收的旧子进程存活：绝不 fork 重叠的全局 tap，继续有界延迟重试。
        scheduleRetry()
        return
      }
      const attempt = startWorker()
      if (attempt.ready) {
        void attempt.ready.then(() => { notifyStatusChanged() }, () => { notifyStatusChanged() })
      } else {
        notifyStatusChanged()
      }
    }, FORK_RETRY_DELAY_MS)
    retryTimer.unref?.()
  }

  /** 记录一次启动失败并置 `degraded` 有界诊断（纯状态迁移，不触碰子进程句柄与 Promise）。 */
  const markStartupFailure = (rawReason: string): OsObserverStatus => {
    if (!desiredEnabled) return status
    probeDegraded = false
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
    return status
  }

  /** 常驻 exit reaper：只在真实 exit 到达时回收记录；启动失败/kill 不会提前摘掉它。 */
  const reapRecord = (record: ChildRecord, code: number): void => {
    if (record.reaped) return
    record.reaped = true
    clearStartupTimer(record)
    detachAllListeners(record)
    records.delete(record.child)
    const wasCurrent = current === record.child
    if (wasCurrent) current = undefined
    if (wasCurrent) probeDegraded = false

    const phase = record.phase
    let waiterStatus = status
    if (phase === 'starting' && wasCurrent && desiredEnabled) {
      // 非主动停机情况下 ready 前自行退出：记一次启动失败。
      waiterStatus = markStartupFailure(`worker exited before native ready (code ${String(code)})`)
    }

    const waiters = [...record.stopWaiters]
    record.stopWaiters.clear()
    for (const w of waiters) {
      try { w() } catch { /* ignore */ }
    }
    record.resolveReady(waiterStatus)

    if (phase !== 'ready' || !wasCurrent || !desiredEnabled) return
    // 已确认 active 后的运行期退出：不谎报 active，预算内重启（若有未回收旧进程则推迟到回收后）。
    if (recordCrash()) {
      status = { platform, state: 'degraded', detail: '系统操作观察进程意外退出，正在重新启动。' }
      if (records.size === 0) {
        const attempt = startWorker()
        if (attempt.ready) {
          void attempt.ready.then(() => { notifyStatusChanged() }, () => { notifyStatusChanged() })
        } else {
          notifyStatusChanged()
        }
      } else {
        notifyStatusChanged()
        scheduleRetry()
      }
    } else {
      notifyStatusChanged()
    }
  }

  const failStartup = (record: ChildRecord, rawReason: string, killChild: boolean): void => {
    if (record.reaped || record.phase !== 'starting') return
    record.phase = 'retiring'
    detachMessageListener(record)
    clearStartupTimer(record)
    if (current === record.child) current = undefined

    const failureStatus = markStartupFailure(rawReason)
    // 先以失败状态结算 ready waiter 再 kill：kill 可能同步触发 exit，绝不能以 starting 状态抢先结算。
    record.resolveReady(failureStatus)

    if (killChild) {
      // kill 不退出也不丢弃 records 跟踪：常驻 exit reaper 持续监听直到真实退出。
      try { record.child.kill() } catch { /* ignore */ }
    }
  }

  const onRecordMessage = (record: ChildRecord, msg: WorkerOutboundMessage): void => {
    if (record.reaped || current !== record.child || !desiredEnabled || record.phase === 'retiring') return
    if (!msg || typeof msg !== 'object') return
    if (msg.type === 'ready') {
      if (record.phase !== 'starting') return
      record.phase = 'ready'
      clearStartupTimer(record)
      probeDegraded = false
      status = { platform, state: 'active' }
      record.resolveReady(status)
      return
    }
    if (msg.type === 'probe-health') {
      // 仅已 ready 的当前子进程有效前景探针健康信号可迁移状态：持续不可用 → degraded（有界 detail），
      // 恢复可用 → 仅撤销本健康原因造成的 degraded 回到 active，不复活其他失败状态。
      if (record.phase !== 'ready' || typeof msg.available !== 'boolean') return
      if (msg.available) {
        if (probeDegraded) {
          probeDegraded = false
          status = { platform, state: 'active' }
          notifyStatusChanged()
        }
      } else {
        probeDegraded = true
        status = { platform, state: 'degraded', detail: boundDetail(PROBE_UNAVAILABLE_DETAIL) }
        notifyStatusChanged()
      }
      return
    }
    if (msg.type === 'error') {
      const detail = typeof msg.message === 'string' && msg.message.length > 0
        ? msg.message
        : 'native worker reported startup error'
      failStartup(record, detail, true)
      return
    }
    if (msg.type === 'batch' && msg.batch) {
      try { options.onBatch(msg.batch) } catch { /* 消费方异常不外溢到托管器 */ }
    }
  }

  /** Forks a worker and starts native init; `ready` settles on native ready, start failure, stop, or real exit. */
  function startWorker(): StartAttempt {
    if (!desiredEnabled) return { status }
    if (current) {
      const rec = records.get(current)
      const ready = rec && rec.phase === 'starting' ? rec.readyPromise : undefined
      return ready ? { status, ready } : { status }
    }
    if (records.size > 0) {
      // 有未回收的旧子进程仍存活：诚实处于非 active degraded，并等待其回收后再启动。
      status = { platform, state: 'degraded', detail: WAIT_REAP_DETAIL }
      scheduleRetry()
      return { status }
    }
    const block = probeGateBlock()
    if (block) {
      applyGateBlock(block)
      return { status }
    }

    let child: OsWorkerProcess
    try {
      child = options.fork()
    } catch (error) {
      markStartupFailure(reasonFromError(error))
      return { status }
    }

    let resolveReady!: (value: OsObserverStatus) => void
    const readyPromise = new Promise<OsObserverStatus>((resolve) => {
      resolveReady = resolve
    })
    const record: ChildRecord = {
      child,
      phase: 'starting',
      reaped: false,
      messageAttached: true,
      readyPromise,
      resolveReady,
      stopWaiters: new Set(),
      onMessage: msg => onRecordMessage(record, msg),
      onExit: code => reapRecord(record, code),
    }

    records.set(child, record)
    current = child
    probeDegraded = false
    status = { platform, state: 'degraded', detail: STARTING_DETAIL }

    child.on('message', record.onMessage)
    child.on('exit', record.onExit)
    record.startupTimer = setTimeout(() => {
      if (!record.reaped && record.phase === 'starting') {
        failStartup(record, 'worker startup timed out waiting for native ready', true)
      }
    }, STARTUP_TIMEOUT_MS)
    record.startupTimer.unref?.()

    try {
      child.postMessage({ type: 'start', selfPid })
    } catch (error) {
      failStartup(record, reasonFromError(error), true)
    }

    return { status, ready: record.readyPromise }
  }

  const retireRecord = (record: ChildRecord): void => {
    if (record.reaped) return
    record.phase = 'retiring'
    detachMessageListener(record)
    clearStartupTimer(record)
    if (current === record.child) current = undefined
  }

  /**
   * 针对当前所有未回收子进程执行停机：先发 stop、预算内提前 kill、`budget` 硬 deadline。
   * 全部真实 exit 才 resolve；硬 deadline 未全部退出则有界诊断 + reject，同时后台 exit reaper 继续回收。
   */
  const stopLiveWorkers = async (timeoutMs = DEFAULT_STOP_TIMEOUT_MS): Promise<void> => {
    clearRetryTimer()
    probeDegraded = false
    if (status.state === 'active') status = { platform, state: 'disabled' }
    const targets = [...records.values()].filter(r => !r.reaped)
    const budget = Number.isFinite(timeoutMs) && timeoutMs >= 0 ? timeoutMs : DEFAULT_STOP_TIMEOUT_MS
    const killDelay = budget > STOP_KILL_GRACE_MS * 2
      ? budget - STOP_KILL_GRACE_MS
      : Math.floor(budget / 2)

    for (const r of targets) {
      retireRecord(r)
      r.resolveReady(status)
    }
    if (targets.length === 0) return

    await new Promise<void>((resolve, reject) => {
      let finished = false
      const remaining = new Set<ChildRecord>(targets)
      const cleanup = (): void => {
        clearTimeout(killTimer)
        clearTimeout(deadlineTimer)
        for (const r of targets) r.stopWaiters.delete(onOneExit)
      }
      const finishOk = (): void => {
        if (finished) return
        finished = true
        cleanup()
        resolve()
      }
      const onOneExit = (): void => {
        for (const r of targets) {
          if (r.reaped) remaining.delete(r)
        }
        if (remaining.size === 0) finishOk()
      }

      const killTimer = setTimeout(() => {
        if (finished) return
        try { options.onDiagnostic?.(FORCE_KILL_DIAGNOSTIC) } catch { /* ignore */ }
        for (const r of remaining) {
          if (r.reaped) continue
          try { r.child.kill() } catch { /* ignore */ }
        }
      }, killDelay)

      const deadlineTimer = setTimeout(() => {
        if (finished) return
        finished = true
        cleanup()
        try { options.onDiagnostic?.(STOP_TIMEOUT_DIAGNOSTIC) } catch { /* ignore */ }
        const state = status.state === 'active' ? 'disabled' : status.state
        status = { platform, state, detail: STOP_TIMEOUT_STATUS_DETAIL }
        reject(new Error(
          `OS observer stop timed out after ${String(budget)} ms (${String(remaining.size)} worker(s) unreaped)`,
        ))
      }, budget)

      for (const r of targets) {
        r.stopWaiters.add(onOneExit)
      }
      for (const r of targets) {
        if (finished) break
        if (r.reaped) continue
        try { r.child.postMessage({ type: 'stop' }) } catch { /* ignore */ }
      }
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
        desiredDisclosureAcked = input.disclosureAcked
        if (!input.enabled) {
          probeDegraded = false
          status = { platform, state: 'disabled' }
          try {
            await stopLiveWorkers(DEFAULT_STOP_TIMEOUT_MS)
            status = { platform, state: 'disabled' }
          } finally {
            // 停机超时 reject 时也复位崩溃窗口，避免旧崩溃计数把下次启用误压进 degraded。
            crashTimestamps = []
          }
          return { status }
        }

        const block = probeGateBlock()
        if (block) {
          applyGateBlock(block)
          await stopLiveWorkers(DEFAULT_STOP_TIMEOUT_MS)
          applyGateBlock(block)
          return { status }
        }

        if (current) return startWorker()
        if (status.state !== 'degraded') return startWorker()
        if (records.size > 0) {
          status = { platform, state: 'degraded', detail: WAIT_REAP_DETAIL }
          scheduleRetry()
        }
        return { status }
      })

      // 在串行启停队列之外等待原生 ready，避免启动等待阻塞并发 stop() 的总停机预算。
      if (attempt.ready) await attempt.ready
      syncLastNotifiedStatus()
      return { ...status }
    },
    async recheckPermissions() {
      const attempt = await enqueue(async (): Promise<StartAttempt> => {
        if (!desiredEnabled || status.state !== 'permission-required' || current) {
          return { status }
        }
        const block = probeGateBlock()
        if (block) {
          applyGateBlock(block)
          return { status }
        }
        return startWorker()
      })
      if (attempt.ready) await attempt.ready
      notifyStatusChanged()
      return { ...status }
    },
    getStatus: () => ({ ...status }),
    async stop(timeoutMs = DEFAULT_STOP_TIMEOUT_MS) {
      // 同步立即使非 active：即使调用方在同一 tick 查询 getStatus()，也不会在停机期间读到 active。
      desiredEnabled = false
      probeDegraded = false
      status = { platform, state: 'disabled' }
      await enqueue(async () => {
        desiredEnabled = false
        probeDegraded = false
        status = { platform, state: 'disabled' }
        await stopLiveWorkers(timeoutMs)
        crashTimestamps = []
        status = { platform, state: 'disabled' }
      })
      syncLastNotifiedStatus()
    },
  }
}
