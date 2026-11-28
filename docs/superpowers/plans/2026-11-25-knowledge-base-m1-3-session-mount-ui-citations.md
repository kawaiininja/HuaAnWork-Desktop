# Knowledge Base M1-3: Session Mount, Queued Freeze, Five-Path Subagent Lineage, Citations & UI Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

> **Revision 2026-11-28（对照 [`2026-11-27-knowledge-base-m1-3-plan-review.md`](./2026-11-27-knowledge-base-m1-3-plan-review.md) §§1–10 逐条读码后改定）。** 评审的总体方向成立，本版按校准后的结论改计划，不推翻架构。阻断 B-1、B-2、B-3、B-4、B-5、B-7、B-8、B-9、B-10、§8 复审项 R2-1～R2-5 / R2-N1～R2-N3、§9 终轮独立复审项 R3-B1～R3-B2 / R3-I1～R3-I4 / R3-N1～R3-N2 与 §10 Grok 复核项 G4-I1～G4-I5 / G4-N1～G4-N2（含读码校准后的 ALS 预留 id 透传、空冻结集写空 `ChildTurnKnowledge`、双 `await` 代际复核与 `inFlight === undefined` 前同步挂闩）全部写入对应任务。B-6 的事实成立，严重度从阻断降为 Task 4 同轮必做。同轮应补 I-1～I-9 与不阻断 N-1～N-6 也写入对应任务，不另立任务。`knowledge.reveal` 继续用 `kbId`，其余 `knowledge.*` 继续用 `id`。M1-2 的 M-3、M-4、M-5、N-2、MIN-1 仍按 `AGENTS.md` 延后，不塞进 Task 0。

**Goal:** 在 M1-1 与 M1-2 之上，先关闭接线 `knowledge.organize*` / `knowledge.update` 之前的硬门禁，再交付会话级多选挂载、排队不可变快照、五类子代理只读透传、`knowledge-prompt.ts`、带版本指纹的引用、16 条表内路由（`ROUTE_TABLE` 92 → 108）、原生 `showItemInFolder`、「知识库」三标签维护页、`WikiMarkdownView`、`composer-bar` 挂载器与右侧 `right-pane` 溯源预览。

**Architecture:** 会话默认挂载落盘 `session-knowledge.json`，引用落盘 `session-citations/<sessionId>.json`（均 `writeFileAtomic`，`mode: 0o600`，`dirMode: 0o700`）。同步的 `releaseSessionRuntime` 只投递串行异步清理队列。每次 `session.send` 在准入前解析一次 `followupId` 与不可变 `kbIds`（含 `kbSetVersion`），放进 `QueueItem` 与 `AgentTurnAdmission`；`sendToAgent` 复用这次 id 并按存活库采样 `FrozenTurnKnowledge` 预写 pending，不再生成第二个 UUID。子会话与整理槽不进入父会话的 `agent/inbox/claimed` 冻结状态机。`knowledge.organize` 校验后排队并立即返回，不等待本轮模型结束。

**Tech Stack:** TypeScript、React 18、Cordis、`@deepseek-ai/dsh-client-ui-primitives`（`MarkdownText` + `MarkdownDelegateProvider`）、`mdast-util-from-markdown`、`@huaanwork/policy`、Vitest、Vite、Electron（仅 `knowledgeNative.revealInFolder` 与真机验收）。

**Spec:** [`docs/superpowers/specs/2026-11-24-knowledge-base-design.md`](../specs/2026-11-24-knowledge-base-design.md)（v2.5 §4、§5.3、§8–§13）  
**Prerequisite:** M1-1 与 M1-2 已合入。M1-2 评审的 M-1、D-1、D-3 与本计划锁定的 D-2 必须在 Task 0 关闭之后，才能实现 Task 5 的 `knowledge.organize`、`knowledge.organizeCancel`、`knowledge.update`。

---

## Global Constraints

- 全部代码改动收敛在 `dsh-plugin-huaanwork/` 与 `packages/huaanwork-policy/`（规格文档与 `AGENTS.md` 债务台账同步见下文口径第 6 条）。不修改 `deepseek-harness/`。未挂载知识库的会话，以及未挂库的 `@智能体`、专家团、系统技能，行为保持原样。
- 左侧边栏「知识库」页不设问答框。消费与问答在对话/项目任务输入区，溯源在现有右侧 `right-pane`「预览」页。
- M1 界面不展示尚未实现的 M2 视觉模型下拉、Embedding 表单与连通性测试按钮。
- 新增 `ctx.huaanwork*` holder 登记在 `holders.ts` 的 `HUAANWORK_CONTEXT_PROPS`，并在 `installHuaanworkHolders` 里 `new Map()`。护栏侧继续可选链降级。`tools` effect 里的 `toolCtx` 显式带上执行检索工具需要的 holder，不假设子上下文能看见父级原型上的新属性。
- `knowledge.reveal` 的请求键是 `(kbId, docId | relPath?)`。其余库级 `knowledge.*` 的库标识键是 `id`。`realpath` 必须落在该库已注册 `sourceDir` 内，然后只调用 `shell.showItemInFolder`。不调用 `shell.openPath`。
- 修改 `styles.css` 后运行 `corepack yarn workspace dsh-plugin-huaanwork gen:styles`，并提交 `styles.generated.ts`。
- 路由总数从 92 增至 **108**。同步更新下面 5 处路由契约/全表与长度测试，以及 `market-routes.spec.ts` 改为断言 `registerMarketRoutes` 不改变 `ROUTE_TABLE.length`：
  - `tests/huaanwork-host/routes.spec.ts`：`ALL_METHODS` 全量名单（约 L33）、`implemented` 全量集合（约 L129）及两处长度断言（约 L57 与 L233）
  - `tests/client-huaanwork/api.spec.ts`：`EXPECTED_ROUTES` 全量映射表（约 L77）及长度断言（约 L174）
  - `tests/huaanwork-host/route-contract.spec.ts`（长度，以及 16 条新路由的必含键/可选键；既有断言是双向集合严格相等）
  - `tests/huaanwork-host/knowledge-organizer.spec.ts`（约 L1401 长度断言）
- `AGENT_PACKAGE_CHILD_TOOLS` 保持 3 项（`agent_http`、`agent_skill_run`、`subagent`）。`kb_*` 只在本回合冻结集非空且当前 allow 含该名字时附加。
- M1-2 延后项 M-3、M-4、M-5、organizer N-2、MIN-1 不在本计划修改。新的 `setSessionKnowledgeCleaner` 注销时按函数身份比对，避免把同一类竞态再做一遍。

## 本轮锁定的口径

1. **D-2（wiki 50 MiB）。** 规格资源上限仍是单库 `wiki/` ≤ 50 MiB。`kb_org_mark_organized` 在删除墓碑卡片之前测量的是「待删文件还在盘上」的体积。判定使用预期净体积：先对 `clearedTombstones` 去重（`[...new Set(...)]`，防止 `stringArrayArg` 传入重复 `docId` 重复累加抵扣字节绕过上限），再执行 `planTombstoneClear`（在 `TombstoneDeletePlan` 记录 `lstat` 所得 `size` 并汇总待删字节 `reclaimedBytes`），随后以 `totalLimit + reclaimedBytes` 作为 `measureWikiTotalBytes` 的早退上限（避免现有 `total > limit` 早退把 60 MiB 截成 50.1 MiB 后再减 5 MiB 误放行），最后按 `wikiTotalBytes - reclaimedBytes <= totalLimit` 判定。新写入的卡片此时已经在盘上，会计入 `wikiTotalBytes`，不会被减掉。净体积仍超过 50 MiB 则拒绝；净体积不超过则允许，使纯墓碑收缩能够脱困。
2. **`window` 是半径。** 规格 §9.2 的「默认前后各 1，最多 5」按半径执行。`kb_read_chunk`、`knowledge.chunk`、`host.getChunk`、`storage-db` 统一为半径：缺省 `1`，钳制到 `[0, 5]`，返回 `ordinal` 落在 `[max(0, target - radius), target + radius]` 的切片，最多 11 片。M1-1 现实现把 `window` 当成总片数（默认 3、上限 5）。Task 3 改存储与既有 `knowledge-storage.spec.ts` / host 单测，不保留两套语义。
3. **页数落列。** `parsedPages` / `totalPages` 升 SQLite `user_version` 1 → 2，在 `documents` 增加可空整数列 `parsed_pages`、`total_pages`。打开 v1 库时补列并升版本，不重建 FTS，不把页数编码进 `status_reason`。PDF 提取结果在常规对账（`upsertDocument`）与重建索引（`upsertRebuildDocument`）两处都把这两项写入 upsert。两数都存在时，文档页显示「已解析前 {parsedPages}/{totalPages} 页」。
4. **`quarantined-errors` 是独立阶段（仅覆写常态 `watching`）。** `KnowledgePhase` 已有该值，规格 §8.3 把它列在列表阶段里。`composeSummary` **仅在引擎底座阶段为常态空闲 `watching`** 且 `stats.failedOrganizeDocs > 0` 时，将展示 `phase` 派生为 `quarantined-errors`；绝不覆写 `syncing`、`rebuilding`、`organizing`、`waiting-turn-slot`、`blocked-no-model`、`blocked-network`、`source-unavailable`、`index-error`、`wiki-reset-pending`、`watch-paused`、`watch-failed`。卡片第二行整理态始终独立显示失败数，文档页提供 `knowledge.organize({ id, retryFailed: true })`。
5. **引用 `searchMode`。** `kb_search` 的引用沿用检索结果上的 `searchMode`。`kb_read_chunk` 不是检索，引用写 `searchMode: 'chunk'`。`excerpt` 截断复用检索摘录上限 200 字符。
6. **规格同步（R2-N3）。** 上述第 1、3、4、5 条增量口径在 Task 0 / Task 5 落代码时同步回填至 [`docs/superpowers/specs/2026-11-24-knowledge-base-design.md`](../specs/2026-11-24-knowledge-base-design.md)（并在 Task 0 同步更新 `AGENTS.md` 债务表），避免后续 code review 出现口径漂移。

## 共享类型

`knowledge/tool-names.ts` 在 Task 1 落地，后续任务只从这里导入：

```ts
export const KB_QUERY_TOOLS = ['kb_list_docs', 'kb_search', 'kb_read_chunk', 'kb_read_wiki'] as const
```

`knowledge/freeze.ts` 在 Task 1 落地：

```ts
export type FrozenKbRef = { readonly id: string; readonly name: string }
export type FrozenTurnKnowledge = {
  readonly kbIds: readonly string[]
  readonly kbs: readonly FrozenKbRef[]
}
/** 子会话专属冻结上下文（规格 §9.2）：携带根会话 id 与本次派发 followupId（兼容 `exactOptionalPropertyTypes` 与可选的 `TeamMemberDispatchInput.clientMessageId`），不依赖尚未触发的父 claimed/turnAnchors。 */
export type ChildTurnKnowledge = {
  readonly rootSessionId: string
  readonly clientMessageId: string | undefined
  readonly knowledge: FrozenTurnKnowledge
}
```

采样只发生在回合边界或 `sendToAgent` 预写时：从当次 `KnowledgeHost` 读取仍存活库的 id 与 name，写入上面的对象后不再回查。回合中改名、删库都不改这份对象里的名称。删库只影响下一次边界的存活交集，以及工具执行时的跳过/拒读。

Holder：

- `huaanworkSessionKnowledge: Map<string, { kbIds: readonly string[]; version: number }>`
- `huaanworkPendingTurnKb: Map<string, Map<string, FrozenTurnKnowledge>>`（`sessionId → followupId → snapshot`）
- `huaanworkFrozenTurnKb: Map<string, FrozenTurnKnowledge>`
- `huaanworkChildTurnKnowledge: Map<string, ChildTurnKnowledge>`

`version` 从 1 起，每次成功的 `session.knowledge.set` 加 1。空标签首回合写回默认挂载时，用入队前读到的版本做比较。

---

## Delivery Order

0. **M1-2 阻塞清债（Task 0）**：M-1、D-1、D-3、D-2。完成前不实现 `knowledge.organize`、`knowledge.organizeCancel`、`knowledge.update`。
1. 会话挂载与引用持久化、holder 初始化、`KB_QUERY_TOOLS` / `FrozenTurnKnowledge`、`releaseSessionRuntime` 全路径清理。
2. 一次解析的 `followupId` 与冻结快照、`QueueItem` 扩展、`sendToAgent` 预写回滚、`agent/inbox/claimed` 四分支（整理槽与子会话先返回）。
3. 四条只读检索工具、半径 `window`、策略/模型接线、`knowledge/citation`。
4. 五类子代理血缘、动态技能白名单、`childTurnKnowledge`、`knowledge-prompt.ts`、`session/disposed` 内存清理。
5. 窄原生定位、宿主接线、5 项尚未存在的后端能力、非阻塞整理入口、16 条路由与 108 条契约。
6. `WikiMarkdownView` 与 `knowledgeLogic.ts`。
7. 「知识库」三标签维护页。进度、页数、`quarantined-errors` 的数据在 Task 5 产出。
8. `composer-bar` 挂载、引用芯片、`right-pane` 预览。改选落盘以「标签已有对话」为准，不以「已有 sessionId」为准。
9. 无头组合测试、`corepack yarn check`（含既有的 `knowledge-events.spec.ts` 排除回归）、真机清单（含 R-4 与 `reveal`）。

---

### Task 0: 关闭 M-1、D-1、D-3，并落地 D-2 净体积

**Files:**

- Modify: `dsh-plugin-huaanwork/src/huaanwork-host/knowledge/organizer.ts`（`cancelForKb` 约 L864，`triggerManual` 约 L846，`runCandidate` 释放名额约 L768，`startClaim` 约 L785）
- Modify: `dsh-plugin-huaanwork/src/huaanwork-host/knowledge/host.ts`（`update` 成功路径约 L639）
- Modify: `dsh-plugin-huaanwork/src/huaanwork-host/knowledge/org-tools.ts`（wiki 总量判定约 L267，先对 `clearedTombstones` 去重再构造 `deletePlans`）
- Modify: `docs/superpowers/specs/2026-11-24-knowledge-base-design.md`（回填口径第 1 条的 D-2 净体积与墓碑去重裁定）
- Modify: `AGENTS.md`（更新已知债务表末行，标记 M-1 / D-1 / D-2 / D-3 已在 Task 0 闭环）
- Test: `dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-organizer.spec.ts`
- Test: `dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-org-tools.spec.ts`
- Test: `dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-lifecycle.spec.ts`（`autoOrganize: false → true`）

**行为:**

- **M-1。** 组织器按库维护 `user-stop` 抑制闩与单调手动请求代际号 `manualRequestGenByKb`。`cancelForKb(kbId, reason)` 必须在 `if (inFlight === undefined) return` **之前**同步递增该库代际号，且当 `reason === 'user-stop'` 时同步挂上抑制闩（早于 `releaseSlot`），绝不排入手动后台队列。生产同形的释放链是 `releaseSlot → releaseAndDrain → setReevaluateKbOrganize → organizer.scheduleEvaluate()`（`index.ts` 约 L317 与 L340）。这条链对仍为 `autoOrganize=true` 且仍有待整理项的库不得立刻再开一轮。抑制保持到权威待整理签名变化（新文档、文档 sha、或墓碑集合变化）或该库发起新一轮手动整理（同步清闩并取新代际号）。抢占、维护、退场不挂这道用户停止闩（但同样递增代际号以中止尚未启动的旧手动后台任务）。
- **D-1。** 手动整理的代际化顺序（供 `triggerManual` 与 Task 5 非阻塞手动入口共用）是：同步 `assertOrganizeAllowed` → 同步清 `user-stop` 闩并取本次 `gen = bumpManualGen(kbId)` → `await waitForKbSlotIdle(kbId)` → 复核代际未变且未挂新 `user-stop` 闩、再同步 `assertOrganizeAllowed`（任一失败直接中止，不调用 `resetOrganizeFailures` / `clearZeroProgress`、不清除新闩）→ 若指定 `docId` / `retryFailed` 则 `await resetOrganizeFailures(...)` → **`await resetOrganizeFailures` 之后再次复核**代际未变、未挂新 `user-stop` 闩且 `assertOrganizeAllowed` 仍通过（关闭无在途批次时的异步重置窗口）→ 才调用 `clearZeroProgress` 并评估。等待期间，在途批次 `finally` 里的 `releaseSlot` / `scheduleEvaluate` 不得抢先给该库开新批，也不得清零失败计数。
- **D-3。** `host.update` 在成功把 `autoOrganize` 从 `false` 改为 `true` 时调用 `notifyOrganizerPending(kbId)`。重绑成功的原有通知保留。没有重绑、以及 `watchPaused=true`，也要通知。周期对账继续跳过暂停监听的库；打开自动整理这件事本身负责唤醒，不依赖最多 5 分钟的对账。
- **D-2。** 调整 `executeMarkOrganized` 校验顺序：先对 `clearedTombstones` 去重（`[...new Set(clearedTombstones)]`，因为 `stringArrayArg` 约 L96–105 不去重，保证每张墓碑卡片只 `lstat`、抵扣与 `unlink` 一次，防止重复 `docId` 刷大 `reclaimedBytes` 绕过 50 MiB 上限），再执行 `planTombstoneClear`（`TombstoneDeletePlan` 顺带记录 `lstat` 所得 `size`，汇总 `reclaimedBytes`），随后以 `totalLimit + reclaimedBytes` 为早退上限调用 `measureWikiTotalBytes(wikiRoot, totalLimit + reclaimedBytes)`，最后判定 `wikiTotalBytes - reclaimedBytes > totalLimit`。避免原 `measureWikiTotalBytes` 在 `total > totalLimit` 时早退截断、相减后误放行仍超限的库。回归四条：满限纯墓碑删除后净体积 ≤ 上限可以通过；库实际远超上限（如总计 1,400、上限 1,000、待删 300 → 净 1,100 > 1,000，触发早退陷阱）仍拒绝；重复传入同一墓碑 `docId`（如 `['doc-1', 'doc-1']`）不重复抵扣字节仍拒绝；满限后本批只增加字节无足够删除抵消仍拒绝。

- [ ] **Step 1: 写四条失败测试**

1. `user-stop` 之后，注入生产同形 `releaseSlot`（内部调用 `scheduleEvaluate`），`autoOrganize=true` 且待整理签名不变时不再 `agents.create`。签名变化或新一轮手动整理之后可以再开。
2. `triggerManual` 等待在途批次期间，该批次结算触发的评估不与手动重置交叉开批；等待结束后库已进入删除或维护，则不重置计数；在等待 `waitForKbSlotIdle` 或等待 `resetOrganizeFailures` 期间（尚未 `agents.create`）调用 `cancelForKb(kbId, 'user-stop')`，旧手动任务不得清掉新闩，也不得开出新批次。
3. 仅把 `autoOrganize` 从 `false` 改为 `true`（目录不变，含 `watchPaused=true`）会触发一次整理评估。
4. wiki 总量：小上限注入下，① 总 1,200、上限 1,000、待删墓碑 300（净 900 ≤ 1,000）成功；② 总 1,400（多文件累加，在 1,000 处会触发旧早退）、上限 1,000、待删墓碑 300（净 1,100 > 1,000）拒绝；③ 总 1,400、上限 1,000、重复传入同一 300 字节墓碑 `['doc-1', 'doc-1']` 不重复抵扣仍拒绝；④ 只增不减仍拒绝。

- [ ] **Step 2: 运行测试确认失败**

Run:

```bash
corepack yarn workspace dsh-plugin-huaanwork vitest run tests/huaanwork-host/knowledge-organizer.spec.ts tests/huaanwork-host/knowledge-org-tools.spec.ts tests/huaanwork-host/knowledge-lifecycle.spec.ts
```

Expected: 新增用例 FAIL。

- [ ] **Step 3: 实现四条行为并同步规格与债务表**

实现上述 M-1 / D-1 / D-3 / D-2 逻辑；同步把 D-2 净体积与墓碑去重口径回填进 `docs/superpowers/specs/2026-11-24-knowledge-base-design.md`，并更新 `AGENTS.md` 债务表末行标记 M-1 / D-1 / D-2 / D-3 已闭合。

- [ ] **Step 4: 复跑上述测试与类型检查**

Run:

```bash
corepack yarn workspace dsh-plugin-huaanwork vitest run tests/huaanwork-host/knowledge-organizer.spec.ts tests/huaanwork-host/knowledge-org-tools.spec.ts tests/huaanwork-host/knowledge-lifecycle.spec.ts
corepack yarn workspace dsh-plugin-huaanwork tsc -p tsconfig.json --noEmit
```

Expected: PASS。

- [ ] **Step 5: 提交**

```bash
git add dsh-plugin-huaanwork/src/huaanwork-host/knowledge/organizer.ts dsh-plugin-huaanwork/src/huaanwork-host/knowledge/host.ts dsh-plugin-huaanwork/src/huaanwork-host/knowledge/org-tools.ts docs/superpowers/specs/2026-11-24-knowledge-base-design.md AGENTS.md dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-organizer.spec.ts dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-org-tools.spec.ts dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-lifecycle.spec.ts
git commit -m "fix(knowledge): close organize restart, manual handoff, autoOrganize notify, and wiki shrink dead-end"
```

---

### Task 1: 会话挂载持久化、结构化引用落盘与 `releaseSessionRuntime` 清理

**Files:**

- Create: `dsh-plugin-huaanwork/src/huaanwork-host/knowledge/tool-names.ts`
- Create: `dsh-plugin-huaanwork/src/huaanwork-host/knowledge/freeze.ts`
- Create: `dsh-plugin-huaanwork/src/huaanwork-host/knowledge/session-store.ts`
- Modify: `dsh-plugin-huaanwork/src/huaanwork-host/holders.ts`（`HUAANWORK_CONTEXT_PROPS` 约 L28–138；`installHuaanworkHolders` 约 L183–249 初始化 4 个 `Map`）
- Modify: `dsh-plugin-huaanwork/src/huaanwork-host/sessions.ts`（`releaseSessionRuntime` 约 L920；`SessionRuntimeContext` 约 L107–170）
- Modify: `dsh-plugin-huaanwork/src/huaanwork-host/knowledge/host.ts`（`setRemovalHook` 约 L141、L1051 改为返回按函数身份校验的 `() => void` disposer，对齐 `setKnowledgeHost`）
- Modify: `dsh-plugin-huaanwork/src/huaanwork-host/index.ts`（`async apply()` 中紧跟 `session-sweep` 约 L292 之后 `await` 执行启动剪枝与 `huaanworkSessionKnowledge` 水合；知识库 effect 约 L304–383 注册 `setRemovalHook`、cleaner 及其按身份校验的退场注销）
- Modify: `dsh-plugin-huaanwork/src/huaanwork-host/agent-invoke.ts`（`AgentInvokeContext` 补 holder 字段）
- Modify: `dsh-plugin-huaanwork/src/huaanwork-host/agent-package/host.ts`（`AgentPackageDispatchContext` 约 L83–104 补可选 `huaanworkFrozenTurnKb`、`huaanworkChildTurnKnowledge`、`huaanworkTurnAnchors` holder 字段）
- Test: `dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-session-store.spec.ts`

**Interfaces:**

- `KnowledgeChunkCitation`：`{ kind: 'chunk', clientMessageId, childSessionId?, kbId, kbName, docId, relPath, sha256, extractConfigHash, ordinal, locator, excerpt, searchMode, stale, sourceUnavailable }`。去重键 `clientMessageId + 'chunk' + kbId + docId + ordinal`。
- `KnowledgeWikiCitation`：`{ kind: 'wiki', clientMessageId, childSessionId?, kbId, kbName, wikiPath, wikiSha256, title?, excerpt, sourceUnavailable }`。去重键 `clientMessageId + 'wiki' + kbId + wikiPath`。
- `readSessionKnowledgeMap`、`setSessionKnowledge`、`removeSessionKnowledge`、`pruneDeletedKbFromSessions`。
- `readSessionCitations`、`appendSessionCitation`、`removeSessionCitations`。
- `createSessionKnowledgeCleanupQueue(profileDir, logger)`。`profileDir` 缺失时 no-op。
- `pruneOrphanSessionKnowledge(profileDir, sessionsDir)`。
- `setSessionKnowledgeCleaner(fn)`，对齐 `setReevaluateDueAutomations` 的注入方式。`releaseSessionRuntime` 保持同步 `void`。

**存储规则:**

- 同一 `sessionId` 的 `appendSessionCitation` 与 `removeSessionCitations` 共用一条 per-session 串行队列。`session-knowledge.json` 的 `set` / `remove` / `pruneDeletedKb` / `pruneOrphan` 共用一条 per-`profileDir` 串行队列。会话删除与在途追加不得把已删文件再写回来。
- 引用文件上限 200 条，且 `Buffer.byteLength(serialized, 'utf8') <= 256 * 1024`。去重命中时把该条移到队尾。`excerpt` 最长 200 字符。损坏 JSON 读成空并记日志。写盘失败只记日志，Promise resolve，不取消回合。
- 路径 `<profileDir>/session-citations/<sessionId>.json` 经 `assertSafePathSegment(sessionId, 'sessionId')`。`writeFileAtomic` 传 `{ mode: 0o600, dirMode: 0o700 }`。
- 启动顺序：在 `async apply()`（`index.ts` 约 L292）中，等既有 `session-sweep` `await` 完成之后，再 `await pruneOrphanSessionKnowledge`，再水合 `ctx.huaanworkSessionKnowledge`（失败记日志不阻断启动；不放进同步 `ctx.effect` 里 fire-and-forget，防止首个 `session.send` / `session.knowledge.set` 抢跑或被晚到水合覆盖）。映射为空且引用目录不存在时不扫描 `sessionsDir`。有条目时复用现有会话日志枚举，兼容 2 层/3 层目录与 `.jsonl.zstd`。遍历中的单条异常跳过该条，不据此删除挂载。
- `releaseSessionRuntime` 同步清空该会话的默认挂载、pending、frozen，按 `entry.rootSessionId === sessionId`（以及后代 id）清掉归属该根会话的 `huaanworkChildTurnKnowledge` 与 `KB_QUERY_TOOLS` 附件，然后投递异步删盘。覆盖 7 条汇合路径：`session.remove`、`project.remove`、`task.remove`、`automation.remove`、`automation.pruneSessions`、`automation.deleteRun`（`routes.ts` 约 L1548）、`session-sweep` 孤立剪枝。`removeAutomation` 只对磁盘上的 3 层会话目录调用 `releaseSession`；历史 2 层残留交给启动剪枝。
- 删库：在知识库 effect 里调用 `const unregisterRemovalHook = knowledgeHost.setRemovalHook(...)`（`host.ts` 约 L141 与 L1051 改为返回按身份校验的 disposer）。钩子先改内存里的 `huaanworkSessionKnowledge`，再异步 `pruneDeletedKbFromSessions`。effect 退场时按函数身份卸下 cleaner 与 removal hook。
- 这些 holder 字段以可选属性加到 `SessionRuntimeContext`、`AgentInvokeContext`、`AgentPackageDispatchContext`，与这三处现有的 holder 字段一样。缺席时调用方 fail closed 或跳过，不把尚未接线的测试桩改成必填。`skills.ts` 的 `Context` 在 Task 4 扩展，因为那里还要改事件签名。

- [ ] **Step 1: 写失败测试**

覆盖规格 §9.1 与 §11.1 第 7/8 项：两种引用去重并保持最新一条在队尾；超过 200 条或 256 KB（按 UTF-8 字节）丢最旧；写盘失败不抛；`releaseSessionRuntime` 同步清内存并异步删盘；7 条删除/剪枝路径；并发追加与删除不复活已删文件；损坏 JSON 降级为空；空映射且无引用目录时不读会话目录。

- [ ] **Step 2: 运行测试确认失败**

Run:

```bash
corepack yarn workspace dsh-plugin-huaanwork vitest run tests/huaanwork-host/knowledge-session-store.spec.ts
```

Expected: FAIL。

- [ ] **Step 3: 实现存储、holder 与清理接线**

- [ ] **Step 4: 运行测试与类型检查**

Run:

```bash
corepack yarn workspace dsh-plugin-huaanwork vitest run tests/huaanwork-host/knowledge-session-store.spec.ts
corepack yarn workspace dsh-plugin-huaanwork tsc -p tsconfig.json --noEmit
```

Expected: PASS。

- [ ] **Step 5: 提交**

```bash
git add dsh-plugin-huaanwork/src/huaanwork-host/knowledge/tool-names.ts dsh-plugin-huaanwork/src/huaanwork-host/knowledge/freeze.ts dsh-plugin-huaanwork/src/huaanwork-host/knowledge/session-store.ts dsh-plugin-huaanwork/src/huaanwork-host/knowledge/host.ts dsh-plugin-huaanwork/src/huaanwork-host/holders.ts dsh-plugin-huaanwork/src/huaanwork-host/sessions.ts dsh-plugin-huaanwork/src/huaanwork-host/index.ts dsh-plugin-huaanwork/src/huaanwork-host/agent-invoke.ts dsh-plugin-huaanwork/src/huaanwork-host/agent-package/host.ts dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-session-store.spec.ts
git commit -m "feat(knowledge): add session mount and citation stores with full cleanup hooks"
```

---

### Task 2: 逐发送不可变快照、排队与 `agent/inbox/claimed`

**Files:**

- Modify: `dsh-plugin-huaanwork/src/huaanwork-host/turn-scheduler.ts`（`QueueItem` 约 L10–26 已有 `clientMessageId`；增加 `kbIds`、`explicitKbIds`、`kbSetVersion`）
- Modify: `dsh-plugin-huaanwork/src/huaanwork-host/sessions.ts`（`AgentTurnAdmission` 约 L173；`sendToAgent` 约 L192 的 `followupId`；`startQueuedItem`；`sessionSend` 直接启动约 L1489 与 D1 抢占分支约 L1467）
- Modify: `dsh-plugin-huaanwork/src/huaanwork-host/turn-anchors.ts`（导出 `turnBoundaryOf`，约 L149）
- Create: `dsh-plugin-huaanwork/src/huaanwork-host/knowledge/claimed-hook.ts`
- Modify: `dsh-plugin-huaanwork/src/huaanwork-host/index.ts`（与 `makeResultPresentClaimed` 紧邻，约 L206，`{ global: true }` 注册）
- Test: `dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-turn-freeze.spec.ts`

**发送契约:**

- `params.kbIds === undefined`：读取会话默认挂载，`explicitKbIds: false`。
- `params.kbIds` 是数组：本次显式集合，`[]` 表示本回合清空，不回落默认挂载，`explicitKbIds: true`。元素必须是非空字符串；去重且保持首次出现顺序。
- 非数组、或元素不是非空字符串：该次 `session.send` 以 400 拒绝。
- 入队前记下不可变 `kbIds: readonly string[]` 与当时的 `kbSetVersion`（排队期间不提前采样库名称，与共享类型规则及规格 §9.1 一致）。
- `sessionSend` 调用一次 `resolveFollowupClientMessageId(params)`。该 id、不可变 `kbIds`、`explicitKbIds`、`kbSetVersion` 写入 `admitUserTurn` 的 `QueueItem`。直接启动与 `startQueuedItem` 把同一组字段放进 `AgentTurnAdmission`。
- `sendToAgent` 使用 `admission.clientMessageId`。没有 admission 的测试路径最多自己解析一次。不在已解析之后再调用 `resolveFollowupClientMessageId`。缺顶层 `clientMessageId` 时，现有实现每次调用都会 `randomUUID()`（`expert-team/session.ts` 约 L120）；第二次调用会让 pending 键和真正的 followup id 不一致。
- D1 抢占立即出队返回 `{ waiting: false, started: false, queueItemId }`，启动归 `startQueuedItem`。这条路径同样带着该排队项上的 `kbIds` 与版本号，不在 `sessionSend` 里再调一次 `sendToAgent`。
- 空标签首回合 `explicitKbIds` 的默认挂载写回，对齐 `rememberTaskModel`：仅 `followupAccepted` 之后，且写回前读到的 `version` 仍等于入队时的 `kbSetVersion`。版本已经变过，说明期间有 `session.knowledge.set`，不覆盖。
- `sendToAgent` 在 `await dispatchAt` 之前，以 `admission.kbIds`（无 admission 时回落当前会话默认挂载）与当时 `getKnowledgeHost()` 存活库求交并采样为 `FrozenTurnKnowledge`（含名称），按 `(sessionId, followupId)` 写入 `huaanworkPendingTurnKb`。`dispatchAt` 未受理时，`restoreProvisionalBindings` 只在该键的值仍是这次写入的那个对象时删除；键已经被后来的写入替换时不动。`admission === undefined` 的失败路径也按同一规则撤。不改 `huaanworkFrozenTurnKb`。

**`makeKnowledgeAttachmentClaimed` 的顺序:**

钩子从 `payload.agent` 取 `sessionId`（与 `turn-anchors.ts` 相同）。先处理两类非父会话，再进入四分支。

1. `isKbOrganizeSessionId(sessionId)`：不写 pending，不写 frozen。若该会话附有 `KB_QUERY_TOOLS`，摘除并 `refreshAgentRestrict`。整理槽自己的 `kb_org_*` 不动。然后返回。整理执行器会投递 `source: { kind: 'user' }`（`organizer.ts` 约 L683），不早退会被当成用户回合，并且整理槽不走 `releaseSessionRuntime`，条目会留到进程退出。
2. 子会话：`huaanworkChildTurnKnowledge` 已有该 id，或 `agent.session.header.parentSession` 有值，或 `parentSessionOf(sessionId)` 有值。直接返回。子会话的附件和冻结对象由 Task 4 管理。上游子代理把任务消息建成 `source: { kind: 'user' }`（`@deepseek-ai/dsh-subagent` 的 `submitAdmitted`），并在 Step 1 的 `preStep` 里、`systemPrompt.assemble` 之前发出 `agent/inbox/claimed`。没有这道守卫时，分支 4 会把子会话冻结成空集并摘掉 `KB_QUERY_TOOLS`。
3. 父会话四分支：
   - `turnBoundaryOf` 为 `undefined`：保持当前冻结集。
   - `{ kind: 'goal' }`：沿用上一回合冻结对象，不读可变默认表。
   - `{ kind: 'invalid' }`：清掉该会话 pending，冻结对象置为空集，摘除 `KB_QUERY_TOOLS` 并 `refreshAgentRestrict`。不调用 `agent.cancel`。
   - `{ kind: 'user', id }`：消费 `(sessionId, id)` 的 pending，并与当前 `getKnowledgeHost()` 存活库再过滤一次（去掉在 `sendToAgent` 与 `claim` 之间被删除的库；仍存活的库保留已采样名称）。没有这份快照时，回落当前默认挂载再与存活库求交并采样名称。写入 `huaanworkFrozenTurnKb`，按集合空/非空同步 attach 或 detach `KB_QUERY_TOOLS`，然后 `refreshAgentRestrict`。
4. 钩子自己的未预期同步异常：`agent.cancel({ kind: 'hook', reason: 'knowledge-attachment-sync-failed' })`。

- [ ] **Step 1: 写失败测试**

1. 同一会话排队 M1 `['kb-1']` 与 M2 `['kb-2']`，排队期间 `session.knowledge.set` 为 `['kb-3']`。M1、M2 各自冻结自己的快照，默认表为 `kb-3`。
2. D1 抢占出队的那条也带着入队时的快照，而不是出队瞬间的默认表。
3. 直接启动且请求没有顶层 `clientMessageId`：pending 键、followup 消息 id、传给 `dispatchAt` 的 id 是同一个。
4. 空标签首条带 `kbIds` 后在启动前取消：不留 `session-knowledge.json`。`kbIds: []` 不回落默认库。非法 `kbIds` 被拒绝。
5. 排队期间删除 `kb-1`：claim 时交集去掉它。已采样的名称在回合中改名后不变。
6. `goal` 沿用上一份冻结对象。`invalid` 清空并摘工具，不 `agent.cancel`。未挂库会话收到无 id 消息仍继续。
7. `dispatchAt` 抛错时只撤本次 pending。钩子异常才 `agent.cancel`。
8. 整理槽 id 与带子会话 header 的 claim 不写 `huaanworkFrozenTurnKb`，也不摘 `kb_org_*`。

- [ ] **Step 2: 运行测试确认失败**

Run:

```bash
corepack yarn workspace dsh-plugin-huaanwork vitest run tests/huaanwork-host/knowledge-turn-freeze.spec.ts
```

Expected: FAIL。

- [ ] **Step 3: 实现调度、admission 与 claimed 钩子**

- [ ] **Step 4: 运行测试与类型检查**

Run:

```bash
corepack yarn workspace dsh-plugin-huaanwork vitest run tests/huaanwork-host/knowledge-turn-freeze.spec.ts tests/huaanwork-host/turn-scheduler.spec.ts tests/huaanwork-host/turn-anchors.spec.ts tests/huaanwork-host/turn-scheduler-kb-organize.spec.ts tests/huaanwork-host/knowledge-org-isolation.spec.ts
corepack yarn workspace dsh-plugin-huaanwork tsc -p tsconfig.json --noEmit
```

Expected: PASS。

- [ ] **Step 5: 提交**

```bash
git add dsh-plugin-huaanwork/src/huaanwork-host/turn-scheduler.ts dsh-plugin-huaanwork/src/huaanwork-host/sessions.ts dsh-plugin-huaanwork/src/huaanwork-host/turn-anchors.ts dsh-plugin-huaanwork/src/huaanwork-host/knowledge/claimed-hook.ts dsh-plugin-huaanwork/src/huaanwork-host/index.ts dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-turn-freeze.spec.ts
git commit -m "feat(knowledge): freeze per-send knowledge snapshots and guard claimed turns"
```

---

### Task 3: 四条只读检索工具、半径窗口、策略接线与引用推送

**Files:**

- Create: `dsh-plugin-huaanwork/src/huaanwork-host/knowledge/query-tools.ts`
- Create: `dsh-plugin-huaanwork/src/huaanwork-host/knowledge/wiki-read.ts`（Task 5 的 `knowledge.wikiFile` 共用）
- Modify: `dsh-plugin-huaanwork/src/huaanwork-host/knowledge/storage-db.ts`（`CHUNK_WINDOW_*` 约 L76；`getChunkWithWindow` 约 L1007）
- Modify: `dsh-plugin-huaanwork/src/huaanwork-host/knowledge/host.ts`（`DEFAULT_GET_CHUNK_WINDOW` 约 L59；`getChunk` 约 L978；暴露 `readWikiFile` / `isSourceUnavailable(kbId)` 复用闭包私有 `sourceUnavailableFor` 约 L352，供 `wiki-read.ts` 与 Task 5 共用）
- Modify: `dsh-plugin-huaanwork/src/huaanwork-host/child-sessions.ts`（现 `parentSessionOf` 约 L32 只走一跳；新增带环保护的上溯，原一跳函数保留给现有调用方）
- Modify: `dsh-plugin-huaanwork/src/huaanwork-guardrails/policy.ts`（`SESSION_ATTACHED_TOOLS` 约 L34–46）
- Modify: `packages/huaanwork-policy/src/decide.ts`（显式工具分支约 L137–155，4 个 `kb_*` 加在 `kb_org_*` 旁边）
- Modify: `dsh-plugin-huaanwork/src/huaanwork-guardrails/model.ts`（`isRegisteredToolName` 约 L62–85）
- Modify: `dsh-plugin-huaanwork/src/huaanwork-host/index.ts`（`tools` effect 约 L543–613。`toolCtx` 显式带上 `huaanworkFrozenTurnKb`、`huaanworkChildTurnKnowledge`、`huaanworkTurnAnchors`、`huaanworkEmit`、`huaanworkAttachments` 与 `root`，再注册 `registerKnowledgeQueryTools`。执行时用 `getKnowledgeHost()`，不捕获 effect 局部的 `knowledgeHost`）
- Test: `dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-query-tools.spec.ts`
- Test: `dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-storage.spec.ts`（半径语义替换原总片数断言）
- Test: `packages/huaanwork-policy/src/decide.test.ts`
- Test: `dsh-plugin-huaanwork/tests/huaanwork-guardrails/policy.cordis.spec.ts`
- Test: `dsh-plugin-huaanwork/tests/huaanwork-guardrails/model.spec.ts`

**工具契约:**

- `resolveMountedKnowledgeContext(ctx, sessionId)` 返回 `{ rootSessionId, clientMessageId?, knowledge: FrozenTurnKnowledge }`。先看 `huaanworkChildTurnKnowledge.get(sessionId)`：命中则**直接返回** `{ rootSessionId: entry.rootSessionId, clientMessageId: entry.clientMessageId, knowledge: entry.knowledge }`（绝不回查尚未更新的 `turnAnchors`，确保首条 `@` 与切库 `@` 引用精确归属本次 `followupId`）。未命中则沿父链上溯：`visited` 集合防环，深度上限 8；每一跳先看该会话的 `huaanworkChildTurnKnowledge`（命中即直接返回），走到没有父会话的根时读 `huaanworkFrozenTurnKb` 与 `huaanworkTurnAnchors.current(root)?.clientMessageId`。`parentSessionOf` 本身仍是一跳，检索与提示词不得只调用一次就当成根。
- `kb_list_docs({ kbId?, query?, limit? })`：`limit` 默认 50，上限 200。省略 `kbId` 时按冻结集顺序逐库列出，合并后截断到 `limit`；途中库已删则跳过。指定的 `kbId` 不在冻结集，或该库已删：返回 `{ error: 'knowledge-base-removed', kbId }`。
- `kb_search({ query, kbIds?, topK? })`：`topK` 默认 8，上限 20。传入的 `kbIds` 先与冻结集求交，交为空则不查库。多库按规格 §7.2 倒数排名归并。某库途中删除则跳过，其余照常返回。成功后追加切片引用并 `emit({ event: 'knowledge/citation', sessionId: rootSessionId, citation })`。
- `kb_read_chunk({ kbId, docId, ordinal, window? })`：`window` 是半径，默认 1，钳制 `[0, 5]`。`kbId` 必须属于冻结集。`host.getChunk` 的 `kb-removed` / `chunk-missing` / `version-mismatch` 原样映射为工具错误对象，不中断回合。成功引用的 `searchMode` 为 `'chunk'`。
- `kb_read_wiki({ kbId, path? })`：`path` 缺省 `INDEX.md`。走 `host.readWikiFile` / `wiki-read.ts`：拒绝穿越与符号链接，`wiki-reset-pending` 拒读，正文 ≤ 256 KiB，返回 `wikiSha256`。可选的调用方期望哈希不一致时返回 `versionMismatch`，不把新正文当成命中历史。`title` 取 frontmatter 标题，没有则取正文第一行 ATX 标题。`sourceUnavailable` 复用宿主 `sourceUnavailableFor`（经 `KnowledgeHost` 暴露，不复制第二套 `stat + access`）。库已删返回 `{ error: 'knowledge-base-removed', kbId }`。
- `clientMessageId === undefined` 时工具仍返回结果，不写引用文件，也不发 `knowledge/citation`。
- `decide.ts`：4 个 `kb_*` 在 `ask` / `smart` / `full` 以及无人值守下，已挂载则 `ALLOW`，未挂载则 `deny`。不把它们送进审批。`policy.ts` 的 `SESSION_ATTACHED_TOOLS` 与 `model.ts` 的 `isRegisteredToolName` 加入这 4 个名字。`pre-execute` 与 `guard` 两条缝都要有回归。

- [ ] **Step 1: 写失败测试**

覆盖：冻结集之外的 `kbId` 不能搜到；半径 1 返回目标片及其前后各一片（文首则只有后一片）；半径 5 最多 11 片；旧的「window=1 只返回 1 片」存储断言改为半径断言；深度 2 孙代能上溯到根冻结集；无 `clientMessageId` 不落盘；`wiki-reset-pending` 拒读；途中删库时搜索跳过、定向读返回 `knowledge-base-removed`。

- [ ] **Step 2: 运行测试确认失败**

Run:

```bash
corepack yarn workspace dsh-plugin-huaanwork vitest run tests/huaanwork-host/knowledge-query-tools.spec.ts tests/huaanwork-host/knowledge-storage.spec.ts
```

Expected: 新断言 FAIL。

- [ ] **Step 3: 实现工具、半径存储与策略接线**

- [ ] **Step 4: 运行测试与类型检查**

Run:

```bash
corepack yarn workspace @huaanwork/policy test
corepack yarn workspace dsh-plugin-huaanwork vitest run tests/huaanwork-host/knowledge-query-tools.spec.ts tests/huaanwork-host/knowledge-storage.spec.ts tests/huaanwork-guardrails/policy.cordis.spec.ts tests/huaanwork-guardrails/model.spec.ts
corepack yarn workspace dsh-plugin-huaanwork tsc -p tsconfig.json --noEmit
```

Expected: PASS。`decide.test.ts` 含在 `@huaanwork/policy test` 中。

- [ ] **Step 5: 提交**

```bash
git add dsh-plugin-huaanwork/src/huaanwork-host/knowledge/query-tools.ts dsh-plugin-huaanwork/src/huaanwork-host/knowledge/wiki-read.ts dsh-plugin-huaanwork/src/huaanwork-host/knowledge/storage-db.ts dsh-plugin-huaanwork/src/huaanwork-host/knowledge/host.ts dsh-plugin-huaanwork/src/huaanwork-host/child-sessions.ts dsh-plugin-huaanwork/src/huaanwork-guardrails/policy.ts dsh-plugin-huaanwork/src/huaanwork-guardrails/model.ts packages/huaanwork-policy/src/decide.ts dsh-plugin-huaanwork/src/huaanwork-host/index.ts dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-query-tools.spec.ts dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-storage.spec.ts packages/huaanwork-policy/src/decide.test.ts dsh-plugin-huaanwork/tests/huaanwork-guardrails/policy.cordis.spec.ts dsh-plugin-huaanwork/tests/huaanwork-guardrails/model.spec.ts
git commit -m "feat(knowledge): add read-only kb query tools and radius chunk windows"
```

---

### Task 4: 五类子代理血缘、动态技能白名单与 `knowledge-prompt.ts`

**Files:**

- Create: `dsh-plugin-huaanwork/src/huaanwork-guardrails/knowledge-prompt.ts`
- Modify: `dsh-plugin-huaanwork/src/profile.ts`（紧邻 `huaanwork-thinking-prompt` 注册 `huaanwork-knowledge-prompt`）
- Modify: `dsh-plugin-huaanwork/tsdown.config.ts`
- Modify: `dsh-plugin-huaanwork/package.json`（新增 `./huaanwork-guardrails/knowledge-prompt` export）
- Modify: `dsh-plugin-huaanwork/src/huaanwork-host/sessions.ts`（`sendToAgent` 约 L540–552 调用 `dispatchAt(...)` 时传入确定的 `followupId` 与 `turnKnowledge`，含空集对象）
- Modify: `dsh-plugin-huaanwork/src/huaanwork-host/agent-invoke.ts`（`dispatchAt`、`AgentPackageRuntimeFace.dispatch` 接收可选 `followupId` 与 `turnKnowledge`，转发时按条件展开满足 `exactOptionalPropertyTypes`）
- Modify: `dsh-plugin-huaanwork/src/huaanwork-host/agent-package/host.ts`（`AgentPackageDispatchInput` 接收可选 `followupId` 与 `turnKnowledge`；`dispatch` 换 id 约 L1187；`dispatchTeamMember` 对称路径约 L1675；两处 `releaseChildBindings` 约 L839 与 L1380）
- Modify: `dsh-plugin-huaanwork/src/huaanwork-guardrails/skills.ts`（`Context.on` 约 L146；`startReservedChildId` ALS 约 L283 与 `startActivation` 约 L691/L832；`applyKind` / `restrictKind` 约 L335–370；`agent/created` 约 L495；`subagent/start` 约 L503；`subagent/end` 约 L542；旧 `start` 约 L600；activation 的 legacy 收窄约 L944）
- Modify: `dsh-plugin-huaanwork/src/huaanwork-guardrails/agent-attachments.ts`（`agentPackageChildAttachmentNames` 约 L34；不改 `AGENT_PACKAGE_CHILD_TOOLS` 常量）
- Test: `dsh-plugin-huaanwork/tests/huaanwork-guardrails/knowledge-lineage-execution.spec.ts`
- Test: `dsh-plugin-huaanwork/tests/profile.spec.ts`（`expectedOrder` 约 L1481，在 `huaanwork-thinking-prompt` 之后加入 `huaanwork-knowledge-prompt`）

**提示词插件:**

```ts
ctx.systemPrompt.context({
  name: 'huaanwork:knowledge-context',
  order: 90,
  required: true,
  interpolate: false,
  text: (context) => string,
})
```

`order: 90` 位于上游 `CONTEXT_ORDERS` 的 `WORKING_DIRECTORY = 100` 之前，也避开整理槽 setup 使用的 `40`。缺 `name` 或有限数 `order` 时，上游 `systemPrompt.context` 直接 `TypeError`。`text` 必须是回调：`agent.ts` 每步 `refreshContext()` 会重算它。回调从插件 `ctx` 上的 holder 读取已经采样的冻结对象（优先 `huaanworkChildTurnKnowledge.get(sessionId)?.knowledge`，未命中则沿父链/根会话读 `huaanworkFrozenTurnKb`），用 `context.agent` 只取 session id。无 agent、整理槽、或冻结集为空时返回 `""`。正文是冻结的库名称、id 与引用规范，不含 `docCount`。库名里的 `{{季度}}` 保持字面量。插件不 import `knowledge/host-ref.ts`。

**五类路径（冻结集为空时五条都不挂 `kb_*`、不扩 `allow`）:**

- **可选字段转发与预留 id 提前重键公共约束（`exactOptionalPropertyTypes` + Step 1 时序）：**
  - `sessions.ts:540-552` 调用 `dispatchAt(...)` 时始终传入确定的 `followupId: string` 与确定的 `turnKnowledge: FrozenTurnKnowledge`（即便本回合冻结集为空，也传 `{ kbIds: [], kbs: [] }` 对象，不省略）。`dispatchAt` 向 `packageRuntime.dispatch` 与 legacy 内部转发可选字段时，沿用 `agent-invoke.ts:142` 的条件展开（`...(opts.followupId === undefined ? {} : { followupId: opts.followupId })`、`...(opts.turnKnowledge === undefined ? {} : { turnKnowledge: opts.turnKnowledge })`），满足 `tsconfig.json` 的 `exactOptionalPropertyTypes: true`。
  - 当 `dispatch()` 或 `legacy @agent` 收到确定的 `turnKnowledge` 且 `kbIds.length === 0` 时，仍需按 `reservedChildId` 写入空的 `ChildTurnKnowledge` 条目（`{ rootSessionId: sessionId, clientMessageId: followupId, knowledge: turnKnowledge }`），但**绝不**挂载 `KB_QUERY_TOOLS`、**绝不**将 `KB_QUERY_TOOLS` 并入 `allow`。原因：「第 1 轮挂 `kb-1` → 第 2 轮清空挂载后立刻 `@slug` / `@legacy`」时，`await dispatchAt` 早于父会话第 2 轮 `agent/inbox/claimed`；写空 `ChildTurnKnowledge` 可使 Step 1 的 `knowledge-prompt` 精确命中空集并返回 `""`，防止回落到尚未覆盖的第 1 轮父 `huaanworkFrozenTurnKb` 造成旧库名串味。
  - 上游 `manager.ts:956` 在 `materialize` 末尾派发 `subagent/start`，随后同步进 `submitMaterialized` → `followup` → `preStep` → `systemPrompt.assemble`（首次 `await` 前即完成工具表采集与 `text(context)`）。`skills.ts` 的 `startActivation` 包装（约 L691、L832）新增第 4 个 ALS `startReservedChildId = new AsyncLocalStorage<string | undefined>()`：在 `hostManaged` 为真且 `typeof specChildId === 'string' && specChildId.length > 0` 时绑定 `specChildId`，其余（含嵌套派发）显式覆盖为 `undefined`。`subagent/start` 在 `consumePendingSpawn` **之前**检查：若 `reservedId = startReservedChildId.getStore()` 存在且 `reservedId !== info.id`，且 `entry = ctx.huaanworkChildTurnKnowledge?.get(reservedId)` 存在（`parentId` 已知时再校验 `entry.rootSessionId === parentId` 或归属当前父链），立即将同一 `entry` 对象引用重键到 `info.id`（仅在 `get(reservedId) === entry` 时删除旧键）；若 `entry.knowledge.kbIds.length > 0`，同步把 `KB_QUERY_TOOLS` 从 `reservedId` 搬到 `info.id` 并 `refreshAgentRestrict(ctx, info.id)`。此举同时覆盖 `dispatch()`、`dispatchTeamMember()` 与 `legacy @agent`，且不依赖无 `childId` 字段的 `LegacyAgentRequest` 或进程级单槽。`startActivation` 返回后的重键代码保留为幂等安全网（适配不派发 `subagent/start` 的测试桩）。

1. **`dispatch()`。** `sessions.ts:540-552` 传入本次预写进 `huaanworkPendingTurnKb` 的确定 `{ followupId, turnKnowledge }`，`dispatchAt` 以条件展开透传给 `packageRuntime.dispatch`。这个 `followupId` 是独立字段，不复用 `at.clientMessageId`（后者可以缺省，且只锚本地卡片）。收到 `turnKnowledge` 时按 `reservedChildId` 写入 `ChildTurnKnowledge` 条目 `{ rootSessionId: sessionId, clientMessageId: input.followupId, knowledge: turnKnowledge }`；仅当 `turnKnowledge.kbIds.length > 0` 时并入 `turnAllow` 并按 `reservedChildId` 预挂 `KB_QUERY_TOOLS`。provider 实际 `childId` 与 `reservedChildId` 不同时，主路径已由 `subagent/start` 提前重键，此处保留幂等补挂与 `refreshAgentRestrict(actualId)`。`releaseChildBindings` 按对象引用同一性扫描 `huaanworkChildTurnKnowledge`（覆盖预留 id、换 id 后的实际 id 及深度 2 孙代），删除匹配键并对所有匹配键与已绑定子会话摘除 `KB_QUERY_TOOLS`。
2. **`dispatchTeamMember()`。** 与 `dispatch()` 对称：读父会话已冻结的 `huaanworkFrozenTurnKb.get(sessionId)`，非空时写入 `ChildTurnKnowledge` 条目 `{ rootSessionId: sessionId, clientMessageId: input.clientMessageId ?? ctx.huaanworkTurnAnchors?.current(sessionId)?.clientMessageId, knowledge: frozenKnowledge }`（满足 `exactOptionalPropertyTypes: true`）并按 `reservedChildId` 预挂 `KB_QUERY_TOOLS`；换 id 时由 `subagent/start` 提前重键，此处保留幂等补挂与 `refreshAgentRestrict`，`releaseChildBindings` 按同一对象引用清理全部匹配键与 `KB_QUERY_TOOLS`。不复制一套新的取消/清理状态机；只在现有镜像路径上补知识库字段。
3. **深度 2 孙代。** 上游在 `startActivation` 返回到 `skills.ts` 后半段之前就会 `submitMaterialized` 并跑子代理 Step 1。因此复制父级 `ChildTurnKnowledge` 同一对象引用、挂载 `KB_QUERY_TOOLS`、`refreshAgentRestrict` 放在 `subagent/start` 监听里，并且在该监听调用 `consumePendingSpawn` 之前完成。`startActivation` 返回之后的代码只做幂等补挂。父会话在 `huaanworkPackageChildAllow` 中时，只有继承 allow 含 `KB_QUERY_TOOLS` 才挂载，避免旧的无库包儿童吃进父会话后来的知识库。
4. **`legacy @agent`。** 不改目录 `detail.allow`，不改 `filterAgentAllow`。同样消费 `sessions.ts:540-552` 传入 `dispatchAt` 的确定 `{ followupId, turnKnowledge }`。收到 `turnKnowledge` 时按 `reservedChildId` 写入 `ChildTurnKnowledge` 条目 `{ rootSessionId: sessionId, clientMessageId: opts.followupId, knowledge: turnKnowledge }`；仅当 `turnKnowledge.kbIds.length > 0` 时运行时 allow 为现有过滤结果并上 `KB_QUERY_TOOLS` 并按 `reservedChildId` 预挂 `KB_QUERY_TOOLS`。`handle.childId` 不同时由 `subagent/start` 提前重键，此处保留幂等重键、清理 `reservedChildId` 并刷新 restrict。`cleanupLegacyRun` 同时按 `reservedChildId`、`handle?.childId` 以及本次 `ChildTurnKnowledge` 对象引用清理条目与 `KB_QUERY_TOOLS`（防止启动中途取消在 `subagent/start` 之后泄漏新 id）。旧 `start` 包装（约 L600）与 activation 包装（约 L944）只挂 `legacy.allow` / `current.allow` 与 `KB_QUERY_TOOLS` 的交集，且该子会话冻结集非空。两条包装都不无条件 attach。
5. **`explore` / `test-fix` 与普通嵌套子代理。** `agent/created` 早于 `subagent/start`，并且会立刻 `consumePendingSpawn → applyKind`。`applyKind` 里的 `new Set(wantedTools(kind))` 会永久固定当时的集合；随后 `kinds.has(agent)` 为真，`subagent/start` 里再次 `applyKind` 会直接返回。`restrictKind` 现在调用的是 `exploreAllowList` / `testFixAllowList`，不是 `wantedTools`。改法：
   - `tools.guard` 在每次调用时执行 `wantedToolsForSession(ctx, sessionIdOf(agent), kind).includes(execution.name)`，不在注册时拍 `Set`。
   - `tools/pre-execute` 的静态 `wantedTools(kind)` 改为同一次动态判定。
   - `restrictKind` 使用 `wantedToolsForSession(...).filter(name => existing.includes(name))`。`exploreAllowList` 与 `testFixAllowList` 的导出名和参数保持不变，供仍按「现有 schema 过滤」使用的调用方。
   - `subagent/start` 在登记父子关系、写入 `childTurnKnowledge`、挂上 `KB_QUERY_TOOLS` 并 `refreshAgentRestrict` 之后，若 `kinds.get(child)` 已有值，再调用一次 `restrictKind(child, existingKind)`。

**`subagent/end` 与 `session/disposed`:**

- `subagent/end`（`skills.ts` 约 L542）：在现有 `forgetChildSession(info.id)` 与删除 models/roots 旁边，补充按子会话键 `info.id` 摘除 `KB_QUERY_TOOLS` 附件并执行 `ctx.huaanworkChildTurnKnowledge?.delete(info.id)`。
- `session/disposed`：`skills.ts` 的 `Context.on` 目前没有 `'session/disposed'`，第三参类型是 `prepend?: boolean`，传 `{ global: true }` 不会变成全局监听。上游 `session/disposed` 按会话作用域分发；`turn-anchors.ts` 已用 `{ global: true }` 才能收到。扩展该 `on` 签名，注册 `ctx.on('session/disposed', listener, { global: true })`。监听只清理这个 `sessionId` 的内存态：按当前会话键 `sessionId` 摘除 `KB_QUERY_TOOLS` 附件、执行 `ctx.huaanworkChildTurnKnowledge?.delete(sessionId)`（按子会话键删除，避免误按 `entry.rootSessionId` 反向匹配导致子会话条目泄漏；父会话彻底删除时的整树清扫归 Task 1 `releaseSessionRuntime`）并 `forgetChildSession(sessionId)`。不删 `huaanworkSessionKnowledge`，不删 `session-knowledge.json`。

- [ ] **Step 1: 写实际执行失败测试**

必须走过 `present-as`、`skills.ts` 的 restrict/guard、`policy` 的 `pre-execute`/`guard` 和工具 `execute`。只断言 `isAgentToolAttached` 不算通过。

1. 空标签首条消息直接 `@pkg-slug` 与 `@legacy-agent`：子代理 Step 1 的提示词含本次库名称，`kb_search` 返回结果，引用归到本次 `followupId`。
2. 已有会话从 `kb-1` 换到 `kb-2` 后的第一条 `@` 命中 `kb-2`；已有会话从 `kb-1` 清空为 `[]` 后的第一条 `@pkg-slug` / `@legacy-agent`（在父第 2 轮 `agent/inbox/claimed` 之前）Step 1 提示词返回空串不混入旧 `kb-1`，且不可见/不可执行 `kb_search`。
3. `dispatchTeamMember`、深度 2 孙代、`explore`、`test-fix`、普通嵌套子代理都能执行 `kb_search`；结束后附件与 `childTurnKnowledge` 已清。
4. `agent/created` 早于 `subagent/start` 的夹具里，`explore` / `test-fix` 仍能执行 `kb_search`。provider 换成另一个 child id（经 `subagent/start` 触发 Step 1 组装）时，**新 id 的 Step 1 提示词即含本次库名称、`kb_search` 成功执行且引用使用本次 `followupId`**，旧预留 id 的附件与条目已清。
5. 未挂库时 5 类子代理都看不见 `kb_search`，执行被拒绝。旧 `start` 包装（`skills.ts` 约 L600，当前 dormant）在 allow 不含 `kb_*` 时也不把它们挂到子会话。
6. 库名含 `{{季度报告}}` 不抛插值错误，提示词不含文档数。回合中改名不改变已采样文本。整理槽提示词不混入 `huaanwork:knowledge-context` 的查询说明。
7. `session/disposed` 以全局方式派发时清掉子会话内存态，默认挂载文件还在。

- [ ] **Step 2: 运行测试确认失败**

Run:

```bash
corepack yarn workspace dsh-plugin-huaanwork vitest run tests/huaanwork-guardrails/knowledge-lineage-execution.spec.ts
```

Expected: FAIL。

- [ ] **Step 3: 实现插件与五条血缘**

- [ ] **Step 4: 运行回归**

`tests/huaanwork-host/agent-package-host.spec.ts` 不存在。包运行时回归用下面两个文件。

Run:

```bash
corepack yarn workspace dsh-plugin-huaanwork vitest run tests/huaanwork-guardrails/knowledge-lineage-execution.spec.ts tests/huaanwork-guardrails/skills.spec.ts tests/huaanwork-host/agent-package-runtime.spec.ts tests/huaanwork-guardrails/package-subagent-lineage.spec.ts tests/huaanwork-host/expert-team-dispatch.spec.ts tests/profile.spec.ts
corepack yarn workspace dsh-plugin-huaanwork tsc -p tsconfig.json --noEmit
```

Expected: PASS。

- [ ] **Step 5: 提交**

```bash
git add dsh-plugin-huaanwork/src/huaanwork-guardrails/knowledge-prompt.ts dsh-plugin-huaanwork/src/profile.ts dsh-plugin-huaanwork/tsdown.config.ts dsh-plugin-huaanwork/package.json dsh-plugin-huaanwork/src/huaanwork-host/sessions.ts dsh-plugin-huaanwork/src/huaanwork-host/agent-invoke.ts dsh-plugin-huaanwork/src/huaanwork-host/agent-package/host.ts dsh-plugin-huaanwork/src/huaanwork-guardrails/skills.ts dsh-plugin-huaanwork/src/huaanwork-guardrails/agent-attachments.ts dsh-plugin-huaanwork/tests/huaanwork-guardrails/knowledge-lineage-execution.spec.ts dsh-plugin-huaanwork/tests/profile.spec.ts
git commit -m "feat(knowledge): pass frozen knowledge through five subagent paths"
```

---

### Task 5: 宿主接线、缺失的后端能力、16 条路由与 108 条契约

**Files:**

- Modify: `dsh-plugin-huaanwork/src/runtime.ts`（`KnowledgeNativeCapability { revealInFolder(path: string): Promise<void> }`）
- Modify: `dsh-plugin-huaanwork/src/host-runtime-bridge.ts`（`native:revealKnowledgePath` 与 `narrowKnowledgeNativeCapability`；无头环境返回明确错误）
- Modify: `dsh-plugin-huaanwork/src/electron-runtime.ts`（只调用 `shell.showItemInFolder`）
- Modify: `dsh-plugin-huaanwork/src/huaanwork-host/index.ts`（知识库 effect 内接线 organizer 门面与 changed/event 监听；`apply` 里紧邻 artifact native 注入 `narrowKnowledgeNativeCapability`。`knowledgeHost` 与 `organizer` 是该 effect 的局部变量，路由与工具不捕获它们，继续经 `getKnowledgeHost()` 与本任务新增的 organizer 门面读取）
- Create: `dsh-plugin-huaanwork/src/huaanwork-host/knowledge/organizer-ref.ts`（与 `host-ref.ts` 相同的按身份注销）
- Modify: `dsh-plugin-huaanwork/src/huaanwork-host/knowledge/types.ts`（`UpsertDocumentInput` 与 `DocumentRecordSummary` 新增可空 `parsedPages` / `totalPages`）
- Modify: `dsh-plugin-huaanwork/src/huaanwork-host/knowledge/storage-protocol.ts`（`StorageWorkerRequest` / `StorageResultMap` 新增 `getDoc` op，按 `(kbId, docId)` 查单文档）
- Modify: `dsh-plugin-huaanwork/src/huaanwork-host/knowledge/storage-client.ts`（`KnowledgeStorageClient` 暴露 `getDoc`）
- Modify: `dsh-plugin-huaanwork/src/huaanwork-host/knowledge/storage-worker.ts`（`dispatch` 接入 `getDoc`）
- Modify: `dsh-plugin-huaanwork/src/huaanwork-host/knowledge/host.ts`（单文档查询 `getDoc`、wiki 树、非阻塞整理门面所需的查询；`composeSummary` 填进度与 `watching`-only `quarantined-errors`）
- Modify: `dsh-plugin-huaanwork/src/huaanwork-host/knowledge/sync-engine.ts`（同步/重建进度；PDF 的 `parsedPages` / `totalPages` 同时在常规对账 `upsertDocument` 约 L800 与重建路径 `upsertRebuildDocument` 约 L1678 两处进入 upsert）
- Modify: `dsh-plugin-huaanwork/src/huaanwork-host/knowledge/storage-db.ts`（schema v2 与单文档查询 `getDoc`）
- Modify: `dsh-plugin-huaanwork/src/huaanwork-host/knowledge/organizer.ts`（批次进度；供路由调用的非阻塞手动入口）
- Create: `dsh-plugin-huaanwork/src/huaanwork-host/knowledge-routes.ts`
- Modify: `dsh-plugin-huaanwork/src/huaanwork-host/routes.ts`（展开 `...knowledgeRoutes`；`RouteContext` 增加可选 `knowledgeNative`）
- Modify: `dsh-plugin-huaanwork/src/client-huaanwork/rpc-types.ts`
- Modify: `dsh-plugin-huaanwork/src/client-huaanwork/api.ts`（在 `ROUTES` 表登记 16 条，GET 用现有 `objectQuery`；调用方继续 `rpcCall`，不新增 16 个导出函数。`LONG_RUNNING_METHODS` 约 L8）
- Modify: `docs/superpowers/specs/2026-11-24-knowledge-base-design.md`（回填口径第 3、4、5 条：schema v2 页数列、`quarantined-errors` 仅覆 `watching` 与 `searchMode: 'chunk'`）
- Modify: 上文 Global Constraints 列出的 5 处路由全表/契约与长度测试（`routes.spec.ts` `ALL_METHODS`/`implemented`、`api.spec.ts` `EXPECTED_ROUTES`、`route-contract.spec.ts`、`knowledge-organizer.spec.ts`），以及 `market-routes.spec.ts`
- Test: `dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-routes.spec.ts`
- Test: `dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-storage.spec.ts`（v1→v2 schema 迁移、单文档 `getDoc` 与 `parsedPages`/`totalPages` 读写回归）

**必须在本任务实现、目前宿主上不存在的能力:**

1. **`knowledge.wikiTree`。** 扫描该库 `wiki/`。拒绝把符号链接当作目录或文件读入。`wiki/docs/<docId>.md` 用数据库映射成人类可读的 `displayName + relPath`，响应里不出现用 uuid 当标题。`wiki-reset-pending` 时拒绝读取并返回该状态。
2. **`knowledge.wikiFile`。** 与 `kb_read_wiki` 共用 `wiki-read.ts`。查询键是 `id`、`path`、可选 `expectedSha256`。区分 `kb-removed` 与 `file-missing`。哈希不一致时返回 `versionMismatch` 与当前 `wikiSha256`，不把新正文当作所请求的版本。
3. **`knowledge.organize` / `knowledge.organizeCancel`。** `triggerManual` 今天会 `await scheduleEvaluate()`，而 `scheduleEvaluate` 会等到本批 `lifecycle`（`organizer.ts` 约 L843 与 L861），也就是等到模型整理结束。客户端 `REQUEST_TIMEOUT_MS` 是 180 秒（`api.ts` 约 L6），只把 `session.send` / `session.resume` 放进 30 分钟名单。路由若直接 await，会在整理仍合法运行时被客户端判超时。`knowledge.organize` 的契约是：同步 `assertOrganizeAllowed`、同步清掉该库的 M-1 `user-stop` 抑制闩并递增获取本次手动请求代际号 `gen`，再把 Task 0 的等待、代际/抑制闩/允许态复核、失败重置（重置后再次复核代际/抑制闩/允许态）和评估排进按库串行的后台队列（挂 `.catch(logger)` 绝不产生 unhandled rejection，且后台任务绝不再清闩；一旦代际已变或新 `user-stop` 闩已挂上则立刻中止，不重置计数、不调 `scheduleEvaluate`），HTTP 立刻返回 `{ accepted: true, id }`。测试要在整理 agent 仍在运行时观察到这个返回。`knowledge.organizeCancel` 直接调用 `cancelForKb(id, 'user-stop')`（**不得**排进上述手动后台队列，避免被 `waitForKbSlotIdle` 堵住），并在 `inFlight === undefined` 早退前即同步递增代际号并挂上 Task 0 的 `user-stop` 抑制闩；它等待的是在途取消结算，不是新的一轮模型。
4. **`knowledge.reveal`。** 经 `storage-db` → `storage-worker` → `storage-protocol` → `storage-client` → `host` 增加按 `(kbId, docId)` 读取单条 `relPath` 的 `getDoc` 查询（现有 `listDocs` 只有 `pathQuery` 分页）。`docId` 与 `relPath` 二选一。`realpath` 必须仍在该库 `sourceDir` 内。越界、库已删、文档不存在分别返回明确错误。通过后才 `revealInFolder`。
5. **`knowledge/changed` 与 `knowledge/event`。** 规格 §8.3 把二者放在 M1-3。宿主、同步引擎、整理器在状态或事件提交之后调用监听。`changed` 按库合并，短时间多次同步只发一帧最新摘要，避免 2,000 个文件刷满 websocket。`event` 携带已经落盘的那条整理/同步事件。两条事件都不带 `sessionId`。载荷字段写进 `rpc-types.ts`，并在本任务的路由测试里断言有发射。

**列表字段与长操作:**

- `composeSummary` 在 `syncing` / `rebuilding` 时带 `syncingProgress: { completed, total }`，在 `organizing` 时带 `organizeProgress: { currentBatch, totalBatches }`。空闲时省略这两项。仅当底座阶段为常态空闲 `watching` 且 `stats.failedOrganizeDocs > 0` 时，展示 `phase` 才派生为 `quarantined-errors`（绝不覆写 `source-unavailable`、`index-error`、`wiki-reset-pending`、`watch-paused`、`watch-failed`、`waiting-turn-slot`、`blocked-*` 或同步/重建/整理态）。
- `knowledge.docs` 返回文档上的 `parsedPages` 与 `totalPages`（可空），常规对账与重建路径两处 upsert 均透传。schema 迁移按口径第 3 条。
- `knowledge.rebuild`、`knowledge.sync`、`knowledge.update` 加入 `LONG_RUNNING_METHODS`（30 分钟预算）；`knowledge.sync` 同步等待 `host.sync(id)` 完成后返回 `{ accepted: true }`。`knowledge.organize` 与 `knowledge.organizeCancel` 不加入；它们的实现必须在普通 180 秒预算内返回。
- `session.knowledge.set`：校验 `kbIds`（去重、拒绝未知库和删除中的库），版本加 1，原子写 `session-knowledge.json`，并更新内存 Map。`session.knowledge.get` 返回该会话 `kbIds`、`citations` 与当前 `version`。

**16 条路由（无 `:id` 路径、无 PATCH、无 DELETE）:**

| 方法 | HTTP | 库/会话键 | 其他请求键 | 响应里必须能看出的结果 |
| --- | --- | --- | --- | --- |
| `knowledge.list` | GET | 无 | 无 | 库摘要数组，含 `phase`、可选进度 |
| `knowledge.create` | POST | 无 | `name`, `sourceDir`, 可选 `autoOrganize` | 新建记录 |
| `knowledge.update` | POST | `id` | 可选 `name`, `sourceDir`, `autoOrganize`, `watchPaused` | 更新后的记录 |
| `knowledge.remove` | POST | `id` | 无 | 已接受删除 |
| `knowledge.sync` | POST | `id` | 无 | 等待同步完成后的 `{ accepted: true }` |
| `knowledge.rebuild` | POST | `id` | 无 | 已完成重建的 `{ accepted: true }` |
| `knowledge.organize` | POST | `id` | 可选 `docId`, `retryFailed` | `{ accepted: true, id }`，不等模型结束 |
| `knowledge.organizeCancel` | POST | `id` | 无 | 已挂上 `user-stop` 抑制 |
| `knowledge.docs` | GET | `id` | 可选 `pathQuery`, `status`, `organizeState`, `limit`, `offset` | 文档数组 `docs` 与总数 `total`，含可空页数字段 |
| `knowledge.wikiTree` | GET | `id` | 无 | 树节点含可读名；reset pending 时拒绝 |
| `knowledge.wikiFile` | GET | `id` | `path`, 可选 `expectedSha256` | 正文与 `wikiSha256`，或 `versionMismatch` |
| `knowledge.events` | GET | `id` | 可选 `limit`, `filter`（线缆枚举 `'all' \| 'alerts' \| 'organize' \| 'sync'`，对齐 `events.ts:36` `KnowledgeEventFilter`，非法值 400 拒绝） | 事件数组 |
| `knowledge.chunk` | GET | `id` | `docId`, `ordinal`, 可选半径 `window`, `expectedSha256`, `expectedExtractConfigHash` | 结构化 `status` 四分支响应（规格 §9.3） |
| `knowledge.reveal` | POST | `kbId` | `docId` 或 `relPath` | 已定位，或越界/缺失错误 |
| `session.knowledge.get` | GET | `sessionId` | 无 | `kbIds`、`citations` 与 `version` |
| `session.knowledge.set` | POST | `sessionId` | `kbIds` | 写回后的 `kbIds` 与 `version` |

`route-contract.spec.ts` 的必含键比对的是 `CLIENT_REQUIRED_KEYS` 与 `SERVER_EXPECTED_KEYS` 这两份手写表（去掉 `OPTIONAL_KEYS_WHITELIST` 后双向相等），外加 HTTP 动词和 path。键名必须就是 handler 成功返回值的顶层键。库记录内部的 `syncingProgress`、`phase` 等不算顶层键。`knowledge.reveal` 的请求库键保持 `kbId`，不改成 `id`。

成功路径顶层键：

| 方法 | 必含 | 可选（只在部分分支出现） |
| --- | --- | --- |
| `knowledge.list` | `knowledgeBases` | 无 |
| `knowledge.create` | `knowledgeBase` | 无 |
| `knowledge.update` | `knowledgeBase` | 无 |
| `knowledge.remove` | `removed` | 无 |
| `knowledge.sync` | `accepted` | 无 |
| `knowledge.rebuild` | `accepted` | 无 |
| `knowledge.organize` | `accepted`, `id` | 无 |
| `knowledge.organizeCancel` | `accepted`, `id` | 无 |
| `knowledge.docs` | `docs`, `total` | 无 |
| `knowledge.wikiTree` | `nodes` | 无 |
| `knowledge.wikiFile` | `wikiSha256` | `body`, `title`, `sourceUnavailable`, `versionMismatch` |
| `knowledge.events` | `events` | 无 |
| `knowledge.chunk` | `status`, `kbId`, `docId` | `kbName`, `chunks`, `relPath`, `sha256`, `extractConfigHash`, `stale`, `sourceUnavailable`, `targetOrdinal`, `currentSha256`, `currentExtractConfigHash` |
| `knowledge.reveal` | `ok` | 无 |
| `session.knowledge.get` | `kbIds`, `citations`, `version` | 无 |
| `session.knowledge.set` | `kbIds`, `version` | 无 |

`knowledge.chunk` 例外按规格 §9.3 返回结构化四分支 `status`（`'ok' | 'kb-removed' | 'chunk-missing' | 'version-mismatch'`），不把 `kb-removed` / `chunk-missing` / `version-mismatch` 抛成 4xx。其余路由对库已删、文件不存在、越界、参数非法走 `RouteError` 抛错，不把 `error` 塞进成功返回值；其中 `knowledge.wikiFile` 锁定稳定错误码 `kb-removed` 与 `file-missing` 供前端回落展示 `excerpt`，哈希不符时仍返回 200 含当前 `wikiSha256` 与 `versionMismatch: true`、不返回新正文。

- [ ] **Step 1: 写失败测试**

覆盖：16 条路由的键集合（含 `knowledge.docs` 的 `total` 与 `knowledge.chunk` 的 `status`/`kbName`）；`knowledge.chunk` 四分支结构化响应；`knowledge.events` 原样透传 `'all' | 'alerts' | 'organize' | 'sync'` 并以 400 拒绝未知 `filter`；`organize` 在 agent 未结束时已返回且后台异常不引发 unhandled rejection；**`organize` 返回 200 后、后台尚未 `agents.create`（停在 `waitForKbSlotIdle` 或 `resetOrganizeFailures`）时调用 `organizeCancel`，不得清掉新挂的 `user-stop` 闩、不得被后台队列堵死、也不得开出新批次**；`organizeCancel` 后抑制闩挡住自动重启；`wikiTree` 把 `docs/<uuid>.md` 显示成文档名并在 reset pending 时拒绝；`wikiFile` 的 `expectedSha256` 产生 `versionMismatch` 及 `kb-removed`/`file-missing` 稳定错误码；`reveal` 经 Storage Worker `getDoc` 用 `docId` 找到文件，越界路径拒绝且不调用 `showItemInFolder`；`changed` 在一批文件同步后有合并帧；v1 数据库打开后补列且常规对账与 `rebuild` 均保留 `parsedPages`/`totalPages`；`source-unavailable` 与 `watch-paused` 库存在失败文档时 `phase` 不被 `quarantined-errors` 覆写。

- [ ] **Step 2: 运行测试确认失败**

Run:

```bash
corepack yarn workspace dsh-plugin-huaanwork vitest run tests/huaanwork-host/knowledge-routes.spec.ts
```

Expected: FAIL。

- [ ] **Step 3: 实现原生桥、宿主能力、路由并同步规格文档**

实现上述原生桥、Storage Worker / 宿主能力与 16 条路由；同步把口径第 3、4、5 条（schema v2 页数列、`quarantined-errors` 仅覆 `watching`、`searchMode: 'chunk'`）回填进 `docs/superpowers/specs/2026-11-24-knowledge-base-design.md`。

- [ ] **Step 4: 运行契约测试与双端类型检查**

Run:

```bash
corepack yarn workspace dsh-plugin-huaanwork vitest run tests/huaanwork-host/knowledge-routes.spec.ts tests/huaanwork-host/routes.spec.ts tests/client-huaanwork/api.spec.ts tests/huaanwork-host/route-contract.spec.ts tests/huaanwork-host/market-routes.spec.ts tests/huaanwork-host/knowledge-organizer.spec.ts tests/huaanwork-host/knowledge-storage.spec.ts
corepack yarn workspace dsh-plugin-huaanwork tsc -p tsconfig.json --noEmit
corepack yarn workspace dsh-plugin-huaanwork tsc -p tsconfig.client.json --noEmit
corepack yarn workspace dsh-plugin-huaanwork tsc -p tsconfig.tests.client.json --noEmit
```

Expected: PASS。路由双向集合长度为 108。

- [ ] **Step 5: 提交**

```bash
git add dsh-plugin-huaanwork/src/runtime.ts dsh-plugin-huaanwork/src/host-runtime-bridge.ts dsh-plugin-huaanwork/src/electron-runtime.ts dsh-plugin-huaanwork/src/huaanwork-host/index.ts dsh-plugin-huaanwork/src/huaanwork-host/knowledge/organizer-ref.ts dsh-plugin-huaanwork/src/huaanwork-host/knowledge/types.ts dsh-plugin-huaanwork/src/huaanwork-host/knowledge/storage-protocol.ts dsh-plugin-huaanwork/src/huaanwork-host/knowledge/storage-client.ts dsh-plugin-huaanwork/src/huaanwork-host/knowledge/storage-worker.ts dsh-plugin-huaanwork/src/huaanwork-host/knowledge/host.ts dsh-plugin-huaanwork/src/huaanwork-host/knowledge/sync-engine.ts dsh-plugin-huaanwork/src/huaanwork-host/knowledge/storage-db.ts dsh-plugin-huaanwork/src/huaanwork-host/knowledge/organizer.ts dsh-plugin-huaanwork/src/huaanwork-host/knowledge-routes.ts dsh-plugin-huaanwork/src/huaanwork-host/routes.ts dsh-plugin-huaanwork/src/client-huaanwork/rpc-types.ts dsh-plugin-huaanwork/src/client-huaanwork/api.ts docs/superpowers/specs/2026-11-24-knowledge-base-design.md dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-routes.spec.ts dsh-plugin-huaanwork/tests/huaanwork-host/routes.spec.ts dsh-plugin-huaanwork/tests/client-huaanwork/api.spec.ts dsh-plugin-huaanwork/tests/huaanwork-host/route-contract.spec.ts dsh-plugin-huaanwork/tests/huaanwork-host/market-routes.spec.ts dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-organizer.spec.ts dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-storage.spec.ts
git commit -m "feat(knowledge): register 16 knowledge routes and the non-blocking organize facade"
```

---

### Task 6: `WikiMarkdownView` 与前端纯逻辑

**Files:**

- Create: `dsh-plugin-huaanwork/src/client-huaanwork/logic/knowledgeLogic.ts`
- Create: `dsh-plugin-huaanwork/src/client-huaanwork/WikiMarkdownView.tsx`
- Test: `dsh-plugin-huaanwork/tests/client-huaanwork/knowledgeLogic.spec.ts`
- Test: `dsh-plugin-huaanwork/tests/client-huaanwork/WikiMarkdownView.spec.tsx`

**`knowledgeLogic.ts`:**

- `stripWikiFrontmatter(raw)` 把 YAML 映射为 `{ docId?, relPath?, sha256?, tags?, updatedAt? }` 与 `body`。源键是 `doc_id`、`rel_path`、`sha256`、`tags`、`updated_at`。视图顶栏不渲染 `sha256`。覆盖：CRLF `\r\n`、空 frontmatter、未闭合的起始 `---`、正文第一行就是水平分割线 `---` 时不剥离、非法 YAML 时保留全文且不抛。
- `sanitizeWikiMarkdown(body)` 在 mdast 上处理 `link`、`linkReference`、`definition`、`image`、`imageReference`，以及 `inlineCode` 中整段就是 `http:` / `https:` URL 的节点。协议清单包含 `http:`、`https:`、`mailto:`、`//`、`file:`、`data:`、`javascript:`。上游 `MarkdownText` 会把纯 HTTP(S) 行内代码渲染成 `<a>`（`render.tsx` 的 `inlineCode` 分支），`sanitizeUrl` 还会放行 `mailto:`。行内代码 URL 要改写成不再被 `inlineCodeHttpUrl` 认成绝对 URL 的文本，同时让人仍能看见原来的地址。链接与图片改为不可导航的文本或直接删除目标。
- `resolveWikiInternalPath(currentWikiPath, href)` 在解码百分号之后判定。拒绝盘符（`/^[a-z]:/i`）、前导 `/`、反斜杠、解码后仍能跳出 `wiki/` 的 `..`，以及带非行号的 hash。接受相对当前文件目录、落在 `wiki/` 内的路径，以及行号形式的 `#L` 锚。判定完成之前不对原始 href 做 `path.join` / `path.resolve`：Windows 会把 `C:/...` 当成绝对路径。
- `detectDesktopPlatform(userAgent)`：识别 Electron 真实 UA——匹配 `/Macintosh|Mac OS X/i` 返回 `'darwin'`，匹配 `/Windows/i` 返回 `'win32'`，其余返回 `'other'`（**禁止**匹配 `'darwin'` / `'win32'` 字面量，Electron UA 不含这两个词）。
- `indexPhaseLabel`（含 `watch-failed` → 「监听异常（已降级为定时同步）」）、`organizePhaseLabel`、`revealFolderButtonLabel(platform)`、`humanizeKnowledgeError`、`mergeTurnCitations`。`platform` 由调用方传入 `'darwin' | 'win32' | 'other'`。macOS 文案是「在访达中显示」，Windows 是「在资源管理器中显示」。

**`WikiMarkdownView`:**

渲染剥离后的顶栏与正文。`MarkdownText` 使用 `streaming={false}`，不传 `fileImages`、`pathImages`、`fileMentions`。`openFile` 只接受 `resolveWikiInternalPath` 返回的 wiki 内路径。不提供 `openExternalLink`。样式复用 `styles.css` 里已有的 `.artifact-markdown` 变量块（约 L1490），知识库视图需要新规则时再加选择器并 `gen:styles`。

- [ ] **Step 1: 写失败测试**

覆盖 frontmatter 五条边界、行内代码 `https://...` 不再成为链接、`mailto:` 不成为链接、`C:/Windows/...` 与 `%2e%2e` 越界被拒绝、合法相对 wiki 链接得到规范化路径、`detectDesktopPlatform` 对真实 macOS（`Macintosh; Intel Mac OS X ... Electron/...`）/ Windows（`Windows NT 10.0; Win64; x64 ... Electron/...`）/ Linux UA 分别返回 `'darwin'` / `'win32'` / `'other'`、以及 `indexPhaseLabel('watch-failed') === '监听异常（已降级为定时同步）'`。

- [ ] **Step 2: 运行测试确认失败**

Run:

```bash
corepack yarn workspace dsh-plugin-huaanwork vitest run tests/client-huaanwork/knowledgeLogic.spec.ts tests/client-huaanwork/WikiMarkdownView.spec.tsx
```

Expected: FAIL。

- [ ] **Step 3: 实现逻辑与视图**

- [ ] **Step 4: 运行测试与客户端类型检查**

Run:

```bash
corepack yarn workspace dsh-plugin-huaanwork vitest run tests/client-huaanwork/knowledgeLogic.spec.ts tests/client-huaanwork/WikiMarkdownView.spec.tsx
corepack yarn workspace dsh-plugin-huaanwork tsc -p tsconfig.client.json --noEmit
corepack yarn workspace dsh-plugin-huaanwork tsc -p tsconfig.tests.client.json --noEmit
```

Expected: PASS。

- [ ] **Step 5: 提交**

```bash
git add dsh-plugin-huaanwork/src/client-huaanwork/logic/knowledgeLogic.ts dsh-plugin-huaanwork/src/client-huaanwork/WikiMarkdownView.tsx dsh-plugin-huaanwork/tests/client-huaanwork/knowledgeLogic.spec.ts dsh-plugin-huaanwork/tests/client-huaanwork/WikiMarkdownView.spec.tsx
git commit -m "feat(knowledge): render wiki markdown without external or escaped links"
```

---

### Task 7: 「知识库」三标签维护页

**Files:**

- Modify: `dsh-plugin-huaanwork/src/client-huaanwork/KnowledgeBaseView.tsx`
- Modify: `dsh-plugin-huaanwork/src/client-huaanwork/styles.css`
- Modify: `dsh-plugin-huaanwork/src/client-huaanwork/styles.generated.ts`（由 `gen:styles` 生成）
- Modify: `dsh-plugin-huaanwork/src/client-huaanwork/App.tsx`（现为零参数 `<KnowledgeBaseView />`，改为传入下面的 props）
- Test: `dsh-plugin-huaanwork/tests/client-huaanwork/KnowledgeBaseView.spec.tsx`

**Props:**

```ts
type KnowledgeBaseViewProps = {
  platform: 'darwin' | 'win32' | 'other'
  knowledgeChangeSignal: number
  latestKnowledgeEvent?: KnowledgeEventPayload
  onGoToChat: () => void
}
```

`platform` 不从 `status.get` 读。`status.get` 现在只返回 `{ ready: true }`，preload 也没有把 `process.platform` 交给页面。`App.tsx` 调用 Task 6 的 `detectDesktopPlatform(navigator.userAgent)`（匹配 `Macintosh|Mac OS X` → `'darwin'`、`Windows` → `'win32'`，其余 → `'other'`）并作为 `platform` prop 传入；组件测试直接传入 `platform` prop，UA 识别逻辑已在 Task 6 单测覆盖。

**页面:**

- 无问答框。没有库时给出空态；第一个库建好后提供「前往对话勾选提问」，调用 `onGoToChat`。
- 左栏：搜索、新建、库卡片。索引态与整理态分行。索引态阶段包含 `watching`、`syncing`、`rebuilding`、`watch-paused`、`watch-failed`（文案为「监听异常（已降级为定时同步）」）、`source-unavailable`、`index-error`、`wiki-reset-pending`、`waiting-turn-slot`、`organizing`、`blocked-no-model`、`blocked-network`、`quarantined-errors`。同步/重建显示 `syncingProgress` 的「同步中 completed/total」。卡片第二行整理态展示「自动整理开 / 自动整理关」、`organizeProgress` 的「整理中第 currentBatch/totalBatches 批」，以及待整理数和失败数。
- 右栏：重命名、自动整理开关、暂停监听（切换中「释放占用中…」，完成后「监听已暂停，可安全移动文件夹」）、「同步文件」、「整理待处理 (N)」、二级菜单「重建索引」（确认文案写明全量重提、保留既有知识视图、可能调用模型；重建期间禁用维护按钮）、停止整理、按 `platform` 显示的定位按钮、删除（`.confirm-modal` 展示源路径、解绑会话并保留聊天记录、`删除中…` 禁用）。
- 异常：`source-unavailable` 提供「重新选择文件夹」。选目录用 `pickDirectoryDetailed()`，取消与「当前环境没有选择器」分开提示。选中后 `knowledge.update({ id, sourceDir })`。Windows 在重选前提示先暂停监听。`wiki-reset-pending` 与 `index-error` 显示中文告警和「重试」（`knowledge.sync`）。`quarantined-errors` 显示失败说明和「重试失败文档」（`knowledge.organize({ id, retryFailed: true })`）。
- 知识视图：可折叠树显示 `displayName` 与 `relPath`，不显示 `<docId>.md`。正文用 `WikiMarkdownView`。空态与「整理待处理」按钮在这一页。
- 文档与索引：按文件名/路径搜索、状态筛选、顶部跳过/截断/错误汇总；逐文档展示**提取模式**（`extractMode`）、**整理状态**（待整理/已整理/失败）、**单文件跳过或错误原因**（`statusReason` / `lastOrganizeError`）。两数都在时显示「已解析前 50/182 页」这种格式。单文档可定位（调用 `knowledge.reveal({ kbId, docId })`），可重试整理（`knowledge.organize({ id, docId })`）。
- 整理事件：四枚胶囊精确映射 `events.ts:36` `KnowledgeEventFilter` 线缆值并原样传给 `knowledge.events`——「全部」→ `'all'`、「告警与错误」→ `'alerts'`、「AI 整理」→ `'organize'`、「文件同步」→ `'sync'`。一批同步显示汇总行，不把每个文件拆成无分组的刷屏。
- 建库弹窗：写明支持格式、50 MB、2,000 份、暂不支持音视频。「自动整理」默认勾选，并写明会在后台调用当前模型。允许在确认前重选目录。
- `knowledgeChangeSignal` 增加时重新 `knowledge.list`。`latestKnowledgeEvent` 属于当前库时并入事件列表。请求使用序号，慢响应不得覆盖新选择的库。

- [ ] **Step 1: 写失败测试**

覆盖三标签、卡片第二行「自动整理开/关」与 `watch-failed` 文案「监听异常（已降级为定时同步）」、`quarantined-errors` 的重试按钮、进度文案、文档行提取模式/整理状态/单文件跳过原因/页数文案、四枚事件胶囊点击后发出精确线缆值 `'all' | 'alerts' | 'organize' | 'sync'`、暂停监听文案、重建确认文案、`pickDirectoryDetailed` 的取消与不可用、删除确认，以及零参数占位不再是页面实现。

- [ ] **Step 2: 运行测试确认失败**

Run:

```bash
corepack yarn workspace dsh-plugin-huaanwork vitest run tests/client-huaanwork/KnowledgeBaseView.spec.tsx
```

Expected: FAIL。

- [ ] **Step 3: 实现页面并生成样式**

Run:

```bash
corepack yarn workspace dsh-plugin-huaanwork gen:styles
```

- [ ] **Step 4: 运行测试与客户端类型检查**

Run:

```bash
corepack yarn workspace dsh-plugin-huaanwork vitest run tests/client-huaanwork/KnowledgeBaseView.spec.tsx
corepack yarn workspace dsh-plugin-huaanwork tsc -p tsconfig.client.json --noEmit
corepack yarn workspace dsh-plugin-huaanwork tsc -p tsconfig.tests.client.json --noEmit
```

Expected: PASS。

- [ ] **Step 5: 提交**

```bash
git add dsh-plugin-huaanwork/src/client-huaanwork/KnowledgeBaseView.tsx dsh-plugin-huaanwork/src/client-huaanwork/styles.css dsh-plugin-huaanwork/src/client-huaanwork/styles.generated.ts dsh-plugin-huaanwork/src/client-huaanwork/App.tsx dsh-plugin-huaanwork/tests/client-huaanwork/KnowledgeBaseView.spec.tsx
git commit -m "feat(knowledge): replace the knowledge base placeholder with the three-tab page"
```

---

### Task 8: 对话挂载、引用芯片与右侧预览

**Files:**

- Modify: `dsh-plugin-huaanwork/src/client-huaanwork/logic/toolPanel.ts`（4 个 `kb_*` 的中文名）
- Modify: `dsh-plugin-huaanwork/src/client-huaanwork/logic/sessionChannel.ts`（`buildSessionSendParams` 可选 `kbIds?: string[]`）
- Modify: `dsh-plugin-huaanwork/src/client-huaanwork/App.tsx`
- Modify: `dsh-plugin-huaanwork/src/client-huaanwork/styles.css` 与 `styles.generated.ts`（引用条和预览需要新样式时）
- Test: `dsh-plugin-huaanwork/tests/client-huaanwork/knowledge-chat-citations.spec.tsx`

**挂载:**

- `kbPickByTab: Record<string, string[]>` 对齐 `modelPickByTab`。空标签切换项目时保留选择。新建默认不勾选。
- `composer-bar` 增加「知识库 (N)」多选。0 个库时引导去创建。弹层写明只读透传给 `@智能体` 和专家团。320px 宽度下折行，不裁切发送按钮。
- 何时调用 `session.knowledge.set`：标签已经有对话，即 `chatTabHasConversation(tab)` 为真。空欢迎标签、空子任务和发送前懒铸造的会话都已经有 `sessionId`（`bindDefaultTabSessions` 约 L1704，`selectSubtask` 约 L1495，`send` 约 L3693），不能用「有 sessionId」当作已经开始的会话。没有对话的标签只把选择留在 `kbPickByTab`，随首条 `session.send` 的 `kbIds` 送出。
- 首条发送若未启动且未入队，保留 `kbPickByTab` 供重试。回合进行中改选，提示「下一条消息生效」，并立即 `session.knowledge.set` 更新默认表；已排队消息的快照由宿主保持。
- 发送结果的四条路径都要处理：立即启动、排队等待、D1 抢占立即出队（`waiting: false, started: false, queueItemId`）、未启动或抛错。对齐现有 `queueOwnersRef`、`rollbackQueuedModelPick`、`pruneTabBookkeeping`。排队项被取消或 `queue-fail` 时恢复该标签的 `kbPickByTab`；关标签时清掉对应记录。

**事件与引用:**

- `knowledge/changed` 与 `knowledge/event` 没有 `sessionId`。订阅插在 `App.tsx` 里按会话丢弃自动化事件的门之前，否则会被当成无会话事件丢掉。它们只更新知识库页的信号，不写入聊天条目。
- `knowledge/citation` 进入现有的早到事件缓冲（`holdEarlyEvent` / `takeEarlyPendingEvents`），按 `clientMessageId` 配对。
- 打开历史的三个入口（`selectSubtask`、从视图恢复、自动化运行回填）以及 websocket 重连后的 `sidecar/status ready`，都重新 `session.knowledge.get`。每次请求带递增序号，过期响应丢弃。
- 助手气泡类型没有 `clientMessageId`（`App.tsx` 约 L360 的 `kind: "assistant"`）。引用条挂在该用户回合最后一条可见助手条目下面。用户条目上的 `clientMessageId` 是归属键。没有这个键的历史消息不挂引用条。
- 芯片按 `kbName + relPath` 或 `wikiPath` 区分同名文件。不从气泡纯文本里正则提取。
- 点击切片调用 `knowledge.chunk`（带 `expectedSha256` 与 `expectedExtractConfigHash`）。点击 wiki 调用 `knowledge.wikiFile`（带 `expectedSha256`）。预览与现有 `previewArtifactId` / `previewFile` 互斥：打开知识预览时清掉那两项，展开右栏并切到「预览」。预览请求带序号。
  - **切片成功路径（`status: 'ok'`）**：渲染返回的 `chunks`（高亮目标片并展示相邻切片上下文）、标注 `stale` / `sourceUnavailable` / `searchMode`（来自引用记录），并提供定位按钮（按平台文案调用 **`knowledge.reveal({ kbId, docId })`**，不使用 `id`）。
  - **异常与版本失配回落**：`version-mismatch`、`kb-removed`、`chunk-missing`、`file-missing`、`versionMismatch` 明确展示原因并回落显示已保存的 `excerpt`；其中切片 `version-mismatch` 仍提供定位当前源文件的按钮（调用 `knowledge.reveal({ kbId, docId })`）；wiki `versionMismatch` 时提供「查看最新知识视图」按钮，点击后**不带 `expectedSha256`** 再次调用 `knowledge.wikiFile({ id, path })` 并渲染返回的最新正文。

- [ ] **Step 1: 写失败测试**

覆盖：空标签已有 `sessionId` 时改选不调用 `session.knowledge.set`；有对话后改选会调用；首条发送携带 `kbIds`；D1 出队与失败回滚恢复选择；引用条出现在该回合最后一条助手气泡下；早到的 `knowledge/citation` 在发送确认后仍挂上；`knowledge/changed` 不被会话门丢掉；预览与产物预览互斥；切片 `status: 'ok'` 渲染目标片与相邻片、`stale`/`sourceUnavailable`/`searchMode` 并验证定位按钮调用 `knowledge.reveal({ kbId, docId })`；`version-mismatch` 回落摘录且仍可点击定位；wiki `versionMismatch` 回落摘录，点击「查看最新知识视图」后发出不带 `expectedSha256` 的 `knowledge.wikiFile` 并渲染新正文。

- [ ] **Step 2: 运行测试确认失败**

Run:

```bash
corepack yarn workspace dsh-plugin-huaanwork vitest run tests/client-huaanwork/knowledge-chat-citations.spec.tsx
```

Expected: FAIL。

- [ ] **Step 3: 实现挂载、引用与预览**

若改了 `styles.css`：

```bash
corepack yarn workspace dsh-plugin-huaanwork gen:styles
```

- [ ] **Step 4: 运行测试与客户端类型检查**

Run:

```bash
corepack yarn workspace dsh-plugin-huaanwork vitest run tests/client-huaanwork/knowledge-chat-citations.spec.tsx tests/client-huaanwork/toolPanel.spec.ts tests/client-huaanwork/sessionChannel.spec.ts
corepack yarn workspace dsh-plugin-huaanwork tsc -p tsconfig.client.json --noEmit
corepack yarn workspace dsh-plugin-huaanwork tsc -p tsconfig.tests.client.json --noEmit
```

Expected: PASS。

- [ ] **Step 5: 提交**

```bash
git add dsh-plugin-huaanwork/src/client-huaanwork/logic/toolPanel.ts dsh-plugin-huaanwork/src/client-huaanwork/logic/sessionChannel.ts dsh-plugin-huaanwork/src/client-huaanwork/App.tsx dsh-plugin-huaanwork/src/client-huaanwork/styles.css dsh-plugin-huaanwork/src/client-huaanwork/styles.generated.ts dsh-plugin-huaanwork/tests/client-huaanwork/knowledge-chat-citations.spec.tsx
git commit -m "feat(knowledge): mount knowledge bases from chat and preview citations"
```

---

### Task 9: 无头组合测试、完整门禁与真机清单

**Files:**

- Create: `dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-m1-e2e.spec.ts`

> 注：规格 §11.1(11)（checkpoint 与诊断导出排除 `workspace-knowledge/`、`knowledge-bases.json`、`session-knowledge.json`、`session-citations/`）已由既有 `dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-events.spec.ts`（约 L95–143）实测 `createDesktopProfileCheckpoint` 与 `exportDesktopDiagnostics` 覆盖，并随 `corepack yarn check` 运行；本任务不再向 `profile-checkpoint.spec.ts` / `diagnostic-export.spec.ts` 重复增加同类断言。

- [ ] **Step 1: 编写端到端无头组合测试**

在真实 Cordis Host 与 Storage/Extraction Worker 组合里验证：

1. 建 2 个库（含中文 PDF、OOXML、Markdown）→ 检索命中 → 自动整理生成 `wiki/docs/<docId>.md`。
2. 空标签挂载 2 个库，首条消息直接 `@slug` 与 `@legacy` → 实际执行 `kb_search`，推送 `knowledge/citation` → 重开历史后 `session.knowledge.get` 回填挂载与引用。
3. 修改原文档并重索引 → 旧引用点击 `knowledge.chunk` 得到 `version-mismatch`，摘录仍在。
4. 暂停监听并排空句柄 → 移动源目录 → 重绑后未变文档保持 `doc_id` 与 `wiki/`。
5. 重建索引，覆盖模拟在提取阶段与写库阶段崩溃后的恢复 → 删库后 `sourceDir` 字节不变、会话解绑、进行中的 `kb_search` 跳过已删库、定向读返回 `knowledge-base-removed`。
6. `knowledge/changed` 与 `knowledge/event` 在同步和整理提交后到达；一批多文件的 `changed` 是合并后的帧。
7. `knowledge.wikiTree` 在 `wiki-reset-pending` 时拒绝，可读名不是 `<docId>.md`。`knowledge.wikiFile` 对错误的 `expectedSha256` 返回 `versionMismatch`。`knowledge.reveal` 由 `docId` 找到相对路径，越界时拒绝。
8. `knowledge.organize({ id, docId })` 与 `{ id, retryFailed: true }` 会清对应失败计数并排上整理。`knowledge.organizeCancel` 后，待整理签名不变时不会自动再开（Task 0 的 M-1）。`knowledge.update` 只把 `autoOrganize` 从 `false` 改为 `true` 时会排上整理，包括 `watchPaused=true`。

- [ ] **Step 2: 运行组合测试、排除回归与完整无头门禁**

Run:

```bash
corepack yarn workspace dsh-plugin-huaanwork vitest run tests/huaanwork-host/knowledge-m1-e2e.spec.ts tests/huaanwork-host/knowledge-events.spec.ts
corepack yarn check
```

Expected: `corepack yarn check` 全项退出码 0。不与另一条含 `verify:aa` 的命令并发。

- [ ] **Step 3: 提交组合测试**

```bash
git add dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-m1-e2e.spec.ts
git commit -m "test(knowledge): cover the M1 headless loop"
```

- [ ] **Step 4: 真机验收（macOS 与 Windows，规格 §11.2 的非视觉项）**

打包运行（`utilityProcess.fork` Host）。逐项留下实测记录后再宣告 M1 验收完成：

1. 打包应用里 `node:sqlite`、FTS5、Storage/Extraction Worker、`disableAsarArchiveView` 能启动，退出在 1 秒内。
2. 拖入、修改、重命名、删除的防抖与批次事件汇总。
3. Windows 上「暂停监听」成功后可以直接移动或重命名源目录，重绑保留索引与知识视图。删库和退出不留文件锁。
4. 1280px 下三标签与 `composer-bar` 可操作。引用打开右侧预览。历史会话重开后，旧引用在文档修改后按指纹回落旧摘录。
5. `knowledge.reveal` 只在访达或资源管理器里高亮该文件，不打开文件。按钮文案与系统一致。
6. **R-4。** macOS 与 Windows 各做一次休眠唤醒，记录 `powerMonitor` 恢复与整理看门狗的先后顺序。本项只采集证据，不在本计划里改唤醒实现。
