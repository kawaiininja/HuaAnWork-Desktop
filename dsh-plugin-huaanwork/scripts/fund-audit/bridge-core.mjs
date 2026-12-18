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
export async function requestIntegration(routePath, args, options = {}) {
  try {

    const opts = options && typeof options === 'object' ? options : {}
    if (typeof routePath !== 'string' || !routePath.startsWith('/') || /[\r\n]/.test(routePath)) throw bridgeError('INVALID_ROUTE', '集成请求路径无效')
    const config = opts.config !== undefined ? normalizeConfig(opts.config, opts.context ?? {}) : await loadBridgeConfig(opts.context, opts.slug)
    const base = new URL(config.apiBaseUrl)
    const url = new URL(PREFIX + routePath, base)
    if (url.origin !== base.origin) throw bridgeError('INVALID_ROUTE', '集成请求路径无效')
    const method = typeof opts.method === 'string' && opts.method ? opts.method.toUpperCase() : (args === undefined ? 'GET' : 'POST')
    const rawBody = opts.rawBody
    const hasBody = rawBody !== undefined || (method !== 'GET' && method !== 'HEAD' && args !== undefined)
    const body = rawBody !== undefined ? rawBody : hasBody ? JSON.stringify(args) : undefined
    const headers = { Accept: 'application/json', Authorization: `Bearer ${config.apiKey}`, Host: url.host }
    if (hasBody) {
      headers['Content-Type'] = opts.contentType || 'application/json; charset=utf-8'
      headers['Content-Length'] = String(Buffer.isBuffer(body) ? body.length : Buffer.byteLength(body, 'utf8'))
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
const s={type:'string'},i={type:'integer'},b={type:'boolean'},sn={type:['string','null']},any={type:'object',additionalProperties:true},oarr={type:'array',items:any}
const se=e=>({type:'string',...e}),ar=(a,e)=>({type:'array',items:a,...e}),o=(p,r)=>({type:'object',properties:p,...r&&{required:r},additionalProperties:false}),ov=p=>({type:'object',properties:p})
const lim={type:'integer',minimum:1,maximum:100,default:20}
const rq=o({report_id:s},['report_id']),task=ov({report_id:s,task_id:s,status:s}),page=ov({items:oarr,total:i,next_cursor:sn,truncated:b})
const DF=[
['上传 docx/pdf',o({file_path:s,idempotency_key:s,fund_code:s,report_type:s,period_end:s},['file_path']),task],
['重跑 FORCE_RERUN_FORBIDDEN',o({report_id:s,force_rerun:{type:'boolean',default:!1}},['report_id']),task],
['状态',o({task_id:s},['task_id']),task],
['列表 next_cursor',o({fund_code:s,report_type:s,period:s,status:s,issue_level:s,limit:lim,cursor:s}),page],
['摘要',rq,ov({llm_mode:s})],
['目录 mode=toc',rq,ov({mode:s,items:ar(ov({section_id:s,title:s,level:i,char_count:i,content_hint:s})),total:i,truncated:b})],
['正文 unicode_codepoint next_offset',o({report_id:s,section_ids:ar(s,{minItems:1}),offset:{type:'integer',minimum:0}},['report_id']),ov({mode:s,offset_encoding:s,items:ar(ov({section_id:s,title:s,offset:i,text:s})),next_offset:{type:['integer','null']},truncated:b})],
['问题',o({report_id:s,severity:s,issue_source:s,status:s,section:s,limit:lim,cursor:s},['report_id']),page],
['UFA',rq,ov({available:b,extract_run_id:sn,rules_total:i,rules_passed:i,rules_failed:i,rules_skipped:i,status_counts:any,top_failed_rules:oarr,chapter_distribution:oarr,truncated:b})],
['证据',o({report_id:s,issue_id:se({format:'uuid'}),rule_code:s},['report_id']),ov({rule:any,recon_results:ar(any,{maxItems:10}),field_values:ar(any,{maxItems:20}),missing:ar(s)})],['回写 rejected[] eliminated',o({report_id:s,issue_source:se({enum:['huaanwork_compliance','huaanwork_typo']}),sync_mode:se({enum:['diff']}),scanned_section_ids:ar(s,{maxItems:500}),agent_run_ref:se({maxLength:128}),issues:ar(any,{maxItems:500})},['report_id','issue_source','scanned_section_ids','agent_run_ref','issues']),ov({created:i,updated:i,reopened:i,preserved_handled:i,eliminated:i,issues:oarr,rejected:ar(ov({index:i,reason:s})),truncated:b})],
]
function isO(v){return v!==null&&typeof v==='object'&&!Array.isArray(v)}
function ok(c,v){
const t=c.type
if(t&&!(t==='object'?isO(v):t==='array'?Array.isArray(v):t==='integer'?Number.isInteger(v):typeof v===t))return 0
if(c.enum?!c.enum.includes(v):typeof v==='number'?c.minimum>v||c.maximum<v:0)return 0
if(Array.isArray(v))return c.minItems>v.length||!v.every(x=>ok(c.items,x))?0:1
if(!isO(v))return 1
for(const k of c.required||[])if(v[k]===undefined)return 0
const p=c.properties||{}
if(c.additionalProperties===false)for(const k in v)if(!Object.hasOwn(p,k))return 0
for(const k in p)if(v[k]!==undefined&&!ok(p[k],v[k]))return 0
return 1
}
const enc=encodeURIComponent,rp=a=>'/reports/'+enc(a.report_id),pk=(a,ks)=>Object.fromEntries(ks.map(k=>[k,a[k]]))
function qs(o){const p=new URLSearchParams;for(const k in o){const v=o[k];if(v!=null&&v!==''&&(!Array.isArray(v)||v.length))p.set(k,Array.isArray(v)?v.join(','):v)}const q=''+p;return q?'?'+q:''}
const G=(path,keys=[],fixed)=>['GET',a=>rp(a)+path+qs({...fixed,...pk(a,keys)})]
const RT={
upload_and_audit:['POST','/reports/upload-and-audit'],
trigger_audit:['POST',a=>rp(a)+'/audit'],
get_audit_status:['GET',a=>'/tasks/'+enc(a.task_id)],
list_reports:['GET',a=>'/reports'+qs(a)],
get_report_summary:G('/summary'),
get_sections_toc:['GET',a=>rp(a)+'/sections?mode=toc'],
get_sections_text:G('/sections',['section_ids','offset'],{mode:'content'}),
query_audit_issues:G('/issues',['severity','issue_source','status','section','limit','cursor']),
get_ufa_summary:G('/ufa-summary'),
get_evidence_pack:['POST','/evidence-pack'],
write_external_issues:['POST',a=>rp(a)+'/external-issues']}
export const TOOL_DEFINITIONS=Object.freeze(Object.fromEntries(Object.keys(RT).map((n,k)=>[n,{name:n,description:DF[k][0],inputSchema:DF[k][1],outputSchema:DF[k][2]}])))
const IP='INVALID_PARAMS',rErr=(code,message)=>{const e=new Error(message);e.code=code;e.rpc=-32602;return e},bad=m=>rErr(IP,m)
function body(n,a){if(n==='trigger_audit')return{force_rerun:a.force_rerun===true};if(n==='get_evidence_pack')return a;const{report_id,...b}=a;return{...b,sync_mode:'diff'}}
async function upload(a){
let real,cwd,st
try{;[real,cwd]=await Promise.all([fs.realpath(a.file_path),fs.realpath(process.cwd())]);st=await fs.stat(real)}catch{throw bad('不可读')}
const rel=path.relative(cwd,real),ext=path.extname(real).toLowerCase()
if(!rel||rel==='..'||rel.startsWith('..'+path.sep)||path.isAbsolute(rel))throw bad('越界')
if(!/^\.(docx|pdf)$/.test(ext))throw bad('类型')
if(!st.isFile()||st.size>52428800)throw bad('过大')
let data
try{data=await fs.readFile(real)}catch{throw bad('不可读')}
const fd=new FormData
fd.append('file',new Blob([data]),path.basename(real))
for(const k of ['idempotency_key','fund_code','report_type','period_end'])if(a[k]!=null&&a[k]!=='')fd.append(k,String(a[k]))
const r=new Response(fd)
return{rawBody:Buffer.from(await r.arrayBuffer()),contentType:r.headers.get('content-type')}
}
export async function callTool(name,rawArgs,options={}){
const o=options??{},d=Object.hasOwn(TOOL_DEFINITIONS,name)?TOOL_DEFINITIONS[name]:null
if(!d)throw rErr('UNKNOWN_TOOL','未知')
if(o.allowed&&!o.allowed.includes(name))throw rErr('FORBIDDEN_SCOPE','无权')
const a=rawArgs===undefined?{}:rawArgs
if(!ok(d.inputSchema,a))throw bad('无效')
const[m,rt]=RT[name]
if(name==='upload_and_audit')return requestIntegration(rt,undefined,{...o,method:m,...(await upload(a))})
return requestIntegration(typeof rt==='function'?rt(a):rt,m==='POST'?body(name,a):undefined,{...o,method:m})
}
const reply=(id,result)=>({jsonrpc:'2.0',id,result}),fail=(id,code,message,data)=>({jsonrpc:'2.0',id,error:{code,message,...data&&{data}}})
export async function rpc(m,o={}){
if(!isO(m)||m.jsonrpc!=='2.0'||typeof m.method!=='string'||!m.method)return fail(isO(m)?m.id??null:null,-32600,'Invalid')
const{id,method,params}=m
if(id===undefined)return
if(method==='initialize')return reply(id,{protocolVersion:'2024-11-05',capabilities:{tools:{}},serverInfo:{name:'fund-audit-bridge',version:'1.0.0'}})
if(method==='ping')return reply(id,{})
const sl=o.context?.slug,sc=Object.hasOwn(PACKAGE_TOOLS,sl)?PACKAGE_TOOLS[sl]:[]
if(method==='tools/list')return reply(id,{tools:sc.map(n=>({...TOOL_DEFINITIONS[n],outputSchema:void 0}))})
if(method!=='tools/call')return fail(id,-32601,'Unknown')
if(typeof params?.name!=='string'||!params.name||params.arguments!=null&&!isO(params.arguments))return fail(id,-32602,IP,{code:IP})
try{return reply(id,{content:[{type:'text',text:JSON.stringify(await callTool(params.name,params.arguments??{},{...o,allowed:o.allowed??sc}))}]})}catch(e){
if(typeof e?.rpc==='number'){const c=e.code||IP;return fail(id,e.rpc,c,{code:c,message:safeError(e)})}
return reply(id,{content:[{type:'text',text:JSON.stringify({ok:false,code:scrub(e?.code)||'BRIDGE_ERROR',error:safeError(e)})}],isError:true})}
}
async function boot(){
const p=+process.env.AGENT_MCP_PORT
if(!Number.isInteger(p)||p<=0)throw bridgeError('CONFIG_INVALID','缺少端口')
const ctx=await resolveBridgeContext(import.meta.url)
await loadBridgeConfig(ctx)
const srv=http.createServer(async(q,r)=>{
if(q.url!=='/mcp')return r.writeHead(404).end()
if(q.method!=='POST')return r.writeHead(405).end()
const send=v=>{r.writeHead(200,{'content-type':'application/json'});r.end(JSON.stringify(v))}
let raw=''
try{q.setEncoding('utf8');for await(const c of q)raw+=c}catch{return r.writeHead(400).end()}
let m,out
try{m=JSON.parse(raw)}catch{return send(fail(null,-32700,'Parse error'))}
try{out=await rpc(m,{context:ctx})}catch{out=fail(isO(m)?m.id??null:null,-32603,'Internal')}
if(out===undefined)return r.writeHead(202).end()
send(out)
})
await new Promise((y,n)=>{srv.once('error',n);srv.listen(p,process.env.AGENT_MCP_HOST||'127.0.0.1',y)})
}
if(path.basename(process.argv[1]||'')==='server.mjs')boot().catch(e=>{process.stderr.write(safeError(e)+'\n');process.exit(1)})