import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const SCRIPT = fileURLToPath(new URL('../../scripts/fund-audit/m2-sign-fund-audit-packages.mjs', import.meta.url))
const SLUGS = ['fund-recon', 'fund-compliance', 'fund-typo', 'fund-reviewer']

describe('fund audit four-package isolated M2 signing', () => {
  it('signs four packages with independent receipts and matching digests', () => {
    const root = mkdtempSync(join(tmpdir(), 'fund-m2-spec-'))
    const out = join(root, 'report.json')
    const run = spawnSync(process.execPath, ['--experimental-transform-types', SCRIPT, '--out', out], {
      encoding: 'utf8', timeout: 600_000,
    })
    expect(run.status).toBe(0)
    const report = JSON.parse(readFileSync(out, 'utf8'))
    expect(report.packages.map((p: { slug: string }) => p.slug).sort()).toEqual([...SLUGS].sort())
    const ids = report.packages.map((p: { submissionId: string }) => p.submissionId)
    expect(new Set(ids).size).toBe(4)
    for (const p of report.packages) {
      expect(p.digestMatch).toBe(true)
      expect(p.digestSha256).toBe(p.installedDigestSha256)
      expect(p.keyId).toBe(report.keyId)
    }
    expect(report.scope).toBe('isolated-local-only')
    expect(report.productionTouched).toBe(false)
  }, 600_000)
})
