/**
 * 知识库表内路由（规格 §9.3；M1-3 Task 5；M2-3 Task 4 增补 testEmbedding）。
 *
 * 18 条路由展开进 `ROUTE_TABLE`：库 CRUD、同步/重建/视觉补跑、非阻塞整理与取消、
 * 文档清单、Wiki 树/正文、事件、切片窗口、原生定位、Embedding 测试连接，以及
 * 会话挂载读写。全部经 `getKnowledgeHost()` / `getKnowledgeOrganizer()` 取当前
 * effect 实例，绝不捕获 effect 局部变量；缺失即 `503 knowledge-unavailable`。
 *
 * 错误口径：库已删、文件不存在、越界与参数非法走 `RouteError`（稳定 code），
 * 不把 `error` 塞进成功返回值。唯一例外是 `knowledge.chunk`：按规格 §9.3 返回
 * 结构化四分支 `status`；`knowledge.wikiFile` 的哈希不符回 200 + `versionMismatch`。
 */

import { realpath, stat } from 'node:fs/promises'
import { isAbsolute, resolve, sep } from 'node:path'

import type { KnowledgeCitation } from './knowledge/session-store.ts'
import { readSessionCitations, setSessionKnowledge } from './knowledge/session-store.ts'
import { getKnowledgeHost } from './knowledge/host-ref.ts'
import { getKnowledgeOrganizer } from './knowledge/organizer-ref.ts'
import type { KnowledgeHost } from './knowledge/host.ts'
import type { KnowledgeOrganizer } from './knowledge/organizer.ts'
import { KnowledgeSyncError } from './knowledge/sync-engine.ts'
import type { KnowledgeErrorCode } from './knowledge/types.ts'
import { errorRoute, RouteError } from './route-errors.ts'
import type { RouteRequest, RouteTableEntry } from './routes.ts'

/** 知识库路由的统一错误信封（与其它桌面域同构）。 */
const knowledgeRoute = errorRoute('knowledge-error')

/** `KnowledgeSyncError.code` → HTTP 状态；未知码按 400 收敛。 */
const KNOWLEDGE_ERROR_STATUS: Readonly<Record<KnowledgeErrorCode | 'rebuild-failed', number>> = {
  'knowledge-base-not-found': 404,
  'knowledge-base-deleting': 409,
  'knowledge-base-busy': 409,
  'knowledge-base-limit-reached': 409,
  'source-unavailable': 409,
  'wiki-reset-pending': 409,
  'index-error': 500,
  'rebuild-failed': 500,
  'invalid-source-dir': 400,
  'knowledge-vision-disabled': 409,
}

/** 已知非法 `filter` 的线缆枚举：未知值必须 400，不静默回落 `'all'`。 */
const EVENT_FILTERS = new Set(['all', 'alerts', 'organize', 'sync'])
/** 文档清单的状态筛选枚举。 */
const DOC_STATUSES = new Set(['indexed', 'partial', 'skipped', 'error'])
/** 文档清单的整理状态枚举。 */
const ORGANIZE_STATES = new Set(['pending', 'organized', 'failed'])

/**
 * `session.knowledge.set` 的 per-session 串行许可：校验、版本读取、落盘与内存镜像
 * 更新同在这条链上完成。重叠请求绝不读到同一个旧版本，落盘顺序与返回值一致。
 */
const sessionSetQueues = new Map<string, Promise<void>>()

function enqueueSessionSet<T>(key: string, task: () => Promise<T>): Promise<T> {
  const previous = sessionSetQueues.get(key) ?? Promise.resolve()
  const next = previous.then(task, task)
  const tail = next.then(() => undefined, () => undefined)
  sessionSetQueues.set(key, tail)
  return next.finally(() => {
    if (sessionSetQueues.get(key) === tail) sessionSetQueues.delete(key)
  })
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** 把宿主 `KnowledgeSyncError` 映射为稳定 `RouteError`；其余按 400 透传原文。 */
function mapKnowledgeError(error: unknown): never {
  if (error instanceof RouteError) throw error
  if (error instanceof KnowledgeSyncError) {
    throw new RouteError(KNOWLEDGE_ERROR_STATUS[error.code] ?? 400, error.code, error.message)
  }
  throw new RouteError(400, 'knowledge-error', errorMessage(error))
}

function requireHost(): KnowledgeHost {
  const host = getKnowledgeHost()
  if (host === undefined) throw new RouteError(503, 'knowledge-unavailable', 'knowledge host is not initialized')
  return host
}

function requireOrganizer(): KnowledgeOrganizer {
  const organizer = getKnowledgeOrganizer()
  if (organizer === undefined) {
    throw new RouteError(503, 'knowledge-unavailable', 'knowledge organizer is not initialized')
  }
  return organizer
}

function queryParam(req: RouteRequest, key: string): string | undefined {
  const value = req.query.get(key)
  return value === null ? undefined : value
}

function requireQueryParam(req: RouteRequest, key: string, method: string): string {
  const value = queryParam(req, key)
  if (value === undefined || value === '') throw new RouteError(400, 'bad-request', `${method} requires params.${key}`)
  return value
}

function bodyRecord(req: RouteRequest, method: string): Record<string, unknown> {
  if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
    throw new RouteError(400, 'bad-request', `${method} requires object body`)
  }
  return req.body as Record<string, unknown>
}

function bodyString(body: Record<string, unknown>, key: string, method: string): string {
  const value = body[key]
  if (typeof value !== 'string' || value.length === 0) {
    throw new RouteError(400, 'bad-request', `${method} requires params.${key}`)
  }
  return value
}

function optionalBodyString(body: Record<string, unknown>, key: string, method: string): string | undefined {
  const value = body[key]
  if (value === undefined) return undefined
  if (typeof value !== 'string' || value.length === 0) {
    throw new RouteError(400, 'bad-request', `${method} requires params.${key} to be a non-empty string`)
  }
  return value
}

function optionalBodyBoolean(body: Record<string, unknown>, key: string, method: string): boolean | undefined {
  const value = body[key]
  if (value === undefined) return undefined
  if (typeof value !== 'boolean') {
    throw new RouteError(400, 'bad-request', `${method} requires params.${key} to be a boolean`)
  }
  return value
}

function optionalQueryInteger(req: RouteRequest, key: string, method: string): number | undefined {
  const raw = queryParam(req, key)
  if (raw === undefined || raw === '') return undefined
  const parsed = Number(raw)
  if (!Number.isFinite(parsed) || !Number.isInteger(parsed)) {
    throw new RouteError(400, 'bad-request', `${method} requires params.${key} to be an integer`)
  }
  return parsed
}

/** `knowledge.reveal` 的库内包含性：`realpath` 结果必须仍是该库 `sourceDir` 内的普通文件。 */
function isInsideDir(child: string, parent: string): boolean {
  return child === parent || child.startsWith(parent.endsWith(sep) ? parent : `${parent}${sep}`)
}

/**
 * 解析 `knowledge.reveal` 的定位目标并做边界校验：
 * - 同时省略 `docId` 与 `relPath` 时定位已注册源文件夹本身（`realpath` 后须为真实目录）；
 * - 传入 `docId` 或 `relPath`（二选一）时定位该库 `sourceDir` 内的普通文件（`isInsideDir` + `isFile`）。
 * 越界、缺失或已删库分别返回明确错误；通过后才交给原生能力调用 `shell.showItemInFolder`。
 */
async function resolveRevealTarget(
  host: KnowledgeHost,
  input: { kbId: string; docId?: string; relPath?: string },
): Promise<{ readonly sourceDir: string; readonly absPath: string }> {
  const record = await host.getRecord(input.kbId)
  // 删除已受理（注册表条目尚在、但不在可写集合）同样按已删库拒绝，不再暴露路径。
  if (record === undefined || !host.getRegisteredKnowledgeBaseIds().has(input.kbId)) {
    throw new RouteError(404, 'kb-removed', `knowledge base ${input.kbId} is not registered`)
  }
  // 省略文件参数时定位库根文件夹本身（规格 §5.3 / §9.3）：不调用 openPath，只 showItemInFolder。
  if (input.docId === undefined && input.relPath === undefined) {
    let realSourceDir: string
    try {
      realSourceDir = await realpath(record.sourceDir)
    } catch {
      throw new RouteError(404, 'source-unavailable', `source directory for ${input.kbId} is unavailable`)
    }
    const dirInfo = await stat(realSourceDir).catch(() => undefined)
    if (dirInfo === undefined || !dirInfo.isDirectory()) {
      throw new RouteError(404, 'source-unavailable', `source directory for ${input.kbId} is unavailable`)
    }
    return { sourceDir: realSourceDir, absPath: realSourceDir }
  }
  let relPath = input.relPath
  if (input.docId !== undefined) {
    const doc = await host.getDoc(input.kbId, input.docId)
    if (doc === null) throw new RouteError(404, 'file-missing', `document ${input.docId} is not indexed`)
    relPath = doc.relPath
  }
  if (relPath === undefined || relPath === '') {
    throw new RouteError(400, 'bad-request', 'knowledge.reveal requires params.docId or params.relPath')
  }
  if (isAbsolute(relPath) || relPath.split(/[\\/]/u).includes('..')) {
    throw new RouteError(400, 'path-invalid', 'knowledge.reveal requires a relative path inside the source directory')
  }
  let realSourceDir: string
  let realTarget: string
  try {
    realSourceDir = await realpath(record.sourceDir)
    realTarget = await realpath(resolve(realSourceDir, relPath))
  } catch {
    throw new RouteError(404, 'file-missing', `file ${relPath} does not exist`)
  }
  if (!isInsideDir(realTarget, realSourceDir)) {
    throw new RouteError(400, 'path-invalid', `file ${relPath} escapes the registered source directory`)
  }
  const info = await stat(realTarget).catch(() => undefined)
  if (info === undefined || !info.isFile()) throw new RouteError(404, 'file-missing', `file ${relPath} is missing`)
  return { sourceDir: realSourceDir, absPath: realTarget }
}

/**
 * 18 条知识库路由（方法、HTTP、路径与顶层响应键见规格 §9.3 与任务契约表）。
 */
export const knowledgeRoutes: readonly RouteTableEntry[] = [
  {
    method: 'knowledge.list',
    http: 'GET',
    path: '/huaanwork/knowledge/list',
    handler: knowledgeRoute(async () => ({
      knowledgeBases: await requireHost().list(),
    })),
  },
  {
    method: 'knowledge.create',
    http: 'POST',
    path: '/huaanwork/knowledge/create',
    handler: knowledgeRoute(async (req) => {
      const body = bodyRecord(req, 'knowledge.create')
      const name = bodyString(body, 'name', 'knowledge.create')
      const sourceDir = bodyString(body, 'sourceDir', 'knowledge.create')
      const autoOrganize = optionalBodyBoolean(body, 'autoOrganize', 'knowledge.create')
      try {
        return {
          knowledgeBase: await requireHost().create({
            name,
            sourceDir,
            ...(autoOrganize === undefined ? {} : { autoOrganize }),
          }),
        }
      } catch (error) {
        mapKnowledgeError(error)
      }
    }),
  },
  {
    method: 'knowledge.update',
    http: 'POST',
    path: '/huaanwork/knowledge/update',
    handler: knowledgeRoute(async (req) => {
      const body = bodyRecord(req, 'knowledge.update')
      const id = bodyString(body, 'id', 'knowledge.update')
      const name = optionalBodyString(body, 'name', 'knowledge.update')
      const sourceDir = optionalBodyString(body, 'sourceDir', 'knowledge.update')
      const autoOrganize = optionalBodyBoolean(body, 'autoOrganize', 'knowledge.update')
      const watchPaused = optionalBodyBoolean(body, 'watchPaused', 'knowledge.update')
      try {
        return {
          knowledgeBase: await requireHost().update(id, {
            ...(name === undefined ? {} : { name }),
            ...(sourceDir === undefined ? {} : { sourceDir }),
            ...(autoOrganize === undefined ? {} : { autoOrganize }),
            ...(watchPaused === undefined ? {} : { watchPaused }),
          }),
        }
      } catch (error) {
        mapKnowledgeError(error)
      }
    }),
  },
  {
    method: 'knowledge.remove',
    http: 'POST',
    path: '/huaanwork/knowledge/remove',
    handler: knowledgeRoute(async (req) => {
      const id = bodyString(bodyRecord(req, 'knowledge.remove'), 'id', 'knowledge.remove')
      try {
        await requireHost().remove(id)
      } catch (error) {
        mapKnowledgeError(error)
      }
      return { removed: true }
    }),
  },
  {
    method: 'knowledge.sync',
    http: 'POST',
    path: '/huaanwork/knowledge/sync',
    handler: knowledgeRoute(async (req) => {
      const id = bodyString(bodyRecord(req, 'knowledge.sync'), 'id', 'knowledge.sync')
      try {
        // 契约：等待同步真正完成后再回包（客户端已把它列进 30 分钟预算）。
        await requireHost().sync(id)
      } catch (error) {
        mapKnowledgeError(error)
      }
      return { accepted: true }
    }),
  },
  {
    method: 'knowledge.rebuild',
    http: 'POST',
    path: '/huaanwork/knowledge/rebuild',
    handler: knowledgeRoute(async (req) => {
      const id = bodyString(bodyRecord(req, 'knowledge.rebuild'), 'id', 'knowledge.rebuild')
      try {
        await requireHost().rebuild(id)
      } catch (error) {
        mapKnowledgeError(error)
      }
      return { accepted: true }
    }),
  },
  {
    // M2-2 Task 6 第 109 条：视觉补跑闭环（R-1 选 B）。非阻塞受理；`cancel: true`
    // 只中止在途批次（不新排候选），响应仍保持 `{ accepted, queuedCount }` 契约。
    method: 'knowledge.retrySkipped',
    http: 'POST',
    path: '/huaanwork/knowledge/retrySkipped',
    handler: knowledgeRoute(async (req) => {
      const body = bodyRecord(req, 'knowledge.retrySkipped')
      const id = bodyString(body, 'id', 'knowledge.retrySkipped')
      const cancel = optionalBodyBoolean(body, 'cancel', 'knowledge.retrySkipped')
      const host = requireHost()
      try {
        if (cancel === true) {
          await host.cancelRetrySkipped(id)
          return { accepted: true, queuedCount: 0 }
        }
        return await host.retrySkipped(id)
      } catch (error) {
        mapKnowledgeError(error)
      }
    }),
  },
  {
    // M2-3 Task 4 第 110 条：设置页「测试连接」。只读当前 allow_network 走同一
    // 局域网门禁与脱敏路径；成功/失败按 R-2 映射为公开线缆（内部 modelKey 不落线缆），
    // 且绝不写设置。空字符串密钥合法（本地 Ollama/vLLM）。
    method: 'knowledge.testEmbedding',
    http: 'POST',
    path: '/huaanwork/knowledge/testEmbedding',
    handler: knowledgeRoute(async (req) => {
      const body = bodyRecord(req, 'knowledge.testEmbedding')
      const baseUrl = bodyString(body, 'base_url', 'knowledge.testEmbedding')
      const model = bodyString(body, 'model', 'knowledge.testEmbedding')
      // G4-M2：纯空白模型名与空串同口径拒绝，绝不把空白模型名发给上游。
      if (model.trim() === '') {
        throw new RouteError(400, 'bad-request', 'knowledge.testEmbedding requires params.model to be non-blank')
      }
      const apiKeyRaw = body['api_key']
      if (apiKeyRaw !== undefined && typeof apiKeyRaw !== 'string') {
        throw new RouteError(400, 'bad-request', 'knowledge.testEmbedding requires params.api_key to be a string')
      }
      return await requireHost().testEmbedding({
        baseUrl,
        model,
        apiKey: apiKeyRaw ?? '',
      })
    }),
  },
  {
    method: 'knowledge.organize',
    http: 'POST',
    path: '/huaanwork/knowledge/organize',
    handler: knowledgeRoute(async (req, ctx) => {
      const body = bodyRecord(req, 'knowledge.organize')
      const id = bodyString(body, 'id', 'knowledge.organize')
      const docId = optionalBodyString(body, 'docId', 'knowledge.organize')
      const retryFailed = optionalBodyBoolean(body, 'retryFailed', 'knowledge.organize')
      const organizer = requireOrganizer()
      let background: Promise<void>
      try {
        // 同步段（assert + 清 supression 闩 + 取代际号）在 requestManual 内完成；
        // 后台等待/重置/评估不阻塞本响应。
        background = organizer.requestManual(id, {
          ...(docId === undefined ? {} : { docId }),
          ...(retryFailed === undefined ? {} : { retryFailed }),
        })
      } catch (error) {
        mapKnowledgeError(error)
      }
      void background.catch((error: unknown) => {
        ctx.logger(`knowledge.organize background failed for ${id}: ${errorMessage(error)}`)
      })
      return { accepted: true, id }
    }),
  },
  {
    method: 'knowledge.organizeCancel',
    http: 'POST',
    path: '/huaanwork/knowledge/organizeCancel',
    handler: knowledgeRoute(async (req) => {
      const id = bodyString(bodyRecord(req, 'knowledge.organizeCancel'), 'id', 'knowledge.organizeCancel')
      const host = requireHost()
      const organizer = requireOrganizer()
      if ((await host.getRecord(id)) === undefined) {
        throw new RouteError(404, 'knowledge-base-not-found', `knowledge base ${id} is not registered`)
      }
      // 直接挂 `user-stop` 闩并等在途取消结算：不排进手动后台队列，绝不被
      // `waitForKbSlotIdle` / `resetOrganizeFailures` 堵住。
      await organizer.cancelForKb(id, 'user-stop')
      return { accepted: true, id }
    }),
  },
  {
    method: 'knowledge.docs',
    http: 'GET',
    path: '/huaanwork/knowledge/docs',
    handler: knowledgeRoute(async (req) => {
      const id = requireQueryParam(req, 'id', 'knowledge.docs')
      const status = queryParam(req, 'status')
      if (status !== undefined && !DOC_STATUSES.has(status)) {
        throw new RouteError(400, 'bad-request', `knowledge.docs does not accept status ${status}`)
      }
      const organizeState = queryParam(req, 'organizeState')
      if (organizeState !== undefined && !ORGANIZE_STATES.has(organizeState)) {
        throw new RouteError(400, 'bad-request', `knowledge.docs does not accept organizeState ${organizeState}`)
      }
      const pathQuery = queryParam(req, 'pathQuery')
      const limit = optionalQueryInteger(req, 'limit', 'knowledge.docs')
      const offset = optionalQueryInteger(req, 'offset', 'knowledge.docs')
      try {
        const result = await requireHost().listDocs(id, {
          ...(status === undefined ? {} : { status: status as 'indexed' | 'partial' | 'skipped' | 'error' }),
          ...(organizeState === undefined
            ? {}
            : { organizeState: organizeState as 'pending' | 'organized' | 'failed' }),
          ...(pathQuery === undefined ? {} : { pathQuery }),
          ...(limit === undefined ? {} : { limit }),
          ...(offset === undefined ? {} : { offset }),
        })
        return { docs: result.docs, total: result.total }
      } catch (error) {
        mapKnowledgeError(error)
      }
    }),
  },
  {
    method: 'knowledge.wikiTree',
    http: 'GET',
    path: '/huaanwork/knowledge/wikiTree',
    handler: knowledgeRoute(async (req) => {
      const id = requireQueryParam(req, 'id', 'knowledge.wikiTree')
      const tree = await requireHost().wikiTree(id)
      if (tree.status === 'kb-removed') {
        throw new RouteError(404, 'kb-removed', `knowledge base ${id} is not registered`)
      }
      if (tree.status === 'wiki-reset-pending') {
        throw new RouteError(409, 'wiki-reset-pending', `knowledge base ${id} is resetting its wiki`)
      }
      return { nodes: tree.nodes }
    }),
  },
  {
    method: 'knowledge.wikiFile',
    http: 'GET',
    path: '/huaanwork/knowledge/wikiFile',
    handler: knowledgeRoute(async (req) => {
      const id = requireQueryParam(req, 'id', 'knowledge.wikiFile')
      const path = requireQueryParam(req, 'path', 'knowledge.wikiFile')
      const expectedSha256 = queryParam(req, 'expectedSha256')
      const result = await requireHost().readWikiFile({
        kbId: id,
        path,
        ...(expectedSha256 === undefined ? {} : { expectedSha256 }),
      })
      switch (result.status) {
        case 'ok':
          return {
            wikiSha256: result.wikiSha256,
            body: result.body,
            ...(result.title === undefined ? {} : { title: result.title }),
            sourceUnavailable: result.sourceUnavailable,
          }
        case 'version-mismatch':
          // 200 + 当前指纹：不把新正文当作所请求的版本。
          return {
            wikiSha256: result.wikiSha256,
            versionMismatch: true,
            sourceUnavailable: result.sourceUnavailable,
          }
        case 'kb-removed':
          throw new RouteError(404, 'kb-removed', `knowledge base ${id} is not registered`)
        case 'file-missing':
          throw new RouteError(404, 'file-missing', `wiki file ${path} does not exist`)
        case 'file-too-large':
          throw new RouteError(413, 'file-too-large', `wiki file ${path} exceeds the size limit`)
        case 'path-invalid':
          throw new RouteError(400, 'path-invalid', `wiki file ${path} is not a safe relative path`)
        case 'wiki-reset-pending':
          throw new RouteError(409, 'wiki-reset-pending', `knowledge base ${id} is resetting its wiki`)
      }
    }),
  },
  {
    method: 'knowledge.events',
    http: 'GET',
    path: '/huaanwork/knowledge/events',
    handler: knowledgeRoute(async (req) => {
      const id = requireQueryParam(req, 'id', 'knowledge.events')
      const limit = optionalQueryInteger(req, 'limit', 'knowledge.events')
      if (limit !== undefined && limit < 0) {
        throw new RouteError(400, 'bad-request', 'knowledge.events requires a non-negative limit')
      }
      const filter = queryParam(req, 'filter')
      if (filter !== undefined && !EVENT_FILTERS.has(filter)) {
        throw new RouteError(400, 'bad-request', `knowledge.events does not accept filter ${filter}`)
      }
      const events = await requireHost().getEvents(id, {
        ...(limit === undefined ? {} : { limit }),
        ...(filter === undefined ? {} : { filter: filter as 'all' | 'alerts' | 'organize' | 'sync' }),
      })
      return { events }
    }),
  },
  {
    method: 'knowledge.chunk',
    http: 'GET',
    path: '/huaanwork/knowledge/chunk',
    handler: knowledgeRoute(async (req) => {
      const id = requireQueryParam(req, 'id', 'knowledge.chunk')
      const docId = requireQueryParam(req, 'docId', 'knowledge.chunk')
      const ordinal = optionalQueryInteger(req, 'ordinal', 'knowledge.chunk')
      if (ordinal === undefined) {
        throw new RouteError(400, 'bad-request', 'knowledge.chunk requires params.ordinal')
      }
      const window = optionalQueryInteger(req, 'window', 'knowledge.chunk')
      const expectedSha256 = queryParam(req, 'expectedSha256')
      const expectedExtractConfigHash = queryParam(req, 'expectedExtractConfigHash')
      // 四分支结构化 status：`kb-removed` / `chunk-missing` / `version-mismatch` 不是 HTTP 错误。
      return await requireHost().getChunk({
        kbId: id,
        docId,
        ordinal,
        ...(window === undefined ? {} : { window }),
        ...(expectedSha256 === undefined ? {} : { expectedSha256 }),
        ...(expectedExtractConfigHash === undefined ? {} : { expectedExtractConfigHash }),
      })
    }),
  },
  {
    method: 'knowledge.reveal',
    http: 'POST',
    path: '/huaanwork/knowledge/reveal',
    handler: knowledgeRoute(async (req, ctx) => {
      const body = bodyRecord(req, 'knowledge.reveal')
      const kbId = bodyString(body, 'kbId', 'knowledge.reveal')
      const docId = optionalBodyString(body, 'docId', 'knowledge.reveal')
      const relPath = optionalBodyString(body, 'relPath', 'knowledge.reveal')
      if (docId !== undefined && relPath !== undefined) {
        throw new RouteError(400, 'bad-request', 'knowledge.reveal accepts only one of params.docId or params.relPath')
      }
      const target = await resolveRevealTarget(requireHost(), {
        kbId,
        ...(docId === undefined ? {} : { docId }),
        ...(relPath === undefined ? {} : { relPath }),
      })
      const native = ctx.knowledgeNative
      if (native === undefined) {
        throw new RouteError(503, 'knowledge-native-unavailable', 'knowledge.reveal requires the native capability')
      }
      await native.revealInFolder(target.absPath)
      return { ok: true }
    }),
  },
  {
    method: 'session.knowledge.get',
    http: 'GET',
    path: '/huaanwork/session/knowledge/get',
    handler: knowledgeRoute(async (req, ctx) => {
      const sessionId = requireQueryParam(req, 'sessionId', 'session.knowledge.get')
      const mount = ctx.runtimeCtx?.huaanworkSessionKnowledge?.get(sessionId)
      const citations: readonly KnowledgeCitation[] = await readSessionCitations(
        ctx.profileDir,
        sessionId,
        ctx.logger,
      )
      return {
        kbIds: mount?.kbIds ?? [],
        citations,
        version: mount?.version ?? 0,
      }
    }),
  },
  {
    method: 'session.knowledge.set',
    http: 'POST',
    path: '/huaanwork/session/knowledge/set',
    handler: knowledgeRoute(async (req, ctx) => {
      const body = bodyRecord(req, 'session.knowledge.set')
      const sessionId = bodyString(body, 'sessionId', 'session.knowledge.set')
      const raw = body['kbIds']
      if (!Array.isArray(raw)) {
        throw new RouteError(400, 'bad-request', 'session.knowledge.set requires params.kbIds to be an array')
      }
      const holder = ctx.runtimeCtx?.huaanworkSessionKnowledge
      // 整个「校验 + 读版本 + 落盘 + 更新内存」在同一 per-session 许可内完成：
      // 重叠 set 各自拿到连续版本，写回闸门不会看到重复版本或被删除库重新写回。
      const key = `${resolve(ctx.profileDir)}\u0000${sessionId}`
      return await enqueueSessionSet(key, async () => {
        const host = requireHost()
        const deduped: string[] = []
        for (const kbId of raw) {
          if (typeof kbId !== 'string' || kbId.length === 0) {
            throw new RouteError(400, 'bad-request', 'session.knowledge.set requires non-empty string kbIds')
          }
          if (deduped.includes(kbId)) continue
          const record = await host.getRecord(kbId)
          if (record === undefined) {
            throw new RouteError(400, 'knowledge-base-not-found', `knowledge base ${kbId} is not registered`)
          }
          if (!host.getRegisteredKnowledgeBaseIds().has(kbId)) {
            throw new RouteError(409, 'knowledge-base-deleting', `knowledge base ${kbId} is being deleted`)
          }
          deduped.push(kbId)
        }
        // 单调版本：每次成功 set 都 +1，包括清空到 `[]`（保留空条目而不是删键），
        // 使 Task 2 的写回闸门 `current.version === kbSetVersion` 不能跨 set+清空窗口。
        const version = (holder?.get(sessionId)?.version ?? 0) + 1
        await setSessionKnowledge(ctx.profileDir, sessionId, deduped, ctx.logger)
        holder?.set(sessionId, { kbIds: Object.freeze([...deduped]), version })
        return { kbIds: Object.freeze([...deduped]), version }
      })
    }),
  },
]
