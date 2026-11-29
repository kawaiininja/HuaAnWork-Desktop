/**
 * 回合冻结的知识库快照（M1-3 Task 1 叶子模块；规格 §9.2）。
 *
 * 采样只发生在回合边界或 `sendToAgent` 预写时：从当次 `KnowledgeHost` 读取仍存活
 * 库的 id 与 name，写入下面的对象后不再回查。回合中改名、删库都不改这份对象里的
 * 名称；删库只影响下一次边界的存活交集，以及工具执行时的跳过/拒读。
 */

/** 一个已采样知识库的身份：`id` 用于过滤存活库，`name` 用于提示词/引用展示。 */
export type FrozenKbRef = {
  readonly id: string
  readonly name: string
}

/** 一次回合冻结的知识库集合（父会话 `huaanworkFrozenTurnKb` / pending 快照共用）。 */
export type FrozenTurnKnowledge = {
  readonly kbIds: readonly string[]
  readonly kbs: readonly FrozenKbRef[]
}

/**
 * 子会话专属冻结上下文（规格 §9.2）：携带根会话 id 与本次派发 followupId
 * （兼容 `exactOptionalPropertyTypes` 与可选的 `TeamMemberDispatchInput.clientMessageId`），
 * 不依赖尚未触发的父 claimed/turnAnchors。
 */
export type ChildTurnKnowledge = {
  readonly rootSessionId: string
  readonly clientMessageId: string | undefined
  readonly knowledge: FrozenTurnKnowledge
}
