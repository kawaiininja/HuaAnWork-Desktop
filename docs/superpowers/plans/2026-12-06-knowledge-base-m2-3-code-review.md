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
