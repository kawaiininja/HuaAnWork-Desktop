// Fund audit bridge core: exact anchor, split credentials, DNS-pinning HTTP.
// Zero third-party deps. Task 2 adds MCP schemas/routes on top of these exports.
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import http from 'node:http'
import https from 'node:https'
import dns from 'node:dns'
import { BlockList, isIP } from 'node:net'

export const PACKAGE_TOOLS = Object.freeze({
  'fund-recon': Object.freeze(['upload_and_audit','trigger_audit','get_audit_status','list_reports','get_report_summary','get_ufa_summary','query_audit_issues','get_evidence_pack']),
  'fund-compliance': Object.freeze(['get_sections_toc','get_sections_text','get_report_summary','query_audit_issues']),
  'fund-typo': Object.freeze(['get_sections_toc','get_sections_text']),
  'fund-reviewer': Object.freeze(['get_report_summary','get_sections_text','query_audit_issues','get_ufa_summary','write_external_issues']),
})

const CLIENT_FILE = 'fund-audit-client.json'
const REVIEWER_FILE = 'fund-audit-reviewer.json'
const ANCHOR_INVALID = '智能体包锚点无效，请重新安装基金审校包'
const SLUG_MISMATCH = '智能体包 slug 与基金审校包不匹配'
const UNTRUSTED_MESSAGE = '目标域名未解析到受信内网地址'
const REINIT = '请重新运行 init-fund-audit-client.mjs 初始化'
const MSG_REDIRECT = '服务端返回重定向响应，已拒绝跟随'
const MSG_TOO_LARGE = '响应体超过 24576 字节上限，请使用分页或缩小请求范围'
const PREFIX = '/api/v1/integration'
const MAX_WIRE = 24576

const LAN = new BlockList()
for (const [net, bits] of [['127.0.0.0',8],['10.0.0.0',8],['172.16.0.0',12],['192.168.0.0',16],['169.254.0.0',16]]) LAN.addSubnet(net, bits, 'ipv4')
for (const [net, bits] of [['fe80::',10],['fc00::',7]]) LAN.addSubnet(net, bits, 'ipv6')
LAN.addAddress('::1', 'ipv6')

function hostnameOf(value) {
  const url = value instanceof URL ? value : new URL(String(value))
  let host = url.hostname.toLowerCase()
  return host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host
}

function mappedIpv4(host) {
  const dotted = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(host)
  if (dotted) return dotted[1]
  const hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(host)
  if (!hex) return null
  const hi = parseInt(hex[1], 16), lo = parseInt(hex[2], 16)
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
  try { parsed = url instanceof URL ? url : new URL(String(url)) } catch { return false }
  const host = hostnameOf(parsed)
  if (!host) return false
  return host.endsWith('.local') || isLanAddress(host)
}

const secrets = new Set(), profileDirs = new Set()
function addSecret(v) { if (typeof v === 'string' && v.length >= 4) secrets.add(v) }
function addProfileDir(v) { if (typeof v === 'string' && v.length > 1) profileDirs.add(v) }

function collectExtra(extra, outSecrets, outDirs) {
  if (!extra) return
  if (typeof extra === 'string') { outSecrets.push(extra); return }
  if (Array.isArray(extra)) { for (const x of extra) if (typeof x === 'string') outSecrets.push(x); return }
  if (typeof extra === 'object') {
    if (typeof extra.apiKey === 'string') outSecrets.push(extra.apiKey)
    if (typeof extra.profileDir === 'string') outDirs.push(extra.profileDir)
    if (extra.secrets !== undefined) collectExtra(extra.secrets, outSecrets, outDirs)
  }
}

function scrub(text, extra) {
  let out = typeof text === 'string' ? text : ''
  const list = [...secrets], dirs = [...profileDirs]
  collectExtra(extra, list, dirs)
  for (const v of [...new Set(list)].sort((a, b) => b.length - a.length)) if (v) out = out.split(v).join('***')
  for (const v of dirs) if (typeof v === 'string' && v.length > 1) out = out.split(v).join('***')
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

function bridgeError(code, message) {
  const error = new Error(message)
  error.code = code
  error.error = message
  return error
}
const configError = message => bridgeError('CONFIG_INVALID', safeError(message))
const untrustedError = () => bridgeError('UNTRUSTED_TARGET', UNTRUSTED_MESSAGE)
function sanitizeThrown(error) {
  const code = error && typeof error === 'object' && typeof error.code === 'string' && error.code ? scrub(error.code) : 'BRIDGE_ERROR'
  return bridgeError(code, safeError(error))
}

export async function resolveBridgeContext(importMetaUrl) {
  const dirname = path.dirname(fileURLToPath(importMetaUrl))
  if (path.basename(dirname) !== 'mcp' || path.basename(path.dirname(dirname)) !== 'tools') throw new Error(ANCHOR_INVALID)
  const agentsDir = path.resolve(dirname, '../../..')
  if (path.basename(agentsDir) !== 'agents') throw new Error(ANCHOR_INVALID)
  let manifest
  try { manifest = JSON.parse(await fs.readFile(path.resolve(dirname, '../../agent.json'), 'utf8')) } catch { throw new Error(ANCHOR_INVALID) }
  if (!manifest || typeof manifest !== 'object' || typeof manifest.slug !== 'string') throw new Error(ANCHOR_INVALID)
  if (!PACKAGE_TOOLS[manifest.slug]) throw new Error(SLUG_MISMATCH)
  if (path.basename(path.resolve(dirname, '../..')) !== manifest.slug) throw new Error(ANCHOR_INVALID)
  const profileDir = path.resolve(dirname, '../../../..')
  addProfileDir(profileDir)
  return { slug: manifest.slug, profileDir, manifest }
}

function normalizeConfig(raw, meta = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw configError(`凭证配置格式无效，${REINIT}`)
  const profileDir = typeof meta.profileDir === 'string' ? meta.profileDir : (typeof raw.profileDir === 'string' ? raw.profileDir : null)
  if (profileDir) addProfileDir(profileDir)
  if (typeof raw.apiKey === 'string') addSecret(raw.apiKey.trim())
  if (typeof raw.apiBaseUrl !== 'string' || !raw.apiBaseUrl.trim()) throw configError('缺少有效的 apiBaseUrl 配置')
  const baseText = raw.apiBaseUrl.trim()
  let base
  try { base = new URL(baseText) } catch { throw configError('apiBaseUrl 不是有效的 URL') }
  if (base.protocol !== 'https:') throw configError('apiBaseUrl 必须使用 HTTPS 协议')
  if (base.username || base.password) throw configError('apiBaseUrl 不得包含凭据')
  if (base.pathname !== '/' || base.search || base.hash || /[?#]/.test(baseText)) throw configError('apiBaseUrl 必须为纯 origin')
  let webBaseUrl = null
  if (typeof raw.webBaseUrl === 'string' && raw.webBaseUrl.trim()) webBaseUrl = raw.webBaseUrl.trim()
  if (typeof raw.apiKey !== 'string' || !raw.apiKey.trim() || /\s/.test(raw.apiKey.trim())) throw configError('凭证配置缺少有效的 apiKey')
  const apiKey = raw.apiKey.trim()
  addSecret(apiKey)
  const timeoutMs = raw.timeoutMs === undefined ? 30000 : raw.timeoutMs
  if (typeof timeoutMs !== 'number' || !Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 45000) throw configError('timeoutMs 必须为 1000–45000 之间的整数')
  const allowSelfSignedTls = raw.allowSelfSignedTls === undefined ? false : raw.allowSelfSignedTls
  if (typeof allowSelfSignedTls !== 'boolean') throw configError('allowSelfSignedTls 必须为布尔值')
  const allowLanHostname = raw.allowLanHostname === undefined ? false : raw.allowLanHostname
  if (typeof allowLanHostname !== 'boolean') throw configError('allowLanHostname 必须为布尔值')
  return { apiBaseUrl: base.origin, webBaseUrl, apiKey, timeoutMs, allowSelfSignedTls, allowLanHostname }
}

async function readConfigFile(filePath) {
  let info
  try { info = await fs.stat(filePath) } catch (error) {
    if (error && error.code === 'ENOENT') return null
    throw configError(`无法读取凭证配置，${REINIT}`)
  }
  if (!info.isFile()) throw configError('凭证配置不是普通文件')
  if (process.platform !== 'win32' && (info.mode & 0o077) !== 0) throw configError('凭证配置权限过宽（须为 0600）')
  let text
  try { text = await fs.readFile(filePath, 'utf8') } catch { throw configError(`无法读取凭证配置，${REINIT}`) }
  try { return JSON.parse(text) } catch { throw configError(`凭证配置不是有效的 JSON，${REINIT}`) }
}

export async function loadBridgeConfig(context, slugOverride) {
  let ctx
  if (context === undefined || context === null) ctx = await resolveBridgeContext(import.meta.url)
  else if (typeof context === 'string') ctx = { profileDir: context, slug: slugOverride }
  else if (typeof context === 'object' && typeof context.profileDir === 'string') ctx = { profileDir: context.profileDir, slug: context.slug ?? slugOverride }
  else throw configError('凭证配置上下文无效')
  const profileDir = path.resolve(ctx.profileDir)
  addProfileDir(profileDir)
  for (const name of ctx.slug === 'fund-reviewer' ? [REVIEWER_FILE, CLIENT_FILE] : [CLIENT_FILE]) {
    const raw = await readConfigFile(path.join(profileDir, name))
    if (raw !== null) return normalizeConfig(raw, { profileDir, slug: ctx.slug })
  }
  throw configError('未找到基金审校凭证配置，请在沙箱外运行 init-fund-audit-client.mjs 完成初始化')
}

function pinnedLookup(hostname, options, callback) {
  dns.lookup(hostname, { all: true, verbatim: true }, (error, addresses) => {
    if (error) return callback(error)
    if (!addresses || !addresses.length || addresses.some(item => !isLanAddress(item.address))) return callback(untrustedError())
    const selected = addresses[0]
    return callback(null, selected.address, selected.family)
  })
}

function decodeEnvelope(rawBody, status) {
  let parsed
  try { parsed = JSON.parse(rawBody) } catch {
    if (status < 200 || status >= 300) throw bridgeError(`HTTP_${status}`, `服务端返回 HTTP ${status}`)
    throw bridgeError('INVALID_RESPONSE', '服务端响应不是有效的 JSON')
  }
  if (parsed && typeof parsed === 'object' && parsed.ok === false) {
    const code = typeof parsed.code === 'string' && parsed.code.trim() ? parsed.code.trim() : `HTTP_${status}`
    const message = typeof parsed.error === 'string' && parsed.error.trim() ? parsed.error.trim() : `服务端返回错误（HTTP ${status}）`
    throw bridgeError(code, message)
  }
  if (status < 200 || status >= 300) throw bridgeError(`HTTP_${status}`, `服务端返回 HTTP ${status}`)
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || parsed.ok !== true || !Object.hasOwn(parsed, 'result')) {
    throw bridgeError('INVALID_RESPONSE', '服务端响应包络格式无效')
  }
  return parsed.result
}

function consumeTransport(result) {
  if (!result || typeof result !== 'object' || typeof result.status !== 'number' || !Number.isFinite(result.status) || typeof result.body !== 'string') {
    throw bridgeError('INVALID_RESPONSE', '注入传输返回了无效响应')
  }
  if (result.status >= 300 && result.status < 400) throw bridgeError('REDIRECT_REJECTED', MSG_REDIRECT)
  if (Buffer.byteLength(result.body, 'utf8') > MAX_WIRE) throw bridgeError('RESPONSE_TOO_LARGE', MSG_TOO_LARGE)
  return decodeEnvelope(result.body, result.status)
}

let warnedSelfSigned = false
function wrapRequestError(error) {
  const code = error && typeof error === 'object' && typeof error.code === 'string' && error.code ? error.code : 'REQUEST_FAILED'
  if (code === 'UNTRUSTED_TARGET' || (error && error.message === UNTRUSTED_MESSAGE)) return bridgeError('UNTRUSTED_TARGET', UNTRUSTED_MESSAGE)
  if (code === 'REQUEST_TIMEOUT' || code === 'REDIRECT_REJECTED' || code === 'RESPONSE_TOO_LARGE') return bridgeError(code, safeError(error))
  return bridgeError(code, `无法连接基金审校服务：${safeError(error)}`)
}

function performRequest({ url, connectHost, servername, lookup, config, method, headers, body, timeoutMs }) {
  return new Promise((resolve, reject) => {
    const client = url.protocol === 'https:' ? https : http
    const options = {
      protocol: url.protocol, hostname: connectHost,
      port: url.port ? Number(url.port) : (url.protocol === 'https:' ? 443 : 80),
      path: url.pathname + url.search, method, headers, timeout: timeoutMs, autoSelectFamily: false,
    }
    if (servername) options.servername = servername
    if (lookup) options.lookup = lookup
    if (config.allowSelfSignedTls) {
      options.rejectUnauthorized = false
      if (!warnedSelfSigned) {
        warnedSelfSigned = true
        process.stderr.write('[fund-audit-bridge] 警告：allowSelfSignedTls 已开启，TLS 证书校验已关闭\n')
      }
    }
    let settled = false
    const finish = (fn, value) => { if (!settled) { settled = true; fn(value) } }
    let request
    try {
      request = client.request(options, response => {
        const status = typeof response.statusCode === 'number' ? response.statusCode : 0
        if (status >= 300 && status < 400) {
          response.resume(); response.destroy(); request.destroy()
          return finish(reject, bridgeError('REDIRECT_REJECTED', MSG_REDIRECT))
        }
        const chunks = []
        let total = 0
        response.on('data', chunk => {
          if (settled) return
          const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), 'utf8')
          total += buffer.length
          if (total > MAX_WIRE) {
            response.destroy(); request.destroy()
            return finish(reject, bridgeError('RESPONSE_TOO_LARGE', MSG_TOO_LARGE))
          }
          chunks.push(buffer)
        })
        response.on('end', () => {
          if (settled) return
          try { finish(resolve, decodeEnvelope(Buffer.concat(chunks).toString('utf8'), status)) }
          catch (error) { finish(reject, error) }
        })
        response.on('error', error => finish(reject, wrapRequestError(error)))
      })
    } catch (error) {
      return finish(reject, wrapRequestError(error))
    }
    request.on('timeout', () => {
      request.destroy()
      finish(reject, bridgeError('REQUEST_TIMEOUT', `请求超时（超过 ${timeoutMs}ms），请检查基金审校服务是否可达`))
    })
    request.on('error', error => finish(reject, wrapRequestError(error)))
    if (body !== undefined) request.write(body)
    request.end()
  })
}

// options.transport(url, init) replaces only the socket layer (function arg
// only; production never passes it). URL build, config validation, 3xx reject,
// safeError, 24576-byte cap, and envelope unwrap still run.
export async function requestIntegration(routePath, args, options = {}) {
  try {
    const opts = options && typeof options === 'object' ? options : {}
    if (typeof routePath !== 'string' || !routePath.startsWith('/') || /[\r\n]/.test(routePath)) throw bridgeError('INVALID_ROUTE', '集成请求路径无效')
    const config = opts.config !== undefined ? normalizeConfig(opts.config, opts.context ?? {}) : await loadBridgeConfig(opts.context, opts.slug)
    const base = new URL(config.apiBaseUrl)
    const url = new URL(PREFIX + routePath, base)
    if (url.origin !== base.origin) throw bridgeError('INVALID_ROUTE', '集成请求路径无效')
    const method = typeof opts.method === 'string' && opts.method ? opts.method.toUpperCase() : (args === undefined ? 'GET' : 'POST')
    const hasBody = method !== 'GET' && method !== 'HEAD' && args !== undefined
    const body = hasBody ? JSON.stringify(args) : undefined
    const headers = { Accept: 'application/json', Authorization: `Bearer ${config.apiKey}`, Host: url.host }
    if (hasBody) {
      headers['Content-Type'] = 'application/json; charset=utf-8'
      headers['Content-Length'] = String(Buffer.byteLength(body, 'utf8'))
    }
    if (typeof opts.transport === 'function') return consumeTransport(await opts.transport(url, { method, headers, body }))
    const hostname = hostnameOf(url)
    const mapped = mappedIpv4(hostname)
    const literalIp = isIP(mapped ?? hostname) !== 0 ? (mapped ?? hostname) : null
    const lanDefault = isDefaultLanUrl(url)
    let connectHost, servername, lookup
    if (literalIp) {
      if (!lanDefault) throw untrustedError()
      connectHost = literalIp
    } else if ((lanDefault && hostname.endsWith('.local')) || (!lanDefault && config.allowLanHostname === true)) {
      connectHost = hostname
      servername = hostname
      lookup = pinnedLookup
    } else {
      throw untrustedError()
    }
    return await performRequest({ url, connectHost, servername, lookup, config, method, headers, body, timeoutMs: config.timeoutMs })
  } catch (error) {
    throw sanitizeThrown(error)
  }
}
