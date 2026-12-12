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
