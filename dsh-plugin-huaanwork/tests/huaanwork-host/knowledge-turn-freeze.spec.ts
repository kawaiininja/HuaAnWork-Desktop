/**
 * M1-3 Task 2: 逐发送不可变快照、排队携带与 `agent/inbox/claimed` 四分支(规格 §9.1 / §9.2)。
 *
 * 覆盖 8 条计划场景:
 * 1. 同一会话排队 M1/M2,排队期间 `session.knowledge.set` 改默认表:M1/M2 各自冻结自己的快照;
 * 2. D1 抢占立即出队的那条带着入队时的快照,而不是出队瞬间的默认表;
 * 3. 直接启动且请求没有顶层 `clientMessageId`:pending 键、followup 消息 id 与
 *    `dispatchAt` 收到的 id 是同一个;
 * 4. 空标签首条带 `kbIds` 后在启动前取消不留 `session-knowledge.json`;`kbIds: []`
 *    不回落默认库;非法 `kbIds` 以 400 拒绝(路由层把普通 Error 映射为 400);
 * 5. 排队期间删库:claim 时交集去掉它;已采样名称在回合中改名后不变;
 * 6. `goal` 沿用上一份冻结对象;`invalid` 清空并摘工具、不 `agent.cancel`;
 *    未挂库会话收到无 id 消息仍继续;
 * 7. `dispatchAt` 抛错只撤本次 pending;钩子异常才 `agent.cancel`;
 * 8. 整理槽 id 与带子会话 header 的 claim 不写 `huaanworkFrozenTurnKb`,也不摘 `kb_org_*`。
 *
 * 另外钉住 Task 1 评审的 carry-forward:空标签首回合写回只在 `followupAccepted`
 * 之后、版本未变、且只写入仍存活的库;内存镜像总是更新,落盘经宿主注入的写入口。
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, test, vi } from 'vitest'

const dispatchState = vi.hoisted(() => ({
  calls: [] as { name: string; clientMessageId: string | undefined; remainder: string }[],
  behavior: 'ok' as 'ok' | 'throw',
  onCall: undefined as (() => void) | undefined,
}))

/** `@` 派发由用例完全接管:只为读取 `dispatchAt` 收到的 id,不启动任何子代理。 */
vi.mock('../../src/huaanwork-host/agent-invoke.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/huaanwork-host/agent-invoke.ts')>()
  return {
    ...actual,
    dispatchAt: vi.fn(async (opts: { name: string; clientMessageId?: string; remainder: string }) => {
      dispatchState.calls.push({
        name: opts.name,
        clientMessageId: opts.clientMessageId,
        remainder: opts.remainder,
      })
      dispatchState.onCall?.()
      if (dispatchState.behavior === 'throw') throw new Error('dispatchAt 未受理')
      return { text: opts.remainder || `@${opts.name}`, afterIdle: async () => undefined }
    }),
  }
})

const restrictState = vi.hoisted(() => ({ calls: [] as (string | undefined)[] }))

/** refreshAgentRestrict 依赖 present-as 的运行时 state;测试只关心是否被同步调用。 */
vi.mock('../../src/huaanwork-guardrails/present-as.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/huaanwork-guardrails/present-as.ts')>()
  return {
    ...actual,
    refreshAgentRestrict: (_ctx: unknown, sessionId?: string) => {
      restrictState.calls.push(sessionId)
    },
  }
})

import {
  attachAgentTools,
  emptyAttachments,
  isAgentToolAttached,
  type AttachmentMaps,
} from '../../src/huaanwork-guardrails/agent-attachments.ts'
import type { RpcEvent } from '../../src/client-huaanwork/rpc-types.ts'
import { registerChildSession, resetChildSessionRegistry } from '../../src/huaanwork-host/child-sessions.ts'
import { makeKnowledgeAttachmentClaimed } from '../../src/huaanwork-host/knowledge/claimed-hook.ts'
import type { ChildTurnKnowledge, FrozenTurnKnowledge } from '../../src/huaanwork-host/knowledge/freeze.ts'
import { setKnowledgeHost } from '../../src/huaanwork-host/knowledge/host-ref.ts'
import { KB_ORG_TOOLS } from '../../src/huaanwork-host/knowledge/org-tools.ts'
import {
  appendSessionCitation,
  readSessionCitations,
  removeSessionCitations,
  retireSessionCitationTombstone,
  setSessionKnowledge,
  type SessionKnowledgeMount,
} from '../../src/huaanwork-host/knowledge/session-store.ts'
import { KB_QUERY_TOOLS } from '../../src/huaanwork-host/knowledge/tool-names.ts'
import type { RouteContext } from '../../src/huaanwork-host/routes.ts'
import {
  sendToAgent,
  sessionCancel,
  sessionSend,
  setSessionCitationTombstoneRetirer,
  setSessionKnowledgeWriter,
  type ListedAgent,
  type SessionRuntimeContext,
} from '../../src/huaanwork-host/sessions.ts'
import { writeHuaanworkSettings } from '../../src/huaanwork-host/settings.ts'
import { createTurnScheduler, type TurnScheduler } from '../../src/huaanwork-host/turn-scheduler.ts'

const dirs: string[] = []
let unregisterHost: (() => void) | undefined
let unregisterWriter: (() => void) | undefined
let unregisterCitationRetirer: (() => void) | undefined

afterEach(() => {
  unregisterCitationRetirer?.()
  unregisterCitationRetirer = undefined
  unregisterWriter?.()
  unregisterWriter = undefined
  unregisterHost?.()
  unregisterHost = undefined
  resetChildSessionRegistry()
  dispatchState.calls.length = 0
  dispatchState.behavior = 'ok'
  dispatchState.onCall = undefined
  restrictState.calls.length = 0
  while (dirs.length > 0) rmSync(dirs.pop()!, { recursive: true, force: true })
})

function tmpDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'huaanwork-kb-freeze-'))
  dirs.push(dir)
  return dir
}

type LiveKbs = Map<string, { name: string }>

/** 进程内 KnowledgeHost 窄桩:只提供存活 id 与名称。 */
function installKnowledgeHost(live: LiveKbs): void {
  unregisterHost?.()
  unregisterHost = setKnowledgeHost({
    getRegisteredKnowledgeBaseIds: () => new Set(live.keys()),
    get: (kbId: string) => {
      const entry = live.get(kbId)
      return entry === undefined ? undefined : ({ id: kbId, name: entry.name } as never)
    },
  } as never)
}

function userMessage(id?: string): Record<string, unknown> {
  return id === undefined
    ? { role: 'user', source: { kind: 'user' } }
    : { id, role: 'user', source: { kind: 'user' } }
}

function goalMessage(): Record<string, unknown> {
  return { role: 'user', source: { kind: 'goal' } }
}

function noticeMessage(): Record<string, unknown> {
  return { role: 'user', source: { kind: 'subagent-settled' } }
}

type ClaimAgent = {
  id?: string
  session?: { id?: string; header?: { parentSession?: string } }
  cancel: (cause: { kind: 'hook'; reason: string }) => void
}

type Followup = { sessionId: string; id: string; text: string }

type Harness = {
  root: string
  routeCtx: RouteContext
  ctx: SessionRuntimeContext
  scheduler: TurnScheduler
  events: RpcEvent[]
  followups: Followup[]
  cancelCalls: { sessionId: string; cause: { kind: string; reason?: string } }[]
  roots: Map<string, string>
  mounts: Map<string, SessionKnowledgeMount>
  pending: Map<string, Map<string, FrozenTurnKnowledge>>
  frozen: Map<string, FrozenTurnKnowledge>
  childKb: Map<string, ChildTurnKnowledge>
  attachments: AttachmentMaps
  liveKbs: LiveKbs
  project(name: string): string
  addAgent(sessionId: string, options?: {
    whenIdle?: () => Promise<void>
    followup?: (message: unknown) => void
    parentSession?: string
  }): void
  send(params: Record<string, unknown>): Promise<Record<string, unknown>>
  setMount(sessionId: string, kbIds: readonly string[]): void
  claim(sessionId: string, message: unknown, options?: { parentSession?: string }): ClaimAgent
  knowledgeFile(): string
}

function textOf(message: unknown): string {
  const content = (message as { content?: { text?: string }[] }).content ?? []
  return content.map((block) => block.text ?? '').join('')
}

async function makeHarness(options: { max?: number } = {}): Promise<Harness> {
  const root = tmpDir()
  await writeHuaanworkSettings(root, {
    models: [{ id: 'm1', name: 'M1', base_url: 'http://127.0.0.1:11434/v1', model: 'm1', api_key: '' }],
    active_model_id: 'm1',
  })
  const events: RpcEvent[] = []
  const routeCtx: RouteContext = {
    dshHome: join(root, 'dsh'),
    profileDir: root,
    pluginInventoryScope: 'fixture-scope',
    workspaceRoot: { current: join(root, 'workspace') },
    emit: (event) => {
      events.push(event)
    },
    logger: () => undefined,
    requestRestart: async () => true,
  }
  mkdirSync(join(root, 'workspace'), { recursive: true })

  const roots = new Map<string, string>()
  const mounts = new Map<string, SessionKnowledgeMount>()
  const pending = new Map<string, Map<string, FrozenTurnKnowledge>>()
  const frozen = new Map<string, FrozenTurnKnowledge>()
  const childKb = new Map<string, ChildTurnKnowledge>()
  const attachments = emptyAttachments()
  const liveKbs: LiveKbs = new Map()
  const followups: Followup[] = []
  const cancelCalls: Harness['cancelCalls'] = []
  const live = new Map<string, ListedAgent & { followup: (message: unknown) => void }>()
  let projectIndex = 0

  const addAgent: Harness['addAgent'] = (sessionId, agentOptions) => {
    const agent: ListedAgent & { followup: (message: unknown) => void } = {
      id: sessionId,
      session: {
        id: sessionId,
        ...(agentOptions?.parentSession === undefined
          ? {}
          : { header: { parentSession: agentOptions.parentSession } }),
      },
      followup: (message: unknown) => {
        if (agentOptions?.followup !== undefined) {
          agentOptions.followup(message)
          return
        }
        followups.push({
          sessionId,
          id: typeof (message as { id?: unknown }).id === 'string' ? (message as { id: string }).id : '',
          text: textOf(message),
        })
      },
      whenIdle: agentOptions?.whenIdle ?? (async () => undefined),
      cancel: (cause) => {
        cancelCalls.push({ sessionId, cause })
      },
    }
    live.set(sessionId, agent)
  }

  const scheduler = createTurnScheduler({
    maxConcurrentTurns: () => options.max ?? 8,
    modelExists: () => true,
  })

  const ctx: SessionRuntimeContext = {
    huaanworkTurnScheduler: scheduler,
    huaanworkSessionRoots: roots,
    huaanworkSessionModels: new Map(),
    huaanworkSessionKnowledge: mounts,
    huaanworkPendingTurnKb: pending,
    huaanworkFrozenTurnKb: frozen,
    huaanworkChildTurnKnowledge: childKb,
    huaanworkAttachments: attachments,
    agents: {
      get: (id) => live.get(id),
      list: () => [...live.values()],
      create: async (payload) => {
        addAgent((payload as { sessionId: string }).sessionId)
        return {}
      },
      resume: async (payload) => {
        addAgent((payload as { resumeSessionId: string }).resumeSessionId)
        return {}
      },
    },
  }

  installKnowledgeHost(liveKbs)
  unregisterWriter = setSessionKnowledgeWriter(setSessionKnowledge)

  const project = (name: string): string => {
    projectIndex += 1
    const dir = join(root, `project-${name}-${projectIndex}`)
    mkdirSync(dir, { recursive: true })
    return dir
  }

  const claimed = makeKnowledgeAttachmentClaimed(ctx)

  return {
    root,
    routeCtx,
    ctx,
    scheduler,
    events,
    followups,
    cancelCalls,
    roots,
    mounts,
    pending,
    frozen,
    childKb,
    attachments,
    liveKbs,
    project,
    addAgent,
    send: async (params) => (await sessionSend(ctx, routeCtx, params)) as Record<string, unknown>,
    setMount: (sessionId, kbIds) => {
      const previous = mounts.get(sessionId)
      mounts.set(sessionId, {
        kbIds: Object.freeze([...kbIds]),
        version: (previous?.version ?? 0) + 1,
      })
    },
    claim: (sessionId, message, claimOptions) => {
      const agent: ClaimAgent = {
        id: sessionId,
        session: {
          id: sessionId,
          ...(claimOptions?.parentSession === undefined
            ? {}
            : { header: { parentSession: claimOptions.parentSession } }),
        },
        cancel: (cause) => {
          cancelCalls.push({ sessionId, cause })
        },
      }
      restrictState.calls.length = 0
      claimed({ agent, message } as never)
      return agent
    },
    knowledgeFile: () => join(root, 'session-knowledge.json'),
  }
}

function registerKnowledgeAttachments(h: Harness, sessionId: string): void {
  attachAgentTools(h.attachments, sessionId, KB_QUERY_TOOLS)
}

function followupOf(h: Harness, text: string): Followup {
  const found = h.followups.find((item) => item.text === text)
  if (found === undefined) throw new Error(`missing followup ${text}`)
  return found
}

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve: () => void = () => undefined
  const promise = new Promise<void>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

test('queued sends freeze their own enqueue-time snapshots while the default mount moves on', async () => {
  const h = await makeHarness({ max: 1 })
  const sharedRoot = h.project('shared')
  h.roots.set('holder', sharedRoot)
  h.roots.set('s1', sharedRoot)
  const holderIdle = deferred()
  const turnIdle: (() => void)[] = []
  h.addAgent('holder', { whenIdle: () => holderIdle.promise })
  h.addAgent('s1', {
    whenIdle: () => new Promise<void>((resolve) => {
      turnIdle.push(resolve)
    }),
  })
  h.liveKbs.set('kb-1', { name: 'Alpha' })
  h.liveKbs.set('kb-2', { name: 'Beta' })
  h.liveKbs.set('kb-3', { name: 'Gamma' })

  await h.send({ text: 'holder', sessionId: 'holder', tabId: 'tab-h', modelId: 'm1' })
  const first = await h.send({
    text: 'm1',
    sessionId: 's1',
    tabId: 'tab-s',
    modelId: 'm1',
    kbIds: ['kb-1'],
  })
  expect(first).toMatchObject({ waiting: true, started: false })
  // 排队期间的 session.knowledge.set:版本从 0 变 1,默认表改为 kb-3。
  h.setMount('s1', ['kb-3'])
  const second = await h.send({
    text: 'm2',
    sessionId: 's1',
    tabId: 'tab-s',
    modelId: 'm1',
    kbIds: ['kb-2'],
  })
  expect(second).toMatchObject({ waiting: true, started: false })

  holderIdle.resolve()
  await vi.waitFor(() => expect(h.followups.map((item) => item.text)).toContain('m1'))
  const m1 = followupOf(h, 'm1')
  expect(h.pending.get('s1')?.get(m1.id)).toEqual({
    kbIds: ['kb-1'],
    kbs: [{ id: 'kb-1', name: 'Alpha' }],
  })
  h.claim('s1', userMessage(m1.id))
  expect(h.frozen.get('s1')).toEqual({ kbIds: ['kb-1'], kbs: [{ id: 'kb-1', name: 'Alpha' }] })

  turnIdle[0]?.()
  await vi.waitFor(() => expect(h.followups.map((item) => item.text)).toContain('m2'))
  const m2 = followupOf(h, 'm2')
  expect(h.pending.get('s1')?.get(m2.id)).toEqual({
    kbIds: ['kb-2'],
    kbs: [{ id: 'kb-2', name: 'Beta' }],
  })
  h.claim('s1', userMessage(m2.id))
  expect(h.frozen.get('s1')).toEqual({ kbIds: ['kb-2'], kbs: [{ id: 'kb-2', name: 'Beta' }] })
  // 写回仲裁:两次显式发送都不覆盖更晚的 set(版本已变/已有挂载)。
  expect(h.mounts.get('s1')).toMatchObject({ kbIds: ['kb-3'], version: 1 })
  turnIdle[1]?.()
})

test('a D1 preemption dequeue carries the enqueue-time snapshot instead of the dequeue-time default table', async () => {
  const h = await makeHarness({ max: 2 })
  const busyRoot = h.project('busy')
  const freeRoot = h.project('free')
  h.roots.set('a', busyRoot)
  h.roots.set('b', busyRoot)
  h.roots.set('d1', freeRoot)
  const aIdle = deferred()
  const d1Idle = deferred()
  h.addAgent('a', { whenIdle: () => aIdle.promise })
  h.addAgent('d1', { whenIdle: () => d1Idle.promise })
  h.liveKbs.set('kb-d1', { name: 'D1' })
  h.liveKbs.set('kb-other', { name: 'Other' })

  await h.send({ text: 'holder', sessionId: 'a', tabId: 'tab-a', modelId: 'm1' })
  expect(h.scheduler.admitKbOrganize({
    kbId: 'kb1',
    sessionId: 'huaanwork-kb-org-kb1',
    root: join(h.root, 'wiki'),
    onPreempt: () => undefined,
  })).toMatchObject({ kind: 'start' })
  // 先排一个更早的等待者,让 D1 抢占准入走 `{ queued, drain: true }` 分支。
  const earlier = await h.send({ text: 'earlier', sessionId: 'b', tabId: 'tab-b', modelId: 'm1' })
  expect(earlier).toMatchObject({ waiting: true, started: false })

  h.setMount('d1', ['kb-other'])
  const drained = await h.send({
    text: 'd1',
    sessionId: 'd1',
    tabId: 'tab-d1',
    modelId: 'm1',
    kbIds: ['kb-d1'],
  })
  // D1 抢占立即出队:启动所有权交给 startQueuedItem,本调用只回 queueItemId。
  expect(drained).toMatchObject({ waiting: false, started: false })
  expect(typeof drained.queueItemId).toBe('string')
  await vi.waitFor(() => expect(h.followups.map((item) => item.text)).toContain('d1'))
  const d1 = followupOf(h, 'd1')
  expect(h.pending.get('d1')?.get(d1.id)).toEqual({
    kbIds: ['kb-d1'],
    kbs: [{ id: 'kb-d1', name: 'D1' }],
  })
  h.claim('d1', userMessage(d1.id))
  expect(h.frozen.get('d1')).toEqual({ kbIds: ['kb-d1'], kbs: [{ id: 'kb-d1', name: 'D1' }] })
  // 已有挂载的会话不改写默认表(后续改选走 session.knowledge.set)。
  expect(h.mounts.get('d1')).toMatchObject({ kbIds: ['kb-other'], version: 1 })
})

test('a direct start without a top-level clientMessageId reuses one id for pending, followup and dispatchAt', async () => {
  const h = await makeHarness()
  const project = h.project('direct')
  h.roots.set('s1', project)
  h.addAgent('s1')
  h.liveKbs.set('kb-1', { name: 'Alpha' })

  const sent = await h.send({
    text: 'hello',
    sessionId: 's1',
    tabId: 'tab-s',
    modelId: 'm1',
    at: { name: 'helper' },
    kbIds: ['kb-1'],
  })
  expect(sent).toMatchObject({ started: true })
  const followup = followupOf(h, 'hello')
  expect(followup.id.length).toBeGreaterThan(0)
  expect(dispatchState.calls).toHaveLength(1)
  expect(dispatchState.calls[0]?.clientMessageId).toBe(followup.id)
  expect([...h.pending.get('s1')!.keys()]).toEqual([followup.id])
})

test('a cancelled first send leaves no session-knowledge.json, an empty kbIds stays empty and invalid kbIds are rejected', async () => {
  const h = await makeHarness()
  const project = h.project('cancel')
  h.roots.set('s1', project)
  h.liveKbs.set('kb-1', { name: 'Alpha' })

  // 1) 空标签首条带 kbIds,在 create 等待期间取消:不落盘、内存无挂载、pending 精确撤回。
  const gate = deferred()
  h.ctx.agents!.create = async (payload) => {
    await gate.promise
    h.addAgent((payload as { sessionId: string }).sessionId)
    return {}
  }
  const sending = h.send({ text: 'first', sessionId: 's1', tabId: 'tab-s', modelId: 'm1', kbIds: ['kb-1'] })
  await vi.waitFor(() => expect(h.pending.get('s1')?.size).toBe(1))
  sessionCancel(h.ctx, h.routeCtx, { sessionId: 's1' })
  gate.resolve()
  await expect(sending).rejects.toThrow(/已取消/)
  expect(h.mounts.has('s1')).toBe(false)
  expect(existsSync(h.knowledgeFile())).toBe(false)
  expect(h.pending.get('s1')).toBeUndefined()

  // 2) `kbIds: []` 表示本回合清空,不回落默认挂载:冻结集为空、默认表不动。
  h.ctx.agents!.create = async (payload) => {
    h.addAgent((payload as { sessionId: string }).sessionId)
    return {}
  }
  h.addAgent('s1')
  h.setMount('s1', ['kb-1'])
  const cleared = await h.send({
    text: 'clear-this-turn',
    sessionId: 's1',
    tabId: 'tab-s',
    modelId: 'm1',
    kbIds: [],
  })
  expect(cleared).toMatchObject({ started: true })
  const clearedFollowup = followupOf(h, 'clear-this-turn')
  expect(h.pending.get('s1')?.get(clearedFollowup.id)).toEqual({ kbIds: [], kbs: [] })
  h.claim('s1', userMessage(clearedFollowup.id))
  expect(h.frozen.get('s1')).toEqual({ kbIds: [], kbs: [] })
  expect(h.mounts.get('s1')).toMatchObject({ kbIds: ['kb-1'], version: 1 })

  // 3) 非数组 / 空串 / 非字符串元素都以 400 拒绝(普通 Error 由 sessionRoute 映射)。
  await expect(h.send({ text: 'bad', sessionId: 's1', tabId: 'tab-s', modelId: 'm1', kbIds: 'kb-1' }))
    .rejects.toThrow(/kbIds/)
  await expect(h.send({ text: 'bad', sessionId: 's1', tabId: 'tab-s', modelId: 'm1', kbIds: ['kb-1', ''] }))
    .rejects.toThrow(/kbIds/)
  await expect(h.send({ text: 'bad', sessionId: 's1', tabId: 'tab-s', modelId: 'm1', kbIds: [1] }))
    .rejects.toThrow(/kbIds/)
  expect(h.followups.map((item) => item.text)).toEqual(['clear-this-turn'])
})

test('kbIds are deduped preserving first occurrence and a null value is rejected', async () => {
  const h = await makeHarness()
  const project = h.project('dedupe')
  h.roots.set('s1', project)
  h.addAgent('s1')
  h.liveKbs.set('kb-1', { name: 'Alpha' })
  h.liveKbs.set('kb-2', { name: 'Beta' })

  const sent = await h.send({
    text: 'dedupe',
    sessionId: 's1',
    tabId: 'tab-s',
    modelId: 'm1',
    kbIds: ['kb-2', 'kb-1', 'kb-2', 'kb-1'],
  })
  expect(sent).toMatchObject({ started: true })
  const followup = followupOf(h, 'dedupe')
  expect(h.pending.get('s1')?.get(followup.id)?.kbIds).toEqual(['kb-2', 'kb-1'])

  await expect(h.send({ text: 'null', sessionId: 's1', tabId: 'tab-s', modelId: 'm1', kbIds: null }))
    .rejects.toThrow(/kbIds/)
})

test('a kb deleted while queued is filtered at claim and a rename keeps the sampled name', async () => {
  const h = await makeHarness()
  const project = h.project('deleted')
  h.roots.set('s1', project)
  h.addAgent('s1')
  h.liveKbs.set('kb-1', { name: 'Alpha' })
  h.liveKbs.set('kb-2', { name: 'Beta' })

  const sent = await h.send({
    text: 'research',
    sessionId: 's1',
    tabId: 'tab-s',
    modelId: 'm1',
    kbIds: ['kb-1', 'kb-2'],
  })
  expect(sent).toMatchObject({ started: true })
  const followup = followupOf(h, 'research')

  // sendToAgent 与 claim 之间:kb-1 被删除,kb-2 改名。
  h.liveKbs.delete('kb-1')
  h.liveKbs.set('kb-2', { name: 'Beta renamed' })
  h.claim('s1', userMessage(followup.id))
  expect(h.frozen.get('s1')).toEqual({
    kbIds: ['kb-2'],
    kbs: [{ id: 'kb-2', name: 'Beta' }],
  })
})

test('goal claims reuse the frozen object, invalid claims clear without cancelling and unmounted sessions continue', async () => {
  const h = await makeHarness()
  const project = h.project('branches')
  h.roots.set('s1', project)
  h.roots.set('u', project)
  h.addAgent('s1')
  h.addAgent('u')
  h.liveKbs.set('kb-1', { name: 'Alpha' })
  h.liveKbs.set('kb-9', { name: 'Nine' })

  await h.send({ text: 'first', sessionId: 's1', tabId: 'tab-s', modelId: 'm1', kbIds: ['kb-1'] })
  const followup = followupOf(h, 'first')
  h.claim('s1', userMessage(followup.id))
  const frozenBefore = h.frozen.get('s1')
  expect(frozenBefore).toEqual({ kbIds: ['kb-1'], kbs: [{ id: 'kb-1', name: 'Alpha' }] })

  // goal 续轮:不读可变默认表,沿用同一冻结对象。
  h.setMount('s1', ['kb-9'])
  h.claim('s1', goalMessage())
  expect(h.frozen.get('s1')).toBe(frozenBefore)
  expect(restrictState.calls).toEqual([])

  // 非回合边界(系统注入消息)同样不动冻结集与附件。
  h.claim('s1', noticeMessage())
  expect(h.frozen.get('s1')).toBe(frozenBefore)
  expect(restrictState.calls).toEqual([])

  // invalid 边界:清 pending、置空冻结集、摘除 KB_QUERY_TOOLS,不 agent.cancel。
  expect(isAgentToolAttached(h.attachments, 's1', KB_QUERY_TOOLS[0])).toBe(true)
  h.claim('s1', userMessage())
  expect(h.frozen.get('s1')).toEqual({ kbIds: [], kbs: [] })
  expect(isAgentToolAttached(h.attachments, 's1', KB_QUERY_TOOLS[0])).toBe(false)
  expect(restrictState.calls).toEqual(['s1'])
  expect(h.cancelCalls).toEqual([])

  // 未挂库会话收到无 id 消息:冻结为空集但不取消 driver。
  h.claim('u', userMessage())
  expect(h.frozen.get('u')).toEqual({ kbIds: [], kbs: [] })
  expect(h.cancelCalls).toEqual([])
})

test('dispatchAt failures restore only this pending snapshot and hook exceptions cancel the driver', async () => {
  const h = await makeHarness()
  const project = h.project('restore')
  h.roots.set('s1', project)
  h.addAgent('s1')
  h.liveKbs.set('kb-1', { name: 'Alpha' })
  const other: FrozenTurnKnowledge = { kbIds: ['kb-keep'], kbs: [{ id: 'kb-keep', name: 'Keep' }] }
  h.pending.set('s1', new Map([['other', other]]))

  // 1) dispatchAt 抛错:本次 pending 撤回,别人的条目不动。
  dispatchState.behavior = 'throw'
  await expect(
    sendToAgent(
      h.ctx,
      h.routeCtx,
      { text: '@helper 整理', sessionId: 's1' },
      {
        root: project,
        modelId: 'm1',
        release: () => undefined,
        kbIds: ['kb-1'],
        explicitKbIds: true,
        kbSetVersion: 0,
      },
    ),
  ).rejects.toThrow('dispatchAt 未受理')
  expect([...h.pending.get('s1')!.keys()]).toEqual(['other'])
  expect(h.pending.get('s1')!.get('other')).toBe(other)
  expect(h.frozen.has('s1')).toBe(false)

  // 2) 键已被后来的写入替换时,撤回不得删除替换值(所有权守卫)。
  dispatchState.behavior = 'ok'
  const replacement: FrozenTurnKnowledge = { kbIds: ['kb-replaced'], kbs: [] }
  let injected = false
  dispatchState.onCall = () => {
    const bySession = h.pending.get('s1')
    if (bySession === undefined || injected) return
    injected = true
    for (const key of [...bySession.keys()]) {
      if (key !== 'other') bySession.set(key, replacement)
    }
    dispatchState.behavior = 'throw'
  }
  await expect(
    sendToAgent(
      h.ctx,
      h.routeCtx,
      { text: '@helper 再整理', sessionId: 's1' },
      { root: project, modelId: 'm1', release: () => undefined, kbIds: ['kb-1'], kbSetVersion: 0 },
    ),
  ).rejects.toThrow('dispatchAt 未受理')
  expect(injected).toBe(true)
  expect([...h.pending.get('s1')!.values()]).toContain(replacement)
  expect(h.pending.get('s1')!.get('other')).toBe(other)
  dispatchState.onCall = undefined

  // 3) 钩子自身未预期同步异常:agent.cancel({ kind: 'hook', ... })。
  const throwingMessage = {
    get role(): string {
      throw new Error('boom')
    },
  }
  const agent = h.claim('s1', throwingMessage)
  expect(agent).toBeDefined()
  expect(h.cancelCalls).toEqual([{
    sessionId: 's1',
    cause: { kind: 'hook', reason: 'knowledge-attachment-sync-failed' },
  }])
})

test('organizer and sub-session claims never freeze knowledge nor touch kb_org tools', async () => {
  const h = await makeHarness()
  const organizer = 'huaanwork-kb-org-kb1'
  attachAgentTools(h.attachments, organizer, [...KB_QUERY_TOOLS, KB_ORG_TOOLS[0]])

  h.claim(organizer, userMessage('org-msg'))
  expect(h.frozen.has(organizer)).toBe(false)
  expect(h.pending.has(organizer)).toBe(false)
  expect(isAgentToolAttached(h.attachments, organizer, KB_QUERY_TOOLS[0])).toBe(false)
  expect(isAgentToolAttached(h.attachments, organizer, KB_ORG_TOOLS[0])).toBe(true)
  expect(restrictState.calls).toEqual([organizer])

  // 子会话 header:直接早退,附件与冻结集都留给 Task 4。
  registerKnowledgeAttachments(h, 'child-header')
  h.claim('child-header', userMessage('child-msg'), { parentSession: 'parent-1' })
  expect(h.frozen.has('child-header')).toBe(false)
  expect(h.pending.has('child-header')).toBe(false)
  expect(isAgentToolAttached(h.attachments, 'child-header', KB_QUERY_TOOLS[0])).toBe(true)
  expect(restrictState.calls).toEqual([])

  // childTurnKnowledge 条目:识别为子会话。
  registerKnowledgeAttachments(h, 'child-entry')
  h.childKb.set('child-entry', {
    rootSessionId: 'parent-1',
    clientMessageId: 'child-msg',
    knowledge: { kbIds: ['kb-1'], kbs: [{ id: 'kb-1', name: 'Alpha' }] },
  })
  h.claim('child-entry', userMessage('child-msg'))
  expect(h.frozen.has('child-entry')).toBe(false)
  expect(isAgentToolAttached(h.attachments, 'child-entry', KB_QUERY_TOOLS[0])).toBe(true)

  // 进程级子会话登记表(一跳 parentSessionOf)。
  registerKnowledgeAttachments(h, 'child-registry')
  registerChildSession('parent-2', 'child-registry')
  h.claim('child-registry', userMessage('child-msg-2'))
  expect(h.frozen.has('child-registry')).toBe(false)
  expect(isAgentToolAttached(h.attachments, 'child-registry', KB_QUERY_TOOLS[0])).toBe(true)
})

test('a late old writer disposer preserves the replacement and the replacement disposer is idempotent', async () => {
  const h = await makeHarness()
  const writerA = vi.fn(async () => undefined)
  const writerB = vi.fn(async () => undefined)
  const disposeA = setSessionKnowledgeWriter(writerA)
  const disposeB = setSessionKnowledgeWriter(writerB)
  const project = h.project('writer-disposer')
  h.liveKbs.set('kb-1', { name: 'Alpha' })
  h.roots.set('s-writer-a', project)
  h.roots.set('s-writer-b', project)
  h.addAgent('s-writer-a')
  h.addAgent('s-writer-b')

  disposeA()
  await h.send({ text: 'first', sessionId: 's-writer-a', tabId: 'tab-writer-a', modelId: 'm1', kbIds: ['kb-1'] })
  expect(writerA).not.toHaveBeenCalled()
  expect(writerB).toHaveBeenCalledTimes(1)
  expect(writerB).toHaveBeenCalledWith(h.root, 's-writer-a', ['kb-1'], h.routeCtx.logger)

  disposeB()
  disposeB()
  await h.send({ text: 'second', sessionId: 's-writer-b', tabId: 'tab-writer-b', modelId: 'm1', kbIds: ['kb-1'] })
  expect(writerB).toHaveBeenCalledTimes(1)
})

test('an empty-tab first send writes the explicit mount back to memory and disk after followupAccepted', async () => {
  const h = await makeHarness()
  const project = h.project('write-back')
  h.roots.set('s1', project)
  h.addAgent('s1')
  h.liveKbs.set('kb-1', { name: 'Alpha' })

  const sent = await h.send({ text: 'mount', sessionId: 's1', tabId: 'tab-s', modelId: 'm1', kbIds: ['kb-1'] })
  expect(sent).toMatchObject({ started: true })
  expect(h.mounts.get('s1')).toMatchObject({ kbIds: ['kb-1'], version: 1 })
  expect(existsSync(h.knowledgeFile())).toBe(true)
  expect(JSON.parse(readFileSync(h.knowledgeFile(), 'utf8'))).toEqual({ s1: ['kb-1'] })
})

test('the write-back intersects with live kbs: a kb deleted before followup settles is not resurrected', async () => {
  const h = await makeHarness()
  const project = h.project('write-back-deleted')
  h.roots.set('s2', project)
  h.liveKbs.set('kb-2', { name: 'Beta' })
  // 空标签没有挂载条目,删库钩子不会 bump 版本:只能靠写回前的存活交集挡住。
  h.addAgent('s2', {
    followup: (message) => {
      h.liveKbs.delete('kb-2')
      h.followups.push({ sessionId: 's2', id: (message as { id: string }).id, text: 'gone' })
    },
  })

  await expect(
    h.send({ text: 'gone', sessionId: 's2', tabId: 'tab-s2', modelId: 'm1', kbIds: ['kb-2'] }),
  ).resolves.toMatchObject({ started: true })
  expect(h.mounts.has('s2')).toBe(false)
  expect(existsSync(h.knowledgeFile())).toBe(false)
})

test('a queued first send does not overwrite a session.knowledge.set received while waiting', async () => {
  const h = await makeHarness({ max: 1 })
  const project = h.project('write-back-version')
  h.roots.set('s3', project)
  h.roots.set('blocker', project)
  const blockerIdle = deferred()
  h.addAgent('blocker', { whenIdle: () => blockerIdle.promise })
  h.addAgent('s3')
  h.liveKbs.set('kb-9', { name: 'Nine' })

  await h.send({ text: 'block', sessionId: 'blocker', tabId: 'tab-b', modelId: 'm1' })
  // 入队时版本 0;出队前收到 session.knowledge.set(kb-9),版本 0 → 1。
  const queued = await h.send({
    text: 'queued',
    sessionId: 's3',
    tabId: 'tab-s3',
    modelId: 'm1',
    kbIds: ['kb-9'],
  })
  expect(queued).toMatchObject({ waiting: true })
  h.setMount('s3', ['kb-9'])
  blockerIdle.resolve()
  await vi.waitFor(() => expect(h.followups.map((item) => item.text)).toContain('queued'))
  // 写回被版本仲裁挡下:set 写入的版本保持,首条不重复落盘。
  expect(h.mounts.get('s3')).toMatchObject({ kbIds: ['kb-9'], version: 1 })
  expect(existsSync(h.knowledgeFile())).toBe(false)
})

test('a queued first send never overwrites an explicit clear received while waiting', async () => {
  const h = await makeHarness({ max: 1 })
  const project = h.project('write-back-cleared')
  h.roots.set('s4', project)
  h.roots.set('blocker', project)
  const blockerIdle = deferred()
  h.addAgent('blocker', { whenIdle: () => blockerIdle.promise })
  h.addAgent('s4')
  h.liveKbs.set('kb-7', { name: 'Seven' })

  await h.send({ text: 'block', sessionId: 'blocker', tabId: 'tab-b', modelId: 'm1' })
  // 入队时版本 0；出队前收到显式清空 session.knowledge.set([])，版本 0 → 1。
  // 空挂载条目让“已有非空挂载”守卫放行，只有版本比较能挡住写回。
  const queued = await h.send({
    text: 'queued-clear',
    sessionId: 's4',
    tabId: 'tab-s4',
    modelId: 'm1',
    kbIds: ['kb-7'],
  })
  expect(queued).toMatchObject({ waiting: true })
  h.setMount('s4', [])
  blockerIdle.resolve()
  await vi.waitFor(() => expect(h.followups.map((item) => item.text)).toContain('queued-clear'))
  // 写回被版本仲裁挡下：显式清空保持，首条消息不复活挂载、不落盘。
  expect(h.mounts.get('s4')).toMatchObject({ kbIds: [], version: 1 })
  expect(existsSync(h.knowledgeFile())).toBe(false)
})

test('retires deletion tombstone before dispatchAt/followup on a rebuilt deterministic session and guards late disposers (I-3)', async () => {
  const h = await makeHarness()
  const project = h.project('deterministic-citation-retire')
  const sessionId = 'work-deterministic-1'
  h.roots.set(sessionId, project)
  h.liveKbs.set('kb-1', { name: 'Alpha' })

  const retiredCalls: string[] = []
  const disposeOld = setSessionCitationTombstoneRetirer(() => {
    retiredCalls.push('old')
  })
  unregisterCitationRetirer = setSessionCitationTombstoneRetirer((profileDir, id, logger) => {
    retiredCalls.push(`real:${id}`)
    retireSessionCitationTombstone(profileDir, id, logger)
  })
  // 旧 disposer 晚到不得卸除新注册。
  disposeOld()

  await removeSessionCitations(h.root, sessionId)

  // 模拟 `@agent` 在 `followup` 期间（早于 `rememberSessionKnowledgeMount` 返回）产生引用并落盘。
  h.addAgent(sessionId, {
    followup: (message) => {
      h.followups.push({ sessionId, id: (message as { id: string }).id, text: 'ask' })
      void appendSessionCitation(h.root, sessionId, {
        kind: 'chunk',
        clientMessageId: (message as { id: string }).id,
        kbId: 'kb-1',
        kbName: 'Alpha',
        docId: 'doc-1',
        relPath: 'a.md',
        sha256: 'sha-1',
        extractConfigHash: 'cfg-1',
        ordinal: 0,
        locator: { kind: 'line', startLine: 1, endLine: 2 },
        excerpt: '早期引用必须落盘',
        searchMode: 'fts',
        stale: false,
        sourceUnavailable: false,
      })
    },
  })

  await expect(
    h.send({ text: 'ask', sessionId, tabId: 'tab-det', modelId: 'm1', kbIds: ['kb-1'] }),
  ).resolves.toMatchObject({ started: true })
  expect(retiredCalls).toEqual([`real:${sessionId}`])
  await vi.waitFor(async () => {
    expect(await readSessionCitations(h.root, sessionId)).toHaveLength(1)
  })
})
