# 设置页 UI 优化（`feat/settings-ui-optimization`）Code Review

- **日期**：2027-01-02
- **分支**：`feat/settings-ui-optimization`（评审时 `git status` 干净）
- **基线（`master` / merge-base）**：`c26bee2e4387746881b038d2f7e30bbcf313be7c`
- **评审 `HEAD`**：`8c8024e35cfe46437c9eeb2211cd56fb1abef0ff`
- **提交链**：`1ce02d260c`（产品、测试与验收 driver）→ `8c8024e35c`（规格、规格评审与实施计划）
- **变更规模**：13 个文件，`+5229 / −22`；`deepseek-harness/` 子模块零修改
- **对照基准**：
  - 设计规格：[2027-01-01-settings-ui-optimization-design.md](../specs/2027-01-01-settings-ui-optimization-design.md)（方案 A；§10 校准与对抗记录是规格的一部分）
  - 规格评审：[2027-01-01-settings-ui-optimization-design-review.md](../specs/2027-01-01-settings-ui-optimization-design-review.md)
  - 实施计划：[2027-01-01-settings-ui-optimization.md](./2027-01-01-settings-ui-optimization.md)
- **方法**：按 `requesting-code-review` 派发只读评审席，对照规格与计划审核 `c26bee2e43..8c8024e35c`。控制器随后独立复核承重源码、定向测试、typecheck，以及 `/tmp/huaanwork-settings-ui-acceptance/` 中的 CDP facts 与 5 张截图。本轮未重跑 Electron CDP driver，未跑全量 `dsh-plugin-huaanwork test`，未跑根目录 `corepack yarn check`。未修改产品代码。
- **结论**：**No — 当前不能合并。** 产品实现与方案 A、文件边界和定向测试对齐，未发现 Critical 级功能缺陷。规格 §9 要求自动化与真实浏览器验收都有完整结果；截图人工审查仍待登记，全量 workspace test 与根 `yarn check` 也没有本分支回执。
- **当前结论（§七，2027-01-02，修复波复审，HEAD `5b4fde1d3a`）**：**With fixes**。上次 3 项 Important 的证据缺口已关闭；`SUI-M5` 撤回。产品交互路径无回退，本轮重跑 `corepack yarn check` exit 0。合并前应去掉 CDP lost-capture 的脚本代释放回退，并改掉规格／计划中的实施前残留句。§一至 §六为对 HEAD `8c8024e35c` 的初评原文，后续复核不覆盖历史。
- **最新状态（§九，2027-01-02，Owner 签收当前含署名截图）**：Owner 已目视确认 §6.3 当前 5 张含 `made by Amon Miao` 的截图并登记 `OWNER_VISUAL_APPROVED`（见 [acceptance.md](../../evidence/settings-ui-optimization/acceptance.md) §6.4）。代码与自动化／CDP 门禁此前已达标；截图签收这一合并前人工步骤已关闭。是否合并至 `master` 仍待 Owner 另行授权。§一至 §八原文冻结，不改写。

---

## 一、独立核验基线与问题概览

### 1.1 独立核验回执

| 核验项 | 结果 | 备注 |
| --- | --- | --- |
| `git status`（评审开始时） | **PASS** | 工作树干净，HEAD `8c8024e35c` |
| 子模块边界（`deepseek-harness/`） | **PASS** | 本分支零修改 |
| 文件边界（规格 §7 / 计划 §1） | **PASS** | 未改 `MarketSourcePanel.tsx`、`PluginConfirmDialog.tsx`、`frame.tsx`、Host 设置路由、Electron 窗口移动 IPC |
| `corepack yarn workspace dsh-plugin-huaanwork test tests/client-huaanwork/settingsPanelGeometry.spec.ts tests/client-huaanwork/appSettings.spec.tsx tests/client-huaanwork/settings.spec.ts tests/client-huaanwork/styles-generated.spec.ts` | **PASS** | 4 files / **72 passed** |
| `corepack yarn workspace dsh-plugin-huaanwork typecheck` | **PASS** | exit 0 |
| `corepack yarn workspace dsh-plugin-huaanwork test`（全量） | **未跑** | 规格 §8.4 实施完成条件；本轮无回执 |
| `corepack yarn check` | **未跑** | 规格 §8.4 合并前条件；本轮无回执 |
| CDP driver 本轮重跑 | **未跑** | 沿用 `/tmp/huaanwork-settings-ui-acceptance/facts.json`（`startedAt` `2027-01-02T02:22:14.923Z`，`outcome: PASS`） |
| 截图人工审查登记 | **PENDING** | facts 中 `visualReview.status = PENDING_MANUAL_REVIEW` |
| Windows 失焦／指针释放事件顺序 | **未测** | 规格 §10.4 非阻断后续项；不得用本次 macOS 结果代替 |

CDP 产物时间线：facts 记录的构建产物为 `libMainMtime` `2027-01-02T02:09:02.405Z`、`newestSourceMtime` `2027-01-02T02:06:39.122Z`。当前工作区 `Settings.tsx` / `styles.css` 的本地 mtime 为 `2027-01-02T10:06:35`，与该次验收的源码时间一致。当前 `lib/main.js` 本地 mtime 为 `2027-01-02T10:34:04`，晚于该次验收；本轮没有据此重跑 driver。

### 1.2 问题分级汇总

| 级别 | 数量 | 编号 |
| --- | --- | --- |
| **Critical（合并前硬阻断的产品缺陷）** | **0** | — |
| **Important（合并前应闭环）** | **3** | `SUI-I1`、`SUI-I2`、`SUI-I3` |
| **Minor（可顺手优化或登记）** | **5** | `SUI-M1`–`SUI-M5` |

三项 Important 都是规格 §8 / §9 与计划 Task 4 的证据闭环缺口。本轮没有把它们记成产品代码 Critical。

---

## 二、规格 / 计划覆盖

| 条款 | 状态 | 证据 |
| --- | --- | --- |
| 规格 §4 遮罩与 0–2 条分隔条隔离 | 已实现 | `Settings.tsx:1136` 专用类；`styles.css:281-284`、`:2129-2131`；`App.tsx:5279`；`appSettings.spec.tsx:417-484` 四组合；CDP scene 1：`shellTop === 32`，`elementFromPoint` 不命中分隔条 |
| 规格 §4.3 列拖拽打断 | 已实现 | `App.tsx:670`、`:5134-5161`；jsdom 覆盖 ⌘/Ctrl+, 与普通 `openSettings()`；CDP scene 2 左右栏宽度保留 |
| 规格 §5 滚动间距 | 已实现 | `styles.css:2212-2222`；`settings.spec.ts:924-948`；CDP scene 6：模型／权限 `contentRightGap = 10`，同节点，无横向溢出 |
| 规格 §6 拖拽、钳制与生命周期 | 已实现 | `settingsPanelGeometry.ts:27-74`；`Settings.tsx:624-720`、`:1142-1162`；几何／组件测试覆盖公式、手柄范围、capture 收尾、重开、ResizeObserver |
| 规格 §7 变更边界 | 已实现 | 产品改动落在计划允许的文件；生成样式由新鲜度测试锁住 |
| 规格 §8.1–§8.3 行为验收 | 部分完成 | `/tmp` facts 八个自动场景均为 `ok: true`；鼠标 `pointercancel` / `lostpointercapture` 主要靠 jsdom |
| 规格 §8.4 验证层次 | 部分完成 | 定向单测与 typecheck 本轮通过；CDP 自动事实存在；截图人工审查未登记；全量 workspace test 与根 `yarn check` 无本分支回执 |
| 计划 Task 1 | 已实现 | App / CSS / jsdom 与计划步骤一致；计划复选框仍全部未勾 |
| 计划 Task 2 | 已实现 | pane 声明、同节点、生成样式同步 |
| 计划 Task 3 | 已实现 | 纯函数、手柄、layout clamp、ResizeObserver；相邻市场测试本轮未重跑，对应产品文件未改 |
| 计划 Task 4 | 部分完成 | driver 覆盖计划 Step 2–3 大部分真实场景；窗口缩放走了 `window.resizeTo` 回退；视觉审查未登记；Step 4 门禁未留证 |
| 规格 §9 完成定义 | **未满足** | §4–§6 必需行为已落地，§7 边界未被突破；§8 的真实浏览器自动事实存在，视觉审查、全量自动化门禁和规格状态更新尚未闭环 |

jsdom 只证明状态、mock capture 和合成几何。真实层叠、命中、滚动条宽度、首帧、触摸和 fixed 确认框，依据的是 2027-01-02 10:22 的 CDP 产物，不是本轮重跑的 Electron。

---

## 三、实现亮点（Strengths）

1. **方案 A 的产品边界守住了。** 主设置 overlay 增加 `settings-main-overlay`，层级固定 `z-index: 30`；共享 `.settings-overlay` 仍是 `z-index: 10`，`.col-divider` 仍是 `z-index: 20`。分隔条继续按 `!collapsed` / `rightActive` 条件渲染（`App.tsx:6017-6044`），关闭后靠去掉 `.shell.settings-open` 恢复，没有写死两条。
2. **列拖拽收尾按规格补了 plumbing。** `columnDragRef` 记录 `{ side, element, pointerId }`（`App.tsx:670`）。`finishColumnDrag` 先使旧 session 失效，再按实际捕获状态释放（`App.tsx:5134-5151`）。`settingsOpen` 进入 `useLayoutEffect`（`App.tsx:5154-5156`），同时覆盖 `openSettings()` 和 ⌘/Ctrl+,。打开设置时释放 capture、清 `.shell.dragging` / `.on`，后续 move 不再改列宽。`startColumnDrag` 在 `settingsOpen` 时直接返回（`App.tsx:5161`）。
3. **拖拽坐标模型符合规格 §6.1。** 面板使用 `position: relative` 加 `left` / `top`（`Settings.tsx:1144-1145`，`styles.css:2151-2153`）。主设置面板及其内部容器没有 `transform` / `will-change` / `filter` / `contain`。标题栏是 `flex: 1` 手柄，关闭按钮是兄弟节点；`title="拖动以移动设置窗口"` 和 `touch-action: none` 只挂在手柄上（`Settings.tsx:1147-1162`，`styles.css:2164-2172`）。
4. **钳制公式与规格 §6.4 一致。** `clampSettingsPanelOffset` 按轴计算 `free` / `margin` / `lo` / `hi`；`free < 0` 时 X 轴右缘对齐、Y 轴顶缘对齐（`settingsPanelGeometry.ts:42-50`、`:72-73`）。`useLayoutEffect` 在首次绘制前钳制（`Settings.tsx:624-632`）。CDP 在 480px CSS 视口记录首帧 `styleTop: 8.75px`，上边距 12px、下边距 26.5px，`jumpTop = 0`、`jumpLeft = 0`，没有要求视觉居中。
5. **尺寸变化会先结束拖拽再重钳制。** `ResizeObserver` 同时观察面板和边界容器；几何未变则直接返回，避免同值循环（`Settings.tsx:634-665`）。CDP 记录仅面板增高 28px、窗口 `innerHeight` 保持 840 后，底边距回到 12px。
6. **市场来源确认框保持视口级 fixed 行为。** 未改 `MarketSourcePanel.tsx` / `PluginConfirmDialog.tsx`，也未给确认框加 portal。CDP scene 8：面板先移到 `left: 140px; top: 58.75px` 后，确认遮罩矩形等于 `1280×840` 视口，四角 `elementFromPoint` 命中确认遮罩，确认框居中偏差为 0，Escape 只关子框，主设置偏移保持不变。
7. **滚动间距只改共享 `.settings-pane`。** 增加 `padding-right: 10px` 与 `scrollbar-gutter: stable`，保留 `560px / 70vh / auto / min-width: 0`。`styles.css` 未设置 `scrollbar-width` / `scrollbar-color`，也未新增 `::-webkit-scrollbar` 皮肤。`styles.generated.ts` 新鲜度测试通过。
8. **计划默认不实现的可选兜底没有被写成必需能力。** `Settings.tsx` 面板拖拽路径没有把 `window` `blur` 或 `buttons === 0` 做成必需收尾。组件测试按规格 §10.3 模拟先 `lostpointercapture`、后 `buttons: 0` 的 `pointermove`，会话不残留（`settings.spec.ts:1453-1481`）。

本轮查看了 5 张 CDP 截图，画面与自动事实一致：打开设置后看不到分隔条透出；模型／权限滚动条与内容之间有间隔；名称输入框右侧焦点环可见；面板右移后，市场来源确认框仍在视口居中。这是本轮评审观察，不能替代计划 Task 4 要求的单独人工审查登记。

---

## 四、问题清单（Issues）

### 4.1 Critical（必须修复）

无。未发现会直接导致功能损坏、数据丢失或确认框包含块回退的产品缺陷。

### 4.2 Important（合并前应闭环）

#### SUI-I1. Task 4 截图人工审查未完成，规格 §9 不能关闭

- **位置**：
  - `dsh-plugin-huaanwork/scripts/huaanwork-accept-settings-ui.mjs:12`、`:2050-2052`、`:2100-2103`
  - `/tmp/huaanwork-settings-ui-acceptance/facts.json` 的 `visualReview.status`
  - 截图：`01-settings-open-dividers.png`、`02-settings-scrollbar-model.png`、`03-settings-scrollbar-permissions.png`、`04-settings-focus-ring.png`、`05-settings-confirm-dialog-dragged.png`
- **规格 / 计划**：规格 §8.4、§9；计划 Task 4 Step 3、§3。计划写明：截图是透出与焦点环的证据采集，自动几何断言不能替代人工查看截图；截图未人工审查不得勾选完成。脚本也声明把视觉结论留给人工审查。
- **实际状态**：driver 按计划把视觉结论留成 `PENDING_MANUAL_REVIEW`。仓库和 `/tmp` 都没有后续人工审查登记（审查人、结论、时间）。
- **影响**：规格 §9 要求真实浏览器验收有实际结果。自动 `outcome: PASS` 只代表脚本断言通过。
- **修复**：人工看完 5 张图后单独登记审查结论。不要让脚本自行把视觉项标成通过。本轮评审对截图的观察可以作参考，不能替代该登记。

#### SUI-I2. 合并前门禁证据缺失：全量 workspace test 与根 `yarn check` 未见记录

- **位置**：
  - 规格 `docs/superpowers/specs/2027-01-01-settings-ui-optimization-design.md:246`
  - 计划 `docs/superpowers/plans/2027-01-01-settings-ui-optimization.md:304-312`
- **规格 / 计划**：实施完成后运行 `corepack yarn workspace dsh-plugin-huaanwork test` 与 `typecheck`；合并前运行完整的 `corepack yarn check`。root `check` 不替代 CDP driver，CDP driver 也不替代 root `check`。
- **实际状态**：本轮复跑了 4 个定向测试文件（72 passed）和 workspace typecheck（exit 0）。没有本分支的全量 workspace test 回执，也没有根 `yarn check` 回执。
- **影响**：定向绿测不能代替回归门禁。相邻市场、焦点和设置业务测试是否仍通过，本轮没有全量证据。
- **修复**：GUI 进程退出后跑计划 Task 4 Step 4 的三条命令，记录实际命令、退出码和环境。

#### SUI-I3. CDP 未覆盖计划要求的鼠标 cancel / lost capture 收尾

- **位置**：
  - `dsh-plugin-huaanwork/scripts/huaanwork-accept-settings-ui.mjs:1310-1321`
  - 对照 `dsh-plugin-huaanwork/tests/client-huaanwork/settings.spec.ts:1248-1324`、`:1453-1481`
  - 产品收尾：`dsh-plugin-huaanwork/src/client-huaanwork/Settings.tsx:1154-1156`
- **规格 / 计划**：计划 Task 4 Step 3.3 把 “mouse up／cancel／lost capture 后无残留” 列为真实场景。规格 §8.3.4 要求 pointer up、pointer cancel、lost pointer capture 和卸载后均无残留拖拽态。规格 §8.4 写明 jsdom 断言不能替代真实命中与视觉检查。
- **实际状态**：真实鼠标路径验证了四边／对角拖拽、`mouseReleased` 后清除 `.is-dragging`，以及释放后的残留 `mouseMoved` 不再改位置。`pointercancel`、`lostpointercapture` 和失焦返回序列只在 jsdom 里模拟。触摸路径覆盖了 `touchCancel`（CDP scene 4）。
- **影响**：产品代码实现了这三条收尾，缺的是真实 pointer capture 证据。计划把该项列为必需真实场景。
- **修复**：在完整 advanced App 里补真实 lost capture，可按规格 §10.3 的失焦返回顺序；并尽量补鼠标 cancel。做不到就记 `BLOCKED`，不要用单元测试代替。

### 4.3 Minor（可顺手优化或登记）

#### SUI-M1. 文档状态与实现进度漂移

- **位置**：
  - `docs/superpowers/specs/2027-01-01-settings-ui-optimization-design.md:4`（仍写“尚未进入产品实现”）
  - `docs/superpowers/plans/2027-01-01-settings-ui-optimization.md:12` 及全部未勾选复选框
- **问题**：代码已提交，规格仍停在实施前，计划仍写“待 Owner 评审”。文档提交还落在功能提交之后。计划还要求四个任务分别形成可审查变更集；这次是一个功能提交加一个文档提交。
- **影响**：完成定义要求证据齐全后才能把规格标为已实施。现在是代码已落地、文档仍停在实施前。
- **修复**：§9 满足后再改状态并勾选计划。在此之前保持“已实现但未完成验收”的诚实表述。若还要再改，尽量不要把验收脚本、产品代码和状态文档继续混在同一提交里。

#### SUI-M2. 窗口缩放未走计划指定的 CDP Browser API

- **位置**：`dsh-plugin-huaanwork/scripts/huaanwork-accept-settings-ui.mjs:678-686`、`:717`
- **问题**：`Browser.getWindowForTarget` / `Browser.setWindowBounds` 返回 `-32601` 后回退到 `window.resizeTo`。facts 显示 CSS `innerHeight` 的确到了 640 / 840 / 480，并单独读取了实际 CSS 视口，没有把外框高度直接当成 480px。
- **影响**：计划 Task 4 Step 2.5 指定了那组 CDP API。回退可用，但应继续保留适配说明。
- **修复**：保留 facts 中的 `cdpAdaptations.windowResize` 说明；后续若运行环境提供该组 API，再切回计划指定路径。

#### SUI-M3. 焦点环验收只断言了右侧，左侧被记录为放不下

- **位置**：
  - `dsh-plugin-huaanwork/scripts/huaanwork-accept-settings-ui.mjs:1818-1826`
  - facts `right-edge-input-focus-ring.focusInfo`：`ringFitsLeft: false`、`distances.left: 0`、`ringFitsRight: true`
- **问题**：输入框左缘与 `.settings-pane` 左缘重合，3px `box-shadow` 左侧会被 `overflow: auto` 裁切。驱动只断言 `ringFitsRight`。这更像既有布局，这次 `padding-right: 10px` 保护的是右缘。规格 §8.2.4、§8.4.5 要求确认焦点环完整、未被 `.settings-pane` 裁切。
- **影响**：右侧 10px 间隔足以容纳 3px 焦点环，CDP 已断言 `ringFitsRight`。左侧裁切若在人工看图时成立，应单独立项，不要在本特性里放宽口径。
- **修复**：人工看 `04-settings-focus-ring.png` 时同时看左右。

#### SUI-M4. 内容区触摸只证明“没拖动面板”，没证明 pane 真的滚动了

- **位置**：`dsh-plugin-huaanwork/scripts/huaanwork-accept-settings-ui.mjs:1417-1434`
- **问题**：scene 4 断言内容区触摸不会加上 `.is-dragging`，且 `.settings-pane` 的 `touch-action !== 'none'`，面板位置不变。没有断言 `.settings-pane.scrollTop` 变化。
- **规格 / 计划**：计划 Task 4 Step 3.4 要求内容区触控滚动不被标题栏处理器拦截。规格 §8.3.9 要求滚轮、触控滚动仍可操作。
- **修复**：补一条滚动位置断言。

#### SUI-M5. 钳制函数在 `lo` / `hi` 上做了 min/max 对调

- **位置**：`dsh-plugin-huaanwork/src/client-huaanwork/logic/settingsPanelGeometry.ts:48-50`
- **问题**：规格在 `free ≥ 0` 时保证 `lo ≤ hi`。实现对 `lo` / `hi` 取 min/max 后再 clamp。对调能避免异常输入下的来回跳动，也会掩盖公式写反。现有几何测试按公式断言，风险低。
- **修复**：可保留防御，但加一条 `lo <= hi` 断言，避免以后改公式时被静默吞掉。

---

## 五、建议

1. 先补 Task 4 闭环：登记截图人工审查、补鼠标 lost-capture 真实场景、跑全量 workspace test 与根 `yarn check`，再改规格／计划状态。
2. 继续把 jsdom 结论和 CDP 结论分开写。`facts.outcome = PASS` 只代表自动断言，不代表视觉审查或根门禁完成。
3. Windows 失焦／指针释放顺序仍按规格 §10.4 作为非阻断补充，不要用这次 macOS 结果代替。
4. `/tmp/huaanwork-settings-ui-acceptance/` 的 facts 与 PNG 按计划不入库。若后续要把验收证据纳入仓库，应另建 `docs/evidence/` 记录，并写明审查人与命令回执。

---

## 六、合并判定

**Ready to merge? No**

**Reasoning:** 产品实现与方案 A、文件边界和定向测试是对齐的，未发现必须立刻改的功能缺陷。规格 §9 要求自动化与真实浏览器验收都有完整结果；当前截图人工审查仍待登记，全量 workspace test 与根 `yarn check` 也没有本分支证据，所以还不能合并。

**规格 §9 完成定义：未满足。** §4–§6 的必需行为已落地，§7 边界未被突破。§8 的真实浏览器自动事实存在，视觉审查、全量自动化门禁和规格状态更新都还没闭环。

本文件只记录评审结论，不授予提交、合并或发布。

---

## 七、修复波独立复审（2027-01-02，HEAD `5b4fde1d3a`）

> 本节记录对 §一至 §六初评的修复波复审。§一至 §六原文冻结，不改写。当前合并判定以本节为准。

### 7.1 评审对象与方法

| 项 | 值 |
| --- | --- |
| 分支 | `feat/settings-ui-optimization`（复审时 `git status` 干净） |
| 初评 HEAD | `8c8024e35cfe46437c9eeb2211cd56fb1abef0ff` |
| 复审 HEAD | `5b4fde1d3ab8dcb9afb04c924be4ee974f9dd6ea` |
| 修复提交 | `37a11f4652`（`fix(huaanwork): close settings UI review gaps in CDP acceptance and geometry tests`）→ `5b4fde1d3a`（`docs(huaanwork): record settings UI code review, acceptance evidence, and close spec`） |
| 修复波规模 | 7 个文件，`+602 / −39` |
| 相对 `master` 总规模 | 15 个文件，`+5792 / −22` |
| 方法 | 按 `requesting-code-review` 派发只读评审席，对照初评 `SUI-I1`–`SUI-M5`、规格与计划复审 `8c8024e35c..5b4fde1d3a`。控制器随后独立复核承重源码、定向测试、typecheck、根目录 `corepack yarn check`、`/tmp/huaanwork-settings-ui-acceptance/` 中的 CDP facts 与 5 张截图，以及 `SUI-M5` 的 IEEE-754 反例。本轮未重跑 Electron CDP driver。未修改产品代码。 |
| 验收记录 | [docs/evidence/settings-ui-optimization/acceptance.md](../../evidence/settings-ui-optimization/acceptance.md) |

修复波没有改 `Settings.tsx`、`App.tsx`、`styles.css`。产品收尾仍走 `Settings.tsx:1154-1156` 的 `pointerup` / `pointercancel` / `lostpointercapture`。`deepseek-harness/` 仍为零修改。

### 7.2 独立核验回执

| 核验项 | 结果 | 备注 |
| --- | --- | --- |
| `git status`（复审结束时） | **PASS** | 工作树干净，HEAD `5b4fde1d3a` |
| 定向 4 文件测试 | **PASS** | `settingsPanelGeometry` / `appSettings` / `settings` / `styles-generated`：**73 passed**（比初评多 1 条几何回归） |
| `corepack yarn workspace dsh-plugin-huaanwork typecheck` | **PASS** | exit 0 |
| `corepack yarn check` | **PASS** | exit 0；桌面 `399 passed \| 4 skipped (403)` 文件，`6868 passed \| 14 skipped (6882)` 用例；其余 workspace 计数与验收记录一致。跑完后工作树仍干净 |
| CDP driver 本轮重跑 | **未跑** | 沿用 `/tmp/huaanwork-settings-ui-acceptance/facts.json`（`startedAt` `2027-01-02T09:14:17.639Z`，`outcome: PASS`） |
| 5 张 PNG 哈希 | **PASS** | 字节数与 SHA-256 和 `acceptance.md`、`facts.json` 一致 |
| 截图目视 | **PASS** | 分隔条未透出；滚动条间距可见；右侧焦点环完整；面板右移后确认框仍在视口居中 |
| `SUI-M5` IEEE-754 反例 | **复现成立** | `freeX = 0.19999999999998863`，`lo - hi = 1.1657341758564144e-15` |
| Windows 失焦／指针释放事件顺序 | **未测** | 规格 §10.4 非阻断后续项 |

CDP 产物时间线：facts 记录 `libMainMtime` `2027-01-02T09:13:28.792Z`、`newestSourceMtime` `2027-01-02T09:12:32.662Z`，与该次正式 `PASS` 回执一致。lost-capture 走了原生路径 `trigger: "cdp-buttons0-mouseMoved"`。内容区触摸滚动走了 `Input.dispatchTouchEvent`，`scrollTop` `0 → 167.5`。

独立评审席曾把 `yarn check` 记为 unverified，并把合并判定维持为 No。控制器随后亲跑 `corepack yarn check` 通过，因此 `SUI-I2` 按本轮实证关闭；合并判定校准为 **With fixes**。

### 7.3 初评项逐条闭合

| 编号 | 复审结论 | 承重证据 |
| --- | --- | --- |
| `SUI-I1` | **关闭** | 人工审查已登记到 `docs/evidence/settings-ui-optimization/acceptance.md:87-97`。脚本仍保持 `visualReview.status = PENDING_MANUAL_REVIEW`（`facts.json`；`huaanwork-accept-settings-ui.mjs:12`、`:2331-2333`），没有自称看图通过。本轮独立看过这 5 张图，观察与登记一致。 |
| `SUI-I2` | **关闭** | 本轮重跑 `corepack yarn check` exit 0。桌面用例计数与 `acceptance.md` §2.2 一致。 |
| `SUI-I3` | **基本关闭** | Scene 3 已补真实 lost-capture（`huaanwork-accept-settings-ui.mjs:1348-1507`）。当前 facts：`trustedEventCount: 1`，`clearedAfterLostCapture: true`，`movedAfterLostCapture: false`。CDP `Input.dispatchMouseEvent` 没有 `mouseCancel`，修复方对鼠标 `pointercancel` 的校准成立；同一 `onPointerCancel={endPanelDrag}` 已由 Scene 4 `touchCancel` 覆盖，鼠标 `pointercancel` 仍由 jsdom（`settings.spec.ts:1296-1304`）覆盖。残留见 `SUI-R1`。 |
| `SUI-M1` | **部分关闭** | 规格第 4 行、计划第 13 行和全部复选框已改成完成态。残留见 `SUI-R3`。 |
| `SUI-M2` | **关闭** | 仍先探测 `Browser.getWindowForTarget` / `setWindowBounds`，`-32601` 后回退 `window.resizeTo`（`huaanwork-accept-settings-ui.mjs:678-686`、`:717-718`）。facts 记录了 adaptation，并单独读取 CSS `innerHeight` 640 / 840 / 480。 |
| `SUI-M3` | **关闭** | 自动断言仍只检查 `ringFitsRight`。`acceptance.md:94` 与 facts `knownPreexistingLeftFocusRingObservation` 已登记左缘裁切。本轮看 `04-settings-focus-ring.png` 与该观察一致。本特性按规格 §5.2 只加 `padding-right: 10px`，左缘问题另立项。 |
| `SUI-M4` | **关闭** | Scene 4 现断言 pane 必须纵向溢出，并要求触摸后 `scrollTop > 0`（`huaanwork-accept-settings-ui.mjs:1600-1648`）。本次 facts 走了主路径。回退见 `SUI-R2`。 |
| `SUI-M5` | **撤回** | 原建议加严格 `lo <= hi` 运行时断言。亚像素 `DOMRect` 可使 `free >= 0` 且 `lo > hi`。实现保留 min/max（`settingsPanelGeometry.ts:48-51`），测试固定该反例和常规 `free >= 24` 的 `lo < hi`（`settingsPanelGeometry.spec.ts:318-361`）。把原建议判为误报成立。 |

`SUI-M5` 反例测试：

```336:338:dsh-plugin-huaanwork/tests/client-huaanwork/settingsPanelGeometry.spec.ts
    expect(freeX).toBeGreaterThanOrEqual(0);
    expect(loX).toBeGreaterThan(hiX);
```

### 7.4 修复波新发现

本轮未发现新的 Critical 产品缺陷。

#### SUI-R1. CDP lost-capture 场景可被脚本自行释放 capture 后继续通过（Important）

- **位置**：`dsh-plugin-huaanwork/scripts/huaanwork-accept-settings-ui.mjs:1414-1436`，记录逻辑 `:2324-2328`
- **问题**：`buttons: 0` 的 `mouseMoved` 若没有丢掉 capture，driver 会在页面里直接 `handle.releasePointerCapture(pid)`，然后仍断言 `isTrusted` 的 `lostpointercapture`。
- **影响**：这证明的是产品处理器会响应 capture 释放，证明不了计划要求的真实 lost-capture 触发。这次正式回执走的是原生路径，当前证据有效；脚本仍允许以后在平台未丢 capture 时继续 `PASS`。
- **修复**：原生路径失败时让场景失败或记 `BLOCKED`。不要用 `Runtime.evaluate` 代为释放 capture。若必须保留诊断回退，不得计入 Task 4 通过条件。

```1414:1423:dsh-plugin-huaanwork/scripts/huaanwork-accept-settings-ui.mjs
    let trigger = 'cdp-buttons0-mouseMoved'
    if (lostState.lostEvents.length === 0 || lostState.hasCapture || lostState.isDragging) {
      trigger = 'releasePointerCapture-on-cdp-drag'
      await client.evaluate(`(() => {
        const handle = document.querySelector('.settings-drag-handle')
        const pid = window.__mouseLostCaptureProbe.activePointerId
        if (pid !== null && handle.hasPointerCapture(pid)) {
          handle.releasePointerCapture(pid)
        }
      })()`)
```

#### SUI-R2. 内容区触摸滚动保留 `Input.synthesizeScrollGesture` 回退（Minor）

- **位置**：`dsh-plugin-huaanwork/scripts/huaanwork-accept-settings-ui.mjs:1628-1647`
- **问题**：计划 Task 4 Step 2.4 要求用 `Input.dispatchTouchEvent` 做真实 touch。当前 facts 这次走了主路径，但主路径失败时回退仍可使 `scrollTop > 0` 通过。
- **修复**：主路径失败即失败。若保留回退，facts 必须标明，且不得当作计划规定的 touch 验收。

#### SUI-R3. 规格／计划残留实施前口径（Minor）

- **位置**：
  - `docs/superpowers/specs/2027-01-01-settings-ui-optimization-design.md:7`（仍写“本阶段只形成规格文档；不修改产品代码……”）
  - `docs/superpowers/plans/2027-01-01-settings-ui-optimization.md:20`（仍写“当前规格与评审文档为未跟踪文件”）
- **问题**：与“已实施 / 已完成”状态行冲突，后续读者无法判断当前交付边界。
- **修复**：改成与当前仓库事实一致的完成态说明，或明确这些句子只保留历史口径。

#### SUI-R4. `window.__mouseLostCaptureProbe` 注入验收页（Minor）

- **位置**：`dsh-plugin-huaanwork/scripts/huaanwork-accept-settings-ui.mjs:1349-1360`、`:1497-1506`
- **问题**：探针只存在于隔离验收页，并在 `finally` 删除，没有进入生产组件。它仍把验收状态挂到 `window` 上。
- **修复**：可保留为 CDP 诊断，但 lost-capture 通过条件应只依赖产品 DOM 状态（`.is-dragging`、`hasPointerCapture`、后续移动不改位置）。

### 7.5 合并判定

**Ready to merge? With fixes**

**Reasoning:** 产品实现、全量门禁和这次 CDP 主路径证据已经对齐。上次 3 项 Important 的证据缺口已关闭。合并前应先去掉 lost-capture 的脚本代释放回退，并改掉规格／计划里的实施前残留句。

**规格 §9：** 本轮复核到的自动化与真实浏览器结果已经具备，规格第 4 行的关闭表述在这些证据下可以成立。第 7 行残留口径应改掉。`SUI-R1` 不否定这次正式 CDP 回执，但会削弱后续重跑的证据强度。

Windows 失焦／指针释放顺序仍按规格 §10.4 作为非阻断后续项。本节只记录复审结论，不授予提交、合并或发布。

---

## 八、合并前全分支复核与闭环（2027-01-02，基线 `8545ef5495` + 闭环修复）

> §一至 §七原文冻结，不改写。Owner 已裁定不拆分支、留在 `feat/settings-ui-optimization` 分支统一闭环。

### 8.1 前期复审残留与后续提交审计

- **`§七` 残留闭环**：提交 `c28b5fdf42` 已删除 CDP `lostpointercapture` 脚本代释放回退与 `Input.synthesizeScrollGesture` 回退（关闭 `SUI-R1`、`SUI-R2`）；提交 `d749ef160b` 已将规格第 7 行与计划第 20 行更新为历史口径说明（关闭 `SUI-R3`）。
- **后续并入提交**：`9cfd42757f` + `ba6c6c4fe9`（右栏默认收纳及 `huaanwork-accept-progress-sidebar.mjs` 展开过渡等待）、`8545ef5495`（`made by Amon Miao` 署名与 macOS 关于面板 `credits`）。

### 8.2 本轮闭环修复

1. **macOS 关于面板版本号（Important）**：`electron-platform.ts` 的 `ElectronPlatformStrategy.configureApplication` 与 `MacPlatformStrategy` 新增可选参数 `applicationVersion?: string`，由 `electron-shell-generation.ts` 传入 `this.options.chromeActions.version`（即 `PRODUCT_VERSION = desktopProductVersion()`），并在 `app.setAboutPanelOptions` 中按条件展开写入，防止开发态关于面板回退显示 Electron `44.0.0`。同步在 `electron-platform.spec.ts` 与 `electron-runtime.spec.ts` 补断言。
2. **文档与证据对齐（Important）**：在 [acceptance.md](../../evidence/settings-ui-optimization/acceptance.md) 新增 §6 记录同分支并入范围、最新门禁／CDP 回执与 5 张新版 PNG 哈希；`huaanwork-accept-progress-sidebar.mjs` 因依赖生产模型凭据本次离线未重跑，已在 §6.1 如实注明。
3. **`IconSidebar` 硬编码 `<title>` 清理（Minor）**：删除 `App.tsx` 中 `IconSidebar` 内会覆盖 `.nav-toggle` 动态 `title` 的 `<title>收起导航</title>`，与 `IconRightPane` 保持一致，并在 `appSettings.spec.tsx` 补断言。
4. **`startColumnDrag` 主指针／左键守卫（Minor）**：在 `App.tsx` 的 `startColumnDrag` 入口补充 `event.isPrimary === false || event.button !== 0`，并在 `appSettings.spec.tsx` 补回归测试。

### 8.3 最新实测回执

- 定向测试（7 files / **268 passed**）与 `corepack yarn workspace dsh-plugin-huaanwork typecheck`（6 tsconfig）exit `0`。
- `env -u ELECTRON_RUN_AS_NODE corepack yarn workspace dsh-plugin-huaanwork build` exit `0`（`lib/main.js` `2027-01-02T13:01:52.896Z`、`lib/client.js` `2027-01-02T13:01:54.144Z`、`newestSourceMtime` `2027-01-02T13:00:58.846Z`）。
- `huaanwork-accept-settings-ui.mjs --out /tmp/huaanwork-settings-ui-acceptance`：`outcome=PASS`、`exitCode=0`（`2027-01-02T13:02:05.984Z..13:02:16.118Z`），8/8 场景 `ok: true`、`NO_RESIDUAL_ELECTRON`、Agent 已复核 5 张新版截图（哈希见 [acceptance.md](../../evidence/settings-ui-optimization/acceptance.md) §6.3）。
- `corepack yarn check`：exit `0`（`3m35s`，完成于 `2027-01-02T13:06:07Z`），`dsh-plugin-huaanwork` `399 passed | 4 skipped (403)` 文件、`6872 passed | 14 skipped (6886)` 用例。

### 8.4 合并判定

- **Ready to merge?** **代码与自动化／CDP 门禁已达标；Owner 已授权提交至 `feat/settings-ui-optimization`（不合并、不推送），待 Owner 目视确认新版含署名截图后决定合并。**
- **剩余人工步骤**：目视确认 `/tmp/huaanwork-settings-ui-acceptance/` 5 张新版 PNG（`made by Amon Miao` 渲染位置与效果），确认后决定是否合并至 `master`。Windows 失焦／指针释放事件顺序按规格 §10.4 维持非阻断后续项。

---

## 九、Owner 签收当前含署名截图（2027-01-02）

> §一至 §八原文冻结，不改写。本节登记 Owner 对当前截图的目视签收。Owner 随后授权将本记录提交至 `feat/settings-ui-optimization`；不授予合并或推送。

- Owner 于 2027-01-02 确认已查看 `/tmp/huaanwork-settings-ui-acceptance/` 当前 5 张 PNG，并要求直接登记签收。
- 登记前复核：5 张 PNG 的字节数与 SHA-256 与 [acceptance.md](../../evidence/settings-ui-optimization/acceptance.md) §6.3 及当时 `facts.json` 一致；CDP `outcome=PASS`。
- 签收状态：`OWNER_VISUAL_APPROVED`，覆盖含 `made by Amon Miao` 的当前哈希。历史 §4 签收仍只覆盖旧截图。`facts.json` 继续保持脚本口径 `PENDING_MANUAL_REVIEW`。
- 规格／计划／验收记录的完成口径已改为指向 acceptance.md §6.3–§6.4，不再把旧签收写成当前截图已签收。
- **Ready to merge?** 截图签收这一人工步骤已关闭。代码与自动化／CDP 门禁维持 §八结论。是否合并至 `master` 仍待 Owner 另行授权。Windows 失焦／指针释放事件顺序按规格 §10.4 维持非阻断后续项。
