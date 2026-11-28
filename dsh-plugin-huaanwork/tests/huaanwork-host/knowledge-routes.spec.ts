/**
 * M1-3 Task 5：知识库 16 条表内路由、五项后端能力与实时推送。
 *
 * 规格依据：`docs/superpowers/specs/2026-11-24-knowledge-base-design.md` §7.1 / §8.3 / §9.3。
 *
 * 装配生产接线（真实 KnowledgeHost + Storage Worker + Extraction Worker + SyncEngine +
 * KnowledgeOrganizer + TurnScheduler），只用 fake AgentHandle 驱动整理槽，不调用模型：
 * - 16 条路由的顶层键集合与错误码；
 * - `knowledge.chunk` 四分支结构化响应；
 * - `organize` 非阻塞返回、后台异常不产生未处理拒绝、`organizeCancel` 不排手动队列；
 * - `wikiTree` 可读名 / 符号链接拒绝 / reset pending 拒绝；
 * - `wikiFile` 版本指纹、`reveal` 的 getDoc 与边界拒绝；
 * - `knowledge/changed` 合并帧与 `quarantined-errors` 只覆 `watching`。
 */
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { Agent, AgentCancelCause, AgentHandle, CreateAgentOptions } from '@deepseek-ai/dsh-agent'

import type { RpcEvent } from '../../src/client-huaanwork/rpc-types.ts'
import { emptyAttachments } from '../../src/huaanwork-guardrails/agent-attachments.ts'
import {
  createKnowledgeHost,
  type KnowledgeHost,
} from '../../src/huaanwork-host/knowledge/host.ts'
import { setKnowledgeHost } from '../../src/huaanwork-host/knowledge/host-ref.ts'
import {
  createKnowledgeOrganizer,
  type KnowledgeOrganizer,
} from '../../src/huaanwork-host/knowledge/organizer.ts'
import { setKnowledgeOrganizer } from '../../src/huaanwork-host/knowledge/organizer-ref.ts'
import {
  createKnowledgeStorageClient,
  type KnowledgeStorageClient,
} from '../../src/huaanwork-host/knowledge/storage-client.ts'
import type {
  KnowledgeBaseSummary,
  KnowledgeEventKind,
} from '../../src/huaanwork-host/knowledge/types.ts'
import type { SyncWatchFactory, SyncWatcherHandle } from '../../src/huaanwork-host/knowledge/sync-engine.ts'
import {
  ROUTE_TABLE,
  type RouteContext,
} from '../../src/huaanwork-host/routes.ts'
import type { SessionRuntimeContext } from '../../src/huaanwork-host/sessions.ts'
import { createTurnScheduler, type TurnScheduler } from '../../src/huaanwork-host/turn-scheduler.ts'
import type { KnowledgeNativeCapability } from '../../src/runtime.ts'
import { neutralKnowledgeWikiRootPath } from '../../src/huaanwork-host/workspace-state.ts'

// ---------------------------------------------------------------------------
// 夹具
// ---------------------------------------------------------------------------

interface Deferred<T> {
  readonly promise: Promise<T>
  resolve(value: T | PromiseLike<T>): void
  reject(error: unknown): void
  readonly settled: boolean
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T | PromiseLike<T>) => void
  let reject!: (error: unknown) => void
  let settled = false
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = (value) => {
      if (settled) return
      settled = true
      resolvePromise(value)
    }
    reject = (error) => {
      if (settled) return
      settled = true
      rejectPromise(error)
    }
  })
  return {
    promise,
    resolve,
    reject,
    get settled() {
      return settled
    },
  }
}

const tempDirs: string[] = []

function makeRoot(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

const DEFAULT_SETTINGS: Record<string, unknown> = {
  models: [{
    id: 'm1',
    name: '测试模型',
    base_url: 'http://127.0.0.1:11434/v1',
    model: 'deepseek-chat',
    api_key: '',
  }],
  active_model_id: 'm1',
  allow_network: false,
}

function writeSettings(profileDir: string): void {
  writeFileSync(join(profileDir, 'huaanwork-settings.json'), `${JSON.stringify(DEFAULT_SETTINGS, null, 2)}\n`)
}

function createFakeWatcher(): SyncWatcherHandle {
  const handle: SyncWatcherHandle = {
    on: () => handle,
    close: () => undefined,
  }
  return handle
}

interface AgentCall {
  readonly sessionId: string
  readonly idle: Deferred<void>
  readonly cancelCauses: AgentCancelCause[]
  readonly followup: ReturnType<typeof vi.fn>
  readonly dispose: ReturnType<typeof vi.fn>
}

interface Harness {
  readonly root: string
  readonly profileDir: string
  readonly sourceDir: string
  readonly host: KnowledgeHost
  readonly organizer: KnowledgeOrganizer
  readonly scheduler: TurnScheduler
  readonly routeCtx: RouteContext
  readonly events: RpcEvent[]
  readonly nativeReveal: ReturnType<typeof vi.fn>
  readonly agentCalls: AgentCall[]
  readonly logger: ReturnType<typeof vi.fn>
  readonly storage: KnowledgeStorageClient
  readonly kbId: string
  /** 按 index.ts 的生产接线把 host 的两条推送桥到 routeCtx.emit；返回退订。 */
  attachPush(): () => void
  dispose(): Promise<void>
}

interface HarnessOptions {
  readonly autoOrganize?: boolean
  readonly wikiResetPending?: boolean
  readonly failResetOrganizeFailures?: boolean
  readonly withNative?: boolean
}

const FILE_ALPHA = '# Alpha\n\n组织章程第一条：风控审批。季度复盘由风控委员会负责。\n'
const FILE_BETA = '# Beta\n\n组织章程第二条：季度复盘。\n'

function makeStorageOverride(
  real: KnowledgeStorageClient,
  options: HarnessOptions,
): KnowledgeStorageClient {
  return {
    ...real,
    ...(options.wikiResetPending === true
      ? {
          openKb: async (kbId: string, kbDir: string) => {
            const opened = await real.openKb(kbId, kbDir)
            return opened.ok ? { ...opened, wikiResetPending: true } : opened
          },
        }
      : {}),
    ...(options.failResetOrganizeFailures === true
      ? {
          resetOrganizeFailures: async (): Promise<void> => {
            throw new Error('knowledge-test: reset failed')
          },
        }
      : {}),
    ...(options.wikiResetPending === true
      ? {
          retryPendingWikiReset: async (): Promise<{ readonly ok: false; readonly error: string }> => ({
            ok: false,
            error: 'knowledge-test: wiki reset blocked',
          }),
        }
      : {}),
  }
}

async function createHarness(options: HarnessOptions = {}): Promise<Harness> {
  const root = makeRoot('kb-routes-')
  const profileDir = join(root, 'profile')
  const dshHome = join(root, 'dsh')
  const sourceDir = join(root, 'source')
  mkdirSync(profileDir, { recursive: true })
  mkdirSync(dshHome, { recursive: true })
  mkdirSync(sourceDir, { recursive: true })
  writeFileSync(join(sourceDir, 'alpha.md'), FILE_ALPHA)
  writeFileSync(join(sourceDir, 'beta.md'), FILE_BETA)
  writeSettings(profileDir)

  const realStorage = createKnowledgeStorageClient()
  const storage = makeStorageOverride(realStorage, options)
  const host = createKnowledgeHost({
    profileDir,
    storageOverrideForTest: storage,
    debounceMs: 60_000,
    writeStableMs: 0,
    reconcileIntervalMs: 600_000,
    watchFactory: (() => createFakeWatcher()) as SyncWatchFactory,
  })
  await host.start()
  const kbId = (await host.create({
    name: '季度知识库',
    sourceDir,
    autoOrganize: options.autoOrganize ?? false,
  })).id
  // 重置未完成时 `sync` 会先续做幂等重置并失败（override 恒报 pending）：跳过首轮
  // 同步，让测试观察 `wiki-reset-pending` 的拒绝语义；其余用例仍先 seed 文档。
  if (options.wikiResetPending !== true) await host.sync(kbId)

  const events: RpcEvent[] = []
  const scheduler = createTurnScheduler({
    maxConcurrentTurns: () => 1,
    modelExists: () => true,
    now: () => Date.now(),
  })
  const sessionRoots = new Map<string, string>()
  const sessionToolAllow = new Map<string, readonly string[]>()
  const sessionModels = new Map<string, string>()
  const agentCalls: AgentCall[] = []
  const createAgent = vi.fn(async (createOptions: CreateAgentOptions): Promise<AgentHandle> => {
    const idle = deferred<void>()
    void idle.promise.catch(() => undefined)
    const cancelCauses: AgentCancelCause[] = []
    const agent = {
      id: createOptions.sessionId,
      followup: vi.fn(),
      whenIdle: () => idle.promise,
      cancel: (cause: AgentCancelCause) => {
        cancelCauses.push(cause)
        if (!idle.settled) idle.reject(new Error('agent-canceled'))
      },
    } as unknown as Agent
    const dispose = vi.fn(async () => undefined)
    const handle = { agent, dispose } as unknown as AgentHandle
    await createOptions.setup?.({
      systemPrompt: { context: vi.fn(() => () => undefined) },
    } as never, agent)
    agentCalls.push({
      sessionId: String(createOptions.sessionId),
      idle,
      cancelCauses,
      followup: agent.followup as unknown as ReturnType<typeof vi.fn>,
      dispose,
    })
    return handle
  })
  const organizer = createKnowledgeOrganizer({
    profileDir,
    dshHome,
    host,
    scheduler,
    sessionRoots,
    sessionToolAllow,
    sessionModels,
    attachments: emptyAttachments(),
    createAgent: createAgent as unknown as (options: CreateAgentOptions) => Promise<AgentHandle>,
    releaseSlot: (sessionId: string) => scheduler.release(sessionId),
    now: () => Date.now(),
    timeoutMs: () => 600_000,
    // 生产接线（index.ts）把整理器落盘事件直接桥到本域 websocket。
    onEventCommitted: (eventKbId: string, record) => {
      events.push({ event: 'knowledge/event', kbId: eventKbId, record })
    },
  })
  host.setOrganizerHooks({
    cancelForKb: (id: string) => organizer.cancelForKb(id, 'maintenance'),
    cancelAll: () => organizer.cancelAll(),
  })
  const unregisterHost = setKnowledgeHost(host)
  const unregisterOrganizer = setKnowledgeOrganizer(organizer)

  const nativeReveal = vi.fn(async (_path: string): Promise<void> => undefined)
  const logger = vi.fn()
  const sessionKnowledge = new Map<string, { readonly kbIds: readonly string[]; version: number }>()
  const runtimeCtx = {
    huaanworkTurnScheduler: scheduler,
    huaanworkSessionKnowledge: sessionKnowledge,
  } as unknown as SessionRuntimeContext
  const native: KnowledgeNativeCapability = { revealInFolder: nativeReveal }
  const routeCtx = {
    dshHome,
    profileDir,
    workspaceRoot: { current: join(root, 'workspace') },
    emit: (event: RpcEvent) => events.push(event),
    logger,
    requestRestart: async () => true,
    runtimeCtx,
    ...(options.withNative === false ? {} : { knowledgeNative: native }),
  } as RouteContext

  return {
    root,
    profileDir,
    sourceDir,
    host,
    organizer,
    scheduler,
    routeCtx,
    events,
    nativeReveal,
    agentCalls,
    logger,
    storage,
    kbId,
    attachPush() {
      const offChanged = host.onChanged((summary) => {
        events.push({ event: 'knowledge/changed', knowledgeBase: summary })
      })
      const offEvent = host.onEvent((eventKbId, record) => {
        events.push({ event: 'knowledge/event', kbId: eventKbId, record })
      })
      return () => {
        offChanged()
        offEvent()
      }
    },
    async dispose() {
      unregisterOrganizer()
      unregisterHost()
      await host.dispose()
    },
  }
}

async function callGet<T>(method: string, ctx: RouteContext, params: Record<string, string>): Promise<T> {
  const route = ROUTE_TABLE.find((item) => item.method === method)
  if (!route) throw new Error(`missing route ${method}`)
  return await route.handler({ params: {}, body: undefined, query: new URLSearchParams(params) }, ctx) as T
}

async function callPost<T>(method: string, ctx: RouteContext, body: unknown): Promise<T> {
  const route = ROUTE_TABLE.find((item) => item.method === method)
  if (!route) throw new Error(`missing route ${method}`)
  return await route.handler({ params: {}, body, query: new URLSearchParams() }, ctx) as T
}

function routeKeys(result: unknown): string[] {
  return Object.keys(result as Record<string, unknown>).sort()
}

async function expectRouteError(promise: Promise<unknown>, status: number, code: string): Promise<void> {
  await expect(promise).rejects.toMatchObject({ status, code })
}

function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function waitFor(predicate: () => boolean, label: string, timeoutMs = 2_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (predicate()) return
    await waitMs(10)
  }
  throw new Error(`timed out waiting for ${label}`)
}

function summaryOf(harness: Harness, list: readonly KnowledgeBaseSummary[]): KnowledgeBaseSummary {
  const summary = list.find((item) => item.id === harness.kbId)
  if (summary === undefined) throw new Error('knowledge base summary missing')
  return summary
}

async function writeWikiFixtures(harness: Harness): Promise<{ readonly docId: string }> {
  const docs = await harness.host.listDocs(harness.kbId)
  const alpha = docs.docs.find((doc) => doc.relPath === 'alpha.md')
  if (alpha === undefined) throw new Error('alpha.md was not indexed')
  const wikiRoot = neutralKnowledgeWikiRootPath(harness.profileDir, harness.kbId)
  mkdirSync(join(wikiRoot, 'docs'), { recursive: true })
  mkdirSync(join(wikiRoot, 'topics'), { recursive: true })
  writeFileSync(join(wikiRoot, 'INDEX.md'), '# 索引\n\n- [Alpha](docs/alpha.md)\n')
  writeFileSync(join(wikiRoot, 'docs', `${alpha.docId}.md`), `# Alpha 卡片\n\n文档：${alpha.relPath}\n`)
  writeFileSync(join(wikiRoot, 'topics', 'risk.md'), '# 风控专题\n')
  return { docId: alpha.docId }
}

afterEach(async () => {
  for (const dir of tempDirs.splice(0)) {
    try {
      chmodSync(join(dir, 'source'), 0o700)
    } catch {
      // 已删除或不可 chmod 的夹具目录直接忽略。
    }
    rmSync(dir, { recursive: true, force: true })
  }
})

// ---------------------------------------------------------------------------
// 1. 16 条路由的顶层键集合
// ---------------------------------------------------------------------------

describe('knowledge routes: top-level key sets', () => {
  it('serves all 16 routes with the contract key sets', async () => {
    const harness = await createHarness()
    try {
      const ctx = harness.routeCtx
      const list = await callGet<{ knowledgeBases: KnowledgeBaseSummary[] }>('knowledge.list', ctx, {})
      expect(routeKeys(list)).toEqual(['knowledgeBases'])

      const secondSource = join(harness.root, 'source2')
      mkdirSync(secondSource, { recursive: true })
      const created = await callPost<{ knowledgeBase: { id: string } }>('knowledge.create', ctx, {
        name: '次要库',
        sourceDir: secondSource,
        autoOrganize: false,
      })
      expect(routeKeys(created)).toEqual(['knowledgeBase'])
      await callPost('knowledge.remove', ctx, { id: created.knowledgeBase.id })

      // 与既有库同源属于非法绑定：稳定错误码而不是成功应答。
      await expectRouteError(
        callPost('knowledge.create', ctx, { name: '冲突库', sourceDir: harness.sourceDir }),
        400,
        'invalid-source-dir',
      )

      const update = await callPost<{ knowledgeBase: { id: string } }>('knowledge.update', ctx, {
        id: harness.kbId,
        name: '重命名后的库',
        autoOrganize: false,
      })
      expect(routeKeys(update)).toEqual(['knowledgeBase'])

      const docs = await callGet<{ docs: unknown[]; total: number }>('knowledge.docs', ctx, {
        id: harness.kbId,
      })
      expect(routeKeys(docs)).toEqual(['docs', 'total'])
      expect(docs.total).toBeGreaterThanOrEqual(2)
      expect(docs.docs).toEqual(expect.arrayContaining([
        expect.objectContaining({ relPath: 'alpha.md', parsedPages: null, totalPages: null }),
      ]))

      const sync = await callPost<{ accepted: true }>('knowledge.sync', ctx, { id: harness.kbId })
      expect(routeKeys(sync)).toEqual(['accepted'])
      const rebuild = await callPost<{ accepted: true }>('knowledge.rebuild', ctx, { id: harness.kbId })
      expect(routeKeys(rebuild)).toEqual(['accepted'])

      const eventsResult = await callGet<{ events: unknown[] }>('knowledge.events', ctx, {
        id: harness.kbId,
        filter: 'sync',
      })
      expect(routeKeys(eventsResult)).toEqual(['events'])
      expect(eventsResult.events.length).toBeGreaterThan(0)

      const wiki = await writeWikiFixtures(harness)
      const tree = await callGet<{ nodes: Array<{ displayName: string; relPath: string }> }>(
        'knowledge.wikiTree',
        ctx,
        { id: harness.kbId },
      )
      expect(routeKeys(tree)).toEqual(['nodes'])

      const wikiFile = await callGet<Record<string, unknown>>('knowledge.wikiFile', ctx, {
        id: harness.kbId,
        path: 'INDEX.md',
      })
      expect(routeKeys(wikiFile)).toEqual(['body', 'sourceUnavailable', 'title', 'wikiSha256'])

      const chunk = await callGet<Record<string, unknown>>('knowledge.chunk', ctx, {
        id: harness.kbId,
        docId: wiki.docId,
        ordinal: '0',
      })
      expect(routeKeys(chunk)).toEqual([
        'chunks',
        'docId',
        'extractConfigHash',
        'kbId',
        'kbName',
        'relPath',
        'sha256',
        'sourceUnavailable',
        'stale',
        'status',
        'targetOrdinal',
      ])

      const reveal = await callPost<{ ok: true }>('knowledge.reveal', ctx, {
        kbId: harness.kbId,
        docId: wiki.docId,
      })
      expect(routeKeys(reveal)).toEqual(['ok'])
      expect(harness.nativeReveal).toHaveBeenCalledTimes(1)

      const sessionGet = await callGet<Record<string, unknown>>('session.knowledge.get', ctx, {
        sessionId: 'session-keys',
      })
      expect(routeKeys(sessionGet)).toEqual(['citations', 'kbIds', 'version'])
      const sessionSet = await callPost<Record<string, unknown>>('session.knowledge.set', ctx, {
        sessionId: 'session-keys',
        kbIds: [harness.kbId],
      })
      expect(routeKeys(sessionSet)).toEqual(['kbIds', 'version'])

      // organize 立即返回（agent 仍在运行），随后取消。
      const organize = await callPost<{ accepted: true; id: string }>('knowledge.organize', ctx, {
        id: harness.kbId,
      })
      expect(routeKeys(organize)).toEqual(['accepted', 'id'])
      await waitFor(() => harness.agentCalls.length === 1, 'organizer agent creation')
      const cancel = await callPost<{ accepted: true; id: string }>('knowledge.organizeCancel', ctx, {
        id: harness.kbId,
      })
      expect(routeKeys(cancel)).toEqual(['accepted', 'id'])

      const removed = await callPost<{ removed: true }>('knowledge.remove', ctx, { id: harness.kbId })
      expect(routeKeys(removed)).toEqual(['removed'])
    } finally {
      await harness.dispose()
    }
  })

  it('rejects unknown event filters and invalid docs filters with 400', async () => {
    const harness = await createHarness()
    try {
      await expectRouteError(
        callGet('knowledge.events', harness.routeCtx, { id: harness.kbId, filter: 'bogus' }),
        400,
        'bad-request',
      )
      for (const filter of ['all', 'alerts', 'organize', 'sync']) {
        const result = await callGet<{ events: unknown[] }>('knowledge.events', harness.routeCtx, {
          id: harness.kbId,
          filter,
        })
        expect(Array.isArray(result.events)).toBe(true)
      }
      await expectRouteError(
        callGet('knowledge.docs', harness.routeCtx, { id: harness.kbId, status: 'bogus' }),
        400,
        'bad-request',
      )
      await expectRouteError(
        callGet('knowledge.docs', harness.routeCtx, { id: harness.kbId, organizeState: 'bogus' }),
        400,
        'bad-request',
      )
    } finally {
      await harness.dispose()
    }
  })
})

// ---------------------------------------------------------------------------
// 2. chunk 四分支
// ---------------------------------------------------------------------------

describe('knowledge.chunk four structured branches', () => {
  it('returns ok / version-mismatch / chunk-missing / kb-removed without HTTP errors', async () => {
    const harness = await createHarness()
    try {
      const docs = await harness.host.listDocs(harness.kbId)
      const alpha = docs.docs.find((doc) => doc.relPath === 'alpha.md')
      expect(alpha).toBeDefined()
      if (alpha === undefined) return

      const ok = await callGet<{ status: string; chunks: unknown[]; kbName: string }>(
        'knowledge.chunk',
        harness.routeCtx,
        { id: harness.kbId, docId: alpha.docId, ordinal: '0', window: '1' },
      )
      expect(ok.status).toBe('ok')
      expect(ok.kbName).toBe('季度知识库')
      expect(ok.chunks.length).toBeGreaterThan(0)

      const mismatch = await callGet<{ status: string; currentSha256?: string }>(
        'knowledge.chunk',
        harness.routeCtx,
        { id: harness.kbId, docId: alpha.docId, ordinal: '0', expectedSha256: 'deadbeef' },
      )
      expect(mismatch.status).toBe('version-mismatch')
      expect(mismatch.currentSha256).toBe(alpha.sha256)

      const configMismatch = await callGet<{ status: string; currentExtractConfigHash?: string }>(
        'knowledge.chunk',
        harness.routeCtx,
        {
          id: harness.kbId,
          docId: alpha.docId,
          ordinal: '0',
          expectedSha256: alpha.sha256,
          expectedExtractConfigHash: 'cfg-wrong',
        },
      )
      expect(configMismatch.status).toBe('version-mismatch')
      expect(configMismatch.currentExtractConfigHash).toBe(alpha.extractConfigHash)
      expect(configMismatch.currentExtractConfigHash).not.toBe('cfg-wrong')

      // 正向：同 sha + 正确 cfg 必须 ok。缺这条时「透传了但取错源字段」（如把 expectedSha256
      // 当 cfg 传下去）会因 cfg≠sha 恒 mismatch 而存活。
      const configMatch = await callGet<{ status: string; chunks: unknown[] }>(
        'knowledge.chunk',
        harness.routeCtx,
        {
          id: harness.kbId,
          docId: alpha.docId,
          ordinal: '0',
          expectedSha256: alpha.sha256,
          expectedExtractConfigHash: alpha.extractConfigHash,
        },
      )
      expect(configMatch.status).toBe('ok')
      expect(configMatch.chunks.length).toBeGreaterThan(0)

      const missing = await callGet<{ status: string }>('knowledge.chunk', harness.routeCtx, {
        id: harness.kbId,
        docId: alpha.docId,
        ordinal: '99',
      })
      expect(missing.status).toBe('chunk-missing')

      const removed = await callGet<{ status: string }>('knowledge.chunk', harness.routeCtx, {
        id: 'missing-kb',
        docId: alpha.docId,
        ordinal: '0',
      })
      expect(removed.status).toBe('kb-removed')
    } finally {
      await harness.dispose()
    }
  })
})

// ---------------------------------------------------------------------------
// 3. organize 非阻塞与 organizeCancel
// ---------------------------------------------------------------------------

describe('knowledge.organize non-blocking facade', () => {
  it('returns while the organizer agent is still running and never opens a second batch after cancel', async () => {
    const harness = await createHarness()
    try {
      const ctx = harness.routeCtx
      // 先让一个手动批次进入在途（agent 永不结束），随后的 organize 请求停在 waitForKbSlotIdle。
      // 该库 `autoOrganize: false`：自动评估不开批，手动入口才是本用例的合法触发器。
      void harness.organizer.triggerManual(harness.kbId)
      await waitFor(() => harness.agentCalls.length === 1, 'in-flight batch')
      const firstAgent = harness.agentCalls[0]!
      expect(firstAgent.idle.settled).toBe(false)
      const organizingSummary = harness.host.get(harness.kbId)
      expect(organizingSummary?.phase).toBe('organizing')
      // M-1 裁定：整理中不产出批次分母字段，进度由 `phase === 'organizing'` 与 `pendingOrganizeDocs` 承载。
      expect('organizeProgress' in (organizingSummary ?? {})).toBe(false)

      const organize = await callPost<{ accepted: true; id: string }>('knowledge.organize', ctx, {
        id: harness.kbId,
      })
      expect(organize.accepted).toBe(true)
      // agent 仍在运行，HTTP 已经返回。
      expect(firstAgent.idle.settled).toBe(false)
      expect(harness.agentCalls.length).toBe(1)

      const startedAt = Date.now()
      const cancel = await callPost<{ accepted: true; id: string }>('knowledge.organizeCancel', ctx, {
        id: harness.kbId,
      })
      expect(cancel).toMatchObject({ accepted: true, id: harness.kbId })
      expect(Date.now() - startedAt).toBeLessThan(2_000)
      // 取消结算了在途 agent，但没有开出新批次。
      expect(firstAgent.idle.settled).toBe(true)
      expect(harness.agentCalls.length).toBe(1)
      // 整理器落盘事件经生产接线推给客户端。
      const organizeKinds = harness.events
        .filter((event) => event.event === 'knowledge/event')
        .map((event) => (event as { record: { kind: KnowledgeEventKind } }).record.kind)
      expect(organizeKinds).toContain('organize_cancelled')

      // `user-stop` 闩挡住自动重启：再评估也不创建 agent。
      await harness.organizer.scheduleEvaluate()
      await waitMs(30)
      expect(harness.agentCalls.length).toBe(1)
      expect(harness.host.get(harness.kbId)?.phase).not.toBe('organizing')
    } finally {
      await harness.dispose()
    }
  })

  it('returns 200 immediately and routes background failures to the logger without unhandled rejection', async () => {
    const harness = await createHarness({ failResetOrganizeFailures: true })
    try {
      const result = await callPost<{ accepted: true; id: string }>('knowledge.organize', harness.routeCtx, {
        id: harness.kbId,
        retryFailed: true,
      })
      expect(result).toEqual({ accepted: true, id: harness.kbId })
      await waitFor(() => harness.logger.mock.calls.length > 0, 'background failure log')
      expect(String(harness.logger.mock.calls[0]?.[0])).toContain('knowledge.organize background failed')
      expect(harness.agentCalls.length).toBe(0)
    } finally {
      await harness.dispose()
    }
  })

  it('rejects organize for an unknown knowledge base with 404', async () => {
    const harness = await createHarness()
    try {
      await expectRouteError(
        callPost('knowledge.organize', harness.routeCtx, { id: 'missing-kb' }),
        404,
        'knowledge-base-not-found',
      )
      await expectRouteError(
        callPost('knowledge.organizeCancel', harness.routeCtx, { id: 'missing-kb' }),
        404,
        'knowledge-base-not-found',
      )
    } finally {
      await harness.dispose()
    }
  })
})

// ---------------------------------------------------------------------------
// 4. wikiTree / wikiFile
// ---------------------------------------------------------------------------

describe('knowledge wiki tree and file', () => {
  it('maps docs/<docId>.md to the document relPath and refuses symlinked entries', async () => {
    const harness = await createHarness()
    try {
      const { docId } = await writeWikiFixtures(harness)
      const wikiRoot = neutralKnowledgeWikiRootPath(harness.profileDir, harness.kbId)
      symlinkSync(join(harness.sourceDir, 'alpha.md'), join(wikiRoot, 'linked.md'))

      const tree = await callGet<{ nodes: Array<{
        name: string
        displayName: string
        relPath: string
        isDir: boolean
        children?: Array<{ displayName: string; relPath: string }>
      }> }>('knowledge.wikiTree', harness.routeCtx, { id: harness.kbId })

      const names = tree.nodes.map((node) => node.relPath)
      expect(names).toEqual(['INDEX.md', 'docs', 'topics'])
      expect(names).not.toContain('linked.md')
      const docsDir = tree.nodes.find((node) => node.relPath === 'docs')
      expect(docsDir?.children?.[0]?.displayName).toBe('alpha.md')
      expect(docsDir?.children?.[0]?.displayName).not.toContain(docId)
      expect(docsDir?.children?.[0]?.relPath).toBe(`docs/${docId}.md`)
    } finally {
      await harness.dispose()
    }
  })

  it('refuses the tree while wiki reset is pending', async () => {
    const harness = await createHarness({ wikiResetPending: true })
    try {
      // 旧卡片仍在盘上，但幂等重置未完成：读取必须被拒绝，不能暴露失配旧内容。
      const wikiRoot = neutralKnowledgeWikiRootPath(harness.profileDir, harness.kbId)
      mkdirSync(join(wikiRoot, 'docs'), { recursive: true })
      writeFileSync(join(wikiRoot, 'INDEX.md'), '# 旧索引\n')
      expect(harness.host.get(harness.kbId)?.phase).toBe('wiki-reset-pending')
      await expectRouteError(
        callGet('knowledge.wikiTree', harness.routeCtx, { id: harness.kbId }),
        409,
        'wiki-reset-pending',
      )
      await expectRouteError(
        callGet('knowledge.wikiFile', harness.routeCtx, { id: harness.kbId, path: 'INDEX.md' }),
        409,
        'wiki-reset-pending',
      )
    } finally {
      await harness.dispose()
    }
  })

  it('returns versionMismatch with the current hash, and stable kb-removed / file-missing codes', async () => {
    const harness = await createHarness()
    try {
      await writeWikiFixtures(harness)
      const fresh = await callGet<{ wikiSha256: string }>('knowledge.wikiFile', harness.routeCtx, {
        id: harness.kbId,
        path: 'INDEX.md',
      })
      expect(fresh.wikiSha256).toMatch(/^[0-9a-f]{64}$/u)

      const mismatch = await callGet<Record<string, unknown>>('knowledge.wikiFile', harness.routeCtx, {
        id: harness.kbId,
        path: 'INDEX.md',
        expectedSha256: 'deadbeef',
      })
      expect(mismatch.versionMismatch).toBe(true)
      expect(mismatch.wikiSha256).toBe(fresh.wikiSha256)
      expect(mismatch.body).toBeUndefined()

      await expectRouteError(
        callGet('knowledge.wikiFile', harness.routeCtx, { id: harness.kbId, path: 'missing.md' }),
        404,
        'file-missing',
      )
      await expectRouteError(
        callGet('knowledge.wikiFile', harness.routeCtx, { id: 'missing-kb', path: 'INDEX.md' }),
        404,
        'kb-removed',
      )
      await expectRouteError(
        callGet('knowledge.wikiFile', harness.routeCtx, { id: harness.kbId, path: '../escape.md' }),
        400,
        'path-invalid',
      )
    } finally {
      await harness.dispose()
    }
  })
})

// ---------------------------------------------------------------------------
// 5. reveal 边界
// ---------------------------------------------------------------------------

describe('knowledge.reveal', () => {
  it('resolves docId through the storage getDoc op and refuses escaping paths without revealing', async () => {
    const harness = await createHarness()
    try {
      const docs = await harness.host.listDocs(harness.kbId)
      const alpha = docs.docs.find((doc) => doc.relPath === 'alpha.md')
      expect(alpha).toBeDefined()
      if (alpha === undefined) return

      // 源目录内真实存在、但经符号链接指向库外的文件：realpath 越界必须拒绝。
      const outside = join(harness.root, 'outside.md')
      writeFileSync(outside, 'secret')
      symlinkSync(outside, join(harness.sourceDir, 'leak.md'))

      const ok = await callPost<{ ok: true }>('knowledge.reveal', harness.routeCtx, {
        kbId: harness.kbId,
        docId: alpha.docId,
      })
      expect(ok.ok).toBe(true)
      expect(harness.nativeReveal).toHaveBeenCalledTimes(1)

      await expectRouteError(
        callPost('knowledge.reveal', harness.routeCtx, {
          kbId: harness.kbId,
          relPath: 'leak.md',
        }),
        400,
        'path-invalid',
      )
      await expectRouteError(
        callPost('knowledge.reveal', harness.routeCtx, {
          kbId: harness.kbId,
          docId: alpha.docId,
          relPath: 'alpha.md',
        }),
        400,
        'bad-request',
      )
      await expectRouteError(
        callPost('knowledge.reveal', harness.routeCtx, {
          kbId: harness.kbId,
          docId: 'missing-doc',
        }),
        404,
        'file-missing',
      )
      await expectRouteError(
        callPost('knowledge.reveal', harness.routeCtx, { kbId: 'missing-kb', docId: alpha.docId }),
        404,
        'kb-removed',
      )
      expect(harness.nativeReveal).toHaveBeenCalledTimes(1)
    } finally {
      await harness.dispose()
    }
  })

  it('reveals the registered source directory when both docId and relPath are omitted, while keeping empty-string and directory relPath rejected', async () => {
    const harness = await createHarness()
    try {
      const ok = await callPost<{ ok: true }>('knowledge.reveal', harness.routeCtx, {
        kbId: harness.kbId,
      })
      expect(ok.ok).toBe(true)
      expect(harness.nativeReveal).toHaveBeenCalledTimes(1)
      expect(harness.nativeReveal).toHaveBeenLastCalledWith(realpathSync(harness.sourceDir))

      // 显式空串不得静默回落到根目录定位；显式 relPath 仍只接受库内普通文件。
      await expectRouteError(
        callPost('knowledge.reveal', harness.routeCtx, { kbId: harness.kbId, docId: '' }),
        400,
        'bad-request',
      )
      await expectRouteError(
        callPost('knowledge.reveal', harness.routeCtx, { kbId: harness.kbId, relPath: '' }),
        400,
        'bad-request',
      )
      await expectRouteError(
        callPost('knowledge.reveal', harness.routeCtx, { kbId: harness.kbId, relPath: '.' }),
        404,
        'file-missing',
      )
      await expectRouteError(
        callPost('knowledge.reveal', harness.routeCtx, { kbId: 'missing-kb' }),
        404,
        'kb-removed',
      )

      // 源目录消失后，根目录定位按 source-unavailable 拒绝，不触达原生能力。
      rmSync(harness.sourceDir, { recursive: true, force: true })
      await expectRouteError(
        callPost('knowledge.reveal', harness.routeCtx, { kbId: harness.kbId }),
        404,
        'source-unavailable',
      )
      expect(harness.nativeReveal).toHaveBeenCalledTimes(1)
    } finally {
      await harness.dispose()
    }
  })

  it('reports 503 when the native capability is not wired', async () => {
    const harness = await createHarness({ withNative: false })
    try {
      const docs = await harness.host.listDocs(harness.kbId)
      const alpha = docs.docs[0]
      expect(alpha).toBeDefined()
      if (alpha === undefined) return
      await expectRouteError(
        callPost('knowledge.reveal', harness.routeCtx, { kbId: harness.kbId, docId: alpha.docId }),
        503,
        'knowledge-native-unavailable',
      )
      await expectRouteError(
        callPost('knowledge.reveal', harness.routeCtx, { kbId: harness.kbId }),
        503,
        'knowledge-native-unavailable',
      )
    } finally {
      await harness.dispose()
    }
  })
})

// ---------------------------------------------------------------------------
// 6. session.knowledge 与 changed / event 推送
// ---------------------------------------------------------------------------

describe('session knowledge mounts and knowledge push events', () => {
  it('keeps a monotonic version across set and clear, and pins the cleared mount as empty', async () => {
    const harness = await createHarness()
    try {
      const holder = (harness.routeCtx.runtimeCtx as unknown as {
        huaanworkSessionKnowledge: Map<string, { kbIds: readonly string[]; version: number }>
      }).huaanworkSessionKnowledge

      const first = await callPost<{ kbIds: string[]; version: number }>('session.knowledge.set', harness.routeCtx, {
        sessionId: 'session-a',
        kbIds: [harness.kbId, harness.kbId],
      })
      expect(first.kbIds).toEqual([harness.kbId])
      expect(first.version).toBe(1)

      const cleared = await callPost<{ kbIds: string[]; version: number }>('session.knowledge.set', harness.routeCtx, {
        sessionId: 'session-a',
        kbIds: [],
      })
      expect(cleared.kbIds).toEqual([])
      expect(cleared.version).toBe(2)
      // 清空保留空条目而不是删键：写回闸门看到的版本不会回退到 1。
      expect(holder.get('session-a')).toMatchObject({ kbIds: [], version: 2 })

      const restored = await callPost<{ version: number }>('session.knowledge.set', harness.routeCtx, {
        sessionId: 'session-a',
        kbIds: [harness.kbId],
      })
      expect(restored.version).toBe(3)

      const read = await callGet<{ kbIds: string[]; citations: unknown[]; version: number }>(
        'session.knowledge.get',
        harness.routeCtx,
        { sessionId: 'session-a' },
      )
      expect(read.kbIds).toEqual([harness.kbId])
      expect(read.citations).toEqual([])
      expect(read.version).toBe(3)

      await expectRouteError(
        callPost('session.knowledge.set', harness.routeCtx, { sessionId: 'session-a', kbIds: ['missing-kb'] }),
        400,
        'knowledge-base-not-found',
      )
    } finally {
      await harness.dispose()
    }
  })

  it('serializes overlapping session.knowledge.set calls into consecutive versions with the last set winning', async () => {
    const harness = await createHarness()
    try {
      const otherSource = join(harness.root, 'source-b')
      mkdirSync(otherSource, { recursive: true })
      writeFileSync(join(otherSource, 'gamma.md'), '# Gamma\n')
      const other = await harness.host.create({ name: '第二知识库', sourceDir: otherSource, autoOrganize: false })
      const holder = (harness.routeCtx.runtimeCtx as unknown as {
        huaanworkSessionKnowledge: Map<string, { kbIds: readonly string[]; version: number }>
      }).huaanworkSessionKnowledge

      // 两个重叠请求：版本读取与落盘同在一个 per-session 许可里，绝不读到同一个旧版本。
      const [first, second] = await Promise.all([
        callPost<{ kbIds: string[]; version: number }>('session.knowledge.set', harness.routeCtx, {
          sessionId: 'session-race',
          kbIds: [harness.kbId],
        }),
        callPost<{ kbIds: string[]; version: number }>('session.knowledge.set', harness.routeCtx, {
          sessionId: 'session-race',
          kbIds: [other.id],
        }),
      ])
      expect([first.version, second.version]).toEqual([1, 2])
      expect(first.kbIds).toEqual([harness.kbId])
      expect(second.kbIds).toEqual([other.id])
      // 内存镜像落在最后一次 set 上，版本与返回值一致。
      expect(holder.get('session-race')).toMatchObject({ kbIds: [other.id], version: 2 })
      const read = await callGet<{ kbIds: string[]; version: number }>('session.knowledge.get', harness.routeCtx, {
        sessionId: 'session-race',
      })
      expect(read.kbIds).toEqual([other.id])
      expect(read.version).toBe(2)
      // 串行化不改变校验语义：未知库仍 400。
      await expectRouteError(
        callPost('session.knowledge.set', harness.routeCtx, { sessionId: 'session-race', kbIds: ['missing-kb'] }),
        400,
        'knowledge-base-not-found',
      )
      expect(holder.get('session-race')).toMatchObject({ kbIds: [other.id], version: 2 })
    } finally {
      await harness.dispose()
    }
  })

  it('emits one coalesced knowledge/changed frame per knowledge base and no sessionId', async () => {
    const harness = await createHarness()
    try {
      const detachPush = harness.attachPush()
      const frames: KnowledgeBaseSummary[] = []
      const unsubscribe = harness.host.onChanged((summary) => frames.push(summary))
      try {
        await harness.host.resetOrganizeFailures(harness.kbId)
        await harness.host.resetOrganizeFailures(harness.kbId)
        // 一批多个文件同步：提交点只应合并出一帧最新摘要。
        writeFileSync(join(harness.sourceDir, 'alpha.md'), `${FILE_ALPHA}\n变更 A\n`)
        writeFileSync(join(harness.sourceDir, 'beta.md'), `${FILE_BETA}\n变更 B\n`)
        await harness.host.sync(harness.kbId)
        await waitFor(() => frames.length > 0, 'coalesced changed frame')
        await waitMs(60)
        expect(frames).toHaveLength(1)
        expect(frames[0]?.id).toBe(harness.kbId)
        const emitted = harness.events.filter((event) => event.event === 'knowledge/changed')
        expect(emitted).toHaveLength(1)
        expect(Object.keys(emitted[0] ?? {})).not.toContain('sessionId')
      } finally {
        unsubscribe()
        detachPush()
      }
    } finally {
      await harness.dispose()
    }
  })

  it('emits knowledge/event for each committed organize/sync event without sessionId', async () => {
    const harness = await createHarness()
    const detachPush = harness.attachPush()
    try {
      // 首轮同步已由夹具完成：改一个源文件制造本次对账的真实变更，
      // 才会写入并推送 `sync_completed`（零变更不产生该事件）。
      writeFileSync(join(harness.sourceDir, 'alpha.md'), `${FILE_ALPHA}\n追加一行\n`)
      await callPost('knowledge.sync', harness.routeCtx, { id: harness.kbId })
      const emitted = harness.events.filter((event) => event.event === 'knowledge/event')
      expect(emitted.length).toBeGreaterThan(0)
      const kinds = emitted.map((event) => (event as { record: { kind: KnowledgeEventKind } }).record.kind)
      expect(kinds).toContain('sync_completed')
      for (const event of emitted) expect(Object.keys(event)).not.toContain('sessionId')
    } finally {
      detachPush()
      await harness.dispose()
    }
  })
})

// ---------------------------------------------------------------------------
// 7. 相位派生：quarantined-errors 只覆 watching
// ---------------------------------------------------------------------------

describe('list phase derivation', () => {
  it('derives quarantined-errors only from the idle watching phase', async () => {
    const harness = await createHarness()
    try {
      const docs = await harness.host.listDocs(harness.kbId)
      const beta = docs.docs.find((doc) => doc.relPath === 'beta.md')
      expect(beta).toBeDefined()
      if (beta === undefined) return

      const watching = summaryOf(harness, await harness.host.list())
      expect(watching.phase).toBe('watching')

      // 让该库出现 quarantined-errors 文档（3 次失败计次）。
      for (let attempt = 0; attempt < 3; attempt += 1) {
        await harness.host.recordOrganizeFailure(harness.kbId, beta.docId, beta.sha256, 'boom', Date.now())
      }
      const quarantined = summaryOf(harness, await harness.host.list())
      expect(quarantined.stats.failedOrganizeDocs).toBe(1)
      expect(quarantined.phase).toBe('quarantined-errors')

      // source-unavailable 底座相位不被覆写（先于暂停验证，pause 优先于 unavailable）。
      chmodSync(harness.sourceDir, 0o000)
      await harness.host.sync(harness.kbId)
      const unavailable = summaryOf(harness, await harness.host.list())
      expect(unavailable.phase).toBe('source-unavailable')

      // watch-paused 底座相位同样不被覆写：恢复读权限后暂停监听，失败文档仍在。
      chmodSync(harness.sourceDir, 0o700)
      await harness.host.sync(harness.kbId)
      await harness.host.update(harness.kbId, { watchPaused: true })
      const paused = summaryOf(harness, await harness.host.list())
      expect(paused.phase).toBe('watch-paused')
      expect(paused.stats.failedOrganizeDocs).toBe(1)
    } finally {
      await harness.dispose()
    }
  })

  it('omits progress fields while idle', async () => {
    const harness = await createHarness()
    try {
      const summary = summaryOf(harness, await harness.host.list())
      expect(summary.syncingProgress).toBeUndefined()
      expect('organizeProgress' in summary).toBe(false)
    } finally {
      await harness.dispose()
    }
  })
})
