# 定期报告基金 Phase 1b（`feat/fund-report-phase1b-integration-workbench`）独立代码评审

> 对已完成实施做独立、只读、基于证据的代码评审。评审对照实施计划、设计规格与项目债表，把实施方证据视为待核验声明；独立 reviewer 全面审查后，由控制器复跑完整后端双排除门禁、前端测试与构建，并对全部 Important 的承重源码路径做复核。
>
> 本轮发现编号使用 `P1B-I*` / `P1B-M*`，与同目录 Plan Review 的 `I-*` / `N-*` 及 Phase 1a 的 `FR-*` 相互独立。
>
> **最新合并判决见 §十四（2026-12-16，代码 HEAD `bea938b`）：可合并（0C/0I/7M）；Owner 已裁定本地 ff 合并进父分支 `feat/fund-report-integration`，两分支同点 `7ccbbed`，见 §14.7。** §一是对 `3cf5987` 的初评；§九是严重度校准；§十是修复波收口；§十一是 Grok4.7 修复后再评审；§十二是 §十一复核与当时未提交工作树的修复闭环；§十三是对 `fc0a2c0` 的合并质量评审（With fixes）；§十四是 §13.7 合入条件的逐项独立验证与终审。各节保留原文，后续校准不覆盖历史。§十二对当时工作树的「可以进入合并前复核」不覆盖 `fc0a2c0`；§十三的 With fixes 已被 §十四取代。

## 抬头与评审对象定版

| 项 | 值 |
| --- | --- |
| 实现仓（评审实跑地） | `/Users/amonmiao/Downloads/cursor/智能办公平台/数字员工` |
| 文档仓（本文件所在） | `/Users/amonmiao/Downloads/cursor/智能办公平台/HuaAnWork-Desktop` |
| 分支 | `feat/fund-report-phase1b-integration-workbench` |
| Base | `88277c120375241b7b90dd77a99a78918b002fbf`（Phase 1a 收口点，`feat/fund-report-integration`） |
| Head | `3cf598766db43e8bc1d1f455ab4adab3d671e5c1` |
| 提交范围 | 14 commits；首个 Task 0 提交及最终证据提交均在范围内 |
| Diff 规模 | 72 文件，+8626 / −474 |
| 实施证据中的代码验证 HEAD | `dc960956ea5db78e5f260eb0efc1653cc881fcda`；后续 `0560ce6`、`3cf5987` 为证据定稿/修订 |
| 评审日期 | 2026-12-14 |
| 评审方法 | 独立 reviewer 只读审查 + 控制器承重源码复核与门禁复跑；隔离单元测试、纯内存探针、既有 PG/HTTP/浏览器产物抽查 |
| 需求依据 | [实施计划](./2026-12-13-fund-report-phase1b-integration-workbench.md)；[设计规格 v2.3](../specs/2026-12-13-fund-report-digital-employee-integration-design.md)；[Phase 1a Code Review](./2026-12-14-fund-report-phase1a-code-review.md)；实现仓 `AGENTS.md` |
| 实施方证据 | 实现仓 `docs/evidence/fund-report-phase1b.md`；原始产物 `/tmp/fund-report-phase1b/` |
| 工作树边界 | 实现仓仅 4 个既有知识库 PDF 删除未暂存，全程未恢复、暂存或纳入本评审；`backend/.env` 未改 |

**路径约定**：除特别说明外，下文代码路径均相对实现仓根目录。  
**判定约定**：`CONFIRMED` 表示源码路径可确定成立，不等同于每项都做了真实服务复现；`PLAUSIBLE` 表示行为可见，但最终语义需 Owner/接口契约裁定。探针与测试均注明实际执行者，不把阅读源码写成运行复现。

---

## 一、总判决与三档计数

**Ready to merge：With fixes。当前不建议直接合并。**

- **Critical：0**
- **Important：8**（`P1B-I1`–`P1B-I8`，均为 CONFIRMED；I8 同时是计划层缺口）
- **Minor：9**（`P1B-M1`–`P1B-M9`；M9 为 PLAUSIBLE/契约待明确）

主体实现符合计划方向：13 端点、MCP 动态 Scope、真实线上字节守卫、复合游标、槽位门控幂等单飞、安全 DOM 高亮和登录回跳均已落地，完整门禁与真实验收证据大体可信。

但当前仍有四类合并前问题：

1. **前端跨报告竞态**：迟到响应可让 URL 与页面实际展示的报告不一致。
2. **后端报告级执行互斥缺失**：重跑、幂等恢复和删除可相互穿插，存在并发重复写库与 FK 冲突路径。
3. **写入侧与读取侧上限不闭合**：合法外部问题可让问题列表持续 500；上传异常可遗留孤儿文件。
4. **失败终态与可扩展性不足**：失败任务可在 Redis 过期后状态倒退；confirmed 记忆增长后 MCP 导出不可用。

这些问题不是代码风格意见，也不能由现有 happy-path 测试数量抵消。建议合并前关闭全部 Important；如需延期，必须形成显式 Owner 裁定，不得把本评审写成“已收口”。

---

## 二、已验证的核心强项

1. **24 KiB 线上字节守卫与复合游标实现精确。**  
   `backend/app/services/integration_service.py:90-144` 直接以 `JSONResponse(content=integration_ok(result)).body` 计量完整 HTTP 包络，生产与测试共用同一字节口径；预算截断时从 `kept[-1]` 重算 `(created_at, id)` 游标，未截断末页保留 `None`，没有 id-only 回退。

2. **幂等单飞的槽位与锁连接边界设计自洽。**  
   `backend/app/services/integration_idempotency.py:84-137` 先占 `_PIPELINE_SLOT_SEMAPHORE(3)`，再打开 `SessionLocal()` 并执行 `FOR UPDATE NOWAIT`，锁连接峰值受控；`SET LOCAL idle_in_transaction_session_timeout = 0` 防止长事务被空闲超时误杀。既有真实 PG 记录显示 2 项参数化锁测试通过且未 skip。

3. **HTTP/MCP 的 Scope 与基金白名单单源复用。**  
   `backend/app/services/api_key_service.py:159-174` 统一计算 `effective_scopes(user, api_key)`；`tools/list` 与 `tools/call` 都实时取角色与 Key 的交集，越权先于 Schema/handler。报告级读取先 `require_report_access`，白名单收缩后详情 403、列表空 200 的语义保持一致。

4. **Task 0 延期 Minor 的多数代码修复真实落地。**  
   Channel L 5 个入口均使用显式 `is True` 零 LLM 守卫；`write_external_issues` 删除 `auto_commit` 并固定锁内 commit；`persist_pipeline_issues` 拒绝外来来源并保留 NULL-source 行；删除报告时在删 `AuditSession` 前清理幂等行。缺口主要是证据索引和少量测试真实性，不是所有修复都停留在文档。

5. **前端高亮与 redirect 的安全基线较好。**  
   `frontend/src/views/audit-workbench/highlight.ts:268-340` 使用 TreeWalker 建索引、逆序 `splitText` 与 `createElement('mark')`，不拼接 quote HTML；清理时解包并 `normalize()`。`findHighlightTarget` 使用属性字面量比较，避免 CSS 选择器注入。`sanitizeInternalRedirect` 覆盖反斜杠、编码和点段归一化等绕过。

6. **门禁与证据整体可核对。**  
   控制器复跑后端双排除门禁、前端全量测试和构建均通过；独立 reviewer 的 362 条后端、73 条前端定向测试也全部通过。既有真实 HTTP/MCP、PG 迁移/锁和浏览器产物经抽查与证据声明基本一致。

---

## 三、Important 发现（8 项）

### P1B-I1 · 跨报告迟到响应可覆盖当前报告，加载异常还会绕过错误处理

- **判定**：CONFIRMED；独立 reviewer 读完整加载链，控制器复核承重源码。
- **位置**：
  - `frontend/src/views/audit-workbench/useAuditWorkbench.ts:368-441`
  - `frontend/src/views/audit-workbench/useAuditWorkbench.ts:451-514`
  - `frontend/src/stores/audit.ts:119-160`
- **触发与影响**：从 r1 快速切到 r2、r3，若 r3 先完成而 r2 的 `getReport` / `getReportContent` / `getAllIssues` / 勾稽请求后返回，旧响应会逐步覆写共享 store 的 `report`、`documentTree`、`contentHtml`、`issues`、`compareResults`、UFA 与跨期结果。`openSeq` 只在 `loadFromBackend` 全部结束后检查，无法阻止途中的写入。最终可出现 URL 是 r3、页面却展示 r2，且正文替换会抹掉新高亮。
- **错误路径同源缺陷**：store 的 `loadReport/loadContent/loadIssues` 内部捕获异常后不抛出，`loadReconciliationData` 又使用 `try/catch + allSettled`，导致 `openWorkbenchReport` 的 401/404/网络异常 `catch` 基本不可达。报告 404 时仍可能写入最近报告 ID，并保留上一份内容。
- **修复方向**：将 `openSeq` 或 `AbortSignal` 贯穿 `loadFromBackend` 和各子加载器，在每次 `await` 后、写 store/ref 前校验；store 可按 rid/请求序号丢弃迟到响应，并返回明确成败或抛出异常。切换报告时取消在途请求。
- **必须补测**：旧报告**晚于**新报告返回；404 不污染最近报告、不保留旧正文；各勾稽子请求迟到也不能覆盖新报告。

### P1B-I2 · `trigger_audit` 与在途幂等提取/审核缺少报告级互斥

- **判定**：CONFIRMED；控制器复核状态门禁、会话创建和单飞恢复路径。
- **位置**：
  - `backend/app/services/integration_service.py:603-678`
  - `backend/app/services/integration_idempotency.py:108-126`
  - `backend/app/services/extraction_pipeline.py:98-123`
- **触发与影响**：
  1. 带 key 上传后，报告在提取期间保持 `待提取`。此时调用 #3，`trigger_audit` 只拦截 `审核中 && !force_rerun`，会新建 S2 并启动审核；S1 提取结束后又启动自己的审核，形成同报告双流水线。
  2. S2 已接管审核时，客户端用原 key 重传；单飞只凭 `report.status == "审核中"` 选择 `audit_only=True`，没有确认 `record.task_id` 仍是最新会话，可用旧 S1 与 S2 并发审核。
  3. `force_rerun=True` 可直接绕过 409，与在途审核并发执行 replace 删除/重建；#3 也不受 `_PIPELINE_SLOT_SEMAPHORE(3)` 的统一槽位约束。
- **可能结果**：并发覆盖 `raw_text/content_html/parsed_structure`，提取表先删后插互相穿插，重复或丢失 `AuditIssue` / `UFAExtractionRun`。
- **修复方向**：建立报告级执行租约或数据库锁，让 #3、幂等单飞和恢复共用同一互斥协议；在事务内检查活跃状态，`claim_and_run_idempotent_pipeline` 增加最新会话归属校验，旧幂等行在新会话接管后退出并标记不再拥有恢复权。
- **必须补测**：上传中提取 + #3、S2 接管后原 key 重放、在途审核 + force rerun；至少一组使用真实 PG 验证跨连接互斥。

### P1B-I3 · 合法外部回写可生成单条 >24 KiB 的问题，使问题列表持续 500

- **判定**：CONFIRMED；reviewer 纯内存探针复现，控制器复核字段上限与分页异常路径。
- **位置**：
  - `backend/app/services/external_issue_writer.py:94-154`
  - `backend/app/services/integration_service.py:1002-1018`
  - `backend/app/services/integration_service.py:1084-1089`
- **触发与影响**：校验允许 `title ≤500`、`description ≤10000`、`quote ≤5000`、`suggestion ≤5000` 字符；`_compose_description` 还会把 quote 追加到 description，`highlight_pos.quote` 又原样进入 DTO。全中文合法上限载荷经 reviewer 探针序列化为 **68,663 B**。
- **失败方式**：该问题成功回写并落库后，任何翻到它的 `GET /reports/{id}/issues` 都会在 `cap_paginated_payload` 收缩到单条仍超限时抛 `ValueError`。HTTP 返回 500 `INTERNAL_ERROR`，MCP 返回 `RESPONSE_TOO_LARGE`；调小 `limit` 或换页无法绕过该条目。
- **修复方向**：写入前按 `_issue_dto` 实际序列化字节做上限校验，超限进入 `rejected[]` 或有界截断；或读取 DTO 层对自由文本做有界截断。HTTP 单条超限还应有明确错误码，不能落入通用 500。
- **必须补测**：合法最大字段、多字节中文、单条 `limit=1`、含毒丸条目的后续游标页，以及 HTTP/MCP 双路径。

### P1B-I4 · 上传 `report_type` 未校验，文件补偿未覆盖 flush/log/非 IntegrityError 异常

- **判定**：CONFIRMED；控制器复核落盘与建库顺序、字段定义和异常覆盖范围。
- **位置**：
  - `backend/app/services/integration_service.py:436-524`
  - `backend/app/models/models.py:93`
  - `backend/app/core/file_safety.py:121-141`
- **触发与影响**：`Report.report_type` 是 `String(20)`，上传服务直接接收表单/MCP 的任意长度值。文件先落盘，`db.flush()` 与 `log_action()` 却在补偿 `try` 外，`try` 内也只捕获 commit 的 `IntegrityError`。PG 下超长值会抛 `DataError`，事务失败但新文件不会清理；SQLite 不强制 VARCHAR 长度，因此现有测试漏检。
- **其它同类路径**：flush 的 FK 错误、commit 死锁/断连、日志写入异常以及保存文件途中的 `OSError` 也可能留下孤儿或截断文件。重复畸形请求可持续消耗磁盘。
- **修复方向**：落盘前校验 `report_type` 枚举/长度；落盘后用外层异常清理包住全部 DB 操作，内层保留唯一冲突重放分支；`save_upload_file` 未成功写完时清理残文件。
- **必须补测**：真实 PG 超长 `report_type`、`DataError` / `OperationalError` / `log_action` 异常注入、写盘中断；断言数据库与文件系统均无残留。

### P1B-I5 · `selectIssue` 未绑定报告打开令牌，冷启动 Inbox 可抢回路由报告

- **判定**：CONFIRMED；控制器复核两个独立交错时序。
- **位置**：`frontend/src/views/audit-workbench/useAuditWorkbench.ts:478-482`、`:534-564`、`:681-706`
- **场景一**：r1 的 `selectIssue` 正在等待 `loadContent('r1')`，用户切到无 issueId 的 r2。`openWorkbenchReport` 没有递增 `selectIssueSeq`，旧选择通过序号检查后可继续使用 r1 issue 在当前 DOM 定位、覆盖正文、留下旧 `selectedIssueId` 或弹错误 toast。
- **场景二**：冷启动进入无参 `/audit`，`onMounted` 等待 `getCurrentAuditingReport()`；用户此时打开 `/audit/r2?issueId=i-b` 并完成加载。Inbox 慢响应返回 r1 后，无条件 `openWorkbenchReport('r1')`，把页面抢回 r1，并拿当前路由的 i-b 在 r1 问题集合中查找。
- **修复方向**：报告打开开始时同步使旧 `selectIssue` 失效并清理选择；`selectIssue` 同时快照/校验 `reportOpenSeq`；Inbox await 返回后重新检查路由是否已指定报告或已有路由触发的打开序号，路由优先于 Inbox/localStorage 兜底。
- **必须补测**：选择中切报告、冷启动 Inbox 晚于深链、Inbox 晚于最近报告恢复、旧 Promise 不改新报告状态。

### P1B-I6 · 删除在途幂等报告可阻塞事件循环，并最终触发 FK 冲突

- **判定**：CONFIRMED（代码交错路径）；控制器复核删除顺序与 async 路由。
- **位置**：
  - `backend/app/services/report_cleanup.py:91-98`、`:117-206`
  - `backend/app/routers/reports.py:78-95`
- **触发与影响**：单飞执行期间持有幂等行 `FOR UPDATE` 锁，业务连接持续分阶段提交新问题/提取行。删除先清步骤 0–3 的现有子表，到步骤 3.5 才等待幂等行锁；等待期间流水线可继续写入新子行，锁释放后步骤 7 删 Report 可因子行重新出现而触发 `ForeignKeyViolation`，整个删除回滚并返回 500。
- **放大因素**：`delete_report` 是 `async def`，却直接执行同步 DB 删除和锁等待，慢删除可卡住该 worker 的事件循环。
- **修复方向**：删除入口检查活跃状态及报告级执行租约，活跃时返回 409 `REPORT_BUSY`，或先协作取消并等待流水线退出；纯同步删除端点改为普通 `def` 或放入线程池。
- **必须补测**：真实 PG 行锁持有期间删除、删除等待期间新增子行、取消后删除、事件循环响应性。

### P1B-I7 · 流水线失败被吞没，Redis 过期后失败任务会倒退为 running/pending

- **判定**：CONFIRMED；控制器复核提取、审核、单飞和 DB 降级读模型。
- **位置**：
  - `backend/app/services/integration_idempotency.py:114-127`
  - `backend/app/services/extraction_pipeline.py:420-440`
  - `backend/app/services/audit_pipeline.py:1032-1042`
  - `backend/app/services/integration_service.py:212-236`
- **触发与影响**：损坏但魔术字节合法的 PDF，或审核阶段确定性异常，会使流水线内部捕获异常、写 Redis `fail_task`、回滚报告状态后正常返回。单飞看到报告仍在活跃状态集合，保持 `dispatch_state="pending"` 并结束协程，不做有限重投，也不写持久失败终态；只能等重启恢复或客户端重放。
- **状态倒退**：Redis 失败记录过期后，#4 改走 DB 降级，把 `待提取/审核中` 推导为 `running`，`待审核` 推导为 `pending`。客户端因此看到任务从 `failed` 变成永久运行/等待，且 `error` 消失。
- **修复方向**：流水线向调用方返回明确成败或抛受控异常；瞬时失败做带退避的有限重投，永久失败写入数据库终态/错误字段；`_persisted_task_result` 优先返回持久失败。
- **必须补测**：提取失败、审核失败、调度后异常、Redis 故障及失败键过期；同一任务不得从 failed 倒退。

### P1B-I8 · confirmed 记忆导出无分页/预算控制，增长后 MCP 完全不可用

- **判定**：CONFIRMED；**计划与实现共同缺口**。
- **位置**：
  - `backend/app/routers/integration.py:288-293`
  - `backend/app/services/mcp_tools.py:372-376`、`:727-731`
  - `backend/app/services/memory_service.py:181-220`
- **触发与影响**：#13 一次性导出所有 confirmed 文件，没有 `limit/cursor` 或包络收缩；MCP 又对所有工具文本统一施加 24,576 B 上限。当前实施证据中的 2 条记忆已占 10,792 B，按当前体量再增加数条即可能超限。
- **失败方式**：HTTP 列表违反全局 24 KiB 契约；MCP 返回 `RESPONSE_TOO_LARGE`，且调用方无法通过参数分批拉取，Phase 2 知识库同步会被整体卡住。
- **计划缺口**：Task 5 只明确健康、简报和证据包的包络守卫，没有给 #13 设计分页；但 Global Constraints 与 MCP 序列化仍对它施加硬上限。
- **修复方向**：HTTP/MCP 同步增加基于 `name` 或 `(updated_at, name)` 的稳定游标分页与完整包络守卫；明确单条记忆超限时的截断或显式错误策略。
- **必须补测**：跨多页、同名/同时间戳裁决、多字节内容、单条超限、HTTP/MCP 结果一致性。

---

## 四、Minor 发现（9 项）

### P1B-M1 · 重复 quote 的前后端 offset 坐标系不同，可能选错高亮位置

- **判定**：CONFIRMED；计划虽注明“近似消歧”，实际后果可能是选错而非仅偏移。
- **位置**：`frontend/src/views/audit-workbench/highlight.ts:169-234`、`:253-266`、`:310-324`
- **问题**：后端 `startOffset` 相对不含标题的 `section.full_text`，前端索引却包含章节标题、DOM 空白和虚拟空格；JS UTF-16 码元与 Python Unicode 码点也会对 emoji/生僻字产生额外差异。重复 quote 最近距离选择因此可能稳定落到第一次出现处。
- **修复方向**：索引时跳过章节标题块，或建立规范化字符到 `full_text` 原始码点偏移的映射；补真实标题 + 重复段落 + 非 BMP 字符用例。

### P1B-M2 · 通道 L 的 `evidence_quote` 未映射为 `quote`

- **判定**：CONFIRMED。
- **位置**：`frontend/src/api/report.ts:199-220`；生产端形状见 `backend/app/services/channel_l_persistence.py:80-84`
- **问题**：通道 L 落库 `highlight_pos.evidence_quote`，前端 `mapIssue` 只保留 `quote`，`normalizeHighlightPos` 因而可能返回 null，点击或深链只滚到章节，静默丢失原句高亮。
- **修复方向**：前端回退读取 `evidence_quote`，或后端统一写 `quote`；通过公开 issue API 做映射回归。

### P1B-M3 · 正文加载失败与纯 recon 无锚点问题被误报为章节缺失

- **判定**：CONFIRMED。
- **位置**：`frontend/src/views/audit-workbench/useAuditWorkbench.ts:681-706`；`frontend/src/stores/audit.ts:133-142`
- **问题**：正文请求失败时 store 不抛出且可能保留旧正文，`selectIssue` 等 120ms 后误报无锚点，甚至在旧正文上定位。纯 `recon` 且无 nodeId/section 的问题也被强制切原文并收到章节警告。
- **修复方向**：区分加载失败与章节缺失；纯 recon 无原文锚点时保持适当视图，不发误导性警告。

### P1B-M4 · `_shrink_evidence_pack` 未裁剪 `rule.description`，返回前缺终检

- **判定**：CONFIRMED；reviewer 纯内存探针复现。
- **位置**：`backend/app/services/integration_service.py:1280-1303`；`backend/app/models/models.py:729`
- **问题**：`UnifiedRule.description` 是无界 Text。裁剪函数清完 `field_values/recon_results/issue` 自由文本后直接 return；reviewer 探针得到 **30,341 B** 包络，仍超过 24 KiB。
- **修复方向**：对 `rule.description` 等剩余无界文本做有界截断，并在返回前最终断言 `integration_response_size(pack) <= MAX_PAYLOAD_BYTES`。

### P1B-M5 · 后台任务异常消费、强引用与最新会话并列裁决仍不完整

- **判定**：CONFIRMED。
- **位置**：`backend/app/services/integration_idempotency.py:108-109`、`:145-160`；`backend/app/services/extraction_pipeline.py:171-179`、`:206-222`
- **问题**：非锁冲突 DB 异常或 report 为空可逃出 `_run_tracked`，done callback 只 discard 不读取异常；旧 resume 分支直接 `asyncio.create_task` 未持强引用；最新会话只按 `started_at.desc()`，同事务/同微秒下归属不确定。
- **修复方向**：统一异常记录/失败态与 `task.exception()` 消费；所有后台任务使用强引用调度器；最新会话排序追加确定性 tie-breaker，并明确活跃会话优先级。

### P1B-M6 · FR-M9 的 Lua 回填没有由真实 Lua 验证，null 形态可令回填失效

- **判定**：CONFIRMED；`report_id:null` 是当前生产快照不主动生成的潜在边界。
- **位置**：`backend/app/routers/tasks.py:32-59`；`backend/tests/test_phase1a_integration_audit.py:148-163`
- **问题**：测试 fake 的 `eval` 忽略脚本并用 Python 重写逻辑，无法发现 Lua 字符串拼接退化。若已有 JSON 含 `"report_id":null`，prepend 新键后会形成重复键，Python `json.loads` 由后出现的 null 覆盖新值。
- **修复方向**：Lua 内 `cjson.decode` 后修改字段，再 `cjson.encode` + `SET ... KEEPTTL`，避免手工拼 JSON；在隔离 Redis 上补真实 EVAL 测试，覆盖缺失、已有、null 与 TTL。

### P1B-M7 · 集成端点同步 I/O 阻塞事件循环，上传大小配置与错误码分裂

- **判定**：CONFIRMED。
- **位置**：`backend/app/routers/integration.py:80-285`；`backend/app/services/integration_service.py:256-257`、`:481`；`backend/app/core/file_safety.py:113-141`；`backend/app/services/mcp_tools.py:211-217`
- **问题**：多个 `async def` 直接执行同步 SQLAlchemy/Redis；上传落盘同步复制最多 50 MiB，慢盘或锁等待会卡住事件循环。`_scan_and_hash_upload` 硬编码 50 MiB，而 `save_upload_file` 使用 `MAX_UPLOAD_SIZE_MB`；配置小于 50 MiB 时，HTTP/MCP 对同一 413 的 code 可能不同。
- **修复方向**：纯读端点可改普通 `def`；上传保留事件循环上的调度，只把阻塞校验/落盘/建库移入线程；统一大小上限来源与结构化 `FILE_TOO_LARGE` 错误。

### P1B-M8 · 登录回跳仍有次要缺口，其中 401 拦截问题属于既有代码

- **判定**：CONFIRMED；`api/client.ts` 部分不是本 diff 引入。
- **位置**：`frontend/src/views/LoginView.vue:76`；`frontend/src/api/client.ts:35-39`
- **问题**：`router.push(...)` 未 await，懒加载 chunk 失败或导航中止的 rejection 进不了相邻 catch；会话过期且 refresh 失败时，既有 `clearAuthAndRedirect()` 直接跳 `/login`，未携带当前 fullPath，重新登录后丢失问题深链。
- **修复方向**：await 导航；后续专项为 401 拦截补安全 `redirect` 参数。计划明确本轮不改 `api/client.ts`，因此该部分只登记后续改进，不冒充本支新回归。

### P1B-M9 · 幂等身份只绑定文件 SHA-256，不校验基金/报告类型/期末元数据

- **判定**：PLAUSIBLE；计划契约按文件哈希去重，需明确对外语义。
- **位置**：`backend/app/services/integration_service.py:436-477`
- **问题**：同一文件同一 key 先以基金 A 上传，再以基金 B 或不同 `period_end` 重试，会直接返回基金 A 的报告并忽略新元数据。
- **修复方向**：二选一：在接口文档明确“元数据以首次建档为准”；或重放时比对基金、报告类型、期末，不一致返回 409 `IDEMPOTENCY_CONFLICT`。

---

## 五、计划 / 证据偏差与文档收尾

1. **延期 Minor 缺逐项关闭提交索引。**  
   计划 Task 0 与完成判据要求证据逐项引用 FR-M2/M6/M7/M8/M9/M12/M13/M17a/M17b/M19 的关闭提交。代码修复已见于 `fa01e77`、`9f018cc`、`e12e82e`、`06910a2`、`dc96847`、`0726c3c`，但 `docs/evidence/fund-report-phase1b.md` 没有建立逐项映射，不能仅凭“全量门禁绿”销账。

2. **实现仓债表未同步。**  
   `AGENTS.md:954-955` 仍将债 #7（9 项 Minor 延 Phase 1b）与债 #8（`auditVerdict` 阻断构建）登记为开放状态；后者与本分支实际构建通过不一致。应在修复轮确认后统一更新，避免下一轮继续按旧状态规划。

3. **#13 是计划自身漏项。**  
   全局 24 KiB 约束与 MCP 序列化覆盖记忆导出，但 Task 5 未设计分页/裁剪。修复不能只改实现而不补接口契约，详见 P1B-I8。

4. **个别验收产物需要补强，但不据此判证据造假。**  
   浏览器步骤 4b 的引用截图中 toast 已自动消失，现有支持证据是 3 秒窗口内捕获的 DOM 文本；建议换一张提示仍可见的截图或明确图注。`pg-singleflight.txt` 显示 `2 passed`，但末尾未像其它日志一样追加 `exit=0` 行。

5. **字面 curl 的适配披露是诚实的，不计偏差。**  
   证据明确记录缺少基金字段时返回 422 `FUND_REQUIRED`，随后以最小表单字段补齐完成真实上传；没有把适配后的请求冒充字面命令一次成功。

---

## 六、建议修复顺序与复验准入

### P0：先消除错误展示与并发写入

- P1B-I1 / I5：将报告打开序号贯穿所有 store/ref 写入和 `selectIssue`，修复错误传播与 Inbox 优先级。
- P1B-I2 / I6：让重跑、幂等单飞、恢复和删除共享报告级执行互斥；补真实 PG 并发负例。
- P1B-I3 / I4：闭合写入侧与读取侧字节上限；上传补字段校验与全异常文件补偿。

### P1：补齐持久状态与可持续读取

- P1B-I7：持久失败终态、有限重投和 Redis 过期后的状态单调性。
- P1B-I8：记忆导出分页，HTTP/MCP 共用游标与字节预算。
- P1B-M1 / M2：重复 quote 坐标系和通道 L `evidence_quote` 映射。

### P2：工程加固与文档同步

- 后台任务异常消费/强引用、真实 Redis Lua、同步 I/O 移出事件循环、上传配置统一。
- 补证据中的 Minor→commit 索引，更新债表，替换/注释 toast 截图。

### 修复轮最低复验要求

1. 新增上述并发、迟到响应、持久失败和超限负例，且先证明在旧实现上会失败。
2. 重跑后端双排除完整门禁、前端 `npm test` 与 `npm run build`。
3. 对报告级互斥和删除竞争补真实 PG 测试；不得以 SQLite 顺序调用冒充跨连接锁验证。
4. 对外部问题、证据包和记忆导出用实际序列化字节复验，不用字符数或重序列化后的另一套格式代替。
5. 独立复验只关闭有代码与测试证据的发现；延期项须显式登记 Owner 裁定。

---

## 七、实际验证回执

### 7.1 控制器完整门禁复跑

执行目录：实现仓 `backend/`。

```bash
.venv/bin/python -m pytest \
  -k "not test_reports_router_line_count_reduced and not test_detail_followup_without_marker_falls_through" \
  --tb=short -q
```

- 首次复跑时 `audit-postgres` / `audit-redis` 均处于 Exited，出现 **15 failed / 7 errors / 1934 passed**，日志以 PostgreSQL/Redis connection refused 为主。该次运行环境不完整，**不作为代码回归证据**。
- 启动证据中声明的既有 Docker 依赖并等待 `pg_isready` / `PONG` 后，同一命令复跑：
  - 退出码：**0**
  - 摘要：**1956 passed, 16 skipped, 2 deselected, 4 warnings in 312.72s**
- 复跑结束后停止两个容器，恢复评审前状态。

执行目录：实现仓 `frontend/`。

```bash
npm test
npm run build
```

- `npm test`：**43 files / 423 tests passed**，退出码 0。
- `npm run build`：`vue-tsc -b && vite build` 成功，退出码 0；仅有既有 chunk-size 提示。

### 7.2 独立 reviewer 定向验证

- 后端隔离单元测试 6 次调用，合计 **362 passed**，各次退出码均为 0：
  - MCP / 分页 / 记忆 / 章节 / 健康证据简报：66 passed；
  - 上传 / 任务 / 报告 / UFA / 聚合 / 回写：105 passed；
  - 零 LLM 与 Channel L：95 passed；
  - 清理 / API Key / Quote Gate / 集成重跑 / resume：96 passed。
- 前端 7 个定向文件：高亮、工作台、redirect、登录、路由和 issue API，共 **73 passed**，退出码 0。
- 纯内存探针：
  - 合法上限外部问题 DTO 达 **68,663 B**，并触发单条分页超限；
  - `_shrink_evidence_pack` 可返回 **30,341 B** 包络。

这些测试与控制器完整门禁存在重叠，**不得相加后宣称唯一用例总数**。

### 7.3 既有真实环境产物抽查

- 核对 `/tmp/fund-report-phase1b/` 下 pytest、前端、PG、迁移、真实 HTTP/MCP 和浏览器产物，整体与证据声明一致。
- 原 PG singleflight 日志显示 **2 passed**，未 skip。
- 浏览器证据包含真实 Chromium 的深链、跨节点高亮、未命中和恶意 redirect 记录；截图局限见 §五。
- 产物目录扫描未发现明文 API Key/JWT。

### 7.4 本轮未执行项（诚实登记）

- 未重新运行未排除的全量 pytest；实施证据登记的 2 条既有基线失败本轮未独立复跑。
- 未重新执行 PG upgrade→downgrade→upgrade、真实 HTTP 13 端点、MCP 握手或真实浏览器验收；本轮只是抽查既有产物。
- 未为所有 CONFIRMED 发现做真实服务复现；该标记表示源码路径确定，具体运行复现范围以各条及本节为准。
- 未修改产品代码、测试、配置或数据库架构，未提交、推送或创建 PR。

---

## 八、最终卫生与结论

- `git diff --check 88277c1..3cf5987`：退出码 0。
- 控制器验证结束后，实现仓 `git status --short` 仍只有 4 个既有 PDF 删除；前端构建产物未进入 git 状态。
- 测试启动的 `audit-postgres` / `audit-redis` 已恢复停止。
- 本文件为评审后的文档仓新增文件，不属于被审 Head 的产品代码改动。

**最终结论：With fixes。**  
13 端点、MCP、幂等单飞和安全高亮的主体实施质量可用，现有门禁也真实通过；但 P1B-I1/I2/I3 已分别指向错误报告展示、同报告并发写库和合法数据导致接口持续 500，不能作为无关紧要的 follow-up 忽略。完成 Important 修复、补相应负例并经独立复验后，方可把 Phase 1b 判为可合并/已收口。

---

## 九、独立复核与严重度校准（2026-12-14，`/receiving-code-review`）

> 本节由控制器在 Owner 要求下追加，对 §一–§八 的每条结论做反证式复核。**上文原判定保留不改**，以本节为校准后的执行依据。复核对象仍是 `3cf5987`，未修改任何产品代码。
>
> 方法：6 个独立只读席按文件面拆分（前端竞态 / 前端高亮与映射 / 后端并发 / 后端字节预算 / 后端上传与失败态 / Lua 与事件循环），每席读完整函数与消费链、查阻断守卫、查既有测试，并对数字声称自行复算；控制器对承重争点亲读源码裁定。探针由各席执行并附退出码，**不是控制器亲跑**。本轮未重跑全量门禁、未做真机冻结复现。

### 9.1 校准后判决与计数

**Ready to merge：No（先修）。校准后计数：Critical 1 / Important 7 / Minor 10。**

原评审「0 Critical / 8 Important / 9 Minor」需修正：`P1B-I6` 应升为 **Critical**（且是本支新引入的回归），`P1B-I5` 场景一应降为 Minor，`P1B-M9` 实为文档缺口。缺陷本体在 17 条中 16 条成立，**不存在整体造假**；但有 4 处实质错误、5 处夸大、3 处低估、3 处归因缺口。

| 编号 | 原判 | 校准 | 关键依据（实现仓路径） |
| --- | --- | --- | --- |
| I1 | Important | **Important 成立**（401 分支高估；「无错误提示」经控制器推翻，见 9.3） | `stores/audit.ts:126-130/139-141/155-159` 全 catch 不抛；令牌只在 `useAuditWorkbench.ts:486/493/512` 即全部 await 之后校验 |
| I2 | Important | **Important 成立**（子claim 2 需补前置条件） | `integration_service.py:608` 只拦 `审核中 && !force`；`audit_pipeline.py:1112-1130` 裸建 task 无槽位/行锁；`run_audit_pipeline` 入口无 status 门禁 |
| I3 | Important | **Important 成立，数字与失败方式错** | 实测合法上限 86,638 B（自述组合 77,286 B），68,663 B 复现不出；`integration_service.py:129-143` 从尾 pop，中间页静默丢行返 200 |
| I4 | Important | **Important 成立**（归因需补） | `integration_service.py:481→498→508` 全在 `:522` try 外，try 只捕 `IntegrityError`；三类异常注入实测各留 1 个孤儿文件 |
| I5 | Important | **场景二 Important / 场景一 Minor** | `useAuditWorkbench.ts:563` Inbox 返回后无条件 open，未重读路由/未比对 seq；场景一「覆盖正文」需 contentHtml 为空前置，旧 selectedIssueId 跨报告 UUID 不碰撞 |
| I6 | Important | **Critical（上调）** | 见 9.2①；步骤 3.5 等锁为本支新增（`report_cleanup.py` diff 可证） |
| I7 | Important | **Important 成立，时机需修正** | TTL=86400（`config.py:47`）→ 正常 24h 才倒退；Redis 故障/淘汰即刻倒退且 `fail_task` 也写不进（原文遗漏） |
| I8 | Important | **Important 成立，措辞夸大** | 2 条实测 HTTP 10,792 B / MCP inner 10,781 B，与证据逐字节一致；N=5 即破；`mcp_tools.py:786-800` 捕获后仅该次 `isError=true` |
| M1 | Minor | **Minor 维持，机制被证伪** | 见 9.2② |
| M2 | Minor | **Minor 成立（偏 Important 下沿）** | `channel_l_persistence.py:80-84` 只写 `evidence_quote`，`schemas/issue.py:39` 原样透传，`frontend/src` 零消费；实测两个 toast 均不触发＝完全静默 |
| M3 | Minor | **Minor 成立（纯 recon 是常规路径）** | `audit_pipeline.py:219-223` 写 `type=recon,nodeId=""`；低估处：在旧正文上定位会成功且 `ok:true` 无警告 |
| M4 | Minor | **Minor 成立，今日零可达性** | 实测 30,381 B（原文 30,341，差 0.13%）；无 API 写 `UnifiedRule.description`，仅 importer/迁移脚本；同类未裁剪还有 `rule.engine_ref`、`issue.section_title` |
| M5 | Minor | **部分成立，含 1 条误报** | 见 9.2③ |
| M6 | Minor | **Minor/Nit（机制对、影响被吸收）** | 见 9.2④ |
| M7 | Minor | **部分成立，量级夸大** | 50 MiB 同步 copy 实测 10.3 ms、sha256 16.3 ms；`docker-compose.prod.yml:44` 为 4 worker；尺寸分裂在 `MAX_UPLOAD_SIZE_MB=50` 下不可达 |
| M8 | Minor | **Minor 成立** | `LoginView.vue:76` 未 await，`finally:80-82` 同步复位；`client.ts` 本支零差异且计划明写不改，免责定性正确 |
| M9 | Minor(PLAUSIBLE) | **文档缺口（下调）** | `integration_service.py:453` 基金白名单校验先于 `:469` 幂等查询；spec:188 已有 2026-12-14 Owner 裁定哈希身份；探针：白名单外换基金重放 → 403，无跨基金泄露 |

### 9.2 四处实质错误

**① I6 因果链搞反，且修复建议有害；严重度应升 Critical。**
`claim_and_run_idempotent_pipeline` 在 `await _execute_claimed_pipeline` 全程持幂等行 `FOR UPDATE`（`integration_idempotency.py:114-126`），删除在步骤 3.5 同步等同一行锁（`report_cleanup.py:176-178`）。`database.py:8-15` 未设 `lock_timeout/statement_timeout`，锁事务还显式 `SET LOCAL idle_in_transaction_session_timeout = 0`（`:92`）移除唯一 DB 兜底。
- 单 worker 部署（`docker-compose.yml:25`、`backend/Dockerfile:12`）：`_delete_single_report` 全程无 `await`，同步阻塞事件循环 → 持锁协程无法被调度 → **自死锁，整服务冻结需重启**，不是原文的「FK 冲突 500」。
- 生产 4 worker（`docker-compose.prod.yml:44`）：跨 worker 才走原文描述的「等锁期间新增子行 → 步骤 7 FK 500 回滚」；同 worker 仍是冻结。
- **原文「放入线程池」的建议会把跨进程 FK race 从不可达变可达**，不得单独采纳。正确修法：删除入口先查活跃状态/报告级租约 → 409 `REPORT_BUSY`。
- 归因：步骤 3.5 是本支新增，`async def delete_report` 是既有；**该 Critical 属本支回归**。
- 两席对 worker 数各执一词，实为各对一个文件，已按部署文件分别裁定。

**② M1 的失效机制被证伪，真因未被指出。**
两个 offset 生产端都用「规范化后 `.find()` 首次出现」（`banned_word_service.py:33-41`、`text_quote_gate.py:132-138`），故 `startOffset` 语义＝第一次出现。标题/空白/虚拟空格/UTF-16 差异都是**单向正偏移 d≥0**，`pickQuoteStart`（`highlight.ts:253-266`）中 `|d| < |d+g|` 恒成立 → 永远选第一次出现，**正是后端本意**。席内 jsdom 实测：标题×间距×前缀 120 组选错 0、非 BMP 54 组选错 0。原文「稳定落到第一次出现处」把正确行为当缺陷。
真因：DOCX 把表格 Markdown **追加到全部段落之后**（`docx_preprocessor.py:271-276`、`_format_tables:547-563`），DOM 里 `<table>` 按原位穿插（`docx_html_converter.py:59-64`）→ 坐标**重排**而非平移，实测可落到错误表格实例。计划:2116 的 owner-accepted「近似消歧」只承认整体右移，不覆盖重排。**原文修复方向（索引跳过标题）治不了真因**；正解是后端改存「第 N 次出现」序号或前端按 `full_text` 顺序重排 `table_*` 子树。

**③ M5 含一条误报，两处证据错位。**
- 「report 为空可逃出 `_run_tracked`」**FALSE-POSITIVE**：`report_id` FK NO ACTION + unique（`models.py:1604-1606`），cleanup 同事务先删幂等行 → PG 下「行在而 report 不在」不可达，仅关 FK 的 SQLite 可造。
- 用 `integration_idempotency.py:145-160` 作「未持强引用」证据错位——该段正是强引用注册处（`:159`）；裸 `create_task` 只在 resume 旧分支（`extraction_pipeline.py:209/216/220`）。
- 「同微秒」不准：`started_at` 是 `server_default=func.now()`（`models.py:227-229`）＝事务时间戳，同事务必同值；生产每请求一事务一会话，真正风险是「事务开始时间≠插入时间」的跨事务倒序（原文未指出）。
- 异常逃逸本身成立：`:132/:135` 重抛，`_run_tracked` 只有 finally，done callback 只 `set.discard` 不消费 exception。

**④ M6 机制对（旧账本判断错），但对外影响被高估。**
`tasks.py:50-56` 是 prepend，旧 `null` 落在后面，Python `json.loads` 取后值 → 新 report_id 被吃掉。**Phase 1b 账本里「last-wins 仍是新值」的旧判断是错的，本节予以纠正。**
但原文漏查下游守卫：`integration_service.py:192-199` 在 `report_id` 为空时按 AuditSession 主键兜底并照常 `require_report_access` → 端点 #4 仍返回正确 report_id、403/404 不失效，只多一次 PG 查询。且当前所有写入方都不产出 `report_id:null`（`_empty_task` 不含该键，各写入点均 `if report_id` 真值才写）→ **今日不可达，无对外功能/鉴权后果**。另：真实 Lua 测试延后属 `AGENTS.md:953` 债 #6 已记录的 2026-12-14 Owner 裁定（无新增依赖、纯 Python fake），不是本轮新疏漏。

### 9.3 夸大、低估与归因缺口

**夸大（5 处）**：I8「MCP 完全不可用」→ 单工具 `isError`，initialize/ping/tools/list/其余 13 工具正常；I3「任何翻到它的页都抛 ValueError」「永久」→ 中间页静默丢行返 200，且存在过滤与同 `external_key` 重写两条恢复路径（实测 60,782 B → 960 B）；M7「卡住事件循环」→ 毫秒级，且「锁等待」举例与 `NOWAIT` 实现不符（单飞锁在后台任务、不在请求路径）；M9「直接返回基金 A 报告」→ 须限定同白名单/不受限角色，危害是标签错配而非跨基金数据问题；I5 场景一「覆盖正文/旧 selectedIssueId」→ 缺前置条件、跨报告 UUID 不碰撞。

**低估（3 处）**：I6 见 9.2①；I7 的 Redis 故障即刻倒退路径；M3 的「旧正文上定位静默成功」。

**复核席自身的一处高估（控制器亲核推翻）**：前端席称 I1 的 404 冷启动会「显示硬编码假基金名且无任何错误提示」。实测不成立：`AuditWorkbenchView.vue:132-138` 有 `v-if="mockMode"` 的 `role="alert"` 横幅，渲染 `loadError` 文案「当前为离线演示数据（加载失败（HTTP 404）），不代表真实报告内容。」并带「重试加载」按钮；`useAuditWorkbench.ts:253` 的硬编码标题是**离线演示数据**的标题，与横幅语义一致。该席「全仓无错误消费者」指的是 `auditStore.error`，不是 `loadError`，属观察对象错位。故 I1 的错误可见性不构成额外缺陷，修复波不得据此改动演示横幅语义。

**归因缺口（3 处）**：`frontend/src/stores/audit.ts` 本支**零差异**（I1 store 侧属既有代码）；`channel_l_persistence.py` 本支未改（M2）；`routers/reports.py:534-549` 老上传端点零补偿（I4 同类继承模式）。原文只对 M8 的 `client.ts` 披露了既有属性。另：全仓无孤儿文件 GC，是 I4 的放大因素。

**其它事实性偏差**：I1「404 仍可能写入最近报告 ID」不准确（report 级 404 不写入，只是旧值不被清除）；I1「401 catch 不可达」成立但无用户影响（`api/client.ts` 拦截器已全局处理）；M8「导航中止」产生的是 `NavigationFailure` resolve 而非 rejection；§二.5 引用 `highlight.ts:268-340` 不含 TreeWalker 建索引（实在 169-234）；I8 引用 `memory_service.py:181-220` 偏移（实为 178-217）；M7 引用 `mcp_tools.py:211-217` 错位（尺寸检查在 :227-228/:235-236/:71-83/:684-701），且范围漏掉最典型的同步文件 I/O 端点 #13（`integration.py:288-293`）；M4 漏 `engine_ref`/`section_title` 同类。其余引用行号经逐字核对准确。

**内部工作台不受 I3 影响**：前端走内部 `/api/reports/{id}/issues`（`frontend/src/api/report.ts:332` → `routers/issues.py:58`），该路径无字节上限，分析师仍看得到问题。I3 的危害面是外部集成消费者。

**真实数据反证**：`output/danger_issues_43.txt` 43 条真实 danger 问题 description 最长 240 字符 / 528 B，无一接近 I3 门槛（quote 单独 ≥3,965 中文字符即超限）。

### 9.4 Owner 裁定（2026-12-14，本轮修复依据）

1. **修复范围**：1 Critical + 7 Important 全修，外加 7 项低成本 Minor（M2/M3/M4/M5/M6/M7 尺寸单一来源与 413 映射/M8）；**M1 延期**（坐标重排属侵入式，需后端改存出现序号或前端表格重排）；I5 场景一顺手并入 I5 修复。
2. **改动边界**：**授权改本支零差异的既有代码面** —— `frontend/src/stores/audit.ts`（I1 根治）与老上传端点补偿（I4 同类）。
3. **#13 记忆导出契约（I8）**：改为分页对象 + 稳定游标，HTTP/MCP 同步；不采用截断（会破坏 `content_sha256` 原文增量同步契约）。属对外契约变更，Phase 2 消费方需同步。
4. **M9 幂等元数据语义**：保留哈希身份，对外文档写明「元数据以首次建档为准」；不改重放语义、不新增 409。

### 9.5 复核轮诚实登记

- 本轮**未**重跑后端双排除全量门禁、前端全量测试与构建；§七.1 的回执经与磁盘产物核对一致（`pytest-dual-exclusion.txt` 1956/16/2 exit 0、`frontend-test.txt` 43 文件/423 exit 0、`frontend-build.txt` exit 0、`migrations.txt` 三段 exit 0）。
- I6 的 Critical 判定基于源码 + 部署配置的确定性推演，**未做真机冻结复现**；修复波必须补真实 PG 双连接负例（A 持锁未提交、B 删除断言 409 而非阻塞）。
- 各席探针退出码均为 0；M5/M6/M7 席另跑 `tests/test_phase1a_integration_audit.py -k init_task` 3 passed exit 0，M1/M2/M8 席跑 `highlight.quote.spec.ts` 17 passed exit 0，I4/I7/M9 席跑隔离探针 12 passed exit 0（首轮 2 failed 系该席自身断言写错，修正后通过，已如实记录）。
- §五.1/§五.2/§五.4 经控制器亲核**全部成立**：证据文件全文无 `FR-M` 逐项关闭索引；`AGENTS.md:954/955` 债 #7/#8 仍开放（#8 实际已在 Task 7 清零）；`pg-singleflight.txt` 末尾只有 `2 passed` 无 `exit=0` 行。
- 修复波的 RED/GREEN、真实 PG/Redis 负例与最终门禁回执另行登记，不在本节冒充已完成。

---

## 十、复审校准与修复波收口（2026-12-15，控制器实证收尾）

> 不修改 §一–§九原文；本节如实记录核对出的 3 处补充事实校准、各修复波提交序列、§五.1–§五.5 文档偏差关闭映射、最终 HEAD 自动化门禁回执与明确延期项。

### 10.1 对 §九 与 §五.1 的三处事实校准（控制器源码实证）

1. **P1B-I3（补充 §九 `L375` / `L417`）**：§九称 `cap_paginated_payload()`「从尾 pop，中间页静默丢行返 200」。源码实证（`integration_service.py:121-144`）并不存在中间页丢行：在 `idx > 0` 从尾 `kept.pop()` 时会设 `truncated=True` 并把 `next_cursor` 重算回退为 `cursor_for(kept[-1])`，使下一页从该超限条目起读从而命中 `len(kept) <= 1` 抛 `ValueError`；真实缺口是该 `ValueError` 未映射为受控 500 `RESPONSE_TOO_LARGE` 且写路径无入库前拒单（BE-2 `53fdf1b` 已补齐）。同时确认 P1B-I6 还需覆盖 `clear_all_reports_and_issues`（`report_cleanup.py` / `routers/reports.py` 全量清空接口，已于 `3ff5607` 补齐单连接批量租约 `try_acquire_report_leases`）。
2. **P1B-M1（修正 §九 `L402` 的“总有 `d >= 0`”推断）**：`banned_word_service.py` 与 `text_quote_gate.py` 按未压缩空白的 `section.full_text` 建索引，且保留被前端 `_markdown_table_to_html` 剥离的 PDF Markdown 表格字符（`|`、`---`）；而前端 `buildTextIndex` 按渲染 DOM 合并多空白，故可出现 `d < 0`，在 `-d > g/2` 时 `pickQuoteStart` 仍可能命中后置重复句（仍依 Owner 2026-12-14 裁定维持延期）。
3. **§五.1 候选 SHA 映射（修正 §五 `L244`）**：经对 `git show` 与 Task 0 判据逐项核对，`FR-M12` 与 `FR-M13` 实际由 `b0ef175` 关闭（原文漏列），而原文列出的 `0726c3c` 实际关闭的是 `AGENTS.md` 债 #8（前端 `Report.auditVerdict` 类型对齐），并非 FR-M 项；`FR-M9` 经 BE-3 `6c596f4` 进一步完成 `cjson` 重写与真实 Redis 验证。

### 10.2 修复波提交总账（`数字员工`，分支 `feat/fund-report-phase1b-integration-workbench`）

| 修复波 | 提交 SHA | 提交主题 | 覆盖范围与关键结论 |
| --- | --- | --- | --- |
| Wave 0（前端硬 bug） | `4fd1a9f` | `fix: preserve report polling and errors across store resets` | 修复 `resetState()` 后僵尸轮询（正常 + 5s catch）、`superseded()` 在首次 `running` 停摆、`stages:[]` 除零 NaN、`loadContent` 409 / `loadIssues` 失败误清真报告进离线演示、`quote` 全空白提前 `break` |
| BE-1r1 + 租约加固 | `3ff5607` | `fix: harden report leases and atomic pipeline slots` | `clear_all_reports_and_issues` 单连接多租约防池耗尽、原子占位 `_try_acquire_slot`、`BaseException` 下 `invalidate()` 防连接池泄锁、PG 互斥负例全绿（17 passed, 0 skipped） |
| BE-2 Commit 2.1（I3） | `53fdf1b` | `fix: enforce 24 KiB write reject and map list cap overflow to 500` | `external_issue_writer` 写入超限 `payload_too_large` 拒单；`list_reports`/`query_issues` 列表单行超限转 HTTP 500 `RESPONSE_TOO_LARGE` |
| BE-2 Commit 2.2（I4） | `8b2e84c` | `fix: validate upload report_type and clean up files on all upload failures` | `validate_upload_report_type` 落盘前拒非法/超长 `report_type`、`save_upload_file` 半截文件清理、集成与老上传端点全异常回滚删文件（含真实 PG 40 字符超长测试通过） |
| BE-2 Commit 2.3（M4+M7） | `4bdc826` | `fix: bound evidence pack text fields and unify upload size limit and 413 code` | 证据包 `issue`/`rule` 无界自由文本比例裁剪 + 500 兜底；`MAX_UPLOAD_SIZE_MB` 单一配置源与 HTTP/MCP 413 `FILE_TOO_LARGE` 统一 |
| BE-3 Commit 3.1（I7） | `2bc0004` | `fix: persist terminal pipeline failures with monotonic task status and bounded retry` | 新增 Alembic `c7e3b9a1d402`（`audit_session.pipeline_error`/`pipeline_failed_at`）、永久失败终态单调不倒退、Redis 宕机可持久化、租约内有限瞬时重试 |
| BE-3 Commit 3.2（M6） | `6c596f4` | `fix: rewrite task report_id Lua backfill using cjson and verify on real Redis` | 实测 Redis 7.4.9 `cjson` 无 `encode_empty_table_as_object`，改用 `cjson.decode/encode` + `stages:[]` 保形 + `KEEPTTL`，消除 `"report_id": null` 重复键 |
| BE-4（I8） | `db9f8f4` | `fix: paginate confirmed memory export with 24 KiB envelope guard` | `#13` 与 MCP 统一分页 `{items, total, next_cursor, truncated}`、`(updated_at, name)` 复合全序、单条超限返 `MEMORY_ITEM_TOO_LARGE` 不截断原文；并同步修订规格与计划 |
| 收尾证据与债表 | `7aea28c` | `docs: close phase1b review evidence gaps and sync debt table` | 补齐 FR-M 逐项索引、持久 PG 回执与截图图注、同步 `AGENTS.md` 债表（文档仓同步另含本节 §十 与规格/计划修订） |

### 10.3 §五 文档偏差关闭映射表

| 原评审条目 | 状态 | 关闭证据（文件 / 提交 / 回执） |
| --- | --- | --- |
| §五.1 无 FR-M 逐项关闭索引 | **已关闭** | `数字员工/docs/evidence/fund-report-phase1b.md` §11（10 项全量表，含准确 SHA `fa01e77`/`9f018cc`/`e12e82e`/`b0ef175`/`06910a2`/`dc96847` 与 M6 终版 `6c596f4`；注明 `0726c3c` 属债 #8） |
| §五.2 债 #7/#8 未回写 | **已关闭** | `数字员工/AGENTS.md` §13 债 #7（关闭指向证据 §11）、#8（关闭指向 `0726c3c` + `db9f8f4` `npm run build` EXIT=0）；同步新增 #9–#14 延期与误报台账 |
| §五.3 计划内 #13 与规格自相矛盾 | **已关闭** | BE-4（`db9f8f4`）+ 规格 `docs/superpowers/specs/2026-12-13-fund-report-digital-employee-integration-design.md` §3.3 #13 / §4.3 #3 + 计划 Task 1/5/6/9 同步更新（明示 `(updated_at, name)` 排序与 Phase 2 `export-kb-corpus.mjs` 适配需求） |
| §五.4 `pg-singleflight` 缺退出码 & toast 截图不可见未注 | **已关闭** | ① 重跑直取退出码落盘至 `数字员工/docs/evidence/receipts/pg-singleflight-rerun.txt`（`db9f8f4`，`2 passed, 0 skipped, EXIT=0`；严禁篡改 `/tmp` 旧日志）；② 拷贝两张权威 PNG 至 `数字员工/docs/evidence/receipts/screens/` 并在证据 §7 如实标注「toast 3s 自动消失，图中不可见」 |
| §五.5 字面 curl 命令未提 `fund_code` 适配 | **无需整改** | 证据文档 §2 `L93` 已如实披露 HTTP 422 `FUND_REQUIRED` 及最小表单字段适配，保留现状 |
| M9 幂等元数据语义（Owner 裁定 #4） | **已关闭** | 规格 §3.3 #2 与计划 Global Constraints/Task 2 已写明「元数据以首次建档为准；基金白名单校验先于幂等查询」 |
| I3 第 8 项拒单原因（`payload_too_large`） | **已关闭** | 规格 §3.4 / §5 / §6 #2 与计划 Task 0 / Task 6 已补充 `external_issue_writer` 的第 8 项写拒绝原因 `payload_too_large` |

### 10.4 最终自动化门禁回执（`数字员工` 代码最终 HEAD：`db9f8f4`）

| 门禁 | 执行命令 / 目标 | 实测结果与退出码 |
| --- | --- | --- |
| Alembic 往返（`phase1b_acceptance`） | `DATABASE_URL=.../phase1b_acceptance ./.venv/bin/python -m alembic upgrade head` → `downgrade a5c2d8e4f701` → `upgrade head` | **三段 `EXIT=0 / 0 / 0`**（迁移 `c7e3b9a1d402`） |
| 真实 PG 4 组全套（`phase1b_acceptance`） | `TEST_PG_DATABASE_URL=.../phase1b_acceptance ./.venv/bin/python -m pytest tests/test_phase1b_pg_{singleflight,report_lease,upload_validation,pipeline_failure}.py -q` | **`19 passed, 0 skipped, EXIT=0`**（其中 `pg_singleflight` 耐久回执为 `2 passed, 0 skipped, EXIT=0`） |
| 真实 Redis Lua EVAL（`audit-redis` 7.4.9） | `./.venv/bin/python -m pytest tests/test_phase1b_redis_lua_backfill.py -v` | **`1 passed, 0 skipped, EXIT=0`**（`KEYS "audit:task:test-lua-*"` 为空） |
| 后端全量双排除 pytest | `./.venv/bin/python -m pytest -k "not test_reports_router_line_count_reduced and not test_detail_followup_without_marker_falls_through" --tb=short -q` | **`2005 passed, 33 skipped, 2 deselected, EXIT=0`**（33 skipped = 16 基线跳过 + 17 需 `TEST_PG_DATABASE_URL` 的 PG 测试，已由上方真实 PG 门禁 0 skipped 覆盖） |
| 前端单测 | `npx vitest run` | **`46 files / 467 passed, EXIT=0`** |
| 前端构建 | `npm run build`（`vue-tsc -b && vite build`） | **`EXIT=0`**（`built in 438ms`） |
| 环境与卫生恢复 | `docker stop audit-postgres audit-redis`；`git diff --check`；敏感信息扫描 `haw_ak_`/`eyJ...`/数据库口令 | 两容器均 `Exited (0)`；`diff --check` EXIT=0；`receipts/` 扫描 **0 命中** |

### 10.5 本轮明确延期与范围外项

| 项 | 裁定 / 状态 | 依据与说明 |
| --- | --- | --- |
| 真实 Chromium 浏览器重验（`browser-recheck-brief.md`） | **本次范围外 / 延期** | 2026-12-15 用户范围确认：Wave 0 前端修复由 `vitest` 46 文件 / 467 passed + `npm run build` EXIT=0 门禁覆盖，真实浏览器重验延后执行 |
| 独立 worktree 变异反证复验（`reverify-mutation-brief.md`） | **本次范围外 / 延期** | 2026-12-15 用户范围确认：不另开独立变异反证席，延后排期 |
| `P1B-M1` 高亮坐标重排 | **延期** | 2026-12-14 Owner 裁定延期；需后端改存「第 N 次出现」序号或前端重排 `table_*` 索引 |
| `P1B-M7` 上传读取 `async def` 改线程池 | **重构延期** | 2026-12-14 Owner 裁定延期（实测毫秒级）；已完成 `MAX_UPLOAD_SIZE_MB` 单一配置源与 413 `FILE_TOO_LARGE` 统一 |
| `P1B-M9` 幂等重放换元数据报 409 | **不做（保持设计）** | 2026-12-14 Owner 裁定保留哈希身份，契约文档明确首次建档元数据为准 |
| `P1B-M5`「`report` 为空可逃出」子断言 | **误报归档不修** | PG FK `NO ACTION` + `report_cleanup` 删除顺序已封死，于 `AGENTS.md` 记录防止复提 |
| `auditStore.auditError` 结论面板联动展示 | **延期（低危 UX）** | 前端核心轮询与重置竞态已于 `4fd1a9f` 清零 |
| Phase 2 `export-kb-corpus.mjs` 分页适配 | **待 Phase 2 实施** | 需按 #13 响应的 `next_cursor` 翻页抓取并处理 `MEMORY_ITEM_TOO_LARGE` |

---

## 十一、修复波后再评审（2026-12-15，HEAD `7aea28c`）

> 不修改 §一–§十原文。本节记录修复波收口之后的独立再评审：Phase 1b 增量是否达到可合并质量基准。实施方证据与 §十的「已关闭」表都只当声明，结论以当前源码和当场复跑为准。

### 11.1 评审对象与方法

| 项 | 值 |
| --- | --- |
| 实现仓 | `/Users/amonmiao/Downloads/cursor/智能办公平台/数字员工` |
| 分支 | `feat/fund-report-phase1b-integration-workbench` |
| Base | `88277c120375241b7b90dd77a99a78918b002fbf`（Phase 1a 收口点） |
| Head | `7aea28cae8589aabd1d6539e33ce4ea1c11cb2cd` |
| 增量 | `88277c1..HEAD`：30 commits，89 files，+14526 / −602 |
| 日期 | 2026-12-15 |
| 方法 | 后端、前端各一名独立只读评审；控制器复核两处产品级 Important 的当前源码，并在本机无 Redis 时复跑失败测试 |
| 工作树 | 仍只有 4 个知识库 PDF 未暂存删除；未恢复、未暂存、未纳入结论。HEAD 保持 `7aea28c` |

本判决只覆盖 Phase 1b 相对 `88277c1` 的增量。本地 `main`（`dc91df7`）是 HEAD 的祖先，分支比 `main` 超前 86 个提交；`88277c1` 之前的 56 个提交（Phase 1a 及更早堆叠）不在本轮范围内。合入本地 `main` 会把那一段一并带上。

§10.5 已裁定延期的项（`P1B-M1` 坐标重排、`P1B-M7` 上传改线程池、`P1B-M9` 幂等重放不报 409、真实 Chromium 重验、变异反证、`auditStore.auditError` 面板联动、Phase 2 导出脚本）本轮不重新开为缺陷。

### 11.2 总判决

**Ready to merge：With fixes。当前仍不建议直接合并。**

- **Critical：0**（`P1B-I6` 在当前代码中保持关闭）
- **Important：3**（`P1B-I9`、`P1B-I10`、`P1B-I11`；均为本轮新编号。`P1B-I9` 是 `P1B-I7` 修复波引入的回归，`P1B-I7` 的「失败持久化且状态不倒退」本身仍然成立）
- **Minor：5**（`P1B-M10`–`P1B-M14`，合入前不强制）

上一轮合并阻断项的主体已经落地：报告级租约、删除/清空立即 409、24 KiB 写前拒单、上传校验与失败删文件、记忆导出分页、证据包裁剪、Lua `cjson` 回填、上传大小与 413 单一来源、深链回跳、跨节点 `mark` 高亮、Inbox 不抢深链。剩下的是修复波自己留下的两处产品缺陷，以及两道打开报告的竞态守卫没有测试锁住。

### 11.3 先前发现复核

| ID | 本轮结论 | 证据 |
| --- | --- | --- |
| P1B-I6（Critical） | **关闭** | `report_cleanup.py` 单删与 `clear_all` 先 `try` 租约再 `FOR UPDATE NOWAIT`；`integration_idempotency.py` 的 clear-all 使用一条连接。真实 PG 负例本轮未亲跑（见 §11.6） |
| P1B-I2 | **关闭** | `#3`、内部审核、单飞、恢复共用同一把报告租约；`force_rerun` 不绕过。扫描器路径见 `P1B-M10` |
| P1B-I3 | **关闭** | `external_issue_writer.py` 写前按生产包络拒单 `payload_too_large`；列表超限行转为受控 500 `RESPONSE_TOO_LARGE` |
| P1B-I4 | **关闭** | `report_type` 在写盘前校验；集成上传与老上传端点在 flush / 日志 / 提交异常时回滚并删文件 |
| P1B-I7 | **部分关闭** | 持久终态与「failed 不倒退」已落地（`audit_session.pipeline_error` / `pipeline_failed_at`）。Redis 不可用被误判为永久失败，另立 `P1B-I9` |
| P1B-I8 | **关闭** | `#13` 与 MCP 同为 `{items, total, next_cursor, truncated}`，排序键 `(updated_at, name)`。单条超限挡住后续项见 `P1B-M13` |
| P1B-I1 | **原竞态关闭，残留另立 I10** | 迟到加载不再改写当前报告。全局 `auditRunning` 单槽在另一份报告完成时被清掉，见 `P1B-I10` |
| P1B-I5 | **关闭** | 冷启动 Inbox 不覆盖路由深链；反序测试仍在 |
| P1B-M2 / M3 / M4 / M6 / M8 | **关闭** | 通道 L `evidence_quote` 映射为高亮 `quote`；证据包自由文本有终检；Lua 回填使用 `cjson` + `KEEPTTL`；登录回跳会等待导航 |
| P1B-M7 大小与 413 | **关闭** | `MAX_UPLOAD_SIZE_MB` 单一来源；HTTP / MCP 统一 `FILE_TOO_LARGE`。线程池改动仍按 §10.5 延期 |
| P1B-M1 / M9 | **维持延期** | 见 §10.5 |

### 11.4 Important（合入前要修）

#### P1B-I9 · Redis 短暂不可用被写成永久失败，幂等上传不能自愈

- **判定**：CONFIRMED。控制器阅读当前源码，并在本机 6379 拒绝连接时复跑测试。
- **位置**：
  - `backend/app/services/integration_idempotency.py:52-54`（`is_transient_pipeline_error` 只认 `OperationalError`、内置 `TimeoutError`、内置 `ConnectionError`）
  - `backend/app/services/integration_idempotency.py:598-616`（非瞬时异常写入 `pipeline_failed_at` / `pipeline_error`，幂等行 `dispatch_state="done"`）
  - `backend/app/routers/tasks.py:183-205`（`init_task` → `_backfill_report_id` → `get_redis().eval()`，失败向上抛）
  - `backend/app/core/redis_client.py:60-63`（首次连接失败包装为 `RuntimeError("无法连接 Redis…")`）
  - `backend/app/services/audit_pipeline.py:357`（流水线入口第一步即 `init_task`）
- **事实**：本机 redis-py 8.0.1 的 `redis.exceptions.ConnectionError` 与 `TimeoutError` 继承 `redis.exceptions.RedisError`，不继承内置 `ConnectionError` / `TimeoutError`。因此无论是首次连接的 `RuntimeError`，还是已建连之后 `eval` 抛出的 redis-py 连接/超时异常，都会走出瞬时重试，进入永久失败。同一个幂等 key 的重放看到 `done`，不会再跑。
- **复跑**（控制器，2026-12-15，Postgres 与 Redis 均未启动）：

```bash
cd backend
.venv/bin/python -m pytest \
  tests/test_phase1b_pipeline_failure.py::test_audit_permanent_failure_persists_terminal_state_and_marks_done \
  -q --tb=line
```

结果 **FAILED**（0.41s）。`tests/test_phase1b_pipeline_failure.py:109` 期望 `pipeline_error` 含 `bad rule snapshot`，实际落库为 `无法连接 Redis(localhost:6379/0): Error 61 connecting to localhost:6379. Connection refused.…`。`isolated_env` 只替换了 `tasks._load` / `_save`，没有替换 `get_redis` / `eval`。开发机 Redis 可用时这条测试是绿的，盖住 `P1B-I9`。§10.4 的「2005 passed」是在 Redis 已启动的环境中取得的，与本条不冲突，也不能证明 Redis 抖动被当成瞬时错误。

- **为什么挡合并**：计划要求瞬时失败在租约内有限重投，永久失败才写终态。一次 Redis 抖动会把当时的幂等上传停在失败终态，调用方重放不能自愈。这是 `2bc0004`（I7）与 `6c596f4`（M6，`init_task` 改为先 `eval`）叠在一起的回归。
- **修法**：把 `redis.exceptions.RedisError` 和 `get_redis()` 包装出的 `RuntimeError` 归入瞬时错误，或让流水线里的进度写入变成 best-effort，Redis 不决定流水线成败。`isolated_env` 必须替换 `get_redis`，并增加「`get_redis` 抛错时幂等行仍为 `pending`，或在重试预算内成功」的负例。

#### P1B-I10 · 一份报告审核结束会清掉另一份仍在审核的进行中状态

- **判定**：CONFIRMED（控制器按当前控制流核对）。前端评审在临时副本里用探针复现后已删除副本，仓库内没有留下该探针。
- **位置**：
  - `frontend/src/stores/audit.ts:249-280`：终态写完后，`superseded()` 只比较「画面上的活动报告」。通过后 `completed` 分支无条件 `auditRunning.value = false`，不核对 `auditReportId === reportId`。`startAudit`（`:215-235`）不递增 `pollGeneration`，两份报告的轮询可以同时活着。
  - `frontend/src/views/audit-workbench/useAuditWorkbench.ts:515-521`：按钮禁用条件是全局 `auditRunning` 且 `auditReportId === 当前报告`。
  - `frontend/src/views/audit-workbench/useAuditWorkbench.ts:527-533`：比对 / 当期 / 跨期只在 `auditRunning` 从 true 落到 false 时刷新。
- **复现路径**：报告 A 开始审核 → 切到报告 B 并开始审核 → 切回 A 等 A 结束。A 的完成把全局 `auditRunning` 清掉，B 的按钮重新可点。那一次 true→false 沿边被 A 的勾稽刷新用掉；B 稍后结束时，如果用户已经不在会触发另一次沿边的路径上，B 的比对 / 当期 / 跨期页签不刷新。
- **为什么挡合并**：工作台会把仍在审核的报告显示成可以再次点击，并可能留下过期的勾稽结果。后端租约可以把第二次触发挡成 409，但页签结果不会因此更新。
- **修法**：只有 `auditReportId === reportId` 时才清 `auditRunning`；勾稽页签按每份报告自己的终态刷新，不依赖这一次全局沿边。补一条「A、B 同时在审，A 先完成」的反序测试。

#### P1B-I11 · 打开报告的两道竞态守卫没有测试锁住

- **判定**：产品代码上的守卫存在（控制器核对 `useAuditWorkbench.ts:572` 与 `:579`）。「删掉守卫后现有测试仍绿」来自前端评审在临时副本中的删除实验（相关测试 97 个仍通过）；控制器没有重复这次删除。
- **位置**：`frontend/src/views/audit-workbench/useAuditWorkbench.ts:572`（`loadFromBackend` 之后）与 `:579`（`catch` 内）。两处都是 `if (openSeq !== reportOpenSeq) return`。
- **为什么挡合并**：这是 `P1B-I1` 修复后「迟到打开不得改写当前报告、不得把新报告标成离线演示」的门。现有 `useAuditWorkbench.reportRace.spec.ts` 删掉其中任意一行仍然全绿，守卫可以在以后的改动里无声消失。
- **修法**：把两条反序用例补进 `useAuditWorkbench.reportRace.spec.ts`。产品代码不用改。

### 11.5 Minor（合入前不强制）

下列五项来自后端独立评审的阅读结论。控制器未逐行复跑，不升格。

| ID | 事项 | 位置（评审标注） |
| --- | --- | --- |
| P1B-M10 | 扫描器 `asyncio.create_task(run_extraction_pipeline)` 不拿报告租约，提取期间 `#3` 或删除仍可能与之并发 | `scanner.py:647-652`、`scan_tasks.py:267-272` |
| P1B-M11 | `clear_all` 按报告数持有 advisory 锁，报告上千时可能打满 PG 锁表 | `report_cleanup.py:274-281`、`integration_idempotency.py:276-293` |
| P1B-M12 | `#4` 把 `str(exc)` 截断到 4000 字后回给调用方，可带出 Redis 地址或 SQL 片段 | `integration_idempotency.py:56-59`、`:605`；`integration_service.py:240`、`:269` |
| P1B-M13 | 记忆导出遇到单条超限即停，游标越不过这条，后面的记忆拉不下来；每一页都会同步重读全部 confirmed 文件 | `integration_service.py:1610`、`:1642-1650` |
| P1B-M14 | 内部重审把持有中的租约交给 Starlette `BackgroundTasks`；任务若未执行，租约和连接会留到进程重启 | `reports.py:628-634` |

后端评审还记下、本轮同样不升格的观察：请求路径用 `Semaphore.locked()` 快速失败时，排队中的单飞会让 `#3` 和无 key 上传持续得到未写入规格的 `REPORT_BUSY`；标准模式 LLM 复核失败时 `#4` 可能先 `failed` 再 `completed`；审核阶段的瞬时重试会因为状态已回到 `待审核` 而升级成完整重新提取；单飞锁事务在整段流水线期间保持打开。这些留到后续清理，不改变 §11.2 的判决。

### 11.6 本轮未执行项

- 真实 Postgres 跨连接租约测试（`test_phase1b_pg_*.py`）本轮跳过。无 Docker、未设置 `TEST_PG_DATABASE_URL`。`P1B-I6` 的关闭结论来自源码与既有测试写法，不是本轮亲跑。
- 未重跑后端双排除全量、前端全量 `vitest`、`npm run build`。`7aea28c` 相对 §10.4 的代码 HEAD `db9f8f4` 是证据与债表文档提交；全量门禁数字仍以 §10.4 为准，不能用来否定 `P1B-I9` 的本机复跑。
- 真实浏览器重验维持 §10.5 延期。
- 前端评审的轮询探针和守卫删除实验都在临时副本中完成，副本已删除，未进入实现仓工作树。

### 11.7 合入条件

修完 `P1B-I9`、`P1B-I10`、`P1B-I11`，并让下面两条变绿之后，Phase 1b 相对 `88277c1` 的增量可以合入：

1. `test_phase1b_pipeline_failure.py` 在无 Redis 的环境下通过，且有一条 Redis 不可用时幂等行不被标成永久 `done` 的负例。
2. 跨报告轮询测试覆盖「A、B 同时在审，A 先完成」：B 的按钮保持不可重复触发，B 的勾稽页签在 B 自己完成时刷新。

`P1B-M10`–`P1B-M14` 与 §11.5 其余观察不作为本次合入条件。合入提交不得带上工作区里那 4 个未暂存的知识库 PDF 删除。

---

## 十二、§十一独立复核、严重度再校准与修复闭环（2026-12-15）

> 本节不修改 §十一原文。复核以 `7aea28c` 为评审基线，采用后端/前端两个独立只读席、控制器定向复现、先红后绿修复、隔离变异与真实 Chromium 验收。修复目前保留在实现仓工作树，**尚未提交、推送或合并**。

### 12.1 校准后判决

- **原 `7aea28c`：不能直接合并。** §十一列出的 I9/I10/I11 均成立，但另有两项被低估，且 I9 的提交归因和 I10 的处方需要修正。
- **校准计数：Critical 0 / Important 5 / Minor 5。** Important 为 I9、I10、I11、I12、I13；其中 I11 是承重竞态守卫的测试门禁，不是第三个前端产品缺陷。Minor 为 M11–M15。
- **包含本节全部修复的当前工作树：§十一合入条件及新增两项均已关闭，可以进入提交后的合并前复核。** 这不等于旧 HEAD 已修复，也不代替后续提交/PR 审查。

新增编号：

| 新编号 | 校准 | 依据 |
| --- | --- | --- |
| **P1B-I12**（原 M10） | **Minor → Important** | 自动扫描与扫描日志重试都直接 `create_task(run_extraction_pipeline)`，绕过本支统一的报告租约；扫描器启用时，#3/删除的互斥门禁存在实际绕行入口。 |
| **P1B-I13**（原 §11.5 未编号观察②） | **观察 → Important** | 通道 L 软失败经 `extra={"status":"failed"}` 写顶层任务 `failed`，成功收尾又写 `completed`；外部 #4 轮询可把瞬时中间态误当永久终态。 |
| **P1B-M15**（原 §11.5 观察③） | **登记 Minor** | 审核阶段瞬时重试会按回滚后的“待审核”重算 `audit_only=False`，可能升级为完整重新提取；不阻断本轮，但不默默丢弃。 |

其余 Minor 校准：M11 的“上千即打满”和 M14 的“必留到重启”都缺阈值/现场证据，措辞过强但机制可保留；M12/M13 维持 Minor。观察①是持续饱和时的背压表现，观察④是有槽位上限的单飞设计，均不立为必须修的缺陷。

### 12.2 对 §十一承重结论的修正

1. **I9 确认，但归因不是 `2bc0004 + 6c596f4` 共同引入。** `init_task` 的 Lua `eval` 来自 `9f018cc`，该提交位于 `88277c1` 之后、`2bc0004` 之前；`6c596f4` 只重写 Lua 为 `cjson`。真正让 Redis 异常退出重试后写成永久 `done` 的是 `2bc0004` 的失败分类与终态逻辑。
2. **I9 的测试暴露比文中单次展示更宽。** 控制器在无 Redis 时复跑整个 `test_phase1b_pipeline_failure.py`，原代码为 **3 failed / 2 passed**；文中展示的 1 条失败属实，但不是整个文件的失败总数。修复后同一文件在无 Redis 环境 **7 passed**。
3. **I10 确认，但“仅校验 `auditReportId === reportId`”不完整。** 两条轮询链可同时存活；若后启动的 B 先完成，所有权校验仍会清掉 A 所需的全局 running。修复改为**按报告记录在审状态**，并以当前报告自己的 `auditOutcomes` 完成事件刷新勾稽，覆盖 A 先完成与 B 先完成两种顺序。
4. **I11 确认并保留为合并门禁。** 新补迟到成功/失败两条行为测试；在 `7aea28c` 隔离工作树分别删除两道守卫，两次都精确转红（成功守卫：当前身份被改回 `r2`；失败守卫：`workbenchReportId` 被清为 `null`），证明不是空覆盖。

### 12.3 已实施修复

| 项 | 修复内容 | 关键回归 |
| --- | --- | --- |
| I9 | 仅把 redis-py 连接/超时及其 `RuntimeError.__cause__` 包装识别为瞬时 Redis 故障；重试耗尽保留幂等行 `pending`，不写持久失败/`done`，同 key 后续可恢复。**不泛化所有 RuntimeError，也不把 Redis ResponseError 当瞬时错误**；既有数据库瞬时错误耗尽后永久失败的契约不变。测试 fixture 隔离真实 Redis eval。 | 新增异常分类与“耗尽→pending→重放成功”负例；无 Redis 全文件 7 passed。 |
| I10 | `auditRunningByReport` 按报告登记/清除在审态；工作台按钮读当前报告自己的状态；勾稽刷新监听当前报告自身 completed outcome，不再依赖全局 true→false 沿边。 | A/B 双链 A 先完成的行为测试 + B 先完成的 store 反序测试；既有切回/失败/重置测试保持绿。 |
| I11 | 产品守卫不变，补“旧打开在新报告就绪后成功/失败”两条测试，覆盖身份、最近报告键、mockMode/loadError。 | 两道独立删除变异均按预期失败。 |
| I12 | 自动扫描与扫描日志重试统一经 `spawn_report_pipeline`，取得槽位与报告租约后才执行，并沿用强引用与异常消费。 | 两个入口在租约被持有时均不得进入 runner，释放后正常执行；两例先红后绿。 |
| I13 | 通道 L 软失败改写 `extra.subtask_llm.status="failed"`，不再覆盖顶层任务状态。 | 状态历史断言无 `failed`，最终 `completed`，同时保留 L 子任务失败信号与原有数值问题入库语义。 |

### 12.4 最终验证回执（当前未提交工作树）

| 门禁 | 结果 |
| --- | --- |
| 后端全量双排除 | **2009 passed / 33 skipped / 2 deselected，EXIT=0**。首次运行因扫描器等价导入简写触发 1 条静态架构测试失败，恢复原导入约定后完整重跑取得本结果。 |
| 真实 PG（专用 `phase1b_acceptance`） | `test_phase1b_pg_{singleflight,report_lease,upload_validation,pipeline_failure}.py`：**19 passed / 0 skipped，EXIT=0**。 |
| 真实 Redis Lua | **1 passed / 0 skipped，EXIT=0**。 |
| 无 Redis 失败态文件 | **7 passed，EXIT=0**（容器保持停止）。 |
| 后端相关回归 | 流水线失败态、租约、C/L 闸门、Phase 1a 集成、恢复与提取：**64 passed，EXIT=0**。 |
| 前端全量 | **46 files / 471 passed，EXIT=0**；`npm run build`（含 `vue-tsc -b`）**EXIT=0**。 |
| 前端竞态定向 | store + reportRace + scope + resume + inbox：**72 passed，EXIT=0**。 |
| 真实 Chromium | 使用真实 Vue 页面与可控 API 响应，在同一 SPA 会话执行 A/B 同时审核、A 先完成：B 按钮保持 disabled；B 完成后按钮恢复，并实际重新请求 `reconciliation-matrix`、`ufa-reconciliations?scope=current`、`scope=cross`。最终场景 console 0 error。 |

卫生与边界：真实 Chromium 是 **REAL-UI / MOCK-API**，不是带真实后端、文件与 LLM 的全链路 E2E；§10.5 的既有延期裁定不被本节冒称完成。`git diff --check` EXIT=0；4 个既有知识库 PDF 删除未恢复、未暂存、未纳入修复；`audit-postgres` / `audit-redis` 已恢复 `Exited (0)`。

### 12.5 仍未修的 Minor（不作为本轮合并阻断）

- **M11**：批量清空按报告持锁的容量上界缺量化与分批策略。
- **M12**：永久失败原文可能带 SQL/Redis 内部细节，需对外错误收敛专项。
- **M13**：单条超限记忆会挡住后续游标，且每页重读 confirmed 文件。
- **M14**：响应发送失败/取消时，后台任务未执行可能延后租约释放。
- **M15**：审核阶段瞬时重试可能升级成完整提取。

以上均保留后续排期，不改写为“已关闭”；I9/I10/I11/I12/I13 已在当前工作树关闭。

---

## 十三、相对本地 `main` 的合并质量评审（2026-12-16，HEAD `fc0a2c0`）

> 不修改 §一–§十二原文。本节记录对当前分支头的合并质量评审。§十 / 实现仓证据里的全量门禁停在 `db9f8f4`；§十二的修复当时还在工作树。那些修复后来进入提交历史，其后又有代码提交。本节以 `fc0a2c0` 源码为准。

### 13.1 评审对象与方法

| 项 | 值 |
| --- | --- |
| 实现仓 | `/Users/amonmiao/Downloads/cursor/智能办公平台/数字员工` |
| 文档仓 | 本文件 |
| 分支 | `feat/fund-report-phase1b-integration-workbench` |
| Base | `dc91df72672116e28ad1fc0622ea965439163134`（本地 `main`，是 HEAD 的祖先，合并为快进） |
| Head | `fc0a2c0afa7207d360a3bf687554d26cb1111143` |
| 相对 `main` | 92 commits；257 files；+40009 / −1923 |
| 证据门禁之后、本轮深读的增量 | `db9f8f4..HEAD`：38 files；+1747 / −220 |
| 日期 | 2026-12-16 |
| 方法 | 一名只读评审阅读 `db9f8f4..HEAD` 与集成 / 工作台承重文件；控制器对照当前源码复核三处 Important，并校正 I15 与 `main` 既有恢复语义的关系。未跑 pytest / vitest |
| 工作树 | 仍只有 4 个知识库 PDF 未暂存删除；未恢复、未暂存、未纳入结论 |

`db9f8f4` 之后的 6 个代码提交（证据 §12 与 §10.4 的全量门禁都没有覆盖它们）：

1. `376e298` `fix: close phase1b review findings I9-I13`（§十二修复落成提交）
2. `1d87412` `fix(frontend): prevent admin cold-load redirect loop and handle base64url jwt`
3. `4ec8089` `fix(integration): enforce 24 KiB budget on external issue write results`
4. `63e88bd` `fix(pipeline): unify early-return failure persistence and degrade redis progress writes`
5. `4ac8a6a` `fix(integration): harden idempotency lifecycle, wire budgets, mcp errors, and task store`
6. `fc0a2c0` `fix(workbench): isolate per-report audit progress and harden polling lifecycle`

本轮深读优先这 6 个提交，以及当前 HEAD 上的集成鉴权、幂等、外部回写、流水线失败、工作台轮询与三条 Alembic 迁移。没有对 257 个文件逐行重读。§10.5 已裁定延期的项（`P1B-M1`、`P1B-M7`、`P1B-M9`、真实 Chromium 重验、变异反证、`auditError` 面板、Phase 2 记忆导出消费方）本轮不重开。

### 13.2 总判决

**Ready to merge：With fixes。当前不建议直接合并。**

- **Critical：0**
- **Important：3**（`P1B-I14`、`P1B-I15`、`P1B-I16`；均为 CONFIRMED）
- **Minor：3**（`P1B-M16`–`P1B-M18`，合入前不强制）

鉴权、幂等身份、引用门禁、24 KiB 包络、按报告隔离的轮询、登录回跳和迁移 downgrade 与契约一致。挡合并的是证据门禁之后那几笔提交留下的三处产品缺口：工作台在 Redis 降级后看不见已经落库的审核结果；永久失败会被启动恢复再次送进流水线；幂等重连丢掉长事务保护后，成功结果仍可能在 Redis 里被写成失败。实现仓 `docs/evidence/fund-report-phase1b.md` §12 仍把全量门禁写成 `db9f8f4`，不能为 `fc0a2c0` 背书。证据过期是合入条件，不另立产品缺陷编号。

### 13.3 先前发现在 `fc0a2c0` 的状态

本轮没有重跑 §十二的无 Redis 负例、A/B 轮询测试和守卫删除变异。下表只记录在当前源码里还能看见的事实。

| ID | 本轮所见 | 后续 |
| --- | --- | --- |
| P1B-I9 | Redis 连接/超时已归入瞬时错误；流水线进度写入改为 best-effort，不再用 Redis 成败决定审核是否落库 | 工作台看不见这次降级后的落库结果，另立 `P1B-I14` |
| P1B-I10 | `auditRunningByReport` / `auditProgressByReport` 仍按报告隔离 | Redis 返回 `pending` 时轮询不结束，另立 `P1B-I14` |
| P1B-I11 | `useAuditWorkbench.reportRace.spec.ts` 在 `db9f8f4` 之后有增补 | 本轮未做删除变异，不把 I11 重新写成已复验 |
| P1B-I12 | 扫描入库与扫描日志重试已走 `spawn_report_pipeline` | 重试日志 `sorted` 覆盖 `skipped`，另立 `P1B-M16` |
| P1B-I13 | 通道 L 软失败仍写 `extra.subtask_llm`；`status` 在受保护字段内 | 本轮未重跑该测试 |
| §10.5 延期项 | 债表与代码仍一致 | 维持延期 |

### 13.4 Important（合入前要修）

#### P1B-I14 · Redis 降级后，工作台看不见已经落库的审核结果

- **判定**：CONFIRMED。控制器阅读当前 `reports.py`、`tasks.py`、`audit_pipeline.py`、`integration_service.py`、`audit.ts`、`api/report.ts`。
- **位置**：
  - `backend/app/routers/reports.py:611`、`:630`（工作台触发审核使用随机 `task_id`，`AuditSession.id` 是另一个值；集成 `#3` 把 `task_id` 绑在会话 id 上）
  - `frontend/src/api/report.ts:452-454`（轮询 `GET /tasks/{taskId}/progress`）
  - `backend/app/routers/tasks.py:82-87`、`:113-128`（Redis 无键或读取失败时返回 `status: "pending"`）
  - `backend/app/routers/tasks.py:248`（`update_task_progress` 在读失败时当成没有任务，再用 `SET` 写一份新的 running 文档）
  - `backend/app/services/audit_pipeline.py:1034-1040`、`:1051-1056`（数据库已提交 `待复核` / `completed_at` 或已记下失败之后，吞掉 `complete_task` / `fail_task` 的 Redis 错误）
  - `backend/app/services/integration_service.py:262-272`（集成状态接口用 `completed_at` 盖过过期 Redis 快照；工作台不走这条路径）
  - `frontend/src/stores/audit.ts:233`、`:293-296`、`:353`（该报告已在审则不再触发；`pending` 不是终态，每 3 秒继续轮询。连续错误上限只对抛出的 HTTP 错误生效）
- **事实**：`63e88bd` 让 Redis 进度写入失败不再打断审核，数据库结果可以落上。工作台仍只认 Redis。键缺失或读失败时接口回 200 `pending`，前端把它当成还在跑。当前会话里这份报告一直显示进行中，并且不能再次触发。刷新会清掉 Pinia 标记，已入库的问题还在。读失败、写成功时，`:248` 还会盖掉还活着的进度，甚至把已完成状态写成 running。`init_task` 在「键存在但紧接着的读失败」时已经避免覆盖，进度更新没有。
- **为什么挡合并**：这次降级的目的是 Redis 故障不卡住审核。工作台是人看进度的那条路，降级之后它会停在「进行中」。
- **修法**：工作台 `task_id` 与集成触发一样，绑定 `AuditSession.id`。`/tasks/{id}/progress` 在 Redis 缺失时走与集成状态相同的数据库降级。Redis 读失败时不要再建空文档覆盖原键。补一条测试：真实审核路径上 `complete_task` 抛错，进度接口仍能从 `AuditSession.completed_at` 得到 `completed`。

#### P1B-I15 · 永久失败会被启动恢复再次送进流水线

- **判定**：CONFIRMED。控制器阅读 `resume_interrupted_pipelines`、两处状态回滚，以及 `main` 上的同名函数。
- **位置**：
  - `backend/app/services/extraction_pipeline.py:214`（恢复集合是「待提取 / 待审核 / 审核中」）
  - `backend/app/services/extraction_pipeline.py:258-265`（没有幂等归属时，这两个状态重新跑完整提取）
  - `backend/app/services/audit_pipeline.py:334-341`（审核失败把「审核中」改回「待审核」）
  - `backend/app/services/extraction_pipeline.py:491-494`（提取失败把「待提取 / 审核中」改回「待提取」）
  - 同一次失败会写 `pipeline_failed_at`（`integration_idempotency.record_session_pipeline_failure`）。恢复逻辑不读这个字段。
- **与 `main` 的关系**：`main` 的 `resume_interrupted_pipelines` 已经会在启动时重跑全部「待提取 / 待审核」。那是既有设计，文档写明提取未完成的报告要重投。本支把永久失败写回这两个状态，于是缺文件这类失败和「还在等提取」落在同一桶里。`63e88bd` 把原先提前 `return` 的失败也收进这条回滚，范围比只处理未捕获异常更大。扫描入库和手工触发没有幂等行，都会走进 `:258`。租约内的有限重试管不到进程重启这条路。
- **为什么挡合并**：`pipeline_failed_at` 是本支用来记住永久失败的字段。每次部署都会把这些报告再跑一遍，失败终态留不住。
- **修法**：最新会话已经有 `pipeline_failed_at` 的报告不要恢复。只恢复仍然在进行中、还没有失败终态的行。不要因此删掉 `main` 上对尚未失败的「待提取 / 待审核」的重投。补一条测试：`resume_interrupted_pipelines` 不碰已写 `pipeline_failed_at` 的会话。

#### P1B-I16 · 幂等重连丢掉长事务保护，成功之后仍可能把 Redis 写成失败

- **判定**：CONFIRMED（源码路径成立）。触发还要服务器把 `idle_in_transaction_session_timeout` 配成非零；PostgreSQL 默认是 0。
- **位置**：
  - `backend/app/services/integration_idempotency.py:559-561`（首次领取执行 `SET LOCAL idle_in_transaction_session_timeout = 0`，因为行锁要持有整段流水线）
  - `backend/app/services/integration_idempotency.py:630-636`（重试刷新遇到连接失效后新建会话并再次 `FOR UPDATE`，没有重新设置该超时）
  - `backend/app/services/integration_idempotency.py:706-713`（流水线返回后在原锁会话上 `commit`）
  - `backend/app/services/integration_idempotency.py:715-718`（该 `OperationalError` 向上抛）
  - `backend/app/services/integration_idempotency.py:741-742`、`:416-451`（调度器把异常交给 `_consume_pipeline_exception`，再 `fail_task`）
- **事实**：流水线用自己的会话提交。锁会话若在重连后被空闲超时中止，审核仍可能已经写成「待复核」和 `completed_at`。随后的 `lock_db.commit()` 失败会把 Redis 写成失败。`record_session_pipeline_failure` 在 `completed_at` 已有值时不会覆盖数据库终态。集成接口仍显示完成，工作台轮询 Redis 显示失败。这条重连是 `4ac8a6a` 新加的；首次领取上的 `SET LOCAL` 没有跟着走到新会话。
- **为什么挡合并**：同一函数刚加上的保护，在它自己的重连路径上失效，并且会把一次已成功的审核在工作台里显示成失败。
- **修法**：新会话上重新禁用该超时。会话已经有 `completed_at` 时不要 `fail_task`，用一笔新事务把幂等行标成 `done`。

### 13.5 Minor（合入前不强制）

| ID | 事项 | 位置 |
| --- | --- | --- |
| P1B-M16 | 扫描日志重试在 `spawn_scanned_pipeline` 返回后立刻把原记录写成 `sorted` 并提交。租约忙时后台任务会写 `skipped`，这次提交可能把它盖回去。接口响应仍然是「正在处理」 | `backend/app/routers/scan_tasks.py:266-273` |
| P1B-M17 | `_try_acquire_slot` 直接改 `Semaphore._value`。当前调用都在同一个事件循环上。以后若有同步端点在线程池里调用，三个流水线槽位会被超卖 | `backend/app/services/integration_idempotency.py:318-324` |
| P1B-M18 | 章节构建抛出的所有 `ValueError` 都映射成 `RESPONSE_TOO_LARGE`。今天这些函数只在单页超限时抛这个异常。以后的校验错误也会被报成体积失败 | `backend/app/services/integration_service.py:1163-1167` |

§12.5 的 M11–M15 本轮未重审，维持不挡合并。

### 13.6 本轮未执行项

- 未重跑后端双排除全量、前端 `vitest`、`npm run build`、真实 PG 四组、真实 Redis Lua、无 Redis 失败态文件。实现仓证据 §12 与本文 §10.4 的 `EXIT=0` 停在 `db9f8f4`（证据正文 `:196`、`:209` 仍称该 SHA 为最终门禁 HEAD）。`376e298` 至 `fc0a2c0` 不在那张表里。
- 未重做 §十二的真实 Chromium A/B 场景，也未重做 I11 的删除变异。
- 未把 257 个文件的 `main...HEAD` 差异逐行读完。92 个提交里，Phase 1b 之前的堆叠（分诊、勾稽、Inbox 等）随快进一并进入 `main`；本轮没有把那些历史提交重新开成缺陷。
- 4 个知识库 PDF 删除仍只在工作树，不在 `fc0a2c0` 里。

### 13.7 合入条件

修完 `P1B-I14`、`P1B-I15`、`P1B-I16` 之后，在新的 HEAD 上重跑后端双排除门禁和前端 `vitest`，并把实现仓 `docs/evidence/fund-report-phase1b.md` §12 的最终代码 HEAD 改成该 SHA。三条都要有能失败的测试：Redis `complete_task` 失败时工作台进度接口仍为 `completed`；启动恢复跳过已有 `pipeline_failed_at` 的会话；幂等重连后的锁会话重新禁用 idle-in-transaction 超时，且已完成会话不再 `fail_task`。

`P1B-M16`–`P1B-M18` 与 §12.5 的 Minor 不作为本次合入条件。合入提交不得带上工作区里那 4 个未暂存的知识库 PDF 删除。

---

## 十四、合并质量终审（2026-12-16，代码 HEAD `bea938b`）

> 不修改 §一–§十三原文。本节记录对 §13.7 合入条件的逐项独立验证：两名独立只读席深读修复波（产品+测试同席），控制器亲跑全量门禁、真实 PG/Redis 专项与定向变异反证，并对承重守卫亲读源码校准。**判决：可合并（Ready to merge: Yes），0 Critical / 0 Important / 7 Minor（均不挡合并）。** 合并方式待 Owner 拍板；本节不构成 push/PR/merge 授权。

### 14.1 评审对象与方法

| 项 | 值 |
| --- | --- |
| 实现仓 | `/Users/amonmiao/Downloads/cursor/智能办公平台/数字员工` |
| 分支 | `feat/fund-report-phase1b-integration-workbench` |
| 受测代码 HEAD | `bea938b`（`fix: close phase1b review findings I14-I16`）；评审时仓库 HEAD `4865463` = `bea938b` + 仅证据文档同步 |
| 本轮深读增量 | `fc0a2c0..bea938b`：7 文件，+721 / −55（全部后端；两个测试文件 +457/−0 纯新增，既有测试零删行） |
| 方法 | 席 A（I14 面：tasks.py / reports.py / audit_pipeline.py + test_phase1b_tasks.py）、席 B（I15+I16 面：extraction_pipeline.py / integration_idempotency.py + test_phase1b_pipeline_failure.py），各 ≤700 词、只读、禁跑测试；控制器亲跑门禁与 7 组定向变异（隔离 worktree），亲读三处承重守卫源码校准 |
| 工作树 | 仍只有 4 个知识库 PDF 未暂存删除；未还原、未暂存、未纳入结论 |
| 回执 | 实现仓 `docs/evidence/receipts/merge-review-2026-12-16.txt`（提交 `0b1f5cb`，仅文档）；原始日志 `/tmp/p1b-merge-1216-*.log`、`/tmp/p1b-mut*.log`（易失，摘要已落耐久回执） |

### 14.2 §13.7 合入条件逐项关闭

| 条件 | 状态 | 证据 |
| --- | --- | --- |
| I14 修复 + 可失败测试 | **关闭** | 席 A 逐条核对：`reports.py:617-643` task_id 绑定 `AuditSession.id`；`tasks.py:187-209` Redis 缺失走 DB 降级（与集成 `integration_service.py:300-330` 同语义）；`:166-185` Redis 命中按 `completed_at`/失败字段校准滞留 running；`:101-132` 读失败写路径抛错不覆盖原键；`:160-164` 鉴权收紧（跨基金 403，`fc0a2c0` 全无检查）。测试 `test_phase1b_tasks.py:143/241/313`。变异 M1 删 DB 降级 → 2 条精确转红 |
| I15 修复 + 可失败测试 | **关闭** | 席 B：`extraction_pipeline.py:224-246` 按 `latest_session_ordering` 取每报告最新会话，`:263-272` 任一失败字段非空即跳过；多会话「旧失败+新活跃」不阻断（测试 d）；main 对未失败待提取/待审核的重投保留（对照 `dc91df7` 语义一致）。变异 M2 删跳过守卫 → resume 测试精确转红 |
| I16 修复 + 可失败测试 | **关闭** | 席 B：`integration_idempotency.py:707` 重连新会话在 FOR UPDATE NOWAIT 前重设 `idle_in_transaction_session_timeout=0`；`:763-783` `completed_at` 守卫先于 `fail_task`，已完成会话标 done 不写失败；`:785-800` 锁会话收口失败转新事务；`:807-815` BaseException 回滚+close+release 无锁泄漏。变异 M3 删重连重设 → 超时测试转红；M4b 删 `_consume:500` 守卫 → completed_session_never 测试转红 |
| 新 HEAD 重跑后端双排除 + 前端 vitest | **关闭** | 控制器亲跑：后端 `2029 passed / 33 skipped / 2 deselected, EXIT=0`（容器运行态，350.40s，21:48:19）；前端 `46 files / 484 passed, EXIT=0` + `npm run build EXIT=0`（21:26:50）。见 §14.3 |
| 证据 §12 最终代码 HEAD 回写 | **关闭** | `4865463` 已将 §12 抬头与门禁表改为 `bea938b`，并如实披露 PG/Redis 专项当时未重跑；本轮控制器已补跑（§14.3 第 4/5 行），缺口闭合 |

### 14.3 控制器门禁回执（亲跑，直取 `$?`）

| 门禁 | 条件 | 结果 |
| --- | --- | --- |
| 后端全量双排除 | 容器运行态（既定协议口径） | **EXIT=0，2029 / 33 / 2**（350.40s）——与证据 §12.2 声称完全一致 |
| 后端全量双排除 | 容器停止态（更强条件） | EXIT=1，5 failed + 7 errors / 2016 passed / 34 skipped。**12 条失败全部为 PG/Redis connection refused**（`test_recon_pass_rate_improvement` 8 条、`test_ufa_rules_manager` 3 条、`test_robot_issue_triage_sse` 1 条） |
| 上述 12 条的归因 | base `88277c1` 隔离 worktree、容器停止、同 venv | **失败集合完全一致**（5 failed / 15 passed / 7 errors）；且 `git log 88277c1..HEAD -- rules_manager.py/三个测试文件/robot.py` 为空（本支零差异）⇒ **既有环境依赖型测试，非本支回归**。登记为观察 O1（§14.5） |
| 真实 PG 4 组 | 仅 `phase1b_acceptance`，容器运行 | **EXIT=0，19 passed / 0 skipped**（3.95s）——闭合证据「bea938b 未重跑」缺口 |
| 真实 Redis Lua | `audit-redis` 7.4.9，scratch key | **EXIT=0，1 passed**；跑后 `audit:task:test-lua-*` scan 为空 |
| Alembic | `phase1b_acceptance` | current = `c7e3b9a1d402 (head)`；`bea938b` 无新增迁移，`db9f8f4` 往返回执继续有效 |
| 前端 vitest / build | HEAD `4865463` | **46 files / 484 passed，EXIT=0**；**build EXIT=0**（418ms） |
| 卫生 | `git diff --check fc0a2c0..4865463` | EXIT=0；容器跑后恢复 `Exited (0)`；worktree 已移除；`.env` 原文件未改 |

无 Redis 韧性旁证：容器停止态全量中 `test_phase1b_pipeline_failure.py` 全绿（不在失败面），I9「Redis 抖动不写永久失败」保持关闭。

### 14.4 定向变异反证（隔离 worktree `/tmp/p1b-merge-mutation` @ `4865463`，容器停止，每条跑后还原）

| # | 变异 | 结果 |
| --- | --- | --- |
| M1 | I14 `tasks.py:187` DB 降级禁用 | **EXIT=1**，2 failed / 5 passed（两条降级测试精确转红） |
| M2 | I15 `extraction_pipeline.py:263` 跳过守卫禁用 | **EXIT=1**，resume 测试转红 |
| M3 | I16 `integration_idempotency.py:707` 重连 SET LOCAL 删除 | **EXIT=1**，reapplies_idle 测试转红 |
| M4 | I16 claim 分支 `:774` completed 守卫禁用 | **EXIT=0，存活**——该测试锁的是 `_consume` 路径（M4b 证明）；`:774` 为额外防御层，删除后被 `fail_task` completed 检查 + progress `completed_at` 校准吸收。登记 P1B-M25 覆盖注记，非产品缺陷 |
| M4b | I16 `_consume:500` completed 守卫禁用 | **EXIT=1**，completed_session_never 测试转红 |
| M5 | I11 `useAuditWorkbench.ts:580` 成功守卫删除 | **EXIT=1**，1 failed / 17 passed（reportRace.spec） |
| M6 | I11 `useAuditWorkbench.ts:587` 失败守卫删除 | **EXIT=1**，1 failed / 17 passed |

M5/M6 同时闭合 §13.3「I11 删除变异未重做」注记。§13.7 要求的三条可失败测试全部承重。I16 超时测试的边界如实标注：SQLite 伪造 dialect 只证「语句发出顺序」，`SET LOCAL` 事务域生效与真实 idle 击杀只有真 PG 能证（本轮 PG 4 组未含 idle 击杀负例，维持席 B 披露）。

### 14.5 本轮新发现（全部 Minor，不挡合并）

| ID | 事项 | 位置 | 校准（机制 / 今日可达 / 下游吸收） |
| --- | --- | --- | --- |
| P1B-M19 | `_load is not _DEFAULT_LOAD` 测试兼容 shim 混入生产代码；未来 wrap/rebind `_load` 会静默解除防覆盖守卫 | `tasks.py:126-132` | 维护性风险；今日 app 代码无 `_load` 重绑定（席 A grep 证实），守卫恒生效 |
| P1B-M20 | progress 端点每次轮询在事件循环上新增 2 次同步 DB 查询，且进度接口新增 DB 硬依赖（DB 故障回 500，前端连错 5 次判 failed） | `tasks.py:147-164`、`audit.ts:358-375` | DB 本就是产品硬依赖；主键短查询与 `get_pipeline` 同模式，影响被吸收 |
| P1B-M21 | Redis 旧键无 `report_id` 且无匹配会话时不做基金检查直接返回（既有面，本波收窄未收尽，仅遗留旧键可达） | `tasks.py:156-164` | `fc0a2c0` 全无检查，本波已收紧；残留仅历史旧键 |
| P1B-M22 | `_consume` 守卫自身 `db.commit()` 抛错时落入无条件 `fail_task` | `integration_idempotency.py:509→526-536` | 需「完成后再遇 DB 故障」复合故障；`fail_task` 对 completed 文档直接 return 已吸收主场景 |
| P1B-M23 | 收口兜底新事务 UPDATE 无 NOWAIT/lock_timeout，极窄窗口可阻塞后台协程 | `integration_idempotency.py:798` | 非请求/删除路径，不违反非阻塞协议；需旧连接回滚失败且服务端仍持锁 |
| P1B-M24 | 扫描/手工早期提取失败时会话未创建，`record_session_pipeline_failure` 无行可写，DB 无失败标记，重启仍重投（既有面，main/fc0a2c0 同样） | `integration_idempotency.py:151-152` | §13.7 字面判据（已写标记的会话不恢复）不受影响 |
| P1B-M25 | claim 分支 `:774` completed 守卫无直接可失败测试（M4 存活） | `integration_idempotency.py:774` | 额外防御层，下游双重吸收；建议后续补一条「流水线完成后抛非瞬时异常」负例 |
| D1（文档） | M11–M18 与本轮 M19–M25 未入 `AGENTS.md` 债表（评审文档 §12.5/§13.5/§14 为记录载体，带日期与状态） | 实现仓 `AGENTS.md` §13 | 收尾纪律要求延期项显式裁定；建议债表统一回写并由 Owner 确认排期，不挡本次合并 |
| O1（观察） | 12 条既有环境依赖型测试在无活 PG 时失败而非 skip（base 已存在，本支零差异） | `test_recon_pass_rate_improvement` / `test_ufa_rules_manager` / `test_robot_issue_triage_sse` | 门禁协议口径为容器运行态；建议后续给这些测试加 PG 可用性 skipif 或 fixture 隔离，非本支义务 |

### 14.6 判决、范围边界与延期项

**Ready to merge：Yes。** §13.7 全部合入条件经独立验证关闭；I14/I15/I16 修复真实落地且被可失败测试锁住；全量门禁在当前代码 HEAD 复现绿；本轮 0 Critical / 0 Important / 7 Minor（M19–M25）+ 1 文档登记缺口（D1）+ 1 既有观察（O1），均不构成合并阻断。

**范围边界（如实）**：本判决覆盖 Phase 1b 相对 `88277c1` 的增量及其全部修复波（含本轮 `fc0a2c0..bea938b` 深读）。相对本地 `main`（`dc91df7`，HEAD 祖先，合并为快进）的 92 个提交中，Phase 1b 之前的 56 个堆叠提交由其各自里程碑评审承载，本轮未逐行重读（与 §13.6 一致）。257 文件未逐行重读。

**合并方式待 Owner 拍板**：本地 `merge --ff-only` 回 `main` / push / PR 均未授权；合入提交不得带上工作区 4 个未暂存的知识库 PDF 删除。实现仓评审期间新增提交仅 `0b1f5cb`（耐久回执，纯文档，代码 HEAD 仍 `bea938b`）。

**延期项清单（每项带裁定与日期，不默默丢弃）**：

| 项 | 裁定 | 日期 |
| --- | --- | --- |
| P1B-M1 高亮坐标重排 | Owner 裁定延期（正解：后端存「第 N 次出现」序号或前端重排 table_* 索引） | 2026-12-14 |
| P1B-M7 上传读流改线程池 | Owner 裁定重构延期（毫秒级实测 + 生产 4 worker） | 2026-12-14 |
| P1B-M9 幂等重放元数据 | Owner 裁定保留哈希身份 + 文档写明首次建档为准 | 2026-12-14 |
| 真实 Chromium 浏览器重验（16 场景） | Owner 范围确认延期；§12.4 的 REAL-UI/MOCK-API A/B 证据不冒充全链路 E2E | 2026-12-15 |
| 独立 worktree 全量变异反证复验 | Owner 范围确认延期；**本轮 7 组定向变异不替代该全量反证** | 2026-12-15 |
| auditError 结论面板联动（低危 UX） | 延期（债 #14） | 2026-12-14 |
| Phase 2 `export-kb-corpus.mjs` 分页适配 | 待 Phase 2 实施（债 #13） | 2026-12-15 |
| P1B-M11–M15 | 控制器登记后续排期，不挡合并（§12.5） | 2026-12-15 |
| P1B-M16–M18 | 控制器登记不挡合并（§13.5） | 2026-12-16 |
| P1B-M19–M25（本轮新增） | 不挡合并；建议随 D1 债表回写由 Owner 确认排期 | 2026-12-16 |
| D1 债表回写 / O1 测试环境依赖治理 | 建议收尾动作，待 Owner 裁定 | 2026-12-16 |

### 14.7 Owner 裁定与合并收口（2026-12-16）

> 不修改 §14.1–§14.6 原文。本节记录 Owner 对终审判决的裁定与执行回执。

**Owner 裁定（2026-12-16）**：① 合并进本地父分支；② 按建议执行 D1 债表回写。

**D1 回写（已关闭）**：实现仓 `AGENTS.md` §13 新增债 **#15–#29**（`P1B-M11`–`P1B-M25` 共 15 行），每行带登记日期、Owner 裁定日期（2026-12-16）与触发条件/排期口径；提交 `7ccbbed`（`docs: write back phase1b deferred minors M11-M25 to debt table (D1)`，仅 AGENTS.md +15 行）。O1（12 条既有环境依赖测试）维持观察项不入债表（非本支义务，治理建议留评审记录）。

**合并回执（控制器执行）**：
- 父分支判定：`feat/fund-report-integration` @ `88277c1` = Phase 1b 切出点（直接父分支），`git merge-base --is-ancestor` 确认快进可行。
- `git checkout feat/fund-report-integration && git merge --ff-only feat/fund-report-phase1b-integration-workbench` → **「更新 88277c1..7ccbbed Fast-forward」**，96 文件 +16855/−754，无 merge commit。
- 合并后**两分支同点 `7ccbbed`**（`git rev-parse` 双取一致）；当前停在父分支（沿用 Phase 1a R-4 先例）；feature 分支保留。
- 工作树仍只有 4 个既有知识库 PDF 未暂存删除，**未纳入合并**；`backend/.env` 未动。
- **未 push / 未建 PR / 未动 `main`（`dc91df7`）与 `feat/recon-attribution-and-robot-triage`（`88277c1`）**——超出本次裁定范围。`main` 落后父分支 92+2 个提交，是否继续向上合并待 Owner 另行裁定。

**剩余延期项**：§14.6 清单除 D1 外全部维持（M1/M7/M9、真实 Chromium 重验、独立全量变异反证、auditError 面板、Phase 2 导出适配、M11–M25 排期）。Phase 1b 至此收口。
