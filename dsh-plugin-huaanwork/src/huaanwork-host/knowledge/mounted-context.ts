/**
 * 冻结知识库的回合归属解析（M1-3 Task 3；规格 §9.2）。
 *
 * 单独成叶模块：`huaanwork-guardrails/skills.ts` 的动态工具白名单只需读这三个 holder。
 * 若改从 `query-tools.ts` 取用，会把 `session-store.ts`（引用落盘）一并拖进守卫层的
 * 模块图，形成 `sessions.ts → skills.ts → query-tools.ts → session-store.ts → sessions.ts`
 * 的运行时环——环里的会话模块会在 mock/求值阶段提前拿到尚未完成的依赖。
 */
import { sessionChainOf } from '../child-sessions.ts'
import type { TurnAnchorStore } from '../turn-anchors.ts'
import type { ChildTurnKnowledge, FrozenKbRef, FrozenTurnKnowledge } from './freeze.ts'

/** 没有冻结集时的只读空快照：工具层据此 fail closed，不把「无回合」当成可检索。 */
export const EMPTY_MOUNTED_KNOWLEDGE: FrozenTurnKnowledge = Object.freeze({
  kbIds: Object.freeze([]) as readonly string[],
  kbs: Object.freeze([]) as readonly FrozenKbRef[],
})

/** 会话侧解析用的 holder 集：全部可选，精简测试桩/B 面缺席时按无知识库处理。 */
export type KnowledgeQueryHolders = {
  readonly huaanworkFrozenTurnKb?: Map<string, FrozenTurnKnowledge>
  readonly huaanworkChildTurnKnowledge?: Map<string, ChildTurnKnowledge>
  readonly huaanworkTurnAnchors?: Pick<TurnAnchorStore, 'current'>
}

/** 一次工具执行归属的知识库上下文：根会话 + 本次 `followupId` + 冻结集合。 */
export type MountedKnowledgeContext = {
  readonly rootSessionId: string
  readonly clientMessageId: string | undefined
  readonly knowledge: FrozenTurnKnowledge
}

function mountedFromChild(entry: ChildTurnKnowledge): MountedKnowledgeContext {
  // 子会话命中即直接采用本次派发的快照：绝不回查尚未更新的父 `turnAnchors`。
  return {
    rootSessionId: entry.rootSessionId,
    clientMessageId: entry.clientMessageId,
    knowledge: entry.knowledge,
  }
}

/**
 * 解析工具执行所属的根会话、本次 `clientMessageId` 与冻结知识库集合。
 *
 * 顺序（规格 §9.2）：
 * 1. `huaanworkChildTurnKnowledge.get(sessionId)` 命中：直接返回该次派发快照；
 * 2. 否则沿 `sessionChainOf`（带环保护、深度上限 8）逐跳上溯，每一跳先查
 *    `huaanworkChildTurnKnowledge`，命中同样直接返回；
 * 3. 走到没有父会话的根：读 `huaanworkFrozenTurnKb` 与 `huaanworkTurnAnchors.current(root)`。
 *
 * @param ctx - 承载三个 holder 的上下文（工具桥接对象或 Host ctx）
 * @param sessionId - 执行工具的会话（可能是任意深度的子会话）
 * @returns 归属上下文；根没有冻结集时 `knowledge` 为空快照
 */
export function resolveMountedKnowledgeContext(
  ctx: KnowledgeQueryHolders,
  sessionId: string,
): MountedKnowledgeContext {
  const direct = ctx.huaanworkChildTurnKnowledge?.get(sessionId)
  if (direct !== undefined) return mountedFromChild(direct)

  let rootSessionId = sessionId
  for (const hop of sessionChainOf(sessionId)) {
    rootSessionId = hop
    if (hop === sessionId) continue
    const entry = ctx.huaanworkChildTurnKnowledge?.get(hop)
    if (entry !== undefined) return mountedFromChild(entry)
  }

  return {
    rootSessionId,
    clientMessageId: ctx.huaanworkTurnAnchors?.current(rootSessionId)?.clientMessageId,
    knowledge: ctx.huaanworkFrozenTurnKb?.get(rootSessionId) ?? EMPTY_MOUNTED_KNOWLEDGE,
  }
}
