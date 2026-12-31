/**
 * 应用内主会话 + 子会话上卷采集器与 OS 片段采集器（spec §6.1–§6.4）。
 *
 * - 根会话解析只走公开 `sessionChainOf`（绝不引用 bridge 私有 `childActivityOf`）。
 * - 正向终态白名单：仅 `turn/end` `reasonKind === 'completed'` 且本回合（含任一上卷子会话）
 *   无 `agent/error` 污点、子会话无异常终态才结算；`agent/status: idle` 不在事件契约内，
 *   没有 `turn/end: completed` 绝不入账。
 * - 业务 2 项（自动化/`huaanworkUnattended` 沿 `sessionChainOf` 溯源、知识库整理槽）+
 *   技术自保 4 项（发现槽自身、非成功/污染终态、磁盘技能/智能体草稿含损坏 JSON、显式 `/name`
 *   或 `skill` 工具命中）排除；低信号闲聊去噪。
 * - 有界内存：`MAX_TRACKED_SESSIONS = 256`（按最近活跃淘汰）、单回合 `64` 条工具事件、
 *   `session/disposed` 即时回收、子会话→根会话归因缓存与已删会话墓碑有界 LRU、`dispose()` 清理全部缓冲与定时器。
 * - 所有 `ObservedTaskUnit` 字段在投递 `indexStore.record` 前由纯函数预计算并脱敏；
 *   异步重评单飞合并、损坏状态 fail-closed、`dispose`/`isEnabled` 变化门控。
 */

import { randomUUID } from 'node:crypto'
import { maskSecrets } from '../../mask-secrets.ts'
import { isSensitiveOsAppName, SENSITIVE_TITLE_RE } from '../../os-observer/sanitizer.ts'
import { AUTO_SESSION_PREFIX, LEGACY_CHAT_AUTO_SESSION_PREFIX } from '../automation-session-ids.ts'
import { parentSessionOf, sessionChainOf } from '../child-sessions.ts'
import { isKbOrganizeSessionId } from '../knowledge/session-ids.ts'
import { hasAgentCreationDraftOnDisk, hasSkillCreationDraftOnDisk } from '../skill-creation-drafts.ts'
import type { SkillDiscoveryTurnActivityEvent } from './activity.ts'
import {
  buildIntentSummary,
  buildToolBackbone,
  detectStructuredConstraints,
  extractExplicitRefs,
  extractFileExtensions,
  extractIntentTokens,
  type DiscoveryIndexStore,
  type EligibleCluster,
  type ToolBackboneInput,
} from './index-store.ts'
import { isSkillDiscoverySessionId } from './session-ids.ts'
import type { SkillSuggestionStore } from './suggestion-store.ts'
import type { ObservedTaskUnit, OsActivityBatch, OsActivityEvent } from './types.ts'

export const MAX_TRACKED_SESSIONS = 256
export const MAX_TOOL_EVENTS_PER_TURN = 64
export const MAX_CHILD_ROOT_CACHE = 1_024
export const MAX_REMOVED_SESSION_TOMBSTONES = 1_024

const OS_IDLE_GAP_MS = 30_000
const OS_MAX_DURATION_MS = 5 * 60_000
const OS_MAX_FOLDED_STEPS = 64
/** 纯重复折叠事件在 5 分钟窗口内的原始缓冲兜底上限，防内存无界增长。 */
const OS_MAX_RAW_EVENTS_PER_EPISODE = 2_048
const MAX_PROMPT_HINTS = 8
const MAX_TOOL_ARG_CHARS = 1_024
const MAX_TOOL_NAME_CHARS = 200
const MAX_COMMITTED_ANCHORS = 256
const MAX_OS_SUMMARY_EVENTS = 200
const MAX_OS_TITLE_CODE_POINTS = 60
const REMOVAL_FLUSH_TIMEOUT_MS = 1_000

export interface DiscoveryCollectorDeps {
  profileDir: string
  isEnabled: () => boolean
  indexStore: DiscoveryIndexStore
  suggestionStore: SkillSuggestionStore
  listExistingSkills: () => Promise<ReadonlyArray<{ name: string; description: string }>>
  isUnattended: (sessionId: string) => boolean
  ownsChildRun: (sessionId: string) => boolean
  hasActiveChildRuns?: (rootSessionId: string) => boolean
  currentTurnAnchorId?: (sessionId: string) => string | undefined
  resolveEndpointTier: (sessionId: string) => 'local-lan' | 'remote'
  onCandidateReady: (cluster: EligibleCluster) => void
  /** C8-4:删会话时取消引用该会话的在途/排队簇(host 接线到 runner.cancelForSession)。 */
  cancelClusterForSession?: (sessionId: string) => void
  onSuggestionsChanged: () => void
  now?: () => number
}

export type DiscoveryCollector = {
  onTurnStart(input: { sessionId: string; rawText: string; turnAnchorId?: string; explicitSkillName?: string }): void
  handleTurnActivity(event: SkillDiscoveryTurnActivityEvent): void
  onOsActivityBatch(batch: OsActivityBatch): void
  onSessionRemoved(sessionId: string): Promise<void>
  drainPendingRemovals(timeoutMs?: number): Promise<void>
  triggerReevaluation(reason: string): Promise<void>
  /** I13-1:热关时清掉已装填的 osIdleTimer 与 OS 缓冲,防止关开关后仍结算落盘。 */
  onDisabled(): void
  dispose(): void
}

type SourcedToolEvent = { sourceSessionId: string; input: ToolBackboneInput }
type SourcedPromptHint = { sourceSessionId: string; text: string }
type SourcedMcpRef = { sourceSessionId: string; ref: string }

type ActiveTurnState = {
  rawText: string
  turnAnchorId: string
  hitEnabledSkill: boolean
  hadAgentError: boolean
  hasChildSessions: boolean
  contributingChildSessionIds: Set<string>
  toolEvents: SourcedToolEvent[]
  promptHints: SourcedPromptHint[]
  mcpRefItems: SourcedMcpRef[]
  endpointTier: 'local-lan' | 'remote'
  lastActiveAt: number
}

export function isRetainableOsEpisode(
  events: readonly OsActivityEvent[],
  foldedBackbone: readonly string[],
): boolean {
  if (foldedBackbone.length < 2) return false
  const distinctApps = new Set(events.map((e) => e.appId).filter(Boolean))
  if (distinctApps.size >= 2) return true
  const semanticKinds = new Set(
    events
      .map((e) => e.action)
      .filter((action) => action.startsWith('os:'))
      .map((action) => action.split(':').slice(0, 2).join(':')),
  )
  return semanticKinds.size >= 2
}

// collector 内部订阅 Task 2 `ctx.huaanworkOnTurnActivity` 的根会话解析唯一入口：
function resolveRootSessionId(sessionId: string): string {
  const chain = sessionChainOf(sessionId)
  return chain.at(-1) ?? sessionId
}

function localDayKey(ms: number): string {
  const d = new Date(ms)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function codePointSlice(text: string, max: number): string {
  const chars = [...text]
  return chars.length > max ? chars.slice(0, max).join('') : text
}

function parseToolArgs(args: unknown): Record<string, unknown> {
  let value: unknown = args
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value)
    } catch {
      return {}
    }
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return {}
  return value as Record<string, unknown>
}

function boundedCommand(raw: string): string {
  return raw.length > MAX_TOOL_ARG_CHARS ? raw.slice(0, MAX_TOOL_ARG_CHARS) : raw
}

function extractToolBackboneInput(toolName: string, args: unknown, isChild: boolean): ToolBackboneInput {
  const obj = parseToolArgs(args)
  let path: string | undefined
  for (const key of ['file_path', 'path', 'filePath', 'file', 'notebook_path']) {
    const value = obj[key]
    if (typeof value === 'string' && value.trim().length > 0) {
      const flat = value.replace(/\s+/g, ' ').trim()
      path = flat.length > MAX_TOOL_ARG_CHARS ? flat.slice(flat.length - MAX_TOOL_ARG_CHARS) : flat
      break
    }
  }
  let command: string | undefined
  if (typeof obj['command'] === 'string' && obj['command'].length > 0) {
    command = boundedCommand(obj['command'])
  } else if ((toolName === 'bash' || toolName === 'pwsh') && typeof obj['cmd'] === 'string' && obj['cmd'].length > 0) {
    command = boundedCommand(obj['cmd'])
  }
  return {
    name: toolName.slice(0, MAX_TOOL_NAME_CHARS),
    isChild,
    ...(path !== undefined ? { path } : {}),
    ...(command !== undefined ? { command } : {}),
  }
}

function extractChildPromptHint(args: unknown): string | undefined {
  const obj = parseToolArgs(args)
  for (const key of ['prompt', 'task', 'description']) {
    const value = obj[key]
    if (typeof value === 'string' && value.trim().length > 0) {
      const masked = maskSecrets(value.replace(/\s+/g, ' ').trim())
      return codePointSlice(masked, MAX_TOOL_ARG_CHARS)
    }
  }
  return undefined
}

function normalizeOsBackboneToken(event: OsActivityEvent): string {
  const action = event.action
  if (action.startsWith('os:typing-burst')) return 'os:typing-burst'
  if (action.startsWith('app:')) {
    if (action.length > 4) return action
    const fallbackAppId = event.appId.trim().toLowerCase()
    return `app:${fallbackAppId.length > 0 ? fallbackAppId : 'unknown'}`
  }
  return action
}

/** 每项 IPC 事件的最小 wire shape 校验：非法项直接丢弃，绝不在 sort/trim/黑名单正则前抛出。 */
function isWireValidOsActivityEvent(value: unknown): value is OsActivityEvent {
  if (value === null || typeof value !== 'object') return false
  const candidate = value as Record<string, unknown>
  return (
    typeof candidate['timestamp'] === 'number' &&
    Number.isFinite(candidate['timestamp']) &&
    typeof candidate['appId'] === 'string' &&
    typeof candidate['windowTitle'] === 'string' &&
    typeof candidate['action'] === 'string' &&
    candidate['action'].length > 0
  )
}

function isBlacklistedOsEvent(event: OsActivityEvent): boolean {
  const strippedApp = event.appId.trim().replace(/^app:/iu, '')
  const slugApp = strippedApp.toLowerCase().replace(/[^a-z0-9._-]+/g, '-')
  if (
    isSensitiveOsAppName(strippedApp) ||
    isSensitiveOsAppName(slugApp) ||
    (event.action.startsWith('app:') && isSensitiveOsAppName(event.action.slice(4)))
  ) {
    return true
  }
  return SENSITIVE_TITLE_RE.test(event.windowTitle)
}

export function createDiscoveryCollector(deps: DiscoveryCollectorDeps): DiscoveryCollector {
  const now = deps.now ?? (() => Date.now())
  let disposed = false
  let osIdleTimer: ReturnType<typeof setTimeout> | undefined
  let reevalInFlight: Promise<void> | undefined
  let reevalQueued = false
  const activeTurns = new Map<string, ActiveTurnState>()
  const lastCommittedAnchors = new Map<string, string>()
  // 子会话 → 根会话归因缓存：父链在 subagent/end、session/disposed、releaseSessionRuntime 提前摘除后，
  // 晚到 isChild=false 子事件仍可归回原根会话（或识别出根已被删除），不会自立根回合结算。
  const childRootCache = new Map<string, string>()
  // 已删除会话墓碑：阻断删除后晚到的 tool/start + turn/end: completed 重新产出轨迹；有界 LRU。
  const removedSessionIds = new Map<string, true>()
  // K3-I2:跟踪在途删会话级联任务供 host.dispose() 有界排空。
  const pendingRemovals = new Set<Promise<void>>()

  let osEvents: OsActivityEvent[] = []
  let osFoldedSteps: string[] = []
  let osLastEventTs = 0
  let episodeSeqDay = ''
  let episodeSeq = 0

  const safeEndpointTier = (sessionId: string): 'local-lan' | 'remote' => {
    try {
      return deps.resolveEndpointTier(sessionId) === 'local-lan' ? 'local-lan' : 'remote'
    } catch {
      // 端点归属读取异常时 fail-closed 归入 local-lan（绝不允许未知轨迹被当作 remote 外发公网）。
      return 'local-lan'
    }
  }

  const safeOwnsChild = (sessionId: string): boolean => {
    try {
      return deps.ownsChildRun(sessionId)
    } catch {
      return false
    }
  }

  // 根会话子代理活跃状态读取异常时按仍活跃处理（返回 true）：宁可延后等后续根 turn/end，绝不把协作劈开成碎片。
  const safeHasActiveChildRuns = (rootSessionId: string): boolean => {
    if (deps.hasActiveChildRuns === undefined) return false
    try {
      return deps.hasActiveChildRuns(rootSessionId) === true
    } catch {
      return true
    }
  }

  const safeCurrentTurnAnchorId = (sessionId: string): string | undefined => {
    if (deps.currentTurnAnchorId === undefined) return undefined
    try {
      const id = deps.currentTurnAnchorId(sessionId)
      return typeof id === 'string' && id.length > 0 ? id : undefined
    } catch {
      return undefined
    }
  }

  const isExcludedSession = (sessionId: string): boolean => {
    // sessionChainOf 已含 self..root 且防环/限深；把 rootId 也并入检查以防超深链漏掉根前缀。
    const chain = sessionChainOf(sessionId)
    const ids = new Set<string>([sessionId, ...chain, resolveRootSessionId(sessionId)])
    for (const id of ids) {
      if (id.startsWith(AUTO_SESSION_PREFIX) || id.startsWith(LEGACY_CHAT_AUTO_SESSION_PREFIX)) return true
      if (isKbOrganizeSessionId(id) || isSkillDiscoverySessionId(id)) return true
      try {
        if (deps.isUnattended(id)) return true
      } catch {
        // 无人值守判据读取异常时 fail-closed 排除，避免自动化污染普通发现池。
        return true
      }
    }
    return false
  }

  const hasDraftOnDisk = (sessionId: string): boolean => {
    try {
      return (
        hasSkillCreationDraftOnDisk(deps.profileDir, sessionId) ||
        hasAgentCreationDraftOnDisk(deps.profileDir, sessionId)
      )
    } catch {
      return true
    }
  }

  const touchTurn = (rootId: string, turn: ActiveTurnState): void => {
    activeTurns.delete(rootId)
    activeTurns.set(rootId, turn)
  }

  const evictOverflowTurns = (): void => {
    while (activeTurns.size > MAX_TRACKED_SESSIONS) {
      const oldest = activeTurns.keys().next().value
      if (oldest === undefined) return
      activeTurns.delete(oldest)
    }
  }

  const rememberChildRoot = (sessionId: string, rootId: string): void => {
    if (sessionId === rootId) return
    childRootCache.delete(sessionId)
    childRootCache.set(sessionId, rootId)
    while (childRootCache.size > MAX_CHILD_ROOT_CACHE) {
      const oldest = childRootCache.keys().next().value
      if (oldest === undefined) break
      childRootCache.delete(oldest)
    }
  }

  const resolveAttributedRootId = (sessionId: string): string => {
    const liveRootId = resolveRootSessionId(sessionId)
    if (liveRootId !== sessionId) {
      rememberChildRoot(sessionId, liveRootId)
      return liveRootId
    }
    return childRootCache.get(sessionId) ?? sessionId
  }

  const rememberRemovedSession = (sessionId: string): void => {
    removedSessionIds.delete(sessionId)
    removedSessionIds.set(sessionId, true)
    while (removedSessionIds.size > MAX_REMOVED_SESSION_TOMBSTONES) {
      const oldest = removedSessionIds.keys().next().value
      if (oldest === undefined) break
      removedSessionIds.delete(oldest)
    }
  }

  const ensureActiveTurn = (rootId: string, timestamp: number): ActiveTurnState => {
    const existing = activeTurns.get(rootId)
    if (existing) {
      existing.lastActiveAt = Math.max(existing.lastActiveAt, timestamp)
      touchTurn(rootId, existing)
      return existing
    }
    const fresh: ActiveTurnState = {
      rawText: '',
      turnAnchorId: safeCurrentTurnAnchorId(rootId) ?? `turn-${randomUUID()}`,
      hitEnabledSkill: false,
      hadAgentError: false,
      hasChildSessions: false,
      contributingChildSessionIds: new Set(),
      toolEvents: [],
      promptHints: [],
      mcpRefItems: [],
      endpointTier: safeEndpointTier(rootId),
      lastActiveAt: timestamp,
    }
    activeTurns.set(rootId, fresh)
    evictOverflowTurns()
    return fresh
  }

  const onTurnStart = (input: {
    sessionId: string
    rawText: string
    turnAnchorId?: string
    explicitSkillName?: string
  }): void => {
    if (disposed || !deps.isEnabled()) return
    const sessionId = input.sessionId
    if (typeof sessionId !== 'string' || sessionId.length === 0) return
    // 显式开启新一轮用户回合说明该会话仍可正常使用，解除其已删墓碑；无活父链时清掉陈旧子归因。
    removedSessionIds.delete(sessionId)
    const rootId = resolveRootSessionId(sessionId)
    if (rootId !== sessionId) rememberChildRoot(sessionId, rootId)
    else childRootCache.delete(sessionId)
    if (isExcludedSession(rootId)) return
    if (sessionId !== rootId && isExcludedSession(sessionId)) return
    const explicitSkillName =
      typeof input.explicitSkillName === 'string' && input.explicitSkillName.trim().length > 0
        ? input.explicitSkillName
        : undefined
    const turn: ActiveTurnState = {
      rawText: typeof input.rawText === 'string' ? input.rawText : '',
      turnAnchorId:
        input.turnAnchorId !== undefined && input.turnAnchorId.length > 0
          ? input.turnAnchorId
          : `turn-${randomUUID()}`,
      hitEnabledSkill: explicitSkillName !== undefined,
      hadAgentError: false,
      hasChildSessions: false,
      contributingChildSessionIds: new Set(),
      toolEvents: [],
      promptHints: [],
      mcpRefItems: [],
      endpointTier: safeEndpointTier(rootId),
      lastActiveAt: now(),
    }
    // 新一轮用户发送开启新回合状态，绝不继承上一轮未结算污点或锚点。
    activeTurns.set(rootId, turn)
    touchTurn(rootId, turn)
    evictOverflowTurns()
  }

  const runReevaluationPass = async (): Promise<void> => {
    if (disposed || !deps.isEnabled()) return
    const [snapshot, existingSkills] = await Promise.all([
      deps.suggestionStore.readEligibilitySnapshot(),
      deps.listExistingSkills(),
    ])
    if (disposed || !deps.isEnabled()) return
    if (snapshot.stateCorrupt !== undefined) return // fail-closed：绝不用空过滤表放行候选
    const eligible = deps.indexStore.findEligibleClusters({
      existingSkills,
      cooldowns: snapshot.cooldowns,
      suppressed: snapshot.suppressed,
      pendingFingerprints: snapshot.pendingFingerprints,
      pendingCount: snapshot.pendingCount,
      nowMs: now(),
    })
    for (const cluster of eligible) {
      if (disposed || !deps.isEnabled()) break
      deps.onCandidateReady(cluster)
    }
  }

  const triggerReevaluation = (_reason: string): Promise<void> => {
    if (disposed || !deps.isEnabled()) return Promise.resolve()
    if (reevalInFlight) {
      reevalQueued = true
      return reevalInFlight
    }
    reevalInFlight = (async () => {
      try {
        do {
          reevalQueued = false
          await runReevaluationPass()
        } while (!disposed && reevalQueued)
      } catch {
        // 单次重评失败静默吸收，避免 fire-and-forget 触发 unhandledRejection
      } finally {
        reevalInFlight = undefined
      }
    })()
    return reevalInFlight
  }

  const commitMainSessionTurn = (rootId: string, turn: ActiveTurnState, completedAt: number): void => {
    try {
      const maskedRaw = maskSecrets(turn.rawText)
      // 在 buildIntentSummary 折叠换行之前做结构化约束判定，保留多行列表/表格事实。
      const hasStructuredConstraints = detectStructuredConstraints(maskedRaw)
      const toolInputs = turn.toolEvents.map((e) => e.input)
      const promptHintTexts = [...new Set(turn.promptHints.map((h) => h.text))]
      const mcpRefs = turn.mcpRefItems.map((m) => m.ref)
      const summarySource =
        turn.rawText.trim().length > 0
          ? turn.rawText
          : promptHintTexts.length > 0
            ? promptHintTexts.join(' ')
            : toolInputs.map((t) => t.name).join(' ')
      const intentSummary = buildIntentSummary(summarySource)
      const toolBackbone = buildToolBackbone(toolInputs)

      // 低信号去噪：无工具、无子会话、去噪文本 < 20 字符且无结构化约束（四项同时成立才丢）。
      if (
        toolInputs.length === 0 &&
        !turn.hasChildSessions &&
        [...intentSummary].length < 20 &&
        !hasStructuredConstraints
      ) {
        return
      }

      // 同一根会话 + 回合锚点只结算一次。
      if (lastCommittedAnchors.get(rootId) === turn.turnAnchorId) return
      lastCommittedAnchors.delete(rootId)
      lastCommittedAnchors.set(rootId, turn.turnAnchorId)
      while (lastCommittedAnchors.size > MAX_COMMITTED_ANCHORS) {
        const oldest = lastCommittedAnchors.keys().next().value
        if (oldest === undefined) break
        lastCommittedAnchors.delete(oldest)
      }

      const endpointTier: 'local-lan' | 'remote' =
        turn.endpointTier === 'local-lan' || safeEndpointTier(rootId) === 'local-lan' ? 'local-lan' : 'remote'
      const fileExtSources = [
        maskedRaw,
        ...toolInputs.flatMap((t) => (t.path !== undefined ? [t.path] : [])),
      ]
      const refTexts = [maskedRaw, ...promptHintTexts, ...mcpRefs]
      const draftUnit: Omit<ObservedTaskUnit, 'id' | 'clusterId'> = {
        sourceKind: 'main-session',
        sessionId: rootId,
        turnAnchorId: turn.turnAnchorId,
        completedAt,
        endpointTier,
        hasChildSessions: turn.hasChildSessions,
        ...(turn.contributingChildSessionIds.size > 0
          ? { contributingChildSessionIds: [...turn.contributingChildSessionIds].sort() }
          : {}),
        intentSummary,
        intentTokens: extractIntentTokens(intentSummary),
        toolBackbone,
        fileExtensions: extractFileExtensions(fileExtSources),
        explicitRefs: extractExplicitRefs('main-session', refTexts),
        hasStructuredConstraints,
      }
      deps.indexStore.record(draftUnit)
    } catch {
      // 单条轨迹预计算或入库失败绝不外溢到会话事件流。
      return
    }
    void triggerReevaluation('turn-completed')
  }

  const handleTurnActivity = (event: SkillDiscoveryTurnActivityEvent): void => {
    if (event.kind === 'session/disposed') {
      const rootId = resolveAttributedRootId(event.sessionId)
      if (rootId === event.sessionId) {
        activeTurns.delete(rootId)
        lastCommittedAnchors.delete(rootId)
      }
      return
    }
    if (disposed || !deps.isEnabled()) return
    if (removedSessionIds.has(event.sessionId)) return
    const rootId = resolveAttributedRootId(event.sessionId)
    if (removedSessionIds.has(rootId)) return
    if (isExcludedSession(rootId)) return
    if (event.sessionId !== rootId && isExcludedSession(event.sessionId)) return

    // tool/start 与 turn/end 共用同一子事件判据：晚到 isChild=false 子事件也不会被当成根回合结算。
    const isChildEvent =
      event.isChild ||
      event.sessionId !== rootId ||
      safeOwnsChild(event.sessionId) ||
      parentSessionOf(event.sessionId) !== undefined

    if (event.kind === 'agent/error') {
      const turn = ensureActiveTurn(rootId, event.timestamp)
      turn.hadAgentError = true
      touchTurn(rootId, turn)
      return
    }

    if (event.kind === 'tool/start') {
      const turn = ensureActiveTurn(rootId, event.timestamp)
      if (isChildEvent) {
        turn.hasChildSessions = true
        if (event.sessionId !== rootId) {
          turn.contributingChildSessionIds.add(event.sessionId)
        }
        if (turn.promptHints.length < MAX_PROMPT_HINTS) {
          const hint = extractChildPromptHint(event.arguments)
          if (
            hint !== undefined &&
            !turn.promptHints.some((entry) => entry.sourceSessionId === event.sessionId && entry.text === hint)
          ) {
            turn.promptHints.push({ sourceSessionId: event.sessionId, text: hint })
          }
        }
      }
      if (safeEndpointTier(event.sessionId) === 'local-lan') {
        turn.endpointTier = 'local-lan'
      }
      if (event.toolName === 'skill') {
        turn.hitEnabledSkill = true
      }
      if (turn.toolEvents.length < MAX_TOOL_EVENTS_PER_TURN) {
        turn.toolEvents.push({
          sourceSessionId: event.sessionId,
          input: extractToolBackboneInput(event.toolName, event.arguments, isChildEvent),
        })
        if (event.toolName.startsWith('mcp__')) {
          const server = event.toolName.slice(5).split('__')[0] ?? ''
          if (server.length > 0) {
            turn.mcpRefItems.push({ sourceSessionId: event.sessionId, ref: `mcp:${server.toLowerCase()}` })
          }
        }
      }
      return
    }

    // event.kind === 'turn/end'
    if (isChildEvent) {
      // 子会话异常终态只污染根回合污点，不提前结算根回合。
      if (event.reasonKind !== 'completed') {
        const turn = activeTurns.get(rootId)
        if (turn) turn.hadAgentError = true
      }
      return
    }
    const turn = activeTurns.get(rootId)
    if (!turn) return
    if (event.reasonKind !== 'completed' || turn.hadAgentError) {
      activeTurns.delete(rootId)
      return
    }
    // 根 dispatch turn 可能在子代理仍活跃时 completed；此时只保留并 touch 原回合状态，
    // 等子代理终态后的根续接 turn/end: completed 再一次结算（不查 draft、不另开随机锚点）。
    if (safeHasActiveChildRuns(rootId)) {
      turn.lastActiveAt = Math.max(turn.lastActiveAt, event.timestamp)
      touchTurn(rootId, turn)
      return
    }
    activeTurns.delete(rootId)
    if (turn.hitEnabledSkill || hasDraftOnDisk(rootId)) return
    commitMainSessionTurn(rootId, turn, event.timestamp)
  }

  const clearOsTimer = (): void => {
    if (osIdleTimer !== undefined) {
      clearTimeout(osIdleTimer)
      osIdleTimer = undefined
    }
  }

  const settleOsEpisode = (): void => {
    clearOsTimer()
    // I13-1:热关/退场后已装填的定时器到期不得再结算落盘(隐私);缓冲一并丢弃。
    if (disposed || !deps.isEnabled()) {
      osEvents = []
      osFoldedSteps = []
      return
    }
    if (osEvents.length === 0) {
      osFoldedSteps = []
      return
    }
    const events = osEvents
    const folded = osFoldedSteps
    osEvents = []
    osFoldedSteps = []

    try {
      const toolBackbone = buildToolBackbone(events.map((e) => ({ name: normalizeOsBackboneToken(e) })))
      if (!isRetainableOsEpisode(events, folded)) return

      const lastEvent = events[events.length - 1]
      const completedAt = lastEvent !== undefined && Number.isFinite(lastEvent.timestamp) ? lastEvent.timestamp : now()
      const dayKey = localDayKey(completedAt)
      if (episodeSeqDay !== dayKey) {
        episodeSeqDay = dayKey
        episodeSeq = 0
      }
      episodeSeq += 1

      const appIds = [...new Set(events.map((e) => e.appId).filter(Boolean))].sort()
      const segments: string[] = []
      let lastSegmentApp = ''
      for (const event of events.slice(0, MAX_OS_SUMMARY_EVENTS)) {
        const app = event.appId.trim()
        if (!app || app === lastSegmentApp) continue
        lastSegmentApp = app
        const title = codePointSlice(maskSecrets(event.windowTitle).replace(/\s+/g, ' ').trim(), MAX_OS_TITLE_CODE_POINTS)
        segments.push(title.length > 0 ? `${app}(${title})` : app)
      }
      const intentSummary = buildIntentSummary(`os: ${segments.join(' -> ')}`)
      const draftUnit: Omit<ObservedTaskUnit, 'id' | 'clusterId'> = {
        sourceKind: 'os-activity',
        sessionId: `os-episode:${dayKey}:${episodeSeq}`,
        turnAnchorId: randomUUID(),
        completedAt,
        osAppIds: appIds,
        intentSummary,
        intentTokens: extractIntentTokens(intentSummary),
        toolBackbone,
        fileExtensions: extractFileExtensions(events.slice(0, 500).map((e) => maskSecrets(e.windowTitle))),
        explicitRefs: extractExplicitRefs(
          'os-activity',
          appIds.map((app) => (app.startsWith('app:') ? app : `app:${app}`)),
        ),
        hasStructuredConstraints: detectStructuredConstraints(intentSummary),
      }
      deps.indexStore.record(draftUnit)
    } catch {
      return
    }
    void triggerReevaluation('os-episode')
  }

  const scheduleOsIdleTimer = (): void => {
    clearOsTimer()
    if (disposed || osEvents.length === 0) return
    osIdleTimer = setTimeout(() => {
      osIdleTimer = undefined
      settleOsEpisode()
    }, OS_IDLE_GAP_MS)
    osIdleTimer.unref?.()
  }

  const onOsActivityBatch = (batch: OsActivityBatch): void => {
    if (disposed) return
    if (!deps.isEnabled()) {
      clearOsTimer()
      osEvents = []
      osFoldedSteps = []
      return
    }
    if (!batch || !Array.isArray(batch.events)) return
    const sorted = batch.events.filter(isWireValidOsActivityEvent).sort((a, b) => a.timestamp - b.timestamp)
    for (const event of sorted) {
      if (isBlacklistedOsEvent(event)) continue
      if (osEvents.length > 0) {
        const lastTs = osLastEventTs
        const first = osEvents[0]
        const firstTs = first !== undefined ? first.timestamp : lastTs
        const token = normalizeOsBackboneToken(event)
        const lastFolded = osFoldedSteps[osFoldedSteps.length - 1]
        const startsNewFold = token !== lastFolded
        if (
          // M6:时钟回拨得负差值 → 立即切分,单集内 completedAt 绝不倒退。
          event.timestamp < lastTs ||
          event.timestamp - lastTs >= OS_IDLE_GAP_MS ||
          event.timestamp - firstTs >= OS_MAX_DURATION_MS ||
          (startsNewFold && osFoldedSteps.length >= OS_MAX_FOLDED_STEPS) ||
          osEvents.length >= OS_MAX_RAW_EVENTS_PER_EPISODE
        ) {
          settleOsEpisode()
        }
      }
      osEvents.push(event)
      osLastEventTs = event.timestamp
      const token = normalizeOsBackboneToken(event)
      if (osFoldedSteps[osFoldedSteps.length - 1] !== token) {
        osFoldedSteps.push(token)
      }
      scheduleOsIdleTimer()
    }
  }

  const flushIndexBestEffort = async (): Promise<void> => {
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      await Promise.race([
        deps.indexStore.flush().catch(() => undefined),
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, REMOVAL_FLUSH_TIMEOUT_MS)
          timer.unref?.()
        }),
      ])
    } catch {
      // best-effort 持久化：删除隐私数据绝不因 flush 失败而回滚
    } finally {
      if (timer !== undefined) clearTimeout(timer)
    }
  }

  const runSessionRemoved = async (sessionId: string): Promise<void> => {
    if (typeof sessionId !== 'string' || sessionId.length === 0) return
    // C8-4:先取消引用该会话的在途批次并撤下相关排队簇,再做轨迹/候选清理;
    // 墓碑只拦采集,拦不住已在途的写盘,取消闩锁 + 写后回滚兜底。
    try {
      deps.cancelClusterForSession?.(sessionId)
    } catch {
      // 取消异常不阻断隐私清理链路。
    }
    // 隐私清理不受 isEnabled 门控：关闭开关或删除会话时同样级联清除已采轨迹与受影响候选。
    rememberRemovedSession(sessionId)
    activeTurns.delete(sessionId)
    lastCommittedAnchors.delete(sessionId)
    // 保留 childRootCache 归因映射以便把子会话晚到事件解析回已删根墓碑，仅清理内存回合槽。
    for (const [childId, rootId] of childRootCache) {
      if (rootId === sessionId) {
        activeTurns.delete(childId)
        lastCommittedAnchors.delete(childId)
      }
    }
    for (const turn of activeTurns.values()) {
      const deletedChildId = turn.contributingChildSessionIds.delete(sessionId)
      const prevTools = turn.toolEvents.length
      const prevHints = turn.promptHints.length
      const prevRefs = turn.mcpRefItems.length
      // K3-I3:删除进行中子会话时同步剥离其已上卷的工具事件、提示词与 mcp 引用，
      // 防止根回合完成后这些数据以 rootId 落盘而失去按 childId 清理的能力；endpointTier 保守不降级。
      turn.toolEvents = turn.toolEvents.filter((entry) => entry.sourceSessionId !== sessionId)
      turn.promptHints = turn.promptHints.filter((entry) => entry.sourceSessionId !== sessionId)
      turn.mcpRefItems = turn.mcpRefItems.filter((entry) => entry.sourceSessionId !== sessionId)
      if (
        deletedChildId ||
        turn.toolEvents.length !== prevTools ||
        turn.promptHints.length !== prevHints ||
        turn.mcpRefItems.length !== prevRefs
      ) {
        turn.hasChildSessions =
          turn.contributingChildSessionIds.size > 0 ||
          turn.toolEvents.some((entry) => entry.input.isChild === true) ||
          turn.promptHints.length > 0
      }
    }

    let removedUnits = 0
    try {
      removedUnits = deps.indexStore.removeSession(sessionId)
    } catch {
      // 索引清理失败不阻断暂存候选撤销
    }
    // 索引写盘与暂存候选撤销落在互不重叠的两组文件上，并发执行避免慢盘下前者单独耗尽 200 ms 退场排空预算。
    const flushTask: Promise<void> = removedUnits > 0 ? flushIndexBestEffort() : Promise.resolve()
    const reconcileTask: Promise<number> = (async () => {
      try {
        return await deps.suggestionStore.reconcileSessionRemoval(sessionId)
      } catch {
        // 暂存清理失败不抛出给 releaseSessionRuntime 删除链路
        return 0
      }
    })()
    const [, removedSuggestions] = await Promise.all([flushTask, reconcileTask])
    if (removedUnits > 0 || removedSuggestions > 0) {
      try {
        deps.onSuggestionsChanged()
      } catch {
        // 广播回调异常不影响已完成的删除清理
      }
    }
  }

  const onSessionRemoved = (sessionId: string): Promise<void> => {
    const task = runSessionRemoved(sessionId)
    pendingRemovals.add(task)
    const cleanup = (): void => {
      pendingRemovals.delete(task)
    }
    void task.then(cleanup, cleanup)
    return task
  }

  const drainPendingRemovals = async (timeoutMs = 200): Promise<void> => {
    if (pendingRemovals.size === 0) return
    const budget = Number.isFinite(timeoutMs) && timeoutMs >= 0 ? timeoutMs : 200
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      await Promise.race([
        Promise.allSettled([...pendingRemovals]),
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, budget)
          timer.unref?.()
        }),
      ])
    } finally {
      if (timer !== undefined) clearTimeout(timer)
    }
  }

  return {
    onTurnStart,
    handleTurnActivity,
    onOsActivityBatch,
    onSessionRemoved,
    drainPendingRemovals,
    triggerReevaluation,
    onDisabled() {
      clearOsTimer()
      osEvents = []
      osFoldedSteps = []
    },
    dispose() {
      disposed = true
      reevalQueued = false
      clearOsTimer()
      osEvents = []
      osFoldedSteps = []
      activeTurns.clear()
      lastCommittedAnchors.clear()
      childRootCache.clear()
      removedSessionIds.clear()
    },
  }
}
