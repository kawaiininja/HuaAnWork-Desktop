import type { RpcEvent } from './rpc-types.ts'
export type { RpcEvent }

export type TreeNode = { name: string; path: string; isDir: boolean; children?: TreeNode[] }

const REQUEST_TIMEOUT_MS = 180_000 // 平移旧 sidecar.rs:102 的 RPC 超时
/**
 * 这些调用要等长任务完成，不能用 180 秒把仍在合法运行的操作标成失败。
 * `knowledge.sync/rebuild/update` 的契约是同步等待（索引重建/全量对账/重绑）；
 * `knowledge.organize` 与 `knowledge.organizeCancel` 必须留在普通预算内。
 */
const LONG_RUNNING_METHODS = new Set([
  'session.send',
  'session.resume',
  'knowledge.rebuild',
  'knowledge.sync',
  'knowledge.update',
])
const LONG_REQUEST_TIMEOUT_MS = 30 * 60_000
/** 等待用户在系统另存为对话框中决定;不能由 180 秒超时抢先判失败。 */
const INTERACTIVE_METHODS = new Set(['artifact.download'])

const DIRECTORY_PICKER_PATH = '/_dsh/desktop/pick-directory'

// —— 118 方法 → route 映射(与 huaanwork-host/routes.ts 的 ROUTE_TABLE 互为唯一事实源)——
// Task 4 的 GET route 均不取 query 参数,故 path 为常量;写类 route body 透传 params。
// Task 10 起 GET 类 route 定义 query contract:params 对象的键值编码为 query string
// (undefined 值跳过;空对象 → 无 query,path 不变)。服务端 routes.ts 同名参数直读。
type RouteHttp = 'GET' | 'POST' | 'PUT'
interface RouteDef {
  http: RouteHttp
  path: string
  body?: (params?: unknown) => unknown
  query?: (params?: unknown) => string
}

const post = (path: string): RouteDef => ({ http: 'POST', path, body: (params) => params })
const get = (path: string, query?: (params?: unknown) => string): RouteDef => ({
  http: 'GET',
  path,
  ...(query ? { query } : {}),
})

/** params 对象 → query string;非对象/空对象返回 ''。 */
function objectQuery(params?: unknown): string {
  if (!params || typeof params !== 'object' || Array.isArray(params)) return ''
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params as Record<string, unknown>)) {
    if (value === undefined || value === null) continue
    search.set(key, String(value))
  }
  const encoded = search.toString()
  return encoded ? `?${encoded}` : ''
}

export const ROUTES: Record<string, RouteDef> = {
  // workspace
  'workspace.open': post('/huaanwork/workspace/open'),
  'workspace.close': post('/huaanwork/workspace/close'),

  // session
  'session.send': post('/huaanwork/session/send'),
  'session.cancel': post('/huaanwork/session/cancel'),
  'session.approve': post('/huaanwork/session/approve'),
  'session.reject': post('/huaanwork/session/reject'),
  'session.exitPlanMode': post('/huaanwork/session/exitPlanMode'),
  'session.answerInput': post('/huaanwork/session/answerInput'),
  'session.list': get('/huaanwork/session/list', objectQuery),
  'session.open': post('/huaanwork/session/open'),
  'session.remove': post('/huaanwork/session/remove'),
  'session.new': post('/huaanwork/session/new'),
  'session.resume': post('/huaanwork/session/resume'),

  // subagent
  'subagent.list': get('/huaanwork/subagent/list', objectQuery),
  'subagent.cancel': post('/huaanwork/subagent/cancel'),

  // 专家团:定义 CRUD/可用性与按父会话运行投影;GET 走 query,写路径透传 body。
  'expertTeam.list': get('/huaanwork/expert-team/list'),
  'expertTeam.get': get('/huaanwork/expert-team/get', objectQuery),
  'expertTeam.create': post('/huaanwork/expert-team/create'),
  'expertTeam.update': post('/huaanwork/expert-team/update'),
  'expertTeam.setEnabled': post('/huaanwork/expert-team/setEnabled'),
  'expertTeam.remove': post('/huaanwork/expert-team/remove'),
  'expertTeam.invocableList': get('/huaanwork/expert-team/invocable'),
  'expertTeam.runList': get('/huaanwork/expert-team/run/list', objectQuery),
  'expertTeam.cancel': post('/huaanwork/expert-team/cancel'),

  // 知识库(规格 §9.3):GET 标识走 query,POST 标识/参数走 body。
  // M2-3 Task 4 第 110 条:testEmbedding 只读当前设置做端点连通性测试，不写设置。
  'knowledge.list': get('/huaanwork/knowledge/list'),
  'knowledge.create': post('/huaanwork/knowledge/create'),
  'knowledge.update': post('/huaanwork/knowledge/update'),
  'knowledge.remove': post('/huaanwork/knowledge/remove'),
  'knowledge.sync': post('/huaanwork/knowledge/sync'),
  'knowledge.rebuild': post('/huaanwork/knowledge/rebuild'),
  'knowledge.retrySkipped': post('/huaanwork/knowledge/retrySkipped'),
  'knowledge.testEmbedding': post('/huaanwork/knowledge/testEmbedding'),
  'knowledge.organize': post('/huaanwork/knowledge/organize'),
  'knowledge.organizeCancel': post('/huaanwork/knowledge/organizeCancel'),
  'knowledge.docs': get('/huaanwork/knowledge/docs', objectQuery),
  'knowledge.wikiTree': get('/huaanwork/knowledge/wikiTree', objectQuery),
  'knowledge.wikiFile': get('/huaanwork/knowledge/wikiFile', objectQuery),
  'knowledge.events': get('/huaanwork/knowledge/events', objectQuery),
  'knowledge.chunk': get('/huaanwork/knowledge/chunk', objectQuery),
  'knowledge.reveal': post('/huaanwork/knowledge/reveal'),
  'session.knowledge.get': get('/huaanwork/session/knowledge/get', objectQuery),
  'session.knowledge.set': post('/huaanwork/session/knowledge/set'),

  // settings
  'settings.get': get('/huaanwork/settings'),
  'settings.set': { http: 'PUT', path: '/huaanwork/settings', body: (params) => params },

  // auth
  'auth.status': post('/huaanwork/auth/status'),
  'auth.register': post('/huaanwork/auth/register'),
  'auth.login': post('/huaanwork/auth/login'),
  'auth.logout': post('/huaanwork/auth/logout'),
  'auth.changePassword': post('/huaanwork/auth/changePassword'),

  // plugin
  'plugin.add': post('/huaanwork/plugin/add'),
  'plugin.remove': post('/huaanwork/plugin/remove'),
  'plugin.list': get('/huaanwork/plugin/list'),

  // skill
  'skill.centerList': get('/huaanwork/skill/center/list'),
  'skill.mineList': get('/huaanwork/skill/mine/list'),
  'skill.invocableList': get('/huaanwork/skill/invocable/list'),
  'skill.download': post('/huaanwork/skill/download'),
  'skill.upload': post('/huaanwork/skill/upload'),
  'skill.duplicate': post('/huaanwork/skill/duplicate'),
  'skill.get': get('/huaanwork/skill/get', objectQuery),
  'skill.create': post('/huaanwork/skill/create'),
  'skill.update': post('/huaanwork/skill/update'),
  'skill.remove': post('/huaanwork/skill/remove'),
  'skill.importPreview': post('/huaanwork/skill/importPreview'),
  'skill.import': post('/huaanwork/skill/import'),
  'skill.setEnabled': post('/huaanwork/skill/setEnabled'),

  // skillSuggestion（自动技能发现，第 111–118 条）
  'skillSuggestion.list': get('/huaanwork/skill-suggestion/list'),
  'skillSuggestion.accept': post('/huaanwork/skill-suggestion/accept'),
  'skillSuggestion.dismiss': post('/huaanwork/skill-suggestion/dismiss'),
  'skillSuggestion.suppress': post('/huaanwork/skill-suggestion/suppress'),
  'skillSuggestion.clearPending': post('/huaanwork/skill-suggestion/clear-pending'),
  'skillSuggestion.resetFilters': post('/huaanwork/skill-suggestion/reset-filters'),
  'skillSuggestion.openOsPermissions': post('/huaanwork/skill-suggestion/open-os-permissions'),
  'skillSuggestion.ackOsDisclosure': post('/huaanwork/skill-suggestion/ack-os-disclosure'),

  // agent
  'agent.list': get('/huaanwork/agent/list'),
  'agent.get': get('/huaanwork/agent/get', objectQuery),
  'agent.refresh': post('/huaanwork/agent/refresh'),
  'agent.setEnabled': post('/huaanwork/agent/setEnabled'),
  'agent.addEndpoint': post('/huaanwork/agent/addEndpoint'),
  'agent.removeEndpoint': post('/huaanwork/agent/removeEndpoint'),
  'agent.packageList': { http: 'GET', path: '/huaanwork/agent/package/list' },
  'agent.packageDetail': { http: 'GET', path: '/huaanwork/agent/package/detail', query: objectQuery },
  'agent.packageSetEnabled': post('/huaanwork/agent/package/setEnabled'),
  'agent.invocableList': { http: 'GET', path: '/huaanwork/agent/invocable' },
  // M2(Task 11):签名广场生命周期。publishStatus 是 GET(走 query),其余是 POST(body 透传)。
  'agent.packagePublish': post('/huaanwork/agent/package/publish'),
  'agent.packagePublishStatus': { http: 'GET', path: '/huaanwork/agent/package/publish/status', query: objectQuery },
  'agent.packageRequestDelist': post('/huaanwork/agent/package/delist-request'),
  'agent.packageInstall': post('/huaanwork/agent/package/install'),
  'agent.packageUpdate': post('/huaanwork/agent/package/update'),
  'agent.packageRemove': post('/huaanwork/agent/package/remove'),
  'agent.packageRefresh': post('/huaanwork/agent/package/refresh'),

  // status
  'status.get': get('/huaanwork/status'),

  // project
  'project.list': get('/huaanwork/project/list'),
  'project.create': post('/huaanwork/project/create'),
  'project.open': post('/huaanwork/project/open'),
  'project.remove': post('/huaanwork/project/remove'),
  'project.rename': post('/huaanwork/project/rename'),

  // automation
  'automation.list': get('/huaanwork/automation/list', objectQuery),
  'automation.create': post('/huaanwork/automation/create'),
  'automation.update': post('/huaanwork/automation/update'),
  'automation.remove': post('/huaanwork/automation/remove'),
  'automation.stop': post('/huaanwork/automation/stop'),
  'automation.deleteRun': post('/huaanwork/automation/deleteRun'),
  'automation.run': post('/huaanwork/automation/run'),
  'automation.runs': get('/huaanwork/automation/runs', objectQuery),
  'automation.pruneSessions': post('/huaanwork/automation/pruneSessions'),
  'automation.templates': get('/huaanwork/automation/templates'),

  // task
  'task.list': get('/huaanwork/task/list', objectQuery),
  'task.create': post('/huaanwork/task/create'),
  'task.remove': post('/huaanwork/task/remove'),
  'task.bindSession': post('/huaanwork/task/bindSession'),
  'task.rename': post('/huaanwork/task/rename'),
  'task.setModel': post('/huaanwork/task/setModel'),

  // artifact(Task 4):只读查询与按需正文读取;GET 参数全走 query。
  'artifact.get': get('/huaanwork/artifact/get', objectQuery),
  'artifact.content': get('/huaanwork/artifact/content', objectQuery),
  'artifact.list': get('/huaanwork/artifact/list', objectQuery),
  // Task 7:声明式原生能力;body 分别透传 ArtifactRef、ArtifactRef+surface 与
  // ArtifactRef+surface/frameName,不接受任意文件路径。
  'artifact.openFullscreen': post('/huaanwork/artifact/openFullscreen'),
  'artifact.download': post('/huaanwork/artifact/download'),
  'artifact.prepareFrame': post('/huaanwork/artifact/prepareFrame'),
}

interface ErrorEnvelope { error?: { code?: string; message?: string } }

// 工作区 open/close 在宿主进程内热切换,网络错误按普通请求失败抛出。
const READY_POLL_INTERVAL_MS = 500

/** 轮询 GET /huaanwork/status 至 200 或超时;generation 重启后的就绪等待。 */
export async function waitForReady(timeoutMs = 60_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  let lastError: unknown
  while (Date.now() < deadline) {
    try {
      const statusRoute = ROUTES['status.get']
      if (!statusRoute) throw new Error('missing status.get route')
      const response = await fetch(statusRoute.path, { method: 'GET' })
      if (response.ok) return
      lastError = new Error(`HTTP ${response.status}`)
    } catch (err) {
      lastError = err
    }
    await new Promise((done) => setTimeout(done, READY_POLL_INTERVAL_MS))
  }
  throw new Error(
    `等待服务重启超时(${timeoutMs / 1000}s):${lastError instanceof Error ? lastError.message : String(lastError)}`,
  )
}

export async function rpcCall<T>(method: string, params?: unknown): Promise<T> {
  const route = ROUTES[method]
  if (!route) throw new Error(`unknown method: ${method}`)
  const timeoutMs = LONG_RUNNING_METHODS.has(method) ? LONG_REQUEST_TIMEOUT_MS : REQUEST_TIMEOUT_MS
  let response: Response
  try {
    const queryString = route.query ? route.query(params) : ''
    const init: RequestInit = {
      method: route.http,
      ...(INTERACTIVE_METHODS.has(method) ? {} : { signal: AbortSignal.timeout(timeoutMs) }),
    }
    if (route.body) {
      init.headers = { 'content-type': 'application/json' }
      init.body = JSON.stringify(route.body(params) ?? null)
    }
    response = await fetch(route.path + queryString, init)
  } catch (err) {
    const name = (err as { name?: string } | null)?.name
    const message = name === 'AbortError' || name === 'TimeoutError'
      ? `请求超时(${timeoutMs / 1000}s)`
      : err instanceof Error ? err.message : String(err)
    const error = new Error(message) as Error & { code?: string; status?: number; uncertainOutcome?: boolean }
    if (err instanceof Error) {
      const source = err as Error & { code?: unknown; status?: unknown }
      if (typeof source.code === 'string') error.code = source.code
      if (typeof source.status === 'number') error.status = source.status
    }
    // fetch 已发出后无法证明 Host 未执行写操作。通用读取层只附加事实，
    // 档案写是否按 unknown 呈现由 marketApi 的白名单最终裁定。
    error.uncertainOutcome = true
    throw error
  }
  const payload = await response.json().catch(() => undefined) as ErrorEnvelope | undefined
  if (!response.ok) {
    const message = payload?.error?.message ?? `HTTP ${response.status}`
    const error = new Error(message) as Error & { code?: string; status?: number; uncertainOutcome?: boolean }
    if (payload?.error?.code !== undefined) {
      error.code = payload.error.code
    }
    error.status = response.status
    error.uncertainOutcome = payload?.error?.code === 'plugin-error'
    throw error
  }
  return payload as T
}

// —— 事件客户端:模块级共享单 socket,指数退避 1 s → 30 s ——
const eventHandlers = new Set<(event: RpcEvent) => void>()
const exitHandlers = new Set<(state: { ready: boolean }) => void>()
let socket: WebSocket | undefined
let retryMs = 1000

function ensureSocket(): void {
  if (socket && socket.readyState <= WebSocket.OPEN) return
  socket = new WebSocket(`ws://${location.host}/huaanwork/events`)
  socket.onopen = () => {
    retryMs = 1000
    for (const handler of eventHandlers) handler({ event: 'sidecar/status', ready: true })
  }
  socket.onmessage = (message) => {
    const event = JSON.parse(String(message.data)) as RpcEvent
    for (const handler of eventHandlers) handler(event)
  }
  socket.onclose = () => {
    socket = undefined
    for (const handler of exitHandlers) handler({ ready: false })
    if (eventHandlers.size > 0) setTimeout(ensureSocket, retryMs)
    retryMs = Math.min(retryMs * 2, 30_000)
  }
}

export async function onSidecarEvent(handler: (event: RpcEvent) => void): Promise<() => void> {
  eventHandlers.add(handler)
  ensureSocket()
  return () => { eventHandlers.delete(handler) }
}

export async function onSidecarExit(handler: (state: { ready: boolean }) => void): Promise<() => void> {
  exitHandlers.add(handler)
  return () => { exitHandlers.delete(handler) }
}

// —— 原生桥(与 M2 同签名)——
export async function hasGit(root: string): Promise<boolean> {
  const response = await fetch(`/huaanwork/git/has-git?root=${encodeURIComponent(root)}`, { method: 'GET' })
  if (!response.ok) return false
  return Boolean(await response.json().catch(() => false))
}

export async function listTree(root: string, depth = 2): Promise<TreeNode[]> {
  const response = await fetch(`/huaanwork/git/tree?root=${encodeURIComponent(root)}&depth=${depth}`, { method: 'GET' })
  if (!response.ok) return []
  return (await response.json().catch(() => [])) as TreeNode[]
}

export async function setKeepAwake(hold: boolean): Promise<boolean> {
  const response = await fetch('/huaanwork/keep-awake', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ hold }),
  })
  const payload = await response.json().catch(() => undefined) as { error?: { message?: string } } | boolean | undefined
  if (!response.ok) {
    const message = typeof payload === 'object' && payload !== null ? payload.error?.message : undefined
    throw new Error(message ?? `HTTP ${response.status}`)
  }
  if (payload !== true && payload !== false) throw new Error('invalid keep-awake response')
  return payload
}

/** 目录选择器带状态应答：2xx+null = 用户取消；非 2xx = 环境未提供选择器。 */
export interface DirectoryPickerOutcome {
  readonly available: boolean
  readonly path: string | null
}

/**
 * D11：区分「用户取消」与「环境不支持」。picker route 在 win32 与 darwin 注册
 * （src/index.ts）：darwin 经组合的上游 directory-picker native capability 选目录
 * （osascript），非 win32/darwin 或 native capability 缺席的组合返回非 2xx——旧
 * pickDirectory 对两者同语义返回 null，市场本地安装页对不支持的环境只能静默无反馈。
 */
export async function pickDirectoryDetailed(): Promise<DirectoryPickerOutcome> {
  const response = await fetch(DIRECTORY_PICKER_PATH, { method: 'POST' })
  if (!response.ok) return { available: false, path: null }
  const payload = (await response.json().catch(() => undefined)) as { path?: unknown } | undefined
  return { available: true, path: typeof payload?.path === 'string' ? payload.path : null }
}

export async function pickDirectory(): Promise<string | null> {
  const outcome = await pickDirectoryDetailed()
  return outcome.path
}

export function notifyRunFailed(title: string, body: string): void {
  try {
    new Notification(title, { body })
  } catch {
    // 静默降级
  }
}
