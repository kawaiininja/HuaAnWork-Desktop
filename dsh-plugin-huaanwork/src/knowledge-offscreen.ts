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

/** 视觉输入长边上限(px):缩放为 JPEG 后再交给视觉模型。 */
export const KNOWLEDGE_VISION_MAX_EDGE_PX = 1_568
/** 单次离屏渲染的页数上限;Host 侧按 1–3 页/批调用。 */
export const KNOWLEDGE_OFFSCREEN_MAX_PAGES_PER_BATCH = 3
/** 单次 renderPdfPages 的渲染预算;RPC 侧放宽到 35 s,让清理先于超时失败。 */
export const KNOWLEDGE_OFFSCREEN_TIMEOUT_MS = 30_000
/** 源 PDF 文件上限(50 MB);base64 上界约 67 MB,Host→主进程一次整包传入。 */
export const KNOWLEDGE_OFFSCREEN_MAX_PDF_BYTES = 50 * 1024 * 1024
/** Logical RGBA decode budget per image, not a whole-process RSS guarantee. */
export const KNOWLEDGE_OFFSCREEN_MAX_DECODED_BYTES = 128 * 1024 * 1024

/** pdfjs 6.5 marks a failed operator stream lastChunk and resolves the public
 * getOperatorList promise BEFORE rejecting it. Require an actual final chunk,
 * not the synthetic completion flag, so strict decoder failures cannot appear
 * as blank or partially rendered success. This adapter is for a fresh page's
 * first operator-list read; a missing/changed internal seam fails closed. */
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

const BASE64_PATTERN = /^[A-Za-z0-9+/]*={0,2}$/u
/** 50 MB 源文件对应的 base64 字符上界(4 * ceil(bytes / 3))。 */
const MAX_PDF_BASE64_LENGTH = Math.ceil(KNOWLEDGE_OFFSCREEN_MAX_PDF_BYTES / 3) * 4
const MIN_EDGE_PX = 64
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
    // Electron 的 webRequest 没有注销 API;为保持该非持久 partition fail-closed,
    // 不恢复放行监听,只解绑随窗口销毁的导航监听。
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

function requireInputObject(method: string, value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`${method} requires an input object`)
  }
  return value as Record<string, unknown>
}

function requireBase64(method: string, value: unknown, maxLength?: number): string {
  if (typeof value !== 'string' || value.length === 0 || value.length % 4 !== 0 || !BASE64_PATTERN.test(value)) {
    throw new Error(`${method} requires base64 content`)
  }
  if (maxLength !== undefined && value.length > maxLength) {
    throw new Error(`${method} exceeds the 50 MB source limit`)
  }
  return value
}

/** 可选长边钳制:缺省保持缺省;越界(非整数、< 64 或 > 1,568)明确拒绝。 */
function parseMaxEdgePx(method: string, value: unknown): number | undefined {
  if (value === undefined) return undefined
  if (typeof value !== 'number' || !Number.isInteger(value) || value < MIN_EDGE_PX || value > KNOWLEDGE_VISION_MAX_EDGE_PX) {
    throw new Error(`${method} maxEdgePx must be an integer within [${MIN_EDGE_PX}, ${KNOWLEDGE_VISION_MAX_EDGE_PX}]`)
  }
  return value
}

/** 校验并归一化 scaleImageForVision 入参(主进程 RPC 边界的唯一校验点)。 */
export function validateScaleImageInput(input: unknown): KnowledgeVisionScaleInput {
  const value = requireInputObject('scaleImageForVision', input)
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
