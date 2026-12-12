import {
  createDesktopSettingsApi,
  type DesktopMarketProvider,
  type DesktopRestartAcceptance,
  type DesktopSettingsView,
} from "../../client/desktop-settings-api.ts"
import { maskSecrets } from "../../mask-secrets.ts"
import { rpcCall } from "../api.ts"
import type { PluginInventoryView } from "../rpc-types.ts"
import type {
  MarketCatalogView,
  MarketMutationResult,
  MarketPreviewView,
  MarketStateView,
} from "./market.ts"
import type { RestartRoute } from "./restartAvailability.ts"

export type ExecutableRestartRoute = Exclude<RestartRoute, "none">

export interface MarketRestartResult {
  status: "restarting" | "cancelled" | "accepted"
  message?: string
}

export interface MarketTransportError extends Error {
  code?: string
  status?: number
  uncertainOutcome?: boolean
}

export function isUncertainOutcomeError(error: unknown): boolean {
  return error instanceof Error
    && (error as MarketTransportError).uncertainOutcome === true
}

export function isDefinitePreWriteMutationError(error: unknown): boolean {
  if (!(error instanceof Error)) return false
  const code = (error as MarketTransportError).code
  return typeof code === "string" && DEFINITE_PRE_WRITE_MUTATION_CODES.has(code)
}

export interface PluginMarketApi {
  inventory(): Promise<PluginInventoryView>
  catalog(): Promise<MarketCatalogView>
  state(): Promise<MarketStateView>
  settings(): Promise<DesktopSettingsView>
  preview(name: string, version: string): Promise<MarketPreviewView>
  installMarket(name: string, version: string): Promise<MarketMutationResult>
  installLocal(source: string): Promise<MarketMutationResult>
  remove(name: string): Promise<MarketMutationResult>
  selectMarket(provider: DesktopMarketProvider): Promise<DesktopRestartAcceptance>
  restart(route: ExecutableRestartRoute): Promise<MarketRestartResult>
}

const ROUTE_STATE = "/api/huaanwork-market/state"
const ROUTE_CATALOG = "/api/huaanwork-market/catalog"
const ROUTE_PREVIEW = "/api/huaanwork-market/operations/preview"
const ROUTE_EXECUTE = "/api/huaanwork-market/operations/execute"
const ROUTE_REQUEST_RESTART = "/api/huaanwork-market/desktop/request-restart"
const MARKET_HTTP_TIMEOUT_MS = 30_000

const DEFINITE_PRE_WRITE_MUTATION_CODES = new Set([
  "bad-request",
  "forbidden",
  "pnpm-busy",
  "pnpm-unavailable",
  "market-config",
  "market-package-not-found",
  "market-artifact-url",
  "market-artifact-origin",
  "market-artifact-io",
  "market-manifest-files",
  "market-verification-unavailable",
  "market-verification-failed",
  "market-sha256-mismatch",
  "market-invalid-tarball",
  "market-install-gate",
  "invalid-package-identity",
  "market-execute-busy",
  "plugin-pack-failed",
  "plugin-stage-failed",
])

interface ErrorEnvelope {
  error?: { code?: string; message?: string }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}

function diagnostic(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error)
  return maskSecrets(raw).slice(0, 500)
}

function wrapTransportError(
  error: unknown,
  input: {
    code?: string
    status?: number
    uncertainOutcome: boolean
    message?: string
  },
): MarketTransportError {
  const source = error instanceof Error ? error as MarketTransportError : undefined
  const wrapped = new Error(input.message ?? diagnostic(error)) as MarketTransportError
  const code = input.code ?? source?.code
  const status = input.status ?? source?.status
  if (code !== undefined) wrapped.code = code
  if (status !== undefined) wrapped.status = status
  wrapped.uncertainOutcome = input.uncertainOutcome
  return wrapped
}

function classifyArchiveMutationError(error: unknown): MarketTransportError {
  const code = error instanceof Error && typeof (error as MarketTransportError).code === "string"
    ? (error as MarketTransportError).code
    : undefined
  const status = error instanceof Error && typeof (error as MarketTransportError).status === "number"
    ? (error as MarketTransportError).status
    : undefined
  const uncertainOutcome = isUncertainOutcomeError(error)
    || code === undefined
    || !DEFINITE_PRE_WRITE_MUTATION_CODES.has(code)
  return wrapTransportError(error, { code, status, uncertainOutcome })
}

async function withMarketTimeout<T>(
  operation: (signal: AbortSignal | undefined) => Promise<T>,
  timeoutMs: number | false,
  uncertainOutcome: boolean,
): Promise<T> {
  if (timeoutMs === false) return operation(undefined)
  const controller = new AbortController()
  let timedOut = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      timedOut = true
      reject(new Error(`请求超时(${timeoutMs / 1000}s)`))
      controller.abort()
    }, timeoutMs)
  })
  try {
    return await Promise.race([operation(controller.signal), timeout])
  } catch (error) {
    if (timedOut) {
      throw wrapTransportError(error, {
        code: "market-unreachable",
        uncertainOutcome,
        message: `请求超时(${timeoutMs / 1000}s)`,
      })
    }
    throw error
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

async function marketFetch<T>(
  path: string,
  init?: RequestInit,
  archiveMutation = false,
  timeoutMs: number | false = MARKET_HTTP_TIMEOUT_MS,
): Promise<T> {
  return withMarketTimeout(async signal => {
    let response: Response
    try {
      response = await fetch(path, {
        ...init,
        ...(signal === undefined ? {} : { signal }),
      })
    } catch (error) {
      throw wrapTransportError(error, {
        code: "market-unreachable",
        uncertainOutcome: archiveMutation,
      })
    }
    let payload: unknown
    let parseFailed = false
    try {
      payload = await response.json()
    } catch {
      parseFailed = true
    }
    if (!response.ok) {
      const envelope = isObject(payload) ? payload as ErrorEnvelope : undefined
      throw wrapTransportError(new Error(envelope?.error?.message ?? `HTTP ${response.status}`), {
        code: envelope?.error?.code,
        status: response.status,
        // installMarket 在最终出口再按白名单分类；非 2xx 本身不能证明写未落盘，
        // 但也不能把明确的白名单写前拒绝预先污染成 unknown。
        uncertainOutcome: false,
      })
    }
    if (parseFailed) {
      throw wrapTransportError(new Error("市场应答不是有效 JSON"), {
        status: response.status,
        uncertainOutcome: archiveMutation,
      })
    }
    if (archiveMutation && !validLocalMutationResult(payload)) {
      throw wrapTransportError(new Error("市场写操作应答无法确认"), {
        status: response.status,
        uncertainOutcome: true,
      })
    }
    return payload as T
  }, timeoutMs, archiveMutation)
}

function validLocalMutationResult(value: unknown): value is MarketMutationResult {
  if (!isObject(value) || !Array.isArray(value.bundles)) return false
  if (!value.bundles.every(name => typeof name === "string")) return false
  if (value.restarting !== undefined && typeof value.restarting !== "boolean") return false
  return value.message === undefined || typeof value.message === "string"
}

async function localArchiveMutation(method: "plugin.add" | "plugin.remove", params: unknown): Promise<MarketMutationResult> {
  try {
    const result = await rpcCall<unknown>(method, params)
    if (!validLocalMutationResult(result)) {
      throw wrapTransportError(new Error("本地插件写操作应答无法确认"), { uncertainOutcome: true })
    }
    return result
  } catch (error) {
    throw classifyArchiveMutationError(error)
  }
}

function postJson(body: unknown): RequestInit {
  return {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  }
}

export function createPluginMarketApi(): PluginMarketApi {
  return {
    inventory: () => rpcCall<PluginInventoryView>("plugin.list"),
    catalog: () => marketFetch<MarketCatalogView>(ROUTE_CATALOG),
    state: () => marketFetch<MarketStateView>(ROUTE_STATE),
    settings: () => withMarketTimeout(signal => createDesktopSettingsApi((input, init) => fetch(input, {
      ...init,
      ...(signal === undefined ? {} : { signal }),
    })).read(), MARKET_HTTP_TIMEOUT_MS, false),
    preview: (name, version) => marketFetch<MarketPreviewView>(ROUTE_PREVIEW, postJson({ name, version })),
    installMarket: async (name, version) => {
      try {
        // 同一次 execute 会下载制品、跑 pnpm，并阻塞到用户点完原生重启确认。
        // 这和 request-restart 一样不能套 30 秒 deadline：弹窗还开着时中止请求，
        // 会把已经写进清单的安装报成结果不明，并丢掉随后的取消重启应答。
        return await marketFetch<MarketMutationResult>(ROUTE_EXECUTE, postJson({ name, version }), true, false)
      } catch (error) {
        throw classifyArchiveMutationError(error)
      }
    },
    installLocal: source => localArchiveMutation("plugin.add", { source }),
    remove: name => localArchiveMutation("plugin.remove", { name }),
    selectMarket: async provider => {
      // lastStatus 必须属于本次调用：并发 source 写与 settings 读不得共享判定上下文。
      let lastStatus: number | undefined
      const perCallFetcher: typeof fetch = async (input, init) => {
        const response = await fetch(input, init)
        lastStatus = response.status
        return response
      }
      try {
        return await withMarketTimeout(signal => createDesktopSettingsApi((input, init) => perCallFetcher(input, {
          ...init,
          ...(signal === undefined ? {} : { signal }),
        })).selectMarket(provider), MARKET_HTTP_TIMEOUT_MS, true)
      } catch (error) {
        const explicitNon2xx = lastStatus !== undefined && (lastStatus < 200 || lastStatus >= 300)
        throw wrapTransportError(error, {
          status: lastStatus,
          uncertainOutcome: !explicitNon2xx,
        })
      }
    },
    restart: async route => {
      if (route === "desktop-route") {
        await createDesktopSettingsApi().restart()
        return { status: "accepted" }
      }
      // 原生重启确认可能无限等待用户选择，不能套用普通 HTTP deadline。
      const result = await marketFetch<MarketMutationResult>(ROUTE_REQUEST_RESTART, { method: "POST" }, false, false)
      return result.restarting === true
        ? { status: "restarting" }
        : { status: "cancelled", message: result.message }
    },
  }
}
