# 《思考与工具披露行改版（方案二）》实施计划评审意见（Plan Review）

- **日期**：2026-12-26
- **审阅目标**：[`2026-12-26-thinking-tool-disclosure-redesign.md`](./2026-12-26-thinking-tool-disclosure-redesign.md)（工作区未跟踪新文件，4314 行，Task 1–12）
- **对照基准**：
  - 设计规格（已提交定稿）：[`2026-12-26-thinking-tool-disclosure-design.md`](../specs/2026-12-26-thinking-tool-disclosure-design.md)（684 行，D1–D11、§3–§12、§14 第四轮校准）
  - 规格评审校准记录：[`2026-12-26-thinking-tool-disclosure-spec-review.md`](../specs/2026-12-26-thinking-tool-disclosure-spec-review.md)
  - 计划评审先例与严重度口径：[`2026-12-26-cool-neutral-palette-plan-review.md`](./2026-12-26-cool-neutral-palette-plan-review.md)、[`2026-12-06-knowledge-base-m2-3-plan-review.md`](./2026-12-06-knowledge-base-m2-3-plan-review.md)
  - 仓内事实：`dsh-plugin-huaanwork/src/client-huaanwork/{App.tsx,logic/sessionChannel.ts,logic/toolPanel.ts,logic/commandOutcome.ts}`、`tests/client-huaanwork/sessionChannel.spec.ts`
- **代码基线**：外层仓库 `HEAD` `4ccbaf44b92485315888ac26944939c9fb5db361`（`feat/cool-neutral-palette`，领先 `origin/feat/cool-neutral-palette` 3 个提交）。计划自述源码基线 `ac8cd9cd7b`、当前 HEAD `4ccbaf44b9` 仅文档。`ac8cd9cd7b..4ccbaf44b9` 只新增/修订规格与规格评审文档，`dsh-plugin-huaanwork/` 源码一致。上游子模块只读引用，本轮未改动。
- **工作树边界**：评审时工作区仅有未跟踪计划文件。规格与规格评审已在 HEAD。本评审文档为本次新写入。
- **评审方法**：按 `requesting-code-review` 派发只读 `general-purpose` 子代理，对照已提交规格审核计划全文，并打开计划引用的源文件与测试文件核对锚点。控制器随后独立反证全部承重结论：检索计划中 `summaryFields` / `ToolCard` / `historyToChatItems` 落点；用当前 `historyItemsFromRecords` 重放 Task 7 夹具；核对 `ChatItem.thought` 与 Task 8 夹具字段；核对中断思考组件测试与 `ThinkingPanel.flip`；核对 Task 10 测试与 `App.tsx` 直接 `setChatTabs` 插入点；并校准子代理的严重度。未修改计划、规格或实现文件，未创建提交。
- **首轮判定（2026-12-26）**：**`ITERATE`（未达到可实施质量基准，暂不按 Task 1→12 执行）。** 阻断 **2** 项（`B-1`、`B-2`）/ 同轮应补 **5** 项（`I-1`～`I-5`）/ 不阻断 **5** 项（`N-1`～`N-5`）/ 待 Owner 拍板 **1** 项（`R-1`）。**0** 项要求推翻总体方向（非 NO-GO）：方案二、D8 方案 A、D9 有意变更、D10 只剥 URL userinfo、D11 行附带回合身份、共用历史配对核心、`contentRevision` 滚动 oracle，这些选择与规格一致；Task 1–3 的纯模块与宿主提取、D11 投影、D9 收尾签名主体可执行。问题集中在直播/恢复历史未把 `summaryFields` 写入 `ToolCard`、配对核心改写今日再配对行为，以及若干任务测试按计划原文无法变绿或覆盖不到规格点名断言。
- **当前准入**：**`ITERATE`**。该判定只针对计划文本是否达到可实施质量，不代表代码实现、测试、构建产物或真机走查已通过。

严重度口径（沿用本仓库计划评审先例，按本轮「披露行改版」范围改写）：

- **阻断（B / Blocker）**：按计划写出的步骤执行，会让规格点名的主路径能力落空，或静默改写今日对话流历史配对；且计划列出的测试与收尾检查发现不了，或测试本身按错误期望钉死新行为。
- **同轮应补（I / Important）**：规格点名的行为、测试或任务自洽性缺失，实施时会迫使执行者临场发挥，或使「每个 Task 结束全仓 typecheck+test 必须绿」无法成立。
- **不阻断（N / Minor）**：接口注释、测试桩、证据路径或脚本读字段可以更严，不改变主链路是否可按修订后的计划执行。
- **待裁定（R）**：规格散文与今日源码不一致，需要 Owner 决定保持今日行为还是改规格。计划若继续口头声称「对齐今日」同时按另一套规则实现，仍按 `B-2` 阻断。

与会话评审用语的对应：会话中的 Critical / Important / Minor 分别落为本文的 B / I / N。会话结论「可以开工？否」对应本文 `ITERATE`：方向保留，`B-1`、`B-2` 未写入计划前不得开工。

---

## 1. 已对齐、可保留的部分

以下均经控制器读计划、读码或实跑核实，修订计划时不必重做：

1. **交付边界与双编译约束抄写准确。** 计划 Global Constraints 禁止改 `deepseek-harness/`、禁止 `toolSummary.ts` 导入 `@deepseek-ai/*` 或 `node:*`、要求省略值为 `undefined` 的可选键，与规格 §3.2、`vite.client.config.ts` 外部化、`tsconfig.json` 的 `exactOptionalPropertyTypes` / `noUncheckedIndexedAccess` 一致。
2. **第四轮规格签名大体落到任务。** D11 `userId` / `segmentFinal`（Task 4）、`resolveThinkingContext` 扫原始 `items` 与 governing-user 跳过未启动 user（Task 5）、`MainChatRow` 保留 `index`、`virtual-thinking`、`groupProcessRows` context（Task 8）、`pairSessionDetailRecords` / `PairingResult` / `orphanResults`（Task 7）均有对应接口与实现片段。
3. **D8 / D9 / D10 产品规则有测试落点。** 旁白不中途收拢、D9 触发集含 `subagent-run` / 确认卡、URL userinfo 夹具（含仅用户名、编码凭据、IPv6、协议相对、`git://` opaque origin、`file://` 解析失败）写在 Task 1 / 5 / 8。控制器用 Node 复核：`new URL("//user:pass@host/p", "http://localhost")` 的 origin 为 `http://host`，剥除后 `http://host/p` 与 Task 1 期望一致；`git://user:pass@host/repo` 的 `origin` 为 `"null"`；`file://user:pass@host/p` 抛 `Invalid URL`。
4. **R4-I9 旧断言迁移清单基本按符号名列出。** Task 4 列出旧标题 `工具 · {状态} · N 项调用`、运行中单工具默认展开、右栏夹具标题；Task 6 改播报为 `ANNOUNCEMENT_TEXT`；Task 11 改 CDP `FACTS.counts` 读 `data-tool-count`。
5. **当前源码接缝与计划引用一致。** `commandOutcome.ts:63` 的 `TOOL_LABEL_MAX_CHARS = 200`；`App.tsx:325-347` 的 `ToolCard` 尚无 `summaryFields`；实时 `tool/start` 映射在 `App.tsx:5894-5906` 只拷 `args` / `command`；`historyToChatItems` 在 `App.tsx:4557-4576` 同样不拷该字段；早到缓冲 `App.tsx:2287-2291` 整条暂存事件；`ChatItem` 思考正文在 `thought`（`App.tsx:373`）；`ToolPanelItem` 非 tool 变体只有 `text?`（`toolPanel.ts:48`）；`historyItemsFromRecords` 配对在 `sessionChannel.ts:463-491`。
6. **Task 9 只读详情若直接读 `SessionDetailRecord.summaryFields` 可以显示文件名。** 计划 Task 9 的 `toolCallSummary` 调用已传入 `call.summaryFields`（plan:3869-3874）。这不能替代主对话、右栏和恢复历史的 `ToolCard` 透传，见 `B-1`。
7. **无 `callId` 结果匹配「含带 callId 的 call」这一条，计划跟了今日源码，没有跟规格散文。** plan:2481 写明以代码为准。规格散文问题见 `R-1`，不单列为计划漏改。
8. **hidden 结果保持 call 开放，与今日一致。** 今日 `sessionChannel.ts:471` 对 `synthetic === "hidden"` 执行 `continue`，不改 `hasResult`。计划核心 plan:2677 同样 `return` 且不 splice。Task 7 第二条 hidden 夹具（plan:2562-2573）期望后续无 `callId` 结果配上仍开放的 read，与今日行为一致。
9. **TDD 骨架真实。** 12 个 Task 均按失败测试 → 实现 → 定向测试 → 全量 typecheck/test → 显式路径提交排列。Task 1/2 纯模块、Task 3 宿主新字段客户端暂忽略，依赖顺序可执行。
10. **计划 Self-Review 的「无缺口」不作为闭合证据。** plan:4302 声称规格覆盖无缺口。`B-1`、`B-2` 与 `I-1` 表明该自评过度声称，修订计划时不得沿用。

## 2. 阻断项（B — 必须先修订计划，否则不可开工）

### B-1【透传缺口】主对话、右栏进度、恢复历史不会把 `summaryFields` 写入 `ToolCard`

- **位置**：规格 §3.2 规则 2（R4-M5）、完成判据 §12.1；计划 File Structure plan:57 声称改 `App.tsx` 的 `ChatItem`/`ToolCard` 字段、事件映射透传、`historyToChatItems`；Task 3 Interfaces plan:956 写「客户端 Task 4/5 透传消费」。
- **实证**：
  - 全文检索 `ToolCard`，计划只在 File Structure plan:57 出现一次。Task 4 只给 `toolPanel.ts` 的 `ToolPanelCard` 增加 `summaryFields`（plan:1079、1191），App 步骤只做 cwd 接线（plan:1243-1259）。
  - Task 5 的 `historyToChatItems` 只改 assistant 分支补 `historical: true`（plan:1848-1851）。
  - Task 7 让 `HistoryChatItem` tool 带上 `summaryFields`（plan:2719、2791），但 App 的 `historyToChatItems` 仍按今日字段表构造 `ToolCard`。
  - Task 8 / 10 的 App 步骤分别改渲染循环与滚动，没有补这三处透传。
  - 当前源码：`ToolCard`（`App.tsx:325-347`）无该字段；直播映射（`App.tsx:5894-5906`）与历史映射（`App.tsx:4557-4576`）只拷 `args` / `command`。
- **问题**：长 `write` / `edit` / `str_replace_editor` 的原始参数序列化后普遍超过 200 字。宿主 `formatToolArguments` 截断后，客户端对 `args` 做 `JSON.parse` 失败。规格因此要求截断前抽出 `summaryFields`，并由 App 写入 `ToolCard`，`projectToolPanels` 才能读到。按现计划执行后：
  1. 主对话与右栏进度的直播卡没有 `summaryFields`，折叠行退回 `修改文件 · write` 一类无文件名文案。
  2. 恢复历史会话经 `historyToChatItems` 同样丢字段。
  3. 只读历史详情 Task 9 直接读记录上的 `summaryFields`，三处界面不一致。
  4. 早到 `tool/start` 虽整条留在 `pending.buffered`，出队仍走同一 `ToolCard` 映射；映射不拷字段则缓冲也保不住展示。
- **为何现有检查发现不了**：Task 3 测试只断言线缆事件和 `detailRecords` 带字段。Task 4 测试直接在 `ToolPanelCard` 夹具上放 `summaryFields`（plan:1151），不经过 App 映射。Task 7 只保证 `HistoryChatItem` 带字段。全仓 test 可以绿，D2 主路径仍然失败。
- **修法**：
  1. 在 Task 4（投影开始消费 `card.summaryFields` 之前）增加 App 步骤：`ToolCard` 增 `summaryFields?: ToolSummaryFields`；实时 `tool/start` → `ToolCard` 映射拷贝 `event.summaryFields`；`historyToChatItems` 拷贝 `item.summaryFields`。早到缓冲出队必须走同一映射。
  2. 补一条接线测试：构造超过 200 字、且 `file_path` 在 JSON 末尾的直播 `write`/`edit`，断言主对话或投影摘要仍显示文件名。
  3. 修正 Task 3 Interfaces「Task 4/5 透传消费」为实际承担该步骤的任务编号。
  4. File Structure 已列的 App 透传必须在对应 Task 的 Files / Steps 中出现，不得只写在总表。

### B-2【历史配对】共用核心在 `interrupted` / `resultMissing` 后关闭 call，对话流不再保持今日再配对

- **位置**：规格 D6、§7.3「对话流沿用今日行为」、§7.3.5「严格对齐 `historyItemsFromRecords`」；计划 Task 7 配对语义 plan:2477-2483、核心实现 plan:2670-2685、夹具期望 plan:2511-2528 与 plan:2546。
- **实证**：
  - 今日实现对 `synthetic === "interrupted" | "resultMissing"` 写入诚实状态，但保持 `hasResult: false`（`sessionChannel.ts:472-491`）。既有测试钉死这一点：`sessionChannel.spec.ts:99-101` 期望 interrupted 卡 `[hasResult, interrupted, ...] = [false, true, ...]`；`:115-117` 期望 resultMissing 卡 `hasResult === false`。
  - 无 `callId` 结果按 `hasResult === false` 匹配当前回合最早未配对普通 call（`sessionChannel.ts:466-467`）。因此 interrupted / resultMissing 卡仍可被后续结果配上。
  - 计划核心在配上这两种 synthetic 后执行 `openCalls.splice(...)`（plan:2678-2685），后续结果再也配不上该卡。
  - 控制器用 Task 7 夹具（plan:2497-2519）重放**当前** `historyItemsFromRecords`，得到：
    - `read`：`hasResult: true`，`output: "内容"`
    - `bash`：`hasResult: true`，`output: "无 callId 结果"`（中断卡被后面的无 `callId` 结果配上，不再保持 `interrupted`）
    - `grep`：`hasResult: false`，`resultMissing: true`
    - `glob`：`hasResult: false`，`resultMissing: true`
    - `web_fetch`：`resultMissing: true`
  - 计划断言相反：核心期望 `["bash", "interrupted"]`、`["glob", "done"]`，且 glob 的 result 文本为 `无 callId 结果`（plan:2524-2528）；对话流投影期望 `tools[1].interrupted === true`（plan:2546）。夹具注释「hidden 后的 glob 仍未配对」（plan:2511）只在核心先关闭 interrupted / resultMissing 卡时成立。
- **问题**：计划口头要求「严格对齐今日 `historyItemsFromRecords`，parity 测试钉死」，实现与期望却按「synthetic 中断/缺失后关闭该卡」编写。现有 `sessionChannel.spec.ts` 没有覆盖「interrupted 之后再来一条无 `callId` 结果」这一组合，重构后定向测试可以按计划的新期望变绿，恢复历史的对话流已经变了。只读详情页也会继承同一核心，中断行与后续结果的配对一起漂移。
- **修法**：
  1. 核心对 `interrupted` / `resultMissing` 只更新行状态，**不**从 `openCalls` 移除，使后续结果仍可按今日 `hasResult === false` 再配对。hidden 继续保持开放。
  2. 用当前 `historyItemsFromRecords` 重放 Task 7 夹具，把真实输出写入计划期望；禁止先写核心再倒推「今日行为」。
  3. 对话流投影测试必须断言今日结果：该夹具下 `bash` 得到 `无 callId 结果`，`glob` 保持 `resultMissing`。
  4. 若 Owner 裁定改为「synthetic 后关闭该卡」，走 `R-1`，先改规格再改计划；在裁定前不得把新行为写成今日行为。

## 3. 同轮应补项（I — 修订计划时一并写入正文）

### I-1【夹具字段】Task 8 测试用 `text` 构造思考行，实现读取 `thought`

- **位置**：plan:2860-2861 的 `thinking()` 助手、plan:3011、plan:3058；实现 plan:3198 `shouldRenderThinking(item.thought ?? "")`；渲染 plan:3452 `thought={item.thought ?? ""}`。
- **实证**：`ChatItem` 思考变体字段是 `thought`（`App.tsx:373`）。`ToolPanelItem` 非 tool 变体只有 `text?`（`toolPanel.ts:48`）。Task 8 测试把 items 标成 `ToolPanelItem[]`，思考行写成 `text: "想"`。`isMergeable` 读 `item.thought`，空串使 `shouldRenderThinking` 为 false，思考行不可归并。`test("live thinking never merges; finished runs collapse on turn final")` 在追加工具且回合终结后期望出现过程组（plan:3016-3019），按现夹具不会收拢。
- **影响**：计划声称每个 Task 结束全仓 test 必须绿（plan:65）。Task 8 按原文执行时，过程组用例会失败。App 直播路径传入真正的 `ChatItem[]` 时 `thought` 存在，生产路径与测试路径字段不一致，执行者会临场改测试或改实现。
- **修法**：Task 8 夹具改为 `thought`；同时把 `ToolPanelItem` 思考相关可选字段补成与 `ChatItem` 可赋值的形状（至少 `thought?`、`historical?`、`interrupted?`、`userToggled?`），或把 Task 8 测试明确标成与 App 相同的条目类型。`resolveThinkingContext` 已读 `current.thought`（plan:1683-1684），夹具必须与之对齐。

### I-2【测试自相矛盾】中断思考组件测试在点击后仍断言收起

- **位置**：plan:1543-1553；`ThinkingPanel` 点击处理 plan:1786-1810；规格 §4.3 默认展开与手动优先。
- **实证**：用例挂载两个 `live: false` 面板，其中第二个 `interrupted: true`，然后 `buttons[0]!.click(); buttons[1]!.click()`，再断言中断按钮 `aria-expanded === "false"`。计划中的 `flip` 在点击时切换开合；无 `onToggle` 时写入 `localToggle`。规格规定 `userToggled === "expand"` 时展开，中断只决定默认收起。
- **影响**：按计划实现的组件无法让该测试变绿。若执行者为让测试通过而禁止中断行展开，会违反 §4.3 手动优先。
- **修法**：点击前断言两行默认 `aria-expanded="false"` 且中断行含 `已中断`；点击后允许中断行展开，徽标仍在。`useId()` 唯一性可在展开后继续断言两个 body id。

### I-3【测试缺口】§10.1.4 外层跟随滚动没有以 `contentRevision` 为 oracle 的 App 级测试

- **位置**：规格 §4.4、§10.1.4、R4-I8；计划 Task 10 plan:4006-4043。
- **实证**：Task 10 新增两条测试只检查 `handleEvent` 是否给 `setItems` 传入 `{ growth: false }` 或默认 `undefined`。`chatScroll.spec.ts` 在 Task 5 只测 `isPinnedToBottom` / `shouldFollowContent` 两个纯函数。规格点名的行为都没有测试：粘底时单次追加超过 48px 仍跟随；用户上滚后流式增量不抢回；纯开合与过程组收拢不递增、不跳底；收拢导致 `scrollHeight` 骤减时不强制滚动；切标签或发送新消息无条件滚到底。
- **影响**：`contentRevision` 接错或 effect 仍依赖 `items` 时，Task 10 定向测试仍可通过。§10.3 第 4 条真机走查不能替代规格要求的单测 oracle。
- **修法**：增加 App 或抽出的滚动控制器测试，以 `contentRevision` 为唯一 oracle，覆盖规格 §10.1.4 列出的各条。`handleEvent` 的 growth 选项测试可保留，但不能当作滚动验收。

### I-4【清单不全】`contentRevision` 递增点漏掉直接 `setChatTabs` 的转录插入

- **位置**：规格 §4.4「新条目追加……卡片/附件/artifact」；计划 Task 10 递增点清单 plan:3998-4003。
- **实证**：清单列出 `noteTab`、确认卡、artifact、`send()` 用户消息、运行卡等。当前 `App.tsx` 还有不经过 `noteTab` / `setChannelItems` 的内容插入，包括：
  - 宿主退出脚注 `App.tsx:2742-2750`
  - 发送失败脚注 `App.tsx:4118-4133`
  - 用户停止后的「已停止」`App.tsx:4185-4193`
  - 退出计划模式脚注 `App.tsx:4442-4456`
- **影响**：这些路径插入 note 后 `contentRevision` 不递增，粘底用户不会跟随。计划写「实现后 grep 复核无遗漏」，但清单本身已漏，执行者按清单接线仍会漏。
- **修法**：对照 `App.tsx` 全部会追加转录条目的 `setChatTabs` 调用，把漏点补进清单；或规定内容写入走单一 helper，由 helper 统一 `noteContentGrowth()`。开合、排队标记、`applyTurnFinalToTabs` 继续排除。

### I-5【测试缺口】`HistoryDetailPane` 测试未覆盖规格点名的待办与 hidden 边界

- **位置**：规格 §10.1.4「`result_present` 与无 `callId` `todo_write` 过滤不串位」；§7.3.5 / §10.1.4 要求 hidden；计划 Task 9 夹具 plan:3679-3690。
- **实证**：Task 9 的 `RECORDS` 含 interrupted、无结果 grep、`result_present` 失败和成功孤儿，不含无 `callId` 的 `todo_write`，也不含 `synthetic: "hidden"`。Task 7 核心夹具含这两类记录，但详情页组件测试没有渲染它们。
- **影响**：详情页若把无 `callId` 待办结果误配到普通工具，或把 hidden 正文渲染出来，Task 9 测试仍可通过。
- **修法**：扩展 `HistoryDetailPane.spec.ts` 夹具，断言无 `callId` 待办快照或 `历史待办无法解析`、hidden 正文不出现、对应 call 保持 `结果未记录`，且不与 `result_present` 失败提示串位。

## 4. 待 Owner 拍板（R）

> 这项决定 `B-2` 的修法方向。未裁定前，计划必须按今日源码保持再配对，不得把关闭卡写成既有事实。

### R-1 历史配对：规格散文、今日 `hasResult`、以及 synthetic 之后是否允许再配对

- **规格散文**：§7.3.5 写无 `callId` 结果匹配「最早未配对的**无 `callId`** 普通 `tool-call`」。今日代码匹配当前回合内最早 `hasResult === false` 的普通 call，**包括带 `callId` 的 call**（`sessionChannel.ts:466-467`；`sessionChannel.spec.ts:129-143`）。计划 plan:2481 已声明以代码为准。
- **今日再配对**：interrupted / resultMissing 卡保持 `hasResult: false`，后续结果可以再次配上。规格把这两种 synthetic 写成已结算展示状态，没有写「关闭后再也不配」。
- **选项 A（建议）**：保持今日行为。规格 §7.3.5 改成与 `sessionChannel.ts` 一致：无 `callId` 结果匹配回合内最早仍开放的普通 call；interrupted / resultMissing 展示诚实状态，但卡仍开放。计划按 `B-2` 修法改核心与期望。
- **选项 B**：Owner 裁定 synthetic 中断/缺失后关闭该卡，后续结果不再配上。这是有意行为变更，须改规格 D6 / §7.3、补迁移说明，并重写 Task 7 期望。不得继续声称「对齐今日」。
- **建议**：选 A。本波目标是抽出共用核心并保持对话流今日行为；关闭卡会改变恢复历史的配对结果，超出「严格对齐」承诺。

## 5. 不阻断项（N）

### N-1 `pairHistoryDetailRecords` 丢掉规格中的 `cwd` 参数

- **位置**：规格 §3.3 / §7.3 写 `pairHistoryDetailRecords(records, view.cwd)`；计划 plan:2474 改为单参数，cwd 由组件传给 `toolCallSummary`。
- **修法**：保持单参数可以，但须在 Task 7 / 9 接口注明这是有意拆分，避免执行者按规格签名去改核心。

### N-2 Task 4 的 D11 兼容用例仍是注释桩

- **位置**：plan:1160-1166。
- **问题**：`progressPanel.spec.ts` 追加用例只有注释，没有可执行断言。计划 Self-Review 称「给出明确构造方法」，与代码块不符。
- **修法**：写入完整测试：同一 `toolRows` 跑两次 `selectProgressPanelModel`，第二次给每行附加 `userId` / `segmentFinal`，断言输出 `deepEqual`。

### N-3 M-7 只测了看板级 `panelToggled`，没有组件级子项局部展开

- **位置**：规格 §5.2 / §10.1.3；计划 plan:1131-1146。
- **问题**：投影测试覆盖了 `count` 1→2 后 `panelToggled === "expand"` 仍展开。规格还要求：单条态直达详情在切到多条后，子项参数/结果局部展开从收起开始。
- **修法**：在 Task 6 组件测试补一条：单工具展开详情后追加第二工具，断言子项 `.tool-panel-detail` 默认不挂载。

### N-4 Task 12 证据路径超出计划自述的产品交付边界

- **位置**：计划 Global Constraints 写只改 `dsh-plugin-huaanwork/`；Task 12 创建 `docs/evidence/thinking-tool-disclosure/acceptance.md`（plan:4245）。
- **校准**：证据目录是本仓库既有验收惯例，不构成产品范围膨胀。计划应写明文档/证据提交不属于产品源码边界，并单独显式 `git add`。

### N-5 CDP 若继续用标题 `textContent` 当 `panel.title`，会与新的可见文案不一致

- **位置**：plan:4159 `titles: panels.map((p) => p.querySelector('.tool-panel-title')?.textContent ?? '')`；规格 §5.4 单工具可见文案是徽标+摘要，`aria-label` 才是 `panel.title`。
- **修法**：若脚本断言标题字符串，改为读 `aria-label`。当前 Task 11 把 `counts` 改到 `data-tool-count`，`titles` 若只作快照记录，至少注明不要用 `textContent` 对 `panel.title`。

## 6. 出口条件

计划可以进入 Task 1 之前，必须同时满足：

1. `B-1` 已写入计划：Task 4（或明确的更早 App 任务）补齐 `ToolCard`、直播 `tool/start` 映射、`historyToChatItems` 三处 `summaryFields` 透传，并补长参数直播文件名测试。
2. `B-2` 已写入计划：核心保持 interrupted / resultMissing 卡可再配对，Task 7 期望改为当前 `historyItemsFromRecords` 的真实输出。若 Owner 选 `R-1` 选项 B，须先改规格，再改计划，且不得再写「对齐今日」。
3. `I-1`～`I-5` 已写入对应 Task：思考夹具字段、中断思考测试、App 级滚动测试、`contentRevision` 漏点、HistoryDetailPane 待办/hidden 夹具。
4. `R-1` 已裁定或明确维持选项 A；规格 §7.3.5 无 `callId` 散文与源码不一致处应一并改正，避免后续执行者按散文「修复」配对。
5. `N-1`～`N-5` 建议一并改掉。它们不单独阻断。

计划、本评审文档修订完成并复审通过之前，准入保持 `ITERATE`。聚焦复审只核对上述写入是否与本文修法一致，不重开 §1 已核实的签名、URL 解析和 hidden 开放卡结论。

## 7. 子代理意见的采纳与驳回

| 子代理意见 | 本文处理 |
| --- | --- |
| App 未把 `summaryFields` 写入 `ToolCard` / 直播映射 / `historyToChatItems` | 采纳为 `B-1`。控制器检索计划全文，`ToolCard` 只出现在 File Structure；并复核 `App.tsx:325-347`、`:4557-4576`、`:5894-5906` |
| 配对核心 splice 掉 interrupted / resultMissing 卡，改变今日再配对 | 采纳为 `B-2`。控制器用 Task 7 夹具重放当前 `historyItemsFromRecords`，确认 `bash` 得到 `无 callId 结果`、`glob` 保持 `resultMissing` |
| Task 8 夹具 `text` 与实现 `thought` 不一致 | 采纳为 `I-1`。控制器核对 `App.tsx:373`、`toolPanel.ts:48`、plan:2861 与 plan:3198 |
| 中断思考测试点击后仍断言收起 | 采纳为 `I-2` |
| §10.1.4 滚动测试未以 `contentRevision` 覆盖 App 行为 | 采纳为 `I-3` |
| `contentRevision` 递增清单漏掉直接 `setChatTabs` 插入 | 采纳为 `I-4`。控制器核对宿主退出、发送失败、停止、退出计划模式四处 |
| HistoryDetailPane 测试漏掉无 `callId` 待办与 hidden | 采纳为 `I-5` |
| Task 4 之后仍有组件测试依赖单工具默认展开 | 不单列。子代理自己降为「Task 4 应跑完整 `ToolPanelComponent.spec.ts`」提醒；计划 Task 4 Step 6 已包含该文件 |
| `pairHistoryDetailRecords` 去掉 `cwd` 参数 | 采纳为 `N-1` |
| `progressPanel.spec.ts` D11 用例是注释桩 | 采纳为 `N-2` |
| M-7 缺组件级子项局部展开断言 | 采纳为 `N-3` |
| Task 12 证据写到 `docs/evidence/` | 采纳为 `N-4`，标明属仓库惯例而非产品范围膨胀 |
| CDP `titles` 仍读 `textContent` | 采纳为 `N-5` |
| 规格 §7.3.5 无 `callId` 散文与源码不符；interrupted 卡今日仍开放 | 采纳为 `R-1`。计划 plan:2481 已跟源码处理无 `callId` 匹配，不把这一条算作计划漏改 |
| 双编译约束、D8/D9/D10/D11 签名、URL 夹具、R4-I9 迁移清单 | 采纳，写入 §1。协议相对 URL 与 opaque origin 由控制器用 Node 复核 |

## 8. 本轮未做的事

- 未修改计划、规格或任何实现文件。
- 未创建 git commit。
- 未运行 `gen:styles`、workspace `typecheck` / `test` 或根目录 `check`。计划尚未实现，基线测试绿灯不能证明修订后的计划可执行。
- 未做真机走查。
- 未把计划 Self-Review 当作闭合证据。

---

## 9. 控制器独立校准与修订落地（2026-12-26，receiving-code-review）

控制器按 `receiving-code-review` 对全部承重结论独立反证（不采信评审自评），结果：**2B/5I/5N/1R 全部成立，无误报**。

**独立反证记录：**
- **B-1**：全文检索计划，`ToolCard` 仅出现于 File Structure 总表（plan:57），无任何任务步骤实现 App 透传；核对 `App.tsx:325-347`（ToolCard 无字段）、`:5894-5906`（直播映射只拷 args/command）、`:4557-4576`（historyToChatItems 同）。证实。
- **B-2**：控制器新建临时 vitest 夹具，用**当前** `historyItemsFromRecords` 实跑 Task 7 夹具（跑后删除临时文件），输出与评审重放一致：`read` done/"内容"；`bash` **hasResult:true/output:"无 callId 结果"**（中断卡被再配对覆盖）；`grep`/`glob`/`web_fetch` resultMissing；notes 顺序 [结果页提交失败, goalRound, 工具调用失败：孤儿失败]。计划原期望（bash interrupted、glob done）确属错误。证实。
- **I-1**：`App.tsx:373` 思考变体字段为 `thought`；计划 Task 8 四处夹具（helper/interruptedThink/liveItems/groupFixture）用 `text`。证实。
- **I-2**：计划组件测试点击后断言收起，与 `flip` 切换语义矛盾。证实。
- **I-3**：Task 10 原仅 growth 标记测试 + 纯函数测试，无 §10.1.4 滚动 oracle。证实。
- **I-4**：控制器穷尽 grep `insertBeforeArtifactGroup|insertSubagentRunCard|insertExpertTeamRunCard|insertArtifactIntoHistory|appendOutcomeNotes|applyRunEndProjection`，除评审举的 4 处外另有 `appendTurnNotes`（~2070）、项目绑定脚注（~3677）、停止 `noteFor`（~4177）、live run-end `applyRunEndProjection`（~2450s）——完整清单 18 项已写入计划。证实且扩充。
- **I-5**：Task 9 原夹具确无无 callId 待办与 hidden。证实。
- **N-1～N-5**：逐一核对属实。

**R-1 裁定落地：选 A（保持今日行为）。** 依据：规格 D6/§7.3 自身承诺「严格对齐今日 historyItemsFromRecords」「parity 按当前行为断言」，选项 A 即规格本意；散文「无 callId call」系规格笔误。已校正源码无关的规格散文（§7.3.5 补「含带 callId 的 call」与「合成状态不关闭 call」；§3.3/§7.3 核心签名改 `(records)`），并在规格新增 §15 登记本轮校准。**未改任何行为契约**；若 Owner 改选 B，须先改规格 D6/§7.3 再重写 Task 7，计划当前文本以 A 为准。

**修订落地清单（计划已改）：** B-1→Task 4 Step 4 三处透传 + appWiring 接线测试 + Task 3 Interfaces 更正；B-2→Task 7 核心 splice 仅真实结果 + 夹具期望改实跑真值；I-1→Task 8 夹具 thought + ToolPanelItem 字段补齐；I-2→中断测试重写；I-3→useChatScrollFollow hook + chatScrollFollow.spec.tsx 六条 oracle；I-4→18 项完整清单 + grep 复核步；I-5→夹具补 hidden/待办 + 不串位用例；N-1→签名有意拆分注明；N-2→progressPanel 完整测试；N-3→M-7 组件级子项用例；N-4→证据边界声明；N-5→FACTS.titles 读 aria-label。Self-Review「无缺口」过度声称已撤回。

**准入更新：** 评审稿 §6 出口条件 1–5 已全部写入计划；R-1 以选项 A 落地（规格散文同步校正）。计划文本待聚焦复审确认写入一致性后即可进入 Task 1。源码基线 `ac8cd9cd7b` 不变，本轮仅计划/规格/评审文档修订，未创建提交。

---

## 10. 聚焦复审轮（2026-12-26，修订后）

控制器派新鲜只读复审席（general-purpose，不采信 §9 自评）逐项核对 §6 出口条件 1–5 的写入一致性，并查修订引入的新矛盾。复审席通读计划 4597 行、规格 692 行、本评审稿，打开 App.tsx/sessionChannel.ts/toolPanel.ts/thinkingPanel.ts 等源码锚点核对；B-2 夹具按今日源码独立逐条追踪（与 §9 实跑输出逐字一致）。

**逐项结论：** B-1/B-2/I-1～I-5/R-1（选项 A）/N-1～N-5 全部已写入且与修法一致；Self-Review「无缺口」已撤回；波次拓扑经依赖核验有效（T7 仅依赖 T1/T4，先于 T5/T6 合法）。

**新发现 3 项（控制器独立反证后全部修复）：**
- **新-I1（I）**：Task 2 目录夹具 `summaryOf("read",{file_path:"/repo/src/"},"/repo")` 期望 `读取 src/`，但 `pathSummary` 原实现 `secondary = dir || undefined` 会拼出 `读取 src/ · src`，用例必红。控制器按实现链路独立复算证实（relativize→"src/"，split→name ""/directory "src"，primary "src/"，secondary "src"）。修法取目录抑制 secondary：`fileName === "" ? undefined : (dir || undefined)`；规格 §5.3.1 同步钉死「目录时 secondary 省略」。
- **新-N1（N）**：Task 8 Files 行漏列 I-1 字段补齐（Step 6.1 已有）——Files 行已同步。
- **新-N2（N）**：appWiring 接线测试代码块原写 `AppModule.projectToolPanels`，经核 App.tsx 仅 import 不 re-export；appWiring.spec.ts:22 已有 named import——代码块已改用 named import 并注明。

**判决更新：** 聚焦复审「修完即是」；3 项修复落地后，§6 出口条件全部满足，计划可进入 Task 1。源码基线 `ac8cd9cd7b` 不变；本轮仅计划/规格/评审文档修订，未创建提交。

---

## 11. 第三轮独立复审、Double-Check 校准与修订落地（2026-12-26）

第三轮独立只读评审对照规格 `2026-12-26-thinking-tool-disclosure-design.md`、真实源码、双 tsconfig 与既有测试文件逐行静态推演，指出 4 项 Critical、4 项 Important 与 5 项 Minor。控制器随后对全部条目逐一独立反证（无盲信评审结论）。

### 11.1 Double-Check 校准结果（0 误报，1 项严重度下调）

| 编号 | 原严重度 | 校准后 | 核实结论 |
| --- | --- | --- | --- |
| C-1 | Critical | **Critical** | 成立。`groupProcessRows`（原 plan:3419-3439）吸收末步内联 `<think>` 后直接 `continue` 未 `flush()`，导致旁白后继可归并步骤跨阻断并入前组，且旁白气泡排到后续工具之后，破坏时间序与 D8 阻断不变量。 |
| C-2 | Critical | **Critical** | 成立。`toolCallSummary` 10 类回退把工具名放入 `primary`，经 `assemble` 拼出空格而非 ` · `，违背规格 §5.3 且令 Task 2/4/6 断言必红。 |
| C-3 | Critical | **Critical** | 成立。`historyItemsFromRecords` 存在 3 处确定性 `TS2339`（`row.record` 未先排除 `tool`、`orphanResults` 未经守卫直接读 `.isError`/`.text`、`row.result.text` 未窄化 `tool-result`）；`sessionChannel.ts` 同时被 `tsconfig.client.json` 与 `tsconfig.tests.json`（含 `exactOptionalPropertyTypes` + `noUncheckedIndexedAccess`）编译。 |
| C-4 → I-5 | Critical | **Important（下调）** | 问题本身 100% 成立（`SubagentRunCard.spec.ts:592-675` 用 `css.indexOf("@media (prefers-reduced-motion: reduce)")` 截全文件首块并检查先后顺序，插入 L964 必击穿两条断言）。下调理由：CSS 在浏览器运行期本身有效，属于令 Task 5 单测必红的样式放置位置缺陷，按本仓口径归 `Important` 更准确（本轮同批修复）。 |
| I-1 | Important | **Important** | 成立。`ToolPanel` 为纯受控组件，传入无操作 `onToggle: () => undefined` 后点击不会展开，Task 4/6 `ToolPanelComponent.spec.ts` 必红/空指针。 |
| I-2 | Important | **Important** | 成立。4 处既有测试漏列迁移清单：`bridge.spec.ts:851-863`、`appWiring.spec.ts:2490 & :2554`、`ProgressPanelComponent.spec.ts:230 & :238`、`appWiring.spec.ts:1303`。 |
| I-3 | Important | **Important** | 成立。Task 10 `contentRevision` 漏列 `App.tsx:2381-2389`（`automation/run-task` 复用标签追加 `runUser`）、`:3438-3445`（`reconcileSessionArtifacts`）、`:4406-4412`（`retryArtifact`）；且单全局计数会被后台标签流式事件串扰前台滚动。 |
| I-4 | Important | **Important** | 成立。`.thinking-copy-btn` 透明绝对定位压住无 padding 的 `.thinking-body` 首行与滚动条。 |
| M-1 | Minor | **Minor** | 成立。`isMergeable` 纯 `<think>` `assistant` 分支漏检 `!hasNativeReasoningBefore`，且 `hasNativeReasoningBefore` 未过滤空白 `thinking`。 |
| M-2 | Minor | **Minor** | 成立。`ThinkingPanelComponent.spec.ts` 假定时器需在 `afterEach` 复位、`{ ...navigator }` 浅拷贝会丢原型 getter、`copy` 需 `try/catch`。 |
| M-3 | Minor | **Minor** | 成立。`HistoryOrphanResult` 漏渲 `truncated` 徽标、空不可见 `assistant` 应返回 `null`、`HistoryDetailPane.spec.ts` 夹具可补非法 `todo_write`。 |
| M-4 | Minor | **Minor** | 成立。普通工具空串 `callId` 与 `sessionChannel.ts:449/465` 对齐按无 `callId` 处理；`records.indexOf` 改用单调游标防重复引用撞下标。 |
| M-5 | Minor | **Minor** | 成立。`React 19`→`React 18`、线性/三波次顺序统一表述、`-90`→`-60`、`PROGRESS_STATE.activity[].title` 读 `aria-label`、开工前单独提交文档提醒。 |

### 11.2 修订落地清单

全部 **3C / 5I / 5M** 已按优先级写入 `2026-12-26-thinking-tool-disclosure-redesign.md`（未改规格文档、未改源码或测试、未创建提交）：

- **C-1**：Task 8 `groupProcessRows` 吸收末步内联 `<think>` 后去掉冗余 `&& pendingAssistant === undefined` 并立即 `flush(); continue;`；`processGroup.spec.ts` 新增 `"narration with inline think flushes before later steps without reordering (C-1)"`。
- **C-2**：Task 2 `toolSummary.ts` 新增 `fallbackSummary()`，统一 `simple`、`pathSummary`、`glob`/`grep`、`web_fetch`、`screenshot`、`default` 六处回退把工具名放进 `secondary` 输出 `${verb} · ${name}`；同步更新 Task 4 `ProgressPanelComponent.spec.ts` `ACTIVITY.tools[0].summary`。
- **C-3**：Task 7 `historyItemsFromRecords` 将 `if (row.kind === "tool")` 移到 `const record = row.record;` 之前、窄化 `row.result?.kind === "tool-result"`，并为 `orphanResults` 补 `tool-result` 类型守卫。
- **I-1**：Task 4 `"scopes DOM ids..."` 改传 `panelFor([START_READ], "expand")`；Task 6 新增受控 `SingleHarness` 驱动 `"single-tool panel expands details..."`，`"scopes DOM ids..."` 沿用预展开夹具。
- **I-2**：Task 3 补 `bridge.spec.ts:851-863`；Task 4 补 `appWiring.spec.ts:2490/2554`（保持共享夹具长度不变，改断言 `expanded===false` + `status==="running"` + `segmentFinal===false`）；Task 6 补 `ProgressPanelComponent.spec.ts:230/238` 改读 `.tool-panel-title[aria-label]`；Task 8 纳入 `appWiring.spec.ts` 并迁移 `:1303` 至 `mainRows` / `withProcessGroupToggle`。
- **I-3**：Task 10 递增清单扩至 21 项（补 3 处遗漏写点），`noteContentGrowth(tabId?: string)` 按 `activeTabRef.current` 隔离后台标签串扰（宿主退出脚注仅当当前活跃标签非空时递增）。
- **I-4**：Task 5 `ThinkingPanel` 新增 `.thinking-body-head` flex 工具栏行放置 `.thinking-copy-btn`，移除 `.thinking-body-wrap` 相对定位与按钮绝对定位。
- **I-5（原 C-4）**：Task 5 将思考 `@media (prefers-reduced-motion: reduce)` 移至 `styles.css` 文件末尾独立段（晚于 L4966 且与 Task 6 替换段隔离），定向测试加入 `SubagentRunCard.spec.ts`。
- **M-1～M-5**：Task 8 `isMergeable`/`hasNativeReasoningBefore`、Task 5 `afterEach` 复位与 `Object.defineProperty` 及 `copy` `try/catch`、Task 9 孤儿 `truncated`/空不可见 `assistant`/非法 `todo_write` 夹具、Task 7 空串 `callId` 与单调 `indexOf` 游标、头部与 Task 10/11 文档脚本细节同步。

### 11.3 聚焦复审结论

新鲜只读复审席逐项核验原 **3C / 5I / 5M**，全部确认 **`PASS`**（无回归）。复审席另发现 2 项真实 Important 与 5 项 Minor/Nit，经控制器逐项独立反证后全部校准落地：

- **N-1（Important，证实并已修）**：`ThinkingPanelComponent.spec.ts`（原 plan:1651, 1656）两处 `expect(pre.scrollTop).toBe(0, "...")` 为双参调用，Vitest `toBe` 仅收 1 参（`TS2554`）；已改为 `expect(pre.scrollTop, "...").toBe(0)` / `.toBe(300)`。
- **N-2（Important，证实并已修）**：Task 10 第 19/20 项（`App.tsx:2385-2389`, `:3438-3445`）原表述易诱导在 `setChatTabs` updater 内调 `noteContentGrowth`（违反 React updater 纯度）；且第 3/4 项（`App.tsx:2141-2149`, `:2190-2198`）无单一 `targetTabId`。已在计划明确全部于 updater 外基于 `chatTabsRef.current` 判定后再调用 `noteContentGrowth`。
- **N-3（Minor，证实并已修）**：`styles.css` 实际总长 **5737** 行（复审席称 5738 行系 1 行偏移，控制器 `wc -l` 实测 `5737`），已将计划 L2100 注记改为「第 5737 行之后」。
- **N-4（Minor，证实并已修）**：`HistoryDetailPane.spec.ts` `"real orphan results survive..."` 两次 `mount()` 之间补显式 `root?.unmount()` / `container?.remove()`，避免覆盖模块级变量泄漏首个 DOM 树。
- **N-5（Nit，保留记录）**：理论合成数组将同一对象引用复用为已配对结果与孤儿结果时，`indexOf` 会命中前处；真实 JSON 反序列化日志不会复用对象引用，不阻断。
- **N-6（Nit，保留记录）**：极罕见 `[user, thinking("想", 10), thinking("   ", 10), assistant("<think>x</think>答", 10)]` 形状下 `hasNativeReasoningBefore` 与 `App.tsx:6860` `thinkingBefore` 略有差异；常规单条空白 `thinking` 完全一致，不阻断。
- **N-7（Minor，证实并已修）**：`ProgressPanelComponent.spec.ts` 两处 `buttonByText(view, ACTIVITY.title)` 实际位于 **`:245` / `:253`**（原计划写 `:230` / `:238`），已更正。

**最终准入结论：`GO`（已达到可实施质量基准）。** 全部阻断项与 Important 项均已闭合，无设计分叉、无规格冲突。开工前建议先把规格文档、实施计划与本评审文档单独提交收口，再按三波次推进 Task 1→12。源码基线 `ac8cd9cd7b` 未变。
