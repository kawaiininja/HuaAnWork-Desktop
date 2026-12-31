import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it, vi } from 'vitest'
// @ts-expect-error package-dir deliberately remains a directly executable ESM script.
import { packageDirectory, UNSIGNED_DIRECTORY_BUILD_ARGS, unsignedDirectoryBuildEnvironment } from '../scripts/package-dir.mjs'

function desktopManifest(): {
  scripts?: Record<string, string>
  build?: { files?: string[] }
} {
  return JSON.parse(readFileSync(fileURLToPath(new URL('../package.json', import.meta.url)), 'utf8'))
}

describe('unsigned directory packaging', () => {
  it('removes release secrets while preserving ordinary build inputs', () => {
    const environment = unsignedDirectoryBuildEnvironment({
      APPLE_API_KEY: '/tmp/private.p8',
      APPLE_ID: 'release@example.com',
      CSC_KEY_PASSWORD: 'secret',
      CSC_LINK: '/tmp/release.p12',
      CSC_NAME: 'Developer ID Application: Release',
      MAC_CERT_P12_BASE64: 'private',
      WIN_CSC_KEY_PASSWORD: 'secret',
      WIN_CSC_LINK: '/tmp/windows.pfx',
      DSH_PACKAGE_CHECK_ALREADY_RAN: '1',
    })

    expect(environment).toEqual({
      CSC_IDENTITY_AUTO_DISCOVERY: 'false',
      DSH_PACKAGE_CHECK_ALREADY_RAN: '1',
      DSH_ELECTRON_BUILDER_TRAVERSAL_ONLY: '1',
    })
  })

  it('passes explicit unsigned and no-notarization overrides to Electron Builder', () => {
    const run = vi.fn(() => ({ status: 0 }))

    packageDirectory({
      cwd: '/workspace/desktop',
      electronBuilderCli: '/workspace/electron-builder.js',
      electronDistPath: '/workspace/electron/dist',
      env: { CSC_NAME: 'Developer ID Application: Release', KEEP: 'yes' },
      nodeExecutable: '/runtime/node',
      run: run as unknown as typeof import('node:child_process').spawnSync,
    })

    expect(UNSIGNED_DIRECTORY_BUILD_ARGS).toEqual([
      '--dir',
      '--publish',
      'never',
      '--config.forceCodeSigning=false',
      '--config.mac.identity=null',
      '--config.mac.notarize=false',
      '--config.win.signExecutable=false',
    ])
    expect(run).toHaveBeenCalledOnce()
    expect(run).toHaveBeenCalledWith(
      '/runtime/node',
      [
        '/workspace/electron-builder.js',
        ...UNSIGNED_DIRECTORY_BUILD_ARGS,
        '--config.electronDist=/workspace/electron/dist',
      ],
      {
        cwd: '/workspace/desktop',
        env: {
          CSC_IDENTITY_AUTO_DISCOVERY: 'false',
          DSH_ELECTRON_BUILDER_TRAVERSAL_ONLY: '1',
          KEEP: 'yes',
        },
        stdio: 'inherit',
      },
    )
  })

  it('runs patched uiohook native preparation before dev, package:dir and electron-builder packaging', () => {
    const manifest = desktopManifest()
    const scripts = manifest.scripts ?? {}
    expect(scripts['prepare:os-observer-native']).toBe('node scripts/prepare-uiohook-native.ts')

    const devScript = scripts.dev ?? ''
    const packageDirScript = scripts['package:dir'] ?? ''
    for (const [label, script, entry] of [
      ['dev', devScript, 'node lib/bin.js'],
      ['package:dir', packageDirScript, 'node scripts/package-dir.mjs'],
    ] as const) {
      const prepIndex = script.indexOf('yarn run prepare:os-observer-native')
      const entryIndex = script.indexOf(entry)
      expect(prepIndex, `${label} must invoke prepare:os-observer-native`).toBeGreaterThan(-1)
      expect(entryIndex).toBeGreaterThan(prepIndex)
    }
    expect(manifest.build?.files).toContain('!node_modules/uiohook-napi/build/**')
  })

  it('propagates spawn failures and non-zero exits', () => {
    const failure = new Error('cannot spawn')
    expect(() => packageDirectory({
      run: (() => ({ error: failure })) as unknown as typeof import('node:child_process').spawnSync,
    })).toThrow(failure)
    expect(() => packageDirectory({
      run: (() => ({ status: 7 })) as unknown as typeof import('node:child_process').spawnSync,
    })).toThrow('electron-builder --dir exited with 7')
  })
})
