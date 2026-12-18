/**
 * Task 1: fund audit bridge core — exact anchor, dual credentials, and a
 * DNS-rebinding-resistant HTTP kernel.
 *
 * `bridge-core.mjs` is an untyped ESM script, so `loadCore()` dynamically
 * imports it with a query string for a fresh module instance per test.
 */
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { EventEmitter } from 'node:events'
import dns from 'node:dns'
import https from 'node:https'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { createServer } from 'node:https'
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
