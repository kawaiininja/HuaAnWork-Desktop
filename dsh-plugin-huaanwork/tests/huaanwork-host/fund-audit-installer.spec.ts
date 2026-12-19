/**
 * Task 4: role-scoped fund audit installer — missing-directory fail-closed,
 * 0600 dual credentials, `.profile-root` addressing, absolute-path commands,
 * quoting, and the Q-2 operator reference file (never writes the host
 * automation registry).
 */
import { spawn, spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { createServer, type Server } from 'node:https'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { generate } from 'selfsigned'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'

const INSTALLER = fileURLToPath(new URL('../../scripts/fund-audit/init-fund-audit-client.mjs', import.meta.url))

interface BridgeCoreModule {
  loadBridgeConfig: (context: { profileDir: string; slug: string }) => Promise<{ apiKey: string }>
}

async function loadBridgeCore(): Promise<BridgeCoreModule> {
  return import('../../scripts/fund-audit/bridge-core.mjs?installer-spec=' + Date.now()) as Promise<BridgeCoreModule>
}

const tempDirs: string[] = []

function makeTempProfile(prefix = 'fund-installer-'): string {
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

let leafCert = ''
let leafKey = ''

beforeAll(async () => {
  const ca = await generate([{ name: 'commonName', value: 'Fund audit installer test root' }], {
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
      { name: 'subjectAltName', altNames: [{ type: 7, ip: '127.0.0.1' }] },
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

interface InstalledProfileOptions {
  role?: string
  apiKey?: string
  reviewerKey?: string
  runtime?: string
  allowSelfSignedTls?: boolean
  extraArgs?: string[]
}

async function makeInstalledProfile(handler: MockHandler, options: InstalledProfileOptions = {}) {
  const profile = makeTempProfile('fund-installed-')
  const mock = await startMock(handler)
  const env: Record<string, string | undefined> = { FUND_AUDIT_API_KEY: options.apiKey ?? 'haw_ak_test_only' }
  if (options.reviewerKey !== undefined) env.FUND_AUDIT_REVIEWER_API_KEY = options.reviewerKey
  const args = baseArgs(profile, `https://127.0.0.1:${mock.port}`, options.role ?? 'auditor')
  if (options.allowSelfSignedTls !== false) args.push('--allow-self-signed-tls')
  if (options.runtime !== undefined) args.push('--script-runtime', options.runtime)
  if (options.extraArgs !== undefined) args.push(...options.extraArgs)
  const install = runInstaller(args, env)
  if (install.status !== 0) {
    await mock.close()
    throw new Error(`installer failed (${String(install.status)}): ${install.stderr || install.stdout}`)
  }
  return { profile, port: mock.port, mock, close: mock.close, install }
}

function readReferenceList(profile: string): Array<Record<string, unknown>> {
  return JSON.parse(readFileSync(join(profile, 'fund-audit-automations.reference.json'), 'utf8')) as Array<Record<string, unknown>>
}

function readReference(profile: string): Record<string, unknown> {
  const entries = readReferenceList(profile)
  const health = entries[1]
  if (health === undefined) throw new Error('reference file has no second automation entry')
  return health
}

const healthyHandler: MockHandler = (_req, res) => {
  res.writeHead(200, { 'content-type': 'application/json' })
  res.end(JSON.stringify({ ok: true, result: { llm_mode: 'zero_llm', ufa_rules_count: 12, scanner_configured: false, scanner_running: false } }))
}

describe('fund audit installer', () => {
  it('rejects a missing profile and never creates it', () => {
    const missing = join(tmpdir(), `fund-profile-does-not-exist-${Date.now()}`)
    const result = runInstaller(
      ['--profile-dir', missing, '--role', 'auditor', '--api-base-url', 'https://192.168.1.20:8443', '--web-base-url', 'https://192.168.1.20:5173'],
      { FUND_AUDIT_API_KEY: 'haw_ak_test_only' },
    )
    expect(result.status).not.toBe(0)
    expect(existsSync(missing)).toBe(false)
    expect(result.stderr).not.toContain('haw_ak_')
    expect(result.stdout).not.toContain('haw_ak_')
  })

  it('rejects a missing FUND_AUDIT_API_KEY without writing anything', () => {
    const profile = makeTempProfile('fund-no-key-')
    const result = runInstaller(baseArgs(profile, 'https://192.168.1.20:8443'))
    expect(result.status).not.toBe(0)
    expect(existsSync(join(profile, 'fund-audit-client.json'))).toBe(false)
    expect(existsSync(join(profile, 'scripts'))).toBe(false)
    expect(result.stderr).toContain('FUND_AUDIT_API_KEY')
  })

  it.each<[string, (profile: string) => string[], RegExp]>([
    ['unknown role', profile => ['--profile-dir', profile, '--role', 'intern', '--api-base-url', 'https://192.168.1.20:8443'], /角色/],
    ['missing role', profile => ['--profile-dir', profile, '--api-base-url', 'https://192.168.1.20:8443'], /role/],
    ['plain http api base url', profile => ['--profile-dir', profile, '--role', 'auditor', '--api-base-url', 'http://192.168.1.20:8443'], /HTTPS/],
    ['api base url with path', profile => ['--profile-dir', profile, '--role', 'auditor', '--api-base-url', 'https://192.168.1.20:8443/api/v1/integration'], /纯 origin/],
    ['api base url with query', profile => ['--profile-dir', profile, '--role', 'auditor', '--api-base-url', 'https://192.168.1.20:8443?x=1'], /纯 origin/],
    ['api base url with credentials', profile => ['--profile-dir', profile, '--role', 'auditor', '--api-base-url', 'https://user:pass@192.168.1.20:8443'], /凭据/],
    ['unknown flag', profile => [...baseArgs(profile, 'https://192.168.1.20:8443'), '--bogus'], /未知参数/],
    ['unknown script runtime', profile => [...baseArgs(profile, 'https://192.168.1.20:8443'), '--script-runtime', 'python'], /script-runtime|运行时/],
  ])('rejects invalid arguments: %s', (_name, makeArgs, expected) => {
    const profile = makeTempProfile('fund-bad-args-')
    const result = runInstaller(makeArgs(profile), { FUND_AUDIT_API_KEY: 'haw_ak_test_only' })
    expect(result.status).not.toBe(0)
    expect(result.stderr).toMatch(expected)
    expect(result.stderr).not.toContain('haw_ak_')
    expect(existsSync(join(profile, 'fund-audit-client.json'))).toBe(false)
  })

  it('installs scripts, 0600 config, .profile-root and reference from the full argument set', () => {
    const profile = makeTempProfile('fund-install-')
    const result = runInstaller(baseArgs(profile, 'https://192.168.1.20:8443'), { FUND_AUDIT_API_KEY: 'haw_ak_test_only' })
    expect(result.status).toBe(0)

    const scriptsDir = join(profile, 'scripts', 'fund-audit')
    for (const name of [
      'fund-audit-script-common.mjs',
      'fund-audit-daily-brief.mjs', 'fund-audit-daily-brief.sh', 'fund-audit-daily-brief.ps1',
      'fund-audit-health-check.mjs', 'fund-audit-health-check.sh', 'fund-audit-health-check.ps1',
    ]) {
      expect(existsSync(join(scriptsDir, name))).toBe(true)
    }
    expect(readFileSync(join(scriptsDir, '.profile-root'), 'utf8')).toBe(`${realpathSync(profile)}\n`)

    const clientPath = join(profile, 'fund-audit-client.json')
    expect(existsSync(clientPath)).toBe(true)
    expect(existsSync(join(profile, 'fund-audit-reviewer.json'))).toBe(false)
    expect(existsSync(join(profile, 'automations.json'))).toBe(false)
    if (process.platform !== 'win32') expect(statSync(clientPath).mode & 0o777).toBe(0o600)
    const config = JSON.parse(readFileSync(clientPath, 'utf8')) as Record<string, unknown>
    expect(config).toMatchObject({
      apiBaseUrl: 'https://192.168.1.20:8443',
      webBaseUrl: 'https://192.168.1.20:5173',
      apiKey: 'haw_ak_test_only',
      timeoutMs: 30000,
      allowSelfSignedTls: false,
      allowLanHostname: false,
      role: 'auditor',
    })
    expect(config.expires_at).toBeUndefined()
    expect(config.expiresAt).toBeUndefined()

    const reference = readReferenceList(profile)
    expect(reference).toHaveLength(2)
    const expectedKeys = ['command', 'enabled', 'kind', 'name', 'projectId', 'schedule']
    expect(Object.keys(reference[0] ?? {}).sort()).toEqual(expectedKeys)
    expect(Object.keys(reference[1] ?? {}).sort()).toEqual(expectedKeys)
    expect(reference[0]).toMatchObject({
      name: '披露期每日审核简报',
      kind: 'script',
      projectId: null,
      schedule: { kind: 'weekly', days: [1, 2, 3, 4, 5], time: '08:30' },
      enabled: true,
    })
    expect(reference[0]?.command).toBe(`node "${join(scriptsDir, 'fund-audit-daily-brief.mjs')}"`)
    expect(reference[1]).toMatchObject({
      name: '纯规则引擎健康巡检',
      kind: 'script',
      projectId: null,
      schedule: { kind: 'hourly', minute: 0 },
      enabled: true,
    })
    expect(reference[1]?.command).toBe(`node "${join(scriptsDir, 'fund-audit-health-check.mjs')}"`)
    for (const entry of reference) {
      expect(entry).not.toHaveProperty('id')
      expect(entry).not.toHaveProperty('createdAt')
      expect(entry).not.toHaveProperty('nextRunAt')
    }

    expect(result.stdout).toContain('请在 HuaAnWork 自动化界面新建这两条任务；本文件不会被宿主自动读取')
    expect(result.stdout).toContain('披露期每日审核简报')
    expect(result.stdout).toContain('纯规则引擎健康巡检')
    expect(result.stdout).toContain('kind=script')
    expect(result.stdout).toContain('weekly days:[1,2,3,4,5] time:"08:30"')
    expect(result.stdout).toContain('hourly minute:0')
    expect(result.stdout).toContain(`node "${join(scriptsDir, 'fund-audit-daily-brief.mjs')}"`)
    expect(result.stdout).toContain(`node "${join(scriptsDir, 'fund-audit-health-check.mjs')}"`)
    expect(result.stdout).toContain('metrics:read')
    expect(result.stdout).toContain('不能回写')
    expect(result.stdout).toContain('不能导出 KB')
    expect(result.stdout).not.toContain('haw_ak_test_only')
    expect(result.stderr).not.toContain('haw_ak_')
  })

  it('ships the reference template with placeholders and leaves built-in templates untouched', () => {
    const template = JSON.parse(readFileSync('templates/fund-audit/automations.json', 'utf8')) as Array<Record<string, unknown>>
    expect(template).toHaveLength(2)
    expect(template[0]).toMatchObject({
      name: '披露期每日审核简报',
      kind: 'script',
      projectId: null,
      schedule: { kind: 'weekly', days: [1, 2, 3, 4, 5], time: '08:30' },
      command: '__DAILY_COMMAND__',
      enabled: true,
    })
    expect(template[1]).toMatchObject({
      name: '纯规则引擎健康巡检',
      kind: 'script',
      projectId: null,
      schedule: { kind: 'hourly', minute: 0 },
      command: '__HEALTH_COMMAND__',
      enabled: true,
    })
    const builtIn = JSON.parse(readFileSync('templates/automations.json', 'utf8')) as Array<{ name: string }>
    expect(builtIn).toHaveLength(6)
    expect(builtIn.map(item => item.name)).toEqual(['每日投研早报', '周报草稿', '目录整理', '数据巡检', 'CI 状态汇总', '下载归档'])
  })

  it.each(['reviewer', 'rule_admin', 'admin'])('installs separate reviewer and client credentials with 0600 for %s', role => {
    const profile = makeTempProfile(`fund-${role}-dual-`)
    const result = runInstaller(baseArgs(profile, 'https://192.168.1.20:8443', role), {
      FUND_AUDIT_API_KEY: 'haw_ak_client_key',
      FUND_AUDIT_REVIEWER_API_KEY: 'haw_ak_reviewer_key',
    })
    expect(result.status).toBe(0)
    const clientPath = join(profile, 'fund-audit-client.json')
    const reviewerPath = join(profile, 'fund-audit-reviewer.json')
    expect(existsSync(clientPath)).toBe(true)
    expect(existsSync(reviewerPath)).toBe(true)
    if (process.platform !== 'win32') {
      expect(statSync(clientPath).mode & 0o777).toBe(0o600)
      expect(statSync(reviewerPath).mode & 0o777).toBe(0o600)
    }
    const client = JSON.parse(readFileSync(clientPath, 'utf8')) as Record<string, unknown>
    const reviewer = JSON.parse(readFileSync(reviewerPath, 'utf8')) as Record<string, unknown>
    expect(client.apiKey).toBe('haw_ak_client_key')
    expect(reviewer.apiKey).toBe('haw_ak_reviewer_key')
    expect(client.apiKey).not.toBe(reviewer.apiKey)
    expect(client.role).toBe(role)
    expect(reviewer.role).toBe(role)
    for (const config of [client, reviewer]) {
      expect(config.expires_at).toBeUndefined()
      expect(config.expiresAt).toBeUndefined()
    }
    expect(result.stdout).toContain('write_external_issues')
    expect(result.stdout).toContain('30 天')
    if (role === 'reviewer') {
      expect(result.stdout).toContain('不能导出 KB')
      expect(result.stdout).toContain('memory:read 需 ≥3')
    }
    expect(result.stdout).not.toContain('haw_ak_client_key')
    expect(result.stdout).not.toContain('haw_ak_reviewer_key')
    expect(result.stderr).not.toContain('haw_ak_')
  })

  it.each(['reviewer', 'rule_admin', 'admin'])('warns but still installs the client config when the reviewer key is absent for %s', role => {
    const profile = makeTempProfile(`fund-${role}-fallback-`)
    const result = runInstaller(baseArgs(profile, 'https://192.168.1.20:8443', role), {
      FUND_AUDIT_API_KEY: 'haw_ak_client_key',
    })
    expect(result.status).toBe(0)
    expect(existsSync(join(profile, 'fund-audit-client.json'))).toBe(true)
    expect(existsSync(join(profile, 'fund-audit-reviewer.json'))).toBe(false)
    const combined = `${result.stdout}\n${result.stderr}`
    expect(combined).toContain('警告')
    expect(combined).toContain('FUND_AUDIT_REVIEWER_API_KEY')
    expect(combined).not.toContain('haw_ak_client_key')
  })

  it.each(['auditor', 'fund_accountant'])('never writes a reviewer credential file for level-1 role %s', role => {
    const profile = makeTempProfile(`fund-${role}-only-`)
    const result = runInstaller(baseArgs(profile, 'https://192.168.1.20:8443', role), {
      FUND_AUDIT_API_KEY: 'haw_ak_client_key',
      FUND_AUDIT_REVIEWER_API_KEY: 'haw_ak_reviewer_key',
    })
    expect(result.status).toBe(0)
    expect(existsSync(join(profile, 'fund-audit-client.json'))).toBe(true)
    expect(existsSync(join(profile, 'fund-audit-reviewer.json'))).toBe(false)
    const client = JSON.parse(readFileSync(join(profile, 'fund-audit-client.json'), 'utf8')) as Record<string, unknown>
    expect(client.apiKey).toBe('haw_ak_client_key')
  })

  it.each<[string, string]>([
    ['reviewer', 'auditor'],
    ['reviewer', 'fund_accountant'],
    ['rule_admin', 'auditor'],
    ['rule_admin', 'fund_accountant'],
    ['admin', 'auditor'],
    ['admin', 'fund_accountant'],
  ])('fails closed before writing when downgrading %s to %s with an existing reviewer credential file', async (fromRole, toRole) => {
    const profile = makeTempProfile(`fund-downgrade-${fromRole}-${toRole}-`)
    const clientPath = join(profile, 'fund-audit-client.json')
    const reviewerPath = join(profile, 'fund-audit-reviewer.json')
    const installHigh = runInstaller(baseArgs(profile, 'https://192.168.1.20:8443', fromRole), {
      FUND_AUDIT_API_KEY: 'haw_ak_old_client',
      FUND_AUDIT_REVIEWER_API_KEY: 'haw_ak_stale_write_back',
    })
    expect(installHigh.status).toBe(0)
    expect(existsSync(clientPath)).toBe(true)
    expect(existsSync(reviewerPath)).toBe(true)
    const originalClient = readFileSync(clientPath, 'utf8')
    const originalReviewer = readFileSync(reviewerPath, 'utf8')

    const downgrade = runInstaller([...baseArgs(profile, 'https://192.168.1.20:8443', toRole), '--force'], {
      FUND_AUDIT_API_KEY: 'haw_ak_new_readonly',
    })
    expect(downgrade.status).not.toBe(0)
    expect(downgrade.stderr).toContain('fund-audit-reviewer.json')
    expect(downgrade.stderr).toContain('显式删除')
    expect(downgrade.stderr).not.toContain('haw_ak_')
    expect(readFileSync(clientPath, 'utf8')).toBe(originalClient)
    expect(readFileSync(reviewerPath, 'utf8')).toBe(originalReviewer)

    const core = await loadBridgeCore()
    const beforeRemoval = await core.loadBridgeConfig({ profileDir: profile, slug: 'fund-reviewer' })
    expect(beforeRemoval.apiKey).toBe('haw_ak_stale_write_back')

    rmSync(reviewerPath)
    const retry = runInstaller([...baseArgs(profile, 'https://192.168.1.20:8443', toRole), '--force'], {
      FUND_AUDIT_API_KEY: 'haw_ak_new_readonly',
    })
    expect(retry.status).toBe(0)
    expect(existsSync(reviewerPath)).toBe(false)
    const updatedClient = JSON.parse(readFileSync(clientPath, 'utf8')) as Record<string, unknown>
    expect(updatedClient.role).toBe(toRole)
    expect(updatedClient.apiKey).toBe('haw_ak_new_readonly')

    const afterRemoval = await core.loadBridgeConfig({ profileDir: profile, slug: 'fund-reviewer' })
    expect(afterRemoval.apiKey).toBe('haw_ak_new_readonly')
  })

  it('fails closed without --force when a low-privilege install finds a leftover reviewer credential file', () => {
    const profile = makeTempProfile('fund-leftover-reviewer-')
    const reviewerPath = join(profile, 'fund-audit-reviewer.json')
    writeFileSync(reviewerPath, `${JSON.stringify({
      apiBaseUrl: 'https://192.168.1.20:8443',
      webBaseUrl: 'https://192.168.1.20:5173',
      apiKey: 'haw_ak_stale_write_back',
      timeoutMs: 30000,
      allowSelfSignedTls: false,
      allowLanHostname: false,
      role: 'reviewer',
    }, null, 2)}\n`, { mode: 0o600 })
    chmodSync(reviewerPath, 0o600)

    const result = runInstaller(baseArgs(profile, 'https://192.168.1.20:8443', 'auditor'), {
      FUND_AUDIT_API_KEY: 'haw_ak_new_readonly',
    })
    expect(result.status).not.toBe(0)
    expect(result.stderr).toContain('fund-audit-reviewer.json')
    expect(result.stderr).toContain('显式删除')
    expect(result.stderr).not.toContain('haw_ak_')
    expect(existsSync(join(profile, 'fund-audit-client.json'))).toBe(false)
    expect(existsSync(join(profile, 'scripts'))).toBe(false)
    expect(existsSync(join(profile, 'fund-audit-automations.reference.json'))).toBe(false)
  })

  it.each<[string, string[]]>([
    ['literal public IP', ['--api-base-url', 'https://8.8.8.8:8443']],
    ['literal public IP even with --allow-lan-hostname', ['--api-base-url', 'https://8.8.8.8:8443', '--allow-lan-hostname']],
    ['IPv4-mapped public IP', ['--api-base-url', 'https://[::ffff:8.8.8.8]:8443', '--allow-lan-hostname']],
    ['ordinary hostname without --allow-lan-hostname', ['--api-base-url', 'https://fund.internal:8443']],
    ['localhost without --allow-lan-hostname', ['--api-base-url', 'https://localhost:8443']],
  ])('rejects untrusted apiBaseUrl before writing any files: %s', (_name, urlArgs) => {
    const profile = makeTempProfile('fund-untrusted-url-')
    const result = runInstaller(['--profile-dir', profile, '--role', 'auditor', ...urlArgs], {
      FUND_AUDIT_API_KEY: 'haw_ak_test_only',
    })
    expect(result.status).not.toBe(0)
    expect(result.stderr).toContain('目标域名未解析到受信内网地址')
    expect(result.stderr).not.toContain('haw_ak_')
    expect(existsSync(join(profile, 'fund-audit-client.json'))).toBe(false)
    expect(existsSync(join(profile, 'scripts'))).toBe(false)
  })

  it.each<[string, string[], boolean]>([
    ['ordinary hostname with --allow-lan-hostname', ['--api-base-url', 'https://fund.internal:8443', '--allow-lan-hostname'], true],
    ['.local hostname by default', ['--api-base-url', 'https://fund.local:8443'], false],
    ['IPv6 ULA literal by default', ['--api-base-url', 'https://[fd00::1]:8443'], false],
  ])('accepts LAN-policy-compliant apiBaseUrl: %s', (_name, urlArgs, expectedAllowLan) => {
    const profile = makeTempProfile('fund-lan-url-')
    const result = runInstaller(['--profile-dir', profile, '--role', 'auditor', ...urlArgs], {
      FUND_AUDIT_API_KEY: 'haw_ak_test_only',
    })
    expect(result.status).toBe(0)
    const config = JSON.parse(readFileSync(join(profile, 'fund-audit-client.json'), 'utf8')) as Record<string, unknown>
    expect(config.allowLanHostname).toBe(expectedAllowLan)
  })

  it.each<[string, string[]]>([
    ['auditor', ['metrics:read', '不能回写', '不能导出 KB']],
    ['fund_accountant', ['metrics:read', '不能回写', '不能导出 KB']],
    ['reviewer', ['write_external_issues', '不能导出 KB', 'memory:read']],
    ['rule_admin', ['memory:read', 'force_rerun=true', 'KB 导出']],
    ['admin', ['全部']],
  ])('records the role and prints capability guidance for %s', (role, expected) => {
    const profile = makeTempProfile(`fund-role-${role}-`)
    const result = runInstaller(baseArgs(profile, 'https://192.168.1.20:8443', role), {
      FUND_AUDIT_API_KEY: 'haw_ak_test_only',
      ...(role === 'reviewer' ? { FUND_AUDIT_REVIEWER_API_KEY: 'haw_ak_reviewer_only' } : {}),
    })
    expect(result.status).toBe(0)
    const config = JSON.parse(readFileSync(join(profile, 'fund-audit-client.json'), 'utf8')) as Record<string, unknown>
    expect(config.role).toBe(role)
    for (const text of expected) expect(result.stdout).toContain(text)
  })

  it('refuses to overwrite an existing config without --force and requires a same-shape config with --force', () => {
    const profile = makeTempProfile('fund-overwrite-')
    const first = runInstaller(baseArgs(profile, 'https://192.168.1.20:8443'), { FUND_AUDIT_API_KEY: 'haw_ak_first' })
    expect(first.status).toBe(0)
    const clientPath = join(profile, 'fund-audit-client.json')
    const original = readFileSync(clientPath, 'utf8')

    const second = runInstaller(baseArgs(profile, 'https://192.168.1.21:8443'), { FUND_AUDIT_API_KEY: 'haw_ak_second' })
    expect(second.status).not.toBe(0)
    expect(readFileSync(clientPath, 'utf8')).toBe(original)
    expect(second.stderr).not.toContain('haw_ak_')

    const forced = runInstaller([...baseArgs(profile, 'https://192.168.1.21:8443'), '--force'], { FUND_AUDIT_API_KEY: 'haw_ak_second' })
    expect(forced.status).toBe(0)
    const updated = JSON.parse(readFileSync(clientPath, 'utf8')) as Record<string, unknown>
    expect(updated.apiBaseUrl).toBe('https://192.168.1.21:8443')
    expect(updated.apiKey).toBe('haw_ak_second')
    if (process.platform !== 'win32') expect(statSync(clientPath).mode & 0o777).toBe(0o600)

    const unrelatedProfile = makeTempProfile('fund-force-invalid-')
    const unrelatedPath = join(unrelatedProfile, 'fund-audit-client.json')
    writeFileSync(unrelatedPath, '{"unrelated":true}\n', { mode: 0o600 })
    chmodSync(unrelatedPath, 0o600)
    const unrelated = runInstaller([...baseArgs(unrelatedProfile, 'https://192.168.1.20:8443'), '--force'], { FUND_AUDIT_API_KEY: 'haw_ak_third' })
    expect(unrelated.status).not.toBe(0)
    expect(readFileSync(unrelatedPath, 'utf8')).toBe('{"unrelated":true}\n')

    writeFileSync(unrelatedPath, 'not json', { mode: 0o600 })
    chmodSync(unrelatedPath, 0o600)
    const notJson = runInstaller([...baseArgs(unrelatedProfile, 'https://192.168.1.20:8443'), '--force'], { FUND_AUDIT_API_KEY: 'haw_ak_third' })
    expect(notJson.status).not.toBe(0)
    expect(readFileSync(unrelatedPath, 'utf8')).toBe('not json')
  })

  it('uses the platform default profile with --profile-dir omitted and still requires it to exist', () => {
    const fakeHome = makeTempProfile('fund-home-')
    const env = { HOME: fakeHome, USERPROFILE: fakeHome, FUND_AUDIT_API_KEY: 'haw_ak_test_only' }
    const missing = runInstaller(['--role', 'auditor', '--api-base-url', 'https://192.168.1.20:8443'], env)
    expect(missing.status).not.toBe(0)
    expect(existsSync(join(fakeHome, '.huaanwork'))).toBe(false)

    const defaultProfile = join(fakeHome, '.huaanwork', 'profiles', 'desktop')
    mkdirSync(defaultProfile, { recursive: true })
    const ok = runInstaller(['--role', 'auditor', '--api-base-url', 'https://192.168.1.20:8443'], env)
    expect(ok.status).toBe(0)
    expect(existsSync(join(defaultProfile, 'fund-audit-client.json'))).toBe(true)
  })

  it('supports --script-runtime shell and pwsh with the required absolute command forms', () => {
    const shellProfile = makeTempProfile('fund-runtime-shell-')
    const shellInstall = runInstaller([...baseArgs(shellProfile, 'https://192.168.1.20:8443'), '--script-runtime', 'shell'], { FUND_AUDIT_API_KEY: 'haw_ak_test_only' })
    expect(shellInstall.status).toBe(0)
    const shellDir = join(shellProfile, 'scripts', 'fund-audit')
    const shellRef = readReferenceList(shellProfile)
    expect(shellRef[0]?.command).toBe(`bash "${join(shellDir, 'fund-audit-daily-brief.sh')}"`)
    expect(shellRef[1]?.command).toBe(`bash "${join(shellDir, 'fund-audit-health-check.sh')}"`)

    const pwshProfile = makeTempProfile('fund-runtime-pwsh-')
    const pwshInstall = runInstaller([...baseArgs(pwshProfile, 'https://192.168.1.20:8443'), '--script-runtime', 'pwsh'], { FUND_AUDIT_API_KEY: 'haw_ak_test_only' })
    expect(pwshInstall.status).toBe(0)
    const pwshDir = join(pwshProfile, 'scripts', 'fund-audit')
    const pwshRef = readReferenceList(pwshProfile)
    expect(pwshRef[0]?.command).toBe(`& "${join(pwshDir, 'fund-audit-daily-brief.ps1')}"`)
    expect(pwshRef[1]?.command).toBe(`& "${join(pwshDir, 'fund-audit-health-check.ps1')}"`)
  })

  it('quotes and escapes absolute command paths with spaces, dollars, quotes and backticks', () => {
    const prefix = process.platform === 'win32' ? 'fund profile $x-' : 'fund profile $x `y"-'
    const profile = makeTempProfile(prefix)
    const result = runInstaller(baseArgs(profile, 'https://192.168.1.20:8443'), { FUND_AUDIT_API_KEY: 'haw_ak_test_only' })
    expect(result.status).toBe(0)
    const script = join(profile, 'scripts', 'fund-audit', 'fund-audit-health-check.mjs')
    const expected = process.platform === 'win32'
      ? 'node "' + script.replace(/[`"$]/g, char => '`' + char) + '"'
      : 'node "' + script.replace(/[\\"$`]/g, char => '\\' + char) + '"'
    expect(readReference(profile).command).toBe(expected)
  })

  it('never writes the host automation registry even when one already exists', () => {
    const profile = makeTempProfile('fund-registry-')
    const existing = `${JSON.stringify({
      automations: [{
        id: 'existing-task',
        projectId: null,
        name: '已有任务',
        kind: 'script',
        schedule: { kind: 'hourly', minute: 15 },
        command: 'node existing.mjs',
        createdAt: 1,
        nextRunAt: 999,
      }],
    }, null, 2)}\n`
    writeFileSync(join(profile, 'automations.json'), existing)
    const result = runInstaller(baseArgs(profile, 'https://192.168.1.20:8443'), { FUND_AUDIT_API_KEY: 'haw_ak_test_only' })
    expect(result.status).toBe(0)
    expect(readFileSync(join(profile, 'automations.json'), 'utf8')).toBe(existing)
    expect(readReferenceList(profile)).toHaveLength(2)
    expect(result.stdout).toContain('本文件不会被宿主自动读取')
  })

  it('runs from an unrelated cwd using .profile-root and absolute script path', async () => {
    const { profile, mock, close } = await makeInstalledProfile(healthyHandler)
    try {
      const script = join(profile, 'scripts', 'fund-audit', 'fund-audit-health-check.mjs')
      const result = await runNode(script, makeUnrelatedDirectory())
      expect(result.status).toBe(0)
      expect(readReference(profile).command).toBe(`node "${script}"`)
      expect(mock.requests[0]).toEqual({ url: '/api/v1/integration/health', authorization: 'Bearer haw_ak_test_only' })
    } finally {
      await close()
    }
  })
})
