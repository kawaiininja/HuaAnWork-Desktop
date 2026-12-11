import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { afterEach, describe, expect, test, vi } from 'vitest'
import {
  childrenOf,
  registerChildSession,
  resetChildSessionRegistry,
} from '../../src/huaanwork-host/child-sessions.ts'
import { freshSessionIdFor, sessionIdFor } from '../../src/huaanwork-host/session-id.ts'
import {
  attachAgentTools,
  emptyAttachments,
  isAgentToolAttached,
} from '../../src/huaanwork-guardrails/agent-attachments.ts'
import { EXPERT_TEAM_DISPATCH_TOOL } from '../../src/huaanwork-guardrails/expert-team-dispatch.ts'
import { createExpertTeamRunRegistry } from '../../src/huaanwork-host/expert-team/runs.ts'
import {
  bindExpertTeamObserver,
  createExpertTeamTurnObserver,
} from '../../src/huaanwork-host/expert-team/observer.ts'
import { validTeam } from '../fixtures/expert-team/team.ts'
import { apply as applySkills, setBundledSkillRegistrar } from '../../src/huaanwork-guardrails/skills.ts'
import {
  apply as applyPresentAs,
} from '../../src/huaanwork-guardrails/present-as.ts'
import {
  createSystemSkillLeaseStore,
  systemSkillLeaseKindOf,
  type SystemSkillLeaseStore,
} from '../../src/huaanwork-host/system-skill-leases.ts'
import { createTurnAnchorStore } from '../../src/huaanwork-host/turn-anchors.ts'
import {
  answerRouteInput,
  apply as applyRouteTools,
  noteInvalidRoute,
  releaseRouteInput,
  resetRouteToolState,
} from '../../src/huaanwork-guardrails/route-tool-plugin.ts'
import {
  releaseSessionRuntime,
  sendToAgent,
  sessionAnswerApproval,
  sessionAnswerInput,
  sessionCancel,
  sessionExitPlanMode,
  sessionList,
  sessionNew,
  sessionOpen,
  sessionRemove,
  sessionResume,
  sessionSend,
  setAgentsDirectory,
  type ListedAgent,
  type SessionRuntimeContext,
} from '../../src/huaanwork-host/sessions.ts'
import { setUserSkillToggle } from '../../src/huaanwork-host/skill-local-state.ts'
import { openWorkspace } from '../../src/huaanwork-host/workspace.ts'
import type { RouteContext } from '../../src/huaanwork-host/routes.ts'
import { ROUTE_TABLE } from '../../src/huaanwork-host/routes.ts'
import {
  apply as applyQuestionAnswerer,
  resetQuestionAnswererState,
} from '../../src/huaanwork-guardrails/question-answerer.ts'
import {
  emptySettings,
  readHuaanworkSettings,
  readHuaanworkSettingsSync,
  writeHuaanworkSettings,
} from '../../src/huaanwork-host/settings.ts'
import { assertStreamNetworkAllowed } from '../../src/huaanwork-host/net-gate.ts'
import { neutralSessionsBaseDir, neutralWorkspaceRoot } from '../../src/huaanwork-host/workspace-state.ts'
import { sessionWorkspaceRoot } from '../../src/huaanwork-guardrails/sandbox-cwd.ts'
import { createTurnScheduler, type TurnScheduler } from '../../src/huaanwork-host/turn-scheduler.ts'
import type { RpcEvent } from '../../src/client-huaanwork/rpc-types.ts'
import { sweepProjectLegacySessions } from '../../src/huaanwork-host/session-sweep.ts'
import { ACTIVATION_CLEANUP_TIMEOUT_MS } from '../../src/huaanwork-host/agent-package/host.ts'
import { CREATION_TOOLS } from '../../src/huaanwork-host/agent-package/creation.ts'
import { SKILL_CREATION_TOOLS } from '../../src/huaanwork-host/skill-creation.ts'
import { dispatchAt } from '../../src/huaanwork-host/agent-invoke.ts'
import type { AgentsHost } from '../../src/huaanwork-host/agents-host.ts'
import {
  HUAANWORK_SUBAGENT_RUN_ID,
  type SubagentActivationHandle,
} from '../../src/huaanwork-host/subagents-service.ts'
import {
  createSubagentRunRegistry,
  type SubagentRunRegistry,
} from '../../src/huaanwork-host/subagent-runs.ts'
import {
  hasAgentCreationDraftOnDisk,
  hasSkillCreationDraftOnDisk,
} from '../../src/huaanwork-host/skill-creation-drafts.ts'

// —— 用例移植自旧 sidecar session-history.test.ts(L61-69 / L115-153 / L220-241)
// 与 host.ts 会话 case 语义;存储 fixture 钉死读路径 <dshHome>/sessions ——

function makeRouteCtx(root: string, opts?: { workspace?: string }): RouteContext {
  return {
    dshHome: join(root, 'dsh'),
    profileDir: root,
    pluginInventoryScope: 'fixture-scope',
    workspaceRoot: { current: opts?.workspace ?? join(root, 'workspace') },
    emit: () => undefined,
    logger: () => undefined,
    requestRestart: async () => true,
  }
}

function makeDeferred<T = void>() {
  let resolve: (value: T) => void = () => undefined
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

/**
 * 生产侧 `createReleaseOnce` 的幂等语义:同一准入的释放器多次调用只生效一次。
 * `snapshot` 在释放回调内同步取一次值:生产代码先还原临时绑定再让出名额,
 * 这里用它钉住「还原发生在 release 之前」。
 */
function idempotentRelease(snapshot?: () => unknown) {
  const calls: string[] = []
  const snapshots: unknown[] = []
  let released = false
  return {
    calls,
    snapshots,
    release: () => {
      if (released) return
      released = true
      snapshots.push(snapshot?.())
      calls.push('release')
    },
  }
}

/** 手动 idle:每次 `whenIdle()` 登记一个回调,可对同一次触发多次以模拟迟到的重复通知。 */
function manualIdle() {
  const pending: (() => void)[] = []
  return {
    whenIdle: () =>
      (({
        then(onFulfilled: () => void) {
          pending.push(onFulfilled)
          return Promise.resolve()
        },
      }) as unknown) as Promise<void>,
    fire(index: number, times = 1): void {
      for (let i = 0; i < times; i += 1) pending[index]?.()
    },
  }
}

/** 单条 sessionSend 用例只关心门禁/分发时用的空闲调度器(不排队)。 */
function idleScheduler(): TurnScheduler {
  return createTurnScheduler({ maxConcurrentTurns: () => 8, modelExists: () => true })
}

function sessionLog(entries: Record<string, unknown>[]): string {  return `${entries.map((entry) => JSON.stringify(entry)).join('\n')}\n`
}

/** 造一条持久化会话日志到 <dshHome>/sessions/<dir>/<id>/session.jsonl;省略 `cwd` 时 header 不含该字段。 */
function writePersistedSession(dshHome: string, id: string, cwd?: string): void {
  const dir = join(dshHome, 'sessions', 'repo', id)
  mkdirSync(dir, { recursive: true })
  writeFileSync(
    join(dir, 'session.jsonl'),
    sessionLog([
      { type: 'session', version: 0, id, createdAt: 1_000, ...(cwd === undefined ? {} : { cwd }), delegationDepth: 0 },
      { type: 'user/message', seq: 1, time: 1_100, data: { role: 'user', content: [{ type: 'text', text: '旧任务' }], source: { kind: 'user' } } },
    ]),
    'utf8',
  )
}

/** fake ctx.agents:按 id 取 agent;create/resume 把 agent 注册进表(模拟注册表发布)。 */
function fakeAgentsRegistry() {
  const agents = new Map<string, ListedAgent & { followup: (message: unknown) => void }>()
  const calls: { method: 'create' | 'resume'; options: unknown }[] = []
  const ctx: SessionRuntimeContext = {
    huaanworkSessionModels: new Map(),
    huaanworkSessionRoots: new Map(),
    huaanworkTurnScheduler: createTurnScheduler({
      maxConcurrentTurns: () => 3,
      modelExists: () => true,
    }),
    agents: {
      get: (id) => agents.get(id),
      list: () => [...agents.values()],
      create: async (options) => {
        calls.push({ method: 'create', options })
        const sessionId = (options as { sessionId: string }).sessionId
        agents.set(sessionId, {
          id: sessionId,
          session: { id: sessionId },
          followup: () => undefined,
          whenIdle: async () => undefined,
          cancel: () => undefined,
        })
        return {}
      },
      resume: async (options) => {
        calls.push({ method: 'resume', options })
        const sessionId = (options as { resumeSessionId: string }).resumeSessionId
        agents.set(sessionId, {
          id: sessionId,
          session: { id: sessionId },
          followup: () => undefined,
          whenIdle: async () => undefined,
          cancel: () => undefined,
        })
        return {}
      },
    },
  }
  return { ctx, agents, calls }
}

/** catalog 目录:一个 `kind: 'agent'` 条目 + 固定人设(与既有 @agent 用例同一形状)。 */
function legacyCatalogDirectory(): { host: AgentsHost; restore: () => void } {
  const emptyDirectory = {
    list: () => ({ items: [] }),
    refresh: async () => ({ items: [] }),
    get: async () => undefined,
    setEnabled: () => undefined,
    addEndpoint: () => ({ ok: false as const, fieldErrors: [] }),
    removeEndpoint: () => undefined,
    snapshotForRuntime: () => ({ items: [] }),
  }
  const host = {
    ...emptyDirectory,
    list: () => ({
      items: [
        {
          name: 'legacy-assistant',
          source: 'catalog',
          kind: 'agent',
          description: '旧目录智能体',
          version: '1.0.0',
          permissions: [],
          enabled: true,
        },
      ],
    }),
    get: async () => ({ persona: '你是旧目录助手' }),
  } as unknown as AgentsHost
  setAgentsDirectory(host)
  return { host, restore: () => setAgentsDirectory(emptyDirectory as never) }
}

function legacyLiveAgent(
  sessionId: string,
  whenIdle?: () => Promise<void>,
): ListedAgent & { followup: (message: unknown) => void } {
  return {
    id: sessionId,
    session: { id: sessionId },
    followup: () => undefined,
    whenIdle: whenIdle ?? (async () => undefined),
  }
}

function legacyRunContext(options: {
  sessionId: string
  live: ListedAgent & { followup: (message: unknown) => void }
  registry: SubagentRunRegistry
  startActivation: (spec: { childId?: string; signal?: AbortSignal }) => Promise<SubagentActivationHandle>
}): SessionRuntimeContext {
  return {
    huaanworkTurnScheduler: idleScheduler(),
    huaanworkSessionModels: new Map(),
    huaanworkSessionRoots: new Map(),
    agents: {
      get: (id: string) => (id === options.sessionId ? options.live : undefined),
      list: () => [options.live],
    },
    subagents: { startActivation: options.startActivation },
    huaanworkSubagentRuns: options.registry,
  } as unknown as SessionRuntimeContext
}

function newRegistry(): SubagentRunRegistry {
  return createSubagentRunRegistry({ activityFlushMs: 0, emit: () => undefined })
}

let tmpRoot: string | undefined

function freshTmp(): string {
  tmpRoot = mkdtempSync(join(tmpdir(), 'huaanwork-sessions-spec-'))
  return tmpRoot
}

afterEach(() => {
  if (tmpRoot) {
    rmSync(tmpRoot, { recursive: true, force: true })
    tmpRoot = undefined
  }
  // 护栏插件把等待中的卡片/坏参数计数/计划目标登记在模块级 Map 上:逐用例复位。
  resetRouteToolState()
  resetQuestionAnswererState()
  resetChildSessionRegistry()
})

describe('sessionIdFor / freshSessionIdFor (旧 session-history.test.ts:L61-69)', () => {
  test('freshSessionIdFor keeps the stable prefix and adds a unique suffix', () => {
    const root = join(tmpdir(), 'huaanwork-fresh-id')
    const stable = sessionIdFor(root)
    expect(stable).toMatch(/^huaanwork-[0-9a-f]{16}$/)
    const fresh = freshSessionIdFor(root)
    expect(fresh.startsWith(stable)).toBe(true)
    expect(fresh).toMatch(/^huaanwork-[0-9a-f]{16}-[0-9a-f]{8}$/)
    expect(fresh).not.toBe(freshSessionIdFor(root))
  })

  test('sessionIdFor is stable across relative/absolute spellings of the same root', () => {
    expect(sessionIdFor('/tmp/demo')).toBe(sessionIdFor('/tmp/./demo'))
  })
})

describe('session.new (旧 host.ts:988-992)', () => {
  test('mints stable root for default session and isolated workspace-sessions roots for fresh neutral sessions', () => {
    const root = freshTmp()
    const routeCtx = makeRouteCtx(root)
    const stable = sessionNew(routeCtx, {})
    expect(stable.sessionId).toBe(sessionIdFor(routeCtx.workspaceRoot.current))
    expect(stable.cwd).toBe(routeCtx.workspaceRoot.current)
    const freshA = sessionNew(routeCtx, { fresh: true })
    const freshB = sessionNew(routeCtx, { fresh: true })
    expect(freshA.sessionId).not.toBe(freshB.sessionId)
    expect(freshA.sessionId).toMatch(/^huaanwork-[0-9a-f]{16}-[0-9a-f]{8}$/)
    expect(freshA.cwd).toBe(join(routeCtx.profileDir, 'workspace-sessions', freshA.sessionId))
    expect(freshB.cwd).toBe(join(routeCtx.profileDir, 'workspace-sessions', freshB.sessionId))
    expect(existsSync(freshA.cwd)).toBe(true)
    expect(existsSync(freshB.cwd)).toBe(true)
  })

  test('a fresh session with an existing project cwd keeps that cwd and mints no workspace-sessions root', () => {
    const root = freshTmp()
    const routeCtx = makeRouteCtx(root)
    const project = join(root, 'project-a')
    mkdirSync(project, { recursive: true })
    const created = sessionNew(routeCtx, { fresh: true, cwd: project })
    // 已有目录(非中立根)只换 id 后缀:不铸造兄弟根,连父容器都不该出现。
    expect(created.cwd).toBe(resolve(project))
    expect(created.sessionId.startsWith(`${sessionIdFor(project)}-`)).toBe(true)
    expect(existsSync(neutralSessionsBaseDir(routeCtx.profileDir))).toBe(false)
  })
})

describe('session.send 网络门禁 (旧 session-history.test.ts:L115-153)', () => {
  test('is gated to LAN model endpoints unless allow_network is on', async () => {
    const root = freshTmp()
    const routeCtx = makeRouteCtx(root)
    const remote = {
      models: [{ id: 'r', name: 'remote', base_url: 'https://api.example.com/v1', model: 'm', api_key: '' }],
      active_model_id: 'r',
    }
    await writeHuaanworkSettings(routeCtx.profileDir, remote)
    await expect(sessionSend({}, routeCtx, { text: 'do work', tabId: 'tab-gate' })).rejects.toThrow(/公网/)

    await writeHuaanworkSettings(routeCtx.profileDir, { ...remote, allow_network: true })
    const { ctx, agents } = fakeAgentsRegistry()
    agents.set('huaanwork', {
      id: 'huaanwork',
      session: { id: sessionIdFor(routeCtx.workspaceRoot.current) },
      followup: () => undefined,
      whenIdle: async () => undefined,
      cancel: () => undefined,
    })
    const sent = (await sessionSend(ctx, routeCtx, { text: 'do work', tabId: 'tab-a' })) as { queued: boolean; sessionId: string }
    expect(sent.queued).toBe(true)

    await writeHuaanworkSettings(routeCtx.profileDir, {
      models: [{ id: 'l', name: 'local', base_url: 'http://127.0.0.1:11434/v1', model: 'm', api_key: '' }],
      active_model_id: 'l',
    })
    const local = (await sessionSend(ctx, routeCtx, { text: 'again', tabId: 'tab-a' })) as { queued: boolean }
    expect(local.queued).toBe(true)
  })

  test('requires params.text when no at/skill', async () => {
    const root = freshTmp()
    await expect(sessionSend({}, makeRouteCtx(root), { tabId: 'tab-a' })).rejects.toThrow(/requires params.text/)
  })

  test('followups the channel agent and waits idle', async () => {
    const root = freshTmp()
    const routeCtx = makeRouteCtx(root)
    const received: unknown[] = []
    const channelAgent: ListedAgent = {
      id: 'huaanwork',
      followup: (message) => received.push(message),
      whenIdle: async () => undefined,
    }
    const ctx: SessionRuntimeContext = { huaanworkTurnScheduler: idleScheduler(), agents: { get: (id) => (id === 'huaanwork' ? channelAgent : undefined), list: () => [channelAgent] } }
    const sent = (await sessionSend(ctx, routeCtx, { text: '你好', tabId: 'tab-a' })) as { queued: boolean; sessionId: string }
    expect(sent.queued).toBe(true)
    expect(sent.sessionId).toBe(sessionIdFor(routeCtx.workspaceRoot.current))
    expect(received).toHaveLength(1)
    const message = received[0] as { role: string; content: { type: string; text: string }[]; source: { kind: string } }
    expect(message.role).toBe('user')
    expect(message.content[0]).toEqual({ type: 'text', text: '你好' })
    expect(message.source).toEqual({ kind: 'user' })
  })

  test('sendToAgent returns after followup and detaches @ tools only after idle', async () => {
    const root = freshTmp()
    const routeCtx = makeRouteCtx(root)
    const sessionId = 'huaanwork-0123456789abcdef'
    const maps = emptyAttachments()
    let releaseIdle: () => void = () => {}
    const idle = new Promise<void>((resolve) => {
      releaseIdle = resolve
    })
    const agent: ListedAgent = {
      id: sessionId,
      session: { id: sessionId },
      followup: () => undefined,
      whenIdle: () => idle,
    }
    const ctx = {
      huaanworkAttachments: maps,
      agents: {
        get: (id: string) => (id === sessionId ? agent : undefined),
        list: () => [agent],
      },
    }
    const emptyDirectory = {
      list: () => ({ items: [] }),
      refresh: async () => ({ items: [] }),
      get: async () => undefined,
      setEnabled: () => undefined,
      addEndpoint: () => ({ ok: false as const, fieldErrors: [] }),
      removeEndpoint: () => undefined,
      snapshotForRuntime: () => ({ items: [] }),
    }
    setAgentsDirectory({
      ...emptyDirectory,
      list: () => ({
        items: [
          {
            name: 'tool',
            source: 'local',
            kind: 'tool',
            entrypointKind: 'http',
            description: '查询',
            version: '1',
            permissions: [],
            enabled: true,
          },
        ],
      }),
    })
    try {
      const pending = sendToAgent(ctx, routeCtx, { text: '@tool 查询', sessionId })
      const result = await Promise.race([
        pending,
        new Promise((resolve) => setTimeout(() => resolve('timed-out'), 50)),
      ])
      expect(result).toEqual({ queued: true, sessionId, started: true })
      const detached = () => maps.sessionHostTools.get(sessionId)?.has('tool') !== true
      expect(detached()).toBe(false)
      releaseIdle()
      await idle.then(() => new Promise((resolve) => setTimeout(resolve, 0)))
      expect(detached()).toBe(true)
    } finally {
      releaseIdle()
      setAgentsDirectory(emptyDirectory)
    }
  })

  test('@agent with an unconfigured directory throws the empty-catalog error', async () => {
    const root = freshTmp()
    const routeCtx = makeRouteCtx(root)
    const ctx: SessionRuntimeContext = { huaanworkTurnScheduler: idleScheduler() }
    await expect(sessionSend(ctx, routeCtx, { text: '@reviewer 看看代码', tabId: 'tab-a' })).rejects.toThrow(/未启用或不存在/)
  })

  test('@agent injects the parent delivery instruction instead of the bare remainder', async () => {
    const root = freshTmp()
    const routeCtx = makeRouteCtx(root)
    const sessionId = freshSessionIdFor(routeCtx.workspaceRoot.current)
    const received: { content: { text: string }[] }[] = []
    const activationSpecs: { request: { prompt: { text: string }[] }; childId?: string; signal?: AbortSignal }[] = []
    const registry = createSubagentRunRegistry({ activityFlushMs: 0, emit: () => undefined })
    const live: ListedAgent & { followup: (message: unknown) => void } = {
      id: sessionId,
      session: { id: sessionId },
      followup: (message) => received.push(message as { content: { text: string }[] }),
      whenIdle: async () => undefined,
    }
    const emptyDirectory = {
      list: () => ({ items: [] }),
      refresh: async () => ({ items: [] }),
      get: async () => undefined,
      setEnabled: () => undefined,
      addEndpoint: () => ({ ok: false as const, fieldErrors: [] }),
      removeEndpoint: () => undefined,
      snapshotForRuntime: () => ({ items: [] }),
    }
    setAgentsDirectory({
      ...emptyDirectory,
      list: () => ({
        items: [
          {
            name: 'legacy-assistant',
            source: 'catalog',
            kind: 'agent',
            description: '旧目录智能体',
            version: '1.0.0',
            permissions: [],
            enabled: true,
          },
        ],
      }),
      get: async () => ({ persona: '你是旧目录助手' }),
    } as never)
    try {
      const ctx = {
        huaanworkTurnScheduler: idleScheduler(),
        agents: { get: (id: string) => (id === sessionId ? live : undefined), list: () => [live] },
        subagents: {
          startActivation: async (spec: never) => {
            activationSpecs.push(spec as never)
            return { childId: 'legacy-child', result: Promise.resolve({ ok: true }), dispose: async () => undefined }
          },
        },
        huaanworkSubagentRuns: registry,
      } as unknown as SessionRuntimeContext
      await sessionSend(ctx, routeCtx, { text: '@legacy-assistant 整理本周进展', sessionId, tabId: 'tab-a' })
      expect(received).toHaveLength(1)
      const text = received[0]!.content[0]!.text
      expect(text).toContain('整理本周进展')
      expect(text).toContain('自动回到本会话')
      expect(text).toContain('不要用 call_host_tool')
      // 提示只给父会话;子代理首条 prompt 仍是人设 + 用户请求。
      expect(activationSpecs[0]!.request.prompt[0]!.text).toBe('你是旧目录助手\n\n---\n用户请求：\n整理本周进展')
      // 预留 childId 是 Host 生成的 UUID;provider 返回实际 id 后重绑定。
      expect(activationSpecs[0]!.childId).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
      )
      const runs = registry.snapshot(sessionId).runs
      expect(runs).toHaveLength(1)
      expect(runs[0]!.kind).toBe('legacy')
      expect(runs[0]!.label).toBe('@legacy-assistant')
      expect(runs[0]!.childId).toBe('legacy-child')
    } finally {
      setAgentsDirectory(emptyDirectory as never)
    }
  })

  test('skill dispatch wraps the prompt with skill instructions', async () => {
    const root = freshTmp()
    const routeCtx = makeRouteCtx(root)
    mkdirSync(join(routeCtx.profileDir, 'skills', 'demo'), { recursive: true })
    writeFileSync(
      join(routeCtx.profileDir, 'skills', 'demo', 'SKILL.md'),
      ['---', 'name: demo', 'description: 演示技能', '---', '', '按演示技能说明执行。'].join('\n'),
      'utf8',
    )
    setUserSkillToggle(routeCtx.profileDir, 'demo', true)
    const received: unknown[] = []
    const channelAgent: ListedAgent = {
      id: 'huaanwork',
      followup: (message) => received.push(message),
      whenIdle: async () => undefined,
    }
    const ctx: SessionRuntimeContext = { huaanworkTurnScheduler: idleScheduler(), agents: { get: (id) => (id === 'huaanwork' ? channelAgent : undefined), list: () => [channelAgent] } }
    await sessionSend(ctx, routeCtx, { text: '跑一下', skill: 'demo', tabId: 'tab-a' })
    const message = received[0] as { content: { text: string }[] }
    expect(message.content[0]!.text).toContain('# 已启用技能：demo')
    expect(message.content[0]!.text).toContain('用户请求：')
    expect(message.content[0]!.text).toContain('跑一下')
  })

  test('explicit sessionId without persisted log creates a fresh agent (ensureChannelAgent create 路径)', async () => {
    const root = freshTmp()
    const routeCtx = makeRouteCtx(root)
    const { ctx, calls } = fakeAgentsRegistry()
    const sessionId = freshSessionIdFor(routeCtx.workspaceRoot.current)
    const sent = (await sessionSend(ctx, routeCtx, { text: '你好', sessionId, tabId: 'tab-a' })) as { queued: boolean; sessionId: string }
    expect(sent.sessionId).toBe(sessionId)
    expect(calls).toEqual([
      { method: 'create', options: { sessionId, meta: { cwd: routeCtx.workspaceRoot.current }, agentOptions: { provider: 'deepseek-official', model: 'local' } } },
    ])
  })

  test('an explicit persisted session without cwd is rejected before resume (fail closed)', async () => {
    const root = freshTmp()
    const routeCtx = makeRouteCtx(root)
    writePersistedSession(routeCtx.dshHome, 'huaanwork-nocwd')
    const { ctx, calls } = fakeAgentsRegistry()
    await expect(
      sessionSend(ctx, routeCtx, { text: '继续', sessionId: 'huaanwork-nocwd', tabId: 'tab-nocwd' }),
    ).rejects.toThrow(/工作区/)
    expect(calls).toEqual([])
  })
})

/**
 * legacy `@agent` 执行链与子代理 run registry 的接线(设计 §5.1/§5.2)。
 *
 * 每条用例都钉一条取消/清理路径,并以 run 的真实相位收敛为准:只有执行终结且
 * 清理确认后才是 `stopped`,accepted/abort/dispose 发起都不算。
 */
describe('legacy @agent 运行链接线', () => {
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

  /**
   * 等 run 出现。send 路径先做真实 settings 文件 I/O 才进 dispatchAt(评审 F-9),
   * 微任务轮询跨不过这个宏任务边界,必须用 `vi.waitFor`。
   */
  async function runIdOf(
    registry: SubagentRunRegistry,
    sessionId: string,
    clientMessageId?: string,
  ): Promise<string> {
    let runId = ''
    await vi.waitFor(() => {
      const run = registry
        .snapshot(sessionId)
        .runs.find((candidate) => clientMessageId === undefined || candidate.clientMessageId === clientMessageId)
      runId = run?.runId ?? ''
      expect(runId).toBeTruthy()
    })
    return runId
  }

  test('legacy cancel aborts before activation and disposes a late activation', async () => {
    const root = freshTmp()
    const routeCtx = makeRouteCtx(root)
    const sessionId = freshSessionIdFor(routeCtx.workspaceRoot.current)
    const { restore } = legacyCatalogDirectory()
    let resolveActivation!: (value: SubagentActivationHandle) => void
    const activationPromise = new Promise<SubagentActivationHandle>((resolve) => {
      resolveActivation = resolve
    })
    let disposeCalls = 0
    const registry = newRegistry()
    const specs: { childId?: string; signal?: AbortSignal }[] = []
    const ctx = legacyRunContext({
      sessionId,
      live: legacyLiveAgent(sessionId),
      registry,
      startActivation: (spec) => {
        specs.push(spec)
        return activationPromise
      },
    })
    try {
      const sent = sessionSend(ctx, routeCtx, {
        text: '整理本周进展',
        sessionId,
        tabId: 'tab-a',
        at: { name: 'legacy-assistant', clientMessageId: '42' },
      })
      const runId = await runIdOf(registry, sessionId)
      expect((await registry.requestCancel(sessionId, runId)).status).toBe('accepted')
      expect(registry.get(runId)?.phase).toBe('stopping')
      // 启动中的 abort 挂在保存的 controller 上,而不是一次性匿名 signal。
      expect(specs[0]?.signal?.aborted).toBe(true)
      resolveActivation({
        childId: 'legacy-child',
        result: Promise.resolve({ stopReason: 'aborted' }),
        dispose: async () => {
          disposeCalls += 1
        },
      })
      await expect(sent).rejects.toThrow(/取消/)
      // 晚到 activation:绑定 → 立即 dispose → 结果观察与 dispose 都结束后才 stopped。
      expect(disposeCalls).toBe(1)
      expect(registry.get(runId)?.phase).toBe('stopped')
      expect(registry.get(runId)?.childId).toBe('legacy-child')
      expect(registry.get(runId)?.clientMessageId).toBe('42')
    } finally {
      restore()
    }
  })

  test('legacy run reserves a UUID child, rebinds to the provider child, and observes a rejected result', async () => {
    const root = freshTmp()
    const routeCtx = makeRouteCtx(root)
    const sessionId = freshSessionIdFor(routeCtx.workspaceRoot.current)
    const { host, restore } = legacyCatalogDirectory()
    const registry = newRegistry()
    const specs: { childId?: string; signal?: AbortSignal; [HUAANWORK_SUBAGENT_RUN_ID]?: string }[] = []
    let rejectActivation!: (error: Error) => void
    const activationResult = new Promise((_resolve, reject) => {
      rejectActivation = reject
    })
    const live = legacyLiveAgent(sessionId)
    const ctx = legacyRunContext({
      sessionId,
      live,
      registry,
      startActivation: async (spec) => {
        specs.push(spec)
        return { childId: 'provider-assigned-child', result: activationResult, dispose: async () => undefined }
      },
    })
    try {
      await dispatchAt({
        host,
        ctx,
        sessionId,
        name: 'legacy-assistant',
        remainder: '整理本周进展',
        resolveParent: async () => live,
      })
      const runs = registry.snapshot(sessionId).runs
      expect(runs).toHaveLength(1)
      const runId = runs[0]!.runId
      expect(specs[0]!.childId).toMatch(UUID_RE)
      expect(specs[0]![HUAANWORK_SUBAGENT_RUN_ID]).toBe(runId)
      // provider 未沿用预留 id:活动归因改绑到实际 childId。
      expect(runs[0]!.childId).toBe('provider-assigned-child')
      rejectActivation(new Error('子代理结果失败'))
      // result rejection 走 rejectResult(执行失败),不是只表示启动失败的 failRun。
      await vi.waitFor(() => {
        expect(registry.get(runId)?.phase).toBe('failed')
      })
      expect(registry.get(runId)?.failure).toContain('子代理结果失败')
    } finally {
      restore()
    }
  })

  test('cancel before the activation is published stops the run without dispose or an afterIdle wait', async () => {
    const root = freshTmp()
    const routeCtx = makeRouteCtx(root)
    const sessionId = freshSessionIdFor(routeCtx.workspaceRoot.current)
    const { restore } = legacyCatalogDirectory()
    const registry = newRegistry()
    const specs: { childId?: string; signal?: AbortSignal }[] = []
    let releaseIdle!: () => void
    const idle = new Promise<void>((resolve) => {
      releaseIdle = resolve
    })
    const live = legacyLiveAgent(sessionId, () => idle)
    const ctx = legacyRunContext({
      sessionId,
      live,
      registry,
      startActivation: (spec) => {
        specs.push(spec)
        // 取消后才拒绝,始终不返回 activation:启动根本没有发布。
        return new Promise<SubagentActivationHandle>((_resolve, reject) => {
          spec.signal?.addEventListener('abort', () => reject(new Error('子代理启动已取消')))
        })
      },
    })
    try {
      const sent = sessionSend(ctx, routeCtx, {
        text: '整理本周进展',
        sessionId,
        tabId: 'tab-a',
        at: { name: 'legacy-assistant', clientMessageId: '启动中' },
      })
      const runId = await runIdOf(registry, sessionId)
      expect((await registry.requestCancel(sessionId, runId)).status).toBe('accepted')
      await expect(sent).rejects.toThrow(/取消/)
      expect(specs[0]?.signal?.aborted).toBe(true)
      expect(registry.get(runId)?.phase).toBe('stopped')
      // dispatchAt 抛错时 afterIdle 根本不会发布:父回合仍未 idle,run 已 stopped。
      expect(registry.get(runId)?.cleanupBudgetMs).toBeUndefined()
    } finally {
      releaseIdle()
      restore()
    }
  })

  test('cancel of a published activation stays stopping until dispose resolves and leaves the sibling alone', async () => {
    const root = freshTmp()
    const routeCtx = makeRouteCtx(root)
    const sessionId = freshSessionIdFor(routeCtx.workspaceRoot.current)
    const { host, restore } = legacyCatalogDirectory()
    const registry = newRegistry()
    const disposeGates: (() => void)[] = []
    const disposeCalls: number[] = []
    let started = 0
    // 父回合保持未 idle:afterIdle 不会自己跑,清理只可能来自定向取消。
    let releaseIdle!: () => void
    const idle = new Promise<void>((resolve) => {
      releaseIdle = resolve
    })
    const live = legacyLiveAgent(sessionId, () => idle)
    const ctx = legacyRunContext({
      sessionId,
      live,
      registry,
      startActivation: async () => {
        const index = started++
        disposeCalls[index] = 0
        const gate = new Promise<void>((resolve) => {
          disposeGates[index] = resolve
        })
        return {
          childId: `legacy-child-${String(index)}`,
          result: Promise.resolve({ stopReason: 'aborted' }),
          dispose: async () => {
            disposeCalls[index]! += 1
            await gate
          },
        }
      },
    })
    try {
      await sessionSend(ctx, routeCtx, {
        text: '第一件',
        sessionId,
        tabId: 'tab-a',
        at: { name: 'legacy-assistant', clientMessageId: 'first' },
      })
      // 第二件不经 session.send:同一会话的第二次发送现在会排队(单写者),
      // 这里要的是两个并行的 legacy run 来验证定向取消只作用于选中的 run。
      await dispatchAt({
        host,
        ctx,
        sessionId,
        name: 'legacy-assistant',
        remainder: '第二件',
        resolveParent: async () => live,
        clientMessageId: 'second',
      })
      const runs = registry.snapshot(sessionId).runs
      const runA = runs.find((run) => run.clientMessageId === 'first')!
      const runB = runs.find((run) => run.clientMessageId === 'second')!
      // 权威 aborted 已到但停止意图接管后仍停在 stopping,直到清理确认。
      await vi.waitFor(() => {
        expect(registry.get(runA.runId)?.phase).toBe('stopping')
      })
      expect((await registry.requestCancel(sessionId, runA.runId)).status).toBe('accepted')
      await vi.waitFor(() => {
        expect(disposeCalls[0]).toBe(1)
      })
      expect(registry.get(runA.runId)?.phase).toBe('stopping')
      disposeGates[0]!()
      await vi.waitFor(() => {
        expect(registry.get(runA.runId)?.phase).toBe('stopped')
      })
      // 定向取消只作用于选中的 run:兄弟 activation 既不 dispose 也不进 stopped。
      expect(registry.get(runB.runId)?.phase).toBe('stopping')
      expect(disposeCalls[1]).toBe(0)
    } finally {
      for (const release of disposeGates) release?.()
      releaseIdle()
      restore()
    }
  })

  test('afterIdle confirms cleanup only after the real result and dispose finish', async () => {
    const root = freshTmp()
    const routeCtx = makeRouteCtx(root)
    const sessionId = freshSessionIdFor(routeCtx.workspaceRoot.current)
    const { host, restore } = legacyCatalogDirectory()
    const registry = newRegistry()
    let disposeCalls = 0
    const live = legacyLiveAgent(sessionId)
    const ctx = legacyRunContext({
      sessionId,
      live,
      registry,
      startActivation: async () => ({
        childId: 'legacy-child',
        result: Promise.resolve({ stopReason: 'completed' }),
        dispose: async () => {
          disposeCalls += 1
        },
      }),
    })
    try {
      const dispatched = await dispatchAt({
        host,
        ctx,
        sessionId,
        name: 'legacy-assistant',
        remainder: '整理本周进展',
        resolveParent: async () => live,
      })
      const runId = registry.snapshot(sessionId).runs[0]!.runId
      await vi.waitFor(() => {
        expect(registry.get(runId)?.phase).toBe('completed')
      })
      await dispatched.afterIdle()
      const run = registry.get(runId)!
      expect(disposeCalls).toBe(1)
      // 成功结果不因后续清理改写,也不追加收尾预算。
      expect(run.phase).toBe('completed')
      expect(run.cleanupWarnings).toEqual([])
      expect(run.cleanupBudgetMs).toBeUndefined()
      // 重复 afterIdle 共享同一清理 Promise,不二次 dispose。
      await dispatched.afterIdle()
      expect(disposeCalls).toBe(1)
    } finally {
      restore()
    }
  })

  test('the root writer stays held until the subagent result and the parent summary turn are idle', async () => {
    const root = freshTmp()
    const routeCtx = makeRouteCtx(root)
    const sessionId = freshSessionIdFor(routeCtx.workspaceRoot.current)
    const { restore } = legacyCatalogDirectory()
    const registry = newRegistry()
    const idle = manualIdle()
    let idleRegistrations = 0
    const followups: unknown[] = []
    const live = legacyLiveAgent(sessionId, () => {
      idleRegistrations += 1
      return idle.whenIdle()
    })
    live.followup = (message) => {
      followups.push(message)
    }
    let settleActivation!: (value: { stopReason: string }) => void
    const activationResult = new Promise<{ stopReason: string }>((resolve) => {
      settleActivation = resolve
    })
    const releases: string[] = []
    const ctx = legacyRunContext({
      sessionId,
      live,
      registry,
      startActivation: async () => ({
        childId: 'legacy-child',
        result: activationResult,
        dispose: async () => undefined,
      }),
    })
    try {
      await sendToAgent(
        ctx,
        routeCtx,
        { text: '整理本周进展', sessionId, at: { name: 'legacy-assistant' } },
        {
          root: routeCtx.workspaceRoot.current,
          modelId: 'local',
          release: () => {
            releases.push('release')
          },
        },
      )
      expect(followups).toHaveLength(1)
      expect(idleRegistrations).toBe(1)

      // 父会话第一次 idle:子代理结果仍未结算,根写者不能先放。
      idle.fire(0)
      expect(releases).toEqual([])

      // 上游结算顺序:先给父会话 followup 摘要回合,再结算 activation.result。
      live.followup({ id: 'summary', role: 'user', content: [{ type: 'text', text: '子代理完成摘要' }] })
      expect(followups).toHaveLength(2)
      settleActivation({ stopReason: 'completed' })
      await vi.waitFor(() => {
        expect(idleRegistrations).toBe(2)
      })
      expect(releases).toEqual([])

      // 摘要回合结束(第二次 idle)后才释放,且只释放一次。
      idle.fire(1)
      await vi.waitFor(() => {
        expect(releases).toEqual(['release'])
      })
    } finally {
      restore()
    }
  })

  test('a rejected followup still holds the root writer until the subagent cleanup and the next idle', async () => {
    const root = freshTmp()
    const routeCtx = makeRouteCtx(root)
    const sessionId = freshSessionIdFor(routeCtx.workspaceRoot.current)
    const { restore } = legacyCatalogDirectory()
    const registry = newRegistry()
    const idle = manualIdle()
    let idleRegistrations = 0
    const live = legacyLiveAgent(sessionId, () => {
      idleRegistrations += 1
      return idle.whenIdle()
    })
    live.followup = () => {
      throw new Error('父会话已结束')
    }
    let settleActivation!: (value: { stopReason: string }) => void
    const activationResult = new Promise<{ stopReason: string }>((resolve) => {
      settleActivation = resolve
    })
    const releases: string[] = []
    let deferred = false
    const ctx = legacyRunContext({
      sessionId,
      live,
      registry,
      startActivation: async () => ({
        childId: 'legacy-child',
        result: activationResult,
        dispose: async () => undefined,
      }),
    })
    try {
      await expect(
        sendToAgent(
          ctx,
          routeCtx,
          { text: '整理本周进展', sessionId, at: { name: 'legacy-assistant' } },
          {
            root: routeCtx.workspaceRoot.current,
            modelId: 'local',
            release: () => {
              releases.push('release')
            },
            deferRelease: () => {
              deferred = true
            },
          },
        ),
      ).rejects.toThrow('父会话已结束')
      // 子代理已启动:失败出口不能抢先释放根写者,只能交给 idle 清理;
      // 抛错与取消返回走同一出口,调用方经 `deferRelease` 得知必须延后释放。
      expect(deferred).toBe(true)
      expect(releases).toEqual([])
      expect(idleRegistrations).toBe(1)

      idle.fire(0)
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(releases).toEqual([])

      settleActivation({ stopReason: 'completed' })
      await vi.waitFor(() => {
        expect(idleRegistrations).toBe(2)
      })
      expect(releases).toEqual([])

      idle.fire(1)
      await vi.waitFor(() => {
        expect(releases).toEqual(['release'])
      })
    } finally {
      restore()
    }
  })

  test('a pre-followup cancel with a published activation defers the release to the idle cleanup', async () => {
    const root = freshTmp()
    const routeCtx = makeRouteCtx(root)
    const sessionId = freshSessionIdFor(routeCtx.workspaceRoot.current)
    const { restore } = legacyCatalogDirectory()
    const registry = newRegistry()
    const idle = manualIdle()
    let idleRegistrations = 0
    const live = legacyLiveAgent(sessionId, () => {
      idleRegistrations += 1
      return idle.whenIdle()
    })
    let cancelled = false
    let settleActivation!: (value: { stopReason: string }) => void
    const activationResult = new Promise<{ stopReason: string }>((resolve) => {
      settleActivation = resolve
    })
    const releases: string[] = []
    let deferred = false
    const ctx = legacyRunContext({
      sessionId,
      live,
      registry,
      // 取消发生在 activation 发布之后:子代理已可运行,启动本身不能撤回。
      startActivation: async () => {
        cancelled = true
        return {
          childId: 'legacy-child',
          result: activationResult,
          dispose: async () => undefined,
        }
      },
    })
    try {
      const sent = await sendToAgent(
        ctx,
        routeCtx,
        { text: '整理本周进展', sessionId, at: { name: 'legacy-assistant' } },
        {
          root: routeCtx.workspaceRoot.current,
          modelId: 'local',
          release: () => {
            releases.push('release')
          },
          cancelled: () => cancelled,
          deferRelease: () => {
            deferred = true
          },
        },
      )
      expect(sent).toEqual({ queued: true, sessionId, started: false, reason: '已取消' })
      // 激活已发布:调用方经回调得知名额归 idle 清理,不能现在释放。
      expect(deferred).toBe(true)
      expect(idleRegistrations).toBe(1)

      // 父会话第一次 idle:子代理结果仍未结算,名额归 idle 清理,不能提前释放。
      idle.fire(0)
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(releases).toEqual([])

      settleActivation({ stopReason: 'completed' })
      await vi.waitFor(() => {
        expect(idleRegistrations).toBe(2)
      })
      expect(releases).toEqual([])

      idle.fire(1)
      await vi.waitFor(() => {
        expect(releases).toEqual(['release'])
      })
    } finally {
      restore()
    }
  })

  test('a pre-dispatch cancel without an activation releases immediately and does not defer', async () => {
    const root = freshTmp()
    const routeCtx = makeRouteCtx(root)
    const sessionId = freshSessionIdFor(routeCtx.workspaceRoot.current)
    const registry = newRegistry()
    const releases: string[] = []
    let deferred = false
    // 与生产一致:准入释放器本身只生效一次(`createReleaseOnce`),早退与清理各调一次也无害。
    let released = false
    const release = () => {
      if (released) return
      released = true
      releases.push('release')
    }
    const ctx = legacyRunContext({
      sessionId,
      live: legacyLiveAgent(sessionId),
      registry,
      startActivation: async () => {
        throw new Error('取消后不应启动 activation')
      },
    })
    const sent = await sendToAgent(
      ctx,
      routeCtx,
      { text: '整理本周进展', sessionId },
      {
        root: routeCtx.workspaceRoot.current,
        modelId: 'local',
        release,
        cancelled: () => true,
        deferRelease: () => {
          deferred = true
        },
      },
    )
    expect(sent).toEqual({ queued: true, sessionId, started: false, reason: '已取消' })
    // 没有已发布激活:等待项的 finally 就是唯一的释放点,不发生延后。
    expect(releases).toEqual(['release'])
    expect(deferred).toBe(false)
  })

  test('a rejected dispose keeps the natural phase and only adds the dispose warning', async () => {
    const root = freshTmp()
    const routeCtx = makeRouteCtx(root)
    const sessionId = freshSessionIdFor(routeCtx.workspaceRoot.current)
    const { host, restore } = legacyCatalogDirectory()
    const phases: string[] = []
    try {
      for (const stopReason of ['completed', 'error'] as const) {
        const registry = newRegistry()
        const live = legacyLiveAgent(sessionId)
        const ctx = legacyRunContext({
          sessionId,
          live,
          registry,
          startActivation: async () => ({
            childId: `legacy-child-${stopReason}`,
            result: Promise.resolve({ stopReason }),
            dispose: async () => {
              throw new Error('释放失败')
            },
          }),
        })
        const dispatched = await dispatchAt({
          host,
          ctx,
          sessionId,
          name: 'legacy-assistant',
          remainder: '整理本周进展',
          resolveParent: async () => live,
        })
        const runId = registry.snapshot(sessionId).runs[0]!.runId
        const natural = stopReason === 'completed' ? 'completed' : 'failed'
        await vi.waitFor(() => {
          expect(registry.get(runId)?.phase).toBe(natural)
        })
        await dispatched.afterIdle()
        const run = registry.get(runId)!
        expect(run.phase).toBe(natural)
        expect(run.cleanupWarnings).toEqual([{ code: 'activation-dispose-failed', severity: 'error' }])
        expect(run.cleanupBudgetMs).toBeUndefined()
        phases.push(run.phase)
      }
      expect(phases).toEqual(['completed', 'failed'])
    } finally {
      restore()
    }
  })

  test('a targeted cancel wakes an idle result wait without the cleanup budget', async () => {
    const root = freshTmp()
    const routeCtx = makeRouteCtx(root)
    const sessionId = freshSessionIdFor(routeCtx.workspaceRoot.current)
    const { host, restore } = legacyCatalogDirectory()
    const registry = newRegistry()
    let settleActivation!: (value: { stopReason: string }) => void
    const activationResult = new Promise((resolve) => {
      settleActivation = resolve
    })
    let releaseDispose!: () => void
    const disposeGate = new Promise<void>((resolve) => {
      releaseDispose = resolve
    })
    let disposeCalls = 0
    const live = legacyLiveAgent(sessionId)
    const ctx = legacyRunContext({
      sessionId,
      live,
      registry,
      startActivation: async () => ({
        childId: 'legacy-child',
        result: activationResult,
        dispose: async () => {
          disposeCalls += 1
          await disposeGate
        },
      }),
    })
    const dispatched = await dispatchAt({
      host,
      ctx,
      sessionId,
      name: 'legacy-assistant',
      remainder: '整理本周进展',
      resolveParent: async () => live,
    })
    const runId = registry.snapshot(sessionId).runs[0]!.runId
    try {
      // 正常 afterIdle 已开始等 real result;取消必须唤醒这次等待,而不是等满预算。
      const cleanup = dispatched.afterIdle()
      expect(disposeCalls).toBe(0)
      expect((await registry.requestCancel(sessionId, runId)).status).toBe('accepted')
      await vi.waitFor(() => {
        expect(disposeCalls).toBe(1)
      })
      expect(registry.get(runId)?.cleanupBudgetMs).toBeUndefined()
      expect(registry.get(runId)?.cleanupWarnings).toEqual([])
      expect(registry.get(runId)?.phase).toBe('stopping')
      settleActivation({ stopReason: 'aborted' })
      releaseDispose()
      await cleanup
      expect(disposeCalls).toBe(1)
      expect(registry.get(runId)?.phase).toBe('stopped')
    } finally {
      releaseDispose()
      restore()
    }
  })

  test('a short cleanup budget marks the run stopping once and converges after dispose (A-08)', async () => {
    const root = freshTmp()
    const routeCtx = makeRouteCtx(root)
    const sessionId = freshSessionIdFor(routeCtx.workspaceRoot.current)
    const { host, restore } = legacyCatalogDirectory()
    const registry = newRegistry()
    let settleActivation!: (value: { stopReason: string }) => void
    const activationResult = new Promise((resolve) => {
      settleActivation = resolve
    })
    let releaseDispose!: () => void
    const disposeGate = new Promise<void>((resolve) => {
      releaseDispose = resolve
    })
    let disposeCalls = 0
    const live = legacyLiveAgent(sessionId)
    const ctx = legacyRunContext({
      sessionId,
      live,
      registry,
      startActivation: async () => ({
        childId: 'legacy-child',
        result: activationResult,
        // dispose 同时结算 aborted result 并成功返回:释放即执行终结。
        dispose: async () => {
          disposeCalls += 1
          await disposeGate
          settleActivation({ stopReason: 'aborted' })
        },
      }),
    })
    const dispatched = await dispatchAt({
      host,
      ctx,
      sessionId,
      name: 'legacy-assistant',
      remainder: '整理本周进展',
      resolveParent: async () => live,
    })
    const runId = registry.snapshot(sessionId).runs[0]!.runId
    try {
      vi.useFakeTimers()
      // 父未 idle:还没有任何清理等待,推进预算不得写 cleanupBudgetMs。
      await vi.advanceTimersByTimeAsync(ACTIVATION_CLEANUP_TIMEOUT_MS)
      expect(registry.get(runId)?.cleanupBudgetMs).toBeUndefined()
      const cleanup = dispatched.afterIdle()
      await vi.advanceTimersByTimeAsync(ACTIVATION_CLEANUP_TIMEOUT_MS)
      // 预算到期先记事实再 dispose;stopped 要等 dispose 与结果观察都结束。
      expect(registry.get(runId)?.cleanupBudgetMs).toBe(ACTIVATION_CLEANUP_TIMEOUT_MS)
      expect(registry.get(runId)?.stopCause).toBe('cleanup-budget')
      expect(registry.get(runId)?.phase).toBe('stopping')
      // registry 契约(Task 2):`cleanup-budget-exceeded` 只在「已终态才发现预算到期」
      // 时追加;未终态走 cleanupBudgetMs + stopCause + stopping,不重复记告警。
      expect(registry.get(runId)?.cleanupWarnings).toEqual([])
      releaseDispose()
      await cleanup
      expect(disposeCalls).toBe(1)
      expect(registry.get(runId)?.phase).toBe('stopped')
      expect(registry.get(runId)?.stopReason).toBe('aborted')
    } finally {
      vi.useRealTimers()
      restore()
    }
  })

  test('the legacy branch fails loudly when the run registry was not injected', async () => {
    const root = freshTmp()
    const routeCtx = makeRouteCtx(root)
    const sessionId = freshSessionIdFor(routeCtx.workspaceRoot.current)
    const { host, restore } = legacyCatalogDirectory()
    const live = legacyLiveAgent(sessionId)
    const ctx = {
      agents: { get: (id: string) => (id === sessionId ? live : undefined), list: () => [live] },
      subagents: {
        startActivation: async () => ({
          childId: 'legacy-child',
          result: Promise.resolve({}),
          dispose: async () => undefined,
        }),
      },
    } as unknown as SessionRuntimeContext
    try {
      await expect(
        dispatchAt({
          host,
          ctx,
          sessionId,
          name: 'legacy-assistant',
          remainder: '整理本周进展',
          resolveParent: async () => live,
        }),
      ).rejects.toThrow(/subagent run registry is not initialized/)
    } finally {
      restore()
    }
  })
})

describe('session.resume (旧 host.ts:994-1002 / session-history.test.ts:L155-241)', () => {
  test('resumes a persisted session via agents.resume and rejects unknown ids', async () => {
    const root = freshTmp()
    const routeCtx = makeRouteCtx(root)
    const workspace = routeCtx.workspaceRoot.current
    const sessionId = sessionIdFor(workspace)
    writePersistedSession(routeCtx.dshHome, sessionId, workspace)
    const { ctx, calls } = fakeAgentsRegistry()
    const resumed = await sessionResume(ctx, routeCtx, { sessionId })
    expect(resumed).toEqual({ sessionId, resumed: true })
    expect(calls).toEqual([
      { method: 'resume', options: { resumeSessionId: sessionId, agentOptions: { provider: 'deepseek-official', model: 'local' } } },
    ])
    await expect(sessionResume(ctx, routeCtx, { sessionId: 'huaanwork-nonexistent' })).rejects.toThrow(/was not found/)
  })

  test('rejects sessions owned by another workspace (跨工作区 cwd 守卫,AGENTS.md 不变式 6)', async () => {
    const root = freshTmp()
    const routeCtx = makeRouteCtx(root)
    const otherWorkspace = join(root, 'repo-b')
    writePersistedSession(routeCtx.dshHome, 'huaanwork-other', otherWorkspace)
    const { ctx, calls } = fakeAgentsRegistry()
    await expect(sessionResume(ctx, routeCtx, { sessionId: 'huaanwork-other' })).rejects.toThrow(/工作区/)
    expect(calls).toEqual([])
  })

  test('rejects a persisted session without cwd instead of resuming (fail closed)', async () => {
    const root = freshTmp()
    const routeCtx = makeRouteCtx(root)
    // 历史日志可以缺 cwd:工作目录无法验证,不能继续恢复。
    writePersistedSession(routeCtx.dshHome, 'huaanwork-nocwd')
    const { ctx, calls } = fakeAgentsRegistry()
    await expect(sessionResume(ctx, routeCtx, { sessionId: 'huaanwork-nocwd' })).rejects.toThrow(/工作区/)
    expect(calls).toEqual([])
  })

  test('reuses a live agent without create/resume', async () => {
    const root = freshTmp()
    const routeCtx = makeRouteCtx(root)
    const workspace = routeCtx.workspaceRoot.current
    const sessionId = sessionIdFor(workspace)
    writePersistedSession(routeCtx.dshHome, sessionId, workspace)
    const live: ListedAgent & { followup: (message: unknown) => void } = {
      id: sessionId,
      session: { id: sessionId },
      followup: () => undefined,
    }
    const ctx: SessionRuntimeContext = { agents: { get: (id) => (id === sessionId ? live : undefined), list: () => [live] } }
    const resumed = await sessionResume(ctx, routeCtx, { sessionId })
    expect(resumed.resumed).toBe(true)
  })

  test('legacy neutral-prefix sessions whose cwd is the workspace or inside it still resume', async () => {
    const root = freshTmp()
    const routeCtx = makeRouteCtx(root)
    const workspace = resolve(neutralWorkspaceRoot(routeCtx.profileDir))
    const onRoot = freshSessionIdFor(workspace)
    const nested = freshSessionIdFor(workspace)
    writePersistedSession(routeCtx.dshHome, onRoot, workspace)
    writePersistedSession(routeCtx.dshHome, nested, join(workspace, 'sub'))
    const { ctx } = fakeAgentsRegistry()

    await expect(sessionResume(ctx, routeCtx, { sessionId: onRoot })).resolves.toEqual({ sessionId: onRoot, resumed: true })
    await expect(sessionResume(ctx, routeCtx, { sessionId: nested })).resolves.toEqual({ sessionId: nested, resumed: true })
  })
})

describe('session.cancel (旧 host.ts:1560)', () => {
  test('cancels the primary agent as user and the rest as parent', () => {
    const root = freshTmp()
    const routeCtx = makeRouteCtx(root)
    const cancelled: { kind: string }[] = []
    const primary: ListedAgent = {
      id: 'huaanwork',
      session: { id: sessionIdFor(routeCtx.workspaceRoot.current) },
      cancel: (reason) => cancelled.push(reason),
    }
    const child: ListedAgent = { id: 'child-1', cancel: (reason) => cancelled.push(reason) }
    const ctx: SessionRuntimeContext = { agents: { get: (id) => (id === 'huaanwork' ? primary : undefined), list: () => [primary, child] } }
    registerChildSession(sessionIdFor(routeCtx.workspaceRoot.current), 'child-1')
    const result = sessionCancel(ctx, routeCtx, {}) as { accepted: boolean }
    expect(result).toEqual({ accepted: true })
    expect(cancelled).toEqual([{ kind: 'parent' }, { kind: 'user' }])
  })

  test('cancelAgent does not cancel a sibling session', () => {
    const root = freshTmp()
    const routeCtx = makeRouteCtx(root)
    const reasons: string[] = []
    const target: ListedAgent = {
      session: { id: 'huaanwork-aaaaaaaaaaaaaaaa' },
      cancel(reason) {
        reasons.push(`target:${reason.kind}`)
      },
    }
    const child: ListedAgent = {
      session: { id: 'child' },
      cancel(reason) {
        reasons.push(`child:${reason.kind}`)
      },
    }
    const sibling: ListedAgent = {
      session: { id: 'huaanwork-bbbbbbbbbbbbbbbb' },
      cancel() {
        reasons.push('sibling')
      },
    }
    registerChildSession('huaanwork-aaaaaaaaaaaaaaaa', 'child')
    const ctx: SessionRuntimeContext = { agents: { list: () => [target, child, sibling] } }
    sessionCancel(ctx, routeCtx, { sessionId: 'huaanwork-aaaaaaaaaaaaaaaa' })
    expect(reasons.sort()).toEqual(['child:parent', 'target:user'])
  })

  test('cancelAgent does not cancel a channel agent that is running a sibling session', () => {
    const root = freshTmp()
    const routeCtx = makeRouteCtx(root)
    const reasons: string[] = []
    const channel: ListedAgent = {
      id: 'huaanwork',
      session: { id: 'huaanwork-bbbbbbbbbbbbbbbb' },
      cancel(reason) {
        reasons.push(`channel:${reason.kind}`)
      },
    }
    const child: ListedAgent = {
      session: { id: 'huaanwork-child' },
      cancel(reason) {
        reasons.push(`child:${reason.kind}`)
      },
    }
    registerChildSession('huaanwork-aaaaaaaaaaaaaaaa', 'huaanwork-child')
    const ctx: SessionRuntimeContext = {
      agents: { get: (id) => (id === 'huaanwork' ? channel : undefined), list: () => [channel, child] },
    }
    sessionCancel(ctx, routeCtx, { sessionId: 'huaanwork-aaaaaaaaaaaaaaaa' })
    expect(reasons).toEqual(['child:parent'])
  })
})

describe('session.answerInput', () => {
  type Exec = { agent?: unknown; signal?: AbortSignal }
  type Registered = { name: string; execute: (args: unknown, exec?: Exec) => Promise<unknown> }

  function askInput(agent: ListedAgent): Promise<unknown> {
    const tools = new Map<string, Registered>()
    applyRouteTools({
      huaanworkEmit: () => undefined,
      planMode: { set: () => undefined },
      tools: { register: (definition: Registered) => { tools.set(definition.name, definition) } },
    })
    return tools.get('request_input')!.execute({ question: '发给谁？' }, { agent })
  }

  test('the card answer becomes the request_input result', async () => {
    const agent: ListedAgent = { id: 'huaanwork-1111111111111111', cancel: () => undefined }
    const waiting = askInput(agent)
    expect(sessionAnswerInput({ sessionId: agent.id, answer: '张三' })).toEqual({ handled: true })
    await expect(waiting).resolves.toEqual({ text: '张三' })
    expect(sessionAnswerInput({ sessionId: agent.id, answer: '张三' })).toEqual({ handled: false })
  })

  test('cancelling the card ends the call and stops the turn', async () => {
    const reasons: string[] = []
    const agent: ListedAgent = { id: 'huaanwork-2222222222222222', cancel: (reason) => { reasons.push(reason.kind) } }
    const waiting = askInput(agent)
    expect(sessionAnswerInput({ sessionId: agent.id, cancel: true })).toEqual({ handled: true })
    await expect(waiting).rejects.toThrow(/用户取消了这个问题/)
    expect(reasons).toEqual(['parent'])
  })

  test('a blank answer or a missing session id is not handled', () => {
    expect(sessionAnswerInput({ sessionId: 'huaanwork-3333333333333333', answer: '  ' })).toEqual({ handled: false })
    expect(sessionAnswerInput({ answer: '张三' })).toEqual({ handled: false })
  })

  test('session.cancel releases a waiting request_input', async () => {
    const agent: ListedAgent = { id: 'huaanwork-4444444444444444', cancel: () => undefined }
    const waiting = askInput(agent)
    const ctx: SessionRuntimeContext = { agents: { get: (id) => (id === agent.id ? agent : undefined), list: () => [agent] } }
    sessionCancel(ctx, makeRouteCtx(freshTmp()), { sessionId: agent.id })
    await expect(waiting).rejects.toThrow(/回合已停止/)
  })
})

describe('session.open / session.remove (旧 host.ts:1381/1395)', () => {
  test('open returns header, raw log, records, and summary; remove deletes the log', async () => {
    const root = freshTmp()
    const routeCtx = makeRouteCtx(root)
    const sessionId = 'huaanwork-abc123'
    writePersistedSession(routeCtx.dshHome, sessionId, routeCtx.workspaceRoot.current)

    const opened = (await sessionOpen(routeCtx, { sessionId })) as {
      header?: { id?: string }
      log?: string
      records?: { kind: string }[]
      summary?: { title?: string }
    }
    expect(opened.header?.id).toBe(sessionId)
    expect(opened.log?.includes('旧任务')).toBe(true)
    expect(opened.records).toHaveLength(1)
    expect(opened.summary?.title).toBe('旧任务')

    await expect(sessionOpen(routeCtx, { sessionId: 'missing' })).rejects.toThrow(/was not found/)
    await expect(sessionOpen(routeCtx, {})).rejects.toThrow(/requires params.sessionId/)

    await expect(sessionRemove({}, routeCtx, { sessionId })).resolves.toEqual({ removed: true })
    await expect(sessionOpen(routeCtx, { sessionId })).rejects.toThrow(/was not found/)
  })

  test('sessionRemove deletes the sibling directory of a fresh neutral session', async () => {
    const root = freshTmp()
    const routeCtx = makeRouteCtx(root)
    const fresh = sessionNew(routeCtx, { fresh: true })
    writePersistedSession(routeCtx.dshHome, fresh.sessionId, fresh.cwd)
    expect(existsSync(fresh.cwd)).toBe(true)

    await expect(sessionRemove(undefined, routeCtx, { sessionId: fresh.sessionId })).resolves.toEqual({ removed: true })

    expect(existsSync(fresh.cwd)).toBe(false)
  })
})

describe('session.remove lifecycle', () => {
  test('releases a waiting request_input, cancels the live agent, and forgets the session', async () => {
    const root = freshTmp()
    const routeCtx = makeRouteCtx(root)
    const sessionId = 'huaanwork-5555555555555555'
    writePersistedSession(routeCtx.dshHome, sessionId, routeCtx.workspaceRoot.current)

    const reasons: string[] = []
    const agent: ListedAgent = {
      id: sessionId,
      session: { id: sessionId },
      status: 'running',
      cancel: (reason) => { reasons.push(reason.kind) },
    }
    // 通道 agent 绑在兄弟会话上:删这个会话不能顺手把它停掉。
    const channel: ListedAgent = {
      id: 'huaanwork',
      session: { id: 'huaanwork-6666666666666666' },
      status: 'running',
      cancel: (reason) => { reasons.push(`channel:${reason.kind}`) },
    }
    registerChildSession(sessionId, 'child-of-removed')
    registerChildSession('parent-of-removed', sessionId)
    expect(noteInvalidRoute(sessionId).endTurn).toBe(false)
    expect(noteInvalidRoute(sessionId).endTurn).toBe(true)

    type Exec = { agent?: unknown; signal?: AbortSignal }
    type Registered = { name: string; execute: (args: unknown, exec?: Exec) => Promise<unknown> }
    const tools = new Map<string, Registered>()
    applyRouteTools({
      huaanworkEmit: () => undefined,
      planMode: { set: () => undefined },
      tools: { register: (definition: Registered) => { tools.set(definition.name, definition) } },
    })
    const waiting = tools.get('request_input')!.execute({ question: '发给谁？' }, { agent })
    const settlement = expect(waiting).rejects.toThrow(/回合已停止/)
    await Promise.resolve()

    const ctx: SessionRuntimeContext = {
      agents: {
        get: (id) => (id === sessionId ? agent : id === 'huaanwork' ? channel : undefined),
        list: () => [agent, channel],
      },
    }
    await expect(sessionRemove(ctx, routeCtx, { sessionId })).resolves.toEqual({ removed: true })
    await settlement

    expect(answerRouteInput(sessionId, 'late')).toBe(false)
    expect(releaseRouteInput(sessionId)).toBe(false)
    expect(reasons).toEqual(['user'])
    expect(childrenOf(sessionId)).toEqual([])
    expect(childrenOf('parent-of-removed')).not.toContain(sessionId)
    expect(noteInvalidRoute(sessionId).endTurn).toBe(false)
    await expect(sessionOpen(routeCtx, { sessionId })).rejects.toThrow(/was not found/)
  })

  test('sessionRemove only ever touches the minted sibling root, never the shared workspace or a project root', async () => {
    const root = freshTmp()
    const routeCtx = makeRouteCtx(root)
    const workspace = resolve(neutralWorkspaceRoot(routeCtx.profileDir))
    const projectRoot = join(root, 'project-a')
    mkdirSync(projectRoot, { recursive: true })
    // 存量中立前缀会话：cwd 是共享 workspace，本身没有兄弟根。
    const legacyId = `${sessionIdFor(workspace)}-legacy01`
    writePersistedSession(routeCtx.dshHome, legacyId, workspace)
    // 项目会话：id 与中立前缀无关。
    writePersistedSession(routeCtx.dshHome, 'project-session-1', projectRoot)
    // 两个根里各放一个文件：任何越界递归删除都会留下痕迹。
    writeFileSync(join(workspace, 'keep.txt'), 'neutral', 'utf8')
    writeFileSync(join(projectRoot, 'keep.txt'), 'project', 'utf8')

    await expect(sessionRemove(undefined, routeCtx, { sessionId: legacyId })).resolves.toEqual({ removed: true })
    await expect(sessionRemove(undefined, routeCtx, { sessionId: 'project-session-1' })).resolves.toEqual({ removed: true })

    expect(existsSync(join(workspace, 'keep.txt'))).toBe(true)
    expect(existsSync(join(projectRoot, 'keep.txt'))).toBe(true)
    // 连兄弟根的父容器都不该被创建出来。
    expect(existsSync(neutralSessionsBaseDir(routeCtx.profileDir))).toBe(false)
  })

  test('sessionRemove discards both creation drafts and detaches both creation tool pairs', async () => {
    const root = freshTmp()
    const routeCtx = makeRouteCtx(root)
    const fresh = sessionNew(routeCtx, { fresh: true })
    writePersistedSession(routeCtx.dshHome, fresh.sessionId, fresh.cwd)
    // 删除会话=放弃未完成草稿(owner 2026-11-16 裁定):两类草稿与工具附件随会话一并清理,
    // 否则稳定通道会话重建同 sessionId 时旧草稿复活并继续注入创建流程或继承工具。
    const skillDraft = join(routeCtx.profileDir, 'skill-creation-drafts', `${fresh.sessionId}.json`)
    const agentDraft = join(routeCtx.profileDir, 'agents', '.drafts', `${fresh.sessionId}.json`)
    mkdirSync(dirname(skillDraft), { recursive: true })
    writeFileSync(skillDraft, '{"schemaVersion":1}\n', 'utf8')
    mkdirSync(dirname(agentDraft), { recursive: true })
    writeFileSync(agentDraft, '{"schemaVersion":1}\n', 'utf8')
    const maps = emptyAttachments()
    attachAgentTools(maps, fresh.sessionId, [...SKILL_CREATION_TOOLS, ...CREATION_TOOLS])
    attachAgentTools(maps, fresh.sessionId, ['mcp__demo__echo'])
    const restrictCalls: string[] = []
    const ctx: SessionRuntimeContext = { huaanworkAttachments: maps }
    const runtimeWithRestrict = ctx as unknown as Record<symbol, unknown>
    runtimeWithRestrict[Symbol.for('huaanwork.presentAs.restrictState')] = {
      restrict: () => undefined,
      restrictAll: () => undefined,
      restrictSession: (sessionId: string) => restrictCalls.push(sessionId),
    }

    await expect(sessionRemove(ctx, routeCtx, { sessionId: fresh.sessionId })).resolves.toEqual({ removed: true })

    expect(existsSync(skillDraft)).toBe(false)
    expect(existsSync(agentDraft)).toBe(false)
    // 同 sessionId 重建不再有草稿或创建附件,不重新激活创建流程。
    expect(hasSkillCreationDraftOnDisk(routeCtx.profileDir, fresh.sessionId)).toBe(false)
    expect(hasAgentCreationDraftOnDisk(routeCtx.profileDir, fresh.sessionId)).toBe(false)
    for (const toolName of [...SKILL_CREATION_TOOLS, ...CREATION_TOOLS]) {
      expect(isAgentToolAttached(maps, fresh.sessionId, toolName)).toBe(false)
    }
    expect(isAgentToolAttached(maps, fresh.sessionId, 'mcp__demo__echo')).toBe(true)
    expect(restrictCalls).toEqual([fresh.sessionId, fresh.sessionId])
  })

  test('sessionRemove logs and still reports removed when draft cleanup fails', async () => {
    const root = freshTmp()
    const routeCtx = makeRouteCtx(root)
    const fresh = sessionNew(routeCtx, { fresh: true })
    writePersistedSession(routeCtx.dshHome, fresh.sessionId, fresh.cwd)
    // 草稿路径被目录占位 ⇒ rmSync(force) 抛 EISDIR;清理失败只记日志不抛出,
    // 会话日志已删,不得谎报失败让界面停在已不存在的会话上。
    const skillDraft = join(routeCtx.profileDir, 'skill-creation-drafts', `${fresh.sessionId}.json`)
    mkdirSync(skillDraft, { recursive: true })
    const logs: string[] = []
    const loggingCtx: RouteContext = { ...routeCtx, logger: (message: string) => { logs.push(message) } }

    await expect(sessionRemove(undefined, loggingCtx, { sessionId: fresh.sessionId })).resolves.toEqual({ removed: true })

    expect(logs.some((line) => line.includes(fresh.sessionId) && line.includes('草稿'))).toBe(true)
  })

  test.skipIf(process.platform === 'win32')('sessionRemove logs and still reports removed when the sibling root cannot be deleted', async () => {
    const root = freshTmp()
    const routeCtx = makeRouteCtx(root)
    const fresh = sessionNew(routeCtx, { fresh: true })
    writePersistedSession(routeCtx.dshHome, fresh.sessionId, fresh.cwd)
    const logs: string[] = []
    const loggingCtx: RouteContext = { ...routeCtx, logger: (message: string) => { logs.push(message) } }
    // POSIX mode bits 才可制造这次失败；Windows 与既有先例一致显式 skip（automations-store.spec.ts:1107/:1131）。
    // 父目录只读 ⇒ 非 root POSIX 用户删不掉里面的会话根；root 运行不属于本用例的验证环境。
    const base = neutralSessionsBaseDir(routeCtx.profileDir)
    chmodSync(base, 0o555)
    try {
      // 日志已经删掉、删除照样报成功；rm 失败只记日志，不抛给调用方。
      await expect(sessionRemove(undefined, loggingCtx, { sessionId: fresh.sessionId })).resolves.toEqual({ removed: true })
      expect(logs.some((line) => line.includes(fresh.sessionId))).toBe(true)
    } finally {
      chmodSync(base, 0o755)
    }
  })

  /** full 模式答一次计划评审,把目标记为该会话的已确认基线;这里返回评审监听器与事件。 */
  function planAnswerer(profileDir: string) {
    writeFileSync(join(profileDir, 'huaanwork-settings.json'), JSON.stringify({ guard_mode: 'full' }))
    const events: { approvalRequestId: string; autoContinue?: boolean }[] = []
    const approvals = new Map<string, (result: 'allowed-once' | 'rejected' | 'unavailable' | 'cancelled') => void>()
    let listener:
      | ((request: unknown, next: () => Promise<unknown>) => Promise<{ answers: { id: string; selected: string[] }[] }>)
      | undefined
    applyQuestionAnswerer({
      huaanworkProfileDir: profileDir,
      huaanworkWorkspaceRoot: { current: tmpdir() },
      huaanworkApprovals: approvals,
      huaanworkPlanReviews: new Map(),
      huaanworkEmit(event) {
        if (event.event === 'approval/asked') events.push(event)
      },
      on(_name, fn) {
        listener = fn as typeof listener
      },
    })
    const ask = (sessionId: string, plan: string) => {
      const callId = `call-${events.length}`
      return listener!({
        questions: [{
          id: 'plan-review',
          question: 'Approve this plan and leave plan mode?',
          detail: plan,
          options: [{ label: 'Approve' }, { label: 'Keep planning' }],
          intent: { kind: 'plan-review', approve: 'Approve', callId },
        }],
        agent: { session: { id: sessionId } },
      }, async () => {
        throw new Error('next')
      })
    }
    return { events, approvals, ask }
  }

  async function pendingAfter(promise: Promise<unknown>): Promise<'settled' | 'pending'> {
    return Promise.race([
      promise.then(() => 'settled' as const, () => 'settled' as const),
      new Promise<'pending'>((resolve) => setTimeout(() => resolve('pending'), 30)),
    ])
  }

  test('sessionRemove forgets the last confirmed plan target through the real route path', async () => {
    const root = freshTmp()
    const routeCtx = makeRouteCtx(root)
    const sessionId = 'huaanwork-7777777777777777'
    writePersistedSession(routeCtx.dshHome, sessionId, routeCtx.workspaceRoot.current)
    const { events, approvals, ask } = planAnswerer(root)

    // full 模式没有基线 ⇒ 第一份计划自动继续,并记成该会话的确认目标。
    const first = await ask(sessionId, '# 周报\n\n写入 `out/report.md`，收件人：张三')
    expect(first.answers).toEqual([{ id: 'plan-review', selected: ['Approve'] }])
    expect(events[0]?.autoContinue).toBe(true)

    // 目标变了就再确认一次,把这第二份记为新的已确认目标。
    const second = ask(sessionId, '# 月报\n\n写入 `out/report.md`，收件人：李四')
    expect(await pendingAfter(second)).toBe('pending')
    approvals.get(events[1]!.approvalRequestId)!('allowed-once')
    await second

    // 经 session.remove 删除(不是直接调 forgetConfirmedTarget):记忆必须一起消失,
    // 因此下一份不同的计划按「没有上一份」自动继续;若接线丢失,它会停住等确认。
    await expect(sessionRemove(undefined, routeCtx, { sessionId })).resolves.toEqual({ removed: true })
    const afterRemoval = ask(sessionId, '# 季报\n\n写入 `out/report.md`，收件人：王五')
    const state = await pendingAfter(afterRemoval)
    if (state === 'pending') approvals.get(events[2]!.approvalRequestId)!('rejected')
    await afterRemoval
    expect(state).toBe('settled')
    expect(events[2]?.autoContinue).toBe(true)
  })

  test('task.remove and project.remove release runtime state before the sweep deletes logs', async () => {
    const root = freshTmp()
    const routeCtx = makeRouteCtx(root)
    const taskSession = 'huaanwork-8888888888888888'
    const projectSession = 'huaanwork-9999999999999999'
    writePersistedSession(routeCtx.dshHome, taskSession, routeCtx.workspaceRoot.current)
    writePersistedSession(routeCtx.dshHome, projectSession, routeCtx.workspaceRoot.current)
    writeFileSync(join(root, 'tasks.json'), JSON.stringify({
      tasks: [
        { id: 't1', projectId: 'p1', name: 'T1', createdAt: 1, sessionId: taskSession },
        { id: 't2', projectId: 'p2', name: 'T2', createdAt: 2, sessionId: projectSession },
      ],
    }))
    writeFileSync(join(root, 'projects.json'), JSON.stringify({
      projects: [{ id: 'p2', name: 'P2', root: join(root, 'p2'), createdAt: 1 }],
    }))

    const cancelled: string[] = []
    const agents = new Map<string, ListedAgent>()
    for (const sessionId of [taskSession, projectSession]) {
      agents.set(sessionId, {
        id: sessionId,
        session: { id: sessionId },
        status: 'running',
        cancel: (reason) => { cancelled.push(`${sessionId}:${reason.kind}`) },
      })
      registerChildSession(sessionId, `child-${sessionId}`)
      registerChildSession(`parent-${sessionId}`, sessionId)
      expect(noteInvalidRoute(sessionId).endTurn).toBe(false)
      expect(noteInvalidRoute(sessionId).endTurn).toBe(true)
    }
    routeCtx.runtimeCtx = { agents: { get: (id) => agents.get(id), list: () => [...agents.values()] } }

    type Exec = { agent?: unknown; signal?: AbortSignal }
    type Registered = { name: string; execute: (args: unknown, exec?: Exec) => Promise<unknown> }
    const tools = new Map<string, Registered>()
    applyRouteTools({
      huaanworkEmit: () => undefined,
      planMode: { set: () => undefined },
      tools: { register: (definition: Registered) => { tools.set(definition.name, definition) } },
    })
    const waiting = new Map<string, Promise<unknown>>()
    for (const sessionId of [taskSession, projectSession]) {
      const agent = agents.get(sessionId)!
      const pending = tools.get('request_input')!.execute({ question: '发给谁？' }, { agent })
      const settlement = expect(pending).rejects.toThrow(/回合已停止/)
      waiting.set(sessionId, settlement)
      await Promise.resolve()
    }

    const invoke = async (method: string, body: unknown) => {
      const route = ROUTE_TABLE.find((entry) => entry.method === method)
      if (!route) throw new Error(`missing route ${method}`)
      return route.handler({ params: {}, body, query: new URLSearchParams() }, routeCtx)
    }

    // task.remove:级联删任务绑定的会话日志;运行态必须先释放(等待卡片/agent/子会话/坏参数计数)。
    await invoke('task.remove', { id: 't1' })
    await waiting.get(taskSession)
    expect(answerRouteInput(taskSession, 'late')).toBe(false)
    expect(cancelled).toEqual([`${taskSession}:user`])
    expect(childrenOf(taskSession)).toEqual([])
    expect(childrenOf(`parent-${taskSession}`)).not.toContain(taskSession)
    expect(noteInvalidRoute(taskSession).endTurn).toBe(false)
    expect(existsSync(join(routeCtx.dshHome, 'sessions', 'repo', taskSession))).toBe(false)

    // project.remove:同一层级联路径也必须走同一释放逻辑。
    await invoke('project.remove', { projectId: 'p2' })
    await waiting.get(projectSession)
    expect(answerRouteInput(projectSession, 'late')).toBe(false)
    expect(cancelled).toEqual([`${taskSession}:user`, `${projectSession}:user`])
    expect(childrenOf(projectSession)).toEqual([])
    expect(childrenOf(`parent-${projectSession}`)).not.toContain(projectSession)
    expect(noteInvalidRoute(projectSession).endTurn).toBe(false)
    expect(existsSync(join(routeCtx.dshHome, 'sessions', 'repo', projectSession))).toBe(false)
  })
})

describe('session.list 过滤口径', () => {
  test('excludes subagent logs and filters by root', async () => {
    const root = freshTmp()
    const routeCtx = makeRouteCtx(root)
    writePersistedSession(routeCtx.dshHome, 'huaanwork-top', routeCtx.workspaceRoot.current)
    const subDir = join(routeCtx.dshHome, 'sessions', 'repo', 'child-1')
    mkdirSync(subDir, { recursive: true })
    writeFileSync(
      join(subDir, 'session.jsonl'),
      sessionLog([
        { type: 'session', version: 0, id: 'child-1', createdAt: 2_000, cwd: routeCtx.workspaceRoot.current, origin: 'subagent', parentSession: 'huaanwork-top', delegationDepth: 1 },
      ]),
      'utf8',
    )
    const listed = await sessionList(routeCtx, undefined)
    expect(listed.map((s) => s.id)).toEqual(['huaanwork-top'])
    const filtered = await sessionList(routeCtx, join(root, 'elsewhere'))
    expect(filtered).toEqual([])
  })
})

describe('session.approve / session.reject (旧 host.ts:1677 answerApproval)', () => {
  test('resolves only pending ids; unknown ids are logged no-ops', async () => {
    const root = freshTmp()
    let logged = ''
    const routeCtx: RouteContext = { ...makeRouteCtx(root), logger: (message) => { logged = message } }
    const approvals = new Map<string, (result: string) => void>()
    let resolved = ''
    approvals.set('req-1', (result) => { resolved = result })
    const ctx: SessionRuntimeContext = { huaanworkApprovals: approvals as never }

    await expect(sessionAnswerApproval(ctx, routeCtx, { approvalRequestId: 'req-1' }, 'allowed-once'))
      .resolves.toEqual({ handled: true })
    expect(resolved).toBe('allowed-once')
    expect(approvals.has('req-1')).toBe(false)

    await expect(sessionAnswerApproval(ctx, routeCtx, { approvalRequestId: 'req-1' }, 'rejected'))
      .resolves.toEqual({ handled: false })
    expect(logged).toContain('Ignoring unknown sidecar approval request')

    await expect(sessionAnswerApproval(ctx, routeCtx, {}, 'rejected'))
      .resolves.toEqual({ handled: false })
  })
})

describe('session.exitPlanMode', () => {
  function planCtx(agent: ListedAgent, calls: string[]) {
    const reviews = new Map<string, () => boolean>()
    const ctx: SessionRuntimeContext = {
      huaanworkPlanReviews: reviews,
      agents: { get: (id) => (id === 's1' ? agent : undefined) },
      get: (name) => (name === 'planMode'
        ? { set: (target: unknown, active: boolean) => { calls.push(`set:${String(active)}:${target === agent}`) } }
        : undefined),
    }
    return { ctx, reviews }
  }

  test('settles the pending plan review before leaving plan mode', () => {
    const calls: string[] = []
    const agent: ListedAgent = { id: 's1', status: 'running', cancel: () => { calls.push('cancel') } }
    const { ctx, reviews } = planCtx(agent, calls)
    reviews.set('s1', () => { calls.push('settle'); return true })
    expect(sessionExitPlanMode(ctx, makeRouteCtx(freshTmp()), { sessionId: 's1' })).toEqual({ exited: true })
    expect(calls).toEqual(['settle', 'set:false:true'])
    expect(reviews.has('s1')).toBe(false)
  })

  test('without a review on screen it still leaves plan mode and stops the running turn', () => {
    const calls: string[] = []
    const agent: ListedAgent = { id: 's1', status: 'running', cancel: () => { calls.push('cancel') } }
    const { ctx } = planCtx(agent, calls)
    expect(sessionExitPlanMode(ctx, makeRouteCtx(freshTmp()), { sessionId: 's1' })).toEqual({ exited: true })
    expect(calls).toEqual(['set:false:true', 'cancel'])
  })

  test('a missing agent or planMode does not settle the pending review', () => {
    const agent: ListedAgent = { id: 's1', status: 'running', cancel: () => undefined }
    const routeCtx = makeRouteCtx(freshTmp())

    const missingAgentCalls: string[] = []
    const missingAgent = planCtx(agent, missingAgentCalls)
    missingAgent.ctx.agents = { get: () => undefined }
    missingAgent.reviews.set('s1', () => { missingAgentCalls.push('settle'); return true })
    expect(sessionExitPlanMode(missingAgent.ctx, routeCtx, { sessionId: 's1' })).toEqual({ exited: false })
    expect(missingAgentCalls).toEqual([])
    expect(missingAgent.reviews.has('s1')).toBe(true)

    const missingPlanCalls: string[] = []
    const missingPlan = planCtx(agent, missingPlanCalls)
    missingPlan.ctx.get = () => undefined
    missingPlan.reviews.set('s1', () => { missingPlanCalls.push('settle'); return true })
    expect(sessionExitPlanMode(missingPlan.ctx, routeCtx, { sessionId: 's1' })).toEqual({ exited: false })
    expect(missingPlanCalls).toEqual([])
    expect(missingPlan.reviews.has('s1')).toBe(true)
  })

  test('does not exit plan mode or cancel a channel agent running a sibling session', () => {
    const calls: string[] = []
    const channel: ListedAgent = {
      id: 'huaanwork',
      session: { id: 'huaanwork-bbbbbbbbbbbbbbbb' },
      status: 'running',
      cancel: () => { calls.push('channel-cancel') },
    }
    const ctx: SessionRuntimeContext = {
      agents: { get: (id) => (id === 'huaanwork' ? channel : undefined), list: () => [channel] },
      get: (name) => (name === 'planMode' ? { set: () => { calls.push('plan-mode-set') } } : undefined),
    }
    expect(sessionExitPlanMode(ctx, makeRouteCtx(freshTmp()), { sessionId: 'huaanwork-aaaaaaaaaaaaaaaa' }))
      .toEqual({ exited: false })
    expect(calls).toEqual([])
  })
})

describe('settings 读取一致性', () => {
  test('readHuaanworkSettings defaults keep the send gate open (loopback base_url)', async () => {
    const root = freshTmp()
    const settings = await readHuaanworkSettings(root)
    expect(settings.allow_network).toBe(false)
    expect(settings.base_url).toBe('http://127.0.0.1:11434/v1')
  })
})

describe('stream network gate (旧 automations-host.test.ts 模型流层)', () => {
  test('blocks public endpoints unless allow_network is on', () => {
    const remote = { ...emptySettings(), base_url: 'https://api.example.com/v1', allow_network: false }
    expect(() => assertStreamNetworkAllowed(remote)).toThrow(/公网/)
    expect(() => assertStreamNetworkAllowed({ ...remote, allow_network: true })).not.toThrow()
  })

  test('gates the session-bound endpoint instead of the global one', () => {
    const models = [
      { id: 'cloud', name: 'Cloud', base_url: 'https://api.example.com/v1', model: 'cloud', api_key: '' },
      { id: 'lan', name: 'LAN', base_url: 'http://192.168.1.10:8080/v1', model: 'qwen', api_key: '' },
    ]
    const publicGlobal = { ...emptySettings(), base_url: 'https://api.example.com/v1', allow_network: false, models }
    expect(() => assertStreamNetworkAllowed(publicGlobal)).toThrow(/公网/)
    expect(() => assertStreamNetworkAllowed(publicGlobal, { sessionId: 's1', table: new Map([['s1', 'lan']]) }))
      .not.toThrow()

    const lanGlobal = { ...emptySettings(), base_url: 'http://127.0.0.1:11434/v1', allow_network: false, models }
    expect(() => assertStreamNetworkAllowed(lanGlobal)).not.toThrow()
    expect(() => assertStreamNetworkAllowed(lanGlobal, { sessionId: 's1', table: new Map([['s1', 'cloud']]) }))
      .toThrow(/公网/)
  })
})

describe('session-sweep dual prefix (旧 unified-channel.test.ts:463)', () => {
  test('project sweep keeps huaanwork-auto- and huaanwork-chat-auto- sessions', async () => {
    const root = freshTmp()
    const project = join(root, 'project')
    mkdirSync(project, { recursive: true })
    const sessionsRoot = join(root, 'dsh', 'sessions')
    const chatAuto = 'huaanwork-chat-auto-legacy-run1'
    const currentAuto = 'huaanwork-auto-legacy-run2'
    const ordinary = 'plain-user-session'
    const userChat = 'huaanwork-chat-feedfacecafebeef'
    const elsewhere = join(root, 'elsewhere')
    mkdirSync(elsewhere, { recursive: true })
    writePersistedSession(join(root, 'dsh'), chatAuto, project)
    writePersistedSession(join(root, 'dsh'), currentAuto, project)
    writePersistedSession(join(root, 'dsh'), ordinary, project)
    const userDir = join(sessionsRoot, 'user-bucket', userChat)
    mkdirSync(userDir, { recursive: true })
    writeFileSync(
      join(userDir, 'session.jsonl'),
      sessionLog([{ type: 'session', version: 0, id: userChat, createdAt: 1_000, cwd: elsewhere, delegationDepth: 0 }]),
    )

    const swept = await sweepProjectLegacySessions(sessionsRoot, [project], new Set())
    expect(swept.removed).toBe(1)
    expect(existsSync(join(sessionsRoot, 'repo', chatAuto))).toBe(true)
    expect(existsSync(join(sessionsRoot, 'repo', currentAuto))).toBe(true)
    expect(existsSync(join(sessionsRoot, 'repo', ordinary))).toBe(false)
    expect(existsSync(userDir)).toBe(true)
  })
})

/**
 * Task 6 调度器接线:发送只占坑不等待回合,排队项出队后重新复检并以队列项
 * 自己的标签、skill、at 启动。这里用一个真实调度器加可编排的 live agent,
 * 钉住应答形状、释放时机与根/模型表。
 */
describe('session.send 调度器接线', () => {
  type Harness = {
    routeCtx: RouteContext
    ctx: SessionRuntimeContext
    scheduler: TurnScheduler
    roots: Map<string, string>
    models: Map<string, string>
    followups: string[]
    followupsBySession: Map<string, string[]>
    releaseCalls: string[]
    cancelCalls: string[]
    events: RpcEvent[]
    createCalls: { sessionId: string; meta?: { cwd?: string }; rootAtCreate: string | undefined }[]
    addAgent(sessionId: string, whenIdle?: () => Promise<void>): void
    send(params: Record<string, unknown>): Promise<Record<string, unknown>>
    queueEvents(): RpcEvent[]
  }

  function bindProjects(
    profileDir: string,
    entries: readonly { projectId: string; projectRoot: string; sessionId: string }[],
  ): void {
    writeFileSync(
      join(profileDir, 'projects.json'),
      JSON.stringify({
        projects: entries.map((entry) => ({
          id: entry.projectId,
          name: entry.projectId,
          root: entry.projectRoot,
          createdAt: 1,
        })),
      }),
    )
    writeFileSync(
      join(profileDir, 'tasks.json'),
      JSON.stringify({
        tasks: entries.map((entry, index) => ({
          id: `task-${String(index)}`,
          projectId: entry.projectId,
          name: entry.projectId,
          createdAt: index,
          sessionId: entry.sessionId,
        })),
      }),
    )
  }

  function makeProject(root: string, name: string): string {
    const dir = join(root, name)
    mkdirSync(dir, { recursive: true })
    return dir
  }

  async function makeHarness(root: string, options: { max?: number; workspace?: string } = {}): Promise<Harness> {
    const routeCtx = makeRouteCtx(root, options.workspace === undefined ? undefined : { workspace: options.workspace })
    const events: RpcEvent[] = []
    routeCtx.emit = (event) => {
      events.push(event)
    }
    neutralWorkspaceRoot(root)
    await writeHuaanworkSettings(root, {
      models: [
        { id: 'm1', name: 'M1', base_url: 'http://127.0.0.1:11434/v1', model: 'm1', api_key: '' },
        { id: 'm2', name: 'M2', base_url: 'http://127.0.0.1:11434/v1', model: 'm2', api_key: '' },
      ],
      active_model_id: 'm1',
    })
    const roots = new Map<string, string>()
    const models = new Map<string, string>()
    const followups: string[] = []
    const followupsBySession = new Map<string, string[]>()
    const releaseCalls: string[] = []
    const cancelCalls: string[] = []
    const createCalls: Harness['createCalls'] = []
    const live = new Map<string, ListedAgent & { followup: (message: unknown) => void }>()
    const textOf = (message: unknown): string => {
      const content = (message as { content?: { text?: string }[] }).content ?? []
      return content.map((block) => block.text ?? '').join('')
    }
    const addAgent = (sessionId: string, whenIdle?: () => Promise<void>): void => {
      live.set(sessionId, {
        id: sessionId,
        session: { id: sessionId },
        followup: (message) => {
          const text = textOf(message)
          followups.push(text)
          const list = followupsBySession.get(sessionId) ?? []
          list.push(text)
          followupsBySession.set(sessionId, list)
        },
        whenIdle: whenIdle ?? (async () => undefined),
        cancel: (reason) => {
          cancelCalls.push(`${sessionId}:${reason.kind}`)
        },
      })
    }
    const base = createTurnScheduler({
      // 缺省像生产 index.ts 一样每次从设置文件读上限(huaanwork-host/index.ts 的
      // maxConcurrentTurns 闭包同形):settings.set 写入新上限后即生效;
      // 传入 options.max 的用例保持固定上限,不受后续设置写入影响。
      maxConcurrentTurns: () => options.max ?? readHuaanworkSettingsSync(root).max_concurrent_turns,
      modelExists: (modelId) => readHuaanworkSettingsSync(root).models.some((model) => model.id === modelId),
    })
    const scheduler: TurnScheduler = {
      ...base,
      release: (sessionId) => {
        releaseCalls.push(sessionId)
        base.release(sessionId)
      },
    }
    const ctx: SessionRuntimeContext = {
      huaanworkTurnScheduler: scheduler,
      huaanworkSessionRoots: roots,
      huaanworkSessionModels: models,
      agents: {
        get: (id) => live.get(id),
        list: () => [...live.values()],
        create: async (payload) => {
          const { sessionId, meta } = payload as { sessionId: string; meta?: { cwd?: string } }
          createCalls.push({ sessionId, ...(meta === undefined ? {} : { meta }), rootAtCreate: roots.get(sessionId) })
          addAgent(sessionId)
          return {}
        },
        resume: async (payload) => {
          const sessionId = (payload as { resumeSessionId: string }).resumeSessionId
          createCalls.push({ sessionId, rootAtCreate: roots.get(sessionId) })
          addAgent(sessionId)
          return {}
        },
      },
    }
    return {
      routeCtx,
      ctx,
      scheduler,
      roots,
      models,
      followups,
      followupsBySession,
      releaseCalls,
      cancelCalls,
      events,
      createCalls,
      addAgent,
      send: async (params) => (await sessionSend(ctx, routeCtx, params)) as Record<string, unknown>,
      queueEvents: () =>
        events.filter((event) => event.event === 'session/queue-start' || event.event === 'session/queue-fail'),
    }
  }

  test('session.send returns before the turn is idle and queues a second writer on the same root', async () => {
    const root = freshTmp()
    const h = await makeHarness(root, { max: 2 })
    const project = makeProject(root, 'project-a')
    bindProjects(root, [
      { projectId: 'pa', projectRoot: project, sessionId: 'a1' },
      { projectId: 'pa', projectRoot: project, sessionId: 'a2' },
    ])
    const idle = makeDeferred()
    const idleA2 = makeDeferred()
    h.addAgent('a1', () => idle.promise)
    h.addAgent('a2', () => idleA2.promise)
    const sent = await h.send({ text: 'first', sessionId: 'a1', tabId: 'tab-a', modelId: 'm1' })
    expect(sent).toMatchObject({ queued: true, waiting: false, started: true })
    expect(h.releaseCalls).toEqual([])
    expect(h.followups).toEqual(['first'])

    const queued = await h.send({ text: 'second', sessionId: 'a2', tabId: 'tab-b', modelId: 'm1' })
    expect(queued).toMatchObject({ queued: true, waiting: true, started: false })
    expect(h.followups).toEqual(['first'])

    idle.resolve()
    await vi.waitFor(() => expect(h.followups).toEqual(['first', 'second']))
    expect(h.releaseCalls).toEqual(['a1'])
    expect(h.queueEvents()).toContainEqual({
      event: 'session/queue-start',
      sessionId: 'a2',
      tabId: 'tab-b',
      queueItemId: expect.any(String),
    })
    idleA2.resolve()
  })

  test('two fresh neutral sessions start together when the cap is at least 2', async () => {
    const root = freshTmp()
    const h = await makeHarness(root, { max: 2 })
    const freshA = sessionNew(h.routeCtx, { fresh: true })
    const freshB = sessionNew(h.routeCtx, { fresh: true })
    const idleA = makeDeferred()
    const idleB = makeDeferred()
    h.addAgent(freshA.sessionId, () => idleA.promise)
    h.addAgent(freshB.sessionId, () => idleB.promise)

    const sentA = await h.send({ text: 'a', sessionId: freshA.sessionId, tabId: 'tab-a', modelId: 'm1' })
    const sentB = await h.send({ text: 'b', sessionId: freshB.sessionId, tabId: 'tab-b', modelId: 'm1' })

    expect(sentA).toMatchObject({ started: true, waiting: false })
    expect(sentB).toMatchObject({ started: true, waiting: false })
    expect(h.followupsBySession.get(freshA.sessionId)).toEqual(['a'])
    expect(h.followupsBySession.get(freshB.sessionId)).toEqual(['b'])
    idleA.resolve()
    idleB.resolve()
  })

  test('cancelling a running turn keeps the slot until the turn is idle', async () => {
    const root = freshTmp()
    const h = await makeHarness(root)
    const idle = makeDeferred()
    h.addAgent('a1', () => idle.promise)
    await h.send({ text: 'first', sessionId: 'a1', tabId: 'tab-a', modelId: 'm1' })

    sessionCancel(h.ctx, h.routeCtx, { sessionId: 'a1' })
    expect(h.cancelCalls).toEqual(['a1:user'])
    expect(h.releaseCalls).toEqual([])

    idle.resolve()
    await vi.waitFor(() => expect(h.releaseCalls).toEqual(['a1']))
  })

  test('session.resume keeps working while another project turn is active', async () => {
    const root = freshTmp()
    const projectA = makeProject(root, 'project-a')
    const projectB = makeProject(root, 'project-b')
    const routeCtx = makeRouteCtx(root, { workspace: projectA })
    const sessionB = 'huaanwork-bbbbbbbbbbbbbbbb'
    writePersistedSession(routeCtx.dshHome, sessionB, projectB)
    writeFileSync(
      join(root, 'projects.json'),
      JSON.stringify({ projects: [{ id: 'pb', name: 'B', root: projectB, createdAt: 1 }] }),
    )
    const { ctx, calls } = fakeAgentsRegistry()
    // 另一个项目根上的用户回合正在进行:resume 只恢复会话,不占根写者,也不读自动化计数。
    expect(
      ctx.huaanworkTurnScheduler!.admitUserTurn({
        sessionId: sessionIdFor(projectA),
        tabId: 'tab-a',
        text: '占用另一个根',
        modelId: 'default',
        root: projectA,
      }),
    ).toMatchObject({ kind: 'start' })
    await expect(sessionResume(ctx, routeCtx, { sessionId: sessionB })).resolves.toEqual({
      sessionId: sessionB,
      resumed: true,
    })
    expect(calls.map((call) => call.method)).toEqual(['resume'])
  })

  test('a missing writable root does not start', async () => {
    const root = freshTmp()
    const h = await makeHarness(root)
    bindProjects(root, [
      { projectId: 'p-missing', projectRoot: join(root, 'missing-project'), sessionId: 'missing' },
    ])
    h.addAgent('missing')

    await expect(h.send({ text: 'hello', sessionId: 'missing', tabId: 'tab-a', modelId: 'm1' }))
      .rejects.toThrow(/不存在/)
    expect(h.followups).toEqual([])
    expect(h.scheduler.activeTurnCount()).toBe(0)
  })

  test('a failed queued item releases the cap for the next root', async () => {
    const root = freshTmp()
    const h = await makeHarness(root, { max: 1 })
    const projectA = makeProject(root, 'project-a')
    const projectB = makeProject(root, 'project-b')
    const projectC = makeProject(root, 'project-c')
    bindProjects(root, [
      { projectId: 'pa', projectRoot: projectA, sessionId: 'a' },
      { projectId: 'pb', projectRoot: projectB, sessionId: 'b' },
      { projectId: 'pc', projectRoot: projectC, sessionId: 'c' },
    ])
    const idleA = makeDeferred()
    h.addAgent('a', () => idleA.promise)
    h.addAgent('b')
    h.addAgent('c')

    await h.send({ text: 'active', sessionId: 'a', tabId: 'tab-a', modelId: 'm1' })
    const queuedB = await h.send({ text: 'queued-b', sessionId: 'b', tabId: 'tab-b', modelId: 'm1' })
    await h.send({ text: 'queued-c', sessionId: 'c', tabId: 'tab-c', modelId: 'm2' })
    expect(queuedB).toMatchObject({ waiting: true, started: false })

    // 出队前模型 m1 被删;m2 仍可用。名额 1 ⇒ 失败项独占一次 drain。
    await writeHuaanworkSettings(root, {
      models: [{ id: 'm2', name: 'M2', base_url: 'http://127.0.0.1:11434/v1', model: 'm2', api_key: '' }],
      active_model_id: 'm2',
    })
    idleA.resolve()

    await vi.waitFor(() => expect(h.followups).toContain('queued-c'))
    expect(h.followups).toEqual(['active', 'queued-c'])
    expect(h.queueEvents()).toContainEqual({
      event: 'session/queue-fail',
      sessionId: 'b',
      tabId: 'tab-b',
      queueItemId: expect.any(String),
      reason: '模型不存在',
    })
    expect(h.queueEvents().filter((event) => event.event === 'session/queue-start'))
      .toContainEqual({
        event: 'session/queue-start',
        sessionId: 'c',
        tabId: 'tab-c',
        queueItemId: expect.any(String),
      })
    expect(h.queueEvents().some(
      (event) => event.event === 'session/queue-start' && 'sessionId' in event && event.sessionId === 'b',
    )).toBe(false)
  })

  // R-5:准入时冻结的根对该回合权威。排队期间任务改绑到另一个项目根后,
  // 出队创建 agent 仍必须落在排队时的根上,否则写者锁与 agent 的 cwd/沙箱根不一致。
  test('a queued turn creates its agent on the root frozen at admission', async () => {
    const root = freshTmp()
    const h = await makeHarness(root, { max: 1 })
    const projectA = makeProject(root, 'project-a')
    const projectB = makeProject(root, 'project-b')
    const projectC = makeProject(root, 'project-c')
    bindProjects(root, [
      { projectId: 'pa', projectRoot: projectA, sessionId: 'a' },
      { projectId: 'pb', projectRoot: projectB, sessionId: 'b' },
    ])
    const idleA = makeDeferred()
    h.addAgent('a', () => idleA.promise)
    // b 没有 live agent、也没有持久化日志:出队后走 create 路径。

    await h.send({ text: 'active', sessionId: 'a', tabId: 'tab-a', modelId: 'm1' })
    const queuedB = await h.send({ text: 'queued-b', sessionId: 'b', tabId: 'tab-b', modelId: 'm1' })
    expect(queuedB).toMatchObject({ waiting: true, started: false })

    // 排队期间把 b 的任务改绑到第三个项目根:再次推导就会得到 projectC。
    bindProjects(root, [
      { projectId: 'pa', projectRoot: projectA, sessionId: 'a' },
      { projectId: 'pc', projectRoot: projectC, sessionId: 'b' },
    ])

    idleA.resolve()
    await vi.waitFor(() => expect(h.followupsBySession.get('b')).toEqual(['queued-b']))

    const created = h.createCalls.find((call) => call.sessionId === 'b')
    expect(created?.meta?.cwd).toBe(resolve(projectB))
    expect(created?.rootAtCreate).toBe(resolve(projectB))
    expect(h.roots.get('b')).toBe(resolve(projectB))
  })

  // 最终评审 Important 2:删除会话必须收掉它在调度器里的等待项,否则下一次
  // drain 会对已删除会话走 sendToAgent → ensureChannelAgent,无 header 后重新
  // create,已删除会话被复活并执行排队文本。
  test('session.remove cancels the removed session’s queued items so a drain cannot resurrect it', async () => {
    const root = freshTmp()
    const h = await makeHarness(root, { max: 1 })
    const projectA = makeProject(root, 'project-a')
    const projectB = makeProject(root, 'project-b')
    bindProjects(root, [
      { projectId: 'pa', projectRoot: projectA, sessionId: 'a' },
      { projectId: 'pa', projectRoot: projectA, sessionId: 'victim' },
      { projectId: 'pb', projectRoot: projectB, sessionId: 'b' },
    ])
    // victim 有持久化日志:session.remove 要能找到并删掉它;删除后 header 即消失。
    writePersistedSession(h.routeCtx.dshHome, 'victim', projectA)
    const idleA = makeDeferred()
    const idleB = makeDeferred()
    h.addAgent('a', () => idleA.promise)
    h.addAgent('b', () => idleB.promise)

    // 名额 1:a 在 projectA 执行;victim 同根排队(早于 b);b 因名额满排队。
    await h.send({ text: 'active', sessionId: 'a', tabId: 'tab-a', modelId: 'm1' })
    const queuedVictim = await h.send({ text: 'queued-victim', sessionId: 'victim', tabId: 'tab-victim', modelId: 'm1' })
    await h.send({ text: 'queued-b', sessionId: 'b', tabId: 'tab-b', modelId: 'm1' })
    expect(queuedVictim).toMatchObject({ waiting: true, started: false })

    await expect(sessionRemove(h.ctx, h.routeCtx, { sessionId: 'victim' })).resolves.toEqual({ removed: true })
    await expect(sessionOpen(h.routeCtx, { sessionId: 'victim' })).rejects.toThrow(/was not found/)

    // a 空闲触发 drain:victim 不得被 create/resume/复活,b 正常接手名额。
    idleA.resolve()
    await vi.waitFor(() => expect(h.followupsBySession.get('b')).toEqual(['queued-b']))
    expect(h.createCalls.map((call) => call.sessionId)).not.toContain('victim')
    expect(h.followupsBySession.get('victim') ?? []).toEqual([])
    expect(h.queueEvents().some(
      (event) => event.event === 'session/queue-start' && 'sessionId' in event && event.sessionId === 'victim',
    )).toBe(false)
    expect(h.queueEvents()).toContainEqual({
      event: 'session/queue-start',
      sessionId: 'b',
      tabId: 'tab-b',
      queueItemId: expect.any(String),
    })
    expect(h.releaseCalls).toEqual(['a'])
    idleB.resolve()
  })

  test('a child session does not increment the active turn count', async () => {
    const root = freshTmp()
    const h = await makeHarness(root, { max: 1 })
    const project = makeProject(root, 'project-a')
    bindProjects(root, [{ projectId: 'pa', projectRoot: project, sessionId: 'parent' }])
    const idle = makeDeferred()
    h.addAgent('parent', () => idle.promise)

    // 真实子代理启动路径:skills 插件监听 subagent/start 登记子会话;假 activation
    // 在 startActivation 的父会话作用域里同步派发该事件(与 skills.spec.ts 的 harness 同形)。
    const startListeners: ((info: unknown) => void)[] = []
    let startedChildId: string | undefined
    h.ctx.huaanworkSubagentRuns = createSubagentRunRegistry({ activityFlushMs: 0, emit: () => undefined })
    h.ctx.subagents = {
      startActivation: async (spec) => {
        const childId = spec.childId
        if (childId === undefined) throw new Error('activation spec missing childId')
        startedChildId = childId
        for (const listener of startListeners) listener({ id: childId })
        return { childId, result: Promise.resolve({}), dispose: async () => undefined }
      },
    }
    const eventCtx = h.ctx as SessionRuntimeContext & {
      skills: { register: (skill: unknown) => () => void }
      on: (event: string, listener: (info: unknown) => void) => () => void
    }
    eventCtx.skills = { register: () => () => undefined }
    eventCtx.on = (event, listener) => {
      if (event === 'subagent/start') startListeners.push(listener as (info: unknown) => void)
      return () => undefined
    }
    applySkills(eventCtx as never)

    const emptyDirectory = {
      list: () => ({ items: [] }),
      refresh: async () => ({ items: [] }),
      get: async () => undefined,
      setEnabled: () => undefined,
      addEndpoint: () => ({ ok: false as const, fieldErrors: [] }),
      removeEndpoint: () => undefined,
      snapshotForRuntime: () => ({ items: [] }),
    }
    setAgentsDirectory({
      ...emptyDirectory,
      list: () => ({
        items: [
          {
            name: 'child-agent',
            source: 'catalog',
            kind: 'agent',
            description: '子代理',
            version: '1.0.0',
            permissions: [],
            enabled: true,
          },
        ],
      }),
      get: async () => ({ persona: '你是子代理' }),
    } as never)

    try {
      const sent = await h.send({
        text: '@child-agent 整理本周进展',
        sessionId: 'parent',
        tabId: 'tab-a',
        modelId: 'm1',
      })
      expect(sent).toMatchObject({ started: true })
      expect(startedChildId).toEqual(expect.any(String))
      // 子会话经真实 subagent/start 事件登记,不是测试里直接调 registerChildSession。
      expect(childrenOf('parent')).toEqual([startedChildId])
      // 父回合占一个名额;子代理启动后计数与写者都不变。
      expect(h.scheduler.activeTurnCount()).toBe(1)
      expect(h.scheduler.soleCapWriterSessionId()).toBe('parent')
      expect(h.followups).toHaveLength(1)

      // 若子代理启动被误当成一次用户准入(即便同根排队),父回合结束后它会被出队。
      idle.resolve()
      await vi.waitFor(() => expect(h.releaseCalls).toEqual(['parent']))
      expect(h.scheduler.activeTurnCount()).toBe(0)
      expect(h.followups).toHaveLength(1)
      expect(h.queueEvents()).toEqual([])
    } finally {
      setAgentsDirectory(emptyDirectory as never)
      setBundledSkillRegistrar(null)
    }
  })

  test('a late release from the first turn does not drop the next turn', async () => {
    const root = freshTmp()
    const h = await makeHarness(root, { max: 1 })
    const project = makeProject(root, 'project-a')
    bindProjects(root, [
      { projectId: 'pa', projectRoot: project, sessionId: 'same-session' },
      { projectId: 'pa', projectRoot: project, sessionId: 'other-session' },
    ])
    // T1、T2 是同一 sessionId(同一根、同一 live agent);T3 在另一会话上排队。
    const idle = manualIdle()
    const idleOther = manualIdle()
    h.addAgent('same-session', idle.whenIdle)
    h.addAgent('other-session', idleOther.whenIdle)

    await h.send({ text: 'first', sessionId: 'same-session', tabId: 'tab-1', modelId: 'm1' })
    const second = await h.send({ text: 'second', sessionId: 'same-session', tabId: 'tab-1', modelId: 'm1' })
    const third = await h.send({ text: 'third', sessionId: 'other-session', tabId: 'tab-3', modelId: 'm1' })
    expect(second).toMatchObject({ waiting: true, started: false })
    expect(third).toMatchObject({ waiting: true, started: false })
    expect(h.followups).toEqual(['first'])

    // T1 的 idle 迟到第二次:同一个 releaseOnce 再被调用一次,不得放掉接手同一会话的 T2。
    idle.fire(0, 2)
    await vi.waitFor(() => expect(h.followups).toEqual(['first', 'second']))
    expect(h.releaseCalls).toEqual(['same-session'])
    expect(h.scheduler.soleCapWriterSessionId()).toBe('same-session')
    expect(h.scheduler.activeTurnCount()).toBe(1)
    await new Promise((done) => setTimeout(done, 20))
    expect(h.followups).toEqual(['first', 'second'])

    // T2 结束后名额才轮到 T3;T2 与 T3 不得同时 followup。
    idle.fire(1)
    await vi.waitFor(() => expect(h.followups).toEqual(['first', 'second', 'third']))
    expect(h.scheduler.soleCapWriterSessionId()).toBe('other-session')
    expect(h.scheduler.activeTurnCount()).toBe(1)

    idleOther.fire(0)
    await vi.waitFor(() => expect(h.scheduler.activeTurnCount()).toBe(0))
    // T1 的重复 idle 只释放一次;序列里另外两次分别是 T2 与 T3 各自的回合结束。
    expect(h.releaseCalls).toEqual(['same-session', 'same-session', 'other-session'])
  })

  test('cancelling a queued item leaves the running turn', async () => {
    const root = freshTmp()
    const h = await makeHarness(root, { max: 2 })
    const project = makeProject(root, 'project-a')
    bindProjects(root, [
      { projectId: 'pa', projectRoot: project, sessionId: 'a1' },
      { projectId: 'pa', projectRoot: project, sessionId: 'a2' },
    ])
    const idle = makeDeferred()
    h.addAgent('a1', () => idle.promise)
    h.addAgent('a2')
    h.addAgent('child-of-a1')
    registerChildSession('a1', 'child-of-a1')

    await h.send({ text: 'first', sessionId: 'a1', tabId: 'tab-a', modelId: 'm1' })
    const queued = await h.send({ text: 'second', sessionId: 'a2', tabId: 'tab-b', modelId: 'm1' })
    expect(queued.queueItemId).toEqual(expect.any(String))

    sessionCancel(h.ctx, h.routeCtx, { sessionId: 'a1', queueItemId: queued.queueItemId })
    expect(h.cancelCalls).toEqual([])
    expect(h.releaseCalls).toEqual([])
    expect(h.scheduler.activeTurnCount()).toBe(1)
    expect(h.followups).toEqual(['first'])

    idle.resolve()
    await vi.waitFor(() => expect(h.releaseCalls).toEqual(['a1']))
    expect(h.followups).toEqual(['first'])
  })

  test('a queued skill and at replay on dequeue', async () => {
    const root = freshTmp()
    const h = await makeHarness(root, { max: 1 })
    const project = makeProject(root, 'project-a')
    bindProjects(root, [
      { projectId: 'pa', projectRoot: project, sessionId: 'a1' },
      { projectId: 'pa', projectRoot: project, sessionId: 'skill-session' },
      { projectId: 'pa', projectRoot: project, sessionId: 'at-session' },
    ])
    mkdirSync(join(root, 'skills', 'demo'), { recursive: true })
    writeFileSync(
      join(root, 'skills', 'demo', 'SKILL.md'),
      ['---', 'name: demo', 'description: 演示技能', '---', '', '按演示技能说明执行。'].join('\n'),
      'utf8',
    )
    setUserSkillToggle(root, 'demo', true)
    const idleA = makeDeferred()
    const idleSkill = makeDeferred()
    h.addAgent('a1', () => idleA.promise)
    h.addAgent('skill-session', () => idleSkill.promise)
    h.addAgent('at-session')
    const activationSpecs: { childId?: string }[] = []
    h.ctx.subagents = {
      startActivation: async (spec: never) => {
        activationSpecs.push(spec as { childId?: string })
        return {
          childId: 'legacy-child',
          result: Promise.resolve({ ok: true }),
          dispose: async () => undefined,
        }
      },
    } as never
    h.ctx.huaanworkSubagentRuns = createSubagentRunRegistry({ activityFlushMs: 0, emit: () => undefined })
    const emptyDirectory = {
      list: () => ({ items: [] }),
      refresh: async () => ({ items: [] }),
      get: async () => undefined,
      setEnabled: () => undefined,
      addEndpoint: () => ({ ok: false as const, fieldErrors: [] }),
      removeEndpoint: () => undefined,
      snapshotForRuntime: () => ({ items: [] }),
    }
    setAgentsDirectory({
      ...emptyDirectory,
      list: () => ({
        items: [
          {
            name: 'legacy-assistant',
            source: 'catalog',
            kind: 'agent',
            description: '旧目录智能体',
            version: '1.0.0',
            permissions: [],
            enabled: true,
          },
        ],
      }),
      get: async () => ({ persona: '你是旧目录助手' }),
    } as never)

    try {
      await h.send({ text: 'first', sessionId: 'a1', tabId: 'tab-a', modelId: 'm1' })
      const skillQueued = await h.send({
        text: '跑一下',
        sessionId: 'skill-session',
        tabId: 'tab-skill',
        modelId: 'm1',
        skill: 'demo',
      })
      const atQueued = await h.send({
        text: '整理本周进展',
        sessionId: 'at-session',
        tabId: 'tab-at',
        modelId: 'm1',
        at: { name: 'legacy-assistant', clientMessageId: '42' },
      })
      expect(skillQueued).toMatchObject({ waiting: true, started: false })
      expect(atQueued).toMatchObject({ waiting: true, started: false })

      idleA.resolve()
      await vi.waitFor(() => expect(h.followupsBySession.get('skill-session')?.length).toBe(1))
      const skillText = h.followupsBySession.get('skill-session')![0]!
      expect(skillText).toContain('# 已启用技能：demo')
      expect(skillText).toContain('用户请求：')
      expect(skillText).toContain('跑一下')

      idleSkill.resolve()
      await vi.waitFor(() => expect(h.followupsBySession.get('at-session')?.length).toBe(1))
      expect(h.followupsBySession.get('at-session')![0]).toContain('整理本周进展')
      expect(activationSpecs[0]?.childId).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
      )
      const runs = h.ctx.huaanworkSubagentRuns!.snapshot('at-session').runs
      expect(runs[0]?.clientMessageId).toBe('42')

      expect(h.queueEvents()).toEqual(expect.arrayContaining([
        {
          event: 'session/queue-start',
          sessionId: 'skill-session',
          tabId: 'tab-skill',
          queueItemId: expect.any(String),
        },
        {
          event: 'session/queue-start',
          sessionId: 'at-session',
          tabId: 'tab-at',
          queueItemId: expect.any(String),
        },
      ]))
    } finally {
      setAgentsDirectory(emptyDirectory as never)
    }
  })

  test('a queued /explore replays with the lease attached before dequeue sends', async () => {
    const root = freshTmp()
    const h = await makeHarness(root, { max: 1 })
    const project = makeProject(root, 'project-a')
    bindProjects(root, [
      { projectId: 'pa', projectRoot: project, sessionId: 'a1' },
      { projectId: 'pa', projectRoot: project, sessionId: 'explore-session' },
    ])
    const idleA = makeDeferred()
    h.addAgent('a1', () => idleA.promise)
    h.addAgent('explore-session')
    const attachments = emptyAttachments()
    h.ctx.huaanworkAttachments = attachments
    h.ctx.huaanworkPackageChildAllow = new Map()
    ;(h.ctx as unknown as { tools: unknown }).tools = { presentAs: () => () => undefined, schemas: () => [] }
    ;(h.ctx as unknown as { on(event: string, listener: () => void): void }).on = () => undefined
    applyPresentAs(h.ctx as never)
    const store = createSystemSkillLeaseStore(h.ctx as never)
    h.ctx.huaanworkSystemSkillLeases = store

    await h.send({ text: 'first', sessionId: 'a1', tabId: 'tab-a', modelId: 'm1' })
    const queued = await h.send({
      text: '看看',
      sessionId: 'explore-session',
      tabId: 'tab-explore',
      modelId: 'm1',
      skill: 'explore',
    })
    expect(queued).toMatchObject({ waiting: true, started: false })
    // 排队期间不挂租约:只有出队并真正 followup 的回合才挂。
    expect(store.kindOf('explore-session')).toBeUndefined()

    idleA.resolve()
    await vi.waitFor(() => expect(h.followupsBySession.get('explore-session')?.length).toBe(1))
    expect(store.kindOf('explore-session')).toBe('explore')
    expect(attachments.sessionAgentTools.get('explore-session')?.has('subagent')).toBe(true)
    expect(h.followupsBySession.get('explore-session')![0]).toContain('# 已启用技能：explore')
  })

  test('a queued /test-fix replays with the lease attached before dequeue sends', async () => {
    const root = freshTmp()
    const h = await makeHarness(root, { max: 1 })
    const project = makeProject(root, 'project-a')
    bindProjects(root, [
      { projectId: 'pa', projectRoot: project, sessionId: 'a1' },
      { projectId: 'pa', projectRoot: project, sessionId: 'test-fix-session' },
    ])
    const idleA = makeDeferred()
    h.addAgent('a1', () => idleA.promise)
    h.addAgent('test-fix-session')
    const attachments = emptyAttachments()
    h.ctx.huaanworkAttachments = attachments
    h.ctx.huaanworkPackageChildAllow = new Map()
    ;(h.ctx as unknown as { tools: unknown }).tools = { presentAs: () => () => undefined, schemas: () => [] }
    ;(h.ctx as unknown as { on(event: string, listener: () => void): void }).on = () => undefined
    applyPresentAs(h.ctx as never)
    const store = createSystemSkillLeaseStore(h.ctx as never)
    h.ctx.huaanworkSystemSkillLeases = store

    await h.send({ text: 'first', sessionId: 'a1', tabId: 'tab-a', modelId: 'm1' })
    const queued = await h.send({
      text: '修一下',
      sessionId: 'test-fix-session',
      tabId: 'tab-fix',
      modelId: 'm1',
      skill: 'test-fix',
    })
    expect(queued).toMatchObject({ waiting: true, started: false })
    expect(store.kindOf('test-fix-session')).toBeUndefined()

    idleA.resolve()
    await vi.waitFor(() => expect(h.followupsBySession.get('test-fix-session')?.length).toBe(1))
    expect(store.kindOf('test-fix-session')).toBe('test-fix')
    expect(attachments.sessionAgentTools.get('test-fix-session')?.has('subagent')).toBe(true)
    expect(h.followupsBySession.get('test-fix-session')![0]).toContain('# 已启用技能：test-fix')
  })

  test('session.send without a tab throws 缺少标签', async () => {
    const root = freshTmp()
    const h = await makeHarness(root)
    h.addAgent('a1')
    await expect(h.send({ text: 'hello', sessionId: 'a1', modelId: 'm1' })).rejects.toThrow(/缺少标签/)
    expect(h.followups).toEqual([])
  })

  test('the send records the session model and writable root until removal', async () => {
    const root = freshTmp()
    const h = await makeHarness(root)
    const project = makeProject(root, 'project-a')
    bindProjects(root, [{ projectId: 'pa', projectRoot: project, sessionId: 's1' }])
    const idle = makeDeferred()
    h.addAgent('s1', () => idle.promise)

    await h.send({ text: 'work', sessionId: 's1', tabId: 'tab-a', modelId: 'm2' })
    expect(h.models.get('s1')).toBe('m2')
    expect(h.roots.get('s1')).toBe(resolve(project))

    idle.resolve()
    await vi.waitFor(() => expect(h.releaseCalls).toEqual(['s1']))
    expect(h.models.get('s1')).toBe('m2')
    expect(h.roots.get('s1')).toBe(resolve(project))

    writePersistedSession(h.routeCtx.dshHome, 's1', project)
    await sessionRemove(h.ctx, h.routeCtx, { sessionId: 's1' })
    expect(h.models.has('s1')).toBe(false)
    expect(h.roots.has('s1')).toBe(false)
  })

  test('session.new uses an existing absolute cwd without moving the foreground root', () => {
    const root = freshTmp()
    const routeCtx = makeRouteCtx(root)
    const other = join(root, 'other-project')
    mkdirSync(other)
    const created = sessionNew(routeCtx, { cwd: other })
    expect(created.cwd).toBe(resolve(other))
    expect(created.sessionId).toBe(sessionIdFor(other))
    expect(routeCtx.workspaceRoot.current).toBe(join(root, 'workspace'))
  })

  test('foreground switch leaves the background session root', async () => {
    const root = freshTmp()
    const h = await makeHarness(root)
    const projectA = makeProject(root, 'project-a')
    const projectB = makeProject(root, 'project-b')
    bindProjects(root, [{ projectId: 'pa', projectRoot: projectA, sessionId: 's1' }])
    const idle = makeDeferred()
    h.addAgent('s1', () => idle.promise)
    h.routeCtx.workspaceRoot.current = projectA

    await h.send({ text: 'work', sessionId: 's1', tabId: 'tab-a', modelId: 'm1' })
    await openWorkspace(h.routeCtx, projectB)
    expect(h.routeCtx.workspaceRoot.current).toBe(resolve(projectB))
    expect(sessionWorkspaceRoot(h.ctx, 's1')).toBe(resolve(projectA))
    idle.resolve()
  })

  test('first project creation keeps its root while another is foreground', async () => {
    const root = freshTmp()
    const h = await makeHarness(root)
    const projectA = makeProject(root, 'project-a')
    const projectB = makeProject(root, 'project-b')
    bindProjects(root, [{ projectId: 'pb', projectRoot: projectB, sessionId: 'new-session' }])
    h.routeCtx.workspaceRoot.current = projectA

    const sent = await h.send({ text: 'work', sessionId: 'new-session', tabId: 'tab-a', modelId: 'm2' })
    expect(sent).toMatchObject({ started: true })
    expect(h.createCalls).toHaveLength(1)
    expect(h.createCalls[0]?.meta?.cwd).toBe(resolve(projectB))
    expect(h.createCalls[0]?.rootAtCreate).toBe(resolve(projectB))
    expect(h.models.get('new-session')).toBe('m2')
  })

  test('a fresh channel send records the admitted root when no entry exists', async () => {
    const root = freshTmp()
    const h = await makeHarness(root)
    const channelId = sessionIdFor(h.routeCtx.workspaceRoot.current)
    h.addAgent(channelId)

    await h.send({ text: 'hello', tabId: 'tab-a', modelId: 'm1' })
    expect(h.models.get(channelId)).toBe('m1')
    expect(h.roots.get(channelId)).toBe(resolve(neutralWorkspaceRoot(root)))
  })

  // —— Task 9:子任务记住模型 ——
  const taskModels = (root: string): Record<string, string | undefined> => {
    const path = join(root, 'tasks.json')
    if (!existsSync(path)) return {}
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as { tasks?: { id: string; modelId?: string }[] }
    return Object.fromEntries((parsed.tasks ?? []).map((task) => [task.id, task.modelId]))
  }

  test('the send writes the admitted model onto the bound subtask once it starts', async () => {
    const root = freshTmp()
    const h = await makeHarness(root)
    const project = makeProject(root, 'project-a')
    bindProjects(root, [{ projectId: 'pa', projectRoot: project, sessionId: 's1' }])
    const idle = makeDeferred()
    h.addAgent('s1', () => idle.promise)

    const sent = await h.send({ text: 'work', sessionId: 's1', tabId: 'tab-a', modelId: 'm2' })
    expect(sent).toMatchObject({ started: true })
    expect(taskModels(root)).toEqual({ 'task-0': 'm2' })

    // 下一次发送换模型也不改写已记住的选择。
    idle.resolve()
    await vi.waitFor(() => expect(h.releaseCalls).toEqual(['s1']))
    await h.send({ text: 'more', sessionId: 's1', tabId: 'tab-a', modelId: 'm1' })
    expect(taskModels(root)).toEqual({ 'task-0': 'm2' })
    expect(h.models.get('s1')).toBe('m1')
  })

  test('a queued send writes the model only after the dequeue is admitted', async () => {
    const root = freshTmp()
    const h = await makeHarness(root, { max: 1 })
    const projectA = makeProject(root, 'project-a')
    const projectB = makeProject(root, 'project-b')
    bindProjects(root, [
      { projectId: 'pa', projectRoot: projectA, sessionId: 'a' },
      { projectId: 'pb', projectRoot: projectB, sessionId: 'b' },
    ])
    const idleA = makeDeferred()
    h.addAgent('a', () => idleA.promise)
    h.addAgent('b')

    await h.send({ text: 'active', sessionId: 'a', tabId: 'tab-a', modelId: 'm1' })
    const queued = await h.send({ text: 'waiting', sessionId: 'b', tabId: 'tab-b', modelId: 'm2' })
    expect(queued).toMatchObject({ started: false, waiting: true })
    // 还没执行就落盘会让选择与事实不符:排队期间只有已开始的会话被记住。
    expect(taskModels(root)['task-0']).toBe('m1')
    expect(taskModels(root)['task-1']).toBeUndefined()

    idleA.resolve()
    await vi.waitFor(() => expect(h.followups).toEqual(['active', 'waiting']))
    await vi.waitFor(() => expect(taskModels(root)).toEqual({ 'task-0': 'm1', 'task-1': 'm2' }))
  })

  test('a cap raise via settings.set drains the queue without a turn release', async () => {
    const root = freshTmp()
    // 上限跟设置文件(同生产 index.ts):初始上限 1,A 根活动、B 根排队。
    const h = await makeHarness(root)
    const projectA = makeProject(root, 'project-a')
    const projectB = makeProject(root, 'project-b')
    bindProjects(root, [
      { projectId: 'pa', projectRoot: projectA, sessionId: 'a' },
      { projectId: 'pb', projectRoot: projectB, sessionId: 'b' },
    ])
    await writeHuaanworkSettings(root, { max_concurrent_turns: 1 })
    const idleA = makeDeferred()
    const idleB = makeDeferred()
    h.addAgent('a', () => idleA.promise)
    h.addAgent('b', () => idleB.promise)

    await h.send({ text: 'active', sessionId: 'a', tabId: 'tab-a', modelId: 'm1' })
    const queuedB = await h.send({ text: 'queued-b', sessionId: 'b', tabId: 'tab-b', modelId: 'm1' })
    expect(queuedB).toMatchObject({ waiting: true, started: false })
    expect(h.followups).toEqual(['active'])

    // 真实 settings.set 路由把上限写回 3:A 的 idle 保持未 resolve,
    // B 不得等待 A 释放就应收到 queue-start 与 followup(GUI 3.4 回归)。
    h.routeCtx.runtimeCtx = h.ctx
    const settingsRoute = ROUTE_TABLE.find((route) => route.method === 'settings.set')!
    const written = (await settingsRoute.handler(
      { params: {}, body: { max_concurrent_turns: 3 }, query: new URLSearchParams() },
      h.routeCtx,
    )) as { max_concurrent_turns: number }
    expect(written.max_concurrent_turns).toBe(3)

    await vi.waitFor(() => expect(h.followupsBySession.get('b')).toEqual(['queued-b']))
    expect(h.queueEvents()).toContainEqual({
      event: 'session/queue-start',
      sessionId: 'b',
      tabId: 'tab-b',
      queueItemId: expect.any(String),
    })
    // A 的回合未被释放、未被重新输入;名额现在由 A 与 B 各占一个。
    expect(h.releaseCalls).toEqual([])
    expect(h.cancelCalls).toEqual([])
    expect(h.scheduler.activeTurnCount()).toBe(2)

    idleA.resolve()
    idleB.resolve()
  })

  test('a cap lower via settings.set is a no-op for active writers and waiting roots', async () => {
    const root = freshTmp()
    const h = await makeHarness(root)
    const projectA = makeProject(root, 'project-a')
    const projectB = makeProject(root, 'project-b')
    const projectC = makeProject(root, 'project-c')
    bindProjects(root, [
      { projectId: 'pa', projectRoot: projectA, sessionId: 'a' },
      { projectId: 'pb', projectRoot: projectB, sessionId: 'b' },
      { projectId: 'pc', projectRoot: projectC, sessionId: 'c' },
    ])
    await writeHuaanworkSettings(root, { max_concurrent_turns: 2 })
    const idleA = makeDeferred()
    const idleB = makeDeferred()
    h.addAgent('a', () => idleA.promise)
    h.addAgent('b', () => idleB.promise)
    h.addAgent('c')

    await h.send({ text: 'active-a', sessionId: 'a', tabId: 'tab-a', modelId: 'm1' })
    await h.send({ text: 'active-b', sessionId: 'b', tabId: 'tab-b', modelId: 'm1' })
    const queuedC = await h.send({ text: 'queued-c', sessionId: 'c', tabId: 'tab-c', modelId: 'm1' })
    expect(queuedC).toMatchObject({ waiting: true, started: false })

    // 名额已满时调低上限:活动写者不释放、不取消,等待根不得启动。
    h.routeCtx.runtimeCtx = h.ctx
    const settingsRoute = ROUTE_TABLE.find((route) => route.method === 'settings.set')!
    await settingsRoute.handler(
      { params: {}, body: { max_concurrent_turns: 1 }, query: new URLSearchParams() },
      h.routeCtx,
    )

    await new Promise((done) => setTimeout(done, 20))
    expect(h.followups).toEqual(['active-a', 'active-b'])
    expect(h.queueEvents()).toEqual([])
    expect(h.releaseCalls).toEqual([])
    expect(h.cancelCalls).toEqual([])
    expect(h.scheduler.activeTurnCount()).toBe(2)

    idleA.resolve()
    idleB.resolve()
  })

  test('a subtask keeps an existing model choice and a session without a subtask writes nothing', async () => {
    const root = freshTmp()
    const h = await makeHarness(root)
    const project = makeProject(root, 'project-a')
    writeFileSync(
      join(root, 'projects.json'),
      JSON.stringify({ projects: [{ id: 'pa', name: 'A', root: project, createdAt: 1 }] }),
    )
    writeFileSync(
      join(root, 'tasks.json'),
      JSON.stringify({
        tasks: [{ id: 'chosen', projectId: 'pa', name: '周报', createdAt: 1, sessionId: 's1', modelId: 'm1' }],
      }),
    )
    const idle = makeDeferred()
    h.addAgent('s1', () => idle.promise)

    await h.send({ text: 'work', sessionId: 's1', tabId: 'tab-a', modelId: 'm2' })
    expect(taskModels(root)).toEqual({ chosen: 'm1' })
    idle.resolve()
    await vi.waitFor(() => expect(h.releaseCalls).toEqual(['s1']))

    // 没有绑定子任务的会话:不创建、不修改 tasks.json。
    const tasksBefore = readFileSync(join(root, 'tasks.json'), 'utf8')
    h.addAgent('free-session')
    await h.send({ text: 'hello', sessionId: 'free-session', tabId: 'tab-c', modelId: 'm2' })
    expect(readFileSync(join(root, 'tasks.json'), 'utf8')).toBe(tasksBefore)
  })

  // R-4:出队后、followup 之前取消必须拦住在途启动。B 的 create 挂闸,
  // 取消发生在这段窗口内;放闸后 B 的文本不得送达 agent。
  test('session.cancel during the dequeue→followup window stops the queued text', async () => {
    const root = freshTmp()
    const h = await makeHarness(root, { max: 1 })
    const projectA = makeProject(root, 'project-a')
    const projectB = makeProject(root, 'project-b')
    bindProjects(root, [
      { projectId: 'pa', projectRoot: projectA, sessionId: 'a' },
      { projectId: 'pb', projectRoot: projectB, sessionId: 'b' },
    ])
    const idleA = makeDeferred()
    h.addAgent('a', () => idleA.promise)
    // b 既无 live agent 也无持久化日志:出队后走 create,在该 await 上挂闸。
    const createEntered = makeDeferred()
    const createGate = makeDeferred()
    const agents = h.ctx.agents!
    const baseCreate = agents.create!
    agents.create = async (payload) => {
      createEntered.resolve()
      await createGate.promise
      return baseCreate(payload)
    }

    await h.send({ text: 'active', sessionId: 'a', tabId: 'tab-a', modelId: 'm1' })
    const queuedB = await h.send({ text: 'queued-b', sessionId: 'b', tabId: 'tab-b', modelId: 'm1' })
    expect(queuedB).toMatchObject({ waiting: true, started: false })

    idleA.resolve()
    await createEntered.promise
    // B 已出队并持有根写者,但还没有 followup。
    expect(h.followupsBySession.get('b') ?? []).toEqual([])
    expect(h.scheduler.activeTurnCount()).toBe(1)

    expect(sessionCancel(h.ctx, h.routeCtx, { sessionId: 'b', queueItemId: queuedB.queueItemId })).toEqual({
      accepted: true,
    })
    createGate.resolve()

    await vi.waitFor(() =>
      expect(h.queueEvents()).toContainEqual({
        event: 'session/queue-fail',
        sessionId: 'b',
        tabId: 'tab-b',
        queueItemId: queuedB.queueItemId,
        reason: '已取消',
      }),
    )
    expect(h.followupsBySession.get('b') ?? []).toEqual([])
    expect(h.queueEvents().some(
      (event) => event.event === 'session/queue-start' && 'sessionId' in event && event.sessionId === 'b',
    )).toBe(false)
    await vi.waitFor(() => expect(h.scheduler.activeTurnCount()).toBe(0))
    expect(h.releaseCalls).toContain('b')
  })

  // R-4:删除会话同样要拦住在途启动——resume 挂闸时删除 B,放闸后不得 followup。
  test('session.remove during the dequeue→followup window stops a persisted session’s text', async () => {
    const root = freshTmp()
    const h = await makeHarness(root, { max: 1 })
    const projectA = makeProject(root, 'project-a')
    const projectB = makeProject(root, 'project-b')
    bindProjects(root, [
      { projectId: 'pa', projectRoot: projectA, sessionId: 'a' },
      { projectId: 'pb', projectRoot: projectB, sessionId: 'b' },
    ])
    // b 有持久化日志:ensureChannelAgent 走 resume,在该 await 上挂闸。
    writePersistedSession(h.routeCtx.dshHome, 'b', projectB)
    const idleA = makeDeferred()
    h.addAgent('a', () => idleA.promise)
    const resumeEntered = makeDeferred()
    const resumeGate = makeDeferred()
    const agents = h.ctx.agents!
    const baseResume = agents.resume!
    agents.resume = async (payload) => {
      resumeEntered.resolve()
      await resumeGate.promise
      return baseResume(payload)
    }

    await h.send({ text: 'active', sessionId: 'a', tabId: 'tab-a', modelId: 'm1' })
    await h.send({ text: 'queued-b', sessionId: 'b', tabId: 'tab-b', modelId: 'm1' })

    idleA.resolve()
    await resumeEntered.promise
    expect(h.followupsBySession.get('b') ?? []).toEqual([])
    await expect(sessionRemove(h.ctx, h.routeCtx, { sessionId: 'b' })).resolves.toEqual({ removed: true })
    resumeGate.resolve()

    await vi.waitFor(() =>
      expect(h.queueEvents()).toContainEqual({
        event: 'session/queue-fail',
        sessionId: 'b',
        tabId: 'tab-b',
        queueItemId: expect.any(String),
        reason: '已取消',
      }),
    )
    expect(h.followupsBySession.get('b') ?? []).toEqual([])
    expect(h.queueEvents().some(
      (event) => event.event === 'session/queue-start' && 'sessionId' in event && event.sessionId === 'b',
    )).toBe(false)
    await vi.waitFor(() => expect(h.scheduler.activeTurnCount()).toBe(0))
  })

  // R-4 尾项:取消落在 @ 激活发布之后。queue-fail 不得提前释放根写者,名额归
  // 子代理 idle 清理,否则会与仍在写根的子代理重叠(R-1 的单写者窗口)。
  test('a queued @ turn cancelled after activation keeps the root writer until the subagent cleanup', async () => {
    const root = freshTmp()
    const h = await makeHarness(root, { max: 1 })
    const projectA = makeProject(root, 'project-a')
    const projectB = makeProject(root, 'project-b')
    bindProjects(root, [
      { projectId: 'pa', projectRoot: projectA, sessionId: 'a' },
      { projectId: 'pb', projectRoot: projectB, sessionId: 'b' },
    ])
    const idleA = makeDeferred()
    h.addAgent('a', () => idleA.promise)
    const emptyDirectory = {
      list: () => ({ items: [] }),
      refresh: async () => ({ items: [] }),
      get: async () => undefined,
      setEnabled: () => undefined,
      addEndpoint: () => ({ ok: false as const, fieldErrors: [] }),
      removeEndpoint: () => undefined,
      snapshotForRuntime: () => ({ items: [] }),
    }
    setAgentsDirectory({
      ...emptyDirectory,
      list: () => ({
        items: [
          {
            name: 'legacy-assistant',
            source: 'catalog',
            kind: 'agent',
            description: '旧目录智能体',
            version: '1.0.0',
            permissions: [],
            enabled: true,
          },
        ],
      }),
      get: async () => ({ persona: '你是旧目录助手' }),
    } as never)
    h.ctx.huaanworkSubagentRuns = createSubagentRunRegistry({ activityFlushMs: 0, emit: () => undefined })
    let settleActivation!: (value: { stopReason: string }) => void
    const activationResult = new Promise<{ stopReason: string }>((resolve) => {
      settleActivation = resolve
    })
    let queuedB: Record<string, unknown> = {}
    h.ctx.subagents = {
      // 取消发生在 activation 发布之后:同一启动的取消标记置真,
      // sendToAgent 在 followup 前读到并声明释放延后。
      startActivation: async () => {
        h.scheduler.cancelQueuedItem(queuedB.queueItemId as string)
        return {
          childId: 'legacy-child',
          result: activationResult,
          dispose: async () => undefined,
        }
      },
    } as never

    try {
      await h.send({ text: 'active', sessionId: 'a', tabId: 'tab-a', modelId: 'm1' })
      queuedB = await h.send({
        text: '整理本周进展',
        sessionId: 'b',
        tabId: 'tab-b',
        modelId: 'm1',
        at: { name: 'legacy-assistant' },
      })
      expect(queuedB).toMatchObject({ waiting: true, started: false })

      idleA.resolve()
      await vi.waitFor(() =>
        expect(h.queueEvents()).toContainEqual({
          event: 'session/queue-fail',
          sessionId: 'b',
          tabId: 'tab-b',
          queueItemId: queuedB.queueItemId,
          reason: '已取消',
        }),
      )
      expect(h.followupsBySession.get('b') ?? []).toEqual([])
      expect(h.queueEvents().some(
        (event) => event.event === 'session/queue-start' && 'sessionId' in event && event.sessionId === 'b',
      )).toBe(false)
      // 子代理激活已发布、清理未完成:名额必须仍由 B 持有。
      expect(h.scheduler.activeTurnCount()).toBe(1)
      expect(h.releaseCalls).not.toContain('b')

      // 激活结算、父会话 idle 之后,清理负责唯一一次释放。
      settleActivation({ stopReason: 'completed' })
      await vi.waitFor(() => expect(h.scheduler.activeTurnCount()).toBe(0))
      expect(h.releaseCalls).toContain('b')
    } finally {
      setAgentsDirectory(emptyDirectory as never)
    }
  })

  test('a queued @ turn whose followup throws keeps the root writer until the subagent cleanup', async () => {
    const root = freshTmp()
    const h = await makeHarness(root, { max: 1 })
    const projectA = makeProject(root, 'project-a')
    const projectB = makeProject(root, 'project-b')
    bindProjects(root, [
      { projectId: 'pa', projectRoot: projectA, sessionId: 'a' },
      { projectId: 'pb', projectRoot: projectB, sessionId: 'b' },
    ])
    const idleA = makeDeferred()
    h.addAgent('a', () => idleA.promise)
    h.addAgent('b')
    // followup 在 activation 发布之后抛错:与取消返回同一出口,名额仍归 idle 清理。
    h.ctx.agents!.get!('b')!.followup = () => {
      throw new Error('父会话已结束')
    }
    const emptyDirectory = {
      list: () => ({ items: [] }),
      refresh: async () => ({ items: [] }),
      get: async () => undefined,
      setEnabled: () => undefined,
      addEndpoint: () => ({ ok: false as const, fieldErrors: [] }),
      removeEndpoint: () => undefined,
      snapshotForRuntime: () => ({ items: [] }),
    }
    setAgentsDirectory({
      ...emptyDirectory,
      list: () => ({
        items: [
          {
            name: 'legacy-assistant',
            source: 'catalog',
            kind: 'agent',
            description: '旧目录智能体',
            version: '1.0.0',
            permissions: [],
            enabled: true,
          },
        ],
      }),
      get: async () => ({ persona: '你是旧目录助手' }),
    } as never)
    h.ctx.huaanworkSubagentRuns = createSubagentRunRegistry({ activityFlushMs: 0, emit: () => undefined })
    let settleActivation!: (value: { stopReason: string }) => void
    const activationResult = new Promise<{ stopReason: string }>((resolve) => {
      settleActivation = resolve
    })
    h.ctx.subagents = {
      startActivation: async () => ({
        childId: 'legacy-child',
        result: activationResult,
        dispose: async () => undefined,
      }),
    } as never

    try {
      await h.send({ text: 'active', sessionId: 'a', tabId: 'tab-a', modelId: 'm1' })
      const queuedB = await h.send({
        text: '整理本周进展',
        sessionId: 'b',
        tabId: 'tab-b',
        modelId: 'm1',
        at: { name: 'legacy-assistant' },
      })
      expect(queuedB).toMatchObject({ waiting: true, started: false })

      idleA.resolve()
      await vi.waitFor(() =>
        expect(h.queueEvents()).toContainEqual({
          event: 'session/queue-fail',
          sessionId: 'b',
          tabId: 'tab-b',
          queueItemId: queuedB.queueItemId,
          reason: '父会话已结束',
        }),
      )
      expect(h.followupsBySession.get('b') ?? []).toEqual([])
      // 异常出口同样不能提前释放:激活已发布、清理未完成,名额必须仍由 B 持有。
      expect(h.scheduler.activeTurnCount()).toBe(1)
      expect(h.releaseCalls).not.toContain('b')

      settleActivation({ stopReason: 'completed' })
      await vi.waitFor(() => expect(h.scheduler.activeTurnCount()).toBe(0))
      expect(h.releaseCalls).toContain('b')
    } finally {
      setAgentsDirectory(emptyDirectory as never)
    }
  })

  test('a throwing queue-start emit keeps the root writer until the queued turn is idle', async () => {
    const root = freshTmp()
    const h = await makeHarness(root, { max: 1 })
    const projectA = makeProject(root, 'project-a')
    const projectB = makeProject(root, 'project-b')
    bindProjects(root, [
      { projectId: 'pa', projectRoot: projectA, sessionId: 'a' },
      { projectId: 'pb', projectRoot: projectB, sessionId: 'b' },
    ])
    const idleA = makeDeferred()
    const idleB = makeDeferred()
    h.addAgent('a', () => idleA.promise)
    h.addAgent('b', () => idleB.promise)
    const record = h.routeCtx.emit
    // followup 已受理,queue-start 的 emit 才抛错:回合已经交给模型,不能回退成失败项。
    h.routeCtx.emit = (event) => {
      if (event.event === 'session/queue-start') throw new Error('emit failed')
      record(event)
    }

    await h.send({ text: 'active', sessionId: 'a', tabId: 'tab-a', modelId: 'm1' })
    const queuedB = await h.send({
      text: '整理本周进展',
      sessionId: 'b',
      tabId: 'tab-b',
      modelId: 'm1',
    })
    expect(queuedB).toMatchObject({ waiting: true, started: false })

    idleA.resolve()
    await vi.waitFor(() => expect(h.followupsBySession.get('b') ?? []).toEqual(['整理本周进展']))
    // emit 抛错与其后的 catch 在同一条微任务链内:多走一轮宏任务再断言。
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(h.queueEvents().some(
      (event) => event.event === 'session/queue-fail' && 'sessionId' in event && event.sessionId === 'b',
    )).toBe(false)
    // 回合已在跑:名额仍由 B 持有,不得提前释放给下一个同根等待项。
    expect(h.scheduler.activeTurnCount()).toBe(1)
    expect(h.releaseCalls).not.toContain('b')

    idleB.resolve()
    await vi.waitFor(() => expect(h.scheduler.activeTurnCount()).toBe(0))
    expect(h.releaseCalls).toContain('b')
  })

  // —— 准入绑定时点(Important-1)与取消复查(Minor-2) ——

  test('an @ turn exposes the admitted model and root while it dispatches', async () => {
    const root = freshTmp()
    const h = await makeHarness(root)
    const project = makeProject(root, 'project-a')
    bindProjects(root, [{ projectId: 'pa', projectRoot: project, sessionId: 's1' }])
    h.addAgent('s1')
    const { restore } = legacyCatalogDirectory()
    let modelAtActivation: string | undefined
    let rootAtActivation: string | undefined
    h.ctx.huaanworkSubagentRuns = createSubagentRunRegistry({ activityFlushMs: 0, emit: () => undefined })
    h.ctx.subagents = {
      startActivation: async () => {
        modelAtActivation = h.models.get('s1')
        rootAtActivation = h.roots.get('s1')
        return { childId: 'legacy-child', result: Promise.resolve({ ok: true }), dispose: async () => undefined }
      },
    } as never
    try {
      const sent = await h.send({
        text: '@legacy-assistant 整理本周进展',
        sessionId: 's1',
        tabId: 'tab-a',
        modelId: 'm2',
      })
      expect(sent).toMatchObject({ started: true })
      // 包运行时与子代理在 dispatchAt 内读这两张表:准入值必须已经可见。
      expect(modelAtActivation).toBe('m2')
      expect(rootAtActivation).toBe(resolve(project))
    } finally {
      restore()
    }
  })

  test('a model switch on an @ turn reaches the subagent activation', async () => {
    const root = freshTmp()
    const h = await makeHarness(root)
    const project = makeProject(root, 'project-a')
    bindProjects(root, [{ projectId: 'pa', projectRoot: project, sessionId: 's1' }])
    h.addAgent('s1')
    // 上一轮绑定 m1:本轮改选 m2 时,子代理不得再复制到旧模型。
    h.models.set('s1', 'm1')
    h.roots.set('s1', resolve(project))
    const { restore } = legacyCatalogDirectory()
    let modelAtActivation: string | undefined
    h.ctx.huaanworkSubagentRuns = createSubagentRunRegistry({ activityFlushMs: 0, emit: () => undefined })
    h.ctx.subagents = {
      startActivation: async () => {
        modelAtActivation = h.models.get('s1')
        return { childId: 'legacy-child', result: Promise.resolve({ ok: true }), dispose: async () => undefined }
      },
    } as never
    try {
      await h.send({
        text: '@legacy-assistant 整理本周进展',
        sessionId: 's1',
        tabId: 'tab-a',
        modelId: 'm2',
      })
      expect(modelAtActivation).toBe('m2')
    } finally {
      restore()
    }
  })

  test('a send whose followup throws restores the previous model and keeps the registered root', async () => {
    const root = freshTmp()
    const h = await makeHarness(root)
    const project = makeProject(root, 'project-a')
    bindProjects(root, [{ projectId: 'pa', projectRoot: project, sessionId: 's1' }])
    h.addAgent('s1')
    h.models.set('s1', 'm1')
    h.roots.set('s1', resolve(project))
    h.ctx.agents!.get!('s1')!.followup = () => {
      throw new Error('父会话已结束')
    }
    await expect(h.send({ text: 'work', sessionId: 's1', tabId: 'tab-a', modelId: 'm2' }))
      .rejects.toThrow('父会话已结束')
    expect(h.models.get('s1')).toBe('m1')
    expect(h.roots.get('s1')).toBe(resolve(project))
  })

  test('a send whose followup throws removes the provisional entries when no live agent is bound', async () => {
    const root = freshTmp()
    const h = await makeHarness(root)
    const channelId = sessionIdFor(h.routeCtx.workspaceRoot.current)
    // 默认频道会话:resolvable 的 agent 不是以该 sessionId 登记的,findAgentBySession 看不到它。
    h.addAgent('huaanwork')
    h.ctx.agents!.get!('huaanwork')!.followup = () => {
      throw new Error('父会话已结束')
    }
    const releases = idempotentRelease()
    await expect(
      sendToAgent(h.ctx, h.routeCtx, { text: 'work' }, {
        root: resolve(neutralWorkspaceRoot(root)),
        modelId: 'm2',
        release: releases.release,
      }),
    ).rejects.toThrow('父会话已结束')
    expect(h.models.has(channelId)).toBe(false)
    expect(h.roots.has(channelId)).toBe(false)
    expect(releases.calls).toEqual(['release'])
  })

  test('a followup that removes or replaces the bindings is not undone by the restore path', async () => {
    const root = freshTmp()
    const h = await makeHarness(root)
    const channelId = sessionIdFor(h.routeCtx.workspaceRoot.current)
    // 默认频道会话:resolvable 的 agent 不是以该 sessionId 登记的,findAgentBySession 看不到它,
    // 根分支的 live-agent 守卫放行,只有所有权守卫能挡住删除。
    h.addAgent('huaanwork')
    h.models.set(channelId, 'm1')
    // 模拟 `session.remove` 落在临时写入之后、followup 抛错之前:同一个 stub 同时清掉模型
    // 并把根换成别人的值。还原只允许撤回本回合自己写下的绑定。
    h.ctx.agents!.get!('huaanwork')!.followup = () => {
      h.models.delete(channelId)
      h.roots.set(channelId, '/replaced-by-another-writer')
      throw new Error('父会话已结束')
    }
    const releases = idempotentRelease()
    await expect(
      sendToAgent(h.ctx, h.routeCtx, { text: 'work' }, {
        root: resolve(neutralWorkspaceRoot(root)),
        modelId: 'm2',
        release: releases.release,
      }),
    ).rejects.toThrow('父会话已结束')
    // 旧实现会把发送前的 m1 写回去(复活已删除会话的模型),并删掉别人的根。
    expect(h.models.has(channelId)).toBe(false)
    expect(h.roots.get(channelId)).toBe('/replaced-by-another-writer')
    expect(releases.calls).toEqual(['release'])
  })

  test('an @ dispatch whose activation start throws removes the provisional entries', async () => {
    const root = freshTmp()
    const h = await makeHarness(root)
    const channelId = sessionIdFor(h.routeCtx.workspaceRoot.current)
    h.addAgent('huaanwork')
    const { restore } = legacyCatalogDirectory()
    h.ctx.huaanworkSubagentRuns = createSubagentRunRegistry({ activityFlushMs: 0, emit: () => undefined })
    h.ctx.subagents = {
      startActivation: async () => {
        throw new Error('子代理启动失败')
      },
    } as never
    const releases = idempotentRelease()
    try {
      await expect(
        sendToAgent(h.ctx, h.routeCtx, { text: '@legacy-assistant 整理本周进展' }, {
          root: resolve(neutralWorkspaceRoot(root)),
          modelId: 'm2',
          release: releases.release,
        }),
      ).rejects.toThrow('子代理启动失败')
      // 没有 followup、也没有要等的 afterIdle:临时写入的两张表都撤回。
      expect(h.models.has(channelId)).toBe(false)
      expect(h.roots.has(channelId)).toBe(false)
      expect(releases.calls).toEqual(['release'])
    } finally {
      restore()
    }
  })

  test('a live session rejects an admission root that differs from its registered root', async () => {
    const root = freshTmp()
    const routeCtx = makeRouteCtx(root)
    const projectA = makeProject(root, 'project-a')
    const projectB = makeProject(root, 'project-b')
    const sessionId = freshSessionIdFor(projectA)
    const live = legacyLiveAgent(sessionId)
    const followups: unknown[] = []
    live.followup = (message) => followups.push(message)
    const ctx = legacyRunContext({
      sessionId,
      live,
      registry: newRegistry(),
      startActivation: async () => {
        throw new Error('不应启动 activation')
      },
    })
    ctx.huaanworkSessionRoots!.set(sessionId, resolve(projectA))
    const releases = idempotentRelease()
    await expect(
      sendToAgent(ctx, routeCtx, { text: '继续', sessionId }, {
        root: resolve(projectB),
        modelId: 'm1',
        release: releases.release,
      }),
    ).rejects.toThrow(/其他工作区/)
    expect(followups).toEqual([])
    expect(ctx.huaanworkSessionRoots!.get(sessionId)).toBe(resolve(projectA))
    expect(releases.calls).toEqual(['release'])
  })

  test('session.send keeps the registered root when the task binding moved to another project', async () => {
    const root = freshTmp()
    const h = await makeHarness(root, { max: 1 })
    const projectA = makeProject(root, 'project-a')
    const projectC = makeProject(root, 'project-c')
    // 任务此刻已改绑到 projectC,但会话日志的 cwd 与已登记根都还在 projectA。
    bindProjects(root, [
      { projectId: 'pa', projectRoot: projectA, sessionId: 'a' },
      { projectId: 'pc', projectRoot: projectC, sessionId: 's1' },
    ])
    writePersistedSession(h.routeCtx.dshHome, 's1', projectA)
    h.roots.set('s1', resolve(projectA))
    const idleA = makeDeferred()
    h.addAgent('a', () => idleA.promise)

    await h.send({ text: 'active', sessionId: 'a', tabId: 'tab-a', modelId: 'm1' })
    const queued = await h.send({ text: 'queued', sessionId: 's1', tabId: 'tab-s1', modelId: 'm1' })
    expect(queued).toMatchObject({ waiting: true, started: false })

    idleA.resolve()
    await vi.waitFor(() => expect(h.followupsBySession.get('s1')).toEqual(['queued']))
    // 出队仍用登记根 resume:重新推导会得到 projectC,与持久化 cwd 冲突而被拒绝。
    const resumed = h.createCalls.find((call) => call.sessionId === 's1')
    expect(resumed?.rootAtCreate).toBe(resolve(projectA))
    expect(h.roots.get('s1')).toBe(resolve(projectA))
    expect(h.queueEvents()).toContainEqual({
      event: 'session/queue-start',
      sessionId: 's1',
      tabId: 'tab-s1',
      queueItemId: expect.any(String),
    })
  })

  test('a queued cancellation during the header read stops before resume and restores the bindings', async () => {
    const root = freshTmp()
    const routeCtx = makeRouteCtx(root)
    const project = makeProject(root, 'project-a')
    writePersistedSession(routeCtx.dshHome, 's1', project)
    const { ctx, calls } = fakeAgentsRegistry()
    // 第一次是 sendToAgent 入口检查;header 读取之后的新检查才看到取消。
    const cancelled = vi.fn().mockReturnValueOnce(false).mockReturnValue(true)
    // 释放回调里同步快照两张表:还原必须已经发生,不能等到名额让出之后。
    const releases = idempotentRelease(() => [
      ctx.huaanworkSessionModels!.get('s1'),
      ctx.huaanworkSessionRoots!.get('s1'),
    ])
    await expect(
      sendToAgent(ctx, routeCtx, { text: '继续', sessionId: 's1' }, {
        root: resolve(project),
        modelId: 'm1',
        release: releases.release,
        cancelled,
      }),
    ).rejects.toThrow(/已取消/)
    expect(calls).toEqual([])
    expect(ctx.huaanworkSessionModels!.has('s1')).toBe(false)
    expect(ctx.huaanworkSessionRoots!.has('s1')).toBe(false)
    expect(releases.calls).toEqual(['release'])
    expect(releases.snapshots).toEqual([[undefined, undefined]])
  })

  test('a cancelled first send keeps the provisional root once resume produced a live agent', async () => {
    const root = freshTmp()
    const routeCtx = makeRouteCtx(root)
    const project = makeProject(root, 'project-a')
    writePersistedSession(routeCtx.dshHome, 's1', project)
    const { ctx, agents, calls } = fakeAgentsRegistry()
    // 入口、header 之后、写根之前的检查都放行;取消落在 resume 已经建出 live agent
    // 之后的检查上。根是本次准入临时写下的(没有预置条目),但 create/resume 已用它
    // 建出 agent,所以不得撤回(设计 §5.1.1)——这条与「预置根保持有效」是两个分支。
    const cancelled = vi.fn()
      .mockReturnValueOnce(false)
      .mockReturnValueOnce(false)
      .mockReturnValueOnce(false)
      .mockReturnValue(true)
    const releases = idempotentRelease()
    await expect(
      sendToAgent(ctx, routeCtx, { text: '继续', sessionId: 's1' }, {
        root: resolve(project),
        modelId: 'm1',
        release: releases.release,
        cancelled,
      }),
    ).rejects.toThrow(/已取消/)
    expect(cancelled).toHaveBeenCalledTimes(4)
    expect(calls.map((call) => call.method)).toEqual(['resume'])
    expect(agents.has('s1')).toBe(true)
    expect(ctx.huaanworkSessionRoots!.get('s1')).toBe(resolve(project))
    // 模型没有 live agent 这一层保护:临时写入的本次模型仍然撤回。
    expect(ctx.huaanworkSessionModels!.has('s1')).toBe(false)
    expect(releases.calls).toEqual(['release'])
  })

  test('an @ HTTP tool that fails before creating a live agent restores the provisional bindings and detaches before release', async () => {
    const root = freshTmp()
    const routeCtx = makeRouteCtx(root)
    const projectA = makeProject(root, 'project-a')
    const projectB = makeProject(root, 'project-b')
    // 持久化 cwd 在 projectB,与本次准入根 projectA 不一致:ensureChannelAgent 在 resume 前拒绝,没有建出 live agent。
    writePersistedSession(routeCtx.dshHome, 's1', projectB)
    const { ctx, calls } = fakeAgentsRegistry()
    const maps = emptyAttachments()
    ctx.huaanworkAttachments = maps
    const emptyDirectory = {
      list: () => ({ items: [] }),
      refresh: async () => ({ items: [] }),
      get: async () => undefined,
      setEnabled: () => undefined,
      addEndpoint: () => ({ ok: false as const, fieldErrors: [] }),
      removeEndpoint: () => undefined,
      snapshotForRuntime: () => ({ items: [] }),
    }
    setAgentsDirectory({
      ...emptyDirectory,
      list: () => ({
        items: [
          {
            name: 'tool',
            source: 'local',
            kind: 'tool',
            entrypointKind: 'http',
            description: '查询',
            version: '1',
            permissions: [],
            enabled: true,
          },
        ],
      }),
    })
    let deferred = false
    const releases = idempotentRelease(() => ({
      model: ctx.huaanworkSessionModels!.get('s1'),
      root: ctx.huaanworkSessionRoots!.get('s1'),
      toolAttached: maps.sessionHostTools.get('s1')?.has('tool') === true,
    }))
    try {
      await expect(
        sendToAgent(ctx, routeCtx, { text: '@tool 查询', sessionId: 's1' }, {
          root: resolve(projectA),
          modelId: 'm2',
          release: releases.release,
          deferRelease: () => {
            deferred = true
          },
        }),
      ).rejects.toThrow(/其他工作区/)
      expect(calls).toEqual([])
      expect(deferred).toBe(true)
      // 没有建出 live agent:sendToAgent 退出时两张表已撤回本次临时写入。
      expect(ctx.huaanworkSessionModels!.has('s1')).toBe(false)
      expect(ctx.huaanworkSessionRoots!.has('s1')).toBe(false)
      await vi.waitFor(() => expect(releases.calls).toEqual(['release']))
      // 释放名额前 afterIdle 已卸载工具,且两张表都没有残留本次临时写入。
      expect(releases.snapshots).toEqual([
        { model: undefined, root: undefined, toolAttached: false },
      ])
    } finally {
      setAgentsDirectory(emptyDirectory as never)
    }
  })

  test('a session without a live agent rejects an admission root that differs from its registered root without overwriting it', async () => {
    const root = freshTmp()
    const routeCtx = makeRouteCtx(root)
    const projectA = makeProject(root, 'project-a')
    const projectB = makeProject(root, 'project-b')
    const { ctx, agents, calls } = fakeAgentsRegistry()
    ctx.huaanworkSessionRoots!.set('s1', resolve(projectA))
    const releases = idempotentRelease()
    await expect(
      sendToAgent(ctx, routeCtx, { text: '继续', sessionId: 's1' }, {
        root: resolve(projectB),
        modelId: 'm1',
        release: releases.release,
      }),
    ).rejects.toThrow(/其他工作区/)
    expect(calls).toEqual([])
    expect(agents.has('s1')).toBe(false)
    expect(ctx.huaanworkSessionRoots!.get('s1')).toBe(resolve(projectA))
    expect(ctx.huaanworkSessionModels!.has('s1')).toBe(false)
    expect(releases.calls).toEqual(['release'])
  })

  test('an immediate session.send whose session is removed during the header read stops before resume and releases the slot', async () => {
    const root = freshTmp()
    const h = await makeHarness(root)
    const project = makeProject(root, 'project-a')
    bindProjects(root, [{ projectId: 'pa', projectRoot: project, sessionId: 's1' }])
    writePersistedSession(h.routeCtx.dshHome, 's1', project)
    // 准入返回 kind: 'start' 后 sendToAgent 同步登记临时绑定并进入 ensureChannelAgent 的
    // findSessionHeader(磁盘 I/O 挂起);此时触发 releaseSessionRuntime 模拟并发删除。
    const baseAdmit = h.scheduler.admitUserTurn.bind(h.scheduler)
    h.scheduler.admitUserTurn = (input) => {
      const admitted = baseAdmit(input)
      queueMicrotask(() => {
        releaseSessionRuntime(h.ctx, 's1')
      })
      return admitted
    }

    await expect(
      h.send({ text: '继续', sessionId: 's1', tabId: 'tab-s1', modelId: 'm1' }),
    ).rejects.toThrow(/已取消/)
    expect(h.createCalls).toEqual([])
    expect(h.followupsBySession.get('s1') ?? []).toEqual([])
    expect(h.roots.has('s1')).toBe(false)
    expect(h.models.has('s1')).toBe(false)
    expect(h.scheduler.activeTurnCount()).toBe(0)
    expect(h.releaseCalls).toEqual(['s1'])
  })

  test('task.remove and project.remove discard both creation drafts without touching unrelated sessions', async () => {
    const root = freshTmp()
    const routeCtx = makeRouteCtx(root)
    const taskSession = 'huaanwork-task-draft-del'
    const projectSession = 'huaanwork-project-draft-del'
    const keepSession = 'huaanwork-keep-draft'
    for (const sessionId of [taskSession, projectSession]) {
      writePersistedSession(routeCtx.dshHome, sessionId, routeCtx.workspaceRoot.current)
    }
    writeFileSync(join(root, 'tasks.json'), JSON.stringify({
      tasks: [
        { id: 't1', projectId: 'p1', name: 'T1', createdAt: 1, sessionId: taskSession },
        { id: 't2', projectId: 'p2', name: 'T2', createdAt: 2, sessionId: projectSession },
      ],
    }))
    writeFileSync(join(root, 'projects.json'), JSON.stringify({
      projects: [{ id: 'p2', name: 'P2', root: join(root, 'p2'), createdAt: 1 }],
    }))
    mkdirSync(join(root, 'skill-creation-drafts'), { recursive: true })
    mkdirSync(join(root, 'agents', '.drafts'), { recursive: true })
    const skillDraftFile = (sessionId: string) => join(root, 'skill-creation-drafts', `${sessionId}.json`)
    const agentDraftFile = (sessionId: string) => join(root, 'agents', '.drafts', `${sessionId}.json`)
    for (const sessionId of [taskSession, projectSession, keepSession]) {
      writeFileSync(skillDraftFile(sessionId), '{}', 'utf8')
      writeFileSync(agentDraftFile(sessionId), '{}', 'utf8')
    }

    const invoke = async (method: string, body: unknown) => {
      const route = ROUTE_TABLE.find((entry) => entry.method === method)
      if (!route) throw new Error(`missing route ${method}`)
      return route.handler({ params: {}, body, query: new URLSearchParams() }, routeCtx)
    }

    await invoke('task.remove', { id: 't1' })
    expect(existsSync(skillDraftFile(taskSession))).toBe(false)
    expect(existsSync(agentDraftFile(taskSession))).toBe(false)
    expect(existsSync(skillDraftFile(keepSession))).toBe(true)
    expect(existsSync(agentDraftFile(keepSession))).toBe(true)

    await invoke('project.remove', { projectId: 'p2' })
    expect(existsSync(skillDraftFile(projectSession))).toBe(false)
    expect(existsSync(agentDraftFile(projectSession))).toBe(false)
    expect(existsSync(skillDraftFile(keepSession))).toBe(true)
    expect(existsSync(agentDraftFile(keepSession))).toBe(true)
  })
})

/**
 * Task 2(系统技能回合租约):显式 `/explore`、`/test-fix` 必须在 agent.followup
 * 之前挂好 `subagent` 附件与租约(上游 systemPrompt.assemble() 在 pre-step 建锚点前
 * 就采集工具列表);受管儿童拒发;followup 抛错精确回滚且不清既有 active goal 标记。
 */
describe('系统技能回合租约(显式 /explore、/test-fix)', () => {
  type SkillLeaseCtx = SessionRuntimeContext & {
    huaanworkSystemSkillLeases: SystemSkillLeaseStore
    huaanworkAttachments: ReturnType<typeof emptyAttachments>
    huaanworkTurnAnchors: ReturnType<typeof createTurnAnchorStore>
    huaanworkPackageChildAllow: Map<string, readonly string[]>
    tools: { presentAs: () => () => void; schemas: () => readonly { name?: string }[] }
  }

  function makeSkillLeaseCtx(sessionId: string, options?: { throwOnFollowup?: boolean }) {
    const attachments = emptyAttachments()
    const anchors = createTurnAnchorStore()
    const observed: { kind?: string | undefined; attached?: boolean } = {}
    const agent: ListedAgent & { followup: (message: unknown) => void } = {
      id: 'huaanwork',
      session: { id: sessionId },
      followup: () => {
        // 在 followup 调用当下读:证明租约/附件先于模型回合可见。
        observed.kind = systemSkillLeaseKindOf(ctx as never, sessionId)
        observed.attached = attachments.sessionAgentTools.get(sessionId)?.has('subagent') === true
        if (options?.throwOnFollowup === true) throw new Error('followup boom')
      },
      whenIdle: async () => undefined,
    }
    const ctx = {
      huaanworkAttachments: attachments,
      huaanworkUnattended: new Map(),
      huaanworkPackageChildAllow: new Map<string, readonly string[]>(),
      huaanworkTurnAnchors: anchors,
      agents: {
        get: (id: string) => (id === sessionId ? agent : undefined),
        list: () => [agent],
      },
      tools: { presentAs: () => () => undefined, schemas: () => [] },
      on() {},
    } as unknown as SkillLeaseCtx
    applyPresentAs(ctx as never)
    ctx.huaanworkSystemSkillLeases = createSystemSkillLeaseStore(ctx as never)
    return { ctx, attachments, anchors, observed, agent }
  }

  test('explicit /explore attaches subagent and the lease before followup', async () => {
    const routeCtx = makeRouteCtx(freshTmp())
    const sessionId = 'explore-session'
    const { ctx, observed } = makeSkillLeaseCtx(sessionId)
    await sendToAgent(ctx, routeCtx, { text: '看看', skill: 'explore', sessionId })
    expect(observed).toEqual({ kind: 'explore', attached: true })
    expect(ctx.huaanworkSystemSkillLeases.kindOf(sessionId)).toBe('explore')
  })

  test('explicit /test-fix attaches subagent and the lease before followup', async () => {
    const routeCtx = makeRouteCtx(freshTmp())
    const sessionId = 'test-fix-session'
    const { ctx, observed } = makeSkillLeaseCtx(sessionId)
    await sendToAgent(ctx, routeCtx, { text: '修一下', skill: 'test-fix', sessionId })
    expect(observed).toEqual({ kind: 'test-fix', attached: true })
    expect(ctx.huaanworkSystemSkillLeases.kindOf(sessionId)).toBe('test-fix')
  })

  test('a followup failure rolls the lease back but keeps an existing active goal marker', async () => {
    const routeCtx = makeRouteCtx(freshTmp())
    const sessionId = 'rollback-session'
    const { ctx, attachments } = makeSkillLeaseCtx(sessionId, { throwOnFollowup: true })
    // 先有 active goal,再显式 /explore:followup 抛错不得清掉 activeGoalSessions。
    ctx.huaanworkSystemSkillLeases.noteGoalPhase(sessionId, 'active')

    await expect(
      sendToAgent(ctx, routeCtx, { text: '看看', skill: 'explore', sessionId }),
    ).rejects.toThrow('followup boom')
    expect(ctx.huaanworkSystemSkillLeases.kindOf(sessionId)).toBeUndefined()
    expect(attachments.sessionAgentTools.has(sessionId)).toBe(false)

    // 标记仍在:重挂租约后的正常轮间 idle 不得提前解挂。
    expect(ctx.huaanworkSystemSkillLeases.acquireExplicit(sessionId, 'explore')).toBe(true)
    ctx.huaanworkSystemSkillLeases.releaseOnIdle(sessionId)
    expect(ctx.huaanworkSystemSkillLeases.kindOf(sessionId)).toBe('explore')
    expect(attachments.sessionAgentTools.get(sessionId)?.has('subagent')).toBe(true)
    ctx.huaanworkSystemSkillLeases.noteGoalPhase(sessionId, 'complete')
  })

  test('an ordinary sendToAgent releases a retained active-goal system skill lease before followup', async () => {
    const routeCtx = makeRouteCtx(freshTmp())
    const sessionId = 'ordinary-after-goal-session'
    const { ctx, attachments, observed } = makeSkillLeaseCtx(sessionId)
    const invalidated: string[] = []
    ctx.huaanworkSystemSkillLeases.onInvalidate((id) => invalidated.push(id))

    // 上一回合处于 active goal + 显式 /explore,轮间 idle 按契约保留租约与 subagent 附件。
    ctx.huaanworkSystemSkillLeases.noteGoalPhase(sessionId, 'active')
    await sendToAgent(ctx, routeCtx, { text: '先探索', skill: 'explore', sessionId })
    ctx.huaanworkSystemSkillLeases.releaseOnIdle(sessionId)
    expect(ctx.huaanworkSystemSkillLeases.kindOf(sessionId)).toBe('explore')
    expect(attachments.sessionAgentTools.get(sessionId)?.has('subagent')).toBe(true)
    invalidated.length = 0

    // 用户新发普通回合(无 systemSkillKind):必须在 followup 前释放旧租约、摘掉 subagent 并失效缓存。
    await sendToAgent(ctx, routeCtx, { text: '直接回答就好', sessionId })
    expect(observed).toEqual({ kind: undefined, attached: false })
    expect(ctx.huaanworkSystemSkillLeases.kindOf(sessionId)).toBeUndefined()
    expect(attachments.sessionAgentTools.has(sessionId)).toBe(false)
    expect(invalidated).toEqual([sessionId])

    // activeGoalSessions 本身未被误清:若后续合法重取系统技能,轮间 idle 仍保持租约。
    expect(ctx.huaanworkSystemSkillLeases.acquireExplicit(sessionId, 'explore')).toBe(true)
    ctx.huaanworkSystemSkillLeases.releaseOnIdle(sessionId)
    expect(ctx.huaanworkSystemSkillLeases.kindOf(sessionId)).toBe('explore')
    ctx.huaanworkSystemSkillLeases.noteGoalPhase(sessionId, 'complete')
  })

  test('a failing ordinary followup restores a retained active-goal system skill lease and subagent attachment', async () => {
    const routeCtx = makeRouteCtx(freshTmp())
    const sessionId = 'ordinary-followup-throw-session'
    const { ctx, attachments, observed } = makeSkillLeaseCtx(sessionId, { throwOnFollowup: true })
    ctx.huaanworkSystemSkillLeases.noteGoalPhase(sessionId, 'active')
    expect(ctx.huaanworkSystemSkillLeases.acquireExplicit(sessionId, 'explore')).toBe(true)
    ctx.huaanworkSystemSkillLeases.releaseOnIdle(sessionId)
    expect(ctx.huaanworkSystemSkillLeases.kindOf(sessionId)).toBe('explore')
    expect(attachments.sessionAgentTools.get(sessionId)?.has('subagent')).toBe(true)

    await expect(
      sendToAgent(ctx, routeCtx, { text: '普通插话', sessionId }),
    ).rejects.toThrow('followup boom')
    // followup 调用当下已先摘除(确保正常启动时 Step 1 看不到 subagent),抛错后精确挂回原 explore 租约与附件。
    expect(observed).toEqual({ kind: undefined, attached: false })
    expect(ctx.huaanworkSystemSkillLeases.kindOf(sessionId)).toBe('explore')
    expect(attachments.sessionAgentTools.get(sessionId)?.has('subagent')).toBe(true)
    // 原 active goal 语义仍在:轮间 idle 继续保留恢复后的租约。
    ctx.huaanworkSystemSkillLeases.releaseOnIdle(sessionId)
    expect(ctx.huaanworkSystemSkillLeases.kindOf(sessionId)).toBe('explore')
    ctx.huaanworkSystemSkillLeases.noteGoalPhase(sessionId, 'complete')
  })

  test('a failing explicit system skill followup restores a previously retained active-goal lease', async () => {
    const routeCtx = makeRouteCtx(freshTmp())
    const sessionId = 'switch-skill-followup-throw-session'
    const { ctx, attachments, observed } = makeSkillLeaseCtx(sessionId, { throwOnFollowup: true })
    ctx.huaanworkSystemSkillLeases.noteGoalPhase(sessionId, 'active')
    expect(ctx.huaanworkSystemSkillLeases.acquireExplicit(sessionId, 'explore')).toBe(true)
    ctx.huaanworkSystemSkillLeases.releaseOnIdle(sessionId)

    await expect(
      sendToAgent(ctx, routeCtx, { text: '修测试', skill: 'test-fix', sessionId }),
    ).rejects.toThrow('followup boom')
    expect(observed).toEqual({ kind: 'test-fix', attached: true })
    expect(ctx.huaanworkSystemSkillLeases.kindOf(sessionId)).toBe('explore')
    expect(attachments.sessionAgentTools.get(sessionId)?.has('subagent')).toBe(true)
    ctx.huaanworkSystemSkillLeases.noteGoalPhase(sessionId, 'complete')
  })

  test('an unmanaged child is rejected before any anchor registration or attachment', async () => {
    const routeCtx = makeRouteCtx(freshTmp())
    const sessionId = 'legacy-child-session'
    const { ctx, anchors, attachments } = makeSkillLeaseCtx(sessionId)
    registerChildSession('legacy-parent', sessionId)

    await expect(
      sendToAgent(ctx, routeCtx, { text: '看看', skill: 'explore', sessionId, clientMessageId: 'unmanaged-1' }),
    ).rejects.toThrow('unmanaged-child-system-skill')
    expect(anchors.current(sessionId)).toBeUndefined()
    // 不仅没有生效 anchor,连未消费 pending 也未登记(后续观察同 id 只能降级为 unknown)。
    expect(
      anchors.notePreStep(sessionId, [{ role: 'user', id: 'unmanaged-1', source: { kind: 'user' } }], 't1')?.origin,
    ).toBe('unknown')
    expect(attachments.sessionAgentTools.has(sessionId)).toBe(false)
    expect(ctx.huaanworkSystemSkillLeases.kindOf(sessionId)).toBeUndefined()
  })

  test('a managed package child may run an explicit system skill turn', async () => {
    const routeCtx = makeRouteCtx(freshTmp())
    const sessionId = 'pkg-child-session'
    const { ctx, observed } = makeSkillLeaseCtx(sessionId)
    registerChildSession('pkg-parent', sessionId)
    ctx.huaanworkPackageChildAllow.set(sessionId, ['read', 'subagent'])

    await sendToAgent(ctx, routeCtx, { text: '看看', skill: 'explore', sessionId })
    expect(observed).toEqual({ kind: 'explore', attached: true })
  })

  test('releaseSessionRuntime releases the lease and attachments', async () => {
    const routeCtx = makeRouteCtx(freshTmp())
    const sessionId = 'release-session'
    const { ctx, attachments } = makeSkillLeaseCtx(sessionId)
    await sendToAgent(ctx, routeCtx, { text: '看看', skill: 'explore', sessionId })
    expect(ctx.huaanworkSystemSkillLeases.kindOf(sessionId)).toBe('explore')

    releaseSessionRuntime(ctx, sessionId)
    expect(ctx.huaanworkSystemSkillLeases.kindOf(sessionId)).toBeUndefined()
    expect(attachments.sessionAgentTools.has(sessionId)).toBe(false)
  })
})

test('sessionRemove deletes only this session artifacts and keeps a sibling session', async () => {
  const { createArtifact, listArtifacts } = await import('../../src/huaanwork-host/artifacts-host.ts')
  const root = freshTmp()
  const routeCtx = makeRouteCtx(root)
  const sessionId = 'huaanwork-artifact0001'
  const siblingId = 'huaanwork-artifact0002'
  writePersistedSession(routeCtx.dshHome, sessionId, routeCtx.workspaceRoot.current)
  writePersistedSession(routeCtx.dshHome, siblingId, routeCtx.workspaceRoot.current)
  await createArtifact(routeCtx.profileDir, {
    sessionId, title: '被删', format: 'markdown', content: '# 被删',
    anchor: { kind: 'turn' }, idempotency: { kind: 'tool', callId: 'session-remove-1' },
  })
  const kept = await createArtifact(routeCtx.profileDir, {
    sessionId: siblingId, title: '保留', format: 'markdown', content: '# 保留',
    anchor: { kind: 'turn' }, idempotency: { kind: 'tool', callId: 'session-remove-2' },
  })

  await expect(sessionRemove(undefined, routeCtx, { sessionId })).resolves.toEqual({ removed: true })
  expect(await listArtifacts(routeCtx.profileDir, sessionId)).toEqual([])
  expect(existsSync(join(routeCtx.profileDir, 'artifacts', sessionId))).toBe(false)
  expect((await listArtifacts(routeCtx.profileDir, siblingId)).map((item) => item.artifactId))
    .toEqual([kept.artifactId])
})

// —— Task 10: 专家团取消/释放联动(设计 §13.3 / §12.4.2) ——

describe('expert team cancellation and release', () => {
  function teamRun(sessionId: string): {
    runs: ReturnType<typeof createExpertTeamRunRegistry>
    runId: string
    cleanups: string[]
  } {
    const runs = createExpertTeamRunRegistry({ generation: 'g1', emit: () => undefined })
    const run = runs.begin({ parentSessionId: sessionId, clientMessageId: 'm1', teamSnapshot: validTeam() })
    const cleanups: string[] = []
    runs.attachCancel(run.teamRunId, async () => {
      cleanups.push('team-cleanup')
    })
    return { runs, runId: run.teamRunId, cleanups }
  }

  /** 记录 `{ global: true }` 监听并在注销时同步移除的 Host Context 面。 */
  function listenerContext() {
    const listeners: Record<string, ((...args: never[]) => unknown)[]> = {}
    return {
      listeners,
      on(name: string, listener: (...args: never[]) => unknown): () => void {
        ;(listeners[name] ??= []).push(listener)
        return () => {
          const list = listeners[name]
          if (list === undefined) return
          const index = list.indexOf(listener)
          if (index >= 0) list.splice(index, 1)
        }
      },
    }
  }

  /** 团队准入的最小发送面:只用 runs + scheduler;guard 命中时不会读取根或设置。 */
  async function makeTeamAdmissionFixture(
    scheduler: TurnScheduler,
    runs: ReturnType<typeof createExpertTeamRunRegistry> = createExpertTeamRunRegistry({
      generation: 'g1',
      emit: () => undefined,
    }),
  ): Promise<{ runs: ReturnType<typeof createExpertTeamRunRegistry>; send(params: Record<string, unknown>): Promise<unknown> }> {
    const routeCtx = makeRouteCtx(freshTmp())
    const ctx: SessionRuntimeContext = { huaanworkExpertTeamRuns: runs, huaanworkTurnScheduler: scheduler }
    return { runs, send: (params) => sessionSend(ctx, routeCtx, params) }
  }

  test('session.cancel latches the team run before cancelling the parent agent', () => {
    const root = freshTmp()
    const routeCtx = makeRouteCtx(root)
    const sessionId = 'team-stop-session'
    const { runs, runId, cleanups } = teamRun(sessionId)
    const order: string[] = []
    runs.attachCancel(runId, async () => {
      order.push('team')
    })
    const primary: ListedAgent = {
      id: 'huaanwork',
      session: { id: sessionId },
      cancel: () => order.push('agent'),
    }
    const ctx: SessionRuntimeContext = {
      agents: { get: (id) => (id === 'huaanwork' ? primary : undefined), list: () => [primary] },
      huaanworkExpertTeamRuns: runs,
    }

    expect(sessionCancel(ctx, routeCtx, { sessionId })).toEqual({ accepted: true })
    // 团队取消在 parent.cancel 之前同步闩停(后挂的取消闭包替换未启动的那条)。
    expect(order).toEqual(['team', 'agent'])
    expect(cleanups).toEqual([])
    expect(runs.get(runId)?.status).toBe('stopping')
  })

  test('session.cancel with queueItemId only removes the queued message and leaves the team running', () => {
    const root = freshTmp()
    const routeCtx = makeRouteCtx(root)
    const sessionId = 'team-queue-session'
    const { runs, runId } = teamRun(sessionId)
    const scheduler = createTurnScheduler({ maxConcurrentTurns: () => 1, modelExists: () => true })
    const workspace = routeCtx.workspaceRoot.current
    expect(scheduler.admitUserTurn({ sessionId, tabId: 't', text: 'first', modelId: 'm1', root: workspace }).kind).toBe('start')
    const queued = scheduler.admitUserTurn({ sessionId, tabId: 't', text: 'second', modelId: 'm1', root: workspace })
    if (queued.kind !== 'queued') throw new Error('expected a queued turn')
    const ctx: SessionRuntimeContext = { huaanworkExpertTeamRuns: runs, huaanworkTurnScheduler: scheduler }

    sessionCancel(ctx, routeCtx, { sessionId, queueItemId: queued.queueItemId })
    expect(runs.get(runId)?.status).toBe('running')
    // 等待项确实被移除:释放写者后队列不再出队原项。
    scheduler.release(sessionId)
    expect(scheduler.drainQueue()).toEqual([])
  })

  test('releaseSessionRuntime cancels the team, disposes observers and detaches the dispatch tool', () => {
    const sessionId = 'team-release-session'
    const { runs, runId, cleanups } = teamRun(sessionId)
    const attachments = emptyAttachments()
    attachAgentTools(attachments, sessionId, [EXPERT_TEAM_DISPATCH_TOOL])
    const listener = listenerContext()
    const onTurnEnd = vi.fn()
    const observer = createExpertTeamTurnObserver({ parentSessionId: sessionId, followupId: 'm1', onTurnEnd })
    bindExpertTeamObserver({ on: listener.on }, observer)
    expect(listener.listeners['agent/inbox/claimed']).toHaveLength(1)
    expect(listener.listeners['session/event']).toHaveLength(1)
    const ctx: SessionRuntimeContext = { huaanworkAttachments: attachments, huaanworkExpertTeamRuns: runs }

    releaseSessionRuntime(ctx, sessionId)

    expect(runs.get(runId)?.status).toBe('stopping')
    expect(cleanups).toEqual(['team-cleanup'])
    expect(listener.listeners['agent/inbox/claimed']).toEqual([])
    expect(listener.listeners['session/event']).toEqual([])
    expect(isAgentToolAttached(attachments, sessionId, EXPERT_TEAM_DISPATCH_TOOL)).toBe(false)
    // 已卸载的观察器不再结算。
    observer.afterIdle()
    expect(onTurnEnd).not.toHaveBeenCalled()
  })

  test('session.remove releases the team run and its observers before deleting the log', async () => {
    const root = freshTmp()
    const routeCtx = makeRouteCtx(root)
    const sessionId = 'huaanwork-team-remove'
    writePersistedSession(routeCtx.dshHome, sessionId, routeCtx.workspaceRoot.current)
    const { runs, runId } = teamRun(sessionId)
    const attachments = emptyAttachments()
    attachAgentTools(attachments, sessionId, [EXPERT_TEAM_DISPATCH_TOOL])
    const listener = listenerContext()
    bindExpertTeamObserver(
      { on: listener.on },
      createExpertTeamTurnObserver({ parentSessionId: sessionId, followupId: 'm1', onTurnEnd: vi.fn() }),
    )
    const ctx: SessionRuntimeContext = { huaanworkAttachments: attachments, huaanworkExpertTeamRuns: runs }

    await expect(sessionRemove(ctx, routeCtx, { sessionId })).resolves.toEqual({ removed: true })
    expect(runs.get(runId)?.status).toBe('stopping')
    expect(listener.listeners['agent/inbox/claimed']).toEqual([])
    expect(isAgentToolAttached(attachments, sessionId, EXPERT_TEAM_DISPATCH_TOOL)).toBe(false)
  })

  test('session.send rejects empty or busy team turns before the scheduler sees them', async () => {
    const sessionId = 'team-send-admission'
    const scheduler = createTurnScheduler({ maxConcurrentTurns: () => 8, modelExists: () => true })
    const empty = await makeTeamAdmissionFixture(scheduler)
    // 空任务(含只有 typed token 的正文)在准入前拒绝,不进入队列。
    await expect(
      empty.send({ text: '   ', tabId: 'tab-team', sessionId, at: { kind: 'expert-team', name: 'compliance-team' } }),
    ).rejects.toThrow('expert-team-task-empty')
    await expect(
      empty.send({ text: '@team:compliance-team  ', tabId: 'tab-team', sessionId, at: { kind: 'expert-team', name: 'compliance-team' } }),
    ).rejects.toThrow('expert-team-task-empty')
    expect(scheduler.activeSessionIds().has(sessionId)).toBe(false)

    // 同父会话已有 running/stopping 团队:准入前拒绝,绝不静默排队第二次团队调用。
    const busy = teamRun(sessionId)
    const busyFixture = await makeTeamAdmissionFixture(scheduler, busy.runs)
    await expect(
      busyFixture.send({ text: '第二次团队调用', tabId: 'tab-team', sessionId, at: { kind: 'expert-team', name: 'compliance-team' } }),
    ).rejects.toThrow('expert-team-session-busy')
    expect(scheduler.activeSessionIds().has(sessionId)).toBe(false)
    expect(busy.runs.get(busy.runId)?.status).toBe('running')
  })
})
