/**
 * 知识库 Embedding 存储层（M2-3 Task 2）：批量事务写入、模型状态解析、
 * 缺失切片清单与流式向量 Top-K 扫描，含真实 Storage Worker 的 `Uint8Array` 往返。
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  computeEmbeddingModelKey,
  encodeUnitVectorBlob,
} from '../../src/huaanwork-host/knowledge/embedding-math.ts'
import { createEmbeddingBackfillController } from '../../src/huaanwork-host/knowledge/embedder.ts'
import { createKnowledgeStorageClient } from '../../src/huaanwork-host/knowledge/storage-client.ts'
import {
  countEmbeddings,
  listChunksMissingEmbedding,
  openKnowledgeDb,
  putEmbedding,
  putEmbeddingsBatch,
  resolveEmbeddingModelState,
  searchVectorTopK,
  upsertDocumentWithChunks,
} from '../../src/huaanwork-host/knowledge/storage-db.ts'
import { tokenizeForFts } from '../../src/huaanwork-host/knowledge/tokenizer.ts'

const BASE_URL = 'http://127.0.0.1:11434'
const MODEL = 'bge-m3'
const DOC_SIZE = 100
const DOC_MTIME_MS = 1_000

const keyFor = (dims: number): string => computeEmbeddingModelKey(BASE_URL, MODEL, dims)

const tempDirs: string[] = []
function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function openTestDb(prefix: string = 'kb-embedding-') {
  const opened = openKnowledgeDb(makeTempDir(prefix))
  if (!opened.ok) throw new Error(opened.error)
  return opened.db
}

function sampleChunk(ordinal: number, content: string) {
  return {
    ordinal,
    headingPath: `第 ${String(ordinal + 1)} 节`,
    locator: { kind: 'line' as const, startLine: ordinal + 1, endLine: ordinal + 2 },
    content,
    tokenized: tokenizeForFts(content),
    charCount: content.length,
  }
}

function documentInput(
  relPath: string,
  status: 'indexed' | 'partial' | 'skipped' | 'error',
  contents: readonly string[],
) {
  return {
    relPath,
    normPath: relPath,
    sha256: `sha-${relPath}`,
    size: DOC_SIZE,
    mtimeMs: DOC_MTIME_MS,
    format: 'md',
    extractMode: 'text' as const,
    extractConfigHash: 'cfg-1',
    status,
    chunks: contents.map((content, ordinal) => sampleChunk(ordinal, content)),
  }
}

/** 与查询 [1, 0, 0, 0] 的余弦 = 1 / sqrt(1 + (slope/100)^2)，随 slope 严格递减。 */
function embeddingBlob(slope: number, dims: number = 4): Uint8Array {
  const values = new Array<number>(dims).fill(0)
  values[0] = 1
  values[1] = slope / 100
  return encodeUnitVectorBlob(values)
}

function blobsEqual(actual: unknown, expected: Uint8Array): boolean {
  if (!(actual instanceof Uint8Array)) return false
  return Array.from(actual).join(',') === Array.from(expected).join(',')
}

describe('knowledge embedding storage (M2-3 Task 2)', () => {
  it('writes embedding batches atomically, keeps multi-model rows, and preserves putEmbedding/countEmbeddings', () => {
    const db = openTestDb('kb-embedding-batch-')
    try {
      const doc = upsertDocumentWithChunks(
        db,
        documentInput('batch.md', 'indexed', ['第一片内容', '第二片内容']),
      )
      const [first, second] = doc.chunkIds
      expect(first).toBeDefined()
      expect(second).toBeDefined()
      const keyA = keyFor(4)
      const keyB = computeEmbeddingModelKey(BASE_URL, 'other-model', 4)

      putEmbeddingsBatch(db, [
        { chunkId: first!, modelKey: keyA, dims: 4, vector: embeddingBlob(0) },
        { chunkId: second!, modelKey: keyA, dims: 4, vector: embeddingBlob(10) },
      ], 1_000)
      expect(countEmbeddings(db, doc.docId)).toBe(2)
      const rows = db.prepare(
        'SELECT chunk_id, model_key, dims, updated_at FROM chunk_embeddings ORDER BY chunk_id, model_key',
      ).all() as Array<{ chunk_id: string; model_key: string; dims: number; updated_at: number }>
      expect(rows.map(row => row.updated_at)).toEqual([1_000, 1_000])
      expect(rows.map(row => row.model_key)).toEqual([keyA, keyA])
      expect(rows.map(row => row.dims)).toEqual([4, 4])

      // 既有单条 putEmbedding 与批量写入共存：同一 chunk 可挂多个模型。
      putEmbedding(db, first!, keyB, 4, embeddingBlob(20))
      expect(countEmbeddings(db, doc.docId)).toBe(3)

      // 同一 (chunk_id, model_key) 重复写入是替换而非新增，并更新 updated_at。
      putEmbeddingsBatch(db, [
        { chunkId: first!, modelKey: keyA, dims: 4, vector: embeddingBlob(30) },
      ], 2_000)
      expect(countEmbeddings(db, doc.docId)).toBe(3)
      const replaced = db.prepare(
        'SELECT vector_blob, updated_at FROM chunk_embeddings WHERE chunk_id = ? AND model_key = ?',
      ).get(first!, keyA) as { vector_blob: Uint8Array; updated_at: number }
      expect(replaced.updated_at).toBe(2_000)
      expect(blobsEqual(replaced.vector_blob, embeddingBlob(30))).toBe(true)

      // 真正的绑定/约束错误仍整批 ROLLBACK：先写条目不得残留。
      const keyC = computeEmbeddingModelKey(BASE_URL, 'rolled-back-model', 4)
      expect(() => putEmbeddingsBatch(db, [
        { chunkId: first!, modelKey: keyC, dims: 4, vector: embeddingBlob(0) },
        { chunkId: second!, modelKey: keyC, dims: 4, vector: null as unknown as Uint8Array },
      ])).toThrow(/NOT NULL/u)
      expect(db.prepare(
        'SELECT COUNT(*) AS total FROM chunk_embeddings WHERE model_key = ?',
      ).get(keyC)?.total).toBe(0)
      expect(countEmbeddings(db, doc.docId)).toBe(3)
    } finally {
      db.close()
    }
  })

  it('silently skips vanished chunk ids inside the batch transaction while persisting survivors', () => {
    const db = openTestDb('kb-embedding-stale-')
    try {
      const doc = upsertDocumentWithChunks(
        db,
        documentInput('race.md', 'indexed', ['竞态切片甲', '竞态切片乙']),
      )
      const vanished = doc.chunkIds[0]!
      const survivor = doc.chunkIds[1]!
      const key = keyFor(4)

      // listMissing 列出待补切片后、批写入前，模拟普通同步的切片替换删掉一片
      // （与 `writeDocument` 同序：FTS 行、chunks 行；外键 CASCADE 清向量）。
      expect(listChunksMissingEmbedding(db, null, 16).map(chunk => chunk.chunkId))
        .toEqual([vanished, survivor])
      db.prepare(
        'DELETE FROM chunks_fts WHERE rowid = (SELECT rowid FROM chunks WHERE chunk_id = ?)',
      ).run(vanished)
      db.prepare('DELETE FROM chunks WHERE chunk_id = ?').run(vanished)

      // 陈旧批次不抛错、不整批回滚：幸存切片照常写入，消失的 id 不在库中。
      expect(() => putEmbeddingsBatch(db, [
        { chunkId: vanished, modelKey: key, dims: 4, vector: embeddingBlob(10) },
        { chunkId: survivor, modelKey: key, dims: 4, vector: embeddingBlob(0) },
      ], 3_000)).not.toThrow()
      expect(countEmbeddings(db, doc.docId)).toBe(1)
      const rows = db.prepare(
        'SELECT chunk_id, updated_at FROM chunk_embeddings',
      ).all() as Array<{ chunk_id: string; updated_at: number }>
      expect(rows).toEqual([{ chunk_id: survivor, updated_at: 3_000 }])

      // 被跳过的位置在下一次补跑时按重提取后的新 chunk_id 重新列出。
      expect(listChunksMissingEmbedding(db, key, 16)).toEqual([])
      const rerun = upsertDocumentWithChunks(
        db,
        documentInput('race.md', 'indexed', ['竞态切片甲', '竞态切片乙', '竞态切片丙']),
      )
      expect(listChunksMissingEmbedding(db, key, 16).map(chunk => chunk.chunkId))
        .toEqual(rerun.chunkIds)
    } finally {
      db.close()
    }
  })

  it('reports empty-KB coverage and counts only indexed/partial documents', () => {
    const db = openTestDb('kb-embedding-coverage-')
    try {
      // 空库：eligibleChunks = 0 时覆盖率为 1（无中文档需要补齐）。
      expect(resolveEmbeddingModelState(db, BASE_URL, MODEL)).toEqual({
        modelKey: null,
        dims: null,
        eligibleChunks: 0,
        embeddedChunks: 0,
        coverage: 1,
      })
      expect(resolveEmbeddingModelState(db, BASE_URL, MODEL, 4)).toEqual({
        modelKey: null,
        dims: null,
        eligibleChunks: 0,
        embeddedChunks: 0,
        coverage: 1,
      })

      const indexed = upsertDocumentWithChunks(db, documentInput('indexed.md', 'indexed', ['甲片', '乙片']))
      const partial = upsertDocumentWithChunks(db, documentInput('partial.md', 'partial', ['丙片']))
      const skipped = upsertDocumentWithChunks(db, documentInput('skipped.md', 'skipped', ['丁片']))
      const errored = upsertDocumentWithChunks(db, documentInput('error.md', 'error', ['戊片']))

      // 不存在的模型：零覆盖。
      expect(resolveEmbeddingModelState(db, BASE_URL, MODEL)).toEqual({
        modelKey: null,
        dims: null,
        eligibleChunks: 3,
        embeddedChunks: 0,
        coverage: 0,
      })

      const key = keyFor(4)
      putEmbeddingsBatch(db, [
        { chunkId: indexed.chunkIds[0]!, modelKey: key, dims: 4, vector: embeddingBlob(0) },
        { chunkId: partial.chunkIds[0]!, modelKey: key, dims: 4, vector: embeddingBlob(10) },
        // skipped / error 文档的向量行即使存在，也绝不计入分子或分母。
        { chunkId: skipped.chunkIds[0]!, modelKey: key, dims: 4, vector: embeddingBlob(20) },
        { chunkId: errored.chunkIds[0]!, modelKey: key, dims: 4, vector: embeddingBlob(30) },
      ])
      const covered = {
        modelKey: key,
        dims: 4,
        eligibleChunks: 3,
        embeddedChunks: 2,
        coverage: 2 / 3,
      }
      expect(resolveEmbeddingModelState(db, BASE_URL, MODEL)).toEqual({ ...covered, maxCoverage: 2 / 3 })
      expect(resolveEmbeddingModelState(db, BASE_URL, MODEL, 4)).toEqual(covered)
      // 同一端点的裸地址 / `/v1` 写法共用同一个 canonical key。
      expect(resolveEmbeddingModelState(db, `${BASE_URL}/v1`, MODEL).modelKey).toBe(key)

      // 显式 dims 只解析该 key：其它模型或维度不会被误认。
      expect(resolveEmbeddingModelState(db, BASE_URL, 'other-model')).toEqual({
        modelKey: null,
        dims: null,
        eligibleChunks: 3,
        embeddedChunks: 0,
        coverage: 0,
      })
      expect(resolveEmbeddingModelState(db, BASE_URL, MODEL, 8)).toEqual({
        modelKey: null,
        dims: null,
        eligibleChunks: 3,
        embeddedChunks: 0,
        coverage: 0,
      })
    } finally {
      db.close()
    }
  })

  it('selects the newest live model_key by dims and resolves historical dims switch-back', () => {
    const db = openTestDb('kb-embedding-dims-')
    try {
      const doc = upsertDocumentWithChunks(db, documentInput('dims.md', 'indexed', ['一片', '二片', '三片']))
      const key1024 = keyFor(1024)
      const key1536 = keyFor(1536)
      const vector = (dims: number, slope: number): Uint8Array => embeddingBlob(slope, dims)

      putEmbeddingsBatch(db, [
        { chunkId: doc.chunkIds[0]!, modelKey: key1024, dims: 1024, vector: vector(1024, 0) },
        { chunkId: doc.chunkIds[1]!, modelKey: key1024, dims: 1024, vector: vector(1024, 10) },
      ], 1_000)
      putEmbeddingsBatch(db, [
        { chunkId: doc.chunkIds[2]!, modelKey: key1536, dims: 1536, vector: vector(1536, 20) },
      ], 2_000)

      // 省略 dims：按 MAX(updated_at) 选最新的活体 key（1536）；
      // maxCoverage 暴露历史 1024 key 的更高覆盖（G4-I1 预选依据）。
      expect(resolveEmbeddingModelState(db, BASE_URL, MODEL)).toEqual({
        modelKey: key1536,
        dims: 1536,
        eligibleChunks: 3,
        embeddedChunks: 1,
        coverage: 1 / 3,
        maxCoverage: 2 / 3,
      })
      // 显式传旧 dims：只解析该活体 key，拿到原有覆盖而不是被误报为零。
      expect(resolveEmbeddingModelState(db, BASE_URL, MODEL, 1024)).toEqual({
        modelKey: key1024,
        dims: 1024,
        eligibleChunks: 3,
        embeddedChunks: 2,
        coverage: 2 / 3,
      })

      // 旧 key 后续写入推高 updated_at：省略 dims 时切回旧 key（历史 dims 复用）。
      putEmbeddingsBatch(db, [
        { chunkId: doc.chunkIds[0]!, modelKey: key1024, dims: 1024, vector: vector(1024, 30) },
      ], 5_000)
      expect(resolveEmbeddingModelState(db, BASE_URL, MODEL)).toEqual({
        modelKey: key1024,
        dims: 1024,
        eligibleChunks: 3,
        embeddedChunks: 2,
        coverage: 2 / 3,
        maxCoverage: 2 / 3,
      })

      // 活体行被删除后不再被选为候选，回落到仍存在的 1536 行。
      db.prepare('DELETE FROM chunk_embeddings WHERE dims = 1024').run()
      expect(resolveEmbeddingModelState(db, BASE_URL, MODEL)).toEqual({
        modelKey: key1536,
        dims: 1536,
        eligibleChunks: 3,
        embeddedChunks: 1,
        coverage: 1 / 3,
        maxCoverage: 1 / 3,
      })
    } finally {
      db.close()
    }
  })

  it('lists only eligible chunks missing the requested model_key, ordered by doc_id and ordinal', () => {
    const db = openTestDb('kb-embedding-missing-')
    interface SeededChunk {
      readonly chunkId: string
      readonly docId: string
      readonly ordinal: number
      readonly content: string
      readonly eligible: boolean
    }
    const compare = (left: string, right: string): number => (left < right ? -1 : left > right ? 1 : 0)
    try {
      const seeded: SeededChunk[] = []
      const seed = (relPath: string, status: 'indexed' | 'partial' | 'skipped', contents: readonly string[]) => {
        const doc = upsertDocumentWithChunks(db, documentInput(relPath, status, contents))
        doc.chunkIds.forEach((chunkId, ordinal) => {
          seeded.push({
            chunkId,
            docId: doc.docId,
            ordinal,
            content: contents[ordinal]!,
            eligible: status !== 'skipped',
          })
        })
        return doc
      }
      seed('a.md', 'indexed', ['甲一', '甲二', '甲三'])
      seed('b.pdf', 'partial', ['乙一', '乙二'])
      const fullyEmbedded = seed('c.md', 'indexed', ['丙一', '丙二'])
      seed('d.bin', 'skipped', ['丁一'])

      const eligibleOrder = seeded
        .filter(chunk => chunk.eligible)
        .sort((left, right) => compare(left.docId, right.docId) || left.ordinal - right.ordinal)
      const key = keyFor(4)
      putEmbeddingsBatch(db, fullyEmbedded.chunkIds.map(chunkId => ({
        chunkId,
        modelKey: key,
        dims: 4,
        vector: embeddingBlob(0),
      })))

      // modelKey === null：首批按 doc_id、ordinal 排序，供首探发现模型 dims。
      const firstProbe = listChunksMissingEmbedding(db, null, 100)
      expect(firstProbe.map(chunk => chunk.chunkId)).toEqual(eligibleOrder.map(chunk => chunk.chunkId))
      expect(firstProbe.map(chunk => chunk.content)).toEqual(eligibleOrder.map(chunk => chunk.content))
      expect(listChunksMissingEmbedding(db, null, 3).map(chunk => chunk.chunkId))
        .toEqual(eligibleOrder.slice(0, 3).map(chunk => chunk.chunkId))

      // modelKey 已知：排除已有该 key 向量的切片，skipped 文档永不出现。
      const missing = listChunksMissingEmbedding(db, key, 100)
      const expectedMissing = eligibleOrder.filter(chunk => !fullyEmbedded.chunkIds.includes(chunk.chunkId))
      expect(missing.map(chunk => chunk.chunkId)).toEqual(expectedMissing.map(chunk => chunk.chunkId))
      expect(missing.some(chunk => seeded.find(seedChunk => seedChunk.chunkId === chunk.chunkId)?.eligible === false)).toBe(false)

      // 补齐一片后缺失清单相应缩短。
      const target = expectedMissing[0]!
      putEmbeddingsBatch(db, [{ chunkId: target.chunkId, modelKey: key, dims: 4, vector: embeddingBlob(0) }])
      expect(listChunksMissingEmbedding(db, key, 100).map(chunk => chunk.chunkId))
        .toEqual(expectedMissing.slice(1).map(chunk => chunk.chunkId))
    } finally {
      db.close()
    }
  })

  it('scans vector blobs with a streaming cursor, skips corrupt rows, and hydrates full provenance', () => {
    const db = openTestDb('kb-embedding-vector-scan-')
    try {
      const contents = Array.from({ length: 40 }, (_, index) => `语义切片 ${String(index)} 的正文内容`)
      const doc = upsertDocumentWithChunks(db, documentInput('semantic.md', 'indexed', contents))
      const key = keyFor(4)
      putEmbeddingsBatch(db, doc.chunkIds.map((chunkId, index) => ({
        chunkId,
        modelKey: key,
        dims: 4,
        vector: embeddingBlob(index),
      })))

      // 损坏向量：截断、超长、以及全 NaN 浮点值——即使原本是 Top 命中也必须跳过。
      const updateBlob = db.prepare('UPDATE chunk_embeddings SET vector_blob = ? WHERE chunk_id = ?')
      updateBlob.run(new Uint8Array(3), doc.chunkIds[0]!)
      updateBlob.run(new Uint8Array(20), doc.chunkIds[1]!)
      const nonFinite = new Uint8Array(16)
      const nonFiniteView = new DataView(nonFinite.buffer)
      for (let offset = 0; offset < nonFinite.byteLength; offset += 4) {
        nonFiniteView.setFloat32(offset, Number.NaN, true)
      }
      updateBlob.run(nonFinite, doc.chunkIds[2]!)

      const queryUnitBytes = encodeUnitVectorBlob([1, 0, 0, 0])
      const top = searchVectorTopK(db, 'kb-1', '知识库一', key, queryUnitBytes, 4, 30)
      expect(top).toHaveLength(30)
      for (const corrupt of doc.chunkIds.slice(0, 3)) {
        expect(top.some(candidate => candidate.chunkId === corrupt)).toBe(false)
      }
      const cosines = top.map(candidate => candidate.cosine)
      expect(cosines).toEqual([...cosines].sort((left, right) => right - left))

      // 水合后的候选携带完整正文与溯源字段（短语加分与 excerpt 依赖 content）。
      const best = top[0]!
      expect(best).toMatchObject({
        kbId: 'kb-1',
        kbName: '知识库一',
        docId: doc.docId,
        relPath: 'semantic.md',
        sha256: 'sha-semantic.md',
        extractConfigHash: 'cfg-1',
        chunkId: doc.chunkIds[3]!,
        ordinal: 3,
        headingPath: '第 4 节',
        content: '语义切片 3 的正文内容',
        docSize: DOC_SIZE,
        docMtimeMs: DOC_MTIME_MS,
      })
      expect(best.locator).toEqual({ kind: 'line', startLine: 4, endLine: 5 })
      expect('bm25' in best).toBe(false)
      expect(best.cosine).toBeCloseTo(1 / Math.sqrt(1 + 0.03 ** 2), 5)

      // limit 截断按同一次扫描顺序取头部。
      const topThree = searchVectorTopK(db, 'kb-1', '知识库一', key, queryUnitBytes, 4, 3)
      expect(topThree.map(candidate => candidate.chunkId)).toEqual(top.slice(0, 3).map(candidate => candidate.chunkId))

      // 查询向量字节长度必须与 dims 一致。
      expect(() => searchVectorTopK(db, 'kb-1', '知识库一', key, queryUnitBytes.subarray(0, 12), 4, 3))
        .toThrow(/bytes/u)
    } finally {
      db.close()
    }
  })

  it('round-trips embeddings and vector search through the real Storage Worker and disposes under 900 ms', async () => {
    const kbDir = makeTempDir('kb-embedding-worker-')
    const client = createKnowledgeStorageClient()
    try {
      expect((await client.openKb('kb-embed', kbDir)).ok).toBe(true)
      const upserted = await client.upsertDocument(
        'kb-embed',
        documentInput('worker.md', 'indexed', ['向量往返切片甲', '向量往返切片乙', '向量往返切片丙']),
      )
      const key = keyFor(4)
      const queryUnitBytes = encodeUnitVectorBlob([1, 0, 0, 0])

      // 未写入向量：空覆盖率 + 首批缺失切片（modelKey null 首探）。
      expect(await client.resolveEmbeddingModelState('kb-embed', BASE_URL, MODEL)).toEqual({
        modelKey: null,
        dims: null,
        eligibleChunks: 3,
        embeddedChunks: 0,
        coverage: 0,
      })
      expect((await client.listChunksMissingEmbedding('kb-embed', null, 10)).map(chunk => chunk.chunkId))
        .toEqual(upserted.chunkIds)

      // 写入向量：`Uint8Array` 经 worker_threads 结构化克隆落入 SQLite。
      await client.putEmbeddingsBatch('kb-embed', [
        { chunkId: upserted.chunkIds[0]!, modelKey: key, dims: 4, vector: encodeUnitVectorBlob([1, 0, 0, 0]) },
        { chunkId: upserted.chunkIds[1]!, modelKey: key, dims: 4, vector: encodeUnitVectorBlob([0, 1, 0, 0]) },
        { chunkId: upserted.chunkIds[2]!, modelKey: key, dims: 4, vector: encodeUnitVectorBlob([0.5, 0.5, 0.5, 0.5]) },
      ])
      expect(await client.resolveEmbeddingModelState('kb-embed', BASE_URL, MODEL, 4)).toEqual({
        modelKey: key,
        dims: 4,
        eligibleChunks: 3,
        embeddedChunks: 3,
        coverage: 1,
      })
      expect(await client.listChunksMissingEmbedding('kb-embed', key, 10)).toEqual([])

      // 查询向量字节同样经克隆进入 Worker，返回按余弦降序且正文完整的候选。
      const hits = await client.searchVectorTopK('kb-embed', '往返库', key, queryUnitBytes, 4, 30)
      expect(hits.map(hit => hit.chunkId)).toEqual([
        upserted.chunkIds[0]!,
        upserted.chunkIds[2]!,
        upserted.chunkIds[1]!,
      ])
      expect(hits.map(hit => hit.content)).toEqual(['向量往返切片甲', '向量往返切片丙', '向量往返切片乙'])
      expect(hits[0]).toMatchObject({
        kbId: 'kb-embed',
        kbName: '往返库',
        docId: upserted.docId,
        relPath: 'worker.md',
        sha256: 'sha-worker.md',
        extractConfigHash: 'cfg-1',
        ordinal: 0,
      })
      expect(hits[0]!.cosine).toBeCloseTo(1, 6)
      expect(hits[2]!.cosine).toBeCloseTo(0, 6)
    } finally {
      const started = performance.now()
      await client.dispose(900)
      // 既有 Storage 退场预算：< 900 ms。
      expect(performance.now() - started).toBeLessThan(900)
    }
  })

  it('turns a mid-flight re-extract into a silent skip with zero failure events and full recovery', async () => {
    const kbDir = makeTempDir('kb-embedding-stale-worker-')
    const client = createKnowledgeStorageClient()
    const failures: string[] = []
    let regenerated = false
    const vectorResponse = (count: number): Response => new Response(JSON.stringify({
      data: Array.from({ length: count }, (_, index) => ({ index, embedding: [1, 0, 0, 0] })),
    }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    // 首个批次 HTTP 在途期间，普通同步重提取同一文档：响应回来时旧 chunk_id
    // 已全部消失（随机 id 被整体替换），整批写库都是陈旧的。
    const fetchImpl: typeof fetch = async (_input, init) => {
      const body = JSON.parse(String(init?.body)) as { readonly input: string | readonly string[] }
      const count = Array.isArray(body.input) ? body.input.length : 1
      if (!regenerated) {
        regenerated = true
        await client.upsertDocument(
          'kb-stale',
          documentInput('stale.md', 'indexed', ['竞态切片甲', '竞态切片乙']),
        )
      }
      return vectorResponse(count)
    }
    const controller = createEmbeddingBackfillController({
      getConfig: () => ({
        enabled: true,
        allowNetwork: false,
        baseUrl: BASE_URL,
        model: MODEL,
        apiKey: '',
      }),
      resolveState: (kbId, baseUrl, model, dims) =>
        client.resolveEmbeddingModelState(kbId, baseUrl, model, dims),
      listMissing: (kbId, modelKey, limit) => client.listChunksMissingEmbedding(kbId, modelKey, limit),
      putBatch: (kbId, items) => client.putEmbeddingsBatch(kbId, items),
      appendFailure: async (_kbId, failure) => {
        failures.push(failure.errorCode)
      },
      fetchImpl,
    })
    try {
      expect((await client.openKb('kb-stale', kbDir)).ok).toBe(true)
      await client.upsertDocument(
        'kb-stale',
        documentInput('stale.md', 'indexed', ['原始切片甲', '原始切片乙']),
      )
      controller.scheduleKb('kb-stale')
      await vi.waitFor(async () => {
        const state = await client.resolveEmbeddingModelState('kb-stale', BASE_URL, MODEL)
        expect(state.coverage).toBe(1)
        expect(controller.getStatus('kb-stale')).toBeUndefined()
      })
      // 陈旧批次被静默跳过：没有失败事件，也没有把队列卡进退避（新切片已补齐）。
      expect(regenerated).toBe(true)
      expect(failures).toEqual([])
    } finally {
      await controller.dispose()
      await client.dispose(900)
    }
  })
})
