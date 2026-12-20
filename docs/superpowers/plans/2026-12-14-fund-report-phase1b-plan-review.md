# 《定期报告 Phase 1b（集成网关、MCP 与精准工作台）》实施计划评审意见（Plan Review）

- **日期**：2026-12-14
- **审阅目标**：[`2026-12-13-fund-report-phase1b-integration-workbench.md`](./2026-12-13-fund-report-phase1b-integration-workbench.md)（工作区全文，Task 0–10）
- **对照基准**：
  - 设计规格：[`2026-12-13-fund-report-digital-employee-integration-design.md`](../specs/2026-12-13-fund-report-digital-employee-integration-design.md)（v2.3 §3.2–3.5、§4.3 D11、§5 Phase 1b、§6 #2–#4）
  - 前置代码评审：[`2026-12-14-fund-report-phase1a-code-review.md`](./2026-12-14-fund-report-phase1a-code-review.md)（延期 Minor 的承接依据）
  - 实现仓：`/Users/amonmiao/Downloads/cursor/智能办公平台/数字员工`，分支 `feat/fund-report-integration`，HEAD `88277c120375241b7b90dd77a99a78918b002fbf`
  - 文档仓：`HuaAnWork-Desktop` HEAD `46e61c8582e5b9abcb6e68a3cedab3ab8d8205e7`；本轮审的是工作区中的计划全文，不是该 HEAD 里的旧稿
- **评审方法**：只读对照规格与实现仓。先通读计划，再按规格段落核对任务归属，并用当前源码复核承重锚点（路由、鉴权、任务进度、锁、限流、JSON 字节、重定向算法）。未跑 pytest / Vitest，未改计划、规格或实现。工作区里 4 个既有知识库 PDF 删除未触碰。
- **首轮判定（2026-12-14）**：**`ITERATE`（未达到可实施质量基准，暂不按 Task 0→10 执行）。** 阻断 **2** 项（`B-1`、`B-2`）/ 同轮应补 **10** 项（`I-1`～`I-10`）/ 不阻断 **3** 项（`N-1`～`N-3`）。**0** 项要求推翻总体方向（非 NO-GO）：13 端点拆分、MCP 与 HTTP 共用服务层、高亮结果改成结构化返回，这三处选择都成立。问题集中在按字面落地会重复建报告或读到跨基金正文，以及同一份计划里游标、字节数和进度规则互相打架。
- **当前准入**：`GO`（2026-12-14 第四轮聚焦复审·补审，见 §10；Owner 裁定补审 §9.2）。§8 的 `GO` 与 §9 的 `ITERATE` 保留为各轮历史记录。I-12 出口项经独立聚焦复审核实已全部写入计划正文并与实现一致；Task 10 已配置 `TEST_PG_DATABASE_URL`，PG 锁竞争真跑非 skip，`BLOCKED` 解除。诚实登记：实现先于本轮按控制器自核 GO 完成，本轮为程序补全（见 §10 程序偏差登记）。计划准入结论仍不代表实现测试或真机门禁已通过。

严重度口径（沿用知识库计划评审先例，按本仓库的安全与数据边界改写）：

- **阻断（B / Blocker）**：按计划中的实现片段直接编码，会让基金正文鉴权 fail-open，或让上传主路径必然冲突、丢结果、再建一份报告。
- **同轮应补（I / Important）**：规格点名的行为、上限或状态机在任务步骤里缺失或自相矛盾。执行者必须临场选择一种解释，定向测试仍可能变绿。
- **不阻断（N / Minor）**：行号偏移、状态集合的可核对歧义、验收命令可以再写具体。不改变主链路是否可开工。

---

## 1. 已对齐、可保留的部分

1. **13 个端点的归属与现有路由一致。** `integration.py` 已注册 `GET /health`（:29）、`POST /reports/{report_id}/external-issues`（:38）、`POST /reports/{report_id}/audit`（:65）。`main.py:253` 以 `prefix="/api"` 挂上该路由。计划要求扩展 health、把 #3 抽到服务层，并禁止再注册第二条 #1/#3/#11。这条边界成立。
2. **列表白名单的 JOIN 警告是对的。** `filter_reports_query`（`data_access.py:33-39`）只在非空白名单时 `join(Fund)`。Task 3 禁止再用 `.join(Fund)` 做 `fund_code` 过滤，避免 SQLAlchemy 2.0 的重复别名。列表应继续从 `filter_reports_query` 出发。
3. **回写锁在 `auto_commit=True` 时先提交再释放。** `write_external_issues` 默认 `auto_commit=False`（`external_issue_writer.py:242`）。现有 HTTP #11 传入 `True`（`integration.py:58`）。`db.commit()` 在 :499，锁在 `finally` :504-507 释放。Task 6 要求 MCP 也传 `auto_commit=True`，与今天的签名兼容。Task 0 若改签名，必须先把新签名写进计划（见 `I-10`）。
4. **异步调度的现成参照物是在事件循环上调用的。** `schedule_audit_pipeline`（`audit_pipeline.py:1113-1119`）使用 `asyncio.get_running_loop().create_task`，并由 `_BACKGROUND_TASKS` 保活。调用它的集成重跑路由是 `async def`（`integration.py:66`）。上传路由必须同样是 `async def`（见 `I-4`），不要改成同步函数后再套这组调用。
5. **空列表分页的代码和测试是对的，错的是旁边那一句。** §1.1 函数在载荷放得下时立即返回。`test_non_truncated_final_page_and_empty_list_preserve_null_cursor` 要求空列表得到 `next_cursor=None` 的正常末页。修订时删说明，不要改这个返回值（见 `I-1`）。
6. **登录回跳函数与它自己的测试表一致。** 用计划中的 `sanitizeInternalRedirect` 跑过 Node 的 `URL`：`/audit/r1?issueId=i1` 原样返回；`/a/..//evil.com` 与 `/%2e%2e//evil.com` 解析成同源路径 `//evil.com`，被 `pathname.startsWith("//")` 打回 `/dashboard`；`/login?redirect=/audit/r1` 因路径是 `/login` 打回 `/dashboard`。不要为了「再严一点」重写这组判断。
7. **依赖与测试夹具的大前提成立。** `python-docx>=1.1.0` 已在 `backend/requirements.txt`。`seed_user` / `seed_fund` / `seed_report` / `seed_issue` 在 `backend/tests/conftest.py`。`Settings.repo_root` 是类上的 `@property`（`config.py:72-74`），Task 5 对 `Settings` 打 `property` 的做法与现有记忆测试同型。
8. **规格里的 Phase 1b 能力都有任务承接。** §3.3 的 10 个新端点与 health 扩展、§3.5 的 MCP 与工作台、§6 #3 的深链接与 24 KiB、§6 #4 的跨节点高亮，分别落在 Task 1–9。D11 在本阶段只要求绝对 `workbench_url` 或 `null`；禁止 `artifactFormat: "html"` 属于 Phase 2，计划正确地不改桌面运行时。缺口是步骤里的契约，不是缺任务，见 §2、§3。
9. **已经写成断言的红测应保留。** UTF-8 分页、同 key 上传去重、报告筛选、章节 hint、MCP 握手与 Scope 拒绝、回跳表、跨 `<b>/<span>` 的 `<mark>`、`issueId` 冷启动，这些都是可失败的断言。修订是补断言，不是换成更多「补充：」句子。

## 2. 阻断项（B — 必须先修订计划，否则不可开工）

### B-1【基金正文 fail-open】摘要、章节、UFA 的实现片段绕过了 `require_report_access`

- **位置**：计划 Task 4 Step 3（约 L656-677），点名照抄 `reports.py:401-427`；Task 3 Step 3 的摘要聚合（约 L551-563）同样没有访问检查。403 只出现在 Task 3「增加」句（约 L540）和 Task 4「补充」句（约 L648），没有测试代码。
- **规则与实证**：
  - 规格 §3.2：`allowed_fund_codes` 收缩后，下一次请求立即生效。规格 §6 #3：收缩后下一次请求返回 403。§3.3 #6–#9 的摘要、章节、问题、UFA 都在 `reports:read` 下，且章节 `mode=content` 返回正文。
  - 现码的访问检查在引用范围的上一行。`reports.py:399` 是 `require_report_access`，:401 才开始查 `UFAExtractionRun`。照抄 :401-427 会留下 `report_id` 过滤，丢掉 403。
  - `require_report_access`（`data_access.py:53-83`）对白名单外基金返回 `403 FORBIDDEN_FUND`。`filter_issues_query`（:42-50）对无权数据返回空查询，HTTP 层若不再检查，就是 **200 加空列表**，看不出「没有问题」和「没有权限」的差别。
  - Task 5 的证据包写了先调用 `require_report_access`（约 L742）。同一种报告读取，证据包有门，摘要和正文没有。执行者会认为这是有意省略。
  - Task 3 / Task 4 的 Step 4 期望只写了筛选、来源计数和 24 KiB。不写 403 测试也能按该步判绿。
- **修法**：在 Task 3、Task 4 的实现步骤里写明：每个带 `report_id` 的读处理先 `require_report_access`，再加载摘要、目录、正文或 UFA。问题列表先做这一检查，再套 `filter_issues_query`。把下面的行为写成该任务的失败测试，不要留在「增加 / 补充」里：
  1. `fund_accountant` 的白名单不再包含该基金时，摘要、章节（含 `mode=content`）、问题、UFA 都是 `403 FORBIDDEN_FUND`，响应体没有 `full_text`；
  2. 白名单仍包含该基金时，上述端点返回 200，且 `fund_code` 条件不造成第二次 `Fund` JOIN；
  3. 列表对白名单外的 `fund_code` 保持空列表 200（`filter_reports_query` 的既有语义），不要改成 403。

### B-2【上传幂等】可选 key 被写成用户级全局锁，失败重试会再建一份报告

- **位置**：计划 Task 2 Step 3（约 L437-470）。新建文件 `integration_idempotency.py` 在 Files 与提交清单中（约 L364、L482），Interfaces 没有函数签名。
- **规则与实证**：
  - 规格 §3.3 #2：`idempotency_key` 可选；同一次上传应在 2 秒内返回 `{report_id, task_id, state, workbench_url}`。
  - 计划中的预约无条件使用 `integration:idem:{user.id}:{idempotency_key}`，`px=86_400_000`（24 小时），pending 与 final 共用这一 TTL。未传 key 时，该用户后续上传共用一个 Redis 键。哈希不同走「409 `IDEMPOTENCY_CONFLICT`」，第二份文件无法入库。
  - 同哈希且仍为 pending 时返回 `409 IDEMPOTENCY_IN_PROGRESS`。进程在预约之后、把 `report_id` 写回之前退出，客户端在最多 24 小时内拿不到已经或尚未落库的报告编号。
  - final 覆盖失败时 `raise RuntimeError`（约 L467）。`IntegrationAPIRoute`（`integration_http.py:66-68`）会把它收成 HTTP 500 `INTERNAL_ERROR`，包络里没有 `report_id` / `task_id`。计划要求保留已创建的报告、不要再补偿创建一份。客户端按同一 key 重试时仍走 `SET NX`；预约键已经消失就会再插入一条 `Report` 并再调度一条流水线。
  - 已粘贴的测试只覆盖「同一 key、同一字节、第二次不调度」。冲突、超限、越权、Redis 宕机、无 key，都在 L428 的「补充：」里。
- **修法**：把幂等收成 `integration_idempotency.py` 的显式函数，并在 Task 2 Interfaces 写出签名。语义固定为：
  1. 只有非空 `idempotency_key` 才访问 Redis。缺省 key 的每次上传都新建报告，不共用键；
  2. pending 使用短租约（数十秒量级）。final 成功记录才使用 24 小时 TTL；
  3. 同 key、同哈希、已有 final：返回原 `report_id` / `task_id`。同 key、不同哈希：`409 IDEMPOTENCY_CONFLICT`。同 key、同哈希、pending 未过期：`409 IDEMPOTENCY_IN_PROGRESS`；
  4. 报告与任务已经提交、final 覆盖失败：响应仍返回这对 id，并标记结果不确定。禁止再 `SET NX` 创建第二份报告；
  5. Redis 不可用：`idempotency_persisted=false`，不宣称已去重。
  6. 失败测试至少包括：无 key 的两次上传得到两个报告、哈希冲突、进行中、pending 期间进程消失后的恢复、final 写入丢失后的重试不重复建档。

## 3. 同轮应补项（I — 修订计划时一并写入正文）

### I-1【分页说明】§1.1 最后一句与函数、测试相反

- **位置**：计划 L82；对照 L45-80 的函数与 L317-323 的空列表测试。
- **问题**：该句写「空列表或单条超限时均由 `len(kept) <= 1` 显式报错」。函数在 `payload_size` 已满足预算时立刻返回。空列表的载荷远小于 24,576 字节，得到正常末页。只有「收缩到 ≤1 条后载荷仍然超限」才应 `ValueError`。按那一句改函数，会让合法末页变成 500，并直接打红已写好的测试。
- **修法**：删掉这句。改成：`ValueError` 只在载荷仍超预算且 `len(kept) <= 1` 时抛出；空列表与未截断末页保留调用方传入的 `next_cursor`（末页为 `None`）。

### I-2【游标】Task 1 的 id 游标与 Task 3/4 的时间游标不能同时成立

- **位置**：计划 L344；Task 3 约 L549；Task 4 约 L659。
- **问题**：Task 1 要求报告、问题、章节的 `cursor_for` 分别返回 `report_id`、`issue_id`、`section_id`。Task 3 和 Task 4 的排序是 `created_at DESC, id DESC`，下一页条件是 `(created_at, id)` 的字典序，游标是这对值的 URL-safe base64 JSON。章节正文用的是字符 `offset`，不是 `section_id`。`cap_paginated_payload` 可以存放任意字符串，类型上接得上。执行者若按 Task 1 只回传 id，又按时间排序，SQLite 的 1 秒精度会在同一秒的多行上漏行或重复。连续翻页测试同样只写在 L540 的「增加」里。
- **修法**：删掉「只返回 id」的调用约定。写明：
  1. 报告列表与问题列表的 `cursor_for` 返回 `(created_at, id)` 复合游标，查询使用计划里已有的 `or_(created_at < cursor_dt, and_(created_at == cursor_dt, id < cursor_uuid))`，并先把 aware/naive 时间归一到同一 UTC 语义；
  2. 章节正文继续用 `offset` / `next_offset`，不进这套 id 游标；
  3. Task 3、Task 4 各放一条跨两页的失败测试：同一秒内至少两行，两页并集等于全集，交集为空。

### I-3【24 KiB】三套字节算法，而且都没量最终响应体

- **位置**：计划 L20、L46、L134、L640。规格 §3.3 要求列表与正文经 `cap_paginated_payload()` 保证 UTF-8 ≤ 24,576 字节。
- **问题**：§1.1 的 `payload_size` 使用 `separators=(",", ":")`。L20 与 Task 4 的断言使用默认 `json.dumps`（带空格）。MCP 文本（L134）再次使用带空格的 `json.dumps`。当前环境的 Starlette `JSONResponse.render` 使用 `ensure_ascii=False` 与 `separators=(",", ":")`。紧凑切片刚好卡在预算内时，带空格的断言会失败；反过来，按带空格的结果裁剪，线上紧凑体又偏小。集成成功响应还有外层 `{"ok":true,"result":...}`（`integration_http.py:20-21`），§1.1 的守卫没有算进这层包装。
- **修法**：计划规定一个函数，量的就是线上字节：HTTP 量 `JSONResponse.render(integration_ok(result))` 的长度，MCP 量实际放进 `content[].text` 的 UTF-8 长度。生产代码和测试都调用它。若 Owner 坚持 24,576 只约束 `result` 内部、不约束包络，必须在 Global Constraints 写明，并让测试与守卫使用同一种分隔符。不能同时保留两种 `json.dumps`。

### I-4【上传调度】同步路由上没有正在运行的事件循环

- **位置**：计划 Task 2 约 L472；参照 `audit_pipeline.py:1113`。Task 6 约 L810 禁止把 `schedule_*` 丢进 `asyncio.to_thread`。
- **问题**：`asyncio.get_running_loop()` 在没有运行中的循环时抛 `RuntimeError`。FastAPI 把普通 `def` 端点丢进线程池。现成可工作的调用方是 `async def integration_trigger_audit`。计划写了包装函数，没有写上传路由和 MCP 上传处理必须是 `async def`。按同步函数实现时，报告可能已经提交，响应却是 500。
- **修法**：Task 2、Task 6 写明这两个入口都是 `async def`，并在该协程里直接调用 `schedule_extraction_pipeline`。保留已有的 spy 要求：断言 `create_task` 被调用、任务进入 `_BACKGROUND_TASKS`，测试结束时关闭捕获到的 coroutine。

### I-5【任务进度】标准模式成功结束后，`progress_pct` 停在 80

- **位置**：计划 L346。对照 `tasks.py:198-204` 的 `complete_task`，以及 `audit_pipeline.py:908-910`、:1016。
- **问题**：计划规定 `stages` 非空时取最后一阶段的 `progress`；只有阶段列表为空的 `completed` 才返回 100。`complete_task` 只把 Redis `status` 设为 `completed`，不追加进度为 1 的阶段。标准模式在 LLM 复核开始时写入 `llm_review=0.8`（:910），成功路径直到 `complete_task`（:1016）没有再写成 1.0。客户端若等待 `progress_pct == 100`，会在 `state=completed` 之后继续轮询。零 LLM 路径会先写 `llm_review=1.0`（:908），这条不命中。Phase 1b 的生产模式是零 LLM，但计划同时要求钉住标准模式行为。
- **修法**：Redis `status == "completed"` 时 `progress_pct` 固定为 100。`failed` 返回最后一阶段进度和 `error`。空阶段列表只用于没有 Redis 明细时的降级，不作为「已完成却不是 100」的条件。补一条标准模式成功任务的读模型测试。

### I-6【MCP 工具列表】`tools/list` 没有使用 `effective_scopes`

- **位置**：计划 L119-131 与 L819。`effective_scopes` 在 `api_key_service.py:140-154`。
- **问题**：有效 Scope 是角色允许集与 Key 声明集的交集，不会凭角色给 Key 加它没有的 Scope。`list_tools_for_scopes` 只判断 `required_scope in scopes`，函数体没有调用已经导入的 `effective_scopes`。Task 6 只在 `tools/call` 使用它。角色降到 level 1 之后，Key JSON 里残留的 `memory:read` 仍会出现在 `tools/list`。调用会被拒绝，列表已经违反规格 §3.2 的「下一请求立即生效」和 §3.5 的动态裁剪。计划里的只读 Key 测试使用 admin 用户加 `scopes=["reports:read"]`，两种解释都能通过。
- **修法**：`tools/list` 与 `tools/call` 都接收 `effective_scopes(user, api_key)`。增加一条失败测试：level-1 用户的 Key 仍保存 `memory:read` 时，列表中没有 `export_confirmed_memory`，调用返回 JSON-RPC `-32602` 且 `data.code="FORBIDDEN_SCOPE"`。

### I-7【MCP 入参】回写和重跑的 schema 抄了 HTTP 体，测试却传了路径参数

- **位置**：计划 L788-789、L821。HTTP 体在 `schemas/integration.py:8-19`，没有 `report_id`。
- **问题**：`report_id` 在 HTTP 路径上。计划要求 `write_external_issues` 与 HTTP #11 的请求字段一致，示例调用却发送 `{report_id, issues}`。`trigger_audit` 同样需要知道报告。越权测试在进入 handler 之前就返回，所以 schema 少字段时该测试仍然是绿的。
- **修法**：这两个工具的入参是 `report_id` 加上对应 HTTP 体字段。`get_sections_toc` 补一条真正进入 handler 的成功调用；缺 `report_id` 时断言 schema 拒绝，而不是只断言 Scope 拒绝。

### I-8【测试夹具】`api_key_client` 的代码块会打到真实 Redis

- **位置**：计划 L183-197 的 fixture；提醒在 L219，没有放进代码。对照 `api_key_service.py:104-109`、`rate_limiter.py:50-57`、`redis_client.py:47-61`。
- **问题**：`authenticate_api_key` 每次都 `limiter.hit()`。Redis 不可用时 `hit()` 捕获异常后放行，测试不会因此失败。`get_redis()` 的连接超时是 3 秒，失败后不缓存客户端，每个集成请求都再付一次超时。Redis 可用时会写入 `rate_limit:integration:{key_id}`，同一分钟内可能变成 429。Phase 1a 的做法是 `test_phase1a_api_keys.py:72-76` 的 `fake_redis`，替换 `app.core.redis_client.get_redis`。
- **修法**：把同等替换写进 `api_key_client` fixture 本体。限流专用测试单独使用会拒绝超额请求的 fake，不与这个夹具共用「永远放行」的替身。

### I-9【负例仍是散文】冲突、降级和高亮重试没有可粘贴断言

- **位置**：计划 L336、L428、L540、L727、L1063、L1150。§1.3 定义 `containerFocused=false` 表示 DOM 未就绪、需要重试；原因包括 `no-anchor` 与 `superseded`。
- **问题**：任务状态的跨用户 403、上传冲突与 50 MiB、基金白名单、Redis 宕机的 `idempotency_persisted=false`、记忆导出的符号链接逃逸、高亮未命中与无锚点，都写在「补充」或「必须有独立用例」里，没有断言代码。Task 8 的算法只明确了 `quote-not-found` 且 `containerFocused=true`。Task 9 在 `containerFocused === false` 时等待 120ms，并在 `no-anchor` 时提示「未在原文中找到该问题所属章节」。执行者可以让已粘贴的跨节点测试变绿，同时让重试分支成为死代码。`B-1` 的 403 与 `B-2` 的幂等负例不要重复记在这里。
- **修法**：在所属任务的 Step 1 放入断言：
  1. 任务读取：无权限 `403 FORBIDDEN_FUND`；Redis 缺失时从 `AuditSession` 返回最后持久化状态，不把缺失伪装成无权限；
  2. 上传：同 key 不同字节 `409 IDEMPOTENCY_CONFLICT`；非 docx/pdf 拒绝；大于 50 MiB 为 `413 FILE_TOO_LARGE`；非法 `period_end` 为 `422 INVALID_PERIOD_END`；Redis 宕机时 `idempotency_persisted=false`；
  3. 记忆导出：符号链接指向 `confirmed` 目录之外时不读出内容；
  4. 高亮：章节节点不存在返回 `reason="no-anchor"`；容器尚未进入文档返回 `containerFocused=false`；精确未命中仍是 `quote-not-found` 且 `containerFocused=true`。

### I-10【Phase 1a 延期项】完成判据要求关闭，任务步骤没有承接

- **位置**：计划 L241-284、L1272。发现原文在 Phase 1a 评审 §五。
- **问题**：Task 0 的步骤只覆盖 FR-M6、FR-M7、FR-M17a，且没有可粘贴的失败测试。FR-M2、FR-M8、FR-M9、FR-M12、FR-M13、FR-M17b、FR-M19 被要求在 Task 10 前关闭，或取得 Owner 的新延期裁定；后文没有任何 Task 的 Step 提到它们。M19 同时出现在 Task 0 的 Files（`extraction_pipeline.py`）和普通组表格。执行到 Task 10 时无法指出哪一次提交关闭了哪一条。
- **锚点校正**：Phase 1a 评审里的 `extraction_pipeline.py:272` 已经不是「不可达 persist」。当前 :269-272 是零 LLM 重跑时保留 `extracted_data` / `extraction_output` / `extraction_warnings` 的循环，必须留下。跳过 `persist_extracted_data` 的分支在 :315-320，标准模式仍会走进 :321-329 的 `else`。按旧行号删除 :272 会丢掉跨期数据。
- **修法**：二选一，写进计划后再开工：
  1. 给每一条普通组发现指定任务、失败测试和具体编辑。FR-M17a 的新签名放在 Task 6 之前；若参数仍存在，MCP 继续传 `auto_commit=True`。FR-M19 指向 :315-320 的不可达组合，明确 :269-272 保留；
  2. 或在计划中记录 Owner 的新延期裁定，并把 L1272 的完成勾选改成与该裁定一致。未点名的条目不能算 Task 10 已关闭。

## 4. 不阻断项（N — 修订时顺手写入）

- **N-1 Channel L 行号。** `_compute_one` 确在 `channel_l_runtime.py:438`。`_execute_filter_run` 在同文件 :983，`_review_issue` 在 :1099，`_execute_discover_run` 在 :1549。计划把前两者称作 worker 侧，容易改错文件。`claim_next_run` 的定义在 `channel_l_worker.py:103`；:131 是认领后复读按需开关，不是零 LLM 守卫。引用改到 `def` 行，零 LLM 终止写成要新增的判断。
- **N-2 UFA 失败状态集合。** 计划 L664 将 `sub_table_ambiguous` 与 `failed`、`evaluation_failed`、`precision_exceeded` 一起计入 Top 失败。`pg_sink.py:122` 的危险级集合只有后三者。另一批导出脚本把 `sub_table_ambiguous` 和前两个状态放在一起，不含 `precision_exceeded`。Top 10 的顺序会随所选集合变化。计划应指定与 `rules_failed` 同一来源，或加一条测试说明为什么多算这一状态。
- **N-3 Task 10 的真实请求模板。** L1221-1259 已有双排除 pytest、全量登记、`npm test`、`npm run build`、浏览器六步、MCP 五步和证据文件，也要求不把 4 个 PDF 删除暂存。没有一次性 Key 的签发命令，也没有按端点列出的 curl。补一条创建 Key、一条吊销 Key，以及 13 个端点各自的方法、路径和「原始响应体 UTF-8 长度」检查。未跑的浏览器或 curl 继续标 `BLOCKED`，不要改成口头通过。

## 5. 复审准入清单（ITERATE → GO 出口）

1. `B-1` 写入 Task 3 与 Task 4：报告级读取先 `require_report_access`；白名单收缩后的 403 是失败测试，不是「增加」句。列表的白名单外过滤仍为空列表 200。
2. `B-2` 写入 Task 2：无 key 不占 Redis；pending 短租约；final 失败返回已提交 id 且不第二次 `SET NX`；`integration_idempotency.py` 有函数签名和五条负例。
3. `I-1`～`I-3` 写入 §1.1 与 Task 1/3/4/6：空列表不报错；报告和问题使用复合游标；全计划只保留一种与线上响应体一致的 24,576 字节算法。
4. `I-4`～`I-8` 写入对应任务：上传与 MCP 上传为 `async def`；`completed` 的进度为 100；工具列表与调用都走 `effective_scopes`；MCP 回写/重跑包含 `report_id`；`api_key_client` 替换 `get_redis`。
5. `I-9` 的四组断言出现在所属任务的 Step 1。`I-10` 要么逐条有任务和测试，要么有 Owner 新裁定，并且不再把 `extraction_pipeline.py:272` 当作可删除的死分支。
6. 聚焦复审只审 §2 与 §3。`N-1`～`N-3` 可在同一次修订里写入，不单开复审轮次。通过后才按 Task 0→10 开工。

## 6. 断言反证核验表

| 计划或评审断言 | 证据 | 结论 |
| --- | --- | --- |
| #1/#3/#11 已存在，Phase 1b 不应再注册 | `integration.py:29,38,65`；`main.py:253` | 成立 |
| 照抄 `reports.py:401-427` 会丢掉访问检查 | `reports.py:399` 为 `require_report_access`，:401 起才是 UFA 查询 | 成立（`B-1`） |
| 白名单外问题查询本身不是 403 | `filter_issues_query`，`data_access.py:42-50`，空名单走 `filter(False)` | 成立。403 来自 `require_report_access`（:78-82） |
| 非空白名单会 JOIN `Fund` | `data_access.py:39` | 成立 |
| `idempotency_key` 可选 | 规格 §3.3 #2 | 成立。计划片段未分支（`B-2`） |
| final 失败会变成无 id 的 500 | `IntegrationAPIRoute`，`integration_http.py:66-68` | 成立。不是未捕获的纯文本 500 |
| `auto_commit=True` 在放锁前提交 | `external_issue_writer.py:499`，`finally` :504 | 成立 |
| 同步端点上 `get_running_loop()` 不可用 | `schedule_audit_pipeline`，`audit_pipeline.py:1113`；现调用方 `integration.py:66` 为 `async def` | 成立（`I-4`） |
| 标准模式成功的最后阶段进度是 0.8 | `audit_pipeline.py:910` 写入 0.8；:1016 `complete_task` 不改进度。零 LLM 在 :908 写入 1.0 | 成立，且只伤标准模式（`I-5`） |
| `effective_scopes` 是交集，不是并集 | `api_key_service.py:148-154` | 成立（`I-6`） |
| HTTP 回写体不含 `report_id` | `schemas/integration.py:8-19` | 成立（`I-7`） |
| 鉴权会触达 Redis | `api_key_service.py:104`；`redis_client.py:47-54` 连接超时 3 秒；失败不缓存 | 成立（`I-8`） |
| 线上 JSON 使用紧凑分隔符 | 当前虚拟环境 `starlette/responses.py` 的 `JSONResponse.render`：`separators=(",", ":")` | 成立（`I-3`） |
| 回跳表与函数一致 | Node `URL` 执行计划中的函数；`/a/..//evil.com` 的路径是 `//evil.com`，origin 仍是站内 | 成立 |
| `python-docx` 需要新依赖 | `backend/requirements.txt` 已有 `python-docx>=1.1.0` | 不需要新增 |
| `Settings.repo_root` 可按类属性替换 | `config.py:72-74` 为 `@property` | 成立 |
| `claim_next_run` 的零 LLM 点在 :131 | 定义在 `channel_l_worker.py:103`；:131 是按需开关复读 | 不成立（`N-1`） |
| `extraction_pipeline.py:272` 仍是可删的死 persist | :269-272 现为历史 JSON 保留；persist 跳过在 :315-320 | 不成立（`I-10`） |
| Phase 1b 规格段落没有任务 | Task 1–9 覆盖 §3.3、§3.5、§6 #3–#4 的本阶段范围 | 段落有任务。步骤丢了 `B-1`、`B-2`、`I-6` 的行为 |

**本次评审边界**：只读评审，未修改计划、规格、实现或测试。首轮 `ITERATE` 的出口以 §5 为准；聚焦复审见 §7。

---

## 7. 聚焦复审（2026-12-14，Kimi 修订稿）

对照对象仍是工作区中的计划全文，以及已同步改写的规格 §3.3 #2、§5 数据库说明。本轮只核 §5 的出口，不重开已经对齐的高亮、回跳和 13 端点拆分。

### 7.1 首轮清单

| 编号 | 修订落点 | 结论 |
| --- | --- | --- |
| B-1 | Task 3 `test_summary_forbidden_after_scope_shrink_but_list_is_empty`；Task 4 `test_all_report_reads_forbidden_after_scope_shrink`；两个实现步骤都先 `require_report_access` | 闭合。列表收缩后仍是空列表 200，摘要/目录/正文/问题/UFA 是 `403 FORBIDDEN_FUND` |
| B-2 | 改为 `integration_upload_idempotency` 的 `(user_id, idempotency_key)` 唯一约束；无 key、空白 key、哈希冲突、pending 重放、调度异常补偿、Redis 宕机均有断言。规格 §3.3 #2 与 §5 已写同一裁定。`down_revision="f4a1c2e8b901"` 是当前 Alembic 头；FK 表名 `users` / `report` / `audit_session` 与模型一致 | 原失败模式闭合。恢复单飞见 §7.2，不在本行判过 |
| I-1 | §1.1：空列表是正常末页；`ValueError` 只在完整响应仍超预算且 `len(kept) <= 1` | 闭合 |
| I-2 | `encode_cursor(created_at, id)`；Task 3/4 各有同秒两页并集/交集测试；章节仍用 `offset` | 闭合 |
| I-3 | `integration_response_size()` 量 `JSONResponse(content=integration_ok(result)).body`；MCP 用 `mcp_text_size()` | 闭合。与当前 Starlette `separators=(",", ":")` 一致 |
| I-4 | HTTP #2 与 MCP 上传都写明 `async def`，禁止 `to_thread` 包裹调度 | 闭合 |
| I-5 | Redis `status == "completed"` 时 `progress_pct` 固定 100 | 闭合 |
| I-6 | `tools/list` 与 `tools/call` 都先算 `effective_scopes`；level-1 且 Key 仍含 `memory:read` 的测试已粘贴 | 闭合 |
| I-7 | `write_external_issues` / `trigger_audit` / `get_sections_toc` 的 schema 必填 `report_id`；缺参不进入 handler | 闭合 |
| I-8 | `api_key_client` 只把 `limiter.hit` 换成 no-op，不替换 `get_redis`。`authenticate_api_key` 调用的就是该实例 | 闭合，且比全局替换 Redis 更不容易掩盖任务降级 |
| I-9 | 上传负例、高亮 `no-anchor` / DOM 未就绪 / `quote-not-found` 已是断言 | 闭合。`content_hint` 阈值和 MCP `ping`/`-32700` 仍是散文，不单列复审 |
| I-10 | 普通组逐条分到 Task 1–6，并带关闭判据。FR-M19 保留 `:269-272`，只改 `:315`。M17a 删除 `auto_commit`，锁内 commit 有事件顺序测试 | 闭合 |
| N-1 | Channel L 改为 `channel_l_runtime.py` 的 `def` 行；`claim_next_run` 指向 `:103`，零 LLM 写成新增分支 | 闭合 |
| N-2 | Top 失败与 `engine.py:372-386` 对齐：含 `sub_table_ambiguous`，不含 `precision_exceeded` | 闭合。该行确实只把这三项计入 `rules_failed` |
| N-3 | Task 10 有签发、吊销、13 个端点的探测表，以及 PG 并行上传后 `report_id` 相同且幂等行/报告各 1 条 | 闭合 |

### 7.2 新的同轮应补（修订引入）

#### I-11【恢复单飞】客户端重试和 `resume_interrupted_pipelines()` 会各启一条提取

- **位置**：计划 Task 2 Step 3（约 L764-766）。现码 `extraction_pipeline.py:105-141` 与 `:336-343`。
- **问题**：
  - 上传先提交 `Report(待提取)`、`AuditSession` 和幂等行，`task_id` 就是该 session 的 id。
  - pending 重试允许再赢一次 `claim_dispatch` 并调用 `schedule_extraction_pipeline`。
  - 计划同时写「`resume_interrupted_pipelines()` 继续接管待提取报告」。现码对每个待提取报告新造 `task_id = uuid4()`，并且 `run_extraction_pipeline` 在未收到 `session_id` 时于 `:339` 再插入一条 `AuditSession`。扫描器（`scanner.py:648`）和这条恢复函数都走这个缺省。
  - 进程在 commit 之后、认领之前退出：重启恢复启一条流水线，客户端重试再启一条。两条都改同一份报告。
  - 进程在已写成 `scheduled`、尚未 `create_task` 时退出：重试按计划不再调度，恢复却用新的 task id 跑完。客户端仍轮询原 `task_id`。原 `AuditSession.completed_at` 保持为空，`tasks.py` 会把它一直当成活跃任务。
  - 「不另建随机会话」若被理解成删掉 `:336-343`，扫描器和现有提取测试会失去审核会话。缺省参数必须保留今天的建会话行为。
- **修法**：在 Task 2 写死同一把认领，并补一条失败测试：
  1. `session_id is None` 时保持扫描器/旧调用的建会话行为；传入 `session_id` 时复用该行，不再插入第二条；
  2. 恢复函数遇到幂等行时，只能用该行已有的 `task_id` / `session_id` 去抢同一条 `claim_dispatch`（或等价 CAS）。赢的一方调度一次，输的一方直接返回原 id；
  3. 测试同时调用「pending 重试」和「resume」：`schedule_extraction_pipeline` 只发生 1 次，`task_id` 等于幂等行，`AuditSession` 仍是 1 行。已是 `scheduled` 时，重试与恢复都不再调度，并断言原 session 就是被恢复的那条。

### 7.3 本轮判定

**当时仍是 `ITERATE`。** 首轮 2 条阻断和 10 条同轮应补都已落到可执行断言。当时只剩 I-11。第二轮复审见 §8，该条已闭合。

---

## 8. 第二轮聚焦复审（2026-12-14，I-11 修订稿）

只核 §7.2 的三条，不重开 B-1 与 I-1～I-10。

### 8.1 I-11 对照

| §7.2 要求 | 修订落点 | 结论 |
| --- | --- | --- |
| `session_id is None` 仍建会话；传入时复用，不插第二条 | `_resolve_extraction_session`（计划约 L959-976）；`test_resolve_extraction_session_reuses_id_or_preserves_legacy_creation` | 闭合。缺省路径仍取首个 admin，与 `extraction_pipeline.py:336-343` 一致 |
| 重试与 resume 抢同一把认领；输的一方不进旧恢复分支 | 取消持久化 `scheduled`。`dispatch_state` 只剩 `pending/done`。执行中由独立 `SessionLocal()` 上的 `FOR UPDATE NOWAIT` 表示。`resume_interrupted_pipelines()` 仅在 `_idempotency_owns_active_session` 为真时调用 `try_schedule_idempotent_pipeline`；`started/busy/done` 都不再走旧的随机 task id 分支 | 闭合。SQLite 编译 `FOR UPDATE` 为空串，所以单测里的顺序调用不能代替锁；真实竞争放在 PG 测试 |
| 同时发生只调度一次，且用原 `task_id` / `session_id`，`AuditSession` 不增加 | `test_resume_and_retry_share_one_claim_and_original_identity`；`test_phase1b_pg_singleflight.py` 覆盖待提取与审核中。锁持有方不提交即关闭后，下一次以原 ID 得到 `started`，再下一次为 `done`。Task 10 写明 skip 不得记 PASS | 闭合 |
| 重试失败不得删掉客户端已知的报告 | `test_replay_schedule_failure_preserves_committed_identity`：已提交身份在调度异常后仍是 `pending`，再重试不新建 Report | 闭合。首次创建失败仍按 `test_sync_schedule_failure_compensates_before_retry` 补偿删除 |

行锁持有到提取/审核协程结束，并 `SET LOCAL idle_in_transaction_session_timeout = 0`。连接池 `pool_size=10`，提取信号量是 3，计划把锁连接算进这个上限，业务 SQL 仍走另一 Session。进程退出时连接断开，PG 释放行锁且记录保持 `pending`，与崩溃恢复的要求一致。

历史 `done` 行不拦截后续 #3：最新 `AuditSession` 与 `record.task_id` 不同时，`_idempotency_owns_active_session` 为假，恢复走旧逻辑。`test_idempotency_resume_ownership_does_not_capture_newer_audit` 钉住这一点。删除报告时先删幂等行再删 session，避免新 FK 挡住 `report_cleanup`。

### 8.2 本轮判定

**当时是 `GO`。** I-11 的三条都已写成可失败的测试和单一 helper。Task 10 若未配置 `TEST_PG_DATABASE_URL`，锁竞争必须标 `BLOCKED`，不能把 SQLite 顺序调用写成并发通过。第三轮复审见 §9，该轮撤回本段的开工准入。

---

## 9. 第三轮复审（2026-12-14，开工前质量基准）

对照对象仍是工作区中的计划全文，以及实现仓 `88277c12` 的当前源码。本轮重核 §8 放行之后的承重契约，不重开已经闭合的 B-1 与 I-1～I-11。未跑 pytest / Vitest，未改计划、规格或实现。

### 9.1 仍成立、可保留

1. **端点边界与现码一致。** `integration.py` 已有 `GET /health`、`POST .../external-issues`、`POST .../audit`；`main.py:253` 以 `prefix="/api"` 挂载。计划只扩展 health，不另注册第二条 #1/#3/#11。
2. **报告级读取先鉴权。** 摘要、目录、正文、问题、UFA、证据包都先 `require_report_access`。白名单收缩后是 `403 FORBIDDEN_FUND`，响应体没有 `full_text`。列表仍从 `filter_reports_query` 出发，白名单外 `fund_code` 是空列表 200。
3. **上传幂等、游标、字节数、进度各自只有一个口径。** `(user_id, idempotency_key)` 唯一约束是真相源；无 key、空白 key、哈希冲突、重放、首次调度失败补偿、重试保留身份、Redis 只影响进度缓存，都有断言。迁移 `down_revision="f4a1c2e8b901"` 是当前 Alembic 头，外键表名与模型一致。HTTP 量 `JSONResponse(content=integration_ok(result)).body`，MCP 量 `mcp_text_size()`。报告和问题用 `(created_at, id)`，章节用 `offset`。Redis `status == "completed"` 时 `progress_pct` 固定 100。
4. **MCP、夹具、高亮和 Phase 1a 延期项的落点仍在。** `tools/list` 与 `tools/call` 都先算 `effective_scopes`。回写和重跑的 schema 含 `report_id`。`api_key_client` 只把 `limiter.hit` 换成 no-op。高亮的 `no-anchor`、DOM 未就绪、`quote-not-found` 是断言。`extraction_pipeline.py:269-272` 的历史 JSON 保留循环不删，只改 `:315`。
5. **I-11 的身份契约没有被本轮推翻。** `session_id is None` 仍建会话；传入时复用。重试与 resume 抢同一行，用原 `task_id` / `session_id`。SQLite 顺序调用不能记成并发通过。本轮否定的是锁连接的占用方式，见 I-12。

### 9.2 新的同轮应补（修订引入，阻断开工）

#### I-12【锁连接】行锁在信号量之外占用连接，池满后原任务停在 `pending`

- **位置**：计划约 L979 的说明句，对照 L997-1036 的 `try_schedule_idempotent_pipeline`、L1005 的 `SET LOCAL idle_in_transaction_session_timeout = 0`、L1054-1072 的收尾，以及 L1076-1077 的 `resume_interrupted_pipelines()`。
- **规则与实证**：
  - L979 要求 `_extraction_semaphore` 同时限制锁连接占用，业务 SQL 仍走另一 Session。
  - 紧接着的片段一进来就 `lock_db = SessionLocal()`，`FOR UPDATE NOWAIT` 之后 `create_task`，返回 `"started"`，并写明此处不得关闭。锁要到协程 `finally` 里的 `claim_db.close()` 才释放。
  - 现码信号量是 3，且只包住提取正文：`extraction_pipeline.py:20-21`、`:99-102`。`run_audit_with_limit`（`:88-95`）不进这把信号量。`audit_only=True` 的恢复因此完全不受「同时 3 路」限制。锁在进信号量之前就已经借出。
  - 连接池是 `database.py:11-14` 的 `pool_size=10`、`max_overflow=20`，最多 30 条连接。`resume_interrupted_pipelines()` 在事件循环里同步遍历并调用这个同步 helper。`create_task` 只入队，要等这次循环让出事件循环才会执行。第 31 次 `SessionLocal()` 会把事件循环堵在借连接上，前面那些持锁任务无法跑到 `commit/close`。空闲超时被本事务设为 0，数据库不会替这次占用放锁。
  - 结果是已提交的 `report_id` / `task_id` 还在，`dispatch_state` 停在 `pending`，客户端按原 ID 轮询，流水线不会结束。定向 PG 测试里的 fake 会立刻 `commit()` 并 `close()`（计划约 L898-903），所以仍然能绿。
- **为何不是新的阻断编号**：主路径不会 fail-open，也不会在唯一约束冲突后静默再建一份 `Report`。它属于状态机自相矛盾：说明句要求信号量限制锁连接，代码片段却先借连接再调度。执行者必须临场选一种，定向测试仍可能变绿。按本文口径这是同轮应补，但只要它还在，准入就不是 `GO`。
- **修法**：在 `SessionLocal()` 之前先占一个覆盖提取和 `audit_only` 的并发槽，借不到槽就不要借连接。槽位和 `claim_db.close()` 放在同一个 `finally`。`resume_interrupted_pipelines()` 每调度一份报告就要让出事件循环，不能在同步循环里连续借到池上限。helper 若因此改成 `async`，计划 L626、L746、L906、L912 的调用和断言，以及 HTTP #2、MCP 上传里的调用，都要改成 `await`。不要为了绕过这点再引入持久化 `scheduled`。补一条会失败的测试：槽位未拿到时，已借出的连接数不增加。

### 9.3 不阻断项（与 I-12 同一次修订写入，不单开复审）

- **N-4 列表预加载。** 计划 L1214 要求 `options(joinedload(Report.fund))`，同时又禁止第二次 `.join(Fund)`。`filter_reports_query` 在非空白名单时已经 `join(Fund)`（`data_access.py:39`）。已有 join 时改用 `contains_eager(Report.fund)`，没有 join 时再用 `joinedload`。
- **N-5 同秒翻页的全集。** L1194-1202 的两次请求没有 `fund_code`，断言并集恰好是这两行。L1205 又说不得依赖全库只有两行。把 `fund_code=000001` 写进这两次请求。
- **N-6 空基准 URL。** 全局约束 L22 要求 `APP_DEBUG=False` 且 `INTEGRATION_WEB_BASE_URL=""` 时 `workbench_url` 为 `null`。L1205 只说「写成参数化断言」。列表、摘要、问题和上传都应调用现成的 `build_workbench_url()`，并贴出这条断言。
- **N-7 `as Report` 行号。** 计划 L1645 写的是 `audit.spec.ts` 第 244、289、332 行。当前三处 `as Report` 在第 262、307、350 行。`formatExtractLog.spec.ts:11` 的 `baseReport()` 仍然对。
- **N-8 单飞函数放在哪个模块。** L255 与 L510 把行锁单飞放进 `integration_idempotency.py`。L626、L746、L896、L906 却 patch / 调用 `integration_service` 上的 `SessionLocal` 与 `try_schedule_idempotent_pipeline`，L1077 也从 `integration_service` 局部导入。符号和 `SessionLocal` 必须挂在被 patch 的那个模块上，否则测试会去连真实库。另外 L516 把 `find_idempotent_upload()` 写成返回 `None`，L952 又说同 key 不同 hash 抛 409。HTTP 行为以测试为准：函数要么抛 `HTTPException(409)`，要么只由调用方抛 409，签名说明与 L952 只留一种。

### 9.4 复审准入清单（ITERATE → GO 出口）

1. `I-12` 写入 Task 2：先占并发槽再 `SessionLocal()`；`audit_only` 使用同一槽；resume 每份报告都让出事件循环；槽位未拿到时不增加已借出连接，并且这是一条会失败的测试。不恢复持久化 `scheduled`。
2. `N-4`～`N-8` 可在同一次修订里写入，不单开复审轮次。
3. 聚焦复审只审 §9.2。通过后才按 Task 0→10 开工。Task 10 若未配置 `TEST_PG_DATABASE_URL`，锁竞争仍标 `BLOCKED`。

### 9.5 本轮判定

**`ITERATE`。** 无新增阻断，也没有要求推翻 13 端点、共用服务层或结构化高亮。I-12 使「信号量限制锁连接」和「先借连接再 `create_task`」不能同时成立。按片段原样实现时，待恢复报告多于连接池上限会把已提交身份留在 `pending`，客户端对着原 `task_id` 轮询不到完成。

### 9.6 十五项核对

| # | 检查 | 结果 | 证据 |
| --- | --- | --- | --- |
| 1 | 已有路由只扩展、不重复注册 | 通过 | `integration.py` 已是 #1/#11/#3；`main.py:253` 前缀 `/api`；计划 L18 禁止再注册 |
| 2 | 报告级读取先鉴权，列表空 200 | 通过 | 计划中的 `require_report_access` 与收缩白名单测试；`data_access.py:33-50,78-82` |
| 3 | 上传幂等、冲突、失败不建第二份、Redis | 通过 | 计划 L592-761、L932-952；迁移头 `f4a1c2e8b901` |
| 4 | 重试与 resume 共用原 ID，且不会把客户端晾在永远完不成的会话上 | 不通过 | 原 ID 与缺省建会话写在 L959-1079；L979 与 L997-1036 让锁先于信号量占满 `database.py:11-14` 的 30 条连接 |
| 5 | HTTP/MCP 各用一种与线上一致的字节函数；空页成功；单条超限才 `ValueError` | 通过 | 计划 L59-111、L403-424 |
| 6 | 报告/问题复合游标，章节用 offset，同秒两页 | 通过 | 计划 L71-109、L1184-1202、L1343-1370。全集未限定 `fund_code` 见 N-5 |
| 7 | 上传 HTTP 与 MCP 都是 `async def`，不套 `to_thread` | 通过 | 计划 L1081、L1595 |
| 8 | `completed` 强制 `progress_pct == 100`，含标准模式 0.8 | 通过 | 计划中的读模型测试；现码 `audit_pipeline.py:910` 写 0.8，`:1016` 的 `complete_task` 不改进度 |
| 9 | `tools/list` 与 `tools/call` 都用 Scope 交集 | 通过 | 计划 L149-158、L1552-1597；`memory:read` 最低 level 3（`api_key_service.py:31-33`） |
| 10 | 回写/重跑 schema 含 `report_id`，缺参在 handler 之前失败 | 通过 | 计划 L1565-1583、L1608；HTTP 体 `schemas/integration.py` 没有 `report_id` |
| 11 | 集成夹具不打真实 Redis；限流用独立 fake | 通过 | 计划 L214-216、L248；Phase 1a 的超额拒绝仍在 `test_phase1a_api_keys.py` |
| 12 | 高亮结果、回跳和未命中文案一致 | 通过 | 计划 L168-183、L1753-1775、L1853-1871、L1944-1979 |
| 13 | Phase 1a 延期项对准当前源码，不删历史 JSON 循环 | 通过 | 现码 `:269-272` 是 carry-over，`:315` 才是跳过 persist；计划只改后者 |
| 14 | 占位语 | 通过 | 全文无 `补充：`、`TBD`、`TODO`、`类似`、`适当处理`。仍有未贴断言的说明句，见 N-6 |
| 15 | §3.3 #1–#13、§3.5、§6 #2–#4、D11 都有任务 | 通过 | #1–#13 在 Task 1–6；MCP 与工作台在 Task 6–9；绝对 URL 或 `null` 在 L22。空 URL 测试还没贴进步骤，见 N-6 |

## 10. 第四轮聚焦复审（2026-12-14，补审 §9.2，Owner 裁定）

**性质与授权**：本节是**补审**。第三轮判 `ITERATE` 后，控制器自核 §9.4 出口项即裁定 GO 开工，未执行 §9.4-3 要求的独立聚焦复审；实现已先于本轮完成（实现仓 `feat/fund-report-phase1b-integration-workbench` HEAD `3cf5987`，Task 0–10 落地并过整支终审）。Owner 于 2026-12-14 裁定补审本轮，以闭合准入记录。本轮不追溯豁免时序偏差，只在独立核验后给出准入终态。

**范围**：严格按 §9.4-3「聚焦复审只审 §9.2」——只审 I-12 锁连接区，不重开 B-1、I-1～I-11、N-4～N-8（N-8 仅核 I-12 调用链的 patch 归属）。独立评审席只读核验计划正文 + 实现交叉核对；未跑测试套件/真机/浏览器/DB 探针，PG 结论全部引证据回执。控制器另亲核占槽顺序、槽满测试、resume 让出、`scheduled` grep、PG 证据五处承重锚点。

**逐条判据（§9.4-1）**：

| # | 出口项 | 结果 | 证据（计划=workbench.md，实现=数字员工@3cf5987） |
| --- | --- | --- | --- |
| 1 | 先占并发槽再 `SessionLocal()`；`audit_only` 同一槽 | 达成 | 计划:1195-1196 `async with _PIPELINE_SLOT_SEMAPHORE:` 后才 `SessionLocal()`；同一槽覆盖 audit_only 计划:1154/:1276，`_execute_claimed_pipeline` 槽内分派:1178-1189。实现 `integration_idempotency.py:87-88/:114-120/:136-137` |
| 2 | resume 每份报告让出事件循环 | 达成 | 计划:1274；实现 `extraction_pipeline.py:223` 循环体末 `await asyncio.sleep(0)`，:158-187 短批量查询后即 `db.close()`，循环内只调非阻塞入队:205 |
| 3 | 槽满不借连接，且是会失败的测试 | 达成 | 计划:832-888 参数化（待提取/审核中）:833，槽占满:876 `opened==[]`、:875 `not task.done()`，放槽后:882 `len(opened)==1`、:888 `not sem.locked()`；实现 `test_phase1b_upload_audit.py:323-379` 逐字一致。静态推理：旧「先借连接再占槽」顺序下协程必已执行 tracked_session，`opened==[1]`，:876 必败——真实会失败的测试 |
| 4 | 不恢复持久化 `scheduled` | 达成 | 计划:1152 `dispatch_state` 仅 pending/done、:1120；实现 grep `"scheduled"` 仅 2 命中（`integration_idempotency.py:140/161`，内存入队返回值），无持久化写入 |
| 5 | helper async 化后调用点 await/patch 归属正确 | 达成 | 拆为同步非阻塞 `schedule_idempotent_pipeline`（0 DB 连接）+ async `claim_and_run_idempotent_pipeline`。HTTP #2 `routers/integration.py:80/:94`→`integration_service.py:551/:562/:416/:360`；MCP `mcp_tools.py:224/:238/:211-217`；resume:205 同步入队正确；测试 patch 全落 `integration_idempotency` 模块，无跨模块错绑 |

**实现与计划的偏离（均判实质等价）**：①修法「槽位与 `claim_db.close()` 同一 finally」字面 → 实现为外层 `async with` + 内层 `try/finally`（计划:1154 自述等价），任何退出路径先 close 后还槽，含异常/取消，无单边泄漏；②修法「helper 若改 async 则调用点 await」是条件句，计划改采同步入队 + 后台 async 认领拆分，避免 HTTP/lifespan 阻塞等槽，出口判据全满足；③命名 `claim_db`→`lock_db` 纯符号差异，旧符号 `try_schedule_idempotent_pipeline` 计划 grep 0 命中，无残留矛盾句。

**Task 10 条件（§9.4-3）**：`TEST_PG_DATABASE_URL` 已配置（独立库 `phase1b_acceptance`），证据 §1.4（`fund-report-phase1b.md:57-64`）exit 0、`2 passed`（两参数化用例）**未 skip**、日志 `pg-singleflight.txt`；`task-10-report.md:29/:114-116` BLOCKED=None。**锁竞争 `BLOCKED` 解除**。

**本轮判定**：**`GO`。** §9.4-1 全部出口项在计划正文达成，实现交叉核对一致，Task 10 PG 条件满足。准入终态由第三轮 `ITERATE` 更新为 `GO`；§9.5 保留为该轮历史记录。

**程序偏差登记（诚实，不豁免）**：§9.4-3「通过后才按 Task 0→10 开工」的时序未被遵守——开工 GO 为控制器自核自授，缺独立聚焦复审。本轮补审闭合的是「准入记录缺独立核验」这一治理缺口，不改变「实现已先完成」的事实，也不追溯豁免该时序偏差。后续里程碑应把「出口清单落入正文 ≠ 准入 GO」作为固定检查：准入 GO 须由独立聚焦复审（或 Owner 显式追认）给出，而非控制器自核。
