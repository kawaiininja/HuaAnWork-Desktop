/**
 * Prepare patched `uiohook-napi` Darwin N-API prebuilds from an isolated source copy.
 *
 * The Yarn `patch:` on `uiohook-napi@1.5.5` removes the Darwin key-typed main-queue
 * translation and switches the event tap to passive listen-only. npm's published
 * prebuilds predate that patch, so Darwin packaging/dev must overwrite
 * `prebuilds/darwin-<arch>/uiohook-napi.node` with a locally compiled patched binary.
 *
 * Like `prepare-fs-ext.ts`, compilation runs in a disposable temporary directory so
 * `node_modules/uiohook-napi/build/Release` never shadows `prebuilds/` (the JS loader
 * `node-gyp-build` checks `build/Release` before `prebuilds/`).
 */

import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { NativeBuildInvocation } from './prepare-fs-ext.ts'

export const UIOHOOK_VERSION = '1.5.5'
export const UIOHOOK_MODIFICATION_NOTICE_MARKER = 'HuaAnWork MODIFICATION NOTICE (2026-12-29)'

const SUPPORTED_ARCHITECTURES = new Set(['arm64', 'x64'])
const LIPO_SLICE_FOR_ARCH = {
  arm64: 'arm64',
  x64: 'x86_64',
} as const satisfies Record<'arm64' | 'x64', string>

/** Log strings present in unpatched binaries; all belong to code paths removed by the patch. */
const STALE_BINARY_MARKERS = [
  'Using dispatch_sync_f for key typed events.',
  'Using CFRunLoopWakeUp for key typed events.',
  'Using dispatch_sync_f for system key events.',
] as const

export interface PrepareUiohookOptions {
  /** Target platform; non-darwin platforms are a no-op `not-required`. */
  readonly platform?: NodeJS.Platform
  /** Target architecture (`arm64`, `x64`, or `x86_64`). Defaults to `process.arch`. */
  readonly arch?: string
  /** Platform running node-gyp; injectable for tests. */
  readonly hostPlatform?: NodeJS.Platform
  /** Desktop package root used to resolve installed dependencies. */
  readonly desktopRoot?: string
  /** Installed (patched) uiohook-napi package root. */
  readonly uiohookRoot?: string
  /** Resolved node-gyp JavaScript CLI. */
  readonly nodeGypCli?: string
  /** Node executable used to launch node-gyp. */
  readonly nodeExecutable?: string
  /** Build environment inherited by node-gyp. */
  readonly env?: NodeJS.ProcessEnv
  /** Injectable command boundary; must throw on build failure. */
  readonly runBuild?: (invocation: NativeBuildInvocation) => void
  /** Returns the Mach-O architecture slices (`lipo -archs` tokens) of a binary. */
  readonly inspectArch?: (binaryPath: string) => readonly string[]
  /** Optional progress logger (invoked once per prepared slice). */
  readonly log?: (message: string) => void
}

export interface PreparedUiohookBinding {
  readonly status: 'prepared'
  readonly path: string
  readonly platform: 'darwin'
  readonly arch: 'arm64' | 'x64'
}

export interface UiohookNotRequired {
  readonly status: 'not-required'
  readonly platform: NodeJS.Platform
  readonly arch: 'arm64' | 'x64'
}

export type PrepareUiohookResult = PreparedUiohookBinding | UiohookNotRequired

interface InstalledUiohookInputs {
  readonly uiohookRoot: string
  readonly nodeGypCli: string
}

function normalizeArchitecture(arch: string): 'arm64' | 'x64' {
  const normalized = arch === 'x86_64' ? 'x64' : arch
  if (!SUPPORTED_ARCHITECTURES.has(normalized)) {
    throw new Error(`uiohook-napi Darwin preparation supports arm64 or x64; received ${arch}`)
  }
  return normalized as 'arm64' | 'x64'
}

function assertRegularFile(path: string, label: string): void {
  if (!existsSync(path) || !statSync(path).isFile()) {
    throw new Error(`${label} is missing: ${path}`)
  }
}

function readPackageVersion(packageRoot: string): string {
  const manifest = JSON.parse(readFileSync(join(packageRoot, 'package.json'), 'utf8')) as {
    version?: unknown
  }
  if (typeof manifest.version !== 'string' || manifest.version.length === 0) {
    throw new Error(`uiohook-napi package.json does not declare a version: ${packageRoot}`)
  }
  return manifest.version
}

function stripCComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//gu, '').replace(/\/\/[^\n]*/gu, '')
}

function extractMacDefines(gypSource: string): string[] {
  const osIndex = gypSource.indexOf('OS=="mac"')
  if (osIndex === -1) throw new Error('uiohook-napi binding.gyp has no OS=="mac" block (not patched)')
  const afterOs = gypSource.slice(osIndex)
  const definesMatch = /(?:'defines'|"defines")/u.exec(afterOs)
  if (!definesMatch) throw new Error('uiohook-napi macOS block declares no defines')
  const openBracket = afterOs.indexOf('[', definesMatch.index)
  const closeBracket = afterOs.indexOf(']', openBracket)
  if (openBracket === -1 || closeBracket === -1) {
    throw new Error('uiohook-napi macOS defines array is malformed')
  }
  return afterOs
    .slice(openBracket + 1, closeBracket)
    .split(',')
    .map(item => item.trim().replace(/^['"]|['"]$/g, ''))
    .filter(Boolean)
}

function extractFunctionBody(source: string, signatureMarker: string): string {
  const markerIndex = source.indexOf(signatureMarker)
  if (markerIndex === -1) throw new Error(`missing C function ${signatureMarker}`)
  const openBrace = source.indexOf('{', markerIndex)
  if (openBrace === -1) throw new Error(`malformed C function ${signatureMarker}`)
  let depth = 0
  for (let index = openBrace; index < source.length; index += 1) {
    const ch = source[index]
    if (ch === '{') depth += 1
    else if (ch === '}') {
      depth -= 1
      if (depth === 0) return source.slice(openBrace, index + 1)
    }
  }
  throw new Error(`unbalanced braces in C function ${signatureMarker}`)
}

function extractCallArguments(source: string, callName: string): string {
  const callIndex = source.indexOf(callName)
  if (callIndex === -1) throw new Error(`missing C call ${callName}`)
  const openParen = source.indexOf('(', callIndex)
  let depth = 0
  for (let index = openParen; index < source.length; index += 1) {
    const ch = source[index]
    if (ch === '(') depth += 1
    else if (ch === ')') {
      depth -= 1
      if (depth === 0) return source.slice(openParen, index + 1)
    }
  }
  throw new Error(`unbalanced parentheses in C call ${callName}`)
}

/** Fail closed if the installed package tree is npm's unpatched source. */
function assertPatchedSource(uiohookRoot: string): void {
  const version = readPackageVersion(uiohookRoot)
  if (version !== UIOHOOK_VERSION) {
    throw new Error(
      `uiohook-napi patched preparation requires ${UIOHOOK_VERSION}; found ${version}`,
    )
  }

  const bindingGypPath = join(uiohookRoot, 'binding.gyp')
  assertRegularFile(bindingGypPath, 'uiohook-napi binding.gyp')
  const defines = extractMacDefines(readFileSync(bindingGypPath, 'utf8'))
  if (defines.includes('USE_OBJC')
    || !defines.includes('__MACOSX_CORE__')
    || !defines.includes('USE_IOKIT')
    || !defines.includes('USE_APPLICATION_SERVICES')) {
    throw new Error(
      `uiohook-napi source is not patched: macOS defines must omit USE_OBJC and keep __MACOSX_CORE__/` +
      `USE_IOKIT/USE_APPLICATION_SERVICES (${bindingGypPath})`,
    )
  }

  const inputHookPath = join(uiohookRoot, 'libuiohook', 'src', 'darwin', 'input_hook.c')
  assertRegularFile(inputHookPath, 'uiohook-napi darwin input_hook.c')
  const rawSource = readFileSync(inputHookPath, 'utf8')
  if (!rawSource.includes(UIOHOOK_MODIFICATION_NOTICE_MARKER)) {
    throw new Error(
      `uiohook-napi source is not patched (missing 2026-12-29 modification notice): ${inputHookPath}`,
    )
  }
  const source = stripCComments(rawSource)
  const keyPressed = extractFunctionBody(source, 'void process_key_pressed(')
  if (keyPressed.includes('EVENT_KEY_TYPED') || keyPressed.includes('dispatch_sync_f')) {
    throw new Error(
      'uiohook-napi source is not patched: process_key_pressed still contains key-typed main-queue translation',
    )
  }
  const tapArgs = extractCallArguments(source, 'CGEventTapCreate(')
  if (!tapArgs.includes('kCGEventTapOptionListenOnly') || tapArgs.includes('kCGEventTapOptionDefault')) {
    throw new Error(
      'uiohook-napi source is not patched: CGEventTapCreate must use kCGEventTapOptionListenOnly',
    )
  }
}

function resolveInstalledInputs(options: PrepareUiohookOptions): InstalledUiohookInputs {
  const scriptDesktopRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
  const desktopRoot = resolve(options.desktopRoot ?? scriptDesktopRoot)
  const requireFromDesktop = createRequire(join(desktopRoot, 'package.json'))
  return {
    uiohookRoot: resolve(
      options.uiohookRoot
        ?? dirname(requireFromDesktop.resolve('uiohook-napi/package.json')),
    ),
    nodeGypCli: resolve(
      options.nodeGypCli ?? requireFromDesktop.resolve('node-gyp/bin/node-gyp.js'),
    ),
  }
}

function copyUiohookSource(uiohookRoot: string, sourceRoot: string): void {
  mkdirSync(sourceRoot, { recursive: true })
  for (const name of ['binding.gyp', 'package.json'] as const) {
    const source = join(uiohookRoot, name)
    assertRegularFile(source, `uiohook-napi source file ${name}`)
    copyFileSync(source, join(sourceRoot, name))
  }
  for (const relativeDir of [join('libuiohook'), join('src', 'lib')]) {
    const source = join(uiohookRoot, relativeDir)
    if (!existsSync(source) || !statSync(source).isDirectory()) {
      throw new Error(`uiohook-napi source directory is missing: ${source}`)
    }
    cpSync(source, join(sourceRoot, relativeDir), { recursive: true })
  }
}

function readBuiltTargetArch(configPath: string): string {
  const config = readFileSync(configPath, 'utf8')
  const builtArch = /["']target_arch["']\s*:\s*["']([^"']+)/u.exec(config)?.[1]
  if (builtArch === undefined) {
    throw new Error(`node-gyp did not record target_arch in ${configPath}`)
  }
  return builtArch
}

function defaultInspectArch(binaryPath: string): readonly string[] {
  const result = spawnSync('lipo', ['-archs', binaryPath], { encoding: 'utf8' })
  if (result.error !== undefined) throw result.error
  if (result.status !== 0) {
    throw new Error(`lipo -archs exited with ${String(result.status)} for ${binaryPath}`)
  }
  return result.stdout.trim().split(/\s+/u).filter(Boolean)
}

function assertBinaryHasNoStaleMarkers(binaryPath: string): void {
  const bytes = readFileSync(binaryPath)
  for (const marker of STALE_BINARY_MARKERS) {
    if (bytes.includes(Buffer.from(marker, 'utf8'))) {
      throw new Error(
        `refusing to install stale/unpatched uiohook-napi binary (contains removed marker: ${marker})`,
      )
    }
  }
}

function runNativeBuild(invocation: NativeBuildInvocation): void {
  const result = spawnSync(invocation.command, invocation.args, {
    cwd: invocation.cwd,
    env: invocation.env,
    stdio: 'inherit',
  })
  if (result.error !== undefined) throw result.error
  if (result.status !== 0) {
    throw new Error(
      `${invocation.command} ${invocation.args.join(' ')} exited with ${String(result.status)}`,
    )
  }
}

/**
 * Compile one patched Darwin N-API slice in an isolated source tree and atomically
 * install it at `prebuilds/darwin-<arch>/uiohook-napi.node`.
 *
 * Pure C N-API is ABI-stable across Node and Electron, so the plain `node-gyp`
 * release build loads in Electron `utilityProcess` without an Electron ABI suffix.
 */
export function prepareUiohookNative(
  options: PrepareUiohookOptions = {},
): PrepareUiohookResult {
  const platform = options.platform ?? process.platform
  const hostPlatform = options.hostPlatform ?? process.platform
  const arch = normalizeArchitecture(options.arch ?? process.arch)

  if (platform !== 'darwin') {
    return { status: 'not-required', platform, arch }
  }
  if (platform !== hostPlatform) {
    throw new Error(
      `uiohook-napi Darwin binding must be compiled on the target platform; target ${platform}, host ${hostPlatform}`,
    )
  }

  const installed = resolveInstalledInputs(options)
  assertPatchedSource(installed.uiohookRoot)
  assertRegularFile(installed.nodeGypCli, 'node-gyp CLI')

  const temporaryParent = mkdtempSync(join(tmpdir(), 'dsh-uiohook-native-'))
  const temporarySource = join(temporaryParent, 'uiohook-napi')
  try {
    copyUiohookSource(installed.uiohookRoot, temporarySource)
    const invocation: NativeBuildInvocation = {
      command: options.nodeExecutable ?? process.execPath,
      args: [
        installed.nodeGypCli,
        'rebuild',
        '--release',
        `--arch=${arch}`,
      ],
      cwd: temporarySource,
      env: options.env ?? process.env,
    }
    ;(options.runBuild ?? runNativeBuild)(invocation)

    const builtBinary = join(temporarySource, 'build', 'Release', 'uiohook_napi.node')
    const buildConfig = join(temporarySource, 'build', 'config.gypi')
    assertRegularFile(builtBinary, 'compiled uiohook-napi binding')
    assertRegularFile(buildConfig, 'node-gyp configuration')
    const builtArch = readBuiltTargetArch(buildConfig)
    if (builtArch !== arch) {
      throw new Error(
        `node-gyp built uiohook-napi for ${builtArch}; expected ${arch}`,
      )
    }

    const expectedSlice = LIPO_SLICE_FOR_ARCH[arch]
    const slices = (options.inspectArch ?? defaultInspectArch)(builtBinary)
    if (slices.length !== 1 || slices[0] !== expectedSlice) {
      throw new Error(
        `compiled uiohook-napi architecture mismatch: expected thin ${expectedSlice}, got ${slices.join(' ') || 'none'}`,
      )
    }
    assertBinaryHasNoStaleMarkers(builtBinary)

    const destinationDirectory = join(
      installed.uiohookRoot,
      'prebuilds',
      `darwin-${arch}`,
    )
    const destination = join(destinationDirectory, 'uiohook-napi.node')
    mkdirSync(destinationDirectory, { recursive: true })
    const staged = join(
      destinationDirectory,
      `.${basename(destination)}.${process.pid}.${randomUUID()}.tmp`,
    )
    try {
      copyFileSync(builtBinary, staged)
      renameSync(staged, destination)
    } finally {
      rmSync(staged, { force: true })
    }

    options.log?.(
      `Prepared patched uiohook-napi ${UIOHOOK_VERSION} (${platform}-${arch}): ${destination}`,
    )
    return {
      status: 'prepared',
      path: destination,
      platform: 'darwin',
      arch,
    }
  } finally {
    rmSync(temporaryParent, { recursive: true, force: true })
  }
}

const invokedPath = process.argv[1]
if (invokedPath !== undefined && resolve(invokedPath) === fileURLToPath(import.meta.url)) {
  try {
    prepareUiohookNative({ log: message => console.log(message) })
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  }
}
