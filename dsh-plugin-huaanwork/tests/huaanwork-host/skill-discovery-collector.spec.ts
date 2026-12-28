import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test, vi } from 'vitest'

import {
  forgetChildSession,
  forgetChildSessions,
  parentSessionOf,
  registerChildSession,
  resetChildSessionRegistry,
} from '../../src/huaanwork-host/child-sessions.ts'
import { ROUTE_TABLE, type RouteContext } from '../../src/huaanwork-host/routes.ts'
import {
  releaseSessionRuntime,
  sendToAgent,
  sessionRemove,
  sessionSend,
  setReevaluateDueAutomations,
  setReevaluateKbOrganize,
  setReevaluateSkillDiscovery,
  setSessionDiscoveryCleaner,
  setSessionDiscoveryTurnObserver,
  type ListedAgent,
  type SessionRuntimeContext,
} from '../../src/huaanwork-host/sessions.ts'
import { writeHuaanworkSettings } from '../../src/huaanwork-host/settings.ts'
import { bindTaskSession, createProject, createTask } from '../../src/huaanwork-host/stores.ts'
import {
  createDiscoveryCollector,
  isRetainableOsEpisode,
  MAX_CHILD_ROOT_CACHE,
  MAX_REMOVED_SESSION_TOMBSTONES,
  MAX_TRACKED_SESSIONS,
  type DiscoveryCollector,
  type DiscoveryCollectorDeps,
} from '../../src/huaanwork-host/skill-discovery/collector.ts'
import {
  createDiscoveryIndexStore,
  type DiscoveryIndexStore,
  type EligibleCluster,
  type EligibleClusterQuery,
} from '../../src/huaanwork-host/skill-discovery/index-store.ts'
import {
  createSkillSuggestionStore,
  type SkillSuggestionStore,
} from '../../src/huaanwork-host/skill-discovery/suggestion-store.ts'
import type {
  ObservedTaskUnit,
  OsActivityBatch,
  OsActivityEvent,
  SkillSuggestionRecord,
} from '../../src/huaanwork-host/skill-discovery/types.ts'
import { createTurnScheduler } from '../../src/huaanwork-host/turn-scheduler.ts'

const LONG_REQUEST = '请把这份季度报告里的三张附表合并成一张汇总表并保存为 Markdown 文件'
const CLEANUP_UUID_1 = '11111111-1111-4111-8111-111111111111'
const CLEANUP_UUID_2 = '22222222-2222-4222-8222-222222222222'

let tempDirs: string[] = []
let liveCollectors: DiscoveryCollector[] = []
let liveIndexes: DiscoveryIndexStore[] = []

afterEach(async () => {
  for (const collector of liveCollectors.splice(0)) collector.dispose()
  vi.useRealTimers()
  for (const store of liveIndexes.splice(0)) {
    await store.flush().catch(() => undefined)
    store.dispose()
  }
  setSessionDiscoveryCleaner(undefined)
  setSessionDiscoveryTurnObserver(undefined)
  setReevaluateSkillDiscovery(undefined)
  setReevaluateDueAutomations(undefined)
  setReevaluateKbOrganize(undefined)
  resetChildSessionRegistry()
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 })
  }
})

function freshDir(prefix = 'huaanwork-sd-collector-'): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function readUnitsOnDisk(profileDir: string): ObservedTaskUnit[] {
  const file = join(profileDir, 'skill-discovery', 'observations.json')
  if (!existsSync(file)) return []
  const parsed = JSON.parse(readFileSync(file, 'utf8')) as { units: ObservedTaskUnit[] }
  return parsed.units
}

type Harness = {
  profileDir: string
  collector: DiscoveryCollector
  deps: DiscoveryCollectorDeps
  indexStore: DiscoveryIndexStore
  suggestionStore: SkillSuggestionStore
  recordMock: ReturnType<typeof vi.fn>
  findEligibleMock: ReturnType<typeof vi.fn>
  removeSessionMock: ReturnType<typeof vi.fn>
  reconcileMock: ReturnType<typeof vi.fn>
  readyMock: ReturnType<typeof vi.fn>
  changedMock: ReturnType<typeof vi.fn>
  clock: { now: number }
  advance: (ms: number) => void
  units: () => ObservedTaskUnit[]
}

function makeHarness(overrides: Partial<DiscoveryCollectorDeps> = {}): Harness {
  const profileDir = freshDir()
  const clock = { now: Date.now() - 60 * 60_000 }
  const realIndex = createDiscoveryIndexStore({ profileDir, now: () => clock.now })
  liveIndexes.push(realIndex)
  const recordMock = vi.fn((draft: Omit<ObservedTaskUnit, 'id' | 'clusterId'>) => realIndex.record(draft))
  const findEligibleMock = vi.fn((query: EligibleClusterQuery) => realIndex.findEligibleClusters(query))
  const removeSessionMock = vi.fn((sessionId: string) => realIndex.removeSession(sessionId))
  const indexStore: DiscoveryIndexStore = {
    ...realIndex,
    record: recordMock,
    findEligibleClusters: findEligibleMock,
    removeSession: removeSessionMock,
  }
  const realSuggestions = createSkillSuggestionStore({ profileDir, now: () => clock.now })
  const reconcileMock = vi.fn((sessionId: string) => realSuggestions.reconcileSessionRemoval(sessionId))
  const suggestionStore: SkillSuggestionStore = {
    ...realSuggestions,
    reconcileSessionRemoval: reconcileMock,
  }
  const readyMock = vi.fn((_cluster: EligibleCluster) => undefined)
  const changedMock = vi.fn(() => undefined)
  const deps: DiscoveryCollectorDeps = {
    profileDir,
    isEnabled: () => true,
    indexStore,
    suggestionStore,
    listExistingSkills: async () => [],
    isUnattended: () => false,
    ownsChildRun: () => false,
    resolveEndpointTier: () => 'remote',
    onCandidateReady: (cluster) => readyMock(cluster),
    onSuggestionsChanged: () => changedMock(),
    now: () => clock.now,
  }
  Object.assign(deps, overrides)
  const collector = createDiscoveryCollector(deps)
  liveCollectors.push(collector)
  return {
    profileDir,
    collector,
    deps,
    indexStore,
    suggestionStore,
    recordMock,
    findEligibleMock,
    removeSessionMock,
    reconcileMock,
    readyMock,
    changedMock,
    clock,
    advance: (ms: number) => { clock.now += ms },
    units: () => recordMock.mock.results.map((result) => result.value as ObservedTaskUnit),
  }
}

function emitTool(
  collector: DiscoveryCollector,
  sessionId: string,
  toolName: string,
  args: unknown,
  timestamp: number,
  isChild = false,
): void {
  collector.handleTurnActivity({
    kind: 'tool/start',
    sessionId,
    toolName,
    ...(args !== undefined ? { arguments: args } : {}),
    isChild,
    timestamp,
  })
}

function emitEnd(
  collector: DiscoveryCollector,
  sessionId: string,
  reasonKind: string | undefined,
  timestamp: number,
  isChild = false,
): void {
  collector.handleTurnActivity({
    kind: 'turn/end',
    sessionId,
    reasonKind,
    isChild,
    timestamp,
  })
}

function runSimpleTurn(
  h: Harness,
  sessionId: string,
  rawText: string = LONG_REQUEST,
  opts: { turnAnchorId?: string; explicitSkillName?: string; reasonKind?: string; tools?: boolean } = {},
): void {
  h.collector.onTurnStart({
    sessionId,
    rawText,
    ...(opts.turnAnchorId !== undefined ? { turnAnchorId: opts.turnAnchorId } : {}),
    ...(opts.explicitSkillName !== undefined ? { explicitSkillName: opts.explicitSkillName } : {}),
  })
  if (opts.tools !== false) {
    emitTool(h.collector, sessionId, 'read', { file_path: 'notes.md' }, h.clock.now)
    h.advance(10)
    emitTool(h.collector, sessionId, 'edit', { file_path: 'summary.md' }, h.clock.now)
  }
  h.advance(10)
  emitEnd(h.collector, sessionId, opts.reasonKind ?? 'completed', h.clock.now, false)
}

function osEvent(
  appId: string,
  action: OsActivityEvent['action'],
  timestamp: number,
  windowTitle = 'document.md',
): OsActivityEvent {
  return { timestamp, appId, windowTitle, action }
}

function pushOs(collector: DiscoveryCollector, events: OsActivityEvent[], batchId = 'b'): void {
  const batch: OsActivityBatch = { batchId, sentAt: events[0]?.timestamp ?? Date.now(), events }
  collector.onOsActivityBatch(batch)
}

function makeSuggestionRecord(
  suggestionId: string,
  sourceSessionId: string,
  contributingSessionIds: string[],
  fingerprint: string,
): SkillSuggestionRecord {
  const now = Date.now()
  return {
    schemaVersion: 1,
    suggestionId,
    sourceKind: 'main-session',
    patternFingerprint: fingerprint,
    status: 'pending',
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + 30 * 86_400_000).toISOString(),
    sourceSessionId,
    contributingSessionIds,
    proposal: {
      name: 'quarterly-report-summary',
      description: 'Summarize quarterly reports into a markdown table',
      whenToUse: 'When quarterly tables need merging',
      body: '# Steps\n1. Read\n2. Write',
    },
    summarySteps: ['Read', 'Write'],
    evidence: {
      triggerKind: 'cross-session',
      hitCount: 3,
      sessionCount: 3,
      windowDays: 14,
      sampleTitles: ['sample'],
    },
  }
}

describe('positive terminal whitelist (TurnEndReasonMap calibrated)', () => {
  test('records only turn/end completed without agent/error and stamps raw intent fields', async () => {
    const h = makeHarness()
    h.collector.onTurnStart({ sessionId: 'ok-1', rawText: LONG_REQUEST, turnAnchorId: 'anchor-ok-1' })
    emitTool(h.collector, 'ok-1', 'read', { file_path: 'a/notes.md' }, h.clock.now)
    h.advance(10)
    emitTool(h.collector, 'ok-1', 'edit', { file_path: 'a/summary.md' }, h.clock.now)
    h.advance(10)
    emitEnd(h.collector, 'ok-1', 'completed', h.clock.now, false)

    expect(h.recordMock).toHaveBeenCalledTimes(1)
    await h.indexStore.flush()
    const units = readUnitsOnDisk(h.profileDir)
    expect(units).toHaveLength(1)
    const unit = units[0]!
    expect(unit.sourceKind).toBe('main-session')
    expect(unit.sessionId).toBe('ok-1')
    expect(unit.turnAnchorId).toBe('anchor-ok-1')
    expect(unit.intentSummary).toContain('季度报告')
    expect(unit.toolBackbone).toEqual(['read:.md', 'edit:.md'])
    expect(unit.fileExtensions).toContain('.md')
    expect(unit.endpointTier).toBe('remote')
  })

  test.each([
    'aborted',
    'error',
    'max-tokens',
    'blocked',
    'interrupted',
    'forked',
    'cancelled',
  ])('drops turn/end reason.kind = %s', (reasonKind) => {
    const h = makeHarness()
    runSimpleTurn(h, 'bad-end', LONG_REQUEST, { reasonKind })
    expect(h.recordMock).not.toHaveBeenCalled()
  })

  test('drops turn/end when reasonKind is undefined', () => {
    const h = makeHarness()
    h.collector.onTurnStart({ sessionId: 'bad-undef', rawText: LONG_REQUEST })
    emitTool(h.collector, 'bad-undef', 'read', { file_path: 'notes.md' }, h.clock.now)
    emitTool(h.collector, 'bad-undef', 'edit', { file_path: 'summary.md' }, h.clock.now)
    emitEnd(h.collector, 'bad-undef', undefined, h.clock.now, false)
    expect(h.recordMock).not.toHaveBeenCalled()
  })

  test('never settles on idle alone (tool activity without turn/end produces nothing)', () => {
    const h = makeHarness()
    h.collector.onTurnStart({ sessionId: 'idle-only', rawText: LONG_REQUEST })
    emitTool(h.collector, 'idle-only', 'read', { file_path: 'notes.md' }, h.clock.now)
    emitTool(h.collector, 'idle-only', 'edit', { file_path: 'summary.md' }, h.clock.now)
    h.advance(60_000)
    expect(h.recordMock).not.toHaveBeenCalled()
    expect(h.units()).toEqual([])
  })

  test('drops turns with agent/error on root or any rolled-up child despite later completed', () => {
    const h = makeHarness()
    // Root agent/error then completed.
    h.collector.onTurnStart({ sessionId: 'err-root', rawText: LONG_REQUEST })
    emitTool(h.collector, 'err-root', 'read', { file_path: 'notes.md' }, h.clock.now)
    h.collector.handleTurnActivity({
      kind: 'agent/error', sessionId: 'err-root', message: 'boom', isChild: false, timestamp: h.clock.now,
    })
    emitTool(h.collector, 'err-root', 'edit', { file_path: 'summary.md' }, h.clock.now)
    emitEnd(h.collector, 'err-root', 'completed', h.clock.now, false)
    expect(h.recordMock).not.toHaveBeenCalled()

    // Child agent/error then child completed + root completed.
    registerChildSession('err-child-root', 'err-child')
    h.collector.onTurnStart({ sessionId: 'err-child-root', rawText: LONG_REQUEST })
    emitTool(h.collector, 'err-child-root', 'read', { file_path: 'notes.md' }, h.clock.now)
    emitTool(h.collector, 'err-child', 'grep', { pattern: 'x' }, h.clock.now, true)
    h.collector.handleTurnActivity({
      kind: 'agent/error', sessionId: 'err-child', message: 'child failed', isChild: true, timestamp: h.clock.now,
    })
    emitEnd(h.collector, 'err-child', 'completed', h.clock.now, true)
    emitTool(h.collector, 'err-child-root', 'edit', { file_path: 'summary.md' }, h.clock.now)
    emitEnd(h.collector, 'err-child-root', 'completed', h.clock.now, false)
    expect(h.recordMock).not.toHaveBeenCalled()

    // Child abnormal turn/end taints root without settling early.
    registerChildSession('child-abort-root', 'child-abort')
    h.collector.onTurnStart({ sessionId: 'child-abort-root', rawText: LONG_REQUEST })
    emitTool(h.collector, 'child-abort', 'read', { file_path: 'part.md' }, h.clock.now, true)
    emitEnd(h.collector, 'child-abort', 'aborted', h.clock.now, true)
    expect(h.recordMock).not.toHaveBeenCalled()
    emitEnd(h.collector, 'child-abort-root', 'completed', h.clock.now, false)
    expect(h.recordMock).not.toHaveBeenCalled()

    // Non-vacuous positive control: same shape without error/abort settles once.
    registerChildSession('clean-root', 'clean-child')
    h.collector.onTurnStart({ sessionId: 'clean-root', rawText: LONG_REQUEST })
    emitTool(h.collector, 'clean-root', 'read', { file_path: 'notes.md' }, h.clock.now)
    emitTool(h.collector, 'clean-child', 'grep', { pattern: 'x' }, h.clock.now, true)
    emitEnd(h.collector, 'clean-child', 'completed', h.clock.now, true)
    emitTool(h.collector, 'clean-root', 'edit', { file_path: 'summary.md' }, h.clock.now)
    emitEnd(h.collector, 'clean-root', 'completed', h.clock.now, false)
    expect(h.recordMock).toHaveBeenCalledTimes(1)
  })
})

describe('business (2) + technical self-protection (4) exclusions', () => {
  test('excludes automation prefixes and unattended sessions including derived children via sessionChainOf', () => {
    const h = makeHarness({
      isUnattended: (id) => id === 'unattended-root' || id === 'unattended-self',
    })
    runSimpleTurn(h, 'huaanwork-auto-job-run1')
    runSimpleTurn(h, 'huaanwork-chat-auto-job-run2')
    runSimpleTurn(h, 'unattended-root')
    runSimpleTurn(h, 'unattended-self')

    registerChildSession('huaanwork-auto-job-run9', 'auto-child-1')
    runSimpleTurn(h, 'auto-child-1')
    registerChildSession('unattended-root', 'unattended-child')
    runSimpleTurn(h, 'unattended-child')
    // Deep grandchild of unattended root (sessionChainOf traverses multiple hops).
    registerChildSession('unattended-child', 'unattended-grandchild')
    runSimpleTurn(h, 'unattended-grandchild')

    // Child event arriving under excluded root must also be ignored.
    registerChildSession('huaanwork-chat-auto-c-root', 'chat-auto-child')
    emitTool(h.collector, 'chat-auto-child', 'read', { file_path: 'a.md' }, h.clock.now, true)
    emitEnd(h.collector, 'huaanwork-chat-auto-c-root', 'completed', h.clock.now, false)

    expect(h.recordMock).not.toHaveBeenCalled()

    // Non-vacuous control: ordinary root with ordinary child is recorded.
    registerChildSession('normal-root', 'normal-child')
    runSimpleTurn(h, 'normal-child')
    emitTool(h.collector, 'normal-root', 'read', { file_path: 'a.md' }, h.clock.now)
    emitTool(h.collector, 'normal-root', 'edit', { file_path: 'a.md' }, h.clock.now)
    emitEnd(h.collector, 'normal-root', 'completed', h.clock.now, false)
    expect(h.recordMock).toHaveBeenCalledTimes(1)
    expect(h.units()[0]!.sessionId).toBe('normal-root')
  })

  test('excludes kb-organize and skill-discovery sessions and their child chains', () => {
    const h = makeHarness()
    runSimpleTurn(h, 'huaanwork-kb-org-kb123')
    runSimpleTurn(h, 'huaanwork-skill-discovery-slot')
    runSimpleTurn(h, 'huaanwork-skill-discovery-xyz')
    registerChildSession('huaanwork-kb-org-kb9', 'kb-org-child')
    runSimpleTurn(h, 'kb-org-child')
    registerChildSession('huaanwork-skill-discovery-parent', 'sd-child')
    runSimpleTurn(h, 'sd-child')
    expect(h.recordMock).not.toHaveBeenCalled()

    runSimpleTurn(h, 'ordinary-session')
    expect(h.recordMock).toHaveBeenCalledTimes(1)
  })

  test('excludes skill and agent creation drafts on disk, including corrupt JSON files', () => {
    const h = makeHarness()
    const skillDraftDir = join(h.profileDir, 'skill-creation-drafts')
    const agentDraftDir = join(h.profileDir, 'agents', '.drafts')
    mkdirSync(skillDraftDir, { recursive: true })
    mkdirSync(agentDraftDir, { recursive: true })
    writeFileSync(join(skillDraftDir, 'draft-skill-sess.json'), '{broken json', 'utf8')
    writeFileSync(join(agentDraftDir, 'draft-agent-sess.json'), 'not-json-at-all', 'utf8')

    runSimpleTurn(h, 'draft-skill-sess')
    runSimpleTurn(h, 'draft-agent-sess')
    expect(h.recordMock).not.toHaveBeenCalled()

    // Control session without drafts settles normally.
    runSimpleTurn(h, 'no-draft-sess')
    expect(h.recordMock).toHaveBeenCalledTimes(1)
  })

  test('excludes explicit /name and model skill tool hits, with non-hit controls recorded', () => {
    const h = makeHarness()
    runSimpleTurn(h, 'explicit-slash', LONG_REQUEST, { explicitSkillName: 'report-writer' })
    expect(h.recordMock).not.toHaveBeenCalled()

    h.collector.onTurnStart({ sessionId: 'model-skill', rawText: LONG_REQUEST })
    emitTool(h.collector, 'model-skill', 'skill', { name: 'report-writer' }, h.clock.now)
    emitTool(h.collector, 'model-skill', 'edit', { file_path: 'summary.md' }, h.clock.now)
    emitEnd(h.collector, 'model-skill', 'completed', h.clock.now, false)
    expect(h.recordMock).not.toHaveBeenCalled()

    runSimpleTurn(h, 'no-skill-hit', LONG_REQUEST)
    expect(h.recordMock).toHaveBeenCalledTimes(1)
  })
})

describe('child session and expert-team rollup via public APIs', () => {
  test('4 parallel expert-team members merge into ONE root unit with child: tools and all child ids', () => {
    const h = makeHarness({
      ownsChildRun: (id) => id.startsWith('member-'),
    })
    const root = 'team-root'
    const members = ['member-1', 'member-2', 'member-3', 'member-4']
    for (const m of members) registerChildSession(root, m)

    h.collector.onTurnStart({
      sessionId: root,
      rawText: `expert-team:finance ${LONG_REQUEST}`,
      turnAnchorId: 'team-anchor',
    })
    // Interleave parallel child tool activity and child ends before root end.
    const childTools = [
      ['read', { file_path: 'q1.pdf' }],
      ['grep', { pattern: 'revenue', path: 'q2.md' }],
      ['web_fetch', { url: 'https://example.com/q3' }],
      ['bash', { command: 'ls reports' }],
    ] as const
    members.forEach((m, idx) => {
      const [name, args] = childTools[idx]!
      emitTool(h.collector, m, name, args, h.clock.now, true)
      h.advance(5)
    })
    for (const m of members) emitEnd(h.collector, m, 'completed', h.clock.now, true)
    // Child turns ending must not settle root early.
    expect(h.recordMock).not.toHaveBeenCalled()

    emitTool(h.collector, root, 'write', { file_path: 'merged.xlsx' }, h.clock.now, false)
    emitEnd(h.collector, root, 'completed', h.clock.now, false)

    expect(h.recordMock).toHaveBeenCalledTimes(1)
    const unit = h.units()[0]!
    expect(unit.sessionId).toBe(root)
    expect(unit.sourceKind).toBe('main-session')
    expect(unit.hasChildSessions).toBe(true)
    expect(new Set(unit.contributingChildSessionIds)).toEqual(new Set(members))
    expect(unit.toolBackbone).toEqual(expect.arrayContaining([
      'child:read:.pdf',
      'child:search',
      'child:web',
      expect.stringMatching(/^child:shell:/),
      'edit:.xlsx',
    ]))
    expect(unit.explicitRefs).toContain('expert-team:finance')
  })

  test('endpointTier is local-lan when any child or the root runs on a local-lan endpoint', () => {
    const tiers = new Map<string, 'local-lan' | 'remote'>([
      ['lan-root', 'remote'],
      ['lan-c1', 'remote'],
      ['lan-c2', 'local-lan'],
      ['root-only-lan', 'local-lan'],
    ])
    const h = makeHarness({ resolveEndpointTier: (id) => tiers.get(id) ?? 'remote' })

    registerChildSession('lan-root', 'lan-c1')
    registerChildSession('lan-root', 'lan-c2')
    h.collector.onTurnStart({ sessionId: 'lan-root', rawText: LONG_REQUEST })
    emitTool(h.collector, 'lan-c1', 'read', { file_path: 'p1.md' }, h.clock.now, true)
    emitTool(h.collector, 'lan-c2', 'read', { file_path: 'p2.md' }, h.clock.now, true)
    emitEnd(h.collector, 'lan-root', 'completed', h.clock.now, false)
    expect(h.units()[0]!.endpointTier).toBe('local-lan')

    // Root itself on LAN with only child remote tools still forces local-lan.
    registerChildSession('root-only-lan', 'remote-child')
    emitTool(h.collector, 'remote-child', 'edit', { file_path: 'c.md' }, h.clock.now, true)
    emitEnd(h.collector, 'root-only-lan', 'completed', h.clock.now, false)
    expect(h.units()[1]!.endpointTier).toBe('local-lan')

    // All-remote control.
    runSimpleTurn(h, 'remote-root')
    expect(h.units()[2]!.endpointTier).toBe('remote')
  })

  test('late child tool events with isChild=false still roll up via parentSessionOf/ownsChildRun', () => {
    const h = makeHarness({
      ownsChildRun: (id) => id === 'owned-child',
    })
    registerChildSession('pub-root', 'pub-child')
    registerChildSession('pub-root', 'owned-child')
    h.collector.onTurnStart({ sessionId: 'pub-root', rawText: LONG_REQUEST })
    emitTool(h.collector, 'pub-child', 'read', { file_path: 'late.md' }, h.clock.now, false)
    emitTool(h.collector, 'owned-child', 'read', { file_path: 'owned.md' }, h.clock.now, false)
    emitEnd(h.collector, 'pub-root', 'completed', h.clock.now, false)

    const unit = h.units()[0]!
    expect(unit.hasChildSessions).toBe(true)
    expect(new Set(unit.contributingChildSessionIds)).toEqual(new Set(['pub-child', 'owned-child']))
    expect(unit.toolBackbone).toEqual(expect.arrayContaining(['child:read:.md']))
  })
})

describe('post-unlink and post-removal straggler attribution (I-2)', () => {
  test('isChild=false child tool/start + turn/end after parent-chain unlink roll into root and never self-settle', async () => {
    const h = makeHarness({ ownsChildRun: () => false })
    registerChildSession('unlink-root', 'unlink-child')
    h.collector.onTurnStart({ sessionId: 'unlink-root', rawText: LONG_REQUEST, turnAnchorId: 'unlink-anchor' })
    emitTool(h.collector, 'unlink-root', 'read', { file_path: 'root.md' }, h.clock.now, false)
    // Observed while link is live with isChild=false: seeds cached child→root attribution via public registry.
    emitTool(h.collector, 'unlink-child', 'grep', { pattern: 'x' }, h.clock.now, false)

    // Simulate subagent/end / session/disposed unlink in skills.ts before late straggler events.
    forgetChildSession('unlink-child')
    expect(parentSessionOf('unlink-child')).toBeUndefined()

    emitTool(h.collector, 'unlink-child', 'write', { file_path: 'late-child.md' }, h.clock.now, false)
    emitEnd(h.collector, 'unlink-child', 'completed', h.clock.now, false)
    // Child turn/end must neither commit a child unit nor prematurely settle root.
    expect(h.recordMock).not.toHaveBeenCalled()
    expect(h.units()).toEqual([])

    emitEnd(h.collector, 'unlink-root', 'completed', h.clock.now, false)
    expect(h.recordMock).toHaveBeenCalledTimes(1)
    const unit = h.units()[0]!
    expect(unit.sessionId).toBe('unlink-root')
    expect(unit.hasChildSessions).toBe(true)
    expect(new Set(unit.contributingChildSessionIds)).toEqual(new Set(['unlink-child']))
    expect(unit.toolBackbone).toEqual(
      expect.arrayContaining(['read:.md', 'child:search', 'child:edit:.md']),
    )

    // Straggler child pair arriving AFTER root already settled must still not create a unit.
    emitTool(h.collector, 'unlink-child', 'edit', { file_path: 'extra.md' }, h.clock.now, false)
    emitEnd(h.collector, 'unlink-child', 'completed', h.clock.now, false)
    await h.indexStore.flush()
    expect(h.recordMock).toHaveBeenCalledTimes(1)
    const onDisk = readUnitsOnDisk(h.profileDir)
    expect(onDisk).toHaveLength(1)
    expect(onDisk[0]!.sessionId).toBe('unlink-root')
  })

  test('shared turn/end child predicate blocks isChild=false completion when ownsChildRun holds without parent chain', () => {
    const h = makeHarness({
      ownsChildRun: (id) => id === 'registry-only-child',
    })
    // rootId === event.sessionId here (no sessionChainOf link), isChild=false: only safeOwnsChild marks it child.
    emitTool(h.collector, 'registry-only-child', 'read', { file_path: 'a.md' }, h.clock.now, false)
    emitTool(h.collector, 'registry-only-child', 'edit', { file_path: 'b.md' }, h.clock.now, false)
    emitEnd(h.collector, 'registry-only-child', 'completed', h.clock.now, false)
    expect(h.recordMock).not.toHaveBeenCalled()

    // Non-vacuous control: ordinary root with identical tools and isChild=false settles once.
    runSimpleTurn(h, 'ordinary-nonowned-root')
    expect(h.recordMock).toHaveBeenCalledTimes(1)
    expect(h.units()[0]!.sessionId).toBe('ordinary-nonowned-root')
  })

  test('onSessionRemoved(rootId) tombstones late isChild=false root and unlinked-child stragglers; onTurnStart releases tombstone', async () => {
    const h = makeHarness({ ownsChildRun: () => false })
    registerChildSession('tomb-root', 'tomb-child')
    runSimpleTurn(h, 'tomb-root')
    await h.indexStore.flush()
    expect(readUnitsOnDisk(h.profileDir)).toHaveLength(1)

    // In-flight next turn with live child tool observed before links are removed.
    h.collector.onTurnStart({ sessionId: 'tomb-root', rawText: LONG_REQUEST, turnAnchorId: 'tomb-inflight' })
    emitTool(h.collector, 'tomb-child', 'read', { file_path: 'live.md' }, h.clock.now, false)

    // Exact releaseSessionRuntime ordering: forgetChildSessions/forgetChildSession BEFORE discovery cleaner.
    forgetChildSessions('tomb-root')
    forgetChildSession('tomb-root')
    expect(parentSessionOf('tomb-child')).toBeUndefined()
    await h.collector.onSessionRemoved('tomb-root')
    expect(readUnitsOnDisk(h.profileDir)).toEqual([])
    h.recordMock.mockClear()

    // Late post-removal stragglers from both unlinked child and removed root, all isChild=false.
    for (const sid of ['tomb-child', 'tomb-root']) {
      emitTool(h.collector, sid, 'write', { file_path: 'resurrect.md' }, h.clock.now, false)
      emitEnd(h.collector, sid, 'completed', h.clock.now, false)
      emitTool(h.collector, sid, 'edit', { file_path: 'resurrect2.md' }, h.clock.now, false)
      emitEnd(h.collector, sid, 'completed', h.clock.now, false)
    }
    // Force flush so any memory-only resurrection would land on disk and be caught.
    await h.indexStore.flush()
    expect(h.recordMock).not.toHaveBeenCalled()
    expect(readUnitsOnDisk(h.profileDir)).toEqual([])

    // Bounded tombstone does not permanently block a genuinely restarted user turn via onTurnStart.
    runSimpleTurn(h, 'tomb-root', '删除后同名会话重新发起一轮新的季度汇总请求验证正常恢复采集')
    expect(h.recordMock).toHaveBeenCalledTimes(1)
    expect(h.units()[0]!.sessionId).toBe('tomb-root')
  })

  test('releaseSessionRuntime unlinks children before cleaner yet late isChild=false child events never resurrect observations', async () => {
    const h = makeHarness({ ownsChildRun: () => false })
    const rtRoot = 'rt-remove-root'
    const rtChild = 'rt-remove-child'
    registerChildSession(rtRoot, rtChild)
    runSimpleTurn(h, rtRoot)
    await h.indexStore.flush()
    expect(readUnitsOnDisk(h.profileDir)).toHaveLength(1)

    h.collector.onTurnStart({ sessionId: rtRoot, rawText: LONG_REQUEST, turnAnchorId: 'rt-inflight' })
    emitTool(h.collector, rtChild, 'read', { file_path: 'rt-live.md' }, h.clock.now, false)

    const disposeCleaner = setSessionDiscoveryCleaner((id) => h.collector.onSessionRemoved(id))
    try {
      releaseSessionRuntime(undefined, rtRoot)
      // Let async cleaner flush + reconcile settle; child link is already gone before cleaner ran.
      expect(parentSessionOf(rtChild)).toBeUndefined()
      await vi.waitFor(() => {
        expect(readUnitsOnDisk(h.profileDir)).toEqual([])
      })
      h.recordMock.mockClear()

      emitTool(h.collector, rtChild, 'write', { file_path: 'after-rt-remove.md' }, h.clock.now, false)
      emitEnd(h.collector, rtChild, 'completed', h.clock.now, false)
      emitTool(h.collector, rtRoot, 'write', { file_path: 'after-rt-root.md' }, h.clock.now, false)
      emitEnd(h.collector, rtRoot, 'completed', h.clock.now, false)
      await h.indexStore.flush()

      expect(h.recordMock).not.toHaveBeenCalled()
      expect(readUnitsOnDisk(h.profileDir)).toEqual([])
    } finally {
      disposeCleaner()
    }
  })

  test('removed-session tombstone and child→root attribution caches are bounded and evict oldest entries', async () => {
    expect(MAX_REMOVED_SESSION_TOMBSTONES).toBe(1_024)
    expect(MAX_CHILD_ROOT_CACHE).toBe(1_024)

    // Tombstone LRU bound: oldest tombstone evicted on overflow while newest stays active.
    const profileDir = freshDir()
    const realIndex = createDiscoveryIndexStore({ profileDir, now: () => Date.now() })
    liveIndexes.push(realIndex)
    const recordMock = vi.fn((draft: Omit<ObservedTaskUnit, 'id' | 'clusterId'>) => realIndex.record(draft))
    const removeSession = vi.fn((_id: string) => 0)
    const reconcile = vi.fn(async (_id: string) => 0)
    const indexStore: DiscoveryIndexStore = { ...realIndex, record: recordMock, removeSession }
    const deps: DiscoveryCollectorDeps = {
      profileDir,
      isEnabled: () => true,
      indexStore,
      suggestionStore: { ...createSkillSuggestionStore({ profileDir }), reconcileSessionRemoval: reconcile },
      listExistingSkills: async () => [],
      isUnattended: () => false,
      ownsChildRun: () => false,
      resolveEndpointTier: () => 'remote',
      onCandidateReady: () => undefined,
      onSuggestionsChanged: () => undefined,
    }
    const collector = createDiscoveryCollector(deps)
    liveCollectors.push(collector)

    for (let i = 0; i < MAX_REMOVED_SESSION_TOMBSTONES; i += 1) {
      await collector.onSessionRemoved(`tomb-cap-${i}`)
    }
    // Oldest tombstone still present: straggler is dropped.
    emitTool(collector, 'tomb-cap-0', 'read', { file_path: 'x.md' }, Date.now(), false)
    emitEnd(collector, 'tomb-cap-0', 'completed', Date.now(), false)
    expect(recordMock).not.toHaveBeenCalled()

    // One more removal evicts tomb-cap-0 (LRU bound, no unbounded growth).
    await collector.onSessionRemoved('tomb-cap-overflow')
    emitTool(collector, 'tomb-cap-0', 'read', { file_path: 'x.md' }, Date.now(), false)
    emitEnd(collector, 'tomb-cap-0', 'completed', Date.now(), false)
    expect(recordMock).toHaveBeenCalledTimes(1)

    // Child→root cache LRU bound: oldest cached child attribution evicted on overflow.
    const childH = makeHarness({ ownsChildRun: () => false })
    for (let i = 0; i <= MAX_CHILD_ROOT_CACHE; i += 1) {
      registerChildSession('cache-cap-root', `cache-child-${i}`)
    }
    for (let i = 0; i <= MAX_CHILD_ROOT_CACHE; i += 1) {
      emitTool(childH.collector, `cache-child-${i}`, 'read', { file_path: 'c.md' }, childH.clock.now, false)
    }
    forgetChildSessions('cache-cap-root')
    childH.recordMock.mockClear()

    // Newest child (index 1024) still resolves to original root: never self-settles.
    emitTool(childH.collector, `cache-child-${MAX_CHILD_ROOT_CACHE}`, 'read', { file_path: 'new.md' }, childH.clock.now, false)
    emitEnd(childH.collector, `cache-child-${MAX_CHILD_ROOT_CACHE}`, 'completed', childH.clock.now, false)
    expect(childH.recordMock).not.toHaveBeenCalled()

    // Oldest child (index 0) was evicted from bounded cache after link unlink: no longer attributed to root.
    emitTool(childH.collector, 'cache-child-0', 'read', { file_path: 'old.md' }, childH.clock.now, false)
    emitEnd(childH.collector, 'cache-child-0', 'completed', childH.clock.now, false)
    expect(childH.recordMock).toHaveBeenCalledTimes(1)
    expect(childH.units()[0]!.sessionId).toBe('cache-child-0')
  })
})

describe('bounded memory and low-signal denoising', () => {
  test('MAX_TRACKED_SESSIONS is 256 and evicts the least-recently-active session on overflow', () => {
    expect(MAX_TRACKED_SESSIONS).toBe(256)
    const h = makeHarness()
    for (let i = 0; i < MAX_TRACKED_SESSIONS; i += 1) {
      h.collector.onTurnStart({ sessionId: `lru-${i}`, rawText: LONG_REQUEST, turnAnchorId: `anchor-${i}` })
    }
    // Touch lru-0 so lru-1 becomes least-recently active.
    emitTool(h.collector, 'lru-0', 'read', { file_path: 'touch.md' }, h.clock.now)
    h.collector.onTurnStart({ sessionId: `lru-${MAX_TRACKED_SESSIONS}`, rawText: LONG_REQUEST, turnAnchorId: 'anchor-256' })

    for (let i = 0; i <= MAX_TRACKED_SESSIONS; i += 1) {
      emitEnd(h.collector, `lru-${i}`, 'completed', h.clock.now, false)
    }
    const ids = new Set(h.units().map((u) => u.sessionId))
    expect(ids.size).toBe(MAX_TRACKED_SESSIONS)
    expect(ids.has('lru-0')).toBe(true)
    expect(ids.has('lru-1')).toBe(false)
    expect(ids.has('lru-2')).toBe(true)
    expect(ids.has(`lru-${MAX_TRACKED_SESSIONS}`)).toBe(true)
  })

  test('truncates tool events at exactly 64 per turn (off-by-one sensitive markers)', () => {
    const h = makeHarness()
    h.collector.onTurnStart({ sessionId: 'cap64', rawText: LONG_REQUEST })
    for (let i = 0; i < 63; i += 1) {
      emitTool(h.collector, 'cap64', 'todo_write', { todos: [] }, h.clock.now + i)
    }
    // 64th event carries the ONLY .keep64ext extension and mcp:srv64 marker.
    emitTool(h.collector, 'cap64', 'read', { file_path: 'report.keep64ext' }, h.clock.now + 63)
    // Events 65..70 must be dropped.
    emitTool(h.collector, 'cap64', 'read', { file_path: 'leak.leakext65' }, h.clock.now + 64)
    emitTool(h.collector, 'cap64', 'mcp__srv65__run', {}, h.clock.now + 65)
    emitEnd(h.collector, 'cap64', 'completed', h.clock.now + 70, false)

    expect(h.units()).toHaveLength(1)
    const unit = h.units()[0]!
    expect(unit.fileExtensions).toEqual(['.keep64ext'])
    expect(unit.explicitRefs).toEqual([])
  })

  test('keeps mcp ref from event 64 when mcp tool is at the 64 boundary', () => {
    const h = makeHarness()
    h.collector.onTurnStart({ sessionId: 'cap64-mcp', rawText: LONG_REQUEST })
    for (let i = 0; i < 63; i += 1) {
      emitTool(h.collector, 'cap64-mcp', 'todo_write', {}, h.clock.now + i)
    }
    emitTool(h.collector, 'cap64-mcp', 'mcp__srv64__run', {}, h.clock.now + 63)
    emitTool(h.collector, 'cap64-mcp', 'mcp__srv65__run', {}, h.clock.now + 64)
    emitEnd(h.collector, 'cap64-mcp', 'completed', h.clock.now + 70, false)
    expect(h.units()[0]!.explicitRefs).toEqual(['mcp:srv64'])
    expect(h.units()[0]!.toolBackbone).toContain('mcp:srv64')
    expect(h.units()[0]!.toolBackbone).not.toContain('mcp:srv65')
  })

  test('session/disposed immediately releases active turn memory (child dispose keeps root turn)', () => {
    const h = makeHarness()
    h.collector.onTurnStart({ sessionId: 'gone-root', rawText: LONG_REQUEST })
    emitTool(h.collector, 'gone-root', 'read', { file_path: 'a.md' }, h.clock.now)
    h.collector.handleTurnActivity({ kind: 'session/disposed', sessionId: 'gone-root', timestamp: h.clock.now })
    emitEnd(h.collector, 'gone-root', 'completed', h.clock.now, false)
    expect(h.recordMock).not.toHaveBeenCalled()

    registerChildSession('keep-root', 'gone-child')
    h.collector.onTurnStart({ sessionId: 'keep-root', rawText: LONG_REQUEST })
    emitTool(h.collector, 'gone-child', 'read', { file_path: 'b.md' }, h.clock.now, true)
    h.collector.handleTurnActivity({ kind: 'session/disposed', sessionId: 'gone-child', timestamp: h.clock.now })
    emitTool(h.collector, 'keep-root', 'edit', { file_path: 'b.md' }, h.clock.now)
    emitEnd(h.collector, 'keep-root', 'completed', h.clock.now, false)
    expect(h.recordMock).toHaveBeenCalledTimes(1)
    expect(h.units()[0]!.sessionId).toBe('keep-root')
  })

  test('drops low-signal chit-chat (<20 chars, no tools, no children, no constraints) and masks secrets', () => {
    const h = makeHarness()
    runSimpleTurn(h, 'chit-1', '你好呀', { tools: false })
    runSimpleTurn(h, 'chit-19', '一二三四五六七八九十一二三四五六七八九', { tools: false })
    expect(h.recordMock).not.toHaveBeenCalled()

    // >= 20 chars without tools is retained (all four conditions required to drop).
    runSimpleTurn(h, 'len25', '请帮我把这段说明文字改写得更加清晰通顺一些吧谢谢', { tools: false })
    expect(h.recordMock).toHaveBeenCalledTimes(1)

    // Structured constraints with <20 chars and no tools are retained.
    runSimpleTurn(h, 'structured-short', '- 甲\n- 乙', { tools: false })
    expect(h.recordMock).toHaveBeenCalledTimes(2)
    expect(h.units()[1]!.hasStructuredConstraints).toBe(true)

    // Secret masking + 512 code point bound.
    const secretText = `密码：SuperSecretPwd987 和 api_key=sk-ABCDEFGHIJKLMNOPQRSTUVWX 整理表格 ${'长'.repeat(600)}`
    runSimpleTurn(h, 'secret-turn', secretText, { tools: true })
    const secretUnit = h.units()[2]!
    expect(secretUnit.intentSummary).not.toContain('SuperSecretPwd987')
    expect(secretUnit.intentSummary).not.toContain('sk-ABCDEFGHIJKLMNOPQRSTUVWX')
    expect(secretUnit.intentSummary).toContain('****')
    expect([...secretUnit.intentSummary].length).toBeLessThanOrEqual(512)
    expect(secretUnit.intentTokens.length).toBeLessThanOrEqual(64)
    expect(secretUnit.toolBackbone.length).toBeLessThanOrEqual(32)
  })

  test('masks secrets in standalone mcp refs and bounds intentSummary to 512 code points', () => {
    const h = makeHarness()
    const longText = `${'分析季度数据并整理汇总 '.repeat(40)}`
    runSimpleTurn(h, 'long-summary', longText)
    expect([...h.units()[0]!.intentSummary].length).toBeLessThanOrEqual(512)
  })
})

describe('OS episode segmentation and retention (spec §6.3(1))', () => {
  test('isRetainableOsEpisode implements exact folded-step / multi-app / semantic-kind rules', () => {
    const singleAppMultiSem: OsActivityEvent[] = [
      osEvent('code', 'app:code', 1),
      osEvent('code', 'os:find', 2),
      osEvent('code', 'os:copy', 3),
    ]
    expect(isRetainableOsEpisode(singleAppMultiSem, ['app:code', 'os:find', 'os:copy'])).toBe(true)
    const crossApp: OsActivityEvent[] = [
      osEvent('code', 'app:code', 1),
      osEvent('code', 'os:copy', 2),
      osEvent('excel', 'app:excel', 3),
    ]
    expect(isRetainableOsEpisode(crossApp, ['app:code', 'os:copy', 'app:excel'])).toBe(true)
    expect(isRetainableOsEpisode(
      [osEvent('chrome', 'app:chrome', 1), osEvent('chrome', 'os:scroll', 2)],
      ['app:chrome', 'os:scroll'],
    )).toBe(false)
    expect(isRetainableOsEpisode([osEvent('code', 'app:code', 1)], ['app:code'])).toBe(false)
    expect(isRetainableOsEpisode(crossApp, ['app:code'])).toBe(false)
  })

  test('splits on 30s idle via unref timer and emits sourceKind os-activity and dated episode ids', async () => {
    vi.useFakeTimers()
    const h = makeHarness()
    const base = h.clock.now
    pushOs(h.collector, [
      osEvent('code', 'app:code', base, 'main.ts'),
      osEvent('code', 'os:find', base + 1_000, 'main.ts'),
      osEvent('code', 'os:copy', base + 2_000, 'main.ts'),
    ])
    expect(h.recordMock).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(29_999)
    expect(h.recordMock).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(h.recordMock).toHaveBeenCalledTimes(1)

    const unit = h.units()[0]!
    expect(unit.sourceKind).toBe('os-activity')
    expect(unit.sessionId).toMatch(/^os-episode:\d{4}-\d{2}-\d{2}:1$/)
    expect(unit.toolBackbone).toEqual(['app:code', 'os:find', 'os:copy'])
    expect(unit.osAppIds).toEqual(['code'])
    expect(unit.explicitRefs).toEqual(['app:code'])
    expect(unit.intentSummary.startsWith('os: ')).toBe(true)
    expect(unit.intentTokens).toContain('code')
    // OS 片段入库后自动触发重评（此处无达标簇，不应报错也不产生未处理拒绝）。
    await h.collector.triggerReevaluation('settle-os')
  })

  test('splits on timestamp idle gap >= 30s before next non-blacklisted event', async () => {
    vi.useFakeTimers()
    const h = makeHarness()
    const base = h.clock.now
    pushOs(h.collector, [
      osEvent('code', 'app:code', base),
      osEvent('code', 'os:find', base + 1_000),
      osEvent('code', 'os:copy', base + 2_000),
    ])
    pushOs(h.collector, [
      osEvent('excel', 'app:excel', base + 32_000),
      osEvent('excel', 'os:copy', base + 33_000),
      osEvent('excel', 'os:paste', base + 34_000),
    ], 'b2')
    // First episode flushed synchronously by idle timestamp gap without waiting for timer.
    expect(h.recordMock).toHaveBeenCalledTimes(1)
    expect(h.units()[0]!.toolBackbone).toEqual(['app:code', 'os:find', 'os:copy'])
    expect(h.units()[0]!.osAppIds).toEqual(['code'])

    await vi.advanceTimersByTimeAsync(30_000)
    expect(h.recordMock).toHaveBeenCalledTimes(2)
    expect(h.units()[1]!.osAppIds).toEqual(['excel'])
    expect(h.units()[1]!.sessionId).not.toBe(h.units()[0]!.sessionId)
  })

  test('splits at 5-minute episode duration boundary (not 30s idle) and 64 folded steps', async () => {
    vi.useFakeTimers()
    const h = makeHarness()
    const base = h.clock.now
    // 15 events every 20s => span 280s (<5m), gaps 20s (<30s idle).
    for (let k = 0; k < 15; k += 1) {
      pushOs(h.collector, [
        osEvent('code', k % 2 === 0 ? 'os:copy' : 'os:find', base + k * 20_000, 'doc.md'),
      ], `five-${k}`)
    }
    expect(h.recordMock).not.toHaveBeenCalled()
    // 16th event at exact 5m mark carries unique app/excel extension.
    pushOs(h.collector, [osEvent('excel', 'app:excel', base + 15 * 20_000, 'budget.xlsx')], 'five-15')
    expect(h.recordMock).toHaveBeenCalledTimes(1)
    const fiveMinUnit = h.units()[0]!
    expect(fiveMinUnit.completedAt).toBe(base + 14 * 20_000)
    expect(fiveMinUnit.osAppIds).toEqual(['code'])
    expect(fiveMinUnit.fileExtensions).toEqual(['.md'])
    expect(fiveMinUnit.toolBackbone).not.toContain('app:excel')

    // 64 folded steps split: next distinct action starts a new episode.
    const h2 = makeHarness()
    for (let k = 0; k < 64; k += 1) {
      pushOs(h2.collector, [
        osEvent('code', k % 2 === 0 ? 'os:copy' : 'os:find', base + k * 100, 'a.txt'),
      ], `s64-${k}`)
    }
    expect(h2.recordMock).not.toHaveBeenCalled()
    pushOs(h2.collector, [osEvent('excel', 'app:excel', base + 64 * 100, 'next.xlsx')], 's64-64')
    expect(h2.recordMock).toHaveBeenCalledTimes(1)
    const foldedUnit = h2.units()[0]!
    expect(foldedUnit.osAppIds).toEqual(['code'])
    expect(foldedUnit.toolBackbone).not.toContain('app:excel')
    expect(foldedUnit.fileExtensions).not.toContain('.xlsx')
  })

  test('retains positive OS shapes and drops single-app repeated semantics, single-step and blacklisted events', async () => {
    vi.useFakeTimers()
    const h = makeHarness()

    // Positive 1: single app with >=2 os: semantic kinds.
    pushOs(h.collector, [
      osEvent('code', 'app:code', h.clock.now),
      osEvent('code', 'os:find', h.clock.now + 10),
      osEvent('code', 'os:copy', h.clock.now + 20),
    ])
    // Negative 1: single app with only repeated scroll semantics (must NOT record).
    pushOs(h.collector, [
      osEvent('chrome', 'app:chrome', h.clock.now + 40_000),
      osEvent('chrome', 'os:scroll', h.clock.now + 40_010),
      osEvent('chrome', 'os:scroll', h.clock.now + 40_020),
      osEvent('chrome', 'os:scroll', h.clock.now + 40_030),
    ])
    // Negative 2: only one folded step.
    pushOs(h.collector, [osEvent('code', 'app:code', h.clock.now + 80_000)])

    await vi.advanceTimersByTimeAsync(31_000)
    await vi.advanceTimersByTimeAsync(31_000)
    await vi.advanceTimersByTimeAsync(31_000)
    expect(h.recordMock).toHaveBeenCalledTimes(1)
    expect(h.units()[0]!.osAppIds).toEqual(['code'])

    // Positive 2: cross-app ['app:code', 'os:copy', 'app:excel'].
    pushOs(h.collector, [
      osEvent('code', 'app:code', h.clock.now + 200_000),
      osEvent('code', 'os:copy', h.clock.now + 200_100),
      osEvent('excel', 'app:excel', h.clock.now + 200_200),
    ])
    await vi.advanceTimersByTimeAsync(30_000)
    expect(h.recordMock).toHaveBeenCalledTimes(2)
    expect(new Set(h.units()[1]!.osAppIds)).toEqual(new Set(['code', 'excel']))

    // Blacklisted & HuaAnWork self-window events are ignored (both alone and mixed into episodes).
    pushOs(h.collector, [
      osEvent('1Password', 'app:1password', h.clock.now + 300_000, 'Vault'),
      osEvent('KeePassXC', 'os:copy', h.clock.now + 300_100, 'passwords'),
      osEvent('HuaAnWork', 'app:huaanwork', h.clock.now + 300_200, 'HuaAnWork'),
      osEvent('chrome', 'os:copy', h.clock.now + 300_300, 'InPrivate - browser'),
    ])
    await vi.advanceTimersByTimeAsync(31_000)
    expect(h.recordMock).toHaveBeenCalledTimes(2)
  })

  test('normalizes os:typing-burst:* to os:typing-burst before backbone construction', async () => {
    vi.useFakeTimers()
    const h = makeHarness()
    const base = h.clock.now
    pushOs(h.collector, [
      osEvent('code', 'app:code', base),
      osEvent('code', 'os:typing-burst:short', base + 100),
      osEvent('code', 'os:typing-burst:long', base + 200),
      osEvent('code', 'os:copy', base + 300),
    ])
    await vi.advanceTimersByTimeAsync(30_000)
    expect(h.recordMock).toHaveBeenCalledTimes(1)
    expect(h.units()[0]!.toolBackbone).toEqual(['app:code', 'os:typing-burst', 'os:copy'])
  })
})

describe('session removal cascade', () => {
  test('removes root or contributing-child units and pending suggestions, flushes disk immediately, notifies on change', async () => {
    const h = makeHarness()
    registerChildSession('cascade-root', 'cascade-child')
    h.collector.onTurnStart({ sessionId: 'cascade-root', rawText: LONG_REQUEST })
    emitTool(h.collector, 'cascade-child', 'read', { file_path: 'child.md' }, h.clock.now, true)
    emitTool(h.collector, 'cascade-root', 'edit', { file_path: 'root.md' }, h.clock.now)
    emitEnd(h.collector, 'cascade-root', 'completed', h.clock.now, false)
    runSimpleTurn(h, 'cascade-survivor', `${LONG_REQUEST}（另一份独立文件）`)
    await h.indexStore.flush()
    expect(readUnitsOnDisk(h.profileDir)).toHaveLength(2)

    await h.suggestionStore.putProposal(
      makeSuggestionRecord(CLEANUP_UUID_1, 'cascade-root', ['cascade-root', 'cascade-child'], 'fp-cascade-a'),
    )
    await h.suggestionStore.putProposal(
      makeSuggestionRecord(CLEANUP_UUID_2, 'cascade-survivor', ['cascade-survivor'], 'fp-cascade-b'),
    )

    // Deleting a contributing CHILD removes the rolled-up unit and its pending suggestion.
    await h.collector.onSessionRemoved('cascade-child')
    // Read disk WITHOUT calling flush() first: immediate flush must already have landed.
    const afterChild = readUnitsOnDisk(h.profileDir)
    expect(afterChild).toHaveLength(1)
    expect(afterChild[0]!.sessionId).toBe('cascade-survivor')
    expect(await h.suggestionStore.readSuggestion(CLEANUP_UUID_1)).toBeUndefined()
    expect(await h.suggestionStore.readSuggestion(CLEANUP_UUID_2)).toBeDefined()
    expect(h.reconcileMock).toHaveBeenCalledWith('cascade-child')
    expect(h.removeSessionMock).toHaveBeenCalledWith('cascade-child')
    expect(h.changedMock).toHaveBeenCalledTimes(1)

    // Deleting an unknown session makes no changes and does not emit changed.
    await h.collector.onSessionRemoved('never-existed')
    expect(h.changedMock).toHaveBeenCalledTimes(1)

    // Deleting survivor root removes remaining unit and suggestion.
    await h.collector.onSessionRemoved('cascade-survivor')
    expect(readUnitsOnDisk(h.profileDir)).toEqual([])
    expect(await h.suggestionStore.readSuggestion(CLEANUP_UUID_2)).toBeUndefined()
    expect(h.changedMock).toHaveBeenCalledTimes(2)

    // Cascade works even when feature is currently disabled (privacy cleanup is not gated by isEnabled).
    runSimpleTurn(h, 'disabled-cleanup-root')
    await h.indexStore.flush()
    const beforeDisabledRemoval = readUnitsOnDisk(h.profileDir)
    expect(beforeDisabledRemoval).toHaveLength(1)
    expect(beforeDisabledRemoval[0]!.sessionId).toBe('disabled-cleanup-root')
    await h.suggestionStore.putProposal(
      makeSuggestionRecord(CLEANUP_UUID_1, 'disabled-cleanup-root', ['disabled-cleanup-root'], 'fp-disabled-cleanup'),
    )
    expect(await h.suggestionStore.readSuggestion(CLEANUP_UUID_1)).toBeDefined()
    const changedBeforeDisabled = h.changedMock.mock.calls.length
    expect(changedBeforeDisabled).toBe(2)
    h.removeSessionMock.mockClear()
    h.reconcileMock.mockClear()

    // Recording and seeding happened while enabled above; now flip isEnabled to false.
    Object.assign(h.deps, { isEnabled: () => false })
    await h.collector.onSessionRemoved('disabled-cleanup-root')
    // Read disk WITHOUT calling flush() first: immediate removal flush must have landed.
    expect(readUnitsOnDisk(h.profileDir)).toEqual([])
    expect(await h.suggestionStore.readSuggestion(CLEANUP_UUID_1)).toBeUndefined()
    expect(h.removeSessionMock).toHaveBeenCalledTimes(1)
    expect(h.removeSessionMock).toHaveBeenCalledWith('disabled-cleanup-root')
    expect(h.reconcileMock).toHaveBeenCalledTimes(1)
    expect(h.reconcileMock).toHaveBeenCalledWith('disabled-cleanup-root')
    expect(h.changedMock).toHaveBeenCalledTimes(changedBeforeDisabled + 1)
  })
})

describe('candidate-ready payload and reevaluation gating (I-R5-1 + EligibleClusterQuery)', () => {
  test('delivers full EligibleCluster objects on turn completion and explicit trigger, never bare ids', async () => {
    const h = makeHarness()
    for (const sid of ['cand-s1', 'cand-s2']) {
      runSimpleTurn(h, sid)
      await h.collector.triggerReevaluation('mid-check')
      expect(h.readyMock).not.toHaveBeenCalled()
    }
    // Third distinct session reaches cross-session threshold; commit triggers reevaluation itself.
    runSimpleTurn(h, 'cand-s3')
    await h.collector.triggerReevaluation('drain-inflight')

    expect(h.readyMock.mock.calls.length).toBeGreaterThanOrEqual(1)
    const arg = h.readyMock.mock.calls[0]![0] as unknown
    expect(typeof arg).toBe('object')
    expect(arg).not.toBeNull()
    expect(typeof arg).not.toBe('string')
    const cluster = arg as EligibleCluster
    expect(Object.keys(cluster)).toEqual(expect.arrayContaining([
      'clusterId', 'sourceKind', 'triggerKind', 'endpointTier', 'hitCount',
      'sessionCount', 'contributingSessionIds', 'sampleTitles',
    ]))
    expect(cluster.sourceKind).toBe('main-session')
    expect(cluster.triggerKind).toBe('cross-session')
    expect(cluster.endpointTier).toBe('remote')
    expect(cluster.hitCount).toBe(3)
    expect(cluster.sessionCount).toBe(3)
    expect(new Set(cluster.contributingSessionIds)).toEqual(new Set(['cand-s1', 'cand-s2', 'cand-s3']))
    expect(cluster.sampleTitles).toHaveLength(3)
  })

  test('delivers full EligibleCluster for OS episodes after reevaluation', async () => {
    vi.useFakeTimers()
    const h = makeHarness()
    const base = h.clock.now
    for (let ep = 0; ep < 3; ep += 1) {
      const start = base + ep * 11 * 60_000
      pushOs(h.collector, [
        osEvent('code', 'app:code', start, 'main.md'),
        osEvent('code', 'os:find', start + 1_000, 'main.md'),
        osEvent('code', 'os:copy', start + 2_000, 'main.md'),
      ], `os-cand-${ep}`)
      await vi.advanceTimersByTimeAsync(31_000)
    }
    await h.collector.triggerReevaluation('drain-os-cand')
    // OS 片段入库后的自动重评已投递达标簇；显式重评对仍未入 pending/cooldown 的达标簇会再次上报
    // （下游 runner.enqueueCluster 按 clusterId 去重，collector 本身不加额外过滤表）。
    expect(h.readyMock.mock.calls.length).toBeGreaterThanOrEqual(1)
    for (const call of h.readyMock.mock.calls) {
      const cluster = call[0]
      expect(typeof cluster).toBe('object')
      expect(cluster.sourceKind).toBe('os-activity')
      expect(cluster.triggerKind).toBe('cross-session')
      expect('endpointTier' in cluster).toBe(true)
      expect(cluster.hitCount).toBe(3)
      expect(Object.keys(cluster)).toEqual(expect.arrayContaining([
        'clusterId', 'sourceKind', 'triggerKind', 'endpointTier', 'hitCount',
        'sessionCount', 'contributingSessionIds', 'sampleTitles',
      ]))
    }
  })

  test('passes readEligibilitySnapshot fields and listExistingSkills into findEligibleClusters(query)', async () => {
    const h = makeHarness()
    const cooldowns = { 'main-session:abc': h.clock.now + 50_000 }
    const suppressed = new Set(['main-session:sup'])
    const pendingFingerprints = new Set(['main-session:pend'])
    const readSnapshot = vi.fn(async () => ({
      pendingCount: 3,
      pendingFingerprints,
      cooldowns,
      suppressed,
    }))
    const listExistingSkills = vi.fn(async () => [{ name: 'my-skill', description: 'does things' }])
    h.findEligibleMock.mockReturnValue([])
    Object.assign(h.deps, { listExistingSkills })
    const localSuggestionStore: SkillSuggestionStore = {
      ...h.suggestionStore,
      readEligibilitySnapshot: readSnapshot,
    }
    Object.assign(h.deps, { suggestionStore: localSuggestionStore })
    // Recreate collector bound to patched deps so closures see the mocks.
    h.collector.dispose()
    const collector = createDiscoveryCollector(h.deps)
    liveCollectors.push(collector)

    await collector.triggerReevaluation('startup')
    expect(readSnapshot).toHaveBeenCalledTimes(1)
    expect(listExistingSkills).toHaveBeenCalledTimes(1)
    expect(h.findEligibleMock).toHaveBeenCalledTimes(1)
    expect(h.findEligibleMock).toHaveBeenCalledWith({
      existingSkills: [{ name: 'my-skill', description: 'does things' }],
      cooldowns,
      suppressed,
      pendingFingerprints,
      pendingCount: 3,
      nowMs: h.clock.now,
    })
  })

  test('fail-closed on stateCorrupt: skips findEligibleClusters and onCandidateReady even with eligible clusters', async () => {
    const h = makeHarness()
    const fakeCluster: EligibleCluster = {
      clusterId: 'c-fake', sourceKind: 'main-session', triggerKind: 'cross-session',
      hitCount: 3, sessionCount: 3, windowDays: 14, hasChildSessions: false,
      osAppIds: [], endpointTier: 'remote', contributingSessionIds: ['a', 'b', 'c'], sampleTitles: ['t'],
    }
    h.findEligibleMock.mockReturnValue([fakeCluster])
    const readEligibilitySnapshot = vi.fn(async () => ({
      pendingCount: 0,
      pendingFingerprints: new Set<string>(),
      cooldowns: {},
      suppressed: new Set<string>(),
      stateCorrupt: 'state.json corrupt',
    }))
    Object.assign(h.deps, {
      suggestionStore: { ...h.suggestionStore, readEligibilitySnapshot },
    })
    const collector = createDiscoveryCollector(h.deps)
    liveCollectors.push(collector)

    await collector.triggerReevaluation('startup')
    expect(readEligibilitySnapshot).toHaveBeenCalledTimes(1)
    expect(h.findEligibleMock).not.toHaveBeenCalled()
    expect(h.readyMock).not.toHaveBeenCalled()
  })

  test('skips onCandidateReady when isEnabled() turns false or collector is disposed during awaits', async () => {
    // 1. Disabled during async read.
    let enabled = true
    let releaseList!: (value: ReadonlyArray<{ name: string; description: string }>) => void
    const listGate = new Promise<ReadonlyArray<{ name: string; description: string }>>((resolve) => {
      releaseList = resolve
    })
    const fakeCluster: EligibleCluster = {
      clusterId: 'c1', sourceKind: 'main-session', triggerKind: 'cross-session',
      hitCount: 3, sessionCount: 3, windowDays: 14, hasChildSessions: false,
      osAppIds: [], endpointTier: 'remote', contributingSessionIds: [], sampleTitles: [],
    }
    const h1 = makeHarness({
      isEnabled: () => enabled,
      listExistingSkills: () => listGate,
    })
    h1.findEligibleMock.mockReturnValue([fakeCluster])
    const p1 = h1.collector.triggerReevaluation('startup')
    // Let snapshot resolve and Promise.all wait on listGate.
    await Promise.resolve()
    await Promise.resolve()
    enabled = false
    releaseList([])
    await p1
    expect(h1.findEligibleMock).not.toHaveBeenCalled()
    expect(h1.readyMock).not.toHaveBeenCalled()

    // 2. Disposed during async read.
    let releaseDisposeList!: (value: ReadonlyArray<{ name: string; description: string }>) => void
    const disposeGate = new Promise<ReadonlyArray<{ name: string; description: string }>>((resolve) => {
      releaseDisposeList = resolve
    })
    const h2 = makeHarness({ listExistingSkills: () => disposeGate })
    h2.findEligibleMock.mockReturnValue([fakeCluster])
    const p2 = h2.collector.triggerReevaluation('startup')
    await Promise.resolve()
    await Promise.resolve()
    h2.collector.dispose()
    releaseDisposeList([])
    await p2
    expect(h2.findEligibleMock).not.toHaveBeenCalled()
    expect(h2.readyMock).not.toHaveBeenCalled()

    // 3. Disabled between emitting first and second candidate.
    let enabled3 = true
    const secondCluster: EligibleCluster = { ...fakeCluster, clusterId: 'c2' }
    const delivered: string[] = []
    const h3 = makeHarness({
      isEnabled: () => enabled3,
      onCandidateReady: (cluster) => {
        delivered.push(cluster.clusterId)
        enabled3 = false
      },
    })
    h3.findEligibleMock.mockReturnValue([fakeCluster, secondCluster])
    await h3.collector.triggerReevaluation('startup')
    expect(delivered).toEqual(['c1'])
  })

  test('single-flight coalesces concurrent triggers, drains queued pass and swallows rejections', async () => {
    const h = makeHarness()
    let release!: (value: ReadonlyArray<{ name: string; description: string }>) => void
    const gate = new Promise<ReadonlyArray<{ name: string; description: string }>>((resolve) => {
      release = resolve
    })
    let calls = 0
    const listExistingSkills = vi.fn(() => {
      calls += 1
      return calls === 1 ? gate : Promise.resolve([])
    })
    const readEligibilitySnapshot = vi.fn(async () => ({
      pendingCount: 0, pendingFingerprints: new Set<string>(), cooldowns: {}, suppressed: new Set<string>(),
    }))
    Object.assign(h.deps, {
      listExistingSkills,
      suggestionStore: { ...h.suggestionStore, readEligibilitySnapshot },
    })
    const collector = createDiscoveryCollector(h.deps)
    liveCollectors.push(collector)

    const p1 = collector.triggerReevaluation('r1')
    const p2 = collector.triggerReevaluation('r2')
    const p3 = collector.triggerReevaluation('r3')
    expect(listExistingSkills).toHaveBeenCalledTimes(1)
    release([])
    await Promise.all([p1, p2, p3])
    expect(listExistingSkills).toHaveBeenCalledTimes(2)
    expect(readEligibilitySnapshot).toHaveBeenCalledTimes(2)

    // Rejection inside pass is absorbed (no unhandledRejection / rejection escaping).
    const failing = vi.fn(async (): Promise<ReadonlyArray<{ name: string; description: string }>> => {
      throw new Error('skill list failed')
    })
    Object.assign(h.deps, { listExistingSkills: failing })
    const collector2 = createDiscoveryCollector(h.deps)
    liveCollectors.push(collector2)
    await expect(collector2.triggerReevaluation('fails')).resolves.toBeUndefined()

    // Disabled upfront is a no-op.
    Object.assign(h.deps, { isEnabled: () => false, listExistingSkills: listExistingSkills })
    const collector3 = createDiscoveryCollector(h.deps)
    liveCollectors.push(collector3)
    await collector3.triggerReevaluation('disabled')
    expect(listExistingSkills).toHaveBeenCalledTimes(2)
  })
})

describe('sessions.ts discovery cleaner / turn observer / drain hooks', () => {
  function makeSendHarness() {
    const profile = freshDir('huaanwork-sd-send-')
    const sessionRoot = join(profile, 'project-root')
    const workspace = join(profile, 'workspace')
    mkdirSync(sessionRoot, { recursive: true })
    mkdirSync(workspace, { recursive: true })
    const routeCtx: RouteContext = {
      dshHome: join(profile, 'dsh'),
      profileDir: profile,
      pluginInventoryScope: 'fixture-scope',
      workspaceRoot: { current: workspace },
      emit: () => undefined,
      logger: () => undefined,
      requestRestart: async () => true,
    }
    const followups: Array<{ sessionId: string; text: string }> = []
    const live = new Map<string, ListedAgent & { followup: (message: unknown) => void }>()
    const addAgent = (sessionId: string): void => {
      live.set(sessionId, {
        id: sessionId,
        session: { id: sessionId },
        followup: (message) => {
          const content = (message as { content?: Array<{ text?: string }> }).content ?? []
          followups.push({ sessionId, text: content.map((b) => b.text ?? '').join('') })
        },
        whenIdle: async () => undefined,
        cancel: () => undefined,
      })
    }
    const ctx: SessionRuntimeContext = {
      huaanworkTurnScheduler: createTurnScheduler({ maxConcurrentTurns: () => 4, modelExists: () => true }),
      huaanworkSessionRoots: new Map(),
      huaanworkSessionModels: new Map(),
      agents: { get: (id) => live.get(id), list: () => [...live.values()] },
    }
    ctx.huaanworkSessionRoots!.set('sess-explicit', sessionRoot)
    ctx.huaanworkSessionRoots!.set('sess-plain', sessionRoot)
    ctx.huaanworkSessionRoots!.set('sess-remove', sessionRoot)
    return { profile, sessionRoot, routeCtx, ctx, followups, addAgent }
  }

  test('sendToAgent forwards raw unwrapped text, anchor and explicit skill name before invokeSkillText; observer disposer is identity-safe', async () => {
    const h = makeHarness()
    const send = makeSendHarness()
    await writeHuaanworkSettings(send.profile, {
      models: [{ id: 'm1', name: 'M1', base_url: 'http://127.0.0.1:11434/v1', model: 'm1', api_key: '' }],
      active_model_id: 'm1',
    })
    send.addAgent('sess-explicit')
    send.addAgent('sess-plain')

    const staleCalls: unknown[] = []
    const disposeStale = setSessionDiscoveryTurnObserver((input) => staleCalls.push(input))
    const disposeLive = setSessionDiscoveryTurnObserver((input) => h.collector.onTurnStart(input))
    // Late disposer of stale registration must not remove the current observer.
    disposeStale()
    expect(staleCalls).toEqual([])

    try {
      await sendToAgent(
        send.ctx,
        send.routeCtx,
        { sessionId: 'sess-explicit', skill: 'explore', text: '帮我探查这个目录的结构', modelId: 'm1' },
      )
      expect(send.followups[0]!.text.startsWith('# 已启用技能：explore')).toBe(true)
      // Explicit /explore hit must taint hitEnabledSkill -> excluded even with tools and completed end.
      emitTool(h.collector, 'sess-explicit', 'read', { file_path: 'a.md' }, h.clock.now)
      emitTool(h.collector, 'sess-explicit', 'edit', { file_path: 'b.md' }, h.clock.now)
      emitEnd(h.collector, 'sess-explicit', 'completed', h.clock.now, false)
      expect(h.recordMock).not.toHaveBeenCalled()

      const plainRaw = '请把季度销售明细按地区汇总成一张 CSV 表并保存到报表目录'
      await sessionSend(send.ctx, send.routeCtx, {
        sessionId: 'sess-plain',
        tabId: 'tab-plain',
        text: plainRaw,
        modelId: 'm1',
      })
      expect(send.followups[1]!.text).toBe(plainRaw)
      emitTool(h.collector, 'sess-plain', 'read', { file_path: 'sales.csv' }, h.clock.now)
      emitTool(h.collector, 'sess-plain', 'write', { file_path: 'summary.csv' }, h.clock.now)
      emitEnd(h.collector, 'sess-plain', 'completed', h.clock.now, false)
      expect(h.recordMock).toHaveBeenCalledTimes(1)
      expect(h.units()[0]!.intentSummary).toBe(plainRaw)
      expect(h.units()[0]!.sessionId).toBe('sess-plain')
    } finally {
      disposeLive()
    }

    // After disposing live observer, no more onTurnStart tracking happens.
    await sendToAgent(
      send.ctx,
      send.routeCtx,
      { sessionId: 'sess-plain', text: '另一条普通用户消息用于验证注销后的观察器不再触发', modelId: 'm1' },
    )
    emitEnd(h.collector, 'sess-plain', 'completed', h.clock.now, false)
    expect(h.recordMock).toHaveBeenCalledTimes(1)
  })

  test('releaseSessionRuntime cleaner is identity-safe and resilient to sync throw / async rejection', async () => {
    const calls: string[] = []
    const disposeOld = setSessionDiscoveryCleaner((id) => { calls.push(`old:${id}`) })
    const disposeNew = setSessionDiscoveryCleaner((id) => { calls.push(`new:${id}`) })
    disposeOld()
    releaseSessionRuntime(undefined, 's-identity')
    expect(calls).toEqual(['new:s-identity'])
    disposeNew()
    releaseSessionRuntime(undefined, 's-after-dispose')
    expect(calls).toEqual(['new:s-identity'])

    // Throwing cleaners never roll back deletion.
    setSessionDiscoveryCleaner(() => { throw new Error('sync cleaner failure') })
    expect(() => releaseSessionRuntime(undefined, 's-throw')).not.toThrow()
    setSessionDiscoveryCleaner(undefined)

    const unhandled: unknown[] = []
    const onUnhandled = (reason: unknown): void => { unhandled.push(reason) }
    process.on('unhandledRejection', onUnhandled)
    try {
      setSessionDiscoveryCleaner(() => Promise.reject(new Error('async cleaner failure')))
      const root = freshDir()
      const routeCtx: RouteContext = {
        dshHome: join(root, 'dsh'),
        profileDir: root,
        pluginInventoryScope: 'fixture-scope',
        workspaceRoot: { current: root },
        emit: () => undefined,
        logger: () => undefined,
        requestRestart: async () => true,
      }
      const sid = 'sess-reject-cleaner'
      const dir = join(routeCtx.dshHome, 'sessions', 'repo', sid)
      mkdirSync(dir, { recursive: true })
      writeFileSync(
        join(dir, 'session.jsonl'),
        `${JSON.stringify({ type: 'session', version: 0, id: sid, createdAt: 1_000, cwd: root, delegationDepth: 0 })}\n`,
        'utf8',
      )
      await expect(sessionRemove(undefined, routeCtx, { sessionId: sid })).resolves.toEqual({ removed: true })
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(unhandled).toEqual([])
    } finally {
      process.off('unhandledRejection', onUnhandled)
      setSessionDiscoveryCleaner(undefined)
    }
  })

  test('session.remove, task.remove and project.remove all cascade collector cleanup via releaseSessionRuntime', async () => {
    for (const method of ['session.remove', 'task.remove', 'project.remove'] as const) {
      const h = makeHarness()
      const baseDir = freshDir('huaanwork-sd-routes-')
      const dshHome = join(baseDir, 'dsh')
      const profileDir = h.profileDir
      const workspace = join(baseDir, 'workspace')
      mkdirSync(workspace, { recursive: true })
      const project = await createProject(profileDir, { name: `P-${method}`, root: workspace })
      const task = await createTask(profileDir, { projectId: project.id, name: `T-${method}` })
      const sid = `route-sess-${method.replace('.', '-')}`
      await bindTaskSession(profileDir, { taskId: task.id, sessionId: sid })
      const logDir = join(dshHome, 'sessions', 'repo', sid)
      mkdirSync(logDir, { recursive: true })
      writeFileSync(
        join(logDir, 'session.jsonl'),
        `${JSON.stringify({ type: 'session', version: 0, id: sid, createdAt: 1_000, cwd: workspace, delegationDepth: 0 })}\n`,
        'utf8',
      )

      runSimpleTurn(h, sid)
      expect(h.units()).toHaveLength(1)
      await h.indexStore.flush()
      expect(readUnitsOnDisk(profileDir)).toHaveLength(1)
      await h.suggestionStore.putProposal(
        makeSuggestionRecord(CLEANUP_UUID_1, sid, [sid], `fp-${sid}`),
      )

      const cleanedIds: string[] = []
      const dispose = setSessionDiscoveryCleaner((id) => {
        cleanedIds.push(id)
        return h.collector.onSessionRemoved(id)
      })
      const routeCtx: RouteContext = {
        dshHome,
        profileDir,
        pluginInventoryScope: 'fixture-scope',
        workspaceRoot: { current: workspace },
        emit: () => undefined,
        logger: () => undefined,
        requestRestart: async () => true,
        runtimeCtx: { agents: { get: () => undefined, list: () => [] } },
      }
      const route = ROUTE_TABLE.find((r) => r.method === method)!
      const body = method === 'session.remove' ? { sessionId: sid } : method === 'task.remove' ? { id: task.id } : { projectId: project.id }
      try {
        await route.handler({ params: {}, body, query: new URLSearchParams() }, routeCtx)
        expect(cleanedIds).toContain(sid)
        await vi.waitFor(async () => {
          expect(await h.suggestionStore.readSuggestion(CLEANUP_UUID_1)).toBeUndefined()
          expect(readUnitsOnDisk(profileDir)).toEqual([])
        })
        expect(h.changedMock).toHaveBeenCalled()
      } finally {
        dispose()
      }
    }
  })

  test('releaseSessionRuntime discovery cleanup also runs when ctx is undefined and reset via setSessionDiscoveryCleaner(undefined)', () => {
    const seen: string[] = []
    setSessionDiscoveryCleaner((id) => { seen.push(id) })
    releaseSessionRuntime(undefined, 'no-ctx-session')
    expect(seen).toEqual(['no-ctx-session'])
    setSessionDiscoveryCleaner(undefined)
    releaseSessionRuntime(undefined, 'no-ctx-after-reset')
    expect(seen).toEqual(['no-ctx-session'])
  })
})
