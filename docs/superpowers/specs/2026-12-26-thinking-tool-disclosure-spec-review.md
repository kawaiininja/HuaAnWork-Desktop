# 思考与工具披露行改版设计规格评审

- 日期：2026-12-26
- 评审对象：[2026-12-26-thinking-tool-disclosure-design.md](./2026-12-26-thinking-tool-disclosure-design.md)（工作区当前版本；相对 `HEAD = ac8cd9cd7b` 有未提交改动，约 676 行 diff）
- 评审方式：逐节对照 `dsh-plugin-huaanwork/` 当前源码；未运行测试与类型检查
- 结论：**需修订后再进入实施计划**。Critical 0 项，Important 5 项，Minor 9 项。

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
