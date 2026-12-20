import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import { readUnsignedPackageFiles } from '@huaanwork/agent-package-format'
import { validateAgentPackageFiles } from '@huaanwork/agent-package-format/digest'

import {
  agentPackageDir,
  agentPackageStatePath,
  readAgentPackage,
  readAgentPackageFile,
} from '../../src/huaanwork-host/agent-package/store.ts'

const PACKAGE_ROOT = join(import.meta.dirname, '..', '..')
const SCRIPT = join(PACKAGE_ROOT, 'scripts', 'fund-audit', 'seed-fund-audit-packages.mjs')
const BRIDGE_CORE = join(PACKAGE_ROOT, 'scripts', 'fund-audit', 'bridge-core.mjs')
const SOURCES = join(PACKAGE_ROOT, 'agent-packages')
const SLUGS = ['fund-recon', 'fund-compliance', 'fund-typo', 'fund-reviewer'] as const
const PLACEHOLDER_TIMESTAMP = '2026-12-13T00:00:00.000Z'
const MAX_BRIDGE_BYTES = 25 * 1024
const UUID_V4_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

let roots: string[] = []
afterEach(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true })
  roots = []
})

function tempRoot(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  roots.push(dir)
  return dir
}

function sha256(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex')
}

describe('seed-fund-audit-packages', () => {
  it('seeds all four MCP packages while preserving unrelated state entries', () => {
    const profileDir = tempRoot('fund-audit-seed-ok-')
    const existingState = {
      'local:typo-check': {
        source: 'local',
        enabled: true,
        installedVersion: '1.0.0',
        publishStatus: 'none',
      },
    }
    writeFileSync(agentPackageStatePath(profileDir), `${JSON.stringify(existingState, null, 2)}\n`, 'utf8')

    const coreBytes = readFileSync(BRIDGE_CORE)
    const coreSha256 = sha256(coreBytes)

    const stdout = execFileSync(
      process.execPath,
      ['--experimental-transform-types', SCRIPT, '--profile', profileDir],
      { encoding: 'utf8', cwd: PACKAGE_ROOT },
    )
    const result = JSON.parse(stdout) as {
      seeded: string[]
      bridgeSha256: string
      entriesPrecheck: { checked: boolean; conflicts: unknown[] }
      details: Array<{ slug: string; version: string; bytes: number; mcpBytes: number; draftId: string }>
    }

    expect(result.seeded).toEqual([...SLUGS])
    expect(result.bridgeSha256).toBe(coreSha256)
    expect(result.entriesPrecheck).toEqual({ checked: false, conflicts: [] })
    expect(result.details).toHaveLength(SLUGS.length)

    const rawState = JSON.parse(readFileSync(agentPackageStatePath(profileDir), 'utf8')) as Record<string, unknown>
    expect(Object.keys(rawState).sort()).toEqual(
      ['local:typo-check', ...SLUGS.map(slug => `local:${slug}`)].sort(),
    )
    expect(rawState['local:typo-check']).toEqual(existingState['local:typo-check'])

    const draftIds: string[] = []
    for (const slug of SLUGS) {
      expect(rawState[`local:${slug}`]).toEqual({
        source: 'local',
        enabled: true,
        installedVersion: '1.0.0',
        publishStatus: 'none',
      })

      const detail = readAgentPackage(profileDir, slug)
      expect(detail).toBeDefined()
      expect(detail?.broken).toBeUndefined()
      expect(detail?.source).toBe('local')
      expect(detail?.enabled).toBe(true)
      expect(detail?.tools).toBe('mcp')

      const manifestText = readAgentPackageFile(profileDir, slug, 'agent.json')
      expect(manifestText).toBeDefined()
      const manifest = JSON.parse(manifestText!) as {
        draftId: string
        createdAt: string
        updatedAt: string
        tools: { mode: string; mcp: { entry: string } }
      }
      expect(manifest.tools).toEqual({ mode: 'mcp', mcp: { entry: 'tools/mcp/server.mjs' } })
      expect(manifest.draftId).toMatch(UUID_V4_RE)
      draftIds.push(manifest.draftId)
      expect(manifest.createdAt).not.toBe(PLACEHOLDER_TIMESTAMP)
      expect(manifest.updatedAt).not.toBe(PLACEHOLDER_TIMESTAMP)
      expect(manifest.updatedAt).toBe(manifest.createdAt)

      const pkgDir = agentPackageDir(profileDir, slug)
      const serverBytes = readFileSync(join(pkgDir, 'tools', 'mcp', 'server.mjs'))
      expect(serverBytes.byteLength).toBeLessThan(MAX_BRIDGE_BYTES)
      expect(serverBytes.equals(coreBytes)).toBe(true)

      const files = readUnsignedPackageFiles(pkgDir)
      expect(() => validateAgentPackageFiles(files)).not.toThrow()
    }

    expect(new Set(draftIds).size).toBe(SLUGS.length)
    expect(existsSync(join(agentPackageDir(profileDir, 'fund-typo'), 'RULES_SYNC.md'))).toBe(false)
  })

  it('fails closed before any write when tools/mcp/server.mjs hashes diverge', () => {
    const sourcesCopy = tempRoot('fund-audit-seed-sources-hash-')
    cpSync(SOURCES, sourcesCopy, { recursive: true })
    const tampered = join(sourcesCopy, 'fund-reviewer', 'tools', 'mcp', 'server.mjs')
    writeFileSync(tampered, `${readFileSync(tampered, 'utf8')}\n// tampered\n`, 'utf8')

    const profileDir = tempRoot('fund-audit-seed-profile-hash-')
    const result = spawnSync(
      process.execPath,
      ['--experimental-transform-types', SCRIPT, '--profile', profileDir, '--sources', sourcesCopy],
      { encoding: 'utf8', cwd: PACKAGE_ROOT },
    )
    expect(result.status).not.toBe(0)
    expect(result.stderr).toContain('哈希不一致')
    expect(existsSync(join(profileDir, 'agents'))).toBe(false)
    expect(existsSync(agentPackageStatePath(profileDir))).toBe(false)
    expect(readdirSync(profileDir)).toEqual([])
  })

  it('fails closed before any write when a later package exceeds persona byte limit', () => {
    const sourcesCopy = tempRoot('fund-audit-seed-sources-size-')
    cpSync(SOURCES, sourcesCopy, { recursive: true })
    writeFileSync(join(sourcesCopy, 'fund-reviewer', 'persona.md'), 'x'.repeat(40 * 1024), 'utf8')

    const profileDir = tempRoot('fund-audit-seed-profile-size-')
    const result = spawnSync(
      process.execPath,
      ['--experimental-transform-types', SCRIPT, '--profile', profileDir, '--sources', sourcesCopy],
      { encoding: 'utf8', cwd: PACKAGE_ROOT },
    )
    expect(result.status).not.toBe(0)
    expect(result.stderr).toContain('fund-reviewer')
    expect(result.stderr).toContain('persona.md')
    expect(existsSync(join(profileDir, 'agents'))).toBe(false)
    expect(existsSync(agentPackageStatePath(profileDir))).toBe(false)
    expect(readdirSync(profileDir)).toEqual([])
  })

  it('refuses a missing profile directory without creating it', () => {
    const parent = tempRoot('fund-audit-seed-missing-parent-')
    const missingProfile = join(parent, 'does-not-exist')
    const result = spawnSync(
      process.execPath,
      ['--experimental-transform-types', SCRIPT, '--profile', missingProfile],
      { encoding: 'utf8', cwd: PACKAGE_ROOT },
    )
    expect(result.status).not.toBe(0)
    expect(existsSync(missingProfile)).toBe(false)
  })

  it('refuses to overwrite a profile containing a catalog state key or .signature directory', () => {
    const catalogProfile = tempRoot('fund-audit-seed-catalog-state-')
    const catalogState = {
      'catalog:fund-recon': {
        source: 'catalog',
        enabled: true,
        installedVersion: '1.0.0',
        publishStatus: 'installed',
      },
    }
    const catalogStateText = `${JSON.stringify(catalogState, null, 2)}\n`
    writeFileSync(agentPackageStatePath(catalogProfile), catalogStateText, 'utf8')

    const catalogResult = spawnSync(
      process.execPath,
      ['--experimental-transform-types', SCRIPT, '--profile', catalogProfile],
      { encoding: 'utf8', cwd: PACKAGE_ROOT },
    )
    expect(catalogResult.status).not.toBe(0)
    expect(catalogResult.stderr).toContain('fund-recon')
    expect(readFileSync(agentPackageStatePath(catalogProfile), 'utf8')).toBe(catalogStateText)
    expect(existsSync(join(catalogProfile, 'agents'))).toBe(false)

    const signedProfile = tempRoot('fund-audit-seed-signed-dir-')
    mkdirSync(join(agentPackageDir(signedProfile, 'fund-recon'), '.signature'), { recursive: true })
    const signedResult = spawnSync(
      process.execPath,
      ['--experimental-transform-types', SCRIPT, '--profile', signedProfile],
      { encoding: 'utf8', cwd: PACKAGE_ROOT },
    )
    expect(signedResult.status).not.toBe(0)
    expect(signedResult.stderr).toContain('fund-recon')
    expect(existsSync(agentPackageStatePath(signedProfile))).toBe(false)
    expect(existsSync(agentPackageDir(signedProfile, 'fund-compliance'))).toBe(false)
  })

  it('checks legacy --entries-dir conflicts and fails closed on missing directories', () => {
    const conflictEntries = tempRoot('fund-audit-seed-entries-conflict-')
    writeFileSync(
      join(conflictEntries, 'fund-typo.json'),
      JSON.stringify({ name: 'fund-typo', kind: 'tool', entrypoint: { kind: 'http', url: 'http://127.0.0.1:9000' } }),
      'utf8',
    )
    const conflictProfile = tempRoot('fund-audit-seed-entries-profile-bad-')
    const conflictResult = spawnSync(
      process.execPath,
      ['--experimental-transform-types', SCRIPT, '--profile', conflictProfile, '--entries-dir', conflictEntries],
      { encoding: 'utf8', cwd: PACKAGE_ROOT },
    )
    expect(conflictResult.status).not.toBe(0)
    expect(conflictResult.stderr).toContain('fund-typo')
    expect(readdirSync(conflictProfile)).toEqual([])

    const missingProfile = tempRoot('fund-audit-seed-entries-profile-missing-')
    const missingEntries = join(missingProfile, 'missing-entries')
    const missingResult = spawnSync(
      process.execPath,
      ['--experimental-transform-types', SCRIPT, '--profile', missingProfile, '--entries-dir', missingEntries],
      { encoding: 'utf8', cwd: PACKAGE_ROOT },
    )
    expect(missingResult.status).not.toBe(0)
    expect(readdirSync(missingProfile)).toEqual([])

    const cleanEntries = tempRoot('fund-audit-seed-entries-clean-')
    writeFileSync(
      join(cleanEntries, 'excel-compare.json'),
      JSON.stringify({ name: 'excel-compare', kind: 'tool', entrypoint: { kind: 'http', url: 'http://127.0.0.1:8901' } }),
      'utf8',
    )
    const cleanProfile = tempRoot('fund-audit-seed-entries-profile-ok-')
    const stdout = execFileSync(
      process.execPath,
      ['--experimental-transform-types', SCRIPT, '--profile', cleanProfile, '--entries-dir', cleanEntries],
      { encoding: 'utf8', cwd: PACKAGE_ROOT },
    )
    const result = JSON.parse(stdout) as {
      seeded: string[]
      entriesPrecheck: { checked: boolean; entriesDir: string; conflicts: unknown[] }
    }
    expect(result.seeded).toEqual([...SLUGS])
    expect(result.entriesPrecheck.checked).toBe(true)
    expect(result.entriesPrecheck.conflicts).toEqual([])
  })
})
