import { randomUUID } from 'node:crypto'
import { mkdir, readdir, rmdir } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { join, resolve } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-host-webserver'
import { compareAgentPackageVersions } from '@huaanwork/agent-package-format/manifest'
import type {
  AgentPackageSignatureInfo,
  AgentSource,
  ProjectInfo,
  RpcEvent,
  RunSummary,
} from '../client-huaanwork/rpc-types.ts'
import type { ArtifactNativeCapability, KnowledgeNativeCapability } from '../runtime.ts'
import { isArtifactFrameName } from '../artifact-window.ts'
import { readCachedCatalogPackages, refreshCatalogPackageCache, type AgentPackageSummary } from './agent-package/catalog-client.ts'
import {
  getArtifact,
  incompleteArtifactCleanup,
  listArtifacts,
  readArtifactRecord,
  removeArtifactsOfSession,
  type ArtifactCleanupReport,
} from './artifacts-host.ts'
import {
  AGENT_PACKAGE_VERIFY_FAILURE,
  installCatalogAgentPackage,
  refreshInstalledCatalogPackageStatuses,
  removeCatalogAgentPackage,
  updateCatalogAgentPackage,
} from './agent-package/catalog-install.ts'
import {
  hasPendingAgentPackageSubmission,
  publishLocalAgentPackage,
  refreshLocalAgentPackagePublishStatus,
  requestLocalAgentPackageDelist,
} from './agent-package/catalog-publish.ts'
import type { AgentCatalogSecurity } from './agent-package/catalog-security.ts'
import type { AgentPackageHost, AgentPackageListResult as HostAgentPackageListResult } from './agent-package/host.ts'
import { isSameOriginLoopbackRequest } from './loopback.ts'
import { getKnowledgeHost } from './knowledge/host-ref.ts'
import { hasGit, listTree } from './native.ts'
import { addPlugin, PluginCommandError, readPluginInventory, removePlugin, type PluginPnpmCapability } from './plugins-host.ts'
import { getAgentPackageHost, getAgentsDirectory } from './sessions.ts'
import { removeSessionFilesById } from './session-sweep.ts'
import {
  createSkill,
  getSkill,
  importSkill,
  listUserSkills,
  previewSkillImport,
  removeSkill,
  setSkillEnabled,
  updateSkill,
  type SkillInput,
  type SkillSourceFilter,
  type SkillUpdateInput,
} from './skills-host.ts'
import { inspectSkillArchive } from '@huaanwork/skill-format'
import { parseSkillMarkdown } from '@huaanwork/skill-format/markdown'
import { getSkillDiscoveryHost, requireSkillDiscoveryHost } from './skill-discovery/host.ts'
import { UUID_V4_RE } from './skill-discovery/types.ts'
import { listInvocableSkills, listSkillCenter } from './skill-center.ts'
import { getSkillCatalogClient } from './skill-catalog-client.ts'
import {
  SkillDownloadError,
  downloadSkillToMine,
  type DownloadSkillRequest,
} from './skill-catalog-download.ts'
import { SkillUploadError, uploadLocalSkill } from './skill-catalog-upload.ts'
import { SkillDuplicateError, duplicateLocalSkill } from './skill-duplicate.ts'
import {
  RUNS_LIMIT,
  RUN_STATUSES,
  autoProjectRollbackAction,
  findAutomation,
  listAutomations,
  listProjects,
  listTasks,
  createProject,
  createTask,
  bindTaskSession,
  recentRuns,
  removeProject,
  removeTask,
  removeTasksOfProject,
  renameProject,
  renameTask,
  readAutomationTemplates,
  setTaskModel,
  touchProject,
} from './stores.ts'
import {
  agentsDirectoryErrors,
  mergeSettings,
  readHuaanworkSettings,
  writeHuaanworkSettings,
} from './settings.ts'
import {
  authChangePassword,
  authLogin,
  authLogout,
  authRegister,
  authStatus,
} from './auth.ts'
import {
  awaitSessionDiscoveryCleanups,
  discardSessionCreationDrafts,
  sessionAnswerApproval,
  sessionAnswerInput,
  sessionCancel,
  sessionExitPlanMode,
  sessionList,
  sessionNew,
  sessionOpen,
  releaseSessionRuntime,
  sessionRemove,
  sessionResume,
  sessionSend,
  drainUserQueue,
  type SessionRuntimeContext,
} from './sessions.ts'
import { closeWorkspace, openWorkspace } from './workspace.ts'
import { SubagentRunNotFoundError, type SubagentRunRegistry } from './subagent-runs.ts'
import {
  automationCascadeSessionIds,
  createAutomation,
  deleteAutomationRun,
  MAX_AUTOMATIONS,
  normalizeAutomationInput,
  pruneAutomationSessions,
  removeAutomationsOfProject,
  removeAutomation,
  updateAutomation,
} from './automations-store.ts'
import { automationRunSessionId } from './automation-session-ids.ts'
import { inFlightRuns } from './automation-inflight.ts'
import { expertTeamRoutes } from './expert-team-routes.ts'
import { knowledgeRoutes } from './knowledge-routes.ts'
import { errorRoute, RouteError } from './route-errors.ts'
import {
  assertAutomationNotDeleting,
  automationAdmissionRoot,
  automationCollector,
  beginAutomationDeletion,
  enqueueAutomation,
  hasInFlightAutomationRun,
  stopAutomation,
} from './automations-host.ts'
import type { TurnScheduler } from './turn-scheduler.ts'
import { autoProjectRootPath } from './workspace-state.ts'

export interface RouteRequest {
  params: Record<string, string>
  body: unknown
  query: URLSearchParams
}

export interface RouteContext {
  dshHome: string
  profileDir: string
  /** 本次 Host 装配的不透明清单身份;不落盘,也不包含本机路径。 */
  pluginInventoryScope: string
  workspaceRoot: { current: string }
  emit(event: RpcEvent): void
  logger(message: string): void
  /** cordis 运行时 ctx(agents/subagents/huaanworkApprovals 等 holders);Task 7 session 域消费。 */
  runtimeCtx?: SessionRuntimeContext
  /**
   * 插件安装/卸载的确认重启(index.ts 以 desktopRuntime.requestConfirmedRestart 提供)。
   * 工作区切换不走这里:open/close 在进程内改 holder。
   */
  requestRestart(): Promise<boolean>
  /**
   * 插件安装/卸载的 CLI 执行器(pnpm.ts runPlugin;Task 6.2 起 `run` 也被本地目录源
   * 的 `pnpm pack` 消费)。holders 在 desktopPnpm 已提供时挂上;缺席时写路径再向
   * runtimeCtx 查一次,仍没有则 503。
   */
  desktopPnpm?: PluginPnpmCapability
  /**
   * 原生 Artifact 能力(全屏窗口/另存为/frame 准备)。index.ts 从
   * ctx.desktopRuntime 窄化注入;缺席时相关路由报 artifact-native-unavailable。
   */
  artifactNative?: ArtifactNativeCapability
  /**
   * 知识库「在文件夹中显示」的窄原生能力(index.ts 从 ctx.desktopRuntime 窄化注入);
   * 缺席(无头装配)时 knowledge.reveal 报 knowledge-native-unavailable。
   */
  knowledgeNative?: KnowledgeNativeCapability
}

export type RouteHandler = (req: RouteRequest, ctx: RouteContext) => Promise<unknown>

// 错误面已抽到中立模块 `route-errors.ts`(避免 routes ↔ expert-team-routes 的
// 运行时 import 环);这里 re-export,既有导入方与测试无需改动。
export { RouteError, errorRoute }

export const routeKey = (http: string, path: string): string => `${http} ${path}`

export const sessionRoute = errorRoute('session-error')
const subagentRoute = errorRoute('subagent-error')

const requireRuntime = (ctx: RouteContext): SessionRuntimeContext => {
  if (!ctx.runtimeCtx) {
    throw new RouteError(503, 'runtime-unavailable', 'host runtime context is not available')
  }
  return ctx.runtimeCtx
}

/** 回合调度器由 index.ts 在 holders 安装后注入;缺席是装配错误。 */
const requireTurnScheduler = (ctx: RouteContext): TurnScheduler => {
  const scheduler = ctx.runtimeCtx?.huaanworkTurnScheduler
  if (!scheduler) throw new RouteError(503, 'runtime-unavailable', '回合调度器未初始化')
  return scheduler
}

/**
 * 进程内「项目正在删除」集合(规格 §9.1)。
 *
 * 放在 routes.ts 模块 scope:只有 `project.remove` 一个生产消费者,放进 automations-host
 * 会名不副实。锚点最后删使级联期间项目仍在 projects.json,存在性检查挡不住绑定 ⇒
 * `automation.create` 的显式绑定、`automation.update` 的改绑与 `task.create` 必须在
 * 同步段 assert。导出给路由级测试用(唯一生产消费者仍是本文件)。
 */
const deletingProjectIds = new Set<string>()

export function beginProjectDeletion(id: string): () => void {
  if (deletingProjectIds.has(id)) throw new Error('该项目正在删除')
  deletingProjectIds.add(id)
  return () => deletingProjectIds.delete(id)
}

export function assertProjectNotDeleting(id: string): void {
  if (deletingProjectIds.has(id)) throw new Error('该项目正在删除，暂不能绑定')
}

/** 自动化在途/活跃快照:`automationCollector ∪ TurnScheduler`(只读,用于删除预检)。 */
function activeAutomationSessionIds(scheduler: TurnScheduler | undefined): Set<string> {
  return new Set([...automationCollector.keys(), ...(scheduler?.activeSessionIds() ?? [])])
}

/** 级联删除会话目录前先释放运行态并移除同 sessionId 的两类创建草稿。 */
function releaseAndDiscardSession(ctx: RouteContext, sessionId: string, caller: string): void {
  releaseSessionRuntime(ctx.runtimeCtx, sessionId)
  discardSessionCreationDrafts(ctx.profileDir, sessionId, ctx.logger, caller)
}

/** 删除自动化前的全量预检:在途轮、已准入未入队、目标会话的活跃快照(规格 §9.1)。 */
async function assertAutomationRemovable(
  ctx: RouteContext,
  automationId: string,
  scheduler: TurnScheduler | undefined,
): Promise<void> {
  if (hasInFlightAutomationRun(automationId)) {
    throw new Error('该自动化任务正在运行，请等待运行结束或停止后再删除')
  }
  if (scheduler?.activeAutomationIds().has(automationId)) {
    // admit→enqueue 的窗口:inFlight 表还没有条目,只有 rootWriter 带着 automationId。
    throw new Error('该自动化任务正在运行，请等待运行结束或停止后再删除')
  }
  const activeSessionIds = activeAutomationSessionIds(scheduler)
  for (const sessionId of await automationCascadeSessionIds(
    ctx.profileDir,
    automationId,
    join(ctx.dshHome, 'sessions'),
  )) {
    if (activeSessionIds.has(sessionId)) throw new Error('会话正在使用，暂不能删除')
  }
}

/** 子代理 run registry 由 index.ts 在 holders 安装后注入;缺席是装配错误,按 503 报告。 */
const requireSubagentRuns = (ctx: RouteContext): SubagentRunRegistry => {
  const runs = requireRuntime(ctx).huaanworkSubagentRuns
  if (runs === undefined) {
    throw new RouteError(503, 'runtime-unavailable', 'subagent run registry is not initialized')
  }
  return runs
}

/** 本地智能体包宿主由 `index.ts` 在装配时注入;缺席是装配错误,按 503 报告。 */
const requireAgentPackageHost = (): AgentPackageHost => {
  const host = getAgentPackageHost()
  if (host === undefined) {
    throw new RouteError(503, 'runtime-unavailable', 'agent package host is not initialized')
  }
  return host
}

// POST /accept 的 override 白名单字段(SkillInput):string 字段 + 布尔开关。
// 客户端编辑器(SkillEditorModal)会带 disableModelInvocation,故布尔开关必须放行,否则误拒合法保存。
const SKILL_OVERRIDE_STRING_FIELDS = ['name', 'description', 'whenToUse', 'content'] as const
const SKILL_OVERRIDE_BOOLEAN_FIELDS = ['disableModelInvocation', 'userInvocable'] as const

/**
 * override 运行时白名单 + 类型校验。旧代码 `body.override as SkillInput` 纯断言:
 * 缺 name 时 SKILL_NAME_RE.test(undefined) 强转 "undefined" 通过,随后 .length/path.join 抛 TypeError;
 * 数字 content 让 .trim 抛 TypeError——二者被 store-error 包成 HTTP 500(非 Host 崩溃)。
 * 入口先拒绝非法形状返回结构化 400。name 必填且为 string;其余 string 字段与布尔开关按出现校验类型,
 * 空白/重名等语义仍交由下游 validateSkillFields/validateAcceptSuggestionInput 处理。
 */
export function parseSkillOverride(raw: unknown): SkillInput | undefined {
  if (raw === undefined || raw === null) return undefined
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw new RouteError(400, 'bad-request', 'override must be an object')
  }
  const obj = raw as Record<string, unknown>
  for (const key of Object.keys(obj)) {
    if (
      !(SKILL_OVERRIDE_STRING_FIELDS as readonly string[]).includes(key)
      && !(SKILL_OVERRIDE_BOOLEAN_FIELDS as readonly string[]).includes(key)
    ) {
      throw new RouteError(400, 'bad-request', `override has unknown field: ${key}`)
    }
  }
  if (typeof obj.name !== 'string') {
    throw new RouteError(400, 'bad-request', 'override.name is required and must be a string')
  }
  for (const field of SKILL_OVERRIDE_STRING_FIELDS) {
    if (obj[field] !== undefined && typeof obj[field] !== 'string') {
      throw new RouteError(400, 'bad-request', `override.${field} must be a string`)
    }
  }
  for (const field of SKILL_OVERRIDE_BOOLEAN_FIELDS) {
    if (obj[field] !== undefined && typeof obj[field] !== 'boolean') {
      throw new RouteError(400, 'bad-request', `override.${field} must be a boolean`)
    }
  }
  return obj as SkillInput
}

export const workspaceRoute = errorRoute('workspace-error')
export const storeRoute = errorRoute('store-error')
const pluginRoute = errorRoute('plugin-error')

function rethrowPluginCommand(error: unknown): never {
  if (error instanceof PluginCommandError) {
    throw new RouteError(error.status, error.code, error.message)
  }
  throw error
}

/** GET query 参数直读(旧 host.ts case 语义的 params 直读平移;query contract 见 api.ts)。 */
function queryParam(req: RouteRequest, key: string): string | undefined {
  const value = req.query.get(key)
  return value === null ? undefined : value
}

/** POST body 字符串参数直读(旧 host.ts objectString 逐字:不 trim,空串由调用方判)。 */
function bodyParam(body: unknown, key: string): string | undefined {
  return body && typeof body === 'object' && typeof (body as Record<string, unknown>)[key] === 'string'
    ? (body as Record<string, string>)[key]
    : undefined
}

/** artifact 读路径的 query 契约:sessionId 恒必填,artifactId 仅单条读取必填。 */
function artifactSessionId(req: RouteRequest, method: string): string {
  const sessionId = queryParam(req, 'sessionId')
  if (!sessionId) throw new RouteError(400, 'bad-request', `${method} requires params.sessionId`)
  return sessionId
}

function artifactRef(req: RouteRequest, method: string): { sessionId: string; artifactId: string } {
  const sessionId = artifactSessionId(req, method)
  const artifactId = queryParam(req, 'artifactId')
  if (!artifactId) throw new RouteError(400, 'bad-request', `${method} requires params.artifactId`)
  return { sessionId, artifactId }
}

/** POST body 版 ArtifactRef:路径与任意文件路径都不接受,只认双 ID。 */
function artifactRefBody(req: RouteRequest, method: string): { sessionId: string; artifactId: string } {
  const sessionId = bodyParam(req.body, 'sessionId')
  if (!sessionId) throw new RouteError(400, 'bad-request', `${method} requires body.sessionId`)
  const artifactId = bodyParam(req.body, 'artifactId')
  if (!artifactId) throw new RouteError(400, 'bad-request', `${method} requires body.artifactId`)
  return { sessionId, artifactId }
}

/** 原生 surface 只能由声明式调用方显式选择;不做回落猜测。 */
function artifactSurfaceBody(req: RouteRequest, method: string): 'main' | 'artifact' {
  const surface = bodyParam(req.body, 'surface')
  if (surface !== 'main' && surface !== 'artifact') {
    throw new RouteError(400, 'bad-request', `${method} requires body.surface 'main' or 'artifact'`)
  }
  return surface
}

/** 能力缺失是装配问题(非 Electron 装配):503,且不回落主窗口或 Blob 下载。 */
function requireArtifactNative(ctx: RouteContext, method: string): ArtifactNativeCapability {
  const capability = ctx.artifactNative
  if (capability === undefined) {
    throw new RouteError(503, 'artifact-native-unavailable', `${method} requires the native artifact capability`)
  }
  return capability
}

// ---------------------------------------------------------------------------
// M2 智能体包生命周期路由共用面(Task 11)
// ---------------------------------------------------------------------------

/** Task 10 的安全面挂在 cordis holder 上;`runtimeCtx` 是同一 Context 的窄化视图。 */
type AgentCatalogSecurityContext = SessionRuntimeContext & {
  huaanworkAgentCatalogSecurity?: AgentCatalogSecurity
}

function optionalCatalogSecurity(ctx: RouteContext): AgentCatalogSecurity | undefined {
  return (ctx.runtimeCtx as AgentCatalogSecurityContext | undefined)?.huaanworkAgentCatalogSecurity
}

/** 安装/更新/移除/刷新缺少安全面是装配错误:不能在没有撤销与回合停止能力时改包。 */
function requireCatalogSecurity(ctx: RouteContext): AgentCatalogSecurity {
  const security = optionalCatalogSecurity(ctx)
  if (security === undefined) {
    throw new RouteError(503, 'runtime-unavailable', 'agent catalog security is not initialized')
  }
  return security
}

/** 桌面端不接收 admin token 与签名私钥;请求体/query 出现即拒绝,不进日志。 */
const AGENT_PACKAGE_SECRET_FIELD = /^(?:admin[_-]?token|private[_-]?key)$/iu

function assertNoAgentPackageSecrets(req: RouteRequest, method: string): void {
  if (req.body && typeof req.body === 'object' && !Array.isArray(req.body)) {
    for (const key of Object.keys(req.body)) {
      if (AGENT_PACKAGE_SECRET_FIELD.test(key)) {
        throw new RouteError(400, 'bad-request', `${method} does not accept ${key}`)
      }
    }
  }
  for (const key of req.query.keys()) {
    if (AGENT_PACKAGE_SECRET_FIELD.test(key)) {
      throw new RouteError(400, 'bad-request', `${method} does not accept ${key}`)
    }
  }
}

function requireAgentPackageBody(req: RouteRequest, method: string): Record<string, unknown> {
  assertNoAgentPackageSecrets(req, method)
  if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
    throw new RouteError(400, 'bad-request', `${method} requires object body`)
  }
  return req.body as Record<string, unknown>
}

function requireAgentPackageString(body: Record<string, unknown>, key: string, method: string): string {
  const value = body[key]
  if (typeof value !== 'string' || value.length === 0) {
    throw new RouteError(400, 'bad-request', `${method} requires params.${key}`)
  }
  return value
}

/**
 * 详情页签名信息(C19):catalog 包每次经 Task 10 的运行前复验计算,local 包
 * 一律 `not-applicable`。`detail()` 保持同步契约,异步复验只在这一层组合。
 */
async function agentPackageSignatureInfo(
  ctx: RouteContext,
  slug: string,
  source: string,
): Promise<AgentPackageSignatureInfo> {
  const unsigned: AgentPackageSignatureInfo = {
    keyId: '',
    signedAt: '',
    slot: 1,
    verification: 'not-applicable',
  }
  if (source !== 'catalog') return unsigned
  const security = optionalCatalogSecurity(ctx)
  if (security === undefined) {
    // 没有复验面就不能声称签名有效;UI 按 invalid + 统一文案展示。
    return { ...unsigned, verification: 'invalid', reason: AGENT_PACKAGE_VERIFY_FAILURE }
  }
  try {
    const verification = await security.verifyInstalled(slug)
    if (!verification.ok) {
      return { ...unsigned, verification: 'invalid', reason: verification.reason }
    }
    return {
      keyId: verification.signature.keyId,
      signedAt: verification.signature.signedAt,
      slot: verification.signature.slot,
      verification: 'valid',
    }
  } catch (error) {
    return { ...unsigned, verification: 'invalid', reason: errorText(error) }
  }
}

type PublicationFields = {
  publishStatus?: string
  publishedVersion?: string
  submissionId?: string
  reviewReason?: string
  delistRequestId?: string
}

/** 本地发布字段的比较指纹;只关心对外可见字段,不比较时间戳。 */
function publicationSignature(value: PublicationFields): string {
  return JSON.stringify([
    value.publishStatus ?? '',
    value.publishedVersion ?? '',
    value.submissionId ?? '',
    value.reviewReason ?? '',
    value.delistRequestId ?? '',
  ])
}

/**
 * 刷新每个有发布身份的本地包的审查/下架状态。
 *
 * 「有发布身份」既包括 state 里的 submissionId/publishedVersion,也包括只剩
 * sidecar 条目的包(Task 10 终审 Important 1):否则一次失败发布留下的旧提交
 * 永远不会进入刷新,告警也就没有出口。
 *
 * 单项失败保留已有卡片并把原因并入 warning;不回退成「未发布」。
 */
async function refreshLocalPublications(
  host: AgentPackageHost,
): Promise<{ changed: boolean; warning?: string }> {
  let changed = false
  const failures: string[] = []
  const warnings: string[] = []
  for (const item of host.listLocal()) {
    if (item.source !== 'local') continue
    try {
      if (
        item.submissionId === undefined
        && item.publishedVersion === undefined
        && !hasPendingAgentPackageSubmission(item.slug)
      ) continue
      const publication = await refreshLocalAgentPackagePublishStatus(item.slug)
      if (publication.warning !== undefined) warnings.push(`${item.slug}: ${publication.warning}`)
      if (publicationSignature(publication) !== publicationSignature(item)) changed = true
    } catch (error) {
      failures.push(`${item.slug}: ${errorText(error)}`)
    }
  }
  const combined = [
    ...(failures.length === 0 ? [] : [`本地发布状态刷新失败：${failures.join('；')}`]),
    ...(warnings.length === 0 ? [] : [`本地发布状态待对账：${warnings.join('；')}`]),
  ]
  return combined.length === 0
    ? { changed }
    : { changed, warning: combined.join('；') }
}

function mergeCatalogErrors(...values: Array<string | undefined>): string | undefined {
  const unique = [
    ...new Set(values.filter((value): value is string => typeof value === 'string' && value.length > 0)),
  ]
  return unique.length === 0 ? undefined : unique.join('；')
}

/**
 * 列表载荷 + 广场摘要:已安装的 catalog 行补 `latestVersion`/`updateAvailable`。
 *
 * 版本比较只在 host 侧做(renderer 不导入 Node-only 包格式模块);非法版本按
 * 不可比较处理,不把损坏包误标成可更新。
 */
function withCatalogPackages(
  base: HostAgentPackageListResult,
  catalogPackages: AgentPackageSummary[],
): HostAgentPackageListResult & { catalogPackages: AgentPackageSummary[] } {
  const latestBySlug = new Map<string, string>()
  for (const summary of catalogPackages) {
    const current = latestBySlug.get(summary.slug)
    if (current === undefined || compareAgentVersions(summary.version, current) > 0) {
      latestBySlug.set(summary.slug, summary.version)
    }
  }
  return {
    ...base,
    packages: base.packages.map((item) => {
      if (item.source !== 'catalog') return item
      const latestVersion = latestBySlug.get(item.slug)
      if (latestVersion === undefined) return item
      return {
        ...item,
        latestVersion,
        updateAvailable: compareAgentVersions(latestVersion, item.version) > 0,
      }
    }),
    catalogPackages,
  }
}

function compareAgentVersions(left: string, right: string): -1 | 0 | 1 {
  try {
    return compareAgentPackageVersions(left, right)
  } catch {
    return 0
  }
}

function cachedCatalogPackages(): AgentPackageSummary[] {
  try {
    return readCachedCatalogPackages()
  } catch {
    // 目录绑定尚未初始化(早期启动/单元测试):广场摘要按空处理,本地包不受影响。
    return []
  }
}

function installedPackageState(slug: string, version: string): {
  ok: true
  slug: string
  version: string
  enabled: boolean
  publishStatus: string
} {
  const detail = requireAgentPackageHost().detail(slug)
  return {
    ok: true,
    slug,
    version,
    enabled: detail?.enabled ?? false,
    publishStatus: detail?.publishStatus ?? 'installed',
  }
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * 刷新已安装 metadata 与撤销列表,并保证**撤销刷新不被 installed 失败跳过**。
 *
 * `agent.packageRefresh` 的撤销刷新是安全相关的(撤销要尽快禁用/中止在途回合),
 * 而 installed metadata 刷新只是发布状态展示。最终评审 M8:先把 installed 的
 * 异常记下来,照常执行撤销刷新,再把原异常抛回调用方(路由错误文案不变)。
 */
export async function refreshInstalledThenRevocations(
  refreshInstalled: () => Promise<{ warning?: string; changed: boolean }>,
  refreshRevocations: () => Promise<{ warning?: string }>,
): Promise<{
  installed: { warning?: string; changed: boolean }
  revocations: { warning?: string }
}> {
  let installed: { warning?: string; changed: boolean } | undefined
  let installedFailure: unknown
  try {
    installed = await refreshInstalled()
  } catch (cause) {
    installedFailure = cause
  }
  const revocations = await refreshRevocations()
  if (installed === undefined) throw installedFailure
  return { installed, revocations }
}

export interface RouteTableEntry {
  method: string
  http: 'GET' | 'POST' | 'PUT'
  path: string
  handler: RouteHandler
}

export interface NativeRouteEntry {
  http: 'GET' | 'POST' | 'PUT'
  path: string
  handler: RouteHandler
}

/**
 * 自动建项目的尽最大努力回滚(B3)。判定抽成 stores.ts 的纯函数,
 * autoProjectRollbackAction,这里只做副作用。
 *
 * 先非递归 rmdir 空目录再摘登记:迟到文件会让 rmdir(ENOTEMPTY)失败,
 * 登记尚未改变,不会被 recursive rm 抢走。摘登记失败则恢复刚删的空根。
 * 所有保留/补偿失败都写日志;调用方重新抛出原始创建错误。
 *
 * 跨文件不是事务:进程在两步之间退出仍可能留下空项目(设计 §3.3.2 已如实写明,
 * 用户可按常规项目删除或复用)。
 */
async function rollbackAutoProject(
  ctx: { profileDir: string; logger: (message: string) => void },
  projectId: string,
  projectRoot: string,
  registered: ProjectInfo | undefined,
): Promise<void> {
  const dirEntries = await readdir(projectRoot).catch(() => undefined)
  // mkdir 本身就失败了:既没登记也没目录,无现场可留,也不必写误导性日志。
  if (registered === undefined && dirEntries === undefined) return
  const automations = await listAutomations(ctx.profileDir).catch(() => undefined)
  if (dirEntries === undefined || automations === undefined) {
    ctx.logger(`automation.create: 回滚保留现场 ${projectRoot}（目录或自动化引用不可读）`)
    return
  }
  const referencedByAutomations = automations.some((item) => item.projectId === projectId)
  if (autoProjectRollbackAction({ dirEntries, referencedByAutomations }) === 'keep') {
    ctx.logger(`automation.create: 回滚保留现场 ${projectRoot}（目录非空或已被其他自动化引用）`)
    return
  }

  try {
    // 只删空目录;若检查后又有文件到达,ENOTEMPTY 且登记仍保留。
    await rmdir(projectRoot)
  } catch (error) {
    ctx.logger(`automation.create: 回滚保留项目 ${projectId}，空目录删除失败 ${projectRoot}: ${error instanceof Error ? error.message : String(error)}`)
    return
  }
  if (registered === undefined) return
  try {
    await removeProject(ctx.profileDir, registered.id)
  } catch (error) {
    // 并发删除已摘登记:空根也已删除,无需补偿或记录“保留项目”。
    if (error instanceof Error && error.message === `project ${registered.id} was not found`) return
    // 目录已删而登记没删掉:恢复空根,避免侧栏项目指向不存在的目录。
    await mkdir(projectRoot, { recursive: true }).catch((recoveryError: unknown) => {
      ctx.logger(`automation.create: 恢复自动项目空目录失败 ${projectRoot}: ${recoveryError instanceof Error ? recoveryError.message : String(recoveryError)}`)
    })
    ctx.logger(`automation.create: 项目登记删除失败，保留项目 ${registered.id}: ${error instanceof Error ? error.message : String(error)}`)
  }
}

export const ROUTE_TABLE: readonly RouteTableEntry[] = [
  // workspace:进程内热切换 holder,应答 { workspaceRoot },不重启。
  // 已在目标根短路返回当前根。
  {
    method: 'workspace.open',
    http: 'POST',
    path: '/huaanwork/workspace/open',
    handler: workspaceRoute(async (req, ctx) => {
      const body = (typeof req.body === 'object' && req.body !== null ? req.body : {}) as Record<string, unknown>
      return openWorkspace(ctx, typeof body.root === 'string' ? body.root : '')
    }),
  },
  { method: 'workspace.close', http: 'POST', path: '/huaanwork/workspace/close', handler: workspaceRoute(async (_req, ctx) => closeWorkspace(ctx)) },

  // session
  { method: 'session.send', http: 'POST', path: '/huaanwork/session/send', handler: sessionRoute(async (req, ctx) => sessionSend(requireRuntime(ctx), ctx, req.body)) }, // Task 7
  { method: 'session.cancel', http: 'POST', path: '/huaanwork/session/cancel', handler: sessionRoute(async (req, ctx) => sessionCancel(requireRuntime(ctx), ctx, req.body)) }, // Task 7
  { method: 'session.approve', http: 'POST', path: '/huaanwork/session/approve', handler: sessionRoute(async (req, ctx) => sessionAnswerApproval(requireRuntime(ctx), ctx, req.body, 'allowed-once')) }, // Task 7
  { method: 'session.reject', http: 'POST', path: '/huaanwork/session/reject', handler: sessionRoute(async (req, ctx) => sessionAnswerApproval(requireRuntime(ctx), ctx, req.body, 'rejected')) }, // Task 7
  { method: 'session.exitPlanMode', http: 'POST', path: '/huaanwork/session/exitPlanMode', handler: sessionRoute(async (req, ctx) => sessionExitPlanMode(requireRuntime(ctx), ctx, req.body)) },
  { method: 'session.answerInput', http: 'POST', path: '/huaanwork/session/answerInput', handler: sessionRoute(async (req) => sessionAnswerInput(req.body)) },
  { method: 'session.list', http: 'GET', path: '/huaanwork/session/list', handler: sessionRoute(async (req, ctx) => sessionList(ctx, req.query.get('root') ?? undefined)) }, // Task 7 (文件 I/O 读会话列表)
  { method: 'session.open', http: 'POST', path: '/huaanwork/session/open', handler: sessionRoute(async (req, ctx) => sessionOpen(ctx, req.body)) }, // Task 7
  { method: 'session.remove', http: 'POST', path: '/huaanwork/session/remove', handler: sessionRoute(async (req, ctx) => sessionRemove(ctx.runtimeCtx, ctx, req.body)) }, // Task 7
  // fresh 会话会为本次分配铸造 <profileDir>/workspace-sessions/<sessionId>(sessionNew 内 mkdir),
  // 目录创建失败必须原样到达客户端:sessionRoute 把非 RouteError 映射为 400 `session-error` + 原文。
  { method: 'session.new', http: 'POST', path: '/huaanwork/session/new', handler: sessionRoute(async (req, ctx) => sessionNew(ctx, req.body)) }, // Task 7
  { method: 'session.resume', http: 'POST', path: '/huaanwork/session/resume', handler: sessionRoute(async (req, ctx) => sessionResume(requireRuntime(ctx), ctx, req.body)) }, // Task 7

  // subagent:只读对账快照与定向取消。cancel 只认 parentSessionId + runId 精确匹配,
  // 未知/跨父会话与不存在同形(404,零副作用);handler 不 await 清理闭包。
  {
    method: 'subagent.list',
    http: 'GET',
    path: '/huaanwork/subagent/list',
    handler: subagentRoute(async (req, ctx) => {
      const parentSessionId = queryParam(req, 'parentSessionId')
      if (!parentSessionId) throw new RouteError(400, 'bad-request', 'subagent.list requires params.parentSessionId')
      return requireSubagentRuns(ctx).snapshot(parentSessionId)
    }),
  },
  {
    method: 'subagent.cancel',
    http: 'POST',
    path: '/huaanwork/subagent/cancel',
    handler: subagentRoute(async (req, ctx) => {
      const parentSessionId = bodyParam(req.body, 'parentSessionId')
      if (!parentSessionId) throw new RouteError(400, 'bad-request', 'subagent.cancel requires params.parentSessionId')
      const runId = bodyParam(req.body, 'runId')
      if (!runId) throw new RouteError(400, 'bad-request', 'subagent.cancel requires params.runId')
      try {
        return await requireSubagentRuns(ctx).requestCancel(parentSessionId, runId)
      } catch (error) {
        if (error instanceof SubagentRunNotFoundError) {
          throw new RouteError(404, 'subagent-run-not-found', error.message)
        }
        throw error
      }
    }),
  },

  // settings (纯配置读/写: 读路径内部已容错 ENOENT/SyntaxError 回退 emptySettings; 写路径先手抛校验后持久化)
  { method: 'settings.get', http: 'GET', path: '/huaanwork/settings', handler: async (_req, ctx) => readHuaanworkSettings(ctx.profileDir) },
  {
    method: 'settings.set',
    http: 'PUT',
    path: '/huaanwork/settings',
    handler: async (req, ctx) => {
      const paramObj = typeof req.body === 'object' && req.body !== null ? (req.body as Record<string, unknown>) : {}
      // 写前统一读取 prev：既供 agents_host/agents_port 校验复用，也供自动技能发现判定 true→false 热取消；
      // 若写后才读 prev，prev 与 written 相同将漏掉关闭沿。
      const prev = await readHuaanworkSettings(ctx.profileDir)
      if ('agents_host' in paramObj || 'agents_port' in paramObj) {
        const next = mergeSettings(prev, req.body)
        const fieldErrors = agentsDirectoryErrors(next)
        if (fieldErrors.length > 0) {
          throw new RouteError(400, 'validation', fieldErrors.map((e) => e.message).join('; '))
        }
      }
      const written = await writeHuaanworkSettings(ctx.profileDir, req.body)
      // 自动技能发现热联动：开关/披露/模型/公网任一键变化时同步 OS 观察器，关闭沿立即取消在途槽，
      // 开启/模型/公网变化触发达标簇重评。兼容平铺写 base_url/model 会改激活条目端点（settings.ts 扁平写），
      // 同样须触发重评/取消，否则 local-lan 轨迹可能按旧端点信任域外发。Host 缺席（测试桩/装配早期）时静默跳过。
      if (
        Object.prototype.hasOwnProperty.call(paramObj, 'skill_discovery_enabled')
        || Object.prototype.hasOwnProperty.call(paramObj, 'os_observer_disclosure_acked')
        || Object.prototype.hasOwnProperty.call(paramObj, 'models')
        || Object.prototype.hasOwnProperty.call(paramObj, 'active_model_id')
        || Object.prototype.hasOwnProperty.call(paramObj, 'allow_network')
        || Object.prototype.hasOwnProperty.call(paramObj, 'base_url')
        || Object.prototype.hasOwnProperty.call(paramObj, 'model')
      ) {
        await getSkillDiscoveryHost()?.onSettingsChanged(prev, written)
      }
      // M2-2 Task 6：视觉模型 / 激活模型 / 公网开关变化会改变提取指纹或转写可用性，
      // 由 Host 统一重算统计（含 retryableSkippedDocs）并推 knowledge/changed；
      // M2-3 Task 4：`knowledge_embedding` 变化由同一入口换代补跑配置并重排补跑。
      // 路由不在这里重算 hash，Host 缺席（测试桩/装配早期）时静默跳过。
      if (
        Object.prototype.hasOwnProperty.call(paramObj, 'models')
        || Object.prototype.hasOwnProperty.call(paramObj, 'active_model_id')
        || Object.prototype.hasOwnProperty.call(paramObj, 'knowledge_vision_model_id')
        || Object.prototype.hasOwnProperty.call(paramObj, 'knowledge_embedding')
        || Object.prototype.hasOwnProperty.call(paramObj, 'allow_network')
      ) {
        getKnowledgeHost()?.notifySettingsChanged()
      }
      // F1(GUI 3.4):保存含 max_concurrent_turns 的写入后主动排空一次用户队列——
      // 上限恢复时等待项无需等活动回合释放;调度器按当前上限/根写者自检,
      // 名额已满或上限调低时是 no-op。运行时上下文缺席(装配早期)时静默跳过,
      // 设置写入本身不受影响。
      if (
        Object.prototype.hasOwnProperty.call(paramObj, 'max_concurrent_turns') &&
        ctx.runtimeCtx !== undefined
      ) {
        drainUserQueue(ctx.runtimeCtx, ctx)
      }
      return written
    },
  },

  // auth (认证探测与清除内部已捕获 ENOENT; 注册/登录/改密显式 try-catch 映射 auth-failed)
  { method: 'auth.status', http: 'POST', path: '/huaanwork/auth/status', handler: async (_req, ctx) => authStatus(ctx.profileDir) },
  {
    method: 'auth.register',
    http: 'POST',
    path: '/huaanwork/auth/register',
    handler: async (req, ctx) => {
      const body = (typeof req.body === 'object' && req.body !== null ? req.body : {}) as Record<string, unknown>
      const username = typeof body.username === 'string' ? body.username : ''
      const password = typeof body.password === 'string' ? body.password : ''
      try {
        return await authRegister(ctx.profileDir, username, password)
      } catch (err) {
        if (err instanceof RouteError) throw err
        throw new RouteError(400, 'auth-failed', err instanceof Error ? err.message : String(err))
      }
    },
  },
  {
    method: 'auth.login',
    http: 'POST',
    path: '/huaanwork/auth/login',
    handler: async (req, ctx) => {
      const body = (typeof req.body === 'object' && req.body !== null ? req.body : {}) as Record<string, unknown>
      const username = typeof body.username === 'string' ? body.username : ''
      const password = typeof body.password === 'string' ? body.password : ''
      try {
        return await authLogin(ctx.profileDir, username, password)
      } catch (err) {
        if (err instanceof RouteError) throw err
        throw new RouteError(400, 'auth-failed', err instanceof Error ? err.message : String(err))
      }
    },
  },
  // 纯状态清除: 仅 unlink 会话文件并读取状态, 内部已捕获 ENOENT
  { method: 'auth.logout', http: 'POST', path: '/huaanwork/auth/logout', handler: async (_req, ctx) => authLogout(ctx.profileDir) },
  {
    method: 'auth.changePassword',
    http: 'POST',
    path: '/huaanwork/auth/changePassword',
    handler: async (req, ctx) => {
      const body = (typeof req.body === 'object' && req.body !== null ? req.body : {}) as Record<string, unknown>
      const current = typeof body.current === 'string' ? body.current : ''
      const next = typeof body.next === 'string' ? body.next : ''
      try {
        return await authChangePassword(ctx.profileDir, current, next)
      } catch (err) {
        if (err instanceof RouteError) throw err
        throw new RouteError(400, 'auth-failed', err instanceof Error ? err.message : String(err))
      }
    },
  },

  // plugin
  // 安装/卸载走 desktopPnpm.runPlugin,确认后 generation 重启。boot 失败不是自动回滚:
  // routeDesktopStartupFailure(main.ts:1776-1812)转入启动恢复窗口,用户选 slot 还原
  // (profile-checkpoint.ts:642 restoreSlot;健康快照 captureHealthy 在 profile-checkpoint.ts:564)。
  {
    method: 'plugin.add',
    http: 'POST',
    path: '/huaanwork/plugin/add',
    handler: pluginRoute(async (req, ctx) => {
      const source = bodyParam(req.body, 'source')
      if (!source) throw new RouteError(400, 'bad-request', 'plugin.add requires params.source')
      try {
        return await addPlugin(ctx, source)
      } catch (error) {
        rethrowPluginCommand(error)
      }
    }),
  },
  {
    method: 'plugin.remove',
    http: 'POST',
    path: '/huaanwork/plugin/remove',
    handler: pluginRoute(async (req, ctx) => {
      const name = bodyParam(req.body, 'name')
      if (!name) throw new RouteError(400, 'bad-request', 'plugin.remove requires params.name')
      try {
        return await removePlugin(ctx, name)
      } catch (error) {
        rethrowPluginCommand(error)
      }
    }),
  },
  {
    method: 'plugin.list',
    http: 'GET',
    path: '/huaanwork/plugin/list',
    handler: storeRoute(async (_req, ctx) => readPluginInventory(ctx.profileDir, ctx.pluginInventoryScope)),
  }, // Task 10 (文件 I/O 读 package.json bundles)

  // skill
  {
    method: 'skill.get',
    http: 'GET',
    path: '/huaanwork/skill/get',
    handler: storeRoute(async (req, ctx) => {
      const name = queryParam(req, 'name')
      if (!name) throw new Error('skill.get requires params.name')
      const sourceParam = queryParam(req, 'source')
      // 中心共享条目的只读预览:按精确 revision 下载归档并校验,不写本地目录。
      if (sourceParam === 'catalog') {
        const revisionRaw = queryParam(req, 'revision')
        const revision = revisionRaw !== undefined && /^[1-9]\d*$/u.test(revisionRaw) ? Number(revisionRaw) : undefined
        if (revision === undefined) {
          throw new RouteError(400, 'bad-request', 'skill.get source=catalog requires a positive integer revision')
        }
        const client = getSkillCatalogClient()
        const summary = await client.getSkillRevision(name, revision)
        const archive = await client.downloadSkillArchive(name, revision)
        const inspected = await inspectSkillArchive(archive)
        if (inspected.name !== name) throw new Error(`skill ${name} archive does not match its name`)
        if (inspected.digest !== summary.digest) throw new Error(`skill ${name} archive digest does not match the catalog`)
        const parsed = parseSkillMarkdown(inspected.skillMarkdown)
        return {
          skill: {
            name: parsed.name,
            description: parsed.description,
            source: 'catalog' as const,
            ...(parsed.whenToUse ? { whenToUse: parsed.whenToUse } : {}),
            ...(parsed.disableModelInvocation !== undefined ? { disableModelInvocation: parsed.disableModelInvocation } : {}),
            ...(parsed.userInvocable !== undefined ? { userInvocable: parsed.userInvocable } : {}),
            content: parsed.content,
          },
        }
      }
      let source: SkillSourceFilter | undefined
      if (sourceParam !== undefined) {
        if (sourceParam !== 'bundled' && sourceParam !== 'user') {
          throw new Error(`skill.get source must be one of bundled | user | catalog, got ${sourceParam}`)
        }
        source = sourceParam
      }
      const skill = await getSkill(ctx.profileDir, name, source)
      if (!skill) throw new Error(`skill ${name} was not found`)
      return { skill }
    }),
  }, // Task 10
  {
    method: 'skill.centerList',
    http: 'GET',
    path: '/huaanwork/skill/center/list',
    handler: storeRoute(async (_req, ctx) => listSkillCenter(ctx.profileDir)),
  },
  {
    method: 'skill.mineList',
    http: 'GET',
    path: '/huaanwork/skill/mine/list',
    handler: storeRoute(async (_req, ctx) => ({ skills: await listUserSkills(ctx.profileDir) })),
  },
  {
    method: 'skill.invocableList',
    http: 'GET',
    path: '/huaanwork/skill/invocable/list',
    handler: storeRoute(async (_req, ctx) => ({ skills: await listInvocableSkills(ctx.profileDir) })),
  },
  {
    method: 'skill.download',
    http: 'POST',
    path: '/huaanwork/skill/download',
    handler: storeRoute(async (req, ctx) => {
      const body = (typeof req.body === 'object' && req.body !== null ? req.body : {}) as Record<string, unknown>
      for (const forbidden of ['path', 'url']) {
        if (forbidden in body) {
          throw new RouteError(400, 'bad-request', `skill.download does not accept ${forbidden}`)
        }
      }
      const source = body.source
      if (source !== 'bundled' && source !== 'catalog') {
        throw new RouteError(400, 'bad-request', 'skill.download source must be bundled | catalog')
      }
      const name = typeof body.name === 'string' ? body.name : ''
      if (!name) throw new RouteError(400, 'bad-request', 'skill.download requires params.name')
      let request: DownloadSkillRequest
      if (source === 'bundled') {
        request = { source: 'bundled', name }
      } else {
        const revision = typeof body.revision === 'number' && Number.isInteger(body.revision) && body.revision > 0
          ? body.revision
          : undefined
        if (revision === undefined) {
          throw new RouteError(400, 'bad-request', 'skill.download source=catalog requires a positive integer revision')
        }
        request = { source: 'catalog', name, revision }
      }
      try {
        return await downloadSkillToMine(ctx.profileDir, request)
      } catch (error) {
        if (error instanceof SkillDownloadError) {
          const status = error.code === 'local-skill-conflict' ? 409 : 400
          throw new RouteError(status, error.code, error.message)
        }
        throw error
      }
    }),
  },
  {
    method: 'skill.upload',
    http: 'POST',
    path: '/huaanwork/skill/upload',
    handler: storeRoute(async (req, ctx) => {
      const body = (typeof req.body === 'object' && req.body !== null ? req.body : {}) as Record<string, unknown>
      for (const forbidden of ['path', 'url']) {
        if (forbidden in body) {
          throw new RouteError(400, 'bad-request', `skill.upload does not accept ${forbidden}`)
        }
      }
      const name = typeof body.name === 'string' ? body.name : ''
      if (!name) throw new RouteError(400, 'bad-request', 'skill.upload requires params.name')
      try {
        return await uploadLocalSkill(ctx.profileDir, name)
      } catch (error) {
        if (error instanceof SkillUploadError) {
          const conflict = error.code === 'skill-already-exists'
            || error.code === 'skill-name-conflict'
            || error.code === 'skill-revision-conflict'
          throw new RouteError(conflict ? 409 : 400, error.code, error.message)
        }
        throw error
      }
    }),
  },
  {
    method: 'skill.duplicate',
    http: 'POST',
    path: '/huaanwork/skill/duplicate',
    handler: storeRoute(async (req, ctx) => {
      const body = (typeof req.body === 'object' && req.body !== null ? req.body : {}) as Record<string, unknown>
      const source = typeof body.source === 'string' ? body.source : ''
      const name = typeof body.name === 'string' ? body.name : ''
      if (!source || !name) throw new RouteError(400, 'bad-request', 'skill.duplicate requires params.source and params.name')
      try {
        return { skill: await duplicateLocalSkill(ctx.profileDir, source, name) }
      } catch (error) {
        if (error instanceof SkillDuplicateError) {
          const status = error.code === 'skill-name-taken' ? 409 : 400
          throw new RouteError(status, error.code, error.message)
        }
        throw error
      }
    }),
  },
  {
    method: 'skill.create',
    http: 'POST',
    path: '/huaanwork/skill/create',
    handler: storeRoute(async (req, ctx) => {
      const body = (typeof req.body === 'object' && req.body !== null ? req.body : {}) as Record<string, unknown>
      const name = typeof body.name === 'string' ? body.name : undefined
      if (!name) throw new RouteError(400, 'bad-request', 'skill.create requires params.name')
      return await createSkill(ctx.profileDir, body as unknown as SkillInput)
    }),
  },
  {
    method: 'skill.update',
    http: 'POST',
    path: '/huaanwork/skill/update',
    handler: storeRoute(async (req, ctx) => {
      const body = (typeof req.body === 'object' && req.body !== null ? req.body : {}) as Record<string, unknown>
      const name = typeof body.name === 'string' ? body.name : undefined
      if (!name) throw new RouteError(400, 'bad-request', 'skill.update requires params.name')
      return await updateSkill(ctx.profileDir, name, body as unknown as SkillUpdateInput)
    }),
  },
  {
    method: 'skill.remove',
    http: 'POST',
    path: '/huaanwork/skill/remove',
    handler: storeRoute(async (req, ctx) => {
      const body = (typeof req.body === 'object' && req.body !== null ? req.body : {}) as Record<string, unknown>
      const name = typeof body.name === 'string' ? body.name : undefined
      if (!name) throw new RouteError(400, 'bad-request', 'skill.remove requires params.name')
      await removeSkill(ctx.profileDir, name)
      return { removed: true }
    }),
  },
  {
    method: 'skill.importPreview',
    http: 'POST',
    path: '/huaanwork/skill/importPreview',
    handler: storeRoute(async (req, ctx) => {
      const body = (typeof req.body === 'object' && req.body !== null ? req.body : {}) as Record<string, unknown>
      const path = typeof body.path === 'string' ? body.path : undefined
      if (!path) throw new RouteError(400, 'bad-request', 'skill.importPreview requires params.path')
      const preview = await previewSkillImport(ctx.profileDir, body as { path: string })
      if (!preview.ok) return preview
      return {
        ...preview,
        ...preview.preview,
      }
    }),
  },
  {
    method: 'skill.import',
    http: 'POST',
    path: '/huaanwork/skill/import',
    handler: storeRoute(async (req, ctx) => {
      const body = (typeof req.body === 'object' && req.body !== null ? req.body : {}) as Record<string, unknown>
      const path = typeof body.path === 'string' ? body.path : undefined
      if (!path) throw new RouteError(400, 'bad-request', 'skill.import requires params.path')
      return await importSkill(ctx.profileDir, body as { path: string })
    }),
  },
  {
    method: 'skill.setEnabled',
    http: 'POST',
    path: '/huaanwork/skill/setEnabled',
    handler: storeRoute(async (req, ctx) => {
      const body = (typeof req.body === 'object' && req.body !== null ? req.body : {}) as Record<string, unknown>
      const name = typeof body.name === 'string' ? body.name : undefined
      if (!name) throw new RouteError(400, 'bad-request', 'skill.setEnabled requires params.name')
      const enabled = body.enabled === true
      return await setSkillEnabled(ctx.profileDir, name, enabled)
    }),
  },

  // 自动技能发现候选暂存与 OS 观察门控（8 条，紧邻 skill.setEnabled 之后插入）：
  { method: 'skillSuggestion.list', http: 'GET', path: '/huaanwork/skill-suggestion/list', handler: storeRoute(async (_req, ctx) => requireSkillDiscoveryHost().list(ctx.profileDir)) },
  {
    method: 'skillSuggestion.accept',
    http: 'POST',
    path: '/huaanwork/skill-suggestion/accept',
    handler: storeRoute(async (req, ctx) => {
      const body = (typeof req.body === 'object' && req.body !== null ? req.body : {}) as Record<string, unknown>
      const suggestionId = typeof body.suggestionId === 'string' ? body.suggestionId : ''
      if (!UUID_V4_RE.test(suggestionId)) throw new RouteError(400, 'bad-request', 'invalid suggestionId')
      // 先校验 override 形状/类型(非法即 400),再取宿主:避免缺 name/数字 content 落到下游抛 TypeError 变 500。
      const override = parseSkillOverride(body.override)
      return await requireSkillDiscoveryHost().accept(ctx.profileDir, suggestionId, override, ctx.emit)
    }),
  },
  {
    method: 'skillSuggestion.dismiss',
    http: 'POST',
    path: '/huaanwork/skill-suggestion/dismiss',
    handler: storeRoute(async (req, ctx) => {
      const body = (typeof req.body === 'object' && req.body !== null ? req.body : {}) as Record<string, unknown>
      const suggestionId = typeof body.suggestionId === 'string' ? body.suggestionId : ''
      if (!UUID_V4_RE.test(suggestionId)) throw new RouteError(400, 'bad-request', 'invalid suggestionId')
      return await requireSkillDiscoveryHost().dismiss(ctx.profileDir, suggestionId, ctx.emit)
    }),
  },
  {
    method: 'skillSuggestion.suppress',
    http: 'POST',
    path: '/huaanwork/skill-suggestion/suppress',
    handler: storeRoute(async (req, ctx) => {
      const body = (typeof req.body === 'object' && req.body !== null ? req.body : {}) as Record<string, unknown>
      const suggestionId = typeof body.suggestionId === 'string' ? body.suggestionId : ''
      if (!UUID_V4_RE.test(suggestionId)) throw new RouteError(400, 'bad-request', 'invalid suggestionId')
      return await requireSkillDiscoveryHost().suppress(ctx.profileDir, suggestionId, ctx.emit)
    }),
  },
  { method: 'skillSuggestion.clearPending', http: 'POST', path: '/huaanwork/skill-suggestion/clear-pending', handler: storeRoute(async (_req, ctx) => requireSkillDiscoveryHost().clearPending(ctx.profileDir, ctx.emit)) },
  { method: 'skillSuggestion.resetFilters', http: 'POST', path: '/huaanwork/skill-suggestion/reset-filters', handler: storeRoute(async (_req, ctx) => requireSkillDiscoveryHost().resetFilters(ctx.profileDir, ctx.emit)) },
  { method: 'skillSuggestion.openOsPermissions', http: 'POST', path: '/huaanwork/skill-suggestion/open-os-permissions', handler: storeRoute(async () => requireSkillDiscoveryHost().openOsPermissions()) },
  { method: 'skillSuggestion.ackOsDisclosure', http: 'POST', path: '/huaanwork/skill-suggestion/ack-os-disclosure', handler: storeRoute(async (_req, ctx) => requireSkillDiscoveryHost().ackOsDisclosure(ctx.profileDir)) },

  // agent
  { method: 'agent.list', http: 'GET', path: '/huaanwork/agent/list', handler: storeRoute(async () => getAgentsDirectory().list()) }, // Task 10 (文件 I/O 读智能体快照)
  { method: 'agent.get', http: 'GET', path: '/huaanwork/agent/get', handler: storeRoute(async (req) => {
    const name = queryParam(req, 'name')
    if (!name) throw new Error('agent.get requires params.name')
    const source = queryParam(req, 'source') as AgentSource | undefined
    // 旧 RPC 面 undefined 序列化为 null;HTTP JSON 面显式落 null(空 body 无法解析)。
    return (await getAgentsDirectory().get(name, source)) ?? null
  }) }, // Task 10
  { method: 'agent.refresh', http: 'POST', path: '/huaanwork/agent/refresh', handler: storeRoute(async () => getAgentsDirectory().refresh()) }, // Task 10 (网络请求拉取目录 + 本地扫描)
  {
    method: 'agent.setEnabled',
    http: 'POST',
    path: '/huaanwork/agent/setEnabled',
    handler: storeRoute(async (req) => {
      if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
        throw new RouteError(400, 'bad-request', 'agent.setEnabled requires object body')
      }
      const body = req.body as Record<string, unknown>
      const name = typeof body.name === 'string' && body.name ? body.name : undefined
      if (!name) throw new RouteError(400, 'bad-request', 'agent.setEnabled requires params.name')
      getAgentsDirectory().setEnabled(name, Boolean(body.enabled), Boolean(body.confirmPermissions))
      return { ok: true }
    }),
  }, // Task 2 (M4)
  {
    method: 'agent.addEndpoint',
    http: 'POST',
    path: '/huaanwork/agent/addEndpoint',
    handler: storeRoute(async (req) => {
      if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
        throw new RouteError(400, 'bad-request', 'agent.addEndpoint requires object body')
      }
      const name = (req.body as Record<string, unknown>).name
      // 包在 `@` 分流里先于本地工具命中:同名工具会永远不可达,写路径直接拒绝。
      if (typeof name === 'string' && name && getAgentPackageHost()?.listLocal().some((pkg) => pkg.slug === name)) {
        throw new RouteError(400, 'bad-request', `智能体 @${name} 与现有智能体包重名，请换一个名称`)
      }
      return getAgentsDirectory().addEndpoint(req.body as Parameters<ReturnType<typeof getAgentsDirectory>['addEndpoint']>[0])
    }),
  }, // Task 2 (M4)
  {
    method: 'agent.removeEndpoint',
    http: 'POST',
    path: '/huaanwork/agent/removeEndpoint',
    handler: storeRoute(async (req) => {
      if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
        throw new RouteError(400, 'bad-request', 'agent.removeEndpoint requires object body')
      }
      const body = req.body as Record<string, unknown>
      const name = typeof body.name === 'string' && body.name ? body.name : undefined
      if (!name) throw new RouteError(400, 'bad-request', 'agent.removeEndpoint requires params.name')
      getAgentsDirectory().removeEndpoint(name)
      return { ok: true }
    }),
  }, // Task 2 (M4)
  // agent package(Task 7):本地包与 legacy 目录两条来源。写路径按 `listLocal()`
  // 判定归属(含损坏包);损坏包只允许关闭,启用仍抛错并由 storeRoute 映射为 400。
  // Task 11:列表并上签名广场缓存摘要,已安装 catalog 行补 latestVersion/updateAvailable。
  { method: 'agent.packageList', http: 'GET', path: '/huaanwork/agent/package/list', handler: storeRoute(async () => withCatalogPackages(await requireAgentPackageHost().listWithLegacy(), cachedCatalogPackages())) },
  {
    method: 'agent.packageDetail',
    http: 'GET',
    path: '/huaanwork/agent/package/detail',
    handler: storeRoute(async (req, ctx) => {
      const slug = queryParam(req, 'slug') ?? ''
      if (!slug) throw new RouteError(400, 'bad-request', 'agent.packageDetail requires params.slug')
      const local = requireAgentPackageHost().detail(slug)
      if (local !== undefined) {
        // C19:签名结果只在这一层组合,host.detail() 保持同步契约。
        return { ...local, signature: await agentPackageSignatureInfo(ctx, slug, local.source) }
      }
      const legacy = await getAgentsDirectory().get(slug)
      if (legacy === undefined) throw new RouteError(400, 'not-found', `智能体「${slug}」不存在`)
      return legacy
    }),
  },
  {
    method: 'agent.packageSetEnabled',
    http: 'POST',
    path: '/huaanwork/agent/package/setEnabled',
    handler: storeRoute(async (req, ctx) => {
      if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
        throw new RouteError(400, 'bad-request', 'agent.packageSetEnabled requires object body')
      }
      const body = req.body as Record<string, unknown>
      const slug = typeof body.slug === 'string' ? body.slug : ''
      if (!slug) throw new RouteError(400, 'bad-request', 'agent.packageSetEnabled requires params.slug')
      const enabled = body.enabled === true
      const host = requireAgentPackageHost()
      if (host.listLocal().some((pkg) => pkg.slug === slug)) {
        host.setEnabled(slug, enabled)
      } else {
        getAgentsDirectory().setEnabled(slug, enabled, body.confirmPermissions === true)
      }
      // 两条分支都只在写入成功后发事件:客户端据此刷新列表。
      ctx.emit({ event: 'agent/changed', slug })
      return { ok: true }
    }),
  },
  { method: 'agent.invocableList', http: 'GET', path: '/huaanwork/agent/invocable', handler: storeRoute(async () => requireAgentPackageHost().invocableWithLegacy()) },

  // agent package M2(Task 11):签名广场生命周期。事件沿用 `agent/changed`:
  // 发布提交由 Task 8 在成功路径发出;其余成功写路径由本层各发一次。
  {
    method: 'agent.packagePublish',
    http: 'POST',
    path: '/huaanwork/agent/package/publish',
    handler: storeRoute(async (req) => {
      const body = requireAgentPackageBody(req, 'agent.packagePublish')
      const slug = requireAgentPackageString(body, 'slug', 'agent.packagePublish')
      // Task 8 已在写盘成功后发 `agent/changed`;这里不重复。
      return publishLocalAgentPackage(slug)
    }),
  },
  {
    method: 'agent.packagePublishStatus',
    http: 'GET',
    path: '/huaanwork/agent/package/publish/status',
    handler: storeRoute(async (req, ctx) => {
      assertNoAgentPackageSecrets(req, 'agent.packagePublishStatus')
      const slug = queryParam(req, 'slug') ?? ''
      if (!slug) throw new RouteError(400, 'bad-request', 'agent.packagePublishStatus requires params.slug')
      // 状态未变化时不发事件:客户端已从应答里拿到最新 publication。
      const before = requireAgentPackageHost().detail(slug)
      const publication = await refreshLocalAgentPackagePublishStatus(slug)
      if (before === undefined || publicationSignature(publication) !== publicationSignature(before)) {
        ctx.emit({ event: 'agent/changed', slug })
      }
      return publication
    }),
  },
  {
    method: 'agent.packageRequestDelist',
    http: 'POST',
    path: '/huaanwork/agent/package/delist-request',
    handler: storeRoute(async (req, ctx) => {
      const body = requireAgentPackageBody(req, 'agent.packageRequestDelist')
      const slug = requireAgentPackageString(body, 'slug', 'agent.packageRequestDelist')
      const reason = requireAgentPackageString(body, 'reason', 'agent.packageRequestDelist')
      if (reason.trim().length === 0) {
        throw new RouteError(400, 'bad-request', 'agent.packageRequestDelist requires a non-empty params.reason')
      }
      const result = await requestLocalAgentPackageDelist(slug, reason)
      ctx.emit({ event: 'agent/changed', slug })
      return result
    }),
  },
  {
    method: 'agent.packageInstall',
    http: 'POST',
    path: '/huaanwork/agent/package/install',
    handler: storeRoute(async (req, ctx) => {
      // 安装不停止任何在途回合(Task 9 首次安装没有旧版本);安全面只在需要时取。
      const body = requireAgentPackageBody(req, 'agent.packageInstall')
      const slug = requireAgentPackageString(body, 'slug', 'agent.packageInstall')
      const version = requireAgentPackageString(body, 'version', 'agent.packageInstall')
      const installed = await installCatalogAgentPackage(slug, version)
      ctx.emit({ event: 'agent/changed', slug })
      return installedPackageState(slug, installed.manifest.version)
    }),
  },
  {
    method: 'agent.packageUpdate',
    http: 'POST',
    path: '/huaanwork/agent/package/update',
    handler: storeRoute(async (req, ctx) => {
      const body = requireAgentPackageBody(req, 'agent.packageUpdate')
      const slug = requireAgentPackageString(body, 'slug', 'agent.packageUpdate')
      // 参数校验先于安全面读取:畸形请求始终是 400,不会因装配缺失变成 503。
      const security = requireCatalogSecurity(ctx)
      // Task 9 在任何 rename 之前以 `update` 原因停止该 slug 的在途回合。
      const updated = await updateCatalogAgentPackage(slug, (target, reason) =>
        security.stopAgentPackageTurnsForSlug(target, reason),
      )
      ctx.emit({ event: 'agent/changed', slug })
      return installedPackageState(slug, updated.manifest.version)
    }),
  },
  {
    method: 'agent.packageRemove',
    http: 'POST',
    path: '/huaanwork/agent/package/remove',
    handler: storeRoute(async (req, ctx) => {
      const body = requireAgentPackageBody(req, 'agent.packageRemove')
      const slug = requireAgentPackageString(body, 'slug', 'agent.packageRemove')
      const security = requireCatalogSecurity(ctx)
      // 本地包由 Task 9 以 `本地创建的智能体不能通过广场移除` 拒绝(400);
      // 目录包在 rename 之前以 `remove` 原因停止在途回合。
      await removeCatalogAgentPackage(slug, (target, reason) =>
        security.stopAgentPackageTurnsForSlug(target, reason),
      )
      ctx.emit({ event: 'agent/changed', slug })
      return { ok: true, removed: true, slug }
    }),
  },
  {
    method: 'agent.packageRefresh',
    http: 'POST',
    path: '/huaanwork/agent/package/refresh',
    handler: storeRoute(async (req, ctx) => {
      assertNoAgentPackageSecrets(req, 'agent.packageRefresh')
      const security = requireCatalogSecurity(ctx)
      const host = requireAgentPackageHost()
      // 顺序固定:legacy 目录 → 广场缓存 → 本地发布状态 → 已安装 metadata → 撤销。
      // 撤销最后应用,返回的卡片已反映本次撤销;刷新失败由 Task 10 保留缓存。
      const legacyRefresh = await getAgentsDirectory().refresh()
      const cache = await refreshCatalogPackageCache()
      const local = await refreshLocalPublications(host)
      const { installed, revocations } = await refreshInstalledThenRevocations(
        refreshInstalledCatalogPackageStatuses,
        () => security.refreshRevocations(),
      )
      // 一批状态变化只发一次统一事件(installed metadata 的 changed 与本地发布
      // 状态变化合并),避免按条目刷屏;客户端据此整表刷新。
      if (installed.changed || local.changed) {
        ctx.emit({ event: 'agent/changed' })
      }
      const list = await host.listWithLegacy()
      const catalogError = mergeCatalogErrors(
        legacyRefresh.catalogError,
        cache.warning,
        local.warning,
        installed.warning,
        list.catalogError,
      )
      return {
        ...withCatalogPackages(list, cache.items),
        ...(catalogError === undefined ? {} : { catalogError }),
        ...(revocations.warning === undefined ? {} : { revocationWarning: revocations.warning }),
      }
    }),
  },

  // status (纯内存 handler: 恒返回 { ready: true }, 无 I/O 或异常路径)
  { method: 'status.get', http: 'GET', path: '/huaanwork/status', handler: async () => ({ ready: true }) }, // Task 4

  // project
  { method: 'project.list', http: 'GET', path: '/huaanwork/project/list', handler: storeRoute(async (_req, ctx) => ({ projects: await listProjects(ctx.profileDir) })) }, // Task 10 (文件 I/O 读 projects.json)
  {
    method: 'project.create',
    http: 'POST',
    path: '/huaanwork/project/create',
    handler: storeRoute(async (req, ctx) => {
      const root = bodyParam(req.body, 'root')
      if (!root) throw new Error('project.create requires params.root')
      const name = bodyParam(req.body, 'name')
      const project = await createProject(ctx.profileDir, { root, ...(name !== undefined ? { name } : {}) })
      return { project }
    }),
  }, // Task 10
  {
    method: 'project.open',
    http: 'POST',
    path: '/huaanwork/project/open',
    // 查项目 → 进程内切工作区 → touchProject 排序戳。应答恒带 workspaceRoot。
    // 若切换后的根与项目根不一致,报 restart-cancelled,调用方应撤销刚写入的项目。
    handler: workspaceRoute(async (req, ctx) => {
      const projectId = bodyParam(req.body, 'projectId')
      if (!projectId) throw new Error('project.open requires params.projectId')
      const project = (await listProjects(ctx.profileDir)).find((item) => item.id === projectId)
      if (!project) throw new Error(`project ${projectId} was not found`)
      const result = await openWorkspace(ctx, project.root)
      if (!('restarting' in result) && resolve(result.workspaceRoot) !== resolve(project.root)) {
        throw new RouteError(400, 'restart-cancelled', '已取消工作区切换,项目未打开')
      }
      await touchProject(ctx.profileDir, projectId)
      return { ...result, project }
    }),
  }, // Task 10
  {
    method: 'project.remove',
    http: 'POST',
    path: '/huaanwork/project/remove',
    // 旧 host.ts:1050-1059 语义:级联清理该项目下全部自动化任务(含运行历史)与
    // 子任务(不触碰项目目录与普通会话日志);子任务绑定会话日志经 removeSessionFilesById 级联删。
    //
    // 规格 §9.3:项目注册项是最后才删的锚点。级联期间项目仍在 projects.json,所以
    // 「删除中又被绑定」由 `deletingProjectIds` 挡住,而不是存在性检查(T1)。
    // doomed 自动化全部预检(在途/已准入/自动化来源活跃会话)通过后才开始删除;
    // 预检失败时项目注册项保留、不开始任何级联。中途失败不回滚已完成的子级联,
    // 项目锚点仍在,重试即幂等续做。剩余普通 Task 保持既有 release-then-delete(N1)。
    handler: storeRoute(async (req, ctx) => {
      const projectId = bodyParam(req.body, 'projectId')
      if (!projectId) throw new Error('project.remove requires params.projectId')
      const scheduler = ctx.runtimeCtx?.huaanworkTurnScheduler
      // 先拿项目守卫再读 doomed:反序会给「列表之后、守卫之前」留一个绑定窗口(T1)。
      const releaseProject = beginProjectDeletion(projectId)
      const releaseAutomations: Array<() => void> = []
      let artifactCleanup: ArtifactCleanupReport = { complete: true }
      try {
        const doomed = await listAutomations(ctx.profileDir, projectId)
        // 每个 doomed 自动化先进自己的删除守卫,再做全量预检;任一失败整批不开始。
        for (const automation of doomed) releaseAutomations.push(beginAutomationDeletion(automation.id))
        for (const automation of doomed) await assertAutomationRemovable(ctx, automation.id, scheduler)

        for (const automation of doomed) scheduler?.clearAdmissionSkip(automation.id)
        // 逐项复用自动化自己的可重试锚点顺序(会话 → 跨项目自动 Task → runs/audit → 注册项)。
        const automationCleanup = await removeAutomationsOfProject(ctx.profileDir, projectId, join(ctx.dshHome, 'sessions'), (sessionId) =>
          releaseAndDiscardSession(ctx, sessionId, 'project.remove'),
        )
        if (!automationCleanup.complete) artifactCleanup = automationCleanup
        const cascadedSessionIds = await removeTasksOfProject(ctx.profileDir, projectId)
        // 与 session.remove 同一运行态与草稿释放:删文件前先摘掉卡片、live agent、子会话、计划目标与创建草稿。
        for (const sessionId of cascadedSessionIds) releaseAndDiscardSession(ctx, sessionId, 'project.remove')
        await removeSessionFilesById(join(ctx.dshHome, 'sessions'), cascadedSessionIds)
        // 普通子任务绑定的会话结果文件随会话删除;自动化会话已由上面的级联覆盖。
        for (const sessionId of cascadedSessionIds) {
          try {
            await removeArtifactsOfSession(ctx.profileDir, sessionId)
          } catch (error: unknown) {
            ctx.logger(
              `project.remove: 结果文件未能完全清理 ${sessionId}: ${error instanceof Error ? error.message : String(error)}`,
            )
            artifactCleanup = incompleteArtifactCleanup()
          }
        }
        // K3-I2:在返回前有界等待级联会话的发现数据物理清理完成。
        await awaitSessionDiscoveryCleanups(cascadedSessionIds)
        // 项目锚点最后删:上面的子级联都可重试,重试时项目仍在。
        const removed = await removeProject(ctx.profileDir, projectId)
        return { removed: true, project: removed, ...(artifactCleanup.complete ? {} : { artifactCleanup }) }
      } finally {
        for (const release of releaseAutomations.reverse()) release()
        releaseProject()
      }
    }),
  }, // Task 10
  {
    method: 'project.rename',
    http: 'POST',
    path: '/huaanwork/project/rename',
    handler: storeRoute(async (req, ctx) => {
      const projectId = bodyParam(req.body, 'projectId')
      const name = bodyParam(req.body, 'name')
      if (!projectId) throw new Error('project.rename requires params.projectId')
      if (!name) throw new Error('project.rename requires params.name')
      return { project: await renameProject(ctx.profileDir, projectId, name) }
    }),
  }, // Task 10

  // automation(读路径、注册表写、手动 run 与 pruneSessions 真实;调度 tick 属 Task 5)
  {
    method: 'automation.list',
    http: 'GET',
    path: '/huaanwork/automation/list',
    // 旧 host.ts:1060-1075 语义:list 带最近 5 条运行,missed 汇总从全量(RUNS_LIMIT)筛,
    // 避免 missed 被「最近 5 条」窗口悄悄截掉。
    handler: storeRoute(async (req, ctx) => {
      const projectId = queryParam(req, 'projectId')
      const automations = await listAutomations(ctx.profileDir, projectId)
      const runs: Record<string, RunSummary[]> = {}
      const missed: Record<string, RunSummary[]> = {}
      await Promise.all(
        automations.map(async (automation) => {
          const all = await recentRuns(ctx.profileDir, automation.id, RUNS_LIMIT)
          runs[automation.id] = all.slice(-5)
          missed[automation.id] = all.filter((run) => run.status === 'missed')
        }),
      )
      return { automations, runs, missed }
    }),
  }, // Task 10 (文件 I/O 读自动化表与运行历史)
  {
    method: 'automation.create',
    http: 'POST',
    path: '/huaanwork/automation/create',
    // 旧 host.ts:1078-1087:规范化入参;显式绑定校验项目存在;未指定项目则自动建同名项目。
    handler: storeRoute(async (req, ctx) => {
      if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
        throw new Error('automation.create requires an object params')
      }
      const input = normalizeAutomationInput(req.body as Record<string, unknown>)
      if (input.projectId !== null) {
        const projects = await listProjects(ctx.profileDir)
        if (!projects.some((project) => project.id === input.projectId)) {
          throw new Error(`project ${input.projectId} was not found`)
        }
        // 删除中的项目仍在 projects.json:同步段 assert 挡在 createAutomation 之前(T1)。
        assertProjectNotDeleting(input.projectId)
        return { automation: await createAutomation(ctx.profileDir, input) }
      }
      // 预检放在建目录之前:并发跨过预检的情况由 createAutomation 的锁内复检
      // (automations-store.ts:289-290)兜住,那条路径正好走下面的回滚。
      if ((await listAutomations(ctx.profileDir)).length >= MAX_AUTOMATIONS) {
        throw new Error(`任务数量已达上限（${MAX_AUTOMATIONS} 个），请先删除不再需要的任务`)
      }
      const projectId = randomUUID()
      const projectRoot = autoProjectRootPath(ctx.profileDir, projectId)
      let registered: ProjectInfo | undefined
      try {
        await mkdir(projectRoot, { recursive: true })
        registered = await createProject(ctx.profileDir, {
          id: projectId,
          name: input.name,
          root: projectRoot,
        })
        const automation = await createAutomation(ctx.profileDir, { ...input, projectId })
        return { automation }
      } catch (error) {
        await rollbackAutoProject(ctx, projectId, projectRoot, registered)
        throw error
      }
    }),
  }, // Task 3 (M4)
  {
    method: 'automation.update',
    http: 'POST',
    path: '/huaanwork/automation/update',
    handler: storeRoute(async (req, ctx) => {
      if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
        throw new Error('automation.update requires an object params')
      }
      const id = bodyParam(req.body, 'id')
      if (!id) throw new Error('automation.update requires params.id')
      const patch = req.body as Record<string, unknown>
      if (patch.projectId !== undefined) {
        const targetProjectId = typeof patch.projectId === 'string' ? patch.projectId.trim() : ''
        if (!targetProjectId) {
          // 不允许通过 automation.update 把 projectId 改回 null(设计 §3.3.3 第 1 点)。
          throw new Error('automation.update requires a non-empty projectId')
        }
        const existing = await findAutomation(ctx.profileDir, id)
        if (existing.projectId !== targetProjectId) {
          // check-then-act:守卫与随后的写入之间存在窗口。窗口内已准入的轮次不受影响
          // (root 在 admitAutomation 时按值冻结),下一轮起才用新根。不承诺消除该窗口。
          if (hasInFlightAutomationRun(id)) {
            throw new Error('该自动化任务正在运行，请等待运行结束或停止后再修改归属项目')
          }
          const projects = await listProjects(ctx.profileDir)
          if (!projects.some((project) => project.id === targetProjectId)) {
            throw new Error(`project ${targetProjectId} was not found`)
          }
          // 目标项目正在删除:同步段拒绝,避免级联结束后留下悬空归属(T1)。
          assertProjectNotDeleting(targetProjectId)
        }
      }
      const updated = await updateAutomation(ctx.profileDir, id, patch)
      // 停用/改期/改绑后不再沿用上一次准入留下的跳过标记(否则会在旧归属或新时点被提前重试)。
      if (patch.enabled !== undefined || patch.schedule !== undefined || patch.projectId !== undefined) {
        ctx.runtimeCtx?.huaanworkTurnScheduler?.clearAdmissionSkip(id)
      }
      return { automation: updated }
    }),
  }, // Task 3 (M4)
  {
    method: 'automation.remove',
    http: 'POST',
    path: '/huaanwork/automation/remove',
    // 规格 §9.3:注册项是最后删的持久锚点。先进程内 guard,再拒在途/已准入/活跃续聊,
    // 然后按「会话 → 跨项目自动 Task → runs/audit → 注册项」级联;任何失败都保留注册项,
    // guard 在 finally 释放,只有成功才清调度跳过标记。
    handler: storeRoute(async (req, ctx) => {
      const id = bodyParam(req.body, 'id')
      if (!id) throw new Error('automation.remove requires params.id')
      const scheduler = ctx.runtimeCtx?.huaanworkTurnScheduler
      let artifactCleanup: ArtifactCleanupReport = { complete: true }
      const release = beginAutomationDeletion(id)
      try {
        await assertAutomationRemovable(ctx, id, scheduler)
        // 运行会话随任务一并删除:删日志前先释放它的运行态与创建草稿(与 session.remove 同口径)。
        artifactCleanup = await removeAutomation(ctx.profileDir, id, join(ctx.dshHome, 'sessions'), (sessionId) =>
          releaseAndDiscardSession(ctx, sessionId, 'automation.remove'),
        )
      } finally {
        release()
      }
      scheduler?.clearAdmissionSkip(id)
      return { removed: true, ...(artifactCleanup.complete ? {} : { artifactCleanup }) }
    }),
  }, // Task 3 (M4)
  {
    method: 'automation.stop',
    http: 'POST',
    path: '/huaanwork/automation/stop',
    // 停止在途轮:不触碰工作区,只需 profileDir 与运行态。没有在途轮时回 stopped:false。
    handler: storeRoute(async (req) => {
      const id = bodyParam(req.body, 'id')
      if (!id) throw new Error('automation.stop requires params.id')
      return await stopAutomation(id)
    }),
  }, // Task 8
  {
    method: 'automation.deleteRun',
    http: 'POST',
    path: '/huaanwork/automation/deleteRun',
    // 删一条已结束的运行记录:以 Run 为锚点,会话 → Task → Run 行最后删(规格 §9.2)。
    // 活跃会话快照 = 自动化收集器 ∪ 调度器写者/出队/队列,命中即拒绝(只读快照)。
    handler: storeRoute(async (req, ctx) => {
      const id = bodyParam(req.body, 'id')
      if (!id) throw new Error('automation.deleteRun requires params.id')
      const runId = bodyParam(req.body, 'runId')
      if (!runId) throw new Error('automation.deleteRun requires params.runId')
      const scheduler = ctx.runtimeCtx?.huaanworkTurnScheduler
      return await deleteAutomationRun(ctx.profileDir, id, runId, {
        sessionsRoot: join(ctx.dshHome, 'sessions'),
        releaseSession: (sessionId) => releaseAndDiscardSession(ctx, sessionId, 'automation.deleteRun'),
        activeSessionIds: new Set([...automationCollector.keys(), ...(scheduler?.activeSessionIds() ?? [])]),
      })
    }),
  }, // Task 9
  {
    method: 'automation.run',
    http: 'POST',
    path: '/huaanwork/automation/run',
    // 手动运行的唯一准入点:目标根是任务所属项目(无项目用该任务自己的
    // <profileDir>/workspace-automations/<automationId>),不改前台根。
    // skip 返回 waiting;成功则把已经占坑的 root/runId 交给执行体,fire-and-forget。
    // 手动跳过不登记 admissionSkips:那只服务定时调度的 missed 豁免,手动运行没有重评估队列。
    handler: workspaceRoute(async (req, ctx) => {
      const id = bodyParam(req.body, 'id')
      if (!id) throw new Error('automation.run requires params.id')
      const automation = await findAutomation(ctx.profileDir, id)
      const scheduler = requireTurnScheduler(ctx)
      const runId = randomUUID()
      const root = await automationAdmissionRoot(ctx, automation)
      const sessionId =
        automation.kind === 'agent' ? automationRunSessionId(automation.id, runId) : `script:${runId}`
      // 删除守卫与准入必须是同一同步段:中间不得有 await(规格 §9.1)。
      assertAutomationNotDeleting(automation.id)
      const admitted = scheduler.admitAutomation({
        automationId: automation.id,
        sessionId,
        root,
        runId,
        countsTowardCap: automation.kind === 'agent',
        recordSkip: false,
      })
      if (admitted.kind === 'skip') {
        // 跳过原因随应答透传:界面按 root-busy / cap-full 给不同文案。
        return { queued: false, waiting: true, reason: admitted.reason, runId, workspaceRoot: ctx.workspaceRoot.current }
      }
      void enqueueAutomation(automation, { trigger: 'manual', runId, root: admitted.root })
      return { queued: true, runId, workspaceRoot: ctx.workspaceRoot.current }
    }),
  }, // Task 4 (M4)
  {
    method: 'automation.runs',
    http: 'GET',
    path: '/huaanwork/automation/runs',
    // 旧 host.ts:1116-1127 语义:limit 缺省/非法回 RUNS_LIMIT;status 非法忽略;
    // 全量读 RUNS_LIMIT 条再筛再截尾。
    handler: storeRoute(async (req, ctx) => {
      const id = queryParam(req, 'id')
      if (!id) throw new RouteError(400, 'store-error', 'automation.runs requires params.id')
      const limitRaw = req.query.get('limit')
      const limitParsed = limitRaw !== null ? Number(limitRaw) : NaN
      const limit = Number.isInteger(limitParsed) && limitParsed > 0 ? limitParsed : RUNS_LIMIT
      const statusRaw = queryParam(req, 'status')
      const status = statusRaw !== undefined && RUN_STATUSES.has(statusRaw) ? (statusRaw as RunSummary['status']) : undefined
      const all = await recentRuns(ctx.profileDir, id, RUNS_LIMIT)
      const filtered = status === undefined ? all : all.filter((run) => run.status === status)
      return { runs: filtered.slice(-limit) }
    }),
  }, // Task 10 (文件 I/O 读任务运行日志)
  {
    method: 'automation.pruneSessions',
    http: 'POST',
    path: '/huaanwork/automation/pruneSessions',
    // keep = collector 中的在途会话 ∪ TurnScheduler 活跃快照 ∪ 每任务最近 20 条 runs
    // 的 sessionId(runs 侧由 pruneAutomationSessions 并入)。会话目录在 dshHome/sessions。
    // 删除前先经 runtimeCtx 释放运行态;部分失败由应答的 failed 报告,前端可重试。
    handler: storeRoute(async (_req, ctx) => {
      const scheduler = ctx.runtimeCtx?.huaanworkTurnScheduler
      return pruneAutomationSessions(
        ctx.profileDir,
        new Set([...automationCollector.keys(), ...(scheduler?.activeSessionIds() ?? [])]),
        join(ctx.dshHome, 'sessions'),
        { releaseSession: (sessionId) => releaseAndDiscardSession(ctx, sessionId, 'automation.pruneSessions') },
      )
    }),
  }, // Task 4 (M4)
  { method: 'automation.templates', http: 'GET', path: '/huaanwork/automation/templates', handler: storeRoute(async () => ({ templates: await readAutomationTemplates() })) }, // Task 10 (文件 I/O 读模板文件)

  // task
  { method: 'task.list', http: 'GET', path: '/huaanwork/task/list', handler: storeRoute(async (req, ctx) => ({ tasks: await listTasks(ctx.profileDir, queryParam(req, 'projectId')) })) }, // Task 10 (文件 I/O 读 tasks.json)
  {
    method: 'task.create',
    http: 'POST',
    path: '/huaanwork/task/create',
    handler: storeRoute(async (req, ctx) => {
      const projectId = bodyParam(req.body, 'projectId')
      const name = bodyParam(req.body, 'name')
      if (!projectId) throw new Error('task.create requires params.projectId')
      if (!name) throw new Error('task.create requires params.name')
      const projects = await listProjects(ctx.profileDir)
      if (!projects.some((project) => project.id === projectId)) {
        throw new Error(`project ${projectId} was not found`)
      }
      // 删除中的项目仍在 projects.json:普通子任务也不得建进将删项目(T1)。
      assertProjectNotDeleting(projectId)
      return { task: await createTask(ctx.profileDir, { projectId, name }) }
    }),
  }, // Task 10
  {
    method: 'task.remove',
    http: 'POST',
    path: '/huaanwork/task/remove',
    // 旧 host.ts:1148-1155 语义:级联——删子任务即删其对话历史(规格 §1.4)。
    // 自动化来源的 Task 是运行的可跳转锚点:在途/活跃时拒绝;普通 Task 保持既有级联语义(N1)。
    handler: storeRoute(async (req, ctx) => {
      const id = bodyParam(req.body, 'id')
      if (!id) throw new Error('task.remove requires params.id')
      const task = (await listTasks(ctx.profileDir)).find((item) => item.id === id)
      if (task?.automationId !== undefined) {
        if (task.runId !== undefined && inFlightRuns.has(task.runId)) {
          throw new Error('运行中的记录不能删除')
        }
        if (task.sessionId !== undefined) {
          const scheduler = ctx.runtimeCtx?.huaanworkTurnScheduler
          const activeSessionIds = new Set([
            ...automationCollector.keys(),
            ...(scheduler?.activeSessionIds() ?? []),
          ])
          if (activeSessionIds.has(task.sessionId)) throw new Error('会话正在使用，暂不能删除')
        }
      }
      const removedTask = await removeTask(ctx.profileDir, id)
      let artifactCleanup: ArtifactCleanupReport | undefined
      if (removedTask.sessionId) {
        releaseAndDiscardSession(ctx, removedTask.sessionId, 'task.remove')
        await removeSessionFilesById(join(ctx.dshHome, 'sessions'), [removedTask.sessionId])
        try {
          await removeArtifactsOfSession(ctx.profileDir, removedTask.sessionId)
        } catch (error: unknown) {
          ctx.logger(
            `task.remove: 结果文件未能完全清理 ${removedTask.sessionId}: ${error instanceof Error ? error.message : String(error)}`,
          )
          artifactCleanup = incompleteArtifactCleanup()
        }
        await awaitSessionDiscoveryCleanups([removedTask.sessionId])
      }
      return { removed: true, ...(artifactCleanup === undefined ? {} : { artifactCleanup }) }
    }),
  }, // Task 10
  {
    method: 'task.bindSession',
    http: 'POST',
    path: '/huaanwork/task/bindSession',
    handler: storeRoute(async (req, ctx) => {
      const taskId = bodyParam(req.body, 'taskId')
      const sessionId = bodyParam(req.body, 'sessionId')
      if (!taskId) throw new Error('task.bindSession requires params.taskId')
      if (!sessionId) throw new Error('task.bindSession requires params.sessionId')
      return { task: await bindTaskSession(ctx.profileDir, { taskId, sessionId }) }
    }),
  }, // Task 10
  {
    method: 'task.rename',
    http: 'POST',
    path: '/huaanwork/task/rename',
    handler: storeRoute(async (req, ctx) => {
      const taskId = bodyParam(req.body, 'taskId')
      const name = bodyParam(req.body, 'name')
      if (!taskId) throw new Error('task.rename requires params.taskId')
      if (!name) throw new Error('task.rename requires params.name')
      return { task: await renameTask(ctx.profileDir, { taskId, name }) }
    }),
  }, // Task 10
  {
    method: 'task.setModel',
    http: 'POST',
    path: '/huaanwork/task/setModel',
    handler: storeRoute(async (req, ctx) => {
      const taskId = bodyParam(req.body, 'taskId')
      const modelId = bodyParam(req.body, 'modelId')
      if (!taskId) throw new Error('task.setModel requires params.taskId')
      if (!modelId) throw new Error('task.setModel requires params.modelId')
      return { task: await setTaskModel(ctx.profileDir, { taskId, modelId }) }
    }),
  }, // Task 9(子任务记住模型)

  // artifact(Task 4):只读查询。存储根恒取 routeCtx.profileDir,调用方不提供路径;
  // get/list 只回摘要,仅 content 读正文并转 UTF-8 字符串。归属不符统一报 artifact-not-found。
  {
    method: 'artifact.get',
    http: 'GET',
    path: '/huaanwork/artifact/get',
    handler: storeRoute(async (req, ctx) => {
      const { sessionId, artifactId } = artifactRef(req, 'artifact.get')
      return { artifact: await getArtifact(ctx.profileDir, sessionId, artifactId) }
    }),
  },
  {
    method: 'artifact.content',
    http: 'GET',
    path: '/huaanwork/artifact/content',
    handler: storeRoute(async (req, ctx) => {
      const { sessionId, artifactId } = artifactRef(req, 'artifact.content')
      const record = await readArtifactRecord(ctx.profileDir, sessionId, artifactId)
      return { artifact: record.artifact, content: record.content.toString('utf8') }
    }),
  },
  {
    method: 'artifact.list',
    http: 'GET',
    path: '/huaanwork/artifact/list',
    handler: storeRoute(async (req, ctx) => {
      const sessionId = artifactSessionId(req, 'artifact.list')
      // 排序由 artifacts-host 的 listArtifacts 负责,路由不再重排。
      return { artifacts: await listArtifacts(ctx.profileDir, sessionId) }
    }),
  },
  // artifact(Task 7):声明式原生能力。三者都先按双 ID 校验当前 Profile 归属;
  // 开窗传完整 ArtifactRef,下载只传宿主读出的原字节与 summary.downloadName,
  // frame 准备只传 surface/frameName(绝不接受 renderer 自报的数字 frame ID)。
  {
    method: 'artifact.openFullscreen',
    http: 'POST',
    path: '/huaanwork/artifact/openFullscreen',
    handler: storeRoute(async (req, ctx) => {
      const target = artifactRefBody(req, 'artifact.openFullscreen')
      const native = requireArtifactNative(ctx, 'artifact.openFullscreen')
      await getArtifact(ctx.profileDir, target.sessionId, target.artifactId)
      await native.openArtifactFullscreen(target)
      return { opened: true }
    }),
  },
  {
    method: 'artifact.download',
    http: 'POST',
    path: '/huaanwork/artifact/download',
    handler: storeRoute(async (req, ctx) => {
      const target = artifactRefBody(req, 'artifact.download')
      const surface = artifactSurfaceBody(req, 'artifact.download')
      const native = requireArtifactNative(ctx, 'artifact.download')
      const record = await readArtifactRecord(ctx.profileDir, target.sessionId, target.artifactId)
      return await native.saveArtifact({
        downloadName: record.artifact.downloadName,
        contentBase64: record.content.toString('base64'),
        surface,
      })
    }),
  },
  {
    method: 'artifact.prepareFrame',
    http: 'POST',
    path: '/huaanwork/artifact/prepareFrame',
    handler: storeRoute(async (req, ctx) => {
      const target = artifactRefBody(req, 'artifact.prepareFrame')
      const surface = artifactSurfaceBody(req, 'artifact.prepareFrame')
      const frameName = bodyParam(req.body, 'frameName')
      if (!isArtifactFrameName(frameName)) {
        throw new RouteError(400, 'bad-request', 'artifact.prepareFrame requires body.frameName')
      }
      const native = requireArtifactNative(ctx, 'artifact.prepareFrame')
      await getArtifact(ctx.profileDir, target.sessionId, target.artifactId)
      await native.prepareArtifactFrame({ surface, frameName })
      return { prepared: true }
    }),
  },

  // 专家团(设计 §14):定义 CRUD/可用性与当前 Host generation 的运行投影。
  ...expertTeamRoutes,

  // 知识库(规格 §9.3):18 条表内路由（M2-3 Task 4 增补 testEmbedding）。经
  // getKnowledgeHost()/organizer 门面取实例,不捕获 knowledge effect 局部变量。
  ...knowledgeRoutes,
]

export const NATIVE_ROUTES: readonly NativeRouteEntry[] = [
  {
    http: 'GET',
    path: '/huaanwork/git/has-git',
    handler: async (req) => {
      const root = req.query.get('root') ?? ''
      return hasGit(root)
    },
  },
  {
    http: 'GET',
    path: '/huaanwork/git/tree',
    handler: async (req) => {
      const root = req.query.get('root') ?? ''
      const depthParam = req.query.get('depth')
      const depth = depthParam !== null ? parseInt(depthParam, 10) : 2
      return listTree(root, Number.isNaN(depth) ? 2 : depth)
    },
  },
]

const MAX_BODY_BYTES = 1024 * 1024 // 1 MiB

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json' })
  res.end(JSON.stringify(payload))
}

function sendError(res: ServerResponse, status: number, code: string, message: string): void {
  sendJson(res, status, { error: { code, message } })
}

/**
 * 读取 JSON 请求体:上限 1 MiB,超限(声明长度/流式)先 `req.resume()` drain 再抛
 * 413;JSON 不可解析抛 400 bad-request。keep-awake-route 等 54 表外路由复用
 * (M4 评审 C1:body 处理只此一份,上限与 drain 语义随之统一)。
 */
export async function readJsonBody(
  req: IncomingMessage,
): Promise<unknown> {
  const declaredLength = req.headers['content-length']
  if (declaredLength !== undefined) {
    if (!/^\d+$/.test(declaredLength)) {
      throw new RouteError(400, 'bad-request', 'Invalid Content-Length')
    }
    if (Number(declaredLength) > MAX_BODY_BYTES) {
      req.resume()
      throw new RouteError(413, 'payload-too-large', 'Payload Too Large')
    }
  }

  let size = 0
  const chunks: Buffer[] = []
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array)
    size += buffer.byteLength
    if (size > MAX_BODY_BYTES) {
      req.resume()
      throw new RouteError(413, 'payload-too-large', 'Payload Too Large')
    }
    chunks.push(buffer)
  }

  if (chunks.length === 0) return undefined
  const raw = Buffer.concat(chunks).toString('utf8').trim()
  if (raw.length === 0) return undefined
  try {
    return JSON.parse(raw) as unknown
  } catch {
    throw new RouteError(400, 'bad-request', 'Invalid JSON')
  }
}

export async function handleHuaanworkRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: RouteContext,
  expectedOrigin: string | (() => string) = () => 'http://127.0.0.1',
): Promise<void> {
  // [::1] 等回环形式由 expectedLoopbackOrigin 放行,不再经 Host 头推导
  const origin = typeof expectedOrigin === 'function' ? expectedOrigin() : expectedOrigin
  const isMutating = req.method !== 'GET' && req.method !== 'HEAD'
  if (!isSameOriginLoopbackRequest(req, origin, isMutating)) {
    sendError(res, 403, 'forbidden', 'Forbidden')
    return
  }

  const parsedUrl = new URL(req.url ?? '/', 'http://127.0.0.1')
  const pathname = parsedUrl.pathname
  const query = parsedUrl.searchParams

  let body: unknown
  if (req.method === 'POST' || req.method === 'PUT') {
    try {
      body = await readJsonBody(req)
    } catch (err) {
      if (err instanceof RouteError) {
        sendError(res, err.status, err.code, err.message)
        return
      }
      throw err
    }
  }

  const matched = ROUTE_TABLE.find((entry) => entry.http === req.method && entry.path === pathname)
    ?? NATIVE_ROUTES.find((entry) => entry.http === req.method && entry.path === pathname)

  if (matched === undefined) {
    sendError(res, 404, 'not-found', 'Not Found')
    return
  }

  try {
    const result = await matched.handler({ params: {}, body, query }, ctx)
    sendJson(res, 200, result)
  } catch (err) {
    if (err instanceof RouteError) {
      sendError(res, err.status, err.code, err.message)
    } else {
      ctx.logger(`Internal error handling ${req.method ?? ''} ${pathname}: ${err instanceof Error ? err.stack ?? err.message : String(err)}`)
      sendError(res, 500, 'internal', 'Internal Server Error')
    }
  }
}

export function registerHuaanworkRoutes(ctx: Context, routeCtx: RouteContext): () => void {
  const expectedOrigin = () => `http://127.0.0.1:${ctx.webServer.port}`
  return ctx.webServer.register({
    kind: 'prefix',
    path: '/huaanwork',
    handler: (req, res) => void handleHuaanworkRequest(req, res, routeCtx, expectedOrigin),
  })
}
