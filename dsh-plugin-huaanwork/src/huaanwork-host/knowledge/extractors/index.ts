/**
 * 知识库提取器分派入口（规格 §6.2 / 计划 Task 5）。
 *
 * 纯函数式分派：文本 / 代码 / 表格文本、现代 Office、文字 PDF；音视频直接
 * `skipped: 'unsupported-media'`；M2 视觉图片（`.png` / `.jpg` / `.jpeg` /
 * `.webp`）在 `visionEnabled === true` 时把已读入字节放进 `visionWork`（否则
 * 仍记 `needs-vision`），其余图片与未知后缀一律 `skipped: 'unsupported-format'`。
 * 所有分支都产出带 `extractConfigHash` 的 `ExtractedDocument`，绝不抛出。
 *
 * 本文件会被 Worker / 测试以 `.ts` 源码直接加载（Node type-stripping），
 * 因此不得使用 `enum`、构造器参数属性或 `namespace`；纯类型导入必须写
 * `import type`，相对导入保留 `.ts` 后缀。
 */

import { MAX_DOC_TEXT_BYTES, toIndependentUint8Array } from '../types.ts'
import type { ExtractedDocument, ExtractionVisionWork } from '../types.ts'
import { computeExtractConfigHash } from './extract-config.ts'
import { extractLegacyDocDocument } from './legacy-doc.ts'
import { extractLegacyPptDocument } from './legacy-ppt.ts'
import { extractLegacyXlsDocument } from './legacy-xls.ts'
import { extractOoxmlDocument } from './ooxml.ts'
import { extractPdfTextDocument } from './pdf-text.ts'
import { extractTextDocument, TEXT_EXTENSIONS } from './text.ts'

// M-10：哈希实现是零依赖叶子模块，这里仅再导出，供旧调用面使用。
export { computeExtractConfigHash } from './extract-config.ts'
export type { ExtractConfigOptions } from './extract-config.ts'
export { TEXT_EXTENSIONS } from './text.ts'

const OOXML_EXTENSIONS: ReadonlySet<string> = new Set(['.docx', '.xlsx', '.pptx'])

/** 音视频在 M1 无文字提取路径，直接跳过。 */
const AUDIO_VIDEO_EXTENSIONS: ReadonlySet<string> = new Set([
  '.mp3',
  '.mp4',
  '.m4a',
  '.m4v',
  '.wav',
  '.aac',
  '.flac',
  '.ogg',
  '.opus',
  '.mov',
  '.avi',
  '.mkv',
  '.webm',
  '.wmv',
  '.3gp',
  '.wma',
  '.aiff',
  '.aif',
])

/**
 * M2 视觉图片扩展名（规格 §6.2 表格锁定集合）：只有这四种能进入视觉转写。
 * `.gif` / `.bmp` / `.tif` / `.tiff` / `.heic` / `.heif` 在表格之外，改判
 * `unsupported-format`，不进入视觉补跑原因集。
 */
export const VISION_IMAGE_EXTENSIONS: ReadonlySet<string> = new Set(['.png', '.jpg', '.jpeg', '.webp'])

export interface ExtractFromBufferInput {
  readonly buffer: Buffer
  readonly ext: string
  /** 调用方已算好的配置指纹；缺省按当前默认配置计算。 */
  readonly extractConfigHash?: string
  /** 单文档文本字节上限，缺省 `MAX_DOC_TEXT_BYTES`。 */
  readonly maxDocTextBytes?: number
  /** 为 true 时，图片/视觉 PDF 才在返回值上附带 `visionWork`。不在此入参里截断页数。 */
  readonly visionEnabled?: boolean
  /** 测试缝：注入更小的嵌图字节上限（缺省 `MAX_VISION_WORK_EMBEDDED_BYTES`）。 */
  readonly maxVisionEmbeddedBytes?: number
}

/**
 * 顶层仍是 `ExtractedDocument` 的字段，可选附带 `visionWork`。
 * 禁止改成 `{ doc, vision }` 包装：现有提取测试都按文档字段直接读取。
 */
export type ExtractFromBufferResult = ExtractedDocument & {
  readonly visionWork?: ExtractionVisionWork
}

function normalizeExtension(ext: string): string {
  const lower = ext.trim().toLowerCase()
  if (lower === '') return ''
  return lower.startsWith('.') ? lower : `.${lower}`
}

/** 视觉图片的 `visionWork`：字节必须独立持有，Worker 才能安全转移 `ArrayBuffer`。 */
function buildVisionImageWork(ext: string, buffer: Buffer): ExtractionVisionWork | undefined {
  const imageBytes = toIndependentUint8Array(buffer)
  switch (ext) {
    case '.png':
      return { kind: 'image', ext: '.png', mimeType: 'image/png', imageBytes }
    case '.jpg':
    case '.jpeg':
      return { kind: 'image', ext, mimeType: 'image/jpeg', imageBytes }
    case '.webp':
      return { kind: 'image', ext: '.webp', mimeType: 'image/webp', imageBytes }
    default:
      return undefined
  }
}

/**
 * 按扩展名从内存缓冲提取一份文档。纯同步提取器也统一返回 Promise，便于
 * Worker 调用面保持一致；任何未预期异常都收敛为 `error` 文档，绝不 reject。
 */
export async function extractFromBuffer(input: ExtractFromBufferInput): Promise<ExtractFromBufferResult> {
  const ext = normalizeExtension(input.ext)
  const extractConfigHash = input.extractConfigHash ?? computeExtractConfigHash()
  const requestedBudget = input.maxDocTextBytes ?? MAX_DOC_TEXT_BYTES
  const maxDocTextBytes = Number.isFinite(requestedBudget)
    ? Math.max(0, Math.floor(requestedBudget))
    : MAX_DOC_TEXT_BYTES
  const format = ext.replace(/^\./u, '')
  const base = { format, extractConfigHash }

  try {
    if (TEXT_EXTENSIONS.has(ext)) {
      return extractTextDocument({ buffer: input.buffer, ext, extractConfigHash, maxDocTextBytes })
    }
    if (OOXML_EXTENSIONS.has(ext)) {
      return extractOoxmlDocument({ buffer: input.buffer, ext, extractConfigHash, maxDocTextBytes })
    }
    if (ext === '.pdf') {
      return await extractPdfTextDocument({
        buffer: input.buffer,
        extractConfigHash,
        maxDocTextBytes,
        ...(input.visionEnabled === undefined ? {} : { visionEnabled: input.visionEnabled }),
        ...(input.maxVisionEmbeddedBytes === undefined ? {} : { maxVisionEmbeddedBytes: input.maxVisionEmbeddedBytes }),
      })
    }
    if (ext === '.doc') {
      return extractLegacyDocDocument({ buffer: input.buffer, extractConfigHash, maxDocTextBytes })
    }
    if (ext === '.xls') {
      return extractLegacyXlsDocument({ buffer: input.buffer, extractConfigHash, maxDocTextBytes })
    }
    if (ext === '.ppt') {
      return extractLegacyPptDocument({ buffer: input.buffer, extractConfigHash, maxDocTextBytes })
    }
  } catch {
    return {
      ...base,
      extractMode: 'none',
      status: 'error',
      statusReason: 'extract-failed',
      sections: [],
    }
  }
  if (AUDIO_VIDEO_EXTENSIONS.has(ext)) {
    return {
      ...base,
      extractMode: 'none',
      status: 'skipped',
      statusReason: 'unsupported-media',
      sections: [],
    }
  }
  if (VISION_IMAGE_EXTENSIONS.has(ext)) {
    let imageWork: ExtractionVisionWork | undefined
    if (input.visionEnabled === true) {
      try {
        imageWork = buildVisionImageWork(ext, input.buffer)
      } catch {
        // 字节独立化失败（如极端内存压力）时不带 visionWork 落回 needs-vision。
        imageWork = undefined
      }
    }
    return {
      ...base,
      extractMode: 'vision',
      status: 'skipped',
      statusReason: 'needs-vision',
      sections: [],
      ...(imageWork === undefined ? {} : { visionWork: imageWork }),
    }
  }
  return {
    ...base,
    extractMode: 'none',
    status: 'skipped',
    statusReason: 'unsupported-format',
    sections: [],
  }
}

export { extractTextDocument, extractOoxmlDocument, extractPdfTextDocument }
export { extractLegacyDocDocument, extractLegacyXlsDocument, extractLegacyPptDocument }
export { LEGACY_OFFICE_STATUS_REASONS } from './ole2-preflight.ts'
export type { LegacyOfficeStatusReason } from './ole2-preflight.ts'
export type { LegacyOfficeExtractionInput } from './legacy-doc.ts'
export type { TextExtractionInput } from './text.ts'
export type { OoxmlExtractionInput } from './ooxml.ts'
export type { PdfTextExtractionInput } from './pdf-text.ts'
