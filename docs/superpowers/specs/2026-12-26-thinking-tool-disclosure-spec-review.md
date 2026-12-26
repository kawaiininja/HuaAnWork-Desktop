# 思考与工具披露行改版设计规格评审

- 日期：2026-12-26
- 评审对象：[2026-12-26-thinking-tool-disclosure-design.md](./2026-12-26-thinking-tool-disclosure-design.md)（工作区当前版本；相对 `HEAD = ac8cd9cd7b` 有未提交改动，约 676 行 diff）
- 评审方式：逐节对照 `dsh-plugin-huaanwork/` 当前源码；未运行测试与类型检查
- 结论：**需修订后再进入实施计划**。Critical 0 项，Important 5 项，Minor 9 项。
- 第四轮评审对象：已提交修订稿（`HEAD = cbaf59f4f97d931a530ef7c2a1714f51377bb5e4`）。§1–§6 为第三轮原文，不改写。
- 第四轮结论：见 §7。**需修订后再进入实施计划**。Critical 0 项，Important 9 项，Minor 8 项。

## 1. 已核对属实的前提

| 规格断言 | 源码依据 |
| --- | --- |
| 实时与历史链路的 `args` 在 200 字处截断，客户端 `JSON.parse` 必然失败 | `commandOutcome.ts` 的 `TOOL_LABEL_MAX_CHARS = 200` 与 `formatToolArguments`；`bridge.ts` 的 `startDetail`、`session-view.ts` 的 `tool/call` 均调用它 |
| 宿主与客户端可共用 `logic/` 下的纯模块 | `commandOutcome.ts` 已被 `bridge.ts`、`session-view.ts` 与客户端共同导入，有先例 |
| 客户端不得导入 `@deepseek-ai/*` | `vite.client.config.ts:39` 将 `@deepseek-ai/` 全部外部化 |
| 双 tsconfig 约束 | `tsconfig.json` 开启 `exactOptionalPropertyTypes` 与 `noUncheckedIndexedAccess`，`tsconfig.client.json` 均关闭 |
| 工具参数名 | `read`/`edit` 为 `file_path`，`glob` 为 `pattern` + `path`，`str_replace_editor` 为 `command` + `path`，均与 §5.3 一致 |
| `RESULT_PRESENT_TOOL` 不提取参数 | `bridge.ts`、`session-view.ts`、`sessionChannel.ts` 三处均有对应分支 |
| 组件测试框架可用 | `ToolPanelComponent.spec.ts` 使用 `@vitest-environment jsdom` + `createRoot` |

## 2. Important（实施计划前必须解决）

### I-1 核心新接口没有定义，现有数据通路也不足

**问题**
- §3.3 与 §4.3、§6 引入 `resolveThinkingContext`、`groupProcessRows(toolRows, context)`、`MainChatRow`、「虚拟内联思考行」，只有名字，没有签名。
- 现有 `ToolPanelRow` 的 `item` 行只带 `index`。`segment.final` 在 `projectToolPanels` 内是私有变量，不对外暴露。
- 因此 §4.3 的 `turnFinal` 与 §6.3 的 `segment.final` 在投影结果里无从读取。

**建议**
- 补写以下类型与函数签名：`resolveThinkingContext` 的入参与返回值、`groupProcessRows` 的 `context`、`MainChatRow` 联合类型。
- 二选一：让 `projectToolPanels` 在行上附带 `segmentFinal` / `userId`；或明确由调用方传入 `turnFinalByUserId` 并在 `groupProcessRows` 内重算。
- 说明 §4.3 的「后续条目」判定基于 `items` 还是 `contentView`。现有 `hasAssistantTextAfter` 已改用 `contentView` 下标。

### I-2 §4.3 第 6 条改变了现有契约，文中未声明

**问题**
- `App.tsx` 的 `contentItems` 注释写明：创建确认卡、技能确认/成功卡映射成空 note，「不参与文件/命令核对，也不结束思考」；`subagent-run`、`expert-team-run` 直接从内容视图剔除。
- 新规则让 `agent-confirm`、`skill-confirm`、`skill-success`、`subagent-run`、`expert-team-run`、`todo`、`ask`、`input` 全部结束思考，与现有契约相反。
- 逻辑上可以接受（这些卡片出现时上一段思考确已结束），但规格把它写成了既有事实，没有标为变更。

**建议**
- 在 §4.3 明确标注为「有意行为变更」。
- 同步列出要改的位置：`contentItems`、`hasAssistantTextAfter`（保留还是退役）、`thinkingChrome` 的入参与 `title`。
- 在 §10.1 补上对应旧测试的迁移项。

### I-3 外层 `.chat-log` 跟随滚动的设计有缺陷

**问题**
- §4.4 写「距底 ≤ 48px 才跟随」，但没说在哪里量。若在渲染后的 effect 里量，内容已经变高，单次追加超过 48px（例如展开一段思考、出现一张卡片）就会被误判为用户上滚。内层 `.thinking-body` 已用 `onScroll` 维护粘底状态，外层应一致。
- 展开与收起会修改 `items`（`userToggled`、`panelToggled`、`groupToggled`）。现有 effect 依赖 `[items, activeTab]`，点开一条旧思考就会跳到底部。新规则只缓解这一点，没有消除。
- 过程组自动收拢会让 `scrollHeight` 骤减，规格没有说明此时的滚动行为。

**建议**
- 外层用 `onScroll` 维护 `pinnedToBottom` ref，effect 里读该 ref，不在渲染后重算。
- 跟随滚动只由「内容增长」触发，开合类变更不触发，例如依赖内容签名或增长计数，而不是 `items` 引用。
- 补一条测试或走查项：收拢发生时不抢滚动位置。

### I-4 历史配对逻辑有两份实现

**问题**
- `sessionChannel.ts` 的 `historyItemsFromRecords` 已实现 `callId` 集合、无 `callId` 计数器、回合边界（`goalRound` 不阻断）等配对规则。
- §7.3 的 `pairHistoryDetailRecords` 要求「严格对齐」，但另起一份实现。两份代码靠人工保持一致，容易漂移。
- 现有测试目录里没有 `HistoryDetailPane` 的 spec，§10.1 写成「更新与新增」，需要明确是新增。

**建议**
- 抽出共用配对核心，让 `historyItemsFromRecords` 与 `pairHistoryDetailRecords` 共同调用。
- 若暂不抽取，至少对同一组夹具断言两者的配对结果一致（含 `synthetic`、无 `callId`、`todo_write`、`result_present`）。

### I-5 §6.3 的收拢时机与 D3「消除中途跳动」冲突

**问题**
- §6.3 条件 2 的第一个分支：只要 `run` 之后出现带可见正文的 `assistant`，就收拢。
- 模型常在工具调用之间输出旁白（如「让我先看看」）。此时回合仍在进行，前面的连续过程行就会立刻折成一行，这仍是中途布局跳动。
- 收拢后组件换了父节点会重挂载：多工具子项的局部展开状态、焦点、内层滚动位置都会丢。规格只对「多工具子项不持久化」做了说明，没有提到焦点。

**建议（需 Owner 拍板）**
- 方案 A：只在回合终结（`segment.final`）或出现需用户介入的卡片（`ask`、`input`、确认类）时收拢，旁白不触发。
- 方案 B：保留现行为，在规格里承认旁白会触发收拢，并给出缓解办法（例如 `groupToggled` 之外对已聚焦或已展开项保持原位）。

## 3. Minor

| 编号 | 问题 | 建议 |
| --- | --- | --- |
| M-1 | §10.1 的脚本行号引用已过期。`huaanwork-accept-progress-sidebar.mjs` 中 `.tool-panel-entry-title code` 实际在 `:1355`、`:1393`、`:1398`；`EXPAND_MAIN_TOOL_PANELS` 在 `:1371`，调用点在 `:3447`。规格写的是 `1361`、`1379`、`1401`、`1405`、`3434`。`per-step-board` 的 `:76`、`:212`、`:226` 是准的 | 改用符号名引用，不写行号 |
| M-2 | 头部写的源码基线是 `ac8cd9cd7b`，但文件当前有未提交改动 | 提交后更新基线；评审以工作区版本为准 |
| M-3 | 展开后的「参数」仍是 200 字截断串，折叠行却能显示完整路径 | 明确这是已接受的限制，或给详情区放宽上限 |
| M-4 | `abbreviateHomeDisplayPath` 需要 `home`，数据流里没有来源，Windows 也没有 `~` | 写明 `home` 从哪里取，缺省时不缩写 |
| M-5 | `summaryFields.path` 超 1024 字符时若保留头部，会丢掉文件名，与「文件名优先」相悖 | 超长时保留尾部 |
| M-6 | 折叠行一眼可见命令与 URL，其中可能含 token（URL query、`git_commit` message、命令行参数） | 摘要里去掉 URL 的 query、fragment 与凭据；悬停 `title` 同理评估 |
| M-7 | 同一步从 1 个工具变成 2 个时，DOM 形态与默认展开态在运行中切换；已手动展开的单条详情随之丢失 | 补一条说明和一条测试 |
| M-8 | 上游还有 `browser-use`、`computer-use`、`document` 等工具，目前都落入 `执行工具 · {name}` | 先列出常用工具的清单，或说明有意留给后续 |
| M-9 | `bash` 非零退出码会被标为 `failed`，而 §6.2 规定 `failed` 看板是阻断项，容易频繁打断过程组 | 在规格中说明这个取舍，或评估放宽 |
| M-10 | §6.2 的虚拟内联思考行与原 `assistant` 行共用同一个条目 id | 指定 React key（例如附加 `:think` 后缀），避免重复 key |

## 4. 需要 Owner 决策的点

1. **I-5**：过程组收拢时机采用方案 A 还是方案 B。
2. **I-2**：确认 §4.3 第 6 条按「有意行为变更」处理，并接受随之迁移相关旧测试。
3. **I-1**：行上附带 `segmentFinal` / `userId`，还是由 `groupProcessRows` 自行重算。

## 5. 修订后复核项

- I-1 至 I-5 逐项在规格中有对应改动，且 §10.1 测试清单随之更新。
- M-1 的行号引用已替换为符号名。
- 规格提交后，基线 SHA 与文件状态一致。

## 6. 校准复核（Qoder 独立核实，2026-12-26）

逐条对照源码核实后，本评审主干采信，已据校准意见修订规格（见设计稿 §13）。判决与证据：

**Important 5 项全部成立**：
- I-1：`ToolPanelRow` item 行仅 `index`+`item`（`toolPanel.ts:363-365`），`Segment.final` 为 `projectToolPanels` 私有（`:449`），规格确无签名。**补充后果**：§4.3 条件 6 触发项中 `subagent-run`/`expert-team-run` 在 `contentView` 被剔除、确认卡被映射成空 note（`App.tsx:6493-6507`），故 `resolveThinkingContext` 必须扫原始 `items`。
- I-2：现有契约确认卡「不结束思考」（`App.tsx:6484` 注释）、`hasAssistantTextAfter` 只认 assistant/artifact（`thinkingPanel.ts:140-158`）、内联 think 只看自身 `answerReady`（`App.tsx:6700`）、`interrupted` 只改标题不收起（`thinkingPanel.ts:42-52`）。「写成既有事实」措辞略重（规格是处方语气），但缺变更声明属实。
- I-3：现有 effect 无条件 `scrollIntoView`、依赖 `[items, activeTab]`（`App.tsx:3183-3187`）；渲染后量距底的误判、开合跳底、收拢骤减未定义均成立。
- I-4：成立且更扎实——`HistoryRecord = SessionDetailRecord` 同一类型（`sessionChannel.ts:102`），共用配对核心直接可行；现有 `HistoryDetailPane` 根本不做配对。
- I-5：旁白触发中途收拢与 D3 消除跳动目标冲突、重挂载丢子项局部展开/焦点/滚动均成立。

**Minor 校准**：M-1 成立（progress-sidebar 行号确过期，更正行号 :1350/:1371/:1393/:1397/:3447 全核准确；per-step `FACTS` 实在 :240 非 :239，评审未抓到这处 off-by-one）；M-3/M-4/M-5/M-7/M-9 成立（M-9 bash 非零→failed 经 `bridge.ts:522` `toolFailed`+`resultTextFailed` 核实）；M-2 框架偏（源码基线锚定源码状态本身没错）；M-8 例子错（browser-use/computer-use 不在默认 web bundle、office-to-pdf 是宿主服务非模型工具），但 `job_*`/`schedule_*`/`interrupt_agent`/`list_agents`/`send_message` 确随包发货未进映射表，关切部分成立；M-10 部分误报（虚拟行在 `.process-group-body` 内、顶层 assistant 在外层，不同兄弟作用域 React 不报重复 key），降级 nit。

**评审自身两处小错**：① 头部「Minor 9 项」实列 M-1–M-10 共 10 条；② I-4「§10.1 写成更新与新增」归因偏——该标签在第 3 条（toolPanel/processGroup），第 4 条未标，且 `ThinkingPanelComponent.spec.ts` 与 `HistoryDetailPane.spec.ts` 均新增（评审只提后者）。

**独立核实额外发现（评审漏掉）**：§7.3.3「结果页生成失败」与既有 `RESULT_PRESENT_FAILURE_NOTE`「结果页提交失败」（`sessionChannel.ts`）不一致，已改回对齐。

**Owner 裁定（2026-12-26）**：I-5 方案 A（回合终结/待决卡才收拢，旁白不触发，D8）；I-2 确认有意变更并迁移旧测试（D9）；M-6 只剥 URL userinfo、保留 query/fragment（D10）；I-1 行附带 `userId`/`segmentFinal`（D11）。

**门禁**：规格修订后 `node scripts/check-whitespace.mjs` 通过（EXIT=0）。源码未改，源码基线 `ac8cd9cd7b` 不变；设计稿与本评审稿待提交。

## 7. 第四轮规格评审（针对 `cbaf59f4` 修订稿，2026-12-26）

- 评审对象：[2026-12-26-thinking-tool-disclosure-design.md](./2026-12-26-thinking-tool-disclosure-design.md) 已提交修订稿（`HEAD = cbaf59f4f97d931a530ef7c2a1714f51377bb5e4`）
- 评审方式：独立对照 `dsh-plugin-huaanwork/` 当前源码复核修订稿；未运行测试与类型检查。不把设计稿 §13 的自评当作闭合证据。
- 源码基线：`dsh-plugin-huaanwork/` 相对 `ac8cd9cd7b` 未改；本轮 git 范围只新增本评审稿与设计稿。
- 结论：**需修订后再进入实施计划**。Critical 0 项，Important 9 项（`R4-I1`–`R4-I9`），Minor 8 项（`R4-M1`–`R4-M8`）。

### 7.1 已核对属实的前提

| 规格断言 | 源码依据 |
| --- | --- |
| `resolveThinkingContext` 必须扫原始 `items` | `contentItems` 剔除 `subagent-run` / `expert-team-run`（`App.tsx:6496-6497`），确认/成功卡映射成空 note（`App.tsx:6503-6504`） |
| 实时与历史链路在 200 字处截断 `args` | `commandOutcome.ts` 的 `TOOL_LABEL_MAX_CHARS = 200` 与 `formatToolArguments`；`huaanwork-guardrails/bridge.ts:507-518` 的 `startDetail`、`session-view.ts:266-270` 的 `tool/call` 均调用它 |
| `RESULT_PRESENT_TOOL` 不提取参数 | `bridge.ts:509` 返回 `{}`；`session-view.ts:269-270` 对结果页工具不下发 `args` / `command` |
| 宿主与客户端可共用 `logic/` 纯模块 | `bridge.ts` 与 `session-view.ts` 已导入 `client-huaanwork/logic/commandOutcome.ts` |
| 客户端不得导入 `@deepseek-ai/*` | `vite.client.config.ts:39` 将 `@deepseek-ai/` 全部外部化；上游 `PLATFORM_MODULES` 共 11 项（`deepseek-harness/packages/client/web/src/platform.ts:8-15`），不含 workspace-path 工具包 |
| 双 tsconfig 约束 | `tsconfig.json` 开启 `exactOptionalPropertyTypes` 与 `noUncheckedIndexedAccess`，`tsconfig.client.json` 均关闭 |
| D11 不改变右栏输入契约 | `selectProgressPanelModel` 只读 `row.kind` 与 `row.panel.anchorId`（`progressPanel.ts:105-108`），行上多余字段可被忽略 |
| 现有 `HistoryDetailPane` 不做配对 | `HistoryDetailPane.tsx:94-97` 按记录逐条渲染 |
| `HistoryRecord = SessionDetailRecord` | `sessionChannel.ts:102` |
| 现有外层滚动会抢位置 | `App.tsx:3183-3187` 在 `items` 变化时无条件 `scrollIntoView`，依赖 `[items, activeTab]` |
| D8 / D9 / D10 产品裁定方向正确 | 旁白不中途收拢、收尾契约标为有意变更、只剥 URL userinfo，均已写入修订稿 |

### 7.2 第三轮闭合情况

| 项 | 状态 | 证据 |
| --- | --- | --- |
| I-1 签名与回合终结 | 部分闭合 | §3.5 已补类型，D11 已要求行上附带 `userId` / `segmentFinal`。残留见 `R4-I1`–`R4-I4`：`groupProcessRows` 仍算不出思考 `live`，`MainChatRow` 丢掉 `index`，虚拟思考行放不进 `run`，回合绑定规则未写 |
| I-2 收尾契约变更 | 已闭合 | §4.3 与 D9 已标有意变更，迁移清单覆盖 `hasAssistantTextAfter`、`thinkingChrome`、`contentItems`、`ChatRow` 与旧测试 |
| I-3 外层跟随滚动 | 部分闭合 | §4.4 已改 `onScroll` 粘底 ref、开合不跳底、收拢不抢滚动。残留见 `R4-I8`：内容增长信号仍只是举例 |
| I-4 历史配对两份实现 | 部分闭合 | 已要求共用核心与 parity 测试。残留见 `R4-I5`：核心无签名，§7.3.4 写错当前 `todo_write` 吸收规则 |
| I-5 收拢时机 | 已闭合 | D8 / §6.3 已改方案 A；§6.4 已写收拢重挂载的状态取舍 |
| M-1 行号引用 | 已闭合 | §10.1 已改符号名 |
| M-2 基线与未提交改动 | 已闭合 | 规格已声明 SHA 锚定源码状态 |
| M-3 详情参数仍 200 字截断 | 已闭合 | §9 记为已接受限制 |
| M-4 `home` 缺省 | 已闭合 | §5.3 写明本波传 `undefined`、不做 `~` 缩写 |
| M-5 超长 path 保留尾部 | 已闭合 | `ToolSummaryFields.path` 超 1024 字符保留尾部 |
| M-6 摘要脱敏 | 已闭合为 Owner 裁定 | D10 只剥 URL userinfo。解析契约残留见 `R4-I7` |
| M-7 `count` 1→2 切换 | 已闭合 | §5.2 与 §10.1 已补说明和测试 |
| M-8 未映射工具 | 部分闭合 | 兜底文案安全。清单与 HuaAnWork profile 不符，见 `R4-M1` |
| M-9 `failed` 看板打断过程组 | 已闭合 | §6.2 已记诚实优先取舍；`bridge.ts:522-527` 的 `toolFailed` + `resultTextFailed` 仍成立 |
| M-10 虚拟行 React key | 已闭合 | 已规定 `${assistantId}:think` |

设计稿 §13 写「I-1–I-5 全部成立并已修订」，与当前文本不符：I-1、I-3、I-4 仍有实施时必须补齐的契约空洞。

### 7.3 Important（实施计划前必须解决）

#### R4-I1 `groupProcessRows` 的输入不够判定思考是否已结束

**问题**
- 设计稿 `:151-164` 把 `groupProcessRows` 定为 `(toolRows, { connectionLost })`，注释写「context 只需连接态；回合终结直接读 `row.segmentFinal`」。
- `:376-377` 要求思考行按 §4.3 判定 `live === false` 才可归并。§4.3 的 `live` 依赖后续原始条目、`historical`、`interrupted`、`connectionLost` 与回合终结。
- D11 的 `segmentFinal` 只覆盖条件 4。D8 允许审批卡在回合尚未 `final` 时触发收拢，这时分组函数必须能看出前面的思考已经结束。
- `toolRows` 里虽然有后续条目，规格没有写分组函数应扫描这些行来重算 `live`，也没有把 `live` 打到思考行上。实施者按签名字面实现时，只能自行猜测。

**建议**
- 给 `groupProcessRows` 传入与 `resolveThinkingContext` 相同的上下文，或在前序投影里把 `live` / `interrupted` 打到思考行与内联 `<think>` 的 `assistant` 行上。
- 写明 `segmentFinal === true` 会结束该回合内的思考。

#### R4-I2 `MainChatRow` 丢掉了 `index`，现有渲染还靠它抑制内联思考

**问题**
- 现有 `ToolPanelRow` 的 item 行带 `index`（`toolPanel.ts:363-365`）。
- `ChatRow` 用 `thinkingBefore(items, row.index)` 取原生 `reasoning`（`App.tsx:5201`）；`thinkingBefore` 按原始 `items` 下标向前找同轮 `thinking`（`App.tsx:6860-6870`）。
- 设计稿 `:153` 的 `MainChatRow` item 行只保留 `item` 与可选 `suppressInlineThinking`。§4.3 说要改 `thinkingBefore` 调用点，但没写改完后如何找回原始下标。

**建议**
- `MainChatRow` 的 item 行保留 `index`；或写明用 `items.findIndex(item => item.id === row.item.id)`，并给出迁移后的 `ChatRow` props（`reasoning`、`live`、`suppressInlineThinking`）。

#### R4-I3 末步吸收的虚拟 `<think>` 行放不进 `run: ToolPanelRow<ChatItem>[]`

**问题**
- 设计稿 `:155-156` 把过程组 `run` 定为 `ToolPanelRow<ChatItem>[]`。
- `:381-382` 要求把已完结内联 `<think>` 作为虚拟已完结思考行并入 `run` 尾部。虚拟行不是真实 `ChatItem`；若把原 `assistant` 塞进 `run`，答案气泡会进入过程组。

**建议**
- 给 `run` 增加 `{ kind: "virtual-thinking"; assistantId: number; thought: string; userToggled?: "expand" | "collapse" }`。
- 顶层 `assistant` 行继续带 `suppressInlineThinking: true`，只渲染可见正文。

#### R4-I4 `resolveThinkingContext` 没写如何绑定所属用户回合

**问题**
- 设计稿 `:142-148` 的签名含 `turnFinalByUserId` 与 `turnFinalWithoutUser`，`:209` 的条件 4 要求所属用户回合已终结。
- 规格没有写从 `index` 向前找到已启动 `user`、跳过 `isUnstartedUserItem`，也没有写无 user 时使用 `turnFinalWithoutUser`。
- 现有切段规则在 `toolPanel.ts:452-468`；`hasAssistantTextAfter` 同样跳过未启动用户消息（`thinkingPanel.ts:146`）。若误用当前标签最新回合的终结标志，屏幕上更早的回合会被判错。

**建议**
- 写明与 `projectToolPanels` 相同的 governing-user 查找，覆盖排队、`sendRejected`、`notStarted`。

#### R4-I5 历史配对核心仍是散文，且 §7.3.4 与现实现不一致

**问题**
- 设计稿 `:111`、`:424-430`、`:495` 要求共用配对核心，但只出现「共用配对核心」与 `pairHistoryDetailRecords`，没有函数签名和中间结果类型。
- `:430` 写 `todo_write` 按 `callId` 集合与无 `callId` 计数器双路吸收。当前实现只在 `callId !== undefined` 时记入 `todoCallIds`（`sessionChannel.ts:426`），吸收也只走该集合（`:443`）。无 `callId` 计数器只用于 `result_present`（`:384`、`:447-449`）。
- 对话流会丢掉配不上的成功孤儿结果（`:501-504` 只为真实失败结果补 note）；设计稿 §7.3.6 要求详情页保留真实孤儿结果。共用核心必须留下未配对结果，两条投影再分叉。

**建议**
- 给核心函数命名，例如 `pairSessionDetailRecords(records) -> PairingResult`，列出吸收、跳过、孤儿记录。
- 写明「无 `callId` 的 `todo_write` 保持今日行为」，或声明这是有意变更。
- parity 测试按当前 `historyItemsFromRecords` 行为断言，避免新核心擅自给待办补计数器。

#### R4-I6 会话 `cwd` 接线与现有 App 状态不符

**问题**
- 设计稿 `:302` 写 `session.new` / `session.send` 返回时同步写入响应式 `sessionCwds` 状态表。
- `session.new` 确实返回 `{ sessionId, cwd }`，并由 `rememberMinted` 写入 `sessionCwdRef`（`App.tsx:891-895`）。
- `SessionSendResult` 没有 `cwd`（`App.tsx:474-480`）。
- 现有查找是 `lookupSessionCwd(sessionId, sessions, sessionCwdRef)`（`outcomeCheck.ts:208-218`），再回退项目根 / 工作区。`sessionCwdRef` 不是响应式状态；只从 ref 计算摘要时，铸造完成后界面不会自动刷新。

**建议**
- 复用 `lookupSessionCwd` 与项目根 / `workspaceRoot` 回退。
- 若摘要必须在铸造后立刻从绝对路径变成相对路径，再把 minted map 提升为 state。
- 删掉 `session.send` 返回 `cwd` 的说法。

#### R4-I7 URL userinfo 剥离写成了字符串形态，没有解析契约

**问题**
- D10 要求剥除 `user:pass@`。设计稿 `:89` 写的是 `scheme://user:pass@host`，`:476` 的测试也只覆盖这一种。
- 未规定使用 URL 解析器，也未覆盖 `http://user@host`、编码凭据、IPv6（`http://user:pass@[::1]/`）、协议相对 `//user:pass@host`、非 URL 字符串。
- 折叠行与悬停 `title` 会一直露出该目标。只匹配 `scheme://user:pass@` 的正则会漏掉常见凭据形态。

**建议**
- 能 `new URL` 时，若 `username` 或 `password` 非空，输出不含 userinfo 的 `origin + pathname + search + hash`。
- 解析失败则原样保留。
- 补 IPv6、仅用户名、编码凭据、协议相对 URL 的夹具。

#### R4-I8 外层滚动的「内容增长」信号仍无法唯一实现或测试

**问题**
- 设计稿 `:239-241` 把增长信号写成「如内容签名或增长计数」。
- 未规定 `tool/end`、思考 token 追加、卡片插入、纯状态更新算不算增长。
- `:496` 的滚动测试因此没有唯一 oracle：一种实现仍可能在面板状态变化时跳底，另一种实现可能在单次超过 48px 的卡片插入时不跟随。

**建议**
- 定义单调计数器，只在转录内容追加、流式更新或替换时递增。
- 列出排除项：`userToggled` / `panelToggled` / `groupToggled`，以及过程组收拢。

#### R4-I9 §10.1 漏了会被新标题、默认展开和播报改掉的现有断言

**问题**
- 设计稿 `:483-505` 更新了思考、默认展开与两份 CDP 脚本，但没有列出这些现有断言：
  - 旧标题 `工具 · {状态} · N 项调用`（`toolPanel.spec.ts:128`、`:170-174`、`:282`）；
  - 运行中单工具默认展开（`toolPanel.spec.ts:181`）；
  - 组件播报等于 `panel.title`（`ToolPanel.tsx:23`，`ToolPanelComponent.spec.ts:198-203`）；
  - 右栏夹具标题 `工具 · 正在执行 · 1 项调用`（`ProgressPanelComponent.spec.ts:40`）；
  - CDP `FACTS` 仍从标题解析 `N 项调用`（`huaanwork-accept-per-step-board.mjs:14`）。设计稿已要求改读 `data-tool-count`，但 §10.1 第 5 条没有点名这处 `counts` 解析。
- 不列入迁移清单时，`corepack yarn test` 会失败，或实施者会在没有规格 oracle 的情况下改测试。

**建议**
- 把上述文件与新的 title / announcement / `data-tool-count` 断言写入 §10.1 迁移清单。

### 7.4 Minor

| 编号 | 问题 | 建议 |
| --- | --- | --- |
| R4-M1 | 设计稿 `:341` 写默认 bundle 发货 `job_output` / `job_list` / `job_kill`、`schedule_*`、`interrupt_agent` / `list_agents` / `send_message`。HuaAnWork profile 已禁用 `jobs` / `tool-jobs`（`profile.ts:1660-1661`）；`list-agents` 保持关闭（`profile.ts:1638`）；默认 allow 不含 `send_message` / `list_agents`（`present-as.cordis.spec.ts:130-131`）；本包源码无 `schedule_create` 等符号。兜底 `执行工具 · {工具名}` 仍然安全 | 按 HuaAnWork 实际暴露面改写「随包发货」清单，避免后续按这些名字补映射 |
| R4-M2 | §5.3 写路径相对化「语义对齐上游」并兼容 Windows / UNC，但未规定工作区外路径、尾部分隔符、混用分隔符与大小写 | 钉死 POSIX 前缀剥离规则；Windows 本波不作为关闭条件，仍应避免文件名展示漂移 |
| R4-M3 | 设计稿 `:200` 要求 `historyToChatItems` 给 `thinking` 与 `assistant` 统一打 `historical: true`。当前只给 `thinking` 打标（`App.tsx:4598-4600`），`assistant` 没有该字段。恢复会话通常已被 `historicalTurnFinalByUserId` 判为终结 | 给 `assistant` 补 `historical`，或写明 HistoryDetailPane / 恢复标签如何传入该标志 |
| R4-M4 | §6.3 `:391` 写「`run` 之后已出现需用户介入的交互卡片」。若读成「紧邻其后」，旁白隔开后再出现 `ask` 时，前序 `run` 会一直等到回合终结才收拢。D8 的表述更宽 | 改成「同一用户回合内、该 `run` 之后的任意位置」 |
| R4-M5 | 设计稿 `:86-87` 写 `bridge.ts`，实际路径是 `src/huaanwork-guardrails/bridge.ts`。`App.tsx` 的 `ToolCard`（`:325-347`）与早到 `tool/start` 缓冲（`:2287-2293`）也必须透传 `summaryFields` | 补目录与这两处透传点 |
| R4-M6 | 设计稿 `:191` 把空预览等同于 `shouldRenderThinking === false`。当前谓词是 `thought.trim().length > 0`（`thinkingPanel.ts:86-88`）。只含 Markdown 标记的思考会从「仍渲染面板」变成「不渲染」 | 标成行为变更，并补迁移测试；或保持现谓词，允许空预览 |
| R4-M7 | §4.2 切行用 `/\r?\n/`，直播规则写「原文含换行符 `\n`」 | 写明直播规则与切行共用同一 splitter |
| R4-M8 | §5.4 `:347` 已拆开单条异常态的视觉徽标与摘要，但未规定按钮的无障碍名称是 `panel.title`（`失败 · 修改 App.tsx`）还是可见徽标加摘要 | 写明 accessible name 的取值 |

### 7.5 需要 Owner 决策的点

本轮无新的产品分叉。D8 / D9 / D10 / D11 保持不动。`R4-I5` 默认保持今日 `todo_write` 无 `callId` 行为；若要改成双路计数器，需另作裁定。

### 7.6 修订后复核项

- `R4-I1`–`R4-I9` 逐项在规格中有对应改动，且 §10.1 测试清单随之更新。
- `groupProcessRows` / `resolveThinkingContext` / 历史配对核心的输入足以执行 §4.3 与 §6。
- `MainChatRow` 能恢复 `thinkingBefore` 所需下标，虚拟思考行有独立类型。
- §5.3 的 `cwd` 来源与现有 `lookupSessionCwd` 一致。
- URL 脱敏有解析契约与夹具。
- 内容增长信号有可测试定义。
- `R4-M1` 的随包工具清单与 HuaAnWork profile 一致。
- 规格修订后提交；源码基线 `ac8cd9cd7b` 不变。

## 8. 第四轮校准复核（Qoder 独立核实，2026-12-26）

逐条对照源码与第三轮修订稿核实后，§7 主干采信，已据校准意见修订规格（见设计稿 §14）。判决与证据：

**Important 9 项基本全成立**：
- R4-I1～I4：§3.5 签名确有契约洞——`groupProcessRows(toolRows,{connectionLost})` 算不出思考 `live`；`MainChatRow` item 行丢 `index`，而 `ChatRow` 靠 `thinkingBefore(items,row.index)`（`App.tsx:5201`、`:6860-6871`）；虚拟行塞不进 `run: ToolPanelRow<ChatItem>[]`；governing-user 绑定未写（切段规则 `toolPanel.ts:452-468`）。
- R4-I5 事实错误：当前 `todo_write` 吸收只走 callId 集合（`sessionChannel.ts:426`/`:443`），无 callId 计数器只用于 `result_present`（`:384`/`:447-449`）；孤儿结果 `:501-504` 只补失败 note。第三轮 §7.3.4「双路吸收」误述属实。
- R4-I6 事实错误：`SessionSendResult` 无 cwd（`App.tsx:474-480`），现有 `sessionCwdRef`（ref，`:891`）+ `lookupSessionCwd`（`outcomeCheck.ts:208-218`）；第三轮「session.send 返回 cwd + 响应式 sessionCwds」虚构属实。
- R4-I9 漏列旧断言全核实：旧标题（`toolPanel.spec.ts:128/170-174/282`）、运行中单工具默认展开（`:181`）、播报=panel.title（`ToolPanel.tsx:23`、`ToolPanelComponent.spec.ts:198-203`）、右栏夹具（`ProgressPanelComponent.spec.ts:40`）、CDP counts 解析（`per-step-board.mjs:14`）。
- R4-I7/I8 成立（URL 字符串形态无解析契约、增长信号仍举例），列 Important 偏严但合理，不降级。

**Minor 校准**：R4-M1 成立且纠正第三轮自身错误——`jobs`/`tool-jobs` 禁用（`profile.ts:1660-1661`）、list-agents 关闭、默认 allow 不含 `send_message`/`list_agents`（`present-as.cordis.spec.ts:130-131`）、`schedule_*` 不在 ALLOWED_TOOLS；M2/M3（`historical` 只打 thinking，`App.tsx:4598`/`:4600`）/M5（`ToolCard` `App.tsx:325-347` 无 summaryFields）/M6（`shouldRenderThinking=thought.trim().length>0`，`thinkingPanel.ts:86-88`）/M8 成立；M7 trivial；M4 略夸大（§6.3 已写「同一用户回合内 run 之后」，本非紧邻）。

**评审自身小瑕**：§7.1 `PLATFORM_MODULES（platform.ts:8-15）` 行号偏（实跨 8-18），计数 11 正确；M5 buffer 子点冗余（`App.tsx:2287-2293` 整条存 RpcEvent，summaryFields 自动保留，真正缺口在 ToolCard 映射）；M4 措辞本已宽。

**元批评公平**：第三轮 §13「I-1–I-5 全部成立并已修订」过度声称闭合，I-1/I-3/I-4 当时仅方向性修订；已在设计稿 §13.1 撤回、§14 补齐。

**Owner 裁定**：本轮无新产品分叉，D8–D11 不动；R4-I5 默认保持今日 `todo_write` 无 callId 行为（改双路计数器需另裁）。

**门禁**：规格修订后 `node scripts/check-whitespace.mjs` 通过（EXIT=0）。源码未改，基线 `ac8cd9cd7b` 不变；修订后另做独立自审一轮再提交。
