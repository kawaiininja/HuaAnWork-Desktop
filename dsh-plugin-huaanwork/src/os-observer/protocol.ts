import type { OsActivityBatch } from '../huaanwork-host/skill-discovery/types.ts'

export type WorkerInboundMessage =
  | { type: 'start'; selfPid: number }
  | { type: 'stop' }

export type WorkerOutboundMessage =
  | { type: 'ready' }
  | { type: 'batch'; batch: OsActivityBatch }
  | { type: 'error'; message: string }
  /** 前景窗口探针健康信号：连续不可用后上报 false，恢复可用后上报 true；有界且仅在状态变化时发送。 */
  | { type: 'probe-health'; available: boolean }
