/** Verify bundled skill discovery through the real local filesystem backend. */
import { Context } from '@deepseek-ai/cordis'
import LocalFileSystem from '@deepseek-ai/dsh-fs-local'
import SkillRegistry from '@deepseek-ai/dsh-skill'
import * as SkillFileSystem from '@deepseek-ai/dsh-skill-filesystem'
import { rmSync, type RmOptions } from 'node:fs'
import { dirname, join } from 'node:path'

const WIN32_TRANSIENT_CLEANUP_CODES = new Set(['EPERM', 'EBUSY', 'ENOTEMPTY'])

export interface CleanupSmokeTempDirOptions {
  readonly maxRetries?: number
  readonly retryDelay?: number
  readonly platform?: NodeJS.Platform
  readonly remove?: (path: string, options: RmOptions) => void
  readonly warn?: (message: string) => void
}

/**
 * Remove a temporary directory created by packaged runtime smoke checks.
 *
 * Retries transient handle release races (especially Windows Defender / SQLite
 * worker teardown) and, on Windows only, downgrades exhausted EPERM/EBUSY/ENOTEMPTY
 * cleanup failures to stderr warnings so the smoke stdout marker stays pure.
 */
export function cleanupSmokeTempDir(dir: string, options: CleanupSmokeTempDirOptions = {}): void {
  const maxRetries = options.maxRetries ?? 10
  const retryDelay = options.retryDelay ?? 100
  const platform = options.platform ?? process.platform
  const remove = options.remove ?? rmSync
  const warn = options.warn ?? ((message: string) => { process.stderr.write(`${message}\n`) })
  try {
    remove(dir, { recursive: true, force: true, maxRetries, retryDelay })
  } catch (error) {
    const code = (error as NodeJS.ErrnoException | null)?.code
    if (platform === 'win32' && code !== undefined && WIN32_TRANSIENT_CLEANUP_CODES.has(code)) {
      warn(`[packaged-smoke] temp cleanup skipped after ${String(maxRetries)} retries (${code}): ${dir}`)
      return
    }
    throw error
  }
}

export async function verifyBundledSkills(applicationRoot: string): Promise<void> {
  const skillsRoot = join(applicationRoot, 'node_modules', '@deepseek-ai', 'dsh-agent-preset', 'skills')
  const ctx = new Context()
  try {
    await ctx.plugin(LocalFileSystem, { cwd: applicationRoot })
    const parent = dirname(applicationRoot)
    for (const path of [parent, applicationRoot, skillsRoot]) {
      const target = await ctx.fs.resolve(path)
      const first = await ctx.fs.stat(target)
      const second = await ctx.fs.stat(target)
      if (first?.type !== 'directory' || first.version !== second?.version) {
        throw new Error(`packaged directory has invalid or unstable metadata: ${path}`)
      }
      if ((await ctx.fs.lstat(path))?.type !== 'directory') {
        throw new Error(`packaged directory lstat failed: ${path}`)
      }
      // Electron's Resources directory holds default_app.asar. Its stat hook
      // ignores `{ bigint: true }`, and dsh-fs-local then throws while probing
      // that file. Stat the parent; list only the app tree and the skills root.
      if (path !== parent) await ctx.fs.listDir(target)
    }
    await ctx.plugin(SkillRegistry)
    await ctx.plugin(SkillFileSystem, {
      includeDefaultRoots: false, bundledSkillDir: skillsRoot, watch: false,
    })
    const snapshot = await ctx.skills.snapshot()
    if (!snapshot.complete) throw new Error('packaged skill discovery was incomplete')
    for (const name of ['editing-cordis-compositions', 'cordis-plugin-development']) {
      if (!snapshot.skills.some(skill => skill.name === name)
        || !(await ctx.skills.get(name))?.content.trim()) {
        throw new Error(`bundled skill is unavailable: ${name}`)
      }
    }
  } finally {
    await ctx.fiber.dispose()
  }
}
