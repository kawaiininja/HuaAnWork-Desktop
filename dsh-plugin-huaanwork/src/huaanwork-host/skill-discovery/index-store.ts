/**
 * 自动技能发现有界轨迹索引、确定性特征抽取器与双通道聚类引擎（spec §6.3–§6.4）。
 *
 * - 纯内存索引（≤ 2,000 条 / 30 天留存），无 SQLite / Worker / `knowledge/tokenizer.ts` 依赖。
 * - 持久化 `<profileDir>/skill-discovery/observations.json`：目录 `0o700`、文件 `0o600`、
 *   拒绝符号链接，经 `@deepseek-ai/dsh-atomic-write` 原子替换，2 s 防抖 + 显式 `flush()` 立即落盘。
 * - `main-session` 与 `os-activity` 分模态独立聚类，绝不跨模态混聚；聚类与相似度零 LLM 调用。
 */

import { createHash, randomUUID } from 'node:crypto'
import { chmod, lstat, mkdir, readFile, rename } from 'node:fs/promises'
import { homedir } from 'node:os'
import { extname, join } from 'node:path'
import { writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import { classifyShell } from '@huaanwork/policy/shell'
import { maskSecrets } from '../../mask-secrets.ts'
import type { ObservedTaskUnit, SkillSuggestionTriggerKind } from './types.ts'

export const MAX_OBSERVATIONS = 2_000
export const RETENTION_MS = 30 * 86_400_000
export const CROSS_SESSION_WINDOW_MS = 14 * 86_400_000
export const MAX_INTENT_TOKENS = 64
export const MAX_TOOL_BACKBONE = 32
export const MAX_SUMMARY_CODE_POINTS = 512
export const MAX_EXTENSIONS = 16
export const MAX_EXPLICIT_REFS = 16
export const TRANSIENT_BACKOFF_MS = 5 * 60_000
export const FLUSH_DEBOUNCE_MS = 2_000

const DIR_MODE = 0o700
const FILE_MODE = 0o600

const TOKEN_SPLIT_RE = /\p{Script=Han}+|[A-Za-z0-9_]+/gu
// I8:规格冻结式要求列表标记后强制空白(#{1,6} 标题与 |表格| 为实现扩展);
// 丢失 \s+ 会把 **加粗**/-foo/+1/1.5 误判为结构化约束。
const STRUCTURED_LINE_RE = /^\s*(?:(?:[-*+]|\d+[.)]|#{1,6})\s+|\|.*\|)/mu
const CONSTRAINT_KEYWORD_RE = /JSON|CSV|Markdown|表格|模板|格式|步骤|清单|严格按照|必须包含|不要包含|输出要求/u
// R11-M1:保留 \b 防止 >10 字符后缀（如 report.verylongext）被截断为假扩展名 .verylongex。
const EXT_RE = /\.[a-z0-9]{1,10}\b/giu
const AT_REF_RE = /@([a-z0-9][a-z0-9_-]*)/giu
const EXPERT_TEAM_REF_RE = /\bexpert-team:([a-z0-9][a-z0-9_-]*)/giu

export type ToolBackboneInput = {
  name: string
  path?: string
  command?: string
  isChild?: boolean
}

export function extractIntentTokens(text: string): string[] {
  const normalized = text.normalize('NFKC')
  const seen = new Set<string>()
  const deduped: Array<{ token: string; kind: 'ascii' | 'han' }> = []
  let asciiCount = 0
  for (const match of normalized.matchAll(TOKEN_SPLIT_RE)) {
    const raw = match[0]
    if (/^\p{Script=Han}/u.test(raw)) {
      const chars = [...raw]
      if (chars.length === 1) {
        const tok = chars[0]!
        if (!seen.has(tok)) {
          seen.add(tok)
          deduped.push({ token: tok, kind: 'han' })
        }
      } else {
        for (let i = 0; i < chars.length - 1; i += 1) {
          const bigram = `${chars[i]!}${chars[i + 1]!}`
          if (!seen.has(bigram)) {
            seen.add(bigram)
            deduped.push({ token: bigram, kind: 'han' })
          }
        }
      }
      continue
    }
    if (/^_+$/u.test(raw)) continue
    const lower = raw.toLowerCase()
    if (!seen.has(lower)) {
      seen.add(lower)
      deduped.push({ token: lower, kind: 'ascii' })
      asciiCount += 1
    }
  }
  const reservedAscii = Math.min(asciiCount, MAX_INTENT_TOKENS)
  const hanBudget = MAX_INTENT_TOKENS - reservedAscii
  let asciiUsed = 0
  let hanUsed = 0
  const selected: string[] = []
  for (const item of deduped) {
    if (selected.length >= MAX_INTENT_TOKENS) break
    if (item.kind === 'ascii' && asciiUsed < reservedAscii) {
      selected.push(item.token)
      asciiUsed += 1
    } else if (item.kind === 'han' && hanUsed < hanBudget) {
      selected.push(item.token)
      hanUsed += 1
    }
  }
  return selected
}

export function buildIntentSummary(rawText: string, homeDir: string = homedir()): string {
  let masked = maskSecrets(rawText)
  if (homeDir.length > 0) {
    const escaped = homeDir.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    masked = masked.replace(new RegExp(escaped, 'g'), '~')
  }
  const collapsed = masked.replace(/\s+/g, ' ').trim()
  const codePoints = [...collapsed]
  return codePoints.length > MAX_SUMMARY_CODE_POINTS
    ? codePoints.slice(0, MAX_SUMMARY_CODE_POINTS).join('')
    : collapsed
}

export function mapToolEventToBackboneToken(event: ToolBackboneInput): string {
  const n = event.name
  const ext = event.path ? extname(event.path).toLowerCase() || 'any' : 'any'
  let mapped: string
  if (n.startsWith('app:') || n.startsWith('os:')) {
    mapped = n
  } else if (n === 'read' || n === 'read_file') {
    mapped = `read:${ext}`
  } else if (n === 'write' || n === 'edit') {
    mapped = `edit:${ext}`
  } else if (n === 'bash' || n === 'pwsh') {
    mapped = `shell:${classifyShell(event.command ?? '')}`
  } else if (n === 'grep' || n === 'glob') {
    mapped = 'search'
  } else if (n === 'web_fetch') {
    mapped = 'web'
  } else if (n.startsWith('mcp__')) {
    const server = n.slice(5).split('__')[0] || 'unknown'
    mapped = `mcp:${server}`
  } else {
    mapped = n
  }
  return event.isChild === true && !mapped.startsWith('os:') && !mapped.startsWith('app:')
    ? `child:${mapped}`
    : mapped
}

export function buildToolBackbone(events: readonly ToolBackboneInput[]): string[] {
  const out: string[] = []
  for (const event of events) {
    const token = mapToolEventToBackboneToken(event)
    if (out[out.length - 1] === token) continue
    out.push(token)
    if (out.length >= MAX_TOOL_BACKBONE) break
  }
  return out
}

export function extractFileExtensions(texts: readonly string[]): string[] {
  const seen = new Set<string>()
  for (const text of texts) {
    for (const match of text.matchAll(EXT_RE)) {
      seen.add(match[0].toLowerCase())
    }
  }
  return [...seen].sort().slice(0, MAX_EXTENSIONS)
}

export function extractExplicitRefs(
  sourceKind: ObservedTaskUnit['sourceKind'],
  texts: readonly string[],
): string[] {
  const seen = new Set<string>()
  for (const text of texts) {
    if (sourceKind === 'os-activity') {
      if (text.startsWith('app:')) seen.add(text)
      continue
    }
    for (const match of text.matchAll(AT_REF_RE)) {
      if (match[1]) seen.add(`@${match[1].toLowerCase()}`)
    }
    for (const match of text.matchAll(EXPERT_TEAM_REF_RE)) {
      if (match[1]) seen.add(`expert-team:${match[1].toLowerCase()}`)
    }
    if (text.startsWith('mcp:')) seen.add(text)
  }
  return [...seen].sort().slice(0, MAX_EXPLICIT_REFS)
}

export function detectStructuredConstraints(text: string): boolean {
  const lines = text.split(/\r?\n/)
  const structuredCount = lines.filter((line) => STRUCTURED_LINE_RE.test(line)).length
  if (structuredCount >= 2) return true
  return [...text].length >= 40 && CONSTRAINT_KEYWORD_RE.test(text)
}

export function jaccard(a: readonly string[], b: readonly string[]): number {
  const setA = new Set(a)
  const setB = new Set(b)
  if (setA.size === 0 && setB.size === 0) return 0
  let inter = 0
  for (const item of setA) {
    if (setB.has(item)) inter += 1
  }
  const union = setA.size + setB.size - inter
  return union === 0 ? 0 : inter / union
}

export type ClusterComparable = Pick<
  ObservedTaskUnit,
  'sourceKind' | 'toolBackbone' | 'intentTokens' | 'hasStructuredConstraints'
>

export function computeClusterSimilarity(
  a: ClusterComparable,
  b: ClusterComparable,
): { score: number; threshold: number } {
  if (a.sourceKind !== b.sourceKind) return { score: 0, threshold: 1 }
  const bothNoTools = a.toolBackbone.length === 0 && b.toolBackbone.length === 0
  if (a.sourceKind === 'main-session' && bothNoTools && a.hasStructuredConstraints && b.hasStructuredConstraints) {
    return { score: jaccard(a.intentTokens, b.intentTokens), threshold: 0.60 }
  }
  const score = 0.45 * jaccard(a.toolBackbone, b.toolBackbone) + 0.55 * jaccard(a.intentTokens, b.intentTokens)
  return { score, threshold: 0.52 }
}

export function computeClusterId(
  sourceKind: ObservedTaskUnit['sourceKind'],
  toolBackbone: readonly string[],
  intentTokens: readonly string[],
  existingClusterIds?: ReadonlySet<string>,
): string {
  const seed = `${sourceKind}|${toolBackbone.join(',')}|${intentTokens.slice(0, 12).join(',')}`
  const base = `${sourceKind}:${createHash('sha256').update(seed).digest('hex').slice(0, 16)}`
  if (!existingClusterIds || !existingClusterIds.has(base)) return base
  let seq = 2
  while (existingClusterIds.has(`${base}-${seq}`)) seq += 1
  return `${base}-${seq}`
}

function localDayKey(ms: number): string {
  const d = new Date(ms)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function meetsOsQualityGate(unit: ObservedTaskUnit): boolean {
  if (unit.toolBackbone.length < 3) return false
  const semanticKinds = new Set(unit.toolBackbone.filter((t) => t.startsWith('os:')))
  const distinctApps = new Set(unit.osAppIds ?? [])
  return distinctApps.size >= 2 || semanticKinds.size >= 2
}

function countSpacedEpisodes(units: readonly ObservedTaskUnit[], minGapMs: number): number {
  const sorted = [...units].sort((a, b) => a.completedAt - b.completedAt)
  let count = 0
  let lastMs = -Infinity
  let lastDay = ''
  for (const unit of sorted) {
    const day = localDayKey(unit.completedAt)
    if (count === 0 || day !== lastDay || unit.completedAt - lastMs >= minGapMs) {
      count += 1
      lastMs = unit.completedAt
      lastDay = day
    }
  }
  return count
}

// M3:single-session(3 分钟间隔触发)的证据口径必须保留 isClusterEligible 的
// 「按自然日分组 + 单日≥5」约束:只计入达标自然日的间隔集数,裸跨 14 天计数会高报。
function countQualifyingDayEpisodes(
  units: readonly ObservedTaskUnit[],
  minGapMs: number,
  minPerDay: number,
): number {
  const byDay = new Map<string, ObservedTaskUnit[]>()
  for (const u of units) {
    const day = localDayKey(u.completedAt)
    const list = byDay.get(day) ?? []
    list.push(u)
    byDay.set(day, list)
  }
  let total = 0
  for (const dayUnits of byDay.values()) {
    const count = countSpacedEpisodes(dayUnits, minGapMs)
    if (count >= minPerDay) total += count
  }
  return total
}

export function isClusterEligible(
  clusterUnits: readonly ObservedTaskUnit[],
  nowMs: number,
): SkillSuggestionTriggerKind | undefined {
  const first = clusterUnits[0]
  if (!first) return undefined
  const recent = clusterUnits.filter((u) => nowMs - u.completedAt <= CROSS_SESSION_WINDOW_MS)
  if (first.sourceKind === 'main-session') {
    const qualityUnits = recent.filter((u) => u.toolBackbone.length >= 2 || u.hasStructuredConstraints)
    const distinctSessions = new Set(qualityUnits.map((u) => u.sessionId))
    if (distinctSessions.size >= 3) return 'cross-session'
    const bySession = new Map<string, number>()
    for (const u of qualityUnits) {
      const next = (bySession.get(u.sessionId) ?? 0) + 1
      if (next >= 5) return 'single-session'
      bySession.set(u.sessionId, next)
    }
    return undefined
  }
  const qualityOs = recent.filter(meetsOsQualityGate)
  if (countSpacedEpisodes(qualityOs, 10 * 60_000) >= 3) return 'cross-session'
  const byDay = new Map<string, ObservedTaskUnit[]>()
  for (const u of qualityOs) {
    const day = localDayKey(u.completedAt)
    const list = byDay.get(day) ?? []
    list.push(u)
    byDay.set(day, list)
  }
  for (const dayUnits of byDay.values()) {
    if (countSpacedEpisodes(dayUnits, 3 * 60_000) >= 5) return 'single-session'
  }
  return undefined
}

export type EligibleCluster = {
  clusterId: string
  sourceKind: ObservedTaskUnit['sourceKind']
  triggerKind: SkillSuggestionTriggerKind
  hitCount: number
  sessionCount: number
  windowDays: number
  hasChildSessions: boolean
  osAppIds: string[]
  endpointTier: 'local-lan' | 'remote' | undefined
  latestSourceSessionId?: string
  contributingSessionIds: string[]
  sampleTitles: string[]
}

export type EligibleClusterQuery = {
  existingSkills: ReadonlyArray<{ name: string; description: string }>
  cooldowns: Record<string, number>
  suppressed: ReadonlySet<string>
  pendingFingerprints: ReadonlySet<string>
  pendingCount: number
  nowMs: number
}

export type DiscoveryIndexStore = {
  load(): Promise<void>
  record(draftUnit: Omit<ObservedTaskUnit, 'id' | 'clusterId'>): ObservedTaskUnit
  findEligibleClusters(query: EligibleClusterQuery): EligibleCluster[]
  noteTransientFailure(clusterId: string): void
  clearTransientBackoff(clusterId: string): void
  removeSession(sessionId: string): number
  snapshotClusterSamples(
    clusterId: string,
    maxSamples?: number,
    maxBytes?: number,
  ): ObservedTaskUnit[]
  /** 立即取消防抖定时器并持久化当前脏数据；Promise resolve 时已写盘完成。 */
  flush(): Promise<void>
  /**
   * 同步取消防抖定时器并终止后续自动写盘调度；**返回时不保证脏数据已持久化，也不发起后台写盘**。
   * 所有调用方（含 Host 退出路径与测试清理）必须先 `await store.flush()` 再调用 `store.dispose()`。
   */
  dispose(): void
}

async function assertNotSymlink(path: string): Promise<void> {
  try {
    const info = await lstat(path)
    if (info.isSymbolicLink()) throw new Error(`refusing symlink: ${path}`)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return
    throw err
  }
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string')
}

function isObservedTaskUnit(value: unknown): value is ObservedTaskUnit {
  if (value === null || typeof value !== 'object') return false
  const u = value as Record<string, unknown>
  return (
    typeof u.id === 'string' &&
    (u.sourceKind === 'main-session' || u.sourceKind === 'os-activity') &&
    typeof u.sessionId === 'string' &&
    typeof u.turnAnchorId === 'string' &&
    typeof u.completedAt === 'number' &&
    Number.isFinite(u.completedAt) &&
    typeof u.intentSummary === 'string' &&
    isStringArray(u.intentTokens) &&
    isStringArray(u.toolBackbone) &&
    isStringArray(u.fileExtensions) &&
    isStringArray(u.explicitRefs) &&
    typeof u.hasStructuredConstraints === 'boolean' &&
    typeof u.clusterId === 'string' &&
    (u.endpointTier === undefined || u.endpointTier === 'local-lan' || u.endpointTier === 'remote') &&
    (u.contributingChildSessionIds === undefined || isStringArray(u.contributingChildSessionIds)) &&
    (u.osAppIds === undefined || isStringArray(u.osAppIds))
  )
}

export function createDiscoveryIndexStore(options: {
  profileDir: string
  now?: () => number
}): DiscoveryIndexStore {
  const now = options.now ?? (() => Date.now())
  const storeDir = join(options.profileDir, 'skill-discovery')
  const storePath = join(storeDir, 'observations.json')
  let units: ObservedTaskUnit[] = []
  let dirty = false
  let disposed = false
  let flushTimer: ReturnType<typeof setTimeout> | undefined
  let flushing: Promise<void> | undefined
  const transientBackoffUntil = new Map<string, number>()
  // I13-4:cleaner 注册先于 load()(index.ts 接线),启动窗口内 removeSession 可能返回 0;
  // 记录删除墓碑供 load 读盘时过滤,防止盲赋复活已删会话轨迹。load 结算后即清空。
  const pendingRemovalTombstones = new Set<string>()
  let loaded = false

  const prune = (nowMs: number): number => {
    const cutoff = nowMs - RETENTION_MS
    const before = units.length
    units = units
      .filter((u) => u.completedAt >= cutoff)
      .sort((a, b) => a.completedAt - b.completedAt)
    if (units.length > MAX_OBSERVATIONS) {
      units = units.slice(units.length - MAX_OBSERVATIONS)
    }
    return before - units.length
  }

  const writeNow = async (): Promise<void> => {
    if (!dirty) return
    dirty = false
    try {
      await assertNotSymlink(storeDir)
      await mkdir(storeDir, { recursive: true, mode: DIR_MODE })
      if (process.platform !== 'win32') await chmod(storeDir, DIR_MODE)
      await assertNotSymlink(storePath)
      const payload = JSON.stringify({ schemaVersion: 1, units })
      await writeFileAtomic(storePath, payload, { mode: FILE_MODE, dirMode: DIR_MODE })
      if (process.platform !== 'win32') await chmod(storePath, FILE_MODE)
    } catch (err) {
      // 写盘失败保留脏标记供后续重试，不静默吞掉未落盘数据
      dirty = true
      throw err
    }
  }

  const scheduleFlush = (): void => {
    if (disposed) return
    dirty = true
    if (flushTimer) return
    flushTimer = setTimeout(() => {
      flushTimer = undefined
      // 后台防抖写盘失败不抛出未处理拒绝（保持 dirty 供下次写入/flush 重试）
      void flush().catch(() => {})
    }, FLUSH_DEBOUNCE_MS)
    flushTimer.unref?.()
  }

  const flush = async (): Promise<void> => {
    if (flushTimer) {
      clearTimeout(flushTimer)
      flushTimer = undefined
    }
    if (flushing) {
      try {
        await flushing
      } catch {
        // 前一次并发写盘失败已在 writeNow 内恢复 dirty；若仍有脏数据由本次调用重试
      }
      if (!dirty) return
    }
    const current = writeNow()
    flushing = current
    try {
      await current
    } finally {
      if (flushing === current) flushing = undefined
    }
  }

  const groupByCluster = (): Map<string, ObservedTaskUnit[]> => {
    const map = new Map<string, ObservedTaskUnit[]>()
    for (const u of units) {
      const list = map.get(u.clusterId) ?? []
      list.push(u)
      map.set(u.clusterId, list)
    }
    return map
  }

  return {
    async load() {
      await assertNotSymlink(storeDir)
      await assertNotSymlink(storePath)
      const mergePreLoad = (diskUnits: ObservedTaskUnit[]): { merged: ObservedTaskUnit[]; hasPreLoad: boolean } => {
        if (loaded || units.length === 0) return { merged: diskUnits, hasPreLoad: false }
        const seen = new Set(diskUnits.map((u) => u.id))
        const extra = units.filter((u) => !seen.has(u.id))
        return { merged: [...diskUnits, ...extra], hasPreLoad: extra.length > 0 }
      }
      let raw: string
      try {
        raw = await readFile(storePath, 'utf8')
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
          // R5:仅在首次 load 期间保留先于 ENOENT 到达的内存 record() 单元并调度落盘。
          const { merged, hasPreLoad } = mergePreLoad([])
          units = merged
          loaded = true
          pendingRemovalTombstones.clear()
          if (hasPreLoad) {
            prune(now())
            scheduleFlush()
          }
          return
        }
        throw err
      }
      try {
        const parsed = JSON.parse(raw) as { schemaVersion?: number; units?: unknown } | null
        if (
          parsed === null ||
          typeof parsed !== 'object' ||
          parsed.schemaVersion !== 1 ||
          !Array.isArray(parsed.units) ||
          !parsed.units.every(isObservedTaskUnit)
        ) {
          throw new Error('invalid observations schema')
        }
        // I13-4:尊重启动窗口内的删除墓碑,绝不盲赋复活已删会话轨迹。
        const tombstoned = (u: ObservedTaskUnit): boolean =>
          pendingRemovalTombstones.has(u.sessionId) ||
          (u.contributingChildSessionIds?.some((id) => pendingRemovalTombstones.has(id)) ?? false)
        const filteredDisk = parsed.units.filter((u) => !tombstoned(u))
        const resurrected = filteredDisk.length !== parsed.units.length
        const { merged, hasPreLoad } = mergePreLoad(filteredDisk)
        units = merged
        loaded = true
        pendingRemovalTombstones.clear()
        if (prune(now()) > 0 || resurrected || hasPreLoad) scheduleFlush()
      } catch {
        const backupPath = join(storeDir, `observations.corrupt.${now()}.json`)
        await rename(storePath, backupPath)
        const { merged } = mergePreLoad([])
        units = merged
        loaded = true
        pendingRemovalTombstones.clear()
        prune(now())
        dirty = true
        await flush()
      }
    },

    record(draftUnit) {
      const byCluster = groupByCluster()
      let bestClusterId: string | undefined
      let bestScore = -1
      for (const [clusterId, members] of byCluster) {
        const rep = members[members.length - 1]
        if (!rep) continue
        const { score, threshold } = computeClusterSimilarity(draftUnit, rep)
        if (score >= threshold && score > bestScore) {
          bestScore = score
          bestClusterId = clusterId
        }
      }
      const existingIds = new Set(byCluster.keys())
      const clusterId =
        bestClusterId ??
        computeClusterId(draftUnit.sourceKind, draftUnit.toolBackbone, draftUnit.intentTokens, existingIds)
      const fullUnit: ObservedTaskUnit = {
        ...draftUnit,
        id: randomUUID(),
        clusterId,
      }
      units.push(fullUnit)
      prune(now())
      scheduleFlush()
      return fullUnit
    },

    findEligibleClusters(query) {
      if (query.pendingCount >= 10) return []
      const existingTokens = query.existingSkills.map((s) =>
        extractIntentTokens(`${s.name} ${s.description}`),
      )
      const results: EligibleCluster[] = []
      for (const [clusterId, members] of groupByCluster()) {
        const first = members[0]
        if (!first) continue
        const backoffUntil = transientBackoffUntil.get(clusterId) ?? 0
        if (backoffUntil > query.nowMs) continue
        if (query.suppressed.has(clusterId)) continue
        if (query.pendingFingerprints.has(clusterId)) continue
        if ((query.cooldowns[clusterId] ?? 0) > query.nowMs) continue
        const rep = members[members.length - 1] ?? first
        if (existingTokens.some((tokens) => jaccard(rep.intentTokens, tokens) >= 0.65)) continue
        const triggerKind = isClusterEligible(members, query.nowMs)
        if (!triggerKind) continue
        const recent = members
          .filter((u) => query.nowMs - u.completedAt <= CROSS_SESSION_WINDOW_MS)
          .sort((a, b) => b.completedAt - a.completedAt)
        const sessionSet = new Set<string>()
        const contributingSet = new Set<string>()
        const appSet = new Set<string>()
        // 信任域按全部留存成员计算（snapshotClusterSamples 也从全部 members 取样，含 14 天窗口外的
        // 30 天留存记录），确保导出样本里含 local-lan 轨迹时簇必标 local-lan（spec §7.1(1) 信任域不升级）。
        const hasLan = members.some((u) => u.endpointTier === 'local-lan')
        // I13-4:contributingSessionIds 与 snapshotClusterSamples 同口径覆盖全部留存成员(30 天),
        // 删除 15–30 天前被取样的会话也能经 reconcileSessionRemoval 级联清候选。
        for (const u of members) {
          contributingSet.add(u.sessionId)
          for (const cid of u.contributingChildSessionIds ?? []) contributingSet.add(cid)
        }
        let hasChildSessions = false
        for (const u of recent) {
          sessionSet.add(u.sessionId)
          for (const appId of u.osAppIds ?? []) appSet.add(appId)
          if (u.hasChildSessions || (u.contributingChildSessionIds?.length ?? 0) > 0) hasChildSessions = true
        }
        const latestMain = recent.find((u) => u.sourceKind === 'main-session')
        results.push({
          clusterId,
          sourceKind: first.sourceKind,
          triggerKind,
          hitCount: recent.length,
          sessionCount:
            first.sourceKind === 'os-activity'
              ? triggerKind === 'single-session'
                ? countQualifyingDayEpisodes(recent.filter(meetsOsQualityGate), 3 * 60_000, 5)
                : countSpacedEpisodes(recent, 10 * 60_000)
              : sessionSet.size,
          windowDays: 14,
          hasChildSessions,
          osAppIds: [...appSet].sort(),
          endpointTier:
            first.sourceKind === 'main-session'
              ? hasLan
                ? 'local-lan'
                : 'remote'
              : hasLan
                ? 'local-lan'
                : undefined,
          ...(latestMain ? { latestSourceSessionId: latestMain.sessionId } : {}),
          contributingSessionIds: [...contributingSet],
          sampleTitles: recent.slice(0, 3).map((u) => [...u.intentSummary].slice(0, 80).join('')),
        })
      }
      return results
    },

    noteTransientFailure(clusterId) {
      transientBackoffUntil.set(clusterId, now() + TRANSIENT_BACKOFF_MS)
    },

    clearTransientBackoff(clusterId) {
      transientBackoffUntil.delete(clusterId)
    },

    removeSession(sessionId) {
      // I13-4:load 结算前的删除(含返回 0 的调用)记墓碑,load 读盘时过滤;有界防滥用。
      if (!loaded) {
        if (pendingRemovalTombstones.size >= 1024) {
          const oldest = pendingRemovalTombstones.values().next().value
          if (oldest !== undefined) pendingRemovalTombstones.delete(oldest)
        }
        pendingRemovalTombstones.add(sessionId)
      }
      const before = units.length
      units = units.filter(
        (u) =>
          u.sessionId !== sessionId &&
          !(u.contributingChildSessionIds?.includes(sessionId) ?? false),
      )
      const removed = before - units.length
      if (removed > 0) scheduleFlush()
      return removed
    },

    snapshotClusterSamples(clusterId, maxSamples = 5, maxBytes = 24 * 1024) {
      const sorted = units
        .filter((u) => u.clusterId === clusterId)
        .sort((a, b) => b.completedAt - a.completedAt)
        .slice(0, maxSamples)
      const selected: ObservedTaskUnit[] = []
      let usedBytes = 0
      for (const item of sorted) {
        const bytes = Buffer.byteLength(JSON.stringify(item), 'utf8')
        if (selected.length > 0 && usedBytes + bytes > maxBytes) break
        selected.push(item)
        usedBytes += bytes
      }
      return selected
    },

    flush,

    dispose() {
      disposed = true
      if (flushTimer) {
        clearTimeout(flushTimer)
        flushTimer = undefined
      }
      // 不在 dispose 内发起未等待的后台 flush（避免与调用方退出/目录清理产生未等待竞态）。
      // 调用方须先 `await flush()` 再 `dispose()`；dispose 返回不保证脏数据已落盘。
    },
  }
}
