// wave 2a item 5 probe: real installed bridge package, real sockets. Prints JSON lines only.
import { spawn } from 'node:child_process'
import net from 'node:net'
import http from 'node:http'
import https from 'node:https'
import { mkdtempSync, mkdirSync, copyFileSync, writeFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createHash } from 'node:crypto'

const HOME = process.env.DSH_HOME
const INSTALLED = join(HOME, 'profiles/desktop/agents/fund-typo/tools/mcp/server.mjs')
const REALCFG = JSON.parse(readFileSync(join(HOME, 'profiles/desktop/fund-audit-client.json'), 'utf8'))
const sha = (p) => createHash('sha256').update(readFileSync(p)).digest('hex').slice(0, 16)
const out = (o) => process.stdout.write(JSON.stringify(o) + '\n')
const freePort = () => new Promise((y) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => y(p)) }) })
const tcpReady = async (port, ms) => { const end = Date.now() + ms; while (Date.now() < end) { const ok = await new Promise((y) => { const s = net.connect(port, '127.0.0.1'); s.setTimeout(120); s.on('connect', () => { s.destroy(); y(true) }); s.on('error', () => y(false)); s.on('timeout', () => { s.destroy(); y(false) }) }); if (ok) return true; await new Promise((r) => setTimeout(r, 15)) } return false }
const post = (port, obj) => new Promise((y, n) => { const b = Buffer.from(JSON.stringify(obj)); const q = https.request({ host: '127.0.0.1', port, path: '/mcp', method: 'POST', headers: { 'content-type': 'application/json', 'content-length': b.length } }, (r) => { let d = ''; r.on('data', (c) => d += c); r.on('end', () => { try { y(JSON.parse(d)) } catch (e) { n(e) } }) }); q.on('error', n); q.end(b) })
// bridge listens plain http on loopback
const postHttp = (port, obj) => new Promise((y, n) => { const b = Buffer.from(JSON.stringify(obj)); const q = http.request({ host: '127.0.0.1', port, path: '/mcp', method: 'POST', headers: { 'content-type': 'application/json', 'content-length': b.length } }, (r) => { let d = ''; r.on('data', (c) => d += c); r.on('end', () => { try { y(JSON.parse(d)) } catch (e) { n(new Error('bad json len=' + d.length)) } }) }); q.on('error', n); q.end(b) })

function skeleton(baseUrl, apiKey) {
  const dir = mkdtempSync(join(tmpdir(), 'fa-w2a-'))
  const mcp = join(dir, 'agents/fund-typo/tools/mcp')
  mkdirSync(mcp, { recursive: true })
  copyFileSync(INSTALLED, join(mcp, 'server.mjs'))
  copyFileSync(join(HOME, 'profiles/desktop/agents/fund-typo/agent.json'), join(dir, 'agents/fund-typo/agent.json'))
  const cfg = { ...REALCFG, apiBaseUrl: baseUrl, apiKey }
  const p = join(dir, 'fund-audit-client.json')
  writeFileSync(p, JSON.stringify(cfg), { mode: 0o600 })
  return { dir, server: join(mcp, 'server.mjs'), sameBytes: sha(join(mcp, 'server.mjs')) === sha(INSTALLED) }
}

async function leg(name, server, baseUrl, call) {
  const port = await freePort()
  const t0 = Date.now()
  const child = spawn(process.execPath, [server], { env: { PATH: process.env.PATH, AGENT_MCP_HOST: '127.0.0.1', AGENT_MCP_PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe'] })
  let stderr = ''
  child.stderr.on('data', (c) => { stderr += String(c) })
  const rec = { leg: name, baseUrl, port, serverSha16: sha(server) }
  try {
    const ready = await tcpReady(port, 5000)
    const tTcp = Date.now()
    rec.tcpReady = ready; rec.tcpMs = tTcp - t0
    if (!ready) { rec.error = 'tcp-not-ready'; rec.stderrLen = stderr.length; out(rec); return }
    const init = await postHttp(port, { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} })
    const tInit = Date.now()
    rec.protocolVersion = init?.result?.protocolVersion
    rec.serverInfo = init?.result?.serverInfo
    rec.initializeMs = tInit - tTcp
    rec.handshakeTotalMs = tInit - t0
    rec.under1s = tInit - t0 < 1000
    const list = await postHttp(port, { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} })
    rec.tools = (list?.result?.tools ?? []).map((t) => t.name)
    if (call) {
      const tCall = Date.now()
      const r = await postHttp(port, { jsonrpc: '2.0', id: 3, method: 'tools/call', params: call })
      rec.callMs = Date.now() - tCall
      const txt = r?.result?.content?.[0]?.text
      rec.isError = r?.result?.isError === true
      if (r?.error) { rec.rpcError = { code: r.error.code, dataCode: r.error.data?.code, message: r.error.data?.message ?? r.error.message } }
      else if (txt) { let p; try { p = JSON.parse(txt) } catch { p = null }
        if (p && p.ok === false) { rec.bridgeError = { code: p.code, error: p.error } }
        else if (p) { rec.ok = true; rec.mode = p.mode; rec.total = p.total; rec.itemCount = Array.isArray(p.items) ? p.items.length : null; rec.sectionIds = Array.isArray(p.items) ? p.items.map((i) => i.section_id).slice(0, 5) : null; rec.respBytes = Buffer.byteLength(txt) }
        else { rec.rawLen = txt.length } }
    }
    rec.stderrLines = stderr.split('\n').filter(Boolean).length
  } catch (e) { rec.error = String(e?.message ?? e) }
  finally { child.kill('SIGTERM') }
  out(rec)
}

const which = process.argv[2]
if (which === 'handshake') {
  await leg('HANDSHAKE-installed', INSTALLED, REALCFG.apiBaseUrl, null)
} else if (which === 'fd00') {
  const s = skeleton('https://[fd00::1]:8443', 'probe-placeholder-not-a-credential')
  await leg('ULA-fd00-literal', s.server, 'https://[fd00::1]:8443', { name: 'get_sections_toc', arguments: { report_id: 'probe-not-a-real-id' } })
  out({ leg: 'skeleton', sameBytes: s.sameBytes })
} else if (which === 'mapped') {
  const s = skeleton('https://[::ffff:127.0.0.1]:8443', process.env.CLIENT_KEY)
  await leg('IPv4-mapped-real-backend', s.server, 'https://[::ffff:127.0.0.1]:8443', { name: 'get_sections_toc', arguments: { report_id: process.env.PROBE_REPORT_ID } })
  out({ leg: 'skeleton', sameBytes: s.sameBytes })
} else if (which === 'publicv6') {
  const s = skeleton('https://[2409:8a1e:7ee6:4ac0::1]:8443', 'probe-placeholder-not-a-credential')
  await leg('NEG-public-ipv6', s.server, 'https://[2409:8a1e:7ee6:4ac0::1]:8443', { name: 'get_sections_toc', arguments: { report_id: 'probe-not-a-real-id' } })
} else if (which === 'ulareal') {
  const addr = process.env.ULA_ADDR
  const port = await freePort()
  const srv = https.createServer({ key: readFileSync(process.env.PROBE_KEY), cert: readFileSync(process.env.PROBE_CERT) }, (q, r) => {
    r.writeHead(200, { 'content-type': 'application/json' })
    r.end(JSON.stringify({ mode: 'toc', total: 2, truncated: false, items: [{ section_id: 'sec_front_matter', title: 'fixture', level: 1, char_count: 7, content_hint: 'fixture' }, { section_id: 'sec1', title: 'fixture', level: 1, char_count: 7, content_hint: 'fixture' }] }))
  })
  await new Promise((y, n) => { srv.once('error', n); srv.listen(port, addr, y) })
  out({ leg: 'fixture-listener', boundAddr: addr, port, family: net.isIP(addr) })
  const s = skeleton(`https://[${addr}]:${port}`, 'probe-placeholder-not-a-credential')
  await leg('ULA-real-socket', s.server, `https://[${addr}]:${port}`, { name: 'get_sections_toc', arguments: { report_id: 'probe-not-a-real-id' } })
  srv.close()
} else { out({ error: 'unknown leg' }); process.exitCode = 2 }
