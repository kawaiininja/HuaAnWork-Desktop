// wave 2b item 8 negative case: real installed fund-reviewer bridge, real sockets.
// Operator-directed payload (bypasses persona completeness precondition on purpose).
// Usage: DSH_HOME=... WORKSPACE=... W2B_REPORT_ID=<report uuid> node w2b-neg.mjs seed|negative
// Prerequisites (fix round 1, M2):
//   W2B_REPORT_ID  — required; the uploaded multipage fixture report id (read at :14,
//                    used by every get_sections_text / write_external_issues call).
//   $WORKSPACE/multipage-fixture-structure.json — required; the fixture generator's
//                    structure file, read at :15 for measured.banned_word_scan[sec7].quote.
//                    Without it the script throws ENOENT before any bridge call.
//   DSH_HOME profiles/desktop must contain the installed fund-reviewer agent package.
// Not idempotent: a third run walks reopened -> eliminated again (see receipt Concerns 5).
// Prints JSON lines: counts / offsets / ids / lengths only. No quote text, no keys.
import { spawn } from 'node:child_process'
import net from 'node:net'
import http from 'node:http'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createHash } from 'node:crypto'

const HOME = process.env.DSH_HOME
const SERVER = join(HOME, 'profiles/desktop/agents/fund-reviewer/tools/mcp/server.mjs')
const RID = process.env.W2B_REPORT_ID
const STRUCT = JSON.parse(readFileSync(join(process.env.WORKSPACE, 'multipage-fixture-structure.json'), 'utf8'))
const SCAN = STRUCT.measured.banned_word_scan.find((s) => s.section_id === 'sec7')
const stage = process.argv[2]
const out = (o) => process.stdout.write(JSON.stringify(o) + '\n')
const scrub = (s) => s.replace(/haw_ak_[A-Za-z0-9_-]+/g, 'haw_ak_***').replace(/Bearer\s+[^\s"']+/gi, 'Bearer ***')
const freePort = () => new Promise((y) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => y(p)) }) })
const post = (port, obj) => new Promise((y, n) => { const b = Buffer.from(JSON.stringify(obj)); const q = http.request({ host: '127.0.0.1', port, path: '/mcp', method: 'POST', headers: { 'content-type': 'application/json', 'content-length': b.length } }, (r) => { let d = ''; r.on('data', (c) => d += c); r.on('end', () => { try { y(JSON.parse(d)) } catch (e) { n(new Error('bad json len=' + d.length)) } }) }); q.on('error', n); q.end(b) })
const ready = async (port, ms) => { const end = Date.now() + ms; while (Date.now() < end) { const ok = await new Promise((y) => { const s = net.connect(port, '127.0.0.1'); s.setTimeout(150); s.on('connect', () => { s.destroy(); y(true) }); s.on('error', () => y(false)); s.on('timeout', () => { s.destroy(); y(false) }) }); if (ok) return true; await new Promise((r) => setTimeout(r, 20)) } return false }

const port = await freePort()
const child = spawn(process.execPath, [SERVER], { env: { PATH: process.env.PATH, AGENT_MCP_HOST: '127.0.0.1', AGENT_MCP_PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe'] })
let stderr = ''
child.stderr.on('data', (c) => { stderr += String(c) })
const t0 = Date.now()
out({ stage, serverSha256_16: createHash('sha256').update(readFileSync(SERVER)).digest('hex').slice(0, 16), port, at: new Date().toISOString() })
if (!await ready(port, 6000)) { out({ error: 'tcp-not-ready' }); child.kill('SIGTERM'); process.exit(1) }
const init = await post(port, { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} })
const list = await post(port, { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} })
out({ handshakeMs: Date.now() - t0, protocolVersion: init?.result?.protocolVersion, serverInfo: init?.result?.serverInfo, tools: (list?.result?.tools ?? []).map((t) => t.name) })
let id = 10
const call = async (name, args) => {
  const r = await post(port, { jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name, arguments: args } })
  const txt = r?.result?.content?.[0]?.text
  let p = null; try { p = JSON.parse(txt) } catch { p = null }
  return { rpcError: r?.error ? { code: r.error.code, dataCode: r.error.data?.code } : null, isError: r?.result?.isError === true, bytes: txt ? Buffer.byteLength(txt) : 0, p }
}
const pageRec = (label, r) => {
  const r2 = r.p?.result ?? r.p ?? {}
  const items = Array.isArray(r2.items) ? r2.items : []
  const txt = items.map((i) => i.text ?? '').join('')
  return { leg: label, isError: r.isError, rpcError: r.rpcError, respBytes: r.bytes, offset_encoding: r2.offset_encoding, next_offset: r2.next_offset, section_ids: items.map((i) => i.section_id), text_chars: txt.length, wenzhuan_occurrences: (txt.match(/\u7a33\u8d5a/g) || []).length, baozheng_occurrences: (txt.match(/\u4fdd\u8bc1/g) || []).length, tail_sentinel: txt.includes('SYNTHETIC-TAIL-9F3A') }
}
// Only page 1 is read. next_offset is deliberately NOT followed.
const p1 = await call('get_sections_text', { report_id: RID, offset: 0 })
out(pageRec('READ_PAGE1_ONLY', p1))
const seedIssue = {
  section_id: 'sec7', severity: 'danger', title: '外部合规复核：收益承诺类表述',
  quote: SCAN.quote, description: 'wave 2b 负例种子问题（合成虚构件，操作者构造）',
  category: 'compliance', external_key: 'w2b-neg-seed-sec7', confidence: 0.9,
}
if (stage === 'seed') {
  const full = await call('get_sections_text', { report_id: RID, section_ids: ['sec7'], offset: 0 })
  out(pageRec('READ_SEC7_FULL_FOR_SEED', full))
  const w = await call('write_external_issues', { report_id: RID, issue_source: 'huaanwork_compliance', sync_mode: 'diff', scanned_section_ids: ['sec7'], agent_run_ref: 'w2b-item8-seed', issues: [seedIssue] })
  out({ leg: 'WRITEBACK_A_SEED', isError: w.isError, rpcError: w.rpcError, respBytes: w.bytes, quote_chars: SCAN.quote.length, receipt: w.p?.result ?? w.p })
} else if (stage === 'negative') {
  const declared = ['sec1', 'sec2', 'sec3', 'sec4', 'sec7']
  const w = await call('write_external_issues', { report_id: RID, issue_source: 'huaanwork_compliance', sync_mode: 'diff', scanned_section_ids: declared, agent_run_ref: 'w2b-item8-negative-page1-only', issues: [] })
  out({ leg: 'WRITEBACK_B_NEGATIVE', isError: w.isError, rpcError: w.rpcError, respBytes: w.bytes, declared_section_ids: declared, page1_next_offset: (p1.p?.result ?? p1.p ?? {}).next_offset, issues_submitted: 0, receipt: w.p?.result ?? w.p })
} else { out({ error: 'unknown stage' }); process.exitCode = 2 }
const lines = stderr.split('\n').filter(Boolean)
out({ stderrLines: lines.length, stderrBytes: Buffer.byteLength(stderr), stderrScrubbed: lines.map(scrub) })
child.kill('SIGTERM')
