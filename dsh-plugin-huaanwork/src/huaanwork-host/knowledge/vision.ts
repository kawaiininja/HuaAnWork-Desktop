/**
 * 知识库 Host 视觉转写流水线（M2-2 Task 5，规格 §6.3）。
 *
 * 输入是 Extraction Worker 产出的 `ExtractionVisionWork`（图片字节 / PDF 视觉页
 * 坐标 + 可选嵌图或 PDF 原字节），输出可直接落库的 `VisionTranscribeResult`
 * （sections / chunks / 状态 / 页数 / 告警）。
 *
 * 关键约束：
 * - 全局 Promise 队列严格并发 `1`；`dispose()` 置标志并中止内部
 *   `AbortController` 集合后**立即返回**，绝不 await 在途 `renderPdfPages` /
 *   HTTP（hy4-2-N-4：否则击穿 `host.dispose()` 的 950 ms 退场预算）。在途任务
 *   经 abort 信号自行收敛，被取消时 `transcribe` 以 `AbortError` 拒绝而非落地
 *   失败文档行（由调用方决定中止/回滚）。
 * - PDF 嵌图直取优先：带 `embeddedImage` 的页只调 `scaleImageForVision`，绝不
 *   调 `renderPdfPages`；只有缺少嵌图的页才按 1–3 页/批离屏渲染（仅在
 *   `visionWork.pdfBytes` 存在时，Task 4 保证「存在需渲染页 ⇔ 携带 pdfBytes」）。
 * - 单文档 fail-fast（N-10）：任一视觉页遇到 `vision-native-unavailable`、
 *   `network-blocked` / `redirect-blocked`、`network-error`、致命 HTTP 错或超时
 *   立即中止该文档剩余视觉页，绝不向死端点循环打满页数上限；前页成功、后页
 *   失败则按 `partial` 返回已成功页。
 * - 切片截断统一提升（S5-I-1，全路径无例外）：`chunkExtractedDocument` 只返回
 *   `{ chunks, truncated }`，提升由本模块负责。优先级
 *   **失败原因 > `text-truncated` > `vision-page-limit`**，任何情况下绝不把
 *   `indexed` 留在截断结果上。
 * - 0 视觉页降级基准指纹（I-3）：`transcribedVisionPages === 0` 且按三类失败
 *   （`vision-failed` / `vision-network-blocked` / `vision-native-unavailable`）
 *   降级时，输出 `computeExtractConfigHash({ visionEnabled: false })`，与完整
 *   视觉指纹严格区分，供 Task 6 的瞬态补跑（不受指纹漂移门控）使用。
 * - HTTP 只经唯一业务出口 `knowledgeHttpFetch`（`maxResponseBytes = 512 KiB`、
 *   超时、取消、脱敏、`allow_network`）；只读 `choices[0].message.content`
 *   （字符串或 `type === 'text'` 段拼接）。失败消息一律经 `maskSecrets()`，绝不
 *   携带原始 HTTP 响应体。
 *
 * 本文件会被测试以 `.ts` 源码直接加载（Node type-stripping），因此不得使用
 * `enum`、构造器参数属性或 `namespace`；纯类型导入必须写 `import type`，相对
 * 导入保留 `.ts` 后缀。
 */

import { KNOWLEDGE_VISION_MAX_EDGE_PX } from '../../knowledge-offscreen.ts'
import { maskSecrets } from '../../mask-secrets.ts'
import type {
  KnowledgeNativeCapability,
  KnowledgePdfRenderedPage,
  KnowledgeVisionImageOutput,
} from '../../runtime.ts'
import { chunkExtractedDocument } from './chunker.ts'
import { computeExtractConfigHash } from './extractors/extract-config.ts'
import { knowledgeHttpFetch } from './http-fetch.ts'
import { MAX_VISION_PDF_PAGES } from './types.ts'
import type {
  ChunkDraft,
  ExtractedDocument,
  ExtractedSection,
  ExtractionVisionWork,
  PdfVisionCandidate,
} from './types.ts'
import type { ResolvedVisionConfig } from './vision-config.ts'

/** 视觉转写请求的缺省超时（测试缝可注入更小值）。 */
export const DEFAULT_VISION_REQUEST_TIMEOUT_MS = 60_000
/** 单次 chat/completions 响应的字节硬上限（经 `readCappedBytes` 截断）。 */
export const MAX_VISION_RESPONSE_BYTES = 512 * 1024
/** 离屏渲染单批页数上限（与 `knowledge-offscreen.ts` 的 1–3 页/批契约一致）。 */
export const VISION_RENDER_PAGES_PER_BATCH = 3

const VISION_PROMPT = '请逐字转写图片中的全部文字内容，保留原有段落、列表与表格结构（表格用 Markdown 表格输出）。'
  + '不要总结、不要翻译、不要补充图片中不存在的信息，只输出转写正文。'

export interface VisionTranscribeInput {
  readonly kbId: string
  readonly relPath: string
  readonly extractConfigHash: string
  readonly maxDocTextBytes: number
  readonly visionWork: ExtractionVisionWork
  readonly visionConfig: ResolvedVisionConfig
  readonly allowNetwork: boolean
  readonly maxVisionPdfPages?: number
  readonly signal?: AbortSignal
}

export interface VisionTranscribeResult {
  readonly format: string
  readonly extractMode: 'text' | 'vision' | 'mixed' | 'none'
  readonly extractConfigHash: string
  readonly status: 'indexed' | 'partial' | 'skipped' | 'error'
  readonly statusReason?: string
  readonly sections: readonly ExtractedSection[]
  readonly chunks: readonly ChunkDraft[]
  readonly truncated: boolean
  readonly totalPages?: number
  readonly parsedPages?: number
  readonly transcribedVisionPages: number
  readonly warning?: string
}

export interface VisionTranscriber {
  transcribe(input: VisionTranscribeInput): Promise<VisionTranscribeResult>
  dispose(): Promise<void>
}

export type VisionTranscribeFailureReason =
  | 'vision-native-unavailable'
  | 'vision-network-blocked'
  | 'vision-failed'

interface VisionFailure {
  readonly reason: VisionTranscribeFailureReason
  readonly message: string
}

type PageTranscription =
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly failure: VisionFailure }

interface ChatEndpoint {
  readonly url: string
  readonly model: string
  readonly apiKey: string
}

interface RequestTranscriptionOptions {
  readonly endpoint: ChatEndpoint
  readonly allowNetwork: boolean
  readonly timeoutMs: number
  readonly fetchImpl: typeof fetch | undefined
  readonly imageBase64: string
  readonly mimeType: string
  readonly signal: AbortSignal
}

function normalizeRequestTimeout(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return DEFAULT_VISION_REQUEST_TIMEOUT_MS
  return Math.max(1, Math.trunc(value))
}

/** 注入更小正整数仅测试缝；非法值回落共享硬常量 `MAX_VISION_PDF_PAGES = 50`。 */
function normalizePageLimit(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value) || value < 1) return MAX_VISION_PDF_PAGES
  return Math.min(MAX_VISION_PDF_PAGES, Math.max(1, Math.trunc(value)))
}

function abortError(): Error {
  const error = new Error('knowledge vision transcription aborted')
  error.name = 'AbortError'
  return error
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message || error.name : String(error)
}

function encodeBase64(bytes: Uint8Array): string {
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64')
}

function failure(reason: VisionTranscribeFailureReason, message: string): VisionFailure {
  return { reason, message: maskSecrets(message) }
}

function nativeUnavailableFailure(): VisionFailure {
  return failure(
    'vision-native-unavailable',
    '视觉转写不可用：主进程未装配视觉缩放 / PDF 离屏渲染能力',
  )
}

function isNativeUnavailableError(error: unknown): boolean {
  return describeError(error) === 'knowledge-native-unavailable'
}

function endpointOf(config: ResolvedVisionConfig): ChatEndpoint | undefined {
  const endpoint = config.endpoint
  if (!config.enabled || endpoint === undefined) return undefined
  return {
    url: `${endpoint.base_url.replace(/\/+$/u, '')}/chat/completions`,
    model: endpoint.model,
    apiKey: endpoint.api_key,
  }
}

/** 只读 `choices[0].message.content`：字符串或 `type === 'text'` 段拼接。 */
function extractCompletionText(payload: unknown): string | undefined {
  if (typeof payload !== 'object' || payload === null) return undefined
  const choices = (payload as { choices?: unknown }).choices
  if (!Array.isArray(choices) || choices.length === 0) return undefined
  const first = choices[0] as { message?: unknown } | undefined
  if (typeof first !== 'object' || first === null) return undefined
  const message = (first as { message?: unknown }).message
  if (typeof message !== 'object' || message === null) return undefined
  const content = (message as { content?: unknown }).content
  if (typeof content === 'string') {
    const trimmed = content.trim()
    return trimmed === '' ? undefined : trimmed
  }
  if (!Array.isArray(content)) return undefined
  let text = ''
  for (const part of content) {
    if (typeof part !== 'object' || part === null) continue
    const segment = part as { type?: unknown; text?: unknown }
    if (segment.type !== 'text' || typeof segment.text !== 'string') continue
    text += segment.text
  }
  const trimmed = text.trim()
  return trimmed === '' ? undefined : trimmed
}

async function requestTranscription(options: RequestTranscriptionOptions): Promise<PageTranscription> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  const apiKey = options.endpoint.apiKey.trim()
  if (apiKey !== '') headers['Authorization'] = `Bearer ${apiKey}`
  const payload = {
    model: options.endpoint.model,
    stream: false,
    messages: [
      {
        role: 'user',
        content: [
          { type: 'text', text: VISION_PROMPT },
          {
            type: 'image_url',
            image_url: { url: `data:${options.mimeType};base64,${options.imageBase64}` },
          },
        ],
      },
    ],
  }

  const result = await knowledgeHttpFetch({
    url: options.endpoint.url,
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
    allowNetwork: options.allowNetwork,
    timeoutMs: options.timeoutMs,
    maxResponseBytes: MAX_VISION_RESPONSE_BYTES,
    signal: options.signal,
    ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
  })

  if (!result.ok) {
    if (result.reason === 'aborted') throw abortError()
    if (result.reason === 'network-blocked' || result.reason === 'redirect-blocked') {
      return { ok: false, failure: failure('vision-network-blocked', result.error) }
    }
    // http-error（401/403/404/5xx）/ timeout / network-error / invalid-url 一律 vision-failed；
    // result.error 已由 knowledgeHttpFetch 脱敏，且绝不包含上游响应体正文。
    return { ok: false, failure: failure('vision-failed', result.error) }
  }
  if (options.signal.aborted) throw abortError()
  if (result.truncated) {
    return { ok: false, failure: failure('vision-failed', '视觉转写响应超过大小上限') }
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(new TextDecoder().decode(result.bytes))
  } catch {
    return { ok: false, failure: failure('vision-failed', '视觉转写响应不是合法 JSON') }
  }
  const text = extractCompletionText(parsed)
  if (text === undefined) {
    return {
      ok: false,
      failure: failure('vision-failed', '视觉转写响应缺少 choices[0].message.content 文本'),
    }
  }
  return { ok: true, text }
}

function visionPageSection(page: number, text: string): ExtractedSection {
  return { headingPath: '', locator: { kind: 'page', page, mode: 'vision' }, text }
}

function imageSection(text: string): ExtractedSection {
  return { headingPath: '', locator: { kind: 'image' }, text }
}

function locatorPageOrder(locator: ExtractedSection['locator']): number {
  return locator.kind === 'page' ? locator.page : Number.MAX_SAFE_INTEGER
}

/** 文本页与转写成功的视觉页按页码升序合并（同页不会同时是文字页与视觉页）。 */
function mergePdfSections(
  textSections: readonly ExtractedSection[],
  visionSections: readonly ExtractedSection[],
): ExtractedSection[] {
  return [...textSections, ...visionSections].sort(
    (left, right) => locatorPageOrder(left.locator) - locatorPageOrder(right.locator),
  )
}

interface ChunkedOutcome {
  readonly sections: readonly ExtractedSection[]
  readonly chunks: readonly ChunkDraft[]
  readonly truncated: boolean
}

function chunkSections(args: {
  readonly format: string
  readonly extractMode: ExtractedDocument['extractMode']
  readonly extractConfigHash: string
  readonly sections: readonly ExtractedSection[]
  readonly maxDocTextBytes: number
  readonly workerTextTruncated: boolean
}): ChunkedOutcome {
  const doc: ExtractedDocument = {
    format: args.format,
    extractMode: args.extractMode,
    extractConfigHash: args.extractConfigHash,
    status: 'indexed',
    sections: args.sections,
  }
  const chunked = chunkExtractedDocument(doc, { maxTextBytes: args.maxDocTextBytes })
  return {
    sections: args.sections,
    chunks: chunked.chunks,
    // Worker 已按文本预算截断的 PDF 同样计入 `truncated`（内容确实少了）。
    truncated: chunked.truncated || args.workerTextTruncated,
  }
}

export function createKnowledgeVisionTranscriber(options: {
  readonly getKnowledgeNative: () => KnowledgeNativeCapability | undefined
  readonly fetchImpl?: typeof fetch
  readonly requestTimeoutMs?: number
}): VisionTranscriber {
  const requestTimeoutMs = normalizeRequestTimeout(options.requestTimeoutMs)
  const fetchImpl = options.fetchImpl
  let disposed = false
  const activeControllers = new Set<AbortController>()
  /** 全局串行队列尾：每个任务的 settle（含拒绝）后下一个才启动，严格并发 1。 */
  let tail: Promise<unknown> = Promise.resolve()

  function enqueue(input: VisionTranscribeInput): Promise<VisionTranscribeResult> {
    if (disposed || input.signal?.aborted === true) return Promise.reject(abortError())
    const controller = new AbortController()
    activeControllers.add(controller)
    const result = Promise.withResolvers<VisionTranscribeResult>()
    const onAbort = (): void => { result.reject(abortError()) }
    const onExternalAbort = (): void => { controller.abort() }
    controller.signal.addEventListener('abort', onAbort, { once: true })
    input.signal?.addEventListener('abort', onExternalAbort, { once: true })
    const cleanup = (): void => {
      activeControllers.delete(controller)
      controller.signal.removeEventListener('abort', onAbort)
      input.signal?.removeEventListener('abort', onExternalAbort)
    }
    // Caller cancellation settles immediately, including queued work. The tail
    // follows actual execution, NOT the caller's result, so a canceled queued
    // job can never let its successor overlap the still-running predecessor.
    const run = tail.then(() => transcribeInner(input, controller.signal))
    tail = run.then(result.resolve, result.reject).then(cleanup)
    return result.promise
  }

  async function transcribeEmbeddedImage(args: {
    readonly native: KnowledgeNativeCapability
    readonly candidate: PdfVisionCandidate
    readonly endpoint: ChatEndpoint
    readonly allowNetwork: boolean
    readonly signal: AbortSignal
  }): Promise<PageTranscription> {
    const embedded = args.candidate.embeddedImage
    if (embedded === undefined) {
      return { ok: false, failure: failure('vision-failed', '嵌图候选缺少图像字节') }
    }
    const scale = args.native.scaleImageForVision
    if (scale === undefined) return { ok: false, failure: nativeUnavailableFailure() }
    let scaled: KnowledgeVisionImageOutput
    try {
      scaled = await scale.call(
        args.native,
        {
          imageBase64: encodeBase64(embedded.bytes),
          mimeType: embedded.mimeType,
          maxEdgePx: KNOWLEDGE_VISION_MAX_EDGE_PX,
        },
        args.signal,
      )
    } catch (error) {
      if (args.signal.aborted) throw abortError()
      if (isNativeUnavailableError(error)) return { ok: false, failure: nativeUnavailableFailure() }
      return {
        ok: false,
        failure: failure('vision-failed', `视觉图片缩放失败：${describeError(error)}`),
      }
    }
    if (args.signal.aborted) throw abortError()
    return requestTranscription({
      endpoint: args.endpoint,
      allowNetwork: args.allowNetwork,
      timeoutMs: requestTimeoutMs,
      fetchImpl,
      imageBase64: scaled.imageBase64,
      mimeType: scaled.mimeType,
      signal: args.signal,
    })
  }

  async function transcribeImageWork(
    input: VisionTranscribeInput,
    endpoint: ChatEndpoint,
    signal: AbortSignal,
  ): Promise<VisionTranscribeResult> {
    const work = input.visionWork
    if (work.kind !== 'image') throw new Error('expected image vision work')
    const format = work.ext.replace(/^\./u, '')
    const native = options.getKnowledgeNative()
    const scale = native?.scaleImageForVision
    if (native === undefined || scale === undefined) {
      return finishImage(input, format, [], 0, nativeUnavailableFailure())
    }
    let scaled: KnowledgeVisionImageOutput
    try {
      scaled = await scale.call(
        native,
        {
          imageBase64: encodeBase64(work.imageBytes),
          mimeType: work.mimeType,
          maxEdgePx: KNOWLEDGE_VISION_MAX_EDGE_PX,
        },
        signal,
      )
    } catch (error) {
      if (signal.aborted) throw abortError()
      return finishImage(
        input,
        format,
        [],
        0,
        isNativeUnavailableError(error)
          ? nativeUnavailableFailure()
          : failure('vision-failed', `视觉图片缩放失败：${describeError(error)}`),
      )
    }
    if (signal.aborted) throw abortError()
    const outcome = await requestTranscription({
      endpoint,
      allowNetwork: input.allowNetwork,
      timeoutMs: requestTimeoutMs,
      fetchImpl,
      imageBase64: scaled.imageBase64,
      mimeType: scaled.mimeType,
      signal,
    })
    if (!outcome.ok) return finishImage(input, format, [], 0, outcome.failure)
    return finishImage(input, format, [imageSection(outcome.text)], 1, undefined)
  }

  function finishImage(
    input: VisionTranscribeInput,
    format: string,
    sections: readonly ExtractedSection[],
    transcribedVisionPages: number,
    failed: VisionFailure | undefined,
  ): VisionTranscribeResult {
    const chunked = chunkSections({
      format,
      extractMode: 'vision',
      extractConfigHash: input.extractConfigHash,
      sections,
      maxDocTextBytes: input.maxDocTextBytes,
      workerTextTruncated: false,
    })
    const status = failed !== undefined ? 'skipped' : chunked.truncated ? 'partial' : 'indexed'
    const statusReason = failed !== undefined
      ? failed.reason
      : chunked.truncated
        ? 'text-truncated'
        : undefined
    const extractConfigHash = failed !== undefined
      ? computeExtractConfigHash({ visionEnabled: false })
      : input.extractConfigHash
    return {
      format,
      extractMode: 'vision',
      extractConfigHash,
      status,
      ...(statusReason === undefined ? {} : { statusReason }),
      sections: chunked.sections,
      chunks: chunked.chunks,
      truncated: chunked.truncated,
      transcribedVisionPages,
      ...(failed === undefined ? {} : { warning: failed.message }),
    }
  }

  async function transcribePdfWork(
    input: VisionTranscribeInput,
    endpoint: ChatEndpoint,
    signal: AbortSignal,
  ): Promise<VisionTranscribeResult> {
    const work = input.visionWork
    if (work.kind !== 'pdf') throw new Error('expected pdf vision work')
    const native = options.getKnowledgeNative()
    const limit = normalizePageLimit(input.maxVisionPdfPages)
    const candidates = [...work.visionPages].sort((left, right) => left.page - right.page)
    const selected = candidates.slice(0, limit)
    const pageLimitHit = candidates.length > selected.length
    const visionSections: ExtractedSection[] = []
    let failed: VisionFailure | undefined
    let index = 0
    let pdfBase64: string | undefined

    while (index < selected.length && failed === undefined) {
      if (signal.aborted) throw abortError()
      const candidate = selected[index]
      if (candidate === undefined) break

      if (candidate.embeddedImage !== undefined) {
        if (native === undefined || native.scaleImageForVision === undefined) {
          failed = nativeUnavailableFailure()
          break
        }
        const outcome = await transcribeEmbeddedImage({
          native,
          candidate,
          endpoint,
          allowNetwork: input.allowNetwork,
          signal,
        })
        if (!outcome.ok) {
          failed = outcome.failure
          break
        }
        visionSections.push(visionPageSection(candidate.page, outcome.text))
        index += 1
        continue
      }

      const batch: PdfVisionCandidate[] = []
      while (index < selected.length && batch.length < VISION_RENDER_PAGES_PER_BATCH) {
        const next = selected[index]
        if (next === undefined || next.embeddedImage !== undefined) break
        batch.push(next)
        index += 1
      }
      if (batch.length === 0) continue
      const render = native?.renderPdfPages
      if (native === undefined || render === undefined || work.pdfBytes === undefined) {
        // Task 4 保证「存在需渲染页 ⇔ 携带 pdfBytes」；缺任一项都视为原生能力不可用。
        failed = nativeUnavailableFailure()
        break
      }
      if (pdfBase64 === undefined) pdfBase64 = encodeBase64(work.pdfBytes)
      let rendered: readonly KnowledgePdfRenderedPage[]
      try {
        rendered = await render.call(
          native,
          {
            pdfBase64,
            pages: batch.map((entry) => entry.page),
            maxEdgePx: KNOWLEDGE_VISION_MAX_EDGE_PX,
          },
          signal,
        )
      } catch (error) {
        if (signal.aborted) throw abortError()
        failed = isNativeUnavailableError(error)
          ? nativeUnavailableFailure()
          : failure('vision-failed', `PDF 离屏渲染失败：${describeError(error)}`)
        break
      }
      if (signal.aborted) throw abortError()
      const renderedByPage = new Map<number, KnowledgePdfRenderedPage>()
      for (const page of rendered) renderedByPage.set(page.page, page)
      for (const entry of batch) {
        const renderedPage = renderedByPage.get(entry.page)
        if (renderedPage === undefined) {
          failed = failure('vision-failed', `离屏渲染未返回第 ${entry.page} 页`)
          break
        }
        const outcome = await requestTranscription({
          endpoint,
          allowNetwork: input.allowNetwork,
          timeoutMs: requestTimeoutMs,
          fetchImpl,
          imageBase64: renderedPage.imageBase64,
          mimeType: renderedPage.mimeType,
          signal,
        })
        if (!outcome.ok) {
          failed = outcome.failure
          break
        }
        visionSections.push(visionPageSection(entry.page, outcome.text))
      }
    }

    return finishPdf(input, work, visionSections, pageLimitHit, failed)
  }

  function finishPdf(
    input: VisionTranscribeInput,
    work: Extract<ExtractionVisionWork, { kind: 'pdf' }>,
    visionSections: readonly ExtractedSection[],
    pageLimitHit: boolean,
    failed: VisionFailure | undefined,
  ): VisionTranscribeResult {
    const textSections = work.textSections.filter((section) => section.text.trim() !== '')
    const transcribedVisionPages = visionSections.length
    const hasVisionPages = work.visionPages.length > 0
    const extractMode: ExtractedDocument['extractMode'] = hasVisionPages
      ? textSections.length > 0
        ? 'mixed'
        : 'vision'
      : textSections.length > 0
        ? 'text'
        : 'none'
    const sections = mergePdfSections(textSections, visionSections)
    const chunked = chunkSections({
      format: 'pdf',
      extractMode,
      extractConfigHash: input.extractConfigHash,
      sections,
      maxDocTextBytes: input.maxDocTextBytes,
      workerTextTruncated: work.textTruncated,
    })
    // S5-I-1 三档优先级：失败原因 > text-truncated > vision-page-limit。
    const status = failed !== undefined
      ? transcribedVisionPages === 0 && textSections.length === 0
        ? 'skipped'
        : 'partial'
      : chunked.truncated
        ? 'partial'
        : pageLimitHit
          ? 'partial'
          : 'indexed'
    const statusReason = failed !== undefined
      ? failed.reason
      : chunked.truncated
        ? 'text-truncated'
        : pageLimitHit
          ? 'vision-page-limit'
          : undefined
    // I-3：0 视觉页且因瞬态原因降级时回退非视觉基准指纹，与完整视觉指纹严格区分。
    const extractConfigHash = failed !== undefined && transcribedVisionPages === 0
      ? computeExtractConfigHash({ visionEnabled: false })
      : input.extractConfigHash
    return {
      format: 'pdf',
      extractMode,
      extractConfigHash,
      status,
      ...(statusReason === undefined ? {} : { statusReason }),
      sections: chunked.sections,
      chunks: chunked.chunks,
      truncated: chunked.truncated,
      totalPages: work.totalPages,
      parsedPages: textSections.length + transcribedVisionPages,
      transcribedVisionPages,
      ...(failed === undefined ? {} : { warning: failed.message }),
    }
  }

  function transcribeInner(input: VisionTranscribeInput, signal: AbortSignal): Promise<VisionTranscribeResult> {
    if (disposed || signal.aborted) return Promise.reject(abortError())
    const endpoint = endpointOf(input.visionConfig)
    if (endpoint === undefined) {
      return Promise.reject(new Error('knowledge vision transcription requires an enabled vision model'))
    }
    if (input.visionWork.kind === 'image') return transcribeImageWork(input, endpoint, signal)
    return transcribePdfWork(input, endpoint, signal)
  }

  return {
    transcribe(input: VisionTranscribeInput): Promise<VisionTranscribeResult> {
      return enqueue(input)
    },
    async dispose(): Promise<void> {
      disposed = true
      // hy4-2-N-4：只发 abort，绝不在退场预算内 await 在途渲染/HTTP。
      for (const controller of activeControllers) controller.abort()
      activeControllers.clear()
    },
  }
}
