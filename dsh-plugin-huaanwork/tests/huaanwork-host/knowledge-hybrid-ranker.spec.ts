/**
 * 单库混合检索融合（M2-3 Task 2）：`fuseSingleKbRrf` 两路 RRF + 多库归并的
 * `RankedKbCandidate` 放宽回归。
 */
import { describe, expect, it } from 'vitest'

import { fuseSingleKbRrf, mergeMultiKbResults } from '../../src/huaanwork-host/knowledge/ranker.ts'
import type {
  HybridRankedCandidate,
  SingleKbCandidate,
  VectorKbCandidate,
} from '../../src/huaanwork-host/knowledge/ranker.ts'

const pad2 = (value: number): string => String(value).padStart(2, '0')

function ftsHit(chunkId: string, content: string = `正文 ${chunkId}`): SingleKbCandidate {
  return {
    kbId: 'kb-1',
    kbName: '知识库一',
    docId: `doc-${chunkId}`,
    relPath: `docs/${chunkId}.md`,
    sha256: `sha-${chunkId}`,
    extractConfigHash: 'cfg-1',
    chunkId,
    ordinal: 0,
    headingPath: '第一节',
    locator: { kind: 'line', startLine: 1, endLine: 2 },
    content,
    bm25: -2.5,
    docSize: 1024,
    docMtimeMs: 1_700_000_000_000,
  }
}

function vectorHit(chunkId: string, cosine: number, content: string = `正文 ${chunkId}`): VectorKbCandidate {
  return {
    kbId: 'kb-1',
    kbName: '知识库一',
    docId: `doc-${chunkId}`,
    relPath: `docs/${chunkId}.md`,
    sha256: `sha-${chunkId}`,
    extractConfigHash: 'cfg-1',
    chunkId,
    ordinal: 0,
    headingPath: '第一节',
    locator: { kind: 'line', startLine: 1, endLine: 2 },
    content,
    docSize: 1024,
    docMtimeMs: 1_700_000_000_000,
    cosine,
  }
}

describe('single-KB RRF fusion (M2-3 Task 2)', () => {
  it('scores two-arm rank 1 at 2/61 and vector-only hits at 1/(60+vecRank)', () => {
    const fused = fuseSingleKbRrf(
      [ftsHit('c-a'), ftsHit('c-b'), ftsHit('c-c')],
      [vectorHit('c-a', 0.9), vectorHit('c-d', 0.8)],
    )
    expect(fused.map(candidate => candidate.chunkId)).toEqual(['c-a', 'c-b', 'c-d', 'c-c'])
    const byId = new Map(fused.map(candidate => [candidate.chunkId, candidate]))
    expect(byId.get('c-a')!.rrfScore).toBe(1 / 61 + 1 / 61)
    expect(byId.get('c-b')!.rrfScore).toBe(1 / 62)
    expect(byId.get('c-c')!.rrfScore).toBe(1 / 63)
    expect(byId.get('c-d')!.rrfScore).toBe(1 / 62)

    // 双路候选保留两路原始分；向量独有只带 cosine，绝不伪造 bm25。
    expect(byId.get('c-a')).toMatchObject({ bm25: -2.5, cosine: 0.9 })
    expect(byId.get('c-b')!.cosine).toBeUndefined()
    expect('bm25' in byId.get('c-d')!).toBe(false)
    expect(byId.get('c-d')!.cosine).toBe(0.8)

    // 默认 limit = 30：31 条 FTS 命中只保留前 30。
    const wide = fuseSingleKbRrf(
      Array.from({ length: 31 }, (_, index) => ftsHit(`c-${pad2(index)}`)),
      [],
    )
    expect(wide).toHaveLength(30)
    expect(wide[0]!.chunkId).toBe('c-00')
  })

  it('breaks equal RRF sums by FTS rank', () => {
    // A=(fts 1, vec 2)、B=(fts 2, vec 1)：两路名次和相等，FTS 名次更优的 A 在前。
    // （名次相同只可能来自同一 chunkId，因此向量名次与 chunkId 是更后的确定性防线。）
    const fused = fuseSingleKbRrf(
      [ftsHit('c-a'), ftsHit('c-b')],
      [vectorHit('c-b', 0.5), vectorHit('c-a', 0.9)],
    )
    expect(fused.map(candidate => candidate.chunkId)).toEqual(['c-a', 'c-b'])
    expect(fused[0]!.rrfScore).toBe(1 / 61 + 1 / 62)
    expect(fused[1]!.rrfScore).toBe(1 / 61 + 1 / 62)
  })

  it('prefers a ranked FTS hit over a vector-only hit on an exact score tie', () => {
    // fts 第 2 名与向量独有第 2 名同为 1/62：有 FTS 名次者在前。
    const fused = fuseSingleKbRrf(
      [ftsHit('c-x'), ftsHit('c-y')],
      [vectorHit('c-w', 0.7), vectorHit('c-z', 0.6)],
    )
    expect(fused.map(candidate => candidate.chunkId)).toEqual(['c-x', 'c-w', 'c-y', 'c-z'])
    expect(fused[2]!.rrfScore).toBe(fused[3]!.rrfScore)
    // 同一输入的融合顺序稳定可复现。
    expect(fuseSingleKbRrf(
      [ftsHit('c-x'), ftsHit('c-y')],
      [vectorHit('c-w', 0.7), vectorHit('c-z', 0.6)],
    ).map(candidate => candidate.chunkId)).toEqual(fused.map(candidate => candidate.chunkId))
  })

  it('keeps vector-only semantic chunks with full provenance inside the Top-30', () => {
    const ftsHits = Array.from({ length: 30 }, (_, index) => ftsHit(`fts-${pad2(index)}`))
    const semanticContent = '向量独有切片：与查询语义相近但无字面重叠'
    const fused = fuseSingleKbRrf(ftsHits, [vectorHit('vec-semantic', 0.99, semanticContent)], 30)
    expect(fused).toHaveLength(30)
    const hit = fused.find(candidate => candidate.chunkId === 'vec-semantic')
    expect(hit).toBeDefined()
    expect(hit).toMatchObject({
      kbId: 'kb-1',
      kbName: '知识库一',
      docId: 'doc-vec-semantic',
      relPath: 'docs/vec-semantic.md',
      sha256: 'sha-vec-semantic',
      extractConfigHash: 'cfg-1',
      ordinal: 0,
      headingPath: '第一节',
      content: semanticContent,
      cosine: 0.99,
      rrfScore: 1 / 61,
      docSize: 1024,
      docMtimeMs: 1_700_000_000_000,
    })
    expect(hit!.locator).toEqual({ kind: 'line', startLine: 1, endLine: 2 })
    // 向量第 1 名（1/61）挤掉 FTS 第 30 名（1/90）。
    expect(fused.filter(candidate => candidate.chunkId.startsWith('fts-'))).toHaveLength(29)
    expect(fused.some(candidate => candidate.chunkId === 'fts-29')).toBe(false)
  })

  it('merges multi-KB RankedKbCandidate lists with phrase bonus, per-KB ranks, and topK truncation', () => {
    const phraseHit = ftsHit('c-phrase', '本基金的赎回税率为1.5%，基金税率条款适用')
    const plain = ftsHit('c-plain')
    const hybrid: HybridRankedCandidate = { ...vectorHit('c-hybrid', 0.7), bm25: -1.25, rrfScore: 2 / 61 }

    // FTS-only 候选无需构造 rrfScore 即可参与多库归并。
    const merged = mergeMultiKbResults([[phraseHit, plain], [hybrid]], '基金税率')
    const scores = new Map(merged.map(candidate => [candidate.chunkId, candidate.score]))
    expect(scores.get('c-phrase')).toBe(1 / 61 + 0.002)
    expect(scores.get('c-plain')).toBe(1 / 62)
    expect(scores.get('c-hybrid')).toBe(1 / 61)
    expect(merged.map(candidate => candidate.chunkId)).toEqual(['c-phrase', 'c-hybrid', 'c-plain'])

    // 返回类型是放宽后的 union：FTS-only 不被强塞 rrfScore，hybrid 原字段保留。
    expect('rrfScore' in merged[2]!).toBe(false)
    expect(merged[2]).toMatchObject({ bm25: -2.5 })
    expect(merged[1]).toMatchObject({ rrfScore: 2 / 61, cosine: 0.7, bm25: -1.25 })

    // topK 截断语义保持不变：默认 8、上限 20、下界 1。
    const many = Array.from({ length: 25 }, (_, index) => ftsHit(`m-${pad2(index)}`))
    expect(mergeMultiKbResults([many], 'q')).toHaveLength(8)
    expect(mergeMultiKbResults([many], 'q', 999)).toHaveLength(20)
    expect(mergeMultiKbResults([many], 'q', 0)).toHaveLength(1)
  })
})
