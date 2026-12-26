# HuaAnWork 冷中性配色改版 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将 HuaAnWork 主工作台、桌面自有原生窗口、启动失败恢复条与兼容模式 36px 控制条统一切换为冷中性工程台色板，补齐深色实心按钮与原生卡片层级对比度，满足规格 §5 核对表中全部 37 项 WCAG AA（>= 4.5:1）与关键 UI 边界（>= 3:1）约束（不改变既有未选中控件形态），不改功能、布局、文案或上游子模块。

**Architecture:** 保持既有 CSS 变量分层与宿主别名委派不变。工作台在 `styles.css` 四处主题块同步更新中性/语义色并新增 `--accent-fill`、`--accent-fill-hover`、`--approval-fill`、`--error-fill`、`--warning`、`--switch-knob` 六个 token，由 `gen:styles` 同步到 `styles.generated.ts`；`AutomationsView.tsx` 改用 `var(--warning)`；原生窗口更新 `native-ui/shared/theme.css`，同步调整 `button.tsx` 悬停/危险透明度并在 `onboarding.css` 补齐 `--primary-hover` 宿主别名映射；`desktop-boot-recovery.ts` 全部回退色改包 `var(--dsw-alias-*, …)` 并去掉 `--dsh-boot-*` 遮蔽层；`compatibility-chrome/style.css` 仅改顶部 `:root`/`@media` 变量块并拆分 `--dsh-desktop-frame-fill` 与 `--dsw-alias-bg-layer-1`。

**Tech Stack:** CSS Custom Properties、Tailwind CSS v4（`native-ui` 与 `onboarding.css`）、TypeScript、React、Vite（`vite.client.config.ts` / `vite.native-ui.config.ts`）、Vitest、Yarn 4.18.0（Corepack）；不新增依赖。

**Spec:** [HuaAnWork 冷中性配色改版设计](../specs/2026-12-26-cool-neutral-palette-design.md)（含 D1–D8、37 项 WCAG 2.1 对比度核对表及 R-1/R-2 选项 A 裁定；已在 Task 0 确认入库）。

---

## Global Constraints & 执行前卫生

- **源码基线**：`32b3194707d736747fa23c460b3da0c5a0de11fe`（`32b3194707..2b1f1d2af4` 仅含首版规格文档，源码一致）。文内行号仅作该基线的核对锚点，**所有样式编辑均按选择器/上下文匹配定位**，禁止按行号做机械区间替换。
- **工作区卫生**：当前工作区存在 5 个与本任务无关的已修改文件（`dsh-plugin-huaanwork/README.md`、`README.zh.md`、`package.json`、`tests/client-huaanwork/knowledgeLogic.spec.ts`、`tests/package.spec.ts`）；校准版规格、本计划与评审记录已在 Task 0 入库。实施期间**禁止**使用 `git add -A`、`git add .`、`git restore .` 或 `git clean`；所有提交必须按显式文件路径 `git add`。
- **若使用独立 worktree（`superpowers:using-git-worktrees`）**：先确保 Task 0 文档提交已包含在分支基线中（或先同步最新规格与计划），再按 `AGENTS.md` 执行 `git submodule update --init --recursive` 与 `corepack yarn install --immutable`，并在跑 workspace `typecheck`/`build` 前确认内部依赖包产物已就绪；在当前主工作树实施则不必重复初始化。
- **范围硬边界（D1–D8、§2.2、§6）**：
  - 不修改 `deepseek-harness/`、兼容模式官方客户端 viewport、`build/tray-icon.svg` 及由其生成的托盘 PNG、应用图标（`build/app-icon*.png`、`build/app-icon.ico`）。
  - 不修改 6 处 Electron `BrowserWindow` 的硬编码 `backgroundColor: '#202124'`（`window-options.ts`、`desktop-dialog-window.ts`、`setup-wizard-window.ts`、`startup-recovery-window.ts`、`profile-create-window.ts`、`profile-selection-window.ts`）与 2 处 Windows `titleBarOverlay.symbolColor: '#7f858f'`（`window-options.ts`、`auxiliary-window-options.ts`）。
  - 不修改 `.btn-dark`（同时承担创建操作与删除/下架/移除确认，保持 `var(--text)` / `var(--bg)` 中性反相）、`.team-leave-dialog` 阴影形状、`.dshDesktopRemoteControlDot` `#ef4444`、`.project-item.active .recent-meta` 既有透明度、原生窗口既有 Tailwind `amber-*` 告警点缀、`runResultRender.ts` 固定浅色画布。
  - 开发、构建、验证与本机真机启动统一走 workspace 命令（`corepack yarn workspace dsh-plugin-huaanwork ...`），禁止运行根 `corepack yarn dev` / `build` 以免触发 `market:prepare` 与 `aa:prepare-release` 副作用；不并行运行带 AA 的门禁。
  - Windows 原生窗口若无真机，诚实记为 `PENDING / BLOCKED`，不得以 macOS 结果冒充跨平台已验收。

---

### Task 0: 规格确认、文档入库与基线快照（不改产品代码）

**Files:**
- Confirm / Commit: `docs/superpowers/specs/2026-12-26-cool-neutral-palette-design.md`
- Commit: `docs/superpowers/plans/2026-12-26-cool-neutral-palette.md`
- Commit (optional, per team convention): `docs/superpowers/plans/2026-12-26-cool-neutral-palette-plan-review.md`

- [x] **Step 1: Owner 确认校准版规格及裁定（R-1 选项 A / R-2 选项 A / N-7 修正 / 状态更新）**

三项裁定均已落地至规格文件 [2026-12-26-cool-neutral-palette-design.md](../specs/2026-12-26-cool-neutral-palette-design.md)：
1. **R-1（选项 A）**：浅色 `--warning` 维持 `#C2410C`，在 §3.3 明确其与 `--error` `#B3382C` 色相接近，依赖行内显式中文状态标签（「已错过」/「超时」vs「失败」）区分，不单靠颜色传递语义。
2. **R-2（选项 A）**：已收窄规格 §4 与 §5 表述——表内 37 项关键及最差底色组合（含深色实心语义按钮与深色开关滑块等关键 UI 边界 >= 3:1）满足所列阈值；既有未选中 `Switch` / `RadioGroupItem` 外框与轨道维持发丝边形态，`--input` 与 `--border` 分离以避免与卡片同色融合，不承诺 3:1。
3. **N-7（已修正）**：规格 §3 第 56 行深色 `--error` 白字对比度已由 `3.29:1` 勘误为 `2.73:1`（不影响 `--error-fill: #C53E31`）。
4. 规格状态行已更新为「已确认，进入实施」。

- [x] **Step 2: 按显式路径单独提交文档**

在当前分支显式入库 3 份文档（实施 Task 1–5 前如不直接在 `master` 提交，可从本提交切出特性分支），确保后续代码提交所对照的规格已在 git 历史中固化：

```sh
git add docs/superpowers/specs/2026-12-26-cool-neutral-palette-design.md \
  docs/superpowers/plans/2026-12-26-cool-neutral-palette.md \
  docs/superpowers/plans/2026-12-26-cool-neutral-palette-plan-review.md
git commit -m "docs(palette): finalize calibrated cool-neutral palette spec and plan"
```

- [ ] **Step 3: 记录实施基线 `BASE` 与工作区卫生快照**

Run:
```sh
BASE=$(git rev-parse HEAD)
echo "BASE=$BASE"
git status --short
```
Expected: 记录 `BASE` SHA 与当前 `git status --short` 输出（仅剩 5 个与本任务无关的既改文件），作为 Task 6 Step 4 的对照基线。

---

### Task 1: 工作台冷中性色板、实心控件迁移与静态护栏

**Files:**
- Modify: `dsh-plugin-huaanwork/tests/client-huaanwork/styles-generated.spec.ts`
- Modify: `dsh-plugin-huaanwork/src/client-huaanwork/styles.css`（按选择器定位；基线锚点：4 处主题块 `1-106`、`.user-row .avatar` `611-622`、`.btn.primary/.approve/.danger` `1076-1102`、`.send/.send.stop` `1281-1313`、`.artifact-markdown` 注释 `1508`、`.theme-seg button.on` `2066-2069`、`.account-menu-head .avatar` `2619-2630`、`.auth-gate button[type="submit"]` `2690-2699` [保留 `2701-2704` `:disabled` 与 `2706-2710` `.auth-sidecar`]、`.switch` 滑块/开启态 `3103-3122`、`.market-switch` 滑块/开启态 `5632-5645`）
- Regenerate: `dsh-plugin-huaanwork/src/client-huaanwork/styles.generated.ts`

- [ ] **Step 1: 在 `styles-generated.spec.ts` 中编写失败的静态色板与实心控件护栏测试**

在 `dsh-plugin-huaanwork/tests/client-huaanwork/styles-generated.spec.ts` 末尾追加以下测试块（校验四处主题块全部 26 个色板/阴影 token 严格同步、无旧暖黄纸面残余、全部 §3.3 实心控件与开关滑块/渐变规则正确、`.auth-gate` 紧邻的 `:disabled` 与 `.auth-sidecar` 完好、`.btn-dark` 保持中性、两处旧注释清理完毕）：

```ts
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
})
```

- [ ] **Step 2: 运行测试确认失败**

Run:
```sh
corepack yarn workspace dsh-plugin-huaanwork test tests/client-huaanwork/styles-generated.spec.ts
```
Expected: FAIL（`四处主题块 token 完整同步` 与 `实心强调/语义按钮` 两条新断言红灯，现有 7 条断言绿灯）。

- [ ] **Step 3: 更新 `styles.css` 并重新生成 `styles.generated.ts`**

1. 替换 `dsh-plugin-huaanwork/src/client-huaanwork/styles.css` 第 1–106 行为：

```css
/* HuaAnWork — 冷中性工程台 Cool-Neutral Workbench */

:root {
  --bg: #FCFCFC;
  --surface: #FFFFFF;
  --sidebar-bg: #F3F3F3;
  --text: #18181B;
  --text-muted: #5C6168;
  --text-faint: #666B73;
  --border: #E6E6E8;
  --border-strong: #D4D4D8;
  --accent: #3A4ED0;
  --accent-fill: #3A4ED0;
  --accent-fill-hover: #2C3DA8;
  --accent-soft: #EEF1FC;
  --accent-ink: #2C3DA8;
  --approval: #8A5A10;
  --approval-fill: #8A5A10;
  --approval-bg: #FBF6EA;
  --approval-border: #E8D7B0;
  --success: #1F7A4D;
  --error: #B3382C;
  --error-fill: #B3382C;
  --error-bg: #FDECEC;
  --warning: #C2410C;
  --switch-knob: #FFFFFF;
  --shadow-card: 0 1px 2px rgba(24, 24, 27, 0.04), 0 4px 16px rgba(24, 24, 27, 0.05);
  --shadow-hover: 0 1px 3px rgba(24, 24, 27, 0.06), 0 6px 24px rgba(24, 24, 27, 0.08);
  --shadow-pop: 0 2px 6px rgba(24, 24, 27, 0.06), 0 12px 40px rgba(24, 24, 27, 0.1);
  --radius-sm: 6px;
  --radius-md: 10px;
  --radius-lg: 14px;
  --font-display: "Fraunces", "Noto Serif SC", "Songti SC", serif;
  --font-ui: "Instrument Sans", "Noto Sans SC", "PingFang SC", ui-sans-serif, system-ui, sans-serif;
  --font-mono: "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace;

  color: var(--text);
  background: var(--bg);
  font-family: var(--font-ui);
  font-size: 15px;
}

@media (prefers-color-scheme: dark) {
  :root:not([data-theme]) {
    --bg: #181818;
    --surface: #1F1F1F;
    --sidebar-bg: #141414;
    --text: #E8E8EA;
    --text-muted: #A0A0A6;
    --text-faint: #8E8F98;
    --border: #2C2C2C;
    --border-strong: #3A3A3A;
    --accent: #8B9BFF;
    --accent-fill: #4F63E8;
    --accent-fill-hover: #4356D6;
    --accent-soft: #23283A;
    --accent-ink: #C8CDFF;
    --approval: #D9A441;
    --approval-fill: #9A6610;
    --approval-bg: #2A2415;
    --approval-border: #453A1E;
    --success: #5FBE85;
    --error: #EB7D70;
    --error-fill: #C53E31;
    --error-bg: #33201D;
    --warning: #FB923C;
    --switch-knob: #E8E8EA;
    --shadow-card: 0 1px 2px rgba(0, 0, 0, 0.2), 0 4px 16px rgba(0, 0, 0, 0.25);
    --shadow-hover: 0 1px 3px rgba(0, 0, 0, 0.25), 0 6px 24px rgba(0, 0, 0, 0.32);
    --shadow-pop: 0 2px 6px rgba(0, 0, 0, 0.3), 0 12px 40px rgba(0, 0, 0, 0.4);
  }
}

html[data-theme="dark"] {
  --bg: #181818;
  --surface: #1F1F1F;
  --sidebar-bg: #141414;
  --text: #E8E8EA;
  --text-muted: #A0A0A6;
  --text-faint: #8E8F98;
  --border: #2C2C2C;
  --border-strong: #3A3A3A;
  --accent: #8B9BFF;
  --accent-fill: #4F63E8;
  --accent-fill-hover: #4356D6;
  --accent-soft: #23283A;
  --accent-ink: #C8CDFF;
  --approval: #D9A441;
  --approval-fill: #9A6610;
  --approval-bg: #2A2415;
  --approval-border: #453A1E;
  --success: #5FBE85;
  --error: #EB7D70;
  --error-fill: #C53E31;
  --error-bg: #33201D;
  --warning: #FB923C;
  --switch-knob: #E8E8EA;
  --shadow-card: 0 1px 2px rgba(0, 0, 0, 0.2), 0 4px 16px rgba(0, 0, 0, 0.25);
  --shadow-hover: 0 1px 3px rgba(0, 0, 0, 0.25), 0 6px 24px rgba(0, 0, 0, 0.32);
  --shadow-pop: 0 2px 6px rgba(0, 0, 0, 0.3), 0 12px 40px rgba(0, 0, 0, 0.4);
}

html[data-theme="light"] {
  --bg: #FCFCFC;
  --surface: #FFFFFF;
  --sidebar-bg: #F3F3F3;
  --text: #18181B;
  --text-muted: #5C6168;
  --text-faint: #666B73;
  --border: #E6E6E8;
  --border-strong: #D4D4D8;
  --accent: #3A4ED0;
  --accent-fill: #3A4ED0;
  --accent-fill-hover: #2C3DA8;
  --accent-soft: #EEF1FC;
  --accent-ink: #2C3DA8;
  --approval: #8A5A10;
  --approval-fill: #8A5A10;
  --approval-bg: #FBF6EA;
  --approval-border: #E8D7B0;
  --success: #1F7A4D;
  --error: #B3382C;
  --error-fill: #B3382C;
  --error-bg: #FDECEC;
  --warning: #C2410C;
  --switch-knob: #FFFFFF;
  --shadow-card: 0 1px 2px rgba(24, 24, 27, 0.04), 0 4px 16px rgba(24, 24, 27, 0.05);
  --shadow-hover: 0 1px 3px rgba(24, 24, 27, 0.06), 0 6px 24px rgba(24, 24, 27, 0.08);
  --shadow-pop: 0 2px 6px rgba(24, 24, 27, 0.06), 0 12px 40px rgba(24, 24, 27, 0.1);
}
```

2. 按 §3.3 **以选择器定位**逐处更新 `styles.css` 中的规则块（替换第 1–106 行后下方行号会整体下移，括号中基线行号仅作核对，禁止按行号切片）：

- `.user-row .avatar`（基线第 611–622 行）与 `.account-menu-head .avatar`（基线第 2619–2630 行）：
  ```css
  background: linear-gradient(135deg, var(--accent-fill), var(--accent-fill-hover));
  ```
- `.btn.primary` / `.btn.primary:hover` / `.btn.approve` / `.btn.danger`（基线第 1076–1102 行）：
  ```css
  .btn.primary {
    background: var(--accent-fill);
    border-color: transparent;
    color: #fff;
  }

  .btn.primary:hover {
    background: var(--accent-fill-hover);
  }

  .btn.approve {
    background: var(--approval-fill);
    border-color: transparent;
    color: #fff;
  }

  .btn.reject {
    background: transparent;
    border-color: var(--approval-border);
    color: var(--approval);
  }

  .btn.danger {
    background: var(--error-fill);
    border-color: transparent;
    color: #fff;
  }
  ```
- `.send` / `.send:hover:not(:disabled)` / `.send.stop:not(:disabled)`（基线第 1281–1313 行）：
  ```css
  .send {
    appearance: none;
    border: 0;
    border-radius: 50%;
    width: 30px;
    height: 30px;
    background: var(--accent-fill);
    color: #fff;
    cursor: pointer;
    display: grid;
    place-items: center;
    font-size: 14px;
    flex-shrink: 0;
  }

  .send:hover:not(:disabled) {
    background: var(--accent-fill-hover);
  }

  .send:disabled {
    background: var(--border-strong);
    cursor: default;
  }

  .send.stop:not(:disabled) {
    background: var(--error-fill);
    color: #fff;
    border-radius: 8px;
    font-size: 12px;
    width: auto;
    height: auto;
    padding: 6px 16px;
    font-weight: 600;
  }
  ```
- `.artifact-markdown` 前注释（基线第 1508 行）：
  ```css
  /* 上游 Markdown 组件只读 --dsw-* 令牌；桌面壳未装载上游主题表，按冷中性工程台就地从根变量映射。 */
  ```
- `.theme-seg button.on`（基线第 2066–2069 行）：
  ```css
  .theme-seg button.on {
    background: var(--accent-fill);
    color: #fff;
  }
  ```
- `.auth-gate button[type="submit"]`（基线第 2690–2699 行）：**仅替换本规则并在其 `}` 之后插入 `:hover:not(:disabled)`，完整保留紧邻的 `.auth-gate button[type="submit"]:disabled`（基线第 2701–2704 行）与 `.auth-sidecar`（基线第 2706–2710 行）**：
  ```css
  .auth-gate button[type="submit"] {
    appearance: none;
    border: 0;
    background: var(--accent-fill);
    color: #fff;
    border-radius: var(--radius-sm);
    padding: 10px 14px;
    font-weight: 600;
    cursor: pointer;
  }

  .auth-gate button[type="submit"]:hover:not(:disabled) {
    background: var(--accent-fill-hover);
  }
  ```
- `.switch .knob` / `.switch.on` / `.switch.on .knob`（按选择器定位，基线第 3103–3122 行）：
  ```css
  .switch .knob {
    position: absolute;
    top: 1px;
    left: 1px;
    width: 13px;
    height: 13px;
    border-radius: 50%;
    background: var(--switch-knob);
    box-shadow: 0 1px 2px rgba(0, 0, 0, 0.18);
    transition: transform 140ms ease-out;
  }

  .switch.on {
    background: var(--accent-fill);
    border-color: transparent;
  }

  .switch.on .knob {
    transform: translateX(13px);
    background: #FFFFFF;
  }
  ```
- `.market-switch::before` / `.market-switch:checked` / `.market-switch:checked::before`（按选择器定位，基线第 5632–5645 行）：
  ```css
  .market-switch::before {
    content: "";
    position: absolute;
    top: 1px;
    left: 1px;
    width: 13px;
    height: 13px;
    border-radius: 50%;
    background: var(--switch-knob);
    box-shadow: 0 1px 2px rgba(0, 0, 0, 0.18);
    transition: transform 140ms ease-out;
  }
  .market-switch:checked { background: var(--accent-fill); border-color: transparent; }
  .market-switch:checked::before { transform: translateX(13px); background: #FFFFFF; }
  ```

3. 同步生成 `styles.generated.ts`：
```sh
corepack yarn workspace dsh-plugin-huaanwork gen:styles
```
Expected: `gen-huaanwork-styles: styles.generated.ts regenerated from styles.css`

- [ ] **Step 4: 运行测试确认通过**

Run:
```sh
corepack yarn workspace dsh-plugin-huaanwork test tests/client-huaanwork/styles-generated.spec.ts
```
Expected: PASS（全部测试通过，包括新鲜度、四处主题块同步与实心控件护栏）。

- [ ] **Step 5: 提交 Task 1**

```sh
git add dsh-plugin-huaanwork/src/client-huaanwork/styles.css \
  dsh-plugin-huaanwork/src/client-huaanwork/styles.generated.ts \
  dsh-plugin-huaanwork/tests/client-huaanwork/styles-generated.spec.ts
git commit -m "style(workbench): switch styles.css to cool-neutral palette and fill tokens"
```

---

### Task 2: 自动化运行记录独立警示色 `--warning`（D8）

**Files:**
- Modify: `dsh-plugin-huaanwork/tests/client-huaanwork/styles-generated.spec.ts`
- Modify: `dsh-plugin-huaanwork/src/client-huaanwork/AutomationsView.tsx:91-97`（保留第 90 行 JSDoc 注释）

- [ ] **Step 1: 在 `styles-generated.spec.ts` 中追加失败测试**

在 `冷中性配色色板与实心控件护栏` `describe` 内追加：

```ts
  test('AutomationsView 的 missed / timeout 使用独立警示色 var(--warning)，不复用审批琥珀且无硬编码 #B45309', () => {
    const automations = readFileSync(join(stylesDir, 'AutomationsView.tsx'), 'utf8')
    expect(automations).not.toContain('#B45309')
    expect(automations).toMatch(/missed:\s*\{\s*label:\s*"已错过",\s*color:\s*"var\(--warning\)"\s*\}/)
    expect(automations).toMatch(/timeout:\s*\{\s*label:\s*"超时",\s*color:\s*"var\(--warning\)"\s*\}/)
  })
```

- [ ] **Step 2: 运行测试确认失败**

Run:
```sh
corepack yarn workspace dsh-plugin-huaanwork test tests/client-huaanwork/styles-generated.spec.ts
```
Expected: FAIL（`AutomationsView.tsx` 仍含 `#B45309`）。

- [ ] **Step 3: 修改 `AutomationsView.tsx:91-97`（保留第 90 行 JSDoc 注释）**

将 `dsh-plugin-huaanwork/src/client-huaanwork/AutomationsView.tsx` 中 `RUN_STATUS_META` 更新为：

```ts
const RUN_STATUS_META: Record<RunStatus, { label: string; className?: "ok" | "err"; color?: string }> = {
  ok: { label: "成功", className: "ok" },
  error: { label: "失败", className: "err" },
  missed: { label: "已错过", color: "var(--warning)" },
  timeout: { label: "超时", color: "var(--warning)" },
  cancelled: { label: "已取消", color: "var(--text-muted)" },
};
```

- [ ] **Step 4: 运行定向与回归测试确认通过**

Run:
```sh
corepack yarn workspace dsh-plugin-huaanwork test \
  tests/client-huaanwork/styles-generated.spec.ts \
  tests/client-huaanwork/automations-runs-delete.spec.ts \
  tests/client-huaanwork/appWiring.spec.ts
```
Expected: PASS。

- [ ] **Step 5: 提交 Task 2**

```sh
git add dsh-plugin-huaanwork/src/client-huaanwork/AutomationsView.tsx \
  dsh-plugin-huaanwork/tests/client-huaanwork/styles-generated.spec.ts
git commit -m "style(automations): use --warning token for missed and timeout statuses"
```

---

### Task 3: 桌面自有原生窗口色板、`Button` 悬停/危险态与 `onboarding.css` 别名联动

**Files:**
- Modify: `dsh-plugin-huaanwork/tests/native-ui-frame.spec.ts`
- Modify: `dsh-plugin-huaanwork/src/native-ui/shared/theme.css:6-65`
- Modify: `dsh-plugin-huaanwork/src/native-ui/components/ui/button.tsx:10-16`
- Modify: `dsh-plugin-huaanwork/src/client/onboarding.css:12-45`

- [ ] **Step 1: 在 `native-ui-frame.spec.ts` 中编写失败测试**

在 `dsh-plugin-huaanwork/tests/native-ui-frame.spec.ts` 中补充读取 `button.tsx` 与 `onboarding.css`，并追加测试断言（校验 `theme.css` 规格 §4 14 组冷中性变量〔浅色 18 个含 `--radius` / 深色 17 个〕、深色 `--secondary`/`--muted: #2A2A2A` 与 `--card: #1F1F1F` 分离、`--input` 与 `--border` 分离、`button.tsx` 悬停/危险态、`onboarding.css` 纯宿主别名零 hex）：

```ts
const buttonSource = readFileSync(new URL('../src/native-ui/components/ui/button.tsx', import.meta.url), 'utf8')
const onboardingCss = readFileSync(new URL('../src/client/onboarding.css', import.meta.url), 'utf8')

function extractVars(block: string): Record<string, string> {
  const vars: Record<string, string> = {}
  for (const match of block.matchAll(/(--[a-z-]+):\s*([^;]+);/g)) {
    vars[match[1]!] = match[2]!.trim()
  }
  return vars
}
```

并在 `describe('Desktop-owned native UI frame', ...)` 内追加：

```ts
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
```

- [ ] **Step 2: 运行测试确认失败**

Run:
```sh
corepack yarn workspace dsh-plugin-huaanwork test tests/native-ui-frame.spec.ts
```
Expected: FAIL（新增的两条断言红灯）。

- [ ] **Step 3: 更新 `theme.css`、`button.tsx` 与 `onboarding.css`**

1. 更新 `dsh-plugin-huaanwork/src/native-ui/shared/theme.css` 第 6–65 行：

```css
@theme inline {
  --font-sans: "Inter Variable", sans-serif;
  --color-background: var(--background);
  --color-foreground: var(--foreground);
  --color-card: var(--card);
  --color-card-foreground: var(--card-foreground);
  --color-popover: var(--popover);
  --color-popover-foreground: var(--popover-foreground);
  --color-muted: var(--muted);
  --color-muted-foreground: var(--muted-foreground);
  --color-primary: var(--primary);
  --color-primary-hover: var(--primary-hover);
  --color-primary-foreground: var(--primary-foreground);
  --color-secondary: var(--secondary);
  --color-secondary-foreground: var(--secondary-foreground);
  --color-destructive: var(--destructive);
  --color-border: var(--border);
  --color-input: var(--input);
  --color-ring: var(--ring);
}

:root {
  --background: #FCFCFC;
  --foreground: #18181B;
  --card: #FFFFFF;
  --card-foreground: #18181B;
  --popover: #FFFFFF;
  --popover-foreground: #18181B;
  --primary: #3A4ED0;
  --primary-hover: #2C3DA8;
  --primary-foreground: #FFFFFF;
  --secondary: #F3F3F3;
  --secondary-foreground: #18181B;
  --muted: #F3F3F3;
  --muted-foreground: #5C6168;
  --destructive: #B3382C;
  --border: #E6E6E8;
  --input: #D4D4D8;
  --ring: #3A4ED0;
  --radius: 0.625rem;
}

@media (prefers-color-scheme: dark) {
  :root {
    --background: #181818;
    --foreground: #E8E8EA;
    --card: #1F1F1F;
    --card-foreground: #E8E8EA;
    --popover: #1F1F1F;
    --popover-foreground: #E8E8EA;
    --primary: #4F63E8;
    --primary-hover: #4356D6;
    --primary-foreground: #FFFFFF;
    --secondary: #2A2A2A;
    --secondary-foreground: #E8E8EA;
    --muted: #2A2A2A;
    --muted-foreground: #A0A0A6;
    --destructive: #EB7D70;
    --border: #2C2C2C;
    --input: #3A3A3A;
    --ring: #8B9BFF;
  }
}
```

2. 更新 `dsh-plugin-huaanwork/src/native-ui/components/ui/button.tsx` 第 10–16 行：

```tsx
      variant: {
        default: 'bg-primary text-primary-foreground hover:bg-primary-hover',
        outline: 'border-border bg-background hover:bg-muted hover:text-foreground',
        secondary: 'bg-secondary text-secondary-foreground hover:bg-secondary/80',
        ghost: 'hover:bg-muted hover:text-foreground',
        destructive: 'bg-destructive/10 text-destructive hover:bg-destructive/15',
      },
```

3. 更新 `dsh-plugin-huaanwork/src/client/onboarding.css` 第 12–45 行（只新增两行宿主别名映射，不写任何 hex）：

```css
@theme inline {
  --color-background: var(--background);
  --color-foreground: var(--foreground);
  --color-card: var(--card);
  --color-card-foreground: var(--foreground);
  --color-popover: var(--popover);
  --color-popover-foreground: var(--foreground);
  --color-muted: var(--muted);
  --color-muted-foreground: var(--muted-foreground);
  --color-primary: var(--primary);
  --color-primary-hover: var(--primary-hover);
  --color-primary-foreground: var(--primary-foreground);
  --color-secondary: var(--secondary);
  --color-secondary-foreground: var(--foreground);
  --color-destructive: var(--destructive);
  --color-border: var(--border);
  --color-input: var(--border);
  --color-ring: var(--ring);
}

body:has(.dshDesktopOnboardingContent) {
  --background: var(--dsw-alias-bg-base);
  --foreground: var(--dsw-alias-label-primary);
  --card: var(--dsw-alias-bg-layer-1);
  --popover: var(--dsw-alias-bg-layer-1);
  --primary: var(--dsw-alias-button-primary-fill);
  --primary-hover: var(--dsw-alias-button-primary-hover, var(--dsw-alias-button-primary-fill));
  --primary-foreground: var(--dsw-alias-label-primary-foreground);
  --secondary: var(--dsw-alias-interactive-bg-active);
  --muted: var(--dsw-alias-bg-layer-2);
  --muted-foreground: var(--dsw-alias-label-secondary);
  --destructive: var(--dsw-alias-state-error-primary);
  --border: var(--dsw-alias-border-l2);
  --ring: var(--dsw-alias-border-l3);
  --radius: 0.625rem;
}
```

- [ ] **Step 4: 运行测试确认通过**

Run:
```sh
corepack yarn workspace dsh-plugin-huaanwork test \
  tests/native-ui-frame.spec.ts \
  tests/setup-wizard-native-ui.spec.ts
```
Expected: PASS。

- [ ] **Step 5: 提交 Task 3**

```sh
git add dsh-plugin-huaanwork/src/native-ui/shared/theme.css \
  dsh-plugin-huaanwork/src/native-ui/components/ui/button.tsx \
  dsh-plugin-huaanwork/src/client/onboarding.css \
  dsh-plugin-huaanwork/tests/native-ui-frame.spec.ts
git commit -m "style(native-ui): apply cool-neutral tokens and fix primary/destructive hover"
```

---

### Task 4: 启动失败恢复条回退色与 `--dsw-alias-*` 宿主优先

**Files:**
- Modify: `dsh-plugin-huaanwork/tests/desktop-boot-recovery.spec.ts`
- Modify: `dsh-plugin-huaanwork/src/desktop-boot-recovery.ts:18-78`

- [ ] **Step 1: 在 `desktop-boot-recovery.spec.ts` 中编写失败测试**

在 `dsh-plugin-huaanwork/tests/desktop-boot-recovery.spec.ts` 的 `describe` 内追加：

```ts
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
```

- [ ] **Step 2: 运行测试确认失败**

Run:
```sh
corepack yarn workspace dsh-plugin-huaanwork test tests/desktop-boot-recovery.spec.ts
```
Expected: FAIL（仍含 `--dsh-boot-label-secondary`、硬编码 `#5b8def` 及未包 `--dsw-alias-*` 的深色规则）。

- [ ] **Step 3: 更新 `desktop-boot-recovery.ts:18-78`**

替换 `dsh-plugin-huaanwork/src/desktop-boot-recovery.ts` 中的 `DESKTOP_BOOT_RECOVERY_STYLE`：

```ts
export const DESKTOP_BOOT_RECOVERY_STYLE = `
[data-dsh-desktop-recovery] {
  --dsh-recovery-muted: var(--dsw-alias-label-secondary, #5C6168);
  --dsh-recovery-primary-bg: var(--dsw-alias-button-primary-fill, #3A4ED0);
  --dsh-recovery-primary-hover: var(--dsw-alias-button-primary-hover, #2C3DA8);
  --dsh-recovery-primary-fg: var(--dsw-alias-label-primary-foreground, #FFFFFF);
  --dsh-recovery-focus-ring: var(--dsw-alias-brand-primary, #3A4ED0);
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 12px;
  width: min(480px, calc(100vw - 48px));
  margin-top: 8px;
  color: var(--dsh-recovery-muted);
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
}
[data-dsh-desktop-recovery] p {
  margin: 0;
  font-size: 12px;
  line-height: 18px;
}
[data-dsh-desktop-recovery] button {
  min-height: 40px;
  padding: 0 18px;
  border: 0;
  border-radius: 20px;
  background: var(--dsh-recovery-primary-bg);
  color: var(--dsh-recovery-primary-fg);
  cursor: pointer;
  font: 500 14px/22px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
}
[data-dsh-desktop-recovery] button:hover:not(:disabled),
[data-dsh-desktop-recovery] button:active:not(:disabled) {
  background: var(--dsh-recovery-primary-hover);
}
[data-dsh-desktop-recovery] button:focus-visible {
  outline: 2px solid var(--dsh-recovery-focus-ring);
  outline-offset: 2px;
}
[data-dsh-desktop-recovery] button:disabled {
  cursor: progress;
  opacity: 0.52;
}
body[data-ds-dark-theme] [data-dsh-desktop-recovery] {
  --dsh-recovery-muted: var(--dsw-alias-label-secondary, #A0A0A6);
  --dsh-recovery-primary-bg: var(--dsw-alias-button-primary-fill, #4F63E8);
  --dsh-recovery-primary-hover: var(--dsw-alias-button-primary-hover, #4356D6);
  --dsh-recovery-primary-fg: var(--dsw-alias-label-primary-foreground, #FFFFFF);
  --dsh-recovery-focus-ring: var(--dsw-alias-brand-primary, #8B9BFF);
}
@media (prefers-color-scheme: dark) {
  [data-dsh-desktop-recovery] {
    --dsh-recovery-muted: var(--dsw-alias-label-secondary, #A0A0A6);
    --dsh-recovery-primary-bg: var(--dsw-alias-button-primary-fill, #4F63E8);
    --dsh-recovery-primary-hover: var(--dsw-alias-button-primary-hover, #4356D6);
    --dsh-recovery-primary-fg: var(--dsw-alias-label-primary-foreground, #FFFFFF);
    --dsh-recovery-focus-ring: var(--dsw-alias-brand-primary, #8B9BFF);
  }
}
@media (max-width: 520px) {
  [data-dsh-desktop-recovery] { width: calc(100vw - 32px); }
  [data-dsh-desktop-recovery] button { width: 100%; }
}
`
```

- [ ] **Step 4: 运行测试确认通过**

Run:
```sh
corepack yarn workspace dsh-plugin-huaanwork test tests/desktop-boot-recovery.spec.ts
```
Expected: PASS。

- [ ] **Step 5: 提交 Task 4**

```sh
git add dsh-plugin-huaanwork/src/desktop-boot-recovery.ts \
  dsh-plugin-huaanwork/tests/desktop-boot-recovery.spec.ts
git commit -m "style(boot-recovery): align fallback palette while preserving host aliases"
```

---

### Task 5: 兼容模式 36px 控制条冷中性色板

**Files:**
- Modify: `dsh-plugin-huaanwork/tests/compatibility-chrome-ui.spec.ts`
- Modify: `dsh-plugin-huaanwork/src/native-ui/compatibility-chrome/style.css:1-24`

- [ ] **Step 1: 在 `compatibility-chrome-ui.spec.ts` 中编写失败测试**

在 `dsh-plugin-huaanwork/tests/compatibility-chrome-ui.spec.ts` 的 `describe('compatibility HTML chrome', ...)` 内追加：

```ts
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
```

- [ ] **Step 2: 运行测试确认失败**

Run:
```sh
corepack yarn workspace dsh-plugin-huaanwork test tests/compatibility-chrome-ui.spec.ts
```
Expected: FAIL（旧色值不匹配且暗色缺 `--dsw-alias-brand-primary`）。

- [ ] **Step 3: 仅修改 `compatibility-chrome/style.css` 第 1–24 行**

**严格不改动**第 25–31 行的根容器与透明材质覆盖规则，以及 `.dshDesktopFrameTitlebar {`（基线第 32 行）及之后任何内容，以保证现有 `extended-styles.ts` 逐字一致断言通过。将第 1–24 行替换为：

```css
:root {
  --dsw-alias-bg-base: #FCFCFC;
  --dsw-alias-bg-layer-1: #FFFFFF;
  --dsw-alias-label-primary: #18181B;
  --dsw-alias-label-secondary: #5C6168;
  --dsw-alias-border-l1: #E6E6E8;
  --dsw-alias-border-l2: #D4D4D8;
  --dsw-alias-interactive-bg-hover: #0000000f;
  --dsw-alias-brand-primary: #3A4ED0;
  --dsw-alias-state-error-primary: #B3382C;
  --dsh-desktop-frame-fill: #F3F3F3;
}
@media (prefers-color-scheme: dark) {
  :root {
    --dsw-alias-bg-base: #181818;
    --dsw-alias-bg-layer-1: #1F1F1F;
    --dsw-alias-label-primary: #E8E8EA;
    --dsw-alias-label-secondary: #A0A0A6;
    --dsw-alias-border-l1: #2C2C2C;
    --dsw-alias-border-l2: #3A3A3A;
    --dsw-alias-interactive-bg-hover: #ffffff0f;
    --dsw-alias-brand-primary: #8B9BFF;
    --dsw-alias-state-error-primary: #EB7D70;
    --dsh-desktop-frame-fill: #141414;
  }
}
```

- [ ] **Step 4: 运行测试确认通过**

Run:
```sh
corepack yarn workspace dsh-plugin-huaanwork test tests/compatibility-chrome-ui.spec.ts
```
Expected: PASS（既有 `extended-styles.ts` 同步断言 + 新增色板断言全部通过）。

- [ ] **Step 5: 提交 Task 5**

```sh
git add dsh-plugin-huaanwork/src/native-ui/compatibility-chrome/style.css \
  dsh-plugin-huaanwork/tests/compatibility-chrome-ui.spec.ts
git commit -m "style(compatibility-chrome): refresh 36px frame palette and popover elevation"
```

---

### Task 6: 构建验证、产物规则取证、回归与范围核查、真机验收

**Files:**
- Verify only（不新增产品代码修改；若构建/测试暴露问题则回到对应 Task 修复）。
- Create (Step 5): `docs/evidence/cool-neutral-palette/acceptance.md`（真机视觉验收记录）。

- [ ] **Step 1: 构建 `dsh-plugin-huaanwork` 并核验 Tailwind 悬停/危险 CSS 规则已实际生成**

Run:
```sh
env -u ELECTRON_RUN_AS_NODE corepack yarn workspace dsh-plugin-huaanwork build
node -e '
const fs = require("node:fs");
const path = require("node:path");

const clientJs = fs.readFileSync("dsh-plugin-huaanwork/lib/client.js", "utf8");
const nativeAssetsDir = "dsh-plugin-huaanwork/lib/native-ui/assets";
const nativeCss = fs
  .readdirSync(nativeAssetsDir)
  .filter((name) => name.endsWith(".css"))
  .map((name) => fs.readFileSync(path.join(nativeAssetsDir, name), "utf8"))
  .join("\n");

// 必须命中已编译的 CSS 规则（而非 JS 里的 className 字符串或纯变量声明）
const checkRule = (label, content, re, shouldMatch) => {
  const matched = re.test(content);
  if (matched !== shouldMatch) {
    throw new Error(`${label}: expected ${shouldMatch}, got ${matched} for ${re}`);
  }
};

checkRule("client hover:bg-primary-hover CSS", clientJs, /bg-primary-hover:hover[^}]{0,120}var\(--primary-hover\)/, true);
checkRule("client old hover:bg-primary/80 CSS removed", clientJs, /bg-primary\\\\\/80:hover/, false);
checkRule("client hover:bg-destructive/15 CSS", clientJs, /bg-destructive\\\\\/15:hover/, true);
checkRule("native-ui hover:bg-primary-hover CSS", nativeCss, /bg-primary-hover:hover[^}]{0,120}var\(--primary-hover\)/, true);
checkRule("native-ui old hover:bg-primary/80 CSS removed", nativeCss, /bg-primary\\\/80:hover/, false);
checkRule("native-ui hover:bg-destructive/15 CSS", nativeCss, /bg-destructive\\\/15:hover/, true);
console.log("Tailwind built-CSS verification PASSED");
'
```
Expected: Exit 0，`vite.client.config.ts` 与 `vite.native-ui.config.ts` 均无编译报错，且两处产物均实际生成了 `hover:bg-primary-hover`（`var(--primary-hover)`）与 `hover:bg-destructive/15` CSS 规则，旧 `hover:bg-primary/80` 规则已移除。

- [ ] **Step 2: 全量 TypeScript 类型检查**

Run:
```sh
corepack yarn workspace dsh-plugin-huaanwork typecheck
```
Expected: Exit 0。

- [ ] **Step 3: 运行全部定向、边界与全量 workspace 回归单测**

Run:
```sh
corepack yarn workspace dsh-plugin-huaanwork test \
  tests/client-huaanwork/styles-generated.spec.ts \
  tests/client-huaanwork/automations-runs-delete.spec.ts \
  tests/client-huaanwork/appWiring.spec.ts \
  tests/client-huaanwork/settings.spec.ts \
  tests/client-huaanwork/market-view.spec.ts \
  tests/client-huaanwork/market-source-panel.spec.ts \
  tests/client-huaanwork/ToolPanelComponent.spec.ts \
  tests/client-huaanwork/SubagentRunCard.spec.ts \
  tests/native-ui-frame.spec.ts \
  tests/setup-wizard-native-ui.spec.ts \
  tests/desktop-boot-recovery.spec.ts \
  tests/compatibility-chrome-ui.spec.ts \
  tests/package.spec.ts \
  tests/window-options.spec.ts \
  tests/auxiliary-window-options.spec.ts \
  tests/electron-runtime.spec.ts
corepack yarn workspace dsh-plugin-huaanwork test
```
Expected: 定向列表与全量 workspace 单测全部 PASS（覆盖托盘单色 `#3A4ED0`、6 处 `#202124`、2 处 `#7f858f` 及全部读取 `styles.css` 的既有单测）。

- [ ] **Step 4: 基于 `$BASE..HEAD` 的提交范围、非目标边界与「只改颜色」核查**

在 Task 1–5 全部提交后执行（若跨 shell 或由子代理分步执行，先显式赋值 `BASE=<Task 0 文档基线 SHA>`，不可留空）：

```sh
# 1. 允许改动文件白名单精确核对（结果应恰好为 Task 1-5 的目标源码与测试文件）
git diff --name-only "$BASE" HEAD

# 2. 完整非目标路径在 $BASE..HEAD 间 diff 必须为空
git diff "$BASE" HEAD -- \
  deepseek-harness \
  dsh-plugin-huaanwork/build \
  dsh-plugin-huaanwork/src/window-options.ts \
  dsh-plugin-huaanwork/src/auxiliary-window-options.ts \
  dsh-plugin-huaanwork/src/desktop-dialog-window.ts \
  dsh-plugin-huaanwork/src/setup-wizard-window.ts \
  dsh-plugin-huaanwork/src/startup-recovery-window.ts \
  dsh-plugin-huaanwork/src/profile-create-window.ts \
  dsh-plugin-huaanwork/src/profile-selection-window.ts

# 3. 空白与冲突标记门禁（对齐 .github/workflows/ci.yml:55）
git diff --check "$BASE" HEAD

# 4. 逐词核对目标源码文件的「只改颜色」形状
git diff --word-diff "$BASE" HEAD -- \
  dsh-plugin-huaanwork/src/client-huaanwork/styles.css \
  dsh-plugin-huaanwork/src/client-huaanwork/AutomationsView.tsx \
  dsh-plugin-huaanwork/src/native-ui/shared/theme.css \
  dsh-plugin-huaanwork/src/native-ui/components/ui/button.tsx \
  dsh-plugin-huaanwork/src/client/onboarding.css \
  dsh-plugin-huaanwork/src/desktop-boot-recovery.ts \
  dsh-plugin-huaanwork/src/native-ui/compatibility-chrome/style.css

# 5. 工作区卫生对照 Task 0 基线快照
git status --short
```

Expected:
- `#1` 输出恰好仅包含：
  - `dsh-plugin-huaanwork/src/client-huaanwork/styles.css`
  - `dsh-plugin-huaanwork/src/client-huaanwork/styles.generated.ts`
  - `dsh-plugin-huaanwork/src/client-huaanwork/AutomationsView.tsx`
  - `dsh-plugin-huaanwork/src/native-ui/shared/theme.css`
  - `dsh-plugin-huaanwork/src/native-ui/components/ui/button.tsx`
  - `dsh-plugin-huaanwork/src/client/onboarding.css`
  - `dsh-plugin-huaanwork/src/desktop-boot-recovery.ts`
  - `dsh-plugin-huaanwork/src/native-ui/compatibility-chrome/style.css`
  - `dsh-plugin-huaanwork/tests/client-huaanwork/styles-generated.spec.ts`
  - `dsh-plugin-huaanwork/tests/native-ui-frame.spec.ts`
  - `dsh-plugin-huaanwork/tests/desktop-boot-recovery.spec.ts`
  - `dsh-plugin-huaanwork/tests/compatibility-chrome-ui.spec.ts`
- `#2` 与 `#3` 输出为空且退出码 0。
- `#4` 中所有增删词元均落在允许清单内（颜色 hex / CSS token / 渐变 / 浅色阴影墨色 / Tailwind 悬停与危险透明度类 / 两处「纸面工作台」注释 / 规格 §3.3 点名的 `.send.stop` `color: #fff`、`.auth-gate` hover、开关开启态滑块 `#FFFFFF`），无意外删除的非颜色规则（如 `:disabled`、布局/尺寸/字体/圆角/间距）。
- `#5` 的 `git status --short` 与 Task 0 基线快照逐行一致。**注意**：Step 1 `build` 会运行 `generate-mac-app-icon.mjs`、`generate-tray-icons.mjs`、`gen-windows-ico.mjs` 重写 `dsh-plugin-huaanwork/build/` 下的已跟踪 PNG/ICO；若因本地 `sharp` 环境产出字节漂移导致 `build/` 变脏，先确认 `build/tray-icon.svg` 与 `build/app-icon.png` 未改，再执行 `git checkout -- dsh-plugin-huaanwork/build/` 还原，本次改色不提交图标文件变更。

- [ ] **Step 5: 本机真机视觉核验与证据落盘（对照 Spec §7 第 1–9 条）**

**启动方式（不触发根 `market:prepare`）：**
在 Step 1 已完成 workspace `build` 后启动。注意：`dsh-plugin-huaanwork` 默认即以独立子进程 Host 启动（`src/main.ts:1653`），`start` 与 `start:isolated` 行为等价、共用默认 `DSH_HOME` 与 `userData`（启动前需退出正在运行的日常实例）；若需真正隔离配置/会话或触发未登录 `.auth-gate` 与安装向导，请显式指定临时 `DSH_HOME` 与 Electron `--user-data-dir`：
```sh
# 1. 使用本机既有配置/会话核验（先退出日常实例）：
env -u ELECTRON_RUN_AS_NODE corepack yarn workspace dsh-plugin-huaanwork start
# 2. 使用隔离的临时目录核验（不碰本机配置，可用于安装向导 / 未登录门）：
env -u ELECTRON_RUN_AS_NODE DSH_HOME=/tmp/huaanwork-palette-home \
  ./node_modules/.bin/electron dsh-plugin-huaanwork/lib/main.js \
  --user-data-dir=/tmp/huaanwork-palette-userdata
```
注意：**原生窗口（设置确认框、安装向导、恢复模式、Profile 窗口）与兼容控制条只跟随系统 `prefers-color-scheme`**，核验它们的浅/深色时必须切换 macOS 系统外观，不能只切工作台内的主题开关。

按以下清单逐项核对，并将结论（含启动方式、实际核验的表面、截图/观察要点）写入 `docs/evidence/cool-neutral-palette/acceptance.md`（本文件在 Step 4 代码白名单核查通过之后生成，如需入库则按显式路径单独提交，不混入 Task 1–5 代码提交）；macOS 已实测项记 `REAL`，未触达表面或 Windows 项诚实记 `PENDING / BLOCKED`：

1. **浅色对话工作台（含插件市场与设置浮层）**：主底 `#FCFCFC`、侧栏 `#F3F3F3`、卡片与设置浮层 `#FFFFFF`（无 `#FAFAF8` / `#F4F3EF` 暖黄纸面）；发送钮、主按钮、`.theme-seg` 选中态、开关开启态（含插件市场开关）为 `#3A4ED0` 白字实心，hover 变深为 `#2C3DA8`；`.btn-dark` 保持中性反相；审批卡琥珀语义独立；自动化运行记录 `missed` / `timeout` 显示 `--warning`（浅色 `#C2410C`，按 R-1 选项 A 确认），通过状态文案标签与失败红（`#B3382C`）和审批琥珀（`#8A5A10`）清晰区分。
2. **深色对话工作台（含插件市场与设置浮层）**：主底 `#181818`、侧栏 `#141414`、卡片与设置浮层 `#1F1F1F`；发送钮/主按钮/分段选中态/开关开启态为 `#4F63E8` 白字（hover `#4356D6`）；开关关闭滑块 `#E8E8EA` 在 `#141414` 轨道清晰可见、开启滑块 `#FFFFFF`；`.btn.approve`（`#9A6610` 白字）与 `.btn.danger` / `.send.stop`（`#C53E31` 白字）可读且相对卡片有清晰边界；自动化 `missed` / `timeout` 显示 `#FB923C`。
3. **跟随系统外观与登录提交钮**：工作台设为跟随系统并切换 macOS 浅/深外观后无残留旧主题色；若处于未登录态，核验 `.auth-gate` 提交钮为靛蓝实心、hover 变深且禁用态仍保持半透明灰化（已登录环境未触达则记 `PENDING`）。
4. **桌面原生窗口（切换 macOS 浅色与深色系统外观分别核验）**：设置确认框（及安装向导或恢复窗口）主按钮为靛蓝实心且 hover 变深；深色下页面底（`#181818`）、卡片/浮层（`#1F1F1F`）与内嵌代码块/徽章/次级按钮（`#2A2A2A`）层次分明；未选中开关/单选框相对卡片可辨识；`destructive` 按钮常态与 hover 文字清晰。
5. **兼容模式（浅色与深色系统外观）**：官方客户端视口外观与改前一致；上方 36px 控制条采用新中性色，版本/动作弹出菜单在浅色下为 `#FFFFFF`、深色下为 `#1F1F1F`（亮于主底 `#181818`）。
6. **无回归**：无功能、布局、文案或快捷键变化。Windows 原生窗口若无真机则明确记录 `PENDING / BLOCKED`（不以 macOS 结果冒充跨平台已验收）。
