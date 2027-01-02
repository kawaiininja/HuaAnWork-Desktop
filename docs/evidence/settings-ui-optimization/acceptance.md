# 设置页 UI 优化验收证据与评审校准记录（`feat/settings-ui-optimization`）

> 说明：本文记录对 [2027-01-02-settings-ui-optimization-code-review.md](../../superpowers/plans/2027-01-02-settings-ui-optimization-code-review.md) 的独立复核与校准结论、本分支无头门禁实测回执、macOS Electron CDP 真实验收事实（来自 `/tmp/huaanwork-settings-ui-acceptance/facts.json`），以及截图复核与 Owner 目视签收结果。历史 §4 签收覆盖不含署名的旧截图；Owner 已于 2027-01-02 目视签收 §6.3 当前 5 张含 `made by Amon Miao` 的截图（`OWNER_VISUAL_APPROVED`，见 §6.4），规格 §9 已关闭。`facts.json` 仍保持脚本口径 `PENDING_MANUAL_REVIEW`。Windows 失焦／指针释放事件顺序按规格 §10.4 确认为非阻断后续项。

## 0. 执行元数据

| 项目 | 值 |
| --- | --- |
| 日期 | 2027-01-02 |
| 分支 | `feat/settings-ui-optimization` |
| 基线（`master` / merge-base） | `c26bee2e4387746881b038d2f7e30bbcf313be7c` |
| 评审 `HEAD` | `8c8024e35cfe46437c9eeb2211cd56fb1abef0ff`（`1ce02d260c` 实现 + `8c8024e35c` 文档） |
| 关联规格 | [2027-01-01-settings-ui-optimization-design.md](../../superpowers/specs/2027-01-01-settings-ui-optimization-design.md) |
| 关联计划 | [2027-01-01-settings-ui-optimization.md](../../superpowers/plans/2027-01-01-settings-ui-optimization.md) |
| 宿主机 OS / Arch / Node | `darwin` / `arm64` / `27.0.0` / Node `v22.23.2` |
| 子模块状态（`deepseek-harness/`） | `1600d8a1e140dcde43a1a0941940a0480712c011`（零修改） |
| 暂存 / 提交状态 | 已获 Owner 授权并提交至 `feat/settings-ui-optimization`（不推送） |

## 1. Code Review 项校准与处置表

| 编号 | 评审级别 | 复核结论 | 事实依据与处置 |
| --- | --- | --- | --- |
| Critical | —（0 项） | **准确** | `App.tsx`、`Settings.tsx`、`settingsPanelGeometry.ts`、`styles.css`、`styles.generated.ts` 均符合规格 §§4–7，无 Critical 功能缺陷。 |
| `SUI-I1` | Important | **准确** | `facts.json` 保持 `visualReview.status = "PENDING_MANUAL_REVIEW"`，脚本不自动宣称视觉通过。已完成 5 张新鲜截图的高清复核，且 Owner 已于 2027-01-02 目视签收（`OWNER_VISUAL_APPROVED`），见本文 §4。 |
| `SUI-I2` | Important | **准确**（证据缺口） | 非产品代码缺陷。已按计划 Task 4 Step 4 顺序执行 `dsh-plugin-huaanwork typecheck`、`dsh-plugin-huaanwork test` 与完整 `corepack yarn check`，全部 exit 0，回执见本文 §2。 |
| `SUI-I3` | Important | **部分准确、部分夸大** | 准确部分：Scene 3 此前缺少真实鼠标 `lostpointercapture` 检查，已补入 `runScene3` 并在真实 Electron 44 中由 `mouseMoved(buttons: 0)` 原生触发 `isTrusted: true` 的 `lostpointercapture`（`trigger: "cdp-buttons0-mouseMoved"`，1 条事件，清除 `.is-dragging` 与 capture，后续 `mouseMoved` 不移动面板）。夸大部分：要求 CDP 补鼠标专属 `pointercancel` 或记 `BLOCKED` 过度——CDP `Input.dispatchMouseEvent` 仅支持 `mousePressed \| mouseReleased \| mouseMoved \| mouseWheel`，没有 `mouseCancel`；规格 §10.3 已实测 macOS Electron 44 失焦只派发 `blur → lostpointercapture` 而非鼠标 `pointercancel`；规格 §8.3.4 要求的是与指针类型无关的 `pointercancel`，已由真实 Scene 4 `touchCancel` 命中同一 `onPointerCancel={endPanelDrag}` 处理器，配合 jsdom 鼠标 `pointercancel` 覆盖。已在 `facts.cdpAdaptations.mousePointerCancel` 如实记录协议限制，不伪造合成 DOM 事件。 |
| `SUI-M1` | Minor | **准确**（状态漂移） | 已更新规格与计划状态行并勾选全部 Task 1–4 复选框（含 Owner 签收与 §9 关闭）。未重写已有提交 `1ce02d260c` / `8c8024e35c`。 |
| `SUI-M2` | Minor | **准确**（环境适配事实） | Electron 44 未实现 `Browser.getWindowForTarget`（`-32601`）。保留现有 probe + `window.resizeTo` 回退、实际 CSS 视口尺寸校验与 `facts.cdpAdaptations.windowResize` 记录。 |
| `SUI-M3` | Minor | **准确**（既有布局观察） | `04-settings-focus-ring.png` 复核确认：右／上／下 3px `box-shadow` 完整（`distances.right = 10px`），左缘（`distances.left = 0`）因 `master` 既有 `.settings-pane` 无 `padding-left` 且 `overflow: auto` 而被裁切。按规格 §5.2 不在本分支修改 `padding-left`；已在 `facts.knownPreexistingLeftFocusRingObservation` 与本文 §4 登记供后续单独立项。 |
| `SUI-M4` | Minor | **准确** | Scene 4 已补充真实 `.settings-pane` 内容区触摸滚动断言（`Input.dispatchTouchEvent`，`scrollTop` 从 `0` 增至 `167.5`，面板未移动且未置 `.is-dragging`）；Scene 3 已改为真实 `mouseWheel`（`deltaY: 180` → `scrollTop: 180`）并在全部鼠标拖拽与 `lostpointercapture` 拖拽后断言 `scrollTop` 保持 `180`。 |
| `SUI-M5` | Minor | **误报（建议有害）** | 经 Node 实测，10,000 组有效亚像素 `DOMRect`（`0 <= free <= 24`、`margin = free / 2`）中有 2,517 组因 IEEE-754 舍入导致 `lo > hi`（量级 `~1e-15..1e-14`，例如 `bounds.left=0.2, right=300.59999999999997, panelAtZero.left=0.22999999999999998, right=300.43` 时 `free=0.19999999999998863 >= 0`、`lo - hi = 1.1657e-15`）。添加严格 `lo <= hi` 运行时断言会误杀合法亚像素矩形。保留 `Math.min(lo, hi)` / `Math.max(lo, hi)`，在 `settingsPanelGeometry.ts` 补单行 IEEE-754 护栏注释，并在 `settingsPanelGeometry.spec.ts` 新增回归单测固定该亚像素 `lo > hi` 与常规 `free >= 24` 严格 `lo < hi` 两种情形。 |

## 2. 无头自动化门禁回执

### 2.1 定向测试与类型检查（修复后、CDP 前）

| 命令 | 退出码 | 结果摘要 |
| --- | --- | --- |
| `corepack yarn workspace dsh-plugin-huaanwork test tests/client-huaanwork/settingsPanelGeometry.spec.ts tests/client-huaanwork/appSettings.spec.tsx tests/client-huaanwork/settings.spec.ts tests/client-huaanwork/styles-generated.spec.ts tests/client-huaanwork/market-source-panel.spec.ts tests/client-huaanwork/plugin-confirm-dialog.spec.tsx tests/client-huaanwork/plugin-market-flow.spec.tsx` | `0` | 7 files / **104 passed**（`settingsPanelGeometry.spec.ts` 9、`styles-generated.spec.ts` 14、`plugin-confirm-dialog.spec.tsx` 5、`market-source-panel.spec.ts` 17、`plugin-market-flow.spec.tsx` 9、`settings.spec.ts` 34、`appSettings.spec.tsx` 16），耗时 2.16s |
| `corepack yarn workspace dsh-plugin-huaanwork typecheck` | `0` | 6 个 tsconfig 检查全部通过 |
| `env -u ELECTRON_RUN_AS_NODE corepack yarn workspace dsh-plugin-huaanwork build` | `0` | `lib/main.js`（`2027-01-02T09:13:28.792Z`）、`lib/client.js`（`2027-01-02T09:13:29.810Z`），均晚于 `src/` 最新修改 `2027-01-02T09:12:32.662Z` |

### 2.2 全量门禁（Electron 退出后顺序执行）

执行命令：`corepack yarn workspace dsh-plugin-huaanwork typecheck && corepack yarn workspace dsh-plugin-huaanwork test && corepack yarn check`（总耗时 `4m52s`，完成时间 `2027-01-02T09:19:32Z`，退出码 `0`）。

| 阶段 | 退出码 | 结果摘要 |
| --- | --- | --- |
| `corepack yarn workspace dsh-plugin-huaanwork typecheck` | `0` | 全量类型检查通过 |
| `corepack yarn workspace dsh-plugin-huaanwork test` | `0` | `399 passed \| 4 skipped (403)` files，`6868 passed \| 14 skipped (6882)` tests |
| `corepack yarn check` | `0` | 完整无头门禁全绿（含 `dsh-plugin-huaanwork`: `399 passed \| 4 skipped (403)` / `6868 passed \| 14 skipped (6882)`，其余 workspace Vitest: `13/13 (303)`、`14/14 (244)`、`5/5 (88)`、`7/7 (112)`，以及 node:test 全部 0 失败，末段 `agent-catalog-admin` `15/15` 通过） |

注：该命令链与 Electron CDP 进程完全串行，未并发执行。

## 3. macOS Electron CDP 真实验收（重跑新鲜回执）

- 命令：`env -u ELECTRON_RUN_AS_NODE node dsh-plugin-huaanwork/scripts/huaanwork-accept-settings-ui.mjs --out /tmp/huaanwork-settings-ui-acceptance`
- 结果：`outcome=PASS`、`exitCode=0`、`startedAt=2027-01-02T09:14:17.639Z`、`finishedAt=2027-01-02T09:14:27.021Z`
- 清理：`isolatedCleanup="removed"`、`processTermination={ exited: true, forcedKill: false }`；退出后 `pgrep -fl 'Electron.*huaanwork|HuaAnWork'` 返回 `NO_RESIDUAL_ELECTRON`
- 构建前置：`lib/main.js` `2027-01-02T09:13:28.792Z`、`lib/client.js` `2027-01-02T09:13:29.810Z`、`newestSourceMtime` `2027-01-02T09:12:32.662Z`；`fs-ext/prebuilds/darwin-arm64/electron.abi149.node` 就绪；隔离 profile `desktop=2.1.1` / `dsh=0.2.1-rc.1` / `modelCount=9` / `minHeightPatched=480`
- 注：初次重跑因 auth-gate 尚未挂载输入遇到 1 次 `auth inputs missing`（未修改脚本重试即过）；第二次重跑发现新增 `mouseLostCapture` 拖拽改变了面板基准位置导致后续 tab 切换断言仍比对旧 `afterStray`（已修正为 `beforeSwitch` 快照），第三次即本次正式 `PASS` 回执。

### 3.1 八个真实场景结果

| # | 场景 ID | 结果 | 关键实测数据 |
| --- | --- | --- | --- |
| 1 | `precondition-and-divider-isolation` | `ok: true` | `.app-shell.top === 32`；打开后 `.settings-main-overlay` `z-index: 30`，左右分隔条 `visibility: hidden`、`pointer-events: none`；原分隔条坐标命中 overlay / `.model-card`；关闭后恢复 `visible` / `auto` 且可命中分隔条 |
| 2 | `column-drag-interrupted-by-settings` | `ok: true` | 左栏 `240 → 300px`、右栏 `360 → 420px`，⌘+, 打开设置后立即停止变化、额外拖动与关闭后均保留宽度 |
| 3 | `titlebar-mouse-drag-and-cleanup` | `ok: true` | `title="拖动以移动设置窗口"` 仅挂 `.settings-drag-handle`；`mouseWheel` `0 → 180`（`deltaY: 180`），全部四边／对角拖拽与 `lostpointercapture` 后 `scrollTop` 保持 `180`；`mouseLostCapture`: `trigger="cdp-buttons0-mouseMoved"`, `pointerId=1`, `trustedEventCount=1`, `clearedAfterLostCapture=true`, `movedAfterLostCapture=false`；切换标签保留位置，重开居中偏差 `(0, 0)` |
| 4 | `real-touch-drag-and-cancel` | `ok: true` | 标题栏 touch 拖动 `dx=120, dy=40` 且 `touchEnd` 清除 `.is-dragging`；`touchCancel`（中段 `dx=-60, dy=20`）清除 `.is-dragging`；`.settings-pane` `touchAction="auto"`，真实内容区触摸滚动 `method="Input.dispatchTouchEvent"`，`scrollTop` `0 → 167.5`，面板未移动且未置 `.is-dragging` |
| 5 | `resize-panel-growth-and-480px-first-frame` | `ok: true` | 缩小 `900×640` / 放大 `1280×840` 均按 §6.4 钳制；仅面板增高（`innerHeight=840` 不变，面板 `633.5 → 661.5`，状态条在 `.settings-pane` 外）底边距收敛至 `12px`；`480px` CSS 视口首帧 `styleLeft="0px"`, `styleTop="8.75px"`, `topGap=12`, `bottomGap=26.5`, `jumpTop=0`, `jumpLeft=0` |
| 6 | `scrollbar-geometry-and-tab-switch` | `ok: true` | 模型／权限均垂直溢出（`1646>560`、`602>560`），`sameNode=true`，`paneWidth=452`, `clientWidth=447`, `scrollbarWidth=5`, `paddingRight="10px"`, `scrollbarGutter="stable"`, `navWidth=140`, `contentRightGap=10`，无横向溢出与卡片溢出 |
| 7 | `right-edge-input-focus-ring` | `ok: true` | 真实 Tab（1 次）聚焦 `.model-form input`，`boxShadow="rgb(238, 241, 252) 0px 0px 0px 3px"`，`distances={ left: 0, right: 10, top: 261.5, bottom: 262 }`，`ringFitsRight=true`，`ringFitsLeft=false`（既有布局观察，见 §4） |
| 8 | `dragged-panel-and-market-confirm-dialog` | `ok: true` | 主面板拖至 `left: 140px; top: 58.75px` 后打开市场来源确认框；遮罩 `1280×840` 全视口覆盖，四角 `elementFromPoint` 均命中确认遮罩，居中偏差 `(0, 0)`，取消／确认按钮可命中；Escape 仅关闭确认框、焦点恢复至 `.market-switch`、主面板偏移保持不变 |

### 3.2 `cdpAdaptations` 与既有观察

- `windowResize`: `window.resizeTo` fallback（Electron 44 对 `Browser.getWindowForTarget` / `Browser.setWindowBounds` 返回 `-32601`）。
- `postTouchCancel`: 改用 stray `mouseMoved` + pane 触摸手势（CDP 拒绝在 `touchCancel` 后发送 `touchMove`，返回 `-32602`）。
- `mousePointerCancel`: CDP `Input.dispatchMouseEvent` 无 `mouseCancel` 原语且规格 §10.3 已实测 macOS Electron 44 失焦仅产生 `blur → lostpointercapture`；真实 Chromium `onPointerCancel` 已由 Scene 4 `touchCancel` 覆盖，鼠标 `pointercancel` 由 jsdom（`settings.spec.ts`）覆盖。
- `mouseLostCapture`: `native CDP buttons:0 mouseMoved`（真实 Electron 44 在未失焦情况下发送 `buttons: 0` 的 `mouseMoved` 直接触发 `isTrusted: true` 的 `lostpointercapture`）。
- `knownPreexistingObservation`: `.model-card-head > div` 缺 `min-width: 0`（`styles.css:2504-2524`），按规格 §2.2 / §5.1 / §8.2.4 保持不动。
- `knownPreexistingLeftFocusRingObservation`: `.settings-pane` 既有 `padding-left: 0` + `overflow: auto`（`styles.css:2212-2222`），导致 `distances.left = 0` / `ringFitsLeft = false`，按规格 §5.2 保持不动。

## 4. 新鲜截图复核与签收边界

截图保存在仓外 `/tmp/huaanwork-settings-ui-acceptance/`（按计划不入库），`facts.json` 中 `visualReview.status` 维持 `PENDING_MANUAL_REVIEW`。本节记录 Agent 以高清模式逐张查看后的观察：

| 截图 | Bytes | SHA-256 | Agent 视觉复核观察 |
| --- | ---: | --- | --- |
| `01-settings-open-dividers.png` | `264930` | `f9397dfc37a2a0630e4fa6e281f09bd9fb12292cbc0d9a45a119d5766d612856` | 主设置弹窗居中在半透明遮罩上，左右两侧原 `.col-divider` 位置均无分隔条竖线透出，导航、标题栏和模型卡片清晰。 |
| `02-settings-scrollbar-model.png` | `262929` | `f9e0b59b436073cae8d0b0808738bd1ed3ebb9a17224616b59e6e7537404c0cd` | 5px 深色细圆角滚动条与模型卡片右边框之间存在均匀明显的 10px 留白，卡片无横向截断或溢出。 |
| `03-settings-scrollbar-permissions.png` | `360899` | `4a7bdb7c8df41ce1cca484e3b4536ee7368297f88f820a7016ad53bafc4a7fd8` | 权限页滚动条宽度、右侧 10px 间距及 140px 左侧导航宽度与模型页完全一致，无跳动或横向溢出。 |
| `04-settings-focus-ring.png` | `216320` | `32983c0388793fa09e315e63b1a534419267d08ba5f6092a2a79aee12e522235` | 名称输入框右侧、顶部和底部蓝色边框及 3px 浅蓝外扩 `box-shadow` 焦点环完整可见，与右侧滚动条间距充足；左缘紧贴 `.settings-pane` 左边界（`distances.left = 0`），左侧外扩 `box-shadow` 被既有 `overflow: auto` + `padding-left: 0` 裁切（已单列为既有观察 `SUI-M3`）。 |
| `05-settings-confirm-dialog-dragged.png` | `199316` | `deed6ca654f66c557f532a13cd289e258f0cf2f6876b4e4a47fd5da343af232a` | 背景主设置面板明显向右下偏移，而「切换市场来源」确认框仍严格居中于整张视口，其遮罩均匀覆盖整个应用窗口，取消与「保存并重启」按钮完整可辨。 |

- **Owner 人工视觉签收状态**：`OWNER_VISUAL_APPROVED`（2027-01-02；Owner 已确认上述 5 张新鲜截图，并确认 `04-settings-focus-ring.png` 的既有左缘焦点环裁切 `SUI-M3` 维持本分支范围外）。

## 5. §七复审修复波（fail-closed CDP 重跑）

| 项 | 处置 |
| --- | --- |
| `SUI-R1` | 删除 `runScene3` 中 `handle.releasePointerCapture(pid)` 代释放回退及 `cdpAdaptations` 对应分支；`mouseMoved(buttons: 0)` 未丢弃捕获即 fail-closed。 |
| `SUI-R2` | 删除 `runScene4` 中 `Input.synthesizeScrollGesture` 回退；`Input.dispatchTouchEvent` 未滚动 `.settings-pane` 即 fail-closed。 |
| `SUI-R3` | 更新规格第 7 行与计划第 20 行的实施前残留句，明确为历史口径。 |
| `SUI-R4` | 保留 `window.__mouseLostCaptureProbe`（仅隔离验收页挂载并在 `finally` 删除，与 `window.__firstFrameProbe`、`window.__settingsPaneRef` 同模式，无生产代码侵入）。 |

重跑回执：`env -u ELECTRON_RUN_AS_NODE node dsh-plugin-huaanwork/scripts/huaanwork-accept-settings-ui.mjs --out /tmp/huaanwork-settings-ui-acceptance` → `outcome=PASS`、`exitCode=0`（`startedAt=2027-01-02T10:42:20.673Z`、`finishedAt=2027-01-02T10:42:30.162Z`、`isolatedCleanup="removed"`、`processTermination={ exited: true, forcedKill: false }`、无残留 Electron 进程）。关键断言：`mouseLostCapture.trigger="cdp-buttons0-mouseMoved"`（`trustedEventCount=1`、`clearedAfterLostCapture=true`、`movedAfterLostCapture=false`），`paneTouchScroll={ method: "Input.dispatchTouchEvent", scrollTopBefore: 0, scrollTopAfter: 165 }`，`mouseWheel` `0 → 180`。本次仅删除脚本回退并更新文档口径，未修改 `dsh-plugin-huaanwork/src/`。

新鲜重跑产物字节数与 SHA-256（§4 所列为 Owner 签收前次运行哈希，视觉内容未变；`03` / `05` 字节一致）：
- `01-settings-open-dividers.png`: `259865` bytes, `sha256=637998236f3508db76f9919dfa74e7ba17cff48af6c7cc326f1d842cf30480a1`
- `02-settings-scrollbar-model.png`: `258551` bytes, `sha256=b9aa388d797ec743d29b9c011298b2eb4c065f649c2ac8ed2f36fbdd1e229d2a`
- `03-settings-scrollbar-permissions.png`: `360899` bytes, `sha256=4a7bdb7c8df41ce1cca484e3b4536ee7368297f88f820a7016ad53bafc4a7fd8`
- `04-settings-focus-ring.png`: `215215` bytes, `sha256=76745dcceb01e4c77283fafc786d06ec46c50026d24221804d1f8e3c433732fa`
- `05-settings-confirm-dialog-dragged.png`: `199316` bytes, `sha256=deed6ca654f66c557f532a13cd289e258f0cf2f6876b4e4a47fd5da343af232a`

## 6. 后续同分支并入变更与最终合并闭环

Owner 于 2027-01-02 裁定不拆分分支，所有后续提交与闭环修复均留在 `feat/settings-ui-optimization` 分支统一验收（历史 §0–§5 原文与旧哈希保持不变）。

### 6.1 `§5` 之后并入的提交与工作区闭环修复

| 来源 | 内容 | 备注 |
| --- | --- | --- |
| `9cfd42757f` + `ba6c6c4fe9` | 右侧面板启动默认收纳（`rightCollapsed` 初始值 `true`）、移除 `IconRightPane` 硬编码 `<title>收起面板</title>`，并同步更新 `appSettings.spec.tsx`、`huaanwork-accept-settings-ui.mjs`、`huaanwork-accept-progress-sidebar.mjs`（含展开过渡宽度稳定等待） | `huaanwork-accept-progress-sidebar.mjs` 依赖生产模型配置与凭据，本次离线闭环未重跑 |
| `8545ef5495` | `product-identity.ts` 新增 `DESKTOP_AUTHOR_SIGNATURE = 'made by Amon Miao'`；设置左侧导航底部渲染 `.settings-nav-credit`；macOS `MacPlatformStrategy.configureApplication` 设置关于面板 `credits` | 仅在 `MacPlatformStrategy` 配置关于面板，符合 Windows/Linux 无原生应用菜单策略 |
| 闭环修复（基于 `8545ef5495`，已获 Owner 授权提交至当前分支、不合并／不推送） | 1. `electron-platform.ts` / `electron-shell-generation.ts`：向 `configureApplication` 与 macOS `app.setAboutPanelOptions` 透传 `applicationVersion`（`chromeActions.version` / `PRODUCT_VERSION`），避免开发态关于面板回退显示 Electron `44.0.0`，并在 `electron-platform.spec.ts` / `electron-runtime.spec.ts` 补断言。<br>2. `App.tsx`：移除 `IconSidebar` 内会覆盖 `.nav-toggle` 动态 `title` 的硬编码 `<title>收起导航</title>`，在 `appSettings.spec.tsx` 补断言。<br>3. `App.tsx`：`startColumnDrag` 补 `event.isPrimary === false || event.button !== 0` 主指针／左键守卫，在 `appSettings.spec.tsx` 补回归测试。 | 未修改 `Settings.tsx`、`styles.css`、`styles.generated.ts` 或 `deepseek-harness/` |

### 6.2 最终自动化与无头门禁回执（`8545ef5495` + 闭环修复）

| 命令 | 退出码 | 结果摘要 |
| --- | --- | --- |
| `corepack yarn workspace dsh-plugin-huaanwork test tests/electron-platform.spec.ts tests/electron-runtime.spec.ts tests/desktop-browser-access.spec.ts tests/client-huaanwork/appSettings.spec.tsx tests/client-huaanwork/settings.spec.ts tests/client-huaanwork/settingsPanelGeometry.spec.ts tests/client-huaanwork/styles-generated.spec.ts` | `0` | 7 files / **268 passed**（含 `appSettings.spec.tsx` 19、`electron-runtime.spec.ts` 172、`electron-platform.spec.ts` 5） |
| `corepack yarn workspace dsh-plugin-huaanwork typecheck` | `0` | 6 个 tsconfig 全部通过 |
| `env -u ELECTRON_RUN_AS_NODE corepack yarn workspace dsh-plugin-huaanwork build` | `0` | `lib/main.js`（`2027-01-02T13:01:52.896Z`）、`lib/client.js`（`2027-01-02T13:01:54.144Z`），均晚于 `newestSourceMtime`（`2027-01-02T13:00:58.846Z`） |
| `corepack yarn check`（Electron 退出后串行执行，耗时 `3m35s`，完成于 `2027-01-02T13:06:07Z`） | `0` | `dsh-plugin-huaanwork`: `399 passed \| 4 skipped (403)` files，`6872 passed \| 14 skipped (6886)` tests；其余 workspace Vitest: `13/13 (303)`、`14/14 (244)`、`5/5 (88)`、`7/7 (112)`；`verify-bilingual-docs`（51/102）、`sync-vendored-runtime`（341 包）、`verify-layout`、`verify-readme-versions`（4/4）、`verify-licenses`（707 包 / 10 bundled）、`agent-catalog-admin`（15/15）均通过 |

### 6.3 最终 macOS Electron CDP 真实验收（含右栏默认收纳与作者署名）

- 命令：`env -u ELECTRON_RUN_AS_NODE node dsh-plugin-huaanwork/scripts/huaanwork-accept-settings-ui.mjs --out /tmp/huaanwork-settings-ui-acceptance`
- 结果：`outcome=PASS`、`exitCode=0`（`startedAt=2027-01-02T13:02:05.984Z`、`finishedAt=2027-01-02T13:02:16.118Z`）
- 清理：`isolatedCleanup="removed"`、`processTermination={ exited: true, forcedKill: false }`；退出后 `pgrep -fl 'Electron.*huaanwork|HuaAnWork'` 返回 `NO_RESIDUAL_ELECTRON`
- 关键断言：8/8 场景 `ok: true`；`initial` 实测 `shellTop=32`、`rightCollapsed=true`、`hasLeftDivider=true`、`hasRightDivider=false`、`toggleAriaLabel="展开面板"`、`toggleTitle="展开面板"`、`svgHasTitle=false`；`mouseLostCapture.trigger="cdp-buttons0-mouseMoved"`（`trustedEventCount=1`、`clearedAfterLostCapture=true`、`movedAfterLostCapture=false`）；`paneTouchScroll={ method: "Input.dispatchTouchEvent", scrollTopBefore: 0, scrollTopAfter: 171 }`；`mouseWheel` `0 → 180`；`480px` 首帧 `styleLeft="0px"`、`styleTop="8.75px"`、`topGap=12`、`bottomGap=26.5`、`jumpTop=0`、`jumpLeft=0`；`scrollbar-geometry-and-tab-switch` `sameNode=true`、`paneWidth=452`、`clientWidth=447`、`scrollbarWidth=5`、`paddingRight="10px"`、`scrollbarGutter="stable"`、`navWidth=140`、`contentRightGap=10`；市场来源确认框 `centerDelta=(0, 0)`、四角命中、Escape 仅关子框且恢复焦点到 `.market-switch`。

新鲜重跑产物字节数与 SHA-256（Agent 已逐张查看 5 张截图，确认无分隔条透出、10px 滚动间距稳定、右侧 3px 焦点环完整、确认框全视口居中、`made by Amon Miao` 在 `.settings-nav` 底部单行显示无溢出／错位，`SUI-M3` 既有左缘裁切维持范围外）：
- `01-settings-open-dividers.png`: `265754` bytes, `sha256=e60d7212fed199abfa6b2327f6e5cccc2c65b3ec5102537c2654688731c0e391`
- `02-settings-scrollbar-model.png`: `264394` bytes, `sha256=f3d01ac30f859ee150bb091754368519eafe6d9dd0920c1e990848bac2d67680`
- `03-settings-scrollbar-permissions.png`: `364910` bytes, `sha256=19df0ab18b4336f5a42d2f7a8ee89b23530e00bcf18e3bd59f98501cc664c4e0`
- `04-settings-focus-ring.png`: `219568` bytes, `sha256=db5d8c7f7d08d012b5755ed782302332cc8a8b13c506a163a486b54ceffaee80`
- `05-settings-confirm-dialog-dragged.png`: `203208` bytes, `sha256=28fa82da9a0b6ca259a784f18a56b552800386b7411c4209e2634798b871bd99`

- **新版截图 Owner 视觉签收状态**：`OWNER_VISUAL_APPROVED`（2027-01-02；Owner 已目视确认上述 5 张含 `made by Amon Miao` 的当前截图。历史 §4 签收仍只覆盖旧哈希。登记见 §6.4）。

### 6.4 Owner 目视签收（当前含署名截图）

Owner 于 2027-01-02 在评审会话中确认已查看 `/tmp/huaanwork-settings-ui-acceptance/` 当前 5 张 PNG，并授权登记签收。登记前复核：文件字节数与 SHA-256 与本节 §6.3、以及当时 `facts.json` 的 `visualReview.screenshots` 一致；`facts.json` 的 `outcome=PASS`，`visualReview.status` 仍为脚本口径 `PENDING_MANUAL_REVIEW`（脚本不自称看图通过）。

| 截图 | Bytes | SHA-256 |
| --- | ---: | --- |
| `01-settings-open-dividers.png` | `265754` | `e60d7212fed199abfa6b2327f6e5cccc2c65b3ec5102537c2654688731c0e391` |
| `02-settings-scrollbar-model.png` | `264394` | `f3d01ac30f859ee150bb091754368519eafe6d9dd0920c1e990848bac2d67680` |
| `03-settings-scrollbar-permissions.png` | `364910` | `19df0ab18b4336f5a42d2f7a8ee89b23530e00bcf18e3bd59f98501cc664c4e0` |
| `04-settings-focus-ring.png` | `219568` | `db5d8c7f7d08d012b5755ed782302332cc8a8b13c506a163a486b54ceffaee80` |
| `05-settings-confirm-dialog-dragged.png` | `203208` | `28fa82da9a0b6ca259a784f18a56b552800386b7411c4209e2634798b871bd99` |

- **Owner 人工视觉签收状态**：`OWNER_VISUAL_APPROVED`（2027-01-02；覆盖上述当前哈希，含设置导航底部 `made by Amon Miao`）。
- **签收范围**：确认当前 UI 截图可进入合并决策；不改写历史 §0–§5，不把本次签收写成 Windows 已实测，也不把 `SUI-M3` 左缘焦点环裁切纳入本分支修复范围。
- **合并授权**：Owner 已授权将本签收记录提交至 `feat/settings-ui-optimization`。是否合并至 `master` 仍待另行授权；本次不合并、不推送。

## 7. 非阻断跨平台备注

- **Windows 失焦／指针释放事件顺序**：按规格 §10.4 保持未测（不得以本次 macOS 结果代表 Windows 已实测）；Owner 已于 2027-01-02 确认为非阻断后续项。
