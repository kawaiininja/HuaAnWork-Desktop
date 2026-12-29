import { createServer, request as httpRequest, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { chmodSync, existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest'
import { randomUUID } from 'node:crypto'
import {
  ROUTE_TABLE,
  NATIVE_ROUTES,
  routeKey,
  handleHuaanworkRequest,
  errorRoute,
  beginProjectDeletion,
  parseSkillOverride,
  RouteError,
  type RouteContext,
} from '../../src/huaanwork-host/routes.ts'
import { hasGit, listTree, type TreeNode } from '../../src/huaanwork-host/native.ts'
import { getAgentsDirectory, setAgentsDirectory } from '../../src/huaanwork-host/sessions.ts'
import { createAgentsHost } from '../../src/huaanwork-host/agents-host.ts'
import { readPendingWorkspaceRoot } from '../../src/huaanwork-host/workspace-state.ts'
import { WORKSPACE_SCAN_DEPTH } from '../../src/client-huaanwork/logic/outcomeCheck.ts'
import type { RpcEvent } from '../../src/client-huaanwork/rpc-types.ts'
import { createTurnScheduler } from '../../src/huaanwork-host/turn-scheduler.ts'
import { readUserSkillToggles } from '../../src/huaanwork-host/skill-local-state.ts'
import { buildSkillArchive, inspectSkillArchive } from '@huaanwork/skill-format'
import {
  configureSkillCatalog,
  resetSkillCatalogForTests,
  SkillCatalogClientError,
  type SkillCatalogClient,
} from '../../src/huaanwork-host/skill-catalog-client.ts'
import { setSkillDiscoveryHost, type SkillDiscoveryHost } from '../../src/huaanwork-host/skill-discovery/host.ts'

const ALL_METHODS = [
  'workspace.open', 'workspace.close',
  'session.send', 'session.cancel', 'session.approve', 'session.reject', 'session.exitPlanMode', 'session.answerInput', 'session.list', 'session.open', 'session.remove', 'session.new', 'session.resume',
  'subagent.list', 'subagent.cancel',
  'settings.get', 'settings.set',
  'auth.status', 'auth.register', 'auth.login', 'auth.logout', 'auth.changePassword',
  'plugin.add', 'plugin.remove', 'plugin.list',
  'skill.centerList', 'skill.mineList', 'skill.invocableList', 'skill.download', 'skill.upload', 'skill.duplicate', 'skill.get', 'skill.create', 'skill.update', 'skill.remove', 'skill.importPreview', 'skill.import', 'skill.setEnabled',
  'skillSuggestion.list', 'skillSuggestion.accept', 'skillSuggestion.dismiss', 'skillSuggestion.suppress', 'skillSuggestion.clearPending', 'skillSuggestion.resetFilters', 'skillSuggestion.openOsPermissions', 'skillSuggestion.ackOsDisclosure',
  'agent.list', 'agent.get', 'agent.refresh', 'agent.setEnabled', 'agent.addEndpoint', 'agent.removeEndpoint',
  'agent.packageList', 'agent.packageDetail', 'agent.packageSetEnabled', 'agent.invocableList',
  'agent.packagePublish', 'agent.packagePublishStatus', 'agent.packageRequestDelist', 'agent.packageInstall', 'agent.packageUpdate', 'agent.packageRemove', 'agent.packageRefresh',
  'status.get',
  'project.list', 'project.create', 'project.open', 'project.remove', 'project.rename',
  'automation.list', 'automation.create', 'automation.update', 'automation.remove', 'automation.stop', 'automation.deleteRun', 'automation.run', 'automation.runs', 'automation.pruneSessions', 'automation.templates',
  'task.list', 'task.create', 'task.remove', 'task.bindSession', 'task.rename', 'task.setModel',
  'artifact.get', 'artifact.content', 'artifact.list',
  'artifact.openFullscreen', 'artifact.download', 'artifact.prepareFrame',
  'expertTeam.list', 'expertTeam.get', 'expertTeam.create', 'expertTeam.update', 'expertTeam.setEnabled', 'expertTeam.remove', 'expertTeam.invocableList', 'expertTeam.runList', 'expertTeam.cancel',
  'knowledge.list', 'knowledge.create', 'knowledge.update', 'knowledge.remove', 'knowledge.sync', 'knowledge.rebuild', 'knowledge.retrySkipped', 'knowledge.organize', 'knowledge.organizeCancel', 'knowledge.docs', 'knowledge.wikiTree', 'knowledge.wikiFile', 'knowledge.events', 'knowledge.chunk', 'knowledge.reveal', 'knowledge.testEmbedding',
  'session.knowledge.get', 'session.knowledge.set',
]

describe('ROUTE_TABLE registry', () => {
  test('118 个方法全部登记,无遗漏无重复', () => {
    expect(ROUTE_TABLE.map((r) => r.method).sort()).toEqual([...ALL_METHODS].sort())
    expect(new Set(ROUTE_TABLE.map((r) => routeKey(r.http, r.path))).size).toBe(ROUTE_TABLE.length)
    expect(ROUTE_TABLE).toHaveLength(118)
  })

  test('automation.stop 登记为 POST /huaanwork/automation/stop 并校验 params.id', async () => {
    const route = ROUTE_TABLE.find((r) => r.method === 'automation.stop')
    expect(route).toBeDefined()
    expect(route?.http).toBe('POST')
    expect(route?.path).toBe('/huaanwork/automation/stop')
    await expect(
      route!.handler({ params: {}, body: {}, query: new URLSearchParams() } as any, {} as any),
    ).rejects.toMatchObject({
      status: 400,
      code: 'store-error',
      message: 'automation.stop requires params.id',
    })
  })

  test('automation.deleteRun 登记为 POST /huaanwork/automation/deleteRun 并校验 id/runId', async () => {
    const route = ROUTE_TABLE.find((r) => r.method === 'automation.deleteRun')
    expect(route).toBeDefined()
    expect(route?.http).toBe('POST')
    expect(route?.path).toBe('/huaanwork/automation/deleteRun')
    // 参数校验先于任何存储访问:即使没有 ctx 也应以 400 拒绝。
    await expect(
      route!.handler({ params: {}, body: {}, query: new URLSearchParams() } as any, {} as any),
    ).rejects.toMatchObject({
      status: 400,
      code: 'store-error',
      message: 'automation.deleteRun requires params.id',
    })
    await expect(
      route!.handler({ params: {}, body: { id: 'a1' }, query: new URLSearchParams() } as any, {} as any),
    ).rejects.toMatchObject({
      status: 400,
      code: 'store-error',
      message: 'automation.deleteRun requires params.runId',
    })
  })

  test('status.get 返回 ready: true', async () => {
    const route = ROUTE_TABLE.find((r) => r.method === 'status.get')!
    expect(route).toBeDefined()
    expect(route.http).toBe('GET')
    expect(route.path).toBe('/huaanwork/status')
    await expect(route.handler({ params: {}, body: undefined, query: new URLSearchParams() } as any, {} as any))
      .resolves.toEqual({ ready: true })
  })

  test('NATIVE_ROUTES 登记两条 git 原生路由', () => {
    expect(NATIVE_ROUTES).toHaveLength(2)
    expect(NATIVE_ROUTES.map((r) => r.path)).toEqual([
      '/huaanwork/git/has-git',
      '/huaanwork/git/tree',
    ])
  })

  test('M4 域写操作诚实 501,不静默假成功(恰 0 个,测试即口径文档)', async () => {
    const notWired: string[] = []
    expect(notWired).toHaveLength(0)
    for (const method of notWired) {
      const route = ROUTE_TABLE.find((r) => r.method === method)!
      expect(route).toBeDefined()
      await expect(route.handler({ params: {}, body: undefined, query: new URLSearchParams() } as any, {} as any))
        .rejects.toMatchObject({
          status: 501,
          code: 'not-implemented',
          message: `M4 接入:${method}`,
        })
    }
  })

  test('除已实现的 118 个方法外其余 0 个方法均返回 501', async () => {
    const implemented = new Set([
      'status.get',
      'settings.get',
      'settings.set',
      'auth.status',
      'auth.register',
      'auth.login',
      'auth.logout',
      'auth.changePassword',
      'session.send',
      'session.cancel',
      'session.approve',
      'session.reject',
      'session.exitPlanMode',
      'session.answerInput',
      'session.list',
      'session.open',
      'session.remove',
      'session.new',
      'session.resume',
      'workspace.open',
      'workspace.close',
      // Task 10:M4 域读路径 + projects/tasks 低复杂度写
      'plugin.list',
      'skill.centerList',
      'skill.mineList',
      'skill.invocableList',
      'skill.download',
      'skill.upload',
      'skill.duplicate',
      'skill.get',
      'agent.list',
      'agent.get',
      'agent.refresh',
      'project.list',
      'project.create',
      'project.open',
      'project.remove',
      'project.rename',
      'automation.list',
      'automation.create',
      'automation.update',
      'automation.remove',
      'automation.stop',
      'automation.deleteRun',
      'automation.runs',
      'automation.run',
      'automation.pruneSessions',
      'automation.templates',
      'task.list',
      'task.create',
      'task.remove',
      'task.bindSession',
      'task.rename',
      'task.setModel',
      // Task 1 (M4): skill 写路径 ×6
      'skill.create',
      'skill.update',
      'skill.remove',
      'skill.importPreview',
      'skill.import',
      'skill.setEnabled',
      // Task 2 (M4): agent 写路径 ×3
      'agent.setEnabled',
      'agent.addEndpoint',
      'agent.removeEndpoint',
      // Task 6 (M4): plugin 写路径 ×2
      'plugin.add',
      'plugin.remove',
      // Task 7 (M1 智能体包): 本地包 RPC ×4
      'agent.packageList',
      'agent.packageDetail',
      'agent.packageSetEnabled',
      'agent.invocableList',
      // Task 11 (M2 智能体包): 签名广场生命周期 RPC ×7
      'agent.packagePublish',
      'agent.packagePublishStatus',
      'agent.packageRequestDelist',
      'agent.packageInstall',
      'agent.packageUpdate',
      'agent.packageRemove',
      'agent.packageRefresh',
      // Task 3 (子代理 run 可见性):list/cancel
      'subagent.list',
      'subagent.cancel',
      // Task 4 (任务结果 Artifact):查询与按需正文 ×3
      'artifact.get',
      'artifact.content',
      'artifact.list',
      // Task 7 (全屏窗口与另存为):声明式原生能力 ×3
      'artifact.openFullscreen',
      'artifact.download',
      'artifact.prepareFrame',
      // 专家团定义与运行 ×9
      'expertTeam.list',
      'expertTeam.get',
      'expertTeam.create',
      'expertTeam.update',
      'expertTeam.setEnabled',
      'expertTeam.remove',
      'expertTeam.invocableList',
      'expertTeam.runList',
      'expertTeam.cancel',
      // Task 5 (M1-3 知识库):17 条表内路由（M2-2 Task 6 增补 retrySkipped；M2-3 Task 4 增补 testEmbedding）
      'knowledge.list',
      'knowledge.create',
      'knowledge.update',
      'knowledge.remove',
      'knowledge.sync',
      'knowledge.rebuild',
      'knowledge.retrySkipped',
      'knowledge.organize',
      'knowledge.organizeCancel',
      'knowledge.docs',
      'knowledge.wikiTree',
      'knowledge.wikiFile',
      'knowledge.events',
      'knowledge.chunk',
      'knowledge.reveal',
      'knowledge.testEmbedding',
      'session.knowledge.get',
      'session.knowledge.set',
      // 自动技能发现候选暂存与 OS 观察门控 ×8
      'skillSuggestion.list',
      'skillSuggestion.accept',
      'skillSuggestion.dismiss',
      'skillSuggestion.suppress',
      'skillSuggestion.clearPending',
      'skillSuggestion.resetFilters',
      'skillSuggestion.openOsPermissions',
      'skillSuggestion.ackOsDisclosure',
    ])
    expect(implemented).toHaveLength(118)
    let notImplementedCount = 0
    for (const route of ROUTE_TABLE) {
      if (implemented.has(route.method)) continue
      notImplementedCount += 1
      await expect(route.handler({ params: {}, body: undefined, query: new URLSearchParams() } as any, {} as any))
        .rejects.toMatchObject({
          status: 501,
          code: 'not-implemented',
        })
    }
    expect(notImplementedCount).toBe(0)
  })
})

describe('native functions', () => {
  let tempDir: string

  beforeAll(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'hw-native-test-'))
  })

  afterAll(() => {
    rmSync(tempDir, { recursive: true, force: true })
  })

  test('hasGit 识别有效 git 仓库与非 git 目录', () => {
    expect(hasGit(process.cwd())).toBe(true)
    expect(hasGit(tempDir)).toBe(false)
  })

  test('listTree 正确遍历目录,过滤敏感路径并排序', () => {
    mkdirSync(join(tempDir, '.git'), { recursive: true })
    mkdirSync(join(tempDir, 'node_modules'), { recursive: true })
    writeFileSync(join(tempDir, '.DS_Store'), 'ds')
    mkdirSync(join(tempDir, 'src'), { recursive: true })
    writeFileSync(join(tempDir, 'src', 'index.ts'), 'export const x = 1')
    writeFileSync(join(tempDir, 'README.md'), '# Hello')

    const tree = listTree(tempDir, 2)
    const names = tree.map((t) => t.name)
    expect(names).not.toContain('.git')
    expect(names).not.toContain('node_modules')
    expect(names).not.toContain('.DS_Store')
    expect(names).toContain('src')
    expect(names).toContain('README.md')
    // 目录优先排序: src 应该在 README.md 之前
    expect(names.indexOf('src')).toBeLessThan(names.indexOf('README.md'))

    const srcNode = tree.find((t) => t.name === 'src')!
    expect(srcNode.isDir).toBe(true)
    expect(srcNode.children?.some((c) => c.name === 'index.ts')).toBe(true)
  })

  test('listTree 在扫描深度下列到相对深度 7,再深一层不列出', () => {
    // 与 outcomeCheck 的契约一致:listTree 展开 level < depth 的目录 ⇒ 树覆盖到相对 depth + 1。
    const root = mkdtempSync(join(tmpdir(), 'hw-native-depth-'))
    const flatten = (nodes: readonly TreeNode[]): string[] =>
      nodes.flatMap((node) => [node.path, ...flatten(node.children ?? [])])
    try {
      const six = join(root, 'a', 'b', 'c', 'd', 'e', 'f')
      mkdirSync(join(six, 'g'), { recursive: true })
      writeFileSync(join(six, 'six.txt'), 'six')
      writeFileSync(join(six, 'g', 'seven.txt'), 'seven')
      const paths = flatten(listTree(root, WORKSPACE_SCAN_DEPTH))
      expect(paths).toContain(join(six, 'six.txt'))
      expect(paths).not.toContain(join(six, 'g', 'seven.txt'))
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

describe('HTTP dispatch & security checks', () => {
  let server: Server
  let baseUrl: string
  let host: string
  let routeCtx: RouteContext
  let profileTempDir: string
  let lastLogged = ''

  beforeAll(async () => {
    profileTempDir = mkdtempSync(join(tmpdir(), 'hw-route-profile-'))
    setAgentsDirectory(createAgentsHost({
      storageRoot: profileTempDir,
      readSettings: () => ({ agents_host: '', agents_port: '', agents_catalog_token: '' }),
    }))
    routeCtx = {
      dshHome: join(profileTempDir, 'dsh'),
      profileDir: profileTempDir,
      pluginInventoryScope: 'fixture-scope',
      workspaceRoot: { current: join(profileTempDir, 'workspace') },
      emit: (_event: RpcEvent) => {},
      logger: (msg: string) => {
        lastLogged = msg
      },
      requestRestart: async () => true,
    }

    server = createServer((req, res) => {
      void handleHuaanworkRequest(req, res, routeCtx, () => baseUrl)
    })

    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve())
    })

    const port = (server.address() as AddressInfo).port
    host = `127.0.0.1:${port}`
    baseUrl = `http://${host}`
  })

  afterAll(async () => {
    rmSync(profileTempDir, { recursive: true, force: true })
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()))
    })
  })

  test('拒绝非 loopback / 跨域伪造请求 (403)', async () => {
    const res = await fetch(`${baseUrl}/huaanwork/status`, {
      headers: {
        Origin: 'http://malicious.attacker.com',
      },
    })
    expect(res.status).toBe(403)
    const json = await res.json()
    expect(json).toEqual({ error: { code: 'forbidden', message: 'Forbidden' } })
  })

  test('允许同源 loopback GET 请求', async () => {
    const res = await fetch(`${baseUrl}/huaanwork/status`, {
      headers: {
        Host: host,
        Origin: baseUrl,
      },
    })
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json).toEqual({ ready: true })
  })

  test('Host 为回环别名放行 / 非回环域名 403', async () => {
    const port = (server.address() as AddressInfo).port

    // 1. 非回环域名 Host 头 -> 403 Forbidden (使用 mockReq 避开 fetch 禁止自定义 Host 头限制)
    const badHostReq = {
      method: 'GET',
      url: '/huaanwork/status',
      headers: {
        host: 'evil.attacker.com',
        origin: baseUrl,
        'sec-fetch-site': 'same-origin',
      },
      socket: { remoteAddress: '127.0.0.1' },
    } as any
    const badChunks: Buffer[] = []
    let badResStatus = 200
    const badMockRes = {
      statusCode: 200,
      setHeader: () => {},
      writeHead: (status: number) => { badResStatus = status },
      end: (data?: string) => { if (data) badChunks.push(Buffer.from(data)) },
    } as any
    await handleHuaanworkRequest(badHostReq, badMockRes, routeCtx, () => baseUrl)
    expect(badResStatus).toBe(403)
    expect(JSON.parse(Buffer.concat(badChunks).toString('utf8'))).toEqual({ error: { code: 'forbidden', message: 'Forbidden' } })

    // 2. [::1] 回环别名放行 (expectedLoopbackOrigin 放行 [::1], 不再经 Host 头推导)
    const mockReq = {
      method: 'GET',
      url: '/huaanwork/status',
      headers: {
        host: `[::1]:${port}`,
        origin: `http://[::1]:${port}`,
        'sec-fetch-site': 'same-origin',
      },
      socket: { remoteAddress: '::1' },
    } as any
    const chunks: Buffer[] = []
    let resStatus = 200
    const mockRes = {
      statusCode: 200,
      setHeader: () => {},
      writeHead: (status: number) => { resStatus = status },
      end: (data?: string) => { if (data) chunks.push(Buffer.from(data)) },
    } as any
    await handleHuaanworkRequest(mockReq, mockRes, routeCtx, () => `http://[::1]:${port}`)
    expect(resStatus).toBe(200)
    expect(JSON.parse(Buffer.concat(chunks).toString('utf8'))).toEqual({ ready: true })
  })

  test('plugin.add 缺少 source 时返回 400 信封,不再是 501', async () => {
    const res = await fetch(`${baseUrl}/huaanwork/plugin/add`, {
      method: 'POST',
      headers: {
        Host: host,
        Origin: baseUrl,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ name: 'test' }),
    })
    expect(res.status).toBe(400)
    const json = await res.json()
    expect(json).toEqual({
      error: { code: 'bad-request', message: 'plugin.add requires params.source' },
    })
  })

  test('未匹配的路由返回 404 信封', async () => {
    const res = await fetch(`${baseUrl}/huaanwork/non-existent`, {
      headers: {
        Host: host,
        Origin: baseUrl,
      },
    })
    expect(res.status).toBe(404)
    const json = await res.json()
    expect(json).toEqual({
      error: { code: 'not-found', message: 'Not Found' },
    })
  })

  test('坏 JSON 请求返回 400 信封', async () => {
    const res = await fetch(`${baseUrl}/huaanwork/workspace/open`, {
      method: 'POST',
      headers: {
        Host: host,
        Origin: baseUrl,
        'Content-Type': 'application/json',
      },
      body: '{ broken json',
    })
    expect(res.status).toBe(400)
    const json = await res.json()
    expect(json).toEqual({
      error: { code: 'bad-request', message: 'Invalid JSON' },
    })
  })

  test('超 1 MiB 载荷返回 413 信封', async () => {
    const bigBody = JSON.stringify({ data: 'x'.repeat(1024 * 1024 + 10) })
    const res = await fetch(`${baseUrl}/huaanwork/workspace/open`, {
      method: 'POST',
      headers: {
        Host: host,
        Origin: baseUrl,
        'Content-Type': 'application/json',
      },
      body: bigBody,
    })
    expect(res.status).toBe(413)
    const json = await res.json()
    expect(json).toEqual({
      error: { code: 'payload-too-large', message: 'Payload Too Large' },
    })
  })

  test('分块流式传输超 1 MiB 载荷返回 413 信封 (Transfer-Encoding: chunked)', async () => {
    const chunk = 'x'.repeat(64 * 1024)
    const res = await new Promise<{ status: number; json: any }>((resolve, reject) => {
      const clientReq = httpRequest(
        `${baseUrl}/huaanwork/workspace/open`,
        {
          method: 'POST',
          headers: {
            Host: host,
            Origin: baseUrl,
            'Content-Type': 'application/json',
            'Transfer-Encoding': 'chunked',
          },
        },
        (clientRes) => {
          let data = ''
          clientRes.on('data', (c) => {
            data += c
          })
          clientRes.on('end', () => {
            try {
              resolve({ status: clientRes.statusCode ?? 0, json: JSON.parse(data) })
            } catch (err) {
              reject(err)
            }
          })
        },
      )
      clientReq.on('error', reject)
      // Send 17 chunks of 64KB = 1088KB > 1024KB
      for (let i = 0; i < 17; i++) {
        clientReq.write(chunk)
      }
      clientReq.end()
    })

    expect(res.status).toBe(413)
    expect(res.json).toEqual({
      error: { code: 'payload-too-large', message: 'Payload Too Large' },
    })
  })

  test('workspace.open 同根短路:200 返回 { workspaceRoot },不触发重启', async () => {
    const current = join(profileTempDir, 'workspace')
    mkdirSync(current, { recursive: true })
    const res = await fetch(`${baseUrl}/huaanwork/workspace/open`, {
      method: 'POST',
      headers: {
        Host: host,
        Origin: baseUrl,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ root: current }),
    })
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json).toEqual({ workspaceRoot: current })
  })

  test('workspace.close 切回中立根并返回 200', async () => {
    const previous = routeCtx.workspaceRoot.current
    routeCtx.workspaceRoot.current = join(profileTempDir, 'repo-busy')
    try {
      const res = await fetch(`${baseUrl}/huaanwork/workspace/close`, {
        method: 'POST',
        headers: {
          Host: host,
          Origin: baseUrl,
          'Content-Type': 'application/json',
        },
        body: '{}',
      })
      expect(res.status).toBe(200)
      const json = await res.json()
      expect(json).toEqual({ workspaceRoot: join(profileTempDir, 'workspace') })
    } finally {
      routeCtx.workspaceRoot.current = previous
    }
  })

  test('原生 git 路由分发', async () => {
    const gitRes = await fetch(
      `${baseUrl}/huaanwork/git/has-git?root=${encodeURIComponent(process.cwd())}`,
      {
        headers: { Host: host, Origin: baseUrl },
      },
    )
    expect(gitRes.status).toBe(200)
    expect(await gitRes.json()).toBe(true)

    const treeRes = await fetch(
      `${baseUrl}/huaanwork/git/tree?root=${encodeURIComponent(process.cwd())}&depth=1`,
      {
        headers: { Host: host, Origin: baseUrl },
      },
    )
    expect(treeRes.status).toBe(200)
    const tree = await treeRes.json()
    expect(Array.isArray(tree)).toBe(true)
    expect(tree.length).toBeGreaterThan(0)
  })

  test('GET /huaanwork/settings 返回缺省配置', async () => {
    const res = await fetch(`${baseUrl}/huaanwork/settings`, {
      headers: { Host: host, Origin: baseUrl },
    })
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.theme).toBe('system')
    expect(json.allow_network).toBe(false)
    expect(json.guard_mode).toBe('ask')
    expect(json.models).toHaveLength(1)
  })

  test('PUT /huaanwork/settings 遇到公网公用机地址返回 400 validation', async () => {
    const res = await fetch(`${baseUrl}/huaanwork/settings`, {
      method: 'PUT',
      headers: {
        Host: host,
        Origin: baseUrl,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ agents_host: '8.8.8.8', agents_port: 8080 }),
    })
    expect(res.status).toBe(400)
    const json = await res.json()
    expect(json).toEqual({
      error: {
        code: 'validation',
        message: '公用机地址必须是本机或局域网（含 .local），禁止公网主机名',
      },
    })
  })

  test('PUT /huaanwork/settings 有效设置更新并返回最新配置', async () => {
    const res = await fetch(`${baseUrl}/huaanwork/settings`, {
      method: 'PUT',
      headers: {
        Host: host,
        Origin: baseUrl,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ theme: 'dark', allow_network: true }),
    })
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.theme).toBe('dark')
    expect(json.allow_network).toBe(true)

    const getRes = await fetch(`${baseUrl}/huaanwork/settings`, {
      headers: { Host: host, Origin: baseUrl },
    })
    const getJson = await getRes.json()
    expect(getJson.theme).toBe('dark')
    expect(getJson.allow_network).toBe(true)
  })

  test('PUT /huaanwork/settings 写入并发上限在无运行时上下文时仍 200(主动排空无副作用)', async () => {
    const res = await fetch(`${baseUrl}/huaanwork/settings`, {
      method: 'PUT',
      headers: {
        Host: host,
        Origin: baseUrl,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ max_concurrent_turns: 5 }),
    })
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.max_concurrent_turns).toBe(5)
  })

  test('auth 域全生命周期: 状态 -> 注册 -> 登出 -> 错密拒绝 -> 正确登录 -> 改密', async () => {
    // 1. 初始状态 needs-register
    const status1 = await fetch(`${baseUrl}/huaanwork/auth/status`, {
      method: 'POST',
      headers: { Host: host, Origin: baseUrl },
    })
    expect(status1.status).toBe(200)
    expect(await status1.json()).toEqual({ state: 'needs-register' })

    // 2. 注册
    const regRes = await fetch(`${baseUrl}/huaanwork/auth/register`, {
      method: 'POST',
      headers: { Host: host, Origin: baseUrl, 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'alice', password: 'password123' }),
    })
    expect(regRes.status).toBe(200)
    expect(await regRes.json()).toEqual({ state: 'logged-in', username: 'alice' })

    // 3. 登出
    const logoutRes = await fetch(`${baseUrl}/huaanwork/auth/logout`, {
      method: 'POST',
      headers: { Host: host, Origin: baseUrl },
    })
    expect(logoutRes.status).toBe(200)
    expect(await logoutRes.json()).toEqual({ state: 'logged-out', username: 'alice' })

    // 4. 错误密码登录返回 400 auth-failed
    const failLogin = await fetch(`${baseUrl}/huaanwork/auth/login`, {
      method: 'POST',
      headers: { Host: host, Origin: baseUrl, 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'alice', password: 'wrongpassword' }),
    })
    expect(failLogin.status).toBe(400)
    expect(await failLogin.json()).toEqual({
      error: { code: 'auth-failed', message: '用户名或密码错误' },
    })

    // 5. 正确密码登录
    const okLogin = await fetch(`${baseUrl}/huaanwork/auth/login`, {
      method: 'POST',
      headers: { Host: host, Origin: baseUrl, 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'alice', password: 'password123' }),
    })
    expect(okLogin.status).toBe(200)
    expect(await okLogin.json()).toEqual({ state: 'logged-in', username: 'alice' })

    // 6. 修改密码
    const changeRes = await fetch(`${baseUrl}/huaanwork/auth/changePassword`, {
      method: 'POST',
      headers: { Host: host, Origin: baseUrl, 'Content-Type': 'application/json' },
      body: JSON.stringify({ current: 'password123', next: 'newpassword456' }),
    })
    expect(changeRes.status).toBe(200)
    expect(await changeRes.json()).toEqual({ state: 'logged-in', username: 'alice' })

    // 登出后用新密码验证
    await fetch(`${baseUrl}/huaanwork/auth/logout`, {
      method: 'POST',
      headers: { Host: host, Origin: baseUrl },
    })
    const newLogin = await fetch(`${baseUrl}/huaanwork/auth/login`, {
      method: 'POST',
      headers: { Host: host, Origin: baseUrl, 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'alice', password: 'newpassword456' }),
    })
    expect(newLogin.status).toBe(200)
    expect(await newLogin.json()).toEqual({ state: 'logged-in', username: 'alice' })
  })

  test('非 RouteError 异常触发 500 internal 回退并记录日志', async () => {
    const originalProfile = routeCtx.profileDir
    const conflictFile = join(profileTempDir, 'conflict-file')
    writeFileSync(conflictFile, 'blocking file', 'utf8')
    routeCtx.profileDir = conflictFile

    try {
      const res = await fetch(`${baseUrl}/huaanwork/settings`, {
        method: 'PUT',
        headers: {
          Host: host,
          Origin: baseUrl,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ theme: 'dark' }),
      })
      expect(res.status).toBe(500)
      const json = await res.json()
      expect(json).toEqual({
        error: { code: 'internal', message: 'Internal Server Error' },
      })
      expect(lastLogged).toContain('Internal error handling PUT /huaanwork/settings')
    } finally {
      routeCtx.profileDir = originalProfile
    }
  })
})

describe('M4 域读路径路由(Task 10 真实化)', () => {
  let server: Server
  let baseUrl: string
  let host: string
  let routeCtx: RouteContext
  let profileTempDir: string

  const authed = (init: RequestInit = {}): RequestInit => ({
    ...init,
    headers: { Host: host, Origin: baseUrl, ...(init.headers ?? {}) },
  })

  beforeAll(async () => {
    profileTempDir = mkdtempSync(join(tmpdir(), 'hw-route-m4-'))
    routeCtx = {
      dshHome: join(profileTempDir, 'dsh'),
      profileDir: profileTempDir,
      pluginInventoryScope: 'fixture-scope',
      workspaceRoot: { current: join(profileTempDir, 'workspace') },
      emit: (_event: RpcEvent) => {},
      logger: () => {},
      requestRestart: async () => true,
    }
    mkdirSync(routeCtx.workspaceRoot.current, { recursive: true })

    server = createServer((req, res) => {
      void handleHuaanworkRequest(req, res, routeCtx, () => baseUrl)
    })
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve())
    })
    const port = (server.address() as AddressInfo).port
    host = `127.0.0.1:${port}`
    baseUrl = `http://${host}`
  })

  afterAll(async () => {
    rmSync(profileTempDir, { recursive: true, force: true })
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()))
    })
  })

  test('project 域:list → create → rename → open(同根短路)→ remove 级联', async () => {
    // list 初始空表。
    const list0 = await fetch(`${baseUrl}/huaanwork/project/list`, authed())
    expect(list0.status).toBe(200)
    expect(await list0.json()).toEqual({ projects: [] })

    // create:新目录入库;重复 root 400 + 旧中文文案。
    const projectRoot = join(profileTempDir, 'repo-x')
    mkdirSync(projectRoot, { recursive: true })
    const created = await fetch(`${baseUrl}/huaanwork/project/create`, authed({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ root: projectRoot }),
    }))
    expect(created.status).toBe(200)
    const { project } = await created.json()
    expect(project.name).toBe('repo-x')

    const dup = await fetch(`${baseUrl}/huaanwork/project/create`, authed({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ root: projectRoot }),
    }))
    expect(dup.status).toBe(400)
    expect(await dup.json()).toEqual({
      error: { code: 'store-error', message: '该目录已是项目：repo-x' },
    })

    // rename。
    const renamed = await fetch(`${baseUrl}/huaanwork/project/rename`, authed({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ projectId: project.id, name: '投研平台' }),
    }))
    expect(renamed.status).toBe(200)
    expect((await renamed.json()).project.name).toBe('投研平台')

    // open:当前工作区即项目根时短路 { workspaceRoot, project },不触发重启。
    routeCtx.workspaceRoot.current = projectRoot
    const opened = await fetch(`${baseUrl}/huaanwork/project/open`, authed({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ projectId: project.id }),
    }))
    expect(opened.status).toBe(200)
    const openedJson = await opened.json()
    expect(openedJson.workspaceRoot).toBe(projectRoot)
    expect(openedJson.project.id).toBe(project.id)

    // open 不存在项目:400 + 原文。
    const missing = await fetch(`${baseUrl}/huaanwork/project/open`, authed({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ projectId: 'nope' }),
    }))
    expect(missing.status).toBe(400)
    expect(await missing.json()).toEqual({
      error: { code: 'workspace-error', message: 'project nope was not found' },
    })

    // open 异根:进程内热切换,200 带 workspaceRoot,不重启、不写 pendingRoot。
    const otherRoot = join(profileTempDir, 'repo-y')
    mkdirSync(otherRoot, { recursive: true })
    const createdY = await fetch(`${baseUrl}/huaanwork/project/create`, authed({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ root: otherRoot }),
    }))
    const { project: projectY } = await createdY.json()
    routeCtx.workspaceRoot.current = join(profileTempDir, 'workspace')
    let restartCalls = 0
    routeCtx.requestRestart = async () => {
      restartCalls += 1
      return true
    }
    const openedY = await fetch(`${baseUrl}/huaanwork/project/open`, authed({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ projectId: projectY.id }),
    }))
    expect(openedY.status).toBe(200)
    const openedYJson = await openedY.json()
    expect(openedYJson).toMatchObject({ workspaceRoot: otherRoot })
    expect(openedYJson.restarting).toBeUndefined()
    expect(openedYJson.project.id).toBe(projectY.id)
    expect(routeCtx.workspaceRoot.current).toBe(otherRoot)
    expect(restartCalls).toBe(0)
    expect(readPendingWorkspaceRoot(profileTempDir)).toBeNull()

    // 清理 repo-y,不影响下方级联删除的空表断言。
    await fetch(`${baseUrl}/huaanwork/project/remove`, authed({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ projectId: projectY.id }),
    }))

    // remove 级联:项目下任务与自动化一并清理。
    writeFileSync(join(profileTempDir, 'tasks.json'), JSON.stringify({
      tasks: [
        { id: 't1', projectId: project.id, name: '子任务', createdAt: 1 },
        { id: 't2', projectId: 'other', name: '保留', createdAt: 2 },
      ],
    }))
    writeFileSync(join(profileTempDir, 'automations.json'), JSON.stringify({
      automations: [{
        id: 'a1', projectId: project.id, name: '自动化', kind: 'agent',
        schedule: { kind: 'manual' }, enabled: true, createdAt: 1,
      }],
    }))
    mkdirSync(join(profileTempDir, 'automations'), { recursive: true })
    writeFileSync(join(profileTempDir, 'automations', 'a1.runs.jsonl'), `${JSON.stringify({
      runId: 'r1', startedAt: 1, endedAt: 2, ok: true, output: 'x',
    })}\n`)

    const removed = await fetch(`${baseUrl}/huaanwork/project/remove`, authed({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ projectId: project.id }),
    }))
    expect(removed.status).toBe(200)
    expect(await removed.json()).toMatchObject({ removed: true })

    const list1 = await (await fetch(`${baseUrl}/huaanwork/project/list`, authed())).json()
    expect(list1.projects).toEqual([])
    const tasks1 = await (await fetch(`${baseUrl}/huaanwork/task/list`, authed())).json()
    expect(tasks1.tasks.map((t: { id: string }) => t.id)).toEqual(['t2'])
    const auto1 = await (await fetch(`${baseUrl}/huaanwork/automation/list`, authed())).json()
    expect(auto1.automations).toEqual([])
  })

  test('task 域:list 支持 projectId query;create 校验项目存在;bindSession/rename/remove', async () => {
    writeFileSync(join(profileTempDir, 'projects.json'), JSON.stringify({
      projects: [{ id: 'p1', name: 'P1', root: '/tmp/p1', createdAt: 1 }],
    }))

    const created = await fetch(`${baseUrl}/huaanwork/task/create`, authed({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ projectId: 'p1', name: '任务甲' }),
    }))
    expect(created.status).toBe(200)
    const { task } = await created.json()

    // list?projectId= 过滤(query contract 的服务端直读)。
    const scoped = await fetch(`${baseUrl}/huaanwork/task/list?projectId=p1`, authed())
    expect((await scoped.json()).tasks.map((t: { id: string }) => t.id)).toEqual([task.id])
    const empty = await fetch(`${baseUrl}/huaanwork/task/list?projectId=no-such-project`, authed())
    expect((await empty.json()).tasks).toEqual([])

    // create 挂在不存在的项目:400 + 原文。
    const bad = await fetch(`${baseUrl}/huaanwork/task/create`, authed({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ projectId: 'missing', name: 'x' }),
    }))
    expect(bad.status).toBe(400)
    expect(await bad.json()).toEqual({
      error: { code: 'store-error', message: 'project missing was not found' },
    })

    // bindSession 幂等 + rename + remove。
    const bound = await fetch(`${baseUrl}/huaanwork/task/bindSession`, authed({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ taskId: task.id, sessionId: 'sess-1' }),
    }))
    expect((await bound.json()).task.sessionId).toBe('sess-1')
    const rebound = await fetch(`${baseUrl}/huaanwork/task/bindSession`, authed({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ taskId: task.id, sessionId: 'sess-1' }),
    }))
    expect(rebound.status).toBe(200)

    const renamed = await fetch(`${baseUrl}/huaanwork/task/rename`, authed({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ taskId: task.id, name: '新任务名' }),
    }))
    expect((await renamed.json()).task.name).toBe('新任务名')

    // setModel:落盘并回读;空 modelId 400;缺 taskId 400(Task 9)。
    const modeled = await fetch(`${baseUrl}/huaanwork/task/setModel`, authed({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ taskId: task.id, modelId: 'm2' }),
    }))
    expect(modeled.status).toBe(200)
    expect(await modeled.json()).toMatchObject({ task: { id: task.id, modelId: 'm2' } })
    const afterModel = await (await fetch(`${baseUrl}/huaanwork/task/list`, authed())).json()
    expect(afterModel.tasks.find((t: { id: string }) => t.id === task.id).modelId).toBe('m2')

    const blankModel = await fetch(`${baseUrl}/huaanwork/task/setModel`, authed({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ taskId: task.id, modelId: '  ' }),
    }))
    expect(blankModel.status).toBe(400)
    expect(await blankModel.json()).toEqual({
      error: { code: 'store-error', message: '任务模型不存在' },
    })
    const noModel = await fetch(`${baseUrl}/huaanwork/task/setModel`, authed({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ taskId: task.id }),
    }))
    expect(noModel.status).toBe(400)
    expect(await noModel.json()).toEqual({
      error: { code: 'store-error', message: 'task.setModel requires params.modelId' },
    })

    const removed = await fetch(`${baseUrl}/huaanwork/task/remove`, authed({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: task.id }),
    }))
    expect(await removed.json()).toEqual({ removed: true })
  })

  test('automation 域:list(带 runs/missed 汇总)→ runs(query id/limit/status)→ templates', async () => {
    writeFileSync(join(profileTempDir, 'automations.json'), JSON.stringify({
      automations: [{
        id: 'a1', projectId: null, name: '巡检', kind: 'agent',
        schedule: { kind: 'hourly', minute: 0 }, enabled: true, createdAt: 1,
      }],
    }))
    mkdirSync(join(profileTempDir, 'automations'), { recursive: true })
    const runsFixture = [
      { runId: 'r1', startedAt: 1, endedAt: 2, ok: true, output: 'fine' },
      { runId: 'r2', startedAt: 3, endedAt: 4, ok: false, output: 'boom', status: 'missed' },
      { runId: 'r3', startedAt: 5, endedAt: 6, ok: false, output: 'late', status: 'missed' },
    ]
    writeFileSync(join(profileTempDir, 'automations', 'a1.runs.jsonl'), `${runsFixture.map((r) => JSON.stringify(r)).join('\n')}\n`)

    // list:runs 带最近 5 条;missed 从全量筛。
    const listed = await fetch(`${baseUrl}/huaanwork/automation/list`, authed())
    const listJson = await listed.json()
    expect(listJson.automations).toHaveLength(1)
    expect(listJson.runs.a1.map((r: { runId: string }) => r.runId)).toEqual(['r1', 'r2', 'r3'])
    expect(listJson.missed.a1.map((r: { runId: string }) => r.runId)).toEqual(['r2', 'r3'])

    // runs?id= 全量;limit 截尾;status 筛选。
    const all = await fetch(`${baseUrl}/huaanwork/automation/runs?id=a1`, authed())
    expect((await all.json()).runs).toHaveLength(3)
    const limited = await fetch(`${baseUrl}/huaanwork/automation/runs?id=a1&limit=2`, authed())
    expect((await limited.json()).runs.map((r: { runId: string }) => r.runId)).toEqual(['r2', 'r3'])
    const missedOnly = await fetch(`${baseUrl}/huaanwork/automation/runs?id=a1&status=missed`, authed())
    expect((await missedOnly.json()).runs.map((r: { runId: string }) => r.runId)).toEqual(['r2', 'r3'])

    // 缺 id:400。
    const noId = await fetch(`${baseUrl}/huaanwork/automation/runs`, authed())
    expect(noId.status).toBe(400)
    expect(await noId.json()).toEqual({
      error: { code: 'store-error', message: 'automation.runs requires params.id' },
    })

    // automation.stop:缺 id 在触达运行态之前就以 400 拒绝(Task 8)。
    const stopNoId = await fetch(
      `${baseUrl}/huaanwork/automation/stop`,
      authed({ method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }),
    )
    expect(stopNoId.status).toBe(400)
    expect(await stopNoId.json()).toEqual({
      error: { code: 'store-error', message: 'automation.stop requires params.id' },
    })

    // templates:随包模板数组。
    const templates = await fetch(`${baseUrl}/huaanwork/automation/templates`, authed())
    expect(templates.status).toBe(200)
    const templateJson = await templates.json()
    expect(Array.isArray(templateJson.templates)).toBe(true)
    expect(templateJson.templates.length).toBeGreaterThan(0)
  })

  test('skill 域:centerList 合并内置+缓存,mineList 只含本地 → get 按 name/source query', async () => {
    // 用户技能直接落盘(写路径 M4,这里只准备读 fixture)。
    mkdirSync(join(profileTempDir, 'skills', 'demo'), { recursive: true })
    writeFileSync(join(profileTempDir, 'skills', 'demo', 'SKILL.md'), '---\nname: demo\ndescription: 演示\n---\n\n正文\n')

    const centerListed = await fetch(`${baseUrl}/huaanwork/skill/center/list`, authed())
    const center = await centerListed.json()
    const centerByName = (name: string) => center.skills.find((s: { name: string }) => s.name === name)
    // 未配置远端:内置仍在,并给出规格 §5.4 原文的离线提示。
    expect(center.catalogError).toBe('共享技能库不可用，当前显示内置技能与已缓存内容')
    expect(centerByName('explore')).toMatchObject({ source: 'bundled', downloadState: 'not-applicable' })
    expect(centerByName('demo')).toBeUndefined()

    const mineListed = await fetch(`${baseUrl}/huaanwork/skill/mine/list`, authed())
    const mine = await mineListed.json()
    const byName = (name: string) => mine.skills.find((s: { name: string }) => s.name === name)
    expect(byName('demo')).toMatchObject({
      source: 'user',
      description: '演示',
      enabled: false,
      origin: { kind: 'created' },
      publishState: 'not-published',
    })
    expect(byName('demo').contentDigest).toMatch(/^sha256:[0-9a-f]{64}$/)
    const names = mine.skills.map((s: { name: string }) => s.name)
    expect([...names].sort((a: string, b: string) => a.localeCompare(b))).toEqual(names)

    // get:source 定向 + 未找到 400 原文。
    const got = await fetch(`${baseUrl}/huaanwork/skill/get?name=demo&source=user`, authed())
    expect(got.status).toBe(200)
    expect((await got.json()).skill.content).toBe('正文')

    const bundledGot = await fetch(`${baseUrl}/huaanwork/skill/get?name=explore&source=bundled`, authed())
    expect((await bundledGot.json()).skill.source).toBe('bundled')

    // source 白名单已收窄:external 不再是合法定向来源。
    const externalSource = await fetch(`${baseUrl}/huaanwork/skill/get?name=demo&source=external`, authed())
    expect(externalSource.status).toBe(400)
    expect(await externalSource.json()).toEqual({
      error: { code: 'store-error', message: 'skill.get source must be one of bundled | user | catalog, got external' },
    })

    const missing = await fetch(`${baseUrl}/huaanwork/skill/get?name=missing`, authed())
    expect(missing.status).toBe(400)
    expect(await missing.json()).toEqual({
      error: { code: 'store-error', message: 'skill missing was not found' },
    })

    const noName = await fetch(`${baseUrl}/huaanwork/skill/get`, authed())
    expect(noName.status).toBe(400)
    expect(await noName.json()).toEqual({
      error: { code: 'store-error', message: 'skill.get requires params.name' },
    })
  })

  test('skill 域:catalog 精确 revision 只读预览且不写本地', async () => {
    const files = [
      { path: 'SKILL.md', data: Buffer.from('---\nname: demo\ndescription: 共享演示\n---\n\n共享正文\n', 'utf8') },
    ]
    const archive = await buildSkillArchive(files)
    const inspected = await inspectSkillArchive(archive)
    const summary = {
      name: 'demo',
      revision: 1,
      description: '共享演示',
      publisher: 'alice',
      digest: inspected.digest,
      size: archive.byteLength,
      updatedAt: '2026-11-14T00:00:00.000Z',
    }
    const makeClient = (overrides: Partial<{ digest: string; archive: Buffer }> = {}): SkillCatalogClient => ({
      listSharedSkills: async () => [],
      getSkillRevision: async (name, revision) => ({
        ...summary,
        name,
        revision,
        ...(overrides.digest === undefined ? {} : { digest: overrides.digest }),
      }),
      downloadSkillArchive: async () => overrides.archive ?? archive,
      publishSkill: async () => { throw new Error('publishSkill is not used in this test') },
    })
    configureSkillCatalog({
      readSettings: () => ({
        agents_host: '127.0.0.1',
        agents_port: 18080,
        agents_catalog_token: '',
        agents_skill_upload_token: '',
      }),
      client: makeClient(),
    })
    try {
      const localFile = join(profileTempDir, 'skills', 'demo', 'SKILL.md')
      const localBefore = existsSync(localFile) ? readFileSync(localFile, 'utf8') : undefined
      const ok = await fetch(`${baseUrl}/huaanwork/skill/get?name=demo&source=catalog&revision=1`, authed())
      expect(ok.status).toBe(200)
      expect(await ok.json()).toMatchObject({
        skill: { name: 'demo', source: 'catalog', description: '共享演示', content: '共享正文' },
      })
      // 只读预览:本地既有副本不发生变化(更不会被创建/覆盖)。
      expect(existsSync(localFile) ? readFileSync(localFile, 'utf8') : undefined).toBe(localBefore)

      const missingRevision = await fetch(`${baseUrl}/huaanwork/skill/get?name=demo&source=catalog`, authed())
      expect(missingRevision.status).toBe(400)
      const zeroRevision = await fetch(`${baseUrl}/huaanwork/skill/get?name=demo&source=catalog&revision=0`, authed())
      expect(zeroRevision.status).toBe(400)

      // 名称与存档不一致:拒绝。
      const otherFiles = [
        { path: 'SKILL.md', data: Buffer.from('---\nname: other\ndescription: 别的技能\n---\n\n其它\n', 'utf8') },
      ]
      const otherArchive = await buildSkillArchive(otherFiles)
      const otherInspected = await inspectSkillArchive(otherArchive)
      configureSkillCatalog({
        readSettings: () => ({
          agents_host: '127.0.0.1',
          agents_port: 18080,
          agents_catalog_token: '',
          agents_skill_upload_token: '',
        }),
        client: {
          listSharedSkills: async () => [],
          getSkillRevision: async () => ({ ...summary, digest: otherInspected.digest }),
          downloadSkillArchive: async () => otherArchive,
          publishSkill: async () => { throw new Error('publishSkill is not used in this test') },
        },
      })
      const mismatchedName = await fetch(`${baseUrl}/huaanwork/skill/get?name=demo&source=catalog&revision=1`, authed())
      expect(mismatchedName.status).toBe(400)
      expect(JSON.stringify(await mismatchedName.json())).toContain('does not match')

      // 摘要与目录记录不一致:拒绝。
      configureSkillCatalog({
        readSettings: () => ({
          agents_host: '127.0.0.1',
          agents_port: 18080,
          agents_catalog_token: '',
          agents_skill_upload_token: '',
        }),
        client: makeClient({ digest: `sha256:${'f'.repeat(64)}` }),
      })
      const mismatchedDigest = await fetch(`${baseUrl}/huaanwork/skill/get?name=demo&source=catalog&revision=1`, authed())
      expect(mismatchedDigest.status).toBe(400)
      expect(JSON.stringify(await mismatchedDigest.json())).toContain('digest')
    } finally {
      resetSkillCatalogForTests()
    }
  })

  test('skill 域:download 只接受 source/name/revision,冲突映射 409', async () => {
    const files = [
      { path: 'SKILL.md', data: Buffer.from('---\nname: pdf\ndescription: 共享 pdf\n---\n\n共享正文\n', 'utf8') },
    ]
    const archive = await buildSkillArchive(files)
    const inspected = await inspectSkillArchive(archive)
    configureSkillCatalog({
      readSettings: () => ({
        agents_host: '127.0.0.1',
        agents_port: 18080,
        agents_catalog_token: '',
        agents_skill_upload_token: '',
      }),
      client: {
        listSharedSkills: async () => [],
        getSkillRevision: async (name, revision) => ({
          name,
          revision,
          description: '共享 pdf',
          publisher: 'alice',
          digest: inspected.digest,
          size: archive.byteLength,
          updatedAt: '2026-11-14T00:00:00.000Z',
        }),
        downloadSkillArchive: async () => archive,
        publishSkill: async () => { throw new Error('publishSkill is not used in this test') },
      },
    })
    try {
      const post = (body: unknown) => fetch(`${baseUrl}/huaanwork/skill/download`, authed({
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }))

      // path/url 永不接受。
      expect((await post({ source: 'catalog', name: 'pdf', revision: 1, path: '/etc/passwd' })).status).toBe(400)
      expect((await post({ source: 'catalog', name: 'pdf', revision: 1, url: 'http://x' })).status).toBe(400)
      // catalog 缺 revision 或非法 revision → 400。
      expect((await post({ source: 'catalog', name: 'pdf' })).status).toBe(400)
      expect((await post({ source: 'catalog', name: 'pdf', revision: 0 })).status).toBe(400)
      // 非法 source → 400。
      expect((await post({ source: 'external', name: 'pdf' })).status).toBe(400)

      const downloaded = await post({ source: 'catalog', name: 'pdf', revision: 1 })
      expect(downloaded.status).toBe(200)
      const body = await downloaded.json()
      expect(body).toMatchObject({ created: true, updated: false })
      expect(body.skill).toMatchObject({ name: 'pdf', source: 'user', enabled: false })
      expect(body.skill.origin).toMatchObject({ kind: 'catalog', name: 'pdf', revision: 1 })

      // 同名但来源不同(本地已是 catalog 副本,再请求 bundled)→ 409。
      const conflict = await post({ source: 'bundled', name: 'pdf' })
      expect(conflict.status).toBe(409)
      expect((await conflict.json()).error.code).toBe('local-skill-conflict')
    } finally {
      // The shared profile must not keep this download: later cases assert that
      // the bundled pdf has no local copy.
      rmSync(join(profileTempDir, 'skills', 'pdf'), { recursive: true, force: true })
      resetSkillCatalogForTests()
    }
  })

  test('skill 域:upload 只接受 name,冲突映射 409', async () => {
    const makeClient = (fail?: 'skill-name-conflict') => ({
      listSharedSkills: async () => [],
      getSkillRevision: async () => { throw new Error('unused') },
      downloadSkillArchive: async () => Buffer.alloc(0),
      publishSkill: async (name: string, archive: Buffer) => {
        if (fail !== undefined) throw new SkillCatalogClientError('冲突', fail, 409)
        return {
          skill: {
            name,
            revision: 1,
            description: 'demo',
            publisher: 'alice',
            digest: `sha256:${'a'.repeat(64)}`,
            size: archive.byteLength,
            updatedAt: '2026-11-14T00:00:00.000Z',
          },
          created: true,
        }
      },
    })
    configureSkillCatalog({
      readSettings: () => ({
        agents_host: '127.0.0.1',
        agents_port: 18080,
        agents_catalog_token: '',
        agents_skill_upload_token: 'upload-token',
      }),
      client: makeClient(),
    })
    try {
      mkdirSync(join(profileTempDir, 'skills', 'up-load'), { recursive: true })
      writeFileSync(
        join(profileTempDir, 'skills', 'up-load', 'SKILL.md'),
        '---\nname: up-load\ndescription: up-load\n---\n\n正文\n',
        'utf8',
      )
      const post = (body: unknown) => fetch(`${baseUrl}/huaanwork/skill/upload`, authed({
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }))
      expect((await post({ name: 'up-load', path: '/etc/passwd' })).status).toBe(400)
      expect((await post({ name: 'up-load', url: 'http://x' })).status).toBe(400)
      expect((await post({})).status).toBe(400)

      const ok = await post({ name: 'up-load' })
      expect(ok.status).toBe(200)
      expect(await ok.json()).toMatchObject({ created: true, skill: { name: 'up-load', publishedRevision: 1 } })

      configureSkillCatalog({
        readSettings: () => ({
          agents_host: '127.0.0.1',
          agents_port: 18080,
          agents_catalog_token: '',
          agents_skill_upload_token: 'upload-token',
        }),
        client: makeClient('skill-name-conflict'),
      })
      // A second local skill that has never been published.
      mkdirSync(join(profileTempDir, 'skills', 'up-conflict'), { recursive: true })
      writeFileSync(
        join(profileTempDir, 'skills', 'up-conflict', 'SKILL.md'),
        '---\nname: up-conflict\ndescription: up-conflict\n---\n\n正文\n',
        'utf8',
      )
      const conflict = await post({ name: 'up-conflict' })
      expect(conflict.status).toBe(409)
      expect((await conflict.json()).error.code).toBe('skill-name-conflict')
    } finally {
      rmSync(join(profileTempDir, 'skills', 'up-load'), { recursive: true, force: true })
      rmSync(join(profileTempDir, 'skills', 'up-conflict'), { recursive: true, force: true })
      resetSkillCatalogForTests()
    }
  })

  test('skill 域:duplicate 复制为 created/未启用并校验目标名', async () => {
    mkdirSync(join(profileTempDir, 'skills', 'dup-source'), { recursive: true })
    writeFileSync(
      join(profileTempDir, 'skills', 'dup-source', 'SKILL.md'),
      '---\nname: dup-source\ndescription: dup-source\n---\n\n正文\n',
      'utf8',
    )
    writeFileSync(join(profileTempDir, 'skills', 'dup-source', 'helper.mjs'), 'console.log(1)\n', 'utf8')
    const post = (body: unknown) => fetch(`${baseUrl}/huaanwork/skill/duplicate`, authed({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }))
    try {
      expect((await post({ source: 'dup-source' })).status).toBe(400)
      expect((await post({ source: 'dup-source', name: 'Bad Name' })).status).toBe(400)
      const ok = await post({ source: 'dup-source', name: 'dup-copy' })
      expect(ok.status).toBe(200)
      expect(await ok.json()).toMatchObject({
        skill: { name: 'dup-copy', enabled: false, origin: { kind: 'created' } },
      })
      expect(existsSync(join(profileTempDir, 'skills', 'dup-copy', 'helper.mjs'))).toBe(true)
      const conflict = await post({ source: 'dup-source', name: 'dup-copy' })
      expect(conflict.status).toBe(409)
      expect((await conflict.json()).error.code).toBe('skill-name-taken')
    } finally {
      rmSync(join(profileTempDir, 'skills', 'dup-source'), { recursive: true, force: true })
      rmSync(join(profileTempDir, 'skills', 'dup-copy'), { recursive: true, force: true })
    }
  })

  test('skill 写域 (Task 1): create -> update -> importPreview -> import -> setEnabled -> remove 闭环与 400 校验', async () => {
    // 1. skill.create 缺少 name 返回 400
    const createNoName = await fetch(`${baseUrl}/huaanwork/skill/create`, authed({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    }))
    expect(createNoName.status).toBe(400)
    expect(await createNoName.json()).toMatchObject({
      error: { code: 'bad-request', message: 'skill.create requires params.name' },
    })

    // 2. skill.create 成功创建
    const createRes = await fetch(`${baseUrl}/huaanwork/skill/create`, authed({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'route-created-skill',
        description: '路由创建技能',
        content: '路由创建正文',
        whenToUse: '测试路由时',
      }),
    }))
    expect(createRes.status).toBe(200)
    const createJson = await createRes.json()
    expect(createJson).toMatchObject({
      ok: true,
      skill: {
        name: 'route-created-skill',
        description: '路由创建技能',
        source: 'user',
        whenToUse: '测试路由时',
        enabled: false,
        origin: { kind: 'created' },
        publishState: 'not-published',
      },
    })
    expect(createJson.skill.contentDigest).toMatch(/^sha256:[0-9a-f]{64}$/)

    // 3. skill.update 缺少 name 返回 400
    const updateNoName = await fetch(`${baseUrl}/huaanwork/skill/update`, authed({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ description: '新描述' }),
    }))
    expect(updateNoName.status).toBe(400)
    expect(await updateNoName.json()).toMatchObject({
      error: { code: 'bad-request', message: 'skill.update requires params.name' },
    })

    // 4. skill.update 成功更新
    const updateRes = await fetch(`${baseUrl}/huaanwork/skill/update`, authed({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'route-created-skill',
        description: '已更新技能描述',
        content: '已更新技能正文',
      }),
    }))
    expect(updateRes.status).toBe(200)
    const updateJson = await updateRes.json()
    expect(updateJson).toMatchObject({
      ok: true,
      skill: {
        name: 'route-created-skill',
        description: '已更新技能描述',
        source: 'user',
        enabled: false,
        origin: { kind: 'created' },
        publishState: 'not-published',
      },
    })
    expect(updateJson.skill.contentDigest).toMatch(/^sha256:[0-9a-f]{64}$/)

    // 5. skill.importPreview 缺少 path 返回 400
    const previewNoPath = await fetch(`${baseUrl}/huaanwork/skill/importPreview`, authed({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    }))
    expect(previewNoPath.status).toBe(400)
    expect(await previewNoPath.json()).toMatchObject({
      error: { code: 'bad-request', message: 'skill.importPreview requires params.path' },
    })

    // 准备导入文件
    const importSourceFile = join(profileTempDir, 'import-candidate.md')
    writeFileSync(
      importSourceFile,
      '---\nname: imported-via-route\ndescription: 路由导入技能\n---\n\n导入正文\n',
    )

    // 6. skill.importPreview 正常预览
    const previewRes = await fetch(`${baseUrl}/huaanwork/skill/importPreview`, authed({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: importSourceFile }),
    }))
    expect(previewRes.status).toBe(200)
    const previewJson = await previewRes.json()
    expect(previewJson.ok).toBe(true)
    expect(previewJson.targetName).toBe('imported-via-route')
    expect(previewJson.nameMismatch).toBe(true)
    expect(previewJson.kind).toBe('file')
    expect(previewJson.preview).toBeDefined()
    expect(previewJson.preview.targetName).toBe('imported-via-route')

    // 7. skill.import 缺少 path 返回 400
    const importNoPath = await fetch(`${baseUrl}/huaanwork/skill/import`, authed({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    }))
    expect(importNoPath.status).toBe(400)
    expect(await importNoPath.json()).toMatchObject({
      error: { code: 'bad-request', message: 'skill.import requires params.path' },
    })

    // 8. skill.import 成功导入
    const importRes = await fetch(`${baseUrl}/huaanwork/skill/import`, authed({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: importSourceFile }),
    }))
    expect(importRes.status).toBe(200)
    const importJson = await importRes.json()
    expect(importJson.ok).toBe(true)
    expect(importJson.skill.name).toBe('imported-via-route')

    // 9. skill.setEnabled 缺少 name 返回 400
    const setEnabledNoName = await fetch(`${baseUrl}/huaanwork/skill/setEnabled`, authed({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: true }),
    }))
    expect(setEnabledNoName.status).toBe(400)
    expect(await setEnabledNoName.json()).toMatchObject({
      error: { code: 'bad-request', message: 'skill.setEnabled requires params.name' },
    })

    // 10. skill.setEnabled 系统技能 (explore) 拒绝
    const setEnabledSys = await fetch(`${baseUrl}/huaanwork/skill/setEnabled`, authed({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'explore', enabled: false }),
    }))
    expect(setEnabledSys.status).toBe(400)
    expect(await setEnabledSys.json()).toMatchObject({
      error: { code: 'store-error', message: 'skill explore 为系统技能，始终启用' },
    })

    // 11. skill.setEnabled 只切换已存在的本地用户技能
    const setEnabledRes = await fetch(`${baseUrl}/huaanwork/skill/setEnabled`, authed({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'route-created-skill', enabled: true }),
    }))
    expect(setEnabledRes.status).toBe(200)
    expect(await setEnabledRes.json()).toEqual({ ok: true })
    const toggledList = await fetch(`${baseUrl}/huaanwork/skill/mine/list`, authed())
    const toggledSkills = (await toggledList.json()).skills as Array<{ name: string; source: string; enabled?: boolean }>
    expect(toggledSkills.find((s) => s.name === 'route-created-skill' && s.source === 'user')?.enabled).toBe(true)

    // 未下载/未导入的同名普通内置技能不因“内置名”而被切换。
    const setEnabledBundled = await fetch(`${baseUrl}/huaanwork/skill/setEnabled`, authed({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'pdf', enabled: true }),
    }))
    expect(setEnabledBundled.status).toBe(400)
    const bundledError = await setEnabledBundled.json()
    expect(bundledError.error.code).toBe('store-error')
    expect(bundledError.error.message).toContain('不是本地用户技能')

    // 12. skill.remove 缺少 name 返回 400
    const removeNoName = await fetch(`${baseUrl}/huaanwork/skill/remove`, authed({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    }))
    expect(removeNoName.status).toBe(400)
    expect(await removeNoName.json()).toMatchObject({
      error: { code: 'bad-request', message: 'skill.remove requires params.name' },
    })

    // 13. skill.remove 内置技能拒绝返回 400
    const removeBuiltin = await fetch(`${baseUrl}/huaanwork/skill/remove`, authed({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'explore' }),
    }))
    expect(removeBuiltin.status).toBe(400)
    expect(await removeBuiltin.json()).toMatchObject({
      error: { code: 'store-error' },
    })

    // 14. skill.remove 成功删除刚才创建与导入的技能
    const removeCreatedRes = await fetch(`${baseUrl}/huaanwork/skill/remove`, authed({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'route-created-skill' }),
    }))
    expect(removeCreatedRes.status).toBe(200)
    expect(await removeCreatedRes.json()).toEqual({ removed: true })

    const removeImportedRes = await fetch(`${baseUrl}/huaanwork/skill/remove`, authed({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'imported-via-route' }),
    }))
    expect(removeImportedRes.status).toBe(200)
    expect(await removeImportedRes.json()).toEqual({ removed: true })

    // 删除同时清理用户启用键。
    expect(readUserSkillToggles(profileTempDir)['route-created-skill']).toBeUndefined()
  })

  test('agent 域:未配置 agents_host 时 list/get 均为空(占位目录语义)', async () => {
    const listed = await fetch(`${baseUrl}/huaanwork/agent/list`, authed())
    expect(await listed.json()).toEqual({ items: [] })

    const got = await fetch(`${baseUrl}/huaanwork/agent/get?name=anyone`, authed())
    expect(got.status).toBe(200)
    expect(await got.json()).toBeNull()

    const refreshed = await fetch(`${baseUrl}/huaanwork/agent/refresh`, authed({ method: 'POST' }))
    expect(await refreshed.json()).toEqual({ items: [] })
  })

  test('agent 写路由 (Task 2 M4): setEnabled / addEndpoint / removeEndpoint 正常与 400 校验', async () => {
    // 1. addEndpoint 校验: 非对象 body 返回 400 bad-request
    const addBadBody = await fetch(`${baseUrl}/huaanwork/agent/addEndpoint`, authed({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify('not-an-object'),
    }))
    expect(addBadBody.status).toBe(400)
    expect(await addBadBody.json()).toMatchObject({
      error: { code: 'bad-request', message: 'agent.addEndpoint requires object body' },
    })

    // 2. addEndpoint 校验: 参数不合法 (如 kind: 'agent') 返回 200 { ok: false, fieldErrors }
    const addInvalidRes = await fetch(`${baseUrl}/huaanwork/agent/addEndpoint`, authed({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'my-agent', kind: 'agent' }),
    }))
    expect(addInvalidRes.status).toBe(200)
    const addInvalidJson = await addInvalidRes.json()
    expect(addInvalidJson.ok).toBe(false)
    expect(addInvalidJson.fieldErrors).toBeDefined()
    expect(addInvalidJson.fieldErrors.length).toBeGreaterThan(0)

    // 3. addEndpoint 成功添加本地工具端点 (200 { ok: true })
    const addValidRes = await fetch(`${baseUrl}/huaanwork/agent/addEndpoint`, authed({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'route-test-tool',
        kind: 'tool',
        entrypoint: { kind: 'http', url: 'http://127.0.0.1:9000/invoke' },
        description: '路由测试工具',
      }),
    }))
    expect(addValidRes.status).toBe(200)
    expect(await addValidRes.json()).toEqual({ ok: true })

    // 验证在 agent/list 中能读到该条目
    const listRes = await fetch(`${baseUrl}/huaanwork/agent/list`, authed())
    expect(listRes.status).toBe(200)
    const listJson = await listRes.json()
    expect(listJson.items.some((i: any) => i.name === 'route-test-tool' && i.source === 'local')).toBe(true)

    // 4. setEnabled 校验: 缺少 name 返回 400 bad-request
    const setNoName = await fetch(`${baseUrl}/huaanwork/agent/setEnabled`, authed({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    }))
    expect(setNoName.status).toBe(400)
    expect(await setNoName.json()).toMatchObject({
      error: { code: 'bad-request', message: 'agent.setEnabled requires params.name' },
    })

    // 5. setEnabled 校验: 对本地端点尝试修改返回 400 store-error
    const setLocalRes = await fetch(`${baseUrl}/huaanwork/agent/setEnabled`, authed({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'route-test-tool', enabled: true }),
    }))
    expect(setLocalRes.status).toBe(400)
    expect(await setLocalRes.json()).toMatchObject({
      error: { code: 'store-error', message: '不能手动更改本地调试入口的启用状态' },
    })

    // 6. setEnabled 校验: 对不存在的条目返回 400 store-error
    const setNotFound = await fetch(`${baseUrl}/huaanwork/agent/setEnabled`, authed({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'non-existent-agent', enabled: true }),
    }))
    expect(setNotFound.status).toBe(400)
    expect(await setNotFound.json()).toMatchObject({
      error: { code: 'store-error' },
    })

    // 7. setEnabled 正常成功分支验证 (200 { ok: true })
    const origDirectory = getAgentsDirectory()
    try {
      let enabledCall: any = null
      setAgentsDirectory({
        ...origDirectory,
        setEnabled: (name: string, enabled: boolean, confirmPermissions: boolean) => {
          enabledCall = { name, enabled, confirmPermissions }
        },
      } as any)

      const setSuccessRes = await fetch(`${baseUrl}/huaanwork/agent/setEnabled`, authed({
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'catalog-agent', enabled: true, confirmPermissions: true }),
      }))
      expect(setSuccessRes.status).toBe(200)
      expect(await setSuccessRes.json()).toEqual({ ok: true })
      expect(enabledCall).toEqual({ name: 'catalog-agent', enabled: true, confirmPermissions: true })
    } finally {
      setAgentsDirectory(origDirectory)
    }

    // 8. removeEndpoint 校验: 缺少 name 返回 400 bad-request
    const removeNoName = await fetch(`${baseUrl}/huaanwork/agent/removeEndpoint`, authed({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    }))
    expect(removeNoName.status).toBe(400)
    expect(await removeNoName.json()).toMatchObject({
      error: { code: 'bad-request', message: 'agent.removeEndpoint requires params.name' },
    })

    // 9. removeEndpoint 成功删除本地端点 (200 { ok: true })
    const removeRes = await fetch(`${baseUrl}/huaanwork/agent/removeEndpoint`, authed({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'route-test-tool' }),
    }))
    expect(removeRes.status).toBe(200)
    expect(await removeRes.json()).toEqual({ ok: true })

    // 验证已从 agent/list 中移除
    const afterListRes = await fetch(`${baseUrl}/huaanwork/agent/list`, authed())
    const afterListJson = await afterListRes.json()
    expect(afterListJson.items.some((i: any) => i.name === 'route-test-tool')).toBe(false)
  })

  test('plugin.list:manifest 缺失时回落 REQUIRED_BUNDLES(web 模板前导)', async () => {
    const { IMMUTABLE_BUNDLES, fallbackProfileBundles } = await import('../../src/huaanwork-host/plugins-host.ts')
    const listed = await fetch(`${baseUrl}/huaanwork/plugin/list`, authed())
    expect(listed.status).toBe(200)
    expect(await listed.json()).toEqual({
      scope: 'fixture-scope',
      basis: 'template',
      bundles: [...new Set(fallbackProfileBundles())],
      immutable: [...IMMUTABLE_BUNDLES],
      dependencyNames: [],
    })
  })

  test('plugin.list:malformed JSON 的 HTTP 错误不泄露 manifest 输入', async () => {
    const manifestPath = join(profileTempDir, 'package.json')
    writeFileSync(manifestPath, '{"dependencies":{"x":file:/tmp/secret-key}}')
    try {
      const listed = await fetch(`${baseUrl}/huaanwork/plugin/list`, authed())
      expect(listed.status).toBe(400)
      const body = await listed.json()
      expect(body).toEqual({
        error: { code: 'store-error', message: 'plugin manifest could not be parsed as JSON' },
      })
      expect(JSON.stringify(body)).not.toContain('file:/tmp/')
      expect(JSON.stringify(body)).not.toContain('secret-key')
    } finally {
      rmSync(manifestPath, { force: true })
    }
  })

  test('C21b: plugin.remove 写盘后 requestRestart 异常回 HTTP400 plugin-error 且保留新清单', async () => {
    const manifestPath = join(profileTempDir, 'package.json')
    const previousManifest = existsSync(manifestPath) ? readFileSync(manifestPath) : null
    const previousRestart = routeCtx.requestRestart
    const previousPnpm = routeCtx.desktopPnpm
    let runPluginCalls = 0
    writeFileSync(manifestPath, JSON.stringify({ dsh: { profile: { bundles: ['base', 'demo'] } } }))
    routeCtx.requestRestart = async () => { throw new Error('native restart failed after remove') }
    routeCtx.desktopPnpm = {
      runPlugin: () => {
        runPluginCalls += 1
        writeFileSync(manifestPath, JSON.stringify({ dsh: { profile: { bundles: ['base'] } } }))
        return {
          stdout: Readable.from([]),
          stderr: Readable.from([]),
          done: Promise.resolve({ exitCode: 0, signal: null }),
          cancel() {},
        }
      },
    }
    try {
      const response = await fetch(`${baseUrl}/huaanwork/plugin/remove`, authed({
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'demo' }),
      }))
      expect(response.status).toBe(400)
      expect(await response.json()).toEqual({
        error: { code: 'plugin-error', message: 'native restart failed after remove' },
      })
      expect(JSON.parse(readFileSync(manifestPath, 'utf8')).dsh.profile.bundles).toEqual(['base'])
      expect(runPluginCalls).toBe(1)
    } finally {
      routeCtx.requestRestart = previousRestart
      if (previousPnpm === undefined) delete routeCtx.desktopPnpm
      else routeCtx.desktopPnpm = previousPnpm
      if (previousManifest === null) rmSync(manifestPath, { force: true })
      else writeFileSync(manifestPath, previousManifest)
    }
  })

  test('IMMUTABLE_BUNDLES 与 desktop-plugins.ts 同口径:含 web carrier;回落清单不含 dsh-plugin-huaanwork', async () => {
    const { IMMUTABLE_BUNDLES, fallbackProfileBundles } = await import('../../src/huaanwork-host/plugins-host.ts')
    // 真实的 dsh.profile.bundles composition(REQUIRED_BUNDLES 前导)必须不可移除。
    expect(IMMUTABLE_BUNDLES.has('@deepseek-ai/dsh-base')).toBe(true)
    expect(IMMUTABLE_BUNDLES.has('@deepseek-ai/dsh-web-app')).toBe(true)
    // 回落 bundle 清单 = REQUIRED_BUNDLES;dsh-plugin-huaanwork 是 DESKTOP_PACKAGE_NAME
    // (走 patch 行组合),不得伪装成 bundle 清单成员(IMMUTABLE 集含它是桌面包名语义)。
    expect(fallbackProfileBundles()).toEqual(['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app'])
    expect(fallbackProfileBundles()).not.toContain('dsh-plugin-huaanwork')
  })
})

describe('errorRoute wrapper factory & handler error injection (N1)', () => {
  test('errorRoute 工厂将普通 Error 映射为 400 + code + err.message', async () => {
    const wrapped = errorRoute('custom-error')(async () => {
      throw new Error('something crashed')
    })
    await expect(wrapped({ params: {}, body: undefined, query: new URLSearchParams() }, {} as any))
      .rejects.toMatchObject({
        status: 400,
        code: 'custom-error',
        message: 'something crashed',
      })
  })

  test('errorRoute 工厂透传已有的 RouteError', async () => {
    const wrapped = errorRoute('custom-error')(async () => {
      throw new RouteError(404, 'not-found', 'item not found')
    })
    await expect(wrapped({ params: {}, body: undefined, query: new URLSearchParams() }, {} as any))
      .rejects.toMatchObject({
        status: 404,
        code: 'not-found',
        message: 'item not found',
      })
  })

  test('errorRoute 工厂对非 Error 抛出原样抛出', async () => {
    const wrapped = errorRoute('custom-error')(async () => {
      throw 'string error'
    })
    await expect(wrapped({ params: {}, body: undefined, query: new URLSearchParams() }, {} as any))
      .rejects.toBe('string error')
  })

  test('包裹的读/网络 handler 在底层抛错时均返回 400 + 业务 code + 原文字面量', async () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'hw-wrap-test-'))
    try {
      // 准备一个 dsh 文件(非目录)导致 readdir 报 ENOTDIR
      const dshFile = join(tempDir, 'dsh-file')
      writeFileSync(dshFile, 'file-not-dir')

      const failCtx: RouteContext = {
        dshHome: dshFile,
        profileDir: tempDir,
        pluginInventoryScope: 'fixture-scope',
        workspaceRoot: { current: tempDir },
        emit: () => {},
        logger: () => {},
        requestRestart: async () => true,
      }

      // 1. session.list (session-error)
      const sessionListRoute = ROUTE_TABLE.find((r) => r.method === 'session.list')!
      await expect(sessionListRoute.handler({ params: {}, body: undefined, query: new URLSearchParams() }, failCtx))
        .rejects.toMatchObject({ status: 400, code: 'session-error' })

      // 2. plugin.list (store-error) - package.json 语法损坏
      writeFileSync(join(tempDir, 'package.json'), '{ invalid json')
      const pluginListRoute = ROUTE_TABLE.find((r) => r.method === 'plugin.list')!
      await expect(pluginListRoute.handler({ params: {}, body: undefined, query: new URLSearchParams() }, failCtx))
        .rejects.toMatchObject({ status: 400, code: 'store-error' })

      // 3. skill.mineList (store-error) - skills 为普通文件导致 readdir 报 ENOTDIR
      writeFileSync(join(tempDir, 'skills'), 'file-not-dir')
      const skillListRoute = ROUTE_TABLE.find((r) => r.method === 'skill.mineList')!
      await expect(skillListRoute.handler({ params: {}, body: undefined, query: new URLSearchParams() }, failCtx))
        .rejects.toMatchObject({ status: 400, code: 'store-error' })

      // 4. project.list (store-error) - projects.json 语法损坏
      writeFileSync(join(tempDir, 'projects.json'), '{ invalid json')
      const projectListRoute = ROUTE_TABLE.find((r) => r.method === 'project.list')!
      await expect(projectListRoute.handler({ params: {}, body: undefined, query: new URLSearchParams() }, failCtx))
        .rejects.toMatchObject({ status: 400, code: 'store-error' })

      // 5. task.list (store-error) - tasks.json 语法损坏
      writeFileSync(join(tempDir, 'tasks.json'), '{ invalid json')
      const taskListRoute = ROUTE_TABLE.find((r) => r.method === 'task.list')!
      await expect(taskListRoute.handler({ params: {}, body: undefined, query: new URLSearchParams() }, failCtx))
        .rejects.toMatchObject({ status: 400, code: 'store-error' })

      // 6. automation.list (store-error) - automations.json 为目录导致 readFile 报 EISDIR (规格点名必测)
      mkdirSync(join(tempDir, 'automations.json'), { recursive: true })
      const automationListRoute = ROUTE_TABLE.find((r) => r.method === 'automation.list')!
      await expect(automationListRoute.handler({ params: {}, body: undefined, query: new URLSearchParams() }, failCtx))
        .rejects.toMatchObject({ status: 400, code: 'store-error' })
      const autoErr = await automationListRoute.handler({ params: {}, body: undefined, query: new URLSearchParams() }, failCtx).catch((e: unknown) => e)
      expect(autoErr).toBeInstanceOf(RouteError)
      if (autoErr instanceof RouteError) {
        expect(autoErr.status).toBe(400)
        expect(autoErr.code).toBe('store-error')
        expect(autoErr.message).toMatch(/EISDIR|illegal operation/)
      }

      // 7. agent.list (store-error)
      const { setAgentsDirectory } = await import('../../src/huaanwork-host/sessions.ts')
      const origDirectory = (await import('../../src/huaanwork-host/sessions.ts')).getAgentsDirectory()
      setAgentsDirectory({
        list: () => { throw new Error('catalog disk corrupted') },
        refresh: async () => { throw new Error('network timeout fetching catalog') },
        get: async () => undefined,
        setEnabled: () => {},
        addEndpoint: () => ({ ok: true }),
        removeEndpoint: () => {},
        snapshotForRuntime: () => ({ items: [] }),
      } as any)

      try {
        const agentListRoute = ROUTE_TABLE.find((r) => r.method === 'agent.list')!
        await expect(agentListRoute.handler({ params: {}, body: undefined, query: new URLSearchParams() }, failCtx))
          .rejects.toMatchObject({ status: 400, code: 'store-error', message: 'catalog disk corrupted' })

        // 7. agent.refresh (store-error)
        const agentRefreshRoute = ROUTE_TABLE.find((r) => r.method === 'agent.refresh')!
        await expect(agentRefreshRoute.handler({ params: {}, body: undefined, query: new URLSearchParams() }, failCtx))
          .rejects.toMatchObject({ status: 400, code: 'store-error', message: 'network timeout fetching catalog' })
      } finally {
        setAgentsDirectory(origDirectory)
      }
    } finally {
      rmSync(tempDir, { recursive: true, force: true })
    }
  })

  test('session.new 的铸造失败以 400 session-error 原样到达调用方', async () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'hw-session-new-'))
    try {
      // <profileDir>/workspace-sessions 先占成普通文件:铸造 <base>/<sessionId> 的 mkdir 必抛。
      writeFileSync(join(tempDir, 'workspace-sessions'), 'file-not-dir')
      const failCtx: RouteContext = {
        dshHome: join(tempDir, 'dsh'),
        profileDir: tempDir,
        pluginInventoryScope: 'fixture-scope',
        workspaceRoot: { current: join(tempDir, 'workspace') },
        emit: () => {},
        logger: () => {},
        requestRestart: async () => true,
      }
      const sessionNewRoute = ROUTE_TABLE.find((r) => r.method === 'session.new')!
      const error = await sessionNewRoute
        .handler({ params: {}, body: { fresh: true }, query: new URLSearchParams() }, failCtx)
        .catch((err: unknown) => err)
      // 原文里的 ENOTDIR/ENOENT 是客户端看到的真实原因,不能只断言一个通用 400。
      expect(error).toBeInstanceOf(RouteError)
      if (error instanceof RouteError) {
        expect(error.status).toBe(400)
        expect(error.code).toBe('session-error')
        expect(error.message).toMatch(/ENOTDIR|ENOENT|not a directory/i)
      }
    } finally {
      rmSync(tempDir, { recursive: true, force: true })
    }
  })
})

describe('automation.stop 成功路径(Task 8)', () => {
  test('绑定运行态且无在途轮时返回 stopped:false', async () => {
    // 动态 import:本文件顶部的 import 块保持原样,e2e 行号证据(port mapping)不受影响。
    const { bindAutomationRuntime } = await import('../../src/huaanwork-host/automations-host.ts')
    const { inFlightRuns } = await import('../../src/huaanwork-host/automation-inflight.ts')
    inFlightRuns.clear()
    const profileDir = mkdtempSync(join(tmpdir(), 'hw-stop-route-'))
    const routeCtx = {
      dshHome: profileDir,
      profileDir,
      pluginInventoryScope: 'fixture-scope',
      workspaceRoot: { current: profileDir },
      emit: () => {},
      logger: () => {},
      requestRestart: async () => false,
    } as RouteContext
    bindAutomationRuntime({} as Parameters<typeof bindAutomationRuntime>[0], routeCtx)
    try {
      const route = ROUTE_TABLE.find((r) => r.method === 'automation.stop')!
      // 成功路径不再只靠缺 id 的 400 用例守:没有在途轮时必须如实回 stopped:false,
      // 界面据此把按钮收敛回「立即运行」。
      await expect(
        route.handler({ params: {}, body: { id: 'no-such-automation' }, query: new URLSearchParams() }, routeCtx),
      ).resolves.toEqual({ stopped: false })
    } finally {
      inFlightRuns.clear()
      rmSync(profileDir, { recursive: true, force: true })
    }
  })
})

/**
 * Task 7:删除 guard 与跨项目级联(规格 §9.1/§9.3)。
 *
 * 自动化注册项/项目注册项是持久锚点:级联期间它们仍在注册表里,所以真正挡住
 * 「删除中又被绑定」的是进程内 guard,而不是存在性检查。这里直接驱动 ROUTE_TABLE
 * 的 handler,因为 guard 的存续期必须跨多次 await(HTTP 面无法在中间插桩)。
 */
describe('删除 guard 与跨项目级联 (Task 7)', () => {
  type Invoke = (method: string, body: unknown) => Promise<unknown>

  function makeCtx(home: string, runtimeCtx?: RouteContext['runtimeCtx']): RouteContext {
    return {
      dshHome: join(home, 'dsh'),
      profileDir: home,
      pluginInventoryScope: 'fixture-scope',
      workspaceRoot: { current: join(home, 'workspace') },
      emit: () => {},
      logger: () => {},
      requestRestart: async () => false,
      ...(runtimeCtx === undefined ? {} : { runtimeCtx }),
    }
  }

  const invokeWith = (ctx: RouteContext): Invoke => {
    return async (method, body) => {
      const route = ROUTE_TABLE.find((entry) => entry.method === method)
      if (!route) throw new Error(`missing route ${method}`)
      return route.handler({ params: {}, body, query: new URLSearchParams() }, ctx)
    }
  }

  test('automation.remove rejects an admitted run that has not reached the in-flight table', async () => {
    const home = mkdtempSync(join(tmpdir(), 'hw-task7-remove-'))
    const scheduler = createTurnScheduler({ maxConcurrentTurns: () => 4, modelExists: () => true })
    const sessionId = 'huaanwork-auto-a2-r1'
    try {
      writeFileSync(join(home, 'automations.json'), JSON.stringify({
        automations: [{
          id: 'a2', projectId: null, name: '巡检', kind: 'agent',
          schedule: { kind: 'manual' }, enabled: true, createdAt: 1,
        }],
      }))
      // 只准入、不入队:inFlight 表还是空的,只有 scheduler.activeAutomationIds 覆盖这个窗口。
      expect(scheduler.admitAutomation({
        automationId: 'a2',
        sessionId,
        root: join(home, 'root'),
        runId: 'r1',
        countsTowardCap: true,
      }).kind).toBe('start')

      const invoke = invokeWith(makeCtx(home, { huaanworkTurnScheduler: scheduler }))
      await expect(invoke('automation.remove', { id: 'a2' })).rejects.toThrow(/正在运行/)
      expect((JSON.parse(readFileSync(join(home, 'automations.json'), 'utf8')) as { automations: unknown[] }).automations)
        .toHaveLength(1)

      scheduler.release(sessionId)
      await expect(invoke('automation.remove', { id: 'a2' })).resolves.toEqual({ removed: true })
      expect((JSON.parse(readFileSync(join(home, 'automations.json'), 'utf8')) as { automations: unknown[] }).automations)
        .toEqual([])
    } finally {
      scheduler.release(sessionId)
      rmSync(home, { recursive: true, force: true })
    }
  })

  test.skipIf(process.platform === 'win32')(
    'a task-write failure during the cascade keeps the automation registry and the retry succeeds',
    async () => {
      const home = mkdtempSync(join(tmpdir(), 'hw-task7-retry-'))
      const sessionId = 's-auto'
      const sessionDir = join(home, 'dsh', 'sessions', 'cwd-x', sessionId)
      try {
        writeFileSync(join(home, 'automations.json'), JSON.stringify({
          automations: [{
            id: 'a3', projectId: 'p1', name: '日报', kind: 'agent',
            schedule: { kind: 'manual' }, enabled: true, createdAt: 1,
          }],
        }))
        writeFileSync(join(home, 'tasks.json'), JSON.stringify({
          tasks: [{
            id: 't-auto', projectId: 'p1', name: '运行子任务', createdAt: 1000,
            sessionId, automationId: 'a3', runId: 'r1',
          }],
        }))
        mkdirSync(sessionDir, { recursive: true })
        mkdirSync(join(home, 'automations'), { recursive: true })
        writeFileSync(join(home, 'automations', 'a3.runs.jsonl'), `${JSON.stringify({
          runId: 'r1', startedAt: 1, endedAt: 2, ok: true, output: 'ok', sessionId,
        })}\n`)

        // 只读 tasks.json:会话已清、Task 写回失败、注册项保留供重试。
        const tasksPath = join(home, 'tasks.json')
        chmodSync(tasksPath, 0o444)
        const invoke = invokeWith(makeCtx(home))
        try {
          await expect(invoke('automation.remove', { id: 'a3' })).rejects.toThrow()
        } finally {
          chmodSync(tasksPath, 0o644)
        }
        expect(existsSync(sessionDir)).toBe(false)
        expect((JSON.parse(readFileSync(join(home, 'automations.json'), 'utf8')) as { automations: unknown[] }).automations)
          .toHaveLength(1)
        expect((JSON.parse(readFileSync(tasksPath, 'utf8')) as { tasks: { id: string }[] }).tasks.map((task) => task.id))
          .toEqual(['t-auto'])

        await expect(invoke('automation.remove', { id: 'a3' })).resolves.toEqual({ removed: true })
        expect((JSON.parse(readFileSync(join(home, 'automations.json'), 'utf8')) as { automations: unknown[] }).automations)
          .toEqual([])
        expect((JSON.parse(readFileSync(tasksPath, 'utf8')) as { tasks: unknown[] }).tasks).toEqual([])
        expect(existsSync(join(home, 'automations', 'a3.runs.jsonl'))).toBe(false)
      } finally {
        rmSync(home, { recursive: true, force: true })
      }
    },
  )

  test('the project deletion guard rejects binding, rebinding and subtask creation until it is released', async () => {
    const home = mkdtempSync(join(tmpdir(), 'hw-task7-project-guard-'))
    try {
      writeFileSync(join(home, 'projects.json'), JSON.stringify({
        projects: [{ id: 'p1', name: 'P1', root: join(home, 'p1'), createdAt: 1 }],
      }))
      // a1 属于 p2,下面要改绑到正在删除的 p1。
      writeFileSync(join(home, 'automations.json'), JSON.stringify({
        automations: [{
          id: 'a1', projectId: 'p2', name: '巡检', kind: 'agent',
          schedule: { kind: 'manual' }, prompt: '巡检一次', enabled: true, createdAt: 1,
        }],
      }))
      const invoke = invokeWith(makeCtx(home))
      const bindBody = { name: '新脚本', kind: 'script', command: 'echo hi', schedule: { kind: 'manual' }, projectId: 'p1' }

      const release = beginProjectDeletion('p1')
      try {
        // 项目注册项仍在 projects.json:存在性检查放行,必须由 guard 拒绝。
        await expect(invoke('automation.create', bindBody)).rejects.toThrow('该项目正在删除，暂不能绑定')
        await expect(invoke('automation.update', { id: 'a1', projectId: 'p1' }))
          .rejects.toThrow('该项目正在删除，暂不能绑定')
        await expect(invoke('task.create', { projectId: 'p1', name: '子任务' }))
          .rejects.toThrow('该项目正在删除，暂不能绑定')
      } finally {
        release()
      }

      // 释放后三条路径恢复。
      const created = await invoke('automation.create', bindBody) as { automation: { projectId: string } }
      expect(created.automation.projectId).toBe('p1')
      const rebound = await invoke('automation.update', { id: 'a1', projectId: 'p1' }) as { automation: { projectId: string } }
      expect(rebound.automation.projectId).toBe('p1')
      const task = await invoke('task.create', { projectId: 'p1', name: '子任务' }) as { task: { projectId: string } }
      expect(task.task.projectId).toBe('p1')
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  })

  test('an active plain task session does not reject project removal', async () => {
    const home = mkdtempSync(join(tmpdir(), 'hw-task7-plain-'))
    const sessionId = 'huaanwork-8888888888888888'
    const sessionDir = join(home, 'dsh', 'sessions', 'repo', sessionId)
    const scheduler = createTurnScheduler({ maxConcurrentTurns: () => 2, modelExists: () => true })
    try {
      writeFileSync(join(home, 'projects.json'), JSON.stringify({
        projects: [{ id: 'p1', name: 'P1', root: join(home, 'p1'), createdAt: 1 }],
      }))
      writeFileSync(join(home, 'tasks.json'), JSON.stringify({
        tasks: [{ id: 't-plain', projectId: 'p1', name: '普通子任务', createdAt: 1, sessionId }],
      }))
      mkdirSync(sessionDir, { recursive: true })
      writeFileSync(join(sessionDir, 'session.jsonl'), `${JSON.stringify({
        type: 'session', version: 0, id: sessionId, createdAt: 1_000, delegationDepth: 0,
      })}\n`)

      // 普通任务正在对话:既有 release-then-delete 语义,不得因活跃拒绝(N1)。
      expect(scheduler.admitUserTurn({
        sessionId, tabId: 'tab', text: '继续', modelId: 'm', root: join(home, 'root'),
      }).kind).toBe('start')

      const invoke = invokeWith(makeCtx(home, {
        huaanworkTurnScheduler: scheduler,
        agents: { get: () => undefined },
      }))
      await expect(invoke('project.remove', { projectId: 'p1' })).resolves.toMatchObject({ removed: true })
      expect((JSON.parse(readFileSync(join(home, 'projects.json'), 'utf8')) as { projects: unknown[] }).projects).toEqual([])
      expect((JSON.parse(readFileSync(join(home, 'tasks.json'), 'utf8')) as { tasks: unknown[] }).tasks).toEqual([])
      expect(existsSync(sessionDir)).toBe(false)
    } finally {
      scheduler.release(sessionId)
      rmSync(home, { recursive: true, force: true })
    }
  })
})

describe('D6: POST /accept override 运行时白名单 + 类型校验(I10-b)', () => {
  const acceptRoute = ROUTE_TABLE.find((r) => r.method === 'skillSuggestion.accept')!
  const invokeAccept = (body: unknown) =>
    acceptRoute.handler({ params: {}, body, query: new URLSearchParams() } as any, {} as any)

  test('parseSkillOverride 放行合法 override(含布尔开关 disableModelInvocation)与缺席', () => {
    expect(parseSkillOverride(undefined)).toBeUndefined()
    expect(parseSkillOverride(null)).toBeUndefined()
    const full = {
      name: 'weekly-summary',
      description: '整理周报',
      whenToUse: '当用户需要汇总时',
      content: '## 步骤\n1. 读取',
      disableModelInvocation: true,
    }
    expect(parseSkillOverride(full)).toEqual(full)
    // whenToUse 可省略;布尔开关可省略。
    const minimal = { name: 'ok-name', description: 'd', content: '正文' }
    expect(parseSkillOverride(minimal)).toEqual(minimal)
  })

  test('parseSkillOverride 拒绝缺 name / 数字 content / 未知字段 / 非对象 / 布尔字段类型错误', () => {
    const bad: unknown[] = [
      { description: 'd', content: '正文' }, // 缺 name
      { name: 'ok', description: 'd', content: 123 }, // 数字 content
      { name: 'ok', description: 'd', content: '正文', evil: 'x' }, // 未知字段
      { name: 'ok', description: 'd', content: '正文', disableModelInvocation: 'yes' }, // 布尔字段为字符串
      { name: 42, description: 'd', content: '正文' }, // name 非字符串
      'not-an-object',
      ['array'],
    ]
    for (const raw of bad) {
      expect(() => parseSkillOverride(raw), `should reject: ${JSON.stringify(raw)}`).toThrow(RouteError)
      try {
        parseSkillOverride(raw)
      } catch (error) {
        expect((error as RouteError).status).toBe(400)
        expect((error as RouteError).code).toBe('bad-request')
      }
    }
  })

  test('accept 路由入口对非法 override 返回结构化 400(先于宿主取用,无未捕获 TypeError)', async () => {
    const sid = randomUUID()
    for (const override of [
      { description: 'd', content: '正文' }, // 缺 name
      { name: 'ok', description: 'd', content: 123 }, // 数字 content
      { name: 'ok', description: 'd', content: '正文', bogus: true }, // 未知字段
    ]) {
      await expect(invokeAccept({ suggestionId: sid, override })).rejects.toMatchObject({
        status: 400,
        code: 'bad-request',
      })
    }
  })
})

describe('D8: settings.set 热触发白名单覆盖兼容平铺 base_url/model(M2)', () => {
  function makeSettingsCtx(home: string): RouteContext {
    return {
      dshHome: join(home, 'dsh'),
      profileDir: home,
      pluginInventoryScope: 'fixture-scope',
      workspaceRoot: { current: join(home, 'workspace') },
      emit: () => {},
      logger: () => {},
      requestRestart: async () => false,
    } as RouteContext
  }
  const invokeSettings = (ctx: RouteContext, body: unknown) => {
    const route = ROUTE_TABLE.find((r) => r.method === 'settings.set')!
    return route.handler({ params: {}, body, query: new URLSearchParams() } as any, ctx)
  }

  test('平铺 base_url / model 写入触发 onSettingsChanged;无关键不触发', async () => {
    const home = mkdtempSync(join(tmpdir(), 'hw-d8-settings-'))
    const onSettingsChanged = vi.fn(async () => {})
    const dispose = setSkillDiscoveryHost({ onSettingsChanged } as unknown as SkillDiscoveryHost)
    try {
      const ctx = makeSettingsCtx(home)
      await invokeSettings(ctx, { base_url: 'http://127.0.0.1:11434/v1' })
      expect(onSettingsChanged).toHaveBeenCalledTimes(1)
      await invokeSettings(ctx, { model: 'qwen2.5' })
      expect(onSettingsChanged).toHaveBeenCalledTimes(2)
      // 负向:与发现无关的合法键(theme)不得触发热联动,证明白名单是选择性的而非恒触发。
      await invokeSettings(ctx, { theme: 'dark' })
      expect(onSettingsChanged).toHaveBeenCalledTimes(2)
    } finally {
      dispose()
      rmSync(home, { recursive: true, force: true })
    }
  })
})
