/**
 * OS 语义事件脱敏与限流聚合器（纯逻辑，零 `'electron'` / 零原生钩子依赖）。
 *
 * 职责：
 * - 只放行冻结的四类语义原语动作（快捷键/指针/打字突发/`app:<id>`/`os:shortcut:<norm>`），
 *   并重新构造仅含白名单字段的事件对象，剥除任何夹带的明文按键、剪贴板或坐标字段；
 * - 捕获侧硬黑名单（密码管理器、登录锁屏/UAC/凭据代理、无痕/凭据/支付标题、HuaAnWork 自窗与自身 PID）；
 * - 窗口标题 `maskSecrets` 脱敏 + 空白归一 + ≤ 128 Unicode code points 截断；
 * - 每批 ≤ 64 事件、相邻批次发送间隔 ≥ 500 ms 聚合。
 */

import { randomUUID } from 'node:crypto'
import { maskSecrets } from '../mask-secrets.ts'
import type { OsActivityBatch, OsActivityEvent } from '../huaanwork-host/skill-discovery/types.ts'
import { deriveOsAppId, normalizeOsAppName } from './app-id.ts'

export const MAX_WINDOW_TITLE_CODE_POINTS = 128
export const DEFAULT_FLUSH_INTERVAL_MS = 500
export const DEFAULT_MAX_BATCH_SIZE = 64

export const SENSITIVE_APP_NAMES: ReadonlySet<string> = new Set([
  '1password',
  'bitwarden',
  'keepass',
  'keepassxc',
  'keychain access',
  'passwords',
  'lastpass',
  'dashlane',
  'enpass',
  'keeper',
  'nordpass',
  'roboform',
  'loginwindow',
  'securityagent',
  'credentialuibroker',
  'consent',
  'consent.exe',
  'lockapp',
  'logonui',
  'huaanwork',
  // 简/繁中文系统敏感应用（macOS 密码/钥匙串、Windows 凭据管理器）。
  '密码',
  '密碼',
  '钥匙串访问',
  '鑰匙圈存取',
  '凭据管理器',
  '認證管理員',
])

/**
 * 品牌唯一词干密码管理器家族：按前缀匹配全部显示名、ASCII slug 及无空格进程名变体
 * （如 `1Password 7`、`1password-7`、`Bitwarden Desktop`、`KeePassXC Password Safe`、
 * `LastPass Helper`、`Dashlane Helper`、`NordPass Desktop`、`RoboFormTaskBarIcon`）。
 */
const UNIQUE_PASSWORD_MANAGER_PREFIXES: readonly string[] = [
  '1password',
  'bitwarden',
  'keepass',
  'lastpass',
  'dashlane',
  'nordpass',
  'roboform',
]

/**
 * 较短或可能与普通词前缀重叠的密码管理器词干（`keeper` / `enpass`）：
 * 仅匹配分隔符（空格/`-`/`_`/`.`）或明确密码管理器/进程后缀，避免误伤 `Enpassant`、`KeeperRL` 等无关应用。
 */
const QUALIFIED_PASSWORD_MANAGER_RE =
  /^(?:keeper|enpass)(?:[\s._-]|(?:password|vault|desktop|helper|fill|security|commander|manager|agent|broker|service|cli|\d))/u

/**
 * 捕获侧敏感应用名判定（sanitizer.push、worker 起点快照与 CG 回退高层 owner 共用口径）：
 * 仍按**原始规范化显示名**匹配，绝不按派生 `app-<12hex>`（派生 id 不可逆）。
 * 空名不在此判定为敏感（由调用方按各自语义拒绝/跳过）。
 */
export function isSensitiveOsAppName(rawAppName: string): boolean {
  const normApp = normalizeOsAppName(rawAppName)
  if (normApp.length === 0) return false
  if (SENSITIVE_APP_NAMES.has(normApp) || normApp.includes('huaanwork')) return true
  if (UNIQUE_PASSWORD_MANAGER_PREFIXES.some(prefix => normApp.startsWith(prefix))) return true
  return QUALIFIED_PASSWORD_MANAGER_RE.test(normApp)
}

export const SENSITIVE_TITLE_RE =
  /inprivate|incognito|private\s+browsing|—\s*private\b|无痕|無痕|隐私|隱私|password|vault|keychain|payment|checkout|信用卡|银行卡|銀行卡|支付密码|支付密碼/iu

const KNOWN_SEMANTIC_ACTIONS: ReadonlySet<string> = new Set([
  'os:copy',
  'os:paste',
  'os:save',
  'os:find',
  'os:switch-app',
  'os:typing-burst:short',
  'os:typing-burst:medium',
  'os:typing-burst:long',
  'os:click',
  'os:dblclick',
  'os:rclick',
  'os:drag',
  'os:scroll',
])

export type OsSanitizerOptions = {
  selfPid: number
  onBatch: (batch: OsActivityBatch) => void
  now?: () => number
  flushIntervalMs?: number
  maxBatchSize?: number
}

export type OsSanitizer = {
  push(event: OsActivityEvent & { pid?: number }): boolean
  flush(): void
  dispose(): void
}

function sanitizeTitle(title: string): string {
  const masked = maskSecrets(title).replace(/\s+/g, ' ').trim()
  const chars = [...masked]
  return chars.length > MAX_WINDOW_TITLE_CODE_POINTS
    ? chars.slice(0, MAX_WINDOW_TITLE_CODE_POINTS).join('')
    : masked
}

function isAllowedAction(action: unknown): action is OsActivityEvent['action'] {
  if (typeof action !== 'string') return false
  if (KNOWN_SEMANTIC_ACTIONS.has(action)) return true
  if (/^os:shortcut:(?:mod\+)?[a-z0-9]+(?:\+[a-z0-9]+)*$/u.test(action)) return true
  return /^app:[a-z0-9._-]{1,64}$/u.test(action)
}

export function createOsSanitizer(options: OsSanitizerOptions): OsSanitizer {
  const now = options.now ?? (() => Date.now())
  const flushIntervalMs = options.flushIntervalMs ?? DEFAULT_FLUSH_INTERVAL_MS
  const maxBatchSize = Math.max(1, options.maxBatchSize ?? DEFAULT_MAX_BATCH_SIZE)
  let buffer: OsActivityEvent[] = []
  let timer: ReturnType<typeof setTimeout> | undefined
  let lastSentAt: number | undefined
  let firstBufferedAt: number | undefined
  let disposed = false

  const clearTimer = (): void => {
    if (timer) {
      clearTimeout(timer)
      timer = undefined
    }
  }

  const scheduleFlush = (): void => {
    if (timer || disposed || buffer.length === 0) return
    const base = lastSentAt ?? firstBufferedAt ?? now()
    const waitMs = Math.max(0, flushIntervalMs - (now() - base))
    timer = setTimeout(() => {
      timer = undefined
      emitBatch()
    }, waitMs)
    timer.unref?.()
  }

  const emitBatch = (): void => {
    clearTimer()
    if (buffer.length === 0) return
    const events = buffer.splice(0, maxBatchSize)
    lastSentAt = now()
    if (buffer.length === 0) firstBufferedAt = undefined
    options.onBatch({
      batchId: randomUUID(),
      sentAt: lastSentAt,
      events,
    })
    if (buffer.length > 0 && !disposed) scheduleFlush()
  }

  return {
    push(event) {
      if (disposed) return false
      if (!event || typeof event !== 'object') return false
      if (typeof event.appId !== 'string' || typeof event.windowTitle !== 'string') return false
      if (event.pid !== undefined && event.pid === options.selfPid) return false
      if (!isAllowedAction(event.action)) return false

      const normApp = normalizeOsAppName(event.appId)
      if (!normApp || isSensitiveOsAppName(event.appId)) return false
      if (SENSITIVE_TITLE_RE.test(event.windowTitle)) return false
      // 与 worker 的 app:<id> 动作共用同一派生：本地化/非 ASCII 应用名得到稳定 `app-<hash>`，
      // 绝不再折叠为通用 `app`。黑名单仍按原始规范化名称（normApp）匹配，语义不变。
      const appId = deriveOsAppId(event.appId)
      if (!appId) return false

      const sanitized: OsActivityEvent = {
        timestamp: Number.isFinite(event.timestamp) ? event.timestamp : now(),
        appId,
        windowTitle: sanitizeTitle(event.windowTitle),
        action: event.action,
        ...(typeof event.durationMs === 'number' && Number.isFinite(event.durationMs)
          ? { durationMs: Math.max(0, event.durationMs) }
          : {}),
      }
      if (buffer.length === 0) firstBufferedAt = now()
      buffer.push(sanitized)
      if (buffer.length >= maxBatchSize && (lastSentAt === undefined || now() - lastSentAt >= flushIntervalMs)) {
        emitBatch()
      } else {
        scheduleFlush()
      }
      return true
    },
    flush() {
      emitBatch()
    },
    dispose() {
      disposed = true
      clearTimer()
      buffer = []
      firstBufferedAt = undefined
    },
  }
}
