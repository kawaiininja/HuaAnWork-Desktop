/**
 * 知识库视觉离屏渲染的纯安全参数、零出网守卫与入参校验。
 *
 * 本模块不引入 Electron 运行时(也不 `import 'electron'`):窗口参数、非持久
 * partition、五道守卫的安装形状与入参校验都可被 Vitest 用 fake session /
 * webContents 直接断言;真实 Electron 装配在 electron-runtime.ts。
 *
 * 零出网绝对红线:守卫对 partition 的 `webRequest.onBeforeRequest` 无条件全取消,
 * 即使 `settings.allow_network === true` 也不放行任何 scheme(严禁 urls filter /
 * 白名单)。守卫安装后该 partition 只服务离屏窗口,窗口销毁时只解绑导航监听,
 * session 级全取消守卫保持安装(fail-closed;先例:platform-login-window 关闭后
 * 也保留 deny 权限处理)。
 */
import { isSinglePathSegment } from './path-segment.ts'
import type { KnowledgePdfRenderInput, KnowledgeVisionScaleInput } from './runtime.ts'

/** 视觉输入长边上限(px):JPEG 保持 JPEG,其他原生格式保留 PNG alpha。 */
export const KNOWLEDGE_VISION_MAX_EDGE_PX = 1_568
/** 单次离屏渲染的页数上限;Host 侧按 1–3 页/批调用。 */
export const KNOWLEDGE_OFFSCREEN_MAX_PAGES_PER_BATCH = 3
/** 单次 renderPdfPages 的渲染预算;RPC 侧放宽到 35 s,让清理先于超时失败。 */
export const KNOWLEDGE_OFFSCREEN_TIMEOUT_MS = 30_000
/** 源 PDF 文件上限(50 MB);base64 上界约 67 MB,Host→主进程一次整包传入。 */
export const KNOWLEDGE_OFFSCREEN_MAX_PDF_BYTES = 50 * 1024 * 1024
/** Logical RGBA decode budget per image, not a whole-process RSS guarantee. */
export const KNOWLEDGE_OFFSCREEN_MAX_DECODED_BYTES = 128 * 1024 * 1024

// pdfjs resolves failed operator streams; only an actual final chunk proves decode completion.
export async function readKnowledgePdfOperatorList<T>(page: { getOperatorList(): Promise<T> }): Promise<T> {
  const target = page as typeof page & { _renderPageChunk?: (...args: unknown[]) => void }
  const original = target._renderPageChunk
  if (typeof original !== 'function') throw new Error('incomplete PDF operator list: completion hook unavailable')
  const wasOwn = Object.hasOwn(target, '_renderPageChunk')
  let completed = false
  target._renderPageChunk = function (...args: unknown[]): void {
    const chunk = args[0] as { lastChunk?: boolean } | undefined
    if (chunk?.lastChunk === true) completed = true
    original.apply(this, args)
  }
  try {
    const list = await page.getOperatorList()
    if (!completed) throw new Error('incomplete PDF operator list: decoding failed')
    return list
  } finally {
    if (wasOwn) target._renderPageChunk = original
    else delete target._renderPageChunk
  }
}

const KNOWLEDGE_OFFSCREEN_MAX_IMAGE_BYTES = 50 * 1024 * 1024

export function validateKnowledgeImageByteLength(byteLength: number): void {
  if (!Number.isSafeInteger(byteLength) || byteLength <= 0 || byteLength > KNOWLEDGE_OFFSCREEN_MAX_IMAGE_BYTES) {
    throw new Error('scaleImageForVision exceeds the 50 MB source limit')
  }
}

interface KnowledgeImageHeader extends KnowledgeScaledDimensions {
  readonly mimeType: 'image/png' | 'image/jpeg' | 'image/webp'
}

function checkedImageHeader(width: number, height: number, mimeType: KnowledgeImageHeader['mimeType']): KnowledgeImageHeader {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0) {
    throw new Error('scaleImageForVision requires positive safe image dimensions')
  }
  if (width > KNOWLEDGE_OFFSCREEN_MAX_DECODED_BYTES / 4 / height) {
    throw new Error('scaleImageForVision exceeds the decoded image limit')
  }
  return { width, height, mimeType }
}

export function readKnowledgeImageHeader(bytes: Uint8Array): KnowledgeImageHeader {
  if (bytes.byteLength === 0) throw new Error('scaleImageForVision requires an image header')
  validateKnowledgeImageByteLength(bytes.byteLength)
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const matches = (offset: number, value: readonly number[]): boolean => value.every((byte, index) => bytes[offset + index] === byte)
  const invalid = (): never => { throw new Error('scaleImageForVision requires a valid PNG/JPEG/WebP dimension header') }
  if (matches(0, [137, 80, 78, 71, 13, 10, 26, 10])) {
    if (bytes.length < 33 || view.getUint32(8) !== 13 || !matches(12, [73, 72, 68, 82])) return invalid()
    return checkedImageHeader(view.getUint32(16), view.getUint32(20), 'image/png')
  }
  if (matches(0, [0xff, 0xd8])) {
    let offset = 2
    while (offset + 4 <= bytes.length) {
      if (bytes[offset++] !== 0xff) return invalid()
      while (bytes[offset] === 0xff) offset += 1
      const marker = bytes[offset++]
      if (marker === undefined || marker === 0xda || marker === 0xd9 || offset + 2 > bytes.length) return invalid()
      const length = view.getUint16(offset)
      if (length < 2 || offset + length > bytes.length) return invalid()
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        if (length < 8 || bytes[offset + 7] === 0 || length !== 8 + 3 * bytes[offset + 7]!) return invalid()
        return checkedImageHeader(view.getUint16(offset + 5), view.getUint16(offset + 3), 'image/jpeg')
      }
      offset += length
    }
    return invalid()
  }
  if (matches(0, [82, 73, 70, 70]) && matches(8, [87, 69, 66, 80])) {
    if (bytes.length < 20 || view.getUint32(4, true) + 8 !== bytes.length) return invalid()
    const uint24 = (offset: number): number => view.getUint16(offset, true) + bytes[offset + 2]! * 65536
    const frameHeader = (offset: number, length: number): KnowledgeImageHeader | undefined => {
      const data = offset + 8
      if (matches(offset, [86, 80, 56, 32])) {
        if (length < 10 || (bytes[data]! & 1) !== 0 || !matches(data + 3, [157, 1, 42])) return invalid()
        return checkedImageHeader(view.getUint16(data + 6, true) & 0x3fff, view.getUint16(data + 8, true) & 0x3fff, 'image/webp')
      }
      if (matches(offset, [86, 80, 56, 76])) {
        if (length < 5 || bytes[data] !== 0x2f || (bytes[data + 4]! & 0xe0) !== 0) return invalid()
        const packed = view.getUint32(data + 1, true)
        return checkedImageHeader((packed & 0x3fff) + 1, ((packed >>> 14) & 0x3fff) + 1, 'image/webp')
      }
      return undefined
    }
    let canvas: KnowledgeImageHeader | undefined
    const scan = (start: number, end: number, expected?: KnowledgeImageHeader): void => {
      let offset = start
      while (offset < end) {
        if (offset + 8 > end) return invalid()
        const length = view.getUint32(offset + 4, true)
        const data = offset + 8
        const next = data + length + (length % 2)
        if (next > end) return invalid()
        if (matches(offset, [86, 80, 56, 88])) {
          if (offset !== 12 || length !== 10) return invalid()
          canvas = checkedImageHeader(1 + uint24(data + 4), 1 + uint24(data + 7), 'image/webp')
        } else if (matches(offset, [65, 78, 77, 70])) {
          if (expected !== undefined || canvas === undefined || length < 16) return invalid()
          const frame = checkedImageHeader(1 + uint24(data + 6), 1 + uint24(data + 9), 'image/webp')
          if (2 * uint24(data) + frame.width > canvas.width || 2 * uint24(data + 3) + frame.height > canvas.height) {
            throw new Error('scaleImageForVision WebP frame dimensions exceed its canvas')
          }
          scan(data + 16, data + length, frame)
        } else {
          const frame = frameHeader(offset, length)
          const bounds = expected ?? canvas
          if (frame !== undefined) {
            if (bounds !== undefined && (frame.width !== bounds.width || frame.height !== bounds.height)) {
              throw new Error('scaleImageForVision WebP frame dimensions mismatch')
            }
            canvas ??= frame
          } else if (offset === 12) return invalid()
        }
        offset = next
      }
    }
    scan(12, bytes.length)
    return canvas ?? invalid()
  }
  return invalid()
}

const BASE64_PATTERN = /^[A-Za-z0-9+/]*={0,2}$/u
/** 50 MB 源文件的 base64 字符粗筛上界;无 padding 时同长度可多解出 1 字节,故另有精确字节判定。 */
const MAX_PDF_BASE64_LENGTH = Math.ceil(KNOWLEDGE_OFFSCREEN_MAX_PDF_BYTES / 3) * 4
export const KNOWLEDGE_OFFSCREEN_MIN_EDGE_PX = 64
const MIN_TIMEOUT_MS = 1_000

/**
 * 生成视觉离屏窗口独占的非持久 partition 名。
 * @param id - 单段标识(如运行时序号);含分隔符或空值一律拒绝。
 */
export function createKnowledgeOffscreenPartition(id: string): string {
  if (!isSinglePathSegment(id)) {
    throw new Error('createKnowledgeOffscreenPartition requires a single segment id')
  }
  return `huaanwork-kb-vision-${id}`
}

/** 视觉离屏窗口复用的单一非持久 partition（避免 Electron ContextMap 按批无界累积）。 */
export const KNOWLEDGE_OFFSCREEN_PARTITION = createKnowledgeOffscreenPartition('shared')

/** 离屏窗口的 webPreferences:沙箱化、离屏、无业务 preload、独占 partition。 */
export interface KnowledgeOffscreenWebPreferences {
  readonly offscreen: true
  readonly sandbox: true
  readonly nodeIntegration: false
  readonly contextIsolation: true
  readonly webSecurity: true
  readonly plugins: false
  /** 恒等于入参 partition(hy4-2-I-2:窗口与守卫 session 同源绑定)。 */
  readonly partition: string
}

/** 离屏窗口参数:永不显示、永不加载业务 preload。 */
export interface KnowledgeOffscreenWindowOptions {
  readonly show: false
  readonly webPreferences: KnowledgeOffscreenWebPreferences
}

/**
 * 构建视觉离屏窗口参数。
 * @param partition - 已由 {@link createKnowledgeOffscreenPartition} 生成的独占 partition;
 *   以 `persist:` 开头的持久 partition 一律拒绝。
 */
export function knowledgeOffscreenWindowOptions(partition: string): KnowledgeOffscreenWindowOptions {
  if (typeof partition !== 'string' || partition.length === 0 || partition.toLowerCase().startsWith('persist:')) {
    throw new Error('knowledgeOffscreenWindowOptions requires a non-persistent partition')
  }
  return {
    show: false,
    webPreferences: {
      offscreen: true,
      sandbox: true,
      nodeIntegration: false,
      contextIsolation: true,
      webSecurity: true,
      plugins: false,
      partition,
    },
  }
}

/** 守卫所需的最小 Session 结构;真实 Electron Session 结构兼容,本模块不导入 Electron。 */
export interface KnowledgeOffscreenSessionLike {
  readonly webRequest: {
    onBeforeRequest(
      listener: (details: { readonly url: string }, callback: (response: { cancel: boolean }) => void) => void,
    ): void
  }
  setPermissionCheckHandler(handler: () => boolean): void
  setPermissionRequestHandler(
    handler: (webContents: unknown, permission: string, callback: (granted: boolean) => void) => void,
  ): void
}

/** 守卫所需的最小 WebContents 结构;真实 Electron WebContents 结构兼容。 */
export interface KnowledgeOffscreenWebContentsLike {
  setWindowOpenHandler(handler: () => { action: 'deny' }): void
  on(event: 'will-navigate' | 'will-redirect', listener: (event: { preventDefault(): void }) => void): void
  off?(event: 'will-navigate' | 'will-redirect', listener: (event: { preventDefault(): void }) => void): void
}

/**
 * 安装视觉离屏窗口的五道防护:全取消请求、拒绝权限检查/权限请求、拒绝弹窗、
 * 拒绝导航与重定向。`webRequest.onBeforeRequest` **不带 urls filter**,对该
 * partition 的全部请求无条件 `cancel: true`。
 * @returns 幂等 disposer:解绑随窗口销毁的导航监听;session 级全取消守卫保留。
 */
export function installKnowledgeOffscreenGuards(
  session: KnowledgeOffscreenSessionLike,
  contents: KnowledgeOffscreenWebContentsLike,
): () => void {
  // 零出网绝对红线:单参数注册,不放行任何 scheme。Electron 重复调用会替换上一条
  // 监听,重复安装仍是同一条全取消回调。
  session.webRequest.onBeforeRequest((_details, callback) => { callback({ cancel: true }) })
  session.setPermissionCheckHandler(() => false)
  session.setPermissionRequestHandler((_contents, _permission, callback) => { callback(false) })
  contents.setWindowOpenHandler(() => ({ action: 'deny' }))
  const preventNavigation = (event: { preventDefault(): void }): void => { event.preventDefault() }
  contents.on('will-navigate', preventNavigation)
  contents.on('will-redirect', preventNavigation)
  let disposed = false
  return () => {
    if (disposed) return
    disposed = true
    // Electron 的 webRequest 使用单监听替换语义;这里**有意**不撤下全取消守卫,
    // 让该共享非持久 partition 永久 fail-closed,只解绑随窗口销毁的导航监听。
    contents.off?.('will-navigate', preventNavigation)
    contents.off?.('will-redirect', preventNavigation)
  }
}

/** 缩放后的像素尺寸(整数,长边 ≤ maxEdgePx,不放大)。 */
export interface KnowledgeScaledDimensions {
  readonly width: number
  readonly height: number
}

/**
 * 按长边上限等比缩放尺寸;长边已在限额内时原样返回(绝不放大)。
 * @param width - 原始宽度(CSS px)。
 * @param height - 原始高度(CSS px)。
 * @param maxEdgePx - 长边上限。
 */
export function computeScaledDimensions(width: number, height: number, maxEdgePx: number): KnowledgeScaledDimensions {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    throw new Error('computeScaledDimensions requires positive finite dimensions')
  }
  if (!Number.isInteger(maxEdgePx) || maxEdgePx <= 0) {
    throw new Error('computeScaledDimensions requires a positive integer maxEdgePx')
  }
  const longest = Math.max(width, height)
  if (longest <= maxEdgePx) return { width: Math.round(width), height: Math.round(height) }
  const scale = maxEdgePx / longest
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  }
}

/** PDF 页面点坐标(72 pt/in)向 maxEdgePx 光栅化时的最大放大倍率，避免极小页过度放大。 */
export const KNOWLEDGE_PDF_RENDER_MAX_UPSCALE = 2

/**
 * 计算 PDF 页(72 pt/in 用户空间)渲染到目标长边上限的缩放因子：
 * 与位图 `computeScaledDimensions` 不同，A4(595×842 pt) / Letter(612×792 pt)
 * 在 scale=1 仅 72 DPI，应按 maxEdgePx 适度放大至 ≤ 2× 以保证中文扫描件可读性，
 * 超大页仍等比缩小至长边 ≤ maxEdgePx。
 */
export function computePdfRenderScale(width: number, height: number, maxEdgePx: number): number {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    throw new Error('computePdfRenderScale requires positive finite dimensions')
  }
  if (!Number.isInteger(maxEdgePx) || maxEdgePx <= 0) {
    throw new Error('computePdfRenderScale requires a positive integer maxEdgePx')
  }
  const longest = Math.max(width, height)
  return Math.min(KNOWLEDGE_PDF_RENDER_MAX_UPSCALE, maxEdgePx / longest)
}

function requireInputObject(method: string, value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`${method} requires an input object`)
  }
  return value as Record<string, unknown>
}

function requireBase64(method: string, value: unknown, maxLength?: number): string {
  if (typeof value !== 'string' || value.length === 0 || value.length % 4 !== 0) {
    throw new Error(`${method} requires base64 content`)
  }
  // 先判长度再跑正则:超长串不必先被 O(n) 扫描一遍。
  if (maxLength !== undefined && value.length > maxLength) {
    throw new Error(`${method} exceeds the 50 MB source limit`)
  }
  if (!BASE64_PATTERN.test(value)) {
    throw new Error(`${method} requires base64 content`)
  }
  return value
}

/** 可选长边钳制:缺省保持缺省;越界(非整数、< 64 或 > 1,568)明确拒绝。 */
function parseMaxEdgePx(method: string, value: unknown): number | undefined {
  if (value === undefined) return undefined
  if (typeof value !== 'number' || !Number.isInteger(value) || value < KNOWLEDGE_OFFSCREEN_MIN_EDGE_PX || value > KNOWLEDGE_VISION_MAX_EDGE_PX) {
    throw new Error(`${method} maxEdgePx must be an integer within [${KNOWLEDGE_OFFSCREEN_MIN_EDGE_PX}, ${KNOWLEDGE_VISION_MAX_EDGE_PX}]`)
  }
  return value
}

/** 校验并归一化 scaleImageForVision 入参(主进程 RPC 边界的唯一校验点)。 */
export function validateScaleImageInput(input: unknown): KnowledgeVisionScaleInput {
  const value = requireInputObject('scaleImageForVision', input)
  if (typeof value.imageBase64 === 'string' && value.imageBase64.length > 0 && value.imageBase64.length % 4 === 0) {
    const padding = value.imageBase64.endsWith('==') ? 2 : value.imageBase64.endsWith('=') ? 1 : 0
    validateKnowledgeImageByteLength(value.imageBase64.length / 4 * 3 - padding)
  }
  const imageBase64 = requireBase64('scaleImageForVision', value.imageBase64)
  const mimeType = value.mimeType
  if (mimeType !== 'image/png' && mimeType !== 'image/jpeg' && mimeType !== 'image/webp') {
    throw new Error('scaleImageForVision requires mimeType image/png, image/jpeg or image/webp')
  }
  const maxEdgePx = parseMaxEdgePx('scaleImageForVision', value.maxEdgePx)
  return { imageBase64, mimeType, ...(maxEdgePx === undefined ? {} : { maxEdgePx }) }
}

/** 校验并归一化 renderPdfPages 入参(1–3 页、升序不重复正整数、50 MB 上限)。 */
export function validateRenderPdfPagesInput(input: unknown): KnowledgePdfRenderInput {
  const value = requireInputObject('renderPdfPages', input)
  const pdfBase64 = requireBase64('renderPdfPages', value.pdfBase64, MAX_PDF_BASE64_LENGTH)
  const padding = pdfBase64.endsWith('==') ? 2 : pdfBase64.endsWith('=') ? 1 : 0
  if (pdfBase64.length / 4 * 3 - padding > KNOWLEDGE_OFFSCREEN_MAX_PDF_BYTES) {
    throw new Error('renderPdfPages exceeds the 50 MB source limit')
  }
  const pages = value.pages
  if (!Array.isArray(pages) || pages.length === 0 || pages.length > KNOWLEDGE_OFFSCREEN_MAX_PAGES_PER_BATCH) {
    throw new Error(`renderPdfPages requires 1 to ${KNOWLEDGE_OFFSCREEN_MAX_PAGES_PER_BATCH} pages per batch`)
  }
  let previous = 0
  for (const page of pages) {
    if (typeof page !== 'number' || !Number.isInteger(page) || page < 1 || page <= previous) {
      throw new Error('renderPdfPages requires ascending positive integer pages without duplicates')
    }
    previous = page
  }
  const maxEdgePx = parseMaxEdgePx('renderPdfPages', value.maxEdgePx)
  const timeoutMs = value.timeoutMs
  if (timeoutMs !== undefined && (typeof timeoutMs !== 'number' || !Number.isInteger(timeoutMs)
    || timeoutMs < MIN_TIMEOUT_MS || timeoutMs > KNOWLEDGE_OFFSCREEN_TIMEOUT_MS)) {
    throw new Error(`renderPdfPages timeoutMs must be an integer within [${MIN_TIMEOUT_MS}, ${KNOWLEDGE_OFFSCREEN_TIMEOUT_MS}]`)
  }
  return {
    pdfBase64,
    pages: [...pages],
    ...(maxEdgePx === undefined ? {} : { maxEdgePx }),
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
  }
}
