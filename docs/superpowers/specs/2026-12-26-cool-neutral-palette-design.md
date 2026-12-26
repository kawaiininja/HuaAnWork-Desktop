# HuaAnWork 冷中性配色改版设计

- 日期：2026-12-26
- 状态：设计已确认，待用户审阅本文后进入实施计划。
- 源码基线：`32b3194707d736747fa23c460b3da0c5a0de11fe`
- 范围：HuaAnWork 桌面端主工作台与桌面自有原生窗口的配色 token。
- 交付边界：本文只规定颜色。不改功能、模块、布局、交互、文案、字体、圆角、间距或上游子模块。

## 1. 已确认决策

| 编号 | 决策 |
| --- | --- |
| D1 | 采用冷中性工程台方向：冷白 / 近黑底、发丝边、颜色只作信号。对照方向为 Cursor、Linear、Claude Desktop 2.0 的中性底，不复制其品牌色。 |
| D2 | 本次只换配色，不涉及功能或模块改造。 |
| D3 | 主工作台与桌面自有原生窗口使用同一套冷中性色板。 |
| D4 | 原生窗口主按钮改为与工作台一致的靛蓝填充，不再使用现在的近黑 / 近白反相。 |
| D5 | 兼容模式中的官方客户端内容保持上游原样。只允许桌面自己的 36px 控制条改用本色板。 |
| D6 | 浅色强调色继续使用靛蓝 `#3A4ED0`。托盘图标继续使用该色，不重绘。 |
| D7 | 琥珀色继续只表示「需要你批准」。靛蓝不得用于警示。 |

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

现有 token 名保持不变。新增两个填充 token，只给实心强调控件使用：

- `--accent`：链接、选中文字、焦点、浅底上的强调字。
- `--accent-fill`：发送钮、主按钮、开关打开态等白字实心底。
- `--accent-fill-hover`：上述实心底的 hover。

这样拆分是因为深色若继续用浅紫 `--accent` 做白字底，对比度不够。

### 3.1 Light

| Token | 现值 | 新值 | 用途 |
| --- | --- | --- | --- |
| `--bg` | `#FAFAF8` | `#FCFCFC` | 主背景 |
| `--surface` | `#FFFFFF` | `#FFFFFF` | 卡片、composer、浮层 |
| `--sidebar-bg` | `#F4F3EF` | `#F3F3F3` | 侧栏、右栏、标题栏 |
| `--text` | `#1B1B1F` | `#18181B` | 主文字 |
| `--text-muted` | `#6E6E73` | `#5C6168` | 次要文字 |
| `--text-faint` | `#9B9BA0` | `#6B7078` | 辅助 / 占位 |
| `--border` | `#E6E4DE` | `#E6E6E8` | 细分隔线 |
| `--border-strong` | `#D8D5CC` | `#D4D4D8` | 强调边框 |
| `--accent` | `#3A4ED0` | `#3A4ED0` | 链接、选中、焦点 |
| `--accent-fill` | （新增，等于旧 `--accent`） | `#3A4ED0` | 实心强调底 |
| `--accent-fill-hover` | （新增，等于旧 `--accent-ink`） | `#2C3DA8` | 实心强调 hover |
| `--accent-soft` | `#EEF0FC` | `#EEF1FC` | 靛蓝浅底 |
| `--accent-ink` | `#2C3DA8` | `#2C3DA8` | 浅底上的强调字 hover |
| `--approval` | `#B7791F` | `#8A5A10` | 审批文字与批准钮 |
| `--approval-bg` | `#FDF8EC` | `#FBF6EA` | 审批卡底 |
| `--approval-border` | `#EADFC2` | `#E8D7B0` | 审批卡边 |
| `--success` | `#2F7D4F` | `#1F7A4D` | 成功 / 就绪 |
| `--error` | `#B3382C` | `#B3382C` | 失败 / 停止 |
| `--error-bg` | `#FBEEEC` | `#FDECEC` | 错误条底 |

浅色阴影里的墨色从 `rgba(27, 27, 31, …)` 改为 `rgba(24, 24, 27, …)`，透明度层级保持不变。

### 3.2 Dark

| Token | 现值 | 新值 | 用途 |
| --- | --- | --- | --- |
| `--bg` | `#131418` | `#181818` | 主背景 |
| `--surface` | `#1C1E24` | `#1F1F1F` | 卡片、composer、浮层 |
| `--sidebar-bg` | `#17191F` | `#141414` | 侧栏、右栏、标题栏，比主底更深 |
| `--text` | `#E8E8EA` | `#E8E8EA` | 主文字 |
| `--text-muted` | `#9A9AA2` | `#A0A0A6` | 次要文字 |
| `--text-faint` | `#63666E` | `#8A8A92` | 辅助 / 占位 |
| `--border` | `#2A2C33` | `#2C2C2C` | 细分隔线 |
| `--border-strong` | `#383B44` | `#3A3A3A` | 强调边框 |
| `--accent` | `#7B8CFF` | `#8B9BFF` | 链接、选中、焦点 |
| `--accent-fill` | （新增） | `#4F63E8` | 实心强调底 |
| `--accent-fill-hover` | （新增） | `#4356D6` | 实心强调 hover，比常态更深 |
| `--accent-soft` | `#23273A` | `#23283A` | 靛蓝浅底 |
| `--accent-ink` | `#A5B2FF` | `#C8CDFF` | 浅底上的强调字，不作白字实心底 |
| `--approval` | `#D9A441` | `#D9A441` | 审批 |
| `--approval-bg` | `#2A2415` | `#2A2415` | 审批卡底 |
| `--approval-border` | `#453A1E` | `#453A1E` | 审批卡边 |
| `--success` | `#5FBE85` | `#5FBE85` | 成功 |
| `--error` | `#E06A5B` | `#E06A5B` | 失败 |
| `--error-bg` | `#33201D` | `#33201D` | 错误条底 |

深色阴影透明度层级保持不变。

### 3.3 工作台用法

- 所有 `background: var(--accent); color: #fff` 的实心强调控件改为 `background: var(--accent-fill)`，hover 改为 `var(--accent-fill-hover)`。
- 链接、导航选中字、焦点环、知识库引用边继续用 `--accent`。
- 现有 `linear-gradient(135deg, var(--accent), var(--accent-ink))` 且前景为白字的表面，改为 `linear-gradient(135deg, var(--accent-fill), var(--accent-fill-hover))`。
- `.artifact-markdown` 里从根变量映射的 `--dsw-alias-*` 不改映射关系，只随新 token 变色。
- 文件头注释从「纸面工作台」改为「冷中性工程台」。

## 4. 原生窗口色板

桌面自有窗口共用 `dsh-plugin-huaanwork/src/native-ui/shared/theme.css`。这些窗口继续只跟随系统 `prefers-color-scheme`，本次不把工作台的 `data-theme` 偏好接到原生窗口。

| 原生 token | Light | Dark |
| --- | --- | --- |
| `--background` | `#FCFCFC` | `#181818` |
| `--foreground` | `#18181B` | `#E8E8EA` |
| `--card` / `--popover` | `#FFFFFF` | `#1F1F1F` |
| `--card-foreground` / `--popover-foreground` | `#18181B` | `#E8E8EA` |
| `--primary` | `#3A4ED0` | `#4F63E8` |
| `--primary-foreground` | `#FFFFFF` | `#FFFFFF` |
| `--secondary` / `--muted` | `#F3F3F3` | `#1F1F1F` |
| `--secondary-foreground` | `#18181B` | `#E8E8EA` |
| `--muted-foreground` | `#5C6168` | `#A0A0A6` |
| `--destructive` | `#B3382C` | `#E06A5B` |
| `--border` / `--input` | `#E6E6E8` | `#2C2C2C` |
| `--ring` | `#3A4ED0` | `#8B9BFF` |

覆盖窗口：

- 设置确认与桌面对话框：`native-ui/desktop-dialog/`
- 安装向导：`native-ui/setup-wizard/`
- 恢复模式：`native-ui/recovery/`
- Profile 选择 / 创建：`native-ui/profile-selector/`、`native-ui/profile-create/`

`onboarding.css` 继续从宿主 `--dsw-alias-*` 取色，不在该文件另写一套色值。若向导跑在已加载官方 theme 的表面上，颜色跟宿主走；桌面自有 wizard 窗口跟 `theme.css` 走。

启动失败恢复条 `desktop-boot-recovery.ts` 的硬编码回退色改为：

- 浅色主按钮底 `#3A4ED0`，字 `#FFFFFF`，hover `#2C3DA8`
- 深色主按钮底 `#4F63E8`，字 `#FFFFFF`，hover `#4356D6`
- 焦点环浅色 `#3A4ED0`，深色 `#8B9BFF`
- 次要文字浅色 `#5C6168`，深色 `#A0A0A6`

若页面已提供 `--dsw-alias-*`，仍优先用宿主别名，避免改兼容模式官方启动页。

兼容模式控制条 `native-ui/compatibility-chrome/style.css` 只改桌面 frame 用到的别名：

| 别名 | Light | Dark |
| --- | --- | --- |
| `--dsw-alias-bg-base` | `#FCFCFC` | `#181818` |
| `--dsw-alias-bg-layer-1` | `#F3F3F3` | `#141414` |
| `--dsw-alias-label-primary` | `#18181B` | `#E8E8EA` |
| `--dsw-alias-label-secondary` | `#5C6168` | `#A0A0A6` |
| `--dsw-alias-border-l1` | `#E6E6E8` | `#2C2C2C` |
| `--dsw-alias-border-l2` | `#D4D4D8` | `#3A3A3A` |
| `--dsw-alias-brand-primary` | `#3A4ED0` | `#8B9BFF` |
| `--dsw-alias-state-error-primary` | `#B3382C` | `#E06A5B` |

官方客户端 viewport 内的颜色不覆盖。

## 5. 对比度

普通文字与实心按钮文字不低于 4.5:1，大号文字不低于 3:1。已核对的关键组合：

| 前景 | 背景 | 对比度 |
| --- | --- | --- |
| `#18181B` | `#FCFCFC` | 17.27 |
| `#5C6168` | `#FCFCFC` | 6.08 |
| `#6B7078` | `#FCFCFC` | 4.86 |
| `#FFFFFF` | `#3A4ED0` | 6.60 |
| `#8A5A10` | `#FBF6EA` | 5.48 |
| `#B3382C` | `#FDECEC` | 5.23 |
| `#E8E8EA` | `#181818` | 14.51 |
| `#A0A0A6` | `#181818` | 6.83 |
| `#8A8A92` | `#181818` | 5.18 |
| `#8B9BFF` | `#181818` | 6.96 |
| `#FFFFFF` | `#4F63E8` | 4.90 |
| `#FFFFFF` | `#4356D6` | 5.93 |
| `#D9A441` | `#2A2415` | 6.86 |

`--text-faint` 可用于 11–12px 辅助文字。占位符与 faint 同色。

## 6. 明确不改的表面

- `deepseek-harness/` 与兼容模式官方客户端。
- `build/tray-icon.svg` 与由其生成的托盘 PNG。浅色 `--accent` 仍是 `#3A4ED0`。
- 应用图标与华安标识几何。
- 市场、知识库、专家团、设置页的结构与文案。
- 仓外历史文件 `HuaAnWork/DESIGN.md` 不在本仓库实施范围内。本仓库以本文和 `styles.css` 为准。

## 7. 验收

1. 浅色主工作台背景为 `#FCFCFC`，侧栏为 `#F3F3F3`，不再出现暖黄纸面 `#FAFAF8` / `#F4F3EF`。
2. 深色主背景为 `#181818`，侧栏为 `#141414`，卡片为 `#1F1F1F`。
3. 浅色 / 深色 / 跟随系统三种外观下，对话、插件市场、设置浮层、审批卡都使用新 token。
4. 发送钮、主按钮、原生窗口主按钮为靛蓝实心，白字可读。
5. 审批卡仍为琥珀语义，普通按钮和导航不使用琥珀色。
6. 兼容模式官方客户端外观与改前一致；其上方桌面控制条使用新中性色。
7. `styles.generated.ts` 与 `styles.css` 同步。托盘 SVG 仍只含一处 `#3A4ED0`。
8. 不出现功能、布局、文案或快捷键变化。

建议验证：

- `corepack yarn workspace dsh-plugin-huaanwork gen:styles`
- `corepack yarn test` 中与 styles 新鲜度、托盘色、native frame 相关的现有测试
- 本机打开增强模式浅色 / 深色主窗口，以及设置确认框、安装向导或恢复窗口，核对色板

真机观感以浅色对话工作台、深色对话工作台、浅色原生确认框三处为主。Windows 原生窗口若当次没有机器，记为待补，不把 macOS 结果写成跨平台已验收。
