# 定期报告基金 Phase 1b（`feat/fund-report-phase1b-integration-workbench`）独立代码评审

> 对已完成实施做独立、只读、基于证据的代码评审。评审对照实施计划、设计规格与项目债表，把实施方证据视为待核验声明；独立 reviewer 全面审查后，由控制器复跑完整后端双排除门禁、前端测试与构建，并对全部 Important 的承重源码路径做复核。
>
> 本轮发现编号使用 `P1B-I*` / `P1B-M*`，与同目录 Plan Review 的 `I-*` / `N-*` 及 Phase 1a 的 `FR-*` 相互独立。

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
