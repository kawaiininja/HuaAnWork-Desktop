# 《知识库 M1-3（会话挂载、排队冻结、五类子代理血缘、引用与界面）》实施计划评审意见（Plan Review）

- **日期**：2026-11-27
- **审阅目标**：[`2026-11-25-knowledge-base-m1-3-session-mount-ui-citations.md`](./2026-11-25-knowledge-base-m1-3-session-mount-ui-citations.md)（首轮初稿，504 行，Task 1–9）
- **对照基准**：
  - 设计规格：[`2026-11-24-knowledge-base-design.md`](../specs/2026-11-24-knowledge-base-design.md)（v2.5 §§0、2.3、4、5.2–5.3、6.4、7.1–7.2、8.1–8.3、9.1–9.4、10、11.1–11.2、12、13）
  - 仓库约束与延后台账：[`AGENTS.md`](../../../AGENTS.md)（已知债务表末行）、[`2026-11-27-knowledge-base-m1-2-code-review.md`](./2026-11-27-knowledge-base-m1-2-code-review.md)（§§6.4、6.6、8.2、9–10）
  - 计划评审先例：[`2026-11-25-knowledge-base-m1-1-plan-review.md`](./2026-11-25-knowledge-base-m1-1-plan-review.md)、[`2026-11-25-knowledge-base-m1-2-plan-review.md`](./2026-11-25-knowledge-base-m1-2-plan-review.md)
- **代码基线**：外层仓库 `master` `a3d9dc67af`（M1-1、M1-2 均已合入）；上游子模块 `deepseek-harness/` 只读核验。
- **评审方法**：按 `superpowers:requesting-code-review` 派发三路独立只读评审员并行核查——① Track A（Global Constraints / Delivery Order / Task 1–3 与 M1-2 延后清债/能力缝）；② Track B（Task 4 五类子代理血缘、`childTurnKnowledge` 与 `knowledge-prompt.ts`）；③ Track C（Task 5–9 原生桥、16 条路由与前后端 UI/E2E）——随后由主会话对关键发现逐条读码独立反证并去重定级。全程只读源码，未修改任何实现或测试文件。
- **首轮判定**：**`ITERATE`（未达到可实施质量基准，暂不开工；修订计划并聚焦复审清零后再开工）。** 阻断 **10** 项（B-1～B-10）/ 同轮应补 **9** 项（I-1～I-9）/ 不阻断 **6** 项（N-1～N-6），另有 **3** 项需 Owner 拍板。**0** 项要求推翻总体架构（非 NO-GO）：计划成文于 `2026-11-25`（早于 `2026-11-27` M1-2 合入与清债台账），总体拆解与方向成立，但直接按现稿开工必然违反 `AGENTS.md` 硬前置门禁并触发五类子代理失效、HTTP 180 秒超时挂死与安全绕过。
- **终轮判定（2026-11-28）**：**`GO`（计划已达到可实施质量基准，可按 Task 0→9 开工；0 阻断 / 0 同轮应补 / 0 未清 Nit）。** 历经 §8 聚焦复审与 §9 独立复审闭环后全部清零；仅覆盖计划准入，实施阶段仍须逐任务 TDD、`corepack yarn check` 及 macOS / Windows 真机验收。
- **Grok 复核（2026-11-28）**：**`ITERATE`。** 见 §10.1–§10.4。生产 spawn 路径没有新的 fail-open。
- **Grok 复审（2026-11-28，当前准入）**：**`GO`。** Gemini 4 已把 `G4-I1`～`G4-I5` 与 `G4-N1`～`G4-N2` 写入计划。见 §10.5。可按 Task 0→9 开工；开工后仍须逐任务 TDD、`corepack yarn check` 及 macOS / Windows 真机验收。

严重度口径（沿用 M1-1 / M1-2 先例）：

- **阻断（B / Blocker）**：安全边界 fail-open、违反 `AGENTS.md` 强制前置门禁、上游/宿主真实契约不成立导致核心链路必然失效或挂死、跨里程碑硬冲突或关键后端能力全计划无人认领。
- **同轮应补（I / Important）**：规格点名的行为、上限、状态机、跨任务编译顺序、前后端数据缝或判别性测试缺失/漂移，实施时会迫使临场发挥或破坏门禁。
- **不阻断（Minor / Nit）**：行号漂移、文案/命令精确度或可顺手收敛的边角细节，不阻塞主链路正确性。

---

## 1. 已对齐、可保留的部分

1. **总体架构与产品边界收敛正确**：全部改动限定在 `dsh-plugin-huaanwork/` 与 `packages/huaanwork-policy/`，不修改 `deepseek-harness/`；左侧边栏「知识库」页不设问答框，消费与溯源收敛到对话/项目任务输入区与现有右侧 `right-pane`「预览」页；M1 界面不暴露未实现的 M2 视觉/Embedding 表单。
2. **会话删除汇合点与原子写原语成立**：
   - `releaseSessionRuntime(ctx, sessionId)`（`dsh-plugin-huaanwork/src/huaanwork-host/sessions.ts:920-962`）确为同步 `void`，经 `setSessionKnowledgeCleaner` 投递串行异步清理队列与现有 `setReevaluateDueAutomations` / `setReevaluateKbOrganize` 模式一致；
   - 核查确认 `session.remove`（`sessions.ts:992`）、`project.remove`（`routes.ts:1196-1228`）、`task.remove`（`routes.ts:1272-1279`）、`automation.remove`（`routes.ts:1512-1519` + `automations-store.ts:416-420`）、`automation.pruneSessions`（`routes.ts:1577-1589` + `automations-store.ts:496-508`）以及第 7 条路径 `automation.deleteRun`（`routes.ts:1548-1565`）均接入 `releaseSessionRuntime`；
   - `@deepseek-ai/dsh-atomic-write` 的 `writeFileAtomic` 支持 `{ mode: 0o600, dirMode: 0o700 }`，`assertSafePathSegment` 已由 `stores.ts:52` 导出；
   - `profile-checkpoint.ts:48-61`（7 文件白名单）与 `diagnostic-export-worker.ts:196-286`（固定日志/Crashpad/lifecycle 路径）从实现上已天然排除知识库 4 类文件（缺回归断言，归 I-9）。
3. **窄原生桥接与既有护栏免改判断成立**：
   - `host-process.ts:223` 委托 `bindNativeRuntime`，`host-process-entry.ts:66` 委托 `createHostRuntime`，新增 `KnowledgeNativeCapability` 确无需改动 `host-process.ts`（但宿主装配漏了 `huaanwork-host/index.ts`，见 B-8）；
   - `present-as.ts:142,163` 已合并 `sessionAgentTools` 附件，`:167-179` 的 `huaanworkSessionToolAllow` 仅用于整理槽等显式白名单，不干扰子代理；上游 `ReactLoopAgent` 独立 `createScope(loopCtx, this)`，父会话未挂 `kb_*` 不会经 `dsh-scope` 遮蔽子代理；`policy.ts` + `decide.ts` 将 4 个 `kb_*` 走 `attached ? ALLOW : deny` 在 `ask`/`smart`/`full` 及 `unattended` 下均不会误触 `ask`。
4. **插件打包点、前端 AST 依赖与 M1-1 打包冒烟底座准确**：
   - `profile.ts:1676`、`tsdown.config.ts:46`、`package.json:107-110` 紧邻 `thinking-prompt` 的注册位置准确，且仓内打包/闭环校验脚本无硬编码 guardrail 白名单；
   - `dsh-plugin-huaanwork/package.json:403-407,417` 已包含 `mdast-util-from-markdown`、`mdast-util-gfm`、`mdast-util-math`、`micromark-extension-*` 与 `yaml`（`ArtifactMarkdownView.tsx:9-15` 已有先例）；
   - `toolPanel.ts:369-386` 扩展点清晰、`App.tsx:2316` 已过滤整理槽事件、`src/packaged-runtime-smoke.ts:140-246` 已落地 §11.1(10) 核心冒烟项；
   - Task 4 强制要求「实际工具执行端到端回归」而非只测 `isAgentToolAttached`，测试理念正确。

---

## 2. 阻断项（B — 必须先修订计划，否则不可开工）

### B-1【前置硬门禁缺失】未承接 M1-2 必关清债项（M-1 / D-1 / D-3），违反 `AGENTS.md`
- **位置**：计划 Prerequisite / Delivery Order（L12、L28–38）、Task 5（L270–316）。
- **规则与源码实证**：`AGENTS.md` 债务表末行与 `2026-11-27-knowledge-base-m1-2-code-review.md` §6.4（L192–203）、§6.6（L214）、§8.2（L292–302）、§10.5（L390）明确锁定：**在接线 M1-3 `knowledge.organize*` 与 `knowledge.update` 路由前，必须先关闭 M-1、D-1、D-3**。当前源码均未修：
  1. **M-1（停止整理后立刻自重启）**：`knowledge/organizer.ts:768-780, 864-873` 中 `cancelForKb(kbId, 'user-stop')` 结算后经 `deps.releaseSlot(sessionId)`（生产即 `releaseAndDrain → reevaluateKbOrganize → organizer.scheduleEvaluate()`，`index.ts:317-318, 340-344`）会对 `autoOrganize=true` 且仍有待整理项的库立即重新准入，缺少按库锁存的 `user-stop` 抑制态（直到权威待整理签名变化或显式 `triggerManual` 才复位）。
  2. **D-1（`triggerManual` 在途交接竞态 + 等后未复核）**：`knowledge/organizer.ts:846-862` 仅在 `waitForKbSlotIdle(kbId)` 前调用一次 `assertOrganizeAllowed(kbId)`（L851），等待期间若库进入维护/删除/recovery 唤醒后不抛 `knowledge-base-busy`；且 `startClaim` 的 `finally`（L796–807）在 `claim.resolveLifecycle()`（L806）之前先触发 `releaseSlot`（L776）与 `scheduleEvaluate()`（L803），在途结束续跑可能抢占槽位并与 `triggerManual` 并发 `resetOrganizeFailures`/`clearZeroProgress`。
  3. **D-3（`autoOrganize: false → true` 不触发整理）**：`knowledge/host.ts:547, 640-644` 的 `finally` 仅在 `rebindSucceeded && updateSucceeded` 时调 `notifyOrganizerPending(kbId)`；而 `sync-engine.ts:408-413, 1833-1852` 周期对账跳过 `watchPaused=true` 的库，暂停监听态打开自动整理永不触发，未暂停态也反直觉干等最多 5 分钟。
- **修法**：在 Delivery Order 首位新增 **Task 0（M1-2 阻塞清债）**，在接入任何知识库路由前必关 M-1 / D-1 / D-3 并补齐回归测试（含生产同形 `releaseSlot` 的 M-1 重入测试）；D-2（`org-tools.ts:267-283` 50 MiB 总量拦截纯墓碑收缩）经 §6 拍板后一并落入 Task 0。

### B-2【五类子代理全线失效 + 整理槽泄漏】`makeKnowledgeAttachmentClaimed` 缺子会话守卫与整理槽隔离
- **位置**：Task 2（L114–119）。
- **源码实证**：
  1. 上游 `@deepseek-ai/dsh-subagent` 启动本地子代理时，在 `submitMaterialized` → `submitAdmitted`（`dsh-plugin-huaanwork/node_modules/@deepseek-ai/dsh-subagent/lib/index.js:1460-1464, 2218-2222`）显式构造 `source: { kind: "user" }` 的消息并投递给子 `ReactLoopAgent`。
  2. 子 Agent 在 Step 1 执行 `preStep`（`deepseek-harness/packages/core/agent-loop/src/agent.ts:271`）→ `inbox.claim('next-turn', 1)`（`inbox.ts:109-114`），向全局派发 `agent/inbox/claimed`（早于 `systemPrompt.assemble` L272）。
  3. 此时 `turnBoundaryOf(message)`（`turn-anchors.ts:149-158`）返回 `{ kind: 'user', id }`，命中 `claimed-hook.ts` 分支 4：查 `huaanworkPendingTurnKb`（子会话无条目）→ 回落 `ctx.huaanworkSessionKnowledge.get(childId) ?? []` 得 `[]` → 写 `huaanworkFrozenTurnKb.set(childId, [])` → **在 Step 1 前把 Task 4 给五类子代理挂上的 `KB_QUERY_TOOLS` 全部摘除并 `refreshAgentRestrict`**！
  4. **整理槽泄漏（M1-2 Q-M1）**：整理执行器同样投递 `{ role: 'user', id, source: { kind: 'user' } }`（`organizer.ts:683-688`）。对比 `result-artifact-tools.ts:231` 与 `expert-team-dispatch.ts:226` 均显式 `isKbOrganizeSessionId(sessionId)` 隔离；未隔离会导致整理槽写入 `huaanworkFrozenTurnKb` 且因整理槽不走 `releaseSessionRuntime` 永久驻留。
- **修法**：`claimed-hook.ts` 入口前置两条守卫：
  1. `if (isKbOrganizeSessionId(sessionId))`：绝不写 `huaanworkPendingTurnKb` / `huaanworkFrozenTurnKb`，仅在意外残留 `KB_QUERY_TOOLS` 时同步摘除 + `refreshAgentRestrict` 后早退；
  2. 子会话守卫：`if (ctx.huaanworkChildTurnKnowledge?.has(sessionId) || agent.session?.header?.parentSession !== undefined || parentSessionOf(sessionId) !== undefined)` 直接返回（子会话附件与冻结上下文由 Task 4 独占生命周期）。在 Task 2 单测补齐整理槽与子会话 claim 负例。

### B-3【`explore` / `test-fix` 系统技能子代理必被永久拒绝】`agent/created` 早于 `subagent/start` 执行 `applyKind()`
- **位置**：Task 4（L231）。
- **源码实证**：
  1. `skills.ts:477` 在 `tools/execute` 建立 `spawnKind` ALS；上游 `agents.create()` 触发 `agent/created`（早于 `subagent/start`）；
  2. `skills.ts:495-497` 在 `agent/created` 立刻调用 `consumePendingSpawn(agent)` → `applyKind(agent, kind)`（`skills.ts:354-370`），此时 `subagent/start` 尚未运行、`registerChildSession` 未执行、`parentSessionOf(childId)` 为 `undefined`、`KB_QUERY_TOOLS` 未挂；
  3. `skills.ts:361-362` 原为 `const allowed = new Set(wantedTools(kind)); tools?.guard?.(...)`。若像计划仅替换为 `wantedToolsForSession(...)` 但仍在注册期做 `new Set` 静态快照，`tools.guard` 将**永久捕获不含 `kb_*` 的集合**；
  4. 随后 `subagent/start`（`skills.ts:537`）再调 `consumePendingSpawn(child, parentId)` 时，命中 `skills.ts:355` `if (kinds.has(agent)) return` 直接早退；且 `skills.ts:340` 的 `restrictKind` 目前调用的是 `exploreAllowList(existing)` / `testFixAllowList(existing)`（`:183-196`），而非 `wantedTools(kind)`。
- **修法**：
  1. `applyKind`（`skills.ts:361-362`）禁止注册期快照 `Set`，改为每次调用动态判定 `wantedToolsForSession(ctx, sessionIdOf(agent), kind).includes(execution.name)`；
  2. `restrictKind`（`skills.ts:340`）改用 `wantedToolsForSession(ctx, sessionIdOf(agent), kind).filter(name => existing.includes(name))`（保持原导出函数 `exploreAllowList` / `testFixAllowList` 签名不破）；
  3. `subagent/start`（`skills.ts:529-537`）在 `registerChildSession` + 条件挂载 `KB_QUERY_TOOLS` + `refreshAgentRestrict` 之后，若 `const existingKind = kinds.get(child)` 已存在，显式重跑 `restrictKind(child, existingKind)`。

### B-4【运行时 `TypeError` + 前缀缓存破损 + 整理槽串味】`knowledge-prompt.ts` 缺失 `systemPrompt.context` 必填签名、缺冻结 `kbName` 载体、未排整理槽
- **位置**：Task 1（L45）、Task 4（L225）；规格 §9.2（L491–496）、§13 D14（L621）。
- **源码实证**：
  1. **缺必填字段直接抛异常**：上游 `deepseek-harness/packages/core/system-prompt/src/index.ts:79-90, 513-522` 定义 `PromptContext` 为 `{ name: string; order: number; text: string | ((context: AssembleContext) => string); interpolate?: boolean; required?: boolean }`，缺 `order` 或非有限数在 L514 直接 `throw new TypeError`；计划 L225 仅写 `{ required: true, interpolate: false, text }`。
  2. **按会话动态回调**：`thinking-prompt.ts:11-15` 是全局静态 `section()`；按会话隔离必须传 `text: (context: AssembleContext) => string`，从 `context.agent`（`deepseek-harness/packages/core/agent/src/dispatch.ts:174-176` `assembleContextFor`）取 `sessionId`，无挂载返回 `""`。
  3. **缺冻结 `kbName` 载体且会破坏前缀缓存**：计划 4 个 holder 仅存 `kbIds` 不存 `kbName`；`knowledge-prompt.ts` 是独立 `tsdown` 打包入口（`huaanwork-guardrails/knowledge-prompt`），不应反向耦合 `huaanwork-host/knowledge/host-ref.ts` 的模块级可变变量；更重要的是，上游 `agent-loop/src/agent.ts:272, 411` 每步 `refreshContext()` 会重调 `text(context)`，若动态回查 `KnowledgeHost.get(kbId).name`，回合中途重命名/删库会导致 Step 2 提示词变化，破坏前缀缓存，违反规格 §9.2 L494 / D14「`text` 在回合边界冻结」。
  4. **未排除整理槽**：必须对 `isKbOrganizeSessionId(sessionId)` 返回 `""`，避免与整理槽自带的 `'huaanwork:kb-organizer'`（`organizer.ts:653`）混杂或注入查询提示词。
- **修法**：明确 `ctx.systemPrompt.context({ name: 'huaanwork:knowledge-context', order: <显式常量，不与上游 CONTEXT_ORDERS 冲突>, required: true, interpolate: false, text: (context) => ... })`；在 `huaanworkFrozenTurnKb` 与 `huaanworkChildTurnKnowledge` 中直接冻结 `FrozenTurnKnowledge`（含 `{ kbIds: readonly string[]; kbs: readonly { id: string; name: string }[] }`，回合边界 / `sendToAgent` 预写时从 `KnowledgeHost` 一次采样并冻结），使 `knowledge-prompt.ts` 纯读 `ctx` holder 零宿主依赖、全回合字节级稳定；首行过滤 `isKbOrganizeSessionId` 与无 `context.agent`。

### B-5【安全 fail-open 风险】`skills.ts` legacy 包装缺门控且 `agent-attachments.ts` 改法留白
- **位置**：Task 4（L221、L230）。
- **源码实证**：
  1. 计划 L230 要求 `skills.ts` legacy 包装在 `legacy.allow.filter(...)` 之前对实际 `childSessionId` 幂等挂 `KB_QUERY_TOOLS` + `refreshAgentRestrict`，未写前置门控——若无条件挂载，未挂库会话的 `legacy @agent` 将获得 `kb_*` 附件，破坏最小权限与 fail-closed 不变量。
  2. 计划 L221 列出 `agent-attachments.ts:21-40` 但正文未交代改法。`agent-attachments.ts:11-21` 明确注明 `skills.ts:624-627`（旧 `start` 包装）对 `AGENT_PACKAGE_CHILD_TOOLS` **无条件** attach（不经 `allow` 过滤），且多处既有测试断言 `AGENT_PACKAGE_CHILD_TOOLS` 仅含 3 个包工具——若直接把 `KB_QUERY_TOOLS` 塞入 `AGENT_PACKAGE_CHILD_TOOLS`，未挂库包会话的旧 `start` 路径会立即 fail-open 并破坏既有单测。
- **修法**：`skills.ts:600-606`（旧 `start`）与 `:944-952`（`startActivation`）的 legacy 包装**仅当** `legacy.allow`（或 `current.allow`）包含 `kb_*` 时挂载该交集子集；保持 `AGENT_PACKAGE_CHILD_TOOLS` 仅 3 项不变，仅在 `agentPackageChildAttachmentNames(allow, mcpNames)`（`agent-attachments.ts:34-40`）按 `allow.includes` 条件并入 `KB_QUERY_TOOLS`；并在 `agent-package/host.ts` 两处 `releaseChildBindings()`（`:843`、`:1382-1384`）对称 detach `...KB_QUERY_TOOLS`。

### B-6【子会话清理静默失效】`skills.ts` 未监听 `session/disposed` 且 `Context.on` 缺 `{ global: true }`
- **位置**：Task 4（L229–231）。
- **源码实证**：`skills.ts:146-159` 的 `Context.on` 事件联合类型不含 `'session/disposed'`，且第 3 参仅为 `prepend?: boolean`（不支持 `{ global?: boolean }`）；全文件无任何 `session/disposed` 监听。上游 `deepseek-harness/packages/core/session/src/index.ts:63` 为 scope-filtered 分发，仓内 `bridge.ts:130-139` 与 `turn-anchors.ts:201-210` 均必须传 `{ global: true }`，否则会被 Cordis 作用域过滤静默吞掉。
- **修法**：扩展 `skills.ts:146-159` 的 `Context.on` 签名支持 `'session/disposed'` 与 `{ global?: boolean }`，注册 `ctx.on('session/disposed', ..., { global: true })` 仅清理该 `sessionId` 的子会话内存态（`KB_QUERY_TOOLS` 附件、`childTurnKnowledge`、`forgetChildSession`），**严禁**清除持久化 `huaanworkSessionKnowledge` / `session-knowledge.json`。

### B-7【规格与 M1-1 存储层硬冲突】`kb_read_chunk` 的 `window` 语义冲突（半径 vs 总片数）
- **位置**：Task 3（L177）；规格 §9.2（L488）。
- **源码实证**：规格 §9.2 与计划 Task 3 均定义 `kb_read_chunk({ kbId, docId, ordinal, window? })` 的 `window` 为「默认前后各 1，最多 5」（半径 0..5 → 返回 1..11 片）；但 M1-1 的 `knowledge/storage-db.ts:76-78, 1007-1012` 与 `knowledge/host.ts:58-59, 991-999` 将 `window` 实现为**总片数**（`CHUNK_WINDOW_DEFAULT = 3`，`CHUNK_WINDOW_MAX = 5`，`start = Math.max(0, targetOrdinal - Math.floor(window / 2))`，`LIMIT window`）。按计划默认传 `1` 只返 1 片（无任何相邻上下文），传 `5` 只返 5 片（±2）而非 ±5。
- **修法**：经 §6 拍板统一语义并写入 Task 3 与 Task 5（推荐按规格 §9.2 升级 `storage-db.ts` / `host.ts` 为半径 `0..5` → 最多 11 片并同步 M1-1 单测；或改规格与工具描述为总片数 `1..5` 默认 `3`）。

### B-8【宿主接线编译不可达 + 5 项后端能力无人认领 + `knowledge.organize` 挂死 180s 超时】
- **位置**：Task 1（L55）、Task 3（L167、L174、L178）、Task 5（L272–288）。
- **源码实证**：
  1. **作用域不可达与漏改 `index.ts`**：`huaanwork-host/index.ts:304-383` 中 `knowledgeHost` 与 `organizer` 是独立 `ctx.effect` 的局部 `const`，顶层 `apply`（`:191-210`）、`tools` effect（`:543-613`）与 `routes.ts` 均不可直接访问；Task 5 Files（L272–284）漏列 `index.ts`，导致 `narrowKnowledgeNativeCapability(ctx.desktopRuntime)`、`knowledgeHost` / `organizer` 路由桥接，以及 `host.ts:141, 683-690` 为 M1-3 预留的 `knowledgeHost.setRemovalHook`（删库同步清内存 `huaanworkSessionKnowledge` + 异步 `pruneDeletedKbFromSessions`）均无人接线。
  2. **核对 `KnowledgeHost`（`host.ts:123-168`），以下 5 项后端核心能力在 Task 1–9 全部无人实现**：
     - **`knowledge.wikiTree`**：扫描 `<kbDir>/wiki/`、拒读符号链接、查 DB 将 `docs/<docId>.md` 映射为人类可读 `displayName + relPath`、`wiki-reset-pending` 态拒读；
     - **`knowledge.wikiFile`**（与 Task 3 `kb_read_wiki` 共享）：防穿越/防符号链接单句柄读取、≤256 KiB 上限、`wiki-reset-pending` 拒读、计算 `wikiSha256` 并对比可选 `expectedSha256` 返回 `versionMismatch`、区分 `kb-removed` / `file-missing`；
     - **`knowledge.organize` / `knowledge.organizeCancel` 门面与 HTTP 挂死陷阱**：`host.ts` 无对应方法且 `organizer` 未暴露；**更严重的是 `organizer.ts:843, 861` 中 `triggerManual()` 内部 `await scheduleEvaluate()` 会 `await Promise.all(claims.map(c => c.lifecycle))` 一直阻塞到整轮 LLM 整理完成（可达 10 分钟+）**，HTTP 路由直接 `await` 必撞 `api.ts:6` 的 180 秒 `REQUEST_TIMEOUT_MS` 超时！必须拆成「同步 `assertOrganizeAllowed` + 安全重置失败计数 + 非阻塞触发排期」后立刻返回 HTTP 200；`organizeCancel` 显式传 `'user-stop'` 并 `await cancelForKb(kbId, 'user-stop')`；
     - **`knowledge.reveal` 的 `docId → relPath` 精确查询**：`storage-db.ts` 与 `host.ts` 目前没有按 `(kbId, docId)` 查单文档的方法（仅 `listDocs` 支持 `pathQuery` 分页），亦无人实现 `realpath` 落入 `sourceDir` 归属校验与越界/缺失错误码；
     - **`knowledge/changed` 与 `knowledge/event` 实时推送发射源**：规格 §8.3（L443，2026-11-26 D2 裁定）把两者明确划归 M1-3，但 `host.ts:95-107`、`sync-engine.ts:98-121`、`organizer.ts:63-76`、`events.ts:237-256` 与 `index.ts:304-383` 均无推送回调；全计划只在 Task 5 声明了类型、Task 8 写了前端订阅，无人发射。
- **修法**：① `index.ts` 通过 `knowledge/host-ref.ts`（及新增 `organizer-ref.ts` 或门面暴露）向 `claimed-hook`、`query-tools`、`routes` 动态提供实例（防 effect 重跑产生陈旧引用，disposer 按先注销工具再 `dispose` host 顺序），注入 `knowledgeNative` 与 `setRemovalHook`；② 在 Task 3/5 明确拆分共享 `knowledge/wiki-read.ts`、单文档查询、非阻塞 `triggerManual` 入口，以及 `onChanged`（带节流/合并防大批量同步刷屏）与 `onEvent` 发射契约及 wire payload。

### B-9【直接启动路径 `followupId` 与 `kbIds` 快照断裂】
- **位置**：Task 2（L110–113）。
- **源码实证**：`sessions.ts:1494-1499`（直接启动分支）把原始 `params` 原样传给 `sendToAgent`，而 `sendToAgent`（`sessions.ts:219`）再次调用 `resolveFollowupClientMessageId(params)`。当调用方未传顶层 `clientMessageId` 时，两处生成两个不同 UUID 导致 `pendingTurnKbSnapshots` 失配；同时直接启动未通过 `AgentTurnAdmission` 传入在 `admitUserTurn` 前已冻结的 `turnKbIds`、`explicitKbIds` 与 `kbSetVersion`。
- **修法**：在 `AgentTurnAdmission`（`sessions.ts:173-182`）与 `QueueItem`（`turn-scheduler.ts:10-26`）统一承载已解析的 `clientMessageId`、`kbIds`、`explicitKbIds`、`kbSetVersion`，直接启动与 `startQueuedItem` 两条路径同构传入 `sendToAgent`，`sendToAgent` 不再二次生成 `followupId`。

### B-10【`WikiMarkdownView` 安全绕过】上游渲染器行内代码自动外链、`mailto:` 漏防、Windows 盘符路径放行
- **位置**：Task 6（L331–334）。
- **源码实证**（核查 `deepseek-harness/packages/client/ui-primitives/src/markdown/`）：
  1. `render.tsx:309-310, 614-623` 对纯 HTTP(S) URL 的 `inlineCode` 节点（如 `` `https://evil.com` ``）自动渲染为可点击外链 `<a>`，绕过普通 link/image 节点清洗；
  2. `render.tsx:53-68` 的 `sanitizeUrl` 除 `http:`/`https:` 外还放行 **`mailto:`**（计划 L331 协议清单漏列）；且 `render.tsx:548-569`（`MarkdownAnchor`）在按住 `ctrl`/`meta`/`shift`/`alt` 或中键点击时跳过 `openExternalLink`（L561），直接触发原生新开；
  3. `file-link.ts:22-23`（`parseFileLink`）中 `!/^[a-z]:[\\/]/i.test(path)` 显式放行 Windows 盘符路径（如 `[click](C:/Windows/System32/cmd.exe)`）直通 `openFile` 回调。
- **修法**：`sanitizeWikiMarkdown` 必须基于 mdast AST 全量拦截 `link`、`linkReference`、`definition`、`image`、`imageReference` 以及 `inlineCode` 中的 HTTP(S) URL（破坏 URL 形态避免被上游 `inlineCodeHttpUrl` 自动外链），协议屏蔽清单补齐 `mailto:`；`WikiMarkdownView` 显式传 `streaming={false}` 且不传 `fileImages`/`pathImages`；`resolveWikiInternalPath` 显式拒绝盘符（`/^[a-z]:/i`）、前导 `/`、反斜杠 `\`，以及百分号解码后的 `..` 越界路径。

---

## 3. 同轮应补项（I — 修订计划时一并写入正文）

### I-1【Task 1 跨任务编译断裂、Holder 漏初始化与写删并发竞态】
1. **跨任务编译断裂**：Task 1（L65）与 Task 2（L117–118）均引用 `KB_QUERY_TOOLS` 且各自 Step 4 跑 `tsc --noEmit`，但 `KB_QUERY_TOOLS` 到 Task 3（L172）才定义 → 在 Task 1 新增无依赖叶子模块 `knowledge/tool-names.ts` 导出 `KB_QUERY_TOOLS`。
2. **Holder 初始化与 5 处上下文接口补齐**：Task 1 漏列 `holders.ts:183-249`（`installHuaanworkHolders` 必须显式初始化 4 个 `new Map()`）；`SessionRuntimeContext`（`sessions.ts:107-170`）、`AgentInvokeContext`（`agent-invoke.ts:37-53`）、`AgentPackageDispatchContext`（`agent-package/host.ts:83-104`）、`skills.ts` `Context`（`:89-159`）与 `index.ts:550-568` 的 `toolCtx` 白名单对象均须补齐新 holder 字段。
3. **`session-store.ts` 并发、裁剪与清理细节**：
   - 同 `sessionId` 的 `appendSessionCitation` 与 `removeSessionCitations` 须共用同一 per-`sessionId` 串行队列（防止并发检索/专家团多成员丢引用，以及会话删除与在途写入并发复活已删引用文件）；`session-knowledge.json` 的 `set`/`remove`/`pruneDeletedKb`/`pruneOrphan` 共用 per-`profileDir` 串行队列；
   - 256 KB 上限按 `Buffer.byteLength(serialized, 'utf8') <= 256 * 1024` 裁剪；去重键更新时移至队尾（最新）避免被按最旧淘汰误删；`excerpt` 设字符上限防单条撑爆；损坏 JSON 降级为空且记日志；`writeFileAtomic` 显式传 `{ mode: 0o600, dirMode: 0o700 }`；
   - `setSessionKnowledgeCleaner` 在 `index.ts` disposer 中按函数身份校验注销（防 M-5 同类竞态）；
   - `pruneOrphanSessionKnowledge` 遵守 R-6.12-1 启动 I/O 纪律：空映射且无引用文件时 O(1) 短路不扫 `sessionsDir`；存在条目时复用 `sessionLogFiles` + `readSessionHeader` 兼容 2/3 层与 `.jsonl.zstd`，遍历异常保守跳过不误清；启动顺序钉死为 `session-sweep` → `pruneOrphanSessionKnowledge` → 水合 `ctx.huaanworkSessionKnowledge`。

### I-2【Task 2 对接 M1-2 D1 抢占代码与 `params.kbIds` / `pendingTurnKb` 契约】
1. M1-2 已在 `turn-scheduler.ts:19` 新增 `QueueItem.clientMessageId`，并在 `sessions.ts:1467-1487` 增加 D1 抢占立即排空分支（返回 `{ waiting: false, started: false, queueItemId }`，启动与 `rememberTaskModel` L1350 归 `startQueuedItem`）。需在 `QueueItem` 增加 `kbIds`、`explicitKbIds`、`kbSetVersion`（入队前捕获单调版本号），使 `startQueuedItem`（L1350）与直接启动（L1503）对称按版本号守卫写回默认挂载。
2. 锁定 `huaanworkPendingTurnKb` 为 `Map<string, Map<string, FrozenTurnKnowledge>>`（`sessionId -> followupId -> snapshot`），`restoreProvisionalBindings` 按精确 `(sessionId, followupId)` 且引用全等撤回，且在 `admission === undefined` 路径同样生效。
3. 明确 `params.kbIds` 校验规则：`undefined` 读会话默认（`explicitKbIds: false`）；`[]` 为显式清空本轮（`explicitKbIds: true`，绝不回落默认）；非数组或含非字符串/空串按 400 拒绝；合法项去重保序。

### I-3【Task 3 检索工具边界留白与策略/模型单测缺失】
1. `child-sessions.ts:32-37` 的 `parentSessionOf` 仅走**单跳**，不是递归到根！`resolveMountedKnowledgeContext` 必须循环上溯并带 `visited: Set<string>` 防环与深度上限（同时服务 Task 3 与 Task 4 深度 ≥2 孙代）。
2. `clientMessageId === undefined` 时工具照常返回结果但**跳过**引用落盘与 `knowledge/citation` 推送（禁止写入 `undefined` 脏数据）。
3. `kb_search` 可选入参 `kbIds` 必须与本回合冻结集求交（严禁允许模型传未挂载 `kbId` 越权查库）。
4. `kb_list_docs` 省略 `kbId` 时写明多库遍历顺序、`limit`（默认 50 上限 200）合并截断与途中删库降级跳过；指定已删 `kbId` 返回 `{ error: 'knowledge-base-removed', kbId }`。
5. `kb_read_chunk` 校验 `kbId ∈ frozenKbIds`、`host.getChunk` 的 `kb-removed`/`chunk-missing`/`version-mismatch` 映射、并补定 `KnowledgeChunkCitation.searchMode` 取值（`host.getChunk` 不返回 `searchMode`）与 `excerpt` 截断上限；`kb_read_wiki` 明确缺省 `path = 'INDEX.md'`、`title` 提取与 `sourceUnavailable` 来源。
6. Task 3 Files 与验证命令补列 `packages/huaanwork-policy/src/decide.test.ts` 与 `policy.cordis.spec.ts` / `model.spec.ts` 对 4 个 `kb_*` 的三档（`ask`/`smart`/`full`）双缝（`pre-execute` + `guard`）及 `isRegisteredToolName` 回归测试。

### I-4【Task 4 子代理换 ID 重键、团队镜像、孙代 Step 1 时序与缺失回归测试】
1. **Provider 换 `childId`（≠ `reservedChildId`）**：`agent-package/host.ts:1187-1194`（`dispatch`）、`host.ts:1675-1683`（`dispatchTeamMember`）与 `agent-invoke.ts:390-393`（`legacy @agent`）在换 id 重绑时均漏调用 `refreshAgentRestrict`；`agent-invoke.ts` 重键时还需清理 `reservedChildId` 预挂项，且 `cleanupLegacyRun`（`:274-317`）须对 `reservedChildId` 与 `handle?.childId` 对称清理。
2. **`dispatchTeamMember` 镜像维护（遵守 `AGENTS.md`）**：应与 `dispatch()` 对称写入 `childTurnKnowledge`（复用 `input.clientMessageId`，防止父锚变动或孙代抢跑导致归属错位），并在两处 `releaseChildBindings` 按对象引用同一性清理 `childTurnKnowledge`（连带深度 2 孙代）。
3. **深度 2 孙代 Step 1 时序与跨回合隔离**：上游在 `startActivation` 返回到 `skills.ts:956-982` 之前即调用 `submitMaterialized` 启动子代理首步，故孙代 `childTurnKnowledge` 复制 + `KB_QUERY_TOOLS` 挂载 + `refreshAgentRestrict` 须在 `subagent/start`（`skills.ts:523-537`）先落定（`skills.ts:956-982` 保留幂等安全网 + `tools.restrict`）；并增加守卫：当父会话在 `huaanworkPackageChildAllow` 中时，须 `inherited` 含 `KB_QUERY_TOOLS` 才挂载，避免滞留的旧无库包儿童吃进父会话新回合的知识库。
4. **`dispatchAt` 独立透传 `followupId`**：不得混用 `sessions.ts:549` 的 `atClientMessageId`（旧客户端可缺省或为本地卡片锚），应为 `dispatchAt` / `AgentPackageRuntimeFace.dispatch` / `AgentPackageDispatchInput` 增加独立字段 `followupId?: string` 与 `turnKnowledge?: FrozenTurnKnowledge`。
5. **回归文件名修正与漏测补齐**：`tests/huaanwork-host/agent-package-host.spec.ts` **不存在**，应改为 `tests/huaanwork-host/agent-package-runtime.spec.ts` + `tests/huaanwork-guardrails/package-subagent-lineage.spec.ts`；同步更新 `tests/profile.spec.ts:1481-1504` 的 `expectedOrder` 加入 `'huaanwork-knowledge-prompt'`；补测路径 5 普通嵌套子代理、legacy 旧 `start` 路径、provider 换 id 重键、真实 `agent/created → subagent/start` 顺序、`session/disposed` 全局分发、整理槽不注入提示词、回合中改名不破坏冻结文本、以及三档策略全放行。

### I-5【Task 5 漏列第 5 处硬编码 92 的测试、路由参数与长超时契约】
1. **第 5 处写死 92**：除计划列的 4 处测试外，M1-2 在 `dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-organizer.spec.ts:1400-1402` 新增了 `expect(ROUTE_TABLE).toHaveLength(92)`；漏改必挂 `corepack yarn check`。
2. **精确参数/响应键契约**：消除 `knowledge.reveal` 的 `kbId`（规格 §5.3 L221、计划 L22）与其余 13 条 `knowledge.*` 路由的 `id` 命名分裂，并在计划中锁定全部 16 条路由的请求参数与响应必含/可选键白名单（`route-contract.spec.ts:456-482` 强制双向集合严格相等）。
3. **长耗时路由超时保护**：`api.ts:6-9` 的 `REQUEST_TIMEOUT_MS = 180_000` 仅豁免 `session.send` / `session.resume`（`LONG_RUNNING_METHODS`）。`knowledge.rebuild`（最多 2,000 文件全量重提）、`knowledge.sync`、`knowledge.update`（重绑目录全量对账）须加入 `LONG_RUNNING_METHODS` 或明确非阻塞契约。
4. **`session.knowledge.set` 写路径细节**：明确校验 `kbIds`（拒绝未知/删除中库、去重）、递增每会话单调版本号（供 Task 2 仲裁）、原子写 `session-knowledge.json` 并同步刷新内存 `ctx.huaanworkSessionKnowledge`。

### I-6【Task 6 前端 `platform` 来源与 frontmatter 映射契约】
1. **Renderer `platform` 来源缺失**：`preload.ts:1-73`、`electron-shell-generation.ts`、`routes.ts:1302`（`status.get` 仅回 `{ ready: true }`）均未暴露 `platform`；计划须明确 `revealFolderButtonLabel(platform)` 与 Task 7 Windows 暂停提示采用 `status.get` 新增字段还是统一 `navigator` 辅助函数。
2. **YAML frontmatter 映射与容错**：明确规格 §8.3 snake_case（`doc_id`、`rel_path`、`sha256`、`tags`、`updated_at`）→ `stripWikiFrontmatter` camelCase 返回的精确映射，补齐 CRLF `\r\n`、空 frontmatter、未闭合 `---`、正文首行水平分割线 `---` 不误剥、非法 YAML 降级不崩溃的用例。

### I-7【Task 7 UI 依赖的 3 组后端数据仍是空壳 + `quarantined-errors` 与 `KnowledgeBaseView` Props 缺失】
1. `syncingProgress` 与 `organizeProgress` 虽已在 `knowledge/types.ts:235-236` 声明，但 `sync-engine.ts:1875-1887`、`organizer.ts` 与 `host.ts:328-338`（`composeSummary`）从未填充，UI 无法展示「同步中 X/Y」「整理中第 i/n 批」。
2. `parsedPages` / `totalPages` 在 `extractors/pdf-text.ts:264-296` 已计算，但在 `sync-engine.ts:800-813`、`types.ts:140-173` 与 `storage-db.ts:101-119` 被丢弃，UI 无法展示「已解析前 50/182 页」（见 §6 拍板）。
3. `quarantined-errors`（规格 §8.3 L442、`types.ts:57`）在计划 Task 7 左栏清单与后端派生逻辑均缺失，且需明确一键「重试失败文档（`retryFailed: true`）」入口（见 §6 拍板）。
4. `App.tsx:4819` 当前渲染零参数 `<KnowledgeBaseView />`；须明确 `onGoToChat`、`knowledgeChangeSignal`、`latestKnowledgeEvent`、`platform` 等 Props 契约。

### I-8【Task 8 `App.tsx` 集成的 5 处真实代码缝隙】
1. **空标签预铸 `sessionId` 陷阱**：`App.tsx:1495-1516`（`selectSubtask`）、`:1704-1716`（`bindDefaultTabSessions`）与 `:3693-3709`（`send()`）会在首条消息真正发送前给空标签写入 `tab.sessionId`。若按计划 L430 字面「已有 `sessionId` 改选调 `session.knowledge.set`」，空标签勾选会立刻落盘 `session-knowledge.json`，违反规格 §9.1 L460！正确判据必须是 **`chatTabHasConversation(tab)`**。
2. **对齐 M1-2 R3-1 的 `queueItemId` 归属与回滚**：覆盖 `App.tsx:3751-3805` 四条路径（立即启动、排队等待、D1 抢占立即出队 `waiting:false, started:false, queueItemId`、未启动/抛错），参照 `queueOwnersRef` / `rollbackQueuedModelPick` / `pruneTabBookkeeping` 处理首条排队项取消或 `queue-fail` 时恢复 `kbPickByTab` 与关标签清理。
3. **助手气泡无 `clientMessageId`**：`App.tsx:346-360` 与 `toolPanel.ts:444-530` 中仅 `user` 条目带 `clientMessageId`；须明确按用户回合分段将引用条渲染在该段**最后一条可见 `assistant` 条目下方**，历史无 `clientMessageId` 的旧消息不误挂。
4. **WS 事件顺序、早到缓冲与重连对账**：`knowledge/changed` 与 `knowledge/event` 无 `sessionId`，必须插在 `App.tsx:2272-2307`（自动化泄漏门 `App.tsx:2312-2320` **之前**）；`knowledge/citation` 须接入 `PendingSend` 早到缓冲（`holdEarlyEvent` / `takeEarlyPendingEvents`）；WS 重连 `sidecar/status ready` 与三条历史打开入口（`selectSubtask` / `resumeFromView` / 自动化运行回填）均须带防陈旧响应 epoch 守卫调用 `session.knowledge.get`。
5. **`right-pane` 预览互斥与漏列样式产物**：明确切片/Wiki 预览与 `previewArtifactId` / `previewFile`（`App.tsx:5116-5161`）互斥切换、自动展开右侧栏并切「预览」标签、带异步请求 epoch 守卫；Task 8 Files（L424–436）与 Commit（L462）补列 `styles.css`、`styles.generated.ts` 与 `gen:styles`。

### I-9【Task 9 缺失 §11.1(11) 排除回归、多项 M1-3 E2E 与真机项 R-4 / `reveal`】
1. **§11.1(11) 自动化回归缺失**：`tests/profile-checkpoint.spec.ts` 与 `tests/diagnostic-export.spec.ts` 均未构造 `workspace-knowledge/`、`knowledge-bases.json`、`session-knowledge.json`、`session-citations/` 并断言排除；须在 Task 1 或 Task 9 补齐。
2. **Task 9 E2E（L475–480）补覆关键路径**：补齐 `knowledge/changed` & `knowledge/event` 实时推送、`knowledge.wikiTree`（含 `wiki-reset-pending` 拒读与 `<docId>.md` 人类可读名）、`knowledge.wikiFile`（含 `expectedSha256` → `versionMismatch`）、`knowledge.reveal`（`docId` 反查 + 越界拒绝）、`knowledge.organize`（`docId` 单文档重试与 `retryFailed`）、`knowledge.organizeCancel`（含 M-1 `user-stop` 抑制自重启）及 `knowledge.update({ autoOrganize: false → true })`（D-3）。
3. **Task 9 真机验收清单（L498–504）补项**：纳入 **M1-2 遗留 R-4**（macOS/Windows 真机休眠唤醒 `powerMonitor` 与看门狗先后时序）及双平台 `knowledge.reveal`（仅 `showItemInFolder` 高亮不打开文件 + 本地化文案）。

---

## 4. 不阻断项（Minor / Nit，同轮顺手清）

- **N-1（M1-2 后多处行号漂移）**：修订计划时同步刷新 `holders.ts`（`:28-138,:183-249`）、`sessions.ts`（`:173-260,:481-655,:920-962,:1272-1505`）、`turn-scheduler.ts`（`:10-26,:60-71,:154-217`）、`policy.ts`（`:34-46`）、`decide.ts`（`:137-155`）、`model.ts`（`:62-85`）、`index.ts`（`:206-210,:255-292,:304-383,:543-613`）、`agent-package/host.ts`（补 `:83-115,:1177-1195,:1665-1685`）。
- **N-2（Task 5 措辞与测试命令微调）**：`api.ts:46-169` 为声明式 `ROUTES` 表 + `rpcCall()`，非 16 个导出函数；`routes.spec.ts` 在 `:57` 与 `:233` 两处硬编码 92，更新时别漏第二处；Task 5 Step 4 补跑 `tsc -p tsconfig.tests.client.json --noEmit`。
- **N-3（Task 2 回归覆盖面）**：Task 2 Step 4 建议补跑 `tests/huaanwork-host/turn-scheduler-kb-organize.spec.ts` 与 `tests/huaanwork-host/knowledge-org-isolation.spec.ts`。
- **N-4（前端工具复用）**：Task 7 选目录优先用 `pickDirectoryDetailed()`（`api.ts:308-318`）区分取消与无选择器环境；Task 6 可复用 `styles.css:1490-1527` 的 `.artifact-markdown` 变量映射块。
- **N-5（删除路径边界注记）**：Task 1 可补记第 7 条路径 `automation.deleteRun`（`routes.ts:1548-1565`），并注明 `removeAutomation` 仅对磁盘 3 层会话目录回调 `releaseSession`，历史 2 层残留由启动剪枝兜底。
- **N-6（M1-2 其余已登记次要债评估）**：M-3（`organizer.ts:577-588`）、M-4（`organizer.ts:383-388`）、M-5（`index.ts:380`）、N-2（`organizer.ts:160-171` 超大超时钳制）、MIN-1（`policy.ts:329-362` 非符号链接 `lstat` 错报文案）可在修订时明确是随 Task 0 顺手收口还是继续按原记录延后。

---

## 5. 代码现状断言反证核验表

| 计划位置与断言 / 隐含假设 | 核验结论 | 真实源码证据 |
| :--- | :---: | :--- |
| `plan:12` 前置 M1-1/M1-2 已就绪，可直接接 M1-3 路由 | **FALSE** | `AGENTS.md` 末行与 `2026-11-27-knowledge-base-m1-2-code-review.md` 要求接路由前必关 M-1/D-1/D-3；`organizer.ts:768-873`、`host.ts:547,640-644` 均未闭环 |
| `plan:45` `holders.ts:28-128` 登记 4 个新 holder 即完整 | **DRIFTED / 漏初始化** | `HUAANWORK_CONTEXT_PROPS` 到 `:138`；还缺 `installHuaanworkHolders`（`:183-249`）初始化及 4 个收窄 Context + `index.ts:550-568` `toolCtx` |
| `plan:55` 实现 `pruneDeletedKbFromSessions` 即完成删库解绑 | **FALSE（漏接线）** | `host.ts:141,683-690,1051-1053` 已预留 `setRemovalHook`，但全计划无接线点且未清内存 `huaanworkSessionKnowledge` |
| `plan:65,117,172` Task 1/2 用 `KB_QUERY_TOOLS`，Task 3 定义 | **FALSE（跨任务编译断）** | Task 1/2 Step 4 均跑 `tsc --noEmit`，须提前在 Task 1 落叶子模块 |
| `plan:66` 6 条删除路径走同步 `releaseSessionRuntime` | **TRUE（多第 7 条）** | `sessions.ts:920-962,992`、`routes.ts:1196-1279,1512-1589` 均汇合于此，另多 `automation.deleteRun`（`:1548-1565`） |
| `plan:102-103,110-113` `turn-scheduler.ts` 与 `sessions.ts` 现状及直接启动透传 | **DRIFTED / FALSE** | M1-2 已在 `turn-scheduler.ts:19` 加 `clientMessageId` 并在 `sessions.ts:1467-1487` 加 D1 抢占分支；`sessions.ts:1494` 传原始 `params` 与 `:219` 重算 `followupId` 导致失配 |
| `plan:114-119` `claimed-hook.ts` 仅四分支即可正确服务全链路 | **FALSE（阻断）** | `dsh-subagent/lib/index.js:1460-1464,2218-2222` 与 `inbox.ts:109-114` 证实子代理 Step 1 发 `source.kind='user'` `agent/inbox/claimed`，分支 4 会拔光五类子代理 `KB_QUERY_TOOLS`；且缺 `isKbOrganizeSessionId` 隔离 |
| `plan:167,174` `index.ts:195-205,455-512` 直接传 `knowledgeHost` | **FALSE（编译不可达）** | `knowledgeHost` 与 `organizer` 是 `index.ts:304-383` 独立 effect 局部 `const`；`tools` effect 在 `:543-613`，须用 `host-ref.ts` |
| `plan:173` `parentSessionOf` 追溯到根会话 | **FALSE（仅单跳）** | `child-sessions.ts:32-37` 仅走一层，深度 ≥2 孙代必须带环保护循环上溯 |
| `plan:177` `kb_read_chunk` `window` 默认 1 上限 5 | **FALSE（语义冲突）** | `storage-db.ts:76-78,1007-1012` 与 `host.ts:58-59,991-999` 按总片数实现（默认 3、上限 5） |
| `plan:225` `ctx.systemPrompt.context({ required: true, interpolate: false, text })` 且 4 个 holder 够输出库名 | **FALSE（运行时抛错）** | `system-prompt/src/index.ts:79-90,513-522` 强制要求 `name` 与有限数 `order`，按会话须传回调 `text(context)`；4 个 holder 未冻结 `kbName`，动态回查会被 `agent.ts:411` `refreshContext()` 破坏前缀缓存 |
| `plan:229-231` `skills.ts` 监听 `session/disposed` 清理 | **FALSE（缺签名与 global）** | `skills.ts:146-159` 无 `'session/disposed'` 且无 `{ global: true }`，上游 scope-filtered 分发会吞掉事件 |
| `plan:231` `skills.ts` 替换三处 `wantedTools(kind)` 并在 `subagent/start` 挂载即对 `explore`/`test-fix` 生效 | **FALSE（时序阻断）** | `skills.ts:495-497` 在 `agent/created`（早于 `subagent/start`）已调 `applyKind`，`:361-362` 静态快照会永久拒 `kb_*`；`:340` 实为 `exploreAllowList`/`testFixAllowList` |
| `plan:256` 回归跑 `tests/huaanwork-host/agent-package-host.spec.ts` | **FALSE（文件不存在）** | 实为 `tests/huaanwork-host/agent-package-runtime.spec.ts` 与 `tests/huaanwork-guardrails/package-subagent-lineage.spec.ts` |
| `plan:272-288` 后端已备齐 16 条路由所需能力且 Task 5 无需改 `index.ts` | **FALSE** | 缺 `wikiTree`/`wikiFile`/`organize`/`organizeCancel`/`getDoc` 与 `knowledge/changed`+`knowledge/event` 发射源；`organizer.ts:843,861` `triggerManual` 阻塞等整轮 LLM 会撞 180s 超时；Task 5 漏列 `index.ts` |
| `plan:280-283` 共有 4 处测试写死 `ROUTE_TABLE` 长度 92 | **FALSE（实为 5 处）** | M1-2 新增第 5 处 `tests/huaanwork-host/knowledge-organizer.spec.ts:1401`（`expect(ROUTE_TABLE).toHaveLength(92)`） |
| `plan:331-334` 清洗指定协议链接图片 + `openFile` 校验即可防外链与越界 | **FALSE（有安全绕过）** | 上游 `render.tsx:309-310` 把行内代码 URL 转 `<a>`、`:53-68` 放行 `mailto:`、`:561` 修饰键跳过 `openExternalLink`；`file-link.ts:22-23` 放行 Windows 盘符路径 |
| `plan:333,379` 前端可直接取 `platform` | **DRIFTED（缺来源）** | `preload.ts:1-73`、`electron-shell-generation.ts`、`routes.ts:1302` 均未向 renderer 暴露 `platform` |
| `plan:377,382` 后端已提供 `syncingProgress`/`organizeProgress` 与「已解析前 50/182 页」 | **FALSE** | `host.ts:328-338`/`sync-engine.ts:1875-1887` 未填充两项进度；`pdf-text.ts:264-296` 的 `parsedPages`/`totalPages` 在 `sync-engine.ts:800-813` 与 `storage-db.ts:101-119` 丢弃 |
| `plan:430` 已有 `sessionId` 改选调 `session.knowledge.set` | **FALSE（违背规格）** | `App.tsx:1495-1516,1704-1716,3693-3709` 为空标签预铸 `tab.sessionId`，必须以 `chatTabHasConversation(tab)` 为判据 |
| `plan:432-433` 助手气泡直接按 `clientMessageId` 挂引用条 | **DRIFTED** | `App.tsx:346-360` 仅 `user` 项带 `clientMessageId`，须按回合分段锚定末条可见 `assistant` 条目 |
| 规格 §11.1(11) checkpoint/诊断导出排除回归 | **实现 TRUE / 测试缺失** | `profile-checkpoint.ts:48-61` 与 `diagnostic-export-worker.ts:196-286` 白名单成立，但两份 spec 均无知识库排除回归用例 |

---

## 6. 需 Owner 拍板项（3 项）

建议在修订 M1-3 实施计划前同步确认以下三项口径：

1. **D-2（M1-2 遗留待规格裁定）**：`knowledge/org-tools.ts:267-283` 的 50 MiB 总量上限在删墓碑前即拒绝，满限后会逻辑自锁纯墓碑收缩。是否在本轮随 **Task 0** 拍板落地「**按扣除本次 `deletePlans` 待删卡片字节数后的预期净体积判定**」（允许净收缩脱困、同时防止借纯墓碑批往 `topics/` 灌水）并同步规格？
2. **B-7（`kb_read_chunk` 的 `window` 语义冲突）**：
   - **选项 A（推荐，严格对齐规格 §9.2）**：将 `storage-db.ts` / `host.ts` / `knowledge.chunk` / `kb_read_chunk` 统一为**半径语义**（默认 `1`、钳制 `[0, 5]`，查询 `ordinal BETWEEN max(0, target - window) AND target + window`，最多 11 片）并同步更新 M1-1 单测；
   - **选项 B**：保持 M1-1 现行总片数实现（默认 `3`、上限 `5`），反向修订规格 §9.2 与 Task 3 描述。
3. **I-7（`parsedPages`/`totalPages` 落库与 `quarantined-errors` 归属）**：
   - ① `parsedPages` / `totalPages` 是否升 SQLite `user_version` 新增两列落表（推荐，同时服务 M1「已解析前 50/182 页」与 M2 扫描补跑），还是编码到 `status_reason`？
   - ② `quarantined-errors`（规格 §8.3 / `types.ts:57`）是作为独立 `phase` 产出，还是明确收敛在卡片第二行整理态（`stats.failedOrganizeDocs > 0` + 一键 `retryFailed: true`）？

---

## 7. 复审准入清单（`ITERATE` → `GO` 出口）

修订稿须逐项闭环以下入口并经一次聚焦复审确认后，方可进入编码实施：

1. **Task 0 落地**：承接 M1-2 强制清债 M-1 / D-1 / D-3（及经 §6 拍板后的 D-2），补齐生产同形 `releaseSlot` 重入与等待复检测试；
2. **B-2～B-6 闭环**：`claimed-hook` 子会话与整理槽前置守卫；`skills.ts` `applyKind`/`restrictKind` 动态白名单与 `subagent/start` 重收窄；`knowledge-prompt.ts` 完整 `PromptContext` 签名 + 冻结 `{ kbIds, kbs }` 载体 + 整理槽排除；`legacy` 包装门控 + `agentPackageChildAttachmentNames` 条件并入（保持 `AGENT_PACKAGE_CHILD_TOOLS` 3 项不变）；`skills.ts` `session/disposed` `{ global: true }` 监听；
3. **B-7～B-10 闭环**：`kb_read_chunk` `window` 拍板口径落文；`index.ts` 通过 `host-ref`/`organizer-ref` 与 `narrowKnowledgeNativeCapability` 接线并挂 `setRemovalHook`；5 项后端能力（`wikiTree`、`wikiFile`、非阻塞 `triggerManual` + `organizeCancel`、`reveal` 单文档反查与 `realpath` 校验、`knowledge/changed` & `knowledge/event` 发射源）明确归属；直接启动走同构 `AgentTurnAdmission`；`WikiMarkdownView` 全 AST 拦 `inlineCode` URL / `mailto:` / Windows 盘符；
4. **I-1～I-9 与 N-1～N-5 闭环**：`KB_QUERY_TOOLS` 提前到 Task 1 叶子模块、`holders.ts` 初始化与 5 处 Context/toolCtx 补齐、`session-store` 并发队列与启动短路、D1 抢占对称写回、`parentSessionOf` 多跳防环、`agent-package` 重键 `refreshAgentRestrict` 与团队镜像、`knowledge-organizer.spec.ts:1401` 第 5 处 `92`、`profile.spec.ts:1481`、长耗时路由超时、前端 `platform` 来源、3 组空壳进度/页数字段、`App.tsx` `chatTabHasConversation` / R3-1 回滚 / 助手回合归属 / WS 门控顺序 / `right-pane` 互斥 + `gen:styles`、§11.1(11) 排除回归、M1-3 E2E 与真机 R-4 / `reveal` 清单全部写入正文。

---

## 8. 聚焦复审：grok4.7 修订稿（827 行，2026-11-28）

- **审阅目标**：[`2026-11-25-knowledge-base-m1-3-session-mount-ui-citations.md`](./2026-11-25-knowledge-base-m1-3-session-mount-ui-citations.md)（grok4.7 修订稿，827 行，Task 0–9）。
- **对照基线**：`master` `a3d9dc67af`、规格 v2.5 及本文 §§1–7 准入清单。全程只读核验源码，§§1–7 原文保持不动。
- **复审判定**：**`ITERATE`（小幅修订后即可 `GO`）。1 阻断（R2-1）/ 4 同轮应补（R2-2～R2-5）/ 3 不阻断（R2-N1～R2-N3）。** grok4.7 对首轮 10 阻断 + 9 应补 + 6 Nit 的整体吸收和校准质量很高：B-6 降级为 Task 4 同轮必做仍完整修复、不把 M-3/M-4/M-5/N-2/MIN-1 塞进 Task 0 的克制处理均合理；B-2/B-3/B-4/B-5/B-7/B-9/B-10、I-2/I-3/I-6/I-8/I-9 及 N-1～N-6 已闭环。剩余 5 项均为局部类型、存储协议或状态优先级缺口，无需架构返工。

### 8.1 首轮准入清单核对结果

| 首轮入口 | 修订稿落点 | 判定 |
| :--- | :--- | :--- |
| Task 0（B-1：M-1 / D-1 / D-3 + D-2） | L36、L88–141 | M-1 / D-1 / D-3 **闭环**；D-2 忽略 `measureWikiTotalBytes` 早退短路（见 **R2-5**） |
| B-2（`claimed-hook` 整理槽与子会话守卫） | L238–249、L260 | **闭环** |
| B-3（`explore`/`test-fix` `agent/created` vs `subagent/start`） | L395–399、L412 | **闭环** |
| B-4（`knowledge-prompt` 签名 + `order: 90` + 冻结 `kbs` + 排整理槽） | L53–67、L375–388、L414 | **闭环**（核实 `organizer.ts:654` 用 `40`，`CONTEXT_ORDERS.WORKING_DIRECTORY = 100`，`90` 无冲突） |
| B-5（`legacy` 门控 + `AGENT_PACKAGE_CHILD_TOOLS` 保持 3 项） | L31、L371、L391–394、L413 | **闭环** |
| B-6（`skills.ts` `session/disposed` `{ global: true }`） | L5、L401–403、L415 | 降级校准合理且已**闭环** |
| B-7（`window` 统一为半径 `[0, 5]`） | L37、L300–301、L308、L318、L325 | **闭环** |
| B-8（`index.ts` 接线 + 5 项后端能力 + 非阻塞 `organize` + `setRemovalHook`） | L154、L176、L458–485 | 大部闭环；缺 Storage Worker 四文件跨线程透传（**R2-3**）、`chunk`/`docs` 键表缺口（**R2-2**）、`setRemovalHook` 无 disposer 签名（**R2-5**） |
| B-9（直接启动同构 `AgentTurnAdmission` 与单次 `followupId`） | L220、L232–234、L255 | **闭环** |
| B-10（`WikiMarkdownView` AST 防 `inlineCode` URL / `mailto:` / Windows 盘符） | L582–588、L592 | **闭环** |
| I-1（`tool-names.ts`、holder 初始化、5 处 Context、串行队列、启动短路） | L44–70、L149–181 | `huaanworkChildTurnKnowledge` 丢了 `rootSessionId` / `clientMessageId`（**R2-1**）；同步 `ctx.effect` 内异步水合竞态（**R2-5**） |
| I-2 / I-3 / I-4 / I-6 / I-8 / I-9 / N-1～N-6 | Task 2–9 | **I-2 / I-3 / I-6 / I-8 / I-9 / N-1～N-6 闭环**；I-4 依赖 **R2-1** 恢复 `ChildTurnKnowledge`；I-5 见 **R2-2**；I-7 见 **R2-3**（重建页数）与 **R2-4**（`quarantined-errors` 优先级） |

### 8.2 本轮阻断项

#### R2-1【阻断】`huaanworkChildTurnKnowledge` 类型删掉了 `rootSessionId` 与 `clientMessageId`，破坏首条 `@` 与切库 `@` 的引用归属
- **位置**：修订稿 L53–67、Task 3 L315、Task 4 L391–394 & L409。
- **源码与规格反证**：修订稿 L67 将 `huaanworkChildTurnKnowledge` 声明为 `Map<string, FrozenTurnKnowledge>`，而 `FrozenTurnKnowledge` 只有 `{ kbIds, kbs }`，删掉了规格 §9.2（L474）要求的 `rootSessionId` 与 `clientMessageId`。在 `sessions.ts:540-595` 中，`await dispatchAt(...)` 执行在 `turnAnchors.register(...)`（`:577`）与 `agent.followup(...)`（`:595`）之前：空标签首条直接 `@pkg-slug` / `@legacy-agent` 在子代理 Step 1 调 `kb_search` 时，父会话 `turnAnchors.current(root)` 为 `undefined`（命中 Task 3 L320 规则导致引用静默丢失）；切库后首条 `@` 时，父 `turnAnchors.current(root)` 还是上一回合的旧 id，引用会错归上一回合。这与修订稿 L391–392 自己写的「写入 `childTurnKnowledge`（复用 `followupId`）」也自相矛盾。
- **修法**：在 `knowledge/freeze.ts` 定义 `ChildTurnKnowledge = { readonly rootSessionId: string; readonly clientMessageId: string; readonly knowledge: FrozenTurnKnowledge }`，令 `huaanworkChildTurnKnowledge: Map<string, ChildTurnKnowledge>`；`resolveMountedKnowledgeContext` 命中时直接返回其 `rootSessionId`、`clientMessageId` 与 `knowledge`，不回查尚未更新的 `turnAnchors`；`knowledge-prompt.ts` 读取 `.knowledge`。

### 8.3 本轮同轮应补项

#### R2-2：Task 5 `knowledge.chunk` 与 `knowledge.docs` 成功路径顶层键表遗漏必含字段且与规格 §9.3 冲突
- **位置**：修订稿 Task 5 L498–531。
- **源码与规格反证**：
  1. `knowledge.chunk`（L525）：规格 §9.3（L518）与 `knowledge/types.ts:197-217`（`GetChunkResult`）以 `status: 'ok' | 'kb-removed' | 'chunk-missing' | 'version-mismatch'` 为顶层必含判别键，`'ok'` 分支含 `kbName`。L525 漏了必含键 `status` 与可选键 `kbName`，且 L530「库已删、文件不存在一律抛错」与结构化四分支返回冲突；
  2. `knowledge.docs`（L521、L498）：`host.listDocs()` 返回 `{ total, docs }`（`types.ts:184-187`），L521 漏了必含键 `total`，L498 请求键漏了 `offset` 且字段名需对齐 `ListDocsFilter`（`pathQuery` / `status` / `organizeState` / `limit` / `offset`）；
  3. `knowledge.wikiFile`：非 `ok`（`kb-removed` / `file-missing`）走 `RouteError` 抛错时须锁定稳定错误码供 Task 8 精确识别并回落 `excerpt`。
- **修法**：修正 L521（必含 `docs`, `total`）、L525（必含 `status`, `kbId`, `docId`，可选补 `kbName`），L530 明确 `knowledge.chunk` 例外走规格 §9.3 的四分支结构化响应，并锁定 `knowledge.wikiFile` 的稳定错误码 `kb-removed` / `file-missing`。

#### R2-3：Task 5 漏列 Storage Worker 跨线程四文件，且重建路径漏透传 `parsedPages`/`totalPages`
- **位置**：修订稿 Task 5 Files（L455–469）与 Step 5 `git add`（L564）。
- **源码实证**：SQLite 独占于 Storage Worker 线程，Host 不可直调 `storage-db.ts`。新增的单文档查询 `getDoc(kbId, docId)` 与页数两列必须穿过 `knowledge/types.ts`、`knowledge/storage-protocol.ts`、`knowledge/storage-client.ts`、`knowledge/storage-worker.ts`，四文件在 Files 与 `git add` 中全部漏列。同时 `sync-engine.ts:1678-1690`（`rebuildIndex` 调用 `upsertRebuildDocument`）与常规对账（`:800-813`）分别组装 `UpsertDocumentInput`，两处都须透传 `parsedPages`/`totalPages`，否则重建索引后页数归 `null`。

#### R2-4：`quarantined-errors` 阶段优先级过宽，会覆写 `source-unavailable` / `wiki-reset-pending` / `index-error` / `watch-paused` 等高优状态
- **位置**：修订稿口径第 4 条（L39）、Task 5（L481）。
- **反证**：L39 写「库不在同步、重建或整理中，且存在已达放弃阈值的整理失败文档时，`phase` 为 `quarantined-errors`」。按字面会在 `source-unavailable`、`index-error`、`wiki-reset-pending`、`watch-paused`、`watch-failed`、`waiting-turn-slot`、`blocked-no-model`、`blocked-network` 态下把第一行 `phase` 覆写掉，导致 Task 7（L655）的重选目录、重试重置与暂停监听横幅消失。
- **修法**：明确 `composeSummary` **仅在底座阶段为常态空闲 `watching`** 且 `stats.failedOrganizeDocs > 0` 时才派生 `phase: 'quarantined-errors'`；卡片第二行整理态始终独立显示失败数和「重试失败文档」按钮。

#### R2-5：Task 0 D-2 忽略 `measureWikiTotalBytes` 早退短路；Task 1 同步 `ctx.effect` 内异步水合竞态且 `setRemovalHook` 无注销签名
- **位置**：Task 0（L36、L104、L111）、Task 1（L154、L174–176、L209）。
- **源码实证**：
  1. `org-tools.ts:133-165` 的 `measureWikiTotalBytes(wikiRoot, totalLimit)` 在 `total > limit` 时立刻短路返回（L161），且调用早于 `planTombstoneClear`（L270 vs L275）。若 `wiki/` 实际 60 MiB、本批删 5 MiB（净 55 MiB 仍超限），早退返回 `50.1 MiB` 再减 `5 MiB` 会算出 `45.1 MiB ≤ 50 MiB` 造成**误放行**！修法：先执行 `planTombstoneClear` 并在 `TombstoneDeletePlan` 记录 `lstat` 所得 `size` 汇总 `reclaimedBytes`，再以 `totalLimit + reclaimedBytes` 作为 `measureWikiTotalBytes` 的早退上限（或扫描时排除待删路径），并补一条超过 `limit + reclaimedBytes` 仍被拒绝的回归测试；
  2. `index.ts:304` 的 `ctx.effect` 是同步回调，而 `apply()`（`index.ts:179`）本身是 `async` 且在 L255–292 已 `await` 完成 `session-sweep`。若在 `ctx.effect` 内异步水合 `huaanworkSessionKnowledge`，首个 `session.send` / `session.knowledge.set` 可能抢在水合前到达并被覆盖；应放在 `apply()` 中紧跟 `session-sweep`（L292）之后 `await` 完成（失败记日志不阻断启动）；
  3. `host.ts:141, 1051-1053` 的 `setRemovalHook` 当前返回 `void` 且不接收 `undefined`，Task 1 Files 与 `git add` 须补列 `host.ts`，改为返回按身份校验的 `() => void` disposer（对齐 `setKnowledgeHost`）。

### 8.4 不阻断项（Nit）

- **R2-N1（Task 3 `sourceUnavailable` 能力缝）**：`host.ts:352` 的 `sourceUnavailableFor` 为闭包私有函数，Task 3 注明将 `readWikiFile`（或 `isSourceUnavailable(kbId)`）挂在 `KnowledgeHost` 上，避免 `wiki-read.ts` 复制第二套 `stat + access`。
- **R2-N2（Task 5 后台排期错误收敛与 `knowledge.sync` 语义）**：`knowledge.organize` 后台排期 Promise 必挂 `.catch(logger)` 并同步清/接管 M-1 `user-stop` 抑制闩；`knowledge.sync` 明确等待 `host.sync(id)` 完成后返回 `{ accepted: true }`（走 `LONG_RUNNING_METHODS` 30 分钟预算）。
- **R2-N3（规格同步）**：本轮锁定的 D-2 净体积判定、schema v2 页数列、`quarantined-errors` 仅覆 `watching` 与 `searchMode: 'chunk'` 应在开工前（或随 Task 0/5）回填到规格文档 [`2026-11-24-knowledge-base-design.md`](../specs/2026-11-24-knowledge-base-design.md)，保持规格与实现口径一致。

---

## 9. 终轮修订与独立复审（`GO`，2026-11-28）

- **审阅目标**：[`2026-11-25-knowledge-base-m1-3-session-mount-ui-citations.md`](./2026-11-25-knowledge-base-m1-3-session-mount-ui-citations.md)（终轮修订稿，849 行，Task 0–9）。
- **复审方法**：先依据 §8 修订计划闭合 `R2-1`～`R2-5` 与 `R2-N1`～`R2-N3`；随后派出独立只读评审子代理（`plan-reviewer`）对全文逐行、逐源码反查并核对 Tasks 0–9 全部 `Files:` 与 `git add` 清单。独立复审在第一遍中额外捕获 **2 阻断（`R3-B1`～`R3-B2`）+ 4 同轮应补（`R3-I1`～`R3-I4`）+ 2 不阻断（`R3-N1`～`R3-N2`）**；主会话对照源码逐条复核确认全部成立并一次性修订落盘，随后交回同一独立复审子代理执行二次验证并获 **`GO`**，并顺手收敛其注记的两处细微措辞（L9 顶层摘要与 L407 `opts.followupId`）。§§1–8 原文保持不动。
- **终轮判定**：**`GO`（0 阻断 / 0 同轮应补 / 0 未清 Nit）。** 计划达到可实施质量基准，可按 Task 0→9 开工。

### 9.1 §8 问题（`R2-*`）最终闭环状态

| 编号 | 状态 | 终稿落点与核验摘要 |
| :--- | :---: | :--- |
| **R2-1** | **CLOSED** | 共享类型（L59–64、L74）定义 `ChildTurnKnowledge = { rootSessionId, clientMessageId: string \| undefined, knowledge }` 与 `huaanworkChildTurnKnowledge: Map<string, ChildTurnKnowledge>`；Task 1（L187）、Task 3（L327）直返子会话冻结载体不回查未更新的 `turnAnchors`；Task 4（L380–383、L404–417）打通 `sessions.ts:540-552` → `dispatchAt` → `dispatch` / `legacy`、`dispatchTeamMember` 及 `subagent/end` + `session/disposed` 清理。 |
| **R2-2** | **CLOSED** | Task 5（L508–550）对齐 `ListDocsFilter` 与 `docs`/`total` 必含键；`knowledge.chunk` 补齐必含 `status`/`kbId`/`docId` 与 10 项可选键（含 `kbName`）并锁定规格 §9.3 四分支结构化响应；`knowledge.wikiFile` 锁定稳定 `RouteError` 错误码 `kb-removed` / `file-missing` 供 Task 8 回落 `excerpt`。 |
| **R2-3** | **CLOSED** | Task 5 `Files:`（L474–489）与 `git add`（L586）完整覆盖 Storage Worker 四文件（`types.ts`、`storage-protocol.ts`、`storage-client.ts`、`storage-worker.ts`）+ `storage-db.ts` + `host.ts` + `sync-engine.ts`，并明确常规对账（`sync-engine.ts:800-813`）与重建路径（`:1678-1690`）两处 upsert 均透传 `parsedPages`/`totalPages`。 |
| **R2-4** | **CLOSED** | 口径 #4（L39）与 Task 5（L478、L501、L554）明确 `composeSummary`（`host.ts:328-338`）**仅在底座阶段为常态空闲 `watching`** 且 `stats.failedOrganizeDocs > 0` 时派生 `quarantined-errors`，绝不覆写其余 11 个活跃/阻断/异常/暂停阶段，并补 `source-unavailable`/`watch-paused` 负例测试。 |
| **R2-5** | **CLOSED** | ① D-2（L36、L113、L120）先对 `clearedTombstones` 去重再 `planTombstoneClear`，以 `totalLimit + reclaimedBytes` 作 `measureWikiTotalBytes` 早退上限并判定净体积；② 启动水合（L166、L186）移至 `async apply()` 紧跟 `session-sweep`（`index.ts:292`）后 `await` 完成（`installHuaanworkHolders` 在 `:191`，路由在 `:617`，无竞态）；③ `host.ts` 纳入 Task 1 `Files:` 与 `git add`（L165、L221），`setRemovalHook` 改为返回按函数身份校验的 `() => void` disposer。 |
| **R2-N1** | **CLOSED** | Task 3（L313、L331、L366）与 Task 5（L478、L586）由 `KnowledgeHost` 暴露 `readWikiFile` / `isSourceUnavailable(kbId)`，复用私有 `sourceUnavailableFor`（`host.ts:352-361`）。 |
| **R2-N2** | **CLOSED** | Task 5（L485、L495、L503、L514）锁定 `knowledge.organize` 同步 `assertOrganizeAllowed` + 同步清/接管 M-1 抑制闩 + 按库串行后台排期并挂 `.catch(logger)`；`knowledge.sync` 等待 `host.sync(id)` 完成后返回 `{ accepted: true }`，随 `rebuild`/`update` 进 `api.ts:8` `LONG_RUNNING_METHODS`（30 分钟预算）。 |
| **R2-N3** | **CLOSED** | 口径 #6（L41）与 Global Constraints（L20）明确文档同步边界，Task 0 与 Task 5 的 `Files:`、Step 3 与 `git add` 均纳入规格文档与 `AGENTS.md`（Task 0）。 |

### 9.2 终轮独立复审新增发现（`R3-*`）与闭环核验表

| 编号 | 级别 | 源码实证与根因 | 闭环状态与终稿落点 |
| :--- | :---: | :--- | :---: |
| **R3-B1** | 阻断 | 生产唯一 `dispatchAt` 调用点在 `sessions.ts:540-552`，原 Task 4 漏列 `sessions.ts` 且未透传 `{ followupId, turnKnowledge }`，导致首条 `@` 与切库 `@` 生产路径收不到快照。 | **CLOSED**（Task 4 `Files:` L380–382、正文 L404/L407、`git add` L459） |
| **R3-B2** | 阻断 | `org-tools.ts:96-105, 255, 275-283` 中 `stringArrayArg` 不去重；重复传入同一墓碑 `docId` 会重复累加 `reclaimedBytes`，直接击穿 50 MiB `wiki/` 总量硬上限。 | **CLOSED**（口径 #1 L36、Task 0 L101/L113/L120 强制 `[...new Set(...)]` 去重并补重复 `docId` 拒收回归） |
| **R3-I1** | 同轮应补 | `tsconfig.json:17-18` 开启 `strict` + `exactOptionalPropertyTypes: true`，`expert-team/dispatch.ts:64` 的 `clientMessageId?: string` 与必填 `string` 冲突，且 `AgentPackageDispatchContext`（`agent-package/host.ts:83-104`）缺 `huaanworkTurnAnchors`。 | **CLOSED**（L59–64 改为 `string \| undefined`；Task 1 L168 补齐 3 个可选 holder；Task 4 L405 使用 `input.clientMessageId ?? ctx.huaanworkTurnAnchors?.current(sessionId)?.clientMessageId`） |
| **R3-I2** | 同轮应补 | 原 Task 4 L411 把 `session/disposed` 写成按值清理（会漏删以 `childSessionId` 为键的条目），且 `skills.ts:542-556` `subagent/end` 尚未清理 `KB_QUERY_TOOLS` 与 `huaanworkChildTurnKnowledge`。 | **CLOSED**（Task 4 L383 补 `subagent/end`、L414–417 明确两处均按当前子会话键删除，父会话整树扫除归 Task 1 `releaseSessionRuntime`） |
| **R3-I3** | 同轮应补 | Task 2 正文在 `QueueItem` 存 `kbIds` 还是 `FrozenTurnKnowledge` 上自相矛盾，且 `claimed-hook` 消费 `pending` 未要求与当前存活库再过滤（违反规格 §9.1 L466）。 | **CLOSED**（L9、Task 2 L231/L243–248/L260 统一：`QueueItem`/`AgentTurnAdmission` 存不可变 `kbIds` 与 `kbSetVersion`，`sendToAgent` 采样进 `pending`，`claim` 消费时再按存活库过滤） |
| **R3-I4** | 同轮应补 | 口径 #6 要求在 Task 0 / Task 5 回填规格与 `AGENTS.md`，但两任务的 `Files:`、Steps、`git add` 均漏列两份文档。 | **CLOSED**（Global Constraints L20、Task 0 L102–103/L132–134/L150、Task 5 L486/L566–568/L586） |
| **R3-N1** | 不阻断 | Task 5 `Files:` 漏列已在 Step 4 / `git add` 中的 `knowledge-storage.spec.ts`，且 L472 重复提及已在 Task 1 接线的 `setRemovalHook`。 | **CLOSED**（Task 5 L472 去重、L489 补列） |
| **R3-N2** | 不阻断 | Task 8 L752 预览回落 `excerpt` 列表漏了 Task 5 锁定的 `knowledge.wikiFile` 稳定错误码 `file-missing`。 | **CLOSED**（Task 8 L752 补齐） |

### 9.3 全任务 `Files:` vs `git add` 一致性与准入边界

- **文件清单一致性**：独立复审逐项核对 Tasks 0–9 全部 `Files:` 与 `git add` 清单——Task 0（8/8）、Task 1（10/10）、Task 2（6/6）、Task 3（14/14）、Task 4（11/11）、Task 5（25/25）、Task 6（4/4）、Task 7（5/5）、Task 8（6/6）、Task 9（3/3）——**全部 100% 精确一致**，0 遗漏、0 错配；终审注记的两处细微措辞（L9 顶层摘要与 L407 `opts.followupId`，对照 `agent-invoke.ts:117` 实码）亦已同步收敛。
- **`GO` 边界声明**：本 `GO` 仅代表 **M1-3 实施计划达到可开工质量基准**，不替代实施后验收。实际编码仍须严格按 Task 0→9 顺序执行 TDD、在 Task 0 / Task 5 同步回填规格文档与 `AGENTS.md`、在 Task 9 跑通完整 `corepack yarn check`（不得并发另一条含 `verify:aa` 的门禁），并在 macOS 与 Windows 打包实机上完成 Task 9 Step 5 全部验收项（含 R-4 休眠唤醒时序采集与 `knowledge.reveal` 实测）后，方可宣告 M1 交付完成。

---

## 10. Grok 审核（`ITERATE`，2026-11-28）

- **审核者**：Grok（本会话主审；三路只读子代理分轨，主审对照源码复核后定级）。
- **审阅目标**：[`2026-11-25-knowledge-base-m1-3-session-mount-ui-citations.md`](./2026-11-25-knowledge-base-m1-3-session-mount-ui-citations.md)（§9 终稿，849 行，Task 0–9）。对照规格 [`2026-11-24-knowledge-base-design.md`](../specs/2026-11-24-knowledge-base-design.md) v2.5（§8.3、§9、§11、§12、§13 D9/D14）与当前源码。未读本稿 §§1–9 的结论作为依据，避免沿用 §9 的 `GO`。
- **方法**：按 `superpowers:requesting-code-review` 派三路只读复核——Track A（Task 0–2 冻结、清债、claimed）、Track B（Task 3–4 检索工具与五类血缘）、Track C（Task 5–9 路由、Wiki 渲染、维护页、引用预览、门禁）。主审对升为阻断或同轮应补的条目重读上游与宿主源码后定级。未改实现、测试或计划正文。§§1–9 原文保持不动。
- **Grok 判定**：**`ITERATE`（0 阻断 / 5 同轮应补 `G4-I1`～`G4-I5` / 2 不阻断 `G4-N1`～`G4-N2`）。** 未达到可实施质量基准。5 条同轮应补写入计划之前不按 Task 0→9 开工。总体架构不用推翻。

### 10.1 已复核、可保留

1. **Task 0–2 可按现稿实现。** D-2 净体积在 `measureWikiTotalBytes` 提前返回时不会误放行：提前返回值严格大于 `totalLimit + reclaimedBytes`。`user-stop` 闩、单次 `followupId`、整理槽与子会话的 claimed 早退，和规格 §9.1、§11.1 第 7–8 项以及 `AGENTS.md` 的 M-1 / D-1 / D-3 门禁对齐。
2. **血缘主路径成立。** 空冻结集不挂 `kb_*`；`applyKind` 改为每次动态判定；`session/disposed` 扩展 `Context.on` 并带 `{ global: true }`；提示词 `order: 90` 是有限 context 序号，不与整理槽 context `40`（`organizer.ts` 约 L652）或思考段落的 section `40` 冲突。`window` 只按半径 `[0, 5]` 定义一次。当前 spawn 沿用 `spec.childId`（`deepseek-harness/packages/subagent/subagent/src/manager.ts:385`），预挂在预留 id 上的 Step 1 主路径成立。换 id 路径见 `G4-I1`。
3. **路由与安全边界有任务认领。** 16 条 M1 路由、非阻塞 `knowledge.organize`、`realpath` 通过后才 `showItemInFolder`、Wiki 的 `inlineCode` HTTP 外链 / `mailto:` / Windows 盘符拒绝，都有落点。M2 的 `retrySkipped`、`testEmbedding` 和设置页增强表单没有混入。

### 10.2 同轮应补（G4-I — 写入计划前不开工）

#### G4-I1【换 child id 的重键晚于 Step 1 提示词组装】

- **位置**：计划 Task 4 约 L404–L405（`dispatch()` 与 `dispatchTeamMember()` 在 `startActivation` 返回后重键）。
- **源码**：`deepseek-harness/packages/subagent/subagent/src/manager.ts:956` 在 `materialize` 末尾发 `subagent/start`，返回后才 `submitAdmitted` → `followup`。`deepseek-harness/packages/core/agent-loop/src/agent.ts:163-165, 318` 的 `followup` 同步进入 `preStep`。`deepseek-harness/packages/core/system-prompt/src/index.ts:641-673` 在 `assemble()` 第一次 `await` 之前执行 `text` 回调并收集工具表。
- **问题**：规格 §9.2 要求 provider 换 id 后，该实际 id 的 Step 1 提示词、工具和引用 `clientMessageId` 仍是本回合快照。计划把重键放在 `await startActivation` 之后，此时 Step 1 已经读过预留 id。spawn 主路径因 id 不变而不受影响；计划自己写了「provider 换成另一个 id」，这条路径的 Step 1 是错的。计划测试第 4 条只要求事后刷新 restrict 并清掉预留 id 的附件，盖不住这次组装。
- **修法**：在 `subagent/start` 监听里、`consumePendingSpawn` 之前，用已经发布的包请求或 legacy 请求上的预留 id，把同一 `ChildTurnKnowledge` 对象重键到 `info.id`，搬走 `KB_QUERY_TOOLS` 并 `refreshAgentRestrict(info.id)`。`startActivation` 返回后的代码只做幂等补挂。测试改为断言新 id 的 Step 1 提示词和 `kb_search` 引用使用本次 `followupId`。

#### G4-I2【可选 `followupId` / `turnKnowledge` 不能直接透传】

- **位置**：计划约 L381、L404。`dispatchAt`、`AgentPackageRuntimeFace.dispatch`、`AgentPackageDispatchInput` 接收可选字段并「透传」。
- **源码**：`dsh-plugin-huaanwork/tsconfig.json` 开启 `exactOptionalPropertyTypes`。`dsh-plugin-huaanwork/src/huaanwork-host/agent-invoke.ts:142` 现有 `clientMessageId` 能编译，是因为 `opts.clientMessageId === undefined ? {} : { clientMessageId: opts.clientMessageId }`。
- **问题**：写成 `followupId: opts.followupId` 时，`string | undefined` 不能赋给可选属性，Task 4 Step 4 的 `tsc` 失败。这不是运行时 fail-open：同文件已有正确写法，所以从血缘复核提出的阻断降为本条同轮应补。空冻结集也是一个确定对象，不能因为字段可选就省掉。
- **修法**：在 `packageRuntime.dispatch` 和 legacy 转发处沿用上述条件展开。`sessions.ts` 调用 `dispatchAt` 时传递确定的 `followupId` 字符串和确定的 `FrozenTurnKnowledge`（`kbIds` 为空也要传对象）。

#### G4-I3【整理返回后立刻停止，后台任务可能清掉新闩并开批】

- **位置**：计划 Task 5 约 L495；Task 0 约 L110。
- **源码**：`organizer.ts` 的 `triggerManual` 会等到 `scheduleEvaluate` 的批次 `lifecycle`；`api.ts` 普通超时 180 秒，`LONG_RUNNING_METHODS` 目前只有 `session.send` / `session.resume`。当前组织器还没有 `user-stop` 闩，闩是 Task 0 要加的。
- **问题**：Task 5 把清闩放在 HTTP 同步段，等待、复核、重置和评估放到后台，这能避开 180 秒超时。Task 0 又规定一进入 `triggerManual` 就清闩，第二次复核只查维护、删除和 recovery，不查这道闩。后台若再次进入 `triggerManual`，会清掉 `organizeCancel` 刚刚挂上的闩并开出新批次。按库串行若把取消排在仍停在 `waitForKbSlotIdle` 的任务后面，停止还会一直等到等待结束。计划里的测试只覆盖「取消之后 `releaseSlot` 不再自动重启」。
- **修法**：每次 `knowledge.organize` 在同步清闩时取一个代际。`organizeCancel` 增加代际并挂闩，且不得排进那条后台队列。`waitForKbSlotIdle` 之后，代际已变或闩已挂上就中止：不再清这道新闩，也不再手动 `scheduleEvaluate`。补测试：organize 已返回、该后台任务尚未 `agents.create` 时取消，不得开出新批次。

#### G4-I4【事件筛选线缆值未写入计划】

- **位置**：计划 Task 5 事件行约 L521；Task 7 四枚胶囊约 L680。
- **源码**：`dsh-plugin-huaanwork/src/huaanwork-host/knowledge/events.ts:36` 的 `KnowledgeEventFilter` 为 `'all' | 'alerts' | 'organize' | 'sync'`，`host.getEvents` 已经接收它。
- **问题**：界面只写了「全部 / 告警与错误 / AI 整理 / 文件同步」。路由的可选 `filter` 没有枚举。实现时可以另造 `errors`、`ai`、`files` 或把中文标签当作 query，`matchesEventFilter` 会一条都匹配不到。
- **修法**：Task 5 与 Task 7 写明 全部→`all`、告警与错误→`alerts`、AI 整理→`organize`、文件同步→`sync`，原样传给 `getEvents`。点一个胶囊时断言发出的就是这些字符串。

#### G4-I5【引用预览成功路径与平台文案判断没有锁住】

- **位置**：计划 Task 8 约 L752；Task 7 约 L670、L675、L679；Task 6 的 `indexPhaseLabel` / `organizePhaseLabel`。
- **规格**：§9.4 要求成功预览展示原文、相邻切片、`stale`、`sourceUnavailable`、`searchMode` 和定位按钮；`version-mismatch` 仍提供定位当前文件；Wiki「查看最新知识视图」再请求一次不带 `expectedSha256` 的 `knowledge.wikiFile`。文档页要有提取模式、整理状态、单文件跳过原因；卡片第二行要有「自动整理开/关」；索引异常文案含「监听异常（已降级为定时同步）」。
- **问题**：Task 8 把失败回落和按钮标题写清楚了，Step 1 只测摘录回落，成功渲染可以缺席。定位必须调用 `knowledge.reveal({ kbId, docId })`，不能用 `id`。平台判断会测绿、做假：计划让渲染进程用 `navigator.userAgent` 区分 `darwin` / `win32`，测试直接传入 `platform`。Electron 的 UA 是 `Macintosh` / `Mac OS X` 和 `Windows`，不含 `darwin` 或 `win32`；按这两个结果标签搜索时，两个桌面都会落到 `other`，访达和资源管理器的按钮文案都会错。`preload.ts` 没有把 `process.platform` 交给页面，`status.get` 只返回 `{ ready: true }`，所以这条纯函数必须自己认 UA。
- **修法**：Task 8 写明 `status: 'ok'` 渲染 `chunks`（目标片及相邻片）以及 `stale` / `sourceUnavailable` / `searchMode`；定位走 `knowledge.reveal({ kbId, docId })`；Wiki 切换按钮再次调用 `knowledge.wikiFile` 且不带 `expectedSha256`，并渲染那次正文。平台纯函数：`Macintosh|Mac OS X` → `darwin`，`Windows` → `win32`，其余 → `other`，并用这两段 UA 做单测。Task 7 补上提取模式、整理状态、单文件跳过原因、卡片第二行「自动整理开/关」，以及「监听异常（已降级为定时同步）」。

### 10.3 不阻断

- **G4-N1（路由方法全表不只是长度断言）**：`routes.spec.ts` 的 `ALL_METHODS` 与 `implemented` 集合、`api.spec.ts` 的手写期望表都是完整方法名单。计划只点了两处 `toHaveLength(92)`，并把 `api.spec.ts` 说成长度测试。Task 5 Step 4 会跑 `routes.spec.ts` 和 `api.spec.ts`，只改数字 `92` 仍会红，不必先改计划。
- **G4-N2（Task 9 排除断言已存在）**：计划约 L807 说 checkpoint 与诊断导出还缺排除回归。`profile-checkpoint.ts` 的白名单本来就不含这四类路径，`knowledge-events.spec.ts` 已有对应断言。`corepack yarn check` 会跑到该文件。Task 9 这句话是过时的，实现时不要再加一套重复断言。

### 10.4 当时的准入

以上 `G4-I1`～`G4-I5` 是 Grok 首轮复核的记录。当时要求先写入计划再开工。Gemini 4 修订后的结论见 §10.5，当前准入以 §10.5 为准。

### 10.5 Grok 复审 Gemini 4 修订稿（`GO`，2026-11-28）

- **审核者**：Grok。
- **审阅目标**：Gemini 4 按 §10 改定后的 [`2026-11-25-knowledge-base-m1-3-session-mount-ui-citations.md`](./2026-11-25-knowledge-base-m1-3-session-mount-ui-citations.md)。只核对 `G4-I1`～`G4-I5`、`G4-N1`～`G4-N2` 是否写入，以及修订有没有打开新的开工缺口。对照当前 `skills.ts` 的 `startActivation` 包装、`agent-invoke.ts` 的 legacy spec，以及 `manager.ts` 的 `subagent/start` → `followup` 顺序。
- **复审判定**：**`GO`（0 未关阻断 / 0 未关同轮应补）。** 可按 Task 0→9 开工。

| 编号 | 状态 | 修订落点 |
| :--- | :---: | :--- |
| **G4-I1** | **CLOSED** | Task 4 约 L407：`startActivation` 包装新增 ALS `startReservedChildId`，在 `hostManaged` 且 `spec.childId` 非空时绑定，嵌套派发显式覆盖为 `undefined`。`subagent/start` 在 `consumePendingSpawn` 之前，把同一 `ChildTurnKnowledge` 从预留 id 重键到 `info.id`，非空才搬 `KB_QUERY_TOOLS` 并 `refreshAgentRestrict`。返回后的重键只做幂等补挂。测试第 4 条要求新 id 的 Step 1 提示词、`kb_search` 与引用 `followupId` 在组装时已经命中。legacy 的 activation spec 已有 `childId`（`agent-invoke.ts:373`），不依赖没有 `childId` 字段的 `LegacyAgentRequest`。这与现有 `startParent` ALS 在同一监听里可读的方式相同。 |
| **G4-I2** | **CLOSED** | Task 4 约 L405、L409：`sessions.ts` 始终传入确定的 `followupId` 与 `turnKnowledge`（空集也传 `{ kbIds: [], kbs: [] }`）。`dispatchAt` 向包与 legacy 转发时使用 `agent-invoke.ts:142` 的条件展开。 |
| **G4-I3** | **CLOSED** | Task 0 约 L110–L111、L118 与 Task 5 约 L500、L559。`cancelForKb` 在 `inFlight === undefined` 早退之前递增代际；`user-stop` 同时挂闩，且不进手动后台队列。HTTP 同步清闩并取代际后立即返回。后台只做等待、复核、重置和评估，绝不再清闩；代际变了或新闩已挂上就中止，不调 `scheduleEvaluate`。`resetOrganizeFailures` 前后各复核一次。测试覆盖「已返回、尚未 `agents.create` 时取消，不得开出新批次」。 |
| **G4-I4** | **CLOSED** | Task 5 约 L526、L559 与 Task 7 约 L686、L692。线缆值锁定为 `'all' \| 'alerts' \| 'organize' \| 'sync'`，与 `events.ts:36` 一致；未知 `filter` 返回 400。四枚胶囊原样传递这四个字符串，并有点击断言。 |
| **G4-I5** | **CLOSED** | Task 6 约 L611–L612、L620：`detectDesktopPlatform` 认 `Macintosh\|Mac OS X` / `Windows`，禁止用 `darwin` / `win32` 字面量匹配 UA，并单测真实 Electron UA；`watch-failed` 文案为「监听异常（已降级为定时同步）」。Task 7 约 L676、L681、L685：卡片第二行「自动整理开 / 自动整理关」，文档行含提取模式、整理状态、单文件跳过或错误原因，定位调用 `knowledge.reveal({ kbId, docId })`。Task 8 约 L759–L764：`status: 'ok'` 渲染目标片与相邻片，并标出 `stale` / `sourceUnavailable` / `searchMode`；`version-mismatch` 回落摘录仍可定位；「查看最新知识视图」再次调用不带 `expectedSha256` 的 `knowledge.wikiFile`。 |
| **G4-N1** | **CLOSED** | Global Constraints 约 L27–L28 与 Task 5 约 L492 点名 `ALL_METHODS`、`implemented` 与 `EXPECTED_ROUTES`，不再只写长度断言。 |
| **G4-N2** | **CLOSED** | Task 9 约 L811：不再往 checkpoint / 诊断导出测试里重复加排除断言，组合命令改为跑已有的 `knowledge-events.spec.ts`。 |

修订里多写的两处是收紧，不是新缺口：

- 冻结集为空时仍写入空的 `ChildTurnKnowledge`，但不挂 `KB_QUERY_TOOLS`、不扩 `allow`。这样在父会话 `claimed` 尚未覆盖上一回合时，Step 1 不会读到旧库名。Task 4 测试第 2 条覆盖「清空后立刻 `@`」。
- 嵌套 `startActivation` 把 `startReservedChildId` 覆盖成 `undefined`，避免孙代的 `subagent/start` 把父级预留 id 上的条目重键走。

开工之后仍须按 Task 0→9 做 TDD，跑 `corepack yarn check`（不得并发另一条含 `verify:aa` 的门禁），并在 macOS 与 Windows 上完成真机清单（含 R-4 与 `knowledge.reveal`）。
