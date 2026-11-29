import { randomUUID } from 'node:crypto'

import { brandString } from '@deepseek-ai/dsh-brand'
import type { ContentBlock } from '@deepseek-ai/dsh-llm'
import type { SessionId } from '@deepseek-ai/dsh-session'

import {
  AGENT_PACKAGE_CHILD_TOOLS,
  agentPackageChildAttachmentNames,
  attachAgentTools,
  detachAgentTools,
  type AttachmentMaps,
} from '../../huaanwork-guardrails/agent-attachments.ts'
import { mountSessionMcp } from '../../huaanwork-guardrails/agent-mcp.ts'
import { refreshAgentRestrict } from '../../huaanwork-guardrails/present-as.ts'
import { sessionWorkspaceRoot } from '../../huaanwork-guardrails/sandbox-cwd.ts'
import type { AgentListItem } from '../../client-huaanwork/rpc-types.ts'
import type { AgentsHost } from '../agents-host.ts'
import { acceptanceCleanupTimeoutMs, acceptanceDisposeFailure, acceptancePackageDelayMs, acceptancePackageDelayPoint } from '../acceptance-hooks.ts'
import {
  EXPERT_TEAM_MCP_SERVER_NAME_MAX_LENGTH,
  EXPERT_TEAM_MEMBER_CANCELLED,
  teamMcpServerName,
  teamMcpServerNameConflict,
  type TeamMemberDispatchInput,
  type TeamMemberDispatchResult,
} from '../expert-team/dispatch.ts'
import { renderMemberOutput } from '../expert-team/text-protocol.ts'
import type { ChildTurnKnowledge, FrozenTurnKnowledge } from '../knowledge/freeze.ts'
import { KB_QUERY_TOOLS } from '../knowledge/tool-names.ts'
import {
  resolveSubagents,
  type SubagentActivationHandle,
  type SubagentsService,
} from '../subagents-service.ts'
import type { SubagentRunRegistry } from '../subagent-runs.ts'
import type { TurnAnchorStore } from '../turn-anchors.ts'
import { AGENT_PACKAGE_VERIFY_FAILURE, recoverCatalogPackageInstalls } from './catalog-install.ts'
import { agentPackageRevokedMessage, type AgentCatalogSecurity } from './catalog-security.ts'
import {
  beginAgentPackageUpdate,
  cancelAgentPackage,
  commitAgentPackage,
  loadAgentPackageDraft,
  loadAgentPackageDraftStrict,
  proposeAgentPackage,
  type AgentPackageCancelOptions,
  type CommitResult,
  type ProposeResult,
} from './drafts.ts'
import type { AgentPackageLifecycleLock } from './lifecycle.ts'
import { parseAgentPackageManifest } from './manifest.ts'
import {
  composeAgentPackagePersona,
  composeAgentPackageToolAllowList,
  createAgentPackageRuntimeRegistry,
  startAgentPackageProcesses,
  stopAgentPackageProcesses,
  type AgentPackageRuntimeRegistry,
  type AgentPackageSandbox,
  type StartAgentPackageProcessesOptions,
} from './runtime.ts'
import {
  agentPackageDir,
  listLocalAgentPackages,
  readAgentPackage,
  readAgentPackageFile,
  setAgentPackageEnabled,
} from './store.ts'
import type {
  AgentPackageDetail,
  AgentPackageListItem,
  AgentPackageManifest,
  AgentPackageProposalInput,
  AgentPackageSubagentRequest,
  AgentPackageTeamRequests,
  AgentPackageTurnRuntime,
} from './types.ts'

/**
 * `@slug` dispatch 需要的运行时上下文(由 `sessions.ts` 传入真实 cordis Context)。
 *
 * 只声明本模块实际读取的成员:子代理启动、`sandbox` 服务查找、工作区根,以及
 * `skills.ts` 在 `subagents.startActivation` 包装里消费的请求容器与附件表。
 */
export type AgentPackageDispatchContext = {
  /** 全局服务查找:`sandbox`,以及 `subagents` 在直接属性缺席时的回落路径。 */
  get?(name: string): unknown
  huaanworkWorkspaceRoot?: { current: string }
  huaanworkAttachments?: AttachmentMaps
  huaanworkAgentPackageRequest?: { current: AgentPackageSubagentRequest | null }
  /**
   * 团队成员请求表(holders 初始化):团队并行成员按 `reservedChildId` 隔离请求,
   * 普通 `@slug` 仍用上面的单槽。缺席即装配回归,团队派发响亮拒绝。
   */
  huaanworkAgentPackageTeamRequests?: AgentPackageTeamRequests
  /** 包回合绑定的子会话 id;清理时逐一移除,供 policy 标记 `mcp__*` 的运行链路。 */
  huaanworkPackageChildSessions?: Set<string>
  /** 包回合血缘允许表(C2);恒由 installHuaanworkHolders 初始化,缺席即调用方装配回归。 */
  huaanworkPackageChildAllow: Map<string, readonly string[]>
  subagents?: SubagentsService
  /**
   * 统一子代理 run 登记表(Task 5)。`index.ts` 注入与 routes/legacy `@agent`
   * 共用的实例;缺席时 `dispatch()` 响亮拒绝,不产生不可见、不可取消的回合。
   */
  huaanworkSubagentRuns?: SubagentRunRegistry
  /**
   * M1-3 知识库 holder(holders.ts 注入,均可缺席)。`dispatch()` / `dispatchTeamMember()`
   * 据此写入子会话专属冻结上下文;缺席时按无知识库处理(不挂 `kb_*`、不写伪快照)。
   */
  huaanworkFrozenTurnKb?: Map<string, FrozenTurnKnowledge>
  huaanworkChildTurnKnowledge?: Map<string, ChildTurnKnowledge>
  /** 本次派发的回合锚点:团队派工回落 `clientMessageId` 时读父会话当前锚点。 */
  huaanworkTurnAnchors?: TurnAnchorStore
}

export type AgentPackageDispatchInput = {
  ctx: AgentPackageDispatchContext
  /** 用户会话;运行时先绑定它,供工具在缺少子会话 id 时回落。 */
  sessionId: string
  pkg: AgentPackageDetail
  remainder: string
  /** 发起本次 @ 的用户消息 id;只随 run 投影原样返回,不参与身份或权限判断。 */
  clientMessageId?: string
  /**
   * 本次派发独立的回合 id(M1-3)。`sessions.ts` 恒传确定值,`ChildTurnKnowledge`
   * 与引用归属只认它,不复用可缺省的 `clientMessageId`。
   */
  followupId?: string
  /**
   * 本次 @ 定稿的冻结知识库快照(M1-3)。空集也传对象:按预留 id 写空条目,
   * 但绝不挂 `kb_*`、绝不并入 allow(防止回落到父会话尚未更新的旧冻结对象)。
   */
  turnKnowledge?: FrozenTurnKnowledge
  /** 解析当前会话 agent 作为子代理 parent;失败时不启动子代理。 */
  resolveParent?: () => Promise<unknown>
}

/** 一次 `@slug` 回合的可见结果;`afterIdle` 是唯一的资源释放点。 */
export type AgentPackageDispatchResult = {
  text: string
  afterIdle: () => Promise<void>
}

/** 取消来源:用户停止、撤销、更新、移除或应用退出。 */
export type AgentPackageTurnCancelReason = 'cancel' | 'revoke' | 'update' | 'remove' | 'dispose'

/**
 * 一条在途包回合。
 *
 * `runtime`/`activation` 在 dispatch 里异步产生,产生后写回**同一个** record;
 * `cancel` 由 dispatch 闭包实现(abort signal + 立即 dispose activation + 停 runtime
 * + 等待 cleanup),catalog-security 与 sessions 只能经 registry 间接调用它,
 * 不得反向访问 dispatch 闭包。
 */
export type AgentPackageActiveTurnRecord = {
  sessionId: string
  slug: string
  version: string
  controller: AbortController
  runtime?: AgentPackageTurnRuntime
  activation?: SubagentActivationHandle
  cancel(reason: AgentPackageTurnCancelReason): Promise<void>
  /**
   * 释放本回合在 dispatch 里同步占下的「每会话一个包回合」名额
   * (`pendingTurns`)。取消**请求**到达时就调用(先于等待 dispose/停进程),
   * 否则同一会话的下一条消息要等最长 600s 的 activation dispose 才能开始。
   * 实现内部按 sessionId + slug 身份校验,晚到的释放不会抹掉更新的回合。
   */
  releaseReservation?: () => void
}

/**
 * 在途回合登记表(index 只建一个,注入 host、catalog-security 与 sessions)。
 *
 * `register` 返回的 unregister 幂等,且只在表里仍是该 record 时删除它——晚到的
 * 清理不能抹掉同 session 的新回合。所有 cancel 方法等待**全部**匹配 record 的
 * `cancel`;单个回合清理失败不阻止其余回合,全部尝试后抛出聚合错误
 * (`停止智能体回合失败（N 个）`)——update/remove 依赖这条 rejection 在 rename
 * 之前中止。
 */
export type AgentPackageActiveTurnRegistry = {
  register(record: AgentPackageActiveTurnRecord): () => void
  cancelBySessionId(sessionId: string, reason: AgentPackageTurnCancelReason): Promise<void>
  cancelBySlug(slug: string, reason: AgentPackageTurnCancelReason): Promise<void>
  cancelAll(reason: AgentPackageTurnCancelReason): Promise<void>
}

/**
 * @returns 一个共享在途回合登记表;index 必须把同一实例交给 host、
 *   catalog-security 与 sessions,否则撤销/取消找不到正在跑的回合
 */
export function createAgentPackageActiveTurnRegistry(): AgentPackageActiveTurnRegistry {
  const records = new Set<AgentPackageActiveTurnRecord>()
  const cancelMatching = async (
    predicate: (record: AgentPackageActiveTurnRecord) => boolean,
    reason: AgentPackageTurnCancelReason,
  ): Promise<void> => {
    // 取调用瞬间的快照:取消期间新登记的回合由 dispatch 的撤销 generation
    // /运行前复验负责,不在这里补刀。
    const matching = [...records].filter(predicate)
    // 先同步释放名额:取消的收尾(`cancel` → dispose → 停 runtime)可能很慢,
    // 下一回合不应因此被拒。身份校验在 releaseReservation 内部完成。
    for (const record of matching) record.releaseReservation?.()
    const failures: Error[] = []
    await Promise.all(
      matching.map(async (record) => {
        try {
          await record.cancel(reason)
        } catch (error) {
          // 单个回合的释放失败不影响其余同 slug/session 的回合;全部尝试后再聚合。
          failures.push(toError(error))
        }
      }),
    )
    if (failures.length > 0) {
      // 用户可见只报条数:原因可能带路径/token,不能进 UI。原因内部记一条日志,
      // 让「停止未确认」仍可诊断(update/remove 的调用方只看得到计数口径)。
      console.error(
        `停止智能体回合失败（${failures.length} 个）：${failures.map((failure) => failure.message).join('；')}`,
      )
      throw new Error(`停止智能体回合失败（${failures.length} 个）`)
    }
  }
  return {
    register(record) {
      records.add(record)
      let registered = true
      return () => {
        if (!registered) return
        registered = false
        records.delete(record)
      }
    },
    cancelBySessionId(sessionId, reason) {
      return cancelMatching((record) => record.sessionId === sessionId, reason)
    },
    cancelBySlug(slug, reason) {
      return cancelMatching((record) => record.slug === slug, reason)
    },
    cancelAll(reason) {
      return cancelMatching(() => true, reason)
    },
  }
}

/**
 * `agent.packageList` 载荷:本地包与 legacy 目录 agent 各自成列。
 *
 * `catalogAgents` 只按 `kind === 'agent'` 过滤,停用/损坏的目录条目仍列出
 * (行自报 `enabled`/`broken`);`catalogError` 原样透传目录读取结果。
 */
export type AgentPackageListResult = {
  packages: AgentPackageListItem[]
  catalogAgents: AgentListItem[]
  catalogError?: string
}

/**
 * 智能体创建/管理与运行共用的宿主门面(计划 Task 3 基线;Task 6 追加运行方法,
 * Task 7 在同一导出类型上追加 legacy 方法)。
 *
 * 宿主自己持有每个会话的 `lastUserText`、「同一轮已提出草稿」与「本轮命中创建入口」标记:
 * `noteUserText` 在每一轮用户原句到达时调用(写入新原句并清除两个标记),`noteCreationTurn`
 * 只在创建/继续创建分支调用;`propose` 成功后置位,`commit` 读取后拒绝同轮提交,并要求
 * 本轮命中创建流程。写路径成功后的 `agent/changed` 事件由上层路由发出,本宿主不持有 hub。
 */
export type AgentPackageHost = {
  propose(sessionId: string, input: AgentPackageProposalInput): Promise<ProposeResult>
  commit(
    sessionId: string,
    draftId: string,
    rawUserText: string,
    opts?: { proposedThisTurn?: boolean },
  ): Promise<CommitResult>
  cancel(sessionId: string, options?: AgentPackageCancelOptions): Promise<boolean>
  hasDraft(sessionId: string): boolean
  /**
   * 互斥提示用的草稿摘要:@标识优先、显示名回落。缺失返回 `undefined`;
   * 损坏草稿抛 `CorruptAgentPackageDraftError`(路由据此 fail-closed 终止创建)。
   */
  describeDraft(sessionId: string): string | undefined
  beginUpdate(sessionId: string, slug: string): Promise<void>
  lastUserText(sessionId: string): string | undefined
  /** 每轮用户发送都调用:记录原句并清除上一轮的创建流程标记。 */
  noteUserText(sessionId: string, text: string): void
  /** 只在创建/继续创建分支调用:标记本轮可以接受 `agent_commit`。 */
  noteCreationTurn(sessionId: string, text: string): void
  listLocal(): AgentPackageListItem[]
  detail(slug: string): AgentPackageDetail | undefined
  /** 损坏包只允许关闭;启用、更新与运行仍拒绝。 */
  setEnabled(slug: string, enabled: boolean): void
  /**
   * 本地包与 legacy 目录 agent 的合并列表(`agent.packageList`)。
   * 未注入 legacy 提供方时抛错:装配缺失不能表现为「目录里没有智能体」。
   */
  listWithLegacy(): Promise<AgentPackageListResult>
  /** 已启用且未损坏的本地包与 legacy 条目(agent 与 tool),映射为 `AgentListItem`。 */
  invocableWithLegacy(): Promise<{ items: AgentListItem[] }>
  /** 本地包详情(含未启用与已损坏),用于 `@slug` 分流。 */
  findInvocable(slug: string): Promise<AgentPackageDetail | undefined>
  /** 启动一次包回合;调用方持有返回的 `afterIdle` 并在回合结束后调用。 */
  dispatch(input: AgentPackageDispatchInput): Promise<AgentPackageDispatchResult>
  /**
   * 启动一次团队成员回合(专家团 `expert_team_dispatch` 适配层)。
   *
   * 与 `dispatch` 并列而不改变其签名:成员使用 `delivery: 'caller'` 返回文本结果,
   * runtime/MCP 直接绑定在预留子会话上,不占用父会话的 `pendingTurns` 与 registry
   * 绑定;结果结算后立即清理本成员资源。
   */
  dispatchTeamMember(input: TeamMemberDispatchInput): Promise<TeamMemberDispatchResult>
}

export type CreateAgentPackageHostOptions = {
  profileDir: string
  /** 每次调用都读当前值:本地入口与已有智能体的占用名会随会话变化。 */
  takenSlugs: () => readonly string[]
  /**
   * legacy 智能体目录(公用机目录 + 本地端点)。回调形式让 `index.ts` 注入
   * 已建好的目录实例,`host.ts` 不必导入 `sessions.ts`。
   */
  legacy?: () => AgentsHost
  /** 会话 → 回合运行时登记表(与 `agent_skill_run` / `agent_http` 共用);缺省时自建。 */
  registry?: AgentPackageRuntimeRegistry
  /** 在途回合登记表;index 注入与 catalog-security/sessions 共用的实例。缺省时自建。 */
  activeTurns?: AgentPackageActiveTurnRegistry
  /**
   * per-slug 生命周期门禁(Task 8):与目录绑定的 install/update/remove 共用。
   * 注入后,交易期间的 `@slug` dispatch 以「正在更新或移除」同步拒绝。
   */
  lifecycle?: AgentPackageLifecycleLock
  /**
   * 等待 activation dispose / runtime 停止的上限;默认
   * {@link ACTIVATION_CLEANUP_TIMEOUT_MS}。超时记一条清理失败。
   */
  cleanupTimeoutMs?: number
  /**
   * 运行前复验与撤销状态(Task 10)。缺省时 catalog 包 fail closed
   * (`包校验失败`),本地包保持 M1 路径。
   */
  security?: AgentCatalogSecurity
  /** 测试缝:替换真实进程启动。 */
  createRuntime?: (options: StartAgentPackageProcessesOptions) => Promise<AgentPackageTurnRuntime>
  /** 测试缝:替换真实进程停止。 */
  stopRuntime?: (runtime: AgentPackageTurnRuntime) => Promise<void>
  /** 兼容旧调用方的回落来源;`noteUserText` 写入的原句优先。 */
  lastUserText?: (sessionId: string) => string | undefined
}

/** 每会话原句只保留最近一条;上限防止长驻宿主按会话无限增长。 */
const MAX_TRACKED_SESSIONS = 256

/**
 * 回合结束后等待子会话结果/释放的上限(10 分钟)。
 *
 * 父会话的 `whenIdle` 可能先于长子会话到达:HTTP/MCP 回合本来就会跑过父回合的
 * 空闲点,短上限会在子代理仍在工作时截断答案。这个上限只兜住「子进程卡住」
 * 的异常路径,避免父会话的 idle 清理被无限期挂起;超时后记一条错误并释放
 * activation(`dispose()` 负责发布后的取消),随后照常停止子进程。
 *
 * legacy `@agent` 的 `afterIdle` 复用同一上限与 `settleWithin`。
 */
export const ACTIVATION_CLEANUP_TIMEOUT_MS = 600_000

/**
 * 组装 `AgentPackageHost`。
 *
 * @param options profile 目录、`takenSlugs` 提供方,以及可选的原句回落读取
 * @returns 宿主门面
 */
export function createAgentPackageHost(options: CreateAgentPackageHostOptions): AgentPackageHost {
  const { profileDir, takenSlugs } = options
  const registry = options.registry ?? createAgentPackageRuntimeRegistry()
  const activeTurns = options.activeTurns ?? createAgentPackageActiveTurnRegistry()
  /**
   * 活动团队 MCP `serverName` 集合:派发前登记、清理时释放。
   *
   * 团队成员的 MCP 挂载按预留子会话隔离,同名并发会让上游注册一个、回滚另一个;
   * 这里先 fail-closed,冲突报 `expert-team-mcp-server-name-conflict`。
   */
  const activeTeamMcpServerNames = new Set<string>()
  const security = options.security
  const createRuntime = options.createRuntime ?? startAgentPackageProcesses
  const stopRuntime = options.stopRuntime ?? stopAgentPackageProcesses
  /** 所有 dispose/停进程等待的上限;测试可缩短(默认 10 分钟,验收缝可覆盖)。 */
  const cleanupTimeoutMs = options.cleanupTimeoutMs ?? acceptanceCleanupTimeoutMs(ACTIVATION_CLEANUP_TIMEOUT_MS)

  /** 验收钩子:在指定包 await 点延迟,用于命中 createRuntime/startActivation 在途取消。 */
  async function acceptancePackageDelay(point: 'createRuntime' | 'startActivation'): Promise<void> {
    if (acceptancePackageDelayPoint() !== point) return
    const ms = acceptancePackageDelayMs()
    if (ms <= 0) return
    await new Promise<void>((resolve) => setTimeout(resolve, ms))
  }

  const lastText = new Map<string, string>()
  const proposedThisTurn = new Set<string>()
  /**
   * 本轮是否命中创建/继续创建入口。
   *
   * 只在创建分支置位,`noteUserText` 每轮清除:技能/@ 轮即便原文是同意句,
   * 也不能用旧草稿的 draftId 提交。
   */
  const creationTurns = new Set<string>()
  /** 与 lastText 同一上限:长驻宿主不能按会话无限累积创建回合标记。 */
  const markCreationTurn = (sessionId: string): void => {
    creationTurns.delete(sessionId)
    creationTurns.add(sessionId)
    if (creationTurns.size > MAX_TRACKED_SESSIONS) {
      const oldest = creationTurns.values().next().value
      if (oldest !== undefined) creationTurns.delete(oldest)
    }
  }
  /** One live package turn per user session; the value is the slug that holds it. */
  const pendingTurns = new Map<string, string>()

  /**
   * 撤销派生:state 里的持久化撤销优先,其次内存撤销表。
   *
   * 撤销卡片的 `broken.reason` 与 dispatch 的拒绝文案同源,界面不需要自己拼。
   */
  const withRevoked = <T extends AgentPackageListItem>(item: T): T => {
    if (item.source !== 'catalog') return item
    // 有 security 时以它的版本匹配为准:state 里可能残留旧版本的 `revoked`
    // (更新到新版本后 Task 9 保留了该字段),不能据此把新版本误标成已撤销。
    const revoked = security === undefined ? item.revoked : security.revocationFor(item.slug)
    if (revoked === undefined) {
      // 旧版本撤销的残留字段不能带到卡片上,否则界面会显示「已撤销」但拒绝移除。
      return item.revoked === undefined ? item : { ...item, revoked: undefined }
    }
    return { ...item, revoked, broken: { reason: agentPackageRevokedMessage(revoked) } }
  }

  /**
   * 列表/`@` 分流共用的异步装饰:撤销与每次从磁盘复验。
   *
   * catalog 包在 verify 失败时保留详情(界面要能展示移除入口),只标 broken;
   * 未注入 security 时 fail closed,绝不把未复验的目录包放进可运行列表。
   */
  const decorateCatalogItem = async <T extends AgentPackageListItem>(item: T): Promise<T> => {
    if (item.source !== 'catalog') return item
    const decorated = withRevoked(item)
    if (decorated.broken !== undefined) return decorated
    if (security === undefined) {
      return { ...item, broken: { reason: AGENT_PACKAGE_VERIFY_FAILURE } }
    }
    const verification = await security.verifyInstalled(item.slug)
    // 保留 withRevoked 清掉的旧版本撤销残留;验证失败时在原条目上补 broken。
    return verification.ok ? decorated : { ...decorated, broken: { reason: verification.reason } }
  }

  return {
    async propose(sessionId, input) {
      // C17: 草稿校验会触发 store 的通用 `.old-*` 清理,catalog 恢复必须先跑。
      recoverCatalogPackageInstalls(profileDir)
      const result = await proposeAgentPackage(profileDir, sessionId, input, takenSlugs())
      if (result.ok) proposedThisTurn.add(sessionId)
      return result
    },

    async commit(sessionId, draftId, rawUserText, opts) {
      // C17: 提交路径会列出/覆盖包目录,必须在通用清理之前恢复广场交易。
      recoverCatalogPackageInstalls(profileDir)
      // 测试钩子:路由不得把 proposedThisTurn 从线上透传,否则同一轮门禁可被 false 关闭。
      const result = await commitAgentPackage(profileDir, sessionId, draftId, rawUserText, takenSlugs(), {
        proposedThisTurn: opts?.proposedThisTurn ?? proposedThisTurn.has(sessionId),
        creationTurn: creationTurns.has(sessionId),
      })
      if (result.ok) proposedThisTurn.delete(sessionId)
      return result
    },

    async cancel(sessionId, cancelOptions) {
      recoverCatalogPackageInstalls(profileDir)
      proposedThisTurn.delete(sessionId)
      return cancelAgentPackage(profileDir, sessionId, cancelOptions)
    },

    hasDraft(sessionId) {
      // 每轮消息都会走这里;广场安装的崩溃恢复同样必须先于 store 的通用清理。
      recoverCatalogPackageInstalls(profileDir)
      return loadAgentPackageDraft(profileDir, sessionId) !== undefined
    },

    describeDraft(sessionId) {
      // 严格读取:损坏必须抛具名错误,不能与「没有草稿」混为一谈。
      const draft = loadAgentPackageDraftStrict(profileDir, sessionId)
      if (draft === undefined) return undefined
      return draft.slug.length > 0 ? draft.slug : draft.displayName
    },

    async beginUpdate(sessionId, slug) {
      // C17: 读取更新基底会走 store 的通用恢复。
      recoverCatalogPackageInstalls(profileDir)
      await beginAgentPackageUpdate(profileDir, sessionId, slug)
      proposedThisTurn.delete(sessionId)
    },

    lastUserText(sessionId) {
      const noted = lastText.get(sessionId)
      if (noted !== undefined) return noted
      return options.lastUserText?.(sessionId)
    },

    noteUserText(sessionId, text) {
      rememberLastText(lastText, sessionId, text)
      proposedThisTurn.delete(sessionId)
      creationTurns.delete(sessionId)
    },

    noteCreationTurn(sessionId, text) {
      rememberLastText(lastText, sessionId, text)
      proposedThisTurn.delete(sessionId)
      markCreationTurn(sessionId)
    },

    listLocal() {
      // C17: 广场安装的崩溃恢复必须先于 store 的通用 `.old-*` 清理。
      recoverCatalogPackageInstalls(profileDir)
      // 同步列表只派生撤销(不读 keyring);运行前复验在 dispatch 每次执行。
      return listLocalAgentPackages(profileDir).map((item) => withRevoked(item))
    },

    detail(slug) {
      recoverCatalogPackageInstalls(profileDir)
      const detail = readAgentPackage(profileDir, slug)
      return detail === undefined ? undefined : withRevoked(detail)
    },

    setEnabled(slug, enabled) {
      recoverCatalogPackageInstalls(profileDir)
      const stored = readAgentPackage(profileDir, slug)
      if (stored === undefined) throw new Error(`智能体 @${slug} 不存在`)
      // 已撤销的目录包只允许关闭,不允许再启用(移除/重装才是出路)。
      const detail = withRevoked(stored)
      if (enabled && detail.broken !== undefined) throw new Error(`智能体 @${slug} 已损坏:${detail.broken.reason}`)
      // 启用前同步复验签名目录:损坏的包不能靠「打开开关」绕过运行门。
      if (enabled && stored.source === 'catalog') {
        if (security === undefined) throw new Error(AGENT_PACKAGE_VERIFY_FAILURE)
        const verdict = security.verifyInstalledSync(slug)
        if (!verdict.ok) throw new Error(`智能体 @${slug} 已损坏:${verdict.reason}`)
      }
      setAgentPackageEnabled(profileDir, slug, enabled)
    },

    async listWithLegacy() {
      recoverCatalogPackageInstalls(profileDir)
      const legacyList = requireLegacyHost(options).list()
      const packages = await Promise.all(listLocalAgentPackages(profileDir).map((item) => decorateCatalogItem(item)))
      return {
        packages,
        catalogAgents: legacyList.items.filter((item) => item.kind === 'agent'),
        ...(legacyList.catalogError === undefined ? {} : { catalogError: legacyList.catalogError }),
      }
    },

    async invocableWithLegacy() {
      recoverCatalogPackageInstalls(profileDir)
      // @ 补全与运行门同源:每个 catalog 包都异步复验,签名损坏/已撤销的包
      // 不进入补全(仍保留在同步 listLocal/detail 里供界面展示与移除)。
      const packages = await Promise.all(
        listLocalAgentPackages(profileDir).map((item) => decorateCatalogItem(item)),
      )
      const localItems = packages
        .filter((pkg) => pkg.enabled && pkg.broken === undefined)
        .map(toInvocableListItem)
      // 目录条目保留原 kind/source:tool 与 agent 都可能被 `@` 点名调用。
      const legacyItems = requireLegacyHost(options)
        .list()
        .items.filter((item) => item.enabled && item.broken === undefined)
      return { items: [...localItems, ...legacyItems] }
    },

    async findInvocable(slug) {
      // 已停用/已损坏也要返回详情:分流先认出「这是本地包」,再由 dispatch 给出
      // 规范错误,而不是落回 agentsHost 的「不存在」分支。
      recoverCatalogPackageInstalls(profileDir)
      const detail = readAgentPackage(profileDir, slug)
      if (detail === undefined) return undefined
      // 目录包每次进 @ 分流都从磁盘复验;失败保留详情并按 broken 拒绝运行。
      return decorateCatalogItem(detail)
    },

    async dispatch(input) {
      const { ctx, sessionId, pkg } = input
      // 运行记录必须早于任何校验与 await:客户端要能在启动中看到并定向取消这次 @,
      // 失败或未启用的回合也要留下终结事实,而不是一张永远 starting 的卡。
      const subagentRuns = ctx.huaanworkSubagentRuns
      if (subagentRuns === undefined) throw new Error('subagent run registry is not initialized')
      // 血缘允许表缺席即装配回归:静默跳过会让 C1 允许 subagent 而 C4/C5 不生效,
      // 必须在建 run 之前响亮拒绝,与 run 登记表缺席拒绝同形。
      if (ctx.huaanworkPackageChildAllow === undefined) {
        throw new Error('智能体包 dispatch 缺少 huaanworkPackageChildAllow holder（装配回归）')
      }
      const runId = subagentRuns.begin({
        parentSessionId: sessionId,
        kind: 'package',
        label: `@${pkg.slug}`,
        packageVersion: pkg.version,
        ...(input.clientMessageId === undefined ? {} : { clientMessageId: input.clientMessageId }),
      })
      /** 本回合清理失败(带稳定 code);只有空集合才允许确认清理成功。 */
      const cleanupFailures: AgentPackageCleanupFailure[] = []
      let activation: SubagentActivationHandle | undefined
      /**
       * dispose 已有结论(成功 / 拒绝 / 超时)才为 true。
       *
       * 晚到的 activation 可能在清理快照之后才归入本回合:那一轮清理确认没有覆盖它,
       * 在它的 dispose 落定前不允许任何确认把 run 推向 `stopped`。
       */
      let activationDisposeSettled = false
      /**
       * owner 清理确认的唯一判据:零失败 + 晚到 activation 的 dispose 已有结论。
       *
       * `cleanup()` 与 dispatch 外层 catch 共用它:后者若只看失败集合,就会替尚未
       * dispose 的 activation 作保,让 result 观察者提前发布 `stopped`。两个变量都在
       * `try` 之外声明,否则外层 catch 看不到判据。
       */
      const cleanupOk = (): boolean =>
        cleanupFailures.length === 0 && (activation === undefined || activationDisposeSettled)
      try {
        recoverCatalogPackageInstalls(profileDir)
        // 安装/更新/移除交易占住 slug 时不得启动新回合:它在同步阶段就先拒绝,
        // 早于 pendingTurns 预留与任何 activation。交易可能正把正式目录改名,
        // 此处返回「正在更新/移除」比让回合在半提交的目录上启动更诚实。
        if (options.lifecycle?.isBusy(pkg.slug)) {
          throw new Error(`智能体「${pkg.slug}」正在更新或移除，请稍后重试`)
        }
        // 目录包的撤销状态先看一眼:详情可能在撤销前取得(stale pkg),这里也要
        // 得到撤销文案,而不是「未启用或不存在」。
        if (pkg.source === 'catalog') {
          const revoked = security === undefined ? pkg.revoked : security.revocationFor(pkg.slug)
          if (revoked !== undefined) throw new Error(agentPackageRevokedMessage(revoked))
          // 没有复验面就不能声称目录包可运行;本地包不经过这条。
          if (security === undefined) throw new Error(AGENT_PACKAGE_VERIFY_FAILURE)
        }
        if (!pkg.enabled) throw new Error(`智能体「${pkg.slug}」未启用或不存在`)
        if (pkg.broken !== undefined) throw new Error(`智能体「${pkg.slug}」已损坏：${pkg.broken.reason}`)
        const subagents = resolveSubagents(ctx, 'startActivation')
        if (subagents === undefined) {
          throw new Error('current dsh runtime does not support subagents')
        }
        // Bind after the guard so the runtime method keeps its service receiver.
        const startActivation = subagents.startActivation.bind(subagents)

        // Reserve synchronously, before the first await: two sends in one session must not
        // start two runtimes (and two subagent children) for the same turn.
        const runningSlug = pendingTurns.get(sessionId)
        if (runningSlug !== undefined) {
          throw new Error(
            `智能体「${pkg.slug}」无法开始：当前会话已有运行中的智能体包回合（@${runningSlug}）`,
          )
        }
        pendingTurns.set(sessionId, pkg.slug)
        let reservationReleased = false
        const releaseReservation = (): void => {
          if (reservationReleased) return
          reservationReleased = true
          if (pendingTurns.get(sessionId) === pkg.slug) pendingTurns.delete(sessionId)
        }

        let runtime: AgentPackageTurnRuntime | undefined
        let mcpDispose: (() => Promise<void>) | undefined
        let request: AgentPackageSubagentRequest | null = null
        let cleanupPromise: Promise<void> | undefined
        let cleanupStarted = false
        /**
         * 取消状态(本回合唯一的取消源)。
         *
         * `cancelRequested`/`cancelReason` 在第一次 cancel 时写入;`cancelPromise`
         * 让并发 cancel 与 dispose 重入共享同一收尾;`cancelGate` 让 M1 的
         * 「先等 activation.result」在取消到达时立刻放行。
         */
        const controller = new AbortController()
        const signal = controller.signal
        let cancelRequested = false
        let cancelReason: AgentPackageTurnCancelReason | undefined
        let cancelPromise: Promise<void> | undefined
        /** 收尾链路正在同步建立(共享 promise 尚未赋值)时的重入标志。 */
        let cancelling = false
        let disposePromise: Promise<void> | undefined
        let stopRuntimePromise: Promise<void> | undefined
        let unregister: (() => void) | undefined
        let openCancelGate: () => void = () => undefined
        const cancelGate = new Promise<void>((resolve) => {
          openCancelGate = resolve
        })
        const boundChildren = new Set<string>()
        /** 本回合登记进 `huaanworkPackageChildSessions` 的 id;清理时逐一移除。 */
        const packageChildSessions = new Set<string>()
        /** 本回合 allow 数组的引用;血缘表按引用同一性清理,不误删并发回合。 */
        let turnAllow: readonly string[] | undefined
        /**
         * 本回合写入 `huaanworkChildTurnKnowledge` 的条目(M1-3)。
         *
         * 只按对象引用同一性清理:provider 换 id、深度 2 孙代复制同一引用,清理时
         * 扫描全部键即可覆盖预留 id 与实际 id;并发回合不会误删。
         */
        let childKnowledgeEntry: ChildTurnKnowledge | undefined
        /** `input.turnKnowledge` 非空才把 `kb_*` 并入 allow 并预挂到预留子会话。 */
        const knowledgeMountRequested =
          input.turnKnowledge !== undefined && input.turnKnowledge.kbIds.length > 0
        /**
         * 权威 `activation.result` 是否已结算(子会话真正终结)。
         *
         * 未结算前,预算耗尽的清理不得清血缘条目:仍在运行的子会话会失去 C5
         * 执行期拒绝,其孙代也不再继承血缘收窄。
         */
        let activationResultSettled = false
        /**
         * 清理已把血缘清除延迟给 result 观察者(N-3)。
         *
         * 只有延迟真的发生过,观察者才补清:常规时序(result 先于清理结算)下血缘
         * 仍由 `releaseChildBindings` 在清理时清,观察者的提前清除会与包装在
         * activation 之后的 `bindChild` 抢跑。
         */
        let lineageClearDeferred = false

        /**
         * 取消/失败的统一错误。
         *
         * 撤销优先取当前生效的撤销记录,让 rejection 文案与撤销卡片一致
         * (`该版本已被管理员撤销：<原因>`);其余来源给出可定位的停止原因。
         */
        const cancelError = (): Error => {
          if (cancelReason === 'revoke') {
            const revoked = security === undefined ? pkg.revoked : security.revocationFor(pkg.slug)
            return revoked === undefined
              ? new Error('该版本已被管理员撤销')
              : new Error(agentPackageRevokedMessage(revoked))
          }
          if (cancelReason === 'update') return new Error(`智能体「${pkg.slug}」正在更新，本回合已停止`)
          if (cancelReason === 'remove') return new Error(`智能体「${pkg.slug}」已移除，本回合已停止`)
          if (cancelReason === 'dispose') return new Error(`智能体「${pkg.slug}」的回合已停止：应用正在退出`)
          return new Error(`智能体「${pkg.slug}」的回合已取消`)
        }

        /** 取消/abort 已生效时抛出取消原因;每个 await 之后都要重新过一遍。 */
        const assertLive = (): void => {
          if (cancelRequested || signal.aborted) throw cancelError()
        }

        /**
         * 本回合清理中已发生的失败(dispose 拒绝/超时、停进程拒绝/超时)。
         *
         * 取消路径(`cleanup('cancel')`)把聚合错误抛给调用方;idle 路径只记录。
         * 失败一旦记录不会因后续重试成功而消失——调用方要看到「这次收尾没有干净
         * 完成」,而不是被最后一次成功覆盖。
         */
        let cleanupFailureReported = false
        /** 本回合是否已按「无失败」确认过清理;result 晚结算时据此补一次幂等确认。 */
        let cleanupConfirmed = false

        /**
         * dispose 只调用一次,超时也**只在这里**判定一次;取消与 cleanup 共享同一
         * promise。上限若留在调用方,`cancelTurn` 与 `cleanup('cancel')` 会各等
         * 一个 `cleanupTimeoutMs` 并各记一条失败。
         */
        const disposeActivation = (handle: SubagentActivationHandle): Promise<void> => {
          disposePromise ??= (async () => {
            // 验收注入缝(A-08/B-05):主开关关闭时恒为 none,真实路径不变。
            const acceptanceFailure = acceptanceDisposeFailure()
            if (acceptanceFailure === 'reject') {
              cleanupFailures.push({
                code: 'activation-dispose-failed',
                error: new Error('acceptance dispose failure'),
              })
              activationDisposeSettled = true
              return
            }
            if (acceptanceFailure === 'hang') {
              await new Promise<void>((resolve) => setTimeout(resolve, cleanupTimeoutMs))
              cleanupFailures.push({
                code: 'activation-dispose-timeout',
                error: new Error('acceptance dispose timed out'),
              })
              activationDisposeSettled = true
              return
            }
            // 包一层 async 让同步 throw 也变成 rejection,记录后不再外抛:失败已经
            // 进了 cleanupFailures,聚合由 cleanup 按调用方 mode 决定是否上报。
            const observed = (async () => {
              await handle.dispose()
            })().then(
              () => undefined,
              (error) => {
                cleanupFailures.push({ code: 'activation-dispose-failed', error: toError(error) })
              },
            )
            const settled = await settleWithin(observed, cleanupTimeoutMs)
            if (!settled) {
              cleanupFailures.push({
                code: 'activation-dispose-timeout',
                error: new Error('activation dispose timed out'),
              })
            }
            // 不管成功还是失败,dispose 都已有结论;失败已在上面进入 cleanupFailures,
            // 后续确认据此给出 `ok: false`。
            activationDisposeSettled = true
          })()
          return disposePromise
        }

        /** 停 runtime 只调用一次并有界一次;晚到的 runtime 与 cleanup 共享同一 promise。 */
        const stopTurnRuntime = (current: AgentPackageTurnRuntime): Promise<void> => {
          stopRuntimePromise ??= (async () => {
            const observed = (async () => {
              await stopRuntime(current)
            })().then(
              () => undefined,
              (error) => {
                // 单个子进程拒绝退出不阻塞其余清理,但必须记入本回合的失败集合。
                cleanupFailures.push({ code: 'runtime-stop-failed', error: toError(error) })
              },
            )
            const settled = await settleWithin(observed, cleanupTimeoutMs)
            if (!settled) {
              cleanupFailures.push({
                code: 'runtime-stop-timeout',
                error: new Error('stopTurnRuntime timed out'),
              })
            }
          })()
          return stopRuntimePromise
        }

        const bindChild = (childSessionId: string): void => {
          // `turnAllow` 在两次 `bindChild` 之前赋值;缺它就是调用顺序回归,必须先校验再
          // 写入任何血缘/权限集合 —— 避免抛错后在集合留下半写入记录。
          if (turnAllow === undefined) throw new Error('智能体包回合 allow 未就绪即绑定子会话')
          // Record even before the runtime exists: cleanup must clear every id this turn
          // added, and a later turn reusing the id must not inherit the package flag.
          ctx.huaanworkPackageChildSessions?.add(childSessionId)
          packageChildSessions.add(childSessionId)
          ctx.huaanworkPackageChildAllow?.set(childSessionId, turnAllow)
          if (runtime === undefined) return
          // `skills.ts` attaches the runtime tools and MCP names before calling this;
          // cleanup detaches them again from every bound child.
          boundChildren.add(childSessionId)
          registry.bind(childSessionId, runtime)
        }

        /**
         * Clear only the lineage entries this turn wrote: the value is this turn's
         * allow array reference, so a concurrent turn's entries are never removed.
         *
         * `Map.delete` is idempotent, so the cleanup pass and the result observer
         * converge regardless of which one runs first.
         */
        const clearTurnLineage = (): void => {
          const allowTable = ctx.huaanworkPackageChildAllow
          if (allowTable !== undefined && turnAllow !== undefined) {
            for (const [childSessionId, bound] of allowTable) {
              if (bound === turnAllow) allowTable.delete(childSessionId)
            }
          }
        }

        /**
         * Undo everything this turn attached to a child session: the registry binding,
         * the tool attachments, `present-as`'s restrict and the policy's package-runtime
         * marker.
         *
         * Repeatable by design. When cancellation lands while `startActivation` is still
         * pending, `skills.ts` resumes after the first cleanup pass and calls `bindChild`,
         * which re-adds the child to every one of those places. The late-activation branch
         * disposes the activation and then runs this once more, so a revoked turn cannot
         * leave behind a stale policy exemption for an id the policy treats as dead.
         */
        const releaseChildBindings = (): void => {
          const current = runtime
          // Detach exactly what `skills.ts` attached to each child; `request.allow`
          // omits tools the package does not enable, so it cannot mirror the attachment.
          // `kb_*` 只在本回合挂过,未挂回合的 detach 是 no-op。
          const childNames = [
            ...new Set([...AGENT_PACKAGE_CHILD_TOOLS, ...(current?.mcpNames ?? []), ...KB_QUERY_TOOLS]),
          ]
          for (const childSessionId of boundChildren) {
            if (current !== undefined && registry.get(childSessionId) === current) registry.delete(childSessionId)
            if (ctx.huaanworkAttachments !== undefined) {
              detachAgentTools(ctx.huaanworkAttachments, childSessionId, childNames)
            }
            refreshAgentRestrict(ctx as never, childSessionId)
          }
          // M1-3:按对象引用同一性清理本回合写入的冻结上下文,覆盖预留 id、换 id 后的
          // 实际 id 与深度 2 孙代;匹配键不在 boundChildren 时补摘 kb_* 并刷新可见性。
          if (childKnowledgeEntry !== undefined && ctx.huaanworkChildTurnKnowledge !== undefined) {
            const table = ctx.huaanworkChildTurnKnowledge
            const matched: string[] = []
            for (const [childSessionId, entry] of [...table]) {
              if (entry !== childKnowledgeEntry) continue
              matched.push(childSessionId)
              table.delete(childSessionId)
            }
            for (const childSessionId of matched) {
              if (boundChildren.has(childSessionId)) continue
              if (ctx.huaanworkAttachments !== undefined) {
                detachAgentTools(ctx.huaanworkAttachments, childSessionId, KB_QUERY_TOOLS)
              }
              refreshAgentRestrict(ctx as never, childSessionId)
            }
          }
          boundChildren.clear()
          // Clear the policy's marker for every id this turn bound. `Set.delete` is
          // idempotent and only ever removes this turn's ids, so repeated passes cannot
          // strip a newer turn's markers.
          for (const childSessionId of packageChildSessions) {
            ctx.huaanworkPackageChildSessions?.delete(childSessionId)
          }
          packageChildSessions.clear()
          // N-3: 子会话已终结(或从未启动)才现在清血缘;熬过预算仍在跑的子会话保留
          // C5 条目,由 `activation.result` 观察者在真正终结时清。引用同一性保跨回合隔离。
          //
          // 取消是例外:它立即 dispose 并让本回合以明确失败结束,契约是「取消回合
          // 重新绑定的东西一律清干净」,不给一个已被判定死亡的 id 留血缘条目。
          if (activation === undefined || activationResultSettled || cancelRequested) {
            clearTurnLineage()
          } else {
            lineageClearDeferred = true
          }
        }

        /**
         * 释放本回合资源;`mode` 决定清理失败如何上报。
         *
         * - `'cancel'`:update/remove/revoke/用户停止走这里,调用方必须收到明确失败
         *   (rename 前的停止未确认就不能继续);
         * - `'idle'`:父会话 `afterIdle` 的常规收尾,卡住的子代理/进程只记录日志,
         *   不把正常的 idle 变成 rejection。
         *
         * 收尾本身只跑一次(共享 `cleanupPromise`);聚合按**每个调用方**的 mode
         * 判定,所以先到的 idle 清理不会把后到的取消路径降级成静默成功。
         */
        const cleanup = async (mode: 'idle' | 'cancel'): Promise<void> => {
          // The reservation belongs to this turn and ends with the first cleanup call,
          // including every failure path that reaches `catch` below.
          releaseReservation()
          cleanupStarted = true
          cleanupPromise ??= (async () => {
            try {
              // Finish the child before releasing what it can still call: the parent can go
              // idle while the child is still working, so aborting or stopping the runtime
              // first would truncate the answer. `result` settles only after the manager's
              // own teardown; capturing it here keeps a failed child turn from rejecting the
              // parent's idle cleanup. Both waits are bounded so a stuck child cannot block
              // that cleanup forever.
              //
              // 取消是例外:它必须立刻 dispose 并停止进程,绝不能先等一个可能永不结算的
              // graceful result。`cancelGate` 让已经开始的 M1 等待在取消到达时立即放行。
              const currentActivation = activation
              if (currentActivation !== undefined) {
                if (cancelRequested) {
                  await disposeActivation(currentActivation)
                } else {
                  const settled = await Promise.race([
                    settleWithin(currentActivation.result, cleanupTimeoutMs),
                    cancelGate.then(() => false),
                  ])
                  if (!settled && !cancelRequested) {
                    // 发布后的取消归 dispose();这里只记录卡住的事实,不 abort signal。
                    // result 晚结算是子代理还在干活,不是清理失败:写进 cleanupFailures
                    // 会让之后 update/remove 的 cancel 路径凭空抛错。
                    subagentRuns.noteCleanupBudget(runId, cleanupTimeoutMs)
                    console.error(
                      `智能体「${pkg.slug}」的子代理在 ${String(cleanupTimeoutMs / 60_000)} 分钟内未结束，释放 activation`,
                    )
                  }
                  await disposeActivation(currentActivation)
                }
              }
              const current = runtime
              if (current !== undefined) {
                await stopTurnRuntime(current)
              }
              if (mcpDispose !== undefined) {
                try {
                  await mcpDispose()
                } catch {
                  // MCP 客户端 scope 可能已随子进程退出;失败不阻止其余清理。
                }
              }
              if (current !== undefined) {
                // A late afterIdle must not delete a newer turn's binding for the same session.
                if (registry.get(sessionId) === current) registry.delete(sessionId)
              }
              releaseChildBindings()
              if (request !== null && ctx.huaanworkAgentPackageRequest?.current === request) {
                ctx.huaanworkAgentPackageRequest.current = null
              }
            } finally {
              // 清理完成后注销登记:unregister 幂等,且只在表里仍是本 record 时删除,
              // 晚到的清理不会抹掉同 session 的新回合登记。
              unregister?.()
            }
          })()
          await cleanupPromise
          // owner 清理确认:结构化告警随失败集合发布;只有「零失败 + 晚到 activation
          // 已 dispose」才算清理成功。必须在聚合抛出/日志之前调用,取消路径的
          // rejection 也不会漏掉确认。
          //
          // `ok` 还要求晚到 activation 的 dispose 已有结论:清理快照可能早于 activation
          // 归入本回合,那一轮「零失败」只证明当时的资源清干净了,不能替尚未 dispose 的
          // activation 作保,否则 result 观察者会据此提前发布 `stopped`。
          const failed = cleanupFailures.length > 0
          const ok = cleanupOk()
          if (ok) cleanupConfirmed = true
          subagentRuns.confirmCleanup(runId, {
            ok,
            warnings: cleanupFailures.map(({ code }) => ({ code, severity: 'error' as const })),
          })
          // 聚合与日志只按真实失败判定:activation 尚未 dispose 落定不是失败,下一次
          // cleanup 会在 dispose 落定后重新确认。
          if (!failed) return
          const error = new Error(`智能体「${pkg.slug}」清理失败（${cleanupFailures.length} 项）`)
          if (mode === 'cancel') throw error
          // idle 只记录一次:同一回合的 dispatch catch 与 afterIdle 可能都走这里。
          if (!cleanupFailureReported) {
            cleanupFailureReported = true
            console.error(error.message)
          }
        }

        /**
         * result 晚结算时补一次幂等确认:只有本回合清理确已成功(含晚到 activation 的
         * dispose 落定)且没有任何清理失败时才确认,绝不发裸 `ok: true`。
         */
        const confirmObservedCleanup = (): void => {
          if (!cleanupConfirmed || cleanupFailures.length > 0) return
          subagentRuns.confirmCleanup(runId, { ok: true, warnings: [] })
        }

        /**
         * 取消本回合:先 abort(阻止后续 spawn),再立即 dispose 已运行的
         * activation(不等 graceful result),最后停 runtime 并等待 cleanup。
         * 并发/重入共享同一 cancelPromise,不会双停,也不会删除更新的登记。
         */
        const cancelTurn = (reason: AgentPackageTurnCancelReason): Promise<void> => {
          if (cancelPromise !== undefined) return cancelPromise
          // `abort` 可能同步触发监听器重入本函数:共享 promise 必须先于 abort 建立,
          // 并且用 `cancelling` 覆盖「收尾链路同步建立中」的窗口,否则会起两条收尾
          // 链路,后到的 reason 覆盖先到的。
          if (cancelling) return Promise.resolve().then(() => cancelPromise ?? Promise.resolve())
          cancelling = true
          cancelRequested = true
          cancelReason = reason
          const error = cancelError()
          const teardown = (async () => {
            const currentActivation = activation
            if (currentActivation !== undefined) {
              await disposeActivation(currentActivation)
            }
            const currentRuntime = runtime
            if (currentRuntime !== undefined) {
              await stopTurnRuntime(currentRuntime)
            }
            await cleanup('cancel')
          })()
          cancelPromise = teardown
          openCancelGate()
          controller.abort(error)
          return cancelPromise
        }
        // 定向取消闭包只到本回合:cancelTurn 保留原有的 abort + dispose + 停进程语义,
        // registry 的 requestCancel 只是另一个入口,不另建第二套收尾。
        subagentRuns.attachCancel(runId, () => cancelTurn('cancel'))

        const record: AgentPackageActiveTurnRecord = {
          sessionId,
          slug: pkg.slug,
          version: pkg.version,
          controller,
          cancel: (reason) => cancelTurn(reason),
          releaseReservation,
        }
        // 登记必须早于第一次 await(尤其 security.assertRunnable):撤销刷新据此
        // 找到正在启动的回合,并 abort 同一个 signal。
        unregister = activeTurns.register(record)

        try {
          assertLive()
          const manifest = readDispatchManifest(profileDir, pkg.slug)
          const packageDir = agentPackageDir(profileDir, pkg.slug)
          const persona = await composeAgentPackagePersona(packageDir, manifest, profileDir)
          assertLive()
          const workspaceRoot = sessionWorkspaceRoot(ctx, sessionId)

          // 运行前复验(第一次,createRuntime 之前):目录包每次 dispatch 都重验,
          // 撤销/篡改在这里 fail closed。record 已登记,期间到达的撤销也能 abort。
          if (pkg.source === 'catalog' && security !== undefined) {
            await security.assertRunnable(pkg.slug, pkg.version)
          }
          assertLive()
          await acceptancePackageDelay('createRuntime')

          runtime = await createRuntime({
            manifest,
            packageDir,
            workspaceRoot,
            signal,
            getSandbox: () => ctx.get?.('sandbox') as AgentPackageSandbox | undefined,
            mountMcp: async (port) => {
              const mounted = await mountSessionMcp({
                ctx: ctx as never,
                sessionId,
                serverName: pkg.slug,
                url: `http://127.0.0.1:${String(port)}/mcp`,
              })
              // The health budget can expire before the mount resolves; the turn is already
              // over, so release the scope here instead of leaving it (and its names) alive.
              if (cleanupStarted) {
                await mounted.dispose()
                return mounted.names
              }
              mcpDispose = mounted.dispose
              return mounted.names
            },
          })
          // 晚到 runtime:取消可能发生在 createRuntime 期间。先写回 record,再停掉它
          // 并 cleanup,禁止继续 startActivation。
          record.runtime = runtime
          if (cancelRequested || signal.aborted) {
            await stopTurnRuntime(runtime)
            await cleanup('idle')
            throw cancelError()
          }
          // 运行前复验(第二次,runtime 之后):createRuntime 期间到达的撤销即使
          // abort 了 signal,也以撤销文案结束而不是笼统的取消。
          if (pkg.source === 'catalog' && security !== undefined) {
            await security.assertRunnable(pkg.slug, pkg.version)
          }
          assertLive()

          const mcpNames = runtime.mcpNames ?? []
          if (mcpNames.length > 0) {
            // The mount attaches the names to the parent only so discovery can see them;
            // after discovery they belong to the package child alone.
            if (ctx.huaanworkAttachments !== undefined) {
              detachAgentTools(ctx.huaanworkAttachments, sessionId, mcpNames)
            }
            refreshAgentRestrict(ctx as never, sessionId)
          }

          const composedAllow = composeAgentPackageToolAllowList(manifest, mcpNames, runtime.skillScripts)
          // M1-3:只有本回合冻结集非空才把 kb_* 并入运行时 allow;空集只写空条目。
          const allow = knowledgeMountRequested ? [...composedAllow, ...KB_QUERY_TOOLS] : composedAllow
          // Before either `bindChild` call below: lineage entries carry this reference.
          turnAllow = allow
          const prompt = input.remainder.trim() || pkg.description || '开始协助工作。'
          const parent = input.resolveParent === undefined ? undefined : await input.resolveParent()
          assertLive()
          if (parent === undefined || parent === null) {
            throw new Error(`智能体「${pkg.slug}」无法开始：当前会话没有可用的父会话`)
          }
          // 子代理的首条模型请求在 `skills.ts` 的 activation 包装运行之前就已组装工具清单,
          // 所以预留子会话 id、按它预先挂载并先登记运行时;包装在 activation 之后做同批
          // 挂载只是幂等安全网。预留 id 进 request 与 activation spec,provider 必须沿用。
          const reservedChildId: SessionId = brandString<SessionId>(randomUUID())
          // 预留 id 先归到本 run:provider 沿用则 activity 从第一条就落在选中卡片上。
          subagentRuns.reserveChild(runId, reservedChildId)
          // M1-3:确定的 turnKnowledge 一律写条目(空集也写),Step 1 按预留 id 精确
          // 命中本回合冻结集;只有非空集才随 allow/附件挂 kb_*。
          if (input.turnKnowledge !== undefined) {
            childKnowledgeEntry = {
              rootSessionId: sessionId,
              clientMessageId: input.followupId,
              knowledge: input.turnKnowledge,
            }
            ctx.huaanworkChildTurnKnowledge?.set(reservedChildId, childKnowledgeEntry)
          }
          const childToolNames = agentPackageChildAttachmentNames(allow, mcpNames)
          if (ctx.huaanworkAttachments !== undefined && childToolNames.length > 0) {
            attachAgentTools(ctx.huaanworkAttachments, reservedChildId, childToolNames)
          }
          bindChild(reservedChildId)
          request = {
            runId,
            allow,
            persona,
            runtime,
            parentSessionId: sessionId,
            childId: reservedChildId,
            bindChild,
          }
          registry.bind(sessionId, runtime)

          // Publish the request synchronously before the call: the skills wrapper reads it
          // before its first await, so no sibling activation can claim this turn's request.
          if (ctx.huaanworkAgentPackageRequest !== undefined) {
            ctx.huaanworkAgentPackageRequest.current = request
          }
          assertLive()
          await acceptancePackageDelay('startActivation')
          activation = await startActivation({
            provider: 'spawn',
            label: `@${pkg.slug}`,
            // 预留 id 让首条请求就带上包工具;spawn 后端支持续接故接受该字段。
            childId: reservedChildId,
            request: {
              // rc.1 的 SubagentStartRequest 没有 persona 字段:人设作为带分隔的前缀
              // 并入子代理的首条用户消息,用户请求原样保留在后。
              prompt: [{ type: 'text', text: `${persona}\n\n---\n用户请求：\n${prompt}` }],
              parent,
            },
            // 与 createRuntime 同一个 signal:撤销/取消在 spawn 前生效,
            // runtime.ts 的每次 spawn 也会检查 aborted。
            signal,
            delivery: 'parent',
          })
          // 晚到 activation:取消发生在 startActivation 期间时,必须立即 dispose 这个
          // 新 activation 并 cleanup,不能留下「取消时还没 activation,所以永不 dispose」
          // 的活回合。
          record.activation = activation
          // 晚到的 activation 是清理快照之后出现的新资源:此前「零失败」的确认只覆盖了
          // 当时的资源,必须作废;后续 cleanup 会在这次 dispose 落定后重新确认。
          cleanupConfirmed = false
          // registry 把确认当持久状态保存,只清本地标志不够:必须同时撤回成功结论,
          // 否则这个尚未 dispose 的 activation 会拼出伪 `stopped`。新结论到达后
          // (含 dispose 落定的重新确认)照常收敛。
          subagentRuns.confirmCleanup(runId, { ok: false, warnings: [] })
          // provider 可能忽略预留 id:按实际 childId 重绑定,活动本体随之迁移。
          subagentRuns.bindActivation(runId, { childId: activation.childId })
          // 权威 result 只观察一次:resolve/reject 分别上报,绝不再走只表示启动失败的
          // failRun。观察器兼做 unhandled rejection 的兜底。
          void activation.result.then(
            (result) => {
              // 权威终结到达:补上预算耗尽时被延迟的血缘清理(N-3)。
              activationResultSettled = true
              if (lineageClearDeferred) clearTurnLineage()
              subagentRuns.settleResult(runId, { stopReason: stopReasonOfResult(result) })
              // 清理先于 result 确认时,补一次幂等确认;stopped 仍要求 executionEnded,
              // 且清理必须真的成功(见 `confirmObservedCleanup`)。
              confirmObservedCleanup()
            },
            (error) => {
              activationResultSettled = true
              if (lineageClearDeferred) clearTurnLineage()
              subagentRuns.rejectResult(runId, error instanceof Error ? error.message : String(error))
              confirmObservedCleanup()
            },
          )
          if (cancelRequested || signal.aborted) {
            await disposeActivation(activation)
            // The wrapper resumes during `startActivation` and may bind the child after the
            // first cleanup pass already unbound it; dispose the late activation and clear
            // whatever it re-added before failing the turn.
            releaseChildBindings()
            await cleanup('idle')
            throw cancelError()
          }
          // The registry binding must exist before the child can call agent_http/agent_skill_run.
          const activationChildId = activation.childId
          if (typeof activationChildId === 'string' && activationChildId.length > 0) {
            if (activationChildId !== reservedChildId && ctx.huaanworkAttachments !== undefined && childToolNames.length > 0) {
              // provider 忽略预留 id 时,同一批名字也要挂在它实际分配的 id 上。
              attachAgentTools(ctx.huaanworkAttachments, activationChildId, childToolNames)
            }
            // M1-3:provider 换 id 的主路径已由 `subagent/start` 提前重键;这里保留
            // 幂等补挂与 restrict 刷新(适配不派发 subagent/start 的测试桩)。
            if (childKnowledgeEntry !== undefined) {
              const table = ctx.huaanworkChildTurnKnowledge
              if (table !== undefined) {
                const currentEntry = table.get(activationChildId)
                if (currentEntry !== childKnowledgeEntry && table.get(reservedChildId) === childKnowledgeEntry) {
                  table.delete(reservedChildId)
                  table.set(activationChildId, childKnowledgeEntry)
                }
              }
              if (knowledgeMountRequested && ctx.huaanworkAttachments !== undefined) {
                detachAgentTools(ctx.huaanworkAttachments, reservedChildId, KB_QUERY_TOOLS)
                attachAgentTools(ctx.huaanworkAttachments, activationChildId, KB_QUERY_TOOLS)
              }
              refreshAgentRestrict(ctx as never, activationChildId)
            }
            bindChild(activationChildId)
          }
          return { text: prompt, afterIdle: () => cleanup('idle') }
        } catch (error) {
          await cleanup('idle')
          // 取消/撤销期间任何启动失败都以取消原因结束:用户看到的应是撤销或停止,
          // 而不是被 abort 触发的底层错误(如「智能体启动已取消」)。
          if (cancelRequested || signal.aborted) throw cancelError()
          throw error
        }
      } catch (error) {
        // 启动校验/外层 dispatch 失败:先登记「执行已终结」再原样抛出。取消闩会吸收
        // failRun,保持 stopping;随后补一次幂等确认,让启动期取消在执行终结事实到达
        // 之后仍能转为 stopped(确认先于 failRun 时不会误发 stopped)。
        subagentRuns.failRun(runId, error instanceof Error ? error.message : String(error))
        subagentRuns.confirmCleanup(runId, {
          ok: cleanupOk(),
          warnings: cleanupFailures.map(({ code }) => ({ code, severity: 'error' as const })),
        })
        throw error
      }
    },

    async dispatchTeamMember(input) {
      const { ctx, sessionId, pkg } = input
      const subagentRuns = ctx.huaanworkSubagentRuns
      if (subagentRuns === undefined) throw new Error('subagent run registry is not initialized')
      // 血缘允许表与团队请求表缺席即装配回归:静默降级会让成员绕过 C4/C5 或退回单槽。
      if (ctx.huaanworkPackageChildAllow === undefined) {
        throw new Error('智能体包 dispatch 缺少 huaanworkPackageChildAllow holder（装配回归）')
      }
      const teamRequests = ctx.huaanworkAgentPackageTeamRequests
      if (teamRequests === undefined) {
        throw new Error('智能体包团队派发缺少 huaanworkAgentPackageTeamRequests holder（装配回归）')
      }
      const runId = subagentRuns.begin({
        parentSessionId: sessionId,
        kind: 'package',
        label: `@${pkg.slug}`,
        packageVersion: pkg.version,
        teamRunId: input.teamRunId,
        ...(input.clientMessageId === undefined ? {} : { clientMessageId: input.clientMessageId }),
      })
      /**
       * 本成员写入 `huaanworkChildTurnKnowledge` 的条目(M1-3)。团队路径读父会话
       * 已冻结的 `huaanworkFrozenTurnKb`;只按对象引用同一性清理。
       */
      let childKnowledgeEntry: ChildTurnKnowledge | undefined
      const frozenKnowledge = ctx.huaanworkFrozenTurnKb?.get(sessionId)
      /** 父会话本回合冻结集非空才把 `kb_*` 并入允许表并预挂到预留子会话。 */
      const knowledgeMountRequested =
        frozenKnowledge !== undefined && frozenKnowledge.kbIds.length > 0
      // 预留 id 早于 createRuntime:runtime 与 MCP 只绑定这个子会话,不触碰父会话。
      const reservedChildId: SessionId = brandString<SessionId>(randomUUID())
      subagentRuns.reserveChild(runId, reservedChildId)
      // M1-3:父会话已冻结快照时写成员专属条目(空集也写,成员 Step 1 精确命中本回合
      // 快照而不回落);只有非空集才把 `kb_*` 并入允许表并按预留 id 预挂。
      if (frozenKnowledge !== undefined) {
        childKnowledgeEntry = {
          rootSessionId: sessionId,
          clientMessageId:
            input.clientMessageId ?? ctx.huaanworkTurnAnchors?.current(sessionId)?.clientMessageId,
          knowledge: frozenKnowledge,
        }
        ctx.huaanworkChildTurnKnowledge?.set(reservedChildId, childKnowledgeEntry)
      }

      /** 本成员清理失败(带稳定 code);只在本成员资源范围内聚合。 */
      const cleanupFailures: AgentPackageCleanupFailure[] = []
      let activation: SubagentActivationHandle | undefined
      let runtime: AgentPackageTurnRuntime | undefined
      let mcpDispose: (() => Promise<void>) | undefined
      let mcpServerName: string | undefined
      let mcpMounting = false
      let mountedMcpNames: readonly string[] | undefined
      let request: AgentPackageSubagentRequest | undefined
      let cleanupPromise: Promise<void> | undefined
      let cleanupStarted = false
      let cleanupFailureReported = false
      /** 权威 result 的 rejection 已由结果观察者上报;catch 不得再用 `failRun` 重复报告。 */
      let resultFailureReported = false
      let activationDisposeSettled = false
      /** 本回合 allow 数组的引用;血缘表按引用同一性清理,不误删并发成员。 */
      let turnAllow: readonly string[] | undefined
      const controller = new AbortController()
      const signal = controller.signal
      let cancelRequested = false
      let cancelReason: AgentPackageTurnCancelReason | undefined
      let cancelPromise: Promise<void> | undefined
      let cancelling = false
      let disposePromise: Promise<void> | undefined
      let stopRuntimePromise: Promise<void> | undefined
      let unregister: (() => void) | undefined
      let openCancelGate: () => void = () => undefined
      const cancelGate = new Promise<void>((resolve) => {
        openCancelGate = resolve
      })
      const boundChildren = new Set<string>()
      const packageChildSessions = new Set<string>()
      const externalSignal = input.signal
      const onExternalAbort = (): void => {
        cancelQuietly()
      }

      /**
       * 取消/失败的统一错误:文案与普通 `@slug` 同源。
       *
       * 仅团队普通取消分支携带稳定 `code`(协调器据此归类 `stopped`,不解析可本地化
       * 文案);revoke/update/remove/dispose 属于技术失败,保持无码以免被误归为停止。
       * 普通 `@slug` `dispatch()` 的取消错误不改,行为保持逐字一致。
       */
      const cancelError = (): Error => {
        if (cancelReason === 'revoke') {
          const revoked = security === undefined ? pkg.revoked : security.revocationFor(pkg.slug)
          return revoked === undefined
            ? new Error('该版本已被管理员撤销')
            : new Error(agentPackageRevokedMessage(revoked))
        }
        if (cancelReason === 'update') return new Error(`智能体「${pkg.slug}」正在更新，本回合已停止`)
        if (cancelReason === 'remove') return new Error(`智能体「${pkg.slug}」已移除，本回合已停止`)
        if (cancelReason === 'dispose') return new Error(`智能体「${pkg.slug}」的回合已停止：应用正在退出`)
        const error = new Error(`智能体「${pkg.slug}」的回合已取消`) as Error & { code: string }
        error.code = EXPERT_TEAM_MEMBER_CANCELLED
        return error
      }

      /** 取消/abort 已生效时抛出取消原因;每个 await 之后都要重新过一遍。 */
      const assertLive = (): void => {
        if (cancelRequested || signal.aborted) throw cancelError()
      }

      const disposeActivation = (handle: SubagentActivationHandle): Promise<void> => {
        disposePromise ??= (async () => {
          const acceptanceFailure = acceptanceDisposeFailure()
          if (acceptanceFailure === 'reject') {
            cleanupFailures.push({
              code: 'activation-dispose-failed',
              error: new Error('acceptance dispose failure'),
            })
            activationDisposeSettled = true
            return
          }
          if (acceptanceFailure === 'hang') {
            await new Promise<void>((resolve) => setTimeout(resolve, cleanupTimeoutMs))
            cleanupFailures.push({
              code: 'activation-dispose-timeout',
              error: new Error('acceptance dispose timed out'),
            })
            activationDisposeSettled = true
            return
          }
          const observed = (async () => {
            await handle.dispose()
          })().then(
            () => undefined,
            (error) => {
              cleanupFailures.push({ code: 'activation-dispose-failed', error: toError(error) })
            },
          )
          const settled = await settleWithin(observed, cleanupTimeoutMs)
          if (!settled) {
            cleanupFailures.push({
              code: 'activation-dispose-timeout',
              error: new Error('activation dispose timed out'),
            })
          }
          activationDisposeSettled = true
        })()
        return disposePromise
      }

      const stopTurnRuntime = (current: AgentPackageTurnRuntime): Promise<void> => {
        stopRuntimePromise ??= (async () => {
          const observed = (async () => {
            await stopRuntime(current)
          })().then(
            () => undefined,
            (error) => {
              cleanupFailures.push({ code: 'runtime-stop-failed', error: toError(error) })
            },
          )
          const settled = await settleWithin(observed, cleanupTimeoutMs)
          if (!settled) {
            cleanupFailures.push({
              code: 'runtime-stop-timeout',
              error: new Error('stopTurnRuntime timed out'),
            })
          }
        })()
        return stopRuntimePromise
      }

      /**
       * 绑定子会话:runtime registry、policy 的包运行标记与血缘允许表同批写入。
       * 团队路径不绑定父会话;预留 id 与实际 id 都经这里,清理同时覆盖两类 id。
       */
      const bindChild = (childSessionId: string): void => {
        if (turnAllow === undefined) throw new Error('智能体包回合 allow 未就绪即绑定子会话')
        ctx.huaanworkPackageChildSessions?.add(childSessionId)
        packageChildSessions.add(childSessionId)
        ctx.huaanworkPackageChildAllow?.set(childSessionId, turnAllow)
        if (runtime === undefined) return
        boundChildren.add(childSessionId)
        registry.bind(childSessionId, runtime)
      }

      /** 撤掉本成员写在子会话上的全部绑定;成员终结后执行,不存在延迟血缘清理。 */
      const releaseChildBindings = (): void => {
        const current = runtime
        const childNames = [
          ...new Set([
            ...AGENT_PACKAGE_CHILD_TOOLS,
            ...(current?.mcpNames ?? []),
            ...(mountedMcpNames ?? []),
            ...KB_QUERY_TOOLS,
          ]),
        ]
        for (const childSessionId of boundChildren) {
          if (current !== undefined && registry.get(childSessionId) === current) registry.delete(childSessionId)
          if (ctx.huaanworkAttachments !== undefined) {
            detachAgentTools(ctx.huaanworkAttachments, childSessionId, childNames)
          }
          refreshAgentRestrict(ctx as never, childSessionId)
        }
        // M1-3:按对象引用同一性清理本成员写入的冻结上下文(预留 id / 实际 id /
        // 深度 2 孙代都复制同一引用),匹配键不在 boundChildren 时补摘 kb_*。
        if (childKnowledgeEntry !== undefined && ctx.huaanworkChildTurnKnowledge !== undefined) {
          const table = ctx.huaanworkChildTurnKnowledge
          const matched: string[] = []
          for (const [childSessionId, entry] of [...table]) {
            if (entry !== childKnowledgeEntry) continue
            matched.push(childSessionId)
            table.delete(childSessionId)
          }
          for (const childSessionId of matched) {
            if (boundChildren.has(childSessionId)) continue
            if (ctx.huaanworkAttachments !== undefined) {
              detachAgentTools(ctx.huaanworkAttachments, childSessionId, KB_QUERY_TOOLS)
            }
            refreshAgentRestrict(ctx as never, childSessionId)
          }
        }
        boundChildren.clear()
        for (const childSessionId of packageChildSessions) {
          ctx.huaanworkPackageChildSessions?.delete(childSessionId)
        }
        packageChildSessions.clear()
        const allowTable = ctx.huaanworkPackageChildAllow
        if (allowTable !== undefined && turnAllow !== undefined) {
          for (const [childSessionId, bound] of allowTable) {
            if (bound === turnAllow) allowTable.delete(childSessionId)
          }
        }
      }

      const releaseMcpServerName = (): void => {
        if (mcpServerName === undefined) return
        activeTeamMcpServerNames.delete(mcpServerName)
        mcpServerName = undefined
      }

      /**
       * 单成员即时清理:activation/runtime/MCP/绑定/在途登记一次收掉,不留到父回合结束。
       * 共享同一个 `cleanupPromise`;`mode` 只决定清理失败是抛出还是记一条日志。
       */
      const cleanup = async (mode: 'idle' | 'cancel'): Promise<void> => {
        cleanupStarted = true
        cleanupPromise ??= (async () => {
          try {
            const currentActivation = activation
            if (currentActivation !== undefined) await disposeActivation(currentActivation)
            const currentRuntime = runtime
            if (currentRuntime !== undefined) await stopTurnRuntime(currentRuntime)
            if (mcpDispose !== undefined) {
              try {
                await mcpDispose()
              } catch {
                // MCP 客户端 scope 可能已随子进程退出;失败不阻止其余清理。
              }
            }
            // mountSessionMcp 仍在途时保留服务名占用，待其返回并 dispose 后再释放。
            if (!mcpMounting) releaseMcpServerName()
            // 启动失败时兜底删除未消费的团队请求键;身份守卫不误删新回合。
            if (request !== undefined && teamRequests.get(reservedChildId) === request) {
              teamRequests.delete(reservedChildId)
            }
            releaseChildBindings()
          } finally {
            externalSignal?.removeEventListener('abort', onExternalAbort)
            const off = unregister
            unregister = undefined
            off?.()
          }
        })()
        await cleanupPromise
        const failed = cleanupFailures.length > 0
        subagentRuns.confirmCleanup(runId, {
          ok: !failed && (activation === undefined || activationDisposeSettled),
          warnings: cleanupFailures.map(({ code }) => ({ code, severity: 'error' as const })),
        })
        if (!failed) return
        const error = new Error(`智能体「${pkg.slug}」清理失败（${cleanupFailures.length} 项）`)
        if (mode === 'cancel') throw error
        if (!cleanupFailureReported) {
          cleanupFailureReported = true
          console.error(error.message)
        }
      }

      const cancelTurn = (reason: AgentPackageTurnCancelReason): Promise<void> => {
        if (cancelPromise !== undefined) return cancelPromise
        // `abort` 可能同步触发监听器重入本函数:共享 promise 必须先于 abort 建立。
        if (cancelling) return Promise.resolve().then(() => cancelPromise ?? Promise.resolve())
        cancelling = true
        cancelRequested = true
        cancelReason = reason
        const error = cancelError()
        const teardown = (async () => {
          const currentActivation = activation
          if (currentActivation !== undefined) await disposeActivation(currentActivation)
          const currentRuntime = runtime
          if (currentRuntime !== undefined) await stopTurnRuntime(currentRuntime)
          await cleanup('cancel')
        })()
        cancelPromise = teardown
        openCancelGate()
        controller.abort(error)
        return cancelPromise
      }

      /**
       * 外部 abort 的唯一入口:取消清理失败只记录日志,绝不留 unhandled rejection。
       * Host 的 fail-loud 会把未处理 rejection 升级成 exit(1),而 `input.signal`
       * 是协调器唯一的成员中止路径 —— 中止绝不能连带杀死 Host。
       */
      const cancelQuietly = (): void => {
        void cancelTurn('cancel').catch((error: unknown) => {
          console.error(`智能体「${pkg.slug}」团队成员取消清理失败：${toError(error).message}`)
        })
      }

      const record: AgentPackageActiveTurnRecord = {
        sessionId,
        slug: pkg.slug,
        version: pkg.version,
        controller,
        cancel: (reason) => cancelTurn(reason),
      }
      // 登记必须早于第一次 await:目录更新/移除/撤销与应用退出据此中止在途成员。
      // 团队成员不写 `pendingTurns`:同一父会话必须能并行多名成员。
      unregister = activeTurns.register(record)
      // 单成员终止复用现有 `subagent.cancel`:定向停止只作用于这一个 run。
      subagentRuns.attachCancel(runId, () => cancelTurn('cancel'))
      if (externalSignal?.aborted === true) {
        cancelQuietly()
      } else {
        externalSignal?.addEventListener('abort', onExternalAbort, { once: true })
      }

      try {
        // 早于任何 await:协调器可在成员运行期间写入 memberRunId 并支持单成员/整团取消。
        input.onRunCreated?.({ runId, reservedChildId })
        recoverCatalogPackageInstalls(profileDir)
        // 与 `dispatch` 相同的安全面顺序:交易占用、撤销、启用、损坏、服务解析。
        if (options.lifecycle?.isBusy(pkg.slug)) {
          throw new Error(`智能体「${pkg.slug}」正在更新或移除，请稍后重试`)
        }
        if (pkg.source === 'catalog') {
          const revoked = security === undefined ? pkg.revoked : security.revocationFor(pkg.slug)
          if (revoked !== undefined) throw new Error(agentPackageRevokedMessage(revoked))
          if (security === undefined) throw new Error(AGENT_PACKAGE_VERIFY_FAILURE)
        }
        if (!pkg.enabled) throw new Error(`智能体「${pkg.slug}」未启用或不存在`)
        if (pkg.broken !== undefined) throw new Error(`智能体「${pkg.slug}」已损坏：${pkg.broken.reason}`)
        const subagents = resolveSubagents(ctx, 'startActivation')
        if (subagents === undefined) {
          throw new Error('current dsh runtime does not support subagents')
        }
        const startActivation = subagents.startActivation.bind(subagents)

        assertLive()
        const manifest = readDispatchManifest(profileDir, pkg.slug)
        const packageDir = agentPackageDir(profileDir, pkg.slug)
        const persona = await composeAgentPackagePersona(packageDir, manifest, profileDir)
        assertLive()
        const workspaceRoot = sessionWorkspaceRoot(ctx, sessionId)
        // 运行前复验(第一次,createRuntime 之前):目录包每次派工都重验。
        if (pkg.source === 'catalog' && security !== undefined) {
          await security.assertRunnable(pkg.slug, pkg.version)
        }
        assertLive()
        await acceptancePackageDelay('createRuntime')

        // 团队 MCP 命名:活动名在 createRuntime 前登记,冲突 fail-closed,dispose 释放。
        const wantsMcp = manifest.tools.mode === 'mcp' || manifest.tools.mode === 'both'
        if (wantsMcp) {
          const serverName = input.mcpServerName ?? teamMcpServerName(pkg.slug, reservedChildId)
          if (serverName.length === 0) throw new Error('团队 MCP 服务名不能为空')
          if (serverName.length > EXPERT_TEAM_MCP_SERVER_NAME_MAX_LENGTH) {
            throw new Error(
              `团队 MCP 服务名「${serverName}」超过 ${String(EXPERT_TEAM_MCP_SERVER_NAME_MAX_LENGTH)} 字符`,
            )
          }
          if (activeTeamMcpServerNames.has(serverName)) throw teamMcpServerNameConflict(serverName)
          activeTeamMcpServerNames.add(serverName)
          mcpServerName = serverName
        }

        runtime = await createRuntime({
          manifest,
          packageDir,
          workspaceRoot,
          signal,
          getSandbox: () => ctx.get?.('sandbox') as AgentPackageSandbox | undefined,
          mountMcp: async (port) => {
            const serverName = mcpServerName
            if (serverName === undefined) return []
            mcpMounting = true
            try {
              // 直接挂到预留子会话:父会话既不是 runtime 宿主也不是工具宿主。
              const mounted = await mountSessionMcp({
                ctx: ctx as never,
                sessionId: reservedChildId,
                serverName,
                url: `http://127.0.0.1:${String(port)}/mcp`,
              })
              // 健康预算期间成员已被取消:立即释放 scope,不留给已终结的回合。
              if (cleanupStarted) {
                try {
                  await mounted.dispose()
                } catch {
                  // MCP 客户端 scope 可能已随子进程退出;失败不阻止服务名释放。
                }
                return mounted.names
              }
              mcpDispose = mounted.dispose
              mountedMcpNames = mounted.names
              return mounted.names
            } finally {
              mcpMounting = false
              if (cleanupStarted) releaseMcpServerName()
            }
          },
        })
        record.runtime = runtime
        // 晚到 runtime:createRuntime 期间到达的取消先停进程再收尾,禁止继续 startActivation。
        if (cancelRequested || signal.aborted) {
          await stopTurnRuntime(runtime)
          await cleanup('idle')
          throw cancelError()
        }
        // 运行前复验(第二次,runtime 之后):createRuntime 期间的撤销以撤销文案结束。
        if (pkg.source === 'catalog' && security !== undefined) {
          await security.assertRunnable(pkg.slug, pkg.version)
        }
        assertLive()

        // allow 使用挂载实际返回的 names(生产路径 runtime.mcpNames 就是 mounted.names),
        // 不按 serverName 手工拼接公开工具名。
        const mcpNames = mountedMcpNames ?? runtime.mcpNames ?? []
        const composedAllow = composeAgentPackageToolAllowList(manifest, mcpNames, runtime.skillScripts)
        // M1-3:与 dispatch() 对称,父会话冻结集非空才并入 kb_*。
        const allow = knowledgeMountRequested ? [...composedAllow, ...KB_QUERY_TOOLS] : composedAllow
        turnAllow = allow
        const childToolNames = agentPackageChildAttachmentNames(allow, mcpNames)
        if (ctx.huaanworkAttachments !== undefined && childToolNames.length > 0) {
          attachAgentTools(ctx.huaanworkAttachments, reservedChildId, childToolNames)
        }
        bindChild(reservedChildId)

        const prompt = input.remainder.trim() || pkg.description || '开始协助工作。'
        const parent = input.resolveParent === undefined ? undefined : await input.resolveParent()
        assertLive()
        if (parent === undefined || parent === null) {
          throw new Error(`智能体「${pkg.slug}」无法开始：当前会话没有可用的父会话`)
        }
        request = {
          runId,
          allow,
          persona,
          runtime,
          parentSessionId: sessionId,
          childId: reservedChildId,
          bindChild,
        }
        // 同步发布到团队请求表:包装器按预留 id 精确消费,不与其他成员抢单槽。
        teamRequests.set(reservedChildId, request)
        assertLive()
        await acceptancePackageDelay('startActivation')
        activation = await startActivation({
          provider: 'spawn',
          label: `@${pkg.slug}`,
          childId: reservedChildId,
          request: {
            prompt: [{ type: 'text', text: `${persona}\n\n---\n用户请求：\n${prompt}` }],
            parent,
          },
          signal,
          delivery: 'caller',
        })
        record.activation = activation
        // 晚到 activation 是清理快照之后出现的新资源:定向取消发生在 startActivation
        // 期间时,此前的「零失败」确认只覆盖了当时的资源。registry 把确认当持久状态,
        // 必须撤回成功结论;最终 cleanup 会在这次 dispose 落定后重新确认,否则这个
        // 尚未 dispose 的 activation 会拼出伪 `stopped`。
        subagentRuns.confirmCleanup(runId, { ok: false, warnings: [] })
        // 权威 result 只观察一次:resolve/reject 分别上报,供 run 投影使用。
        void activation.result.then(
          (result) => {
            subagentRuns.settleResult(runId, { stopReason: stopReasonOfResult(result) })
          },
          (error) => {
            subagentRuns.rejectResult(runId, error instanceof Error ? error.message : String(error))
          },
        )
        // provider 可能忽略预留 id:按实际 childId 补绑,活动本体随之迁移,请求 Map 不重键。
        subagentRuns.bindActivation(runId, { childId: activation.childId })
        if (cancelRequested || signal.aborted) {
          await disposeActivation(activation)
          releaseChildBindings()
          await cleanup('idle')
          throw cancelError()
        }
        const activationChildId = activation.childId
        if (typeof activationChildId !== 'string' || activationChildId.length === 0) {
          throw new Error('subagent activation child id missing')
        }
        if (
          activationChildId !== reservedChildId &&
          ctx.huaanworkAttachments !== undefined &&
          childToolNames.length > 0
        ) {
          // provider 忽略预留 id 时,同一批名字也要挂在它实际分配的 id 上。
          attachAgentTools(ctx.huaanworkAttachments, activationChildId, childToolNames)
        }
        // M1-3:与 dispatch() 对称的幂等重键安全网(主路径由 `subagent/start` 提前完成)。
        if (childKnowledgeEntry !== undefined) {
          const table = ctx.huaanworkChildTurnKnowledge
          if (table !== undefined) {
            const currentEntry = table.get(activationChildId)
            if (currentEntry !== childKnowledgeEntry && table.get(reservedChildId) === childKnowledgeEntry) {
              table.delete(reservedChildId)
              table.set(activationChildId, childKnowledgeEntry)
            }
          }
          if (knowledgeMountRequested && ctx.huaanworkAttachments !== undefined) {
            detachAgentTools(ctx.huaanworkAttachments, reservedChildId, KB_QUERY_TOOLS)
            attachAgentTools(ctx.huaanworkAttachments, activationChildId, KB_QUERY_TOOLS)
          }
          refreshAgentRestrict(ctx as never, activationChildId)
        }
        bindChild(activationChildId)
        const actualChildId: SessionId =
          activationChildId === reservedChildId ? reservedChildId : brandString<SessionId>(activationChildId)

        // caller 必须在工具返回前等到权威结果;取消闩到达时立刻放行,不等滞留的子会话。
        const outcome = await Promise.race<TeamMemberOutcome>([
          activation.result.then(
            (value): TeamMemberOutcome => ({ kind: 'result', value }),
            (error: unknown): TeamMemberOutcome => ({ kind: 'failure', error }),
          ),
          cancelGate.then((): TeamMemberOutcome => ({ kind: 'cancel' })),
        ])
        if (cancelRequested || signal.aborted || outcome.kind === 'cancel') {
          await cleanup('idle')
          throw cancelError()
        }
        if (outcome.kind === 'failure') {
          // 结果观察者已经用 `rejectResult` 报告了这次失败;catch 只做清理与确认,
          // 不得再用只表示启动/外层失败的 `failRun` 重复报告并绕过 end 仲裁。
          resultFailureReported = true
          throw toError(outcome.error)
        }
        const settled = outcome.value
        const diagnostic = diagnosticOfResult(settled)
        const output = renderMemberOutput(outputBlocksOfResult(settled))
        // 结果结算后立即清理本成员资源,绝不把进程/MCP 作用域泄漏到父回合结束。
        await cleanup('idle')
        if (cancelRequested || signal.aborted) throw cancelError()
        return {
          runId,
          reservedChildId,
          actualChildId,
          stopReason: stopReasonOfResult(settled),
          ...(diagnostic === undefined ? {} : { diagnostic }),
          output,
          cleanupPromise: cleanupPromise ?? Promise.resolve(),
        }
      } catch (error) {
        await cleanup('idle')
        // 启动/外层失败:先登记「执行已终结」再原样抛出;取消闩吸收 failRun。
        // 权威 result 的 rejection 已由观察者上报时跳过,避免同一失败被报告两次
        // 并覆盖 rejectResult 的仲裁语义。
        if (!resultFailureReported) {
          subagentRuns.failRun(runId, error instanceof Error ? error.message : String(error))
        }
        subagentRuns.confirmCleanup(runId, {
          ok: cleanupFailures.length === 0 && (activation === undefined || activationDisposeSettled),
          warnings: cleanupFailures.map(({ code }) => ({ code, severity: 'error' as const })),
        })
        if (cancelRequested || signal.aborted) throw cancelError()
        throw error
      }
    },
  }
}

/** legacy 目录提供方缺失是装配错误:`index.ts` 总是传入已建好的 `agentsHost`。 */
function requireLegacyHost(options: CreateAgentPackageHostOptions): AgentsHost {
  const host = options.legacy?.()
  if (host === undefined) throw new Error('agents directory is not initialized')
  return host
}

/** 本地/已安装包 → 可调用条目;`name` 取 slug,`permissions` 由调用方的审批护栏负责。 */
function toInvocableListItem(pkg: AgentPackageListItem): AgentListItem {
  return {
    name: pkg.slug,
    displayName: pkg.displayName,
    source: pkg.source,
    kind: 'agent',
    description: pkg.description,
    version: pkg.version,
    permissions: [],
    enabled: pkg.enabled,
    ...(pkg.broken === undefined ? {} : { broken: pkg.broken }),
  }
}

/** Re-read the on-disk manifest; dispatch only runs for a package the store did not mark broken. */
function readDispatchManifest(profileDir: string, slug: string): AgentPackageManifest {
  const text = readAgentPackageFile(profileDir, slug, 'agent.json')
  if (text === undefined) throw new Error(`智能体「${slug}」已损坏：agent.json 不可读`)
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (error) {
    throw new Error(`智能体「${slug}」已损坏：agent.json 无法解析`, { cause: error })
  }
  const parsed = parseAgentPackageManifest(raw)
  if (!parsed.ok) {
    const detail = parsed.fieldErrors.map((fieldError) => `${fieldError.field}: ${fieldError.message}`).join('；')
    throw new Error(`智能体「${slug}」已损坏：manifest 校验失败（${detail}）`)
  }
  return parsed.manifest
}

/** 清理失败可以是任意 throw 值;统一成 Error 才能按条数聚合上报。 */
function toError(value: unknown): Error {
  return value instanceof Error ? value : new Error(String(value))
}

/** 包回合清理失败的稳定分类:UI 按 code 映射文案,不解析错误文本。 */
type AgentPackageCleanupFailureCode =
  | 'activation-dispose-failed'
  | 'activation-dispose-timeout'
  | 'runtime-stop-failed'
  | 'runtime-stop-timeout'

type AgentPackageCleanupFailure = { code: AgentPackageCleanupFailureCode; error: Error }

/** activation.result 的 stopReason;provider 没给字符串时由 registry 归为 `unknown`。 */
function stopReasonOfResult(result: unknown): string {
  if (typeof result !== 'object' || result === null) return ''
  const reason = (result as { stopReason?: unknown }).stopReason
  return typeof reason === 'string' ? reason : ''
}

/** 团队成员 caller 结果的三态竞争:权威结果、执行失败或取消闩。 */
type TeamMemberOutcome =
  | { kind: 'result'; value: unknown }
  | { kind: 'failure'; error: unknown }
  | { kind: 'cancel' }

/**
 * `SubagentResult.output` 的渲染输入。
 *
 * 上游契约为 `ContentBlock[]`;非数组/缺失一律按空输出处理,由 Task 5 的
 * `renderMemberOutput` 归为 `empty-output`,不把无输出伪报为成功。
 */
function outputBlocksOfResult(result: unknown): readonly ContentBlock[] {
  if (typeof result !== 'object' || result === null) return []
  const output = (result as { output?: unknown }).output
  return Array.isArray(output) ? (output as readonly ContentBlock[]) : []
}

/** 上游 provider 编写的失败说明;空串按缺席处理(可选属性不写显式 undefined)。 */
function diagnosticOfResult(result: unknown): string | undefined {
  if (typeof result !== 'object' || result === null) return undefined
  const diagnostic = (result as { diagnostic?: unknown }).diagnostic
  return typeof diagnostic === 'string' && diagnostic.length > 0 ? diagnostic : undefined
}

/**
 * Wait for `promise` to settle or for `timeoutMs` to elapse, whichever is first.
 *
 * A rejection is treated exactly like a resolution here. The bounded cleanup
 * helpers (`disposeActivation` / `stopTurnRuntime`) record the rejection or the
 * timeout themselves; the activation-result wait only logs and releases, because
 * a child still working is not a cleanup failure.
 *
 * @param promise — the result or disposal to observe
 * @param timeoutMs — upper bound for the wait
 * @returns `true` when the promise settled first, `false` on timeout; never rejects
 */
export function settleWithin(promise: Promise<unknown>, timeoutMs: number): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => {
      resolve(false)
    }, timeoutMs)
    const finish = (): void => {
      clearTimeout(timer)
      resolve(true)
    }
    promise.then(finish, finish)
  })
}

function rememberLastText(lastText: Map<string, string>, sessionId: string, text: string): void {
  lastText.delete(sessionId)
  lastText.set(sessionId, text)
  if (lastText.size <= MAX_TRACKED_SESSIONS) return
  const oldest = lastText.keys().next().value
  if (oldest !== undefined) lastText.delete(oldest)
}
