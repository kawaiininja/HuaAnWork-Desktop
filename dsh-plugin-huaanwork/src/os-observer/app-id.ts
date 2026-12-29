/**
 * OS 观察应用标识派生（OS worker 与 sanitizer 共用，纯逻辑零原生依赖）。
 *
 * - 纯 ASCII 应用名沿用既有 slug 规则：小写、`.exe` 后缀去除、非 `[a-z0-9._-]` 折叠为 `-`
 *   （例如 `My Editor.exe` → `my-editor`、`CotEditor` → `coteditor`）；超过 64 字符的超长 slug
 *   改走下方稳定哈希，确保 `app:<id>` 动作始终落在 sanitizer 白名单长度内；
 * - 含非 ASCII 字符或 slug 为空的应用名（例如本地化中文应用名「文本编辑」）绝不回退为
 *   通用 `app` 或空 slug，而是以规范化 UTF-8 名称的稳定 SHA-256 前缀 `app-<12hex>` 作为
 *   ASCII 标识：同一应用在多次查询间稳定、不同本地化应用彼此区分、无需任何权限或平台调用；
 * - 空/纯空白名称返回空串，由 sanitizer 按既有语义拒绝。
 */

import { createHash } from 'node:crypto'

/**
 * 纯 ASCII slug 上限，与 sanitizer 的 `app:<id>` 动作白名单 `/^app:[a-z0-9._-]{1,64}$/u` 口径一致：
 * 超长 slug 改走稳定 `app-<12hex>`，避免 `app:` 动作被拒而 `os:` 动作仍入库的两面不一致。
 */
const MAX_ASCII_SLUG_LENGTH = 64

/** 应用名规范化：去空白、转小写并去除 Windows `.exe` 后缀。 */
export function normalizeOsAppName(raw: string): string {
  return raw.trim().toLowerCase().replace(/\.exe$/u, '')
}

/**
 * 把原始应用名派生为稳定、非空、ASCII 的 OS 事件 appId。
 * worker 的 `app:<id>` 动作与 sanitizer 落库的 `event.appId` 必须都调用本函数，避免分歧。
 */
export function deriveOsAppId(rawAppName: string): string {
  const normalized = normalizeOsAppName(rawAppName)
  if (normalized.length === 0) return ''
  const asciiSlug = normalized.replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '')
  const hasNonAscii = /[^\x00-\x7F]/u.test(normalized)
  if (!hasNonAscii && asciiSlug.length > 0 && asciiSlug.length <= MAX_ASCII_SLUG_LENGTH) return asciiSlug
  const hash = createHash('sha256').update(normalized, 'utf8').digest('hex').slice(0, 12)
  return `app-${hash}`
}
