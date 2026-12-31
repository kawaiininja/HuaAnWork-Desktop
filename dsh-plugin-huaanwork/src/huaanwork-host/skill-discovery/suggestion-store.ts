/**
 * 自动技能发现候选暂存存储 (`<profileDir>/skill-suggestions/`).
 *
 * 隔离边界 (spec §7.3 / §8.4 / §10):
 * - 暂存目录 `0o700`、文件 `0o600` (POSIX), 写盘统一走 `@deepseek-ai/dsh-atomic-write` 的
 *   `writeFileAtomic` + `chmod(0o600)`, 所有路径读写前先 `lstat` 拒符号链接。
 * - `suggestionId` 严格 UUIDv4 (`items/<uuid>.json`), 拒绝一切路径穿越与保留文件名。
 * - `listPending` / `readEligibilitySnapshot` / `hasDailyQuota` 纯只读: 过滤过期 (>30 天) 与
 *   已写入 `skill-local-state.json` `discoverySuggestionId` 的幽灵卡, 绝不删除磁盘文件。
 * - `state.json` 损坏 fail-closed: 读路径带回 `stateCorrupt` 不抛错不写盘, 过滤写路径拒绝覆盖,
 *   只有显式 `resetFilters` 允许重建干净 `state.json`。
 * - `clearPending` 只清空暂存 `items/`, 不写冷却/抑制, 绝不触碰 `<profileDir>/skills/` 及正式技能状态。
 */

import { lstatSync, readFileSync } from 'node:fs'
import type { Stats } from 'node:fs'
import { chmod, lstat, mkdir, readFile, readdir, unlink } from 'node:fs/promises'
import { join, resolve } from 'node:path'

import { writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import { SKILL_NAME_RE } from '@huaanwork/skill-format/markdown'

import type { SkillSuggestionItem } from '../../client-huaanwork/rpc-types.ts'
import { CorruptSkillLocalStateError, readSkillLocalState } from '../skill-local-state.ts'
import { UUID_V4_RE } from './types.ts'
import type { SkillDiscoveryStateFile, SkillSuggestionRecord } from './types.ts'

const FILE_MODE = 0o600
const DIR_MODE = 0o700
const MAX_PENDING_ITEMS = 10
const DAILY_RUN_LIMIT = 5
const DAY_MS = 24 * 60 * 60 * 1000
const DISMISS_COOLDOWN_MS = 14 * DAY_MS
const MODEL_SKIP_COOLDOWN_MS = 7 * DAY_MS

export type SkillSuggestionStoreErrorCode =
  | 'invalid-suggestion-id'
  | 'invalid-record'
  | 'invalid-fingerprint'
  | 'symlink-refused'
  | 'state-corrupt'
  | 'item-corrupt'
  | 'queue-full'
  | 'daily-quota-exceeded'

export class SkillSuggestionStoreError extends Error {
  readonly code: SkillSuggestionStoreErrorCode

  constructor(code: SkillSuggestionStoreErrorCode, message: string) {
    super(message)
    this.name = 'SkillSuggestionStoreError'
    this.code = code
  }
}

export type SkillSuggestionListPendingResult = {
  items: SkillSuggestionItem[]
  suppressedCount: number
  stateCorrupt?: string
}

export type SkillSuggestionEligibilitySnapshot = {
  pendingCount: number
  pendingFingerprints: ReadonlySet<string>
  cooldowns: Record<string, number>
  suppressed: ReadonlySet<string>
  stateCorrupt?: string
}

export type SkillSuggestionStore = {
  listPending(): Promise<SkillSuggestionListPendingResult>
  readSuggestion(suggestionId: string): Promise<SkillSuggestionRecord | undefined>
  putProposal(record: SkillSuggestionRecord): Promise<void>
  deleteSuggestion(suggestionId: string): Promise<void>
  dismissSuggestion(suggestionId: string): Promise<boolean>
  suppressSuggestion(suggestionId: string): Promise<{ removed: boolean; suppressedCount: number }>
  recordModelSkip(clusterId: string, nowMs?: number, shouldCommit?: () => boolean): Promise<void>
  clearPending(): Promise<number>
  resetFilters(): Promise<boolean>
  hasDailyQuota(nowMs?: number): boolean
  consumeDailyQuota(nowMs?: number, shouldCommit?: () => boolean): Promise<boolean>
  refundDailyQuota(nowMs?: number): Promise<boolean>
  purgeExpiredItems(): Promise<number>
  reconcileSessionRemoval(sessionId: string): Promise<number>
  readEligibilitySnapshot(): Promise<SkillSuggestionEligibilitySnapshot>
}

type StateReadResult = { state?: SkillDiscoveryStateFile; stateCorrupt?: string }

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string')
}

function isProposal(value: unknown): value is SkillSuggestionRecord['proposal'] {
  return (
    isRecord(value)
    && typeof value.name === 'string'
    && SKILL_NAME_RE.test(value.name)
    && typeof value.description === 'string'
    && typeof value.whenToUse === 'string'
    && typeof value.body === 'string'
  )
}

function isEvidence(value: unknown): value is SkillSuggestionRecord['evidence'] {
  return (
    isRecord(value)
    && (value.triggerKind === 'cross-session' || value.triggerKind === 'single-session')
    && typeof value.hitCount === 'number'
    && Number.isFinite(value.hitCount)
    && typeof value.sessionCount === 'number'
    && Number.isFinite(value.sessionCount)
    && typeof value.windowDays === 'number'
    && Number.isFinite(value.windowDays)
    && (value.hasChildSessions === undefined || typeof value.hasChildSessions === 'boolean')
    && (value.osAppIds === undefined || isStringArray(value.osAppIds))
    && isStringArray(value.sampleTitles)
  )
}

function isValidRecord(value: unknown): value is SkillSuggestionRecord {
  return (
    isRecord(value)
    && value.schemaVersion === 1
    && typeof value.suggestionId === 'string'
    && UUID_V4_RE.test(value.suggestionId)
    && (value.sourceKind === 'main-session' || value.sourceKind === 'os-activity')
    && typeof value.patternFingerprint === 'string'
    && value.patternFingerprint.length > 0
    && value.status === 'pending'
    && typeof value.createdAt === 'string'
    && Number.isFinite(Date.parse(value.createdAt))
    && typeof value.expiresAt === 'string'
    && Number.isFinite(Date.parse(value.expiresAt))
    && (value.sourceSessionId === undefined || typeof value.sourceSessionId === 'string')
    && isStringArray(value.contributingSessionIds)
    && isProposal(value.proposal)
    && isStringArray(value.summarySteps)
    && isEvidence(value.evidence)
  )
}

function defaultState(): SkillDiscoveryStateFile {
  return {
    schemaVersion: 1,
    cooldowns: {},
    suppressedFingerprints: [],
    dailyQuotaDate: '',
    dailyRunsUsed: 0,
  }
}

/** 解析并校验 state.json 结构;任何结构偏差抛普通 Error 供上层转成 stateCorrupt 诊断。 */
function parseStateFile(raw: string): SkillDiscoveryStateFile {
  const parsed: unknown = JSON.parse(raw)
  if (!isRecord(parsed) || parsed.schemaVersion !== 1) {
    throw new Error('schemaVersion 必须为 1')
  }
  if (!isRecord(parsed.cooldowns)) {
    throw new Error('cooldowns 必须是对象')
  }
  const cooldowns: Record<string, number> = {}
  for (const [key, value] of Object.entries(parsed.cooldowns)) {
    if (key === '__proto__' || typeof value !== 'number' || !Number.isFinite(value)) {
      throw new Error(`cooldowns 包含非法键或值:${key}`)
    }
    cooldowns[key] = value
  }
  if (
    !isStringArray(parsed.suppressedFingerprints)
    || parsed.suppressedFingerprints.some((item) => item.length === 0)
  ) {
    throw new Error('suppressedFingerprints 必须是非空字符串数组')
  }
  if (typeof parsed.dailyQuotaDate !== 'string') {
    throw new Error('dailyQuotaDate 必须是字符串')
  }
  if (
    typeof parsed.dailyRunsUsed !== 'number'
    || !Number.isInteger(parsed.dailyRunsUsed)
    || parsed.dailyRunsUsed < 0
  ) {
    throw new Error('dailyRunsUsed 必须是非负整数')
  }
  return {
    schemaVersion: 1,
    cooldowns,
    suppressedFingerprints: [...new Set(parsed.suppressedFingerprints)],
    dailyQuotaDate: parsed.dailyQuotaDate,
    dailyRunsUsed: parsed.dailyRunsUsed,
  }
}

/** 本地自然日 YYYY-MM-DD (对齐规格 §6.4 跨本地自然日重置日配额)。 */
function localDateKey(ms: number): string {
  const date = new Date(ms)
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

function assertValidSuggestionId(value: unknown): asserts value is string {
  if (typeof value !== 'string' || !UUID_V4_RE.test(value)) {
    throw new SkillSuggestionStoreError(
      'invalid-suggestion-id',
      `suggestionId 必须是合法 UUIDv4:${String(value)}`,
    )
  }
}

/** I10-d:UUID_V4_RE 带 /i,大写 id 可入路由;按 id 寻址的入口统一小写,凭证重放不丢 alreadyCommitted。 */
function normalizeSuggestionId(value: string): string {
  assertValidSuggestionId(value)
  return value.toLowerCase()
}

function errorCode(error: unknown): string | undefined {
  return (error as NodeJS.ErrnoException | null)?.code
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function toItem(record: SkillSuggestionRecord): SkillSuggestionItem {
  return {
    suggestionId: record.suggestionId,
    sourceKind: record.sourceKind,
    patternFingerprint: record.patternFingerprint,
    createdAt: record.createdAt,
    expiresAt: record.expiresAt,
    ...(record.sourceSessionId !== undefined ? { sourceSessionId: record.sourceSessionId } : {}),
    proposal: {
      name: record.proposal.name,
      description: record.proposal.description,
      whenToUse: record.proposal.whenToUse,
      body: record.proposal.body,
    },
    summarySteps: [...record.summarySteps],
    evidence: {
      triggerKind: record.evidence.triggerKind,
      hitCount: record.evidence.hitCount,
      sessionCount: record.evidence.sessionCount,
      windowDays: record.evidence.windowDays,
      ...(record.evidence.hasChildSessions !== undefined
        ? { hasChildSessions: record.evidence.hasChildSessions }
        : {}),
      ...(record.evidence.osAppIds !== undefined ? { osAppIds: [...record.evidence.osAppIds] } : {}),
      sampleTitles: [...record.evidence.sampleTitles],
    },
  }
}

/**
 * 同进程内按规范化 `profileDir` 串行化暂存/过滤写操作, 避免异步读改写交错丢失冷却或日配额计数。
 * 纯读路径不加锁 (`writeFileAtomic` rename 保证读者只看到完整旧版或新版)。锁非重入。
 */
const storeWriteLocks = new Map<string, Promise<void>>()

function withStoreWriteLock<T>(profileDir: string, fn: () => Promise<T>): Promise<T> {
  const key = resolve(profileDir)
  const previous = storeWriteLocks.get(key) ?? Promise.resolve()
  const run = previous.then(fn, fn)
  const tail = run.then(() => undefined, () => undefined)
  storeWriteLocks.set(key, tail)
  void tail.then(() => {
    if (storeWriteLocks.get(key) === tail) storeWriteLocks.delete(key)
  })
  return run
}

export function createSkillSuggestionStore(options: {
  profileDir: string
  now?: () => number
}): SkillSuggestionStore {
  const profileDir = options.profileDir
  const now = options.now ?? (() => Date.now())
  const storeDir = join(profileDir, 'skill-suggestions')
  const itemsDir = join(storeDir, 'items')
  const statePath = join(storeDir, 'state.json')
  const itemPath = (suggestionId: string): string => join(itemsDir, `${suggestionId}.json`)

  async function lstatNoSymlink(target: string): Promise<Stats | undefined> {
    try {
      const stats = await lstat(target)
      if (stats.isSymbolicLink()) {
        throw new SkillSuggestionStoreError('symlink-refused', `拒绝符号链接路径:${target}`)
      }
      return stats
    } catch (error) {
      if (errorCode(error) === 'ENOENT') return undefined
      throw error
    }
  }

  function lstatNoSymlinkSync(target: string): Stats | undefined {
    try {
      const stats = lstatSync(target)
      if (stats.isSymbolicLink()) {
        throw new SkillSuggestionStoreError('symlink-refused', `拒绝符号链接路径:${target}`)
      }
      return stats
    } catch (error) {
      if (errorCode(error) === 'ENOENT') return undefined
      throw error
    }
  }

  function parseStateText(raw: string): StateReadResult {
    try {
      return { state: parseStateFile(raw) }
    } catch (error) {
      return { stateCorrupt: `候选过滤状态损坏(${statePath}):${describeError(error)}` }
    }
  }

  async function readStateForRead(): Promise<StateReadResult> {
    await lstatNoSymlink(storeDir)
    const stats = await lstatNoSymlink(statePath)
    if (stats === undefined) return { state: defaultState() }
    let raw: string
    try {
      raw = await readFile(statePath, 'utf8')
    } catch (error) {
      if (errorCode(error) === 'ENOENT') return { state: defaultState() }
      throw error
    }
    return parseStateText(raw)
  }

  function readStateForReadSync(): StateReadResult {
    lstatNoSymlinkSync(storeDir)
    const stats = lstatNoSymlinkSync(statePath)
    if (stats === undefined) return { state: defaultState() }
    let raw: string
    try {
      raw = readFileSync(statePath, 'utf8')
    } catch (error) {
      if (errorCode(error) === 'ENOENT') return { state: defaultState() }
      throw error
    }
    return parseStateText(raw)
  }

  /** 写 state.json 前的 fail-closed 门:损坏或符号链接一律抛错,绝不静默覆盖重置。 */
  async function readStateForWrite(): Promise<SkillDiscoveryStateFile> {
    const result = await readStateForRead()
    if (result.stateCorrupt !== undefined || result.state === undefined) {
      throw new SkillSuggestionStoreError(
        'state-corrupt',
        result.stateCorrupt ?? `候选过滤状态不可用(${statePath})`,
      )
    }
    return result.state
  }

  async function ensurePrivateDir(targetDir: string): Promise<void> {
    await lstatNoSymlink(storeDir)
    if (targetDir !== storeDir) await lstatNoSymlink(targetDir)
    await mkdir(targetDir, { recursive: true, mode: DIR_MODE })
    if (process.platform !== 'win32') {
      await chmod(storeDir, DIR_MODE)
      if (targetDir !== storeDir) await chmod(targetDir, DIR_MODE)
    }
  }

  async function writeStateFile(state: SkillDiscoveryStateFile): Promise<void> {
    // M6:写路径统一裁剪已过期冷却键,防止 state.json 无界增长(读路径保留原值供 fail-closed 判定)。
    const stamp = now()
    state = {
      ...state,
      cooldowns: Object.fromEntries(Object.entries(state.cooldowns).filter(([, until]) => until > stamp)),
    }
    await ensurePrivateDir(storeDir)
    await lstatNoSymlink(statePath)
    await writeFileAtomic(statePath, `${JSON.stringify(state, null, 2)}\n`, {
      mode: FILE_MODE,
      dirMode: DIR_MODE,
    })
    if (process.platform !== 'win32') await chmod(statePath, FILE_MODE)
  }

  async function writeItemFile(record: SkillSuggestionRecord): Promise<void> {
    await ensurePrivateDir(itemsDir)
    const path = itemPath(record.suggestionId)
    await lstatNoSymlink(path)
    await writeFileAtomic(path, `${JSON.stringify(record, null, 2)}\n`, {
      mode: FILE_MODE,
      dirMode: DIR_MODE,
    })
    if (process.platform !== 'win32') await chmod(path, FILE_MODE)
  }

  /** 调用方须已完成 UUIDv4 校验。缺失返回 undefined,符号链接抛错,内容损坏抛具名错。 */
  async function readItemRecordRaw(suggestionId: string): Promise<SkillSuggestionRecord | undefined> {
    await lstatNoSymlink(storeDir)
    await lstatNoSymlink(itemsDir)
    const path = itemPath(suggestionId)
    const stats = await lstatNoSymlink(path)
    if (stats === undefined || !stats.isFile()) return undefined
    let raw: string
    try {
      raw = await readFile(path, 'utf8')
    } catch (error) {
      if (errorCode(error) === 'ENOENT') return undefined
      throw error
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch {
      throw new SkillSuggestionStoreError('item-corrupt', `暂存候选不是合法 JSON:${path}`)
    }
    if (!isValidRecord(parsed)) {
      throw new SkillSuggestionStoreError('item-corrupt', `暂存候选结构非法:${path}`)
    }
    // I10-d:过期此前仅在启动 purge 与 scanPending 生效;按 id 寻址(accept/dismiss/suppress)同样拒绝过期项。
    if (now() >= Date.parse(parsed.expiresAt)) return undefined
    return parsed
  }

  async function unlinkItemRaw(suggestionId: string): Promise<boolean> {
    await lstatNoSymlink(storeDir)
    await lstatNoSymlink(itemsDir)
    const path = itemPath(suggestionId)
    const stats = await lstatNoSymlink(path)
    if (stats === undefined) return false
    try {
      await unlink(path)
      return true
    } catch (error) {
      if (errorCode(error) === 'ENOENT') return false
      throw error
    }
  }

  async function listItemFileNames(): Promise<string[]> {
    await lstatNoSymlink(storeDir)
    await lstatNoSymlink(itemsDir)
    try {
      const entries = await readdir(itemsDir)
      return entries.filter((name) => name.endsWith('.json')).sort()
    } catch (error) {
      if (errorCode(error) === 'ENOENT') return []
      throw error
    }
  }

  /**
   * 幽灵卡集合: `skill-local-state.json` 中已有 `discoverySuggestionId` 的全部 ID。
   * I13-5:只读路径(listPending/readEligibilitySnapshot)在本地技能状态损坏时降级为空集,
   * 保住 GET /list 可用;写路径(putProposal)与 accept 仍 fail-closed,不得在损坏态下落盘。
   */
  function committedSuggestionIds(degradeOnCorrupt: boolean): Set<string> {
    let doc: ReturnType<typeof readSkillLocalState>
    try {
      doc = readSkillLocalState(profileDir)
    } catch (error) {
      if (degradeOnCorrupt && error instanceof CorruptSkillLocalStateError) return new Set()
      throw error
    }
    const ids = new Set<string>()
    for (const entry of Object.values(doc.skills)) {
      if (typeof entry.discoverySuggestionId === 'string') ids.add(entry.discoverySuggestionId)
    }
    return ids
  }

  /**
   * `listPending` / `readEligibilitySnapshot` / `putProposal` 共用的纯只读扫描:
   * 过滤过期与幽灵卡,单个损坏候选文件跳过但不删盘,符号链接一律拒止。
   */
  async function scanPending(nowMs: number, degradeGhostOnCorrupt = false): Promise<{
    records: SkillSuggestionRecord[]
    state: SkillDiscoveryStateFile | undefined
    stateCorrupt: string | undefined
  }> {
    const stateResult = await readStateForRead()
    const ghostIds = committedSuggestionIds(degradeGhostOnCorrupt)
    const names = await listItemFileNames()
    const byId = new Map<string, SkillSuggestionRecord>()
    for (const name of names) {
      const path = join(itemsDir, name)
      const stats = await lstatNoSymlink(path)
      if (stats === undefined || !stats.isFile()) continue
      let raw: string
      try {
        raw = await readFile(path, 'utf8')
      } catch (error) {
        if (errorCode(error) === 'ENOENT') continue
        throw error
      }
      let parsed: unknown
      try {
        parsed = JSON.parse(raw)
      } catch {
        continue
      }
      if (!isValidRecord(parsed)) continue
      // 文件名必须与 suggestionId 对应,保证 listPending 返回的卡片都能被 read/dismiss/delete 按 ID 寻址。
      if (name.toLowerCase() !== `${parsed.suggestionId.toLowerCase()}.json`) continue
      if (nowMs >= Date.parse(parsed.expiresAt)) continue
      if (ghostIds.has(parsed.suggestionId)) continue
      byId.set(parsed.suggestionId, parsed)
    }
    const records = [...byId.values()].sort(
      (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt) || a.suggestionId.localeCompare(b.suggestionId),
    )
    return { records, state: stateResult.state, stateCorrupt: stateResult.stateCorrupt }
  }

  return {
    async listPending(): Promise<SkillSuggestionListPendingResult> {
      const { records, state, stateCorrupt } = await scanPending(now(), true)
      return {
        items: records.map(toItem),
        suppressedCount: state?.suppressedFingerprints.length ?? 0,
        ...(stateCorrupt !== undefined ? { stateCorrupt } : {}),
      }
    },

    async readSuggestion(suggestionId: string): Promise<SkillSuggestionRecord | undefined> {
      suggestionId = normalizeSuggestionId(suggestionId)
      return readItemRecordRaw(suggestionId)
    },

    async putProposal(record: SkillSuggestionRecord): Promise<void> {
      assertValidSuggestionId(record.suggestionId)
      if (!isValidRecord(record)) {
        throw new SkillSuggestionStoreError('invalid-record', '候选提案结构非法,拒绝写入暂存')
      }
      await withStoreWriteLock(profileDir, async () => {
        const { records, stateCorrupt } = await scanPending(now())
        if (stateCorrupt !== undefined) {
          throw new SkillSuggestionStoreError(
            'state-corrupt',
            `候选过滤状态已损坏,拒绝写入新候选(fail-closed):${stateCorrupt}`,
          )
        }
        const alreadyPresent = records.some((item) => item.suggestionId === record.suggestionId)
        if (!alreadyPresent && records.length >= MAX_PENDING_ITEMS) {
          throw new SkillSuggestionStoreError(
            'queue-full',
            `待确认技能建议队列已满(${MAX_PENDING_ITEMS} 条),拒绝写入新候选`,
          )
        }
        await writeItemFile(record)
      })
    },

    async deleteSuggestion(suggestionId: string): Promise<void> {
      suggestionId = normalizeSuggestionId(suggestionId)
      await withStoreWriteLock(profileDir, async () => {
        await unlinkItemRaw(suggestionId)
      })
    },

    async dismissSuggestion(suggestionId: string): Promise<boolean> {
      suggestionId = normalizeSuggestionId(suggestionId)
      return withStoreWriteLock(profileDir, async () => {
        const record = await readItemRecordRaw(suggestionId)
        if (record === undefined) return false
        // 先落 14 天冷却再删暂存:若中途失败,重试仍读到暂存记录并可幂等重放。
        const state = await readStateForWrite()
        state.cooldowns[record.patternFingerprint] = now() + DISMISS_COOLDOWN_MS
        await writeStateFile(state)
        await unlinkItemRaw(suggestionId)
        return true
      })
    },

    async suppressSuggestion(suggestionId: string): Promise<{ removed: boolean; suppressedCount: number }> {
      suggestionId = normalizeSuggestionId(suggestionId)
      return withStoreWriteLock(profileDir, async () => {
        const record = await readItemRecordRaw(suggestionId)
        if (record === undefined) {
          const current = await readStateForRead()
          return {
            removed: false,
            suppressedCount: current.state?.suppressedFingerprints.length ?? 0,
          }
        }
        const state = await readStateForWrite()
        const nextSuppressed = new Set(state.suppressedFingerprints)
        nextSuppressed.add(record.patternFingerprint)
        state.suppressedFingerprints = [...nextSuppressed]
        await writeStateFile(state)
        await unlinkItemRaw(suggestionId)
        return { removed: true, suppressedCount: state.suppressedFingerprints.length }
      })
    },

    async recordModelSkip(clusterId: string, nowMs?: number, shouldCommit?: () => boolean): Promise<void> {
      if (typeof clusterId !== 'string' || clusterId.length === 0) {
        throw new SkillSuggestionStoreError('invalid-fingerprint', 'recordModelSkip 的 clusterId 必须是非空字符串')
      }
      await withStoreWriteLock(profileDir, async () => {
        // runner 不变量 4:锁等待窗口内被抢占/关闭/退场不得落 7 天持久冷却;
        // 门必须在写锁内、写盘前同步复核(await 后复核为时已晚)。
        if (shouldCommit !== undefined && !shouldCommit()) return
        const state = await readStateForWrite()
        const stamp = nowMs ?? now()
        state.cooldowns[clusterId] = stamp + MODEL_SKIP_COOLDOWN_MS
        await writeStateFile(state)
      })
    },

    async clearPending(): Promise<number> {
      return withStoreWriteLock(profileDir, async () => {
        const names = await listItemFileNames()
        let cleared = 0
        for (const name of names) {
          const path = join(itemsDir, name)
          const stats = await lstatNoSymlink(path)
          if (stats === undefined || !stats.isFile()) continue
          try {
            await unlink(path)
            cleared += 1
          } catch (error) {
            if (errorCode(error) !== 'ENOENT') throw error
          }
        }
        // 绝不触碰 state.json(冷却/抑制/配额原样保留),绝不触碰正式 skills/ 与本地技能状态。
        return cleared
      })
    },

    async resetFilters(): Promise<boolean> {
      return withStoreWriteLock(profileDir, async () => {
        await lstatNoSymlink(statePath)
        const before = await readStateForRead()
        const recoveredFromCorrupt = before.stateCorrupt !== undefined
        const clean: SkillDiscoveryStateFile = {
          schemaVersion: 1,
          cooldowns: {},
          suppressedFingerprints: [],
          // 仅清空冷却与抑制过滤器;日配额计数原样保留,避免被 resetFilters 绕过。
          dailyQuotaDate: before.state?.dailyQuotaDate ?? '',
          dailyRunsUsed: before.state?.dailyRunsUsed ?? 0,
        }
        await writeStateFile(clean)
        return recoveredFromCorrupt
      })
    },

    hasDailyQuota(nowMs?: number): boolean {
      const result = readStateForReadSync()
      // state.json 损坏时 fail-closed 视为无配额(纯只读,不写盘)。
      if (result.stateCorrupt !== undefined || result.state === undefined) return false
      const key = localDateKey(nowMs ?? now())
      if (result.state.dailyQuotaDate !== key) return true
      return result.state.dailyRunsUsed < DAILY_RUN_LIMIT
    },

    async consumeDailyQuota(nowMs?: number, shouldCommit?: () => boolean): Promise<boolean> {
      return withStoreWriteLock(profileDir, async () => {
        if (shouldCommit !== undefined && !shouldCommit()) return false
        const state = await readStateForWrite()
        const stamp = nowMs ?? now()
        const key = localDateKey(stamp)
        const used = state.dailyQuotaDate === key ? state.dailyRunsUsed : 0
        if (used >= DAILY_RUN_LIMIT) {
          throw new SkillSuggestionStoreError(
            'daily-quota-exceeded',
            `自动技能发现当日配额已用尽(${DAILY_RUN_LIMIT} 次/日)`,
          )
        }
        await writeStateFile({ ...state, dailyQuotaDate: key, dailyRunsUsed: used + 1 })
        return true
      })
    },

    async refundDailyQuota(nowMs?: number): Promise<boolean> {
      return withStoreWriteLock(profileDir, async () => {
        const state = await readStateForWrite()
        const key = localDateKey(nowMs ?? now())
        if (state.dailyQuotaDate !== key || state.dailyRunsUsed <= 0) return false
        await writeStateFile({ ...state, dailyQuotaDate: key, dailyRunsUsed: state.dailyRunsUsed - 1 })
        return true
      })
    },

    async purgeExpiredItems(): Promise<number> {
      return withStoreWriteLock(profileDir, async () => {
        const nowMs = now()
        const names = await listItemFileNames()
        let purged = 0
        for (const name of names) {
          const path = join(itemsDir, name)
          const stats = await lstatNoSymlink(path)
          if (stats === undefined || !stats.isFile()) continue
          let raw: string
          try {
            raw = await readFile(path, 'utf8')
          } catch (error) {
            if (errorCode(error) === 'ENOENT') continue
            throw error
          }
          let parsed: unknown
          try {
            parsed = JSON.parse(raw)
          } catch {
            continue
          }
          if (!isRecord(parsed) || typeof parsed.expiresAt !== 'string') continue
          const expiresAtMs = Date.parse(parsed.expiresAt)
          if (!Number.isFinite(expiresAtMs) || nowMs < expiresAtMs) continue
          try {
            await unlink(path)
            purged += 1
          } catch (error) {
            if (errorCode(error) !== 'ENOENT') throw error
          }
        }
        return purged
      })
    },

    async reconcileSessionRemoval(sessionId: string): Promise<number> {
      if (typeof sessionId !== 'string' || sessionId.length === 0) return 0
      return withStoreWriteLock(profileDir, async () => {
        const names = await listItemFileNames()
        let removed = 0
        for (const name of names) {
          const path = join(itemsDir, name)
          const stats = await lstatNoSymlink(path)
          if (stats === undefined || !stats.isFile()) continue
          let raw: string
          try {
            raw = await readFile(path, 'utf8')
          } catch (error) {
            if (errorCode(error) === 'ENOENT') continue
            throw error
          }
          let parsed: unknown
          try {
            parsed = JSON.parse(raw)
          } catch {
            continue
          }
          if (!isValidRecord(parsed)) continue
          if (
            parsed.sourceSessionId !== sessionId
            && !parsed.contributingSessionIds.includes(sessionId)
          ) continue
          try {
            await unlink(path)
            removed += 1
          } catch (error) {
            if (errorCode(error) !== 'ENOENT') throw error
          }
        }
        return removed
      })
    },

    async readEligibilitySnapshot(): Promise<SkillSuggestionEligibilitySnapshot> {
      const { records, state, stateCorrupt } = await scanPending(now(), true)
      return {
        pendingCount: records.length,
        pendingFingerprints: new Set(records.map((record) => record.patternFingerprint)),
        cooldowns: { ...(state?.cooldowns ?? {}) },
        suppressed: new Set(state?.suppressedFingerprints ?? []),
        ...(stateCorrupt !== undefined ? { stateCorrupt } : {}),
      }
    },
  }
}
