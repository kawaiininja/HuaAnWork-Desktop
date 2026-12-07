/**
 * M1-3 Task 3: 四条只读检索工具、半径窗口、引用写入与 `knowledge/citation` 推送。
 *
 * 规格依据：docs/superpowers/specs/2026-11-24-knowledge-base-design.md §7.2 / §9.1 / §9.2。
 *
 * 覆盖：
 * - 冻结集之外的库不能搜到；途中删库时搜索跳过、定向读返回 `knowledge-base-removed`；
 * - 半径 1 返回目标片前后各一片（文首只有后一片）、半径 5 最多 11 片；
 * - 深度 2 孙代上溯到根冻结集；子会话专属 `childTurnKnowledge` 命中时不回查 turnAnchors；
 * - 无 `clientMessageId` 时工具仍返回结果，但不落盘、不推送；
 * - `wiki-reset-pending` 拒读、路径穿越/符号链接/超限拒绝、来源目录不可用透传；
 * - 引用按根会话落盘，成功追加后推送 `knowledge/citation`。
 */
import { createHash } from 'node:crypto'
import {
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'

import type { RpcEvent } from '../../src/client-huaanwork/rpc-types.ts'
import {
  attachAgentTools,
  emptyAttachments,
  type AttachmentMaps,
} from '../../src/huaanwork-guardrails/agent-attachments.ts'
import {
  registerChildSession,
  resetChildSessionRegistry,
  SESSION_CHAIN_MAX_DEPTH,
  sessionChainOf,
} from '../../src/huaanwork-host/child-sessions.ts'
import {
  createKnowledgeHost,
  type KnowledgeHost,
} from '../../src/huaanwork-host/knowledge/host.ts'
import { setKnowledgeHost } from '../../src/huaanwork-host/knowledge/host-ref.ts'
import type { ChildTurnKnowledge, FrozenTurnKnowledge } from '../../src/huaanwork-host/knowledge/freeze.ts'
import {
  KB_LIST_DOCS_DEFAULT_LIMIT,
  KB_LIST_DOCS_MAX_LIMIT,
  KB_READ_CHUNK_DEFAULT_WINDOW,
  KB_READ_CHUNK_MAX_WINDOW,
  KB_READ_WIKI_DEFAULT_PATH,
  KB_SEARCH_DEFAULT_TOP_K,
  KB_SEARCH_MAX_TOP_K,
  registerKnowledgeQueryTools,
  resolveMountedKnowledgeContext,
} from '../../src/huaanwork-host/knowledge/query-tools.ts'
import { readSessionCitations } from '../../src/huaanwork-host/knowledge/session-store.ts'
import type { KnowledgeCitation } from '../../src/huaanwork-host/knowledge/session-store.ts'
import { createKnowledgeStorageClient, type KnowledgeStorageClient } from '../../src/huaanwork-host/knowledge/storage-client.ts'
import { tokenizeForFts } from '../../src/huaanwork-host/knowledge/tokenizer.ts'
import { KB_QUERY_TOOLS } from '../../src/huaanwork-host/knowledge/tool-names.ts'
import type { UpsertDocumentInput } from '../../src/huaanwork-host/knowledge/types.ts'
import { createTurnAnchorStore, type TurnAnchorStore } from '../../src/huaanwork-host/turn-anchors.ts'
import {
  neutralKnowledgeRootPath,
  neutralKnowledgeWikiRootPath,
} from '../../src/huaanwork-host/workspace-state.ts'

type AgentRef = { readonly session?: { readonly id?: string } }

interface ToolDefinition {
  readonly name: string
  execute(args: Record<string, unknown>, exec: { readonly agent?: AgentRef; readonly callId?: string }): Promise<{ text: string }>
}

interface KbRef {
  readonly id: string
  readonly name: string
}

interface QueryFixture {
  readonly root: string
  readonly profileDir: string
  readonly host: KnowledgeHost
  readonly storage: KnowledgeStorageClient
  readonly kbA: KbRef
  readonly kbB: KbRef
  readonly kbC: KbRef
  readonly frozenTurnKb: Map<string, FrozenTurnKnowledge>
  readonly childTurnKnowledge: Map<string, ChildTurnKnowledge>
  readonly anchors: TurnAnchorStore
  readonly attachments: AttachmentMaps
  readonly emitted: RpcEvent[]
  readonly registered: Map<string, ToolDefinition>
  readonly ctx: Record<string, unknown>
  readonly disposeTools: () => void
}

const dirs: string[] = []
const hosts: KnowledgeHost[] = []
let clearHost: (() => void) | undefined
let activeFixture: QueryFixture | undefined

afterEach(async () => {
  activeFixture?.disposeTools()
  activeFixture = undefined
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
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function makeRoot(prefix: string): string {
  const root = mkdtempSync(join(tmpdir(), prefix))
  dirs.push(root)
  return root
}

function chunkedDoc(relPath: string, contents: readonly string[], extractConfigHash = 'cfg-1'): UpsertDocumentInput {
  return {
    relPath,
    normPath: relPath,
    sha256: `sha-${relPath}-${String(contents.length)}`,
    size: contents.join('').length,
    mtimeMs: 1000,
    format: 'md',
    extractMode: 'text',
    extractConfigHash,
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

/** 每个用例一个真实 host + 三个空源目录库；文档全部经 Storage 直接写入以精确控制切片。 */
async function createFixture(): Promise<QueryFixture> {
  const root = makeRoot('kb-query-tools-')
  const profileDir = join(root, 'profile')
  mkdirSync(profileDir, { recursive: true })
  const storage = createKnowledgeStorageClient()
  const host = createKnowledgeHost({ profileDir, storageOverrideForTest: storage })
  hosts.push(host)
  await host.start()

  const makeKb = async (name: string, dirName: string): Promise<KbRef> => {
    const sourceDir = join(root, dirName)
    mkdirSync(sourceDir, { recursive: true })
    const record = await host.create({ name, sourceDir })
    await host.sync(record.id)
    // 文档全部由 Storage 直接写入：暂停监听，避免源目录对账把合成文档当「文件已消失」删掉。
    await host.update(record.id, { watchPaused: true })
    return { id: record.id, name }
  }
  const kbA = await makeKb('甲库', 'source-a')
  const kbB = await makeKb('乙库', 'source-b')
  const kbC = await makeKb('丙库', 'source-c')

  await storage.upsertDocument(kbA.id, chunkedDoc('a-one.md', ['甲库 共同关键词 一']))
  await storage.upsertDocument(kbA.id, chunkedDoc('a-two.md', ['甲库 共同关键词 二']))
  await storage.upsertDocument(kbB.id, chunkedDoc('b-one.md', ['乙库 共同关键词 一']))
  await storage.upsertDocument(kbB.id, chunkedDoc('b-two.md', ['乙库 共同关键词 二']))
  await storage.upsertDocument(kbC.id, chunkedDoc('c-one.md', ['丙库 共同关键词 一']))

  const frozenTurnKb = new Map<string, FrozenTurnKnowledge>()
  const childTurnKnowledge = new Map<string, ChildTurnKnowledge>()
  const anchors = createTurnAnchorStore()
  const attachments = emptyAttachments()
  const emitted: RpcEvent[] = []
  const registered = new Map<string, ToolDefinition>()
  const ctx: Record<string, unknown> = {
    tools: {
      register(definition: unknown): () => void {
        const tool = definition as ToolDefinition
        registered.set(tool.name, tool)
        return () => {
          registered.delete(tool.name)
        }
      },
    },
    huaanworkProfileDir: profileDir,
    huaanworkAttachments: attachments,
    huaanworkFrozenTurnKb: frozenTurnKb,
    huaanworkChildTurnKnowledge: childTurnKnowledge,
    huaanworkTurnAnchors: anchors,
    huaanworkEmit: (event: RpcEvent) => {
      emitted.push(event)
    },
    root: {},
  }
  clearHost = setKnowledgeHost(host)
  const fixture: QueryFixture = {
    root,
    profileDir,
    host,
    storage,
    kbA,
    kbB,
    kbC,
    frozenTurnKb,
    childTurnKnowledge,
    anchors,
    attachments,
    emitted,
    registered,
    ctx,
    disposeTools: registerKnowledgeQueryTools(ctx),
  }
  activeFixture = fixture
  return fixture
}

function freeze(fixture: QueryFixture, sessionId: string, kbs: readonly KbRef[]): FrozenTurnKnowledge {
  const knowledge: FrozenTurnKnowledge = Object.freeze({
    kbIds: Object.freeze(kbs.map(kb => kb.id)),
    kbs: Object.freeze(kbs.map(kb => Object.freeze({ id: kb.id, name: kb.name }))),
  })
  fixture.frozenTurnKb.set(sessionId, knowledge)
  return knowledge
}

function setAnchor(fixture: QueryFixture, sessionId: string, clientMessageId: string): void {
  fixture.anchors.notePreStep(
    sessionId,
    [{ role: 'user', id: clientMessageId, source: { kind: 'user' } }],
    new Date().toISOString(),
  )
}

function attach(fixture: QueryFixture, sessionId: string): void {
  attachAgentTools(fixture.attachments, sessionId, KB_QUERY_TOOLS)
}

async function runTool(
  fixture: QueryFixture,
  name: string,
  args: Record<string, unknown>,
  sessionId: string,
): Promise<Record<string, any>> {
  const tool = fixture.registered.get(name)
  if (tool === undefined) throw new Error(`tool ${name} is not registered`)
  const result = await tool.execute(args, { agent: { session: { id: sessionId } }, callId: `call-${name}` })
  return JSON.parse(result.text) as Record<string, any>
}

function citationKinds(citations: readonly KnowledgeCitation[]): string[] {
  return citations.map(citation => citation.kind)
}

it('registers exactly the four KB_QUERY_TOOLS and keeps the spec defaults', () => {
  expect([...KB_QUERY_TOOLS]).toEqual(['kb_list_docs', 'kb_search', 'kb_read_chunk', 'kb_read_wiki'])
  expect(KB_LIST_DOCS_DEFAULT_LIMIT).toBe(50)
  expect(KB_LIST_DOCS_MAX_LIMIT).toBe(200)
  expect(KB_SEARCH_DEFAULT_TOP_K).toBe(8)
  expect(KB_SEARCH_MAX_TOP_K).toBe(20)
  expect(KB_READ_CHUNK_DEFAULT_WINDOW).toBe(1)
  expect(KB_READ_CHUNK_MAX_WINDOW).toBe(5)
  expect(KB_READ_WIKI_DEFAULT_PATH).toBe('INDEX.md')
})

it('kb_search only searches the frozen set, appends chunk citations to the root session and emits knowledge/citation', async () => {
  const fixture = await createFixture()
  const session = 'session-root-search'
  freeze(fixture, session, [fixture.kbA, fixture.kbB])
  setAnchor(fixture, session, 'cm-search-1')
  attach(fixture, session)

  const all = await runTool(fixture, 'kb_search', { query: '共同关键词' }, session)
  expect(all.topK).toBe(KB_SEARCH_DEFAULT_TOP_K)
  const resultKbIds = new Set((all.results as Array<{ kbId: string }>).map(hit => hit.kbId))
  expect(resultKbIds).toEqual(new Set([fixture.kbA.id, fixture.kbB.id]))
  // 冻结集之外的丙库绝不出现在结果里。
  expect(resultKbIds.has(fixture.kbC.id)).toBe(false)
  for (const hit of all.results as Array<Record<string, unknown>>) {
    expect(typeof hit['chunkId']).toBe('string')
    expect(String(hit['chunkId'])).not.toBe('')
    expect(typeof hit['sha256']).toBe('string')
    expect(typeof hit['extractConfigHash']).toBe('string')
    expect(String(hit['excerpt']).length).toBeLessThanOrEqual(200)
  }

  const citations = await readSessionCitations(fixture.profileDir, session)
  expect(citations).toHaveLength(all.results.length)
  expect(citationKinds(citations)).toEqual(all.results.map(() => 'chunk'))
  for (const citation of citations) {
    if (citation.kind !== 'chunk') throw new Error('expected chunk citation')
    expect(citation.clientMessageId).toBe('cm-search-1')
    expect(citation.childSessionId).toBeUndefined()
    expect(citation.searchMode).toBe('fts')
  }
  expect(fixture.emitted).toHaveLength(all.results.length)
  for (const [index, event] of fixture.emitted.entries()) {
    expect(event).toMatchObject({
      event: 'knowledge/citation',
      sessionId: session,
      citation: (citations[index] as { kind: string }),
    })
  }

  // 同键去重压到队尾：重复检索不增加条目，但每次成功仍推送。
  const repeated = await runTool(fixture, 'kb_search', { query: '共同关键词' }, session)
  expect(repeated.results.length).toBe(all.results.length)
  expect(await readSessionCitations(fixture.profileDir, session)).toHaveLength(all.results.length)
  expect(fixture.emitted).toHaveLength(all.results.length * 2)

  // 显式 kbIds 先与冻结集求交：交为空不查库、不写引用。
  const outside = await runTool(fixture, 'kb_search', { query: '共同关键词', kbIds: [fixture.kbC.id] }, session)
  expect(outside.results).toEqual([])
  expect(outside.skippedKbIds).toEqual([fixture.kbC.id])
  expect(await readSessionCitations(fixture.profileDir, session)).toHaveLength(all.results.length)

  // 收窄到单库只返回该库。
  const onlyA = await runTool(fixture, 'kb_search', { query: '共同关键词', kbIds: [fixture.kbA.id], topK: 99 }, session)
  expect(onlyA.topK).toBe(KB_SEARCH_MAX_TOP_K)
  expect(new Set((onlyA.results as Array<{ kbId: string }>).map(hit => hit.kbId))).toEqual(new Set([fixture.kbA.id]))
})

it('passes each hit searchMode through the kb_search JSON and the persisted chunk citation (M2-3)', async () => {
  const fixture = await createFixture()
  const session = 'session-root-search-mode'
  freeze(fixture, session, [fixture.kbA])
  setAnchor(fixture, session, 'cm-search-mode')
  attach(fixture, session)
  // 状态机的模式判定由 host.search 负责；本用例只钉住 query-tools 的透传：
  // 命中里的 searchMode 必须原样进入工具 JSON 与落盘引用（含 hybrid）。
  const modes = ['hybrid', 'fts-backfilling', 'fts-fallback'] as const
  const hits = modes.map((searchMode, index) => ({
    kbId: fixture.kbA.id,
    kbName: fixture.kbA.name,
    docId: `doc-mode-${String(index)}`,
    relPath: `a-mode-${String(index)}.md`,
    sha256: `sha-mode-${String(index)}`,
    extractConfigHash: `cfg-mode-${String(index)}`,
    chunkId: `chunk-mode-${String(index)}`,
    ordinal: 0,
    headingPath: '第一章',
    locator: { kind: 'line' as const, startLine: 1, endLine: 2 },
    excerpt: `混合检索命中 ${String(index)}`,
    score: 0.5,
    stale: false,
    sourceUnavailable: false,
    searchMode,
  }))
  const searchSpy = vi.spyOn(fixture.host, 'search').mockResolvedValue(hits)
  try {
    const result = await runTool(fixture, 'kb_search', { query: '共同关键词' }, session)
    expect((result.results as Array<{ searchMode: string }>).map(hit => hit.searchMode)).toEqual([...modes])
    const citations = await readSessionCitations(fixture.profileDir, session)
    expect(citations).toHaveLength(modes.length)
    expect(citations.map(citation => (citation as { searchMode?: string }).searchMode)).toEqual([...modes])
  } finally {
    searchSpy.mockRestore()
  }
})

it('logs citation append failures without failing the search turn', async () => {
  const fixture = await createFixture()
  const session = 'invalid/session'
  const logs: string[] = []
  fixture.ctx.huaanworkLogger = (message: string) => logs.push(message)
  freeze(fixture, session, [fixture.kbA])
  setAnchor(fixture, session, 'cm-log-write-failure')
  attach(fixture, session)

  const result = await runTool(fixture, 'kb_search', { query: '共同关键词' }, session)
  expect(result.results.length).toBeGreaterThan(0)
  expect(logs.some(message => message.includes('[knowledge] invalid citation session id:'))).toBe(true)
})

it('kb_search skips a KB deleted mid-turn while direct reads return knowledge-base-removed', async () => {
  const fixture = await createFixture()
  const session = 'session-root-delete'
  freeze(fixture, session, [fixture.kbA, fixture.kbB])
  setAnchor(fixture, session, 'cm-delete-1')
  attach(fixture, session)

  const before = await runTool(fixture, 'kb_search', { query: '共同关键词' }, session)
  expect(new Set((before.results as Array<{ kbId: string }>).map(hit => hit.kbId))).toEqual(
    new Set([fixture.kbA.id, fixture.kbB.id]),
  )
  const staleDocId = (await fixture.storage.listDocs(fixture.kbA.id)).docs[0]?.docId
  expect(staleDocId).toBeDefined()

  await fixture.host.remove(fixture.kbA.id)

  const after = await runTool(fixture, 'kb_search', { query: '共同关键词' }, session)
  expect(new Set((after.results as Array<{ kbId: string }>).map(hit => hit.kbId))).toEqual(new Set([fixture.kbB.id]))
  expect(after.skippedKbIds).toContain(fixture.kbA.id)

  const chunkRead = await runTool(
    fixture,
    'kb_read_chunk',
    { kbId: fixture.kbA.id, docId: staleDocId, ordinal: 0 },
    session,
  )
  expect(chunkRead).toEqual({ error: 'knowledge-base-removed', kbId: fixture.kbA.id })

  const listRead = await runTool(fixture, 'kb_list_docs', { kbId: fixture.kbA.id }, session)
  expect(listRead).toEqual({ error: 'knowledge-base-removed', kbId: fixture.kbA.id })

  const wikiRead = await runTool(fixture, 'kb_read_wiki', { kbId: fixture.kbA.id }, session)
  expect(wikiRead).toEqual({ error: 'knowledge-base-removed', kbId: fixture.kbA.id })
})

it('kb_read_chunk reports knowledge-base-removed when deletion lands inside the storage call', async () => {
  const fixture = await createFixture()
  const session = 'session-delete-during-chunk'
  freeze(fixture, session, [fixture.kbA])
  attach(fixture, session)
  const docId = (await fixture.storage.listDocs(fixture.kbA.id)).docs[0]?.docId
  expect(docId).toBeDefined()

  vi.spyOn(fixture.storage, 'getChunk').mockImplementationOnce(async () => {
    // Host 的 records.get 预检已经通过；这里模拟 Storage 调用窗口内提交删库。
    await fixture.host.remove(fixture.kbA.id)
    throw new Error('simulated storage closure after deletion')
  })
  const result = await runTool(
    fixture,
    'kb_read_chunk',
    { kbId: fixture.kbA.id, docId, ordinal: 0 },
    session,
  )
  expect(result).toEqual({ error: 'knowledge-base-removed', kbId: fixture.kbA.id })
})

it('kb_read_chunk treats window as a radius and maps chunk-missing without breaking the turn', async () => {
  const fixture = await createFixture()
  const session = 'session-root-chunk'
  freeze(fixture, session, [fixture.kbA])
  setAnchor(fixture, session, 'cm-chunk-1')
  attach(fixture, session)

  const doc = await fixture.storage.upsertDocument(
    fixture.kbA.id,
    chunkedDoc('radius.md', Array.from({ length: 20 }, (_, ordinal) => `半径切片 ${String(ordinal)}`)),
  )

  const defaults = await runTool(fixture, 'kb_read_chunk', { kbId: fixture.kbA.id, docId: doc.docId, ordinal: 10 }, session)
  expect(defaults.window).toBe(KB_READ_CHUNK_DEFAULT_WINDOW)
  expect((defaults.chunks as Array<{ ordinal: number }>).map(chunk => chunk.ordinal)).toEqual([9, 10, 11])

  const atStart = await runTool(fixture, 'kb_read_chunk', { kbId: fixture.kbA.id, docId: doc.docId, ordinal: 0 }, session)
  expect((atStart.chunks as Array<{ ordinal: number }>).map(chunk => chunk.ordinal)).toEqual([0, 1])

  const zero = await runTool(
    fixture,
    'kb_read_chunk',
    { kbId: fixture.kbA.id, docId: doc.docId, ordinal: 5, window: 0 },
    session,
  )
  expect((zero.chunks as Array<{ ordinal: number }>).map(chunk => chunk.ordinal)).toEqual([5])

  const wide = await runTool(
    fixture,
    'kb_read_chunk',
    { kbId: fixture.kbA.id, docId: doc.docId, ordinal: 10, window: 99 },
    session,
  )
  expect(wide.window).toBe(KB_READ_CHUNK_MAX_WINDOW)
  expect((wide.chunks as Array<{ ordinal: number }>).map(chunk => chunk.ordinal)).toEqual(
    [5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
  )
  expect((wide.chunks as unknown[]).length).toBeLessThanOrEqual(11)

  // 宿主缺省同样是半径 1（不经工具时的默认值回归）。
  const hostDefault = await fixture.host.getChunk({ kbId: fixture.kbA.id, docId: doc.docId, ordinal: 10 })
  expect(hostDefault.status).toBe('ok')
  if (hostDefault.status === 'ok') {
    expect(hostDefault.chunks.map(chunk => chunk.ordinal)).toEqual([9, 10, 11])
  }

  const missing = await runTool(
    fixture,
    'kb_read_chunk',
    { kbId: fixture.kbA.id, docId: doc.docId, ordinal: 20 },
    session,
  )
  expect(missing).toEqual({ error: 'chunk-missing', kbId: fixture.kbA.id, docId: doc.docId })

  // 成功读取的引用固定 searchMode='chunk'，去重后每片一条。
  const citations = await readSessionCitations(fixture.profileDir, session)
  expect(citations.length).toBeGreaterThan(0)
  for (const citation of citations) {
    if (citation.kind !== 'chunk') throw new Error('expected chunk citation')
    expect(citation.searchMode).toBe('chunk')
    expect(citation.clientMessageId).toBe('cm-chunk-1')
    expect(citation.excerpt.length).toBeLessThanOrEqual(200)
  }
  const emittedCitations = fixture.emitted.filter(event => event.event === 'knowledge/citation')
  expect(emittedCitations.length).toBeGreaterThan(0)
})

it('kb_list_docs merges in frozen-set order, truncates to limit and rejects a KB outside the frozen set', async () => {
  const fixture = await createFixture()
  const session = 'session-root-list'
  // 冻结顺序与注册顺序相反：先乙库再甲库。
  freeze(fixture, session, [fixture.kbB, fixture.kbA])
  setAnchor(fixture, session, 'cm-list-1')
  attach(fixture, session)

  const merged = await runTool(fixture, 'kb_list_docs', { limit: 3 }, session)
  expect(merged.limit).toBe(3)
  expect(merged.truncated).toBe(true)
  const relPaths = (merged.docs as Array<{ relPath: string }>).map(doc => doc.relPath)
  // 乙库两份在前，再截断到甲库第一份。
  expect(relPaths).toEqual(['b-one.md', 'b-two.md', 'a-one.md'])
  expect(merged.kbs).toEqual([
    { kbId: fixture.kbB.id, kbName: '乙库', total: 2, returned: 2 },
    { kbId: fixture.kbA.id, kbName: '甲库', total: 2, returned: 1 },
  ])

  const defaults = await runTool(fixture, 'kb_list_docs', {}, session)
  expect(defaults.limit).toBe(KB_LIST_DOCS_DEFAULT_LIMIT)
  const capped = await runTool(fixture, 'kb_list_docs', { limit: 999 }, session)
  expect(capped.limit).toBe(KB_LIST_DOCS_MAX_LIMIT)

  const filtered = await runTool(fixture, 'kb_list_docs', { query: 'a-one' }, session)
  expect((filtered.docs as Array<{ relPath: string }>).map(doc => doc.relPath)).toEqual(['a-one.md'])

  const onlyA = await runTool(fixture, 'kb_list_docs', { kbId: fixture.kbA.id }, session)
  expect((onlyA.docs as Array<{ kbId: string }>).every(doc => doc.kbId === fixture.kbA.id)).toBe(true)

  const outside = await runTool(fixture, 'kb_list_docs', { kbId: fixture.kbC.id }, session)
  expect(outside).toEqual({ error: 'knowledge-base-removed', kbId: fixture.kbC.id })
})

it('climbs from a depth-2 grandchild to the root frozen set and attributes citations to the root turn', async () => {
  const fixture = await createFixture()
  const rootSession = 'session-root-depth'
  const childSession = 'session-child-depth'
  const grandSession = 'session-grand-depth'
  registerChildSession(rootSession, childSession)
  registerChildSession(childSession, grandSession)

  const knowledge = freeze(fixture, rootSession, [fixture.kbA])
  setAnchor(fixture, rootSession, 'cm-depth-root')
  attach(fixture, grandSession)

  const resolved = resolveMountedKnowledgeContext(
    {
      huaanworkFrozenTurnKb: fixture.frozenTurnKb,
      huaanworkChildTurnKnowledge: fixture.childTurnKnowledge,
      huaanworkTurnAnchors: fixture.anchors,
    },
    grandSession,
  )
  expect(resolved).toMatchObject({
    rootSessionId: rootSession,
    clientMessageId: 'cm-depth-root',
    knowledge,
  })

  const result = await runTool(fixture, 'kb_search', { query: '共同关键词' }, grandSession)
  expect(new Set((result.results as Array<{ kbId: string }>).map(hit => hit.kbId))).toEqual(new Set([fixture.kbA.id]))

  const citations = await readSessionCitations(fixture.profileDir, rootSession)
  expect(citations.length).toBeGreaterThan(0)
  for (const citation of citations) {
    expect(citation.clientMessageId).toBe('cm-depth-root')
    expect(citation.childSessionId).toBe(grandSession)
  }
  expect(await readSessionCitations(fixture.profileDir, grandSession)).toEqual([])
  for (const event of fixture.emitted) {
    expect(event).toMatchObject({ event: 'knowledge/citation', sessionId: rootSession })
  }
})

it('caps the parent climb at depth 8 and breaks a registered parent cycle', () => {
  let previous = 'session-chain-0'
  for (let index = 1; index <= SESSION_CHAIN_MAX_DEPTH + 2; index += 1) {
    const current = `session-chain-${String(index)}`
    registerChildSession(previous, current)
    previous = current
  }
  const deepest = `session-chain-${String(SESSION_CHAIN_MAX_DEPTH + 2)}`
  const chain = sessionChainOf(deepest)
  expect(chain).toHaveLength(SESSION_CHAIN_MAX_DEPTH + 1)
  // 上溯 8 跳后停在 session-chain-2，不再继续走完真实链条。
  expect(chain[chain.length - 1]).toBe('session-chain-2')

  registerChildSession('session-cycle-b', 'session-cycle-a')
  registerChildSession('session-cycle-a', 'session-cycle-b')
  expect(sessionChainOf('session-cycle-a')).toEqual(['session-cycle-a', 'session-cycle-b'])
})

it('returns a childTurnKnowledge snapshot directly without consulting stale turnAnchors', async () => {
  const fixture = await createFixture()
  const rootSession = 'session-root-child-entry'
  const childSession = 'session-child-entry'
  registerChildSession(rootSession, childSession)
  freeze(fixture, rootSession, [fixture.kbA])
  setAnchor(fixture, rootSession, 'cm-parent-anchor')
  attach(fixture, childSession)

  fixture.childTurnKnowledge.set(childSession, {
    rootSessionId: 'session-root-direct',
    clientMessageId: 'cm-child-entry',
    knowledge: Object.freeze({
      kbIds: Object.freeze([fixture.kbB.id]),
      kbs: Object.freeze([Object.freeze({ id: fixture.kbB.id, name: fixture.kbB.name })]),
    }),
  })

  const result = await runTool(fixture, 'kb_search', { query: '共同关键词' }, childSession)
  expect(new Set((result.results as Array<{ kbId: string }>).map(hit => hit.kbId))).toEqual(new Set([fixture.kbB.id]))

  expect(await readSessionCitations(fixture.profileDir, rootSession)).toEqual([])
  const citations = await readSessionCitations(fixture.profileDir, 'session-root-direct')
  expect(citations.length).toBeGreaterThan(0)
  for (const citation of citations) {
    expect(citation.clientMessageId).toBe('cm-child-entry')
    expect(citation.childSessionId).toBe(childSession)
  }
  for (const event of fixture.emitted) {
    expect(event).toMatchObject({ event: 'knowledge/citation', sessionId: 'session-root-direct' })
  }
})

it('still returns results without a clientMessageId but writes no citation file and emits nothing', async () => {
  const fixture = await createFixture()
  const session = 'session-root-no-turn'
  freeze(fixture, session, [fixture.kbA, fixture.kbB])
  attach(fixture, session)
  const wikiRoot = neutralKnowledgeWikiRootPath(fixture.profileDir, fixture.kbA.id)
  mkdirSync(wikiRoot, { recursive: true })
  writeFileSync(join(wikiRoot, 'INDEX.md'), '# 无回合索引\n\n正文。')

  const search = await runTool(fixture, 'kb_search', { query: '共同关键词' }, session)
  expect((search.results as unknown[]).length).toBeGreaterThan(0)
  const list = await runTool(fixture, 'kb_list_docs', {}, session)
  expect((list.docs as unknown[]).length).toBeGreaterThan(0)
  const doc = (await fixture.storage.listDocs(fixture.kbA.id)).docs[0]!
  const chunk = await runTool(
    fixture,
    'kb_read_chunk',
    { kbId: fixture.kbA.id, docId: doc.docId, ordinal: 0 },
    session,
  )
  expect(chunk['error']).toBeUndefined()
  const wiki = await runTool(fixture, 'kb_read_wiki', { kbId: fixture.kbA.id }, session)
  expect(wiki['body']).toContain('无回合索引')

  expect(await readSessionCitations(fixture.profileDir, session)).toEqual([])
  expect(fixture.emitted).toEqual([])
})

it('kb_read_wiki reads INDEX.md by default, extracts the frontmatter title and appends a wiki citation', async () => {
  const fixture = await createFixture()
  const session = 'session-root-wiki'
  freeze(fixture, session, [fixture.kbA])
  setAnchor(fixture, session, 'cm-wiki-1')
  attach(fixture, session)

  const wikiRoot = neutralKnowledgeWikiRootPath(fixture.profileDir, fixture.kbA.id)
  mkdirSync(join(wikiRoot, 'topics'), { recursive: true })
  const indexBody = [
    '---',
    'title: "总索引"',
    'tags: [安全]',
    '---',
    '# 索引标题',
    '',
    '索引正文。',
  ].join('\n')
  writeFileSync(join(wikiRoot, 'INDEX.md'), indexBody)
  writeFileSync(join(wikiRoot, 'topics', 'security.md'), '# 安全策略\n\n策略正文。\n')

  const index = await runTool(fixture, 'kb_read_wiki', { kbId: fixture.kbA.id }, session)
  expect(index['path']).toBe('INDEX.md')
  expect(index['title']).toBe('总索引')
  expect(index['body']).toBe(indexBody)
  expect(index['wikiSha256']).toBe(createHash('sha256').update(indexBody).digest('hex'))
  expect(index['sourceUnavailable']).toBe(false)

  const heading = await runTool(fixture, 'kb_read_wiki', { kbId: fixture.kbA.id, path: 'topics/security.md' }, session)
  expect(heading['title']).toBe('安全策略')

  const citations = await readSessionCitations(fixture.profileDir, session)
  expect(citationKinds(citations)).toEqual(['wiki', 'wiki'])
  const [first] = citations
  if (first === undefined || first.kind !== 'wiki') throw new Error('expected wiki citation')
  expect(first.kbId).toBe(fixture.kbA.id)
  expect(first.wikiPath).toBe('INDEX.md')
  expect(first.wikiSha256).toBe(index['wikiSha256'])
  expect(first.title).toBe('总索引')
  expect(first.excerpt.length).toBeLessThanOrEqual(200)
  expect(fixture.emitted).toHaveLength(2)
  expect(fixture.emitted[0]).toMatchObject({ event: 'knowledge/citation', sessionId: session })

  // 期望指纹不一致：只回传当前指纹，绝不把新正文当成历史命中；也不追加引用。
  const mismatch = await runTool(
    fixture,
    'kb_read_wiki',
    { kbId: fixture.kbA.id, expectedSha256: 'not-the-current-hash' },
    session,
  )
  expect(mismatch).toEqual({
    error: 'version-mismatch',
    versionMismatch: true,
    kbId: fixture.kbA.id,
    path: 'INDEX.md',
    wikiSha256: index['wikiSha256'],
    sourceUnavailable: false,
  })
  expect(mismatch['body']).toBeUndefined()
  expect(await readSessionCitations(fixture.profileDir, session)).toHaveLength(2)
  expect(fixture.emitted).toHaveLength(2)

  const matched = await runTool(
    fixture,
    'kb_read_wiki',
    { kbId: fixture.kbA.id, expectedSha256: index['wikiSha256'] },
    session,
  )
  expect(matched['body']).toBe(indexBody)
})

it('kb_read_wiki rejects traversal, symlinks, oversized files and missing paths', async () => {
  const fixture = await createFixture()
  const session = 'session-root-wiki-guard'
  freeze(fixture, session, [fixture.kbA])
  setAnchor(fixture, session, 'cm-wiki-guard')
  attach(fixture, session)

  const wikiRoot = neutralKnowledgeWikiRootPath(fixture.profileDir, fixture.kbA.id)
  mkdirSync(wikiRoot, { recursive: true })
  writeFileSync(join(fixture.root, 'outside.md'), '# 库外秘密\n')
  writeFileSync(join(wikiRoot, 'INDEX.md'), '# 索引\n')

  const traversal = await runTool(fixture, 'kb_read_wiki', { kbId: fixture.kbA.id, path: '../outside.md' }, session)
  expect(traversal).toMatchObject({ error: 'path-invalid' })
  expect(traversal['body']).toBeUndefined()

  const absolute = await runTool(fixture, 'kb_read_wiki', { kbId: fixture.kbA.id, path: join(fixture.root, 'outside.md') }, session)
  expect(absolute).toMatchObject({ error: 'path-invalid' })

  symlinkSync(join(fixture.root, 'outside.md'), join(wikiRoot, 'linked.md'))
  const linkedFile = await runTool(fixture, 'kb_read_wiki', { kbId: fixture.kbA.id, path: 'linked.md' }, session)
  expect(linkedFile).toMatchObject({ error: 'path-invalid' })

  const outsideDir = join(fixture.root, 'outside-dir')
  mkdirSync(outsideDir, { recursive: true })
  writeFileSync(join(outsideDir, 'secret.md'), '# 库外目录秘密\n')
  symlinkSync(outsideDir, join(wikiRoot, 'linked-dir'))
  const linkedDir = await runTool(fixture, 'kb_read_wiki', { kbId: fixture.kbA.id, path: 'linked-dir/secret.md' }, session)
  expect(linkedDir).toMatchObject({ error: 'path-invalid' })

  const missing = await runTool(fixture, 'kb_read_wiki', { kbId: fixture.kbA.id, path: 'nope.md' }, session)
  expect(missing).toMatchObject({ error: 'file-missing' })

  writeFileSync(join(wikiRoot, 'big.md'), 'x'.repeat(256 * 1024 + 1))
  const tooLarge = await runTool(fixture, 'kb_read_wiki', { kbId: fixture.kbA.id, path: 'big.md' }, session)
  expect(tooLarge).toMatchObject({ error: 'file-too-large' })

  // 失败分支一律不写引用、不推送。
  expect(await readSessionCitations(fixture.profileDir, session)).toEqual([])
  expect(fixture.emitted).toEqual([])
})

it('kb_read_wiki reports sourceUnavailable through the host stat+access helper', async () => {
  const fixture = await createFixture()
  const session = 'session-root-wiki-source'
  freeze(fixture, session, [fixture.kbA])
  setAnchor(fixture, session, 'cm-wiki-source')
  attach(fixture, session)

  const wikiRoot = neutralKnowledgeWikiRootPath(fixture.profileDir, fixture.kbA.id)
  mkdirSync(wikiRoot, { recursive: true })
  writeFileSync(join(wikiRoot, 'INDEX.md'), '# 来源检查\n')

  const sourceDir = fixture.host.get(fixture.kbA.id)?.sourceDir
  expect(sourceDir).toBeDefined()
  renameSync(sourceDir!, `${sourceDir!}-moved`)
  try {
    expect(await fixture.host.isSourceUnavailable(fixture.kbA.id)).toBe(true)
    const result = await runTool(fixture, 'kb_read_wiki', { kbId: fixture.kbA.id }, session)
    expect(result['sourceUnavailable']).toBe(true)
    expect(result['body']).toBe('# 来源检查\n')
    const citations = await readSessionCitations(fixture.profileDir, session)
    expect(citations).toHaveLength(1)
    if (citations[0]?.kind !== 'wiki') throw new Error('expected wiki citation')
    expect(citations[0].sourceUnavailable).toBe(true)
  } finally {
    renameSync(`${sourceDir!}-moved`, sourceDir!)
  }
  expect(await fixture.host.isSourceUnavailable(fixture.kbA.id)).toBe(false)
})

it('kb_read_wiki refuses to read while the KB is in wiki-reset-pending', async () => {
  const root = makeRoot('kb-query-wiki-reset-')
  const profileDir = join(root, 'profile')
  const sourceDir = join(root, 'source')
  mkdirSync(profileDir, { recursive: true })
  mkdirSync(sourceDir, { recursive: true })
  writeFileSync(join(sourceDir, 'keep.md'), '重置文档 内容')

  const host = createKnowledgeHost({ profileDir })
  hosts.push(host)
  await host.start()
  const kb = await host.create({ name: '重置库', sourceDir })
  await host.sync(kb.id)
  await host.dispose()
  const hostIndex = hosts.indexOf(host)
  if (hostIndex !== -1) hosts.splice(hostIndex, 1)

  writeFileSync(join(neutralKnowledgeRootPath(profileDir, kb.id), 'index.sqlite'), 'CORRUPT_BYTES')
  const resetHost = createKnowledgeHost({ profileDir, failWikiResetOnceForTest: () => {} })
  hosts.push(resetHost)
  await resetHost.start()
  expect(resetHost.get(kb.id)?.phase).toBe('index-error')
  await resetHost.rebuild(kb.id)
  expect(resetHost.get(kb.id)?.phase).toBe('wiki-reset-pending')

  const wikiRoot = neutralKnowledgeWikiRootPath(profileDir, kb.id)
  mkdirSync(wikiRoot, { recursive: true })
  writeFileSync(join(wikiRoot, 'INDEX.md'), '# 待重置索引\n')

  const clear = setKnowledgeHost(resetHost)
  const frozenTurnKb = new Map<string, FrozenTurnKnowledge>()
  const childTurnKnowledge = new Map<string, ChildTurnKnowledge>()
  const anchors = createTurnAnchorStore()
  const attachments = emptyAttachments()
  const emitted: RpcEvent[] = []
  const registered = new Map<string, ToolDefinition>()
  const ctx: Record<string, unknown> = {
    tools: {
      register(definition: unknown): () => void {
        const tool = definition as ToolDefinition
        registered.set(tool.name, tool)
        return () => registered.delete(tool.name)
      },
    },
    huaanworkProfileDir: profileDir,
    huaanworkAttachments: attachments,
    huaanworkFrozenTurnKb: frozenTurnKb,
    huaanworkChildTurnKnowledge: childTurnKnowledge,
    huaanworkTurnAnchors: anchors,
    huaanworkEmit: (event: RpcEvent) => {
      emitted.push(event)
    },
    root: {},
  }
  const disposeTools = registerKnowledgeQueryTools(ctx)
  const session = 'session-root-reset'
  try {
    frozenTurnKb.set(session, {
      kbIds: [kb.id],
      kbs: [{ id: kb.id, name: kb.name }],
    })
    anchors.notePreStep(session, [{ role: 'user', id: 'cm-reset', source: { kind: 'user' } }], new Date().toISOString())
    attachAgentTools(attachments, session, KB_QUERY_TOOLS)

    const tool = registered.get('kb_read_wiki')
    if (tool === undefined) throw new Error('kb_read_wiki is not registered')
    const result = await tool.execute(
      { kbId: kb.id },
      { agent: { session: { id: session } }, callId: 'call-reset' },
    )
    const parsed = JSON.parse(result.text) as Record<string, unknown>
    expect(parsed).toMatchObject({ error: 'wiki-reset-pending', kbId: kb.id })
    expect(parsed['body']).toBeUndefined()

    // Task 5 共用的宿主门面在同一相位同样拒读。
    expect(await resetHost.readWikiFile({ kbId: kb.id, path: 'INDEX.md' })).toMatchObject({
      status: 'wiki-reset-pending',
    })
    expect(await readSessionCitations(profileDir, session)).toEqual([])
    expect(emitted).toEqual([])
  } finally {
    disposeTools()
    clear()
  }
})

it('fails closed when the tool is not attached or the frozen set is empty', async () => {
  const fixture = await createFixture()
  const session = 'session-root-gates'
  freeze(fixture, session, [fixture.kbA])
  setAnchor(fixture, session, 'cm-gates')

  const tool = fixture.registered.get('kb_search')
  if (tool === undefined) throw new Error('kb_search is not registered')
  await expect(
    tool.execute({ query: '共同关键词' }, { agent: { session: { id: session } }, callId: 'call-unattached' }),
  ).rejects.toThrow(/knowledge-query-not-attached/u)

  attach(fixture, session)
  const emptySession = 'session-root-empty-frozen'
  attach(fixture, emptySession)
  const emptyTool = fixture.registered.get('kb_list_docs')
  if (emptyTool === undefined) throw new Error('kb_list_docs is not registered')
  await expect(
    emptyTool.execute({}, { agent: { session: { id: emptySession } }, callId: 'call-unmounted' }),
  ).rejects.toThrow(/knowledge-query-not-mounted/u)
})
