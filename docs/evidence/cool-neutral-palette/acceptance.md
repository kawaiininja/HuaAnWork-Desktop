# HuaAnWork 冷中性配色改版验收证据（无头门禁 + macOS 真机）

> 说明：本文汇总 Task 6 无头构建、Tailwind 产物规则校验、类型检查、定向与全量单元测试、`BASE..HEAD` 范围与颜色-only 核查，以及真隔离临时目录下的 macOS Electron 真机核验与 14 张截图人工视觉审查结果。未触达表面（实时大模型审批卡与 `.send.stop`、默认增强模式启动下未触发的原生子窗口、macOS 平台锁定无法启动的兼容模式控制条、Windows 真机）均诚实标记 `PARTIAL`、`BLOCKED / LOCKED_ON_MACOS` 或 `PENDING / BLOCKED`。首轮真机（HEAD `2cc31971f5`）记录了预存 `.seg` 暗色对比度缺陷；随后 `7da44c2dcc` 补齐 `.seg` 样式。2026-12-26 15:18–15:20 CST 的隔离复核确认浅/深色「任务 / 运行记录」页签可读，并刷新 `08-automations-runs-light.png` 与 `09-automations-runs-dark.png`，该缺陷备注关闭。

## 0. 执行元数据与源码指纹

| 项目 | 值 |
| --- | --- |
| 执行日期 | 2026-12-26（无头门禁 14:50–14:52 CST；macOS 真机核验 15:00–15:03 CST；`.seg` 修复后隔离复核 15:18–15:20 CST） |
| 文档基线 `BASE` | `1c0721d63dc833988a418f8abf1ae54d5f777101` |
| 当前 `HEAD` | `7da44c2dcc8d5ac85c59996c2bef71d202d4d546` |
| 关联规格 | `docs/superpowers/specs/2026-12-26-cool-neutral-palette-design.md` |
| 关联计划 | `docs/superpowers/plans/2026-12-26-cool-neutral-palette.md` |
| 宿主机 OS / Arch | `Darwin MacBook-Pro-14.local 27.0.0 ... RELEASE_ARM64_T6041 arm64` |
| Node.js | `v22.23.2` |
| Yarn（Corepack） | `4.18.0` |
| Electron | `44.0.0` |
| 真机隔离临时目录 | 首轮 `/var/folders/fc/j0sprzg92_926g51qh0pyp9w0000gn/T/huaanwork-cool-neutral-accept-jw99bC`；复核 `/tmp/huaanwork-cool-neutral-reaccept-ld5hV7`（两次均在核验后 `rm -rf` 清理） |
| 真机 Electron PID | 首轮 `79942`（Phases A–C）、`80218`（Phase D Part 1）、`80285`（尝试兼容模式，证实 `ADVANCED_SHELL_LOCK`）；复核主进程 `88725` |
| 残留进程核查 | 首轮与复核结束后 `pgrep` 均为 `NO_RESIDUAL_ELECTRON` |
| 宿主机外观恢复 | 首轮核验前 `Light` → 核验中切换 `Dark` 验证跟随系统与原生弹窗 → 核验后恢复 `Light`。复核未改系统外观，始终为 `Light`（`osascript` `get dark mode` = `false`，`defaults read -g AppleInterfaceStyle` 为空）；深色工作台由应用内「设置 → 外观 → 深色」切换 |
| 生产配置零污染核查 | `/Users/amonmiao/.huaanwork/profiles/desktop/huaanwork-settings.json` 首轮与复核前后完全一致：`1094` bytes、`2026-12-25T21:01:24+0800`、`sha256: 7991a0721cc56e9d6e36f1ddaeadf8cb707473a40e45558a4b70a2aeb801a405` |
| Git commit 状态 | 本文件与 `./screenshots/` 按用户要求单独提交；其余 5 个无关已修改文件保持未暂存 |

### Task 1–5 实施提交链与后续 `.seg` 修复（`BASE..HEAD`）

1. `e4f63fb1e8` — `style(workbench): switch styles.css to cool-neutral palette and fill tokens`
2. `cf8f0ed1ce` — `style(automations): use --warning token for missed and timeout statuses`
3. `215768d596` — `style(native-ui): apply cool-neutral tokens and fix primary/destructive hover`
4. `e7e9366680` — `style(boot-recovery): align fallback palette while preserving host aliases`
5. `2cc31971f5` — `style(compatibility-chrome): refresh 36px frame palette and popover elevation`
6. `7da44c2dcc` — `fix(automations): style .seg tabs and pickers for light/dark contrast`

### 构建产物指纹（Step 1 `build` 生成）

| 产物路径 | 大小（bytes） | 时间戳（本地） |
| --- | ---: | --- |
| `dsh-plugin-huaanwork/lib/client.js` | `2334544` | `Dec 26 14:50:11 2026` |
| `dsh-plugin-huaanwork/lib/native-ui/assets/button-CtiPWTs4.css` | `45848` | `Dec 26 14:50:11 2026` |
| `dsh-plugin-huaanwork/lib/native-ui/assets/compatibility-chrome-DLk8iy6n.css` | `8756` | `Dec 26 14:50:11 2026` |
| `dsh-plugin-huaanwork/lib/native-ui/compatibility-chrome.html` | `1309` | `Dec 26 14:50:11 2026` |
| `dsh-plugin-huaanwork/lib/native-ui/desktop-dialog.html` | `1229` | `Dec 26 14:50:11 2026` |
| `dsh-plugin-huaanwork/lib/native-ui/profile-create.html` | `1260` | `Dec 26 14:50:11 2026` |
| `dsh-plugin-huaanwork/lib/native-ui/profile-selector.html` | `1642` | `Dec 26 14:50:11 2026` |
| `dsh-plugin-huaanwork/lib/native-ui/recovery.html` | `2065` | `Dec 26 14:50:11 2026` |
| `dsh-plugin-huaanwork/lib/native-ui/setup-wizard.html` | `1800` | `Dec 26 14:50:11 2026` |

### 图标漂移核查结论

- `build` 过程中 `gen-windows-ico` 输出：`gen-windows-ico: wrote build/app-icon.ico with frames 16, 24, 32, 48, 64, 128, 256`。
- `git diff -- dsh-plugin-huaanwork/build/tray-icon.svg dsh-plugin-huaanwork/build/app-icon.png` 输出为空（退出码 `0`），两份源图未改。
- `git status --short` 未出现 `dsh-plugin-huaanwork/build/` 下任何已跟踪 PNG/ICO 的字节漂移，无需执行 `git checkout -- dsh-plugin-huaanwork/build/`。
- `grep -n -C 1 "3A4ED0" dsh-plugin-huaanwork/build/tray-icon.svg` 确认托盘 SVG 仍仅含 1 处 `#3A4ED0`（第 3 行 `<g fill="#3A4ED0">`）。

## 1. 无头门禁实测结果（Steps 1–4）

### Step 1：workspace 构建与 Tailwind 产物规则校验

- 构建命令：`env -u ELECTRON_RUN_AS_NODE corepack yarn workspace dsh-plugin-huaanwork build`
- 退出码：`0`（`vite.native-ui` 结束 `✓ built in 150ms`）
- 校验脚本：读取 `dsh-plugin-huaanwork/lib/client.js` 与 `dsh-plugin-huaanwork/lib/native-ui/assets/*.css`（`[ 'button-CtiPWTs4.css', 'compatibility-chrome-DLk8iy6n.css' ]`），退出码 `0`，输出 `Tailwind built-CSS verification PASSED`。
- 实际命中规则片段：
  - `client hover:bg-primary-hover CSS`: `OK (bg-primary-hover:hover {\n      background-color: var(--primary-hover))`
  - `client old hover:bg-primary/80 CSS removed`: `OK (absent)`
  - `client hover:bg-destructive/15 CSS`: `OK (bg-destructive\\/15:hover)`
  - `native-ui hover:bg-primary-hover CSS`: `OK (bg-primary-hover:hover{background-color:var(--primary-hover))`
  - `native-ui old hover:bg-primary/80 CSS removed`: `OK (absent)`
  - `native-ui hover:bg-destructive/15 CSS`: `OK (bg-destructive\/15:hover)`

### Step 2：全量 TypeScript 类型检查

- 命令：`corepack yarn workspace dsh-plugin-huaanwork typecheck`
- 退出码：`0`（无错误输出）
- 耗时：`20s`

### Step 3：16 个定向套件与全量 workspace 回归单测

1. 16 个定向测试套件：
   - 命令：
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
     ```
   - 退出码：`0`
   - 统计：`Test Files 16 passed (16)`、`Tests 557 passed | 1 skipped (558)`、`Duration 2.47s (transform 4.27s, setup 0ms, import 6.44s, tests 3.18s, environment 3.31s)`
   - 跳过项说明：1 个跳过用例位于 `tests/package.spec.ts`（第 497 行 `it.runIf(process.platform === 'win32')`，macOS 环境按平台条件跳过）。

2. 全量 workspace 回归单测：
   - 命令：`corepack yarn workspace dsh-plugin-huaanwork test`
   - 退出码：`0`
   - 统计：`Test Files 374 passed | 4 skipped (378)`、`Tests 6219 passed | 14 skipped (6233)`、`Duration 56.42s (transform 15.75s, setup 0ms, import 49.82s, tests 313.82s, environment 12.75s)`
   - 跳过文件（4 个，共 6 项）：
     - `tests/windows-console-host.spec.ts`（`2 skipped`）
     - `tests/host-liveness-win.spec.ts`（`1 skipped`）
     - `tests/huaanwork-migration-smoke.spec.ts`（`1 skipped`）
     - `tests/huaanwork-host/market-smoke-live.spec.ts`（`2 skipped`）
   - 部分跳过文件（5 个，共 8 项）：
     - `tests/shell-environment.spec.ts`（`1 skipped`）
     - `tests/desktop-runtime-environment.spec.ts`（`4 skipped`）
     - `tests/package.spec.ts`（`1 skipped`）
     - `tests/safe-mode.spec.ts`（`1 skipped`）
     - `tests/windows-volume-diagnostics.spec.ts`（`1 skipped`）

### Step 4：`BASE..HEAD` 范围、非目标路径、空白与颜色-only 核查

- `BASE=1c0721d63dc833988a418f8abf1ae54d5f777101`
- `git diff --name-only "$BASE" HEAD`（恰好 12 个文件）：
  1. `dsh-plugin-huaanwork/src/client-huaanwork/AutomationsView.tsx`
  2. `dsh-plugin-huaanwork/src/client-huaanwork/styles.css`
  3. `dsh-plugin-huaanwork/src/client-huaanwork/styles.generated.ts`
  4. `dsh-plugin-huaanwork/src/client/onboarding.css`
  5. `dsh-plugin-huaanwork/src/desktop-boot-recovery.ts`
  6. `dsh-plugin-huaanwork/src/native-ui/compatibility-chrome/style.css`
  7. `dsh-plugin-huaanwork/src/native-ui/components/ui/button.tsx`
  8. `dsh-plugin-huaanwork/src/native-ui/shared/theme.css`
  9. `dsh-plugin-huaanwork/tests/client-huaanwork/styles-generated.spec.ts`
  10. `dsh-plugin-huaanwork/tests/compatibility-chrome-ui.spec.ts`
  11. `dsh-plugin-huaanwork/tests/desktop-boot-recovery.spec.ts`
  12. `dsh-plugin-huaanwork/tests/native-ui-frame.spec.ts`
- 非目标路径 diff（`deepseek-harness`、`dsh-plugin-huaanwork/build`、7 个窗口文件）：输出为空，退出码 `0`。
- `git diff --check "$BASE" HEAD`：输出为空，退出码 `0`（无空白错误或冲突标记）。
- `git diff --word-diff "$BASE" HEAD`（7 个目标源码文件）：核查确认全部改动均为颜色 hex、CSS token、渐变引用、浅色阴影墨色（`rgba(24, 24, 27, ...)`）、Tailwind 悬停/危险透明度类（`hover:bg-primary-hover` / `hover:bg-destructive/15`）、两处「纸面工作台」→「冷中性工程台」注释及规格 §3.3 明确列出的 `.send.stop` `color: #fff;`、`.theme-seg button.on` `color: #fff;`、`.auth-gate button[type="submit"]:hover:not(:disabled)` 与开关开启态滑块 `#FFFFFF`；无非颜色/布局/字体/圆角/间距/交互规则变更或误删。
  - `AutomationsView.tsx`：仅 `missed` / `timeout` 从 `"#B45309"` 改为 `"var(--warning)"`。
  - `styles.css`：四处主题块（`:root`、`@media (prefers-color-scheme: dark)`、`html[data-theme="dark"]`、`html[data-theme="light"]`）同步更新并新增 6 个 token；实心按钮、头像渐变、开关与 `.auth-gate` 悬停按 §3.3 更新；`.btn-dark` 与非文字指示器未改。
  - `onboarding.css`：仅新增 `--color-primary-hover` 与 `--primary-hover` 宿主别名映射（零 hex）。
  - `desktop-boot-recovery.ts`：去除 `--dsh-boot-label-secondary` / `--dsh-boot-brand` / `#5b8def`；浅/深色回退色全部包在 `var(--dsw-alias-*, ...)` 内并新增 `--dsh-recovery-focus-ring`。
  - `compatibility-chrome/style.css`：仅改顶部 `:root` 与 `@media (prefers-color-scheme: dark)` 别名块，拆分 `--dsh-desktop-frame-fill` 与 `--dsw-alias-bg-layer-1`，新增深色 `--dsw-alias-brand-primary: #8B9BFF`；`.dshDesktopFrameTitlebar` 及之后规则未改。
  - `button.tsx`：仅改 `hover:bg-primary/80` → `hover:bg-primary-hover` 与 `hover:bg-destructive/20` → `hover:bg-destructive/15`。
  - `theme.css`：新增 `--color-primary-hover: var(--primary-hover);`，浅/深色 token 切换至冷中性色板（含 `--primary-hover`）。
- 工作区卫生 `git status --short`（对照基线快照）：除新增未跟踪目录 `docs/evidence/cool-neutral-palette/` 外，严格仅剩原有 5 个无关已修改文件，未触碰未暂存：
  - `M dsh-plugin-huaanwork/README.md`
  - `M dsh-plugin-huaanwork/README.zh.md`
  - `M dsh-plugin-huaanwork/package.json`
  - `M dsh-plugin-huaanwork/tests/client-huaanwork/knowledgeLogic.spec.ts`
  - `M dsh-plugin-huaanwork/tests/package.spec.ts`

## 2. macOS 真机核验结果（Step 5）

### 2.1 启动参数与隔离约束

实际使用本仓 `dsh-plugin-huaanwork` 内置 Electron 二进制（根 `./node_modules/.bin/electron` 不存在）与真隔离临时目录启动，未触发根 `market:prepare`，未读写本机生产配置或真实账号：

```sh
env -u ELECTRON_RUN_AS_NODE \
  DSH_HOME=/var/folders/fc/j0sprzg92_926g51qh0pyp9w0000gn/T/huaanwork-cool-neutral-accept-jw99bC/home \
  ./dsh-plugin-huaanwork/node_modules/.bin/electron dsh-plugin-huaanwork/lib/main.js \
  --user-data-dir=/var/folders/fc/j0sprzg92_926g51qh0pyp9w0000gn/T/huaanwork-cool-neutral-accept-jw99bC/user-data \
  --remote-debugging-port=9351  # Phase D Part 1/2 使用 9352
```

- 隔离 `AuthGate` 测试账户：`accepttester`（仅存在于临时 `home/profiles/desktop/account.json`，已随临时目录删除）。
- 隔离自动化运行记录夹具：`accept-auto-palette`（`冷中性配色验收测试任务`），包含 5 条运行状态（`ok`、`error`、`missed`、`timeout`、`cancelled`），写入临时 `home/profiles/desktop/automations/accept-auto-palette.runs.jsonl`。
- 原生确认框触发路径：工作台「设置 → 插件 → 切换内网插件开关 → 保存并重启」，真实弹出 `dsh-plugin-huaanwork/lib/native-ui/desktop-dialog.html`；分别在 macOS 系统 `Light` 与 `Dark` 外观下采集计算样式、真实鼠标 hover 与截图。

> 提醒：桌面自有原生窗口（`desktop-dialog.html`、安装向导、恢复模式、Profile 窗口）与兼容模式 36px 控制条只跟随系统 `prefers-color-scheme`，核验其浅/深外观时通过 `osascript` 切换了 macOS 系统外观（核验后已恢复为 `Light`）。

### 2.2 真实 DOM 计算样式与交互悬停核验表

| 表面 / 控件 | Light 实测值 | Dark 实测值 | 与规格对照 |
| --- | --- | --- | --- |
| AuthGate 根变量 | `--bg: #FCFCFC`、`--text: #18181B`、`body: rgb(252, 252, 252)` | `--bg: #181818`、`--text: #E8E8EA`、`body: rgb(24, 24, 24)` | 一致 |
| AuthGate `.auth-gate button[type="submit"]` | 禁用：`rgb(58, 78, 208)` 白字 `opacity: 0.45`；启用：`rgb(58, 78, 208)` `opacity: 1`；hover：`rgb(44, 61, 168)` 白字 | 启用：`rgb(79, 99, 232)` 白字 `opacity: 1`；hover：`rgb(67, 86, 214)` 白字 | 一致 |
| 主工作台分层 | `--bg: #FCFCFC`、`--surface: #FFFFFF`、`--sidebar-bg: #F3F3F3`；`body: rgb(252, 252, 252)`、`.sidebar: rgb(243, 243, 243)` | `--bg: #181818`、`--surface: #1F1F1F`、`--sidebar-bg: #141414`；`body: rgb(24, 24, 24)`、`.sidebar: rgb(20, 20, 20)` | 一致 |
| 对话发送钮 `.send` | 空输入禁用：`rgb(212, 212, 216)`（`--border-strong`）；启用常态：`rgb(58, 78, 208)` 白字；hover：`rgb(44, 61, 168)` 白字 | 启用常态：`rgb(79, 99, 232)` 白字；hover：`rgb(67, 86, 214)` 白字 | 一致 |
| 自动化 `.btn-dark`（`＋ 新建任务`） | `rgb(24, 24, 27)` 底 / `rgb(252, 252, 252)` 字 | `rgb(232, 232, 234)` 底 / `rgb(24, 24, 24)` 字 | 一致（保持中性反相） |
| 插件市场 `.btn.primary`（`管理插件`） | `rgb(58, 78, 208)` 底 / 白字 | `rgb(79, 99, 232)` 底 / 白字 | 一致 |
| 设置浮层 `.settings-pane` & `.theme-seg button.on` | 浮层 `rgb(255, 255, 255)`；选中 `rgb(58, 78, 208)` 白字 | 浮层 `rgb(31, 31, 31)`；选中 `rgb(79, 99, 232)` 白字 | 一致 |
| 设置插件开关 `.market-switch` | OFF：轨道 `rgb(243, 243, 243)` 边 `rgb(212, 212, 216)` 滑块 `rgb(255, 255, 255)`；ON：轨道 `rgb(58, 78, 208)` 滑块 `rgb(255, 255, 255)` | OFF：轨道 `rgb(20, 20, 20)` 边 `rgb(58, 58, 58)` 滑块 `rgb(232, 232, 234)`；ON：轨道 `rgb(79, 99, 232)` 滑块 `rgb(255, 255, 255)` | 一致 |
| 自动化运行记录状态文字（5 项） | `已取消 rgb(92, 97, 104)`、`超时/已错过 rgb(194, 65, 12)`（`#C2410C`）、`失败 rgb(179, 56, 44)`（`#B3382C`）、`成功 rgb(31, 122, 77)`（`#1F7A4D`） | `已取消 rgb(160, 160, 166)`、`超时/已错过 rgb(251, 146, 60)`（`#FB923C`）、`失败 rgb(235, 125, 112)`（`#EB7D70`）、`成功 rgb(95, 190, 133)`（`#5FBE85`） | 一致（橙红凭中文标签区分） |
| 自动化 `.seg.automation-tabs`（15:18–15:20 复核） | 轨道 `color(srgb 0.094 0.094 0.106 / 0.06)`；未选中 `任务`：`appearance: none`、`rgb(92, 97, 104)`、透明底；选中 `运行记录`：`rgb(58, 78, 208)` 底 / 白字 | 轨道 `color(srgb 0.910 0.910 0.918 / 0.06)`；未选中 `任务`：`appearance: none`、`rgb(160, 160, 166)`、透明底；选中 `运行记录`：`rgb(79, 99, 232)` 底 / 白字 | 一致（修复后不再走 Chromium 原生浅底按钮） |
| 自动化 `select.project-select`（`全部状态`，复核） | `appearance: none`、白底 `rgb(255, 255, 255)`、字 `rgb(24, 24, 27)`、边 `rgb(230, 230, 232)` | `appearance: none`、底 `rgb(31, 31, 31)`、字 `rgb(232, 232, 234)`、边 `rgb(44, 44, 44)` | 一致 |
| 跟随系统切换（实测 `osascript` 切换系统外观） | 自动回切 `data-theme="light"`、`#FCFCFC`/`#F3F3F3`/`#FFFFFF`、`管理插件 rgb(58, 78, 208)` | 自动切至 `data-theme="dark"`、`#181818`/`#141414`/`#1F1F1F`、`管理插件 rgb(79, 99, 232)` | 一致（说明：跟随系统时应用显式写入当前 `data-theme` 值） |
| 原生 `desktop-dialog.html` CSS 变量 | `--background #fcfcfc`、`--foreground #18181b`、`--card #fff`、`--primary #3a4ed0`、`--primary-hover #2c3da8`、`--secondary/#muted #f3f3f3`、`--destructive #b3382c`、`--border #e6e6e8`、`--input #d4d4d8`、`--ring #3a4ed0` | `--background #181818`、`--foreground #e8e8ea`、`--card #1f1f1f`、`--primary #4f63e8`、`--primary-hover #4356d6`、`--secondary/#muted #2a2a2a`、`--destructive #eb7d70`、`--border #2c2c2c`、`--input #3a3a3a`、`--ring #8b9bff` | 一致 |
| 原生 `desktop-dialog.html` 按钮 | `重启应用`（secondary）：`rgb(243, 243, 243)` / `rgb(24, 24, 27)`；`取消`（primary）：`rgb(58, 78, 208)` 白字、hover `rgb(44, 61, 168)` | `重启应用`（secondary）：`rgb(42, 42, 42)` / `rgb(232, 232, 234)`；`取消`（primary）：`rgb(79, 99, 232)` 白字、hover `rgb(67, 86, 214)` | 一致 |

### 2.3 截图清单与人工视觉审查记录（14 张）

全部 14 张截图已完成人工视觉审查与隐私检查（无个人路径、邮箱、凭据或令牌）；已删除早期重复/空输入旧图（`05-workbench-chat-dark.png`、`02-workbench-chat-light.png`）。

| 序号 | 截图 | 表面与主题 | 视觉审查结论 |
| ---: | --- | --- | --- |
| 1 | [01-auth-gate-light.png](./screenshots/01-auth-gate-light.png) | AuthGate 创建账户（浅色） | 通过：冷白底层次干净，禁用态提交钮半透明靛蓝清晰可辨 |
| 2 | [01-auth-gate-dark.png](./screenshots/01-auth-gate-dark.png) | AuthGate 创建账户（深色） | 通过：近黑底与输入框边界清晰，启用态提交钮 `#4F63E8` 白字醒目 |
| 3 | [02-workbench-chat-send-light.png](./screenshots/02-workbench-chat-send-light.png) | 对话工作台 + 可用发送钮（浅色） | 通过：`#FCFCFC` 主底、`#F3F3F3` 侧栏、`#FFFFFF` 输入卡冷中性层级清晰；发送钮靛蓝实心 |
| 4 | [03-market-light.png](./screenshots/03-market-light.png) | 插件市场（浅色） | 通过：`管理插件` 主按钮靛蓝白字清晰，整体无暖黄残留 |
| 5 | [04-settings-appearance-light.png](./screenshots/04-settings-appearance-light.png) | 设置 → 外观（浅色） | 通过：白色设置浮层与冷灰背景区分清楚，分段 `浅色` 选中态靛蓝白字 |
| 6 | [04-settings-plugin-light.png](./screenshots/04-settings-plugin-light.png) | 设置 → 插件（浅色） | 通过：关闭态开关轨道/边/白色滑块辨识清晰 |
| 7 | [05-workbench-chat-send-dark.png](./screenshots/05-workbench-chat-send-dark.png) | 对话工作台 + 可用发送钮（深色） | 通过：`#141414` 侧栏 < `#181818` 主底 < `#1F1F1F` 输入卡分层明显；发送钮 `#4F63E8` 白字清晰 |
| 8 | [06-market-dark.png](./screenshots/06-market-dark.png) | 插件市场（深色） | 通过：`管理插件` `#4F63E8` 白字清晰，暗色层级一致 |
| 9 | [07-settings-appearance-dark.png](./screenshots/07-settings-appearance-dark.png) | 设置 → 外观（深色） | 通过：`#1F1F1F` 浮层亮于背景，分段 `深色` 选中态 `#4F63E8` 白字 |
| 10 | [07-settings-plugin-dark.png](./screenshots/07-settings-plugin-dark.png) | 设置 → 插件（深色） | 通过：关闭态开关滑块 `#E8E8EA` 于 `#141414` 轨道清晰可见 |
| 11 | [08-automations-runs-light.png](./screenshots/08-automations-runs-light.png) | 自动化运行记录（浅色） | 通过（15:18–15:20 复核刷新）：5 项中文状态标签清晰，`#C2410C` 与 `#B3382C` 凭标签可区分；`.seg`「任务 / 运行记录」未选中为 `#5C6168` 透明底、选中为 `#3A4ED0` 白字；「全部状态」选择器为白底深字 |
| 12 | [09-automations-runs-dark.png](./screenshots/09-automations-runs-dark.png) | 自动化运行记录（深色） | 通过（15:18–15:20 复核刷新，关闭首轮 `.seg` 缺陷）：运行记录橙/红/绿/灰与 `保持系统唤醒` 开启态开关均清晰；`.seg`「任务」为 `#A0A0A6` 透明底、「运行记录」为 `#4F63E8` 白字，不再出现浅灰/白原生按钮底配浅字；「全部状态」选择器为 `#1F1F1F` 底 `#E8E8EA` 字 |
| 13 | [10-native-dialog-light.png](./screenshots/10-native-dialog-light.png) | 原生重启确认框（浅色） | 通过：冷白底、次级灰底按钮与靛蓝主按钮层级清爽，与工作台一致 |
| 14 | [11-native-dialog-dark.png](./screenshots/11-native-dialog-dark.png) | 原生重启确认框（深色） | 通过：`#181818` 底、`#2A2A2A` 次级按钮、`#4F63E8` 主按钮白字清晰，层次分明 |

### 2.4 对照规格 §7（第 1–9 条）与计划 Step 5 逐项状态矩阵

| 计划 Step 5 | 对应规格 §7 | 核验表面与要点 | macOS 状态 | Windows 状态 | 备注 |
| --- | --- | --- | --- | --- | --- |
| 1. 浅色对话工作台 | §7.1、§7.3、§7.4、§7.6 | 浅色主底 `#FCFCFC`、侧栏 `#F3F3F3`、卡片/浮层 `#FFFFFF`；发送/主按钮/分段选中/开关开启为 `#3A4ED0` 白字（hover `#2C3DA8`）；`.btn-dark` 中性反相；自动化 `missed`/`timeout` 使用 `--warning` `#C2410C` | `PARTIAL` | `PENDING / BLOCKED` | macOS 上对话、市场、设置、自动化与 hover 均实测通过；未触发实时大模型审批卡（仅静态与单测覆盖） |
| 2. 深色对话工作台 | §7.2、§7.3、§7.4、§7.6 | 深色主底 `#181818`、侧栏 `#141414`、卡片/浮层 `#1F1F1F`；实心强调 `#4F63E8` 白字（hover `#4356D6`）；关闭滑块 `#E8E8EA`、开启滑块 `#FFFFFF`；自动化 `missed`/`timeout` 为 `#FB923C` | `PARTIAL` | `PENDING / BLOCKED` | 新 token 与开关/运行记录均实测通过；`.seg` 暗色页签已在 `7da44c2dcc` 后复核关闭（见 §2.6）；未触发实时大模型审批卡与 `.send.stop` |
| 3. 跟随系统外观与登录提交钮 | §7.3、§7.4 | 工作台设为「跟随系统」并切换 macOS 浅/深外观后无旧主题色残留；隔离未登录态下 `.auth-gate` 提交钮为靛蓝实心、hover 变深、禁用态半透明 | `REAL (macOS)` | `PENDING / BLOCKED` | macOS 已实测 `osascript` 系统切换及 AuthGate 浅/深/禁用/hover |
| 4. 桌面原生窗口 | §7.4、§7.5 | 切换 macOS 浅/深系统外观核验原生确认框（主按钮靛蓝实心且 hover 变深，深色 `#181818`/`#1F1F1F`/`#2A2A2A` 分层清晰） | `PARTIAL` | `PENDING / BLOCKED` | `desktop-dialog.html` 浅/深全部 token、hover 与截图均 `REAL (macOS)`；`setup-wizard` / `recovery` / `destructive` 按钮未在默认增强模式启动路径触发，由 `native-ui-frame.spec.ts` 与构建 CSS 规则校验覆盖 |
| 5. 兼容模式 36px 控制条 | §7.7 | 官方客户端视口不变，上方 36px 控制条使用新中性色，弹出菜单浅色 `#FFFFFF` / 深色 `#1F1F1F` | `BLOCKED / LOCKED_ON_MACOS` | `PENDING / BLOCKED` | `dsh-plugin-huaanwork/src/profile.ts:602-606, 627-630, 1741-1745`（`ADVANCED_SHELL_LOCK`）将 macOS 与 Windows 锁定为增强模式（仅 Linux 支持兼容模式）；改隔离 `state.json` 仍启动为 `advanced`。静态与一致性由 `compatibility-chrome-ui.spec.ts` 与 `compatibility-chrome-DLk8iy6n.css` 覆盖 |
| 6. 静态同步与无回归 | §7.8、§7.9 | `styles.generated.ts` 同步、托盘 SVG 仅 1 处 `#3A4ED0`、全量单测 `374 passed \| 4 skipped`、真机实测无改版引入的功能/布局/文案回归 | `REAL (macOS)` | `PENDING / BLOCKED` | macOS 实测表面无改版回归；首轮登记的 `.seg` 暗色缺陷已由 `7da44c2dcc` 修复并在复核中关闭 |

### 2.5 视觉审查发现的预存缺陷与未覆盖边界

1. **`.seg` 暗色对比度缺陷（首轮发现，已关闭）**：首轮真机（HEAD `2cc31971f5`）确认 `AutomationsView.tsx` 使用 `.seg`，而当时 `styles.css` 无对应规则，深色下 Chromium 把未样式化按钮渲染为浅灰/白原生底，叠加 `#E8E8EA` 浅字后「任务 / 运行记录」几乎不可读。该问题已由 `7da44c2dcc` 补齐 `.seg` / `.seg button` / `.on` 规则；15:18–15:20 CST 隔离复核的计算样式与刷新后的 `08`/`09` 截图确认浅/深色页签均可读，本条关闭。详见 §2.6。
2. **macOS `ADVANCED_SHELL_LOCK` 阻止真机兼容模式核验**：`dsh-plugin-huaanwork/src/profile.ts:602-606, 627-630, 1741-1745` 硬编码 macOS 与 Windows 仅允许 `advanced` 模式，Linux 才允许 `compatibility` 模式。真机修改隔离 `profile-preferences/*/state.json` 为 `"compatibility"` 后重启，PID `80285` 仍停留在 `http://127.0.0.1:43120/?dsh-desktop-mode=advanced...`，故 §7.7 在 macOS 上诚实记为 `BLOCKED / LOCKED_ON_MACOS`。
3. **默认启动路径未触发的表面**：实时大模型审批卡（`.btn.approve`）、生成中停止钮（`.send.stop`）、安装向导（`setup-wizard.html`）、恢复窗口（`recovery.html`）与原生 `destructive` 按钮未在本次隔离无模型核验中实际弹出，维持静态护栏、构建产物 CSS 规则与单测覆盖状态。
4. **Windows 真机验收**：当前无 Windows 主机，全部 Windows 条目维持 `PENDING / BLOCKED`，不以 macOS 结果替代跨平台结论。

### 2.6 `.seg` 修复后的隔离 macOS 复核（2026-12-26 15:18–15:20 CST）

本轮是针对自动化运行记录页的快速复核，不是 14 张截图的全量重跑。启动前执行 `env -u ELECTRON_RUN_AS_NODE corepack yarn workspace dsh-plugin-huaanwork build`（退出码 `0`），确认 `lib/client.js`（`2335270` bytes，`2026-12-26 15:17:01`）已包含 `.seg {` / `.seg button.on` 规则。随后以独立 `DSH_HOME` 与 `--user-data-dir` 启动：

```sh
env -u ELECTRON_RUN_AS_NODE \
  DSH_HOME=/tmp/huaanwork-cool-neutral-reaccept-ld5hV7/home \
  ./dsh-plugin-huaanwork/node_modules/.bin/electron dsh-plugin-huaanwork/lib/main.js \
  --user-data-dir=/tmp/huaanwork-cool-neutral-reaccept-ld5hV7/user-data \
  --remote-debugging-port=9351
```

- 隔离账户仍为 `accepttester`；自动化夹具仍为 `accept-auto-palette`（`冷中性配色验收测试任务`）及 5 条运行状态（`ok` / `error` / `missed` / `timeout` / `cancelled`）。
- 浅色：应用默认 `data-theme="light"`，CDP 读取 `.seg` 计算样式后截取 `08-automations-runs-light.png`（`2560×1680`）。
- 深色：经「账户菜单 → 设置 → 外观 → 深色」切到 `data-theme="dark"`，关闭设置浮层后截取 `09-automations-runs-dark.png`（`2560×1680`）。
- 人工视觉审查：浅/深两张图中「任务 / 运行记录」均可读；深色未再出现白底浅字原生按钮。5 项状态色与首轮记录一致。截图仅含隔离账户名，无个人路径、邮箱、凭据或令牌。
- 复核结束后主进程 `88725` 已退出，`pgrep` 为 `NO_RESIDUAL_ELECTRON`，临时目录已删除；系统外观保持 `Light`；生产 `huaanwork-settings.json` 指纹未变。
- 本轮未重跑 AuthGate / 市场 / 设置 / 原生确认框 / 兼容模式，那些表面仍以 §2.2–§2.5 首轮结论为准。
