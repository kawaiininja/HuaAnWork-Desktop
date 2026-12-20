# 定期报告基金 Phase 1a（`feat/fund-report-integration`）独立代码评审

> 独立实施质量评审。本支此前已通过实施方（DeepSeek）自己的逐 Task 评审 + 整支终审（`With fixes` → 修复波 → clean 复审）。本轮由 Owner 要求做**独立对抗性复审**：把 prior 评审结论与证据文件一律当作**待证伪声称**，按 HEAD 真实代码核验，控制器对承重指控亲自复跑。

## 抬头与评审对象定版

| 项 | 值 |
| --- | --- |
| 实现仓（评审实跑地） | `/Users/amonmiao/Downloads/cursor/智能办公平台/数字员工` |
| 文档仓（本文件所在） | `/Users/amonmiao/Downloads/cursor/智能办公平台/HuaAnWork-Desktop` |
| 分支 | `feat/fund-report-integration` |
| Base（合并基） | `a03563a0eab6a0c08ea3d0a917cb5e2411950a4d`（父分支 `feat/recon-attribution-and-robot-triage`） |
| Head（已提交） | `58f88fef9ca5b0465beff40b90484a7a2661d337` |
| 修复波代码提交 | `324fec053748538eb19b88ec4008c81e5d025be0`（证据定稿 `58f88fe` 为紧随的独立 docs 提交） |
| Diff 规模 | 57 文件，+5472 / −281，6804 diff 行 |
| 工作树 | 仅 4 个既有 PDF 删除未暂存（全程未碰）；`.env` 未改 |
| 评审日期 | 2026-12-14 |
| 评审方法 | 5 席并行只读评审（4 功能面 + 1 修复波反证席）+ 控制器独立复核；聚焦测试仅用 in-memory SQLite + fake Redis；变异测试在隔离 temp worktree；禁全量套件 / 禁真机 Redis·PG 探针（并发安全） |
| 需求依据 | 计划 `docs/superpowers/plans/2026-12-13-fund-report-phase1a-deterministic-core.md`；规格 v2.3 `docs/superpowers/specs/2026-12-13-fund-report-digital-employee-integration-design.md`；账本 `.superpowers/sdd/2026-12-13-fund-report-phase1a-deterministic-core/`（progress.md / final-fix-report.md / task-N-brief） |
| 证据文件 | 实现仓 `docs/evidence/fund-report-phase1a.md` |

**核验状态标注约定**：每条发现标 `[控制器亲核]`（本人读代码/grep/复跑证实）或 `[席位证实]`（评审席给出 live/grep/变异回执，控制器未复跑）。缺席声称附 grep 命中数。

---

## 一、总判决与三档计数

**Ready to merge：With fixes。**

- **Critical：0**
- **Important：7**（`FR-I1`–`FR-I7`）
- **Minor：19**（`FR-M1`–`FR-M19`）

核心实现扎实：五席一致确认零 LLM 外发真闭合、JWT 鉴权隔离是真的、来源隔离合并键正确、quote gate 与锁顺序正确、修复波 3 条新行为测试经变异测试**非空泛**。问题集中在**错误路径**与**回归覆盖完整性**，不是 happy-path 正确性。

**与 prior 评审的关键差异**：DeepSeek 终审判 0 Critical / 1 Important / 9 Minor 且修复后 clean。本轮独立检出 **7 条 Important**，其中 3 条错误路径缺陷 + 2 条静默回归洞 + 1 条跨期数据洞被 prior 评审漏掉或低估，1 条为既有复现阻塞。**本支不是 prior 评审所称的 clean。**

---

## 二、已验证的核心强项（经证伪仍成立）

- **零 LLM 外发真闭合** `[席位证实·B]`：Stage 2.5 由 `llm_extraction_enabled` 门禁（`audit_pipeline.py:370`、`extraction_pipeline.py:272`），Stage 3 由 `if not settings.SERVER_ZERO_LLM_MODE`（`audit_pipeline.py:693`、`extraction_pipeline.py:293`）故 `get_audit_client()` 不可达；B/C/L 各有门禁。`channel_u_service`/`banned_word_service`/`db_validator`/`docx_*` 对 `httpx/requests/aiohttp/urlopen/socket` **0 命中**。`ZeroLlmModeEnabled(RuntimeError)` 非 `LLMClientError`，`chat_json` 重试吞不掉它。
- **鉴权隔离是真的** `[席位证实·A]`：`get_current_user`/`get_current_user_optional` 与 base 逐字节相同（仅其后新增），`oauth2_scheme` 仍 `auto_error=True` 故 `haw_ak_` → JWTError → 401；独立 `integration_oauth2_scheme` + `get_integration_user`。`effective_scopes` 为唯一权限交集权威（grep 定义仅在 `api_key_service.py`，唯一消费 `security.py:146`）。检查顺序正确：hash+`compare_digest` → `revoked_at` → UTC `expires_at` → `is_active` → 限流 → 节流 UPDATE。`raw_key` 无泄漏（仅创建响应含，`_serialize` 省略，`log_action` 在 commit 前）。
- **来源隔离合并键正确** `[席位证实·C，含 out-of-tree probe]`：`result_aggregator.py:24-43` 两键均含 `issue_source`；外来 `channel_l` 行不被同形 `ai_audit` 覆盖（另插一行）；`or "ai_audit"` 强制编入全仓 **0 命中**；`None` 来源保持 `None`。改写后的 `test_merge_hit_on_foreign_issue_preserves_provenance` 连贯，无残留 `len(rows)==1`。
- **quote gate 与锁顺序正确** `[席位证实·D]`：7-reason enum 精确、固定序；`normalize_with_map` 模块级调用故 monkeypatch 靶正确，与 `text_banned_word_hits.py:8` 单一来源；`re \s` vs `str.isspace()` 全 0x110000 码点**零分歧**。锁冲突 `raise ConcurrentWriteError` 在 `else:`（`external_issue_writer.py:319-331`），降级 `except Exception`（:485）是获取后另开的 try，吞不到它。
- **修复波测试非空泛** `[席位证实·E，变异回执见 §六]`：M1/M2/M3b/M3c/M3d 全 RED。
- **四处源码级回归锁 intact** `[席位证实·B]`：`get_snapshot(` 计数==1、`snapshot=snapshot` 存在、单行 `effective_llm_review` 子串保留、`"skipped": True` 计数==1（Stage 4 去重）。

---

## 三、Important 发现（7 项）

### FR-I1 · 限流 Lua 半边零回归覆盖（静默回退即全限流失效） `[控制器亲核]`

- **位置**：`backend/app/core/rate_limiter.py:41-43`（承重修复 `else count = max_req + 1`）；`backend/tests/test_phase1a_api_keys.py:46`、`backend/tests/test_auth.py:13`（`FakeRedis.eval`）。
- **机制**：两个 `FakeRedis.eval(self, script, ...)` 接受 `script` 参数却用 Python 重写逻辑（`if count < max_req … else count = max_req + 1`），**从不执行 `script`**；docstring 自述"与 `_RATE_LIMIT_LUA` 同步"=手工同步陷阱。`_RATE_LIMIT_LUA` 在 tests 仅 2 处 docstring 命中、**0 断言**。
- **为何重要**：把真实 Lua 静默回退（满桶返回 `ZCARD` 不写）→ HEAD Python `count > max_requests` 恒假 → 集成 Key 与两个登录桶**全部无限放行**，而 49 测试仍全绿。A 席用 pre-fix fake 跑 `limiter.hit` 200× → **200/200 放行**（应 60）证实。这正是 brief 预言的"死限流"失效模式，却用假设了修复的 fake 来守。
- **HEAD 产品代码正确**——这是测试完整性洞，不是 live 缺陷。
- **修法**：一条边界测试断言 shipped script 文本含 `else` 分支，或用 lupa/fakeredis `[lua]` 真执行 Lua。

### FR-I2 · 禁用词偏移映射分支零断言 `[席位证实·C，grep]`

- **位置**：`backend/app/services/banned_word_service.py:32-41`（3 守卫 + `char_map` 索引）。
- **机制**：本面唯一新算法逻辑；`startOffset|endOffset` 在 `tests/` 4 命中全在 `test_phase1a_external_issue_writer.py`（Task 7），禁用词测试 **0 命中**。`test_phase1a_zero_llm_pipeline.py:231` 注释"仍保留 quote（含偏移）"但只断言 `quote`。降级静默 by design → 回归过 CI。
- **修法**：断言 `startOffset/endOffset` 对 `full_text` 往返（含多空白节）+ 守卫失败 yield 无偏移用例。

### FR-I3 · 调度失败留孤儿 AuditSession，并非无害 `[控制器亲核]`

- **位置**：`backend/app/routers/integration.py:88-108`（建 session + flush + commit，`completed_at=NULL`）；except 分支 `:129-146` 仅回退 `report.status="待审核"`，**不删/不完成 session**。
- **机制（已核下游）**：
  - `tasks.py:100` `filter(AuditSession.completed_at.is_(None))` → 孤儿成**永久幻影活跃任务**；`tasks.py:134` SSE 计数它。
  - `reports.py:319-325` 取最新 session（`started_at.desc()`）→ 孤儿最新且 `robot_verdict=NULL` → `audit_verdict` 变 `None`，**掩盖旧裁定**。
- **为何重要**：账本 residual #2 称"harmless（resume keys off report status）"——resume 确实安全，但孤儿在 tasks/reports 端点**并非惰性**。严重度被低估。
- **修法**：except 分支 commit 前删除/完成刚建的 session，并在既有测试断言它。

### FR-I4 · 包络只接 ConcurrentWriteError，其余异常破坏契约 `[控制器亲核]`

- **位置**：`backend/app/services/integration_http.py:54-61`（`IntegrationAPIRoute.handle` 仅 catch `ZeroLlmModeEnabled` / `StarletteHTTPException` / `RequestValidationError`）。
- **机制**：writer `RuntimeError`、PG `OperationalError`（`FOR UPDATE` 抛出，计划禁吞）、flush/commit 错误**不被 catch** → 落到 FastAPI 默认 → `500 text/plain "Internal Server Error"`，而非 `{ok:false,code}` 包络。D 席 live 证实。
- **边界**：调度失败路径抛 `HTTPException(500, dict)` 属 `StarletteHTTPException`，**被正确包络**（`SCHEDULE_FAILED`）；破契约的是其余未映射异常。
- **修法**：`IntegrationAPIRoute` 加 catch-all `except Exception` → `logger.exception` + `integration_error(500,"INTERNAL_ERROR",…)`（与 Task 6 面共享）。

### FR-I5 · 一行可被双计，违反幂等记账 `[席位证实·D，live；控制器未复跑]`

- **位置**：`backend/app/services/external_issue_writer.py:370`（`primary_index` 或 `recompute_index` 解析）。
- **机制**：混合批 `[keyed item, unkeyed twin]` 经两索引命中同一行 → `updated=2`（一行）、两条同 `issue_id` 的 `issues[]`、审计 `updated=2`；新报告同批 → `created=2` 重复卡片。
- **严重度校准**：低概率（需混合 keyed/unkeyed 批），但违反幂等契约。Important 偏 Minor。
- **修法**：按解析行身份去重 + 新建行登记进索引。

### FR-I6 · 提取路径 JSON carry-over 缺失（residual #1 应升 Important） `[控制器亲核裁定，详见 §四]`

- **位置**：`backend/app/services/extraction_pipeline.py:258-267`（重建 `parsed_structure` 字典字面量不带 `extracted_data`/`extraction_output`），对照 `audit_pipeline.py:638-644`（审计路径已 carry-over）。
- **裁定**：B 席判 Important、E 席判 Minor，控制器读 resolver 与 reconciliation 端点裁定 **Important**（跨期面板真静默清空 + JSON-only 扩展字段丢失 + 跨模式通道 B 跳过）。完整机制与双方误读见 §四。
- **修法**：把 `audit_pipeline.py:640-643` 的 3 行 carry-over 镜像到 `extraction_pipeline.py:258-267`。cheap 且根除。

### FR-I7 · `.gitignore` 误忽略源码包，新克隆/CI 不可复现（既有债） `[控制器亲核]`

- **位置**：`.gitignore:97 output/`（base `a03563a0` 即如此，**非 Phase 1a 回归**）；`backend/src/fund_extractor/output/` 4 个 .py（`__init__/base/exporters/sqlite_sink`）在盘但 `git ls-files` = **0**。
- **机制**：被核心模块 import——`src/fund_extractor/reconciliation/engine.py:17`、`pipeline/orchestrator.py:16` `from ..output.sqlite_sink import SQLiteSink`，`cli.py` 多处。新克隆/CI → `ModuleNotFoundError: No module named 'fund_extractor.output'`。E 席首跑 worktree 即此错、被迫拷 4 个未跟踪文件方能跑。
- **为何重要**：所有套件计数（`1810 passed` 等）是**机器本地**的；CI 复现性被破坏。意图是忽略 CLI 产物 `output/`（AGENTS.md："提取产物，非代码"），但无 leading-slash 的模式过宽，连源码包 `src/fund_extractor/output/` 一起吞。
- **修法（单开任务，既有债）**：窄化模式（如 `/output/` 或 `backend/output/`）或显式纳管源码包（`!backend/src/fund_extractor/output/`）。需 Owner 裁定，不属本支合并阻塞但影响证据可信度。

---

## 四、FR-I6 冲突裁定与控制器自我勘误（residual #1）

B 席与 E 席对 residual #1 严重度**直接冲突**。控制器读 `data_resolver.py:73-219` 与 `reconciliation.py:202-312` 裁定：**两者各对一半，真实严重度为 Important。**

### 4.1 触发器（已核）

`extraction_pipeline.py:136-154` `resume_interrupted_pipelines()`（lifespan step 6）对 `pending_extract` 与 `pending_audit`（无 session 时）**重跑 `run_extraction_pipeline`**。`待审核` 是提取后正常态（`:325`）。故**每次零 LLM 重启**都会对 待提取/待审核 报告重跑提取 → 剥 JSON。**不是 scanner**（scanner 建新 Report 版本）。该链用 `audit_only=True`（`extraction_pipeline.py:94`），审计路径修复救不到它。

### 4.2 矩阵面板（G-051/EQ-001）大体 survives —— E 对、B 夸大

`reconciliation.py:210-212` 矩阵端点调 `load_standardized_data(db, report_id, extracted_data=…, sections=…)`。`data_resolver.py`：
- report_info / financial_indicators / share_changes / nav_performance / portfolio **以 SQL 五表为主**（`:92-192`），JSON 为覆盖层 → 表存活即重建。
- balance_sheet / income_statement / equity_changes **JSON-only**（`:202-213`，无表）。
- **但 balance_sheet 有 sections 文本兜底**（`:215-217` `if sections and total_equity is None: _fill_from_sections`），且 sections 在重建中保留（`extraction_pipeline.py:260`）。故矩阵 G-051/EQ-001（total_equity/total_assets）经 sections 兜底大体重建。**B 称"矩阵丢 G-051/EQ-001"夸大了。**

### 4.3 跨期面板（CY-001/CY-002）真静默清空 —— B 对、E 误读

`reconciliation.py:264-312` `cross_period` **直接读 JSON**（`:272` `extracted=parsed_structure["extracted_data"]`、`:283` `share_changes`、`:305` `financial_indicators`），**不走 `load_standardized_data`、不读 SQL 表、无 sections 兜底**。JSON 被剥 → `curr_sc={}` → `o=None` → CY-001 行不 append → **跨期 reconciliation 静默消失**。前端确调此端点（`frontend/src/api/report.ts:409-415` `getCrossPeriod`）。**E 称":272/280 SQL-primary"是误读**（那是矩阵端点机制，跨期端点直读 JSON）。

### 4.4 其余真实影响

- income_statement / equity_changes / top10_stocks **JSON-only 无任何兜底** → 丢失。
- 跨模式耐久损伤：翻回标准模式后 `audit_only` 重跑读 `audit_pipeline.py:731` `parsed_structure.get("extracted_data")` 得 `None` → `channel_b_enabled`（`:740-742`）假 → **通道 B 静默跳过**，直到一次完整 LLM 重提取。
- `/reports/{id}/extracted-data`（`reports.py:758-772`）前端 **0 消费**（控制器 grep `frontend/src` = 0）⇒ 账本"抽取面板显空"措辞**不成立**；真实影响在**跨期面板**，比"harmless"重。
- 新测试**未覆盖**提取路径 JSON 副本（test A 只断言五表行存活 + sections；test B 仅审计路径）。

### 4.5 控制器自我勘误

上一轮口头评估本人称"not audit-correctness-bearing 是对的、只低估了 UI 可见性"——**错了**。跨期 CY 规则静默消失即审核正确性受损。本人低估了，E 也低估了，B 的 Important 定性正确（仅矩阵机制夸大）。**裁定：residual #1 从"Phase 1b Minor"升为 Important，建议合并前落 3 行 carry-over 根除。**

---

## 五、Minor 发现（19 项，按面分组）

### 安全/鉴权面（A 席）
- **FR-M1**：`api_keys.py:165-171` admin 列表无分页 `.all()` + `_serialize:45` 触 `key.user.username`（`lazy="select"`）→ N+1 SELECT，且同步 Session 在 `async def` 内（AGENTS 事件循环陷阱）。admin-only，可用性非鉴权。修：`joinedload` + limit/offset。
- **FR-M2**：`api_key_service.py:88,93` 吊销/过期返回可区分消息（oracle），仅 raw key 持有者可达，低影响。
- **FR-M3**：0 测试引用 `f4a1c2e8b901` 或跑 `downgrade()`；0 测试覆盖 `.strip()` bool 容忍（`config.py:96`，A 席手测 `" true "`→True）。补往返 + 空白参数用例。
- **FR-M4**：自助与管理端签发均 `action="create_api_key"`（`api_keys.py:97`）无区分字段，自助仅由 `user_id==target_id` 可推。
- **FR-M5**：`name` 接受 `"   "`（`min_length=1`，`schemas/api_key.py:16,24`）；`build_workbench_url`（`integration_urls.py:17-18`）不 `quote()` id 且接受 base 中 userinfo（调用方仅传 DB UUID，无 live 注入）。

### 零 LLM 管线面（B 席）
- **FR-M6**：`channel_l_runtime.py` 对 `SERVER_ZERO_LLM_MODE`/`assert_llm_mode_allowed` **0 命中**；`start_run:550`/`_execute_filter_run:983` 仅靠 `channel_l.py:391`。worker 运行中翻旗标 + 预排队行 → `_compute_one:474` 把熔断吞成"[未复核] LLM 复核异常"（降级非数据丢失，`confirmed=None` 不消除）。补服务入口守卫。
- **FR-M7**：`audit_pipeline.py:648-649,682` 零 LLM 下无条件发 `llm_extraction` 进度 0.4→1.0 + scan-log 子阶段，无 skip 标记（不像 Stage 4 `:908`）→ 信号一个没跑的 LLM 阶段完成。
- **FR-M8**：`memory_service.py:321` `propose_from_chat` 缺其兄弟 `:353` 的服务级守卫；唯一生产调用方是已守卫 router（1 命中），仅不对称。
- **FR-M9**：`tasks.py:156-157` 回填是 Redis read-modify-write 无 CAS；低风险（pipeline 是首写者）。

### 来源隔离面（C 席）
- **FR-M10**：`channel_l_runtime.py:1028-1035` `_execute_filter_run` 禁用词过滤 brief-mandated 正确但**未测**（`test_channel_l_runtime_filter.py` 14 个 `_execute_filter_run` 测试 `banned_word` 0 命中）。
- **FR-M11**：`banned_word_service.py:22`（<50 字跳过）与 `:47`（`rsplit(" [置信度:")`）无断言；`text_banned_word_hits.py:94` 格式变更会静默泄漏后缀。
- **FR-M12**：`result_aggregator.py:199-252` `merge_issues_to_task` 仍用**旧 4 字段键** + `existing_map.items()` 消除（Task 4 已修的两缺陷）；全仓 **0 Python 调用者**（仅 stale repowiki 文档称其 live）。死代码但是陷阱。修：删除或对齐。
- **FR-M13**：`result_aggregator.py:144-147` `skipped_foreign` 对跨源保护已不可达（键含 source）；NULL-source payload 匹配 NULL 行被静默丢弃却返回 `len(issues)=1` 抬高 `saved_count`。**base 既有，非回归。**

### quote/回写面（D 席）
- **FR-M14**：`text_quote_gate.py:138` non-str `full_text`（int/dict/list/bool）抛 `TypeError` 在降级 try **外** → 杀整批；当前生产者均写 str，防御性。`:155` 的 `TypeError`/`ValueError` 臂 0 测试。修：`isinstance(…,str)` → `section_not_found`。
- **FR-M15**：`external_issue_writer.py:87` 校验 `section_id.strip()` 但匹配/持久用原值（`:266`）；`scanned_section_ids` 同（`:431-435`）→ `" sec_1 "` 误报 `section_not_found`； padded scanned id 静默欠消除（fail-safe 向）。归一一次。
- **FR-M16**：whitespace-only `original` 对 compliance 通过（`text_quote_gate.py:142`）且原样存（`highlight_pos["original"]=="   "`）；对 typo **非**原创性防御（`require_original=True` 正确 yield `original_missing`）。0 测试。
- **FR-M17**：`QUOTE_REJECT_REASONS` 产品代码 **0 引用**（test-only freeze）；`auto_commit=False` 默认在调用方 commit 前释放锁（已登记 Phase 1b footgun）。

### 修复波面（E 席）
- **FR-M18**：`extraction_warnings` 无处 carry-over（`audit_pipeline.py:641` 只循环 2 键；`extraction_pipeline.py:258-267`）→ 端点 `warnings` 静默 `[]`。
- **FR-M19**：死边界——零 LLM 下 `llm_extraction_enabled`（`extraction_pipeline.py:272`）恒假故 `extracted_data` 恒 `{}`，"零 LLM + 非空 → persist"边界生产不可达（防御性、不可测）。

---

## 六、修复波变异测试回执与证据对账（E 席）

### 6.1 变异回执（隔离 worktree `/tmp/review-fixwave-adv7` @ `324fec0`，主 `.venv`）

基线 fix HEAD：3 passed，exit 0。

| # | 测试 | 变异（仅 temp 副本） | Exit | 判定 |
| --- | --- | --- | --- | --- |
| M1 | `…preserves_existing_extracted_rows` | `extraction_pipeline.py:307-323` 守卫 → 无条件 `persist_extracted_data`（pre-fix） | 1 | **RED** `ObjectDeletedError: ExtractedBasicInfo has been deleted` |
| M2 | `…fresh_parse_preserves_llm_extraction_artifacts` | 删 `audit_pipeline.py:638-643` carry-over 块 | 1 | **RED** `KeyError: 'extracted_data'`（test:408） |
| M3 | `…schedule_failure_rolls_back_report_status` | 移除 `integration.py:120-146` try/except → 裸 schedule | 1 | **RED** `RuntimeError: event loop unavailable` 逃逸 |
| M3b | 同上 | 保留 handler，`fail_task(…)` → `pass` | 1 | **RED** `assert []`（best-effort 写失败状态） |
| M3c | 同上 | 保留 handler，删 `report.status="待审核"; db.commit()` | 1 | **RED** `assert '审核中' == '待审核'` |
| M3d | 同上 | 仅删 `fail_task` import | 1 | **RED** `AttributeError: module … has no attribute 'fail_task'` |

**零空泛测试。** M3b/M3c 证明调度测试独立钉住 best-effort 调用**与**已提交回退。清理：`.env` 符号链接删除、`git worktree remove --force` OK、目录不存在、主 HEAD `58f88fe`、`git status --short` 仅 4 PDF 删除、`.env` 未碰。

### 6.2 证据文件对账

- 3 条新测试存在 ✓；聚焦 **53 collected → 53 passed exit 0** ✓（E 席复跑）。
- 全量双排除收集 **1824/1826（2 deselected）= 1810+14+2** ✓ 算术精确；deselected 恰为 `test_reports_router_line_count_reduced` + `test_detail_followup_without_marker_falls_through` ✓。
- 3 条 RED 机制全部复现 ✓；§3 零外发口径 caveat 诚实（限基线脚本、承认 robot SSE 外发）✓；提交拆分已披露、两 SHA 均可解析 ✓；docstring 修复匹配 `result_aggregator.py:24-43` 实际键 + `data_validator` 过滤 ✓。
- **未核验（非证伪）**：50 页 `0.635s`/32 issues/50 sections 与全量墙钟——真机探针被禁；收集仅确认计数。base receipt（§3.4 FK traceback）控制器上一轮已亲核为真。
- **复现性 caveat**：因 FR-I7，所有套件计数机器本地；新克隆/CI 不可直接复现。

---

## 七、需 Owner 裁定 / 待决

| 编号 | 事项 | 建议 | 状态 |
| --- | --- | --- | --- |
| R-1 | 合并前是否落 cheap 修复：FR-I3 孤儿（~5 行）、FR-I4 包络 catch-all（~5 行）、FR-I6 carry-over（3 行）+ FR-I1/FR-I2 两条测试断言 | 建议合并前落（低风险、闭真洞）；FR-I5 双计可 follow-up | **待 Owner** |
| R-2 | FR-I7 `.gitignore` 误忽略源码包（既有债，非本支回归，破坏 CI 复现） | 单开任务窄化模式或显式纳管；不属本支合并阻塞但影响证据可信度 | **待 Owner** |
| R-3 | residual #1 严重度重定性（账本"Phase 1b Minor / 抽取面板显空"→ Important / 跨期面板静默清空） | 采纳 §四裁定，回写账本与债表 | **待 Owner 确认** |
| R-4 | 集成方式：① 本地合并回父分支 `feat/recon-attribution-and-robot-triage`；② push + PR；③ 保留分支原样 | Owner 选择①：`--ff-only` 本地合并，不 push/PR；功能分支保留给 Phase 1b | **已裁定①**（执行回执见 §9.7） |
| R-5 | 零 LLM 保留-vs-清除既有 LLM 抽取产物（规格 D1 未授权删除、零 LLM 无法重建，默认保留 fail-safe、可回退） | 保留为历史/跨期产物，不冒充本轮新提取；通道 B 仍强制跳过 | **已裁定保留**（规格 D1 已回写，FR-I6 已修） |

---

## 附录 A · 评审席分解与全覆盖映射

5 席并行只读，覆盖全部 57 文件（产品 + 其测试同席）：

| 席 | 面 | 主要文件 | 判决 |
| --- | --- | --- | --- |
| A | 安全/Scoped Key/限流/鉴权隔离 | config/security/rate_limiter/api_key_service/integration_http/integration_urls/api_keys router/models/migration + test_phase1a_api_keys/api_key_model/config/auth | With fixes（FR-I1） |
| B | 零 LLM 主管线/通道门禁 | llm_client/main/audit_pipeline/extraction_pipeline/text_auditor/channel_l_runtime/pipeline_c_l/memory_service + channel_l/robot/memory/issues/reports/admin/tasks router + zero_llm_pipeline/endpoints/channel_flags/snapshot/c_gate 测试 | With fixes（FR-I6） |
| C | 禁用词/来源隔离/scoped diff | banned_word_service/text_banned_word_hits/rule_models/result_aggregator/channel_u_service/analytics_* + banned_words/scoped_diff/persist_pipeline_issues/stale_elimination/analytics 测试 | Yes（FR-I2 fast-follow） |
| D | quote gate/外部回写/集成审计调度 | text_quote_gate/external_issue_writer/integration router/schemas integration + quote_gate/external_issue_writer/integration_audit 测试 | With fixes（FR-I3/I4/I5） |
| E | 修复波反证/测试非空泛/证据对账 | fix-wave delta `c28a28a..58f88fe` + 变异 3 新测试 + 证据文件 | Yes（修复波本身 sound；FR-I7 既有债） |

控制器独立复核：FR-I1/I3/I4/I6/I7 亲核；FR-I6 的 B/E 冲突读 resolver + reconciliation 裁定；resume 触发器、gitignore import 链、前端消费 grep 亲核。

## 附录 B · 核验边界（诚实登记）

- **控制器亲核**：FR-I1（Lua + FakeRedis.eval 读原文）、FR-I3（integration/tasks/reports 三处下游）、FR-I4（integration_http catch 面）、FR-I6（data_resolver:73-219 + reconciliation:202-312 + 前端 grep）、FR-I7（.gitignore:97 base 对照 + git ls-files=0 + import 链）、resume 触发器（extraction_pipeline:136-154）。
- **席位证实、控制器未复跑**：FR-I2（C grep）、FR-I5（D live 双计）、E 变异回执（M1–M3d）、多数 Minor 的 grep/live 探针。采信其回执但未独立复跑——若 Owner 要合并前定论，FR-I5 与 FR-I2 建议控制器再复跑一次。
- **未核验（环境受限）**：50 页基线真机计时/计数、全量墙钟、真 PG `FOR UPDATE` 互斥（计划禁 SQLite 冒充，延 Phase 1b）。
- **本轮未做**：未跑全量套件、未起停 Docker/Redis/PG、未碰远端、未改任何产品代码或测试（变异仅在隔离 worktree 且已清理）。

---

## 九、Kimi 修复波复核（2026-12-14，控制器独立复跑）

> Owner 据本评审让 Kimi 修订代码。控制器对修订做独立复核：读全部产品/测试 diff、亲跑聚焦与全量双排除回归。**修订均为未提交工作树改动**（HEAD 仍 `58f88fe`，无新提交、无证据回执提交）；4 个既有 PDF 删除仍未碰。

### 9.1 Important 逐条处置

| 编号 | 处置 | 证据 |
| --- | --- | --- |
| FR-I1 | **Owner 裁定延后**（合规） | AGENTS.md 技术债 #6 登记"无新增依赖、纯 Python fake"约束；Kimi **未加源码文本断言冒充验证**、`test_auth.py` 未碰。后续专项允许 `fakeredis[lua]`/隔离 Redis 时补真实 Lua 第 61 次拒绝 + 满桶不写入测试 |
| FR-I2 | **已修·亲核绿** | `test_phase1a_banned_words.py` 新增偏移往返（`full_text[start:end]==quote`）、守卫失败省略偏移、50 字边界参数化（47→0/48→1）+ `置信度` 不入 description 断言 |
| FR-I3 | **已修·亲核绿** | `integration.py:142` except 分支加 `db.delete(session)`；测试加 `assert db.query(AuditSession).count()==0` |
| FR-I4 | **已修·亲核绿** | `integration_http.py` 加 catch-all `except Exception → logger.exception + integration_error(500,"INTERNAL_ERROR")`；新测试断言 RuntimeError → `{ok:false,code:INTERNAL_ERROR}` 且敏感 detail 不泄漏 |
| FR-I5 | **已修·亲核绿** | `external_issue_writer.py` 加 `resolved_row_ids` 去重（先到先得 `duplicate_in_batch`）+ 新建行登记进 primary/recompute 索引；2 条 keyed/unkeyed twin 测试断言 updated/created==1、rejected==1、DB count==1 |
| FR-I6 | **已修·亲核绿** | `extraction_pipeline.py:258-271` 镜像 3 键 carry-over（extracted_data/extraction_output/extraction_warnings）；新增**提取路径** JSON 保留测试（此前缺失的覆盖）；审计路径同步加 extraction_warnings |
| FR-I7 | **部分修·待提交纳管** | `.gitignore` 加负向模式 `!backend/src/fund_extractor/output/` + `!…/*.py`，`git check-ignore` 证实不再忽略、目录转 `??`；**但 `git ls-files` 仍 0**——源码包尚未跟踪，新克隆/CI 复现性未真正修复，须 `git add` + 提交（R-2） |

### 9.2 Minor 处置

- **已修（10）**：FR-M1（admin 列表分页 + `joinedload`，N+1 测试断言恰 2 条 SELECT）、M3（真 alembic upgrade/downgrade/upgrade 往返 + config bool 空白容忍/拒绝 unrecognized）、M4（审计 `channel`+`target_user_id`）、M5（blank-name validator + URL `quote()` + 拒 userinfo/query/fragment）、M10（`_execute_filter_run` 禁用词绕过 LLM 测试）、M11（50 字边界 + 置信度）、M14（non-str section → section_not_found 参数化）、M15（section_id/scanned 归一）、M16（whitespace original → None）、M18（extraction_warnings carry-over）。
- **仍开放（9，可延 Phase 1b）**：M2（吊销/过期 oracle，低影响）、M6（channel_l_runtime 服务入口零 LLM 守卫）、M7（零 LLM 下 llm_extraction 进度无条件发）、M8（memory_service propose_from_chat 守卫不对称）、M9（tasks 回填无 CAS）、M12（merge_issues_to_task 死代码旧键）、M13（skipped_foreign NULL-source 静默丢弃，base 既有）、M17（QUOTE_REJECT_REASONS test-only freeze + auto_commit footgun）、M19（零 LLM+非空死边界，防御性不可测）。均低影响/防御性/既有/死代码，延后合理。
- **Owner 延期裁定（2026-12-14）**：同意上述 9 个原始 Minor 延 Phase 1b，但不得凭本句销账；实现仓 AGENTS.md 债 #7 与 Phase 1b 计划 Task 0 已逐项承接。M6/M7/M17a（`auto_commit=False` 锁边界）为 Task 0 首批；M17b（test-only 枚举）归普通组，与 M2/M8/M9/M12/M13/M19 在 Phase 1b 全量门禁前关闭或由 Owner 再次显式延期。M17a 未关闭前禁止新增对应生产调用方。

### 9.3 回归回执（控制器亲跑）

- **聚焦 13 文件**（全部 touched + 相邻 extraction_pipeline/audit_pipeline_c_gate/persist_pipeline_issues/text_auditor_snapshot/channel_l_runtime_filter）：`241 passed, 4 warnings in 44.25s`，exit 0。`_build_highlight_pos(values…)` 重构无回归。
- **全量双排除**：`1839 passed, 14 skipped, 2 deselected, 4 warnings in 278.87s`，exit 0。`1810 → 1839 = +29` 新测试，**0 新增回归**；2 deselected 仍为两条已登记既有失败（未碰）。**跨切面 config bool 由"未知→False"改"未知→raise"未破坏任何套件。**
- 4 warnings 为既有项目警告（httpx/crypt/Pydantic v2 deprecation），非本轮引入。

### 9.4 非空泛性与核验边界

- 新测试断言均为行为特定（读逐条确认）：FR-I3 无 delete 则 count==1 失败、FR-I6 无 carry-over 则 KeyError、FR-I5 无去重则 updated==2、FR-I4 无 catch-all 则 resp.json() 失败。**构造上非空泛**。
- 控制器**未对 Kimi 新测试做变异复跑**（E 席已变异证实原修复波 3 测试非空泛）；本轮以"读断言 + 全量绿"为据。若 Owner 要变异级定论可补。
- FR-I7 仅核 gitignore 语义与跟踪状态，未实际新克隆验证（受环境限）。

### 9.5 复核判决（更新）

**代码修订正确、经全量回归证实零新增回归。** 6 条 Important 中 5 条已修并钉测试、FR-I1 合规延后；**唯一未完成项 = FR-I7 源码包须提交纳管**（否则新克隆/CI 仍 ModuleNotFoundError）。修订尚未提交、无证据回执。

**合并就绪度**：待 ① 提交本修复波（fix + 证据回执拆分，沿用项目惯例）② FR-I7 把 `backend/src/fund_extractor/output/` 4 个 .py 纳管提交 ③ Owner 裁定 R-1…R-5（集成方式 / 保留-vs-清除）。三项闭后即可合并。剩余 9 条 Minor 延 Phase 1b 合理。**【后续状态】①②已随 §9.6 三笔提交闭合；③已裁定并执行，见 §9.7。**

**自我勘误确认**：§四把 FR-I6 升 Important 的裁定被 Kimi 修复证实正确——提取路径 JSON 保留测试此前确实缺失，现已补齐；跨期面板静默清空风险经 carry-over 根除。

### 9.6 Owner 裁定与提交（2026-12-14，控制器按显式范围执行）

Owner 裁定：① 提交修复波 ② FR-I7 纳管 ③ 集成方式待定。控制器本地提交（**未 push / 未建 PR / 未合并**）：

| 提交 | 内容 |
| --- | --- |
| `852c77e` | `fix: address phase1a independent code review findings`（20 文件 +475/−24：产品 + 测试 + AGENTS.md 债 #6） |
| `6f73ffe` | `fix: track fund_extractor output source package`（5 文件 +676：`.gitignore` 负向模式 + 4 源码模块；`git ls-files` 0→4，**FR-I7 真正闭合**） |
| `56ed654` | `docs: record phase1a review fix-wave receipts`（实现仓证据 §7） |

最终 HEAD `56ed6542d619f11ae9598da0674070caeb1db3c4`；分支自 `a03563a0` 共 14 提交。工作树仅余 4 个既有 PDF 删除（全程未碰）；`git diff --check` exit 0。§9.1–9.5 描述的是**提交前工作树**状态，其内容与 `852c77e` + `6f73ffe` 合树逐字节一致（回归即跑在该树上）。

**其后 Owner 裁定**：R-4 选①本地快进合并，R-5 保留既有 LLM 产物，9 个原始 Minor 有条件延 Phase 1b；正式记录见 §9.7、实现仓证据 §7.4 与 AGENTS.md 债 #7。R-1（cheap 修复）与 R-2（FR-I7 纳管）已随上述提交闭合。

### 9.7 Owner 最终裁定与本地集成（2026-12-14）

- **R-4＝①本地快进合并**：债务登记提交 `c38bba2` 后，父分支 `feat/recon-attribution-and-robot-triage` 执行 `merge --ff-only feat/fund-report-integration`，实际 `a03563a → c38bba2` Fast-forward，无 merge commit；最终证据提交 `88277c1` 后，功能分支也快进至同一 HEAD。两分支最终均为 `88277c1`，功能分支保留给 Phase 1b；**未 push、未建 PR、未发布**。
- **R-5＝保留**：规格 D1 已明确保留 `extracted_data` / `extraction_output` / `extraction_warnings` 与 `extracted_*` 表，仅作历史/跨期产物，不冒充本轮新提取，通道 B 仍强制跳过；沿用既有 FR-I6 修复，无新增产品代码。
- **9 个原始 Minor＝延期但非销账**：实现仓 AGENTS.md 债 #7 与 Phase 1b Task 0 逐项承接；FR-M6/FR-M7/FR-M17a 为首批，FR-M17 拆分锁边界 a 与 test-only 枚举 b，其余普通组在 Phase 1b 全量门禁前关闭或由 Owner 再次显式延期。
- **合并前后门禁**：后端全量双排除分别 `1839 passed, 14 skipped, 2 deselected`（268.60s / 268.75s，均 exit 0）；前端 Vitest 均 `38 files / 354 tests passed`。额外 `npm run build` 检出 4 处父分支同源 `Report.auditVerdict` 类型错误，登记 AGENTS.md 债 #8；**前端构建不判绿**。
- **纳管与卫生**：文档仓规格、规格评审、Phase 1a/1b/2 计划及本评审共 6 份文件同链纳管；实现仓 4 个既有 PDF 删除始终未暂存/未提交，`.env` 未碰，远端零操作。实现仓完整回执见 `docs/evidence/fund-report-phase1a.md` §7.4。

**控制器复核回执（2026-12-14，Qoder 对 §9.7 声称逐项独立核验，非照抄）**：

- **R-4 合并态亲核**：两分支指针均 `88277c1`；`git merge-base --is-ancestor c38bba2 88277c1` 成立（ff 合法）；`git rev-list --count a03563a0..c38bba2` = **15**；reflog 轨迹与声称一致（feature 提交 c38bba2 → 父分支 ff → 证据提交 88277c1 → feature ff 对齐）。远端跟踪引用未动（`origin/feat/recon-attribution-and-robot-triage` 仍 `262da86`）⇒ 远端零操作属实；`.env` 无 diff、4 PDF 仍未暂存。
- **R-5 亲核**：规格 D1 回写边界与 `324fec0`+`852c77e` 实现一致；`c38bba2`/`88277c1` 均 docs-only，"无新增产品代码"属实。
- **债 #7 亲核**：Phase 1b Task 0 逐项承接全部 9 项（M6/M7/M17a 首批有步骤，普通组 7 项有关闭判据 + Task 10 门禁条件）；M17a/b 拆分在 AGENTS.md 与计划两处一致。**M17a 事实声称独立证实**：唯一生产调用方 `integration.py:58` 传 `auto_commit=True`（签名默认 False 但无生产调用方用 False）⇒"非 Phase 1a 回归"成立。
- **债 #8 独立复跑**：`npx vue-tsc -b` **exit 2，恰 4 处**——3× TS2352（`audit.spec.ts:244/289/332`）+ 1× TS2322（`formatExtractLog.spec.ts:11`），全为 `auditVerdict` 必需/可选不齐；`npm run test` **exit 0，38 files / 354 tests**；`git diff a03563a0..HEAD -- frontend/` 为空 ⇒ 既有、非本支回归，"不判构建绿"诚实。
- **后端回执对账**：Owner 两次 `1839/14/2` 与控制器此前在**同一代码树**的独立回执一致；其后仅 docs-only 提交，产品/测试树未变 ⇒ 控制器回执覆盖当前 HEAD（本轮未重复跑全量）。
- **文档纳管亲核**：`a28ceb1420` 恰 6 份文件；评审稿 committed==本地；文档仓 master 领先 origin 1、未 push。
- **结论**：§9.7 全部声称成立，无新增回归、无越权远端操作。两条中性观察（非阻塞）：① 证据提交 `88277c1` 在父分支上做出、feature 随后 ff 对齐，终态正确；② M17a 根因是签名默认 `auto_commit=False`，Task 0 Step 3 的约束修法对症。
- **版本注**：本复核回执为追加段落，晚于文档仓 `a28ceb1420` 纳管版本（该提交含追加前版本）；本段落落盘时未提交，纳管由 Owner 决定。

---

*评审执行：Qoder 独立评审（5 席并行 + 控制器复核），2026-12-14；§九 Kimi 修复波复核同日控制器独立复跑（聚焦 241 + 全量双排除 1839 绿）；§9.7 末附控制器对 Owner 最终裁定与本地集成的逐项复核回执（同日，含 vue-tsc/vitest 独立复跑）。评审本身只读、未改实现仓代码；§9.6 的三笔提交及 §9.7 的最终裁定/本地集成均由 Owner 显式授权。全程未 push、未建 PR、未发布。*