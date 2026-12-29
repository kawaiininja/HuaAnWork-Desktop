import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const packageRoot = join(dirname(fileURLToPath(import.meta.url)), '..')
const workspaceRoot = dirname(packageRoot)
const requireFromDesktop = createRequire(join(packageRoot, 'package.json'))

function readText(path: string): string {
  return readFileSync(path, 'utf8')
}

function extractMacDefines(gypSource: string): string[] {
  const osIndex = gypSource.indexOf("'OS==\"mac\"'")
  expect(osIndex, 'binding.gyp must contain an OS=="mac" condition block').toBeGreaterThanOrEqual(0)
  const afterOs = gypSource.slice(osIndex)
  const definesMatch = /(?:'defines'|"defines")/u.exec(afterOs)
  expect(definesMatch, 'macOS condition must declare defines').not.toBeNull()
  const definesKey = osIndex + (definesMatch?.index ?? 0)
  const openBracket = gypSource.indexOf('[', definesKey)
  const closeBracket = gypSource.indexOf(']', openBracket)
  expect(openBracket).toBeGreaterThanOrEqual(0)
  expect(closeBracket).toBeGreaterThan(openBracket)
  return gypSource
    .slice(openBracket + 1, closeBracket)
    .split(',')
    .map(item => item.trim().replace(/^['"]|['"]$/g, ''))
    .filter(item => item.length > 0)
}

function extractCBlock(source: string, marker: string): string {
  const markerIndex = source.indexOf(marker)
  expect(markerIndex, `missing C marker: ${marker}`).toBeGreaterThanOrEqual(0)
  const openBrace = source.indexOf('{', markerIndex)
  expect(openBrace).toBeGreaterThan(markerIndex)
  let depth = 0
  for (let index = openBrace; index < source.length; index += 1) {
    const ch = source[index]
    if (ch === '{') depth += 1
    else if (ch === '}') {
      depth -= 1
      if (depth === 0) return source.slice(openBrace, index + 1)
    }
  }
  throw new Error(`unbalanced braces after marker: ${marker}`)
}

function extractCallParens(source: string, callName: string): string {
  const callIndex = source.indexOf(callName)
  expect(callIndex, `missing call: ${callName}`).toBeGreaterThanOrEqual(0)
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
  throw new Error(`unbalanced parentheses for call: ${callName}`)
}

function lockfilePatchEntries(lockText: string): string[] {
  const blocks: string[] = []
  const lines = lockText.split('\n')
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? ''
    if (!line.startsWith('"uiohook-napi@patch:')) continue
    let block = line
    for (let cursor = index + 1; cursor < lines.length; cursor += 1) {
      const next = lines[cursor] ?? ''
      if (next.startsWith('"') || (next.length > 0 && !next.startsWith(' ') && !next.startsWith('#'))) break
      block += `\n${next}`
    }
    blocks.push(block)
  }
  return blocks
}

function stripCComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//gu, '').replace(/\/\/[^\n]*/gu, '')
}

describe('uiohook-napi@1.5.5 Yarn patch contract', () => {
  it('pins uiohook-napi@1.5.5 through committed root resolutions, patch file and yarn.lock', () => {
    const rootManifest = JSON.parse(readText(join(workspaceRoot, 'package.json'))) as {
      resolutions?: Record<string, string>
    }
    const resolutions = Object.entries(rootManifest.resolutions ?? {})
      .filter(([key]) => key === 'uiohook-napi' || key.startsWith('uiohook-napi@'))
    expect(resolutions.length).toBeGreaterThan(0)
    for (const [, value] of resolutions) {
      expect(value).toBe('patch:uiohook-napi@npm%3A1.5.5#./patches/uiohook-napi@1.5.5.patch')
    }

    const patchPath = join(workspaceRoot, 'patches', 'uiohook-napi@1.5.5.patch')
    expect(existsSync(patchPath)).toBe(true)
    const patchText = readText(patchPath)
    const diffFiles = [...patchText.matchAll(/^diff --git a\/(.+?) b\/(.+?)$/gmu)]
      .map(match => match[2])
      .sort()
    expect(diffFiles).toEqual([
      'binding.gyp',
      'libuiohook/src/darwin/input_hook.c',
    ])

    const patchBlocks = lockfilePatchEntries(readText(join(workspaceRoot, 'yarn.lock')))
    expect(patchBlocks.length).toBeGreaterThan(0)
    for (const block of patchBlocks) {
      expect(block).toContain('resolution: "uiohook-napi@patch:uiohook-napi@npm%3A1.5.5#./patches/uiohook-napi@1.5.5.patch')
      expect(block).toContain('version: 1.5.5')
    }
  })

  it('patches the resolved uiohook-napi package: no USE_OBJC, no key-typed main-queue block, listen-only tap, dated notice', () => {
    const uiohookRoot = dirname(requireFromDesktop.resolve('uiohook-napi/package.json'))
    const manifest = JSON.parse(readText(join(uiohookRoot, 'package.json'))) as { version?: string }
    expect(manifest.version).toBe('1.5.5')

    const gyp = readText(join(uiohookRoot, 'binding.gyp'))
    const macDefines = extractMacDefines(gyp)
    expect(macDefines).toEqual(expect.arrayContaining([
      '__MACOSX_CORE__',
      'USE_IOKIT',
      'USE_APPLICATION_SERVICES',
    ]))
    expect(macDefines).not.toContain('USE_OBJC')

    const inputHook = readText(join(uiohookRoot, 'libuiohook', 'src', 'darwin', 'input_hook.c'))
    const keyPressedBody = stripCComments(extractCBlock(inputHook, 'void process_key_pressed('))
    // Key pressed keycode/rawcode/modifier dispatch must survive untouched.
    expect(keyPressedBody).toContain('EVENT_KEY_PRESSED')
    expect(keyPressedBody).toContain('keycode_to_scancode(keycode)')
    expect(keyPressedBody).toContain('event.data.keyboard.rawcode = keycode')
    expect(keyPressedBody).toContain('get_modifiers()')
    expect(keyPressedBody).toContain('dispatch_event(&event)')
    // Unconsumed Unicode/key-typed translation and its main-queue sync waits must be gone.
    expect(keyPressedBody).not.toContain('EVENT_KEY_TYPED')
    expect(keyPressedBody).not.toContain('dispatch_sync_f')
    expect(keyPressedBody).not.toContain('pthread_cond_wait')
    expect(keyPressedBody).not.toContain('CFRunLoopWakeUp')
    expect(keyPressedBody).not.toContain('tis_keycode_message')

    const tapCall = extractCallParens(inputHook, 'CGEventTapCreate(')
    expect(tapCall).toContain('kCGEventTapOptionListenOnly')
    expect(tapCall).not.toContain('kCGEventTapOptionDefault')

    const noticeMarker = 'HuaAnWork MODIFICATION NOTICE (2026-12-29)'
    const noticeIndex = inputHook.indexOf(noticeMarker)
    expect(noticeIndex, 'prominent HuaAnWork modification notice dated 2026-12-29 must exist').toBeGreaterThanOrEqual(0)
    expect(noticeIndex).toBeLessThan(inputHook.indexOf('void process_key_pressed('))
    expect(noticeIndex).toBeLessThan(2500)
    const noticeBlock = inputHook.slice(noticeIndex, noticeIndex + 1400)
    expect(noticeBlock).toContain('EVENT_KEY_TYPED')
    expect(noticeBlock).toContain('ListenOnly')
  })

  it('never leaves a shadow build/Release binary inside installed node_modules/uiohook-napi', () => {
    const uiohookRoot = dirname(requireFromDesktop.resolve('uiohook-napi/package.json'))
    expect(existsSync(join(uiohookRoot, 'build'))).toBe(false)
  })
})
