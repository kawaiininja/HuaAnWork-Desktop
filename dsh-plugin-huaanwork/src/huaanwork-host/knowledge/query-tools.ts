/**
 * 知识库四条只读检索工具（M1-3 Task 3；规格 §9.2）。
 *
 * 工具全局注册（与 `org-tools.ts` / `result-artifact-tools.ts` 相同的 `defineTool`
 * 模式），可见性/执行权由本回合冻结集附件与 `policy.ts` 的附着判定共同约束：
 * - `kb_list_docs({ kbId?, query?, limit? })`：按冻结集顺序列文档，合并后截断到 `limit`；
 * - `kb_search({ query, kbIds?, topK? })`：只在冻结集内检索，多库按 §7.2 倒数排名归并；
 * - `kb_read_chunk({ kbId, docId, ordinal, window? })`：`window` 是半径（缺省 1、最多 5）；
 * - `kb_read_wiki({ kbId, path? })`：读 `wiki/` 内 Markdown（缺省 `INDEX.md`）。
 *
 * 回合归属解析（`resolveMountedKnowledgeContext`）优先 `huaanworkChildTurnKnowledge`，
 * 未命中再沿 `sessionChainOf` 多跳上溯到根会话；绝不把一次 `parentSessionOf` 当作根，
 * 也不在子会话命中时回查尚未更新的 `turnAnchors`。
 *
 * 执行时一律经 `getKnowledgeHost()` 取当前宿主，不捕获 knowledge effect 的局部实例；
 * 某个库在回合途中被删时，搜索跳过该库、定向读返回 `knowledge-base-removed` 错误对象，
 * 都不中断回合。写入引用只在 `clientMessageId` 存在时发生（父/子会话都归到根会话文件）。
 */
import { defineTool } from '@deepseek-ai/dsh-tools'
import { sessionIdOfAgentRef } from '@huaanwork/policy/channels'

import { isAgentToolAttached, type AttachmentMaps } from '../../huaanwork-guardrails/agent-attachments.ts'
import type { RpcEvent } from '../../client-huaanwork/rpc-types.ts'
import { sessionChainOf } from '../child-sessions.ts'
import type { TurnAnchorStore } from '../turn-anchors.ts'
import type { ChildTurnKnowledge, FrozenKbRef, FrozenTurnKnowledge } from './freeze.ts'
import type { KnowledgeHost, KnowledgeSearchHit } from './host.ts'
import { getKnowledgeHost } from './host-ref.ts'
import {
  appendSessionCitation,
  SESSION_CITATION_EXCERPT_MAX_CHARS,
} from './session-store.ts'
import type {
  KnowledgeChunkCitation,
  KnowledgeCitation,
  KnowledgeCitationSearchMode,
  KnowledgeWikiCitation,
} from './session-store.ts'
import type { KbQueryToolName } from './tool-names.ts'
import type { ChunkLocator, DocumentRecordSummary, ListDocsFilter } from './types.ts'

/** 文档清单默认/最大条数（规格 §7.2）。 */
export const KB_LIST_DOCS_DEFAULT_LIMIT = 50
export const KB_LIST_DOCS_MAX_LIMIT = 200
/** 检索默认/最大返回条数（规格 §7.2）。 */
export const KB_SEARCH_DEFAULT_TOP_K = 8
export const KB_SEARCH_MAX_TOP_K = 20
/** 切片段落窗口半径默认/最大值（规格 §9.2「默认前后各 1，最多 5」）。 */
export const KB_READ_CHUNK_DEFAULT_WINDOW = 1
export const KB_READ_CHUNK_MAX_WINDOW = 5
/** Wiki 读取缺省路径（规格 §9.2）。 */
export const KB_READ_WIKI_DEFAULT_PATH = 'INDEX.md'

/** 没有冻结集时的只读空快照：工具层据此 fail closed，不把「无回合」当成可检索。 */
const EMPTY_MOUNTED_KNOWLEDGE: FrozenTurnKnowledge = Object.freeze({
  kbIds: Object.freeze([]) as readonly string[],
  kbs: Object.freeze([]) as readonly FrozenKbRef[],
})

/** `knowledge/citation` 推送载荷（该成员在 Task 5 并入 `RpcEvent`，形状保持一致）。 */
export type KnowledgeCitationEvent = {
  readonly event: 'knowledge/citation'
  readonly sessionId: string
  readonly citation: KnowledgeCitation
}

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

type ToolExec = { readonly agent?: unknown; readonly callId?: string }

type KnowledgeQueryToolContext = KnowledgeQueryHolders & {
  tools?: { register(definition: unknown): () => void }
  huaanworkProfileDir?: string
  /** 会话级附件表：执行侧再判一次 `kb_*` 已挂载（纵深防御，policy 是第一道）。 */
  huaanworkAttachments?: AttachmentMaps
  huaanworkEmit?: (event: RpcEvent) => void
  /** Host 根上下文；holder 已显式透传，不在执行期假设原型链可见性。 */
  root?: unknown
}

type KnowledgeQueryContext = MountedKnowledgeContext & {
  readonly sessionId: string
  readonly host: KnowledgeHost
  readonly profileDir: string
  readonly emit: KnowledgeQueryToolContext['huaanworkEmit']
}

const TEXT_OUTPUT = {
  schema: {
    type: 'object' as const,
    additionalProperties: false,
    properties: { text: { type: 'string' as const, required: true as const } },
  },
  render(_args: unknown, value: { text: string }) {
    return [{ type: 'text' as const, text: value.text }]
  },
}

function jsonText(value: unknown): { text: string } {
  return { text: JSON.stringify(value) }
}

function argsInvalid(key: string): never {
  throw new Error(`knowledge-query-args-invalid: ${key}`)
}

function requiredStringArg(value: unknown, key: string): string {
  if (typeof value !== 'string' || value.trim() === '') argsInvalid(key)
  return value
}

function optionalStringArg(value: unknown, key: string): string | undefined {
  if (value === undefined) return undefined
  if (typeof value !== 'string' || value.trim() === '') argsInvalid(key)
  return value
}

function requiredNumberArg(value: unknown, key: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) argsInvalid(key)
  return Math.trunc(value)
}

function stringArrayArg(value: unknown, key: string): string[] {
  if (value === undefined) return []
  if (!Array.isArray(value)) argsInvalid(key)
  const items: string[] = []
  for (const item of value) {
    if (typeof item !== 'string' || item.trim() === '') argsInvalid(key)
    if (!items.includes(item)) items.push(item)
  }
  return items
}

function clampIntegerArg(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  return Math.min(max, Math.max(min, Math.trunc(value)))
}

function excerptOf(content: string): string {
  return content.length <= SESSION_CITATION_EXCERPT_MAX_CHARS
    ? content
    : content.slice(0, SESSION_CITATION_EXCERPT_MAX_CHARS)
}

/** 工具执行入口：会话 id、附件、宿主、profileDir 与归属上下文一次解析，任一缺失都 fail closed。 */
function requireQueryContext(
  ctx: KnowledgeQueryToolContext,
  toolName: KbQueryToolName,
  exec: ToolExec,
): KnowledgeQueryContext {
  const sessionId = sessionIdOfAgentRef(
    exec.agent as { id?: string; session?: { id?: string } } | undefined,
  )
  if (sessionId === undefined) throw new Error('knowledge-query-session-required')
  if (
    ctx.huaanworkAttachments !== undefined
    && !isAgentToolAttached(ctx.huaanworkAttachments, sessionId, toolName)
  ) {
    throw new Error(`knowledge-query-not-attached: ${toolName}`)
  }
  const host = getKnowledgeHost()
  if (host === undefined) throw new Error('knowledge-base-unavailable')
  const profileDir = ctx.huaanworkProfileDir
  if (profileDir === undefined || profileDir.length === 0) {
    throw new Error('knowledge-query-context-missing')
  }
  const mounted = resolveMountedKnowledgeContext(ctx, sessionId)
  if (mounted.knowledge.kbIds.length === 0) throw new Error('knowledge-query-not-mounted')
  return { ...mounted, sessionId, host, profileDir, emit: ctx.huaanworkEmit }
}

/** 引用归属：子会话（工具执行会话 ≠ 根会话）才带 `childSessionId`。 */
function childSessionRef(ctx: KnowledgeQueryContext): { childSessionId?: string } {
  return ctx.sessionId === ctx.rootSessionId ? {} : { childSessionId: ctx.sessionId }
}

function emitCitation(
  emit: KnowledgeQueryToolContext['huaanworkEmit'],
  sessionId: string,
  citation: KnowledgeCitation,
): void {
  if (emit === undefined) return
  // `knowledge/citation` 在 Task 5 并入 `RpcEvent`；当前两处运行时形状一致，
  // 这里只做一次窄化，避免 Task 3 提前改客户端事件联合（不在本任务提交清单内）。
  const push = emit as unknown as (event: KnowledgeCitationEvent) => void
  push({ event: 'knowledge/citation', sessionId, citation })
}

/** 追加切片引用并按根会话推送；`clientMessageId` 缺席（无回合锚）时只返回结果、不落盘不推送。 */
async function recordChunkCitation(
  ctx: KnowledgeQueryContext,
  input: {
    readonly kbId: string
    readonly kbName: string
    readonly docId: string
    readonly relPath: string
    readonly sha256: string
    readonly extractConfigHash: string
    readonly ordinal: number
    readonly locator: ChunkLocator
    readonly excerpt: string
    readonly searchMode: KnowledgeCitationSearchMode
    readonly stale: boolean
    readonly sourceUnavailable: boolean
  },
): Promise<void> {
  const clientMessageId = ctx.clientMessageId
  if (clientMessageId === undefined) return
  const citation: KnowledgeChunkCitation = {
    kind: 'chunk',
    clientMessageId,
    ...childSessionRef(ctx),
    kbId: input.kbId,
    kbName: input.kbName,
    docId: input.docId,
    relPath: input.relPath,
    sha256: input.sha256,
    extractConfigHash: input.extractConfigHash,
    ordinal: input.ordinal,
    locator: input.locator,
    excerpt: excerptOf(input.excerpt),
    searchMode: input.searchMode,
    stale: input.stale,
    sourceUnavailable: input.sourceUnavailable,
  }
  await appendSessionCitation(ctx.profileDir, ctx.rootSessionId, citation)
  emitCitation(ctx.emit, ctx.rootSessionId, citation)
}

/** 追加 Wiki 引用并按根会话推送；同样只在 `clientMessageId` 存在时发生。 */
async function recordWikiCitation(
  ctx: KnowledgeQueryContext,
  input: {
    readonly kbId: string
    readonly kbName: string
    readonly wikiPath: string
    readonly wikiSha256: string
    readonly title: string | undefined
    readonly excerpt: string
    readonly sourceUnavailable: boolean
  },
): Promise<void> {
  const clientMessageId = ctx.clientMessageId
  if (clientMessageId === undefined) return
  const citation: KnowledgeWikiCitation = {
    kind: 'wiki',
    clientMessageId,
    ...childSessionRef(ctx),
    kbId: input.kbId,
    kbName: input.kbName,
    wikiPath: input.wikiPath,
    wikiSha256: input.wikiSha256,
    ...(input.title === undefined ? {} : { title: input.title }),
    excerpt: excerptOf(input.excerpt),
    sourceUnavailable: input.sourceUnavailable,
  }
  await appendSessionCitation(ctx.profileDir, ctx.rootSessionId, citation)
  emitCitation(ctx.emit, ctx.rootSessionId, citation)
}

interface ListDocsEntry {
  readonly kbId: string
  readonly kbName: string
  readonly docId: string
  readonly relPath: string
  readonly status: DocumentRecordSummary['status']
  readonly wikiNotePath: string | null
  readonly chunkCount: number
}

function listDocsEntry(kbId: string, kbName: string, doc: DocumentRecordSummary): ListDocsEntry {
  return {
    kbId,
    kbName,
    docId: doc.docId,
    relPath: doc.relPath,
    status: doc.status,
    wikiNotePath: doc.wikiNotePath,
    chunkCount: doc.chunkCount,
  }
}

/**
 * `kb_list_docs`：省略 `kbId` 时按冻结集顺序逐库列出并合并截断到 `limit`；
 * 途中删除的库跳过。指定 `kbId` 不在冻结集或已删：返回 `knowledge-base-removed`。
 */
async function executeListDocs(
  ctx: KnowledgeQueryToolContext,
  args: { kbId?: unknown; query?: unknown; limit?: unknown },
  exec: ToolExec,
): Promise<{ text: string }> {
  const query = requireQueryContext(ctx, 'kb_list_docs', exec)
  const limit = clampIntegerArg(args.limit, KB_LIST_DOCS_DEFAULT_LIMIT, 1, KB_LIST_DOCS_MAX_LIMIT)
  const kbId = optionalStringArg(args.kbId, 'kbId')
  const pathQuery = optionalStringArg(args.query, 'query')
  const baseFilter: ListDocsFilter = {
    ...(pathQuery === undefined ? {} : { pathQuery: pathQuery.trim() }),
  }

  if (kbId !== undefined) {
    if (!query.knowledge.kbIds.includes(kbId) || query.host.get(kbId) === undefined) {
      return jsonText({ error: 'knowledge-base-removed', kbId })
    }
    try {
      const page = await query.host.listDocs(kbId, { ...baseFilter, limit })
      const kbName = query.host.get(kbId)?.name ?? kbId
      return jsonText({
        kbId,
        limit,
        truncated: page.total > page.docs.length,
        kbs: [{ kbId, kbName, total: page.total, returned: page.docs.length }],
        docs: page.docs.map(doc => listDocsEntry(kbId, kbName, doc)),
      })
    } catch {
      // 竞争窗口内被删：与未挂载同一稳定错误对象，不中断回合。
      return jsonText({ error: 'knowledge-base-removed', kbId })
    }
  }

  const docs: ListDocsEntry[] = []
  const kbs: Array<{ kbId: string; kbName: string; total: number; returned: number }> = []
  let remaining = limit
  let truncated = false
  for (const ref of query.knowledge.kbs) {
    if (remaining <= 0) {
      truncated = true
      break
    }
    const record = query.host.get(ref.id)
    if (record === undefined) continue
    try {
      const page = await query.host.listDocs(ref.id, { ...baseFilter, limit: remaining })
      for (const doc of page.docs) docs.push(listDocsEntry(ref.id, record.name, doc))
      kbs.push({ kbId: ref.id, kbName: record.name, total: page.total, returned: page.docs.length })
      remaining -= page.docs.length
      if (page.total > page.docs.length) truncated = true
    } catch {
      // 途中删除/中止的库只跳过，其余库与已列文档照常返回。
      continue
    }
  }
  return jsonText({ limit, truncated, kbs, docs })
}

/**
 * `kb_search`：`kbIds` 先与冻结集求交，交为空不查库；多库归并交给
 * `KnowledgeHost.search`（§7.2 倒数排名）。命中逐条追加引用并推送。
 */
async function executeSearch(
  ctx: KnowledgeQueryToolContext,
  args: { query?: unknown; kbIds?: unknown; topK?: unknown },
  exec: ToolExec,
): Promise<{ text: string }> {
  const query = requireQueryContext(ctx, 'kb_search', exec)
  const text = requiredStringArg(args.query, 'query').trim()
  if (text === '') argsInvalid('query')
  const topK = clampIntegerArg(args.topK, KB_SEARCH_DEFAULT_TOP_K, 1, KB_SEARCH_MAX_TOP_K)
  const requested = args.kbIds === undefined
    ? [...query.knowledge.kbIds]
    : stringArrayArg(args.kbIds, 'kbIds')
  const frozen = new Set(query.knowledge.kbIds)
  const skippedKbIds: string[] = []
  const targets: string[] = []
  for (const kbId of requested) {
    if (frozen.has(kbId)) targets.push(kbId)
    else if (!skippedKbIds.includes(kbId)) skippedKbIds.push(kbId)
  }
  if (targets.length === 0) return jsonText({ query: text, topK, results: [], skippedKbIds })

  const live = query.host.getRegisteredKnowledgeBaseIds()
  const searchIds: string[] = []
  for (const kbId of targets) {
    if (live.has(kbId)) searchIds.push(kbId)
    else if (!skippedKbIds.includes(kbId)) skippedKbIds.push(kbId)
  }
  if (searchIds.length === 0) return jsonText({ query: text, topK, results: [], skippedKbIds })

  const hits: readonly KnowledgeSearchHit[] = await query.host.search({
    kbIds: searchIds,
    query: text,
    topK,
  })
  const hitKbIds = new Set(hits.map(hit => hit.kbId))
  for (const kbId of searchIds) {
    if (!hitKbIds.has(kbId) && query.host.get(kbId) === undefined && !skippedKbIds.includes(kbId)) {
      skippedKbIds.push(kbId)
    }
  }

  for (const hit of hits) {
    await recordChunkCitation(query, {
      kbId: hit.kbId,
      kbName: hit.kbName,
      docId: hit.docId,
      relPath: hit.relPath,
      sha256: hit.sha256,
      extractConfigHash: hit.extractConfigHash,
      ordinal: hit.ordinal,
      locator: hit.locator,
      excerpt: hit.excerpt,
      searchMode: hit.searchMode,
      stale: hit.stale,
      sourceUnavailable: hit.sourceUnavailable,
    })
  }

  return jsonText({
    query: text,
    topK,
    skippedKbIds,
    results: hits.map(hit => ({
      kbId: hit.kbId,
      kbName: hit.kbName,
      docId: hit.docId,
      relPath: hit.relPath,
      sha256: hit.sha256,
      extractConfigHash: hit.extractConfigHash,
      ordinal: hit.ordinal,
      headingPath: hit.headingPath,
      locator: hit.locator,
      excerpt: hit.excerpt,
      score: hit.score,
      searchMode: hit.searchMode,
      stale: hit.stale,
      sourceUnavailable: hit.sourceUnavailable,
    })),
  })
}

/**
 * `kb_read_chunk`：`window` 是半径（缺省 1、钳制 [0, 5]）。
 * `host.getChunk` 的 `kb-removed` 映射为 `knowledge-base-removed`，`chunk-missing` /
 * `version-mismatch` 原样映射为错误对象；都不抛错、不中断回合。
 */
async function executeReadChunk(
  ctx: KnowledgeQueryToolContext,
  args: { kbId?: unknown; docId?: unknown; ordinal?: unknown; window?: unknown },
  exec: ToolExec,
): Promise<{ text: string }> {
  const query = requireQueryContext(ctx, 'kb_read_chunk', exec)
  const kbId = requiredStringArg(args.kbId, 'kbId')
  const docId = requiredStringArg(args.docId, 'docId')
  const ordinal = requiredNumberArg(args.ordinal, 'ordinal')
  const radius = clampIntegerArg(args.window, KB_READ_CHUNK_DEFAULT_WINDOW, 0, KB_READ_CHUNK_MAX_WINDOW)

  if (!query.knowledge.kbIds.includes(kbId) || query.host.get(kbId) === undefined) {
    return jsonText({ error: 'knowledge-base-removed', kbId })
  }

  let result
  try {
    result = await query.host.getChunk({ kbId, docId, ordinal, window: radius })
  } catch (error) {
    return jsonText({
      error: 'chunk-missing',
      kbId,
      docId,
      detail: error instanceof Error ? error.message : String(error),
    })
  }
  if (result.status !== 'ok') {
    if (result.status === 'kb-removed') return jsonText({ error: 'knowledge-base-removed', kbId })
    return jsonText({
      error: result.status,
      kbId,
      docId,
      ...(result.currentSha256 === undefined ? {} : { currentSha256: result.currentSha256 }),
      ...(result.currentExtractConfigHash === undefined
        ? {}
        : { currentExtractConfigHash: result.currentExtractConfigHash }),
    })
  }

  const target = result.chunks.find(chunk => chunk.ordinal === result.targetOrdinal)
  if (target !== undefined) {
    await recordChunkCitation(query, {
      kbId: result.kbId,
      kbName: result.kbName,
      docId: result.docId,
      relPath: result.relPath,
      sha256: result.sha256,
      extractConfigHash: result.extractConfigHash,
      ordinal: target.ordinal,
      locator: target.locator,
      excerpt: target.content,
      searchMode: 'chunk',
      stale: result.stale,
      sourceUnavailable: result.sourceUnavailable,
    })
  }

  return jsonText({
    kbId: result.kbId,
    kbName: result.kbName,
    docId: result.docId,
    relPath: result.relPath,
    sha256: result.sha256,
    extractConfigHash: result.extractConfigHash,
    stale: result.stale,
    sourceUnavailable: result.sourceUnavailable,
    targetOrdinal: result.targetOrdinal,
    window: radius,
    chunks: result.chunks.map(chunk => ({
      chunkId: chunk.chunkId,
      ordinal: chunk.ordinal,
      headingPath: chunk.headingPath,
      locator: chunk.locator,
      content: chunk.content,
    })),
  })
}

/**
 * `kb_read_wiki`：缺省 `INDEX.md`。穿越/符号链接/超限/`wiki-reset-pending` 都只返回
 * 错误对象；`expectedSha256` 不一致返回 `version-mismatch` 且绝不回传新正文。
 */
async function executeReadWiki(
  ctx: KnowledgeQueryToolContext,
  args: { kbId?: unknown; path?: unknown; expectedSha256?: unknown },
  exec: ToolExec,
): Promise<{ text: string }> {
  const query = requireQueryContext(ctx, 'kb_read_wiki', exec)
  const kbId = requiredStringArg(args.kbId, 'kbId')
  const path = optionalStringArg(args.path, 'path') ?? KB_READ_WIKI_DEFAULT_PATH
  const expectedSha256 = optionalStringArg(args.expectedSha256, 'expectedSha256')

  if (!query.knowledge.kbIds.includes(kbId) || query.host.get(kbId) === undefined) {
    return jsonText({ error: 'knowledge-base-removed', kbId })
  }

  const result = await query.host.readWikiFile({
    kbId,
    path,
    ...(expectedSha256 === undefined ? {} : { expectedSha256 }),
  })
  switch (result.status) {
    case 'ok':
      await recordWikiCitation(query, {
        kbId: result.kbId,
        kbName: result.kbName,
        wikiPath: result.path,
        wikiSha256: result.wikiSha256,
        title: result.title,
        excerpt: result.body,
        sourceUnavailable: result.sourceUnavailable,
      })
      return jsonText({
        kbId: result.kbId,
        kbName: result.kbName,
        path: result.path,
        body: result.body,
        wikiSha256: result.wikiSha256,
        ...(result.title === undefined ? {} : { title: result.title }),
        sourceUnavailable: result.sourceUnavailable,
      })
    case 'version-mismatch':
      // 键名与 Task 5 路由一致（`versionMismatch: true`），同时保留稳定错误码；
      // 绝不回传新正文，调用方回落历史摘录。
      return jsonText({
        error: 'version-mismatch',
        versionMismatch: true,
        kbId: result.kbId,
        path: result.path,
        wikiSha256: result.wikiSha256,
        sourceUnavailable: result.sourceUnavailable,
      })
    case 'kb-removed':
      return jsonText({ error: 'knowledge-base-removed', kbId: result.kbId })
    default: {
      return jsonText({
        error: result.status,
        kbId: result.kbId,
        path: result.path,
        ...(result.status === 'wiki-reset-pending'
          ? {}
          : { sourceUnavailable: result.sourceUnavailable }),
      })
    }
  }
}

function listDocsTool(ctx: KnowledgeQueryToolContext) {
  return defineTool({
    name: 'kb_list_docs',
    description: [
      '列出本回合已挂载知识库的文档清单、索引状态与知识视图路径。',
      '- 省略 kbId 时按挂载顺序列出全部库，合并后最多返回 limit 条；',
      '- query 只按文件路径子串过滤；动态文档数只以本工具结果为准。',
    ].join('\n'),
    parameters: {
      kbId: { type: 'string', description: '可选：只列某一个已挂载知识库' },
      query: { type: 'string', description: '可选：按文件路径子串过滤' },
      limit: { type: 'number', description: '最多返回的文档数，缺省 50、最多 200' },
    },
    output: TEXT_OUTPUT,
    async execute(args: { kbId?: string; query?: string; limit?: number }, exec: unknown) {
      return await executeListDocs(ctx, args, exec as ToolExec)
    },
  })
}

function searchTool(ctx: KnowledgeQueryToolContext) {
  return defineTool({
    name: 'kb_search',
    description: [
      '在本回合已挂载知识库内做全文检索。',
      '- kbIds 可收窄到其中几个库；不在本回合冻结名单内的库不会被检索；',
      '- 返回摘要、定位与版本指纹；回答时请据此署名来源。',
    ].join('\n'),
    parameters: {
      query: { type: 'string', required: true, description: '检索词或短语' },
      kbIds: {
        type: 'array',
        items: { type: 'string' },
        description: '可选：只在列出的已挂载知识库中检索',
      },
      topK: { type: 'number', description: '返回条数，缺省 8、最多 20' },
    },
    output: TEXT_OUTPUT,
    async execute(args: { query: string; kbIds?: string[]; topK?: number }, exec: unknown) {
      return await executeSearch(ctx, args, exec as ToolExec)
    },
  })
}

function readChunkTool(ctx: KnowledgeQueryToolContext) {
  return defineTool({
    name: 'kb_read_chunk',
    description: [
      '读取一份文档的命中切片及其相邻上下文（按 ordinal 升序）。',
      '- window 是目标片前后各取的片数（半径），缺省 1、最多 5；',
      '- 返回 sha256 与 extractConfigHash，用于后续引用定位。',
    ].join('\n'),
    parameters: {
      kbId: { type: 'string', required: true, description: '已挂载知识库 id' },
      docId: { type: 'string', required: true, description: '文档 id' },
      ordinal: { type: 'number', required: true, description: '目标切片序号（从 0 起）' },
      window: { type: 'number', description: '相邻片半径，缺省 1、最多 5' },
    },
    output: TEXT_OUTPUT,
    async execute(
      args: { kbId: string; docId: string; ordinal: number; window?: number },
      exec: unknown,
    ) {
      return await executeReadChunk(ctx, args, exec as ToolExec)
    },
  })
}

function readWikiTool(ctx: KnowledgeQueryToolContext) {
  return defineTool({
    name: 'kb_read_wiki',
    description: [
      '读取知识库知识视图（wiki/）内的一份 Markdown。',
      '- path 缺省 INDEX.md，必须是库内相对路径；',
      '- 返回正文、title 与 wikiSha256；拒绝路径穿越与符号链接。',
    ].join('\n'),
    parameters: {
      kbId: { type: 'string', required: true, description: '已挂载知识库 id' },
      path: { type: 'string', description: '库内相对路径，缺省 INDEX.md' },
      expectedSha256: {
        type: 'string',
        description: '可选：已有引用的 wikiSha256；不一致时返回 version-mismatch',
      },
    },
    output: TEXT_OUTPUT,
    async execute(
      args: { kbId: string; path?: string; expectedSha256?: string },
      exec: unknown,
    ) {
      return await executeReadWiki(ctx, args, exec as ToolExec)
    },
  })
}

/**
 * 全局注册四条只读检索工具。
 *
 * @param ctx - tools 服务与知识库 holder 的桥接对象（工具子插件内构建）
 * @returns 卸下四个工具的 disposer；缺少 tools 服务时为空 disposer
 */
export function registerKnowledgeQueryTools(ctx: unknown): () => void {
  const toolContext = ctx as KnowledgeQueryToolContext
  if (!toolContext.tools?.register) return () => undefined
  const disposers = [
    toolContext.tools.register(listDocsTool(toolContext)),
    toolContext.tools.register(searchTool(toolContext)),
    toolContext.tools.register(readChunkTool(toolContext)),
    toolContext.tools.register(readWikiTool(toolContext)),
  ]
  return () => {
    for (const dispose of disposers.splice(0).reverse()) {
      try {
        dispose()
      } catch {
        // 卸载单个工具失败不应留下另外三个仍可调用的工具。
      }
    }
  }
}
