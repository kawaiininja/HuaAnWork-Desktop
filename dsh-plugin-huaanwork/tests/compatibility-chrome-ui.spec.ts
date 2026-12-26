import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { installChromeOverlay } from '../src/native-ui/compatibility-chrome/overlay.ts'

afterEach(() => { vi.unstubAllGlobals() })

describe('compatibility HTML chrome', () => {
  it('uses the same controls and frame rules as extended mode', () => {
    const read = (file: string): string => readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8')
    expect(read('client/ExtendedTitlebar.tsx')).toContain('<DesktopFrameTitlebarView {...props} />')
    expect(read('native-ui/compatibility-chrome/main.tsx')).toContain('<DesktopFrameTitlebarView')
    const shared = read('client/extended-styles.ts').split('.dshDesktopFrameTitlebar {')[1]?.split('\n`')[0]
    expect(shared).toBeDefined()
    const frame = '.dshDesktopFrameTitlebar {' + shared
    expect(read('native-ui/compatibility-chrome/style.css')).toContain(frame
      .replaceAll('${DESKTOP_FRAME_HEIGHT}', '36')
      .replaceAll('${MACOS_TRAFFIC_LIGHT_SAFE_WIDTH + 8}', '88')
      .replaceAll('${WINDOWS_CAPTION_CONTROLS_WIDTH + 8}', '146'))
    const view = read('client/DesktopFrameTitlebarView.tsx')
    expect(view).toContain('delay={150}')
    expect(view).toContain('closeDelay={200}')
    expect(view).toContain('MODE_OPTIONS.filter(option => option.mode !== mode)')
    expect(view).toContain("t(option.body)")
  })

  it('expands only for popup DOM and collapses again after removal or disposal', async () => {
    let popup: object | null = null
    let update: () => void = () => {}
    const disconnect = vi.fn()
    const listeners = new Map<string, (event: unknown) => void>()
    vi.stubGlobal('document', {
      body: {}, querySelector: () => popup,
      addEventListener: (name: string, listener: (event: unknown) => void) => { listeners.set(name, listener) },
      removeEventListener: (name: string) => { listeners.delete(name) },
    })
    vi.stubGlobal('MutationObserver', class {
      constructor(callback: () => void) { update = callback }
      observe = vi.fn()
      disconnect = disconnect
    })
    const invoke = vi.fn(async () => {})
    const dismiss = vi.fn()
    const failed = vi.fn()
    const dispose = installChromeOverlay(invoke, dismiss, failed)
    expect(invoke).not.toHaveBeenCalled()
    popup = {}
    update()
    update()
    expect(invoke).toHaveBeenCalledExactlyOnceWith('expand')
    popup = null
    update()
    expect(invoke).toHaveBeenLastCalledWith('collapse')
    listeners.get('keydown')?.({ key: 'Escape' })
    expect(dismiss).toHaveBeenCalledOnce()
    popup = {}
    update()
    dispose()
    expect(invoke).toHaveBeenLastCalledWith('collapse')
    expect(disconnect).toHaveBeenCalledOnce()
    expect(listeners.size).toBe(0)
    await Promise.resolve()
    expect(failed).not.toHaveBeenCalled()
  })

  it('uses cool-neutral frame tokens with elevated popover surfaces in light and dark modes', () => {
    const css = readFileSync(new URL('../src/native-ui/compatibility-chrome/style.css', import.meta.url), 'utf8')
    const parseVars = (block: string): Record<string, string> => {
      const vars: Record<string, string> = {}
      for (const match of block.matchAll(/(--[a-z0-9-]+):\s*([^;]+);/g)) {
        vars[match[1]!] = match[2]!.trim()
      }
      return vars
    }
    const lightBlock = /^:root\s*\{([^}]*)\}/.exec(css)?.[1]
    const darkBlock = /@media \(prefers-color-scheme: dark\)\s*\{\s*:root\s*\{([^}]*)\}/.exec(css)?.[1]
    expect(lightBlock).toBeDefined()
    expect(darkBlock).toBeDefined()

    expect(parseVars(lightBlock!)).toEqual({
      '--dsw-alias-bg-base': '#FCFCFC',
      '--dsw-alias-bg-layer-1': '#FFFFFF',
      '--dsw-alias-label-primary': '#18181B',
      '--dsw-alias-label-secondary': '#5C6168',
      '--dsw-alias-border-l1': '#E6E6E8',
      '--dsw-alias-border-l2': '#D4D4D8',
      '--dsw-alias-interactive-bg-hover': '#0000000f',
      '--dsw-alias-brand-primary': '#3A4ED0',
      '--dsw-alias-state-error-primary': '#B3382C',
      '--dsh-desktop-frame-fill': '#F3F3F3',
    })

    expect(parseVars(darkBlock!)).toEqual({
      '--dsw-alias-bg-base': '#181818',
      '--dsw-alias-bg-layer-1': '#1F1F1F',
      '--dsw-alias-label-primary': '#E8E8EA',
      '--dsw-alias-label-secondary': '#A0A0A6',
      '--dsw-alias-border-l1': '#2C2C2C',
      '--dsw-alias-border-l2': '#3A3A3A',
      '--dsw-alias-interactive-bg-hover': '#ffffff0f',
      '--dsw-alias-brand-primary': '#8B9BFF',
      '--dsw-alias-state-error-primary': '#EB7D70',
      '--dsh-desktop-frame-fill': '#141414',
    })

    expect(css).toContain('.dshDesktopRemoteControlDot { width: 6px; height: 6px; border-radius: 50%; background: #ef4444; flex-shrink: 0; }')
  })
})
