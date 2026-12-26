import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { desktopFrameIsVisible } from '../src/native-ui/shared/DesktopFrame.tsx'

const theme = readFileSync(new URL('../src/native-ui/shared/theme.css', import.meta.url), 'utf8')
const buttonSource = readFileSync(new URL('../src/native-ui/components/ui/button.tsx', import.meta.url), 'utf8')
const onboardingCss = readFileSync(new URL('../src/client/onboarding.css', import.meta.url), 'utf8')

function extractVars(block: string): Record<string, string> {
  const vars: Record<string, string> = {}
  for (const match of block.matchAll(/(--[a-z-]+):\s*([^;]+);/g)) {
    vars[match[1]!] = match[2]!.trim()
  }
  return vars
}

describe('Desktop-owned native UI frame', () => {
  it('renders only when the BrowserWindow declares visible custom controls', () => {
    expect(desktopFrameIsVisible('?platform=darwin&frame=true')).toBe(true)
    expect(desktopFrameIsVisible('?platform=win32&frame=true')).toBe(true)
    expect(desktopFrameIsVisible('?platform=darwin&frame=false')).toBe(false)
    expect(desktopFrameIsVisible('?platform=linux')).toBe(false)
    expect(desktopFrameIsVisible('')).toBe(false)
  })

  it('reserves the frame inset when fixed window actions sit before the content', () => {
    expect(theme).toContain('.dshNativeFrame ~ .dshNativeContent')
    expect(theme).not.toContain('.dshNativeFrame + .dshNativeContent')
  })

  it('isolates the app root so body-level dialogs cover the high native frame layer', () => {
    expect(theme).toMatch(/#root\s*\{\s*isolation:\s*isolate;/u)
  })

  it('defines the cool-neutral light and dark token hierarchy in theme.css', () => {
    expect(theme).toContain('--color-primary-hover: var(--primary-hover);')

    const lightBlock = /(?:^|\n):root\s*\{([^}]*)\}/.exec(theme)?.[1]
    const darkBlock = /@media \(prefers-color-scheme: dark\)\s*\{\s*:root\s*\{([^}]*)\}/.exec(theme)?.[1]
    expect(lightBlock).toBeDefined()
    expect(darkBlock).toBeDefined()

    expect(extractVars(lightBlock!)).toEqual({
      '--background': '#FCFCFC',
      '--foreground': '#18181B',
      '--card': '#FFFFFF',
      '--card-foreground': '#18181B',
      '--popover': '#FFFFFF',
      '--popover-foreground': '#18181B',
      '--primary': '#3A4ED0',
      '--primary-hover': '#2C3DA8',
      '--primary-foreground': '#FFFFFF',
      '--secondary': '#F3F3F3',
      '--secondary-foreground': '#18181B',
      '--muted': '#F3F3F3',
      '--muted-foreground': '#5C6168',
      '--destructive': '#B3382C',
      '--border': '#E6E6E8',
      '--input': '#D4D4D8',
      '--ring': '#3A4ED0',
      '--radius': '0.625rem',
    })

    expect(extractVars(darkBlock!)).toEqual({
      '--background': '#181818',
      '--foreground': '#E8E8EA',
      '--card': '#1F1F1F',
      '--card-foreground': '#E8E8EA',
      '--popover': '#1F1F1F',
      '--popover-foreground': '#E8E8EA',
      '--primary': '#4F63E8',
      '--primary-hover': '#4356D6',
      '--primary-foreground': '#FFFFFF',
      '--secondary': '#2A2A2A',
      '--secondary-foreground': '#E8E8EA',
      '--muted': '#2A2A2A',
      '--muted-foreground': '#A0A0A6',
      '--destructive': '#EB7D70',
      '--border': '#2C2C2C',
      '--input': '#3A3A3A',
      '--ring': '#8B9BFF',
    })
  })

  it('uses AA-safe primary-hover and destructive/15 hover states and delegates primary-hover in onboarding.css', () => {
    expect(buttonSource).toContain('hover:bg-primary-hover')
    expect(buttonSource).not.toContain('hover:bg-primary/80')
    expect(buttonSource).toContain('hover:bg-destructive/15')
    expect(buttonSource).not.toContain('hover:bg-destructive/20')

    expect(onboardingCss).toContain('--color-primary-hover: var(--primary-hover);')
    expect(onboardingCss).toContain(
      '--primary-hover: var(--dsw-alias-button-primary-hover, var(--dsw-alias-button-primary-fill));',
    )
    expect(onboardingCss).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
  })
})
