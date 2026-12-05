/**
 * 知识库视觉离屏渲染的页内运行时(零出网 about:blank 页专用 IIFE bundle)。
 *
 * 本模块只经 `webContents.executeJavaScript` 注入到主进程新建的沙箱离屏窗口:
 * 一旦评估即在页内暴露 `globalThis.__huaanworkKnowledgeOffscreen`,由主进程按
 * 有界分片推入 PDF 字节与本地离线资产,再驱动 pdfjs 渲染页面或缩放图片。
 *
 * 零出网契约(与 knowledge-offscreen.ts 的守卫共同成立):
 * - pdfjs 以 fake worker 在主线程运行(`pdf.worker.mjs` 的副作用把
 *   `WorkerMessageHandler` 挂到 `globalThis.pdfjsWorker`),绝不 `new Worker`、
 *   绝不动态 `import(workerSrc)`、绝不 fetch 任何 CMaps/StandardFonts/wasm;
 * - 三类离线资产统一经 pdfjs v6 的单一 `BinaryDataFactory` 从页内内存字典读取
 *   (`useWorkerFetch: false` 才会启用该工厂)。**严禁** `useWasm: false`:
 *   关闭后 `WasmImage.#getJsInstance` 会动态 `import(*_nowasm_fallback.js)`,
 *   在零出网守卫下必败;
 * - 图片回退缩放只用 `createImageBitmap(new Blob([...]))` + `<canvas>`,绝不
 *   把字节塞进 `<img>` 的 data URL(那类 data: 请求同样会被无 filter 全取消守卫拦截)。
 *
 * 构建形态:tsdown 第四段以 `format: 'iife'` + `platform: 'browser'` 产出
 * `lib/knowledge-offscreen-renderer.js`;pdfjs-dist 经 `alwaysBundle` 正则整体内联,
 * 产物为零 import/export 的单文件脚本。
 */

import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs'
import {
  computePdfRenderScale,
  KNOWLEDGE_OFFSCREEN_MAX_DECODED_BYTES,
  KNOWLEDGE_OFFSCREEN_MAX_PAGES_PER_BATCH,
  KNOWLEDGE_OFFSCREEN_MIN_EDGE_PX,
  KNOWLEDGE_VISION_MAX_EDGE_PX,
  readKnowledgePdfOperatorList,
} from './knowledge-offscreen.ts'
// @ts-expect-error -- pdf.worker.mjs 不随包提供类型声明;副作用导入安装 globalThis.pdfjsWorker。
import { WorkerMessageHandler } from 'pdfjs-dist/legacy/build/pdf.worker.mjs'

/** 页内桥的全局名;electron-runtime.ts 的注入脚本必须与此一致。 */
const BRIDGE_GLOBAL_NAME = '__huaanworkKnowledgeOffscreen'
const JPEG_QUALITY = 0.85
const JPEG_DATA_URL_PREFIX = /^data:image\/jpeg;base64,/u
const PNG_DATA_URL_PREFIX = /^data:image\/png;base64,/u
/** 内存资产字典的虚拟根(只做键名前缀,绝不发起真实请求)。 */
const C_MAP_URL = 'mem://cmaps/'
const STANDARD_FONT_DATA_URL = 'mem://standard_fonts/'
const WASM_URL = 'mem://wasm/'

/** pdfjs v6 的 BinaryDataFactory 三类资产 kind。 */
type KnowledgeOffscreenAssetKind = 'cMapUrl' | 'standardFontDataUrl' | 'wasmUrl'

interface KnowledgeOffscreenAsset {
  readonly kind: KnowledgeOffscreenAssetKind
  readonly filename: string
  readonly base64: string
}

interface KnowledgeOffscreenRenderedPage {
  readonly page: number
  readonly imageBase64: string
  readonly mimeType: 'image/jpeg'
  readonly width: number
  readonly height: number
}

interface KnowledgeOffscreenScaledImage {
  readonly imageBase64: string
  readonly mimeType: 'image/jpeg' | 'image/png'
  readonly width: number
  readonly height: number
}

interface KnowledgeOffscreenBridge {
  pushPdfChunk(chunkBase64: string): void
  loadAssets(assets: readonly KnowledgeOffscreenAsset[]): void
  renderPdfPages(pages: readonly number[], maxEdgePx: number): Promise<KnowledgeOffscreenRenderedPage[]>
  scaleImage(imageBase64: string, mimeType: string, maxEdgePx: number): Promise<KnowledgeOffscreenScaledImage>
  dispose(): void
}

/** pdfjs v6 已移除 `isEvalSupported`;保留计划契约的显式值(未知选项被忽略)。 */
type PdfDocumentInitParameters = NonNullable<Parameters<typeof pdfjs.getDocument>[0]> & {
  readonly isEvalSupported?: boolean
}

/** 页内 PDF 缓冲与三类资产的内存字典;每个离屏窗口各有一份,不跨窗口复用。 */
let pdfChunks: Uint8Array[] = []
const assetStores: Record<KnowledgeOffscreenAssetKind, Map<string, Uint8Array>> = {
  cMapUrl: new Map(),
  standardFontDataUrl: new Map(),
  wasmUrl: new Map(),
}

function decodeBase64(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  return bytes
}

/**
 * 只读页内内存字典的 pdfjs v6 BinaryDataFactory 实现。
 *
 * pdfjs 以 `new BinaryDataFactory({ cMapUrl, standardFontDataUrl, wasmUrl })`
 * 构造,并在 `useWorkerFetch: false` 时把 worker 的 `FetchBinaryData` 请求转发到
 * 本工厂的 `fetch({ kind, filename })`。
 */
class InMemoryBinaryDataFactory {
  readonly cMapUrl: string
  readonly standardFontDataUrl: string
  readonly wasmUrl: string

  constructor(options: {
    readonly cMapUrl?: string | null
    readonly standardFontDataUrl?: string | null
    readonly wasmUrl?: string | null
  }) {
    this.cMapUrl = options.cMapUrl ?? C_MAP_URL
    this.standardFontDataUrl = options.standardFontDataUrl ?? STANDARD_FONT_DATA_URL
    this.wasmUrl = options.wasmUrl ?? WASM_URL
  }

  async fetch(request: { readonly kind: KnowledgeOffscreenAssetKind; readonly filename: string }): Promise<Uint8Array> {
    const bytes = assetStores[request.kind].get(request.filename)
    if (bytes === undefined) {
      throw new Error(`knowledge offscreen asset missing: ${request.kind}/${request.filename}`)
    }
    return bytes
  }
}

function pushPdfChunk(chunkBase64: string): void {
  pdfChunks.push(decodeBase64(chunkBase64))
}

function loadAssets(assets: readonly KnowledgeOffscreenAsset[]): void {
  for (const asset of assets) {
    assetStores[asset.kind].set(asset.filename, decodeBase64(asset.base64))
  }
}

function dispose(): void {
  pdfChunks = []
  for (const store of Object.values(assetStores)) store.clear()
}

function concatenatePdfChunks(): Uint8Array {
  let totalBytes = 0
  for (const chunk of pdfChunks) totalBytes += chunk.byteLength
  if (totalBytes === 0) throw new Error('knowledge offscreen pdf buffer is empty')
  const pdfBytes = new Uint8Array(totalBytes)
  let offset = 0
  for (const chunk of pdfChunks) {
    pdfBytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  // 拼装完成即丢弃页内分块引用,峰值只保留一份完整字节缓冲。
  pdfChunks = []
  return pdfBytes
}

function assertValidMaxEdgePx(method: string, maxEdgePx: number): void {
  if (
    typeof maxEdgePx !== 'number'
    || !Number.isInteger(maxEdgePx)
    || maxEdgePx < KNOWLEDGE_OFFSCREEN_MIN_EDGE_PX
    || maxEdgePx > KNOWLEDGE_VISION_MAX_EDGE_PX
  ) {
    throw new Error(
      `${method} maxEdgePx must be an integer within [${KNOWLEDGE_OFFSCREEN_MIN_EDGE_PX}, ${KNOWLEDGE_VISION_MAX_EDGE_PX}]`,
    )
  }
}

function assertValidRenderPages(pages: readonly number[]): void {
  if (!Array.isArray(pages) || pages.length === 0 || pages.length > KNOWLEDGE_OFFSCREEN_MAX_PAGES_PER_BATCH) {
    throw new Error(`knowledge offscreen render requires 1 to ${KNOWLEDGE_OFFSCREEN_MAX_PAGES_PER_BATCH} pages per batch`)
  }
  let previous = 0
  for (const page of pages) {
    if (typeof page !== 'number' || !Number.isInteger(page) || page < 1 || page <= previous) {
      throw new Error('knowledge offscreen render requires ascending positive integer pages without duplicates')
    }
    previous = page
  }
}

async function renderPdfPages(
  pages: readonly number[],
  maxEdgePx: number,
): Promise<KnowledgeOffscreenRenderedPage[]> {
  assertValidRenderPages(pages)
  assertValidMaxEdgePx('renderPdfPages', maxEdgePx)
  const pdfBytes = concatenatePdfChunks()
  const loadingTask = pdfjs.getDocument({
    data: pdfBytes,
    BinaryDataFactory: InMemoryBinaryDataFactory,
    useWorkerFetch: false,
    useWasm: true,
    cMapUrl: C_MAP_URL,
    cMapPacked: true,
    standardFontDataUrl: STANDARD_FONT_DATA_URL,
    wasmUrl: WASM_URL,
    isEvalSupported: false,
    useSystemFonts: false,
    disableFontFace: true,
    isOffscreenCanvasSupported: false,
    isImageDecoderSupported: false,
    // Dict preflight caps regular images before allocation; JPX codestreams fall back to
    // reducePower plus per-batch offscreen process isolation (30 s timeout, window destroyed).
    maxImageSize: Math.floor(KNOWLEDGE_OFFSCREEN_MAX_DECODED_BYTES / 4),
    stopAtErrors: true,
  } as PdfDocumentInitParameters)
  try {
    const documentProxy = await loadingTask.promise
    const rendered: KnowledgeOffscreenRenderedPage[] = []
    for (const pageNumber of pages) {
      const page = await documentProxy.getPage(pageNumber)
      try {
        // Validate complete decoding before render: pdfjs can otherwise finish
        // a partial operator stream as a successful blank/partial canvas.
        await readKnowledgePdfOperatorList(page)
        const unscaled = page.getViewport({ scale: 1 })
        const scale = computePdfRenderScale(unscaled.width, unscaled.height, maxEdgePx)
        const viewport = page.getViewport({ scale })
        const width = Math.min(maxEdgePx, Math.max(1, Math.round(viewport.width)))
        const height = Math.min(maxEdgePx, Math.max(1, Math.round(viewport.height)))
        const canvas = document.createElement('canvas')
        canvas.width = width
        canvas.height = height
        const context = canvas.getContext('2d')
        if (context === null) throw new Error('knowledge offscreen canvas unavailable')
        context.fillStyle = '#ffffff'
        context.fillRect(0, 0, width, height)
        // pdfjs v6 的 RenderParameters.canvas 是必填属性:显式 null 才走
        // `_canvasContext` 分支(纯 2D context 渲染),漏写会触发严格 typecheck 失败。
        await page.render({ canvas: null, canvasContext: context, viewport }).promise
        const dataUrl = canvas.toDataURL('image/jpeg', JPEG_QUALITY)
        if (!JPEG_DATA_URL_PREFIX.test(dataUrl)) throw new Error('knowledge offscreen canvas encode failed')
        const imageBase64 = dataUrl.replace(JPEG_DATA_URL_PREFIX, '')
        canvas.width = 0
        canvas.height = 0
        rendered.push({ page: pageNumber, imageBase64, mimeType: 'image/jpeg', width, height })
      } finally {
        page.cleanup()
      }
    }
    return rendered
  } finally {
    pdfChunks = []
    // teardown 失败绝不掩盖原始渲染错;窗口随批销毁,页内状态无需保留。
    await loadingTask.destroy().catch(() => {})
  }
}

async function scaleImage(
  imageBase64: string,
  mimeType: string,
  maxEdgePx: number,
): Promise<KnowledgeOffscreenScaledImage> {
  assertValidMaxEdgePx('scaleImage', maxEdgePx)
  // createImageBitmap(Blob) 只消费页内字节,不产生任何 URL 请求;
  // 绝不把字节塞进 `<img>` 的 data URL(那会触发被全取消守卫拦截的 data: 请求)。
  const bitmap = await createImageBitmap(new Blob([decodeBase64(imageBase64)], { type: mimeType }))
  try {
    const longestEdge = Math.max(bitmap.width, bitmap.height)
    const scale = longestEdge > maxEdgePx ? maxEdgePx / longestEdge : 1
    const width = Math.max(1, Math.round(bitmap.width * scale))
    const height = Math.max(1, Math.round(bitmap.height * scale))
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext('2d')
    if (context === null) throw new Error('knowledge offscreen canvas unavailable')
    const isJpeg = mimeType === 'image/jpeg'
    if (isJpeg) {
      context.fillStyle = '#ffffff'
      context.fillRect(0, 0, width, height)
    }
    context.drawImage(bitmap, 0, 0, width, height)
    const outputMimeType: 'image/jpeg' | 'image/png' = isJpeg ? 'image/jpeg' : 'image/png'
    const dataUrl = isJpeg
      ? canvas.toDataURL('image/jpeg', JPEG_QUALITY)
      : canvas.toDataURL('image/png')
    const prefix = isJpeg ? JPEG_DATA_URL_PREFIX : PNG_DATA_URL_PREFIX
    if (!prefix.test(dataUrl)) throw new Error('knowledge offscreen canvas encode failed')
    const imageBase64Output = dataUrl.replace(prefix, '')
    canvas.width = 0
    canvas.height = 0
    return { imageBase64: imageBase64Output, mimeType: outputMimeType, width, height }
  } finally {
    bitmap.close()
  }
}

const bridge: KnowledgeOffscreenBridge = { pushPdfChunk, loadAssets, renderPdfPages, scaleImage, dispose }
;(globalThis as unknown as Record<string, unknown>)[BRIDGE_GLOBAL_NAME] = bridge
