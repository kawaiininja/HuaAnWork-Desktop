export const UUID_V4_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

export type SkillSuggestionTriggerKind = 'cross-session' | 'single-session'

export type ObservedTaskUnit = {
  id: string
  sourceKind: 'main-session' | 'os-activity'
  sessionId: string
  turnAnchorId: string
  completedAt: number
  endpointTier?: 'local-lan' | 'remote'
  hasChildSessions?: boolean
  contributingChildSessionIds?: string[]
  osAppIds?: string[]
  intentSummary: string
  intentTokens: string[]
  toolBackbone: string[]
  fileExtensions: string[]
  explicitRefs: string[]
  hasStructuredConstraints: boolean
  clusterId: string
}

export type SkillSuggestionProposal = {
  name: string
  description: string
  whenToUse: string
  body: string
}

export type SkillSuggestionEvidence = {
  triggerKind: SkillSuggestionTriggerKind
  hitCount: number
  sessionCount: number
  windowDays: number
  hasChildSessions?: boolean
  osAppIds?: string[]
  sampleTitles: string[]
}

export type SkillSuggestionRecord = {
  schemaVersion: 1
  suggestionId: string
  sourceKind: 'main-session' | 'os-activity'
  patternFingerprint: string
  status: 'pending'
  createdAt: string
  expiresAt: string
  sourceSessionId?: string
  contributingSessionIds: string[]
  proposal: SkillSuggestionProposal
  summarySteps: string[]
  evidence: SkillSuggestionEvidence
}

export type SkillDiscoveryStateFile = {
  schemaVersion: 1
  cooldowns: Record<string, number>
  suppressedFingerprints: string[]
  dailyQuotaDate: string
  dailyRunsUsed: number
}

export type OsObserverState =
  | 'active'
  | 'permission-required'
  | 'disclosure-required'
  | 'degraded'
  | 'disabled'
  | 'unsupported'

export type OsObserverStatus = {
  platform: string
  state: OsObserverState
  detail?: string
}

export type OsSemanticAction =
  | 'os:copy'
  | 'os:paste'
  | 'os:save'
  | 'os:find'
  | 'os:switch-app'
  | 'os:typing-burst:short'
  | 'os:typing-burst:medium'
  | 'os:typing-burst:long'
  | 'os:click'
  | 'os:dblclick'
  | 'os:rclick'
  | 'os:drag'
  | 'os:scroll'
  | `os:shortcut:${string}`

export type OsActivityEvent = {
  timestamp: number
  appId: string
  windowTitle: string
  action: OsSemanticAction | `app:${string}`
  durationMs?: number
}

export type OsActivityBatch = {
  batchId: string
  sentAt: number
  events: OsActivityEvent[]
}
