# 评审：定期报告数字员工 × HuaAnWork 平台整合规格（v2.0）

- **被评审文档**：`2026-12-13-fund-report-digital-employee-integration-design.md`
- **评审日期**：2026-12-13
- **评审方式**：规格全文阅读 + 对照 `数字员工/backend/app` 源码核对关键声明
- **评审范围说明**：未核对 `HuaAnWork-Desktop` 一侧源码（`runtime.ts`、`manifest.ts`、`automations-store.ts` 等），Phase 2 相关约束（5s 健康检查、64 字符工具名、`ALLOWED_ENV_KEYS`）需单独验证
- **结论**：**有条件通过**——先修订 C1–C3 与 I1–I5，再启动 Phase 1
- **最新结论（2026-12-13，Grok 4.7，见 §9）**：规格 v2.2 **先修订再拆计划**。§8「v2.2 可以通过，可拆 Phase 1a / 1b / 2」不成立

---

## 1. 优点

- 服务端确定性层与 HuaAnWork AI 层边界清晰；`_PIPELINE_OWNED_SOURCES` 隔离外来来源的思路正确。
- 仅 reviewer 持有回写工具 + 服务端 Quote Gate，构成合理的双重门禁。
- 充分复用现有资产：`text_quote_gate.QUOTE_MIN_CHARS=8`、`normalize_quote_text`、`data-node-id`、`routers/issues.py` 状态集合。
- 安全细节周全：24 KiB 分页、`0600` 凭证、内网限制、`realpath` 校验。
- 验收标准可量化且含反例。

## 2. Critical（必须修订）

### C1. 零 LLM 模式改造点画得过窄，存在隐蔽耦合
- 规格只写跳过 `extract_structured_data` 与 `ExtractionDispatcher` 的 LLM 路径；实际 `audit_pipeline.py` 的 `LLM_API_KEY` 判断分散在约 638 / 682 / 795 行（Stage 2.5、Stage 3 传 `llm_client`、通道 C）。
- 未核实通道 U 的 `_extract_ufa_fields` 是否依赖 Stage 2.5/3 产出的 `extracted_data` / `extraction_output`。
- Stage 3 在无 Key 时仍会以 `llm_client=None` 调用 `ExtractionDispatcher.dispatch`，该路径无 LLM 下的稳定性未验证，"10–30 秒"缺乏依据。
- **建议**：
  1. 补"阶段 × 零 LLM 行为"对照表（跑 / 跳过 / 降级）。
  2. 实测 `LLM_API_KEY=""` 的空跑基线，确认通道 U 输入来源。
  3. "10–30 秒"改为待实测目标值。
  4. 明确 `SERVER_ZERO_LLM_MODE=True` 时是否强制忽略已配置的 Key，而非仅依赖 Key 为空。

### C2. 禁用词"剥离"是行为变更，不是搬代码
- 现状：`text_auditor.py` 在 `LLM_API_KEY` 判断**之前**已独立运行 `iter_banned_word_hits`，产出的 `IssueCandidate` 未设 `issue_source`/`highlight_pos`，实际归为 `ai_audit`。
- 改为 `issue_source="banned_word"` 的影响：
  - 历史 `ai_audit` 禁用词问题不会被新来源重跑刷新，会重复；需迁移方案或明确"不迁移"。
  - `analytics_classification`、`export`、前端 `auditPanelClassification` 等依赖来源值的代码未评估，需全仓 grep。
  - 标准模式下，`run_banned_word_scan` 与通道 C 内的禁用词逻辑是否并存须明确，避免重复产出。
- `highlight_pos.nodeId=section_id` 需与 `docx_html_converter` 的 `matched_sec.id`（约 89 行）取值一致，含合并/拆分章节。

### C3. 回写端点缺并发与竞态保护
- `sync_mode="diff"` 把本批未出现的旧"待处理"置"已消除"，与 `result_aggregator` 重跑、用户工作台状态变更存在竞态：用户刚点"已确认"，回写读到旧状态后误置"已消除"；同报告可能被并发回写。
- **建议**：同报告回写加行锁（`SELECT ... FOR UPDATE`）或 Redis 分布式锁；消除使用 `UPDATE ... WHERE status='待处理'`；同 `(report_id, issue_source)` 并发时串行化或返回 `409`。
- D5 保护集合 `{已确认, 已驳回, 已忽略, 已修订, 已关闭}` 未含"已消除"。而 `routers/issues.py:37` 允许"已消除→已确认"人工恢复。须明确：本批再次命中"已消除"旧行时，是复活为"待处理"、保持不动，还是新建。

## 3. Important（实施前修订）

### I1. 鉴权与权限模型缺口
- 用户被禁用/角色变更的即时生效（是否有缓存）未说明。
- 限流键用 `key_prefix`（12 字符）可能碰撞，建议用 `key_id`。
- `last_used_at` 节流间隔未给定。
- `memory:read` 导出全部 `confirmed` 记忆，未按 `allowed_fund_codes` 过滤，有越权泄露风险；建议裁剪或限管理员。
- `ALLOW_SELF_SERVICE_API_KEYS` 默认值未写，建议默认 `False`；自助 Key 的 scope 上限与最大有效期需约束，`issues:write_external` 不应允许自助申请。

### I2. Quote Gate 复用语义不完整
- 现有 `quote_gate(issue, section_full_text)` 返回 `(bool, reason)`；`original ⊂ quote` 校验与偏移映射是扩展原函数还是新增包装，需明确。
- `normalize_quote_text` 折叠空白，规范化偏移与原文偏移不一致，需复用 `text_banned_word_hits._normalize_with_map` 一类映射；映射失败时降级为仅记录 `quote`，不记录偏移。
- 拒绝原因枚举需列全：`section_not_found`、`quote_too_short`、`dropped_quote_mismatch`、`original_not_in_quote`、`duplicate_in_batch` 等。
- 8 字符门槛对错别字要求足够长的上下文句，须写入 `@fund-typo` 提示词约束，否则拒绝率偏高。

### I3. 前端高亮的 DOM/XSS 风险
- 需处理：`quote` 跨多个 DOM 节点（行内标签、表格单元格）、重复命中、空白规范化与 DOM 文本不一致。
- 须规定降级：定位失败时仅滚动到章节并提示。
- 前端单测覆盖跨节点与重复命中。

### I4. 深链接与配置
- `INTEGRATION_WEB_BASE_URL` 默认 `localhost:5173` 对生产不安全；生产未配置时 `workbench_url` 应为空，而非回落 localhost。
- `?issueId=` 深链接需登录态，须说明未登录时登录后是否保留 `issueId`。

### I5. 工作量与迁移风险低估
- Phase 1 范围过大（迁移、鉴权、零 LLM、13 端点、回写引擎、MCP、前端），5–6 人日偏乐观；建议拆为 1a（零 LLM + 禁用词 + 回写 + 鉴权）与 1b（只读端点 + MCP + 前端）。
- 新增来源值对导出、统计、分析看板的影响未列入改动清单。
- Alembic 迁移需说明回滚方式。

## 4. Minor

- "6 个原子 Scope"的描述顺序与 §3.3 端点表需核对一致。
- 端点耗时指标标注为目标值并说明测量条件。
- D8 `import.meta.url` 上溯 4 层定位 `{profileDir}` 较脆弱；建议同时支持显式可校验路径，找不到时报明确错误。
- 自实现 `POST /mcp` 需补协议一致性测试，并说明会话/流式能力范围。
- 验收 1"无外发 LLM 请求"需给出验证手段（网络层拦截或日志断言）。
- 状态集合应引用 `routers/issues.py` 的 `VALID_STATUSES`，避免手写重复。

## 5. 行动清单

| 优先级 | 项 | 产出 |
| --- | --- | --- |
| P0 | C1 | 零 LLM 阶段对照表 + 空跑基线实测 |
| P0 | C2 | 来源值影响面清单 + 历史数据处理决策 |
| P0 | C3 | 回写并发/锁方案 + "已消除"行处理规则 |
| P1 | I1–I2 | 鉴权缺口决策、Quote Gate 接口与拒绝原因枚举 |
| P1 | I3–I5 | 高亮降级策略、URL 配置策略、Phase 1 拆分与迁移回滚 |
| P2 | Minor | 随修订顺带处理 |

## 6. 后续

1. 按上述清单修订规格得到 v2.1。
2. 修订后进行复审，或直接拆解 Phase 1 实施计划。
3. 另行核对 `HuaAnWork-Desktop` 侧源码以验证 Phase 2 约束。

---

## 7. 第二轮复审（针对 v2.1）

- **被评审版本**：规格 v2.1（根据上文评审意见修订）
- **复审范围**：① 上文 C1–C3、I1–I5 的关闭情况；② 对照 `数字员工` 与 `HuaAnWork-Desktop` 源码核对新增声明；③ 核对 Phase 2 约束
- **结论**：Phase 1a / 1b 可通过，可拆实施计划；Phase 2 需先修订 2 个 Important + 若干 Minor 再开工

### 7.1 上轮评审项关闭情况

| 项 | 状态 | 复审说明 |
| --- | --- | --- |
| C1 零 LLM 阶段对照 | ✅ 关闭 | 对照表完整，改为"目标 + 空跑基线"。`channel_u_service.py:165` 仅读 `parsed_structure["sections"]`，不依赖 Stage 2.5/3，与规格一致 |
| C1 额外发现 | ✅ 属实 | 已核实 `audit_pipeline.py` 手工路径（约 611–619 行）写入的 `parsed_structure` 缺 `"sections"`，而 `extraction_pipeline.py:257` 有。此缺口会让回写端点在 `audit_only=False` 报告上无章节可校验，规格把它列为 Phase 1a 修复项是对的 |
| C2 禁用词来源 | ✅ 关闭 | 影响面清单已覆盖 `analytics_classification.py`（`SOURCE_LABEL_MAP`）、`analytics_metrics.py`（`ROBOT_DIMENSIONS`）、前端 `classifyIssue`。历史数据不迁移的决策合理 |
| C3 并发与复活 | ✅ 关闭 | 两级锁、`WHERE status='待处理'` 原子消除、`已消除→reopened` 规则清晰；`HUMAN_PRESERVED_STATUSES` 与 `routers/issues.py:31` 一致 |
| I1 鉴权 | ✅ 关闭 | `get_current_user` 每次查库属实（`security.py:51-78`），即时生效成立；`memory_service` 确无基金维度，限 `admin/rule_admin` 合理 |
| I2 Quote Gate | ✅ 关闭 | 旧签名不动 + 新校验器 + 7 种枚举，完整 |
| I3 / I4 前端 | ✅ 关闭 | `router/index.ts` 的 `redirect: to.fullPath` 与 `LoginView.vue` 的回跳属实；补相对路径守卫是有效加固 |
| I5 拆分与回滚 | ✅ 关闭 | 1a/1b 拆分合理 |

### 7.2 Phase 2 约束核对结果（HuaAnWork-Desktop）

| 规格声明 | 核对结果 |
| --- | --- |
| `HEALTH_TIMEOUT_MS = 5_000`，覆盖 TCP 就绪 + MCP 挂载 | ✅ `runtime.ts:23`，且挂载与 TCP 共用同一 deadline（约 437 行） |
| 子进程 env 仅 `ALLOWED_ENV_KEYS` + `AGENT_*` | ✅ `runtime.ts:31, 574-586`。**但推论有误，见 P2-1** |
| MCP 单次调用超时 60s、`serverName` ≤ 32、公开名 ≤ 64 | ✅ `mcp-client/src/index.ts:37-40` |
| manifest 严格白名单键 | ✅ `manifest.ts:40-58`；`tools.mode` 取值 `none/http/mcp/both` |
| 包在 `{profileDir}/agents/<slug>` 目录直接执行 | ✅ `runtime.ts:232` 用 `join(packageDir, entry)`，无临时拷贝，`import.meta.url` 上溯 4 层成立 |
| 包子会话中自带 MCP 工具在 `ask` 档自动放行 | ✅ `policy.ts:477-480` 对 `huaanworkPackageChildSessions` 标记 `packageRuntime` 放行，验收 #5 成立 |
| Bridge 在 `workspace-write` 沙箱内运行 | ✅ `runtime.ts:485-488`；沙箱只约束文件写，网络不在其词表内；`cwd = workspaceRoot`，`realpath(process.cwd())` 校验可行 |
| 自动化无人值守白名单不含 `mcp__*` | ✅ 属实，但只约束 `kind='agent'`，对 `script` 型不适用（见 P2-2） |
| 团队命名 `mcp__<slug 截断22>__<8位>__<rawName>` | 基本成立，但数值与规则有误（见 P2-3） |
| reviewer 不被裁剪为只读、可用包自带 MCP | ✅ 团队规格第 48、397 行确认，`write_external_issues` 可由 reviewer 调用 |
| 双盲需 `subagent` 且深度 ≥ 2 | ✅ 团队规格 `maxDepth=2`：主会话→成员→lane 刚好够用 |

### 7.3 新增问题

#### Important

**P2-1. D8 / §4.1 的"显式配置路径优先"在运行时不可达。**
- 运行时以 `[process.execPath, scriptPath]` 启动，没有自定义参数；`buildChildEnv` 只透传 `ALLOWED_ENV_KEYS`，以及 host 注入的 `AGENT_*`（仅 `AGENT_MCP_HOST/PORT`）。用户自设的环境变量进不了 Bridge。
- 所以"优先读取显式传入的环境变量/启动参数"是死分支。
- 锚点描述也不准：`agent.json` 在 `server.mjs` 的上两级（包根目录），不是"同级/上层"。
- **建议**：
  1. 删除显式路径分支，只保留 `import.meta.url` 推导。
  2. 精确校验：`dirname/../../agent.json` 存在且 `slug` 等于预期，`basename(up3) === 'agents'`，否则 fail-closed 并给出中文指引。
  3. 同时写明 Bridge 必须监听 `AGENT_MCP_HOST` / `AGENT_MCP_PORT`，路径为 `/mcp`（`host.ts:1106` 用 `http://127.0.0.1:{port}/mcp` 挂载）。规格目前只写了 `node:http`。

**P2-2. §4.3 自动化脚本的运行环境没有设计。**
- `script` 型自动化由 `runScript` 执行 `bash -lc <command>`（Windows 用 `pwsh`），不在智能体包沙箱内，`cwd` 是工作区根，没有 `AGENT_*`，也不经过 MCP。
- 规格里的 `fund-audit-daily-brief.mjs` 和 `fund-audit-health-check.mjs` 因此有 4 个未定义项：
  - 脚本文件放哪里。
  - 命令怎么写。`bash -lc` 下 `node` 不一定在 `PATH`，规格没有给出依赖或回退方案。
  - 脚本如何找到 `{profileDir}/fund-audit-client.json`。它没有包路径可以推导，需要约定固定位置或配置方式。
  - 输出受 `clipOutput` 限制，且按"连续无输出"超时。
- 健康巡检的告警语义也没定：需要约定非 0 退出码表示异常，才会让运行记录标为 `error`。
- 每 30 分钟一次的巡检会产生 48 条运行记录/天，建议改为每小时，或确认运行记录的保留上限。
- **建议**：补一小节"脚本自动化契约"，写清上述四点，并说明脚本直连 HTTPS（不经过 Bridge）。

#### Minor

- **P2-3. 工具名长度规则不准。** `write_external_issues` 有 21 个字符，超过规格声明的 "rawName ≤ 19"。按 `mcp__` + (slug + `__` + 8 位后缀) + `__` + rawName 计算，reviewer 最长公开名为 51，不是 48；`fund-compliance` 最长为 50，不是 51。全部仍小于 64。另外，团队规格明确超长不会被拒绝，只会规范化并加哈希，所以这条是"建议"，不是硬约束。请修正数字，并去掉"rawName ≤ 19"的说法。
- **P2-4. D9 对 `@typo-check` 的措辞有歧义。** D9 写的是 `@typo-check` / `@fund-typo` 都支持双模，但 Phase 2 只交付 `fund-typo`。`typo-check` 是内置包（`agent-packages/typo-check`），其 `tools.mode` 为 `none`。建议明确：不改动 `typo-check`，`fund-typo` 复制其规则与 lane 提示词，并记录两边规则需要同步。
- **P2-5. 内网校验口径。** §4.1 写"RFC1918/内网域名"，域名无法静态判定内网，还有 DNS 重绑定风险。建议对齐 `huaanwork-policy` 的 `isLanEndpoint`（回环、私有 IP、`.local`），对域名做一次解析并校验解析出的 IP。
- **P2-6. 四包共用内核的打包一致性。** 每个包目录自成一体，不能跨包 import，"公共内核"只能复制进 4 份 `server.mjs`。请补一个构建脚本和一致性校验（内核哈希相同），并确认每个文件小于 25 KiB。
- **P2-7. 凭证初始化边界。** `init-fund-audit-client.mjs` 必须由用户在包沙箱外手动运行，不应由智能体调用。请在规格里写明，以及 API Key 如何分发给每个用户（按 D7 只能由管理员签发 `issues:write_external`）。
- **P2-8. 角色映射。** 系统角色含 `auditor`、`fund_accountant`、`reviewer`、`rule_admin`、`admin`（`admin.py:79`）。§3.2 表里"最低角色 `auditor`"需要对照 `rbac.py` 的层级，确认 `fund_accountant` 是否应能签发只读 Key。
- **P2-9. 标准模式下禁用词的开关。** 当前文字审核整体受 `LLM_API_KEY` 和通道 C 开关约束（`audit_pipeline.py:795`）。独立的 `run_banned_word_scan()` 要有自己的启停条件（例如通道 C 关闭时是否仍执行），否则标准模式会出现行为变化。

### 7.4 建议的下一步

1. Phase 1a / 1b 可以直接拆实施计划。
2. 修订规格：修正 P2-1、P2-2（Important），顺带处理 P2-3 至 P2-9，得到 v2.2。
3. Phase 2 开工前不需要其他前置条件。

### 7.5 复审局限

- 本次只做了静态读码核对，没有运行服务端或桌面端，"10–30 秒"的目标仍需 Phase 1a 的空跑基线验证。
- `rbac.py` 的角色层级、`isLanEndpoint` 之外的网络策略，以及 `result_present` 的 Artifact 链接渲染没有逐项核对。

---

## 8. 第三轮复核（针对 v2.2）

- **被评审版本**：规格 v2.2（修订记录含 P2-1～P2-9 与 Artifact 深链接）
- **复核方式**：逐项对照源码核对 v2.2 新增和改动的声明
- **结论**：**v2.2 可以通过，可拆 Phase 1a / 1b / 2 实施计划。** 下面 1 个 Important 安全项建议在 Phase 2 开工前补进规格，其余为措辞与一致性问题，不阻塞实施

### 8.1 已核实属实的声明

| 声明 | 核对结果 |
| --- | --- |
| `ROLE_HIERARCHY`：`admin 4 / rule_admin 3 / reviewer 2 / auditor 1 / fund_accountant 1` | ✅ `rbac.py:12-18` |
| 通道开关 U/B/C fail-open、仅值为 `"false"` 才关闭 | ✅ `audit_pipeline.py` 的 `_read_channel_flags`，新增 `audit_channel_banned_words_enabled` 沿用同一语义是自洽的 |
| `AUTOMATION_SESSION_RETAIN_LIMIT = 20`、`OUTPUT_MAX_CHARS = 32 * 1024`、`hourly` 调度类型 | ✅ `automations-store.ts:54, 520, 173` |
| 脚本退出码非 0 → 运行状态 `error` | ✅ `automations-host.ts:627` |
| 打包 `isLanEndpoint` 不解析 DNS | ✅ 与此前核对一致 |
| 团队 `artifactFormat: 'markdown' \| 'html'`，默认 markdown | ✅ 团队规格第 232 行 |
| HTML Artifact 使用 `<iframe sandbox="allow-scripts">`；外部 HTTP/HTTPS 链接由系统打开 | ✅ `ArtifactHtmlView.tsx:112`；`dsh-plugin-huaanwork/README.zh.md` 的"外部 HTTP、HTTPS 与邮件链接由操作系统打开" |
| 公开工具名长度 `17 + len(slug) + len(rawName)`，四包为 45 / 50 / 43 / 51 | ✅ 按各包最长 rawName 重新计算，全部吻合 |
| `.huaanwork` 主目录名、`desktop` profile 名 | ✅ `product-identity.ts:22`、`profile.ts:84` |

### 8.2 问题

#### Important

**R3-1. 凭证文件可被智能体读取，规格没有说明这个残余风险。**
- 四个包的基础工具集包含 `read_file` 和 `bash`（`runtime.ts:153-188`）。沙箱的 `workspace-write` 只限制写入，不限制读取工作区外文件。
- `@fund-compliance` 与 `@fund-typo` 会把报告正文读进模型上下文。报告里被植入的指令（提示注入）可能诱导智能体读取 `{profileDir}/fund-audit-client.json`，把 `apiKey` 带进对话或回写内容。Bridge 的脱敏只覆盖 Bridge 自己的输出，管不到智能体直接读文件。
- 配置文件里是同一把 Key。如果用户是 reviewer 以上并持有 `issues:write_external`，四个包共用的就是带写权限的 Key。
- 本次没有核实策略层（`policy.ts`）是否会拦截对 profile 目录的读取，所以不能断言有此保护。
- **建议**：
  1. 在 §4.1 补一节"威胁与残余风险"，明确写出这个风险。
  2. 缓解措施可选：给 reviewer 的写回 Key 设更短有效期（例如 30 天）；`fund-recon`/`compliance`/`typo` 使用独立的只读 Key，写回 Key 只配置给 `fund-reviewer`（配置文件按包分条目）；服务端对 Key 做来源 IP 绑定或异常告警（已有 `last_used_ip`）。
  3. 先核实 `policy.ts` 对 profile 目录读取的约束，再决定是否需要补充提示词硬约束（禁止读取凭证文件）。

#### Minor

- **R3-2. DNS 重绑定防护的说法过强。** §4.1 称"`dns.lookup` 校验全部解析 IP + `redirect: 'error'` 可防 DNS 重绑定"。校验后 `fetch` 会再次解析域名，攻击者仍可在两次解析之间切换，所以这只是降低风险，不是彻底防住。`redirect: 'error'` 防的是重定向，与重绑定无关。要真正防住，需要把校验过的 IP 固定到连接（用 `node:http(s)` 的 `lookup` 选项）。建议改为"推荐只用内网 IP 或 `.local`，域名为受限的可选项"，并如实写明残余风险。
- **R3-3. 初始化脚本如何确定 `{profileDir}` 没有写。** §4.3.1 的 `init-fund-audit-client.mjs` 在沙箱外手动运行，需要知道 profile 目录，规格只给了平台默认路径。建议增加 `--profile-dir` 参数，并在默认路径不存在时报错，不要静默创建。
- **R3-4. 巡检次数与保留数的关系说错了。** 规格写"每日 24 次，匹配 `AUTOMATION_SESSION_RETAIN_LIMIT = 20` 保留窗口"，24 大于 20。实际上每个任务只保留最近 20 条运行记录，约 20 小时，不算"匹配"。结论（改为每小时）仍然合理，只需改措辞。
- **R3-5. 脚本失败通知依赖用户设置。** `notifyOnJobFailure` 是用户在设置里的开关（`setup-wizard`），不是自动触发。规格应改为"若用户开启任务失败通知，则触发原生通知"，否则巡检异常可能无人知晓。
- **R3-6. "零依赖兜底"并不零依赖。** POSIX 兜底方案用了 `curl` 加 `python3`/`awk`，macOS 不一定预装可用的 `python3`。建议要么限定只用 `curl` + `awk`，要么去掉"零依赖"的措辞。
- **R3-7. 阶段归属不一致。** Phase 1b 交付自动化脚本，而安装这些脚本的 `init-fund-audit-client.mjs` 在 Phase 2。建议把脚本交付挪到 Phase 2，或在 1b 里先交付 init 脚本的安装部分。
- **R3-8. D11 的表述有误导。** 规格写"主交付改用 markdown"，实际团队默认值已经是 markdown。真正要写的是"不得覆盖为 html"。另外 Markdown 无法呈现 v2.0 设想的 KPI 视觉效果，建议在 §4.3 说明这个取舍是有意为之。
- **R3-9. Node 版本要求。** "系统 `node` ≥ 22"没有依据，使用原生 `fetch` 和 `FormData` 的话 ≥ 18 就够，建议写明理由或放宽。

### 8.3 建议的下一步

1. 补充 R3-1（`§4.1` 威胁与残余风险），其余 Minor 修订时顺带处理，得到 v2.3 即可，不需要再做一轮完整评审。
2. 同时开始拆 Phase 1a 实施计划，两件事互不阻塞。
3. 复核局限：这一轮仍是静态读码；`policy.ts` 对工作区外读取的约束、macOS 打包态实际的 profile 路径，没有实际运行验证。

> 本节「可以拆 Phase 1a」的建议已被 §9（Grok 4.7）推翻，以 §9 为准。

---

## 9. 第四轮复核（针对 v2.2 与 §7–§8 的结论）

- **评审模型**：Grok 4.7
- **评审日期**：2026-12-13
- **被评审版本**：规格 v2.2，以及本文 §7、§8 对 v2.1 / v2.2 的关闭意见
- **复核方式**：对照 `数字员工/backend/app` 与 `HuaAnWork-Desktop` 源码，核验规格合同与既有评审结论是否成立。静态读码，未运行服务端或桌面端
- **结论**：**v2.2 不能直接拆实施计划。** 先修订 G4-1～G4-5，再拆 Phase 1a / 1b / 2。G4-6 在 Phase 2 前写入，不阻塞 Phase 1a 的服务端合同。§8「v2.2 可以通过；Phase 2 开工前只补 R3-1」不成立

### 9.1 必须先改的规格问题

#### Critical

**G4-1. 零 LLM 的 diff 会清掉所有未再检出的待处理流水线问题，不只是历史禁用词。**

- 规格 D2 / §3.1 把重跑影响写成「旧 `ai_audit` 禁用词自然置已消除，并写入 `banned_word` 新行」。
- `result_aggregator.py:108-114` 的 diff 不看来源子类型。合并键未再出现、状态为「待处理」、且 `issue_source` 属于 `_PIPELINE_OWNED_SOURCES`（现状为 `ai_audit`、`data_validator`、`rule`）的行，一律改为「已消除」。
- 零 LLM 跳过通道 C 后不再产生新的 `ai_audit`。待处理的 LLM 合规、错别字、交叉审校会和旧禁用词一起被消除。禁用词与其他文字问题共用来源值，按来源集合无法只淘汰禁用词。
- 通道 B 用 LLM 的 `extracted_data` 做跨期净值/份额校验（`db_validator.py:61-67`，`audit_pipeline.py:766-768`）。规格要求零 LLM 跳过 B。通道 U 自己的消除明确不碰 DBValidator 行（`channel_u_service.py:216-219`），随后的全量 diff 会把这层保护盖掉。这是 D10 夜间扫描的生产路径。
- diff **不会**改写「已确认 / 已驳回 / 已忽略 / 已修订 / 已关闭」。工作台状态机里「已消除」只能再到「已确认」（`issues.py:37`），这些待处理问题不能从界面恢复成待处理。
- **建议**：消除范围限于本次确实跑过的规则；通道 B 未跑时保留其待处理行。规格写明待处理的非禁用词 `ai_audit` 是保留、归档，还是必须等 HuaAnWork 回写之后才允许服务器重跑。

**G4-2. `force_rerun` 会物理删除已确认的流水线问题，规格又把它交给 level-1。**

- `result_aggregator.py:75-79` 的 `mode="replace"` 按来源删除，没有状态条件。`audit_pipeline.py:946` 在 `force_rerun` 时走该模式。已确认的 `ai_audit` / `data_validator` / `rule` 会被物理删除。
- 现有路由因此要求 `rule_admin`（`reports.py:577-585`，level ≥ 3）。
- 规格 §3.3 把 `POST .../audit` 的 `force_rerun` 放在 `reports:audit` 上，最低角色是 `auditor` / `fund_accountant`（level ≥ 1）。验收第 2 条只要求回写的 `huaanwork_*` 在 `force_rerun=true` 后仍为「已确认」。这些来源不在删除范围内，验收会通过，已确认的通道 U 与文字问题已经被删掉。
- **建议**：集成重跑默认只用 diff。`force_rerun` 继续要求 `rule_admin`，并写明它会删除该来源下包括「已确认」在内的全部流水线行。验收同时断言一条已确认的 `data_validator` 和非禁用词 `ai_audit` 仍在。

**G4-3. D11 的相对深链接在 Markdown 结果页不可点击。**

- 规格 D11、§4.3、验收第 5 条要求主交付写入 `/audit/{reportId}?issueId={issueId}`。
- `deepseek-harness/packages/client/ui-primitives/src/markdown/render.tsx:53-67` 的 `sanitizeUrl` 只保留 `http:` / `https:` / `mailto:`。相对路径进入 `new URL()` 会抛错，返回空字符串。同文件 `renderSafeLink`（约 542–544 行）在空链接时只渲染纯文本，不产生 `<a>`。
- HTML Artifact 的 `<iframe sandbox="allow-scripts">` 打不开外链，这点 §8 属实。团队默认 `artifactFormat` 已经是 markdown。绝对 `https://工作台/audit/{id}?issueId=` 可以由系统浏览器打开。
- **建议**：Artifact 只写 `INTEGRATION_WEB_BASE_URL` 拼出的绝对 URL；基准 URL 为空时改为不可点的问题编号。D11 改为「禁止把主交付改成 html；链接必须是绝对 HTTP(S)」。

#### Important

**G4-4. 「dns.lookup 全部 IP + redirect: 'error'」防不住 DNS 重绑定。** §8 把这件事记为 Minor（R3-2），严重度偏低。规格 §4.1 在可选域名路径上先 `dns.lookup({ all: true })`，再让 `fetch` 按主机名连接。两次解析之间可以把域名指到公网，带 `issues:write_external` 的 Key 会发到攻击者服务器。`redirect: 'error'` 拒绝的是重定向。`isLanEndpoint`（`network.ts:53-68`）本身不解析 DNS，字面内网 IP 与 `.local` 的口径是对的。合同应默认只允许字面内网 IP；若允许域名，用 `node:http(s)` 的 `lookup` 把已校验 IP 钉死。

**G4-5. 自动化脚本的 cwd 与凭证环境变量接不上宿主。** §8 将 P2-2 标为关闭，过早。`automations-host.ts:889-891` 以 `admission.root` 为 cwd 调用 `runScript`；`spawn`（约 539 行）不设置 `env`，宿主不会注入 `FUND_AUDIT_CLIENT_CONFIG`。模板命令必须使用脚本绝对路径。凭证以脚本旁的 `.profile-root` 或平台默认 profile 路径为准。环境变量只作为进程启动前已经存在的可选覆盖。

**G4-6. R3-1 的读取路径比 §8 写的窄，残余风险仍在。** `decide.ts:93-95` 对 `read` / `read_file` 在所有档位都要求路径落在工作区内，profile 下的 `fund-audit-client.json` 会被拒绝。ask 档的普通 bash 返回 ask（`decide.ts:247`），包子会话没有审批界面。`packageRuntime` 只放行该会话已挂载的 `mcp__*`。smart / full 的普通 bash 不做路径检查，可以读到这把 Key。四个包若共用 reviewer 的写回 Key，smart / full 档的提示注入仍能读到它。§4.1 应写成上述实际边界，并把写回 Key 只放进 `fund-reviewer`。这不阻塞 Phase 1a 的服务端合同，但 R3-1 不能按「ask 档也能直接 read_file 读凭证」来写。

#### Minor

- **G4-7.** 「已消除 → 待处理」不在 `issues.py:35-37` 的 `STATUS_TRANSITIONS` 里（「已消除」只能到「已确认」）。规格的 `reopened` 若走 `validate_status_transition` 会被拒绝。§3.4 需写明复活是聚合器直接改状态，不走用户状态机。
- **G4-8.** `@fund-typo` 未传 `report_id` 的本地 DOCX 回退，在 ask 档会撞上包子会话 bash 被拒。带 `report_id` 的 MCP 路径可以绕开。规格不要把本地 DOCX 写成 ask 档默认可运行。
- **G4-9.** §8 已指出、本轮仍成立、且规格 v2.2 尚未吸收的措辞：每小时 24 次对不上保留 20 条；`notifyOnJobFailure` 默认 true，但是用户开关（`settings-bridge.ts` 默认值）；Phase 1b 交付脚本、Phase 2 才交付安装器；「零依赖」兜底用了 `python3`；Node「≥ 22」没有依据；初始化脚本没有 `--profile-dir`。

### 9.2 既有结论可靠性

§7、§8 里下列源码核对可以保留：`ROLE_HIERARCHY`、`get_current_user` 每次查库、`quote_gate()` 旧签名、手工路径漏写 `sections`、通道 U 不依赖 Stage 2.5/3、5 秒健康检查、子进程环境变量白名单、MCP 挂载路径与 64 字符上限、`isLanEndpoint` 不解析 DNS、`typo-check` 的 `tools.mode: "none"`、脚本非 0 退出记为 `error`、`AUTOMATION_SESSION_RETAIN_LIMIT = 20`、`OUTPUT_MAX_CHARS = 32 * 1024`。

| 既有结论 | 本轮判定 | 说明 |
| --- | --- | --- |
| C1 关闭（阶段表完整，sections 缺口属实） | 部分成立 | `audit_pipeline.py:614-622` 确实不落 `sections`；`extraction_pipeline.py:257` 会落完整 `model_dump()`。表里「跳过 B 是因为没有 `extracted_data`」在 `audit_only` 且旧提取结果还在时不成立，也没写 diff 的波及面（见 G4-1） |
| C2 关闭（历史不迁移、重跑自然消除，决策合理） | 不成立 | 机制是全部未再检出的待处理自有来源行，见 G4-1 |
| C3 关闭 | 部分成立 | 外部回写的两级锁、`WHERE status='待处理'`、人工状态集合与 `issues.py:31` 一致。`已消除 → 待处理` 不在用户状态机内（见 G4-7） |
| I1、I2、I3、I4 关闭 | 成立 | 鉴权查库、Quote Gate 旧签名不动、登录 `redirect: to.fullPath` 与相对路径守卫，与源码及规格修订一致 |
| I5 关闭（1a/1b 拆分合理） | 部分成立 | 拆分本身可以保留。1a 的聚合与 `force_rerun` 合同按 v2.2 实施不安全（见 G4-1、G4-2） |
| P2-1、P2-3、P2-4、P2-6、P2-7、P2-8、P2-9 关闭 | 成立 | 路径推导、工具名公式、`typo-check` 不改、角色层级、禁用词独立开关，与本轮抽查一致。P2-6 / P2-7 仍是待实现的规格要求，仓库里还没有对应脚本 |
| P2-2 关闭 | 部分成立 | 退出码、输出上限、保留条数属实。cwd 与凭证环境变量未接上（见 G4-5） |
| P2-5 关闭 | 部分成立 | `isLanEndpoint` 口径属实。防 DNS 重绑定的写法不成立（见 G4-4） |
| R3-1 为 Phase 2 前唯一要补的安全项 | 部分成立 | 方向对，机制写宽了（见 G4-6）。它不是当前最大的洞 |
| R3-2 为 Minor | 部分成立 | 技术判断对，应升为 Important（见 G4-4） |
| R3-3、R3-4、R3-5、R3-6、R3-7、R3-9 | 成立 | 措辞与阶段归属问题仍在，不单独阻塞；修订规格时一并吸收 |
| R3-8 只是「默认已是 markdown」 | 不成立 | 默认格式属实。D11 的相对路径会被 `sanitizeUrl` 丢掉（见 G4-3），Phase 2 验收第 5 条无法通过 |
| 「v2.2 可以通过；1a 可开工；Phase 2 只需补 R3-1」 | 不成立 | G4-1、G4-2 在 Phase 1a；G4-3 在 Phase 2 验收 |

### 9.3 建议的下一步

1. 修订规格得到 v2.3：写清 diff 的消除范围、`force_rerun` 的删除语义和 `rule_admin` 门槛、Artifact 只用绝对工作台 URL、域名重绑定的残余风险与 IP 钉死、脚本绝对路径与凭证查找、凭证读取的实际档位边界。顺带吸收 G4-7 至 G4-9 与 §8 仍成立的 Minor。
2. Phase 1a 验收增加三条：一条待处理的非禁用词 `ai_audit`、一条待处理的通道 B `data_validator`，在零 LLM diff 之后仍为「待处理」；一条已确认的 `data_validator`，在 level-1 Key 调用集成重跑之后仍然存在。
3. Phase 2 验收改为点击绝对 `https://.../audit/{id}?issueId=`，并确认相对 `/audit/...` 不会被当成可点链接。
4. v2.3 写出后再拆实施计划。本轮之后不需要为了这些已核对项再做一轮同等范围的源码复核；空跑耗时基线仍留到 Phase 1a 实测。

### 9.4 复核局限

- 仍是静态读码，没有跑服务端流水线或桌面端渲染。
- 双盲 lane 与 `maxDepth=2` 的深度计数沿用 §7.2 的结论，本轮没有逐行重读 `child-agent.ts`。
- macOS 打包态的实际 profile 路径没有上机验证。
