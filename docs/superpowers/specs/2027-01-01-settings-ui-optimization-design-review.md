# 《设置页遮罩、滚动间距与面板拖拽》规格评审意见

- **评审对象**：`docs/superpowers/specs/2027-01-01-settings-ui-optimization-design.md`（方案 A，状态「规格已落档，待书面评审；尚未进入产品实现」）
- **评审日期**：2027-01-01
- **源码基线**：`c26bee2e4387746881b038d2f7e30bbcf313be7c`（master）
- **评审方式**：按遮罩/分隔条（§4）、滚动间距（§5/§7）、面板拖拽（§6）三面并行只读评审，对照基线源码逐条核验规格的事实声称；控制器对关键声称与一条跨面误报独立反证。本文件只记录评审意见，不修改设计稿，不修改实现。源码路径除注明上游外，均相对 `dsh-plugin-huaanwork/src/client-huaanwork/`
- **评审结论**：**ITERATE（有条件通过）**。方案 A 的层叠诊断、坐标模型与指针生命周期主干成立，file:line 与 CSS 数值引用基本命中，无 P0/Critical。批准进入实现之前，须先把第二节 3 条 P1 写进规格；第三节 6 条 P2 与第四节 2 条 Nit 建议同批补入。第五节撤销 1 条经反证不成立的跨面误报。问题计数：P1×3、P2×6、Nit×2、撤销×1

## 一、复核属实的事实（维持规格原文）

| 规格声称 | 复核 | 证据 |
| --- | --- | --- |
| 主设置由 Settings.tsx:484 定义、912-945 渲染 overlay/panel/header/nav/共享滚动区 | 属实 | `Settings.tsx:484`、`:912-945`（panel `:921`、pane-header `:922-927`、settings-pane `:944`）；挂载 `App.tsx:6216-6233`，为 `.shell` 兄弟、`.app-shell` 子节点，非独立 Electron 窗口 |
| `.settings-overlay` = fixed/inset:0/rgba(0,0,0,0.35)/z-index:10；`.col-divider` absolute/7px/z-index:20 | 属实 | `styles.css:2115-2122`（z10 在 `:2121`）、`:258-266`（z20 在 `:265`），hover/`.on` `:276-279`；§1 引「257-279」含注释与 hover，范围可接受 |
| `.settings-pane` 共享单节点，560px/70vh/auto/min-width:0，无右留白 | 属实 | `styles.css:2176-2184`；`Settings.tsx:944` 唯一节点，各标签为条件子节点，切换复用同一 DOM；现有 `tests/client-huaanwork/settings.spec.ts:910-932` 已断言同节点与高度规则 |
| 标题栏仅标题+关闭，无拖拽；`.pane-header` 被他处共用 | 属实 | `Settings.tsx:922-927`；`.pane-header` 亦见 `HistoryDetailPane.tsx:58`，全局加拖拽光标会泄漏，设置专用类可行 |
| `.app-shell` 在原生拖拽条之下；顶部 32px | 属实（advanced 模式） | `App.tsx:5212`、`styles.css:214-218`；`frame.tsx:11` 默认 32、`:28` WebkitAppRegion:drag、`:31` huaan-shell-body；`window-chrome.ts:5/17` macOS/Windows 均 32。模式差异见 N-2 |
| useModalLayer 管 Escape/焦点圈定/恢复；sourceLocked 禁关闭/导航 | 属实 | `Settings.tsx:509`、`:502-508`；上游 `deepseek-harness/packages/client/ui-primitives/src/useModalLayer.ts:46-97`（Escape `:66-69`、Tab 环绕 `:70-82`、焦点恢复 `:91-94`） |
| `.settings-overlay` 被项目/技能/智能体包等复用 | 属实 | 10 个 tsx、28 处复用；专用 `settings-main-overlay` 隔离判断正确，不全局改共享类 |
| z-index:30 为空档，不会误盖既有高层 | 属实 | `styles.css` 全部 z-index：5/10/15/16/20/60；≥30 仅 `.toast`(`:3120`) 与 `.team-leave-dialog`(`:4390`) 均 60，不被误盖 |
| 面板无既有 transform，transform 偏移与居中兼容 | 属实 | 居中为 overlay `display:grid;place-items:center`(`styles.css:2119-2120`)，非 flex/margin；面板内当前无 fixed 后代（ModelChip 菜单在 `App.tsx:5795` 输入区，不在设置内），transform 新建包含块不致弹层错位 |
| 关闭即卸载，重开复位天然成立 | 属实 | `App.tsx:6216` `{settingsOpen ? <Settings/> : null}` 条件挂载，无 key，标签切换保留状态，§6.1 无需额外 effect |
| gen:styles 与新鲜度测试存在 | 属实 | `dsh-plugin-huaanwork/package.json:197`→`scripts/gen-huaanwork-styles.ts`；`tests/client-huaanwork/styles-generated.spec.ts:10-14` 严格全等断言，§8.2.5 非假设 |
| 层叠诊断为真实现象，「仅抬层级不足」成立 | 属实 | `.shell`(`styles.css:219-225`) 仅 position:relative 无 z-index，`.app-shell`(`:214-218`) 与 html/body/#root(`:136-140`) 均不建层叠上下文，故 z20 分隔条与 z10 overlay 同处根上下文，0.35 半透明下低层仍透出 |

## 二、必须先写进规格的修正（P1）

### P1-1 §4.2/§8.1.1「两个实际存在的分隔条」与条件渲染不符，且与 §4.4 自相矛盾

§4.2 写「两个实际存在的 `.col-divider` 必须同时满足」，§8.1.1 写「两个分隔条均不可见且不可命中」。实际左条仅 `!collapsed` 时渲染（`App.tsx:5992`），右条仅 `rightActive` 时渲染（`App.tsx:6004`），而 `rightActive = showRightPane && !rightCollapsed`、`showRightPane = view === "main"`（`App.tsx:5106-5107`）。因此实际数量是 0/1/2 条，非「恒两条」。照字面实现会写出「恒两条」断言，在非 main 视图或折叠态必然误判，还可能诱导实现者无条件渲染两条。§4.4 已正确写「按 collapsed/rightActive 恢复」，属规格内部不一致。

规格要改成：§4.2/§8.1.1 的隔离对象改为「当前渲染出的全部分隔条（0–2 条）」，隐藏/禁用/恢复都按实际渲染集合判定；§8.4 增「单条 / 无条」分支用例，避免把「两条」写死进断言。

### P1-2 §6.1/§6.4 打开时的默认 {0,0} 未纳入钳制，小窗即越界

overlay 是 `fixed; inset:0` 全视口居中（`styles.css:2115-2120`），边界容器 `.app-shell` 却位于原生顶部拖拽区之下（advanced 模式下移 32px）。pane 高 `min(560px, 70vh)`（`styles.css:2176-2184`），面板总高≈pane+框体（标题栏+正文 padding+边框）。以视口高 H=400 为例：pane=280，面板约 348，全视口居中顶边≈(400−348)/2=26<32，默认 {0,0} 即压入原生顶部区；H≈450 时违反 §6.4 的 12px 安全边距。§6.4 的重钳制触发只列「resize / 正文尺寸 / 面板尺寸变化」，漏了「打开时」；§8.3 也无小窗打开合法性验收。

规格要补：§6.1/§6.4 明确「每次打开时 {0,0} 亦须按最新 `.app-shell` 几何钳制后再呈现」，把「打开」列入重钳制触发；§8.3 增「小窗口打开后面板仍在合法范围、不进入原生顶部区」验收项。

### P1-3 §6.4 超大轴「优先保留关闭入口/标题栏」无确定公式，§8.4 极小容器分支不可测

§6.4 写「若面板在某一轴上本身大于可用空间，该轴不得继续自由拖动；优先保持关闭入口可见，并尽可能保留标题栏」。关闭按钮在标题栏右端（`styles.css` 标题栏 space-between），但规格未写死：面板超宽时是右缘对齐边界右缘、还是锁当前 X；超高时是顶缘对齐、还是锁当前 Y；「不得继续自由拖动」是锁定当前值还是吸附到固定位。§8.4 要求测「极小容器分支」，却因期望行为不确定而写不出断言。

规格要补：给出两轴各自的 pin 公式（建议超宽轴右缘对齐边界右缘以保关闭按钮、超高轴顶缘对齐边界顶缘以保标题栏）与锁定语义（该轴固定为 pin 值、不再随指针移动），并据此在 §8.4 写出确定的极小容器断言。本条不重写现有面板尺寸规则，只定义越界异常时的钳制行为。

## 三、应一并写清的缺口（P2）

### P2-1 §4.3 释放 pointer capture 缺句柄前提，现 plumbing 做不到

§4.3 要求设置打开时「释放仍持有的 pointer capture」。但现 `dragSideRef` 只存 `"left"|"right"|null`（`App.tsx:669`），不存 element/pointerId；收尾 effect 依赖 `[collapsed, rightActive]`，只清 `dragSideRef`+`columnDragging`，不释放 capture（`App.tsx:5134-5137`，原逻辑靠分隔条卸载隐式释放）；`endColumnDrag` 的释放依赖 event（`App.tsx:5162-5163`）。设置打开是「隐藏不卸载」且无 pointer event，现路径无法释放 capture。仍在 §7 边界内，但需新 plumbing。

规格要补：§4.3/§7 点明 `startColumnDrag` 需记录 `{element, pointerId}`（`App.tsx:5139-5143`），并把 `settingsOpen` 并入 `:5134-5137` 的收尾 effect，打开时主动释放捕获、清 `.shell.dragging`。否则实现者易误以为改 CSS 即可。

### P2-2 §6.2/§6.6 拖拽区本身需 `touch-action: none`，否则触摸拖拽不可用

§6.6 只禁止在 `.settings-panel`/`.settings-body`/`.settings-pane` 设全局 `touch-action:none`，未规定拖拽区本身。标题栏拖拽区若不设 `touch-action:none`，触摸手势会被浏览器平移/滚动接管并立即触发 pointercancel，触摸拖拽不可用。

规格要补：§6.2 明确「主设置标题栏拖拽区设 `touch-action: none`」，与 §6.6「不在内容容器设它」并存不矛盾。

### P2-3 §6.3 收尾清单补 blur / buttons 守卫

§6.3 的结束触发列了 pointer up/cancel/lostpointercapture/卸载。alt-tab 或指针在窗口外释放时，pointer up 可能不派发到拖拽区，会话会悬挂。

规格要补：§6.3 增「window blur 结束会话」或「pointer move 时 `event.buttons === 0` 即收尾」作为兜底（ModelChip 已有 blur dismiss 先例，`Settings.tsx:297`）。

### P2-4 §5.2 补注滚动条皮肤来源与 gutter 依赖

§5.2 要「保持现有滚动条宽度、颜色、圆角和透明 track」，但皮肤不在 `styles.css`（全文零 scrollbar 规则），而在上游 `deepseek-harness/packages/client/ui-theme/src/styles/scrollbar.css`：宽 `--dsh-scrollbar-width: 5px`（`:25`）、`::-webkit-scrollbar` 取该宽（`:67-69`）、track 透明（`:76`）、thumb 圆角 999px（`:81`），经 ui-theme 全局注入。该文件 `:29-33` 注明：非 auto 的 `scrollbar-width`/`scrollbar-color` 会让 Chromium/Safari 丢弃全部 `::-webkit-scrollbar*` 规则。`scrollbar-gutter` 独立于这两个属性，故与自定义皮肤兼容；gutter 预留的是自定义 5px 宽，且皮肤使滚动条非 overlay，stable 生效。

规格要补：§5.2 注明皮肤来源文件与 5px 数值，并显式说明 `scrollbar-gutter: stable` 依赖上游经典（非 overlay）皮肤加载；实现者据此不会在 `styles.css` 找不到皮肤而误改。

### P2-5 §8.2.4/§8.3 验收可测性与环境缺口

§8.2.4「焦点环裁切」无判定方法：焦点环为 box-shadow 外扩，会被 overflow 容器裁切，10px padding 足以容纳，但 jsdom 无布局不能断言。§8.3 缺「仅面板尺寸变化（非窗口 resize）后重钳制」验收（§6.4 有要求）。「不进入原生顶部区」若在独立挂 Settings（无 `.app-shell`）的 CDP 环境跑，会走 §6.4 的 overlay 回退（覆盖全视口含原生区），使该验收空洞。

规格要补：§8.2.4 明确「聚焦贴右缘输入框、CDP 截图确认焦点环完整」；§8.3 增「仅面板尺寸变化后重钳制」项；§8.4 注明原生顶部区与四边越界验收必须在完整 App 渲染（存在 `.app-shell`）下执行，回退环境只用于单元/边界计算测试。

## 四、措辞与提示细节（Nit）

### N-1 §6.2 `title` 提示挂 header 会连带关闭按钮

§6.2 要标题栏空白区提供 `title="拖动以移动设置窗口"`。空白区即 header 本身，`title` 挂 header 会连带关闭按钮悬停也显示该提示。需独立 flex-grow 拖拽 span 承载 title，或给关闭按钮覆盖自身 title。

### N-2 §6.4「顶部 32px」仅 advanced 模式成立，宜以实测矩形为准

32px 仅 advanced 模式（`window-chrome.ts:5` macOS、`:17` Windows）；compatibility/extended 走独立 Desktop frame（`DESKTOP_FRAME_HEIGHT=36`，`window-chrome.ts:23`），渲染内拖拽条高度不同。规格宜注明：钳制一律以 `.app-shell` 实测矩形为边界、不硬编码 32，自动适配各模式；「顶部 32px」作为 advanced 模式下的说明性数值保留。

## 五、反证后撤销的一条跨面误报

### X-1（撤销）「主设置 overlay 提到 z30 会压住 guardModeConfirm/projectPicker 等共享 overlay 确认」

滚动面席位抛来一条跨面 Important：主设置 overlay 提到 z30 后，设置打开期间若触发同样复用 `.settings-overlay`（z10）的 guardModeConfirm/confirmDelete/projectPicker 确认，会被压到遮罩下不可命中。经控制器独立反证，不成立、非本规格引入的回归：

- 三个确认（`App.tsx:6051`/`:6078`/`:6118`）在 DOM 里都渲染在 Settings（`App.tsx:6216`）之前，同为 z10。同 z-index 下后渲染者 paints on top，故今天 Settings 已按 DOM 顺序压在它们之上；提到 30 不改变 Settings 与这些确认的相对次序。
- 它们只由 app-body 的 `onClick` 触发（如 `requestGuardMode` 由 guard chip `App.tsx:5760` 点击调用，`:3184-3190`），设置遮罩打开时这些按钮被遮挡且指针阻断，无法新触发；Settings 自身不触发任何其一（`Settings.tsx` 无 guardModeConfirm/confirmDelete/projectPickerOpen 引用）。
- 专用类 `settings-main-overlay` 只抬主设置，确认弹窗仍留 z10；z60 的 toast/team-leave-dialog 不受影响。抬到 30 顺带把目前浮在设置遮罩之上的 `.model-menu`(z20)/`.account-menu`(z16)/`.context-overlay`(z15) 压到设置之下，符合隔离意图，且这些菜单不在设置面板内触发。

属 §2.2 明确排除的「全局治理所有 `.settings-overlay`」范围，最多作一句既有观察，不构成阻断。本条撤销，不计入 P1/P2。

## 六、不在本轮改的范围

以下复核后无需因本次评审改写：三栏最小宽度/列宽计算/持久化/重钳制算法（§2.2）；不全局改共享 `.settings-overlay` 层级、不顺带改造其他业务弹窗（§2.2、X-1）；不新增嵌套滚动 wrapper、不把 `.settings-panel` 改为滚动容器（§5.2）；不持久化面板位置、不用 `-webkit-app-region: drag`、不新增 Electron setPosition/IPC（§2.2、§6.6）；不改 `deepseek-harness/` 全局滚动条文件、不增运行时依赖（§2.2、§5.2）；useModalLayer 的 Escape 归属按注册栈而非 z-index（上游 `useModalLayer.ts:20/64`），改层级不影响键盘归属，Settings 已是 app-shell 最后一个子节点，视觉与键盘一致。

## 七、亮点

层叠诊断是真实现象非纸面推断（`.shell`/`.app-shell` 均不建层叠上下文，z20 分隔条与 z10 overlay 同处根上下文）；「仅抬层级不足、半透明仍透出」判断正确，z30 亦不冗余。transform 偏移而非 left/top、capture 归拖拽区而非内容区、resize「先结束会话再钳制」避免旧起点、显式禁 min>max 抖动、不持久化、专用类避免 `.pane-header` 泄漏、条件挂载使重开复位免费、强制 CDP `elementFromPoint` 真命中而非 jsdom——坐标模型与生命周期主干健全，钳制数学（有效边距 `min(12, max(0, (可用−面板)/2))`）可实现。滚动间距只改共享单节点 `.settings-pane` 是正确选择，覆盖全部现有及未来标签，与 §6 transform 无冲突。补齐 3 条 P1 即可进入实现。
