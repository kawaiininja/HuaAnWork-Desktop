/**
 * M2-3 Task 4：`host.ts` 95% 阈值混合检索状态机、维护排空与退场（规格 §7.2）。
 *
 * 装配真实 `KnowledgeHost` + 真实 Storage Worker + 真实 SyncEngine，外加一个
 * 本地 `node:http` `127.0.0.1:0` `/v1/embeddings` 假服务（可按维度/失败模式/
 * 挂起切换），验证：
 * - `fts` / `fts-backfilling` / `fts-fallback` / `hybrid` 四状态与 19/20、20/20 边界；
 * - 无字面重叠时向量相似切片经 `fusionRrf` 进入 Top-K，并经 `kb_search` 透传 searchMode；
 * - `model_key` 切换隔离与同名 dims 漂移（不得旧 key 空扫、切回立即复用历史覆盖）；
 * - rebind/rebuild/retrySkipped 在切片替换前 await 向量排空、remove 在关库前排空、
 *   解锁后补偿排期、零候选 retry 不取消回填；
 * - 同一失败签名只落一条脱敏 `file_error`（`filter:'alerts'` 可读），退场 ≤ 950 ms。
 */
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { AppSettings } from '../../src/huaanwork-host/settings.ts'
import { defaultSettings } from '../../src/huaanwork-host/settings.ts'
import { createKnowledgeHost, DEFAULT_KNOWLEDGE_DISPOSE_BUDGET_MS, type KnowledgeHost } from '../../src/huaanwork-host/knowledge/host.ts'
import { setKnowledgeHost } from '../../src/huaanwork-host/knowledge/host-ref.ts'
import {
  computeEmbeddingModelKey,
  encodeUnitVectorBlob,
} from '../../src/huaanwork-host/knowledge/embedding-math.ts'
import { registerKnowledgeQueryTools } from '../../src/huaanwork-host/knowledge/query-tools.ts'
import { readSessionCitations } from '../../src/huaanwork-host/knowledge/session-store.ts'
import { createKnowledgeStorageClient, type KnowledgeStorageClient } from '../../src/huaanwork-host/knowledge/storage-client.ts'
import type { SyncWatchFactory, SyncWatcherHandle } from '../../src/huaanwork-host/knowledge/sync-engine.ts'
import { tokenizeForFts } from '../../src/huaanwork-host/knowledge/tokenizer.ts'
import type { UpsertDocumentInput } from '../../src/huaanwork-host/knowledge/types.ts'
import type { TurnAnchor } from '../../src/huaanwork-host/turn-anchors.ts'

// ---------------------------------------------------------------------------
// 假 `/v1/embeddings` 服务：可切维度 / 失败模式 / 挂起
// ---------------------------------------------------------------------------

type EmbeddingServerMode = 'ok' | 'http-500' | 'invalid-json' | 'hang'

interface FakeEmbeddingServer {
  /** 形如 `http://127.0.0.1:<port>/v1`。 */
  readonly baseUrl: string
  requestCount(): number
  queryCount(): number
  batchCount(): number
  setDims(dims: number): void
  setQueryMode(mode: EmbeddingServerMode): void
  setBatchMode(mode: EmbeddingServerMode): void
  close(): Promise<void>
}

function fixedUnitVector(dims: number): number[] {
  const values = new Array<number>(dims).fill(0)
  values[0] = 1
  return values
}

async function startFakeEmbeddingServer(): Promise<FakeEmbeddingServer> {
  let dims = 8
  let queryMode: EmbeddingServerMode = 'ok'
  let batchMode: EmbeddingServerMode = 'ok'
  let requests = 0
  let queries = 0
  let batches = 0
  const server: Server = createServer((req, res) => {
    let raw = ''
    req.on('data', (chunk: Buffer) => { raw += chunk.toString('utf8') })
    req.on('end', () => {
      requests += 1
      let input: unknown = undefined
      try {
        input = (JSON.parse(raw) as { input?: unknown }).input
      } catch {
        input = undefined
      }
      const isBatch = Array.isArray(input)
      if (isBatch) batches += 1
      else queries += 1
      const mode = isBatch ? batchMode : queryMode
      if (mode === 'hang') {
        // 不响应、不结束：客户端超时/取消后 socket 关闭，close() 负责兜底。
        return
      }
      if (mode === 'http-500') {
        res.writeHead(500, { 'content-type': 'text/plain' })
        res.end('sk-live-abcdefghijklmnop upstream failure body')
        return
      }
      if (mode === 'invalid-json') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end('sk-live-abcdefghijklmnop not-json')
        return
      }
      const count = isBatch ? (input as unknown[]).length : 1
      const vector = fixedUnitVector(dims)
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({
        data: Array.from({ length: count }, (_, index) => ({ index, embedding: vector })),
      }))
    })
  })
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve())
  })
  const address = server.address() as AddressInfo
  return {
    baseUrl: `http://127.0.0.1:${String(address.port)}/v1`,
    requestCount: () => requests,
    queryCount: () => queries,
    batchCount: () => batches,
    setDims: (next: number) => { dims = next },
    setQueryMode: (mode: EmbeddingServerMode) => { queryMode = mode },
    setBatchMode: (mode: EmbeddingServerMode) => { batchMode = mode },
    close: () => new Promise<void>((resolve) => {
      server.close(() => resolve())
      server.closeAllConnections()
    }),
  }
}

// ---------------------------------------------------------------------------
// 夹具：真实 host + 真实 storage + 可控设置 + 假 embedding 服务
// ---------------------------------------------------------------------------

const DIMS = 8
const MODEL = 'embed-model'

function createFakeWatcher(): SyncWatcherHandle {
  const handle: SyncWatcherHandle = {
    on: () => handle,
    close: () => undefined,
  }
  return handle
}

interface Deferred<T> {
  readonly promise: Promise<T>
  resolve(value: T | PromiseLike<T>): void
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T | PromiseLike<T>) => void
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise
  })
  return { promise, resolve }
}

const tempDirs: string[] = []
function makeRoot(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

/** 与 `knowledge-query-tools.spec.ts` 同口径的合成切片文档（存储直写，精确控制片数）。 */
function chunkedDoc(relPath: string, contents: readonly string[], extractConfigHash = 'cfg-m23'): UpsertDocumentInput {
  return {
    relPath,
    normPath: relPath,
    sha256: `sha-${relPath}-${String(contents.length)}`,
    size: contents.join('').length,
    mtimeMs: 1000,
    format: 'md',
    extractMode: 'text',
    extractConfigHash,
    status: 'indexed',
    chunks: contents.map((content, ordinal) => ({
      ordinal,
      headingPath: '第一章',
      locator: { kind: 'line' as const, startLine: ordinal + 1, endLine: ordinal + 2 },
      content,
      tokenized: tokenizeForFts(content),
      charCount: content.length,
    })),
  }
}

interface HybridFixture {
  readonly root: string
  readonly profileDir: string
  readonly sourceDir: string
  readonly settings: AppSettings
  storage: KnowledgeStorageClient
  readonly server: FakeEmbeddingServer
  host: KnowledgeHost
  readonly chunkIds: readonly string[]
  closeKbCalls(): number
  /** 让下一次 `putEmbeddingsBatch` 挂起，直到 `releasePutBatch()`（证明维护前 await drain）。 */
  holdNextPutBatch(): void
  putBatchHeld(): boolean
  releasePutBatch(): void
  disposeHostAndReopen(): Promise<void>
  close(): Promise<void>
}

interface HybridFixtureOptions {
  readonly enabled?: boolean
  readonly chunkCount?: number
  /** 合成切片正文；缺省为含查询词「季度合规」的可命中文本。 */
  readonly contents?: readonly string[]
  /** 注入宿主的 Embedding 测试缝；注入后 `/v1/embeddings` 请求（含检索路径）全部走它。 */
  readonly embeddingFetch?: typeof fetch
}

async function createHybridFixture(opts: HybridFixtureOptions = {}): Promise<HybridFixture> {
  const root = makeRoot('kb-hybrid-')
  const profileDir = join(root, 'profile')
  const sourceDir = join(root, 'source')
  mkdirSync(profileDir, { recursive: true })
  mkdirSync(sourceDir, { recursive: true })

  const server = await startFakeEmbeddingServer()
  // 夹具装配期间保持停用：否则 create 的 G4-I3 补偿 scheduleEmbedding（host.ts:490
  // 同步检查 enabled）会在 upsertDocument 与 seedAllEmbeddings 之间抢跑补跑，
  // 在 Linux CI 时序下污染覆盖率/调用计数断言；装配完成后再按 opts.enabled 恢复
  // （不调用 notifySettingsChanged，待用例自身触发 search/sync/notifySettingsChanged）。
  const settings = structuredClone({
    ...defaultSettings,
    knowledge_embedding: {
      enabled: false,
      base_url: server.baseUrl,
      model: MODEL,
      api_key: '',
    },
  }) as AppSettings

  let rawStorage = createKnowledgeStorageClient()
  let closeKbCalls = 0
  let holdPut = false
  let putGate: Deferred<void> | null = null
  let emptyBackfillSettled: Deferred<void> | null = null
  /** 每次重启拉起新的 Storage Worker；计数器与挂起门闩跨重启保留。 */
  const buildStorage = (): KnowledgeStorageClient => {
    const raw = rawStorage
    return {
      ...raw,
      closeKb: async (kbId: string): Promise<void> => {
        closeKbCalls += 1
        await raw.closeKb(kbId)
      },
      listChunksMissingEmbedding: async (kbId, modelKey, limit) => {
        const missing = await raw.listChunksMissingEmbedding(kbId, modelKey, limit)
        if (emptyBackfillSettled !== null && missing.length === 0) {
          const gate = emptyBackfillSettled
          emptyBackfillSettled = null
          gate.resolve()
        }
        return missing
      },
      putEmbeddingsBatch: async (kbId, items, updatedAt) => {
        if (holdPut) {
          holdPut = false
          const gate = deferred<void>()
          putGate = gate
          await gate.promise
          putGate = null
        }
        return raw.putEmbeddingsBatch(kbId, items, updatedAt)
      },
    }
  }
  let storage = buildStorage()

  const openHost = (): KnowledgeHost => createKnowledgeHost({
    profileDir,
    storageOverrideForTest: storage,
    readSettings: () => settings,
    debounceMs: 60_000,
    writeStableMs: 0,
    reconcileIntervalMs: 600_000,
    watchFactory: (() => createFakeWatcher()) as SyncWatchFactory,
    ...(opts.embeddingFetch === undefined ? {} : { embeddingFetch: opts.embeddingFetch }),
  })

  let host = openHost()
  await host.start()
  const record = await host.create({ name: '混合检索库', sourceDir, autoOrganize: false })
  await host.sync(record.id)
  await host.update(record.id, { watchPaused: true })

  if (opts.enabled ?? true) {
    // 在 0 切片状态下启用并触发 notifySettingsChanged，让 backfiller.updateConfig()
    // 刷新快照且完成唯一一次空库检查（missing=[]、零网络请求），再直写合成切片，
    // 彻底消除 G4-I3 补偿排期与 upsertDocument / seedAllEmbeddings 的竞态。
    emptyBackfillSettled = deferred<void>()
    settings.knowledge_embedding = {
      ...settings.knowledge_embedding,
      enabled: true,
    }
    host.notifySettingsChanged()
    await emptyBackfillSettled.promise
    await new Promise<void>((resolve) => setImmediate(resolve))
  }

  const chunkCount = opts.chunkCount ?? opts.contents?.length ?? 25
  const contents = opts.contents ?? Array.from(
    { length: chunkCount },
    (_, index) => `第 ${String(index)} 号切片：季度合规 资产盘点记录`,
  )
  const seeded = await rawStorage.upsertDocument(record.id, chunkedDoc('hybrid.md', contents))
  const chunkIds = seeded.chunkIds

  const fixture: HybridFixture = {
    root,
    profileDir,
    sourceDir,
    settings,
    storage,
    server,
    host,
    chunkIds,
    closeKbCalls: () => closeKbCalls,
    holdNextPutBatch() {
      holdPut = true
    },
    putBatchHeld: () => putGate !== null,
    releasePutBatch() {
      putGate?.resolve()
    },
    async disposeHostAndReopen() {
      const kbId = (await host.list())[0]?.id
      if (kbId === undefined) throw new Error('fixture lost its knowledge base')
      await host.dispose()
      // host.dispose 关闭了它持有的 Storage Worker：重启必须拉起全新客户端。
      rawStorage = createKnowledgeStorageClient()
      storage = buildStorage()
      fixture.storage = storage
      const reopened = createKnowledgeHost({
        profileDir,
        storageOverrideForTest: storage,
        readSettings: () => settings,
        debounceMs: 60_000,
        writeStableMs: 0,
        reconcileIntervalMs: 600_000,
        watchFactory: (() => createFakeWatcher()) as SyncWatchFactory,
        ...(opts.embeddingFetch === undefined ? {} : { embeddingFetch: opts.embeddingFetch }),
      })
      host = reopened
      await host.start()
      fixture.host = host
      expect((await host.getRecord(kbId))?.id).toBe(kbId)
    },
    async close() {
      await host.dispose().catch(() => undefined)
      await rawStorage.dispose(900)
      await server.close()
    },
  }
  fixture.host = host
  return fixture
}

async function firstKbId(fixture: HybridFixture): Promise<string> {
  const list = await fixture.host.list()
  const id = list[0]?.id
  if (id === undefined) throw new Error('fixture has no knowledge base')
  return id
}

/** 每片一条 embedding（默认全量；`count` 控制只埋前 N 片）。 */
async function seedAllEmbeddings(
  fixture: HybridFixture,
  opts: { readonly count?: number; readonly dims?: number; readonly baseUrl?: string } = {},
): Promise<void> {
  const kbId = await firstKbId(fixture)
  const dims = opts.dims ?? DIMS
  const baseUrl = opts.baseUrl ?? fixture.server.baseUrl
  const chunkIds = fixture.chunkIds.slice(0, opts.count ?? fixture.chunkIds.length)
  await fixture.storage.putEmbeddingsBatch(kbId, chunkIds.map((chunkId) => ({
    chunkId,
    modelKey: computeEmbeddingModelKey(baseUrl, MODEL, dims),
    dims,
    vector: encodeUnitVectorBlob(fixedUnitVector(dims)),
  })))
}

async function coverageOf(
  fixture: HybridFixture,
  opts: { readonly dims?: number; readonly baseUrl?: string; readonly model?: string } = {},
): Promise<{ modelKey: string | null; dims: number | null; coverage: number }> {
  const kbId = await firstKbId(fixture)
  const state = await fixture.storage.resolveEmbeddingModelState(
    kbId,
    opts.baseUrl ?? fixture.server.baseUrl,
    opts.model ?? MODEL,
    opts.dims,
  )
  return { modelKey: state.modelKey, dims: state.dims, coverage: state.coverage }
}

/** 注册 `kb_search` 工具并返回执行器；`setKnowledgeHost` 的清理由 afterEach 里的 fixture.close 负责复位。 */
function registerSearchTool(fixture: HybridFixture): {
  run(query: string, sessionId: string): Promise<Record<string, any>>
  dispose(): void
} {
  const frozenTurnKb = new Map<string, {
    readonly kbIds: readonly string[]
    readonly kbs: readonly { readonly id: string; readonly name: string }[]
  }>()
  const session = 'session-hybrid'
  const anchors = {
    current: (sessionId: string): TurnAnchor | undefined => (sessionId === session
      ? { clientMessageId: 'cm-hybrid', startedAt: '2026-12-06T00:00:00.000Z', origin: 'advanced' as const }
      : undefined),
  }
  const registered = new Map<string, {
    execute(args: Record<string, unknown>, exec: unknown): Promise<{ text: string }>
  }>()
  const ctx = {
    tools: {
      register(definition: unknown): () => void {
        const tool = definition as { name: string; execute(args: Record<string, unknown>, exec: unknown): Promise<{ text: string }> }
        registered.set(tool.name, tool)
        return () => { registered.delete(tool.name) }
      },
    },
    huaanworkProfileDir: fixture.profileDir,
    huaanworkFrozenTurnKb: frozenTurnKb,
    huaanworkTurnAnchors: anchors,
  }
  const unregisterHost = setKnowledgeHost(fixture.host)
  const disposeTools = registerKnowledgeQueryTools(ctx)
  const frozen = fixture.host.list().then((list) => {
    const kb = list[0]
    if (kb === undefined) throw new Error('fixture has no knowledge base')
    frozenTurnKb.set(session, {
      kbIds: Object.freeze([kb.id]),
      kbs: Object.freeze([Object.freeze({ id: kb.id, name: kb.name })]),
    })
  })
  return {
    async run(query: string, sessionId: string) {
      await frozen
      const tool = registered.get('kb_search')
      if (tool === undefined) throw new Error('kb_search is not registered')
      const result = await tool.execute({ query }, { agent: { session: { id: sessionId } }, callId: 'call-search' })
      return JSON.parse(result.text) as Record<string, any>
    },
    dispose() {
      disposeTools()
      unregisterHost()
    },
  }
}

afterEach(async () => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

// ---------------------------------------------------------------------------
// 1. 停用 / 配置不完整：一律 fts，零请求，配置保留
// ---------------------------------------------------------------------------

describe('knowledge hybrid search: disabled or incomplete embedding config', () => {
  it('keeps fts with zero requests for enabled=false, empty model and malformed base URL, and retains the config', async () => {
    const fixture = await createHybridFixture({ enabled: false, chunkCount: 4 })
    try {
      const kbId = await firstKbId(fixture)
      const off = await fixture.host.search({ kbIds: [kbId], query: '季度合规' })
      expect(off.length).toBeGreaterThan(0)
      expect(off.every((hit) => hit.searchMode === 'fts')).toBe(true)
      expect(fixture.server.requestCount()).toBe(0)

      // enabled=true 但 model 为空：同样不完整，零请求。
      fixture.settings.knowledge_embedding = {
        ...fixture.settings.knowledge_embedding,
        enabled: true,
        model: '',
      }
      expect(() => fixture.host.notifySettingsChanged()).not.toThrow()
      const emptyModel = await fixture.host.search({ kbIds: [kbId], query: '季度合规' })
      expect(emptyModel.every((hit) => hit.searchMode === 'fts')).toBe(true)
      expect(fixture.server.requestCount()).toBe(0)
      expect(fixture.settings.knowledge_embedding.base_url).toBe(fixture.server.baseUrl)

      // 畸形 base URL：视为配置不完整；notifySettingsChanged / search 均不得抛错。
      fixture.settings.knowledge_embedding = {
        ...fixture.settings.knowledge_embedding,
        model: MODEL,
        base_url: 'not-a-url',
      }
      expect(() => fixture.host.notifySettingsChanged()).not.toThrow()
      const malformed = await fixture.host.search({ kbIds: [kbId], query: '季度合规' })
      expect(malformed.every((hit) => hit.searchMode === 'fts')).toBe(true)
      expect(fixture.server.requestCount()).toBe(0)
      // 配置保留（路由/设置页仍能读回原值）。
      expect(fixture.settings.knowledge_embedding.base_url).toBe('not-a-url')
      expect(fixture.settings.knowledge_embedding.model).toBe(MODEL)
    } finally {
      await fixture.close()
    }
  })

  it('never embeds for an empty knowledge base and sends zero query requests', async () => {
    const root = makeRoot('kb-hybrid-empty-')
    const profileDir = join(root, 'profile')
    const sourceDir = join(root, 'source')
    mkdirSync(profileDir, { recursive: true })
    mkdirSync(sourceDir, { recursive: true })
    const server = await startFakeEmbeddingServer()
    const settings = structuredClone({
      ...defaultSettings,
      knowledge_embedding: { enabled: true, base_url: server.baseUrl, model: MODEL, api_key: '' },
    }) as AppSettings
    const storage = createKnowledgeStorageClient()
    const host = createKnowledgeHost({
      profileDir,
      storageOverrideForTest: storage,
      readSettings: () => settings,
      debounceMs: 60_000,
      writeStableMs: 0,
      reconcileIntervalMs: 600_000,
      watchFactory: (() => createFakeWatcher()) as SyncWatchFactory,
    })
    await host.start()
    try {
      const kb = await host.create({ name: '空库', sourceDir, autoOrganize: false })
      await host.sync(kb.id)
      await host.update(kb.id, { watchPaused: true })
      await host.notifySettingsChanged()
      expect(await host.search({ kbIds: [kb.id], query: '任意查询' })).toEqual([])
      expect(server.requestCount()).toBe(0)
    } finally {
      await host.dispose()
      await storage.dispose(900)
      await server.close()
    }
  })
})

// ---------------------------------------------------------------------------
// 2. 覆盖率 < 95%：立即 fts-backfilling + 后台补跑；100% 后自动转 hybrid
// ---------------------------------------------------------------------------

describe('knowledge hybrid search: coverage below 95%', () => {
  it('answers fts-backfilling immediately without waiting for /v1/embeddings, schedules the backfill, then serves hybrid at 100%', async () => {
    const fixture = await createHybridFixture({ chunkCount: 25 })
    try {
      const kbId = await firstKbId(fixture)
      await seedAllEmbeddings(fixture, { count: 10 })
      const before = await coverageOf(fixture)
      expect(before.coverage).toBeCloseTo(10 / 25, 5)

      const first = await fixture.host.search({ kbIds: [kbId], query: '季度合规' })
      expect(first.length).toBeGreaterThan(0)
      expect(first.every((hit) => hit.searchMode === 'fts-backfilling')).toBe(true)
      // 搜索路径本身不发查询请求（未达标库不发起 embedQuery）。
      expect(fixture.server.queryCount()).toBe(0)

      await vi.waitFor(async () => {
        expect((await coverageOf(fixture)).coverage).toBe(1)
      }, { timeout: 10_000 })
      expect(fixture.server.batchCount()).toBeGreaterThan(0)

      const second = await fixture.host.search({ kbIds: [kbId], query: '季度合规' })
      expect(second.length).toBeGreaterThan(0)
      expect(second.every((hit) => hit.searchMode === 'hybrid')).toBe(true)
      expect(fixture.server.queryCount()).toBe(1)
    } finally {
      await fixture.close()
    }
  })
})

// ---------------------------------------------------------------------------
// 3. 覆盖率边界 19/20 = 95% 与 20/20：无字面重叠的向量召回 + kb_search 透传
// ---------------------------------------------------------------------------

describe('knowledge hybrid search: 95% boundary and vector-only recall', () => {
  it.each([19, 20])('serves hybrid vector-only recalls at %i/20 coverage and passes searchMode through kb_search', async (embeddedCount) => {
    const contents = Array.from(
      { length: 20 },
      (_, index) => `第 ${String(index)} 号切片：资产盘点记录与固定资产编号`,
    )
    const fixture = await createHybridFixture({ contents })
    const tools = registerSearchTool(fixture)
    try {
      const kbId = await firstKbId(fixture)
      await seedAllEmbeddings(fixture, { count: embeddedCount })

      // FTS 与文档零字面重叠：命中只能来自向量臂。
      expect(await fixture.storage.searchFts(kbId, '混合检索库', '旅行报销指引', 60)).toEqual([])
      const hits = await fixture.host.search({ kbIds: [kbId], query: '旅行报销指引' })
      expect(hits.length).toBeGreaterThan(0)
      expect(hits.length).toBeLessThanOrEqual(8)
      expect(hits.every((hit) => hit.searchMode === 'hybrid')).toBe(true)
      for (const hit of hits) {
        expect(hit.chunkId).not.toBe('')
        expect(hit.sha256).not.toBe('')
        expect(hit.extractConfigHash).not.toBe('')
        expect(typeof hit.locator).toBe('object')
        expect(hit.excerpt.length).toBeLessThanOrEqual(200)
        expect(hit.sourceUnavailable).toBe(false)
      }

      const session = 'session-hybrid'
      const result = await tools.run('旅行报销指引', session)
      expect(Array.isArray(result.results)).toBe(true)
      expect(result.results.length).toBeGreaterThan(0)
      expect(result.results.every((entry: { searchMode: string }) => entry.searchMode === 'hybrid')).toBe(true)
      const citations = await readSessionCitations(fixture.profileDir, session)
      expect(citations.length).toBe(result.results.length)
      expect(citations.every((citation) => citation.kind === 'chunk' && citation.searchMode === 'hybrid')).toBe(true)
    } finally {
      tools.dispose()
      await fixture.close()
    }
  })
})

// ---------------------------------------------------------------------------
// 4. 覆盖率 >= 95% 但查询 Embedding 失败：稳定回退 fts-fallback，不抛错
// ---------------------------------------------------------------------------

describe('knowledge hybrid search: query embedding failures fall back to fts-fallback', () => {
  it('marks fts-fallback on HTTP 500 without throwing', async () => {
    const fixture = await createHybridFixture({ chunkCount: 4 })
    try {
      const kbId = await firstKbId(fixture)
      await seedAllEmbeddings(fixture)
      fixture.server.setQueryMode('http-500')
      const hits = await fixture.host.search({ kbIds: [kbId], query: '季度合规' })
      expect(hits.length).toBeGreaterThan(0)
      expect(hits.every((hit) => hit.searchMode === 'fts-fallback')).toBe(true)
    } finally {
      await fixture.close()
    }
  })

  it('marks fts-fallback when allow_network=false blocks a public endpoint without sending a request', async () => {
    // 停用启动：否则 create 的 G4-I3 补偿排期会让 backfill 泵在直写切片后
    // 命中本地假服务（Linux CI 时序下 listMissing 晚于 upsertDocument），
    // 使「零请求」断言把合法本地补跑流量误计为查询泄漏。
    const fixture = await createHybridFixture({ enabled: false, chunkCount: 4 })
    try {
      const kbId = await firstKbId(fixture)
      const publicBaseUrl = 'https://api.embedding.example.com/v1'
      await seedAllEmbeddings(fixture, { baseUrl: publicBaseUrl })
      fixture.settings.knowledge_embedding = {
        ...fixture.settings.knowledge_embedding,
        enabled: true,
        base_url: publicBaseUrl,
        model: MODEL,
      }
      fixture.settings.allow_network = false
      const hits = await fixture.host.search({ kbIds: [kbId], query: '季度合规' })
      expect(hits.length).toBeGreaterThan(0)
      expect(hits.every((hit) => hit.searchMode === 'fts-fallback')).toBe(true)
      expect(fixture.server.requestCount()).toBe(0)
    } finally {
      await fixture.close()
    }
  })

  it('marks fts-fallback when the 5s query embedding call times out', { timeout: 20_000 }, async () => {
    const fixture = await createHybridFixture({ chunkCount: 4 })
    try {
      const kbId = await firstKbId(fixture)
      await seedAllEmbeddings(fixture)
      fixture.server.setQueryMode('hang')
      const started = performance.now()
      const hits = await fixture.host.search({ kbIds: [kbId], query: '季度合规' })
      expect(performance.now() - started).toBeGreaterThanOrEqual(4_800)
      expect(hits.length).toBeGreaterThan(0)
      expect(hits.every((hit) => hit.searchMode === 'fts-fallback')).toBe(true)
    } finally {
      await fixture.close()
    }
  })
})

// ---------------------------------------------------------------------------
// 5. model_key 切换隔离：旧行保留，新 key 归零并定向补跑
// ---------------------------------------------------------------------------

describe('knowledge hybrid search: model_key switch isolation', () => {
  it('keeps model-a rows and backfills model-b from zero after notifySettingsChanged', async () => {
    const fixture = await createHybridFixture({ chunkCount: 4 })
    try {
      const kbId = await firstKbId(fixture)
      await seedAllEmbeddings(fixture)
      expect((await coverageOf(fixture)).coverage).toBe(1)

      fixture.settings.knowledge_embedding = {
        ...fixture.settings.knowledge_embedding,
        enabled: true,
        model: 'model-b',
      }
      fixture.host.notifySettingsChanged()

      // 定向补跑：不经任何搜索即把 model-b 覆盖补齐。
      await vi.waitFor(async () => {
        expect((await coverageOf(fixture, { model: 'model-b' })).coverage).toBe(1)
      }, { timeout: 10_000 })
      // 旧模型（fixture 的 MODEL）行原样保留：切 key 只新增行，绝不改写/删除旧行。
      const stateA = await coverageOf(fixture)
      const stateB = await coverageOf(fixture, { model: 'model-b' })
      expect(stateA.coverage).toBe(1)
      expect(stateA.modelKey).not.toBe(stateB.modelKey)

      const hits = await fixture.host.search({ kbIds: [kbId], query: '季度合规' })
      expect(hits.every((hit) => hit.searchMode === 'hybrid')).toBe(true)
    } finally {
      await fixture.close()
    }
  })
})

// ---------------------------------------------------------------------------
// 6. 同名模型 dims 漂移：不得旧 key 空扫标 hybrid；切回历史 dims 立即复用
// ---------------------------------------------------------------------------

describe('knowledge hybrid search: same-model dims drift', () => {
  it('never scans the stale key, re-plans against the live dims, and reuses restored 1024 coverage without re-backfill', async () => {
    const fixture = await createHybridFixture({ chunkCount: 20 })
    try {
      const kbId = await firstKbId(fixture)
      const historyDims = 1024
      fixture.server.setDims(historyDims)
      await seedAllEmbeddings(fixture, { dims: historyDims })

      const baseline = await fixture.host.search({ kbIds: [kbId], query: '季度合规' })
      expect(baseline.every((hit) => hit.searchMode === 'hybrid')).toBe(true)
      const batchesBeforeDrift = fixture.server.batchCount()

      // 端点改返 1536 维：查询不得用旧 1024 key 空扫后标 hybrid。
      fixture.server.setDims(1536)
      fixture.server.setBatchMode('http-500')
      const drifted = await fixture.host.search({ kbIds: [kbId], query: '季度合规' })
      expect(drifted.length).toBeGreaterThan(0)
      expect(drifted.every((hit) => hit.searchMode === 'fts-backfilling')).toBe(true)
      // 定向补跑按活体 1536 key 尝试（批次请求发生），且失败不写回任何 1536 行。
      await vi.waitFor(() => {
        expect(fixture.server.batchCount()).toBeGreaterThan(batchesBeforeDrift)
      }, { timeout: 5_000 })
      const liveWhileDrifted = await coverageOf(fixture)
      expect(liveWhileDrifted.dims).toBe(historyDims)
      expect(liveWhileDrifted.coverage).toBe(1)

      // 服务切回 1024：立即复用旧覆盖进入 hybrid，且不触发重补。
      fixture.server.setDims(historyDims)
      fixture.server.setBatchMode('ok')
      const batchesBeforeRestore = fixture.server.batchCount()
      const restored = await fixture.host.search({ kbIds: [kbId], query: '季度合规' })
      expect(restored.every((hit) => hit.searchMode === 'hybrid')).toBe(true)
      await new Promise((resolve) => setTimeout(resolve, 100))
      expect(fixture.server.batchCount()).toBe(batchesBeforeRestore)
      const state = await coverageOf(fixture)
      expect(state.dims).toBe(historyDims)
      expect(state.coverage).toBe(1)
    } finally {
      await fixture.close()
    }
  })

  /**
   * G4-I1 复现夹具：历史 dims 全量覆盖（早时间戳）+ 漂移 dims 部分写入
   * 16/20 = 80%（晚时间戳）。`MAX(updated_at)` 主返回会选中部分覆盖的漂移 key。
   */
  async function seedPartialDrift(fixture: HybridFixture): Promise<string> {
    const kbId = await firstKbId(fixture)
    const seed = (dims: number, count: number, updatedAt: number): Promise<void> =>
      fixture.storage.putEmbeddingsBatch(kbId, fixture.chunkIds.slice(0, count).map((chunkId) => ({
        chunkId,
        modelKey: computeEmbeddingModelKey(fixture.server.baseUrl, MODEL, dims),
        dims,
        vector: encodeUnitVectorBlob(fixedUnitVector(dims)),
      })), updatedAt)
    await seed(DIMS, fixture.chunkIds.length, 1_000)
    await seed(16, 16, 2_000)
    return kbId
  }

  it('reuses fully-covered historical dims after a partial newer-dims write, immediately hybrid even across restart', async () => {
    const fixture = await createHybridFixture({ chunkCount: 20 })
    try {
      const kbId = await seedPartialDrift(fixture)
      // 端点已切回历史 dims；批次一律 500：恢复绝不依赖任何重补写库。
      fixture.server.setBatchMode('http-500')
      // 主返回仍按最新 updated_at 选漂移 key（80%），历史 dims 覆盖完好。
      expect((await coverageOf(fixture)).dims).toBe(16)
      expect((await coverageOf(fixture, { dims: DIMS })).coverage).toBe(1)

      const hits = await fixture.host.search({ kbIds: [kbId], query: '季度合规' })
      expect(hits.length).toBeGreaterThan(0)
      expect(hits.every((hit) => hit.searchMode === 'hybrid')).toBe(true)

      // 重启 Host 后同样立即复用历史覆盖，不得永久锁死 fts-backfilling。
      await fixture.disposeHostAndReopen()
      const after = await fixture.host.search({ kbIds: [kbId], query: '季度合规' })
      expect(after.length).toBeGreaterThan(0)
      expect(after.every((hit) => hit.searchMode === 'hybrid')).toBe(true)
    } finally {
      await fixture.close()
    }
  })

  it('completes the partial newer-dims coverage by targeted backfill when the endpoint stays on the drifted dims', async () => {
    const fixture = await createHybridFixture({ chunkCount: 20 })
    try {
      const kbId = await seedPartialDrift(fixture)
      fixture.server.setDims(16)
      const drifted = await fixture.host.search({ kbIds: [kbId], query: '季度合规' })
      expect(drifted.length).toBeGreaterThan(0)
      expect(drifted.every((hit) => hit.searchMode === 'fts-backfilling')).toBe(true)
      // 活体仍在漂移 dims：定向续补剩余 4 片至 100%，随后检索升级 hybrid。
      await vi.waitFor(async () => {
        expect((await coverageOf(fixture, { dims: 16 })).coverage).toBe(1)
      }, { timeout: 10_000 })
      const restored = await fixture.host.search({ kbIds: [kbId], query: '季度合规' })
      expect(restored.every((hit) => hit.searchMode === 'hybrid')).toBe(true)
    } finally {
      await fixture.close()
    }
  })
})

// ---------------------------------------------------------------------------
// 7. 维护排空与补偿排期
// ---------------------------------------------------------------------------

interface MaintenanceFixture extends HybridFixture {
  readonly kbId: string
}

async function createMaintenanceFixture(): Promise<MaintenanceFixture> {
  const fixture = await createHybridFixture({ chunkCount: 2 })
  const kbId = await firstKbId(fixture)
  // 维护用例用真实源文件：重绑/重建会重新提取，产生新 chunkId，覆盖率归零后才可观测补偿补跑。
  writeFileSync(join(fixture.sourceDir, 'policy.md'), '# 制度\n\n季度合规 修订前内容\n')
  await fixture.host.sync(kbId)
  await vi.waitFor(async () => {
    expect((await coverageOf(fixture)).coverage).toBe(1)
  }, { timeout: 10_000 })
  return Object.assign(fixture, { kbId })
}

describe('knowledge hybrid search: maintenance drain and compensation', () => {
  it('awaits the embedding drain before rebind replaces slices and reschedules after the host unlocks (rebindSucceeded)', async () => {
    const fixture = await createMaintenanceFixture()
    try {
      const { kbId, sourceDir } = fixture
      // 先制造一次在途补跑（改内容触发重新提取 → 新 chunk 覆盖率归零 → 后台补跑）。
      writeFileSync(join(sourceDir, 'policy.md'), '# 制度\n\n季度合规 修订后内容 第一批\n')
      const future = new Date(Date.now() + 60_000)
      utimesSync(join(sourceDir, 'policy.md'), future, future)
      fixture.holdNextPutBatch()
      await fixture.host.sync(kbId)
      await vi.waitFor(() => { expect(fixture.putBatchHeld()).toBe(true) }, { timeout: 10_000 })

      // 执行重绑：stopSequence 必须 await cancelAndDrainKb，写入尚未释放前 update 不得完成。
      renameSync(sourceDir, `${sourceDir}-moved`)
      writeFileSync(join(`${sourceDir}-moved`, 'policy.md'), '# 制度\n\n季度合规 重绑后新内容 第二批\n')
      const movedFuture = new Date(Date.now() + 120_000)
      utimesSync(join(`${sourceDir}-moved`, 'policy.md'), movedFuture, movedFuture)
      const requestsBeforeRebind = fixture.server.requestCount()
      let updateSettled = false
      const updating = fixture.host.update(kbId, { sourceDir: `${sourceDir}-moved` })
      updating.then(() => { updateSettled = true }, () => { updateSettled = true })
      await new Promise((resolve) => setTimeout(resolve, 120))
      expect(updateSettled).toBe(false)
      fixture.releasePutBatch()
      await updating
      expect(fixture.host.get(kbId)?.sourceDir).toBe(realpathSync(`${sourceDir}-moved`))

      // 解锁后的补偿排期：重绑对账重提取出的新切片在更新返回后被补跑补齐。
      await vi.waitFor(async () => {
        expect((await coverageOf(fixture)).coverage).toBe(1)
      }, { timeout: 10_000 })
      expect(fixture.server.requestCount()).toBeGreaterThan(requestsBeforeRebind)
    } finally {
      await fixture.close()
    }
  })

  it('awaits the embedding drain before shutting down SQLite and deleting the KB directory (remove)', async () => {
    const fixture = await createMaintenanceFixture()
    try {
      const { kbId, sourceDir } = fixture
      writeFileSync(join(sourceDir, 'policy.md'), '# 制度\n\n季度合规 删除前新内容\n')
      const future = new Date(Date.now() + 60_000)
      utimesSync(join(sourceDir, 'policy.md'), future, future)
      fixture.holdNextPutBatch()
      await fixture.host.sync(kbId)
      await vi.waitFor(() => { expect(fixture.putBatchHeld()).toBe(true) }, { timeout: 10_000 })

      const closeCallsBefore = fixture.closeKbCalls()
      let removeSettled = false
      const removing = fixture.host.remove(kbId)
      removing.then(() => { removeSettled = true }, () => { removeSettled = true })
      await new Promise((resolve) => setTimeout(resolve, 120))
      expect(removeSettled).toBe(false)
      // 尚未排空：绝不先关库。
      expect(fixture.closeKbCalls()).toBe(closeCallsBefore)
      fixture.releasePutBatch()
      await removing
      expect(fixture.closeKbCalls()).toBeGreaterThan(closeCallsBefore)
      expect(fixture.host.get(kbId)).toBeUndefined()
    } finally {
      await fixture.close()
    }
  })

  it('reschedules immediately after a successful rebuild and recovers boot-unchanged KBs through the lazy search path', async () => {
    const fixture = await createMaintenanceFixture()
    try {
      const { kbId } = fixture
      const requestsBeforeRebuild = fixture.server.requestCount()
      await fixture.host.rebuild(kbId)
      // 重建产生新 chunkId：覆盖率归零；不靠搜索，补偿排期把覆盖补回 100%。
      await vi.waitFor(async () => {
        expect((await coverageOf(fixture)).coverage).toBe(1)
      }, { timeout: 10_000 })
      expect(fixture.server.requestCount()).toBeGreaterThan(requestsBeforeRebuild)

      // 重启（库未变化）：允许由检索懒恢复，search 直接拿到 hybrid。
      await fixture.disposeHostAndReopen()
      const hits = await fixture.host.search({ kbIds: [kbId], query: '季度合规' })
      expect(hits.length).toBeGreaterThan(0)
      expect(hits.every((hit) => hit.searchMode === 'hybrid')).toBe(true)
    } finally {
      await fixture.close()
    }
  })

  it('reschedules after a completed retrySkipped and never cancels the backfill for a zero-candidate retry', async () => {
    const root = makeRoot('kb-hybrid-retry-')
    const profileDir = join(root, 'profile')
    const sourceDir = join(root, 'source')
    mkdirSync(profileDir, { recursive: true })
    mkdirSync(sourceDir, { recursive: true })
    const server = await startFakeEmbeddingServer()
    const settings = structuredClone({
      ...defaultSettings,
      models: [{
        id: 'vision-entry',
        name: '视觉模型',
        base_url: 'http://127.0.0.1:9/v1',
        model: 'vlm-model',
        api_key: '',
        supports_vision: true,
      }],
      active_model_id: 'vision-entry',
      knowledge_vision_model_id: '',
      knowledge_embedding: { enabled: true, base_url: server.baseUrl, model: MODEL, api_key: '' },
    }) as AppSettings
    const rawStorage = createKnowledgeStorageClient()
    let holdPut = false
    let putGate: Deferred<void> | null = null
    // 闭包外赋值不被控制流收窄：经函数读取，避免 TS 把 putGate 固定为 null。
    const releaseHeldBatch = (): void => { putGate?.resolve() }
    const storage: KnowledgeStorageClient = {
      ...rawStorage,
      putEmbeddingsBatch: async (kbId, items, updatedAt) => {
        if (holdPut) {
          holdPut = false
          const gate = deferred<void>()
          putGate = gate
          await gate.promise
          putGate = null
        }
        return rawStorage.putEmbeddingsBatch(kbId, items, updatedAt)
      },
    }
    const host = createKnowledgeHost({
      profileDir,
      storageOverrideForTest: storage,
      readSettings: () => settings,
      debounceMs: 60_000,
      writeStableMs: 0,
      reconcileIntervalMs: 600_000,
      watchFactory: (() => createFakeWatcher()) as SyncWatchFactory,
    })
    await host.start()
    try {
      const kb = await host.create({ name: '补跑库', sourceDir, autoOrganize: false })
      await host.sync(kb.id)
      await host.update(kb.id, { watchPaused: true })

      // 真实文件 + 「旧指纹 + needs-vision」历史行：retrySkipped 会重新提取为 indexed。
      const filePath = join(sourceDir, 'retry-doc.txt')
      const content = '季度合规 补跑正文内容\n'
      writeFileSync(filePath, content)
      await rawStorage.upsertDocument(kb.id, {
        relPath: 'retry-doc.txt',
        normPath: 'retry-doc.txt',
        sha256: 'seed-sha-retry-doc',
        size: Buffer.byteLength(content),
        mtimeMs: Date.now(),
        format: 'txt',
        extractMode: 'none',
        extractConfigHash: 'cfg-m1-legacy',
        status: 'skipped',
        statusReason: 'needs-vision',
        chunks: [],
      })
      const accepted = await host.retrySkipped(kb.id)
      expect(accepted).toEqual({ accepted: true, queuedCount: 1 })
      await vi.waitFor(async () => {
        const docs = await rawStorage.listDocs(kb.id)
        expect(docs.docs.find((doc) => doc.relPath === 'retry-doc.txt')?.status).toBe('indexed')
      }, { timeout: 15_000 })
      // done 收口解锁后的补偿排期：新切片被补跑覆盖。
      await vi.waitFor(async () => {
        const state = await rawStorage.resolveEmbeddingModelState(kb.id, server.baseUrl, MODEL)
        expect(state.coverage).toBe(1)
      }, { timeout: 15_000 })

      // 再制造一次在途补跑（新增文件走 sync 提交），然后零候选 retry 不得取消它。
      writeFileSync(join(sourceDir, 'retry-doc-2.txt'), '季度合规 第二份补跑正文\n')
      holdPut = true
      await host.sync(kb.id)
      await vi.waitFor(() => { expect(putGate !== null).toBe(true) }, { timeout: 15_000 })
      const zero = await host.retrySkipped(kb.id)
      expect(zero).toEqual({ accepted: true, queuedCount: 0 })
      releaseHeldBatch()
      await vi.waitFor(async () => {
        const state = await rawStorage.resolveEmbeddingModelState(kb.id, server.baseUrl, MODEL)
        expect(state.coverage).toBe(1)
      }, { timeout: 15_000 })
      const docs = await rawStorage.listDocs(kb.id)
      expect(docs.docs.filter((doc) => doc.relPath.startsWith('retry-doc')).every((doc) => doc.status === 'indexed')).toBe(true)
    } finally {
      await host.dispose()
      await rawStorage.dispose(900)
      await server.close()
    }
  }, 60_000)

  it('auto-backfills a newly created KB to full coverage without any search, manual sync or settings change', async () => {
    const root = makeRoot('kb-create-backfill-')
    const profileDir = join(root, 'profile')
    const sourceDir = join(root, 'source')
    mkdirSync(profileDir, { recursive: true })
    mkdirSync(sourceDir, { recursive: true })
    writeFileSync(join(sourceDir, 'policy.md'), '# 制度\n\n季度合规 资产盘点记录\n')
    const server = await startFakeEmbeddingServer()
    const settings = structuredClone({
      ...defaultSettings,
      knowledge_embedding: { enabled: true, base_url: server.baseUrl, model: MODEL, api_key: '' },
    }) as AppSettings
    const rawStorage = createKnowledgeStorageClient()
    const host = createKnowledgeHost({
      profileDir,
      storageOverrideForTest: rawStorage,
      readSettings: () => settings,
      debounceMs: 60_000,
      writeStableMs: 0,
      reconcileIntervalMs: 600_000,
      watchFactory: (() => createFakeWatcher()) as SyncWatchFactory,
    })
    await host.start()
    try {
      // 首个库 stagger === 0：startKb 立即异步对账，可能早于注册表 commit 提交。
      // 零 search / sync / notifySettingsChanged：create 提交后的补偿排期必须
      // 独立保证新库切片被自动补跑到 100%（G4-I3，与 organizer R2-4 同口径）。
      const kb = await host.create({ name: '新建自动回填库', sourceDir, autoOrganize: false })
      await vi.waitFor(async () => {
        const state = await rawStorage.resolveEmbeddingModelState(kb.id, server.baseUrl, MODEL)
        expect(state.eligibleChunks).toBeGreaterThan(0)
        expect(state.coverage).toBe(1)
      }, { timeout: 15_000 })
    } finally {
      await host.dispose()
      await rawStorage.dispose(900)
      await server.close()
    }
  }, 30_000)
})

// ---------------------------------------------------------------------------
// 8. 失败可见性与退场预算
// ---------------------------------------------------------------------------

describe('knowledge hybrid search: failure visibility and dispose budget', () => {
  it('records exactly one masked file_error without relPath, readable via filter:alerts', async () => {
    const fixture = await createHybridFixture({ chunkCount: 4 })
    try {
      const kbId = await firstKbId(fixture)
      // G4-I2：落盘的补跑失败必须同时经 onEvent 实时推送，而非仅靠轮询重读。
      const pushed: Array<{ kbId: string; summary: string }> = []
      fixture.host.onEvent((eventKbId, event) => {
        pushed.push({ kbId: eventKbId, summary: event.summary })
      })
      fixture.server.setBatchMode('invalid-json')
      const first = await fixture.host.search({ kbIds: [kbId], query: '季度合规' })
      expect(first.every((hit) => hit.searchMode === 'fts-backfilling')).toBe(true)

      const alerts = await vi.waitFor(async () => {
        const events = await fixture.host.getEvents(kbId, { filter: 'alerts' })
        const failure = events.filter((event) => event.kind === 'file_error' && event.summary.startsWith('向量回填失败：'))
        expect(failure.length).toBe(1)
        return events
      }, { timeout: 10_000 })
      const failure = alerts.find((event) => event.kind === 'file_error' && event.summary.startsWith('向量回填失败：'))
      expect(failure).toMatchObject({ kind: 'file_error', level: 'error', summary: '向量回填失败：响应无效' })
      expect(failure?.relPath).toBeUndefined()
      expect(JSON.stringify(failure)).not.toContain('sk-live-abcdefghijklmnop')
      expect(pushed.filter((entry) => entry.kbId === kbId && entry.summary === '向量回填失败：响应无效')).toHaveLength(1)

      // 第二次搜索仍在退避窗口内：同一失败签名不得重复落盘。
      const second = await fixture.host.search({ kbIds: [kbId], query: '季度合规' })
      expect(second.every((hit) => hit.searchMode === 'fts-backfilling')).toBe(true)
      await new Promise((resolve) => setTimeout(resolve, 150))
      const after = await fixture.host.getEvents(kbId, { filter: 'alerts' })
      expect(after.filter((event) => event.kind === 'file_error' && event.summary.startsWith('向量回填失败：'))).toHaveLength(1)
      expect(pushed.filter((entry) => entry.kbId === kbId && entry.summary === '向量回填失败：响应无效')).toHaveLength(1)
    } finally {
      await fixture.close()
    }
  })

  it('maps redirect-blocked backfill failures to the short Chinese reason', async () => {
    const embeddingFetch: typeof fetch = async () =>
      new Response(null, { status: 302, headers: { location: 'http://127.0.0.1:1/other' } })
    const fixture = await createHybridFixture({ chunkCount: 2, embeddingFetch })
    try {
      const kbId = await firstKbId(fixture)
      const first = await fixture.host.search({ kbIds: [kbId], query: '季度合规' })
      expect(first.every((hit) => hit.searchMode === 'fts-backfilling')).toBe(true)
      const failure = await vi.waitFor(async () => {
        const events = await fixture.host.getEvents(kbId, { filter: 'alerts' })
        const found = events.find((event) => event.kind === 'file_error' && event.summary.startsWith('向量回填失败：'))
        expect(found).toBeDefined()
        return found!
      }, { timeout: 10_000 })
      // G4-M3：已知错误码必须映射短中文原因，而非回落脱敏整句。
      expect(failure.summary).toBe('向量回填失败：重定向被拦截')
      expect(failure.detail).toContain('redirect-blocked')
    } finally {
      await fixture.close()
    }
  })

  it('disposes within the 950 ms budget while a batch embedding request is in flight', async () => {
    const fixture = await createHybridFixture({ chunkCount: 4 })
    const kbId = await firstKbId(fixture)
    fixture.server.setBatchMode('hang')
    await fixture.host.search({ kbIds: [kbId], query: '季度合规' })
    await vi.waitFor(() => { expect(fixture.server.batchCount()).toBeGreaterThan(0) }, { timeout: 5_000 })
    const started = performance.now()
    await fixture.host.dispose()
    const elapsed = performance.now() - started
    expect(elapsed).toBeLessThan(DEFAULT_KNOWLEDGE_DISPOSE_BUDGET_MS)
    await fixture.close()
  }, 20_000)
})

// ---------------------------------------------------------------------------
// 9. `embeddingFetch` 测试缝：检索路径的 embedQuery 必须走注入 fetch
// ---------------------------------------------------------------------------

describe('knowledge hybrid search: embeddingFetch test seam', () => {
  it('sends the search-path query embedding through the injected embeddingFetch and never touches the real endpoint', async () => {
    const calls: { url: string; body: string }[] = []
    const embeddingFetch: typeof fetch = async (input, init) => {
      calls.push({ url: String(input), body: typeof init?.body === 'string' ? init.body : '' })
      return new Response(JSON.stringify({
        data: [{ index: 0, embedding: fixedUnitVector(DIMS) }],
      }), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    const contents = Array.from(
      { length: 4 },
      (_, index) => `第 ${String(index)} 号切片：资产盘点记录与固定资产编号`,
    )
    const fixture = await createHybridFixture({ contents, embeddingFetch })
    try {
      const kbId = await firstKbId(fixture)
      await seedAllEmbeddings(fixture)
      // 查询词与文档零字面重叠：命中只能来自注入缝返回的向量臂。
      expect(await fixture.storage.searchFts(kbId, '混合检索库', '旅行报销指引', 60)).toEqual([])
      const hits = await fixture.host.search({ kbIds: [kbId], query: '旅行报销指引' })
      expect(hits.length).toBeGreaterThan(0)
      expect(hits.every((hit) => hit.searchMode === 'hybrid')).toBe(true)

      // 查询 Embedding 恰好经注入缝发出一次（POST /v1/embeddings），本地真实服务零请求：
      // 若装配漏传 fetchImpl，查询会穿透到全局 fetch 而此处计数为零。
      expect(calls).toHaveLength(1)
      expect(calls[0]?.url).toBe(`${fixture.server.baseUrl}/embeddings`)
      expect(calls[0]?.body).toContain('旅行报销指引')
      expect(fixture.server.requestCount()).toBe(0)
    } finally {
      await fixture.close()
    }
  })
})
