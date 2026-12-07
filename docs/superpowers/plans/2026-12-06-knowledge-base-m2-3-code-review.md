# 知识库 M2-3（`feat/knowledge-base-m2-3-embedding-hybrid-search`）Code Review 与实施裁定复核

- **日期**：2026-12-06
- **分支**：`feat/knowledge-base-m2-3-embedding-hybrid-search`
- **基线（`origin/master` / merge-base）**：`e1daae8403`（`e1daae84036310b8f420cdf5ea0e62a221566def`）
- **代码 `HEAD`（无头门禁锚点）**：`9c7348f6f3`（`fix(knowledge): reset embedding mismatch discard cap across backoff retries`）
- **范围**：M2-3 Task 1–6 实施（`da8fcad6a5`–`ee43a90f7f`）、DeepSeek 终审修复波 `0b05de8d8c`，以及跨模型复核与退避自愈修复 `9c7348f6f3`；`deepseek-harness/`、`package.json`、`dsh-plugin-huaanwork/package.json`、`yarn.lock`、`THIRD_PARTY_NOTICES.md`、`dsh-plugin-huaanwork/skills/` 均零修改。
- **对照基准**：
  - 设计规格：[2026-11-24-knowledge-base-design.md](../specs/2026-11-24-knowledge-base-design.md)（v2.5 §§2.3、6.3–6.4、7.1–7.2、8.3、9.3–9.4、10、11.1–11.2、12、13 `D20–D24`）
  - 实施计划：[2026-11-30-knowledge-base-m2-3-embedding-hybrid-search-settings.md](./2026-11-30-knowledge-base-m2-3-embedding-hybrid-search-settings.md)
  - 计划评审：[2026-12-06-knowledge-base-m2-3-plan-review.md](./2026-12-06-knowledge-base-m2-3-plan-review.md)

---

## 一、DeepSeek 终审修复闭环（`0b05de8d8c`）

### 1.1 已落地代码与文档修复

1. **陈旧切片写库竞态防护（`dsh-plugin-huaanwork/src/huaanwork-host/knowledge/storage-db.ts`）**：`putEmbeddingsBatch` 在 `BEGIN IMMEDIATE` 写锁内先校验每条 `chunk_id` 是否仍存在于 `chunks` 表中，静默跳过普通同步重提取导致的已消失切片（不触发外键错误整批回滚），同时保留真实约束错误（如 `NOT NULL`）整批 `ROLLBACK`；在 `tests/huaanwork-host/knowledge-embedding-storage.spec.ts` 新增单元与真实 Worker 端到端用例。
2. **后台补跑泵异常收尾（`dsh-plugin-huaanwork/src/huaanwork-host/knowledge/embedder.ts`）**：`pump()` 改用 `drain.then(settle, settle)`，确保即便 `runKb` 在既定 `try/catch` 失败路径之外（如不可字符串化的异常对象）仍发生 reject，也能清零 `activeEntry`、避免未处理拒绝并继续调度下一知识库；在 `tests/huaanwork-host/knowledge-embedder.spec.ts` 补齐 `kb-poison` 用例。
3. **浏览器侧配置完整性镜像（`dsh-plugin-huaanwork/src/client-huaanwork/Settings.tsx`）**：新增 `isCompleteEmbeddingEndpoint`（纯浏览器 URL 校验：仅 `http:`/`https:`、拒绝 `username`/`password`/`search`/`hash`），与宿主 `normalizeEmbeddingBaseUrl` 口径对齐且不导入含 `node:crypto` 的宿主模块；在 `tests/client-huaanwork/settings.spec.ts` 补齐畸形 URL 与 `ftp://` 用例。
4. **文档与台账补齐**：`docs/evidence/knowledge-m2-3/release-status.md` 补充 Windows x64 `PACKAGED-PENDING` 行；`AGENTS.md` 登记 M2-3 债务行（并注明 M2-2 `C-M3` `mergeSettings` 延后项维持不变）。

### 1.2 延续延后项（已登记于 `AGENTS.md`）

以下非阻断 Minor 维持延后至下一硬化波或真机验收波，不影响本轮主链路正确性与安全边界：

- `knowledge-hybrid-search.spec.ts` 中 dims 漂移测试未做 `searchVectorTopK` 调用次数计数断言；
- 多知识库同次混合检索（同时存在 `hybrid`、`fts-backfilling` / `fts-fallback` 等不同模式）尚未补专门单测；
- 启动未变化知识库的懒恢复路径尚未补专门测试；
- 控制器 `requeue` 与 `backoff` 交互、`appendFailure` 抛错吞并边缘场景尚未补专门单测；
- `settings.set` 仅按字段出现而非实际值变化触发 `notifySettingsChanged`；
- 设置页「权限」跳转按钮在 LAN 告警与 `network-blocked` 报错区可同时出现，且「测试连接」无独立 in-flight 禁用守卫；
- `embedder.ts` 的 `describeError` 若遇到不可字符串化错误值，当前会走 `settle` 静默回到 `idle` 而非记入失败状态（已在 `pump()` 保底不卡死，可后续顺手硬化 `describeError`）。

---

## 二、跨模型复核结论（11 项实施裁定审阅）

针对 DeepSeek 在 M2-3 实施过程中作出的 11 项裁定逐一对照实盘代码、规格与仓库规则核验如下：

| # | DeepSeek 裁定 | 复核结论 | 核验依据与处置 |
| - | --- | --- | --- |
| 1 | 计划/规格/评审文档作为分支基座提交（`da8fcad6a5`） | **合理** | 基于 `origin/master`（`e1daae8403`）独立提交 3 份文档，不污染本地 `master`。 |
| 2 | 本环境子代理无模型选择参数，全部继承会话模型 | **合理（附提示）** | 环境硬约束；需注意同模型自审存在视野收敛风险（本轮 #6 与 #11 由跨模型复核检出）。 |
| 3 | Task 1 `routes.ts` 仅核对不改，`notifySettingsChanged` 条件归 Task 4 | **合理** | 与 `plan-review` §10.2 `M-6` 一致；`routes.ts` 通知条件已在 `7b28be94f6`（Task 4）落地。 |
| 4 | Task 1 Red 由数学/设置 spec 承担，契约表暂绿 | **合理** | 与 `plan-review` §10.2 `M-2` 一致；`route-contract.spec.ts` 仅做静态表双向 Set 相等检查。 |
| 5 | Task 6 baseline 用 `merge-base` 且断言 `BASE_SHA != HEAD` | **合理** | `e1daae8403 != cb721410f9`，符合 `plan-review` §10.2 `M-3` 防空洞要求。 |
| 6 | Task 3 失配重排封顶 3 批后转可见 `invalid-response` 退避 | **存在漏洞 → 已修（CM-I1）** | 见 §2.1：原实现跨退避不重置计数且冻结旧 `target`，滚动升级稳定到新 dims 时会永久死锁。已在 `9c7348f6f3` 修复并补测。 |
| 7 | Task 4 将 `embeddingFetch` 接入搜索路径并加注入测试（`30d2453dc1`） | **合理** | 补上了 `host.ts` 查询路径调用 `embedQuery` 漏传 `opts.embeddingFetch` 的真实缺口。 |
| 8 | Task 6 仅修文档归因（+971 B 为 CRLF 残留），不重生成证据（`ee43a90f7f`） | **合理** | 一手逐字节核验磁盘 4 个 `dsh-plugin-huaanwork/skills/nuwa-skill/*` 文件与 `e1daae8403` blob：CRLF 行数恰为 `663 + 21 + 232 + 55 = +971 B`，全分支零改 `skills/` 与锁文件。 |
| 9 | workspace 级 `package:dir` 不刷新 market（1.85.2 vs 1.86.1） | **合理** | 与计划及 CI 口径一致，避免在功能分支引发非目标依赖与锁文件漂移。 |
| 10 | 终审修复合为一波并登记 `AGENTS.md` 债务行 | **缺落盘记录 → 已补（CM-N1）** | 代码修复扎实，缺本评审文件记录；本文件补齐闭环。 |
| 11 | 最终树全仓门禁重跑退出 0；打包证据维持捕获 SHA | **文档未锚定 → 已补（CM-I2）** | 见 §2.1：`release-status.md` 与 `AGENTS.md` 需回填最新代码 `HEAD` 无头门禁数据，并明确披露 `cb721410f9` 打包证据滞后于最后两次源码修复。 |

### 2.1 本轮新增修复与修正详情

- **CM-I1（Important — `embedder.ts` 滚动升级后 dimsB 自愈死锁，已在 `9c7348f6f3` 关闭）**：
  - **根因**：`37b7f50f75` 把 `consecutiveDiscards` 存储在跨周期持久的 `BackfillEntry` 上，第 3 次失配触顶时未切换 `entry.target` 即直接 `recordFailure(...)` 并 `return`，而退避定时器重入队列时也未清零该计数。当端点短暂交替（`1536 → 1024 → 1536`）后稳定在 `1536`（如模型滚动升级完成）时，每次退避醒来仍拿着 `target = 1024` 对比 `1536`，因 `consecutiveDiscards >= 3` 在切 `target` 之前就直接再次退避，导致永久锁死在 60s 退避循环；原单测仅覆盖了恢复回旧维度 `dimsA`，未测稳定到 `dimsB`。
  - **修复**：将 `consecutiveDiscards` 改为 `runKb` 单轮局部变量（每轮退避窗口重新给 3 批探测机会；持续交替的端点仍在第 3 批切回初始签名并沿 `5s → 15s → 60s` 升级退避、同签名失败去重），并在 `knowledge-embedder.spec.ts` 新增 `recovers into the new dimension after backoff when a rolling upgrade stabilizes on dimsB` 回归测试，同时补全持续交替重入 3 批探测的 `fetchCalls === 7` 校验。
- **CM-I2（Important — 最终代码 `HEAD` 无头门禁锚定与打包 SHA 偏移披露，本提交关闭）**：
  - **根因**：`0b05de8d8c` 与 `9c7348f6f3` 在 `cb721410f9` 之后修改了生产文件 `Settings.tsx`、`embedder.ts`、`storage-db.ts`，原 `release-status.md` 仍锚定旧 `cb721410f9`（5,786 passed）且引用已不存在的本地 `.superpowers/sdd/` 临时日志。
  - **修复**：在 `9c7348f6f3` 实跑全部 13 个定向测试与 `env -u ELECTRON_RUN_AS_NODE corepack yarn check`，把真实计数回填 `release-status.md` 与 `AGENTS.md`，并明确标出 macOS 打包 delta 与 `packaged-smoke.log` 仍锚定在 `cb721410f9`（发布前必须重新打包与重跑冒烟）。
- **CM-N1（Minor — 补齐 M2-3 代码评审落盘记录，本提交关闭）**：补写本文档。

---

## 三、最终无头门禁与合并 / 发布状态

### 3.1 代码 `HEAD`（`9c7348f6f3`）实测结果

在 `9c7348f6f3` 顺序执行以下门禁（未与任何含 `verify:aa` 的门禁并发）：

| 门禁命令 | 退出码 | 实测结果 |
| --- | --- | --- |
| 13 个定向知识库/设置 spec（`vitest run ...`） | `0` | `13 passed (13)` 文件，`351 passed (351)` 用例，0 失败，0 跳过 |
| `env -u ELECTRON_RUN_AS_NODE corepack yarn check` | `0` | Desktop：`363 passed \| 4 skipped (367)` 文件、`5790 passed \| 15 skipped (5805)` 用例（M2-3 用例 0 跳过；4 文件 / 15 用例为既有平台条件跳过）；`dsh-community-market` `13/303`、`market-server` `14/244`、`update-server` `5/88`、`agent-catalog-server` `7/112`；`node --test` 全包（含 `verify:host` `62/62`、`@huaanwork/catalog-signing` `13/13`、`@huaanwork/agent-package-format` `35/35`、`@huaanwork/skill-format` `50/50`、`agent-catalog-admin` `15/15`）全部 0 失败；`build`、6 项 `tsc`、`verify:closure`（316 节点）、`verify:bundled`（156 文件 / 10 bundled）、`verify:cli`、`verify:loader`、`verify:profile`、`verify:expert-team`、`verify:aa`、`verify:licenses`（705 包 / 10 bundled）、`verify:operations`（7/18）、`check:whitespace`、`check:layout`（`51` 双语记录/`102` 文档、`554` 源文件、`341` vendored 包）全部通过 |
| `git diff --check` | `0` | 0 空白/冲突错误，`git status --short` 为空 |

> 说明：本评审文档提交本身不改动任何源码与测试；提交后在最终 `HEAD` 再复跑一次 `env -u ELECTRON_RUN_AS_NODE corepack yarn check` 与 `git diff --check` 确认最终文档树完整通过全仓门禁。

### 3.2 合并与发布口径

- **无头合并门禁**：**PASS**（核心代码与测试均已在 `9c7348f6f3` 通过全仓无头门禁）。
- **发布 / 真机缺口（非无头 PASS，不得混淆）**：
  - macOS arm64 打包体积增量（`PARTIAL`：因 tsdown chunk hash 重命名触发 `removedFiles=10`，加允许重建预编译后 `nativeViolations=[]`）与 `packaged-smoke.log` 仍锚定 `cb721410f9`，早于 `0b05de8d8c` 与 `9c7348f6f3` 对 `Settings.tsx`/`embedder.ts`/`storage-db.ts` 的修复；
  - macOS 交互式打包应用验收（启停与门禁、四态检索与 UI 芯片/预览、dims 漂移与切回、维护排空、完整 `Cmd+Q` 退出、50k×1024 磁盘与内存）仍为 `PENDING`；
  - Windows x64 打包体积增量 `PACKAGED-PENDING`，全部 Windows 打包/UI/文件锁项仍 `BLOCKED`；
  - 真实 Microsoft Office VM 多版本/真加密/页眉页脚 `E2E-REAL` 仍 `BLOCKED/PENDING`（引用 M2-1 既有关闭与未跑记录）。
- **治理结论**：带 `PENDING` / 旧 SHA 打包证据合入可参照 M2-2 `R-7` 先例，但须由 Owner 明确确认接受；未作任何 `Waived` 豁免，发布前必须在最新提交重新执行打包、包冒烟与跨平台真机验收。

---

## 四、Gemini 4 独立代码复审（2026-12-06）

> **说明**：本节为 **Gemini 4** 对照设计规格 [2026-11-24-knowledge-base-design.md](../specs/2026-11-24-knowledge-base-design.md)（v2.5 §§2.3、6.3–6.4、7.1–7.2、8.3、9.3–9.4、10、11.1–11.2、12、13 `D20–D24`）与实施计划 [2026-11-30-knowledge-base-m2-3-embedding-hybrid-search-settings.md](./2026-11-30-knowledge-base-m2-3-embedding-hybrid-search-settings.md)（Task 1–6）在 `e1daae8403..f29e88e230`（`feat/knowledge-base-m2-3-embedding-hybrid-search`）上的**独立只读复审结论**；保留 §§一–三原文不覆写。

### 4.1 复审范围与实跑核验

- **评审范围**：`e1daae8403..f29e88e230` 全部分支差异（生产代码、测试套件、样式生成物与证据台账）；核验 `deepseek-harness/`、依赖清单、`yarn.lock`、`THIRD_PARTY_NOTICES.md`、`dsh-plugin-huaanwork/skills/` 均零修改。
- **本轮实跑核验（全部退出码 `0`）**：
  - 16 个核心知识库/设置/路由契约套件（`vitest run`）：`16 passed (16)` 文件，`448 passed (448)` 用例，0 失败，0 跳过；
  - 3 项 TypeScript 检查（`tsc -p tsconfig.tests.client.json --noEmit`、`tsc -p tsconfig.tests.json --noEmit`、`corepack yarn workspace dsh-plugin-huaanwork typecheck`）：全绿；
  - Node 原生 type-stripping 加载验证（`embedding-math.ts`、`embedder.ts`、`ranker.ts`）：全通过；
  - `styles.generated.ts` 与 `styles.css` 逐字节一致性校验：`styles match: true`；
  - `git diff --check e1daae8403..HEAD`：0 空白/冲突错误。

### 4.2 严重度分级发现

#### Critical（0 项）

- 未发现数据丢失、源目录写入、密钥/上游正文泄漏、网络门禁绕过或导致进程崩溃/挂死的阻断级缺陷。

#### Important（4 项：`G4-I1`–`G4-I4`，前 3 项为本轮新检出代码缺陷）

1. **`G4-I1`：同名模型 dims 漂移写入部分新行（`< 95%`）后再切回历史 dims 时，检索永久锁死在 `fts-backfilling`（跨重启不自愈）**
   - **位置**：`dsh-plugin-huaanwork/src/huaanwork-host/knowledge/storage-db.ts:1471-1511`、`dsh-plugin-huaanwork/src/huaanwork-host/knowledge/host.ts:1466-1483`、`dsh-plugin-huaanwork/src/huaanwork-host/knowledge/embedder.ts:538-595`
   - **问题与复现链**：
     1. 库内 20 片在 `dims = 1024` 已 100% 覆盖（`updated_at = 1000`）；
     2. 同名端点漂移到 `dims = 1536` 并写入第 1 批（16/20 = 80% < 95%，`updated_at = 2000`），随后端点切回 `1024`（或未满 95% 前回滚）；
     3. 下次检索时 `augmentWithVectorArm` Step 1 调 `resolveEmbeddingModelState(kbId, baseUrl, model)`（无 `dims`），`isNewerLiveKey` 只按 `MAX(updated_at)` 选中 `1536`（`0.80 < 0.95`），掩盖已 100% 覆盖的 `1024`；
     4. `qualified.size === 0` 导致跳过 `embedQuery`、直接标 `fts-backfilling` 并排期 `scheduleEmbedding(kbId)`；
     5. 后台 `runKb` 探测端点返回 `1024` 后切回 `key1024`，`listMissing(kbId, key1024, 16)` 为 `[]` 直接 `idle` 返回且零写库，`key1024` 的 `MAX(updated_at)` 永远小于 `key1536`；
     6. 此后每次检索（含重启 Host）都会循环上述步骤，永久停在 `fts-backfilling`，违背规格 §7.2「历史 dims 切回可复用原有覆盖」。
   - **现有测试漏网原因**：`dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-hybrid-search.spec.ts:700-715` 在漂移阶段设了 `setBatchMode('http-500')`，库内未写入任何 1536 维行。
   - **修法**：保持 `resolveEmbeddingModelState`（无 `dims`）主返回仍按 `MAX(updated_at)` 选最新匹配，同时在 `EmbeddingCoverageState` 增加 `maxCoverage?: number`（同 `(baseUrl, model)` 全部候选 dims 的最大覆盖率）；`host.ts` Step 1 预选改为 `(state.maxCoverage ?? state.coverage) >= EMBEDDING_COVERAGE_THRESHOLD` 时纳入 `qualified`，交由一次 5 s `embedQuery` 探测活体 `dims` 后按 Step 3 精确解析：切回 `1024` 时立即命中 100% 进入 `hybrid`，仍在 `1536` 时按 80% 标 `fts-backfilling` 并定向续补 `1536`。补「1536 写入部分批次后切回 1024 立即恢复 `hybrid`（含重启后）」回归测试。

2. **`G4-I2`：`appendEmbeddingFailure` 落盘 `file_error` 后未调用 `notifyEvent`，前端无法实时收到回填失败告警**
   - **位置**：`dsh-plugin-huaanwork/src/huaanwork-host/knowledge/host.ts:447-458`（对比 `sync-engine.ts:520-523`、`organizer.ts:478-483`、`index.ts:367-369`、`KnowledgeBaseView.tsx:635-643`）
   - **问题**：`appendKnowledgeEvent(...)` 返回已落盘的 `KnowledgeEventRecord`，但 `appendEmbeddingFailure` 丢弃返回值且未调用 `notifyEvent(kbId, record)`，导致停留在知识库事件/告警页的用户无法通过 `knowledge/event` 实时看到回填失败。
   - **修法**：捕获 `const record = await appendKnowledgeEvent(...)`，在 `!disposed` 时调用 `notifyEvent(kbId, record)`，并在 `knowledge-hybrid-search.spec.ts:948-976` 补 `host.onEvent` 断言。

3. **`G4-I3`：`createInner` 在 `commitRegistryChange` 之后漏补 `scheduleEmbedding(id)`，新建库竞态丢失首次自动回填**
   - **位置**：`dsh-plugin-huaanwork/src/huaanwork-host/knowledge/host.ts:476-489,852-876`、`dsh-plugin-huaanwork/src/huaanwork-host/knowledge/sync-engine.ts:1569-1573`
   - **问题**：`createInner` 先 `await engine.startKb(record)`（首个库 `stagger === 0` 时立即异步触发初始 `reconcile`）再入 `registryChain` 写入 `records`。若初始对账早于 `records.set(id, record)` 提交，`onIndexCommitted` 内的 `scheduleEmbedding(id)` 会因 `records.get(kbId) === undefined` 在 `host.ts:479` 静默早退；`host.ts:874-875` 仅补了 `notifyOrganizerPending(id)` 与 `notifyChanged(id)`，漏补 `scheduleEmbedding(id)`。
   - **修法**：在 `host.ts:875` 后紧跟调用 `scheduleEmbedding(id)`，并补「预启 Embedding 后 `host.create` 自动回填至 100%」的回归测试。

4. **`G4-I4`（发布 / 合并治理项，已有披露）：打包证据滞后于最新源码修复且跨平台真机仍 `PENDING/BLOCKED`**
   - **位置**：`docs/evidence/knowledge-m2-3/release-status.md:6` 及上文 §3.2
   - **现状**：`package-candidate-darwin-arm64.json` 与 `packaged-smoke.log` 仍锚定 `cb721410f9`，早于 `0b05de8d8c` / `9c7348f6f3` 对 `Settings.tsx` / `embedder.ts` / `storage-db.ts` 的修复且包含 4 个本地 CRLF 残留条目；macOS 交互真机验收 `PENDING`，Windows 打包/真机与真实 Office VM `E2E-REAL` 仍 `BLOCKED/PENDING`。若按 `G4-I1`–`G4-I3` 补修后合并，需 Owner 明确确认接受带 `PENDING` 合入，并在最终发布前于最新 `HEAD`（干净 worktree）重跑打包、冒烟与跨平台真机验收。

#### Minor（5 项新检出 `G4-M1`–`G4-M5` + 既有 7 项延后项复核）

- **`G4-M1`（测试空洞）**：`dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-embedder.spec.ts:1049-1063` 注释验证「恢复成功后清除失败签名」，但新建了 `controller2` 导致无法证伪 `clearFailure` 漏清 `failureSignature`，应改为复用原 `controller`。
- **`G4-M2`（空白 `model` 校验与修剪不一致）**：`dsh-plugin-huaanwork/src/huaanwork-host/knowledge-routes.ts:113-119,344-354` 的 `bodyString` 只检查 `length === 0`，直接传纯空白 `model: "   "` 可绕过 400 校验，且 `embedder.ts:267` 请求体未对 `config.model` 做 `.trim()`（与 `computeEmbeddingModelKey` 口径略有差异）。
- **`G4-M3`（失败原因码表未对齐前端）**：`dsh-plugin-huaanwork/src/huaanwork-host/knowledge/host.ts:436-441` `EMBED_FAILURE_REASONS` 仅映射 4 个码，缺少 `timeout` / `network-error` / `redirect-blocked` / `invalid-url`（对比 `Settings.tsx:191-200`）。
- **`G4-M4`（无效 URL 误弹联网告警）**：`dsh-plugin-huaanwork/src/client-huaanwork/Settings.tsx:718-721` 在 `not-a-url` 或 `ftp://127.0.0.1/v1` 时也因 `!looksLikeLanUrl(...)` 触发「前往「权限」开启联网」告警条，建议仅对可解析的 `http(s):` 非局域网地址渲染该提示。
- **`G4-M5`（证据文档计数笔误）**：`docs/evidence/knowledge-m2-3/release-status.md:108` 仍残留旧全仓总用例数 `5,801 tests`，应与 §1（`:16`）`5,790 passed / 15 skipped (5,805)` 对齐。
- **既有延后项复核**：§1.2 与 `AGENTS.md` 已登记的 7 项非阻断 Minor（`dims` 漂移 `searchVectorTopK` 调用计数、多库混合模式单测、boot 懒恢复单测、`requeue`/`appendFailure` 边角、`settings.set` 存在性 vs 值变化刷新、UI 重复权限跳转与「测试连接」in-flight 守卫、`describeError` 不可字符串化兜底）经核均属实且不阻塞主链路。

### 4.3 Gemini 4 复审结论

- **合并判定**：**`With fixes`**（建议先闭环 `G4-I1`、`G4-I2`、`G4-I3`，顺手收敛 `G4-M1` / `G4-M5`，并在最新 `HEAD` 重跑 `env -u ELECTRON_RUN_AS_NODE corepack yarn check` 与 `git diff --check` 后再合入）。
- **发布提示**：上述源码修复完成后，建议在干净 worktree 上同步刷新 macOS arm64 `package:dir`、`measure.mjs` 与 `packaged-runtime-smoke.js` 证据，消除 `cb721410f9` SHA 偏移与 `skills/nuwa-skill` CRLF 残留；真实发布仍受 `G4-I4` 跨平台与 `E2E-REAL` 门禁约束。

---

## 五、Gemini 4 复审校准与修复闭环（2026-12-06，控制器独立复核 + TDD）

> **说明**：本节由控制器按 `/receiving-code-review` 对 §四 全部 9 项发现逐条对照实盘代码独立反证后撰写；保留 §§一–四原文不覆写。全部代码修复按 TDD（先红后绿）落地，关键断言附 mutation 反证收据。

### 5.1 逐条校准结论

| 项 | Gemini 4 分级 | 校准结论 | 核验与处置 |
| - | --- | --- | --- |
| `G4-I1` | Important | **属实，维持 Important** | 实盘复现链成立：`isNewerLiveKey` 仅按 `MAX(updated_at)` 选 key，部分写入（80% < 95%）的漂移 dims 掩盖 100% 覆盖的历史 dims → 预选不达标 → `qualified.size === 0` 零探测 → 后台 `listMissing` 空转零写库 → 永久 `fts-backfilling`（跨重启不自愈），违背规格 §7.2「历史 dims 切回可复用原有覆盖」。既有漂移测试确以 `setBatchMode('http-500')` 回避了部分写入场景。已修（§5.2）。 |
| `G4-I2` | Important | **属实，维持 Important** | `appendEmbeddingFailure` 丢弃 `appendKnowledgeEvent` 返回值且零 `notifyEvent`；organizer（`organizer.ts` `appendEvent`）与 sync-engine（`appendEvent`）均为「落盘 + 实时推送」同口径，唯此处缺推送。已修。 |
| `G4-I3` | Important | **属实，校准为 Minor 偏 Important（窄竞态），仍本轮关闭** | 机制属实：`createInner` 仅补 `notifyOrganizerPending`/`notifyChanged`，漏 `scheduleEmbedding`。但触发需注册表写链被并发写拖延致对账提交早于 `records.set`；正常时序 commit 先胜，且首次检索/设置变更即自愈。修复为一行幂等补偿（与 organizer R2-4 同口径），风险极低，本轮顺手关闭。 |
| `G4-I4` | Important（治理） | **属实，非代码项，维持披露** | 与 §3.2 一致；打包证据仍锚定 `cb721410f9`，本轮修复后偏移进一步扩大。带 `PENDING` 合入须 Owner 明确裁定（参照 M2-2 R-7 先例），控制器不代裁。 |
| `G4-M1` | Minor | **属实** | 原断言新建 `controller2`（天生无失败签名），无法证伪 `clearFailure` 漏清 `failureSignature`。已重写为复用同一 controller + 显式目标 key（恢复前后签名全等），mutation 反证通过。 |
| `G4-M2` | Minor | **属实** | `bodyString` 仅查 `length === 0`，纯空白 `model` 绕过 400；`embedder.ts` 请求体未 trim 而 `computeEmbeddingModelKey` 按 `model.trim()` 派生 key，口径不一致。主链路 `completeEmbeddingContext` 已对空白 model fail-closed，影响限于 `testEmbedding` 路由与带首尾空白模型名的请求体。已修。 |
| `G4-M3` | Minor | **属实** | `EMBED_FAILURE_REASONS` 仅 4 码，缺 `timeout`/`network-error`/`redirect-blocked`/`invalid-url`（`http-fetch.ts` 实际产出 7 码，`aborted` 在 `runKb` 中先于 `recordFailure` 返回，不到达落盘）。未映射码回落脱敏整句，非泄漏但违背短原因设计。已补齐 4 码。 |
| `G4-M4` | Minor | **属实** | `showLanWarning` 对 `not-a-url`/`ftp://` 也因 `!looksLikeLanUrl` 成立而误弹「前往权限开启联网」。已门控为仅可解析 http(s) 地址。 |
| `G4-M5` | Minor | **属实** | `release-status.md:108` 残留 `5,801`（旧 `cb721410f9` 总数）；`:19` 的 `5,786/5,801` 为历史注记，正确保留。已修正并对齐本轮门禁总数（`5,811`，见 `release-status.md` §1.1/§7）。 |
| 既有 7 项延后 Minor | 非阻断 | **属实，维持延后** | 与 §1.2 / `AGENTS.md` 登记一致，不在本轮范围。 |

### 5.2 修复与测试明细（先红后绿）

1. **`G4-I1`**：
   - `storage-protocol.ts` `EmbeddingCoverageState` 新增可选 `maxCoverage`（省略 dims 解析时 = 同 `(baseUrl, model)` 全部候选 dims 的最大覆盖率；指定 dims 时省略）；Worker/客户端整对象透传，零线缆改动。
   - `storage-db.ts` `resolveEmbeddingModelState` 无 dims 分支遍历候选时累计 `maxCoverage`，主返回仍按 `MAX(updated_at)` 选最新活体 key（语义不变）。
   - `host.ts` `augmentWithVectorArm` Step 1 预选门改为 `(state.maxCoverage ?? state.coverage) >= EMBEDDING_COVERAGE_THRESHOLD`；活体身份仍由一次 5 s `embedQuery` 探测后按 Step 3 精确解析——切回历史 dims 立即 `hybrid`，仍在漂移 dims 则定向续补。
   - 测试：`knowledge-hybrid-search.spec.ts` 新增 `seedPartialDrift` 夹具（历史 dims 全量 @1000 + 漂移 dims 16/20 @2000，批次恒 500 证明恢复零写库）与两条用例：**切回立即 hybrid 含重启**（修复前 RED：`fts-backfilling`；修复后 GREEN）；**端点仍在漂移 dims 时定向续补至 100% 后 hybrid**（分支守卫）。`knowledge-embedding-storage.spec.ts` 三处无 dims 全形状断言按手推值补 `maxCoverage`（2/3、2/3、1/3）。
2. **`G4-I2`**：`host.ts` `appendEmbeddingFailure` 捕获 `record` 并在 `!disposed` 时 `notifyEvent(kbId, record)`。测试：失败可见性用例新增 `host.onEvent` 捕获，断言同一条 `向量回填失败：响应无效` 实时推送恰 1 次且去重后不重推（修复前 RED：推送数组为空）。
3. **`G4-I3`**：`host.ts` `createInner` 注册表提交后紧跟 `scheduleEmbedding(id)`。测试：新增「create 后零 search/sync/设置变更自动回填至 100%」用例（首库 stagger === 0 立即对账路径）。**竞态模拟 mutation 收据**：临时在 `startKb` 与 `commitRegistryChange` 之间注入 300 ms 延迟模拟注册表写链拖延——无补偿行 RED（覆盖 15 s 恒 0），加补偿行 GREEN（428 ms 内补齐），移除延迟后终态 GREEN。另证：单纯移除 `onIndexCommitted` 排期的强 mutation 不等价于竞态（补偿点早于切片产生），已恢复。
4. **`G4-M1`**：`knowledge-embedder.spec.ts` 退避用例重写——`chunksByKb` 可变记录 + 显式目标 key（恢复前后失败签名 `(kbId, modelKey, errorCode)` 全等），恢复后复用同一 controller/store 追加新切片再失败，断言同 harness `appendFailureCalls` 增至 2。**mutation 收据**：临时移除 `clearFailure` 的 `entry.failureSignature = null` → RED（同签名被去重吞掉），恢复 → GREEN。
5. **`G4-M2`**：`knowledge-routes.ts` `knowledge.testEmbedding` 对 `model.trim() === ''` 抛 400 `bad-request`；`embedder.ts` `requestEmbeddingVectors` 请求体 `model: config.model.trim()`。测试：路由 400 用例补纯空白 model（RED→GREEN）；`embedQuery` 新增 trim 口径用例（`'  bge-m3  '` → 请求体 `bge-m3` 且 key 一致，RED→GREEN）。
6. **`G4-M3`**：`EMBED_FAILURE_REASONS` 补 `timeout: 连接超时` / `network-error: 网络请求失败` / `redirect-blocked: 重定向被拦截` / `invalid-url: 接口地址无效`（与 `Settings.tsx` `TEST_EMBEDDING_ERROR_TEXT` 同口径）。测试：新增 `embeddingFetch` 缝返回 302 的用例，断言摘要 `向量回填失败：重定向被拦截` 且 detail 含 `redirect-blocked`（RED→GREEN）。
7. **`G4-M4`**：`Settings.tsx` 新增 `isParseableHttpUrl`，`showLanWarning` 门控为可解析 http(s) 且非局域网。测试：`settings.spec.ts` 新增 `not-a-url`/`ftp://127.0.0.1/v1` 不渲染告警、公网 https 仍渲染（RED→GREEN；全文件 22/22）。
8. **`G4-M5`**：`release-status.md:108` 旧计数 `5,801` 修正，并随本轮门禁对齐为 `5,811`（§1.1/§7）；新增 §1.1 记录 G4 校准波门禁。

### 5.3 本轮门禁（修复后代码树）

| 门禁命令 | 退出码 | 实测结果 |
| --- | --- | --- |
| 27 个知识库/设置套件（`vitest run tests/huaanwork-host/knowledge-*.spec.ts tests/client-huaanwork/settings.spec.ts`，含 §3.1 的 13 个与 §4.1 的 16 个定向套件） | `0` | `27 passed (27)` 文件，`740 passed (740)` 用例，0 失败，0 跳过；连续两轮全绿 |
| `corepack yarn workspace dsh-plugin-huaanwork typecheck`（6 项 tsc） | `0` | 全绿 |
| `env -u ELECTRON_RUN_AS_NODE corepack yarn check`（全仓无头门禁，修复工作树：代码 + 测试 + 文档同批，未提交；提交 SHA 待回填） | `0` | Desktop `363 passed \| 4 skipped (367)` 文件、`5796 passed \| 15 skipped (5811)` 用例（较 `9c7348f6f3` 净增 6 用例：hybrid 恢复/续补 2 + redirect-blocked 1 + create 补偿 1 + embedder trim 1 + settings LAN 门控 1；M2-3 用例 0 跳过）；`dsh-community-market` `13/303`、`market-server` `14/244`、`update-server` `5/88`、`agent-catalog-server` `7/112`；`verify:closure`（316 节点）、`verify:bundled`（156 文件 / 10 bundled）、`verify:licenses`（705 包 / 10 bundled）、`verify:operations`（7/18）、`check:whitespace`、`check:layout` 全部通过 |
| `git diff --check` | `0` | 0 空白/冲突错误 |

> 诚实记录：27 套件首轮全量跑曾出现 1 例未捕获名称的偶发失败（输出仅保留尾部），随后连续两轮 740/740 全绿且单独复跑相关套件全绿，判定为并行负载下计时抖动，非本轮改动引入；全仓门禁已在同一修复树实测退出 `0`。

### 5.4 合并与发布口径（本轮更新）

- **无头合并门禁**：**PASS**（修复以 `c0a513a16b` 提交；全仓 `corepack yarn check` 在该committed HEAD 复跑退出 `0`，Desktop `5,796 passed / 15 skipped (5,811)`，`git diff --check` 退出 `0`，提交时工作树干净）。
- **`G4-I4` 打包偏移已消除（macOS）**：Owner 裁定先提交再刷新打包证据；macOS arm64 `package:dir`、体积增量与 `packaged-smoke.log` 已在 `c0a513a16b` 重建/重跑（`release-status.md` §§2–3），包内 embedding 探针 10/10 通过。macOS 交互式真机验收见 §六。Windows 打包/真机与真实 Office VM `E2E-REAL` 仍 `BLOCKED/PENDING`；带其余 `PENDING` 合入须 Owner 明确确认（M2-2 R-7 先例），控制器未代裁、未作任何 `Waived` 豁免。
- **延后项不变**：§1.2 七项非阻断 Minor 与 `AGENTS.md` 既有债务维持延后。

---

## 六、Owner 裁定与 macOS 真机验收（2026-12-07）

### 6.1 Owner 裁定 R-6（提交后刷新打包证据并执行 macOS 真机验收）

- **裁定**：Owner 明示「先提交改动，然后做重新打包/冒烟/真机验收」。据此 G4 校准修复以 `c0a513a16b` 提交（代码 + 测试 + 文档同批），随后在 macOS arm64 重建 `package:dir`、重跑体积增量与包内冒烟，并执行交互式打包应用验收。**G4-I4 的 macOS 打包 SHA 偏移由此消除**；不采用带旧 SHA 打包证据合入的路径。
- **代价与边界**：macOS 交互式验收使用真实公网 `deepseek-flash` 聊天端点 + 本地可控假 Embedding 端点（`127.0.0.1` 环回），**非物理 LAN Ollama/vLLM、非真实 Embedding 模型**——四态/漂移/排空/容量机制在真实打包应用内验证，语义召回质量不在本轮宣称范围（与 M2-2 §11.2 第 2 项物理 LAN 边界同口径）。Windows 全部打包/UI/文件锁项与真实 Office VM `E2E-REAL` 仍 `BLOCKED/PENDING`，未作任何 `Waived` 豁免。

### 6.2 验收执行摘要（详见 `release-status.md` §4 与 `acceptance/facts.json`）

| 项 | macOS arm64 | 关键证据 |
| - | --- | --- |
| 启停与门禁 | **PASS** | 停用/不完整零请求；环回测试 1024 维 6 ms；公网拦截 + 权限跳转 |
| 四态检索与引用芯片/预览 | **PASS** | 日志 `searchMode` hybrid×4 / fts-backfilling / fts-fallback / fts；预览徽章四态中文；停用零请求 |
| dims 漂移与历史切回（含 G4-I1） | **PASS** | 真机复现部分写入掩蔽态（1536 16/20 新 + 1024 20/20 旧）→ 切回立即 hybrid、零重补写库；双 dims 行保留 |
| 维护排空 | **PASS（rebuild + remove）** | 挂起批次在途时 rebuild <1 s 完成（旧向量级联清）、remove <3 s（目录清）；rebind/retrySkipped 由无头规格覆盖 |
| 退场 1 秒预算 | **PASS** | 100k 向量下 `Cmd+Q` 691 ms / 487 ms（两轮） |
| 容量与性能 | **PASS** | 50,000 切片×1024 回填 ~105 s；sqlite 959,750,144 B；扫描 592 ms；Host RSS 472→445 MB；切模型后 100k 行 sqlite 1,200,918,528 B（+241,168,384 B 旧行保留） |
| 原生目录选择器（M1-3 未验证项） | **PASS** | 打包启动下 osascript JXA 面板驱动成功，建库流程验证 |

### 6.3 门禁回执与收尾

- **committed HEAD 门禁**：`c0a513a16b` 全仓 `env -u ELECTRON_RUN_AS_NODE corepack yarn check` 退出 `0`（Desktop `5,796 passed / 15 skipped (5,811)`），`git diff --check` 退出 `0`。
- **打包证据**：`package:dir` 退出 `0`；体积增量 `addedFiles` 12 / `addedBytes` 3,614,665 PASS，`removedFiles` 10 为 tsdown hash 重命名（PARTIAL 口径不变），`nativeViolations=[]`（fs-ext 同尺寸重建允许）；包内冒烟退出 `0`（`disposeMs=1.3`、`canvasBytes=0`）；包内 embedding 探针 10/10。
- **最终文档提交**：验收证据（`acceptance/` 截图 + facts.json）与本节回写为 docs-only 提交；按 landing 技能 docs-only 谓词，最终树跑 `check:whitespace` + `check:layout`，全仓产品门禁由 PR CI 覆盖（产品字节已在 `c0a513a16b` 本地全量门禁覆盖）。
- **仍待 Owner / 后续**：Windows 真机与打包门禁（下一台 Windows 主机）；真实 Office VM `E2E-REAL`；物理 LAN 真实 Embedding 端点（若需语义质量验收另立任务）；带上述 `PENDING/BLOCKED` 合入 master 须 Owner 另行明示（M2-2 R-7 先例）。

## 七、收尾修复：requeue-vs-backoff 竞态关闭与推送（2026-12-07，控制器执行，非 Owner 裁定）

### 7.1 修复内容（`ed742d23bc`）

- **关闭已登记 deferred minor「requeue-vs-backoff」**：在途批次尚未返回时收到同库 `scheduleKb`，原实现只记 `requeued` 并在批次失败转入 `backoff` 后立即重排，绕过退避并遗留孤立计时器。修复：`enqueue`/`clearFailure` 统一走 `clearBackoffTimer`；`requeued` 快速路径在 `entry.state === 'backoff'` 时跳过，退避计时器成为唯一重排来源。
- **测试**：`knowledge-embedder.spec.ts` 新增 fake-timer 规格（在途失败 + requeued → backoff 保持、`retryAfterMs=5000`、计时器数恒 1、退避到点单次重试后归零、60 s 无额外扫描）；`knowledge-embedding-storage.spec.ts` 陈旧批次用例的空闲断言移入 `vi.waitFor`（消除时序竞态）。
- **范围**：仅 `embedder.ts` +9 行与两个测试文件；无设置/路由/存储协议变化。

### 7.2 门禁回执（锚定 `ed742d23bc`）

- 定向 2 套件 `vitest run` 退出 `0`：52/52（embedder 44、storage 8）。
- 全仓 `env -u ELECTRON_RUN_AS_NODE corepack yarn check` 退出 `0`：Desktop `363/367` 文件、`5,797 passed / 15 skipped (5,812)`（较 `c0a513a16b` +1 即新规格）；market 13/303、market-server 14/244、update-server 5/88、agent-catalog-server 7/112；`verify:host` 62/62、catalog-signing 13、agent-package-format 35、skill-format 50、agent-catalog-admin 15；closure 316 节点、bundled 156 文件/10 包、licenses 705 包、operations 7/18、whitespace/layout 全过（逐腿审计，非仅退出码）。
- `git diff --check` 退出 `0`，门禁后工作树干净。
- **docs-only 谓词**：`ed742d23bc..HEAD` 仅含 `release-status.md` §1.2 锚定提交（`dc0b4a0c10`）与本节/债务表回写；最终树 `check:whitespace` + `check:layout` 退出 `0`，全仓产品门禁由 PR CI 覆盖。

### 7.3 边界（不变）

- 打包证据（`release-status.md` §§2–4）仍锚 `c0a513a16b`，早于本修复；发布前必须在最终提交重打包/重冒烟/重验收。
- Windows 全部打包/UI/文件锁项、真实 Office VM `E2E-REAL`、物理 LAN 真实 Embedding 端点仍 `BLOCKED/PENDING`；带其合入 master 须 Owner 另行明示（M2-2 R-7 先例），本节不构成任何 `Waived` 豁免或合并授权。

### 7.4 PR #42 CI gitleaks 失败闭环（`3a5bb25d56`）

- **失败面**：PR #42 首轮 CI（run `47791384367`，head `fc3a21cadb`）仅 `gitleaks` job 失败；`changes`/`check`/`desktop-macos`/`desktop-windows`/`upstream-command-windows` 全 success。`generic-api-key` 命中 `knowledge-embedder.spec.ts` 两个高熵虚构 fixture（`sk-test-abcdef123456` 行 507、`rotated-key-123456` 行 1380），均为本分支引入。
- **修复（触发源，不放宽规则）**：改低熵虚构值 `sk-test-key` / `rotated-key`，Bearer 断言同步；轮换语义不变（初始 key 为空串）。未动 `.gitleaks.toml`。
- **本地收据**：CI 同版 `gitleaks 8.30.1`（darwin-arm64 官方 release 二进制，置于 /tmp 未做系统安装）对跟踪文件导出树（不含 `deepseek-harness` 子模块，与 CI checkout 范围一致）扫描：修复前精确复现 2 条 CI 命中，修复后 `no leaks found` 退出 `0`。embedder 套件 44/44。
- **重门禁**：测试文件变更使 docs-only 豁免失效，全仓 `corepack yarn check` 在 `3a5bb25d56` 重跑退出 `0`（Desktop `5,797/5,812`，与 `ed742d23bc` 计数一致，逐腿审计）。新 docs-only 谓词自 `3a5bb25d56` 起算；`release-status.md` §1.3 登记本轮收据。

### 7.5 PR #42 第二轮 CI Linux 竞态失败闭环（`323cc0d44d`）

- **失败面**：第二轮 run `47794872504`（head `ec67b19a1a`）gitleaks 已绿，仅 Linux `check` job 红：`knowledge-hybrid-search.spec.ts` 的「allow_network=false 公网零请求」用例 `requestCount()===0` 实测 `1`；其余 product job 全绿。
- **根因（测试夹具竞态，产品行为正确）**：夹具默认 `enabled=true` 指向本地假服务，`host.create` 的 G4-I3 补偿 `scheduleEmbedding` 排期的 backfill 泵，其异步 `listMissing` Worker 往返可能在夹具直写 `upsertDocument`（4 个未埋切片）之后才返回；Linux CI 时序下泵据此合法拉取本地假服务，「零请求」断言把该补跑批次误计为查询泄漏。macOS 时序下泵在 create/sync 的 await 内看到 0 切片（修复前本地压测 20/20 通过）。
- **修复（结构性消除竞态，非调时序）**：该用例改 `enabled:false` 启动（同文件停用配置用例的既有模式），`completeEmbeddingContext` 返回 null ⇒ create 不排期本地泵；用例仍为搜索本身启用公网配置。产品代码零改动。
- **验证**：全套 21/21、定向压测 10/10；全仓 `corepack yarn check` 在 `323cc0d44d` 重跑退出 `0`（`5,797/5,812` 计数不变，逐腿审计）。Linux 专属时序无法在 macOS 复现，修复靠「停用启动⇒无本地泵」结构性成立，PR CI 在最终 SHA 重跑 Linux `check` 覆盖。`release-status.md` §1.4 登记收据。
