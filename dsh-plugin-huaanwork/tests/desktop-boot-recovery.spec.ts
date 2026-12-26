import { describe, expect, it } from 'vitest'
import {
  DESKTOP_BOOT_RECOVERY_SCRIPT,
  DESKTOP_BOOT_RECOVERY_STYLE,
  DESKTOP_BOOT_TERMINAL_STYLE,
  DESKTOP_BOOT_TERMINAL_SCRIPT,
  DESKTOP_RECOVERY_RESTART_REQUEST,
  DESKTOP_TERMINAL_OPEN_REQUEST,
  desktopBootRecoveryInjections,
} from '../src/desktop-boot-recovery.ts'
import { DESKTOP_RECOVERY_RESTART_PATH } from '../src/desktop-settings-contract.ts'

describe('Desktop early-boot recovery injection', () => {
  it('preserves the plugin-failure report and appends accessible Recovery Mode guidance', () => {
    expect(desktopBootRecoveryInjections()).toEqual([
      { kind: 'style', text: DESKTOP_BOOT_RECOVERY_STYLE },
      { kind: 'script', placement: 'body', text: DESKTOP_BOOT_RECOVERY_SCRIPT },
    ])
    expect(DESKTOP_BOOT_TERMINAL_STYLE).toBe(DESKTOP_BOOT_RECOVERY_STYLE)
    expect(DESKTOP_BOOT_TERMINAL_SCRIPT).toBe(DESKTOP_BOOT_RECOVERY_SCRIPT)
    expect(DESKTOP_TERMINAL_OPEN_REQUEST).toBe(DESKTOP_RECOVERY_RESTART_REQUEST)
    expect(DESKTOP_BOOT_RECOVERY_SCRIPT).toContain('Failed to load plugins')
    expect(DESKTOP_BOOT_RECOVERY_SCRIPT).toContain(DESKTOP_RECOVERY_RESTART_PATH)
    expect(DESKTOP_BOOT_RECOVERY_SCRIPT).toContain(JSON.stringify(DESKTOP_RECOVERY_RESTART_REQUEST))
    expect(DESKTOP_BOOT_RECOVERY_SCRIPT).toContain('打开恢复模式 / Open Recovery Mode')
    expect(DESKTOP_BOOT_RECOVERY_SCRIPT).toContain('部分插件加载失败，可能与当前 DSH 版本不兼容')
    expect(DESKTOP_BOOT_RECOVERY_SCRIPT).toContain('Some plugins failed to load and may be incompatible with this DSH version')
    expect(DESKTOP_BOOT_RECOVERY_SCRIPT).toContain("'aria-label': label")
    expect(DESKTOP_BOOT_RECOVERY_SCRIPT).toContain('report.append(panel)')
    expect(DESKTOP_BOOT_RECOVERY_SCRIPT).not.toContain('replaceChildren')
    expect(DESKTOP_BOOT_RECOVERY_SCRIPT).toContain('const response = await fetch(endpoint, request)')
    expect(DESKTOP_BOOT_RECOVERY_SCRIPT).toContain('button.disabled = false')
    expect(DESKTOP_BOOT_RECOVERY_SCRIPT.match(/element\('button'/gu)).toHaveLength(1)
    expect(() => Function(DESKTOP_BOOT_RECOVERY_SCRIPT)).not.toThrow()
  })

  it('contains no retired diagnostic, terminal, Profile, confirmation, retry, or refresh UI', () => {
    for (const retired of [
      '/api/desktop/terminal/open',
      '/api/desktop/diagnostics/export',
      '/api/desktop/settings',
      '/api/desktop/profiles/select',
      '打开 DSH 终端 / Open DSH Terminal',
      '导出诊断 / Export Diagnostics',
      '切换 Profile / Switch Profile',
      'Restart in Recovery Mode',
      'Retry',
      'Refresh',
      'role: \'status\'',
    ]) expect(DESKTOP_BOOT_RECOVERY_SCRIPT).not.toContain(retired)
    expect(DESKTOP_BOOT_RECOVERY_STYLE).not.toContain('select')
    expect(DESKTOP_BOOT_RECOVERY_STYLE).not.toContain('data-dsh-recovery-status')
    expect(DESKTOP_BOOT_RECOVERY_STYLE).not.toContain('data-dsh-recovery-confirm')
    expect(DESKTOP_BOOT_RECOVERY_STYLE).toContain('[data-dsh-desktop-recovery]')
    expect(DESKTOP_BOOT_RECOVERY_STYLE).toContain('--dsw-alias-button-primary-fill')
    expect(DESKTOP_BOOT_RECOVERY_STYLE).toContain(':focus-visible')
    expect(DESKTOP_BOOT_RECOVERY_STYLE).toContain('prefers-color-scheme: dark')
  })

  it('aligns light/dark fallback tokens to the cool-neutral palette while preserving --dsw-alias-* precedence', () => {
    expect(DESKTOP_BOOT_RECOVERY_STYLE).not.toContain('--dsh-boot-label-secondary')
    expect(DESKTOP_BOOT_RECOVERY_STYLE).not.toContain('--dsh-boot-brand')
    expect(DESKTOP_BOOT_RECOVERY_STYLE).not.toContain('#5b8def')
    expect(DESKTOP_BOOT_RECOVERY_STYLE).toContain('outline: 2px solid var(--dsh-recovery-focus-ring);')

    expect(DESKTOP_BOOT_RECOVERY_STYLE).toContain('--dsh-recovery-muted: var(--dsw-alias-label-secondary, #5C6168);')
    expect(DESKTOP_BOOT_RECOVERY_STYLE).toContain('--dsh-recovery-primary-bg: var(--dsw-alias-button-primary-fill, #3A4ED0);')
    expect(DESKTOP_BOOT_RECOVERY_STYLE).toContain('--dsh-recovery-primary-hover: var(--dsw-alias-button-primary-hover, #2C3DA8);')
    expect(DESKTOP_BOOT_RECOVERY_STYLE).toContain('--dsh-recovery-primary-fg: var(--dsw-alias-label-primary-foreground, #FFFFFF);')
    expect(DESKTOP_BOOT_RECOVERY_STYLE).toContain('--dsh-recovery-focus-ring: var(--dsw-alias-brand-primary, #3A4ED0);')

    const darkAttrBlock = /body\[data-ds-dark-theme\] \[data-dsh-desktop-recovery\]\s*\{([^}]*)\}/.exec(
      DESKTOP_BOOT_RECOVERY_STYLE,
    )?.[1]
    const darkMediaBlock = /@media \(prefers-color-scheme: dark\)\s*\{\s*\[data-dsh-desktop-recovery\]\s*\{([^}]*)\}/.exec(
      DESKTOP_BOOT_RECOVERY_STYLE,
    )?.[1]
    expect(darkAttrBlock).toBeDefined()
    expect(darkMediaBlock).toBeDefined()

    for (const block of [darkAttrBlock!, darkMediaBlock!]) {
      expect(block).toContain('--dsh-recovery-muted: var(--dsw-alias-label-secondary, #A0A0A6);')
      expect(block).toContain('--dsh-recovery-primary-bg: var(--dsw-alias-button-primary-fill, #4F63E8);')
      expect(block).toContain('--dsh-recovery-primary-hover: var(--dsw-alias-button-primary-hover, #4356D6);')
      expect(block).toContain('--dsh-recovery-primary-fg: var(--dsw-alias-label-primary-foreground, #FFFFFF);')
      expect(block).toContain('--dsh-recovery-focus-ring: var(--dsw-alias-brand-primary, #8B9BFF);')
    }
  })
})
