import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { zstdCompressSync } from 'node:zlib'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'

import { attachAgentTools, emptyAttachments, isAgentToolAttached } from '../../src/huaanwork-guardrails/agent-attachments.ts'
import {
  appendRun,
  createAutomation,
  normalizeAutomationInput,
} from '../../src/huaanwork-host/automations-store.ts'
import { registerChildSession, resetChildSessionRegistry } from '../../src/huaanwork-host/child-sessions.ts'
import type {
  ChildTurnKnowledge,
  FrozenTurnKnowledge,
} from '../../src/huaanwork-host/knowledge/freeze.ts'
import {
  SESSION_CITATION_MAX_BYTES,
  SESSION_CITATION_MAX_ENTRIES,
  SESSION_CITATION_EXCERPT_MAX_CHARS,
  appendSessionCitation,
  createSessionKnowledgeCleanupQueue,
  pruneDeletedKbFromSessions,
  pruneOrphanSessionKnowledge,
  readSessionCitations,
  readSessionKnowledgeMap,
  removeSessionCitations,
  removeSessionKnowledge,
  retireSessionCitationTombstone,
  sessionCitationsDir,
  sessionCitationsPath,
  sessionKnowledgePath,
  setSessionKnowledge,
  type KnowledgeChunkCitation,
  type KnowledgeWikiCitation,
  type SessionKnowledgeMount,
} from '../../src/huaanwork-host/knowledge/session-store.ts'
import { KB_QUERY_TOOLS } from '../../src/huaanwork-host/knowledge/tool-names.ts'
import { ROUTE_TABLE, type RouteContext } from '../../src/huaanwork-host/routes.ts'
import { resetProjectLegacySweepLatch } from '../../src/huaanwork-host/session-sweep.ts'
import {
  releaseSessionRuntime,
  setSessionKnowledgeCleaner,
  type SessionRuntimeContext,
} from '../../src/huaanwork-host/sessions.ts'
import {
  bindTaskSession,
  createProject,
  createTask,
} from '../../src/huaanwork-host/stores.ts'
import { bootHuaanworkHost, hostConfig } from './startup-sweep-fixture.ts'

/**
 * M1-3 Task 1：会话挂载（`session-knowledge.json`）、结构化引用
 * （`session-citations/<sessionId>.json`）与 `releaseSessionRuntime` 全路径清理。
 *
 * 这里钉的是规格 §9.1 与 §11.1 第 7/8 项：两种引用去重且最新一条在队尾、
 * 200 条 / 256 KB 按 UTF-8 字节丢最旧、写盘失败不取消回合、删除与在途追加
 * 不复活已删文件、损坏 JSON 降级为空、空映射且无引用目录时不读会话目录，
 * 以及 7 条删除/剪枝汇合路径。
 */

let roots: string[] = []

function freshRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'huaanwork-kb-session-store-'))
  roots.push(root)
  return root
}

interface Workspace {
  root: string
  dshHome: string
  profileDir: string
  sessionsRoot: string
}

function makeWorkspace(): Workspace {
  const root = freshRoot()
  const dshHome = join(root, 'dsh')
  const profileDir = join(root, 'profile')
  mkdirSync(dshHome, { recursive: true })
  mkdirSync(profileDir, { recursive: true })
  mkdirSync(join(root, 'workspace'), { recursive: true })
  return { root, dshHome, profileDir, sessionsRoot: join(dshHome, 'sessions') }
}

function sessionHeaderLine(id: string): string {
  return `${JSON.stringify({ type: 'session', version: 0, id, createdAt: 1_000, cwd: '/tmp/x', delegationDepth: 0 })}\n`
}

/** 三级布局：`<sessionsRoot>/<cwd>/<id>/session.jsonl`。 */
function writeSessionLog3(sessionsRoot: string, cwdKey: string, id: string): void {
  const dir = join(sessionsRoot, cwdKey, id)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'session.jsonl'), sessionHeaderLine(id), 'utf8')
}

/** 二级布局：`<sessionsRoot>/<cwd>/<id>.jsonl`。 */
function writeSessionLog2(sessionsRoot: string, cwdKey: string, id: string): void {
  const dir = join(sessionsRoot, cwdKey)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, `${id}.jsonl`), sessionHeaderLine(id), 'utf8')
}

/** `.jsonl.zstd` 容器：单帧压缩的 header 行。 */
function writeZstdSessionLog(sessionsRoot: string, cwdKey: string, id: string): void {
  const dir = join(sessionsRoot, cwdKey)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, `${id}.jsonl.zstd`), zstdCompressSync(Buffer.from(sessionHeaderLine(id))))
}

function chunkCitation(overrides: Partial<KnowledgeChunkCitation> = {}): KnowledgeChunkCitation {
  return {
    kind: 'chunk',
    clientMessageId: 'm1',
    kbId: 'kb-1',
    kbName: '库一',
    docId: 'doc-1',
    relPath: 'docs/a.md',
    sha256: 'sha-doc',
    extractConfigHash: 'ec-1',
    ordinal: 0,
    locator: { kind: 'line', startLine: 1, endLine: 2 },
    excerpt: '切片摘录',
    searchMode: 'fts',
    stale: false,
    sourceUnavailable: false,
    ...overrides,
  }
}

function wikiCitation(overrides: Partial<KnowledgeWikiCitation> = {}): KnowledgeWikiCitation {
  return {
    kind: 'wiki',
    clientMessageId: 'm1',
    kbId: 'kb-1',
    kbName: '库一',
    wikiPath: 'INDEX.md',
    wikiSha256: 'sha-wiki',
    excerpt: 'wiki 摘录',
    sourceUnavailable: false,
    ...overrides,
  }
}

function frozenKnowledge(kbIds: readonly string[] = ['kb-1']): FrozenTurnKnowledge {
  return { kbIds, kbs: kbIds.map(id => ({ id, name: `库-${id}` })) }
}

interface KnowledgeRuntime {
  huaanworkSessionKnowledge: Map<string, SessionKnowledgeMount>
  huaanworkPendingTurnKb: Map<string, Map<string, FrozenTurnKnowledge>>
  huaanworkFrozenTurnKb: Map<string, FrozenTurnKnowledge>
  huaanworkChildTurnKnowledge: Map<string, ChildTurnKnowledge>
  huaanworkAttachments?: ReturnType<typeof emptyAttachments>
  agents?: { get: (id: string) => undefined }
}

function makeKnowledgeRuntime(mountedSessionIds: readonly string[]): KnowledgeRuntime {
  const runtime: KnowledgeRuntime = {
    huaanworkSessionKnowledge: new Map(),
    huaanworkPendingTurnKb: new Map(),
    huaanworkFrozenTurnKb: new Map(),
    huaanworkChildTurnKnowledge: new Map(),
    agents: { get: () => undefined },
  }
  for (const sessionId of mountedSessionIds) {
    runtime.huaanworkSessionKnowledge.set(sessionId, { kbIds: ['kb-1'], version: 1 })
  }
  return runtime
}

function makeRouteCtx(workspace: Workspace, runtime: KnowledgeRuntime, logs: string[] = []): RouteContext {
  return {
    dshHome: workspace.dshHome,
    profileDir: workspace.profileDir,
    pluginInventoryScope: 'fixture-scope',
    workspaceRoot: { current: join(workspace.root, 'workspace') },
    emit: () => undefined,
    logger: (message: string) => {
      logs.push(message)
    },
    requestRestart: async () => true,
    runtimeCtx: runtime as unknown as SessionRuntimeContext,
  }
}

function findRoute(method: string) {
  const route = ROUTE_TABLE.find(entry => entry.method === method)
  if (route === undefined) throw new Error(`route ${method} not found`)
  return route
}

async function callRoute(method: string, ctx: RouteContext, body: unknown): Promise<unknown> {
  return await findRoute(method).handler({ params: {}, body, query: new URLSearchParams() }, ctx)
}

function automationInput(): Record<string, unknown> {
  return {
    projectId: 'p1',
    name: '每日早报',
    kind: 'agent',
    schedule: { kind: 'daily', time: '09:30' },
    prompt: '生成今日早报',
    enabled: true,
  }
}

async function waitForAsync(predicate: () => Promise<boolean> | boolean, timeoutMs = 3_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await predicate()) return
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  throw new Error('condition was not reached before timeout')
}

/**
 * chmod 0o000/0o500 依赖 POSIX 权限语义：root 收不到 EACCES，Windows 的只读属性
 * 也不阻止读取/创建，无法可靠模拟不可读，相关用例在这些环境下跳过。
 */
const CAN_SIMULATE_UNREADABLE = process.platform !== 'win32'
  && (typeof process.getuid !== 'function' || process.getuid() !== 0)

beforeEach(() => {
  resetProjectLegacySweepLatch()
})

afterEach(() => {
  setSessionKnowledgeCleaner(undefined)
  resetChildSessionRegistry()
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

describe('session-knowledge.json store', () => {
  test('round-trips as Record<string, string[]>, dedupes ids, and an empty set unmounts', async () => {
    const { profileDir } = makeWorkspace()
    await setSessionKnowledge(profileDir, 's1', ['kb-1', 'kb-1', 'kb-2'])
    await setSessionKnowledge(profileDir, 's2', ['kb-3'])

    const raw = JSON.parse(readFileSync(sessionKnowledgePath(profileDir), 'utf8'))
    expect(raw).toEqual({ s1: ['kb-1', 'kb-2'], s2: ['kb-3'] })
    expect(await readSessionKnowledgeMap(profileDir)).toEqual({ s1: ['kb-1', 'kb-2'], s2: ['kb-3'] })

    await removeSessionKnowledge(profileDir, 's1')
    expect(await readSessionKnowledgeMap(profileDir)).toEqual({ s2: ['kb-3'] })

    // 空数组 = 取消挂载：不保留空条目（pruneDeletedKb 同样会丢掉空条目）。
    await setSessionKnowledge(profileDir, 's2', [])
    expect(await readSessionKnowledgeMap(profileDir)).toEqual({})
  })

  test('corrupt JSON reads as empty with a log and the next write repairs the file', async () => {
    const { profileDir } = makeWorkspace()
    writeFileSync(sessionKnowledgePath(profileDir), '{not json', 'utf8')
    const logs: string[] = []

    expect(await readSessionKnowledgeMap(profileDir, message => logs.push(message))).toEqual({})
    expect(logs.length).toBeGreaterThan(0)

    await setSessionKnowledge(profileDir, 's1', ['kb-1'])
    expect(await readSessionKnowledgeMap(profileDir)).toEqual({ s1: ['kb-1'] })
  })

  test('pruneDeletedKbFromSessions filters the deleted kb and drops sessions left empty', async () => {
    const { profileDir } = makeWorkspace()
    await setSessionKnowledge(profileDir, 'a', ['kb-1', 'kb-2'])
    await setSessionKnowledge(profileDir, 'b', ['kb-1'])
    await setSessionKnowledge(profileDir, 'c', ['kb-2'])

    const touched = await pruneDeletedKbFromSessions(profileDir, 'kb-1')
    expect([...touched].sort()).toEqual(['a', 'b'])
    expect(await readSessionKnowledgeMap(profileDir)).toEqual({
      a: ['kb-2'],
      c: ['kb-2'],
    })
  })

  test('a mount table occupied by a directory logs and resolves instead of rejecting the caller', async () => {
    const { profileDir } = makeWorkspace()
    const logs: string[] = []
    // 用目录占住目标文件：读取得到非 ENOENT 的 I/O 错误（EISDIR/EPERM），写入口跳过改写。
    mkdirSync(sessionKnowledgePath(profileDir), { recursive: true })

    await expect(setSessionKnowledge(profileDir, 's1', ['kb-1'], message => logs.push(message))).resolves.toBeUndefined()
    expect(logs.some(message => message.includes('session-knowledge'))).toBe(true)
  })

  test.skipIf(!CAN_SIMULATE_UNREADABLE)(
    'an unreadable mount table never gets rewritten by any write path and keeps its bytes',
    async () => {
      const { profileDir } = makeWorkspace()
      const filePath = sessionKnowledgePath(profileDir)
      const original = `${JSON.stringify({ 'other-session': ['kb-9'] }, null, 2)}\n`
      writeFileSync(filePath, original, 'utf8')
      chmodSync(filePath, 0o000)
      // 先证明模拟生效（EACCES），否则这条用例没有意义。
      expect(() => readFileSync(filePath, 'utf8')).toThrow()
      const logs: string[] = []
      try {
        // 三个写入口都不得把读不到的旧表当空表写回，从而截断其它会话的挂载。
        await expect(setSessionKnowledge(profileDir, 's1', ['kb-1'], message => logs.push(message)))
          .resolves.toBeUndefined()
        await expect(removeSessionKnowledge(profileDir, 'other-session', message => logs.push(message)))
          .resolves.toBeUndefined()
        await expect(pruneDeletedKbFromSessions(profileDir, 'kb-9', message => logs.push(message)))
          .resolves.toEqual([])
        // 公共读路径不阻断调用方：按空表返回并记日志。
        expect(await readSessionKnowledgeMap(profileDir, message => logs.push(message))).toEqual({})
      } finally {
        chmodSync(filePath, 0o600)
      }
      // 旧字节原样保留：不允许「空表 + 新条目」覆盖不可读的旧表。
      expect(readFileSync(filePath, 'utf8')).toBe(original)
      expect(logs.some(message => message.includes('unreadable'))).toBe(true)
    },
  )

  test.skipIf(!CAN_SIMULATE_UNREADABLE)(
    'a genuine mount write failure logs, resolves, and leaves the previous file intact',
    async () => {
      const { profileDir } = makeWorkspace()
      await setSessionKnowledge(profileDir, 's1', ['kb-1'])
      const logs: string[] = []
      // 目录只读：旧文件仍可读，但原子替换的临时文件创建必然 EACCES（rename 不会发生）。
      chmodSync(profileDir, 0o500)
      try {
        await expect(setSessionKnowledge(profileDir, 's1', ['kb-1', 'kb-2'], message => logs.push(message)))
          .resolves.toBeUndefined()
      } finally {
        chmodSync(profileDir, 0o700)
      }
      expect(logs.some(message => message.includes('failed to persist'))).toBe(true)
      // 写失败不产出半截文件：旧内容仍是单库挂载。
      expect(await readSessionKnowledgeMap(profileDir)).toEqual({ s1: ['kb-1'] })
    },
  )
})

describe('session-citations store', () => {
  test('chunk and wiki citations dedupe on their own keys and a hit moves the record to the tail', async () => {
    const { profileDir } = makeWorkspace()
    const sessionId = 'session-dedupe'

    await appendSessionCitation(profileDir, sessionId, chunkCitation({ ordinal: 0, excerpt: '旧摘录' }))
    await appendSessionCitation(profileDir, sessionId, chunkCitation({ ordinal: 1 }))
    await appendSessionCitation(profileDir, sessionId, chunkCitation({ ordinal: 0, excerpt: '新摘录' }))
    await appendSessionCitation(profileDir, sessionId, wikiCitation({ wikiPath: 'topics/a.md' }))
    await appendSessionCitation(profileDir, sessionId, wikiCitation({ wikiPath: 'topics/b.md' }))
    await appendSessionCitation(profileDir, sessionId, wikiCitation({ wikiPath: 'topics/a.md', excerpt: '再看一次' }))

    const citations = await readSessionCitations(profileDir, sessionId)
    expect(citations).toHaveLength(4)
    expect(citations.map((citation) =>
      citation.kind === 'chunk' ? `chunk:${citation.ordinal}` : `wiki:${citation.wikiPath}`,
    )).toEqual(['chunk:1', 'chunk:0', 'wiki:topics/b.md', 'wiki:topics/a.md'])
    const moved = citations[1]
    expect(moved?.kind).toBe('chunk')
    if (moved?.kind === 'chunk') expect(moved.excerpt).toBe('新摘录')
    const movedWiki = citations[3]
    if (movedWiki?.kind === 'wiki') expect(movedWiki.excerpt).toBe('再看一次')
    // 不同类型共用 clientMessageId 也不互相去重。
    expect(citations.filter(citation => citation.kind === 'chunk')).toHaveLength(2)
    expect(citations.filter(citation => citation.kind === 'wiki')).toHaveLength(2)
  })

  test('excerpt is capped at 200 characters', async () => {
    const { profileDir } = makeWorkspace()
    await appendSessionCitation(profileDir, 's', chunkCitation({ excerpt: 'x'.repeat(500) }))
    const [citation] = await readSessionCitations(profileDir, 's')
    expect(citation?.excerpt).toHaveLength(SESSION_CITATION_EXCERPT_MAX_CHARS)
  })

  test('caps the file at 200 entries and evicts the oldest', async () => {
    const { profileDir } = makeWorkspace()
    const sessionId = 'session-cap'
    const total = SESSION_CITATION_MAX_ENTRIES + 5
    for (let index = 0; index < total; index++) {
      await appendSessionCitation(profileDir, sessionId, chunkCitation({
        clientMessageId: `m${index}`,
        ordinal: index,
      }))
    }

    const citations = await readSessionCitations(profileDir, sessionId)
    expect(citations).toHaveLength(SESSION_CITATION_MAX_ENTRIES)
    expect((citations[0] as KnowledgeChunkCitation).ordinal).toBe(5)
    expect((citations[citations.length - 1] as KnowledgeChunkCitation).ordinal).toBe(total - 1)
  })

  test('caps the serialized file at 256 KiB of UTF-8 bytes and evicts the oldest', async () => {
    const { profileDir } = makeWorkspace()
    const sessionId = 'session-bytes'
    const seeded: KnowledgeChunkCitation[] = []
    for (let index = 0; index < 190; index++) {
      seeded.push(chunkCitation({
        clientMessageId: `seed-${index}`,
        ordinal: index,
        relPath: `docs/${'p'.repeat(1_500)}.md`,
      }))
    }
    mkdirSync(join(profileDir, 'session-citations'), { recursive: true })
    writeFileSync(sessionCitationsPath(profileDir, sessionId), JSON.stringify(seeded), 'utf8')
    expect(Buffer.byteLength(readFileSync(sessionCitationsPath(profileDir, sessionId), 'utf8'), 'utf8'))
      .toBeGreaterThan(SESSION_CITATION_MAX_BYTES)

    await appendSessionCitation(profileDir, sessionId, chunkCitation({
      clientMessageId: 'tail',
      ordinal: 9_999,
      relPath: `docs/${'q'.repeat(1_500)}.md`,
    }))

    const serialized = readFileSync(sessionCitationsPath(profileDir, sessionId), 'utf8')
    expect(Buffer.byteLength(serialized, 'utf8')).toBeLessThanOrEqual(SESSION_CITATION_MAX_BYTES)
    const citations = JSON.parse(serialized) as KnowledgeChunkCitation[]
    expect(citations.length).toBeLessThan(190)
    expect(citations[citations.length - 1]?.clientMessageId).toBe('tail')
    expect(citations.some(citation => citation.clientMessageId === 'seed-0')).toBe(false)
  })

  test('corrupt citation JSON degrades to an empty list with a log and the next append rewrites it', async () => {
    const { profileDir } = makeWorkspace()
    const sessionId = 'session-corrupt'
    mkdirSync(join(profileDir, 'session-citations'), { recursive: true })
    writeFileSync(sessionCitationsPath(profileDir, sessionId), '{bad json', 'utf8')
    const logs: string[] = []

    expect(await readSessionCitations(profileDir, sessionId, message => logs.push(message))).toEqual([])
    expect(logs.length).toBeGreaterThan(0)

    await appendSessionCitation(profileDir, sessionId, chunkCitation())
    expect(await readSessionCitations(profileDir, sessionId)).toHaveLength(1)
  })

  test('a citation store blocked by a file logs and resolves instead of rejecting the turn', async () => {
    const { profileDir } = makeWorkspace()
    const logs: string[] = []
    // 用普通文件占住 `session-citations/` 目录：读取得 ENOTDIR，写入口跳过改写并记日志。
    writeFileSync(join(profileDir, 'session-citations'), 'blocked', 'utf8')

    await expect(appendSessionCitation(profileDir, 's1', chunkCitation(), message => logs.push(message)))
      .resolves.toBeUndefined()
    expect(logs.some(message => message.includes('citation'))).toBe(true)
  })

  test.skipIf(!CAN_SIMULATE_UNREADABLE)(
    'an unreadable citation file is never rewritten by an append and keeps its bytes',
    async () => {
      const { profileDir } = makeWorkspace()
      const sessionId = 'session-eacces'
      await appendSessionCitation(profileDir, sessionId, chunkCitation({ clientMessageId: 'kept' }))
      const filePath = sessionCitationsPath(profileDir, sessionId)
      const original = readFileSync(filePath, 'utf8')
      chmodSync(filePath, 0o000)
      expect(() => readFileSync(filePath, 'utf8')).toThrow()
      const logs: string[] = []
      try {
        await expect(appendSessionCitation(
          profileDir,
          sessionId,
          chunkCitation({ clientMessageId: 'dropped' }),
          message => logs.push(message),
        )).resolves.toBeUndefined()
      } finally {
        chmodSync(filePath, 0o600)
      }
      // 旧引用原样保留：不允许「只有本次新增一条」覆盖不可读的旧文件。
      expect(readFileSync(filePath, 'utf8')).toBe(original)
      expect(logs.some(message => message.includes('unreadable'))).toBe(true)
    },
  )

  test.skipIf(!CAN_SIMULATE_UNREADABLE)(
    'a genuine citation write failure logs, resolves, and leaves the previous file intact',
    async () => {
      const { profileDir } = makeWorkspace()
      const sessionId = 'session-write-fail'
      await appendSessionCitation(profileDir, sessionId, chunkCitation({ clientMessageId: 'kept' }))
      const filePath = sessionCitationsPath(profileDir, sessionId)
      const original = readFileSync(filePath, 'utf8')
      const logs: string[] = []
      // 引用目录只读：读取成功，但原子替换的临时文件创建必然 EACCES。
      chmodSync(sessionCitationsDir(profileDir), 0o500)
      try {
        await expect(appendSessionCitation(
          profileDir,
          sessionId,
          chunkCitation({ clientMessageId: 'dropped' }),
          message => logs.push(message),
        )).resolves.toBeUndefined()
      } finally {
        chmodSync(sessionCitationsDir(profileDir), 0o700)
      }
      expect(logs.some(message => message.includes('failed to append'))).toBe(true)
      expect(readFileSync(filePath, 'utf8')).toBe(original)
    },
  )

  test('an explicit remount retires the deletion tombstone so citations persist again', async () => {
    const { profileDir } = makeWorkspace()
    // 默认会话使用稳定 id：删除后重建会复用同一 sessionId（App.tsx session.new fresh:false）。
    const sessionId = 'work-1'
    await setSessionKnowledge(profileDir, sessionId, ['kb-1'])
    await appendSessionCitation(profileDir, sessionId, chunkCitation())
    await removeSessionCitations(profileDir, sessionId)
    expect(existsSync(sessionCitationsPath(profileDir, sessionId))).toBe(false)

    const logs: string[] = []
    await appendSessionCitation(
      profileDir,
      sessionId,
      chunkCitation({ clientMessageId: 'late' }),
      message => logs.push(message),
    )
    // 删除之后的迟到追加仍被墓碑挡住，但必须有诊断，不能静默丢引用。
    expect(existsSync(sessionCitationsPath(profileDir, sessionId))).toBe(false)
    expect(logs.some(message => message.includes('skipped citation append for removed session'))).toBe(true)

    // 显式 (重)挂载 = 会话重建：墓碑退场，后续追加必须重新落盘。
    await setSessionKnowledge(profileDir, sessionId, ['kb-2'])
    await appendSessionCitation(profileDir, sessionId, chunkCitation({ clientMessageId: 'after-remount' }))
    const citations = await readSessionCitations(profileDir, sessionId)
    expect(citations).toHaveLength(1)
    expect(citations[0]?.clientMessageId).toBe('after-remount')

    // I-3：无显式 setSessionKnowledge，直接经确定性 sessionId 重建前调用 retireSessionCitationTombstone
    // （且兼容未规范化的 ../ 路径形式）也必须退掉同一墓碑。
    await removeSessionCitations(profileDir, sessionId)
    expect(existsSync(sessionCitationsPath(profileDir, sessionId))).toBe(false)
    retireSessionCitationTombstone(join(profileDir, 'nested', '..'), sessionId)
    await appendSessionCitation(profileDir, sessionId, chunkCitation({ clientMessageId: 'after-direct-retire' }))
    const retiredCitations = await readSessionCitations(profileDir, sessionId)
    expect(retiredCitations.map(item => item.clientMessageId)).toEqual(['after-direct-retire'])
  })

  test('concurrent appends serialize without losing records', async () => {
    const { profileDir } = makeWorkspace()
    await Promise.all([0, 1, 2, 3, 4].map(index => appendSessionCitation(profileDir, 's', chunkCitation({
      clientMessageId: `m${index}`,
      ordinal: index,
    }))))
    expect(await readSessionCitations(profileDir, 's')).toHaveLength(5)
  })

  test('deletion and an in-flight append never resurrect the removed file', async () => {
    const { profileDir } = makeWorkspace()
    const sessionId = 'session-race'
    await appendSessionCitation(profileDir, sessionId, chunkCitation())

    const inFlightAppend = appendSessionCitation(profileDir, sessionId, chunkCitation({
      clientMessageId: 'm2',
      ordinal: 1,
    }))
    const removal = removeSessionCitations(profileDir, sessionId)
    await Promise.all([inFlightAppend, removal])
    expect(existsSync(sessionCitationsPath(profileDir, sessionId))).toBe(false)

    // 删除之后才到达的迟到追加同样不得写回已删文件。
    await appendSessionCitation(profileDir, sessionId, chunkCitation({ clientMessageId: 'm3', ordinal: 2 }))
    expect(existsSync(sessionCitationsPath(profileDir, sessionId))).toBe(false)
  })
})

describe('releaseSessionRuntime knowledge cleanup', () => {
  test('a late old cleaner disposer preserves the replacement and the replacement disposer is idempotent', () => {
    const cleanedA: string[] = []
    const cleanedB: string[] = []
    const disposeA = setSessionKnowledgeCleaner(sessionId => { cleanedA.push(sessionId) })
    const disposeB = setSessionKnowledgeCleaner(sessionId => { cleanedB.push(sessionId) })

    disposeA()
    releaseSessionRuntime(makeKnowledgeRuntime(['root-a']) as unknown as SessionRuntimeContext, 'root-a')
    expect(cleanedA).toEqual([])
    expect(cleanedB).toEqual(['root-a'])

    disposeB()
    disposeB()
    releaseSessionRuntime(makeKnowledgeRuntime(['root-b']) as unknown as SessionRuntimeContext, 'root-b')
    expect(cleanedB).toEqual(['root-a'])
  })

  test('clears mounts, pending, frozen, child knowledge and KB_QUERY_TOOLS synchronously, then posts the disk cleanup', async () => {
    const rootSessionId = 'root-session'
    const childId = 'child-session'
    const otherId = 'other-session'
    registerChildSession(rootSessionId, childId)

    const runtime = makeKnowledgeRuntime([rootSessionId, otherId])
    runtime.huaanworkAttachments = emptyAttachments()
    const knowledge = frozenKnowledge()
    runtime.huaanworkPendingTurnKb.set(rootSessionId, new Map([['m1', knowledge]]))
    runtime.huaanworkPendingTurnKb.set(childId, new Map([['m2', knowledge]]))
    runtime.huaanworkFrozenTurnKb.set(rootSessionId, knowledge)
    runtime.huaanworkFrozenTurnKb.set(childId, knowledge)
    runtime.huaanworkChildTurnKnowledge.set(childId, {
      rootSessionId,
      clientMessageId: 'm1',
      knowledge,
    })
    runtime.huaanworkChildTurnKnowledge.set('grandchild', {
      rootSessionId: childId,
      clientMessageId: undefined,
      knowledge,
    })
    runtime.huaanworkChildTurnKnowledge.set(otherId, {
      rootSessionId: otherId,
      clientMessageId: 'm9',
      knowledge,
    })
    for (const id of [rootSessionId, childId, otherId]) {
      attachAgentTools(runtime.huaanworkAttachments, id, KB_QUERY_TOOLS)
    }

    const cleaned: string[] = []
    setSessionKnowledgeCleaner((sessionId) => {
      cleaned.push(sessionId)
    })

    releaseSessionRuntime(runtime as unknown as SessionRuntimeContext, rootSessionId)

    // 同步清内存：函数返回后立即可见（不 await 任何东西）。
    expect(runtime.huaanworkSessionKnowledge.has(rootSessionId)).toBe(false)
    expect(runtime.huaanworkSessionKnowledge.has(otherId)).toBe(true)
    expect(runtime.huaanworkPendingTurnKb.has(rootSessionId)).toBe(false)
    expect(runtime.huaanworkPendingTurnKb.has(childId)).toBe(false)
    expect(runtime.huaanworkFrozenTurnKb.has(rootSessionId)).toBe(false)
    expect(runtime.huaanworkFrozenTurnKb.has(childId)).toBe(false)
    expect([...runtime.huaanworkChildTurnKnowledge.keys()]).toEqual([otherId])
    expect(isAgentToolAttached(runtime.huaanworkAttachments, rootSessionId, KB_QUERY_TOOLS[0])).toBe(false)
    expect(isAgentToolAttached(runtime.huaanworkAttachments, childId, KB_QUERY_TOOLS[0])).toBe(false)
    expect(isAgentToolAttached(runtime.huaanworkAttachments, otherId, KB_QUERY_TOOLS[0])).toBe(true)
    // 异步删盘只投递一次，且传入的是被删会话 id。
    expect(cleaned).toEqual([rootSessionId])
  })

  test('the injected cleanup queue removes both the mount key and the citation file', async () => {
    const { profileDir } = makeWorkspace()
    const sessionId = 'session-clean'
    await setSessionKnowledge(profileDir, sessionId, ['kb-1'])
    await appendSessionCitation(profileDir, sessionId, chunkCitation())

    const runtime = makeKnowledgeRuntime([sessionId])
    const cleaner = createSessionKnowledgeCleanupQueue(profileDir, () => undefined)
    setSessionKnowledgeCleaner(cleaner)

    releaseSessionRuntime(runtime as unknown as SessionRuntimeContext, sessionId)
    expect(runtime.huaanworkSessionKnowledge.has(sessionId)).toBe(false)

    // 幂等重放同一清理入口 = 等同一串行队列把删盘落定。
    await cleaner(sessionId)
    expect(existsSync(sessionCitationsPath(profileDir, sessionId))).toBe(false)
    expect((await readSessionKnowledgeMap(profileDir))[sessionId]).toBeUndefined()
  })
})

describe('orphan pruning across session-sweep', () => {
  test('short-circuits without scanning sessionsDir when nothing is stored', async () => {
    const { profileDir, root } = makeWorkspace()
    const notADirectory = join(root, 'sessions-is-a-file')
    writeFileSync(notADirectory, 'x', 'utf8')

    // 扫描会把 ENOTDIR 抛出来；短路时 resolve 成空映射。
    await expect(pruneOrphanSessionKnowledge(profileDir, notADirectory)).resolves.toEqual({})
  })

  test('keeps 2-level, 3-level and .jsonl.zstd logs and prunes only orphan mounts and citation files', async () => {
    const { profileDir, sessionsRoot } = makeWorkspace()
    writeSessionLog2(sessionsRoot, 'cwd-a', 'two-level')
    writeSessionLog3(sessionsRoot, 'cwd-b', 'three-level')
    writeZstdSessionLog(sessionsRoot, 'cwd-c', 'zstd-session')

    await setSessionKnowledge(profileDir, 'two-level', ['kb-1'])
    await setSessionKnowledge(profileDir, 'three-level', ['kb-2'])
    await setSessionKnowledge(profileDir, 'zstd-session', ['kb-3'])
    await setSessionKnowledge(profileDir, 'orphan', ['kb-4'])
    await appendSessionCitation(profileDir, 'two-level', chunkCitation())
    await appendSessionCitation(profileDir, 'orphan', chunkCitation())

    const surviving = await pruneOrphanSessionKnowledge(profileDir, sessionsRoot)
    expect(Object.keys(surviving).sort()).toEqual(['three-level', 'two-level', 'zstd-session'])
    expect(existsSync(sessionCitationsPath(profileDir, 'orphan'))).toBe(false)
    expect(existsSync(sessionCitationsPath(profileDir, 'two-level'))).toBe(true)
    expect(Object.keys(await readSessionKnowledgeMap(profileDir)).sort())
      .toEqual(['three-level', 'two-level', 'zstd-session'])
  })

  test('keeps citation-only stores when the citations dir exists but no logs survive', async () => {
    const { profileDir, sessionsRoot } = makeWorkspace()
    mkdirSync(sessionsRoot, { recursive: true })
    await appendSessionCitation(profileDir, 'orphan-citations', chunkCitation())

    await pruneOrphanSessionKnowledge(profileDir, sessionsRoot)
    expect(existsSync(sessionCitationsPath(profileDir, 'orphan-citations'))).toBe(false)
  })

  test('a single unreadable log file skips that entry and never prunes mounts', async () => {
    const { profileDir, sessionsRoot } = makeWorkspace()
    writeSessionLog3(sessionsRoot, 'cwd-a', 'live-session')
    // 坏 zstd 帧：readSessionHeader 抛错。保守语义 = 本轮不剪枝，绝不以异常为由删挂载。
    const brokenDir = join(sessionsRoot, 'cwd-b')
    mkdirSync(brokenDir, { recursive: true })
    writeFileSync(join(brokenDir, 'broken.jsonl.zstd'), 'not-a-zstd-frame', 'utf8')

    await setSessionKnowledge(profileDir, 'live-session', ['kb-1'])
    await setSessionKnowledge(profileDir, 'keep-me', ['kb-2'])
    await appendSessionCitation(profileDir, 'keep-me', chunkCitation())
    const logs: string[] = []

    const surviving = await pruneOrphanSessionKnowledge(profileDir, sessionsRoot, message => logs.push(message))
    expect(Object.keys(surviving).sort()).toEqual(['keep-me', 'live-session'])
    expect(logs.length).toBeGreaterThan(0)
    expect(existsSync(sessionCitationsPath(profileDir, 'keep-me'))).toBe(true)
  })
})

describe('seven deletion and prune convergences', () => {
  test('session.remove releases the mount and posts the cleanup', async () => {
    const workspace = makeWorkspace()
    const sessionId = 'session-remove'
    writeSessionLog3(workspace.sessionsRoot, 'cwd', sessionId)
    await setSessionKnowledge(workspace.profileDir, sessionId, ['kb-1'])

    const runtime = makeKnowledgeRuntime([sessionId])
    const cleaned: string[] = []
    setSessionKnowledgeCleaner(id => {
      cleaned.push(id)
    })

    await callRoute('session.remove', makeRouteCtx(workspace, runtime), { sessionId })

    expect(runtime.huaanworkSessionKnowledge.has(sessionId)).toBe(false)
    expect(cleaned).toEqual([sessionId])
  })

  test('task.remove releases the bound session mount and posts the cleanup', async () => {
    const workspace = makeWorkspace()
    const project = await createProject(workspace.profileDir, { name: '项目', root: workspace.root })
    const task = await createTask(workspace.profileDir, { projectId: project.id, name: '任务' })
    const sessionId = 'session-task'
    await bindTaskSession(workspace.profileDir, { taskId: task.id, sessionId })

    const runtime = makeKnowledgeRuntime([sessionId])
    const cleaned: string[] = []
    setSessionKnowledgeCleaner(id => {
      cleaned.push(id)
    })

    await callRoute('task.remove', makeRouteCtx(workspace, runtime), { id: task.id })

    expect(runtime.huaanworkSessionKnowledge.has(sessionId)).toBe(false)
    expect(cleaned).toEqual([sessionId])
  })

  test('project.remove releases cascaded task session mounts and posts the cleanup', async () => {
    const workspace = makeWorkspace()
    const project = await createProject(workspace.profileDir, { name: '项目', root: workspace.root })
    const task = await createTask(workspace.profileDir, { projectId: project.id, name: '任务' })
    const sessionId = 'session-project'
    await bindTaskSession(workspace.profileDir, { taskId: task.id, sessionId })

    const runtime = makeKnowledgeRuntime([sessionId])
    const cleaned: string[] = []
    setSessionKnowledgeCleaner(id => {
      cleaned.push(id)
    })

    await callRoute('project.remove', makeRouteCtx(workspace, runtime), { projectId: project.id })

    expect(runtime.huaanworkSessionKnowledge.has(sessionId)).toBe(false)
    expect(cleaned).toEqual([sessionId])
  })

  test('automation.remove releases on-disk 3-level run session mounts and posts the cleanup', async () => {
    const workspace = makeWorkspace()
    const automation = await createAutomation(
      workspace.profileDir,
      normalizeAutomationInput(automationInput(), 1_000),
      1_000,
    )
    const sessionId = `huaanwork-auto-${automation.id}-r1`
    mkdirSync(join(workspace.sessionsRoot, 'cwd', sessionId), { recursive: true })

    const runtime = makeKnowledgeRuntime([sessionId])
    const cleaned: string[] = []
    setSessionKnowledgeCleaner(id => {
      cleaned.push(id)
    })

    await callRoute('automation.remove', makeRouteCtx(workspace, runtime), { id: automation.id })

    expect(runtime.huaanworkSessionKnowledge.has(sessionId)).toBe(false)
    expect(cleaned).toEqual([sessionId])
  })

  test('automation.pruneSessions releases pruned session mounts and posts the cleanup', async () => {
    const workspace = makeWorkspace()
    const automation = await createAutomation(
      workspace.profileDir,
      normalizeAutomationInput(automationInput(), 1_000),
      1_000,
    )
    const sessionId = `huaanwork-auto-${automation.id}-r1`
    mkdirSync(join(workspace.sessionsRoot, 'cwd', sessionId), { recursive: true })

    const runtime = makeKnowledgeRuntime([sessionId])
    const cleaned: string[] = []
    setSessionKnowledgeCleaner(id => {
      cleaned.push(id)
    })

    const result = await callRoute('automation.pruneSessions', makeRouteCtx(workspace, runtime), {}) as { removed: number }
    expect(result.removed).toBe(1)

    expect(runtime.huaanworkSessionKnowledge.has(sessionId)).toBe(false)
    expect(cleaned).toEqual([sessionId])
  })

  test('automation.deleteRun releases the run session mount and posts the cleanup', async () => {
    const workspace = makeWorkspace()
    const automation = await createAutomation(
      workspace.profileDir,
      normalizeAutomationInput(automationInput(), 1_000),
      1_000,
    )
    const sessionId = `huaanwork-auto-${automation.id}-r1`
    mkdirSync(join(workspace.sessionsRoot, 'cwd', sessionId), { recursive: true })
    await appendRun(workspace.profileDir, automation.id, {
      runId: 'r1',
      startedAt: 1_000,
      endedAt: 2_000,
      ok: true,
      output: 'ok',
      status: 'ok',
      sessionId,
    })

    const runtime = makeKnowledgeRuntime([sessionId])
    const cleaned: string[] = []
    setSessionKnowledgeCleaner(id => {
      cleaned.push(id)
    })

    await callRoute('automation.deleteRun', makeRouteCtx(workspace, runtime), {
      id: automation.id,
      runId: 'r1',
    })

    expect(runtime.huaanworkSessionKnowledge.has(sessionId)).toBe(false)
    expect(cleaned).toEqual([sessionId])
  })

  test('session-sweep orphan pruning drops mounts whose session log is gone', async () => {
    const workspace = makeWorkspace()
    writeSessionLog3(workspace.sessionsRoot, 'cwd', 'live-session')
    await setSessionKnowledge(workspace.profileDir, 'live-session', ['kb-1'])
    await setSessionKnowledge(workspace.profileDir, 'swept-session', ['kb-2'])
    await appendSessionCitation(workspace.profileDir, 'swept-session', chunkCitation())

    const surviving = await pruneOrphanSessionKnowledge(workspace.profileDir, workspace.sessionsRoot)
    expect(Object.keys(surviving)).toEqual(['live-session'])
    await waitForAsync(() => !existsSync(sessionCitationsPath(workspace.profileDir, 'swept-session')))

    // I-3：启动/清扫剪枝只清孤儿磁盘文件，不得留下进程内永久墓碑挡住同确定性 id 的后续会话写入。
    await appendSessionCitation(
      workspace.profileDir,
      'swept-session',
      chunkCitation({ clientMessageId: 'after-orphan-prune' }),
    )
    expect(await readSessionCitations(workspace.profileDir, 'swept-session')).toHaveLength(1)
  })
})

describe('startup hydration ordering', () => {
  test('apply() prunes orphans before hydrating the holder with version 1', async () => {
    const root = freshRoot()
    const config = hostConfig(root)
    mkdirSync(config.profileDir, { recursive: true })
    mkdirSync(config.dshHome, { recursive: true })
    writeFileSync(
      join(config.profileDir, 'session-knowledge.json'),
      `${JSON.stringify({ 'live-session': ['kb-1'], 'orphan-session': ['kb-2'] }, null, 2)}\n`,
      'utf8',
    )
    writeSessionLog3(join(config.dshHome, 'sessions'), 'cwd', 'live-session')

    const booted = await bootHuaanworkHost(config)
    try {
      expect(booted.ctx.huaanworkSessionKnowledge.get('live-session')).toEqual({
        kbIds: ['kb-1'],
        version: 1,
      })
      expect(booted.ctx.huaanworkSessionKnowledge.has('orphan-session')).toBe(false)
      expect(await readSessionKnowledgeMap(config.profileDir)).toEqual({ 'live-session': ['kb-1'] })
    } finally {
      await booted.ctx.fiber.dispose()
    }
  })
})
