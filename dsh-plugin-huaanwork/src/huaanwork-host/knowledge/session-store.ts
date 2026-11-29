/**
 * 会话知识库挂载与结构化引用存储（M1-3 Task 1；规格 §5.2 / §9.1）。
 *
 * 两套持久化：
 * - `<profileDir>/session-knowledge.json`：`Record<string, string[]>`（sessionId → kbIds），
 *   只由 `set` / `remove` / `pruneDeletedKb` / `pruneOrphan` 改写，共用一条 per-profileDir
 *   串行队列；
 * - `<profileDir>/session-citations/<sessionId>.json`：按根父会话归集 `chunk` / `wiki`
 *   两种引用，`append` 与 `remove` 共用一条 per-session 串行队列。
 *
 * 写入一律 `writeFileAtomic` + `{ mode: 0o600, dirMode: 0o700 }`。删除与在途追加不得把
 * 已删文件再写回来：删除先同步登记墓碑，队列内的迟到追加看到墓碑即跳过并记日志。
 * 墓碑会在 `setSessionKnowledge`（显式挂载/重建同一稳定 sessionId，如 `fresh:false`
 * 的默认会话）时退场，删除后在同一 Host 进程内重建的会话仍能继续追加引用。
 *
 * 读取分两类：文件缺失（ENOENT）与损坏 JSON 按规格降级为空（后者下一次写入可修复）；
 * 其余 I/O 错误（EACCES/EIO/EMFILE 等）只记日志，写入口看到 `readable=false` 就跳过
 * 改写——绝不把读不到的旧内容当成空表写回，从而截断其它会话的挂载或引用。
 *
 * 所有公开写入口都只记日志、Promise resolve（规格 §9.1：写盘失败绝不取消对话回合）。
 * 本文件在 Host 线程运行，保持可擦除 TypeScript 语法；类型导入写 `import type`。
 */

import { existsSync } from 'node:fs'
import { readFile, readdir, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'

import { writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'

import { readSessionHeader } from '../session-view.ts'
// 会话日志枚举复用 sessions.ts 的既有实现（2 层/3 层目录与 `.jsonl.zstd` 兼容）。
// sessions.ts 只以 `import type` 引用本模块类型（`verbatimModuleSyntax` 下会被擦除），
// 因此运行时依赖是单向的 session-store → sessions，不存在求值期循环。
import { sessionLogFiles } from '../sessions.ts'
import { assertSafePathSegment } from '../workspace-state.ts'
import type { ChunkLocator } from './types.ts'

/** 挂载表文件名（规格 §5.2）。 */
export const SESSION_KNOWLEDGE_FILE = 'session-knowledge.json'
/** 引用文件目录名（规格 §5.2）。 */
export const SESSION_CITATIONS_DIR = 'session-citations'
/** 单会话引用文件条数上限（规格 §9.1）。 */
export const SESSION_CITATION_MAX_ENTRIES = 200
/** 单会话引用文件 UTF-8 字节上限（规格 §9.1）。 */
export const SESSION_CITATION_MAX_BYTES = 256 * 1024
/** 单条引用摘录字符上限（与检索摘录同口径）。 */
export const SESSION_CITATION_EXCERPT_MAX_CHARS = 200

/** 会话默认挂载的宿主内存镜像（`version` 为内存态单调版本，Task 2 用于排队写回仲裁）。 */
export type SessionKnowledgeMount = {
  readonly kbIds: readonly string[]
  version: number
}

/** 引用检索模式：`kb_read_chunk` 不是检索，固定写 `'chunk'`（计划口径第 5 条）。 */
export type KnowledgeCitationSearchMode = 'fts' | 'fts-backfilling' | 'fts-fallback' | 'hybrid' | 'chunk'

/** 切片引用（来自 `kb_search` / `kb_read_chunk`；不以 `chunkId` 作历史定位主键）。 */
export type KnowledgeChunkCitation = {
  readonly kind: 'chunk'
  readonly clientMessageId: string
  readonly childSessionId?: string
  readonly kbId: string
  readonly kbName: string
  readonly docId: string
  readonly relPath: string
  readonly sha256: string
  readonly extractConfigHash: string
  readonly ordinal: number
  readonly locator: ChunkLocator
  readonly excerpt: string
  readonly searchMode: KnowledgeCitationSearchMode
  readonly stale: boolean
  readonly sourceUnavailable: boolean
}

/** Wiki 引用（来自 `kb_read_wiki`；保存 `wikiSha256` 识别同路径的新内容）。 */
export type KnowledgeWikiCitation = {
  readonly kind: 'wiki'
  readonly clientMessageId: string
  readonly childSessionId?: string
  readonly kbId: string
  readonly kbName: string
  readonly wikiPath: string
  readonly wikiSha256: string
  readonly title?: string
  readonly excerpt: string
  readonly sourceUnavailable: boolean
}

export type KnowledgeCitation = KnowledgeChunkCitation | KnowledgeWikiCitation

/** 注入 `sessions.releaseSessionRuntime` 的异步删盘入口。 */
export type SessionKnowledgeCleaner = (sessionId: string) => Promise<void>

type Logger = (message: string) => void

/** 挂载表串行队列：per-profileDir（规范化绝对路径）。 */
const profileQueues = new Map<string, Promise<void>>()
/** 引用文件串行队列：per-session 文件路径。 */
const citationQueues = new Map<string, Promise<void>>()
/** 已删除的引用文件：迟到追加看到墓碑即跳过，绝不复活已删文件。 */
const removedCitationFiles = new Set<string>()

function errorCode(error: unknown): string | undefined {
  return (error as { code?: string } | null)?.code
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function profileQueueKey(profileDir: string): string {
  return join(resolve(profileDir), SESSION_KNOWLEDGE_FILE)
}

function citationQueueKey(profileDir: string, sessionId: string): string {
  return resolve(sessionCitationsPath(profileDir, sessionId))
}

/**
 * 串行排队：后一个任务总在前一个落定后开始（前一个失败也继续）。队列自身只留
 * 已兜错的 tail，调用方拿到的是自己的 `next`（`set` 的写失败在其内部转成日志）。
 */
function enqueueSerial<T>(
  queues: Map<string, Promise<void>>,
  key: string,
  task: () => Promise<T>,
): Promise<T> {
  const previous = queues.get(key) ?? Promise.resolve()
  const next = previous.then(task, task)
  const tail = next.then(() => undefined, () => undefined)
  queues.set(key, tail)
  return next.finally(() => {
    if (queues.get(key) === tail) queues.delete(key)
  })
}

export function sessionKnowledgePath(profileDir: string): string {
  return join(profileDir, SESSION_KNOWLEDGE_FILE)
}

export function sessionCitationsDir(profileDir: string): string {
  return join(profileDir, SESSION_CITATIONS_DIR)
}

/** `<profileDir>/session-citations/<sessionId>.json`；sessionId 必须通过安全段校验。 */
export function sessionCitationsPath(profileDir: string, sessionId: string): string {
  return join(sessionCitationsDir(profileDir), `${assertSafePathSegment(sessionId, 'sessionId')}.json`)
}

function serializeSessionKnowledgeMap(map: Record<string, readonly string[]>): string {
  const ordered: Record<string, string[]> = {}
  for (const key of Object.keys(map).sort()) ordered[key] = [...(map[key] ?? [])]
  return `${JSON.stringify(ordered, null, 2)}\n`
}

function parseSessionKnowledgeMap(
  content: string,
  logger?: Logger,
): Record<string, readonly string[]> | undefined {
  let parsed: unknown
  try {
    parsed = JSON.parse(content)
  } catch {
    return undefined
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined
  const map: Record<string, readonly string[]> = {}
  for (const [sessionId, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (sessionId.length === 0 || !Array.isArray(value)) {
      logger?.(`[knowledge] dropped invalid session-knowledge.json entry ${sessionId || '<empty>'}`)
      continue
    }
    if (value.some(item => typeof item !== 'string' || item.length === 0)) {
      logger?.(`[knowledge] dropped invalid session-knowledge.json kbIds for ${sessionId}`)
      continue
    }
    map[sessionId] = [...new Set(value as string[])]
  }
  return map
}

/**
 * 挂载表读取结果。`readable: false` 只用于非 ENOENT 的 I/O 错误（EACCES/EIO/EMFILE 等）：
 * 磁盘上的旧文件可能完好，只是本轮读不到；写入口必须据此跳过整表改写。
 * 文件缺失与损坏 JSON 不算不可读（缺失 = 空表；损坏按规格降级为空，下一次写入可修复）。
 */
type SessionKnowledgeRead =
  | { readonly readable: true; readonly map: Record<string, readonly string[]> }
  | { readonly readable: false }

async function loadSessionKnowledgeMap(
  profileDir: string,
  logger?: Logger,
): Promise<SessionKnowledgeRead> {
  let content: string
  try {
    content = await readFile(sessionKnowledgePath(profileDir), 'utf8')
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return { readable: true, map: {} }
    logger?.(`[knowledge] failed to read session-knowledge.json; keeping it untouched: ${errorMessage(error)}`)
    return { readable: false }
  }
  const parsed = parseSessionKnowledgeMap(content, logger)
  if (parsed === undefined) {
    logger?.('[knowledge] corrupt session-knowledge.json; treating it as empty')
    return { readable: true, map: {} }
  }
  return { readable: true, map: parsed }
}

/**
 * 读取挂载表。文件缺失或损坏（含顶层形状不符）返回空对象并记日志；启动水合与
 * 剪枝都经这里，损坏或暂态不可读都不阻断启动。写入口不经本函数，而是用
 * `loadSessionKnowledgeMap` 的 `readable` 位决定是否跳过改写。
 */
export async function readSessionKnowledgeMap(
  profileDir: string,
  logger?: Logger,
): Promise<Record<string, readonly string[]>> {
  const read = await loadSessionKnowledgeMap(profileDir, logger)
  return read.readable ? read.map : {}
}

async function writeSessionKnowledgeMap(
  profileDir: string,
  map: Record<string, readonly string[]>,
): Promise<void> {
  await writeFileAtomic(sessionKnowledgePath(profileDir), serializeSessionKnowledgeMap(map), {
    mode: 0o600,
    dirMode: 0o700,
  })
}

/**
 * 退掉该会话的引用删除墓碑：显式挂载或同一确定性 `sessionId` 新回合启动 = 该会话
 * 又活过来了（稳定 id 的默认会话被删后在同一个 Host 进程内重建正是这两条路径），
 * 迟到追加不得再被永久抑制。
 * 非法 sessionId 无需处理：追加路径用同一校验失败并记日志，本来就不会落盘。
 */
export function retireSessionCitationTombstone(profileDir: string, sessionId: string, logger?: Logger): void {
  let queueKey: string
  try {
    queueKey = citationQueueKey(profileDir, sessionId)
  } catch (error) {
    logger?.(`[knowledge] invalid citation session id on remount: ${errorMessage(error)}`)
    return
  }
  removedCitationFiles.delete(queueKey)
}

/**
 * 写回会话默认挂载。空数组 = 取消挂载（不保留空条目）。写盘失败只记日志并 resolve。
 * 旧表读不到（EACCES/EIO/EMFILE 等）时只记日志并跳过改写：内存里的挂载由调用方
 * （路由/宿主）照常更新，当前这轮仍可用，但磁盘上其它会话的既有条目绝不被截断。
 */
export async function setSessionKnowledge(
  profileDir: string,
  sessionId: string,
  kbIds: readonly string[],
  logger?: Logger,
): Promise<void> {
  const deduped = [...new Set(kbIds.filter(id => typeof id === 'string' && id.length > 0))]
  // 同步退墓碑（早于入队）：之后到达的追加必须能重新落盘。
  retireSessionCitationTombstone(profileDir, sessionId, logger)
  return enqueueSerial(profileQueues, profileQueueKey(profileDir), async () => {
    try {
      const read = await loadSessionKnowledgeMap(profileDir, logger)
      if (!read.readable) {
        logger?.(`[knowledge] skipped session mount write for ${sessionId}: session-knowledge.json is unreadable`)
        return
      }
      const map = read.map
      if (deduped.length === 0) delete map[sessionId]
      else map[sessionId] = deduped
      await writeSessionKnowledgeMap(profileDir, map)
    } catch (error) {
      logger?.(`[knowledge] failed to persist session-knowledge.json: ${errorMessage(error)}`)
    }
  })
}

/** 删除单个会话的默认挂载键；键不存在或旧表读不到时不重写文件。写失败只记日志。 */
export async function removeSessionKnowledge(
  profileDir: string,
  sessionId: string,
  logger?: Logger,
): Promise<void> {
  return enqueueSerial(profileQueues, profileQueueKey(profileDir), async () => {
    try {
      const read = await loadSessionKnowledgeMap(profileDir, logger)
      if (!read.readable) {
        logger?.(`[knowledge] skipped session mount removal for ${sessionId}: session-knowledge.json is unreadable`)
        return
      }
      const map = read.map
      if (!(sessionId in map)) return
      delete map[sessionId]
      await writeSessionKnowledgeMap(profileDir, map)
    } catch (error) {
      logger?.(`[knowledge] failed to remove session mount ${sessionId}: ${errorMessage(error)}`)
    }
  })
}

/**
 * 删库后的挂载剪枝：把 `kbId` 从所有会话挂载里滤掉，空条目整键删除。
 * 返回实际被改动的会话 id（调用方据此同步内存镜像）。写失败只记日志。
 */
export async function pruneDeletedKbFromSessions(
  profileDir: string,
  kbId: string,
  logger?: Logger,
): Promise<readonly string[]> {
  return enqueueSerial(profileQueues, profileQueueKey(profileDir), async () => {
    const touched: string[] = []
    try {
      const read = await loadSessionKnowledgeMap(profileDir, logger)
      if (!read.readable) {
        logger?.(`[knowledge] skipped pruning deleted kb ${kbId}: session-knowledge.json is unreadable`)
        return touched
      }
      const map = read.map
      let changed = false
      for (const [sessionId, kbIds] of Object.entries(map)) {
        if (!kbIds.includes(kbId)) continue
        touched.push(sessionId)
        const next = kbIds.filter(id => id !== kbId)
        if (next.length === 0) delete map[sessionId]
        else map[sessionId] = next
        changed = true
      }
      if (changed) await writeSessionKnowledgeMap(profileDir, map)
    } catch (error) {
      logger?.(`[knowledge] failed to prune deleted kb ${kbId} from session mounts: ${errorMessage(error)}`)
    }
    return touched
  })
}

/** 去重键（规格 §9.1 逐字：`clientMessageId + 'chunk' + kbId + docId + ordinal` 等）。 */
export function citationDedupeKey(citation: KnowledgeCitation): string {
  if (citation.kind === 'chunk') {
    return `${citation.clientMessageId}chunk${citation.kbId}${citation.docId}${citation.ordinal}`
  }
  return `${citation.clientMessageId}wiki${citation.kbId}${citation.wikiPath}`
}

function normalizeCitation(citation: KnowledgeCitation): KnowledgeCitation {
  if (citation.excerpt.length <= SESSION_CITATION_EXCERPT_MAX_CHARS) return citation
  return { ...citation, excerpt: citation.excerpt.slice(0, SESSION_CITATION_EXCERPT_MAX_CHARS) }
}

/**
 * 按条数与 UTF-8 字节双上限从队首（最旧）淘汰。返回真正落盘的对象与序列化文本；
 * 序列化使用紧凑 JSON，字节数以最终文本为准（`Buffer.byteLength(_, 'utf8')`）。
 */
function boundCitations(citations: readonly KnowledgeCitation[]): {
  citations: KnowledgeCitation[]
  serialized: string
} {
  const kept = [...citations]
  const encoded = kept.map(citation => JSON.stringify(citation))
  let bytes = 2 + encoded.reduce((total, item) => total + Buffer.byteLength(item, 'utf8'), 0)
    + Math.max(0, encoded.length - 1)
  while (kept.length > SESSION_CITATION_MAX_ENTRIES || bytes > SESSION_CITATION_MAX_BYTES) {
    const dropped = encoded.shift()
    kept.shift()
    if (dropped === undefined) break
    bytes -= Buffer.byteLength(dropped, 'utf8')
    if (kept.length > 0) bytes -= 1
  }
  return { citations: kept, serialized: `[${encoded.join(',')}]` }
}

function parseCitations(content: string, logger?: Logger): KnowledgeCitation[] | undefined {
  let parsed: unknown
  try {
    parsed = JSON.parse(content)
  } catch {
    return undefined
  }
  if (!Array.isArray(parsed)) return undefined
  const citations: KnowledgeCitation[] = []
  let dropped = 0
  for (const item of parsed) {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) {
      dropped += 1
      continue
    }
    const kind = (item as { kind?: unknown }).kind
    if (kind !== 'chunk' && kind !== 'wiki') {
      dropped += 1
      continue
    }
    citations.push(item as KnowledgeCitation)
  }
  if (dropped > 0) logger?.(`[knowledge] dropped ${dropped} malformed session citation record(s)`)
  return citations
}

/**
 * 引用文件读取结果。`readable: false` 只用于非 ENOENT 的 I/O 错误：文件很可能仍在，
 * 追加路径必须跳过改写，否则会把旧引用整文件截断成「只有本次新增的一条」。
 */
type CitationsRead =
  | { readonly readable: true; readonly citations: KnowledgeCitation[] }
  | { readonly readable: false }

async function loadCitationsAt(filePath: string, logger?: Logger): Promise<CitationsRead> {
  let content: string
  try {
    content = await readFile(filePath, 'utf8')
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return { readable: true, citations: [] }
    logger?.(`[knowledge] failed to read session citations ${filePath}; keeping the file untouched: ${errorMessage(error)}`)
    return { readable: false }
  }
  const parsed = parseCitations(content, logger)
  if (parsed === undefined) {
    logger?.(`[knowledge] corrupt session citations ${filePath}; treating it as empty`)
    return { readable: true, citations: [] }
  }
  return { readable: true, citations: parsed }
}

async function readCitationsAt(filePath: string, logger?: Logger): Promise<KnowledgeCitation[]> {
  const read = await loadCitationsAt(filePath, logger)
  return read.readable ? read.citations : []
}

/** 读取该会话的引用（损坏/缺失返回空数组）。读取无锁：原子替换保证读到完整快照。 */
export async function readSessionCitations(
  profileDir: string,
  sessionId: string,
  logger?: Logger,
): Promise<readonly KnowledgeCitation[]> {
  let filePath: string
  try {
    filePath = sessionCitationsPath(profileDir, sessionId)
  } catch (error) {
    logger?.(`[knowledge] invalid citation session id: ${errorMessage(error)}`)
    return []
  }
  return await readCitationsAt(filePath, logger)
}

/**
 * 追加一条引用：同键先去重再压到队尾（最新），再按 200 条 / 256 KB 丢最旧。
 * 写盘失败只记日志并 resolve，绝不取消当前回合。
 */
export async function appendSessionCitation(
  profileDir: string,
  sessionId: string,
  citation: KnowledgeCitation,
  logger?: Logger,
): Promise<void> {
  let filePath: string
  try {
    filePath = sessionCitationsPath(profileDir, sessionId)
  } catch (error) {
    logger?.(`[knowledge] invalid citation session id: ${errorMessage(error)}`)
    return
  }
  const normalized = normalizeCitation(citation)
  const dedupeKey = citationDedupeKey(normalized)
  const queueKey = resolve(filePath)
  return enqueueSerial(citationQueues, queueKey, async () => {
    if (removedCitationFiles.has(queueKey)) {
      // 会话已删：迟到追加被墓碑挡住。这条日志是该路径上的唯一诊断——
      // 稳定 id 重建时会话若未重新挂载，这里能直接看到引用为什么没落盘。
      logger?.(`[knowledge] skipped citation append for removed session ${sessionId}`)
      return
    }
    try {
      const read = await loadCitationsAt(filePath, logger)
      if (!read.readable) {
        logger?.(`[knowledge] skipped citation append for ${sessionId}: ${filePath} is unreadable`)
        return
      }
      const next = read.citations.filter(item => citationDedupeKey(item) !== dedupeKey)
      next.push(normalized)
      const { serialized } = boundCitations(next)
      await writeFileAtomic(filePath, serialized, { mode: 0o600, dirMode: 0o700 })
    } catch (error) {
      logger?.(`[knowledge] failed to append session citation for ${sessionId}: ${errorMessage(error)}`)
    }
  })
}

/**
 * 删除该会话的引用文件。墓碑在入队前同步登记：删除（含会话级联）之后才到达的
 * 迟到追加看到墓碑即跳过，绝不把已删文件写回来。
 */
export async function removeSessionCitations(
  profileDir: string,
  sessionId: string,
  logger?: Logger,
): Promise<void> {
  let filePath: string
  try {
    filePath = sessionCitationsPath(profileDir, sessionId)
  } catch (error) {
    logger?.(`[knowledge] invalid citation session id: ${errorMessage(error)}`)
    return
  }
  const queueKey = resolve(filePath)
  removedCitationFiles.add(queueKey)
  return enqueueSerial(citationQueues, queueKey, async () => {
    try {
      await rm(filePath, { force: true })
    } catch (error) {
      if (errorCode(error) !== 'ENOENT') {
        logger?.(`[knowledge] failed to remove session citations ${filePath}: ${errorMessage(error)}`)
      }
    }
  })
}

/**
 * 剪枝孤儿引用文件但不登记进程期删除墓碑：若同确定性 id 的默认会话随后被创建，
 * 启动剪枝不应阻断它的新引用落盘。
 */
async function removeOrphanSessionCitations(
  profileDir: string,
  sessionId: string,
  logger?: Logger,
): Promise<void> {
  let filePath: string
  try {
    filePath = sessionCitationsPath(profileDir, sessionId)
  } catch (error) {
    logger?.(`[knowledge] invalid citation session id: ${errorMessage(error)}`)
    return
  }
  const queueKey = resolve(filePath)
  return enqueueSerial(citationQueues, queueKey, async () => {
    try {
      await rm(filePath, { force: true })
    } catch (error) {
      if (errorCode(error) !== 'ENOENT') {
        logger?.(`[knowledge] failed to remove orphan session citations ${filePath}: ${errorMessage(error)}`)
      }
    }
  })
}

/**
 * 宿主注入给 `releaseSessionRuntime` 的清理队列（同步函数只投递，不 await）。
 * `profileDir` 缺失（精简测试桩/第三方 Host）时降级为 no-op。
 */
export function createSessionKnowledgeCleanupQueue(
  profileDir: string | undefined,
  logger?: Logger,
): SessionKnowledgeCleaner {
  if (profileDir === undefined || profileDir.length === 0) {
    return async () => {}
  }
  return async (sessionId) => {
    await Promise.all([
      removeSessionKnowledge(profileDir, sessionId, logger),
      removeSessionCitations(profileDir, sessionId, logger),
    ])
  }
}

/**
 * 启动/存量清扫后的孤立记录剪枝（规格 §9.1）：删掉已无会话日志的挂载键与引用文件。
 *
 * - 映射为空且引用目录不存在时 O(1) 短路，不读 `sessionsDir`（R-6.12-1 启动 I/O 纪律）；
 * - 有条目时复用 `sessionLogFiles` + `readSessionHeader`（兼容 2 层/3 层目录与
 *   `.jsonl.zstd`）；
 * - 单条日志读取异常时保守放弃本轮剪枝（不据此删除任何挂载）；
 * - 返回剪枝后的挂载表，调用方据此水合内存镜像（不再重复读盘）。
 */
export async function pruneOrphanSessionKnowledge(
  profileDir: string,
  sessionsDir: string,
  logger?: Logger,
): Promise<Record<string, readonly string[]>> {
  const map = await readSessionKnowledgeMap(profileDir, logger)
  const citationsDir = sessionCitationsDir(profileDir)
  const citationsDirExists = existsSync(citationsDir)
  if (Object.keys(map).length === 0 && !citationsDirExists) return map

  // 枚举失败（非 ENOENT）直接上抛：调用方记日志，绝不在无法枚举时把全部挂载当孤儿删掉。
  const files = await sessionLogFiles(sessionsDir)
  const liveSessionIds = new Set<string>()
  let scanReliable = true
  for (const file of files) {
    try {
      const header = await readSessionHeader(file)
      const id = typeof header?.id === 'string' ? header.id : undefined
      if (id !== undefined && id.length > 0) liveSessionIds.add(id)
    } catch (error) {
      scanReliable = false
      logger?.(`[knowledge] session log scan failed at ${file}; skipping orphan pruning: ${errorMessage(error)}`)
      break
    }
  }
  if (!scanReliable) return map

  const orphanMountIds = Object.keys(map).filter(sessionId => !liveSessionIds.has(sessionId))
  let surviving = map
  if (orphanMountIds.length > 0) {
    surviving = await enqueueSerial(profileQueues, profileQueueKey(profileDir), async () => {
      try {
        const read = await loadSessionKnowledgeMap(profileDir, logger)
        if (!read.readable) {
          // 复读拿不到旧表：放弃本轮改写（返回初读结果），绝不把不可读当空表截断。
          logger?.('[knowledge] skipped orphan session mount pruning: session-knowledge.json is unreadable')
          return map
        }
        const current = read.map
        let changed = false
        for (const sessionId of orphanMountIds) {
          if (!(sessionId in current)) continue
          delete current[sessionId]
          changed = true
        }
        if (changed) await writeSessionKnowledgeMap(profileDir, current)
        return current
      } catch (error) {
        logger?.(`[knowledge] failed to prune orphan session mounts: ${errorMessage(error)}`)
        return map
      }
    })
  }

  if (citationsDirExists) {
    let names: string[] = []
    try {
      names = await readdir(citationsDir)
    } catch (error) {
      if (errorCode(error) !== 'ENOENT') {
        logger?.(`[knowledge] failed to enumerate session citations: ${errorMessage(error)}`)
      }
    }
    for (const name of names) {
      if (!name.endsWith('.json')) continue
      const sessionId = name.slice(0, -'.json'.length)
      if (sessionId.length === 0 || liveSessionIds.has(sessionId)) continue
      await removeOrphanSessionCitations(profileDir, sessionId, logger)
    }
  }

  return surviving
}
