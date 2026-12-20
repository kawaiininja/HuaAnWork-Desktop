/**
 * Task 1: fund audit bridge core — exact anchor, dual credentials, and a
 * DNS-rebinding-resistant HTTP kernel.
 *
 * `bridge-core.mjs` is an untyped ESM script, so `loadCore()` dynamically
 * imports it with a query string for a fresh module instance per test.
 */
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { connect, Server as NetServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { EventEmitter } from 'node:events'
import dns from 'node:dns'
import https from 'node:https'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { createServer } from 'node:https'
import { parseAgentPackageManifest, readUnsignedPackageFiles } from '@huaanwork/agent-package-format'
import { validateAgentPackageFiles } from '@huaanwork/agent-package-format/digest'
import { generate } from 'selfsigned'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

async function loadCore() {
  // spec 位于 tests/huaanwork-host/，脚本位于 scripts/fund-audit/，须回退两级
  return import('../../scripts/fund-audit/bridge-core.mjs?test=' + Date.now())
}

const BRIDGE_SOURCE = fileURLToPath(new URL('../../scripts/fund-audit/bridge-core.mjs', import.meta.url))

const tempRoots: string[] = []

function tempRoot() {
  const dir = mkdtempSync(join(tmpdir(), 'fund-bridge-'))
  tempRoots.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of tempRoots.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function createAgentPackage(root: string, slug: string, manifestSlug = slug) {
  const pkgDir = join(root, 'agents', slug)
  const mcp = join(pkgDir, 'tools', 'mcp')
  mkdirSync(mcp, { recursive: true })
  const serverPath = join(mcp, 'server.mjs')
  writeFileSync(serverPath, '// fixture')
  const agentJson = join(pkgDir, 'agent.json')
  writeFileSync(agentJson, JSON.stringify({ slug: manifestSlug }))
  return { pkgDir, mcp, serverPath, agentJson }
}

function writeConfig(root: string, fileName: string, config: Record<string, unknown>, mode = 0o600) {
  const filePath = join(root, fileName)
  writeFileSync(filePath, JSON.stringify(config, null, 2))
  chmodSync(filePath, mode)
  return filePath
}

function validConfig(overrides: Record<string, unknown> = {}) {
  return {
    apiBaseUrl: 'https://192.168.1.20:8443',
    webBaseUrl: 'https://192.168.1.20:5173',
    apiKey: 'haw_ak_test_only_client',
    timeoutMs: 30000,
    allowSelfSignedTls: false,
    allowLanHostname: false,
    ...overrides,
  }
}

async function setupBridge(
  core: Record<string, any>,
  slug = 'fund-recon',
  overrides: Record<string, unknown> = {},
  mode = 0o600,
) {
  const root = tempRoot()
  const pkg = createAgentPackage(root, slug)
  const configPath = writeConfig(root, 'fund-audit-client.json', validConfig(overrides), mode)
  const context = await core.resolveBridgeContext(pathToFileURL(pkg.serverPath).href)
  return { root, pkg, context, configPath }
}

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

interface StubRequest extends EventEmitter {
  write(chunk?: unknown): void
  end(chunk?: unknown): void
  destroy(): void
  setTimeout(timeout?: number): void
}

function stubHttpsRequest() {
  const original = https.request
  const records: Array<{
    options: Record<string, any>
    callback: (response: EventEmitter & Record<string, any>) => void
    request: StubRequest
  }> = []
  ;(https as unknown as { request: typeof https.request }).request = ((
    options: Record<string, any>,
    callback: (response: EventEmitter & Record<string, any>) => void,
  ) => {
    const request = new EventEmitter() as StubRequest
    request.write = () => {}
    request.setTimeout = () => {}
    request.destroy = () => {}
    request.end = () => {}
    records.push({ options, callback, request })
    return request
  }) as unknown as typeof https.request
  return {
    records,
    restore() {
      ;(https as unknown as { request: typeof https.request }).request = original
    },
  }
}

function stubHttpsResponse(statusCode: number, body: string, headers: Record<string, string> = {}) {
  const original = https.request
  const requests: Array<Record<string, any>> = []
  ;(https as unknown as { request: typeof https.request }).request = ((
    options: Record<string, any>,
    callback: (response: EventEmitter & Record<string, any>) => void,
  ) => {
    const request = new EventEmitter() as StubRequest
    request.write = () => {}
    request.setTimeout = () => {}
    request.destroy = () => {}
    request.end = () => {
      const response = new EventEmitter() as EventEmitter & Record<string, any>
      response.statusCode = statusCode
      response.headers = headers
      response.resume = () => {}
      response.destroy = () => {}
      response.setEncoding = () => {}
      process.nextTick(() => {
        callback(response)
        if (!(statusCode >= 300 && statusCode < 400)) {
          process.nextTick(() => {
            if (body.length > 0) response.emit('data', Buffer.from(body, 'utf8'))
            response.emit('end')
          })
        }
      })
    }
    requests.push({ options, request })
    return request
  }) as unknown as typeof https.request
  return {
    requests,
    restore() {
      ;(https as unknown as { request: typeof https.request }).request = original
    },
  }
}

function envelopeWithSize(totalBytes: number) {
  const skeleton = JSON.stringify({ ok: true, result: { pad: '' } })
  const padLength = totalBytes - Buffer.byteLength(skeleton, 'utf8')
  if (padLength < 0) throw new Error('envelope skeleton is larger than the requested size')
  const body = JSON.stringify({ ok: true, result: { pad: 'x'.repeat(padLength) } })
  expect(Buffer.byteLength(body, 'utf8')).toBe(totalBytes)
  return body
}

let leafCert = ''
let leafKey = ''

beforeAll(async () => {
  const ca = await generate([{ name: 'commonName', value: 'Fund audit bridge test root' }], {
    algorithm: 'sha256',
    keyType: 'ec',
    extensions: [
      { name: 'basicConstraints', cA: true, critical: true },
      { name: 'keyUsage', keyCertSign: true, cRLSign: true, critical: true },
    ],
  })
  const leaf = await generate([{ name: 'commonName', value: 'fund.local' }], {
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
          { type: 2, value: 'fund.local' },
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

function createHttpsFixture(handler: (req: IncomingMessage, res: ServerResponse) => void) {
  const state: {
    connections: number
    requests: Array<{ url: string | undefined; host: string | undefined; authorization: string | undefined }>
    servername: string | false | null | undefined
  } = { connections: 0, requests: [], servername: undefined }
  const server = createServer({ key: leafKey, cert: leafCert }, (req, res) => {
    state.requests.push({ url: req.url, host: req.headers.host, authorization: req.headers.authorization })
    handler(req, res)
  })
  server.on('connection', () => {
    state.connections += 1
  })
  server.on('secureConnection', socket => {
    state.servername = socket.servername
  })
  server.on('clientError', () => {})
  server.on('tlsClientError', () => {})
  const started = new Promise<number>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject)
      const address = server.address()
      if (address === null || typeof address === 'string') {
        reject(new Error('test server did not expose a TCP address'))
        return
      }
      resolve(address.port)
    })
  })
  return {
    server,
    state,
    started,
    close() {
      return new Promise<void>(resolve => {
        try {
          server.close(() => resolve())
          server.closeAllConnections()
        } catch {
          resolve()
        }
      })
    },
  }
}

it('derives profile only from an exact agents/<slug>/tools/mcp anchor', async () => {
  const root = mkdtempSync(join(tmpdir(), 'fund-bridge-'))
  const mcp = join(root, 'agents', 'fund-recon', 'tools', 'mcp')
  mkdirSync(mcp, { recursive: true })
  writeFileSync(join(mcp, 'server.mjs'), '// fixture')
  writeFileSync(join(root, 'agents', 'fund-recon', 'agent.json'), JSON.stringify({ slug: 'fund-recon' }))
  const core = await loadCore()
  expect((await core.resolveBridgeContext(pathToFileURL(join(mcp, 'server.mjs')).href)).profileDir).toBe(root)
})

it.each([
  ['literal public IP', 'https://8.8.8.8', false],
  ['RFC1918', 'https://192.168.1.20:8443', true],
  ['IPv6 ULA', 'https://[fd00::1]', true],
  ['ordinary hostname', 'https://fund.internal', false],
  ['local hostname', 'https://fund.local', true],
])('validates default LAN policy: %s', async (_name, url, expected) => {
  const core = await loadCore()
  expect(core.isDefaultLanUrl(new URL(url))).toBe(expected)
})

it('rejects unknown slugs, missing manifests, and non-agents anchors with Chinese errors', async () => {
  const core = await loadCore()
  const wrongSlugRoot = tempRoot()
  const wrongSlug = createAgentPackage(wrongSlugRoot, 'fund-recon', 'not-a-fund-package')
  await expect(core.resolveBridgeContext(pathToFileURL(wrongSlug.serverPath).href)).rejects.toThrow(
    '智能体包 slug 与基金审校包不匹配',
  )

  const wrongParentRoot = tempRoot()
  const wrongPackage = createAgentPackage(wrongParentRoot, 'fund-recon')
  const nonAgents = join(wrongParentRoot, 'extensions', 'fund-recon')
  mkdirSync(join(nonAgents, 'tools', 'mcp'), { recursive: true })
  const nonAgentsServer = join(nonAgents, 'tools', 'mcp', 'server.mjs')
  writeFileSync(nonAgentsServer, '// fixture')
  writeFileSync(join(nonAgents, 'agent.json'), JSON.stringify({ slug: 'fund-recon' }))
  expect(wrongPackage.serverPath).toContain('agents')
  await expect(core.resolveBridgeContext(pathToFileURL(nonAgentsServer).href)).rejects.toThrow(
    '智能体包锚点无效，请重新安装基金审校包',
  )

  const missingManifestRoot = tempRoot()
  const missingMcp = join(missingManifestRoot, 'agents', 'fund-recon', 'tools', 'mcp')
  mkdirSync(missingMcp, { recursive: true })
  const missingServer = join(missingMcp, 'server.mjs')
  writeFileSync(missingServer, '// fixture')
  await expect(core.resolveBridgeContext(pathToFileURL(missingServer).href)).rejects.toThrow(
    '智能体包锚点无效，请重新安装基金审校包',
  )

  const wrongDepthRoot = tempRoot()
  const shallow = join(wrongDepthRoot, 'agents', 'fund-recon', 'tools', 'server.mjs')
  mkdirSync(join(wrongDepthRoot, 'agents', 'fund-recon', 'tools'), { recursive: true })
  writeFileSync(shallow, '// fixture')
  writeFileSync(join(wrongDepthRoot, 'agents', 'fund-recon', 'agent.json'), JSON.stringify({ slug: 'fund-recon' }))
  await expect(core.resolveBridgeContext(pathToFileURL(shallow).href)).rejects.toThrow(
    '智能体包锚点无效，请重新安装基金审校包',
  )
})

it('exposes the frozen four-package tool map', async () => {
  const core = await loadCore()
  expect(Object.keys(core.PACKAGE_TOOLS)).toEqual(['fund-recon', 'fund-compliance', 'fund-typo', 'fund-reviewer'])
  expect(Object.isFrozen(core.PACKAGE_TOOLS)).toBe(true)
  expect([...core.PACKAGE_TOOLS['fund-recon']]).toHaveLength(8)
  expect([...core.PACKAGE_TOOLS['fund-typo']]).toEqual(['get_sections_toc', 'get_sections_text'])
  expect([...core.PACKAGE_TOOLS['fund-reviewer']]).toContain('write_external_issues')
  expect([...core.PACKAGE_TOOLS['fund-reviewer']]).toContain('get_sections_toc')
})

it('keeps localhost aliases out of the default LAN policy while keeping CIDR boundaries exact', async () => {
  const core = await loadCore()
  for (const url of [
    'https://localhost',
    'https://api.localhost',
    'https://local',
    'https://fund.local.attacker.example',
    'https://172.32.0.1',
    'https://[::ffff:8.8.8.8]',
    'https://[fec0::1]',
  ]) {
    expect(core.isDefaultLanUrl(new URL(url))).toBe(false)
  }
  for (const url of [
    'https://127.0.0.1',
    'https://10.1.2.3',
    'https://172.16.0.1',
    'https://172.31.255.255',
    'https://169.254.10.1',
    'https://sub.fund.local',
    'https://[::1]',
    'https://[fe80::1]',
    'https://[::ffff:192.168.1.9]',
  ]) {
    expect(core.isDefaultLanUrl(new URL(url))).toBe(true)
  }
})

it.each<[string, boolean]>([
  ['127.0.0.1', true],
  ['10.1.2.3', true],
  ['172.16.0.1', true],
  ['172.31.255.255', true],
  ['172.32.0.1', false],
  ['192.168.1.20', true],
  ['169.254.10.1', true],
  ['8.8.8.8', false],
  ['::1', true],
  ['fd00::1', true],
  ['fc00::1', true],
  ['fe80::1', true],
  ['fec0::1', false],
  ['::ffff:192.168.1.1', true],
  ['::ffff:c0a8:101', true],
  ['::ffff:8.8.8.8', false],
  ['fund.local', false],
  ['', false],
])('classifies LAN address %s -> %s', async (address, expected) => {
  const core = await loadCore()
  expect(core.isLanAddress(address)).toBe(expected)
})

describe('credential configuration', () => {
  it('loads a 0600 client credential anchored in the profile', async () => {
    const core = await loadCore()
    const { context } = await setupBridge(core, 'fund-typo')
    const config = await core.loadBridgeConfig(context)
    expect(config.apiKey).toBe('haw_ak_test_only_client')
    expect(config.apiBaseUrl).toBe('https://192.168.1.20:8443')
    expect(config.timeoutMs).toBe(30000)
    expect(config.allowSelfSignedTls).toBe(false)
    expect(config.allowLanHostname).toBe(false)
  })

  it('loads its own credential when imported from the anchored mcp directory', async () => {
    const root = tempRoot()
    const pkg = createAgentPackage(root, 'fund-typo')
    copyFileSync(BRIDGE_SOURCE, pkg.serverPath)
    writeConfig(root, 'fund-audit-client.json', validConfig({ apiKey: 'haw_ak_anchored_key' }))
    const anchored = await import(pathToFileURL(pkg.serverPath).href + '?test=' + Date.now())
    expect((await anchored.resolveBridgeContext(pathToFileURL(pkg.serverPath).href)).profileDir).toBe(root)
    expect((await anchored.loadBridgeConfig()).apiKey).toBe('haw_ak_anchored_key')
  })

  it('fails closed when POSIX credential permissions are wider than 0600', async () => {
    if (process.platform === 'win32') return
    const core = await loadCore()
    const root = tempRoot()
    const pkg = createAgentPackage(root, 'fund-recon')
    writeConfig(root, 'fund-audit-client.json', validConfig({ apiKey: 'haw_ak_permissive_key' }), 0o644)
    const context = await core.resolveBridgeContext(pathToFileURL(pkg.serverPath).href)
    const error = await core.loadBridgeConfig(context).then(() => null, (caught: unknown) => caught)
    expect(error).toBeTruthy()
    expect(String(error)).toMatch(/0600|权限/)
    expect(String(error)).not.toContain('haw_ak_permissive_key')
    expect(String(error)).not.toContain(root)
  })

  it('fails closed with a Chinese configuration error when the credential file is missing', async () => {
    const core = await loadCore()
    const root = tempRoot()
    const pkg = createAgentPackage(root, 'fund-recon')
    const context = await core.resolveBridgeContext(pathToFileURL(pkg.serverPath).href)
    const error = await core.loadBridgeConfig(context).then(() => null, (caught: unknown) => caught)
    expect(error).toBeTruthy()
    expect(String(error)).toMatch(/凭证配置/)
    expect(String(error)).not.toContain(root)
  })

  it('prefers the reviewer credential for fund-reviewer and falls back to the client credential', async () => {
    const core = await loadCore()
    const root = tempRoot()
    const pkg = createAgentPackage(root, 'fund-reviewer')
    const context = await core.resolveBridgeContext(pathToFileURL(pkg.serverPath).href)
    writeConfig(root, 'fund-audit-client.json', validConfig({ apiKey: 'haw_ak_client_only' }))
    const reviewerPath = writeConfig(root, 'fund-audit-reviewer.json', validConfig({ apiKey: 'haw_ak_reviewer_only' }))
    expect((await core.loadBridgeConfig(context)).apiKey).toBe('haw_ak_reviewer_only')
    rmSync(reviewerPath)
    expect((await core.loadBridgeConfig(context)).apiKey).toBe('haw_ak_client_only')

    const reconRoot = tempRoot()
    const reconPkg = createAgentPackage(reconRoot, 'fund-recon')
    const reconContext = await core.resolveBridgeContext(pathToFileURL(reconPkg.serverPath).href)
    writeConfig(reconRoot, 'fund-audit-client.json', validConfig({ apiKey: 'haw_ak_recon_client' }))
    writeConfig(reconRoot, 'fund-audit-reviewer.json', validConfig({ apiKey: 'haw_ak_recon_reviewer' }))
    expect((await core.loadBridgeConfig(reconContext)).apiKey).toBe('haw_ak_recon_client')
  })

  it.each<[string, Record<string, unknown>]>([
    ['path prefix', { apiBaseUrl: 'https://192.168.1.20:8443/api/v1/integration' }],
    ['query', { apiBaseUrl: 'https://192.168.1.20:8443/?x=1' }],
    ['hash', { apiBaseUrl: 'https://192.168.1.20:8443/#frag' }],
    ['plain HTTP', { apiBaseUrl: 'http://192.168.1.20:8443' }],
    ['timeout below minimum', { timeoutMs: 999 }],
    ['timeout above maximum', { timeoutMs: 45001 }],
    ['blank apiKey', { apiKey: '' }],
    ['non-boolean allowLanHostname', { allowLanHostname: 'yes' }],
  ])('fails closed on invalid configuration: %s', async (_name, overrides) => {
    const core = await loadCore()
    const { context } = await setupBridge(core, 'fund-recon', overrides)
    const error = await core.loadBridgeConfig(context).then(() => null, (caught: unknown) => caught)
    expect(error).toBeTruthy()
    expect(String(error)).toMatch(/[\u4e00-\u9fff]/)
    expect(String(error)).not.toContain('haw_ak_test_only_client')
  })
})

describe('safeError redaction', () => {
  it('removes raw api keys, Authorization values, and config paths', async () => {
    const core = await loadCore()
    const secret = 'haw_ak_super_secret_value'
    const configPath = '/tmp/fund-profile/fund-audit-client.json'
    const sanitized = core.safeError(
      new Error(`请求失败 ${secret} Authorization: Bearer ${secret} 配置 ${configPath}`),
    )
    expect(typeof sanitized).toBe('string')
    expect(sanitized).not.toContain(secret)
    expect(sanitized).not.toMatch(/Bearer\s+haw_ak_/)
    expect(sanitized).not.toContain(configPath)
    expect(sanitized).toContain('请求失败')
  })
})

describe('requestIntegration transport seam', () => {
  it('builds origin + /api/v1/integration URL, sends credentials, and returns only result', async () => {
    const core = await loadCore()
    const { context } = await setupBridge(core, 'fund-recon', {
      apiBaseUrl: 'https://192.168.1.20:8443',
      apiKey: 'haw_ak_transport_secret',
    })
    const calls: Array<{ url: URL; init: Record<string, any> }> = []
    const transport = async (url: URL, init: Record<string, any>) => {
      calls.push({ url, init })
      return { status: 200, body: JSON.stringify({ ok: true, result: { llm_mode: 'zero_llm' } }) }
    }
    const result = await core.requestIntegration('/reports/R-1/summary', undefined, { context, transport })
    expect(result).toEqual({ llm_mode: 'zero_llm' })
    expect(calls).toHaveLength(1)
    expect(calls[0]!.url.href).toBe('https://192.168.1.20:8443/api/v1/integration/reports/R-1/summary')
    expect(calls[0]!.init.method).toBe('GET')
    expect(calls[0]!.init.headers.Authorization).toBe('Bearer haw_ak_transport_secret')
    expect(calls[0]!.init.headers.Host).toBe('192.168.1.20:8443')
    expect(calls[0]!.init.body).toBeUndefined()

    const postCalls: Array<{ url: URL; init: Record<string, any> }> = []
    const postTransport = async (url: URL, init: Record<string, any>) => {
      postCalls.push({ url, init })
      return { status: 200, body: JSON.stringify({ ok: true, result: { created: 1 } }) }
    }
    const posted = await core.requestIntegration(
      '/reports/R-1/external-issues',
      { issues: [], sync_mode: 'diff' },
      { context, transport: postTransport, method: 'POST' },
    )
    expect(posted).toEqual({ created: 1 })
    expect(postCalls[0]!.init.method).toBe('POST')
    expect(JSON.parse(postCalls[0]!.init.body)).toEqual({ issues: [], sync_mode: 'diff' })
    expect(postCalls[0]!.init.headers['Content-Type']).toContain('application/json')
  })

  it('maps ok:false envelopes and non-2xx responses to sanitized errors with code', async () => {
    const core = await loadCore()
    const { context } = await setupBridge(core, 'fund-reviewer', { apiKey: 'haw_ak_envelope_secret' })
    const envelopeError = {
      status: 500,
      body: JSON.stringify({
        ok: false,
        code: 'MEMORY_ITEM_TOO_LARGE',
        error: '单条 confirmed 记忆超出 24576 字节上限：a.md',
      }),
    }
    const first = await core
      .requestIntegration('/reports/R-1/summary', undefined, { context, transport: async () => envelopeError })
      .then(() => null, (caught: Record<string, any>) => caught)
    expect(first).toBeTruthy()
    expect(first.code).toBe('MEMORY_ITEM_TOO_LARGE')
    expect(first.message).toContain('单条 confirmed 记忆超出 24576 字节上限：a.md')
    expect(first.error).toContain('单条 confirmed 记忆超出 24576 字节上限：a.md')

    const forbidden = await core
      .requestIntegration('/reports/R-1/summary', undefined, {
        context,
        transport: async () => ({ status: 403, body: 'Forbidden' }),
      })
      .then(() => null, (caught: Record<string, any>) => caught)
    expect(forbidden).toBeTruthy()
    expect(forbidden.code).toBe('HTTP_403')
    expect(forbidden.message).toContain('403')
    expect(String(forbidden)).not.toContain('haw_ak_envelope_secret')
  })

  it('redacts credentials echoed by upstream errors or thrown by the transport', async () => {
    const core = await loadCore()
    const { context, configPath } = await setupBridge(core, 'fund-recon', {
      apiKey: 'haw_ak_echo_secret',
    })
    const echoed = await core
      .requestIntegration('/reports/R-1/summary', undefined, {
        context,
        transport: async () => ({
          status: 500,
          body: JSON.stringify({
            ok: false,
            code: 'UPSTREAM_FAIL',
            error: `上游失败 Authorization: Bearer haw_ak_echo_secret 配置 ${configPath}`,
          }),
        }),
      })
      .then(() => null, (caught: Record<string, any>) => caught)
    expect(echoed.code).toBe('UPSTREAM_FAIL')
    expect(echoed.message).toContain('上游失败')
    expect(String(echoed)).not.toContain('haw_ak_echo_secret')
    expect(String(echoed)).not.toContain(configPath)

    const thrown = await core
      .requestIntegration('/reports/R-1/summary', undefined, {
        context,
        transport: async () => {
          throw new Error(`socket boom haw_ak_echo_secret Authorization: Bearer haw_ak_echo_secret`)
        },
      })
      .then(() => null, (caught: unknown) => caught)
    expect(thrown).toBeTruthy()
    expect(String(thrown)).not.toContain('haw_ak_echo_secret')
  })

  it('validates an explicit config object before invoking an injected transport', async () => {
    const core = await loadCore()
    const calls: string[] = []
    const transport = async (url: URL) => {
      calls.push(url.href)
      return { status: 200, body: JSON.stringify({ ok: true, result: { ok: 1 } }) }
    }
    const result = await core.requestIntegration('/health', undefined, {
      config: { apiBaseUrl: 'https://192.168.1.20:8443', apiKey: 'haw_ak_direct_config' },
      transport,
    })
    expect(result).toEqual({ ok: 1 })
    expect(calls).toEqual(['https://192.168.1.20:8443/api/v1/integration/health'])
    const invalid = await core
      .requestIntegration('/health', undefined, {
        config: { apiBaseUrl: 'https://192.168.1.20:8443/api/v1/integration', apiKey: 'haw_ak_direct_config' },
        transport,
      })
      .then(() => null, (caught: unknown) => caught)
    expect(invalid).toBeTruthy()
    expect(String(invalid)).not.toContain('haw_ak_direct_config')
    expect(calls).toHaveLength(1)
  })

  it('keeps config validation, the 24,576-byte wire cap, and 3xx rejection active for injected transport', async () => {
    const core = await loadCore()
    const invalidRoot = tempRoot()
    const invalidPkg = createAgentPackage(invalidRoot, 'fund-recon')
    const invalidContext = await core.resolveBridgeContext(pathToFileURL(invalidPkg.serverPath).href)
    writeConfig(
      invalidRoot,
      'fund-audit-client.json',
      validConfig({ apiBaseUrl: 'https://192.168.1.20:8443/api/v1/integration' }),
    )
    let transportCalls = 0
    const error = await core
      .requestIntegration('/reports', undefined, {
        context: invalidContext,
        transport: async () => {
          transportCalls += 1
          return { status: 200, body: JSON.stringify({ ok: true, result: {} }) }
        },
      })
      .then(() => null, (caught: unknown) => caught)
    expect(error).toBeTruthy()
    expect(String(error)).toMatch(/apiBaseUrl|origin|配置/)
    expect(transportCalls).toBe(0)

    const { context } = await setupBridge(core, 'fund-recon')
    const atLimit = await core.requestIntegration('/reports', undefined, {
      context,
      transport: async () => ({ status: 200, body: envelopeWithSize(24576) }),
    })
    expect(atLimit).toEqual({ pad: 'x'.repeat(24576 - Buffer.byteLength(JSON.stringify({ ok: true, result: { pad: '' } }))) })

    const overLimit = await core
      .requestIntegration('/reports', undefined, {
        context,
        transport: async () => ({ status: 200, body: envelopeWithSize(24577) }),
      })
      .then(() => null, (caught: Record<string, any>) => caught)
    expect(overLimit).toBeTruthy()
    expect(overLimit.code).toBe('RESPONSE_TOO_LARGE')
    expect(String(overLimit)).toMatch(/24576|分页|缩减/)

    const redirected = await core
      .requestIntegration('/reports', undefined, {
        context,
        transport: async () => ({ status: 302, body: '' }),
      })
      .then(() => null, (caught: Record<string, any>) => caught)
    expect(redirected).toBeTruthy()
    expect(redirected.code).toBe('REDIRECT_REJECTED')
  })
})

describe('network policy on the real socket layer', () => {
  it('rejects ordinary hostnames and public literal IPs by default without DNS or socket requests', async () => {
    const core = await loadCore()
    const calls: string[] = []
    const restoreDns = patchDns({}, calls)
    const stub = stubHttpsRequest()
    try {
      for (const apiBaseUrl of ['https://fund.internal:8443', 'https://8.8.8.8:8443', 'https://localhost:8443']) {
        const { context } = await setupBridge(core, 'fund-recon', { apiBaseUrl, allowLanHostname: false })
        const error = await core
          .requestIntegration('/reports', undefined, { context })
          .then(() => null, (caught: unknown) => caught)
        expect(error).toBeTruthy()
        expect(String(error)).toContain('目标域名未解析到受信内网地址')
      }
      expect(calls).toEqual([])
      expect(stub.records).toHaveLength(0)
    } finally {
      stub.restore()
      restoreDns()
    }
  })

  it('does not let allowLanHostname bypass the public literal IP rejection', async () => {
    const core = await loadCore()
    const stub = stubHttpsRequest()
    try {
      const { context } = await setupBridge(core, 'fund-recon', {
        apiBaseUrl: 'https://8.8.8.8:8443',
        allowLanHostname: true,
      })
      const error = await core
        .requestIntegration('/reports', undefined, { context })
        .then(() => null, (caught: unknown) => caught)
      expect(error).toBeTruthy()
      expect(String(error)).toContain('目标域名未解析到受信内网地址')
      expect(stub.records).toHaveLength(0)
    } finally {
      stub.restore()
    }
  })

  it('connects directly to literal LAN IPs without DNS and omits SNI for IPv6', async () => {
    const core = await loadCore()
    const calls: string[] = []
    const restoreDns = patchDns({}, calls)
    const stub = stubHttpsRequest()
    try {
      const { context } = await setupBridge(core, 'fund-recon', { apiBaseUrl: 'https://[fd00::1]:8443' })
      const pending = core
        .requestIntegration('/reports/R-1/summary', undefined, { context })
        .then(() => 'resolved', (caught: unknown) => caught)
      await vi.waitFor(() => expect(stub.records).toHaveLength(1))
      const record = stub.records[0]!
      expect(record.options.hostname).toBe('fd00::1')
      expect(record.options.port).toBe(8443)
      expect(record.options.servername).toBeUndefined()
      expect(record.options.lookup).toBeUndefined()
      expect(record.options.headers.Host).toBe('[fd00::1]:8443')
      expect(calls).toEqual([])
      record.request.emit('error', Object.assign(new Error('关闭测试桩'), { code: 'ECONNRESET' }))
      await pending
    } finally {
      stub.restore()
      restoreDns()
    }
  })

  it('restores IPv4-mapped IPv6 literals to IPv4 before connecting', async () => {
    const core = await loadCore()
    const stub = stubHttpsRequest()
    try {
      const { context } = await setupBridge(core, 'fund-recon', {
        apiBaseUrl: 'https://[::ffff:192.168.1.9]:8443',
      })
      const pending = core
        .requestIntegration('/reports/R-1/summary', undefined, { context })
        .then(() => 'resolved', (caught: unknown) => caught)
      await vi.waitFor(() => expect(stub.records).toHaveLength(1))
      const record = stub.records[0]!
      expect(record.options.hostname).toBe('192.168.1.9')
      expect(record.options.servername).toBeUndefined()
      expect(record.options.lookup).toBeUndefined()
      expect(record.options.headers.Host).toBe(new URL('https://[::ffff:192.168.1.9]:8443').host)
      expect(record.options.headers.Host).toContain('[')
      expect(record.options.headers.Host).toContain(':8443')
      record.request.emit('error', Object.assign(new Error('关闭测试桩'), { code: 'ECONNRESET' }))
      await pending
    } finally {
      stub.restore()
    }
  })

  it('pins the first verified LAN address and keeps SNI on the original hostname', async () => {
    const core = await loadCore()
    const { context } = await setupBridge(core, 'fund-recon', {
      apiBaseUrl: 'https://fund.internal:8443',
      allowLanHostname: true,
    })
    const restoreDns = patchDns({
      'fund.internal': [
        { address: '192.168.1.50', family: 4 },
        { address: '10.0.0.9', family: 4 },
      ],
    })
    const stub = stubHttpsRequest()
    try {
      const pending = core
        .requestIntegration('/reports/R-1/summary', undefined, { context })
        .then(() => 'resolved', (caught: unknown) => caught)
      await vi.waitFor(() => expect(stub.records).toHaveLength(1))
      const record = stub.records[0]!
      expect(record.options.servername).toBe('fund.internal')
      expect(record.options.hostname).toBe('fund.internal')
      expect(record.options.headers.Host).toBe('fund.internal:8443')
      expect(typeof record.options.lookup).toBe('function')
      const pinned = await new Promise<{ error: Error | null; address: string | undefined; family: number | undefined }>(resolve => {
        record.options.lookup('fund.internal', {}, (error: Error | null, address?: string, family?: number) =>
          resolve({ error, address, family }),
        )
      })
      expect(pinned.error).toBeNull()
      expect(pinned.address).toBe('192.168.1.50')
      expect(pinned.family).toBe(4)
      record.request.emit('error', Object.assign(new Error('关闭测试桩'), { code: 'ECONNRESET' }))
      await pending
    } finally {
      stub.restore()
      restoreDns()
    }
  })

  it('rejects every lookup answer when any address is outside the LAN ranges', async () => {
    const core = await loadCore()
    const { context } = await setupBridge(core, 'fund-recon', {
      apiBaseUrl: 'https://fund.internal:8443',
      allowLanHostname: true,
    })
    const restoreDns = patchDns({
      'fund.internal': [
        { address: '192.168.1.50', family: 4 },
        { address: '8.8.8.8', family: 4 },
      ],
    })
    const stub = stubHttpsRequest()
    try {
      const pending = core
        .requestIntegration('/reports/R-1/summary', undefined, { context })
        .then(() => 'resolved', (caught: unknown) => caught)
      await vi.waitFor(() => expect(stub.records).toHaveLength(1))
      const record = stub.records[0]!
      const pinned = await new Promise<{ error: Error | null }>(resolve => {
        record.options.lookup('fund.internal', {}, (error: Error | null) => resolve({ error }))
      })
      expect(pinned.error).toBeTruthy()
      expect(String(pinned.error)).toContain('目标域名未解析到受信内网地址')
      record.request.emit('error', pinned.error ?? new Error('关闭测试桩'))
      await pending
    } finally {
      stub.restore()
      restoreDns()
    }
  })

  it.each<[string, LookupRecord[]]>([
    ['public-only', [{ address: '8.8.8.8', family: 4 }]],
    [
      'mixed LAN and public',
      [
        { address: '127.0.0.1', family: 4 },
        { address: '8.8.8.8', family: 4 },
      ],
    ],
  ])('rejects %s DNS answers before any socket connection', async (_name, answers) => {
    const fixture = createHttpsFixture((_req, res) => {
      res.end('{}')
    })
    const restoreDns = patchDns({ 'fund.internal': answers })
    try {
      const port = await fixture.started
      const core = await loadCore()
      const { context } = await setupBridge(core, 'fund-recon', {
        apiBaseUrl: `https://fund.internal:${port}`,
        apiKey: 'haw_ak_dns_secret',
        allowLanHostname: true,
        allowSelfSignedTls: true,
      })
      const error = await core
        .requestIntegration('/reports', undefined, { context })
        .then(() => null, (caught: unknown) => caught)
      expect(error).toBeTruthy()
      expect(String(error)).toContain('目标域名未解析到受信内网地址')
      expect(String(error)).not.toContain('haw_ak_dns_secret')
      expect(fixture.state.connections).toBe(0)
    } finally {
      restoreDns()
      await fixture.close()
    }
  })

  it('serves a real loopback HTTPS request for a literal LAN IP and returns only result', async () => {
    const fixture = createHttpsFixture((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ ok: true, result: { report_id: 'R-1', llm_mode: 'zero_llm' } }))
    })
    try {
      const port = await fixture.started
      const core = await loadCore()
      const { context } = await setupBridge(core, 'fund-recon', {
        apiBaseUrl: `https://127.0.0.1:${port}`,
        apiKey: 'haw_ak_loopback_secret',
        allowSelfSignedTls: true,
      })
      const result = await core.requestIntegration('/reports/R-1/summary', undefined, { context })
      expect(result).toEqual({ report_id: 'R-1', llm_mode: 'zero_llm' })
      expect(fixture.state.requests).toHaveLength(1)
      expect(fixture.state.requests[0]!.url).toBe('/api/v1/integration/reports/R-1/summary')
      expect(fixture.state.requests[0]!.authorization).toBe('Bearer haw_ak_loopback_secret')
      expect(fixture.state.requests[0]!.host).toBe(`127.0.0.1:${port}`)
      expect(fixture.state.servername).toBeFalsy()
    } finally {
      await fixture.close()
    }
  })

  it('uses the single-answer custom lookup for .local hosts over a real TLS socket', async () => {
    const fixture = createHttpsFixture((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ ok: true, result: { sections: [] } }))
    })
    const restoreDns = patchDns({ 'fund.local': [{ address: '127.0.0.1', family: 4 }] })
    try {
      const port = await fixture.started
      const core = await loadCore()
      const { context } = await setupBridge(core, 'fund-typo', {
        apiBaseUrl: `https://fund.local:${port}`,
        apiKey: 'haw_ak_local_secret',
        allowSelfSignedTls: true,
      })
      const result = await core.requestIntegration('/reports/R-1/sections?mode=toc', undefined, { context })
      expect(result).toEqual({ sections: [] })
      expect(fixture.state.connections).toBe(1)
      expect(fixture.state.servername).toBe('fund.local')
      expect(fixture.state.requests[0]!.host).toBe(`fund.local:${port}`)
      expect(fixture.state.requests[0]!.authorization).toBe('Bearer haw_ak_local_secret')
    } finally {
      restoreDns()
      await fixture.close()
    }
  })

  it('keeps certificate verification by default and only relaxes it with allowSelfSignedTls', async () => {
    const fixture = createHttpsFixture((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ ok: true, result: {} }))
    })
    try {
      const port = await fixture.started
      const core = await loadCore()
      const { context } = await setupBridge(core, 'fund-recon', {
        apiBaseUrl: `https://127.0.0.1:${port}`,
        apiKey: 'haw_ak_tls_default_secret',
        allowSelfSignedTls: false,
      })
      const error = await core
        .requestIntegration('/reports/R-1/summary', undefined, { context })
        .then(() => null, (caught: unknown) => caught)
      expect(error).toBeTruthy()
      expect(String(error)).toMatch(/无法连接|证书|self-signed/i)
      expect(String(error)).not.toContain('haw_ak_tls_default_secret')
    } finally {
      await fixture.close()
    }
  })

  it.each([301, 302, 307, 308])('rejects %i redirects at the response layer without following Location', async status => {
    const core = await loadCore()
    const { context } = await setupBridge(core, 'fund-recon')
    const stub = stubHttpsResponse(status, '', { location: 'https://evil.example/steal' })
    try {
      const error = await core
        .requestIntegration('/reports/R-1/summary', undefined, { context })
        .then(() => null, (caught: Record<string, any>) => caught)
      expect(error).toBeTruthy()
      expect(error.code).toBe('REDIRECT_REJECTED')
      expect(String(error)).toMatch(/重定向/)
      expect(stub.requests).toHaveLength(1)
    } finally {
      stub.restore()
    }
  })

  it('destroys an oversized real response when the complete wire body exceeds 24,576 bytes', async () => {
    const fixture = createHttpsFixture((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(envelopeWithSize(24577))
    })
    try {
      const port = await fixture.started
      const core = await loadCore()
      const { context } = await setupBridge(core, 'fund-recon', {
        apiBaseUrl: `https://127.0.0.1:${port}`,
        apiKey: 'haw_ak_cap_secret',
        allowSelfSignedTls: true,
      })
      const error = await core
        .requestIntegration('/reports/R-1/summary', undefined, { context })
        .then(() => null, (caught: Record<string, any>) => caught)
      expect(error).toBeTruthy()
      expect(error.code).toBe('RESPONSE_TOO_LARGE')
      expect(String(error)).toMatch(/24576|分页|缩减/)
      expect(String(error)).not.toContain('haw_ak_cap_secret')
    } finally {
      await fixture.close()
    }
  })

  it('destroys a timed-out request and reports only a sanitized Chinese reason', async () => {
    const fixture = createHttpsFixture(() => {
      // Deliberately never respond.
    })
    try {
      const port = await fixture.started
      const core = await loadCore()
      const { context } = await setupBridge(core, 'fund-recon', {
        apiBaseUrl: `https://127.0.0.1:${port}`,
        apiKey: 'haw_ak_timeout_secret',
        timeoutMs: 1000,
        allowSelfSignedTls: true,
      })
      const error = await core
        .requestIntegration('/reports/R-1/summary', undefined, { context })
        .then(() => null, (caught: Record<string, any>) => caught)
      expect(error).toBeTruthy()
      expect(error.code).toBe('REQUEST_TIMEOUT')
      expect(String(error)).toMatch(/超时/)
      expect(String(error)).not.toContain('haw_ak_timeout_secret')
    } finally {
      await fixture.close()
    }
  })
})

async function postMcp(port: number, message: Record<string, unknown>) {
  const response = await fetch(`http://127.0.0.1:${port}/mcp`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(message),
  })
  expect(response.status).toBe(200)
  return response.json()
}

async function waitForMcp(port: number, timeoutMs: number, hasExited: () => boolean) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (hasExited()) throw new Error('MCP 子进程在监听端口前已退出，检查锚点与凭证配置')
    const reachable = await new Promise<boolean>(resolve => {
      const socket = connect({ host: '127.0.0.1', port })
      socket.setTimeout(250, () => { socket.destroy(); resolve(false) })
      socket.once('connect', () => { socket.destroy(); resolve(true) })
      socket.once('error', () => { socket.destroy(); resolve(false) })
    })
    if (reachable) return
    await new Promise(resolve => setTimeout(resolve, 25))
  }
  throw new Error(`MCP 服务在 ${timeoutMs}ms 内未监听端口 ${port}`)
}

describe('Task 2: MCP static schema, tool routes, and single-core build', () => {
  const CORE_PATH = fileURLToPath(new URL('../../scripts/fund-audit/bridge-core.mjs', import.meta.url))
  const PLUGIN_ROOT = fileURLToPath(new URL('../../', import.meta.url))
  const BUILD_SCRIPT = join(PLUGIN_ROOT, 'scripts', 'build-fund-audit-packages.mjs')
  const PACKAGES = ['fund-recon', 'fund-compliance', 'fund-typo', 'fund-reviewer']
  const t2Roots: string[] = []

  afterEach(() => {
    for (const dir of t2Roots.splice(0)) rmSync(dir, { recursive: true, force: true })
  })

  function t2Temp(prefix: string) {
    const dir = mkdtempSync(join(tmpdir(), prefix))
    t2Roots.push(dir)
    return dir
  }

  function t2Config(overrides: Record<string, unknown> = {}) {
    return {
      apiBaseUrl: 'https://192.168.1.20:8443',
      webBaseUrl: 'https://192.168.1.20:5173',
      apiKey: 'haw_ak_task2_client_secret',
      timeoutMs: 30000,
      allowSelfSignedTls: false,
      allowLanHostname: false,
      ...overrides,
    }
  }

  async function t2Profile(core: Record<string, any>, slug = 'fund-typo', overrides: Record<string, unknown> = {}) {
    const root = t2Temp('fund-t2-')
    const mcp = join(root, 'agents', slug, 'tools', 'mcp')
    mkdirSync(mcp, { recursive: true })
    const serverPath = join(mcp, 'server.mjs')
    writeFileSync(serverPath, '// fixture')
    writeFileSync(join(root, 'agents', slug, 'agent.json'), JSON.stringify({ slug }))
    const configPath = join(root, 'fund-audit-client.json')
    writeFileSync(configPath, JSON.stringify(t2Config(overrides), null, 2))
    chmodSync(configPath, 0o600)
    const context = await core.resolveBridgeContext(pathToFileURL(serverPath).href)
    return { root, context, configPath, serverPath }
  }

  function okBody(result: unknown) {
    return { status: 200, body: JSON.stringify({ ok: true, result }) }
  }

  async function rpcCall(
    core: Record<string, any>,
    options: Record<string, any>,
    name: string,
    args: Record<string, unknown>,
    id = 1,
  ) {
    return core.rpc(
      { jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } },
      options,
    )
  }

  function textResult(response: Record<string, any>) {
    return JSON.parse(response.result.content[0].text)
  }

  function findFreeLoopbackPort() {
    return new Promise<number>((resolve, reject) => {
      const server = new NetServer()
      server.unref()
      server.once('error', reject)
      server.listen(0, '127.0.0.1', () => {
        const address = server.address()
        if (address === null || typeof address === 'string') {
          server.close()
          reject(new Error('无法分配回环端口'))
          return
        }
        const { port } = address
        server.close(() => resolve(port))
      })
    })
  }

  function runBuildScript(args: string[]) {
    return new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve, reject) => {
      const child = spawn(process.execPath, ['--experimental-strip-types', BUILD_SCRIPT, ...args], {
        cwd: join(PLUGIN_ROOT, '..'),
        env: process.env,
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      let stdout = ''
      let stderr = ''
      child.stdout?.setEncoding('utf8')
      child.stderr?.setEncoding('utf8')
      child.stdout?.on('data', chunk => { stdout += chunk })
      child.stderr?.on('data', chunk => { stderr += chunk })
      child.once('error', reject)
      child.once('close', code => resolve({ code, stdout, stderr }))
    })
  }

  function writeFixturePackages(root: string, mutate?: (slug: string, manifest: Record<string, unknown>) => Record<string, unknown>) {
    for (const slug of PACKAGES) {
      const pkgDir = join(root, slug)
      mkdirSync(join(pkgDir, 'tools', 'mcp'), { recursive: true })
      mkdirSync(join(pkgDir, 'skill'), { recursive: true })
      let manifest: Record<string, unknown> = {
        schemaVersion: 1,
        slug,
        displayName: `测试包 ${slug}`,
        description: `临时测试包 ${slug}`,
        version: '1.0.0',
        draftId: `test-draft-${slug}`,
        createdAt: '2026-12-13T00:00:00.000Z',
        updatedAt: '2026-12-13T00:00:00.000Z',
        persona: 'persona.md',
        skill: { entry: 'skill/SKILL.md', summary: '测试技能摘要' },
        tools: { mode: 'mcp', mcp: { entry: 'tools/mcp/server.mjs' } },
        allowSkills: [],
      }
      if (mutate) manifest = mutate(slug, manifest)
      writeFileSync(join(pkgDir, 'agent.json'), JSON.stringify(manifest, null, 2))
      writeFileSync(join(pkgDir, 'persona.md'), `# ${slug} persona\n`)
      writeFileSync(join(pkgDir, 'skill', 'SKILL.md'), `# ${slug} skill\n`)
      writeFileSync(join(pkgDir, 'tools', 'mcp', 'server.mjs'), '// fixture placeholder\n')
    }
  }

  it('serves initialize ping and only the owning package tools', async () => {
    const profileDir = t2Temp('fund-mcp-')
    const mcpDir = join(profileDir, 'agents', 'fund-typo', 'tools', 'mcp')
    mkdirSync(mcpDir, { recursive: true })
    const serverPath = join(mcpDir, 'server.mjs')
    copyFileSync(CORE_PATH, serverPath)
    writeFileSync(join(profileDir, 'agents', 'fund-typo', 'agent.json'), JSON.stringify({ slug: 'fund-typo' }))
    const configPath = join(profileDir, 'fund-audit-client.json')
    writeFileSync(configPath, JSON.stringify(t2Config({ apiBaseUrl: 'https://127.0.0.1:8443' })))
    chmodSync(configPath, 0o600)
    const port = await findFreeLoopbackPort()
    const startedAt = Date.now()
    const child = spawn(process.execPath, [serverPath], {
      env: { PATH: process.env.PATH, AGENT_MCP_HOST: '127.0.0.1', AGENT_MCP_PORT: String(port) },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    try {
      await waitForMcp(port, 5_000, () => child.exitCode !== null)
      const initialized = await postMcp(port, { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} })
      expect(initialized.result.protocolVersion).toBe('2024-11-05')
      expect(Date.now() - startedAt).toBeLessThan(1000)
      const listed = await postMcp(port, { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} })
      expect(listed.result.tools.map((tool: { name: string }) => tool.name)).toEqual([
        'get_sections_toc', 'get_sections_text',
      ])
      const listedSections = listed.result.tools.find((tool: { name: string }) => tool.name === 'get_sections_text')
      expect(listedSections.inputSchema.properties.section_ids.items).toMatchObject({ type: 'string', minLength: 1 })
      const ping = await postMcp(port, { jsonrpc: '2.0', id: 3, method: 'ping', params: {} })
      expect(ping.result).toEqual({})
      const forbidden = await postMcp(port, {
        jsonrpc: '2.0', id: 4, method: 'tools/call',
        params: { name: 'get_report_summary', arguments: { report_id: 'R-1' } },
      })
      expect(forbidden.error.code).toBe(-32602)
      const emptySections = await postMcp(port, {
        jsonrpc: '2.0', id: 5, method: 'tools/call',
        params: { name: 'get_sections_text', arguments: { report_id: 'R-1', section_ids: [] } },
      })
      expect(emptySections.error.code).toBe(-32602)
      expect(emptySections.error.data.code).toBe('INVALID_PARAMS')
      const notification = await fetch(`http://127.0.0.1:${port}/mcp`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
      })
      expect(notification.status).toBe(202)
      const wrongPath = await fetch(`http://127.0.0.1:${port}/api/mcp`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}',
      })
      expect(wrongPath.status).toBe(404)
    } finally {
      child.kill('SIGTERM')
      await new Promise<void>(resolve => {
        if (child.exitCode !== null) resolve()
        else child.once('exit', () => resolve())
      })
    }
  })

  it('builds get_report_summary URL from origin + /api/v1/integration and fails closed on path/query/hash apiBaseUrl', async () => {
    const core = await loadCore()
    const { context } = await t2Profile(core, 'fund-recon', { apiBaseUrl: 'https://192.168.1.20:8443' })
    const calls: Array<{ url: URL; init: Record<string, any> }> = []
    const transport = async (url: URL, init: Record<string, any>) => {
      calls.push({ url, init })
      return okBody({ report_id: 'R-1', llm_mode: 'zero_llm' })
    }
    const response = await rpcCall(core, { context, transport }, 'get_report_summary', { report_id: 'R-1' })
    expect(textResult(response)).toStrictEqual({ report_id: 'R-1', llm_mode: 'zero_llm' })
    expect(calls).toHaveLength(1)
    expect(calls[0]!.init.method).toBe('GET')
    expect(calls[0]!.url.href).toBe(
      new URL('/api/v1/integration/reports/R-1/summary', 'https://192.168.1.20:8443').href,
    )

    for (const apiBaseUrl of [
      'https://192.168.1.20:8443/api/v1/integration',
      'https://192.168.1.20:8443/?x=1',
      'https://192.168.1.20:8443/#frag',
    ]) {
      const bad = await t2Profile(core, 'fund-recon', { apiBaseUrl, apiKey: 'haw_ak_path_prefix_secret' })
      const error = await core.loadBridgeConfig(bad.context).then(() => null, (caught: unknown) => caught)
      expect(error).toBeTruthy()
      expect(String(error)).toMatch(/[\u4e00-\u9fff]/)
      expect(String(error)).not.toContain('haw_ak_path_prefix_secret')
    }
  })

  it('unwraps ok:true result once and maps ok:false / HTTP 403 to sanitized coded errors', async () => {
    const core = await loadCore()
    const { context } = await t2Profile(core, 'fund-recon', { apiKey: 'haw_ak_task2_envelope_secret' })
    const transport = async () => okBody({ llm_mode: 'zero_llm' })
    const result = await core.requestIntegration('/reports/R-1/summary', undefined, { context, transport })
    expect(result).toStrictEqual({ llm_mode: 'zero_llm' })
    expect(result.result).toBeUndefined()

    const rpc = await rpcCall(core, { context, transport }, 'get_report_summary', { report_id: 'R-1' })
    expect(textResult(rpc)).toStrictEqual({ llm_mode: 'zero_llm' })

    const failure = {
      status: 500,
      body: JSON.stringify({
        ok: false,
        code: 'MEMORY_ITEM_TOO_LARGE',
        error: '单条 confirmed 记忆超出 24576 字节上限：a.md',
      }),
    }
    const error = await core
      .requestIntegration('/reports/R-1/summary', undefined, { context, transport: async () => failure })
      .then(() => null, (caught: any) => caught)
    expect(error).toBeTruthy()
    expect(error.code).toBe('MEMORY_ITEM_TOO_LARGE')
    expect(error.message).toContain('单条 confirmed 记忆超出 24576 字节上限：a.md')
    expect(String(error)).not.toContain('haw_ak_task2_envelope_secret')

    const rpcFailure = await rpcCall(core, { context, transport: async () => failure }, 'get_report_summary', { report_id: 'R-1' })
    expect(rpcFailure.error).toBeUndefined()
    expect(rpcFailure.result.isError).toBe(true)
    const payload = textResult(rpcFailure)
    expect(payload.ok).toBe(false)
    expect(payload.code).toBe('MEMORY_ITEM_TOO_LARGE')
    expect(payload.error).toContain('单条 confirmed 记忆超出 24576 字节上限：a.md')
    expect(JSON.stringify(rpcFailure)).not.toContain('haw_ak_')

    const forbidden = await core
      .requestIntegration('/reports/R-1/summary', undefined, {
        context,
        transport: async () => ({ status: 403, body: 'Forbidden' }),
      })
      .then(() => null, (caught: any) => caught)
    expect(forbidden).toBeTruthy()
    expect(forbidden.code).toBe('HTTP_403')
    expect(String(forbidden)).not.toContain('haw_ak_')
    const rpcForbidden = await rpcCall(
      core,
      { context, transport: async () => ({ status: 403, body: 'Forbidden' }) },
      'get_report_summary',
      { report_id: 'R-1' },
    )
    expect(rpcForbidden.result.isError).toBe(true)
    expect(textResult(rpcForbidden).code).toBe('HTTP_403')
  })

  it('passes through content pagination and rejects empty section_ids locally with -32602', async () => {
    const core = await loadCore()
    const { context } = await t2Profile(core, 'fund-typo')
    const calls: Array<{ url: URL; init: Record<string, any> }> = []
    const page = {
      mode: 'content',
      offset_encoding: 'unicode_codepoint',
      items: [{ section_id: 'sec_1', title: '一、', offset: 0, text: '…' }],
      next_offset: 1200,
      truncated: true,
    }
    const transport = async (url: URL, init: Record<string, any>) => {
      calls.push({ url, init })
      return okBody(page)
    }
    const response = await rpcCall(core, { context, transport }, 'get_sections_text', {
      report_id: 'R-1',
      section_ids: ['sec_1', 'sec_2'],
      offset: 1200,
    })
    expect(textResult(response)).toStrictEqual(page)
    expect(textResult(response).next_offset).toBe(1200)
    expect(textResult(response).truncated).toBe(true)
    expect(textResult(response).offset_encoding).toBe('unicode_codepoint')
    expect(calls).toHaveLength(1)
    const actual = new URL(calls[0]!.url.href)
    expect(actual.pathname).toBe('/api/v1/integration/reports/R-1/sections')
    expect(actual.searchParams.get('mode')).toBe('content')
    expect(actual.searchParams.get('offset')).toBe('1200')
    expect(actual.searchParams.get('section_ids')).toBe('sec_1,sec_2')

    const lastPage = { ...page, items: [], next_offset: null, truncated: false }
    const final = await rpcCall(
      core,
      { context, transport: async () => okBody(lastPage) },
      'get_sections_text',
      { report_id: 'R-1', offset: 1200 },
    )
    expect(textResult(final).next_offset).toBeNull()
    expect(textResult(final).truncated).toBe(false)

    const before = calls.length
    const empty = await rpcCall(core, { context, transport }, 'get_sections_text', {
      report_id: 'R-1',
      section_ids: [],
    })
    expect(empty.error.code).toBe(-32602)
    expect(empty.error.data.code).toBe('INVALID_PARAMS')
    expect(calls).toHaveLength(before)
    const direct = await core
      .callTool('get_sections_text', { report_id: 'R-1', section_ids: [] }, { context, transport })
      .then(() => null, (caught: any) => caught)
    expect(direct).toBeTruthy()
    expect(direct.rpc).toBe(-32602)
    expect(direct.code).toBe('INVALID_PARAMS')
    expect(calls).toHaveLength(before)

    for (const blank of [[''], ['   '], ['sec_1', ''], ['sec_1', '\t ']]) {
      const rejected = await rpcCall(core, { context, transport }, 'get_sections_text', {
        report_id: 'R-1',
        section_ids: blank,
      })
      expect(rejected.error.code).toBe(-32602)
      expect(rejected.error.data.code).toBe('INVALID_PARAMS')
      const thrown = await core
        .callTool('get_sections_text', { report_id: 'R-1', section_ids: blank }, { context, transport })
        .then(() => null, (caught: any) => caught)
      expect(thrown).toBeTruthy()
      expect(thrown.rpc).toBe(-32602)
      expect(thrown.code).toBe('INVALID_PARAMS')
      expect(calls).toHaveLength(before)
    }
  })

  it('submits write_external_issues envelope and passes through eliminated and rejected', async () => {
    const core = await loadCore()
    const { context } = await t2Profile(core, 'fund-reviewer', { apiKey: 'haw_ak_task2_write_secret' })
    const serverResult = {
      created: 1,
      updated: 0,
      reopened: 0,
      preserved_handled: 0,
      eliminated: 2,
      issues: [{ issue_id: 'I-1', status: '待处理' }],
      rejected: [{ index: 1, reason: 'quote_too_short' }],
      truncated: false,
    }
    const issues = [{
      section_id: 'sec_1',
      severity: 'danger',
      category: '表述合规',
      title: '标题',
      quote: '这是一个足够长的引用句段',
      description: '判定依据',
      confidence: 0.92,
    }]
    for (const issue_source of ['huaanwork_compliance', 'huaanwork_typo'] as const) {
      const calls: Array<{ url: URL; init: Record<string, any> }> = []
      const transport = async (url: URL, init: Record<string, any>) => {
        calls.push({ url, init })
        return okBody(serverResult)
      }
      const response = await rpcCall(core, { context, transport }, 'write_external_issues', {
        report_id: 'R-URL-ONLY-7',
        issue_source,
        sync_mode: 'diff',
        scanned_section_ids: ['sec_1', 'sec_3'],
        agent_run_ref: 'teamRunId-123',
        issues,
      })
      expect(calls).toHaveLength(1)
      const url = new URL(calls[0]!.url.href)
      expect(url.pathname).toBe('/api/v1/integration/reports/R-URL-ONLY-7/external-issues')
      expect(calls[0]!.init.method).toBe('POST')
      const rawBody = String(calls[0]!.init.body)
      const body = JSON.parse(rawBody)
      expect(body.issue_source).toBe(issue_source)
      expect(body.sync_mode).toBe('diff')
      expect(body.scanned_section_ids).toEqual(['sec_1', 'sec_3'])
      expect(body.agent_run_ref).toBe('teamRunId-123')
      expect(body.issues).toStrictEqual(issues)
      expect(Object.hasOwn(body, 'report_id')).toBe(false)
      expect(rawBody).not.toContain('R-URL-ONLY-7')
      expect(textResult(response)).toStrictEqual(serverResult)
      expect(textResult(response).eliminated).toBe(2)
      expect(textResult(response).rejected).toStrictEqual([{ index: 1, reason: 'quote_too_short' }])
    }

    const calls: Array<{ url: URL }> = []
    const missing = await rpcCall(
      core,
      { context, transport: async (url: URL) => { calls.push({ url }); return okBody(serverResult) } },
      'write_external_issues',
      { report_id: 'R-1', scanned_section_ids: [], agent_run_ref: 'a', issues: [] },
    )
    expect(missing.error.code).toBe(-32602)
    expect(missing.error.data.code).toBe('INVALID_PARAMS')
    expect(calls).toHaveLength(0)
  })

  it('passes trigger_audit force_rerun=true through without retry or downgrade and maps FORCE_RERUN_FORBIDDEN to isError', async () => {
    const core = await loadCore()
    const { context } = await t2Profile(core, 'fund-recon')
    const calls: Array<{ url: URL; init: Record<string, any> }> = []
    const transport = async (url: URL, init: Record<string, any>) => {
      calls.push({ url, init })
      return {
        status: 403,
        body: JSON.stringify({ ok: false, code: 'FORCE_RERUN_FORBIDDEN', error: '强制重跑需要 rule_admin 以上角色' }),
      }
    }
    const response = await rpcCall(core, { context, transport }, 'trigger_audit', {
      report_id: 'R-9',
      force_rerun: true,
    })
    expect(calls).toHaveLength(1)
    expect(calls[0]!.url.pathname).toBe('/api/v1/integration/reports/R-9/audit')
    expect(JSON.parse(String(calls[0]!.init.body))).toStrictEqual({ force_rerun: true })
    expect(response.result.isError).toBe(true)
    expect(textResult(response).code).toBe('FORCE_RERUN_FORBIDDEN')

    calls.length = 0
    const ok = await rpcCall(
      core,
      { context, transport: async (url: URL, init: Record<string, any>) => { calls.push({ url, init }); return okBody({ report_id: 'R-9', task_id: 'T-1', status: 'queued' }) } },
      'trigger_audit',
      { report_id: 'R-9' },
    )
    expect(JSON.parse(String(calls[0]!.init.body))).toStrictEqual({ force_rerun: false })
    expect(textResult(ok)).toStrictEqual({ report_id: 'R-9', task_id: 'T-1', status: 'queued' })
  })

  it('constructs static TOOL_DEFINITIONS with per-tool input and output schemas', async () => {
    const core = await loadCore()
    const definitions = core.TOOL_DEFINITIONS
    expect(definitions).toBeTruthy()
    const expectedNames = [...new Set<string>(Object.values(core.PACKAGE_TOOLS).flat() as string[])].sort()
    expect(Object.keys(definitions).sort()).toEqual(expectedNames)
    expect(Object.isFrozen(definitions)).toBe(true)
    for (const name of expectedNames) {
      const def = definitions[name]
      expect(def.name).toBe(name)
      expect(typeof def.description).toBe('string')
      expect(def.description.length).toBeGreaterThan(0)
      expect(def.inputSchema.type).toBe('object')
      expect(def.inputSchema.additionalProperties).toBe(false)
      expect(def.outputSchema.type).toBe('object')
    }
    expect(definitions.get_sections_toc.inputSchema.properties.report_id.type).toBe('string')
    expect(definitions.get_sections_toc.inputSchema.required).toContain('report_id')
    expect(Object.hasOwn(definitions.get_sections_toc.inputSchema.properties, 'section_ids')).toBe(false)
    expect(definitions.get_sections_text.inputSchema.properties.section_ids.minItems).toBe(1)
    expect(definitions.get_sections_text.inputSchema.properties.section_ids.items).toMatchObject({
      type: 'string', minLength: 1,
    })
    expect(definitions.get_sections_text.inputSchema.properties.offset.minimum).toBe(0)
    expect(definitions.get_sections_text.inputSchema.required).toContain('report_id')
    expect(definitions.get_sections_text.outputSchema.properties.offset_encoding).toBeTruthy()
    expect(definitions.get_sections_text.outputSchema.properties.next_offset).toBeTruthy()
    expect(definitions.get_sections_text.outputSchema.properties.truncated).toBeTruthy()
    expect(definitions.list_reports.inputSchema.properties.limit.minimum).toBe(1)
    expect(definitions.list_reports.inputSchema.properties.limit.maximum).toBe(100)
    expect(definitions.list_reports.inputSchema.properties.limit.default).toBe(20)
    expect(definitions.write_external_issues.inputSchema.properties.issue_source.enum).toEqual([
      'huaanwork_compliance', 'huaanwork_typo',
    ])
    expect(definitions.write_external_issues.inputSchema.properties.sync_mode.enum).toEqual(['diff'])
    expect(definitions.write_external_issues.inputSchema.properties.agent_run_ref.maxLength).toBe(128)
    expect(definitions.write_external_issues.inputSchema.properties.issues.maxItems).toBe(500)
    expect(definitions.write_external_issues.inputSchema.properties.scanned_section_ids.maxItems).toBe(500)
    expect(definitions.write_external_issues.outputSchema.properties.preserved_stale).toMatchObject({ type: 'integer' })
    const issueItem = definitions.write_external_issues.inputSchema.properties.issues.items
    expect(issueItem.type).toBe('object')
    expect(issueItem.additionalProperties).toBe(false)
    expect(Object.keys(issueItem.properties).sort()).toEqual([
      'category', 'confidence', 'description', 'external_key', 'original',
      'quote', 'section_id', 'severity', 'suggestion', 'title',
    ])
    expect(issueItem.required).toEqual(['section_id', 'severity', 'category', 'title', 'quote', 'description'])
    expect(issueItem.properties.external_key).toMatchObject({ type: 'string', maxLength: 128 })
    expect(issueItem.properties.section_id).toMatchObject({ type: 'string', minLength: 1, maxLength: 100 })
    expect(issueItem.properties.severity).toMatchObject({ type: 'string', enum: ['danger', 'warning', 'info'] })
    expect(issueItem.properties.category).toMatchObject({ type: 'string', maxLength: 50 })
    expect(issueItem.properties.title).toMatchObject({ type: 'string', minLength: 1, maxLength: 500 })
    expect(issueItem.properties.quote).toMatchObject({ type: 'string', maxLength: 5000 })
    expect(issueItem.properties.original).toMatchObject({ type: 'string', maxLength: 2000 })
    expect(issueItem.properties.suggestion).toMatchObject({ type: 'string', maxLength: 5000 })
    expect(issueItem.properties.description).toMatchObject({ type: 'string', maxLength: 10000 })
    expect(issueItem.properties.confidence).toMatchObject({ type: 'number', minimum: 0, maximum: 1 })
    expect(definitions.write_external_issues.outputSchema.properties.rejected).toBeTruthy()
    expect(definitions.write_external_issues.outputSchema.properties.eliminated).toBeTruthy()
    expect(definitions.get_ufa_summary.outputSchema.properties.available).toBeTruthy()
    expect(definitions.get_ufa_summary.outputSchema.properties.truncated).toBeTruthy()
    expect(definitions.get_ufa_summary.outputSchema.properties.chapter_distribution).toBeTruthy()
    expect(definitions.get_evidence_pack.inputSchema.required).toContain('report_id')
    expect(definitions.get_evidence_pack.inputSchema.anyOf).toEqual([
      { required: ['issue_id'] },
      { required: ['rule_code'] },
    ])
    expect(definitions.get_evidence_pack.description).toContain('issue_id')
    expect(definitions.get_evidence_pack.description).toContain('rule_code')
    expect(definitions.get_evidence_pack.outputSchema.properties.recon_results).toBeTruthy()
    expect(definitions.get_evidence_pack.outputSchema.properties.field_values).toBeTruthy()
  })

  it('exposes the issue item schema and evidence anyOf through tools/list', async () => {
    const core = await loadCore()
    const reviewer = await core.rpc(
      { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} },
      { context: { slug: 'fund-reviewer' } },
    )
    const writeTool = reviewer.result.tools.find((tool: { name: string }) => tool.name === 'write_external_issues')
    expect(writeTool).toBeTruthy()
    const issuesSchema = writeTool.inputSchema.properties.issues
    expect(issuesSchema.maxItems).toBe(500)
    expect(issuesSchema.items.additionalProperties).toBe(false)
    expect(issuesSchema.items.required).toContain('description')
    expect(issuesSchema.items.properties.severity.enum).toEqual(['danger', 'warning', 'info'])
    expect(issuesSchema.items.properties.section_id).toMatchObject({ minLength: 1, maxLength: 100 })
    expect(issuesSchema.items.properties.title).toMatchObject({ minLength: 1, maxLength: 500 })
    expect(issuesSchema.items.properties.quote.maxLength).toBe(5000)
    expect(issuesSchema.items.properties.description.maxLength).toBe(10000)
    expect(issuesSchema.items.properties.confidence).toMatchObject({ minimum: 0, maximum: 1 })

    const recon = await core.rpc(
      { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} },
      { context: { slug: 'fund-recon' } },
    )
    const evidenceTool = recon.result.tools.find((tool: { name: string }) => tool.name === 'get_evidence_pack')
    expect(evidenceTool).toBeTruthy()
    expect(evidenceTool.inputSchema.anyOf).toEqual([
      { required: ['issue_id'] },
      { required: ['rule_code'] },
    ])
    expect(evidenceTool.description).toMatch(/issue_id.*rule_code/)
  })

  it('requires issue_id or rule_code for get_evidence_pack and forwards the body unchanged', async () => {
    const core = await loadCore()
    const { context } = await t2Profile(core, 'fund-recon')
    const calls: Array<{ url: URL; init: Record<string, any> }> = []
    const transport = async (url: URL, init: Record<string, any>) => {
      calls.push({ url, init })
      return okBody({ rule: null, recon_results: [], field_values: [], missing: [] })
    }
    const empty = await rpcCall(core, { context, transport }, 'get_evidence_pack', { report_id: 'R-1' })
    expect(empty.error.code).toBe(-32602)
    expect(empty.error.data.code).toBe('INVALID_PARAMS')
    const direct = await core
      .callTool('get_evidence_pack', { report_id: 'R-1' }, { context, transport })
      .then(() => null, (caught: any) => caught)
    expect(direct).toBeTruthy()
    expect(direct.rpc).toBe(-32602)
    expect(direct.code).toBe('INVALID_PARAMS')
    expect(calls).toHaveLength(0)

    const byIssue = await rpcCall(core, { context, transport }, 'get_evidence_pack', {
      report_id: 'R-1',
      issue_id: '11111111-1111-4111-8111-111111111111',
    })
    expect(byIssue.error).toBeUndefined()
    expect(textResult(byIssue)).toStrictEqual({ rule: null, recon_results: [], field_values: [], missing: [] })
    expect(calls).toHaveLength(1)
    expect(calls[0]!.url.pathname).toBe('/api/v1/integration/evidence-pack')
    expect(calls[0]!.init.method).toBe('POST')
    expect(JSON.parse(String(calls[0]!.init.body))).toStrictEqual({
      report_id: 'R-1',
      issue_id: '11111111-1111-4111-8111-111111111111',
    })

    const byRule = await rpcCall(core, { context, transport }, 'get_evidence_pack', {
      report_id: 'R-2',
      rule_code: 'R-001',
    })
    expect(byRule.error).toBeUndefined()
    expect(textResult(byRule)).toStrictEqual({ rule: null, recon_results: [], field_values: [], missing: [] })
    expect(calls).toHaveLength(2)
    expect(JSON.parse(String(calls[1]!.init.body))).toStrictEqual({ report_id: 'R-2', rule_code: 'R-001' })
  })

  it('rejects get_sections_toc section_ids and missing report_id locally with -32602', async () => {
    const core = await loadCore()
    const { context } = await t2Profile(core, 'fund-typo')
    let calls = 0
    const transport = async () => {
      calls += 1
      return okBody({})
    }
    const tocWithIds = await rpcCall(core, { context, transport }, 'get_sections_toc', {
      report_id: 'R-1',
      section_ids: ['sec_1'],
    })
    expect(tocWithIds.error.code).toBe(-32602)
    expect(tocWithIds.error.data.code).toBe('INVALID_PARAMS')
    const missing = await rpcCall(core, { context, transport }, 'get_sections_toc', {})
    expect(missing.error.code).toBe(-32602)
    expect(missing.error.data.code).toBe('INVALID_PARAMS')
    expect(calls).toBe(0)
  })

  it('enforces maxLength and maxItems on write_external_issues locally with -32602', async () => {
    const core = await loadCore()
    const { context } = await t2Profile(core, 'fund-reviewer')
    let calls = 0
    const transport = async () => {
      calls += 1
      return okBody({
        created: 1, updated: 0, reopened: 0, preserved_handled: 0, eliminated: 0, issues: [], rejected: [], truncated: false,
      })
    }
    const baseIssue = {
      section_id: 'sec_1',
      severity: 'warning',
      category: '表述合规',
      title: '标题',
      quote: '本基金力争实现稳健收益目标',
      description: '判定依据',
    }
    const tooManyIssues = await rpcCall(core, { context, transport }, 'write_external_issues', {
      report_id: 'R-1',
      issue_source: 'huaanwork_compliance',
      scanned_section_ids: ['sec_1'],
      agent_run_ref: 'run-1',
      issues: Array.from({ length: 501 }, () => baseIssue),
    })
    expect(tooManyIssues.error.code).toBe(-32602)
    expect(tooManyIssues.error.data.code).toBe('INVALID_PARAMS')

    const tooManySections = await rpcCall(core, { context, transport }, 'write_external_issues', {
      report_id: 'R-1',
      issue_source: 'huaanwork_compliance',
      scanned_section_ids: Array.from({ length: 501 }, (_, idx) => `sec_${idx}`),
      agent_run_ref: 'run-1',
      issues: [baseIssue],
    })
    expect(tooManySections.error.code).toBe(-32602)
    expect(tooManySections.error.data.code).toBe('INVALID_PARAMS')

    const longQuote = await rpcCall(core, { context, transport }, 'write_external_issues', {
      report_id: 'R-1',
      issue_source: 'huaanwork_compliance',
      scanned_section_ids: ['sec_1'],
      agent_run_ref: 'run-1',
      issues: [{ ...baseIssue, quote: '汉'.repeat(5001) }],
    })
    expect(longQuote.error.code).toBe(-32602)
    expect(longQuote.error.data.code).toBe('INVALID_PARAMS')

    const longRunRef = await rpcCall(core, { context, transport }, 'write_external_issues', {
      report_id: 'R-1',
      issue_source: 'huaanwork_compliance',
      scanned_section_ids: ['sec_1'],
      agent_run_ref: 'r'.repeat(129),
      issues: [baseIssue],
    })
    expect(longRunRef.error.code).toBe(-32602)
    expect(longRunRef.error.data.code).toBe('INVALID_PARAMS')
    expect(calls).toBe(0)

    const atLimit = await rpcCall(core, { context, transport }, 'write_external_issues', {
      report_id: 'R-1',
      issue_source: 'huaanwork_compliance',
      scanned_section_ids: ['sec_1'],
      agent_run_ref: 'r'.repeat(128),
      issues: [{ ...baseIssue, quote: '汉'.repeat(5000) }],
    })
    expect(atLimit.error).toBeUndefined()
    expect(textResult(atLimit).created).toBe(1)
    expect(calls).toBe(1)
  })

  it('uploads workspace .docx files as multipart field file without leaking the path, and rejects escapes/extensions', async () => {
    const core = await loadCore()
    const { context } = await t2Profile(core, 'fund-recon')
    const workspace = mkdtempSync(join(process.cwd(), '.fund-upload-'))
    try {
      const filePath = join(workspace, 'sample.docx')
      const content = Buffer.from('PK\u0003\u0004 synthetic docx bytes')
      writeFileSync(filePath, content)
      const calls: Array<{ url: URL; init: Record<string, any> }> = []
      const transport = async (url: URL, init: Record<string, any>) => {
        calls.push({ url, init })
        return okBody({ report_id: 'R-UP-1', task_id: 'T-UP-1', status: 'queued' })
      }
      const response = await rpcCall(core, { context, transport }, 'upload_and_audit', {
        file_path: filePath,
        idempotency_key: 'idem-1',
        fund_code: 'F001',
        report_type: 'annual',
        period_end: '2025-12-31',
      })
      expect(textResult(response)).toStrictEqual({ report_id: 'R-UP-1', task_id: 'T-UP-1', status: 'queued' })
      expect(calls).toHaveLength(1)
      expect(calls[0]!.url.pathname).toBe('/api/v1/integration/reports/upload-and-audit')
      expect(calls[0]!.init.method).toBe('POST')
      const contentType = String(calls[0]!.init.headers['Content-Type'])
      expect(contentType).toMatch(/^multipart\/form-data; boundary=/)
      const rawBody = calls[0]!.init.body
      const body = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(String(rawBody))
      const text = body.toString('utf8')
      expect(text).toContain('name="file"; filename="sample.docx"')
      expect(text).toContain('synthetic docx bytes')
      expect(text).toContain('name="idempotency_key"')
      expect(text).toContain('idem-1')
      expect(text).toContain('name="fund_code"')
      expect(text).toContain('name="period_end"')
      expect(text).not.toContain('file_path')
      expect(text).not.toContain(workspace)
      expect(text).not.toContain(process.cwd())

      const outsideWorkspace = t2Temp('fund-outside-')
      const outsideFile = join(outsideWorkspace, 'outside.docx')
      writeFileSync(outsideFile, content)
      const before = calls.length
      const outside = await rpcCall(core, { context, transport }, 'upload_and_audit', { file_path: outsideFile })
      expect(outside.error.code).toBe(-32602)
      expect(outside.error.data.code).toBe('INVALID_PARAMS')
      const wrongExt = join(workspace, 'sample.txt')
      writeFileSync(wrongExt, content)
      const ext = await rpcCall(core, { context, transport }, 'upload_and_audit', { file_path: wrongExt })
      expect(ext.error.code).toBe(-32602)
      if (process.platform !== 'win32') {
        const link = join(workspace, 'link.docx')
        symlinkSync(outsideFile, link)
        const escaped = await rpcCall(core, { context, transport }, 'upload_and_audit', { file_path: link })
        expect(escaped.error.code).toBe(-32602)
      }
      expect(calls).toHaveLength(before)
    } finally {
      rmSync(workspace, { recursive: true, force: true })
    }
  })

  it('builds four identical server.mjs bundles and fails when one server is tampered', async () => {
    const packagesRoot = t2Temp('fund-build-')
    writeFixturePackages(packagesRoot)
    const first = await runBuildScript([packagesRoot])
    if (first.code !== 0) throw new Error(`build failed: ${first.stderr}`)
    const coreBytes = readFileSync(CORE_PATH)
    const hashes: string[] = []
    for (const slug of PACKAGES) {
      const server = readFileSync(join(packagesRoot, slug, 'tools', 'mcp', 'server.mjs'))
      hashes.push(createHash('sha256').update(server).digest('hex'))
      expect(server.byteLength).toBeLessThan(25 * 1024)
      expect(server.equals(coreBytes)).toBe(true)
      const agentRaw = JSON.parse(readFileSync(join(packagesRoot, slug, 'agent.json'), 'utf8'))
      const parsed = parseAgentPackageManifest(agentRaw)
      expect(parsed.ok).toBe(true)
      const files = readUnsignedPackageFiles(join(packagesRoot, slug))
      expect(typeof validateAgentPackageFiles).toBe('function')
      const validated = validateAgentPackageFiles(files)
      expect(validated.slug).toBe(slug)
    }
    expect(new Set(hashes).size).toBe(1)
    expect(hashes[0]).toBe(createHash('sha256').update(coreBytes).digest('hex'))

    const check = await runBuildScript([packagesRoot, '--check'])
    if (check.code !== 0) throw new Error(`check failed: ${check.stderr}`)

    const tamperedPath = join(packagesRoot, 'fund-typo', 'tools', 'mcp', 'server.mjs')
    writeFileSync(tamperedPath, Buffer.concat([readFileSync(tamperedPath), Buffer.from('\n// tampered')]))
    const tampered = await runBuildScript([packagesRoot])
    expect(tampered.code).not.toBe(0)
    const tamperedCheck = await runBuildScript([packagesRoot, '--check'])
    expect(tamperedCheck.code).not.toBe(0)

    const invalidRoot = t2Temp('fund-build-bad-')
    writeFixturePackages(invalidRoot, (slug, manifest) =>
      slug === 'fund-typo' ? { ...manifest, unexpectedField: true } : manifest)
    const invalid = await runBuildScript([invalidRoot])
    expect(invalid.code).not.toBe(0)
  })
})
