/**
 * M1-3 Task 4: 五类子代理血缘、动态技能白名单与 system-prompt 知识上下文。
 *
 * 规格依据：docs/superpowers/specs/2026-11-24-knowledge-base-design.md §9.2。
 *
 * 每条用例都穿过真实执行链：`present-as` 的 restrict（可见性）、`skills.ts` 的
 * restrict/guard、`policy` 的 pre-execute/guard 与已注册工具的真实 `execute`。
 * 只断言 `isAgentToolAttached` 不算覆盖。
 *
 * 覆盖：
 * - 首条消息直接 `@slug` / `@legacy-agent`：Step 1 提示词含本次库名，检索成功且引用归本次 followupId；
 * - kb-1 → kb-2 切换只命中新库；清空为 [] 后的第一条 @ 不回落旧 kb-1（提示词空串、不可见、不可执行）；
 * - 专家团成员、深度 2 孙代、explore、test-fix、普通嵌套子代理都能检索，结束后清理；
 * - `agent/created` 早于 `subagent/start`；provider 换 child id 时新 id 的 Step 1 已含库名且旧预留 id 已清；
 * - 未挂库时五条路径全部不可见且执行被拒绝；
 * - `{{季度报告}}` 字面量、回合中改名稳定、整理槽提示词排除；
 * - `session/disposed` 全局监听只清该会话内存态，默认挂载文件保持。
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import { createAgentPackageHost } from '../../src/huaanwork-host/agent-package/host.ts'
import type { AgentPackageTurnRuntime } from '../../src/huaanwork-host/agent-package/types.ts'
import { dispatchAt } from '../../src/huaanwork-host/agent-invoke.ts'
import type { AgentsHost } from '../../src/huaanwork-host/agents-host.ts'
import {
  parentSessionOf,
  registerChildSession,
  resetChildSessionRegistry,
} from '../../src/huaanwork-host/child-sessions.ts'
import type { ChildTurnKnowledge, FrozenTurnKnowledge } from '../../src/huaanwork-host/knowledge/freeze.ts'
import { createKnowledgeHost, type KnowledgeHost } from '../../src/huaanwork-host/knowledge/host.ts'
import { setKnowledgeHost } from '../../src/huaanwork-host/knowledge/host-ref.ts'
import { registerKnowledgeQueryTools } from '../../src/huaanwork-host/knowledge/query-tools.ts'
import {
  readSessionCitations,
  SESSION_KNOWLEDGE_FILE,
} from '../../src/huaanwork-host/knowledge/session-store.ts'
import { createKnowledgeStorageClient, type KnowledgeStorageClient } from '../../src/huaanwork-host/knowledge/storage-client.ts'
import { tokenizeForFts } from '../../src/huaanwork-host/knowledge/tokenizer.ts'
import { KB_QUERY_TOOLS } from '../../src/huaanwork-host/knowledge/tool-names.ts'
import type { UpsertDocumentInput } from '../../src/huaanwork-host/knowledge/types.ts'
import { createSubagentRunRegistry } from '../../src/huaanwork-host/subagent-runs.ts'
import { createSystemSkillLeaseStore } from '../../src/huaanwork-host/system-skill-leases.ts'
import { createTurnAnchorStore, type TurnAnchorStore } from '../../src/huaanwork-host/turn-anchors.ts'
import {
  AGENT_PACKAGE_CHILD_TOOLS,
  agentPackageChildAttachmentNames,
  attachAgentTools,
  emptyAttachments,
  type AttachmentMaps,
} from '../../src/huaanwork-guardrails/agent-attachments.ts'
import {
  KNOWLEDGE_PROMPT_NAME,
  KNOWLEDGE_PROMPT_ORDER,
  apply as applyKnowledgePrompt,
} from '../../src/huaanwork-guardrails/knowledge-prompt.ts'
import { apply as applyPolicy } from '../../src/huaanwork-guardrails/policy.ts'
import { apply as applyPresentAs } from '../../src/huaanwork-guardrails/present-as.ts'
import { apply as applySkills } from '../../src/huaanwork-guardrails/skills.ts'

const ROOT_SESSION = 'root-session'
const PACKAGE_SLUG = 'kb-helper'
const LEGACY_AGENT = 'legacy-kb-agent'
const CITATION_QUERY = '共同关键词'

type ToolSchema = { name?: string }

type FakeTools = {
  layers: Array<readonly string[]>
  guards: Array<(execution: { name: string; arguments: unknown }) => string | undefined>
  schemas(): ToolSchema[]
  restrict(filter: { allow: readonly string[] }): () => void
  guard(listener: (execution: { name: string; arguments: unknown }) => string | undefined): () => void
}

type FakeAgent = {
  id: string
  session: { id: string; header: { parentSession?: string } }
  ctx: { get(name: string): FakeTools | undefined }
}

type PromptEntry = {
  name: string
  order: number
  required?: boolean
  interpolate?: boolean
  text: string | ((context: { agent?: { id?: string; session?: { id?: string } } }) => string)
}

type ToolDefinition = {
  name: string
  execute(
    args: Record<string, unknown>,
    exec: { agent?: { session?: { id?: string } }; callId?: string },
  ): Promise<{ text: string }>
}

type EventEntry = { listener: (...args: never[]) => unknown; global: boolean }

type Decision = { kind: string; reason?: string }

type ActivationRecord = {
  readonly spec: Record<string, unknown>
  readonly reservedChildId: string | undefined
  readonly childId: string
  readonly prompt: string
}

type LineageFixture = {
  readonly root: string
  readonly profileDir: string
  readonly workspaceRoot: string
  readonly knowledgeHost: KnowledgeHost
  readonly storage: KnowledgeStorageClient
  readonly packageHost: ReturnType<typeof createAgentPackageHost>
  readonly packageDetail: NonNullable<Awaited<ReturnType<ReturnType<typeof createAgentPackageHost>['findInvocable']>>>
  readonly ctx: Record<string, any>
  readonly rootAgent: FakeAgent
  readonly agents: Map<string, FakeAgent>
  readonly attachments: AttachmentMaps
  readonly frozenTurnKb: Map<string, FrozenTurnKnowledge>
  readonly childTurnKnowledge: Map<string, ChildTurnKnowledge>
  readonly sessionKnowledge: Map<string, { kbIds: readonly string[]; version: number }>
  readonly anchors: TurnAnchorStore
  readonly promptContexts: PromptEntry[]
  readonly events: Record<string, EventEntry[]>
  readonly registeredTools: Map<string, ToolDefinition>
  readonly emitted: unknown[]
  readonly activations: ActivationRecord[]
  readonly disposed: string[]
  readonly stepPrompts: Map<string, string>
  providerChildId: (reserved: string | undefined) => string | undefined
  onStepOne?: (childId: string, prompt: string, spec: Record<string, unknown>) => void | Promise<void>
  emit(event: string, payload: unknown): void
  waterfall(event: string, execution: unknown, terminal: () => Promise<unknown>): Promise<unknown>
  promptFor(sessionId: string): string
  visibleTools(agent: FakeAgent): string[]
  guardReason(agent: FakeAgent, name: string, args: Record<string, unknown>): string | undefined
  localGuardReason(agent: FakeAgent, name: string, args: Record<string, unknown>): string | undefined
  ensureAgent(sessionId: string, parentSession?: string): FakeAgent
  startActivation(spec: Record<string, unknown>): Promise<unknown>
  createKb(name: string, docs: readonly (readonly string[])[]): Promise<{ id: string; name: string }>
  dispatchPackage(input: {
    followupId?: string
    turnKnowledge?: FrozenTurnKnowledge
    clientMessageId?: string
  }): Promise<{ text: string; afterIdle: () => Promise<void> }>
  dispatchLegacy(input: {
    followupId?: string
    turnKnowledge?: FrozenTurnKnowledge
    clientMessageId?: string
  }): Promise<{ text: string; afterIdle: () => Promise<void> }>
  /** 旧 start 签名(dormant)的最小宿主调用:legacy marker + parent 由调用参数给出。 */
  legacyStart(input: { allow: readonly string[]; childId: string; persona?: string }): Promise<void>
  teamInput(overrides?: Record<string, unknown>): Record<string, unknown>
  executeTool(sessionId: string, name: string, args: Record<string, unknown>): Promise<{
    visible: boolean
    decision: Decision
    guard?: string
    result?: Record<string, any>
    error?: string
  }>
  citations(sessionId?: string): ReturnType<typeof readSessionCitations>
  freeze(sessionId: string, kbs: readonly { id: string; name: string }[]): FrozenTurnKnowledge
}

const roots: string[] = []
const hosts: KnowledgeHost[] = []
let clearHost: (() => void) | undefined

afterEach(async () => {
  clearHost?.()
  clearHost = undefined
  resetChildSessionRegistry()
  for (const host of hosts.splice(0)) {
    try {
      await host.dispose()
    } catch {
      // 清理失败不掩盖测试结果。
    }
  }
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function makeRoot(prefix: string): string {
  const root = mkdtempSync(join(tmpdir(), prefix))
  roots.push(root)
  return root
}

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex')
}

function chunkedDoc(relPath: string, contents: readonly string[]): UpsertDocumentInput {
  return {
    relPath,
    normPath: relPath,
    sha256: sha256(contents.join('')),
    size: contents.join('').length,
    mtimeMs: 1000,
    format: 'md',
    extractMode: 'text',
    extractConfigHash: 'cfg-1',
    status: 'indexed',
    chunks: contents.map((content, ordinal) => ({
      ordinal,
      headingPath: '第一章',
      locator: { kind: 'line' as const, startLine: ordinal + 1, endLine: ordinal + 2 },
      content,
      tokenized: tokenizeForFts(content),
      charCount: content.length,
    })),
  }
}

function frozenOf(kbs: readonly { id: string; name: string }[]): FrozenTurnKnowledge {
  return Object.freeze({
    kbIds: Object.freeze(kbs.map(kb => kb.id)),
    kbs: Object.freeze(kbs.map(kb => Object.freeze({ id: kb.id, name: kb.name }))),
  })
}

const EMPTY_TURN_KNOWLEDGE: FrozenTurnKnowledge = frozenOf([])

function sessionIdOfRef(ref: unknown): string | undefined {
  if (typeof ref === 'string' && ref.length > 0) return ref
  if (ref === null || typeof ref !== 'object') return undefined
  const record = ref as { id?: unknown; session?: { id?: unknown } }
  if (typeof record.session?.id === 'string' && record.session.id.length > 0) return record.session.id
  if (typeof record.id === 'string' && record.id.length > 0) return record.id
  return undefined
}

/** 在 profile 里装一个 `tools.mode = none` 的本地包；`createRuntime` 由测试注入的 fake 承担。 */
function installPackage(profileDir: string): void {
  const packageDir = join(profileDir, 'agents', PACKAGE_SLUG)
  mkdirSync(packageDir, { recursive: true })
  writeFileSync(
    join(packageDir, 'agent.json'),
    `${JSON.stringify(
      {
        schemaVersion: 1,
        slug: PACKAGE_SLUG,
        displayName: '知识库助手',
        description: '按知识库回答',
        version: '1.0.0',
        draftId: 'draft-knowledge-lineage',
        createdAt: '2026-11-22T00:00:00.000Z',
        updatedAt: '2026-11-22T00:00:00.000Z',
        persona: 'persona.md',
        skill: null,
        tools: { mode: 'none' },
        allowSkills: [],
      },
      null,
      2,
    )}\n`,
    'utf8',
  )
  writeFileSync(join(packageDir, 'persona.md'), '你是知识库助手。\n', 'utf8')
  writeFileSync(
    join(profileDir, 'agents-state.json'),
    JSON.stringify({ [`local:${PACKAGE_SLUG}`]: { source: 'local', enabled: true, installedVersion: '1.0.0' } }),
    'utf8',
  )
}

function legacyAgentsHost(): AgentsHost {
  return {
    list: () => ({
      items: [
        {
          name: LEGACY_AGENT,
          source: 'catalog',
          kind: 'agent',
          description: '旧目录知识库智能体',
          version: '1.0.0',
          permissions: [],
          enabled: true,
        },
      ],
    }),
    get: async () => ({ persona: '你是旧目录知识库助手。' }),
    refresh: async () => ({ items: [] }),
    setEnabled: () => undefined,
    addEndpoint: () => ({ ok: false as const, fieldErrors: [] }),
    removeEndpoint: () => undefined,
    snapshotForRuntime: () => ({ items: [] }),
  } as unknown as AgentsHost
}

const BASE_TOOL_NAMES = [
  'read',
  'read_file',
  'glob',
  'grep',
  'edit',
  'write',
  'bash',
  'pwsh',
  'skill',
  'subagent',
  'git_push',
  'web_search',
  'call_host_tool',
  'agent_http',
  'agent_skill_run',
  'mcp__demo__echo',
] as const

async function createFixture(): Promise<LineageFixture> {
  const root = makeRoot('kb-lineage-exec-')
  const profileDir = join(root, 'profile')
  const workspaceRoot = join(root, 'workspace')
  mkdirSync(profileDir, { recursive: true })
  mkdirSync(workspaceRoot, { recursive: true })

  const storage = createKnowledgeStorageClient()
  const knowledgeHost = createKnowledgeHost({ profileDir, storageOverrideForTest: storage })
  hosts.push(knowledgeHost)
  await knowledgeHost.start()
  clearHost = setKnowledgeHost(knowledgeHost)

  installPackage(profileDir)

  const attachments = emptyAttachments()
  const frozenTurnKb = new Map<string, FrozenTurnKnowledge>()
  const childTurnKnowledge = new Map<string, ChildTurnKnowledge>()
  const sessionKnowledge = new Map<string, { kbIds: readonly string[]; version: number }>()
  const anchors = createTurnAnchorStore()
  anchors.register({ sessionId: ROOT_SESSION, clientMessageId: 'anchor-root', origin: 'advanced' })
  anchors.notePreStep(
    ROOT_SESSION,
    [{ role: 'user', id: 'anchor-root', source: { kind: 'user' } }],
    new Date().toISOString(),
  )

  const promptContexts: PromptEntry[] = []
  const events: Record<string, EventEntry[]> = {}
  const registeredTools = new Map<string, ToolDefinition>()
  const emitted: unknown[] = []
  const activations: ActivationRecord[] = []
  const disposed: string[] = []
  const stepPrompts = new Map<string, string>()
  const agents = new Map<string, FakeAgent>()
  const toolNames = new Set<string>(BASE_TOOL_NAMES)
  const globalGuards: Array<(execution: { name: string; arguments: unknown }) => string | undefined> = []
  let activationCounter = 0

  const toolsBySession = new Map<string, FakeTools>()
  const toolsFor = (sessionId: string): FakeTools => {
    const existing = toolsBySession.get(sessionId)
    if (existing !== undefined) return existing
    const layers: Array<readonly string[]> = []
    const guards: FakeTools['guards'] = []
    const tools: FakeTools = {
      layers,
      guards,
      schemas() {
        return [...toolNames]
          .filter(name => layers.every(allow => allow.includes(name)))
          .map(name => ({ name }))
      },
      restrict({ allow }: { allow: readonly string[] }) {
        layers.push(allow)
        return () => {
          const index = layers.indexOf(allow)
          if (index >= 0) layers.splice(index, 1)
        }
      },
      guard(listener) {
        guards.push(listener)
        return () => {
          const index = guards.indexOf(listener)
          if (index >= 0) guards.splice(index, 1)
        }
      },
    }
    toolsBySession.set(sessionId, tools)
    return tools
  }

  const ensureAgent = (sessionId: string, parentSession?: string): FakeAgent => {
    const existing = agents.get(sessionId)
    if (existing !== undefined) return existing
    const agent: FakeAgent = {
      id: sessionId,
      session: { id: sessionId, header: parentSession === undefined ? {} : { parentSession } },
      ctx: { get: name => (name === 'tools' ? toolsFor(sessionId) : undefined) },
    }
    agents.set(sessionId, agent)
    return agent
  }
  const rootAgent = ensureAgent(ROOT_SESSION)

  const promptFor = (sessionId: string): string => {
    const entry = promptContexts.find(candidate => candidate.name === KNOWLEDGE_PROMPT_NAME)
    if (entry === undefined) throw new Error(`prompt context ${KNOWLEDGE_PROMPT_NAME} is not registered`)
    if (typeof entry.text === 'function') {
      return entry.text({ agent: { id: sessionId, session: { id: sessionId } } })
    }
    return entry.text
  }

  const ctx: Record<string, any> = {
    get: (name: string) => (name === 'subagents' ? ctx.subagents : undefined),
    huaanworkProfileDir: profileDir,
    huaanworkWorkspaceRoot: { current: workspaceRoot },
    huaanworkAttachments: attachments,
    huaanworkUnattended: new Map(),
    huaanworkPackageChildAllow: new Map<string, readonly string[]>(),
    huaanworkPackageChildSessions: new Set<string>(),
    huaanworkAgentPackageRequest: { current: null },
    huaanworkAgentRequest: { current: undefined },
    huaanworkAgentPackageTeamRequests: new Map(),
    huaanworkFrozenTurnKb: frozenTurnKb,
    huaanworkChildTurnKnowledge: childTurnKnowledge,
    huaanworkSessionKnowledge: sessionKnowledge,
    huaanworkTurnAnchors: anchors,
    huaanworkSessionModels: new Map(),
    huaanworkSessionRoots: new Map([[ROOT_SESSION, workspaceRoot]]),
    huaanworkSubagentRuns: createSubagentRunRegistry({ activityFlushMs: 0, emit: () => undefined }),
    huaanworkEmit: (event: unknown) => {
      emitted.push(event)
    },
    skills: {
      register: () => () => undefined,
    },
    systemPrompt: {
      context(entry: PromptEntry) {
        promptContexts.push(entry)
        return () => undefined
      },
    },
    tools: {
      presentAs: () => () => undefined,
      schemas: () => [...toolNames].map(name => ({ name })),
      guard(listener: (execution: { name: string; arguments: unknown }) => string | undefined) {
        globalGuards.push(listener)
        return () => undefined
      },
      register(definition: unknown) {
        const tool = definition as ToolDefinition
        registeredTools.set(tool.name, tool)
        toolNames.add(tool.name)
        for (const entry of events['tools/change'] ?? []) entry.listener()
        return () => {
          registeredTools.delete(tool.name)
          toolNames.delete(tool.name)
        }
      },
    },
    agents: {
      get: (id: string) => agents.get(id),
      list: () => [...agents.values()],
    },
    on(event: string, listener: (...args: never[]) => unknown, options?: boolean | { global?: boolean }) {
      const entry: EventEntry = {
        listener,
        global: typeof options === 'object' && options !== null && options.global === true,
      }
      const list = events[event] ?? (events[event] = [])
      if (options === true) list.unshift(entry)
      else list.push(entry)
    },
  }

  ctx.huaanworkSystemSkillLeases = createSystemSkillLeaseStore(ctx as never)

  const providerRef: { current: (reserved: string | undefined) => string | undefined } = {
    current: reserved => reserved,
  }
  const fixtureOnStepOne: { current?: LineageFixture['onStepOne'] } = {}

  const emit = (event: string, payload: unknown): void => {
    for (const entry of events[event] ?? []) entry.listener(payload as never)
  }

  const waterfall = async (
    event: string,
    execution: unknown,
    terminal: () => Promise<unknown>,
  ): Promise<unknown> => {
    const list = events[event] ?? []
    let index = 0
    const next = async (): Promise<unknown> => {
      const entry = list[index]
      index += 1
      if (entry === undefined) return terminal()
      return await entry.listener(execution as never, next as never)
    }
    return next()
  }

  const startActivation = async (spec: Record<string, unknown>): Promise<unknown> => {
    const reservedChildId =
      typeof spec.childId === 'string' && spec.childId.length > 0 ? spec.childId : undefined
    const actual =
      providerRef.current(reservedChildId) ?? reservedChildId ?? `child-${String(++activationCounter)}`
    const parentSessionId = sessionIdOfRef((spec.request as { parent?: unknown } | undefined)?.parent)
    const agent = ensureAgent(actual, parentSessionId)
    const runId = `upstream-${actual}`
    // 上游在 startActivation 内部完成 materialize → subagent/start；Step 1 的
    // systemPrompt 组装也在返回前发生。
    emit('agent/created', { agent })
    emit('subagent/start', { id: actual, runId, local: true })
    const prompt = promptFor(actual)
    stepPrompts.set(actual, prompt)
    activations.push({ spec, reservedChildId, childId: actual, prompt })
    const onStepOne = fixtureOnStepOne.current
    if (onStepOne !== undefined) await onStepOne(actual, prompt, spec)
    return {
      childId: actual,
      localAgent: agent,
      result: Promise.resolve({ stopReason: 'completed' }),
      dispose: async () => {
        disposed.push(actual)
      },
    }
  }

  const fixtureStart: { current: (args: readonly unknown[]) => unknown } = {
    current: () => undefined,
  }
  ctx.subagents = {
    startActivation,
    // 旧 start 签名(rc.1 dormant)仍会被 applySkills 包装;测试注入本次 run 的返回值。
    start: async (...args: never[]) => fixtureStart.current(args),
  }

  applyKnowledgePrompt(ctx as never)
  applyPolicy(ctx as never)
  applyPresentAs(ctx as never)
  applySkills(ctx as never)
  const disposeTools = registerKnowledgeQueryTools(ctx)

  const packageHost = createAgentPackageHost({
    profileDir,
    takenSlugs: () => [],
    createRuntime: async (start): Promise<AgentPackageTurnRuntime> => ({
      slug: start.manifest.slug,
      packageDir: start.packageDir,
      workspaceRoot: start.workspaceRoot,
      skillScripts: [],
      runSkillScript: async () => ({ text: '' }),
    }),
    stopRuntime: async () => undefined,
  })
  const packageDetail = await packageHost.findInvocable(PACKAGE_SLUG)
  if (packageDetail === undefined) throw new Error('fixture package missing')

  const fixture: LineageFixture = {
    root,
    profileDir,
    workspaceRoot,
    knowledgeHost,
    storage,
    packageHost,
    packageDetail,
    ctx,
    rootAgent,
    agents,
    attachments,
    frozenTurnKb,
    childTurnKnowledge,
    sessionKnowledge,
    anchors,
    promptContexts,
    events,
    registeredTools,
    emitted,
    activations,
    disposed,
    stepPrompts,
    get providerChildId() {
      return providerRef.current
    },
    set providerChildId(next) {
      providerRef.current = next
    },
    set onStepOne(next) {
      fixtureOnStepOne.current = next
    },
    get onStepOne() {
      return fixtureOnStepOne.current
    },
    emit,
    waterfall,
    promptFor,
    visibleTools(agent) {
      return (agent.ctx.get('tools')?.schemas() ?? []).flatMap(schema => (schema.name ? [schema.name] : []))
    },
    guardReason(agent, name, args) {
      const execution = { name, arguments: args, agent };
      for (const guard of globalGuards) {
        const reason = guard(execution);
        if (reason !== undefined) return reason
      }
      const local = agent.ctx.get('tools')?.guards ?? []
      for (const guard of local) {
        const reason = guard(execution)
        if (reason !== undefined) return reason
      }
      return undefined
    },
    localGuardReason(agent, name, args) {
      const execution = { name, arguments: args, agent };
      for (const guard of agent.ctx.get('tools')?.guards ?? []) {
        const reason = guard(execution)
        if (reason !== undefined) return reason
      }
      return undefined
    },
    ensureAgent,
    startActivation,
    async createKb(name, docs) {
      const sourceDir = join(root, `source-${String(roots.length)}-${String(Date.now())}-${name.replaceAll(/[^\w-]/gu, '_')}`)
      mkdirSync(sourceDir, { recursive: true })
      const record = await knowledgeHost.create({ name, sourceDir })
      await knowledgeHost.sync(record.id)
      await knowledgeHost.update(record.id, { watchPaused: true })
      let index = 0
      for (const contents of docs) {
        index += 1
        await storage.upsertDocument(record.id, chunkedDoc(`doc-${String(index)}.md`, contents))
      }
      return { id: record.id, name }
    },
    async dispatchPackage(input) {
      const dispatched = await packageHost.dispatch({
        ctx: ctx as never,
        sessionId: ROOT_SESSION,
        pkg: packageDetail,
        remainder: '按知识库回答',
        ...(input.clientMessageId === undefined ? {} : { clientMessageId: input.clientMessageId }),
        ...(input.followupId === undefined ? {} : { followupId: input.followupId }),
        ...(input.turnKnowledge === undefined ? {} : { turnKnowledge: input.turnKnowledge }),
        resolveParent: async () => rootAgent,
      } as never)
      return dispatched
    },
    async dispatchLegacy(input) {
      const dispatched = await dispatchAt({
        host: legacyAgentsHost(),
        ctx: ctx as never,
        sessionId: ROOT_SESSION,
        name: LEGACY_AGENT,
        remainder: '按知识库回答',
        clientMessageId: input.clientMessageId ?? 'legacy-card',
        resolveParent: async () => rootAgent,
        ...(input.followupId === undefined ? {} : { followupId: input.followupId }),
        ...(input.turnKnowledge === undefined ? {} : { turnKnowledge: input.turnKnowledge }),
      } as never)
      return { text: dispatched.text, afterIdle: dispatched.afterIdle }
    },
    async legacyStart(input) {
      const child = ensureAgent(input.childId, ROOT_SESSION)
      fixtureStart.current = () => ({
        localAgent: child,
        result: Promise.resolve({ stopReason: 'completed' }),
        dispose: async () => undefined,
      })
      ctx.huaanworkAgentRequest.current = {
        name: LEGACY_AGENT,
        allow: input.allow,
        persona: input.persona ?? '你是旧目录知识库助手。',
      }
      await ctx.subagents.start('legacy-start', { request: { prompt: [], parent: rootAgent } } as never)
    },
    teamInput(overrides = {}) {
      return {
        ctx: ctx as never,
        sessionId: ROOT_SESSION,
        teamRunId: 'team-run-knowledge',
        pkg: packageDetail,
        remainder: '按知识库回答',
        resolveParent: async () => rootAgent,
        ...overrides,
      }
    },
    async executeTool(sessionId, name, args) {
      const agent = agents.get(sessionId)
      if (agent === undefined) throw new Error(`agent ${sessionId} is missing`)
      const visible = fixture.visibleTools(agent).includes(name)
      const execution = { name, arguments: args, agent, callId: `call-${name}-${sessionId}` }
      const decision = (await waterfall('tools/pre-execute', execution, async () => ({ kind: 'allow' }))) as Decision
      if (decision.kind !== 'allow') return { visible, decision }
      const guard = fixture.guardReason(agent, name, args)
      if (guard !== undefined) return { visible, decision, guard }
      const tool = registeredTools.get(name)
      if (tool === undefined) throw new Error(`tool ${name} is not registered`)
      try {
        const result = await tool.execute(args, { agent: { session: { id: sessionId } }, callId: execution.callId })
        return { visible, decision, result: JSON.parse(result.text) as Record<string, any> }
      } catch (error) {
        return { visible, decision, error: error instanceof Error ? error.message : String(error) }
      }
    },
    citations(sessionId = ROOT_SESSION) {
      return readSessionCitations(profileDir, sessionId)
    },
    freeze(sessionId, kbs) {
      const knowledge = frozenOf(kbs)
      frozenTurnKb.set(sessionId, knowledge)
      return knowledge
    },
  }
  ;(fixture as unknown as { disposeTools: () => void }).disposeTools = disposeTools
  return fixture
}

it('agentPackageChildAttachmentNames merges kb tools only when the allow list includes them', () => {
  expect(AGENT_PACKAGE_CHILD_TOOLS).toEqual(['agent_http', 'agent_skill_run', 'subagent'])
  expect(agentPackageChildAttachmentNames(['agent_http', 'subagent'], ['mcp__demo__echo'])).toEqual([
    'agent_http',
    'subagent',
    'mcp__demo__echo',
  ])
  const withKb = agentPackageChildAttachmentNames(
    ['agent_http', 'subagent', ...KB_QUERY_TOOLS],
    ['mcp__demo__echo'],
  )
  expect(withKb).toEqual(['agent_http', 'subagent', ...KB_QUERY_TOOLS, 'mcp__demo__echo'])
})

describe('frozen knowledge lineage through five subagent paths', () => {
  it('first message @package-slug sees this turn’s KB in Step 1, searches it, and cites the followup id', async () => {
    const fixture = await createFixture()
    const kb = await fixture.createKb('甲库', [['甲库 共同关键词 一'], ['甲库 共同关键词 二']])
    const turnKnowledge = fixture.freeze(ROOT_SESSION, [kb])
    fixture.onStepOne = async (childId) => {
      const search = await fixture.executeTool(childId, 'kb_search', { query: CITATION_QUERY })
      expect(search.visible).toBe(true)
      expect(search.guard).toBeUndefined()
      expect(search.decision.kind).toBe('allow')
      expect(search.result?.results?.length).toBeGreaterThan(0)
    }
    const dispatched = await fixture.dispatchPackage({ followupId: 'fu-first', turnKnowledge })
    const child = fixture.activations.at(-1)!
    expect(child.prompt).toContain('甲库')
    expect(child.prompt).toContain(kb.id)
    expect(child.prompt).not.toContain('docCount')
    expect(fixture.attachments.sessionAgentTools.get(child.childId)?.has('kb_search')).toBe(true)
    const citations = await fixture.citations()
    expect(citations.length).toBeGreaterThan(0)
    expect(citations.every(citation => citation.clientMessageId === 'fu-first')).toBe(true)
    expect(citations[0]).toMatchObject({ kbId: kb.id })
    await dispatched.afterIdle()
    expect(fixture.childTurnKnowledge.has(child.childId)).toBe(false)
    expect(fixture.attachments.sessionAgentTools.get(child.childId)?.has('kb_search') ?? false).toBe(false)
  })

  it('first message @legacy-agent sees this turn’s KB in Step 1 and cites the followup id', async () => {
    const fixture = await createFixture()
    const kb = await fixture.createKb('甲库', [['甲库 共同关键词 一']])
    const turnKnowledge = fixture.freeze(ROOT_SESSION, [kb])
    fixture.onStepOne = async (childId) => {
      const search = await fixture.executeTool(childId, 'kb_search', { query: CITATION_QUERY })
      expect(search.visible).toBe(true)
      expect(search.decision.kind).toBe('allow')
      expect(search.result?.results?.length).toBeGreaterThan(0)
    }
    const dispatched = await fixture.dispatchLegacy({ followupId: 'fu-legacy-first', turnKnowledge })
    const child = fixture.activations.at(-1)!
    expect(child.prompt).toContain('甲库')
    const citations = await fixture.citations()
    expect(citations[0]).toMatchObject({ kbId: kb.id, clientMessageId: 'fu-legacy-first' })
    await dispatched.afterIdle()
    expect(fixture.childTurnKnowledge.has(child.childId)).toBe(false)
  })

  it('switching kb-1 → kb-2 uses only kb-2, and clearing to [] before the next claim never bleeds kb-1', async () => {
    const fixture = await createFixture()
    const kb1 = await fixture.createKb('甲库', [['甲库 共同关键词 一']])
    const kb2 = await fixture.createKb('乙库', [['乙库 共同关键词 一']])
    // 父会话第 2 轮已冻结 kb-2：新 @ 的 Step 1 只出现 kb-2。
    const secondTurn = fixture.freeze(ROOT_SESSION, [kb2])
    fixture.onStepOne = async (childId) => {
      const search = await fixture.executeTool(childId, 'kb_search', { query: CITATION_QUERY })
      expect(search.decision.kind).toBe('allow')
      const hits = (search.result?.results ?? []) as Array<{ kbId: string }>
      expect(hits.length).toBeGreaterThan(0)
      expect(hits.every(hit => hit.kbId === kb2.id)).toBe(true)
    }
    const switched = await fixture.dispatchPackage({ followupId: 'fu-kb2', turnKnowledge: secondTurn })
    expect(fixture.activations.at(-1)!.prompt).toContain('乙库')
    expect(fixture.activations.at(-1)!.prompt).not.toContain('甲库')
    await switched.afterIdle()

    // 清空挂载后的第一条 @：父会话第 2 轮 claim 尚未覆盖旧冻结 kb-1，
    // 但本次 turnKnowledge 是确定的空对象，Step 1 必须精确命中空集。
    fixture.freeze(ROOT_SESSION, [kb1])
    fixture.onStepOne = undefined
    const clearedPackage = await fixture.dispatchPackage({
      followupId: 'fu-cleared',
      turnKnowledge: EMPTY_TURN_KNOWLEDGE,
    })
    const packageChild = fixture.activations.at(-1)!
    expect(packageChild.prompt).toBe('')
    expect(fixture.visibleTools(fixture.agents.get(packageChild.childId)!)).not.toContain('kb_search')
    const packageAttempt = await fixture.executeTool(packageChild.childId, 'kb_search', { query: CITATION_QUERY })
    expect(packageAttempt.visible).toBe(false)
    expect(packageAttempt.decision.kind).toBe('deny')
    expect(packageAttempt.result).toBeUndefined()
    await clearedPackage.afterIdle()

    const clearedLegacy = await fixture.dispatchLegacy({
      followupId: 'fu-cleared-legacy',
      turnKnowledge: EMPTY_TURN_KNOWLEDGE,
    })
    const legacyChild = fixture.activations.at(-1)!
    expect(legacyChild.prompt).toBe('')
    expect(fixture.visibleTools(fixture.agents.get(legacyChild.childId)!)).not.toContain('kb_search')
    const legacyAttempt = await fixture.executeTool(legacyChild.childId, 'kb_search', { query: CITATION_QUERY })
    expect(legacyAttempt.visible).toBe(false)
    expect(legacyAttempt.decision.kind).toBe('deny')
    await clearedLegacy.afterIdle()
    expect(fixture.childTurnKnowledge.has(legacyChild.childId)).toBe(false)
  })

  it('team members, depth-2 grandchildren, explore, test-fix, and ordinary nested children can all search frozen KBs', async () => {
    const fixture = await createFixture()
    const kb = await fixture.createKb('甲库', [['甲库 共同关键词 一']])
    const turnKnowledge = fixture.freeze(ROOT_SESSION, [kb])
    const seen: Array<{ path: string; ok: boolean }> = []
    let currentPath = ''

    // ① dispatchTeamMember：父会话冻结集 → 成员 Step 1 + 检索 + 引用本次 clientMessageId。
    currentPath = 'team'
    fixture.onStepOne = async (childId) => {
      const search = await fixture.executeTool(childId, 'kb_search', { query: CITATION_QUERY })
      seen.push({ path: currentPath, ok: search.decision.kind === 'allow' })
    }
    const member = await fixture.packageHost.dispatchTeamMember(
      fixture.teamInput({ clientMessageId: 'team-fu' }) as never,
    )
    expect(member.stopReason).toBe('completed')
    const teamActivation = fixture.activations.at(-1)!
    expect(teamActivation.prompt).toContain('甲库')
    expect(fixture.childTurnKnowledge.has(teamActivation.childId)).toBe(false)
    expect(fixture.attachments.sessionAgentTools.get(teamActivation.childId)?.has('kb_search') ?? false).toBe(false)
    const teamCitations = await fixture.citations()
    expect(teamCitations.some(citation => citation.clientMessageId === 'team-fu' && citation.kbId === kb.id)).toBe(true)

    // ② dispatch() 的包儿童再派深度 2 孙代：复制父条目同一引用并挂载。
    currentPath = 'dispatch'
    const dispatched = await fixture.dispatchPackage({ followupId: 'fu-pkg', turnKnowledge })
    const packageChild = fixture.activations.at(-1)!
    expect(packageChild.prompt).toContain('甲库')
    const parentEntry = fixture.childTurnKnowledge.get(packageChild.childId)
    expect(parentEntry).toBeDefined()
    currentPath = 'grandchild'
    fixture.onStepOne = async (childId) => {
      const search = await fixture.executeTool(childId, 'kb_search', { query: CITATION_QUERY })
      seen.push({ path: currentPath, ok: search.decision.kind === 'allow' })
    }
    const grandchildAgent = await fixture.startActivation({
      provider: 'spawn',
      label: 'nested-grandchild',
      request: { prompt: [], parent: fixture.agents.get(packageChild.childId) },
      delivery: 'parent',
    }) as { childId: string }
    expect(fixture.childTurnKnowledge.get(grandchildAgent.childId)).toBe(parentEntry)
    expect(fixture.stepPrompts.get(grandchildAgent.childId)).toContain('甲库')
    expect(fixture.visibleTools(fixture.agents.get(grandchildAgent.childId)!)).toContain('kb_search')

    // ③ explore：agent/created 早于 subagent/start 的两阶段派发。
    fixture.onStepOne = async (childId) => {
      const search = await fixture.executeTool(childId, 'kb_search', { query: CITATION_QUERY })
      seen.push({ path: 'explore', ok: search.decision.kind === 'allow' })
    }
    await fixture.waterfall(
      'tools/pre-execute',
      { name: 'skill', arguments: { name: 'explore' }, agent: fixture.rootAgent },
      async () => ({ kind: 'allow' }),
    )
    await fixture.waterfall(
      'tools/pre-execute',
      { name: 'subagent', arguments: { prompt: 'read' }, agent: fixture.rootAgent },
      async () => ({ kind: 'allow' }),
    )
    await fixture.waterfall(
      'tools/execute',
      { name: 'subagent', arguments: { prompt: 'read' }, agent: fixture.rootAgent },
      async () =>
        fixture.startActivation({
          provider: 'spawn',
          label: 'explore',
          request: { prompt: [], parent: fixture.rootAgent },
          delivery: 'parent',
        }),
    )
    const exploreChild = fixture.activations.at(-1)!
    expect(fixture.stepPrompts.get(exploreChild.childId)).toContain('甲库')
    expect(fixture.visibleTools(fixture.agents.get(exploreChild.childId)!)).toEqual(
      expect.arrayContaining(['read', 'glob', 'grep', 'kb_search']),
    )
    expect(fixture.visibleTools(fixture.agents.get(exploreChild.childId)!)).not.toContain('bash')
    fixture.emit('subagent/end', { id: exploreChild.childId, runId: `upstream-${exploreChild.childId}`, stopReason: 'completed' })
    expect(fixture.attachments.sessionAgentTools.get(exploreChild.childId)?.has('kb_search') ?? false).toBe(false)
    expect(fixture.childTurnKnowledge.has(exploreChild.childId)).toBe(false)

    // ④ test-fix：同样的两阶段派发，白名单含 shell 与 kb_*。
    fixture.onStepOne = async (childId) => {
      const search = await fixture.executeTool(childId, 'kb_search', { query: CITATION_QUERY })
      seen.push({ path: 'test-fix', ok: search.decision.kind === 'allow' })
    }
    await fixture.waterfall(
      'tools/pre-execute',
      { name: 'skill', arguments: { name: 'test-fix' }, agent: fixture.rootAgent },
      async () => ({ kind: 'allow' }),
    )
    await fixture.waterfall(
      'tools/pre-execute',
      { name: 'subagent', arguments: { prompt: 'test' }, agent: fixture.rootAgent },
      async () => ({ kind: 'allow' }),
    )
    await fixture.waterfall(
      'tools/execute',
      { name: 'subagent', arguments: { prompt: 'test' }, agent: fixture.rootAgent },
      async () =>
        fixture.startActivation({
          provider: 'spawn',
          label: 'test-fix',
          request: { prompt: [], parent: fixture.rootAgent },
          delivery: 'parent',
        }),
    )
    const testFixChild = fixture.activations.at(-1)!
    expect(fixture.visibleTools(fixture.agents.get(testFixChild.childId)!)).toEqual(
      expect.arrayContaining(['read', 'kb_search', 'bash']),
    )
    fixture.emit('subagent/end', { id: testFixChild.childId, runId: `upstream-${testFixChild.childId}` })
    expect(fixture.childTurnKnowledge.has(testFixChild.childId)).toBe(false)

    // ⑤ 普通嵌套子代理：无技能类型、无包请求，仍继承根冻结集。
    fixture.onStepOne = async (childId) => {
      const search = await fixture.executeTool(childId, 'kb_search', { query: CITATION_QUERY })
      seen.push({ path: 'nested', ok: search.decision.kind === 'allow' })
    }
    await fixture.startActivation({
      provider: 'spawn',
      label: 'nested',
      request: { prompt: [], parent: fixture.rootAgent },
      delivery: 'parent',
    })
    const nestedChild = fixture.activations.at(-1)!
    expect(fixture.stepPrompts.get(nestedChild.childId)).toContain('甲库')
    expect(fixture.visibleTools(fixture.agents.get(nestedChild.childId)!)).toContain('kb_search')

    expect(seen.map(entry => entry.path)).toEqual(
      expect.arrayContaining(['team', 'dispatch', 'grandchild', 'explore', 'test-fix', 'nested']),
    )
    expect(seen.every(entry => entry.ok)).toBe(true)
    await dispatched.afterIdle()
    // dispatch() 收尾按对象引用清掉预留 id、实际 id 与深度 2 孙代条目及其附件。
    expect(fixture.childTurnKnowledge.has(packageChild.childId)).toBe(false)
    expect(fixture.childTurnKnowledge.has(grandchildAgent.childId)).toBe(false)
    expect(
      fixture.attachments.sessionAgentTools.get(grandchildAgent.childId)?.has('kb_search') ?? false,
    ).toBe(false)
  })

  it('provider child-id swap: the new id’s Step 1 already has the KB, searches, and cites the followup id; reserved id is cleaned', async () => {
    const fixture = await createFixture()
    const kb = await fixture.createKb('甲库', [['甲库 共同关键词 一']])
    const turnKnowledge = fixture.freeze(ROOT_SESSION, [kb])
    fixture.providerChildId = reserved => (reserved === undefined ? undefined : `actual-${reserved}`)
    fixture.onStepOne = async (childId) => {
      const search = await fixture.executeTool(childId, 'kb_search', { query: CITATION_QUERY })
      expect(search.decision.kind).toBe('allow')
      expect(search.result?.results?.length).toBeGreaterThan(0)
    }
    const dispatched = await fixture.dispatchPackage({ followupId: 'fu-swap', turnKnowledge })
    const activation = fixture.activations.at(-1)!
    expect(activation.childId).toBe(`actual-${activation.reservedChildId}`)
    expect(activation.prompt).toContain('甲库')
    expect(fixture.childTurnKnowledge.has(activation.reservedChildId!)).toBe(false)
    expect(
      fixture.attachments.sessionAgentTools.get(activation.reservedChildId!)?.has('kb_search') ?? false,
    ).toBe(false)
    expect(fixture.childTurnKnowledge.has(activation.childId)).toBe(true)
    const citations = await fixture.citations()
    expect(citations[0]).toMatchObject({ kbId: kb.id, clientMessageId: 'fu-swap' })
    await dispatched.afterIdle()
    expect(fixture.childTurnKnowledge.has(activation.childId)).toBe(false)
    expect(fixture.attachments.sessionAgentTools.get(activation.childId)?.has('kb_search') ?? false).toBe(false)
  })

  it('without a mounted KB every path hides kb_search and the executor denies it', async () => {
    const fixture = await createFixture()
    // 未挂库：根会话没有冻结集。
    const dispatched = await fixture.dispatchPackage({
      followupId: 'fu-none',
      turnKnowledge: EMPTY_TURN_KNOWLEDGE,
    })
    const packageChild = fixture.activations.at(-1)!
    expect(packageChild.prompt).toBe('')
    expect(fixture.visibleTools(fixture.agents.get(packageChild.childId)!)).not.toContain('kb_search')
    const packageAttempt = await fixture.executeTool(packageChild.childId, 'kb_search', { query: CITATION_QUERY })
    expect(packageAttempt.visible).toBe(false)
    expect(packageAttempt.decision.kind).toBe('deny')
    await dispatched.afterIdle()

    const legacy = await fixture.dispatchLegacy({
      followupId: 'fu-none-legacy',
      turnKnowledge: EMPTY_TURN_KNOWLEDGE,
    })
    const legacyChild = fixture.activations.at(-1)!
    expect(legacyChild.prompt).toBe('')
    expect((await fixture.executeTool(legacyChild.childId, 'kb_search', { query: CITATION_QUERY })).decision.kind).toBe('deny')
    await legacy.afterIdle()

    const member = await fixture.packageHost.dispatchTeamMember({
      ...(fixture.teamInput() as never),
    } as never)
    expect(member.stopReason).toBe('completed')
    const teamChild = fixture.activations.at(-1)!
    expect(teamChild.prompt).toBe('')
    expect((await fixture.executeTool(teamChild.childId, 'kb_search', { query: CITATION_QUERY })).visible).toBe(false)

    await fixture.waterfall(
      'tools/pre-execute',
      { name: 'skill', arguments: { name: 'explore' }, agent: fixture.rootAgent },
      async () => ({ kind: 'allow' }),
    )
    await fixture.waterfall(
      'tools/pre-execute',
      { name: 'subagent', arguments: { prompt: 'read' }, agent: fixture.rootAgent },
      async () => ({ kind: 'allow' }),
    )
    await fixture.waterfall(
      'tools/execute',
      { name: 'subagent', arguments: { prompt: 'read' }, agent: fixture.rootAgent },
      async () =>
        fixture.startActivation({
          provider: 'spawn',
          label: 'explore',
          request: { prompt: [], parent: fixture.rootAgent },
          delivery: 'parent',
        }),
    )
    const exploreChild = fixture.activations.at(-1)!
    expect(exploreChild.prompt).toBe('')
    const exploreAttempt = await fixture.executeTool(exploreChild.childId, 'kb_search', { query: CITATION_QUERY })
    expect(exploreAttempt.visible).toBe(false)
    expect(exploreAttempt.decision.kind).toBe('deny')
    expect(
      fixture.localGuardReason(fixture.agents.get(exploreChild.childId)!, 'kb_search', { query: CITATION_QUERY }),
    ).toMatch(/huaanwork-explore/u)

    await fixture.startActivation({
      provider: 'spawn',
      label: 'nested',
      request: { prompt: [], parent: fixture.rootAgent },
      delivery: 'parent',
    })
    const nestedChild = fixture.activations.at(-1)!
    expect(nestedChild.prompt).toBe('')
    expect((await fixture.executeTool(nestedChild.childId, 'kb_search', { query: CITATION_QUERY })).decision.kind).toBe('deny')
  })

  it('keeps {{quarter}} literal, does not expose a doc count, is stable after a rename, and skips the organize slot', async () => {
    const fixture = await createFixture()
    const kb = await fixture.createKb('{{季度报告}}', [['甲库 共同关键词 一']])
    fixture.freeze(ROOT_SESSION, [kb])
    const entry = fixture.promptContexts.find(candidate => candidate.name === KNOWLEDGE_PROMPT_NAME)
    expect(entry).toBeDefined()
    expect(entry?.order).toBe(KNOWLEDGE_PROMPT_ORDER)
    expect(entry?.required).toBe(true)
    expect(entry?.interpolate).toBe(false)
    const first = fixture.promptFor(ROOT_SESSION)
    expect(first).toContain('{{季度报告}}')
    expect(first).toContain(kb.id)
    expect(first).not.toMatch(/docCount|文档数/u)

    // 回合中改名：已采样对象不随宿主改名变化；提示词每步重算但读同一冻结对象。
    await fixture.knowledgeHost.update(kb.id, { name: '年度报告' })
    const second = fixture.promptFor(ROOT_SESSION)
    expect(second).toContain('{{季度报告}}')
    expect(second).not.toContain('年度报告')
    expect(second).toBe(first)

    // 整理槽永远不带查询说明。
    expect(fixture.promptFor(`huaanwork-kb-org-${kb.id}`)).toBe('')
    expect(fixture.promptFor('huaanwork-kb-org-missing')).toBe('')
  })

  it('the dormant legacy start wrapper attaches kb tools only when allow carries them and the snapshot is non-empty', async () => {
    const fixture = await createFixture()

    // allow 不含 kb_*:包装器不得因挂载冻结集而把检索面塞给子会话。
    await fixture.legacyStart({ allow: ['read', 'subagent'], childId: 'legacy-start-plain' })
    expect(fixture.attachments.sessionAgentTools.get('legacy-start-plain')?.has('kb_search') ?? false).toBe(false)

    // allow 含 kb_* 但该子会话没有冻结集(无库回合):同样不挂。
    await fixture.legacyStart({
      allow: ['read', 'subagent', ...KB_QUERY_TOOLS],
      childId: 'legacy-start-no-kb',
    })
    expect(fixture.attachments.sessionAgentTools.get('legacy-start-no-kb')?.has('kb_search') ?? false).toBe(false)

    // allow 含 kb_* 且该子会话冻结集非空:只挂 allow ∩ KB_QUERY_TOOLS。
    fixture.childTurnKnowledge.set('legacy-start-with-kb', {
      rootSessionId: ROOT_SESSION,
      clientMessageId: 'fu-legacy-start',
      knowledge: frozenOf([{ id: 'kb-1', name: '甲库' }]),
    })
    await fixture.legacyStart({
      allow: ['read', ...KB_QUERY_TOOLS],
      childId: 'legacy-start-with-kb',
    })
    const attached = [...(fixture.attachments.sessionAgentTools.get('legacy-start-with-kb') ?? [])]
    expect(attached).toEqual(expect.arrayContaining([...KB_QUERY_TOOLS]))
  })

  it('session/disposed is global and clears only that session’s memory state, leaving the default mount file intact', async () => {
    const fixture = await createFixture()
    const disposedEntries = fixture.events['session/disposed'] ?? []
    expect(disposedEntries.length).toBeGreaterThan(0)
    expect(disposedEntries.every(entry => entry.global)).toBe(true)

    const childId = 'disposed-child'
    registerChildSession(ROOT_SESSION, childId)
    attachAgentTools(fixture.attachments, childId, KB_QUERY_TOOLS)
    fixture.childTurnKnowledge.set(childId, {
      rootSessionId: ROOT_SESSION,
      clientMessageId: 'fu-disposed',
      knowledge: frozenOf([{ id: 'kb-1', name: '甲库' }]),
    })
    fixture.sessionKnowledge.set(childId, { kbIds: ['kb-1'], version: 3 })
    const mountPath = join(fixture.profileDir, SESSION_KNOWLEDGE_FILE)
    writeFileSync(mountPath, '{"root-session":["kb-1"],"disposed-child":["kb-1"]}\n', 'utf8')
    const before = readFileSync(mountPath, 'utf8')

    fixture.emit('session/disposed', { id: childId })

    expect(fixture.attachments.sessionAgentTools.get(childId)?.has('kb_search') ?? false).toBe(false)
    expect(fixture.childTurnKnowledge.has(childId)).toBe(false)
    expect(parentSessionOf(childId)).toBeUndefined()
    expect(fixture.sessionKnowledge.get(childId)).toEqual({ kbIds: ['kb-1'], version: 3 })
    expect(existsSync(mountPath)).toBe(true)
    expect(readFileSync(mountPath, 'utf8')).toBe(before)
  })
})
