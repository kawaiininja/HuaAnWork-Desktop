# 知识库 M1-3（`feat/knowledge-base-m1-3-session-mount-ui-citations`）Code Review

> **二次复核提示（2026-11-28）：** §七记录了逐项校准、实际修复与最终验证。若 §三/§四的原始表述与 §七冲突，以 §七为准；原文保留用于审计评审判断如何被修正。

- **日期：** 2026-11-28
- **审阅目标：** 分支 `feat/knowledge-base-m1-3-session-mount-ui-citations`
  - 共同基线（`master` / merge-base）：`a3d9dc67af2357c5b7ad60c8d3e5b486f8c3c9e7`（PR #34，M1-2 合并点）
  - 评审 `HEAD`：`6bd6ada3a5d1d7d53a1941c619443abfc065a399`
  - 范围：25 个提交、81 个文件，`18246 insertions(+), 216 deletions(-)`
  - 上游子模块 `deepseek-harness/`：本范围无修改
  - 分支状态：未推送到 `origin`，无对应 PR，因此本轮无 PR CI 证据
- **对照依据：**
  - 设计规格：[2026-11-24-knowledge-base-design.md](../specs/2026-11-24-knowledge-base-design.md)（v2.5 §§5.3、6.4、7.1–7.2、8.1–8.3、9.1–9.4、10、11.1–11.2、13 D6/D8/D9/D10/D11/D12/D13/D14/D15/D18）
  - 实施计划：[2026-11-25-knowledge-base-m1-3-session-mount-ui-citations.md](./2026-11-25-knowledge-base-m1-3-session-mount-ui-citations.md)（Global Constraints、本轮锁定的口径 1–6、共享类型、Task 0–9）
  - 计划评审：[2026-11-27-knowledge-base-m1-3-plan-review.md](./2026-11-27-knowledge-base-m1-3-plan-review.md)（B-1…B-10、R2-*、R3-*、G4-* 裁定已写入计划）
- **评审方式：** 按 `superpowers:requesting-code-review` 派发 5 个独立 `general-purpose` reviewer，按互不重叠的范围分域只读审查：
  - A 域：Task 0 清债 + Task 1 挂载/引用落盘 + 页数落列 + 存储协议 + 清理汇合
  - B 域：Task 2 逐发送冻结/排队/claimed 四分支 + Task 4 五类子代理血缘/动态白名单/提示词/策略
  - C 域：Task 3 四条检索工具/半径/引用推送 + Task 5 宿主接线/16 路由/非阻塞整理/原生定位
  - D 域：Task 6 `WikiMarkdownView` 与前端纯逻辑 + Task 7 三标签维护页 + Task 8 对话挂载/引用芯片/右侧预览
  - E 域：Task 9 无头组合测试有效性 + 规格覆盖归属 + 交付证据与文档一致性
  - 每位 reviewer 均被要求对每条结论先自我反证再落报告；主会话在落档前对全部 Important 项与部分 Minor 项再次读码复核，并在下文标注校准结果。
- **范围外：** 真机/GUI 走查与打包应用观察（规格 §11.2、计划 Task 9 Step 4）仍 PENDING；未跟踪文件 `2026-11-25-knowledge-base-m2-0-legacy-office-spike.md` 不属于本次评审。

---

## 一、落档校准与证据边界

### 1.1 本轮实际执行的命令与退出码

本地 macOS（darwin arm64，Node v22.23.2，Corepack 0.36.0），日志落盘 `/tmp/m1-3-review-6bd6ada3/`：

| 命令 | 结果 | 退出码 |
| :--- | :--- | :--- |
| `corepack yarn workspace dsh-plugin-huaanwork typecheck`（5 个 tsc 工程） | 通过 | 0 |
| `corepack yarn workspace dsh-plugin-huaanwork test` | 353 文件通过 / 4 跳过；5241 用例通过 / 15 跳过 | 0 |
| `corepack yarn workspace @huaanwork/policy test` | 70 用例：68 通过 / 0 失败 / 2 跳过 | 0 |
| `corepack yarn check:whitespace` | 通过 | 0 |
| `corepack yarn check:bilingual-docs` | 通过 | 0 |
| `corepack yarn check:architecture` | 通过 | 0 |

跳过项均为既有的平台条件跳过（Windows 专属等），非本轮新增。

### 1.2 本轮未执行的门禁腿

**本轮不是完整 `corepack yarn check` 的替代证据。** 未跑：`build`（会改写图标/产物）、`verify:closure`、`verify:bundled`、`verify:cli`、`verify:loader`、`verify:profile`、`verify:host`、`verify:expert-team`、`verify:aa`、`verify:licenses`、`verify:operations`，以及 `market-server` / `update-server` / 其余 workspace 的 `check`。原因是这些腿需要构建产物或 AA 运行时，且 `AGENTS.md` 明确禁止并发运行含 AA 的门禁。

计划 Task 9 Step 2 要求的「`corepack yarn check` 全项退出码 0」**目前无任何落盘证据**：25 个提交的 message 无门禁记录，分支 docs diff 无验证记录段落。对照 M1-2 评审 §4.2 有完整表格（含「首次用管道无法证明退出码、改重定向显式记录 `GATE_EXIT=$?` 重跑」的方法学说明），本轮缺失该体裁，本文档 §1.1 只补上了只读腿。

**计划评审的 `GO` 只覆盖计划准入，不得当作实施门禁证据。** 计划评审 L12/L14/L354 三次重申实施后仍须跑门禁与真机。

### 1.3 记账惯例

计划文件 49 个 `- [ ]` 全部未勾选。核对同系列：M1-1 计划 36 未勾 / 0 已勾，M1-2 计划 30 未勾 / 0 已勾，m2-0 计划 6 未勾 / 0 已勾。**属仓库一致的记账惯例，不作为本轮缺陷**；但它与 I-2 叠加后，使「哪些步骤真跑过」在本轮之前完全无书面痕迹。

---

## 二、已经对齐的部分

### 2.1 A 域：Task 0 清债与 Task 1 持久化

- **M-1 / D-1 同步段顺序正确**：`organizer.ts:1042-1059` 的 `cancelForKb` 在 `if (inFlight === undefined) return`（L1054）**之前**同步 `bumpManualRequestGen`（L1046）并在 `reason === 'user-stop'` 时挂闩（L1050），早于任何 `releaseSlot` 触发的重评估；抢占/维护/退场只递增代际不挂闩。`triggerManual`（L944-976）与 `runManualBackground`（L1010-1035）逐字同序：同步 assert → 清闩取代际 → `await waitForKbSlotIdle` → 复核（代际+闩+assert）→ `await resetOrganizeFailures` → **再复核** → `clearZeroProgress` → 评估；后台版多一道评估前复核（L1033，属收紧）。失败中止路径不重置计数、不清新闩。`manualPendingByKb`（L912）挡住释放链抢跑。
- **D-2 净体积判定无误放行**：`org-tools.ts:259,281-294` 去重在 `planTombstoneClear` 之前；早退上限 `totalLimit + reclaimedBytes`；判定 `wikiTotalBytes - reclaimedBytes > totalLimit`。截断只可能发生在 `total > totalLimit + reclaimed` 时，此时 `truncated - reclaimed > totalLimit` 恒成立，故早退只会误拒不会误放。`planTombstoneClear` 用 `lstat` 拒符号链接、ENOENT 不计抵扣、非 ENOENT 失败 fail-closed。四条回归（`knowledge-org-tools.spec.ts:601-666`）带判别算术注释。
- **D-3 通知精确**：`host.ts:709,807,815` 的 `autoOrganizeEnabled = !was && next.autoOrganize` 在成功提交后计算，`updateSucceeded && (rebindSucceeded || autoOrganizeEnabled)` 单次通知，覆盖无重绑与 `watchPaused=true`，失败路径静默，重绑原有通知保留且不双发。`listOrganizeCandidates`（L1022-1032）不跳过暂停库。
- **session-store 字节裁剪精确且收敛**：`session-store.ts:356-372` 的 `bytes = 2 + Σ字节 + (n-1)` 与紧凑数组序列化逐字一致，循环 shift 最旧、空表时 `bytes=2` 终止，无死循环；去重命中移队尾（L478-479）；去重键与规格 §9.1 逐字一致（L340-345）；`writeFileAtomic` 两处均传 `{mode:0o600,dirMode:0o700}`（L226-229/L481）；`readable=false` 守卫（L267/L474）杜绝把读不到的旧表当空表截断。
- **反复活与稳定 id 重建兼顾**：`session-store.ts:504,466,239-248` 删除同步登记墓碑早于入队，迟到追加见墓碑跳过；显式 remount 退墓碑，覆盖 `fresh:false` 默认会话同 id 重建。
- **`releaseSessionRuntime` 同步且全路径**：`sessions.ts:995-1060` 同步清挂载/pending/frozen/`KB_QUERY_TOOLS`，后代递归带环保护（L943-955），`childTurnKnowledge` 按 `rootSessionId` + 键双条件清（L1050-1055，覆盖深度 2 孙代）；`postSessionKnowledgeCleanup`（L1346-1357）catch 同步抛错并消费 rejection，缺 cleaner 时 no-op。7 条汇合路径均接通（`routes.ts:238-241` 的 `releaseAndDiscardSession` 接 project/task/automation.remove/deleteRun/pruneSessions，`sessions.ts:1090` 接 session.remove，启动 `pruneOrphanSessionKnowledge` 接 session-sweep）。
- **页数迁移幂等不重建 FTS**：`storage-db.ts:549-563` 按 `PRAGMA table_info` 逐列补、`user_version` 1→2，半迁移可重入；`writeDocument` UPDATE/INSERT 两路均写页数列，常规对账（`sync-engine.ts:835-836`）与重建（L1721-1722）都透传，暂存库新建即 v2。测试用 DROP COLUMN + 回退版本真实还原 v1 形状（`knowledge-storage.spec.ts:140-176`）。
- **holder 完整**：`holders.ts:99-109,149-152,240-245` 四个新 holder 均登记 `HUAANWORK_CONTEXT_PROPS` 并 `new Map()`，护栏侧可选链降级保持。

### 2.2 B 域：冻结、排队与五类血缘

- **一次解析贯穿全链**：`sessions.ts:256` 的 `followupId = admission?.clientMessageId ?? resolveFollowupClientMessageId(params)`，`sessionSend:1706` 只解析一次并经 `QueueItem` / `AgentTurnAdmission` 透传；`startQueuedItem:1453-1476` 出队不二次生成 UUID。全仓仅两处调用解析器，后者恒被 admission 短路；自动化路径顶层带 runId，也不产生第二个 UUID。`knowledge-turn-freeze.spec.ts:451-472` 钉住「pending 键 = followup id = dispatchAt 收到的 id」。
- **预写时序与精确回滚**：`sessions.ts:559-587` 在 `await dispatchAt`（:612）之前写 `huaanworkPendingTurnKb`，回滚闭包按 `bySession.get(followupId) !== snapshot` 引用全等守卫（:573），键被替换时不动；`sampleFrozenTurnKnowledge` / `filterLiveFrozenKnowledge` 每次返回新对象（`claimed-hook.ts:75-115`）保证所有权身份独立。
- **claimed 四分支齐全且语义正确**：`claimed-hook.ts:196-224` 整理槽/子会话先早退，`undefined` / `goal` 不动、`invalid` fail-closed（清 pending + 置空 + 摘工具 + refresh，**不** cancel）、`user` 消费快照并与存活库求交、无快照才回落会话表；`catch` 仅在钩子自身异常时 `agent.cancel({kind:'hook',...})`（测试 :675-686 用 getter 抛错验证）。
- **写回版本门**：`rememberSessionKnowledgeMount`（`sessions.ts:1567-1605`）同时要求 `followupAccepted` 之后、`explicitKbIds`、非空挂载、版本相等、存活交集非空；删库钩子对空挂载条目也单调 bump 版本（`index.ts:404-413`）。`47e53fea94` 是真判别力修复：旧用例先被非空挂载守卫挡住、删掉版本比较仍全绿，新用例改为排队期间清空挂载。
- **五类血缘 allow 组合正确**：legacy 运行时 allow 并集不写回目录（`agent-invoke.ts:459-462`）；两条 legacy 包装门控 `allow ∩ KB_QUERY_TOOLS` 且冻结集非空（`skills.ts:769-786,1139-1154`）；孙代同引用复制在 `consumePendingSpawn` 之前（`skills.ts:658-673`）；系统技能三道门禁统一走动态 `wantedToolsForSession`（`skills.ts:231-243,386,410-414,495`）；`dispatchTeamMember` 读**已冻结**的 `huaanworkFrozenTurnKb.get(sessionId)`（`agent-package/host.ts:1322`）而非可变会话表。
- **空冻结集不变量**：`dispatch()` / legacy 空集也写空 `ChildTurnKnowledge` 但不挂工具、不扩 allow（`agent-package/host.ts:1162-1169`、`agent-invoke.ts:293-298`），下游 `resolveMountedKnowledgeContext` 命中空条目直接返回空（`mounted-context.ts:59-60`），执行侧再 throw `knowledge-query-not-mounted`（`query-tools.ts:158`）双重 fail-closed。
- **提示词插件签名完整**：`knowledge-prompt.ts:108-117` 的 `name/order:90/required:true/interpolate:false` + 回调 text，纯读 holder、无 docCount、整理槽返回 `''`、`{{季度}}` 字面量；`sessionChainOf` 带 visited 防环 + 深度上限 8（`child-sessions.ts:49-71`）。
- **策略显式分支**：`decide.ts:156-164` 与 `policy.ts:53` 挂载即 allow、未挂载 deny、永不 ask；`AGENT_PACKAGE_CHILD_TOOLS` 仍 3 项（测试 :718 钉住）。
- **已延后债务未被扩大**：`dispatchTeamMember` 与普通 `dispatch()` 的知识库增量已互相对齐——两者均按对象引用同一性清理 `childTurnKnowledge`（`agent-package/host.ts:885-901,1498-1514`）、`releaseChildBindings` 的 detach 名单对称并入 `KB_QUERY_TOOLS`（:874-877,1484-1490）、换 id 幂等重键安全网同形（:1259-1273,1809-1823）。约 250 行取消/清理 machinery 重复仍属 `AGENTS.md` 已登记债务，本轮未扩大。

### 2.3 C 域：检索工具、路由与非阻塞整理

- **半径语义四处统一且无残留**：`storage-db.ts:76-83`（`CHUNK_WINDOW_DEFAULT=1` / `MAX=5` / `MAX_CHUNKS=11`）、`storage-db.ts:1042-1056`（`start=max(0,target-radius)`、`limit=target+radius-start+1`）、`host.ts:58`、`query-tools.ts:51-52,432`。全仓无 `floor(window/2)` / 默认 3 残留；`knowledge-storage.spec.ts` 新增缺省/0/5/99 钳制/负 window/NaN ordinal/文首短窗/ordinal=20 仍 chunk-missing 专测。
- **Wiki 路径安全链严谨**：`wiki-read.ts:69-81` 词法拒绝 NUL/绝对/盘符/UNC/空段/`.`/`..`；`:144-163` 逐段 `lstat` 拒绝**任何**符号链接（含目录段与 Windows junction，比 §5.3 的 realpath 包含性更严）；`wikiSha256` 为字节 SHA-256（`:175`）；`MAX_WIKI_FILE_BYTES=256*1024`（`types.ts:18`）超限拒读。`%2e%2e` 不解码故为字面段 → file-missing，无穿越。
- **`knowledge.reveal` 归属校验完整**：`knowledge-routes.ts:157-192` 先 `getRecord` + 注册集校验（删除中按 kb-removed），`docId → getDoc → relPath`，词法拒 `isAbsolute` / `..`，`realpath(sourceDir)` + `realpath(target)` + `isInsideDir` 前缀边界（`:149-151` 正确处理 `/a/source` vs `/a/source-evil`），`stat.isFile()`，通过后才 `revealInFolder`。`electron-runtime.ts:965` 只 `shell.showItemInFolder`，绝不 `openPath`。符号链接越界测试（`knowledge-routes.spec.ts:800-819`）钉住拒绝且未触达原生能力。
- **非阻塞整理与取消竞态闭环**：`organizer.ts:983-1008` 的 `requestManual` 同步 assert + 清闩 + 取代际 + 登记 manualPending，按库串行队列；`runManualBackground:1010-1035` 等待/重置前后三次复核；`cancelForKb:1042-1059` 不排手动队列。路由 `knowledge-routes.ts:317-319` 挂 `.catch(logger)`。测试（`knowledge-routes.spec.ts:611-671`）在 agent 仍在运行（`idle.settled === false`）时观察到返回。
- **16 路由契约 5 处全同步**：`routes.spec.ts`（ALL_METHODS + implemented + 两处长度）、`api.spec.ts`（EXPECTED_ROUTES + 长度）、`route-contract.spec.ts`（双向严格相等 + 可选键白名单）、`knowledge-organizer.spec.ts:1469`、`market-routes.spec.ts`（改为断言长度不变）均 92→108；无 M2 `retrySkipped` / `testEmbedding` 混入；`api.ts:12-18` 的 LONG_RUNNING 仅含 rebuild/sync/update。
- **`quarantined-errors` 仅覆写 `watching`**：`host.ts:419-435` 要求 `basePhase === 'watching' && failedOrganizeDocs > 0`；测试（`knowledge-routes.spec.ts:1017-1052`）钉住 source-unavailable / watch-paused 不被覆写。

### 2.4 D 域：前端

- **链接解析基准正确落地 `b476a306aa`**：`logic/knowledgeLogic.ts:393-394` 用 `pathPart.startsWith("./") || split("/").includes("..")` 区分基准——纯相对（`docs/x.md`、`topics/y.md`、`INDEX.md`）按 wiki 根，`./` / 含 `..` 按当前文件目录。纯计算验算确认 `../a.md` 从根被拒、`a/../b.md` 净零穿越正确、`%2e%2e` 解码后越界被拒。
- **三层 Markdown 安全分工清晰且各自 load-bearing**：`sanitizeWikiMarkdown`（`knowledgeLogic.ts:282-330`）在 mdast 上把外链/`mailto:`/行内代码 URL 压成不可导航文本——这是必需的，因为上游 `render.tsx:548-569` 在缺 `openExternalLink` 时保留原生 `<a target=_blank>`、`:310` 把行内代码 HTTP URL 转 `<a>`、`:53-68` 放行 `mailto:`；`resolveWikiInternalPath` 在 `openFile`（`WikiMarkdownView.tsx:55-62`）做越界/盘符/绝对路径终检；上游 `render.tsx:333-335` 把原始 HTML 渲染为字面文本。`JaVaScRiPt:`、`%6aavascript:`、`//`、`file:`、`data:`、`C:/`、控制字符均经纯计算验证被拦。
- **引用预览序号守卫 + 真实竞态测试**：`App.tsx:7127` 切片读取带 `seqRef`，`knowledge-chat-citations.spec.tsx:525-558` 用两个 deferred 真实驱动「切换引用后迟到旧应答被丢弃」，断言新正文在、旧正文不在。
- **文档分页真正越过 200 上限**：`KnowledgeBaseView.tsx:496-524` offset 分页 + `docs.length < docsTotal` 加载更多；`KnowledgeBaseView.spec.tsx:389-417` 用 450 行真实驱动三页追加，`:454-497` 钉住迟到翻页页被丢弃。
- **挂载落点以「标签已有对话」为准**：`knowledgeMountAction` 用 `chatTabHasConversation`（`sessionChannel.ts:97` 检查 user/assistant 条目）而非「有 sessionId」，精确对齐计划 L747；`restoreQueuedKbPick` 与 `restoreQueuedModelPick` 同款守卫。
- **样式产物同步**：纯计算比对确认 `styles.generated.ts` 与 `styles.css` 经 `JSON.stringify` 完全一致；`composer-bar` 加了 `flex-wrap: wrap`、`.kb-mount-chip{flex-shrink:0}`。
- **无 M2 控件泄漏**；`quarantined-errors` 前端只读 `kb.phase` 不自行覆写。

### 2.5 E 域：组合测试底座

- **E2E 底座是真的**：`knowledge-m1-e2e.spec.ts:368` 用真实 `createKnowledgeStorageClient()`（真实 Storage Worker + `node:sqlite` + FTS5），`:862` 用真实 `createExtractionPool()`，`:361-364` 写入真实中文 CID PDF / OOXML / Markdown 夹具，`:142` 临时目录先取 `realpath`。**全文 0 个 `vi.mock`**，只有 2 个 `vi.spyOn`，且两个 spy 都保留判别力（`:943-957` 的 `searchFts` 闸门制造真实在途删库窗口；`:865-870` 只替换提取失败分支）。
- **写库阶段崩溃是真崩溃**：`:899-927` 传的 `afterCommitBeforeReopenForTest` 只是存在性标记，真实破坏发生在 Worker 内（`storage-worker.ts:153-156` 把已提交主库写成损坏字节）。
- **合并帧断言是精确计数**：`:1004` / `:1020` 断言增量恰为 1，等待 350 ms 对 `host.ts:68` 的 `CHANGED_COALESCE_MS = 200`；`:1027-1030` 逐帧断言不带 `sessionId`。
- **D-3 用例排除替代解释**：夹具 `:375` 把 `reconcileIntervalMs` 设为 600 s，`:1197-1220` 在 `watchPaused=true` 下翻 `autoOrganize`，唯一可能触发排期的只有 `notifyOrganizerPending`。
- **§11.1(11) 的声称核实成立**：`knowledge-events.spec.ts:95-143` 确实同时断言 `createDesktopProfileCheckpoint`（`:119-128`，含 `session-knowledge.json` 与 `session-citations/`）与 `exportDesktopDiagnostics`（`:138-141`，正则覆盖全部 4 类路径）。计划 L811「不再重复增加同类断言」是正确裁定。
- **测试基础设施变更对称且无副作用**：`vitest.config.ts:12` 与 `tsconfig.tests.client.json:21` 同步加 `*.spec.tsx`；BASE 处 `tests/` 下 0 个 `.spec.tsx`，故无既有文件被新纳入。3 个新 tsx 全部首行 `// @vitest-environment jsdom`，用真实 `createRoot` 渲染，`jsdom@29.1.1` 已声明且仓内有 10+ 同款先例。
- **七条删除汇合走真实路由 handler**：`knowledge-session-store.spec.ts:690-838` 逐条 `callRoute(...)` + `session-sweep`；`:556-607` 同步断言五项内存清理与「只投递一次删盘」；`:852-862` 用真实 `bootHuaanworkHost` 钉住启动水合与孤儿剪枝。

---

## 三、问题清单

### Critical（必须修复）

无。五个域均未发现使功能失效、数据丢失或安全 fail-open 的实现缺陷。

### Important（合并前修复或由 owner 显式豁免）

#### I-1 `user-stop` 抑制闩会被失败退避到期解除，「停止整理」在 1 分钟后自行失效

- **文件：** `dsh-plugin-huaanwork/src/huaanwork-host/knowledge/organizer.ts:335-346`（`observePendingSignature` 在 L345 清闩）、`:650-662`（peek 先 observe 后查闩）、`storage-db.ts:1206-1219`（peek 查询）
- **现象：** 闩的解除复用 `pendingSignature(peek)`，而该签名算在**经 `organize_retry_after <= now` 过滤、`ORDER BY updated_at ASC LIMIT 10`、80 KB 字节截断**的 peek 批上。可达链：① 某文档整理失败一次（attempts=1，retry_after=now+60s）→ 结算后释放链重评估，peek 排除该文档，记录签名 S1；② 用户此时点「停止整理」，`cancelForKb` 挂闩（inFlight 已空，早退）；③ 60 s 后周期对账的 `notifyPending`（`index.ts:378-382`）或任一用户回合排空的 `setReevaluateKbOrganize`（`index.ts:394-398`）触发 `scheduleEvaluate`，peek 重新纳入该文档 → 签名 S2 ≠ S1 → `observePendingSignature` 清闩 + `clearZeroProgress` → 自动开批。全程无新文档、无 sha 变化、无墓碑变化。
- **反向偏差：** 待整理 > 10 份时，第 11 份新文档因 `updated_at` 排序落在窗口外，签名不变，**真实新工作反而解不了闩**（抑制过强）。
- **为何重要：** 这恰是用户最想停止的场景（整理刚失败、用户点停止），停止却在退避到期后失效，违反 M-1 裁定的复位条件「抑制保持到权威待整理签名变化（**新文档、文档 sha、或墓碑集合变化**）或该库发起新一轮手动整理」。代码自身注释（`organizer.ts:331-333`、`:657-658`）也按三触发声明意图，实现未兑现。影响有界（最多到第 3 次失败进 `organize-failed`），但是用户可见控制失效。
- **主会话独立反证（落档前复核）：** 逐段读码确认了完整链条——`pendingSignature`（`organizer.ts:201-209`）只哈希 `batch.docs` 的 `(docId, sha256)` 与 `batch.tombstones`；`getPendingOrganizeBatch`（`storage-db.ts:1216-1219`）确实带 retry 过滤 + `LIMIT maxDocs` + 字节预算 break；墓碑查询（`:1238-1245`）无 LIMIT，故墓碑集合变化总能反映；`observePendingSignature` 在 `isEmptyBatch` 与闩检查**之前**无条件调用（`:650-662`）；`index.ts:378-398` 两条重评估入口均不要求「有新工作」。反驳尝试：(a) `runCandidate` 在查闩前无额外 retry 守卫；(b) M1-2 §6.4 的核心不变量「同一条排空链不得**立即**重新准入」确已修复且有测试，但本路径是 ≥1 分钟后的另一次评估，裁定的**复位条件**是独立一句；(c) `FakeOrganizerHost.currentBatch` 虽建模了 retry 过滤，但 M-1 用例全用无失败的新文档，签名恒稳，**没有任何用例覆盖「退避到期后闩仍在」**，故全绿不代表正确；(d) `AGENTS.md` 把 M-1 标为 Task 0 已闭环，这不是延后项而是闭环不完整。**反证不掉。**
- **严重度校准：** 定为 Important 而非 Critical——无数据损失、无安全 fail-open、影响被 3 次失败上限收敛。唯一可降级理由是 M1-2 §6.4 落地建议写「与纯墓碑退避同口径」，而该口径在 M1-2 §8.2 已承认「retry_after 落盘 → 签名变化 → 多跑 1 轮」的有界微残余；若 owner 把这句读成对闩同样豁免，可降为 Minor 并回填规格。**需 owner 裁定，见 §五。**
- **修复方向：** 抑制签名改用**完整权威待整理集合**（全部可整理未整理文档的 `(docId, sha256)`，不受 retry_after 过滤与批次截断影响）+ 墓碑集合，单独查询计算；使退避到期与批次换页不改变签名。补一条「失败退避到期后 `user-stop` 闩仍抑制、新文档才恢复」的判别测试，以及「待整理 > 10 份时第 11 份新文档解闩」的反向测试。
- **归属：** A 域报告 R-1，主会话复核确认。

#### I-2 `AGENTS.md` 债务行指向不存在的评审证据，「~60 项已接受次要问题」不可审计

- **文件：** `AGENTS.md:74`（本分支新增的 M1-3 residuals 行）
- **现象：** 该行写「~60 accepted minors (see the M1-3 plan's Tasks 0–9 review history)」。计划文件全文 853 行**没有任何 Tasks 0–9 评审历史段落**（`grep 评审|review|残差|accepted|minor` 只命中 L5/L14/L41 的计划评审引用与路由表 `accepted` 字段）；全仓 `Tasks 0–9` 仅出现在计划评审 L322/L353，那是**计划**评审的文件清单核对；分支 docs diff 只有计划(853) + 计划评审(438) + 规格(20)，**无 M1-3 code review 文档**，工作树也无未跟踪的评审记录。「~60」与计划评审实际条目数（B10 + I9 + N6 + R2 8 + R3 8 + G4 7 ≈ 48，且全部已在**计划阶段**闭环）对不上——数字来源与状态双重失真。
- **为何重要：** 债务台账是后续硬化波的唯一入口。指向空证据等于把约 60 项未知问题写成「已接受」，既无法逐条追踪，也无法判断哪些其实已修。这是本轮最严重的交付诚实性问题。
- **主会话独立反证：** 落档前自行 grep 计划全文与 `docs/superpowers/plans/` 目录，确认无该段落、无 M1-3 code review 文件。**反证不掉。**
- **修复方向：** 本文档即补上的评审记录。把 `AGENTS.md:74` 的「~60 accepted minors (see the M1-3 plan's Tasks 0–9 review history)」改为指向本文档 §三 的具体清单（0 Critical / 6 Important / 18 Minor），删掉无来源的「~60」。**本文档落盘后该项即可闭环，无需等下一轮。**
- **归属：** E 域报告 R-1，主会话复核确认。

#### I-3 生产 `index.ts` 的 M1-3 关键接线分支零测试穿过

- **文件：** `dsh-plugin-huaanwork/src/huaanwork-host/index.ts:223`（`ctx.on('agent/inbox/claimed', makeKnowledgeAttachmentClaimed(ctx), { global: true })`）、`:675`（`registerKnowledgeQueryTools(toolCtx)` 及其 holder 集）、`:214`（`narrowKnowledgeNativeCapability`）；`tests/huaanwork-host/knowledge-m1-e2e.spec.ts:509-547,614-635,689,704`
- **现象：** 计划 Task 9 Step 1 要求「在**真实 Cordis Host** 与 Storage/Extraction Worker 组合里验证」。E2E 的 Worker/SQLite/文件底座是真的，但**宿主接线是手搭的**：`:509-528` 手搭 `toolCtx`（`tools.register` 只写 Map）、`:533-547` 手搭只有 2 个 holder 的 `runtimeCtx` 并 `as RouteContext`、`:614-635` 手工写 `frozenTurnKb` / anchors / 附件。全文无 `session.send` / `sendToAgent` / `dispatch` / `dispatchAt`。因此：删掉 `index.ts:223` 的 `{ global: true }`，冻结钩子在真实进程里收不到事件、整套挂载冻结静默失效，而所有测试仍绿（turn-freeze 直接构造钩子，lineage 直接写 map）。仓内已有正确先例：`expert-team-observer.spec.ts:293` 断言 `optionsSeen['agent/inbox/claimed']` 等于 `[{ global: true }]`。
- **主会话独立反证与严重度校准（重要）：** E 域原文写「生产 `index.ts` 的 M1-3 接线**无任何**测试穿过」，**这一表述过强，已校准**。落档前复核发现 `knowledge-session-store.spec.ts:51,852-862` 确实用真实 `bootHuaanworkHost`（`startup-sweep-fixture.ts` 的 `new Context()` + 生产 `apply()`）钉住了启动水合与孤儿剪枝，`knowledge-organizer-integration.spec.ts:1302-1396` 也用同一夹具钉住整理侧接线。所以准确表述是：**生产接线的三个关键分支未被穿过**——(a) knowledge claimed 的 `{global:true}` 注册选项；(b) 生产 `toolCtx` 的 holder 集是否足以实际执行 `kb_search`（三处测试都手搭 ctx）；(c) `narrowKnowledgeNativeCapability`。其余部分已有真实装配覆盖。
- **附带文档问题：** E2E `:689` 的 describe 标题「from both dispatch paths」与 `:16-17` 头注「`@pkg-slug` 与 `@legacy-agent` 各派发一个子会话」**过度声称**——该用例实际是手工 `registerChildSession` + 手工 `childTurnKnowledge.set` + 手工 `attachAgentTools`，真实派发由 `knowledge-lineage-execution.spec.ts:732-776` 覆盖。标题应改为「手工子会话上下文下的引用归集与回填」。
- **为何重要：** 这三处正是「把实现改坏仍全绿」的位置，且 (a) 一旦写错就是整套冻结静默失效。
- **修复方向：** 用 `bootHuaanworkHost` 起真实 `apply()`，补断言 (a) knowledge claimed 注册选项为 `{global:true}`（照抄 expert-team 先例）、(b) 生产 `toolCtx` 能实际执行 `kb_search`、(c) 16 条路由与 `knowledge/changed` / `event` 监听在真实 effect 内生效；同时改掉 E2E 的过度声称标题。
- **归属：** E 域报告 R-2 + M-1，主会话复核并收窄范围。

#### I-4 三个「按函数身份校验」的 disposer，其身份守卫分支零覆盖

- **文件：** `knowledge/host.ts:1382-1390`（`setRemovalHook`）、`sessions.ts:1333-1343`（cleaner）、`sessions.ts:1546-1554`（writer）；测试侧 `knowledge-lifecycle.spec.ts:83,798`、`knowledge-m1-e2e.spec.ts:491`、`knowledge-session-store.spec.ts:230`、`knowledge-turn-freeze.spec.ts:267`
- **现象：** 计划 Global Constraints L32 与 Task 1 明确要求注销按身份比对「避免把同一类竞态再做一遍」。实现存在（均含 `if (x === fn) x = undefined`），但测试中：`setRemovalHook` 的返回值全部被丢弃；cleaner 用 `setSessionKnowledgeCleaner(undefined)` 复位而非 disposer；writer 的 disposer 仅在 turn-freeze 作同身份 afterEach teardown 调用一次。**没有任何用例制造「旧 disposer 晚到、新 fn 已注入」的身份不匹配场景。**
- **为何重要：** 这是 Host 换代 / effect 重入时的安全机制，`AGENTS.md` 已有相邻的 Host-handover 债务行。身份守卫写反（例如无条件置 undefined）会让新 effect 的清理钩子被旧 effect 退场摘掉，删库不再解绑会话——而现有测试全绿。
- **主会话独立反证：** grep 全 tests 目录三个 setter，逐条核对返回值是否被捕获与调用，确认唯一 disposer 调用是同身份 teardown。**反证不掉。**
- **修复方向：** 补 3 条小用例：注入 A → 注入 B → 调用 A 的 disposer → 断言 B 仍在；再调用 B 的 disposer → 断言已清空；重复调用同一 disposer 幂等。
- **归属：** E 域报告 R-3，主会话复核确认。

#### I-5 `knowledge.chunk` 的 `expectedExtractConfigHash` 路由透传无断言

- **文件：** `dsh-plugin-huaanwork/src/huaanwork-host/knowledge-routes.ts:464,472`
- **现象：** 规格 §11.1(7) 明确要求「同哈希但 `extract_config_hash` 变化时返回 `version-mismatch`」。存储层已钉（`knowledge-storage.spec.ts:112-114` 三条，含同 sha 换 cfg），客户端发送已钉（`knowledge-chat-citations.spec.tsx:454`），但**路由层的读取与条件展开无任何行为断言**；E2E 场景 3（`:789-798`）只传 `expectedSha256`。`route-contract.spec.ts` 的可选键白名单只校验键名存在性，不校验行为。
- **为何重要：** 删掉 `:472` 那一行，客户端照发、宿主照忽略，同哈希换提取配置的文档会**静默展示新切片**——正是规格要防的溯源错位，且全链路测试全绿。
- **主会话独立反证：** grep 全 tests 目录 `expectedExtractConfigHash`，仅 4 处命中（client 1 + storage 3），无路由层行为断言。**反证不掉。**
- **修复方向：** 在 `knowledge-routes.spec.ts:561` 的四分支用例里加一条：同 `expectedSha256` + 错 `expectedExtractConfigHash` → `version-mismatch` 且 `currentExtractConfigHash` 等于当前值。
- **归属：** E 域报告 R-4，主会话复核确认。

#### I-6 `tests/huaanwork-guardrails/**` 被两个 typecheck 工程排除，本轮 1150 行关键 spec 落在类型盲区

- **文件：** `dsh-plugin-huaanwork/tsconfig.tests.json:27`（exclude 含 `tests/huaanwork-guardrails/**`）、`tsconfig.tests.client.json`（include 只含 `src/client/**`、少数具名文件与 `tests/client-huaanwork/**`）；受影响新文件 `tests/huaanwork-guardrails/knowledge-lineage-execution.spec.ts`（1150 行）、`policy.cordis.spec.ts`（+63 行）
- **现象：** 该目录 25 个 spec 中只有 5 个 import 客户端代码，其余 20 个是连带受害者。Vitest 用 esbuild 仅转译、不做类型检查，因此 §11.1(7)「实际工具执行」的最重要证据文件**没有类型门禁**；`as never` / `as unknown` 密集处若签名漂移不会报错。
- **为何重要：** 削弱本轮最关键的回归证据。属继承缺陷（BASE 即排除），但本轮把最关键的新 spec 放进了盲区。
- **主会话独立反证：** 读 `tsconfig.tests.json` 全文确认 exclude 命中该目录；读 `tsconfig.tests.client.json` 的 include 全量确认不含该目录；`ls` 确认新 spec 路径确为 `tests/huaanwork-guardrails/knowledge-lineage-execution.spec.ts`。**反证不掉。**
- **修复方向：** 把 `knowledge-lineage-execution.spec.ts` 移到 `tests/huaanwork-host/`（它测的是宿主执行链，归属也更自然），或新增 `tsconfig.tests.guardrails.json`（host 面，只含不 import 客户端的 spec）并追加到 `typecheck` 脚本。
- **归属：** E 域报告 R-5，主会话复核确认。

### Minor（建议处置，不阻塞）

| 编号 | 问题 | 文件:行 | 处置建议 |
| :--- | :--- | :--- | :--- |
| M-1 | 整理进度恒为 `{1,1}`，单库多批不体现「第 i/n 批」（全仓仅一处 `.set`，每批新 claim 又重置） | `knowledge/organizer.ts:926`；渲染 `logic/knowledgeLogic.ts:446` | 需 owner 裁定口径：单库按 `ceil(pending/10)` 算真实分母并逐批递增，或接受 1/1 简化并回填规格 §9.4。见 §五 |
| M-2 | `kb_search` 工具输出丢弃 `chunkId`（规格 §7.2 字段表列了它，§9.1 又废弃它作定位主键） | `knowledge/query-tools.ts:399-414` | 规格口径问题：明确工具输出以 ordinal 为定位键、省略 `chunkId`，或补回字段 |
| M-3 | 工具路径引用写盘失败静默无日志（未传第 4 参 logger，`session-store.ts:483` 的 `logger?.()` 成 no-op） | `knowledge/query-tools.ts:214,245` | `toolCtx` 注入 logger 并透传；不中断回合已满足 |
| M-4 | 删库不发 `knowledge/changed` 帧（`flushChanged` 对 `record === undefined` 直接 continue），composer 目录可能残留已删库条目 | `knowledge/host.ts:864,439-441`；`App.tsx:2511,3103` | UI 侧删库后调 refresh，或宿主删除时发一帧 removal 信号。选中已删库会被 `session.knowledge.set` 拒绝，非安全问题；实际残留需真机确认 |
| M-5 | `kb_read_chunk` catch-all 把「检查后、storage 调用前被删库」的窄竞态误标 `chunk-missing` | `knowledge/query-tools.ts:441-448` | catch 内再查 `host.get` 改回 `knowledge-base-removed`；两者都不中断回合 |
| M-6 | `removedCitationFiles` 墓碑 Set 随删除会话数单调增长，进程生命周期内不回收（自动化会话 id 唯一、永不 remount） | `knowledge/session-store.ts:103,504,239-248` | 防复活设计的固有代价，量级 O(churn)×百字节、重启清零。延后到硬化波，或注释标明上界 |
| M-7 | `executeMarkOrganized` 头注释的校验顺序与实际不符（D-2 把墓碑 plan 提前到体积测量之前，注释未同步） | `knowledge/org-tools.ts:244-248` vs `:264-296` | 改为「快照归属 → 每条墓碑（plan + 汇总 reclaimed）→ 全库净体积 → 每张卡片」。安全相关约定，宜本轮顺手修 |
| M-8 | 已受理但尚未 claim 即被取消的回合，其 pending 快照无逐回合清理（回滚仅在 `!followupAccepted` 时执行） | `sessions.ts:704-726,1789-1797` | 有界残留：按会话隔离 + `releaseSessionRuntime` 整树清 + `invalid` 分支整会话清三重兜底，且与规格列举的清理路径一致。可补 `cancelAgent` / `agent/inbox/discarded` 的精确撤回，或显式接受并注记 |
| M-9 | 协议/绝对路径判定未 trim 前导 ASCII 空格，`%20javascript:alert(1)` 被判「安全」 | `logic/knowledgeLogic.ts:201-218,354-361` | **不可利用**：上游 `file-link.ts:21-23` 同样不 strip 空格，故走 `MarkdownFileLink`（button）→ `openFile` → `knowledge.wikiFile`，宿主在 `wiki/` 内查该字面名必然失败，全程无 `location` 赋值。属防御纵深偏差，判定前 `.trim()` 即可 |
| M-10 | Wiki 引用预览切换时短暂显示上一条正文（`loadWiki` 起始不重置 `view`，切片路径有 loading） | `App.tsx:7079-7085` vs `:7127` | `loadWiki` 起始 `setView({kind:"loading"})`，与 `loadChunk` 对称；`seqRef` 已保证不会永久错配 |
| M-11 | `knowledgeEpochBySessionRef` 未随会话删除剪枝（兄弟状态都清了） | `App.tsx:692,1852-1853` vs `:4704-4715` | `session.remove` 分支顺手 `.delete(sessionId)` |
| M-12 | 新建/重建/删除三个弹窗缺 autoFocus / Escape / `aria-modal` / 焦点陷阱 | `KnowledgeBaseView.tsx:1281-1389` | 与既有 `ProjectsPanel.tsx:288/314/472` 同款基线，非新回归；`KnowledgeMountChip` 弹层反而做得好。建库名称框 autoFocus + 补 Escape 与 `aria-modal` |
| M-13 | 危险变体测试缺口：混写 `JaVaScRiPt:`、编码 `%6aavascript:`、前导空白、中段 `a/../b.md`、纯锚点 `#x`、空目标均未覆盖 | `tests/client-huaanwork/knowledgeLogic.spec.ts`、`WikiMarkdownView.spec.tsx` | 实现本身对这些变体处理正确（已纯计算验证），但去掉 scheme 正则的 `i` 标志或破坏 `decodePercentTolerant` 仍全绿。**校准：** `WikiMarkdownView.spec.tsx:68` 的 mailto 断言确属恒真（夹具无 mailto 链接），但同用例 `:66` 的 `not.toContain("<a ")` 是真守卫，故这是**冗余断言**而非外链覆盖空洞 |
| M-14 | 瞬时失败回落缺内联重试（超时/网络错误时只显示原因 + 摘录，须重新点芯片） | `App.tsx` `KnowledgeCitationPreview` fallback 分支 | 对瞬时错误（非 kb-removed / file-missing）加「重试」。摘录即优雅降级，非硬死胡同 |
| M-15 | 源码文本钉无判别力：`expect(APP_SOURCE).toContain("delete next[tabId];")` 在 `App.tsx` 有 3 处命中，删掉知识库专属那处仍绿 | `tests/client-huaanwork/knowledge-chat-citations.spec.tsx:285` | 收窄到 `pruneTabBookkeeping` 作用域切片内（同文件 `:359-377` 的其余钉判别力正常） |
| M-16 | 规格与实现 3 处字段/形状漂移：① L464/D9(L621) 写透传 `{followupId, turnKbIds}`，实现是 `turnKnowledge: FrozenTurnKnowledge`；② L479 写 `childTurnKnowledge` 值含 `kbIds`，实现是 `knowledge: FrozenTurnKnowledge`；③ §9.3 L520 的 `knowledge.chunk` query 未列可选半径 `window` | 规格 L464/L479/L520/L621；`agent-invoke.ts:93,160,182`、`knowledge/freeze.ts:26-30` | 回填规格。本轮 diff 已准确回填口径 1/3/4/5、`reveal` 的 `kbId`、`wikiFile` 的 `path`、批次进度省略与 wiki 链接基准，这 3 处遗漏 |
| M-17 | 相位文案与规格 §9.4 措辞不一致：规格「监控中/源目录不可用/索引打开异常/知识视图待重置」，实现「监听中/源文件夹不可用/索引异常/知识视图重置中」 | `logic/knowledgeLogic.ts:87-101` | 语义相同、实现内部术语自洽，计划未钉死字符串。`wiki-reset-pending` → 「重置中」略偏「进行中」而实为「待重置/待续做」，建议统一为「待重置」或回填规格 |
| M-18 | 真机清单缺「打包应用整理槽端到端观察」的显式归属（M1-2 评审 L139 交给 M1-3/发布验收，但 Task 9 Step 4 与残差行都未点名） | 计划 Task 9 Step 4；`AGENTS.md:74` | 在残差行补一句归属，避免发布时漏项。Task 9 Step 4 的 6 项与规格 §11.2 的 4 条非视觉项一一对应且无遗漏（另加 reveal 与 R-4） |

---

## 四、覆盖矩阵

### 4.1 计划 Task 9 Step 1 的 8 项

| # | 场景 | 判定 | 证据 / 缺什么 |
| :--- | :--- | :--- | :--- |
| 1 | 建 2 库（中文 PDF/OOXML/MD）→ 检索命中 → 自动整理落卡片 | 已覆盖 | e2e `:642-682`：3 格式 `indexed`、跨 2 库检索命中 PDF 且摘录含中文、脚本 agent 经真实 `kb_org_get_delta` / `kb_org_mark_organized` 落 `docs/<docId>.md`、`organizedSha256 === sha256` |
| 2 | 空标签挂 2 库，首条直接 `@slug` / `@legacy` → 实际执行 `kb_search` → 推 citation → 重开回填 | 部分覆盖 | 挂载/检索/引用/推送/回填已覆盖（`:694-759`）；**缺「派发」本身**（手工子会话上下文，见 I-3）。真实派发由 `knowledge-lineage-execution.spec.ts:732-776` 覆盖 |
| 3 | 改文档重索引 → 旧引用 `version-mismatch` 且摘录仍在 | 已覆盖 | e2e `:771-811`：真改源文件 + `host.sync`、`currentSha256` 等于新哈希、`chunks` 为 undefined、落盘 `excerpt` / `sha256` 逐字不变 |
| 4 | 暂停监听排空 → 移动源目录 → 重绑保留 `doc_id` / `wiki/` | 部分覆盖 | 移动 + 重绑 + 保留已覆盖（`:832-849`）；**「排空句柄」未被证明**（`:376` 注入 `createFakeWatcher`，`close` 为 no-op，此刻无在途提取）。带载排空由 `knowledge-sync-engine.spec.ts:124-153` 覆盖，真实 OS 句柄释放归真机第 3 项 |
| 5 | 重建覆盖提取/写库崩溃恢复 + 删库四副作用 | 已覆盖 | e2e `:861-888`、`:890-927`（真实 Worker 内损坏主库 → `index-error` → 新 Host 恢复且保留 `watch-paused`）、`:929-984`（sourceDir 字节哈希不变、内存版本 +1 与落盘解绑、在途搜索跳过、定向读 `knowledge-base-removed`） |
| 6 | `changed` / `event` 到达且多文件批合并 | 已覆盖 | e2e `:992-1034`：4 文档同步批与整理批各恰 1 帧、全部帧无 `sessionId` |
| 7 | `wikiTree` reset-pending 拒绝 + 可读名；`wikiFile` 错 sha；`reveal` 反查与越界 | 已覆盖 | e2e `:1042-1059`、`:1061-1121`（可读名等于源文件名且不含 docId、`versionMismatch:true` 且无 body、symlink 越界 400 且未触达原生） |
| 8 | `organize({docId}/{retryFailed})` 清计数排期；`organizeCancel` 后不自动重开；`update` 仅 `false→true` 排期含 `watchPaused` | 已覆盖 | e2e `:1129-1169`、`:1171-1195`（hang agent + cancel + 再评估不开批）、`:1197-1220`（D-3）。**注意：I-1 的退避到期解闩场景不在这 8 项内，也无其他用例覆盖** |

### 4.2 规格 §11.1 第 7–11 条的覆盖归属

| 条 | 判定 | 实际覆盖位置 |
| :--- | :--- | :--- |
| 7（挂载冻结 + 五类血缘实际执行 + 引用指纹 + Wiki 越界） | 部分覆盖 | 排队冻结/四分支/写回版本闸：`knowledge-turn-freeze.spec.ts:342-812`（13 例）。五类血缘实际执行：`knowledge-lineage-execution.spec.ts:732-1149`（9 例，含换 child id、`{{季度}}`、未挂库全拒），`:686-703` 依次走 `tools/pre-execute` waterfall → 全局/局部 guard → 真实 `execute` 并断言 `result.results.length > 0`。引用去重/200 条/256 KiB/写失败不取消回合：`knowledge-session-store.spec.ts:341-553`。回填：e2e `:751-759`。Wiki 越界：`knowledgeLogic.spec.ts:166-234`。**两处缺口：I-5（路由层 `expectedExtractConfigHash`）与 I-3（生产接线）** |
| 8（整理槽隔离 + `releaseSessionRuntime` 五条删除路由 + sweep） | 已覆盖 | 隔离：`knowledge-org-isolation.spec.ts:218`（不挂 `result_present`，含正对照）、`:243`（不占 256 LRU）、`:382`（`sessionList` 隐藏）。清理：`knowledge-session-store.spec.ts:556-628` + `:690-838`（7 条汇合，真实 handler）+ `:840-863`（真实 `apply()` 启动剪枝 → 水合顺序） |
| 9（路由表与 api.ts 一致、108、市场不写死 92） | 已覆盖 | `routes.spec.ts:59,252`；`api.spec.ts:190`；`route-contract.spec.ts:512-521`；`knowledge-organizer.spec.ts:1468-1469`；`market-routes.spec.ts:234-241` |
| 10（无头打包冒烟、损坏 asar、`node:sqlite`+FTS5、卡住 Worker 1 秒退场） | 部分覆盖（继承 M1-1 边界） | 卡住 Worker 1 秒退场：`knowledge-lifecycle.spec.ts:390-431`（真实 CPU 忙等 + `terminate` 落定），**在门禁内**。打包冒烟：`src/packaged-runtime-smoke.ts:140-244` 经 `scripts/verify-packaged-runtime.ts:345-370` 在 `ELECTRON_RUN_AS_NODE=1` 下拉起构建产物 Worker，**只在 afterPack 触发，不在 `yarn check` 链内**。**「Worker 内损坏 `.asar` 不抛 `Invalid package`」无对应测试**：`knowledge-sync-engine.spec.ts:55-66` 的 `corrupt.asar` 是当作**源文档**提取，不是承载 Worker 代码的损坏归档；`disableAsarArchiveView` 全仓无测试。M1-1 评审 L362 已诚实记录该边界，M1-3 未承接也未登记。**（本行「无对应测试」「全仓无测试」「未登记」三处措辞过度，已由 §8.3 独立核实并纠偏：afterPack 冒烟与 `desktop-cli.spec.ts` 的 `noAsar` 断言真实存在，准确边界是冒烟不在 `yarn check` 链内且本轮未重打安装包。）** |
| 11（checkpoint 与诊断导出排除 4 类路径） | 已覆盖（声称核实成立） | `knowledge-events.spec.ts:95-143`，两个入口均实测，4 类路径齐全 |

---

## 五、需 owner 裁定项

> **状态更新（见 §8.3 / §九）：** 第 1 项已因 I-1 修复而消解，第 2 项（M-1 进度分母）已按 2026-11-28 owner 裁定在本分支闭环（取消分母展示），第 3 项经核实无需裁定（§7.2 与 §9.1 不冲突），第 4 项已执行。**本节全部 4 项已闭环，无剩余待裁定项。** 以下保留原文作为首轮记录。

1. **I-1 的口径归属（最重要）。** M-1 裁定正文的复位条件是显式三触发（新文档 / 文档 sha / 墓碑集合变化），而其落地建议写「与纯墓碑退避同口径」，后者在 M1-2 §8.2 已承认含「retry_after 落盘 → 签名变化 → 多跑 1 轮」的有界微残余。两者存在内在张力。请裁定：
   - **选项 A（建议）：** 抑制签名定义为 retry 不变、不受批次截断影响的完整权威待整理集合 + 墓碑集合，修 I-1 并补两条判别测试。
   - **选项 B：** 显式豁免该有界泄漏（接受「停止整理」在退避到期后失效一次），把口径回填规格 §8.2 与 M-1 裁定，I-1 降为 Minor 并入债务表。
2. **M-1 的进度分母口径。** 规格 §9.4 写「整理中第 i/n 批」，且已回填「一轮评估同时认领多个库时不显示批次进度（逐库分母未知）」。单库认领时分母实可算（`ceil(pending/10)`），但实现恒给 1/1。请裁定：实现真实 i/n，或接受「单库本轮即 1/1」简化并回填规格。
3. **M-2 的 `chunkId` 字段口径。** 规格 §7.2 字段表列 `chunkId`，§9.1 又废弃它作历史定位主键。请裁定工具输出是否保留该字段，并统一规格措辞。
4. **I-6 的修法选择。** 移动 `knowledge-lineage-execution.spec.ts` 到 `tests/huaanwork-host/`（改动小、归属自然），或新增 guardrails 面 typecheck 工程（覆盖全部 20 个受害 spec，但改动面大）。

---

## 六、处置建议与合并评估

### 6.1 建议本轮关闭

- **I-2**：本文档已落档，改 `AGENTS.md:74` 指向本文档 §三 即可闭环。
- **I-5**：一条路由层用例（同 sha + 错 `expectedExtractConfigHash`）。
- **I-4**：三条 disposer 身份守卫小用例。
- **I-3**：照抄 `expert-team-observer.spec.ts:293` 先例补 `{global:true}` 断言 + 生产 `toolCtx` 执行 `kb_search` 的装配用例；改掉 E2E 过度声称标题。
- **I-6**：按 §五 第 4 项裁定后执行。
- **M-7**（过时安全注释）、**M-11**（一行剪枝）、**M-15**（收窄断言）、**M-16**（规格回填）：低成本，宜顺手同批关闭。
- **I-1**：按 §五 第 1 项裁定后执行（选项 A 需改签名计算 + 两条测试）。

### 6.2 建议延后并登记

M-3、M-4、M-5、M-6、M-8、M-9、M-10、M-12、M-13、M-14、M-17、M-18 并入 `AGENTS.md` 的 M1-3 residuals 行，指向本文档 §三 Minor 表逐条追踪（替代无来源的「~60」）。M-1、M-2 待 §五 裁定后决定修或回填规格。

### 6.3 合并前必须补的证据

1. **完整 `corepack yarn check` 全项退出码 0 的落盘记录**（含 `build` 与 `verify:*` 腿）。按 M1-2 §4.2 的方法学：重定向到日志并显式记录 `GATE_EXIT=$?`，不用管道；不与另一条含 `verify:aa` 的命令并发。
2. **§11.1(10) 的打包冒烟边界**：本轮未重打安装包，`disableAsarArchiveView` 与「Worker 内损坏 asar」仍无自动化证据。要么承接 M1-1 的边界记录写进本轮残差行，要么在发布验收补真机证据。**（「仍无自动化证据」措辞过度，已由 §8.3 纠偏；准确边界是 afterPack 冒烟不在 `yarn check` 链内且本轮未运行。）**

### 6.4 仍 PENDING 的真机项（措辞诚实，无「未跑说成已跑」）

`AGENTS.md:74` 已如实标注：macOS/Windows 打包 `node:sqlite` / FTS5 / Workers / asar、Windows 暂停→移动→重绑、1280 px 三标签 + composer 折行、引用预览、`knowledge.reveal`、R-4 休眠唤醒时序。另需真机确认的静态不可判定项：320 px 下发送按钮与「知识库 (N)」胶囊实际不被裁切（CSS 机制正确）、1280 px 下知识视图树布局与收起观感、M-4 的 composer 目录是否真残留已删库。

### Assessment

**能否合并：修完可以（With fixes）。**

**理由：** 五个域的实现主体质量高——Task 0 的 M-1 立即重入 / D-1 双复核 / D-2 净体积 / D-3 通知，Task 1 的双上限裁剪与反复活串行队列、7 路径同步清理、页数幂等迁移，Task 2/4 的一次解析 / 精确回滚 / claimed 四分支 / 五类血缘实际执行，Task 3/5 的半径统一 / Wiki 与 reveal 路径安全 / 非阻塞整理竞态 / 108 条契约，Task 6/7/8 的三层 Markdown 安全与序号守卫，均忠实落地且被真实 SQLite / Worker / 文件 / 生产路由测试钉住；**0 Critical**。但 I-1（用户可见的「停止整理」在退避到期后失效，偏离 M-1 裁定且无测试钉住）需修复或 owner 显式豁免，I-2…I-6（债务行指向空证据、生产接线关键分支与身份守卫零覆盖、`extractConfigHash` 路由透传无断言、关键 spec 落在类型盲区）必须先补，且合并前须补落完整 `corepack yarn check` 退出码 0 的证据。真机 6 项可继续按 PENDING 随发布验收。

---

## 七、二次复核、校准与修复（2026-11-28）

> 本节由另一轮主会话按 `superpowers:receiving-code-review` 完成。先分域只读反证，再修复；生产行为改动均先有回归测试。最后又派两路只读对抗复核，一路专找 I-1 的反例，一路检查其余修复、测试判别力与文档；两路均未发现新的 Critical/Important。

### 7.1 Important 逐项校准与处置

| 项 | 校准结论 | 实际处置 |
| --- | --- | --- |
| I-1 | **成立，且原报告漏了一条更快的同类路径。** 除 retry 到期与批次截断外，批内部分 `mark` 后再 `user-stop`，待整理集合收缩也可能在同一条释放链上解闩。标题的「1 分钟」应理解为默认首次退避；>10 文档的抑制过强会随后续窗口移动自愈，不是永久卡死。原报告的 M1-2 微残余引用应为 §8.1 而非 §8.2。 | **已修。** `listPendingOrganizeDocs` 返回不受 retry、LIMIT、80 KB 影响的完整工作集合，并与原 peek 在同一 Worker 响应中返回；`user-stop` 只由新增文档、文档 sha 变化、新墓碑或墓碑变化解除，集合收缩不解除。零进展退避的既有复位口径保持不变。三条新测试（退避到期、第 11 份文档、部分 mark 后停止）均在旧实现上实际变红，修复后通过。 |
| I-2 | **成立。** 无来源的「~60」与不存在的 Tasks 0–9 评审历史不可审计。本文档在二次复核开始时已是工作树中的未跟踪文件，因此原「不存在」只适用于原评审落档时。 | **已修。** `AGENTS.md` 删除「~60」，改为指向本文档及本节；实际延余项逐项保留，不再把未知问题统称为 accepted。 |
| I-3 | **按原报告已收窄的版本成立，但它是测试/装配证据缺口，不是已证实的生产故障。** 「16 条路由都补真实 effect」过宽：路由表与端点注册已有覆盖。`narrowKnowledgeNativeCapability` 函数本体已有单测，缺的是 narrow 后赋值。E2E 头注关于子会话执行检索属实，过度声称只在 describe 的 “both dispatch paths” 与注释的「派发」。 | **已补。** 新 `knowledge-production-wiring.spec.ts` 经真实 `bootHuaanworkHost` / 生产 `apply()` 覆盖 `{global:true}`、生产 tools 上下文实际 `kb_search` 与引用落盘、真实 hub 的 changed/event 桥、生产 prefix handler 的 reveal 正向路径；同时覆盖 M-3 的生产 logger 注入。E2E 标题与注释已改为手工登记子会话上下文。 |
| I-4 | **成立，属于身份守卫与幂等分支的测试缺口；实现本身正确。** | **已补 3 条行为测试。** 旧 disposer 晚到后，真实删库仍调用新 removal hook、真实会话释放仍调用新 cleaner、真实首条发送仍调用新 writer；随后验证新 disposer 清空与重复调用幂等。 |
| I-5 | **成立，属于路由行为断言缺口；实现本身正确。** | **已补同 sha + 错 `expectedExtractConfigHash` → `version-mismatch` 与当前配置哈希断言。** 另做变异验证：删掉路由透传后该用例实际从预期 `version-mismatch` 变成 `ok` 并失败；随后恢复实现并复跑通过。 |
| I-6 | **成立，但只移动 lineage 会遗留同分支的 `policy.cordis.spec.ts` 等盲区。** 直接把整个目录纳入既有严格工程会暴露大量既有测试债务，不应在本轮顺手扩大。 | **已修关键盲区。** 新 `tsconfig.tests.knowledge.json` 保持两个 spec 的 guardrails 归属与历史路径，实际纳入 `knowledge-lineage-execution.spec.ts` 和 `policy.cordis.spec.ts`，并追加进 `typecheck`。新工程揭示的可选回调、JSON 行窄化、`never` 展开与 approval 结果类型问题已仅按测试类型修正。其余 guardrails spec 的历史盲区在 `AGENTS.md` 明示保留。 |

### 7.2 Minor 逐项校准与处置

| 项 | 校准与处置 |
| --- | --- |
| M-1 | **成立，仍待 owner 裁定。** 80 KB 字节预算使 `ceil(pending / 10)` 也只是分母下界，不能把近似值冒充精确 i/n；本轮不擅自改产品口径。 |
| M-2 | **成立，但无需 owner 二选一。** §7.2 明确要求返回 `chunkId`，§9.1 只是禁止把它作为历史定位主键，两者并不冲突。已补回 `chunkId` 并经先红后绿的工具测试验证。 |
| M-3 | **成立。** 两条工具引用路径均透传 logger，生产 `index.ts` 注入 `routeCtx.logger`；手搭工具测试与真实 `apply()` 的生产注入断言均通过。 |
| M-4 | **问题成立，原修法建议不准确。** 维护页的 `loadBases()` 不刷新 App 级 composer 目录，两者是独立 state；需要事件上抛或显式 removal 通知，并非现成 refresh 调用。延后并登记。 |
| M-5 | **成立。** `kb_read_chunk` catch 内复查当前注册表，已提交删除的窄竞态改报 `knowledge-base-removed`；测试在真实 Host 预检后、同一 Storage client 调用内删库再抛错，先红后绿。删除尚在 deleting 阶段的错误标签不在本次扩大范围内。 |
| M-6 | **成立，属防复活的有界进程内代价。** 保留设计并登记，不在本轮引入容量淘汰策略。 |
| M-7 | **成立。** 安全注释已改为「快照归属 → 墓碑 plan/reclaimed → 全库净体积 → 每张卡片」的真实顺序。 |
| M-8 | **成立但有既有三重兜底。** 已受理未 claim 即取消的 pending 条目残留被显式接受并登记；不在本轮新增 discarded 监听。 |
| M-9 | **成立但不可利用的论证成立。** 两个判定函数改用 `decoded.trimStart()` 的副本做协议/绝对路径检查，实际路径仍保留原始前导空格；先红后绿。 |
| M-10 | **成立。** Wiki 读取起始与 chunk 一样立即进入 loading，切换时不再显示上一条正文；序号守卫不变，真实组件测试通过。 |
| M-11 | **成立。** `session.remove` 成功分支同步删除该会话的 knowledge epoch；作用域受控的回归断言通过。 |
| M-12 | **成立，且新建框缺 autoFocus 相对 ProjectsPanel 是小幅倒退。** 已恢复名称框 autoFocus 并以真实焦点断言验证；Escape、`aria-modal`、焦点陷阱留作整组弹窗硬化。 |
| M-13 | **测试缺口成立。** 已覆盖混写/编码/前导空白协议、净零 `a/../b.md`、纯锚点、空目标，并加入真实 mailto 夹具与净零链接点击行为；原有三条越界/编码斜杠/空段断言也保留。原报告的「破坏 decoder 仍全绿」应收窄为变体级部分破坏；这些遗漏均 fail-closed，不是可利用安全洞。 |
| M-14 | **成立。** 摘录回落已可用，内联重试属于额外 UI 行为，延后并登记。 |
| M-15 | **成立。** 断言已收窄到 `pruneTabBookkeeping`；源码切片的起始/结束标记缺失现在都会显式失败，不再落入 `slice(start, -1)` 的反向恒绿。 |
| M-16 | **成立。** 已回填 `turnKnowledge: FrozenTurnKnowledge`、`childTurnKnowledge` 的 `knowledge` 包装与 `knowledge.chunk.window`；同时修正原报告漏引的另外两处 `{followupId, turnKbIds}`，当前路由行是 L523 而非 L520。 |
| M-17 | **成立。** `wiki-reset-pending` 实现改为「知识视图待重置」；规格中的其余同义措辞与实现对齐。相关纯函数测试通过。 |
| M-18 | **成立。** `AGENTS.md` 已显式加入打包应用整理槽端到端观察。原报告引用的 M1-2 L139 不准确，实际交接措辞位于 L14/L132/L190/L384。 |

### 7.3 打包证据边界的明确纠偏

原 §4.2(10) / §6.3(2) **部分失准**：

1. 规格 §11.1(10) 的「Worker 内损坏 `.asar` 不抛 `Invalid package`」已有 afterPack 自动化冒烟：`packaged-runtime-smoke.ts` 在构建产物 Worker 内把损坏 `.asar` **作为源文档**提取并断言结果。它不是「承载 Worker 代码的归档损坏」；本产品 `asar:false`，也不存在后一种产品配置。本轮没有重打安装包，且该冒烟不在 `yarn check` 内，这两项仍如实保留为验收边界。
2. 「`disableAsarArchiveView` 全仓无测试」过度。`desktop-cli.spec.ts` 已有 CLI 启动前设置 `noAsar` 的行为覆盖。更精确的剩余边界是 afterPack 冒烟本轮未运行，以及 Worker 入口/保留分支没有逐点断言；不得再写成「无自动化证据」。
3. `AGENTS.md` 原本已有 packaged asar 的真机 PENDING，因此「完全未登记」也不准确。本轮补上的是 afterPack 不在 `check` 链内、冒烟针对损坏 asar 源文档的精确说明。

### 7.4 修复后验证证据

- **RED 证据：** I-1 三条 organizer 回归在旧实现上 3/3 失败；完整签名存储查询在缺失时明确失败；M-2、M-3、M-5、M-9、M-10、M-11、M-12、M-17 均先在旧实现上观察到预期断言失败，再进入实现。I-5 另经生产行删除的变异测试证明判别力。
- **桌面类型检查：** `corepack yarn workspace dsh-plugin-huaanwork typecheck`，6 个工程，退出码 0；日志 `/tmp/m1-3-fix-typecheck.log`。
- **桌面完整 Vitest：** 354 文件通过 / 4 跳过；5258 用例通过 / 15 跳过；日志 `/tmp/m1-3-fix-plugin-test.log`。随后对抗复核新增的测试-only 补强已按文件复跑通过，最终全量总数以最后一次完整门禁为准。
- **生产装配：** `knowledge-production-wiring.spec.ts` 4 用例独立复跑通过；夹具消费方与 E2E 合跑 126 用例通过。
- **对抗复核：** I-1 专项未发现可证实反例；其余修复专项未发现 Critical/Important。其低风险观察（生产 logger 行、URL 旧断言保留、源码切片边界、asar 措辞）已继续处理并复跑对应测试。
- **完整无头门禁：** 首轮 `corepack yarn check` 退出码 0，日志 `/tmp/m1-3-fix-full-check.log` 含显式 `GATE_EXIT=0`；未并发其他含 `verify:aa` 的命令。所有代码、测试与本文档落盘后进行了最终复跑，结果见下方「最终验证」追加记录。
- **未执行：** 真机/GUI、真实安装包与 afterPack 冒烟、Windows 验收仍未执行；不把 headless 通过写成这些场景的替代证据。

**最终验证追加记录：** 所有生产代码、测试补强、规格与本文档写入后，最终 `corepack yarn check` 再次完整执行并退出 0；日志 `/tmp/m1-3-final-full-check.log` 末尾显式记录 `GATE_EXIT=0`。其中桌面 Vitest 为 **354 文件通过 / 4 跳过，5259 用例通过 / 15 跳过**；本次同样未并发其他含 `verify:aa` 的命令。这是本轮最终代码与文档状态下的门禁证据。

### 7.5 最终评估

原报告的 **0 Critical** 判断保留；I-1 是实际用户控制缺陷，I-2 是交付诚实性问题，I-3…I-6 是关键证据/门禁缺口，不应混写为生产功能已坏。除 M-1 的 owner 产品口径与明确登记的延后 Minor 外，本轮确认的问题均已修复或补测。合并所需的完整无头门禁已经实跑通过；真机与打包验收仍按 PENDING 跟踪。

---

## 八、主会话独立复核（2026-11-28，对 §七 修复的对抗验证）

> 本节由**原评审的主会话**写入，不采信 §七 的自述。方法：派两路只读对抗复核（一路专找 I-1 的反例，一路验证其余修复、测试判别力、类型修正是否削弱断言、以及对原报告的纠偏），主会话另做关键代码段抽验、门禁日志时间线核对与当前 HEAD 的独立复跑。复核基线 `6bd6ada3a5` → 修复提交 `b6ce77f00f`（33 文件，+1172/−77）。

### 8.1 Important 逐项复核判定

| 项 | 判定 | 主会话独立核对的证据 |
| --- | --- | --- |
| I-1 | **真修好** | 主会话直读 `organizer.ts:227-235` 的 `hasNewPendingWork` 确为**单向比较**（只遍历 current 查 `previous.get(id) !== value`，不检查消失），`:362-377` 仅在它为真时 `userStopLatchByKb.delete`，`clearZeroProgress` 仍按原口径对任何签名变化触发。对抗复核逐层核对 `listPendingOrganizeDocs` 的 SQL（`storage-db.ts:1207-1216`）确无 retry 过滤 / LIMIT / 字节预算，且经 `storage-worker.ts:294-299` → `storage-client.ts:330-336` → `host.ts:1035-1041` 与原 peek **同一响应**返回。三条新测试经夹具**字节级**核查（`pendingSignatureDocs` 与 `currentBatch` 的分隔符均为字面 NUL U+0000，不是空格——若是空格则 RED 证据崩塌）与逐条回退推演确认在旧实现上必红；既有 9 条退避用例与 5 条闩用例**零改动**。复核构造了 12 个反例方向（3 次失败隔离后编辑、`organized_sha256 = sha256`、skipped/0 切片、sha A→B→A、墓碑同 `deletedAt` 重现、删库重建同 id、维护期 prune、重绑保留 doc_id、签名混入单调量、排序/序列化不确定性、跨库污染与 Worker 消息上限、并发 observe 乱序）均未找到可证实反例 |
| I-2 | **已闭环** | `AGENTS.md` M1-3 行已删「~60」、指向本文档、延余项逐项具名（M-1 owner-pending、M-4、M-6、M-8、M-12 的 Escape/`aria-modal`/焦点陷阱、M-14、guardrails 历史类型盲区），与 §7.2 处置逐条吻合，未把未修说成已修 |
| I-3 | **已补，且夹具未被开后门** | `startup-sweep-fixture.ts` 本轮 +31 行全是**观察钩子**：`beforeApply` 包装 `ctx.on` 但转发原实现、`registeredRoutes` 捕获生产 `webServer.register` 的完整路由对象、`desktopRuntime` 桩追加 `revealInFolder`（原生能力的合法无头桩，窄接口判定仍走生产 `host-runtime-bridge.ts:301-306`）。新 spec 4 用例经真实 `apply()`：`{global:true}` 断言、生产 tools effect 注册的 `kb_search` **真实执行** + 引用真实落盘逐字段断言、真实 hub 广播帧、**生产 prefix handler** 的 reveal 正向路径（非直调函数）、M-3 生产 logger 注入。主会话独立复跑该文件 4 用例通过（578 ms）。E2E 过度声称标题已改为 manually registered child-session contexts |
| I-4 | **已补，落在真实行为上** | 三条用例均制造「注入 A → 注入 B → 调用 A 的 disposer」，断言分别是真实 `host.remove` 后 hookB 被调/hookA 未调、真实 `releaseSessionRuntime` 后 cleanedB 收到 id、真实 `sessionSend` 后 writerB 被调且第 4 参为 `routeCtx.logger`；并验证新 disposer 清空与重复调用幂等。把守卫改成无条件置 undefined，三条分别在对应断言处红 |
| I-5 | **已补（附一条更窄残余，见 8.4）** | 主会话直读 `knowledge-routes.spec.ts:587-600`：同 `expectedSha256` + `expectedExtractConfigHash: 'cfg-wrong'` → 同时断言 `status === 'version-mismatch'`、`currentExtractConfigHash === alpha.extractConfigHash`（取自 listDocs 的真实当前值）、`!== 'cfg-wrong'`。删透传即变 `ok` 而红 |
| I-6 | **已修关键盲区，历史盲区诚实保留** | `tsconfig.tests.knowledge.json` 的 `exclude: []` 按 TypeScript extends 语义整体覆盖父 exclude，两个 spec 确被纳入；`package.json:192` 追加为第 6 个工程。`policy.cordis.spec.ts` 全部 import 为 node/vitest/host/guardrails/policy，**不 import 客户端代码**，host 面足够。**重点核查的「类型修正」全部是收窄或 fail-loud，不是逃逸**：`onStepOne?: … \| undefined` 是 `exactOptionalPropertyTypes` 适配；`dispatchTeamMember(... as never)` 从两层 cast 减为一层；局部 `ApprovalResult` 与生产 `ApprovalOutcome` 逐字一致；JSON 行 `if (line === undefined) throw` 是 fail-loud 守卫。无删用例、无新增 `as unknown`、无断言空转 |

### 8.2 Minor 复核判定

M-2、M-3、M-5、M-7、M-9、M-10、M-11、M-12、M-13、M-15、M-16、M-17、M-18 **逐条到代码验证成立**。其中值得记录的三点：

- **M-2 的口径论证成立**：规格 §7.2 返回字段表明列 `chunkId`，§9.1 只禁止把它作为**历史定位主键**，两者不冲突。原报告把它列为「需 owner 二选一」是过度升级，实际无需裁定，补回字段即可。
- **M-9 的「检查用 trim 副本、取值用原值」分裂不产生新 fail-open**：带前导空格的相对路径仍是字面段（`"  .."` ≠ `".."`，不会 pop），宿主查名必失败；危险形态在 trim 副本上被拒；`./` / `..` 基准判定仍用原始 `decoded`，与修复前一致。
- **M-13 的原恒真断言已获判别力**：`WikiMarkdownView.spec.tsx:28` 真实加入 mailto 夹具，原 `not.toContain('href="mailto:')` 不再恒真。M-15 的 `appSourceSection` 对 start/end 缺失或倒置显式失败，杜绝 `slice(start, -1)` 反向恒绿；prune 作用域内 `delete next[tabId];` 恰 1 处，另两处在界外。

M-1（进度分母）仍 **owner-pending**，未擅自改产品口径；M-4、M-6、M-8、M-12 的弹窗硬化部分、M-14 按台账延后并具名登记。

### 8.3 对原评审报告的纠偏（主会话独立核实，三条均成立）

原 §4.2 第 10 条与 §6.3 第 2 项措辞**过度**，据此修正：

1. **「Worker 内损坏 `.asar` 不抛 `Invalid package`」并非无自动化覆盖。** 主会话直读 `src/packaged-runtime-smoke.ts:164` 写入 `corrupt.asar`（内容 `NOT_AN_ASAR_ARCHIVE`）**作为源文档**、`:186` 断言 `extracted.ok`，经 `resolveKnowledgeWorkerUrl` 在 `ELECTRON_RUN_AS_NODE=1` 下拉起**构建产物** Worker。产品配置 `asar: false`（`package.json:477/534/548/569`），故「承载 Worker 代码的归档损坏」不是本产品配置。**准确边界**：该冒烟真实存在，但只在 afterPack 触发、不在 `yarn check` 链内，且本轮未重打安装包。
2. **「`disableAsarArchiveView` 全仓无测试」过度。** `tests/desktop-cli.spec.ts:63-65` 在 load 回调内断言 `asarProcess.noAsar === true`，即 CLI 启动前已设置。**准确残余边界**：Worker / host-process 入口无逐点断言（由冒烟间接覆盖）。
3. **「完全未登记」不准确。** 修复前的 `AGENTS.md` PENDING 列表已含 Workers/asar；本轮补的是 afterPack 不在 `check` 链内、冒烟针对源文档的精确说明。

原 §五 第 1 项（I-1 口径裁定）已因修复而消解；第 3 项（`chunkId`）经核实无需裁定；第 4 项（I-6 修法）已执行。**§五 仅剩第 2 项 M-1 进度分母待 owner 裁定。**

### 8.4 复核新增的次要观察（均不阻断）

| 编号 | 观察 | 位置 | 处置 |
| --- | --- | --- | --- |
| N-1 | `openOrganizeBatch` 白算一次完整集合查询：走同一 `getPendingOrganizeBatch`，`signatureDocs` 被 `copyPendingOrganizeBatch` 丢弃。每次开批多一次 ≤2000 行 SELECT，无正确性影响 | `knowledge/host.ts:1056,273-278` | nit，可加 `includeSignature` 开关或 open 专用入口 |
| N-2 | 基线只在 peek 采样：peek→open 的一次 Worker 往返窗口内到达的新文档，会进入被停止的批次，并在停止后的释放链上相对旧基线被判为「新文档」而解闩。**与 M-1 的状态式裁定字面一致**（相对已记录基线确实出现了真实新文档），仅用户意图上略别扭，触发概率极低 | `organizer.ts:681-682` | 登记为语义边缘；可选在 `cancelForKb('user-stop')` 或 open 时补一次基线采样 |
| N-3 | DB 级签名测试只钉 retry 不变 + 无 LIMIT，未直接钉 `listPendingOrganizeDocs` 的 attempts≥3 / status / 0 切片排除（由共享片段 `ORGANIZE_PENDING_SQL` 的既有用例与夹具间接钉住） | `tests/huaanwork-host/knowledge-storage.spec.ts:527-556` | 覆盖精度 nit |
| N-4 | I-5 路由层缺「同 sha + **正确** cfg → `ok`」正向用例：若把透传值改成取自 `expectedSha256`（错源字段），因 cfg≠sha 恒 mismatch，现有断言仍全绿。主会话直读 `knowledge-routes.spec.ts:570-577` 确认 `ok` 分支不传任何 expected 哈希。比较语义本身已由 storage 层三条钉住，实际风险低 | `tests/huaanwork-host/knowledge-routes.spec.ts:561-601` | **已闭环（2026-11-28 owner 裁定后补）。** 四分支用例补「同 sha + 正确 cfg → `ok` 且 `chunks` 非空」。**变异验证：** 把 `knowledge-routes.ts:472` 的透传临时改成 `{ expectedExtractConfigHash: expectedSha256 }` 后，该用例实际变红（其余 16 用例仍绿）；恢复生产代码后复跑 17/17 通过，`git diff` 确认生产文件零改动 |
| N-5 | §7.4 引用的 `/tmp/m1-3-fix-typecheck.log` 为 **0 字节**，不含退出码标记，不能自证「退出码 0」。tsc 成功静默可解释空文件，且最终全门禁含 typecheck 腿，故不构成「未跑说成已跑」 | 评审文档 §7.4 L324 | 证据体裁小瑕；改引最终全门禁日志或补记 `GATE_EXIT=$?` |

另记：M-11 的回归是**作用域受控的源码文本钉**而非行为测试，§7.2 已如实如此描述，不构成声称失真。

### 8.5 主会话独立取证

- **门禁日志时间线核对**：`/tmp/m1-3-final-full-check.log` 共 2557 行、末行显式 `GATE_EXIT=0`，含 tsdown / vite v8.2.1 构建与 `verify-*` 各腿，`verify-profile-boot` 出现两次（对应 `verify:profile` 与 `verify:aa`），桌面 Vitest 为 354 文件 / 5259 用例通过。最后一次源码改动 mtime **18:45**，门禁日志 mtime **18:52**，提交时间 **19:10** —— 门禁跑的确实是提交进去的代码状态。
- **当前 HEAD 独立复跑**（日志 `/tmp/m1-3-review-6bd6ada3/recheck-*`）：`typecheck`（6 工程）退出码 **0**；桌面 Vitest **354 文件通过 / 4 跳过，5259 用例通过 / 15 跳过**，退出码 **0**；`@huaanwork/policy` 70 用例 68 通过 / 0 失败 / 2 跳过，退出码 **0**。与 §7.4 声称的数字逐项一致。
- **仍 PENDING**：真机/GUI、真实安装包与 afterPack 冒烟、Windows 验收。headless 通过不作为这些场景的替代证据。

### 8.6 最终评估（主会话复核后）

**能否合并：可以合并。**

**理由：** 原 6 条 Important 全部经独立对抗复核确认已修或已补测，且修复未削弱任何既有断言、未把测试改成适配实现；I-1 的行为修复经 12 个反例方向攻击后仍成立，三条新回归有真实判别力。完整 `corepack yarn check` 退出码 0 的落盘证据经时间线核对属实，主会话在当前 HEAD 独立复跑数字一致。**0 阻断、0 重要未修**；N-4 已按 owner 裁定补齐并经变异验证闭环，剩 M-1 进度分母待 owner 裁定（已于 §九 闭环）、4 条次要观察（N-1 / N-2 / N-3 / N-5）、台账已具名登记的延后 Minor，以及真机与打包验收 PENDING。

---

## 九、Owner 产品口径裁定落地与复验（2026-11-28）

按 owner 裁定在本分支直接关闭两项产品口径并同步规格与台账：

1. **M-1 单库整理批次进度（无分母整理态）：**
   - 删除宿主/线缆层伪 `1/1` 的 `organizeProgress` 与 `organizer.getOrganizeProgress`（`knowledge/types.ts`、`host.ts`、`organizer.ts`、`index.ts`、`rpc-types.ts`）。
   - `organizePhaseLabel`（`logic/knowledgeLogic.ts`）改为按 `phase === "organizing"` 渲染无分母的 `整理中`，进度由紧邻的精确计数 `待整理 N` 承载；`KnowledgeBaseView.tsx` 停止整理按钮禁用条件简化为 `maintenanceLocked || active.phase !== "organizing"`。
   - 规格回填至 `2026-11-24-knowledge-base-design.md` §9.4；移除两条过时 `getOrganizeProgress` 测试，补充整理中不含 `organizeProgress` 与无分母文案回归断言。
2. **库根级定位（`knowledge.reveal({ kbId })`）：**
   - `knowledge-routes.ts` 允许同时省略 `docId` 与 `relPath` 时解析已注册 `record.sourceDir` 的 `realpath` 并校验 `isDirectory()`，经原生窄能力仅调用 `shell.showItemInFolder(realSourceDir)`（绝不 `openPath`，不加写 ACL）；显式空串 `""` 仍按 `400 bad-request` 拒绝，显式 `docId`/`relPath`（含 `.`）继续严守 `isInsideDir + isFile()`，源目录消失报 `404 source-unavailable`，未装配原生能力报 `503`。
   - `KnowledgeBaseView.tsx` 右栏库级定位按钮删除 `revealFirstFile` 回退与额外 `knowledge.docs` 查询，改为 `revealSourceFolder` 直调 `knowledge.reveal({ kbId })`；单文档行保留 `revealDoc(docId)`。
   - 规格回填至 `2026-11-24-knowledge-base-design.md` §5.3 与 §9.3；补齐空库右栏定位、单文档行定位、路由根目录定位/空串/`.`/缺目录/503 与生产 `/huaanwork` prefix 接线测试。
3. **验证证据（TDD RED → GREEN + 完整无头门禁）：**
   - **RED：** 改写测试后在旧实现上观察到 6/6 预期失败（无分母文案、`organizeProgress` 残留、空库右栏定位、根目录 `reveal` 400 与 503 分支）。
   - **目标回归与 6 工程 typecheck：** 7 文件 155/155 通过，`dsh-plugin-huaanwork typecheck` 6 工程退出码 0。
   - **完整无头门禁：** `corepack yarn check` 退出码 **0**，日志 `/tmp/m1-3-owner-rulings-full-check.log` 末尾显式记录 `GATE_EXIT=0`（未并发其他含 `verify:aa` 命令）；桌面 Vitest 为 **354 文件通过 / 4 跳过，5259 用例通过 / 15 跳过**。
   - **仍 PENDING：** 真机/GUI、真实安装包与 afterPack 冒烟、Windows 验收（含 `knowledge.reveal` 文件与库根文件夹双路径真机实测）。

---

## 十、独立合入前代码评审（2026-11-29，基线 6cb8912142）

> 本节记录 `a3d9dc67af`（`master`）→ `6cb8912142`（分支 `HEAD`，28 commits，85 文件）全量对照 [2026-11-24-knowledge-base-design.md](../specs/2026-11-24-knowledge-base-design.md)（v2.5）与 [2026-11-25-knowledge-base-m1-3-session-mount-ui-citations.md](./2026-11-25-knowledge-base-m1-3-session-mount-ui-citations.md)（Tasks 0–9）的独立合入前评审结论。修复落地与复验见 §十一。

### 10.1 评审基线与判定结论

- **评审基线无头复验（`6cb8912142` 实跑，全部退出码 0）：**
  - `corepack yarn check:whitespace`、`check:layout`、`test:aa-connector`：退出码 **0**
  - `corepack yarn workspace @huaanwork/policy test`：**68 通过 / 0 失败 / 2 跳过**（70），退出码 **0**
  - `corepack yarn workspace dsh-plugin-huaanwork typecheck`（6 个工程）：退出码 **0**
  - `corepack yarn workspace dsh-plugin-huaanwork test`：**354 文件通过 / 4 跳过（358），5259 用例通过 / 15 跳过（5274）**，退出码 **0**
  - `/tmp/m1-3-owner-rulings-full-check.log`（时间线晚于 `6cb8912142` 源码/测试/规格改动）：`corepack yarn check` `GATE_EXIT=0`
- **评审判定：** **有条件合入（With fixes）** —— **0 Critical**，**11 Important**（`I-1`–`I-11`，其中 `I-10` 含 `I-10a` / `I-10b`），**13 Minor**（`M-1`–`M-13`）。未发现安全 fail-open、越权写入源目录或底层存储损毁缺陷，但 11 项 Important 涉及状态机、真实主路径契约或关键测试盲区，须修复后再合入 `master`。

### 10.2 Important 发现清单（11 项，优先级 1）

| 编号 | 模块 / 位置 | 问题描述与根因 | 计划处置 |
| :--- | :--- | :--- | :--- |
| I-1 | `knowledge/organizer.ts`（`observePendingSignature`、`runCandidate`、`cancelForKb`） | `user-stop` 抑制闩在两种真实时序下仍被解除并立即重启：1）活跃批次进行中同步新文档后用户点击停止，`cancelForKb` 未刷新停止时刻签名基线，结算释放槽位后的 `scheduleEvaluate()` 相对旧基线误判为新增工作而解闩重启；2）`await peekPendingOrganizeBatch` 期间到达 `user-stop` 时，返回后未先查 `cancelReasonByKb` 即调用 `observePendingSignature` 抹除刚挂上的闩，且继续走到 `admit`/`open`/`createAgent` | 优先修：在 `peek`/`open` 后立即检查 `cancelReasonByKb`；`user-stop` 退出与 `inFlight === undefined` 停止时受保护地采集当前权威待整理签名作为新基线 |
| I-2 | `knowledge/organizer.ts`、`host.ts`、`storage-db.ts`（`resetOrganizeFailures`） | 1）`autoOrganize: false` 库手动整理遇到并发满额进 `waiting-turn-slot` 跳过后，`releaseSlot → scheduleEvaluate()` 不带 `manualKbIds`，请求被静默丢弃且相位永久卡在 `waiting-turn-slot`；2）`startClaim` 续批也不带 `manualKbIds`，超 1 批（>10 份或 >80 KiB）手动整理在 Batch 1 后停止，且 `resetOrganizeFailures` 覆写 `updated_at = Date.now()` 把定向重试的 `docId` 排到旧待整理文档队尾；3）`waiting-turn-slot` / `blocked-*` 在 `inFlight === undefined` 的 `cancelForKb` 或 `autoOrganize: true→false` 时未清理，还连带抑制 `quarantined-errors` 派生 | 优先修：`organizer.ts` 维护持久化待续集合 `manualQueuedByKb`；取消/`userStopLatch`/`backoffBlocked` 早退与 `autoOrganize: true→false` 时清理过期整理相位；`resetOrganizeFailures` 保留原 `updated_at` 排序 |
| I-3 | `knowledge/session-store.ts`、`sessions.ts`、`index.ts` | 确定性默认会话（`fresh: false`，复用 `sessionIdFor(cwd)`）在同进程被删除后于空标签勾选知识库发首条消息（经 `session.send({ kbIds })` 直接发送），`sendToAgent` 在 `rememberSessionKnowledgeMount → setSessionKnowledge` 之前就执行 `dispatchAt` 与 `agent.followup`，致使期间工具追加的引用命中 `removedCitationFiles` 墓碑被静默跳过落盘；此外启动期 `pruneOrphanSessionKnowledge` 调用 `removeSessionCitations` 也会提前污染确定性会话墓碑 | 优先修：导出并在 `sendToAgent` 启动回合前（早于 `dispatchAt`/`followup`）同步退掉引用墓碑；`pruneOrphanSessionKnowledge` 删孤儿引用文件时不写进程期永久墓碑 |
| I-4 | `KnowledgeBaseView.tsx`、`KnowledgeBaseView.spec.tsx`（对照 `host.ts`） | 后端 `host.ts` 为 `docs/<docId>.md` 返回 `{ name: doc.relPath, displayName: doc.relPath, relPath: 'docs/<uuid>.md', isDir: false }`（`relPath` 为读取键），但前端 `WikiTreeNodes` 直接将 `node.relPath` 渲染到 `.kb-tree-path` 与 `title`，违反规格 §9.4「不显示 `<docId>.md`」；且 `KnowledgeBaseView.spec.tsx` 用反向假桩掩盖了该契约错位 | 优先修：`KnowledgeBaseView.tsx` 对 `docs/` 条目仅展示可读文档名/源相对路径且禁止在可见文本与 `title` 暴露 `docs/<docId>.md`，保持点击传给 `knowledge.wikiFile` 的加载路径不变，并按真实后端线缆格式改写单测 |
| I-5 | `logic/sessionChannel.ts`、`knowledge-chat-citations.spec.tsx` | `holdEarlyEvent` 将早到 `knowledge/citation` 存入 `buffered`，但 `takeEarlyPendingEvents`（排队或 D1 抢占出队窗口）完全缺少 `knowledge/citation` 保留分支，导致窗口内早到的实时引用被静默丢弃 | 优先修：`takeEarlyPendingEvents` 保留匹配 `pendingClientMessageId` 的 `knowledge/citation`（区分 `queue-start` 前后与窗口关闭），并补直接函数级单测 |
| I-6 | `knowledge/sync-engine.ts`、`host.ts` | `onIndexCommitted` 仅在 `settlePhase` 清掉 `progress` 并恢复 `watching` 后触发，`host.rebuild` 仅在成功完成时推送，导致进入 `syncing`/`rebuilding`、推进 `runtime.progress` 及后台进入 `watch-failed`/`source-unavailable`/`index-error` 时均不推 `knowledge/changed` | 优先修：为 `SyncEngine` 增加 `onStateChanged` 接至 `host.notifyChanged`（继续复用 200 ms 合并窗口），并在 `host.rebuild` 的 `finally` 中也通知状态变化 |
| I-7 | `KnowledgeBaseView.tsx` | `knowledgeChangeSignal` 仅重拉 `loadBases()`，同步/重建/重选源目录完成与后台 `knowledge/changed` 到来后「知识视图」与「文档与索引」标签页不自动刷新，仍停留空态或旧列表 | 优先修：对当前激活的 `wiki` / `docs` 标签监听 `knowledgeChangeSignal` 并在 `sync`/`rebuild`/`reselectSource` 后主动重拉 |
| I-8 | `KnowledgeBaseView.tsx`、`styles.css`、`styles.generated.ts` | 未实现规格 §9.4 要求的「1280 px 宽度下知识视图的树可以收起」，仅靠 `<= 900px` 媒体查询竖排 | 优先修：在知识视图标签加入目录栏收起/展开开关（`aria-expanded`、`收起目录` / `展开目录`）及单列网格样式，并重新生成 `styles.generated.ts` |
| I-9 | `KnowledgeBaseView.tsx`、`logic/knowledgeLogic.ts` | `maintenanceLocked` 仅判断组件局部 `busy !== null`：在 `phase === "rebuilding"` 期间切库或切到对话页再返回后维护按钮全部解锁；「重命名」与顶部重试/重选按钮也未受维护锁门控；`HUMANIZED_KNOWLEDGE_ERRORS` 缺 `knowledge-base-busy` 映射 | 优先修：`maintenanceLocked = busy !== null \|\| active?.phase === "rebuilding"`，同步锁定「重命名」与横幅操作按钮，并补充 `knowledge-base-busy` 中文映射 |
| I-10a | `WikiMarkdownView.tsx`、`App.tsx` | `WikiMarkdownView` 无条件向 `MarkdownDelegateProvider` 传递非空 `openFile`，使未传入 `onOpenWikiFile` 的右侧 `KnowledgeCitationPreview` 将 `INDEX.md`/`topics/*.md` 内部链接渲染成点击无反应的死按钮 | 优先修：`WikiMarkdownView` 仅在存在 `onOpenWikiFile` 时提供 `openFile` 回调，并补无回调渲染非按钮文本的单测验证 |
| I-10b | `App.tsx`（`changeKnowledgeMount`、`restoreSessionKnowledge`） | 连续快速修改会话挂载时 `changeKnowledgeMount` 缺少按 `tabId` 的请求序号守卫（旧响应或旧报错会覆盖/回滚新选择），且发起 `session.knowledge.set` 时未递增 `knowledgeEpochBySessionRef`，在途 `restoreSessionKnowledge` 可能覆写新挂载 | 优先修：引入 `knowledgeMountSeqByTabRef` 守卫提交与回滚，并在发起 `session.knowledge.set` 时递增会话 epoch |
| I-11 | `tests/huaanwork-host/knowledge-m1-e2e.spec.ts` | 真实 PDF 在 `sync-engine.ts` 常规 `sync` 与 `rebuild` 两条路径透传 `parsedPages`/`totalPages` 至 `documents` 行缺少测试断言覆盖 | 优先修：在 `knowledge-m1-e2e.spec.ts` 常规同步与重建索引场景中对 `compliance.pdf` 补充 `parsedPages` / `totalPages` 精确断言 |

### 10.3 Minor 发现清单（13 项：4 项本批优先级 2 同修，9 项延后登记）

| 编号 | 位置 | 问题描述 | 本批处置 |
| :--- | :--- | :--- | :--- |
| M-1 | `huaanwork-guardrails/skills.ts` | legacy `@agent` 包装在 `tools.schemas()` 之后才挂 `KB_QUERY_TOOLS`（与包路径及规格 §9.2 顺序相反；生产 `rc.1` 靠 pre-hook 兜住） | 延后登记 |
| M-2 | `KnowledgeBaseView.tsx` | 详情副标题同时拼 `{indexLine(active)} · {watchPaused ? ... : "监听中"}`，常态显示「监听中 · 监听中」，降级/断盘显示「… · 监听中」 | **优先级 2 本批修复** |
| M-3 | `logic/knowledgeLogic.ts` | `HUMANIZED_KNOWLEDGE_ERRORS["wiki-reset-pending"]` 仍为「知识视图正在重置，请稍后重试」，与 M-17「知识视图待重置」不一致 | **优先级 2 本批修复** |
| M-4 | `KnowledgeBaseView.tsx` | `organizeStateOf` 将 `skipped` / `error` 文档仍标为「整理：待整理」且可点「重试整理」 | **优先级 2 本批修复** |
| M-5 | `App.tsx`（`KnowledgeCitationPreview`） | Wiki 预览丢弃 `sourceUnavailable` 徽标、`reveal()` 缺 `seqRef` 守卫、「正在读取最新…」死文案 | 延后登记 |
| M-6 | `App.tsx`（`refreshKnowledgeBases`） | 每次刷新置 `knowledgeBasesLoading = true` 且缺序号守卫，后台刷新会闪现卸载已打开选择器 | 延后登记 |
| M-7 | `logic/knowledgeLogic.ts`、`WikiMarkdownView.tsx` | Wiki 链接 `%23` 先解码再切 `#` 与二次百分号解码（均 fail-closed，无安全绕过） | 延后登记 |
| M-8 | `knowledge/storage-db.ts`（`getChunkWithWindow`） | 缺 `ordinal <= ?` 上界且 `-0.5` 截断成 `-0` 逃过 `< 0` 检查 | 延后登记 |
| M-9 | `knowledge/sync-engine.ts` | `runtime.progress` 精度细节（重命名回退未同步增 `total`、重建循环提取前自增、`settlePhase` 早退未清 `progress`） | 延后登记 |
| M-10 | `knowledge/host.ts`、`knowledge-routes.ts` | `assertOrganizeAllowed` 漏掉 `assertNotDisposed()`；`knowledge.organize` 未先 `waitRegistryLoaded` | 延后登记 |
| M-11 | `organizer.ts`、`org-tools.ts`、`session-store.ts`、`wiki-read.ts` | `organizer.ts:806` 开批失败分支仍置 `scheduleNext = true`；`org-tools.ts` 未对 `processed` 去重；`session-store.ts` 队列键未统一 `resolve(profileDir)`；`wiki-read.ts` 存在重复分支 | I-3 顺带统一队列键规范化；其余延后登记 |
| M-12 | `App.tsx`、`KnowledgeBaseView.tsx`、`rpc-types.ts` | `restoreQueuedKbPick` 缺链式排队交接、删子任务/自动化运行未顺手清理会话知识内存态；切 Wiki 文件未清旧正文、`confirmRemove` `finally` 无条件清 `busy`；`RpcRequest["method"]` 未列 16 条新方法 | 延后登记 |
| M-13 | `knowledge-organizer.spec.ts`、`organizer-ref.ts`、`index.ts` | `knowledge-organizer.spec.ts` L279/L2116 含 2 个字面 `0x00` NUL 字节导致文本工具识别为二进制；`organizer-ref.ts:5` 与 `index.ts:366` 残留「列表进度」过时注释；工作区保留未跟踪的 `m2-0` spike 计划勿误提交 | **优先级 2 本批修复**（清理 NUL 字节与过时注释；保持 `m2-0` 文件原样不删不提交） |

---

## 十一、2026-11-29 评审修复落地与复验

> 本节记录按 §10.2（全部 11 项 Important）与 §10.3（优先级 2 的 4 项 Minor）依次修复后的实现摘要、回归覆盖、延后登记与最终完整门禁结果。

### 11.1 已闭环项与修复摘要

| 编号 | 实际修复内容 | 新增/更新回归验证 |
| :--- | :--- | :--- |
| I-1 | `organizer.ts` 在 `peekPendingOrganizeBatch` 与 `openOrganizeBatch` 后立刻检查 `cancelReasonByKb` 早退（先于 `observePendingSignature` / `admitKbOrganize` / `createAgent`）；新增 `captureUserStopBaseline` 与 `userStopCapturingGenByKb`，在 `user-stop` 停止退场（`releaseSlot` 前）与 `inFlight === undefined` 停止时采集停止时刻权威待整理基线，仅被停后真实新工作或手动请求解闩 | `knowledge-organizer.spec.ts` 新增 2 条测试：活跃批进行中同步新文档后 `user-stop` 仍保持抑制直至后续 `d3`；`peek` 异步窗口内到达 `user-stop` 绝不解闩也不调用 `createAgent`（均通过先红后绿） |
| I-2 | `organizer.ts` 新增持久化手动候选集合 `manualQueuedByKb`，拆出 `cancelForKbInternal(kbId, reason, preserveManualQueue)`：生产 `TurnScheduler` `onPreempt` 保留 `manualQueuedByKb` 以便前台完成后恢复，外部显式 `cancelForKb`（含单测直调 `'preempt'`）与非取消终止（空批 / `userStopLatch` / `backoffBlocked` / 模型异常 / 正常耗尽）均正确清理；在无在途批次的 `cancelForKb`、`userStopLatch`/`isBackoffBlocked` 早退，以及 `host.ts` `autoOrganize: true→false` 提交时清理过期 `waiting-turn-slot`/`blocked-*` 相位；`storage-db.ts` `resetOrganizeFailures` 不再覆写 `updated_at` | `knowledge-organizer.spec.ts` 新增 3 条、`knowledge-storage.spec.ts` 新增定向重试保序断言、`knowledge-lifecycle.spec.ts` 新增 `autoOrganize: true→false` 清过期相位断言（先红后绿） |
| I-3 | `session-store.ts` 导出 `retireSessionCitationTombstone`、按 `resolve(profileDir)` 规范化 `citationQueues` / `removedCitationFiles` 键（顺带关闭 `M-11` 队列键小瑕），并将 `pruneOrphanSessionKnowledge` 改用不登记永久墓碑的 `removeOrphanSessionCitations`；`sessions.ts` 增加按身份注销的 `setSessionCitationTombstoneRetirer` 并在 `sendToAgent` 调用 `dispatchExpertTeam` / `dispatchAt` / `followup` 前同步退墓碑；`index.ts` 生产接线与退场卸除 | `knowledge-session-store.spec.ts` 覆盖启动剪枝后重用同 id、直接 `retireSessionCitationTombstone` 及未规范化路径兼容；`knowledge-turn-freeze.spec.ts` 覆盖旧 disposer 保全与确定性会话经空标签发送重建时 `@`/回合内早期引用落盘 |
| I-4 | `KnowledgeBaseView.tsx` 新增 `wikiNodeDisplay` 与 `WikiTreeNodes`：保持传入 `knowledge.wikiFile` 的内部 `relPath` 加载键不变，对 `docs/` 节点仅展示可读文档名与 `displayName` 源路径，禁止将 `docs/<docId>.md` 写入文本或 `title` | `KnowledgeBaseView.spec.tsx` 按真实后端 `host.ts` 节点结构（`displayName: "reports/q4.md"`, `relPath: "docs/4f7c2a90-uuid.md"`）改写断言并验证 DOM 文本与 `title` 均不含 UUID 且点击仍请求真实 Wiki 路径 |
| I-5 | `logic/sessionChannel.ts` `takeEarlyPendingEvents` 补充 `knowledge/citation` 分支，按 `pendingClientMessageId` 保留 `queue-start` 前后窗口内的实时引用，并在 `queue-fail` 或下一回合开启窗口关闭后正确丢弃/截断 | `knowledge-chat-citations.spec.tsx` 直接调 `takeEarlyPendingEvents` 覆盖早到、窗内、异 `clientMessageId`、`queue-fail` 与跨窗口 5 种路径 |
| I-6 | `sync-engine.ts` 新增 `onStateChanged`（接 `host.notifyChanged` 并继续复用 200 ms 合并窗口），覆盖 `syncing`/`rebuilding` 相位切换、`runtime.progress` 推进，以及 `watch-failed`/`source-unavailable`/`source_restored`/`index-error`/`wiki-reset-pending`；`host.ts` 在 `rebuild` 的失败分支也触发统计刷新失败容错后的状态推送 | `knowledge-lifecycle.spec.ts` 验证后台 `watch-failed`、`syncing`/`rebuilding` + 进度、以及失败 `rebuild` 的实时 `onChanged` 推送；`knowledge-routes.spec.ts` 与 `knowledge-m1-e2e.spec.ts` 场景 6 的同批合并 1 帧断言保持全绿 |
| I-7 | `KnowledgeBaseView.tsx` 对当前激活的 `wiki` / `docs` 标签监听 `knowledgeChangeSignal`，并在 `runSync`、`runRebuild`（同步清旧已选 Wiki 正文与序号）、`reselectSource` 成功后主动刷新当前标签内容 | `KnowledgeBaseView.spec.tsx` 验证 `knowledgeChangeSignal` 递增与维护操作触发 Wiki/Docs 自动重拉 |
| I-8 | `KnowledgeBaseView.tsx` 与 `styles.css`（同步执行 `gen:styles` 更新 `styles.generated.ts`）增加 Wiki 目录栏 `收起目录` / `展开目录` 切换按钮（`aria-expanded`、`aria-controls`）及 `.kb-wiki.tree-collapsed` 单列样式 | `KnowledgeBaseView.spec.tsx` 验证收起/展开目录切换 DOM、类名与 `aria-expanded` 状态 |
| I-9 | `KnowledgeBaseView.tsx` 将 `maintenanceLocked` 扩为 `busy !== null \|\| active?.phase === "rebuilding"`，并将「重命名」、重选源目录与各横幅重试按钮纳入同一锁；`logic/knowledgeLogic.ts` 增加 `knowledge-base-busy` 人话映射 | `KnowledgeBaseView.spec.tsx` 验证切换/挂载到 `rebuilding` 库后「重命名」与全部维护按钮保持禁用；`knowledgeLogic.spec.ts` 验证 `knowledge-base-busy` 文案 |
| I-10a | `WikiMarkdownView.tsx` 仅在传入 `onOpenWikiFile` 时向 `MarkdownDelegateProvider` 提供 `openFile` 回调，避免只读引用预览出现无响应死按钮 | `WikiMarkdownView.spec.tsx` 验证不传 `onOpenWikiFile` 时相对链接渲染为纯文本而非 `<button>` |
| I-10b | `App.tsx` 引入按标签递增的 `knowledgeMountSeqByTabRef`（随 `pruneTabBookkeeping` 清理）并抽出 `executeKnowledgeMountSet` 守卫并发改选的提交与回滚，同时在发起 `session.knowledge.set` 前递增 `knowledgeEpochBySessionRef` | `knowledge-chat-citations.spec.tsx` 直接驱动 `executeKnowledgeMountSet` 验证慢请求晚到/晚错不覆写或误回滚新挂载且同步推高 epoch，并钉住 `App.tsx` 接线与 `pruneTabBookkeeping` 清理 |
| I-11 | `tests/huaanwork-host/knowledge-m1-e2e.spec.ts` 在场景 1 常规同步与场景 5 `host.rebuild` 恢复后对真实 `compliance.pdf` 断言 `parsedPages: 1`、`totalPages: 1` | `knowledge-m1-e2e.spec.ts` 两条链路实跑通过 |
| M-2 / M-3 / M-4 / M-13 | `KnowledgeBaseView.tsx` 新增 `detailStatusLine` 消除重复/矛盾副标题，`organizeStateOf` 对 `skipped`/`error` 返回 `"na"`（展示「整理：不参与」并禁用「重试整理」）；`knowledgeLogic.ts` 将 `wiki-reset-pending` 报错统一为「知识视图待重置，请重试继续完成」；清理 `knowledge-organizer.spec.ts` L279/L2116 的 2 个字面 `0x00` 字节及 `organizer-ref.ts:5`/`index.ts:366` 过时注释 | `KnowledgeBaseView.spec.tsx` 与 `knowledgeLogic.spec.ts` 更新并新增对应断言；`knowledge-organizer.spec.ts` 零 `0x00` 字节；`m2-0` 未跟踪文档保持原样 |

### 11.2 仍延后跟踪与真机 PENDING 项

- **延后 Minor（见 §10.3 与 `AGENTS.md` 台账）：** 2026-11-28 轮次的 M-4（删库不自动刷新独立 composer 目录）、M-6（未重启已删会话的进程期引用墓碑）、M-8（已受理未 claim 取消的 `pending` 条目残留）、M-12 弹窗硬化（Escape/`aria-modal`/焦点陷阱）、M-14 预览内联重试、未纳入 `tsconfig.tests.knowledge.json` 的历史 guardrails spec；2026-11-29 轮次的 `M-1`、`M-5`–`M-10`、剩余 `M-11`（`organizer.ts` 开批失败 `scheduleNext`、`org-tools.ts` `processed` 去重、`wiki-read.ts` 重复分支）与 `M-12`。
- **真机 / 打包验收 PENDING：** macOS / Windows 打包环境 `node:sqlite`/FTS5/Workers/asar（含 `afterPack` 损坏 `.asar` 源文档冒烟与打包应用整理槽端到端）、Windows 暂停→移动→重绑、1280 px 三栏+目录收起+输入区换行、引用预览、`knowledge.reveal`（单文件与库根文件夹）及 R-4 休眠唤醒时序。

### 11.3 修复后复验与完整无头门禁

- **目标测试、策略测试与 6 工程类型检查（全部退出码 0）：**
  - Step 2 宿主整理/存储/生命周期 3 套件（103/103 通过）；Step 3 宿主会话存储/冻结/生命周期/路由/E2E 5 套件（97/97 通过）；Step 5 客户端/生产接线/路由契约 7 套件（231/231 通过）；`corepack yarn workspace @huaanwork/policy test`（68 通过 / 0 失败 / 2 跳过）；`corepack yarn workspace dsh-plugin-huaanwork typecheck`（6 工程 0 错误）。
- **完整无头门禁（`corepack yarn check`）：** 串行复跑退出码 **0**，日志 `/tmp/m1-3-review-fixes-full-check-2.log` 末尾显式记录 `GATE_EXIT=0`（未并发其他含 `verify:aa` 门禁）；`dsh-plugin-huaanwork` Vitest 为 **354 文件通过 / 4 跳过（358），5273 用例通过 / 15 跳过（5288）**（较基线 `5259` 净增 14 个回归用例），其余 workspace 测试（`dsh-community-market` 13 文件 / 303 用例、`market-server` 14 文件 / 244 用例、`update-server` 5 文件 / 88 用例、`agent-catalog-server` 7 文件 / 112 用例及全部 `node --test` 与架构/空白/双语检查）均 0 失败。
  - 首轮全量跑 `/tmp/m1-3-review-fixes-full-check.log`（`GATE_EXIT=1`）仅在未修改的无关测试 `tests/huaanwork-host/agent-package-runtime.spec.ts:370` 出现单次端口文件竞态抖动（`expected [ 63618 ] to deeply equal [ +0 ]`，其余 353 文件 / 5272 用例通过）；串行复跑后清零通过。
- **复验判定：** 无头代码基准已满足合入 `master` 质量要求（`0 Critical`、`0` 未闭环 `Important`；其余非阻塞 `Minor` 与真机/打包验收 PENDING 项已同步登记于 §11.2 与 `AGENTS.md`）。

---

## 十二、macOS 真机与打包验收（2026-11-29）

### 12.1 被测基线、隔离与产物

- **被测对象不是纯 HEAD：** 分支 `feat/knowledge-base-m1-3-session-mount-ui-citations`，HEAD `6cb8912142`，连同当前未提交的 §十一修复一起验收。完整 `git diff` 的 Git blob 指纹为 `dde1480b0ba2378807c0e403de37ffe96e363793`，补丁 SHA-256 为 `1f5e3c332d22fc421281b91cf47e17eb235d619115587bacc396942b8ae1fbc5`；构建前后与走查结束时（追加本节前）的 diff 指纹一致；追加本节后产品源码/测试补丁仍与原始补丁逐字一致（SHA-256 `3a38fe785e73eeaa9d95a3697329199ee13c0364f9617e56ed306d84cecb9428`），未整理、暂存或提交用户改动。
- **真实打包产物：** `dsh-plugin-huaanwork/dist/mac-smoke/HuaAnWork-0.1.8-universal.dmg`，SHA-256 `2daf3b41ddfffac49cf8b55c74e55f77da230f04df2fb6c1f5b09600b34702cd`。构建、`afterPack`、DMG 挂载校验总命令退出码 **0**，日志 `/tmp/m1-3-real-acceptance-20261129/package.log` 末尾 `PACKAGE_EXIT=0`。
- **隔离边界：** 所有 GUI 与真实模型验收均使用临时 `DSH_HOME=/tmp/m1-3-real-acceptance-20261129/runtime/dsh-home` 和独立 `userData`；只复制生产配置，不复制生产会话/项目/任务/知识库注册表。临时 Profile 的默认模型改为 `deepseek-chat`，未改生产设置，未安装或替换 `/Applications`。
- **运行路径说明：** 独立底层冒烟从 DMG 挂载后复制的应用运行。GUI 主走查使用同一构建的 `dist/mac-smoke/mac-universal/HuaAnWork.app`，因为 `/tmp` 副本出现 `sandbox_extension_issue_file...Operation not permitted`；换到工作区打包路径后这些错误消失。两者都是 `asar:false`、真实 `utilityProcess.fork` Host 的打包应用，不是开发实例。

### 12.2 逐项实测结果

| 验收项 | 结果 | 实测证据 |
| --- | --- | --- |
| 打包 `node:sqlite` / FTS5 / Storage Worker / Extraction Worker / `disableAsarArchiveView` | **PASS** | `afterPack` 随打包成功；随后从 DMG 副本独立运行 `lib/packaged-runtime-smoke.js`，退出码 **0**、输出 `DSH_PACKAGED_RUNTIME_OK`，实际完成损坏 `.asar` 源文档提取、中文 CID PDF 提取、SQLite 入库与中文 FTS5 命中。日志 `/tmp/m1-3-real-acceptance-20261129/standalone-smoke.log`。 |
| 1 秒退场预算 | **PASS** | 两个知识库 Worker `disposeMs=1.4`；含真实 watcher 与引用会话的打包应用两次真实 `Cmd+Q` 分别 **216 ms / 305 ms** 退出，后台命令均退出码 0。 |
| 新增、修改、重命名、删除的防抖与事件汇总 | **PASS** | 六文件新增在 1 秒时无事件，约 **3.43 秒**后只新增 `sync_completed(count=6)`，不逐文件刷屏；同批修改/删除正确。首个组合批有两条消失路径，按设计不做重命名猜配；随后单独一对一重命名产生 `file_renamed`，`docId=f08824cd-22d0-4ecf-ad7b-a101ff8b7b07`、SHA 均保持不变。事件页同步展示汇总与分组。 |
| 1280 px 三标签、目录收起与 composer；320 px 折行 | **PASS（DOM/几何判据）** | 1280 px 下「知识视图 / 文档与索引 / 整理事件」均可操作；「收起目录」实际切到 `tree-collapsed` 单列，展开恢复。真实 CDP 同会话设置 320 px 后 `innerWidth=320`、`scrollWidth=320`、`flex-wrap=wrap`，发送按钮与「知识库 (1)」均在视口内。截图已保存，但本会话 Read 不支持视觉读图，故不把截图当作人工视觉审查。 |
| 真实检索引用与右侧预览 | **PASS** | 临时 Profile 使用真实 `deepseek-chat`；用户回合实际调用 `kb_search`，正确回答「极光-7319」，落盘 2 条带 `sha256` / `extractConfigHash` 的 chunk 引用。点击 `starbridge.md` 后右侧显示命中切片、全文检索标记与定位按钮。会话 `huaanwork-72e87696ccf04874-e364ad08`。 |
| 应用重启后的历史引用与源文档变更回落 | **PASS** | 真实退出并重启同一隔离 Profile，重开历史后挂载数与 2 条引用恢复，旧引用可正常打开。追加 `starbridge.md` 并真实重索引后，旧芯片显示「内容已更新，已回落显示保存时的摘录」及原摘录；预览内定位仍选中当前源文件。 |
| `knowledge.reveal` 单文件与库根目录 | **PASS** | 单文件路径与引用失配回落页均让 Finder 选中 `/private/tmp/.../source/starbridge.md`；库根按钮让 Finder 选中 `/private/tmp/.../source/`。前台进程为 Finder，CotEditor 无新增窗口，符合只定位不打开文件。 |
| 打包应用整理槽端到端 | **PASS** | 手动整理 7 份文档，`organize_started → organize_completed` 用时 **23.829 秒**，生成 `INDEX.md`、2 个专题与 7 篇文档 Wiki；待整理归零。`session.list` 只有 2 个用户会话，无内部整理会话；界面无伪 `1/1`。Wiki 树只显示可读源文件名，不暴露 `docs/<uuid>.md`，正文摘要/表格/关联可打开。 |
| R-4 macOS 休眠唤醒与看门狗 | **部分通过，保留可观测性边界** | 真实电源日志：**09:21:08** 开始单文档整理，**09:21:13** 进入 Sleep，**09:21:50** HID 唤醒（约 37 秒），**09:21:57** `organize_completed`，无 `knowledge-organize-idle-timeout`；唤醒后 Host `phase=ok`、`/status ready=true`。实现没有直接记录 `noteSystemResume().touch()` 的时间戳，因此「powerMonitor → 看门狗 touch → 对账」的源码顺序有证据，但真机回调级先后时间线不能仅凭上述结果宣称完整证明。 |
| Windows 全部真机项 | **BLOCKED** | 本会话只有 macOS arm64，没有 Windows 主机；Windows 打包运行时、暂停→移动/重命名→重绑、文件锁、UI/reveal 与 R-4 均未执行，不以 macOS 或无头测试替代。 |

### 12.3 新发现：既有断线误报（非本分支引入，但本分支仍可复现）

- **现象：** R-4 唤醒后，已完成的历史会话新增「执行进程已结束。结果可能不完整。」脚注，并曾观察到「会话已失败」横幅；Host 实际已恢复为 `phase=ok`，状态路由 200/`ready=true`，知识库整理也正常完成。
- **根因定位：** `client-huaanwork/api.ts` 的 WebSocket `onclose` 对任意断线调用 `onSidecarExit({ready:false})`；`App.tsx` 的 `onSidecarExit` 对所有非空标签调用 `hostExitNotice(false)`，写入失败脚注并把 `sessionFailed=true`。重连后的 `sidecar/status ready=true` 只清 `sidecarDead`，不清这个失败标记。Git blame 显示这两条路径来自 2026-09/2026-10 的既有提交，不是知识库 M1-3 新增代码。
- **处置边界：** 本轮按 Task 9「R-4 只采集证据，不改唤醒实现」的要求，没有擅自修改该生命周期行为。建议另开生命周期修复任务，用真实断线/重连与已完成会话做回归，区分“Host 进程真退出”与“短暂 socket 断开”，并在恢复后清除误报状态。

### 12.4 环境异常与证据边界

- 新建知识库的源路径输入为 `readOnly`，不能伪填成正常 UI 输入。当前 CDP 启动方式下，macOS Open/Save Panel 服务进程会创建，但面板没有 AX window、不能接管焦点，键盘会落回渲染页；提前激活应用后仍复现。因此本轮通过真实同源 `knowledge.create` 路由建立隔离库，**原生目录选择器不记 PASS，也不据此直接判产品 FAIL**；需在正常人工启动的安装包上单独复核。
- 文件新增通过真实文件系统复制触发，验证的是生产 watcher/防抖/提取/入库链路，**不宣称执行了 Finder 鼠标拖拽手势**。直接 Finder AppleEvent 初次超时（-1712），System Events 可用；实际 reveal 后 Finder 选择读取成功。320 px 首轮读数因 CDP 短连接导致视口覆盖随断开恢复而无效，已在同一 CDP 会话内重测并覆盖截图，没有把无效读数纳入结论。
- 截图 `00-boot.png` 至 `07-knowledge-events.png`、矩阵 `matrix.json`、各同步/整理/R-4 JSON 与日志均位于 `/tmp/m1-3-real-acceptance-20261129/`。含复制密钥的临时 Profile、应用副本与冒烟 home 已删除；公开 Host/main 日志、引用记录和事件分别保存为 `host.log`、`main.log`、`citation-record.json`、`session-knowledge.json`、`knowledge-events.jsonl`。本轮未创建任何 Git 提交；仅追加本节验收记录并同步台账，未改动产品源码或测试。

### 12.5 验收判决

**macOS 的 M1-3 核心真机链路通过；整个 M1-3 跨平台真机验收尚不能宣告完成。** 剩余是 Windows 全项、R-4 的直接看门狗时间戳证据、原生目录选择器的正常安装包复核，以及 §12.3 的既有断线误报独立处置。上述边界不否定本轮已实测通过的打包 Worker、同步、真实引用、历史回落、双路径 reveal、三标签/窄宽与整理槽结果。

---

## 十三、推送前终审（2026-11-29，基线 `c512e33005`）

> 本节记录 `a3d9dc67af`（`master`）→ `c512e33005`（分支 HEAD，30 commits，86 文件，+20806/−282）的推送前终审。评审采用两路独立代理（计划对齐评审 + 交付风险对抗审计）加主会话独立取证；两路代理互不读取对方结论。评审时分支未推送（`git ls-remote --heads origin <branch>` 为空）、无 PR、工作树干净。

### 13.1 判定

- **0 Critical；0 项未闭环运行时 Important。**
- **1 项 Important（仅文档一致性）：** `docs/superpowers/plans/2026-11-25-knowledge-base-m2-0-legacy-office-spike.md` 已在 `c512e33005` 有意提交（提交正文第 4 条明示），但本文件 §10.3 `M-13` 与 §11.1 仍写「勿误提交 / 保持未跟踪」，§10 头部「范围外：未跟踪文件」亦已过时。该文件内容无害（纯选型计划，无密钥/内网地址），且 `docs/superpowers/plans/` 下全部 knowledge 计划本就跟踪；**以本节为准更正口径：文件保留跟踪，不改代码、不改提交**。若 owner 希望恢复未跟踪状态，推送前 `git rm --cached` 即可。
- **9 项非阻塞 Minor（`F-1`～`F-9`）** 已登记 `AGENTS.md` 台账与 §13.5。
- **结论：达到无头交付质量基准，可推送并开 PR。** 跨平台真机验收仍未完成（§13.6），不得对外宣称 Windows/全平台真机通过。

### 13.2 独立取证（主会话实跑）

- **完整无头门禁：** HEAD `c512e33005` 上串行执行 `corepack yarn check`，退出码 **0**，日志 `/tmp/m1-3-push-final-check.log` 末尾显式记录 `GATE_EXIT=0`（未并发其他含 `verify:aa` 门禁）。覆盖 `check:whitespace`、`check:layout`、`test:aa-connector` 与全部 workspace `check`（build + typecheck + test + `verify:closure/bundled/cli/loader/profile/host/expert-team/aa/licenses/operations`）。
  - `dsh-plugin-huaanwork`：**354 文件通过 / 4 跳过（358），5273 用例通过 / 15 跳过（5288）**；6 工程 typecheck 0 错误；`dsh-community-market` 13 文件/303 用例、`market-server` 14/244、`update-server` 5/88、`agent-catalog-server` 7/112 均全过。
- **验收补丁一致性：** `git diff 6cb8912142 c512e33005 -- dsh-plugin-huaanwork packages` 的 SHA-256 为 `3a38fe785e73eeaa9d95a3697329199ee13c0364f9617e56ed306d84cecb9428`，与 §12.1 记录的「真机验收依据的产品源码/测试补丁」逐字一致 —— macOS 打包验收覆盖的正是本次将推送的代码。
- **提交卫生：** 86 个变更文件 NUL 字节 0；新增 `.skip/.only/.todo` 0；`src` 无新增 `console.log/debugger`；无二进制/大文件；密钥特征扫描 0 命中；无文件模式异常；`git diff --check` 无空白错误。
- **§11/§12 数字可信度：** §11.3 的 5273/15 与本次实跑一致；§12.1 补丁指纹与提交内容一致；§12 的 macOS 逐项数字（Worker dispose 1.4 ms、Cmd+Q 216/305 ms、37 s 睡眠恢复）仅有文档记录、无法从仓库复现，本次不重新背书。

### 13.3 运行时安全与正确性核实

两路评审与主会话抽验均未发现安全 fail-open、越权写入源目录或底层存储损毁：

- **reveal：** `knowledge-routes.ts:159-208` 双侧 `realpath` + `isInsideDir` + `isFile/isDirectory`；`docId` 经存储解析；native 侧仅 `shell.showItemInFolder`（`electron-runtime.ts:963-966`），knowledge 路径全仓无 `openPath`；`knowledge-routes.spec.ts:823-878` 真起 harness、真建库外软链、真断言原生调用次数。
- **wiki-read：** 拒绝绝对路径/盘符/NUL/`.`/`..`/空段，逐段 `lstat` 拒绝软链，256 KiB 上限，I/O 异常收敛 `file-missing`（fail-closed）。
- **SQL/FTS：** 用户数据全参数化；FTS 词元受限于 `\p{Script=Han}+|[A-Za-z0-9_]+` 后整体加双引号（`tokenizer.ts:105-124`），无法注入；`ORDER BY` 均为字面量，`LIMIT/OFFSET` 绑定并 `clampInteger`。
- **不写源目录：** 全部写入落在 `<profileDir>/workspace-knowledge/<kbId>`；源目录只读（`safe-read` `O_NOFOLLOW`、目录数/文件大小上限）；`paths.ts:323-325` 拒绝与 profile 重叠（含祖先）。
- **客户端：** `client-huaanwork/` 零 `process.` 引用、零 `dangerouslySetInnerHTML`；链接白名单只放行 `#L<n>`。
- **生命周期与迁移：** interval/stagger/stable 定时器清理、Worker 预算 terminate、1 s 退出预算、`cancelAll` 等在途结算；存储仅 `CREATE ... IF NOT EXISTS` + `PRAGMA table_info` 守卫的加列，无 DROP；0 库惰性启动、旧 profile 无 knowledge 目录可干净启动。
- **策略：** `packages/huaanwork-policy/src/decide.ts:153-166` 未挂载 `kb_*` 即 deny、绝不送审批，有测试。

### 13.4 对既有评审的纠偏（主会话独立核实）

1. **对抗审计报告称「`AGENTS.md` 台账包含『`m2-0` 保持未跟踪』」不成立：** `AGENTS.md` 的 M1-3 行未提 `m2-0`；该措辞只存在于本文件 §10.3/§11.1。事实性矛盾成立，但归属需更正（见 §13.1）。
2. **`I-4` 的闭环范围：** §11 的 `I-4` 只承诺 Wiki 树节点不暴露 `docs/<docId>.md`，该承诺已兑现；`WikiMarkdownView` 顶栏与引用预览头的 docId 回退属于其它展示面，不在 `I-4` 原范围，登记为 `F-1`，不推翻 `I-4` 闭环结论。
3. **§12.3 断线误报：** 确为非本分支引入的既有缺陷，保留为独立生命周期修复任务，不纳入本分支阻塞项。

### 13.5 Minor 登记（`F-1`～`F-9`，均非阻塞）

| 编号 | 位置 | 问题 | 建议 |
| :--- | :--- | :--- | :--- |
| F-1 | `WikiMarkdownView.tsx:68`、`App.tsx:7235` | 顶栏在 `frontmatter.relPath` 缺失时回显 `docs/<docId>.md`；引用预览头直接显示 `citation.wikiPath`。规格 §8.3 要求卡片 frontmatter 含 `rel_path`，但 `organizerPrompt`（`organizer.ts:246-258`）未要求、`kb_org_mark_organized` 未校验 frontmatter | `host.readWikiFile` 对 `docs/<docId>.md` 经 `getDoc` 回填可读 `relPath`，或在视图侧用树节点 `displayName` 覆盖；整理提示词补一行 frontmatter 要求 |
| F-2 | `KnowledgeBaseView.tsx:1075,1243` | `maintenanceLocked` 在 `phase === "rebuilding"` 期间禁用只读的库根/单文档定位按钮 | 将 reveal 从维护锁排除（`busy === "reveal"` 已足够） |
| F-3 | `organizer.ts:1106-1108` | 维护取消（同步/重建）以 `preserveManualQueue=false` 清 `manualQueuedByKb`；`autoOrganize:false` 库点击「整理待处理」后再触发同步/重建，排队请求被静默丢弃 | 维护取消保留手动队列，或在 UI 明确提示需重新发起 |
| F-4 | `App.tsx:2524-2527`、`KnowledgeBaseView.tsx:459,555` | `knowledge/changed` 不带库过滤，任何库的帧都自增全局信号，`loadBases` + 激活标签重拉（Wiki 树逐卡 `getDoc`、Docs 200 行）随之全量执行；大库首次同步期间可能每秒数次全扫描 | 按 `knowledgeBase.id` 过滤，或页内加 300–500 ms 防抖 |
| F-5 | `logic/knowledgeLogic.ts:67-85` | `knowledge-base-not-found` / `knowledge-base-deleting` / `knowledge-base-limit-reached` / `knowledge-unavailable` 未入 `HUMANIZED_KNOWLEDGE_ERRORS`，真实路径回落英文原文 | 补四条中文映射 |
| F-6 | `wiki-read.ts:148-169` | 逐段 `lstat` 后正文用裸 `readFile()`，未如 `safe-read.ts:266-310` 用 `O_NOFOLLOW` + `(dev,ino,size)` 复核；同用户进程可在窗口内换软链读库外内容 | 复用 safe-read 打开方式，或注释显式记为已知取舍；归安全加固波 |
| F-7 | `storage-client.ts:224-228` | `closeKb` 先 `openedKbs.delete` 再 `await` Worker 关闭；关闭失败后库不再自动重开，后续稳定报 `index-error`（fail-closed，窄窗口） | 成功返回后再删映射 |
| F-8 | `knowledge-routes.ts:150-152` | `isInsideDir` 为大小写敏感前缀比较；大小写不敏感卷上注册大小写与 `realpath` 归一不一致时，合法目标被 400 拒绝（假阴性，非逃逸） | 与 `paths.ts:264` 的折叠口径统一 |
| F-9 | `knowledge-routes.ts:199-201` | `realpath` 的 EACCES/EIO 一律折叠为 404 `file-missing`，掩盖真实原因（可观测性，非安全） | 区分错误码或补日志 |

### 13.6 仍 PENDING / 证据边界

- **Windows：** 打包运行时、暂停→移动/重命名→重绑、文件锁、UI/reveal、R-4 全部未执行，不以 macOS 或无头测试替代。
- **R-4：** macOS 实测休眠 37 s 后恢复完成，但 `noteSystemResume().touch()` 等直接看门狗回调时间戳仍未记录。
- **原生目录选择器：** 正常人工启动安装包下未复核。
- **真实模型引用端到端与 macOS 打包数字：** 仅有 §12 文档记录，本次未复跑。
- **不得宣称：** Windows/全平台真机验收通过、R-4 证据完整、原生选择器已验证。

### 13.7 终审判决

**达到无头交付质量基准；可推送并开 PR。** 合并 `master` 前只需 owner 对 `m2-0` 文档口径做一次确认（保留跟踪并接受 §13 更正，或 `git rm --cached`）；`F-1`～`F-9` 与 §11.2 既有延后项进入后续 UI/安全加固波，Windows、R-4 与原生选择器按 §13.6 继续跟踪。
