/**
 * 自动技能发现 Task 2:后台发现单槽全量隔离、中立根、TurnScheduler 抢占与硬预算。
 *
 * 覆盖规格 §5.3 全部 Host / Guardrails 隔离面(#1–#11,不含 App.tsx 客户端流过滤)、
 * protectedRoots、SessionToolAllow 双层白名单、huaanworkOnTurnActivity 转发契约、
 * limits.ts 硬 4 步上限与 model.ts 8,192 max_tokens 封顶。
 */
import { spawnSync } from 'node:child_process'
import type { Dirent } from 'node:fs'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { GenerateOptions } from '@deepseek-ai/dsh-llm'
import { reasonToolUnattached } from '@huaanwork/policy'
import { afterEach, expect, test, vi } from 'vitest'

import {
  isSkillDiscoverySessionId as isClientSkillDiscoverySessionId,
  SKILL_DISCOVERY_SESSION_PREFIX as CLIENT_SKILL_DISCOVERY_SESSION_PREFIX,
  unscopedSessions,
} from '../../src/client-huaanwork/logic/sessionChannel.ts'
import {
  attachAgentTools,
  emptyAttachments,
  isAgentToolAttached,
  type AttachmentMaps,
} from '../../src/huaanwork-guardrails/agent-attachments.ts'
import { apply as applyBridge } from '../../src/huaanwork-guardrails/bridge.ts'
import {
  EXPERT_TEAM_DISPATCH_TOOL,
  makeExpertTeamClaimed,
} from '../../src/huaanwork-guardrails/expert-team-dispatch.ts'
import { apply as applyLimits } from '../../src/huaanwork-guardrails/limits.ts'
import { knowledgePromptText } from '../../src/huaanwork-guardrails/knowledge-prompt.ts'
import { HuaAnWorkAdapter, isRegisteredToolName } from '../../src/huaanwork-guardrails/model.ts'
import {
  apply as applyPolicy,
  REASON_DISCOVERY_ROOT_MISSING,
} from '../../src/huaanwork-guardrails/policy.ts'
import { makeResultPresentClaimed, RESULT_PRESENT_TOOL } from '../../src/huaanwork-guardrails/result-artifact-tools.ts'
import { apply as applySandbox, sessionWorkspaceRoot } from '../../src/huaanwork-guardrails/sandbox-cwd.ts'
import { registerChildSession, resetChildSessionRegistry } from '../../src/huaanwork-host/child-sessions.ts'
import { HUAANWORK_CONTEXT_PROPS, installContextHolders } from '../../src/huaanwork-host/holders.ts'
import { makeKnowledgeAttachmentClaimed } from '../../src/huaanwork-host/knowledge/claimed-hook.ts'
import { setKnowledgeHost } from '../../src/huaanwork-host/knowledge/host-ref.ts'
import { isKbOrganizeSessionId } from '../../src/huaanwork-host/knowledge/session-ids.ts'
import { KB_QUERY_TOOLS } from '../../src/huaanwork-host/knowledge/tool-names.ts'
import { sweepProjectLegacySessions } from '../../src/huaanwork-host/session-sweep.ts'
import {
  sessionCancel,
  sessionExitPlanMode,
  sessionList,
  sessionOpen,
  sessionRemove,
  sessionResume,
  sessionSend,
  turnOriginForSession,
} from '../../src/huaanwork-host/sessions.ts'
import {
  noteSkillDiscoveryError,
  registerSkillDiscoveryActivity,
  type SkillDiscoveryTurnActivityEvent,
  type SkillDiscoveryTurnActivityListener,
} from '../../src/huaanwork-host/skill-discovery/activity.ts'
import {
  discoveryProjectKey,
  isSkillDiscoverySessionId,
  SKILL_DISCOVERY_SESSION_ID,
  SKILL_DISCOVERY_SESSION_PREFIX,
} from '../../src/huaanwork-host/skill-discovery/session-ids.ts'
import {
  createTurnAnchorStore,
  installTurnAnchorHooks,
} from '../../src/huaanwork-host/turn-anchors.ts'
import { createTurnScheduler, type TurnScheduler } from '../../src/huaanwork-host/turn-scheduler.ts'
import {
  neutralSkillDiscoveryRootPath,
  neutralWorkspaceRootPath,
} from '../../src/huaanwork-host/workspace-state.ts'
import { writableRootForSession } from '../../src/huaanwork-host/writable-root.ts'
import { projectKey } from '../../src/huaanwork-migration/sessions.ts'

// 透明包装 spawnSync:发现槽断言「不执行 git」,其余用例仍可用真实实现(此处不执行 git)。
vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>()
  return { ...actual, spawnSync: vi.fn(actual.spawnSync) }
})

const DISC = SKILL_DISCOVERY_SESSION_ID
const DISCOVERY_TOOLS = ['skill_discovery_get_cluster', 'skill_discovery_emit_candidate'] as const
const ORG = 'huaanwork-kb-org-kb1'

const dirs: string[] = []

afterEach(() => {
  while (dirs.length > 0) rmSync(dirs.pop()!, { recursive: true, force: true })
  resetChildSessionRegistry()
})

function tmpDir(prefix = 'huaanwork-disc-'): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  dirs.push(dir)
  return dir
}

type Listener = (...args: never[]) => unknown

function userMessage(id: string, kind = 'user') {
  return { role: 'user', id, source: { kind } }
}

// —— 1. 双端谓词、目录编码等价性与列表过滤(§5.3 #1, #8) ——

test('discovery session predicates and constants agree on Host and Client', () => {
  expect(SKILL_DISCOVERY_SESSION_PREFIX).toBe('huaanwork-skill-discovery-')
  expect(CLIENT_SKILL_DISCOVERY_SESSION_PREFIX).toBe('huaanwork-skill-discovery-')
  expect(SKILL_DISCOVERY_SESSION_ID).toBe('huaanwork-skill-discovery-slot')

  for (const id of [DISC, 'huaanwork-skill-discovery-', 'huaanwork-skill-discovery-other']) {
    expect(isSkillDiscoverySessionId(id)).toBe(true)
    expect(isClientSkillDiscoverySessionId(id)).toBe(true)
  }
  for (const id of [
    undefined,
    '',
    'huaanwork-skill-discovery',
    ORG,
    'huaanwork-auto-a-b',
    'huaanwork-0123456789abcdef',
  ]) {
    expect(isSkillDiscoverySessionId(id)).toBe(false)
    expect(isClientSkillDiscoverySessionId(id)).toBe(false)
  }
})

test('discoveryProjectKey is byte-for-byte equivalent to upstream projectKey', () => {
  const samples = [
    '/Users/a/project',
    'C:\\Users\\a\\proj',
    'c:/Users/a/proj',
    '/tmp/中文 dir~1',
    '/',
    '////',
    'a//b::c\\\\d',
    '~/work/project',
    '/tmp/emoji-😀-路径',
    '/a/b.c-d_e',
  ]
  for (const cwd of samples) {
    expect(discoveryProjectKey(cwd)).toBe(projectKey(cwd))
  }
  expect(discoveryProjectKey('/tmp/中文 dir~1')).toBe(projectKey('/tmp/中文 dir~1'))
  expect(discoveryProjectKey('/')).toBe('--root--')

  expect(() => discoveryProjectKey('')).toThrow('cannot encode an empty project path')

  const longAscii = `/${'a'.repeat(400)}`
  expect(discoveryProjectKey(longAscii)).toBe(projectKey(longAscii))
  expect(discoveryProjectKey(longAscii)).toBe(`--${'a'.repeat(251)}--`)

  const longUnicode = `/tmp/${'中'.repeat(200)}`
  expect(discoveryProjectKey(longUnicode)).toBe(projectKey(longUnicode))
  expect(discoveryProjectKey(longUnicode).length).toBeLessThanOrEqual(255)
})

function sessionLog(entries: Record<string, unknown>[]): string {
  return `${entries.map((entry) => JSON.stringify(entry)).join('\n')}\n`
}

function writePersistedSession(dshHome: string, id: string, cwd: string): void {
  const dir = join(dshHome, 'sessions', 'repo', id)
  mkdirSync(dir, { recursive: true })
  writeFileSync(
    join(dir, 'session.jsonl'),
    sessionLog([
      { type: 'session', version: 0, id, createdAt: 1_000, cwd, delegationDepth: 0 },
      { type: 'user/message', seq: 1, time: 1_100, data: { role: 'user', content: [{ type: 'text', text: 'hi' }], source: { kind: 'user' } } },
    ]),
    'utf8',
  )
}

test('sessionList and client unscopedSessions hide discovery slots', async () => {
  const root = tmpDir('huaanwork-disc-list-')
  const routeCtx = {
    dshHome: join(root, 'dsh'),
    profileDir: root,
    pluginInventoryScope: 'fixture-scope',
    workspaceRoot: { current: join(root, 'workspace') },
    emit: () => undefined,
    logger: () => undefined,
    requestRestart: async () => true,
  }
  writePersistedSession(routeCtx.dshHome, 'huaanwork-0123456789abcdef', routeCtx.workspaceRoot.current)
  writePersistedSession(routeCtx.dshHome, DISC, neutralSkillDiscoveryRootPath(root))
  writePersistedSession(routeCtx.dshHome, 'huaanwork-skill-discovery-other', neutralSkillDiscoveryRootPath(root))
  writePersistedSession(routeCtx.dshHome, ORG, routeCtx.workspaceRoot.current)
  expect((await sessionList(routeCtx, undefined)).map((session) => session.id))
    .toEqual(['huaanwork-0123456789abcdef'])

  expect(CLIENT_SKILL_DISCOVERY_SESSION_PREFIX).toBe(SKILL_DISCOVERY_SESSION_PREFIX)
  const clientSessions = [
    { id: DISC, cwd: '/neutral', messageCount: 3 },
    { id: 'huaanwork-skill-discovery-other', cwd: '/neutral', messageCount: 3 },
    { id: ORG, cwd: '/neutral', messageCount: 3 },
    { id: 'huaanwork-auto-a-b', cwd: '/neutral', messageCount: 3 },
    { id: 'huaanwork-0123456789abcdef', cwd: '/neutral', messageCount: 3 },
  ]
  expect(unscopedSessions(clientSessions, []).map((session) => session.id))
    .toEqual(['huaanwork-0123456789abcdef'])
})

// —— 2. 三处缺根 fail-closed(§5.3 #2–#4) ——

test('neutralSkillDiscoveryRootPath derives the dedicated neutral directory without creating it', () => {
  const profile = tmpDir('huaanwork-disc-profile-')
  const root = neutralSkillDiscoveryRootPath(profile)
  expect(root).toBe(join(profile, 'workspace-skill-discovery'))
  expect(root).not.toBe(neutralWorkspaceRootPath(profile))
  expect(existsSync(root)).toBe(false)
})

test('writableRootForSession fails closed for discovery unless the exact slot root directory exists', () => {
  const profile = tmpDir('huaanwork-disc-writable-')
  const project = tmpDir('huaanwork-disc-writable-project-')
  const projects = [{ id: 'p', root: project }]
  const tasks = [{ projectId: 'p', sessionId: DISC }]
  const base = { profileDir: profile, sessionId: DISC, projects, tasks }
  const discoveryRoot = resolve(neutralSkillDiscoveryRootPath(profile))
  const foregroundWorkspace = resolve(neutralWorkspaceRootPath(profile))

  // 未就绪(目录不存在):即使有任务绑定 / 项目根也绝不回落前台 workspace 或项目根。
  expect(() => writableRootForSession(base)).toThrow(/skill-discovery-root-unregistered/)
  expect(() => writableRootForSession({ ...base, headerCwd: project })).toThrow(/skill-discovery-root-unregistered/)

  // 非法后缀:即使中立根目录已在磁盘上也拒绝(只认固定单槽 ID)。
  mkdirSync(discoveryRoot, { recursive: true })
  for (const badId of ['huaanwork-skill-discovery-other', 'huaanwork-skill-discovery-']) {
    expect(() => writableRootForSession({ ...base, sessionId: badId }))
      .toThrow(`skill-discovery-root-unregistered: ${badId}`)
  }

  // 路径存在但不是目录:fail closed。
  rmSync(discoveryRoot, { recursive: true, force: true })
  writeFileSync(discoveryRoot, 'not a directory')
  expect(() => writableRootForSession(base)).toThrow(/skill-discovery-root-unregistered/)
  unlinkSync(discoveryRoot)

  mkdirSync(discoveryRoot, { recursive: true })
  const resolved = writableRootForSession({ ...base, headerCwd: project })
  expect(resolved).toBe(discoveryRoot)
  expect(resolved).not.toBe(foregroundWorkspace)
  expect(resolved).not.toBe(resolve(project))
  // 纯路径推导就绪后只读不写前台 workspace。
  expect(existsSync(foregroundWorkspace)).toBe(false)
})

type SandboxStubOptions = { seedSource?: string; meta?: { cwd?: string; parentSession?: string } }

function pushListener(listeners: Record<string, Listener[]>, event: string, listener: Listener): void {
  const existing = listeners[event]
  if (existing) {
    existing.push(listener)
  } else {
    listeners[event] = [listener]
  }
}

function createSandboxCtx(roots: Map<string, string> = new Map()) {
  const opened = tmpDir('huaanwork-disc-sandbox-opened-')
  const created: SandboxStubOptions[] = []
  const prepared: SandboxStubOptions[] = []
  const ctx = {
    huaanworkWorkspaceRoot: { current: opened },
    huaanworkSessionRoots: roots,
    sessions: {
      create(_id?: string, options?: SandboxStubOptions) {
        created.push(options ?? {})
        return { header: options?.meta }
      },
      prepare(_id?: string, options?: SandboxStubOptions) {
        prepared.push(options ?? {})
        return { header: options?.meta }
      },
    },
    sandboxPolicy: {
      workspaceRoot: opened,
      resolve(request?: { session?: { header?: { id?: string; cwd?: string; parentSession?: string } } }) {
        return { mode: 'workspace-write', workspaceRoot: request?.session?.header?.cwd ?? opened }
      },
    },
  }
  applySandbox(ctx as never)
  return { ctx, opened, created, prepared, roots }
}

test('sandbox-cwd entry points fail closed without a direct discovery root even with a parent root', () => {
  const parent = tmpDir('huaanwork-disc-parent-')
  const roots = new Map([['parent-session', parent], [DISC, tmpDir('huaanwork-disc-unrelated-entry-')]])
  registerChildSession('parent-session', DISC)
  // 注意:DISC 有根,先测「合法前缀但非本会话直查条目」;再把 DISC 从 roots 删除测主槽缺根。
  const { ctx, opened, created, prepared } = createSandboxCtx(roots)

  // 另一个发现前缀 ID 不能借用固定槽在 roots 里的条目。
  expect(() => ctx.sessions.create('huaanwork-skill-discovery-other', { meta: { cwd: parent } }))
    .toThrow(/skill-discovery-root-missing/)
  expect(() => sessionWorkspaceRoot(ctx, 'huaanwork-skill-discovery-other'))
    .toThrow(/skill-discovery-root-missing/)

  roots.delete(DISC)
  expect(() => ctx.sessions.create(DISC, { meta: { cwd: opened, parentSession: 'parent-session' } }))
    .toThrow(/skill-discovery-root-missing/)
  expect(() => ctx.sessions.create(DISC, { seedSource: 'persistence', meta: { cwd: opened } }))
    .toThrow(/skill-discovery-root-missing/)
  expect(() => ctx.sessions.prepare(DISC, { seedSource: 'persistence', meta: { cwd: opened } }))
    .toThrow(/skill-discovery-root-missing/)
  expect(() => ctx.sandboxPolicy.resolve({ session: { header: { id: DISC, cwd: opened, parentSession: 'parent-session' } } }))
    .toThrow(/skill-discovery-root-missing/)
  expect(() => sessionWorkspaceRoot(ctx, DISC)).toThrow(/skill-discovery-root-missing/)

  // 底层 create / prepare 从未被调用 ⇒ 不可能把前台 cwd 写进持久化 header。
  expect(created).toEqual([])
  expect(prepared).toEqual([])
})

test('sandbox-cwd clamps a registered discovery session into its own root', () => {
  const profile = tmpDir('huaanwork-disc-sandbox-profile-')
  const discoveryRoot = resolve(neutralSkillDiscoveryRootPath(profile))
  mkdirSync(discoveryRoot, { recursive: true })
  const roots = new Map([[DISC, discoveryRoot]])
  const { ctx, created, prepared } = createSandboxCtx(roots)
  const inside = join(discoveryRoot, 'notes', 'a.md')

  ctx.sessions.create(DISC, { meta: { cwd: inside } })
  ctx.sessions.create(DISC, { meta: { cwd: ctx.huaanworkWorkspaceRoot.current } })
  expect(created.map((options) => options.meta?.cwd)).toEqual([inside, discoveryRoot])

  ctx.sessions.prepare(DISC, { seedSource: 'persistence', meta: { cwd: ctx.huaanworkWorkspaceRoot.current } })
  expect(prepared[0]?.meta?.cwd).toBe(ctx.huaanworkWorkspaceRoot.current)

  expect(ctx.sandboxPolicy.resolve({ session: { header: { id: DISC, cwd: inside } } }).workspaceRoot).toBe(inside)
  expect(ctx.sandboxPolicy.resolve({ session: { header: { id: DISC, cwd: ctx.huaanworkWorkspaceRoot.current } } }).workspaceRoot)
    .toBe(discoveryRoot)
  expect(sessionWorkspaceRoot(ctx, DISC)).toBe(discoveryRoot)
})

type PolicyPreExecute = (
  execution: {
    name: string
    arguments?: unknown
    callId?: string
    agent?: { id?: string; session?: { id?: string } }
  },
  next: () => Promise<{ kind: 'allow' }>,
) => Promise<{ kind: string; reason?: string }>

type PolicyGuard = (execution: {
  name: string
  arguments?: unknown
  callId?: string
  agent?: { id?: string; session?: { id?: string } }
}) => string | undefined

function createPolicyHarness(input: {
  profileDir: string
  roots?: Map<string, string>
  attachments?: AttachmentMaps
  sessionAllow?: Map<string, readonly string[]>
  workspaceRoot?: string
}) {
  let preExecute: PolicyPreExecute | undefined
  let guard: PolicyGuard | undefined
  applyPolicy({
    huaanworkWorkspaceRoot: { current: input.workspaceRoot ?? input.profileDir },
    huaanworkProfileDir: input.profileDir,
    ...(input.roots !== undefined ? { huaanworkSessionRoots: input.roots } : {}),
    ...(input.attachments !== undefined ? { huaanworkAttachments: input.attachments } : {}),
    ...(input.sessionAllow !== undefined ? { huaanworkSessionToolAllow: input.sessionAllow } : {}),
    on(event: string, listener: unknown) {
      if (event === 'tools/pre-execute') preExecute = listener as PolicyPreExecute
    },
    tools: {
      guard(listener: unknown) {
        guard = listener as PolicyGuard
        return () => undefined
      },
    },
  } as never)
  if (preExecute === undefined || guard === undefined) throw new Error('policy listeners not registered')
  return { preExecute, guard }
}

function writeGuardMode(profileDir: string, mode: 'ask' | 'smart' | 'full'): void {
  writeFileSync(join(profileDir, 'huaanwork-settings.json'), JSON.stringify({ guard_mode: mode }), 'utf8')
}

test('policy pre-execute and tools.guard return named denial without throwing when discovery root is missing', async () => {
  const profileDir = tmpDir('huaanwork-disc-policy-missing-')
  writeGuardMode(profileDir, 'full')
  const attachments = emptyAttachments()
  attachAgentTools(attachments, DISC, [...DISCOVERY_TOOLS])
  attachAgentTools(attachments, 'huaanwork-user-ordinary', [...DISCOVERY_TOOLS])
  const { preExecute, guard } = createPolicyHarness({
    profileDir,
    roots: new Map(),
    attachments,
    workspaceRoot: tmpDir('huaanwork-disc-policy-foreground-'),
  })

  expect(REASON_DISCOVERY_ROOT_MISSING).toContain('skill-discovery-root-missing')
  for (const name of ['skill_discovery_get_cluster', 'write']) {
    const execution = { name, arguments: { path: 'a.md' }, agent: { session: { id: DISC } } }
    const pre = await preExecute(execution, async () => ({ kind: 'allow' }))
    expect(pre).toEqual({ kind: 'deny', reason: `huaanwork-policy: ${REASON_DISCOVERY_ROOT_MISSING}` })
    expect(guard(execution)).toBe(`huaanwork-guard: ${REASON_DISCOVERY_ROOT_MISSING}`)
  }

  // 普通会话不受影响(正对照):附件已挂载的发现工具在 full 档直接放行。
  const ordinary = {
    name: 'skill_discovery_get_cluster',
    arguments: {},
    agent: { session: { id: 'huaanwork-user-ordinary' } },
  }
  expect(await preExecute(ordinary, async () => ({ kind: 'allow' }))).toEqual({ kind: 'allow' })
  expect(guard(ordinary)).toBeUndefined()
})

test('policy attaches-only allows the two discovery tools and enforces SessionToolAllow double gate across modes', async () => {
  const profileDir = tmpDir('huaanwork-disc-policy-allow-')
  const discoveryRoot = resolve(neutralSkillDiscoveryRootPath(profileDir))
  mkdirSync(discoveryRoot, { recursive: true })
  const roots = new Map([[DISC, discoveryRoot]])

  for (const mode of ['ask', 'smart', 'full'] as const) {
    writeGuardMode(profileDir, mode)
    const attachments = emptyAttachments()
    attachAgentTools(attachments, DISC, [
      ...DISCOVERY_TOOLS,
      'skill_commit',
      'write',
    ])
    const sessionAllow = new Map<string, readonly string[]>([[DISC, [...DISCOVERY_TOOLS]]])
    const { preExecute, guard } = createPolicyHarness({ profileDir, roots, attachments, sessionAllow })

    // 已挂载 + 白名单内:ask / smart / full 三档都放行(不落入 ask),pre-execute 与 guard 一致。
    for (const name of DISCOVERY_TOOLS) {
      const execution = { name, arguments: { sample: 1 }, callId: `${mode}-${name}`, agent: { session: { id: DISC } } }
      expect(await preExecute(execution, async () => ({ kind: 'allow' }))).toEqual({ kind: 'allow' })
      expect(guard(execution)).toBeUndefined()
    }

    // 白名单外工具:即使 write / skill_commit 已挂载附件,双层白名单仍拒绝。
    const forbidden = [
      { name: 'write', arguments: { path: 'a.md', content: 'x' } },
      { name: 'edit', arguments: { path: 'a.md', old_str: 'x', new_str: 'y' } },
      { name: 'bash', arguments: { command: 'ls' } },
      { name: 'skill_commit', arguments: { name: 'x' } },
    ]
    for (const item of forbidden) {
      const execution = { ...item, agent: { session: { id: DISC } } }
      const pre = await preExecute(execution, async () => ({ kind: 'allow' }))
      expect(pre.kind).toBe('deny')
      expect(pre.reason).toContain('不在当前会话的工具白名单内')
      expect(pre.reason).toContain(item.name)
      const guarded = guard(execution)
      expect(guarded).toBeDefined()
      expect(guarded).toContain('不在当前会话的工具白名单内')
    }

    // 未挂载发现工具:即使有会话白名单条目,attached=false 仍拒绝。
    const detached = createPolicyHarness({
      profileDir,
      roots,
      attachments: emptyAttachments(),
      sessionAllow,
    })
    for (const name of DISCOVERY_TOOLS) {
      const execution = { name, arguments: {}, agent: { session: { id: DISC } } }
      expect(await detached.preExecute(execution, async () => ({ kind: 'allow' })))
        .toEqual({ kind: 'deny', reason: `huaanwork-policy: ${reasonToolUnattached(name)}` })
      expect(detached.guard(execution)).toBe(`huaanwork-guard: ${reasonToolUnattached(name)}`)
    }
  }

  // 非真空对照:full 档且没有 SessionToolAllow 时,已挂载 skill_commit 与库内 write 本身可放行,
  // 证明上面四个拒绝确实来自 SessionToolAllow 双层闸门而非根/档位夹具。
  writeGuardMode(profileDir, 'full')
  const controlAttachments = emptyAttachments()
  attachAgentTools(controlAttachments, DISC, ['skill_commit'])
  const control = createPolicyHarness({ profileDir, roots, attachments: controlAttachments })
  expect(await control.preExecute(
    { name: 'skill_commit', arguments: {}, agent: { session: { id: DISC } } },
    async () => ({ kind: 'allow' }),
  )).toEqual({ kind: 'allow' })
  expect(await control.preExecute(
    { name: 'write', arguments: { path: join(discoveryRoot, 'ok.md'), content: 'x' }, agent: { session: { id: DISC } } },
    async () => ({ kind: 'allow' }),
  )).toEqual({ kind: 'allow' })
})

// —— 4. TurnScheduler.admitSkillDiscovery 与抢占优先级(§5.3 #5) ——

function scheduler(max = 3): TurnScheduler {
  let clock = 0
  let nextId = 0
  return createTurnScheduler({
    maxConcurrentTurns: () => max,
    modelExists: (id) => id === 'm1' || id === 'm2',
    now: () => {
      clock += 1
      return clock
    },
    createId: () => `q${++nextId}`,
  })
}

function admitDiscovery(turns: TurnScheduler, root: string, onPreempt: () => void = () => undefined, sessionId = DISC) {
  return turns.admitSkillDiscovery({ sessionId, root, onPreempt })
}

test('admitSkillDiscovery reports queue-non-empty, root-busy, discovery-busy, kb-busy and cap-full', () => {
  // queue-non-empty 优先于其它一切判据。
  const queuedTurns = scheduler(3)
  queuedTurns.admitUserTurn({ sessionId: 'u1', tabId: 't1', text: 'run', modelId: 'm1', root: '/busy' })
  queuedTurns.admitUserTurn({ sessionId: 'u2', tabId: 't2', text: 'wait', modelId: 'm1', root: '/busy' })
  expect(admitDiscovery(queuedTurns, '/busy')).toEqual({ kind: 'skip', reason: 'queue-non-empty' })

  // root-busy(resolve 后等价路径)优先于 discovery-busy。
  const rootBusy = scheduler(3)
  rootBusy.admitUserTurn({ sessionId: 'u1', tabId: 't1', text: 'run', modelId: 'm1', root: '/disc-root' })
  expect(admitDiscovery(rootBusy, `/disc-root/.`)).toEqual({ kind: 'skip', reason: 'root-busy' })

  // discovery-busy:全局已有发现写者;同根时仍报 root-busy。
  const discoveryBusy = scheduler(3)
  expect(admitDiscovery(discoveryBusy, '/disc-a')).toEqual({ kind: 'start', root: resolve('/disc-a') })
  expect(admitDiscovery(discoveryBusy, '/disc-b')).toEqual({ kind: 'skip', reason: 'discovery-busy' })
  expect(admitDiscovery(discoveryBusy, '/disc-a', undefined, 'huaanwork-skill-discovery-retry'))
    .toEqual({ kind: 'skip', reason: 'root-busy' })

  // kb-busy:整理槽在跑时即使名额未满,发现槽也礼让。
  const kbBusy = scheduler(3)
  kbBusy.admitKbOrganize({ kbId: 'kb1', sessionId: ORG, root: '/wiki', onPreempt: () => undefined })
  expect(admitDiscovery(kbBusy, '/disc')).toEqual({ kind: 'skip', reason: 'kb-busy' })
  kbBusy.release(ORG)
  expect(admitDiscovery(kbBusy, '/disc')).toEqual({ kind: 'start', root: resolve('/disc') })

  // cap-full:队列空、根闲、两后台槽皆无,仅全局名额满。
  const capFull = scheduler(2)
  capFull.admitUserTurn({ sessionId: 'u1', tabId: 't1', text: 'run', modelId: 'm1', root: '/p1' })
  capFull.admitUserTurn({ sessionId: 'u2', tabId: 't2', text: 'run', modelId: 'm1', root: '/p2' })
  expect(admitDiscovery(capFull, '/disc')).toEqual({ kind: 'skip', reason: 'cap-full' })

  // C6-M3:admitKbOrganize 不主动抢占发现槽;max=1 时 cap-full,释放后可进;max=2 时允许并发。
  const mutualMaxOne = scheduler(1)
  admitDiscovery(mutualMaxOne, '/disc')
  expect(mutualMaxOne.admitKbOrganize({ kbId: 'kb1', sessionId: ORG, root: '/wiki', onPreempt: () => undefined }))
    .toEqual({ kind: 'skip', reason: 'cap-full' })
  mutualMaxOne.release(DISC)
  expect(mutualMaxOne.admitKbOrganize({ kbId: 'kb1', sessionId: ORG, root: '/wiki', onPreempt: () => undefined }))
    .toEqual({ kind: 'start', root: resolve('/wiki') })

  const concurrent = scheduler(2)
  admitDiscovery(concurrent, '/disc')
  expect(concurrent.admitKbOrganize({ kbId: 'kb1', sessionId: ORG, root: '/wiki', onPreempt: () => undefined }).kind)
    .toBe('start')
  expect(concurrent.activeTurnCount()).toBe(2)
})

test('user turns preempt skill-discovery before kb-organize, late release is idempotent, and soleCapWriter excludes discovery', () => {
  const turns = scheduler(2)
  const onPreemptDiscovery = vi.fn()
  const onPreemptKb = vi.fn()

  expect(admitDiscovery(turns, '/disc', onPreemptDiscovery)).toEqual({ kind: 'start', root: resolve('/disc') })
  expect(turns.soleCapWriterSessionId()).toBeUndefined()
  expect(turns.admitKbOrganize({ kbId: 'kb1', sessionId: ORG, root: '/wiki', onPreempt: onPreemptKb }).kind).toBe('start')
  expect(turns.activeTurnCount()).toBe(2)
  expect(turns.soleCapWriterSessionId()).toBeUndefined()

  // 两后台槽占满 max=2:用户1优先抢占 skill-discovery,完全不碰 kb-organize。
  expect(turns.admitUserTurn({ sessionId: 'u1', tabId: 't1', text: 'first', modelId: 'm1', root: '/proj1' }))
    .toEqual({ kind: 'start', root: resolve('/proj1') })
  expect(onPreemptDiscovery).toHaveBeenCalledTimes(1)
  expect(onPreemptKb).not.toHaveBeenCalled()
  expect(turns.activeTurnCount()).toBe(2)
  expect(turns.soleCapWriterSessionId()).toBe('u1')

  // 被抢占发现槽的晚到 release 是幂等 no-op,绝不多扣名额。
  turns.release(DISC)
  turns.release(DISC)
  expect(turns.activeTurnCount()).toBe(2)
  expect(turns.soleCapWriterSessionId()).toBe('u1')

  // 用户2到达:发现槽已不在,名额又满 → 再抢占 kb-organize。
  expect(turns.admitUserTurn({ sessionId: 'u2', tabId: 't2', text: 'second', modelId: 'm1', root: '/proj2' }))
    .toEqual({ kind: 'start', root: resolve('/proj2') })
  expect(onPreemptKb).toHaveBeenCalledTimes(1)
  expect(onPreemptDiscovery).toHaveBeenCalledTimes(1)
  expect(turns.activeTurnCount()).toBe(2)

  turns.release(ORG)
  expect(turns.activeTurnCount()).toBe(2)
  expect(turns.soleCapWriterSessionId()).toBeUndefined()

  // 仅 kb-organize 单独占满名额时也照旧可抢占(既有语义不回归)。
  const kbOnly = scheduler(1)
  const kbOnlyPreempt = vi.fn()
  kbOnly.admitKbOrganize({ kbId: 'kb1', sessionId: ORG, root: '/wiki', onPreempt: kbOnlyPreempt })
  expect(kbOnly.admitUserTurn({ sessionId: 'u1', tabId: 't1', text: 'run', modelId: 'm1', root: '/proj' }).kind).toBe('start')
  expect(kbOnlyPreempt).toHaveBeenCalledTimes(1)

  // 普通用户 + 发现槽并存时 soleCapWriter 仍返回普通用户。
  const shared = scheduler(3)
  admitDiscovery(shared, '/disc')
  shared.admitUserTurn({ sessionId: 'only-user', tabId: 't', text: 'hi', modelId: 'm1', root: '/proj' })
  expect(shared.soleCapWriterSessionId()).toBe('only-user')
})

test('preempting skill-discovery with a non-empty user queue returns queued drain:true with FIFO semantics', () => {
  const turns = scheduler(1)
  const onPreempt = vi.fn()
  expect(turns.admitAutomation({
    automationId: 'script-1',
    sessionId: 'script:1',
    root: '/blocked',
    countsTowardCap: false,
  }).kind).toBe('start')
  expect(admitDiscovery(turns, '/disc', onPreempt)).toEqual({ kind: 'start', root: resolve('/disc') })
  expect(turns.admitUserTurn({ sessionId: 'jia', tabId: 't1', text: '甲', modelId: 'm1', root: '/blocked' }))
    .toMatchObject({ kind: 'queued', queueItemId: 'q1' })
  turns.release('script:1')

  const yi = turns.admitUserTurn({ sessionId: 'yi', tabId: 't2', text: '乙', modelId: 'm1', root: '/free' })
  expect(yi).toEqual({ kind: 'queued', root: resolve('/free'), queueItemId: 'q2', drain: true })
  expect(onPreempt).toHaveBeenCalledTimes(1)
  expect(turns.activeTurnCount()).toBe(0)

  turns.release(DISC)
  expect(turns.activeTurnCount()).toBe(0)

  // FIFO:腾出的名额先给更早入队的甲,乙仍在队列;甲释放后才轮到乙。
  expect(turns.drainQueue().map((item) => item.sessionId)).toEqual(['jia'])
  expect(turns.activeTurnCount()).toBe(1)
  expect(turns.drainQueue()).toEqual([])
  turns.release('jia')
  expect(turns.drainQueue().map((item) => item.sessionId)).toEqual(['yi'])
})

// —— 5. bridge 流事件屏蔽与 huaanworkOnTurnActivity 转发契约 ——

type StreamChunk = { type?: string; text?: string; block?: { type?: string; text?: string } }
type StreamWrap = (options: unknown, next: () => AsyncIterable<StreamChunk>) => AsyncIterable<StreamChunk>
type ToolResult = { isError?: boolean; value?: unknown; content?: { type?: string; text?: string }[] }
type ToolExecute = (
  execution: {
    name: string
    callId?: string
    arguments?: unknown
    agent?: { id?: string; session?: { id?: string } }
  },
  next: () => Promise<ToolResult>,
) => Promise<ToolResult>
type SessionEventListener = (
  session: { id?: string } | undefined,
  event: { type?: string; data?: unknown; seq?: number } | undefined,
) => void
type AgentErrorListener = (payload: { error?: unknown; agent?: { session?: { id?: string } } }) => void
type AgentStatusListener = (payload: { status?: string; agent?: { session?: { id?: string } } }) => void
type DisposedListener = (session: { id?: string }) => void

function createBridgeHarness(extra: Record<string, unknown> = {}) {
  const listeners: Record<string, Listener[]> = {}
  const emitted: Record<string, unknown>[] = []
  const ctx: Record<string, unknown> = {
    huaanworkWorkspaceRoot: { current: tmpDir('huaanwork-disc-bridge-root-') },
    huaanworkEmit(event: Record<string, unknown>) {
      emitted.push(event)
    },
    on(event: string, listener: Listener) {
      pushListener(listeners, event, listener)
    },
    ...extra,
  }
  applyBridge(ctx as never)
  return {
    listeners,
    emitted,
    wrap: listeners['llm/stream']?.[0] as unknown as StreamWrap,
    execute: listeners['tools/execute']?.[0] as unknown as ToolExecute,
    sessionEvent: listeners['session/event']?.[0] as unknown as SessionEventListener,
    agentStatus: listeners['agent/status']?.[0] as unknown as AgentStatusListener,
    agentError: listeners['agent/error']?.[0] as unknown as AgentErrorListener,
    disposed: listeners['session/disposed']?.[0] as unknown as DisposedListener,
  }
}

function createChildRunsHarness(ownedIds: readonly string[]) {
  const owned = new Set(ownedIds)
  return {
    startTool: vi.fn(),
    endTool: vi.fn(),
    noteChildError: vi.fn(),
    noteToken: vi.fn(),
    noteReasoning: vi.fn(),
    childIdle: vi.fn(),
    runs: {
      ownsChild: (id: string) => owned.has(id),
      noteReasoning: vi.fn(),
      noteToken: vi.fn(),
      startTool: vi.fn(),
      endTool: vi.fn(),
      childIdle: vi.fn(),
      noteChildError: vi.fn(),
    },
  }
}

test('bridge suppresses every discovery UI broadcast but still runs tools and routes agent/error to observer', async () => {
  const discoveryRoot = tmpDir('huaanwork-disc-bridge-discovery-root-')
  const errors: string[] = []
  const disposeObserver = registerSkillDiscoveryActivity(DISC, {
    noteError: (message) => errors.push(message),
  })
  const activityListener = vi.fn()
  const h = createBridgeHarness({
    huaanworkSessionRoots: new Map([[DISC, discoveryRoot]]),
    huaanworkOnTurnActivity: activityListener,
  })
  try {
    vi.mocked(spawnSync).mockClear()
    const streamWrap = h.wrap
    async function* stream(): AsyncIterable<StreamChunk> {
      yield { type: 'text-delta', text: 'Hel' }
      yield { type: 'reasoning-delta', text: 'thinking' }
      yield { type: 'block-end', block: { type: 'reasoning', text: 'thinking' } }
      yield { type: 'text-delta', text: 'lo' }
    }
    const received: StreamChunk[] = []
    for await (const chunk of streamWrap({ sessionId: DISC }, stream)) received.push(chunk)
    expect(received.map((chunk) => chunk.text ?? chunk.block?.text)).toEqual(['Hel', 'thinking', 'thinking', 'lo'])
    expect(h.emitted).toEqual([])

    // write / bash / git_diff 都照常执行恰好一次,但不广播 tool/start / tool/end / diff,也不执行 git 快照。
    for (const [index, name] of ['write', 'bash', 'git_diff'].entries()) {
      let nextCalls = 0
      const result = await h.execute(
        { name, callId: `t-${index}`, arguments: { command: 'ls', path: 'a.txt' }, agent: { session: { id: DISC } } },
        async () => {
          nextCalls += 1
          return { isError: false, value: { stdout: 'written' }, content: [{ type: 'text', text: 'written' }] }
        },
      )
      expect(nextCalls).toBe(1)
      expect(result.content).toEqual([{ type: 'text', text: 'written' }])
    }
    expect(h.emitted).toEqual([])
    expect(vi.mocked(spawnSync)).not.toHaveBeenCalled()

    h.sessionEvent({ id: DISC }, { type: 'step/start', seq: 4 })
    h.sessionEvent({ id: DISC }, { type: 'compaction/end', data: {} })
    h.agentStatus({ status: 'idle', agent: { session: { id: DISC } } })
    h.agentError({ error: new Error('boom'), agent: { session: { id: DISC } } })
    h.agentError({
      error: Object.assign(new Error('upstream aborted'), { code: 'ABORTED' }),
      agent: { session: { id: DISC } },
    })
    h.disposed({ id: DISC })

    expect(h.emitted).toEqual([])
    expect(errors).toEqual(['boom', 'upstream aborted'])
    expect(activityListener).not.toHaveBeenCalled()

    // 正对照:同一 bridge 上普通会话 idle 仍广播 session/end,证明 emitted 收集器有效。
    h.agentStatus({ status: 'idle', agent: { session: { id: 'huaanwork-user-normal' } } })
    expect(h.emitted).toEqual([{ event: 'session/end', ok: true, sessionId: 'huaanwork-user-normal' }])
  } finally {
    disposeObserver()
  }
})

test('bridge forwards ordinary and known child activity before child early returns, never for discovery/kb-organize', async () => {
  const CHILD = 'child-known-1'
  const childRuns = createChildRunsHarness([CHILD])
  const events: SkillDiscoveryTurnActivityEvent[] = []
  const order: string[] = []
  const h = createBridgeHarness({
    huaanworkSubagentRuns: childRuns.runs,
    huaanworkOnTurnActivity: ((event: SkillDiscoveryTurnActivityEvent) => {
      order.push(`forward:${event.kind}:${event.sessionId}`)
      events.push(event)
    }) satisfies SkillDiscoveryTurnActivityListener,
  })
  childRuns.runs.startTool.mockImplementation(() => {
    order.push('runs:startTool')
  })
  childRuns.runs.noteChildError.mockImplementation(() => {
    order.push('runs:noteChildError')
  })

  // 1. 普通会话 tool/start 含 arguments 与 isChild:false。
  await h.execute(
    { name: 'read', callId: 'c-user', arguments: { path: 'a.ts' }, agent: { session: { id: 'u1' } } },
    async () => ({ isError: false, content: [{ type: 'text', text: 'ok' }] }),
  )
  expect(events.at(-1)).toEqual({
    kind: 'tool/start',
    sessionId: 'u1',
    toolName: 'read',
    arguments: { path: 'a.ts' },
    isChild: false,
    timestamp: expect.any(Number),
  })

  // 2. 已知 child 会话 tool/start 含 arguments 与 isChild:true,且先于 child 分支 startTool。
  await h.execute(
    { name: 'grep', callId: 'c-child', arguments: { pattern: 'x' }, agent: { session: { id: CHILD } } },
    async () => ({ isError: false, content: [{ type: 'text', text: 'hit' }] }),
  )
  expect(events.at(-1)).toEqual({
    kind: 'tool/start',
    sessionId: CHILD,
    toolName: 'grep',
    arguments: { pattern: 'x' },
    isChild: true,
    timestamp: expect.any(Number),
  })
  expect(childRuns.runs.startTool).toHaveBeenCalledWith(CHILD, { name: 'grep', callId: 'c-child' })
  expect(order.lastIndexOf(`forward:tool/start:${CHILD}`)).toBeLessThan(order.lastIndexOf('runs:startTool'))

  // arguments 为 undefined 时条件展开省略 arguments 键(exactOptionalPropertyTypes 契约)。
  await h.execute(
    { name: 'read', callId: 'c-noargs', agent: { session: { id: 'u1' } } },
    async () => ({ isError: false, content: [{ type: 'text', text: 'ok' }] }),
  )
  const noArgsEvent = events.at(-1)
  expect(noArgsEvent?.kind).toBe('tool/start')
  expect(noArgsEvent !== undefined && 'arguments' in noArgsEvent).toBe(false)

  // 3. turn/end 含 reasonKind 与 isChild:普通与已知 child 都转发(child 在提前 return 前转发)。
  h.sessionEvent({ id: 'u1' }, { type: 'turn/end', data: { reason: { kind: 'completed' } } })
  expect(events.at(-1)).toEqual({
    kind: 'turn/end',
    sessionId: 'u1',
    reasonKind: 'completed',
    isChild: false,
    timestamp: expect.any(Number),
  })
  h.sessionEvent({ id: CHILD }, { type: 'turn/end', data: { reason: { kind: 'aborted' } } })
  expect(events.at(-1)).toEqual({
    kind: 'turn/end',
    sessionId: CHILD,
    reasonKind: 'aborted',
    isChild: true,
    timestamp: expect.any(Number),
  })
  h.sessionEvent({ id: 'u1' }, { type: 'turn/end', data: {} })
  expect(events.at(-1)).toMatchObject({ kind: 'turn/end', sessionId: 'u1', reasonKind: undefined, isChild: false })

  // 4. agent/error 含 isChild:child 会话既转发给观察器,又照旧写 runs.noteChildError,且顺序在前。
  h.agentError({ error: new Error('parent boom'), agent: { session: { id: 'u1' } } })
  expect(events.at(-1)).toEqual({
    kind: 'agent/error',
    sessionId: 'u1',
    message: 'parent boom',
    isChild: false,
    timestamp: expect.any(Number),
  })
  expect(h.emitted).toContainEqual({ event: 'session/end', ok: false, error: 'parent boom', sessionId: 'u1' })

  h.agentError({ error: new Error('child\n  boom'), agent: { session: { id: CHILD } } })
  expect(events.at(-1)).toEqual({
    kind: 'agent/error',
    sessionId: CHILD,
    message: 'child boom',
    isChild: true,
    timestamp: expect.any(Number),
  })
  expect(childRuns.runs.noteChildError).toHaveBeenCalledWith(CHILD, 'child boom')
  expect(order.lastIndexOf(`forward:agent/error:${CHILD}`)).toBeLessThan(order.lastIndexOf('runs:noteChildError'))
  expect(h.emitted.some((event) => event.event === 'session/end' && event.sessionId === CHILD)).toBe(false)

  // 5. session/disposed 转发(不带 isChild 字段)。
  h.disposed({ id: 'u1' })
  expect(events.at(-1)).toEqual({ kind: 'session/disposed', sessionId: 'u1', timestamp: expect.any(Number) })
  expect(events.some((event) => event.kind === 'session/disposed' && event.sessionId === 'u1')).toBe(true)

  // 6. 发现槽与整理槽绝不触发回调。
  const countBeforeSlots = events.length
  for (const slotId of [DISC, ORG, 'huaanwork-skill-discovery-other']) {
    await h.execute(
      { name: 'skill_discovery_get_cluster', arguments: { a: 1 }, agent: { session: { id: slotId } } },
      async () => ({ isError: false, content: [] }),
    )
    h.sessionEvent({ id: slotId }, { type: 'turn/end', data: { reason: { kind: 'completed' } } })
    h.agentError({ error: new Error('slot boom'), agent: { session: { id: slotId } } })
    h.disposed({ id: slotId })
    expect(isKbOrganizeSessionId(slotId) || isSkillDiscoverySessionId(slotId)).toBe(true)
  }
  expect(events.length).toBe(countBeforeSlots)
  expect(events.every((event) => !isSkillDiscoverySessionId(event.sessionId) && !isKbOrganizeSessionId(event.sessionId))).toBe(true)
})

test('observer exceptions never interrupt primary tool, session/event, agent/error or disposed flows', async () => {
  const CHILD = 'child-known-2'
  const childRuns = createChildRunsHarness([CHILD])
  const releaseLease = vi.fn()
  const h = createBridgeHarness({
    huaanworkSubagentRuns: childRuns.runs,
    huaanworkSystemSkillLeases: {
      release: releaseLease,
      releaseOnIdle: vi.fn(),
    },
    huaanworkOnTurnActivity: () => {
      throw new Error('observer boom')
    },
  })

  let nextCalls = 0
  const result = await h.execute(
    { name: 'read', callId: 'c1', arguments: { path: 'a.md' }, agent: { session: { id: 'u-main' } } },
    async () => {
      nextCalls += 1
      return { isError: false, content: [{ type: 'text', text: 'file body' }] }
    },
  )
  expect(nextCalls).toBe(1)
  expect(result.content).toEqual([{ type: 'text', text: 'file body' }])
  expect(h.emitted.some((event) => event.event === 'tool/start' && event.sessionId === 'u-main')).toBe(true)
  expect(h.emitted.some((event) => event.event === 'tool/end' && event.sessionId === 'u-main')).toBe(true)

  expect(() => h.sessionEvent({ id: 'u-main' }, { type: 'turn/end', data: { reason: { kind: 'aborted' } } })).not.toThrow()
  expect(releaseLease).toHaveBeenCalledWith('u-main', { clearGoal: true })

  expect(() => h.agentError({ error: new Error('real failure'), agent: { session: { id: 'u-main' } } })).not.toThrow()
  expect(h.emitted).toContainEqual({ event: 'session/end', ok: false, error: 'real failure', sessionId: 'u-main' })

  expect(() => h.disposed({ id: 'u-main' })).not.toThrow()
  expect(childRuns.runs.startTool).toBeDefined()
  expect(h.emitted.some((event) => event.event === 'session/end' && event.sessionId === CHILD)).toBe(false)
})

test('discovery activity registry replaces per id and disposers check identity', () => {
  const seen: string[] = []
  const disposeOld = registerSkillDiscoveryActivity(DISC, { noteError: (m) => seen.push(`old:${m}`) })
  const disposeNew = registerSkillDiscoveryActivity(DISC, { noteError: (m) => seen.push(`new:${m}`) })
  disposeOld()
  noteSkillDiscoveryError(DISC, 'first')
  expect(seen).toEqual(['new:first'])

  disposeNew()
  disposeNew()
  noteSkillDiscoveryError(DISC, 'after-dispose')
  noteSkillDiscoveryError(undefined, 'no-id')
  noteSkillDiscoveryError('', 'empty-id')
  noteSkillDiscoveryError('huaanwork-skill-discovery-unregistered', 'other')
  expect(seen).toEqual(['new:first'])
})

test('holders registers huaanworkOnTurnActivity on Cordis context including undefined reset', () => {
  expect(HUAANWORK_CONTEXT_PROPS).toContain('huaanworkOnTurnActivity')
  installContextHolders()
  const ctx = new Context()
  const listener: SkillDiscoveryTurnActivityListener = () => undefined
  ctx.huaanworkOnTurnActivity = listener
  expect(ctx.huaanworkOnTurnActivity).toBe(listener)
  ctx.huaanworkOnTurnActivity = undefined
  expect(ctx.huaanworkOnTurnActivity).toBeUndefined()
})

// —— 5b. limits.ts 硬 4 步上限 ——

function createLimitsHarness() {
  const emitted: Record<string, unknown>[] = []
  const listeners: Record<string, Listener[]> = {}
  applyLimits({
    huaanworkEmit(event) {
      emitted.push(event as Record<string, unknown>)
    },
    on(event, listener) {
      pushListener(listeners, event, listener as Listener)
    },
  })
  const preExecute = listeners['tools/pre-execute']?.[0] as unknown as (
    execution: { name: string; arguments: unknown; agent?: { session?: { id?: string }; cancel?: (reason: unknown) => void } },
    next: () => Promise<{ kind: string; reason?: string }>,
  ) => Promise<{ kind: string; reason?: string }>
  const onToolResult = listeners['tools/result']?.[0] as unknown as (
    execution: { name: string; arguments: unknown; agent: { session: { id: string }; cancel: (reason: unknown) => void } },
    result: { isError: boolean },
  ) => void
  return { emitted, preExecute, onToolResult }
}

test('limits allows discovery steps 1-4 and on step 5 denies, cancels via hook and notifies observer without session/end', async () => {
  const { emitted, preExecute } = createLimitsHarness()
  const errors: string[] = []
  const dispose = registerSkillDiscoveryActivity(DISC, { noteError: (m) => errors.push(m) })
  const cancels: unknown[] = []
  // 同一个 agent 对象反复调用同一工具同一参数(含重复 get_cluster / 校验失败重试)也必须计步。
  const agent = { session: { id: DISC }, cancel: (reason: unknown) => cancels.push(reason) }
  let nextCalls = 0
  const next = async () => {
    nextCalls += 1
    return { kind: 'allow' }
  }
  try {
    for (let step = 1; step <= 4; step += 1) {
      const outcome = await preExecute({ name: 'skill_discovery_emit_candidate', arguments: { retry: true }, agent }, next)
      expect(outcome).toEqual({ kind: 'allow' })
    }
    expect(nextCalls).toBe(4)
    expect(cancels).toEqual([])
    expect(errors).toEqual([])

    const fifth = await preExecute({ name: 'skill_discovery_emit_candidate', arguments: { retry: true }, agent }, next)
    expect(fifth).toEqual({ kind: 'deny', reason: 'skill-discovery-step-limit' })
    expect(nextCalls).toBe(4)
    expect(cancels).toEqual([{ kind: 'hook', reason: 'skill-discovery-step-limit' }])
    expect(errors).toEqual(['skill-discovery-step-limit'])
    expect(emitted).toEqual([])

    // 第 6 次仍拒绝且不广播 session/end。
    const sixth = await preExecute({ name: 'skill_discovery_get_cluster', arguments: {}, agent }, next)
    expect(sixth.kind).toBe('deny')
    expect(emitted).toEqual([])

    // 每 Agent 计数:同一会话新起的 agent 对象从第 1 步重新计。
    const freshAgent = { session: { id: DISC }, cancel: (reason: unknown) => cancels.push(reason) }
    expect(await preExecute({ name: 'skill_discovery_get_cluster', arguments: {}, agent: freshAgent }, next))
      .toEqual({ kind: 'allow' })

    // 正对照:同一 limits 实例上普通用户会话连调 6 次工具不受 4 步限制。
    let userNext = 0
    const userAgent = { session: { id: 'huaanwork-user-steps' }, cancel: (reason: unknown) => cancels.push(reason) }
    for (let i = 0; i < 6; i += 1) {
      expect(await preExecute({ name: 'read', arguments: { path: `f${i}` }, agent: userAgent }, async () => {
        userNext += 1
        return { kind: 'allow' }
      })).toEqual({ kind: 'allow' })
    }
    expect(userNext).toBe(6)
  } finally {
    dispose()
  }
})

test('limits never broadcasts session/end for discovery repeated-failure stops either', () => {
  const { emitted, onToolResult } = createLimitsHarness()
  const errors: string[] = []
  const dispose = registerSkillDiscoveryActivity(DISC, { noteError: (m) => errors.push(m) })
  try {
    const agent = { session: { id: DISC }, cancel: (_reason: unknown) => undefined }
    for (let i = 0; i < 3; i += 1) {
      onToolResult({ name: 'skill_discovery_emit_candidate', arguments: { bad: 1 }, agent }, { isError: true })
    }
    expect(emitted).toEqual([])
    expect(errors).toContain('same tool and key args failed 3 times')
  } finally {
    dispose()
  }
})

// —— 5c. model.ts 工具注册与 8,192 完成预算 ——

function modelUserOptions(overrides: Partial<GenerateOptions> = {}): GenerateOptions {
  return {
    provider: 'deepseek-official',
    model: 'qwen',
    messages: [
      {
        id: 'm1' as NonNullable<GenerateOptions['messages'][number]['id']>,
        role: 'user',
        content: [{ type: 'text', text: 'hello' }],
        source: { kind: 'user' },
      },
    ],
    ...overrides,
  }
}

function sseTextResponse(): Response {
  const body = `data: ${JSON.stringify({ choices: [{ delta: { content: 'ok' } }] })}\n\ndata: [DONE]\n\n`
  return new Response(body, { headers: { 'content-type': 'text/event-stream' } })
}

test('model isRegisteredToolName allows discovery tools and serializeRequest caps discovery max_tokens at 8192', async () => {
  expect(isRegisteredToolName('skill_discovery_get_cluster')).toBe(true)
  expect(isRegisteredToolName('skill_discovery_emit_candidate')).toBe(true)
  expect(isRegisteredToolName('skill_discovery_unknown')).toBe(false)

  const profileDir = tmpDir('huaanwork-disc-model-profile-')
  writeFileSync(join(profileDir, 'huaanwork-settings.json'), JSON.stringify({ api_key: '', model: 'qwen' }), 'utf8')
  const originalFetch = globalThis.fetch
  const originalProfileDir = process.env.HUAANWORK_PROFILE_DIR
  const bodies: Record<string, unknown>[] = []
  process.env.HUAANWORK_PROFILE_DIR = profileDir
  globalThis.fetch = async (_input, init) => {
    bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>)
    return sseTextResponse()
  }

  try {
    const adapter = new HuaAnWorkAdapter()
    const stream = async (overrides: Partial<GenerateOptions>) => {
      let count = 0
      for await (const chunk of adapter.stream(modelUserOptions(overrides))) {
        void chunk
        count += 1
      }
      expect(count).toBeGreaterThan(0)
    }

    // 发现槽:不传 maxTokens 得 8,192(绕过 16,384 下限);传更大被夹到 8,192;传更小保留更小值。
    type SessionIdOpt = NonNullable<GenerateOptions['sessionId']>
    await stream({ sessionId: DISC as SessionIdOpt })
    await stream({ sessionId: DISC as SessionIdOpt, maxTokens: 32_000 })
    await stream({ sessionId: 'huaanwork-skill-discovery-prefix-test' as SessionIdOpt, maxTokens: 4_096 })
    expect(bodies.map((body) => body.max_tokens)).toEqual([8_192, 8_192, 4_096])

    // 普通会话与未带 sessionId 会话:维持 Math.max(..., 16_384) 下限。
    bodies.length = 0
    await stream({ sessionId: 'huaanwork-user-normal' as SessionIdOpt })
    await stream({ sessionId: 'huaanwork-user-normal' as SessionIdOpt, maxTokens: 4_096 })
    await stream({ maxTokens: 32_000 })
    expect(bodies.map((body) => body.max_tokens)).toEqual([16_384, 16_384, 32_000])
  } finally {
    globalThis.fetch = originalFetch
    if (originalProfileDir === undefined) delete process.env.HUAANWORK_PROFILE_DIR
    else process.env.HUAANWORK_PROFILE_DIR = originalProfileDir
  }
})

// —— 6. 防御性 origin、清扫保护、受保护根与 5 处钩子/提示词跳过(§5.3 #9–#11) ——

test('turnOriginForSession uses the discovery defensive branch and TurnAnchor origin accepts skill-discovery', () => {
  expect(turnOriginForSession(DISC)).toBe('skill-discovery')
  expect(turnOriginForSession('huaanwork-skill-discovery-other')).toBe('skill-discovery')
  expect(turnOriginForSession(ORG)).toBe('knowledge')
  expect(turnOriginForSession('huaanwork-auto-x-y')).toBe('automation')
  expect(turnOriginForSession('huaanwork-0123456789abcdef')).toBe('advanced')

  const store = createTurnAnchorStore()
  store.register({ sessionId: 's-disc-origin-type', clientMessageId: 'cm1', origin: 'skill-discovery' })
  expect(store.notePreStep('s-disc-origin-type', [userMessage('cm1')], 't1')).toMatchObject({
    origin: 'skill-discovery',
    clientMessageId: 'cm1',
  })
})

test('turn anchor hooks skip discovery slots without occupying the 256-entry LRU', () => {
  const store = createTurnAnchorStore({ limit: 2 })
  store.notePreStep('s1', [userMessage('m1')], 't1')
  const noteSpy = vi.spyOn(store, 'notePreStep')
  const clearSpy = vi.spyOn(store, 'clearSession')
  const listeners: Record<string, Listener[]> = {}
  installTurnAnchorHooks({
    huaanworkTurnAnchors: store,
    on(event, listener) {
      pushListener(listeners, event, listener as Listener)
    },
  })

  const preStep = listeners['agent/pre-step']?.[0] as unknown as (
    payload: { agent?: unknown; messages?: unknown },
    next: () => unknown,
  ) => unknown
  let nextCalls = 0
  for (const id of [DISC, 'huaanwork-skill-discovery-other']) {
    preStep(
      { agent: { id, session: { id } }, messages: [userMessage('disc-1')] },
      () => {
        nextCalls += 1
        return 'end'
      },
    )
  }
  expect(nextCalls).toBe(2)
  expect(noteSpy).not.toHaveBeenCalled()

  store.notePreStep('s2', [userMessage('m2')], 't2')
  expect(store.current('s1')).toBeDefined()

  const disposed = listeners['session/disposed']?.[0] as unknown as (session: { id?: string }) => void
  disposed({ id: DISC })
  disposed({ id: 'huaanwork-skill-discovery-other' })
  expect(clearSpy).not.toHaveBeenCalled()
  disposed({ id: 's1' })
  expect(clearSpy).toHaveBeenCalledWith('s1')
})

test('result-artifact-tools does not mount result_present or write anchor LRU for discovery', () => {
  const store = createTurnAnchorStore({ limit: 2 })
  const noteSpy = vi.spyOn(store, 'notePreStep')
  const attachments = emptyAttachments()
  attachAgentTools(attachments, DISC, [RESULT_PRESENT_TOOL])
  // 非真空:即使预登记了 advanced 来源 pending 锚,发现分支也必须压过它(否则 notePreStep 会换锚成 advanced 并挂载)。
  store.register({ sessionId: DISC, clientMessageId: 'disc-claim', origin: 'advanced' })
  const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  try {
    const claim = makeResultPresentClaimed({ huaanworkTurnAnchors: store, huaanworkAttachments: attachments })
    claim({ agent: { session: { id: DISC } }, message: userMessage('disc-claim') } as never)
    expect(isAgentToolAttached(attachments, DISC, RESULT_PRESENT_TOOL)).toBe(false)
    expect(store.current(DISC)).toBeUndefined()
    expect(noteSpy.mock.calls.some((call) => call[0] === DISC)).toBe(false)

    // 正对照:普通高级会话仍调用 notePreStep 并挂载 result_present。
    store.register({ sessionId: 's-advanced', clientMessageId: 'adv-1', origin: 'advanced' })
    claim({ agent: { session: { id: 's-advanced' } }, message: userMessage('adv-1') } as never)
    expect(noteSpy.mock.calls.some((call) => call[0] === 's-advanced')).toBe(true)
    expect(isAgentToolAttached(attachments, 's-advanced', RESULT_PRESENT_TOOL)).toBe(true)
  } finally {
    errorSpy.mockRestore()
  }
})

test('expert-team-dispatch does not mount expert_team_dispatch or write anchor LRU for discovery even with active team', () => {
  const store = createTurnAnchorStore({ limit: 2 })
  const noteSpy = vi.spyOn(store, 'notePreStep')
  const attachments = emptyAttachments()
  attachAgentTools(attachments, DISC, [EXPERT_TEAM_DISPATCH_TOOL])
  const activeBySession = vi.fn((sessionId: string) => {
    if (sessionId === DISC || sessionId === 's-team') {
      return { status: 'running', clientMessageId: 'team-msg-1', teamRunId: 'tr-1' }
    }
    return undefined
  })
  const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  try {
    const claim = makeExpertTeamClaimed({
      huaanworkTurnAnchors: store,
      huaanworkAttachments: attachments,
      huaanworkExpertTeamRuns: { activeBySession } as never,
      huaanworkExpertTeamCoordinator: { isLeaseValid: () => true },
    })
    claim({
      agent: { session: { id: DISC } },
      message: userMessage('team-msg-1'),
      turn: 1,
    } as never)
    expect(isAgentToolAttached(attachments, DISC, EXPERT_TEAM_DISPATCH_TOOL)).toBe(false)
    expect(store.current(DISC)).toBeUndefined()
    expect(noteSpy.mock.calls.some((call) => call[0] === DISC)).toBe(false)

    // 正对照:普通会话命中同一 active run 夹具时会挂载 expert_team_dispatch(证明跳过来自发现分支)。
    claim({
      agent: { session: { id: 's-team' } },
      message: userMessage('team-msg-1'),
      turn: 1,
    } as never)
    expect(noteSpy.mock.calls.some((call) => call[0] === 's-team')).toBe(true)
    expect(isAgentToolAttached(attachments, 's-team', EXPERT_TEAM_DISPATCH_TOOL)).toBe(true)
  } finally {
    errorSpy.mockRestore()
  }
})

test('knowledge claimed-hook skips discovery pending/frozen state and KB tools', () => {
  const attachments = emptyAttachments()
  attachAgentTools(attachments, DISC, [...KB_QUERY_TOOLS])
  const pending = new Map<string, Map<string, FrozenSnapshot>>([
    [DISC, new Map([['disc-msg-1', { kbIds: ['kb1'], kbs: [{ id: 'kb1', name: 'KB1' }] }]])],
    ['u-kb', new Map([['u-kb-1', { kbIds: ['kb1'], kbs: [{ id: 'kb1', name: 'KB1' }] }]])],
  ])
  const frozen = new Map<string, FrozenSnapshot>()
  const defaults = new Map([[DISC, { kbIds: ['kb1'], version: 1 }]])
  const disposeKbHost = setKnowledgeHost({
    getRegisteredKnowledgeBaseIds: () => new Set(['kb1']),
    get: (id: string) => (id === 'kb1' ? { id: 'kb1', name: 'KB1' } : undefined),
  } as never)
  const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  try {
    const claim = makeKnowledgeAttachmentClaimed({
      huaanworkAttachments: attachments,
      huaanworkSessionKnowledge: defaults,
      huaanworkPendingTurnKb: pending as never,
      huaanworkFrozenTurnKb: frozen as never,
    })
    claim({ agent: { session: { id: DISC } }, message: userMessage('disc-msg-1') })
    for (const tool of KB_QUERY_TOOLS) {
      expect(isAgentToolAttached(attachments, DISC, tool)).toBe(false)
    }
    expect(pending.get(DISC)?.size).toBe(1)
    expect(frozen.has(DISC)).toBe(false)

    // 正对照:普通会话消费 pending / 写 frozen / 挂载 KB 检索工具。
    claim({ agent: { session: { id: 'u-kb' } }, message: userMessage('u-kb-1') })
    for (const tool of KB_QUERY_TOOLS) {
      expect(isAgentToolAttached(attachments, 'u-kb', tool)).toBe(true)
    }
    expect(pending.has('u-kb')).toBe(false)
    expect(frozen.has('u-kb')).toBe(true)
  } finally {
    errorSpy.mockRestore()
    disposeKbHost()
  }
})

type FrozenSnapshot = { kbIds: readonly string[]; kbs: readonly { id: string; name: string }[] }

test('knowledge-prompt returns empty string for discovery slots even when frozen KB state exists', () => {
  const frozen = new Map<string, FrozenSnapshot>([
    [DISC, { kbIds: ['kb1'], kbs: [{ id: 'kb1', name: '内部库' }] }],
    ['huaanwork-skill-discovery-other', { kbIds: ['kb1'], kbs: [{ id: 'kb1', name: '内部库' }] }],
    ['u-kb-normal', { kbIds: ['kb1'], kbs: [{ id: 'kb1', name: '内部库' }] }],
  ])
  expect(knowledgePromptText({ huaanworkFrozenTurnKb: frozen as never }, DISC)).toBe('')
  expect(knowledgePromptText({ huaanworkFrozenTurnKb: frozen as never }, 'huaanwork-skill-discovery-other')).toBe('')
  expect(knowledgePromptText({ huaanworkFrozenTurnKb: frozen as never }, 'u-kb-normal')).toContain('内部库')
})

function virtualSweepFileSystem(headers: Map<string, Record<string, unknown>>, removed: string[]) {
  return {
    async readdir(path: string): Promise<Dirent[]> {
      const children = new Map<string, boolean>() // name -> isDirectory
      for (const filePath of headers.keys()) {
        if (!filePath.startsWith(`${path}/`)) continue
        const rest = filePath.slice(path.length + 1)
        const slash = rest.indexOf('/')
        if (slash >= 0) {
          children.set(rest.slice(0, slash), true)
        } else if (!children.has(rest)) {
          children.set(rest, false)
        }
      }
      return [...children.entries()].map(([name, isDirectory]) => ({
        name,
        isDirectory: () => isDirectory,
        isFile: () => !isDirectory,
      })) as unknown as Dirent[]
    },
    async readEntryNames(path: string): Promise<string[]> {
      const names: string[] = []
      for (const filePath of headers.keys()) {
        if (filePath.startsWith(`${path}/`) && !filePath.slice(path.length + 1).includes('/')) {
          names.push(filePath.slice(path.length + 1))
        }
      }
      return names
    },
    async readHeader(path: string): Promise<Record<string, unknown> | undefined> {
      return headers.get(path)
    },
    async remove(path: string): Promise<void> {
      removed.push(path)
      for (const key of [...headers.keys()]) {
        if (key === path || key.startsWith(`${path}/`)) headers.delete(key)
      }
    },
  }
}

test('sweepProjectLegacySessions keeps discovery prefix and protectedRoots shields discovery neutral root', async () => {
  const profile = tmpDir('huaanwork-disc-sweep-profile-')
  const project = tmpDir('huaanwork-disc-sweep-project-')
  const sessionsRoot = join(tmpDir('huaanwork-disc-sweep-home-'), 'sessions')
  const discoveryRoot = resolve(neutralSkillDiscoveryRootPath(profile))

  // A. 同一目录下发现前缀(固定槽 + 任意发现前缀)与普通会话并存:只删普通会话。
  const sharedDir = join(sessionsRoot, 'proj-dir')
  const discFile = join(sharedDir, 'disc.jsonl')
  const otherDiscFile = join(sharedDir, 'disc-other.jsonl')
  const normalFile = join(sharedDir, 'normal.jsonl')
  const headersA = new Map<string, Record<string, unknown>>([
    [discFile, { id: DISC, cwd: join(project, 'notes') }],
    [otherDiscFile, { id: 'huaanwork-skill-discovery-other', cwd: join(project, 'notes') }],
    [normalFile, { id: 'huaanwork-0123456789abcdef', cwd: join(project, 'notes') }],
  ])
  const removedA: string[] = []
  const sweptA = await sweepProjectLegacySessions(
    sessionsRoot,
    [project],
    new Set(),
    [],
    virtualSweepFileSystem(headersA, removedA) as never,
  )
  expect(sweptA.removed).toBe(1)
  expect(removedA).toEqual([normalFile])

  // B. 项目根是发现中立根的祖先目录:不带 protectedRoots 会误删(对照),带上 protectedRoots 完整保留。
  // 此处用非发现前缀 id 隔离验证「目录 protectedRoots」判据本身(不被 shouldKeepSession 前缀规则短路)。
  const discNeutralFile = join(sessionsRoot, 'disc-neutral', 'legacy.jsonl')
  const buildHeaders = () => new Map<string, Record<string, unknown>>([
    [discNeutralFile, { id: 'legacy-session-in-discovery-root', cwd: discoveryRoot }],
  ])
  const controlRemoved: string[] = []
  const controlHeaders = buildHeaders()
  const control = await sweepProjectLegacySessions(
    sessionsRoot,
    [profile],
    new Set(),
    [],
    virtualSweepFileSystem(controlHeaders, controlRemoved) as never,
  )
  expect(control.removed).toBe(1)
  expect(controlRemoved).toEqual([discNeutralFile])

  const shieldRemoved: string[] = []
  const shieldHeaders = buildHeaders()
  const shielded = await sweepProjectLegacySessions(
    sessionsRoot,
    [profile],
    new Set(),
    [discoveryRoot],
    virtualSweepFileSystem(shieldHeaders, shieldRemoved) as never,
  )
  expect(shielded.removed).toBe(0)
  expect(shieldRemoved).toEqual([])
})

test('huaanwork-host/index.ts includes neutralSkillDiscoveryRootPath in protectedRoots', () => {
  const source = readFileSync(new URL('../../src/huaanwork-host/index.ts', import.meta.url), 'utf8')
  expect(source).toMatch(/neutralSkillDiscoveryRootPath/)
  const protectedBlock = source.match(/protectedRoots[\s\S]{0,1200}?\[([\s\S]*?)\]\s*,/)?.[1]
    ?? source.match(/sweepProjectLegacySessionsOncePerProcess\([\s\S]*?\[([\s\S]*?)\]/)?.[1]
  expect(protectedBlock).toBeDefined()
  expect(protectedBlock).toContain('neutralSkillDiscoveryRootPath(config.profileDir)')
})

test('all six session RPCs reject reserved discovery and kb-organize session IDs without side effects', async () => {
  const root = tmpDir('huaanwork-disc-reserved-rpc-')
  const routeCtx = {
    dshHome: join(root, 'dsh'),
    profileDir: root,
    pluginInventoryScope: 'fixture-scope',
    workspaceRoot: { current: join(root, 'workspace') },
    emit: () => undefined,
    logger: () => undefined,
    requestRestart: async () => true,
  }
  const reservedIds = [DISC, 'huaanwork-skill-discovery-other', ORG]
  for (const id of reservedIds) {
    const cancelSpy = vi.fn()
    const setPlanModeSpy = vi.fn()
    const liveAgent = { id, status: 'running', cancel: cancelSpy }
    const runtimeCtx = {
      agents: { list: () => [liveAgent] },
      get: (key: string) => (key === 'planMode' ? { set: setPlanModeSpy } : undefined),
    } as never

    await expect(
      sessionSend(runtimeCtx, routeCtx, { sessionId: id, tabId: 'tab-1', text: 'hi' }),
    ).rejects.toThrow(/reserved-session-id/)
    expect(() => sessionCancel(runtimeCtx, routeCtx, { sessionId: id })).toThrow(/reserved-session-id/)
    await expect(sessionOpen(routeCtx, { sessionId: id })).rejects.toThrow(/reserved-session-id/)
    await expect(sessionRemove(runtimeCtx, routeCtx, { sessionId: id })).rejects.toThrow(/reserved-session-id/)
    await expect(sessionResume(runtimeCtx, routeCtx, { sessionId: id })).rejects.toThrow(/reserved-session-id/)
    expect(() => sessionExitPlanMode(runtimeCtx, routeCtx, { sessionId: id })).toThrow(/reserved-session-id/)
    expect(setPlanModeSpy).not.toHaveBeenCalled()
    expect(cancelSpy).not.toHaveBeenCalled()
  }
})
