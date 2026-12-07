/**
 * 知识库 Host 门面（规格 §5.2 / §6 / §7 / §10 / §11.1；计划 Task 7）。
 *
 * 本门面只做编排：注册表原子读写、0 库惰性启动、20 库上限、命中 `stale` /
 * `sourceUnavailable` 的实时 `stat` 组合，以及 ≤ 1 秒的并行退场。所有同步状态机
 * 都在 Task 6 `sync-engine` 内（`startKb` / `stopKb` / `shutdownKbForDelete` /
 * `pauseWatch` / `resumeWatch` / `syncNow` / `rebindSourceDir` / `rebuildIndex` /
 * `acquireLifecycleLock`），本文件绝不复制停机序列或重建状态机。
 *
 * 惰性启动：`start()` 只读取 `knowledge-bases.json`；注册表为空时不创建
 * Storage Worker 或 Extraction Worker 线程，`dispose()` 因此立即完成。
 *
 * 本文件会在 Host 线程以 `.ts` 源码/构建产物两种形态加载，保持可擦除
 * TypeScript 语法；纯类型导入必须写 `import type`，相对导入保留 `.ts` 后缀。
 */

import { R_OK } from 'node:constants'
import { randomUUID } from 'node:crypto'
import { access, mkdir, readdir, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'

import { maskSecrets } from '../../mask-secrets.ts'
import type { TestEmbeddingResult } from '../../client-huaanwork/rpc-types.ts'
import type { KnowledgeNativeCapability } from '../../runtime.ts'
import { emptySettings } from '../settings.ts'
import type { AppSettings } from '../settings.ts'
import { createEmbeddingBackfillController, embedQuery, testEmbeddingEndpoint } from './embedder.ts'
import type {
  EmbeddingBackfillController,
  EmbeddingBackfillTarget,
  ResolvedEmbeddingConfig,
  TestEmbeddingOutcome,
} from './embedder.ts'
import { normalizeEmbeddingBaseUrl } from './embedding-math.ts'
import { appendKnowledgeEvent, readKnowledgeEvents } from './events.ts'
import type { KnowledgeEventFilter } from './events.ts'
import {
  createExtractionPool,
  EXTRACTION_POOL_DISPOSE_BUDGET_MS,
} from './extraction-pool.ts'
import type { ExtractionPool } from './extraction-pool.ts'
import { validateSourceDir } from './paths.ts'
import { fuseSingleKbRrf, mergeMultiKbResults, rerankSingleKbCandidates } from './ranker.ts'
import type { RankedKbCandidate, SingleKbCandidate } from './ranker.ts'
import { readKnowledgeBases, writeKnowledgeBases } from './registry.ts'
import { createKnowledgeStorageClient } from './storage-client.ts'
import type { KnowledgeStorageClient } from './storage-client.ts'
import type { EmbeddingCoverageState } from './storage-protocol.ts'
import { createKnowledgeSyncEngine, KnowledgeSyncError } from './sync-engine.ts'
import type { KnowledgeExtractContext, KnowledgeSyncEngine, SyncWatchFactory } from './sync-engine.ts'
import { createKnowledgeVisionTranscriber } from './vision.ts'
import type { VisionTranscriber } from './vision.ts'
import { computeSettingsExtractConfigHash, resolveVisionModel } from './vision-config.ts'
import { MAX_KNOWLEDGE_BASES, MAX_VISION_PDF_PAGES } from './types.ts'
import type {
  ChunkLocator,
  ChunkWindowItem,
  DocumentRecordSummary,
  GetChunkResult,
  KnowledgeBaseRecord,
  KnowledgeBaseStats,
  KnowledgeBaseSummary,
  KnowledgeEventRecord,
  KnowledgeOrganizerPhase,
  KnowledgeWikiTreeNode,
  KnowledgeWikiTreeResult,
  ListDocsFilter,
  ListDocsResult,
  PendingOrganizeBatch,
  PendingOrganizePeek,
} from './types.ts'
import { readWikiFileAt } from './wiki-read.ts'
import { neutralKnowledgeRootPath, neutralKnowledgeWikiRootPath } from '../workspace-state.ts'

/** 退场外层兜底：单库停机 + 存储关库 + Worker terminate 必须在 1,000 ms 内落定。 */
export const DEFAULT_KNOWLEDGE_DISPOSE_BUDGET_MS = 950
/** Storage Worker 优雅关库预算（控制器裁决 M-18：800 ms）。 */
const STORAGE_DISPOSE_BUDGET_MS = 800
/** `getChunk` 缺省窗口半径（目标 ordinal 前后各取 1 片；M1-3 口径）。 */
const DEFAULT_GET_CHUNK_WINDOW = 1
/** 单库检索召回上限（服务端重排前，规格 §7.2 Top-60）。 */
const SEARCH_FTS_LIMIT = 60
/** 单库重排/融合的 Top-30（规格 §7.2）。 */
const SEARCH_RERANK_LIMIT = 30
/** 单库向量扫描 Top-30（与 FTS Top-30 做 RRF 融合）。 */
const SEARCH_VECTOR_LIMIT = 30
/** 混合检索启用阈值（M2-3 规格 §7.2）：有效切片覆盖率 ≥ 95% 才做向量臂。 */
const EMBEDDING_COVERAGE_THRESHOLD = 0.95
/** 搜索建议摘录长度（字符）。 */
const SEARCH_EXCERPT_MAX_CHARS = 200
/** `knowledge/changed` 的按库合并窗口：窗口内多次提交只发一帧最新摘要。 */
const CHANGED_COALESCE_MS = 200
/** wiki 树最大递归深度（正常结构 `INDEX.md` + `docs/` + `topics/` 只有 2 层）。 */
const WIKI_TREE_MAX_DEPTH = 4
/** 未知 `docId` 的 Wiki 卡片显示名：绝不把 uuid 当标题。 */
const UNKNOWN_WIKI_DOC_DISPLAY_NAME = '未登记文档'

const ZERO_STATS: KnowledgeBaseStats = {
  totalDocs: 0,
  indexedDocs: 0,
  partialDocs: 0,
  skippedDocs: 0,
  errorDocs: 0,
  pendingOrganizeDocs: 0,
  failedOrganizeDocs: 0,
  totalChunks: 0,
  retryableSkippedDocs: 0,
}

/** 检索模式（四态混合检索 + `chunk`；M2-3 Task 4）。 */
export type KnowledgeSearchMode = 'fts' | 'fts-backfilling' | 'fts-fallback' | 'hybrid'

/** 检索结果（锁定 M1-3 引用面消费契约）。 */
export interface KnowledgeSearchHit {
  readonly kbId: string
  readonly kbName: string
  readonly docId: string
  readonly relPath: string
  readonly sha256: string
  readonly extractConfigHash: string
  readonly chunkId: string
  readonly ordinal: number
  readonly headingPath: string
  readonly locator: ChunkLocator
  readonly excerpt: string
  readonly score: number
  readonly stale: boolean
  readonly sourceUnavailable: boolean
  readonly searchMode: KnowledgeSearchMode
}

/** `kb_read_wiki` / `knowledge.wikiFile` 共用的宿主级 Wiki 文件读取结果（规格 §9.2 / §9.3）。 */
export type KnowledgeWikiFileResult =
  | {
      readonly status: 'ok'
      readonly kbId: string
      readonly kbName: string
      readonly path: string
      readonly body: string
      readonly wikiSha256: string
      readonly title?: string
      readonly sourceUnavailable: boolean
    }
  | {
      readonly status: 'version-mismatch'
      readonly kbId: string
      readonly kbName: string
      readonly path: string
      /** 当前正文指纹；绝不回传新正文，调用方回落历史摘录。 */
      readonly wikiSha256: string
      readonly sourceUnavailable: boolean
    }
  | {
      readonly status: 'file-missing' | 'file-too-large' | 'path-invalid'
      readonly kbId: string
      readonly kbName: string
      readonly path: string
      readonly sourceUnavailable: boolean
    }
  | {
      readonly status: 'wiki-reset-pending'
      readonly kbId: string
      readonly kbName: string
      readonly path: string
    }
  | { readonly status: 'kb-removed'; readonly kbId: string; readonly path: string }

export interface CreateKnowledgeHostOptions {
  readonly profileDir: string
  readonly maxKnowledgeBases?: number
  readonly disposeBudgetMs?: number
  readonly debounceMs?: number
  readonly writeStableMs?: number
  readonly reconcileIntervalMs?: number
  readonly watchFactory?: SyncWatchFactory
  readonly storageOverrideForTest?: KnowledgeStorageClient
  readonly poolOverrideForTest?: ExtractionPool
  readonly afterCommitBeforeReopenForTest?: () => void
  readonly failWikiResetOnceForTest?: () => void
  /** 视觉原生能力窄接口（主进程离屏渲染 / 图像缩放）；缺席时转写明确降级。 */
  readonly getKnowledgeNative?: () => KnowledgeNativeCapability | undefined
  /**
   * 实时设置读取（M2-2 Task 6）：提取指纹、视觉模型、`allow_network` 与页数上限
   * 全部按调用时的设置推导，绝不缓存。缺省回落 `emptySettings()`（视觉关闭）。
   * M2-3：Embedding 配置（`knowledge_embedding`）同样经本读取缝实时派生。
   */
  readonly readSettings?: () => AppSettings
  /** Embedding HTTP 测试缝（M2-3）：缺省使用全局 `fetch`；生产不注入。 */
  readonly embeddingFetch?: typeof fetch
}

/** M1-2 注入的整理钩子（本任务只负责在维护/删库/退场时回调）。 */
export interface KnowledgeOrganizerHooks {
  cancelForKb(kbId: string): Promise<void>
  cancelAll(): Promise<void>
  notifyPending?(kbId: string): void
}

/** 一批整理结算：冻结快照 + 真正推进的文档 + 真正删除的墓碑行。 */
export interface KnowledgeOrganizeBatchSettlement {
  readonly batch: PendingOrganizeBatch
  readonly organizedDocIds: readonly string[]
  readonly clearedTombstoneIds: readonly string[]
}

export interface KnowledgeHost {
  start(): Promise<void>
  list(): Promise<readonly KnowledgeBaseSummary[]>
  get(kbId: string): KnowledgeBaseSummary | undefined
  /** 注册表加载后按 id 读原始记录（路由做 `sourceDir` 边界校验用）；未知库为 `undefined`。 */
  getRecord(kbId: string): Promise<KnowledgeBaseRecord | undefined>
  create(input: { name: string; sourceDir: string; autoOrganize?: boolean }): Promise<KnowledgeBaseRecord>
  update(kbId: string, patch: { name?: string; sourceDir?: string; autoOrganize?: boolean; watchPaused?: boolean }): Promise<KnowledgeBaseRecord>
  remove(kbId: string): Promise<void>
  sync(kbId: string): Promise<void>
  rebuild(kbId: string): Promise<void>
  /**
   * 视觉补跑（M2-2 R-1 选 B）：同步段固定拒绝码校验后非阻塞受理，立即返回
   * `{ accepted: true, queuedCount }`；后台 `done` 由 host 收口（脱敏日志、
   * 摘门闩、刷新统计、解锁后通知整理、推送变更），绝不产生未处理拒绝。
   */
  retrySkipped(kbId: string): Promise<{ readonly accepted: true; readonly queuedCount: number }>
  /** 取消在途补跑（`{ cancel: true }` 路由入口）；退场与取消共用同一条收口。 */
  cancelRetrySkipped(kbId: string): Promise<void>
  /**
   * `settings.set` 变更视觉相关字段后的统一重算入口（M2-2 Task 6）：用当前设置
   * 重算统计（含 `retryableSkippedDocs`）并推力 `knowledge/changed`。
   * M2-3：同时刷新 backfiller 的配置代际并按新配置重排补跑；绝不抛错。
   */
  notifySettingsChanged(): void
  /**
   * 设置页「测试连接」（M2-3 Task 4）：只读当前 `allow_network` 走同一局域网门禁，
   * 绝不写设置；线缆隐藏内部 `modelKey`（R-2）。
   */
  testEmbedding(input: { baseUrl: string; model: string; apiKey: string }): Promise<TestEmbeddingResult>
  listDocs(kbId: string, filter?: ListDocsFilter): Promise<ListDocsResult>
  /** 按 `(kbId, docId)` 读取单条文档记录（`knowledge.reveal` 用）；不存在为 `null`。 */
  getDoc(kbId: string, docId: string): Promise<DocumentRecordSummary | null>
  /**
   * 扫描该库 `wiki/`（M1-3）：符号链接既不当作目录也不当作文件读入；
   * `docs/<docId>.md` 经数据库映射成可读 `displayName`，绝不用 uuid 当标题。
   * `wiki-reset-pending` 相位与已删库显式拒绝。
   */
  wikiTree(kbId: string): Promise<KnowledgeWikiTreeResult>
  search(input: { kbIds: readonly string[]; query: string; topK?: number }): Promise<readonly KnowledgeSearchHit[]>
  /** `window` 是半径（缺省 1，钳制 [0, 5]）；返回目标片前后各 radius 片，最多 11 片。 */
  getChunk(input: { kbId: string; docId: string; ordinal: number; window?: number; expectedSha256?: string; expectedExtractConfigHash?: string }): Promise<GetChunkResult>
  /**
   * 只读 `wiki/` 内 Markdown（M1-3 Task 3；Task 5 的 `knowledge.wikiFile` 共用）。
   * 拒绝路径穿越与符号链接；`wiki-reset-pending` 相位拒读；正文 ≤ 256 KiB。
   */
  readWikiFile(input: { kbId: string; path: string; expectedSha256?: string }): Promise<KnowledgeWikiFileResult>
  /**
   * 源目录是否不可访问：复用闭包私有 `sourceUnavailableFor`（`stat` + `access(R_OK)`），
   * 不复制第二套实现。未知库或删除中的库按不可用（fail closed）。
   */
  isSourceUnavailable(kbId: string): Promise<boolean>
  getEvents(kbId: string, opts?: { limit?: number; filter?: KnowledgeEventFilter }): Promise<readonly KnowledgeEventRecord[]>
  /**
   * 每库合并的列表变更推送（`knowledge/changed`）：短窗口内多次状态提交只送一帧
   * 最新摘要，避免 2,000 个文件的对账把 websocket 刷满。返回退订函数。
   */
  onChanged(listener: (summary: KnowledgeBaseSummary) => void): () => void
  /** 已落盘整理/同步事件的实时推送（`knowledge/event`）；不带 `sessionId`。 */
  onEvent(listener: (kbId: string, event: KnowledgeEventRecord) => void): () => void
  handleSystemResume(): Promise<void>
  onSystemResume(listener: () => void): () => void
  /** M1-2 注入：维护/删库/退场时取消该库在途整理并 await 单槽释放。 */
  setOrganizerHooks(hooks: KnowledgeOrganizerHooks): void
  /**
   * M1-3 注入：删库已提交后的 best-effort 清理钩子（如会话挂载清理），异常仅记告警不撤销删库。
   * 返回按函数身份校验的 disposer：旧 effect 的晚到退场不得摘除新 effect 注册的钩子。
   */
  setRemovalHook(hook: (kbId: string) => Promise<void>): () => void
  /** 已登记且不在删除中的知识库 id 副本；调用方 mutate 不影响 Host 注册表。 */
  getRegisteredKnowledgeBaseIds(): ReadonlySet<string>
  /** 手动整理前置校验：未知/删除/维护/recovery 相位拒绝；不检查 autoOrganize。 */
  assertOrganizeAllowed(kbId: string): void
  /** 写入四个整理相位之一；runtime 不 live、维护/删除锁或 recovery 时返回 false。 */
  setOrganizerPhase(kbId: string, phase: KnowledgeOrganizerPhase): boolean
  /** 仅当当前仍是整理相位时恢复空闲相位；绝不覆盖同步/恢复相位。 */
  clearOrganizerPhase(kbId: string): void
  /** 阶段 2 候选：自动开启库或本次手动集合中的库，排除删除/维护与两种恢复相位。 */
  listOrganizeCandidates(manualKbIds?: ReadonlySet<string>): readonly KnowledgeBaseRecord[]
  /** 同一次只读 peek 返回下一开批窗口与完整 `user-stop` 解闩签名。 */
  peekPendingOrganizeBatch(kbId: string, nowMs: number): Promise<PendingOrganizePeek>
  /** 重新查询并冻结唯一的 open 批次；已有 open 批时抛 `knowledge-base-busy`。 */
  openOrganizeBatch(kbId: string, nowMs: number): Promise<PendingOrganizeBatch>
  /** 当前冻结快照；没有 open 批时抛 `knowledge-organize-batch-not-open`。 */
  getOpenOrganizeBatch(kbId: string): PendingOrganizeBatch
  /** 原子取出并删除当前批，返回真正推进文档与真正删行的墓碑 id。 */
  closeOrganizeBatch(kbId: string): KnowledgeOrganizeBatchSettlement
  readOrganizeDoc(kbId: string, docId: string, startOrdinal: number, limit: number): Promise<readonly ChunkWindowItem[]>
  markOrganizeProcessed(kbId: string, docId: string, sha256: string): Promise<{ readonly updated: boolean }>
  clearOrganizeTombstones(kbId: string, docIds: readonly string[]): Promise<readonly string[]>
  recordOrganizeFailure(kbId: string, docId: string, sha256: string, error: string, nowMs: number): Promise<{ readonly attempts: number; readonly retryAfter: number | null }>
  resetOrganizeFailures(kbId: string, docId?: string): Promise<void>
  isWorkersRunning(): boolean
  isWatchingForTest(kbId: string): boolean
  dispose(): Promise<void>
}

/** 单库当前 open 批次：冻结快照与结算时真实推进/删行 id。 */
interface OpenOrganizeBatchState {
  readonly batch: PendingOrganizeBatch
  readonly organizedDocIds: Set<string>
  readonly clearedTombstoneIds: Set<string>
}

/** 未 open 批次时的具名错误；工具与执行器按稳定 message 前缀匹配。 */
class KnowledgeOrganizeBatchNotOpenError extends Error {
  constructor(kbId: string) {
    super(`knowledge-organize-batch-not-open: ${kbId}`)
    this.name = 'KnowledgeOrganizeBatchNotOpenError'
  }
}

/** 深拷贝后逐层冻结：open 快照不可被调用方改写。 */
function freezeBatchSnapshot<T>(value: T): T {
  if (typeof value === 'object' && value !== null) {
    for (const child of Object.values(value)) freezeBatchSnapshot(child)
    Object.freeze(value)
  }
  return value
}

function copyPendingOrganizeBatch(batch: PendingOrganizeBatch): PendingOrganizeBatch {
  return freezeBatchSnapshot({
    docs: batch.docs.map(item => ({ ...item })),
    tombstones: batch.tombstones.map(item => ({ ...item })),
  })
}

function normalizeCap(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return MAX_KNOWLEDGE_BASES
  return Math.max(0, Math.trunc(value))
}

/**
 * 创建知识库 Host 门面。构造本身零副作用（除 sync-engine 的周期计时器外）：
 * Worker 线程直到 `start()` 遇到已注册知识库或首个 API 调用才按需拉起。
 */
export function createKnowledgeHost(opts: CreateKnowledgeHostOptions): KnowledgeHost {
  const profileDir = opts.profileDir
  const maxKnowledgeBases = normalizeCap(opts.maxKnowledgeBases)
  const disposeBudgetMs = Math.max(1, Math.trunc(opts.disposeBudgetMs ?? DEFAULT_KNOWLEDGE_DISPOSE_BUDGET_MS))

  const storage: KnowledgeStorageClient = opts.storageOverrideForTest ?? createKnowledgeStorageClient()
  const pool: ExtractionPool = opts.poolOverrideForTest ?? createExtractionPool()

  const records = new Map<string, KnowledgeBaseRecord>()
  const statsCache = new Map<string, KnowledgeBaseStats>()
  const deletingIds = new Set<string>()
  const maintainingIds = new Set<string>()
  /** 每库唯一 open 批次；`open` 后冻结，`close` 原子取出并删除。 */
  const openOrganizeBatches = new Map<string, OpenOrganizeBatchState>()

  let organizerHooks: KnowledgeOrganizerHooks | undefined
  let removalHook: ((kbId: string) => Promise<void>) | undefined
  const changedListeners = new Set<(summary: KnowledgeBaseSummary) => void>()
  const eventListeners = new Set<(kbId: string, event: KnowledgeEventRecord) => void>()
  /** 合并窗口内待推送的库 id：同库多次提交只保留一帧最新摘要。 */
  const pendingChangedKbIds = new Set<string>()
  let changedTimer: NodeJS.Timeout | undefined
  let disposed = false
  let registryLoadedPromise: Promise<void> | undefined
  let startPromise: Promise<void> | undefined
  let disposePromise: Promise<void> | undefined
  /** `records` 变更代际号：用于 `update()` 前置无锁校验后的并发变更检测（M-9）。 */
  let recordsVersion = 0
  /** 注册表写入串行化：任务执行时才快照 `records`，后一次写总带上前一次的内存变更。 */
  let registryChain: Promise<unknown> = Promise.resolve()
  /** 源目录绑定与创建共享串行链：彻底杜绝并发 `create` 与 `update(sourceDir)` 互相越过父子重叠校验（I-5）。 */
  let bindingChain: Promise<unknown> = Promise.resolve()

  /** 设置读取：测试/第三方宿主未注入时回落空设置（视觉关闭，行为与 M1 一致）。 */
  const readSettings: () => AppSettings = opts.readSettings ?? (() => emptySettings())
  /** 唯一视觉转写实例：引擎三路（普通/重建/补跑）共用，内部严格串行。 */
  const visionTranscriber: VisionTranscriber = createKnowledgeVisionTranscriber({
    getKnowledgeNative: opts.getKnowledgeNative ?? (() => undefined),
  })

  /** 按当前设置推导提取上下文（实时读取，绝不缓存 hash / 视觉开关）。 */
  function currentExtractContext(): KnowledgeExtractContext {
    const settings = readSettings()
    const visionConfig = resolveVisionModel(settings)
    return {
      extractConfigHash: computeSettingsExtractConfigHash(settings),
      visionEnabled: visionConfig.enabled,
      allowNetwork: settings.allow_network === true,
      visionConfig,
      maxVisionPdfPages: MAX_VISION_PDF_PAGES,
    }
  }

  /**
   * 按当前设置派生 Embedding 端点配置（M2-3）：沿用既有 `readSettings` 读取缝，
   * 不新增平行 `getEmbeddingConfig`。测试桩可能省略 `knowledge_embedding`，
   * 这里按字段安全回落（缺省 = 停用）。
   */
  function currentEmbeddingContext(): ResolvedEmbeddingConfig {
    const settings = readSettings()
    const embedding: Partial<AppSettings['knowledge_embedding']> | undefined = settings.knowledge_embedding
    return {
      enabled: embedding?.enabled === true,
      baseUrl: typeof embedding?.base_url === 'string' ? embedding.base_url : '',
      model: typeof embedding?.model === 'string' ? embedding.model : '',
      apiKey: typeof embedding?.api_key === 'string' ? embedding.api_key : '',
      allowNetwork: settings.allow_network === true,
    }
  }

  /**
   * 可用 Embedding 配置（控制器裁决：畸形 base URL = 配置不完整）：
   * 停用、空地址/模型或无法归一的 URL 一律返回 `null`，让检索/排期/回填全体
   * 走「配置未完整」分支（零请求）。本函数绝不抛错。
   */
  function completeEmbeddingContext(): ResolvedEmbeddingConfig | null {
    let config: ResolvedEmbeddingConfig
    try {
      config = currentEmbeddingContext()
    } catch {
      return null
    }
    if (!config.enabled) return null
    if (config.baseUrl.trim() === '' || config.model.trim() === '') return null
    try {
      normalizeEmbeddingBaseUrl(config.baseUrl)
    } catch {
      return null
    }
    return config
  }

  /** 已知补跑错误码的短中文原因（绝不让原始上游文本直出摘要，R-2/去重口径）。 */
  const EMBED_FAILURE_REASONS: Readonly<Record<string, string>> = {
    'network-blocked': '网络受限',
    'invalid-response': '响应无效',
    'http-error': 'HTTP 错误',
    'storage-error': '存储错误',
    // G4-M3：与 Settings.tsx TEST_EMBEDDING_ERROR_TEXT 同口径补齐全部已知码。
    timeout: '连接超时',
    'network-error': '网络请求失败',
    'redirect-blocked': '重定向被拦截',
    'invalid-url': '接口地址无效',
  }

  /**
   * 补跑失败的可见落点（M2-3）：`file_error` 无 `relPath`、摘要
   * `向量回填失败：<脱敏原因>`；同一失败签名去重由控制器负责。
   * 落盘后与 organizer/sync-engine 同口径实时推送（G4-I2）；已退场不再外推。
   */
  async function appendEmbeddingFailure(
    kbId: string,
    failure: { readonly modelKey: string | null; readonly errorCode: string; readonly message: string },
  ): Promise<void> {
    const reason = EMBED_FAILURE_REASONS[failure.errorCode] ?? maskSecrets(failure.message)
    const record = await appendKnowledgeEvent(neutralKnowledgeRootPath(profileDir, kbId), {
      kind: 'file_error',
      level: 'error',
      summary: `向量回填失败：${maskSecrets(reason)}`,
      detail: `${failure.errorCode}: ${maskSecrets(failure.message)}`,
    })
    if (!disposed) notifyEvent(kbId, record)
  }

  /** 唯一后台向量补跑控制器（全局并发 1；配置实时读取，端点身份变化即换代）。 */
  const backfiller: EmbeddingBackfillController = createEmbeddingBackfillController({
    getConfig: currentEmbeddingContext,
    resolveState: (kbId, baseUrl, model, dims) => storage.resolveEmbeddingModelState(kbId, baseUrl, model, dims),
    listMissing: (kbId, modelKey, limit) => storage.listChunksMissingEmbedding(kbId, modelKey, limit),
    putBatch: (kbId, items) => storage.putEmbeddingsBatch(kbId, items),
    appendFailure: appendEmbeddingFailure,
    ...(opts.embeddingFetch === undefined ? {} : { fetchImpl: opts.embeddingFetch }),
  })

  /**
   * 唯一 Embedding 补跑排期入口（`onIndexCommitted` / `notifySettingsChanged` /
   * 检索 / 维护补偿共用）。门闩在调用时实时求值：已打开、非 deleting/maintaining、
   * 非 `wiki-reset-pending`/`index-error`、`enabled=true` 且配置完整。绝不抛错
   * （排期异常不得穿出搜索或设置写入）。
   */
  function scheduleEmbedding(kbId: string, target?: EmbeddingBackfillTarget): void {
    try {
      if (disposed) return
      if (records.get(kbId) === undefined || deletingIds.has(kbId) || maintainingIds.has(kbId)) return
      const state = engine.getState(kbId)
      if (state === undefined) return
      if (state.phase === 'wiki-reset-pending' || state.phase === 'index-error') return
      if (completeEmbeddingContext() === null) return
      if (target === undefined) backfiller.scheduleKb(kbId)
      else backfiller.scheduleKb(kbId, target)
    } catch (error) {
      console.warn(`[knowledge] embedding schedule failed for ${kbId}: ${maskSecrets(String(error))}`)
    }
  }

  const engine: KnowledgeSyncEngine = createKnowledgeSyncEngine({
    profileDir,
    storage,
    pool,
    getExtractContext: currentExtractContext,
    visionTranscriber,
    // 控制器裁决 M-4：整理取消也委托引擎停机序列；钩子可在 start 前后注入。
    cancelOrganizerForKb: async (kbId: string) => {
      await organizerHooks?.cancelForKb(kbId)
    },
    // M2-3：维护/重建/补跑的共享停机序列在替换切片前先排空向量补跑。
    quiesceEmbeddingForKb: (kbId: string) => backfiller.cancelAndDrainKb(kbId),
    // 阶段 1 提交后统一通知整理排期；钩子未注入时保持无副作用（Host 可独立使用）。
    onIndexCommitted: (kbId: string) => {
      notifyOrganizerPending(kbId)
      // 对账提交点是对外推送的唯一时机：批次内多次文件写入合并成一帧。
      notifyChanged(kbId)
      // M2-3：对账提交产生的新切片按覆盖率排期补跑（门闩见 scheduleEmbedding）。
      scheduleEmbedding(kbId)
    },
    onStateChanged: (kbId: string) => {
      notifyChanged(kbId)
    },
    onEventCommitted: (kbId: string, event: KnowledgeEventRecord) => {
      notifyEvent(kbId, event)
    },
    ...(opts.debounceMs === undefined ? {} : { debounceMs: opts.debounceMs }),
    ...(opts.writeStableMs === undefined ? {} : { writeStableMs: opts.writeStableMs }),
    ...(opts.reconcileIntervalMs === undefined ? {} : { reconcileIntervalMs: opts.reconcileIntervalMs }),
    ...(opts.watchFactory === undefined ? {} : { watchFactory: opts.watchFactory }),
    ...(opts.afterCommitBeforeReopenForTest === undefined
      ? {}
      : { afterCommitBeforeReopenForTest: opts.afterCommitBeforeReopenForTest }),
    ...(opts.failWikiResetOnceForTest === undefined
      ? {}
      : { failWikiResetOnceForTest: opts.failWikiResetOnceForTest }),
  })

  function assertNotDisposed(): void {
    if (disposed) {
      throw new KnowledgeSyncError('knowledge-base-busy', 'knowledge host is disposed')
    }
  }

  function serializeBinding<T>(task: () => Promise<T>): Promise<T> {
    const run = bindingChain.then(task, task)
    bindingChain = run.then(() => undefined, () => undefined)
    return run
  }

  async function waitRegistryLoaded(): Promise<void> {
    if (registryLoadedPromise !== undefined) await registryLoadedPromise
  }

  function requireRecord(kbId: string): KnowledgeBaseRecord {
    const record = records.get(kbId)
    if (record === undefined) {
      throw new KnowledgeSyncError('knowledge-base-not-found', `knowledge base ${kbId} is not registered`)
    }
    return record
  }

  function assertNotDeleting(kbId: string): void {
    if (deletingIds.has(kbId)) {
      throw new KnowledgeSyncError('knowledge-base-deleting', `knowledge base ${kbId} is being deleted`)
    }
  }

  function assertNotMaintaining(kbId: string): void {
    if (maintainingIds.has(kbId)) {
      throw new KnowledgeSyncError('knowledge-base-busy', `knowledge base ${kbId} is under maintenance`)
    }
  }

  /** 原子写回 `knowledge-bases.json`：执行时快照内存记录，按宿主队列串行。 */
  function persistRegistry(): Promise<void> {
    const run = registryChain.then(
      () => writeKnowledgeBases(profileDir, [...records.values()]),
      () => writeKnowledgeBases(profileDir, [...records.values()]),
    )
    registryChain = run.catch(() => undefined)
    return run
  }

  /**
   * 在 `registryChain` 串行槽内变更内存并原子落盘；若落盘失败则立刻在槽内回滚内存，
   * 杜绝并发写将未提交记录刷盘，也避免失败路径需要二次写盘回滚。
   */
  function commitRegistryChange(mutate: () => void, rollback: () => void): Promise<void> {
    const step = async (): Promise<void> => {
      assertNotDisposed()
      mutate()
      try {
        await writeKnowledgeBases(profileDir, [...records.values()])
      } catch (error) {
        rollback()
        throw error
      }
    }
    const run = registryChain.then(step, step)
    registryChain = run.catch(() => undefined)
    return run
  }

  /**
   * 列表摘要：`phase` 只把常态空闲 `watching` 派生为 `quarantined-errors`
   * （且 `stats.failedOrganizeDocs > 0`），绝不覆写任何同步/恢复/整理相位。
   * `syncingProgress` 只在 `syncing` / `rebuilding` 时出现，空闲时省略；
   * 整理进度按 M-1 裁定不输出总批数分母，由 `phase === 'organizing'` 与 `stats.pendingOrganizeDocs` 承载。
   */
  function composeSummary(record: KnowledgeBaseRecord): KnowledgeBaseSummary {
    const state = engine.getState(record.id)
    const stats = statsCache.get(record.id) ?? ZERO_STATS
    const basePhase = state?.phase ?? (record.watchPaused ? 'watch-paused' : 'watching')
    const phase = basePhase === 'watching' && stats.failedOrganizeDocs > 0
      ? 'quarantined-errors'
      : basePhase
    return {
      ...record,
      phase,
      stats,
      ...(state?.lastSyncedAt === undefined ? {} : { lastSyncedAt: state.lastSyncedAt }),
      ...(state?.lastError === undefined ? {} : { lastError: state.lastError }),
      ...(state?.progress === undefined || (basePhase !== 'syncing' && basePhase !== 'rebuilding')
        ? {}
        : { syncingProgress: { completed: state.progress.completed, total: state.progress.total } }),
      ...(state?.retryingSkipped === true ? { retryingSkipped: true } : {}),
    }
  }

  /** 合并窗口后按库发一帧最新摘要；退场后的晚到提交不再推送。 */
  async function flushChanged(): Promise<void> {
    changedTimer = undefined
    const kbIds = [...pendingChangedKbIds]
    pendingChangedKbIds.clear()
    for (const kbId of kbIds) {
      const record = records.get(kbId)
      if (record === undefined || deletingIds.has(kbId)) continue
      // 推送帧必须带该次提交后的真实计数：统计失败时退回缓存，不抛给定时器。
      await refreshStats(kbId)
      const summary = composeSummary(record)
      for (const listener of [...changedListeners]) {
        try {
          listener(summary)
        } catch (error) {
          console.warn(`[knowledge] changed listener failed for ${kbId}: ${String(error)}`)
        }
      }
    }
  }

  function notifyChanged(kbId: string): void {
    if (changedListeners.size === 0) return
    pendingChangedKbIds.add(kbId)
    if (changedTimer !== undefined) return
    changedTimer = setTimeout(() => {
      void flushChanged().catch((error: unknown) => {
        console.warn(`[knowledge] changed flush failed: ${String(error)}`)
      })
    }, CHANGED_COALESCE_MS)
    changedTimer.unref?.()
  }

  function notifyEvent(kbId: string, event: KnowledgeEventRecord): void {
    for (const listener of [...eventListeners]) {
      try {
        listener(kbId, event)
      } catch (error) {
        console.warn(`[knowledge] event listener failed for ${kbId}: ${String(error)}`)
      }
    }
  }

  function onChanged(listener: (summary: KnowledgeBaseSummary) => void): () => void {
    changedListeners.add(listener)
    return () => {
      changedListeners.delete(listener)
    }
  }

  function onEvent(listener: (kbId: string, event: KnowledgeEventRecord) => void): () => void {
    eventListeners.add(listener)
    return () => {
      eventListeners.delete(listener)
    }
  }

  async function refreshStats(kbId: string): Promise<KnowledgeBaseStats> {
    try {
      const ctx = currentExtractContext()
      const stats = await storage.getStats(kbId, {
        currentExtractConfigHash: ctx.extractConfigHash,
        visionEnabled: ctx.visionEnabled,
      })
      statsCache.set(kbId, stats)
      return stats
    } catch {
      const cached = statsCache.get(kbId) ?? ZERO_STATS
      return cached
    }
  }

  /**
   * `settings.set` 变更视觉/Embedding 相关字段后的统一入口：按当前设置重算每库
   * 统计并推 `knowledge/changed`，同时换代 backfiller 配置并按新配置重排补跑。
   * 异常只告警，绝不影响设置写入结果，也绝不让畸形 URL 的 throw 逃逸。
   */
  function notifySettingsChanged(): void {
    if (disposed) return
    try {
      // M2-3：先用最新设置重算端点身份（epoch+清目标），再逐库排期；
      // 配置不完整时 scheduleEmbedding 自身零请求、零副作用。
      backfiller.updateConfig()
    } catch (error) {
      console.warn(`[knowledge] embedding config refresh failed: ${maskSecrets(String(error))}`)
    }
    for (const kbId of [...records.keys()]) {
      if (deletingIds.has(kbId)) continue
      scheduleEmbedding(kbId)
      void refreshStats(kbId).then(
        () => {
          if (!disposed) notifyChanged(kbId)
        },
        () => undefined,
      )
    }
  }

  /** 源目录是否已不可访问（缺失/非目录/无读权限）：`stat` + `access(R_OK)`，绝不读内容（I-9）。 */
  async function sourceUnavailableFor(record: KnowledgeBaseRecord): Promise<boolean> {
    try {
      const info = await stat(record.sourceDir)
      if (!info.isDirectory()) return true
      await access(record.sourceDir, R_OK)
      return false
    } catch {
      return true
    }
  }

  /**
   * 命中切片的实时 `stale` 判定：先查索引记录的 `(size, trunc(mtimeMs))`，再对
   * 源文件做一次异步 `stat` 比较；源目录不可访问时只报 `sourceUnavailable`，
   * 仍返回已索引片段（控制器裁决 M-2 / 规格 §7.2）。
   */
  async function staleForDoc(
    record: KnowledgeBaseRecord,
    doc: Pick<DocumentRecordSummary, 'docId' | 'relPath' | 'size' | 'mtimeMs'>,
    sourceUnavailable: boolean,
  ): Promise<boolean> {
    if (sourceUnavailable) return false
    try {
      const info = await stat(join(record.sourceDir, doc.relPath))
      if (!info.isFile()) return true
      return info.size !== doc.size || Math.trunc(info.mtimeMs) !== Math.trunc(doc.mtimeMs)
    } catch {
      return true
    }
  }

  async function start(): Promise<void> {
    if (startPromise !== undefined) return startPromise
    if (disposed) return
    let resolveLoaded: () => void = () => undefined
    registryLoadedPromise = new Promise<void>((resolve) => {
      resolveLoaded = resolve
    })
    startPromise = (async (): Promise<void> => {
      let persisted: KnowledgeBaseRecord[]
      try {
        persisted = await readKnowledgeBases(profileDir)
        if (!disposed) {
          for (const record of persisted) {
            if (deletingIds.has(record.id) || records.has(record.id)) continue
            records.set(record.id, record)
            if (!statsCache.has(record.id)) statsCache.set(record.id, ZERO_STATS)
          }
          recordsVersion += 1
        }
      } finally {
        resolveLoaded()
      }
      // 0 库惰性启动：注册表为空时不触碰 storage / pool，线程数保持 0。
      for (const record of persisted) {
        if (disposed) return
        // I-1 修复：每轮启动前复核实时状态，跳过并发删库/维护中或已由 API 启动的库。
        if (deletingIds.has(record.id) || maintainingIds.has(record.id)) continue
        const live = records.get(record.id)
        if (live === undefined) continue
        if (engine.getState(live.id) !== undefined) continue
        try {
          await engine.startKb(live)
        } catch {
          // 单个库启动失败（目录不可写/Worker 崩溃）只影响该库；后续库继续启动，
          // 阶段由引擎按 index-error 呈现。
        }
      }
    })()
    return startPromise
  }

  async function list(): Promise<readonly KnowledgeBaseSummary[]> {
    await waitRegistryLoaded()
    const summaries: KnowledgeBaseSummary[] = []
    for (const record of records.values()) {
      if (records.get(record.id) !== record) continue
      const stats = await refreshStats(record.id)
      const summary = composeSummary(record)
      summaries.push({ ...summary, stats })
    }
    return summaries
  }

  function get(kbId: string): KnowledgeBaseSummary | undefined {
    const record = records.get(kbId)
    return record === undefined ? undefined : composeSummary(record)
  }

  async function getRecord(kbId: string): Promise<KnowledgeBaseRecord | undefined> {
    await waitRegistryLoaded()
    return records.get(kbId)
  }

  async function create(input: { name: string; sourceDir: string; autoOrganize?: boolean }): Promise<KnowledgeBaseRecord> {
    await waitRegistryLoaded()
    return serializeBinding(() => createInner(input))
  }

  async function createInner(input: { name: string; sourceDir: string; autoOrganize?: boolean }): Promise<KnowledgeBaseRecord> {
    assertNotDisposed()
    if (typeof input.name !== 'string' || input.name.trim() === '') {
      throw new KnowledgeSyncError('invalid-source-dir', 'knowledge base name must not be empty')
    }
    if (records.size >= maxKnowledgeBases) {
      throw new KnowledgeSyncError(
        'knowledge-base-limit-reached',
        `knowledge base limit of ${String(maxKnowledgeBases)} reached`,
      )
    }
    const validation = await validateSourceDir({
      sourceDir: input.sourceDir,
      profileDir,
      existing: [...records.values()],
    })
    if (!validation.ok) {
      throw new KnowledgeSyncError('invalid-source-dir', validation.reason)
    }
    assertNotDisposed()
    const id = randomUUID()
    // I-6：持久化 `validation.realSourceDir`，确保原符号链接删除后嵌套/重叠校验依然成立。
    const record: KnowledgeBaseRecord = {
      id,
      name: input.name,
      sourceDir: validation.realSourceDir,
      autoOrganize: input.autoOrganize ?? true,
      watchPaused: false,
      createdAt: new Date().toISOString(),
    }
    const kbRoot = neutralKnowledgeRootPath(profileDir, id)
    await mkdir(kbRoot, { recursive: true, mode: 0o700 })
    try {
      await engine.startKb(record)
      await commitRegistryChange(
        () => {
          records.set(id, record)
          recordsVersion += 1
          statsCache.set(id, ZERO_STATS)
        },
        () => {
          records.delete(id)
          recordsVersion += 1
          statsCache.delete(id)
        },
      )
    } catch (error) {
      // 先 `startKb` 再在串行写槽内原子登记并落盘：`startKb` 或写盘任一步失败都不会在磁盘留孤儿注册项，
      // 只需停机释放 runtime/Watcher/SQLite 并删除中立目录（I-1 / Minor 2）。
      await engine.stopKb(id).catch(() => undefined)
      await rm(kbRoot, { recursive: true, force: true }).catch(() => undefined)
      throw error
    }
    // 注册表已提交：启动对账可能早于 commit 完成（当时本库还不是候选），
    // 这里补一次全局排期，保证 create 成功后必然评估阶段 2（R2-4）。
    notifyOrganizerPending(id)
    notifyChanged(id)
    // G4-I3：同口径补偿向量补跑——对账提交早于注册表 commit 时，
    // onIndexCommitted 内的 scheduleEmbedding 会因 records 未登记而早退。
    scheduleEmbedding(id)
    return record
  }

  async function update(
    kbId: string,
    patch: { name?: string; sourceDir?: string; autoOrganize?: boolean; watchPaused?: boolean },
  ): Promise<KnowledgeBaseRecord> {
    await waitRegistryLoaded()
    assertNotDisposed()
    const initialRecord = requireRecord(kbId)
    assertNotDeleting(kbId)
    assertNotMaintaining(kbId)
    if (patch.name !== undefined && (typeof patch.name !== 'string' || patch.name.trim() === '')) {
      throw new KnowledgeSyncError('invalid-source-dir', 'knowledge base name must not be empty')
    }
    // M-9 / 规格 §6.4(1)：重绑源目录的前置校验在占 `maintainingIds` 之前执行，
    // 校验失败时完全零副作用，也不阻塞并发 `sync`。
    let prevalidatedRealSourceDir: string | undefined
    const versionBeforeValidate = recordsVersion
    if (patch.sourceDir !== undefined && patch.sourceDir !== initialRecord.sourceDir) {
      const validation = await validateSourceDir({
        sourceDir: patch.sourceDir,
        profileDir,
        existing: [...records.values()],
        ignoreKbId: kbId,
      })
      if (!validation.ok) {
        throw new KnowledgeSyncError('invalid-source-dir', validation.reason)
      }
      prevalidatedRealSourceDir = validation.realSourceDir
    }
    assertNotDisposed()
    const record = requireRecord(kbId)
    assertNotDeleting(kbId)
    assertNotMaintaining(kbId)
    maintainingIds.add(kbId)
    /** 重绑已在引擎内落地（落盘 + 对账返回）：解锁后必须补偿一次整理排期。 */
    let rebindSucceeded = false
    /** `autoOrganize` 本次由 `false` 成功转为 `true`：同样必须补偿一次整理排期。 */
    let autoOrganizeEnabled = false
    /** 整个 `update` 正常返回；任何失败路径都不得触发补偿通知。 */
    let updateSucceeded = false
    const autoOrganizeWasEnabled = record.autoOrganize
    try {
      let next: KnowledgeBaseRecord = record
      /** 已经随重绑落盘并同步进内存的记录（避免重复写同一内容）。 */
      let persistedNext: KnowledgeBaseRecord = record
      if (patch.name !== undefined) next = { ...next, name: patch.name }
      if (patch.autoOrganize !== undefined) next = { ...next, autoOrganize: patch.autoOrganize }
      if (patch.sourceDir !== undefined && patch.sourceDir !== next.sourceDir) {
        let canonicalSourceDir = prevalidatedRealSourceDir
        // 若前置校验 await 期间其它库发生增删改，加锁后再复核一次杜绝 TOCTOU。
        if (canonicalSourceDir === undefined || recordsVersion !== versionBeforeValidate) {
          const recheck = await validateSourceDir({
            sourceDir: patch.sourceDir,
            profileDir,
            existing: [...records.values()],
            ignoreKbId: kbId,
          })
          if (!recheck.ok) {
            throw new KnowledgeSyncError('invalid-source-dir', recheck.reason)
          }
          canonicalSourceDir = recheck.realSourceDir
        }
        // 若同时传入 `watchPaused: true`，先暂停监听再重绑，避免重绑期间短暂重启无用监听。
        let pausedBeforeRebind = false
        if (patch.watchPaused === true && !next.watchPaused) {
          await engine.pauseWatch(kbId)
          pausedBeforeRebind = true
          next = { ...next, watchPaused: true }
        }
        // I-6：重绑同样持久化规范化 `realSourceDir`。
        let rebound: KnowledgeBaseRecord = { ...next, sourceDir: canonicalSourceDir }
        // 2/3. 引擎取维护门闩 + 停机序列；Host 在共享 bindingChain 内复核重叠后原子
        //      落盘并更新内存（I-5 杜绝与并发 create/update 的父子重叠竞态）。
        try {
          await engine.rebindSourceDir(kbId, canonicalSourceDir, canonicalSourceDir, async () => {
            await serializeBinding(async () => {
              assertNotDisposed()
              const finalCheck = await validateSourceDir({
                sourceDir: canonicalSourceDir,
                profileDir,
                existing: [...records.values()],
                ignoreKbId: kbId,
              })
              if (!finalCheck.ok) {
                throw new KnowledgeSyncError('invalid-source-dir', finalCheck.reason)
              }
              rebound = { ...next, sourceDir: finalCheck.realSourceDir }
              const previous = records.get(kbId)
              records.set(kbId, rebound)
              recordsVersion += 1
              try {
                await persistRegistry()
              } catch (error) {
                if (previous === undefined) records.delete(kbId)
                else records.set(kbId, previous)
                recordsVersion += 1
                throw error
              }
            })
          })
        } catch (error) {
          if (pausedBeforeRebind) await engine.resumeWatch(kbId, { awaitReconcile: false }).catch(() => undefined)
          throw error
        }
        next = rebound
        persistedNext = rebound
        rebindSucceeded = true
      }

      const wantPause = patch.watchPaused === true && !next.watchPaused
      const wantResume = patch.watchPaused === false && next.watchPaused
      if (wantPause) {
        await engine.pauseWatch(kbId)
        next = { ...next, watchPaused: true }
      } else if (wantResume) {
        // I-9 修复：恢复监听时先原子落盘 `watchPaused: false`，再非阻塞启动后台对账，
        // 避免全量对账期间长时间占用 `maintainingIds` 与延迟落盘。
        next = { ...next, watchPaused: false }
      }
      if (next !== persistedNext) {
        const previous = records.get(kbId)
        records.set(kbId, next)
        recordsVersion += 1
        try {
          await persistRegistry()
        } catch (error) {
          if (previous === undefined) records.delete(kbId)
          else records.set(kbId, previous)
          recordsVersion += 1
          if (wantPause) await engine.resumeWatch(kbId, { awaitReconcile: false }).catch(() => undefined)
          throw error
        }
      }
      if (wantResume) {
        await engine.resumeWatch(kbId, { awaitReconcile: false })
      }
      // D-3：以成功提交后的记录判定 false→true；`watchPaused=true` 时周期对账会
      // 跳过该库，打开自动整理本身必须负责唤醒。
      // I-2：`true→false` 提交后，清理尚未进入整理回合的阻塞/占位整理相位。
      autoOrganizeEnabled = !autoOrganizeWasEnabled && next.autoOrganize
      if (autoOrganizeWasEnabled && !next.autoOrganize) {
        const phase = engine.getState(kbId)?.phase
        if (phase === 'waiting-turn-slot' || phase === 'blocked-no-model' || phase === 'blocked-network') {
          engine.clearOrganizerPhase(kbId)
        }
      }
      updateSucceeded = true
      return next
    } finally {
      maintainingIds.delete(kbId)
      // 重绑对账在维护中发出的通知会被 organizer 按维护跳过；解锁后必须补偿，
      // 但失败（含重绑之外的后续步骤失败）一律不通知。`autoOrganize` 的
      // `false→true` 成功提交同样补偿一次，包括无重绑与暂停监听的库。
      if (updateSucceeded && (rebindSucceeded || autoOrganizeEnabled)) notifyOrganizerPending(kbId)
      if (updateSucceeded) notifyChanged(kbId)
      // M2-3：重绑对账产生的新切片在维护门闩内无法排期补跑；仅成功重绑后补偿一次。
      if (updateSucceeded && rebindSucceeded) scheduleEmbedding(kbId)
    }
  }

  async function remove(kbId: string): Promise<void> {
    await waitRegistryLoaded()
    assertNotDisposed()
    const previousRecord = requireRecord(kbId)
    assertNotDeleting(kbId)
    assertNotMaintaining(kbId)
    deletingIds.add(kbId)
    let release: (() => void) | undefined
    try {
      // 单库互斥：并发的 sync/rebuild/update(sourceDir) 立即得到 knowledge-base-busy。
      release = await engine.acquireLifecycleLock(kbId, 'delete')
      // M2-3：删库前先排空该库的向量补跑（含在途写库）；此后才允许停机/关库/删目录。
      await backfiller.cancelAndDrainKb(kbId).catch(() => undefined)
      // 停机序列（关 Watcher、清防抖/dirty、中止并等待 Extraction Worker 释放
      // FileHandle、取消整理、关 SQLite）全部委托引擎。
      await engine.shutdownKbForDelete(kbId)
      try {
        await storage.closeKb(kbId)
      } catch {
        // 引擎停机已尝试关库；这里只做兜底，失败不阻断删库。
      }
      // 严禁触碰 sourceDir：只删除本库的中立数据根。
      await rm(neutralKnowledgeRootPath(profileDir, kbId), { recursive: true, force: true })
      const previousStats = statsCache.get(kbId)
      records.delete(kbId)
      statsCache.delete(kbId)
      recordsVersion += 1
      try {
        await persistRegistry()
      } catch (error) {
        // I-10：注册表写失败时恢复内存记录，允许调用方幂等重试 `remove(kbId)`，避免下次启动建出空库。
        records.set(kbId, previousRecord)
        if (previousStats !== undefined) statsCache.set(kbId, previousStats)
        recordsVersion += 1
        throw error
      }
      // 删库已提交：该库不可能再有整理批次，丢弃残留 open 状态。
      openOrganizeBatches.delete(kbId)
      if (removalHook !== undefined) {
        try {
          await removalHook(kbId)
        } catch (hookError) {
          // 删库已落盘提交：提交后通知钩子失败仅记告警，避免调用方误以为删库失败而重试得 not-found。
          console.warn(`[knowledge] post-remove hook failed for ${kbId}: ${String(hookError)}`)
        }
      }
      notifyChanged(kbId)
    } finally {
      release?.()
      deletingIds.delete(kbId)
    }
  }

  async function sync(kbId: string): Promise<void> {
    await waitRegistryLoaded()
    assertNotDisposed()
    requireRecord(kbId)
    assertNotDeleting(kbId)
    assertNotMaintaining(kbId)
    await engine.syncNow(kbId)
    await refreshStats(kbId)
    notifyChanged(kbId)
  }

  async function rebuild(kbId: string): Promise<void> {
    await waitRegistryLoaded()
    assertNotDisposed()
    requireRecord(kbId)
    assertNotDeleting(kbId)
    assertNotMaintaining(kbId)
    maintainingIds.add(kbId)
    let rebuilt = false
    try {
      await engine.rebuildIndex(kbId)
      rebuilt = true
    } finally {
      maintainingIds.delete(kbId)
    }
    try {
      await refreshStats(kbId)
    } catch {
      // 重建失败路径（例如 index-error）仍要推送最新相位，统计刷新失败不阻断。
    }
    // 只有成功重建且不在两种恢复相位时才排期；成功与失败均推送最新状态帧。
    if (rebuilt) {
      const phase = engine.getState(kbId)?.phase
      if (phase !== 'wiki-reset-pending' && phase !== 'index-error') {
        notifyOrganizerPending(kbId)
        // M2-3：重建把切片整体换新（新 chunkId），旧向量随之级联删除；成功即重排补跑。
        scheduleEmbedding(kbId)
      }
    }
    if (!disposed) notifyChanged(kbId)
  }

  /**
   * 视觉补跑宿主入口（M2-2 Task 6 / S5-I-2 / S5-I-4）。
   *
   * 同步段：注册表 / 删除中 / 维护中 / 视觉开关四处固定拒绝；通过后 `maintainingIds`
   * 门闩一直覆盖到 `done` 落定。后台收口顺序钉死：`.catch()`（脱敏日志，绝不把
   * 已受理改判成路由失败）→ `.then()`（先摘门闩 → 刷新统计 → 解锁后通知整理 →
   * 推送变更）。错误落盘由引擎侧完成，host 不写引擎私有 runtime。
   */
  async function retrySkipped(kbId: string): Promise<{ readonly accepted: true; readonly queuedCount: number }> {
    await waitRegistryLoaded()
    assertNotDisposed()
    requireRecord(kbId)
    assertNotDeleting(kbId)
    assertNotMaintaining(kbId)
    if (!currentExtractContext().visionEnabled) {
      throw new KnowledgeSyncError('knowledge-vision-disabled', 'knowledge vision transcription is disabled')
    }
    let queuedCount: number
    let done: Promise<void>
    maintainingIds.add(kbId)
    try {
      const outcome = await engine.retrySkipped(kbId)
      queuedCount = outcome.queuedCount
      done = outcome.done
    } catch (error) {
      maintainingIds.delete(kbId)
      throw error
    }
    if (queuedCount === 0) {
      maintainingIds.delete(kbId)
      return { accepted: true, queuedCount: 0 }
    }
    void done
      .catch((error: unknown) => {
        // 脱敏日志；绝不把已受理的补跑改判成路由失败。
        console.warn(`[knowledge] retrySkipped background failed for ${kbId}: ${maskSecrets(String(error))}`)
      })
      .then(async () => {
        maintainingIds.delete(kbId)
        await refreshStats(kbId).catch(() => undefined)
        const phase = engine.getState(kbId)?.phase
        if (queuedCount > 0 && phase !== 'wiki-reset-pending' && phase !== 'index-error') {
          notifyOrganizerPending(kbId)
        }
        // M2-3：补跑重写了切片（新 chunkId），解锁后必须补偿排期；零候选中途返回，
        // 绝不取消既有回填（不调用 cancelAndDrain）。
        if (queuedCount > 0) scheduleEmbedding(kbId)
        if (!disposed) notifyChanged(kbId)
      })
    return { accepted: true, queuedCount }
  }

  /** 取消在途补跑：与退场共用引擎收口，`maintainingIds` 仍由同一条 `done` 链释放。 */
  async function cancelRetrySkipped(kbId: string): Promise<void> {
    await waitRegistryLoaded()
    requireRecord(kbId)
    await engine.cancelRetrySkipped(kbId)
  }

  async function listDocs(kbId: string, filter?: ListDocsFilter): Promise<ListDocsResult> {
    await waitRegistryLoaded()
    requireRecord(kbId)
    assertNotDeleting(kbId)
    return await storage.listDocs(kbId, filter)
  }

  async function getDoc(kbId: string, docId: string): Promise<DocumentRecordSummary | null> {
    await waitRegistryLoaded()
    requireRecord(kbId)
    assertNotDeleting(kbId)
    return await storage.getDoc(kbId, docId)
  }

  /**
   * 扫描 `wiki/` 生成树。符号链接既不当作目录也不当作文件读入（`Dirent` 的
   * `isSymbolicLink()` 在 `lstat` 语义下先于其它类型判断）；`docs/<docId>.md`
   * 经 `getDoc` 映射成文档 `relPath`，未知卡片只显示固定占位名，不泄漏 uuid。
   */
  async function wikiTree(kbId: string): Promise<KnowledgeWikiTreeResult> {
    await waitRegistryLoaded()
    const record = records.get(kbId)
    if (record === undefined || deletingIds.has(kbId)) return { status: 'kb-removed' }
    if (engine.getState(kbId)?.phase === 'wiki-reset-pending') return { status: 'wiki-reset-pending' }
    const lookupCache = new Map<string, Promise<DocumentRecordSummary | null>>()
    const lookup = (docId: string): Promise<DocumentRecordSummary | null> => {
      const cached = lookupCache.get(docId)
      if (cached !== undefined) return cached
      const pending = storage.getDoc(kbId, docId).catch(() => null)
      lookupCache.set(docId, pending)
      return pending
    }
    const nodes = await scanWikiDirectory(neutralKnowledgeWikiRootPath(profileDir, kbId), '', lookup, 0)
    return { status: 'ok', nodes }
  }

  async function scanWikiDirectory(
    absDir: string,
    relDir: string,
    lookup: (docId: string) => Promise<DocumentRecordSummary | null>,
    depth: number,
  ): Promise<KnowledgeWikiTreeNode[]> {
    if (depth > WIKI_TREE_MAX_DEPTH) return []
    let entries
    try {
      entries = await readdir(absDir, { withFileTypes: true })
    } catch {
      // 目录缺失/不可读：返回空子树，不把 I/O 错误升级为整棵树失败。
      return []
    }
    // 码点序而非 `localeCompare`：树顺序不随运行机器 locale/ICU 数据漂移。
    const sorted = [...entries].sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0))
    const nodes: KnowledgeWikiTreeNode[] = []
    for (const entry of sorted) {
      if (entry.isSymbolicLink()) continue
      const relPath = relDir === '' ? entry.name : `${relDir}/${entry.name}`
      if (entry.isDirectory()) {
        const children = await scanWikiDirectory(join(absDir, entry.name), relPath, lookup, depth + 1)
        nodes.push({ name: entry.name, displayName: entry.name, relPath, isDir: true, children })
        continue
      }
      if (!entry.isFile() || !entry.name.endsWith('.md')) continue
      const displayName = await wikiDisplayName(relDir, entry.name, lookup)
      nodes.push({ name: displayName, displayName, relPath, isDir: false })
    }
    return nodes
  }

  async function wikiDisplayName(
    relDir: string,
    fileName: string,
    lookup: (docId: string) => Promise<DocumentRecordSummary | null>,
  ): Promise<string> {
    if (relDir !== 'docs') return fileName
    const docId = fileName.slice(0, -'.md'.length)
    if (docId === '') return fileName
    const doc = await lookup(docId)
    return doc === null ? UNKNOWN_WIKI_DOC_DISPLAY_NAME : doc.relPath
  }

  function getRegisteredKnowledgeBaseIds(): ReadonlySet<string> {
    return new Set([...records.keys()].filter(kbId => !deletingIds.has(kbId)))
  }

  /**
   * 手动整理前置校验（M1-2 Task 5）：直接复用既有记录与锁集合，不复制状态机；
   * recovery 相位按同名 `KnowledgeSyncError` 拒绝。`autoOrganize` 不参与判断。
   */
  function assertOrganizeAllowed(kbId: string): void {
    requireRecord(kbId)
    assertNotDeleting(kbId)
    assertNotMaintaining(kbId)
    const phase = engine.getState(kbId)?.phase
    if (phase === 'wiki-reset-pending' || phase === 'index-error') {
      throw new KnowledgeSyncError(phase, `knowledge base ${kbId} is in ${phase}`)
    }
  }

  /** 整理相位窄接口只做委托，状态机留在 SyncEngine。 */
  function setOrganizerPhase(kbId: string, phase: KnowledgeOrganizerPhase): boolean {
    const applied = engine.setOrganizerPhase(kbId, phase)
    if (applied) notifyChanged(kbId)
    return applied
  }

  function clearOrganizerPhase(kbId: string): void {
    engine.clearOrganizerPhase(kbId)
    notifyChanged(kbId)
  }

  /**
   * 阶段 2 候选（规格 §8.1）：只按注册表与运行相位筛选，不读 Storage。
   * `watch-paused` / `watch-failed` / `source-unavailable` 不阻断整理；只有
   * 删除、维护与 `wiki-reset-pending` / `index-error` 被排除。
   */
  function listOrganizeCandidates(manualKbIds?: ReadonlySet<string>): readonly KnowledgeBaseRecord[] {
    const candidates: KnowledgeBaseRecord[] = []
    for (const record of records.values()) {
      if (deletingIds.has(record.id) || maintainingIds.has(record.id)) continue
      const phase = engine.getState(record.id)?.phase
      if (phase === 'wiki-reset-pending' || phase === 'index-error') continue
      if (!record.autoOrganize && manualKbIds?.has(record.id) !== true) continue
      candidates.push(record)
    }
    return candidates
  }

  async function peekPendingOrganizeBatch(kbId: string, nowMs: number): Promise<PendingOrganizePeek> {
    await waitRegistryLoaded()
    requireRecord(kbId)
    assertNotDeleting(kbId)
    assertNotMaintaining(kbId)
    return await storage.getPendingOrganizeBatch(kbId, nowMs)
  }

  /**
   * 再查询一次并冻结唯一当前批。查询期间若记录被删除或进入维护，绝不把批次写回
   * Map（不复活已删库的整理回合）。
   */
  async function openOrganizeBatch(kbId: string, nowMs: number): Promise<PendingOrganizeBatch> {
    await waitRegistryLoaded()
    assertNotDisposed()
    requireRecord(kbId)
    assertNotDeleting(kbId)
    assertNotMaintaining(kbId)
    if (openOrganizeBatches.has(kbId)) {
      throw new KnowledgeSyncError('knowledge-base-busy', `knowledge base ${kbId} already has an open organize batch`)
    }
    const fetched = await storage.getPendingOrganizeBatch(kbId, nowMs)
    assertNotDisposed()
    if (records.get(kbId) === undefined) {
      throw new KnowledgeSyncError(
        'knowledge-base-not-found',
        `knowledge base ${kbId} was removed while opening its organize batch`,
      )
    }
    assertNotDeleting(kbId)
    assertNotMaintaining(kbId)
    if (openOrganizeBatches.has(kbId)) {
      throw new KnowledgeSyncError('knowledge-base-busy', `knowledge base ${kbId} already has an open organize batch`)
    }
    const batch = copyPendingOrganizeBatch(fetched)
    openOrganizeBatches.set(kbId, { batch, organizedDocIds: new Set(), clearedTombstoneIds: new Set() })
    return batch
  }

  function getOpenOrganizeBatch(kbId: string): PendingOrganizeBatch {
    const open = openOrganizeBatches.get(kbId)
    if (open === undefined) throw new KnowledgeOrganizeBatchNotOpenError(kbId)
    return open.batch
  }

  function closeOrganizeBatch(kbId: string): KnowledgeOrganizeBatchSettlement {
    const open = openOrganizeBatches.get(kbId)
    if (open === undefined) throw new KnowledgeOrganizeBatchNotOpenError(kbId)
    openOrganizeBatches.delete(kbId)
    return {
      batch: open.batch,
      organizedDocIds: [...open.organizedDocIds],
      clearedTombstoneIds: [...open.clearedTombstoneIds],
    }
  }

  async function readOrganizeDoc(
    kbId: string,
    docId: string,
    startOrdinal: number,
    limit: number,
  ): Promise<readonly ChunkWindowItem[]> {
    await waitRegistryLoaded()
    requireRecord(kbId)
    assertNotDeleting(kbId)
    return await storage.getDocChunks(kbId, docId, startOrdinal, limit)
  }

  async function markOrganizeProcessed(
    kbId: string,
    docId: string,
    sha256: string,
  ): Promise<{ readonly updated: boolean }> {
    await waitRegistryLoaded()
    requireRecord(kbId)
    assertNotDeleting(kbId)
    // 固定卡片路径；`markOrganizedAtomic` 仍只按 `doc_id = ? AND sha256 = ?` 原子推进。
    const result = await storage.markOrganizedAtomic(kbId, docId, sha256, `docs/${docId}.md`)
    if (result.updated) {
      openOrganizeBatches.get(kbId)?.organizedDocIds.add(docId)
      notifyChanged(kbId)
    }
    return result
  }

  async function clearOrganizeTombstones(kbId: string, docIds: readonly string[]): Promise<readonly string[]> {
    await waitRegistryLoaded()
    requireRecord(kbId)
    assertNotDeleting(kbId)
    const deleted = await storage.clearOrganizeTombstones(kbId, docIds)
    const open = openOrganizeBatches.get(kbId)
    if (open !== undefined) {
      for (const docId of deleted) open.clearedTombstoneIds.add(docId)
    }
    if (deleted.length > 0) notifyChanged(kbId)
    return deleted
  }

  async function recordOrganizeFailure(
    kbId: string,
    docId: string,
    sha256: string,
    error: string,
    nowMs: number,
  ): Promise<{ readonly attempts: number; readonly retryAfter: number | null }> {
    await waitRegistryLoaded()
    requireRecord(kbId)
    assertNotDeleting(kbId)
    const result = await storage.recordOrganizeFailure(kbId, docId, sha256, error, nowMs)
    // 失败计次提交后列表计数变化：按库合并推送，避免逐文档刷帧。
    notifyChanged(kbId)
    return result
  }

  async function resetOrganizeFailures(kbId: string, docId?: string): Promise<void> {
    await waitRegistryLoaded()
    requireRecord(kbId)
    assertNotDeleting(kbId)
    await storage.resetOrganizeFailures(kbId, docId)
    notifyChanged(kbId)
  }

  /** 单库检索条目：FTS Top-30 与（融合后的）候选，供多库归并复用。 */
  interface SearchKbEntry {
    readonly kbId: string
    readonly record: KnowledgeBaseRecord
    readonly ftsTop: readonly SingleKbCandidate[]
    candidates: readonly RankedKbCandidate[]
  }

  /**
   * 向量臂状态机（M2-3 规格 §7.2 / 控制器裁决 R-3）：
   * 1. 逐库预选 `resolveEmbeddingModelState`（无 dims）：任一候选 dims 覆盖
   *    ≥ 0.95（`maxCoverage`）即纳入探测——部分写入的新 dims 不得掩盖已全量
   *    覆盖的历史 dims（G4-I1）；全体候选均 `< 0.95` 的库标 `fts-backfilling`
   *    并排期；空库保持 `fts`；
   * 2. 至少一库预选达标才发起一次 5 秒 `embedQuery`；失败时所有参与库回退纯 FTS
   *    并标 `fts-fallback`（稳定、不重试、不抛错）；
   * 3. 成功后按活体 `dims` 重解析，要求 `modelKey` 与查询向量一致且覆盖 ≥ 0.95 才扫描；
   *    活体 key 失配/覆盖不足时标 `fts-backfilling` 并按活体 key 定向排期——绝不
   *    查询旧 key，历史 dims 已有覆盖则直接复用；
   * 4. 达标库 `searchVectorTopK(...30)` 与 FTS Top-30 做单库 RRF，该库命中标 `hybrid`。
   */
  async function augmentWithVectorArm(
    config: ResolvedEmbeddingConfig,
    query: string,
    entries: readonly SearchKbEntry[],
    modeByKb: Map<string, KnowledgeSearchMode>,
  ): Promise<void> {
    const qualified = new Set<string>()
    for (const entry of entries) {
      try {
        const state = await storage.resolveEmbeddingModelState(entry.kbId, config.baseUrl, config.model)
        // 空库不需要向量臂：保持 fts，也不发起任何请求。
        if (state.eligibleChunks === 0) continue
        // 预选看全部候选 dims 的最大覆盖：历史 dims 已全量覆盖时，即使更新的
        // 漂移 dims 只写了部分行，也必须发起活体探测后按精确 key 复用（G4-I1）。
        if ((state.maxCoverage ?? state.coverage) >= EMBEDDING_COVERAGE_THRESHOLD) {
          qualified.add(entry.kbId)
        } else {
          modeByKb.set(entry.kbId, 'fts-backfilling')
          scheduleEmbedding(entry.kbId)
        }
      } catch {
        // 存储/在途配置异常：该库保持纯 FTS；畸形 URL 已由 completeEmbeddingContext 拦截。
        continue
      }
    }
    if (qualified.size === 0) return

    let embedded: Awaited<ReturnType<typeof embedQuery>>
    try {
      embedded = await embedQuery(
        { baseUrl: config.baseUrl, model: config.model, apiKey: config.apiKey },
        query,
        {
          allowNetwork: config.allowNetwork,
          ...(opts.embeddingFetch === undefined ? {} : { fetchImpl: opts.embeddingFetch }),
        },
      )
    } catch {
      // 查询 Embedding 失败（超时 / HTTP 错误 / 公网门禁 / 网络错误）：稳定回退纯 FTS。
      for (const kbId of qualified) modeByKb.set(kbId, 'fts-fallback')
      return
    }

    for (const entry of entries) {
      if (!qualified.has(entry.kbId)) continue
      try {
        const state: EmbeddingCoverageState = await storage.resolveEmbeddingModelState(
          entry.kbId,
          config.baseUrl,
          config.model,
          embedded.dims,
        )
        if (
          state.modelKey !== embedded.modelKey
          || state.coverage < EMBEDDING_COVERAGE_THRESHOLD
        ) {
          // 同名模型 dims 漂移 / 覆盖不足：绝不扫描旧 key，按活体 key 定向补跑。
          modeByKb.set(entry.kbId, 'fts-backfilling')
          scheduleEmbedding(entry.kbId, { modelKey: embedded.modelKey, dims: embedded.dims })
          continue
        }
        const vectors = await storage.searchVectorTopK(
          entry.kbId,
          entry.record.name,
          embedded.modelKey,
          embedded.unitVectorBytes,
          embedded.dims,
          SEARCH_VECTOR_LIMIT,
        )
        entry.candidates = fuseSingleKbRrf(entry.ftsTop, vectors, SEARCH_RERANK_LIMIT)
        modeByKb.set(entry.kbId, 'hybrid')
      } catch {
        // 向量扫描失败：该库回退纯 FTS（已取得的 FTS 候选不动）。
        modeByKb.set(entry.kbId, 'fts-fallback')
      }
    }
  }

  async function search(input: {
    kbIds: readonly string[]
    query: string
    topK?: number
  }): Promise<readonly KnowledgeSearchHit[]> {
    await waitRegistryLoaded()
    const query = input.query.trim()
    if (query === '') return []
    const entries: SearchKbEntry[] = []
    /** 每库自己的检索模式：多库归并后仍按 kbId 取回，绝不串库。 */
    const modeByKb = new Map<string, KnowledgeSearchMode>()
    let firstError: unknown
    let attempted = 0
    let succeeded = 0
    // I-9 修复：对 `kbIds` 去重，且只要至少有一个库查询成功（即便 0 命中）就返回结果而不误抛异常。
    for (const kbId of new Set(input.kbIds)) {
      const record = records.get(kbId)
      if (record === undefined || deletingIds.has(kbId)) continue
      attempted += 1
      modeByKb.set(kbId, 'fts')
      try {
        const raw = await storage.searchFts(kbId, record.name, query, SEARCH_FTS_LIMIT)
        succeeded += 1
        const ftsTop = rerankSingleKbCandidates(raw, query, SEARCH_RERANK_LIMIT)
        entries.push({ kbId, record, ftsTop, candidates: ftsTop })
      } catch (error) {
        firstError = firstError ?? error
        entries.push({ kbId, record, ftsTop: [], candidates: [] })
      }
    }
    if (attempted === 0) return []
    if (succeeded === 0 && firstError !== undefined) throw firstError

    // M2-3：停用/配置不完整（含畸形 base URL）直接返回纯 fts，零请求零排期。
    const config = completeEmbeddingContext()
    if (config !== null) await augmentWithVectorArm(config, query, entries, modeByKb)

    const merged = mergeMultiKbResults(entries.map((entry) => entry.candidates), query, input.topK)
    if (merged.length === 0) return []

    const sourceStatus = new Map<string, boolean>()
    const staleByDoc = new Map<string, boolean>()
    const hits: KnowledgeSearchHit[] = []
    for (const candidate of merged) {
      const record = records.get(candidate.kbId)
      if (record === undefined) continue
      let unavailable = sourceStatus.get(candidate.kbId)
      if (unavailable === undefined) {
        unavailable = await sourceUnavailableFor(record)
        sourceStatus.set(candidate.kbId, unavailable)
      }
      const docKey = `${candidate.kbId}\u0000${candidate.docId}`
      let stale = staleByDoc.get(docKey)
      if (stale === undefined) {
        stale = candidate.docSize !== undefined && candidate.docMtimeMs !== undefined
          ? await staleForDoc(
              record,
              {
                docId: candidate.docId,
                relPath: candidate.relPath,
                size: candidate.docSize,
                mtimeMs: candidate.docMtimeMs,
              },
              unavailable,
            )
          : false
        staleByDoc.set(docKey, stale)
      }
      hits.push({
        kbId: candidate.kbId,
        kbName: candidate.kbName,
        docId: candidate.docId,
        relPath: candidate.relPath,
        sha256: candidate.sha256,
        extractConfigHash: candidate.extractConfigHash,
        chunkId: candidate.chunkId,
        ordinal: candidate.ordinal,
        headingPath: candidate.headingPath,
        locator: candidate.locator,
        excerpt: candidate.content.slice(0, SEARCH_EXCERPT_MAX_CHARS),
        score: candidate.score,
        stale,
        sourceUnavailable: unavailable,
        // 每条命中携带其所属库自己的模式（hybrid / fts-backfilling / fts-fallback / fts）。
        searchMode: modeByKb.get(candidate.kbId) ?? 'fts',
      })
    }
    return hits
  }

  /**
   * 设置页「测试连接」（M2-3 Task 4）：`{model,input:'ping'}` 走与后台同一
   * `/v1/embeddings` 客户端、局域网门禁与脱敏路径。成功映射 `{ok,dims,latencyMs}`、
   * 失败映射 `{ok,errorCode,error}`；内部 `modelKey`/`message` 绝不跨线缆。
   * 本入口绝不读写设置。
   */
  async function testEmbedding(input: {
    baseUrl: string
    model: string
    apiKey: string
  }): Promise<TestEmbeddingResult> {
    const allowNetwork = readSettings().allow_network === true
    const outcome: TestEmbeddingOutcome = await testEmbeddingEndpoint(
      { baseUrl: input.baseUrl, model: input.model, apiKey: input.apiKey },
      allowNetwork,
      opts.embeddingFetch,
    )
    return outcome.ok
      ? { ok: true, dims: outcome.dims, latencyMs: outcome.latencyMs }
      : { ok: false, errorCode: outcome.errorCode, error: outcome.message }
  }

  async function getChunk(input: {
    kbId: string
    docId: string
    ordinal: number
    window?: number
    expectedSha256?: string
    expectedExtractConfigHash?: string
  }): Promise<GetChunkResult> {
    await waitRegistryLoaded()
    const record = records.get(input.kbId)
    if (record === undefined || deletingIds.has(input.kbId)) {
      return { status: 'kb-removed', kbId: input.kbId, docId: input.docId }
    }
    const result = await storage.getChunk(input.kbId, {
      docId: input.docId,
      ordinal: input.ordinal,
      window: input.window ?? DEFAULT_GET_CHUNK_WINDOW,
      ...(input.expectedSha256 === undefined ? {} : { expectedSha256: input.expectedSha256 }),
      ...(input.expectedExtractConfigHash === undefined
        ? {}
        : { expectedExtractConfigHash: input.expectedExtractConfigHash }),
    })
    if (result.status !== 'ok') return result
    // 控制器裁决 M-2：Host 在存储可证明事实之外补齐 kbName / stale / sourceUnavailable。
    const unavailable = await sourceUnavailableFor(record)
    const stale = await staleForDoc(record, result, unavailable)
    return {
      status: 'ok',
      kbId: result.kbId,
      kbName: record.name,
      docId: result.docId,
      relPath: result.relPath,
      sha256: result.sha256,
      extractConfigHash: result.extractConfigHash,
      stale,
      sourceUnavailable: unavailable,
      targetOrdinal: result.targetOrdinal,
      chunks: result.chunks,
    }
  }

  /**
   * 只读 `wiki/` 内一个 Markdown 文件（M1-3 Task 3；Task 5 的 `knowledge.wikiFile` 共用）。
   *
   * 分支顺序是安全约束：库已删/删除中最先返回 `kb-removed`（不回查磁盘）；
   * `wiki-reset-pending` 相位拒绝一切失配旧卡片；随后只复用 `readWikiFileAt` 的
   * 路径/符号链接/体积校验，并把实时 `sourceUnavailable` 一并回传。
   */
  async function readWikiFile(input: {
    kbId: string
    path: string
    expectedSha256?: string
  }): Promise<KnowledgeWikiFileResult> {
    await waitRegistryLoaded()
    const record = records.get(input.kbId)
    if (record === undefined || deletingIds.has(input.kbId)) {
      return { status: 'kb-removed', kbId: input.kbId, path: input.path }
    }
    if (engine.getState(input.kbId)?.phase === 'wiki-reset-pending') {
      return { status: 'wiki-reset-pending', kbId: input.kbId, kbName: record.name, path: input.path }
    }
    const sourceUnavailable = await sourceUnavailableFor(record)
    const read = await readWikiFileAt({
      wikiRoot: neutralKnowledgeWikiRootPath(profileDir, input.kbId),
      path: input.path,
      ...(input.expectedSha256 === undefined ? {} : { expectedSha256: input.expectedSha256 }),
    })
    switch (read.status) {
      case 'ok':
        return {
          status: 'ok',
          kbId: input.kbId,
          kbName: record.name,
          path: read.path,
          body: read.body,
          wikiSha256: read.wikiSha256,
          ...(read.title === undefined ? {} : { title: read.title }),
          sourceUnavailable,
        }
      case 'version-mismatch':
        return {
          status: 'version-mismatch',
          kbId: input.kbId,
          kbName: record.name,
          path: read.path,
          wikiSha256: read.wikiSha256,
          sourceUnavailable,
        }
      default:
        return {
          status: read.status,
          kbId: input.kbId,
          kbName: record.name,
          path: read.path,
          sourceUnavailable,
        }
    }
  }

  /** 复用闭包私有的 `sourceUnavailableFor`：未知/删除中的库按不可用（fail closed）。 */
  async function isSourceUnavailable(kbId: string): Promise<boolean> {
    await waitRegistryLoaded()
    const record = records.get(kbId)
    if (record === undefined || deletingIds.has(kbId)) return true
    return await sourceUnavailableFor(record)
  }

  async function getEvents(
    kbId: string,
    eventsOpts?: { limit?: number; filter?: KnowledgeEventFilter },
  ): Promise<readonly KnowledgeEventRecord[]> {
    await waitRegistryLoaded()
    if (!records.has(kbId)) return []
    return await readKnowledgeEvents(neutralKnowledgeRootPath(profileDir, kbId), eventsOpts)
  }

  async function handleSystemResume(): Promise<void> {
    if (disposed) return
    await engine.handleSystemResume()
    for (const kbId of records.keys()) notifyChanged(kbId)
  }

  /** I-9 修复：直接委托给同步引擎，使 powerMonitor 与时钟跳变两条唤醒路径均触达监听者。 */
  function onSystemResume(listener: () => void): () => void {
    return engine.onSystemResume(listener)
  }

  function setOrganizerHooks(hooks: KnowledgeOrganizerHooks): void {
    organizerHooks = hooks
  }

  /** 提交后的整理排期通知：钩子异常只告警，绝不把已提交的操作改判为失败。 */
  function notifyOrganizerPending(kbId: string): void {
    try {
      organizerHooks?.notifyPending?.(kbId)
    } catch (error) {
      console.warn(`[knowledge] organize notification failed for ${kbId}: ${String(error)}`)
    }
  }

  /**
   * 注册删库后的清理钩子。返回所有权校验的 disposer（对齐 `setKnowledgeHost`）：
   * 仅当当前钩子仍是本次注册的 `hook` 时才清空，旧 effect 的晚到退场不会摘除新钩子。
   */
  function setRemovalHook(hook: (kbId: string) => Promise<void>): () => void {
    removalHook = hook
    let disposed = false
    return () => {
      if (disposed) return
      disposed = true
      if (removalHook === hook) removalHook = undefined
    }
  }

  function isWorkersRunning(): boolean {
    return storage.isRunning() || pool.isRunning()
  }

  function isWatchingForTest(kbId: string): boolean {
    return engine.getState(kbId)?.watching ?? false
  }

  function dispose(): Promise<void> {
    if (disposePromise !== undefined) return disposePromise
    disposed = true
    if (changedTimer !== undefined) {
      clearTimeout(changedTimer)
      changedTimer = undefined
    }
    pendingChangedKbIds.clear()
    changedListeners.clear()
    eventListeners.clear()
    const tasks: Array<Promise<unknown>> = []
    // 同步部分先置 disposing 并关闭全部 Watcher（engine.dispose 的首个同步段）。
    tasks.push(engine.dispose())
    tasks.push(pool.dispose(EXTRACTION_POOL_DISPOSE_BUDGET_MS))
    tasks.push(storage.dispose(STORAGE_DISPOSE_BUDGET_MS))
    // 视觉转写器退场（只发 abort，立即返回）与引擎并行，纳入 1 秒预算。
    tasks.push(visionTranscriber.dispose().catch(() => undefined))
    // M2-3：向量补跑控制器退场（abort 在途请求并等待写库收敛）与视觉清理并行。
    tasks.push(backfiller.dispose().catch(() => undefined))
    // I-1 修复：等待正在进行的原子注册表写入落盘，避免退场中途中断。
    tasks.push(registryChain.catch(() => undefined))
    const hooks = organizerHooks
    if (hooks !== undefined) {
      tasks.push(Promise.resolve().then(() => hooks.cancelAll()).catch(() => undefined))
    }
    if (startPromise !== undefined) tasks.push(startPromise.catch(() => undefined))
    const settled = Promise.allSettled(tasks).then(() => undefined)
    let timer: NodeJS.Timeout | undefined
    disposePromise = Promise.race([
      settled,
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, disposeBudgetMs)
      }),
    ]).finally(() => {
      if (timer !== undefined) clearTimeout(timer)
    })
    return disposePromise
  }

  return {
    start,
    list,
    get,
    getRecord,
    create,
    update,
    remove,
    sync,
    rebuild,
    retrySkipped,
    cancelRetrySkipped,
    notifySettingsChanged,
    testEmbedding,
    listDocs,
    getDoc,
    wikiTree,
    search,
    getChunk,
    readWikiFile,
    isSourceUnavailable,
    getEvents,
    onChanged,
    onEvent,
    handleSystemResume,
    onSystemResume,
    setOrganizerHooks,
    setRemovalHook,
    getRegisteredKnowledgeBaseIds,
    assertOrganizeAllowed,
    setOrganizerPhase,
    clearOrganizerPhase,
    listOrganizeCandidates,
    peekPendingOrganizeBatch,
    openOrganizeBatch,
    getOpenOrganizeBatch,
    closeOrganizeBatch,
    readOrganizeDoc,
    markOrganizeProcessed,
    clearOrganizeTombstones,
    recordOrganizeFailure,
    resetOrganizeFailures,
    isWorkersRunning,
    isWatchingForTest,
    dispose,
  }
}
