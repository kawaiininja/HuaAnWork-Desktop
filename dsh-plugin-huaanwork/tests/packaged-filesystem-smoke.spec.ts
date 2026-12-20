import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { describe, expect, it, vi } from 'vitest'
import { cleanupSmokeTempDir, verifyBundledSkills } from '../src/packaged-filesystem-smoke.ts'

it('discovers and reads shipped Cordis skills through fs-local in a plain app directory', async () => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-packaged-skills-'))
  try {
    const app = join(root, 'resources', 'app')
    const preset = join(app, 'node_modules', '@deepseek-ai', 'dsh-agent-preset')
    mkdirSync(preset, { recursive: true })
    const require = createRequire(import.meta.url)
    cpSync(join(dirname(require.resolve('@deepseek-ai/dsh-agent-preset/package.json')), 'skills'),
      join(preset, 'skills'), { recursive: true })
    await expect(verifyBundledSkills(app)).resolves.toBeUndefined()
    rmSync(join(preset, 'skills', 'cordis-plugin-development'), { recursive: true })
    await expect(verifyBundledSkills(app)).rejects.toThrow('bundled skill is unavailable: cordis-plugin-development')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

describe('cleanupSmokeTempDir', () => {
  it('removes a real temp directory and forwards default retry options', () => {
    const dir = mkdtempSync(join(tmpdir(), 'dsh-packaged-cleanup-'))
    writeFileSync(join(dir, 'sample.txt'), 'ok')
    const remove = vi.fn<typeof rmSync>((path, options) => { rmSync(path, options) })
    const warn = vi.fn()
    cleanupSmokeTempDir(dir, { remove, warn })
    expect(existsSync(dir)).toBe(false)
    expect(remove).toHaveBeenCalledWith(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
    expect(warn).not.toHaveBeenCalled()
  })

  it.each(['EPERM', 'EBUSY', 'ENOTEMPTY'])('warns and ignores exhausted %s cleanup failures on win32', (code) => {
    const error = Object.assign(new Error(`${code}: locked`), { code })
    const remove = vi.fn(() => { throw error })
    const warn = vi.fn()
    expect(() => cleanupSmokeTempDir('C:\\temp\\smoke', { platform: 'win32', remove, warn })).not.toThrow()
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn.mock.calls[0]?.[0]).toContain(code)
    expect(warn.mock.calls[0]?.[0]).toContain('C:\\temp\\smoke')
  })

  it('rethrows non-transient cleanup errors on win32', () => {
    const error = Object.assign(new Error('EACCES: denied'), { code: 'EACCES' })
    const remove = vi.fn(() => { throw error })
    const warn = vi.fn()
    expect(() => cleanupSmokeTempDir('C:\\temp\\smoke', { platform: 'win32', remove, warn })).toThrow(error)
    expect(warn).not.toHaveBeenCalled()
  })

  it.each(['darwin', 'linux'] as const)('rethrows EPERM cleanup failures on %s', (platform) => {
    const error = Object.assign(new Error('EPERM: locked'), { code: 'EPERM' })
    const remove = vi.fn(() => { throw error })
    const warn = vi.fn()
    expect(() => cleanupSmokeTempDir('/tmp/smoke', { platform, remove, warn })).toThrow(error)
    expect(warn).not.toHaveBeenCalled()
  })
})
