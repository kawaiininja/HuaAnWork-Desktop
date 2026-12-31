import { describe, expect, test } from 'vitest'
import { ROUTES } from '../../src/client-huaanwork/api.ts'
import { ROUTE_TABLE, type RouteTableEntry } from '../../src/huaanwork-host/routes.ts'

/**
 * 路由契约跨端交叉测试 (M3 评审 D6):
 * 验证客户端 ROUTES (src/client-huaanwork/api.ts) 与
 * 宿主侧 ROUTE_TABLE (src/huaanwork-host/routes.ts) 之间的 118 个方法在
 * HTTP Method、Path 与返回载荷键集上的严格双向一致性。
 */

/**
 * 可选响应键白名单。
 * 这些字段在某些分支场景下返回 (如重启中携带 restarting, 认证携带 username, 目录拉取失败携带 catalogError)。
 */
export const OPTIONAL_KEYS_WHITELIST: Record<string, string[]> = {
  // 中心列表的可选投影:远端失败只多 catalogError;有迁移告警才多 migrationWarnings。
  'skill.centerList': ['catalogError', 'migrationWarnings'],
  'workspace.open': ['restarting'],
  'workspace.close': ['restarting'],
  'project.open': ['restarting'],
  'plugin.add': ['restarting'],
  'plugin.remove': ['restarting'],
  // 手动触发被准入跳过时只多这两个键(queued:false + waiting:true + reason);
  // 成功启动不含 waiting 与 reason。
  'automation.run': ['waiting', 'reason'],
  // 只有同时删掉了运行子任务的分支才带 taskId;旧会话记录与幂等分支没有这个键。
  'automation.deleteRun': ['taskId'],
  'auth.status': ['username'],
  'auth.register': ['username'],
  'auth.login': ['username'],
  'auth.logout': ['username'],
  'agent.list': ['catalogError'],
  'agent.refresh': ['catalogError'],
  'agent.packageList': ['catalogError'],
  // 发布状态随 submission 阶段变化:只在对应阶段出现。
  'agent.packagePublishStatus': ['publishedVersion', 'submissionId', 'reviewReason', 'delistRequestId'],
  'agent.packageRefresh': ['catalogError', 'revocationWarning'],
  // 只有排队分支带 queueItemId;已开始/创建取消的分支没有这个键。
  'session.send': ['queueItemId'],
  // 详情按记录状态携带 team 或损坏错误码；两者不会同时出现。
  'expertTeam.get': ['team', 'error'],
  // 写路径成功带 team,字段/重名失败只带 fieldErrors。
  'expertTeam.create': ['team', 'fieldErrors'],
  'expertTeam.update': ['team', 'fieldErrors'],
  // 只成功分支带正文/标题;哈希不符 200 只带 versionMismatch;sourceUnavailable 恒回传。
  'knowledge.wikiFile': ['body', 'title', 'sourceUnavailable', 'versionMismatch'],
  // 测试连接：成功/失败互斥分支，返回的线缆键并集（内部 modelKey/message 不落线缆）。
  'knowledge.testEmbedding': ['dims', 'latencyMs', 'error', 'errorCode'],
  // 四分支结构化 status:只有 ok 分支带切片与版本指纹字段。
  'knowledge.chunk': [
    'kbName',
    'chunks',
    'relPath',
    'sha256',
    'extractConfigHash',
    'stale',
    'sourceUnavailable',
    'targetOrdinal',
    'currentSha256',
    'currentExtractConfigHash',
  ],
  'skillSuggestion.list': ['stateCorrupt'],
  'skillSuggestion.accept': ['name', 'alreadyCommitted', 'fieldErrors'],
  'skillSuggestion.openOsPermissions': ['detail'],
}

/**
 * 16 个 501 路由在后续任务实现后的目标业务必选键集合。
 * 按 Task 0 Step 1 与评审 P3-4、旧 host.ts/skills-host.ts 应答行钉死:
 * - plugin.add/remove: ['bundles'] (restarting 列入可选键白名单, bundles 为必含键)
 * - automation.run: ['queued', 'runId', 'workspaceRoot']
 * - automation.pruneSessions: ['removed', 'tasksRemoved', 'failed'] (宿主 prune 真实返回:
 *   会话目录数 / 一并清理的运行子任务数 / 失败标识列表)
 * - skill.importPreview: ['targetName', 'nameMismatch', 'kind'] (旧 skills-host.ts:279)
 * - skill.create/update/import: ['skill'] (SkillWriteResult)
 * - agent.addEndpoint: ['agent'] (AgentWriteResult)
 * - agent.setEnabled/removeEndpoint: ['ok']
 * - skill.setEnabled: ['ok']
 * - automation.create/update: ['automation']
 * - automation.remove: ['removed']
 * - skill.remove: ['removed']
 */
export const TARGET_BUSINESS_REQUIRED_KEYS: Record<string, string[]> = {
  'plugin.add': ['bundles'],
  'plugin.remove': ['bundles'],
  'skill.create': ['skill'],
  'skill.update': ['skill'],
  'skill.remove': ['removed'],
  'skill.importPreview': ['targetName', 'nameMismatch', 'kind'],
  'skill.import': ['skill'],
  'skill.setEnabled': ['ok'],
  'agent.setEnabled': ['ok'],
  'agent.addEndpoint': ['ok'],
  'agent.removeEndpoint': ['ok'],
  'automation.create': ['automation'],
  'automation.update': ['automation'],
  'automation.remove': ['removed'],
  'automation.run': ['queued', 'runId', 'workspaceRoot'],
  'automation.pruneSessions': ['removed', 'tasksRemoved', 'failed'],
}

/** 118 个方法中仍处于 501 notImplemented 的方法。Task 6 之后为零。 */
export const METHODS_501 = new Set<string>([])

/** 客户端 118 个方法调用期望的真实必选字段集合 (包含 16 个 501 路由的真实业务期望键)。 */
export const CLIENT_REQUIRED_KEYS: Record<string, string[]> = {
  // workspace
  'workspace.open': ['workspaceRoot'],
  'workspace.close': ['workspaceRoot'],

  // session
  'session.send': ['queued', 'waiting', 'started', 'sessionId'],
  'session.cancel': ['ok'],
  'session.approve': ['ok'],
  'session.reject': ['ok'],
  'session.exitPlanMode': ['exited'],
  'session.answerInput': ['handled'],
  'session.list': ['sessions'],
  'session.open': ['records'],
  'session.remove': ['removed'],
  'session.new': ['sessionId'],
  'session.resume': ['ok'],

  // subagent
  'subagent.list': ['runs', 'generation', 'revision'],
  'subagent.cancel': ['status', 'runId'],

  // settings
  'settings.get': [
    'theme',
    'models',
    'allow_network',
    'guard_mode',
    'automation_timeout_ms',
    'keep_awake',
    'agents_host',
    'agents_port',
    'agents_catalog_token',
    'agents_skill_upload_token',
    'base_url',
    'model',
    'api_key',
    'active_model_id',
    'knowledge_vision_model_id',
    'knowledge_embedding',
    'skill_discovery_enabled',
    'os_observer_disclosure_acked',
  ],
  'settings.set': [
    'theme',
    'models',
    'allow_network',
    'guard_mode',
    'automation_timeout_ms',
    'keep_awake',
    'agents_host',
    'agents_port',
    'agents_catalog_token',
    'agents_skill_upload_token',
    'base_url',
    'model',
    'api_key',
    'active_model_id',
    'knowledge_vision_model_id',
    'knowledge_embedding',
    'skill_discovery_enabled',
    'os_observer_disclosure_acked',
  ],

  // auth
  'auth.status': ['loggedIn', 'registered'],
  'auth.register': ['loggedIn', 'registered'],
  'auth.login': ['loggedIn', 'registered'],
  'auth.logout': ['loggedIn', 'registered'],
  'auth.changePassword': ['ok'],

  // plugin
  'plugin.add': ['bundles'],
  'plugin.remove': ['bundles'],
  'plugin.list': ['scope', 'basis', 'bundles', 'immutable', 'dependencyNames'],

  // skill
  'skill.centerList': ['skills'],
  'skill.mineList': ['skills'],
  'skill.invocableList': ['skills'],
  'skill.download': ['skill', 'created', 'updated'],
  'skill.upload': ['skill', 'created'],
  'skill.duplicate': ['skill'],
  'skill.get': ['skill'],
  'skill.create': ['skill'], // 501
  'skill.update': ['skill'], // 501
  'skill.remove': ['removed'], // 501
  'skill.importPreview': ['targetName', 'nameMismatch', 'kind'], // 501
  'skill.import': ['skill'], // 501
  'skill.setEnabled': ['ok'], // 501

  // skillSuggestion（自动技能发现，第 111–118 条）
  'skillSuggestion.list': ['items', 'enabled', 'suppressedCount', 'activeDraftSessionIds', 'osObserverStatus'],
  'skillSuggestion.accept': ['ok'],
  'skillSuggestion.dismiss': ['ok', 'removed'],
  'skillSuggestion.suppress': ['ok', 'removed', 'suppressedCount'],
  'skillSuggestion.clearPending': ['ok', 'cleared'],
  'skillSuggestion.resetFilters': ['ok', 'recoveredFromCorrupt'],
  'skillSuggestion.openOsPermissions': ['opened'],
  'skillSuggestion.ackOsDisclosure': ['ok', 'osObserverStatus'],

  // agent
  'agent.list': ['items'],
  'agent.get': [], // returns AgentInfo | null
  'agent.refresh': ['items'],
  'agent.setEnabled': ['ok'],
  'agent.addEndpoint': ['ok'],
  'agent.removeEndpoint': ['ok'],
  'agent.packageList': ['packages', 'catalogAgents', 'catalogPackages'],
  'agent.packageDetail': [], // returns AgentPackageDetail | AgentDetail
  'agent.packageSetEnabled': ['ok'],
  'agent.invocableList': ['items'],
  // M2(Task 11):签名广场生命周期
  'agent.packagePublish': ['submissionId'],
  'agent.packagePublishStatus': ['slug', 'publishStatus'],
  'agent.packageRequestDelist': ['requestId'],
  'agent.packageInstall': ['ok', 'slug', 'version', 'enabled', 'publishStatus'],
  'agent.packageUpdate': ['ok', 'slug', 'version', 'enabled', 'publishStatus'],
  'agent.packageRemove': ['ok', 'removed', 'slug'],
  'agent.packageRefresh': ['packages', 'catalogAgents', 'catalogPackages'],

  // status
  'status.get': ['ready'],

  // project
  'project.list': ['projects'],
  'project.create': ['project'],
  'project.open': ['project', 'workspaceRoot'],
  'project.remove': ['removed', 'project'],
  'project.rename': ['project'],

  // automation
  'automation.list': ['automations', 'runs', 'missed'],
  'automation.create': ['automation'],
  'automation.update': ['automation'],
  'automation.remove': ['removed'],
  'automation.stop': ['stopped'],
  'automation.deleteRun': ['removed', 'sessionDirRemoved'],
  'automation.run': ['queued', 'runId', 'workspaceRoot'],
  'automation.runs': ['runs'],
  'automation.pruneSessions': ['removed', 'tasksRemoved', 'failed'],
  'automation.templates': ['templates'],

  // task
  'task.list': ['tasks'],
  'task.create': ['task'],
  'task.remove': ['removed'],
  'task.bindSession': ['task'],
  'task.rename': ['task'],
  'task.setModel': ['task'],

  // artifact(Task 4):只读查询与按需正文
  'artifact.get': ['artifact'],
  'artifact.content': ['artifact', 'content'],
  'artifact.list': ['artifacts'],
  // artifact(Task 7):声明式原生能力(POST body 双 ID;后两者额外 surface/frameName)
  'artifact.openFullscreen': ['sessionId', 'artifactId'],
  'artifact.download': ['sessionId', 'artifactId', 'surface'],
  'artifact.prepareFrame': ['sessionId', 'artifactId', 'surface', 'frameName'],

  // 专家团定义与运行
  'expertTeam.list': ['teams', 'packages'],
  'expertTeam.get': ['id', 'availability'],
  'expertTeam.create': ['ok'],
  'expertTeam.update': ['ok'],
  'expertTeam.setEnabled': ['ok', 'team'],
  'expertTeam.remove': ['removed'],
  'expertTeam.invocableList': ['teams'],
  'expertTeam.runList': ['generation', 'revision', 'runs'],
  'expertTeam.cancel': ['status', 'teamRunId'],

  // 知识库(规格 §9.3):客户端必含键 = handler 成功返回值的顶层键。
  'knowledge.list': ['knowledgeBases'],
  'knowledge.create': ['knowledgeBase'],
  'knowledge.update': ['knowledgeBase'],
  'knowledge.remove': ['removed'],
  'knowledge.sync': ['accepted'],
  'knowledge.rebuild': ['accepted'],
  'knowledge.retrySkipped': ['accepted', 'queuedCount'],
  'knowledge.organize': ['accepted', 'id'],
  'knowledge.organizeCancel': ['accepted', 'id'],
  'knowledge.docs': ['docs', 'total'],
  'knowledge.wikiTree': ['nodes'],
  'knowledge.wikiFile': ['wikiSha256'],
  'knowledge.events': ['events'],
  'knowledge.chunk': ['status', 'kbId', 'docId'],
  'knowledge.reveal': ['ok'],
  'knowledge.testEmbedding': ['ok'],
  'session.knowledge.get': ['kbIds', 'citations', 'version'],
  'session.knowledge.set': ['kbIds', 'version'],
}

/**
 * 服务端各方法 handler 真实返回载荷的已知字段集合。
 * 已实现路由为其真实载荷键 (含白名单内的可选字段)。
 * 仍处 501 的方法期望为 ['error'] 信封;Task 6 之后该集合为空。
 * plugin.add/remove 的必含键是 bundles;restarting 只在 OPTIONAL_KEYS_WHITELIST,不进必含集合。
 */
export const SERVER_EXPECTED_KEYS: Record<string, string[]> = {
  // workspace
  'workspace.open': ['workspaceRoot'],
  'workspace.close': ['workspaceRoot'],

  // session
  'session.send': ['queued', 'waiting', 'started', 'sessionId'],
  'session.cancel': ['ok'],
  'session.approve': ['ok'],
  'session.reject': ['ok'],
  'session.exitPlanMode': ['exited'],
  'session.answerInput': ['handled'],
  'session.list': ['sessions'],
  'session.open': ['records'],
  'session.remove': ['removed'],
  'session.new': ['sessionId'],
  'session.resume': ['ok'],

  // subagent
  'subagent.list': ['runs', 'generation', 'revision'],
  'subagent.cancel': ['status', 'runId'],

  // settings
  'settings.get': [
    'theme',
    'models',
    'allow_network',
    'guard_mode',
    'automation_timeout_ms',
    'keep_awake',
    'agents_host',
    'agents_port',
    'agents_catalog_token',
    'agents_skill_upload_token',
    'base_url',
    'model',
    'api_key',
    'active_model_id',
    'knowledge_vision_model_id',
    'knowledge_embedding',
    'skill_discovery_enabled',
    'os_observer_disclosure_acked',
  ],
  'settings.set': [
    'theme',
    'models',
    'allow_network',
    'guard_mode',
    'automation_timeout_ms',
    'keep_awake',
    'agents_host',
    'agents_port',
    'agents_catalog_token',
    'agents_skill_upload_token',
    'base_url',
    'model',
    'api_key',
    'active_model_id',
    'knowledge_vision_model_id',
    'knowledge_embedding',
    'skill_discovery_enabled',
    'os_observer_disclosure_acked',
  ],

  // auth
  'auth.status': ['loggedIn', 'registered', 'username'],
  'auth.register': ['loggedIn', 'registered', 'username'],
  'auth.login': ['loggedIn', 'registered', 'username'],
  'auth.logout': ['loggedIn', 'registered', 'username'],
  'auth.changePassword': ['ok'],

  // plugin
  'plugin.add': ['bundles'],
  'plugin.remove': ['bundles'],
  'plugin.list': ['scope', 'basis', 'bundles', 'immutable', 'dependencyNames'],

  // skill
  'skill.centerList': ['skills'],
  'skill.mineList': ['skills'],
  'skill.invocableList': ['skills'],
  'skill.download': ['skill', 'created', 'updated'],
  'skill.upload': ['skill', 'created'],
  'skill.duplicate': ['skill'],
  'skill.get': ['skill'],
  'skill.create': ['skill'],
  'skill.update': ['skill'],
  'skill.remove': ['removed'],
  'skill.importPreview': ['targetName', 'nameMismatch', 'kind'],
  'skill.import': ['skill'],
  'skill.setEnabled': ['ok'],

  // skillSuggestion（可选键见 OPTIONAL_KEYS_WHITELIST）
  'skillSuggestion.list': ['items', 'enabled', 'suppressedCount', 'activeDraftSessionIds', 'osObserverStatus', 'stateCorrupt'],
  'skillSuggestion.accept': ['ok', 'name', 'alreadyCommitted', 'fieldErrors'],
  'skillSuggestion.dismiss': ['ok', 'removed'],
  'skillSuggestion.suppress': ['ok', 'removed', 'suppressedCount'],
  'skillSuggestion.clearPending': ['ok', 'cleared'],
  'skillSuggestion.resetFilters': ['ok', 'recoveredFromCorrupt'],
  'skillSuggestion.openOsPermissions': ['opened', 'detail'],
  'skillSuggestion.ackOsDisclosure': ['ok', 'osObserverStatus'],

  // agent
  'agent.list': ['items', 'catalogError'],
  'agent.get': [],
  'agent.refresh': ['items', 'catalogError'],
  'agent.setEnabled': ['ok'],
  'agent.addEndpoint': ['ok'],
  'agent.removeEndpoint': ['ok'],
  'agent.packageList': ['packages', 'catalogAgents', 'catalogPackages', 'catalogError'],
  'agent.packageDetail': [],
  'agent.packageSetEnabled': ['ok'],
  'agent.invocableList': ['items'],
  // M2(Task 11):签名广场生命周期(可选键见 OPTIONAL_KEYS_WHITELIST)
  'agent.packagePublish': ['submissionId'],
  'agent.packagePublishStatus': [
    'slug',
    'publishStatus',
    'publishedVersion',
    'submissionId',
    'reviewReason',
    'delistRequestId',
  ],
  'agent.packageRequestDelist': ['requestId'],
  'agent.packageInstall': ['ok', 'slug', 'version', 'enabled', 'publishStatus'],
  'agent.packageUpdate': ['ok', 'slug', 'version', 'enabled', 'publishStatus'],
  'agent.packageRemove': ['ok', 'removed', 'slug'],
  'agent.packageRefresh': ['packages', 'catalogAgents', 'catalogPackages', 'catalogError', 'revocationWarning'],

  // status
  'status.get': ['ready'],

  // project
  'project.list': ['projects'],
  'project.create': ['project'],
  'project.open': ['project', 'workspaceRoot'],
  'project.remove': ['removed', 'project'],
  'project.rename': ['project'],

  // automation
  'automation.list': ['automations', 'runs', 'missed'],
  'automation.create': ['automation'],
  'automation.update': ['automation'],
  'automation.remove': ['removed'],
  'automation.stop': ['stopped'],
  'automation.deleteRun': ['removed', 'sessionDirRemoved'],
  'automation.run': ['queued', 'runId', 'workspaceRoot'],
  'automation.runs': ['runs'],
  'automation.pruneSessions': ['removed', 'tasksRemoved', 'failed'],
  'automation.templates': ['templates'],

  // task
  'task.list': ['tasks'],
  'task.create': ['task'],
  'task.remove': ['removed'],
  'task.bindSession': ['task'],
  'task.rename': ['task'],
  'task.setModel': ['task'],

  // artifact(Task 4):只读查询与按需正文
  'artifact.get': ['artifact'],
  'artifact.content': ['artifact', 'content'],
  'artifact.list': ['artifacts'],
  // artifact(Task 7):与客户端透传的 body 键一致
  'artifact.openFullscreen': ['sessionId', 'artifactId'],
  'artifact.download': ['sessionId', 'artifactId', 'surface'],
  'artifact.prepareFrame': ['sessionId', 'artifactId', 'surface', 'frameName'],

  // 专家团定义与运行(可选键见 OPTIONAL_KEYS_WHITELIST)
  'expertTeam.list': ['teams', 'packages'],
  'expertTeam.get': ['id', 'availability', 'team', 'error'],
  'expertTeam.create': ['ok', 'team', 'fieldErrors'],
  'expertTeam.update': ['ok', 'team', 'fieldErrors'],
  'expertTeam.setEnabled': ['ok', 'team'],
  'expertTeam.remove': ['removed'],
  'expertTeam.invocableList': ['teams'],
  'expertTeam.runList': ['generation', 'revision', 'runs'],
  'expertTeam.cancel': ['status', 'teamRunId'],

  // 知识库(规格 §9.3):顶层响应键;库记录内部进度/相位不算顶层键。
  'knowledge.list': ['knowledgeBases'],
  'knowledge.create': ['knowledgeBase'],
  'knowledge.update': ['knowledgeBase'],
  'knowledge.remove': ['removed'],
  'knowledge.sync': ['accepted'],
  'knowledge.rebuild': ['accepted'],
  'knowledge.retrySkipped': ['accepted', 'queuedCount'],
  'knowledge.organize': ['accepted', 'id'],
  'knowledge.organizeCancel': ['accepted', 'id'],
  'knowledge.docs': ['docs', 'total'],
  'knowledge.wikiTree': ['nodes'],
  'knowledge.wikiFile': ['wikiSha256', 'body', 'title', 'sourceUnavailable', 'versionMismatch'],
  'knowledge.events': ['events'],
  'knowledge.chunk': [
    'status',
    'kbId',
    'docId',
    'kbName',
    'chunks',
    'relPath',
    'sha256',
    'extractConfigHash',
    'stale',
    'sourceUnavailable',
    'targetOrdinal',
    'currentSha256',
    'currentExtractConfigHash',
  ],
  'knowledge.reveal': ['ok'],
  'knowledge.testEmbedding': ['ok', 'dims', 'latencyMs', 'error', 'errorCode'],
  'session.knowledge.get': ['kbIds', 'citations', 'version'],
  'session.knowledge.set': ['kbIds', 'version'],
}

/** 契约对比核心函数: 严格断言 HTTP 动词、Path 以及双端必含键集合双向严格相等。 */
export function verifyMethodContract(
  method: string,
  clientRoute: { http: string; path: string },
  serverRoute: RouteTableEntry,
  clientKeys: string[],
  serverKeys: string[],
  optionalWhitelist: string[] = [],
): void {
  if (clientRoute.http !== serverRoute.http) {
    throw new Error(
      `[Route Contract] Method ${method} HTTP verb mismatch: client=${clientRoute.http}, server=${serverRoute.http}`,
    )
  }
  if (clientRoute.path !== serverRoute.path) {
    throw new Error(
      `[Route Contract] Method ${method} path mismatch: client=${clientRoute.path}, server=${serverRoute.path}`,
    )
  }

  // 剔除白名单内的可选键后, 两侧必含 key 集合必须严格双向相等 (禁止单向宽松子集检查)
  const serverRequiredKeys = serverKeys.filter((k) => !optionalWhitelist.includes(k))
  const clientKeySet = new Set(clientKeys)
  const serverKeySet = new Set(serverRequiredKeys)

  if (clientKeySet.size !== serverKeySet.size || ![...clientKeySet].every((k) => serverKeySet.has(k))) {
    const missingInServer = [...clientKeySet].filter((k) => !serverKeySet.has(k))
    const missingInClient = [...serverKeySet].filter((k) => !clientKeySet.has(k))
    throw new Error(
      `[Route Contract] Method ${method} required key set bidirectional mismatch:\n` +
      `  Client keys: [${[...clientKeySet].sort().join(', ')}]\n` +
      `  Server required keys (excl. whitelist): [${[...serverKeySet].sort().join(', ')}]\n` +
      (missingInServer.length > 0 ? `  Extra in client / missing in server: [${missingInServer.join(', ')}]\n` : '') +
      (missingInClient.length > 0 ? `  Extra in server / missing in client: [${missingInClient.join(', ')}]\n` : ''),
    )
  }
}

describe('Route Contract Cross-Test (D6)', () => {
  test('双端方法总数恰好 118 且集合完全一致', () => {
    const clientMethods = Object.keys(ROUTES).sort()
    const serverMethods = ROUTE_TABLE.map((r) => r.method).sort()

    expect(clientMethods.length).toBe(118)
    expect(serverMethods.length).toBe(118)
    expect(clientMethods).toEqual(serverMethods)
  })

  test('118 条已实现路由逐方法比对: HTTP 动词、Path 与必含键集合严格双向相等 (Set 严格相等 + 可选键白名单)', () => {
    const serverRouteMap = new Map(ROUTE_TABLE.map((r) => [r.method, r]))

    for (const [method, clientRoute] of Object.entries(ROUTES)) {
      if (METHODS_501.has(method)) continue

      const serverRoute = serverRouteMap.get(method)
      expect(serverRoute).toBeDefined()
      if (!serverRoute) continue

      const clientKeys = CLIENT_REQUIRED_KEYS[method] ?? []
      const serverKeys = SERVER_EXPECTED_KEYS[method] ?? []
      const optionalKeys = OPTIONAL_KEYS_WHITELIST[method] ?? []

      // 严格落实 Set(clientRequiredKeys) == Set(serverExpectedKeys \ whitelist) 双向相等断言
      expect(() =>
        verifyMethodContract(
          method,
          clientRoute,
          serverRoute,
          clientKeys,
          serverKeys,
          optionalKeys,
        ),
      ).not.toThrow()
    }
  })

  test('M2 七条签名广场路由:HTTP、Path 与必含键精确匹配', () => {
    const expected: Record<string, { http: 'GET' | 'POST'; path: string; keys: string[] }> = {
      'agent.packagePublish': {
        http: 'POST',
        path: '/huaanwork/agent/package/publish',
        keys: ['submissionId'],
      },
      'agent.packagePublishStatus': {
        http: 'GET',
        path: '/huaanwork/agent/package/publish/status',
        keys: ['slug', 'publishStatus'],
      },
      'agent.packageRequestDelist': {
        http: 'POST',
        path: '/huaanwork/agent/package/delist-request',
        keys: ['requestId'],
      },
      'agent.packageInstall': {
        http: 'POST',
        path: '/huaanwork/agent/package/install',
        keys: ['ok', 'slug', 'version', 'enabled', 'publishStatus'],
      },
      'agent.packageUpdate': {
        http: 'POST',
        path: '/huaanwork/agent/package/update',
        keys: ['ok', 'slug', 'version', 'enabled', 'publishStatus'],
      },
      'agent.packageRemove': {
        http: 'POST',
        path: '/huaanwork/agent/package/remove',
        keys: ['ok', 'removed', 'slug'],
      },
      'agent.packageRefresh': {
        http: 'POST',
        path: '/huaanwork/agent/package/refresh',
        keys: ['packages', 'catalogAgents', 'catalogPackages'],
      },
    }
    const serverRouteMap = new Map(ROUTE_TABLE.map((r) => [r.method, r]))
    for (const [method, route] of Object.entries(expected)) {
      const clientRoute = ROUTES[method]
      const serverRoute = serverRouteMap.get(method)
      expect(clientRoute).toBeDefined()
      expect(serverRoute).toBeDefined()
      if (!clientRoute || !serverRoute) continue
      expect(clientRoute.http).toBe(route.http)
      expect(serverRoute.http).toBe(route.http)
      expect(clientRoute.path).toBe(route.path)
      expect(serverRoute.path).toBe(route.path)
      verifyMethodContract(
        method,
        clientRoute,
        serverRoute,
        route.keys,
        SERVER_EXPECTED_KEYS[method] ?? [],
        OPTIONAL_KEYS_WHITELIST[method] ?? [],
      )
    }
  })

  test('knowledge.testEmbedding 第 110 条:三张契约表都含条目且键集合非空洞', () => {
    // 防 `?? []` 空洞：必须真实存在于三张表，且必含/可选键与 Interfaces 一致。
    expect(CLIENT_REQUIRED_KEYS['knowledge.testEmbedding']).toEqual(['ok'])
    expect(SERVER_EXPECTED_KEYS['knowledge.testEmbedding']).toEqual(['ok', 'dims', 'latencyMs', 'error', 'errorCode'])
    expect(OPTIONAL_KEYS_WHITELIST['knowledge.testEmbedding']).toEqual(['dims', 'latencyMs', 'error', 'errorCode'])

    const clientRoute = ROUTES['knowledge.testEmbedding']
    const serverRoute = ROUTE_TABLE.find((route) => route.method === 'knowledge.testEmbedding')
    expect(clientRoute).toMatchObject({ http: 'POST', path: '/huaanwork/knowledge/testEmbedding' })
    expect(serverRoute).toMatchObject({ http: 'POST', path: '/huaanwork/knowledge/testEmbedding' })
    if (!clientRoute || !serverRoute) return
    verifyMethodContract(
      'knowledge.testEmbedding',
      clientRoute,
      serverRoute,
      CLIENT_REQUIRED_KEYS['knowledge.testEmbedding']!,
      SERVER_EXPECTED_KEYS['knowledge.testEmbedding']!,
      OPTIONAL_KEYS_WHITELIST['knowledge.testEmbedding']!,
    )
    // 脱白名单后的服务端必含键只剩 {ok}：与客户端严格双向相等。
    const serverRequired = SERVER_EXPECTED_KEYS['knowledge.testEmbedding']!
      .filter((key) => !OPTIONAL_KEYS_WHITELIST['knowledge.testEmbedding']!.includes(key))
    expect(serverRequired).toEqual(['ok'])
  })

  test('skillSuggestion.* 第 111–118 条与 settings 新键: 三张契约表真实含条目、键集合非空洞且无 ?? [] 静默跳过', () => {
    const expected = [
      {
        method: 'skillSuggestion.list',
        http: 'GET',
        path: '/huaanwork/skill-suggestion/list',
        client: ['items', 'enabled', 'suppressedCount', 'activeDraftSessionIds', 'osObserverStatus'],
        server: ['items', 'enabled', 'suppressedCount', 'activeDraftSessionIds', 'osObserverStatus', 'stateCorrupt'],
        optional: ['stateCorrupt'],
      },
      {
        method: 'skillSuggestion.accept',
        http: 'POST',
        path: '/huaanwork/skill-suggestion/accept',
        client: ['ok'],
        server: ['ok', 'name', 'alreadyCommitted', 'fieldErrors'],
        optional: ['name', 'alreadyCommitted', 'fieldErrors'],
      },
      {
        method: 'skillSuggestion.dismiss',
        http: 'POST',
        path: '/huaanwork/skill-suggestion/dismiss',
        client: ['ok', 'removed'],
        server: ['ok', 'removed'],
        optional: [],
      },
      {
        method: 'skillSuggestion.suppress',
        http: 'POST',
        path: '/huaanwork/skill-suggestion/suppress',
        client: ['ok', 'removed', 'suppressedCount'],
        server: ['ok', 'removed', 'suppressedCount'],
        optional: [],
      },
      {
        method: 'skillSuggestion.clearPending',
        http: 'POST',
        path: '/huaanwork/skill-suggestion/clear-pending',
        client: ['ok', 'cleared'],
        server: ['ok', 'cleared'],
        optional: [],
      },
      {
        method: 'skillSuggestion.resetFilters',
        http: 'POST',
        path: '/huaanwork/skill-suggestion/reset-filters',
        client: ['ok', 'recoveredFromCorrupt'],
        server: ['ok', 'recoveredFromCorrupt'],
        optional: [],
      },
      {
        method: 'skillSuggestion.openOsPermissions',
        http: 'POST',
        path: '/huaanwork/skill-suggestion/open-os-permissions',
        client: ['opened'],
        server: ['opened', 'detail'],
        optional: ['detail'],
      },
      {
        method: 'skillSuggestion.ackOsDisclosure',
        http: 'POST',
        path: '/huaanwork/skill-suggestion/ack-os-disclosure',
        client: ['ok', 'osObserverStatus'],
        server: ['ok', 'osObserverStatus'],
        optional: [],
      },
    ] as const

    expect(expected).toHaveLength(8)
    const serverRouteMap = new Map(ROUTE_TABLE.map((r) => [r.method, r]))

    for (const entry of expected) {
      // 必须真实存在于 CLIENT_REQUIRED_KEYS 与 SERVER_EXPECTED_KEYS（不能靠 ?? [] 兜底通过）。
      expect(Object.prototype.hasOwnProperty.call(CLIENT_REQUIRED_KEYS, entry.method)).toBe(true)
      expect(Object.prototype.hasOwnProperty.call(SERVER_EXPECTED_KEYS, entry.method)).toBe(true)
      expect(Array.isArray(CLIENT_REQUIRED_KEYS[entry.method])).toBe(true)
      expect(Array.isArray(SERVER_EXPECTED_KEYS[entry.method])).toBe(true)
      expect(CLIENT_REQUIRED_KEYS[entry.method]!.length).toBeGreaterThan(0)
      expect(SERVER_EXPECTED_KEYS[entry.method]!.length).toBeGreaterThan(0)
      expect(CLIENT_REQUIRED_KEYS[entry.method]).toEqual(entry.client)
      expect(SERVER_EXPECTED_KEYS[entry.method]).toEqual(entry.server)
      expect(OPTIONAL_KEYS_WHITELIST[entry.method] ?? []).toEqual(entry.optional)
      if (entry.optional.length > 0) {
        expect(Object.prototype.hasOwnProperty.call(OPTIONAL_KEYS_WHITELIST, entry.method)).toBe(true)
      }

      const clientRoute = ROUTES[entry.method]
      const serverRoute = serverRouteMap.get(entry.method)
      expect(clientRoute).toMatchObject({ http: entry.http, path: entry.path })
      expect(serverRoute).toMatchObject({ http: entry.http, path: entry.path })
      if (!clientRoute || !serverRoute) continue
      verifyMethodContract(
        entry.method,
        clientRoute,
        serverRoute,
        CLIENT_REQUIRED_KEYS[entry.method]!,
        SERVER_EXPECTED_KEYS[entry.method]!,
        OPTIONAL_KEYS_WHITELIST[entry.method] ?? [],
      )
    }

    // settings.get / settings.set 双端键表均已补入两个新键。
    for (const method of ['settings.get', 'settings.set']) {
      for (const key of ['skill_discovery_enabled', 'os_observer_disclosure_acked']) {
        expect(CLIENT_REQUIRED_KEYS[method]).toContain(key)
        expect(SERVER_EXPECTED_KEYS[method]).toContain(key)
        expect(OPTIONAL_KEYS_WHITELIST[method] ?? []).not.toContain(key)
      }
    }
  })

  test('零 501: plugin.add/remove 必含键为 bundles, restarting 不在必含集合', () => {
    expect(METHODS_501.size).toBe(0)
    const serverRouteMap = new Map(ROUTE_TABLE.map((r) => [r.method, r]))

    for (const method of ['plugin.add', 'plugin.remove'] as const) {
      expect(METHODS_501.has(method)).toBe(false)
      expect(SERVER_EXPECTED_KEYS[method]).toEqual(['bundles'])
      const optionalKeys = OPTIONAL_KEYS_WHITELIST[method] ?? []
      expect(optionalKeys).toEqual(['restarting'])
      const requiredKeys = (SERVER_EXPECTED_KEYS[method] ?? []).filter((key) => !optionalKeys.includes(key))
      expect(requiredKeys).toEqual(['bundles'])
      expect(requiredKeys).not.toContain('restarting')

      const clientRoute = ROUTES[method]
      const serverRoute = serverRouteMap.get(method)
      expect(clientRoute).toBeDefined()
      expect(serverRoute).toBeDefined()
      if (!clientRoute || !serverRoute) continue
      verifyMethodContract(
        method,
        clientRoute,
        serverRoute,
        CLIENT_REQUIRED_KEYS[method] ?? [],
        SERVER_EXPECTED_KEYS[method] ?? [],
        optionalKeys,
      )
    }
  })

  test('16 个 501 路由预留业务键 TARGET_BUSINESS_REQUIRED_KEYS 精确核验 (评审 P3-4 / 旧 host.ts 口径)', () => {
    expect(Object.keys(TARGET_BUSINESS_REQUIRED_KEYS).length).toBe(16)
    expect(METHODS_501.size).toBe(0)

    // 逐项严格断言评审审查要求的真实键名:
    expect(TARGET_BUSINESS_REQUIRED_KEYS['plugin.add']).toEqual(['bundles'])
    expect(TARGET_BUSINESS_REQUIRED_KEYS['plugin.remove']).toEqual(['bundles'])
    expect(TARGET_BUSINESS_REQUIRED_KEYS['automation.run']).toEqual(['queued', 'runId', 'workspaceRoot'])
    expect(TARGET_BUSINESS_REQUIRED_KEYS['automation.pruneSessions']).toEqual(['removed', 'tasksRemoved', 'failed'])
    expect(TARGET_BUSINESS_REQUIRED_KEYS['skill.importPreview']).toEqual(['targetName', 'nameMismatch', 'kind'])
    expect(TARGET_BUSINESS_REQUIRED_KEYS['skill.create']).toEqual(['skill'])
    expect(TARGET_BUSINESS_REQUIRED_KEYS['skill.update']).toEqual(['skill'])
    expect(TARGET_BUSINESS_REQUIRED_KEYS['skill.import']).toEqual(['skill'])
    expect(TARGET_BUSINESS_REQUIRED_KEYS['agent.addEndpoint']).toEqual(['ok'])
    expect(TARGET_BUSINESS_REQUIRED_KEYS['skill.setEnabled']).toEqual(['ok'])
    expect(TARGET_BUSINESS_REQUIRED_KEYS['agent.setEnabled']).toEqual(['ok'])
    expect(TARGET_BUSINESS_REQUIRED_KEYS['agent.removeEndpoint']).toEqual(['ok'])
    expect(TARGET_BUSINESS_REQUIRED_KEYS['automation.create']).toEqual(['automation'])
    expect(TARGET_BUSINESS_REQUIRED_KEYS['automation.update']).toEqual(['automation'])
    expect(TARGET_BUSINESS_REQUIRED_KEYS['automation.remove']).toEqual(['removed'])
    expect(TARGET_BUSINESS_REQUIRED_KEYS['skill.remove']).toEqual(['removed'])
  })

  test('变异自证 (Mutation self-proof): 人为破坏契约必定触发断言失败', () => {
    const validServerRoute = ROUTE_TABLE.find((r) => r.method === 'session.send')!
    const validClientRoute = ROUTES['session.send']!
    const validWorkspaceOpen = ROUTES['workspace.open']!

    // 1. 变异 HTTP 动词 -> 抛错
    expect(() =>
      verifyMethodContract(
        'session.send',
        { http: 'GET', path: validClientRoute.path },
        validServerRoute,
        ['ok'],
        ['ok'],
      ),
    ).toThrow(/HTTP verb mismatch/)

    // 2. 变异 Path -> 抛错
    expect(() =>
      verifyMethodContract(
        'session.send',
        { http: validClientRoute.http, path: '/huaanwork/session/wrong-path' },
        validServerRoute,
        ['ok'],
        ['ok'],
      ),
    ).toThrow(/path mismatch/)

    // 3. 客户端多出依赖键 (单向宽松子集检查遗漏场景) -> 必须抛出双向不匹配错误
    expect(() =>
      verifyMethodContract(
        'session.send',
        validClientRoute,
        validServerRoute,
        ['ok', 'phantomClientKey'],
        ['ok'],
      ),
    ).toThrow(/bidirectional mismatch/)

    // 4. 服务端多出必选键 (客户端未消费/未声明场景) -> 必须抛出双向不匹配错误
    expect(() =>
      verifyMethodContract(
        'session.send',
        validClientRoute,
        validServerRoute,
        ['ok'],
        ['ok', 'phantomServerKey'],
      ),
    ).toThrow(/bidirectional mismatch/)

    // 5. 白名单内可选键不会误报
    expect(() =>
      verifyMethodContract(
        'workspace.open',
        validWorkspaceOpen,
        ROUTE_TABLE.find((r) => r.method === 'workspace.open')!,
        ['workspaceRoot'],
        ['workspaceRoot', 'restarting'],
        ['restarting'],
      ),
    ).not.toThrow()
  })
})
