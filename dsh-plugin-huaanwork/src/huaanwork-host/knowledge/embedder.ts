/**
 * 知识库 Embedding 客户端与并发 1 的后台向量补跑控制器（M2-3 Task 3；规格 §7.2）。
 *
 * 所有 HTTP 都经 `knowledgeHttpFetch` 单一出口：它已封装
 * `workNetworkGateError({ allowNetwork, baseUrl })`、`redirect: 'manual'`、
 * 4 MiB 级字节上限、超时/取消与非 2xx 的脱敏状态错（绝不读取上游响应体
 * 正文）。本文件只在其上做请求编组与严格响应校验：
 *
 * - `/v1/embeddings` URL 由 Task 1 的 `normalizeEmbeddingBaseUrl` 拼出，
 *   禁止第二套归一规则；
 * - `apiKey === ''`（本地 Ollama/vLLM）不发 `Authorization`，非空只发
 *   `Bearer <apiKey>`；
 * - 响应先查 `truncated === false` 与 JSON 可解析，再查条数、`index`
 *   完整性、维度一致与 L2 单位化；任一条目携带 `index` 时其集合必须严格
 *   等于 `0..N-1` 各一次，混合缺失/非整数/负数/重复/越界一律
 *   `invalid-response` 且零写库，绝不把文本与向量错配；
 * - 错误消息全部经 `maskSecrets()` 脱敏，绝不回显上游正文或密钥。
 *
 * 补跑控制器维护单队列/单工位（全局并发 1）、每库 AbortController 与
 * drain Promise、`configEpoch` 与目标 `model_key`：只有 `resolveState`
 * 找不到 key 时才走首探（`listMissing(..., null, ...)` 由响应揭示 dims）；
 * 目标 key 已明确后，响应 key/dims 失配的批次丢弃且零写库，并按活体 key
 * 重排；单轮 `runKb` 内连续失配达到上限（3 批）后不再紧循环重排，改走既有
 * 失败路径（`invalid-response`，绝不写回响应未报告的 key/dims），让退避、
 * 事件去重与 `getStatus` lastError 暴露给操作者；退避醒来重跑会重新获得
 * 3 批探测窗口，以便滚动升级稳定到新维度时自愈。连续错误按 5s → 15s → 60s
 * 退避，失败按 `(kbId, modelKey, errorCode)` 聚合去重；`cancelAndDrainKb` 在
 * abort 后等待循环退出与在途写库完成才 resolve。
 *
 * 本文件会被 Worker/测试以 `.ts` 源码直接加载（Node type-stripping），因此
 * 不得使用 `enum`、构造器参数属性或 `namespace`；纯类型导入必须写
 * `import type`，相对导入保留 `.ts` 后缀。
 */

import { maskSecrets } from '../../mask-secrets.ts'
import {
  computeEmbeddingModelKey,
  decodeQueryUnitVector,
  encodeUnitVectorBlob,
  normalizeEmbeddingBaseUrl,
} from './embedding-math.ts'
import { knowledgeHttpFetch } from './http-fetch.ts'
import type {
  EmbeddingCoverageState,
  EmbeddingWriteItem,
  MissingEmbeddingChunk,
} from './storage-protocol.ts'

export const EMBED_QUERY_TIMEOUT_MS = 5_000
export const EMBED_BACKFILL_BATCH_TIMEOUT_MS = 30_000
export const EMBED_BACKFILL_BATCH_SIZE = 16

/** Embeddings 响应体上限：16 条 × 4096 维的 JSON 仍远小于此值。 */
const EMBEDDING_RESPONSE_MAX_BYTES = 4 * 1024 * 1024
/** 连续错误退避：第 1/2/3+ 次分别等待 5s / 15s / 60s。 */
const EMBED_BACKOFF_DELAYS_MS: readonly number[] = [5_000, 15_000, 60_000]
/**
 * 单轮 `runKb` 内连续失配批次的上限：端点持续交替 key/dims（多副本轮询、
 * 坏代理）时，达到上限即按 `invalid-response` 进入既有 `5s → 15s → 60s`
 * 退避与去重失败路径，而不是无上限地「丢弃 → 重排」；计数限定在单轮内，
 * 每次退避醒来重跑重新给 3 批探测窗口，确保滚动升级稳定到新维度后可自愈。
 */
const EMBED_BACKFILL_MAX_CONSECUTIVE_DISCARDS = 3

export interface EmbeddingEndpointConfig {
  readonly baseUrl: string
  readonly model: string
  readonly apiKey: string
}

export interface ResolvedEmbeddingConfig extends EmbeddingEndpointConfig {
  readonly enabled: boolean
  readonly allowNetwork: boolean
}

export interface EmbeddingBackfillTarget {
  readonly modelKey: string
  readonly dims: number
}

export interface EmbeddingBackfillStatus {
  readonly state: 'queued' | 'running' | 'backoff'
  readonly modelKey: string | null
  readonly dims: number | null
  readonly lastErrorCode?: string
  readonly lastError?: string
  readonly retryAfterMs?: number
}

export interface EmbeddingBackfillDeps {
  readonly getConfig: () => ResolvedEmbeddingConfig
  readonly resolveState: (
    kbId: string,
    baseUrl: string,
    model: string,
    dims?: number,
  ) => Promise<EmbeddingCoverageState>
  readonly listMissing: (
    kbId: string,
    modelKey: string | null,
    limit: number,
  ) => Promise<readonly MissingEmbeddingChunk[]>
  readonly putBatch: (kbId: string, items: readonly EmbeddingWriteItem[]) => Promise<void>
  readonly appendFailure: (
    kbId: string,
    failure: { readonly modelKey: string | null; readonly errorCode: string; readonly message: string },
  ) => Promise<void>
  readonly fetchImpl?: typeof fetch
}

export interface EmbeddingBackfillController {
  scheduleKb(kbId: string, target?: EmbeddingBackfillTarget): void
  updateConfig(): void
  cancelAndDrainKb(kbId: string): Promise<void>
  getStatus(kbId: string): EmbeddingBackfillStatus | undefined
  dispose(): Promise<void>
}

export type TestEmbeddingOutcome =
  | { readonly ok: true; readonly dims: number; readonly latencyMs: number; readonly modelKey: string }
  | { readonly ok: false; readonly errorCode: string; readonly message: string }

/** 内部错误载体：`errorCode` 供补跑器去重与测试断言，消息已脱敏。 */
class EmbeddingRequestError extends Error {
  readonly errorCode: string

  constructor(errorCode: string, message: string) {
    super(message)
    this.name = 'EmbeddingRequestError'
    this.errorCode = errorCode
  }
}

interface EmbeddingVectorsSuccess {
  readonly ok: true
  readonly vectors: readonly (readonly number[])[]
}

interface EmbeddingRequestFailure {
  readonly ok: false
  readonly errorCode: string
  readonly message: string
}

type EmbeddingRequestOutcome = EmbeddingVectorsSuccess | EmbeddingRequestFailure

function describeError(error: unknown): string {
  if (error instanceof Error) return error.message || error.name
  return String(error)
}

function failure(errorCode: string, message: string): EmbeddingRequestFailure {
  return { ok: false, errorCode, message: maskSecrets(message) }
}

function invalidResponse(message: string): EmbeddingRequestFailure {
  return failure('invalid-response', `Embedding 响应无效：${message}`)
}

/**
 * 唯一的 `/embeddings` URL 拼接：先经 Task 1 归一化，再拼固定后缀。
 * 裸地址、`/v1`、`/v1/` 与 `/v1/embeddings` 都收敛到同一字符串。
 */
export function buildEmbeddingsUrl(baseUrl: string): string {
  return `${normalizeEmbeddingBaseUrl(baseUrl)}/embeddings`
}

/**
 * 严格解析 `{data:[{index?,embedding:number[]}]}`：
 * 条数必须等于输入条数；若任一条目携带 `index`，其集合必须恰好覆盖
 * `0..N-1` 各一次；仅当全部条目都缺失 `index` 时才按数组顺序配对。
 * 每条向量经 Task 1 的 L2 单位化校验（1..4096 维、全部有限、范数 > 0），
 * 且所有向量维度必须一致。
 */
function parseEmbeddingVectors(
  bytes: Uint8Array,
  expectedCount: number,
): EmbeddingRequestOutcome {
  let payload: unknown
  try {
    payload = JSON.parse(new TextDecoder().decode(bytes))
  } catch {
    return invalidResponse('响应不是合法 JSON')
  }
  if (typeof payload !== 'object' || payload === null) {
    return invalidResponse('响应不是 JSON 对象')
  }
  const data = (payload as { readonly data?: unknown }).data
  if (!Array.isArray(data)) return invalidResponse('响应缺少 data 数组')
  if (data.length !== expectedCount) {
    return invalidResponse(`返回条数 ${data.length} 与输入条数 ${expectedCount} 不一致`)
  }

  const candidates: Array<{ readonly index: number | undefined; readonly embedding: unknown }> = []
  for (const item of data) {
    if (typeof item !== 'object' || item === null) return invalidResponse('data 条目不是对象')
    const record = item as { readonly index?: unknown; readonly embedding?: unknown }
    if (!Array.isArray(record.embedding)) return invalidResponse('data 条目缺少 embedding 数组')
    candidates.push({ index: record.index as number | undefined, embedding: record.embedding })
  }

  const slots: Array<readonly number[] | undefined> = new Array<readonly number[] | undefined>(
    expectedCount,
  ).fill(undefined)
  const sawIndex = candidates.some((item) => item.index !== undefined)
  if (sawIndex) {
    const seen = new Set<number>()
    for (const item of candidates) {
      const index = item.index
      if (typeof index !== 'number' || !Number.isInteger(index)) {
        return invalidResponse('index 必须为整数，且出现 index 时全部条目都必须携带')
      }
      if (index < 0 || index >= expectedCount) return invalidResponse(`index 越界：${index}`)
      if (seen.has(index)) return invalidResponse(`index 重复：${index}`)
      seen.add(index)
      slots[index] = item.embedding as readonly number[]
    }
  } else {
    for (let index = 0; index < candidates.length; index += 1) {
      slots[index] = candidates[index]!.embedding as readonly number[]
    }
  }

  const vectors: number[][] = []
  let dims = 0
  for (let index = 0; index < expectedCount; index += 1) {
    const values = slots[index]
    if (values === undefined) return invalidResponse('index 集合未覆盖 0..N-1')
    try {
      // 校验 1..4096 维、全部有限、范数 > 0；实际写入时按同一口径重新单位化。
      decodeQueryUnitVector(values)
    } catch {
      return invalidResponse(`第 ${index + 1} 条向量非法（非有限、零范数或维度越界）`)
    }
    if (index === 0) dims = values.length
    else if (values.length !== dims) return invalidResponse('向量维度不一致')
    vectors.push([...values])
  }
  return { ok: true, vectors }
}

/**
 * 单次 Embeddings HTTP 调用与响应校验。所有错误都以脱敏 `errorCode` /
 * `message` 返回，绝不向上抛网络/解析异常（抛穿补跑队列）。
 */
async function requestEmbeddingVectors(
  config: EmbeddingEndpointConfig,
  inputs: readonly string[],
  allowNetwork: boolean,
  timeoutMs: number,
  signal: AbortSignal | undefined,
  fetchImpl: typeof fetch | undefined,
): Promise<EmbeddingRequestOutcome> {
  let url: string
  try {
    url = buildEmbeddingsUrl(config.baseUrl)
  } catch (error) {
    return failure('invalid-url', describeError(error))
  }
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (config.apiKey !== '') headers.Authorization = `Bearer ${config.apiKey}`

  const result = await knowledgeHttpFetch({
    url,
    method: 'POST',
    headers,
    // G4-M2：与 computeEmbeddingModelKey 同口径 trim，请求体与派生 key 的模型名一致。
    body: JSON.stringify({ model: config.model.trim(), input: inputs.length === 1 ? inputs[0] : inputs }),
    allowNetwork,
    timeoutMs,
    maxResponseBytes: EMBEDDING_RESPONSE_MAX_BYTES,
    ...(signal === undefined ? {} : { signal }),
    ...(fetchImpl === undefined ? {} : { fetchImpl }),
  })
  if (!result.ok) return failure(result.reason, result.error)
  if (result.truncated) return invalidResponse(`响应超过 ${EMBEDDING_RESPONSE_MAX_BYTES} 字节上限`)
  return parseEmbeddingVectors(result.bytes, inputs.length)
}

/** 查询向量：默认 5 秒超时；成功结果保留 `modelKey` 供检索侧解析覆盖率。 */
export async function embedQuery(
  config: EmbeddingEndpointConfig,
  queryText: string,
  opts: { allowNetwork: boolean; timeoutMs?: number; signal?: AbortSignal; fetchImpl?: typeof fetch },
): Promise<{ modelKey: string; dims: number; unitVectorBytes: Uint8Array; unitVector: Float32Array }> {
  const outcome = await requestEmbeddingVectors(
    config,
    [queryText],
    opts.allowNetwork,
    opts.timeoutMs ?? EMBED_QUERY_TIMEOUT_MS,
    opts.signal,
    opts.fetchImpl,
  )
  if (!outcome.ok) throw new EmbeddingRequestError(outcome.errorCode, outcome.message)
  const values = outcome.vectors[0]!
  const dims = values.length
  return {
    modelKey: computeEmbeddingModelKey(config.baseUrl, config.model, dims),
    dims,
    unitVector: decodeQueryUnitVector(values),
    unitVectorBytes: encodeUnitVectorBlob(values),
  }
}

/**
 * 设置页「测试连接」：`{model,input:'ping'}` + 5 秒超时，经同一局域网门禁
 * 与脱敏路径。成功时返回 `modelKey` 供内部校准；Task 4 的 RPC 线缆不得公开。
 */
export async function testEmbeddingEndpoint(
  config: EmbeddingEndpointConfig,
  allowNetwork: boolean,
  fetchImpl?: typeof fetch,
): Promise<TestEmbeddingOutcome> {
  const startedAt = performance.now()
  const outcome = await requestEmbeddingVectors(
    config,
    ['ping'],
    allowNetwork,
    EMBED_QUERY_TIMEOUT_MS,
    undefined,
    fetchImpl,
  )
  if (!outcome.ok) return { ok: false, errorCode: outcome.errorCode, message: outcome.message }
  const dims = outcome.vectors[0]!.length
  let modelKey: string
  try {
    modelKey = computeEmbeddingModelKey(config.baseUrl, config.model, dims)
  } catch (error) {
    return { ok: false, errorCode: 'invalid-response', message: maskSecrets(describeError(error)) }
  }
  return {
    ok: true,
    dims,
    latencyMs: Math.max(0, Math.round(performance.now() - startedAt)),
    modelKey,
  }
}

interface BackfillEntry {
  readonly kbId: string
  target: EmbeddingBackfillTarget | null
  state: 'idle' | 'queued' | 'running' | 'backoff'
  queued: boolean
  requeued: boolean
  abortController: AbortController | null
  drain: Promise<void> | null
  backoffTimer: ReturnType<typeof setTimeout> | null
  retryAfterMs: number | undefined
  consecutiveErrors: number
  failureSignature: string | null
  lastErrorCode: string | null
  lastError: string | null
}

function configIdentity(config: ResolvedEmbeddingConfig): string {
  return [
    config.enabled ? '1' : '0',
    config.allowNetwork ? '1' : '0',
    config.baseUrl,
    config.model,
    config.apiKey,
  ].join('\u0000')
}

/** 批间让出事件循环：避免大库补跑霸占 Host 与 I/O。 */
function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve))
}

export function createEmbeddingBackfillController(
  deps: EmbeddingBackfillDeps,
): EmbeddingBackfillController {
  const entries = new Map<string, BackfillEntry>()
  /** 已从登记表移除但仍在收尾的 drain：并发 `cancelAndDrainKb` 必须共享同一等待。 */
  const draining = new Map<string, Promise<void>>()
  const queue: string[] = []
  let configSnapshot = deps.getConfig()
  let configEpoch = 0
  let disposed = false
  let activeEntry: BackfillEntry | null = null
  let disposePromise: Promise<void> | null = null

  /** 可用配置：启用、非空地址/模型且可归一化；否则零请求零存储调用。 */
  function currentConfig(): ResolvedEmbeddingConfig | null {
    const config = configSnapshot
    if (!config.enabled) return null
    if (config.baseUrl.trim() === '' || config.model.trim() === '') return null
    try {
      normalizeEmbeddingBaseUrl(config.baseUrl)
    } catch {
      return null
    }
    return config
  }

  function isCurrent(entry: BackfillEntry, epoch: number): boolean {
    return (
      !disposed &&
      epoch === configEpoch &&
      entries.get(entry.kbId) === entry &&
      currentConfig() !== null
    )
  }

  function entryFor(kbId: string): BackfillEntry {
    let entry = entries.get(kbId)
    if (entry === undefined) {
      entry = {
        kbId,
        target: null,
        state: 'idle',
        queued: false,
        requeued: false,
        abortController: null,
        drain: null,
        backoffTimer: null,
        retryAfterMs: undefined,
        consecutiveErrors: 0,
        failureSignature: null,
        lastErrorCode: null,
        lastError: null,
      }
      entries.set(kbId, entry)
    }
    return entry
  }

  function clearBackoffTimer(entry: BackfillEntry): void {
    if (entry.backoffTimer === null) return
    clearTimeout(entry.backoffTimer)
    entry.backoffTimer = null
  }

  function enqueue(entry: BackfillEntry): void {
    if (disposed || entry.queued || entry.state === 'running') return
    clearBackoffTimer(entry)
    entry.queued = true
    entry.state = 'queued'
    entry.retryAfterMs = undefined
    queue.push(entry.kbId)
    queueMicrotask(pump)
  }

  function pump(): void {
    if (disposed || activeEntry !== null) return
    while (queue.length > 0) {
      const kbId = queue.shift()!
      const entry = entries.get(kbId)
      if (entry === undefined || !entry.queued) continue
      entry.queued = false
      if (currentConfig() === null) {
        entry.state = 'idle'
        continue
      }
      activeEntry = entry
      entry.state = 'running'
      const abortController = new AbortController()
      entry.abortController = abortController
      const epoch = configEpoch
      const drain = runKb(entry, epoch, abortController)
      entry.drain = drain
      const settle = (): void => {
        entry.drain = null
        entry.abortController = null
        activeEntry = null
        if (entry.state === 'running') entry.state = 'idle'
        const requeued = entry.requeued
        entry.requeued = false
        if (
          requeued &&
          entry.state !== 'backoff' &&
          !disposed &&
          entries.get(entry.kbId) === entry &&
          currentConfig() !== null
        ) {
          enqueue(entry)
        }
        queueMicrotask(pump)
      }
      // 可分类错误已由 runKb 交给失败路径；若其自身仍 reject（如错误值无法
      // 字符串化），也必须清空工位并推进队列，绝不让泵停摆或产生未处理拒绝。
      void drain.then(settle, settle)
      return
    }
  }

  function clearFailure(entry: BackfillEntry): void {
    clearBackoffTimer(entry)
    entry.consecutiveErrors = 0
    entry.failureSignature = null
    entry.lastErrorCode = null
    entry.lastError = null
    entry.retryAfterMs = undefined
  }

  async function recordFailure(
    entry: BackfillEntry,
    errorCode: string,
    rawMessage: string,
    epoch: number,
  ): Promise<void> {
    if (!isCurrent(entry, epoch)) return
    const message = maskSecrets(rawMessage)
    entry.lastErrorCode = errorCode
    entry.lastError = message
    entry.consecutiveErrors += 1
    const modelKey = entry.target?.modelKey ?? null
    const signature = `${entry.kbId}\u0000${modelKey ?? ''}\u0000${errorCode}`
    if (entry.failureSignature !== signature) {
      entry.failureSignature = signature
      try {
        await deps.appendFailure(entry.kbId, { modelKey, errorCode, message })
      } catch {
        // 事件写入失败不得阻断退避：否则坏事件文件会放大成队列死循环。
      }
    }
    if (!isCurrent(entry, epoch)) return
    if (entry.backoffTimer !== null) clearTimeout(entry.backoffTimer)
    const delayIndex = Math.min(entry.consecutiveErrors, EMBED_BACKOFF_DELAYS_MS.length) - 1
    const delay = EMBED_BACKOFF_DELAYS_MS[delayIndex]!
    entry.retryAfterMs = delay
    entry.state = 'backoff'
    entry.backoffTimer = setTimeout(() => {
      entry.backoffTimer = null
      if (!isCurrent(entry, epoch)) return
      entry.retryAfterMs = undefined
      enqueue(entry)
    }, delay)
    // 退避计时器不阻止进程退出；dispose 会显式清理。
    entry.backoffTimer.unref?.()
  }

  async function runKb(
    entry: BackfillEntry,
    epoch: number,
    abortController: AbortController,
  ): Promise<void> {
    let consecutiveDiscards = 0
    try {
      if (entry.target === null) {
        const config = configSnapshot
        const state = await deps.resolveState(entry.kbId, config.baseUrl, config.model)
        if (!isCurrent(entry, epoch)) return
        if (state.modelKey !== null && state.dims !== null) {
          entry.target = { modelKey: state.modelKey, dims: state.dims }
        }
      }
      for (;;) {
        if (!isCurrent(entry, epoch)) return
        const config = configSnapshot
        const missing = await deps.listMissing(
          entry.kbId,
          entry.target?.modelKey ?? null,
          EMBED_BACKFILL_BATCH_SIZE,
        )
        if (!isCurrent(entry, epoch)) return
        if (missing.length === 0) {
          clearFailure(entry)
          entry.state = 'idle'
          return
        }
        const outcome = await requestEmbeddingVectors(
          config,
          missing.map((item) => item.content),
          config.allowNetwork,
          EMBED_BACKFILL_BATCH_TIMEOUT_MS,
          abortController.signal,
          deps.fetchImpl,
        )
        if (!isCurrent(entry, epoch) || abortController.signal.aborted) return
        if (!outcome.ok) {
          await recordFailure(entry, outcome.errorCode, outcome.message, epoch)
          return
        }
        const dims = outcome.vectors[0]!.length
        let liveKey: string
        try {
          liveKey = computeEmbeddingModelKey(config.baseUrl, config.model, dims)
        } catch (error) {
          await recordFailure(entry, 'invalid-response', describeError(error), epoch)
          return
        }
        if (
          entry.target !== null &&
          (entry.target.modelKey !== liveKey || entry.target.dims !== dims)
        ) {
          // 目标 key 已明确（预选或首探后）：失配批次零写库、丢弃，按活体 key 重排。
          consecutiveDiscards += 1
          if (consecutiveDiscards >= EMBED_BACKFILL_MAX_CONSECUTIVE_DISCARDS) {
            // 端点持续交替 key/dims 时收敛到失败路径：进入既有 5s → 15s → 60s
            // 退避、`(kbId, modelKey, errorCode)` 事件去重与 getStatus lastError，
            // 而不是每次仅凭网络 RTT 节流地无限「存储读 + HTTP」重排本轮；
            // 计数限定在单轮 `runKb` 内，退避醒来重跑重新给 3 批窗口，避免永久锁死在旧 target。
            await recordFailure(
              entry,
              'invalid-response',
              `连续 ${consecutiveDiscards} 批 Embedding 响应模型键/维度与目标不一致，已暂停本轮补跑`,
              epoch,
            )
            return
          }
          entry.target = { modelKey: liveKey, dims }
          await yieldToEventLoop()
          continue
        }
        // 批次与目标一致：本轮连续失配计数清零。
        consecutiveDiscards = 0
        entry.target = { modelKey: liveKey, dims }
        const items: EmbeddingWriteItem[] = missing.map((item, index) => ({
          chunkId: item.chunkId,
          modelKey: liveKey,
          dims,
          vector: encodeUnitVectorBlob(outcome.vectors[index]!),
        }))
        await deps.putBatch(entry.kbId, items)
        if (!isCurrent(entry, epoch)) return
        clearFailure(entry)
        await yieldToEventLoop()
      }
    } catch (error) {
      if (!isCurrent(entry, epoch)) return
      await recordFailure(entry, 'storage-error', describeError(error), epoch)
    }
  }

  function scheduleKb(kbId: string, target?: EmbeddingBackfillTarget): void {
    if (disposed || currentConfig() === null) return
    const entry = entryFor(kbId)
    if (target !== undefined) entry.target = { modelKey: target.modelKey, dims: target.dims }
    if (entry.state === 'backoff') return
    if (entry.state === 'running') {
      entry.requeued = true
      return
    }
    enqueue(entry)
  }

  function updateConfig(): void {
    if (disposed) return
    const next = deps.getConfig()
    if (configIdentity(next) === configIdentity(configSnapshot)) return
    configSnapshot = next
    configEpoch += 1
    queue.length = 0
    for (const entry of entries.values()) {
      if (entry.backoffTimer !== null) {
        clearTimeout(entry.backoffTimer)
        entry.backoffTimer = null
      }
      entry.queued = false
      entry.requeued = false
      entry.retryAfterMs = undefined
      // 端点身份已变，旧 target（baseUrl/model 派生）不再有效。
      entry.target = null
      entry.consecutiveErrors = 0
      entry.failureSignature = null
      entry.lastErrorCode = null
      entry.lastError = null
      entry.abortController?.abort()
      if (entry.state !== 'running') entry.state = 'idle'
    }
  }

  async function cancelAndDrainKb(kbId: string): Promise<void> {
    const entry = entries.get(kbId)
    if (entry === undefined) {
      // 已取消但仍在收尾（并发取消）：共享同一 drain 等待，不提前 resolve。
      const pending = draining.get(kbId)
      if (pending !== undefined) await pending
      return
    }
    // 先移出登记表：在途循环的所有 isCurrent 检查立即失败，排队泵也会跳过。
    entries.delete(kbId)
    entry.queued = false
    entry.requeued = false
    entry.state = 'idle'
    entry.retryAfterMs = undefined
    if (entry.backoffTimer !== null) {
      clearTimeout(entry.backoffTimer)
      entry.backoffTimer = null
    }
    const drain = entry.drain
    entry.abortController?.abort()
    // 等待当前循环退出（含在途 putBatch 完成），此后不可能再有 Storage 写入。
    if (drain !== null) {
      draining.set(kbId, drain)
      try {
        await drain
      } finally {
        if (draining.get(kbId) === drain) draining.delete(kbId)
      }
    }
  }

  function getStatus(kbId: string): EmbeddingBackfillStatus | undefined {
    const entry = entries.get(kbId)
    if (entry === undefined || entry.state === 'idle') return undefined
    return {
      state: entry.state,
      modelKey: entry.target?.modelKey ?? null,
      dims: entry.target?.dims ?? null,
      ...(entry.lastErrorCode === null ? {} : { lastErrorCode: entry.lastErrorCode }),
      ...(entry.lastError === null ? {} : { lastError: entry.lastError }),
      ...(entry.state === 'backoff' && entry.retryAfterMs !== undefined
        ? { retryAfterMs: entry.retryAfterMs }
        : {}),
    }
  }

  function dispose(): Promise<void> {
    if (disposePromise !== null) return disposePromise
    disposed = true
    queue.length = 0
    const drains: Promise<void>[] = []
    for (const entry of entries.values()) {
      if (entry.backoffTimer !== null) {
        clearTimeout(entry.backoffTimer)
        entry.backoffTimer = null
      }
      entry.queued = false
      entry.requeued = false
      entry.abortController?.abort()
      if (entry.drain !== null) drains.push(entry.drain)
    }
    // 已被 cancelAndDrainKb 移出登记表但尚未收尾的循环同样要等。
    drains.push(...draining.values())
    disposePromise = Promise.allSettled(drains).then(() => {
      entries.clear()
    })
    return disposePromise
  }

  return { scheduleKb, updateConfig, cancelAndDrainKb, getStatus, dispose }
}
