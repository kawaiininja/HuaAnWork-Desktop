/**
 * `agent/inbox/claimed` 的知识库附件与回合冻结(M1-3 Task 2;规格 §9.1 / §9.2)。
 *
 * 一次用户回合可用的知识库 = 该次发送在入队时定稿的不可变快照,与 claim 时仍存活的
 * 库求交。快照在 `sendToAgent` 的 `await dispatchAt` 之前按 `(sessionId, followupId)`
 * 写入 `huaanworkPendingTurnKb`,本钩子在真实用户消息边界消费它并冻结进
 * `huaanworkFrozenTurnKb`,同时按集合空/非空同步 `KB_QUERY_TOOLS` 附件。
 *
 * claim 早于 prompt assembly,附件必须在这里同步切换(与 `result_present` /
 * `expert_team_dispatch` 同一模式);通知处理器里的异常会被分发器吞掉,所以本钩子
 * 自己的未预期同步异常一律经 `agent.cancel` 取消 driver。
 *
 * 顺序是硬约束(规格 §9.1):
 * 1. 整理槽 `huaanwork-kb-org-*` 永不写 pending/frozen。整理执行器会投递
 *    `source: { kind: 'user' }`,且整理槽不走 `releaseSessionRuntime`,早退才能避免
 *    条目留到进程退出;它自己的 `kb_org_*` 附件与白名单不动。
 * 2. 子会话(有专属冻结上下文 / `session.header.parentSession` / 进程级父子登记)
 *    直接返回:上游子代理按 `source: { kind: 'user' }` 提交任务消息,附件与冻结对象
 *    由 Task 4 的五类血缘管理。
 * 3. 父会话按 `turnBoundaryOf` 四分支处理。
 */
import { sessionIdOfAgentRef } from '@huaanwork/policy/channels'

import {
  attachAgentTools,
  detachAgentTools,
  isAgentToolAttached,
  type AttachmentMaps,
} from '../../huaanwork-guardrails/agent-attachments.ts'
import { refreshAgentRestrict } from '../../huaanwork-guardrails/present-as.ts'
import { parentSessionOf } from '../child-sessions.ts'
import { turnBoundaryOf } from '../turn-anchors.ts'
import type { ChildTurnKnowledge, FrozenKbRef, FrozenTurnKnowledge } from './freeze.ts'
import { getKnowledgeHost } from './host-ref.ts'
import { isKbOrganizeSessionId } from './session-ids.ts'
import { isSkillDiscoverySessionId } from '../skill-discovery/session-ids.ts'
import type { SessionKnowledgeMount } from './session-store.ts'
import { KB_QUERY_TOOLS } from './tool-names.ts'

/**
 * 空冻结集:`invalid` 边界写入的权威空值。
 *
 * `sampleFrozenTurnKnowledge` / `filterLiveFrozenKnowledge` **不**复用它,每次都返回
 * 新对象——pending 回滚的所有权守卫是 `===` 本次写入值,共享常量会让空快照的重试
 * 互相误删。
 */
export const EMPTY_FROZEN_TURN_KNOWLEDGE: FrozenTurnKnowledge = Object.freeze({
  kbIds: Object.freeze([]) as readonly string[],
  kbs: Object.freeze([]) as readonly FrozenKbRef[],
})

/** 当前存活知识库:ids 用于求交,`nameOf` 用于采样展示名。宿主缺席时 fail closed。 */
type LiveKnowledge = {
  ids: ReadonlySet<string>
  nameOf: (kbId: string) => string | undefined
}

function liveKnowledge(): LiveKnowledge | undefined {
  const host = getKnowledgeHost()
  if (host === undefined) return undefined
  return {
    ids: host.getRegisteredKnowledgeBaseIds(),
    nameOf: (kbId) => host.get(kbId)?.name,
  }
}

/**
 * 从本次发送的不可变 id 快照采样冻结集合:与当前存活库求交并记录名称。
 *
 * 只在这里和 claim 时读宿主;采样后名称不再回查,回合中改名不会改变已冻结对象。
 * 宿主缺席或库全被删除时返回**新的**空对象(所有权守卫需要独立身份)。
 *
 * @param kbIds - 本次发送定稿的知识库 id(不读可变默认表)
 * @returns 冻结对象;`kbIds` 与 `kbs` 一一对应且保持输入顺序
 */
export function sampleFrozenTurnKnowledge(kbIds: readonly string[]): FrozenTurnKnowledge {
  const live = liveKnowledge()
  const kepts: string[] = []
  const kbs: FrozenKbRef[] = []
  if (live !== undefined) {
    for (const kbId of kbIds) {
      if (!live.ids.has(kbId)) continue
      kepts.push(kbId)
      // 名称缺失仍保留该 id:冻结集以 id 为准,提示词侧按 id 兜底展示。
      kbs.push(Object.freeze({ id: kbId, name: live.nameOf(kbId) ?? kbId }))
    }
  }
  return Object.freeze({ kbIds: Object.freeze(kepts), kbs: Object.freeze(kbs) })
}

/** 每次调用都返回**新对象**:pending 回滚的所有权守卫依赖写入值的独立身份。 */
function emptyFrozenTurnKnowledge(): FrozenTurnKnowledge {
  return Object.freeze({
    kbIds: Object.freeze([]) as readonly string[],
    kbs: Object.freeze([]) as readonly FrozenKbRef[],
  })
}

/**
 * 对已采样快照再按当前存活库过滤(claim 时排除排队期间被删的库)。
 *
 * 仍存活的库保留采样时的名称;全被删除或宿主缺席时返回空的冻结集合。
 *
 * @param snapshot - `sendToAgent` 预写的不可变快照
 * @returns 存活交集;`kbIds` 从 `kbs` 派生,保证两者一致
 */
export function filterLiveFrozenKnowledge(snapshot: FrozenTurnKnowledge): FrozenTurnKnowledge {
  const live = liveKnowledge()
  if (live === undefined) return emptyFrozenTurnKnowledge()
  const kbs = snapshot.kbs.filter((ref) => live.ids.has(ref.id))
  if (kbs.length === 0) return emptyFrozenTurnKnowledge()
  return Object.freeze({
    kbIds: Object.freeze(kbs.map((ref) => ref.id)),
    kbs: Object.freeze([...kbs]),
  })
}

/** `agent/inbox/claimed` 载荷里 agent 的窄视图(与 `turn-anchors.ts` 的取 id 方式一致)。 */
type ClaimedAgentRef = {
  id?: string
  session?: { id?: string; header?: { parentSession?: string } }
  cancel?: (cause: { kind: 'hook'; reason: string }) => void
}

export type KnowledgeClaimedPayload = { agent: ClaimedAgentRef; message: unknown }

/**
 * 本钩子消费的宿主 holder。全部可选:精简测试桩/第三方 Host 缺席时按无知识库处理,
 * 不把尚未接线的组合改成必填。
 */
export type KnowledgeClaimedContext = {
  huaanworkAttachments?: AttachmentMaps
  huaanworkSessionKnowledge?: Map<string, SessionKnowledgeMount>
  huaanworkPendingTurnKb?: Map<string, Map<string, FrozenTurnKnowledge>>
  huaanworkFrozenTurnKb?: Map<string, FrozenTurnKnowledge>
  huaanworkChildTurnKnowledge?: Map<string, ChildTurnKnowledge>
}

function hasKnowledgeToolsAttached(ctx: KnowledgeClaimedContext, sessionId: string): boolean {
  return KB_QUERY_TOOLS.some((name) => isAgentToolAttached(ctx.huaanworkAttachments, sessionId, name))
}

/** 按冻结集合空/非空同步 `KB_QUERY_TOOLS`;状态未变时不重复 refresh(与既有钩子同序)。 */
function syncKnowledgeAttachments(
  ctx: KnowledgeClaimedContext,
  sessionId: string,
  wantAttached: boolean,
): void {
  const attachments = ctx.huaanworkAttachments
  // 精简测试桩/第三方 Host 没有附件表:没有可同步的会话级工具差量。
  if (attachments === undefined) return
  if (hasKnowledgeToolsAttached(ctx, sessionId) === wantAttached) return
  if (wantAttached) attachAgentTools(attachments, sessionId, KB_QUERY_TOOLS)
  else detachAgentTools(attachments, sessionId, KB_QUERY_TOOLS)
  refreshAgentRestrict(ctx as never, sessionId)
}

/** 子会话判定:专属冻结上下文 / `session.header.parentSession` / 进程级父子登记任一命中。 */
function isChildSession(
  agent: ClaimedAgentRef,
  sessionId: string,
  ctx: KnowledgeClaimedContext,
): boolean {
  if (ctx.huaanworkChildTurnKnowledge?.has(sessionId) === true) return true
  const parent = agent.session?.header?.parentSession
  if (typeof parent === 'string' && parent.length > 0) return true
  return parentSessionOf(sessionId) !== undefined
}

/** 消费 `(sessionId, messageId)` 的预写快照;键不存在时返回 `undefined`(调用方回落默认挂载)。 */
function consumePendingKnowledge(
  ctx: KnowledgeClaimedContext,
  sessionId: string,
  messageId: string,
): FrozenTurnKnowledge | undefined {
  const bySession = ctx.huaanworkPendingTurnKb?.get(sessionId)
  if (bySession === undefined) return undefined
  const snapshot = bySession.get(messageId)
  if (snapshot === undefined) return undefined
  bySession.delete(messageId)
  if (bySession.size === 0) ctx.huaanworkPendingTurnKb?.delete(sessionId)
  return snapshot
}

/**
 * 生成 `agent/inbox/claimed` 的同步处理器(与 `makeResultPresentClaimed` 紧邻、
 * `{ global: true }` 注册)。
 *
 * @param ctx - Host 上下文;读取的知识库 holder 与 `sendToAgent` 写入的是同一实例
 * @returns 同步通知处理器;自身未预期异常经 `agent.cancel` 取消 driver
 */
export function makeKnowledgeAttachmentClaimed(ctx: KnowledgeClaimedContext) {
  return function noteKnowledgeTurnAttachments({ agent, message }: KnowledgeClaimedPayload): void {
    const sessionId = sessionIdOfAgentRef(agent)
    if (sessionId === undefined) return
    try {
      // ① 整理槽与发现槽:不写 pending/frozen;残留的 KB_QUERY_TOOLS 摘掉,`kb_org_*` / 发现白名单不动。
      if (isKbOrganizeSessionId(sessionId) || isSkillDiscoverySessionId(sessionId)) {
        syncKnowledgeAttachments(ctx, sessionId, false)
        return
      }
      // ② 子会话:附件与冻结上下文由 Task 4 的五类血缘管理。
      if (isChildSession(agent, sessionId, ctx)) return

      // ③ 父会话四分支。
      const boundary = turnBoundaryOf(message)
      // 非回合边界(mid-turn notice/context):保持当前冻结集与附件。
      if (boundary === undefined) return
      // goal 续轮:沿用上一回合冻结对象,不读可变默认表。
      if (boundary.kind === 'goal') return
      if (boundary.kind === 'invalid') {
        // 无 id 的真实用户消息:对知识库访问严格 fail closed,但不取消 driver。
        ctx.huaanworkPendingTurnKb?.delete(sessionId)
        ctx.huaanworkFrozenTurnKb?.set(sessionId, EMPTY_FROZEN_TURN_KNOWLEDGE)
        syncKnowledgeAttachments(ctx, sessionId, false)
        return
      }

      const snapshot = consumePendingKnowledge(ctx, sessionId, boundary.id)
      const frozen = snapshot === undefined
        // 无快照的直调 followup 测试路径:回落当前默认挂载并现场采样。
        ? sampleFrozenTurnKnowledge(ctx.huaanworkSessionKnowledge?.get(sessionId)?.kbIds ?? [])
        : filterLiveFrozenKnowledge(snapshot)
      ctx.huaanworkFrozenTurnKb?.set(sessionId, frozen)
      syncKnowledgeAttachments(ctx, sessionId, frozen.kbIds.length > 0)
    } catch {
      agent.cancel?.({ kind: 'hook', reason: 'knowledge-attachment-sync-failed' })
    }
  }
}
