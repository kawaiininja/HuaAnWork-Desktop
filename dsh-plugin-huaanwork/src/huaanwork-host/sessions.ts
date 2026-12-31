import { existsSync, statSync } from 'node:fs'
import { readdir, rm, unlink } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'

import {
  detachAgentTools,
  isAgentToolAttached,
  releaseAttachmentPending,
  type AttachmentMaps,
} from '../huaanwork-guardrails/agent-attachments.ts'
import { EXPERT_TEAM_DISPATCH_TOOL } from '../huaanwork-guardrails/expert-team-dispatch.ts'
import { forgetConfirmedTarget, settlePlanReview } from '../huaanwork-guardrails/question-answerer.ts'
import { answerRouteInput, cancelRouteInput, clearInvalidRoute, releaseRouteInput } from '../huaanwork-guardrails/route-tool-plugin.ts'
import type { SessionSummary } from '../client-huaanwork/rpc-types.ts'
import {
  attachCreationTools,
  CREATION_TOOLS,
  detectAgentCreationIntent,
  detectCreateAgentCommand,
  detachCreationTools,
  getAgentPackageHost,
  injectCreateAgentSkill,
  noteCreationTurn,
} from './agent-package/creation.ts'
import { CorruptAgentPackageDraftError, discardAgentPackageDraft, isAgentCancelText } from './agent-package/drafts.ts'
import type { AgentPackageActiveTurnRegistry } from './agent-package/host.ts'
import type { AgentPackageTeamRequests } from './agent-package/types.ts'
import { dispatchAt, parseAtInvoke } from './agent-invoke.ts'
import { isCreationCancelText } from './creation-utterances.ts'
import {
  attachSkillCreationTools,
  CREATE_SKILL_COMMAND,
  detectSkillCreationIntent,
  detachSkillCreationTools,
  getSkillCreationHost,
  injectCreateSkill,
  SKILL_CREATION_TOOLS,
} from './skill-creation.ts'
import { CorruptSkillCreationDraftError, discardSkillCreationDraft, hasAgentCreationDraftOnDisk } from './skill-creation-drafts.ts'
import { invokeSkillText } from './skill-invoke.ts'
import { AUTO_SESSION_PREFIX } from './automation-session-ids.ts'
import {
  incompleteArtifactCleanup,
  removeArtifactsOfSession,
  type ArtifactCleanupReport,
} from './artifacts-host.ts'
import { resolveApproval, type ApprovalMap, type ApprovalResult } from './approvals.ts'
import type { AgentsHost } from './agents-host.ts'
import {
  childrenOf,
  forgetChildSession,
  forgetChildSessions,
} from './child-sessions.ts'
import { freshSessionIdFor, sessionIdFor } from './session-id.ts'
import type { ExpertTeamRunRegistry } from './expert-team/runs.ts'
import {
  dispatchExpertTeam,
  expertTeamTaskText,
  objectTopLevelClientMessageId,
  resolveFollowupClientMessageId,
} from './expert-team/session.ts'
import type { ExpertTeamStore } from './expert-team/types.ts'
import { disposeExpertTeamObservers } from './expert-team/observer.ts'
import type { ExpertTeamCoordinator } from './expert-team/coordinator.ts'
import { sampleFrozenTurnKnowledge } from './knowledge/claimed-hook.ts'
import type { ChildTurnKnowledge, FrozenKbRef, FrozenTurnKnowledge } from './knowledge/freeze.ts'
import { getKnowledgeHost } from './knowledge/host-ref.ts'
import type { SessionKnowledgeMount } from './knowledge/session-store.ts'
import { KB_QUERY_TOOLS } from './knowledge/tool-names.ts'
import { isKbOrganizeSessionId } from './knowledge/session-ids.ts'
import { isSkillDiscoverySessionId } from './skill-discovery/session-ids.ts'
import { readHuaanworkSettings } from './settings.ts'
import { resolveSessionModel } from './session-models.ts'
import { listProjects, listTasks, setTaskModel } from './stores.ts'
import type { QueueItem, TurnScheduler } from './turn-scheduler.ts'
import { registeredKnowledgeBaseIds, writableRootForSession } from './writable-root.ts'
import {
  assertSafePathSegment,
  neutralSessionRoot,
  neutralSessionRootPath,
  neutralWorkspaceRootPath,
} from './workspace-state.ts'
import { detailRecords, readSessionHeader, readSessionText, summarizeSessionLog } from './session-view.ts'
import type { RouteContext } from './routes.ts'
import type { SubagentsService } from './subagents-service.ts'
import type { SubagentRunRegistry } from './subagent-runs.ts'
import {
  acquireExplicitSystemSkillLease,
  isUnmanagedChildSession,
  releaseSystemSkillLease,
  systemSkillLeaseKindOf,
  type SystemSkillLeaseStore,
} from './system-skill-leases.ts'
import type { TurnAnchorStore } from './turn-anchors.ts'

/**
 * 会话域主链路(旧 sidecar host.ts L1434-1740 移植)。
 * 定向改动(逐处,禁全局替换):
 * - `writer`/events 推送全部不存在于本层——事件由 guardrails/bridge.ts 经
 *   `ctx.huaanworkEmit` 间接层(Task 4 holders)推 WS;本层只留
 *   `// M4:automation run 归因` 挂点(旧 host.ts:315-326 的 runPendingApprovals
 *   归因属自动化,M4 移植);
 * - 网络门禁读 Task 5 的 readHuaanworkSettings(routeCtx.profileDir);
 * - sessionIdFor/freshSessionIdFor import 自 Task 3 的 session-id.ts(唯一事实源);
 * - settingsPath 概念不存在:旧 env.settingsPath → routeCtx.profileDir;
 *   旧 env.dshHome → routeCtx.dshHome;旧 env.agents → agentsDirectory(Task 10 前为
 *   空目录占位,见 agents-host.ts);
 * - 旧 DshContext → 内联 SessionRuntimeContext(同一 duck-type 风格,旧 host.ts:194 的
 *   风格延续);调用方传 routeCtx.runtimeCtx(holders.ts 注入真实 cordis ctx);
 * - console.warn/console.error → routeCtx.logger。
 */

export type SessionRuntimeContext = {
  huaanworkApprovals?: ApprovalMap
  /** question-answerer 登记的未回答 plan-review 结算器(holders.ts 注入容器)。 */
  huaanworkPlanReviews?: Map<string, () => boolean>
  /** 创建工具与 `@slug` 运行工具的会话附件表(holders.ts 注入)。 */
  huaanworkAttachments?: AttachmentMaps
  /** 工作区热切换时同步的沙箱根;缺席时只改 routeCtx.workspaceRoot holder。 */
  sandboxPolicy?: { workspaceRoot?: string }
  /** cordis Context.get。sandboxPolicy 未注入到本插件时,用它做全局查找。 */
  get?: (name: string) => unknown
  /**
   * cordis `Context.on`(可选)。团队回合观察器经它订阅 `agent/inbox/claimed` 与
   * `session/event`;`releaseSessionRuntime` 按会话同步注销,不跨回合泄漏监听。
   */
  on?(name: string, listener: (...args: never[]) => unknown, options?: boolean | { global?: boolean }): () => void
  agents?: {
    get?: (id: string) => ListedAgent | undefined
    list?: () => ListedAgent[]
    /** 运行时动态创建 agent + 新会话(dsh-agent 注册表工厂委托)。 */
    create?: (options: AgentCreateOptions) => Promise<unknown>
    /** 从持久化日志恢复历史会话为 live agent(携带完整上下文)。 */
    resume?: (options: AgentResumeOptions) => Promise<unknown>
  }
  subagents?: SubagentsService
  /** 子代理 run 权威状态机(holders.ts 注入);执行链与 subagent.* 路由读同一实例。 */
  huaanworkSubagentRuns?: SubagentRunRegistry
  /** 专家团定义存储(index.ts 启动时注入);expertTeam.* 路由经这里强类型读取同一实例。 */
  huaanworkExpertTeamStore?: ExpertTeamStore
  /** 专家团运行状态机(index.ts 启动时注入);取消、运行投影与后续协调器共读同一实例。 */
  huaanworkExpertTeamRuns?: ExpertTeamRunRegistry
  /** 专家团运行协调器(index.ts 启动时注入);团队轮次启动与观察器共享同一租约实例。 */
  huaanworkExpertTeamCoordinator?: ExpertTeamCoordinator
  /**
   * 会话 → 模型条目 id 的绑定表(holders.ts 注入)。`sendToAgent` 在 `dispatchAt`
   * 之前先写入本轮准入的模型(子代理在其中的 `subagent/start` 同步复制父会话模型),
   * `followup` 受理后保留;未受理 `followup` 时在让出名额前还原为发送前的值(或删除)。
   */
  huaanworkSessionModels?: Map<string, string>
  /**
   * 会话 → 可写根(holders.ts 注入)。`sendToAgent` 在 `dispatchAt` 之前为尚无条目的
   * 会话临时登记本轮准入的根(包运行时在解析父会话之前就读它);已登记的根不随新准入
   * 改写,为 create / resume 登记的真实根在回合未启动时也保持有效。
   */
  huaanworkSessionRoots?: Map<string, string>
  /** 唯一回合调度器(holders.ts 注入);用户发送准入与排队出队共用。 */
  huaanworkTurnScheduler?: TurnScheduler
  /**
   * 会话 → 当前回合锚点(holders.ts 注入共享实例)。`sendToAgent` 在 followup 受理前
   * 登记本次发送的 pending,pre-step 钩子在真实用户消息出现时写 anchor。
   */
  huaanworkTurnAnchors?: TurnAnchorStore
  /**
   * 系统技能回合租约(holders.ts 注入)。显式 `/explore`、`/test-fix` 在 followup 之前
   * 挂载 `subagent` 附件与租约;受管儿童在登记锚点之前拒发。
   */
  huaanworkSystemSkillLeases?: SystemSkillLeaseStore
  /** 包回合血缘允许表:受管儿童判别(`isUnmanagedChildSession`)读它。 */
  huaanworkPackageChildAllow?: Map<string, readonly string[]>
  /**
   * 团队成员请求表(holders.ts 注入):团队派发按 reservedChildId 隔离请求，
   * 普通 `@智能体` 仍走单槽 `huaanworkAgentPackageRequest`。
   */
  huaanworkAgentPackageTeamRequests?: AgentPackageTeamRequests
  /**
   * 会话 → 默认挂载(M1-3,holders.ts 注入)。`releaseSessionRuntime` 同步清该会话条目,
   * 持久化删键由注入的清理队列异步完成。
   */
  huaanworkSessionKnowledge?: Map<string, SessionKnowledgeMount>
  /**
   * 会话 → followupId → 本回合预写快照(M1-3)。会话删除时连同后代 id 一起清掉,
   * 防止同 sessionId 重建后继承旧回合并消费旧知识库。
   */
  huaanworkPendingTurnKb?: Map<string, Map<string, FrozenTurnKnowledge>>
  /** 会话 → 当前回合已冻结的知识库集合(M1-3);缺失时按无知识库处理。 */
  huaanworkFrozenTurnKb?: Map<string, FrozenTurnKnowledge>
  /**
   * 子会话 → 本次派发的冻结上下文(M1-3)。删除根会话时按
   * `entry.rootSessionId === sessionId`(含后代 id)与其自身键整树清除。
   */
  huaanworkChildTurnKnowledge?: Map<string, ChildTurnKnowledge>
}

/** 一次已准入的用户回合:根与模型由 `sessionSend`/出队复检算好。 */
export type AgentTurnAdmission = {
  root: string
  modelId: string
  /** 本次准入的唯一释放器:`scheduler.release` → 消费 `drainQueue()`。 */
  release: () => void
  /** 出队后、followup 前的协作取消判据(排队项取消或删除会话时置真)。 */
  cancelled?: () => boolean
  /** followup 前中断且 `@` 激活已发布:名额归 idle 清理,调用方不得现在释放。 */
  deferRelease?: () => void
  /**
   * 本次发送唯一的 followup id(M1-3)。`sessionSend` 只解析一次并随排队项带到这里;
   * 缺席时 `sendToAgent` 自行解析一次,绝不在已知 id 之后再次解析。
   */
  clientMessageId?: string
  /**
   * 本次发送的不可变知识库快照(M1-3,规格 §9.1)。缺席时回落当前会话默认挂载
   * (仅无 admission 的测试路径与自动化);排队项上定的快照绝不在这里重读默认表。
   */
  kbIds?: readonly string[]
  /** `kbIds` 是否来自显式请求(含 `[]` 清空);空标签首回合默认挂载写回只认它。 */
  explicitKbIds?: boolean
  /** 入队时读到的默认挂载版本;写回前版本已变即放弃覆盖。 */
  kbSetVersion?: number
}

export type SendResult = {
  queued: true
  sessionId: string
  started: boolean
  /** 未启动的原因;排队出队据此填 queue-fail。取消路径没有前置 `agent/notice`,由客户端自行渲染。 */
  reason?: string
}

export async function sendToAgent(
  ctx: SessionRuntimeContext,
  routeCtx: RouteContext,
  params: unknown,
  admission?: AgentTurnAdmission,
): Promise<SendResult> {
  const explicitSessionId = objectString(params, 'sessionId')
  const sessionId = explicitSessionId ?? sessionIdFor(routeCtx.workspaceRoot.current)
  let skillName = objectString(params, 'skill')
  const rawAtName = objectAtName(params)
  // 顶层 clientMessageId 是新客户端的持久回合锚;旧客户端只有 at.clientMessageId,
  // 后者只用于把 @ 运行卡片锚定到本地条目,不能参与回合锚或 followup 消息 id。
  const topLevelClientMessageId = objectTopLevelClientMessageId(params)
  if (skillName && rawAtName) {
    routeCtx.logger('session.send: at overrides skill')
    skillName = undefined
  }
  let text = objectString(params, 'text') ?? ''
  // 自动技能发现采集用的原始用户输入：任何技能模板/创建流程/@ 包装改写 text 之前固定留存。
  const rawDiscoveryText = text
  const parsedAt = skillName ? undefined : parseAtInvoke(text)
  const atName = rawAtName ?? parsedAt?.name
  const atKind = objectAtKind(params)
  if (!atName && !skillName && !text) {
    throw new Error('session.send requires params.text')
  }
  // 本轮 followup 的唯一 id:在 dispatchAt/团队派发之前只解析一次,后续团队运行、
  // turn anchor 与 `agent.followup` 必须复用它(设计 §11.3 / §12.1 / §17)。
  // M1-3:准入方(`sessionSend` / `startQueuedItem`)已解析的 id 一律优先——此处再
  // `randomUUID()` 会让 pending 快照键与真实 followup id 分裂(规格 §9.1)。
  const followupId = admission?.clientMessageId ?? resolveFollowupClientMessageId(params)
  // @ 运行卡片的锚定 id:顶层持久锚优先,旧客户端的 `at.clientMessageId` 次之;
  // 两者都缺席时用本次 followupId 兜底,保证 run 卡片锚在真实用户消息上。
  const dispatchClientMessageId = topLevelClientMessageId ?? objectAtClientMessageId(params) ?? followupId

  // 每一轮用户原句都记进宿主:同意门禁只认最近一轮,技能/@ 轮若旁路不记,
  // agent_commit / skill_commit 会读到更早那轮的「可以」(设计 §5)。创建门禁内的
  // 记录是同一句,重复写入无副作用。
  const skillHost = getSkillCreationHost()
  skillHost?.noteUserText(sessionId, text)
  getAgentPackageHost()?.noteUserText(sessionId, text)

  let afterIdle: (() => Promise<void>) | undefined
  /** 未启动早退时撤回本轮临时写入的模型/根;只在本轮自己写过临时值时存在。 */
  let restoreProvisionalBindings: (() => void) | undefined
  /** 团队回合跳过 `cleanup` 的第二次 `whenIdle()`,不被后续 goal turn 拖住或污染终态。 */
  let skipPostCleanupIdle = false
  /** 团队 `followup` 未被受理时的原地失败入口(幂等;设置后 `afterIdle` 置回 undefined)。 */
  let teamAbortBeforeSend: ((error: unknown) => void) | undefined
  /** 本轮失败事实(供 abortBeforeSend 记录);无异常早退时只记通用未受理事实。 */
  let notAcceptedError: unknown
  let cleanedUp = false
  const releaseOnce = admission?.release
  const cleanup = async () => {
    if (cleanedUp) return
    cleanedUp = true
    try {
      // @agent 的子代理可能仍在写根:先等它的清理收尾,再等被 `delivery: 'parent'`
      // 摘要回合唤醒的父会话重新 idle。finally 保证清理抛错也不会把根写者留在手上。
      if (afterIdle === undefined) return
      await afterIdle()
      if (!skipPostCleanupIdle) await acceptedAgent?.whenIdle?.()
    } finally {
      if (!followupAccepted) restoreProvisionalBindings?.()
      releaseOnce?.()
    }
  }
  // followup 受理后立即返回。@ HTTP 工具的 detach 只在 idle 之后跑，
  // 成功路径和 finally 共用这一次登记，避免回合中途解绑或解绑两次。
  let detachScheduled = false
  let followupAccepted = false
  let acceptedAgent: { whenIdle?: () => Promise<void> } | undefined
  const scheduleDetachAfterIdle = () => {
    if (detachScheduled) return
    detachScheduled = true
    const idle = acceptedAgent?.whenIdle?.() ?? Promise.resolve()
    void idle.then(() => cleanup(), () => cleanup()).catch(() => undefined)
  }

  try {
    // 出队后已被取消(取消等待项或删除会话):不再创建/恢复 agent,名额由 finally 释放。
    if (admission?.cancelled?.()) return { queued: true, sessionId, started: false, reason: '已取消' }
    // 显式 sessionId(对话标签绑定独立会话):不在场的会话按需 create / resume;
    // 缺省走通道稳定会话(boot 时由 agent-loop config 固定)。
    // 惰性解析:skill/@ 的校验失败必须先于 agent 创建抛错;@agent 时 dispatchAt 在
    // startActivation 之前调 resolveAgent(),保证 parent 是当前会话 agent(spec 要求)。
    let agentPromise: Promise<ListedAgent & { followup: (message: unknown) => void }> | null = null
    const resolveAgent = () =>
      (agentPromise ??= (async () => {
        const resolved = explicitSessionId
          ? await ensureChannelAgent(ctx, routeCtx, sessionId, admission?.root, admission?.cancelled)
          : await waitForAgent(ctx, sessionId)
        // create/resume 已经落盘,但取消发生在等待期间:抛错以阻止 @ 的 dispatchAt
        // 发布 activation,也阻止后续 followup。
        if (admission?.cancelled?.()) throw new Error('已取消')
        return resolved
      })())

    // 创建入口(设计 §7):智能体与技能两条对话创建流程在本层双向互斥。
    // 顺序即授权契约:① 规范化内部入口 → ② 显式取消(终止操作) → ③ 流程类型识别 →
    // ④ 双草稿异常态 → ⑤ 对方草稿损坏 fail-closed → ⑥ 双向互斥提示 →
    // ⑦ 单技能草稿裸取消 → ⑧ 同类创建/续建才注入技能并挂工具。
    const packageHost = getAgentPackageHost()

    // ① 规范化内部创建入口(含显式取消),清出普通 skill 分流;显式取消在互斥检查之前解析。
    // 边缘行为变化(M-3):旧路由的这一步带 `packageHost !== undefined` 守卫,此处无条件
    // 规范化。宿主门面未注入的纯测试组合下,`/create-agent` 从「普通技能解析报错」变为
    // 「普通聊天文本」;index.ts 恒注入 host,生产无用户可见影响。同名用户技能
    // `create-skill` 也因此让位给内部流程。
    const createAgentEntry = skillName === 'create-agent'
    if (createAgentEntry) skillName = undefined
    const createSkillEntry = skillName === 'create-skill'
    if (createSkillEntry) skillName = undefined

    const agentSlash = /^\/create-agent(?:\s+([\s\S]*))?$/.exec(text.trim())
    const skillSlash = CREATE_SKILL_COMMAND.exec(text.trim())
    // 客户端把 `/create-skill cancel` 拆成 `{ skill: 'create-skill', text: 'cancel' }`:
    // 入口标志在场且正文是裸 `cancel` 时与显式斜杠命令同权,否则取消文本会被当成
    // 新一轮创建正文重新进入访谈,损坏/双草稿提示给出的补救入口会原地打转。
    const entryCancel = /^\s*cancel\s*$/.test(text.trim())
    const agentCancel =
      (agentSlash !== null && /^\s*cancel\s*$/.test(agentSlash[1] ?? '')) || (createAgentEntry && entryCancel)
    const skillCancel =
      (skillSlash !== null && /^\s*cancel\s*$/.test(skillSlash[1] ?? '')) || (createSkillEntry && entryCancel)

    // ② 显式取消是终止操作,不得再被当成 create 意图;目标缺席也不能触碰另一流程。
    if (skillCancel) {
      if (skillHost?.hasDraft(sessionId) !== true) {
        const notice = '当前没有可取消的技能创建。'
        routeCtx.emit({ event: 'skill/notice', text: notice, sessionId })
        return { queued: true, sessionId, started: false, reason: notice }
      }
      // 取消是删除磁盘草稿的真操作:低层吞掉 rmSync 失败返回 false。失败时草稿仍在,
      // 不得报「已取消」也不得卸下工具,否则损坏草稿的补救入口会骗用户重试循环。
      const cancelled = await skillHost.cancel(sessionId, { explicit: true })
      if (!cancelled) {
        const notice = '已取消创建技能失败，草稿仍保留，请重试。'
        routeCtx.emit({ event: 'skill/notice', text: notice, sessionId })
        return { queued: true, sessionId, started: false, reason: notice }
      }
      detachSkillCreationTools(ctx, sessionId)
      const notice = '已取消创建技能，没有写入技能。'
      routeCtx.emit({ event: 'skill/notice', text: notice, sessionId, terminal: 'cancelled' })
      return { queued: true, sessionId, started: false, reason: notice }
    }
    if (agentCancel) {
      // NI-1:守卫放宽——宽松 hasDraft 为假且磁盘文件也不在场才报「没有可取消」;损坏草稿
      // (磁盘在场、宽松读不出)必须放行到 cancelAgentPackage(existsSync + rmSync 可清理),
      // 否则损坏提示给出的 `/create-agent cancel` 补救入口会被本守卫挡死。
      if (packageHost?.hasDraft(sessionId) !== true && !hasAgentCreationDraftOnDisk(routeCtx.profileDir, sessionId)) {
        const notice = '当前没有可取消的智能体创建。'
        routeCtx.emit({ event: 'agent/notice', text: notice, sessionId })
        return { queued: true, sessionId, started: false, reason: notice }
      }
      // 目标缺席时 packageHost 可能是 undefined:显式取消仍以低层清理为准(幂等、只删本方)。
      // 假值(删除失败或宿主缺席)时草稿仍在,不得报「已取消」:只要 hasDraft/磁盘守卫
      // 已放行,这条路就是损坏草稿的唯一逃生口,虚报会让互斥守卫继续挡住每一轮。
      const cancelled = await packageHost?.cancel(sessionId, { explicit: true })
      if (cancelled !== true) {
        const notice = '已取消创建智能体失败，草稿仍保留，请重试。'
        routeCtx.emit({ event: 'agent/notice', text: notice, sessionId })
        return { queued: true, sessionId, started: false, reason: notice }
      }
      detachCreationTools(ctx, sessionId)
      const notice = '已取消创建智能体，没有写入智能体。'
      routeCtx.emit({ event: 'agent/notice', text: notice, sessionId })
      return { queued: true, sessionId, started: false, reason: notice }
    }

    // ③ 流程类型识别:自然语言入口只在无显式 /name、无 @agent 时计入;显式命令不受此限。
    // 两侧 NL 都要让出对方的显式入口(客户端拆包 `{skill:'create-agent'}`/`{skill:'create-skill'}`
    // 或直接斜杠命令),否则入口正文里的对方创建说法会被本侧 NL 检测器抢走,造成双向误触:
    // `/create-agent 创建一个技能…` 被技能 NL 劫持,`/create-skill 创建一个智能体…` 误触互斥。
    const nlAllowed = !atName && !skillName
    const agentNlAllowed = nlAllowed && !createSkillEntry && skillSlash === null
    const detectedAgentIntent = agentNlAllowed ? detectAgentCreationIntent(text) : undefined
    const agentIntent = createAgentEntry ? detectCreateAgentCommand(text) : detectedAgentIntent
    const requestedAgent = createAgentEntry || agentSlash !== null || detectedAgentIntent !== undefined
    const skillNlAllowed = nlAllowed && !createAgentEntry && agentSlash === null
    const requestedSkill =
      createSkillEntry || skillSlash !== null || (skillNlAllowed && detectSkillCreationIntent(text) !== undefined)

    const agentDraft = packageHost?.hasDraft(sessionId) === true
    const skillDraft = skillHost?.hasDraft(sessionId) === true

    // ④ 双草稿异常态:显式取消已在上方处理;只拦截创建/续建入口与裸取消,普通聊天、
    // 普通 /name 和 @agent 不被全量拒绝。
    const bareCreationCancel = nlAllowed && isCreationCancelText(text)
    if (agentDraft && skillDraft && (requestedAgent || requestedSkill || bareCreationCancel)) {
      const notice = '检测到并存的智能体与技能创建草稿，请先分别用 /create-skill cancel 或 /create-agent cancel 取消其中一个。'
      routeCtx.emit({ event: 'skill/notice', text: notice, sessionId })
      return { queued: true, sessionId, started: false, reason: notice }
    }

    // ⑤ 对方草稿损坏检测(I-2):智能体侧 hasDraft 是宽松读取(损坏吞成 undefined),磁盘
    // 文件在场却读不出即损坏,fail-closed 终止;不得让技能流程绕过损坏的智能体草稿。
    // 补救路径由放宽后的 agentCancel 守卫保证(NI-1)。技能草稿在场时普通消息即「继续创建」
    // (与 step 8 同口径),损坏文件也算「在场」;显式 /name 与 @agent 是非创建轮,按规格 §7
    // 第 5 步豁免,不被本守卫误拒;无技能草稿时普通聊天不触发。
    if ((requestedSkill || (nlAllowed && skillDraft)) && hasAgentCreationDraftOnDisk(routeCtx.profileDir, sessionId) && !agentDraft) {
      const notice = '检测到损坏的智能体创建草稿，已终止本次创建路由。请用 /create-agent cancel 显式清理后重试。'
      routeCtx.emit({ event: 'skill/notice', text: notice, sessionId })
      return { queued: true, sessionId, started: false, reason: notice }
    }

    // ⑥ 双向互斥:提示带对方草稿的名称或摘要(describeDraft 由各 Host 提供)。
    if ((requestedAgent && skillDraft) || (requestedSkill && agentDraft)) {
      const currentKind = requestedAgent ? '技能' : '智能体'
      // describeDraft 对损坏草稿抛具名错误(技能侧 CorruptSkillCreationDraftError、智能体侧
      // CorruptAgentPackageDraftError);捕获并终止,不得让异常穿透 sendToAgent,覆盖
      // hasDraft 与 describeDraft 两次读取之间草稿被损坏的竞态窗口。
      let summary: string | undefined
      try {
        summary = requestedAgent ? skillHost?.describeDraft(sessionId) : packageHost?.describeDraft(sessionId)
      } catch (error) {
        if (error instanceof CorruptSkillCreationDraftError || error instanceof CorruptAgentPackageDraftError) {
          const cancelCommand = error instanceof CorruptSkillCreationDraftError ? '/create-skill cancel' : '/create-agent cancel'
          const notice = `检测到损坏的创建草稿，已终止本次创建路由。请用 ${cancelCommand} 显式取消后重试。`
          routeCtx.emit({ event: 'skill/notice', text: notice, sessionId })
          return { queued: true, sessionId, started: false, reason: notice }
        }
        throw error
      }
      const notice = `请先完成或取消当前的${currentKind}创建：${summary ?? (requestedAgent ? '技能草稿' : '智能体草稿')}`
      routeCtx.emit({ event: requestedAgent ? 'agent/notice' : 'skill/notice', text: notice, sessionId })
      return { queued: true, sessionId, started: false, reason: notice }
    }

    // ⑦ 单技能草稿的裸取消只清技能流程;双草稿已在④拒绝,智能体单草稿仍走既有取消分支。
    // 与显式取消同口径:低层返回 false 即草稿未删,如实报失败并保留工具。
    if (!agentDraft && skillDraft && bareCreationCancel) {
      const cancelled = await skillHost!.cancel(sessionId)
      if (!cancelled) {
        const notice = '已取消创建技能失败，草稿仍保留，请重试。'
        routeCtx.emit({ event: 'skill/notice', text: notice, sessionId })
        return { queued: true, sessionId, started: false, reason: notice }
      }
      detachSkillCreationTools(ctx, sessionId)
      const notice = '已取消创建技能，没有写入技能。'
      routeCtx.emit({ event: 'skill/notice', text: notice, sessionId, terminal: 'cancelled' })
      return { queued: true, sessionId, started: false, reason: notice }
    }

    // ⑧ 同类创建/继续创建才注入技能并挂工具;技能中心入口按 create,已有草稿按 continue。
    // 双草稿普通聊天不得注入任一方。切换创建流程时即便对方还没写下草稿,也先卸除
    // 其创建工具,确保智能体与技能创建工具不同时挂载(规格 §7 第 7 步)。
    if (skillHost && nlAllowed && !agentDraft && (requestedSkill || skillDraft)) {
      skillHost.noteCreationTurn(sessionId, text)
      // 原始斜杠命令的正文剥离 `/create-skill` 前缀后再注入;客户端拆包形态 text 已是正文。
      const skillEntryText = skillSlash !== null ? (skillSlash[1] ?? '').trim() : text
      text = injectCreateSkill(skillEntryText, skillDraft && !requestedSkill ? 'continue' : 'create')
      detachOtherCreationTools(ctx, sessionId, CREATION_TOOLS, detachCreationTools)
      attachSkillCreationTools(ctx, sessionId)
    }

    // 智能体同类创建/继续创建沿用既有分支,但必须位于上述互斥检查之后;技能草稿在场时
    // 不注入、不挂载,也不接续智能体草稿。`!requestedSkill` 保证同一轮不会既按技能入口
    // 又按智能体入口双重注入(两条入口同时命中时由先解析的技能入口胜出)。
    if (packageHost && !skillDraft && !requestedSkill && (agentIntent !== undefined || (nlAllowed && agentDraft))) {
      noteCreationTurn(sessionId, text)
      if (isAgentCancelText(text) && (await packageHost.cancel(sessionId))) {
        detachCreationTools(ctx, sessionId)
        const notice = '已取消创建，没有写入智能体。'
        routeCtx.emit({ event: 'agent/notice', text: notice, sessionId })
        return { queued: true, sessionId, started: false, reason: notice }
      }
      if (agentIntent?.kind === 'update') {
        try {
          await packageHost.beginUpdate(sessionId, agentIntent.slug)
        } catch (error) {
          // 坏的 update 目标(不存在/已损坏)回一条会话提示,不把整次发送变成路由错误。
          const notice = `无法进入更新模式：${error instanceof Error ? error.message : String(error)}`
          routeCtx.emit({
            event: 'agent/notice',
            text: notice,
            sessionId,
          })
          return { queued: true, sessionId, started: false, reason: notice }
        }
      }
      const mode = agentIntent?.kind ?? 'continue'
      text = injectCreateAgentSkill(
        agentIntent ? agentIntent.initialText || text : text,
        mode,
        agentIntent?.kind === 'update' ? agentIntent.slug : undefined,
      )
      // 工具跨轮保持挂载,只在 commit 成功、取消或改口进入另一类创建流程时卸下(设计 §6.2、§7):
      // 访谈首轮提出草稿前没有草稿,不能按「回合结束是否有草稿」判断。
      detachOtherCreationTools(ctx, sessionId, SKILL_CREATION_TOOLS, detachSkillCreationTools)
      attachCreationTools(ctx, sessionId)
    }

    // 准入绑定必须在 dispatchAt 之前可见:包运行时在解析父会话之前就读根表(会以该根
    // 启动 HTTP / MCP 子进程与脚本),子代理在 dispatchAt 内的 `subagent/start` 里同步
    // 复制父会话的模型与根。已登记的根是该会话的写者锁与沙箱根,不随新准入改写。
    // M1-3:同一窗口里预写 `(sessionId, followupId)` 的知识库快照;未受理时与模型/根
    // 一起按所有权守卫精确撤回。
    const provisionalRestores: (() => void)[] = []
    if (admission !== undefined) {
      const models = ctx.huaanworkSessionModels
      const roots = ctx.huaanworkSessionRoots
      const admittedModelId = admission.modelId
      const admittedRoot = admission.root
      const previousModel = models?.get(sessionId)
      const hadModel = models?.has(sessionId) === true
      const hadRoot = roots?.has(sessionId) === true
      models?.set(sessionId, admittedModelId)
      if (!hadRoot) roots?.set(sessionId, admittedRoot)
      provisionalRestores.push(() => {
        // 所有权守卫:只撤回本次准入自己写下的值。`session.remove` 可能在本回合的
        // finally 之前清掉条目,无条件还原会复活一个已删除会话的旧模型;被别的写者
        // 改写过的条目也不属于本回合,不得覆盖。
        if (models?.get(sessionId) === admittedModelId) {
          if (hadModel) {
            if (previousModel !== undefined) models.set(sessionId, previousModel)
          } else {
            models.delete(sessionId)
          }
        }
        // create / resume 已用这条根建出 live agent 时根保持有效(设计 §5.1.1):
        // 只有本次准入自己写下、且没有留下 agent 的条目才撤回;同样不覆盖别人的根。
        if (
          !hadRoot &&
          roots?.get(sessionId) === admittedRoot &&
          findAgentBySession(ctx, sessionId) === undefined
        ) {
          roots.delete(sessionId)
        }
      })
    }
    // 排队期间不采样名称,这里才与当前存活库求交;快照只属于本次 followupId。
    // M1-3:即使没有 pending holder,dispatchAt 也收到确定的空快照对象——子代理
    // Step 1 必须精确命中本回合的空集,绝不回落到父会话尚未更新的旧冻结对象。
    const pendingTurns = ctx.huaanworkPendingTurnKb
    let turnKnowledge: FrozenTurnKnowledge = Object.freeze({
      kbIds: Object.freeze([]) as readonly string[],
      kbs: Object.freeze([]) as readonly FrozenKbRef[],
    })
    if (pendingTurns !== undefined) {
      const kbIds = admission?.kbIds ?? ctx.huaanworkSessionKnowledge?.get(sessionId)?.kbIds ?? []
      const snapshot = sampleFrozenTurnKnowledge(kbIds)
      turnKnowledge = snapshot
      const bySession = pendingTurns.get(sessionId) ?? new Map<string, FrozenTurnKnowledge>()
      if (!pendingTurns.has(sessionId)) pendingTurns.set(sessionId, bySession)
      bySession.set(followupId, snapshot)
      provisionalRestores.push(() => {
        // 只删本次写入的那个对象;键已被后来的写入替换时不动(规格 §9.1)。
        if (bySession.get(followupId) !== snapshot) return
        bySession.delete(followupId)
        if (bySession.size === 0 && pendingTurns.get(sessionId) === bySession) {
          pendingTurns.delete(sessionId)
        }
      })
    }
    if (provisionalRestores.length > 0) {
      let restored = false
      restoreProvisionalBindings = () => {
        if (restored) return
        restored = true
        for (const restore of provisionalRestores) restore()
      }
    }

    // I-3：确定性默认会话被删后经空标签首条发送重建时，`dispatchAt` / `followup` 先于
    // `rememberSessionKnowledgeMount` 产生引用；在回合开始前同步退掉旧删除墓碑。
    sessionCitationTombstoneRetirer?.(routeCtx.profileDir, sessionId, routeCtx.logger)

    // 自动技能发现：在进入 invokeSkillText / dispatchAt 包装之前通知原始输入、回合锚点与显式技能名。
    notifySessionDiscoveryTurnStart({
      sessionId,
      rawText: rawDiscoveryText,
      turnAnchorId: followupId,
      ...(skillName !== undefined && skillName.length > 0 ? { explicitSkillName: skillName } : {}),
    })

    if (atName && atKind === 'expert-team') {
      // typed 团队目标:只走专家团启动,typed token 永不回退成同名 `@<slug>` 智能体。
      // 团队校验、运行创建、租约与观察器都在 followup 之前完成;回合锚由下方统一登记。
      const dispatched = await dispatchExpertTeam({
        ctx,
        sessionId,
        followupId,
        slug: atName,
        task: expertTeamTaskText(text),
        logger: routeCtx.logger,
      })
      text = dispatched.text
      afterIdle = dispatched.afterIdle
      skipPostCleanupIdle = dispatched.skipPostCleanupIdle
      teamAbortBeforeSend = dispatched.abortBeforeSend
    } else if (atName) {
      const parsedInText = parseAtInvoke(text)
      const remainder =
        rawAtName && parsedInText?.name === atName
          ? parsedInText.remainder
          : rawAtName
            ? text
            : (parsedAt?.remainder ?? '')
      const dispatched = await dispatchAt({
        host: agentsDirectory ?? EMPTY_AGENTS_HOST,
        ctx,
        sessionId,
        name: atName,
        remainder,
        resolveParent: resolveAgent,
        // 客户端在 session.send 时用顶层 clientMessageId / at.clientMessageId 锚定运行卡片;
        // Host 只把它随 run 投影原样返回。两者都缺席时锚到本次 followupId。
        clientMessageId: dispatchClientMessageId,
        // M1-3:本次派发独立的回合 id 与本回合定稿的冻结快照(空集也是对象)。
        followupId,
        turnKnowledge,
        // `@slug` 先认本地包:目录快照里没有的 slug 也必须在 agentsHost 查找前分流。
        ...(packageHost === undefined ? {} : { packageHost, packageRuntime: packageHost }),
      })
      text = dispatched.parentText ?? dispatched.text
      afterIdle = dispatched.afterIdle
    } else if (skillName) {
      text = await invokeSkillText(routeCtx.profileDir, skillName, text)
    }

    const agent = await resolveAgent()
    acceptedAgent = agent
    // followup 前的最后一次检查(取消不经过任何 await 就能落到这一步):
    // `afterIdle` 已由 @ 激活登记时,finally 会把名额交给 idle 清理而不是提前释放,
    // 并通过 `deferRelease` 让调用方同样延后自己的释放。
    if (admission?.cancelled?.()) {
      return { queued: true, sessionId, started: false, reason: '已取消' }
    }
    clearInvalidRoute(sessionId)
    // 系统技能回合租约(显式 /explore、/test-fix):受管儿童(无包血缘条目)不得经显式
    // 入口获得模型面 `subagent`;拒发必须在 turnAnchors.register 之前,不留下未消费 anchor。
    const systemSkillKind =
      skillName === 'explore' || skillName === 'test-fix' ? skillName : undefined
    if (systemSkillKind !== undefined && isUnmanagedChildSession(ctx, sessionId)) {
      throw new Error('unmanaged-child-system-skill')
    }
    // 回合锚点:followup 受理前登记本次发送的 pending(pre-step 出现真实用户消息时生效)。
    // 拒发 / followup 抛错时只回滚本次登记,不触碰上一回合已生效的 anchor。
    const rollbackAnchor = ctx.huaanworkTurnAnchors?.register({
      sessionId,
      clientMessageId: followupId,
      origin: turnOriginForSession(sessionId),
    })
    const previousLeaseKind = systemSkillLeaseKindOf(ctx, sessionId)
    try {
      // 显式系统技能回合:上游 systemPrompt.assemble() 在 agent/pre-step 建立锚点前即
      // 采集 Step 1 工具列表,租约与附件必须在 followup 之前挂好;acquireExplicit 会先
      // 同步失效同一父 agent 的旧 pendingByAgent 缓存(QR-I2)。
      // 普通用户回合同样必须在 followup 之前释放上一回合因 active goal 在 idle 时保留的
      // 租约与 `subagent` 附件(followup 会同步进入 kick/preStep/assemble 采集 Step 1 工具),
      // 不传 clearGoal,保留 activeGoalSessions 本身;若 followup 抛错再于 catch 按原 kind 还原。
      if (systemSkillKind !== undefined) {
        acquireExplicitSystemSkillLease(ctx, sessionId, systemSkillKind)
      } else {
        releaseSystemSkillLease(ctx, sessionId)
      }
      agent.followup({
        id: followupId,
        role: 'user',
        content: [{ type: 'text', text }],
        source: { kind: 'user' },
      })
    } catch (error) {
      rollbackAnchor?.()
      // followup 抛错精确还原本次发送前的租约与附件(不传 clearGoal,保留既有 active goal 语义):
      // 先前因 active goal 留有租约则按原 kind 挂回,否则仅释放本次新建的显式租约。
      if (previousLeaseKind !== undefined) {
        acquireExplicitSystemSkillLease(ctx, sessionId, previousLeaseKind)
      } else if (systemSkillKind !== undefined) {
        releaseSystemSkillLease(ctx, sessionId)
      }
      throw error
    }
    followupAccepted = true
    if (admission !== undefined) {
      // 确认与 safety net:绑定已在 dispatchAt 之前临时写入(见上),这里再写一次,
      // 兜住回合进行中 `session.remove` 清掉条目后 followup 仍被受理的情形。
      ctx.huaanworkSessionModels?.set(sessionId, admission.modelId)
      if (ctx.huaanworkSessionRoots?.has(sessionId) !== true) {
        ctx.huaanworkSessionRoots?.set(sessionId, admission.root)
      }
    }
    scheduleDetachAfterIdle()
  } catch (error) {
    // 只记录失败事实,不改变既有失败语义:@ 激活与团队运行都仍走 finally 的统一出口。
    notAcceptedError = error
    throw error
  } finally {
    // 已启动子代理时根写者归 idle 清理持有:立即释放会与仍在写根的子代理重叠。
    // 返回 `started: false` 与 followup 抛错都走同一出口,调用方经 `deferRelease` 得知延后。
    if (!followupAccepted) {
      // 团队运行已创建但本轮未受理(followup 抛错 / resolveAgent 抛错 / 取消早退):
      // 必须先原地失败并释放观察器,再把 `afterIdle` 置回 undefined,避免稍后的闲置
      // 清理路径对同一运行二次结算;名额随后按未启动分支立即释放。
      if (teamAbortBeforeSend !== undefined) {
        teamAbortBeforeSend(notAcceptedError)
        afterIdle = undefined
      }
      if (afterIdle === undefined) {
        // 先还原本次准入前的模型/根,再让出名额:被 drain 的下一回合不得看见
        // 本回合未启动的临时绑定。
        restoreProvisionalBindings?.()
        releaseOnce?.()
      } else {
        // @ HTTP/MCP 不解析父会话就返回卸工具的 afterIdle;若随后的 resolveAgent 在
        // 建出 live agent 前失败,此处没有子代理在跑,立即撤回临时绑定,卸工具与
        // 释放名额仍交由 cleanup 收尾。
        if (findAgentBySession(ctx, sessionId) === undefined) {
          restoreProvisionalBindings?.()
        }
        admission?.deferRelease?.()
      }
    }
    scheduleDetachAfterIdle()
  }
  return { queued: true, sessionId, started: true }
}

/** 按会话 id 精确定位 live agent(不做通道默认回落)。 */
function findAgentBySession(ctx: SessionRuntimeContext, sessionId: string): ListedAgent | undefined {
  const direct = ctx.agents?.get?.(sessionId)
  if (direct) return direct
  return ctx.agents?.list?.().find((agent) => agent.id === sessionId || agent.session?.id === sessionId)
}

/**
 * 确保指定会话有 live agent:
 * 已 live 直接复用;磁盘上有持久化日志则 resume(恢复完整上下文);否则以该 id 新建。
 * 根取调用方传入的 `admissionRoot`(准入时冻结的根),未传入才查 `huaanworkSessionRoots`,
 * 仍未命中才按项目/任务/header 推导;持久化会话的 `cwd` 必须存在且落在该根内,否则
 * 拒绝接管(缺 `cwd` 时工作目录不可验证,同样 fail closed;AGENTS.md 不变式 6)。两条
 * 路径都不读前台根。已登记根的会话锁在它登记过的根上:准入根不一致时在 `create` /
 * `resume` / `followup` 之前按未启动失败,也不覆盖已登记根。`cancelled` 在 header 读取
 * 与根推导之后各复查一次,期间被删除或取消的排队项不得再写根、`create` / `resume`。
 */
async function ensureChannelAgent(
  ctx: SessionRuntimeContext,
  routeCtx: RouteContext,
  sessionId: string,
  admissionRoot?: string,
  cancelled?: () => boolean,
): Promise<ListedAgent & { followup: (message: unknown) => void }> {
  const roots = ctx.huaanworkSessionRoots
  // 已登记根的会话锁在它登记过的根上:准入根不一致时按未启动失败,不能拆开写者锁与沙箱根,也不得覆盖已登记根。
  const assertMatchesRegisteredRoot = () => {
    const registeredRoot = roots?.get(sessionId)
    if (
      admissionRoot !== undefined &&
      registeredRoot !== undefined &&
      registeredRoot.length > 0 &&
      resolve(registeredRoot) !== resolve(admissionRoot)
    ) {
      throw new Error('该会话属于其他工作区，请先打开对应项目后再继续。')
    }
  }
  assertMatchesRegisteredRoot()
  const live = findAgentBySession(ctx, sessionId)
  if (typeof live?.followup === 'function') {
    return live as ListedAgent & { followup: (message: unknown) => void }
  }

  const agentOptions = { provider: 'deepseek-official', model: 'local' }
  const persisted = await findSessionHeader(join(routeCtx.dshHome, 'sessions'), sessionId)
  // header 读取期间删除的会话不得再被 create / resume 复活(Minor-2)。
  if (cancelled?.()) throw new Error('已取消')
  let root = admissionRoot ?? roots?.get(sessionId)
  if (root === undefined) {
    // 缺 cwd 的会话也先推导再校验:回落的中立根在 `<profile>/workspace` 下,profile
    // 启动时已建,这里只是幂等的同一目录;随后仍按持久化 cwd 做 fail-closed 检查。
    const projects = await listProjects(routeCtx.profileDir)
    const tasks = await listTasks(routeCtx.profileDir)
    root = writableRootForSession({
      profileDir: routeCtx.profileDir,
      sessionId,
      projects,
      tasks,
      headerCwd: typeof persisted?.cwd === 'string' ? persisted.cwd : undefined,
      registeredKbIds: registeredKnowledgeBaseIds(),
    })
  }
  // 推导（含其中的磁盘读取）之后、写根与 create / resume 之前的最后一次取消与登记根复查。
  if (cancelled?.()) throw new Error('已取消')
  assertMatchesRegisteredRoot()
  if (persisted) {
    const cwd = typeof persisted.cwd === 'string' ? persisted.cwd : ''
    if (!cwd || !isInside(root, cwd)) {
      throw new Error('该会话属于其他工作区，请先打开对应项目后再继续。')
    }
    if (typeof ctx.agents?.resume !== 'function') throw new Error('current dsh runtime cannot resume persisted sessions')
    roots?.set(sessionId, root)
    await ctx.agents.resume({ resumeSessionId: sessionId, agentOptions })
  } else {
    if (typeof ctx.agents?.create !== 'function') throw new Error('current dsh runtime cannot create session agents')
    roots?.set(sessionId, root)
    await ctx.agents.create({ sessionId, meta: { cwd: root }, agentOptions })
  }

  const deadline = Date.now() + 15_000
  while (Date.now() < deadline) {
    const agent = findAgentBySession(ctx, sessionId)
    if (typeof agent?.followup === 'function') return agent as ListedAgent & { followup: (message: unknown) => void }
    await new Promise((done) => setTimeout(done, 25))
  }
  throw new Error(`agent for session ${sessionId} did not become ready`)
}

/** 「等于根或在根之内」,与 writable-root / sandbox-cwd 同规则。 */
function isInside(root: string, candidate: string): boolean {
  const rel = relative(resolve(root), resolve(candidate))
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

function cancelAgent(ctx: SessionRuntimeContext, routeCtx: RouteContext, params: unknown): { accepted: true } {
  const sessionId = objectString(params, 'sessionId') ?? sessionIdFor(routeCtx.workspaceRoot.current)
  // 专家团(设计 §13.3):先同步闩停团队运行(置 stopping 并启动取消闭包,排空等待
  // 队列、取消在途成员),再取消父 agent 与包回合。registry 幂等,bridge 的
  // abort/disposed 兜底不会重复清理或重复发布终态。
  void ctx.huaanworkExpertTeamRuns?.cancelBySession(sessionId).catch(() => undefined)
  cancelDirectStarts([sessionId, ...descendantSessionIds(sessionId)])
  // 只取消绑定在该会话上的 agent;通道默认 agent 可能正在跑兄弟会话,不能替它按停止。
  const primary = findAgentBySession(ctx, sessionId)
  const childIds = new Set(childrenOf(sessionId))
  for (const agent of ctx.agents?.list?.() ?? []) {
    if (agent === primary) continue
    const id = agent.session?.id ?? agent.id
    if (id === undefined || !childIds.has(id)) continue
    agent.cancel?.({ kind: 'parent' })
  }
  primary?.cancel?.({ kind: 'user' })
  releaseRouteInput(sessionId)
  // Task 10:包回合的占位(pendingTurns)只在 record.cancel 的 cleanup 里释放,
  // 只等 agent 的 idle 会让同一会话一直无法开始新回合。这里同步发起取消
  // (record.cancel 会立刻 abort 并开始 dispose),不阻塞路由应答。
  if (agentPackageActiveTurns !== undefined) {
    void agentPackageActiveTurns.cancelBySessionId(sessionId, 'cancel').catch(() => undefined)
  }
  return { accepted: true }
}

export type ListedAgent = {
  id?: string
  session?: { id?: string }
  status?: string
  followup?: (message: unknown) => void
  whenIdle?: () => Promise<void>
  cancel?: (reason: { kind: 'parent' | 'user' }) => void
  ctx?: {
    get?: (name: string) =>
      | {
          restrict?: unknown
          schemas?: () => readonly { name?: string }[]
        }
      | undefined
  }
}

type AgentFactoryOptions = { provider: string; model: string }
type AgentCreateOptions = { sessionId: string; meta?: { cwd?: string }; agentOptions?: AgentFactoryOptions }
type AgentResumeOptions = { resumeSessionId: string; agentOptions?: AgentFactoryOptions }

export const AGENT_ID = 'huaanwork'

/** 主 agent-loop 配置的通道 agent(id='huaanwork'),带通道会话 id 回落匹配。 */
export function findSessionAgent(ctx: SessionRuntimeContext, sessionId: string): ListedAgent | undefined {
  const bySession = ctx.agents?.get?.(sessionId)
  if (typeof bySession?.followup === 'function' || typeof bySession?.cancel === 'function') return bySession
  const byId = ctx.agents?.get?.(AGENT_ID)
  if (typeof byId?.followup === 'function' || typeof byId?.cancel === 'function') return byId
  return ctx.agents?.list?.().find((agent) => {
    const id = agent.id
    const sid = agent.session?.id
    return sid === sessionId || id === sessionId || id === AGENT_ID
  })
}

async function waitForAgent(
  ctx: SessionRuntimeContext,
  sessionId: string,
): Promise<ListedAgent & { followup: (message: unknown) => void }> {
  const deadline = Date.now() + 15_000
  while (Date.now() < deadline) {
    const agent = findSessionAgent(ctx, sessionId)
    if (typeof agent?.followup === 'function') return agent as ListedAgent & { followup: (message: unknown) => void }
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  throw new Error('session.send requires the Task 5 agent-loop plugins to be booted')
}

async function answerApproval(
  ctx: SessionRuntimeContext,
  routeCtx: RouteContext,
  params: unknown,
  result: ApprovalResult,
): Promise<{ handled: boolean }> {
  const approvals = ctx.huaanworkApprovals
  if (!approvals) return { handled: false }
  const approvalRequestId = objectString(params, 'approvalRequestId')
  if (!approvalRequestId || !resolveApproval(approvals, approvalRequestId, result)) {
    routeCtx.logger('Ignoring unknown sidecar approval request')
    return { handled: false }
  }
  return { handled: true }
}

// —— 会话日志存储(旧 host.ts:1373-1432;根由调用方传入,Task 10 复用)——

async function listSessions(sessionsRoot: string): Promise<SessionSummary[]> {
  const files = await sessionLogFiles(sessionsRoot)
  const summaries = await Promise.all(files.map(async (file) => summarizeSessionLog(await readSessionText(file))))
  return summaries
    .filter((summary): summary is SessionSummary => summary !== undefined)
    .sort((a, b) => b.lastTime - a.lastTime)
}

async function openSession(sessionsRoot: string, params: unknown): Promise<unknown> {
  const sessionId = objectString(params, 'sessionId')
  if (!sessionId) throw new Error('session.open requires params.sessionId')
  const located = await locateSessionFile(sessionsRoot, sessionId)
  if (!located) throw new Error(`session ${sessionId} was not found`)
  const text = await readSessionText(located.file)
  return {
    header: located.header,
    log: text,
    records: detailRecords(text),
    summary: summarizeSessionLog(text),
  }
}

/** 递归收集已登记的后代会话;父会话删除时它们的模型/根键一并清掉。 */
function descendantSessionIds(sessionId: string): string[] {
  const collected: string[] = []
  const seen = new Set<string>()
  const pending = [...childrenOf(sessionId)]
  while (pending.length > 0) {
    const id = pending.shift()!
    if (seen.has(id)) continue
    seen.add(id)
    collected.push(id)
    pending.push(...childrenOf(id))
  }
  return collected
}

/** 若对侧创建工具仍挂在本会话上（未落盘草稿时改口切换），先卸除再挂本侧工具。 */
function detachOtherCreationTools(
  ctx: SessionRuntimeContext,
  sessionId: string,
  otherTools: readonly string[],
  detach: (ctx: SessionRuntimeContext, sessionId: string) => void,
): void {
  if (!otherTools.some((name) => isAgentToolAttached(ctx.huaanworkAttachments, sessionId, name))) return
  detach(ctx, sessionId)
}

/**
 * 删除或级联清理会话时统一移除两类创建草稿；清理失败只记日志，
 * 不让外层删除（会话/任务/项目/自动化）在日志已删后谎报失败。
 */
export function discardSessionCreationDrafts(
  profileDir: string,
  sessionId: string,
  logger?: (message: string) => void,
  caller = 'session.remove',
): void {
  try {
    discardSkillCreationDraft(profileDir, sessionId)
  } catch (error) {
    logger?.(`${caller}: 技能草稿清理失败 ${sessionId}: ${error instanceof Error ? error.message : String(error)}`)
  }
  try {
    discardAgentPackageDraft(profileDir, sessionId)
  } catch (error) {
    logger?.(`${caller}: 智能体草稿清理失败 ${sessionId}: ${error instanceof Error ? error.message : String(error)}`)
  }
}

/**
 * 删除会话前必须先释放的运行态：等待中的卡片、绑定的 live agent、子会话登记、
 * 坏参数计数与上一份已确认的计划目标。`session.remove` 与 task/project 级联删除
 * 两条路径共用同一实现，避免只清文件、留下会继承到同名新会话的旧状态。
 */
export function releaseSessionRuntime(ctx: SessionRuntimeContext | undefined, sessionId: string): void {
  // 后代名单在 forgetChildSessions 之前快照:登记表清空后就查不到了。
  const descendants = descendantSessionIds(sessionId)
  // 删除会话是团队运行的终止路径(设计 §13.3):同步闩停并启动取消闭包(成员/团长
  // 清理异步收敛,不阻塞删除),同时卸载该父会话在途的回合观察器,防止已删会话的
  // 迟到事件继续聚合并回调结算。
  void ctx?.huaanworkExpertTeamRuns?.cancelBySession(sessionId).catch(() => undefined)
  // 生产环境的 ctx 具备 `on` 且与 `bindExpertTeamObserver` 传入同一实例：按 ctx 精确卸载，
  // 避免同进程多 Host 互相误伤；测试桩的精简 ctx 不含 `on` 时按 sessionId 兜底卸载。
  disposeExpertTeamObservers(sessionId, ctx?.on === undefined ? undefined : ctx)
  cancelDirectStarts([sessionId, ...descendants])
  releaseRouteInput(sessionId)
  if (ctx) findAgentBySession(ctx, sessionId)?.cancel?.({ kind: 'user' })
  // 等待项一并收掉:否则下一次 drain 会对已删除会话走 sendToAgent → ensureChannelAgent,
  // 无 header 后重新 create,已删除会话被复活并执行排队文本(最终评审 Important 2)。
  // 只动队列,不碰活动写者:删除会话不是对执行中回合的提前 release。
  ctx?.huaanworkTurnScheduler?.cancelQueuedItemsForSession(sessionId)
  forgetChildSessions(sessionId)
  forgetChildSession(sessionId)
  clearInvalidRoute(sessionId)
  forgetConfirmedTarget(sessionId)
  if (ctx) {
    for (const id of [sessionId, ...descendants]) {
      // 删除是创建流程的终止路径:草稿由 removeSession 清理,运行态附件与挂起解绑项
      // 在这里卸除,防止同 sessionId 重建后继承或被晚到的旧 tools/result 误卸。
      releaseAttachmentPending(ctx.huaanworkAttachments, id)
      detachSkillCreationTools(ctx, id)
      detachCreationTools(ctx, id)
      // 团队派工工具只属于进行中的团队回合:会话销毁后不得随同 id 重建继承。
      if (ctx.huaanworkAttachments !== undefined) {
        detachAgentTools(ctx.huaanworkAttachments, id, [EXPERT_TEAM_DISPATCH_TOOL])
      }
      ctx.huaanworkSessionModels?.delete(id)
      ctx.huaanworkSessionRoots?.delete(id)
      // 未激活或稳定通道会话删除后可能以同 id 重建:清掉锚点与未消费的 pending,
      // 否则新会话的第一轮会继承已删会话的回合归属。
      ctx.huaanworkTurnAnchors?.clearSession(id)
      // 系统技能租约随会话销毁无条件释放并清 active goal 标记(与 bridge 的
      // session/disposed 同一契约;两处都幂等)。
      releaseSystemSkillLease(ctx, id, { clearGoal: true })
    }
    // M1-3:删除会话是知识库挂载/冻结状态的终止路径。内存态必须同步清掉(同 sessionId
    // 重建不得继承旧挂载或旧冻结集),删盘只投递宿主注入的串行清理队列。
    ctx.huaanworkSessionKnowledge?.delete(sessionId)
    const doomedSessionIds = new Set([sessionId, ...descendants])
    for (const id of doomedSessionIds) {
      ctx.huaanworkPendingTurnKb?.delete(id)
      ctx.huaanworkFrozenTurnKb?.delete(id)
      // KB_QUERY_TOOLS 只属于本回合的冻结集:会话销毁后不得随同 id 重建继承。
      if (ctx.huaanworkAttachments !== undefined) {
        detachAgentTools(ctx.huaanworkAttachments, id, KB_QUERY_TOOLS)
      }
    }
    const childTurnKnowledge = ctx.huaanworkChildTurnKnowledge
    if (childTurnKnowledge !== undefined) {
      for (const [childSessionId, entry] of [...childTurnKnowledge]) {
        // 根会话整树(含深度 2 孙代)与「键就是被删会话」两种归属都要清。
        if (doomedSessionIds.has(childSessionId) || doomedSessionIds.has(entry.rootSessionId)) {
          childTurnKnowledge.delete(childSessionId)
        }
      }
    }
  }
  // 删盘异步投递;精简测试桩未注入 cleaner 时降级 no-op(规格 §9.1)。
  postSessionKnowledgeCleanup(sessionId)
  postSessionDiscoveryCleanup(sessionId)
}

/**
 * 删除会话日志(并在必要时删除它的独立中立兄弟根)。
 *
 * D5 = E 的诚实口径:删除一个仍有在途回合的独立会话时,物理目录在写者仍活跃时被删掉,
 * 该轮剩余的工具写可能因 ENOENT 失败;子代理收尾期间可能重建部分目录。启动清扫**不会**
 * 回收这类残留(清扫只遍历已登记项目根,且 `workspace-sessions` 被列进 `protectedRoots`)。
 * 爆炸半径限于该会话**自己**仍在途的那一轮,但**不承诺**该轮剩余写的落点:删除时
 * `releaseSessionRuntime` 会从 `huaanworkSessionRoots` 摘掉该会话,此后 `pinnedCwd` /
 * `sessionWorkspaceRoot` 回落前台根(`huaanworkWorkspaceRoot.current`),剩余工具写可能
 * 落进共享 `workspace` 或当前项目根,直到回合结束。因此该窗口内没有写位置保证,不得
 * 据此声称「只影响被删会话自己的兄弟根」。
 * 不得声称「删除会等收尾完成」,也不得声称「不会留下任何残留」。
 */
async function removeSession(
  ctx: SessionRuntimeContext | undefined,
  sessionsRoot: string,
  params: unknown,
  opts: { profileDir?: string; logger?: (message: string) => void } = {},
): Promise<{ removed: true; artifactCleanup?: ArtifactCleanupReport }> {
  const rawSessionId = objectString(params, 'sessionId')
  if (!rawSessionId) throw new Error('session.remove requires params.sessionId')
  const sessionId = assertSafePathSegment(rawSessionId, 'sessionId')
  const located = await locateSessionFile(sessionsRoot, sessionId)
  // 没有日志就没有 `session.remove` 入口:`session.new` 铸出的兄弟根若从未写入会话日志,
  // 这里在清理之前就抛 not-found,目录删不掉;启动清扫又把 `workspace-sessions` 列为
  // protectedRoots(见上方 D5 注释),所以那个空目录不可回收。删除条件不因此放宽。
  if (!located) throw new Error(`session ${sessionId} was not found`)
  // 删日志之前先把会话从运行态里摘出来（见 releaseSessionRuntime 的注释）。
  releaseSessionRuntime(ctx, sessionId)
  await unlink(located.file)
  // D5 = E 不变量:只有「通过 assertSafePathSegment **且** 带中立稳定前缀」的会话
  // 才有专属兄弟根可删。放宽其中任何一个条件,都会把共享 workspace 或某个项目根
  // 变成递归删除的目标(负例见 sessions.spec.ts 的
  // `sessionRemove only ever touches the minted sibling root …`)。
  const { profileDir, logger } = opts
  let artifactCleanup: ArtifactCleanupReport | undefined
  if (profileDir) {
    // 删除会话=放弃未完成草稿(owner 2026-11-16 裁定):两类创建草稿随会话一并清理,
    // 否则稳定通道会话重建同 sessionId 时旧草稿复活并继续注入创建流程。
    discardSessionCreationDrafts(profileDir, sessionId, logger, 'session.remove')
    const neutralStable = sessionIdFor(resolve(neutralWorkspaceRootPath(profileDir)))
    if (sessionId.startsWith(`${neutralStable}-`)) {
      const siblingRoot = neutralSessionRootPath(profileDir, sessionId)
      // 立即删,不等回合/子代理收尾(D5 = E)。失败只记日志不抛出:会话日志已经删掉,
      // 把删除报告成失败会让界面停在一个已经不存在的会话上。
      await rm(siblingRoot, { recursive: true, force: true }).catch((error: unknown) => {
        logger?.(
          `session.remove: 未能删除独立会话根 ${siblingRoot}: ${error instanceof Error ? error.message : String(error)}`,
        )
      })
    }
    // 结果文件随会话删除;失败同样不回滚已经删掉的会话日志,只报告清理不完整。
    try {
      await removeArtifactsOfSession(profileDir, sessionId)
    } catch (error: unknown) {
      logger?.(
        `session.remove: 结果文件未能完全清理 ${sessionId}: ${error instanceof Error ? error.message : String(error)}`,
      )
      artifactCleanup = incompleteArtifactCleanup()
    }
  }
  // 回收结果并等待已投递的发现数据物理级联清理（有界超时，清理失败不回滚已删除会话）。
  await awaitSessionDiscoveryCleanups([sessionId])
  return { removed: true, ...(artifactCleanup === undefined ? {} : { artifactCleanup }) }
}

/** 按 header.id 定位会话日志文件(含 .jsonl.zstd);不存在返回 undefined。 */
async function locateSessionFile(
  sessionsRoot: string,
  sessionId: string,
): Promise<{ file: string; header: Record<string, unknown> } | undefined> {
  for (const file of await sessionLogFiles(sessionsRoot)) {
    const header = await readSessionHeader(file)
    if (header?.id === sessionId) return { file, header }
  }
  return undefined
}

/** 只读定位会话头(ensureChannelAgent 用以判定 create 还是 resume)。 */
export async function findSessionHeader(
  sessionsRoot: string,
  sessionId: string,
): Promise<Record<string, unknown> | undefined> {
  const located = await locateSessionFile(sessionsRoot, sessionId)
  return located?.header
}

/** 递归枚举会话日志文件(含 `.jsonl.zstd`);sessions 根不存在返回空数组。 */
export async function sessionLogFiles(sessionsRoot: string): Promise<string[]> {
  try {
    const entries = await readdir(sessionsRoot, { recursive: true, withFileTypes: true })
    return entries
      .filter((entry) => entry.isFile() && (entry.name.endsWith('.jsonl') || entry.name.endsWith('.jsonl.zstd')))
      .map((entry) => join(entry.parentPath, entry.name))
  } catch (error: unknown) {
    if ((error as { code?: string }).code === 'ENOENT') return []
    throw error
  }
}

/** 会话是否工作在指定项目目录(含子目录)内——项目隔离的会话过滤依据。 */
function sessionWithinRoot(session: SessionSummary, root: string): boolean {
  if (typeof session.cwd !== 'string' || !session.cwd) return false
  const cwd = resolve(session.cwd)
  const base = resolve(root)
  return cwd === base || cwd.startsWith(`${base}${sep}`)
}

function objectString(params: unknown, key: string): string | undefined {
  return params && typeof params === 'object' && typeof (params as Record<string, unknown>)[key] === 'string'
    ? (params as Record<string, string>)[key]
    : undefined
}

function objectAtName(params: unknown): string | undefined {
  if (!params || typeof params !== 'object') return undefined
  const at = (params as Record<string, unknown>).at
  if (!at || typeof at !== 'object') return undefined
  const name = (at as Record<string, unknown>).name
  if (typeof name !== 'string') return undefined
  const trimmed = name.trim()
  return trimmed.length > 0 ? trimmed : undefined
}

/**
 * `at.kind` 目标类别(设计 §11.3)。只有显式的 `'expert-team'` 进入团队分支;缺省或
 * 未知取值按旧 `@<slug>` 智能体处理,保持既有语义。
 */
function objectAtKind(params: unknown): 'expert-team' | undefined {
  if (!params || typeof params !== 'object') return undefined
  const at = (params as Record<string, unknown>).at
  if (!at || typeof at !== 'object') return undefined
  return (at as Record<string, unknown>).kind === 'expert-team' ? 'expert-team' : undefined
}

/**
 * 本轮 followup 的稳定消息 id:顶层 `clientMessageId` 优先,缺失时由 Host 生成 UUID。
 *
 * 唯一计算点住在 `expert-team/session.ts`(团队运行、turn anchor 与 followup 必须
 * 复用同一次结果,设计 §11.3 / §17);这里转出同一实现供既有调用方与测试使用。
 */
export { resolveFollowupClientMessageId }

/** 会话来源:整理槽(`huaanwork-kb-org-`)为 `'knowledge'`,发现槽(`huaanwork-skill-discovery-`)防御性为 `'skill-discovery'`,自动化运行会话(`huaanwork-auto-`)为 `'automation'`,其余为 `'advanced'`。 */
export function turnOriginForSession(sessionId: string): 'automation' | 'knowledge' | 'skill-discovery' | 'advanced' {
  if (isSkillDiscoverySessionId(sessionId)) return 'skill-discovery'
  if (sessionId.startsWith(AUTO_SESSION_PREFIX)) return 'automation'
  return isKbOrganizeSessionId(sessionId) ? 'knowledge' : 'advanced'
}

/**
 * 本次 `session.send` 对应的旧 @ 运行卡锚点(`at.clientMessageId`)。
 *
 * 只在 `at` 里读,与 `objectAtName` 同形(字符串、去空白后非空);它不是取消
 * capability,也不参与 runId 生成或权限判断,只用于把运行卡片锚定到这条消息。
 */
function objectAtClientMessageId(params: unknown): string | undefined {
  if (!params || typeof params !== 'object') return undefined
  const at = (params as Record<string, unknown>).at
  if (!at || typeof at !== 'object') return undefined
  const clientMessageId = (at as Record<string, unknown>).clientMessageId
  if (typeof clientMessageId !== 'string') return undefined
  const trimmed = clientMessageId.trim()
  return trimmed.length > 0 ? trimmed : undefined
}

function objectBool(params: unknown, key: string): boolean {
  return Boolean(
    params && typeof params === 'object' && (params as Record<string, unknown>)[key] === true,
  )
}

// —— agents 目录(与 agent.list/get/refresh 路由及 @agent 分发共用同一实例,由 index.ts 注入)——

const EMPTY_AGENTS_HOST: AgentsHost = {
  list: () => ({ items: [] }),
  refresh: async () => ({ items: [] }),
  get: async () => undefined,
  setEnabled: () => {
    throw new Error('agentsDirectory is not initialized')
  },
  addEndpoint: () => ({
    ok: false,
    fieldErrors: [{ field: 'name', message: 'agentsDirectory is not initialized' }],
  }),
  removeEndpoint: () => {
    throw new Error('agentsDirectory is not initialized')
  },
  snapshotForRuntime: () => ({ items: [] }),
}

let agentsDirectory: AgentsHost | null = null

/** agents-host 真实实现接线时调用(与 agent.list/get 路由同一实例)。 */
export function setAgentsDirectory(directory: AgentsHost): void {
  agentsDirectory = directory
}

/** agent.list/get/refresh 路由与 @agent 分发共用同一目录实例(index.ts 注入)。 */
export function getAgentsDirectory(): AgentsHost {
  if (!agentsDirectory) {
    throw new Error('agentsDirectory is not initialized')
  }
  return agentsDirectory
}

/**
 * 智能体包宿主单例(创建入口与 Task 7 路由共用)。
 *
 * 实例由 `index.ts` 在 agentsHost 之后注入;实现住在 `agent-package/creation.ts`,
 * 这里按 `setAgentsDirectory` 的同一模式转出公开入口。
 */
export { getAgentPackageHost, setAgentPackageHost } from './agent-package/creation.ts'

/**
 * 在途包回合登记表(Task 10)。与 host、catalog-security 共用同一实例,
 * `session.cancel` 必须走它才能连同 `pendingTurns` 占位一起释放。
 */
let agentPackageActiveTurns: AgentPackageActiveTurnRegistry | undefined

/** index 在创建 host 之后注入;测试可直接换入自己的实例。 */
export function setAgentPackageActiveTurns(registry: AgentPackageActiveTurnRegistry | undefined): void {
  agentPackageActiveTurns = registry
}

// —— route handlers(旧 host.ts:978-1012 的 case 语义;错误消息逐字)——

// —— 回合调度接线(Task 6)——

type DirectStart = { sessionId: string; cancelled: boolean }

/** 在途立即启动(`session.send` 准入 `kind: 'start'` 至 `sendToAgent` 结束);删除或取消会话时置真。 */
const directStarts = new Set<DirectStart>()

function cancelDirectStarts(sessionIds: Iterable<string>): void {
  const targets = new Set(sessionIds)
  for (const entry of directStarts) {
    if (targets.has(entry.sessionId)) entry.cancelled = true
  }
}

/**
 * 到期自动化的一次评估(Task 8)。index.ts 注入 automation-scheduler 导出的
 * `evaluateDueAutomations`;sessions.ts 不反过来 import 调度器,避免循环依赖。
 */
let reevaluateDueAutomations: (() => void) | undefined

/** Task 8 在 index.ts 注入单次评估函数;传 undefined 恢复空实现。 */
export function setReevaluateDueAutomations(fn: (() => void) | undefined): void {
  reevaluateDueAutomations = fn
}

/**
 * 用户队列排空后的整理槽重评估(Task 6 注入执行器)。排在到期自动化评估之后,
 * 让刚让出的名额先走用户队列与自动化,再决定是否排下一次整理。
 */
let reevaluateKbOrganize: (() => void) | undefined

/** Task 6 在 index.ts 注入整理槽重评估函数;传 undefined 恢复空实现。 */
export function setReevaluateKbOrganize(fn: (() => void) | undefined): void {
  reevaluateKbOrganize = fn
}

/** 自动技能发现重评估函数(index.ts 注入);未注入时 drainUserQueue 保持原三段顺序。 */
let reevaluateSkillDiscovery: (() => void) | undefined

/** 注入自动技能发现重评估函数;传 undefined 复位。 */
export function setReevaluateSkillDiscovery(fn: (() => void) | undefined): void {
  reevaluateSkillDiscovery = fn
}

/**
 * 会话自动技能发现的异步级联清理入口(`releaseSessionRuntime` 末尾投递,统一覆盖
 * `session.remove`、`project.remove` 与 `task.remove` 三条删会话路径)。
 */
let sessionDiscoveryCleaner: ((sessionId: string) => void | Promise<void>) | undefined

/** 注入自动技能发现清理器;返回按函数身份校验的 disposer,旧退场不得摘掉新 cleaner。 */
export function setSessionDiscoveryCleaner(
  cleaner: ((sessionId: string) => void | Promise<void>) | undefined,
): () => void {
  sessionDiscoveryCleaner = cleaner
  let disposed = false
  return () => {
    if (disposed) return
    disposed = true
    if (sessionDiscoveryCleaner === cleaner) sessionDiscoveryCleaner = undefined
  }
}

const DISCOVERY_CLEANUP_WAIT_TIMEOUT_MS = 1_000
const pendingDiscoveryCleanups = new Map<string, Set<Promise<void>>>()

/** 投递异步级联清理:同步抛错与异步 rejection 都不回滚也不中断删除会话。 */
function postSessionDiscoveryCleanup(sessionId: string): void {
  const cleaner = sessionDiscoveryCleaner
  if (cleaner === undefined) return
  try {
    const pending = cleaner(sessionId)
    if (pending !== undefined) {
      const settled = Promise.resolve(pending).then(() => undefined, () => undefined)
      let bucket = pendingDiscoveryCleanups.get(sessionId)
      if (!bucket) {
        bucket = new Set()
        pendingDiscoveryCleanups.set(sessionId, bucket)
      }
      bucket.add(settled)
      void settled.finally(() => {
        const current = pendingDiscoveryCleanups.get(sessionId)
        if (!current) return
        current.delete(settled)
        if (current.size === 0) pendingDiscoveryCleanups.delete(sessionId)
      })
    }
  } catch {
    // 清理器同步失败不阻断会话删除。
  }
}

/**
 * K3-I2:在删会话路由返回前有界等待对应会话的发现数据级联清理落盘;
 * 保持 `releaseSessionRuntime` 同步非阻塞,同时消除路由已返回但磁盘未删的窗口。
 */
export async function awaitSessionDiscoveryCleanups(
  sessionIds: Iterable<string>,
  timeoutMs = DISCOVERY_CLEANUP_WAIT_TIMEOUT_MS,
): Promise<void> {
  const tasks: Promise<void>[] = []
  for (const id of sessionIds) {
    const bucket = pendingDiscoveryCleanups.get(id)
    if (!bucket) continue
    for (const task of bucket) tasks.push(task)
  }
  if (tasks.length === 0) return
  const budget = Number.isFinite(timeoutMs) && timeoutMs >= 0 ? timeoutMs : DISCOVERY_CLEANUP_WAIT_TIMEOUT_MS
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([
      Promise.allSettled(tasks),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, budget)
        timer.unref?.()
      }),
    ])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

/** `sendToAgent` 在 `invokeSkillText` 包装前透传给 `collector.onTurnStart` 的输入。 */
export type SessionDiscoveryTurnStartInput = {
  sessionId: string
  rawText: string
  turnAnchorId?: string
  explicitSkillName?: string
}

let sessionDiscoveryTurnObserver: ((input: SessionDiscoveryTurnStartInput) => void) | undefined

/** 注入回合开始观察器;返回按函数身份校验的 disposer。 */
export function setSessionDiscoveryTurnObserver(
  observer: ((input: SessionDiscoveryTurnStartInput) => void) | undefined,
): () => void {
  sessionDiscoveryTurnObserver = observer
  let disposed = false
  return () => {
    if (disposed) return
    disposed = true
    if (sessionDiscoveryTurnObserver === observer) sessionDiscoveryTurnObserver = undefined
  }
}

/** 同步通知回合开始观察器;观察器抛错绝不阻断 `sendToAgent` 主链路。 */
function notifySessionDiscoveryTurnStart(input: SessionDiscoveryTurnStartInput): void {
  const observer = sessionDiscoveryTurnObserver
  if (observer === undefined) return
  try {
    observer(input)
  } catch {
    // 旁路观察异常不影响正常发送。
  }
}

/**
 * 会话知识库的异步删盘入口(M1-3)。`releaseSessionRuntime` 保持同步 `void`,只投递
 * 宿主注入的串行清理队列;精简测试桩/第三方 Host 未注入时降级 no-op。
 */
let sessionKnowledgeCleaner: ((sessionId: string) => void | Promise<void>) | undefined

/**
 * 注入清理队列(对齐 `setReevaluateDueAutomations` 的注入方式)。返回按函数身份校验的
 * disposer:旧知识库 effect 的晚到退场不得摘掉新 effect 刚注入的 cleaner(与
 * `setKnowledgeHost` 同因,M-5 类竞态)。
 */
export function setSessionKnowledgeCleaner(
  cleaner: ((sessionId: string) => void | Promise<void>) | undefined,
): () => void {
  sessionKnowledgeCleaner = cleaner
  let disposed = false
  return () => {
    if (disposed) return
    disposed = true
    if (sessionKnowledgeCleaner === cleaner) sessionKnowledgeCleaner = undefined
  }
}

/** 投递异步删盘:同步抛错与意外 rejection 都不得中断删除会话或制造 unhandled rejection。 */
function postSessionKnowledgeCleanup(sessionId: string): void {
  const cleaner = sessionKnowledgeCleaner
  if (cleaner === undefined) return
  try {
    const pending = cleaner(sessionId)
    if (pending !== undefined) {
      void pending.catch(() => undefined)
    }
  } catch {
    // 清理队列同步构造失败(非法 id 等):删除主流程照常完成,写盘失败由队列自己记日志。
  }
}

/**
 * 只消费一次用户队列,再评估一次到期自动化,随后重评估整理槽与自动技能发现,不释放任何回合名额
 * (F1/GUI 3.4:settings.set 调大并发上限后的主动排空——等待项无需活动回合
 * release 即可出队;调度器按当前上限与根写者自检,名额已满时是 no-op)。
 * 返回本轮真正出队的 `queueItemId`;启动所有权已交给 `startQueuedItem`,既有调用方
 * 可以忽略返回值。
 */
export function drainUserQueue(ctx: SessionRuntimeContext, routeCtx: RouteContext): readonly string[] {
  const scheduler = ctx.huaanworkTurnScheduler
  if (scheduler === undefined) return []
  const started = scheduler.drainQueue()
  for (const item of started) void startQueuedItem(ctx, routeCtx, item)
  reevaluateDueAutomations?.()
  reevaluateKbOrganize?.()
  reevaluateSkillDiscovery?.()
  return started.map((item) => item.queueItemId)
}

/**
 * 释放一个回合名额,再消费一次用户队列,最后再评估一次到期自动化
 * (Task 8:automations-host 复用同一个释放器,不复制这套顺序)。
 */
export function releaseAndDrain(ctx: SessionRuntimeContext, routeCtx: RouteContext, sessionId: string): void {
  const scheduler = ctx.huaanworkTurnScheduler
  if (scheduler === undefined) return
  scheduler.release(sessionId)
  drainUserQueue(ctx, routeCtx)
}

/** 每次准入一个释放器:晚到的第二次 idle 回调不会放掉接手的那一回合。 */
function createReleaseOnce(
  ctx: SessionRuntimeContext,
  routeCtx: RouteContext,
  sessionId: string,
): () => void {
  let released = false
  return () => {
    if (released) return
    released = true
    releaseAndDrain(ctx, routeCtx, sessionId)
  }
}

/**
 * 队列项出队后重新复检根目录、模型条目与网络门禁,通过才把同一组
 * text/skill/at 交给 `sendToAgent`。失败项只发 `session/queue-fail`,不重新入队,
 * 也不发 `session/queue-start`;名额由本函数释放,除非启动已延后给 `@` 激活的 idle 清理。
 * 启动受理(已发 `session/queue-start`)之后的失败只记日志:回合已在跑,名额不得回收。
 */
async function startQueuedItem(
  ctx: SessionRuntimeContext,
  routeCtx: RouteContext,
  item: QueueItem,
): Promise<void> {
  const scheduler = ctx.huaanworkTurnScheduler
  const releaseOnce = createReleaseOnce(ctx, routeCtx, item.sessionId)
  /** `@` 激活已发布时启动未完成(取消返回或 followup 抛错):名额归 idle 清理,`fail` 不得提前释放。 */
  let deferred = false
  /** followup 已受理:其后的事件或写回失败不得回退成失败项,名额归 idle 清理。 */
  let started = false
  const fail = (reason: string): void => {
    try {
      routeCtx.emit({
        event: 'session/queue-fail',
        sessionId: item.sessionId,
        tabId: item.tabId,
        queueItemId: item.queueItemId,
        reason,
      })
    } finally {
      // emit 抛错也必须让出名额,否则后续等待项永远起不来;延后的名额由 idle 清理释放。
      if (!deferred) releaseOnce()
    }
  }

  try {
    if (!existsSync(item.root) || !statSync(item.root).isDirectory()) {
      fail('可写根目录不存在')
      return
    }
    const settings = await readHuaanworkSettings(routeCtx.profileDir)
    const resolved = resolveSessionModel({
      sessionId: item.sessionId,
      table: new Map([[item.sessionId, item.modelId]]),
      models: settings.models,
      active: { base_url: settings.base_url, model: settings.model, api_key: settings.api_key },
      allowNetwork: settings.allow_network,
    })
    if (!resolved.ok) {
      fail(resolved.reason)
      return
    }
    const result = await sendToAgent(
      ctx,
      routeCtx,
      {
        text: item.text,
        sessionId: item.sessionId,
        // Host 为缺省发送生成的 id 只走 admission,不冒充请求顶层锚(旧 @ 卡片锚由
        // `at.clientMessageId` 保持);请求自带顶层 id 时照旧回放。
        ...(item.clientMessageId === undefined || item.clientMessageIdFromRequest !== true
          ? {}
          : { clientMessageId: item.clientMessageId }),
        ...(item.skill === undefined ? {} : { skill: item.skill }),
        ...(item.at === undefined ? {} : { at: item.at }),
      },
      {
        root: item.root,
        modelId: item.modelId,
        release: releaseOnce,
        cancelled: () => scheduler?.isStartCancelled(item.queueItemId) === true,
        // sendToAgent 在 `@` 激活已发布时(取消返回或 followup 抛错)回调此处,
        // 让 `fail` 跳过提前释放;名额由 idle 清理的唯一一次 `releaseOnce` 接手。
        deferRelease: () => {
          deferred = true
        },
        // M1-3:入队时定稿的 followupId 与挂载快照原样带入,出队不重读默认表。
        ...(item.clientMessageId === undefined ? {} : { clientMessageId: item.clientMessageId }),
        ...(item.kbIds === undefined ? {} : { kbIds: item.kbIds }),
        ...(item.explicitKbIds === undefined ? {} : { explicitKbIds: item.explicitKbIds }),
        ...(item.kbSetVersion === undefined ? {} : { kbSetVersion: item.kbSetVersion }),
      },
    )
    if (!result.started) {
      fail(result.reason ?? '排队回合未能启动')
      return
    }
    started = true
    // followup 受理即公布启动:其后的写回 await 会重新打开「取消找不着消息」的窗口。
    routeCtx.emit({
      event: 'session/queue-start',
      sessionId: item.sessionId,
      tabId: item.tabId,
      queueItemId: item.queueItemId,
    })
    // 出队且 followup 受理后才写回任务模型与空标签首回合的默认挂载(排队期间不写)。
    await rememberTaskModel(routeCtx, item.sessionId, item.modelId)
    await rememberSessionKnowledgeMount(ctx, routeCtx, item.sessionId, {
      ...(item.kbIds === undefined ? {} : { kbIds: item.kbIds }),
      ...(item.explicitKbIds === undefined ? {} : { explicitKbIds: item.explicitKbIds }),
      ...(item.kbSetVersion === undefined ? {} : { kbSetVersion: item.kbSetVersion }),
    })
  } catch (error) {
    if (started) {
      // 回合已经在跑:失败的只是启动后的事件/写回,不能回收名额或补发 queue-fail。
      routeCtx.logger(
        `session.send: 排队回合已启动,启动后事件失败(${item.sessionId}):${error instanceof Error ? error.message : String(error)}`,
      )
      return
    }
    fail(error instanceof Error ? error.message : String(error))
  } finally {
    scheduler?.finishStart(item.queueItemId)
  }
}

/**
 * 子任务记住本次准入的模型:只在回合真正交给模型之后调用(排队期间不写,避免选择先于事实落盘)。
 * 已有 modelId 的任务不被改写;写盘失败只记日志——回合已经开始,不能把发送报告成失败。
 */
async function rememberTaskModel(routeCtx: RouteContext, sessionId: string, modelId: string): Promise<void> {
  try {
    const task = (await listTasks(routeCtx.profileDir)).find((item) => item.sessionId === sessionId)
    if (task === undefined || task.modelId !== undefined) return
    await setTaskModel(routeCtx.profileDir, { taskId: task.id, modelId })
  } catch (error) {
    routeCtx.logger(`session.send: 子任务模型写回失败(${sessionId}):${error instanceof Error ? error.message : String(error)}`)
  }
}

/**
 * 会话默认挂载的写回入口(M1-3)。`sessions.ts` 不反向 import `knowledge/session-store.ts`
 * (它已经运行时引用本模块的 `sessionLogFiles`),写入口由知识库 effect 注入,缺席时只更新
 * 内存镜像(规格 §9.1:写盘失败绝不取消回合)。
 */
export type SessionKnowledgeWriter = (
  profileDir: string,
  sessionId: string,
  kbIds: readonly string[],
  logger?: (message: string) => void,
) => Promise<void>

let sessionKnowledgeWriter: SessionKnowledgeWriter | undefined

/**
 * 注入挂载写回入口(对齐 `setSessionKnowledgeCleaner` 的注入方式)。返回按函数身份
 * 校验的 disposer:旧知识库 effect 的晚到退场不得摘掉新 effect 刚注入的写入口。
 */
export function setSessionKnowledgeWriter(writer: SessionKnowledgeWriter | undefined): () => void {
  sessionKnowledgeWriter = writer
  let disposed = false
  return () => {
    if (disposed) return
    disposed = true
    if (sessionKnowledgeWriter === writer) sessionKnowledgeWriter = undefined
  }
}

/** 回合启动前同步退掉该会话引用删除墓碑的注入入口（I-3，按函数身份注销）。 */
export type SessionCitationTombstoneRetirer = (
  profileDir: string,
  sessionId: string,
  logger?: (message: string) => void,
) => void

let sessionCitationTombstoneRetirer: SessionCitationTombstoneRetirer | undefined

/** 注入同步退墓碑入口，返回按身份校验的 disposer。 */
export function setSessionCitationTombstoneRetirer(
  retirer: SessionCitationTombstoneRetirer | undefined,
): () => void {
  sessionCitationTombstoneRetirer = retirer
  let disposed = false
  return () => {
    if (disposed) return
    disposed = true
    if (sessionCitationTombstoneRetirer === retirer) sessionCitationTombstoneRetirer = undefined
  }
}

/** 空标签首回合默认挂载写回所需的准入切片。 */
type KnowledgeMountWriteBack = Pick<AgentTurnAdmission, 'kbIds' | 'explicitKbIds' | 'kbSetVersion'>

/**
 * 空标签首条 `session.send({ kbIds })` 的默认挂载写回(规格 §9.1,对齐 `rememberTaskModel`)。
 *
 * 只在 `followupAccepted` 之后调用;已有挂载的后续改选走 `session.knowledge.set`,发送路径
 * 绝不覆盖。写回前复查版本:排队/启动期间收到过 `set` 或删库时版本已变,放弃本次写回。
 * 空标签没有挂载条目,删库钩子不会 bump 版本,因此写回还必须与仍存活的库求交。
 * 内存镜像总是更新;落盘经宿主注入的写入口,失败只记日志。
 */
async function rememberSessionKnowledgeMount(
  ctx: SessionRuntimeContext,
  routeCtx: RouteContext,
  sessionId: string,
  admission: KnowledgeMountWriteBack,
): Promise<void> {
  if (admission.explicitKbIds !== true) return
  const requested = admission.kbIds
  if (requested === undefined || requested.length === 0) return
  const holder = ctx.huaanworkSessionKnowledge
  if (holder === undefined) return
  const current = holder.get(sessionId)
  // 空标签首回合:会话已有默认挂载时,本回合的显式集合只作用于这一回合。
  if (current !== undefined && current.kbIds.length > 0) return
  // 写回仲裁:版本已经变过说明期间有更新的 `session.knowledge.set`,不覆盖。
  if ((current?.version ?? 0) !== (admission.kbSetVersion ?? 0)) return
  // 删库竞态:与当前存活库求交,绝不把刚删掉的库写回挂载表。
  const host = getKnowledgeHost()
  if (host === undefined) return
  const live = host.getRegisteredKnowledgeBaseIds()
  const surviving = requested.filter((kbId) => live.has(kbId))
  if (surviving.length === 0) return
  const kbIds = Object.freeze([...surviving])
  // 先改内存:store 的写入口 resolve void、没有成功信号,当前进程必须立刻按新挂载工作。
  holder.set(sessionId, { kbIds, version: (current?.version ?? 0) + 1 })
  const writer = sessionKnowledgeWriter
  if (writer === undefined) return
  try {
    await writer(routeCtx.profileDir, sessionId, kbIds, routeCtx.logger)
  } catch (error) {
    routeCtx.logger(
      `session.send: 会话知识库挂载写回失败(${sessionId}):${error instanceof Error ? error.message : String(error)}`,
    )
  }
}

/** 本次发送定稿的知识库快照与入队时的默认挂载版本(M1-3)。 */
type SendKnowledge = {
  readonly kbIds: readonly string[]
  readonly explicitKbIds: boolean
  readonly kbSetVersion: number
}

/**
 * 解析本次 `session.send` 的知识库快照(规格 §9.1 发送契约)。
 *
 * - `kbIds === undefined`:读会话默认挂载,`explicitKbIds: false`;
 * - 数组:本次显式集合,`[]` 表示本回合清空且不回落默认挂载,`explicitKbIds: true`;
 *   元素必须是非空字符串,去重并保持首次出现顺序;
 * - 非数组或元素非法:抛普通 Error,由 `sessionRoute` 映射为 400。
 *
 * 版本在入队前读取,排队期间不采样库名称(名称在 `sendToAgent` 预写时才与存活库求交)。
 */
function resolveSendKnowledge(
  ctx: SessionRuntimeContext,
  sessionId: string,
  params: unknown,
): SendKnowledge {
  const mount = ctx.huaanworkSessionKnowledge?.get(sessionId)
  const kbSetVersion = mount?.version ?? 0
  const raw = params && typeof params === 'object'
    ? (params as Record<string, unknown>).kbIds
    : undefined
  if (raw === undefined) {
    return { kbIds: mount?.kbIds ?? [], explicitKbIds: false, kbSetVersion }
  }
  if (!Array.isArray(raw)) throw new Error('session.send: kbIds 必须是字符串数组')
  const deduped: string[] = []
  for (const kbId of raw) {
    if (typeof kbId !== 'string' || kbId.length === 0) {
      throw new Error('session.send: kbIds 必须是非空字符串数组')
    }
    if (!deduped.includes(kbId)) deduped.push(kbId)
  }
  return { kbIds: Object.freeze(deduped), explicitKbIds: true, kbSetVersion }
}

/**
 * I12-a 纵深防御:内部保留槽(知识整理 / 自动技能发现)不是用户会话,
 * send/resume/open/remove/cancel/exitPlanMode 六个 RPC 入口一律拒绝伪造的保留 id,
 * 防止经会话通道铸造全权活体 agent、中止后台归纳或删改内部槽日志。
 */
function assertNotReservedSlotSession(sessionId: string | undefined): void {
  if (sessionId === undefined) return
  if (isSkillDiscoverySessionId(sessionId) || isKbOrganizeSessionId(sessionId)) {
    throw new Error(`reserved-session-id: ${sessionId}`)
  }
}

/**
 * 用户发送:已登记根的会话沿用登记根,其余先载入项目/任务/header 推导可写根;
 * 按本次 `modelId` 过门禁与调度器准入,然后交给 `sendToAgent`。只占名额不等待回合:
 * 已开始返回 `started: true`,排队返回 `waiting: true`。
 */
export async function sessionSend(ctx: SessionRuntimeContext, routeCtx: RouteContext, params: unknown): Promise<unknown> {
  const text = objectString(params, 'text') ?? ''
  const skillName = objectString(params, 'skill')
  const atKind = objectAtKind(params)
  const atName = objectAtName(params) ?? (skillName === undefined ? parseAtInvoke(text)?.name : undefined)
  if (!text && !skillName && !atName) throw new Error('session.send requires params.text')
  const tabId = objectString(params, 'tabId')
  if (!tabId) throw new Error('session.send 缺少标签')

  const sessionId = objectString(params, 'sessionId') ?? sessionIdFor(routeCtx.workspaceRoot.current)
  assertNotReservedSlotSession(sessionId)
  // 专家团准入(设计 §11.2 / §17):空任务与「同父会话已有活跃/stopping 团队」在
  // `admitUserTurn` 之前拒绝,第二次团队调用绝不进入 turn-scheduler 静默排队。
  if (atKind === 'expert-team') {
    if (atName === undefined) throw new Error('expert-team-invalid-target')
    if (expertTeamTaskText(text) === '') throw new Error('expert-team-task-empty')
    if (ctx.huaanworkExpertTeamRuns?.hasActiveForSession(sessionId) === true) {
      throw new Error('expert-team-session-busy')
    }
  }
  // 已登记根的会话保持原根:任务改绑或项目登记变化都不把它挪到新根(设计 §5.1.1),
  // 否则写者锁与沙箱根会分开,下一次恢复也会因持久化 cwd 不在新根内被拒绝。
  const registeredRoot = ctx.huaanworkSessionRoots?.get(sessionId)
  let root: string
  if (typeof registeredRoot === 'string' && registeredRoot.length > 0) {
    root = registeredRoot
  } else {
    const projects = await listProjects(routeCtx.profileDir)
    const tasks = await listTasks(routeCtx.profileDir)
    const header = await findSessionHeader(join(routeCtx.dshHome, 'sessions'), sessionId)
    root = writableRootForSession({
      profileDir: routeCtx.profileDir,
      sessionId,
      projects,
      tasks,
      headerCwd: typeof header?.cwd === 'string' ? header.cwd : undefined,
      registeredKbIds: registeredKnowledgeBaseIds(),
    })
  }
  if (!existsSync(root) || !statSync(root).isDirectory()) {
    throw new Error('可写根目录不存在')
  }
  const settings = await readHuaanworkSettings(routeCtx.profileDir)
  const modelId = objectString(params, 'modelId') ?? settings.active_model_id
  const resolved = resolveSessionModel({
    sessionId,
    table: new Map([[sessionId, modelId]]),
    models: settings.models,
    active: { base_url: settings.base_url, model: settings.model, api_key: settings.api_key },
    allowNetwork: settings.allow_network,
  })
  if (!resolved.ok) throw new Error(resolved.reason)
  const scheduler = ctx.huaanworkTurnScheduler
  if (scheduler === undefined) throw new Error('回合调度器未初始化')

  const atClientMessageId = objectAtClientMessageId(params)
  // M1-3:本次发送唯一的 followupId 与不可变挂载快照都在这里定稿,排队的 QueueItem 与
  // 直接启动的 admission 原样携带;`sendToAgent` 不再二次解析或重读默认表。
  const followupClientMessageId = resolveFollowupClientMessageId(params)
  // 缺省发送的 id 由 Host 生成,出队回放时不能顶掉客户端 `at.clientMessageId` 的旧卡片锚。
  const clientMessageIdFromRequest = objectTopLevelClientMessageId(params) !== undefined
  const knowledge = resolveSendKnowledge(ctx, sessionId, params)
  // 团队准入的最终同步判定点(设计 §11.2 / §17):运行创建跨越 store 读取等多个 await,
  // 两个团队调用可能都通过了上面的活跃运行初检。这里在 `admitUserTurn` 紧邻处再查调度器
  // 的团队意图(等待队列 + 出队启动中 + 根写者),与准入同处一个同步块,第二个团队调用
  // 因此拒绝而不是静默排队;单个排在普通回合之后的团队项仍允许。
  if (atKind === 'expert-team' && scheduler.hasPendingTeamTurn(sessionId)) {
    throw new Error('expert-team-session-busy')
  }
  const admitted = scheduler.admitUserTurn({
    sessionId,
    tabId,
    text,
    modelId,
    root,
    clientMessageId: followupClientMessageId,
    clientMessageIdFromRequest,
    // 见 `resolveSendKnowledge`:缺席时读默认挂载,显式数组(含 `[]`)只作用于本回合。
    kbIds: knowledge.kbIds,
    explicitKbIds: knowledge.explicitKbIds,
    kbSetVersion: knowledge.kbSetVersion,
    ...(skillName === undefined ? {} : { skill: skillName }),
    ...(atName === undefined
      ? {}
      : {
          at: {
            name: atName,
            ...(atClientMessageId === undefined ? {} : { clientMessageId: atClientMessageId }),
            // typed 团队目标必须随排队项保留,出队后不得回退成普通 `@<slug>`。
            ...(atKind === undefined ? {} : { kind: atKind }),
          },
        }),
  })
  if (admitted.kind === 'error') throw new Error(admitted.reason)
  if (admitted.kind === 'queued') {
    // 只有抢占成功且调用前队列非空的新到项要求排空一次:腾出的名额先给更早的等待者。
    const startedIds = admitted.drain ? drainUserQueue(ctx, routeCtx) : []
    if (startedIds.includes(admitted.queueItemId)) {
      // 本次已出队:启动所有权已交给 startQueuedItem(它会发 queue-start),这里不得再调 sendToAgent。
      return {
        queued: true,
        waiting: false,
        started: false,
        sessionId,
        queueItemId: admitted.queueItemId,
      }
    }
    return {
      queued: true,
      waiting: true,
      started: false,
      sessionId,
      queueItemId: admitted.queueItemId,
    }
  }

  const releaseOnce = createReleaseOnce(ctx, routeCtx, sessionId)
  const directStart: DirectStart = { sessionId, cancelled: false }
  directStarts.add(directStart)
  let result: SendResult
  try {
    result = await sendToAgent(ctx, routeCtx, params, {
      root: admitted.root,
      modelId,
      release: releaseOnce,
      cancelled: () => directStart.cancelled,
      clientMessageId: followupClientMessageId,
      kbIds: knowledge.kbIds,
      explicitKbIds: knowledge.explicitKbIds,
      kbSetVersion: knowledge.kbSetVersion,
    })
  } finally {
    directStarts.delete(directStart)
  }
  if (result.started) {
    await rememberTaskModel(routeCtx, sessionId, modelId)
    await rememberSessionKnowledgeMount(ctx, routeCtx, sessionId, knowledge)
  }
  return { queued: true, waiting: false, started: result.started, sessionId }
}

export function sessionCancel(ctx: SessionRuntimeContext, routeCtx: RouteContext, params: unknown): unknown {
  assertNotReservedSlotSession(objectString(params, 'sessionId'))
  const queueItemId = objectString(params, 'queueItemId')
  if (queueItemId !== undefined) {
    // 只移除等待项:活动写者仍在执行,不能顺手取消它的 agent 或释放名额。
    ctx.huaanworkTurnScheduler?.cancelQueuedItem(queueItemId)
    return { accepted: true }
  }
  return cancelAgent(ctx, routeCtx, params)
}

export async function sessionList(routeCtx: RouteContext, root: string | undefined): Promise<SessionSummary[]> {
  const sessions = await listSessions(join(routeCtx.dshHome, 'sessions'))
  // 整理槽与发现槽都不是用户会话:侧栏列表永不展示(与子代理日志同一层级过滤)。
  const topLevel = sessions.filter(
    (session) =>
      session.origin !== 'subagent'
      && !session.parentSession
      && !isKbOrganizeSessionId(session.id)
      && !isSkillDiscoverySessionId(session.id),
  )
  return root ? topLevel.filter((session) => sessionWithinRoot(session, root)) : topLevel
}

export async function sessionOpen(routeCtx: RouteContext, params: unknown): Promise<unknown> {
  assertNotReservedSlotSession(objectString(params, 'sessionId'))
  return openSession(join(routeCtx.dshHome, 'sessions'), params)
}

export async function sessionRemove(
  ctx: SessionRuntimeContext | undefined,
  routeCtx: RouteContext,
  params: unknown,
): Promise<{ removed: true; artifactCleanup?: ArtifactCleanupReport }> {
  assertNotReservedSlotSession(objectString(params, 'sessionId'))
  return removeSession(ctx, join(routeCtx.dshHome, 'sessions'), params, {
    profileDir: routeCtx.profileDir,
    logger: routeCtx.logger,
  })
}

export function sessionNew(routeCtx: RouteContext, params: unknown): { sessionId: string; cwd: string } {
  // 请求带现存绝对目录时为新会话用它;否则仍用前台根。两种情况都不移动工作区。
  const requested = objectString(params, 'cwd')
  const cwd = requested !== undefined && isAbsolute(requested) && existsSync(requested) && statSync(requested).isDirectory()
    ? resolve(requested)
    : resolve(routeCtx.workspaceRoot.current)
  const fresh = objectBool(params, 'fresh')
  const sessionId = fresh ? freshSessionIdFor(cwd) : sessionIdFor(cwd)
  // 独立中立会话拿自己的兄弟根(spec §3.1):共享 workspace 仍归稳定会话;
  // 前缀仍由共享中立根派生,所以 refresh/writable-root 的既有推导不必改口径。
  const neutralRoot = resolve(neutralWorkspaceRootPath(routeCtx.profileDir))
  if (fresh && cwd === neutralRoot) {
    const sessionCwd = resolve(neutralSessionRoot(routeCtx.profileDir, sessionId))
    return { sessionId, cwd: sessionCwd }
  }
  return { sessionId, cwd }
}

export async function sessionResume(
  ctx: SessionRuntimeContext,
  routeCtx: RouteContext,
  params: unknown,
): Promise<{ sessionId: string; resumed: true }> {
  const sessionId = objectString(params, 'sessionId')
  if (!sessionId) throw new Error('session.resume requires params.sessionId')
  assertNotReservedSlotSession(sessionId)
  const persisted = await findSessionHeader(join(routeCtx.dshHome, 'sessions'), sessionId)
  if (!persisted) throw new Error(`session ${sessionId} was not found`)
  await ensureChannelAgent(ctx, routeCtx, sessionId)
  return { sessionId, resumed: true }
}

/**
 * 「退出计划模式」:先确认会话 agent 与 `planMode` 都在。缺一则不结算评审,
 * 返回 `{ exited: false }`,计划模式保持原样。两者都在时,先把未回答的 plan-review
 * 以取消结算,让等待中的 `exit_plan_mode` 结束回合,再 `planMode.set(agent, false)`。
 * 顺序不能反:先退出会让那次评审一直停住。
 * 没有可结算的评审而回合还在跑时停止这一回合,不让模型离开计划模式后接着写。
 */
export function sessionExitPlanMode(
  ctx: SessionRuntimeContext,
  routeCtx: RouteContext,
  params: unknown,
): { exited: boolean } {
  const sessionId = objectString(params, 'sessionId') ?? sessionIdFor(routeCtx.workspaceRoot.current)
  assertNotReservedSlotSession(sessionId)
  // 目标会话没有 live agent 时不能借通道默认 agent 退出计划模式——那可能是兄弟会话。
  const agent = findAgentBySession(ctx, sessionId)
  const planMode = ctx.get?.('planMode') as { set?: (agent: unknown, active: boolean) => unknown } | undefined
  if (!agent || typeof planMode?.set !== 'function') return { exited: false }
  const settled = settlePlanReview(ctx.huaanworkPlanReviews, sessionId)
  planMode.set(agent, false)
  if (!settled && agent.status === 'running') agent.cancel?.({ kind: 'user' })
  return { exited: true }
}

/** `request_input` 的对话卡片：提交的文字作为工具结果回到同一回合；`cancel: true` 结束这次调用并停止回合。 */
export function sessionAnswerInput(params: unknown): { handled: boolean } {
  const sessionId = objectString(params, 'sessionId')
  if (!sessionId) return { handled: false }
  if (objectBool(params, 'cancel')) return { handled: cancelRouteInput(sessionId) }
  const answer = objectString(params, 'answer')?.trim()
  if (!answer) return { handled: false }
  return { handled: answerRouteInput(sessionId, answer) }
}

export async function sessionAnswerApproval(
  ctx: SessionRuntimeContext,
  routeCtx: RouteContext,
  params: unknown,
  result: ApprovalResult,
): Promise<{ handled: boolean }> {
  return answerApproval(ctx, routeCtx, params, result)
}
