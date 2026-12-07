/**
 * 知识库同步引擎（规格 §6.1 / §6.4 / 计划 Task 6，R3-I1 自动监听与对账状态机）。
 *
 * 每个未暂停监听的知识库一个 `fs.watch(sourceDir, { recursive: true })`：
 * 变更进入 `dirtyPaths`，静默 `debounceMs` 后做 `writeStableMs` 写稳复核再对账；
 * Watcher `'error'` 立即关闭坏句柄、降级为 `watch-failed`，但**保留**周期对账与
 * 手动同步。周期对账默认 5 分钟、只覆盖 `!watchPaused` 的库（含降级库）；
 * 系统休眠恢复与墙钟/单调时钟大跳变会为 `!watchPaused` 的库重建 Watcher 并补
 * 一次对账。
 *
 * 重命名复用只在一批里「恰好 1 条消失 + 1 条新增且 sha256 相同、无内容重复」
 * 时生效；多对多/重复内容按删除 + 新增处理，绝不把副本认成重命名。
 *
 * 重绑源目录（§6.4）先做零副作用校验（由 Host 调用 `validateSourceDir` 后传入
 * `realSourceDir`），再进维护门闩 + 停机序列、由 Host 原子写回
 * `knowledge-bases.json` 并更新内存、重探大小写、保留 `index.sqlite` 与 `wiki/`，
 * 最后做禁用跨目录重命名猜配的全量对账：同 `rel_path` 且 `sha256` +
 * `extract_config_hash` 均一致的文件直接元数据短路（零重切、零清向量、零清
 * `organized_sha256`）。注册表唯一写者是 Host，本引擎绝不写注册表。
 *
 * 本文件会被测试以 `.ts` 源码直接加载（Node type-stripping），因此不得使用
 * `enum`、构造器参数属性与 `namespace`；纯类型导入必须写 `import type`，
 * 相对导入保留 `.ts` 后缀。
 */

import { constants as fsConstants, existsSync, watch } from 'node:fs'
import { access, lstat, mkdir, stat } from 'node:fs/promises'
import { extname, isAbsolute, join } from 'node:path'

import { maskSecrets } from '../../mask-secrets.ts'
import { detectCloudPlaceholder } from './cloud-placeholder.ts'
import type { CloudPlaceholderState } from './cloud-placeholder.ts'
import { appendKnowledgeEvent } from './events.ts'
import type { AppendKnowledgeEventInput } from './events.ts'
import { computeExtractConfigHash } from './extractors/extract-config.ts'
import { foldAsciiPath, probeCaseSensitiveDir } from './paths.ts'
import { readKnowledgeBases } from './registry.ts'
import { walkSourceDirectory } from './safe-read.ts'
import type { WalkedSourceFile, WalkSourceDirectoryResult } from './safe-read.ts'
import { MAX_DOC_TEXT_BYTES, MAX_FILES_PER_KB, MAX_VISION_PDF_PAGES } from './types.ts'
import type {
  DocumentRecordSummary,
  ExtractionVisionWork,
  KnowledgeBaseRecord,
  KnowledgeErrorCode,
  KnowledgeEventRecord,
  KnowledgeOrganizerPhase,
  KnowledgePhase,
  UpsertDocumentInput,
} from './types.ts'
import type { ResolvedVisionConfig } from './vision-config.ts'
import type { VisionTranscriber, VisionTranscribeResult } from './vision.ts'
import { neutralKnowledgeRootPath } from '../workspace-state.ts'
import type { ExtractionFileRequest, ExtractionFileResult, ExtractionPool } from './extraction-pool.ts'
import type { KnowledgeStorageClient } from './storage-client.ts'

const { R_OK } = fsConstants

export const DEFAULT_DEBOUNCE_MS = 3_000
export const DEFAULT_WRITE_STABLE_MS = 300
export const DEFAULT_RECONCILE_INTERVAL_MS = 300_000
export const DEFAULT_CLOCK_JUMP_MS = 30_000

/** 写稳复核最多重排次数（规格 §6.1）。 */
const WRITE_STABLE_MAX_ATTEMPTS = 5
/** 单批同步变更超过该数量时折叠为一条 `sync_completed` 汇总事件。 */
const BATCH_EVENT_FOLD_THRESHOLD = 5
/** 时钟跳变检测周期（墙钟 vs 单调时钟）。 */
const CLOCK_CHECK_INTERVAL_MS = 30_000
/** 多库错峰：第 N 个库延迟 N * 该值后再对账。 */
const STAGGER_STEP_MS = 25
/** 单次 `listDocs` 分页上限（规格 §7.2 硬上限 200）。 */
const LIST_DOCS_PAGE = 200

/** `status_reason` 机器值（M-16：同样的值写进事件 `detail`）。 */
const CLOUD_DEHYDRATED_REASON = 'cloud-placeholder-dehydrated'
const FILE_TOO_LARGE_REASON = 'file-too-large'
const MAX_FILES_EXCEEDED_REASON = 'max-files-exceeded'
const VISION_DISABLED_RETRY_ALERT: AppendKnowledgeEventInput = {
  kind: 'file_skipped',
  level: 'warn',
  summary: '视觉转写已关闭，已停止剩余扫描件补跑',
  detail: 'knowledge-vision-disabled',
}

const IGNORED_FILE_NAMES: ReadonlySet<string> = new Set(['.ds_store', 'thumbs.db', 'desktop.ini'])
const IGNORED_DIRECTORY_NAMES: ReadonlySet<string> = new Set(['.git', 'node_modules', '__pycache__', '.hg', '.svn'])
const IGNORED_FILE_SUFFIXES: readonly string[] = ['.tmp', '.part', '.crdownload']

/** 同步引擎的统一错误（`code` 供 Host 路由直接回传）。 */
export class KnowledgeSyncError extends Error {
  readonly code: KnowledgeErrorCode

  constructor(code: KnowledgeErrorCode, message: string) {
    // 错误码前缀让 `toThrow(/knowledge-base-busy/)` 这类按码断言在跨层传播后仍成立。
    super(`${code}: ${message}`)
    this.name = 'KnowledgeSyncError'
    this.code = code
  }
}

export interface SyncWatcherHandle {
  on(event: 'change', listener: (eventType: string, filename: string | Buffer | null) => void): unknown
  on(event: 'error', listener: (error: Error) => void): unknown
  close(): void
}

export type SyncWatchFactory = (sourceDir: string) => SyncWatcherHandle

/**
 * 当前提取/转写上下文（M2-2 Task 6，I-1 / I-2 / I-3）：
 * 由 Host 按实时设置推导，引擎绝不缓存——`extractConfigHash` 的五处消费点
 * （跳过行、错误行、哈希探针短路、重绑对账）全部读取这里，而不是无参
 * `computeExtractConfigHash()`。
 */
export interface KnowledgeExtractContext {
  readonly extractConfigHash: string
  readonly visionEnabled: boolean
  readonly allowNetwork: boolean
  readonly visionConfig: ResolvedVisionConfig
  readonly maxVisionPdfPages: number
}

/** `retrySkipped` 的非阻塞结果：路由只读 `queuedCount`，单测/宿主 await `done`。 */
export interface RetrySkippedOutcome {
  readonly queuedCount: number
  readonly done: Promise<void>
}

function defaultExtractContext(): KnowledgeExtractContext {
  return {
    extractConfigHash: computeExtractConfigHash(),
    visionEnabled: false,
    allowNetwork: false,
    visionConfig: { enabled: false, visionModelId: '' },
    maxVisionPdfPages: MAX_VISION_PDF_PAGES,
  }
}

export interface KnowledgeSyncEngineOptions {
  readonly profileDir: string
  readonly storage: KnowledgeStorageClient
  readonly pool: ExtractionPool
  readonly maxFilesPerKb?: number
  readonly debounceMs?: number
  readonly writeStableMs?: number
  readonly reconcileIntervalMs?: number
  readonly clockJumpThresholdMs?: number
  readonly nowWall?: () => number
  readonly nowMono?: () => number
  readonly watchFactory?: SyncWatchFactory
  readonly detectCloudPlaceholder?: (filePath: string) => 'local' | 'dehydrated' | 'probe-unavailable'
  readonly cancelOrganizerForKb?: (kbId: string) => Promise<void>
  /**
   * 维护/重建/补跑共享停机序列的向量排空钩子（M2-3 Task 4）：在切片/FTS/向量
   * 任何替换发生之前 await（宿主注入 `backfiller.cancelAndDrainKb`）。缺省 no-op；
   * 排空失败只告警，绝不阻断停机序列。
   */
  readonly quiesceEmbeddingForKb?: (kbId: string) => Promise<void>
  /**
   * 阶段 1 对账真正提交后的统一回调（M1-2 Task 6）。
   *
   * `startup` / `debounce` / `periodic` / `manual` / `resume` / `rebind` 六种 trigger
   * 都只在事件写完、相位落定且 epoch 仍有效时调用；失败对账与 epoch 失效的中途返回不调用。
   */
  readonly onIndexCommitted?: (kbId: string) => void
  /**
   * 相位切换或同步/重建进度变化时的轻量状态通知（I-6：`syncing`/`rebuilding`、进度、
   * 以及后台 `watch-failed`/`source-unavailable`/`index-error`/`wiki-reset-pending`）。
   */
  readonly onStateChanged?: (kbId: string) => void
  /**
   * 事件落盘提交后的实时监听（`knowledge/event` 推送）。异常只告警：事件已写入，
   * 监听失败不得回滚同步主流程。
   */
  readonly onEventCommitted?: (kbId: string, event: KnowledgeEventRecord) => void
  readonly afterCommitBeforeReopenForTest?: () => void
  readonly failWikiResetOnceForTest?: () => void
  readonly walkSourceDirectoryForTest?: typeof walkSourceDirectory
  /**
   * 当前提取上下文（实时读取，绝不缓存）：缺省回落无视觉默认指纹，保持旧调用面。
   */
  readonly getExtractContext?: () => KnowledgeExtractContext
  /**
   * 视觉转写流水线（M2-2 Task 5）。Host 只创建**一个**实例并注入；引擎在普通同步、
   * 重建与补跑三条路径共用它（内部严格串行）。缺省时视觉工作不可能产生。
   */
  readonly visionTranscriber?: VisionTranscriber
}

export interface KnowledgeRuntimeState {
  readonly id: string
  readonly sourceDir: string
  readonly phase: KnowledgePhase
  readonly watchPaused: boolean
  readonly watching: boolean
  readonly lastSyncedAt?: string
  readonly lastError?: string
  /** `syncing` / `rebuilding` 期间的已完成/总数进度；其它相位不出现。 */
  readonly progress?: { readonly completed: number; readonly total: number }
  /** 视觉补跑从受理/准备到 finally 释放期间的权威在途标记（D-I2）。 */
  readonly retryingSkipped?: boolean
}

export interface SyncEngineMetrics {
  readonly fullRechunkCount: number
  readonly periodicReconcileCount: number
}

export interface KnowledgeSyncEngine {
  startKb(kb: KnowledgeBaseRecord): Promise<void>
  stopKb(kbId: string): Promise<void>
  /**
   * 删库专用停机序列（控制器裁决 M-4）：先完成常规停机（关 Watcher、清防抖与
   * dirty、排空提取 Worker 并等 FileHandle 关闭、等链尾），再取消该库在途整理，
   * 最后关闭 SQLite。Host 只负责随后的中立目录删除与注册表原子写。
   */
  shutdownKbForDelete(kbId: string): Promise<void>
  pauseWatch(kbId: string): Promise<void>
  resumeWatch(kbId: string, opts?: { readonly awaitReconcile?: boolean }): Promise<void>
  syncNow(kbId: string): Promise<void>
  /**
   * 重绑源目录运行态收敛（规格 §6.4；控制器终审裁决：注册表唯一写者为 Host）。
   * Host 先零副作用校验并拿到 `realSourceDir`，本方法再取维护门闩 + 停机序列，
   * 调用 `persist` 让 Host 原子写回注册表并更新内存（失败则完全保留旧绑定与
   * 旧数据），随后重探大小写、保留索引/wiki 做禁用跨目录重命名猜配的全量对账，
   * 最后更新 runtime 记录。落盘后收敛失败不回滚：磁盘与内存都保持新
   * `sourceDir`，由下次启动对账自愈。
   */
  rebindSourceDir(
    kbId: string,
    newSourceDir: string,
    realSourceDir: string,
    persist: () => Promise<void>,
  ): Promise<void>
  rebuildIndex(kbId: string): Promise<void>
  /**
   * 视觉补跑闭环（M2-2 R-1 选 B）：只选六种视觉原因的 skipped/partial 文档，
   * 绕过 size+mtime 缓存重提取。同步段校验并占维护锁后立即返回 `queuedCount`；
   * `done` 结算整批（宿主负责消费拒绝 + 摘门闩 + 解锁后通知整理）。
   */
  retrySkipped(kbId: string): Promise<RetrySkippedOutcome>
  /** 中止该库在途补跑（abort 信号 + 排空 Extraction Worker），并等待其 `done` 前的取消完成。 */
  cancelRetrySkipped(kbId: string): Promise<void>
  handleSystemResume(): Promise<void>
  onSystemResume(listener: () => void): () => void
  checkClockJump(): Promise<boolean>
  acquireLifecycleLock(kbId: string, mode: 'maintain' | 'delete'): Promise<() => void>
  /**
   * 写入四个整理相位之一。runtime 不 live、维护/删除锁或 recovery 相位时返回 false，
   * 且不改动原相位；Host 只做委托。
   */
  setOrganizerPhase(kbId: string, phase: KnowledgeOrganizerPhase): boolean
  /** 仅当当前仍是四个整理相位之一时恢复 `idlePhase(runtime)`，绝不覆盖同步/恢复相位。 */
  clearOrganizerPhase(kbId: string): void
  getState(kbId: string): KnowledgeRuntimeState | undefined
  getMetricsForTest(kbId: string): SyncEngineMetrics
  setCaseSensitiveForTest(kbId: string, caseSensitive: boolean): void
  simulateWatchErrorForTest(kbId: string, err: Error): void
  dispose(): Promise<void>
}

type ReconcileTrigger = 'startup' | 'debounce' | 'periodic' | 'manual' | 'resume' | 'rebind'

interface ReconcileOptions {
  /** 重绑对账必须禁用跨目录 1 对 1 重命名猜配（规格 §6.4）。 */
  readonly allowRename: boolean
  readonly trigger: ReconcileTrigger
}

interface Runtime {
  record: KnowledgeBaseRecord
  phase: KnowledgePhase
  watchPaused: boolean
  caseSensitive: boolean
  /** Test hook: rebind must not replace a case-sensitivity value pinned by tests. */
  caseSensitivePinned: boolean
  watcher: SyncWatcherHandle | undefined
  watchFailed: boolean
  sourceUnavailable: boolean
  dirtyPaths: Set<string>
  debounceTimer: NodeJS.Timeout | undefined
  staggerCancels: Set<() => void>
  stableCancels: Set<() => void>
  lastSyncedAt?: string
  lastError?: string
  /** `syncing` / `rebuilding` 期间的已完成/总数进度；相位落定后清除。 */
  progress?: { completed: number; total: number }
  chain: Promise<void>
  epoch: number
  maintaining: boolean
  /** C-I1：按运行代际取消普通/重建/补跑的 Host 视觉工作；停机先中止旧代际再等链尾。 */
  visionAbort: AbortController
  /** D-I2：补跑受理/准备到 finally 释放的权威在途标记。 */
  retryingSkipped: boolean
  stopped: boolean
  metrics: { fullRechunkCount: number; periodicReconcileCount: number }
}

/** 目录遍历的内置忽略规则（规格 §6.1；文件名按小写比较覆盖 Windows `Desktop.ini`/`THUMBS.DB`，M-4）。 */
function shouldIgnoreSourceEntry(_relPath: string, name: string, isDir: boolean): boolean {
  if (isDir) return IGNORED_DIRECTORY_NAMES.has(name)
  const lower = name.toLowerCase()
  if (IGNORED_FILE_NAMES.has(lower)) return true
  if (name.startsWith('~$')) return true
  return IGNORED_FILE_SUFFIXES.some(suffix => lower.endsWith(suffix))
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function errorCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null) return undefined
  const code = (error as { code?: unknown }).code
  return typeof code === 'string' ? code : undefined
}

function normalizeNumber(value: number | undefined, fallback: number, min: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback
  return Math.max(min, Math.trunc(value))
}

function normalizeCap(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return MAX_FILES_PER_KB
  return Math.max(0, Math.trunc(value))
}

function formatFromRelPath(relPath: string): string {
  return extname(relPath).replace(/^\./u, '')
}

function isSteadyPhase(phase: KnowledgePhase): boolean {
  return phase === 'watching'
    || phase === 'syncing'
    || phase === 'watch-paused'
    || phase === 'watch-failed'
    || phase === 'source-unavailable'
}

function isOrganizerPhase(phase: KnowledgePhase): phase is KnowledgeOrganizerPhase {
  return phase === 'waiting-turn-slot'
    || phase === 'organizing'
    || phase === 'blocked-no-model'
    || phase === 'blocked-network'
}

function needsRecovery(phase: KnowledgePhase): boolean {
  return phase === 'wiki-reset-pending' || phase === 'index-error'
}

function isSourceMissingError(error: unknown): boolean {
  const code = errorCode(error)
  return code === 'ENOENT' || code === 'ENOTDIR' || code === 'EACCES' || code === 'EPERM'
}

/** 源目录可读性探测：目录存在且可读取/遍历。较 host.sourceUnavailableFor（仅 R_OK）多要求 POSIX X_OK 遍历权限——补跑需访问目录内文件，故 fail-closed 更严；正常目录无差异。 */
async function isSourceDirReadable(sourceDir: string): Promise<boolean> {
  try {
    const info = await stat(sourceDir)
    if (!info.isDirectory()) return false
    const mode = process.platform === 'win32' ? fsConstants.R_OK : (fsConstants.R_OK | fsConstants.X_OK)
    await access(sourceDir, mode)
    return true
  } catch {
    return false
  }
}

async function isWalkedSourceUnavailable(
  sourceDir: string,
  walked: WalkSourceDirectoryResult,
): Promise<boolean> {
  const rootBroken = walked.skipped.some(entry => entry.relPath === ''
    && (entry.reason === 'read-error' || entry.reason === 'not-regular-file'))
  if (rootBroken) return true
  // 与 G4-I3 同口径：若源目录在 walkSourceDirectory 已完成 readdir 后、子项 lstat/readdir 前失盘或失权，
  // skipped 只记子路径 read-error 而非 relPath === ''。此处回查 isSourceDirReadable 防止误把整库当作空目录清空，
  // 同时在根目录可读时保留 §2.3 单文件/单子目录读错隔离。
  if (walked.skipped.some(entry => entry.reason === 'read-error')) {
    return !(await isSourceDirReadable(sourceDir))
  }
  return false
}

/** 单文件处理结果（`indexed` 已写库，`skipped`/`failed` 只产生告警）。 */
type FileOutcome =
  | { readonly kind: 'indexed'; readonly status: string }
  | { readonly kind: 'short-circuit' }
  | { readonly kind: 'skipped'; readonly reason: string }
  | { readonly kind: 'failed'; readonly reason: string; readonly error?: string }
  | { readonly kind: 'source-unavailable' }
  | { readonly kind: 'aborted' }

/** 一次对账的变更计划。 */
interface ReconcilePlan {
  readonly deletes: DocumentRecordSummary[]
  readonly upserts: Array<{ readonly file: WalkedSourceFile; readonly existing?: DocumentRecordSummary }>
  readonly caseRenames: Array<{ readonly doc: DocumentRecordSummary; readonly file: WalkedSourceFile }>
  rename?: { readonly doc: DocumentRecordSummary; readonly file: WalkedSourceFile }
  readonly capSkipped: number
}

/** 事件缓冲：大批量变更时只保留一条 `sync_completed` 汇总，库级通知与告警始终逐条记。 */
interface SyncReport {
  changeCount: number
  probeLogged: boolean
  readonly infoEvents: AppendKnowledgeEventInput[]
  readonly systemEvents: AppendKnowledgeEventInput[]
  readonly alertEvents: AppendKnowledgeEventInput[]
}

/**
 * 创建同步引擎。所有外部效应（存储、提取、注册表、事件）都通过注入的客户端完成，
 * 计时器与磁盘监听只在显式 `startKb` / `resumeWatch` 后启动，`dispose` 幂等。
 */
export function createKnowledgeSyncEngine(opts: KnowledgeSyncEngineOptions): KnowledgeSyncEngine {
  const profileDir = opts.profileDir
  const storage = opts.storage
  const pool = opts.pool
  const debounceMs = normalizeNumber(opts.debounceMs, DEFAULT_DEBOUNCE_MS, 0)
  const writeStableMs = normalizeNumber(opts.writeStableMs, DEFAULT_WRITE_STABLE_MS, 0)
  const reconcileIntervalMs = normalizeNumber(opts.reconcileIntervalMs, DEFAULT_RECONCILE_INTERVAL_MS, 1)
  const clockJumpThresholdMs = normalizeNumber(opts.clockJumpThresholdMs, DEFAULT_CLOCK_JUMP_MS, 0)
  const maxFilesPerKb = normalizeCap(opts.maxFilesPerKb)
  const nowWall = opts.nowWall ?? ((): number => Date.now())
  const nowMono = opts.nowMono ?? ((): number => performance.now())
  const watchFactory: SyncWatchFactory = opts.watchFactory
    ?? ((sourceDir: string) => watch(sourceDir, { recursive: true }))
  const probeCloud = opts.detectCloudPlaceholder ?? ((filePath: string) => detectCloudPlaceholder(filePath))
  const cancelOrganizerForKb = opts.cancelOrganizerForKb
  const quiesceEmbeddingForKb = opts.quiesceEmbeddingForKb
  const onIndexCommitted = opts.onIndexCommitted
  const onStateChanged = opts.onStateChanged
  const onEventCommitted = opts.onEventCommitted
  const getExtractContext = opts.getExtractContext ?? defaultExtractContext
  const visionTranscriber = opts.visionTranscriber
  const walkDir = opts.walkSourceDirectoryForTest ?? walkSourceDirectory
  /** 每库至多一个在途补跑；`cancelRetrySkipped` / `dispose` 以此中止整批。 */
  const retryControllers = new Map<string, AbortController>()

  function notifyStateChanged(runtime: Runtime): void {
    if (isRuntimeLive(runtime)) onStateChanged?.(runtime.record.id)
  }

  const runtimes = new Map<string, Runtime>()
  const startInFlight = new Map<string, Promise<void>>()
  const locks = new Map<string, { readonly mode: 'maintain' | 'delete' }>()
  const listeners = new Set<() => void>()
  const staggerTimers = new Set<NodeJS.Timeout>()
  let lastWall = nowWall()
  let lastMono = nowMono()
  let disposed = false

  function kbDirOf(kbId: string): string {
    return neutralKnowledgeRootPath(profileDir, kbId)
  }

  /** 事件监听按库归属：只认仍存活的 runtime，已停机/删除的库不推送。 */
  function kbIdOfDir(kbDir: string): string | undefined {
    for (const kbId of runtimes.keys()) {
      if (kbDirOf(kbId) === kbDir) return kbId
    }
    return undefined
  }

  function idlePhase(runtime: Runtime): KnowledgePhase {
    if (runtime.watchPaused) return 'watch-paused'
    if (runtime.sourceUnavailable) return 'source-unavailable'
    if (runtime.watchFailed) return 'watch-failed'
    return 'watching'
  }

  function settlePhase(runtime: Runtime): void {
    if (runtime.maintaining) return
    if (needsRecovery(runtime.phase)) return
    // 整理相位由 organizer 的 Host/SyncEngine 窄接口维护，对账结束不得刷回空闲相位。
    if (isOrganizerPhase(runtime.phase)) return
    runtime.phase = idlePhase(runtime)
    delete runtime.progress
  }

  /**
   * 写入整理相位：live、非维护/删除锁、非 recovery 时才生效。
   * 返回 false 表示未写入，调用方不应假设相位已改变。
   */
  function setOrganizerPhase(kbId: string, phase: KnowledgeOrganizerPhase): boolean {
    const runtime = runtimes.get(kbId)
    if (runtime === undefined || !isRuntimeLive(runtime)) return false
    if (runtime.maintaining || runtime.stopped || locks.has(kbId)) return false
    if (needsRecovery(runtime.phase)) return false
    runtime.phase = phase
    return true
  }

  /** 仅恢复仍由整理持有的相位；syncing/rebuilding/recovery 与其它同步相位原样保留。 */
  function clearOrganizerPhase(kbId: string): void {
    const runtime = runtimes.get(kbId)
    if (runtime === undefined) return
    if (!isOrganizerPhase(runtime.phase)) return
    runtime.phase = idlePhase(runtime)
  }

  function requireRuntime(kbId: string): Runtime {
    const runtime = runtimes.get(kbId)
    if (runtime === undefined) {
      throw new KnowledgeSyncError('knowledge-base-not-found', `knowledge base ${kbId} is not started`)
    }
    return runtime
  }

  function enqueue(runtime: Runtime, task: () => Promise<void>): Promise<void> {
    const run = runtime.chain.then(task, task)
    runtime.chain = run.then(() => undefined, () => undefined)
    return run
  }

  async function appendEvent(kbDir: string, input: AppendKnowledgeEventInput): Promise<void> {
    try {
      const record = await appendKnowledgeEvent(kbDir, input)
      const kbId = kbIdOfDir(kbDir)
      // 已停机/已删库的晚到事件仍落盘，但不再对外推送（fail closed）。
      if (kbId !== undefined) onEventCommitted?.(kbId, record)
    } catch (error) {
      // 事件日志写失败绝不阻断同步主流程。
      console.warn(`[knowledge] sync event append failed for ${kbDir}: ${String(error)}`)
    }
  }

  /** 仅在 runtime 仍存活时追加事件，防止异步 watcher 错误或晚到回调复活已删除的库目录（I-1）。 */
  async function appendRuntimeEvent(runtime: Runtime, input: AppendKnowledgeEventInput): Promise<void> {
    if (!isRuntimeLive(runtime)) return
    await appendEvent(kbDirOf(runtime.record.id), input)
  }

  function closeWatcher(runtime: Runtime): void {
    const watcher = runtime.watcher
    runtime.watcher = undefined
    if (watcher === undefined) return
    try {
      watcher.close()
    } catch {
      // 句柄可能已自行关闭。
    }
  }

  function isRuntimeLive(runtime: Runtime): boolean {
    return !disposed && !runtime.stopped && runtimes.get(runtime.record.id) === runtime
  }

  // C-I1：中止旧代际视觉工作并换新信号，必须在等待 chain 之前同步调用。
  function rotateRuntimeVision(runtime: Runtime): void {
    runtime.visionAbort.abort()
    runtime.visionAbort = new AbortController()
  }

  function canRunBackgroundSync(runtime: Runtime): boolean {
    return isRuntimeLive(runtime)
      && !runtime.watchPaused
      && !runtime.maintaining
      && !locks.has(runtime.record.id)
  }

  function cancelRuntimeStaggerTimers(runtime: Runtime): void {
    for (const cancel of [...runtime.staggerCancels]) cancel()
    runtime.staggerCancels.clear()
  }

  function cancelRuntimeStableTimers(runtime: Runtime): void {
    for (const cancel of [...runtime.stableCancels]) cancel()
    runtime.stableCancels.clear()
  }

  function waitCancellableStable(runtime: Runtime, delayMs: number): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      let settled = false
      const timer = setTimeout(() => {
        if (settled) return
        settled = true
        runtime.stableCancels.delete(cancel)
        resolve(true)
      }, delayMs)
      const cancel = (): void => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        runtime.stableCancels.delete(cancel)
        resolve(false)
      }
      runtime.stableCancels.add(cancel)
    })
  }

  function scheduleRuntimeStagger(
    runtime: Runtime,
    delayMs: number,
    action: () => void,
    onCancel?: () => void,
  ): void {
    let settled = false
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      staggerTimers.delete(timer)
      runtime.staggerCancels.delete(cancel)
      action()
    }, delayMs)
    const cancel = (): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      staggerTimers.delete(timer)
      runtime.staggerCancels.delete(cancel)
      onCancel?.()
    }
    staggerTimers.add(timer)
    runtime.staggerCancels.add(cancel)
  }

  function ensureWatcher(runtime: Runtime): void {
    // C-5 修复：`index-error` 恢复态不重新挂起 Watcher。
    if (
      !isRuntimeLive(runtime)
      || runtime.watchPaused
      || runtime.sourceUnavailable
      || runtime.maintaining
      || runtime.phase === 'index-error'
      || locks.has(runtime.record.id)
    ) return
    if (runtime.watcher !== undefined) return
    try {
      const watcher = watchFactory(runtime.record.sourceDir)
      watcher.on('change', (_eventType: string, filename: string | Buffer | null) => {
        // M-4：忽略已关闭旧 Watcher 晚到的事件。
        if (runtime.watcher !== watcher) return
        onWatcherEvent(runtime, filename)
      })
      watcher.on('error', (error: Error) => {
        if (runtime.watcher !== watcher) return
        onWatcherError(runtime, error)
      })
      runtime.watcher = watcher
      runtime.watchFailed = false
    } catch (error) {
      runtime.watchFailed = true
      runtime.lastError = describeError(error)
      settlePhase(runtime)
      notifyStateChanged(runtime)
      void appendRuntimeEvent(runtime, {
        kind: 'watch_failed',
        level: 'warn',
        summary: `文件监听不可用，已降级为定时/手动同步: ${describeError(error)}`,
      })
    }
  }

  function onWatcherError(runtime: Runtime, error: Error): void {
    closeWatcher(runtime)
    runtime.watchFailed = true
    runtime.lastError = describeError(error)
    settlePhase(runtime)
    notifyStateChanged(runtime)
    void appendRuntimeEvent(runtime, {
      kind: 'watch_failed',
      level: 'warn',
      summary: `文件监听失败，已降级为定时/手动同步: ${describeError(error)}`,
    })
  }

  function clearDebounce(runtime: Runtime): void {
    if (runtime.debounceTimer === undefined) return
    clearTimeout(runtime.debounceTimer)
    runtime.debounceTimer = undefined
  }

  function onWatcherEvent(runtime: Runtime, filename: string | Buffer | null): void {
    if (!canRunBackgroundSync(runtime)) return
    const name = typeof filename === 'string' ? filename : filename === null ? '' : filename.toString()
    if (name !== '') runtime.dirtyPaths.add(name)
    clearDebounce(runtime)
    const scheduledEpoch = runtime.epoch
    runtime.debounceTimer = setTimeout(() => {
      runtime.debounceTimer = undefined
      void enqueue(runtime, async () => {
        if (runtime.epoch !== scheduledEpoch || !canRunBackgroundSync(runtime)) {
          runtime.dirtyPaths.clear()
          return
        }
        // M-4：只快照并清除本次复核的路径，不丢弃等待期间新到达的变更事件。
        const snapshotNames = [...runtime.dirtyPaths]
        for (const item of snapshotNames) runtime.dirtyPaths.delete(item)
        await waitForWriteStable(runtime, snapshotNames, scheduledEpoch)
        // I-3：写稳等待期间若发生暂停、维护、删库或退场，绝不继续发起全量对账。
        if (runtime.epoch !== scheduledEpoch || !canRunBackgroundSync(runtime)) return
        await enqueueReconcileNow(runtime, { allowRename: true, trigger: 'debounce' }, scheduledEpoch)
      }).catch(() => undefined)
    }, debounceMs)
  }

  async function statSnapshot(runtime: Runtime, names: readonly string[]): Promise<Map<string, string>> {
    const snapshot = new Map<string, string>()
    for (const name of names) {
      // M-4：仅跳过真正的 `..` 路径段，避免误跳合法文件名如 `report..v2.md`。
      if (name === '' || isAbsolute(name) || name.split(/[/\\]/u).includes('..')) {
        snapshot.set(name, '')
        continue
      }
      try {
        const info = await lstat(join(runtime.record.sourceDir, name))
        snapshot.set(name, `${String(info.size)}:${String(info.mtimeMs)}`)
      } catch {
        snapshot.set(name, 'missing')
      }
    }
    return snapshot
  }

  function sameSnapshot(left: Map<string, string>, right: Map<string, string>): boolean {
    if (left.size !== right.size) return false
    for (const [key, value] of left) {
      if (right.get(key) !== value) return false
    }
    return true
  }

  async function waitForWriteStable(
    runtime: Runtime,
    names: readonly string[],
    scheduledEpoch: number,
  ): Promise<void> {
    if (names.length === 0 || writeStableMs === 0) return
    let previous = await statSnapshot(runtime, names)
    for (let attempt = 0; attempt < WRITE_STABLE_MAX_ATTEMPTS; attempt += 1) {
      const completed = await waitCancellableStable(runtime, writeStableMs)
      if (!completed || runtime.epoch !== scheduledEpoch || !canRunBackgroundSync(runtime)) return
      const next = await statSnapshot(runtime, names)
      if (sameSnapshot(previous, next)) return
      previous = next
    }
  }

  async function listAllDocs(kbId: string): Promise<DocumentRecordSummary[]> {
    const all: DocumentRecordSummary[] = []
    let offset = 0
    for (;;) {
      const page = await storage.listDocs(kbId, { limit: LIST_DOCS_PAGE, offset })
      all.push(...page.docs)
      offset += page.docs.length
      if (page.docs.length === 0 || all.length >= page.total) return all
    }
  }

  async function ensureStorageReady(runtime: Runtime): Promise<void> {
    if (!needsRecovery(runtime.phase)) return
    const kbId = runtime.record.id
    const kbDir = kbDirOf(kbId)
    if (runtime.phase === 'index-error') {
      const opened = await storage.openKb(kbId, kbDir)
      if (!opened.ok) {
        runtime.phase = 'index-error'
        runtime.lastError = opened.error
        notifyStateChanged(runtime)
        throw new KnowledgeSyncError('index-error', opened.error)
      }
      runtime.phase = opened.wikiResetPending ? 'wiki-reset-pending' : idlePhase(runtime)
      notifyStateChanged(runtime)
    }
    if (runtime.phase === 'wiki-reset-pending') {
      const reset = await storage.retryPendingWikiReset(kbId, kbDir)
      if (!reset.ok) {
        runtime.phase = 'wiki-reset-pending'
        runtime.lastError = reset.error
        notifyStateChanged(runtime)
        await appendEvent(kbDir, {
          kind: 'wiki_reset_failed',
          level: 'error',
          summary: `知识视图重置失败，等待重试: ${reset.error}`,
        })
        throw new KnowledgeSyncError('wiki-reset-pending', reset.error)
      }
      runtime.phase = idlePhase(runtime)
      notifyStateChanged(runtime)
    }
  }

  function normalizeRelPath(runtime: Runtime, relPath: string): string {
    return runtime.caseSensitive ? relPath : foldAsciiPath(relPath)
  }

  /**
   * 单库文件上限预算分配（I-6 修复）：
   * 盘上存活的已入库文档全部保留且继续正常对账/更新（绝不删除、绝不冻结编辑），
   * 仅在 `survivingExisting + newAccepted < maxFilesPerKb` 剩余配额内接收新文件，
   * 防止新增字典序靠前文件导致库内文档数无界膨胀。
   */
  function selectFilesWithinCap(
    walked: readonly WalkedSourceFile[],
    existingKeys: ReadonlySet<string>,
    norm: (relPath: string) => string,
  ): { readonly selected: WalkedSourceFile[]; readonly capSkipped: number } {
    const survivingExisting: WalkedSourceFile[] = []
    const candidatesNew: WalkedSourceFile[] = []
    for (const file of walked) {
      if (existingKeys.has(norm(file.relPath))) survivingExisting.push(file)
      else candidatesNew.push(file)
    }
    const newBudget = Math.max(0, maxFilesPerKb - survivingExisting.length)
    const acceptedNew = candidatesNew.slice(0, newBudget)
    const capSkipped = candidatesNew.length - acceptedNew.length
    return {
      selected: [...survivingExisting, ...acceptedNew],
      capSkipped,
    }
  }

  function skippedInput(runtime: Runtime, file: WalkedSourceFile, reason: string): UpsertDocumentInput {
    return {
      relPath: file.relPath,
      normPath: normalizeRelPath(runtime, file.relPath),
      sha256: '',
      size: file.size,
      mtimeMs: file.mtimeMs,
      format: formatFromRelPath(file.relPath),
      extractMode: 'none',
      extractConfigHash: getExtractContext().extractConfigHash,
      status: 'skipped',
      statusReason: reason,
      chunks: [],
    }
  }

  /** 重建时的单文件提取失败行：保留文件元数据，`status_reason` 记机器原因。 */
  function errorInput(runtime: Runtime, file: WalkedSourceFile, reason: string): UpsertDocumentInput {
    return {
      relPath: file.relPath,
      normPath: normalizeRelPath(runtime, file.relPath),
      sha256: '',
      size: file.size,
      mtimeMs: file.mtimeMs,
      format: formatFromRelPath(file.relPath),
      extractMode: 'none',
      extractConfigHash: getExtractContext().extractConfigHash,
      status: 'error',
      statusReason: reason,
      chunks: [],
    }
  }

  /**
   * 单文件失败分类（规格 §2.3 / §5.3(1) / §6.2 / §10）：
   * - `aborted`：维护/退场中止（重建必须放弃并回滚）；
   * - `record-too-large`：超 50 MB 预算，落 `skipped` 行并记告警；
   * - `skip`：越界符号链接 / 环 / 非普通文件，不落 `documents` 行，只记跳过告警；
   * - `retryable`：`inode-replaced` 属并发替换瞬态失败，不锁死为 `error` 行，
   *   只记 `file_error` 告警，由下一次防抖/对账自动重试；
   * - `record-error`：`extract-timeout` / `worker-crashed` / `read-error` 等
   *   单文件失败（含确定性 OOM / 崩溃文件），落 `error` 行（保留 `(size, mtimeMs)`
   *   避免 5 分钟周期对账反复超时或打崩 Worker）并记告警。
   */
  function classifyFailure(
    reason: string,
  ): 'skip' | 'record-too-large' | 'aborted' | 'retryable' | 'record-error' {
    if (reason === 'file-too-large') return 'record-too-large'
    if (reason === 'symlink-outside-source' || reason === 'symlink-loop' || reason === 'not-regular-file') return 'skip'
    if (reason === 'aborted') return 'aborted'
    if (reason === 'inode-replaced') return 'retryable'
    return 'record-error'
  }

  function isTransientVisionFailure(reason: string | undefined): boolean {
    return reason === 'vision-failed' || reason === 'vision-network-blocked' || reason === 'vision-native-unavailable'
  }

  // Unexpected failures must retain text without losing the same-configuration retry entry.
  async function transcribeVisionWork(
    runtime: Runtime,
    relPath: string,
    visionWork: ExtractionVisionWork,
    ctx: KnowledgeExtractContext,
    extracted: Extract<ExtractionFileResult, { readonly doc: unknown }>,
    alerts: AppendKnowledgeEventInput[],
    signal?: AbortSignal,
  ): Promise<VisionTranscribeResult | undefined> {
    if (visionTranscriber === undefined) return undefined
    let result: VisionTranscribeResult
    try {
      result = await visionTranscriber.transcribe({
        kbId: runtime.record.id,
        relPath,
        extractConfigHash: ctx.extractConfigHash,
        maxDocTextBytes: MAX_DOC_TEXT_BYTES,
        visionWork,
        visionConfig: ctx.visionConfig,
        allowNetwork: ctx.allowNetwork,
        maxVisionPdfPages: ctx.maxVisionPdfPages,
        ...(signal === undefined ? {} : { signal }),
      })
    } catch (error) {
      if (signal?.aborted === true || !isRuntimeLive(runtime)) return undefined
      result = {
        ...extracted.doc,
        chunks: extracted.chunks,
        truncated: extracted.truncated,
        status: extracted.chunks.length > 0 ? 'partial' : 'skipped',
        statusReason: 'vision-failed',
        extractConfigHash: computeExtractConfigHash({ visionEnabled: false }),
        transcribedVisionPages: 0,
        warning: maskSecrets(describeError(error)),
      }
    }
    const failed = isTransientVisionFailure(result.statusReason)
    if (failed || result.warning !== undefined) {
      const detail = maskSecrets([result.statusReason, result.warning].filter(Boolean).join(': '))
      alerts.push({
        kind: failed ? 'file_error' : 'file_skipped',
        level: failed ? 'error' : 'warn',
        summary: `视觉转写${failed ? '失败' : '提示'}（${detail}）: ${relPath}`,
        detail,
        relPath,
      })
    }
    return result
  }

  async function prepareFile(
    runtime: Runtime,
    file: WalkedSourceFile,
    existing: DocumentRecordSummary | undefined,
    report: SyncReport,
    epoch: number,
  ): Promise<FileOutcome> {
    if (runtime.epoch !== epoch || !isRuntimeLive(runtime)) return { kind: 'aborted' }
    const kbId = runtime.record.id
    const probe: CloudPlaceholderState = probeCloud(file.absPath)
    if (probe === 'dehydrated') {
      // 规格 §6.1：未水合占位文件绝不 open() / 解析，只记 skipped。
      if (runtime.epoch !== epoch || !isRuntimeLive(runtime)) return { kind: 'aborted' }
      await storage.upsertDocument(kbId, skippedInput(runtime, file, CLOUD_DEHYDRATED_REASON))
      return { kind: 'skipped', reason: CLOUD_DEHYDRATED_REASON }
    }
    if (probe === 'probe-unavailable' && !report.probeLogged) {
      report.probeLogged = true
      report.systemEvents.push({
        kind: 'cloud_probe_unavailable',
        level: 'info',
        summary: '云盘占位属性探针不可用，按普通本地文件继续索引',
        detail: 'cloud-placeholder-probe-unavailable',
      })
    }

    const ctx = getExtractContext()
    const request: ExtractionFileRequest = {
      sourceRoot: runtime.record.sourceDir,
      filePath: file.absPath,
      relPath: file.relPath,
      caseSensitive: runtime.caseSensitive,
      extractConfigHash: ctx.extractConfigHash,
      visionEnabled: ctx.visionEnabled,
      maxVisionPdfPages: ctx.maxVisionPdfPages,
    }

    if (existing !== undefined && existing.sha256 !== '') {
      // 先算 sha256（M-9 hash-only 通道）：内容与提取配置都没变时只更新元数据，
      // 零重切、零清向量、零清 organized_sha256（重绑短路即依赖这条路径）。
      const hashProbe = await pool.extractFile(kbId, { ...request, hashOnly: true })
      if (runtime.epoch !== epoch || !isRuntimeLive(runtime)) return { kind: 'aborted' }
      if (!hashProbe.ok) {
        const action = classifyFailure(hashProbe.reason)
        if (action === 'record-too-large') {
          await storage.upsertDocument(kbId, skippedInput(runtime, file, FILE_TOO_LARGE_REASON))
          return { kind: 'skipped', reason: FILE_TOO_LARGE_REASON }
        }
        if (action === 'skip') return { kind: 'skipped', reason: hashProbe.reason }
        if (action === 'aborted') return { kind: 'aborted' }
        // G4-I3：源目录整体不可读时绝不落粘滞 error 行覆盖已索引切片（errorInput 保留
        // size/mtimeMs，对账门闩不会因盘挂回来而重提）。单文件权限失败仍按 §2.3 隔离。
        if (hashProbe.reason === 'read-error' && !(await isSourceDirReadable(runtime.record.sourceDir))) {
          return { kind: 'source-unavailable' }
        }
        if (action === 'record-error') {
          await storage.upsertDocument(kbId, errorInput(runtime, file, hashProbe.reason))
        }
        return {
          kind: 'failed',
          reason: hashProbe.reason,
          ...(hashProbe.error === undefined ? {} : { error: hashProbe.error }),
        }
      }
      if (hashProbe.hashOnly === true
        && existing.sha256 === hashProbe.sha256
        && existing.extractConfigHash === ctx.extractConfigHash) {
        await storage.updateDocumentMetadata(kbId, file.relPath, hashProbe.size, hashProbe.mtimeMs)
        return { kind: 'short-circuit' }
      }
    }

    if (runtime.epoch !== epoch || !isRuntimeLive(runtime)) return { kind: 'aborted' }
    const extracted: ExtractionFileResult = await pool.extractFile(kbId, request)
    if (runtime.epoch !== epoch || !isRuntimeLive(runtime)) return { kind: 'aborted' }
    if (!extracted.ok) {
      const action = classifyFailure(extracted.reason)
      if (action === 'record-too-large') {
        await storage.upsertDocument(kbId, skippedInput(runtime, file, FILE_TOO_LARGE_REASON))
        return { kind: 'skipped', reason: FILE_TOO_LARGE_REASON }
      }
      if (action === 'skip') return { kind: 'skipped', reason: extracted.reason }
      if (action === 'aborted') return { kind: 'aborted' }
      if (extracted.reason === 'read-error' && !(await isSourceDirReadable(runtime.record.sourceDir))) {
        return { kind: 'source-unavailable' }
      }
      if (action === 'record-error') {
        await storage.upsertDocument(kbId, errorInput(runtime, file, extracted.reason))
      }
      return {
        kind: 'failed',
        reason: extracted.reason,
        ...(extracted.error === undefined ? {} : { error: extracted.error }),
      }
    }
    if (extracted.hashOnly === true) return { kind: 'failed', reason: 'read-error' }

    // I-1 / hy4-2-I-1：有视觉工作且视觉开启时以转写结果落库（页数取转写结果，
    // 仅无 visionWork 的纯提取路径才回退 Worker 的页数字段）。
    const transcribed = extracted.visionWork !== undefined && ctx.visionEnabled
      ? await transcribeVisionWork(runtime, file.relPath, extracted.visionWork, ctx, extracted, report.alertEvents, runtime.visionAbort.signal)
      : undefined
    if (runtime.epoch !== epoch || !isRuntimeLive(runtime)) return { kind: 'aborted' }
    const doc = transcribed ?? extracted.doc

    const input: UpsertDocumentInput = {
      relPath: file.relPath,
      normPath: normalizeRelPath(runtime, file.relPath),
      sha256: extracted.sha256,
      size: extracted.size,
      mtimeMs: extracted.mtimeMs,
      format: doc.format,
      extractMode: doc.extractMode,
      extractConfigHash: doc.extractConfigHash,
      status: doc.status,
      ...(doc.statusReason === undefined ? {} : { statusReason: doc.statusReason }),
      ...(doc.parsedPages === undefined ? {} : { parsedPages: doc.parsedPages }),
      ...(doc.totalPages === undefined ? {} : { totalPages: doc.totalPages }),
      chunks: transcribed === undefined ? extracted.chunks : transcribed.chunks,
    }
    await storage.upsertDocument(kbId, input)
    // 控制器裁决 M-9：只有真正完整提取 + 写库才 +1，短路路径不增计数。
    runtime.metrics.fullRechunkCount += 1
    return { kind: 'indexed', status: input.status }
  }

  async function planReconcile(
    runtime: Runtime,
    opts: ReconcileOptions,
    docs: readonly DocumentRecordSummary[],
    walked: readonly WalkedSourceFile[],
    report: SyncReport,
    epoch: number,
  ): Promise<ReconcilePlan> {
    const norm = (relPath: string): string => normalizeRelPath(runtime, relPath)
    const existingByKey = new Map<string, DocumentRecordSummary>()
    for (const doc of docs) existingByKey.set(norm(doc.relPath), doc)

    const { selected, capSkipped } = selectFilesWithinCap(walked, new Set(existingByKey.keys()), norm)

    const diskByExactPath = new Map<string, WalkedSourceFile>()
    const diskByKey = new Map<string, WalkedSourceFile>()
    for (const file of selected) {
      diskByExactPath.set(file.relPath, file)
      diskByKey.set(norm(file.relPath), file)
    }

    const deletes: DocumentRecordSummary[] = []
    const upserts: Array<{ readonly file: WalkedSourceFile; readonly existing?: DocumentRecordSummary }> = []
    const caseRenames: Array<{ readonly doc: DocumentRecordSummary; readonly file: WalkedSourceFile }> = []
    const added: WalkedSourceFile[] = []

    for (const doc of docs) {
      // I-9：先按精确 relPath 匹配，再按大小写折叠键匹配（避免误判大小写重命名）。
      const file = diskByExactPath.get(doc.relPath) ?? diskByKey.get(norm(doc.relPath))
      if (file === undefined) {
        deletes.push(doc)
        continue
      }
      if (file.relPath !== doc.relPath) {
        // 大小写不敏感卷上的仅大小写重命名：同 norm 键、不同拼写。
        caseRenames.push({ doc, file })
        continue
      }
      if (file.size !== doc.size || file.mtimeMs !== doc.mtimeMs) {
        upserts.push({ file, existing: doc })
      } else if (doc.status === 'skipped' && doc.statusReason === CLOUD_DEHYDRATED_REASON) {
        // I-9 修复：OneDrive 占位文件水合后 `(size, mtimeMs)` 不变；允许重探属性并在已水合时重索引。
        const cloudState = probeCloud(file.absPath)
        if (cloudState === 'probe-unavailable' && !report.probeLogged) {
          report.probeLogged = true
          report.systemEvents.push({
            kind: 'cloud_probe_unavailable',
            level: 'info',
            summary: '云盘占位属性探针不可用，按普通本地文件继续索引',
            detail: 'cloud-placeholder-probe-unavailable',
          })
        }
        if (cloudState !== 'dehydrated') {
          upserts.push({ file, existing: doc })
        }
      } else if (opts.trigger === 'rebind' && doc.extractConfigHash !== getExtractContext().extractConfigHash) {
        // 规格 §6.4（Owner 裁定纳入 M2-1）：只有重绑对账会对「内容与元数据都没变、
        // 仅提取配置指纹漂移」的历史行重提；启动/防抖/周期/手动/恢复对账保持
        // `size + mtimeMs` 门闩，绝不因 `m2-v1` 指纹变化悄悄重跑旧文件。
        // 该行进入 `prepareFile` 后由既有 `hashProbe`（同 `sha256`、不同配置指纹）
        // 触发完整重提并保留 `doc_id`，无需新增提取路径。
        upserts.push({ file, existing: doc })
      }
    }
    for (const file of selected) {
      if (!existingByKey.has(norm(file.relPath))) added.push(file)
    }

    let rename: { readonly doc: DocumentRecordSummary; readonly file: WalkedSourceFile } | undefined
    const onlyVanished = deletes[0]
    const onlyAdded = added[0]
    if (opts.allowRename
      && deletes.length === 1
      && added.length === 1
      && onlyVanished !== undefined
      && onlyAdded !== undefined
      && runtime.epoch === epoch) {
      // I-2（规格 §6.1）：1:1 重命名哈希探针之前必须先查云占位属性，
      // 脱水占位文件绝不 open() 读内容，留给删除 + `cloud-placeholder-dehydrated` 分支。
      const cloudProbe = probeCloud(onlyAdded.absPath)
      if (cloudProbe === 'probe-unavailable' && !report.probeLogged) {
        report.probeLogged = true
        report.systemEvents.push({
          kind: 'cloud_probe_unavailable',
          level: 'info',
          summary: '云盘占位属性探针不可用，按普通本地文件继续索引',
          detail: 'cloud-placeholder-probe-unavailable',
        })
      }
      if (cloudProbe !== 'dehydrated') {
        // 严格 1 对 1：sha256 相同且该哈希没有其它文档共享（否则视为副本，按删+增处理）。
        const probe = await pool.extractFile(runtime.record.id, {
          sourceRoot: runtime.record.sourceDir,
          filePath: onlyAdded.absPath,
          relPath: onlyAdded.relPath,
          caseSensitive: runtime.caseSensitive,
          hashOnly: true,
        })
        if (runtime.epoch !== epoch) {
          return { deletes: [], upserts: [], caseRenames: [], capSkipped: 0 }
        }
        const sharedHash = docs.some(doc => doc.docId !== onlyVanished.docId && doc.sha256 === onlyVanished.sha256)
        if (probe.ok
          && probe.hashOnly === true
          && onlyVanished.sha256 !== ''
          && probe.sha256 === onlyVanished.sha256
          && !sharedHash) {
          rename = { doc: onlyVanished, file: onlyAdded }
          deletes.length = 0
          added.length = 0
        }
      }
    }

    for (const file of added) upserts.push({ file })
    return {
      deletes,
      upserts,
      caseRenames,
      ...(rename === undefined ? {} : { rename }),
      capSkipped,
    }
  }

  async function reconcileInner(
    runtime: Runtime,
    opts: ReconcileOptions,
    report: SyncReport,
    epoch: number,
  ): Promise<void> {
    const kb = runtime.record
    const kbId = kb.id
    const kbDir = kbDirOf(kbId)
    if (runtime.epoch !== epoch || !isRuntimeLive(runtime)) return
    if (isSteadyPhase(runtime.phase)) {
      runtime.phase = 'syncing'
      notifyStateChanged(runtime)
    }

    const walked = await walkDir(kb.sourceDir, {
      caseSensitive: runtime.caseSensitive,
      shouldIgnore: shouldIgnoreSourceEntry,
      shouldAbort: () => runtime.epoch !== epoch || !isRuntimeLive(runtime),
    })
    if (runtime.epoch !== epoch || !isRuntimeLive(runtime)) return
    const sourceBroken = await isWalkedSourceUnavailable(kb.sourceDir, walked)
    if (runtime.epoch !== epoch || !isRuntimeLive(runtime)) return
    if (sourceBroken) {
      await markRuntimeSourceUnavailable(runtime)
      return
    }
    if (runtime.sourceUnavailable) {
      runtime.sourceUnavailable = false
      await appendRuntimeEvent(runtime, { kind: 'source_restored', level: 'info', summary: `源目录恢复可读: ${kb.sourceDir}` })
      ensureWatcher(runtime)
      notifyStateChanged(runtime)
    }
    if (opts.trigger !== 'periodic' && opts.trigger !== 'debounce') {
      // 遍历层跳过（越界符号链接 / 环 / 非普通文件）只在启动、手动同步与重绑时
      // 逐条记录，避免每 5 分钟周期对账把事件日志刷满。
      for (const skipped of walked.skipped) {
        report.alertEvents.push({
          kind: 'file_skipped',
          level: 'warn',
          summary: `跳过不受支持或不安全的文件（${skipped.reason}）`,
          detail: skipped.reason,
          ...(skipped.relPath === '' ? {} : { relPath: skipped.relPath }),
        })
      }
    }

    let docs: DocumentRecordSummary[]
    try {
      docs = await listAllDocs(kbId)
    } catch (error) {
      runtime.phase = 'index-error'
      runtime.lastError = describeError(error)
      notifyStateChanged(runtime)
      await appendRuntimeEvent(runtime, {
        kind: 'file_error',
        level: 'error',
        summary: `索引暂不可用: ${describeError(error)}`,
      })
      // I-9 修复：手动同步遇到索引故障必须向调用方抛出 `index-error`，不可静默 resolve。
      if (opts.trigger === 'manual') {
        throw new KnowledgeSyncError('index-error', describeError(error))
      }
      return
    }
    if (runtime.epoch !== epoch || !isRuntimeLive(runtime)) return

    const plan = await planReconcile(runtime, opts, docs, walked.files, report, epoch)
    if (runtime.epoch !== epoch || !isRuntimeLive(runtime)) return
    const syncTotal = plan.deletes.length + plan.upserts.length + plan.caseRenames.length
    runtime.progress = { completed: 0, total: syncTotal }
    if (syncTotal > 0) notifyStateChanged(runtime)

    if (plan.capSkipped > 0) {
      report.alertEvents.push({
        kind: 'file_skipped',
        level: 'warn',
        summary: `超过单库有效文件上限（${String(maxFilesPerKb)}），已跳过 ${String(plan.capSkipped)} 个文件`,
        detail: `${MAX_FILES_EXCEEDED_REASON}: ${String(plan.capSkipped)} file(s) exceed the per-KB cap of ${String(maxFilesPerKb)}`,
        count: plan.capSkipped,
      })
    }

    if (plan.rename !== undefined) {
      if (runtime.epoch !== epoch || !isRuntimeLive(runtime)) return
      const renamed = await storage.renameDocument(kbId, {
        fromRelPath: plan.rename.doc.relPath,
        toRelPath: plan.rename.file.relPath,
        toNormPath: normalizeRelPath(runtime, plan.rename.file.relPath),
      })
      if (renamed.renamed) {
        // I-9 修复：1:1 重命名（例如跨卷复制+删除）若 mtimeMs 变化，同步更新元数据避免误报 stale。
        if (plan.rename.file.size !== plan.rename.doc.size || plan.rename.file.mtimeMs !== plan.rename.doc.mtimeMs) {
          await storage.updateDocumentMetadata(
            kbId,
            plan.rename.file.relPath,
            plan.rename.file.size,
            plan.rename.file.mtimeMs,
          )
        }
        report.changeCount += 1
        report.infoEvents.push({
          kind: 'file_renamed',
          level: 'info',
          summary: `文件重命名: ${plan.rename.doc.relPath} → ${plan.rename.file.relPath}`,
          detail: plan.rename.doc.relPath,
          relPath: plan.rename.file.relPath,
        })
      } else {
        // 猜配失败按删除 + 新增处理，绝不留下指向旧 rel_path 的僵尸记录。
        plan.deletes.push(plan.rename.doc)
        plan.upserts.push({ file: plan.rename.file })
      }
    }

    for (const entry of plan.caseRenames) {
      if (runtime.epoch !== epoch || !isRuntimeLive(runtime)) return
      const renamed = await storage.renameDocument(kbId, {
        fromRelPath: entry.doc.relPath,
        toRelPath: entry.file.relPath,
        toNormPath: normalizeRelPath(runtime, entry.file.relPath),
      })
      if (runtime.progress !== undefined) {
        runtime.progress.completed += 1
        notifyStateChanged(runtime)
      }
      if (renamed.renamed) {
        report.changeCount += 1
        report.infoEvents.push({
          kind: 'file_renamed',
          level: 'info',
          summary: `文件大小写重命名: ${entry.doc.relPath} → ${entry.file.relPath}`,
          detail: entry.doc.relPath,
          relPath: entry.file.relPath,
        })
        // I-9：大小写重命名同时改了内容或时间，必须接着重索引。
        // §6.4：重绑时提取指纹漂移也要重提，不能因为只改了大小写就留在旧指纹上。
        if (entry.file.size !== entry.doc.size || entry.file.mtimeMs !== entry.doc.mtimeMs
          || (opts.trigger === 'rebind' && entry.doc.extractConfigHash !== getExtractContext().extractConfigHash)) {
          plan.upserts.push({
            file: entry.file,
            existing: {
              ...entry.doc,
              relPath: entry.file.relPath,
              normPath: normalizeRelPath(runtime, entry.file.relPath),
            },
          })
        }
      } else {
        plan.deletes.push(entry.doc)
        plan.upserts.push({ file: entry.file })
      }
    }

    for (const doc of plan.deletes) {
      if (runtime.epoch !== epoch || !isRuntimeLive(runtime)) return
      const deleted = await storage.deleteDocument(kbId, doc.relPath)
      if (runtime.progress !== undefined) {
        runtime.progress.completed += 1
        notifyStateChanged(runtime)
      }
      if (!deleted.deleted) continue
      report.changeCount += 1
      report.infoEvents.push({
        kind: 'file_deleted',
        level: 'info',
        summary: `文件已删除: ${doc.relPath}`,
        relPath: doc.relPath,
      })
    }

    for (const entry of plan.upserts) {
      if (runtime.epoch !== epoch || !isRuntimeLive(runtime)) return
      const outcome = await prepareFile(runtime, entry.file, entry.existing, report, epoch)
      if (runtime.progress !== undefined) {
        runtime.progress.completed += 1
        notifyStateChanged(runtime)
      }
      if (outcome.kind === 'aborted') return
      if (outcome.kind === 'source-unavailable') {
        await markRuntimeSourceUnavailable(runtime)
        return
      }
      if (outcome.kind === 'short-circuit') continue
      if (outcome.kind === 'indexed') {
        report.changeCount += 1
        report.infoEvents.push({
          kind: 'file_indexed',
          level: 'info',
          summary: `已索引: ${entry.file.relPath}`,
          detail: outcome.status,
          relPath: entry.file.relPath,
        })
        continue
      }
      if (outcome.kind === 'skipped') {
        report.alertEvents.push({
          kind: 'file_skipped',
          level: 'warn',
          summary: `跳过文件（${outcome.reason}）: ${entry.file.relPath}`,
          detail: outcome.reason,
          relPath: entry.file.relPath,
        })
        continue
      }
      report.alertEvents.push({
        kind: 'file_error',
        level: 'error',
        summary: `提取失败（${outcome.reason}）: ${entry.file.relPath}`,
        detail: outcome.error ?? outcome.reason,
        relPath: entry.file.relPath,
      })
    }

    if (runtime.epoch !== epoch || !isRuntimeLive(runtime)) return
    await flushReport(kbDir, report)
    runtime.lastSyncedAt = new Date(nowWall()).toISOString()
    settlePhase(runtime)
    // 阶段 1 的唯一提交点：事件已写完、相位已落定且 epoch 仍有效才通知下一阶段；
    // 上面任何中途 return 与 `reconcile()` 的 catch 都不会走到这里。
    if (runtime.epoch === epoch && isRuntimeLive(runtime)) onIndexCommitted?.(kbId)
  }

  async function flushReport(kbDir: string, report: SyncReport): Promise<void> {
    if (report.changeCount > BATCH_EVENT_FOLD_THRESHOLD) {
      // 单批 > 5 个变更折叠为一条汇总事件；告警与错误仍逐条记录。
      await appendEvent(kbDir, {
        kind: 'sync_completed',
        level: 'info',
        summary: `同步完成，共处理 ${String(report.changeCount)} 个变更`,
        count: report.changeCount,
      })
    } else {
      for (const event of report.infoEvents) await appendEvent(kbDir, event)
      if (report.changeCount > 0) {
        await appendEvent(kbDir, {
          kind: 'sync_completed',
          level: 'info',
          summary: `同步完成，共处理 ${String(report.changeCount)} 个变更`,
          count: report.changeCount,
        })
      }
    }
    for (const event of report.systemEvents) await appendEvent(kbDir, event)
    for (const event of report.alertEvents) await appendEvent(kbDir, event)
  }

  async function reconcile(runtime: Runtime, opts: ReconcileOptions, epoch: number): Promise<void> {
    const report: SyncReport = {
      changeCount: 0,
      probeLogged: false,
      infoEvents: [],
      systemEvents: [],
      alertEvents: [],
    }
    try {
      await reconcileInner(runtime, opts, report, epoch)
    } catch (error) {
      runtime.lastError = describeError(error)
      settlePhase(runtime)
      if (opts.trigger === 'manual' || opts.trigger === 'rebind') throw error
    }
  }

  /** 在已排队的任务里先做幂等恢复（wiki-reset-pending / index-error）再对账。 */
  async function enqueueReconcileNow(
    runtime: Runtime,
    opts: ReconcileOptions,
    scheduledEpoch: number,
  ): Promise<void> {
    // I-2 修复：入队时刻的 epoch 已失效（例如排队期间发生了 pauseWatch / stopKb / rebuild），
    // 立即放弃，绝不打开源目录文件或执行延迟到达的旧同步。
    if (!isRuntimeLive(runtime) || runtime.epoch !== scheduledEpoch) return
    if (opts.trigger !== 'manual' && opts.trigger !== 'rebind') {
      // C-1 / I-3 / I-4：后台触发（startup/debounce/periodic/resume）在维护、暂停或停机时立即早退。
      if (!canRunBackgroundSync(runtime)) return
    } else if (opts.trigger === 'manual' && (runtime.maintaining || locks.has(runtime.record.id))) {
      throw new KnowledgeSyncError('knowledge-base-busy', `knowledge base ${runtime.record.id} is under maintenance`)
    }
    try {
      await ensureStorageReady(runtime)
    } catch (error) {
      runtime.lastError = describeError(error)
      if (opts.trigger === 'manual') throw error
      return
    }
    if (runtime.epoch !== scheduledEpoch || !isRuntimeLive(runtime)) return
    await reconcile(runtime, opts, scheduledEpoch)
  }

  function enqueueReconcile(runtime: Runtime, opts: ReconcileOptions): Promise<void> {
    const scheduledEpoch = runtime.epoch
    return enqueue(runtime, () => enqueueReconcileNow(runtime, opts, scheduledEpoch))
  }

  async function startKb(kb: KnowledgeBaseRecord): Promise<void> {
    const prior = startInFlight.get(kb.id)
    if (prior !== undefined) await prior.catch(() => undefined)
    const run = startKbInner(kb)
    startInFlight.set(kb.id, run)
    try {
      await run
    } finally {
      if (startInFlight.get(kb.id) === run) startInFlight.delete(kb.id)
    }
  }

  async function startKbInner(kb: KnowledgeBaseRecord): Promise<void> {
    if (disposed) throw new KnowledgeSyncError('knowledge-base-busy', 'knowledge sync engine is disposed')
    if (locks.has(kb.id)) throw new KnowledgeSyncError('knowledge-base-busy', `knowledge base ${kb.id} is busy`)
    if (runtimes.has(kb.id)) await stopKb(kb.id)
    if (disposed) throw new KnowledgeSyncError('knowledge-base-busy', 'knowledge sync engine is disposed')
    if (locks.has(kb.id)) throw new KnowledgeSyncError('knowledge-base-busy', `knowledge base ${kb.id} is busy`)

    const kbDir = kbDirOf(kb.id)
    await mkdir(kbDir, { recursive: true, mode: 0o700 })
    if (disposed) throw new KnowledgeSyncError('knowledge-base-busy', 'knowledge sync engine is disposed')
    let caseSensitive = process.platform !== 'win32'
    try {
      caseSensitive = await probeCaseSensitiveDir(kb.sourceDir)
    } catch {
      // 探测失败按平台保守回退。
    }
    if (disposed) throw new KnowledgeSyncError('knowledge-base-busy', 'knowledge sync engine is disposed')
    if (locks.has(kb.id)) throw new KnowledgeSyncError('knowledge-base-busy', `knowledge base ${kb.id} is busy`)

    const runtime: Runtime = {
      record: kb,
      phase: 'watching',
      watchPaused: kb.watchPaused,
      caseSensitive,
      caseSensitivePinned: false,
      watcher: undefined,
      watchFailed: false,
      sourceUnavailable: false,
      dirtyPaths: new Set<string>(),
      debounceTimer: undefined,
      staggerCancels: new Set<() => void>(),
      stableCancels: new Set<() => void>(),
      chain: Promise.resolve(),
      epoch: 0,
      maintaining: false,
      visionAbort: new AbortController(),
      retryingSkipped: false,
      stopped: false,
      metrics: { fullRechunkCount: 0, periodicReconcileCount: 0 },
    }
    runtimes.set(kb.id, runtime)

    let opened: { readonly ok: true; readonly wikiResetPending: boolean } | { readonly ok: false; readonly code: 'index-error'; readonly error: string }
    try {
      opened = await storage.openKb(kb.id, kbDir)
    } catch (error) {
      // I-1 修复：`openKb` 抛错时摘除僵尸 runtime，避免残留死对象阻塞后续启动/回滚。
      if (runtimes.get(kb.id) === runtime) runtimes.delete(kb.id)
      runtime.stopped = true
      throw error
    }
    if (!isRuntimeLive(runtime)) {
      if (opened.ok) await closeStorageQuietly(kb.id)
      return
    }
    if (!opened.ok) {
      runtime.phase = 'index-error'
      runtime.lastError = opened.error
      return
    }
    runtime.phase = opened.wikiResetPending ? 'wiki-reset-pending' : idlePhase(runtime)
    if (kb.watchPaused) {
      // 恢复阶段（wiki-reset-pending / index-error）不能被「暂停监听」覆盖，
      // 否则手动同步会丢失幂等恢复入口。
      if (!needsRecovery(runtime.phase)) runtime.phase = 'watch-paused'
      return
    }
    try {
      await access(kb.sourceDir, R_OK)
    } catch (error) {
      if (!isRuntimeLive(runtime)) return
      if (isSourceMissingError(error)) {
        runtime.sourceUnavailable = true
        if (!needsRecovery(runtime.phase)) runtime.phase = 'source-unavailable'
        runtime.lastError = describeError(error)
        await appendRuntimeEvent(runtime, {
          kind: 'source_unavailable',
          level: 'warn',
          summary: `源目录不可读，已保留索引与知识视图: ${kb.sourceDir}`,
        })
        return
      }
    }
    if (!isRuntimeLive(runtime)) return
    ensureWatcher(runtime)
    if (!needsRecovery(runtime.phase)) runtime.phase = idlePhase(runtime)
    // 启动自动全量对账：多库按注册顺序错峰，避免同时扫盘与同时抢 Worker。
    const stagger = (runtimes.size - 1) * STAGGER_STEP_MS
    if (stagger === 0) {
      void enqueueReconcile(runtime, { allowRename: true, trigger: 'startup' }).catch(() => undefined)
      return
    }
    scheduleRuntimeStagger(runtime, stagger, () => {
      if (!canRunBackgroundSync(runtime)) return
      void enqueueReconcile(runtime, { allowRename: true, trigger: 'startup' }).catch(() => undefined)
    })
  }

  /**
   * 停机序列的共享内核：注销运行态、置 `stopped`、取消全部错峰与写稳定时器、递增 epoch、
   * 关 Watcher、清防抖与 dirty、中止并排空该库 Extraction Worker（等待句柄随线程退出
   * 关闭），最后等链尾。调用方负责随后的整理取消与 SQLite 关闭，绝不复制这段顺序。
   */
  async function haltRuntime(kbId: string): Promise<boolean> {
    const runtime = runtimes.get(kbId)
    if (runtime === undefined) return false
    runtime.stopped = true
    runtimes.delete(kbId)
    runtime.epoch += 1
    rotateRuntimeVision(runtime)
    cancelRuntimeStaggerTimers(runtime)
    cancelRuntimeStableTimers(runtime)
    closeWatcher(runtime)
    clearDebounce(runtime)
    runtime.dirtyPaths.clear()
    await pool.abortAndDrainKb(kbId)
    await runtime.chain.catch(() => undefined)
    return true
  }

  async function closeStorageQuietly(kbId: string): Promise<void> {
    try {
      await storage.closeKb(kbId)
    } catch {
      // 关闭失败不影响停机结果。
    }
  }

  async function stopKb(kbId: string): Promise<void> {
    if (!(await haltRuntime(kbId))) return
    await closeStorageQuietly(kbId)
  }

  /**
   * 删库停机（控制器裁决 M-4 / 规格 §5.2(6)）：常规停机后取消在途整理，再关
   * SQLite。Host 只在之后删除 `workspace-knowledge/<kbId>` 与原子更新注册表。
   */
  async function shutdownKbForDelete(kbId: string): Promise<void> {
    await haltRuntime(kbId)
    if (cancelOrganizerForKb !== undefined) {
      try {
        await cancelOrganizerForKb(kbId)
      } catch {
        // 整理回合取消失败不阻断删库停机。
      }
    }
    await closeStorageQuietly(kbId)
  }

  async function pauseWatch(kbId: string): Promise<void> {
    const runtime = requireRuntime(kbId)
    if (runtime.watchPaused) return
    runtime.watchPaused = true
    if (!needsRecovery(runtime.phase) && !isOrganizerPhase(runtime.phase)) runtime.phase = 'watch-paused'
    runtime.epoch += 1
    rotateRuntimeVision(runtime)
    // I-2 / M-4：同步取消所有错峰与写稳等待定时器，确保暂停返回后零后台扫盘与文件句柄。
    cancelRuntimeStaggerTimers(runtime)
    cancelRuntimeStableTimers(runtime)
    closeWatcher(runtime)
    clearDebounce(runtime)
    runtime.dirtyPaths.clear()
    // 规格 §6.1：暂停应答返回前必须让在途 FileHandle 全部关闭。
    await pool.abortAndDrainKb(kbId)
    await runtime.chain.catch(() => undefined)
    if (!runtime.maintaining && !needsRecovery(runtime.phase) && !isOrganizerPhase(runtime.phase)) {
      runtime.phase = 'watch-paused'
    }
  }

  async function resumeWatch(kbId: string, resumeOpts?: { readonly awaitReconcile?: boolean }): Promise<void> {
    const runtime = requireRuntime(kbId)
    runtime.watchPaused = false
    runtime.watchFailed = false
    closeWatcher(runtime)
    ensureWatcher(runtime)
    if (!needsRecovery(runtime.phase) && !isOrganizerPhase(runtime.phase)) runtime.phase = idlePhase(runtime)
    const reconcileTask = enqueueReconcile(runtime, { allowRename: true, trigger: 'resume' })
    if (resumeOpts?.awaitReconcile === false) {
      void reconcileTask.catch(() => undefined)
      return
    }
    await reconcileTask
  }

  async function syncNow(kbId: string): Promise<void> {
    const runtime = runtimes.get(kbId) ?? await ensureRuntime(kbId)
    if (locks.has(kbId) || runtime.maintaining) {
      throw new KnowledgeSyncError('knowledge-base-busy', `knowledge base ${kbId} is under maintenance`)
    }
    await enqueueReconcile(runtime, { allowRename: true, trigger: 'manual' })
  }

  async function ensureRuntime(kbId: string): Promise<Runtime> {
    const existing = runtimes.get(kbId)
    if (existing !== undefined) return existing
    const records = await readKnowledgeBases(profileDir)
    const record = records.find(entry => entry.id === kbId)
    if (record === undefined) {
      throw new KnowledgeSyncError('knowledge-base-not-found', `knowledge base ${kbId} is not registered`)
    }
    await startKb(record)
    const started = runtimes.get(kbId)
    if (started === undefined) {
      throw new KnowledgeSyncError('index-error', `knowledge base ${kbId} could not be started`)
    }
    return started
  }

  async function acquireLifecycleLock(kbId: string, mode: 'maintain' | 'delete'): Promise<() => void> {
    if (locks.has(kbId)) {
      throw new KnowledgeSyncError('knowledge-base-busy', `knowledge base ${kbId} is busy`)
    }
    const entry: { readonly mode: 'maintain' | 'delete' } = { mode }
    locks.set(kbId, entry)
    return () => {
      if (locks.get(kbId) === entry) locks.delete(kbId)
    }
  }

  /** 维护/重建/补跑共用的停机序列：取消错峰与写稳 → 停 Watcher → 清防抖与 dirty → 取消整理 → 排空提取 → 排空向量。 */
  async function stopSequence(runtime: Runtime): Promise<void> {
    runtime.epoch += 1
    rotateRuntimeVision(runtime)
    cancelRuntimeStaggerTimers(runtime)
    cancelRuntimeStableTimers(runtime)
    closeWatcher(runtime)
    clearDebounce(runtime)
    runtime.dirtyPaths.clear()
    if (cancelOrganizerForKb !== undefined) {
      try {
        await cancelOrganizerForKb(runtime.record.id)
      } catch {
        // 整理回合取消失败不阻断停机序列。
      }
    }
    await pool.abortAndDrainKb(runtime.record.id)
    await runtime.chain.catch(() => undefined)
    // M2-3 Task 4：旧链停稳后再排空该库的向量补跑（含在途写库）；只有此后才允许
    // 调用方替换切片/FTS/向量。排空失败不阻断维护，由检索侧按覆盖率保守回退。
    if (quiesceEmbeddingForKb !== undefined) {
      try {
        await quiesceEmbeddingForKb(runtime.record.id)
      } catch {
        // 向量排空失败不阻断停机序列。
      }
    }
  }

  async function rebindSourceDir(
    kbId: string,
    newSourceDir: string,
    realSourceDir: string,
    persist: () => Promise<void>,
  ): Promise<void> {
    const runtime = await ensureRuntime(kbId)
    const release = await acquireLifecycleLock(kbId, 'maintain')
    try {
      runtime.maintaining = true
      await stopSequence(runtime)
      // I-1 修复：停机期间若已退场或被删库，绝不继续落盘注册表。
      if (!isRuntimeLive(runtime)) {
        throw new KnowledgeSyncError('knowledge-base-busy', `knowledge base ${kbId} was stopped during rebind`)
      }
      // 注册表唯一写者是 Host：先落盘并更新 Host 内存，再收敛运行态与索引。
      // `persist` 失败时完全保留旧 sourceDir、旧索引与旧 wiki（运行态在 finally
      // 用旧记录恢复 Watcher）。
      await persist()
      if (!isRuntimeLive(runtime)) return
      runtime.record = { ...runtime.record, sourceDir: newSourceDir }
      runtime.sourceUnavailable = false
      runtime.watchFailed = false
      if (!runtime.caseSensitivePinned) {
        try {
          runtime.caseSensitive = await probeCaseSensitiveDir(realSourceDir)
        } catch {
          runtime.caseSensitive = process.platform !== 'win32'
        }
      }
      // 恢复阶段（wiki-reset-pending / index-error）不能被重绑静默抹除：
      // 保留该阶段直到显式重试/重建完成（规格 §6.4）。
      if (!needsRecovery(runtime.phase)) runtime.phase = idlePhase(runtime)
      // 保留 index.sqlite 与 wiki/，禁用跨目录重命名猜配做全量对账。
      try {
        const rebindEpoch = runtime.epoch
        await enqueue(runtime, () => reconcile(runtime, { allowRename: false, trigger: 'rebind' }, rebindEpoch))
      } catch (error) {
        // 落盘已成功：收敛失败不回滚、不重写旧目录，磁盘与内存都保持新
        // `sourceDir`，由下次启动对账自愈（规格 §6.4 失败与中断恢复）。
        runtime.lastError = describeError(error)
      }
      await appendRuntimeEvent(runtime, {
        kind: 'source_rebound',
        level: 'info',
        summary: `源目录已重绑: ${newSourceDir}`,
        detail: newSourceDir,
      })
      settlePhase(runtime)
    } finally {
      runtime.maintaining = false
      release()
      ensureWatcher(runtime)
      settlePhase(runtime)
    }
  }

  async function rebuildIndex(kbId: string): Promise<void> {
    const runtime = await ensureRuntime(kbId)
    if (runtime.sourceUnavailable) {
      throw new KnowledgeSyncError('source-unavailable', 'source directory is unavailable; rebind it first')
    }
    const release = await acquireLifecycleLock(kbId, 'maintain')
    // C-1：拿到维护锁后立刻置 `maintaining = true`（早于 `access()`），挡住周期/休眠/防抖对账。
    runtime.maintaining = true
    // C-5 修复：保存重建前的真实阶段（如 `index-error` / `wiki-reset-pending`），
    // 提交前失败时必须恢复它，绝不因 `runtime.phase = 'rebuilding'` 抹除恢复态。
    const previousPhase = runtime.phase
    const kbDir = kbDirOf(kbId)
    let committed = false
    try {
      try {
        await access(runtime.record.sourceDir, R_OK)
      } catch (error) {
        // M-4：源目录不可读时置 `sourceUnavailable = true`，避免 finally 盲目重开 Watcher 多发 watch_failed。
        runtime.sourceUnavailable = true
        throw new KnowledgeSyncError('source-unavailable', `source directory is not readable: ${describeError(error)}`)
      }
      await stopSequence(runtime)
      if (!isRuntimeLive(runtime)) {
        throw new KnowledgeSyncError('knowledge-base-busy', `knowledge base ${kbId} was stopped before rebuild`)
      }
      // C-1：重建主体串行挂入 `runtime.chain`，彻底杜绝与任何后台对账并发写入活库连接。
      await enqueue(runtime, async () => {
        if (!isRuntimeLive(runtime)) {
          throw new KnowledgeSyncError('knowledge-base-busy', `knowledge base ${kbId} was stopped during rebuild`)
        }
        runtime.phase = 'rebuilding'
        notifyStateChanged(runtime)
        // I-7 / I-6：正常重建前先读取既有文档键集，存活已入库文档始终保留，新文件仅占剩余配额。
        let existingKeys = new Set<string>()
        try {
          const existingDocs = await listAllDocs(kbId)
          existingKeys = new Set(existingDocs.map(doc => normalizeRelPath(runtime, doc.relPath)))
        } catch {
          // 旧库已损坏时进入损坏恢复重建，不继承旧文档集合。
        }
        await storage.beginRebuild(kbId, kbDir)
        const walked = await walkDir(runtime.record.sourceDir, {
          caseSensitive: runtime.caseSensitive,
          shouldIgnore: shouldIgnoreSourceEntry,
          shouldAbort: () => !isRuntimeLive(runtime),
        })
        if (!isRuntimeLive(runtime)) {
          throw new KnowledgeSyncError('rebuild-failed', 'knowledge sync engine disposed during rebuild')
        }
        const sourceBroken = await isWalkedSourceUnavailable(runtime.record.sourceDir, walked)
        if (!isRuntimeLive(runtime)) {
          throw new KnowledgeSyncError('rebuild-failed', 'knowledge sync engine disposed during rebuild')
        }
        if (sourceBroken) {
          runtime.sourceUnavailable = true
          throw new KnowledgeSyncError('source-unavailable', 'source directory became unreadable during rebuild')
        }
        const { selected: files, capSkipped } = selectFilesWithinCap(
          walked.files,
          existingKeys,
          (relPath: string) => normalizeRelPath(runtime, relPath),
        )
        const alertEvents: AppendKnowledgeEventInput[] = []
        if (capSkipped > 0) {
          alertEvents.push({
            kind: 'file_skipped',
            level: 'warn',
            summary: `超过单库有效文件上限（${String(maxFilesPerKb)}），已跳过 ${String(capSkipped)} 个文件`,
            detail: `${MAX_FILES_EXCEEDED_REASON}: ${String(capSkipped)} file(s) exceed the per-KB cap of ${String(maxFilesPerKb)}`,
            count: capSkipped,
          })
        }
        for (const skipped of walked.skipped) {
          alertEvents.push({
            kind: 'file_skipped',
            level: 'warn',
            summary: `跳过不受支持或不安全的文件（${skipped.reason}）`,
            detail: skipped.reason,
            ...(skipped.relPath === '' ? {} : { relPath: skipped.relPath }),
          })
        }
        let rebuilt = 0
        let skippedFiles = capSkipped
        let failedFiles = 0
        let probeLogged = false
        runtime.progress = { completed: 0, total: files.length }
        if (files.length > 0) notifyStateChanged(runtime)
        for (const file of files) {
          if (!isRuntimeLive(runtime)) {
            throw new KnowledgeSyncError('rebuild-failed', 'knowledge sync engine disposed during rebuild')
          }
          if (runtime.progress !== undefined) {
            runtime.progress.completed += 1
            notifyStateChanged(runtime)
          }
          const probe = probeCloud(file.absPath)
          if (probe === 'dehydrated') {
            await storage.upsertRebuildDocument(kbId, skippedInput(runtime, file, CLOUD_DEHYDRATED_REASON))
            skippedFiles += 1
            alertEvents.push({
              kind: 'file_skipped',
              level: 'warn',
              summary: `跳过文件（${CLOUD_DEHYDRATED_REASON}）: ${file.relPath}`,
              detail: CLOUD_DEHYDRATED_REASON,
              relPath: file.relPath,
            })
            continue
          }
          if (probe === 'probe-unavailable' && !probeLogged) {
            probeLogged = true
            alertEvents.push({
              kind: 'cloud_probe_unavailable',
              level: 'info',
              summary: '云盘占位属性探针不可用，按普通本地文件继续索引',
              detail: 'cloud-placeholder-probe-unavailable',
            })
          }
          const ctx = getExtractContext()
          const extracted = await pool.extractFile(kbId, {
            sourceRoot: runtime.record.sourceDir,
            filePath: file.absPath,
            relPath: file.relPath,
            caseSensitive: runtime.caseSensitive,
            extractConfigHash: ctx.extractConfigHash,
            visionEnabled: ctx.visionEnabled,
            maxVisionPdfPages: ctx.maxVisionPdfPages,
          })
          if (!extracted.ok) {
            const action = classifyFailure(extracted.reason)
            if (action === 'aborted') {
              // 维护中止/退场：重建必须放弃并回滚旧库（规格 §6.4 提交前失败）。
              throw new KnowledgeSyncError('rebuild-failed', `${file.relPath}: ${extracted.reason}`)
            }
            // G4-I3：源目录中途不可读必须放弃重建并回滚旧库，绝不用空切片 error 行
            // 覆盖健康主库（errorInput 保留 size/mtimeMs，盘挂回来也不会自动重提）。
            if (extracted.reason === 'read-error' && !(await isSourceDirReadable(runtime.record.sourceDir))) {
              runtime.sourceUnavailable = true
              throw new KnowledgeSyncError('source-unavailable', 'source directory became unreadable during rebuild')
            }
            if (action === 'record-too-large') {
              await storage.upsertRebuildDocument(kbId, skippedInput(runtime, file, FILE_TOO_LARGE_REASON))
              skippedFiles += 1
              alertEvents.push({
                kind: 'file_skipped',
                level: 'warn',
                summary: `跳过文件（${FILE_TOO_LARGE_REASON}）: ${file.relPath}`,
                detail: FILE_TOO_LARGE_REASON,
                relPath: file.relPath,
              })
              continue
            }
            if (action === 'skip') {
              // 越界符号链接 / 环 / 非普通文件与常规对账一致：不写入 documents，仅记告警。
              skippedFiles += 1
              alertEvents.push({
                kind: 'file_skipped',
                level: 'warn',
                summary: `跳过文件（${extracted.reason}）: ${file.relPath}`,
                detail: extracted.reason,
                relPath: file.relPath,
              })
              continue
            }
            if (action === 'record-error') {
              // 规格 §2.3 / §10 单文件失败隔离：记 error 行后继续重建，避免周期对账无限重试。
              await storage.upsertRebuildDocument(kbId, errorInput(runtime, file, extracted.reason))
            }
            // `retryable`（inode-replaced）不写 error 行，使下次同步自动重试。
            failedFiles += 1
            alertEvents.push({
              kind: 'file_error',
              level: 'error',
              summary: `提取失败（${extracted.reason}）: ${file.relPath}`,
              detail: extracted.error ?? extracted.reason,
              relPath: file.relPath,
            })
            continue
          }
          if (extracted.hashOnly === true) continue
          // I-1 / hy4-2-I-1：重建路径与普通同步同口径——转写结果优先、页数取转写值。
          const rebuildVisionSignal = runtime.visionAbort.signal
          // 若视觉在转写 await 期间被关闭，仍允许已完成的当前文件落库；重建不停剩余项，
          // 后续文件按每轮实时读取的 ctx 走纯提取路径。
          const transcribed = extracted.visionWork !== undefined && ctx.visionEnabled
            ? await transcribeVisionWork(runtime, file.relPath, extracted.visionWork, ctx, extracted, alertEvents, rebuildVisionSignal)
            : undefined
          if (!isRuntimeLive(runtime) || rebuildVisionSignal.aborted) {
            throw new KnowledgeSyncError('rebuild-failed', 'knowledge sync engine disposed during rebuild')
          }
          const doc = transcribed ?? extracted.doc
          await storage.upsertRebuildDocument(kbId, {
            relPath: file.relPath,
            normPath: normalizeRelPath(runtime, file.relPath),
            sha256: extracted.sha256,
            size: extracted.size,
            mtimeMs: extracted.mtimeMs,
            format: doc.format,
            extractMode: doc.extractMode,
            extractConfigHash: doc.extractConfigHash,
            status: doc.status,
            ...(doc.statusReason === undefined ? {} : { statusReason: doc.statusReason }),
            ...(doc.parsedPages === undefined ? {} : { parsedPages: doc.parsedPages }),
            ...(doc.totalPages === undefined ? {} : { totalPages: doc.totalPages }),
            chunks: transcribed === undefined ? extracted.chunks : transcribed.chunks,
          })
          if (isTransientVisionFailure(doc.statusReason)) failedFiles += 1
          else rebuilt += 1
        }
        for (const event of alertEvents) await appendRuntimeEvent(runtime, event)
        const commitOptions = {
          ...(opts.afterCommitBeforeReopenForTest === undefined
            ? {}
            : { afterCommitBeforeReopenForTest: opts.afterCommitBeforeReopenForTest }),
          ...(opts.failWikiResetOnceForTest === undefined
            ? {}
            : { failWikiResetOnceForTest: opts.failWikiResetOnceForTest }),
        }
        const result = await storage.commitRebuild(kbId, kbDir, commitOptions)
        if (!result.ok) {
          if (result.code === 'index-error') {
            runtime.phase = 'index-error'
            notifyStateChanged(runtime)
          }
          throw new KnowledgeSyncError(
            result.code === 'index-error' ? 'index-error' : 'rebuild-failed',
            result.error,
          )
        }
        committed = true
        if (result.wikiResetPending) {
          // 提交已成功但 Wiki 重置失败：保留 pending 与 `wiki-reset-pending` 阶段，
          // 由后续 sync（ensureStorageReady）幂等续做（规格 §6.4）。
          runtime.phase = 'wiki-reset-pending'
          notifyStateChanged(runtime)
          await appendRuntimeEvent(runtime, {
            kind: 'wiki_reset_failed',
            level: 'error',
            summary: '知识视图重置失败，等待重试: wiki reset failed',
          })
        } else {
          runtime.phase = idlePhase(runtime)
          notifyStateChanged(runtime)
        }
        const countsSuffix = skippedFiles === 0 && failedFiles === 0
          ? `，共 ${String(rebuilt)} 个文件`
          : `，共 ${String(rebuilt)} 个文件（跳过 ${String(skippedFiles)}，失败 ${String(failedFiles)}）`
        // I-9（规格 §6.4）：损坏恢复重建必须在 rebuild_completed 中向用户明确告知。
        await appendRuntimeEvent(runtime, {
          kind: 'rebuild_completed',
          level: 'info',
          summary: result.corruptRecovery
            ? `检测到旧索引损坏，已全新重建索引并重置知识视图${countsSuffix}`
            : `索引重建完成${countsSuffix}`,
          ...(result.corruptRecovery ? { detail: 'corrupt-recovery' } : {}),
          count: rebuilt,
        })
      })
    } catch (error) {
      if (!committed) {
        try {
          await storage.abortRebuild(kbId, kbDir)
        } catch {
          // 放弃暂存库失败由启动恢复清理。
        }
        // C-5 修复：提交前失败绝不抹除重建前的 `index-error` / `wiki-reset-pending`；
        // 若提交前双失败导致主库缺失（仅剩 `.bak`），同样置 `index-error`。
        if (runtime.phase === 'rebuilding') {
          if (needsRecovery(previousPhase)) {
            runtime.phase = previousPhase
          } else if (!existsSync(join(kbDir, 'index.sqlite')) && existsSync(join(kbDir, 'index.sqlite.bak'))) {
            runtime.phase = 'index-error'
          }
        }
      }
      runtime.lastError = describeError(error)
      await appendRuntimeEvent(runtime, {
        kind: 'rebuild_failed',
        level: 'error',
        summary: `索引重建失败: ${describeError(error)}`,
      })
      if (!needsRecovery(runtime.phase)) settlePhase(runtime)
      notifyStateChanged(runtime)
      throw error instanceof KnowledgeSyncError
        ? error
        : new KnowledgeSyncError('rebuild-failed', describeError(error))
    } finally {
      runtime.maintaining = false
      release()
      ensureWatcher(runtime)
      settlePhase(runtime)
      notifyStateChanged(runtime)
    }
  }

  async function markRuntimeSourceUnavailable(
    runtime: Runtime,
    detail = 'source directory is not readable',
  ): Promise<void> {
    if (!runtime.sourceUnavailable) {
      runtime.sourceUnavailable = true
      runtime.lastError = detail
      closeWatcher(runtime)
      settlePhase(runtime)
      notifyStateChanged(runtime)
      await appendRuntimeEvent(runtime, {
        kind: 'source_unavailable',
        level: 'warn',
        summary: `源目录不可读，已保留索引与知识视图: ${runtime.record.sourceDir}`,
      })
      return
    }
    settlePhase(runtime)
    notifyStateChanged(runtime)
  }

  /**
   * 补跑一批视觉候选（I-10 / I-11 / S5-I-4）：逐条绕过 `mtime + size` 缓存重提取，
   * 单文件失败严格复用 `classifyFailure` 口径隔离，绝不把首份失败升级成整批中断。
   * 源目录整体不可读时必须整批中止并保留既有文档行与已索引切片（绝不落粘滞 `error` 行）。
   */
  async function runRetryBatch(
    runtime: Runtime,
    docs: readonly DocumentRecordSummary[],
    controller: AbortController,
    epoch: number,
  ): Promise<void> {
    const kbId = runtime.record.id
    // C-I1：补跑视觉工作同时受补跑 controller 与运行代际信号约束（停机/接管可取消）。
    const visionSignal = AbortSignal.any([controller.signal, runtime.visionAbort.signal])
    runtime.phase = 'syncing'
    runtime.progress = { completed: 0, total: docs.length }
    notifyStateChanged(runtime)
    let succeeded = 0
    let skipped = 0
    let failed = 0
    let aborted = controller.signal.aborted
    let probeLogged = false
    const alerts: AppendKnowledgeEventInput[] = []
    const bump = (): void => {
      if (runtime.progress === undefined) return
      runtime.progress.completed += 1
      notifyStateChanged(runtime)
    }
    const handleSourceUnavailableAbort = async (): Promise<boolean> => {
      if (await isSourceDirReadable(runtime.record.sourceDir)) return false
      if (!runtime.sourceUnavailable) {
        runtime.sourceUnavailable = true
        runtime.lastError = 'source directory is not readable'
        closeWatcher(runtime)
        alerts.push({
          kind: 'source_unavailable',
          level: 'warn',
          summary: `源目录不可读，已保留索引与知识视图: ${runtime.record.sourceDir}`,
        })
      }
      aborted = true
      return true
    }
    for (const doc of docs) {
      if (epoch !== runtime.epoch || controller.signal.aborted || !isRuntimeLive(runtime)) {
        aborted = true
        break
      }
      const file: WalkedSourceFile = {
        relPath: doc.relPath,
        absPath: join(runtime.record.sourceDir, doc.relPath),
        size: doc.size,
        mtimeMs: doc.mtimeMs,
      }
      const probe = probeCloud(file.absPath)
      if (probe === 'dehydrated') {
        // 规格 §6.1：补跑阶段若文件已退回未水合云占位，绝不 open() / 触发视觉解析。
        try {
          await storage.upsertDocument(kbId, skippedInput(runtime, file, CLOUD_DEHYDRATED_REASON))
          skipped += 1
          alerts.push({
            kind: 'file_skipped',
            level: 'warn',
            summary: `跳过文件（${CLOUD_DEHYDRATED_REASON}）: ${doc.relPath}`,
            detail: CLOUD_DEHYDRATED_REASON,
            relPath: doc.relPath,
          })
        } catch (writeError) {
          failed += 1
          const message = maskSecrets(describeError(writeError))
          alerts.push({
            kind: 'file_error',
            level: 'error',
            summary: `写入失败（${message}）: ${doc.relPath}`,
            detail: message,
            relPath: doc.relPath,
          })
        }
        bump()
        continue
      }
      if (probe === 'probe-unavailable' && !probeLogged) {
        probeLogged = true
        alerts.push({
          kind: 'cloud_probe_unavailable',
          level: 'info',
          summary: '云盘占位属性探针不可用，按普通本地文件继续索引',
          detail: 'cloud-placeholder-probe-unavailable',
        })
      }
      const ctx = getExtractContext()
      if (!ctx.visionEnabled) {
        alerts.push(VISION_DISABLED_RETRY_ALERT)
        aborted = true
        break
      }
      let extracted: ExtractionFileResult
      try {
        extracted = await pool.extractFile(kbId, {
          sourceRoot: runtime.record.sourceDir,
          filePath: file.absPath,
          relPath: file.relPath,
          caseSensitive: runtime.caseSensitive,
          extractConfigHash: ctx.extractConfigHash,
          visionEnabled: ctx.visionEnabled,
          maxVisionPdfPages: ctx.maxVisionPdfPages,
        }, controller.signal)
      } catch (error) {
        if (controller.signal.aborted || epoch !== runtime.epoch || !isRuntimeLive(runtime)) {
          aborted = true
          break
        }
        if (await handleSourceUnavailableAbort()) break
        failed += 1
        const message = maskSecrets(describeError(error))
        alerts.push({
          kind: 'file_error',
          level: 'error',
          summary: `补全扫描件失败（${message}）: ${doc.relPath}`,
          detail: message,
          relPath: doc.relPath,
        })
        bump()
        continue
      }
      if (epoch !== runtime.epoch || !isRuntimeLive(runtime)) {
        aborted = true
        break
      }
      if (!extracted.ok) {
        const action = classifyFailure(extracted.reason)
        if (action === 'aborted') {
          aborted = true
          break
        }
        if (extracted.reason === 'read-error' && await handleSourceUnavailableAbort()) break
        try {
          if (action === 'record-too-large') {
            await storage.upsertDocument(kbId, skippedInput(runtime, file, FILE_TOO_LARGE_REASON))
            skipped += 1
            alerts.push({
              kind: 'file_skipped',
              level: 'warn',
              summary: `跳过文件（${FILE_TOO_LARGE_REASON}）: ${doc.relPath}`,
              detail: FILE_TOO_LARGE_REASON,
              relPath: doc.relPath,
            })
          } else if (action === 'skip') {
            skipped += 1
            alerts.push({
              kind: 'file_skipped',
              level: 'warn',
              summary: `跳过文件（${extracted.reason}）: ${doc.relPath}`,
              detail: extracted.reason,
              relPath: doc.relPath,
            })
          } else {
            if (action === 'record-error') {
              await storage.upsertDocument(kbId, errorInput(runtime, file, extracted.reason))
            }
            failed += 1
            alerts.push({
              kind: 'file_error',
              level: 'error',
              summary: `提取失败（${extracted.reason}）: ${doc.relPath}`,
              detail: extracted.error ?? extracted.reason,
              relPath: doc.relPath,
            })
          }
        } catch (writeError) {
          failed += 1
          const message = maskSecrets(describeError(writeError))
          alerts.push({
            kind: 'file_error',
            level: 'error',
            summary: `写入失败（${message}）: ${doc.relPath}`,
            detail: message,
            relPath: doc.relPath,
          })
        }
        bump()
        continue
      }
      if (extracted.hashOnly === true) {
        bump()
        continue
      }
      if (!getExtractContext().visionEnabled) {
        alerts.push(VISION_DISABLED_RETRY_ALERT)
        aborted = true
        break
      }
      // 若视觉在转写 await 期间被关闭，仍允许已完成的当前文件落库，并在下一份循环处停止剩余项（D1-M3）。
      const transcribed = extracted.visionWork !== undefined && ctx.visionEnabled
        ? await transcribeVisionWork(runtime, doc.relPath, extracted.visionWork, ctx, extracted, alerts, visionSignal)
        : undefined
      if (visionSignal.aborted) {
        aborted = true
        break
      }
      if (epoch !== runtime.epoch || !isRuntimeLive(runtime)) {
        aborted = true
        break
      }
      const result = transcribed ?? extracted.doc
      const input: UpsertDocumentInput = {
        relPath: doc.relPath,
        normPath: normalizeRelPath(runtime, doc.relPath),
        sha256: extracted.sha256,
        size: extracted.size,
        mtimeMs: extracted.mtimeMs,
        format: result.format,
        extractMode: result.extractMode,
        extractConfigHash: result.extractConfigHash,
        status: result.status,
        ...(result.statusReason === undefined ? {} : { statusReason: result.statusReason }),
        ...(result.parsedPages === undefined ? {} : { parsedPages: result.parsedPages }),
        ...(result.totalPages === undefined ? {} : { totalPages: result.totalPages }),
        chunks: transcribed === undefined ? extracted.chunks : transcribed.chunks,
      }
      try {
        await storage.upsertDocument(kbId, input)
      } catch (writeError) {
        failed += 1
        const message = maskSecrets(describeError(writeError))
        alerts.push({
          kind: 'file_error',
          level: 'error',
          summary: `写入失败（${message}）: ${doc.relPath}`,
          detail: message,
          relPath: doc.relPath,
        })
        bump()
        continue
      }
      if (isTransientVisionFailure(input.statusReason)) {
        failed += 1
      } else if (input.status === 'error') {
        failed += 1
        alerts.push({
          kind: 'file_error',
          level: 'error',
          summary: `提取失败（${input.statusReason ?? 'error'}）: ${doc.relPath}`,
          detail: input.statusReason ?? 'error',
          relPath: doc.relPath,
        })
      } else if (input.status === 'skipped') {
        skipped += 1
        alerts.push({
          kind: 'file_skipped',
          level: 'warn',
          summary: `跳过文件（${input.statusReason ?? 'skipped'}）: ${doc.relPath}`,
          detail: input.statusReason ?? 'skipped',
          relPath: doc.relPath,
        })
      } else {
        succeeded += 1
      }
      bump()
    }
    for (const alert of alerts) await appendRuntimeEvent(runtime, alert)
    if (aborted) return
    await appendRuntimeEvent(runtime, {
      kind: 'sync_completed',
      level: failed > 0 ? 'warn' : 'info',
      summary: `补全扫描件完成，共处理 ${String(docs.length)} 个文件（成功 ${String(succeeded)}，跳过 ${String(skipped)}，失败 ${String(failed)}）`,
      count: docs.length,
    })
    runtime.lastSyncedAt = new Date(nowWall()).toISOString()
  }

  /**
   * 视觉补跑入口（I-10 / I-11）。同步段校验固定拒绝码（hy4-N-2）后占维护锁并立即
   * 返回 `queuedCount + done`；后台序列整批失败由引擎侧写 `lastError` / `file_error`
   * 事件并 rethrow，宿主 `.catch()` 只负责消费拒绝 + 摘门闩 + 通知（S5-I-2 / S5-I-4）。
   */
  async function retrySkipped(kbId: string): Promise<RetrySkippedOutcome> {
    const runtime = await ensureRuntime(kbId)
    const lockMode = locks.get(kbId)?.mode
    if (lockMode === 'delete') {
      throw new KnowledgeSyncError('knowledge-base-deleting', `knowledge base ${kbId} is being deleted`)
    }
    if (lockMode === 'maintain' || runtime.maintaining || retryControllers.has(kbId)) {
      throw new KnowledgeSyncError('knowledge-base-busy', `knowledge base ${kbId} is under maintenance`)
    }
    if (needsRecovery(runtime.phase)) {
      throw new KnowledgeSyncError(
        runtime.phase === 'index-error' ? 'index-error' : 'wiki-reset-pending',
        `knowledge base ${kbId} is in ${runtime.phase}`,
      )
    }
    if (runtime.sourceUnavailable) {
      throw new KnowledgeSyncError('source-unavailable', 'source directory is unavailable; rebind it first')
    }
    const ctx = getExtractContext()
    if (!ctx.visionEnabled) {
      throw new KnowledgeSyncError('knowledge-vision-disabled', 'knowledge vision transcription is disabled')
    }
    // C-I4：候选查询等异步工作之前先占维护权，挡住周期/休眠/防抖对账与并发补跑。
    const release = await acquireLifecycleLock(kbId, 'maintain')
    const controller = new AbortController()
    retryControllers.set(kbId, controller)
    runtime.maintaining = true
    runtime.retryingSkipped = true
    notifyStateChanged(runtime)
    let preparationReleased = false
    const releasePreparation = (): void => {
      if (preparationReleased) return
      preparationReleased = true
      runtime.maintaining = false
      runtime.retryingSkipped = false
      if (retryControllers.get(kbId) === controller) retryControllers.delete(kbId)
      release()
      settlePhase(runtime)
      notifyStateChanged(runtime)
    }
    if (!(await isSourceDirReadable(runtime.record.sourceDir))) {
      const wasUnavailable = runtime.sourceUnavailable
      runtime.sourceUnavailable = true
      runtime.lastError = 'source directory is not readable'
      closeWatcher(runtime)
      releasePreparation()
      if (!wasUnavailable && isRuntimeLive(runtime)) {
        await appendRuntimeEvent(runtime, {
          kind: 'source_unavailable',
          level: 'warn',
          summary: `源目录不可读，已保留索引与知识视图: ${runtime.record.sourceDir}`,
        })
      }
      throw new KnowledgeSyncError('source-unavailable', 'source directory is not readable')
    }
    let docs: readonly DocumentRecordSummary[]
    try {
      docs = await storage.listRetryableSkippedDocs(kbId, ctx.extractConfigHash, true)
    } catch (error) {
      releasePreparation()
      throw error
    }
    if (!isRuntimeLive(runtime)) {
      releasePreparation()
      throw new KnowledgeSyncError('knowledge-base-busy', `knowledge base ${kbId} was stopped before retry`)
    }
    if (controller.signal.aborted || docs.length === 0) {
      releasePreparation()
      return { queuedCount: 0, done: Promise.resolve() }
    }
    const docsSnapshot = [...docs]
    const done = (async (): Promise<void> => {
      try {
        await stopSequence(runtime)
        if (controller.signal.aborted || disposed) return
        if (!isRuntimeLive(runtime)) {
          throw new KnowledgeSyncError('knowledge-base-busy', `knowledge base ${kbId} was stopped before retry`)
        }
        const runEpoch = runtime.epoch
        await enqueue(runtime, async () => {
          if (controller.signal.aborted || disposed || !isRuntimeLive(runtime)) return
          const liveCtx = getExtractContext()
          if (!liveCtx.visionEnabled) {
            await appendRuntimeEvent(runtime, VISION_DISABLED_RETRY_ALERT)
            return
          }
          if (runtime.sourceUnavailable || !(await isSourceDirReadable(runtime.record.sourceDir))) {
            if (controller.signal.aborted || disposed || !isRuntimeLive(runtime)) return
            await markRuntimeSourceUnavailable(runtime)
            return
          }
          // C-I4 / D1-M1：旧链停稳后在串行批内重验候选，并消费最新行元数据。
          const stable = await storage.listRetryableSkippedDocs(kbId, liveCtx.extractConfigHash, true)
          const stableByRelPath = new Map(stable.map(doc => [doc.relPath, doc]))
          const eligible = docsSnapshot.flatMap(doc => {
            const fresh = stableByRelPath.get(doc.relPath)
            return fresh === undefined ? [] : [fresh]
          })
          await runRetryBatch(runtime, eligible, controller, runEpoch)
        })
      } catch (error) {
        // 整批失败的唯一可见落点（S5-I-4 残留）：lastError + 既有 file_error + 状态帧，
        // 随后 rethrow 交宿主 `.catch()`；host 不写引擎私有 runtime。
        runtime.lastError = maskSecrets(describeError(error))
        await appendRuntimeEvent(runtime, {
          kind: 'file_error',
          level: 'error',
          summary: `补全扫描件失败：${maskSecrets(describeError(error))}`,
        })
        notifyStateChanged(runtime)
        throw error
      } finally {
        delete runtime.progress
        runtime.maintaining = false
        runtime.retryingSkipped = false
        release()
        if (retryControllers.get(kbId) === controller) retryControllers.delete(kbId)
        ensureWatcher(runtime)
        settlePhase(runtime)
        notifyStateChanged(runtime)
      }
    })()
    return { queuedCount: docsSnapshot.length, done }
  }

  /** 中止在途补跑：同步捕获 controller，缺省即幂等 no-op，绝不排空无关普通同步/重建。 */
  async function cancelRetrySkipped(kbId: string): Promise<void> {
    const controller = retryControllers.get(kbId)
    if (controller === undefined) return
    controller.abort()
    await pool.abortAndDrainKb(kbId)
  }

  async function handleSystemResume(): Promise<void> {
    // I-9 修复：外部（powerMonitor）触发休眠恢复后同步刷新时钟基线，避免 30s 内 clockTimer 二次重跑。
    lastWall = nowWall()
    lastMono = nowMono()
    for (const listener of [...listeners]) {
      try {
        listener()
      } catch {
        // 监听者异常相互隔离。
      }
    }
    const tasks: Array<Promise<void>> = []
    let index = 0
    for (const runtime of runtimes.values()) {
      if (!canRunBackgroundSync(runtime)) continue
      const delay = index * STAGGER_STEP_MS
      index += 1
      tasks.push(new Promise<void>((resolve) => {
        const run = (): void => {
          if (!canRunBackgroundSync(runtime)) {
            resolve()
            return
          }
          // 规格 §6.1：休眠恢复为 !watchPaused 且非维护中的存活库重建 Watcher 并补一次对账。
          if (!runtime.sourceUnavailable) {
            closeWatcher(runtime)
            ensureWatcher(runtime)
          }
          void enqueueReconcile(runtime, { allowRename: true, trigger: 'resume' })
            .then(() => resolve(), () => resolve())
        }
        if (delay === 0) {
          run()
          return
        }
        scheduleRuntimeStagger(runtime, delay, run, () => resolve())
      }))
    }
    await Promise.all(tasks)
  }

  function onSystemResume(listener: () => void): () => void {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  }

  async function checkClockJump(): Promise<boolean> {
    const wall = nowWall()
    const mono = nowMono()
    const wallDelta = wall - lastWall
    const monoDelta = mono - lastMono
    lastWall = wall
    lastMono = mono
    const drift = Math.abs(wallDelta - monoDelta)
    if (drift <= clockJumpThresholdMs) return false
    await handleSystemResume()
    return true
  }

  const periodicTimer = setInterval(() => {
    if (disposed) return
    let index = 0
    for (const runtime of runtimes.values()) {
      if (!canRunBackgroundSync(runtime)) continue
      // 周期对账计数在调度时刻 +1（暂停或维护中的库不再计数）。
      runtime.metrics.periodicReconcileCount += 1
      const delay = index * STAGGER_STEP_MS
      index += 1
      const run = (): void => {
        if (!canRunBackgroundSync(runtime)) return
        void enqueueReconcile(runtime, { allowRename: true, trigger: 'periodic' }).catch(() => undefined)
      }
      if (delay === 0) {
        run()
        continue
      }
      scheduleRuntimeStagger(runtime, delay, run)
    }
  }, reconcileIntervalMs)
  periodicTimer.unref?.()
  const clockTimer = setInterval(() => {
    if (disposed) return
    void checkClockJump().catch(() => undefined)
  }, CLOCK_CHECK_INTERVAL_MS)
  clockTimer.unref?.()

  return {
    startKb,
    stopKb,
    shutdownKbForDelete,
    pauseWatch,
    resumeWatch,
    syncNow,
    rebindSourceDir,
    rebuildIndex,
    retrySkipped,
    cancelRetrySkipped,
    handleSystemResume,
    onSystemResume,
    checkClockJump,
    acquireLifecycleLock,
    setOrganizerPhase,
    clearOrganizerPhase,
    getState(kbId: string): KnowledgeRuntimeState | undefined {
      const runtime = runtimes.get(kbId)
      if (runtime === undefined) return undefined
      return {
        id: runtime.record.id,
        sourceDir: runtime.record.sourceDir,
        phase: runtime.phase,
        watchPaused: runtime.watchPaused,
        watching: runtime.watcher !== undefined,
        ...(runtime.lastSyncedAt === undefined ? {} : { lastSyncedAt: runtime.lastSyncedAt }),
        ...(runtime.lastError === undefined ? {} : { lastError: runtime.lastError }),
        ...(runtime.progress === undefined ? {} : { progress: { ...runtime.progress } }),
        ...(runtime.retryingSkipped ? { retryingSkipped: true } : {}),
      }
    },
    getMetricsForTest(kbId: string): SyncEngineMetrics {
      const runtime = runtimes.get(kbId)
      if (runtime === undefined) return { fullRechunkCount: 0, periodicReconcileCount: 0 }
      return {
        fullRechunkCount: runtime.metrics.fullRechunkCount,
        periodicReconcileCount: runtime.metrics.periodicReconcileCount,
      }
    },
    setCaseSensitiveForTest(kbId: string, caseSensitive: boolean): void {
      const runtime = requireRuntime(kbId)
      runtime.caseSensitive = caseSensitive
      runtime.caseSensitivePinned = true
    },
    simulateWatchErrorForTest(kbId: string, err: Error): void {
      onWatcherError(requireRuntime(kbId), err)
    },
    async dispose(): Promise<void> {
      if (disposed) return
      disposed = true
      clearInterval(periodicTimer)
      clearInterval(clockTimer)
      // 退场先同步中止全部在途补跑（只发 abort，绝不 await 视觉 HTTP / 渲染）。
      for (const controller of retryControllers.values()) controller.abort()
      retryControllers.clear()
      for (const runtime of runtimes.values()) {
        cancelRuntimeStaggerTimers(runtime)
        cancelRuntimeStableTimers(runtime)
      }
      for (const timer of staggerTimers) clearTimeout(timer)
      staggerTimers.clear()
      listeners.clear()
      const ids = [...runtimes.keys()]
      const tasks: Array<Promise<void>> = ids.map(async (kbId) => {
        try {
          await stopKb(kbId)
        } catch {
          // 退场尽力而为：单个库停机失败不阻断其它库。
        }
      })
      // 转写器退场纳入 1 秒预算：`VisionTranscriber.dispose()` 立即返回。
      tasks.push(
        visionTranscriber === undefined
          ? Promise.resolve()
          : visionTranscriber.dispose().catch(() => undefined),
      )
      await Promise.all(tasks)
    },
  }
}
