# 《知识库 M2-3（Embedding + 95% 覆盖率 RRF 混合检索 + 设置页「知识库增强」）》实施计划评审意见（Plan Review）

- **日期**：2026-12-06
- **审阅目标**：[`2026-11-30-knowledge-base-m2-3-embedding-hybrid-search-settings.md`](./2026-11-30-knowledge-base-m2-3-embedding-hybrid-search-settings.md)（641 行，Task 1–6）
- **对照基准**：
  - 设计规格：[`2026-11-24-knowledge-base-design.md`](../specs/2026-11-24-knowledge-base-design.md)（v2.5 §§2.3、6.3、6.4、7.1–7.2、9.3–9.4、10、11.1–11.2、12、13 D5/D12/D15/D19）
  - 兄弟计划：[`M2-1 旧版 Office 提取器`](./2026-11-30-knowledge-base-m2-1-legacy-office-extractors.md)、[`M2-2 条件视觉转写与零出网离屏渲染`](./2026-11-30-knowledge-base-m2-2-vision-transcription-offscreen.md)（均已合并 master）
  - 计划评审先例：[`M2-1 plan-review`](./2026-11-30-knowledge-base-m2-1-plan-review.md)、[`M2-2 plan-review`](./2026-12-02-knowledge-base-m2-2-plan-review.md)
  - 仓内事实：`dsh-plugin-huaanwork/src/huaanwork-host/knowledge/{storage-db.ts,ranker.ts,host.ts,http-fetch.ts,vision-config.ts,types.ts,events.ts}`、`src/huaanwork-host/{settings.ts,routes.ts,knowledge-routes.ts}`、`src/{mask-secrets.ts}`、`src/client-huaanwork/{Settings.tsx,App.tsx,api.ts,rpc-types.ts,logic/agentsLogic.ts}`、`tests/huaanwork-host/route-contract.spec.ts`、`tests/client-huaanwork/settings.spec.ts`
- **代码基线**：外层仓库 `HEAD` `e1daae84036310b8f420cdf5ea0e62a221566def`（master，工作区干净）。上游子模块只读引用，本轮未改动。
- **评审方法**：派发 `general-purpose` 评审子代理做三轮只读核查（计划全文 → 规格全文 → 实盘逐锚点验证），未运行测试/构建（计划尚未实现）。控制器随后对全部承重论断独立反证（见 §7），并校准严重度。未修改计划、规格或实现文件。
- **首轮判定（2026-12-06）**：**`ITERATE`（未达到可实施质量基准，暂不按 Task 1→6 执行）。** 阻断 **0** 项 / 同轮应补 **13** 项（`I-1`～`I-13`，其中 8 项纯工程修订见 §3，5 项需 Owner 裁定见 §4）/ 不阻断 **14** 项（`N-1`～`N-14`）。**0** 项要求推翻总体方向（非 NO-GO）：架构选型与规格 D5 一致、对 M2-2 已落地资产复用准确、低内存扫描与安全底线扎实；问题集中在向量检索契约未闭环、路由契约三表漏改、规格明文回填功能缺失，以及 **5 处未承认的规格偏差**。
- **当前准入**：**GO**（2026-12-06 §8.8 聚焦复审后，首轮 `ITERATE` 已闭合；§10 第二席位独立复审维持 GO）。这只是计划实施准入，不代表实现测试、真机或发布门禁已通过。

严重度口径（沿用 M1-1 / M1-2 / M1-3 / M2-0 / M2-1 先例）：

- **阻断（B / Blocker）**：安全边界 fail-open、违反 `AGENTS.md` 强制前置门禁、上游/宿主真实契约不成立导致核心链路必然失效或挂死、跨里程碑硬冲突或关键能力全计划无人认领。
- **同轮应补（I / Important）**：规格点名的行为、上限、状态机或判别性证据缺失/漂移，实施时会迫使执行者临场发挥或使门禁结论不可复核。
- **不阻断（N / Minor）**：术语精度、命令/路径细节或可顺手收敛的边角问题，不阻塞主链路正确性。

---

## 1. 已对齐、可保留的部分

1. **复用 M2-2 已落地资产而非重造，锚点基本准确。** `knowledgeHttpFetch`（`knowledge/http-fetch.ts:111`）确已封装 `workNetworkGateError({allowNetwork, baseUrl: url.origin})`（:128）、`redirect:'manual'`（:137）、非 2xx `cancelBody` 零正文回显（:161「绝不读取错误响应体正文」）、`readCappedBytes`（:172）。`notifySettingsChanged`（`host.ts:570`，接口 :207，导出 :1589）、`resolveVisionModel`（`knowledge/vision-config.ts:35`）均如计划所述。Architecture 第 1 条「绝不重复实现网络门禁或设置广播逻辑」与实盘一致。
2. **「零新表 + `SELECT DISTINCT dims` 反查 `model_key`」的重启识别设计干净。** `chunk_embeddings` 与 `idx_chunk_embeddings_model` 确已在 `storage-db.ts:153-161` 建好，`putEmbedding`(:1357)/`countEmbeddings`(:1372) 已在 Worker 协议打通。不新增表、不做启动探测请求即可恢复覆盖率，是对既有资产的正确利用。
3. **覆盖率分母口径自洽。** `ORGANIZE_ELIGIBLE_SQL`（`storage-db.ts:99`）= `d.status IN ('indexed','partial') AND EXISTS(SELECT 1 FROM chunks ...)`；计划 Step 3 的 `chunks c INNER JOIN documents d ... WHERE d.status IN ('indexed','partial')`（plan:282）在切片粒度上与之等价（JOIN 天然蕴含 EXISTS）。`resolveEmbeddingModelState` / `listChunksMissingEmbedding`（plan:285）/ 写入口径三处状态集合一致，`partial` 纳入正确。空库 `eligibleChunks===0 → coverage=1` 且 host 侧 `eligibleChunks > 0 &&` 前置（plan:477-478）保证空库不触发网络。
4. **低内存扫描工程细节到位且测试非空洞。** 禁 `.all()`、`StatementSync.iterate()`、`byteOffset % 4` 非对齐 `DataView` 回退、截断 blob 返 NaN 跳过、出堆后才 `JSON.parse(locator_json)`（plan:10, 286-290）。测试用 `padded.set(blob,1)` + `subarray` 构造真实非对齐视图并断言 `byteOffset % 4 === 1`（plan:118-122），是可证伪断言。
5. **数学原语测试具体可证伪。** `FixedMinHeap` 用 6 个互异分值验容量 3 与降序 `['c4','c2','c6']`（plan:133-147）；`encodeUnitVectorBlob` 的空/零范数/NaN/>4096 四条拒绝（plan:126-131）；`model_key` 尾斜杠等价、dims 与 model 区分（plan:103-112）均正确。
6. **浏览器侧零 Node 依赖纪律与文案诚实性完全正确。** `looksLikeLanUrl`（`client-huaanwork/logic/agentsLogic.ts:104`）实盘语义与 `isLanEndpoint`（`packages/huaanwork-policy/src/network.ts`）等价：localhost/`*.localhost`/`*.local`/回环/RFC1918/169.254/`fe80::/10`/`fc00::/7`。计划第 3 条「不做 DNS、`gpu-box.local` 放行、`nas.internal` 拦截、严禁写成拦截所有内网域名」与源码相符，且明确禁止渲染进程导入 `@huaanwork/policy/network`（含 `node:net`）。
7. **路由计数与预算判断准确。** 实盘四处契约确为 109（`routes.spec.ts`、`route-contract.spec.ts:522-523`、`knowledge-organizer.spec.ts`、`api.spec.ts`）。`knowledge.testEmbedding` 的 5 s 落在 `api.ts` `REQUEST_TIMEOUT_MS = 180_000` 内，无需进 `LONG_RUNNING_METHODS`。
8. **退场预算链路自洽，符合规格 ≤1 s。** `DEFAULT_KNOWLEDGE_DISPOSE_BUDGET_MS = 950`（`host.ts:66`）、`visionTranscriber.dispose()`（:1556）已在并行 `tasks` 结构内，可直接挂 `backfiller.dispose()`（plan:375 `<100 ms`）。
9. **安全底线明确。** Bearer 头而非 URL 携带密钥、空 `api_key` 合法（本地 Ollama/vLLM 必需）、非 2xx 零正文回显、`testEmbedding` 绝不篡改已保存 `settings.json`（plan:451）、`writeHuaanworkSettings` 已 `writeFileAtomic(..., {mode:0o600})`（`settings.ts:368`）。**零新增 npm 依赖** → `verify:licenses` / `verify:notices` 平凡满足。
10. **逐字落实 M2-2 交接约束。** 视觉下拉空值 `""` 展示「自动（跟随当前激活模型）」并严格按 `resolveVisionModel(settings)` 展示生效/失效三态（plan:539）；`MAX_VISION_PDF_PAGES = 50` 只读化、绝不渲染可编辑页数输入框（plan:540,554），符合规格 §6.3 与 D6。
11. **TDD 骨架真实。** 6 个 Task 均 Red→Green→commit，Red 步骤确实可失败；Task 1/3/4 的 `git add` 与 Files 段落逐一对齐。
12. **检索模式线缆与标签实盘已全覆盖。** `rpc-types.ts:840` `searchMode` 已含 `'fts'|'fts-backfilling'|'fts-fallback'|'hybrid'|'chunk'`；`App.tsx:7058` `KNOWLEDGE_SEARCH_MODE_LABELS` 已含四态中文标签（渲染点 :7249）。Task 4/5 对这两处是核对而非实现。

## 2. 阻断项（B — 必须先修订计划，否则不可开工）

**0 项。** 逐项核查数据丢失、密钥泄漏、上游正文回显、门禁绕过、源目录写入五类风险，均未发现 B 级缺陷：回填批量写入有 `BEGIN IMMEDIATE`/`ROLLBACK`（plan:284）、不删用户数据、不触碰 `sourceDir`；HTTP 全部经既有 fail-closed 出口；密钥不落 URL/日志。架构选型（Worker 游标 + 定长堆 + `(chunk_id, model_key)` + 覆盖率门禁）与规格 D5 一致，方向成立。下列 I 项修复后即可实施。

## 3. 同轮应补项（I — 纯工程修订，写入计划正文时一并落地）

> 本节 8 项不需要 Owner 拍板，属计划文本/契约/类型层面的确定性修订。需 Owner 裁定的 5 项见 §4。

### I-1【dims 漂移】`state.modelKey` 与 `result.dims` 失配 → 静默假 `hybrid` 且永久停滞（最高优先）

- **位置**：plan:283（按 `MAX(updated_at)` 选最新匹配）、plan:478-480（`embedQuery` 后 `storage.searchVectorTopK(state.modelKey, result.unitVectorBytes, result.dims, 60)`）。
- **问题与实证**：`state.modelKey` 来自库内已存 dims，`result.dims`/`result.modelKey` 来自活体查询。端点 dims 漂移（Ollama 重拉模型、vLLM 改配置、代理改维度）而 model 名不变时，SQL `model_key = state.modelKey AND dims = result.dims` 命中 0 行 → `fuseSingleKbRrf(ftsHits, [], 30)` 退化纯 FTS，却仍标 `'hybrid'`。更糟：旧行仍满足 `coverage >= 0.95`，`listChunksMissingEmbedding(state.modelKey)` 查不到缺失 → 永远不再按新 dims 回填，形成永久静默降级。计划把 dims 写进 `model_key` 正是为隔离这种变化，检索路径却没用活体 key，自相矛盾。Task 4 的模型切换测试只改 model 名、不改 dims，无覆盖。
- **修法**：以 `result.modelKey`/`result.dims` 为检索权威；`result.modelKey !== state.modelKey` 时按该库覆盖率 0 处理 → 标 `'fts-backfilling'` + `scheduleKb`，绝不用失配 dims 做点积。补一条「同名模型 dims 漂移」失败测试。

### I-2【签名/字段】`searchVectorTopK` 三处签名互不一致，且 SELECT 列缺 `content` 等必需字段

- **位置**：plan:238 `(db, modelKey, queryUnitBytes, dims, limit)`；plan:286 `(db, kbId, kbName, modelKey, queryUnitBytes, dims, limit)`；plan:480 客户端 `storage.searchVectorTopK(state.modelKey, result.unitVectorBytes, result.dims, 60)`。
- **实证**：`VectorKbCandidate extends Omit<SingleKbCandidate,'bm25'>`（plan:232）强制要求 `kbId/kbName/docId/relPath/sha256/extractConfigHash/chunkId/ordinal/headingPath/locator/content`（`ranker.ts:32-48`）。既有同族 API 一律显式传 `kbId/kbName`：`storage-client.ts:63` `searchFts(kbId, kbName, query, limit)`、`host.ts:1314` 调用点。故 plan:286 的 db 级签名正确，plan:238 与 plan:480 均缺 `kbId/kbName`，无法产出合法类型。另一硬缺口：plan:288 的 SELECT 只列 `d.rel_path/d.sha256/d.extract_config_hash/d.size/d.mtime_ms`，未列 `c.content`（也未列 `c.chunk_id/c.doc_id/c.ordinal/c.heading_path`）。而 `content` 是载荷字段：`mergeMultiKbResults` 短语加分（`ranker.ts:130`）与 `host.ts:1367` `excerpt: candidate.content.slice(...)` 都依赖它，缺失即 TypeError 或空摘录。
- **修法**：统一为 db 级 `(db, kbId, kbName, modelKey, queryUnitBytes, dims, limit)`、客户端级 `(kbId, kbName, modelKey, queryUnitBytes, dims, limit)`；plan:288 显式补全 `c.chunk_id, c.doc_id, c.ordinal, c.heading_path, c.locator_json, c.content`，注明「Top-K 堆内保留 content 供短语加分与 excerpt，堆外行立即丢弃」。

### I-3【类型断裂】`mergeMultiKbResults` 返回类型未随 union 放宽

- **位置**：plan:294「让 `mergeMultiKbResults` 支持接收 `SingleKbCandidate | HybridRankedCandidate`」。
- **实证**：实盘返回 `Array<SingleKbCandidate & { score: number }>`（`ranker.ts:119`，`bm25: number` 必填），末尾 `.map(entry => ({...entry.candidate, score}))`（:136）。入参放宽为含 `bm25?: number` 的 `HybridRankedCandidate`（plan:241-245）后返回类型不再成立 → tsc 报错。`host.ts:1304` `const perKb: Array<SingleKbCandidate[]>` 与 :1325 调用点同样需放宽。运行时安全性已核实：全仓 `.bm25` 唯一消费点是 `ranker.ts:102`（rerank 内部），`KnowledgeSearchHit`（`host.ts:95-111`）不含 bm25 → 放宽为可选在运行时安全，纯属类型声明缺口。
- **修法**：计划钉死新签名，入参 `readonly (readonly (SingleKbCandidate | HybridRankedCandidate)[])[]`、返回 `Array<(SingleKbCandidate | HybridRankedCandidate) & { score: number }>`（或统一收敛为 `HybridRankedCandidate & {score}`），并显式列出 `host.ts:1304/1325` 为改动点。

### I-4【路由契约】三张表只提一张：一处硬失败、一处空洞通过

- **位置**：plan:24（只写「`125–156` 行 `settings.get`/`settings.set` 校验键集合」）、plan:89、plan:449-451（只说「契约返回键」）。
- **实证**：`route-contract.spec.ts` 有三张表：`OPTIONAL_KEYS_WHITELIST`(:16)、`CLIENT_REQUIRED_KEYS`(:102，settings 键 125/142)、`SERVER_EXPECTED_KEYS`(:283，settings 键 306/323)。`verifyMethodContract`(:480-515) 做严格双向 Set 相等（:504），:537-539 三表全用 `?? []`。
  - **(a) 硬失败**：只按 plan:24 给 `CLIENT_REQUIRED_KEYS` 加 `knowledge_embedding`、漏 `SERVER_EXPECTED_KEYS:306-338` → 双向 Set 不等 → Task 1 Step 4 的 Green 永远不可能通过。
  - **(b) 空洞通过（更危险）**：新路由 `knowledge.testEmbedding` 若三张表都不登记，两侧均 `[]` → Set 相等 → 契约测试空洞通过，响应键根本没被钉住。这正是 AGENTS.md M2-2 `G4-I4` 已烧过的缺陷类型。
- **修法**：计划逐字列出：① `settings.get`/`settings.set` 在两张表（125-158 与 306-338）同步加 `knowledge_embedding`；② 新路由登记 `CLIENT_REQUIRED_KEYS['knowledge.testEmbedding'] = ['ok']`、`SERVER_EXPECTED_KEYS[...] = ['ok','dims','latencyMs','modelKey','errorCode','message']`（按 §4 I-6 最终裁定的线缆形状）、`OPTIONAL_KEYS_WHITELIST[...] = ['dims','latencyMs','modelKey','errorCode','message']`；③ 加非空洞断言（如 `expect(SERVER_EXPECTED_KEYS['knowledge.testEmbedding']).toContain('ok')` 且 whitelist 非空），防 `?? []` 静默放行。

### I-8【回填生命周期】rebuild 完成后不重排（规格明文缺失），boot/rebind/retrySkipped 收口未覆盖

- **位置**：plan:471-472（只在 ingest/sync/rescan + `notifySettingsChanged` 排期；只在 `removeKb`/`rebuildKb` 取消）。
- **实证与规格**：
  - **rebuild 完成**：规格 §6.4:299 明文「恢复运行态：…触发 M2 向量回填与…整理排期」。实盘 `host.ts:982-987` 重建成功分支只调 `notifyOrganizerPending(kbId)`。重建把 `chunk_embeddings` 从零重建（§6.4:289），覆盖率归零；计划只 cancel 不 reschedule → 该库停在 `fts-backfilling` 直到有人检索。这是规格明文要求的功能缺失。
  - **排期前置**：plan:471 只说「打开且非重建中」，未排除 `maintainingIds`/`deletingIds`/`wiki-reset-pending`/`index-error`。rebind（`host.ts` 维护门闩）替换/删除 `chunks`（§6.4:280-281），在途批次可能写入已不存在的 `chunk_id` → FK violation 整批 ROLLBACK 进退避。
  - **retrySkipped**：`host.ts:999+` 视觉补跑产出新切片，计划排期点未覆盖其 `done` 收口。
  - **boot**：`host.ts` `start()` 逐库 `engine.startKb`，计划未在此排期；规格未强制，但应显式说明「懒恢复（靠检索触发）」取舍。
- **修法**：在 `rebuild()` 成功分支（`host.ts:982-987` 同处）显式 `backfiller.scheduleKb(kbId)`；排期前置改为「已打开 && `!maintainingIds.has` && `!deletingIds.has` && 非 `wiki-reset-pending`/`index-error`」；`update(sourceDir)` 与 `retrySkipped` 停机序列调 `cancelKb`，`retrySkipped` 的 `done` 收口调 `scheduleKb`；boot 续补要么实现要么写明懒恢复取舍。各补一条测试。

### I-9【model_key 归一化】`/v1` 补全与 `computeEmbeddingModelKey` 不同口径 → 模型身份分裂

- **位置**：plan:165-166（`normalizeEmbeddingBaseUrl` = trim + 去尾 `/`）vs plan:363（`http://h:11434` 与 `http://h:11434/v1` 都归一化为 `.../v1/embeddings`）。
- **问题**：两个 URL 打到同一端点却产生不同 `model_key`。用户只是补了个 `/v1`（极常见编辑），覆盖率即归零、全库重补、旧行永久留存。现有测试（plan:103-112）只覆盖尾斜杠，恰好漏掉这个真实缺陷。
- **修法**：让 `computeEmbeddingModelKey` 消费与 `buildEmbeddingsUrl` 同一归一化结果（先补 `/v1` 再算 key，或统一为「去 `/v1` 后缀的 origin+path」），并补断言 `computeEmbeddingModelKey('http://h:11434', m, d) === computeEmbeddingModelKey('http://h:11434/v1', m, d)`。与 N-12 一并修。

### I-11【验收诚实性】Task 6 以合成样本替代 `E2E-REAL`，且完全缺打包体积增量门禁

- **位置**：plan:632-641，尤其第 1 项「导入 30 份人工构造样本」。
- **规格与兄弟计划明文**：规格 §6.2:260 第（3）项「在 §11.2 补齐真 Office VM 多版本/真加密/多态页眉页脚与文本框实测（`E2E-REAL`）」；§12 M2 准入门禁含「§11.2 视觉/真 Office `E2E-REAL` 真机验收项」。M2-1/M2-2 计划均已结转「不以合成样本替代 `E2E-REAL`」+「`PACKAGED-PENDING`：补齐跨平台打包体积与 `packaged-runtime-smoke` 实测」。
- **问题**：M2-3 是 M2 最后一个里程碑（§12「功能发布要 M1 和 M2 都通过」），Task 6 自称「M2 全仓无头门禁与 §11.2 真机验收清单」，却①用 30 份合成样本顶替 `E2E-REAL`，②完全没有 `package:dir` + `measure.mjs` 体积增量项（M2-3 新增源文件必然改变打包体积），③没有 SheetJS Advisory 重查/边界审计的收口或显式归属声明。plan:634「未跑通平台须标 Pending/Waived」是好的，但清单本身弱化了 M2 发布门禁。
- **修法**：第 1 项改为「30 合成样本回归（无头，已在 M2-1 落地）+ `E2E-REAL` 真 Office VM 实测（未跑则标 `BLOCKED/PENDING`，不得以合成样本宣称 Pass）」；新增「`package:dir` + `measure.mjs inventory/compare` 跨平台体积增量（`addedFiles<=1500`、`addedBytes<=134217728`、`removedFiles=0`、`nativeViolations=[]`），未实跑平台一律 `PACKAGED-PENDING`」；显式声明 Advisory 重查/边界审计已由 M2-1 Task 0 收口（引用其证据路径）或列出本期义务。

### I-13【别名污染】`emptySettings()` 浅拷贝会共享 `knowledge_embedding` 嵌套对象

- **位置**：plan:66（默认 `{ base_url:'', model:'', api_key:'' }`）、plan:172（「更新 `emptySettings()`」）。
- **实证**：`settings.ts:66-91`：`defaultSettings` 是模块级常量，`emptySettings()` 只做 `{...defaultSettings, models: defaultSettings.models.map(e => ({...e}))}` —— `models` 被显式深拷，其它字段浅拷。新增嵌套对象后所有 `emptySettings()` 调用共享同一引用；`host.ts` 回落 `() => emptySettings()` 每次返回同一嵌套对象。计划 Step 1 断言 `emptySettings().knowledge_embedding` 等于 `{...}`（plan:86）对别名缺陷完全无感（形状对、引用错）。
- **修法**：plan:172 显式要求 `emptySettings()` 克隆该嵌套对象（照 `models` 先例），补别名测试：`const a = emptySettings(); a.knowledge_embedding.model = 'x'; expect(emptySettings().knowledge_embedding.model).toBe('')`。

## 4. 需 Owner 裁定

> 以下 5 项均为**计划偏离规格明文契约或触及保留/可见性策略**，按项目硬约定（偏差须显式裁定 + 规格写回，不得静默变更）必须先拍板再实施。每项给出选项与建议；裁定后写入计划新增「规格偏差与裁定」小节并同步规格对应段落。严重度仍属同轮应补（I），编号与 §3 连续。

### I-5 `knowledge_embedding` 丢弃 `enabled` 字段

- **规格依据**：§7.2:383 逐字「`AppSettings.knowledge_embedding` 为 `{ enabled, base_url, model, api_key }`」。
- **计划现状**：plan:60-66 `{ base_url, model, api_key }`，以「`base_url`+`model` 非空」为启用门（plan:471,475）。全文无偏差说明、无裁定引用、无规格写回。
- **功能后果**：用户无法「保留配置但临时停用向量检索」，只能清空字段（丢配置）。契约测试只钉顶层键，嵌套对象形状变化对门禁完全不可见。
- **选项 A**：补 `enabled: boolean`（默认值需一并裁定）并在 Task 5 加开关。
- **选项 B**：保留三字段设计，在计划写明理由（非空即启用、避免双开关歧义、与 UI 无独立开关一致），写回规格 §7.2 后实施。
- **建议**：B（与现 UI 规格一致、避免「配置了但 enabled=false」与「base_url 为空」双重停用语义歧义），但必须承认偏差 + 写回 §7.2。
- **写回点**：规格 §7.2:383；计划 Task 1 Interfaces + Task 5。

### I-6 `knowledge.testEmbedding` 线缆响应改键

- **规格依据**：§9.3:520「返回 `{ ok, dims?, latencyMs?, error? }`」。
- **计划现状**：plan:438 `{ ok, dims?, latencyMs?, modelKey?, errorCode?, message? }`；内部类型 `TestEmbeddingOutcome`（plan:341-343）同形。把 `error` 改名 `message` 并新增 `errorCode`/`modelKey`，是线缆契约变更，未承认、未裁定，且会写进四处契约测试，等于用实现反向覆盖规格。
- **选项 A**：内部 `TestEmbeddingOutcome` 自由用 `errorCode/message`；线缆层保留规格的 `error` 字段承载可读消息，`errorCode`/`modelKey` 作为可选增补列入 `OPTIONAL_KEYS_WHITELIST`。
- **选项 B**：采用计划新线缆形状，写回规格 §9.3 后实施。
- **建议**：A 为默认（线缆对齐规格、减少偏差面）；若 Owner 认为 `errorCode` 对前端按码渲染自有中文文案有价值（见 N-13 的 mask 缺陷规避），可选 B 并把 `errorCode` 钉为必含键。
- **写回点**：规格 §9.3:520；计划 Task 4 RPC 契约 + I-4 三表登记。

### I-7 向量臂 Top-60 偏离规格「全文与向量各取 Top-30」

- **规格依据**：§7.2:384「单库内 RRF 使用 `score = Σ 1/(60 + rank)`，全文与向量各取 Top-30」。
- **计划现状**：plan:11、plan:480 向量取 Top-60（堆 K=60）后 `fuseSingleKbRrf(..., 30)`。核实 FTS 臂确是 SQL Top-60（`storage-db.ts` `SEARCH_FTS_MAX_LIMIT=60`、`host.ts:72` `SEARCH_FTS_LIMIT=60`）→ `rerankSingleKbCandidates` 出 30 → 进 RRF 的是 30；向量臂进 RRF 的是 60，两臂池容量不对称。第 31-60 名向量命中（`1/91…1/120`）会与 FTS 第 20-30 名（`1/80…1/90`）竞争，改变排序语义。
- **选项 A**：向量臂改为 30，对齐规格字面。
- **选项 B**：保留 60，在计划写明理由（更大向量池召回更好、与 FTS 臂 60→30 的对称性），写回规格 §7.2 后实施。
- **建议**：B 可接受（取更大向量池再融合是合理改进），但须承认偏差 + 补一条断言钉住两臂进 RRF 的实际条数，避免日后漂移。
- **写回点**：规格 §7.2:384；计划 Architecture + Task 2/4。

### I-10 旧 `model_key` 向量行无保留/清理策略与体积上限

- **规格依据**：§7.2:383「换模型只新增 `(chunk_id, model_key)` 行，不覆盖其它模型」——要求保留，但未规定无限保留；§2.3 软上限单库 50,000 切片、dims ≤ 4,096。
- **计划现状**：plan:9、plan:447「保留旧 `model-a` 行以便切回时即时恢复」，无任何 GC/上限；plan:641 验收只验「内存平稳」，无磁盘项。
- **量化**：`50,000 × 4,096 × 4 B = 819,200,000 B ≈ 781 MiB` 每模型每库；常见 1024 维也 ≈195 MiB。切几次模型即数 GB，磁盘膨胀会拖垮 WAL/checkpoint、打包体积与退场 `close()`，且用户不可见。
- **选项 A**：每库最多保留 N 个 `model_key`，LRU 按 `MAX(updated_at)` 淘汰（N 需裁定）。
- **选项 B**：本期不清理 + 明确体积告警阈值，写回规格 §7.2 保留语义后实施。
- **建议**：需 Owner 定 N 或明确「本期不清理」；无论 A/B，§11.2 都应补一条「大容量向量库 `index.sqlite` 体积与切模型后增长」实测项。
- **写回点**：规格 §7.2:383 / §2.3；计划 Architecture + Task 6 §11.2。

### I-12 回填失败的「脱敏事件/状态」无归属文件，封闭事件类型未列改

- **规格依据**：§8.3:446 事件种类列表与 :448 列表相位均无 embedding 相关项。
- **计划现状**：plan:376「通过脱敏事件/状态可读」、plan:395 `getStatus(kbId)`。`KnowledgeEventKind`（`knowledge/types.ts:90`）是封闭 union，19 个种类无任何 embedding 项；`types.ts`、`knowledge/events.ts` 不在任何 Task 的 Files 或 `git add` 列表。
- **问题**：若「事件」指 `events.jsonl`，必须扩 `KnowledgeEventKind` + 写回 §8.3 + 改 `knowledge-events.spec.ts`；若指进程内状态 + `console.warn`，则用户对回填失败无任何持久可见性（`fts-backfilling` 是唯一信号，且不区分「正在补」与「补不动」）。两种解读都没钉死，执行代理会自行发明契约。
- **选项 A**：扩 `KnowledgeEventKind`（如 `embedding_backfill_failed`）+ 写回 §8.3 + 列改 `types.ts`/`events.ts`/`knowledge-events.spec.ts`，持久可审计。
- **选项 B**：本期不新增 `events.jsonl` 种类，回填失败仅经 `getStatus` + 脱敏 `console.warn`，在计划写明「用户可见性限于 `searchMode`」为 acknowledged 取舍。
- **建议**：B（本期最小化、不扩事件面），但必须写明取舍与归属；若 Owner 要持久审计则选 A。
- **写回点**：规格 §8.3（若 A）；计划 Task 3 Files + `git add`。

> **附带需注明（非裁定，属 N-10）**：`EMBED_BACKFILL_BATCH_TIMEOUT_MS = 30_000`（plan:332）与规格 §2.3:76「Embedding HTTP 超时 5 秒后降级全文」字面不一致。查询 5 s 已符合；批量 30 s 与 M2-2 vision `DEFAULT_TIMEOUT_MS = 30_000`（`http-fetch.ts:54`）先例一致，属合理区分。请在计划注明「5 s 是查询降级口径，30 s 是后台批量口径」，以免被当成偏差。

## 5. 不阻断项（N — 可顺手收敛，不阻塞主链路）

- **N-1 `maskSecrets` 归属锚点错（会导致 import 编译失败）**：plan:28、plan:359 指 `knowledge/events.ts`。实盘唯一导出点是 `src/mask-secrets.ts:43`；`knowledge/events.ts:22` 只是导入方（:100 使用），不 re-export。照计划写 `import { maskSecrets } from './events.ts'` 直接报错。改为 `../../mask-secrets.ts`（Host 侧）/`../mask-secrets.ts`（knowledge 目录内）。
- **N-2 行号漂移**：plan:473「约第 1244 行」，实盘固定 `searchMode: 'fts'` 在 `host.ts:1372`（`search()` 整体 1296-1376）。
- **N-3 Task 5 把已落地字段写成新增，且未保 B-I5 回归**：plan:534-535「在 `ModelEntry` 与 `Draft` 增加 `supports_vision?: boolean`」——实盘 `Settings.tsx:20` 与 :100 已有（M2-2 B-I5 只保留字段、刻意不加控件）。真正新增的是勾选框。加控件后 `draft.supports_vision` 从 `undefined` 变 `false`，`saveDraft`（:446-447）条件展开语义随之改变，必须保证既有测试 `tests/client-huaanwork/settings.spec.ts:172`「preserves supports_vision ...(B-I5)」仍绿，且勾选框初值取自 entry。计划应点名这条回归。
- **N-4 检索模式标签实盘已全覆盖，检查锚点指错文件**：plan:531/570 指向 `KnowledgeBaseView.tsx`，实际四态中文标签在 `App.tsx:7058`（`KNOWLEDGE_SEARCH_MODE_LABELS`），渲染点 :7249；`rpc-types.ts:840` 也已含五值。Task 5 Step 3.2 基本是核对而非实现。锚点改为 `App.tsx:7058`，并把 `App.tsx`（若需改）纳入 Task 5 Files/`git add`（现 plan:591-594 只有 4 文件，漏条件修改项）。
- **N-5 `ModelSettingsPayload` 未扩展会被超额属性检查拦下**：`Settings.tsx:23` 的 `ModelSettingsPayload` 不含 `knowledge_vision_model_id`/`knowledge_embedding`。plan:547/557 要求 `rpcCall('settings.set', {...})` 提交这两键，对象字面量触发 TS excess property check。Task 5 须显式列出扩展该类型（并考虑 `rpc-types.ts` 线缆类型归属）。
- **N-6 新候选类型归属模块未定，存在反向 type-only 依赖**：plan:213 把 `VectorKbCandidate` 注在 `storage-db.ts`，而 `fuseSingleKbRrf` 在 `ranker.ts`（plan:246-250）需要它 → `ranker.ts` 要 `import type` 自 `storage-db.ts`，而 `storage-db.ts:38` 已 `import type { SingleKbCandidate } from './ranker.ts'`。虽是类型-only（擦除后无运行时环），方向别扭。建议统一落 `ranker.ts`（或 `types.ts`）；若落 `types.ts`，Task 2 Files 与 `git add` 须补该文件。
- **N-7 替代文件路径与 `git add` 不一致；Task 6 无 commit 步骤**：plan:256/264 允许「或新建 `knowledge-embedding-storage.spec.ts` / `knowledge-hybrid-ranker.spec.ts`」，但 plan:310-316 `git add` 只列固定两文件 → 选替代路径会漏提交。plan:603 允许 Task 6「就地修补」，但 Task 6 无 Step commit → 修补改动留未提交。钉死单一文件名，给 Task 6 补条件提交步骤。
- **N-8 `mergeSettings` 对 `knowledge_embedding` 对象内语义未钉**：plan:88 只说「允许 `api_key:''` 清空」与「省略时原值不丢」，未规定部分字段更新是整对象替换还是逐字段合并。AGENTS.md 已记 `subagent.maxDepth` 逐字段合并导致 transient 残留的教训。显式选定（建议 present 即整对象替换、三字段一起提交，与 Task 5 保存按钮语义一致）并补测试。
- **N-9 未要求处理 `truncated` 与 JSON 解析失败**：`http-fetch.ts:173` 的 `readCappedBytes` 静默截断并回传 `truncated: true`，不报错。plan:388-390 只说「应用响应上限 + 解析 JSON」，未要求检查 `truncated` 或归因 `JSON.parse` 失败 → 截断 JSON 以未分类异常冒泡。4 MiB 上限本身够用（16×4096 float × ~20 字符 ≈ 1.31 MB）。补：`truncated === true` 或解析失败一律归脱敏 `invalid-response` 类错误并进退避，绝不抛穿队列。
- **N-10 批量 30 s 超时与规格字面不一致（未注明）**：见 §4 附带需注明项。
- **N-11 无扫描耗时预算与覆盖率缓存**：单库 50,000×4,096 全量点积 ≈ 2×10⁸ 次浮点运算，在串行且跨库共享的 Storage Worker 内可能阻塞其它库 FTS 与入库数百 ms（非对齐 `DataView` 回退更慢）。规格 §0:17 只说「不把一次向量点积写成必然击穿探针」，并未豁免串行阻塞。plan:476 每次检索每库重算覆盖率（`DISTINCT dims` + `COUNT` + 覆盖 `COUNT`）。建议：① `knowledge-storage.spec.ts` 加真实规模（如 50k×1024）扫描耗时上界断言；② 按 `(kbId, modelKey)` 缓存覆盖率并在写入/重建/删库时失效。
- **N-12 URL 归一化不够健壮**：`normalizeEmbeddingBaseUrl` 只 trim + 去尾 `/`（plan:165），不处理 query/fragment/主机名大小写；`buildEmbeddingsUrl` 对 `http://h/v1?x=1` 会拼出 `http://h/v1?x=1/embeddings`。建议用 `new URL()` 规范化（hostname 小写、丢弃 search/hash）后再补 `/v1/embeddings`，并让 `model_key` 消费同一结果（与 I-9 一并修）。
- **N-13 新 UI 主失败路径继承已裁定的 mask 缺陷（建议本期规避）**：`mask-secrets.ts` `WEB_URL = /https?:\/\/[^\s<>"']+/giu` 会把尾随中文吞进 URL；`workNetworkGateError` 消息含 `（${baseUrl}）`，故 `allow_network:false` + 默认端口公网端点（正是 plan:368/556 主测试用例 `https://api.openai.com/v1`）经 `maskSecrets` 后主机名被 punycode 化、句子被截断。非默认端口（如 `:11434`）因 `new URL` 拒绝被吸收的端口而原样返回。AGENTS.md M2-2 §10.8 R-4 已裁定另开任务修 `mask-secrets.ts`，本期不必修共享函数，但建议 Task 5「测试连接」失败提示按 `errorCode` 渲染自有中文文案（`network-blocked` → 「当前为仅局域网模式…」+ 跳转按钮），不要把 `maskSecrets` 后的整句直接当用户提示。这也是 I-6 保留 `errorCode` 的实际价值。
- **N-14 §11.2 清单缺两项与本期改动直接相关的验收**：① Windows「删库/重建时仍有在途回填」的文件锁与残留检查（M2-3 新增了 SQLite 写入方，属新风险，规格 §11.2:593 Windows 锁项需按此扩展）；② 引用芯片/右侧预览展示新 `searchMode` 四态的回归（规格 §11.2:595）。

## 6. 修订出口与准入

写入计划正文并满足下列条件后，做聚焦复审（不必全量重审），复审通过即可进入实施：

1. **新增「规格偏差与 Owner 裁定」小节**：集中 I-5/I-6/I-7/I-10/I-12（+ N-10 注明），逐条给「保留规格 / 改进 + 理由 / 待裁定」三态与 Owner 裁定结果，并按裁定写回规格 §7.2/§9.3/§8.3/§2.3 对应段落。这是本项目硬约定，也是本计划当前最大的治理缺口——5 处偏差无一处被承认。
2. **向量检索契约钉死（I-1/I-2/I-3 合并修订）**：在 Interfaces 段写出完整 `searchVectorTopK` 签名（db 级 + 客户端级）、完整 SELECT 列（含 `content`）、`mergeMultiKbResults` 新入参/返回类型与 `host.ts:1304/1325` 改动点；以 `result.modelKey/dims` 为检索权威并补「dims 漂移」失败测试。
3. **路由契约三表逐字（I-4）**：列出 `CLIENT_REQUIRED_KEYS`(125-158)、`SERVER_EXPECTED_KEYS`(306-338)、`OPTIONAL_KEYS_WHITELIST`(16 起) 待改行号与新路由登记键，加非空洞断言。
4. **回填生命周期补全（I-8）**：rebuild 成功分支显式 `scheduleKb`；排期前置排除维护/删除/恢复相位；rebind/retrySkipped 停机取消与收口排期；boot 懒恢复取舍写明。
5. **验收诚实化（I-11 + N-14）**：`E2E-REAL` 与跨平台 `PACKAGED-PENDING` 体积增量项补齐，不以合成样本宣称 Pass；补 Windows 在途回填文件锁与 `searchMode` 四态引用回归。
6. **顺手收敛 N-1～N-13**：尤其 N-1（maskSecrets import 路径，否则编译失败）、N-3（B-I5 回归）、N-5（payload 类型扩展）、N-9（truncated 归因）。
7. **既有回归套件写进各 Task Green 命令**：`putEmbedding`/`countEmbeddings` 唯一既有覆盖在 `tests/huaanwork-host/knowledge-sync-engine.spec.ts`（不在计划所指 `knowledge-storage.spec.ts`）；`search()` 改动波及 `knowledge-query-tools.spec.ts`（断言 `searchMode==='fts'`）、`knowledge-turn-freeze.spec.ts`、`knowledge-session-store.spec.ts`、`knowledge-lifecycle.spec.ts`、`knowledge-m1-e2e.spec.ts`。逐 Task Green 应自证既有行为零回归。

**建议复用既有缝（减少执行代理试错）**：`index.ts` 已注入 `readSettings`，`host.ts` `currentExtractContext()` 已是「实时读设置推导上下文」范式。embedding 配置建议同样从 `readSettings()` 推导（新增 `currentEmbeddingContext()`），只保留 `embeddingFetch?: typeof fetch` 作测试缝，去掉 plan:433/485 的 `getEmbeddingConfig` 平行读取缝——否则测试注入 `readSettings` 而未注入 `getEmbeddingConfig` 时向量检索会静默不启用。

**无需改动项请显式声明**：零新增 npm 依赖（`verify:licenses`/`verify:notices` 平凡满足）、无新 Worker 入口（`tsdown.config.ts` 无需改）、`tsconfig.tests.json` 通配已覆盖新 spec、`testEmbedding` 无需进 `LONG_RUNNING_METHODS`、`rpc-types.ts:840` 与 `App.tsx:7058` 已覆盖四态。

## 7. 评审方法与独立反证记录

- **派发**：`requesting-code-review` 技能 → 1 席 `general-purpose` 评审子代理，三轮只读（计划 → 规格 → 实盘逐锚点），未运行测试/构建，未派发嵌套子代理。
- **控制器独立反证（逐项复核承重论断，全部与实盘一致）**：
  - I-4：`route-contract.spec.ts` 三表（:16/:102/:283）+ `?? []`（:537-539）+ 严格双向 Set（:504）——确认「漏 SERVER 表致 Green 不可达」「新路由三表不登记致空洞通过」成立。
  - I-13：`settings.ts:86-91` `emptySettings()` 只深拷 `models`、`defaultSettings` 为模块级常量——确认嵌套对象别名风险成立。
  - I-8：`host.ts:982-987` rebuild 成功分支只调 `notifyOrganizerPending`；规格 §6.4:299 明文「触发 M2 向量回填」——确认功能缺失成立。
  - I-12：`knowledge/types.ts:90` `KnowledgeEventKind` 封闭 union 无 embedding 项——确认归属歧义成立。
  - I-2/I-3：`ranker.ts:32-48/119/130`、`storage-client.ts:63`、`host.ts:1304/1325/1367`——确认签名/字段/类型断裂成立。
  - I-5/I-6/I-7：规格 §7.2:383/384、§9.3:520 与 plan:60-66/438/11 逐字比对——确认三处偏差成立。
  - N-1/N-3/N-4/N-5：`mask-secrets.ts:43`、`Settings.tsx:20/100/446-447/23`、`App.tsx:7058`、`settings.spec.ts:172`——确认锚点与「已落地当新增」成立。
- **评审自纠**：控制器预设的「覆盖率分母 `partial` 纳入是否正确」疑点，经评审举证切片粒度 JOIN 与 `ORGANIZE_ELIGIBLE_SQL` 等价而**否定**，未列入问题。
- **严重度校准**：0 B（黄金路径可用、无安全 fail-open、无核心链路必然挂死）；13 I 中 I-1/I-2/I-3/I-4/I-8 为按字面执行即卡死或规格明文缺失的硬修订，I-5/I-6/I-7/I-10/I-12 为需裁定的偏差/策略，I-9/I-11/I-13 为正确性/诚实性/latent 修订（I-12/I-13 是 I 集中最软的两项，属澄清与一行修复，但计划自身断言对其无感，故仍列 I）；14 N 不阻塞主链路。
- **未改动声明**：本轮未修改计划、规格或任何实现文件；本文件为新增评审记录。

---

## 8. 主会话复核、严重度校准与 Owner 裁定建议（2026-12-06）

> 本节保留 §§1–7 原始意见，不覆盖 qwen4 的记录。复核基线仍为 `HEAD e1daae84036310b8f420cdf5ea0e62a221566def`；计划、规格和实现文件均未修改。本节均为复核结论与**推荐**，不是 Owner 已作出的裁定。

### 8.1 总体判决

- **维持 `ITERATE`，0 个 Blocker 的计划阶段定级合理。** 向量签名/字段、路由三表、回填维护生命周期和 URL 身份不闭环，确实足以让按字面实施卡 Green 或产生错误检索；总体架构无需推翻。
- **原 13 个 I 中，10 个维持 I；`I-3` 并入 `I-2` 后可降为类型接线 Minor，`I-10` 降为容量治理债务，`I-13` 降为防御性 Minor。** 另新增 1 个 Important：Embedding 响应 `index` 未要求唯一、完整、合法，可能把向量错配给文本（见 §8.4）。
- **原评审不是可原样执行的修订清单。** `I-1` 的 `scheduleKb` 处方不能发现新 dims；`I-8` 缺少 awaited cancel/drain 与维护解锁后的补偿排期；`N-1` 的相对路径目录标注写反；`N-5` 的 excess-property 解释不成立；`N-11/N-12` 的性能与 URL 处方也需调整。
- **Owner 事项可收敛。** `I-5/I-6/I-7` 是规格契约选择；`I-10` 只需确认是否接受本期容量债务；`I-12` 有仓内 `file_error` 先例，可作为确定性工程修订移出 Owner 清单。

复核采用 4 组只读子代理分组取证，主会话再对承重结论阅读完整相关函数并做只读复现。未运行实现测试或构建，因为本期尚无 M2-3 实现；这不构成任何功能门禁 PASS。

### 8.2 原 Important 逐项复核

| 项 | 复核判决 | 校准后的结论与处方 |
| --- | --- | --- |
| `I-1` | **事实成立，原修法不闭环；维持 I** | 旧 key 高覆盖、活体 dims 改变时，空向量臂仍会标 `hybrid`，静态配置下不能自愈；“永久”应限定为无重建/端点恢复等外部变化。查询成功后必须按 `result.modelKey/result.dims` **重新解析该 key 的覆盖率**，而不是与预选 `state.modelKey` 不同就一律视为零覆盖；历史 dims 切回可能已有完整索引。低于 95% 时把活体 `modelKey/dims` 显式传给本轮 backfill，或强制一次 `modelKey=null` 首探，否则 `listChunksMissingEmbedding(oldKey)` 仍为空。目标明确后，响应 key/dims 不一致不得入库。 |
| `I-2` | **成立，维持 I；处方放宽** | 三处签名不一致及完整溯源字段缺口属实；`content` 被 `ranker.ts:129-136` 和 `host.ts:1367` 实际消费。最终 Top-K 候选必须水合全部字段，但扫描堆不必保存正文：可只保留 `chunkId/score`，Top-K 后按既有 `searchFts` 投影二次水合；堆保留完整行也是容量为 60 的可行实现，不应写成唯一解。 |
| `I-3` | **事实成立；并入 `I-2`，单项降 N** | `ranker.ts:115-136` 返回类型及 `host.ts:1304/1325` 确实要随候选类型放宽，但这是编译期机械接线，无独立运行时故障。不要把所有候选强转为 `rrfScore` 必填的 `HybridRankedCandidate`；用共同基础类型、泛型或精确 union。 |
| `I-4` | **成立，维持 I** | `route-contract.spec.ts:16/102/283` 三表、`:499-504` 严格 Set 比较及 `:537-539` 缺表回退 `[]` 均经主会话复核。除登记三表外，应断言三表均有本路由条目，并分别运行成功/失败响应键测试；只断言一个非空数组不足以覆盖所有空洞。 |
| `I-5` | **成立，维持规格契约 I** | 规格 §7.2 明确有 `enabled`，计划确实静默删除。地址/模型是配置完整性，不等同于启停开关；“双开关必然歧义”不成立。推荐见 §8.3 R-1。 |
| `I-6` | **成立，维持规格契约 I** | 规格 §9.3 是 `error?`，计划改为 `message?` 并增键。内部类型可自由设计，但线缆契约应最小偏离；推荐见 R-2。 |
| `I-7` | **成立，维持规格契约 I；不推荐原建议 B** | 规格明确两臂 Top-30。Top-60 只是另一种召回/精排序取舍，不是无条件“合理改进”；更大向量池也可能让弱向量命中压过更强 FTS 命中。“与 FTS 60→30 对称”表述不准确。推荐见 R-3。 |
| `I-8` | **主体成立，boot 子项降 N；维持 I** | 重建成功后不立即排期违反规格 §6.4:299，但并非“永不恢复”：后续检索仍可懒触发。修法必须在 rebind/rebuild/retry/delete 改库或关库前 **await cancel + drain**，不能只调用同步 `cancelKb`。rebind 的 `onIndexCommitted` 在维护期发生（`sync-engine.ts:1388`），若排期排除 `maintainingIds`，须在 `host.ts:890-897` 解锁后按 `rebindSucceeded` 补偿；retry 只有非零候选才进入 `stopSequence`（`sync-engine.ts:2429-2436`），应在 `host.ts:1029` 解锁后补偿，零候选不误取消。实现需把 `sync-engine.ts` 的共享停机序列/options 纳入 Files、测试和 `git add`。boot 懒恢复只需写明取舍。 |
| `I-9` | **成立，维持 I** | 裸地址、`/v1`、`/v1/embeddings` 必须共用同一 canonical endpoint 身份，否则同端点分裂 key 并无谓全量重补。 |
| `I-10` | **部分成立；降 N / 容量债务** | 主会话复算：50,000 片时 1024 维为 `204,800,000 B = 195.3 MiB`，4096 维为 `819,200,000 B = 781.3 MiB`，原算术正确，未含 SQLite/索引/WAL 开销。`index.sqlite` 位于 `<profileDir>/workspace-knowledge/`（规格 §5.2），**不影响安装包体积**；“拖垮 WAL/close”尚无实测，“切几次即数 GB”需注明高维前提。`MAX(updated_at)` 是写入时间，不是真 LRU。推荐见 R-4。 |
| `I-11` | **主体成立，范围需校准；维持验收 I** | M2 发布门禁确实仍含真 Office `E2E-REAL` 和跨平台打包实证，不能用 30 个合成样本替代，也不能把带 `PENDING` 的合并写成发布 PASS。Advisory 与逐行边界审计已由 M2-1 闭环（M2-1 code review §§1–2），M2-3 应引用证据并只补本期增量，不重派旧实施债。macOS M2-2 已有打包证据，Windows 等仍未跑项继续如实标 `PENDING/BLOCKED`；`Waived` 只能由 Owner 明示。 |
| `I-12` | **归属歧义成立；转为工程 I，无需新增事件类型** | 不必在“扩封闭 union”和“仅 console.warn”间二选一。现有 `file_error` 已进入 `alerts` 筛选（`events.ts:55-74`），`KnowledgeBaseView.tsx:1452-1458` 渲染其摘要，且 M2-2 已有无 `relPath` 的按库错误事件先例。推荐见 R-5。 |
| `I-13` | **潜在别名成立；降 N，修复保留** | `emptySettings()` 确实只深拷 `models`，新增嵌套默认对象会共享引用；但当前 Host 设置读取路径只读，未证明现有用户路径会污染默认值。克隆与别名测试成本极低，应修，但无需与检索正确性同级。若选择原地逐字段 merge，再重新升级。 |

### 8.3 原 Minor、出口与补充证据复核

- **`N-1`：核心事实成立，但路径示例的目录标注写反。** 从 `knowledge/embedder.ts` 导入应为 `../../mask-secrets.ts`，现有 `knowledge/events.ts:22` 和 `http-fetch.ts` 就是该先例；`../mask-secrets.ts` 会指向不存在的 `huaanwork-host/mask-secrets.ts`。Host 直接位于 `src/huaanwork-host/` 的文件才使用 `../mask-secrets.ts`。
- **`N-2/N-3/N-4/N-6/N-7/N-8/N-9/N-10/N-14`：成立，N 合理。** 其中 `N-3` 必须保留 `settings.spec.ts:172-215` 的 B-I5 回归；`N-8` 建议“字段出现即校验并整对象替换”，禁止原地修改嵌套对象；`N-9` 的 `truncated:true` 与 JSON 解析失败统一归为脱敏 `invalid-response`；`N-10` 注明查询 5 秒、后台批量 30 秒即可。
- **`N-5`：类型缺口成立，所述编译原因不成立。** `ModelSettingsPayload` 应为读取/回写契约扩展，但 `rpcCall` 的 `params` 是 `unknown`（`api.ts:226`），请求对象字面量不会因此触发 excess-property check。按真实理由修，不要把错误解释写进计划。
- **`N-11`：同步串行阻塞风险成立，原性能处方过度。** `storage-worker.ts:363-369` 确为同步 API + 串行队列，但“数百 ms”未实测。50k 硬墙钟单测容易 flaky，应做可选基准和目标真机验收；覆盖率缓存先 profiling，不应未测量就扩状态与失效矩阵。
- **`N-12`：规范化缺口成立，但不应静默丢弃 query/fragment。** 用 `new URL()` 统一 canonical endpoint；对 query/fragment/userinfo 等不支持形态应明确拒绝并给可读错误，避免悄悄改变端点语义。
- **`N-13`：成立，主会话已复现。** 当前 `maskSecrets()` 会把默认端口公网 URL 后的中文一并吞入并 punycode 化，非默认端口形态保留原文；M2-2 Owner R-4 已裁定共享 helper 另开任务。本期 UI 按 `errorCode` 显示自有中文与权限跳转，未知错误才回退脱敏文本，不夹带修改共享 helper。
- **§6 第 7 条：部分成立。** `putEmbedding/countEmbeddings` 的既有覆盖确在 `knowledge-sync-engine.spec.ts`，应加入 Task 2 Green；`knowledge-query-tools.spec.ts`、lifecycle、m1-e2e 随 Task 4 跑有直接价值。turn-freeze/session-store 主要构造引用字面值，不必宣称为直接受影响套件，最终全仓 `check` 已兜底。
- **复用 `readSettings` 的建议成立，但只是防接线歧义的简化。** 生产已注入 `readSettings`（`index.ts:345-350`），Host 已有 `currentExtractContext()` 实时推导范式；优先派生 `currentEmbeddingContext()`，只保留 `embeddingFetch` 测试缝，或让可选 `getEmbeddingConfig` 缺省回退到 `readSettings`。
- **补充反证：不需要给向量增加内容 hash。** 文档重提取会在同一事务删除旧 `chunks` 并为新片生成 UUID（`storage-db.ts:790-840`），外键 `ON DELETE CASCADE` 会清掉旧向量；仅 SHA-256 与提取配置均不变才走元数据短路（`sync-engine.ts:982-986`）。这一潜在疑点经完整路径核查后排除。

### 8.4 对五项 Owner 事项的推荐

#### R-1（`I-5`）：推荐选 A，补回 `enabled`，默认 `false`

- **语义**：`enabled=false` 保留全部配置但不做查询 Embedding、不做后台回填，检索走 `fts`；`enabled=true` 但地址/模型不完整时显示“配置未完整”，同样零请求。这样不会有双重真值歧义。
- **理由**：临时停用、排障和控制公网 Embedding 费用是真实桌面使用场景；清空地址/模型才能停用会丢配置。显式默认关闭也避免填入配置后无意产生后台计费请求。
- **写回**：计划 Task 1/4/5 增加字段、开关和上述状态测试；规格 §7.2 补默认 `false` 与启停语义。若 Owner 坚持三字段，才选 B 并删除规格中的 `enabled`。

#### R-2（`I-6`）：推荐“A 的最小扩展”——保留 `error`，增加可选 `errorCode`，公开线缆不携带 `modelKey`

- **推荐线缆**：`{ ok, dims?, latencyMs?, error?, errorCode? }`。`error` 是脱敏可读消息，`errorCode` 是稳定机器码，供 UI 渲染 `network-blocked` 等自有中文；内部 `embedQuery` 仍返回 `modelKey` 供检索使用。测试连接 UI 没有 `modelKey` 消费场景，按 YAGNI 不从 RPC 暴露。
- **三表**：`CLIENT_REQUIRED_KEYS = ['ok']`；`SERVER_EXPECTED_KEYS = ['ok','dims','latencyMs','error','errorCode']`；`OPTIONAL_KEYS_WHITELIST = ['dims','latencyMs','error','errorCode']`。另以成功/失败运行时测试钉住实际分支键。
- **写回**：规格 §9.3 仅增加 `errorCode?` 及其用途；若 Owner 确需公开 `modelKey`，再按同样可选键规则增补，而不是默认暴露无消费者字段。

#### R-3（`I-7`）：推荐选 A，向量臂先改 Top-30

- **理由**：这是当前规格基线，且与 FTS 经 60→重排 30 后进入 RRF 的实际输入对齐。没有相关性对照集时，不能把 Top-60 称为质量改进。
- **若未来选 B**：先用固定中文语料比较 Top-30/Top-60 的召回与精排序，再写回规格，并用测试钉住两臂实际进入 RRF 的条数。算法参数变化不应只靠实现者偏好。

#### R-4（`I-10`）：推荐本期选“明确延期的 B”，不把自动 GC 夹带为发布阻断

- **本期最低义务**：计划/规格明确“不自动清理旧 key”的容量债务；§11.2 记录大容量库及切模型前后 `index.sqlite`/WAL 实测；保留“重建索引可回收派生向量”的说明。不得声称影响安装包体积，也不得声称已有 LRU 或体积告警。
- **理由**：旧向量是可重建派生数据，保留旧 key 不影响检索正确性；当前规格本就未要求 GC。自动淘汰涉及保留代数、在途模型和恢复语义，独立任务更安全。
- **若 Owner 要求本期限额**：推荐“当前 + 上一可用模型，另允许一个在途模型”的确定性保留，不要把 `MAX(updated_at)` 直接称为 LRU；只有新模型达到约定可用覆盖后才回收更老派生数据，并补删除边界测试。

#### R-5（`I-12`）：推荐复用 `file_error`，从 Owner 清单移出

- **落点**：backfill 通过宿主注入的事件回调写既有 `file_error`（`level:'error'`、可无 `relPath`、摘要为“向量回填失败：<脱敏原因>”），并保留进程内 `getStatus`。按 `(kbId, modelKey, errorCode)` 聚合/去重，退避重试不得刷满 500 行事件日志。
- **理由**：现有事件已能进入用户可见「告警与错误」，同时满足排障与审计，无需扩 `KnowledgeEventKind`、线缆 union 和筛选映射。只有 Owner 明确要求独立事件分类时才另扩类型；不推荐仅 `console.warn`，因为那没有用户可见性。

### 8.5 原评审遗漏的同轮修订

1. **新增 Important：Embedding 响应 `index` 必须防文本/向量错配。** 有计划 `:389-390` 只要求“按 index（若存在）重排 + 条数/维度一致”不够。若任一条目带 `index`，全部条目必须恰好覆盖 `0..N-1` 各一次；仅当全部缺失时才按响应数组顺序。混合缺失、非整数、负数、重复、越界均归为 `invalid-response`，不得写库，并补对抗测试。
2. **新增 Minor：提交策略互相矛盾。** 计划全局约束 `:30` 写“全仓门禁通过前不做 commit”，Task 1–5 却要求单步绿灯后提交。应选择一种明确策略；若保留逐 Task 提交，就删除前者，Task 6 的就地修补也补条件提交步骤。
3. **新增 Minor / 已知边界：同名同维更换模型权重不可由当前 key 检测。** `base_url + model + dims` 不是权重版本身份；端点原地换权重会混用新旧向量。本期至少写明该假设及“改模型名或重建索引”的人工恢复方式，不在无产品需求时新增权重指纹服务。

### 8.6 校准后的实施准入

1. 先完成 `I-1/I-2/I-4/I-8/I-9` 与新增 `index` 校验的闭环修订；`I-3` 随 `I-2` 一起落类型。
2. Owner 只需对 R-1～R-4 作选择；R-5 按既有 `file_error` 先例直接写入计划。所有实际选择再标注为“Owner 已裁定”，本节推荐不得被复制成裁定结果。
3. Task 6 改成“M2 发布门禁汇总 + 本期增量”：引用 M2-1/M2-2 已有关闭证据，保留真 Office、跨平台打包和 Windows 真机的真实状态，不重新分派旧实施工作。
4. 计划补齐实际触及的 `sync-engine.ts`、事件回调、回归套件和 Files/`git add`，统一提交策略后再做聚焦复审。完成这些文本修订前仍不进入 Task 1 实施。

本节撰写时只追加复核记录，未修改计划、规格、源码或测试，也未执行全仓门禁；后续 Owner 裁定与文档写回见 §8.7。

### 8.7 Owner 裁定结果与文档写回（2026-12-06）

Owner 明确采纳 §8 全部推荐：

- **R-1：补回 `enabled`，默认 `false`**，停用保留配置且零请求，配置不完整同样零请求。
- **R-2：公开线缆保留 `error`、增加 `errorCode?`，不公开 `modelKey`**；内部检索继续使用活体 key。
- **R-3：FTS 与向量进入单库 RRF 前各取 Top-30**。
- **R-4：M2-3 不自动回收旧模型向量**，登记容量债务、补磁盘实测并保留重建回收；后续 GC 另立任务。
- **R-5：复用 `file_error`**，按 `(kbId,modelKey,errorCode)` 聚合脱敏，不扩事件 union。

同时采纳其余校准结论：活体 key/dims 重算覆盖与定向回填、维护前 awaited drain、严格 `index` 校验、统一 canonical URL、逐 Task 提交、真实 M2 发布门禁汇总。

上述裁定已写入 M2-3 计划的「规格偏差与 Owner 裁定」及 Task 1–6，并写回设计规格 §§2.3、7.2、8.3、9.3–9.4、11.1–11.2 与 Decision Log `D20–D24`。本节记录的是实际裁定，不再是推荐；实现文件与测试仍未修改。

### 8.8 修订后聚焦复审与最终准入（2026-12-06）

- **独立只读复审结果**：0 Critical / 0 Important / 1 Minor。复审逐项核对活体 key、向量类型/正文、路由三表、维护 drain/补偿、五项裁定、严格 index、Files/`git add`、提交策略和打包 baseline 命令，未发现新的类型矛盾、空洞路由测试、相对路径错误或命令占位符。
- **唯一 Minor 已修复**：Task 6 原写“0 跳过”，但既有 `knowledge-sync-engine.spec.ts:1505` 在 Linux 条件跳过、`:3138` 在 Windows/root 条件跳过。现改为“0 失败；新增 M2-3 用例不得跳过，既有平台条件跳过逐项记录原因”。
- **最终计划准入：GO。** 可以按 Task 1→6 进入实施。该 GO 仅表示计划达到可实施质量，不是代码合并许可或任何测试/真机/发布 PASS；macOS、Windows、真 Office 与打包未跑项继续按计划如实留证。

---

## 9. 控制器独立复审 receipt（2026-12-06，Qoder 主会话）

> 本节是主会话对 Kimi3 修订后计划（795 行）+ 规格写回（D20–D24）的**独立只读复核**，不采信 §8.8 的自报 GO，逐项以实盘代码反证。基线仍 `HEAD e1daae84036310b8f420cdf5ea0e62a221566def`；计划与规格为工作区未提交修改，实现与测试未动，未跑门禁。

### 9.1 原意见逐项闭合核验

- **13 项 Important 全部闭合**：I-1 活体 key 重算覆盖 + 失配定向回填（plan:11/596-598，测试 :559）；I-2 签名统一 `(db,kbId,kbName,modelKey,queryUnitBytes,dims,limit)` + 两阶段扫描/水合补 `content`（plan:274-283/344-346）；I-3 `RankedKbCandidate` union 入参/返回 + host `perKb` 改型（plan:294/300-304/350）；I-4 三表逐字登记 + 非空洞断言 + 成功/失败运行时键（plan:28/544-548/564）；I-5 补回 `enabled` 默认 false（plan:78-86/664）；I-6 公开线缆 `{ok,dims?,latencyMs?,error?,errorCode?}` 不暴露 `modelKey`（plan:540-543/601）；I-7 两臂各 Top-30、堆容量 30（plan:42/345）；I-8 `cancelAndDrainKb` + `quiesceEmbeddingForKb` 注入共享 `stopSequence` + rebuild/rebind/retry 补偿排期（plan:436/535/589-590）；I-9 canonical base URL 统一、`buildEmbeddingsUrl` 复用（plan:193/490，测试 :124-140）；I-10 容量债务承认 + 磁盘实测（plan:13/794）；I-11 引用 M2-1/M2-2 已关闭证据 + 真 Office `E2E-REAL` 标 BLOCKED/PENDING + `package:dir`/`measure.mjs` 体积门（plan:765-788）；I-12 复用 `file_error` 聚合脱敏不扩 union（plan:591/478）；I-13 `emptySettings()` 克隆嵌套 + 别名测试（plan:106/200）。
- **14 项 Minor 全部闭合或承认为取舍**：N-1 import 改 `../../mask-secrets.ts`（plan:32/492）；N-2 行号改 `host.ts:1296-1376`（plan:592）；N-3 字段已存在只加控件 + 保 B-I5（plan:656-658）；N-4 改核对 `App.tsx` 不动 `KnowledgeBaseView`（plan:652/696）；N-5 见 §9.2 自我更正；N-6 候选类型统一落 `ranker.ts`（plan:285）；N-7 固定文件名 + Task 6 回归返回所属 Task（plan:237-238/34/729）；N-8 整对象替换（plan:108/201）；N-9 `truncated`/JSON 归因（plan:466/491）；N-10 5s/30s 口径注明（plan:46）；N-11 验收测耗时/RSS、缓存延后（plan:794）；N-12 `new URL` 拒 query/fragment/userinfo（plan:193）；N-13 按 `errorCode` 渲染自有中文（plan:670/682）；N-14 Windows 锁 + 四态引用回归（plan:791/793）。
- **§8.5 三项新增 + §8.8 一项 Minor 亦闭合**：严格 `index` 0..N-1 校验（plan:467/491）、提交策略统一为逐 Task Green→commit（plan:34）、同名同维权重替换边界写明（plan:9/46）、Task 6 改「0 失败 + 平台条件跳过逐项记录」（plan:753）。

### 9.2 实盘反证（控制器亲验，含一处自我更正）

- **N-5 原处方开错，修订更正成立**：`rpcCall<T>(method: string, params?: unknown)`（`api.ts:226`），params 为 `unknown`，对象字面量**不会**触发 excess-property 检查。原 N-5 的机制判断有误；`ModelSettingsPayload` 仍需为**响应/草稿类型**扩展，但非因 params 字面量检查。修订 plan:671 的更正正确，控制器承认此处低估了既有类型缝。
- **I-12 复用可行**：`file_error ∈ ['alerts']`（`events.ts:62`）、`relPath` 可选（:124/133）、`appendKnowledgeEvent(kbDir, input)`（:237）与 plan:591 调用形状一致。
- **Task 6 打包命令非占位**：`dsh-plugin-huaanwork/scripts/legacy-office-spike/measure.mjs` 实存（15,245 B）。
- **路由三表非空洞**：`SERVER_EXPECTED ∖ OPTIONAL = {ok} = CLIENT_REQUIRED`，集合双向相等且 `ok` 必含。
- **类型链与活体 key 自洽**：`RankedKbCandidate` union 两成员均含 `content`，`mergeMultiKbResults` 只读 position/content 不读 bm25；活体 key 失配守卫（plan:474/596）同时覆盖**搜索路径**与**主动回填路径**（响应 dims≠目标 key 时丢批零写、以活体 key 重排），dims 漂移不会写回旧 key。

### 9.3 残留取舍（非阻断，已承认）

- boot 未变化库由检索懒恢复（plan:560），规格未强制启动续补；主动回填在 dims 漂移下靠响应失配守卫自纠。
- N-11 性能无 CI 硬墙钟，验收测扫描耗时/RSS，覆盖率缓存延后到 profiling 证明需要——已知取舍，非正确性缺陷。
- 同名同维更换权重不可由当前 key 检测，已写明「改模型名或重建索引」人工恢复（plan:9/46）。

### 9.4 治理确认（已闭合）

计划「规格偏差与 Owner 裁定」与规格 `D20–D24` 均记「Owner 2026-12-06 采纳 §8 R-1～R-5」。**Owner 已于 2026-12-06 在 Qoder 主会话明确确认 R-1～R-5 五项均为其本人裁定**（含与控制器原推荐相反的 R-1 `enabled` 默认 false、R-3 两臂 Top-30），治理 receipt 补齐，「代填裁定须 Owner 亲裁」约定满足。规格 D20–D24 与计划裁定节的「Owner 采纳」记录据此属实，无需改回待裁。

### 9.5 判决

- **技术质量基准：达到（GO）。** 0 Critical / 0 Important 残留；原 13 I + 14 N + §8.5 三项 + §8.8 一项均闭合或承认为取舍。与 §8.8 自报 GO 一致，但本节为控制器独立反证后的确认。
- **治理：已闭合（§9.4）。** 五项 Owner 裁定经用户亲裁确认，计划与规格写回属实。
- **最终准入：GO，可按 Task 1→6 进入实施。** 该 GO 仅指计划达到可实施质量，不是代码合并许可或任何测试/真机/发布 PASS；macOS、Windows、真 Office 与打包未跑项继续按计划如实留证，带 PENDING 的里程碑合并不等同发布 PASS。

---

## 10. 第二席位独立复审 receipt（2026-12-06，Qoder 主会话新会话）

> Owner 在新会话再次要求对照规格与项目上下文审阅修订版计划是否达到可实施质量基准。本节是第三个独立席位：不复读 §8.8/§9 的自报结论，派发全新 `general-purpose` 评审子代理做只读复审（闭合逐项重验 + 独立找新问题），控制器随后对承重论断亲验反证并校准严重度。基线仍 `HEAD e1daae84036310b8f420cdf5ea0e62a221566def`；计划与规格为工作区未提交修改，实现文件未动，未运行测试/构建（无实现可跑）。

### 10.1 判定

- **GO（达到可实施质量基准），维持。** 0 Critical / 0 Important / 新增 6 Minor（`M-1`～`M-6`，其中 1 项经控制器反证部分推翻，见 §10.3）。
- 13 项 Important + §8.5 三项新增 + §8.8 一项 Minor **逐项闭合属实**，与 §9.1 结论一致；两席独立核验行号互证。控制器另抽验最复杂的 `I-8` 锚点：`sync-engine.ts` `stopSequence` 定义 :1696、三处 `await` :1725/:1793/:2436 与零候选 retry 分支 ;`host.ts` rebind 解锁补偿 :889-894、rebuild 成功分支只调 `notifyOrganizerPending` :980-988——计划 Task 4 的 drain/补偿改点与实盘精确对齐。`I-4` 锚点亦抽验：`route-contract.spec.ts` 三表 + `verifyMethodContract` 严格双向 Set 相等 + `?? []` 缺表回退（:537-539）均如计划所述。
- Task 4 Red 阶段语义成立：被改计数/契约的既有套件变红属正常 TDD（先改测试再实现）；`knowledge-lifecycle`/`knowledge-m1-e2e`（Test-only）在 Red 阶段应 PASS——默认 `enabled=false` 保持既有行为，计划列为回归守卫合理。

### 10.2 新发现 Minor（均不阻塞实施）

- **M-1**（plan:661）：视觉三态要求「严格按 `resolveVisionModel(settings)` 展示」，但 `vision-config.ts` 经 `extract-config.ts:14` 传递依赖 `node:crypto`，客户端不可导入该链；plan:661 括号已枚举三态文案，建议补一句「在 `Settings.tsx` 内联按 models/active_model_id/knowledge_vision_model_id 推导，不导入 host 模块」，消除导入歧义。
- **M-2**（plan:179-188）：Task 1 Red 三文件中 `route-contract.spec.ts` 自身不会红——`CLIENT_REQUIRED_KEYS` 全部用途（:102 定义、:537/:637 消费）都是静态表互比，无运行时响应键校验；往两张表同步加 `knowledge_embedding` 后 Set 相等仍成立。Red 由 math/settings 两文件达成，运行级 FAIL 仍成立；建议注明该文件红/绿预期，避免执行者误判。
- **M-3**（plan:772）：`git merge-base master HEAD` 若实施直接落在 `master` 上退化为 HEAD，baseline==candidate 使体积门空洞通过；建议钉开工前 SHA 或加 `BASE_SHA != HEAD` 守卫。
- **M-4**（部分推翻，降为可移植性备注）：评审席位称 `.sdd/knowledge-m2-3-baseline` worktree 未入 `.gitignore` 会污染 status。控制器反证：`git check-ignore -v` 显示 `.git/info/exclude:13:/.sdd/` **已按本项目本地状态惯例排除**，「污染 status」前提在本机不成立。残余价值仅剩跨机器（Windows 验收机未复制该 exclude）——可在计划注明「worktree 为临时产物，跨机器时自行 ignore」，不必改共享 `.gitignore`。
- **M-5**：`knowledge-routes.ts:8` 头注「17 条路由」在注册第 110 条后漂移为 18，修饰性。
- **M-6**（plan:69）：Task 1 把 `routes.ts` 标 Modify，实际 Task 1 只核对透传与 `0o600`（现状已成立）；真正的 `settings.set`→`notifySettingsChanged` 扩条件（加 `knowledge_embedding`）在 Task 4（现有条件块 `routes.ts:751-758`）。Task 1 的 `git add` 对该文件为空操作，无害，属标注精度。

### 10.3 反证与校准记录

- 控制器亲验：M-1（`extract-config.ts:14` `import { createHash } from 'node:crypto'`）、M-2（grep `CLIENT_REQUIRED_KEYS` 仅 :102/:537/:637 三处静态用途）、M-3（plan:772 原文）、M-5（`knowledge-routes.ts:8` 原文）、M-6（`routes.ts:740-765` 现状条件块）、M-4（`git check-ignore` 反证）。
- 严重度校准：6 项全部维持 N 级——无一项会让任何 Task 的 Green 不可达或使门禁结论不可复核；M-4 一项原判前提被推翻后降为跨机器备注。无新增 Owner 裁定事项。
- 未改动声明：本节仅追加评审记录；计划、规格、实现文件均未修改。

### 10.4 最终准入

**GO（三席一致：§8.8、§9、§10），可按 Task 1→6 进入实施。** §10.2 六项 Minor 可在实施前一次性顺手收敛进计划文本（非 GO 前置条件）；GO 仍仅指计划质量，实现门禁、真机与发布验收按计划 Task 6 如实留证。