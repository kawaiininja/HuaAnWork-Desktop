#!/usr/bin/env node
/**
 * 把 agent-packages/ 下四个基金定期报告审校 MCP 包播种到指定的 creator profile。
 * 用法:
 *   node --experimental-transform-types dsh-plugin-huaanwork/scripts/fund-audit/seed-fund-audit-packages.mjs \
 *     --profile <existingProfileDir> [--sources <dir>] [--entries-dir <dir>]
 *
 * 说明：
 * - 不得复用拒绝 tools.mode="mcp" 的 scripts/seed-agent-packages.mjs。
 * - --profile 必须已存在且为目录；缺失时 fail-closed，不静默创建。
 * - 写入前完成全量预检（profile 状态无 catalog:/.signature 冲突、可选 --entries-dir 无同名
 *   legacy 条目、四包 manifest/预算/文件集与单核 Bridge 一致性）；任一检查失败即零写入退出。
 * - 警告：写入使用 replace:true 并把本地状态重置为 {enabled:true, publishStatus:'none'}；
 *   发布后不要重跑本脚本，否则会替换源并重置本地发布状态。
 * - draftId/createdAt/updatedAt 每次重新生成；仅写入 manifest 声明的运行文件集
 *   （fund-typo/RULES_SYNC.md 不会进入已播种的运行目录）。
 * - 若需直接比对源树 digest 做隔离 M2 签名验收，请继续使用 m2-sign-fund-audit-packages.mjs。
 */
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { validateAgentPackageFiles } from '@huaanwork/agent-package-format/digest'
import { parseAgentPackageManifest } from '@huaanwork/agent-package-format/manifest'

import { loadEntries } from '../../../agent-catalog-server/src/legacy.ts'
import {
  agentPackageBytes,
  agentPackageDir,
  lookupAgentPackageState,
  MAX_ENTRY_BYTES,
  MAX_PACKAGE_BYTES,
  MAX_PERSONA_BYTES,
  MAX_SKILL_BYTES,
  readAgentPackageState,
  writeAgentPackageAtomically,
  writeAgentPackageState,
} from '../../src/huaanwork-host/agent-package/store.ts'

const SCRIPT_DIR = fileURLToPath(new URL('.', import.meta.url))
const DEFAULT_SOURCES_ROOT = resolve(SCRIPT_DIR, '..', '..', 'agent-packages')
const BRIDGE_CORE_PATH = join(SCRIPT_DIR, 'bridge-core.mjs')
const SLUGS = ['fund-recon', 'fund-compliance', 'fund-typo', 'fund-reviewer']
const MAX_BRIDGE_BYTES = 25 * 1024

function usage() {
  console.error('usage: seed-fund-audit-packages.mjs --profile <existingProfileDir> [--sources <dir>] [--entries-dir <dir>]')
  process.exit(2)
}

function parseArgs(argv) {
  const options = {
    profileDir: undefined,
    sourcesRoot: DEFAULT_SOURCES_ROOT,
    entriesDir: undefined,
  }
  for (let index = 0; index < argv.length; index += 2) {
    const flag = argv[index]
    const value = argv[index + 1]
    if (!value) usage()
    if (flag === '--profile') options.profileDir = value
    else if (flag === '--sources') options.sourcesRoot = value
    else if (flag === '--entries-dir') options.entriesDir = value
    else usage()
  }
  if (options.profileDir === undefined) usage()
  return options
}

function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex')
}

function utf8Bytes(text) {
  return Buffer.byteLength(text, 'utf8')
}

function assertExistingDirectory(targetPath, label) {
  let info
  try {
    info = statSync(targetPath)
  } catch {
    throw new Error(`${label}不存在或无法访问: ${targetPath}`)
  }
  if (!info.isDirectory()) {
    throw new Error(`${label}不是目录: ${targetPath}`)
  }
}

function precheckProfileState(profileDir) {
  const state = readAgentPackageState(profileDir)
  for (const slug of SLUGS) {
    const lookup = lookupAgentPackageState(state, slug)
    const signed = existsSync(join(agentPackageDir(profileDir, slug), '.signature'))
    if (lookup.kind === 'corrupt') {
      throw new Error(`${slug} 现有状态损坏，已拒绝播种: ${lookup.reason}`)
    }
    if (lookup.kind === 'catalog' || signed) {
      throw new Error(`${slug} 在目标 profile 中已是 catalog 签名包（或存在 .signature），已拒绝以 local: 键覆盖`)
    }
  }
}

function precheckLegacyEntries(entriesDir) {
  if (entriesDir === undefined) {
    return { checked: false, conflicts: [] }
  }
  const resolvedEntriesDir = resolve(entriesDir)
  assertExistingDirectory(resolvedEntriesDir, 'legacy entries 目录')
  const slugSet = new Set(SLUGS)
  const entries = loadEntries(resolvedEntriesDir)
  const conflicts = []
  for (const entry of entries) {
    if (typeof entry.name === 'string' && slugSet.has(entry.name)) {
      conflicts.push({
        slug: entry.name,
        kind: typeof entry.kind === 'string' ? entry.kind : 'unknown',
      })
    }
  }
  if (conflicts.length > 0) {
    const summary = conflicts.map(item => `${item.slug}(kind=${item.kind})`).join(', ')
    throw new Error(`legacy entries 目录存在同名条目冲突，请先退役后再播种: ${summary}`)
  }
  return { checked: true, entriesDir: resolvedEntriesDir, conflicts: [] }
}

function readAndValidate(sourcesRoot, slug, now) {
  const dir = join(sourcesRoot, slug)
  const rawManifest = JSON.parse(readFileSync(join(dir, 'agent.json'), 'utf8'))
  const manifest = { ...rawManifest, draftId: randomUUID(), createdAt: now, updatedAt: now }
  const parsed = parseAgentPackageManifest(manifest)
  if (!parsed.ok) {
    throw new Error(`${slug} manifest 校验失败: ${JSON.stringify(parsed.fieldErrors)}`)
  }
  if (parsed.manifest.slug !== slug) {
    throw new Error(`${slug} manifest slug 不匹配: ${parsed.manifest.slug}`)
  }
  if (parsed.manifest.skill === null) {
    throw new Error(`${slug} 未声明 skill；播种源必须带 skill/SKILL.md`)
  }
  if (parsed.manifest.tools.mode !== 'mcp' || parsed.manifest.tools.mcp?.entry !== 'tools/mcp/server.mjs') {
    throw new Error(`${slug} 必须声明 tools.mode="mcp" 且入口为 tools/mcp/server.mjs`)
  }

  const persona = readFileSync(join(dir, 'persona.md'), 'utf8')
  if (!persona.trim()) {
    throw new Error(`${slug} persona.md 不能为空`)
  }
  const personaBytes = utf8Bytes(persona)
  if (personaBytes > MAX_PERSONA_BYTES) {
    throw new Error(`${slug} persona.md 超过单文件上限: ${personaBytes} > ${MAX_PERSONA_BYTES}`)
  }

  const skillMarkdown = readFileSync(join(dir, 'skill', 'SKILL.md'), 'utf8')
  if (!skillMarkdown.trim()) {
    throw new Error(`${slug} skill/SKILL.md 不能为空`)
  }
  const skillBytes = utf8Bytes(skillMarkdown)
  if (skillBytes > MAX_SKILL_BYTES) {
    throw new Error(`${slug} skill/SKILL.md 超过单文件上限: ${skillBytes} > ${MAX_SKILL_BYTES}`)
  }

  const mcpBuffer = readFileSync(join(dir, 'tools', 'mcp', 'server.mjs'))
  const mcpServer = mcpBuffer.toString('utf8')
  if (!mcpServer.trim()) {
    throw new Error(`${slug} tools/mcp/server.mjs 不能为空`)
  }
  if (mcpBuffer.byteLength >= MAX_BRIDGE_BYTES) {
    throw new Error(`${slug} tools/mcp/server.mjs 超过 Bridge 25 KiB 上限: ${mcpBuffer.byteLength} >= ${MAX_BRIDGE_BYTES}`)
  }
  if (mcpBuffer.byteLength > MAX_ENTRY_BYTES) {
    throw new Error(`${slug} tools/mcp/server.mjs 超过单文件上限: ${mcpBuffer.byteLength} > ${MAX_ENTRY_BYTES}`)
  }

  const files = {
    manifest: parsed.manifest,
    persona,
    skill: { markdown: skillMarkdown, scripts: [] },
    mcpServer,
  }
  const bytes = agentPackageBytes(files)
  if (bytes > MAX_PACKAGE_BYTES) {
    throw new Error(`${slug} 超过整包预算: ${bytes} > ${MAX_PACKAGE_BYTES}`)
  }

  validateAgentPackageFiles([
    { path: 'agent.json', data: Buffer.from(`${JSON.stringify(parsed.manifest, null, 2)}\n`, 'utf8') },
    { path: 'persona.md', data: Buffer.from(persona, 'utf8') },
    { path: 'skill/SKILL.md', data: Buffer.from(skillMarkdown, 'utf8') },
    { path: 'tools/mcp/server.mjs', data: Buffer.from(mcpServer, 'utf8') },
  ])

  return {
    files,
    bytes,
    mcpBytes: mcpBuffer.byteLength,
    mcpSha256: sha256(mcpBuffer),
  }
}

function seedOne(profileDir, slug, prefetched) {
  const { files, bytes, mcpBytes } = prefetched
  writeAgentPackageAtomically({ profileDir, ...files, replace: true })
  const state = readAgentPackageState(profileDir)
  state[`local:${slug}`] = {
    source: 'local',
    enabled: true,
    installedVersion: files.manifest.version,
    publishStatus: 'none',
  }
  writeAgentPackageState(profileDir, state)
  return {
    slug,
    version: files.manifest.version,
    bytes,
    mcpBytes,
    draftId: files.manifest.draftId,
  }
}

const options = parseArgs(process.argv.slice(2))
const profileDir = resolve(options.profileDir)
const sourcesRoot = resolve(options.sourcesRoot)
const usingDefaultSources = sourcesRoot === DEFAULT_SOURCES_ROOT

// 全部预检必须先于任何写入：任一检查失败，目标 profile 保持原状。
assertExistingDirectory(profileDir, '目标 profile 目录')
precheckProfileState(profileDir)
const entriesPrecheck = precheckLegacyEntries(options.entriesDir)

let expectedBridgeSha256
if (usingDefaultSources) {
  const coreBytes = readFileSync(BRIDGE_CORE_PATH)
  if (coreBytes.byteLength >= MAX_BRIDGE_BYTES) {
    throw new Error(`bridge-core.mjs 超过 Bridge 25 KiB 上限: ${coreBytes.byteLength} >= ${MAX_BRIDGE_BYTES}`)
  }
  expectedBridgeSha256 = sha256(coreBytes)
}

const now = new Date().toISOString()
const prefetched = new Map(SLUGS.map(slug => [slug, readAndValidate(sourcesRoot, slug, now)]))
const bridgeHashes = SLUGS.map(slug => prefetched.get(slug).mcpSha256)
if (new Set(bridgeHashes).size !== 1) {
  const detail = SLUGS.map(slug => `${slug}=${prefetched.get(slug).mcpSha256}`).join(', ')
  throw new Error(`四包 tools/mcp/server.mjs 哈希不一致，已拒绝播种: ${detail}`)
}
const bridgeSha256 = bridgeHashes[0]
if (expectedBridgeSha256 !== undefined && bridgeSha256 !== expectedBridgeSha256) {
  throw new Error(`四包 tools/mcp/server.mjs 哈希与 bridge-core.mjs 不一致: ${bridgeSha256} !== ${expectedBridgeSha256}`)
}

const seeded = []
const details = []
for (const slug of SLUGS) {
  details.push(seedOne(profileDir, slug, prefetched.get(slug)))
  seeded.push(slug)
}
console.log(JSON.stringify({ seeded, bridgeSha256, entriesPrecheck, details }, null, 2))
