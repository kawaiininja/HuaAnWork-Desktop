import { describe, expect, test } from 'vitest'

import { KNOWLEDGE_VISION_MAX_EDGE_PX } from '../../src/knowledge-offscreen.ts'
import { computeExtractConfigHash } from '../../src/huaanwork-host/knowledge/extractors/extract-config.ts'
import { MAX_VISION_PDF_PAGES } from '../../src/huaanwork-host/knowledge/types.ts'
import type {
  ExtractedSection,
  ExtractionVisionWork,
  PdfVisionCandidate,
} from '../../src/huaanwork-host/knowledge/types.ts'
import type { ResolvedVisionConfig } from '../../src/huaanwork-host/knowledge/vision-config.ts'
import {
  createKnowledgeVisionTranscriber,
  type VisionTranscribeInput,
} from '../../src/huaanwork-host/knowledge/vision.ts'
import type {
  KnowledgeNativeCapability,
  KnowledgePdfRenderedPage,
  KnowledgePdfRenderInput,
  KnowledgeVisionImageOutput,
  KnowledgeVisionScaleInput,
} from '../../src/runtime.ts'

const LAN_BASE = 'http://127.0.0.1:11434/v1'
const PUBLIC_BASE = 'https://api.openai.com/v1'
const VISION_HASH = 'hash-vision'
const BASELINE_HASH = computeExtractConfigHash({ visionEnabled: false })
const MAX_EDGE = KNOWLEDGE_VISION_MAX_EDGE_PX
/** 320 字符长文：注入小 `maxDocTextBytes` 时必然触到切片字节上限。 */
const LONG_TEXT = '扫描页转写内容。'.repeat(40)
const IMAGE_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const PDF_BYTES = new TextEncoder().encode('%PDF-1.7 fake scanned pdf bytes')

function base64Of(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64')
}

function visionConfig(opts: { baseUrl?: string; apiKey?: string } = {}): ResolvedVisionConfig {
  return {
    enabled: true,
    visionModelId: 'vlm',
    endpoint: {
      id: 'vlm',
      base_url: opts.baseUrl ?? LAN_BASE,
      model: 'vlm-model',
      api_key: opts.apiKey ?? 'sk-vlm-test-key',
    },
  }
}

function chatResponse(text: string): Response {
  return new Response(JSON.stringify({ choices: [{ message: { content: text } }] }), { status: 200 })
}

interface FetchCall {
  readonly url: string
  readonly init: RequestInit | undefined
}

function recordingFetch(
  calls: FetchCall[],
  respond: (call: FetchCall, index: number) => Response | Promise<Response>,
): typeof fetch {
  return async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const call: FetchCall = { url, init }
    calls.push(call)
    return respond(call, calls.length - 1)
  }
}

/** 挂起直到调用方 abort（模拟超时 / dispose 的在途等待）。 */
function hangUntilAborted(_input: string | URL | Request, init?: RequestInit): Promise<Response> {
  return new Promise<Response>((_resolve, reject) => {
    const signal = init?.signal
    if (signal === null || signal === undefined) {
      reject(new Error('missing combined abort signal'))
      return
    }
    if (signal.aborted) {
      reject(signal.reason)
      return
    }
    signal.addEventListener('abort', () => reject(signal.reason), { once: true })
  })
}

interface ChatRequestBody {
  readonly model?: unknown
  readonly messages?: readonly {
    readonly role?: unknown
    readonly content?: readonly {
      readonly type?: unknown
      readonly text?: unknown
      readonly image_url?: { readonly url?: unknown }
    }[]
  }[]
}

function chatBodyOf(call: FetchCall): ChatRequestBody {
  return JSON.parse(String(call.init?.body)) as ChatRequestBody
}

function authorizationOf(call: FetchCall): string | undefined {
  return (call.init?.headers as Record<string, string> | undefined)?.['Authorization']
}

interface NativeCallLog {
  readonly scale: Array<{ readonly input: KnowledgeVisionScaleInput; readonly signal: AbortSignal | undefined }>
  readonly render: Array<{ readonly input: KnowledgePdfRenderInput; readonly signal: AbortSignal | undefined }>
}

function fakeNative(opts: {
  scale?: (input: KnowledgeVisionScaleInput, signal?: AbortSignal) => Promise<KnowledgeVisionImageOutput>
  render?: (input: KnowledgePdfRenderInput, signal?: AbortSignal) => Promise<readonly KnowledgePdfRenderedPage[]>
} = {}): { native: KnowledgeNativeCapability; calls: NativeCallLog } {
  const calls: NativeCallLog = { scale: [], render: [] }
  const native: KnowledgeNativeCapability = {
    revealInFolder: async () => undefined,
    scaleImageForVision: async (input, signal) => {
      calls.scale.push({ input, signal })
      if (opts.scale !== undefined) return await opts.scale(input, signal)
      return { imageBase64: 'scaled-jpeg', mimeType: 'image/jpeg', width: 640, height: 480 }
    },
    renderPdfPages: async (input, signal) => {
      calls.render.push({ input, signal })
      if (opts.render !== undefined) return await opts.render(input, signal)
      return input.pages.map((page) => ({
        page,
        imageBase64: `rendered-${page}`,
        mimeType: 'image/jpeg' as const,
        width: 640,
        height: 480,
      }))
    },
  }
  return { native, calls }
}

function createTranscriber(opts: {
  native?: KnowledgeNativeCapability
  fetchImpl?: typeof fetch
  requestTimeoutMs?: number
}) {
  return createKnowledgeVisionTranscriber({
    getKnowledgeNative: () => opts.native,
    ...(opts.fetchImpl === undefined ? {} : { fetchImpl: opts.fetchImpl }),
    ...(opts.requestTimeoutMs === undefined ? {} : { requestTimeoutMs: opts.requestTimeoutMs }),
  })
}

function makeInput(
  visionWork: ExtractionVisionWork,
  overrides: Partial<VisionTranscribeInput> = {},
): VisionTranscribeInput {
  return {
    kbId: 'kb-1',
    relPath: 'docs/sample.pdf',
    extractConfigHash: VISION_HASH,
    maxDocTextBytes: 1_000_000,
    visionWork,
    visionConfig: visionConfig(),
    allowNetwork: true,
    ...overrides,
  }
}

function imageWork(
  ext: '.png' | '.jpg' | '.jpeg' | '.webp',
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp',
): ExtractionVisionWork {
  return { kind: 'image', ext, mimeType, imageBytes: IMAGE_BYTES }
}

interface PdfWorkOptions {
  readonly visionPages: readonly PdfVisionCandidate[]
  readonly totalPages?: number
  readonly textSections?: readonly ExtractedSection[]
  readonly textTruncated?: boolean
  readonly pdfBytes?: Uint8Array
}

function pdfWork(opts: PdfWorkOptions): ExtractionVisionWork {
  const needsRender = opts.visionPages.some((candidate) => candidate.embeddedImage === undefined)
  return {
    kind: 'pdf',
    totalPages: opts.totalPages ?? opts.visionPages.length,
    textSections: opts.textSections ?? [],
    textTruncated: opts.textTruncated ?? false,
    visionPages: opts.visionPages,
    ...(needsRender || opts.pdfBytes !== undefined ? { pdfBytes: opts.pdfBytes ?? PDF_BYTES } : {}),
  }
}

function scanPages(count: number, from = 1): PdfVisionCandidate[] {
  return Array.from({ length: count }, (_value, index) => ({ page: from + index }))
}

function embeddedPages(pageNumbers: readonly number[]): PdfVisionCandidate[] {
  return pageNumbers.map((page) => ({
    page,
    embeddedImage: { bytes: new Uint8Array([page, page, page]), mimeType: 'image/png' as const },
  }))
}

function textPage(page: number, text: string): ExtractedSection {
  return { headingPath: '', locator: { kind: 'page', page, mode: 'text' }, text }
}

describe('standalone image transcription', () => {
  test('scales through knowledgeNative, calls the OpenAI-compatible endpoint with a data URL and indexes an image section', async () => {
    const { native, calls } = fakeNative()
    const fetchCalls: FetchCall[] = []
    const transcriber = createTranscriber({
      native,
      fetchImpl: recordingFetch(fetchCalls, () => chatResponse('图中文字：合规说明')),
    })

    const result = await transcriber.transcribe(makeInput(imageWork('.png', 'image/png')))

    expect(calls.scale).toHaveLength(1)
    expect(calls.scale[0]!.input).toEqual({
      imageBase64: base64Of(IMAGE_BYTES),
      mimeType: 'image/png',
      maxEdgePx: MAX_EDGE,
    })
    expect(calls.scale[0]!.signal).toBeInstanceOf(AbortSignal)
    expect(calls.render).toHaveLength(0)

    expect(fetchCalls).toHaveLength(1)
    expect(fetchCalls[0]!.url).toBe(`${LAN_BASE}/chat/completions`)
    expect(fetchCalls[0]!.init?.method).toBe('POST')
    expect(authorizationOf(fetchCalls[0]!)).toBe('Bearer sk-vlm-test-key')
    const body = chatBodyOf(fetchCalls[0]!)
    expect(body.model).toBe('vlm-model')
    const content = body.messages?.[0]?.content ?? []
    expect(content[0]?.type).toBe('text')
    expect(typeof content[0]?.text).toBe('string')
    const imagePart = content.find((part) => part.type === 'image_url')
    expect(imagePart?.image_url?.url).toBe('data:image/jpeg;base64,scaled-jpeg')

    expect(result.status).toBe('indexed')
    expect(result.statusReason).toBeUndefined()
    expect(result.extractMode).toBe('vision')
    expect(result.format).toBe('png')
    expect(result.extractConfigHash).toBe(VISION_HASH)
    expect(result.transcribedVisionPages).toBe(1)
    expect(result.truncated).toBe(false)
    expect(result.sections).toEqual([
      { headingPath: '', locator: { kind: 'image' }, text: '图中文字：合规说明' },
    ])
    expect(result.chunks).toHaveLength(1)
    expect(result.chunks[0]!.content).toContain('图中文字：合规说明')
    expect(result.totalPages).toBeUndefined()
    expect(result.parsedPages).toBeUndefined()
    expect(result.warning).toBeUndefined()
  })

  test('jpg, jpeg and webp images keep their format and pass the source mime type to the scaler', async () => {
    const cases = [
      { ext: '.jpg', mime: 'image/jpeg', format: 'jpg' },
      { ext: '.jpeg', mime: 'image/jpeg', format: 'jpeg' },
      { ext: '.webp', mime: 'image/webp', format: 'webp' },
    ] as const
    for (const entry of cases) {
      const { native, calls } = fakeNative()
      const transcriber = createTranscriber({
        native,
        fetchImpl: recordingFetch([], () => chatResponse('图片转写')),
      })
      const result = await transcriber.transcribe(makeInput(imageWork(entry.ext, entry.mime)))
      expect(calls.scale[0]!.input.mimeType).toBe(entry.mime)
      expect(result.format).toBe(entry.format)
      expect(result.status).toBe('indexed')
      expect(result.extractMode).toBe('vision')
    }
  })

  test('normalizes trailing slashes on base_url and omits Authorization for a blank api_key', async () => {
    const { native } = fakeNative()
    const fetchCalls: FetchCall[] = []
    const transcriber = createTranscriber({
      native,
      fetchImpl: recordingFetch(fetchCalls, () => chatResponse('转写')),
    })
    const result = await transcriber.transcribe(
      makeInput(imageWork('.png', 'image/png'), {
        visionConfig: visionConfig({ baseUrl: `${LAN_BASE}/`, apiKey: '   ' }),
      }),
    )
    expect(fetchCalls[0]!.url).toBe(`${LAN_BASE}/chat/completions`)
    expect(authorizationOf(fetchCalls[0]!)).toBeUndefined()
    expect(result.status).toBe('indexed')
  })

  test('joins text segments of an array-shaped message content response', async () => {
    const { native } = fakeNative()
    const transcriber = createTranscriber({
      native,
      fetchImpl: recordingFetch([], () =>
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: [
                    { type: 'text', text: '前半' },
                    { type: 'image_url', image_url: { url: 'ignored' } },
                    { type: 'text', text: '后半' },
                  ],
                },
              },
            ],
          }),
          { status: 200 },
        ),
      ),
    })
    const result = await transcriber.transcribe(makeInput(imageWork('.png', 'image/png')))
    expect(result.status).toBe('indexed')
    expect(result.sections[0]!.text).toBe('前半后半')
  })
})

describe('PDF embedded-first transcription', () => {
  test('uses embedded images via the scaler and never calls renderPdfPages', async () => {
    const { native, calls } = fakeNative()
    const fetchCalls: FetchCall[] = []
    const transcriber = createTranscriber({
      native,
      fetchImpl: recordingFetch(fetchCalls, () => chatResponse('页内文字')),
    })

    const result = await transcriber.transcribe(makeInput(pdfWork({ visionPages: embeddedPages([1, 2]) })))

    expect(calls.render).toHaveLength(0)
    expect(calls.scale).toHaveLength(2)
    expect(calls.scale.map((call) => call.input.imageBase64)).toEqual([
      base64Of(new Uint8Array([1, 1, 1])),
      base64Of(new Uint8Array([2, 2, 2])),
    ])
    expect(fetchCalls).toHaveLength(2)
    expect(result.status).toBe('indexed')
    expect(result.extractMode).toBe('vision')
    expect(result.format).toBe('pdf')
    expect(result.transcribedVisionPages).toBe(2)
    expect(result.totalPages).toBe(2)
    expect(result.parsedPages).toBe(2)
    expect(result.sections.map((section) => section.locator)).toEqual([
      { kind: 'page', page: 1, mode: 'vision' },
      { kind: 'page', page: 2, mode: 'vision' },
    ])
  })
})

describe('PDF offscreen render batching', () => {
  test('renders five scanned pages in [1,2,3] and [4,5] batches', async () => {
    const { native, calls } = fakeNative()
    const fetchCalls: FetchCall[] = []
    const transcriber = createTranscriber({
      native,
      fetchImpl: recordingFetch(fetchCalls, () => chatResponse('扫描页文字')),
    })

    const result = await transcriber.transcribe(makeInput(pdfWork({ visionPages: scanPages(5) })))

    expect(calls.render.map((call) => [...call.input.pages])).toEqual([
      [1, 2, 3],
      [4, 5],
    ])
    expect(calls.render[0]!.input.pdfBase64).toBe(base64Of(PDF_BYTES))
    expect(calls.render[0]!.input.maxEdgePx).toBe(MAX_EDGE)
    expect(calls.scale).toHaveLength(0)
    expect(fetchCalls).toHaveLength(5)
    expect(result.status).toBe('indexed')
    expect(result.extractMode).toBe('vision')
    expect(result.transcribedVisionPages).toBe(5)
    expect(result.totalPages).toBe(5)
    expect(result.parsedPages).toBe(5)
  })

  test('renders seven pages with maxVisionPdfPages = 7 in [1,2,3], [4,5,6], [7] batches', async () => {
    const { native, calls } = fakeNative()
    const fetchCalls: FetchCall[] = []
    const transcriber = createTranscriber({
      native,
      fetchImpl: recordingFetch(fetchCalls, () => chatResponse('扫描页文字')),
    })

    const result = await transcriber.transcribe(
      makeInput(pdfWork({ visionPages: scanPages(7) }), { maxVisionPdfPages: 7 }),
    )

    expect(calls.render.map((call) => [...call.input.pages])).toEqual([
      [1, 2, 3],
      [4, 5, 6],
      [7],
    ])
    expect(fetchCalls).toHaveLength(7)
    expect(result.status).toBe('indexed')
    expect(result.transcribedVisionPages).toBe(7)
    expect(result.parsedPages).toBe(7)
  })
})

describe('MAX_VISION_PDF_PAGES truncation', () => {
  test.each([[100, 50], [50.9, 50], [1.9, 1], [-1, 50], [NaN, 50], [Infinity, 50]])(
    'clamps injected limit %s to %s pages without changing the canonical input hash', async (limit, expected) => {
      const fetchCalls: FetchCall[] = []
      const transcriber = createTranscriber({ native: fakeNative().native, fetchImpl: recordingFetch(fetchCalls, () => chatResponse('text')) })
      const result = await transcriber.transcribe(makeInput(pdfWork({ visionPages: scanPages(51) }), { maxVisionPdfPages: limit }))
      expect(fetchCalls).toHaveLength(expected)
      expect(result).toMatchObject({ status: 'partial', statusReason: 'vision-page-limit', transcribedVisionPages: expected, extractConfigHash: VISION_HASH })
    },
  )
  test('maxVisionPdfPages = 2 on a five page scan transcribes only the first two pages', async () => {
    const { native, calls } = fakeNative()
    const fetchCalls: FetchCall[] = []
    const transcriber = createTranscriber({
      native,
      fetchImpl: recordingFetch(fetchCalls, () => chatResponse('扫描页文字')),
    })

    const result = await transcriber.transcribe(
      makeInput(pdfWork({ visionPages: scanPages(5) }), { maxVisionPdfPages: 2 }),
    )

    expect(calls.render.map((call) => [...call.input.pages])).toEqual([[1, 2]])
    expect(fetchCalls).toHaveLength(2)
    expect(result.status).toBe('partial')
    expect(result.statusReason).toBe('vision-page-limit')
    expect(result.parsedPages).toBe(2)
    expect(result.totalPages).toBe(5)
    expect(result.transcribedVisionPages).toBe(2)
    expect(result.truncated).toBe(false)
  })

  test('a mixed PDF with one text page and three scanned pages reports 3/4 parsed', async () => {
    const { native } = fakeNative()
    const transcriber = createTranscriber({
      native,
      fetchImpl: recordingFetch([], () => chatResponse('扫描页文字')),
    })

    const result = await transcriber.transcribe(
      makeInput(
        pdfWork({
          totalPages: 4,
          textSections: [textPage(1, '第一页正文')],
          visionPages: scanPages(3, 2),
        }),
        { maxVisionPdfPages: 2 },
      ),
    )

    expect(result.extractMode).toBe('mixed')
    expect(result.status).toBe('partial')
    expect(result.statusReason).toBe('vision-page-limit')
    expect(result.parsedPages).toBe(3)
    expect(result.totalPages).toBe(4)
    expect(result.transcribedVisionPages).toBe(2)
    expect(result.sections.map((section) => section.locator)).toEqual([
      { kind: 'page', page: 1, mode: 'text' },
      { kind: 'page', page: 2, mode: 'vision' },
      { kind: 'page', page: 3, mode: 'vision' },
    ])
  })

  test('defaults to the shared MAX_VISION_PDF_PAGES = 50 hard constant', async () => {
    expect(MAX_VISION_PDF_PAGES).toBe(50)
    const { native, calls } = fakeNative()
    const transcriber = createTranscriber({
      native,
      fetchImpl: recordingFetch([], () => chatResponse('扫描页文字')),
    })

    const result = await transcriber.transcribe(makeInput(pdfWork({ visionPages: scanPages(51) })))

    expect(calls.render).toHaveLength(17)
    expect(result.status).toBe('partial')
    expect(result.statusReason).toBe('vision-page-limit')
    expect(result.transcribedVisionPages).toBe(50)
    expect(result.parsedPages).toBe(50)
    expect(result.totalPages).toBe(51)
  })
})

describe('serial queue', () => {
  test('three concurrent transcriptions never overlap (high-water mark === 1)', async () => {
    let active = 0
    let highWater = 0
    const fetchImpl: typeof fetch = async () => {
      active += 1
      highWater = Math.max(highWater, active)
      await new Promise((resolve) => setTimeout(resolve, 5))
      active -= 1
      return chatResponse('排队转写')
    }
    const { native } = fakeNative()
    const transcriber = createTranscriber({ native, fetchImpl })

    const results = await Promise.all([
      transcriber.transcribe(makeInput(imageWork('.png', 'image/png'))),
      transcriber.transcribe(makeInput(imageWork('.png', 'image/png'))),
      transcriber.transcribe(makeInput(imageWork('.png', 'image/png'))),
    ])

    expect(highWater).toBe(1)
    expect(results.every((result) => result.status === 'indexed')).toBe(true)
    expect(results.every((result) => result.transcribedVisionPages === 1)).toBe(true)
  })
})

describe('graceful degradation mapping (I-4)', () => {
  test('a missing knowledgeNative degrades images to skipped vision-native-unavailable with the baseline fingerprint', async () => {
    const transcriber = createTranscriber({
      fetchImpl: recordingFetch([], () => chatResponse('never')),
    })
    const result = await transcriber.transcribe(makeInput(imageWork('.png', 'image/png')))

    expect(result.status).toBe('skipped')
    expect(result.statusReason).toBe('vision-native-unavailable')
    expect(result.transcribedVisionPages).toBe(0)
    expect(result.extractConfigHash).toBe(BASELINE_HASH)
    expect(result.extractConfigHash).not.toBe(VISION_HASH)
    expect(result.warning).toBeDefined()
    expect(result.sections).toEqual([])
    expect(result.chunks).toEqual([])
  })

  test('a native capability without scaleImageForVision or renderPdfPages degrades the same way', async () => {
    const revealOnly: KnowledgeNativeCapability = { revealInFolder: async () => undefined }
    const transcriber = createTranscriber({
      native: revealOnly,
      fetchImpl: recordingFetch([], () => chatResponse('never')),
    })
    const imageResult = await transcriber.transcribe(makeInput(imageWork('.png', 'image/png')))
    expect(imageResult.status).toBe('skipped')
    expect(imageResult.statusReason).toBe('vision-native-unavailable')

    const pdfResult = await transcriber.transcribe(
      makeInput(pdfWork({ totalPages: 3, textSections: [textPage(1, '正文')], visionPages: scanPages(2, 2) })),
    )
    expect(pdfResult.status).toBe('partial')
    expect(pdfResult.statusReason).toBe('vision-native-unavailable')
    expect(pdfResult.extractMode).toBe('mixed')
    expect(pdfResult.sections).toEqual([textPage(1, '正文')])
    expect(pdfResult.extractConfigHash).toBe(BASELINE_HASH)
    expect(pdfResult.transcribedVisionPages).toBe(0)
  })

  test('an RPC rejection with knowledge-native-unavailable maps images and PDFs to vision-native-unavailable without HTTP', async () => {
    const fetchCalls: FetchCall[] = []
    let scaleCalls = 0
    let renderCalls = 0
    const rpcUnavailable: KnowledgeNativeCapability = {
      revealInFolder: async () => undefined,
      scaleImageForVision: async () => {
        scaleCalls += 1
        throw new Error('knowledge-native-unavailable')
      },
      renderPdfPages: async () => {
        renderCalls += 1
        throw new Error('knowledge-native-unavailable')
      },
    }
    const transcriber = createTranscriber({
      native: rpcUnavailable,
      fetchImpl: recordingFetch(fetchCalls, () => chatResponse('never')),
    })

    const imageResult = await transcriber.transcribe(makeInput(imageWork('.png', 'image/png')))
    expect(imageResult.status).toBe('skipped')
    expect(imageResult.statusReason).toBe('vision-native-unavailable')
    expect(imageResult.extractConfigHash).toBe(BASELINE_HASH)
    expect(imageResult.transcribedVisionPages).toBe(0)

    scaleCalls = 0
    const embeddedScanResult = await transcriber.transcribe(
      makeInput(pdfWork({ totalPages: 3, visionPages: embeddedPages([1, 2, 3]) })),
    )
    expect(embeddedScanResult.status).toBe('skipped')
    expect(embeddedScanResult.statusReason).toBe('vision-native-unavailable')
    expect(embeddedScanResult.extractConfigHash).toBe(BASELINE_HASH)
    expect(scaleCalls).toBe(1)

    const embeddedMixedResult = await transcriber.transcribe(
      makeInput(pdfWork({ totalPages: 2, textSections: [textPage(1, '正文')], visionPages: embeddedPages([2]) })),
    )
    expect(embeddedMixedResult.status).toBe('partial')
    expect(embeddedMixedResult.statusReason).toBe('vision-native-unavailable')
    expect(embeddedMixedResult.extractMode).toBe('mixed')
    expect(embeddedMixedResult.sections).toEqual([textPage(1, '正文')])
    expect(embeddedMixedResult.extractConfigHash).toBe(BASELINE_HASH)

    renderCalls = 0
    const scanRenderResult = await transcriber.transcribe(
      makeInput(pdfWork({ totalPages: 4, visionPages: scanPages(4) })),
    )
    expect(scanRenderResult.status).toBe('skipped')
    expect(scanRenderResult.statusReason).toBe('vision-native-unavailable')
    expect(scanRenderResult.extractConfigHash).toBe(BASELINE_HASH)
    expect(renderCalls).toBe(1)

    const mixedRenderResult = await transcriber.transcribe(
      makeInput(pdfWork({ totalPages: 2, textSections: [textPage(1, '正文')], visionPages: scanPages(1, 2) })),
    )
    expect(mixedRenderResult.status).toBe('partial')
    expect(mixedRenderResult.statusReason).toBe('vision-native-unavailable')
    expect(mixedRenderResult.extractMode).toBe('mixed')
    expect(mixedRenderResult.sections).toEqual([textPage(1, '正文')])
    expect(mixedRenderResult.extractConfigHash).toBe(BASELINE_HASH)

    expect(fetchCalls).toHaveLength(0)
  })

  test('allowNetwork false with a public endpoint maps to vision-network-blocked without any transport call', async () => {
    const imageFetch: FetchCall[] = []
    const imageTranscriber = createTranscriber({
      native: fakeNative().native,
      fetchImpl: recordingFetch(imageFetch, () => chatResponse('never')),
    })
    const imageResult = await imageTranscriber.transcribe(
      makeInput(imageWork('.png', 'image/png'), {
        allowNetwork: false,
        visionConfig: visionConfig({ baseUrl: PUBLIC_BASE }),
      }),
    )
    expect(imageResult.status).toBe('skipped')
    expect(imageResult.statusReason).toBe('vision-network-blocked')
    expect(imageResult.extractConfigHash).toBe(BASELINE_HASH)
    expect(imageFetch).toHaveLength(0)

    const pdfTranscriber = createTranscriber({
      native: fakeNative().native,
      fetchImpl: recordingFetch([], () => chatResponse('never')),
    })
    const pdfResult = await pdfTranscriber.transcribe(
      makeInput(
        pdfWork({ totalPages: 2, textSections: [textPage(1, '正文')], visionPages: scanPages(1, 2) }),
        { allowNetwork: false, visionConfig: visionConfig({ baseUrl: PUBLIC_BASE }) },
      ),
    )
    expect(pdfResult.status).toBe('partial')
    expect(pdfResult.statusReason).toBe('vision-network-blocked')
    expect(pdfResult.extractMode).toBe('mixed')
    expect(pdfResult.sections).toEqual([textPage(1, '正文')])
    expect(pdfResult.extractConfigHash).toBe(BASELINE_HASH)
  })

  test('a redirect response maps to vision-network-blocked', async () => {
    const fetchCalls: FetchCall[] = []
    const transcriber = createTranscriber({
      native: fakeNative().native,
      fetchImpl: recordingFetch(fetchCalls, () =>
        new Response('moved', { status: 302, headers: { location: 'https://api.openai.com/v1' } }),
      ),
    })
    const result = await transcriber.transcribe(makeInput(imageWork('.png', 'image/png')))
    expect(fetchCalls).toHaveLength(1)
    expect(result.status).toBe('skipped')
    expect(result.statusReason).toBe('vision-network-blocked')
    expect(result.extractConfigHash).toBe(BASELINE_HASH)
  })

  test('HTTP 500, timeout, invalid JSON, empty choices and network errors map images to skipped and mixed PDFs to partial vision-failed with masked warnings', async () => {
    const secret = 'sk-secret-abc123'
    const scenarios: Array<{
      readonly name: string
      readonly fetchImpl: typeof fetch
      readonly requestTimeoutMs?: number
      readonly warningIncludes?: string
    }> = [
      {
        name: 'http-500',
        fetchImpl: async () => new Response(`${secret} raw body leak`, { status: 500 }),
      },
      {
        name: 'timeout',
        requestTimeoutMs: 25,
        fetchImpl: hangUntilAborted,
        warningIncludes: '超时',
      },
      {
        name: 'invalid-json',
        fetchImpl: async () => new Response('not json', { status: 200 }),
      },
      {
        name: 'empty-choices',
        fetchImpl: async () => new Response('{"choices":[]}', { status: 200 }),
      },
      {
        name: 'network-error',
        fetchImpl: async () => {
          throw new TypeError(`connect ECONNREFUSED ::1:1 Authorization: Bearer ${secret}`)
        },
      },
    ]

    for (const scenario of scenarios) {
      const imageTranscriber = createTranscriber({
        native: fakeNative().native,
        fetchImpl: scenario.fetchImpl,
        ...(scenario.requestTimeoutMs === undefined ? {} : { requestTimeoutMs: scenario.requestTimeoutMs }),
      })
      const imageResult = await imageTranscriber.transcribe(makeInput(imageWork('.png', 'image/png')))
      expect(imageResult.status, scenario.name).toBe('skipped')
      expect(imageResult.statusReason, scenario.name).toBe('vision-failed')
      expect(imageResult.transcribedVisionPages, scenario.name).toBe(0)
      expect(imageResult.extractConfigHash, scenario.name).toBe(BASELINE_HASH)
      expect(imageResult.warning, scenario.name).toBeDefined()
      expect(imageResult.warning ?? '', scenario.name).not.toContain(secret)
      expect(imageResult.warning ?? '', scenario.name).not.toContain('raw body leak')
      if (scenario.warningIncludes !== undefined) {
        expect(imageResult.warning ?? '', scenario.name).toContain(scenario.warningIncludes)
      }

      const pdfTranscriber = createTranscriber({
        native: fakeNative().native,
        fetchImpl: scenario.fetchImpl,
        ...(scenario.requestTimeoutMs === undefined ? {} : { requestTimeoutMs: scenario.requestTimeoutMs }),
      })
      const pdfResult = await pdfTranscriber.transcribe(
        makeInput(pdfWork({ totalPages: 2, textSections: [textPage(1, '正文保留')], visionPages: scanPages(1, 2) })),
      )
      expect(pdfResult.status, scenario.name).toBe('partial')
      expect(pdfResult.statusReason, scenario.name).toBe('vision-failed')
      expect(pdfResult.extractMode, scenario.name).toBe('mixed')
      expect(pdfResult.sections, scenario.name).toEqual([textPage(1, '正文保留')])
      expect(pdfResult.extractConfigHash, scenario.name).toBe(BASELINE_HASH)
      expect(pdfResult.warning, scenario.name).toBeDefined()
      expect(pdfResult.warning ?? '', scenario.name).not.toContain(secret)
      expect(pdfResult.warning ?? '', scenario.name).not.toContain('raw body leak')
    }
  })

  test('a mixed PDF keeps its text pages as partial vision-failed', async () => {
    const transcriber = createTranscriber({
      native: fakeNative().native,
      fetchImpl: recordingFetch([], () => new Response('boom', { status: 500 })),
    })
    const result = await transcriber.transcribe(
      makeInput(pdfWork({ totalPages: 2, textSections: [textPage(1, '正文保留')], visionPages: scanPages(1, 2) })),
    )
    expect(result.status).toBe('partial')
    expect(result.statusReason).toBe('vision-failed')
    expect(result.extractMode).toBe('mixed')
    expect(result.sections).toEqual([textPage(1, '正文保留')])
    expect(result.chunks.length).toBeGreaterThan(0)
    expect(result.totalPages).toBe(2)
    expect(result.parsedPages).toBe(1)
    expect(result.extractConfigHash).toBe(BASELINE_HASH)
    expect(result.warning).toBeDefined()
  })
})

describe('cancellation', () => {
  test('rejects canceled queued B while A is held and keeps successor C behind A', async () => {
    const entered = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    const calls: FetchCall[] = []
    const transcriber = createTranscriber({
      native: fakeNative().native,
      fetchImpl: recordingFetch(calls, async (_call, index) => {
        if (index === 0) { entered.resolve(); await release.promise }
        return chatResponse('text')
      }),
    })
    const a = transcriber.transcribe(makeInput(imageWork('.png', 'image/png'), { kbId: 'A' }))
    await entered.promise
    const controller = new AbortController()
    const b = transcriber.transcribe(makeInput(imageWork('.png', 'image/png'), { kbId: 'B', signal: controller.signal }))
      .then(() => 'unexpected success', (error: unknown) => (error as Error).name)
    const c = transcriber.transcribe(makeInput(imageWork('.png', 'image/png'), { kbId: 'C' }))
    controller.abort()
    try {
      const outcome = await Promise.race([b, new Promise<string>(resolve => setTimeout(() => resolve('still queued'), 50))])
      expect(outcome).toBe('AbortError')
      expect(calls).toHaveLength(1)
    } finally {
      release.resolve()
      await Promise.all([a, b, c])
      await transcriber.dispose()
    }
    expect(calls).toHaveLength(2)
  })

  test.each(['render', 'http'] as const)('dispose cancels in-flight %s and already-queued work at the actual boundary', async (boundary) => {
    const entered = Promise.withResolvers<AbortSignal>()
    const hang = (signal?: AbortSignal): Promise<never> => new Promise((_resolve, reject) => {
      if (signal === undefined) { reject(new Error('missing signal')); return }
      entered.resolve(signal)
      if (signal.aborted) reject(signal.reason)
      else signal.addEventListener('abort', () => reject(signal.reason), { once: true })
    })
    const calls: FetchCall[] = []
    const native = fakeNative(boundary === 'render' ? { render: async (_input, signal) => hang(signal) } : {}).native
    const transcriber = createTranscriber({
      native,
      fetchImpl: recordingFetch(calls, call => boundary === 'http' ? hang(call.init?.signal ?? undefined) : chatResponse('never')),
    })
    const active = transcriber.transcribe(makeInput(pdfWork({ visionPages: scanPages(1) }))).catch((error: unknown) => error)
    const signal = await entered.promise
    const queued = transcriber.transcribe(makeInput(pdfWork({ visionPages: scanPages(1) }))).catch((error: unknown) => error)
    await transcriber.dispose()
    expect(signal.aborted).toBe(true)
    expect(await active).toMatchObject({ name: 'AbortError' })
    expect(await queued).toMatchObject({ name: 'AbortError' })
    expect(calls).toHaveLength(boundary === 'http' ? 1 : 0)
  })

  test('an aborted input signal rejects in-flight work without a failure result', async () => {
    const transcriber = createTranscriber({
      native: fakeNative().native,
      fetchImpl: hangUntilAborted,
    })
    const controller = new AbortController()
    const pending = transcriber.transcribe(
      makeInput(imageWork('.png', 'image/png'), { signal: controller.signal }),
    )
    await new Promise((resolve) => setTimeout(resolve, 5))
    controller.abort()
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
  })

  test('dispose aborts in-flight waits, returns immediately, and rejects queued work', async () => {
    const hangingScale = (
      _input: KnowledgeVisionScaleInput,
      signal?: AbortSignal,
    ): Promise<KnowledgeVisionImageOutput> =>
      new Promise<KnowledgeVisionImageOutput>((_resolve, reject) => {
        if (signal?.aborted === true) {
          reject(new Error('aborted'))
          return
        }
        signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
      })
    const { native } = fakeNative({ scale: hangingScale })
    const transcriber = createTranscriber({
      native,
      fetchImpl: recordingFetch([], () => chatResponse('never')),
    })

    const pending = transcriber.transcribe(makeInput(imageWork('.png', 'image/png')))
    await new Promise((resolve) => setTimeout(resolve, 5))
    const startedAt = Date.now()
    await transcriber.dispose()
    expect(Date.now() - startedAt).toBeLessThan(100)
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    await expect(
      transcriber.transcribe(makeInput(imageWork('.png', 'image/png'))),
    ).rejects.toMatchObject({ name: 'AbortError' })
  })
})

describe('per-document fail-fast (N-10)', () => {
  async function runFirstPageFailure(
    fetchImpl: typeof fetch,
    overrides: Partial<VisionTranscribeInput> = {},
    factoryOptions: { requestTimeoutMs?: number } = {},
  ) {
    const { native, calls } = fakeNative()
    const fetchCalls: FetchCall[] = []
    const transcriber = createTranscriber({
      native,
      ...(factoryOptions.requestTimeoutMs === undefined
        ? {}
        : { requestTimeoutMs: factoryOptions.requestTimeoutMs }),
      fetchImpl: recordingFetch(fetchCalls, (call) => fetchImpl(call.url, call.init)),
    })
    const result = await transcriber.transcribe(
      makeInput(pdfWork({ visionPages: scanPages(5) }), overrides),
    )
    return { result, calls, fetchCalls }
  }

  test('a network error (ECONNREFUSED) stops the document after the first page', async () => {
    const { result, calls, fetchCalls } = await runFirstPageFailure(async () => {
      throw new TypeError('connect ECONNREFUSED 127.0.0.1:1')
    })
    expect(fetchCalls).toHaveLength(1)
    expect(calls.render).toHaveLength(1)
    expect(calls.render[0]!.input.pages).toEqual([1, 2, 3])
    expect(result.status).toBe('skipped')
    expect(result.statusReason).toBe('vision-failed')
    expect(result.transcribedVisionPages).toBe(0)
    expect(result.parsedPages).toBe(0)
  })

  test('fatal HTTP statuses stop the document after the first page', async () => {
    for (const status of [401, 403, 404, 500]) {
      const { result, fetchCalls } = await runFirstPageFailure(async () => new Response('fatal', { status }))
      expect(fetchCalls, String(status)).toHaveLength(1)
      expect(result.status, String(status)).toBe('skipped')
      expect(result.statusReason, String(status)).toBe('vision-failed')
    }
  })

  test('a redirect stops the document after the first page', async () => {
    const { result, fetchCalls } = await runFirstPageFailure(async () =>
      new Response('moved', { status: 302, headers: { location: 'https://example.com' } }),
    )
    expect(fetchCalls).toHaveLength(1)
    expect(result.status).toBe('skipped')
    expect(result.statusReason).toBe('vision-network-blocked')
  })

  test('a request timeout stops the document after the first page', async () => {
    const { result, fetchCalls } = await runFirstPageFailure(hangUntilAborted, {}, { requestTimeoutMs: 25 })
    expect(fetchCalls).toHaveLength(1)
    expect(result.status).toBe('skipped')
    expect(result.statusReason).toBe('vision-failed')
    expect(result.warning ?? '').toContain('超时')
  })

  test('a blocked public endpoint only attempts one page and never reaches the transport', async () => {
    const { native, calls } = fakeNative()
    const fetchCalls: FetchCall[] = []
    const transcriber = createTranscriber({
      native,
      fetchImpl: recordingFetch(fetchCalls, () => chatResponse('never')),
    })
    const result = await transcriber.transcribe(
      makeInput(pdfWork({ visionPages: scanPages(5) }), {
        allowNetwork: false,
        visionConfig: visionConfig({ baseUrl: PUBLIC_BASE }),
      }),
    )
    expect(fetchCalls).toHaveLength(0)
    expect(calls.render).toHaveLength(1)
    expect(calls.render[0]!.input.pages).toEqual([1, 2, 3])
    expect(result.status).toBe('skipped')
    expect(result.statusReason).toBe('vision-network-blocked')
    expect(result.transcribedVisionPages).toBe(0)
  })

  test('a blocked public endpoint with embedded pages attempts exactly one page before stopping', async () => {
    const { native, calls } = fakeNative()
    const fetchCalls: FetchCall[] = []
    const transcriber = createTranscriber({
      native,
      fetchImpl: recordingFetch(fetchCalls, () => chatResponse('never')),
    })
    const result = await transcriber.transcribe(
      makeInput(pdfWork({ visionPages: embeddedPages([1, 2, 3, 4, 5]) }), {
        allowNetwork: false,
        visionConfig: visionConfig({ baseUrl: PUBLIC_BASE }),
      }),
    )
    expect(calls.scale).toHaveLength(1)
    expect(calls.render).toHaveLength(0)
    expect(fetchCalls).toHaveLength(0)
    expect(result.status).toBe('skipped')
    expect(result.statusReason).toBe('vision-network-blocked')
    expect(result.transcribedVisionPages).toBe(0)
  })

  test('a scan PDF with no knowledgeNative fails before any model request', async () => {
    const fetchCalls: FetchCall[] = []
    const transcriber = createTranscriber({
      fetchImpl: recordingFetch(fetchCalls, () => chatResponse('never')),
    })
    const result = await transcriber.transcribe(makeInput(pdfWork({ visionPages: scanPages(5) })))
    expect(fetchCalls).toHaveLength(0)
    expect(result.status).toBe('skipped')
    expect(result.statusReason).toBe('vision-native-unavailable')
    expect(result.transcribedVisionPages).toBe(0)
  })

  test('a missing renderPdfPages after an embedded first page keeps that page and stops', async () => {
    const scaleOnly: KnowledgeNativeCapability = {
      revealInFolder: async () => undefined,
      scaleImageForVision: async () => ({ imageBase64: 'scaled', mimeType: 'image/jpeg', width: 1, height: 1 }),
    }
    const fetchCalls: FetchCall[] = []
    const transcriber = createTranscriber({
      native: scaleOnly,
      fetchImpl: recordingFetch(fetchCalls, () => chatResponse('第一页嵌入式图片文字')),
    })
    const visionPages: PdfVisionCandidate[] = [
      { page: 1, embeddedImage: { bytes: new Uint8Array([9]), mimeType: 'image/png' } },
      ...scanPages(4, 2),
    ]
    const result = await transcriber.transcribe(makeInput(pdfWork({ visionPages })))
    expect(fetchCalls).toHaveLength(1)
    expect(result.status).toBe('partial')
    expect(result.statusReason).toBe('vision-native-unavailable')
    expect(result.transcribedVisionPages).toBe(1)
    expect(result.parsedPages).toBe(1)
    expect(result.totalPages).toBe(5)
    expect(result.sections.map((section) => section.locator)).toEqual([
      { kind: 'page', page: 1, mode: 'vision' },
    ])
    expect(result.extractConfigHash).toBe(VISION_HASH)
  })

  test('success then failure stops the remaining pages and returns partial with the successful page', async () => {
    const { native, calls } = fakeNative()
    const fetchCalls: FetchCall[] = []
    const transcriber = createTranscriber({
      native,
      fetchImpl: recordingFetch(fetchCalls, (_call, index) =>
        index === 0 ? chatResponse('第一页转写') : new Response('boom', { status: 500 }),
      ),
    })
    const result = await transcriber.transcribe(makeInput(pdfWork({ visionPages: scanPages(5) })))
    expect(fetchCalls).toHaveLength(2)
    expect(calls.render).toHaveLength(1)
    expect(result.status).toBe('partial')
    expect(result.statusReason).toBe('vision-failed')
    expect(result.transcribedVisionPages).toBe(1)
    expect(result.parsedPages).toBe(1)
    expect(result.totalPages).toBe(5)
    expect(result.sections).toHaveLength(1)
    expect(result.sections[0]!.locator).toEqual({ kind: 'page', page: 1, mode: 'vision' })
    expect(result.sections[0]!.text).toBe('第一页转写')
  })
})

describe('S5-I-1 text truncation promotion', () => {
  test('a fully transcribed pure scan PDF reports partial text-truncated, never indexed', async () => {
    const { native } = fakeNative()
    const transcriber = createTranscriber({
      native,
      fetchImpl: recordingFetch([], () => chatResponse(LONG_TEXT)),
    })
    const result = await transcriber.transcribe(
      makeInput(pdfWork({ visionPages: scanPages(2) }), { maxDocTextBytes: 50 }),
    )
    expect(result.status).toBe('partial')
    expect(result.statusReason).toBe('text-truncated')
    expect(result.status).not.toBe('indexed')
    expect(result.extractMode).toBe('vision')
    expect(result.truncated).toBe(true)
    expect(result.transcribedVisionPages).toBe(2)
  })

  test('a mixed PDF reports the same text-truncated promotion', async () => {
    const { native } = fakeNative()
    const transcriber = createTranscriber({
      native,
      fetchImpl: recordingFetch([], () => chatResponse(LONG_TEXT)),
    })
    const result = await transcriber.transcribe(
      makeInput(
        pdfWork({
          totalPages: 2,
          textSections: [textPage(1, '第一页正文')],
          visionPages: scanPages(1, 2),
        }),
        { maxDocTextBytes: 50 },
      ),
    )
    expect(result.status).toBe('partial')
    expect(result.statusReason).toBe('text-truncated')
    expect(result.extractMode).toBe('mixed')
    expect(result.truncated).toBe(true)
  })

  test('a standalone image reports the same text-truncated promotion', async () => {
    const { native } = fakeNative()
    const transcriber = createTranscriber({
      native,
      fetchImpl: recordingFetch([], () => chatResponse(LONG_TEXT)),
    })
    const result = await transcriber.transcribe(
      makeInput(imageWork('.png', 'image/png'), { maxDocTextBytes: 50 }),
    )
    expect(result.status).toBe('partial')
    expect(result.statusReason).toBe('text-truncated')
    expect(result.extractMode).toBe('vision')
    expect(result.truncated).toBe(true)
  })

  test('a vision failure keeps its failure reason when chunks also truncate', async () => {
    const { native } = fakeNative()
    const transcriber = createTranscriber({
      native,
      fetchImpl: recordingFetch([], (_call, index) =>
        index === 0 ? chatResponse(LONG_TEXT) : new Response('boom', { status: 500 }),
      ),
    })
    const result = await transcriber.transcribe(
      makeInput(pdfWork({ visionPages: scanPages(5) }), { maxDocTextBytes: 50 }),
    )
    expect(result.status).toBe('partial')
    expect(result.statusReason).toBe('vision-failed')
    expect(result.truncated).toBe(true)
    expect(result.transcribedVisionPages).toBe(1)
  })

  test('vision-page-limit plus chunk truncation is rewritten to text-truncated', async () => {
    const { native } = fakeNative()
    const transcriber = createTranscriber({
      native,
      fetchImpl: recordingFetch([], () => chatResponse(LONG_TEXT)),
    })
    const result = await transcriber.transcribe(
      makeInput(pdfWork({ visionPages: scanPages(5) }), { maxVisionPdfPages: 2, maxDocTextBytes: 50 }),
    )
    expect(result.status).toBe('partial')
    expect(result.statusReason).toBe('text-truncated')
    expect(result.transcribedVisionPages).toBe(2)
    expect(result.parsedPages).toBe(2)
    expect(result.totalPages).toBe(5)
  })

  test('page-limit without chunk truncation stays vision-page-limit', async () => {
    const { native } = fakeNative()
    const transcriber = createTranscriber({
      native,
      fetchImpl: recordingFetch([], () => chatResponse('短转写')),
    })
    const result = await transcriber.transcribe(
      makeInput(pdfWork({ visionPages: scanPages(5) }), { maxVisionPdfPages: 2 }),
    )
    expect(result.status).toBe('partial')
    expect(result.statusReason).toBe('vision-page-limit')
    expect(result.truncated).toBe(false)
  })

  test('explicitly rejects truncated HTTP 200 JSON responses even when the prefix parses (C-M1)', async () => {
    const { native } = fakeNative()
    const validPrefixWithTrailingSpace = `${JSON.stringify({ choices: [{ message: { content: '有效前缀正文' } }] })}${' '.repeat(520 * 1024)}`
    const transcriber = createTranscriber({
      native,
      fetchImpl: recordingFetch([], () => new Response(validPrefixWithTrailingSpace, { status: 200 })),
    })
    const result = await transcriber.transcribe(makeInput(imageWork('.png', 'image/png')))
    expect(result.status).toBe('skipped')
    expect(result.statusReason).toBe('vision-failed')
    expect(result.warning).toContain('超过大小上限')
  })
})
