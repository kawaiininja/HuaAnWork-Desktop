# 设置页 UI 优化四步实施计划

> **For agentic workers:** 使用 `subagent-driven-development` 按任务顺序执行；复选框只能在对应实现与证据真实完成后勾选。

**Goal:** 按已通过评审的方案 A 修复设置页分隔条透出／命中、滚动条间距和面板拖拽，保持既有设置业务、三栏列宽、模态焦点与内部确认框行为不变。

**Architecture:** 主设置使用专用 overlay 层级；App 由 `settingsOpen` 统一隔离当前实际渲染的 0–2 条分隔条并结束活跃列拖拽。共享 `.settings-pane` 承担滚动间距。设置面板采用 `position: relative + left/top`，以独立纯函数计算钳制结果，组件只负责几何测量、Pointer Events 和 ResizeObserver 生命周期。真实 advanced Electron 验收由独立 CDP driver 完成，不进入生产运行路径。

**Tech Stack:** TypeScript、React、CSS、Vitest／jsdom、Electron Chromium／CDP、Yarn 4.18.0（Corepack）；不新增运行时或测试依赖。

**Spec:** [设置页遮罩、滚动间距与面板拖拽设计规格](../specs/2027-01-01-settings-ui-optimization-design.md)，最终裁决 Approve with comments；§10 的校准与对抗记录是规格的一部分。

**Plan status:** 已完成并关闭规格 §9（2027-01-02）；Task 1–4、全量无头门禁、macOS Electron CDP 真实验收，以及 Owner 对含 `made by Amon Miao` 的当前 5 张截图目视签收，均已登记至 [docs/evidence/settings-ui-optimization/acceptance.md](../../evidence/settings-ui-optimization/acceptance.md) §6.3–§6.4；Windows 失焦／指针释放事件顺序按 §10.4 确认为非阻断后续项；Owner 已授权提交至 `feat/settings-ui-optimization`（不推送）。

---

## 1. 全局约束与文件边界

- 源码基线：`c26bee2e4387746881b038d2f7e30bbcf313be7c`。行号只作导航锚点，实际编辑按符号和上下文定位。
- 历史记录：计划初稿落档时规格与评审文档为未跟踪文件，现已随分支入库；如使用独立 worktree，执行者仍须确认文档与当前分支字节一致。
- 四个任务严格按 `1 → 2 → 3 → 4` 执行。虽然 Task 1、2 都改 CSS，仍为减少 `styles.generated.ts` 冲突不并行修改。
- 产品改动只允许：
  - `dsh-plugin-huaanwork/src/client-huaanwork/App.tsx`
  - `dsh-plugin-huaanwork/src/client-huaanwork/Settings.tsx`
  - `dsh-plugin-huaanwork/src/client-huaanwork/styles.css`
  - 生成文件 `dsh-plugin-huaanwork/src/client-huaanwork/styles.generated.ts`
  - 新增纯函数 `dsh-plugin-huaanwork/src/client-huaanwork/logic/settingsPanelGeometry.ts`
- 测试改动只允许：
  - 新增 `tests/client-huaanwork/appSettings.spec.tsx`
  - 新增 `tests/client-huaanwork/settingsPanelGeometry.spec.ts`
  - 修改 `tests/client-huaanwork/settings.spec.ts`
  - 修改 `tests/client-huaanwork/styles-generated.spec.ts`
  - 新增真实验收脚本 `scripts/huaanwork-accept-settings-ui.mjs`
- 不修改 `MarketSourcePanel.tsx`、`PluginConfirmDialog.tsx`、Host 设置路由、Electron 窗口移动 IPC、`frame.tsx`、`deepseek-harness/` 或其他弹窗。
- 不为测试向生产组件增加 debug DOM、全局命令、测试专用配置分支或网络旁路。真实验收只使用隔离 profile、既有配置格式和 CDP。
- 每次修改 `styles.css` 后都运行 `corepack yarn workspace dsh-plugin-huaanwork gen:styles`；不得手改生成文件。
- 开发阶段不运行会刷新市场／AA 依赖的根 `dev` / `build`。桌面构建使用 workspace 命令；真实 GUI 验收与 `corepack yarn check` 不并行。
- 四个任务分别形成可审查变更集。是否 commit 由 Owner 另行授权；未获授权时只保留工作区改动，不自动暂存或提交。

## 2. 测试边界

### 2.1 纯 Node 几何测试负责

`settingsPanelGeometry.spec.ts` 使用合成矩形穷举规格 §6.4：常规四边／对角 clamp、零偏移保留、`free ≥ 24`、`0 < free < 24`、`free = 0`、`free < 0`、X 右缘 pin、Y 顶缘 pin、另一轴独立钳制，以及 advanced 模式 X／Y 零偏移合法条件。

它不证明 DOM 测量正确、首帧无跳动、指针事件可用或视觉不越界。

### 2.2 jsdom 组件测试负责

- App：真实条件渲染、双入口打开设置、capture 释放调用、拖拽状态清理和列宽保留。
- Settings：拖拽启动范围、主指针守卫、capture 生命周期、left/top 状态、标签切换、卸载／重开、模拟 ResizeObserver 回调和 scrollTop 保持。
- 矩形、pointer capture 和 ResizeObserver 均在本特性测试内显式 mock；jsdom 的零布局不得当作真实几何。

它不证明真实层叠、元素命中、滚动条宽度、焦点环裁切、触摸手势或浏览器首帧绘制。

### 2.3 静态样式测试负责

只断言选择器与声明存在、共享样式未被全局误改，以及 `styles.generated.ts` 与 `styles.css` 严格同步。不得用正则测试代替真实视觉或命中验收。

### 2.4 真实 Electron／CDP 负责

必须由完整 advanced `HuaanworkFrame + App` 运行，断言 `.app-shell.getBoundingClientRect().top === 32`。真实 mouse／touch 输入、窗口 bounds、首帧几何、`elementFromPoint`、滚动条与 fixed 确认框均在这一层验收。

截图是透出与焦点环的证据采集，自动几何断言不能替代人工查看截图。独立 jsdom App、顶层位于 `y = 0` 的伪 `.app-shell` 或普通浏览器 component harness 均不算完整验收。

### 2.5 明确不作为本轮阻断

- Windows 失焦／指针释放事件顺序是实现阶段的非阻断补充验证；不得用 macOS 结果声称 Windows 已实测。
- §6.3 第 6 步的 `blur` / `buttons === 0` 是可选防御性兜底。本计划默认不实现，测试不得把它写成必需能力。
- 不新增全局像素回归系统、性能基准、其他弹窗测试矩阵或无关响应式重构。

---

## Task 1: 设置遮罩、0–2 条分隔条与列拖拽收尾

**Files:**
- Modify: `dsh-plugin-huaanwork/src/client-huaanwork/App.tsx`
- Modify: `dsh-plugin-huaanwork/src/client-huaanwork/Settings.tsx`
- Modify: `dsh-plugin-huaanwork/src/client-huaanwork/styles.css`
- Regenerate: `dsh-plugin-huaanwork/src/client-huaanwork/styles.generated.ts`
- Create: `dsh-plugin-huaanwork/tests/client-huaanwork/appSettings.spec.tsx`
- Modify: `dsh-plugin-huaanwork/tests/client-huaanwork/styles-generated.spec.ts`

- [x] **Step 1: 写 App 行为与局部 CSS 红测**

新增小体量真实 App 挂载套件，复用 `skill-discovery-ui.spec.tsx` 的 RPC／WS／登录夹具形态，但 helper 保持本文件局部，不抽通用测试框架。覆盖：

1. 双条、仅左条、仅右条、无条四种组合；设置打开时当前 `.col-divider` 集合全部隔离，关闭后按 `collapsed/rightActive` 恢复。
2. 左、右列分别 pointer down／move，保留已经形成的列宽，再经 ⌘/Ctrl+`,` 打开设置；断言捕获元素收到对应 `releasePointerCapture(pointerId)`，`.shell.dragging`／`.col-divider.on` 清除，后续 move 不再改变列宽。
3. 至少一条经普通 `openSettings()` 入口的用例，证明两条入口都受同一个 `settingsOpen` 清理路径约束。
4. 无活跃列拖拽时打开设置不抛错。

静态样式红测只增加：主设置专用 overlay `z-index: 30`、`.shell` 设置打开态下分隔条 `visibility: hidden` 与 `pointer-events: none`。不得在本任务提前加入 Task 2／3 的样式断言。

- [x] **Step 2: 运行红测并确认失败原因**

```bash
corepack yarn workspace dsh-plugin-huaanwork test \
  tests/client-huaanwork/appSettings.spec.tsx \
  tests/client-huaanwork/styles-generated.spec.ts
```

预期：新增隔离、capture 主动释放和双入口用例失败；既有列宽纯函数与其他样式测试不应被修改成跳过。

- [x] **Step 3: 实现局部层级与统一列拖拽收尾**

1. 主设置根节点增加 `settings-main-overlay`，保留共享 `settings-overlay`。
2. `.shell` 按 `settingsOpen` 增加局部状态类；只隐藏／禁用当前已渲染的分隔条，不改变其条件渲染。
3. App 记录活跃 `{ element, pointerId }`；把正常 pointer up／cancel 与 `settingsOpen`、折叠、右栏状态变化汇入同一个幂等收尾函数。
4. 收尾先使旧 session 失效，再按实际捕获状态释放，清引用与视觉态；不得回滚列宽。普通打开与快捷键打开均依赖同一状态驱动清理。
5. CSS 只增加主设置 z30 和设置打开态分隔条隔离，不调整共享 overlay 或分隔条原 z20。

- [x] **Step 4: 生成样式并跑绿测**

```bash
corepack yarn workspace dsh-plugin-huaanwork gen:styles
corepack yarn workspace dsh-plugin-huaanwork test \
  tests/client-huaanwork/appSettings.spec.tsx \
  tests/client-huaanwork/columnResize.spec.ts \
  tests/client-huaanwork/settings.spec.ts \
  tests/client-huaanwork/styles-generated.spec.ts
corepack yarn workspace dsh-plugin-huaanwork typecheck
```

预期：全部通过。此处的 `visibility/pointer-events` 计算样式与 mock release 调用不标记为真实命中验收。

**任务提交边界:** 只含 Task 1 产品、测试与生成样式改动；不混入滚动间距或面板位置代码。

---

## Task 2: 共享滚动区间距与标签切换稳定性

**Files:**
- Modify: `dsh-plugin-huaanwork/src/client-huaanwork/styles.css`
- Regenerate: `dsh-plugin-huaanwork/src/client-huaanwork/styles.generated.ts`
- Modify: `dsh-plugin-huaanwork/tests/client-huaanwork/settings.spec.ts`
- Modify: `dsh-plugin-huaanwork/tests/client-huaanwork/styles-generated.spec.ts`

- [x] **Step 1: 扩展共享 pane 红测**

在现有 `keeps the settings content pane at one viewport-bounded height when sections change` 用例中保留原高度／同节点断言，并新增 `padding-right: 10px`、`scrollbar-gutter: stable`。静态样式测试同步检查未新增嵌套滚动容器相关规则、未修改全局滚动条皮肤。

- [x] **Step 2: 运行红测**

```bash
corepack yarn workspace dsh-plugin-huaanwork test \
  tests/client-huaanwork/settings.spec.ts \
  tests/client-huaanwork/styles-generated.spec.ts
```

预期：只有新增间距／gutter 断言失败，原 `560px / 70vh / auto` 和同节点断言仍通过。

- [x] **Step 3: 只修改 `.settings-pane` 并重新生成**

增加 `padding-right: 10px` 与 `scrollbar-gutter: stable`。保持高度、最大高度、overflow、flex、左侧 140px 导航和模型／权限子组件不变；不设置非 auto 的 `scrollbar-width` / `scrollbar-color`。

```bash
corepack yarn workspace dsh-plugin-huaanwork gen:styles
```

- [x] **Step 4: 跑绿测并登记真实验收缺口**

```bash
corepack yarn workspace dsh-plugin-huaanwork test \
  tests/client-huaanwork/settings.spec.ts \
  tests/client-huaanwork/styles-generated.spec.ts
```

预期：全部通过。滚动条实际 5px 皮肤、内容与滚动条真实 10px 间隔、无横向溢出和焦点环完整性留给 Task 4，不在此标记 REAL。

**任务提交边界:** 只含共享 pane 声明、对应测试与生成文件变化。

---

## Task 3: 纯钳制函数、标题栏拖拽与面板尺寸监听

**Files:**
- Create: `dsh-plugin-huaanwork/src/client-huaanwork/logic/settingsPanelGeometry.ts`
- Create: `dsh-plugin-huaanwork/tests/client-huaanwork/settingsPanelGeometry.spec.ts`
- Modify: `dsh-plugin-huaanwork/src/client-huaanwork/Settings.tsx`
- Modify: `dsh-plugin-huaanwork/src/client-huaanwork/styles.css`
- Regenerate: `dsh-plugin-huaanwork/src/client-huaanwork/styles.generated.ts`
- Modify: `dsh-plugin-huaanwork/tests/client-huaanwork/settings.spec.ts`
- Modify: `dsh-plugin-huaanwork/tests/client-huaanwork/styles-generated.spec.ts`

- [x] **Step 1: 先写纯几何红测**

定义不依赖 DOM／React 的普通矩形与偏移输入，测试 `clampSettingsPanelOffset`：

1. 常规中心、四边和四对角 clamp；另一轴不受 pin 轴影响。
2. `lo ≤ 0 ≤ hi` 才保留零偏移；advanced 几何下 X `free ≥ 24`、Y `free ≥ 56` 的边界。
3. `free = 24`、`0 < free < 24`、`free = 0` 的 margin 与 lo／hi。
4. `free < 0` 时 X 固定右缘对齐、Y 固定顶缘对齐；继续移动不改变该轴。
5. 用 480px 高示例矩形验证 `y = lo ≈ 9`，不要求视觉居中；测试使用公式关系，不断言真实字体下面板必须恰好 410px。
6. 输入负偏移、极小边界和面板尺寸变化后的新 `panelAtZero`，结果均为有限数值且无 min／max 反转抖动。

- [x] **Step 2: 实现纯函数并跑绿**

```bash
corepack yarn workspace dsh-plugin-huaanwork test \
  tests/client-huaanwork/settingsPanelGeometry.spec.ts
```

纯函数只实现规格公式，不读取 DOM、不处理 pointer、不创建 React 状态。

- [x] **Step 3: 写 Settings 组件红测与本地 mock**

先给 `settings.spec.ts` 增加显式 unmount helper，避免重开／卸载用例泄漏 root。局部增加 WeakMap pointer capture mock、可控 `getBoundingClientRect` 和手动触发 ResizeObserver mock。覆盖：

1. 只有标题／空白拖拽容器可启动；关闭、导航、内容区、输入和按钮均不启动；次按键与非主指针被忽略。
2. capture 只落在拖拽容器；move 后 left/top 等于纯函数结果，up／cancel／lost capture／unmount 后续 move 不再改位置。
3. touch pointer 可启动；标签切换保留偏移，重开从零偏移重新钳制；scrollTop 不变。
4. ResizeObserver 在边界或面板尺寸变化时先结束旧会话，再按新矩形重钳制；同值更新不形成循环。
5. 默认不实现可选 blur／buttons 兜底；按规格模拟先 lost capture、后 `buttons === 0` move 的返回序列，会话不残留。
6. 保留现有来源确认、Escape、sourceLocked 和焦点测试，不复制另一套市场业务夹具。

- [x] **Step 4: 实现标题栏结构与面板位置状态**

1. 标题与空白区合并为一个 `flex: 1` 专用拖拽容器，`title="拖动以移动设置窗口"` 只挂在它上面；关闭按钮保持兄弟节点。
2. 面板以 `position: relative` 和 left/top 展示当前已钳制偏移。不得添加 transform、will-change 或其他会改变 fixed 包含块的属性。
3. 用 layout effect 在首次绘制前对逻辑 `{ x: 0, y: 0 }` 钳制；以 `.app-shell` 为正常边界，独立测试环境才回退 overlay。
4. 同一帧读取边界和面板矩形，以当前矩形减去当前偏移得到 `panelAtZero`，调用纯函数；同值直接复用旧状态。
5. ResizeObserver 同时观察面板与边界；尺寸变化先幂等结束活跃拖拽，再重钳制。卸载时 disconnect、释放 capture、清 session。
6. Pointer Events 只实现必需的 down／move／up／cancel／lost capture 主路径；session 先失效再 release，避免重入。位置不持久化，不调用业务保存或导航。
7. 不为市场来源确认框新增 portal，不修改其子组件。

- [x] **Step 5: 添加局部拖拽样式并生成**

仅为专用容器增加 `touch-action: none`、grab／grabbing、拖中 user-select 与现有 token 的阴影／边框反馈；内容容器保持原有 touch、滚动和文本行为。同步生成样式。

```bash
corepack yarn workspace dsh-plugin-huaanwork gen:styles
```

- [x] **Step 6: 运行 Task 3 与相邻回归绿测**

```bash
corepack yarn workspace dsh-plugin-huaanwork test \
  tests/client-huaanwork/settingsPanelGeometry.spec.ts \
  tests/client-huaanwork/settings.spec.ts \
  tests/client-huaanwork/appSettings.spec.tsx \
  tests/client-huaanwork/styles-generated.spec.ts \
  tests/client-huaanwork/market-source-panel.spec.ts \
  tests/client-huaanwork/plugin-confirm-dialog.spec.tsx \
  tests/client-huaanwork/plugin-market-flow.spec.tsx
corepack yarn workspace dsh-plugin-huaanwork typecheck
```

预期：全部通过。jsdom 不用于宣称 fixed 遮罩真实全视口、首帧无跳动、焦点环完整或触摸设备已验收。

**任务提交边界:** 包含几何 helper、面板拖拽、局部样式和对应测试；不包含验收 driver 或真实结果预填。

---

## Task 4: 完整 advanced Electron 验收与全门禁

**Files:**
- Create: `dsh-plugin-huaanwork/scripts/huaanwork-accept-settings-ui.mjs`
- Verify only: Task 1–3 的产品与测试文件
- Output: 调用者指定的 `/tmp/huaanwork-settings-ui-acceptance/` 下 facts JSON 与 PNG；不提交临时 profile、截图或运行产物

- [x] **Step 1: 构建真实 advanced App**

```bash
corepack yarn workspace dsh-plugin-huaanwork build
corepack yarn workspace dsh-plugin-huaanwork prepare:electron-native
```

若基线构建失败，先区分缺产物／环境问题和本特性回归；不得删测试、绕过签名／许可证门禁或修改市场／AA 版本来求绿。

- [x] **Step 2: 新增独立 CDP 验收 driver**

参照 `huaanwork-accept-progress-sidebar.mjs` 的隔离 profile、真实 `lib/main.js` 启动和 CDP 连接方式，但不复制其生产模型配置依赖。脚本必须：

1. 使用隔离 `DSH_HOME`、user-data、本地测试认证与多条 dummy model 配置，不访问外部模型服务，不执行重启或来源保存。
2. 启动真实 advanced App，等待真实 `.app-shell`，断言其 top 等于 32；动态选择可用调试端口并负责进程清理。
3. 使用 `Runtime.evaluate` 读取几何、scrollTop、clientWidth 和 `elementFromPoint`；使用 `Input.dispatchMouseEvent` 做真实列／面板拖拽。
4. 使用 `Input.dispatchTouchEvent` 做 touch start／move／end／cancel；不能只派发合成 DOM Event 冒充真实 touch。
5. 使用 `Browser.getWindowForTarget` / `Browser.setWindowBounds` 调整真实窗口，并读取实际 CSS `innerHeight`；不得把外框高度直接当成 480px 视口。
6. 在打开设置前安装一次性 rAF／DOM 观察探针，记录首次呈现矩形；用 `Page.captureScreenshot` 保存透出与焦点环证据。
7. 自动断言失败返回非零；截图的人工视觉审查结果单独登记，不由脚本自行宣称“看图通过”。

- [x] **Step 3: 执行真实场景并保存事实**（8/8 自动场景 `PASS`，Owner 已于 2027-01-02 目视签收含 `made by Amon Miao` 的当前 5 张截图，见 [acceptance.md](../../evidence/settings-ui-optimization/acceptance.md) §6.3–§6.4）

```bash
node dsh-plugin-huaanwork/scripts/huaanwork-accept-settings-ui.mjs \
  --out /tmp/huaanwork-settings-ui-acceptance
```

至少覆盖：

1. 设置打开后分隔条截图无透出，原分隔条坐标的 `elementFromPoint` 不返回分隔条；关闭后恢复。
2. 左／右列拖拽途中通过快捷键打开设置，列宽停止变化且已调整宽度保留。
3. 标题栏四边／对角拖拽、内部滚动、表单与关闭操作；mouse up／cancel／lost capture 后无残留。
4. touch 拖动和 touch cancel；内容区触控滚动不被标题栏处理器拦截。
5. 真实窗口缩小／放大、仅面板尺寸变化和 480px CSS 视口首帧；四边距离符合公式，最小窗口示例不得被误判为必须居中。
6. 模型／权限滚动区间的 border box、clientWidth、内容右缘与滚动条位置，以及标签切换前后稳定性；无新增横向溢出。
7. 通过键盘聚焦贴右缘输入框，截图人工确认焦点环完整。
8. 先把面板移到非零偏移，再打开并取消市场来源确认：fixed 遮罩等于视口、四角命中正确、确认框居中、按钮可命中、Escape 只关子框并恢复焦点，主设置偏移不变。

任一必需真实场景未执行、自动断言失败或截图未人工审查，都不得勾选完成；环境不可用应如实记为 BLOCKED，而不是 UNIT 通过替代。

- [x] **Step 4: 运行完整自动化门禁**

真实 GUI 进程关闭后再运行，避免资源与门禁相互干扰：

```bash
corepack yarn workspace dsh-plugin-huaanwork test
corepack yarn workspace dsh-plugin-huaanwork typecheck
corepack yarn check
```

记录实际命令、退出码和环境。root `check` 不替代 CDP driver，CDP driver 也不替代 root `check`。

- [x] **Step 5: 最终范围与证据核对**（范围、门禁、CDP 事实与 Owner 对当前含署名截图的签收均已核对，规格 §9 已关闭；Windows 失焦事件顺序确认为非阻断后续项）

1. `git status --short` 只包含已授权文档、本计划列出的产品／测试／脚本改动，以及用户原有改动；无临时 profile、输出 PNG、仓外探针或依赖锁文件漂移。
2. 对照规格 §4–§8 逐项映射自动化或真实证据；未实测的 Windows 事件顺序保持明确限制。
3. 未修改共享 overlay 全局层级、其他弹窗、上游子模块、Host／Electron 移动窗口链或设置业务。
4. 只有所有必需证据齐全，才把规格标为已实施；计划完成不等于已获提交或合并授权。

**任务提交边界:** 验收 driver 与其实际 facts 可单独审查；临时输出不入库，不在本任务夹带无关重构或版本升级。

---

## 3. 四步完成判定

- Task 1 证明状态与 capture 清理正确，Task 4 才证明真实遮挡与命中。
- Task 2 证明声明和同节点稳定，Task 4 才证明实际滚动条几何与焦点环。
- Task 3 证明纯公式和组件生命周期，Task 4 才证明首帧、真实 mouse／touch、窗口缩放和 fixed 确认框无回归。
- Task 4 的真实验收、workspace test／typecheck 与 root check 全部有实际结果后，才可宣告界面优化完成。
