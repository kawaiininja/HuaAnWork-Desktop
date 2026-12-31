import { randomUUID } from 'node:crypto'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import type { IncomingMessage, Server, ServerResponse } from 'node:http'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'

import { inspectSkillArchive } from '@huaanwork/skill-format'
import { parseSkillMarkdown } from '@huaanwork/skill-format/markdown'

import type {
  OsActivityBatch,
  OsObserverStatus,
  ObservedTaskUnit,
  SkillSuggestionEvidence,
  SkillSuggestionProposal,
  SkillSuggestionRecord,
} from '../../src/huaanwork-host/skill-discovery/types.ts'
import { UUID_V4_RE } from '../../src/huaanwork-host/skill-discovery/types.ts'
import {
  SkillSuggestionStoreError,
  createSkillSuggestionStore,
} from '../../src/huaanwork-host/skill-discovery/suggestion-store.ts'
import type { SkillSuggestionStore } from '../../src/huaanwork-host/skill-discovery/suggestion-store.ts'
import {
  createSkill,
  createSkillFromSuggestion,
  findSkillBySuggestionId,
  importSkill,
  listUserSkills,
  updateSkill,
} from '../../src/huaanwork-host/skills-host.ts'
import {
  CorruptSkillLocalStateError,
  readSkillLocalState,
  readUserSkillToggles,
  removeSkillLocalEntry,
  setUserSkillToggle,
  skillLocalStatePath,
  writeSkillLocalEntry,
} from '../../src/huaanwork-host/skill-local-state.ts'
import { duplicateLocalSkill } from '../../src/huaanwork-host/skill-duplicate.ts'
import { uploadLocalSkill } from '../../src/huaanwork-host/skill-catalog-upload.ts'
import {
  configureSkillCatalog,
  resetSkillCatalogForTests,
} from '../../src/huaanwork-host/skill-catalog-client.ts'
import type { SkillCatalogSettings } from '../../src/huaanwork-host/skill-catalog-client.ts'
import { downloadSkillToMine } from '../../src/huaanwork-host/skill-catalog-download.ts'
import { ensureSkillCenterMigration } from '../../src/huaanwork-host/skill-center-migration.ts'
import {
  INTERNAL_BUNDLED_SKILLS,
  SYSTEM_SKILLS,
  listBundledSkills,
} from '../../src/huaanwork-guardrails/skills.ts'
import type {
  RpcEvent,
  RpcRequest,
  SkillLocalEntry,
  SkillSuggestionAcceptResult,
  SkillSuggestionAckOsDisclosureResult,
  SkillSuggestionClearPendingResult,
  SkillSuggestionDismissResult,
  SkillSuggestionItem,
  SkillSuggestionListResult,
  SkillSuggestionOpenOsPermissionsResult,
  SkillSuggestionResetFiltersResult,
  SkillSuggestionSuppressResult,
} from '../../src/client-huaanwork/rpc-types.ts'

const DAY_MS = 24 * 60 * 60 * 1000
const ITEM_TTL_MS = 30 * DAY_MS
const DISMISS_COOLDOWN_MS = 14 * DAY_MS
const SKIP_COOLDOWN_MS = 7 * DAY_MS
// 2026-12-27 12:00 Asia/Shanghai (UTC 04:00): +24h 跨本地自然日稳定,不受非整点 DST 影响。
const BASE_NOW = Date.UTC(2026, 11, 27, 4, 0, 0)

let homes: string[] = []
let clockNow = BASE_NOW
let servers: Server[] = []
let prevAgentsHome: string | undefined

function makeHome(): string {
  const home = mkdtempSync(join(tmpdir(), 'hw-skill-discovery-store-'))
  homes.push(home)
  return home
}

beforeEach(() => {
  clockNow = BASE_NOW
  prevAgentsHome = process.env.DSH_AGENTS_HOME
  process.env.DSH_AGENTS_HOME = mkdtempSync(join(tmpdir(), 'hw-fake-agents-discovery-'))
  homes.push(process.env.DSH_AGENTS_HOME)
})

afterEach(async () => {
  if (prevAgentsHome === undefined) delete process.env.DSH_AGENTS_HOME
  else process.env.DSH_AGENTS_HOME = prevAgentsHome
  resetSkillCatalogForTests()
  while (servers.length > 0) {
    const server = servers.pop()!
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
  while (homes.length > 0) rmSync(homes.pop()!, { recursive: true, force: true })
})

function storePaths(profileDir: string) {
  const storeDir = join(profileDir, 'skill-suggestions')
  const itemsDir = join(storeDir, 'items')
  const statePath = join(storeDir, 'state.json')
  return {
    storeDir,
    itemsDir,
    statePath,
    itemPath: (id: string) => join(itemsDir, `${id}.json`),
  }
}

function makeStore(profileDir: string): SkillSuggestionStore {
  return createSkillSuggestionStore({ profileDir, now: () => clockNow })
}

function makeRecord(
  overrides: Partial<SkillSuggestionRecord> = {},
  proposalOverrides: Partial<SkillSuggestionProposal> = {},
): SkillSuggestionRecord {
  const suggestionId = overrides.suggestionId ?? randomUUID()
  const proposal: SkillSuggestionProposal = {
    name: 'discovery-demo',
    description: '整理周报并生成结构化摘要',
    whenToUse: '每周整理周报时',
    body: '1. 收集材料\n2. 汇总要点\n3. 输出 Markdown 摘要',
    ...proposalOverrides,
  }
  const evidence: SkillSuggestionEvidence = {
    triggerKind: 'cross-session',
    hitCount: 4,
    sessionCount: 3,
    windowDays: 14,
    sampleTitles: ['整理本周周报', '汇总项目进展'],
  }
  return {
    schemaVersion: 1,
    suggestionId,
    sourceKind: 'main-session',
    patternFingerprint: `fp-${suggestionId.slice(0, 12)}`,
    status: 'pending',
    createdAt: new Date(clockNow).toISOString(),
    expiresAt: new Date(clockNow + ITEM_TTL_MS).toISOString(),
    sourceSessionId: 'session-root-1',
    contributingSessionIds: ['session-root-1', 'session-child-1'],
    summarySteps: ['收集材料', '汇总要点', '输出摘要'],
    ...overrides,
    proposal,
    evidence: {
      ...evidence,
      ...(overrides.evidence ?? {}),
    },
  }
}

function writeLocalStateRaw(profileDir: string, skills: Record<string, unknown>): void {
  writeFileSync(
    skillLocalStatePath(profileDir),
    `${JSON.stringify({ schemaVersion: 1, skills }, null, 2)}\n`,
    'utf8',
  )
}

const UPLOAD_TOKEN = 'skill-upload-token-012345678901234567890123456789'
const READ_TOKEN = 'skill-read-token-012345678901234567890123456789'

async function bootCatalogServer(): Promise<number> {
  const server = createServer((request: IncomingMessage, response: ServerResponse) => {
    const chunks: Buffer[] = []
    request.on('data', (chunk) => chunks.push(chunk as Buffer))
    request.on('end', () => {
      const archive = Buffer.concat(chunks)
      if (request.headers.authorization !== `Bearer ${UPLOAD_TOKEN}`) {
        response.writeHead(401, { 'content-type': 'application/json' })
        response.end(JSON.stringify({ error: '口令错误' }))
        return
      }
      void inspectSkillArchive(archive).then((inspected) => {
        const previousRevision = Number(request.headers['x-skill-expected-revision'] ?? 0)
        const revision = previousRevision > 0 ? previousRevision + 1 : 1
        response.writeHead(201, { 'content-type': 'application/json' })
        response.end(JSON.stringify({
          skill: {
            name: inspected.name,
            revision,
            description: inspected.description,
            publisher: 'alice',
            digest: inspected.digest,
            size: archive.byteLength,
            updatedAt: '2026-12-27T00:00:00.000Z',
          },
          created: previousRevision === 0,
        }))
      })
    })
  })
  servers.push(server)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as AddressInfo).port
  const settings: SkillCatalogSettings = {
    agents_host: '127.0.0.1',
    agents_port: port,
    agents_catalog_token: READ_TOKEN,
    agents_skill_upload_token: UPLOAD_TOKEN,
  }
  configureSkillCatalog({ readSettings: () => settings })
  return port
}

describe('types.ts 与 rpc-types.ts 冻结契约', () => {
  test('核心类型、UUID_V4_RE、8 条 RPC method 与 DTO/事件导出齐备', () => {
    expect(UUID_V4_RE.test('123e4567-e89b-42d3-a456-426614174000')).toBe(true)
    expect(UUID_V4_RE.test('123E4567-E89B-42D3-A456-426614174000')).toBe(true)
    expect(UUID_V4_RE.test(randomUUID())).toBe(true)
    expect(UUID_V4_RE.test('123e4567-e89b-12d3-a456-426614174000')).toBe(false)
    expect(UUID_V4_RE.test('123e4567-e89b-42d3-c456-426614174000')).toBe(false)

    const unit: ObservedTaskUnit = {
      id: randomUUID(),
      sourceKind: 'main-session',
      sessionId: 's1',
      turnAnchorId: 't1',
      completedAt: BASE_NOW,
      intentSummary: '整理周报',
      intentTokens: ['周报'],
      toolBackbone: ['read:.md'],
      fileExtensions: ['.md'],
      explicitRefs: [],
      hasStructuredConstraints: false,
      clusterId: 'cluster-1',
    }
    const batch: OsActivityBatch = {
      batchId: 'b1',
      sentAt: BASE_NOW,
      events: [{ timestamp: BASE_NOW, appId: 'com.apple.TextEdit', windowTitle: 'notes', action: 'os:save' }],
    }
    const status: OsObserverStatus = { platform: 'darwin', state: 'active' }
    expect(unit.clusterId).toBe('cluster-1')
    expect(batch.events[0]?.action).toBe('os:save')
    expect(status.state).toBe('active')

    const methods: Array<RpcRequest['method']> = [
      'skillSuggestion.list',
      'skillSuggestion.accept',
      'skillSuggestion.dismiss',
      'skillSuggestion.suppress',
      'skillSuggestion.clearPending',
      'skillSuggestion.resetFilters',
      'skillSuggestion.openOsPermissions',
      'skillSuggestion.ackOsDisclosure',
    ]
    expect(methods).toHaveLength(8)

    const item: SkillSuggestionItem = {
      suggestionId: randomUUID(),
      sourceKind: 'main-session',
      patternFingerprint: 'fp-1',
      createdAt: new Date(BASE_NOW).toISOString(),
      expiresAt: new Date(BASE_NOW + ITEM_TTL_MS).toISOString(),
      proposal: { name: 'demo', description: 'desc', whenToUse: 'when', body: 'body' },
      summarySteps: ['a', 'b', 'c'],
      evidence: { triggerKind: 'single-session', hitCount: 5, sessionCount: 1, windowDays: 14, sampleTitles: ['t'] },
    }
    const listResult: SkillSuggestionListResult = {
      items: [item],
      enabled: true,
      suppressedCount: 0,
      activeDraftSessionIds: [],
      osObserverStatus: status,
    }
    const acceptResult: SkillSuggestionAcceptResult = { ok: true, name: 'demo', alreadyCommitted: false }
    const dismissResult: SkillSuggestionDismissResult = { ok: true, removed: true }
    const suppressResult: SkillSuggestionSuppressResult = { ok: true, removed: true, suppressedCount: 1 }
    const clearResult: SkillSuggestionClearPendingResult = { ok: true, cleared: 2 }
    const resetResult: SkillSuggestionResetFiltersResult = { ok: true, recoveredFromCorrupt: false }
    const openResult: SkillSuggestionOpenOsPermissionsResult = { opened: true }
    const ackResult: SkillSuggestionAckOsDisclosureResult = { ok: true, osObserverStatus: status }
    const entry: SkillLocalEntry = {
      origin: { kind: 'created' },
      contentDigest: 'sha256:x',
      discoverySuggestionId: item.suggestionId,
    }
    const event: RpcEvent = { event: 'skill-suggestion/changed', pendingCount: 1, latestSuggestionId: item.suggestionId }

    expect(listResult.items).toHaveLength(1)
    expect(acceptResult.ok && dismissResult.ok && suppressResult.ok && clearResult.ok && resetResult.ok && ackResult.ok).toBe(true)
    expect(openResult.opened).toBe(true)
    expect(entry.discoverySuggestionId).toBe(item.suggestionId)
    expect(event.event).toBe('skill-suggestion/changed')
  })
})

describe('1. UUIDv4 校验与路径穿越防护', () => {
  const BAD_IDS = [
    'state',
    '../evil',
    '../../skill-suggestions/state',
    '123e4567-e89b-12d3-a456-426614174000',
    '123e4567-e89b-42d3-c456-426614174000',
    '123e4567e89b42d3a456426614174000',
    '',
    'uuid-not-valid',
  ]

  test('readSuggestion / dismiss / suppress / deleteSuggestion 对非法 UUIDv4 抛具名错且零副作用', async () => {
    const home = makeHome()
    const store = makeStore(home)
    await store.putProposal(makeRecord())

    for (const bad of BAD_IDS) {
      await expect(store.readSuggestion(bad)).rejects.toBeInstanceOf(SkillSuggestionStoreError)
      await expect(store.dismissSuggestion(bad)).rejects.toMatchObject({
        name: 'SkillSuggestionStoreError',
        code: 'invalid-suggestion-id',
      })
      await expect(store.suppressSuggestion(bad)).rejects.toMatchObject({
        name: 'SkillSuggestionStoreError',
        code: 'invalid-suggestion-id',
      })
      await expect(store.deleteSuggestion(bad)).rejects.toMatchObject({
        name: 'SkillSuggestionStoreError',
        code: 'invalid-suggestion-id',
      })
    }

    // 非法 ID 不得创建或删除任何文件,也不得写入冷却/抑制。
    const paths = storePaths(home)
    expect(readdirSync(paths.itemsDir)).toHaveLength(1)
    expect(existsSync(paths.statePath)).toBe(false)
  })

  test('putProposal 拒绝非 UUIDv4 suggestionId;正式写盘入口对非法 UUIDv4 fail-closed', async () => {
    const home = makeHome()
    const store = makeStore(home)
    await expect(store.putProposal(makeRecord({ suggestionId: 'state' }))).rejects.toBeInstanceOf(
      SkillSuggestionStoreError,
    )
    expect(existsSync(storePaths(home).storeDir)).toBe(false)

    const input = { name: 'discovery-demo', description: '描述', content: '正文' }
    for (const bad of BAD_IDS) {
      const res = await createSkillFromSuggestion(home, input, bad)
      expect(res.ok).toBe(false)
      if (!res.ok) expect(res.fieldErrors.length).toBeGreaterThan(0)
      expect(await findSkillBySuggestionId(home, bad)).toEqual({ kind: 'none' })
    }
    expect(existsSync(join(home, 'skills'))).toBe(false)
    expect(readSkillLocalState(home).skills).toEqual({})
  })
})

describe('2. 权限与符号链接拒止', () => {
  test('POSIX 权限:目录 0o700、items/state 文件 0o600', async () => {
    if (process.platform === 'win32') return
    const home = makeHome()
    const store = makeStore(home)
    const rec = makeRecord()
    await store.putProposal(rec)
    const paths = storePaths(home)

    expect(statSync(paths.storeDir).mode & 0o777).toBe(0o700)
    expect(statSync(paths.itemsDir).mode & 0o777).toBe(0o700)
    expect(statSync(paths.itemPath(rec.suggestionId)).mode & 0o777).toBe(0o600)

    await store.dismissSuggestion(rec.suggestionId)
    expect(statSync(paths.statePath).mode & 0o777).toBe(0o600)

    await store.recordModelSkip('fp-another', clockNow)
    expect(statSync(paths.statePath).mode & 0o777).toBe(0o600)
  })

  test('items/<uuid>.json 为符号链接时所有读写路径经 lstat 拒绝且不触碰目标', async () => {
    if (process.platform === 'win32') return // Windows 无特权符号链接;对照 index.spec 既有守卫先例。
    const home = makeHome()
    const outsideHome = makeHome()
    const store = makeStore(home)
    const rec = makeRecord()
    await store.putProposal(rec)

    const outsideTarget = join(outsideHome, 'outside-secret.json')
    writeFileSync(outsideTarget, JSON.stringify(rec), { mode: 0o600 })
    const paths = storePaths(home)
    const itemPath = paths.itemPath(rec.suggestionId)
    rmSync(itemPath)
    symlinkSync(outsideTarget, itemPath)

    await expect(store.listPending()).rejects.toMatchObject({ name: 'SkillSuggestionStoreError' })
    await expect(store.readSuggestion(rec.suggestionId)).rejects.toBeInstanceOf(SkillSuggestionStoreError)
    await expect(store.readEligibilitySnapshot()).rejects.toBeInstanceOf(SkillSuggestionStoreError)
    await expect(store.deleteSuggestion(rec.suggestionId)).rejects.toBeInstanceOf(SkillSuggestionStoreError)
    await expect(store.dismissSuggestion(rec.suggestionId)).rejects.toBeInstanceOf(SkillSuggestionStoreError)
    await expect(store.suppressSuggestion(rec.suggestionId)).rejects.toBeInstanceOf(SkillSuggestionStoreError)
    await expect(store.putProposal(rec)).rejects.toBeInstanceOf(SkillSuggestionStoreError)
    await expect(store.clearPending()).rejects.toBeInstanceOf(SkillSuggestionStoreError)
    await expect(store.purgeExpiredItems()).rejects.toBeInstanceOf(SkillSuggestionStoreError)

    // 符号链接本身与外部目标均未被改动。
    expect(lstatSync(itemPath).isSymbolicLink()).toBe(true)
    expect(JSON.parse(readFileSync(outsideTarget, 'utf8'))).toMatchObject({ suggestionId: rec.suggestionId })
  })

  test('state.json 为符号链接时拒绝读写;resetFilters 也不得覆盖符号链接', async () => {
    if (process.platform === 'win32') return // Windows 无特权符号链接;对照 index.spec 既有守卫先例。
    const home = makeHome()
    const store = makeStore(home)
    await store.putProposal(makeRecord())
    await store.recordModelSkip('fp-seed', clockNow)

    const paths = storePaths(home)
    const realTarget = join(home, 'state-real-target.json')
    writeFileSync(realTarget, readFileSync(paths.statePath))
    rmSync(paths.statePath)
    symlinkSync(realTarget, paths.statePath)
    const targetBefore = readFileSync(realTarget, 'utf8')

    await expect(store.listPending()).rejects.toMatchObject({ name: 'SkillSuggestionStoreError' })
    await expect(store.readEligibilitySnapshot()).rejects.toBeInstanceOf(SkillSuggestionStoreError)
    await expect(store.putProposal(makeRecord())).rejects.toBeInstanceOf(SkillSuggestionStoreError)
    await expect(store.recordModelSkip('fp-new', clockNow)).rejects.toBeInstanceOf(SkillSuggestionStoreError)
    await expect(store.resetFilters()).rejects.toBeInstanceOf(SkillSuggestionStoreError)
    expect(() => store.hasDailyQuota()).toThrow(SkillSuggestionStoreError)

    expect(lstatSync(paths.statePath).isSymbolicLink()).toBe(true)
    expect(readFileSync(realTarget, 'utf8')).toBe(targetBefore)
  })

  test('items 目录或 skill-suggestions 目录为符号链接时拒绝读写且不清空外部目录', async () => {
    if (process.platform === 'win32') return // Windows 无特权符号链接;对照 index.spec 既有守卫先例。
    const home = makeHome()
    const externalDir = join(makeHome(), 'external-items')
    mkdirSync(externalDir, { recursive: true })
    const rec = makeRecord()
    writeFileSync(join(externalDir, `${rec.suggestionId}.json`), JSON.stringify(rec))

    const store = makeStore(home)
    await store.putProposal(rec)
    const paths = storePaths(home)
    rmSync(paths.itemsDir, { recursive: true, force: true })
    symlinkSync(externalDir, paths.itemsDir)

    await expect(store.listPending()).rejects.toBeInstanceOf(SkillSuggestionStoreError)
    await expect(store.clearPending()).rejects.toBeInstanceOf(SkillSuggestionStoreError)
    await expect(store.putProposal(makeRecord())).rejects.toBeInstanceOf(SkillSuggestionStoreError)
    expect(readdirSync(externalDir)).toEqual([`${rec.suggestionId}.json`])
  })
})

describe('3. listPending 纯只读与幽灵卡对账 / 队列上限', () => {
  test('空 profile 上 listPending 与 readEligibilitySnapshot 纯只读,不创建任何目录或文件', async () => {
    const home = makeHome()
    const store = makeStore(home)
    const listed = await store.listPending()
    expect(listed.items).toEqual([])
    expect(listed.suppressedCount).toBe(0)
    expect(listed.stateCorrupt).toBeUndefined()

    const snap = await store.readEligibilitySnapshot()
    expect(snap).toEqual({
      pendingCount: 0,
      pendingFingerprints: new Set(),
      cooldowns: {},
      suppressed: new Set(),
    })
    expect(existsSync(storePaths(home).storeDir)).toBe(false)
  })

  test('listPending 隐藏过期(>30天)候选但绝不删盘;只有 purgeExpiredItems 物理删除', async () => {
    const home = makeHome()
    const store = makeStore(home)
    const oldRecord = makeRecord()
    await store.putProposal(oldRecord)
    const paths = storePaths(home)
    const oldPath = paths.itemPath(oldRecord.suggestionId)
    const bytesBefore = readFileSync(oldPath, 'utf8')
    const statBefore = statSync(oldPath)

    clockNow += ITEM_TTL_MS + 60_000
    const freshRecord = makeRecord()
    await store.putProposal(freshRecord)

    const listed = await store.listPending()
    expect(listed.items.map((item) => item.suggestionId)).toEqual([freshRecord.suggestionId])

    // 过期文件仍存在,内容与 mtime 未变。
    expect(existsSync(oldPath)).toBe(true)
    expect(readFileSync(oldPath, 'utf8')).toBe(bytesBefore)
    expect(statSync(oldPath).mtimeMs).toBe(statBefore.mtimeMs)
    expect(readdirSync(paths.itemsDir)).toHaveLength(2)

    // readEligibilitySnapshot 同样复用纯只读过期过滤与幽灵卡对账,不删过期文件。
    const snap = await store.readEligibilitySnapshot()
    expect(snap.pendingCount).toBe(1)
    expect(snap.pendingFingerprints).toEqual(new Set([freshRecord.patternFingerprint]))
    expect(existsSync(oldPath)).toBe(true)

    const purged = await store.purgeExpiredItems()
    expect(purged).toBe(1)
    expect(existsSync(oldPath)).toBe(false)
    expect(existsSync(paths.itemPath(freshRecord.suggestionId))).toBe(true)
  })

  test('skill-local-state.json 已有同 discoverySuggestionId 时 listPending/readEligibilitySnapshot 隐藏幽灵卡且不删暂存', async () => {
    const home = makeHome()
    const store = makeStore(home)
    const ghost = makeRecord({}, { name: 'discovery-ghost-a' })
    const alive = makeRecord({}, { name: 'discovery-alive-b' })
    await store.putProposal(ghost)
    await store.putProposal(alive)

    // 正式落盘但不清理暂存(模拟 accept 落盘后、deleteSuggestion 前崩溃残留)。
    const committed = await createSkillFromSuggestion(
      home,
      { name: 'discovery-ghost-a', description: ghost.proposal.description, content: ghost.proposal.body },
      ghost.suggestionId,
    )
    expect(committed).toEqual({ ok: true, name: 'discovery-ghost-a', alreadyCommitted: false })

    // 再加一条仅在 skill-local-state.json 有 discoverySuggestionId 的暂存卡。
    const ghostNoDir = makeRecord({}, { name: 'discovery-ghost-c' })
    await store.putProposal(ghostNoDir)
    writeSkillLocalEntry(home, 'discovery-unrelated-name', {
      origin: { kind: 'created' },
      contentDigest: 'sha256:abc',
      discoverySuggestionId: ghostNoDir.suggestionId,
    })

    const listed = await store.listPending()
    expect(listed.items.map((item) => item.suggestionId)).toEqual([alive.suggestionId])
    expect(listed.items[0]).toMatchObject({
      suggestionId: alive.suggestionId,
      patternFingerprint: alive.patternFingerprint,
      proposal: alive.proposal,
    })

    // 纯只读:暂存残留文件仍在磁盘。
    const paths = storePaths(home)
    expect(existsSync(paths.itemPath(ghost.suggestionId))).toBe(true)
    expect(existsSync(paths.itemPath(ghostNoDir.suggestionId))).toBe(true)

    const snap = await store.readEligibilitySnapshot()
    expect(snap.pendingCount).toBe(1)
    expect(snap.pendingFingerprints).toEqual(new Set([alive.patternFingerprint]))

    // 显式 deleteSuggestion 才清理残余暂存文件。
    await store.deleteSuggestion(ghost.suggestionId)
    expect(existsSync(paths.itemPath(ghost.suggestionId))).toBe(false)
  })

  test('putProposal 队列上限 10 条;过期与幽灵卡不占名额', async () => {
    const home = makeHome()
    const store = makeStore(home)
    const records = Array.from({ length: 10 }, (_, index) =>
      makeRecord({}, { name: `discovery-cap-${index}` }),
    )
    for (const rec of records) await store.putProposal(rec)
    expect((await store.listPending()).items).toHaveLength(10)

    await expect(store.putProposal(makeRecord())).rejects.toMatchObject({
      name: 'SkillSuggestionStoreError',
      code: 'queue-full',
    })
    expect((await store.listPending()).items).toHaveLength(10)

    // 幂等覆盖同一 suggestionId 不受上限阻塞。
    await store.putProposal({ ...records[0]!, summarySteps: ['更新步骤1', '更新步骤2', '更新步骤3'] })
    expect((await store.listPending()).items).toHaveLength(10)

    // 过期 10 条后磁盘文件仍在,但不再占用名额。
    clockNow += ITEM_TTL_MS + 1000
    const afterExpiry = makeRecord({}, { name: 'discovery-after-expiry' })
    await store.putProposal(afterExpiry)
    expect((await store.listPending()).items.map((item) => item.suggestionId)).toEqual([
      afterExpiry.suggestionId,
    ])
    expect(readdirSync(storePaths(home).itemsDir)).toHaveLength(11)
  })
})

describe('4. state.json 损坏 Fail-Closed 与恢复', () => {
  test('非法 JSON 时 listPending/readEligibilitySnapshot 返回 stateCorrupt 不抛错不写盘,putProposal fail-closed,resetFilters 恢复', async () => {
    const home = makeHome()
    const store = makeStore(home)
    const r1 = makeRecord({}, { name: 'discovery-keep-1' })
    const r2 = makeRecord({}, { name: 'discovery-keep-2' })
    const r3 = makeRecord({}, { name: 'discovery-suppressed-3' })
    await store.putProposal(r1)
    await store.putProposal(r2)
    await store.putProposal(r3)
    expect(await store.suppressSuggestion(r3.suggestionId)).toEqual({
      removed: true,
      suppressedCount: 1,
    })
    expect((await store.listPending()).suppressedCount).toBe(1)

    const paths = storePaths(home)
    const corruptRaw = '{"schemaVersion":1,"cooldowns": broken-json'
    writeFileSync(paths.statePath, corruptRaw, { mode: 0o600 })
    const mtimeBefore = statSync(paths.statePath).mtimeMs

    const listed = await store.listPending()
    expect(typeof listed.stateCorrupt).toBe('string')
    expect(listed.stateCorrupt!.length).toBeGreaterThan(0)
    expect(listed.items.map((item) => item.suggestionId).sort()).toEqual(
      [r1.suggestionId, r2.suggestionId].sort(),
    )
    expect(listed.suppressedCount).toBe(0)

    const blockedCandidate = makeRecord({}, { name: 'discovery-blocked' })
    await expect(store.putProposal(blockedCandidate)).rejects.toMatchObject({
      name: 'SkillSuggestionStoreError',
      code: 'state-corrupt',
    })
    expect(existsSync(paths.itemPath(blockedCandidate.suggestionId))).toBe(false)

    // 其它会改写 state.json 的过滤写同样 fail-closed,不得静默重置损坏过滤表。
    await expect(store.dismissSuggestion(r1.suggestionId)).rejects.toMatchObject({ code: 'state-corrupt' })
    await expect(store.suppressSuggestion(r1.suggestionId)).rejects.toMatchObject({ code: 'state-corrupt' })
    await expect(store.recordModelSkip('fp-blocked', clockNow)).rejects.toMatchObject({ code: 'state-corrupt' })

    const snap = await store.readEligibilitySnapshot()
    expect(typeof snap.stateCorrupt).toBe('string')
    expect(snap.stateCorrupt!.length).toBeGreaterThan(0)
    expect(snap.cooldowns).toEqual({})
    expect(snap.suppressed).toEqual(new Set())
    expect(snap.pendingCount).toBe(2)
    expect(snap.pendingFingerprints).toEqual(new Set([r1.patternFingerprint, r2.patternFingerprint]))

    // 全程零写盘:损坏 state.json 原字节与 mtime 未变。
    expect(readFileSync(paths.statePath, 'utf8')).toBe(corruptRaw)
    expect(statSync(paths.statePath).mtimeMs).toBe(mtimeBefore)

    // resetFilters 显式重建干净 state.json。
    expect(await store.resetFilters()).toBe(true)
    const after = await store.readEligibilitySnapshot()
    expect(after.stateCorrupt).toBeUndefined()
    expect(after.cooldowns).toEqual({})
    expect(after.suppressed.size).toBe(0)
    expect(await store.resetFilters()).toBe(false)

    // 恢复正常后可再次写入新候选与冷却。
    await store.putProposal(blockedCandidate)
    expect((await store.listPending()).items).toHaveLength(3)
  })

  test('合法 JSON 但 schema 非法判为 stateCorrupt;正常 resetFilters 保留日配额,损坏时重建干净 state.json', async () => {
    const home = makeHome()
    const store = makeStore(home)
    for (let i = 0; i < 5; i += 1) await store.consumeDailyQuota()
    await store.recordModelSkip('fp-normal-cooldown', clockNow)
    expect(store.hasDailyQuota()).toBe(false)
    const stateFileBefore = JSON.parse(readFileSync(storePaths(home).statePath, 'utf8')) as {
      dailyQuotaDate: string
      dailyRunsUsed: number
    }
    expect(stateFileBefore.dailyRunsUsed).toBe(5)

    // 正常(未损坏)resetFilters:清冷却/抑制,但不重置日配额计数(recoveredFromCorrupt=false)。
    expect(await store.resetFilters()).toBe(false)
    expect(store.hasDailyQuota()).toBe(false)
    const afterNormalReset = await store.readEligibilitySnapshot()
    expect(afterNormalReset.cooldowns).toEqual({})
    expect(afterNormalReset.suppressed.size).toBe(0)
    expect(afterNormalReset.stateCorrupt).toBeUndefined()

    // 损坏后:hasDailyQuota fail-closed 为 false;resetFilters 重建干净默认 state.json 并返回 recoveredFromCorrupt=true。
    writeFileSync(storePaths(home).statePath, JSON.stringify({ schemaVersion: 1, cooldowns: 'bad' }), 'utf8')
    const snap = await store.readEligibilitySnapshot()
    expect(typeof snap.stateCorrupt).toBe('string')
    expect(store.hasDailyQuota()).toBe(false)

    expect(await store.resetFilters()).toBe(true)
    const recovered = await store.readEligibilitySnapshot()
    expect(recovered.stateCorrupt).toBeUndefined()
    expect(recovered.cooldowns).toEqual({})
    const cleanFile = JSON.parse(readFileSync(storePaths(home).statePath, 'utf8')) as {
      schemaVersion: number
      suppressedFingerprints: string[]
      dailyRunsUsed: number
    }
    expect(cleanFile).toEqual({
      schemaVersion: 1,
      cooldowns: {},
      suppressedFingerprints: [],
      dailyQuotaDate: '',
      dailyRunsUsed: 0,
    })

    writeFileSync(
      storePaths(home).statePath,
      JSON.stringify({ schemaVersion: 2, cooldowns: {}, suppressedFingerprints: [], dailyQuotaDate: '', dailyRunsUsed: 0 }),
      'utf8',
    )
    expect(typeof (await store.listPending()).stateCorrupt).toBe('string')
  })
})

describe('5. 配额与冷却持久化 / clearPending 隔离 / removeSession 级联', () => {
  test('日配额满 5 次拒绝,跨 store 实例持久,次日归零', async () => {
    const home = makeHome()
    const store = makeStore(home)
    expect(store.hasDailyQuota()).toBe(true)
    expect(store.hasDailyQuota(clockNow)).toBe(true)

    for (let i = 0; i < 5; i += 1) {
      await store.consumeDailyQuota()
      expect(store.hasDailyQuota()).toBe(i < 4)
    }
    expect(store.hasDailyQuota(clockNow)).toBe(false)
    await expect(store.consumeDailyQuota(clockNow)).rejects.toBeInstanceOf(SkillSuggestionStoreError)
    expect(store.hasDailyQuota()).toBe(false)

    // 跨重启(新实例重新读盘)仍拒绝第 6 次。
    const restarted = makeStore(home)
    expect(restarted.hasDailyQuota()).toBe(false)
    expect(restarted.hasDailyQuota(clockNow)).toBe(false)

    // 次日(本地日期 YYYY-MM-DD 变更)归零恢复。
    clockNow += DAY_MS
    expect(restarted.hasDailyQuota()).toBe(true)
    expect(store.hasDailyQuota(clockNow)).toBe(true)
    await restarted.consumeDailyQuota(clockNow)
    expect(store.hasDailyQuota(clockNow)).toBe(true)
  })

  test('并发 consumeDailyQuota 不会突破单日 5 次硬上限', async () => {
    const home = makeHome()
    const store = makeStore(home)
    const results = await Promise.allSettled(
      Array.from({ length: 12 }, () => store.consumeDailyQuota(clockNow)),
    )
    const fulfilled = results.filter((r) => r.status === 'fulfilled').length
    const rejected = results.filter((r) => r.status === 'rejected').length
    expect(fulfilled).toBe(5)
    expect(rejected).toBe(7)
    expect(store.hasDailyQuota(clockNow)).toBe(false)
    const persisted = JSON.parse(readFileSync(storePaths(home).statePath, 'utf8')) as { dailyRunsUsed: number }
    expect(persisted.dailyRunsUsed).toBe(5)
  })

  test('K3-M2 consumeDailyQuota 锁内门控与 refundDailyQuota 幂等边界', async () => {
    const home = makeHome()
    const store = makeStore(home)

    // 锁内 shouldCommit 返回 false：不写盘、返回 false。
    expect(await store.consumeDailyQuota(clockNow, () => false)).toBe(false)
    expect(existsSync(storePaths(home).statePath)).toBe(false)

    // 0 配额时退款返回 false，不产生负数。
    expect(await store.refundDailyQuota(clockNow)).toBe(false)

    // 正常扣减后同日退款减 1。
    expect(await store.consumeDailyQuota(clockNow, () => true)).toBe(true)
    expect(
      (JSON.parse(readFileSync(storePaths(home).statePath, 'utf8')) as { dailyRunsUsed: number }).dailyRunsUsed,
    ).toBe(1)
    expect(await store.refundDailyQuota(clockNow)).toBe(true)
    expect(
      (JSON.parse(readFileSync(storePaths(home).statePath, 'utf8')) as { dailyRunsUsed: number }).dailyRunsUsed,
    ).toBe(0)
    expect(await store.refundDailyQuota(clockNow)).toBe(false)

    // 跨日退款绝不误减前一天的计数。
    expect(await store.consumeDailyQuota(clockNow)).toBe(true)
    expect(await store.refundDailyQuota(clockNow + DAY_MS)).toBe(false)
    expect(
      (JSON.parse(readFileSync(storePaths(home).statePath, 'utf8')) as { dailyRunsUsed: number }).dailyRunsUsed,
    ).toBe(1)
  })

  test('dismiss 14 天冷却、模型 skip 7 天冷却、suppress 永久抑制均持久化且按 patternFingerprint 键控', async () => {
    const home = makeHome()
    const store = makeStore(home)
    const dismissed = makeRecord()
    const skipped = makeRecord()
    const suppressed = makeRecord()
    const otherPending = makeRecord()
    await store.putProposal(dismissed)
    await store.putProposal(skipped)
    await store.putProposal(suppressed)
    await store.putProposal(otherPending)

    expect(await store.dismissSuggestion(dismissed.suggestionId)).toBe(true)
    await store.recordModelSkip(skipped.patternFingerprint, clockNow)
    const sup = await store.suppressSuggestion(suppressed.suggestionId)
    expect(sup).toEqual({ removed: true, suppressedCount: 1 })

    const paths = storePaths(home)
    expect(existsSync(paths.itemPath(dismissed.suggestionId))).toBe(false)
    expect(existsSync(paths.itemPath(skipped.suggestionId))).toBe(true) // recordModelSkip 只写冷却,由后续逻辑决定卡片
    expect(existsSync(paths.itemPath(suppressed.suggestionId))).toBe(false)

    // 跨实例读回快照验证冷却键为 patternFingerprint(clusterId)。
    const restarted = makeStore(home)
    const snap = await restarted.readEligibilitySnapshot()
    expect(snap.cooldowns[dismissed.patternFingerprint]).toBe(clockNow + DISMISS_COOLDOWN_MS)
    expect(snap.cooldowns[skipped.patternFingerprint]).toBe(clockNow + SKIP_COOLDOWN_MS)
    expect(snap.cooldowns[dismissed.suggestionId]).toBeUndefined()
    expect(snap.suppressed).toEqual(new Set([suppressed.patternFingerprint]))

    // 未命中 suggestionId 时 dismiss/suppress 幂等返回 removed=false,不写幽灵冷却。
    const missingId = randomUUID()
    expect(await restarted.dismissSuggestion(missingId)).toBe(false)
    expect(await restarted.suppressSuggestion(missingId)).toEqual({
      removed: false,
      suppressedCount: 1,
    })
    const snapAfterMissing = await restarted.readEligibilitySnapshot()
    expect(snapAfterMissing.cooldowns).toEqual(snap.cooldowns)
    expect(snapAfterMissing.suppressed.size).toBe(1)

    // 不同 suggestionId 但同指纹重复 suppress 不重复计数。
    const sameFp = makeRecord({ patternFingerprint: suppressed.patternFingerprint })
    await restarted.putProposal(sameFp)
    expect(await restarted.suppressSuggestion(sameFp.suggestionId)).toEqual({
      removed: true,
      suppressedCount: 1,
    })
    expect(otherPending.suggestionId).toBeTruthy()
  })

  test('clearPending 只清空暂存 items,不写冷却/抑制,绝不触碰正式 skills/ 与本地状态', async () => {
    const home = makeHome()
    const store = makeStore(home)
    const keep = await createSkill(home, {
      name: 'formal-keep-skill',
      description: '正式技能保留',
      content: '正式正文不可动',
    })
    expect(keep.ok).toBe(true)
    setUserSkillToggle(home, 'formal-keep-skill', true)

    const d1 = makeRecord({}, { name: 'discovery-clear-1' })
    const d2 = makeRecord({}, { name: 'discovery-clear-2' })
    await store.putProposal(d1)
    await store.putProposal(d2)
    await store.recordModelSkip('fp-existing-cooldown', clockNow)
    await store.dismissSuggestion(d1.suggestionId)
    await store.putProposal(d1) // 再放回一条 pending,队列现有 d1、d2

    const statePath = storePaths(home).statePath
    const stateBefore = readFileSync(statePath, 'utf8')
    const localStatePath = skillLocalStatePath(home)
    const localStateBefore = readFileSync(localStatePath, 'utf8')
    const togglesPath = join(home, 'user-skill-toggles.json')
    const togglesBefore = readFileSync(togglesPath, 'utf8')
    const skillMdPath = join(home, 'skills', 'formal-keep-skill', 'SKILL.md')
    const skillMdBefore = readFileSync(skillMdPath, 'utf8')

    const cleared = await store.clearPending()
    expect(cleared).toBe(2)
    expect(readdirSync(storePaths(home).itemsDir)).toEqual([])
    expect((await store.listPending()).items).toEqual([])

    // state.json(含冷却与抑制)字节级未变。
    expect(readFileSync(statePath, 'utf8')).toBe(stateBefore)
    // 正式技能库三处零触碰。
    expect(readFileSync(localStatePath, 'utf8')).toBe(localStateBefore)
    expect(readFileSync(togglesPath, 'utf8')).toBe(togglesBefore)
    expect(readFileSync(skillMdPath, 'utf8')).toBe(skillMdBefore)
    const userSkills = await listUserSkills(home)
    expect(userSkills).toHaveLength(1)
    expect(userSkills[0]).toMatchObject({ name: 'formal-keep-skill', enabled: true })

    expect(await store.clearPending()).toBe(0)
  })

  test('deleteSuggestion 对 ENOENT 幂等 no-op(含重复删除与从未存在的合法 UUID),不写 state.json', async () => {
    const home = makeHome()
    const store = makeStore(home)
    const rec = makeRecord()
    await store.putProposal(rec)

    const neverExisted = randomUUID()
    await expect(store.deleteSuggestion(neverExisted)).resolves.toBeUndefined()
    expect(existsSync(storePaths(home).statePath)).toBe(false)

    await expect(store.deleteSuggestion(rec.suggestionId)).resolves.toBeUndefined()
    await expect(store.deleteSuggestion(rec.suggestionId)).resolves.toBeUndefined()
    expect(existsSync(storePaths(home).itemPath(rec.suggestionId))).toBe(false)
    expect(existsSync(storePaths(home).statePath)).toBe(false)
  })

  test('reconcileSessionRemoval 级联撤销引用已删主/子会话的 pending 候选且不写冷却', async () => {
    const home = makeHome()
    const store = makeStore(home)
    const byRoot = makeRecord({ sourceSessionId: 'sess-del', contributingSessionIds: ['sess-del', 'sess-keep'] })
    const byChild = makeRecord({ sourceSessionId: 'sess-keep', contributingSessionIds: ['sess-keep', 'child-del'] })
    const unaffected = makeRecord({ sourceSessionId: 'sess-keep', contributingSessionIds: ['sess-keep'] })
    await store.putProposal(byRoot)
    await store.putProposal(byChild)
    await store.putProposal(unaffected)

    expect(await store.reconcileSessionRemoval('sess-del')).toBe(1)
    expect(await store.reconcileSessionRemoval('child-del')).toBe(1)
    expect(await store.reconcileSessionRemoval('never-existed')).toBe(0)

    const listed = await store.listPending()
    expect(listed.items.map((item) => item.suggestionId)).toEqual([unaffected.suggestionId])
    const snap = await store.readEligibilitySnapshot()
    expect(snap.cooldowns).toEqual({})
    expect(snap.suppressed.size).toBe(0)
  })
})

describe('6. validateEntry、createSkillFromSuggestion 幂等与 10 处调用点审计', () => {
  test('validateEntry 保留合法 UUIDv4 discoverySuggestionId,拒绝非 UUIDv4 与 creation* 混写', () => {
    const home = makeHome()
    const sid = randomUUID()
    const base = { origin: { kind: 'created' }, contentDigest: 'sha256:ok' }

    writeLocalStateRaw(home, { 'skill-a': { ...base, discoverySuggestionId: sid } })
    expect(readSkillLocalState(home).skills['skill-a']?.discoverySuggestionId).toBe(sid)

    writeLocalStateRaw(home, { 'skill-b': { ...base, discoverySuggestionId: 'not-uuid' } })
    expect(() => readSkillLocalState(home)).toThrow(CorruptSkillLocalStateError)

    writeLocalStateRaw(home, {
      'skill-c': { ...base, discoverySuggestionId: '123e4567-e89b-12d3-a456-426614174000' },
    })
    expect(() => readSkillLocalState(home)).toThrow(CorruptSkillLocalStateError)

    writeLocalStateRaw(home, {
      'skill-d': {
        ...base,
        discoverySuggestionId: sid,
        creationDraftId: 'draft-1',
        creationSessionId: 'session-1',
      },
    })
    expect(() => readSkillLocalState(home)).toThrow(CorruptSkillLocalStateError)
    expect(() => readSkillLocalState(home)).toThrow(/互斥/)

    writeLocalStateRaw(home, {
      'skill-e': { ...base, discoverySuggestionId: sid, creationDraftId: 'draft-only' },
    })
    expect(() => readSkillLocalState(home)).toThrow(CorruptSkillLocalStateError)

    // 既有 draft 双键不受影响。
    writeLocalStateRaw(home, {
      'skill-f': { ...base, creationDraftId: 'draft-1', creationSessionId: 'session-1' },
    })
    expect(readSkillLocalState(home).skills['skill-f']?.creationDraftId).toBe('draft-1')
  })

  test('createSkillFromSuggestion 只写单个 SKILL.md、origin=created、写入 discoverySuggestionId 并清除陈旧 true toggle', async () => {
    const home = makeHome()
    const sid = randomUUID()
    const input = {
      name: 'discovery-fresh',
      description: '  建议技能描述  ',
      whenToUse: '触发场景',
      content: '## 步骤\n\n执行整理。',
    }

    // 预置带外遗留的同名 enabled=true 键 + 一个其它技能的正常 true 键。
    setUserSkillToggle(home, 'discovery-fresh', true)
    setUserSkillToggle(home, 'unrelated-skill', true)

    const result = await createSkillFromSuggestion(home, input, sid)
    expect(result).toEqual({ ok: true, name: 'discovery-fresh', alreadyCommitted: false })

    const skillDir = join(home, 'skills', 'discovery-fresh')
    expect(readdirSync(skillDir)).toEqual(['SKILL.md'])
    const parsed = parseSkillMarkdown(readFileSync(join(skillDir, 'SKILL.md'), 'utf8'))
    expect(parsed.name).toBe('discovery-fresh')
    expect(parsed.description).toBe('建议技能描述')
    expect(parsed.whenToUse).toBe('触发场景')
    expect(parsed.content).toContain('执行整理。')

    const entry = readSkillLocalState(home).skills['discovery-fresh']
    expect(entry?.origin).toEqual({ kind: 'created' })
    expect(entry?.discoverySuggestionId).toBe(sid)
    expect(entry?.creationDraftId).toBeUndefined()
    expect(entry?.creationSessionId).toBeUndefined()

    // 默认未启用:陈旧 true 键已清除,其它技能 toggle 不受影响。
    expect(readUserSkillToggles(home)['discovery-fresh']).toBeUndefined()
    expect(readUserSkillToggles(home)['unrelated-skill']).toBe(true)
    expect((await listUserSkills(home)).find((s) => s.name === 'discovery-fresh')?.enabled).toBe(false)
  })

  test('createSkillFromSuggestion 顺序/并发重放幂等,不覆盖正文或撤销后续手动启用', async () => {
    const home = makeHome()
    const sid = randomUUID()
    const input = { name: 'discovery-idem', description: '幂等测试', content: '原始正文' }

    const first = await createSkillFromSuggestion(home, input, sid)
    expect(first).toEqual({ ok: true, name: 'discovery-idem', alreadyCommitted: false })

    setUserSkillToggle(home, 'discovery-idem', true)
    const skillMdPath = join(home, 'skills', 'discovery-idem', 'SKILL.md')
    const bodyAfterCreate = readFileSync(skillMdPath, 'utf8')

    const replay = await createSkillFromSuggestion(
      home,
      { name: 'discovery-idem', description: '重放改名描述', content: '重放不得覆盖的正文' },
      sid,
    )
    expect(replay).toEqual({ ok: true, name: 'discovery-idem', alreadyCommitted: true })
    expect(readFileSync(skillMdPath, 'utf8')).toBe(bodyAfterCreate)
    expect(readUserSkillToggles(home)['discovery-idem']).toBe(true)

    // 并发重放(新 store/profile 下并发提交同一 suggestionId)。
    const concurrentHome = makeHome()
    const concurrentSid = randomUUID()
    const concurrentInput = { name: 'discovery-concurrent', description: '并发幂等', content: '并发正文' }
    const settled = await Promise.all(
      Array.from({ length: 8 }, () =>
        createSkillFromSuggestion(concurrentHome, concurrentInput, concurrentSid),
      ),
    )
    expect(settled.every((item) => item.ok)).toBe(true)
    const freshCount = settled.filter((item) => item.ok && !item.alreadyCommitted).length
    const replayCount = settled.filter((item) => item.ok && item.alreadyCommitted).length
    expect(freshCount).toBe(1)
    expect(replayCount).toBe(7)
    expect((await listUserSkills(concurrentHome)).map((s) => s.name)).toEqual(['discovery-concurrent'])
  })

  test('状态键仍在但技能目录被带外删除时返回 fieldErrors 且不 phantom 成功、不重建目录', async () => {
    const home = makeHome()
    const sid = randomUUID()
    const input = { name: 'discovery-vanished', description: '会被带外删除', content: '正文' }
    expect(await createSkillFromSuggestion(home, input, sid)).toMatchObject({ ok: true })
    expect(await findSkillBySuggestionId(home, sid)).toEqual({ kind: 'committed', name: 'discovery-vanished' })

    rmSync(join(home, 'skills', 'discovery-vanished'), { recursive: true, force: true })
    expect(await findSkillBySuggestionId(home, sid)).toEqual({
      kind: 'missing-dir',
      name: 'discovery-vanished',
    })

    const replay = await createSkillFromSuggestion(home, input, sid)
    expect(replay.ok).toBe(false)
    if (!replay.ok) {
      expect(replay.fieldErrors.length).toBeGreaterThan(0)
    }
    expect(existsSync(join(home, 'skills', 'discovery-vanished'))).toBe(false)

    // 状态键被清理后 findSkillBySuggestionId 回到 none。
    removeSkillLocalEntry(home, 'discovery-vanished')
    expect(await findSkillBySuggestionId(home, sid)).toEqual({ kind: 'none' })
  })

  test('createSkillFromSuggestion 复用 validateSkillFields 拒绝非法字段与重名且不污染既有条目', async () => {
    const home = makeHome()
    const existing = await createSkill(home, { name: 'existing-skill', description: '既有', content: '旧正文' })
    expect(existing.ok).toBe(true)

    const takenAttempt = await createSkillFromSuggestion(
      home,
      { name: 'existing-skill', description: '抢占重名', content: '新正文' },
      randomUUID(),
    )
    expect(takenAttempt.ok).toBe(false)
    if (!takenAttempt.ok) expect(takenAttempt.fieldErrors.map((e) => e.field)).toContain('name')
    expect(readFileSync(join(home, 'skills', 'existing-skill', 'SKILL.md'), 'utf8')).toContain('旧正文')
    expect(readSkillLocalState(home).skills['existing-skill']?.discoverySuggestionId).toBeUndefined()

    const badName = await createSkillFromSuggestion(
      home,
      { name: 'Invalid_Name', description: '非法名', content: '正文' },
      randomUUID(),
    )
    expect(badName.ok).toBe(false)
    const emptyBody = await createSkillFromSuggestion(
      home,
      { name: 'valid-name', description: '合法名', content: '   ' },
      randomUUID(),
    )
    expect(emptyBody.ok).toBe(false)
    expect(readSkillLocalState(home).skills['valid-name']).toBeUndefined()
  })

  test('updateSkill 保留 discoverySuggestionId', async () => {
    const home = makeHome()
    const sid = randomUUID()
    await createSkillFromSuggestion(
      home,
      { name: 'discovery-updated', description: '初版描述', content: '初版正文' },
      sid,
    )
    const updated = await updateSkill(home, 'discovery-updated', {
      description: '修改后描述',
      content: '修改后正文',
    })
    expect(updated.ok).toBe(true)
    const entry = readSkillLocalState(home).skills['discovery-updated']
    expect(entry?.discoverySuggestionId).toBe(sid)
    expect(entry?.origin).toEqual({ kind: 'created' })
    expect(await findSkillBySuggestionId(home, sid)).toEqual({ kind: 'committed', name: 'discovery-updated' })
  })

  test('skill-catalog-upload 带外编辑采纳(:89)与发布回写(:140)均保留 discoverySuggestionId', async () => {
    const home = makeHome()
    const sid = randomUUID()
    const name = 'discovery-upload-preserve'
    await createSkillFromSuggestion(
      home,
      { name, description: '上传保留测试', content: '初版正文' },
      sid,
    )
    await bootCatalogServer()

    // 第一次上传:无带外编辑,只走 :140 发布回写。
    const first = await uploadLocalSkill(home, name)
    expect(first.skill.publishedRevision).toBe(1)
    expect(readSkillLocalState(home).skills[name]?.discoverySuggestionId).toBe(sid)

    // 模拟带外编辑:磁盘摘要与记录不一致,第二次上传先走 :89 采纳再 :140 回写。
    writeFileSync(
      join(home, 'skills', name, 'SKILL.md'),
      `---\nname: ${name}\ndescription: 上传保留测试-带外更新\n---\n\n带外修改后的正文\n`,
      'utf8',
    )

    const second = await uploadLocalSkill(home, name)
    expect(second.skill.publishedRevision).toBe(2)
    expect(second.skill.contentDigest).not.toBe(first.skill.contentDigest)
    const after = readSkillLocalState(home).skills[name]
    expect(after?.discoverySuggestionId).toBe(sid)
    expect(after?.publishedRevision).toBe(2)
    expect(after?.publishedDigest).toBe(after?.contentDigest)
  })

  test('duplicateLocalSkill 清除 discoverySuggestionId;importSkill 不覆盖既有 created 条目', async () => {
    const home = makeHome()
    const sid = randomUUID()
    await createSkillFromSuggestion(
      home,
      { name: 'discovery-source', description: '源技能', content: '源正文' },
      sid,
    )

    const copy = await duplicateLocalSkill(home, 'discovery-source', 'discovery-copy')
    expect(copy.name).toBe('discovery-copy')
    expect(copy.enabled).toBe(false)
    const copyEntry = readSkillLocalState(home).skills['discovery-copy']
    expect(copyEntry?.discoverySuggestionId).toBeUndefined()
    expect(copyEntry?.creationDraftId).toBeUndefined()
    // 原技能幂等键不受影响。
    expect(readSkillLocalState(home).skills['discovery-source']?.discoverySuggestionId).toBe(sid)
    expect(await findSkillBySuggestionId(home, sid)).toEqual({ kind: 'committed', name: 'discovery-source' })

    // importSkill 试图导入同名条目时被 takenNames 拒绝,不覆盖 created 条目。
    const externalDir = join(makeHome(), 'external-import')
    mkdirSync(externalDir, { recursive: true })
    writeFileSync(
      join(externalDir, 'discovery-source.md'),
      '---\nname: discovery-source\ndescription: 外部同名导入\n---\n\n外部正文\n',
      'utf8',
    )
    const imported = await importSkill(home, { path: externalDir })
    expect(imported.ok).toBe(false)
    expect(readSkillLocalState(home).skills['discovery-source']?.discoverySuggestionId).toBe(sid)
    expect(readFileSync(join(home, 'skills', 'discovery-source', 'SKILL.md'), 'utf8')).toContain('源正文')
  })

  test('downloadSkillToMine 对 origin.kind=created 判 conflict 阻断,skill-center-migration 不覆盖既有 created 条目', async () => {
    const home = makeHome()
    const bundled = listBundledSkills().find(
      (skill) => !SYSTEM_SKILLS.has(skill.name) && !INTERNAL_BUNDLED_SKILLS.has(skill.name),
    )
    expect(bundled).toBeDefined()
    const bundledName = bundled!.name

    const sid = randomUUID()
    await createSkillFromSuggestion(
      home,
      { name: bundledName, description: '本地创建同名副本', content: '本地自定义正文' },
      sid,
    )
    const skillMdBefore = readFileSync(join(home, 'skills', bundledName, 'SKILL.md'), 'utf8')

    await expect(
      downloadSkillToMine(home, { source: 'bundled', name: bundledName }),
    ).rejects.toMatchObject({ code: 'local-skill-conflict' })
    expect(readFileSync(join(home, 'skills', bundledName, 'SKILL.md'), 'utf8')).toBe(skillMdBefore)
    expect(readSkillLocalState(home).skills[bundledName]?.discoverySuggestionId).toBe(sid)

    // 未写 migration 标记时 ensureSkillCenterMigration 也不会覆盖已有 labeled(含 discoverySuggestionId)的 created 条目。
    await ensureSkillCenterMigration(home)
    expect(readSkillLocalState(home).skills[bundledName]?.discoverySuggestionId).toBe(sid)
    expect(readSkillLocalState(home).migration?.version).toBe(1)
  })

  test('生产代码 writeSkillLocalEntry 恰好 10 个调用点且分布符合审计清单', () => {
    const expected: Record<string, number> = {
      'skills-host.ts': 3,
      'skill-catalog-upload.ts': 2,
      'skill-duplicate.ts': 1,
      'skill-catalog-download.ts': 1,
      'skill-center-migration.ts': 3,
    }
    let total = 0
    for (const [file, count] of Object.entries(expected)) {
      const url = new URL(`../../src/huaanwork-host/${file}`, import.meta.url)
      const source = readFileSync(url, 'utf8')
      const occurrences = source.split('writeSkillLocalEntry(').length - 1
      expect(occurrences, `${file} writeSkillLocalEntry 调用点数`).toBe(count)
      total += occurrences
    }
    expect(total).toBe(10)
  })
})

describe('校准修复回归(E4b/E11/E16/E24)', () => {
  test('E4b: recordModelSkip 的 shouldCommit 门在写锁内同步复核,false 零落盘、true 正常落 7 天冷却', async () => {
    const home = makeHome()
    const store = makeStore(home)
    const paths = storePaths(home)

    // 负向:门返回 false(模拟锁等待窗口内被抢占)→ 不写 state.json、零冷却。
    await store.recordModelSkip('fp-gated-out', undefined, () => false)
    expect(existsSync(paths.statePath)).toBe(false)
    expect((await store.readEligibilitySnapshot()).cooldowns).toEqual({})

    // 正向:门返回 true → 正常落 7 天冷却;无门(默认)同样落盘。
    await store.recordModelSkip('fp-gated-in', undefined, () => true)
    await store.recordModelSkip('fp-no-gate')
    const cooldowns = (await store.readEligibilitySnapshot()).cooldowns
    expect(cooldowns['fp-gated-in']).toBe(BASE_NOW + SKIP_COOLDOWN_MS)
    expect(cooldowns['fp-no-gate']).toBe(BASE_NOW + SKIP_COOLDOWN_MS)
    expect(cooldowns['fp-gated-out']).toBeUndefined()
  })

  test('E11: skill-local-state.json 损坏时只读路径降级为空幽灵集保住 GET /list,putProposal 仍 fail-closed', async () => {
    const home = makeHome()
    const store = makeStore(home)
    const alive = makeRecord({}, { name: 'discovery-alive-e11' })
    await store.putProposal(alive)

    // 正向对照:健康本地状态下幽灵卡被隐藏(证明降级断言非空)。
    writeLocalStateRaw(home, {
      'discovery-ghost-e11': {
        origin: { kind: 'created' },
        contentDigest: 'sha256:abc',
        discoverySuggestionId: alive.suggestionId,
      },
    })
    expect((await store.listPending()).items).toHaveLength(0)

    // 损坏本地状态:只读路径降级为空幽灵集,卡片重新可见且不抛错、不删盘。
    writeFileSync(skillLocalStatePath(home), '{这不是合法 JSON', 'utf8')
    const listed = await store.listPending()
    expect(listed.items.map((item) => item.suggestionId)).toEqual([alive.suggestionId])
    const snap = await store.readEligibilitySnapshot()
    expect(snap.pendingCount).toBe(1)
    expect(snap.pendingFingerprints).toEqual(new Set([alive.patternFingerprint]))
    expect(existsSync(storePaths(home).itemPath(alive.suggestionId))).toBe(true)

    // 写路径 fail-closed:损坏态下 putProposal 抛 CorruptSkillLocalStateError,不落新卡。
    const next = makeRecord({}, { name: 'discovery-next-e11' })
    await expect(store.putProposal(next)).rejects.toBeInstanceOf(CorruptSkillLocalStateError)
    expect(existsSync(storePaths(home).itemPath(next.suggestionId))).toBe(false)
  })

  test('E16: 过期候选按 id 寻址(read/dismiss/suppress)一律拒绝且不删盘;大写 UUIDv4 归一化后仍可寻址', async () => {
    const home = makeHome()
    const store = makeStore(home)
    const paths = storePaths(home)
    const rec = makeRecord({}, { name: 'discovery-expiry-e16' })
    await store.putProposal(rec)

    // 大写 id 归一化:未过期时 read/dismiss 均命中小写文件名。
    expect((await store.readSuggestion(rec.suggestionId.toUpperCase()))?.suggestionId).toBe(rec.suggestionId)
    const upperDismiss = makeRecord({}, { name: 'discovery-upper-e16' })
    await store.putProposal(upperDismiss)
    expect(await store.dismissSuggestion(upperDismiss.suggestionId.toUpperCase())).toBe(true)
    expect(existsSync(paths.itemPath(upperDismiss.suggestionId))).toBe(false)
    expect((await store.readEligibilitySnapshot()).cooldowns[upperDismiss.patternFingerprint]).toBe(BASE_NOW + DISMISS_COOLDOWN_MS)

    // 过期后:read undefined、dismiss false、suppress removed:false,文件保留(只有 purge 物理删)。
    clockNow += ITEM_TTL_MS + 1000
    expect(await store.readSuggestion(rec.suggestionId)).toBeUndefined()
    expect(await store.dismissSuggestion(rec.suggestionId)).toBe(false)
    expect(await store.suppressSuggestion(rec.suggestionId)).toMatchObject({ removed: false })
    expect(existsSync(paths.itemPath(rec.suggestionId))).toBe(true)
    // 过期 dismiss 不得写冷却(变异删过期门 → 落 14 天冷却 → 红)。
    expect((await store.readEligibilitySnapshot()).cooldowns[rec.patternFingerprint]).toBeUndefined()
  })

  test('E24: writeStateFile 统一裁剪已过期冷却键,未过期键原样保留', async () => {
    const home = makeHome()
    const store = makeStore(home)
    const paths = storePaths(home)
    const readCooldownKeys = (): string[] =>
      Object.keys((JSON.parse(readFileSync(paths.statePath, 'utf8')) as { cooldowns: Record<string, number> }).cooldowns).sort()

    await store.recordModelSkip('fp-old')
    clockNow += 6 * DAY_MS
    // fp-old 尚未过期(7 天冷却):此次写入必须保留它。
    await store.recordModelSkip('fp-mid')
    expect(readCooldownKeys()).toEqual(['fp-mid', 'fp-old'])

    clockNow += 2 * DAY_MS
    // fp-old 已过期、fp-mid 仍在:新写入裁掉 fp-old,保留 fp-mid 与新键。
    await store.recordModelSkip('fp-new')
    expect(readCooldownKeys()).toEqual(['fp-mid', 'fp-new'])
  })
})
