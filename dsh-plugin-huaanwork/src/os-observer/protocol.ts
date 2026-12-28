import type { OsActivityBatch } from '../huaanwork-host/skill-discovery/types.ts'

export type WorkerInboundMessage =
  | { type: 'start'; selfPid: number }
  | { type: 'stop' }

export type WorkerOutboundMessage =
  | { type: 'ready' }
  | { type: 'batch'; batch: OsActivityBatch }
  | { type: 'error'; message: string }
