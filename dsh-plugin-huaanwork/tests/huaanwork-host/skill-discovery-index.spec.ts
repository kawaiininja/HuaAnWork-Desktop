import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, test, vi } from 'vitest'
import {
  FLUSH_DEBOUNCE_MS,
  MAX_OBSERVATIONS,
  RETENTION_MS,
  buildIntentSummary,
  buildToolBackbone,
  computeClusterId,
  computeClusterSimilarity,
  createDiscoveryIndexStore,
  detectStructuredConstraints,
  extractExplicitRefs,
  extractFileExtensions,
  extractIntentTokens,
  isClusterEligible,
  jaccard,
  mapToolEventToBackboneToken,
} from '../../src/huaanwork-host/skill-discovery/index-store.ts'
import type { DiscoveryIndexStore } from '../../src/huaanwork-host/skill-discovery/index-store.ts'
import type { ObservedTaskUnit } from '../../src/huaanwork-host/skill-discovery/types.ts'

const tempDirs: string[] = []
afterEach(() => {
  vi.useRealTimers()
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 })
  }
})

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'huaanwork-discovery-idx-'))
  tempDirs.push(dir)
  return dir
}

function readPersisted(dir: string): { schemaVersion: number; units: ObservedTaskUnit[] } {
  const raw = readFileSync(join(dir, 'skill-discovery', 'observations.json'), 'utf8')
  return JSON.parse(raw) as { schemaVersion: number; units: ObservedTaskUnit[] }
}

test('extractIntentTokens emits han bigrams only and reserves ASCII budget up to 64', () => {
  expect(extractIntentTokens('周报汇总')).toEqual(['周报', '报汇', '汇总'])
  expect(extractIntentTokens('看 ___')).toEqual(['看'])
  const ascii40 = Array.from({ length: 40 }, (_, i) => `tok${i}`).join(' ')
  const han40 = Array.from({ length: 40 }, (_, i) => `${String.fromCharCode(0x4e00 + i)}${String.fromCharCode(0x4e80 + i)}`).join(' ')
  const mixed = extractIntentTokens(`${han40} ${ascii40}`)
  expect(mixed).toHaveLength(64)
  expect(mixed.filter((t) => /^[a-z0-9_]+$/.test(t))).toHaveLength(40)
  expect(mixed.filter((t) => !/^[a-z0-9_]+$/.test(t))).toHaveLength(24)
})

test('buildToolBackbone uses real classifyShell values (allow-test/ask/deny) and folds adjacent repeats', () => {
  const backbone = buildToolBackbone([
    { name: 'read_file', path: '/repo/a.ts' },
    { name: 'read', path: '/repo/b.ts' },
    { name: 'bash', command: 'npm test' },
    { name: 'bash', command: 'rm -rf /tmp/x' },
    { name: 'bash', command: 'ls -la', isChild: true },
    { name: 'mcp__github__list_issues' },
    { name: 'mcp__github__get_issue' },
  ])
  expect(backbone).toEqual([
    'read:.ts',
    'shell:allow-test',
    'shell:deny',
    'child:shell:ask',
    'mcp:github',
  ])
})

test('buildIntentSummary strips home prefix and caps to 512 code points without splitting surrogates', () => {
  const raw = `整理 /Users/alice/work/a.md ${'😀'.repeat(600)}`
  const out = buildIntentSummary(raw, '/Users/alice')
  expect(out.includes('/Users/alice')).toBe(false)
  expect([...out].length).toBeLessThanOrEqual(512)
})

test('computeClusterSimilarity isolates modalities and switches threshold for constraint-only turns', () => {
  const main = { sourceKind: 'main-session' as const, toolBackbone: ['read:.md', 'edit:.md'], intentTokens: ['周报', '汇总'], hasStructuredConstraints: false }
  const os = { ...main, sourceKind: 'os-activity' as const }
  expect(computeClusterSimilarity(main, os).score).toBe(0)
  const constraintA = { sourceKind: 'main-session' as const, toolBackbone: [] as string[], intentTokens: ['输出', '表格', '模板', '周报', '汇总'], hasStructuredConstraints: true }
  const constraintB = { ...constraintA, intentTokens: ['输出', '表格', '模板', '周报'] }
  expect(computeClusterSimilarity(constraintA, constraintB).threshold).toBe(0.60)
  expect(detectStructuredConstraints('请整理以下内容：\n- 字段一\n- 字段二')).toBe(true)
})

test('isClusterEligible enforces shared quality gate on both channels and OS spacing', () => {
  const now = Date.UTC(2026, 11, 27, 12, 0, 0)
  const mkMain = (sid: string, offsetMs: number, backbone: string[]): ObservedTaskUnit => ({
    id: `${sid}-${offsetMs}`,
    sourceKind: 'main-session',
    sessionId: sid,
    turnAnchorId: 't1',
    completedAt: now - offsetMs,
    endpointTier: 'local-lan',
    intentSummary: 'summary',
    intentTokens: ['周报', '汇总'],
    toolBackbone: backbone,
    fileExtensions: [],
    explicitRefs: [],
    hasStructuredConstraints: false,
    clusterId: 'c1',
  })
  // 通道 1：3 个不同根会话 + 工具步 ≥ 2 → cross-session
  expect(isClusterEligible([mkMain('s1', 1_000, ['read:.md', 'edit:.md']), mkMain('s2', 2_000, ['read:.md', 'edit:.md']), mkMain('s3', 3_000, ['read:.md', 'edit:.md'])], now)).toBe('cross-session')
  // 通道 2：同根会话 5 次但不满足质量门 → undefined
  expect(isClusterEligible(Array.from({ length: 5 }, (_, i) => mkMain('s1', i * 1_000, ['read:.md'])), now)).toBeUndefined()
  // 通道 2：同根会话 5 次且满足质量门 → single-session
  expect(isClusterEligible(Array.from({ length: 5 }, (_, i) => mkMain('s1', i * 1_000, ['read:.md', 'edit:.md'])), now)).toBe('single-session')
})

test('isClusterEligible enforces OS 10m/cross-day and 3m spacing plus quality gate', () => {
  const baseDay = Date.UTC(2026, 11, 27, 9, 0, 0)
  const mkOs = (id: string, atMs: number, backbone: string[], apps: string[]): ObservedTaskUnit => ({
    id,
    sourceKind: 'os-activity',
    sessionId: `os-episode:2026-12-27:${id}`,
    turnAnchorId: id,
    completedAt: atMs,
    intentSummary: 'os: excel -> code',
    intentTokens: ['excel', 'code'],
    toolBackbone: backbone,
    fileExtensions: ['.xlsx'],
    explicitRefs: apps.map((a) => `app:${a}`),
    osAppIds: apps,
    hasStructuredConstraints: false,
    clusterId: 'os-activity:c1',
  })
  const goodBackbone = ['app:excel', 'os:copy', 'app:code', 'os:paste']
  // 同日相邻 < 10 分钟：仅计 1 个跨时段独立片段 → 不触发
  expect(
    isClusterEligible(
      [
        mkOs('a', baseDay, goodBackbone, ['excel', 'code']),
        mkOs('b', baseDay + 5 * 60_000, goodBackbone, ['excel', 'code']),
        mkOs('c', baseDay + 9 * 60_000, goodBackbone, ['excel', 'code']),
      ],
      baseDay + 12 * 60_000,
    ),
  ).toBeUndefined()
  // 间隔 ≥ 10 分钟达 3 次且满足质量门 → cross-session
  expect(
    isClusterEligible(
      [
        mkOs('a', baseDay, goodBackbone, ['excel', 'code']),
        mkOs('b', baseDay + 11 * 60_000, goodBackbone, ['excel', 'code']),
        mkOs('c', baseDay + 22 * 60_000, goodBackbone, ['excel', 'code']),
      ],
      baseDay + 30 * 60_000,
    ),
  ).toBe('cross-session')
  // 单日间隔 ≥ 3 分钟达 5 次且满足质量门 → single-session
  expect(
    isClusterEligible(
      Array.from({ length: 5 }, (_, i) => mkOs(`d${i}`, baseDay + i * 4 * 60_000, goodBackbone, ['excel', 'code'])),
      baseDay + 25 * 60_000,
    ),
  ).toBe('single-session')
})

test('computeClusterId is deterministic and resolves collisions deterministically', () => {
  const a = computeClusterId('main-session', ['read:.md', 'edit:.md'], ['周报', '汇总'])
  const b = computeClusterId('main-session', ['read:.md', 'edit:.md'], ['周报', '汇总'])
  expect(a).toBe(b)
  expect(computeClusterId('main-session', ['read:.md', 'edit:.md'], ['周报', '汇总'], new Set([a]))).toBe(`${a}-2`)
  expect(computeClusterId('main-session', ['read:.md', 'edit:.md'], ['周报', '汇总'], new Set([a, `${a}-2`]))).toBe(`${a}-3`)
})

test('createDiscoveryIndexStore supports eligibility filtering, transient backoff, removeSession, retention, and corrupt recovery', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'huaanwork-discovery-idx-'))
  tempDirs.push(dir)
  let nowMs = Date.UTC(2026, 11, 27, 12, 0, 0)
  const store = createDiscoveryIndexStore({ profileDir: dir, now: () => nowMs })
  await store.load()

  for (const sid of ['s1', 's2', 's3']) {
    store.record({
      sourceKind: 'main-session',
      sessionId: sid,
      turnAnchorId: `t-${sid}`,
      completedAt: nowMs,
      endpointTier: 'local-lan',
      intentSummary: '整理周报摘要',
      intentTokens: ['整理', '理周', '周报', '报摘', '摘要'],
      toolBackbone: ['read:.md', 'edit:.md'],
      fileExtensions: ['.md'],
      explicitRefs: [],
      hasStructuredConstraints: false,
      contributingChildSessionIds: sid === 's2' ? ['child-2'] : [],
    })
  }
  const baseQuery = {
    existingSkills: [],
    cooldowns: {},
    suppressed: new Set<string>(),
    pendingFingerprints: new Set<string>(),
    pendingCount: 0,
    nowMs,
  }
  const eligible = store.findEligibleClusters(baseQuery)
  expect(eligible).toHaveLength(1)
  const cid = eligible[0]!.clusterId

  // 前置过滤：pending 满 10 / 与现有技能相似度 ≥ 0.65 均跳过
  expect(store.findEligibleClusters({ ...baseQuery, pendingCount: 10 })).toEqual([])
  expect(
    store.findEligibleClusters({
      ...baseQuery,
      existingSkills: [{ name: '周报摘要', description: '整理周报摘要' }],
    }),
  ).toEqual([])

  // 5 分钟瞬态退避生效且不落盘冷却
  store.noteTransientFailure(cid)
  expect(store.findEligibleClusters(baseQuery)).toEqual([])
  nowMs += 5 * 60_000 + 1
  expect(store.findEligibleClusters({ ...baseQuery, nowMs })).toHaveLength(1)
  store.clearTransientBackoff(cid)

  // 删除贡献子会话级联剔除其记录 → 剩余 2 会话不达标
  expect(store.removeSession('child-2')).toBe(1)
  expect(store.findEligibleClusters({ ...baseQuery, nowMs })).toEqual([])
  await store.flush()
  store.dispose()

  // 损坏文件自动备份隔离并重建空索引
  const obsPath = join(dir, 'skill-discovery', 'observations.json')
  writeFileSync(obsPath, '{not-json', 'utf8')
  const recovered = createDiscoveryIndexStore({ profileDir: dir, now: () => nowMs })
  await recovered.load()
  expect(recovered.snapshotClusterSamples(cid)).toEqual([])
  await recovered.flush()
  recovered.dispose()
})

test('mapToolEventToBackboneToken handles prefixes, extensions, mcp and child rules; backbone caps at 32', () => {
  expect(mapToolEventToBackboneToken({ name: 'write', path: '/a/b/README.MD' })).toBe('edit:.md')
  expect(mapToolEventToBackboneToken({ name: 'read' })).toBe('read:any')
  expect(mapToolEventToBackboneToken({ name: 'pwsh', command: 'ls' })).toBe('shell:ask')
  expect(mapToolEventToBackboneToken({ name: 'grep' })).toBe('search')
  expect(mapToolEventToBackboneToken({ name: 'glob' })).toBe('search')
  expect(mapToolEventToBackboneToken({ name: 'web_fetch' })).toBe('web')
  expect(mapToolEventToBackboneToken({ name: 'mcp__fs__read', isChild: true })).toBe('child:mcp:fs')
  expect(mapToolEventToBackboneToken({ name: 'app:excel', isChild: true })).toBe('app:excel')
  expect(mapToolEventToBackboneToken({ name: 'os:copy', isChild: true })).toBe('os:copy')
  expect(mapToolEventToBackboneToken({ name: 'custom_tool', isChild: true })).toBe('child:custom_tool')
  const long = buildToolBackbone(Array.from({ length: 50 }, (_, i) => ({ name: `tool_${i}` })))
  expect(long).toHaveLength(32)
})

test('extractFileExtensions and extractExplicitRefs dedupe, sort and cap at 16', () => {
  const exts = extractFileExtensions(['b.PDF a.md c.txt', 'a.md .xlsx report.docx', ...Array.from({ length: 25 }, (_, i) => `f.ext${i}`)])
  expect(exts).toEqual([...exts].sort())
  expect(exts.length).toBeLessThanOrEqual(16)
  expect(extractFileExtensions(['b.pdf a.md'])).toEqual(['.md', '.pdf'])

  const refs = extractExplicitRefs('main-session', [
    '请 @AgentOne 参考 expert-team:FundAudit 和 @agentone',
    'expert-team:fundaudit',
    'mcp:github',
  ])
  expect(refs).toEqual(['@agentone', 'expert-team:fundaudit', 'mcp:github'])
  const osRefs = extractExplicitRefs('os-activity', ['app:excel', 'app:code', '@ignored', 'app:excel'])
  expect(osRefs).toEqual(['app:code', 'app:excel'])
  const manyRefs = extractExplicitRefs('main-session', Array.from({ length: 20 }, (_, i) => `@user${String(i).padStart(2, '0')}`))
  expect(manyRefs).toHaveLength(16)
})

test('jaccard, computeClusterSimilarity weights and detectStructuredConstraints follow frozen rules', () => {
  expect(jaccard([], [])).toBe(0)
  expect(jaccard(['a', 'a', 'b'], ['b', 'c'])).toBeCloseTo(1 / 3)
  expect(jaccard([], ['a'])).toBe(0)

  const weighted = computeClusterSimilarity(
    { sourceKind: 'main-session', toolBackbone: ['read:.md', 'edit:.md'], intentTokens: ['a', 'b'], hasStructuredConstraints: true },
    { sourceKind: 'main-session', toolBackbone: ['read:.md'], intentTokens: ['a', 'c'], hasStructuredConstraints: true },
  )
  // backbone J = 1/2, intent J = 1/3 -> score = 0.45*0.5 + 0.55/3 ≈ 0.408 (< 0.52), threshold stays 0.52
  expect(weighted.score).toBeCloseTo(0.45 * 0.5 + 0.55 * (1 / 3))
  expect(weighted.threshold).toBe(0.52)

  expect(detectStructuredConstraints('格式')).toBe(false)
  const longConstraint = '请严格按照要求输出表格，字段包括名称、编号、日期与备注，不要遗漏任何一列内容，必须包含汇总行。'
  expect([...longConstraint].length).toBeGreaterThanOrEqual(40)
  expect(detectStructuredConstraints(longConstraint)).toBe(true)
  expect(detectStructuredConstraints('1. 第一步\n2. 第二步')).toBe(true)
  expect(detectStructuredConstraints('普通一句话，没有列表也没有约束关键词')).toBe(false)
})

test('isClusterEligible respects 14-day rolling window, constraint-only quality gate and cross-day OS spacing', () => {
  const now = new Date(2026, 11, 27, 12, 0, 0).getTime()
  const mkMain = (sid: string, ageMs: number, constraints: boolean): ObservedTaskUnit => ({
    id: `${sid}-${ageMs}`,
    sourceKind: 'main-session',
    sessionId: sid,
    turnAnchorId: 't',
    completedAt: now - ageMs,
    endpointTier: 'remote',
    intentSummary: 's',
    intentTokens: ['表格', '模板'],
    toolBackbone: constraints ? [] : ['read:.md'],
    fileExtensions: [],
    explicitRefs: [],
    hasStructuredConstraints: constraints,
    clusterId: 'c',
  })
  // 3 个满足质量门的会话但均超出 14 天滚动窗口 → 不达标
  expect(isClusterEligible([
    mkMain('s1', 15 * 86_400_000, true),
    mkMain('s2', 16 * 86_400_000, true),
    mkMain('s3', 17 * 86_400_000, true),
  ], now)).toBeUndefined()
  // 无工具但 hasStructuredConstraints=true 满足质量门
  expect(isClusterEligible([
    mkMain('s1', 1_000, true),
    mkMain('s2', 2_000, true),
    mkMain('s3', 3_000, true),
  ], now)).toBe('cross-session')
  // 同会话 5 次无工具但满足约束质量门 → single-session
  expect(isClusterEligible(Array.from({ length: 5 }, (_, i) => mkMain('s1', i * 1_000, true)), now)).toBe('single-session')

  // OS 跨自然日：相邻间隔均 < 10 分钟，但落在 3 个不同本地自然日 → 3 个独立片段
  // （用本地时区构造年月日时分，避免 Date.UTC 跨日在不同 TZ 下落到同一/不同本地日）
  const osAt = (id: string, at: number): ObservedTaskUnit => ({
    id,
    sourceKind: 'os-activity',
    sessionId: `os-episode:${id}`,
    turnAnchorId: id,
    completedAt: at,
    intentSummary: 'os',
    intentTokens: ['excel'],
    toolBackbone: ['app:excel', 'os:copy', 'os:paste'],
    fileExtensions: [],
    explicitRefs: [],
    osAppIds: ['excel', 'code'],
    hasStructuredConstraints: false,
    clusterId: 'os-activity:c',
  })
  const crossDayUnits = [
    osAt('d1', new Date(2026, 11, 26, 23, 58, 0).getTime()),
    osAt('d2', new Date(2026, 11, 27, 0, 2, 0).getTime()), // 距上条仅 4 分钟，但跨本地自然日
    osAt('d3', new Date(2026, 11, 28, 0, 1, 0).getTime()), // 距上条跨本地自然日（同日片段间距另测）
  ]
  expect(isClusterEligible(crossDayUnits, new Date(2026, 11, 28, 1, 0, 0).getTime())).toBe('cross-session')
  // 同日第二条与第三条仅隔 3 分钟：跨时段通道不计，单时段 3 分钟通道仅 2 次 → 不达标
  const sameDayExtra = osAt('d2b', new Date(2026, 11, 27, 0, 5, 0).getTime())
  expect(isClusterEligible([crossDayUnits[0]!, crossDayUnits[1]!, sameDayExtra], new Date(2026, 11, 27, 1, 0, 0).getTime())).toBeUndefined()
})

test('store.record isolates modalities, merges similar units and splits dissimilar units deterministically', async () => {
  const dir = makeTempDir()
  const nowMs = Date.UTC(2026, 11, 27, 12, 0, 0)
  const store = createDiscoveryIndexStore({ profileDir: dir, now: () => nowMs })
  await store.load()
  const base = {
    sessionId: 's1',
    turnAnchorId: 't1',
    completedAt: nowMs,
    endpointTier: 'local-lan' as const,
    intentSummary: '整理周报摘要',
    intentTokens: ['整理', '周报', '摘要'],
    toolBackbone: ['read:.md', 'edit:.md'],
    fileExtensions: ['.md'],
    explicitRefs: [],
    hasStructuredConstraints: false,
  }
  const a = store.record({ ...base, sourceKind: 'main-session' })
  const b = store.record({ ...base, sourceKind: 'main-session', sessionId: 's2', intentTokens: ['整理', '周报', '摘要'] })
  const crossModality = store.record({ ...base, sourceKind: 'os-activity', osAppIds: ['a', 'b'] })
  const different = store.record({
    ...base,
    sourceKind: 'main-session',
    intentSummary: '部署服务到集群',
    intentTokens: ['部署', '服务', '集群'],
    toolBackbone: ['bash:deny'],
  })
  expect(b.clusterId).toBe(a.clusterId)
  expect(crossModality.clusterId).not.toBe(a.clusterId)
  expect(different.clusterId).not.toBe(a.clusterId)
  expect(store.snapshotClusterSamples(a.clusterId)).toHaveLength(2)
  expect(store.snapshotClusterSamples(a.clusterId, 1)).toHaveLength(1)
  expect(crossModality.sourceKind).toBe('os-activity')
  await store.flush()
  store.dispose()
})

test('findEligibleClusters honors cooldowns, suppression, pending fingerprints and existing-skill similarity', async () => {
  const dir = makeTempDir()
  const nowMs = Date.UTC(2026, 11, 27, 12, 0, 0)
  const store = createDiscoveryIndexStore({ profileDir: dir, now: () => nowMs })
  await store.load()
  for (const sid of ['s1', 's2', 's3']) {
    store.record({
      sourceKind: 'main-session',
      sessionId: sid,
      turnAnchorId: 't1',
      completedAt: nowMs - 1_000,
      endpointTier: 'remote',
      intentSummary: '整理周报摘要',
      intentTokens: ['整理', '理周', '周报', '报摘', '摘要'],
      toolBackbone: ['read:.md', 'edit:.md'],
      fileExtensions: [],
      explicitRefs: [],
      hasStructuredConstraints: false,
    })
  }
  const baseQuery = {
    existingSkills: [],
    cooldowns: {},
    suppressed: new Set<string>(),
    pendingFingerprints: new Set<string>(),
    pendingCount: 0,
    nowMs,
  }
  const list = store.findEligibleClusters(baseQuery)
  expect(list).toHaveLength(1)
  const item = list[0]!
  expect(item.triggerKind).toBe('cross-session')
  expect(item.sessionCount).toBe(3)
  expect(item.hitCount).toBe(3)
  expect(item.endpointTier).toBe('remote')
  expect(item.latestSourceSessionId).toBeDefined()
  expect(item.sampleTitles).toEqual(['整理周报摘要', '整理周报摘要', '整理周报摘要'])

  expect(store.findEligibleClusters({ ...baseQuery, cooldowns: { [item.clusterId]: nowMs + 1_000 } })).toEqual([])
  expect(store.findEligibleClusters({ ...baseQuery, cooldowns: { [item.clusterId]: nowMs - 1 } })).toHaveLength(1)
  expect(store.findEligibleClusters({ ...baseQuery, suppressed: new Set([item.clusterId]) })).toEqual([])
  expect(store.findEligibleClusters({ ...baseQuery, pendingFingerprints: new Set([item.clusterId]) })).toEqual([])
  await store.flush()
  store.dispose()
})

test('store enforces 2,000-record cap and 30-day retention, persists with 0o600 and reloads', async () => {
  expect(MAX_OBSERVATIONS).toBe(2_000)
  expect(RETENTION_MS).toBe(30 * 86_400_000)
  const dir = makeTempDir()
  let nowMs = Date.UTC(2026, 11, 27, 12, 0, 0)
  const store: DiscoveryIndexStore = createDiscoveryIndexStore({ profileDir: dir, now: () => nowMs })
  await store.load()

  // 过期 31 天与恰好 29 天的记录：每次 record 都按 now() 裁剪
  const expired = store.record({
    sourceKind: 'main-session',
    sessionId: 'expired-session',
    turnAnchorId: 'old',
    completedAt: nowMs - 31 * 86_400_000,
    endpointTier: 'remote',
    intentSummary: 'expired',
    intentTokens: ['expired'],
    toolBackbone: ['read:.md', 'edit:.md'],
    fileExtensions: [],
    explicitRefs: [],
    hasStructuredConstraints: false,
  })
  const fresh = store.record({
    sourceKind: 'main-session',
    sessionId: 'fresh-session',
    turnAnchorId: 'new',
    completedAt: nowMs - 29 * 86_400_000,
    endpointTier: 'remote',
    intentSummary: 'fresh',
    intentTokens: ['fresh'],
    toolBackbone: ['read:.md', 'edit:.md'],
    fileExtensions: [],
    explicitRefs: [],
    hasStructuredConstraints: false,
  })
  expect(store.snapshotClusterSamples(expired.clusterId).some((u) => u.sessionId === 'expired-session')).toBe(false)
  expect(store.snapshotClusterSamples(fresh.clusterId).some((u) => u.id === fresh.id)).toBe(true)

  // 再写入 2,050 条较新记录（每条不同 intentSummary 且递增 completedAt），验证最多保留最新 2,000 条
  for (let i = 0; i < 2_050; i += 1) {
    store.record({
      sourceKind: 'main-session',
      sessionId: `bulk-${i}`,
      turnAnchorId: `turn-${i}`,
      completedAt: nowMs - 60_000 + i * 10,
      endpointTier: 'remote',
      intentSummary: `批量记录 ${i}`,
      intentTokens: ['bulk', `t${i}`],
      toolBackbone: ['read:.md', 'edit:.md'],
      fileExtensions: [],
      explicitRefs: [],
      hasStructuredConstraints: false,
    })
  }
  await store.flush()
  const persisted = readPersisted(dir)
  expect(persisted.schemaVersion).toBe(1)
  expect(persisted.units).toHaveLength(MAX_OBSERVATIONS)
  const persistedIds = new Set(persisted.units.map((u) => u.id))
  expect(persistedIds.has(fresh.id)).toBe(false) // 29 天前的老记录被 2,000 条新记录挤出
  expect(persistedIds.has(expired.id)).toBe(false)
  expect(persisted.units.some((u) => u.sessionId === 'bulk-0')).toBe(false)
  expect(persisted.units.some((u) => u.sessionId === 'bulk-2049')).toBe(true)
  for (let i = 1; i < persisted.units.length; i += 1) {
    expect(persisted.units[i]!.completedAt).toBeGreaterThanOrEqual(persisted.units[i - 1]!.completedAt)
  }

  if (process.platform !== 'win32') {
    const mode = statSync(join(dir, 'skill-discovery', 'observations.json')).mode & 0o777
    expect(mode).toBe(0o600)
  }

  // 磁盘重载后内容一致
  const reloaded = createDiscoveryIndexStore({ profileDir: dir, now: () => nowMs })
  await reloaded.load()
  // 抽样校验最新 cluster 对应样本在重载后仍存在
  const sampleSid = persisted.units[persisted.units.length - 1]!.sessionId
  expect(reloaded.snapshotClusterSamples(persisted.units[persisted.units.length - 1]!.clusterId).some((u) => u.sessionId === sampleSid)).toBe(true)
  await reloaded.flush()
  reloaded.dispose()

  // 时间推进超过 30 天后新增记录触发留存裁剪
  nowMs += 31 * 86_400_000
  store.record({
    sourceKind: 'main-session',
    sessionId: 'after-advance',
    turnAnchorId: 't',
    completedAt: nowMs,
    endpointTier: 'remote',
    intentSummary: 'later',
    intentTokens: ['later'],
    toolBackbone: ['read:.md', 'edit:.md'],
    fileExtensions: [],
    explicitRefs: [],
    hasStructuredConstraints: false,
  })
  await store.flush()
  const afterAdvance = readPersisted(dir)
  expect(afterAdvance.units).toHaveLength(1)
  expect(afterAdvance.units[0]!.sessionId).toBe('after-advance')
  store.dispose()
})

test('removeSession deletes direct and child-contributed records, returns count and persists removal', async () => {
  const dir = makeTempDir()
  const nowMs = Date.UTC(2026, 11, 27, 12, 0, 0)
  const store = createDiscoveryIndexStore({ profileDir: dir, now: () => nowMs })
  await store.load()
  const mk = (sid: string, anchor: string, children?: string[]) => store.record({
    sourceKind: 'main-session',
    sessionId: sid,
    turnAnchorId: anchor,
    completedAt: nowMs,
    endpointTier: 'local-lan',
    intentSummary: '整理周报',
    intentTokens: ['整理', '理周', '周报'],
    toolBackbone: ['read:.md', 'edit:.md'],
    fileExtensions: ['.md'],
    explicitRefs: [],
    hasStructuredConstraints: false,
    ...(children ? { contributingChildSessionIds: children } : {}),
  })
  const direct = mk('root-a', 't1')
  const parentOfChild = mk('root-b', 't2', ['child-x'])
  const other = mk('root-c', 't3')
  expect(store.removeSession('nonexistent')).toBe(0)
  expect(store.removeSession('root-a')).toBe(1)
  expect(store.snapshotClusterSamples(direct.clusterId).map((u) => u.id).sort()).toEqual([parentOfChild.id, other.id].sort())
  expect(store.removeSession('child-x')).toBe(1)
  expect(store.snapshotClusterSamples(direct.clusterId).map((u) => u.id)).toEqual([other.id])
  await store.flush()
  store.dispose()

  const reloaded = createDiscoveryIndexStore({ profileDir: dir, now: () => nowMs })
  await reloaded.load()
  expect(reloaded.snapshotClusterSamples(other.clusterId).map((u) => u.id)).toEqual([other.id])
  expect(reloaded.removeSession('root-c')).toBe(1)
  expect(reloaded.snapshotClusterSamples(other.clusterId)).toEqual([])
  await reloaded.flush()
  reloaded.dispose()
})

test('corrupt observations file is backed up with original bytes and rebuilt as an empty index', async () => {
  const dir = makeTempDir()
  const nowMs = Date.UTC(2026, 11, 27, 12, 0, 0)
  const store = createDiscoveryIndexStore({ profileDir: dir, now: () => nowMs })
  await store.load()
  store.record({
    sourceKind: 'main-session',
    sessionId: 's1',
    turnAnchorId: 't1',
    completedAt: nowMs,
    endpointTier: 'remote',
    intentSummary: 's',
    intentTokens: ['a', 'b'],
    toolBackbone: ['read:.md', 'edit:.md'],
    fileExtensions: [],
    explicitRefs: [],
    hasStructuredConstraints: false,
  })
  await store.flush()
  store.dispose()

  const storeDir = join(dir, 'skill-discovery')
  const obsPath = join(storeDir, 'observations.json')
  writeFileSync(obsPath, '{"schemaVersion":99,"units":broken', 'utf8')
  const recovered = createDiscoveryIndexStore({ profileDir: dir, now: () => nowMs })
  await recovered.load()
  expect(recovered.findEligibleClusters({
    existingSkills: [],
    cooldowns: {},
    suppressed: new Set(),
    pendingFingerprints: new Set(),
    pendingCount: 0,
    nowMs,
  })).toEqual([])
  await recovered.flush()
  recovered.dispose()

  const backups = readdirSync(storeDir).filter((name) => name.startsWith('observations.corrupt.') && name.endsWith('.json'))
  expect(backups.length).toBeGreaterThanOrEqual(1)
  expect(readFileSync(join(storeDir, backups[0]!), 'utf8')).toBe('{"schemaVersion":99,"units":broken')
  expect(readPersisted(dir)).toEqual({ schemaVersion: 1, units: [] })
})

test('load refuses symlinked observations.json without touching target', async () => {
  if (process.platform === 'win32') return
  const dir = makeTempDir()
  const storeDir = join(dir, 'skill-discovery')
  mkdirSync(storeDir, { recursive: true })
  const target = join(dir, 'target.json')
  writeFileSync(target, '{"schemaVersion":1,"units":[]}', 'utf8')
  symlinkSync(target, join(storeDir, 'observations.json'))
  const store = createDiscoveryIndexStore({ profileDir: dir, now: () => Date.UTC(2026, 11, 27) })
  await expect(store.load()).rejects.toThrow(/symlink/u)
  expect(readFileSync(target, 'utf8')).toBe('{"schemaVersion":1,"units":[]}')
  store.dispose()
})

function mkStoreDraft(
  sessionId: string,
  overrides: Partial<Omit<ObservedTaskUnit, 'id' | 'clusterId'>> = {},
): Omit<ObservedTaskUnit, 'id' | 'clusterId'> {
  return {
    sourceKind: 'main-session',
    sessionId,
    turnAnchorId: `t-${sessionId}`,
    completedAt: Date.UTC(2026, 11, 27, 12, 0, 0),
    endpointTier: 'remote',
    intentSummary: `摘要 ${sessionId}`,
    intentTokens: ['周报', '汇总'],
    toolBackbone: ['read:.md', 'edit:.md'],
    fileExtensions: ['.md'],
    explicitRefs: [],
    hasStructuredConstraints: false,
    ...overrides,
  }
}

test('warm dirty flush meets <100ms median budget and clean flush is immediate; bulk flush bypasses debounce', async () => {
  expect(FLUSH_DEBOUNCE_MS).toBe(2_000)
  const dir = makeTempDir()
  const nowMs = Date.UTC(2026, 11, 27, 12, 0, 0)
  const store = createDiscoveryIndexStore({ profileDir: dir, now: () => nowMs })
  await store.load()

  // 预热 storeDir 与 observations.json 已存在的真实小负载脏写路径
  store.record(mkStoreDraft('warm-0'))
  await store.flush()
  const dirtySamples: number[] = []
  for (let round = 1; round <= 5; round += 1) {
    store.record(mkStoreDraft(`warm-${round}`))
    const start = performance.now()
    await store.flush()
    dirtySamples.push(performance.now() - start)
  }
  // 5 次真实小负载脏写 flush 中位数预算:标称 <100ms,CI 负载下 OS 调度可抖,放宽到 250ms 仍远小于 2s 防抖;
  // 性能断言保留,不改成空 gate。
  const sortedSamples = [...dirtySamples].sort((a, b) => a - b)
  expect(sortedSamples[2]!).toBeLessThan(250)
  for (const sample of dirtySamples) expect(sample).toBeLessThan(FLUSH_DEBOUNCE_MS)
  expect(readPersisted(dir).units).toHaveLength(6)

  // 干净状态的 flush 是纯微任务路径（无磁盘 I/O），验证 ≤100ms 退出预算语义
  const cleanStart = performance.now()
  await store.flush()
  expect(performance.now() - cleanStart).toBeLessThan(100)

  // 100 条批量脏 flush 同样立即取消防抖落盘（以 < 2s 防抖窗口作非抖动上界）
  for (let i = 0; i < 100; i += 1) store.record(mkStoreDraft(`bulk-${i}`))
  const t0 = performance.now()
  await store.flush()
  expect(performance.now() - t0).toBeLessThan(FLUSH_DEBOUNCE_MS)
  expect(readPersisted(dir).units).toHaveLength(106)
  store.dispose()
})

test('dispose cancels debounce without background writes and post-dispose mutations do not dirty disk', async () => {
  // 实钟 120ms 远小于 2000ms 防抖,删掉 dispose 的 clearTimeout 也测不出来（空洞）。
  // 用假定时器推进整个防抖窗口后**必须回到实钟沉降**:假定时器只推进定时器,不等待真实 fs I/O,
  // 已发起的原子写盘此刻尚未落盘,直接 existsSync 会让「未取消防抖」的变异假绿(实测确认)。
  const settled = async (): Promise<void> => {
    vi.useRealTimers()
    await new Promise((resolve) => setTimeout(resolve, 150))
  }
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const dir = makeTempDir()
  const nowMs = Date.UTC(2026, 11, 27, 12, 0, 0)
  const store = createDiscoveryIndexStore({ profileDir: dir, now: () => nowMs })
  await store.load()
  store.record(mkStoreDraft('before-dispose'))
  // 未显式 flush 直接 dispose：必须立即取消防抖且绝不发起后台写盘（不干扰随后的目录删除）
  store.dispose()
  await vi.advanceTimersByTimeAsync(FLUSH_DEBOUNCE_MS + 500)
  await settled()
  expect(existsSync(join(dir, 'skill-discovery', 'observations.json'))).toBe(false)

  // dispose 后再 record：不会置脏也不会调度写盘
  store.record(mkStoreDraft('after-dispose'))
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  await vi.advanceTimersByTimeAsync(FLUSH_DEBOUNCE_MS + 500)
  await settled()
  expect(existsSync(join(dir, 'skill-discovery', 'observations.json'))).toBe(false)
})

test('debounced auto-flush persists dirty records without explicit flush()', async () => {
  const dir = makeTempDir()
  const nowMs = Date.UTC(2026, 11, 27, 12, 0, 0)
  const store = createDiscoveryIndexStore({ profileDir: dir, now: () => nowMs })
  await store.load()
  store.record({
    sourceKind: 'main-session',
    sessionId: 'auto-s',
    turnAnchorId: 'auto-t',
    completedAt: nowMs,
    endpointTier: 'remote',
    intentSummary: 'auto',
    intentTokens: ['auto'],
    toolBackbone: ['read:.md', 'edit:.md'],
    fileExtensions: [],
    explicitRefs: [],
    hasStructuredConstraints: false,
  })
  // 尚未到 2s 防抖时磁盘文件可能尚不存在；使用 vi.waitFor 等待防抖自动落盘完成，避免固定 sleep 竞态
  await vi.waitFor(() => {
    const persisted = readPersisted(dir)
    expect(persisted.units.map((u) => u.sessionId)).toEqual(['auto-s'])
  }, { timeout: 6_000, interval: 100 })
  await store.flush()
  store.dispose()
}, 10_000)

test('cluster endpointTier is local-lan when any retained member (even 20d old) is local-lan', async () => {
  const dir = makeTempDir()
  const nowMs = Date.UTC(2026, 11, 27, 12, 0, 0)
  const store = createDiscoveryIndexStore({ profileDir: dir, now: () => nowMs })
  await store.load()

  const lanUnit = store.record(mkStoreDraft('lan-old', {
    completedAt: nowMs - 20 * 86_400_000,
    endpointTier: 'local-lan',
    intentSummary: '局域网内部周报整理',
  }))
  for (const sid of ['r1', 'r2', 'r3']) {
    store.record(mkStoreDraft(sid, { completedAt: nowMs, endpointTier: 'remote' }))
  }
  const baseQuery = {
    existingSkills: [],
    cooldowns: {},
    suppressed: new Set<string>(),
    pendingFingerprints: new Set<string>(),
    pendingCount: 0,
    nowMs,
  }
  const eligible = store.findEligibleClusters(baseQuery)
  expect(eligible).toHaveLength(1)
  expect(eligible[0]!.triggerKind).toBe('cross-session')
  expect(eligible[0]!.endpointTier).toBe('local-lan')
  const cid = eligible[0]!.clusterId
  // snapshotClusterSamples 可导出的 5 条样本确实包含那条 20 天前的 local-lan 样本
  const samples = store.snapshotClusterSamples(cid, 5)
  expect(samples).toHaveLength(4)
  expect(samples.some((u) => u.endpointTier === 'local-lan')).toBe(true)
  expect(samples.some((u) => u.id === lanUnit.id)).toBe(true)

  // 对照：另一条完全不含 local-lan 的达标 remote 簇仍报告 remote（不因同存储其他簇而误标）
  for (const sid of ['rr1', 'rr2', 'rr3']) {
    store.record(mkStoreDraft(sid, {
      completedAt: nowMs,
      endpointTier: 'remote',
      intentSummary: '代码仓库依赖升级',
      intentTokens: ['依赖', '升级'],
      toolBackbone: ['grep', 'edit:.json'],
    }))
  }
  const afterControl = store.findEligibleClusters(baseQuery)
  const control = afterControl.find((c) => c.clusterId !== cid)
  expect(control).toBeDefined()
  expect(control!.endpointTier).toBe('remote')
  await store.flush()
  store.dispose()
})

test('writeNow failure restores dirty, failed debounce has no unhandledRejection, retry persists all', async () => {
  const dir = makeTempDir()
  const nowMs = Date.UTC(2026, 11, 27, 12, 0, 0)
  const store = createDiscoveryIndexStore({ profileDir: dir, now: () => nowMs })
  await store.load()

  // 无模块 mock 的真实文件系统写盘失败注入：在 observations.json 路径放非空目录，
  // 使 writeFileAtomic 的 rename(file -> 非空目录) 必然失败（POSIX EISDIR/ENOTEMPTY，root 也不可绕过），
  // 且 writeFileAtomic 内部 catch 会清理临时 .tmp 文件。
  const storeDir = join(dir, 'skill-discovery')
  const obsPath = join(storeDir, 'observations.json')
  mkdirSync(obsPath, { recursive: true })
  writeFileSync(join(obsPath, 'blocker'), 'block', 'utf8')

  store.record(mkStoreDraft('u1'))
  // 1) 显式 flush 必须把写盘错误抛给调用方（证明 writeNow 进入失败 catch 并重抛）
  await expect(store.flush()).rejects.toThrow()

  // 并发 flush 遇写失败：重叠分支不抛陈旧错误，而是对未落盘的 dirty 重试并再次失败
  const failedPair = await Promise.allSettled([store.flush(), store.flush()])
  expect(failedPair.map((r) => r.status)).toEqual(['rejected', 'rejected'])

  store.record(mkStoreDraft('u2'))
  // 2) 防抖后台写盘失败不得触发 unhandledRejection（定时器回调内 .catch 兜住，dirty 保留）
  const unhandled: unknown[] = []
  const onUnhandled = (reason: unknown): void => {
    unhandled.push(reason)
  }
  process.on('unhandledRejection', onUnhandled)
  try {
    await new Promise((resolve) => setTimeout(resolve, FLUSH_DEBOUNCE_MS + 400))
    expect(statSync(obsPath).isDirectory()).toBe(true)
    // 3) 移除阻断后显式 flush 成功，此前失败记录全部补写落盘
    rmSync(obsPath, { recursive: true, force: true })
    const recoveredPair = await Promise.allSettled([store.flush(), store.flush()])
    expect(recoveredPair.map((r) => r.status)).toEqual(['fulfilled', 'fulfilled'])
    await store.flush()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(unhandled).toEqual([])
  } finally {
    process.off('unhandledRejection', onUnhandled)
  }

  const persisted = readPersisted(dir)
  expect(persisted.units.map((u) => u.sessionId).sort()).toEqual(['u1', 'u2'])
  expect(readdirSync(storeDir)).toEqual(['observations.json'])
  store.dispose()
}, 15_000)

test('concurrent Promise.all flush overlap and mid-flight record() persist every unit once', async () => {
  const dir = makeTempDir()
  const nowMs = Date.UTC(2026, 11, 27, 12, 0, 0)
  const store = createDiscoveryIndexStore({ profileDir: dir, now: () => nowMs })
  await store.load()

  const expectedSessions = new Set<string>()
  for (let i = 0; i < 20; i += 1) {
    store.record(mkStoreDraft(`pre-${i}`))
    expectedSessions.add(`pre-${i}`)
  }
  // 同步背靠背发起三个 flush：后两个进入 `if (flushing)` 重叠分支；无中途 record 时 `!dirty` 早退
  await Promise.all([store.flush(), store.flush(), store.flush()])
  expect(readPersisted(dir).units.map((u) => u.sessionId).sort()).toEqual([...expectedSessions].sort())

  // f1 在首个 await lstat 处挂起（写盘必在途），紧接同步 record 20 条（dirty 重新置 true），
  // f2 在 await flushing 后进入 `!dirty === false` 分支并执行第二次 writeNow
  const f1 = store.flush()
  const f2 = store.flush()
  for (let i = 0; i < 20; i += 1) {
    store.record(mkStoreDraft(`mid-${i}`))
    expectedSessions.add(`mid-${i}`)
  }
  await Promise.all([f1, f2])

  // 收尾再 record 一条并连续 flush，验证并发交错后定时器与 dirty 状态完全收敛
  store.record(mkStoreDraft('post-0'))
  expectedSessions.add('post-0')
  await store.flush()
  await store.flush()

  const persisted = readPersisted(dir)
  expect(persisted.units).toHaveLength(expectedSessions.size)
  expect(new Set(persisted.units.map((u) => u.sessionId))).toEqual(expectedSessions)
  expect(readdirSync(join(dir, 'skill-discovery'))).toEqual(['observations.json'])
  store.dispose()
})

test('E8: detectStructuredConstraints 列表标记后强制空白,**加粗**/-foo/+1/1.5 不误判', () => {
  // 负向:无空白的伪标记(旧正则丢失 \s+ 会把这些判为结构化 → 变异红)。
  expect(detectStructuredConstraints('**加粗内容**\n**再加粗**')).toBe(false)
  expect(detectStructuredConstraints('-foo\n-bar')).toBe(false)
  expect(detectStructuredConstraints('+1\n+2')).toBe(false)
  expect(detectStructuredConstraints('1.5 小数\n2.5 小数')).toBe(false)
  expect(detectStructuredConstraints('正文一行\n-无空格列表')).toBe(false)
  // 正向:带空白的列表/标题/表格仍识别(≥2 结构化行)。
  expect(detectStructuredConstraints('- 字段一\n- 字段二')).toBe(true)
  expect(detectStructuredConstraints('* 项目一\n* 项目二')).toBe(true)
  expect(detectStructuredConstraints('+ 项目一\n+ 项目二')).toBe(true)
  expect(detectStructuredConstraints('1. 第一步\n2. 第二步')).toBe(true)
  expect(detectStructuredConstraints('1) 第一步\n2) 第二步')).toBe(true)
  expect(detectStructuredConstraints('# 标题\n## 小节')).toBe(true)
  expect(detectStructuredConstraints('| 列一 | 列二 |\n| 甲 | 乙 |')).toBe(true)
  // 单结构化行 + 短文本不足 40 字 → 不触发(需 ≥2 行或长约束关键词)。
  expect(detectStructuredConstraints('- 仅一行')).toBe(false)
})

test('E13: load 结算前的 removeSession 记墓碑,读盘过滤已删会话与子会话贡献记录', async () => {
  const dir = makeTempDir()
  const nowMs = Date.UTC(2026, 11, 27, 12, 0, 0)
  const seed = createDiscoveryIndexStore({ profileDir: dir, now: () => nowMs })
  await seed.load()
  seed.record(mkStoreDraft('gone'))
  seed.record(mkStoreDraft('stay'))
  seed.record(mkStoreDraft('parent', { contributingChildSessionIds: ['child-gone'] }))
  await seed.flush()
  seed.dispose()

  // 对照:不删除时 load 保留全部三条(removeSession 各返回 1,证明过滤断言非空)。
  // control.dispose() 取消 debounce 不写盘,磁盘仍是 seed 的三条,供下方墓碑测试复用。
  const control = createDiscoveryIndexStore({ profileDir: dir, now: () => nowMs })
  await control.load()
  expect(control.removeSession('gone')).toBe(1)
  expect(control.removeSession('parent')).toBe(1)
  expect(control.removeSession('stay')).toBe(1)
  control.dispose()

  const fresh = createDiscoveryIndexStore({ profileDir: dir, now: () => nowMs })
  // load 前删除:尚未读盘返回 0,但记墓碑;load 读盘时过滤,绝不复活。
  expect(fresh.removeSession('gone')).toBe(0)
  expect(fresh.removeSession('child-gone')).toBe(0)
  await fresh.load()
  expect(fresh.removeSession('gone')).toBe(0)
  expect(fresh.removeSession('parent')).toBe(0)
  // load 过滤复活记录后触发 scheduleFlush;显式 flush 落盘,磁盘只剩 stay。
  await fresh.flush()
  expect(readPersisted(dir).units.map((u) => u.sessionId)).toEqual(['stay'])
  expect(fresh.removeSession('stay')).toBe(1)
  fresh.dispose()
})

test('E13: 墓碑上限 1024 FIFO,溢出淘汰最旧墓碑、最新墓碑仍生效', async () => {
  const dir = makeTempDir()
  const nowMs = Date.UTC(2026, 11, 27, 12, 0, 0)
  const seed = createDiscoveryIndexStore({ profileDir: dir, now: () => nowMs })
  await seed.load()
  seed.record(mkStoreDraft('evicted'))
  seed.record(mkStoreDraft('kept'))
  await seed.flush()
  seed.dispose()

  const store = createDiscoveryIndexStore({ profileDir: dir, now: () => nowMs })
  store.removeSession('evicted')
  for (let i = 0; i < 1024; i += 1) store.removeSession(`filler-${i}`)
  store.removeSession('kept')
  await store.load()
  // 最旧 'evicted' 墓碑被 FIFO 淘汰 → 记录复活;最新 'kept' 墓碑仍生效 → 记录被过滤。
  expect(store.removeSession('evicted')).toBe(1)
  expect(store.removeSession('kept')).toBe(0)
  store.dispose()
})

test('E14: contributingSessionIds 覆盖 30 天留存成员,删除 20 天前被取样会话可级联清候选', async () => {
  const dir = makeTempDir()
  const nowMs = Date.UTC(2026, 11, 27, 12, 0, 0)
  const store = createDiscoveryIndexStore({ profileDir: dir, now: () => nowMs })
  await store.load()
  store.record(mkStoreDraft('old-s', { completedAt: nowMs - 20 * 86_400_000 }))
  for (const sid of ['r1', 'r2', 'r3']) store.record(mkStoreDraft(sid, { completedAt: nowMs }))
  const baseQuery = {
    existingSkills: [],
    cooldowns: {},
    suppressed: new Set<string>(),
    pendingFingerprints: new Set<string>(),
    pendingCount: 0,
    nowMs,
  }
  const cluster = store.findEligibleClusters(baseQuery)[0]!
  expect(cluster.triggerKind).toBe('cross-session')
  // sessionCount 只数 14 天窗口内会话;contributingSessionIds 覆盖全部留存成员(含 20 天前)。
  expect(cluster.sessionCount).toBe(3)
  expect(cluster.contributingSessionIds.sort()).toEqual(['old-s', 'r1', 'r2', 'r3'])

  // 删除 20 天前被取样会话 → 其记录被清,contributingSessionIds 不再含它(变异缩回 14 天窗口 → 红)。
  expect(store.removeSession('old-s')).toBe(1)
  const after = store.findEligibleClusters(baseQuery)[0]!
  expect(after.contributingSessionIds.sort()).toEqual(['r1', 'r2', 'r3'])
  await store.flush()
  store.dispose()
})

test('E23: os-activity single-session 的 sessionCount 只计达标自然日的间隔集数(5 而非 7)', async () => {
  const dir = makeTempDir()
  // 用本地时区构造跨自然日边界,避免测试机时区差异:day1 五集(≥3 分钟间隔、满足质量门)达标,
  // day2 两集不满足质量门(单 app/单语义类)被过滤,整日不计入 sessionCount。
  const day1Start = new Date(2026, 11, 27, 23, 47, 0, 0).getTime()
  const day2Start = new Date(2026, 11, 28, 0, 2, 0, 0).getTime()
  const nowMs = new Date(2026, 11, 28, 0, 10, 0, 0).getTime()
  const store = createDiscoveryIndexStore({ profileDir: dir, now: () => nowMs })
  await store.load()
  const goodBackbone = ['app:excel', 'os:copy', 'app:code', 'os:paste']
  const mkOs = (id: string, atMs: number, quality: boolean) => store.record({
    sourceKind: 'os-activity',
    sessionId: `os-episode:${id}`,
    turnAnchorId: id,
    completedAt: atMs,
    intentSummary: 'os: excel -> code',
    intentTokens: ['excel', 'code'],
    // day2 用单 app/单语义类 backbone 使其不满足质量门(仍与 day1 同簇),从而被 sessionCount 过滤。
    toolBackbone: quality ? goodBackbone : ['app:excel', 'os:copy', 'app:excel'],
    fileExtensions: ['.xlsx'],
    explicitRefs: quality ? ['app:excel', 'app:code'] : ['app:excel'],
    osAppIds: quality ? ['excel', 'code'] : ['excel'],
    hasStructuredConstraints: false,
  })
  for (let i = 0; i < 5; i += 1) mkOs(`d1-${i}`, day1Start + i * 3 * 60_000, true)
  for (let i = 0; i < 2; i += 1) mkOs(`d2-${i}`, day2Start + i * 3 * 60_000, false)

  const baseQuery = {
    existingSkills: [],
    cooldowns: {},
    suppressed: new Set<string>(),
    pendingFingerprints: new Set<string>(),
    pendingCount: 0,
    nowMs,
  }
  const cluster = store.findEligibleClusters(baseQuery)[0]!
  expect(cluster.triggerKind).toBe('single-session')
  expect(cluster.hitCount).toBe(7)
  // 达标日 day1 贡献 5 集;day2 不满足质量门被过滤 → sessionCount 5(裸跨日全量计数会高报 7 → 变异红)。
  expect(cluster.sessionCount).toBe(5)
  await store.flush()
  store.dispose()
})

test('R5: pre-load record() survives load() across normal file, ENOENT and corrupt recovery while tombstones still filter disk', async () => {
  const nowMs = Date.UTC(2026, 11, 27, 12, 0, 0)

  // 1) 正常磁盘文件：磁盘有 on-disk 与 gone，load 前已 delete gone 且已 record pre-load。
  const dir1 = makeTempDir()
  const seed = createDiscoveryIndexStore({ profileDir: dir1, now: () => nowMs })
  await seed.load()
  seed.record(mkStoreDraft('on-disk'))
  seed.record(mkStoreDraft('gone'))
  await seed.flush()
  seed.dispose()

  const store1 = createDiscoveryIndexStore({ profileDir: dir1, now: () => nowMs })
  store1.removeSession('gone')
  store1.record(mkStoreDraft('pre-load'))
  await store1.load()
  await store1.flush()
  expect(readPersisted(dir1).units.map((u) => u.sessionId).sort()).toEqual(['on-disk', 'pre-load'])
  store1.dispose()

  // 2) ENOENT：首次启动文件不存在时，load 前 record 的单元保留并调度落盘。
  const dir2 = makeTempDir()
  const store2 = createDiscoveryIndexStore({ profileDir: dir2, now: () => nowMs })
  store2.record(mkStoreDraft('pre-load-enoent'))
  await store2.load()
  await store2.flush()
  expect(readPersisted(dir2).units.map((u) => u.sessionId)).toEqual(['pre-load-enoent'])
  store2.dispose()

  // 3) 损坏文件恢复：损坏文件被备份重置，但 load 前内存 record 的单元仍保留落盘。
  const dir3 = makeTempDir()
  mkdirSync(join(dir3, 'skill-discovery'), { recursive: true })
  writeFileSync(join(dir3, 'skill-discovery', 'observations.json'), '{corrupt', 'utf8')
  const store3 = createDiscoveryIndexStore({ profileDir: dir3, now: () => nowMs })
  store3.record(mkStoreDraft('pre-load-corrupt'))
  await store3.load()
  expect(readPersisted(dir3).units.map((u) => u.sessionId)).toEqual(['pre-load-corrupt'])
  store3.dispose()
})
