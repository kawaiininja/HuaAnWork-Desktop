/**
 * M1-3 Task 9: M1 无头组合回路（真实 Host + Storage/Extraction Worker + 整理器 + 会话挂载 + 引用 + 路由）。
 *
 * 规格依据：`docs/superpowers/specs/2026-11-24-knowledge-base-design.md` §7 / §9 / §11.1。
 *
 * 本文件只验证跨层行为；低层语义已由既有规格逐字覆盖，此处不重复其夹具：
 * - 路由键集 / chunk 四分支 / wikiTree 符号链接：`knowledge-routes.spec.ts`；
 * - `user-stop` 闩与手动代际：`knowledge-organizer.spec.ts`；
 * - 重绑 / 重建崩溃恢复 / D-3 通知：`knowledge-lifecycle.spec.ts`；
 * - 四工具冻结集与删库跳过：`knowledge-query-tools.spec.ts`；
 * - 五类血缘与 `@slug` / `@legacy` 派发：`knowledge-lineage-execution.spec.ts`；
 * - checkpoint / 诊断排除：`knowledge-events.spec.ts`。
 *
 * 组合点：
 * 1. 中文 PDF、OOXML、Markdown 同库索引 → FTS 命中 → 自动整理落 `wiki/docs/<docId>.md`；
 * 2. 空标签经 `session.knowledge.set` 挂两库，`@slug` / `@legacy` 子会话执行 `kb_search`，
 *    `knowledge/citation` 推送，重开历史经 `pruneOrphanSessionKnowledge` 回填挂载与引用；
 * 3. 改源文档重索引后旧引用的 `knowledge.chunk` 得到 `version-mismatch`，落盘摘录仍在；
 * 4. 暂停监听并排空句柄后移动源目录重绑，未变文档的 `doc_id` 与 wiki 卡片保持；
 * 5. 重建覆盖提取阶段与写库阶段崩溃后恢复；删库不动 sourceDir 字节、会话解绑、
 *    在途 `kb_search` 跳过、定向读 `knowledge-base-removed`；
 * 6. 同步与整理提交后各推合并后的单帧 `knowledge/changed` 与 `knowledge/event`；
 * 7. `wikiTree` 可读名、`wiki-reset-pending` 拒绝、`wikiFile` 指纹、`reveal` 边界；
 * 8. `organize({ docId | retryFailed })` 清计次排期、`organizeCancel` 后签名不变不重开、
 *    `knowledge.update` `autoOrganize` false→true 在 `watchPaused` 下也排期。
 */
import { createHash } from 'node:crypto'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { Agent, AgentCancelCause, AgentHandle, CreateAgentOptions } from '@deepseek-ai/dsh-agent'

import type { RpcEvent } from '../../src/client-huaanwork/rpc-types.ts'
import {
  attachAgentTools,
  emptyAttachments,
  type AttachmentMaps,
} from '../../src/huaanwork-guardrails/agent-attachments.ts'
import {
  registerChildSession,
  resetChildSessionRegistry,
} from '../../src/huaanwork-host/child-sessions.ts'
import { sampleFrozenTurnKnowledge } from '../../src/huaanwork-host/knowledge/claimed-hook.ts'
import { createExtractionPool, type ExtractionPool } from '../../src/huaanwork-host/knowledge/extraction-pool.ts'
import type { ChildTurnKnowledge, FrozenTurnKnowledge } from '../../src/huaanwork-host/knowledge/freeze.ts'
import {
  createKnowledgeHost,
  type CreateKnowledgeHostOptions,
  type KnowledgeHost,
} from '../../src/huaanwork-host/knowledge/host.ts'
import { setKnowledgeHost } from '../../src/huaanwork-host/knowledge/host-ref.ts'
import {
  createKnowledgeOrganizer,
  type KnowledgeOrganizer,
} from '../../src/huaanwork-host/knowledge/organizer.ts'
import { setKnowledgeOrganizer } from '../../src/huaanwork-host/knowledge/organizer-ref.ts'
import { registerKnowledgeOrgTools } from '../../src/huaanwork-host/knowledge/org-tools.ts'
import { registerKnowledgeQueryTools } from '../../src/huaanwork-host/knowledge/query-tools.ts'
import { KB_QUERY_TOOLS } from '../../src/huaanwork-host/knowledge/tool-names.ts'
import { kbIdFromOrganizeSessionId } from '../../src/huaanwork-host/knowledge/session-ids.ts'
import {
  pruneDeletedKbFromSessions,
  pruneOrphanSessionKnowledge,
  readSessionCitations,
  SESSION_KNOWLEDGE_FILE,
  type KnowledgeChunkCitation,
  type SessionKnowledgeMount,
} from '../../src/huaanwork-host/knowledge/session-store.ts'
import {
  createKnowledgeStorageClient,
  type KnowledgeStorageClient,
} from '../../src/huaanwork-host/knowledge/storage-client.ts'
import type { SyncWatchFactory, SyncWatcherHandle } from '../../src/huaanwork-host/knowledge/sync-engine.ts'
import type { KnowledgeEventKind } from '../../src/huaanwork-host/knowledge/types.ts'
import { ROUTE_TABLE, type RouteContext } from '../../src/huaanwork-host/routes.ts'
import type { SessionRuntimeContext } from '../../src/huaanwork-host/sessions.ts'
import { createTurnAnchorStore, type TurnAnchorStore } from '../../src/huaanwork-host/turn-anchors.ts'
import { createTurnScheduler, type TurnScheduler } from '../../src/huaanwork-host/turn-scheduler.ts'
import { neutralKnowledgeWikiRootPath } from '../../src/huaanwork-host/workspace-state.ts'
import type { KnowledgeNativeCapability } from '../../src/runtime.ts'
import {
  buildMinimalChineseCidPdf,
  buildMinimalDocx,
} from '../fixtures/knowledge/generators.ts'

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
const sourceDirsToRestore: string[] = []

function makeRoot(prefix: string): string {
  // 重绑/移除断言要求源目录与注册表一致：根目录先取 realpath（macOS `/var` → `/private/var`）。
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)))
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

const FILE_NOTES = '# 组织章程\n\n季度复盘由风控委员会负责。\n'
const FILE_PLAN = '# 年度计划\n\n季度复盘在四月启动。\n'
const PDF_TEXT_HINT = '基金销售适当性'
const DOCX_TEXT = '产品合规说明书：供应商年度审计与准入流程'

interface ToolDefinition {
  readonly name: string
  execute(
    args: Record<string, unknown>,
    exec: { readonly agent?: { readonly id?: string; readonly session?: { readonly id?: string } }; readonly callId?: string },
  ): Promise<{ readonly text: string }>
}

interface AgentCall {
  readonly sessionId: string
  readonly kbId: string | undefined
  readonly idle: Deferred<void>
  readonly cancelCauses: AgentCancelCause[]
  readonly followup: ReturnType<typeof vi.fn>
  readonly dispose: ReturnType<typeof vi.fn>
}

interface ScriptedBatch {
  readonly kbId: string
  readonly docIds: readonly string[]
}

interface Harness {
  readonly root: string
  readonly profileDir: string
  readonly dshHome: string
  readonly sourceDir: string
  readonly secondSourceDir: string
  readonly movedSourceDir: string
  readonly host: KnowledgeHost
  readonly organizer: KnowledgeOrganizer
  readonly scheduler: TurnScheduler
  readonly routeCtx: RouteContext
  readonly events: RpcEvent[]
  readonly nativeReveal: ReturnType<typeof vi.fn>
  readonly agentCalls: AgentCall[]
  readonly scriptedErrors: unknown[]
  readonly batches: ScriptedBatch[]
  readonly logger: (message: string) => void
  readonly storage: KnowledgeStorageClient
  readonly attachments: AttachmentMaps
  readonly frozenTurnKb: Map<string, FrozenTurnKnowledge>
  readonly childTurnKnowledge: Map<string, ChildTurnKnowledge>
  readonly sessionKnowledge: Map<string, SessionKnowledgeMount>
  readonly anchors: TurnAnchorStore
  readonly tools: Map<string, ToolDefinition>
  readonly kbId: string
  readonly secondKbId: string
  wikiRoot(kbId: string): string
  dispose(): Promise<void>
}

interface HarnessOptions {
  readonly autoOrganize?: boolean
  /** 整理槽脚本：`hang` 表示 agent 永不结束（取消用例），缺省 `complete` 写卡片并标记。 */
  readonly followupMode?: (kbId: string, callIndex: number) => 'complete' | 'hang'
  readonly wikiResetPending?: boolean
  readonly hostOptions?: Partial<Omit<CreateKnowledgeHostOptions, 'profileDir'>>
}

function makeStorageOverride(
  real: KnowledgeStorageClient,
  options: HarnessOptions,
): KnowledgeStorageClient {
  if (options.wikiResetPending !== true) return real
  // 复用既有意图：openKb 恒报 reset 未完成、重试恒失败，让 `sync` 停在 `wiki-reset-pending`。
  return {
    ...real,
    openKb: async (kbId: string, kbDir: string) => {
      const opened = await real.openKb(kbId, kbDir)
      return opened.ok ? { ...opened, wikiResetPending: true } : opened
    },
    retryPendingWikiReset: async (): Promise<{ readonly ok: false; readonly error: string }> => ({
      ok: false,
      error: 'knowledge-test: wiki reset blocked',
    }),
  }
}

afterEach(async () => {
  resetChildSessionRegistry()
  vi.restoreAllMocks()
  for (const dir of sourceDirsToRestore.splice(0)) {
    try {
      chmodSync(dir, 0o700)
    } catch {
      // 目录已删除或不可 chmod 的夹具直接忽略。
    }
  }
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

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

async function expectRouteError(promise: Promise<unknown>, status: number, code: string): Promise<void> {
  await expect(promise).rejects.toMatchObject({ status, code })
}

function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function waitFor(predicate: () => boolean, label: string, timeoutMs = 5_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (predicate()) return
    await waitMs(10)
  }
  throw new Error(`timed out waiting for ${label}`)
}

function hashSourceDir(dir: string): string {
  const hash = createHash('sha256')
  for (const name of readdirSync(dir).sort()) {
    hash.update(name)
    hash.update(readFileSync(join(dir, name)))
  }
  return hash.digest('hex')
}

async function runTool(
  h: Harness,
  name: string,
  args: Record<string, unknown>,
  sessionId: string,
): Promise<Record<string, unknown>> {
  const tool = h.tools.get(name)
  if (tool === undefined) throw new Error(`tool ${name} is not registered`)
  const result = await tool.execute(args, {
    agent: { id: sessionId, session: { id: sessionId } },
    callId: `call-${name}`,
  })
  return JSON.parse(result.text) as Record<string, unknown>
}

/** 脚本化整理 agent：读冻结快照 → 落 `wiki/docs/<docId>.md` → `kb_org_mark_organized`。 */
async function completeOrganizeBatch(h: Harness, sessionId: string): Promise<void> {
  const kbId = kbIdFromOrganizeSessionId(sessionId)
  if (kbId === undefined) throw new Error(`not an organize session: ${sessionId}`)
  const delta = await runTool(h, 'kb_org_get_delta', {}, sessionId)
  const docs = (delta['docs'] ?? []) as Array<{ readonly docId: string; readonly relPath: string }>
  const docsDir = join(h.wikiRoot(kbId), 'docs')
  mkdirSync(docsDir, { recursive: true, mode: 0o700 })
  const processed: string[] = []
  for (const doc of docs) {
    writeFileSync(join(docsDir, `${doc.docId}.md`), `# ${doc.relPath}\n\n整理卡片：${doc.relPath}\n`)
    processed.push(doc.docId)
  }
  h.batches.push({ kbId, docIds: processed })
  await runTool(h, 'kb_org_mark_organized', {
    processed,
    clearedTombstones: [],
    summary: `整理 ${String(processed.length)} 份文档`,
  }, sessionId)
}

async function waitForOrganizeSettled(h: Harness, label: string, callsBefore = 0): Promise<void> {
  await waitFor(() => h.agentCalls.length > callsBefore, label)
  await h.organizer.waitForKbSlotIdle(h.kbId)
}

async function createHarness(options: HarnessOptions = {}): Promise<Harness> {
  const root = makeRoot('kb-m1-e2e-')
  const profileDir = join(root, 'profile')
  const dshHome = join(root, 'dsh')
  const sourceDir = join(root, 'source')
  const secondSourceDir = join(root, 'source-second')
  const movedSourceDir = join(root, 'source-moved')
  mkdirSync(profileDir, { recursive: true })
  mkdirSync(dshHome, { recursive: true })
  mkdirSync(sourceDir, { recursive: true })
  mkdirSync(secondSourceDir, { recursive: true })
  sourceDirsToRestore.push(sourceDir, secondSourceDir)
  writeFileSync(join(sourceDir, 'compliance.pdf'), buildMinimalChineseCidPdf())
  writeFileSync(join(sourceDir, 'spec.docx'), buildMinimalDocx(DOCX_TEXT))
  writeFileSync(join(sourceDir, 'notes.md'), FILE_NOTES)
  writeFileSync(join(secondSourceDir, 'plan.md'), FILE_PLAN)
  writeSettings(profileDir)

  const events: RpcEvent[] = []
  const realStorage = createKnowledgeStorageClient()
  const storage = makeStorageOverride(realStorage, options)
  const host = createKnowledgeHost({
    profileDir,
    storageOverrideForTest: storage,
    debounceMs: 60_000,
    writeStableMs: 0,
    reconcileIntervalMs: 600_000,
    watchFactory: (() => createFakeWatcher()) as SyncWatchFactory,
    ...(options.hostOptions ?? {}),
  })
  const onChanged = host.onChanged((summary) => {
    events.push({ event: 'knowledge/changed', knowledgeBase: summary })
  })
  const onEvent = host.onEvent((eventKbId, record) => {
    events.push({ event: 'knowledge/event', kbId: eventKbId, record })
  })

  // 先入库：整理器随后接入，避免创建期同步就触发自动批次（测试显式排期）。
  await host.start()
  const kbId = (await host.create({
    name: '季度知识库',
    sourceDir,
    autoOrganize: options.autoOrganize ?? false,
  })).id
  const secondKbId = (await host.create({
    name: '第二知识库',
    sourceDir: secondSourceDir,
    autoOrganize: false,
  })).id
  // 重置未完成时 `sync` 会先续做幂等重置并失败：跳过首轮同步以观察拒绝语义。
  if (options.wikiResetPending !== true) {
    await host.sync(kbId)
    await host.sync(secondKbId)
  }

  const sessionKnowledge = new Map<string, SessionKnowledgeMount>()
  const scheduler = createTurnScheduler({
    maxConcurrentTurns: () => 1,
    modelExists: () => true,
    now: () => Date.now(),
  })
  const sessionRoots = new Map<string, string>()
  const sessionToolAllow = new Map<string, readonly string[]>()
  const sessionModels = new Map<string, string>()
  const agentCalls: AgentCall[] = []
  const scriptedErrors: unknown[] = []
  const batches: ScriptedBatch[] = []
  let current: Harness | undefined
  const createAgent = vi.fn(async (createOptions: CreateAgentOptions): Promise<AgentHandle> => {
    const sessionId = String(createOptions.sessionId)
    const kbId = kbIdFromOrganizeSessionId(sessionId)
    const idle = deferred<void>()
    void idle.promise.catch(() => undefined)
    const cancelCauses: AgentCancelCause[] = []
    const followup = vi.fn(() => {
      const callIndex = agentCalls.length
      const mode = options.followupMode?.(kbId ?? '', callIndex) ?? 'complete'
      if (mode === 'hang') return
      void (async () => {
        try {
          const active = current
          if (active === undefined) throw new Error('harness not initialised')
          await completeOrganizeBatch(active, sessionId)
        } catch (error) {
          scriptedErrors.push(error)
        } finally {
          if (!idle.settled) idle.resolve()
        }
      })()
    })
    const agent = {
      id: sessionId,
      followup,
      whenIdle: () => idle.promise,
      cancel: (cause: AgentCancelCause) => {
        cancelCauses.push(cause)
        if (!idle.settled) idle.reject(new Error('agent-canceled'))
      },
    } as unknown as Agent
    const dispose = vi.fn(async () => undefined)
    await createOptions.setup?.({
      systemPrompt: { context: vi.fn(() => () => undefined) },
    } as never, agent)
    agentCalls.push({
      sessionId,
      kbId,
      idle,
      cancelCauses,
      followup: followup as unknown as ReturnType<typeof vi.fn>,
      dispose,
    })
    return { agent, dispose } as unknown as AgentHandle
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
    createAgent: createAgent as unknown as (createOptions: CreateAgentOptions) => Promise<AgentHandle>,
    releaseSlot: (sessionId: string) => scheduler.release(sessionId),
    now: () => Date.now(),
    timeoutMs: () => 600_000,
    onEventCommitted: (eventKbId, record) => {
      events.push({ event: 'knowledge/event', kbId: eventKbId, record })
    },
  })
  const logger = vi.fn((_message: string): void => undefined)
  // 生产接线（index.ts）：维护/删库取消、提交后全局排期、删库解绑与挂载水合同一套函数。
  host.setOrganizerHooks({
    cancelForKb: (id: string) => organizer.cancelForKb(id, 'maintenance'),
    cancelAll: () => organizer.cancelAll(),
    notifyPending: () => {
      void organizer.scheduleEvaluate().catch((error: unknown) => {
        logger(`[knowledge] organize evaluation failed: ${String(error)}`)
      })
    },
  })
  host.setRemovalHook(async (removedKbId) => {
    for (const [sessionId, entry] of [...sessionKnowledge]) {
      if (!entry.kbIds.includes(removedKbId)) continue
      sessionKnowledge.set(sessionId, {
        kbIds: entry.kbIds.filter((id) => id !== removedKbId),
        version: entry.version + 1,
      })
    }
    await pruneDeletedKbFromSessions(profileDir, removedKbId, logger)
  })
  const unregisterHost = setKnowledgeHost(host)
  const unregisterOrganizer = setKnowledgeOrganizer(organizer)

  const attachments = emptyAttachments()
  const frozenTurnKb = new Map<string, FrozenTurnKnowledge>()
  const childTurnKnowledge = new Map<string, ChildTurnKnowledge>()
  const anchors = createTurnAnchorStore()
  const tools = new Map<string, ToolDefinition>()
  const toolCtx: Record<string, unknown> = {
    tools: {
      register(definition: unknown): () => void {
        const tool = definition as ToolDefinition
        tools.set(tool.name, tool)
        return () => {
          tools.delete(tool.name)
        }
      },
    },
    huaanworkProfileDir: profileDir,
    huaanworkAttachments: attachments,
    huaanworkFrozenTurnKb: frozenTurnKb,
    huaanworkChildTurnKnowledge: childTurnKnowledge,
    huaanworkTurnAnchors: anchors,
    huaanworkEmit: (event: RpcEvent) => {
      events.push(event)
    },
    root: {},
  }
  const disposeQueryTools = registerKnowledgeQueryTools(toolCtx)
  const disposeOrgTools = registerKnowledgeOrgTools(toolCtx)

  const nativeReveal = vi.fn(async (_path: string): Promise<void> => undefined)
  const runtimeCtx = {
    huaanworkTurnScheduler: scheduler,
    huaanworkSessionKnowledge: sessionKnowledge,
  } as unknown as SessionRuntimeContext
  const native: KnowledgeNativeCapability = { revealInFolder: nativeReveal }
  const routeCtx = {
    dshHome,
    profileDir,
    pluginInventoryScope: 'fixture-scope',
    workspaceRoot: { current: join(root, 'workspace') },
    emit: (event: RpcEvent) => events.push(event),
    logger,
    requestRestart: async () => true,
    runtimeCtx,
    knowledgeNative: native,
  } as RouteContext

  const created: Harness = {
    root,
    profileDir,
    dshHome,
    sourceDir,
    secondSourceDir,
    movedSourceDir,
    host,
    organizer,
    scheduler,
    routeCtx,
    events,
    nativeReveal,
    agentCalls,
    scriptedErrors,
    batches,
    logger,
    storage,
    attachments,
    frozenTurnKb,
    childTurnKnowledge,
    sessionKnowledge,
    anchors,
    tools,
    kbId,
    secondKbId,
    wikiRoot(id: string): string {
      return neutralKnowledgeWikiRootPath(profileDir, id)
    },
    async dispose() {
      disposeOrgTools()
      disposeQueryTools()
      unregisterOrganizer()
      unregisterHost()
      onChanged()
      onEvent()
      try {
        await organizer.cancelAll()
      } catch {
        // 清理失败不掩盖测试结果。
      }
      await host.dispose()
      if (current === created) current = undefined
    },
  }
  current = created
  return created
}

function chunkCitations(citations: readonly unknown[]): KnowledgeChunkCitation[] {
  return citations.filter((citation): citation is KnowledgeChunkCitation =>
    (citation as { kind?: string }).kind === 'chunk')
}

function eventKinds(h: Harness): KnowledgeEventKind[] {
  return h.events
    .filter((event) => event.event === 'knowledge/event')
    .map((event) => (event as { record: { kind: KnowledgeEventKind } }).record.kind)
}

function changedFrames(h: Harness): RpcEvent[] {
  return h.events.filter((event) => event.event === 'knowledge/changed')
}

/** 会话默认挂载 + 回合锚点 + 查询工具附件（父会话 `kb_search` 的直调路径）。 */
async function mountRootSession(
  h: Harness,
  sessionId: string,
  kbIds: readonly string[],
  clientMessageId: string,
): Promise<FrozenTurnKnowledge> {
  const mounted = await callPost<{ kbIds: readonly string[]; version: number }>(
    'session.knowledge.set',
    h.routeCtx,
    { sessionId, kbIds },
  )
  expect(mounted.kbIds).toEqual(kbIds)
  const frozen = sampleFrozenTurnKnowledge(h.sessionKnowledge.get(sessionId)?.kbIds ?? [])
  h.frozenTurnKb.set(sessionId, frozen)
  h.anchors.notePreStep(
    sessionId,
    [{ role: 'user', id: clientMessageId, source: { kind: 'user' } }],
    new Date().toISOString(),
  )
  attachAgentTools(h.attachments, sessionId, KB_QUERY_TOOLS)
  return frozen
}

// ---------------------------------------------------------------------------
// 场景 1：三格式入库 → 检索命中 → 自动整理落卡片
// ---------------------------------------------------------------------------

describe('scenario 1: three formats index, a search hits, and auto-organize writes wiki/docs/<docId>.md', () => {
  it('indexes a Chinese PDF, an OOXML docx and Markdown, then the scripted organizer commits cards', async () => {
    const h = await createHarness({ autoOrganize: true })
    try {
      const docs = await h.host.listDocs(h.kbId)
      expect(docs.total).toBe(3)
      expect(docs.docs.find((doc) => doc.relPath === 'compliance.pdf')).toMatchObject({
        format: 'pdf',
        status: 'indexed',
        parsedPages: 1,
        totalPages: 1,
      })
      expect(docs.docs.find((doc) => doc.relPath === 'spec.docx')).toMatchObject({ format: 'docx', status: 'indexed' })
      expect(docs.docs.find((doc) => doc.relPath === 'notes.md')).toMatchObject({ format: 'md', status: 'indexed' })

      const hits = await h.host.search({ kbIds: [h.kbId, h.secondKbId], query: PDF_TEXT_HINT })
      expect(hits.length).toBeGreaterThan(0)
      expect(hits[0]).toMatchObject({
        kbId: h.kbId,
        relPath: 'compliance.pdf',
        stale: false,
        sourceUnavailable: false,
      })
      expect(hits[0]?.excerpt).toContain(PDF_TEXT_HINT)

      // 自动整理：脚本化 agent 读冻结快照 → 写卡片 → mark organized → 结算提交。
      void h.organizer.scheduleEvaluate().catch(() => undefined)
      await waitForOrganizeSettled(h, 'auto organize batch')
      expect(h.scriptedErrors).toEqual([])
      expect(h.batches).toHaveLength(1)
      expect(h.batches[0]?.docIds).toHaveLength(3)

      const organized = await h.host.listDocs(h.kbId)
      for (const doc of organized.docs) {
        expect(doc.wikiNotePath).toBe(`docs/${doc.docId}.md`)
        expect(doc.organizedSha256).toBe(doc.sha256)
        expect(existsSync(join(h.wikiRoot(h.kbId), 'docs', `${doc.docId}.md`))).toBe(true)
      }
      expect(eventKinds(h)).toContain('organize_completed')
      expect(h.host.get(h.kbId)?.stats.failedOrganizeDocs).toBe(0)
    } finally {
      await h.dispose()
    }
  }, 60_000)
})

// ---------------------------------------------------------------------------
// 场景 2：空标签挂两库 → @slug / @legacy → kb_search → citation → 重开历史回填
// ---------------------------------------------------------------------------

describe('scenario 2: empty-tab mount, kb_search under manually registered child-session contexts, and history refill', () => {
  it('mounts two KBs, cites from @pkg and @legacy children, and refills mount plus citations after reopening', async () => {
    const h = await createHarness()
    const rootSession = 'session-root-mount'
    try {
      const empty = await callGet<{ kbIds: string[]; citations: unknown[]; version: number }>(
        'session.knowledge.get',
        h.routeCtx,
        { sessionId: rootSession },
      )
      expect(empty).toEqual({ kbIds: [], citations: [], version: 0 })

      const frozen = await mountRootSession(h, rootSession, [h.kbId, h.secondKbId], 'cm-root-1')
      expect(frozen.kbs.map((kb) => kb.name)).toEqual(['季度知识库', '第二知识库'])

      // `@pkg-slug` 与 `@legacy-agent` 各登记一个手工子会话上下文：子条目携带根会话与本次 followupId。
      const children = [
        { id: 'child-pkg-slug', clientMessageId: 'cm-pkg-1' },
        { id: 'child-legacy-agent', clientMessageId: 'cm-legacy-1' },
      ] as const
      for (const child of children) {
        registerChildSession(rootSession, child.id)
        h.childTurnKnowledge.set(child.id, {
          rootSessionId: rootSession,
          clientMessageId: child.clientMessageId,
          knowledge: frozen,
        })
        attachAgentTools(h.attachments, child.id, KB_QUERY_TOOLS)
        const result = await runTool(h, 'kb_search', { query: '复盘' }, child.id)
        const results = result['results'] as Array<{ kbId: string }>
        expect(new Set(results.map((hit) => hit.kbId))).toEqual(new Set([h.kbId, h.secondKbId]))
        expect(result['skippedKbIds']).toEqual([])
      }

      // 引用按根会话归集，`childSessionId` 指回实际执行的子会话。
      const citations = chunkCitations(await readSessionCitations(h.profileDir, rootSession))
      expect(citations).toHaveLength(4)
      expect(new Set(citations.map((citation) => citation.childSessionId)))
        .toEqual(new Set([children[0].id, children[1].id]))
      expect(new Set(citations.map((citation) => citation.clientMessageId)))
        .toEqual(new Set([children[0].clientMessageId, children[1].clientMessageId]))
      const pushed = h.events.filter((event) => event.event === 'knowledge/citation')
      expect(pushed).toHaveLength(citations.length)
      for (const event of pushed) {
        expect(event).toMatchObject({ event: 'knowledge/citation', sessionId: rootSession })
        expect((event as { citation: { kind: string } }).citation.kind).toBe('chunk')
      }

      // 重开历史：会话日志 header 存在 → 启动剪枝保留挂载 → 水合版本从 1 起 → 路由回填。
      const sessionsDir = join(h.dshHome, 'sessions')
      mkdirSync(sessionsDir, { recursive: true })
      writeFileSync(
        join(sessionsDir, `${rootSession}.jsonl`),
        `${JSON.stringify({ type: 'session', id: rootSession, createdAt: Date.now() })}\n`,
      )
      const surviving = await pruneOrphanSessionKnowledge(h.profileDir, sessionsDir, h.logger)
      expect(surviving[rootSession]).toEqual([h.kbId, h.secondKbId])
      h.sessionKnowledge.clear()
      for (const [sessionId, kbIds] of Object.entries(surviving)) {
        h.sessionKnowledge.set(sessionId, { kbIds: Object.freeze([...kbIds]), version: 1 })
      }

      const reopened = await callGet<{
        kbIds: string[]
        citations: readonly { kind: string }[]
        version: number
      }>('session.knowledge.get', h.routeCtx, { sessionId: rootSession })
      expect(reopened.kbIds).toEqual([h.kbId, h.secondKbId])
      expect(reopened.version).toBe(1)
      expect(reopened.citations).toHaveLength(citations.length)
      expect(reopened.citations.every((citation) => citation.kind === 'chunk')).toBe(true)
    } finally {
      await h.dispose()
    }
  }, 60_000)
})

// ---------------------------------------------------------------------------
// 场景 3：改源文档重索引 → 旧引用 version-mismatch 且摘录保留
// ---------------------------------------------------------------------------

describe('scenario 3: a stale citation falls back to version-mismatch after reindex', () => {
  it('returns version-mismatch for the stored fingerprint while the persisted excerpt stays intact', async () => {
    const h = await createHarness()
    const session = 'session-root-version'
    try {
      await mountRootSession(h, session, [h.kbId], 'cm-version-1')
      const searched = await runTool(h, 'kb_search', { query: '复盘' }, session)
      expect((searched['results'] as unknown[]).length).toBeGreaterThan(0)
      const before = chunkCitations(await readSessionCitations(h.profileDir, session))
      expect(before).toHaveLength(1)
      const citation = before[0]!
      expect(citation.relPath).toBe('notes.md')
      expect(citation.excerpt.length).toBeGreaterThan(0)

      writeFileSync(join(h.sourceDir, 'notes.md'), '# 组织章程\n\n季度复盘由风控委员会与审计部共同负责。\n')
      await h.host.sync(h.kbId)
      const current = (await h.host.listDocs(h.kbId)).docs.find((doc) => doc.relPath === 'notes.md')
      expect(current?.sha256).not.toBe(citation.sha256)

      const mismatch = await callGet<{
        status: string
        currentSha256?: string
        chunks?: unknown[]
      }>('knowledge.chunk', h.routeCtx, {
        id: h.kbId,
        docId: citation.docId,
        ordinal: String(citation.ordinal),
        expectedSha256: citation.sha256,
      })
      expect(mismatch.status).toBe('version-mismatch')
      expect(mismatch.currentSha256).toBe(current?.sha256)
      expect(mismatch.chunks).toBeUndefined()

      // 客户端回落的摘录来自落盘引用：重索引不得改写历史摘录。
      const after = chunkCitations(await readSessionCitations(h.profileDir, session))
      const stored = after.find((item) => item.docId === citation.docId)
      expect(stored?.excerpt).toBe(citation.excerpt)
      expect(stored?.sha256).toBe(citation.sha256)
    } finally {
      await h.dispose()
    }
  }, 60_000)
})

// ---------------------------------------------------------------------------
// 场景 4：暂停监听 → 移动源目录 → 重绑保持 doc_id 与 wiki
// ---------------------------------------------------------------------------

describe('scenario 4: pause, drain, move and rebind keep doc ids and wiki cards', () => {
  it('keeps doc ids and the organizer card across a moved source dir without scheduling a new batch', async () => {
    const h = await createHarness({ autoOrganize: true })
    try {
      void h.organizer.scheduleEvaluate().catch(() => undefined)
      await waitForOrganizeSettled(h, 'initial organize batch')
      expect(h.scriptedErrors).toEqual([])
      const before = (await h.host.listDocs(h.kbId)).docs.find((doc) => doc.relPath === 'notes.md')
      expect(before?.organizedSha256).toBe(before?.sha256)
      const cardPath = join(h.wikiRoot(h.kbId), 'docs', `${before?.docId ?? ''}.md`)
      expect(existsSync(cardPath)).toBe(true)
      const batchesBefore = h.batches.length

      // 暂停监听：Watcher 句柄关闭（`isWatchingForTest=false`），在途提取随之排空。
      await callPost('knowledge.update', h.routeCtx, { id: h.kbId, watchPaused: true })
      expect(h.host.isWatchingForTest(h.kbId)).toBe(false)

      renameSync(h.sourceDir, h.movedSourceDir)
      const updated = await callPost<{ knowledgeBase: { sourceDir: string } }>('knowledge.update', h.routeCtx, {
        id: h.kbId,
        sourceDir: h.movedSourceDir,
      })
      expect(updated.knowledgeBase.sourceDir).toBe(h.movedSourceDir)
      expect(h.host.get(h.kbId)?.phase).toBe('watch-paused')

      const after = (await h.host.listDocs(h.kbId)).docs.find((doc) => doc.relPath === 'notes.md')
      expect(after?.docId).toBe(before?.docId)
      // 未变文档保持已整理指纹与 wiki 卡片，重绑不触发再整理。
      expect(after?.organizedSha256).toBe(before?.organizedSha256)
      expect(existsSync(cardPath)).toBe(true)
      expect(h.batches).toHaveLength(batchesBefore)
      expect(eventKinds(h)).toContain('source_rebound')
    } finally {
      await h.dispose()
    }
  }, 60_000)
})

// ---------------------------------------------------------------------------
// 场景 5：重建崩溃恢复与删库
// ---------------------------------------------------------------------------

describe('scenario 5: rebuild crash recovery and removal side effects', () => {
  it('recovers an extraction-stage crash on the next rebuild', async () => {
    const pool: ExtractionPool = createExtractionPool({ maxWorkers: 1 })
    const realExtract = pool.extractFile.bind(pool)
    let failNext = true
    const extractSpy = vi.spyOn(pool, 'extractFile').mockImplementation(async (kbId, request, signal) => {
      if (failNext && request.relPath === 'crash.md') {
        return { ok: false, reason: 'worker-crashed' }
      }
      return await realExtract(kbId, request, signal)
    })
    const h = await createHarness({ hostOptions: { poolOverrideForTest: pool } })
    try {
      writeFileSync(join(h.sourceDir, 'crash.md'), '# 崩溃页\n\n提取阶段崩溃恢复验证。\n')
      await h.host.rebuild(h.kbId)
      const crashed = (await h.host.listDocs(h.kbId)).docs.find((doc) => doc.relPath === 'crash.md')
      expect(crashed).toMatchObject({ status: 'error', statusReason: 'worker-crashed' })

      failNext = false
      await h.host.rebuild(h.kbId)
      const afterRebuildDocs = (await h.host.listDocs(h.kbId)).docs
      const recovered = afterRebuildDocs.find((doc) => doc.relPath === 'crash.md')
      expect(recovered?.status).toBe('indexed')
      expect(recovered?.chunkCount).toBeGreaterThan(0)
      expect(afterRebuildDocs.find((doc) => doc.relPath === 'compliance.pdf')).toMatchObject({
        format: 'pdf',
        status: 'indexed',
        parsedPages: 1,
        totalPages: 1,
      })
      expect(h.host.get(h.kbId)?.phase).toBe('watching')
    } finally {
      extractSpy.mockRestore()
      await h.dispose()
    }
  }, 90_000)

  it('recovers a simulated post-commit DB write crash on a fresh host', async () => {
    const root = makeRoot('kb-m1-e2e-dbcrash-')
    const profileDir = join(root, 'profile')
    const sourceDir = join(root, 'source')
    mkdirSync(profileDir, { recursive: true })
    mkdirSync(sourceDir, { recursive: true })
    sourceDirsToRestore.push(sourceDir)
    writeFileSync(join(sourceDir, 'keep.md'), '# 保留\n\n写库阶段崩溃恢复验证。\n')

    const host1 = createKnowledgeHost({
      profileDir,
      afterCommitBeforeReopenForTest: () => {},
    })
    await host1.start()
    let kbId: string
    try {
      const kb = await host1.create({ name: '写库崩溃库', sourceDir, autoOrganize: false })
      kbId = kb.id
      await host1.update(kb.id, { watchPaused: true })
      await expect(host1.rebuild(kb.id)).rejects.toThrow(/index-error/u)
      expect(host1.get(kb.id)?.phase).toBe('index-error')
    } finally {
      await host1.dispose()
    }

    const host2 = createKnowledgeHost({ profileDir })
    await host2.start()
    try {
      expect(host2.get(kbId)?.phase).toBe('index-error')
      await host2.rebuild(kbId)
      const docs = await host2.listDocs(kbId)
      expect(docs.docs.find((doc) => doc.relPath === 'keep.md')?.status).toBe('indexed')
      // 监听在崩溃前已暂停：恢复重建只修索引，不改监听选择。
      expect(host2.get(kbId)?.phase).toBe('watch-paused')
    } finally {
      await host2.dispose()
    }
  }, 90_000)

  it('removes a KB without touching sourceDir bytes, unbinds sessions, skips an in-flight search and rejects direct reads', async () => {
    const h = await createHarness()
    const session = 'session-root-remove'
    try {
      await mountRootSession(h, session, [h.kbId, h.secondKbId], 'cm-remove-1')
      const secondDoc = (await h.host.listDocs(h.secondKbId)).docs[0]
      expect(secondDoc).toBeDefined()
      const bytesBefore = hashSourceDir(h.secondSourceDir)

      // 在途检索：第一次 `searchFts` 被闸住，其间删除第二个库，放行后该库必须被跳过。
      const realSearch = h.storage.searchFts.bind(h.storage)
      let releaseGate: (() => void) | undefined
      const gate = new Promise<void>((resolve) => { releaseGate = resolve })
      let gated = false
      const searchSpy = vi.spyOn(h.storage, 'searchFts').mockImplementation(async (kbId, kbName, query, limit) => {
        if (!gated) {
          gated = true
          await gate
        }
        return await realSearch(kbId, kbName, query, limit)
      })

      const inFlight = runTool(h, 'kb_search', { query: '复盘' }, session)
      await waitFor(() => gated, 'in-flight searchFts gate')
      const removed = await callPost<{ removed: true }>('knowledge.remove', h.routeCtx, { id: h.secondKbId })
      expect(removed).toEqual({ removed: true })
      releaseGate?.()
      const result = await inFlight
      searchSpy.mockRestore()

      expect(result['skippedKbIds']).toContain(h.secondKbId)
      const kbIds = new Set((result['results'] as Array<{ kbId: string }>).map((hit) => hit.kbId))
      expect(kbIds).toEqual(new Set([h.kbId]))

      // 会话解绑：内存版本递增且落盘只保留存活库。
      expect(h.sessionKnowledge.get(session)).toMatchObject({ kbIds: [h.kbId], version: 2 })
      const persisted = JSON.parse(
        readFileSync(join(h.profileDir, SESSION_KNOWLEDGE_FILE), 'utf8'),
      ) as Record<string, readonly string[]>
      expect(persisted[session]).toEqual([h.kbId])

      // 定向读返回稳定错误码而不是抛 HTTP 错。
      const direct = await runTool(h, 'kb_read_chunk', {
        kbId: h.secondKbId,
        docId: secondDoc?.docId ?? '',
        ordinal: 0,
      }, session)
      expect(direct).toEqual({ error: 'knowledge-base-removed', kbId: h.secondKbId })

      // 删库绝不触碰 sourceDir 字节。
      expect(hashSourceDir(h.secondSourceDir)).toBe(bytesBefore)
      expect(h.host.get(h.secondKbId)).toBeUndefined()
    } finally {
      await h.dispose()
    }
  }, 60_000)
})

// ---------------------------------------------------------------------------
// 场景 6：changed / event 在同步与整理提交后到达，多文件一批只推一帧
// ---------------------------------------------------------------------------

describe('scenario 6: one coalesced knowledge/changed frame per commit plus knowledge/event', () => {
  it('emits a single merged changed frame for a multi-file sync and for an organize commit', async () => {
    // 手动整理入口：同步提交不会自动开批，提交帧的观测点因此确定。
    const h = await createHarness()
    try {
      await waitMs(350)
      const beforeSync = changedFrames(h).length
      const syncEventStart = h.events.length
      writeFileSync(join(h.sourceDir, 'notes.md'), `${FILE_NOTES}\n同步变更一行。\n`)
      writeFileSync(join(h.sourceDir, 'extra.md'), '# 补充\n\n同步批次第二份文件。\n')
      await h.host.sync(h.kbId)
      await waitFor(() => changedFrames(h).length > beforeSync, 'changed frame after sync')
      await waitMs(350)
      expect(changedFrames(h).length - beforeSync).toBe(1)
      const syncKinds = h.events
        .slice(syncEventStart)
        .filter((event) => event.event === 'knowledge/event')
        .map((event) => (event as { record: { kind: KnowledgeEventKind } }).record.kind)
      expect(syncKinds).toContain('sync_completed')

      const beforeOrganize = changedFrames(h).length
      const organizeEventStart = h.events.length
      const callsBefore = h.agentCalls.length
      await callPost('knowledge.organize', h.routeCtx, { id: h.kbId })
      await waitForOrganizeSettled(h, 'organize batch', callsBefore)
      expect(h.scriptedErrors).toEqual([])
      await waitFor(() => changedFrames(h).length > beforeOrganize, 'changed frame after organize')
      await waitMs(350)
      // 一批多文件（4 份文档）的提交点仍只合并出一帧。
      expect(changedFrames(h).length - beforeOrganize).toBe(1)
      const organizeKinds = h.events
        .slice(organizeEventStart)
        .filter((event) => event.event === 'knowledge/event')
        .map((event) => (event as { record: { kind: KnowledgeEventKind } }).record.kind)
      expect(organizeKinds).toContain('organize_completed')

      for (const event of h.events) {
        if (event.event !== 'knowledge/changed' && event.event !== 'knowledge/event') continue
        expect(Object.keys(event)).not.toContain('sessionId')
      }
    } finally {
      await h.dispose()
    }
  }, 90_000)
})

// ---------------------------------------------------------------------------
// 场景 7：wikiTree / wikiFile / reveal
// ---------------------------------------------------------------------------

describe('scenario 7: wiki tree, wiki file fingerprints and reveal boundaries', () => {
  it('refuses the wiki tree and file while a wiki reset is pending', async () => {
    const h = await createHarness({ wikiResetPending: true })
    try {
      expect(h.host.get(h.kbId)?.phase).toBe('wiki-reset-pending')
      await expectRouteError(
        callGet('knowledge.wikiTree', h.routeCtx, { id: h.kbId }),
        409,
        'wiki-reset-pending',
      )
      await expectRouteError(
        callGet('knowledge.wikiFile', h.routeCtx, { id: h.kbId, path: 'INDEX.md' }),
        409,
        'wiki-reset-pending',
      )
    } finally {
      await h.dispose()
    }
  }, 60_000)

  it('shows readable names, rejects a wrong wiki fingerprint, and reveals by docId without leaving the source dir', async () => {
    const h = await createHarness({ autoOrganize: true })
    try {
      void h.organizer.scheduleEvaluate().catch(() => undefined)
      await waitForOrganizeSettled(h, 'organize batch')
      expect(h.scriptedErrors).toEqual([])
      const docs = (await h.host.listDocs(h.kbId)).docs
      const notes = docs.find((doc) => doc.relPath === 'notes.md')
      expect(notes?.wikiNotePath).toBe(`docs/${notes?.docId}.md`)

      const tree = await callGet<{ nodes: Array<{
        relPath: string
        displayName: string
        isDir: boolean
        children?: Array<{ relPath: string; displayName: string }>
      }> }>('knowledge.wikiTree', h.routeCtx, { id: h.kbId })
      const docsDir = tree.nodes.find((node) => node.relPath === 'docs')
      expect(docsDir?.isDir).toBe(true)
      const names = (docsDir?.children ?? []).map((child) => child.displayName).sort()
      expect(names).toEqual(['compliance.pdf', 'notes.md', 'spec.docx'])
      for (const child of docsDir?.children ?? []) {
        expect(child.displayName).not.toContain(notes?.docId ?? '')
      }

      const wikiPath = `docs/${notes?.docId ?? ''}.md`
      const fresh = await callGet<{ body: string; wikiSha256: string }>('knowledge.wikiFile', h.routeCtx, {
        id: h.kbId,
        path: wikiPath,
      })
      expect(fresh.wikiSha256).toMatch(/^[0-9a-f]{64}$/u)
      const mismatch = await callGet<{ versionMismatch?: boolean; wikiSha256?: string; body?: string }>(
        'knowledge.wikiFile',
        h.routeCtx,
        { id: h.kbId, path: wikiPath, expectedSha256: 'deadbeef' },
      )
      expect(mismatch.versionMismatch).toBe(true)
      expect(mismatch.wikiSha256).toBe(fresh.wikiSha256)
      expect(mismatch.body).toBeUndefined()

      const revealed = await callPost<{ ok: true }>('knowledge.reveal', h.routeCtx, {
        kbId: h.kbId,
        docId: notes?.docId,
      })
      expect(revealed).toEqual({ ok: true })
      expect(h.nativeReveal).toHaveBeenCalledTimes(1)
      expect(h.nativeReveal).toHaveBeenCalledWith(join(h.sourceDir, 'notes.md'))

      // 源目录内真实存在但经符号链接指向库外的文件：越界拒绝且不再触达原生能力。
      const outside = join(h.root, 'outside.md')
      writeFileSync(outside, 'secret')
      symlinkSync(outside, join(h.sourceDir, 'leak.md'))
      await expectRouteError(
        callPost('knowledge.reveal', h.routeCtx, { kbId: h.kbId, relPath: 'leak.md' }),
        400,
        'path-invalid',
      )
      expect(h.nativeReveal).toHaveBeenCalledTimes(1)
    } finally {
      await h.dispose()
    }
  }, 90_000)
})

// ---------------------------------------------------------------------------
// 场景 8：organize(docId / retryFailed)、organizeCancel 抑制闩、update D-3
// ---------------------------------------------------------------------------

describe('scenario 8: manual organize reset, user-stop latch and autoOrganize false→true', () => {
  it('clears the failure counters for { docId } and { retryFailed: true } and schedules the next batch', async () => {
    const h = await createHarness()
    try {
      const notes = (await h.host.listDocs(h.kbId)).docs.find((doc) => doc.relPath === 'notes.md')
      const pdf = (await h.host.listDocs(h.kbId)).docs.find((doc) => doc.relPath === 'compliance.pdf')
      const docx = (await h.host.listDocs(h.kbId)).docs.find((doc) => doc.relPath === 'spec.docx')
      expect(notes).toBeDefined()
      expect(pdf).toBeDefined()
      expect(docx).toBeDefined()
      await h.host.recordOrganizeFailure(h.kbId, notes?.docId ?? '', notes?.sha256 ?? '', 'boom', Date.now())
      await h.host.recordOrganizeFailure(h.kbId, pdf?.docId ?? '', pdf?.sha256 ?? '', 'boom', Date.now())
      expect((await h.host.listDocs(h.kbId)).docs.filter((doc) => doc.organizeAttempts > 0)).toHaveLength(2)

      await callPost('knowledge.organize', h.routeCtx, { id: h.kbId, docId: notes?.docId })
      await waitForOrganizeSettled(h, 'docId-scoped organize')
      expect(h.scriptedErrors).toEqual([])
      // `docId` 只清目标文档：本批含重置后的 notes 与本就待整理的 docx，失败中的 pdf 被退避挡住。
      expect(new Set(h.batches[h.batches.length - 1]?.docIds))
        .toEqual(new Set([notes?.docId, docx?.docId]))
      let after = (await h.host.listDocs(h.kbId)).docs
      expect(after.find((doc) => doc.docId === notes?.docId)).toMatchObject({
        organizeAttempts: 0,
        organizedSha256: notes?.sha256,
      })
      // 未重置的失败文档保持计次与退避。
      expect(after.find((doc) => doc.docId === pdf?.docId)).toMatchObject({ organizeAttempts: 1 })

      const callsBeforeRetry = h.agentCalls.length
      await callPost('knowledge.organize', h.routeCtx, { id: h.kbId, retryFailed: true })
      await waitForOrganizeSettled(h, 'retryFailed organize', callsBeforeRetry)
      expect(h.scriptedErrors).toEqual([])
      expect(h.batches[h.batches.length - 1]?.docIds).toEqual([pdf?.docId])
      after = (await h.host.listDocs(h.kbId)).docs
      expect(after.find((doc) => doc.docId === pdf?.docId)).toMatchObject({
        organizeAttempts: 0,
        organizedSha256: pdf?.sha256,
      })
    } finally {
      await h.dispose()
    }
  }, 90_000)

  it('keeps the user-stop latch after organizeCancel while the pending signature is unchanged', async () => {
    const h = await createHarness({ autoOrganize: true, followupMode: () => 'hang' })
    try {
      void h.organizer.scheduleEvaluate().catch(() => undefined)
      await waitFor(() => h.agentCalls.length === 1, 'in-flight organize batch')
      expect(h.host.get(h.kbId)?.phase).toBe('organizing')

      const cancel = await callPost<{ accepted: true; id: string }>('knowledge.organizeCancel', h.routeCtx, {
        id: h.kbId,
      })
      expect(cancel).toEqual({ accepted: true, id: h.kbId })
      expect(h.agentCalls[0]?.cancelCauses.length).toBeGreaterThan(0)
      expect(h.agentCalls[0]?.idle.settled).toBe(true)
      expect(h.host.get(h.kbId)?.phase).not.toBe('organizing')
      expect(eventKinds(h)).toContain('organize_cancelled')

      // 待整理签名未变：自动重评估不得再开批（Task 0 的 M-1 抑制闩）。
      void h.organizer.scheduleEvaluate().catch(() => undefined)
      await waitMs(120)
      expect(h.agentCalls).toHaveLength(1)
      expect(h.host.get(h.kbId)?.phase).not.toBe('organizing')
    } finally {
      await h.dispose()
    }
  }, 60_000)

  it('schedules organize when knowledge.update flips autoOrganize false→true even with watchPaused', async () => {
    const h = await createHarness()
    try {
      await callPost('knowledge.update', h.routeCtx, { id: h.kbId, watchPaused: true })
      expect(h.host.get(h.kbId)).toMatchObject({ autoOrganize: false, watchPaused: true })

      const updated = await callPost<{ knowledgeBase: { autoOrganize: boolean; watchPaused: boolean; sourceDir: string } }>(
        'knowledge.update',
        h.routeCtx,
        { id: h.kbId, autoOrganize: true },
      )
      expect(updated.knowledgeBase).toMatchObject({
        autoOrganize: true,
        watchPaused: true,
        sourceDir: h.sourceDir,
      })

      // notifyPending 在生产接线里直接排期，不依赖 ≤5 分钟周期对账。
      await waitFor(() => h.agentCalls.length === 1, 'organize scheduled by autoOrganize flip')
      await h.organizer.waitForKbSlotIdle(h.kbId)
      expect(h.scriptedErrors).toEqual([])
      expect(h.batches).toHaveLength(1)
      expect(h.batches[0]?.docIds).toHaveLength(3)
      expect(h.host.get(h.kbId)?.phase).toBe('watch-paused')
    } finally {
      await h.dispose()
    }
  }, 90_000)
})
