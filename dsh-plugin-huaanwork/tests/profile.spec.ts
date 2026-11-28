import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import {
  composeEntries,
  initProfile,
  PROFILE_TEMPLATES,
} from '@deepseek-ai/dsh-app-boot'
import { resolveChildDepth, SubagentDepthError, SubagentRuntime } from '@deepseek-ai/dsh-subagent'
import {
  DESKTOP_PACKAGE_NAME,
  desktopShellModeFromSettings,
  desktopStartupSettingsFromSettings,
  desktopBundleList,
  ensureDesktopProfile,
  parseDesktopShellMode,
  prepareDesktopProfile,
  readDesktopShellMode,
  shippedSkillRoot,
  validateDshMarketBundlePatches,
} from '../src/profile.ts'
import { DESKTOP_MARKET_IDENTITIES } from '../src/desktop-market.ts'
import { PENDING_ROOT_TTL_MS, writePendingWorkspaceRoot } from '../src/huaanwork-host/workspace-state.ts'
import { sessionIdFor } from '../src/huaanwork-host/session-id.ts'
import { assertHuaanworkRowIdsHit } from '../src/huaanwork-host/row-assertions.ts'

const homes: string[] = []

function temporaryHome(): string {
  const home = mkdtempSync(join(tmpdir(), 'dsh-desktop-profile-'))
  homes.push(home)
  return home
}

function installWebClient(
  home: string,
  packageName: string,
  manifest: Record<string, unknown> = {},
): string {
  const webDir = join(home, 'profiles', 'web')
  const template = PROFILE_TEMPLATES.web
  if (template === undefined) throw new Error('test requires the shipped Web template')
  initProfile(webDir, template.bundles)
  const packageDir = join(webDir, 'node_modules', ...packageName.split('/'))
  mkdirSync(packageDir, { recursive: true })
  writeFileSync(join(packageDir, 'package.json'), JSON.stringify({
    name: packageName,
    version: '1.0.0',
    type: 'module',
    dsh: { client: { platform: 'web' } },
    ...manifest,
  }) + '\n')
  writeFileSync(join(packageDir, 'index.js'), 'export default {}\n')
  return webDir
}

function installBundle(home: string, packageName: string, patch: string, version = '1.0.0'): string {
  const bundleDir = join(home, 'profiles', 'desktop', 'node_modules', packageName)
  mkdirSync(bundleDir, { recursive: true })
  writeFileSync(join(bundleDir, 'package.json'), JSON.stringify({
    name: packageName,
    version,
    dsh: { bundle: { patch: './cordis.patch.yml' } },
  }) + '\n')
  writeFileSync(join(bundleDir, 'cordis.patch.yml'), patch)
  return bundleDir
}

function writeDesktopShellPreferences(home: string, preferences: readonly string[]): void {
  const dir = ensureDesktopProfile(home)
  writeFileSync(join(dir, 'cordis.patch.yml'), [
    '- id: desktop-shell',
    '  config:',
    ...preferences.map(line => `    ${line}`),
    '',
  ].join('\n'))
}

/**
 * Effective delegation cap of one prepared profile, read the way the Host reads it:
 * the composed `subagent` row is what the Loader parses through
 * `SubagentRuntime.Config`, whose volatile cell `resolveMaxDepth` calls `get()` on.
 */
function effectiveSubagentMaxDepth(prepared: ReturnType<typeof prepareDesktopProfile>): number {
  const row = composeEntries([prepared.patches]).find(entry => entry.id === 'subagent')
  if (row === undefined) throw new Error('desktop profile has no subagent row')
  const config = row.config !== null && typeof row.config === 'object' ? row.config : {}
  return SubagentRuntime.Config(config).maxDepth.get()
}

/** Minimal parent the upstream depth functions read; the runtime passes real Agents. */
function agentAtDepth(subagentDepth: number): Parameters<typeof resolveChildDepth>[0] {
  return { options: { subagentDepth }, session: { header: {} } } as unknown as Parameters<typeof resolveChildDepth>[0]
}

afterEach(() => {
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true })
})

describe('desktop profile composition', {
  timeout: process.platform === 'win32' ? 10_000 : 5_000,
}, () => {
  it('ships a PowerShell-backed minimal preset for Windows', () => {
    // dsh 0.1.7-alpha.1 moved shipped preset declarations out of a filesystem preset
    // root and into one patch file per preset, carried by the Web bundle.
    const require = createRequire(import.meta.url)
    const minimalPreset = readFileSync(
      join(dirname(require.resolve('@deepseek-ai/dsh-web-app/package.json')), 'presets', 'minimal.patch.yml'),
      'utf8',
    )

    expect(minimalPreset).toContain("name: '@deepseek-ai/dsh-tool-pwsh-persistent'")
    expect(minimalPreset).toContain("disabled: !!js process.platform !== 'win32'")
  })

  it('disables the ptc preset nested tool-presentation so the global native mode applies', () => {
    const home = temporaryHome()
    const prepared = prepareDesktopProfile(undefined, home, 'darwin')
    const rows = composeEntries([prepared.patches])
    const preset = rows.find(row => row.id === 'preset-ptc')

    expect(preset).toEqual(expect.objectContaining({ name: '@deepseek-ai/dsh-agent-preset' }))
    expect(preset?.disabled).toBeFalsy()
    const config = preset?.config as {
      id?: string
      order?: number
      plugins?: Array<Record<string, unknown>>
    }
    expect(config.id).toBe('ptc')
    expect(config.order).toBe(2)
    const pluginIds = config.plugins?.map(plugin => plugin.id)
    expect(pluginIds).toContain('persona')
    expect(pluginIds).toContain('tool-presentation')

    const presentation = config.plugins?.find(plugin => plugin.id === 'tool-presentation')
    expect(presentation).toEqual(expect.objectContaining({
      name: '@deepseek-ai/dsh-agent-tool-presentation',
      disabled: true,
    }))
  })

  it('points every preset skill-filesystem row at the empty agents home', () => {
    const home = temporaryHome()
    const prepared = prepareDesktopProfile(undefined, home, 'darwin')
    const rows = composeEntries([prepared.patches])
    const emptyAgentsHome = join(prepared.profile.dir, 'skill-provider-empty-agents-home')
    expect(existsSync(emptyAgentsHome)).toBe(true)

    for (const presetId of ['preset-standard', 'preset-ptc', 'preset-cordis']) {
      const preset = rows.find(row => row.id === presetId)
      expect(preset).toEqual(expect.objectContaining({ name: '@deepseek-ai/dsh-agent-preset' }))
      const plugins = (preset?.config as { plugins?: Array<Record<string, unknown>> }).plugins
      const skillFilesystem = plugins?.find(plugin => plugin.id === 'skill-filesystem')
      expect(skillFilesystem).toEqual(expect.objectContaining({
        name: '@deepseek-ai/dsh-skill-filesystem',
        config: expect.objectContaining({ agentsHome: emptyAgentsHome }),
      }))
    }
    // cordis 的 customSkillDirs 必须随 agentsHome 一起保留
    const cordis = rows.find(row => row.id === 'preset-cordis')
    const cordisPlugins = (cordis?.config as { plugins?: Array<Record<string, unknown>> }).plugins
    const cordisSkills = cordisPlugins?.find(plugin => plugin.id === 'skill-filesystem')
    expect((cordisSkills?.config as { customSkillDirs?: unknown }).customSkillDirs).toBeDefined()
  })

  it('enables the host-plane skill catalog and loader for desktop parent agents', () => {
    const home = temporaryHome()
    const prepared = prepareDesktopProfile(undefined, home, 'darwin')
    const rows = composeEntries([prepared.patches])
    const emptyAgentsHome = join(prepared.profile.dir, 'skill-provider-empty-agents-home')

    const skillFilesystem = rows.find(row => row.id === 'skill-filesystem')
    expect(skillFilesystem).toEqual(expect.objectContaining({
      name: '@deepseek-ai/dsh-skill-filesystem',
      disabled: false,
      config: expect.objectContaining({ agentsHome: emptyAgentsHome }),
    }))

    const toolSkill = rows.find(row => row.id === 'tool-skill')
    expect(toolSkill).toEqual(expect.objectContaining({
      name: '@deepseek-ai/dsh-tool-skill',
      disabled: false,
    }))
  })

  it('ships a two-level delegation cap so a package child can dispatch its lane subagents', () => {
    const home = temporaryHome()
    const prepared = prepareDesktopProfile(undefined, home, 'darwin')
    const row = composeEntries([prepared.patches]).find(entry => entry.id === 'subagent')

    expect(row).toEqual(expect.objectContaining({
      name: '@deepseek-ai/dsh-subagent',
      config: { maxDepth: 2 },
    }))
    expect(effectiveSubagentMaxDepth(prepared)).toBe(2)
  })

  it('re-enables the model-facing subagent tool the Web overlay disables', () => {
    const home = temporaryHome()
    const prepared = prepareDesktopProfile(undefined, home, 'darwin')
    const rows = composeEntries([prepared.patches])
    const tool = rows.find(row => row.id === 'tool-subagent')

    // The Web overlay disables the host-plane tool row, and desktop sessions never
    // mount a preset (the standard preset owns the delegation group). Without this
    // re-enable no agent — parent or package child — has the `subagent` tool, so
    // package lane dispatch is unreachable. Owner ruling 2026-11-13 supersedes
    // spec §4.3's "main-session subagent behavior unchanged" invariant.
    expect(tool).toEqual(expect.objectContaining({ name: '@deepseek-ai/dsh-tool-subagent' }))
    expect(tool?.disabled).not.toBe(true)
    expect(rows.find(row => row.id === 'subagent')).toEqual(expect.objectContaining({
      name: '@deepseek-ai/dsh-subagent',
      config: { maxDepth: 2 },
    }))
  })

  it('pins the depth arithmetic the shipped packages rely on', () => {
    const home = temporaryHome()
    const cap = effectiveSubagentMaxDepth(prepareDesktopProfile(undefined, home, 'darwin'))

    // Upstream's default cap of 1 rejects the package child's lane dispatch.
    expect(() => resolveChildDepth(agentAtDepth(1), 1)).toThrow(SubagentDepthError)
    // The shipped cap admits the lane at depth 2 and stops any further nesting.
    expect(resolveChildDepth(agentAtDepth(1), cap)).toBe(2)
    expect(() => resolveChildDepth(agentAtDepth(2), cap)).toThrow(SubagentDepthError)
  })

  it('preserves a saved maxDepth instead of shadowing it with the product default', () => {
    const home = temporaryHome()
    const dir = ensureDesktopProfile(home)

    expect(effectiveSubagentMaxDepth(prepareDesktopProfile(undefined, home, 'darwin'))).toBe(2)
    // Desktop settings write into the profile patch layer. A launcher default
    // composed after that layer would both shadow this value and make the
    // config editor reject the write as "overridden by a home patch".
    writeFileSync(join(dir, 'cordis.patch.yml'), '- id: subagent\n  config:\n    maxDepth: 3\n')
    expect(effectiveSubagentMaxDepth(prepareDesktopProfile(undefined, home, 'darwin'))).toBe(3)
    const pendingWrite = prepareDesktopProfile(undefined, home, 'darwin', 'desktop', undefined, undefined, {
      profilePatches: [{ id: 'subagent', config: { maxDepth: 3 } }],
    })
    expect(effectiveSubagentMaxDepth(pendingWrite)).toBe(3)
  })

  it('fills the product default maxDepth when a persisted user row carries only a sibling field', () => {
    const home = temporaryHome()
    const dir = ensureDesktopProfile(home)
    // A patch row replaces the whole `config`, so a persisted row without
    // `maxDepth` drops the launcher's weak default row. The settings card's
    // clear/reset control plans an `unset`, which leaves exactly such a row once
    // a sibling field is stored (evidence §0.3 C).
    writeFileSync(join(dir, 'cordis.patch.yml'), '- id: subagent\n  config:\n    maxActiveSubagents: 4\n')
    const prepared = prepareDesktopProfile(undefined, home, 'darwin')

    expect(effectiveSubagentMaxDepth(prepared)).toBe(2)
    const row = composeEntries([prepared.patches]).find(entry => entry.id === 'subagent')
    expect((row?.config as Record<string, unknown>).maxActiveSubagents).toBe(4)
  })

  it('skips the maxDepth fixup on the config-editor pending-write composition', () => {
    const home = temporaryHome()
    // The editor's fail-closed check compares the composed config with the raw
    // pending config byte-for-byte, so filling a default here would reject a
    // clear-maxDepth write as "overridden by a home patch".
    const pending = prepareDesktopProfile(undefined, home, 'darwin', 'desktop', undefined, undefined, {
      profilePatches: [{ id: 'subagent', config: { maxActiveSubagents: 4 } }],
    })

    expect(effectiveSubagentMaxDepth(pending)).toBe(1)
  })

  it('reads packaged Cordis skills from the logical ASAR preset root', () => {
    const home = temporaryHome()
    const resources = join(home, 'resources')
    const archivedPreset = join(
      resources,
      'app.asar',
      'node_modules',
      '@deepseek-ai',
      'dsh-agent-preset',
    )
    const archivedSkillRoot = join(archivedPreset, 'skills')
    const skillPath = join(
      archivedSkillRoot,
      'cordis-plugin-development',
      'SKILL.md',
    )
    mkdirSync(join(resources, 'app.asar', 'lib'), { recursive: true })
    mkdirSync(archivedPreset, { recursive: true })
    mkdirSync(dirname(skillPath), { recursive: true })
    writeFileSync(join(archivedPreset, 'package.json'), JSON.stringify({
      name: '@deepseek-ai/dsh-agent-preset',
      exports: { './package.json': './package.json' },
    }) + '\n')
    writeFileSync(skillPath, '# Cordis plugin development\n')

    const moduleUrl = pathToFileURL(join(resources, 'app.asar', 'lib', 'profile.js')).href
    const resolvedRoot = shippedSkillRoot(moduleUrl)

    expect(resolvedRoot).toBe(realpathSync(archivedSkillRoot))
    expect(readFileSync(join(
      resolvedRoot,
      'cordis-plugin-development',
      'SKILL.md',
    ), 'utf8')).toBe('# Cordis plugin development\n')
  })

  it('adds the Web surface before third-party bundles and removes the launcher bundle duplicate', () => {
    expect(desktopBundleList([
      '@deepseek-ai/dsh-base',
      'third-party-one',
      'dsh-plugin-desktop',
      DESKTOP_PACKAGE_NAME,
      'third-party-two',
    ])).toEqual([
      '@deepseek-ai/dsh-base',
      '@deepseek-ai/dsh-web-app',
      'third-party-one',
      'third-party-two',
    ])
  })

  it('repairs a base-only CLI profile without replacing dependencies', () => {
    const home = temporaryHome()
    const dir = ensureDesktopProfile(home)
    const path = join(dir, 'package.json')
    const manifest = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>
    writeFileSync(path, JSON.stringify({
      ...manifest,
      dependencies: { 'third-party-plugin': '^1.2.3' },
      dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', 'third-party-plugin'] } },
      custom: { preserved: true },
    }, undefined, 2) + '\n')

    ensureDesktopProfile(home)
    const repaired = JSON.parse(readFileSync(path, 'utf8')) as {
      dependencies: Record<string, string>
      dsh: { profile: { bundles: string[] } }
      custom: { preserved: boolean }
    }
    expect(repaired.dsh.profile.bundles).toEqual([
      '@deepseek-ai/dsh-base',
      '@deepseek-ai/dsh-web-app',
      'third-party-plugin',
    ])
    expect(repaired.dependencies).toEqual({ 'third-party-plugin': '^1.2.3' })
    expect(repaired.custom.preserved).toBe(true)
  })

  it('migrates the obsolete Desktop bundle before loading a historical profile', () => {
    const home = temporaryHome()
    const dir = ensureDesktopProfile(home)
    const path = join(dir, 'package.json')
    const manifest = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>
    writeFileSync(path, JSON.stringify({
      ...manifest,
      dsh: {
        profile: {
          bundles: [
            '@deepseek-ai/dsh-base',
            '@deepseek-ai/dsh-web-app',
            '@deepseek-ai/dsh-desktop-app',
          ],
        },
      },
    }, undefined, 2) + '\n')

    expect(() => prepareDesktopProfile(undefined, home, 'win32')).not.toThrow()
    const repaired = JSON.parse(readFileSync(path, 'utf8')) as {
      dsh: { profile: { bundles: string[] } }
    }
    expect(repaired.dsh.profile.bundles).toEqual([
      '@deepseek-ai/dsh-base',
      '@deepseek-ai/dsh-web-app',
    ])
  })

  it('marks legacy isolated Profile dependencies for one-time migration', () => {
    const home = temporaryHome()
    const dir = ensureDesktopProfile(home)
    const modulesDir = join(dir, 'node_modules')
    mkdirSync(modulesDir, { recursive: true })
    writeFileSync(join(dir, 'pnpm-workspace.yaml'), `packages:
  - .

nodeLinker: isolated
autoInstallPeers: true
customSetting: preserved
`)
    writeFileSync(join(modulesDir, '.modules.yaml'), `layoutVersion: 5
nodeLinker: isolated
packageManager: pnpm@9.12.0
`)
    writeFileSync(join(dir, 'pnpm-lock.yaml'), `lockfileVersion: '9.0'
settings:
  autoInstallPeers: true
`)

    const prepared = prepareDesktopProfile(undefined, home, 'darwin')

    expect(prepared.requiresDependencyMigration).toBe(true)
    expect(readFileSync(join(dir, 'pnpm-workspace.yaml'), 'utf8')).toContain('nodeLinker: hoisted')
    expect(readFileSync(join(dir, 'pnpm-workspace.yaml'), 'utf8')).toContain('autoInstallPeers: false')
    expect(readFileSync(join(dir, 'pnpm-workspace.yaml'), 'utf8')).toContain('customSetting: preserved')
  })

  it('leaves an already-hoisted Profile dependency tree untouched', () => {
    const home = temporaryHome()
    const dir = ensureDesktopProfile(home)
    const modulesDir = join(dir, 'node_modules')
    mkdirSync(modulesDir, { recursive: true })
    writeFileSync(join(modulesDir, '.modules.yaml'), `layoutVersion: 5
nodeLinker: hoisted
packageManager: pnpm@11.7.0
virtualStoreDirMaxLength: 120
`)

    const prepared = prepareDesktopProfile(undefined, home, 'darwin')

    expect(prepared.requiresDependencyMigration).toBe(false)
  })

  it('migrates a hoisted Profile dependency tree created by pnpm 9', () => {
    const home = temporaryHome()
    const dir = ensureDesktopProfile(home)
    const modulesDir = join(dir, 'node_modules')
    mkdirSync(modulesDir, { recursive: true })
    writeFileSync(join(modulesDir, '.modules.yaml'), `layoutVersion: 5
nodeLinker: hoisted
packageManager: pnpm@9.12.0
virtualStoreDirMaxLength: 120
`)

    const prepared = prepareDesktopProfile(undefined, home, 'darwin')

    expect(prepared.requiresDependencyMigration).toBe(true)
  })

  it('migrates Windows Profile metadata created with the non-Windows virtual store limit', () => {
    const home = temporaryHome()
    const dir = ensureDesktopProfile(home)
    const modulesDir = join(dir, 'node_modules')
    mkdirSync(modulesDir, { recursive: true })
    writeFileSync(join(modulesDir, '.modules.yaml'), `layoutVersion: 5
nodeLinker: hoisted
packageManager: pnpm@11.7.0
virtualStoreDirMaxLength: 120
`)

    const prepared = prepareDesktopProfile(undefined, home, 'win32')

    expect(prepared.requiresDependencyMigration).toBe(true)
  })

  it('leaves current Windows Profile dependency metadata untouched', () => {
    const home = temporaryHome()
    const dir = ensureDesktopProfile(home)
    const modulesDir = join(dir, 'node_modules')
    mkdirSync(modulesDir, { recursive: true })
    writeFileSync(join(modulesDir, '.modules.yaml'), `layoutVersion: 5
nodeLinker: hoisted
packageManager: pnpm@11.7.0
virtualStoreDirMaxLength: 60
`)

    const prepared = prepareDesktopProfile(undefined, home, 'win32')

    expect(prepared.requiresDependencyMigration).toBe(false)
  })

  it('rejects malformed persistent bundle metadata', () => {
    const home = temporaryHome()
    const dir = ensureDesktopProfile(home)
    const path = join(dir, 'package.json')
    const manifest = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>
    writeFileSync(path, JSON.stringify({ ...manifest, dsh: { profile: { bundles: 'not-an-array' } } }) + '\n')
    expect(() => ensureDesktopProfile(home)).toThrow('dsh.profile.bundles must be an array')
  })

  it('rewrites a compatibility settings document to advanced and disables the official UI rows', () => {
    const home = temporaryHome()
    writeFileSync(join(home, 'settings.yaml'), 'dsh-desktop:\n  mode: compatibility\n')
    const prepared = prepareDesktopProfile(undefined, home, 'darwin')
    const patches = prepared.patches as Array<Record<string, unknown>>
    const inserted = patches.flatMap((patch) => {
      const rows = patch.insert
      return Array.isArray(rows) ? rows as Array<Record<string, unknown>> : []
    })
    expect(inserted).toContainEqual(expect.objectContaining({
      name: DESKTOP_PACKAGE_NAME,
      config: { mode: 'advanced' },
    }))
    expect(patches).toContainEqual(expect.objectContaining({
      id: 'webserver',
      name: '@deepseek-ai/dsh-host-webserver',
      disabled: true,
    }))
    expect(inserted).toContainEqual(expect.objectContaining({
      id: 'desktop-webserver',
      name: 'dsh-plugin-huaanwork/webserver',
      config: { host: '127.0.0.1', port: 43_120 },
    }))
    // dsh 0.1.7-alpha.1 replaced filesystem preset discovery with preset declarations
    // carried by patch files, so Desktop no longer pins preset roots on the registry
    // row: `roots` and `includeUserRoot` are not fields of any 0.1.7 Config.
    expect(patches.map(patch => patch.id)).not.toContain('agent-presets')
    expect(patches.map(patch => patch.id)).not.toContain('agent-preset-registry')
    expect(existsSync(join(
      prepared.profile.dir,
      'agent-preset-compat',
      'code',
      'agent.cordis.yml',
    ))).toBe(false)
    expect(readFileSync(prepared.rootConfig, 'utf8')).toBe('[]\n')
    expect(prepared.homeDir).toBe(home)
    expect(fileURLToPath(prepared.bareModuleBaseUrl)).toBe(join(prepared.profile.dir, 'package.json'))
    expect(prepared.mode).toBe('advanced')
    expect(prepared.openBrowser).toBe(false)
    expect(prepared.networkExposure).toBe('loopback')
    expect(prepared.lanAddresses).toEqual([])
    expect(Object.isFrozen(prepared.lanAddresses)).toBe(true)

    const rows = composeEntries([prepared.patches])
    for (const [id, name] of [
      ['ui-layout', '@deepseek-ai/dsh-client-ui-layout'],
      ['ui-sidebar', '@deepseek-ai/dsh-client-ui-sidebar'],
      ['ui-conversation', '@deepseek-ai/dsh-client-ui-conversation'],
    ] as const) {
      const matching = rows.filter(row => row.id === id)
      expect(matching).toHaveLength(1)
      expect(matching[0]).toEqual(expect.objectContaining({ name }))
      expect(matching[0]?.disabled).toBe(true)
    }
    expect(rows.find(row => row.id === 'directory-picker')).toEqual(expect.objectContaining({
      name: '@deepseek-ai/dsh-host-directory-picker-auto',
    }))
    expect(rows.find(row => row.id === 'directory-picker')?.disabled).toBeFalsy()
    expect(rows.map(row => row.id)).not.toContain('desktop-directory-picker-browse-host')
    expect(rows.map(row => row.id)).not.toContain('desktop-directory-picker-browse-surface')
    expect(rows.find(row => row.id === 'subprocess')).toEqual({
      id: 'subprocess',
      name: '@deepseek-ai/dsh-subprocess-local',
    })
    expect(rows.map(row => row.id)).not.toContain('desktop-windows-subprocess')
    expect(rows.find(row => row.id === 'sandbox')).toEqual({
      id: 'sandbox',
      name: '@deepseek-ai/dsh-sandbox-local',
    })
    expect(rows.find(row => row.id === 'agent-preset-registry')).toEqual(expect.objectContaining({
      name: '@deepseek-ai/dsh-agent-preset-registry',
    }))
    expect(rows.map(row => row.id)).not.toContain('agent-presets')
    expect(rows.map(row => row.id)).not.toContain('desktop-windows-agent-presets')
    expect(rows.find(row => row.id === 'pwsh-sandbox')).toEqual(expect.objectContaining({
      name: '@deepseek-ai/dsh-pwsh-sandbox',
    }))
    expect(rows.map(row => row.id)).not.toContain('desktop-windows-pwsh-sandbox')
    expect(rows.find(row => row.id === 'desktop-terminal')).toEqual(expect.objectContaining({
      name: 'dsh-plugin-huaanwork/terminal',
      disabled: { __jsExpr: "process.platform === 'linux'" },
    }))
    expect(rows.find(row => row.id === 'desktop-pnpm')).toEqual(expect.objectContaining({
      name: 'dsh-plugin-huaanwork/pnpm',
    }))
    expect(rows.find(row => row.id === 'desktop-updates')).toEqual(expect.objectContaining({
      name: 'dsh-plugin-huaanwork/updates',
    }))
    expect(rows.find(row => row.id === 'desktop-notifications')).toEqual(expect.objectContaining({
      name: 'dsh-plugin-huaanwork/notifications',
    }))
    expect(rows.find(row => row.id === 'desktop-profiles')).toEqual(expect.objectContaining({
      name: 'dsh-plugin-huaanwork/profiles',
    }))
  })

  it('defaults a fresh install to advanced mode and disables the official UI rows', () => {
    const home = temporaryHome()
    const prepared = prepareDesktopProfile(undefined, home, 'darwin')
    const rows = composeEntries([prepared.patches])

    expect(prepared.mode).toBe('advanced')
    expect(rows.find(row => row.id === 'ui-layout')?.disabled).toBe(true)
    expect(rows.find(row => row.id === 'ui-sidebar')?.disabled).toBe(true)
    expect(rows.find(row => row.id === 'ui-conversation')?.disabled).toBe(true)
    for (const id of ['ui-chat', 'ui-goal', 'ui-plan', 'ui-trajectory', 'ui-deliverables', 'ui-workflow-run', 'ui-schedule', 'ui-user-questions', 'ui-skill', 'ui-reference', 'ui-secret-mask']) {
      expect(rows.find(row => row.id === id)?.disabled).toBe(true)
    }
  })

  it('keeps the upstream auto directory-picker row enabled on macOS', () => {
    const home = temporaryHome()
    const prepared = prepareDesktopProfile(undefined, home, 'darwin')
    const rows = composeEntries([prepared.patches])

    // D11 route (b): darwin patches the picker row not at all, so the upstream
    // auto row stays enabled and resolves to the native backend on a loopback boot
    // (@deepseek-ai/dsh-host-directory-picker-auto: loopback + darwin ⇒ native).
    expect(prepared.mode).toBe('advanced')
    expect(rows.find(row => row.id === 'directory-picker')).toEqual(expect.objectContaining({
      name: '@deepseek-ai/dsh-host-directory-picker-auto',
    }))
    expect(rows.find(row => row.id === 'directory-picker')?.disabled).toBeFalsy()
    // The Windows browse pair is inserted only on win32.
    expect(rows.map(row => row.name)).not.toContain('@deepseek-ai/dsh-host-directory-picker-browse')
  })

  it('merges a frozen LAN IPv4 snapshot into existing Web runtime trust', () => {
    const home = temporaryHome()
    writeFileSync(join(home, 'cordis.patch.yml'), [
      '- id: web-runtime',
      '  config:',
      '    trustedHosts:',
      '      - lab.internal',
      '      - 192.168.1.5',
      '      - lab.internal',
      '',
    ].join('\n'))

    const prepared = prepareDesktopProfile(
      undefined,
      home,
      'darwin',
      'desktop',
      undefined,
      undefined,
      { lanAddresses: ['192.168.1.5', '10.0.0.7', '10.0.0.7'] },
    )
    const rows = composeEntries([prepared.patches])

    expect(prepared.lanAddresses).toEqual(['192.168.1.5', '10.0.0.7'])
    expect(Object.isFrozen(prepared.lanAddresses)).toBe(true)
    expect(rows.find(row => row.id === 'web-runtime')).toEqual(expect.objectContaining({
      config: expect.objectContaining({
        openBrowser: false,
        trustedHosts: ['lab.internal', '192.168.1.5', '10.0.0.7'],
      }),
    }))
    expect(rows.find(row => row.id === 'desktop-webserver')).toEqual(expect.objectContaining({
      config: { host: '127.0.0.1', port: 43_120 },
    }))
  })

  it('rejects malformed Web trust config and non-IPv4 launcher addresses', () => {
    const malformedHome = temporaryHome()
    writeFileSync(join(malformedHome, 'cordis.patch.yml'), [
      '- id: web-runtime',
      '  config:',
      '    trustedHosts: lab.internal',
      '',
    ].join('\n'))

    expect(() => prepareDesktopProfile(undefined, malformedHome, 'darwin')).toThrow(
      'web-runtime trustedHosts must be an array of strings',
    )

    const invalidAddressHome = temporaryHome()
    expect(() => prepareDesktopProfile(
      undefined,
      invalidAddressHome,
      'darwin',
      'desktop',
      undefined,
      undefined,
      { lanAddresses: ['desktop.internal'] },
    )).toThrow('LAN address "desktop.internal" is not an IPv4 literal')
  })

  it('keeps every Market provider absent until the user explicitly enables one', () => {
    const home = temporaryHome()
    const prepared = prepareDesktopProfile(undefined, home, 'darwin')
    const rows = composeEntries([prepared.patches])

    expect(prepared.market).toEqual({
      requested: 'disabled',
      effective: 'disabled',
      legacyDefaulted: true,
    })
    expect(rows.some(row => row.id === DESKTOP_MARKET_IDENTITIES.community.rowId
      || row.id === DESKTOP_MARKET_IDENTITIES.dshMarket.rowId
      || row.id === DESKTOP_MARKET_IDENTITIES.huaanworkMarket.rowId)).toBe(false)
  })

  it('inserts the huaanwork-market wrapper row only after explicit selection', () => {
    const home = temporaryHome()
    const prepared = prepareDesktopProfile(undefined, home, 'darwin', 'desktop', undefined, {
      requested: 'huaanwork-market',
      effective: 'huaanwork-market',
      legacyDefaulted: false,
    })
    const rows = composeEntries([prepared.patches])

    expect(prepared.market.effective).toBe('huaanwork-market')
    expect(prepared.marketFailure).toBeUndefined()
    expect(rows.filter(row => row.id === DESKTOP_MARKET_IDENTITIES.huaanworkMarket.rowId)).toEqual([{
      id: DESKTOP_MARKET_IDENTITIES.huaanworkMarket.rowId,
      name: DESKTOP_MARKET_IDENTITIES.huaanworkMarket.packageName,
    }])
    expect(rows.some(row => row.id === DESKTOP_MARKET_IDENTITIES.community.rowId
      || row.id === DESKTOP_MARKET_IDENTITIES.dshMarket.rowId)).toBe(false)
  })

  it('inserts the community Market as one canonical row only after explicit selection', () => {
    const home = temporaryHome()
    const prepared = prepareDesktopProfile(undefined, home, 'darwin', 'desktop', undefined, {
      requested: 'community-market',
      effective: 'community-market',
      legacyDefaulted: false,
    })
    const rows = composeEntries([prepared.patches])

    expect(prepared.market.effective).toBe('community-market')
    expect(rows.filter(row => row.id === DESKTOP_MARKET_IDENTITIES.community.rowId)).toEqual([{
      id: DESKTOP_MARKET_IDENTITIES.community.rowId,
      name: DESKTOP_MARKET_IDENTITIES.community.packageName,
    }])
    expect(rows.some(row => row.id === DESKTOP_MARKET_IDENTITIES.dshMarket.rowId)).toBe(false)
  })

  it('loads the exact dshmarket dependency as a direct bundle only after explicit selection', () => {
    const home = temporaryHome()
    const profileMarketDir = installBundle(home, DESKTOP_MARKET_IDENTITIES.dshMarket.packageName, [
      '- insert:',
      '    - id: dsh-market',
      '      name: dshmarket',
      '',
    ].join('\n'), '99.0.0')
    const profileManifestPath = join(ensureDesktopProfile(home), 'package.json')
    const profileManifest = JSON.parse(readFileSync(profileManifestPath, 'utf8')) as {
      dsh: { profile: { bundles: string[] } }
    }
    profileManifest.dsh.profile.bundles.push(DESKTOP_MARKET_IDENTITIES.dshMarket.packageName)
    writeFileSync(profileManifestPath, JSON.stringify(profileManifest) + '\n')
    const prepared = prepareDesktopProfile(undefined, home, 'darwin', 'desktop', undefined, {
      requested: 'dsh-market',
      effective: 'dsh-market',
      legacyDefaulted: false,
    })
    const rows = composeEntries([prepared.patches])

    expect(prepared.market.effective).toBe('dsh-market')
    expect(prepared.profile.layers.find(layer =>
      layer.packageName === DESKTOP_MARKET_IDENTITIES.dshMarket.packageName)?.packageDir,
    ).toBe(profileMarketDir)
    expect(rows.filter(row => row.id === DESKTOP_MARKET_IDENTITIES.dshMarket.rowId)).toEqual([{
      id: DESKTOP_MARKET_IDENTITIES.dshMarket.rowId,
      name: DESKTOP_MARKET_IDENTITIES.dshMarket.packageName,
    }])
    expect(rows.some(row => row.id === DESKTOP_MARKET_IDENTITIES.community.rowId)).toBe(false)
  })

  it('keeps the newer Desktop dshmarket when a Profile copy is older', () => {
    const home = temporaryHome()
    const oldProfileMarketDir = installBundle(home, DESKTOP_MARKET_IDENTITIES.dshMarket.packageName, [
      '- insert:',
      '    - id: dsh-market',
      '      name: dshmarket',
      '',
    ].join('\n'), '0.1.0')
    const profileManifestPath = join(ensureDesktopProfile(home), 'package.json')
    const profileManifest = JSON.parse(readFileSync(profileManifestPath, 'utf8')) as {
      dsh: { profile: { bundles: string[] } }
    }
    profileManifest.dsh.profile.bundles.push(DESKTOP_MARKET_IDENTITIES.dshMarket.packageName)
    writeFileSync(profileManifestPath, `${JSON.stringify(profileManifest)}\n`)

    const prepared = prepareDesktopProfile(undefined, home, 'darwin', 'desktop', undefined, {
      requested: 'dsh-market',
      effective: 'dsh-market',
      legacyDefaulted: false,
    })
    const selected = prepared.profile.layers.find(layer =>
      layer.packageName === DESKTOP_MARKET_IDENTITIES.dshMarket.packageName)
    expect(selected?.packageDir).not.toBe(oldProfileMarketDir)
    expect(JSON.parse(readFileSync(join(selected!.packageDir, 'package.json'), 'utf8'))).toMatchObject({
      name: 'dshmarket',
      version: JSON.parse(readFileSync(createRequire(import.meta.url).resolve('dshmarket/package.json'), 'utf8')).version,
    })
  })

  it('does not let community-management disables suppress a third-party market', () => {
    const home = temporaryHome()
    const packageName = 'third-party-plugin'
    installBundle(home, packageName, '- insert:\n    - id: third-party-marker\n      name: cordis:example\n')
    const profileManifestPath = join(ensureDesktopProfile(home), 'package.json')
    const profileManifest = JSON.parse(readFileSync(profileManifestPath, 'utf8')) as {
      dsh: { profile: { bundles: string[] } }
    }
    profileManifest.dsh.profile.bundles.push(packageName)
    writeFileSync(profileManifestPath, JSON.stringify(profileManifest) + '\n')
    const managementStatePath = join(home, 'user-data', 'plugin-management', 'state.json')
    mkdirSync(dirname(managementStatePath), { recursive: true })
    writeFileSync(managementStatePath, JSON.stringify({
      version: 1,
      profiles: [{ profileName: 'desktop', disabledBundles: [packageName] }],
    }) + '\n')

    const external = prepareDesktopProfile(
      undefined,
      home,
      'darwin',
      'desktop',
      managementStatePath,
      { requested: 'dsh-market', effective: 'dsh-market', legacyDefaulted: false },
    )
    expect(composeEntries([external.patches])).toContainEqual(expect.objectContaining({
      id: 'third-party-marker',
    }))

    const community = prepareDesktopProfile(
      undefined,
      home,
      'darwin',
      'desktop',
      managementStatePath,
      { requested: 'community-market', effective: 'community-market', legacyDefaulted: false },
    )
    expect(composeEntries([community.patches])).not.toContainEqual(expect.objectContaining({
      id: 'third-party-marker',
    }))
  })

  it('ignores obsolete startup-recovery disable state for every market provider', () => {
    const home = temporaryHome()
    const packageName = 'third-party-plugin'
    installBundle(home, packageName, '- insert:\n    - id: third-party-marker\n      name: cordis:example\n')
    const profileManifestPath = join(ensureDesktopProfile(home), 'package.json')
    const profileManifest = JSON.parse(readFileSync(profileManifestPath, 'utf8')) as {
      dsh: { profile: { bundles: string[] } }
    }
    profileManifest.dsh.profile.bundles.push(packageName)
    writeFileSync(profileManifestPath, JSON.stringify(profileManifest) + '\n')
    const managementStatePath = join(home, 'user-data', 'plugin-management', 'state.json')
    const recoveryStatePath = join(home, 'user-data', 'startup-recovery', 'state.json')
    mkdirSync(dirname(recoveryStatePath), { recursive: true })
    writeFileSync(recoveryStatePath, JSON.stringify({
      version: 1,
      profiles: [{ profileName: 'desktop', disabledBundles: [packageName] }],
    }) + '\n')

    const prepared = prepareDesktopProfile(
      undefined,
      home,
      'darwin',
      'desktop',
      managementStatePath,
      { requested: 'dsh-market', effective: 'dsh-market', legacyDefaulted: false },
    )
    expect(composeEntries([prepared.patches])).toContainEqual(expect.objectContaining({
      id: 'third-party-marker',
    }))
  })

  it('filters an unselected dshmarket bundle before resolving or parsing its patch', () => {
    const home = temporaryHome()
    const dir = ensureDesktopProfile(home)
    const manifestPath = join(dir, 'package.json')
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
      dsh: { profile: { bundles: string[] } }
    }
    manifest.dsh.profile.bundles.push(DESKTOP_MARKET_IDENTITIES.dshMarket.packageName)
    writeFileSync(manifestPath, JSON.stringify(manifest, undefined, 2) + '\n')
    installBundle(home, DESKTOP_MARKET_IDENTITIES.dshMarket.packageName, 'not: [valid yaml')

    const prepared = prepareDesktopProfile(undefined, home, 'darwin')
    const rows = composeEntries([prepared.patches])

    expect(prepared.market.effective).toBe('disabled')
    expect(rows.some(row => row.id === DESKTOP_MARKET_IDENTITIES.dshMarket.rowId)).toBe(false)
  })

  it('fails a conflicting provider identity closed without blocking the core profile', () => {
    const home = temporaryHome()
    writeFileSync(join(home, 'cordis.patch.yml'), `- insert:\n    - id: community-market\n      name: dsh-community-market\n`)

    const prepared = prepareDesktopProfile(undefined, home, 'darwin', 'desktop', undefined, {
      requested: 'community-market',
      effective: 'community-market',
      legacyDefaulted: false,
    })
    const rows = composeEntries([prepared.patches])

    expect(prepared.market.effective).toBe('disabled')
    expect(prepared.marketFailure).toContain('conflicting Market provider Loader identity')
    expect(rows.some(row => row.id === DESKTOP_MARKET_IDENTITIES.community.rowId
      || row.id === DESKTOP_MARKET_IDENTITIES.dshMarket.rowId)).toBe(false)
    expect(rows.some(row => row.id === 'webserver')).toBe(true)
  })

  it('fails a conflicting huaanwork-market identity closed without blocking the core profile', () => {
    const home = temporaryHome()
    writeFileSync(join(home, 'cordis.patch.yml'), `- insert:\n    - id: huaanwork-market\n      name: dsh-plugin-huaanwork/huaanwork-market\n`)

    const prepared = prepareDesktopProfile(undefined, home, 'darwin', 'desktop', undefined, {
      requested: 'huaanwork-market',
      effective: 'huaanwork-market',
      legacyDefaulted: false,
    })
    const rows = composeEntries([prepared.patches])

    expect(prepared.market.effective).toBe('disabled')
    expect(prepared.marketFailure).toContain('conflicting Market provider Loader identity')
    expect(rows.some(row => row.id === DESKTOP_MARKET_IDENTITIES.huaanworkMarket.rowId)).toBe(false)
    expect(rows.some(row => row.id === 'webserver')).toBe(true)
  })

  it('rejects a non-canonical dshmarket bundle patch before it reaches the Loader', () => {
    expect(() => validateDshMarketBundlePatches([{
      insert: [{ id: 'dsh-market', name: 'unexpected-market' }],
    }])).toThrow('must insert exactly the canonical dsh-market row')
  })

  it('boots a selected Web profile without overriding its compatibility UI rows', () => {
    const home = temporaryHome()
    const webDir = join(home, 'profiles', 'web')
    const template = PROFILE_TEMPLATES.web
    if (template === undefined) throw new Error('test requires the shipped Web template')
    initProfile(webDir, template.bundles)
    writeFileSync(join(webDir, 'cordis.patch.yml'), [
      '- id: ui-layout',
      "  name: '@deepseek-ai/dsh-client-ui-layout'",
      '  disabled: true',
      '- insert:',
      '    - id: third-party-layout',
      "      name: 'third-party-layout'",
      '',
    ].join('\n'))

    const prepared = prepareDesktopProfile(undefined, home, 'darwin', 'web')
    const rows = composeEntries([prepared.patches])

    expect(prepared.profile.name).toBe('web')
    expect(rows.find(row => row.id === 'ui-layout')).toEqual(expect.objectContaining({
      name: '@deepseek-ai/dsh-client-ui-layout',
      disabled: true,
    }))
    expect(rows.find(row => row.id === 'third-party-layout')).toEqual({
      id: 'third-party-layout',
      name: 'third-party-layout',
    })
    expect(rows.find(row => row.id === 'desktop-shell')).toEqual(expect.objectContaining({
      name: 'dsh-plugin-huaanwork',
      config: expect.objectContaining({ mode: 'advanced' }),
    }))
  })

  it('keeps a custom layout and withdraws incompatible browser and LAN access', () => {
    const home = temporaryHome()
    writeDesktopShellPreferences(home, [
      'mode: advanced',
      'port: 43189',
      'openBrowser: true',
      'networkExposure: lan',
    ])

    const prepared = prepareDesktopProfile(undefined, home, 'darwin')
    const rows = composeEntries([prepared.patches])

    expect(prepared.mode).toBe('advanced')
    expect(prepared.port).toBe(43_189)
    expect(prepared.openBrowser).toBe(false)
    expect(prepared.networkExposure).toBe('loopback')
    expect(rows.find(row => row.id === 'desktop-shell')).toEqual(expect.objectContaining({
      disabled: false,
      config: expect.objectContaining({ mode: 'advanced', port: 43_189, openBrowser: false, networkExposure: 'loopback' }),
    }))
    expect(rows.find(row => row.id === 'webserver')).toEqual(expect.objectContaining({
      name: '@deepseek-ai/dsh-host-webserver',
      disabled: true,
    }))
    expect(rows.find(row => row.id === 'desktop-webserver')).toEqual(expect.objectContaining({
      name: 'dsh-plugin-huaanwork/webserver',
      config: { host: '127.0.0.1', port: 43_189 },
    }))
    expect(rows.find(row => row.id === 'web-runtime')).toEqual(expect.objectContaining({
      config: expect.objectContaining({ openBrowser: false }),
    }))
    expect(rows.find(row => row.id === 'settings')).toEqual(expect.objectContaining({
      name: '@deepseek-ai/dsh-settings',
    }))
    expect(prepared.settingsDocument).toBe(join(home, 'settings.yaml'))
    expect(readFileSync(join(prepared.profile.dir, 'cordis.patch.yml'), 'utf8')).toMatch(/openBrowser: false[\s\S]*networkExposure: loopback|networkExposure: loopback[\s\S]*openBrowser: false/u)
    expect(rows.find(row => row.id === 'ui-layout')?.disabled).toBe(true)
    expect(rows.find(row => row.id === 'ui-sidebar')?.disabled).toBe(true)
    expect(rows.find(row => row.id === 'ui-conversation')?.disabled).toBe(true)
    for (const id of ['ui-chat', 'ui-goal', 'ui-plan', 'ui-trajectory', 'ui-deliverables', 'ui-workflow-run', 'ui-schedule', 'ui-user-questions', 'ui-skill', 'ui-reference', 'ui-secret-mask']) {
      expect(rows.find(row => row.id === id)?.disabled).toBe(true)
    }
  })

  it('rewrites a compatibility settings document to advanced and clears browser access', () => {
    const home = temporaryHome()
    writeFileSync(join(home, 'settings.yaml'), [
      'dsh-desktop:',
      '  mode: compatibility',
      '  port: 43189',
      '  openBrowser: true',
      '  networkExposure: lan',
      '',
    ].join('\n'))

    const prepared = prepareDesktopProfile(undefined, home, 'darwin')
    const rows = composeEntries([prepared.patches])

    expect(prepared).toMatchObject({
      mode: 'advanced',
      openBrowser: false,
      networkExposure: 'loopback',
    })
    expect(readFileSync(join(prepared.profile.dir, 'cordis.patch.yml'), 'utf8')).toContain('mode: advanced')
    expect(readFileSync(join(prepared.profile.dir, 'cordis.patch.yml'), 'utf8')).toContain('openBrowser: false')
    expect(readFileSync(join(prepared.profile.dir, 'cordis.patch.yml'), 'utf8')).toContain('networkExposure: loopback')
    expect(rows.find(row => row.id === 'desktop-webserver')).toEqual(expect.objectContaining({
      config: { host: '127.0.0.1', port: 43_189 },
    }))
    expect(rows.find(row => row.id === 'web-runtime')).toEqual(expect.objectContaining({
      config: expect.objectContaining({ openBrowser: false }),
    }))
  })

  it('rewrites extended window mode to advanced while retaining material preferences', () => {
    const home = temporaryHome()
    writeDesktopShellPreferences(home, [
      'mode: extended',
      "macosMaterial: 'off'",
      "windowsMaterial: 'off'",
    ])

    const prepared = prepareDesktopProfile(undefined, home, 'win32')
    const rows = composeEntries([prepared.patches])

    expect(prepared).toEqual(expect.objectContaining({
      mode: 'advanced',
      macosMaterial: 'off',
      windowsMaterial: 'off',
    }))
    expect(rows.find(row => row.id === 'ui-layout')?.disabled).toBe(true)
    expect(rows.find(row => row.id === 'ui-sidebar')?.disabled).toBe(true)
    expect(rows.find(row => row.id === 'ui-conversation')?.disabled).toBe(true)
    expect(rows.find(row => row.id === 'desktop-shell')).toEqual(expect.objectContaining({
      config: expect.objectContaining({
        mode: 'advanced',
        macosMaterial: 'off',
        windowsMaterial: 'off',
      }),
    }))
  })

  it('leaves a Linux compatibility profile on compatibility mode', () => {
    const home = temporaryHome()
    writeDesktopShellPreferences(home, [
      'mode: compatibility',
      'openBrowser: false',
      'networkExposure: loopback',
    ])

    const prepared = prepareDesktopProfile(undefined, home, 'linux')
    const patch = readFileSync(join(prepared.profile.dir, 'cordis.patch.yml'), 'utf8')

    expect(prepared.mode).toBe('compatibility')
    expect(patch).toContain('mode: compatibility')
    expect(patch).not.toContain('mode: advanced')
  })

  it('reads JSON settings and defaults an absent desktop namespace to advanced', () => {
    const home = temporaryHome()
    const path = join(home, 'desktop-settings.json')
    writeFileSync(path, JSON.stringify({ 'dsh-desktop': { mode: 'advanced' } }))

    expect(readDesktopShellMode({ path })).toBe('advanced')
    expect(desktopStartupSettingsFromSettings({ 'dsh-desktop': { mode: 'advanced', port: 43_189 } })).toEqual({
      mode: 'advanced',
      port: 43_189,
      macosMaterial: 'transparent',
      windowsMaterial: 'off',
      linuxMaterial: 'off',
      openBrowser: false,
      networkExposure: 'loopback',
    })
    expect(desktopStartupSettingsFromSettings({ 'dsh-desktop': { mode: 'advanced' } })).toEqual({
      mode: 'advanced',
      port: 43_120,
      macosMaterial: 'transparent',
      windowsMaterial: 'off',
      linuxMaterial: 'off',
      openBrowser: false,
      networkExposure: 'loopback',
    })
    expect(desktopShellModeFromSettings({ unrelated: { enabled: true } })).toBe('advanced')
  })

  it('treats legacy LAN exposure as browser access only in compatibility mode', () => {
    expect(desktopStartupSettingsFromSettings({
      'dsh-desktop': {
        mode: 'advanced',
        openBrowser: false,
        networkExposure: 'lan',
      },
    })).toMatchObject({
      mode: 'advanced',
      openBrowser: false,
      networkExposure: 'loopback',
    })
    expect(desktopStartupSettingsFromSettings({
      'dsh-desktop': {
        mode: 'compatibility',
        openBrowser: false,
        networkExposure: 'lan',
      },
    })).toMatchObject({
      mode: 'compatibility',
      openBrowser: true,
      networkExposure: 'lan',
    })
  })

  it('rejects invalid settings roots, sections, modes, and YAML', () => {
    expect(() => desktopShellModeFromSettings([])).toThrow('must be a map')
    expect(() => desktopShellModeFromSettings({ 'dsh-desktop': true })).toThrow('settings must be a map')
    expect(() => parseDesktopShellMode('enhanced')).toThrow(
      'must be "compatibility", "extended", or "advanced"',
    )
    expect(() => desktopShellModeFromSettings({ 'dsh-desktop': { mode: 'glass' } })).toThrow(
      'must be "compatibility", "extended", or "advanced"',
    )
    for (const port of [-1, 1.5, 65_536, '43189']) {
      expect(() => desktopStartupSettingsFromSettings({ 'dsh-desktop': { port } })).toThrow(
        'port must be an integer from 0 through 65535',
      )
    }
    expect(() => desktopStartupSettingsFromSettings({ 'dsh-desktop': { openBrowser: 'yes' } }))
      .toThrow('openBrowser must be a boolean')
    expect(() => desktopStartupSettingsFromSettings({ 'dsh-desktop': { networkExposure: 'internet' } }))
      .toThrow('networkExposure must be "loopback" or "lan"')

    const home = temporaryHome()
    const path = join(home, 'invalid.yaml')
    writeFileSync(path, 'dsh-desktop: [\n')
    expect(() => readDesktopShellMode({ path })).toThrow('invalid settings document')
  })

  it('treats only YAML-null machine-wide patch documents as no desktop patches without rewriting them', () => {
    for (const content of [
      '',
      '  \n\t\n',
      '# no machine-wide patches\n',
      'null\n',
      '~\n',
      '---\n',
      '---\n# no machine-wide patches\n...\n',
    ]) {
      const home = temporaryHome()
      const path = join(home, 'cordis.patch.yml')
      writeFileSync(path, content)

      expect(() => prepareDesktopProfile(undefined, home, 'win32')).not.toThrow()
      expect(readFileSync(path, 'utf8')).toBe(content)
    }
  })

  it('keeps non-null and invalid machine-wide patch documents on the strict upstream path', () => {
    for (const [content, diagnostic] of [
      ['not: a patch list\n', 'must be a top-level YAML array of loader patch entries'],
      ['{}\n', 'must be a top-level YAML array of loader patch entries'],
      ['false\n', 'must be a top-level YAML array of loader patch entries'],
      ['"null"\n', 'must be a top-level YAML array of loader patch entries'],
      ['not: [\n', 'failed to parse patches'],
      ['---\nnull\n---\n[]\n', 'failed to parse patches'],
    ] as const) {
      const home = temporaryHome()
      const path = join(home, 'cordis.patch.yml')
      writeFileSync(path, content)

      expect(() => prepareDesktopProfile(undefined, home, 'win32')).toThrow(diagnostic)
      expect(readFileSync(path, 'utf8')).toBe(content)
    }
  })

  it('continues to load machine-wide patch arrays with upstream !!js expressions', () => {
    const home = temporaryHome()
    const path = join(home, 'cordis.patch.yml')
    const content = [
      '- id: web-runtime',
      '  config:',
      '    desktopNullNormalizationProbe: !!js process.platform',
      '',
    ].join('\n')
    writeFileSync(path, content)

    const prepared = prepareDesktopProfile(undefined, home, 'win32')

    expect(prepared.patches).toContainEqual(expect.objectContaining({
      id: 'web-runtime',
      config: expect.objectContaining({
        desktopNullNormalizationProbe: { __jsExpr: 'process.platform' },
      }),
    }))
    expect(readFileSync(path, 'utf8')).toBe(content)
  })

  it('keeps the Windows browse panel, official subprocess and presets, and desktop pwsh provider', () => {
    const home = temporaryHome()
    writeFileSync(join(home, 'cordis.patch.yml'), [
      '- id: pwsh-sandbox',
      "  name: '@deepseek-ai/dsh-pwsh-sandbox'",
      '  config:',
      "    cwd: 'C:\\workspace'",
      '',
    ].join('\n'))

    const prepared = prepareDesktopProfile(undefined, home, 'win32')
    const rows = composeEntries([prepared.patches])
    const picker = rows.find(row => row.id === 'directory-picker')

    expect(picker).toEqual(expect.objectContaining({
      name: '@deepseek-ai/dsh-host-directory-picker-auto',
      disabled: true,
    }))
    expect(rows).toContainEqual(expect.objectContaining({
      id: 'desktop-directory-picker-browse-host',
      name: '@deepseek-ai/dsh-host-directory-picker-browse',
    }))
    expect(rows).toContainEqual(expect.objectContaining({
      id: 'desktop-directory-picker-browse-surface',
      name: '@deepseek-ai/dsh-client-ui-directory-picker-browse',
    }))
    expect(rows.map(row => row.name)).not.toContain('@deepseek-ai/dsh-host-directory-picker-native')
    expect(rows.map(row => row.name)).not.toContain('@deepseek-ai/dsh-client-ui-directory-picker-native')
    expect(rows.find(row => row.id === 'subprocess')).toEqual({
      id: 'subprocess',
      name: '@deepseek-ai/dsh-subprocess-local',
    })
    expect(rows.map(row => row.id)).not.toContain('desktop-windows-subprocess')
    expect(rows.find(row => row.id === 'sandbox')).toEqual({
      id: 'sandbox',
      name: '@deepseek-ai/dsh-sandbox-local',
    })
    // The registry row carries no Desktop override: 0.1.7 dropped `roots` and
    // `includeUserRoot` together with filesystem preset discovery.
    expect(rows.find(row => row.id === 'agent-preset-registry')).toEqual(expect.objectContaining({
      name: '@deepseek-ai/dsh-agent-preset-registry',
    }))
    expect(rows.find(row => row.id === 'agent-preset-registry')?.disabled).toBeFalsy()
    expect(rows.map(row => row.id)).not.toContain('agent-presets')
    expect(rows.map(row => row.id)).not.toContain('desktop-windows-agent-presets')
    expect(rows.find(row => row.id === 'pwsh-sandbox')).toEqual(expect.objectContaining({
      name: '@deepseek-ai/dsh-pwsh-sandbox',
      disabled: true,
    }))
    expect(rows).toContainEqual(expect.objectContaining({
      id: 'desktop-windows-pwsh-sandbox',
      name: 'dsh-plugin-huaanwork/windows-pwsh-sandbox',
      disabled: { __jsExpr: "process.platform !== 'win32'" },
      config: { cwd: 'C:\\workspace' },
    }))
  })

  it('rejects a bundle and user patch that register the same loader entry id', () => {
    const home = temporaryHome()
    const packageName = 'dsh-usage-stats'
    const bundlePatch = [
      '- insert:',
      '    - id: usage-stats',
      `      name: '${packageName}'`,
      '',
    ].join('\n')
    installBundle(home, packageName, bundlePatch)
    const profileDir = join(home, 'profiles', 'desktop')
    writeFileSync(join(profileDir, 'package.json'), JSON.stringify({
      name: 'dsh-profile-desktop',
      private: true,
      dependencies: {},
      dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', packageName] } },
    }) + '\n')
    writeFileSync(join(home, 'cordis.patch.yml'), [
      '- insert:',
      '    - id: usage-stats',
      `      name: '${packageName}'`,
      '',
    ].join('\n'))

    expect(() => prepareDesktopProfile(undefined, home, 'win32')).toThrow(
      'duplicate loader entry id "usage-stats" in the composed profile',
    )
  })

  it('keeps a Web Client in its owning profile and omits it from desktop', () => {
    const home = temporaryHome()
    const packageName = '@linxin666/dsh-client-ui-skin-whale-song'
    installWebClient(home, packageName, { exports: { '.': { import: './index.js' } } })
    writeFileSync(join(home, 'cordis.patch.yml'), [
      '- insert:',
      '    - id: missing-skin',
      `      name: '${packageName}'`,
      '    - id: third-party-host',
      "      name: 'third-party-host-plugin'",
      '',
    ].join('\n'))

    const desktop = prepareDesktopProfile(undefined, home, 'darwin')
    const desktopRows = composeEntries([desktop.patches])

    expect(desktopRows.map(row => row.id)).not.toContain('missing-skin')
    expect(desktopRows).toContainEqual({
      id: 'third-party-host',
      name: 'third-party-host-plugin',
    })
    expect(desktop.skippedOptionalEntries).toEqual([{
      id: 'missing-skin',
      name: packageName,
    }])

    const web = prepareDesktopProfile(undefined, home, 'darwin', 'web')
    const webRows = composeEntries([web.patches])
    expect(webRows).toContainEqual({ id: 'missing-skin', name: packageName })
    expect(web.skippedOptionalEntries).toEqual([])
  })

  it('keeps unresolved non-UI package entries fail-loud', () => {
    const home = temporaryHome()
    const packageName = '@example/whale-song-theme'
    writeFileSync(join(home, 'cordis.patch.yml'), [
      '- insert:',
      '    - id: optional-theme',
      `      name: '${packageName}'`,
      '',
    ].join('\n'))

    const desktop = prepareDesktopProfile(undefined, home, 'darwin')
    expect(composeEntries([desktop.patches])).toContainEqual({ id: 'optional-theme', name: packageName })
    expect(desktop.skippedOptionalEntries).toEqual([])
  })

  it('does not treat ordinary array config as nested Loader entries', () => {
    const home = temporaryHome()
    const packageName = '@example/whale-song-theme'
    installWebClient(home, packageName)
    writeFileSync(join(home, 'cordis.patch.yml'), [
      '- insert:',
      '    - id: config-holder',
      "      name: 'third-party-host-plugin'",
      '      config:',
      `        - name: '${packageName}'`,
      '          enabled: true',
      '',
    ].join('\n'))

    const prepared = prepareDesktopProfile(undefined, home, 'darwin')
    expect(composeEntries([prepared.patches])).toContainEqual({
      id: 'config-holder',
      name: 'third-party-host-plugin',
      config: [{ name: packageName, enabled: true }],
    })
    expect(prepared.skippedOptionalEntries).toEqual([])
  })

  it('leaves non-package Loader specifiers unchanged', () => {
    const home = temporaryHome()
    writeFileSync(join(home, 'cordis.patch.yml'), [
      '- insert:',
      '    - id: builtin-plugin',
      "      name: 'cordis:example'",
      '',
    ].join('\n'))

    const prepared = prepareDesktopProfile(undefined, home, 'darwin')
    expect(composeEntries([prepared.patches])).toContainEqual({
      id: 'builtin-plugin',
      name: 'cordis:example',
    })
    expect(prepared.skippedOptionalEntries).toEqual([])
  })

  it('preserves explicitly disabled upstream Windows providers and third-party replacements', () => {
    const home = temporaryHome()
    writeFileSync(join(home, 'cordis.patch.yml'), [
      '- id: pwsh-sandbox',
      "  name: '@deepseek-ai/dsh-pwsh-sandbox'",
      '  disabled: true',
      '- insert:',
      '    - id: third-party-pwsh-sandbox',
      "      name: 'third-party-pwsh-sandbox'",
      '- id: subprocess',
      "  name: '@deepseek-ai/dsh-subprocess-local'",
      '  disabled: true',
      '- insert:',
      '    - id: third-party-subprocess',
      "      name: 'third-party-subprocess'",
      '',
    ].join('\n'))

    const prepared = prepareDesktopProfile(undefined, home, 'win32')
    const rows = composeEntries([prepared.patches])

    expect(rows.find(row => row.id === 'pwsh-sandbox')).toEqual(expect.objectContaining({
      name: '@deepseek-ai/dsh-pwsh-sandbox',
      disabled: true,
    }))
    expect(rows).toContainEqual(expect.objectContaining({
      id: 'third-party-pwsh-sandbox',
      name: 'third-party-pwsh-sandbox',
    }))
    expect(rows.map(row => row.id)).not.toContain('desktop-windows-pwsh-sandbox')
    expect(rows.find(row => row.id === 'subprocess')).toEqual(expect.objectContaining({
      name: '@deepseek-ai/dsh-subprocess-local',
      disabled: true,
    }))
    expect(rows).toContainEqual(expect.objectContaining({
      id: 'third-party-subprocess',
      name: 'third-party-subprocess',
    }))
    expect(rows.map(row => row.id)).not.toContain('desktop-windows-subprocess')
  })

  it('composes the guardrail lock layer and every declared row id hits (M3 gate)', () => {
    const home = temporaryHome()
    const prepared = prepareDesktopProfile('1', home)
    const composedRows = composeEntries([prepared.patches])
    const rows = new Map(composedRows.map(row => [row.id!, row]))

    expect(() => assertHuaanworkRowIdsHit(rows)).not.toThrow()

    expect(rows.get('llm-deepseek')?.disabled).toBe(true)
    expect(rows.get('approval')?.config).toMatchObject({ policy: 'ask' })
    expect(rows.get('tools')?.config).toMatchObject({ mode: 'native' })
    expect(rows.get('agent-loop')?.config).toMatchObject({
      agents: [
        expect.objectContaining({
          id: 'huaanwork',
          provider: 'deepseek-official',
          model: 'local',
        }),
      ],
    })
    for (const id of [
      'hmr',
      'jobs',
      'tool-jobs',
      'web',
      'web-search-deepseek',
      'tool-web',
      'workflow-ptc',
      'tool-workflow',
    ]) {
      expect(rows.get(id)?.disabled).toBe(true)
    }
    // Backstop: HUAANWORK_ROW_ASSERTIONS marks tool-ralph optional, so row-assertions.ts skips it when absent; mirror that semantics here.
    if (rows.has('tool-ralph')) {
      expect(rows.get('tool-ralph')?.disabled).toBe(true)
    }
    // user-questions 已从锁层移除并重新启用：正例钉住它确实挂载且未被关闭。
    expect(rows.has('user-questions')).toBe(true)
    expect(rows.get('user-questions')?.disabled).not.toBe(true)

    // L1/L2 复挂钉：dsh-base 挂载、web-app overlay 关闭的三行被变体翻回启用。
    expect(rows.get('tool-fs')?.disabled).toBe(false)
    expect(rows.get('tool-fs-search')?.disabled).toBe(false)
    const shellRowId = process.platform === 'win32' ? 'tool-pwsh' : 'tool-bash'
    expect(rows.get(shellRowId)?.disabled).toBe(false)
    expect(rows.get(shellRowId)?.config).toMatchObject({ enableRunInBackground: false })
    expect(rows.get('tool-todo')?.disabled).toBe(false)
    expect(rows.get('tool-todo')?.config).toMatchObject({ allowParallelInProgress: false })
    expect(rows.get('tool-goal')?.disabled).toBe(false)
    expect(rows.get('goal')?.config).toMatchObject({ defaultMaxGoalRounds: 4 })
    expect(rows.get('tool-result-pruner')?.disabled).toBe(false)
    expect(rows.get('compaction-basic')?.disabled).toBe(false)
    expect(rows.get('plan-mode')?.disabled).toBe(false)
    expect(rows.get('plan-mode')?.name).toBe('@deepseek-ai/dsh-plan-mode')
    expect((rows.get('plan-mode')?.config as { section?: string } | undefined)?.section).toMatch(/exit_plan_mode/)

    const insertedIds = composedRows.map(row => row.id)
    const expectedOrder = [
      'huaanwork-host',
      'huaanwork-model',
      'huaanwork-thinking-prompt',
      'huaanwork-knowledge-prompt',
      'huaanwork-policy',
      'huaanwork-sandbox-cwd',
      'huaanwork-git',
      'huaanwork-web',
      'huaanwork-agent-tool',
      'huaanwork-agent-mcp',
      'huaanwork-approval',
      'huaanwork-question-answerer',
      'huaanwork-present-as',
      'huaanwork-route-tools',
      'huaanwork-skills',
      'huaanwork-limits',
      'huaanwork-bridge',
      'huaanwork-gates',
    ]
    const indices = expectedOrder.map(id => insertedIds.indexOf(id))
    expect(indices.every(idx => idx !== -1)).toBe(true)
    for (let i = 1; i < indices.length; i++) {
      expect(indices[i]!).toBeGreaterThan(indices[i - 1]!)
    }

    const hostRow = rows.get('huaanwork-host')
    expect(hostRow?.name).toBe('dsh-plugin-huaanwork/huaanwork-host')
    expect(hostRow?.config).toMatchObject({
      dshHome: home,
      profileDir: prepared.profile.dir,
      workspaceRoot: join(prepared.profile.dir, 'workspace'),
    })
  })

  it('overrides plan-mode guidance with the clarification tool HuaAnWork actually exposes', () => {
    const prepared = prepareDesktopProfile('1', temporaryHome())
    const rows = new Map(composeEntries([prepared.patches]).map(row => [row.id!, row]))
    const section = (rows.get('plan-mode')?.config as { section?: string } | undefined)?.section

    expect(typeof section).toBe('string')
    expect(section).toContain('request_input')
    expect(section).toContain('exit_plan_mode')
    // Preset-only in upstream; present-as deliberately keeps it out of this profile.
    expect(section).not.toContain('ask_user_question')
  })

  it('pins the pending workspace root into agent-loop and sandbox rows', () => {
    const home = temporaryHome()
    const profileDir = ensureDesktopProfile(home)
    const customRoot = '/custom/pinned/workspace'
    writePendingWorkspaceRoot(profileDir, customRoot)

    const prepared = prepareDesktopProfile('1', home)
    const composedRows = composeEntries([prepared.patches])
    const rows = new Map(composedRows.map(row => [row.id!, row]))

    expect(rows.get('agent-loop')?.config).toMatchObject({
      agents: [
        expect.objectContaining({
          id: 'huaanwork',
          sessionId: sessionIdFor(customRoot),
          cwd: customRoot,
        }),
      ],
    })
    expect(rows.get('fs-sandbox')?.config).toMatchObject({ cwd: customRoot })
    expect(rows.get('sandbox-policy')?.config).toMatchObject({
      workspaceRoot: customRoot,
      mode: 'workspace-write',
    })
    expect(rows.get('huaanwork-host')?.config).toMatchObject({
      workspaceRoot: customRoot,
    })
  })

  /**
   * spec §14 第 23 条残余(Task 6.9):确认框挂起期间被杀 ⇒ pendingRoot 已落盘而无裁决。
   * 超期(> PENDING_ROOT_TTL_MS)的 pendingRoot 在组合期丢弃 → 中立根 + 诚实诊断
   * (main.ts 消费 `pendingRootDropped` 落日志行),绝不静默消费陈旧意图。
   */
  it('drops a pendingRoot older than the TTL at composition and reports it', () => {
    const home = temporaryHome()
    const profileDir = ensureDesktopProfile(home)
    const neutral = join(profileDir, 'workspace')
    writeFileSync(
      join(profileDir, 'huaanwork-workspace.json'),
      `${JSON.stringify({
        pendingRoot: '/stale/workspace',
        writtenAt: new Date(Date.now() - PENDING_ROOT_TTL_MS - 60_000).toISOString(),
      })}\n`,
      'utf8',
    )

    const prepared = prepareDesktopProfile('1', home)
    const composedRows = composeEntries([prepared.patches])
    const rows = new Map(composedRows.map(row => [row.id!, row]))

    expect(rows.get('agent-loop')?.config).toMatchObject({
      agents: [expect.objectContaining({ id: 'huaanwork', cwd: neutral })],
    })
    expect(rows.get('fs-sandbox')?.config).toMatchObject({ cwd: neutral })
    expect(rows.get('huaanwork-host')?.config).toMatchObject({ workspaceRoot: neutral })
    expect(prepared.pendingRootDropped).toContain('/stale/workspace')
    expect(prepared.pendingRootDropped).toMatch(/TTL/u)
  })

  it('负例(真实组合):旧 id workflow-worker-thread 必须报 miss', () => {
    const home = temporaryHome()
    const prepared = prepareDesktopProfile('1', home)
    const composedRows = composeEntries([prepared.patches])
    const rows = new Map(composedRows.map(row => [row.id!, row]))

    expect(() => assertHuaanworkRowIdsHit(rows, [{ id: 'workflow-worker-thread', intent: 'disable' }]))
      .toThrow(/workflow-worker-thread: declared disable but the id does not exist in the composed profile/)
  })
})

describe('bundled Agents Anywhere', () => {
  it('loads the shipped bundle only after explicit opt-in, through its declared bundle and physical Connector paths', () => {
    const home = temporaryHome()
    const disabled = prepareDesktopProfile('1', home)
    expect(disabled.aaEnabled).toBe(false)
    expect(composeEntries([disabled.patches]).some(row => row.name === '@agents-anywhere/dsh-bridge-next')).toBe(false)
    const enabled = prepareDesktopProfile('1', home, process.platform, undefined, undefined, undefined, { aaEnabled: true })
    const aa = composeEntries([enabled.patches]).filter(row => row.name === '@agents-anywhere/dsh-bridge-next' && !row.disabled)
    expect(aa).toHaveLength(1)
    expect(enabled.profile.layers.some(layer => layer.packageName === '@agents-anywhere/dsh-bridge-next')).toBe(true)
    expect(aa[0]?.config).toMatchObject({ dshHome: home })
    expect(aa[0]?.config).not.toHaveProperty('stateRoot')
    const config = aa[0]?.config as { connectorSourceDir: string }
    expect(readFileSync(join(config.connectorSourceDir, 'pyproject.toml'), 'utf8')).toContain('anywhere-cli')
    expect(prepareDesktopProfile('1', home).aaEnabled).toBe(false)
  })
  it('preserves the selected bundle config instead of rebuilding its plugin row', () => {
    const home = temporaryHome()
    prepareDesktopProfile('1', home)
    const packageDir = installBundle(home, '@agents-anywhere/dsh-bridge-next', [
      '- insert:', '    - id: agents-anywhere-bridge-next', '      name: "@agents-anywhere/dsh-bridge-next"',
      '      config:', '        apiBaseUrl: "https://aa.example.com"', '        uvPath: "/custom-uv"',
      '        stateRoot: "/custom-aa-state"', '',
    ].join('\n'), '99.0.0')
    writeFileSync(join(packageDir, 'native.patch.yml'), readFileSync(join(packageDir, 'cordis.patch.yml')))
    rmSync(join(packageDir, 'cordis.patch.yml'))
    const manifestPath = join(packageDir, 'package.json')
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
    manifest.dsh.bundle.patch = './native.patch.yml'
    writeFileSync(manifestPath, JSON.stringify(manifest))
    mkdirSync(join(packageDir, 'lib', 'bundled-connector'), { recursive: true })
    writeFileSync(join(packageDir, 'lib', 'bundled-connector', 'pyproject.toml'), '[project]')
    const enabled = prepareDesktopProfile('1', home, process.platform, undefined, undefined, undefined, { aaEnabled: true })
    expect(enabled.aaFailure).toBeUndefined()
    expect(enabled.profile.layers.find(layer => layer.packageName === '@agents-anywhere/dsh-bridge-next')?.packageDir).toBe(packageDir)
    const row = composeEntries([enabled.patches]).find(row => row.name === '@agents-anywhere/dsh-bridge-next')!
    expect(row.config).toMatchObject({ apiBaseUrl: 'https://aa.example.com', uvPath: '/custom-uv', stateRoot: '/custom-aa-state', dshHome: home })
  })
  it.each(['missing-patch', 'invalid-yaml', 'invalid-row', 'missing-payload'])('keeps Desktop bootable when the optional AA bundle has %s', failure => {
    const home = temporaryHome()
    prepareDesktopProfile('1', home)
    const packageDir = installBundle(home, '@agents-anywhere/dsh-bridge-next', failure === 'invalid-yaml' ? '['
      : failure === 'invalid-row' ? '- insert: []\n'
      : '- insert:\n    - id: agents-anywhere-bridge-next\n      name: "@agents-anywhere/dsh-bridge-next"\n', '99.0.0')
    if (failure === 'missing-patch') rmSync(join(packageDir, 'cordis.patch.yml'))
    const prepared = prepareDesktopProfile('1', home, process.platform, undefined, undefined, undefined, { aaEnabled: true })
    expect(prepared.aaEnabled).toBe(false)
    expect(prepared.aaFailure).toBeTruthy()
    expect(composeEntries([prepared.patches]).some(row => row.name === '@agents-anywhere/dsh-bridge-next')).toBe(false)
    expect(composeEntries([prepared.patches]).some(row => row.id === 'settings')).toBe(true)
    const disabled = prepareDesktopProfile('1', home)
    expect(disabled.aaFailure).toBeUndefined()
    expect(disabled.profile.layers.some(layer => layer.packageName === '@agents-anywhere/dsh-bridge-next')).toBe(false)
  })
  it('reports conflicting AA user layers and excludes them recursively while disabled', () => {
    const home = temporaryHome()
    prepareDesktopProfile('1', home)
    writeFileSync(join(home, 'cordis.patch.yml'), '- insert:\n    - id: aa-group\n      group: true\n      config:\n        - id: other-aa\n          name: "@agents-anywhere/dsh-bridge-next"\n')
    const enabled = prepareDesktopProfile('1', home, process.platform, undefined, undefined, undefined, { aaEnabled: true })
    expect(enabled.aaEnabled).toBe(false)
    expect(enabled.aaFailure).toContain('conflicting AA')
    expect(JSON.stringify(enabled.patches)).not.toContain('@agents-anywhere/dsh-bridge-next')
  })
  it('does not let a user patch enable AA while Desktop selection is off', () => {
    const home = temporaryHome()
    writeFileSync(join(home, 'cordis.patch.yml'), '- insert:\n    - id: custom-aa\n      name: "@agents-anywhere/dsh-bridge-next"\n')
    const prepared = prepareDesktopProfile('1', home)
    expect(composeEntries([prepared.patches]).filter(row => row.name === '@agents-anywhere/dsh-bridge-next').every(row => row.disabled)).toBe(true)
  })
})
