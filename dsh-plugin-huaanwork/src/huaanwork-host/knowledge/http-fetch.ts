/**
 * 知识库唯一业务 HTTP 出口 `knowledgeHttpFetch`（规格 §6.3；M2-2 Task 1）。
 *
 * 安全门禁按「先拒后发」排序：协议白名单（仅 `http:` / `https:`）→
 * `workNetworkGateError`（`allow_network` + 局域网判定）→ 发送。请求固定
 * `redirect: 'manual'`，任何 3xx 一律 `redirect-blocked` 而不跟随（内网跳
 * 公网同样被截停）。上游非 2xx 时**不读取响应体正文**，只返回经
 * `maskSecrets()` 脱敏的状态错（仅 HTTP 状态与端点主机），杜绝密钥或正文
 * 泄漏到告警/日志。2xx 响应体经 `readCappedBytes` 按字节上限截断，避免
 * 撑爆堆。超时与调用方取消分别收敛为 `timeout` / `aborted`。
 *
 * `maskSecrets` 来自本地 `dsh-plugin-huaanwork/src/mask-secrets.ts`（对齐
 * `events.ts:22` 先例），`@huaanwork/policy` 无此导出。
 *
 * 本文件会被 Worker / 测试以 `.ts` 源码直接加载（Node type-stripping），
 * 因此不得使用 `enum`、构造器参数属性或 `namespace`；纯类型导入必须写
 * `import type`，相对导入保留 `.ts` 后缀。
 */

import { readCappedBytes } from '@huaanwork/policy/http-cap'
import { workNetworkGateError } from '@huaanwork/policy/network'

import { maskSecrets } from '../../mask-secrets.ts'

export interface KnowledgeHttpFetchOptions {
  readonly url: string
  readonly method?: 'GET' | 'POST'
  readonly headers?: Readonly<Record<string, string>>
  readonly body?: string
  readonly allowNetwork: boolean
  readonly timeoutMs: number
  readonly maxResponseBytes?: number
  readonly signal?: AbortSignal
  readonly fetchImpl?: typeof fetch
}

export type KnowledgeHttpFetchResult =
  | { readonly ok: true; readonly status: number; readonly bytes: Uint8Array; readonly truncated: boolean }
  | {
      readonly ok: false
      readonly reason:
        | 'invalid-url'
        | 'network-blocked'
        | 'redirect-blocked'
        | 'timeout'
        | 'aborted'
        | 'http-error'
        | 'network-error'
      readonly status?: number
      readonly error: string
    }

const DEFAULT_MAX_RESPONSE_BYTES = 2 * 1024 * 1024
const DEFAULT_TIMEOUT_MS = 30_000

function normalizeTimeoutMs(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_TIMEOUT_MS
  return Math.max(1, Math.trunc(value))
}

/** `readCappedBytes` 对 NaN/Infinity 永不截断，故与超时同口径先归一。 */
function normalizeMaxResponseBytes(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return DEFAULT_MAX_RESPONSE_BYTES
  return Math.max(0, Math.trunc(value))
}

function describeError(error: unknown): string {
  if (error instanceof Error) return error.message || error.name
  return String(error)
}

/** `maskUrl` 只脱敏可解析的 URL，畸形地址原样返回；回显前必须先剥掉 `//user:pass@`。 */
function withoutUserInfo(raw: string): string {
  return raw.replace(/\/\/[^/\s]*@/u, '//')
}

/** 取消响应体（错误/重定向分支绝不读取正文；取消失败不影响已确定的错误结果）。 */
async function cancelBody(response: Response): Promise<void> {
  try {
    await response.body?.cancel()
  } catch {
    // ignore
  }
}

/** 传输层异常归因：调用方取消优先于超时，二者皆否为普通网络错误。 */
function abortReason(
  callerSignal: AbortSignal | undefined,
  timeoutSignal: AbortSignal,
): 'aborted' | 'timeout' | null {
  if (callerSignal?.aborted === true) return 'aborted'
  if (timeoutSignal.aborted) return 'timeout'
  return null
}

/** 取消/超时分支的收敛结果；非取消类异常返回 null 交由调用点归为 network-error。 */
function abortResult(
  callerSignal: AbortSignal | undefined,
  timeoutSignal: AbortSignal,
  host: string,
  timeoutMs: number,
): KnowledgeHttpFetchResult | null {
  const aborted = abortReason(callerSignal, timeoutSignal)
  if (aborted === null) return null
  if (aborted === 'aborted') {
    return { ok: false, reason: 'aborted', error: maskSecrets(`请求 ${host} 已取消`) }
  }
  return { ok: false, reason: 'timeout', error: maskSecrets(`请求 ${host} 超时（${timeoutMs} ms）`) }
}

export async function knowledgeHttpFetch(opts: KnowledgeHttpFetchOptions): Promise<KnowledgeHttpFetchResult> {
  let url: URL
  try {
    url = new URL(opts.url)
  } catch {
    return { ok: false, reason: 'invalid-url', error: maskSecrets(`无效的请求地址：${withoutUserInfo(opts.url) || '(空)'}`) }
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return {
      ok: false,
      reason: 'invalid-url',
      error: maskSecrets(`不支持的协议（仅允许 http/https）：${url.protocol}`),
    }
  }
  // 传 origin 而非原始 URL：门禁只读 hostname（判定等价），同时剥掉内嵌凭据与查询串。
  // 残留（裁定项见评审 §10.8 R-4）：maskSecrets 的 WEB_URL 仍会把尾随中文吞进 URL，
  // 默认端口端点的主机名被 punycode 化并截断句子；属共享 mask-secrets.ts 的既有缺陷。
  const blocked = workNetworkGateError({ allowNetwork: opts.allowNetwork, baseUrl: url.origin })
  if (blocked !== null) {
    return { ok: false, reason: 'network-blocked', error: maskSecrets(blocked) }
  }

  const timeoutMs = normalizeTimeoutMs(opts.timeoutMs)
  const timeoutSignal = AbortSignal.timeout(timeoutMs)
  const callerSignal = opts.signal
  const signal = callerSignal === undefined ? timeoutSignal : AbortSignal.any([timeoutSignal, callerSignal])
  const init: RequestInit = { method: opts.method ?? 'GET', redirect: 'manual', signal }
  if (opts.headers !== undefined) init.headers = opts.headers
  if (opts.body !== undefined) init.body = opts.body

  const fetchImpl = opts.fetchImpl ?? fetch
  let response: Response
  try {
    response = await fetchImpl(opts.url, init)
  } catch (error: unknown) {
    const cancelled = abortResult(callerSignal, timeoutSignal, url.host, timeoutMs)
    if (cancelled !== null) return cancelled
    return { ok: false, reason: 'network-error', error: maskSecrets(`请求 ${url.host} 失败：${describeError(error)}`) }
  }

  if (response.status >= 300 && response.status < 400) {
    await cancelBody(response)
    return {
      ok: false,
      reason: 'redirect-blocked',
      status: response.status,
      error: maskSecrets(`检测到重定向（HTTP ${response.status}），已阻止跟随：${url.host}`),
    }
  }
  if (!response.ok) {
    await cancelBody(response) // 绝不读取错误响应体正文
    return {
      ok: false,
      reason: 'http-error',
      status: response.status,
      // 只含 HTTP 状态与端点主机，绝不携带响应体/状态文案。
      error: maskSecrets(`上游返回 HTTP ${response.status}：${url.host}`),
    }
  }

  try {
    const capped = await readCappedBytes(response.body, normalizeMaxResponseBytes(opts.maxResponseBytes))
    return { ok: true, status: response.status, bytes: capped.bytes, truncated: capped.truncated }
  } catch (error: unknown) {
    const cancelled = abortResult(callerSignal, timeoutSignal, url.host, timeoutMs)
    if (cancelled !== null) return cancelled
    return {
      ok: false,
      reason: 'network-error',
      error: maskSecrets(`读取 ${url.host} 响应失败：${describeError(error)}`),
    }
  }
}
