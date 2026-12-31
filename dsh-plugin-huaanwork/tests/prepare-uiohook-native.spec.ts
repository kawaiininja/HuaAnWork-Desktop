import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  prepareUiohookNative,
  type PrepareUiohookOptions,
} from '../scripts/prepare-uiohook-native.ts'
import type { NativeBuildInvocation } from '../scripts/prepare-fs-ext.ts'

const roots: string[] = []

const PATCHED_NOTICE = 'HuaAnWork MODIFICATION NOTICE (2026-12-29)'
const STALE_KEY_TYPED_MARKER = '%s [%u]: Using dispatch_sync_f for key typed events.\n'
const STALE_SYSTEM_KEY_MARKER = '%s [%u]: Using dispatch_sync_f for system key events.\n'

function patchedGypSource(defines = '__MACOSX_CORE__","USE_IOKIT","USE_APPLICATION_SERVICES'): string {
  return `{
  'targets': [
    {
      'target_name': 'libuiohook',
      "conditions": [
        ['OS=="mac"', {
          "defines":[
            "${defines}"
          ]
        }]
      ]
    }
  ]
}`
}

function patchedInputHookSource(): string {
  return `/* ${PATCHED_NOTICE}: removed unconsumed EVENT_KEY_TYPED main-queue translation; passive kCGEventTapOptionListenOnly. */
static inline void process_key_pressed(unsigned long timestamp, void *event_ref) {
    event.type = EVENT_KEY_PRESSED;
    event.data.keyboard.keycode = keycode_to_scancode(keycode);
    event.data.keyboard.rawcode = keycode;
    event.data.keyboard.keychar = CHAR_UNDEFINED;
    event.mask = get_modifiers();
    dispatch_event(&event);
}
void create_tap(void) {
    tap = CGEventTapCreate(kCGSessionEventTap, kCGHeadInsertEventTap, kCGEventTapOptionListenOnly, 0, hook_event_proc, 0);
}
`
}

function fixture(options: { unpatched?: boolean; version?: string } = {}): {
  root: string
  uiohookRoot: string
  nodeGypCli: string
  armPrebuild: string
  x64Prebuild: string
} {
  const root = mkdtempSync(join(tmpdir(), 'dsh-prepare-uiohook-test-'))
  roots.push(root)
  const uiohookRoot = join(root, 'node_modules', 'uiohook-napi')
  const nodeGypCli = join(root, 'node_modules', 'node-gyp', 'bin', 'node-gyp.js')
  mkdirSync(join(uiohookRoot, 'libuiohook', 'src', 'darwin'), { recursive: true })
  mkdirSync(join(uiohookRoot, 'libuiohook', 'include'), { recursive: true })
  mkdirSync(join(uiohookRoot, 'src', 'lib'), { recursive: true })
  mkdirSync(join(uiohookRoot, 'prebuilds', 'darwin-arm64'), { recursive: true })
  mkdirSync(join(uiohookRoot, 'prebuilds', 'darwin-x64'), { recursive: true })
  mkdirSync(dirname(nodeGypCli), { recursive: true })

  writeFileSync(join(uiohookRoot, 'package.json'), JSON.stringify({
    name: 'uiohook-napi',
    version: options.version ?? '1.5.5',
  }))
  writeFileSync(
    join(uiohookRoot, 'binding.gyp'),
    options.unpatched ? patchedGypSource('__MACOSX_CORE__","USE_IOKIT","USE_APPLICATION_SERVICES","USE_OBJC"') : patchedGypSource(),
  )
  writeFileSync(
    join(uiohookRoot, 'libuiohook', 'src', 'darwin', 'input_hook.c'),
    options.unpatched ? patchedInputHookSource().replace(PATCHED_NOTICE, 'UPSTREAM') : patchedInputHookSource(),
  )
  writeFileSync(join(uiohookRoot, 'libuiohook', 'include', 'uiohook.h'), '/* uiohook.h */')
  writeFileSync(join(uiohookRoot, 'src', 'lib', 'addon.c'), '/* addon.c */')
  writeFileSync(join(uiohookRoot, 'src', 'lib', 'napi_helpers.c'), '/* napi_helpers.c */')
  writeFileSync(join(uiohookRoot, 'src', 'lib', 'uiohook_worker.c'), '/* uiohook_worker.c */')
  writeFileSync(nodeGypCli, '// node-gyp cli')

  const armPrebuild = join(uiohookRoot, 'prebuilds', 'darwin-arm64', 'uiohook-napi.node')
  const x64Prebuild = join(uiohookRoot, 'prebuilds', 'darwin-x64', 'uiohook-napi.node')
  writeFileSync(armPrebuild, 'npm-original-arm64')
  writeFileSync(x64Prebuild, 'npm-original-x64')
  return { root, uiohookRoot, nodeGypCli, armPrebuild, x64Prebuild }
}

function baseOptions(value: ReturnType<typeof fixture>, arch: string): PrepareUiohookOptions {
  return {
    platform: 'darwin',
    hostPlatform: 'darwin',
    arch,
    uiohookRoot: value.uiohookRoot,
    nodeGypCli: value.nodeGypCli,
    nodeExecutable: '/test/node',
    env: { SAFE_VALUE: 'kept' },
  }
}

function writeSuccessfulBuild(invocation: NativeBuildInvocation, content = 'patched-mach-o-bytes'): void {
  mkdirSync(join(invocation.cwd, 'build', 'Release'), { recursive: true })
  writeFileSync(join(invocation.cwd, 'build', 'Release', 'uiohook_napi.node'), content)
  const arch = invocation.args.includes('--arch=x64') ? 'x64' : 'arm64'
  writeFileSync(
    join(invocation.cwd, 'build', 'config.gypi'),
    JSON.stringify({ variables: { target_arch: arch, node_module_version: 127 } }),
  )
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

describe('uiohook-napi patched Darwin prebuild preparation', () => {
  it('compiles in an isolated temp tree via node-gyp rebuild --release --arch=<arch> and atomically replaces only that prebuild slice', () => {
    const value = fixture()
    const invocations: NativeBuildInvocation[] = []
    const inspectArch = vi.fn((path: string): readonly string[] => {
      expect(existsSync(path)).toBe(true)
      return ['arm64']
    })
    const log = vi.fn()

    const result = prepareUiohookNative({
      ...baseOptions(value, 'arm64'),
      inspectArch,
      runBuild: invocation => {
        invocations.push(invocation)
        // Sources are copied, but neither build/ nor prebuilds/ artifacts from node_modules.
        expect(existsSync(join(invocation.cwd, 'src', 'lib', 'addon.c'))).toBe(true)
        expect(existsSync(join(invocation.cwd, 'libuiohook', 'src', 'darwin', 'input_hook.c'))).toBe(true)
        expect(existsSync(join(invocation.cwd, 'prebuilds'))).toBe(false)
        expect(existsSync(join(invocation.cwd, 'build'))).toBe(false)
        writeSuccessfulBuild(invocation)
      },
      log,
    })

    expect(invocations).toHaveLength(1)
    const invocation = invocations[0]!
    expect(invocation.command).toBe('/test/node')
    expect(invocation.args).toEqual([
      value.nodeGypCli,
      'rebuild',
      '--release',
      '--arch=arm64',
    ])
    expect(invocation.cwd.startsWith(value.uiohookRoot)).toBe(false)
    expect(invocation.env).toEqual({ SAFE_VALUE: 'kept' })
    expect(inspectArch).toHaveBeenCalledWith(join(invocation.cwd, 'build', 'Release', 'uiohook_napi.node'))

    expect(result).toEqual({
      status: 'prepared',
      path: value.armPrebuild,
      platform: 'darwin',
      arch: 'arm64',
    })
    expect(readFileSync(value.armPrebuild, 'utf8')).toBe('patched-mach-o-bytes')
    // Sibling prebuild untouched, and no build/Release shadow left in node_modules.
    expect(readFileSync(value.x64Prebuild, 'utf8')).toBe('npm-original-x64')
    expect(existsSync(join(value.uiohookRoot, 'build'))).toBe(false)
    expect(readdirSync(dirname(value.armPrebuild))).toEqual(['uiohook-napi.node'])
    // Disposable build tree and its temp parent removed.
    expect(existsSync(invocation.cwd)).toBe(false)
    expect(existsSync(dirname(invocation.cwd))).toBe(false)
    expect(log).toHaveBeenCalledOnce()
  })

  it('maps x64 to lipo x86_64 slice verification and writes prebuilds/darwin-x64/uiohook-napi.node', () => {
    const value = fixture()
    const inspectArch = vi.fn(() => ['x86_64'] as const)

    const result = prepareUiohookNative({
      ...baseOptions(value, 'x86_64'),
      inspectArch,
      runBuild: writeSuccessfulBuild,
    })

    expect(result).toEqual({
      status: 'prepared',
      path: value.x64Prebuild,
      platform: 'darwin',
      arch: 'x64',
    })
    expect(inspectArch).toHaveBeenCalledOnce()
    expect(readFileSync(value.x64Prebuild, 'utf8')).toBe('patched-mach-o-bytes')
    expect(readFileSync(value.armPrebuild, 'utf8')).toBe('npm-original-arm64')
  })

  it('refuses to install a wrong-arch or fat slice and leaves the existing prebuild byte-identical', () => {
    for (const reported of [['x86_64'], ['arm64', 'x86_64']]) {
      const value = fixture()
      const before = readFileSync(value.armPrebuild, 'utf8')
      expect(() => prepareUiohookNative({
        ...baseOptions(value, 'arm64'),
        inspectArch: () => reported,
        runBuild: writeSuccessfulBuild,
      })).toThrow(/architecture|arch/u)
      expect(readFileSync(value.armPrebuild, 'utf8')).toBe(before)
      expect(existsSync(join(value.uiohookRoot, 'build'))).toBe(false)
    }
  })

  it('refuses to install stale/unpatched binaries carrying main-queue dispatch markers even when lipo arch matches', () => {
    for (const marker of [STALE_KEY_TYPED_MARKER, STALE_SYSTEM_KEY_MARKER]) {
      const value = fixture()
      const before = readFileSync(value.armPrebuild, 'utf8')
      expect(() => prepareUiohookNative({
        ...baseOptions(value, 'arm64'),
        inspectArch: () => ['arm64'],
        runBuild: invocation => writeSuccessfulBuild(invocation, `mach-o ${marker} trailing`),
      })).toThrow(/stale|unpatched|marker|patch/iu)
      expect(readFileSync(value.armPrebuild, 'utf8')).toBe(before)
    }
  })

  it('refuses to build unpatched installed sources before invoking node-gyp', () => {
    const value = fixture({ unpatched: true })
    const runBuild = vi.fn()
    expect(() => prepareUiohookNative({
      ...baseOptions(value, 'arm64'),
      runBuild,
    })).toThrow(/patched|USE_OBJC|notice/iu)
    expect(runBuild).not.toHaveBeenCalled()

    const wrongVersion = fixture({ version: '1.5.4' })
    expect(() => prepareUiohookNative({
      ...baseOptions(wrongVersion, 'arm64'),
      runBuild,
    })).toThrow(/1\.5\.5/)
    expect(runBuild).not.toHaveBeenCalled()
  })

  it('cleans the disposable tree and preserves existing prebuilds when node-gyp fails', () => {
    const value = fixture()
    const before = readFileSync(value.armPrebuild, 'utf8')
    let temporarySource = ''

    expect(() => prepareUiohookNative({
      ...baseOptions(value, 'arm64'),
      runBuild: invocation => {
        temporarySource = invocation.cwd
        writeSuccessfulBuild(invocation)
        throw new Error('simulated node-gyp failure')
      },
    })).toThrow('simulated node-gyp failure')

    expect(existsSync(temporarySource)).toBe(false)
    expect(existsSync(dirname(temporarySource))).toBe(false)
    expect(readFileSync(value.armPrebuild, 'utf8')).toBe(before)
    expect(existsSync(join(value.uiohookRoot, 'build'))).toBe(false)
  })

  it('returns not-required on non-Darwin platforms without resolving or compiling native sources', () => {
    for (const platform of ['linux', 'win32'] as const) {
      const runBuild = vi.fn()
      const inspectArch = vi.fn()
      expect(prepareUiohookNative({
        platform,
        hostPlatform: platform,
        arch: 'arm64',
        uiohookRoot: '/nonexistent/uiohook',
        nodeGypCli: '/nonexistent/node-gyp.js',
        runBuild,
        inspectArch,
      })).toEqual({
        status: 'not-required',
        platform,
        arch: 'arm64',
      })
      expect(runBuild).not.toHaveBeenCalled()
      expect(inspectArch).not.toHaveBeenCalled()
    }
  })

  it('rejects cross-platform Darwin compilation and unsupported architectures without invoking node-gyp', () => {
    const value = fixture()
    const runBuild = vi.fn()
    expect(() => prepareUiohookNative({
      ...baseOptions(value, 'arm64'),
      hostPlatform: 'linux',
      runBuild,
    })).toThrow('target darwin, host linux')
    expect(() => prepareUiohookNative({
      ...baseOptions(value, 'ia32'),
      runBuild,
    })).toThrow(/arm64 or x64/)
    expect(runBuild).not.toHaveBeenCalled()
  })
})
