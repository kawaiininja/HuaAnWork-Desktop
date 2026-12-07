/**
 * 知识库检索候选的单库重排与多库倒数排名归并（规格 §7.2 / 计划 Task 3）。
 *
 * 单库：`rerankSingleKbCandidates` 只消费输入前 60 条（已按单库 BM25 升序），
 * 对原短语精确命中与查询词邻近度加分后稳定排序，默认返回前 30 条。BM25 越小
 * 越好，加分通过从 BM25 中扣除实现，因此仍是升序。
 *
 * 单库混合（M2-3）：`fuseSingleKbRrf` 把 FTS Top-30 与向量 Top-30 按 1-based
 * 名次做 reciprocal rank fusion（`score = Σ 1/(60 + rank)`），同一 chunkId
 * 合并两路字段，输出 `HybridRankedCandidate`。
 *
 * 多库：各库独立 SQLite 的原始 BM25 不可跨库比较，`mergeMultiKbResults` 只使用
 * 单库内名次：`1 / (60 + rankInKb)`（`rankInKb` 从 1 起），含精确原短语命中的
 * 候选再加固定小权重 `0.002`，最后截断到 `Math.max(1, Math.min(topK ?? 8, 20))`。
 *
 * 本文件会被 Worker/测试以 `.ts` 源码直接加载（Node type-stripping），因此
 * 不得使用 `enum`、构造器参数属性或 `namespace`；纯类型导入必须写
 * `import type`，相对导入保留 `.ts` 后缀。
 */

import { stripFtsOperators, tokenizeForFts } from './tokenizer.ts'
import type { ChunkLocator } from './types.ts'

const RERANK_POOL_SIZE = 60
const RERANK_DEFAULT_LIMIT = 30
/** 单库重排加分；只用于打破接近的 BM25 平局，不压过明显的 BM25 差距。 */
const RERANK_PHRASE_BONUS = 0.5
const RERANK_PROXIMITY_BONUS = 0.25

const RRF_RANK_OFFSET = 60
const RRF_PHRASE_BONUS = 0.002
const MULTI_KB_DEFAULT_TOP_K = 8
const MULTI_KB_MAX_TOP_K = 20

/** 单库全文检索的候选行（Storage Worker `searchFts` 产出）。 */
export interface SingleKbCandidate {
  readonly kbId: string
  readonly kbName: string
  readonly docId: string
  readonly relPath: string
  readonly sha256: string
  readonly extractConfigHash: string
  readonly chunkId: string
  readonly ordinal: number
  readonly headingPath: string
  readonly locator: ChunkLocator
  readonly content: string
  readonly bm25: number
  /** 文档索引时的字节大小与修改时间（Storage `searchFts` 附带，Host 用于实时 `stale` 校验）。 */
  readonly docSize?: number
  readonly docMtimeMs?: number
}

/**
 * 单库向量检索的候选行（Storage Worker `searchVectorTopK` 产出）：与 FTS 候选
 * 同源同投影，`cosine` 是查询单位向量与已存单位向量的点积（规格 §7.2）。
 */
export interface VectorKbCandidate extends Omit<SingleKbCandidate, 'bm25'> {
  readonly cosine: number
}

/**
 * 单库 RRF 融合候选：两路字段合并后的统一形状。`rrfScore` 是融合得分；
 * `bm25` / `cosine` 各自只在对应臂命中时存在，绝不伪造缺失一路的原始分。
 */
export interface HybridRankedCandidate extends Omit<SingleKbCandidate, 'bm25'> {
  readonly bm25?: number
  readonly cosine?: number
  readonly rrfScore: number
}

/** 多库归并可接收的单库候选：FTS-only、融合候选或两者的混合列表。 */
export type RankedKbCandidate = SingleKbCandidate | HybridRankedCandidate

function normalizedPhrase(rawQuery: string): string {
  return rawQuery.trim().toLowerCase()
}

function containsPhrase(content: string, phrase: string): boolean {
  return phrase !== '' && content.toLowerCase().includes(phrase)
}

/** 查询去重词表；剥离 FTS5 运算符后复用 `tokenizeForFts`，与索引口径一致（M-5）。 */
function queryTerms(rawQuery: string): string[] {
  return [...new Set(tokenizeForFts(stripFtsOperators(rawQuery)).split(' ').filter((term) => term !== ''))]
}

/**
 * 查询词在内容中的邻近度（0–1）：只统计查询词首次出现位置的最短覆盖跨度，
 * 跨度过大或命中词过少时趋近 0。
 */
function proximityScore(content: string, terms: readonly string[]): number {
  if (terms.length < 2) return 0
  const haystack = content.toLowerCase()
  let first = Number.POSITIVE_INFINITY
  let last = -1
  let matched = 0
  for (const term of terms) {
    const index = haystack.indexOf(term)
    if (index === -1) continue
    matched += 1
    if (index < first) first = index
    const end = index + term.length
    if (end > last) last = end
  }
  if (matched < 2) return 0
  const span = Math.max(last - first, 1)
  const density = Math.max(0, Math.min(1, 1 - span / Math.max(haystack.length, 1)))
  return density * (matched / terms.length)
}

/**
 * 单库重排：只取输入前 60 条，按「BM25 - 原短语加分 - 邻近度加分」稳定升序，
 * 返回前 `limit`（默认 30）条。
 */
export function rerankSingleKbCandidates(
  candidates: readonly SingleKbCandidate[],
  rawQuery: string,
  limit: number = RERANK_DEFAULT_LIMIT,
): SingleKbCandidate[] {
  const effectiveLimit = Number.isFinite(limit) ? Math.floor(limit) : RERANK_DEFAULT_LIMIT
  const phrase = normalizedPhrase(rawQuery)
  const terms = queryTerms(rawQuery)
  const pool = candidates.slice(0, RERANK_POOL_SIZE).map((candidate, index) => ({
    candidate,
    index,
    score: candidate.bm25
      - (containsPhrase(candidate.content, phrase) ? RERANK_PHRASE_BONUS : 0)
      - RERANK_PROXIMITY_BONUS * proximityScore(candidate.content, terms),
  }))
  pool.sort((left, right) => left.score - right.score || left.index - right.index)
  const take = Math.max(0, Math.min(effectiveLimit, pool.length))
  return pool.slice(0, take).map((entry) => entry.candidate)
}

interface FusedArmEntry {
  readonly fts?: SingleKbCandidate
  readonly vector?: VectorKbCandidate
  readonly ftsRank: number | undefined
  readonly vecRank: number | undefined
}

/**
 * 单库 RRF 融合（规格 §7.2 / Owner 裁定 R-3）：两臂各以 1-based 名次计分，
 * `rrfScore = (ftsRank ? 1/(60+ftsRank) : 0) + (vecRank ? 1/(60+vecRank) : 0)`；
 * 按得分降序（同分依次按 FTS 名次、向量名次、`chunkId` 字典序）截断到 Top-`limit`
 * （默认 30）。重复出现的同一 `chunkId` 只认该臂首次（最靠前）名次。
 */
export function fuseSingleKbRrf(
  ftsHits: readonly SingleKbCandidate[],
  vectorHits: readonly VectorKbCandidate[],
  limit: number = RERANK_DEFAULT_LIMIT,
): readonly HybridRankedCandidate[] {
  const arms = new Map<string, FusedArmEntry>()
  const entryFor = (chunkId: string): FusedArmEntry => {
    const existing = arms.get(chunkId)
    if (existing !== undefined) return existing
    const entry: FusedArmEntry = { ftsRank: undefined, vecRank: undefined }
    arms.set(chunkId, entry)
    return entry
  }
  ftsHits.forEach((candidate, index) => {
    const entry = entryFor(candidate.chunkId)
    if (entry.ftsRank !== undefined) return
    arms.set(candidate.chunkId, { ...entry, fts: candidate, ftsRank: index + 1 })
  })
  vectorHits.forEach((candidate, index) => {
    const entry = entryFor(candidate.chunkId)
    if (entry.vecRank !== undefined) return
    arms.set(candidate.chunkId, { ...entry, vector: candidate, vecRank: index + 1 })
  })

  const scored: Array<{ candidate: HybridRankedCandidate; ftsRank: number; vecRank: number }> = []
  for (const entry of arms.values()) {
    const source = entry.fts ?? entry.vector
    if (source === undefined) continue
    const rrfScore = (entry.ftsRank === undefined ? 0 : 1 / (RRF_RANK_OFFSET + entry.ftsRank))
      + (entry.vecRank === undefined ? 0 : 1 / (RRF_RANK_OFFSET + entry.vecRank))
    scored.push({
      ftsRank: entry.ftsRank ?? Number.POSITIVE_INFINITY,
      vecRank: entry.vecRank ?? Number.POSITIVE_INFINITY,
      candidate: {
        kbId: source.kbId,
        kbName: source.kbName,
        docId: source.docId,
        relPath: source.relPath,
        sha256: source.sha256,
        extractConfigHash: source.extractConfigHash,
        chunkId: source.chunkId,
        ordinal: source.ordinal,
        headingPath: source.headingPath,
        locator: source.locator,
        content: source.content,
        ...(entry.fts === undefined ? {} : { bm25: entry.fts.bm25 }),
        ...(entry.vector === undefined ? {} : { cosine: entry.vector.cosine }),
        ...(source.docSize === undefined ? {} : { docSize: source.docSize }),
        ...(source.docMtimeMs === undefined ? {} : { docMtimeMs: source.docMtimeMs }),
        rrfScore,
      },
    })
  }
  scored.sort((left, right) => right.candidate.rrfScore - left.candidate.rrfScore
    || left.ftsRank - right.ftsRank
    || left.vecRank - right.vecRank
    || (left.candidate.chunkId < right.candidate.chunkId
      ? -1
      : left.candidate.chunkId > right.candidate.chunkId ? 1 : 0))
  const take = Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : RERANK_DEFAULT_LIMIT
  return scored.slice(0, take).map((entry) => entry.candidate)
}

/** 把归并分数附着到候选上，同时保住放宽后的候选 union 类型。 */
function rankedWithScore<T extends RankedKbCandidate>(candidate: T, score: number): T & { score: number } {
  return { ...candidate, score }
}

/**
 * 多库归并：跨库只信单库内名次（`1 / (60 + rankInKb)`），精确原短语命中额外
 * 加 `0.002`；按分数降序稳定输出，截断到 `[1, 20]` 内的 `topK`（默认 8）。
 * 入参与返回放宽为 `RankedKbCandidate`（M2-3 Task 2）：FTS-only 候选无需
 * 构造 `rrfScore`，融合候选的 `rrfScore` / `cosine` / `bm25` 原样保留。
 */
export function mergeMultiKbResults(
  perKbLists: readonly (readonly RankedKbCandidate[])[],
  rawQuery: string,
  topK: number = MULTI_KB_DEFAULT_TOP_K,
): Array<RankedKbCandidate & { score: number }> {
  const effectiveTopK = Number.isFinite(topK) ? Math.floor(topK) : MULTI_KB_DEFAULT_TOP_K
  const cap = Math.max(1, Math.min(effectiveTopK, MULTI_KB_MAX_TOP_K))
  const phrase = normalizedPhrase(rawQuery)
  const scored: Array<{ candidate: RankedKbCandidate; score: number; order: number }> = []
  let order = 0
  for (const list of perKbLists) {
    for (let rankInKb = 1; rankInKb <= list.length; rankInKb += 1) {
      const candidate = list[rankInKb - 1]
      if (candidate === undefined) continue
      const score = 1 / (RRF_RANK_OFFSET + rankInKb)
        + (containsPhrase(candidate.content, phrase) ? RRF_PHRASE_BONUS : 0)
      scored.push({ candidate, score, order })
      order += 1
    }
  }
  scored.sort((left, right) => right.score - left.score || left.order - right.order)
  return scored.slice(0, cap).map((entry) => rankedWithScore(entry.candidate, entry.score))
}
