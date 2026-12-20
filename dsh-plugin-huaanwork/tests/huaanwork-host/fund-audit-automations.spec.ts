/**
 * Task 4: standalone daily brief / health check automation scripts — real
 * envelope unwrapping, 20s timeout + 24,576-byte guards, redaction, Chinese
 * alert + exit code 1 semantics, `scanner_configured` contract, UTF-8 safe
 * output clipping, and node-free shell/PowerShell fallbacks.
 *
 * Any case that talks to the in-process HTTPS mock MUST use async `spawn`
 * and await `close`; `spawnSync` is only used for the installer (offline).
 */
import { spawn, spawnSync } from 'node:child_process'
import dns from 'node:dns'
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { createServer, type Server } from 'node:https'
import { createServer as createTcpServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { generate } from 'selfsigned'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'

const INSTALLER = fileURLToPath(new URL('../../scripts/fund-audit/init-fund-audit-client.mjs', import.meta.url))
const STATUS_LINE = '正在请求基金审核服务…'
const HAS_PWSH = spawnSync('pwsh', ['-NoLogo', '-Command', 'exit 0'], { stdio: 'ignore' }).status === 0
/** PowerShell 子进程用例会拉起 Node 安装器与 pwsh（最多 3 组），高负载 Linux CI 上易超默认 5s。 */
const PWSH_TEST_TIMEOUT_MS = 30_000

interface LookupRecord {
  readonly address: string
  readonly family: 4 | 6
}

function patchDns(records: Record<string, LookupRecord[]>, calls: string[] = []) {
  const original = dns.lookup
  ;(dns as unknown as { lookup: unknown }).lookup = (hostname: string, options: unknown, callback: unknown) => {
    calls.push(hostname)
    const cb = (typeof options === 'function' ? options : callback) as (...args: unknown[]) => void
    const opts = (typeof options === 'function' ? {} : options) as { all?: boolean } | undefined
    const list = records[hostname]
    process.nextTick(() => {
      if (!list) {
        const error = Object.assign(new Error(`getaddrinfo ENOTFOUND ${hostname}`), { code: 'ENOTFOUND' })
        cb(error)
        return
      }
      if (opts?.all === true) cb(null, list)
      else cb(null, list[0]!.address, list[0]!.family)
    })
  }
  return () => {
    ;(dns as unknown as { lookup: unknown }).lookup = original
  }
}

function runPwsh(script: string, cwd?: string, extraEnv: Record<string, string> = {}): Promise<CommandResult> {
  return new Promise(resolvePromise => {
    const child = spawn('pwsh', ['-NoLogo', '-NoProfile', '-File', script], {
      cwd: cwd ?? makeUnrelatedDirectory(),
      env: { PATH: process.env.PATH ?? '', ...extraEnv },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk: Buffer | string) => { stdout += chunk.toString() })
    child.stderr.on('data', (chunk: Buffer | string) => { stderr += chunk.toString() })
    child.once('close', status => resolvePromise({ status, stdout, stderr }))
  })
}

const tempDirs: string[] = []

function makeTempProfile(prefix = 'fund-automations-'): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function makeUnrelatedDirectory(): string {
  return makeTempProfile('fund-automation-cwd-')
}

function baseArgs(profile: string, apiBaseUrl: string, role = 'auditor'): string[] {
  return [
    '--profile-dir', profile,
    '--role', role,
    '--api-base-url', apiBaseUrl,
    '--web-base-url', 'https://192.168.1.20:5173',
  ]
}

interface CommandResult {
  status: number | null
  stdout: string
  stderr: string
}

function runInstaller(args: string[], env: Record<string, string | undefined> = {}): CommandResult {
  const result = spawnSync(process.execPath, [INSTALLER, ...args], {
    encoding: 'utf8',
    env: { PATH: process.env.PATH ?? '', ...env },
  })
  return { status: result.status, stdout: String(result.stdout ?? ''), stderr: String(result.stderr ?? '') }
}

function runNode(script: string, cwd?: string, extraEnv: Record<string, string> = {}): Promise<CommandResult> {
  return new Promise(resolvePromise => {
    const child = spawn(process.execPath, [script], {
      cwd: cwd ?? makeUnrelatedDirectory(),
      env: { PATH: process.env.PATH ?? '', ...extraEnv },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk: Buffer | string) => { stdout += chunk.toString() })
    child.stderr.on('data', (chunk: Buffer | string) => { stderr += chunk.toString() })
    child.once('close', status => resolvePromise({ status, stdout, stderr }))
  })
}

function runBash(script: string, cwd?: string, extraEnv: Record<string, string> = {}): Promise<CommandResult> {
  return new Promise(resolvePromise => {
    const child = spawn('bash', [script], {
      cwd: cwd ?? makeUnrelatedDirectory(),
      env: { PATH: process.env.PATH ?? '', ...extraEnv },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk: Buffer | string) => { stdout += chunk.toString() })
    child.stderr.on('data', (chunk: Buffer | string) => { stderr += chunk.toString() })
    child.once('close', status => resolvePromise({ status, stdout, stderr }))
  })
}

function firstLine(text: string): string {
  return text.split('\n')[0] ?? ''
}

function lastLine(text: string): string {
  const lines = text.trimEnd().split('\n').filter(line => line.trim().length > 0)
  return lines.length > 0 ? lines[lines.length - 1]! : ''
}

let leafCert = ''
let leafKey = ''

beforeAll(async () => {
  const ca = await generate([{ name: 'commonName', value: 'Fund audit automation test root' }], {
    algorithm: 'sha256',
    keyType: 'ec',
    extensions: [
      { name: 'basicConstraints', cA: true, critical: true },
      { name: 'keyUsage', keyCertSign: true, cRLSign: true, critical: true },
    ],
  })
  const leaf = await generate([{ name: 'commonName', value: '127.0.0.1' }], {
    algorithm: 'sha256',
    keyType: 'ec',
    ca: { key: ca.private, cert: ca.cert },
    extensions: [
      { name: 'basicConstraints', cA: false, critical: true },
      { name: 'keyUsage', digitalSignature: true, keyEncipherment: true, critical: true },
      { name: 'extKeyUsage', serverAuth: true, critical: true },
      {
        name: 'subjectAltName',
        altNames: [
          { type: 7, ip: '127.0.0.1' },
          { type: 2, value: 'fund.internal' },
        ],
      },
    ],
  })
  leafCert = leaf.cert
  leafKey = leaf.private
})

afterAll(() => {
  leafCert = ''
  leafKey = ''
})

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

type MockHandler = (req: IncomingMessage, res: ServerResponse) => void

interface MockServer {
  port: number
  requests: Array<{ url: string; authorization: string | undefined }>
  close: () => Promise<void>
}

async function startMock(handler: MockHandler): Promise<MockServer> {
  const requests: Array<{ url: string; authorization: string | undefined }> = []
  const server: Server = createServer({ key: leafKey, cert: leafCert }, (req, res) => {
    req.on('error', () => undefined)
    res.on('error', () => undefined)
    requests.push({ url: req.url ?? '', authorization: req.headers.authorization })
    handler(req, res)
  })
  await new Promise<void>((resolveListen, rejectListen) => {
    server.once('error', rejectListen)
    server.listen(0, '127.0.0.1', () => {
      server.off('error', rejectListen)
      resolveListen()
    })
  })
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('mock server did not expose a TCP port')
  let closed = false
  return {
    port: address.port,
    requests,
    close: () => new Promise<void>(resolveClose => {
      if (closed) {
        resolveClose()
        return
      }
      closed = true
      try {
        server.close(() => resolveClose())
        server.closeAllConnections()
      } catch {
        resolveClose()
      }
    }),
  }
}

function sendEnvelope(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json' })
  res.end(JSON.stringify(body))
}

interface InstalledProfileOptions {
  role?: string
  apiKey?: string
  reviewerKey?: string
  runtime?: string
  allowSelfSignedTls?: boolean
}

async function makeInstalledProfile(handler: MockHandler, options: InstalledProfileOptions = {}) {
  const profile = makeTempProfile('fund-installed-')
  const mock = await startMock(handler)
  const env: Record<string, string | undefined> = { FUND_AUDIT_API_KEY: options.apiKey ?? 'haw_ak_test_only' }
  if (options.reviewerKey !== undefined) env.FUND_AUDIT_REVIEWER_API_KEY = options.reviewerKey
  const args = baseArgs(profile, `https://127.0.0.1:${mock.port}`, options.role ?? 'auditor')
  if (options.allowSelfSignedTls !== false) args.push('--allow-self-signed-tls')
  if (options.runtime !== undefined) args.push('--script-runtime', options.runtime)
  const install = runInstaller(args, env)
  if (install.status !== 0) {
    await mock.close()
    throw new Error(`installer failed (${String(install.status)}): ${install.stderr || install.stdout}`)
  }
  return { profile, port: mock.port, mock, close: mock.close, install }
}

const HEALTHY_RESULT = { llm_mode: 'zero_llm', ufa_rules_count: 12, scanner_configured: false, scanner_running: false } as const

const healthyHandler: MockHandler = (_req, res) => {
  sendEnvelope(res, 200, { ok: true, result: HEALTHY_RESULT })
}

function healthScript(profile: string): string {
  return join(profile, 'scripts', 'fund-audit', 'fund-audit-health-check.mjs')
}

function dailyScript(profile: string): string {
  return join(profile, 'scripts', 'fund-audit', 'fund-audit-daily-brief.mjs')
}

interface ScriptCommonModule {
  getJson: (routePath: string) => Promise<unknown>
  AUTOMATION_TIMEOUT_MS: number
  MAX_RESPONSE_BYTES: number
  MAX_OUTPUT_BYTES: number
  clipUtf8TailSafe: (text: string, maxBytes?: number) => string
  renderDailyBrief: (result: unknown) => string
  safeError: (error: unknown, extra?: unknown) => string
}

async function loadCommon(): Promise<ScriptCommonModule> {
  return import('../../scripts/fund-audit/fund-audit-script-common.mjs?automations-spec=' + Date.now()) as Promise<ScriptCommonModule>
}

function writeScriptConfig(config: Record<string, unknown>): string {
  const dir = makeTempProfile('fund-common-config-')
  const filePath = join(dir, 'fund-audit-client.json')
  writeFileSync(filePath, `${JSON.stringify(config, null, 2)}\n`)
  chmodSync(filePath, 0o600)
  return filePath
}

async function withConfigEnv<T>(configPath: string, run: () => Promise<T>): Promise<T> {
  const previous = process.env.FUND_AUDIT_CLIENT_CONFIG
  process.env.FUND_AUDIT_CLIENT_CONFIG = configPath
  try {
    return await run()
  } finally {
    if (previous === undefined) delete process.env.FUND_AUDIT_CLIENT_CONFIG
    else process.env.FUND_AUDIT_CLIENT_CONFIG = previous
  }
}

async function expectRejectCode(promise: Promise<unknown>, code: string): Promise<Error & { code?: string; error?: string }> {
  let caught: unknown
  try {
    await promise
  } catch (error) {
    caught = error
  }
  expect(caught).toBeInstanceOf(Error)
  const error = caught as Error & { code?: string; error?: string }
  expect(error.code).toBe(code)
  expect(typeof error.error).toBe('string')
  expect((error.error ?? '').length).toBeGreaterThan(0)
  return error
}

describe('fund audit automation scripts', () => {
  describe('health check (Node)', () => {
    it('unwraps ok:true result, exits 0 and prints no warning when healthy', async () => {
      const { profile, mock, close } = await makeInstalledProfile(healthyHandler)
      try {
        const result = await runNode(healthScript(profile), makeUnrelatedDirectory())
        expect(result.status).toBe(0)
        expect(firstLine(result.stdout)).toBe(STATUS_LINE)
        expect(lastLine(result.stdout)).toBe('基金规则引擎巡检正常')
        expect(result.stderr.trim()).toBe('')
        expect(Buffer.byteLength(result.stdout, 'utf8')).toBeLessThanOrEqual(24576)
        expect(mock.requests[0]).toEqual({ url: '/api/v1/integration/health', authorization: 'Bearer haw_ak_test_only' })
      } finally {
        await close()
      }
    })

    it('exits 1 with the zero-LLM warning when the server is in standard mode', async () => {
      const { profile, close } = await makeInstalledProfile((_req, res) => {
        sendEnvelope(res, 200, { ok: true, result: { ...HEALTHY_RESULT, llm_mode: 'standard' } })
      })
      try {
        const result = await runNode(healthScript(profile), makeUnrelatedDirectory())
        expect(result.status).toBe(1)
        expect(firstLine(result.stdout)).toBe(STATUS_LINE)
        const warning = lastLine(result.stderr)
        expect(warning).toContain('基金规则引擎巡检异常')
        expect(warning).toContain('服务端未处于零 LLM 模式')
        expect(Buffer.byteLength(result.stdout, 'utf8')).toBeLessThanOrEqual(24576)
      } finally {
        await close()
      }
    })

    it.each<[string, Record<string, unknown>, string]>([
      ['llm_mode=standard', { ...HEALTHY_RESULT, llm_mode: 'standard' }, '服务端未处于零 LLM 模式'],
      ['ufa_rules_count=0', { ...HEALTHY_RESULT, ufa_rules_count: 0 }, 'UFA 规则数为 0'],
      ['scanner stale', { ...HEALTHY_RESULT, scanner_configured: true, scanner_running: false }, '扫描器未运行或状态停滞'],
    ])('exits 1 with a Chinese warning for %s', async (_name, payload, expected) => {
      const { profile, close } = await makeInstalledProfile((_req, res) => {
        sendEnvelope(res, 200, { ok: true, result: payload })
      })
      try {
        const result = await runNode(healthScript(profile), makeUnrelatedDirectory())
        expect(result.status).toBe(1)
        expect(firstLine(result.stdout)).toBe(STATUS_LINE)
        const warning = lastLine(result.stderr)
        expect(warning).toContain('基金规则引擎巡检异常')
        expect(warning).toContain(expected)
        expect(Buffer.byteLength(result.stdout, 'utf8')).toBeLessThanOrEqual(24576)
        expect(Buffer.byteLength(result.stderr, 'utf8')).toBeLessThanOrEqual(24576)
      } finally {
        await close()
      }
    })

    it('exits 1 with a Chinese warning when the server is unreachable', async () => {
      const { profile, mock, close } = await makeInstalledProfile(healthyHandler)
      await mock.close()
      try {
        const result = await runNode(healthScript(profile), makeUnrelatedDirectory())
        expect(result.status).toBe(1)
        expect(firstLine(result.stdout)).toBe(STATUS_LINE)
        const warning = lastLine(result.stderr)
        expect(warning).toContain('基金规则引擎巡检异常')
        expect(warning).toMatch(/[\u4e00-\u9fff]/)
      } finally {
        await close()
      }
    })

    it.each<[string, Record<string, unknown>]>([
      ['scanning disabled (scanner_configured=false, scanner_running=false)', { ...HEALTHY_RESULT, scanner_configured: false, scanner_running: false }],
      ['scanner running (scanner_configured=true, scanner_running=true)', { ...HEALTHY_RESULT, scanner_configured: true, scanner_running: true }],
    ])('exits 0 with no warning for a legal environment: %s', async (_name, payload) => {
      const { profile, close } = await makeInstalledProfile((_req, res) => {
        sendEnvelope(res, 200, { ok: true, result: payload })
      })
      try {
        const result = await runNode(healthScript(profile), makeUnrelatedDirectory())
        expect(result.status).toBe(0)
        expect(lastLine(result.stdout)).toBe('基金规则引擎巡检正常')
        expect(result.stderr).not.toContain('异常')
        expect(result.stderr).not.toContain('警告')
        expect(Buffer.byteLength(result.stdout, 'utf8')).toBeLessThanOrEqual(24576)
      } finally {
        await close()
      }
    })

    it('turns ok:false envelopes into a sanitized Chinese warning and exit 1', async () => {
      const { profile, close } = await makeInstalledProfile((_req, res) => {
        sendEnvelope(res, 403, { ok: false, code: 'FORBIDDEN', error: 'API Key haw_ak_test_only 缺少 metrics:read 权限' })
      })
      try {
        const result = await runNode(healthScript(profile), makeUnrelatedDirectory())
        expect(result.status).toBe(1)
        const warning = lastLine(result.stderr)
        expect(warning).toContain('基金规则引擎巡检异常')
        expect(warning).toContain('FORBIDDEN')
        expect(warning).toContain('metrics:read')
        const combined = `${result.stdout}\n${result.stderr}`
        expect(combined).not.toContain('haw_ak_test_only')
        expect(combined).not.toContain('haw_ak_')
        expect(combined).toContain('***')
      } finally {
        await close()
      }
    })

    it('reports plain non-2xx bodies with HTTP status and exit 1', async () => {
      const { profile, close } = await makeInstalledProfile((_req, res) => {
        res.writeHead(500, { 'content-type': 'text/plain' })
        res.end('internal boom')
      })
      try {
        const result = await runNode(healthScript(profile), makeUnrelatedDirectory())
        expect(result.status).toBe(1)
        const warning = lastLine(result.stderr)
        expect(warning).toContain('基金规则引擎巡检异常')
        expect(warning).toContain('HTTP 500')
      } finally {
        await close()
      }
    })

    it('rejects responses larger than 24,576 bytes and exits 1', async () => {
      const { profile, close } = await makeInstalledProfile((_req, res) => {
        sendEnvelope(res, 200, { ok: true, result: { ...HEALTHY_RESULT, padding: 'x'.repeat(25000) } })
      })
      try {
        const result = await runNode(healthScript(profile), makeUnrelatedDirectory())
        expect(result.status).toBe(1)
        const warning = lastLine(result.stderr)
        expect(warning).toContain('基金规则引擎巡检异常')
        expect(warning).toContain('24576')
      } finally {
        await close()
      }
    })

    it('keeps TLS verification on unless --allow-self-signed-tls was used', async () => {
      const { profile, close } = await makeInstalledProfile(healthyHandler, { allowSelfSignedTls: false })
      try {
        const result = await runNode(healthScript(profile), makeUnrelatedDirectory())
        expect(result.status).toBe(1)
        expect(lastLine(result.stderr)).toContain('基金规则引擎巡检异常')
        const config = JSON.parse(readFileSync(join(profile, 'fund-audit-client.json'), 'utf8')) as Record<string, unknown>
        expect(config.allowSelfSignedTls).toBe(false)
      } finally {
        await close()
      }
    })

    it('fails closed when the credential config permissions are wider than 0600', async () => {
      if (process.platform === 'win32') return
      const { profile, close } = await makeInstalledProfile(healthyHandler)
      try {
        chmodSync(join(profile, 'fund-audit-client.json'), 0o644)
        const result = await runNode(healthScript(profile), makeUnrelatedDirectory())
        expect(result.status).toBe(1)
        const warning = lastLine(result.stderr)
        expect(warning).toContain('基金规则引擎巡检异常')
        expect(warning).toContain('0600')
      } finally {
        await close()
      }
    })

    it('prefers FUND_AUDIT_CLIENT_CONFIG over .profile-root and fails closed when it is missing', async () => {
      const standard = await makeInstalledProfile((_req, res) => {
        sendEnvelope(res, 200, { ok: true, result: { ...HEALTHY_RESULT, llm_mode: 'standard' } })
      })
      const healthy = await makeInstalledProfile(healthyHandler)
      try {
        const script = healthScript(standard.profile)
        const withoutEnv = await runNode(script, makeUnrelatedDirectory())
        expect(withoutEnv.status).toBe(1)

        const envConfig = join(healthy.profile, 'fund-audit-client.json')
        const withEnv = await runNode(script, makeUnrelatedDirectory(), { FUND_AUDIT_CLIENT_CONFIG: envConfig })
        expect(withEnv.status).toBe(0)
        expect(lastLine(withEnv.stdout)).toBe('基金规则引擎巡检正常')

        const missing = await runNode(script, makeUnrelatedDirectory(), {
          FUND_AUDIT_CLIENT_CONFIG: join(healthy.profile, 'missing-config.json'),
        })
        expect(missing.status).toBe(1)
        expect(lastLine(missing.stderr)).toContain('基金规则引擎巡检异常')
      } finally {
        await standard.close()
        await healthy.close()
      }
    })

    it('falls back to the platform default profile path when .profile-root is absent', async () => {
      const { profile, close } = await makeInstalledProfile(healthyHandler)
      try {
        const fakeHome = makeTempProfile('fund-fallback-home-')
        const defaultDir = join(fakeHome, '.huaanwork', 'profiles', 'desktop')
        mkdirSync(defaultDir, { recursive: true })
        copyFileSync(join(profile, 'fund-audit-client.json'), join(defaultDir, 'fund-audit-client.json'))
        chmodSync(join(defaultDir, 'fund-audit-client.json'), 0o600)
        rmSync(join(profile, 'scripts', 'fund-audit', '.profile-root'))
        const result = await runNode(healthScript(profile), makeUnrelatedDirectory(), {
          HOME: fakeHome,
          USERPROFILE: fakeHome,
        })
        expect(result.status).toBe(0)
        expect(lastLine(result.stdout)).toBe('基金规则引擎巡检正常')
      } finally {
        await close()
      }
    })
  })

  describe('daily brief (Node)', () => {
    const inWindowBrief = {
      generated_at: '2026-12-18T08:30:00+08:00',
      disclosure_window: {
        in_window: true,
        progress_pct: 42.5,
        window_start: '2026-10-01',
        window_end: '2026-12-31',
        workdays_total: 60,
        workdays_elapsed: 25,
      },
      recent_audit_quality: { workdays: 3, sessions: 4, issues_total: 9, avg_duration_sec: 123 },
      high_risk_pending: [
        { report_id: 'report-high-1', fund_code: '000001', title: '年度报告高危待处理', pending_count: 3 },
        { report_id: 'report-high-2', fund_code: '000002', title: '半年度报告高危待处理', pending_count: 1 },
      ],
      scanner: { configured: true, running: true, last_scan_at: '2026-12-18T08:00:00+08:00' },
      truncated: false,
    }

    it('renders the real #12 fields when inside the disclosure window', async () => {
      const { profile, mock, close } = await makeInstalledProfile((_req, res) => {
        sendEnvelope(res, 200, { ok: true, result: inWindowBrief })
      })
      try {
        const result = await runNode(dailyScript(profile), makeUnrelatedDirectory())
        expect(result.status).toBe(0)
        expect(firstLine(result.stdout)).toBe(STATUS_LINE)
        expect(result.stdout).toContain('2026-12-18T08:30:00+08:00')
        expect(result.stdout).toContain('42.5')
        expect(result.stdout).toContain('2026-10-01')
        expect(result.stdout).toContain('2026-12-31')
        expect(result.stdout).toContain('25')
        expect(result.stdout).toContain('60')
        expect(result.stdout).toContain('report-high-1')
        expect(result.stdout).toContain('年度报告高危待处理')
        expect(result.stdout).toContain('issues_total')
        expect(result.stdout).toContain('running')
        expect(result.stdout).not.toContain('缩减')
        expect(result.stdout).not.toContain('24 KiB')
        expect(result.stderr.trim()).toBe('')
        expect(Buffer.byteLength(result.stdout, 'utf8')).toBeLessThanOrEqual(24576)
        expect(mock.requests[0]).toEqual({ url: '/api/v1/integration/brief/daily', authorization: 'Bearer haw_ak_test_only' })
      } finally {
        await close()
      }
    })

    it('states that today is outside the disclosure window instead of rendering 0%', async () => {
      const { profile, close } = await makeInstalledProfile((_req, res) => {
        sendEnvelope(res, 200, {
          ok: true,
          result: {
            ...inWindowBrief,
            disclosure_window: {
              in_window: false,
              progress_pct: 0,
              window_start: '2026-10-01',
              window_end: '2026-12-31',
              workdays_total: 60,
              workdays_elapsed: 0,
            },
          },
        })
      })
      try {
        const result = await runNode(dailyScript(profile), makeUnrelatedDirectory())
        expect(result.status).toBe(0)
        expect(firstLine(result.stdout)).toBe(STATUS_LINE)
        expect(result.stdout).toContain('当前不在披露窗口')
        expect(result.stdout).not.toContain('0%')
        expect(Buffer.byteLength(result.stdout, 'utf8')).toBeLessThanOrEqual(24576)
      } finally {
        await close()
      }
    })

    it('explains that the Top list was truncated by the server 24 KiB guard', async () => {
      const { profile, close } = await makeInstalledProfile((_req, res) => {
        sendEnvelope(res, 200, { ok: true, result: { ...inWindowBrief, truncated: true } })
      })
      try {
        const result = await runNode(dailyScript(profile), makeUnrelatedDirectory())
        expect(result.status).toBe(0)
        expect(result.stdout).toContain('24 KiB')
        expect(result.stdout).toContain('缩减')
        expect(result.stdout).toContain('Top')
        expect(Buffer.byteLength(result.stdout, 'utf8')).toBeLessThanOrEqual(24576)
      } finally {
        await close()
      }
    })

    it('turns ok:false envelopes into a sanitized Chinese warning and exit 1', async () => {
      const { profile, close } = await makeInstalledProfile((_req, res) => {
        sendEnvelope(res, 500, { ok: false, code: 'METRICS_FORBIDDEN', error: '缺少 metrics:read 权限' })
      })
      try {
        const result = await runNode(dailyScript(profile), makeUnrelatedDirectory())
        expect(result.status).toBe(1)
        expect(firstLine(result.stdout)).toBe(STATUS_LINE)
        const warning = lastLine(result.stderr)
        expect(warning).toContain('披露期每日审核简报异常')
        expect(warning).toContain('metrics:read')
        expect(warning).toContain('METRICS_FORBIDDEN')
      } finally {
        await close()
      }
    })

    it('clips oversized rendered output to at most 24 KiB without splitting UTF-8 characters', async () => {
      const baseBrief = {
        generated_at: '2026-12-18T08:30:00+08:00',
        disclosure_window: {
          in_window: true,
          progress_pct: 42.5,
          window_start: '2026-10-01',
          window_end: '2026-12-31',
          workdays_total: 60,
          workdays_elapsed: 25,
        },
        recent_audit_quality: { workdays: 3, sessions: 4, issues_total: 9 },
        scanner: { configured: true, running: true },
        truncated: false,
      }
      const items: Array<Record<string, unknown>> = []
      let wireBytes = 0
      for (let index = 0; index < 300; index += 1) {
        const item = { report_id: `report-${index}`, fund_code: '000001', title: '高风险待处理报告条目', pending_count: index + 1 }
        const candidate = JSON.stringify({ ok: true, result: { ...baseBrief, high_risk_pending: [...items, item] } })
        if (Buffer.byteLength(candidate, 'utf8') > 24200) break
        items.push(item)
        wireBytes = Buffer.byteLength(candidate, 'utf8')
      }
      expect(items.length).toBeGreaterThan(50)
      expect(wireBytes).toBeGreaterThan(20000)
      expect(wireBytes).toBeLessThanOrEqual(24576)
      const { profile, close } = await makeInstalledProfile((_req, res) => {
        sendEnvelope(res, 200, { ok: true, result: { ...baseBrief, high_risk_pending: items } })
      })
      try {
        const result = await runNode(dailyScript(profile), makeUnrelatedDirectory())
        expect(result.status).toBe(0)
        expect(firstLine(result.stdout)).toBe(STATUS_LINE)
        expect(Buffer.byteLength(result.stdout, 'utf8')).toBeLessThanOrEqual(24576)
        expect(result.stdout).toContain('已截断')
        expect(result.stdout).not.toContain('\uFFFD')
      } finally {
        await close()
      }
    })
  })

  describe('getJson contract and helpers (fund-audit-script-common.mjs)', () => {
    it('exports getJson with the fixed 20s/24,576 constants and unwraps ok:true result', async () => {
      const common = await loadCommon()
      expect(common.AUTOMATION_TIMEOUT_MS).toBe(20000)
      expect(common.MAX_RESPONSE_BYTES).toBe(24576)
      expect(common.MAX_OUTPUT_BYTES).toBe(24576)
      expect(typeof common.getJson).toBe('function')

      const payload = { llm_mode: 'zero_llm', ufa_rules_count: 12, scanner_configured: false, scanner_running: false }
      const mock = await startMock((_req, res) => {
        sendEnvelope(res, 200, { ok: true, result: payload })
      })
      try {
        const configPath = writeScriptConfig({
          apiBaseUrl: `https://127.0.0.1:${mock.port}`,
          webBaseUrl: null,
          apiKey: 'haw_ak_test_only',
          timeoutMs: 30000,
          allowSelfSignedTls: true,
          allowLanHostname: false,
        })
        await withConfigEnv(configPath, async () => {
          const result = await common.getJson('/api/v1/integration/health')
          expect(result).toEqual(payload)
          expect(result).not.toHaveProperty('ok')
          expect(mock.requests[0]).toEqual({ url: '/api/v1/integration/health', authorization: 'Bearer haw_ak_test_only' })
        })
      } finally {
        await mock.close()
      }
    })

    it('throws a redacted error with code/error for ok:false envelopes', async () => {
      const common = await loadCommon()
      const mock = await startMock((_req, res) => {
        sendEnvelope(res, 403, { ok: false, code: 'FORBIDDEN', error: 'API Key haw_ak_test_only 缺少 metrics:read 权限' })
      })
      try {
        const configPath = writeScriptConfig({
          apiBaseUrl: `https://127.0.0.1:${mock.port}`, webBaseUrl: null, apiKey: 'haw_ak_test_only',
          timeoutMs: 30000, allowSelfSignedTls: true, allowLanHostname: false,
        })
        await withConfigEnv(configPath, async () => {
          const error = await expectRejectCode(common.getJson('/api/v1/integration/health'), 'FORBIDDEN')
          expect(error.message).toContain('metrics:read')
          expect(error.message).toContain('***')
          expect(error.message).not.toContain('haw_ak_')
          expect(error.error ?? '').not.toContain('haw_ak_')
        })
      } finally {
        await mock.close()
      }
    })

    it('maps non-2xx, redirects, invalid JSON, missing result envelopes, and oversized bodies to codes', async () => {
      const common = await loadCommon()
      const scenarios: Array<[string, MockHandler, string, string]> = [
        ['plain HTTP 500', (_req, res) => { res.writeHead(500, { 'content-type': 'text/plain' }); res.end('boom') }, 'HTTP_500', 'HTTP 500'],
        ['redirect', (_req, res) => { res.writeHead(302, { location: 'https://127.0.0.1/other' }); res.end() }, 'REDIRECT_REJECTED', '重定向'],
        ['invalid JSON', (_req, res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end('not json') }, 'INVALID_RESPONSE', 'JSON'],
        ['missing result', (_req, res) => sendEnvelope(res, 200, { ok: true }), 'INVALID_RESPONSE', '包络'],
        ['oversized body', (_req, res) => sendEnvelope(res, 200, { ok: true, result: { padding: 'x'.repeat(26000) } }), 'RESPONSE_TOO_LARGE', '24576'],
      ]
      for (const [_name, handler, code, messagePart] of scenarios) {
        const mock = await startMock(handler)
        try {
          const configPath = writeScriptConfig({
            apiBaseUrl: `https://127.0.0.1:${mock.port}`, webBaseUrl: null, apiKey: 'haw_ak_test_only',
            timeoutMs: 30000, allowSelfSignedTls: true, allowLanHostname: false,
          })
          await withConfigEnv(configPath, async () => {
            const error = await expectRejectCode(common.getJson('/api/v1/integration/health'), code)
            expect(error.message).toContain(messagePart)
          })
        } finally {
          await mock.close()
        }
      }
    })

    it('rejects invalid integration paths before any request', async () => {
      const common = await loadCommon()
      await expectRejectCode(common.getJson('/health'), 'INVALID_ROUTE')
      await expectRejectCode(common.getJson('//evil.example/api/v1/integration/health'), 'INVALID_ROUTE')
      await expectRejectCode(common.getJson('/api/v1/integration/health\r\nX: y'), 'INVALID_ROUTE')
    })

    it('rejects untrusted target URLs before DNS lookup or socket connection', async () => {
      const common = await loadCommon()
      const dnsCalls: string[] = []
      const restoreDns = patchDns({}, dnsCalls)
      try {
        for (const config of [
          { apiBaseUrl: 'https://8.8.8.8:8443', allowLanHostname: false },
          { apiBaseUrl: 'https://8.8.8.8:8443', allowLanHostname: true },
          { apiBaseUrl: 'https://fund.internal:8443', allowLanHostname: false },
          { apiBaseUrl: 'https://localhost:8443', allowLanHostname: false },
        ]) {
          const configPath = writeScriptConfig({
            ...config, webBaseUrl: null, apiKey: 'haw_ak_lan_secret', timeoutMs: 30000, allowSelfSignedTls: false,
          })
          await withConfigEnv(configPath, async () => {
            const error = await expectRejectCode(common.getJson('/api/v1/integration/health'), 'UNTRUSTED_TARGET')
            expect(error.message).toContain('目标域名未解析到受信内网地址')
            expect(error.message).not.toContain('haw_ak_lan_secret')
          })
        }
        expect(dnsCalls).toEqual([])
      } finally {
        restoreDns()
      }
    })

    it('enforces pinnedLookup LAN validation when allowLanHostname is true', async () => {
      const common = await loadCommon()
      const mock = await startMock(healthyHandler)
      try {
        const configPath = writeScriptConfig({
          apiBaseUrl: `https://fund.internal:${mock.port}`,
          webBaseUrl: null,
          apiKey: 'haw_ak_pin_secret',
          timeoutMs: 30000,
          allowSelfSignedTls: true,
          allowLanHostname: true,
        })
        for (const answers of [
          [{ address: '8.8.8.8', family: 4 as const }],
          [{ address: '127.0.0.1', family: 4 as const }, { address: '8.8.8.8', family: 4 as const }],
        ]) {
          const restoreDns = patchDns({ 'fund.internal': answers })
          try {
            await withConfigEnv(configPath, async () => {
              const error = await expectRejectCode(common.getJson('/api/v1/integration/health'), 'UNTRUSTED_TARGET')
              expect(error.message).toContain('目标域名未解析到受信内网地址')
              expect(error.message).not.toContain('haw_ak_pin_secret')
            })
          } finally {
            restoreDns()
          }
        }
        expect(mock.requests).toHaveLength(0)

        const restoreLan = patchDns({ 'fund.internal': [{ address: '127.0.0.1', family: 4 }] })
        try {
          await withConfigEnv(configPath, async () => {
            const result = await common.getJson('/api/v1/integration/health')
            expect(result).toEqual(HEALTHY_RESULT)
          })
        } finally {
          restoreLan()
        }
        expect(mock.requests).toHaveLength(1)
      } finally {
        await mock.close()
      }
    })

    it('redacts secrets and clips output tail-safely without splitting UTF-8', async () => {
      const common = await loadCommon()
      const scrubbed = common.safeError(new Error('boom haw_ak_secret Authorization: Bearer token123'))
      expect(scrubbed).not.toContain('haw_ak_')
      expect(scrubbed).not.toContain('token123')
      expect(scrubbed).toContain('***')

      const clipped = common.clipUtf8TailSafe('汉'.repeat(10000), 24576)
      expect(Buffer.byteLength(clipped, 'utf8')).toBeLessThanOrEqual(24576)
      expect(clipped).toContain('汉')
      expect(clipped).toContain('已截断')
      expect(clipped).not.toContain('\uFFFD')
      expect(common.clipUtf8TailSafe('基金规则引擎巡检正常')).toBe('基金规则引擎巡检正常')

      const outOfWindow = common.renderDailyBrief({
        generated_at: '2026-12-18T08:30:00+08:00',
        disclosure_window: { in_window: false, progress_pct: 0, window_start: '2026-10-01', window_end: '2026-12-31', workdays_total: 60, workdays_elapsed: 0 },
        recent_audit_quality: {},
        high_risk_pending: [],
        scanner: { configured: false, running: false },
        truncated: false,
      })
      expect(outOfWindow).toContain('当前不在披露窗口')
      expect(outOfWindow).not.toContain('0%')

      const truncated = common.renderDailyBrief({
        generated_at: '2026-12-18T08:30:00+08:00',
        disclosure_window: { in_window: true, progress_pct: 10, window_start: '2026-10-01', window_end: '2026-12-31', workdays_total: 60, workdays_elapsed: 6 },
        recent_audit_quality: {},
        high_risk_pending: [],
        scanner: { configured: true, running: true },
        truncated: true,
      })
      expect(truncated).toContain('24 KiB')
      expect(truncated).toContain('缩减')
    })
  })

  describe('shell and PowerShell fallbacks', () => {
    it('ships node-free shell scripts with the mandated SCRIPT_DIR resolution', () => {
      for (const name of ['fund-audit-daily-brief.sh', 'fund-audit-health-check.sh']) {
        const source = readFileSync(join('scripts', 'fund-audit', name), 'utf8')
        expect(source.startsWith('#!/usr/bin/env bash')).toBe(true)
        expect(source).toContain('SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)')
        expect(source).toContain('curl')
        expect(source).toContain('awk')
        expect(source).toContain(STATUS_LINE)
        expect(source).not.toMatch(/\bnode\b/)
        expect(source).not.toMatch(/\bpython3?\b/)
        expect(source).not.toMatch(/\bjq\b/)
      }
    })

    it('ships native-only PowerShell scripts using $PSScriptRoot with redirect, origin, LAN, and permission guards', () => {
      for (const name of ['fund-audit-daily-brief.ps1', 'fund-audit-health-check.ps1']) {
        const source = readFileSync(join('scripts', 'fund-audit', name), 'utf8')
        expect(source).toContain('$PSScriptRoot')
        expect(source).toContain('Invoke-WebRequest')
        expect(source).toContain('ConvertFrom-Json')
        expect(source).toMatch(/TimeoutSec\s*=\s*20/)
        expect(source).toMatch(/MaximumRedirection\s*=\s*0/)
        expect(source).toContain('AbsolutePath')
        expect(source).toContain('UserInfo')
        expect(source).toContain('Query')
        expect(source).toContain('Fragment')
        expect(source).toContain('Test-LanAddress')
        expect(source).toContain('allowLanHostname')
        expect(source).toContain('GetHostAddresses')
        expect(source).toContain('GetUnixFileMode')
        expect(source).toContain('NTFS ACL')
        const redirectIdx = source.indexOf('if ($status -ge 300 -and $status -lt 400)')
        expect(redirectIdx).toBeGreaterThan(-1)
        expect(redirectIdx).toBeLessThan(source.indexOf('GetByteCount($bodyText)'))
        expect(redirectIdx).toBeLessThan(source.indexOf('ConvertFrom-Json', redirectIdx))
        expect(source).toContain(STATUS_LINE)
        expect(source).not.toMatch(/\bnode\b/i)
        expect(source).not.toMatch(/\bpython3?\b/i)
        expect(source).not.toMatch(/\bjq\b/i)
        expect(source).not.toMatch(/curl\.exe/i)
      }
    })

    it.runIf(HAS_PWSH)('rejects 302 redirects without following in PowerShell', async () => {
      const mock = await startMock((_req, res) => {
        res.writeHead(302, { location: '/redirect-target' })
        res.end()
      })
      try {
        const profile = makeTempProfile('fund-pwsh-302-')
        const install = runInstaller([...baseArgs(profile, `https://127.0.0.1:${mock.port}`), '--allow-self-signed-tls', '--script-runtime', 'pwsh'], {
          FUND_AUDIT_API_KEY: 'haw_ak_test_only',
        })
        expect(install.status).toBe(0)
        const result = await runPwsh(join(profile, 'scripts', 'fund-audit', 'fund-audit-health-check.ps1'))
        expect(result.status).toBe(1)
        expect(result.stderr).toContain('重定向')
        expect(mock.requests.map(r => r.url)).toEqual(['/api/v1/integration/health'])
      } finally {
        await mock.close()
      }
    }, PWSH_TEST_TIMEOUT_MS)

    it.runIf(HAS_PWSH)('rejects 302 redirects without following in PowerShell daily brief', async () => {
      const mock = await startMock((_req, res) => {
        res.writeHead(302, { location: '/redirect-target' })
        res.end()
      })
      try {
        const profile = makeTempProfile('fund-pwsh-brief-302-')
        const install = runInstaller([...baseArgs(profile, `https://127.0.0.1:${mock.port}`), '--allow-self-signed-tls', '--script-runtime', 'pwsh'], {
          FUND_AUDIT_API_KEY: 'haw_ak_test_only',
        })
        expect(install.status).toBe(0)
        const result = await runPwsh(join(profile, 'scripts', 'fund-audit', 'fund-audit-daily-brief.ps1'))
        expect(result.status).toBe(1)
        expect(result.stderr).toContain('重定向')
        expect(result.stderr).not.toContain('haw_ak_test_only')
        expect(mock.requests.map(r => r.url)).toEqual(['/api/v1/integration/brief/daily'])
      } finally {
        await mock.close()
      }
    }, PWSH_TEST_TIMEOUT_MS)

    it.runIf(HAS_PWSH)('passes healthy envelopes and rejects unhealthy envelopes in PowerShell', async () => {
      const healthy = await makeInstalledProfile(healthyHandler)
      try {
        const result = await runPwsh(join(healthy.profile, 'scripts', 'fund-audit', 'fund-audit-health-check.ps1'))
        expect(result.status).toBe(0)
        expect(firstLine(result.stdout)).toBe(STATUS_LINE)
        expect(lastLine(result.stdout)).toBe('基金规则引擎巡检正常')
        expect(result.stderr.trim()).toBe('')
        expect(Buffer.byteLength(result.stdout, 'utf8')).toBeLessThanOrEqual(24576)
      } finally {
        await healthy.close()
      }

      const staleScanner = await makeInstalledProfile((_req, res) => {
        sendEnvelope(res, 200, { ok: true, result: { ...HEALTHY_RESULT, scanner_configured: true, scanner_running: false } })
      })
      try {
        const result = await runPwsh(join(staleScanner.profile, 'scripts', 'fund-audit', 'fund-audit-health-check.ps1'))
        expect(result.status).toBe(1)
        expect(result.stderr).toContain('扫描器未运行或状态停滞')
      } finally {
        await staleScanner.close()
      }

      const standardMode = await makeInstalledProfile((_req, res) => {
        sendEnvelope(res, 200, { ok: true, result: { ...HEALTHY_RESULT, llm_mode: 'standard' } })
      })
      try {
        const result = await runPwsh(join(standardMode.profile, 'scripts', 'fund-audit', 'fund-audit-health-check.ps1'))
        expect(result.status).toBe(1)
        expect(result.stderr).toContain('服务端未处于零 LLM 模式')
      } finally {
        await standardMode.close()
      }
    }, PWSH_TEST_TIMEOUT_MS)

    it.runIf(HAS_PWSH)('renders daily brief envelopes in PowerShell', async () => {
      const outOfWindow = await makeInstalledProfile((_req, res) => {
        sendEnvelope(res, 200, {
          ok: true,
          result: {
            generated_at: '2026-12-18T08:30:00+08:00',
            disclosure_window: { in_window: false, progress_pct: 0, window_start: '2026-10-01', window_end: '2026-12-31', workdays_total: 60, workdays_elapsed: 0 },
            recent_audit_quality: { workdays: 3 },
            high_risk_pending: [],
            scanner: { configured: false, running: false },
            truncated: false,
          },
        })
      })
      try {
        const result = await runPwsh(join(outOfWindow.profile, 'scripts', 'fund-audit', 'fund-audit-daily-brief.ps1'))
        expect(result.status).toBe(0)
        expect(firstLine(result.stdout)).toBe(STATUS_LINE)
        expect(result.stdout).toContain('当前不在披露窗口')
        expect(result.stdout).not.toContain('0%')
        expect(Buffer.byteLength(result.stdout, 'utf8')).toBeLessThanOrEqual(24576)
      } finally {
        await outOfWindow.close()
      }

      const truncated = await makeInstalledProfile((_req, res) => {
        sendEnvelope(res, 200, {
          ok: true,
          result: {
            generated_at: '2026-12-18T08:30:00+08:00',
            disclosure_window: { in_window: true, progress_pct: 42.5, window_start: '2026-10-01', window_end: '2026-12-31', workdays_total: 60, workdays_elapsed: 25 },
            recent_audit_quality: { workdays: 3 },
            high_risk_pending: [{ report_id: 'report-high-1' }],
            scanner: { configured: true, running: true },
            truncated: true,
          },
        })
      })
      try {
        const result = await runPwsh(join(truncated.profile, 'scripts', 'fund-audit', 'fund-audit-daily-brief.ps1'))
        expect(result.status).toBe(0)
        expect(result.stdout).toContain('24 KiB')
        expect(result.stdout).toContain('缩减')
        expect(Buffer.byteLength(result.stdout, 'utf8')).toBeLessThanOrEqual(24576)
      } finally {
        await truncated.close()
      }
    }, PWSH_TEST_TIMEOUT_MS)

    it('keeps Node automation sources compatible with Node 18', async () => {
      const common = await loadCommon()
      expect(common.AUTOMATION_TIMEOUT_MS).toBe(20000)
      const commonSource = readFileSync(join('scripts', 'fund-audit', 'fund-audit-script-common.mjs'), 'utf8')
      expect(commonSource).toContain('AbortController')
      expect(commonSource).toContain('20000')
      for (const name of ['fund-audit-script-common.mjs', 'fund-audit-daily-brief.mjs', 'fund-audit-health-check.mjs']) {
        const source = readFileSync(join('scripts', 'fund-audit', name), 'utf8')
        expect(source).not.toMatch(/\bObject\.groupBy\b|\bArray\.fromAsync\b|\bglobSync\b|\bPromise\.withResolvers\b|\bimport\.meta\.dirname\b/)
      }
    })

    it('runs the shell health check without Node using .profile-root', async () => {
      if (process.platform === 'win32') return
      const { profile, close } = await makeInstalledProfile(healthyHandler)
      try {
        const script = join(profile, 'scripts', 'fund-audit', 'fund-audit-health-check.sh')
        const result = await runBash(script, makeUnrelatedDirectory())
        expect(result.status).toBe(0)
        expect(firstLine(result.stdout)).toBe(STATUS_LINE)
        expect(lastLine(result.stdout)).toBe('基金规则引擎巡检正常')
        expect(result.stderr.trim()).toBe('')
        expect(Buffer.byteLength(result.stdout, 'utf8')).toBeLessThanOrEqual(24576)
      } finally {
        await close()
      }
    })

    it('fails the shell health check with a Chinese warning on a stale scanner', async () => {
      if (process.platform === 'win32') return
      const { profile, close } = await makeInstalledProfile((_req, res) => {
        sendEnvelope(res, 200, { ok: true, result: { ...HEALTHY_RESULT, scanner_configured: true, scanner_running: false } })
      })
      try {
        const script = join(profile, 'scripts', 'fund-audit', 'fund-audit-health-check.sh')
        const result = await runBash(script, makeUnrelatedDirectory())
        expect(result.status).toBe(1)
        expect(firstLine(result.stdout)).toBe(STATUS_LINE)
        const warning = lastLine(result.stderr)
        expect(warning).toContain('基金规则引擎巡检异常')
        expect(warning).toContain('扫描器未运行或状态停滞')
      } finally {
        await close()
      }
    })

    it('renders the shell daily brief out-of-window notice and truncated notice', async () => {
      if (process.platform === 'win32') return
      const outOfWindow = await makeInstalledProfile((_req, res) => {
        sendEnvelope(res, 200, {
          ok: true,
          result: {
            generated_at: '2026-12-18T08:30:00+08:00',
            disclosure_window: { in_window: false, progress_pct: 0, window_start: '2026-10-01', window_end: '2026-12-31', workdays_total: 60, workdays_elapsed: 0 },
            recent_audit_quality: { workdays: 3 },
            high_risk_pending: [],
            scanner: { configured: false, running: false },
            truncated: false,
          },
        })
      })
      try {
        const result = await runBash(join(outOfWindow.profile, 'scripts', 'fund-audit', 'fund-audit-daily-brief.sh'), makeUnrelatedDirectory())
        expect(result.status).toBe(0)
        expect(firstLine(result.stdout)).toBe(STATUS_LINE)
        expect(result.stdout).toContain('当前不在披露窗口')
        expect(result.stdout).not.toContain('0%')
        expect(Buffer.byteLength(result.stdout, 'utf8')).toBeLessThanOrEqual(24576)
      } finally {
        await outOfWindow.close()
      }

      const truncated = await makeInstalledProfile((_req, res) => {
        sendEnvelope(res, 200, {
          ok: true,
          result: {
            generated_at: '2026-12-18T08:30:00+08:00',
            disclosure_window: { in_window: true, progress_pct: 42.5, window_start: '2026-10-01', window_end: '2026-12-31', workdays_total: 60, workdays_elapsed: 25 },
            recent_audit_quality: { workdays: 3 },
            high_risk_pending: [{ report_id: 'report-high-1' }],
            scanner: { configured: true, running: true },
            truncated: true,
          },
        })
      })
      try {
        const result = await runBash(join(truncated.profile, 'scripts', 'fund-audit', 'fund-audit-daily-brief.sh'), makeUnrelatedDirectory())
        expect(result.status).toBe(0)
        expect(result.stdout).toContain('24 KiB')
        expect(result.stdout).toContain('缩减')
        expect(Buffer.byteLength(result.stdout, 'utf8')).toBeLessThanOrEqual(24576)
      } finally {
        await truncated.close()
      }
    })

    it('fails closed in shell scripts when credential permissions are wider than 0600', async () => {
      if (process.platform === 'win32') return
      const { profile, mock, close } = await makeInstalledProfile(healthyHandler)
      try {
        chmodSync(join(profile, 'fund-audit-client.json'), 0o644)
        for (const name of ['fund-audit-health-check.sh', 'fund-audit-daily-brief.sh']) {
          const result = await runBash(join(profile, 'scripts', 'fund-audit', name), makeUnrelatedDirectory())
          expect(result.status).toBe(1)
          expect(lastLine(result.stderr)).toContain('0600')
        }
        expect(mock.requests).toHaveLength(0)
      } finally {
        await close()
      }
    })

    it('rejects octal, shorthand, integer, hex, and trailing-dot numeric hosts in both shell scripts before curl runs', async () => {
      if (process.platform === 'win32') return
      const { profile, close } = await makeInstalledProfile(healthyHandler)
      const proxySeen: string[] = []
      const proxy = createTcpServer(socket => {
        socket.on('error', () => undefined)
        let data = ''
        socket.on('data', chunk => {
          data += chunk.toString('utf8')
          if (data.includes('\r\n\r\n')) {
            proxySeen.push(data.split('\r\n')[0] ?? '')
            socket.end('HTTP/1.1 403 Forbidden\r\n\r\n')
          }
        })
      })
      await new Promise<void>((resolveListen, rejectListen) => {
        proxy.once('error', rejectListen)
        proxy.listen(0, '127.0.0.1', () => {
          proxy.off('error', rejectListen)
          resolveListen()
        })
      })
      const proxyAddr = proxy.address()
      if (proxyAddr === null || typeof proxyAddr === 'string') {
        await close()
        throw new Error('local proxy did not expose a TCP port')
      }
      const proxyUrl = `http://127.0.0.1:${proxyAddr.port}`
      const proxyEnv = {
        HTTPS_PROXY: proxyUrl,
        https_proxy: proxyUrl,
        ALL_PROXY: proxyUrl,
        all_proxy: proxyUrl,
      }
      try {
        const cases: Array<[string, boolean]> = [
          ['https://010.0.0.1', false],
          ['https://010.0.0.1', true],
          ['https://0127.0.0.1', false],
          ['https://0127.0.0.1', true],
          ['https://0172.020.0.1', false],
          ['https://10.00.0.1', false],
          ['https://[::ffff:010.0.0.1]', false],
          ['https://[::ffff:010.0.0.1]', true],
          ['https://1.1.1', false],
          ['https://1.1.1', true],
          ['https://1.2', true],
          ['https://134744072', false],
          ['https://134744072', true],
          ['https://0x08080808', false],
          ['https://0x08080808', true],
          ['https://0x0a.0.0.1', true],
          ['https://10.0.0.0x1', true],
          ['https://8.8.8.8.', true],
          ['https://10.0.0.1.', true],
          ['https://256.0.0.1', true],
          ['https://foo.123', true],
          ['https://foo.0x1', true],
        ]
        for (const [apiBaseUrl, allowLanHostname] of cases) {
          const configPath = writeScriptConfig({
            apiBaseUrl,
            webBaseUrl: null,
            apiKey: 'haw_ak_test_only',
            timeoutMs: 30000,
            allowSelfSignedTls: true,
            allowLanHostname,
          })
          for (const name of ['fund-audit-health-check.sh', 'fund-audit-daily-brief.sh']) {
            const result = await runBash(
              join(profile, 'scripts', 'fund-audit', name),
              makeUnrelatedDirectory(),
              { FUND_AUDIT_CLIENT_CONFIG: configPath, ...proxyEnv },
            )
            expect(result.status, `${name} ${apiBaseUrl} allowLan=${allowLanHostname}`).toBe(1)
            expect(lastLine(result.stderr), `${name} ${apiBaseUrl}`).toMatch(/受信内网地址/)
            expect(result.stderr, `${name} ${apiBaseUrl}`).not.toContain('无法连接')
          }
        }
        expect(proxySeen).toEqual([])

        // Numeric-leading corporate hostname must still pass URL validation when allowLanHostname=true.
        const allowedConfig = writeScriptConfig({
          apiBaseUrl: 'https://123.internal:8443',
          webBaseUrl: null,
          apiKey: 'haw_ak_test_only',
          timeoutMs: 30000,
          allowSelfSignedTls: true,
          allowLanHostname: true,
        })
        const allowedResult = await runBash(
          join(profile, 'scripts', 'fund-audit', 'fund-audit-health-check.sh'),
          makeUnrelatedDirectory(),
          { FUND_AUDIT_CLIENT_CONFIG: allowedConfig, ...proxyEnv },
        )
        expect(allowedResult.stderr).not.toContain('受信内网地址')
        expect(proxySeen).toEqual(['CONNECT 123.internal:8443 HTTP/1.1'])
      } finally {
        await new Promise<void>(resolveClose => proxy.close(() => resolveClose()))
        await close()
      }
    })

    it('rejects untrusted hosts and non-origin apiBaseUrl in shell scripts before any request', async () => {
      if (process.platform === 'win32') return
      const { profile, port, mock, close } = await makeInstalledProfile(healthyHandler)
      try {
        const cases: Array<[Record<string, unknown>, RegExp]> = [
          [{ apiBaseUrl: 'https://8.8.8.8:8443', allowLanHostname: false }, /受信内网地址/],
          [{ apiBaseUrl: 'https://8.8.8.8:8443', allowLanHostname: true }, /受信内网地址/],
          [{ apiBaseUrl: 'https://[::ffff:8.8.8.8]:8443', allowLanHostname: true }, /受信内网地址/],
          [{ apiBaseUrl: 'https://fund.internal:8443', allowLanHostname: false }, /受信内网地址/],
          [{ apiBaseUrl: `https://127.0.0.1:${port}/api/v1/integration`, allowLanHostname: false }, /纯 origin/],
          [{ apiBaseUrl: `https://127.0.0.1:${port}?x=1`, allowLanHostname: false }, /纯 origin/],
          [{ apiBaseUrl: `https://127.0.0.1:${port}#frag`, allowLanHostname: false }, /纯 origin/],
          [{ apiBaseUrl: `https://user:pass@127.0.0.1:${port}`, allowLanHostname: false }, /凭据/],
        ]
        for (const [override, pattern] of cases) {
          const configPath = writeScriptConfig({
            webBaseUrl: null, apiKey: 'haw_ak_test_only', timeoutMs: 30000, allowSelfSignedTls: true, ...override,
          })
          const result = await runBash(
            join(profile, 'scripts', 'fund-audit', 'fund-audit-health-check.sh'),
            makeUnrelatedDirectory(),
            { FUND_AUDIT_CLIENT_CONFIG: configPath },
          )
          expect(result.status).toBe(1)
          expect(lastLine(result.stderr)).toMatch(pattern)
        }
        expect(mock.requests).toHaveLength(0)
      } finally {
        await close()
      }
    })

    it('unwraps only top-level result in shell scripts and rejects 302 redirects without following', async () => {
      if (process.platform === 'win32') return
      const missingResult = await makeInstalledProfile((_req, res) => {
        sendEnvelope(res, 200, { ok: true })
      })
      try {
        for (const name of ['fund-audit-health-check.sh', 'fund-audit-daily-brief.sh']) {
          const result = await runBash(join(missingResult.profile, 'scripts', 'fund-audit', name), makeUnrelatedDirectory())
          expect(result.status).toBe(1)
          expect(lastLine(result.stderr)).toContain('包络')
        }
      } finally {
        await missingResult.close()
      }

      const outerShadow = await makeInstalledProfile((_req, res) => {
        sendEnvelope(res, 200, {
          ok: true,
          llm_mode: 'zero_llm',
          result: { ...HEALTHY_RESULT, llm_mode: 'standard' },
        })
      })
      try {
        const result = await runBash(join(outerShadow.profile, 'scripts', 'fund-audit', 'fund-audit-health-check.sh'), makeUnrelatedDirectory())
        expect(result.status).toBe(1)
        expect(lastLine(result.stderr)).toContain('服务端未处于零 LLM 模式')
      } finally {
        await outerShadow.close()
      }

      const innerOkFalse = await makeInstalledProfile((_req, res) => {
        sendEnvelope(res, 200, { ok: true, result: { ...HEALTHY_RESULT, ok: false } })
      })
      try {
        const result = await runBash(join(innerOkFalse.profile, 'scripts', 'fund-audit', 'fund-audit-health-check.sh'), makeUnrelatedDirectory())
        expect(result.status).toBe(0)
        expect(lastLine(result.stdout)).toBe('基金规则引擎巡检正常')
      } finally {
        await innerOkFalse.close()
      }

      const redirect = await makeInstalledProfile((req, res) => {
        if (req.url === '/api/v1/integration/health') {
          res.writeHead(302, { location: '/redirect-target' })
          res.end()
          return
        }
        sendEnvelope(res, 200, { ok: true, result: HEALTHY_RESULT })
      })
      try {
        const result = await runBash(join(redirect.profile, 'scripts', 'fund-audit', 'fund-audit-health-check.sh'), makeUnrelatedDirectory())
        expect(result.status).toBe(1)
        expect(lastLine(result.stderr)).toContain('重定向')
        expect(redirect.mock.requests.map(r => r.url)).toEqual(['/api/v1/integration/health'])
      } finally {
        await redirect.close()
      }
    })

    it('keeps the installed automation scripts present in the profile script directory', () => {
      const profile = makeTempProfile('fund-scripts-present-')
      const result = runInstaller(baseArgs(profile, 'https://192.168.1.20:8443'), { FUND_AUDIT_API_KEY: 'haw_ak_test_only' })
      expect(result.status).toBe(0)
      for (const name of [
        'fund-audit-script-common.mjs',
        'fund-audit-daily-brief.mjs', 'fund-audit-daily-brief.sh', 'fund-audit-daily-brief.ps1',
        'fund-audit-health-check.mjs', 'fund-audit-health-check.sh', 'fund-audit-health-check.ps1',
      ]) {
        expect(existsSync(join(profile, 'scripts', 'fund-audit', name))).toBe(true)
      }
    })
  })
})
