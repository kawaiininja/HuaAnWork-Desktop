/**
 * 知识库共享类型与硬上限（规格 §7 / 计划 Task 1）。
 *
 * 本目录的模块会被 Worker 入口以 `.ts` 源码形式直接加载（Vitest / Node
 * type-stripping），因此这里只允许可擦除的 TypeScript 语法：不得使用
 * `enum`、构造器参数属性与 `namespace`，纯类型导入必须写 `import type`。
 */

export const MAX_KNOWLEDGE_BASES = 20
export const MAX_FILES_PER_KB = 2_000
export const MAX_FILE_BYTES = 50 * 1024 * 1024
export const MAX_DOC_TEXT_BYTES = 10 * 1024 * 1024
export const MAX_CHUNKS_PER_DOC = 500
export const MAX_CHUNKS_PER_KB = 50_000
export const MAX_ZIP_TOTAL_BYTES = 50 * 1024 * 1024
export const MAX_ZIP_ENTRY_BYTES = 20 * 1024 * 1024
export const MAX_ZIP_ENTRIES = 2_000
export const MAX_WIKI_FILE_BYTES = 256 * 1024
export const MAX_WIKI_TOTAL_BYTES = 50 * 1024 * 1024
export const MAX_VISION_PDF_PAGES = 50
/**
 * 单份文档 `visionWork` 嵌图字节硬上限（超出回退离屏渲染，不撑爆 256 MB Worker）。
 * `extraction-pool.ts` 以同名再导出，提取器侧经本叶子模块共享同一数值。
 */
export const MAX_VISION_WORK_EMBEDDED_BYTES = 32 * 1024 * 1024
export const EXTRACTOR_PIPELINE_VERSION = 'm2-v1'

/**
 * 把视图安全转为**独立持有**的 `Uint8Array`（`Transferable` 转移前的必经步骤）：
 * 仅当视图独占整个 `ArrayBuffer`（`byteOffset === 0` 且长度一致）时原样返回，
 * 否则复制一份，避免转移时把更大的共享池或别处的子视图整体 detach。
 * 注意 `Buffer#slice` 会返回视图而不是副本，这里用 `Uint8Array.from`。
 */
export function toIndependentUint8Array(bytes: Uint8Array): Uint8Array {
  if (bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength) return bytes
  return Uint8Array.from(bytes)
}

export interface KnowledgeBaseRecord {
  readonly id: string
  readonly name: string
  readonly sourceDir: string
  readonly autoOrganize: boolean
  readonly watchPaused: boolean
  readonly createdAt: string
}

/**
 * 整理槽四个相位（M1-2 Task 5 / 规格 §8.3）。
 *
 * 与 `KnowledgePhase` 的四个同名值保持字面一致；Host/SyncEngine 的窄接口只用本类型，
 * 避免把同步相位误当成整理相位写入或清除。
 */
export type KnowledgeOrganizerPhase =
  | 'waiting-turn-slot'
  | 'organizing'
  | 'blocked-no-model'
  | 'blocked-network'

export type KnowledgePhase =
  | 'watching'
  | 'syncing'
  | 'rebuilding'
  | 'watch-paused'
  | 'watch-failed'
  | 'source-unavailable'
  | 'index-error'
  | 'wiki-reset-pending'
  | 'waiting-turn-slot'
  | 'organizing'
  | 'blocked-no-model'
  | 'blocked-network'
  | 'quarantined-errors'

export type KnowledgeErrorCode =
  | 'knowledge-base-not-found'
  | 'knowledge-base-busy'
  | 'knowledge-base-deleting'
  | 'knowledge-base-limit-reached'
  | 'source-unavailable'
  | 'wiki-reset-pending'
  | 'index-error'
  | 'rebuild-failed'
  | 'invalid-source-dir'
  /** 未开启视觉转写时 `knowledge.retrySkipped` 的固定拒绝码（HTTP 409）。 */
  | 'knowledge-vision-disabled'

export type KnowledgeEventLevel = 'info' | 'warn' | 'error'

export type KnowledgeEventKind =
  | 'sync_started'
  | 'sync_completed'
  | 'file_indexed'
  | 'file_renamed'
  | 'file_deleted'
  | 'file_skipped'
  | 'file_error'
  | 'source_rebound'
  | 'rebuild_completed'
  | 'rebuild_failed'
  | 'wiki_reset_failed'
  | 'organize_started'
  | 'organize_completed'
  | 'organize_failed'
  | 'organize_cancelled'
  | 'source_unavailable'
  | 'source_restored'
  | 'watch_failed'
  | 'cloud_probe_unavailable'

export interface KnowledgeEventRecord {
  readonly id: string
  readonly at: string
  readonly kind: KnowledgeEventKind
  readonly level: KnowledgeEventLevel
  readonly summary: string
  readonly detail?: string
  readonly relPath?: string
  readonly count?: number
}

export type ChunkLocator =
  | { readonly kind: 'line'; readonly startLine: number; readonly endLine: number }
  | { readonly kind: 'section'; readonly section: string }
  | { readonly kind: 'sheet'; readonly sheet: string; readonly rowStart: number; readonly rowEnd: number }
  | { readonly kind: 'slide'; readonly slide: number }
  | { readonly kind: 'page'; readonly page: number; readonly mode: 'text' | 'vision' }
  | { readonly kind: 'image' }
  | { readonly kind: 'file' }

export interface ExtractedSection {
  readonly headingPath: string
  readonly locator: ChunkLocator
  readonly text: string
  readonly headerRow?: string
}

export interface ExtractedDocument {
  readonly format: string
  readonly extractMode: 'text' | 'vision' | 'mixed' | 'none'
  readonly extractConfigHash: string
  readonly status: 'indexed' | 'partial' | 'skipped' | 'error'
  readonly statusReason?: string
  readonly sections: readonly ExtractedSection[]
  readonly totalPages?: number
  readonly parsedPages?: number
}

/** 从 PDF 中优先直取的整页嵌图（当前只产出无损 PNG，JPEG 留给未来 DCT 直通）。 */
export interface PdfVisionEmbeddedImage {
  readonly bytes: Uint8Array
  readonly mimeType: 'image/png' | 'image/jpeg'
}

/** 单个视觉页候选：`embeddedImage` 缺省表示需由主进程 `renderPdfPages` 离屏渲染。 */
export interface PdfVisionCandidate {
  readonly page: number
  /** 优先抽取出的整页主嵌图（如存在）；缺省表示需走主进程 `renderPdfPages`。 */
  readonly embeddedImage?: PdfVisionEmbeddedImage
}

/**
 * Extraction Worker 交给 Host 视觉流水线的原始素材（M2-2 Task 4 → Task 5）。
 * 只承载字节与页坐标；转写、截断与状态映射由 `vision.ts` 负责。
 */
export type ExtractionVisionWork =
  | {
      readonly kind: 'image'
      readonly ext: '.png' | '.jpg' | '.jpeg' | '.webp'
      readonly mimeType: 'image/png' | 'image/jpeg' | 'image/webp'
      readonly imageBytes: Uint8Array
    }
  | {
      readonly kind: 'pdf'
      readonly totalPages: number
      readonly textSections: readonly ExtractedSection[]
      readonly textTruncated: boolean
      readonly visionPages: readonly PdfVisionCandidate[]
      /** 仅当存在未提取到整页嵌图的页且 `visionEnabled === true` 时才随消息返回 PDF 原字节，减少跨线程复制。 */
      readonly pdfBytes?: Uint8Array
    }

export interface ChunkDraft {
  readonly ordinal: number
  readonly headingPath: string
  readonly locator: ChunkLocator
  readonly content: string
  readonly tokenized: string
  readonly charCount: number
}

export interface UpsertDocumentInput {
  readonly relPath: string
  readonly normPath: string
  readonly sha256: string
  readonly size: number
  readonly mtimeMs: number
  readonly format: string
  readonly extractMode: 'text' | 'vision' | 'mixed' | 'none'
  readonly extractConfigHash: string
  readonly status: 'indexed' | 'partial' | 'skipped' | 'error'
  readonly statusReason?: string
  readonly chunks: readonly ChunkDraft[]
  /** PDF 总页数（其它格式为 `undefined`，落库为 NULL）。 */
  readonly totalPages?: number
  /** PDF 已解析页数（视觉截断时小于总页数；其它格式为 `undefined`）。 */
  readonly parsedPages?: number
}

export interface DocumentRecordSummary {
  readonly docId: string
  readonly relPath: string
  readonly normPath: string
  readonly sha256: string
  readonly size: number
  readonly mtimeMs: number
  readonly format: string
  readonly extractMode: 'text' | 'vision' | 'mixed' | 'none'
  readonly extractConfigHash: string
  readonly status: 'indexed' | 'partial' | 'skipped' | 'error'
  readonly statusReason: string | null
  readonly wikiNotePath: string | null
  readonly organizedSha256: string | null
  readonly organizeAttempts: number
  readonly organizeRetryAfter: number | null
  readonly lastOrganizeError: string | null
  readonly updatedAt: number
  readonly chunkCount: number
  /** 可空页数列（schema v2）；非 PDF 或旧行为 NULL。 */
  readonly totalPages: number | null
  readonly parsedPages: number | null
}

/** Wiki 树节点（`knowledge.wikiTree`）：`displayName` 绝不用 `docId` 顶替文档名。 */
export interface KnowledgeWikiTreeNode {
  readonly name: string
  readonly displayName: string
  /** 相对 `wiki/` 根的 POSIX 路径。 */
  readonly relPath: string
  readonly isDir: boolean
  readonly children?: readonly KnowledgeWikiTreeNode[]
}

/** Wiki 树读取结果：reset pending 与已删库显式拒绝，不返回半棵树。 */
export type KnowledgeWikiTreeResult =
  | { readonly status: 'ok'; readonly nodes: readonly KnowledgeWikiTreeNode[] }
  | { readonly status: 'wiki-reset-pending' }
  | { readonly status: 'kb-removed' }

export interface ListDocsFilter {
  readonly status?: 'indexed' | 'partial' | 'skipped' | 'error'
  readonly organizeState?: 'pending' | 'organized' | 'failed'
  readonly pathQuery?: string
  /** 默认 50，硬上限 200（规格 §7.2）。 */
  readonly limit?: number
  readonly offset?: number
}

export interface ListDocsResult {
  readonly total: number
  readonly docs: readonly DocumentRecordSummary[]
}

export interface ChunkWindowItem {
  readonly chunkId: string
  readonly ordinal: number
  readonly headingPath: string
  readonly locator: ChunkLocator
  readonly content: string
}

export type GetChunkResult =
  | {
      readonly status: 'ok'
      readonly kbId: string
      readonly kbName: string
      readonly docId: string
      readonly relPath: string
      readonly sha256: string
      readonly extractConfigHash: string
      readonly stale: boolean
      readonly sourceUnavailable: boolean
      readonly targetOrdinal: number
      readonly chunks: readonly ChunkWindowItem[]
    }
  | {
      readonly status: 'kb-removed' | 'chunk-missing' | 'version-mismatch'
      readonly kbId: string
      readonly docId: string
      readonly currentSha256?: string
      readonly currentExtractConfigHash?: string
    }

export interface KnowledgeBaseStats {
  readonly totalDocs: number
  readonly indexedDocs: number
  readonly partialDocs: number
  readonly skippedDocs: number
  readonly errorDocs: number
  readonly pendingOrganizeDocs: number
  readonly failedOrganizeDocs: number
  readonly totalChunks: number
  /**
   * 视觉补跑候选数（M2-2 R-1 选 B）：只计六种视觉原因，且仅当视觉转写已开启。
   * 存储层与 `ZERO_STATS` 恒填 `>= 0` 的整数；旧测试桩可省略。
   */
  readonly retryableSkippedDocs?: number
}

export interface KnowledgeBaseSummary extends KnowledgeBaseRecord {
  readonly phase: KnowledgePhase
  readonly stats: KnowledgeBaseStats
  readonly lastSyncedAt?: string
  readonly lastError?: string
  readonly syncingProgress?: { readonly completed: number; readonly total: number }
  /** 视觉补跑权威在途标记（D-I2）：受理/准备到 finally 释放期间为 true。 */
  readonly retryingSkipped?: boolean
}

export interface OrganizeTombstoneRecord {
  readonly docId: string
  readonly relPath: string
  readonly wikiNotePath: string | null
  readonly deletedAt: number
}

export interface PendingOrganizeItem {
  readonly docId: string
  readonly relPath: string
  readonly sha256: string
  readonly wikiNotePath: string | null
  readonly charCount: number
}

/** `user-stop` 解闩所用的权威工作项：不受 retry 到期、批量或字节预算影响。 */
export type PendingOrganizeSignatureItem = Pick<PendingOrganizeItem, 'docId' | 'sha256'>

export interface PendingOrganizeBatch {
  readonly docs: readonly PendingOrganizeItem[]
  readonly tombstones: readonly OrganizeTombstoneRecord[]
}

/** 同一次 peek 同时返回开批窗口与完整解闩签名，避免跨请求时序与快照漂移。 */
export interface PendingOrganizePeek extends PendingOrganizeBatch {
  readonly signatureDocs: readonly PendingOrganizeSignatureItem[]
}
