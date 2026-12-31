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
import type { SubagentRunPhase } from '../../src/client-huaanwork/rpc-types.ts'
import { createSubagentRunRegistry, type SubagentRunRegistry } from '../../src/huaanwork-host/subagent-runs.ts'
import { createTurnAnchorStore, type TurnAnchorStore } from '../../src/huaanwork-host/turn-anchors.ts'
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

  test('resolveEndpointTier exception fails closed to local-lan (never remote)', () => {
    const h = makeHarness({
      resolveEndpointTier: () => {
        throw new Error('endpoint resolver exploded')
      },
    })
    runSimpleTurn(h, 'throwing-root')
    expect(h.recordMock).toHaveBeenCalledTimes(1)
    expect(h.units()[0]!.endpointTier).toBe('local-lan')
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

  test('localized app IDs stay distinct non-app IDs in OS units without app:- backbone', async () => {
    vi.useFakeTimers()
    const h = makeHarness()
    const base = h.clock.now
    const idA = 'app-65d1c37c27e5'
    const idB = 'app-890e0d58781d'
    pushOs(h.collector, [
      osEvent(idA, `app:${idA}`, base, '季度报告.txt'),
      osEvent(idA, 'os:copy', base + 1, '季度报告.txt'),
      osEvent(idB, `app:${idB}`, base + 2, '备忘录.txt'),
    ])
    await vi.advanceTimersByTimeAsync(30_001)
    expect(h.recordMock).toHaveBeenCalledTimes(1)
    const unit = h.units()[0]!
    expect(unit.osAppIds).toEqual([idA, idB])
    expect(unit.toolBackbone).toEqual([`app:${idA}`, 'os:copy', `app:${idB}`])
    expect(unit.toolBackbone).not.toContain('app:-')
    expect(unit.toolBackbone).not.toContain('app:app')
    expect(unit.explicitRefs).toEqual([`app:${idA}`, `app:${idB}`])
    expect(JSON.stringify(unit)).not.toContain('app:-')
  })

  test('drops malformed OS IPC batch items without throwing before sort/trim/blacklist and keeps valid events', async () => {
    vi.useFakeTimers()
    const h = makeHarness()
    const base = h.clock.now
    const malformed: unknown[] = [
      null,
      undefined,
      42,
      'string-item',
      [],
      { timestamp: Number.NaN, appId: 'code', windowTitle: 't', action: 'os:copy' },
      { timestamp: Number.POSITIVE_INFINITY, appId: 'code', windowTitle: 't', action: 'os:copy' },
      { timestamp: base + 1, appId: 123, windowTitle: 't', action: 'os:copy' },
      { timestamp: base + 2, appId: 'code', windowTitle: null, action: 'os:copy' },
      { timestamp: base + 3, appId: 'code', windowTitle: 't', action: { bad: true } },
      { timestamp: base + 4, appId: 'code', windowTitle: 't' },
      { timestamp: base + 5, appId: 'code', windowTitle: 't', action: '' },
    ]
    const validOutOfOrder = [
      osEvent('code', 'os:find', base + 2),
      osEvent('code', 'app:code', base),
      osEvent('code', 'os:copy', base + 1),
    ]
    expect(() =>
      h.collector.onOsActivityBatch({
        batchId: 'malformed-mixed',
        sentAt: base,
        events: [...malformed, ...validOutOfOrder] as unknown as OsActivityEvent[],
      }),
    ).not.toThrow()
    // 非数组/缺失 events 的畸形 IPC 载荷同样静默拒绝。
    expect(() =>
      h.collector.onOsActivityBatch({ batchId: 'bad-null', sentAt: base, events: null as unknown as OsActivityEvent[] }),
    ).not.toThrow()
    expect(() =>
      h.collector.onOsActivityBatch({
        batchId: 'bad-object',
        sentAt: base,
        events: { length: 1 } as unknown as OsActivityEvent[],
      }),
    ).not.toThrow()
    expect(h.recordMock).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(30_000)
    expect(h.recordMock).toHaveBeenCalledTimes(1)
    const unit = h.units()[0]!
    expect(unit.toolBackbone).toEqual(['app:code', 'os:copy', 'os:find'])
    expect(unit.osAppIds).toEqual(['code'])
    expect(unit.intentSummary).toBe('os: code(document.md)')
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
        await vi.waitFor(() => expect(h.changedMock).toHaveBeenCalled())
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

// ============================================================================
// Task 13B：@agent / 专家团逻辑协作按根会话上卷（真实 SubagentRunRegistry + TurnAnchorStore）
// ============================================================================

const NON_TERMINAL_RUN_PHASES: ReadonlySet<SubagentRunPhase> = new Set([
  'starting',
  'reasoning',
  'generating',
  'tool',
  'finalizing',
  'stopping',
])

function hasActiveRunsInRegistry(runs: SubagentRunRegistry, rootSessionId: string): boolean {
  return runs.snapshot(rootSessionId).runs.some((run) => NON_TERMINAL_RUN_PHASES.has(run.phase))
}

function anchorUserMessage(id: string, kind = 'user'): { role: string; id: string; source: { kind: string } } {
  return { role: 'user', id, source: { kind } }
}

function noteUserTurnAnchor(anchors: TurnAnchorStore, sessionId: string, anchorId: string): void {
  anchors.register({ sessionId, clientMessageId: anchorId, origin: 'advanced' })
  anchors.notePreStep(sessionId, [anchorUserMessage(anchorId)], new Date().toISOString())
}

function emitAgentError(
  collector: DiscoveryCollector,
  sessionId: string,
  message: string,
  timestamp: number,
  isChild: boolean,
): void {
  collector.handleTurnActivity({ kind: 'agent/error', sessionId, message, isChild, timestamp })
}

function makeRegistryDrivenHarness(options: {
  tiers?: ReadonlyMap<string, 'local-lan' | 'remote'>
  overrides?: Partial<DiscoveryCollectorDeps>
} = {}): Harness & { runs: SubagentRunRegistry; anchors: TurnAnchorStore } {
  const runs = createSubagentRunRegistry({ emit: () => undefined, activityFlushMs: 0 })
  const anchors = createTurnAnchorStore()
  const tiers = options.tiers
  const h = makeHarness({
    ownsChildRun: (id) => runs.ownsChild(id),
    hasActiveChildRuns: (rootId) => hasActiveRunsInRegistry(runs, rootId),
    currentTurnAnchorId: (sessionId) => anchors.current(sessionId)?.clientMessageId,
    ...(tiers !== undefined ? { resolveEndpointTier: (id: string) => tiers.get(id) ?? 'remote' } : {}),
    ...(options.overrides ?? {}),
  })
  return { ...h, runs, anchors }
}

function beginBoundChildRun(
  runs: SubagentRunRegistry,
  rootId: string,
  childId: string,
  anchorId?: string,
): string {
  const runId = runs.begin({
    parentSessionId: rootId,
    kind: 'legacy',
    label: '@researcher',
    ...(anchorId !== undefined ? { clientMessageId: anchorId } : {}),
  })
  runs.reserveChild(runId, childId)
  registerChildSession(rootId, childId)
  return runId
}

describe('logical collaboration rollup across subagent continuations (Task 13B)', () => {
  const COLLAB_PROMPT =
    '请调用 @fund-reviewer 深入核查这份季度基金报告的合规条款与附表数据一致性，汇总全部子代理结论后输出 Markdown 审查报告'

  test('Task 13 two-stage timeline: defers root turn 1 and commits one complete unit on turn 2', async () => {
    const tiers = new Map<string, 'local-lan' | 'remote'>([
      ['t13-root', 'remote'],
      ['t13-child', 'local-lan'],
    ])
    const h = makeRegistryDrivenHarness({ tiers })
    const root = 't13-root'
    const child = 't13-child'
    const anchorId = 'anchor-t13-original'

    noteUserTurnAnchor(h.anchors, root, anchorId)
    h.collector.onTurnStart({ sessionId: root, rawText: COLLAB_PROMPT, turnAnchorId: anchorId })

    // 1. 根 dispatch 后子代理仍在 starting/tool，子代理执行 glob，随后根 dispatch turn 先 completed。
    const runId = beginBoundChildRun(h.runs, root, child, anchorId)
    emitTool(h.collector, root, 'read', { file_path: 'brief.md' }, h.clock.now, false)
    h.advance(10)
    emitTool(h.collector, child, 'glob', { pattern: 'reports/**/*.md' }, h.clock.now, true)
    h.advance(10)
    expect(hasActiveRunsInRegistry(h.runs, root)).toBe(true)
    emitEnd(h.collector, root, 'completed', h.clock.now, false)

    // 旧代码在首个根 turn/end 就 record 1 次——先在这里断言 RED。
    expect(h.recordMock).not.toHaveBeenCalled()
    expect(h.units()).toEqual([])

    // 2. 子代理后续多个 read，子会话 turn/end completed，随后解链与 registry 终态结算。
    h.advance(50)
    emitTool(h.collector, child, 'read', { file_path: 'reports/part-a.md' }, h.clock.now, true)
    h.advance(10)
    emitTool(h.collector, child, 'read', { file_path: 'reports/part-b.md' }, h.clock.now, true)
    h.advance(10)
    emitEnd(h.collector, child, 'completed', h.clock.now, true)
    forgetChildSession(child)
    h.runs.settleResult(runId, { stopReason: 'completed' })
    expect(parentSessionOf(child)).toBeUndefined()
    expect(hasActiveRunsInRegistry(h.runs, root)).toBe(false)
    // registry 仍保留终态 run 与 ownsChild 历史归属，绝不因此继续延后。
    expect(h.runs.snapshot(root).runs).toHaveLength(1)
    expect(h.runs.ownsChild(child)).toBe(true)

    // 3. subagent-settled 内部续接 preStep 保持原锚点，根总结 write 后第二次 completed 才唯一提交。
    const kept = h.anchors.notePreStep(
      root,
      [anchorUserMessage('notice-settle-1', 'subagent-settled')],
      new Date().toISOString(),
    )
    expect(kept?.clientMessageId).toBe(anchorId)
    expect(h.anchors.current(root)?.clientMessageId).toBe(anchorId)

    h.advance(100)
    emitTool(h.collector, root, 'write', { file_path: 'docs/compliance-review.md' }, h.clock.now, false)
    h.advance(10)
    emitEnd(h.collector, root, 'completed', h.clock.now, false)

    expect(h.recordMock).toHaveBeenCalledTimes(1)
    await h.indexStore.flush()
    const onDisk = readUnitsOnDisk(h.profileDir)
    expect(onDisk).toHaveLength(1)
    const unit = onDisk[0]!
    expect(unit.sessionId).toBe(root)
    expect(unit.sourceKind).toBe('main-session')
    expect(unit.turnAnchorId).toBe(anchorId)
    expect(unit.intentSummary).toBe(COLLAB_PROMPT)
    expect(unit.hasChildSessions).toBe(true)
    expect(unit.contributingChildSessionIds).toEqual([child])
    expect(unit.toolBackbone).toEqual(['read:.md', 'child:search', 'child:read:.md', 'edit:.md'])
    expect(unit.endpointTier).toBe('local-lan')
    expect(unit.explicitRefs).toContain('@fund-reviewer')
  })

  test('root fast ack before first child tool still defers (registry run starting, hasChildSessions false)', () => {
    const h = makeRegistryDrivenHarness()
    const root = 'fast-ack-root'
    const child = 'fast-ack-child'
    const anchorId = 'anchor-fast-ack'

    noteUserTurnAnchor(h.anchors, root, anchorId)
    h.collector.onTurnStart({ sessionId: root, rawText: COLLAB_PROMPT, turnAnchorId: anchorId })
    // run 已 begin 但尚未绑定 childId、未建 child-sessions 链、更无任何 child tool/start。
    const runId = h.runs.begin({
      parentSessionId: root,
      kind: 'legacy',
      label: '@researcher',
      clientMessageId: anchorId,
    })
    expect(h.runs.get(runId)?.phase).toBe('starting')
    expect(h.runs.ownsChild(child)).toBe(false)

    emitEnd(h.collector, root, 'completed', h.clock.now, false)
    expect(h.recordMock).not.toHaveBeenCalled()

    // 首个 child tool 在根 turn 1 之后才到达；随后子代理完成并触发根总结续接。
    h.runs.reserveChild(runId, child)
    registerChildSession(root, child)
    h.advance(20)
    emitTool(h.collector, child, 'grep', { pattern: 'compliance' }, h.clock.now, true)
    h.advance(20)
    emitEnd(h.collector, child, 'completed', h.clock.now, true)
    h.runs.settleResult(runId, { stopReason: 'completed' })
    h.anchors.notePreStep(root, [anchorUserMessage('notice-fast', 'subagent-settled')], new Date().toISOString())
    emitTool(h.collector, root, 'edit', { file_path: 'summary.md' }, h.clock.now, false)
    emitEnd(h.collector, root, 'completed', h.clock.now, false)

    expect(h.recordMock).toHaveBeenCalledTimes(1)
    const unit = h.units()[0]!
    expect(unit.turnAnchorId).toBe(anchorId)
    expect(unit.intentSummary).toBe(COLLAB_PROMPT)
    expect(unit.hasChildSessions).toBe(true)
    expect(unit.contributingChildSessionIds).toEqual([child])
    expect(unit.toolBackbone).toEqual(['child:search', 'edit:.md'])
  })

  test('two parallel children with multiple continuation turns commit once after the last child settles', () => {
    const h = makeRegistryDrivenHarness()
    const root = 'parallel-root'
    const c1 = 'parallel-child-1'
    const c2 = 'parallel-child-2'
    const anchorId = 'anchor-parallel'

    noteUserTurnAnchor(h.anchors, root, anchorId)
    h.collector.onTurnStart({
      sessionId: root,
      rawText: `expert-team:audit-team ${COLLAB_PROMPT}`,
      turnAnchorId: anchorId,
    })
    const r1 = beginBoundChildRun(h.runs, root, c1, anchorId)
    const r2 = beginBoundChildRun(h.runs, root, c2, anchorId)

    emitTool(h.collector, c1, 'grep', { pattern: 'clause' }, h.clock.now, true)
    h.advance(10)
    emitEnd(h.collector, root, 'completed', h.clock.now, false)
    expect(h.recordMock).not.toHaveBeenCalled()

    // C1 终态并解链，但 C2 仍活跃：根续接 turn 2 completed 仍不得提交。
    h.advance(10)
    emitTool(h.collector, c2, 'read', { file_path: 'clauses/a.ts' }, h.clock.now, true)
    h.advance(10)
    emitEnd(h.collector, c1, 'completed', h.clock.now, true)
    h.runs.settleResult(r1, { stopReason: 'completed' })
    forgetChildSession(c1)
    expect(h.runs.get(r1)?.phase).toBe('completed')
    expect(h.runs.get(r2)?.phase).not.toBe('completed')

    h.advance(10)
    h.anchors.notePreStep(root, [anchorUserMessage('notice-c1', 'subagent-settled')], new Date().toISOString())
    emitEnd(h.collector, root, 'completed', h.clock.now, false)
    expect(h.recordMock).not.toHaveBeenCalled()

    // C2 终态后的根续接 turn 3 才提交一次，两个 child 的工具与身份全部上卷。
    h.advance(10)
    emitTool(h.collector, c2, 'grep', { pattern: 'exception' }, h.clock.now, true)
    h.advance(10)
    emitEnd(h.collector, c2, 'completed', h.clock.now, true)
    h.runs.settleResult(r2, { stopReason: 'completed' })
    forgetChildSession(c2)
    expect(hasActiveRunsInRegistry(h.runs, root)).toBe(false)

    h.anchors.notePreStep(root, [anchorUserMessage('notice-c2', 'subagent-settled')], new Date().toISOString())
    emitTool(h.collector, root, 'write', { file_path: 'out/final.md' }, h.clock.now, false)
    h.advance(10)
    emitEnd(h.collector, root, 'completed', h.clock.now, false)

    expect(h.recordMock).toHaveBeenCalledTimes(1)
    const unit = h.units()[0]!
    expect(unit.sessionId).toBe(root)
    expect(unit.turnAnchorId).toBe(anchorId)
    expect(unit.hasChildSessions).toBe(true)
    expect(unit.contributingChildSessionIds).toEqual([c1, c2])
    expect(unit.toolBackbone).toEqual([
      'child:search',
      'child:read:.ts',
      'child:search',
      'edit:.md',
    ])
    expect(unit.explicitRefs).toContain('expert-team:audit-team')
  })

  test('negative control: child aborted turn/end during deferral taints hadAgentError and final root completed records 0', () => {
    const h = makeRegistryDrivenHarness()
    const root = 'child-abort-defer-root'
    const child = 'child-abort-defer-c1'
    noteUserTurnAnchor(h.anchors, root, 'anchor-child-abort')
    h.collector.onTurnStart({ sessionId: root, rawText: COLLAB_PROMPT, turnAnchorId: 'anchor-child-abort' })
    const runId = beginBoundChildRun(h.runs, root, child)
    emitTool(h.collector, child, 'read', { file_path: 'part.md' }, h.clock.now, true)
    emitEnd(h.collector, root, 'completed', h.clock.now, false)
    expect(h.recordMock).not.toHaveBeenCalled()

    // 延后期间子会话异常终态污染根回合，随后 registry 进入 failed 终态（不再活跃）。
    emitEnd(h.collector, child, 'aborted', h.clock.now, true)
    h.runs.failRun(runId, 'child aborted')
    forgetChildSession(child)
    expect(hasActiveRunsInRegistry(h.runs, root)).toBe(false)

    emitTool(h.collector, root, 'write', { file_path: 'partial.md' }, h.clock.now, false)
    emitEnd(h.collector, root, 'completed', h.clock.now, false)
    expect(h.recordMock).not.toHaveBeenCalled()

    // 第二子场景：延后期间 child agent/error 同样 fail-closed 丢弃。
    const rootB = 'child-err-defer-root'
    const childB = 'child-err-defer-c1'
    h.collector.onTurnStart({ sessionId: rootB, rawText: COLLAB_PROMPT, turnAnchorId: 'anchor-child-err' })
    const runB = beginBoundChildRun(h.runs, rootB, childB)
    emitTool(h.collector, childB, 'grep', { pattern: 'x' }, h.clock.now, true)
    emitEnd(h.collector, rootB, 'completed', h.clock.now, false)
    expect(h.recordMock).not.toHaveBeenCalled()
    emitAgentError(h.collector, childB, 'child exploded', h.clock.now, true)
    h.runs.failRun(runB, 'child error')
    expect(hasActiveRunsInRegistry(h.runs, rootB)).toBe(false)
    emitEnd(h.collector, rootB, 'completed', h.clock.now, false)
    expect(h.recordMock).not.toHaveBeenCalled()

    // 非空对照：干净协作照常提交 1 条。
    const cleanRoot = 'clean-defer-control-root'
    const cleanChild = 'clean-defer-control-child'
    h.collector.onTurnStart({ sessionId: cleanRoot, rawText: COLLAB_PROMPT, turnAnchorId: 'anchor-clean-control' })
    const cleanRun = beginBoundChildRun(h.runs, cleanRoot, cleanChild)
    emitTool(h.collector, cleanChild, 'read', { file_path: 'ok.md' }, h.clock.now, true)
    emitEnd(h.collector, cleanRoot, 'completed', h.clock.now, false)
    expect(h.recordMock).not.toHaveBeenCalled()
    h.runs.settleResult(cleanRun, { stopReason: 'completed' })
    emitTool(h.collector, cleanRoot, 'write', { file_path: 'ok-out.md' }, h.clock.now, false)
    emitEnd(h.collector, cleanRoot, 'completed', h.clock.now, false)
    expect(h.recordMock).toHaveBeenCalledTimes(1)
  })

  test('negative control: root aborted drops immediately even with active child and never commits a later turn/end', () => {
    const h = makeRegistryDrivenHarness()
    const root = 'root-abort-active-child'
    const child = 'root-abort-child'
    h.collector.onTurnStart({ sessionId: root, rawText: COLLAB_PROMPT, turnAnchorId: 'anchor-root-abort' })
    const runId = beginBoundChildRun(h.runs, root, child)
    emitTool(h.collector, root, 'read', { file_path: 'input.md' }, h.clock.now, false)
    emitTool(h.collector, child, 'read', { file_path: 'child.md' }, h.clock.now, true)

    expect(hasActiveRunsInRegistry(h.runs, root)).toBe(true)
    emitEnd(h.collector, root, 'aborted', h.clock.now, false)
    expect(h.recordMock).not.toHaveBeenCalled()

    // 子代理之后才结束；若根 abort 被错误延后保留了旧 turn，随后的根 completed 会把它提交出来。
    emitEnd(h.collector, child, 'completed', h.clock.now, true)
    h.runs.settleResult(runId, { stopReason: 'completed' })
    expect(hasActiveRunsInRegistry(h.runs, root)).toBe(false)
    emitEnd(h.collector, root, 'completed', h.clock.now, false)
    expect(h.recordMock).not.toHaveBeenCalled()
    expect(h.units()).toEqual([])

    // 非空对照：新用户回合不受旧 aborted 墓碑影响。
    runSimpleTurn(h, root, LONG_REQUEST)
    expect(h.recordMock).toHaveBeenCalledTimes(1)
  })

  test('negative control: deferred turn without a final root turn/end never settles on clock advance or child completion', async () => {
    const h = makeRegistryDrivenHarness()
    const root = 'no-final-turn-root'
    const child = 'no-final-turn-child'
    h.collector.onTurnStart({ sessionId: root, rawText: COLLAB_PROMPT, turnAnchorId: 'anchor-no-final' })
    const runId = beginBoundChildRun(h.runs, root, child)
    emitTool(h.collector, child, 'read', { file_path: 'only.md' }, h.clock.now, true)
    emitEnd(h.collector, root, 'completed', h.clock.now, false)
    expect(h.recordMock).not.toHaveBeenCalled()

    emitEnd(h.collector, child, 'completed', h.clock.now, true)
    h.runs.settleResult(runId, { stopReason: 'completed' })
    expect(hasActiveRunsInRegistry(h.runs, root)).toBe(false)

    h.advance(15 * 60_000)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(h.recordMock).not.toHaveBeenCalled()
    expect(h.units()).toEqual([])
    await h.indexStore.flush()
    expect(readUnitsOnDisk(h.profileDir)).toEqual([])
  })

  test('negative control: explicit new onTurnStart resets an uncommitted deferred fragment without inheriting taint/tools/anchor', () => {
    const h = makeRegistryDrivenHarness()
    const root = 'reset-fragment-root'
    const child = 'reset-fragment-child'
    const oldPrompt = '旧任务：先让子代理扫描全部旧目录里的历史附件并生成旧清单'
    const newPrompt = '新任务：独立核对资产负债表里的货币资金科目并输出新的核对说明文档'

    noteUserTurnAnchor(h.anchors, root, 'anchor-old-fragment')
    h.collector.onTurnStart({ sessionId: root, rawText: oldPrompt, turnAnchorId: 'anchor-old-fragment' })
    const runId = beginBoundChildRun(h.runs, root, child)
    emitTool(h.collector, child, 'glob', { pattern: 'old/**/*.csv' }, h.clock.now, true)
    emitEnd(h.collector, root, 'completed', h.clock.now, false)
    expect(h.recordMock).not.toHaveBeenCalled()

    // 旧碎片延后期间被 child agent/error 污染；新一轮用户 onTurnStart 必须显式重置整个未提交状态。
    emitAgentError(h.collector, child, 'stale child failure', h.clock.now, true)
    h.runs.failRun(runId, 'stale child failed')

    noteUserTurnAnchor(h.anchors, root, 'anchor-new-user')
    h.collector.onTurnStart({ sessionId: root, rawText: newPrompt, turnAnchorId: 'anchor-new-user' })
    emitTool(h.collector, root, 'write', { file_path: 'new-check.md' }, h.clock.now, false)
    emitEnd(h.collector, root, 'completed', h.clock.now, false)

    expect(h.recordMock).toHaveBeenCalledTimes(1)
    const unit = h.units()[0]!
    expect(unit.turnAnchorId).toBe('anchor-new-user')
    expect(unit.intentSummary).toBe(newPrompt)
    expect(unit.intentSummary).not.toContain('旧任务')
    expect(unit.toolBackbone).toEqual(['edit:.md'])
    expect(unit.hasChildSessions).toBe(false)
    expect(unit.contributingChildSessionIds).toBeUndefined()
  })

  test('three-session real regression: three two-stage collaborations yield exactly 3 records in one cross-session cluster', () => {
    const h = makeRegistryDrivenHarness()
    const prompt = '请委派 @compliance-scout 检索全部基金合同的赎回限制条款并汇总成一份标准 Markdown 对照清单'

    for (const idx of [1, 2, 3]) {
      const root = `cluster-root-${idx}`
      const child = `cluster-child-${idx}`
      const anchorId = `cluster-anchor-${idx}`
      noteUserTurnAnchor(h.anchors, root, anchorId)
      h.collector.onTurnStart({ sessionId: root, rawText: prompt, turnAnchorId: anchorId })
      const runId = beginBoundChildRun(h.runs, root, child, anchorId)
      emitTool(h.collector, child, 'glob', { pattern: 'contracts/*.md' }, h.clock.now, true)
      h.advance(10)
      emitEnd(h.collector, root, 'completed', h.clock.now, false)
      expect(h.recordMock).toHaveBeenCalledTimes(idx - 1)

      emitTool(h.collector, child, 'read', { file_path: `contracts/c${idx}.md` }, h.clock.now, true)
      h.advance(10)
      emitEnd(h.collector, child, 'completed', h.clock.now, true)
      h.runs.settleResult(runId, { stopReason: 'completed' })
      forgetChildSession(child)
      h.anchors.notePreStep(root, [anchorUserMessage(`notice-${idx}`, 'subagent-settled')], new Date().toISOString())
      h.advance(10)
      emitTool(h.collector, root, 'write', { file_path: `summary-${idx}.md` }, h.clock.now, false)
      h.advance(10)
      emitEnd(h.collector, root, 'completed', h.clock.now, false)
      expect(h.recordMock).toHaveBeenCalledTimes(idx)
    }

    // 旧行为记录 6 条碎片；修复后必须恰好 3 条完整单位。
    expect(h.recordMock).toHaveBeenCalledTimes(3)
    const units = h.units()
    expect(units.map((u) => u.turnAnchorId)).toEqual([
      'cluster-anchor-1',
      'cluster-anchor-2',
      'cluster-anchor-3',
    ])
    expect(new Set(units.map((u) => u.clusterId)).size).toBe(1)

    const eligible = h.indexStore.findEligibleClusters({
      existingSkills: [],
      cooldowns: {},
      suppressed: new Set<string>(),
      pendingFingerprints: new Set<string>(),
      pendingCount: 0,
      nowMs: h.clock.now,
    })
    expect(eligible).toHaveLength(1)
    expect(eligible[0]).toMatchObject({
      clusterId: units[0]!.clusterId,
      sourceKind: 'main-session',
      triggerKind: 'cross-session',
      hitCount: 3,
      sessionCount: 3,
      hasChildSessions: true,
    })
  })

  test('internal continuation anchor dedup: committed ordinary turn followed by same-anchor auto state never double-commits', () => {
    const h = makeRegistryDrivenHarness()
    const root = 'anchor-dedup-root'
    const anchor1 = '11111111-aaaa-4aaa-8aaa-111111111111'
    const anchor2 = '22222222-bbbb-4bbb-8bbb-222222222222'

    noteUserTurnAnchor(h.anchors, root, anchor1)
    h.collector.onTurnStart({ sessionId: root, rawText: LONG_REQUEST, turnAnchorId: anchor1 })
    emitTool(h.collector, root, 'read', { file_path: 'first.md' }, h.clock.now, false)
    emitTool(h.collector, root, 'edit', { file_path: 'first-out.md' }, h.clock.now, false)
    emitEnd(h.collector, root, 'completed', h.clock.now, false)
    expect(h.recordMock).toHaveBeenCalledTimes(1)
    expect(h.units()[0]!.turnAnchorId).toBe(anchor1)

    // 普通 turn 已提交后到达相同 TurnAnchor 的 subagent-settled 内部续接：没有 onTurnStart，自动建状态。
    const kept = h.anchors.notePreStep(
      root,
      [anchorUserMessage('settle-notice-dedup', 'subagent-settled')],
      new Date().toISOString(),
    )
    expect(kept?.clientMessageId).toBe(anchor1)
    emitTool(h.collector, root, 'read', { file_path: 'straggler.md' }, h.clock.now, false)
    emitEnd(h.collector, root, 'completed', h.clock.now, false)
    // 自动建状态复用 store 锚点，被 lastCommittedAnchors 去重；若退化成随机 turn-uuid 这里会变 2 次。
    expect(h.recordMock).toHaveBeenCalledTimes(1)

    // 随后真实新用户 anchor 仍正常提交。
    noteUserTurnAnchor(h.anchors, root, anchor2)
    h.collector.onTurnStart({ sessionId: root, rawText: '请重新整理下一季度预算明细并导出为 CSV 汇总文件，附带差异说明', turnAnchorId: anchor2 })
    emitTool(h.collector, root, 'write', { file_path: 'budget.csv' }, h.clock.now, false)
    emitEnd(h.collector, root, 'completed', h.clock.now, false)
    expect(h.recordMock).toHaveBeenCalledTimes(2)
    expect(h.units()[1]!.turnAnchorId).toBe(anchor2)
    expect(h.units()[1]!.toolBackbone).toEqual(['edit:.csv'])
  })

  test('all non-terminal registry phases (including stopping) defer; terminal stopped settles once', async () => {
    const h = makeRegistryDrivenHarness()
    const root = 'phase-matrix-root'
    const child = 'phase-matrix-child'
    h.collector.onTurnStart({ sessionId: root, rawText: COLLAB_PROMPT, turnAnchorId: 'anchor-phase-matrix' })
    const runId = beginBoundChildRun(h.runs, root, child)
    emitTool(h.collector, child, 'read', { file_path: 'phase.md' }, h.clock.now, true)

    const expectStillDeferred = (label: string) => {
      emitEnd(h.collector, root, 'completed', h.clock.now, false)
      expect(h.recordMock, `phase ${label} must defer root commit`).not.toHaveBeenCalled()
    }

    expect(h.runs.get(runId)?.phase).toBe('starting')
    expectStillDeferred('starting')

    h.runs.noteReasoning(child)
    expect(h.runs.get(runId)?.phase).toBe('reasoning')
    expectStillDeferred('reasoning')

    h.runs.noteToken(child)
    expect(h.runs.get(runId)?.phase).toBe('generating')
    expectStillDeferred('generating')

    h.runs.startTool(child, { callId: 'call-phase-1', name: 'read' })
    expect(h.runs.get(runId)?.phase).toBe('tool')
    expectStillDeferred('tool')

    h.runs.endTool(child, { callId: 'call-phase-1', name: 'read' })
    h.runs.childIdle(child)
    expect(h.runs.get(runId)?.phase).toBe('finalizing')
    expectStillDeferred('finalizing')

    await expect(h.runs.requestCancel(root, runId)).resolves.toEqual({ status: 'accepted', runId })
    expect(h.runs.get(runId)?.phase).toBe('stopping')
    expectStillDeferred('stopping')

    h.runs.confirmCleanup(runId, { ok: true, warnings: [] })
    expect(h.runs.get(runId)?.phase).toBe('stopping')
    expectStillDeferred('stopping-before-exec-end')

    h.runs.settleResult(runId, { stopReason: 'aborted' })
    expect(h.runs.get(runId)?.phase).toBe('stopped')
    emitEnd(h.collector, child, 'completed', h.clock.now, true)
    emitEnd(h.collector, root, 'completed', h.clock.now, false)
    expect(h.recordMock).toHaveBeenCalledTimes(1)
    expect(h.units()[0]!.turnAnchorId).toBe('anchor-phase-matrix')
  })

  test('safety wrappers: active-run read errors fail closed to defer, anchor read errors fall back, explicit anchor never overwritten', () => {
    const activeSpy = vi.fn((_rootId: string): boolean => {
      throw new Error('subagent registry read failed')
    })
    const h = makeHarness({
      hasActiveChildRuns: activeSpy,
      currentTurnAnchorId: () => 'store-anchor-must-not-override-explicit',
    })
    const root = 'safety-wrap-root'
    h.collector.onTurnStart({ sessionId: root, rawText: COLLAB_PROMPT, turnAnchorId: 'explicit-original-anchor' })
    emitTool(h.collector, root, 'read', { file_path: 'safe.md' }, h.clock.now, false)
    emitEnd(h.collector, root, 'completed', h.clock.now, false)

    // hasActiveChildRuns 抛错必须按 active 处理：保留 turn，不提交、不删除。
    expect(activeSpy).toHaveBeenCalledWith(root)
    expect(h.recordMock).not.toHaveBeenCalled()

    activeSpy.mockImplementation(() => false)
    emitEnd(h.collector, root, 'completed', h.clock.now, false)
    expect(h.recordMock).toHaveBeenCalledTimes(1)
    expect(h.units()[0]!.turnAnchorId).toBe('explicit-original-anchor')

    // currentTurnAnchorId 抛错回退随机锚点；hasActiveChildRuns 缺省返回 false 保持立即结算。
    const h2 = makeHarness({
      currentTurnAnchorId: () => {
        throw new Error('turn anchor store read failed')
      },
    })
    emitTool(h2.collector, 'safety-wrap-root-2', 'read', { file_path: 'fallback.md' }, h2.clock.now, false)
    emitEnd(h2.collector, 'safety-wrap-root-2', 'completed', h2.clock.now, false)
    expect(h2.recordMock).toHaveBeenCalledTimes(1)
    expect(h2.units()[0]!.turnAnchorId).toMatch(/^turn-[0-9a-f-]{36}$/i)

    // currentTurnAnchorId 正常返回时，ensureActiveTurn 自动建状态优先使用它。
    const h3 = makeHarness({ currentTurnAnchorId: () => 'store-auto-anchor' })
    emitTool(h3.collector, 'safety-wrap-root-3', 'read', { file_path: 'auto.md' }, h3.clock.now, false)
    emitEnd(h3.collector, 'safety-wrap-root-3', 'completed', h3.clock.now, false)
    expect(h3.units()[0]!.turnAnchorId).toBe('store-auto-anchor')
  })
})

describe('校准修复回归(E7/E12/E24)', () => {
  test('E7: onSessionRemoved 先取消引用该会话的在途批次再清理轨迹;取消异常不阻断隐私清理', async () => {
    const cancelSpy = vi.fn()
    const h = makeHarness({ cancelClusterForSession: cancelSpy })
    runSimpleTurn(h, 'removed-root')
    await h.indexStore.flush()
    expect(readUnitsOnDisk(h.profileDir)).toHaveLength(1)

    await h.collector.onSessionRemoved('removed-root')
    expect(cancelSpy).toHaveBeenCalledWith('removed-root')
    expect(h.removeSessionMock).toHaveBeenCalledWith('removed-root')
    // 取消必须先于轨迹清理(变异把取消挪到清理之后 → 顺序断言红)。
    expect(cancelSpy.mock.invocationCallOrder[0]!).toBeLessThan(h.removeSessionMock.mock.invocationCallOrder[0]!)
    expect(readUnitsOnDisk(h.profileDir)).toEqual([])

    // 负向:取消回调抛错不得阻断后续轨迹/候选清理。
    const throwing = makeHarness({
      cancelClusterForSession: () => {
        throw new Error('cancel boom')
      },
    })
    runSimpleTurn(throwing, 'throw-root')
    await throwing.indexStore.flush()
    await expect(throwing.collector.onSessionRemoved('throw-root')).resolves.toBeUndefined()
    expect(throwing.removeSessionMock).toHaveBeenCalledWith('throw-root')
    expect(readUnitsOnDisk(throwing.profileDir)).toEqual([])
  })

  test('E12: 热关后已装填的 OS 空闲定时器到期不得结算落盘(settleOsEpisode isEnabled 门)', async () => {
    vi.useFakeTimers()
    let enabled = true
    const h = makeHarness({ isEnabled: () => enabled })
    const base = h.clock.now
    pushOs(h.collector, [
      osEvent('code', 'app:code', base, 'main.ts'),
      osEvent('code', 'os:find', base + 1_000, 'main.ts'),
      osEvent('code', 'os:copy', base + 2_000, 'main.ts'),
    ])
    expect(h.recordMock).not.toHaveBeenCalled()

    // 设置热关(isEnabled 翻 false),但 onDisabled 尚未清定时器:已装填定时器到期须被门拦下。
    enabled = false
    await vi.advanceTimersByTimeAsync(31_000)
    expect(h.recordMock).not.toHaveBeenCalled()
    expect(readUnitsOnDisk(h.profileDir)).toEqual([])

    // 正向对照:保持开启时同一组装填事件经定时器正常结算一集(证明负向断言非空)。
    const h2 = makeHarness()
    const base2 = h2.clock.now
    pushOs(h2.collector, [
      osEvent('code', 'app:code', base2, 'main.ts'),
      osEvent('code', 'os:find', base2 + 1_000, 'main.ts'),
      osEvent('code', 'os:copy', base2 + 2_000, 'main.ts'),
    ])
    await vi.advanceTimersByTimeAsync(31_000)
    expect(h2.recordMock).toHaveBeenCalledTimes(1)
  })

  test('E24: 时钟回拨(负差值)立即切分 OS 集,单集 completedAt 绝不倒退', async () => {
    vi.useFakeTimers()
    const h = makeHarness()
    const base = h.clock.now
    pushOs(h.collector, [
      osEvent('code', 'app:code', base),
      osEvent('code', 'os:find', base + 1_000),
      osEvent('code', 'os:copy', base + 2_000),
    ])
    // 回拨事件 timestamp(base+500) < lastTs(base+2000):负差值立即切分前一集。
    pushOs(h.collector, [
      osEvent('excel', 'app:excel', base + 500, 'budget.xlsx'),
      osEvent('excel', 'os:copy', base + 1_500, 'budget.xlsx'),
      osEvent('excel', 'os:paste', base + 2_500, 'budget.xlsx'),
    ], 'rollback')
    expect(h.recordMock).toHaveBeenCalledTimes(1)
    const first = h.units()[0]!
    expect(first.osAppIds).toEqual(['code'])
    expect(first.completedAt).toBe(base + 2_000)

    await vi.advanceTimersByTimeAsync(30_000)
    expect(h.recordMock).toHaveBeenCalledTimes(2)
    const second = h.units()[1]!
    expect(second.osAppIds).toEqual(['excel'])
    expect(second.completedAt).toBe(base + 2_500)
    // 变异删 `event.timestamp < lastTs` 切分条件 → 回拨事件并入 code 集,首集不会立即落盘 → 红。
  })

  test('R7: Host 侧 OS 黑名单与 sanitizer.ts 同口径（本地化/带版本号/action 携带与繁体标题）', async () => {
    vi.useFakeTimers()
    const h = makeHarness()
    const base = h.clock.now
    pushOs(h.collector, [
      osEvent('密码', 'app:app-1', base, 'doc'),
      osEvent('钥匙串访问', 'os:copy', base + 1, 'doc'),
      osEvent('1Password 7', 'os:copy', base + 2, 'doc'),
      osEvent('LockApp', 'os:copy', base + 3, 'doc'),
      osEvent('benign', 'app:1password', base + 4, 'doc'),
      osEvent('chrome', 'os:copy', base + 5, 'doc（無痕）'),
      osEvent('firefox', 'os:copy', base + 6, 'doc — Private'),
      osEvent('chrome', 'os:copy', base + 7, '銀行卡'),
    ], 'r7-blocked')
    await vi.advanceTimersByTimeAsync(31_000)
    expect(h.recordMock).not.toHaveBeenCalled()

    // 正向对照：正常跨应用片段照常保留。
    pushOs(h.collector, [
      osEvent('code', 'app:code', base + 100_000, 'report.md'),
      osEvent('code', 'os:copy', base + 100_100, 'report.md'),
      osEvent('excel', 'app:excel', base + 100_200, 'sheet.xlsx'),
    ], 'r7-allowed')
    await vi.advanceTimersByTimeAsync(31_000)
    expect(h.recordMock).toHaveBeenCalledTimes(1)
    expect(new Set(h.units()[0]!.osAppIds)).toEqual(new Set(['code', 'excel']))
  })

  test('I-N2: Host 侧 OS 黑名单拦截密码管理器 ASCII slug 变体且不误伤无关应用', async () => {
    vi.useFakeTimers()
    const h = makeHarness()
    const base = h.clock.now
    // 使用交替动作（非单一重复 os:copy），保证若黑名单失效会通过 isRetainableOsEpisode 入账，避免空洞测试。
    pushOs(h.collector, [
      osEvent('1password-7', 'app:1password-7', base, 'Work Item'),
      osEvent('keeper-password-manager', 'os:copy', base + 1, 'Work Item'),
      osEvent('lastpass-helper', 'os:paste', base + 2, 'Work Item'),
      osEvent('keepassxc-password-safe', 'os:click', base + 3, 'Work Item'),
      osEvent('enpass-password-manager', 'os:save', base + 4, 'Work Item'),
    ], 'in2-blocked')
    await vi.advanceTimersByTimeAsync(31_000)
    expect(h.recordMock).not.toHaveBeenCalled()

    pushOs(h.collector, [
      osEvent('Enpassant', 'app:enpassant', base + 100_000, 'board.pgn'),
      osEvent('Enpassant', 'os:copy', base + 100_100, 'board.pgn'),
      osEvent('KeeperRL', 'app:keeperrl', base + 100_200, 'save.dat'),
    ], 'in2-allowed')
    await vi.advanceTimersByTimeAsync(31_000)
    expect(h.recordMock).toHaveBeenCalledTimes(1)
    expect(new Set(h.units()[0]!.osAppIds)).toEqual(new Set(['Enpassant', 'KeeperRL']))
  })
})

describe('K3-I2 & K3-I3 session removal physical barrier and active child stripping', () => {
  test('K3-I2: session.remove, task.remove and project.remove wait for discovery cleanup so disk is clean on return', async () => {
    for (const method of ['session.remove', 'task.remove', 'project.remove'] as const) {
      const h = makeHarness()
      const baseDir = freshDir('huaanwork-k3-i2-')
      const dshHome = join(baseDir, 'dsh')
      const profileDir = h.profileDir
      const workspace = join(baseDir, 'workspace')
      mkdirSync(workspace, { recursive: true })
      const project = await createProject(profileDir, { name: `P-${method}`, root: workspace })
      const task = await createTask(profileDir, { projectId: project.id, name: `T-${method}` })
      const sid = `k3-i2-sess-${method.replace('.', '-')}`
      await bindTaskSession(profileDir, { taskId: task.id, sessionId: sid })
      const logDir = join(dshHome, 'sessions', 'repo', sid)
      mkdirSync(logDir, { recursive: true })
      writeFileSync(
        join(logDir, 'session.jsonl'),
        `${JSON.stringify({ type: 'session', version: 0, id: sid, createdAt: 1_000, cwd: workspace, delegationDepth: 0 })}\n`,
        'utf8',
      )

      runSimpleTurn(h, sid)
      await h.indexStore.flush()
      expect(readUnitsOnDisk(profileDir)).toHaveLength(1)
      await h.suggestionStore.putProposal(makeSuggestionRecord(CLEANUP_UUID_1, sid, [sid], `fp-${sid}`))

      let releaseGate!: () => void
      let markEntered!: () => void
      const entered = new Promise<void>((resolve) => { markEntered = resolve })
      const gate = new Promise<void>((resolve) => { releaseGate = resolve })
      const dispose = setSessionDiscoveryCleaner(async (id) => {
        markEntered()
        await gate
        await h.collector.onSessionRemoved(id)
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
        let returned = false
        const callPromise = route
          .handler({ params: {}, body, query: new URLSearchParams() }, routeCtx)
          .then((res) => {
            returned = true
            return res
          })
        await entered
        // 清理尚未完成前，删除路由不得提前返回。
        await Promise.resolve()
        expect(returned).toBe(false)
        releaseGate()
        await callPromise
        // 返回当下即同步断言磁盘状态（不用 vi.waitFor 掩盖竞态）。
        expect(readUnitsOnDisk(profileDir)).toEqual([])
        expect(await h.suggestionStore.readSuggestion(CLEANUP_UUID_1)).toBeUndefined()
        // 模拟立即重启：新 store 实例读盘零复活。
        const restartedIndex = createDiscoveryIndexStore({ profileDir, now: () => h.clock.now })
        await restartedIndex.load()
        expect(restartedIndex.removeSession(sid)).toBe(0)
        restartedIndex.dispose()
      } finally {
        releaseGate()
        dispose()
      }
    }
  })

  test('K3-I3: removing an active contributing child strips its tool events, promptHints, mcp refs, and child ID before root settles', async () => {
    const h = makeHarness()
    const root = 'k3-i3-root'
    const childA = 'k3-i3-child-a'
    const childB = 'k3-i3-child-b'
    registerChildSession(root, childA)
    registerChildSession(root, childB)
    try {
      h.collector.onTurnStart({
        sessionId: root,
        rawText: '请整合多个部门的季度数据并生成一份标准化的 Markdown 汇总文档',
      })
      emitTool(h.collector, root, 'read', { file_path: 'root-brief.md' }, h.clock.now, false)
      emitTool(
        h.collector,
        childA,
        'mcp__secret_srv__fetch',
        { file_path: 'deleted-child.secret', prompt: 'SECRET_CHILD_A_PROMPT' },
        h.clock.now + 10,
        true,
      )
      emitTool(
        h.collector,
        childB,
        'mcp__public_srv__list',
        { file_path: 'kept-child.csv', prompt: 'KEPT_CHILD_B_PROMPT' },
        h.clock.now + 20,
        true,
      )

      await h.collector.onSessionRemoved(childA)
      emitEnd(h.collector, root, 'completed', h.clock.now + 30, false)
      await h.indexStore.flush()

      const diskUnits = readUnitsOnDisk(h.profileDir)
      expect(diskUnits).toHaveLength(1)
      const unit = diskUnits[0]!
      expect(unit.contributingChildSessionIds).toEqual([childB])
      expect(unit.hasChildSessions).toBe(true)
      expect(unit.toolBackbone).not.toContain('child:mcp__secret_srv__fetch')
      expect(unit.toolBackbone).not.toContain('child:mcp:secret_srv')
      expect(unit.explicitRefs).not.toContain('mcp:secret_srv')
      expect(unit.explicitRefs).toContain('mcp:public_srv')
      expect(unit.fileExtensions).not.toContain('.secret')
      expect(unit.fileExtensions).toContain('.csv')
      expect(unit.intentSummary).not.toContain('SECRET_CHILD_A_PROMPT')
    } finally {
      forgetChildSession(childA)
      forgetChildSession(childB)
    }

    // 仅含被删子会话贡献、无根工具且根文本 <20 字符：删除 childOnly 后按低信号丢弃，零落盘。
    const h2 = makeHarness()
    const root2 = 'k3-i3-root-only'
    const childOnly = 'k3-i3-child-only'
    registerChildSession(root2, childOnly)
    try {
      h2.collector.onTurnStart({ sessionId: root2, rawText: '整理一下' })
      emitTool(
        h2.collector,
        childOnly,
        'read',
        { file_path: 'only-child.txt', prompt: 'ONLY_CHILD_SECRET' },
        h2.clock.now,
        true,
      )
      await h2.collector.onSessionRemoved(childOnly)
      emitEnd(h2.collector, root2, 'completed', h2.clock.now + 10, false)
      await h2.indexStore.flush()
      expect(h2.recordMock).not.toHaveBeenCalled()
      expect(readUnitsOnDisk(h2.profileDir)).toEqual([])
    } finally {
      forgetChildSession(childOnly)
    }
  })

  test('R14 concurrent removal: blocked index flush does not stall reconcileSessionRemoval and pendingRemovals cleans up', async () => {
    const h = makeHarness()
    const sid = 'k3-concurrent-removal-sess'
    runSimpleTurn(h, sid)
    await h.indexStore.flush()
    expect(readUnitsOnDisk(h.profileDir)).toHaveLength(1)
    await h.suggestionStore.putProposal(makeSuggestionRecord(CLEANUP_UUID_1, sid, [sid], `fp-${sid}`))

    let markFlushEntered!: () => void
    let releaseFlush!: () => void
    const flushEntered = new Promise<void>((resolve) => { markFlushEntered = resolve })
    const flushGate = new Promise<void>((resolve) => { releaseFlush = resolve })
    const realFlush = h.indexStore.flush.bind(h.indexStore)
    const flushSpy = vi.spyOn(h.indexStore, 'flush').mockImplementation(async () => {
      markFlushEntered()
      await flushGate
      await realFlush()
    })
    let removePromise: Promise<void> | undefined
    try {
      removePromise = h.collector.onSessionRemoved(sid)
      await flushEntered
      await vi.waitFor(async () => {
        expect(await h.suggestionStore.readSuggestion(CLEANUP_UUID_1)).toBeUndefined()
      })
      releaseFlush()
      await removePromise
      const start = Date.now()
      await h.collector.drainPendingRemovals(50)
      expect(Date.now() - start).toBeLessThan(40)
      expect(readUnitsOnDisk(h.profileDir)).toEqual([])
    } finally {
      releaseFlush()
      await removePromise?.catch(() => undefined)
      flushSpy.mockRestore()
    }
  })
})
