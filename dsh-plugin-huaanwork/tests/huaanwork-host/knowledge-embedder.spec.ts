/**
 * M2-3 Task 3：`/v1/embeddings` 客户端、`testEmbeddingEndpoint` 与并发 1 后台
 * 补跑控制器（规格 §7.2 / 计划 Task 3）。
 *
 * 所有 HTTP 都经注入的 `fetchImpl` 走真实 `knowledgeHttpFetch`（门禁、重定向、
 * 截断、脱敏直路复用），测试只伪造上游响应与真实存储回调。
 */

import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  EMBED_BACKFILL_BATCH_SIZE,
  EMBED_BACKFILL_BATCH_TIMEOUT_MS,
  EMBED_QUERY_TIMEOUT_MS,
  buildEmbeddingsUrl,
  createEmbeddingBackfillController,
  embedQuery,
  testEmbeddingEndpoint,
  type EmbeddingBackfillController,
  type EmbeddingBackfillDeps,
  type ResolvedEmbeddingConfig,
} from '../../src/huaanwork-host/knowledge/embedder.ts'
import {
  computeEmbeddingModelKey,
  decodeQueryUnitVector,
} from '../../src/huaanwork-host/knowledge/embedding-math.ts'
import type {
  EmbeddingCoverageState,
  EmbeddingWriteItem,
  MissingEmbeddingChunk,
} from '../../src/huaanwork-host/knowledge/storage-protocol.ts'

const BASE_URL = 'http://127.0.0.1:11434/v1'
const MODEL = 'bge-m3'

function enabledConfig(overrides: Partial<ResolvedEmbeddingConfig> = {}): ResolvedEmbeddingConfig {
  return {
    enabled: true,
    allowNetwork: false,
    baseUrl: BASE_URL,
    model: MODEL,
    apiKey: '',
    ...overrides,
  }
}

interface FetchCall {
  readonly url: string
  readonly init: RequestInit | undefined
  readonly body: unknown
  readonly headers: Record<string, string> | undefined
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

/** 记录一次 `fetchImpl` 调用；`body` 尽力按 JSON 解析，便于断言请求形状。 */
function recordCall(input: string | URL | Request, init?: RequestInit): FetchCall {
  let body: unknown
  if (typeof init?.body === 'string') {
    try {
      body = JSON.parse(init.body)
    } catch {
      body = init.body
    }
  }
  return {
    url: String(input),
    init,
    body,
    headers: init?.headers as Record<string, string> | undefined,
  }
}

async function captureError(promise: Promise<unknown>): Promise<Error & { errorCode?: string }> {
  try {
    await promise
  } catch (error) {
    return error as Error & { errorCode?: string }
  }
  throw new Error('expected the promise to reject')
}

/** 等待若干轮真实宏任务（配合仅伪造 setTimeout 的 fake timers 使用）。 */
async function flushMacrotasks(times = 6): Promise<void> {
  for (let index = 0; index < times; index += 1) {
    await new Promise<void>((resolve) => setImmediate(resolve))
  }
}

async function waitFor(predicate: () => boolean, label = 'condition'): Promise<void> {
  for (let attempt = 0; attempt < 1_000; attempt += 1) {
    if (predicate()) return
    await new Promise<void>((resolve) => setImmediate(resolve))
  }
  throw new Error(`timed out waiting for ${label}`)
}

function chunk(chunkId: string, content = chunkId): MissingEmbeddingChunk {
  return { chunkId, docId: 'doc-1', content }
}

function decodeBlob(blob: Uint8Array): number[] {
  const view = new DataView(blob.buffer, blob.byteOffset, blob.byteLength)
  const values: number[] = []
  for (let index = 0; index < blob.byteLength / 4; index += 1) {
    values.push(view.getFloat32(index * 4, true))
  }
  return values
}

function emptyCoverage(): EmbeddingCoverageState {
  return { modelKey: null, dims: null, eligibleChunks: 0, embeddedChunks: 0, coverage: 1 }
}

/** 假存储：按 `(kbId, modelKey)` 记录已写 chunk，listMissing 只返回仍缺失的。 */
function createFakeStore(chunksByKb: Record<string, readonly MissingEmbeddingChunk[]>) {
  const written = new Map<string, Set<string>>()
  const listMissingCalls: Array<{ kbId: string; modelKey: string | null; limit: number }> = []
  const putBatchCalls: Array<{ kbId: string; items: readonly EmbeddingWriteItem[] }> = []
  const storeKey = (kbId: string, modelKey: string): string => `${kbId}\u0000${modelKey}`
  const listMissing: EmbeddingBackfillDeps['listMissing'] = async (kbId, modelKey, limit) => {
    listMissingCalls.push({ kbId, modelKey, limit })
    const chunks = chunksByKb[kbId] ?? []
    if (modelKey === null) return chunks.slice(0, limit)
    const writtenIds = written.get(storeKey(kbId, modelKey))
    return chunks.filter((entry) => writtenIds?.has(entry.chunkId) !== true).slice(0, limit)
  }
  const putBatch: EmbeddingBackfillDeps['putBatch'] = async (kbId, items) => {
    putBatchCalls.push({ kbId, items })
    for (const item of items) {
      const key = storeKey(kbId, item.modelKey)
      let ids = written.get(key)
      if (ids === undefined) {
        ids = new Set<string>()
        written.set(key, ids)
      }
      ids.add(item.chunkId)
    }
  }
  return { listMissing, putBatch, listMissingCalls, putBatchCalls, written }
}

interface BackfillHarnessOptions {
  readonly config?: ResolvedEmbeddingConfig
  readonly resolveState?: EmbeddingBackfillDeps['resolveState']
  readonly listMissing?: EmbeddingBackfillDeps['listMissing']
  readonly putBatch?: EmbeddingBackfillDeps['putBatch']
  readonly appendFailure?: EmbeddingBackfillDeps['appendFailure']
  readonly fetch?: (call: FetchCall) => Response | Promise<Response>
}

interface BackfillHarness {
  readonly deps: EmbeddingBackfillDeps
  readonly fetchCalls: FetchCall[]
  readonly resolveStateCalls: Array<Parameters<EmbeddingBackfillDeps['resolveState']>>
  readonly appendFailureCalls: Array<{
    kbId: string
    failure: { modelKey: string | null; errorCode: string; message: string }
  }>
  setConfig(next: ResolvedEmbeddingConfig): void
  createController(): EmbeddingBackfillController
}

const controllers: EmbeddingBackfillController[] = []

function createBackfillHarness(options: BackfillHarnessOptions = {}): BackfillHarness {
  let currentConfig = options.config ?? enabledConfig()
  const fetchCalls: FetchCall[] = []
  const resolveStateCalls: Array<Parameters<EmbeddingBackfillDeps['resolveState']>> = []
  const appendFailureCalls: BackfillHarness['appendFailureCalls'] = []
  const fetchImpl: typeof fetch = async (input, init) => {
    const call = recordCall(input, init)
    fetchCalls.push(call)
    if (options.fetch === undefined) throw new Error(`unexpected fetch: ${call.url}`)
    return options.fetch(call)
  }
  const deps: EmbeddingBackfillDeps = {
    getConfig: () => currentConfig,
    resolveState: async (kbId, baseUrl, model, dims) => {
      resolveStateCalls.push([kbId, baseUrl, model, dims])
      return options.resolveState === undefined
        ? emptyCoverage()
        : options.resolveState(kbId, baseUrl, model, dims)
    },
    listMissing: options.listMissing ?? (async () => []),
    putBatch: options.putBatch ?? (async () => {}),
    appendFailure: async (kbId, failure) => {
      appendFailureCalls.push({ kbId, failure })
      if (options.appendFailure !== undefined) await options.appendFailure(kbId, failure)
    },
    fetchImpl,
  }
  return {
    deps,
    fetchCalls,
    resolveStateCalls,
    appendFailureCalls,
    setConfig: (next) => {
      currentConfig = next
    },
    createController: () => {
      const controller = createEmbeddingBackfillController(deps)
      controllers.push(controller)
      return controller
    },
  }
}

afterEach(async () => {
  await Promise.race([
    Promise.allSettled(controllers.splice(0).map((controller) => controller.dispose())),
    new Promise<void>((resolve) => setTimeout(resolve, 500)),
  ])
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

// ---------------------------------------------------------------------------
// 常量与 URL 归一
// ---------------------------------------------------------------------------

describe('embedder constants and buildEmbeddingsUrl', () => {
  it('exposes the mandated timeout and batch constants verbatim', () => {
    expect(EMBED_QUERY_TIMEOUT_MS).toBe(5_000)
    expect(EMBED_BACKFILL_BATCH_TIMEOUT_MS).toBe(30_000)
    expect(EMBED_BACKFILL_BATCH_SIZE).toBe(16)
  })

  it('normalizes bare, /v1 and /v1/embeddings forms to a single endpoint URL', () => {
    expect(buildEmbeddingsUrl('http://127.0.0.1:11434/v1')).toBe('http://127.0.0.1:11434/v1/embeddings')
    expect(buildEmbeddingsUrl('http://127.0.0.1:11434')).toBe('http://127.0.0.1:11434/v1/embeddings')
    expect(buildEmbeddingsUrl('http://127.0.0.1:11434/v1/embeddings')).toBe(
      'http://127.0.0.1:11434/v1/embeddings',
    )
    expect(buildEmbeddingsUrl('http://127.0.0.1:11434/v1/')).toBe('http://127.0.0.1:11434/v1/embeddings')
    expect(() => buildEmbeddingsUrl('http://u:p@127.0.0.1:11434/v1')).toThrow()
  })
})

// ---------------------------------------------------------------------------
// embedQuery：请求形状、严格响应校验与错误收敛
// ---------------------------------------------------------------------------

describe('embedQuery', () => {
  it('sends the OpenAI embeddings body and returns L2 unit vectors with the exact model key', async () => {
    const calls: FetchCall[] = []
    const result = await embedQuery(
      enabledConfig({ apiKey: 'local-key-123456' }),
      '查询文本',
      {
        allowNetwork: false,
        fetchImpl: async (input, init) => {
          calls.push(recordCall(input, init))
          return jsonResponse({ data: [{ embedding: [3, 4] }] })
        },
      },
    )
    expect(calls).toHaveLength(1)
    expect(calls[0]!.url).toBe(`${BASE_URL}/embeddings`)
    expect(calls[0]!.init?.method).toBe('POST')
    expect(calls[0]!.init?.redirect).toBe('manual')
    expect(calls[0]!.headers?.['Content-Type']).toBe('application/json')
    expect(calls[0]!.headers?.Authorization).toBe('Bearer local-key-123456')
    expect(calls[0]!.body).toEqual({ model: MODEL, input: '查询文本' })
    expect(result.dims).toBe(2)
    expect(result.modelKey).toBe(computeEmbeddingModelKey(BASE_URL, MODEL, 2))
    expect(Array.from(result.unitVector)).toEqual(Array.from(decodeQueryUnitVector([3, 4])))
    expect(result.unitVectorBytes.byteLength).toBe(8)
    expect(decodeBlob(result.unitVectorBytes)[0]).toBeCloseTo(0.6, 6)
    expect(decodeBlob(result.unitVectorBytes)[1]).toBeCloseTo(0.8, 6)
  })

  it('trims the model in the request body to match the canonical model key', async () => {
    const calls: FetchCall[] = []
    const result = await embedQuery(
      enabledConfig({ model: `  ${MODEL}  ` }),
      '查询文本',
      {
        allowNetwork: false,
        fetchImpl: async (input, init) => {
          calls.push(recordCall(input, init))
          return jsonResponse({ data: [{ embedding: [3, 4] }] })
        },
      },
    )
    // G4-M2：请求体与 computeEmbeddingModelKey 同口径 trim，端点收到的模型名
    // 必须与派生 key 的模型名一致，不得把首尾空白发给上游。
    expect(calls[0]!.body).toEqual({ model: MODEL, input: '查询文本' })
    expect(result.modelKey).toBe(computeEmbeddingModelKey(BASE_URL, MODEL, 2))
  })

  it('never sends an Authorization header for an empty api key (Ollama/vLLM local)', async () => {
    let seenHeaders: Record<string, string> | undefined
    await embedQuery(enabledConfig({ apiKey: '' }), 'ping', {
      allowNetwork: false,
      fetchImpl: async (_input, init) => {
        seenHeaders = init?.headers as Record<string, string> | undefined
        return jsonResponse({ data: [{ embedding: [1, 0] }] })
      },
    })
    expect(seenHeaders).toBeDefined()
    expect(seenHeaders).not.toHaveProperty('Authorization')
  })

  it('blocks public endpoints under LAN-only mode without network I/O', async () => {
    let fetchCalls = 0
    const error = await captureError(
      embedQuery(enabledConfig({ baseUrl: 'https://api.openai.com/v1' }), 'ping', {
        allowNetwork: false,
        fetchImpl: async () => {
          fetchCalls += 1
          return jsonResponse({ data: [{ embedding: [1, 0] }] })
        },
      }),
    )
    expect(error.errorCode).toBe('network-blocked')
    expect(fetchCalls).toBe(0)
  })

  it('rejects 301/302 redirects instead of following them', async () => {
    for (const status of [301, 302]) {
      let fetchCalls = 0
      const error = await captureError(
        embedQuery(enabledConfig(), 'ping', {
          allowNetwork: false,
          fetchImpl: async () => {
            fetchCalls += 1
            return new Response('moved', { status, headers: { location: 'https://api.openai.com/v1' } })
          },
        }),
      )
      expect(error.errorCode).toBe('redirect-blocked')
      expect(fetchCalls).toBe(1)
    }
  })

  it('converges a 5-second default timeout to a masked timeout error', async () => {
    const error = await captureError(
      embedQuery(enabledConfig(), 'ping', {
        allowNetwork: false,
        timeoutMs: 25,
        fetchImpl: (_input, init) =>
          new Promise<Response>((_resolve, reject) => {
            const signal = init?.signal
            if (signal === undefined || signal === null) {
              reject(new Error('missing combined abort signal'))
              return
            }
            if (signal.aborted) {
              reject(signal.reason)
              return
            }
            signal.addEventListener('abort', () => reject(signal.reason), { once: true })
          }),
      }),
    )
    expect(error.errorCode).toBe('timeout')
  })

  it('maps transport failures to network-error with a masked message', async () => {
    const error = await captureError(
      embedQuery(enabledConfig(), 'ping', {
        allowNetwork: false,
        fetchImpl: async () => {
          throw new TypeError('getaddrinfo ENOTFOUND upstream Authorization: Bearer sk-secret-abc999')
        },
      }),
    )
    expect(error.errorCode).toBe('network-error')
    expect(error.message).not.toContain('sk-secret-abc999')
  })

  it('rejects truncated, malformed JSON, count mismatches, oversized dims, non-finite and zero-norm vectors', async () => {
    // 每次现造 Response：大响应体 clone() 会因未消费的 tee 分支反压而死锁。
    const cases: Array<{ label: string; makeResponse: () => Response }> = [
      {
        label: 'truncated',
        makeResponse: () => new Response(new Uint8Array(4 * 1024 * 1024 + 16).fill(0x20), { status: 200 }),
      },
      { label: 'invalid json', makeResponse: () => new Response('not json', { status: 200 }) },
      { label: 'missing data', makeResponse: () => jsonResponse({ ok: true }) },
      { label: 'zero vectors', makeResponse: () => jsonResponse({ data: [] }) },
      {
        label: 'two vectors',
        makeResponse: () => jsonResponse({ data: [{ embedding: [1, 0] }, { embedding: [0, 1] }] }),
      },
      {
        label: 'dims over 4096',
        makeResponse: () => jsonResponse({ data: [{ embedding: new Array(4_097).fill(1) }] }),
      },
      { label: 'non-finite', makeResponse: () => new Response('{"data":[{"embedding":[1e999]}]}', { status: 200 }) },
      { label: 'non-numeric', makeResponse: () => jsonResponse({ data: [{ embedding: ['1', '0'] }] }) },
      { label: 'zero norm', makeResponse: () => jsonResponse({ data: [{ embedding: [0, 0, 0] }] }) },
      { label: 'embedding not array', makeResponse: () => jsonResponse({ data: [{ embedding: 'nope' }] }) },
      { label: 'entry not object', makeResponse: () => jsonResponse({ data: ['nope'] }) },
    ]
    for (const testCase of cases) {
      const error = await captureError(
        embedQuery(enabledConfig(), 'ping', {
          allowNetwork: false,
          fetchImpl: async () => testCase.makeResponse(),
        }),
      )
      expect(error.errorCode, testCase.label).toBe('invalid-response')
      if (testCase.label === 'truncated') {
        // 证明走的是 4 MiB 截断分支，而不是把截断后的半截 JSON 当解析失败。
        expect(error.message).toContain(String(4 * 1024 * 1024))
      }
      // 校验消息必须脱敏且不回显上游正文。
      expect(error.message, testCase.label).not.toContain('internal stack trace')
    }
  })

  it('accepts a valid index of 0 and rejects a null, out-of-range, or non-integer index', async () => {
    const valid = await embedQuery(enabledConfig(), 'ping', {
      allowNetwork: false,
      fetchImpl: async () => jsonResponse({ data: [{ index: 0, embedding: [3, 4] }] }),
    })
    expect(valid.dims).toBe(2)

    const invalidBodies = [
      { data: [{ index: null, embedding: [3, 4] }] },
      { data: [{ index: 1, embedding: [3, 4] }] },
      { data: [{ index: 0.5, embedding: [3, 4] }] },
      { data: [{ index: -1, embedding: [3, 4] }] },
    ]
    for (const body of invalidBodies) {
      const error = await captureError(
        embedQuery(enabledConfig(), 'ping', {
          allowNetwork: false,
          fetchImpl: async () => jsonResponse(body),
        }),
      )
      expect(error.errorCode, JSON.stringify(body)).toBe('invalid-response')
    }
  })

  it('accepts responses above the default 2 MiB HTTP cap but below the 4 MiB embeddings cap', async () => {
    const padding = 'a'.repeat(3 * 1024 * 1024)
    const result = await embedQuery(enabledConfig(), 'ping', {
      allowNetwork: false,
      fetchImpl: async () => jsonResponse({ data: [{ embedding: [3, 4] }], padding }),
    })
    expect(result.dims).toBe(2)
  })
})

// ---------------------------------------------------------------------------
// testEmbeddingEndpoint：门禁、脱敏与成功形状
// ---------------------------------------------------------------------------

describe('testEmbeddingEndpoint', () => {
  it('gates public endpoints and plain internal hostnames without network I/O', async () => {
    for (const baseUrl of ['https://api.openai.com/v1', 'http://nas.internal:11434/v1']) {
      let fetchCalls = 0
      const outcome = await testEmbeddingEndpoint(
        { baseUrl, model: MODEL, apiKey: '' },
        false,
        async () => {
          fetchCalls += 1
          return jsonResponse({ data: [{ embedding: [1, 0] }] })
        },
      )
      expect(outcome.ok).toBe(false)
      if (!outcome.ok) expect(outcome.errorCode).toBe('network-blocked')
      expect(fetchCalls).toBe(0)
    }
  })

  it('lets loopback and *.local endpoints through the LAN gate', async () => {
    for (const baseUrl of ['http://127.0.0.1:11434/v1', 'http://gpu-box.local:11434/v1']) {
      let fetchCalls = 0
      const outcome = await testEmbeddingEndpoint({ baseUrl, model: MODEL, apiKey: '' }, false, async () => {
        fetchCalls += 1
        return jsonResponse({ data: [{ embedding: [1, 0] }] })
      })
      expect(outcome.ok, baseUrl).toBe(true)
      expect(fetchCalls).toBe(1)
    }
  })

  it('returns ok with dims, latency and model key for the mandated ping payload', async () => {
    const calls: FetchCall[] = []
    const outcome = await testEmbeddingEndpoint({ baseUrl: BASE_URL, model: MODEL, apiKey: '' }, false, async (input, init) => {
      calls.push(recordCall(input, init))
      return jsonResponse({ data: [{ embedding: [1, 0, 0, 0] }] })
    })
    expect(outcome.ok).toBe(true)
    if (outcome.ok) {
      expect(outcome.dims).toBe(4)
      expect(outcome.latencyMs).toBeGreaterThanOrEqual(0)
      expect(outcome.modelKey).toBe(computeEmbeddingModelKey(BASE_URL, MODEL, 4))
    }
    expect(calls[0]!.body).toEqual({ model: MODEL, input: 'ping' })
    expect(calls[0]!.headers).not.toHaveProperty('Authorization')
  })

  it('sends a Bearer header for a non-empty api key', async () => {
    let seenAuthorization: string | undefined
    const outcome = await testEmbeddingEndpoint(
      { baseUrl: BASE_URL, model: MODEL, apiKey: 'sk-test-abcdef123456' },
      false,
      async (_input, init) => {
        seenAuthorization = (init?.headers as Record<string, string> | undefined)?.Authorization
        return jsonResponse({ data: [{ embedding: [1, 0] }] })
      },
    )
    expect(outcome.ok).toBe(true)
    expect(seenAuthorization).toBe('Bearer sk-test-abcdef123456')
  })

  it('never echoes upstream error bodies or keys for 401/500', async () => {
    for (const status of [401, 500]) {
      let cancels = 0
      const body = new ReadableStream<Uint8Array>({
        pull(controller) {
          controller.enqueue(new TextEncoder().encode('sk-secret-abc999 internal stack trace'))
        },
        cancel() {
          cancels += 1
        },
      })
      const outcome = await testEmbeddingEndpoint(
        { baseUrl: BASE_URL, model: MODEL, apiKey: 'sk-secret-abc999' },
        false,
        async () => new Response(body, { status }),
      )
      expect(outcome.ok).toBe(false)
      if (!outcome.ok) {
        expect(outcome.errorCode).toBe('http-error')
        expect(outcome.message).not.toContain('internal stack trace')
        expect(outcome.message).not.toContain('sk-secret-abc999')
        expect(outcome.message).toContain(String(status))
      }
      expect(cancels).toBe(1)
    }
  })

  it('maps invalid upstream payloads to invalid-response', async () => {
    const outcome = await testEmbeddingEndpoint({ baseUrl: BASE_URL, model: MODEL, apiKey: '' }, false, async () =>
      jsonResponse({ data: [{ embedding: [0, 0] }] }),
    )
    expect(outcome.ok).toBe(false)
    if (!outcome.ok) expect(outcome.errorCode).toBe('invalid-response')
  })

  it('maps malformed base URLs to invalid-url without network I/O', async () => {
    let fetchCalls = 0
    const outcome = await testEmbeddingEndpoint({ baseUrl: 'not a url', model: MODEL, apiKey: '' }, false, async () => {
      fetchCalls += 1
      return jsonResponse({ data: [] })
    })
    expect(outcome.ok).toBe(false)
    if (!outcome.ok) expect(outcome.errorCode).toBe('invalid-url')
    expect(fetchCalls).toBe(0)
  })
})

// ---------------------------------------------------------------------------
// 后台补跑控制器
// ---------------------------------------------------------------------------

describe('createEmbeddingBackfillController gating', () => {
  it('sends zero requests when disabled, incomplete, or malformed', async () => {
    const configs: ResolvedEmbeddingConfig[] = [
      enabledConfig({ enabled: false }),
      enabledConfig({ baseUrl: '' }),
      enabledConfig({ model: '   ' }),
      enabledConfig({ baseUrl: 'not a url' }),
    ]
    for (const config of configs) {
      const harness = createBackfillHarness({ config })
      const controller = harness.createController()
      controller.scheduleKb('kb-1', { modelKey: 'key-a', dims: 2 })
      await flushMacrotasks()
      expect(harness.fetchCalls, JSON.stringify(config)).toHaveLength(0)
      expect(harness.resolveStateCalls).toHaveLength(0)
      expect(controller.getStatus('kb-1')).toBeUndefined()
    }
  })

  it('keeps reading the full config from the injected getConfig', async () => {
    const store = createFakeStore({ 'kb-1': [chunk('c1')] })
    const harness = createBackfillHarness({
      config: enabledConfig({ enabled: false }),
      listMissing: store.listMissing,
      putBatch: store.putBatch,
      fetch: async () => jsonResponse({ data: [{ embedding: [1, 0] }] }),
    })
    const controller = harness.createController()
    controller.scheduleKb('kb-1', { modelKey: 'key-a', dims: 2 })
    await flushMacrotasks()
    expect(harness.fetchCalls).toHaveLength(0)

    harness.setConfig(enabledConfig())
    controller.updateConfig()
    controller.scheduleKb('kb-1', { modelKey: computeEmbeddingModelKey(BASE_URL, MODEL, 2), dims: 2 })
    await waitFor(() => harness.fetchCalls.length === 1, 'post-enable fetch')
  })
})

describe('createEmbeddingBackfillController batching', () => {
  it('probes once with modelKey=null when no key exists, then adopts the response dims', async () => {
    const store = createFakeStore({ 'kb-1': [chunk('c1'), chunk('c2')] })
    const harness = createBackfillHarness({
      resolveState: async () => emptyCoverage(),
      listMissing: store.listMissing,
      putBatch: store.putBatch,
      fetch: async () => jsonResponse({ data: [{ embedding: [1, 0, 0] }, { embedding: [0, 1, 0] }] }),
    })
    const controller = harness.createController()
    controller.scheduleKb('kb-1')
    await waitFor(() => store.putBatchCalls.length > 0, 'probe batch write')
    await flushMacrotasks()

    expect(harness.resolveStateCalls).toEqual([['kb-1', BASE_URL, MODEL, undefined]])
    const expectedKey = computeEmbeddingModelKey(BASE_URL, MODEL, 3)
    expect(store.listMissingCalls[0]).toEqual({ kbId: 'kb-1', modelKey: null, limit: EMBED_BACKFILL_BATCH_SIZE })
    expect(store.putBatchCalls).toHaveLength(1)
    const items = store.putBatchCalls[0]!.items
    expect(items.map((item) => item.chunkId)).toEqual(['c1', 'c2'])
    for (const item of items) {
      expect(item.modelKey).toBe(expectedKey)
      expect(item.dims).toBe(3)
      expect(item.vector.byteLength).toBe(12)
    }
    expect(store.listMissingCalls.some((call) => call.modelKey === expectedKey)).toBe(true)
    expect(controller.getStatus('kb-1')).toBeUndefined()
  })

  it('discards a mismatched batch with zero writes and re-plans against the live key', async () => {
    const preselected = { modelKey: computeEmbeddingModelKey(BASE_URL, MODEL, 1_024), dims: 1_024 }
    const liveDims = 1_536
    const liveKey = computeEmbeddingModelKey(BASE_URL, MODEL, liveDims)
    const store = createFakeStore({
      'kb-1': [chunk('c-selected'), chunk('c-live')],
    })
    let liveWritten = false
    const harness = createBackfillHarness({
      listMissing: async (_kbId, modelKey) => {
        // 预选 key 下只返回 c-selected；活体 key 返回 c-live，写完即空。
        if (modelKey === preselected.modelKey) return [chunk('c-selected')]
        if (modelKey === liveKey) return liveWritten ? [] : [chunk('c-live')]
        return []
      },
      putBatch: async (kbId, items) => {
        liveWritten = true
        await store.putBatch(kbId, items)
      },
      fetch: async () => jsonResponse({ data: [{ embedding: new Array(liveDims).fill(0.5) }] }),
    })
    const controller = harness.createController()
    controller.scheduleKb('kb-1', preselected)
    await waitFor(() => store.putBatchCalls.length > 0, 'live-key write')
    await flushMacrotasks()

    // 预选 key 已明确时不得再调用 resolveState（无首探）。
    expect(harness.resolveStateCalls).toHaveLength(0)
    // 失配批次（c-selected）零写库；仅活体 key 的 c-live 被写。
    expect(store.putBatchCalls).toHaveLength(1)
    const items = store.putBatchCalls[0]!.items
    expect(items.map((item) => item.chunkId)).toEqual(['c-live'])
    expect(items[0]!.modelKey).toBe(liveKey)
    expect(items[0]!.dims).toBe(liveDims)
    expect(items[0]!.modelKey).not.toBe(preselected.modelKey)
  })

  it('uses batch size 16, never overlaps batches, and yields via setImmediate between them', async () => {
    const chunks = Array.from({ length: 20 }, (_value, index) => chunk(`c${index}`))
    const store = createFakeStore({ 'kb-1': chunks })
    const realSetImmediate = globalThis.setImmediate
    const immediateSpy = vi.fn((callback: (...args: unknown[]) => void, ...args: unknown[]) =>
      realSetImmediate(callback as never, ...args as never),
    )
    vi.stubGlobal('setImmediate', immediateSpy)

    let fetchCount = 0
    let immediateCountAtFirstFetch = -1
    let immediateCountAtSecondFetch = -1
    let batchSizes: number[] = []
    const harness = createBackfillHarness({
      listMissing: store.listMissing,
      putBatch: store.putBatch,
      fetch: async () => {
        fetchCount += 1
        if (fetchCount === 1) {
          immediateCountAtFirstFetch = immediateSpy.mock.calls.length
          batchSizes.push(16)
          return jsonResponse({ data: Array.from({ length: 16 }, () => ({ embedding: [1, 0] })) })
        }
        immediateCountAtSecondFetch = immediateSpy.mock.calls.length
        batchSizes.push(4)
        return jsonResponse({ data: Array.from({ length: 4 }, () => ({ embedding: [1, 0] })) })
      },
    })
    const controller = harness.createController()
    controller.scheduleKb('kb-1')
    await waitFor(() => store.putBatchCalls.length === 2, 'two batches')
    await flushMacrotasks()
    expect(batchSizes).toEqual([16, 4])
    expect(store.listMissingCalls.every((call) => call.limit === 16)).toBe(true)
    expect(store.putBatchCalls.map((call) => call.items.length)).toEqual([16, 4])
    expect(immediateCountAtSecondFetch).toBeGreaterThan(immediateCountAtFirstFetch)
  })

  it('runs at most one KB at a time while both KBs still complete', async () => {
    const store = createFakeStore({ 'kb-a': [chunk('a1')], 'kb-b': [chunk('b1')] })
    let active = 0
    let maxActive = 0
    const harness = createBackfillHarness({
      listMissing: store.listMissing,
      putBatch: store.putBatch,
      fetch: async () => {
        active += 1
        maxActive = Math.max(maxActive, active)
        await new Promise<void>((resolve) => setImmediate(resolve))
        active -= 1
        return jsonResponse({ data: [{ embedding: [1, 0] }] })
      },
    })
    const controller = harness.createController()
    controller.scheduleKb('kb-a')
    controller.scheduleKb('kb-b')
    await waitFor(() => store.putBatchCalls.length === 2, 'both KBs')
    expect(maxActive).toBe(1)
    expect(store.putBatchCalls.map((call) => call.kbId).sort()).toEqual(['kb-a', 'kb-b'])
  })
})

describe('createEmbeddingBackfillController index validation', () => {
  it('pairs out-of-order indexed vectors with their input texts (no mispairing)', async () => {
    const store = createFakeStore({ 'kb-1': [chunk('alpha'), chunk('beta')] })
    const harness = createBackfillHarness({
      listMissing: store.listMissing,
      putBatch: store.putBatch,
      // 响应顺序与输入相反：index 0 的 [1,0] 属于 alpha，index 1 的 [0,1] 属于 beta。
      fetch: async () =>
        jsonResponse({
          data: [
            { index: 1, embedding: [0, 1] },
            { index: 0, embedding: [1, 0] },
          ],
        }),
    })
    const controller = harness.createController()
    controller.scheduleKb('kb-1')
    await waitFor(() => store.putBatchCalls.length > 0, 'indexed batch write')
    const items = store.putBatchCalls[0]!.items
    const alpha = items.find((item) => item.chunkId === 'alpha')!
    const beta = items.find((item) => item.chunkId === 'beta')!
    expect(decodeBlob(alpha.vector)).toEqual([1, 0])
    expect(decodeBlob(beta.vector)).toEqual([0, 1])
  })

  it('rejects mixed, non-integer, negative, duplicate, and out-of-range indexes with zero writes', async () => {
    const invalidBodies = [
      [{ index: 0, embedding: [1, 0] }, { embedding: [0, 1] }],
      [{ index: 0.5, embedding: [1, 0] }, { index: 1, embedding: [0, 1] }],
      [{ index: -1, embedding: [1, 0] }, { index: 1, embedding: [0, 1] }],
      [{ index: 0, embedding: [1, 0] }, { index: 0, embedding: [0, 1] }],
      [{ index: 0, embedding: [1, 0] }, { index: 2, embedding: [0, 1] }],
      [{ index: null, embedding: [1, 0] }, { index: 1, embedding: [0, 1] }],
    ]
    for (const data of invalidBodies) {
      const store = createFakeStore({ 'kb-1': [chunk('alpha'), chunk('beta')] })
      const harness = createBackfillHarness({
        listMissing: store.listMissing,
        putBatch: store.putBatch,
        fetch: async () => jsonResponse({ data }),
      })
      const controller = harness.createController()
      controller.scheduleKb('kb-1')
      await waitFor(() => harness.appendFailureCalls.length > 0, `failure for ${JSON.stringify(data)}`)
      await flushMacrotasks()
      expect(harness.appendFailureCalls[0]!.failure.errorCode).toBe('invalid-response')
      expect(store.putBatchCalls).toHaveLength(0)
      expect(controller.getStatus('kb-1')?.state).toBe('backoff')
    }
  })

  it('rejects a per-item dimension mismatch even when all indexes are valid', async () => {
    const store = createFakeStore({ 'kb-1': [chunk('alpha'), chunk('beta')] })
    const harness = createBackfillHarness({
      listMissing: store.listMissing,
      putBatch: store.putBatch,
      fetch: async () =>
        jsonResponse({
          data: [
            { index: 0, embedding: [1, 0] },
            { index: 1, embedding: [0, 1, 0] },
          ],
        }),
    })
    const controller = harness.createController()
    controller.scheduleKb('kb-1')
    await waitFor(() => harness.appendFailureCalls.length > 0, 'dimension mismatch failure')
    expect(harness.appendFailureCalls[0]!.failure.errorCode).toBe('invalid-response')
    expect(store.putBatchCalls).toHaveLength(0)
  })
})

describe('createEmbeddingBackfillController cancellation and dispose', () => {
  it('cancelAndDrainKb aborts in-flight HTTP and resolves with zero further storage writes', async () => {
    const store = createFakeStore({ 'kb-1': [chunk('c1')] })
    let aborted = false
    const harness = createBackfillHarness({
      listMissing: store.listMissing,
      putBatch: store.putBatch,
      fetch: (_call) =>
        new Promise<Response>((_resolve, reject) => {
          // 永不返回，只响应取消。
          const signal = _call.init?.signal
          expect(signal).toBeDefined()
          signal?.addEventListener(
            'abort',
            () => {
              aborted = true
              reject(signal.reason)
            },
            { once: true },
          )
        }),
    })
    const controller = harness.createController()
    controller.scheduleKb('kb-1')
    await waitFor(() => harness.fetchCalls.length === 1, 'in-flight fetch')
    expect(controller.getStatus('kb-1')?.state).toBe('running')
    await controller.cancelAndDrainKb('kb-1')
    expect(aborted).toBe(true)
    expect(store.putBatchCalls).toHaveLength(0)
    const listCallsAfterCancel = store.listMissingCalls.length
    await flushMacrotasks()
    expect(store.listMissingCalls).toHaveLength(listCallsAfterCancel)
    expect(store.putBatchCalls).toHaveLength(0)
    expect(controller.getStatus('kb-1')).toBeUndefined()
  })

  it('cancelAndDrainKb waits for a pending putBatch before resolving', async () => {
    const store = createFakeStore({ 'kb-1': [chunk('c1')] })
    let releasePut: (() => void) | undefined
    let putStarted: (() => void) | undefined
    const putStartedPromise = new Promise<void>((resolve) => {
      putStarted = resolve
    })
    const harness = createBackfillHarness({
      listMissing: store.listMissing,
      putBatch: async (kbId, items) => {
        putStarted?.()
        await Promise.race([
          new Promise<void>((resolve) => {
            releasePut = resolve
          }),
          // 测试失败时的安全阀，避免 afterEach 被永久悬挂的写库阻塞。
          new Promise<void>((resolve) => setTimeout(resolve, 250)),
        ])
        await store.putBatch(kbId, items)
      },
      fetch: async () => jsonResponse({ data: [{ embedding: [1, 0] }] }),
    })
    const controller = harness.createController()
    controller.scheduleKb('kb-1')
    await putStartedPromise
    const cancelPromise = controller.cancelAndDrainKb('kb-1')
    let settled = false
    void cancelPromise.then(() => {
      settled = true
    })
    // 并发第二次取消也必须共享同一 drain，不得提前 resolve。
    const secondCancel = controller.cancelAndDrainKb('kb-1')
    let secondSettled = false
    void secondCancel.then(() => {
      secondSettled = true
    })
    await flushMacrotasks(2)
    expect(settled).toBe(false)
    expect(secondSettled).toBe(false)
    releasePut?.()
    await Promise.all([cancelPromise, secondCancel])
    expect(settled).toBe(true)
    expect(secondSettled).toBe(true)
    const fetchCallsAfterCancel = harness.fetchCalls.length
    await flushMacrotasks()
    expect(harness.fetchCalls).toHaveLength(fetchCallsAfterCancel)
  })

  it('cancelAndDrainKb removes a queued KB without ever starting it', async () => {
    const store = createFakeStore({ 'kb-a': [chunk('a1')], 'kb-b': [chunk('b1')] })
    const harness = createBackfillHarness({
      listMissing: store.listMissing,
      putBatch: store.putBatch,
      fetch: (_call) =>
        new Promise<Response>((_resolve, reject) => {
          const signal = _call.init?.signal
          signal?.addEventListener('abort', () => reject(signal.reason), { once: true })
        }),
    })
    const controller = harness.createController()
    controller.scheduleKb('kb-a')
    await waitFor(() => harness.fetchCalls.length === 1, 'kb-a in flight')
    controller.scheduleKb('kb-b')
    expect(controller.getStatus('kb-b')?.state).toBe('queued')
    await controller.cancelAndDrainKb('kb-b')
    await controller.cancelAndDrainKb('kb-a')
    expect(store.listMissingCalls.filter((call) => call.kbId === 'kb-b')).toHaveLength(0)
    expect(harness.fetchCalls).toHaveLength(1)
  })

  it('dispose aborts in-flight work, clears backoff timers, and converges under 100 ms', async () => {
    const store = createFakeStore({ 'kb-1': [chunk('c1')] })
    const harness = createBackfillHarness({
      listMissing: store.listMissing,
      putBatch: store.putBatch,
      fetch: (_call) =>
        new Promise<Response>((_resolve, reject) => {
          const signal = _call.init?.signal
          signal?.addEventListener('abort', () => reject(signal.reason), { once: true })
        }),
    })
    const controller = harness.createController()
    controller.scheduleKb('kb-1')
    await waitFor(() => harness.fetchCalls.length === 1, 'in-flight fetch')
    const startedAt = performance.now()
    await controller.dispose()
    const elapsed = performance.now() - startedAt
    expect(elapsed).toBeLessThan(100)
    const fetchCallsAfterDispose = harness.fetchCalls.length
    await flushMacrotasks()
    expect(harness.fetchCalls).toHaveLength(fetchCallsAfterDispose)
    expect(store.putBatchCalls).toHaveLength(0)
    await expect(controller.dispose()).resolves.toBeUndefined()
  })

  it('dispose clears a pending backoff timer so no retry fires later', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const store = createFakeStore({ 'kb-1': [chunk('c1')] })
    const harness = createBackfillHarness({
      listMissing: store.listMissing,
      putBatch: store.putBatch,
      fetch: async () => new Response('boom', { status: 500 }),
    })
    const controller = harness.createController()
    controller.scheduleKb('kb-1')
    await waitFor(() => controller.getStatus('kb-1')?.state === 'backoff', 'backoff state')
    expect(vi.getTimerCount()).toBeGreaterThan(0)
    await controller.dispose()
    expect(vi.getTimerCount()).toBe(0)
    await vi.advanceTimersByTimeAsync(10 * 60_000)
    expect(harness.fetchCalls).toHaveLength(1)
  })
})

describe('createEmbeddingBackfillController config epochs', () => {
  it('discards an in-flight response once updateConfig bumps the epoch', async () => {
    const store = createFakeStore({ 'kb-1': [chunk('c1')] })
    let fetchCount = 0
    let resolveFirstFetch: ((response: Response) => void) | undefined
    const harness = createBackfillHarness({
      listMissing: store.listMissing,
      putBatch: store.putBatch,
      fetch: () => {
        fetchCount += 1
        if (fetchCount === 1) {
          return new Promise<Response>((resolve) => {
            resolveFirstFetch = resolve
          })
        }
        return Promise.resolve(jsonResponse({ data: [{ embedding: [1, 0] }] }))
      },
    })
    const controller = harness.createController()
    controller.scheduleKb('kb-1')
    await waitFor(() => harness.fetchCalls.length === 1, 'in-flight fetch')
    harness.setConfig(enabledConfig({ model: 'new-model' }))
    controller.updateConfig()
    resolveFirstFetch?.(jsonResponse({ data: [{ embedding: [1, 0] }] }))
    await flushMacrotasks()
    expect(store.putBatchCalls).toHaveLength(0)

    // 新配置下重新排期会使用新模型名。
    controller.scheduleKb('kb-1', {
      modelKey: computeEmbeddingModelKey(BASE_URL, 'new-model', 2),
      dims: 2,
    })
    await waitFor(() => harness.fetchCalls.length === 2, 'post-update fetch')
    expect((harness.fetchCalls[1]!.body as { model: string }).model).toBe('new-model')
    await waitFor(() => store.putBatchCalls.length === 1, 'post-update write')
  })

  it('disabling the config stops queued and in-flight work', async () => {
    const store = createFakeStore({ 'kb-a': [chunk('a1')], 'kb-b': [chunk('b1')] })
    const harness = createBackfillHarness({
      listMissing: store.listMissing,
      putBatch: store.putBatch,
      fetch: (_call) =>
        new Promise<Response>((_resolve, reject) => {
          const signal = _call.init?.signal
          signal?.addEventListener('abort', () => reject(signal.reason), { once: true })
        }),
    })
    const controller = harness.createController()
    controller.scheduleKb('kb-a')
    await waitFor(() => harness.fetchCalls.length === 1, 'kb-a in flight')
    controller.scheduleKb('kb-b')
    harness.setConfig(enabledConfig({ enabled: false }))
    controller.updateConfig()
    await flushMacrotasks()
    expect(store.putBatchCalls).toHaveLength(0)
    expect(harness.fetchCalls).toHaveLength(1)
    expect(controller.getStatus('kb-a')).toBeUndefined()
    expect(controller.getStatus('kb-b')).toBeUndefined()
  })
})

describe('createEmbeddingBackfillController failures and backoff', () => {
  it('backs off 5s -> 15s -> 60s, dedupes by signature, and clears it on success', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const chunksByKb: Record<string, readonly MissingEmbeddingChunk[]> = { 'kb-1': [chunk('c1')] }
    const store = createFakeStore(chunksByKb)
    const targetKey = computeEmbeddingModelKey(BASE_URL, MODEL, 2)
    let failing = true
    const harness = createBackfillHarness({
      listMissing: store.listMissing,
      putBatch: store.putBatch,
      fetch: async () =>
        failing
          ? new Response('sk-secret-abc999 internal stack trace', { status: 500 })
          : jsonResponse({ data: [{ embedding: [1, 0] }] }),
    })
    const controller = harness.createController()
    // 显式目标 key：恢复前后的失败签名 (kbId, modelKey, errorCode) 完全一致，
    // 才能真正证伪 clearFailure 漏清 failureSignature（G4-M1）。
    controller.scheduleKb('kb-1', { modelKey: targetKey, dims: 2 })
    await waitFor(() => controller.getStatus('kb-1')?.state === 'backoff', 'first backoff')
    expect(harness.appendFailureCalls).toHaveLength(1)
    expect(harness.appendFailureCalls[0]!.failure.message).not.toContain('internal stack trace')
    expect(harness.appendFailureCalls[0]!.failure.message).not.toContain('sk-secret-abc999')
    expect(controller.getStatus('kb-1')).toMatchObject({
      state: 'backoff',
      lastErrorCode: 'http-error',
      retryAfterMs: 5_000,
    })

    await vi.advanceTimersByTimeAsync(4_999)
    await flushMacrotasks(2)
    expect(harness.fetchCalls).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1)
    await flushMacrotasks()
    expect(harness.fetchCalls).toHaveLength(2)
    expect(controller.getStatus('kb-1')).toMatchObject({ state: 'backoff', retryAfterMs: 15_000 })
    // 同一 (kbId, modelKey, errorCode) 不重复追加。
    expect(harness.appendFailureCalls).toHaveLength(1)

    await vi.advanceTimersByTimeAsync(15_000)
    await flushMacrotasks()
    expect(harness.fetchCalls).toHaveLength(3)
    expect(controller.getStatus('kb-1')).toMatchObject({ state: 'backoff', retryAfterMs: 60_000 })
    expect(harness.appendFailureCalls).toHaveLength(1)

    // 恢复成功：清退避与失败签名，状态回到空闲。
    failing = false
    await vi.advanceTimersByTimeAsync(60_000)
    await flushMacrotasks()
    expect(store.putBatchCalls).toHaveLength(1)
    expect(controller.getStatus('kb-1')).toBeUndefined()

    // 成功之后同样的失败会重新追加（签名已清除）。复用同一 controller 与 store：
    // 新控制器天生无签名，无法证伪漏清；这里若 clearFailure 漏清 failureSignature，
    // 同签名去重会吞掉本次追加，长度停在 1。
    chunksByKb['kb-1'] = [chunk('c1'), chunk('c2')]
    failing = true
    controller.scheduleKb('kb-1')
    await waitFor(() => harness.appendFailureCalls.length === 2, 'post-recovery failure re-appended')
    expect(harness.appendFailureCalls[1]!.failure.errorCode).toBe('http-error')
    expect(harness.appendFailureCalls[1]!.failure.modelKey).toBe(targetKey)
  })

  it('dedupes the same signature but appends a new event for a different errorCode', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const store = createFakeStore({ 'kb-1': [chunk('c1')] })
    let mode: 'http' | 'network' = 'http'
    const harness = createBackfillHarness({
      listMissing: store.listMissing,
      putBatch: store.putBatch,
      fetch: async () => {
        if (mode === 'http') return new Response('boom', { status: 500 })
        throw new TypeError('boom network')
      },
    })
    const controller = harness.createController()
    controller.scheduleKb('kb-1', { modelKey: 'key-known', dims: 2 })
    await waitFor(() => controller.getStatus('kb-1')?.state === 'backoff', 'first failure')
    expect(harness.appendFailureCalls.map((call) => call.failure.errorCode)).toEqual(['http-error'])

    mode = 'network'
    await vi.advanceTimersByTimeAsync(5_000)
    await flushMacrotasks()
    expect(harness.appendFailureCalls.map((call) => call.failure.errorCode)).toEqual([
      'http-error',
      'network-error',
    ])
  })

  it('records masked storage errors as failures instead of crashing the queue', async () => {
    const harness = createBackfillHarness({
      listMissing: async () => {
        throw new Error('index.sqlite broken Authorization: Bearer sk-secret-abc999')
      },
      fetch: async () => jsonResponse({ data: [{ embedding: [1, 0] }] }),
    })
    const controller = harness.createController()
    controller.scheduleKb('kb-1', { modelKey: 'key-known', dims: 2 })
    await waitFor(() => harness.appendFailureCalls.length === 1, 'storage failure')
    expect(harness.appendFailureCalls[0]!.failure.errorCode).toBe('storage-error')
    expect(harness.appendFailureCalls[0]!.failure.message).not.toContain('sk-secret-abc999')
    expect(controller.getStatus('kb-1')).toMatchObject({
      state: 'backoff',
      lastErrorCode: 'storage-error',
      modelKey: 'key-known',
      dims: 2,
    })
    expect(harness.fetchCalls).toHaveLength(0)
  })

  it('clears the active slot and keeps pumping when a run rejects outside the failure path', async () => {
    // 错误值无法字符串化时 runKb 的 catch 也会抛错：drain 直接 reject。
    // 泵必须清空工位并继续调度下一个库，而不是停摆并留下未处理拒绝。
    const store = createFakeStore({ 'kb-b': [chunk('b1')] })
    const poison = {
      toString(): string {
        throw new Error('poison value cannot be stringified')
      },
    }
    const harness = createBackfillHarness({
      listMissing: async (kbId, modelKey, limit) => {
        if (kbId === 'kb-poison') throw poison
        return store.listMissing(kbId, modelKey, limit)
      },
      putBatch: store.putBatch,
      fetch: async () => jsonResponse({ data: [{ embedding: [1, 0] }] }),
    })
    const controller = harness.createController()
    controller.scheduleKb('kb-poison')
    controller.scheduleKb('kb-b')
    await waitFor(
      () => store.putBatchCalls.length === 1 && controller.getStatus('kb-b') === undefined,
      'next scheduled kb after rejection',
    )
    expect(store.putBatchCalls[0]!.kbId).toBe('kb-b')
    // 拒绝点位于既有失败路径之外（未产生失败事件），泵仍把两库都收敛为空闲。
    expect(harness.appendFailureCalls).toHaveLength(0)
    expect(controller.getStatus('kb-poison')).toBeUndefined()
    expect(controller.getStatus('kb-b')).toBeUndefined()
  })

  it('reports queued and running status with the known target', async () => {
    const store = createFakeStore({ 'kb-1': [chunk('c1')] })
    const targetKey = computeEmbeddingModelKey(BASE_URL, MODEL, 2)
    let release: ((response: Response) => void) | undefined
    const harness = createBackfillHarness({
      listMissing: store.listMissing,
      putBatch: store.putBatch,
      fetch: () =>
        new Promise<Response>((resolve) => {
          release = resolve
        }),
    })
    const controller = harness.createController()
    controller.scheduleKb('kb-1', { modelKey: targetKey, dims: 2 })
    await waitFor(() => controller.getStatus('kb-1')?.state === 'running', 'running status')
    expect(controller.getStatus('kb-1')).toEqual({
      state: 'running',
      modelKey: targetKey,
      dims: 2,
    })
    release?.(jsonResponse({ data: [{ embedding: [1, 0] }] }))
    await waitFor(() => controller.getStatus('kb-1') === undefined, 'idle status')
  })

  it('keeps backoff intact when scheduleKb requeues a KB whose in-flight batch fails, without leaving an orphaned timer', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const store = createFakeStore({ 'kb-1': [chunk('c1')] })
    let resolveFirstFetch: ((response: Response) => void) | undefined
    const harness = createBackfillHarness({
      listMissing: store.listMissing,
      putBatch: store.putBatch,
      fetch: () => {
        if (harness.fetchCalls.length === 1) {
          return new Promise<Response>((resolve) => {
            resolveFirstFetch = resolve
          })
        }
        return jsonResponse({ data: [{ embedding: [1, 0] }] })
      },
    })
    const controller = harness.createController()
    controller.scheduleKb('kb-1')
    await waitFor(
      () => harness.fetchCalls.length === 1 && controller.getStatus('kb-1')?.state === 'running',
      'in-flight first batch',
    )

    // 在途失败批次尚未返回时收到同库 scheduleKb，必须只记为 requeued，
    // 绝不能在随后转入 backoff 时立即重排绕过退避并遗留孤立计时器。
    controller.scheduleKb('kb-1')
    resolveFirstFetch!(new Response('boom', { status: 500 }))

    await waitFor(() => controller.getStatus('kb-1')?.state === 'backoff', 'backoff after failed requeued batch')
    await flushMacrotasks()
    expect(controller.getStatus('kb-1')).toMatchObject({
      state: 'backoff',
      lastErrorCode: 'http-error',
      retryAfterMs: 5_000,
    })
    expect(harness.fetchCalls).toHaveLength(1)
    expect(vi.getTimerCount()).toBe(1)

    await vi.advanceTimersByTimeAsync(4_999)
    await flushMacrotasks(2)
    expect(harness.fetchCalls).toHaveLength(1)

    await vi.advanceTimersByTimeAsync(1)
    await waitFor(() => controller.getStatus('kb-1') === undefined, 'idle after backoff retry')
    expect(store.putBatchCalls).toHaveLength(1)
    expect(harness.fetchCalls).toHaveLength(2)
    expect(vi.getTimerCount()).toBe(0)

    const listCallsAfterRecovery = store.listMissingCalls.length
    await vi.advanceTimersByTimeAsync(60_000)
    await flushMacrotasks(2)
    expect(store.listMissingCalls).toHaveLength(listCallsAfterRecovery)
    expect(harness.fetchCalls).toHaveLength(2)
  })
})

describe('createEmbeddingBackfillController mismatch bound', () => {
  it('bounds an alternating 1024/1536 endpoint, dedupes the failure, and recovers on a matching response', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const dimsA = 1_024
    const dimsB = 1_536
    const keyA = computeEmbeddingModelKey(BASE_URL, MODEL, dimsA)
    const store = createFakeStore({ 'kb-1': [chunk('c1')] })
    let fetches = 0
    let phase = 0
    let stableDims: number | null = null
    const harness = createBackfillHarness({
      listMissing: store.listMissing,
      putBatch: store.putBatch,
      // 端点像两个副本轮询：请求间交替返回 1024 / 1536 维。
      fetch: async () => {
        fetches += 1
        const dims = stableDims ?? ((fetches + phase) % 2 === 0 ? dimsA : dimsB)
        return jsonResponse({ data: [{ embedding: new Array<number>(dims).fill(0.5) }] })
      },
    })
    const controller = harness.createController()
    controller.scheduleKb('kb-1', { modelKey: keyA, dims: dimsA })

    // 第 1 轮：1536 → 1024 → 1536，连续 3 批失配后收敛到 invalid-response
    // （上限即 3 批，没多打一次探针；所有失配批次零写库）。
    await waitFor(() => controller.getStatus('kb-1')?.state === 'backoff', 'discard-cap failure')
    expect(harness.fetchCalls).toHaveLength(3)
    expect(store.putBatchCalls).toHaveLength(0)
    expect(harness.appendFailureCalls).toHaveLength(1)
    expect(harness.appendFailureCalls[0]!.failure).toMatchObject({
      errorCode: 'invalid-response',
      modelKey: keyA,
    })
    const failedStatus = controller.getStatus('kb-1')!
    expect(failedStatus).toMatchObject({
      state: 'backoff',
      modelKey: keyA,
      dims: dimsA,
      lastErrorCode: 'invalid-response',
      retryAfterMs: 5_000,
    })
    expect(failedStatus.lastError).toContain('不一致')

    // 第 2 轮（同一 epoch，仍持续交替 1536 → 1024 → 1536）：退避醒来重开一轮
    // 3 批探测窗口后再次收敛到退避（5s → 15s）；同一签名的失败事件在去重窗口内不重复追加。
    phase = 1
    await vi.advanceTimersByTimeAsync(5_000)
    await waitFor(() => harness.fetchCalls.length === 6, 'second bounded retry window')
    await waitFor(() => controller.getStatus('kb-1')?.state === 'backoff', 'second backoff')
    expect(harness.appendFailureCalls).toHaveLength(1)
    expect(store.putBatchCalls).toHaveLength(0)
    expect(controller.getStatus('kb-1')).toMatchObject({ state: 'backoff', retryAfterMs: 15_000 })

    // 端点恢复稳定 1024 维后：后续匹配批次写库，空轮回到空闲。
    stableDims = dimsA
    await vi.advanceTimersByTimeAsync(15_000)
    await waitFor(() => store.putBatchCalls.length === 1, 'recovery write')
    await waitFor(() => controller.getStatus('kb-1') === undefined, 'idle after recovery')
    const items = store.putBatchCalls[0]!.items
    expect(items.map((item) => item.chunkId)).toEqual(['c1'])
    expect(items[0]!.modelKey).toBe(keyA)
    expect(items[0]!.dims).toBe(dimsA)
    expect(harness.fetchCalls).toHaveLength(7)
    expect(harness.appendFailureCalls).toHaveLength(1)
  })

  it('recovers into the new dimension after backoff when a rolling upgrade stabilizes on dimsB', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const dimsA = 1_024
    const dimsB = 1_536
    const keyA = computeEmbeddingModelKey(BASE_URL, MODEL, dimsA)
    const keyB = computeEmbeddingModelKey(BASE_URL, MODEL, dimsB)
    const store = createFakeStore({ 'kb-1': [chunk('c1')] })
    let fetches = 0
    let stableDims: number | null = null
    const harness = createBackfillHarness({
      listMissing: store.listMissing,
      putBatch: store.putBatch,
      fetch: async () => {
        fetches += 1
        const dims = stableDims ?? (fetches % 2 === 0 ? dimsA : dimsB)
        return jsonResponse({ data: [{ embedding: new Array<number>(dims).fill(0.5) }] })
      },
    })
    const controller = harness.createController()
    controller.scheduleKb('kb-1', { modelKey: keyA, dims: dimsA })

    // 第 1 轮：滚动升级窗口交替返回 1536 → 1024 → 1536，触顶后暂停并退避 5s
    // （此时 entry.target 仍停在 dimsA）。
    await waitFor(() => controller.getStatus('kb-1')?.state === 'backoff', 'discard-cap failure before upgrade completes')
    expect(harness.fetchCalls).toHaveLength(3)
    expect(store.putBatchCalls).toHaveLength(0)
    expect(harness.appendFailureCalls).toHaveLength(1)
    expect(controller.getStatus('kb-1')).toMatchObject({
      state: 'backoff',
      modelKey: keyA,
      dims: dimsA,
      retryAfterMs: 5_000,
    })

    // 滚动升级完成，端点从此稳定返回 1536 维：退避醒来第 4 次请求观察到 1536 后
    // 把 target 切到 keyB，第 5 次请求命中 keyB 并写库收敛，绝不永久锁死在旧 dimsA。
    stableDims = dimsB
    await vi.advanceTimersByTimeAsync(5_000)
    await waitFor(() => store.putBatchCalls.length === 1, 'recovery write under new dimsB')
    await waitFor(() => controller.getStatus('kb-1') === undefined, 'idle after dimsB recovery')
    const items = store.putBatchCalls[0]!.items
    expect(items.map((item) => item.chunkId)).toEqual(['c1'])
    expect(items[0]!.modelKey).toBe(keyB)
    expect(items[0]!.dims).toBe(dimsB)
    expect(harness.fetchCalls).toHaveLength(5)
    expect(harness.appendFailureCalls).toHaveLength(1)
  })

  it('resets backoff escalation, failure dedupe, and target when the config epoch changes', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const dimsA = 1_024
    const dimsB = 1_536
    const keyA = computeEmbeddingModelKey(BASE_URL, MODEL, dimsA)
    const store = createFakeStore({ 'kb-1': [chunk('c1')] })
    let fetches = 0
    let phase = 0
    const harness = createBackfillHarness({
      listMissing: store.listMissing,
      putBatch: store.putBatch,
      fetch: async () => {
        fetches += 1
        const dims = (fetches + phase) % 2 === 0 ? dimsA : dimsB
        return jsonResponse({ data: [{ embedding: new Array<number>(dims).fill(0.5) }] })
      },
    })
    const controller = harness.createController()
    controller.scheduleKb('kb-1', { modelKey: keyA, dims: dimsA })
    await waitFor(() => controller.getStatus('kb-1')?.state === 'backoff', 'first discard-cap failure')
    expect(harness.fetchCalls).toHaveLength(3)
    expect(harness.appendFailureCalls).toHaveLength(1)

    // 新配置 epoch：失败签名、连续错误退避档位与旧 target 清零，退避计时器撤销。
    phase = 1
    harness.setConfig(enabledConfig({ apiKey: 'rotated-key-123456' }))
    controller.updateConfig()
    expect(controller.getStatus('kb-1')).toBeUndefined()
    expect(vi.getTimerCount()).toBe(0)
    controller.scheduleKb('kb-1', { modelKey: keyA, dims: dimsA })

    // 新 epoch 下重新按 5_000 ms（而非延续 15_000 ms）起算退避，并重新记一次去重失败事件。
    await waitFor(() => controller.getStatus('kb-1')?.state === 'backoff', 'second discard-cap failure')
    expect(harness.fetchCalls).toHaveLength(6)
    expect(store.putBatchCalls).toHaveLength(0)
    expect(harness.appendFailureCalls).toHaveLength(2)
    expect(harness.appendFailureCalls[1]!.failure.errorCode).toBe('invalid-response')
    expect(controller.getStatus('kb-1')).toMatchObject({ state: 'backoff', retryAfterMs: 5_000 })
  })
})
