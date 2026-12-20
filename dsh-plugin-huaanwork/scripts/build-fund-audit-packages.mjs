#!/usr/bin/env node
// Distribute the single fund-audit bridge core into the four agent packages.
// Run from the repo checkout with:
//   node --experimental-strip-types dsh-plugin-huaanwork/scripts/build-fund-audit-packages.mjs [packagesRoot] [--check]
// packagesRoot defaults to dsh-plugin-huaanwork/agent-packages; --check verifies without writing.
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseAgentPackageManifest, readUnsignedPackageFiles } from '@huaanwork/agent-package-format'
import { validateAgentPackageFiles } from '@huaanwork/agent-package-format/digest'

const SLUGS = ['fund-recon', 'fund-compliance', 'fund-typo', 'fund-reviewer']
const MAX_CORE_BYTES = 25 * 1024
const pluginRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const corePath = path.join(pluginRoot, 'scripts', 'fund-audit', 'bridge-core.mjs')

function sha256(buffer) { return createHash('sha256').update(buffer).digest('hex') }
function fail(message) { process.stderr.write(`fund-audit build: ${message}\n`); process.exit(1) }

const argv = process.argv.slice(2)
const check = argv.includes('--check') || argv.includes('--verify')
const unknownFlag = argv.find(arg => arg.startsWith('--') && arg !== '--check' && arg !== '--verify')
if (unknownFlag) fail(`未知参数：${unknownFlag}`)
const positional = argv.filter(arg => !arg.startsWith('--'))
if (positional.length > 1) fail('最多指定一个 packages 根目录')
const packagesRoot = positional.length === 1 ? path.resolve(positional[0]) : path.join(pluginRoot, 'agent-packages')
const serverPath = slug => path.join(packagesRoot, slug, 'tools', 'mcp', 'server.mjs')

function verifyPackage(slug) {
  const dir = path.join(packagesRoot, slug)
  let raw
  try { raw = JSON.parse(readFileSync(path.join(dir, 'agent.json'), 'utf8')) } catch (error) {
    throw new Error(`${slug} 无法读取 agent.json：${error.message}`)
  }
  const parsed = parseAgentPackageManifest(raw)
  if (!parsed.ok) {
    throw new Error(`${slug} manifest 非法：${parsed.fieldErrors.map(e => `${e.field} ${e.message}`).join('；')}`)
  }
  if (parsed.manifest.slug !== slug) throw new Error(`${slug} manifest slug 不匹配`)
  if (parsed.manifest.tools.mode !== 'mcp' || parsed.manifest.tools.mcp?.entry !== 'tools/mcp/server.mjs') {
    throw new Error(`${slug} manifest 未声明 MCP 入口`)
  }
  return validateAgentPackageFiles(readUnsignedPackageFiles(dir))
}

let coreBytes
try { coreBytes = readFileSync(corePath) } catch (error) { fail(`无法读取核心 ${corePath}：${error.message}`) }
if (coreBytes.byteLength >= MAX_CORE_BYTES) fail(`核心 ${coreBytes.byteLength} 字节，必须 < ${MAX_CORE_BYTES}`)
const coreHash = sha256(coreBytes)

try {
  const existing = SLUGS.map(slug => {
    const file = serverPath(slug)
    return existsSync(file) ? readFileSync(file) : null
  })
  if (check) {
    for (const [index, slug] of SLUGS.entries()) {
      const bytes = existing[index]
      if (bytes === null) throw new Error(`${slug} 缺少 tools/mcp/server.mjs`)
      if (sha256(bytes) !== coreHash) throw new Error(`${slug} 的 server.mjs 与核心字节不一致`)
    }
  } else {
    const present = existing.filter(bytes => bytes !== null)
    if (present.length === SLUGS.length && new Set(present.map(sha256)).size !== 1) {
      throw new Error('取消写入：现有四份 server.mjs 哈希不一致（疑似篡改或上次构建中断），请先人工检查')
    }
    for (const slug of SLUGS) writeFileSync(serverPath(slug), coreBytes)
  }
  const hashes = []
  for (const slug of SLUGS) {
    const bytes = readFileSync(serverPath(slug))
    if (bytes.byteLength >= MAX_CORE_BYTES) throw new Error(`${slug} server.mjs 超过 25 KiB`)
    const hash = sha256(bytes)
    if (hash !== coreHash) throw new Error(`${slug} server.mjs 哈希与核心不一致`)
    hashes.push(hash)
    verifyPackage(slug)
  }
  if (new Set(hashes).size !== 1) throw new Error('四份 server.mjs 哈希不一致')
  process.stdout.write(
    `fund-audit bridge ${check ? 'verified' : 'built'}: ${SLUGS.length} packages, sha256=${coreHash}, bytes=${coreBytes.byteLength}\n`,
  )
} catch (error) {
  fail(error instanceof Error ? error.message : String(error))
}
