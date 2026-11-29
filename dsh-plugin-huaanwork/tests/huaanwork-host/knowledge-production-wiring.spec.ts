/**
 * 评审 I-3(2026-11-28)补全:生产 `index.ts` 的 M1-3 关键接线必须被真实 `apply()` 穿过。
 *
 * 既有 E2E(`knowledge-m1-e2e.spec.ts`)的 Worker/SQLite/文件底座是真的,但宿主接线是
 * 手搭的:手搭 toolCtx、手写 frozenTurnKb / 附件 / 回合锚点。因此「把 `index.ts:223` 的
 * `{ global: true }` 删掉」「生产 toolCtx 的 holder 集不足以执行 `kb_search`」
 * 「`narrowKnowledgeNativeCapability` 赋值丢失」这三类回归在所有旧测试全绿时静默漏过。
 *
 * 本文件一律经 `bootHuaanworkHost`(临时 profile + 真实 Cordis Context + 生产 `apply()`)
 * 起宿主,覆盖四个接线点:
 * 1. 知识库 `agent/inbox/claimed` 冻结钩子的注册选项必须是 `{ global: true }`
 *    (vi.mock 保留 actual 并标记返回 listener,再包装 `ctx.on` 捕获选项;
 *    先例:`expert-team-observer.spec.ts` 的 optionsSeen 断言);
 * 2. 生产 tools effect 注册的 `kb_search` 工具定义能真实执行:真实 KnowledgeHost /
 *    Storage Worker / FTS 索引,holder 用生产 apply 注入的同一批 ctx 实例;
 * 3. `knowledge/changed` 与 `knowledge/event` 经 routeCtx.emit 桥到真实事件 hub
 *    (vi.mock 保留 actual、捕获 hub,再向 `hub.server` emit connection 一个
 *    readyState=OPEN 的 fake socket 收集 JSON 帧);
 * 4. 生产 `/huaanwork` prefix handler + `narrowKnowledgeNativeCapability` 赋值后的
 *    `knowledge.reveal` 正向路径(自定义 `desktopRuntime.revealInFolder`)。
 *
 * 16 条路由的全量真实 effect 测试已在校准时判为过宽,这里只保留 reveal 正向一条。
 */
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import type { IncomingMessage } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { WebSocket } from 'ws'

import { attachAgentTools } from '../../src/huaanwork-guardrails/agent-attachments.ts'
import { sampleFrozenTurnKnowledge } from '../../src/huaanwork-host/knowledge/claimed-hook.ts'
import { getKnowledgeHost } from '../../src/huaanwork-host/knowledge/host-ref.ts'
import {
  readSessionCitations,
  SESSION_CITATIONS_DIR,
  type KnowledgeChunkCitation,
} from '../../src/huaanwork-host/knowledge/session-store.ts'
import { KB_QUERY_TOOLS } from '../../src/huaanwork-host/knowledge/tool-names.ts'
import { bootHuaanworkHost, hostConfig } from './startup-sweep-fixture.ts'

/** 被标记的知识库 claimed listener:vi.mock 工厂在模块图求值前运行,必须 vi.hoisted。 */
const knowledgeClaimedListeners = vi.hoisted(() => new Set<unknown>())
/** 每次生产 `apply()` 创建的事件 hub(按 boot 顺序)。 */
const createdEventHubs = vi.hoisted(
  () => [] as import('../../src/huaanwork-host/events.ts').HuaanworkEventHub[],
)

vi.mock('../../src/huaanwork-host/knowledge/claimed-hook.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/huaanwork-host/knowledge/claimed-hook.ts')>()
  return {
    ...actual,
    makeKnowledgeAttachmentClaimed: (
      ctx: Parameters<typeof actual.makeKnowledgeAttachmentClaimed>[0],
    ): ReturnType<typeof actual.makeKnowledgeAttachmentClaimed> => {
      const listener = actual.makeKnowledgeAttachmentClaimed(ctx)
      knowledgeClaimedListeners.add(listener)
      return listener
    },
  }
})

vi.mock('../../src/huaanwork-host/events.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/huaanwork-host/events.ts')>()
  return {
    ...actual,
    createHuaanworkEventHub: (): import('../../src/huaanwork-host/events.ts').HuaanworkEventHub => {
      const hub = actual.createHuaanworkEventHub()
      createdEventHubs.push(hub)
      return hub
    },
  }
})

const tempDirs: string[] = []

function makeRoot(prefix: string): string {
  // macOS `/var` → `/private/var`:reveal 的 realpath 断言要求根目录先取 realpath。
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

interface CapturedToolDefinition {
  readonly name: string
  execute(args: Record<string, unknown>, exec: unknown): Promise<{ readonly text: string }>
}

/** tools 服务后提供:生产 tools effect 随之激活(与 knowledge-organizer-integration 同法)。 */
function provideToolCapture(ctx: { provide(name: string, value: unknown): () => Promise<void> | void }): {
  registered: Map<string, CapturedToolDefinition>
  dispose: () => Promise<void> | void
} {
  const registered = new Map<string, CapturedToolDefinition>()
  const dispose = ctx.provide('tools', {
    register(definition: { name: string }) {
      registered.set(definition.name, definition as unknown as CapturedToolDefinition)
      return () => {
        registered.delete(definition.name)
      }
    },
  })
  return { registered, dispose }
}

describe('production apply() knowledge wiring (review I-3)', () => {
  it('registers the knowledge agent/inbox/claimed listener with { global: true }', async () => {
    const root = makeRoot('kb-wiring-claimed-')
    const config = hostConfig(root)
    const onCalls: Array<{ event: string | symbol; listener: unknown; options: unknown }> = []
    const booted = await bootHuaanworkHost(config, {
      beforeApply: (ctx) => {
        const original = ctx.on.bind(ctx) as (
          name: string | symbol,
          listener: (...args: never[]) => unknown,
          options?: unknown,
        ) => unknown
        ctx.on = ((name: string | symbol, listener: (...args: never[]) => unknown, options?: unknown) => {
          onCalls.push({ event: name, listener, options })
          return original(name, listener, options)
        }) as typeof ctx.on
      },
    })
    try {
      const knowledgeCalls = onCalls.filter(
        (call) => call.event === 'agent/inbox/claimed' && knowledgeClaimedListeners.has(call.listener),
      )
      // 删掉 `{ global: true }` 时冻结钩子在真实进程里收不到事件、整套挂载冻结静默失效;
      // 本断言随之失败,而手搭钩子的旧测试仍绿——这正是 I-3(a) 要堵的缺口。
      expect(knowledgeCalls).toHaveLength(1)
      expect(knowledgeCalls[0]?.options).toEqual({ global: true })
    } finally {
      await booted.ctx.fiber.dispose()
    }
  }, 30_000)

  it('executes kb_search through the tool definition the real apply() registered', async () => {
    const root = makeRoot('kb-wiring-search-')
    const config = hostConfig(root)
    const sourceDir = join(root, 'source')
    mkdirSync(sourceDir, { recursive: true })
    writeFileSync(join(sourceDir, 'notes.md'), '# 组织章程\n\n季度复盘由风控委员会负责。\n')
    const booted = await bootHuaanworkHost(config)
    const { registered, dispose } = provideToolCapture(booted.ctx)
    try {
      // (a) 生产 tools effect 必须把四条只读检索工具真正注册进 tools 服务。
      for (const name of KB_QUERY_TOOLS) {
        await vi.waitFor(() => expect(registered.has(name)).toBe(true), { timeout: 5_000 })
      }
      // (b) 真实 KnowledgeHost + Storage Worker:文档经提取、FTS 落库后可检索。
      const host = getKnowledgeHost()
      expect(host).toBeDefined()
      const record = await host!.create({ name: '接线检索库', sourceDir, autoOrganize: false })
      await host!.sync(record.id)
      const docs = (await host!.listDocs(record.id)).docs
      expect(docs.some((doc) => doc.status === 'indexed' && doc.chunkCount > 0)).toBe(true)

      // (c) 生产 toolCtx 的 holder 就是 apply 注入的同一批 ctx 实例,直接写 ctx holder:
      // 冻结集、会话附件与回合锚点三者齐备,工具执行的 fail-closed 前置才全部通过。
      const sessionId = 'session-wiring-search'
      const frozen = sampleFrozenTurnKnowledge([record.id])
      expect(frozen.kbIds).toEqual([record.id])
      booted.ctx.huaanworkFrozenTurnKb.set(sessionId, frozen)
      attachAgentTools(booted.ctx.huaanworkAttachments, sessionId, KB_QUERY_TOOLS)
      const clientMessageId = 'cm-wiring-search-1'
      booted.ctx.huaanworkTurnAnchors.notePreStep(
        sessionId,
        [{ role: 'user', id: clientMessageId, source: { kind: 'user' } }],
        new Date().toISOString(),
      )

      const kbSearch = registered.get('kb_search')
      expect(kbSearch).toBeDefined()
      const result = await kbSearch!.execute(
        { query: '复盘' },
        { agent: { id: sessionId, session: { id: sessionId } }, callId: 'call-kb_search' },
      )
      const parsed = JSON.parse(result.text) as {
        results: Array<{ kbId: string; excerpt: string }>
        skippedKbIds: string[]
      }
      expect(parsed.skippedKbIds).toEqual([])
      expect(parsed.results.length).toBeGreaterThan(0)
      expect(parsed.results[0]?.kbId).toBe(record.id)
      expect(parsed.results[0]?.excerpt).toContain('复盘')

      // (d) 引用归集到根会话并落盘 session-citations 文件(生产 holder 路径)。
      const citationsFile = join(config.profileDir, SESSION_CITATIONS_DIR, `${sessionId}.json`)
      await vi.waitFor(() => expect(existsSync(citationsFile)).toBe(true), { timeout: 5_000 })
      const citations = await readSessionCitations(config.profileDir, sessionId)
      const chunkCitations = citations.filter(
        (citation): citation is KnowledgeChunkCitation => citation.kind === 'chunk',
      )
      expect(chunkCitations.length).toBeGreaterThan(0)
      expect(chunkCitations[0]).toMatchObject({ kind: 'chunk', clientMessageId, kbId: record.id })
      expect(chunkCitations[0]?.excerpt).toContain('复盘')

      // M-3 生产注入：同一定义在引用路径校验失败时必须经 routeCtx.logger 留下诊断。
      // 删掉 index.ts 的 huaanworkLogger 注入，这里会静默且本断言变红。
      const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined)
      try {
        const invalidSession = 'invalid/session'
        booted.ctx.huaanworkFrozenTurnKb.set(invalidSession, frozen)
        attachAgentTools(booted.ctx.huaanworkAttachments, invalidSession, KB_QUERY_TOOLS)
        booted.ctx.huaanworkTurnAnchors.notePreStep(
          invalidSession,
          [{ role: 'user', id: 'cm-wiring-invalid', source: { kind: 'user' } }],
          new Date().toISOString(),
        )
        const logged = await kbSearch!.execute(
          { query: '复盘' },
          { agent: { id: invalidSession, session: { id: invalidSession } }, callId: 'call-invalid-citation' },
        )
        expect((JSON.parse(logged.text) as { results: unknown[] }).results.length).toBeGreaterThan(0)
        expect(
          logSpy.mock.calls.some(call =>
            String(call[0]).includes('[knowledge] invalid citation session id:')),
        ).toBe(true)
      } finally {
        logSpy.mockRestore()
      }
    } finally {
      await dispose()
      await booted.ctx.fiber.dispose()
    }
  }, 60_000)

  it('bridges knowledge/changed and knowledge/event onto the real event hub socket', async () => {
    const root = makeRoot('kb-wiring-events-')
    const config = hostConfig(root)
    const sourceDir = join(root, 'source')
    mkdirSync(sourceDir, { recursive: true })
    writeFileSync(join(sourceDir, 'alpha.md'), '# Alpha\n\n事件桥接。\n')
    const booted = await bootHuaanworkHost(config)
    try {
      // 本次 boot 的 hub 是最近一次 createHuaanworkEventHub 的返回(每次 apply 恰创建一个)。
      const hub = createdEventHubs.at(-1)
      expect(hub).toBeDefined()
      const frames: Array<Record<string, unknown>> = []
      const socket = {
        readyState: WebSocket.OPEN,
        send(frame: string): void {
          frames.push(JSON.parse(frame) as Record<string, unknown>)
        },
        on(): unknown {
          return socket
        },
        terminate(): void {},
      }
      hub!.server.emit('connection', socket as never)
      // 真实 connection 处理器:连接即补发 ready 帧,证明 socket 进了广播集合。
      expect(frames.some((frame) => frame['event'] === 'sidecar/status' && frame['ready'] === true)).toBe(true)

      const host = getKnowledgeHost()
      expect(host).toBeDefined()
      const record = await host!.create({ name: '事件桥接库', sourceDir, autoOrganize: false })
      await host!.sync(record.id)

      // create/sync 提交后:宿主 onChanged → routeCtx.emit → hub.broadcast → socket。
      await vi.waitFor(() => {
        expect(
          frames.some((frame) => {
            if (frame['event'] !== 'knowledge/changed') return false
            const knowledgeBase = frame['knowledgeBase'] as { id?: string } | undefined
            return knowledgeBase?.id === record.id
          }),
        ).toBe(true)
      }, { timeout: 15_000 })
      await vi.waitFor(() => {
        expect(
          frames.some((frame) => frame['event'] === 'knowledge/event' && frame['kbId'] === record.id),
        ).toBe(true)
      }, { timeout: 15_000 })
      const eventFrame = frames.find(
        (frame) => frame['event'] === 'knowledge/event' && frame['kbId'] === record.id,
      )
      expect((eventFrame?.['record'] as { kind?: string } | undefined)?.kind).toBeDefined()
      // 两条桥都不带 sessionId(规格 §8.3)。
      for (const frame of frames) {
        if (frame['event'] !== 'knowledge/changed' && frame['event'] !== 'knowledge/event') continue
        expect(Object.keys(frame)).not.toContain('sessionId')
      }
    } finally {
      await booted.ctx.fiber.dispose()
    }
  }, 60_000)

  it('serves knowledge.reveal through the production /huaanwork prefix handler and narrowed native capability', async () => {
    const root = makeRoot('kb-wiring-reveal-')
    const config = hostConfig(root)
    const sourceDir = join(root, 'source')
    mkdirSync(sourceDir, { recursive: true })
    const targetFile = join(sourceDir, 'notes.md')
    writeFileSync(targetFile, '# 组织章程\n\n定位目标。\n')
    const revealInFolder = vi.fn(async (_path: string): Promise<void> => undefined)
    const booted = await bootHuaanworkHost(config, { desktopRuntime: { revealInFolder } })
    try {
      // 生产 registerHuaanworkRoutes 的 prefix 路由:handler 闭包持有真实 routeCtx,
      // 其 knowledgeNative 来自 apply 顶层的 narrowKnowledgeNativeCapability 赋值。
      const route = booted.registeredRoutes.find((entry) => entry.path === '/huaanwork')
      expect(route?.handler).toBeTypeOf('function')
      const host = getKnowledgeHost()
      expect(host).toBeDefined()
      const record = await host!.create({ name: '定位库', sourceDir, autoOrganize: false })

      const invokeReveal = async (bodyObj: Record<string, unknown>): Promise<{ status: number; body: string }> => {
        const payload = JSON.stringify(bodyObj)
        const req = Readable.from([Buffer.from(payload, 'utf8')]) as unknown as IncomingMessage
        Object.assign(req, {
          method: 'POST',
          url: '/huaanwork/knowledge/reveal',
          headers: {
            host: '127.0.0.1:43120',
            origin: 'http://127.0.0.1:43120',
            'content-type': 'application/json',
            'content-length': String(Buffer.byteLength(payload)),
          },
          socket: { remoteAddress: '127.0.0.1' },
        })
        let status = 0
        let body = ''
        let resolveEnd!: () => void
        const ended = new Promise<void>((resolve) => {
          resolveEnd = resolve
        })
        const res = {
          writeHead(nextStatus: number): unknown {
            status = nextStatus
            return res
          },
          end(chunk?: unknown): void {
            body = typeof chunk === 'string' ? chunk : ''
            resolveEnd()
          },
        }
        ;(route!.handler as (request: IncomingMessage, response: unknown) => void)(req, res)
        await ended
        return { status, body }
      }

      const fileRes = await invokeReveal({ kbId: record.id, relPath: 'notes.md' })
      expect(fileRes.status).toBe(200)
      expect(JSON.parse(fileRes.body)).toEqual({ ok: true })
      // 原生能力收到的是库内 realpath 后的绝对路径。
      expect(revealInFolder).toHaveBeenCalledTimes(1)
      expect(revealInFolder).toHaveBeenLastCalledWith(realpathSync(targetFile))

      // 省略 docId 与 relPath 时走库根级定位，收到 realpath 后的源目录。
      const rootRes = await invokeReveal({ kbId: record.id })
      expect(rootRes.status).toBe(200)
      expect(JSON.parse(rootRes.body)).toEqual({ ok: true })
      expect(revealInFolder).toHaveBeenCalledTimes(2)
      expect(revealInFolder).toHaveBeenLastCalledWith(realpathSync(sourceDir))
    } finally {
      await booted.ctx.fiber.dispose()
    }
  }, 60_000)
})
