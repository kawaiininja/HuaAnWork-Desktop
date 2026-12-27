# 思考与工具披露行改版设计（方案二修订版）

- 日期：2026-12-26
- 状态：已按两轮源码评审、Owner 方案二裁定、第三轮规格评审校准（D8–D11）与第四轮规格评审（§7，R4-I1～I9 / R4-M1～M8）修订定稿（待独立自审后进入实施计划）
- 源码基线：`ac8cd9cd7b`（父提交 `120f5c6a794caa4fea2246c2b01b1218a7ed044c`）。此 SHA 锚定**源码状态**；本设计文档自身的修订不改变源码基线，文档修订后须提交并在 §13 记录评审轮次。
- 范围：HuaAnWork 桌面工作台主对话、右栏「进度」、只读历史详情中的思考、普通工具看板与主对话已完成过程组展示
- 交付边界：只改 `dsh-plugin-huaanwork/` 的参数摘要轻量提取、展示投影、组件、样式与对应测试/验收脚本。不改工具执行语义、审批门禁、磁盘会话日志格式，不改 `deepseek-harness/`。

## 1. 已确认决策

| 编号 | 决策 |
| --- | --- |
| D1 | 采用**方案二（一步到位对标 Claude Desktop / ChatGPT / Grok Build / Cursor）**：一次交付「无框幽灵披露行 + 左侧竖线导轨 + 单工具一层扁平化 + 工作区相对路径/文件名优先 + 主对话纯投影层已完成过程组折叠」。 |
| D2 | 折叠行摘要优先：思考露一行去噪纯文本预览；工具露动作词 + 主目标（文件工具突出文件名、弱化相对目录；命令/搜索/网页露命令、模式或 URL）。宿主在 `args` 200 字硬截断前从原始参数提取轻量 `summaryFields`，杜绝长参数 `JSON.parse` 失败退化。 |
| D3 | 进行中直播、结束后收起，并按粒度消除跳动：思考进行中展开直播、结束后收起；**单工具看板（`count === 1`）扁平为单层披露行，默认收起原始参数/结果区（一行已完整直播摘要，点一次直达详情）**；多工具看板（`count >= 2`）运行中展开紧凑子列表、该板无运行中工具后自动收起；主对话连续 ≥ 2 项正常完结的过程行在**回合终结或出现需用户介入卡片后**（D8 方案 A）自动收拢为一条过程组折叠行，旁白不中途触发。各级手动开合始终优先。 |
| D4 | 主对话、右栏「进度」、只读历史详情三处共用同一套披露视觉、冷中性 token 与工具摘要投影。过程组折叠只作用于主对话；右栏「进度」继续逐板展示当前回合工具看板；只读历史详情继续按日志顺序逐条配对展示。 |
| D5 | 保留扁平 `ChatItem[]` 唯一事实来源与现有 `projectToolPanels` step 看板投影，不引入上游 Cordis `ReasoningRow` / `ToolRow` / `DisclosureRow` 槽位组件，不做终端块 / diff / 带行号阅读等按工具类型的富详情。主对话在 `projectToolPanels` 之上叠加纯函数 `groupProcessRows`，不改变 `selectProgressPanelModel` 的输入契约。 |
| D6 | 只读历史详情对 `tool-call` 与 `tool-result` 做只读配对，严格对齐 `synthetic: "interrupted" \| "resultMissing" \| "hidden"`、`result_present` 与 `todo_write` 的过滤与六态诚实语义，绝不把崩溃/取消合成记录渲染为红色失败。 |
| D7 | 沿用冷中性工程台色板（`2026-12-26-cool-neutral-palette-design.md`）：主对话披露行默认透明无卡片外框（hover / focus 浮现柔底圆角条），展开区用左侧竖线导轨缩进；颜色只作状态信号。 |
| D8 | **过程组收拢时机采用方案 A（Owner 裁定，回应评审 I-5）**：连续正常过程行只在**回合终结（`segment.final`）**或**出现需用户介入的卡片（`ask` / `input` / `agent-confirm` / `skill-confirm` / `skill-success`）**后收拢；模型在工具之间输出的旁白（带可见正文的 `assistant`）、`attachment`、`artifact*`、`todo`、`note`、运行卡**均不中途触发收拢**，只断开序列并保持顶层外露。以此彻底消除执行中途的布局跳动与重挂载。 |
| D9 | **思考收尾判定为有意行为变更（Owner 确认，回应评审 I-2）**：§4.3 的统一收尾规则取代现有 `hasAssistantTextAfter` / `thinkingChrome` 契约——工具/待办/审批/子代理等卡片一出现即结束思考，中断改为自动收起。须按 §4.3 迁移清单同步改造旧代码与旧测试，不得当作既有事实。 |
| D10 | **摘要脱敏只剥 URL userinfo（Owner 裁定，回应评审 M-6）**：`web_fetch` / `screenshot` 等 URL 目标去掉 `user:pass@` 凭据段，保留 query / fragment（搜索词与参数常是用户要看的重点）。命令/URL 文本在展开参数区与磁盘日志本就可见，折叠行不构成新暴露边界；不做不可靠的命令行 token 猜测。 |
| D11 | **回合终结信息上行（Owner 裁定，回应评审 I-1）**：`projectToolPanels` 在每条 `ToolPanelRow` 上附带 `userId` 与 `segmentFinal`，`groupProcessRows` 直接读取，不自行重算回合边界。边界判定逻辑单一来源于 `projectToolPanels`，`selectProgressPanelModel` 输入契约不变（兼容 D5）。 |

## 2. 目标与非目标

### 2.1 目标

1. 思考和工具在折叠态即可直接读懂「正在想什么 / 操作哪个文件或命令」，窄栏下优先保住文件名而非 `/Users/...` 绝对路径前缀。
2. 单工具步骤点击**一次**直达参数与结果，消除「外层看板头与内层唯一子行文案相同、要点两次」的套娃交互。
3. 多步复杂回合在**回合终结或出现需用户介入的卡片**后（D8 方案 A），主对话上方的连续正常过程自动收拢为一条干净的过程组摘要行，把主视野还给答案；含失败/中断/未确认/结果未记录的异常项及所有交互卡片保持顶层外露。模型在工具之间的旁白不中途触发收拢，避免执行中途布局跳动。
4. 彻底根治现有 UI 简陋感：重置原生系统灰底凸起 `<button>`，将思考散文从默认等宽 `<pre>` 改回 UI 正文字体 + 左侧竖线导轨，建立紧凑过程区与呼吸答案区的视觉层级。
5. 完整保留现有六态、截断标记、读屏状态迁移播报、跨标签手动开合保留，以及参数/结果纯文本安全展示。

### 2.2 非目标

- 不做简洁 / 标准 / 详细密度设置。
- 不做 `思考了 Xs` 时长展示（当前思考条目无稳定落盘起止时间戳）。
- 不做终端块、语法高亮 diff、带行号代码阅读器等富详情卡片；工具详情展开后仍是纯文本「参数」「结果」。
- 不改审批卡（`ask`）、输入卡（`input`）、待办卡（`todo`）、子代理运行卡（`subagent-run`）、专家团运行卡（`expert-team-run`）、确认/成功卡、结果附件卡（`artifact*` / `attachment`）的位置、状态机和可操作性，且过程组绝不吞并它们。
- 不改带合法 `todos` 的 `todo_write` 走待办卡、`result_present` 走 Artifact 卡而不入普通工具看板的既有边界。
- 不修改 `deepseek-harness/` 子模块；兼容模式继续运行上游默认客户端。

## 3. 架构与数据契约

### 3.1 事实来源不变

主对话继续以扁平 `ChatItem[]` 为唯一事实来源。思考、工具、正文的轮次归属继续由 `roundKey`（governing `step/start` 的日志 `seq`）及 `splitRounds` 决定。

三级手动开合全部记在 `ChatItem` 条目上，切换会话标签后重挂载仍可读取，不另建散落状态表：

- 思考披露行：沿用 `thinking` 与 `assistant`（内联 `<think>`）条目上的 `userToggled?: "expand" | "collapse"`。
- 工具看板：沿用锚点 `tool` 条目上的 `panelToggled?: "expand" | "collapse"`。
- 主对话过程组：新增可选字段 `groupToggled?: "expand" | "collapse"`，记在该过程组首条锚点 `ChatItem` 上（`thinking`、`tool` 与 `assistant` 条目变体及 `ToolPanelItem` 同步声明该可选字段；由纯函数 `withProcessGroupToggle(items, groupAnchorId, next)` 按 `item.id === groupAnchorId` 更新）。
- 多工具看板（`count >= 2`）内部单条工具的参数/结果展开仍为 `ToolPanel` 组件内局部 UI 状态，不要求跨标签持久化；单工具看板（`count === 1`）与看板自身共用 `panelToggled`。

六态语义与优先级不变：`running`（运行中）、`done`（完成）、`failed`（失败）、`interrupted`（已中断）、`unconfirmed`（状态未确认）、`resultMissing`（结果未记录）。看板聚合优先级仍为：`running > failed > interrupted > unconfirmed > resultMissing > done`。

### 3.2 宿主截断前轻量摘要提取（解决 200 字 `args` 截断不可解析问题）

现有实时桥 `bridge.ts`（`startDetail`）与历史视图 `session-view.ts`（`detailRecords` 的 `tool/call`）下发的 `args` 均经过 `formatToolArguments` 单行化并在 `TOOL_LABEL_MAX_CHARS = 200` 处截断追加 `…`。真实 `write`、`edit`、`str_replace_editor` 等调用序列化后普遍超过 200 字，客户端对 `args` 做 `JSON.parse` 会必然失败。

为此新增前后端共用的零依赖、零副作用纯模块 `dsh-plugin-huaanwork/src/client-huaanwork/logic/toolSummary.ts`（与 `commandOutcome.ts` 同级，供 `bridge.ts`、`session-view.ts` 与客户端投影共同导入）。

**打包与类型双编译硬约束**：
- **禁止导入任何 `@deepseek-ai/*` 或 `node:*` 运行时模块**：`vite.client.config.ts` 会将所有 `@deepseek-ai/*` 外部化为客户端 `require(...)`，而 `window.__ModuleLoader__` 仅注册了 11 个 `PLATFORM_MODULES`（不含 `@deepseek-ai/dsh-util-workspace-path` 等纯工具包），误引会在 Electron 渲染器启动加载 `lib/client.js` 时直接崩溃。因此 `relativizeDisplayPath`、`abbreviateHomeDisplayPath`、`splitDisplayPath`（约 25 行纯字符串函数）直接内聚实现在 `toolSummary.ts` 内。
- **同时满足 `tsconfig.json` 与 `tsconfig.client.json`**：因宿主 `bridge.ts` 与 `session-view.ts` 导入该文件，`tsc -p tsconfig.json --noEmit` 会以 `"exactOptionalPropertyTypes": true` 与 `"noUncheckedIndexedAccess": true` 编译 `toolSummary.ts`；构造可选属性对象时必须省略值为 `undefined` 的键，严禁写出 `{ path: maybeUndefined }`。

```ts
export type ToolSummaryFields = {
  /** 文件或目录原始路径（单行化）。超过 1024 字符时**保留尾部 1024 字符**（保住 basename 文件名，回应评审 M-5），避免深目录路径在取文件名前被截掉尾部。 */
  path?: string;
  /** 次要路径或补充上下文（如 glob/grep 的搜索目录、kb_read_chunk 的 docId），最长 200 字符。 */
  secondary?: string;
  /** 非路径主目标（命令、搜索 pattern、URL、query、技能名、分支/引用、提交说明、目标句等），最长 200 字符。 */
  target?: string;
  /** 工具子动作（如 str_replace_editor 的 command: "view" | "create" | "str_replace" | "insert"），最长 64 字符。 */
  subcommand?: string;
  /** 0 基切片序号（kb_read_chunk 的 ordinal，仅非负安全整数写入）。 */
  ordinal?: number;
};
```

数据流规则：

1. **宿主实时与历史提取**：`src/huaanwork-guardrails/bridge.ts` 的 `startDetail(execution)` 与 `session-view.ts` 的 `case 'tool/call'` 在调用 `formatToolArguments` 之前，对非 `RESULT_PRESENT_TOOL` 调用执行 `extractToolSummaryFields(name, rawArguments, command)`，有值时随事件/记录附带可选字段 `summaryFields?: ToolSummaryFields`。`RESULT_PRESENT_TOOL` 继续严格不提取 `args`、`command` 或 `summaryFields`。
2. **类型同步（R4-M5：补全透传点）**：在 `src/huaanwork-guardrails/bridge.ts` 的 `RpcEvent`（`tool/start`）、`rpc-types.ts` 的 `RpcEvent`（`tool/start`）与 `SessionDetailRecord`（`tool-call`）、`sessionChannel.ts` 的 `HistoryRecord` / `HistoryChatItem`、`toolPanel.ts` 的 `ToolPanelCard`、**以及 `App.tsx` 的 `ToolCard` 类型（`tool` 条目的卡）与「实时 `tool/start` 事件 → `ToolCard`」映射、`historyToChatItems`** 同步透传可选 `summaryFields?: ToolSummaryFields`。早到 `tool/start` 缓冲（`App.tsx` 的 `pending.buffered`）整条暂存 `RpcEvent`，`summaryFields` 随事件自动保留，出队映射进 `ToolCard` 时须带上。不修改磁盘 JSONL 日志格式。
3. **客户端无缝兜底**：`toolCallSummary` 优先读取 `summaryFields`；当 `summaryFields` 缺省时（例如只传了 `args` / `command` 的既有单元测试夹具），自动回退调用 `extractToolSummaryFields(name, parseToolArguments(args), command)`。
4. **URL 凭据脱敏（D10，回应评审 M-6 / R4-I7：用解析契约而非字符串正则）**：`extractToolSummaryFields` 提取 `web_fetch` / `screenshot` 的 `url`（及任何 URL 形态的 `target`）时，按以下规则剥除 userinfo：
   - 先尝试 `new URL(raw)`；失败且 `raw` 以 `//` 开头（协议相对）时再试 `new URL(raw, "http://localhost")`；仍失败则**原样保留**（非 URL 字符串不动）。
   - 解析成功且 `url.username` 或 `url.password` 非空时，输出**不含 userinfo** 的 `url.origin + url.pathname + url.search + url.hash`（保留 query / fragment）；username/password 均空时原样保留。**opaque-origin 守卫（自审 R4-I7 边缘）**：若 `url.origin === "null"`（非特殊协议如 `git://user:pass@host/repo`，实测 origin 为字符串 `"null"`），**原样保留**，绝不输出 `null/repo`；`file://user:pass@…` 实测 `new URL` 抛错、走原样保留分支，不受影响。
   - 由此覆盖 `http://user:pass@host`、`http://user@host`（仅用户名）、编码凭据（`%40` 等）、IPv6（`http://user:pass@[::1]/`）、协议相对 `//user:pass@host`。脱敏在宿主提取与客户端兜底两条路径一致生效；悬停 `title` 展示的 URL 同样剥除 userinfo。命令文本与非 URL 目标不做 token 猜测（其在展开参数区与磁盘日志本就可见，折叠行不构成新暴露边界，见 §9）。

### 3.3 展示投影与组件分工

```text
ChatItem[]
  ├─ resolveThinkingContext ──► thinkingPreview + thinkingChrome ──► ThinkingPanel
  │
  └─ projectToolPanels(items, { ..., cwd }) ──► ToolPanelRow[]
        ├─► selectProgressPanelModel(toolRows) ──► 右栏 ProgressPanel（逐板渲染 ToolPanel，不折叠过程组）
        └─► groupProcessRows(toolRows, ...)    ──► 主对话 .chat-log（渲染 ThinkingPanel / ToolPanel / ProcessGroup）

SessionDetailRecord[]
  └─ pairHistoryDetailRecords(records) ──► HistoryDetailPane（ThinkingPanel + 只读工具披露行）
```

| 组件 / 模块 | 使用处 | 职责 |
| --- | --- | --- |
| `logic/toolSummary.ts` | 宿主桥、历史解析、客户端三处界面 | 原始参数字段提取、工作区路径相对化与目录/文件名拆分、单条摘要 `toolCallSummary`、工具类别归属与看板标题 `toolBoardTitle` |
| `logic/thinkingPanel.ts` | 主对话、只读历史详情 | 统一覆盖独立 `thinking` 与 `assistant` 内联 `<think>` 的生命周期判定（`resolveThinkingContext` / `thinkingChrome`）与去噪单行预览 `thinkingPreview` |
| `logic/toolPanel.ts` | 主对话、右栏进度 | 按 step 聚合工具看板、计算单板/多板默认展开态与六态优先级；在每条 `ToolPanelRow` 上附带 `userId` / `segmentFinal`（D11） |
| `logic/processGroup.ts` | 主对话 | 在 `ToolPanelRow[]` 上做纯投影分组 `groupProcessRows`、过程组标题 `processGroupTitle` 与 `withProcessGroupToggle` |
| `logic/historyPairing.ts`（新增，共用核心） | 历史对话流、只读历史详情 | `pairSessionDetailRecords(records) -> PairingResult`（`rows` + `orphanResults`）：`callId` 集合、无 `callId` 计数器（仅 `result_present`）、`goalRound` 边界、`todo_write`（仅 callId 集合）/ `result_present` 处理，供 `historyItemsFromRecords` 与 `pairHistoryDetailRecords` 共同调用（I-4 / R4-I5） |
| `ThinkingPanel.tsx` | 主对话、只读历史详情 | 无框思考披露行：思考图标/直播微脉冲、标题、折叠单行预览、左侧导轨正文、带反馈复制按钮 |
| `ToolPanel.tsx` | 主对话、右栏进度 | `count === 1` 渲染单层扁平披露行（一次点击展开参数/结果）；`count >= 2` 渲染汇总头 + 左侧导轨工具子列表 |
| `ProcessGroup.tsx` | 主对话 | 已完成连续过程组折叠行：汇总思考次数与工具类别计数，展开后沿左侧时间轴缩进渲染原各步 `ThinkingPanel` / `ToolPanel` |
| `HistoryDetailPane.tsx` | 只读历史详情 | 按日志顺序渲染；思考走 `ThinkingPanel`；配对后的 `tool-call` / `tool-result` 走与 `ToolPanel` 单条同构的只读工具披露行 |

样式统一写入 `dsh-plugin-huaanwork/src/client-huaanwork/styles.css`，修改后运行 `corepack yarn workspace dsh-plugin-huaanwork gen:styles` 同步 `styles.generated.ts`。

### 3.4 与既有规格的关系

- `2026-11-01-chat-tool-panel-design.md` 的执行链路、六态定义、32 KiB 截断、参数/结果纯文本安全展示继续有效；其 §5.2 旧标题 `工具 · {状态} · N 项调用` 与 §5.3「说明不拼接参数/路径/命令」由本文 §5 取代。
- `2026-11-09-per-step-tool-board-design.md` 的 step 看板粒度、`roundKey`、`splitRounds` 继续有效；其 R-8 默认展开条件与 R-10 组件标题文案由本文 §4.3、§5.2 与 §6 取代。
- `2026-12-26-cool-neutral-palette-design.md` 的冷中性色板 token 原样沿用，不新增自定义色板。

### 3.5 核心类型与函数签名（回应评审 I-1，D11）

现有 `ToolPanelRow` 的 item 行只带 `index` + `item`，`Segment.final` 是 `projectToolPanels` 内部私有变量，投影结果无从读取回合终结信息。按 D11 让 `projectToolPanels` 把回合身份上行到每条行：

```ts
// toolPanel.ts：两种行都附带回合身份；selectProgressPanelModel 忽略多余字段，输入契约不变。
export type ToolPanelRow<T extends ToolPanelItem> =
  | { kind: "item"; index: number; item: Exclude<T, { kind: "tool" }>; userId?: number; segmentFinal: boolean }
  | { kind: "panel"; id: number; panel: ToolPanelView; userId?: number; segmentFinal: boolean };
```

`userId` 取所属 `Segment.userId`（无已启动用户消息时为 `undefined`），`segmentFinal` 取所属 `Segment.final`。边界判定（`isUnstartedUserItem` 排除排队/抛错/未启动消息）仍单一来源于 `projectToolPanels`，`groupProcessRows` 不重算。

```ts
// thinkingPanel.ts：统一收尾判定。必须扫**原始 items**，不能扫 contentView——
// §4.3 条件 6 的触发项里 subagent-run / expert-team-run 在 contentView 被剔除、
// agent-confirm / skill-confirm / skill-success 被映射成空 note，扫 contentView 会永远看不见它们。
export function resolveThinkingContext(input: {
  items: readonly ChatItem[];          // 原始条目数组，非 contentView
  index: number;                        // 当前思考条目（thinking 或 assistant）在 items 中的下标
  turnFinalByUserId?: Readonly<Record<number, boolean>>;
  turnFinalWithoutUser?: boolean;
  connectionLost: boolean;
  historical?: boolean;
}): { live: boolean; interrupted: boolean; preview: string };

// processGroup.ts：过程组内行 = 真实投影行 + 末步吸收的虚拟思考行（R4-I3）。
export type ProcessGroupRow =
  | ToolPanelRow<ChatItem>
  | { kind: "virtual-thinking"; assistantId: number; thought: string;
      userToggled?: "expand" | "collapse" };

// 主对话渲染行。item 行保留 index（R4-I2），供 thinkingBefore(items, index) 取原生 reasoning。
export type MainChatRow =
  | { kind: "item"; index: number; item: ChatItem; suppressInlineThinking?: boolean }
  | { kind: "panel"; panel: ToolPanelView }
  | { kind: "process-group"; groupAnchorId: number; run: ProcessGroupRow[];
      expanded: boolean; title: string; thinkingCount: number; panelCount: number; totalTools: number };

// context 必须足以重算思考 live（R4-I1）：分组函数对每个思考/内联 think 行调用
// resolveThinkingContext({ items, index: row.index, ... })，不能只凭 connectionLost 与 segmentFinal 猜测。
export function groupProcessRows(
  toolRows: readonly ToolPanelRow<ChatItem>[],
  context: {
    items: readonly ChatItem[];
    turnFinalByUserId?: Readonly<Record<number, boolean>>;
    turnFinalWithoutUser?: boolean;
    connectionLost: boolean;
  },
): MainChatRow[];
```

`resolveThinkingContext` 的 `live` 判定即 §4.3 六条件；`preview` 即 §4.2 `thinkingPreview`。`groupProcessRows` 的归并/阻断/收拢规则见 §6，`suppressInlineThinking` 见 §6.2 末步吸收。`withProcessGroupToggle(items, groupAnchorId, next)` 按 `item.id === groupAnchorId` 写 `groupToggled`（§3.1）。

**governing-user 绑定（R4-I4）**：`resolveThinkingContext` 与 `groupProcessRows` 判定条件 4「所属用户回合已终结」时，从当前 `index` 向前找**最近的已启动 `user` 条目**（跳过 `isUnstartedUserItem`：带 `queueItemId` 排队中、`sendRejected` 本次已抛错、`notStarted` 宿主未启动的消息），取该 `user.id` 查 `turnFinalByUserId[user.id]`；找不到任何已启动 user 时用 `turnFinalWithoutUser`。此查找与 `projectToolPanels` 的切段规则（`toolPanel.ts` 的 `Segment` 构造、`currentTurnStart`）完全一致，**不得误用当前标签最新回合的终结标志**去判更早回合。`segmentFinal === true` 等价于该回合内所有思考的条件 4 成立。

**思考 live 的来源（R4-I1）**：`groupProcessRows` 判定 §6.2 思考行可归并时，对 `row.kind === "item"` 且 `item.kind` 为 `thinking`/`assistant`（内联 think）的行，用 `resolveThinkingContext({ items: context.items, index: row.index, turnFinalByUserId, turnFinalWithoutUser, connectionLost, historical: item.historical })` 重算 `live`，不另行猜测。`ToolPanelRow` 的 item 行带 `index`（D11），即原始 `items` 下标，可直接喂给 `resolveThinkingContext` 与 `thinkingBefore`。

## 4. 思考披露行（`ThinkingPanel`）

### 4.1 结构

一行无框披露头（`<button type="button" class="thinking-disclosure">`），从左到右：

1. 思考图标（14–16px 内联 SVG，`currentColor`；当 `live === true` 时附加柔和呼吸脉冲，`prefers-reduced-motion: reduce` 下静止）
2. 标题词 `思考`（不换行）
3. 状态标签：仅在 `interrupted === true` 时显示 `已中断`
4. 折叠态预览（仅 `!expanded` 且预览非空时显示：细分隔点 `·` + 单行省略的纯文本预览）
5. 右侧 chevron（14px 内联 SVG，展开时旋转 90°，折叠态默认轻淡、hover 加深）

展开后，披露头下方渲染带左侧竖线导轨的展开容器（`id={bodyId}`，使用 React `useId()` 生成唯一 DOM id；收起时不挂载该节点，且 `<button>` 在收起时不挂 `aria-controls`）：

- 展开区顶部右侧提供轻量幽灵按钮 `复制`；写入剪贴板成功后按钮文案切换为 `已复制` 持续 `1500ms`（组件卸载时清理定时器），剪贴板不可用或拒绝时保持静默。折叠态不渲染复制按钮。
- 思考正文使用 UI 无衬线字体（`font-family: var(--font-ui)`，禁止回退浏览器默认等宽 `<pre>` 字体），`white-space: pre-wrap`，`overflow-wrap: anywhere`。
- 不再渲染 `思考 · 进行中`、`思考 · 已生成` 文案。

### 4.2 单行去噪预览（`thinkingPreview(thought, live)`）

- 按 `/\r?\n/` 切行，对每行做轻量纯文本去噪（不解析或渲染 HTML/Markdown）：
  1. 去掉首尾空白；
  2. 去掉行首 Markdown 块级前缀（`/^(?:#{1,6}\s+|[-*+]\s+|>\s+)/`）；
  3. 去掉成对或残缺的粗体/行内代码装饰符（`**`、`__`、`` ` ``），再次 `trim()`；
  4. 丢弃空行。
- 没有非空去噪行时返回 `""`。**`shouldRenderThinking` 谓词保持现状 `thought.trim().length > 0`（R4-M6：不改成按预览判空）**——只含 Markdown 装饰符的思考（如 `**`、`#`）仍渲染面板，折叠态预览为空串即可，避免把「仍渲染」悄悄改成「不渲染」的行为变更。
- **`live === false`（已结束）**：取**第一条**非空去噪行。
- **`live === true`（仍在直播，用户手动收起时可见）**：为消除逐 token 输出时的 1 字符高频跳变，若原文按同一 splitter `/\r?\n/` 切出多行（R4-M7：直播规则与切行共用同一 splitter，不另判裸 `\n`），取**最后一个换行符之前的最后一条非空去噪行**（最近完成行）；若首个换行尚未到来或换行前无非空去噪行，则取当前第一条非空去噪行。
- 单行 CSS `text-overflow: ellipsis` 截断，上限 200 字符。

### 4.3 统一生命周期与默认展开（覆盖独立 `thinking` 与内联 `<think>`）

> **有意行为变更（D9，Owner 已确认，回应评审 I-2）**：本套收尾判定**取代**现有契约，不是既有事实。现有实现里：`contentItems` 把确认卡映射成空 note、剔除运行卡，注释明言「不结束思考」；`hasAssistantTextAfter` 只认后续可见 assistant 正文与 `artifact`/`artifact-error`，工具/待办/审批/子代理卡出现时思考仍展开；内联 `<think>` 只看自身 `answerReady`；`thinkingChrome` 的 `interrupted` 只改标题、**不自动收起**。新规则改为：这些卡片一出现即结束思考、中断自动收起。迁移清单见本节末。

`App.tsx` 中独立 `item.kind === "thinking"` 与 `item.kind === "assistant"`（当 `reasoning` 为空且 `resolveThinking` 从 `item.text` 拆出非空 `<think>` 块时）**共用同一套收尾判定**（`resolveThinkingContext`，§3.5）。`historyToChatItems` 回填历史会话时，`thinking` 与 `assistant` 条目统一标记 `historical: true`。

**扫描基准（回应评审 I-1）**：条件 6 的「后续条目」判定基于**原始 `items`**，不是 `contentView`。因为新增触发项 `subagent-run` / `expert-team-run` 在 `contentView` 中被剔除、`agent-confirm` / `skill-confirm` / `skill-success` 被映射成空 `note`，扫 `contentView` 会永远看不见这些触发项。`resolveThinkingContext` 因此直接消费 `items`（§3.5 签名）。

对任意思考块，若满足以下任一条件，则该段思考已结束（`live = false`）：

1. `historical === true`（历史恢复标签，或只读历史详情页）；
2. `interrupted === true`；
3. `connectionLost === true`（`sidecarDead === true`）；
4. 所属用户回合已终结（`turnFinal === true`，含后面已出现新的已启动 `user` 消息导致 `segment.final === true`）；
5. 若该思考来自 `assistant` 内联 `<think>`，且该条 `assistant` 自身已拆出非空可见正文（`visible.trim().length > 0`）；
6. 在同一用户回合内、该条目下标之后，已出现以下任一后续条目：
   - 可见助手正文（`assistant` 经 `resolveThinking` 过滤后 `visible.trim().length > 0`，或由结果附件映射的 `attachment`）；
   - 结果页卡片（`artifact`、`artifact-error`；尾部分组 `artifact-group` 与占位 `artifact-loading` 除外）；
   - 任意工具或执行交互卡片：`tool`、`todo`、`ask`、`input`、`subagent-run`、`expert-team-run`、`agent-confirm`、`skill-confirm`、`skill-success`；
   - 后续轮次（`roundKey !== undefined && item.roundKey !== current.roundKey`）的 `thinking` 或 `assistant`。

不满足上述任何一条时，`live = true`。

默认展开规则：

- `userToggled === "expand"` → `expanded = true`
- `userToggled === "collapse"` → `expanded = false`
- `userToggled === null` → `expanded = live`（直播中默认展开，一旦 `live` 变为 `false` 自动收起）

`userToggled` 仅改变 `expanded`，不伪造 `live`（用户在直播中途手动收起时，`expanded = false` 但 `live = true`，预览与图标微脉冲仍按直播态工作）。

**迁移清单（D9，回应评审 I-2；§10.1 须补对应旧测试迁移项）**：

- `logic/thinkingPanel.ts`：`hasAssistantTextAfter` 退役（由 `resolveThinkingContext` 取代）；`thinkingChrome` 入参改为消费 `resolveThinkingContext` 的 `live`/`interrupted`，移除 `思考 · 已生成` / `思考 · 进行中` 标题文案（§4.1），`interrupted` 改为参与默认收起。
- `App.tsx`：`contentItems` 上方「不结束思考」注释更新为新契约；`contentView` / `contentIndexById` 仍供回合核对（`turnChecks`）使用，但思考收尾改调 `resolveThinkingContext({ items, index, ... })`；`ChatRow` 的 `hasAssistantText` prop 改为 `live`（由 `resolveThinkingContext` 给出），`reasoning` 仍由 `thinkingBefore(items, row.index)` 取——`MainChatRow` item 行保留 `index`（R4-I2，§3.5），迁移后 `ChatRow` props 为 `{ item, index, reasoning, live, suppressInlineThinking, ... }`，内联 think 渲染受 `suppressInlineThinking` 抑制。
- `App.tsx` `historyToChatItems`（R4-M3）：当前只给 `thinking` 打 `historical: true`，`assistant` 没有该字段；须给 `assistant` 补 `historical: true`，使恢复标签的内联 think 与独立 thinking 一致按历史态收尾。只读历史详情页（`HistoryDetailPane`）直接以 `historical` prop 传入 `ThinkingPanel`，不依赖条目字段。
- `ThinkingPanel.tsx`：props 由 `hasAssistantText` 改为 `live`（或等价收尾上下文），复制按钮改为展开态渲染 + `已复制` 反馈（§4.1）。
- 旧测试：`thinkingPanel.spec.ts` 中基于 `hasAssistantTextAfter` / 旧 `thinkingChrome` 标题与展开断言的用例须迁移到新契约；`ToolPanelComponent.spec.ts` 等涉及思考收尾的夹具同步更新。

### 4.4 直播跟随滚动（内外层协同不抢滚动条）

1. **内层 `.thinking-body`**：当 `live && expanded` 时，维护用户粘底状态（初始粘底；`onScroll` 检测 `scrollHeight - scrollTop - clientHeight <= 24` 为粘底，大于 24px 视为用户上滚阅读并暂停自动滚底，滚回 24px 内恢复）。粘底期间新增思考文本时直接设置 `bodyEl.scrollTop = bodyEl.scrollHeight`，**禁止调用 `scrollIntoView`**，避免带动父容器跳动。
2. **外层 `.chat-log`（`App.tsx`，回应评审 I-3）**：修正现有每次 `items` 变更都无条件调用 `chatEndRef.current?.scrollIntoView`（effect 依赖 `[items, activeTab]`）的抢夺行为，改为与内层一致的「`onScroll` 维护粘底 ref + 仅内容增长触发跟随」：
   - **粘底状态用 `onScroll` 维护的 `pinnedToBottom` ref**，不在渲染后的 effect 里重算距底。原因：effect 在内容已变高后执行，单次追加超过 48px（展开一段思考、出现一张卡片）会把「原本粘底」误判成「用户上滚」而漏跟随。`onScroll` 里按 `scrollHeight - scrollTop - clientHeight <= 48` 更新 ref，用户上滚阅读时置 false，滚回阈值内置 true。
   - **跟随滚动只由「内容增长」触发，信号有唯一定义（R4-I8）**：维护一个单调递增的**转录内容修订计数 `contentRevision`**，由改写转录内容的事件 reducer 递增——新条目追加（user/assistant/thinking/tool/卡片/附件/artifact）、思考或正文 token 流式追加（`applyReasoning` / token）、工具结果文本写入或替换（`tool/end` 的 output）。**明确排除**：`withThinkingToggle` / `withToolPanelToggle` / `withProcessGroupToggle` 等纯开合变更、过程组收拢（纯投影、不改 `items`）、以及不改转录文本的纯状态更新。effect 依赖 `contentRevision`（**不依赖 `items` 引用**），仅当 `contentRevision` 递增且 `pinnedToBottom === true` 时滚到底。由此开合旧思考/看板/过程组不跳底，单次 >48px 的卡片插入/展开仍跟随。该计数给滚动测试唯一 oracle（§10.1）。
   - **切换标签页或用户主动发送新消息**时无条件滚到底（并重置 `pinnedToBottom = true`）。
   - **过程组自动收拢使 `scrollHeight` 骤减时不抢滚动位置**：收拢不递增内容增长信号、不强制滚动；粘底用户由浏览器滚动锚定与 `pinnedToBottom` ref 自然贴住新底部，已上滚阅读的用户保持原位，不被拽走。

## 5. 工具披露与看板（`ToolPanel`）

### 5.1 单工具扁平化与多工具双层结构

每个产生普通 `tool` 条目的 step 仍由 `projectToolPanels` 投影为一个 `ToolPanelView`，但按 `panel.count` 采用自适应层级：

#### A. 单工具看板（`panel.count === 1`）：一层扁平披露行
绝大多数单步只调 1 个工具。此时消除「看板头 + 唯一子行」双层重复：

- 根节点：`<section class="tool-panel tool-panel-single tool-panel-{status}" data-anchor-id={anchorId} data-tool-count="1">`
- 唯一披露头按钮（`class="tool-panel-title"`，`aria-expanded={panel.expanded}`，`aria-controls={panel.expanded ? bodyId : undefined}`），从左到右：
  1. 状态点（`running` 呼吸靛蓝点、`done` 柔和完成点/勾、`failed` 错误红点、其余三态次要灰点）
  2. 异常状态前缀徽标：仅当 `status` 为 `failed` / `interrupted` / `unconfirmed` / `resultMissing` 时前置显示对应状态词（`running` 与 `done` 不贴冗余文字标签，保持行面干净，且使按钮 DOM 文本顺序与 §5.4 `panel.title` 的 `{状态词} · {摘要}` 严格一致）
  3. 结构化单条摘要（见 §5.3：动作词 + 主目标 + 次要上下文）
  4. 截断尾标：当 `tool.truncated === true` 时显示 `已截断` 胶囊
  5. 右侧 chevron
- 展开体（点击一次披露头即切换 `onToggle(panel.anchorId, ...)`）：直接挂载 `<div class="tool-panel-body" id={bodyId}>`，内部放置 `<div class="tool-panel-entry" data-tool-name={tool.name} data-call-id={tool.callId} data-round-key={tool.roundKey}>` 并**直接展示 `.tool-panel-detail`（参数 + 结果）**，不再渲染第二层 `.tool-panel-entry-title` 按钮。

#### B. 多工具看板（`panel.count >= 2`）：汇总头 + 左侧导轨子列表
同一步并发或连续调用多个工具时：

- 根节点：`<section class="tool-panel tool-panel-multi tool-panel-{status}" data-anchor-id={anchorId} data-tool-count={panel.count}>`
- 看板头按钮（`class="tool-panel-title"`）：`[状态点] [看板汇总标题（§5.4）] [右侧 chevron]`
- 展开体（`<div class="tool-panel-body" id={bodyId}>`）：左侧带竖线导轨的工具列表。每条 `.tool-panel-entry` 带属性 `data-tool-name={tool.name}`、`data-call-id={tool.callId}`、`data-round-key={tool.roundKey}`，其子披露头 `<button class="tool-panel-entry-title">` 从左到右展示：
  1. 该条状态点
  2. 结构化单条摘要（§5.3）
  3. 单条状态词：`运行中` / `完成` / `失败` / `已中断` / `状态未确认` / `结果未记录`
  4. `tool.truncated === true` 时附加 `已截断`
  5. 右侧 chevron
- 点击单条展开 `.tool-panel-detail`。

#### C. 参数与结果详情区（单条/多条共用）
- 参数小标题写作 `参数 · {tool.name}`（次要字色标明底层原始工具名，列表主行不再裸露 `<code>{tool.name}</code>`），内容为 `tool.args?.trim() ? tool.args : "未记录参数"`。
- 结果小标题 `结果`，空态与状态文案严格沿用既有契约：`等待执行结果`、`无输出`、`历史记录未保存结果`、已中断/状态未确认无输出时显示对应状态词。所有参数与结果一律按纯文本 `<pre>` 渲染，不解析 HTML / Markdown。

### 5.2 默认展开规则

先按既有规则结算每条工具的 `ToolEntryStatus`，再按看板粒度决定无手动选择（`panelToggled === null`）时的默认 `expanded`：

| 看板形态 | 条件 | 默认 `expanded` | 说明 |
| --- | --- | --- | --- |
| **单工具看板（`count === 1`）** | 任意状态（运行中 / 已完成 / 失败 / 历史等） | **收起（`false`）** | 单行头部已完整展示实时摘要与状态；默认不自动撑开原始 JSON 参数框，消除每步 200ms 闪开闪合的布局抖动 |
| **多工具看板（`count >= 2`）** | 历史恢复，或该板已无 `running` 工具 | **收起（`false`）** | 该步工具全部结束后立即收拢为类别汇总行，不等后续可见正文 |
| **多工具看板（`count >= 2`）** | 非历史恢复，且该板仍有至少 1 条 `running` 工具 | **展开（`true`）** | 实时露出紧凑子列表，便于观察并发/多条工具逐项完成 |

手动 `panelToggled`（`"expand"` / `"collapse"`）始终优先于上表。右栏「进度」复用同一 `ToolPanelView.expanded` 与同一 `onToggle` 回调。

**同一步 `count` 从 1 变 2 的运行中切换（回应评审 M-7）**：同一 step 追加第二个工具时，看板从单层扁平态切到双层态。`panelToggled` 记在锚点条目上、跨形态保留：若用户已手动展开单条（`panelToggled === "expand"`），切到多条后看板仍展开；但单条态「直接展示参数/结果」等价于看板级展开，切到多条后**具体某条工具的参数/结果展开是子项局部状态**（§3.1），从收起开始，不继承单条态的直达详情。无手动选择时按上表：多条且有运行中工具默认展开子列表。§10.1 须补一条 `count` 1→2 切换测试。

### 5.3 单条摘要与路径相对化（`toolCallSummary`）

在 `toolSummary.ts` 内置零依赖纯字符串路径助手（语义对齐上游 `workspace-path`，兼容 POSIX `/` 与 Windows `\` 及盘符/UNC，不引入 `@deepseek-ai/*` 外部依赖）：

1. **路径拆分规则（文件类工具）**：
   - 输入原始路径 `rawPath`（去换行、trim 后非空）：先对当前会话工作区 `cwd` 执行 `relativizeDisplayPath(rawPath, cwd)`（若提供了 POSIX `home` 再执行 `abbreviateHomeDisplayPath`），得到展示路径 `displayPath`。
   - **相对化规则钉死（R4-M2）**：`relativizeDisplayPath` 仅当 `rawPath` 与 `cwd` 同为绝对路径且 `rawPath` 以 `cwd + 分隔符` 为前缀（或等于 `cwd`）时剥离该前缀，否则**原样返回绝对路径**（工作区外路径不强行相对化）。前缀比较按 POSIX 大小写敏感；分隔符兼容 `/` 与 `\`，但**不混用**——以 `cwd` 自身使用的分隔符为准剥离，避免跨平台文件名漂移。`splitDisplayPath` 取最后一个分隔符之后为 `name`、之前为 `directory`；`rawPath` 以分隔符结尾（目录）时 `name` 为空、`primary` 回退 `displayPath`，**此时 `secondary` 省略**（primary 已含完整展示路径，避免「读取 src/ · src」式目录冗余——计划聚焦复审 新-I1 校准）。Windows 本波不作为关闭条件，但上述规则保证文件名展示不漂移。
   - 调用 `splitDisplayPath(displayPath)` 拆出 `{ directory, name }`，去掉 `directory` 末尾分隔符 `/` 或 `\` 得到 `dir`。
   - `primary = name || displayPath`（主色等宽/半等宽强调，CSS `flex: 0 1 auto; min-width: 0; max-width: 65%; overflow: hidden; text-overflow: ellipsis`），`secondary = dir || undefined`（辅助字色，`flex: 0 100 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis`），悬停 `title = rawPath`（保留完整原始路径供核查）。目录按 `100:1` 权重优先大幅退让省略；当极端窄栏或长动词叠加状态词/徽标使剩余宽度不足以容纳文件名时，允许 `primary` 收缩并显示省略号，避免被外层 `overflow: hidden` 硬裁切。
   - 纯文本拼装 `text`（供单条 `panel.title`、多工具运行中看板标题与测试断言共用）：有 `secondary` 时为 `{verb} {primary} · {secondary}`，无 `secondary` 时为 `{verb} {primary}`。
2. **工作区 `cwd` 与 `home` 来源（R4-I6：复用现有查找，不虚构状态表）**：
   - 主对话与右栏进度：复用既有 `lookupSessionCwd(sessionId, sessions, sessionCwdRef)`（`outcomeCheck.ts`）——先查 `sessions` 列表匹配项的 `cwd`，再查 `session.new` 铸造时由 `rememberMinted` 写入的 `sessionCwdRef`（**ref，非响应式 state**）；仍无则回退当前绑定项目的 `project.root` 或当前 `workspaceRoot`；都无时传 `undefined`（仍执行 `splitDisplayPath` 拆出文件名与父目录）。**`session.send` 的应答 `SessionSendResult` 不含 `cwd`，不写 cwd**；cwd 只来自 `session.new` 铸造与列表刷新。若要求铸造后摘要立刻从绝对路径变相对路径，再把 minted map 提升为响应式 state（本波默认复用 ref，列表刷新后自然更新）。
   - 只读历史详情：直接传入 `SessionLogView.cwd`。
   - **`home` 本波缺省（回应评审 M-4）**：数据流不下发 `home`，`abbreviateHomeDisplayPath` 仅在调用方显式提供 POSIX `home` 时才执行，本波三处界面均传 `undefined`，即**不做 `~` 缩写**。函数保留供后续接入宿主 `os.homedir()`；Windows 无 `~` 语义，届时也不缩写。
3. **闭合工具摘要映射表**（单行压平空白，总长上限 `TOOL_LABEL_MAX_CHARS = 200`，超出截断加 `…`）：

| 工具名 | 类别归属（供 §5.4 计数） | 提取字段优先级 | 结构化摘要（`text` 形态） |
| --- | --- | --- | --- |
| `read`、`read_file` | 读取文件 | `file_path` → `path` → `file` | 路径拆分：`读取 {文件名}`（带目录 `· {相对目录}`）；缺路径回退 `读取文件 · {工具名}` |
| `str_replace_editor`（`command === "view"`） | **读取文件** | `path` → `file_path` + `command` | 路径拆分：`读取 {文件名}`（带目录 `· {相对目录}`）；缺路径回退 `读取文件 · str_replace_editor` |
| `edit`、`write`、`str_replace_editor`（非 `"view"`） | 修改文件 | `file_path` → `path` → `file` | 路径拆分：`修改 {文件名}`（带目录 `· {相对目录}`）；缺路径回退 `修改文件 · {工具名}` |
| `glob`、`grep` | 搜索 | `pattern` → `query`；可选 `path` | `搜索 {pattern}`（若有 `path`，`secondary` 取 `relativizeDisplayPath(path, cwd)`，即 `搜索 {pattern} · {相对路径}`）；缺 `pattern` 回退 `搜索内容 · {工具名}` |
| `bash`、`pwsh` | 运行命令 | 顶层 `command` → 参数 `command` → `cmd` | `运行 {command}`（`primary` 等宽字体）；缺字段回退 `运行命令 · {工具名}` |
| `web_fetch` | 网页与媒体 | `url` | `读取网页 {url}`；缺 `url` 回退 `读取网页 · web_fetch` |
| `screenshot` | 网页与媒体 | `url` | `获取截图 {url}`；缺 `url` 回退 `获取截图 · screenshot` |
| `kb_search` | 知识库 | `query` | `检索知识库 {query}`；缺 `query` 回退 `检索知识库` |
| `kb_list_docs` | 知识库 | 可选 `query` | 有 `query` 时 `列出知识库文档 {query}`，否则 `列出知识库文档` |
| `kb_read_chunk` | 知识库 | `ordinal`、`docId` | 同时有非负整数 `ordinal` 与 `docId` 时 `读取知识切片 第 {ordinal + 1} 片 · {docId}`；仅有 `docId` 时 `读取知识切片 {docId}`；否则 `读取知识库切片` |
| `kb_read_wiki` | 知识库 | 可选 `path` | 有非空 `path` 时 `读取知识视图 {path}`，否则 `读取知识视图` |
| `git_status` | Git 操作 | 无参 | `查看 Git 状态` |
| `git_diff` | Git 操作 | 可选 `path` | 有 `path` 时走路径拆分 `查看 Git 差异 {文件名}`（`· {相对目录}`），否则 `查看 Git 差异` |
| `git_branch` | Git 操作 | 可选 `name` | 有 `name` 时 `创建 Git 分支 {name}`，否则 `列出 Git 分支` |
| `git_checkout` | Git 操作 | `ref` | 有 `ref` 时 `切换 Git 引用 {ref}`，否则 `切换 Git 引用 · git_checkout` |
| `git_commit` | Git 操作 | `message` | 有 `message` 时 `提交 Git 变更 {message}`，否则 `提交 Git 变更 · git_commit` |
| `git_push` | Git 操作 | 可选 `remote`、`branch` | 有其一时 `推送 Git 分支 {[remote, branch].filter(Boolean).join(" ")}`，否则 `推送 Git 分支` |
| `skill` | 其他 | `name` → `skill` | 有值时 `执行技能 {name}`，否则 `执行技能` |
| `subagent` | 其他 | 可选 `agent` → `description` | 有值时 `调用子代理 {target}`，否则 `调用子代理` |
| `expert_team_dispatch` | 其他 | 可选 `task` → `objective` | 有值时 `派发专家团 {target}`，否则 `派发专家团任务` |
| `call_host_tool` | 其他 | `name` → `tool` | 有值时 `调用宿主工具 {name}`，否则 `调用宿主工具` |
| `propose_plan` | 其他 | `objective` | 有值时 `拟定计划 {objective}`，否则 `拟定计划` |
| `exit_plan_mode` | 其他 | 无参 | `提交计划评审` |
| `request_input` | 其他 | `question` | 有值时 `请求补充信息 {question}`，否则 `请求补充信息` |
| `get_goal` / `create_goal` / `update_goal` | 其他 | 可选 `goal` → `title` | `查询目标` / `创建目标` / `更新目标`（有目标短句时附后） |
| `todo_write`（缺合法 `todos` 落入普通工具时） | 其他 | 无 | `更新待办` |
| `agent_propose` / `agent_commit` / `agent_http` / `agent_skill_run` / `skill_propose` / `skill_commit` | 其他 | 可选 `slug` / `name` / `url` | 对应无「正在」前缀中文动宾短语（如 `起草智能体 {slug}`、`保存技能 {name}`、`请求智能体接口 {url}`） |
| `mcp__<server>__<tool>`（合法双下划线三段） | 其他 | 无 | `调用 {server} · {tool}` |
| 未识别工具 | 其他 | 无 | `执行工具 · {工具名}` |

所有回退文案一律**不带「正在」前缀**，消除已结束/历史记录行上出现「`正在读取文件 · read` + `完成`」的语义冲突。`toolDescription(name)` 既有导出保持兼容，若其他模块（如状态栏 `turnStatus`）仍需进行态短语不受影响。

**未映射工具走兜底，清单以 HuaAnWork 实际暴露面为准（回应评审 M-8 / R4-M1，撤回上一轮不准的「随包发货」清单）**：工具是否出现由 `profile.ts` 的 bundle 禁用清单 + `present-as.ts` 的 `ALLOWED_TOOLS` 守卫共同决定，**不能按上游 bundle 依赖臆断**。核实结论：
- 评审原举的 `browser-use` / `computer-use` 不在默认 web profile 的 bundle 内（experimental MCP，需显式安装），`document/office-to-pdf` 是宿主 LibreOffice 转换服务、**不是模型工具**，三者正常会话不出现。
- 上一轮修订误列为「随包发货」的 `job_output` / `job_list` / `job_kill`、`schedule_*`、`interrupt_agent` / `list_agents` / `send_message` **在 HuaAnWork 实际不暴露**：`jobs` / `tool-jobs` 被 `profile.ts` 禁用（`disabled: true`），`list-agents` 保持关闭，默认 `ALLOWED_TOOLS` 不含 `send_message` / `list_agents`，`schedule_*` 不在默认 allow。这些名字**不需要**补映射。
- 本映射表已覆盖默认 `ALLOWED_TOOLS` 主面（read/edit/glob/grep/bash/pwsh/skill/todo_write/goal/git_*/web_fetch/screenshot/call_host_tool/propose_plan/request_input/exit_plan_mode 等）。真正可能落入兜底的是表外但可暴露的工具：`mcp__<server>__<tool>`（已给格式化）、包 lane / 系统技能回合经租约附件放行的 `subagent` / `expert_team_dispatch` / `agent_*` / `skill_*`（表内已列）、以及未来新增工具。未识别者**有意**落 `执行工具 · {工具名}`（诚实、安全、不猜参数）。`ask_user_question` / `present` 分别走审批卡与 Artifact 卡边界，不入普通工具看板。后续新增高频工具再按 §11 留白补映射。

**URL 目标脱敏（D10）**：`web_fetch` / `screenshot` 的 `{url}` 展示前剥除 `user:pass@` userinfo 段（§3.2 规则 4），保留 query / fragment。

### 5.4 看板标题与读屏播报（`toolBoardTitle`）

1. **单条看板（`count === 1`）**：`toolBoardTitle` 在单条异常态（`failed` / `interrupted` / `unconfirmed` / `resultMissing`）返回 `{状态词} · {summary.text}`，单条 `running` / `done` 返回 `{summary.text}`。UI 渲染时单条头部拆分为 `[异常状态词徽标] + [结构化摘要]`，避免视觉重复两次状态词。**无障碍名称钉死（R4-M8 修订）**：披露头 `<button>` 的 accessible name 取 `panel.title`（即 `toolBoardTitle` 输出，异常态为 `{状态词} · {摘要}`），通过显式 `aria-label` 设置；因为显式 `aria-label` 会覆盖按钮内部子文本（包括可见 `已截断` 徽标），单工具看板以及只读历史详情的单工具/孤儿结果行在 `truncated === true` 时追加 ` · 已截断` 后缀，确保读屏可听到截断事实。未截断的单条头部与多条看板头直接使用 `aria-label={panel.title}`；可见 `textContent`（徽标 + 摘要，无 `·`）与 `aria-label` 允许不同，读屏以 `aria-label` 为准。
2. **多条看板（`count >= 2`）**：
   - **`status === "running"`（执行中）**：取最近一条 `running` 工具的 `summary.text`，后接进度计数 `（{已结束条数}/{总条数}）`，例如：`读取 App.tsx · src/client-huaanwork（2/4）`。
   - **`status !== "running"`（已结算）**：按固定顺序聚合计数大于 0 的类别，用 `，` 连接：
     1. `读取 N 个文件`
     2. `搜索 N 次`
     3. `修改 N 个文件`
     4. `运行 N 条命令`
     5. `知识库 N 次`
     6. `Git 操作 N 次`
     7. `网页 N 次`（`web_fetch`、`screenshot`）
     8. `其他 N 项`
   - 状态前缀：`done` 无前缀（如 `读取 2 个文件，运行 1 条命令`）；其余异常四态加前缀 `含失败 · {汇总}`、`已中断 · {汇总}`、`状态未确认 · {汇总}`、`结果未记录 · {汇总}`。
3. **读屏播报（`role="status"`）**：只在 `panel.status` 发生迁移时更新播报字符串，使用与路径无关的独立主语映射 `ANNOUNCEMENT_TEXT[panel.status]`（`工具执行中` / `工具已完成` / `工具含失败调用` / `工具已中断` / `工具状态未确认` / `工具结果未记录`），绝不播报文件路径或高频计数变化。

## 6. 主对话纯投影过程组折叠（`ProcessGroup`）

### 6.1 适用边界与不变量

- **仅作用于主对话（`.chat-log`）**：在 `projectToolPanels` 产出 `ToolPanelRow[]` 之后，主对话渲染前调用纯函数 `groupProcessRows(toolRows, context)` 生成 `MainChatRow[]`。
- 右栏 `ProgressPanel` 的 `selectProgressPanelModel` 继续直接消费 `projectToolPanels` 产出的 `toolRows`，不做过程组折叠。
- 绝不跨越已启动的 `user` 消息边界（不同用户回合绝不合并）。

### 6.2 可归并条目与阻断条目

在同一用户回合段（`Segment`）内扫描连续行：

- **可归并的「正常已完结过程行」**（必须同时满足）：
  1. `row.kind === "panel"` 且 `row.panel.status === "done"`（任何 `running` / `failed` / `interrupted` / `unconfirmed` / `resultMissing` 看板均**不可归并**）；或
  2. `row.kind === "item"`，且满足其一（`live` 由 `resolveThinkingContext({ items: context.items, index: row.index, ... })` 重算，见 §3.5「思考 live 的来源」，不凭 `segmentFinal` 猜测）：
     - `item.kind === "thinking"`：`shouldRenderThinking(item.thought) === true`、按 §4.3 判定 `live === false`、且 `item.interrupted !== true`；
     - `item.kind === "assistant"`：**仅含**已完结且未中断的内联 `<think>`、**不含任何可见助手正文**（`shouldRenderThinking(panelThought) && visible.trim().length === 0 && live === false && item.interrupted !== true`）。
- **阻断条目（Breaker）**：凡不符合上述条件的行——包括**带非空可见正文的 `assistant`**、`attachment`、`artifact*`、`ask`、`input`、`todo`、`subagent-run`、`expert-team-run`、`agent-confirm`、`skill-confirm`、`skill-success`、`note`、正在直播的 `thinking`、已中断的 `thinking`、以及运行中或非 `done` 异常态的 `ToolPanel`——全部作为阻断边界，**保持顶层原位渲染，绝不进入 `ProcessGroup`**。
  - **`failed` 看板作为阻断项是有意取舍（回应评审 M-9）**：`bash` / `pwsh` 非零退出码经 `bridge.ts` `toolFailed` + `resultTextFailed` 标为 `failed`（如 grep 无匹配、测试失败、命令报错），这类看板会打断过程组、使其前后分段。这是诚实优先的刻意设计——失败正是用户需要一眼看到的信号，收进折叠组会掩盖失败。本波**不放宽** `failed` 的可归并性；真实开发回合里多数命令成功，失败分段频率可接受。若后续用户反馈失败过碎再评估「仅含已确认失败且用户已展开查看过的看板可归并」等放宽方案（需 Owner 裁定）。
- **末步内联 `<think>` 与原生 `reasoning` 的对称吸收**：若紧跟在非空可归并序列 `run`（`run.length >= 1`）之后的阻断条目是带非空可见正文的 `assistant`，且该 `assistant` 同时拆出了已完结、未中断的内联 `<think>`（同轮无独立 `thinking`），`groupProcessRows` 将该段内联 `<think>` 作为一条 **`{ kind: "virtual-thinking", assistantId, thought, userToggled }` 行（`ProcessGroupRow` 变体，§3.5，R4-I3）** 并入 `run` 尾部（总步数因此 `>= 2`）——**不把原 `assistant` ChatItem 塞进 `run`**（否则答案气泡会进入过程组）。顶层保留的该条 `assistant` 行标记 `suppressInlineThinking: true`（只渲染 `.bubble.assistant` 可见正文，不再在过程组下方多挂一条孤立折叠思考行；内联思考的 `userToggled` 仍绑定原 `assistant.id`）。确保原生 `reasoning` 模型与 `<think>` 标签模型在最终回答上方的折叠形态 100% 一致。
  - **虚拟行 React key（回应评审 M-10，校准为 nit）**：虚拟思考行渲染在 `.process-group-body` 内，顶层 `assistant` 行在外层列表——二者属**不同兄弟作用域，React 不会报重复 key**（评审「避免重复 key」的担忧在 React 层面不成立）。仍规定虚拟行用显式 key `${assistantId}:think`、`data-anchor-id` 同值，便于测试选择器与调试区分；`userToggled` 读写仍按原 `assistant.id`（不加后缀）。

### 6.3 收拢触发时机（消除执行中途跳动）

一段极大连续可归并过程行 `run`（含 §6.2 吸收的末步内联思考，长度记为 `L = run.length`）收拢为 `kind: "process-group"`，当且仅当同时满足：

1. **`L >= 2`**（单条思考或单个工具看板本身已是一行紧凑披露，绝不套娃包第二层外壳）；
2. **该用户回合已终结，或已出现需用户介入的卡片（D8 方案 A，回应评审 I-5）**：即满足以下任一条件：
   - 该用户回合已终结（`row.segmentFinal === true`，包含正常结束、限轮结束与所有历史恢复回合）；或
   - 同一用户回合内、该 `run` 之后的**任意位置**（R4-M4：不要求紧邻，旁白隔开后再出现也算）已出现需用户介入的交互卡片：`ask`、`input`、`agent-confirm`、`skill-confirm`、`skill-success`（这些卡片要求用户操作，回合在此停驻，收拢过程区把视野让给待决卡）。
   - **旁白与被动里程碑均不中途触发收拢**：模型在工具之间输出的旁白（带非空可见正文的 `assistant`）、`attachment`、`artifact` / `artifact-error`、`todo`、`note`（如 `goal/round` 续轮提示、`compaction/done`）、`subagent-run`、`expert-team-run`、以及下一步仍在运行的 `thinking` / `ToolPanel`，**只断开前后序列并保持顶层原位外露，绝不中途折叠前序 `run`**。前序 `run` 一直等到 `segment.final === true` 或上述需用户介入卡片出现时才平滑收拢。以此彻底消除执行中途的布局跳动（方案 A 的核心取舍：长回合生成中过程区保持展开，主视野在回合终结时才一次性收干净）。

### 6.4 默认开合、手动优先与汇总标题

- 锚点：`groupAnchorId` 取 `run[0]` 对应的条目 id（`panel` 取 `panel.anchorId`，`item` 取 `item.id`），手动状态读写该 `ChatItem.groupToggled`。
- 开合优先级：
  1. `anchor.groupToggled === "expand"` → `expanded = true`
  2. `anchor.groupToggled === "collapse"` → `expanded = false`
  3. 组内任一条目曾被用户手动点开（`item.userToggled === "expand"` 或 `panel.panelToggled === "expand"`）→ `expanded = true`（保护用户已打开的面板不被自动吞没）
  4. 默认 → `expanded = false`（收起为一行过程组摘要）
- 过程组标题 `processGroupTitle(run)`：统计组内思考段数 `thinkingCount`、工具看板数 `panelCount` 以及组内所有看板合并后的 `ToolEntryView[]` 类别汇总（复用 §5.4 同一套 8 类顺序计数）。**虚拟行计数（自审补显式）**：`virtual-thinking` 行计入 `thinkingCount`，**不**计入 `panelCount` / `totalTools`（它不是工具看板）；`groupAnchorId` 取 `run[0]`，虚拟行仅尾部并入、不影响锚点。
  - 同时含思考与工具：`思考 {thinkingCount} 次 · {合并类别汇总}`（例：`思考 3 次 · 读取 4 个文件，修改 1 个文件，运行 1 条命令`）
  - 仅含工具看板：`已执行 {panelCount} 步 · {合并类别汇总}`（例：`已执行 3 步 · 读取 2 个文件，搜索 1 次`）
  - 仅含多段思考：`思考 {thinkingCount} 次`
- DOM 与无障碍：`<section class="process-group" data-group-anchor-id={groupAnchorId} data-step-count={run.length} data-tool-count={totalTools}>`，头部 `<button type="button" class="process-group-toggle" aria-expanded={expanded} aria-controls={expanded ? bodyId : undefined}>`；展开时挂载 `<div class="process-group-body" id={bodyId}>`，沿左侧时间轴竖线缩进渲染组内各原有的 `ThinkingPanel` 与 `ToolPanel`；收起时不挂载 `.process-group-body`。
- **收拢重挂载的状态取舍（回应评审 I-5）**：收拢时组内子组件卸载（收起不挂载 body），再次展开时在新父节点下重挂载。因此**多工具子项的参数/结果局部展开状态、内层滚动位置、焦点不跨收拢保留**（§3.1 已规定子项局部状态不持久化）。开合优先级第 3 条只保护「看板级/思考级」手动展开（使过程组默认展开），不恢复子项局部展开。焦点随被卸载元素落到 body，属可接受降级。方案 A 下收拢只在回合终结/待决卡时发生一次（用户此时在读答案或待决卡，而非过程区），把该降级的打扰降到最低；本波不为子项局部状态做跨收拢持久化（避免把局部 UI 状态抬进 `ChatItem` 的范围蔓延）。

## 7. 三处界面的一致性与差异

### 7.1 主对话（`.chat-log`）

- 渲染 `groupProcessRows` 产出的 `MainChatRow[]`：`ThinkingPanel`、`ToolPanel`（单条扁平 / 多条双层）、`ProcessGroup` 及顶层原位交互卡片。
- 连续过程项（`.thinking-panel`、`.tool-panel`、`.process-group`）在主对话流中通过相邻选择器收紧垂直间距（`2px–4px`），而过程区与 `.bubble.assistant` / `.bubble.user` / 交互卡片之间维持 `12px–14px` 呼吸间距。

### 7.2 右栏「进度」（`ProgressPanel`）

- 「当前执行活动」继续消费未分组的当前回合 `ToolPanelView[]`，继续传入 `idPrefix="progress"` 隔离 DOM `id` 与 `aria-controls`。
- 视觉复用同一 `ToolPanel`（单条扁平 / 多条双层）；窄栏下依赖 §5.3 的「目录 `flex: 0 100 auto` 优先省略 + 文件名 `flex: 0 1 auto; max-width: 65%; text-overflow: ellipsis`」在保住短文件名的同时避免极端窄栏硬裁切，绝不撑破右栏宽度。

### 7.3 只读历史详情（`HistoryDetailPane`）

继续按日志顺序渲染，不调用 `projectToolPanels` 或 `groupProcessRows`，由纯函数 `pairHistoryDetailRecords(view.records)` 产出稳定行列表（每行 React `key` 带源记录下标 `${index}:${recordKey}`，彻底消除同毫秒同长度记录碰撞；cwd 是展示关切，由组件传给 `toolCallSummary`，不入核心签名——计划评审 N-1 校正）：

> **共用配对核心（回应评审 I-4 / R4-I5：给签名与中间类型，不靠散文）**：`sessionChannel.ts` 的 `HistoryRecord` 就是 `SessionDetailRecord` 的别名（同一类型）。抽出共用核心：
> ```ts
> // logic/historyPairing.ts
> /** 核心输出的中间行（自审补类型）：按日志顺序，携带源记录下标供两条投影各自取 key/渲染。 */
> export type PairedRow =
>   | { kind: "thinking"; index: number; record: SessionDetailRecord }
>   | { kind: "assistant"; index: number; record: SessionDetailRecord }
>   | { kind: "user"; index: number; record: SessionDetailRecord }
>   | { kind: "note"; index: number; text: string }
>   | { kind: "todo"; index: number; record: SessionDetailRecord }
>   | { kind: "tool"; index: number; call: SessionDetailRecord;
>       status: "done" | "failed" | "interrupted" | "resultMissing";
>       result?: SessionDetailRecord; truncated: boolean }
>   | { kind: "result-present-failure"; index: number; record: SessionDetailRecord };
> export type PairingResult = {
>   /** 按日志顺序的配对/吸收/跳过行：tool-call 配上结果（含 synthetic 三态）、todo 快照、result_present 失败提示。 */
>   rows: PairedRow[];
>   /** 未配上任何 tool-call 的真实孤儿 tool-result（synthetic === undefined），核心保留不丢弃。 */
>   orphanResults: SessionDetailRecord[];
> };
> export function pairSessionDetailRecords(records: readonly SessionDetailRecord[]): PairingResult;
> ```
> `historyItemsFromRecords` 与 `pairHistoryDetailRecords` 共同调用 `pairSessionDetailRecords`，只在输出投影上分叉：**对话流**沿用今日行为——丢弃配不上的**成功**孤儿结果、只为真实**失败**孤儿补 `工具调用失败：…` note；**只读详情页**保留全部真实孤儿结果（§7.3.6）。核心必须把孤儿结果留在 `orphanResults`，不得在核心内丢弃。§10.1 须补共用夹具 parity 测试：同一组记录（含 `synthetic`、无 `callId`、`todo_write`、`result_present`、`goalRound` 续轮、孤儿结果）断言两条链路的核心配对结果一致，且各自投影符合上述分叉。

1. **`thinking`**：渲染 `<ThinkingPanel thought={record.text} historical ... />`，默认收起，点击可展开全文与复制。
2. **`assistant`**：若含内联 `<think>` 且同轮无前序独立 `thinking` 记录，同样用 `resolveThinking` 拆出 `ThinkingPanel`（`historical=true`）+ 可见正文，与主对话行为一致。
3. **`result_present`（`RESULT_PRESENT_TOOL`）**：对齐 `sessionChannel.ts` `historyItemsFromRecords`——`tool-call` 不渲染；配对的 `tool-result`（含按 `callId` 集合与无 `callId` 计数器双路跟踪）仅在 `isError === true && synthetic === undefined` 时渲染紧凑提示 `结果页提交失败`（与既有 `RESULT_PRESENT_FAILURE_NOTE` 文案一致），成功或合成记录静默跳过。
4. **`todo_write`（R4-I5：纠正上一轮「双路吸收」误述，保持今日行为）**：对齐 `historyItemsFromRecords` 现实现——`tool-call` 在 `Array.isArray(record.todos)` 时渲染只读待办快照行（否则渲染 `历史待办无法解析` 提示）。结果吸收**只走 `callId` 集合**：仅当 `record.callId !== undefined` 时记入 `todoCallIds`，后续同 `callId` 的 `tool-result` 被吸收跳过。**无 `callId` 的 `todo_write` 不记任何计数器**（无 `callId` 计数器只用于 `result_present`，见第 3 条），其后续无 `callId` 结果按第 5 条普通配对规则处理——这是今日既有行为，本波**不改**；若要给无 `callId` 待办补计数器属有意变更，需另作 Owner 裁定（见评审稿 §7.5）。parity 测试按当前 `historyItemsFromRecords` 行为断言，新核心不得擅自给待办补计数器。
5. **普通 `tool-call` 与后续 `tool-result` 配对**：严格对齐 `sessionChannel.ts` `historyItemsFromRecords` 的配对范围——有 `callId` 时匹配前序最早未配对的同 `callId` 普通 `tool-call`（不被携带 `goalRound` 的自动续轮 `user` 记录阻断）；无 `callId` 时仅在当前真实用户回合内（即最近一条 `record.kind === "user" && record.goalRound === undefined` 之后）匹配最早仍开放（今日 `hasResult === false`）的普通 `tool-call`，**含带 `callId` 的 call**（计划评审 R-1 选项 A 校正：原散文「无 callId call」与源码不符）。**合成状态不关闭 call**：`interrupted` / `resultMissing` / `hidden` 处理后该 call 仍保持开放，后续真实结果可再配对并覆盖为 done/failed（清掉合成标记）；只有真实结果配上后才关闭：
   - 配上 `synthetic === "interrupted"`：状态为 `interrupted`（`已中断`），结果区显示 `已中断`，**不标红 `failed`，不泄露上游合成英文文本**；
   - 配上 `synthetic === "resultMissing"` 或**未配到任何结果的 `tool-call`**：状态为 `resultMissing`（`结果未记录`），结果区显示 `历史记录未保存结果`；
   - 配上 `synthetic === "hidden"`（自审补漏，对齐 `sessionChannel.ts:471`）：**跳过该结果**（`continue`），对应 `tool-call` 保持 `resultMissing`（`结果未记录`），不渲染 hidden 正文。`synthetic` 合法值全集为 `"interrupted" | "resultMissing" | "hidden"`（`rpc-types.ts:643`）；宿主 `detailRecords` 通常已预过滤 hidden，核心仍须防御性保留此分支。parity 夹具须显式含 hidden（§10.1）。
   - 配上普通 `tool-result`（`synthetic === undefined`）：状态为 `record.isError ? "failed" : "done"`，保留 `truncated: record.truncated === true`，结果区显示 `record.text || "无输出"`。
   - 合成后的历史工具行使用与 `ToolPanel` 单工具扁平态同构的只读披露行（默认收起，头部用 `toolCallSummary(..., view.cwd)` 展示状态点、结构化摘要、状态词、`已截断` 与 chevron；点击展开 `参数 · {name}` 与 `结果`）。
6. **无法配对的孤儿 `tool-result`（与对话流分叉）**：若 `synthetic !== undefined` 则忽略；若为真实日志结果（`synthetic === undefined`），详情页保留独立只读结果披露行，确保异常旧日志不丢数据。**注意这与对话流不同**：`historyItemsFromRecords` 今日丢弃配不上的成功孤儿、只为失败孤儿补 note（§7.3 共用核心注）；详情页经 `orphanResults` 保留全部真实孤儿。

## 8. 视觉与样式规范（`styles.css`）

严格使用 `2026-12-26-cool-neutral-palette-design.md` 已落地的 CSS 变量，不引入新色值：

- **按钮重置（根治原生灰框）**：`.thinking-disclosure`、`.thinking-copy-btn`、`.tool-panel-title`、`.tool-panel-entry-title`、`.process-group-toggle`、`HistoryDetailPane` 工具披露按钮统一声明 `appearance: none; border: 0; background: transparent; font: inherit; color: inherit; cursor: pointer; text-align: left;`。
- **幽灵披露头（Ghost Disclosure Row）**：
  - 高度 `28px`（多工具子列表行 `26px`），水平内边距 `6px 8px`，圆角 `var(--radius-sm)`（`6px`），字号 `13px`，默认底色 `transparent`、无边框、无卡片阴影。
  - `:hover` 底色为 `color-mix(in srgb, var(--text) 4.5%, transparent)`（深浅色自适应）；`:focus-visible` 为 `outline: 2px solid var(--accent); outline-offset: 1px;`。
  - 披露头文字层级与 WCAG AA 对比度护栏：动作词用 `var(--text-muted)`；次要目录常态用 `var(--text-faint)`，在披露行 `:hover` 时提升为 `var(--text-muted)`（确保深色右栏 `--surface` `#1F1F1F` 叠加 4.5% hover 底色 `#282828` 时对比度达 `5.65:1`，常态亦不低于 `4.59:1`）；**严禁在任何披露文字节点上叠加 `opacity < 1`**，防止跌破 WCAG AA `4.5:1`；主目标（文件名、命令、搜索词）在运行中或展开时用 `var(--text)`，已收起完成态用 `var(--text-muted)`、hover 时提亮至 `var(--text)`，做到「收起不抢答案、悬停清晰易读」；路径文件名、命令、搜索模式使用 `var(--font-mono)` `12px`。
- **状态点与语义色**：
  - `running`：`6px` 圆点 `var(--accent)` + 柔和透明度脉冲（`1.4s ease-in-out infinite`）；
  - `done`：`var(--success)`（在已收起无异常行上降噪为低饱和或 `var(--text-faint)` 小勾/点，展开或 hover 时清晰可见）；
  - `failed`：状态点与状态词/标题强调使用 `var(--error)`；
  - `interrupted` / `unconfirmed` / `resultMissing`：状态点与状态词使用 `var(--text-muted)`。
- **左侧竖线导轨（Thread Rail）与详情框**：
  - 展开的思考正文（`.thinking-body-wrap`）、多工具子列表（`.tool-panel-multi > .tool-panel-body`）与过程组展开体（`.process-group-body`）统一采用左侧导轨：`margin-left: 13px; padding-left: 12px; border-left: 1.5px solid var(--border-strong);`（不包四周边框卡片）。
  - `.thinking-body`：`font-family: var(--font-ui); font-size: 13px; line-height: 1.65; color: var(--text-muted); max-height: 36vh; overflow: auto; margin: 0;`。
  - `.tool-panel-detail`：仅在具体工具展开参数/结果时渲染轻量内嵌代码盒（`background: var(--sidebar-bg); border: 1px solid var(--border); border-radius: var(--radius-sm); padding: 8px 10px; font-family: var(--font-mono); font-size: 12px; max-height: 32vh; overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere;`）。
- **动效与无障碍降级**：chevron 使用 `transition: transform 120ms ease-out`；条件挂载的展开体可用 `120ms` 轻透明度淡入，不做虚假的卸载高度过渡。`@media (prefers-reduced-motion: reduce)` 下关闭所有旋转过渡、淡入与状态点/思考图标脉冲动画。

## 9. 错误处理与安全

- 原始参数非对象、字段缺失、类型不符或回退 JSON 解析失败：安全落入 §5.3 无「正在」前缀的回退文案，绝不把大段残缺 JSON 铺进折叠行。
- `RESULT_PRESENT_TOOL` 的原始正文绝不进入 `summaryFields`、`args` 或 `command`。
- 摘要字段展示与展开参数一致的日志已有字符（路径相对化仅做前缀剥离，本波不做 `~` 替换，不访问文件系统、不发起 RPC）。
- **URL 凭据脱敏（D10，回应评审 M-6 / R4-I7）**：URL 目标按 §3.2 规则 4 的解析契约（`new URL`，username/password 非空时输出 `origin + pathname + search + hash`，解析失败原样保留）剥除 userinfo，保留 query / fragment。命令文本、`git_commit` message、URL query 等可能含敏感串，但它们在展开参数区与磁盘会话日志本就完整可见，折叠行摘要**不构成新的暴露边界**；本波不做不可靠的命令行 token 正则猜测（误剥会损害摘要可用性）。屏幕共享/投屏场景的敏感信息防护属用户操作责任，不在本波范围。
- **详情区参数仍为 200 字截断串是已接受限制（回应评审 M-3）**：展开「参数」区展示的 `tool.args` 沿用既有 `formatToolArguments` 的 `TOOL_LABEL_MAX_CHARS = 200` 截断（实时桥与历史链路一致），而折叠行经 `summaryFields` 可显示完整文件名/路径——二者上限不同是刻意取舍：本波只新增截断前的轻量摘要提取，不放宽既有参数截断契约（放宽会波及 `toolArgumentLabel` 等其他消费方）。完整原始参数仍在磁盘 JSONL 日志，富详情展示属 §11 留白。
- 参数、结果、思考预览与思考正文全部通过 React 文本节点渲染，不注入 `dangerouslySetInnerHTML`。
- 剪贴板写入失败静默吞掉异常，不影响会话交互。

## 10. 测试与验收

### 10.1 单元测试与验收脚本同步

1. **`toolSummary.spec.ts`（新增）**：
   - `extractToolSummaryFields`：在 >200 字长 `content` / `old_string`（且 `file_path` 位于 JSON 末尾）的原始参数上仍能 100% 提取完整 `path`；深目录 >200 字路径不被提前截掉文件名；**`path` 超 1024 字符时保留尾部、basename 不丢（M-5）**；`RESULT_PRESENT_TOOL` 不提取。
   - `toolCallSummary`：§5.3 全部工具映射、`str_replace_editor` 的 `view` vs 修改分流、`relativizeDisplayPath` + `splitDisplayPath` 拆出 `primary`（文件名）与 `secondary`（相对目录）、Windows 反斜杠路径兼容、`mcp__server__tool` 格式化、缺字段/坏 JSON 无「正在」回退、200 字上限省略。
   - **`home` 缺省不缩写（M-4）**：三处界面传 `undefined` 时不执行 `abbreviateHomeDisplayPath`；显式提供 POSIX `home` 时才缩写。
   - **URL userinfo 脱敏（D10 / M-6 / R4-I7：解析契约夹具）**：覆盖 `http://user:pass@host`、仅用户名 `http://user@host`、编码凭据（`%40` 等）、IPv6 `http://user:pass@[::1]/`、协议相对 `//user:pass@host`、非 URL 字符串（原样保留）；剥除后保留 query / fragment；无 userinfo 的 URL 原样；悬停 `title` 同样剥除。
   - **未映射工具兜底（M-8 / R4-M1）**：表外可暴露工具（如 `mcp__server__tool` 已格式化、未来新增工具）落 `执行工具 · {工具名}`，不猜参数。**不用 `job_*` / `schedule_*` / `list_agents` / `send_message` 作夹具**——它们在 HuaAnWork profile 实际不暴露（§5.3）。
   - **路径相对化边界（R4-M2）**：工作区外绝对路径原样保留、不强行相对化；`cwd` 前缀大小写敏感剥离；尾部分隔符目录 `name` 为空时 `primary` 回退 `displayPath`；不混用 `/` 与 `\`。
   - `toolBoardTitle`：单条正常/异常标题；多条运行中 `摘要（已完成/总数）`；多条结算后 8 类固定顺序计数（含 `str_replace_editor(view)` 计入读取文件）与异常状态前缀。
2. **`thinkingPanel.spec.ts`（更新与扩展，含 D9 旧测试迁移）**：
   - `thinkingPreview`：结束取首行、直播取最近换行完成行（首行未换行取首行， splitter 与切行一致 `/\r?\n/`，R4-M7）、Markdown 符号去噪。**渲染谓词保持 `thought.trim().length > 0`（R4-M6）**：纯空白（trim 空）不渲染；只含 Markdown 装饰符（如 `**`、`#`）仍渲染面板、折叠预览为空串。
   - 统一收尾判定（`resolveThinkingContext`，**扫原始 `items` 非 `contentView`**）：独立 `thinking` 与 `assistant` 内联 `<think>` 在出现 `tool`、`todo`、`ask`、`input`、`subagent-run`、`expert-team-run`、确认卡、`artifact`、可见正文、后续 `roundKey`、`turnFinal`、`sidecarDead`、`historical`、`interrupted` 时均收敛为 `live = false` 且默认收起；`userToggled` 始终优先。
   - **D9 迁移项**：旧 `hasAssistantTextAfter` / 旧 `thinkingChrome` 标题（`思考 · 已生成` / `思考 · 进行中`）与「中断不自动收起」断言退役或改写；新增「确认卡/运行卡出现即结束思考」（旧契约不结束）与「中断自动收起」用例；新增「`subagent-run` / `expert-team-run` 在 `contentView` 被剔除后仍能被原始 `items` 扫描触发收尾」回归用例。
3. **`toolPanel.spec.ts` & `processGroup.spec.ts`（更新与新增）**：
   - `projectToolPanels`：`count === 1` 运行中与结束后默认均为 `expanded = false`；`count >= 2` 有运行中工具时默认 `expanded = true`、全部结束后默认 `expanded = false`；`panelToggled` 优先。
   - **行附带回合身份（D11 / I-1）**：每条 `ToolPanelRow` 带正确 `userId` / `segmentFinal`；排队/抛错/未启动用户消息不切段、不误标 `segmentFinal`；`selectProgressPanelModel` 忽略多余字段、输出不变。
   - **governing-user 绑定（R4-I4）**：`resolveThinkingContext` 从 `index` 向前找最近已启动 user（跳过 `queueItemId` / `sendRejected` / `notStarted`），取该 user 的 `turnFinalByUserId`；无 user 用 `turnFinalWithoutUser`；多回合共存时更早回合不被最新回合终结标志误判。
   - **思考 live 来源（R4-I1）**：`groupProcessRows` 用 `resolveThinkingContext({ items: context.items, index: row.index, ... })` 重算思考行 `live`；D8 审批卡在回合未 `final` 时触发收拢，前序思考须已被判 `live === false` 才可归并。
   - **`count` 1→2 运行中切换（M-7）**：追加第二个工具时形态切到双层；`panelToggled === "expand"` 跨形态保留使看板仍展开，但子项参数/结果局部展开从收起开始；无手动选择时多条有运行中默认展开子列表。
   - `groupProcessRows`（**D8 方案 A**）：连续 ≥ 2 项正常完结过程行**仅在 `segment.final` 或后续出现 `ask` / `input` / 确认卡时**收拢为 `ProcessGroup`；**旁白（带可见正文的 `assistant`）、`attachment`、`artifact*`、`todo`、`note`、运行卡出现时不中途收拢**，只断开序列并保持顶层外露；单条过程行（`L === 1`）不套娃；含 `failed` / `interrupted` / `unconfirmed` / `resultMissing` 看板、已中断思考时正确断开并保持阻断项顶层外露（**M-9：`bash` 非零退出 `failed` 看板打断过程组是有意行为**）；组内任一项有手动 `"expand"` 或 `groupToggled` 时按 §6.4 优先级生效；`selectProgressPanelModel` 输出不受 `groupProcessRows` 影响。
   - **末步吸收与虚拟行（M-10 / R4-I3）**：末步内联 `<think>` 吸收为 `ProcessGroupRow` 的 `virtual-thinking` 变体（`assistantId` / `thought` / `userToggled`），总步数 `>= 2`、顶层 `assistant` 标 `suppressInlineThinking` 且**不进入 `run`**；虚拟行 key 为 `${assistantId}:think`、`userToggled` 仍按原 `assistant.id`；`MainChatRow` item 行保留 `index` 供 `thinkingBefore`（R4-I2）。
4. **组件与历史详情单测（`ToolPanelComponent.spec.ts` 更新；`ThinkingPanelComponent.spec.ts`、`HistoryDetailPane.spec.ts` 均为新增）**：
   - 单工具看板点击**一次** `.tool-panel-title` 直接渲染 `.tool-panel-detail`（无嵌套 `.tool-panel-entry-title`），且 `.tool-panel-entry` 带齐 `data-tool-name`、`data-call-id`、`data-round-key`。
   - 多工具看板两层展开、`idPrefix="progress"` 同屏无重复 DOM `id`、收起时 `aria-controls` 移除、读屏仅在 `status` 变化时播报 `ANNOUNCEMENT_TEXT`（不含路径）、结果纯文本不生成 HTML 子节点。
   - `ThinkingPanel`：`useId()` `aria-controls` 唯一、折叠态显示预览且无复制按钮、展开态复制按钮 `已复制` 反馈。
   - `HistoryDetailPane`：思考默认收起；`tool-call` / `tool-result` 配对展开参数与结果；`synthetic: "interrupted" | "resultMissing"` 与无结果 `tool-call` 诚实显示对应状态而不标红失败；`result_present` 失败提示文案为 `结果页提交失败`；`result_present` 与无 `callId` `todo_write` 过滤不串位；同毫秒同长度记录 key 不碰撞。
   - **共用配对核心 parity（I-4 / R4-I5）**：同一组 `SessionDetailRecord[]` 夹具（含 `synthetic` 三值 `interrupted`/`resultMissing`/`hidden`、无 `callId`、`todo_write`、`result_present`、`goalRound` 续轮、孤儿结果）经 `pairSessionDetailRecords` 核心，断言 `historyItemsFromRecords` 与 `pairHistoryDetailRecords` 配对/过滤/吸收一致；**hidden 结果跳过、tool-call 保持 resultMissing**；**无 `callId` `todo_write` 按今日行为（不记计数器）**；核心 `orphanResults` 保留真实孤儿，对话流丢弃成功孤儿/只补失败 note、详情页保留全部真实孤儿。
   - **外层跟随滚动（I-3 / R4-I8：以 `contentRevision` 为唯一 oracle）**：粘底时单次追加 >48px 仍跟随到底（不误判上滚）；用户上滚后流式增量不抢回；`contentRevision` 递增才跟随——纯开合（`userToggled`/`panelToggled`/`groupToggled`）与过程组收拢不递增、不跳底；过程组收拢使 `scrollHeight` 骤减时不强制滚动、已上滚用户保持原位；切标签/发送新消息无条件滚到底。
5. **两份 CDP 验收脚本同步更新（注意条件卸载的异步提交时序；按符号名定位，不写行号——回应评审 M-1，原行号引用已过期）**：
   - `dsh-plugin-huaanwork/scripts/huaanwork-accept-per-step-board.mjs`：
     - `baseline` 快照与发送后活动等待条件（`waitFor` 的 `panels > baseline.panels` 分支）补充 `groups: document.querySelectorAll('.process-group').length`，防止 `--new=0` 多轮续发时前轮 `.tool-panel` 因收拢进折叠 `.process-group` 卸载而导致 `panels > baseline.panels` 失真；
     - 先快照顶层 `processGroups`（`count`、`titles`、`defaultExpanded` 布尔数组，保留默认自动收拢证据），随后点击所有 `.chat-log .process-group-toggle[aria-expanded="false"]` 并 `await waitFor` 等待折叠过程组归零（确保 React 已挂载 `.process-group-body` 内的 `.thinking-panel` 与 `.tool-panel`），再执行 `toggleExpression` 或采集每步面板 `FACTS`；
     - `FACTS` 中面板调用数改读 `Number(p.getAttribute('data-tool-count') ?? 0)`，**替换原 `counts` 从标题正则 `(\d+) 项调用` 的解析（R4-I9）**；`panelRowIndexes` 按 `rows.indexOf(p.closest('.process-group') ?? p)` 计算在 `.chat-log` 中的顶层行序。
   - `dsh-plugin-huaanwork/scripts/huaanwork-accept-progress-sidebar.mjs`：
     - `PROGRESS_STATE` 的 `entryCount` 改为 `Number(element.getAttribute('data-tool-count') ?? 0) || element.querySelectorAll('.tool-panel-entry').length`，兼容单工具看板运行中默认收起（`expanded = false`）；
     - 主对话工具面板展开（`EXPAND_MAIN_TOOL_PANELS` 的 `client.evaluate` 调用点）拆为**两步异步 CDP 等待**：第一步先点击 `.chat-log .process-group-toggle[aria-expanded="false"]` 并 `waitFor` 全部过程组 `aria-expanded="true"` 提交完毕，第二步再执行 `EXPAND_MAIN_TOOL_PANELS` 并 `waitFor('main tool panels expanded')`，避免单次同步 IIFE 在 `.process-group-body` 尚未挂载前漏点内部 `.tool-panel-title`；
     - `readToolPanel`、`ACTIVITY_ENTRIES` 与 `ACTIVITY_ENTRY_DETAILS` 统一改读 `.tool-panel-entry` 上的 `data-tool-name` 属性，不再查询已移除的 `.tool-panel-entry-title code`。
6. **现有断言迁移清单（R4-I9：新标题/默认展开/播报会改红这些既有测试，须按符号名定位并迁移，否则 `corepack yarn test` 失败）**：
   - `toolPanel.spec.ts`：旧标题 `工具 · {状态} · N 项调用` 断言（`panelAt(...).title` 多处）改为新 `toolBoardTitle` 输出（单条 `{状态词} · {摘要}` / 多条类别汇总）；**运行中单工具默认展开 `expanded === true` 断言改为 `false`**（§5.2 单工具默认收起）。
   - `ToolPanel.tsx` 播报：现 `setAnnouncement(panel.title)` 改为 `ANNOUNCEMENT_TEXT[panel.status]`（§5.4.3，路径无关）；`ToolPanelComponent.spec.ts` 中 `region.textContent === "工具 · 已完成 · 1 项调用"` 等「播报等于标题」断言改为对应 `ANNOUNCEMENT_TEXT`，并保留「count-only 变化不产生新播报」断言。
   - `ProgressPanelComponent.spec.ts`：夹具标题 `工具 · 正在执行 · 1 项调用` 改为新 `toolBoardTitle` 输出。
   - `huaanwork-accept-per-step-board.mjs`：`FACTS.counts` 从标题正则解析改为 `data-tool-count`（见第 5 条）。
   - `thinkingPanel.spec.ts` / `ToolPanelComponent.spec.ts`：D9 收尾契约迁移（见第 2 条）与 `shouldRenderThinking` 谓词保持（R4-M6）。

### 10.2 门禁

实施阶段须通过：

- `corepack yarn workspace dsh-plugin-huaanwork gen:styles`（工作区无未同步的 `styles.generated.ts`）
- `corepack yarn typecheck`
- `corepack yarn test`
- 合并前通过完整无头门禁：`corepack yarn check`

### 10.3 macOS 真机走查

覆盖浅色与深色主题：

1. **主对话单步与多步流式体验**：思考直播时在左侧导轨内使用 UI 正文字体展示并粘底跟随（手动上滚不被外层抢回）；进入工具步骤后思考收成单行去噪预览；单工具步骤保持一行清爽直播、点一次即看参数与结果；多工具并发步骤运行中展开子列表、结束后收成类别汇总。
2. **过程组自动收拢（D8 方案 A）**：回合终结（或出现审批/输入等待决卡）后，上方连续 ≥ 2 项正常过程行自动收拢为一条 `思考 M 次 · 读取 N 个文件…` 折叠行，点开可见完整逐轮时间轴；**模型在工具之间输出旁白时过程区不中途收拢、无布局跳动**；审批卡、待办卡、子代理卡、结果页卡与含失败看板保持顶层外露。
3. **手动开合优先级**：手动展开某条思考、看板或过程组后，后续流式事件与切标签再切回均不将其收回。
4. **跟随滚动不抢夺（I-3）**：粘底时流式增量（含单次 >48px 的卡片/展开）平滑跟底；手动上滚阅读时不被拽回；点开旧思考/看板/过程组不跳底；过程组收拢时滚动位置不被强抢。
5. **右栏「进度」**：窄栏下文件工具清晰露出文件名（目录优雅省略，悬停可见完整路径），与主对话对应看板开合同步。
6. **只读历史详情**：思考与配对工具行默认收起、无原生灰底按钮；展开可见参数与结果；历史中断与结果未记录状态诚实区分、不误标红。

Windows 真机本波不作为关闭条件。

## 11. 后续留白（不在本次实施）

- 简洁 / 标准 / 详细展示密度偏好开关
- 按工具类型的富详情渲染（终端 ANSI/退出码胶囊、语法高亮 diff、带行号文件片段、点击路径跳预览）
- 会话日志为思考块补齐落盘起止时间后的 `思考了 Xs` 时长展示

## 12. 完成判据

同时满足以下条件视为本次改版完成：

1. 宿主实时与历史链路均在 200 字截断前提取 `summaryFields`，长内容 `write` / `edit` / `str_replace_editor` 在三处界面均能稳定展示文件名。
2. 主对话、右栏进度、只读历史详情全部切换为冷中性无框幽灵披露行与左侧导轨样式，无任何未重置原生按钮或思考散文等宽字体回退。
3. 单工具看板一层直达详情、多工具看板直播展开/结束收起、主对话连续正常过程组按 D8 方案 A（回合终结/待决卡才收拢、旁白不中途触发）收拢，以及独立/内联思考全场景收尾均符合 §4–§7 规则，手动开合跨标签保留。
4. 六态、截断标记、纯文本安全渲染、读屏状态播报、以及更新后的两份验收脚本契约无回归。
5. §10.1–§10.2 单测与门禁通过，§10.3 macOS 真机六项走查通过。

## 13. 第三轮规格评审校准与裁定记录

评审稿：`2026-12-26-thinking-tool-disclosure-spec-review.md`（opus，2026-12-26，逐节对照源码、未跑测试）。本节记录独立核实后的校准判决与 Owner 裁定，作为本次修订的依据。

### 13.1 校准判决

- **Important 5 项全部成立**，第三轮按校准意见做了**方向性修订**（I-2/I-5 当时即闭合；I-1/I-3/I-4 留了实施级契约空洞，由第四轮 R4-I1～I5/I8/I9 补齐，见 §14。本节原「已修订」措辞被第四轮评审核实为过度声称闭合，已撤回）：
  - I-1（核心接口无签名、回合终结信息不可读）→ §3.5 补签名，D11 行附带 `userId`/`segmentFinal`；并点明 `resolveThinkingContext` 必须扫原始 `items`（`contentView` 剔除或映射成空 note 了新增触发项）。
  - I-2（收尾契约变更未声明）→ §4.3 标注有意变更 + 迁移清单，D9；补充「中断当前不自动收起」也属变更。
  - I-3（外层跟随滚动缺陷）→ §4.4 改 `onScroll` 维护粘底 ref + 仅内容增长触发 + 收拢不抢滚动。
  - I-4（历史配对两份实现）→ §7.3 共用配对核心；核实 `HistoryRecord = SessionDetailRecord` 同一类型，共用核心直接可行（比评审建议更扎实）。
  - I-5（收拢时机与消除跳动冲突）→ D8 方案 A，§6.3 重写；§6.4 补收拢重挂载状态取舍。
- **Minor 校准**：M-1/M-3/M-4/M-5/M-7/M-9 成立并已修订；M-2 框架偏（源码基线锚定源码状态、本身没错，合理内核是修订后提交并记录轮次）；M-8 例子错（browser-use/computer-use 不在默认 bundle、office-to-pdf 是宿主服务非模型工具），第三轮替换上的 `job_*`/`schedule_*`/subagent-control「随包发货」清单**本身也不准**（HuaAnWork profile 实际禁用/不放行，第四轮 R4-M1 纠正，§5.3 已重写）；M-10 部分误报（虚拟行与顶层 assistant 属不同兄弟作用域，React 不报重复 key），降级为 nit，仍规定显式 `:think` key 便于测试。
- **评审自身两处小错**：① 头部「Minor 9 项」实列 10 条（M-1–M-10）；② I-4 称「§10.1 写成更新与新增」——该标签实在第 3 条，第 4 条组件/历史 spec 未标，且 `ThinkingPanelComponent.spec.ts` 与 `HistoryDetailPane.spec.ts` 均为新增（评审只提了后者）。
- **独立核实额外发现（评审漏掉）**：§7.3.3 原写「结果页生成失败」与既有 `RESULT_PRESENT_FAILURE_NOTE`「结果页提交失败」不一致，已改回对齐。

### 13.2 Owner 裁定（2026-12-26）

| 点 | 裁定 |
| --- | --- |
| I-5 收拢时机 | **方案 A**：回合终结或需用户介入卡片才收拢，旁白不中途触发（D8）。 |
| I-2 收尾契约 | 确认按有意行为变更处理并迁移旧测试（D9）。 |
| M-6 摘要脱敏 | 只剥 URL userinfo，保留 query/fragment，记录无新暴露边界（D10）。 |
| I-1 回合信息 | 行附带 `userId`/`segmentFinal`，`groupProcessRows` 不重算（D11）。 |

### 13.3 修订后复核项

- I-1–I-5 与校准后 Minor 逐项在规格有对应改动，§10.1 测试清单随之更新（含 D9 迁移、I-4 parity、I-3 滚动、M-7 切换、M-10 key）。
- M-1 行号引用已全部替换为符号名。
- 本设计文档修订后须提交；源码基线 `ac8cd9cd7b` 不变（源码未改），提交后在版本记录中登记本轮评审。

## 14. 第四轮规格评审校准与修订记录

评审稿 §7（opus，2026-12-26，针对第三轮修订稿 `cbaf59f4`，独立对照源码、不采信 §13 自评）。本轮无新产品分叉，D8–D11 保持不动；R4-I5 默认保持今日 `todo_write` 无 `callId` 行为。

### 14.1 校准判决

- **Important 9 项基本全成立**：R4-I1～I4 是 §3.5 签名真实契约洞（`groupProcessRows` 算不出思考 `live`、`MainChatRow` 丢 `index`、虚拟行无类型、governing-user 绑定未写）；R4-I5（`todo_write`「双路吸收」误述 + 配对核心无签名）、R4-I6（cwd 接线虚构 `session.send` 返回 cwd / 响应式 `sessionCwds`）是**事实错误**；R4-I9 漏列旧断言全核实；R4-I7（URL 解析契约）、R4-I8（增长信号唯一 oracle）成立，列 Important 偏严但「进实施计划前补齐」合理，不降级。
- **Minor 8 项**：R4-M1（纠正第三轮 M-8 清单与 profile 不符）、M2（路径相对化边界）、M3（`historical` 只打 thinking）、M5（`ToolCard` 透传 + bridge 目录）、M6（`shouldRenderThinking` 谓词保持）、M8（accessible name）成立；M7 trivial nit；M4 略夸大（§6.3 措辞本已宽，加「任意位置」仅显式化）。
- **评审自身小瑕**：§7.1 引 `PLATFORM_MODULES（platform.ts:8-15）` 行号偏（数组实跨 8-18），计数 11 正确；M4/M5 buffer 子点略冗余（缓冲整条存事件，`summaryFields` 自动保留）。
- **元批评公平**：§13「I-1–I-5 全部成立并已修订」过度声称闭合，I-1/I-3/I-4 当时仅方向性修订；已在 §13.1 撤回并于本轮补齐。

### 14.2 本轮修订对照

| 项 | 修订 |
| --- | --- |
| R4-I1 | §3.5 `groupProcessRows` context 补 `items`/`turnFinalByUserId`/`turnFinalWithoutUser`；§6.2 思考行 `live` 由 `resolveThinkingContext` 重算 |
| R4-I2 | §3.5 `MainChatRow` item 行保留 `index`；§4.3 迁移清单给 `ChatRow` props 与 `thinkingBefore(items, row.index)` |
| R4-I3 | §3.5 新增 `ProcessGroupRow` 含 `virtual-thinking` 变体；§6.2 吸收用该变体、原 assistant 不进 `run` |
| R4-I4 | §3.5 补 governing-user 查找（跳过未启动 user、无 user 用 `turnFinalWithoutUser`），与 `projectToolPanels` 切段一致 |
| R4-I5 | §7.3 给 `pairSessionDetailRecords -> PairingResult`（含 `orphanResults`）；纠正 `todo_write` 只走 callId 集合、无 callId 保持今日行为；孤儿结果两条投影分叉 |
| R4-I6 | §5.3.2 复用 `lookupSessionCwd` + `sessionCwdRef`（ref）+ 项目根/工作区回退；删 `session.send` 返回 cwd 与响应式 `sessionCwds` 虚构 |
| R4-I7 | §3.2 规则 4 / §9 改 `new URL` 解析契约（origin+pathname+search+hash，失败原样），§10.1 补 IPv6/仅用户名/编码/协议相对/非 URL 夹具 |
| R4-I8 | §4.4 定义单调 `contentRevision`（转录追加/流式/结果写入递增，排除开合与收拢），§10.1 滚动测试以其为唯一 oracle |
| R4-I9 | §10.1 新增第 6 条现有断言迁移清单（旧标题、运行中单工具默认展开、播报=标题、右栏夹具、CDP `FACTS.counts`） |
| R4-M1 | §5.3 撤回不准的「随包发货」清单，按 profile 禁用 + ALLOWED_TOOLS 实际暴露面重写 |
| R4-M2 | §5.3.1 钉死 POSIX 前缀剥离、工作区外原样、尾分隔符、不混用分隔符、大小写敏感 |
| R4-M3 | §4.3 迁移清单补 `historyToChatItems` 给 assistant 打 `historical: true` |
| R4-M4 | §6.3 条件 2 加「任意位置」显式化 |
| R4-M5 | §3.2 规则 1/2 补 `src/huaanwork-guardrails/bridge.ts` 目录与 `ToolCard`/事件映射透传点 |
| R4-M6 | §4.2 `shouldRenderThinking` 保持 `thought.trim().length > 0`，纯 Markdown 仍渲染、预览空串 |
| R4-M7 | §4.2 直播规则与切行共用 splitter `/\r?\n/` |
| R4-M8 | §5.4 单条/多条披露头 `aria-label={panel.title}` 钉死 accessible name |

### 14.3 修订后复核项

- R4-I1～I9 与校准后 Minor 逐项在规格有对应改动，§10.1 测试清单随之更新。
- `groupProcessRows` / `resolveThinkingContext` / `pairSessionDetailRecords` 的输入足以执行 §4.3 与 §6；`MainChatRow` 恢复 `index`、虚拟行有独立类型。
- §5.3 cwd 来源与 `lookupSessionCwd` 一致；URL 脱敏有解析契约与夹具；`contentRevision` 有可测试定义；M-8 清单与 profile 一致。
- 本轮修订后须独立自审一轮再提交；源码基线 `ac8cd9cd7b` 不变。

### 14.4 独立自审结果（2026-12-26）

修订后派新鲜视角只读审计代理独立对照源码核实（不采信本规格自评），控制器另行复核关键事实与文档卫生。结论：**17 项 R4 全部闭合，可进入实施计划**；自审另发现 5 处文本级缺陷（3 Minor + 2 Nit），均已当场修复：

1. **Minor·签名调用约定不一致**：`resolveThinkingContext` 声明为单对象参，但多处散文写成位置式 `(items, index, ...)`。已统一为单对象 `resolveThinkingContext({ items, index, ... })`（§3.5/§4.3/§6.2/§10.1）。
2. **Minor·URL opaque-origin 洞**：node 实测 `git://user:pass@host/repo` 的 `origin === "null"`，原契约会输出 `null/repo`。§3.2 规则 4 补「origin 为 `"null"` 时原样保留」守卫（`file://user:pass@…` 实测解析失败、走原样分支）。
3. **Minor·hidden 分支漏写**：`synthetic` 合法值含 `"hidden"`（`rpc-types.ts:643`），`sessionChannel.ts:471` 跳过 hidden 结果、tool-call 保持 resultMissing。§7.3.5、D6、§10.1 parity 夹具均补 hidden。
4. **Nit·`PairedRow` 无类型**：§7.3 共用核心补 `PairedRow` 判别联合定义。
5. **Nit·虚拟行计数未显式**：§6.4 写明 `virtual-thinking` 计入 `thinkingCount`、不计 `panelCount`/`totalTools`，`groupAnchorId` 取 `run[0]` 不受影响。

**对审计代理结论的反证**：代理称评审引 `present-as.cordis.spec.ts:130-131` 实为 :129-130（off-by-one）——控制器 grep 复核实测 `send_message` 在 :130、`list_agents` 在 :131，评审与本校准引用均正确，**代理该 off-by-one 声称本身是误报，不采纳**。其余 5 项发现经 node 实测/grep 核实属实，已修。

**文档卫生**：另修一处失效交叉引用（§7.3.4 原「§7.5」实为评审稿章节，改「见评审稿 §7.5」）；旧措辞（sessionCwds/双路吸收/随包发货）均仅存于「纠正/撤回」语境，无活引用残留。`node scripts/check-whitespace.mjs` 通过（EXIT=0）。源码未改，基线 `ac8cd9cd7b` 不变。

## 15. 实施计划评审校准记录（2026-12-26）

评审稿：`../plans/2026-12-26-thinking-tool-disclosure-redesign-plan-review.md`（grok 派发只读子代理 + 控制器独立反证，判定 ITERATE：2B/5I/5N/1R）。控制器对全部承重结论独立复核（含用当前 `historyItemsFromRecords` 实跑计划 Task 7 夹具），**无误报**，已按校准意见修订实施计划。涉及本规格的校正：

- **R-1 选项 A（保持今日行为）**：§7.3.5 原散文「无 callId 结果匹配最早未配对的**无 callId** 普通 tool-call」与源码不符——今日 `sessionChannel.ts` 按 `hasResult === false` 匹配回合内最早仍开放的普通 call，**含带 callId 的 call**；且 `interrupted`/`resultMissing` 合成状态保持 `hasResult: false`，后续真实结果可再配对覆盖。规格 D6/§7.3 本就承诺「严格对齐今日」，故校正散文以匹配源码与 parity 承诺，**不改行为**。§7.3.5 已补「合成状态不关闭 call」显式句。
- **N-1**：§3.3 投影图与 §7.3 散文的 `pairHistoryDetailRecords(records, view.cwd)` 签名改为 `(records)`——cwd 是展示关切，由组件传给 `toolCallSummary`，不入共用核心签名。
- 计划侧修复（B-1 App 三处 `summaryFields` 透传、B-2 配对核心保持卡开放、I-1～I-5 夹具/测试/清单）见实施计划 Self-Review 节与评审稿 §9 控制器校准。源码基线 `ac8cd9cd7b` 不变（本轮仅文档修订）。
