/**
 * 回合级知识库 system-prompt 上下文(M1-3 Task 4;规格 §9.2)。
 *
 * 上游 `systemPrompt.context` 在每步 `refreshContext()` 时重算 `text` 回调,所以本
 * 插件只读取已经采样的冻结对象:子会话优先命中 `huaanworkChildTurnKnowledge`,
 * 否则沿父链上溯到根会话读 `huaanworkFrozenTurnKb`。回合中改名/删库都不会改变
 * 本回合已写入的库名。
 *
 * 三条硬约束:
 * - 整理槽(`huaanwork-kb-org-*`)永远返回空串:它的提示词由整理执行器独占;
 * - 无 agent(诊断组装)或冻结集为空时返回空串,不输出残缺说明;
 * - `interpolate: false` 让库名里的 `{{...}}` 保持字面量。
 *
 * 不 import `knowledge/host-ref.ts`:提示词只消费 holder,不触发任何宿主检索。
 */
import { sessionIdOfAgentRef } from '@huaanwork/policy/channels'

import { sessionChainOf } from '../huaanwork-host/child-sessions.ts'
import type { ChildTurnKnowledge, FrozenTurnKnowledge } from '../huaanwork-host/knowledge/freeze.ts'
import { isKbOrganizeSessionId } from '../huaanwork-host/knowledge/session-ids.ts'
import { isSkillDiscoverySessionId } from '../huaanwork-host/skill-discovery/session-ids.ts'

/** 注册到上游 systemPrompt 的上下文名(与 `huaanwork:thinking-language` 同命名空间)。 */
export const KNOWLEDGE_PROMPT_NAME = 'huaanwork:knowledge-context'

/**
 * 上下文排序位置:在 `CONTEXT_ORDERS.WORKING_DIRECTORY = 100` 之前,
 * 也避开整理槽 setup 使用的 `40`。
 */
export const KNOWLEDGE_PROMPT_ORDER = 90

/** 提示词消费的 holder 面;全部可缺席(精简测试桩/第三方 Host 按无知识库处理)。 */
export type KnowledgePromptHolders = {
  readonly huaanworkChildTurnKnowledge?: Map<string, ChildTurnKnowledge>
  readonly huaanworkFrozenTurnKb?: Map<string, FrozenTurnKnowledge>
}

/** `systemPrompt.context` 的 text 入口上下文;只取 `agent`。 */
export type KnowledgePromptAssemblyContext = {
  readonly agent?: { readonly id?: string; readonly session?: { readonly id?: string } }
}

export type KnowledgePromptContext = KnowledgePromptHolders & {
  systemPrompt: {
    context(entry: {
      name: string
      order: number
      text: string | ((context: KnowledgePromptAssemblyContext) => string)
      interpolate?: boolean
      required?: boolean
    }): unknown
  }
}

/**
 * 解析会话本回合的冻结知识库:子会话条目优先,否则沿父链上溯到根会话的冻结表。
 *
 * @param holders - 插件 ctx 上的两个 holder
 * @param sessionId - 当前回合的会话 id
 * @returns 冻结集合;父链与根都没有条目时 `undefined`
 */
export function resolveFrozenKnowledgeForSession(
  holders: KnowledgePromptHolders,
  sessionId: string,
): FrozenTurnKnowledge | undefined {
  const direct = holders.huaanworkChildTurnKnowledge?.get(sessionId)
  if (direct !== undefined) return direct.knowledge

  const chain = sessionChainOf(sessionId)
  for (let index = 1; index < chain.length; index += 1) {
    const hop = chain[index]
    if (hop === undefined) continue
    const entry = holders.huaanworkChildTurnKnowledge?.get(hop)
    if (entry !== undefined) return entry.knowledge
  }
  const root = chain[chain.length - 1] ?? sessionId
  return holders.huaanworkFrozenTurnKb?.get(root)
}

/**
 * 计算一次 systemPrompt 组装的上下文正文。
 *
 * @param holders - 插件 ctx 上的两个 holder
 * @param sessionId - `context.agent` 解析出的会话 id
 * @returns 空串(无 agent / 整理槽 / 空冻结集)或库名+id+引用规范
 */
export function knowledgePromptText(
  holders: KnowledgePromptHolders,
  sessionId: string | undefined,
): string {
  if (sessionId === undefined || sessionId.length === 0) return ''
  if (isKbOrganizeSessionId(sessionId) || isSkillDiscoverySessionId(sessionId)) return ''
  const knowledge = resolveFrozenKnowledgeForSession(holders, sessionId)
  if (knowledge === undefined || knowledge.kbIds.length === 0) return ''

  const lines = [
    '本回合已挂载以下知识库（只读检索）：',
    ...knowledge.kbs.map((kb, index) => `${String(index + 1)}. ${kb.name}（id: ${kb.id}）`),
    '',
    '需要事实依据时，先调用 kb_search 在本回合挂载的库内检索，再依据命中内容作答。',
    '引用时写明知识库名称与文档路径；只引用检索结果中出现的内容，不得编造。',
  ]
  return lines.join('\n')
}

export const name = 'huaanwork-knowledge-prompt'
export const inject = ['systemPrompt']

export function apply(ctx: KnowledgePromptContext): void {
  ctx.systemPrompt.context({
    name: KNOWLEDGE_PROMPT_NAME,
    order: KNOWLEDGE_PROMPT_ORDER,
    required: true,
    interpolate: false,
    // 回调而非静态字符串:agent.ts 每步 refreshContext() 都重算。
    text: (context) => knowledgePromptText(ctx, sessionIdOfAgentRef(context.agent)),
  })
}
