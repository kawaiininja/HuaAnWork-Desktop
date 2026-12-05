/**
 * 带 CMaps 的文字层 PDF 提取器（规格 §6.2 / 计划 Task 5，I-2 打包态红线）。
 *
 * 打包态陷阱与对策：
 * - `GlobalWorkerOptions.workerSrc` 必须显式指向 `pdfjs-dist/legacy/build/
 *   pdf.worker.mjs` 的 `file://` URL，否则假 Worker 动态 import 失败；
 * - `cMapUrl` / `standardFontDataUrl` 用 `dirname(require.resolve(
 *   'pdfjs-dist/package.json'))` 定位，并以**本地路径 + 尾部 `/`** 形式
 *   传入：pdfjs v6 的 `NodeBinaryDataFactory` 直接 `fs.readFile(baseUrl +
 *   filename)`，`file://` 字符串会被当成字面路径；
 * - `isEvalSupported: false`、`useSystemFonts: false`，并关闭 Offscreen
 *   Canvas / ImageDecoder，避免 Node 端走到 `@napi-rs/canvas` 渲染依赖。
 *
 * 页级策略（M2-2）：视觉页是**合取**（规格 §6.3）——先数非空白字符，
 * `>= MIN_TEXT_PAGE_CHARS` 的页一律当文字页（不再取操作符）；只有少字页
 * 才取 `getOperatorList()`，命中图像或绘图操作符才是视觉页；少字且无
 * 图像/绘图的非空正文仍保留为文字页，只有真正空白才当空页。少字页的操作符流
 * 解析失败时按视觉页 fail-closed，绝不静默丢弃可能需要视觉转写的内容。
 *
 * 视觉页在 `visionEnabled === true` 时把页坐标放进 `visionWork.visionPages`，
 * 并优先从 `page.objs` / `page.commonObjs`（`g_*`）直取整页主嵌图转成 PNG；
 * 取数绝不无回调同步 `get()`（未解析对象直接 throw），失败/超时/超限一律
 * 回退为 `embeddedImage: undefined`，并随 `visionWork` 返回 PDF 原字节交由
 * 主进程离屏渲染。文本总量受 `maxDocTextBytes` 约束，截断置
 * `partial: 'text-truncated'`。
 *
 * 本文件会被 Worker / 测试以 `.ts` 源码直接加载（Node type-stripping），
 * 因此不得使用 `enum`、构造器参数属性或 `namespace`；纯类型导入必须写
 * `import type`，相对导入保留 `.ts` 后缀。
 */

import { createRequire, registerHooks } from 'node:module'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { deflateSync } from 'node:zlib'

import { readKnowledgePdfOperatorList } from '../../../knowledge-offscreen.ts'
import { MAX_DOC_TEXT_BYTES, MAX_VISION_WORK_EMBEDDED_BYTES, toIndependentUint8Array } from '../types.ts'
import type { ExtractedDocument, ExtractedSection, ExtractionVisionWork, PdfVisionCandidate, PdfVisionEmbeddedImage } from '../types.ts'
import { truncateToUtf8Bytes } from './text.ts'

const require = createRequire(import.meta.url)

let canvasHookInstalled = false

/**
 * 阻断 `pdfjs-dist` 在 Node 下无条件 `require('@napi-rs/canvas')`（D4 / I-1）：
 * 生产安装包已通过 `build.files` 排除 `@napi-rs/canvas*`，此处使用 Node 官方
 * `module.registerHooks` 确保开发态、Vitest 与可 `terminate()` 的 Extraction Worker
 * 同样绝不加载该原生插件；`pdf.mjs` 对加载失败有内置降级，文字提取不受影响。
 */
export function blockOptionalCanvasAddon(): void {
  if (canvasHookInstalled || typeof registerHooks !== 'function') return
  canvasHookInstalled = true
  registerHooks({
    resolve(specifier, context, nextResolve) {
      if (
        specifier === '@napi-rs/canvas'
        || specifier.startsWith('@napi-rs/canvas/')
        || specifier.startsWith('@napi-rs/canvas-')
      ) {
        const error = new Error(`@napi-rs/canvas is disabled in knowledge extraction (${specifier})`) as NodeJS.ErrnoException
        error.code = 'MODULE_NOT_FOUND'
        throw error
      }
      return nextResolve(specifier, context)
    },
  })
}

/** 文字页判定阈值：非空白字符少于该值视为需要视觉（规格 §6.3）。 */
export const MIN_TEXT_PAGE_CHARS = 30

export interface PdfTextExtractionInput {
  readonly buffer: Buffer
  readonly extractConfigHash: string
  readonly maxDocTextBytes: number
  /** 视觉转写开关：`true` 时才产出 `visionWork`（视觉页汇总始终按合取统计）。 */
  readonly visionEnabled?: boolean
  /** 测试缝：注入更小的嵌图字节上限（缺省 `MAX_VISION_WORK_EMBEDDED_BYTES`）。 */
  readonly maxVisionEmbeddedBytes?: number
}

interface PdfTextItem {
  readonly str?: string
  readonly hasEOL?: boolean
}

interface PdfTextContent {
  readonly items: readonly PdfTextItem[]
}

interface PdfOperatorList {
  readonly fnArray: readonly number[]
  readonly argsArray: readonly unknown[]
}

/**
 * pdfjs `PDFObjects` 的最小结构面（`page.objs` / `page.commonObjs`）。
 * `get(objId)` 对未解析对象会直接 `throw`，生产路径必须先 `has()` 或走回调。
 */
export interface PdfObjectReadSource {
  has(objId: string): boolean
  get(objId: string, callback?: (data: unknown) => void, errorCallback?: (error: unknown) => void): unknown
}

interface PdfPageProxy {
  readonly view: readonly number[]
  readonly rotate: number
  readonly userUnit: number
  getTextContent(): Promise<PdfTextContent>
  getOperatorList(): Promise<PdfOperatorList>
  readonly objs: PdfObjectReadSource
  readonly commonObjs: PdfObjectReadSource
  cleanup(): void
}

interface PdfDocumentProxy {
  readonly numPages: number
  getPage(pageNumber: number): Promise<PdfPageProxy>
}

interface PdfLoadingTask {
  readonly promise: Promise<PdfDocumentProxy>
  destroy(): Promise<void>
}

interface PdfImageKind {
  readonly GRAYSCALE_1BPP: number
  readonly RGB_24BPP: number
  readonly RGBA_32BPP: number
}

interface PdfJsModule {
  getDocument(options: Record<string, unknown>): PdfLoadingTask
  GlobalWorkerOptions: { workerSrc: string }
  readonly OPS: Readonly<Record<string, number | undefined>>
  readonly ImageKind: PdfImageKind
}

let pdfjsModulePromise: Promise<PdfJsModule> | undefined

/**
 * 惰性加载 pdfjs-dist 并一次性设置 `workerSrc`。惰性化让文本 / OOXML 提取
 * 不承担 pdfjs 的加载成本，也让单元测试可在不触碰 PDF 时跳过。
 */
async function loadPdfjs(): Promise<PdfJsModule> {
  if (pdfjsModulePromise === undefined) {
    blockOptionalCanvasAddon()
    pdfjsModulePromise = (async () => {
      const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs') as unknown as PdfJsModule
      const workerPath = require.resolve('pdfjs-dist/legacy/build/pdf.worker.mjs')
      pdfjs.GlobalWorkerOptions.workerSrc = pathToFileURL(workerPath).href
      return pdfjs
    })().catch((error: unknown) => {
      // 瞬时加载失败不得永久缓存（M-5）。
      pdfjsModulePromise = undefined
      throw error
    })
  }
  return pdfjsModulePromise
}

function isPdfPasswordError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false
  return (error as { name?: unknown }).name === 'PasswordException'
}

/** `pdfjs-dist` 包根（cmaps 与 standard_fonts 的父目录）。 */
function pdfPackageRoot(): string {
  return dirname(require.resolve('pdfjs-dist/package.json'))
}

function countNonWhitespace(text: string): number {
  let count = 0
  for (const char of text) {
    if (!/\s/u.test(char)) count += 1
  }
  return count
}

/** 把 pdfjs 的 text items 拼成一个字符串（保留显式换行标记）。 */
function joinTextItems(items: readonly PdfTextItem[]): string {
  let text = ''
  for (const item of items) {
    if (typeof item.str === 'string') text += item.str
    if (item.hasEOL === true) text += '\n'
  }
  return text
}

/** 视觉页命中的图像操作符（规格 §6.3：少字且含图像/绘图才算视觉页）。 */
const IMAGE_OPERATOR_NAMES = [
  'paintImageXObject',
  'paintInlineImageXObject',
  'paintImageMaskXObject',
  'paintImageXObjectRepeat',
  'paintImageMaskXObjectGroup',
  'paintInlineImageXObjectGroup',
  'paintImageMaskXObjectRepeat',
  'paintSolidColorImageMask',
] as const

/** Only known state/text/metadata operations can prove a low-text page nonvisual.
 * Every drawing variant and unknown opcode falls back conservatively. Text is
 * retained independently; these operators do not qualify an image shortcut. */
const NONVISUAL_OPERATOR_NAMES = [
  'dependency', 'save', 'restore', 'transform', 'setLineWidth', 'setLineCap',
  'setLineJoin', 'setMiterLimit', 'setDash', 'setRenderingIntent', 'setFlatness',
  'setGState', 'beginText', 'endText', 'setCharSpacing', 'setWordSpacing',
  'setHScale', 'setLeading', 'setFont', 'setTextRenderingMode', 'setTextRise',
  'moveText', 'setLeadingMoveText', 'setTextMatrix', 'nextLine', 'showText',
  'showSpacedText', 'nextLineShowText', 'nextLineSetSpacingShowText', 'setCharWidth',
  'setCharWidthAndBounds', 'setStrokeColorSpace', 'setFillColorSpace',
  'setStrokeColor', 'setStrokeColorN', 'setFillColor', 'setFillColorN',
  'setStrokeGray', 'setFillGray', 'setStrokeRGBColor', 'setFillRGBColor',
  'setStrokeCMYKColor', 'setFillCMYKColor', 'setStrokeTransparent', 'setFillTransparent',
  'markPoint', 'markPointProps', 'beginMarkedContent', 'beginMarkedContentProps',
  'endMarkedContent', 'beginCompat', 'endCompat',
] as const

/** Text-showing ops with zero extracted chars mean a silent font fallback (errorFont), not a blank page. */
const TEXT_SHOWING_OPERATOR_NAMES = ['showText', 'showSpacedText', 'nextLineShowText', 'nextLineSetSpacingShowText'] as const

/** 单页嵌图「主导整页」的最小像素数（对齐 pdfjs 全局图像缓存的 250000 阈值）。 */
const MIN_EMBEDDED_IMAGE_PIXELS = 250_000

/** 等待 pdfjs 异步解析图像对象的预算；超时即安全回退离屏渲染。 */
const PDF_VISION_OBJECT_TIMEOUT_MS = 3_000

const PNG_SIGNATURE = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

const CRC32_TABLE: Uint32Array = (() => {
  const table = new Uint32Array(256)
  for (let index = 0; index < 256; index += 1) {
    let value = index
    for (let bit = 0; bit < 8; bit += 1) {
      value = (value & 1) === 1 ? 0xedb8_8320 ^ (value >>> 1) : value >>> 1
    }
    table[index] = value >>> 0
  }
  return table
})()

/** 分段计算 CRC-32：避免为了校验 IDAT 再复制一份最大 32 MB 的压缩数据。 */
function crc32(...parts: readonly Uint8Array[]): number {
  let crc = 0xffff_ffff
  for (const bytes of parts) {
    for (const byte of bytes) {
      crc = (CRC32_TABLE[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8)
    }
  }
  return (crc ^ 0xffff_ffff) >>> 0
}

/** PNG 块的分片（长度 + 类型 + 数据 + CRC），由调用方一次性 `Buffer.concat`。 */
function pngChunkParts(type: string, data: Uint8Array): readonly Uint8Array[] {
  const typeBytes = Buffer.from(type, 'latin1')
  const lengthBytes = Buffer.alloc(4)
  lengthBytes.writeUInt32BE(data.byteLength, 0)
  const crcBytes = Buffer.alloc(4)
  crcBytes.writeUInt32BE(crc32(typeBytes, data), 0)
  return [lengthBytes, typeBytes, data, crcBytes]
}

/** 8 位 PNG：颜色类型 0=灰度、2=RGB、6=RGBA（扫描线已带逐行滤镜字节）。 */
function encodePng(width: number, height: number, colorType: 0 | 2 | 6, scanlines: Uint8Array): Uint8Array {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8
  ihdr[9] = colorType
  return Buffer.concat([
    Buffer.from(PNG_SIGNATURE),
    ...pngChunkParts('IHDR', ihdr),
    ...pngChunkParts('IDAT', deflateSync(scanlines, { level: 6 })),
    ...pngChunkParts('IEND', Buffer.alloc(0)),
  ])
}

interface PdfDecodedImage {
  readonly width?: unknown
  readonly height?: unknown
  readonly kind?: unknown
  readonly data?: unknown
}

/** RGB_24BPP / RGBA_32BPP：逐行前置滤镜字节 0。 */
function buildColorScanlines(
  source: Uint8Array,
  width: number,
  height: number,
  components: 3 | 4,
): Uint8Array | undefined {
  const rowBytes = width * components
  if (source.byteLength < rowBytes * height) return undefined
  const scanlines = new Uint8Array((rowBytes + 1) * height)
  for (let y = 0; y < height; y += 1) {
    const destination = y * (rowBytes + 1)
    scanlines[destination] = 0
    scanlines.set(source.subarray(y * rowBytes, (y + 1) * rowBytes), destination + 1)
  }
  return scanlines
}

/** GRAYSCALE_1BPP：按 `(width + 7) >> 3` 行距展开为 8 位灰度（1=白，0=黑）。 */
function buildGray1BppScanlines(source: Uint8Array, width: number, height: number): Uint8Array | undefined {
  const sourceRowBytes = (width + 7) >> 3
  if (source.byteLength < sourceRowBytes * height) return undefined
  const scanlines = new Uint8Array((width + 1) * height)
  for (let y = 0; y < height; y += 1) {
    const destination = y * (width + 1)
    scanlines[destination] = 0
    for (let x = 0; x < width; x += 1) {
      const byte = source[y * sourceRowBytes + (x >> 3)] ?? 0
      scanlines[destination + 1 + x] = ((byte >> (7 - (x & 7))) & 1) === 1 ? 255 : 0
    }
  }
  return scanlines
}

/**
 * 把 `page.objs` / `page.commonObjs` 解出的图像数据转成无损 PNG。
 * 只接受 8bpc `RGB_24BPP` / `RGBA_32BPP` 与 `GRAYSCALE_1BPP`；其余格式、
 * 尺寸异常、数据不足或 raw `width * height * 4` 超限一律返回 `undefined`。
 * 解码尺寸必须等于操作符声明尺寸，否则整页等价证明失效（降采样/部分码流）。
 */
function encodeDecodedImageToPng(
  image: unknown,
  imageKind: PdfImageKind,
  expected: { readonly width: number; readonly height: number },
): Uint8Array | undefined {
  if (typeof image !== 'object' || image === null) return undefined
  const { width, height, kind, data } = image as PdfDecodedImage
  if (typeof width !== 'number' || typeof height !== 'number') return undefined
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) return undefined
  if (width !== expected.width || height !== expected.height) return undefined
  if (width * height * 4 > MAX_VISION_WORK_EMBEDDED_BYTES) return undefined
  if (!ArrayBuffer.isView(data)) return undefined
  const source = new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
  if (kind === imageKind.RGB_24BPP) {
    const scanlines = buildColorScanlines(source, width, height, 3)
    return scanlines === undefined ? undefined : encodePng(width, height, 2, scanlines)
  }
  if (kind === imageKind.RGBA_32BPP) {
    const scanlines = buildColorScanlines(source, width, height, 4)
    return scanlines === undefined ? undefined : encodePng(width, height, 6, scanlines)
  }
  if (kind === imageKind.GRAYSCALE_1BPP) {
    const scanlines = buildGray1BppScanlines(source, width, height)
    return scanlines === undefined ? undefined : encodePng(width, height, 0, scanlines)
  }
  return undefined
}

/**
 * 安全读取 `page.objs` / `page.commonObjs`：绝不对未解析对象同步 `get()`
 * （pdfjs 会直接 throw），必须先 `has()` 或使用回调形式并配合超时。
 * 超时、报错或解码失败对象（pdfjs 以 `null` 落定）统一返回 `undefined`。
 */
export async function readPdfObjectWithTimeout(
  source: PdfObjectReadSource,
  objId: string,
  timeoutMs: number,
): Promise<unknown> {
  if (source.has(objId)) {
    try {
      return source.get(objId)
    } catch {
      return undefined
    }
  }
  const budget = Number.isFinite(timeoutMs) ? Math.max(0, Math.trunc(timeoutMs)) : 0
  let timer: NodeJS.Timeout | undefined
  try {
    return await new Promise<unknown>((resolve) => {
      timer = setTimeout(() => { resolve(undefined) }, budget)
      try {
        source.get(objId, (data) => { resolve(data) }, () => { resolve(undefined) })
      } catch {
        resolve(undefined)
      }
    })
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

function resolveOperatorCodes(
  ops: Readonly<Record<string, number | undefined>>,
  names: readonly string[],
): ReadonlySet<number> {
  const codes = new Set<number>()
  for (const name of names) {
    const code = ops[name]
    if (typeof code === 'number') codes.add(code)
  }
  return codes
}

interface PdfVisualDetection {
  /** 命中图像或绘图操作符（合取的第二项）。 */
  readonly visual: boolean
  /** 含文字显示操作符（showText 等）；抽取文字为零时据此 fail-closed，不当空白页。 */
  readonly hasTextOps: boolean
  /** `paintImageXObject` 携带的 XObject 图像（`objId` / 原始宽高）。 */
  readonly imageObjects: readonly { readonly objId: string; readonly width: number; readonly height: number }[]
  /** 存在非 XObject 图像操作（内联/蒙版/重复绘制），不可直取整页主图。 */
  readonly hasOtherImageOps: boolean
  readonly operatorList?: PdfOperatorList
}

/**
 * 操作符级视觉页判定。少字页的操作符流解析失败时无法证明「无图像/绘图」，
 * 必须 fail-closed 按视觉页处理：否则该页既不入库也不记 `needs-vision`，
 * 文档还可能被误报 `indexed`（绝不静默丢内容）。调用方会把它汇总进
 * `needs-vision` / `partial-needs-vision`；视觉开启时无嵌图可直取，
 * 由离屏渲染兜底。
 */
export async function detectVisualPage(
  pdfjs: PdfJsModule,
  page: Pick<PdfPageProxy, 'getOperatorList'>,
): Promise<PdfVisualDetection> {
  let operatorList: PdfOperatorList
  try {
    operatorList = await readKnowledgePdfOperatorList(page)
  } catch {
    return { visual: true, hasTextOps: false, imageObjects: [], hasOtherImageOps: false }
  }
  const imageCodes = resolveOperatorCodes(pdfjs.OPS, IMAGE_OPERATOR_NAMES)
  const nonvisualCodes = resolveOperatorCodes(pdfjs.OPS, NONVISUAL_OPERATOR_NAMES)
  const textShowingCodes = resolveOperatorCodes(pdfjs.OPS, TEXT_SHOWING_OPERATOR_NAMES)
  const paintImageXObject = pdfjs.OPS['paintImageXObject']
  const imageObjects: { objId: string; width: number; height: number }[] = []
  let visual = false
  let hasTextOps = false
  let hasOtherImageOps = false
  for (let index = 0; index < operatorList.fnArray.length; index += 1) {
    const code = operatorList.fnArray[index]
    if (code === undefined) continue
    if (textShowingCodes.has(code)) hasTextOps = true
    if (imageCodes.has(code)) {
      visual = true
      const args = operatorList.argsArray[index]
      if (
        code === paintImageXObject
        && Array.isArray(args)
        && typeof args[0] === 'string'
        && typeof args[1] === 'number'
        && typeof args[2] === 'number'
      ) {
        imageObjects.push({ objId: args[0], width: args[1], height: args[2] })
      } else {
        hasOtherImageOps = true
      }
    } else if (!nonvisualCodes.has(code)) {
      visual = true
    }
  }
  return { visual, hasTextOps, imageObjects, hasOtherImageOps, operatorList }
}

/** Prove equivalence, not dominance: only an upright, proportional whole-page
 * image with one CTM and no other drawing, text, clip, mask, form or state change
 * may bypass rendering. Unsupported geometry deliberately takes the PDF path. */
function pickEmbeddedImageCandidate(
  pdfjs: PdfJsModule,
  page: PdfPageProxy,
  detection: PdfVisualDetection,
): { readonly objId: string; readonly width: number; readonly height: number } | undefined {
  if (detection.hasOtherImageOps || detection.imageObjects.length !== 1) return undefined
  const candidate = detection.imageObjects[0]
  const list = detection.operatorList
  if (candidate === undefined || list === undefined) return undefined
  if (!Number.isSafeInteger(candidate.width) || !Number.isSafeInteger(candidate.height)
    || candidate.width <= 0 || candidate.height <= 0) return undefined
  const pixels = candidate.width * candidate.height
  if (!Number.isSafeInteger(pixels) || pixels < MIN_EMBEDDED_IMAGE_PIXELS) return undefined
  // 单图 raw 预检只界定解码分配预算；累计编码预算由调用点按 PNG 字节判定。
  if (pixels * 4 > MAX_VISION_WORK_EMBEDDED_BYTES) return undefined
  const [x, y, width, height] = page.view
  if (page.rotate !== 0 || page.userUnit !== 1 || page.view.length !== 4
    || x !== 0 || y !== 0 || width === undefined || height === undefined
    || !Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return undefined
  if (Math.abs(candidate.width / candidate.height - width / height) > 1e-6) return undefined
  const operations = list.fnArray.map((code, index) => ({ code, args: list.argsArray[index] }))
    .filter(op => op.code !== pdfjs.OPS['dependency'])
  if (operations[0]?.code === pdfjs.OPS['save'] && operations.at(-1)?.code === pdfjs.OPS['restore']) {
    operations.shift()
    operations.pop()
  }
  if (operations.length !== 2 || operations[0]?.code !== pdfjs.OPS['transform']
    || operations[1]?.code !== pdfjs.OPS['paintImageXObject']) return undefined
  const transform = operations[0]?.args
  const expected = [width, 0, 0, height, 0, 0]
  if (!Array.isArray(transform) || transform.length !== 6
    || transform.some((value, index) => value !== expected[index])) return undefined
  return candidate
}

/** 视觉页嵌图直取：`g_*` 全局图像在 `commonObjs`，其余页内图像在 `objs`。 */
async function tryExtractEmbeddedImage(
  pdfjs: PdfJsModule,
  page: PdfPageProxy,
  detection: PdfVisualDetection,
): Promise<PdfVisionEmbeddedImage | undefined> {
  const candidate = pickEmbeddedImageCandidate(pdfjs, page, detection)
  if (candidate === undefined) return undefined
  const registry = candidate.objId.startsWith('g_') ? page.commonObjs : page.objs
  const image = await readPdfObjectWithTimeout(registry, candidate.objId, PDF_VISION_OBJECT_TIMEOUT_MS)
  const bytes = encodeDecodedImageToPng(image, pdfjs.ImageKind, candidate)
  return bytes === undefined ? undefined : { bytes, mimeType: 'image/png' }
}

/**
 * 提取一份 PDF 的文字层。pdfjs 初始化 / 解析失败收敛为 `error` 结果，
 * 绝不把异常抛给 Worker 主循环。
 */
export async function extractPdfTextDocument(
  input: PdfTextExtractionInput,
): Promise<ExtractedDocument & { readonly visionWork?: ExtractionVisionWork }> {
  const base = { format: 'pdf', extractConfigHash: input.extractConfigHash }
  const visionEnabled = input.visionEnabled === true
  const requestedEmbeddedBytes = input.maxVisionEmbeddedBytes
  const maxEmbeddedBytes = requestedEmbeddedBytes !== undefined && Number.isFinite(requestedEmbeddedBytes)
    ? Math.max(0, Math.floor(requestedEmbeddedBytes))
    : MAX_VISION_WORK_EMBEDDED_BYTES
  let pdfjs: PdfJsModule
  try {
    pdfjs = await loadPdfjs()
  } catch {
    return {
      ...base,
      extractMode: 'none',
      status: 'error',
      statusReason: 'pdfjs-unavailable',
      sections: [],
    }
  }

  const budget = Number.isFinite(input.maxDocTextBytes)
    ? Math.max(0, Math.floor(input.maxDocTextBytes))
    : MAX_DOC_TEXT_BYTES
  // pdfjs 会转移（detach）传入 `data` 的 `ArrayBuffer`；视觉模式下先留一份独立快照，
  // 供 `visionWork.pdfBytes` 回退离屏渲染（仅视觉模式承担这份额外拷贝）。
  const originalPdfBytes = visionEnabled ? Uint8Array.from(input.buffer) : undefined
  let loadingTask: PdfLoadingTask
  try {
    loadingTask = pdfjs.getDocument({
      data: new Uint8Array(input.buffer.buffer, input.buffer.byteOffset, input.buffer.byteLength),
      cMapUrl: `${join(pdfPackageRoot(), 'cmaps')}/`,
      cMapPacked: true,
      standardFontDataUrl: `${join(pdfPackageRoot(), 'standard_fonts')}/`,
      // I-12：`NodeBinaryDataFactory` 用本地路径 + 尾部 `/` 定位 wasm（JBIG2/JPX 解码）。
      wasmUrl: `${join(pdfPackageRoot(), 'wasm')}/`,
      isEvalSupported: false,
      useSystemFonts: false,
      isOffscreenCanvasSupported: false,
      isImageDecoderSupported: false,
      // Enforced by pdfjs using PDF image dictionary Width/Height before raw
      // allocation, even with vision disabled. Adversarial JPX streams whose
      // codestream dimensions exceed the dictionary can bypass this dict preflight;
      // those remain bounded by pdfjs getReducePowerForJPX, Worker memory/timeout
      // isolation (256 MB / 60 s), and post-decode encodeDecodedImageToPng checks.
      // Strict errors are essential: silently removing an oversized image would
      // otherwise turn a scan into an indexed blank page. This is a per-image
      // budget, not an aggregate bound over all images on a page or in caches.
      // Its errorFont text fallback is guarded per page by the hasTextOps check below.
      maxImageSize: Math.floor(MAX_VISION_WORK_EMBEDDED_BYTES / 4),
      stopAtErrors: true,
    })
  } catch (error) {
    if (isPdfPasswordError(error)) {
      return {
        ...base,
        extractMode: 'none',
        status: 'skipped',
        statusReason: 'encrypted',
        sections: [],
      }
    }
    return {
      ...base,
      extractMode: 'none',
      status: 'error',
      statusReason: 'corrupt-pdf',
      sections: [],
    }
  }

  try {
    const pdf = await loadingTask.promise
    const totalPages = pdf.numPages
    if (totalPages === 0) {
      return {
        ...base,
        extractMode: 'text',
        status: 'indexed',
        sections: [],
        totalPages: 0,
        parsedPages: 0,
      }
    }
    const sections: ExtractedSection[] = []
    const visionPages: PdfVisionCandidate[] = []
    let textPages = 0
    let needsVisionPages = 0
    let embeddedBytes = 0
    let truncated = false
    let usedBytes = 0

    for (let pageNumber = 1; pageNumber <= totalPages; pageNumber += 1) {
      // 文本字节预算耗尽且仍有未处理页时立即早停，避免继续解析大量扫描/空白页。
      if (usedBytes >= budget) {
        truncated = true
        break
      }
      const page = await pdf.getPage(pageNumber)
      let text = ''
      let textPage = false
      try {
        text = joinTextItems((await page.getTextContent()).items)
        const textChars = countNonWhitespace(text)
        // 视觉页是合取：>= MIN_TEXT_PAGE_CHARS 的页一律当文字页，不再取操作符。
        textPage = textChars >= MIN_TEXT_PAGE_CHARS
        if (!textPage) {
          // 操作符 / 嵌图取数必须在 `page.cleanup()` 之前、同一 try 内完成（hy4-2-N-2）。
          const detection = await detectVisualPage(pdfjs, page)
          // stopAtErrors 的 errorFont 兜底会抽空正文但留下文字操作符：fail-closed 按视觉页，绝不当空白页静默丢弃。
          if (detection.visual || (textChars === 0 && detection.hasTextOps)) {
            needsVisionPages += 1
            if (visionEnabled) {
              // 累计预算耗尽后不再解码/编码后续页：结果必然被丢弃。
              let embeddedImage = text.trim() === '' && embeddedBytes < maxEmbeddedBytes
                ? await tryExtractEmbeddedImage(pdfjs, page, detection)
                : undefined
              if (embeddedImage !== undefined && embeddedBytes + embeddedImage.bytes.byteLength > maxEmbeddedBytes) {
                embeddedImage = undefined
              }
              if (embeddedImage !== undefined) embeddedBytes += embeddedImage.bytes.byteLength
              visionPages.push(embeddedImage === undefined ? { page: pageNumber } : { page: pageNumber, embeddedImage })
            }
          } else {
            textPage = textChars > 0
          }
        }
      } finally {
        page.cleanup()
      }
      if (!textPage) continue
      let pageText = text
      const pageBytes = Buffer.byteLength(pageText, 'utf8')
      if (usedBytes + pageBytes > budget) {
        pageText = truncateToUtf8Bytes(pageText, budget - usedBytes)
        truncated = true
      }
      if (pageText !== '') {
        sections.push({
          headingPath: '',
          locator: { kind: 'page', page: pageNumber, mode: 'text' },
          text: pageText,
        })
        usedBytes += Buffer.byteLength(pageText, 'utf8')
        textPages += 1
      }
      if (truncated) break
    }

    // 只有「存在视觉页」才带 `visionWork`；任一视觉页未能直取嵌图时随消息返回 PDF 原字节。
    const visionWork: ExtractionVisionWork | undefined = visionEnabled && visionPages.length > 0
      ? {
          kind: 'pdf',
          totalPages,
          textSections: sections,
          textTruncated: truncated,
          visionPages,
          ...(originalPdfBytes !== undefined && visionPages.some(candidate => candidate.embeddedImage === undefined)
            ? { pdfBytes: toIndependentUint8Array(originalPdfBytes) }
            : {}),
        }
      : undefined
    const withVisionWork = visionWork === undefined ? {} : { visionWork }

    if (textPages === 0 && !truncated) {
      if (needsVisionPages === 0) {
        // 纯空白页（无字符、无图像/绘图）是普通空页，绝不误标 needs-vision。
        return {
          ...base,
          extractMode: 'text',
          status: 'indexed',
          sections: [],
          totalPages,
          parsedPages: 0,
          ...withVisionWork,
        }
      }
      return {
        ...base,
        extractMode: 'vision',
        status: 'skipped',
        statusReason: 'needs-vision',
        sections: [],
        totalPages,
        parsedPages: 0,
        ...withVisionWork,
      }
    }
    if (needsVisionPages > 0 && !truncated) {
      return {
        ...base,
        extractMode: 'mixed',
        status: 'partial',
        statusReason: 'partial-needs-vision',
        sections,
        totalPages,
        parsedPages: textPages,
        ...withVisionWork,
      }
    }
    if (truncated) {
      return {
        ...base,
        extractMode: needsVisionPages > 0 ? 'mixed' : 'text',
        status: 'partial',
        statusReason: 'text-truncated',
        sections,
        totalPages,
        parsedPages: textPages,
        ...withVisionWork,
      }
    }
    return {
      ...base,
      extractMode: 'text',
      status: 'indexed',
      sections,
      totalPages,
      parsedPages: textPages,
      ...withVisionWork,
    }
  } catch (error) {
    if (isPdfPasswordError(error)) {
      return {
        ...base,
        extractMode: 'none',
        status: 'skipped',
        statusReason: 'encrypted',
        sections: [],
      }
    }
    return {
      ...base,
      extractMode: 'none',
      status: 'error',
      statusReason: 'corrupt-pdf',
      sections: [],
    }
  } finally {
    await loadingTask.destroy().catch(() => undefined)
  }
}
