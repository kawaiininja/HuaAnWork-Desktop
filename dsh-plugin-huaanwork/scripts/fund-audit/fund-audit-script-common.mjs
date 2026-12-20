// Shared runtime for standalone fund audit automation scripts.
// Envelope unwrapping, redaction, the 20s AbortController timeout, and the
// 24,576-byte limit intentionally mirror bridge-core.mjs without importing it
// (the bridge core lives inside the sandboxed agent packages).
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import dns from 'node:dns'
import https from 'node:https'
import { BlockList, isIP } from 'node:net'
import { fileURLToPath } from 'node:url'

export const AUTOMATION_TIMEOUT_MS = 20000
export const MAX_RESPONSE_BYTES = 24576
export const MAX_OUTPUT_BYTES = 24576
export const INTEGRATION_PREFIX = '/api/v1/integration/'

const CLIENT_FILE = 'fund-audit-client.json'
const STATUS_LINE = '正在请求基金审核服务…'
const TRUNCATION_SUFFIX = '\n…（输出已截断）'
const REINIT = '请重新运行 init-fund-audit-client.mjs 初始化'
const MSG_REDIRECT = '服务端返回重定向响应，已拒绝跟随'
const MSG_TOO_LARGE = '响应体超过 24576 字节上限，请使用分页或缩小请求范围'
const UNTRUSTED_MESSAGE = '目标域名未解析到受信内网地址'
const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url))

const LAN = new BlockList()
for (const [net, bits] of [['127.0.0.0', 8], ['10.0.0.0', 8], ['172.16.0.0', 12], ['192.168.0.0', 16], ['169.254.0.0', 16]]) {
  LAN.addSubnet(net, bits, 'ipv4')
}
for (const [net, bits] of [['fe80::', 10], ['fc00::', 7]]) {
  LAN.addSubnet(net, bits, 'ipv6')
}
LAN.addAddress('::1', 'ipv6')

function hostnameOf(value) {
  const url = value instanceof URL ? value : new URL(String(value))
  const host = url.hostname.toLowerCase()
  return host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host
}

function mappedIpv4(host) {
  const dotted = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(host)
  if (dotted) return dotted[1]
  const hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(host)
  if (!hex) return null
  const hi = parseInt(hex[1], 16)
  const lo = parseInt(hex[2], 16)
  return [hi >> 8, hi & 255, lo >> 8, lo & 255].join('.')
}

export function isLanAddress(address) {
  if (typeof address !== 'string') return false
  let ip = address.trim().toLowerCase()
  if (ip.startsWith('[') && ip.endsWith(']')) ip = ip.slice(1, -1)
  const zone = ip.indexOf('%')
  if (zone !== -1) ip = ip.slice(0, zone)
  ip = mappedIpv4(ip) ?? ip
  const family = isIP(ip)
  return family === 4 ? LAN.check(ip, 'ipv4') : family === 6 ? LAN.check(ip, 'ipv6') : false
}

export function isDefaultLanUrl(url) {
  let parsed
  try {
    parsed = url instanceof URL ? url : new URL(String(url))
  } catch {
    return false
  }
  const host = hostnameOf(parsed)
  if (!host) return false
  return (host.length > 6 && host.endsWith('.local')) || isLanAddress(host)
}

const secrets = new Set()
const profileDirs = new Set()

function addSecret(value) {
  if (typeof value === 'string' && value.length >= 4) secrets.add(value)
}

function addProfileDir(value) {
  if (typeof value === 'string' && value.length > 1) profileDirs.add(value)
}

function scrub(text, extra) {
  let out = typeof text === 'string' ? text : ''
  const list = [...secrets]
  const dirs = [...profileDirs]
  if (typeof extra === 'string') list.push(extra)
  else if (Array.isArray(extra)) {
    for (const x of extra) if (typeof x === 'string') list.push(x)
  } else if (extra && typeof extra === 'object') {
    if (typeof extra.apiKey === 'string') list.push(extra.apiKey)
    if (typeof extra.profileDir === 'string') dirs.push(extra.profileDir)
  }
  for (const value of [...new Set(list)].sort((a, b) => b.length - a.length)) {
    if (value) out = out.split(value).join('***')
  }
  for (const value of dirs) {
    if (typeof value === 'string' && value.length > 1) out = out.split(value).join('***')
  }
  return out
    .replace(/haw_ak_[A-Za-z0-9_-]+/g, '***')
    .replace(/authorization\s*[:=]\s*["']?(?:bearer\s+)?[^\s"',;}]+["']?/gi, 'Authorization: ***')
    .replace(/bearer\s+[^\s"',;}]+/gi, 'Bearer ***')
    .replace(/[\w:./\\~-]*fund-audit-(?:client|reviewer)\.json/gi, '***')
}

export function safeError(error, extra) {
  let text = ''
  if (typeof error === 'string') text = error
  else if (error && typeof error === 'object') {
    if (typeof error.message === 'string' && error.message) text = error.message
    else if (typeof error.error === 'string' && error.error) text = error.error
  } else if (error !== undefined && error !== null) text = String(error)
  text = scrub(text, extra)
  return text || '未知错误'
}

function scriptError(code, message) {
  const error = new Error(message)
  error.code = code
  error.error = message
  return error
}

const configError = message => scriptError('CONFIG_INVALID', safeError(message))
const untrustedError = () => scriptError('UNTRUSTED_TARGET', UNTRUSTED_MESSAGE)

function pinnedLookup(hostname, options, callback) {
  dns.lookup(hostname, { all: true, verbatim: true }, (error, addresses) => {
    if (error) return callback(error)
    if (!addresses || !addresses.length || addresses.some(item => !isLanAddress(item.address))) {
      return callback(untrustedError())
    }
    const selected = addresses[0]
    if (options && options.all) {
      return callback(null, [{ address: selected.address, family: selected.family }])
    }
    return callback(null, selected.address, selected.family)
  })
}

export function assertAllowedTargetUrl(url, allowLanHostname = false) {
  let parsed
  try {
    parsed = url instanceof URL ? url : new URL(String(url))
  } catch {
    throw configError('apiBaseUrl 不是有效的 URL')
  }
  const hostname = hostnameOf(parsed)
  if (!hostname) throw untrustedError()
  const mapped = mappedIpv4(hostname)
  const literalIp = isIP(mapped ?? hostname) !== 0 ? (mapped ?? hostname) : null
  const lanDefault = isDefaultLanUrl(parsed)
  if (literalIp) {
    if (!lanDefault) throw untrustedError()
    return { connectHost: literalIp, servername: undefined, lookup: undefined }
  }
  if ((lanDefault && hostname.endsWith('.local')) || (!lanDefault && allowLanHostname === true)) {
    return { connectHost: hostname, servername: hostname, lookup: pinnedLookup }
  }
  throw untrustedError()
}

function sanitizeThrown(error) {
  const code = error && typeof error === 'object' && typeof error.code === 'string' && error.code
    ? scrub(error.code)
    : 'AUTOMATION_ERROR'
  return scriptError(code, safeError(error))
}

function defaultProfileDir() {
  const home = process.platform === 'win32'
    ? (process.env.USERPROFILE || os.homedir())
    : os.homedir()
  return path.join(home, '.huaanwork', 'profiles', 'desktop')
}

export function resolveConfigPath(options = {}) {
  const env = options.env ?? process.env
  const scriptDir = options.scriptDir ?? MODULE_DIR
  const configured = env.FUND_AUDIT_CLIENT_CONFIG
  if (typeof configured === 'string' && configured.trim()) {
    const resolved = path.resolve(configured.trim())
    addProfileDir(path.dirname(resolved))
    return resolved
  }
  const rootFile = path.join(scriptDir, '.profile-root')
  let rootText = null
  try {
    rootText = fs.readFileSync(rootFile, 'utf8')
  } catch (error) {
    if (!error || error.code !== 'ENOENT') throw configError(`无法读取脚本目录定位文件，${REINIT}`)
  }
  let profileDir
  if (rootText !== null) {
    const trimmed = rootText.trim()
    if (!trimmed) throw configError(`脚本目录定位文件为空，${REINIT}`)
    profileDir = path.resolve(trimmed)
  } else {
    profileDir = defaultProfileDir()
  }
  addProfileDir(profileDir)
  return path.join(profileDir, CLIENT_FILE)
}

function normalizeConfig(raw, meta = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw configError(`凭证配置格式无效，${REINIT}`)
  const profileDir = typeof meta.profileDir === 'string' ? meta.profileDir : (typeof raw.profileDir === 'string' ? raw.profileDir : null)
  if (profileDir) addProfileDir(profileDir)
  if (typeof raw.apiKey === 'string') addSecret(raw.apiKey.trim())
  if (typeof raw.apiBaseUrl !== 'string' || !raw.apiBaseUrl.trim()) throw configError('缺少有效的 apiBaseUrl 配置')
  const baseText = raw.apiBaseUrl.trim()
  let base
  try {
    base = new URL(baseText)
  } catch {
    throw configError('apiBaseUrl 不是有效的 URL')
  }
  if (base.protocol !== 'https:') throw configError('apiBaseUrl 必须使用 HTTPS 协议')
  if (base.username || base.password) throw configError('apiBaseUrl 不得包含凭据')
  if (base.pathname !== '/' || base.search || base.hash || /[?#]/.test(baseText)) throw configError('apiBaseUrl 必须为纯 origin')
  let webBaseUrl = null
  if (typeof raw.webBaseUrl === 'string' && raw.webBaseUrl.trim()) webBaseUrl = raw.webBaseUrl.trim()
  if (typeof raw.apiKey !== 'string' || !raw.apiKey.trim() || /\s/.test(raw.apiKey.trim())) throw configError('凭证配置缺少有效的 apiKey')
  const apiKey = raw.apiKey.trim()
  addSecret(apiKey)
  const timeoutMs = raw.timeoutMs === undefined ? 30000 : raw.timeoutMs
  if (typeof timeoutMs !== 'number' || !Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 45000) {
    throw configError('timeoutMs 必须为 1000–45000 之间的整数')
  }
  const allowSelfSignedTls = raw.allowSelfSignedTls === undefined ? false : raw.allowSelfSignedTls
  if (typeof allowSelfSignedTls !== 'boolean') throw configError('allowSelfSignedTls 必须为布尔值')
  const allowLanHostname = raw.allowLanHostname === undefined ? false : raw.allowLanHostname
  if (typeof allowLanHostname !== 'boolean') throw configError('allowLanHostname 必须为布尔值')
  return { apiBaseUrl: base.origin, webBaseUrl, apiKey, timeoutMs, allowSelfSignedTls, allowLanHostname }
}

export function loadAutomationConfig(options = {}) {
  if (options.config !== undefined) return normalizeConfig(options.config, options.context ?? {})
  const filePath = resolveConfigPath(options)
  addProfileDir(path.dirname(filePath))
  let info
  try {
    info = fs.statSync(filePath)
  } catch (error) {
    if (error && error.code === 'ENOENT') throw configError(`未找到基金审核凭证配置，请先在沙箱外运行 init-fund-audit-client.mjs 完成初始化`)
    throw configError(`无法读取凭证配置，${REINIT}`)
  }
  if (!info.isFile()) throw configError('凭证配置不是普通文件')
  if (process.platform !== 'win32' && (info.mode & 0o077) !== 0) throw configError('凭证配置权限过宽（须为 0600）')
  let text
  try {
    text = fs.readFileSync(filePath, 'utf8')
  } catch {
    throw configError(`无法读取凭证配置，${REINIT}`)
  }
  let raw
  try {
    raw = JSON.parse(text)
  } catch {
    throw configError(`凭证配置不是有效的 JSON，${REINIT}`)
  }
  return normalizeConfig(raw, { profileDir: path.dirname(filePath) })
}

function decodeEnvelope(rawBody, status) {
  let parsed
  try {
    parsed = JSON.parse(rawBody)
  } catch {
    if (status < 200 || status >= 300) throw scriptError(`HTTP_${status}`, `服务端返回 HTTP ${status}`)
    throw scriptError('INVALID_RESPONSE', '服务端响应不是有效的 JSON')
  }
  if (parsed && typeof parsed === 'object' && parsed.ok === false) {
    const code = typeof parsed.code === 'string' && parsed.code.trim() ? parsed.code.trim() : `HTTP_${status}`
    const message = typeof parsed.error === 'string' && parsed.error.trim() ? parsed.error.trim() : `服务端返回错误（HTTP ${status}）`
    throw scriptError(code, message)
  }
  if (status < 200 || status >= 300) throw scriptError(`HTTP_${status}`, `服务端返回 HTTP ${status}`)
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || parsed.ok !== true || !Object.hasOwn(parsed, 'result')) {
    throw scriptError('INVALID_RESPONSE', '服务端响应包络格式无效')
  }
  return parsed.result
}

function wrapRequestError(error) {
  const code = error && typeof error === 'object' && typeof error.code === 'string' && error.code ? error.code : 'REQUEST_FAILED'
  if (code === 'UNTRUSTED_TARGET' || (error && error.message === UNTRUSTED_MESSAGE)) {
    return scriptError('UNTRUSTED_TARGET', UNTRUSTED_MESSAGE)
  }
  if (code === 'REQUEST_TIMEOUT' || code === 'REDIRECT_REJECTED' || code === 'RESPONSE_TOO_LARGE') {
    return scriptError(code, safeError(error))
  }
  return scriptError(code, `无法连接基金审核服务：${safeError(error)}`)
}

function performRequest(url, config, target) {
  return new Promise((resolve, reject) => {
    const controller = new AbortController()
    let settled = false
    let request
    const timeoutError = () => scriptError('REQUEST_TIMEOUT', `请求超时（超过 ${AUTOMATION_TIMEOUT_MS}ms），请检查基金审核服务是否可达`)
    const finish = (fn, value) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      fn(value)
    }
    const timer = setTimeout(() => {
      controller.abort()
      if (request && typeof request.destroy === 'function') request.destroy()
      finish(reject, timeoutError())
    }, AUTOMATION_TIMEOUT_MS)
    const headers = {
      Accept: 'application/json',
      Authorization: `Bearer ${config.apiKey}`,
      Host: url.host,
    }
    const requestOptions = {
      protocol: url.protocol,
      hostname: target.connectHost,
      port: url.port ? Number(url.port) : 443,
      path: url.pathname + url.search,
      method: 'GET',
      headers,
      signal: controller.signal,
      rejectUnauthorized: !config.allowSelfSignedTls,
      autoSelectFamily: false,
    }
    if (target.servername) requestOptions.servername = target.servername
    if (target.lookup) requestOptions.lookup = target.lookup
    try {
      request = https.request(requestOptions, response => {
        const status = typeof response.statusCode === 'number' ? response.statusCode : 0
        if (status >= 300 && status < 400) {
          response.resume()
          response.destroy()
          request.destroy()
          return finish(reject, scriptError('REDIRECT_REJECTED', MSG_REDIRECT))
        }
        const chunks = []
        let total = 0
        response.on('data', chunk => {
          if (settled) return
          const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), 'utf8')
          total += buffer.length
          if (total > MAX_RESPONSE_BYTES) {
            response.destroy()
            request.destroy()
            return finish(reject, scriptError('RESPONSE_TOO_LARGE', MSG_TOO_LARGE))
          }
          chunks.push(buffer)
        })
        response.on('end', () => {
          if (settled) return
          try {
            finish(resolve, decodeEnvelope(Buffer.concat(chunks).toString('utf8'), status))
          } catch (error) {
            finish(reject, error)
          }
        })
        response.on('error', error => finish(reject, wrapRequestError(error)))
      })
    } catch (error) {
      return finish(reject, wrapRequestError(error))
    }
    request.on('error', error => {
      if (controller.signal.aborted) {
        finish(reject, timeoutError())
        return
      }
      finish(reject, wrapRequestError(error))
    })
    request.end()
  })
}

export async function getJson(routePath, options = {}) {
  try {
    if (typeof routePath !== 'string' || !routePath.startsWith(INTEGRATION_PREFIX) || /[\r\n]/.test(routePath)) {
      throw scriptError('INVALID_ROUTE', '集成请求路径无效')
    }
    const config = options.config !== undefined
      ? normalizeConfig(options.config, options.context ?? {})
      : loadAutomationConfig(options)
    const base = new URL(config.apiBaseUrl)
    const url = new URL(routePath, base)
    if (url.origin !== base.origin || !url.pathname.startsWith(INTEGRATION_PREFIX)) {
      throw scriptError('INVALID_ROUTE', '集成请求路径无效')
    }
    const target = assertAllowedTargetUrl(url, config.allowLanHostname)
    return await performRequest(url, config, target)
  } catch (error) {
    throw sanitizeThrown(error)
  }
}

function inlineValue(value) {
  if (value === null) return 'null'
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return String(value)
  return JSON.stringify(value)
}

export function renderDailyBrief(result) {
  if (!result || typeof result !== 'object' || Array.isArray(result)) {
    throw scriptError('INVALID_RESPONSE', '每日简报响应格式无效')
  }
  const lines = ['披露期每日审核简报']
  const handled = new Set()
  if (Object.hasOwn(result, 'generated_at')) {
    handled.add('generated_at')
    lines.push(`生成时间：${inlineValue(result.generated_at)}`)
  }
  const window = result.disclosure_window
  if (window && typeof window === 'object' && !Array.isArray(window)) {
    handled.add('disclosure_window')
    if (window.in_window === true) {
      lines.push('披露窗口：当前处于披露窗口内')
      if (window.progress_pct !== undefined) lines.push(`披露进度：${inlineValue(window.progress_pct)}%`)
      if (window.workdays_elapsed !== undefined || window.workdays_total !== undefined) {
        lines.push(`工作日进度：${inlineValue(window.workdays_elapsed)}/${inlineValue(window.workdays_total)}`)
      }
    } else if (window.in_window === false) {
      lines.push('披露窗口：当前不在披露窗口')
    } else {
      lines.push(`披露窗口：${JSON.stringify(window)}`)
    }
    if (window.window_start !== undefined || window.window_end !== undefined) {
      lines.push(`披露窗口起止：${inlineValue(window.window_start)} ~ ${inlineValue(window.window_end)}`)
    }
    const known = new Set(['in_window', 'progress_pct', 'workdays_elapsed', 'workdays_total', 'window_start', 'window_end'])
    const extra = Object.entries(window).filter(([key]) => !known.has(key))
    if (extra.length > 0) {
      lines.push(`披露窗口补充：${extra.map(([key, value]) => `${key}=${inlineValue(value)}`).join('；')}`)
    }
  } else if (window !== undefined) {
    handled.add('disclosure_window')
    lines.push(`披露窗口：${JSON.stringify(window)}`)
  }
  for (const [key, label] of [
    ['recent_audit_quality', '近 3 工作日审核质量'],
    ['high_risk_pending', '高危待处理 Top 10'],
    ['scanner', '扫描器状态'],
  ]) {
    if (!Object.hasOwn(result, key)) continue
    handled.add(key)
    const value = result[key]
    if (key === 'high_risk_pending' && Array.isArray(value) && value.length === 0) {
      lines.push(`${label}：无`)
      continue
    }
    lines.push(`${label}：`)
    lines.push(JSON.stringify(value, null, 2))
  }
  if (Object.hasOwn(result, 'truncated')) {
    handled.add('truncated')
    if (result.truncated === true) {
      lines.push('提示：高危待处理 Top 列表已被服务端按 24 KiB 守卫缩减（仅保留部分条目）')
    }
  }
  for (const [key, value] of Object.entries(result)) {
    if (handled.has(key)) continue
    lines.push(`${key}：${typeof value === 'string' ? value : JSON.stringify(value)}`)
  }
  return lines.join('\n')
}

export function printStatus() {
  process.stdout.write(`${STATUS_LINE}\n`)
}

export function clipUtf8TailSafe(text, maxBytes = MAX_OUTPUT_BYTES) {
  const input = typeof text === 'string' ? text : String(text ?? '')
  if (!Number.isFinite(maxBytes) || maxBytes <= 0) return ''
  if (Buffer.byteLength(input, 'utf8') <= maxBytes) return input
  const suffixBytes = Buffer.byteLength(TRUNCATION_SUFFIX, 'utf8')
  if (suffixBytes >= maxBytes) return ''
  const budget = maxBytes - suffixBytes
  let used = 0
  let out = ''
  for (const char of input) {
    const bytes = Buffer.byteLength(char, 'utf8')
    if (used + bytes > budget) break
    out += char
    used += bytes
  }
  return out + TRUNCATION_SUFFIX
}

export function writeOutput(text) {
  const content = typeof text === 'string' ? text : String(text ?? '')
  const withNewline = content.endsWith('\n') ? content : `${content}\n`
  const budget = MAX_OUTPUT_BYTES - Buffer.byteLength(`${STATUS_LINE}\n`, 'utf8')
  process.stdout.write(clipUtf8TailSafe(withNewline, budget))
}

export function describeError(error) {
  const code = error && typeof error === 'object' && typeof error.code === 'string' && error.code
    ? scrub(error.code)
    : ''
  return `${code ? `（${code}）` : ''}${safeError(error)}`
}
