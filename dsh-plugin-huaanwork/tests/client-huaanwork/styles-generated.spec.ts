import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, test } from 'vitest'
import { renderStylesModule } from '../../scripts/gen-huaanwork-styles.ts'

const stylesDir = resolve(import.meta.dirname, '../../src/client-huaanwork')
const readStyles = (): string => readFileSync(join(stylesDir, 'styles.css'), 'utf8')

describe('styles.generated.ts 新鲜度', () => {
  test('与 styles.css 保持同步(改 CSS 后跑 yarn gen:styles 重新生成)', () => {
    const css = readStyles()
    const generated = readFileSync(join(stylesDir, 'styles.generated.ts'), 'utf8')
    expect(generated).toBe(renderStylesModule(css))
  })
})

describe('全屏结果页整高布局', () => {
  test('.artifact-page 声明整高 flex 链,Markdown 在页内滚动且 HTML iframe 取剩余高度', () => {
    const rule = /\.artifact-page\s*\{([^}]*)\}/.exec(readStyles())?.[1]
    expect(rule).toBeDefined()
    expect(rule).toMatch(/display:\s*flex;/)
    expect(rule).toMatch(/flex-direction:\s*column;/)
    expect(rule).toMatch(/height:\s*100%;/)
    expect(rule).toMatch(/min-height:\s*0;/)
    expect(rule).toMatch(/overflow:\s*hidden;/)
  })
})

describe('专家团固定三列布局', () => {
  test('列表固定三列、等宽、同行等高且允许换行收缩', () => {
    const list = /\.expert-team-list\s*\{([^}]*)\}/.exec(readStyles())?.[1]
    expect(list).toMatch(/display:\s*grid;/)
    expect(list).toMatch(/grid-template-columns:\s*repeat\(3, minmax\(0, 1fr\)\);/)
    expect(list).toMatch(/align-items:\s*stretch;/)
    expect(list).toMatch(/align-content:\s*start;/)

    const item = /\.expert-team-list > li\s*\{([^}]*)\}/.exec(readStyles())?.[1]
    expect(item).toMatch(/min-width:\s*0;/)
    expect(item).toMatch(/display:\s*flex;/)
    expect(item).toMatch(/flex-direction:\s*column;/)

    const card = /\.expert-team-list \.team-card\s*\{([^}]*)\}/.exec(readStyles())?.[1]
    expect(card).toMatch(/flex:\s*1 1 auto;/)
    expect(card).toMatch(/height:\s*100%;/)
  })

  test('窄屏仍保持三列并只收紧间距与头部换行', () => {
    const css = readStyles()
    const narrow = /@media \(max-width: 640px\) \{([\s\S]*?)\n\}/.exec(css)?.[1]
    expect(narrow).toBeDefined()
    expect(narrow).toMatch(/gap:\s*6px;/)
    expect(narrow).toMatch(/padding:\s*10px;/)
    expect(narrow).toMatch(/flex-direction:\s*column;/)
    expect(css).toMatch(/grid-template-columns:\s*repeat\(3, minmax\(0, 1fr\)\);/)
  })
})

describe('插件市场响应式网格与开关焦点环', () => {
  test('.market-grid 在 >900 / 641–900 / ≤640 使用三/二/一列，且放在专家团窄屏规则之后', () => {
    const css = readStyles()
    const grid = /\.market-grid\s*\{([^}]*)\}/.exec(css)?.[1]
    expect(grid).toBeDefined()
    expect(grid).toMatch(/display:\s*grid;/)
    expect(grid).toMatch(/grid-template-columns:\s*repeat\(3, minmax\(0, 1fr\)\);/)
    expect(grid).toMatch(/align-items:\s*stretch;/)
    expect(grid).toMatch(/gap:\s*12px;/)

    const expertNarrowAt = css.indexOf('.expert-team-list .team-card-head')
    const marketMedia900 = css.indexOf('@media (max-width: 900px) {\n  .market-grid')
    const marketMedia640 = css.indexOf('@media (max-width: 640px) {\n  .market-grid')
    expect(expertNarrowAt).toBeGreaterThan(-1)
    expect(marketMedia900).toBeGreaterThan(expertNarrowAt)
    expect(marketMedia640).toBeGreaterThan(marketMedia900)

    const block900 = /@media \(max-width: 900px\) \{\s*\.market-grid\s*\{([^}]*)\}/.exec(css)?.[1]
    expect(block900).toMatch(/grid-template-columns:\s*repeat\(2, minmax\(0, 1fr\)\);/)
    expect(block900).toMatch(/gap:\s*8px;/)

    const block640 = /@media \(max-width: 640px\) \{\s*\.market-grid\s*\{([^}]*)\}/.exec(css)?.[1]
    expect(block640).toMatch(/grid-template-columns:\s*minmax\(0, 1fr\);/)
    expect(block640).toMatch(/gap:\s*6px;/)
  })

  test('.market-switch:focus-visible 声明显式焦点环', () => {
    const css = readStyles()
    expect(css).toMatch(/\.market-switch:focus-visible[\s\S]*?border-color:\s*var\(--accent\);/)
    expect(css).toMatch(/\.market-switch:focus-visible[\s\S]*?box-shadow:\s*0 0 0 3px var\(--accent-soft\);/)
  })

  test('带按钮横幅的 flex 布局限定在市场/设置作用域,不污染知识库/自动化等全局 .banner', () => {
    const css = readStyles()
    // 不得存在全局(行首未限定作用域)的 `.banner:has(> button)` 规则:其特异度(0,1,1)
    // 高于 .kb-banner/.missed-banner(0,1,0),会跨特性覆盖它们的 gap 与 >span flex(A26)。
    expect(css).not.toMatch(/(^|\n)\s*\.banner:has\(> button\)/)
    // 市场页与设置来源面板各自作用域内保留带按钮横幅的 flex + gap。
    expect(css).toMatch(/\.market-page \.banner:has\(> button\)/)
    expect(css).toMatch(/\.market-sources \.banner:has\(> button\)/)
  })
})

function parseVars(block: string): Record<string, string> {
  const vars: Record<string, string> = {}
  for (const match of block.matchAll(/(--[a-z-]+):\s*([^;]+);/g)) {
    vars[match[1]!] = match[2]!.trim()
  }
  return vars
}

function extractBlock(css: string, pattern: RegExp): string {
  const match = pattern.exec(css)
  expect(match?.[1], `missing CSS block for ${pattern}`).toBeDefined()
  return match![1]!
}

const EXPECTED_LIGHT_PALETTE: Record<string, string> = {
  '--bg': '#FCFCFC',
  '--surface': '#FFFFFF',
  '--sidebar-bg': '#F3F3F3',
  '--text': '#18181B',
  '--text-muted': '#5C6168',
  '--text-faint': '#666B73',
  '--border': '#E6E6E8',
  '--border-strong': '#D4D4D8',
  '--accent': '#3A4ED0',
  '--accent-fill': '#3A4ED0',
  '--accent-fill-hover': '#2C3DA8',
  '--accent-soft': '#EEF1FC',
  '--accent-ink': '#2C3DA8',
  '--approval': '#8A5A10',
  '--approval-fill': '#8A5A10',
  '--approval-bg': '#FBF6EA',
  '--approval-border': '#E8D7B0',
  '--success': '#1F7A4D',
  '--error': '#B3382C',
  '--error-fill': '#B3382C',
  '--error-bg': '#FDECEC',
  '--warning': '#C2410C',
  '--switch-knob': '#FFFFFF',
  '--shadow-card': '0 1px 2px rgba(24, 24, 27, 0.04), 0 4px 16px rgba(24, 24, 27, 0.05)',
  '--shadow-hover': '0 1px 3px rgba(24, 24, 27, 0.06), 0 6px 24px rgba(24, 24, 27, 0.08)',
  '--shadow-pop': '0 2px 6px rgba(24, 24, 27, 0.06), 0 12px 40px rgba(24, 24, 27, 0.1)',
}

const EXPECTED_DARK_PALETTE: Record<string, string> = {
  '--bg': '#181818',
  '--surface': '#1F1F1F',
  '--sidebar-bg': '#141414',
  '--text': '#E8E8EA',
  '--text-muted': '#A0A0A6',
  '--text-faint': '#8E8F98',
  '--border': '#2C2C2C',
  '--border-strong': '#3A3A3A',
  '--accent': '#8B9BFF',
  '--accent-fill': '#4F63E8',
  '--accent-fill-hover': '#4356D6',
  '--accent-soft': '#23283A',
  '--accent-ink': '#C8CDFF',
  '--approval': '#D9A441',
  '--approval-fill': '#9A6610',
  '--approval-bg': '#2A2415',
  '--approval-border': '#453A1E',
  '--success': '#5FBE85',
  '--error': '#EB7D70',
  '--error-fill': '#C53E31',
  '--error-bg': '#33201D',
  '--warning': '#FB923C',
  '--switch-knob': '#E8E8EA',
  '--shadow-card': '0 1px 2px rgba(0, 0, 0, 0.2), 0 4px 16px rgba(0, 0, 0, 0.25)',
  '--shadow-hover': '0 1px 3px rgba(0, 0, 0, 0.25), 0 6px 24px rgba(0, 0, 0, 0.32)',
  '--shadow-pop': '0 2px 6px rgba(0, 0, 0, 0.3), 0 12px 40px rgba(0, 0, 0, 0.4)',
}

describe('冷中性配色色板与实心控件护栏', () => {
  test('四处主题块 token 完整同步，无暖黄纸面或旧阴影残余', () => {
    const css = readStyles()
    const rootVars = parseVars(extractBlock(css, /(?:^|\n):root\s*\{([^}]*)\}/))
    const lightVars = parseVars(extractBlock(css, /html\[data-theme="light"\]\s*\{([^}]*)\}/))
    const darkMediaVars = parseVars(
      extractBlock(css, /@media \(prefers-color-scheme: dark\)\s*\{\s*:root:not\(\[data-theme\]\)\s*\{([^}]*)\}/),
    )
    const darkVars = parseVars(extractBlock(css, /html\[data-theme="dark"\]\s*\{([^}]*)\}/))

    const rootPaletteSubset = Object.fromEntries(
      Object.keys(EXPECTED_LIGHT_PALETTE).map((key) => [key, rootVars[key]]),
    )
    expect(rootPaletteSubset).toEqual(EXPECTED_LIGHT_PALETTE)
    expect(lightVars).toEqual(EXPECTED_LIGHT_PALETTE)
    expect(darkMediaVars).toEqual(EXPECTED_DARK_PALETTE)
    expect(darkVars).toEqual(EXPECTED_DARK_PALETTE)

    expect(css).not.toContain('#FAFAF8')
    expect(css).not.toContain('#F4F3EF')
    expect(css).not.toContain('rgba(27, 27, 31,')
    expect(css).not.toContain('纸面工作台')
  })

  test('实心强调/语义按钮、开关滑块与渐变头像使用填充 token，非文字指示器与 .btn-dark 保持原位', () => {
    const css = readStyles()

    expect(extractBlock(css, /\.btn\.primary\s*\{([^}]*)\}/)).toMatch(/background:\s*var\(--accent-fill\);/)
    expect(extractBlock(css, /\.btn\.primary:hover\s*\{([^}]*)\}/)).toMatch(/background:\s*var\(--accent-fill-hover\);/)
    expect(extractBlock(css, /\.send\s*\{([^}]*)\}/)).toMatch(/background:\s*var\(--accent-fill\);/)
    expect(extractBlock(css, /\.send:hover:not\(:disabled\)\s*\{([^}]*)\}/)).toMatch(/background:\s*var\(--accent-fill-hover\);/)
    expect(extractBlock(css, /\.auth-gate button\[type="submit"\]\s*\{([^}]*)\}/)).toMatch(/background:\s*var\(--accent-fill\);/)
    expect(extractBlock(css, /\.auth-gate button\[type="submit"\]:hover:not\(:disabled\)\s*\{([^}]*)\}/)).toMatch(
      /background:\s*var\(--accent-fill-hover\);/,
    )
    const authDisabled = extractBlock(css, /\.auth-gate button\[type="submit"\]:disabled\s*\{([^}]*)\}/)
    expect(authDisabled).toMatch(/opacity:\s*0\.45;/)
    expect(authDisabled).toMatch(/cursor:\s*default;/)
    expect(extractBlock(css, /\.auth-sidecar\s*\{([^}]*)\}/)).toMatch(/color:\s*var\(--text-muted\);/)

    const themeSegOn = extractBlock(css, /\.theme-seg button\.on\s*\{([^}]*)\}/)
    expect(themeSegOn).toMatch(/background:\s*var\(--accent-fill\);/)
    expect(themeSegOn).toMatch(/color:\s*#fff;/i)

    expect(extractBlock(css, /\.switch \.knob\s*\{([^}]*)\}/)).toMatch(/background:\s*var\(--switch-knob\);/)
    expect(extractBlock(css, /\.switch\.on\s*\{([^}]*)\}/)).toMatch(/background:\s*var\(--accent-fill\);/)
    expect(extractBlock(css, /\.switch\.on \.knob\s*\{([^}]*)\}/)).toMatch(/background:\s*#FFFFFF;/i)
    expect(extractBlock(css, /\.market-switch::before\s*\{([^}]*)\}/)).toMatch(/background:\s*var\(--switch-knob\);/)
    expect(extractBlock(css, /\.market-switch:checked\s*\{([^}]*)\}/)).toMatch(/background:\s*var\(--accent-fill\);/)
    expect(extractBlock(css, /\.market-switch:checked::before\s*\{([^}]*)\}/)).toMatch(/background:\s*#FFFFFF;/i)

    expect(extractBlock(css, /\.btn\.approve\s*\{([^}]*)\}/)).toMatch(/background:\s*var\(--approval-fill\);/)
    expect(extractBlock(css, /\.btn\.danger\s*\{([^}]*)\}/)).toMatch(/background:\s*var\(--error-fill\);/)
    const sendStop = extractBlock(css, /\.send\.stop:not\(:disabled\)\s*\{([^}]*)\}/)
    expect(sendStop).toMatch(/background:\s*var\(--error-fill\);/)
    expect(sendStop).toMatch(/color:\s*#fff;/i)

    expect(extractBlock(css, /\.user-row \.avatar\s*\{([^}]*)\}/)).toMatch(
      /linear-gradient\(135deg,\s*var\(--accent-fill\),\s*var\(--accent-fill-hover\)\)/,
    )
    expect(extractBlock(css, /\.account-menu-head \.avatar\s*\{([^}]*)\}/)).toMatch(
      /linear-gradient\(135deg,\s*var\(--accent-fill\),\s*var\(--accent-fill-hover\)\)/,
    )

    const btnDark = extractBlock(css, /\.btn-dark\s*\{([^}]*)\}/)
    expect(btnDark).toMatch(/background:\s*var\(--text\);/)
    expect(btnDark).toMatch(/color:\s*var\(--bg\);/)

    expect(extractBlock(css, /\.progress-total-bar::-webkit-progress-value\s*\{([^}]*)\}/)).toMatch(
      /background:\s*var\(--accent\);/,
    )
    expect(extractBlock(css, /\.subagent-run-dot\s*\{([^}]*)\}/)).toMatch(/background:\s*var\(--accent\);/)
  })

  test('AutomationsView 的 missed / timeout 使用独立警示色 var(--warning)，不复用审批琥珀且无硬编码 #B45309', () => {
    const automations = readFileSync(join(stylesDir, 'AutomationsView.tsx'), 'utf8')
    expect(automations).not.toContain('#B45309')
    expect(automations).toMatch(/missed:\s*\{\s*label:\s*"已错过",\s*color:\s*"var\(--warning\)"\s*\}/)
    expect(automations).toMatch(/timeout:\s*\{\s*label:\s*"超时",\s*color:\s*"var\(--warning\)"\s*\}/)
  })

  test('.seg 分段控件具备冷中性浅/深样式规则且位于 .automation-tabs 之前', () => {
    const css = readStyles()

    const segIndex = css.indexOf('\n.seg {')
    const automationTabsIndex = css.indexOf('\n.automation-tabs {')
    expect(segIndex).toBeGreaterThan(-1)
    expect(automationTabsIndex).toBeGreaterThan(segIndex)

    const seg = extractBlock(css, /(?:^|\n)\.seg\s*\{([^}]*)\}/)
    expect(seg).toMatch(/display:\s*flex;/)
    expect(seg).toMatch(/gap:\s*2px;/)
    expect(seg).toMatch(/background:\s*color-mix\(in srgb, var\(--text\) 6%, transparent\);/)
    expect(seg).toMatch(/border-radius:\s*var\(--radius-sm\);/)
    expect(seg).toMatch(/padding:\s*2px;/)

    const segButton = extractBlock(css, /(?:^|\n)\.seg button\s*\{([^}]*)\}/)
    expect(segButton).toMatch(/appearance:\s*none;/)
    expect(segButton).toMatch(/border:\s*0;/)
    expect(segButton).toMatch(/color:\s*var\(--text-muted\);/)
    expect(segButton).toMatch(/background:\s*transparent;/)
    expect(segButton).toMatch(/white-space:\s*nowrap;/)

    const segButtonHover = extractBlock(css, /(?:^|\n)\.seg button:hover:not\(\.on\)\s*\{([^}]*)\}/)
    expect(segButtonHover).toMatch(/color:\s*var\(--text\);/)

    const segButtonOn = extractBlock(css, /(?:^|\n)\.seg button\.on\s*\{([^}]*)\}/)
    expect(segButtonOn).toMatch(/background:\s*var\(--accent-fill\);/)
    expect(segButtonOn).toMatch(/color:\s*#fff;/i)
    expect(segButtonOn).not.toMatch(/var\(--accent\);/)

    const segButtonOnHover = extractBlock(css, /(?:^|\n)\.seg button\.on:hover\s*\{([^}]*)\}/)
    expect(segButtonOnHover).toMatch(/background:\s*var\(--accent-fill-hover\);/)

    const segButtonFocus = extractBlock(css, /(?:^|\n)\.seg button:focus-visible\s*\{([^}]*)\}/)
    expect(segButtonFocus).toMatch(/outline:\s*2px solid var\(--accent\);/)
  })
})

describe('主设置弹窗层级与分隔条隔离', () => {
  test('主设置遮罩高于分隔条且不改共享 .settings-overlay 层级，打开时隐藏分隔条并禁用命中', () => {
    const css = readStyles()

    expect(extractBlock(css, /(?:^|\n)\.settings-overlay\s*\{([^}]*)\}/)).toMatch(/z-index:\s*10;/)
    expect(extractBlock(css, /(?:^|\n)\.settings-main-overlay\s*\{([^}]*)\}/)).toMatch(/z-index:\s*30;/)
    const baseOverlayAt = css.indexOf('\n.settings-overlay {')
    const mainOverlayAt = css.indexOf('\n.settings-main-overlay {')
    expect(baseOverlayAt).toBeGreaterThan(-1)
    expect(mainOverlayAt).toBeGreaterThan(baseOverlayAt)
    expect(extractBlock(css, /(?:^|\n)\.col-divider\s*\{([^}]*)\}/)).toMatch(/z-index:\s*20;/)

    const isolatedDivider = extractBlock(css, /(?:^|\n)\.shell\.settings-open \.col-divider\s*\{([^}]*)\}/)
    expect(isolatedDivider).toMatch(/visibility:\s*hidden;/)
    expect(isolatedDivider).toMatch(/pointer-events:\s*none;/)
  })
})

describe('共享 .settings-pane 滚动条间距与切换稳定性', () => {
  test('.settings-pane 预留滚动条槽位与右侧间距，不覆盖上游滚动条皮肤且保持 .settings-body 列布局', () => {
    const css = readStyles()

    const pane = extractBlock(css, /(?:^|\n)\.settings-pane\s*\{([^}]*)\}/)
    expect(pane).toMatch(/min-width:\s*0;/)
    expect(pane).toMatch(/height:\s*560px;/)
    expect(pane).toMatch(/max-height:\s*70vh;/)
    expect(pane).toMatch(/overflow:\s*auto;/)
    expect(pane).toMatch(/padding-right:\s*10px;/)
    expect(pane).toMatch(/scrollbar-gutter:\s*stable;/)
    expect(pane).not.toMatch(/scrollbar-width\s*:/)
    expect(pane).not.toMatch(/scrollbar-color\s*:/)

    expect(css).not.toContain('::-webkit-scrollbar')

    const body = extractBlock(css, /(?:^|\n)\.settings-body\s*\{([^}]*)\}/)
    expect(body).toMatch(/grid-template-columns:\s*140px minmax\(0, 1fr\);/)
  })

  test('.settings-nav-credit 固定贴底、使用最弱文字色且禁止选中', () => {
    const css = readStyles()
    const credit = extractBlock(css, /(?:^|\n)\.settings-nav-credit\s*\{([^}]*)\}/)
    expect(credit).toMatch(/margin:\s*auto 0 0;/)
    expect(credit).toMatch(/color:\s*var\(--text-faint\);/)
    expect(credit).toMatch(/user-select:\s*none;/)
  })
})

describe('主设置弹窗拖拽样式与包含块隔离', () => {
  test('panel 与容器不建立包含块，拖拽态只用阴影不改边框宽度，拖动手柄局部禁用触摸手势', () => {
    const css = readStyles()

    const forbiddenContainingBlock = [
      /transform\s*:/,
      /will-change\s*:/,
      /filter\s*:/,
      /backdrop-filter\s*:/,
      /perspective\s*:/,
      /contain\s*:/,
      /content-visibility\s*:/,
      /container-type\s*:/,
    ]

    const mainPanel = extractBlock(css, /(?:^|\n)\.settings-main-panel\s*\{([^}]*)\}/)
    expect(mainPanel).toMatch(/position:\s*relative;/)
    for (const forbidden of [...forbiddenContainingBlock, /transition\s*:/]) {
      expect(mainPanel).not.toMatch(forbidden)
    }

    const panelBlocks = [
      extractBlock(css, /(?:^|\n)\.settings-panel,\s*\n\.confirm-modal\s*\{([^}]*)\}/),
      extractBlock(css, /(?:^|\n)\.settings-panel\.settings-wide\s*\{([^}]*)\}/),
      extractBlock(css, /(?:^|\n)\.settings-body\s*\{([^}]*)\}/),
      extractBlock(css, /(?:^|\n)\.settings-pane\s*\{([^}]*)\}/),
    ]
    for (const block of panelBlocks) {
      for (const forbidden of [...forbiddenContainingBlock, /touch-action\s*:\s*none/]) {
        expect(block).not.toMatch(forbidden)
      }
    }

    const dragHeader = extractBlock(css, /(?:^|\n)\.settings-drag-header\s*\{([^}]*)\}/)
    expect(dragHeader).toMatch(/gap:\s*10px;/)

    const dragHandle = extractBlock(css, /(?:^|\n)\.settings-drag-handle\s*\{([^}]*)\}/)
    expect(dragHandle).toMatch(/flex:\s*1;/)
    expect(dragHandle).toMatch(/align-self:\s*stretch;/)
    expect(dragHandle).toMatch(/cursor:\s*grab;/)
    expect(dragHandle).toMatch(/touch-action:\s*none;/)

    const draggingPanel = extractBlock(css, /(?:^|\n)\.settings-main-panel\.is-dragging\s*\{([^}]*)\}/)
    expect(draggingPanel).toMatch(/user-select:\s*none;/)
    expect(draggingPanel).toMatch(/box-shadow:\s*[^;]*var\(--border-strong\)[^;]*var\(--shadow-hover\)[^;]*var\(--shadow-pop\);/)
    expect(draggingPanel).not.toMatch(/border(?:-width)?\s*:/)
    for (const forbidden of [...forbiddenContainingBlock, /transition\s*:/]) {
      expect(draggingPanel).not.toMatch(forbidden)
    }

    const draggingHandle = extractBlock(css, /(?:^|\n)\.settings-main-panel\.is-dragging \.settings-drag-handle\s*\{([^}]*)\}/)
    expect(draggingHandle).toMatch(/cursor:\s*grabbing;/)

    const sharedHeader = extractBlock(css, /(?:^|\n)\.pane-header\s*\{([^}]*)\}/)
    expect(sharedHeader).not.toMatch(/cursor:\s*grab/)
    expect(sharedHeader).not.toMatch(/touch-action:\s*none/)
  })
})
