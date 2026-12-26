# HuaAnWork 冷中性配色改版设计

- 日期：2026-12-26
- 状态：已确认，进入实施（已完成规格与实施计划评审校准；Owner 裁定 R-1 选项 A、R-2 选项 A，已修正 N-7）。
- 源码基线：`32b3194707d736747fa23c460b3da0c5a0de11fe`
- 范围：HuaAnWork 桌面端主工作台与桌面自有原生窗口的配色 token。
- 交付边界：本文只规定颜色。不改功能、模块、布局、交互、文案、字体、圆角、间距或上游子模块。

## 1. 已确认决策

| 编号 | 决策 |
| --- | --- |
| D1 | 采用冷中性工程台方向：冷白 / 近黑底、发丝边、颜色只作信号。对照方向为 Cursor、Linear、Claude Desktop 2.0 的中性底，不复制其品牌色。 |
| D2 | 本次只换配色，不涉及功能或模块改造。 |
| D3 | 主工作台与桌面自有原生窗口使用同一套冷中性色板。 |
| D4 | 原生窗口主按钮改为与工作台主强调钮（`.btn.primary` / `.send` 等）一致的靛蓝填充，不再使用现在的近黑 / 近白反相；工作台内由新建与删除确认共用的中性反相钮 `.btn-dark` 保持原样。 |
| D5 | 兼容模式中的官方客户端内容保持上游原样。只允许桌面自己的 36px 控制条改用本色板。 |
| D6 | 浅色强调色继续使用靛蓝 `#3A4ED0`。托盘图标继续使用该色，不重绘。 |
| D7 | 琥珀色继续只表示「需要你批准」。靛蓝不得用于警示。 |
| D8 | 自动化运行记录的 `missed` / `timeout` 使用独立警示色 `--warning`，不复用审批琥珀。 |

历史「纸面工作台」暖白纸面方向由本文的 Color 条款取代。信息架构、组件形态和语义纪律仍沿用既有产品约定。

## 2. 目标与非目标

### 2.1 目标

1. 去掉浅色暖黄纸面，让主工作台、侧栏、卡片形成清楚的冷中性层级。
2. 提高深色表面分层：侧栏比主底更深，卡片比主底更亮。
3. 让设置确认框、安装向导、恢复模式、Profile 窗口与主工作台看起来是同一套产品。
4. 正文、次要文字、实心按钮文字达到 WCAG AA 对比度。

### 2.2 非目标

- 不改导航、页面结构、对话、审批流、插件市场、知识库、专家团或设置信息架构。
- 不改字体、字号、圆角、阴影形状、动效或图标。
- 不改兼容模式官方客户端的布局、sidebar、conversation 或官方 theme presenter 输出。
- 不修改 `deepseek-harness/`。
- 不重做应用图标、托盘图标或华安标识几何。
- 不新增主题、强调色切换或用户自定义配色。

## 3. 主工作台色板

实施源是 `dsh-plugin-huaanwork/src/client-huaanwork/styles.css`。`:root`、`html[data-theme="light"]`、`html[data-theme="dark"]` 与 `prefers-color-scheme: dark` 下的 `:root:not([data-theme])` 四处必须写成同一套值。改完 CSS 后运行 `corepack yarn workspace dsh-plugin-huaanwork gen:styles`，同步 `styles.generated.ts`。

现有 token 名保持不变。新增六个 token，并在 `:root`、`html[data-theme="light"]`、`html[data-theme="dark"]` 与 `prefers-color-scheme: dark` 下的 `:root:not([data-theme])` 四处同步写入：

- `--accent`：链接、选中文字、焦点、浅底上的强调字，以及非文字图形指示器。
- `--accent-fill`：发送钮、主强调钮、分段选中态、开关打开态等白字/浅前景实心底。
- `--accent-fill-hover`：上述实心强调底的 hover。
- `--approval-fill`：审批「批准」实心按钮白字底（深色单独加深，与文字 `--approval` 分离）。
- `--error-fill`：危险确认与「停止」实心按钮白字底（深色单独加深，与文字 `--error` 分离）。
- `--switch-knob`：开关关闭态滑块填充（避免深色关闭态滑块融进 `#141414` 轨道）。
- `--warning`：自动化 `missed` / `timeout` 等非审批警示文字。

这样拆分是因为深色若继续用浅紫 `--accent`、亮琥珀 `--approval` 或亮珊瑚红 `--error` 作白字底，对比度不够（白字对比度分别为不足、`2.25:1` 与 `2.73:1`）；同时深色填充色仍须与所在卡片保持 >= 3:1 的 UI 边界对比度。

### 3.1 Light

| Token | 现值 | 新值 | 用途 |
| --- | --- | --- | --- |
| `--bg` | `#FAFAF8` | `#FCFCFC` | 主背景 |
| `--surface` | `#FFFFFF` | `#FFFFFF` | 卡片、composer、浮层 |
| `--sidebar-bg` | `#F4F3EF` | `#F3F3F3` | 侧栏、右栏、标题栏 |
| `--text` | `#1B1B1F` | `#18181B` | 主文字 |
| `--text-muted` | `#6E6E73` | `#5C6168` | 次要文字 |
| `--text-faint` | `#9B9BA0` | `#666B73` | 辅助 / 占位（兼容侧栏与 `.side-tree`） |
| `--border` | `#E6E4DE` | `#E6E6E8` | 细分隔线 |
| `--border-strong` | `#D8D5CC` | `#D4D4D8` | 强调边框 |
| `--accent` | `#3A4ED0` | `#3A4ED0` | 链接、选中、焦点 |
| `--accent-fill` | （新增，等于旧 `--accent`） | `#3A4ED0` | 实心强调底 |
| `--accent-fill-hover` | （新增，等于旧 `--accent-ink`） | `#2C3DA8` | 实心强调 hover |
| `--accent-soft` | `#EEF0FC` | `#EEF1FC` | 靛蓝浅底 |
| `--accent-ink` | `#2C3DA8` | `#2C3DA8` | 浅底上的强调字 hover |
| `--approval` | `#B7791F` | `#8A5A10` | 审批文字与边框强调 |
| `--approval-fill` | （新增，等于浅色 `--approval`） | `#8A5A10` | 批准钮白字实心底 |
| `--approval-bg` | `#FDF8EC` | `#FBF6EA` | 审批卡底 |
| `--approval-border` | `#EADFC2` | `#E8D7B0` | 审批卡边 |
| `--success` | `#2F7D4F` | `#1F7A4D` | 成功 / 就绪 |
| `--error` | `#B3382C` | `#B3382C` | 失败文字与边框 |
| `--error-fill` | （新增，等于浅色 `--error`） | `#B3382C` | 危险钮与停止钮白字实心底 |
| `--error-bg` | `#FBEEEC` | `#FDECEC` | 错误条底 |
| `--warning` | （新增） | `#C2410C` | 非审批警示文字 |
| `--switch-knob` | （新增） | `#FFFFFF` | 开关关闭态滑块 |

浅色阴影里的墨色从 `rgba(27, 27, 31, …)` 改为 `rgba(24, 24, 27, …)`，透明度层级保持不变。

### 3.2 Dark

| Token | 现值 | 新值 | 用途 |
| --- | --- | --- | --- |
| `--bg` | `#131418` | `#181818` | 主背景 |
| `--surface` | `#1C1E24` | `#1F1F1F` | 卡片、composer、浮层 |
| `--sidebar-bg` | `#17191F` | `#141414` | 侧栏、右栏、标题栏，比主底更深 |
| `--text` | `#E8E8EA` | `#E8E8EA` | 主文字 |
| `--text-muted` | `#9A9AA2` | `#A0A0A6` | 次要文字 |
| `--text-faint` | `#63666E` | `#8E8F98` | 辅助 / 占位（兼容柔强调底） |
| `--border` | `#2A2C33` | `#2C2C2C` | 细分隔线 |
| `--border-strong` | `#383B44` | `#3A3A3A` | 强调边框 |
| `--accent` | `#7B8CFF` | `#8B9BFF` | 链接、选中、焦点 |
| `--accent-fill` | （新增） | `#4F63E8` | 实心强调底 |
| `--accent-fill-hover` | （新增） | `#4356D6` | 实心强调 hover，比常态更深 |
| `--accent-soft` | `#23273A` | `#23283A` | 靛蓝浅底 |
| `--accent-ink` | `#A5B2FF` | `#C8CDFF` | 浅底上的强调字，不作白字实心底 |
| `--approval` | `#D9A441` | `#D9A441` | 审批文字与边框强调 |
| `--approval-fill` | （新增） | `#9A6610` | 批准钮白字实心底 |
| `--approval-bg` | `#2A2415` | `#2A2415` | 审批卡底 |
| `--approval-border` | `#453A1E` | `#453A1E` | 审批卡边 |
| `--success` | `#5FBE85` | `#5FBE85` | 成功 |
| `--error` | `#E06A5B` | `#EB7D70` | 失败文字与边框（与原生 `--destructive` 同值） |
| `--error-fill` | （新增） | `#C53E31` | 危险钮与停止钮白字实心底 |
| `--error-bg` | `#33201D` | `#33201D` | 错误条底 |
| `--warning` | （新增） | `#FB923C` | 非审批警示文字 |
| `--switch-knob` | （新增） | `#E8E8EA` | 开关关闭态滑块 |

深色阴影透明度层级保持不变。

### 3.3 工作台用法

- `.btn.primary`、`.send`、`.auth-gate button[type="submit"]` 改为 `background: var(--accent-fill); color: #fff;`，hover 改为 `var(--accent-fill-hover)`（为 `.auth-gate button[type="submit"]` 补齐 `:hover:not(:disabled)`）。
- `.theme-seg button.on` 改为 `background: var(--accent-fill); color: #fff;`（不可保留 `color: var(--surface)`，否则深色下 `#1F1F1F` 于 `#4F63E8` 仅 `3.36:1`）。
- `.switch.on` 与 `.market-switch:checked` 改为 `background: var(--accent-fill)`；滑块 `.switch .knob` 与 `.market-switch::before` 改用 `background: var(--switch-knob)`，开启态 `.switch.on .knob` 与 `.market-switch:checked::before` 固定 `background: #FFFFFF`。
- `.btn.approve` 改为 `background: var(--approval-fill); color: #fff;`；`.btn.danger` 与 `.send.stop:not(:disabled)` 改为 `background: var(--error-fill); color: #fff;`。
- 现有 `linear-gradient(135deg, var(--accent), var(--accent-ink))` 且前景为白字的头像表面（`.user-row .avatar`、`.account-menu-head .avatar`）改为 `linear-gradient(135deg, var(--accent-fill), var(--accent-fill-hover))`。
- 链接、导航选中字、焦点环、知识库引用边，以及非文字图形指示器（`.progress-total-bar` 进度值、`.subagent-run-dot`、表单 `accent-color`）继续使用 `--accent`。
- `.btn-dark`（`background: var(--text); color: var(--bg)`）同时承担创建操作与删除/下架/移除确认钮，本次保持中性反相，不整体改为靛蓝（避免违背 D7 或跨越 D2 改 TSX 按钮分类）。
- `dsh-plugin-huaanwork/src/client-huaanwork/AutomationsView.tsx` 中 `RUN_STATUS_META` 的两处硬编码 `#B45309`（`missed` / `timeout`）改为 `var(--warning)`。浅色 `#C2410C`、深色 `#FB923C`，与审批琥珀区分；浅色 `#C2410C` 与 `--error` `#B3382C` 色相接近，依赖行内显式中文状态标签（「已错过」/「超时」vs「失败」）区分，不单靠颜色传递语义；深色修复原先 `#B45309` 在卡片底上 `3.28:1` 的对比度失效。
- `.artifact-markdown` 中从根变量映射的 `--dsw-alias-*` 不改映射关系，只随新 token 变色。
- `styles.css` 中两处「纸面工作台」注释（文件头第 1 行与 `.artifact-markdown` 前第 1508 行）一并改为「冷中性工程台」。

## 4. 原生窗口色板

桌面自有窗口共用 `dsh-plugin-huaanwork/src/native-ui/shared/theme.css`。这些窗口继续只跟随系统 `prefers-color-scheme`，本次不把工作台的 `data-theme` 偏好接到原生窗口。

| 原生 token | Light | Dark |
| --- | --- | --- |
| `--background` | `#FCFCFC` | `#181818` |
| `--foreground` | `#18181B` | `#E8E8EA` |
| `--card` / `--popover` | `#FFFFFF` | `#1F1F1F` |
| `--card-foreground` / `--popover-foreground` | `#18181B` | `#E8E8EA` |
| `--primary` | `#3A4ED0` | `#4F63E8` |
| `--primary-hover`（新增，在 `@theme inline` 注册 `--color-primary-hover`） | `#2C3DA8` | `#4356D6` |
| `--primary-foreground` | `#FFFFFF` | `#FFFFFF` |
| `--secondary` / `--muted` | `#F3F3F3` | `#2A2A2A` |
| `--secondary-foreground` | `#18181B` | `#E8E8EA` |
| `--muted-foreground` | `#5C6168` | `#A0A0A6` |
| `--destructive` | `#B3382C` | `#EB7D70` |
| `--border` | `#E6E6E8` | `#2C2C2C` |
| `--input` | `#D4D4D8` | `#3A3A3A` |
| `--ring` | `#3A4ED0` | `#8B9BFF` |

深色 `--secondary` / `--muted` 取 `#2A2A2A`（高于 `#1F1F1F` 卡片），避免卡片内的徽章、代码块、次级按钮与 hover 消失；相对改版前，`--input` 与 `--border` 分离并对齐 `--border-strong` 阶梯，避免未选中 `Switch` / `RadioGroupItem` 与卡片同色融合（维持既有发丝边形态，不承诺 3:1）。

覆盖窗口：

- 设置确认与桌面对话框：`native-ui/desktop-dialog/`
- 安装向导：`native-ui/setup-wizard/`
- 恢复模式：`native-ui/recovery/`
- Profile 选择 / 创建：`native-ui/profile-selector/`、`native-ui/profile-create/`

`native-ui/components/ui/button.tsx` 同步调整两处透明度修饰符：

- `default` 变体 `hover:bg-primary/80` 改为 `hover:bg-primary-hover`（避免浅色 hover 变浅且跌破 4.5:1）。
- `destructive` 变体 `hover:bg-destructive/20` 改为 `hover:bg-destructive/15`（保证浅/深色常态与 hover 均 >= 4.5:1）。

`src/client/onboarding.css` 继续只从宿主 `--dsw-alias-*` 取色，不写任何硬编码 hex；仅在 `@theme inline` 补 `--color-primary-hover: var(--primary-hover)`，并在 `body:has(.dshDesktopOnboardingContent)` 补 `--primary-hover: var(--dsw-alias-button-primary-hover, var(--dsw-alias-button-primary-fill))`，使嵌入官方引导页时 `button.tsx` 的 hover 仍完全跟随宿主主题。桌面自有 wizard 窗口跟 `theme.css` 走。

启动失败恢复条 `desktop-boot-recovery.ts` 的浅色（`[data-dsh-desktop-recovery]`）、深色（`body[data-ds-dark-theme] [data-dsh-desktop-recovery]` 与 `@media (prefers-color-scheme: dark)` 下的 `[data-dsh-desktop-recovery]`）及 `:focus-visible` **都必须**将回退色包在 `var(--dsw-alias-*, <回退色>)` 内，确保页面已提供 `--dsw-alias-*`（兼容模式官方启动页）时不被覆盖；同时去掉浅色规则中遮蔽桌面回退色的中间层 `var(--dsh-boot-label-secondary, …)` 与 `var(--dsh-boot-brand, …)`（上游 `.boot` 始终定义这两个变量）：

- `--dsh-recovery-muted`：`var(--dsw-alias-label-secondary, #5C6168)`（浅）/ `var(--dsw-alias-label-secondary, #A0A0A6)`（深）
- `--dsh-recovery-primary-bg`：`var(--dsw-alias-button-primary-fill, #3A4ED0)`（浅）/ `var(--dsw-alias-button-primary-fill, #4F63E8)`（深）
- `--dsh-recovery-primary-hover`：`var(--dsw-alias-button-primary-hover, #2C3DA8)`（浅）/ `var(--dsw-alias-button-primary-hover, #4356D6)`（深）
- `--dsh-recovery-primary-fg`：`var(--dsw-alias-label-primary-foreground, #FFFFFF)`（浅/深一致）
- `--dsh-recovery-focus-ring`（用于 `button:focus-visible` 的 `outline`）：`var(--dsw-alias-brand-primary, #3A4ED0)`（浅）/ `var(--dsw-alias-brand-primary, #8B9BFF)`（深）

兼容模式控制条 `native-ui/compatibility-chrome/style.css` 只改桌面 frame 顶部 `:root` / `@media (prefers-color-scheme: dark)` 变量块中的别名（**不得**改动 `.dshDesktopFrameTitlebar {` 及之后的规则，以保持与 `client/extended-styles.ts` 的逐字一致断言 `tests/compatibility-chrome-ui.spec.ts`）：

| 别名 | Light | Dark |
| --- | --- | --- |
| `--dsw-alias-bg-base` | `#FCFCFC` | `#181818` |
| `--dsw-alias-bg-layer-1`（版本浮层 / 动作菜单 / 错误浮层表面） | `#FFFFFF` | `#1F1F1F` |
| `--dsh-desktop-frame-fill`（不透明态 36px 控制条底色；macOS 透明材质仍由后续 `color-mix` 覆盖） | `#F3F3F3` | `#141414` |
| `--dsw-alias-label-primary` | `#18181B` | `#E8E8EA` |
| `--dsw-alias-label-secondary` | `#5C6168` | `#A0A0A6` |
| `--dsw-alias-border-l1` | `#E6E6E8` | `#2C2C2C` |
| `--dsw-alias-border-l2` | `#D4D4D8` | `#3A3A3A` |
| `--dsw-alias-brand-primary`（深色 `@media` 块目前缺失，需**新增**） | `#3A4ED0` | `#8B9BFF` |
| `--dsw-alias-state-error-primary` | `#B3382C` | `#EB7D70` |

将 `--dsh-desktop-frame-fill` 与 `--dsw-alias-bg-layer-1` 分开，可保持深色 36px 控制条为 `#141414`、而弹出的菜单/浮层为更亮的 `#1F1F1F`。官方客户端 viewport 内的颜色不覆盖。

## 5. 对比度

普通文字与实心按钮文字不低于 4.5:1；下表所列 37 项关键及最差底色组合（含深色实心语义按钮与深色开关滑块等关键 UI 边界 >= 3:1）均满足所列阈值（既有未选中控件外框与轨道维持发丝边，不承诺 3:1，WCAG 2.1）：

| 场景 | 前景 | 背景 | 对比度 |
| --- | --- | --- | --- |
| Light 主文字 / 主底 | `#18181B` | `#FCFCFC` | 17.27 |
| Light 次要文字 / 侧栏底 | `#5C6168` | `#F3F3F3` | 5.62 |
| Light 辅助文字 / 主底 | `#666B73` | `#FCFCFC` | 5.23 |
| Light 辅助文字 / 侧栏底 | `#666B73` | `#F3F3F3` | 4.83 |
| Light 辅助文字 / 柔强调底 | `#666B73` | `#EEF1FC` | 4.76 |
| Light 辅助文字 / 侧栏树底 | `#666B73` | `#ECECEC` | 4.54 |
| Light 主按钮白字 / 常态底 | `#FFFFFF` | `#3A4ED0` | 6.60 |
| Light 主按钮白字 / hover 底 | `#FFFFFF` | `#2C3DA8` | 8.97 |
| Light 审批字 / 审批卡底 | `#8A5A10` | `#FBF6EA` | 5.48 |
| Light 批准钮白字 / 审批填充 | `#FFFFFF` | `#8A5A10` | 5.91 |
| Light 错误字 / 错误条底 | `#B3382C` | `#FDECEC` | 5.23 |
| Light 危险钮白字 / 错误填充 | `#FFFFFF` | `#B3382C` | 5.97 |
| Light 警示字 / 主底 | `#C2410C` | `#FCFCFC` | 5.05 |
| Light 警示字 / 侧栏底 | `#C2410C` | `#F3F3F3` | 4.67 |
| Light 警示字 / 柔强调底 | `#C2410C` | `#EEF1FC` | 4.59 |
| Light 原生 `destructive` hover（15% 于 `#FCFCFC`） | `#B3382C` | `15% #B3382C / #FCFCFC` | 4.63 |
| Dark 主文字 / 主底 | `#E8E8EA` | `#181818` | 14.51 |
| Dark 次要文字 / 主底 | `#A0A0A6` | `#181818` | 6.83 |
| Dark 次要文字 / 原生 `muted` 底 | `#A0A0A6` | `#2A2A2A` | 5.52 |
| Dark 辅助文字 / 主底 | `#8E8F98` | `#181818` | 5.52 |
| Dark 辅助文字 / 卡片底 | `#8E8F98` | `#1F1F1F` | 5.13 |
| Dark 辅助文字 / 柔强调底 | `#8E8F98` | `#23283A` | 4.55 |
| Dark 强调字 / 主底 | `#8B9BFF` | `#181818` | 6.96 |
| Dark 主按钮白字 / 常态底 | `#FFFFFF` | `#4F63E8` | 4.90 |
| Dark 主按钮白字 / hover 底 | `#FFFFFF` | `#4356D6` | 5.93 |
| Dark 审批字 / 审批卡底 | `#D9A441` | `#2A2415` | 6.86 |
| Dark 批准钮白字 / 审批填充 | `#FFFFFF` | `#9A6610` | 4.90 |
| Dark 批准钮填充 / 审批卡底（UI 边界） | `#9A6610` | `#2A2415` | 3.14 |
| Dark 错误字 / 错误条底 | `#EB7D70` | `#33201D` | 5.64 |
| Dark 警示字 / 主底 | `#FB923C` | `#181818` | 7.85 |
| Dark 警示字 / 卡片底 | `#FB923C` | `#1F1F1F` | 7.28 |
| Dark 警示字 / 柔强调底 | `#FB923C` | `#23283A` | 6.46 |
| Dark 危险钮白字 / 错误填充 | `#FFFFFF` | `#C53E31` | 5.11 |
| Dark 危险钮填充 / 卡片底（UI 边界） | `#C53E31` | `#1F1F1F` | 3.22 |
| Dark 原生 `destructive` 常态（10% 于 `#1F1F1F`） | `#EB7D70` | `10% #EB7D70 / #1F1F1F` | 5.20 |
| Dark 原生 `destructive` hover（15% 于 `#1F1F1F`） | `#EB7D70` | `15% #EB7D70 / #1F1F1F` | 4.77 |
| Dark 开关关闭滑块 / 侧栏轨道（UI 边界） | `#E8E8EA` | `#141414` | 15.06 |

`--text-faint` 在主画布、侧栏、`.side-tree` 与 `--accent-soft` 上均满足 4.5:1，可用于 11–12px 辅助文字；占位符与 faint 同色。

## 6. 明确不改的表面

- `deepseek-harness/` 与兼容模式官方客户端。
- `build/tray-icon.svg` 与由其生成的托盘 PNG。浅色 `--accent` 仍是 `#3A4ED0`。
- 应用图标与华安标识几何。
- 市场、知识库、专家团、设置页的结构与文案。
- 仓外历史文件 `HuaAnWork/DESIGN.md` 不在本仓库实施范围内。本仓库以本文和 `styles.css` 为准。
- Electron `BrowserWindow` 建窗期未绘制前的硬编码 `backgroundColor: '#202124'`（6 处窗口构造器，受 `tests/window-options.spec.ts` 与 `tests/electron-runtime.spec.ts` 断言锁定）以及 Windows `titleBarOverlay.symbolColor: '#7f858f'`。
- 既有组件内的局部非本次改造遗留项：`.team-leave-dialog` 阴影形状（遵循 §2.2 不改阴影形状）、`.dshDesktopRemoteControlDot` 实时状态点 `#ef4444`、`.project-item.active .recent-meta` 既有透明度、原生窗口既有 Tailwind `amber-*` 告警点缀，以及 `runResultRender.ts` 独立预览 iframe 的固定浅色画布（`#1f2328` / `#fff`）。

## 7. 验收

1. 浅色主工作台背景为 `#FCFCFC`，侧栏为 `#F3F3F3`，不再出现暖黄纸面 `#FAFAF8` / `#F4F3EF`。
2. 深色主背景为 `#181818`，侧栏为 `#141414`，卡片为 `#1F1F1F`。
3. 浅色 / 深色 / 跟随系统三种外观下，对话、插件市场、设置浮层、审批卡都使用新 token。
4. 发送钮（`.send`）、工作台主强调钮（`.btn.primary` / `.auth-gate` 提交钮 / `.theme-seg` 选中态 / 开关开启态）与原生窗口主按钮为靛蓝实心，白字可读；深色批准钮（`.btn.approve`）与危险/停止钮（`.btn.danger` / `.send.stop`）满足 4.5:1 白字对比度；`.btn-dark` 保持中性反相。
5. 原生窗口深色模式下，页面底（`#181818`）、卡片/浮层（`#1F1F1F`）与内嵌次级区域/代码块/标签（`#2A2A2A`）层次清晰，不发生同色融合。
6. 审批卡仍为琥珀语义，普通按钮和导航不使用琥珀色；`AutomationsView` 的 `missed` / `timeout` 使用 `--warning`，不再使用硬编码 `#B45309`，也不复用 `--approval`。
7. 兼容模式官方客户端外观与改前一致；其上方桌面控制条使用新中性色，弹出浮层使用 `#FFFFFF` / `#1F1F1F`。
8. `styles.generated.ts` 与 `styles.css` 同步。托盘 SVG 仍只含一处 `#3A4ED0`。
9. 不出现功能、布局、文案或快捷键变化。

建议验证：

- `corepack yarn workspace dsh-plugin-huaanwork gen:styles`
- `corepack yarn workspace dsh-plugin-huaanwork typecheck`
- 定向单测：`tests/client-huaanwork/styles-generated.spec.ts`（建议补充四处主题块 token 同步与实心白字钮不直接绑 `--accent` 的静态护栏）、`tests/package.spec.ts`、`tests/native-ui-frame.spec.ts`、`tests/compatibility-chrome-ui.spec.ts`、`tests/desktop-boot-recovery.spec.ts`
- 本机打开增强模式浅色 / 深色主窗口，以及设置确认框、安装向导或恢复窗口，核对色板与深色卡片层级

真机观感以浅色对话工作台、深色对话工作台、浅色原生确认框三处为主。Windows 原生窗口若当次没有机器，记为待补，不把 macOS 结果写成跨平台已验收。
