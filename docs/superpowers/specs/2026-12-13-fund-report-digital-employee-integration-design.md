# 定期报告数字员工 × HuaAnWork 平台整合规格（v2.3）

- **日期**：2026-12-13
- **状态**：已完成第四轮源码复核（§9 G4-1~G4-9 校准及两项源码事实纠偏），闭合 Phase 1a 聚合/权限与 Phase 2 链接/网络/脚本/护栏契约，可拆解 Phase 1a / 1b / 2 实施计划
- **架构模式**：服务端纯规则确定性底座（彻底零 LLM） + HuaAnWork 全 AI 审校与专家团编排 + 原工作台受控回写闭环
- **涉及仓库**：
  - 服务端底座：`数字员工`（`backend/` + `frontend/` 微调）
  - 平台接入载体：`HuaAnWork-Desktop` 生态接入（**`deepseek-harness/` 与 `dsh-plugin-huaanwork/` 核心运行时零改动**）
- **评审记录**：`docs/superpowers/specs/2026-12-13-fund-report-digital-employee-integration-design-review.md`

### HuaAnWork-Desktop 侧源码核实凭据（Phase 2 约束基线）

| 约束项 | 核实结论 | 源码位置 |
| --- | --- | --- |
| 包启动与 MCP 握手总预算 | `HEALTH_TIMEOUT_MS = 5_000`（5 秒），覆盖 TCP 就绪与 MCP 工具挂载 | `dsh-plugin-huaanwork/src/huaanwork-host/agent-package/runtime.ts:23, 437` |
| 子进程环境变量白名单 | `buildChildEnv` 仅透传 `ALLOWED_ENV_KEYS = ['PATH', 'PATHEXT', 'SystemRoot', 'TEMP', 'TMPDIR']` + `AGENT_*`（仅注入 `AGENT_MCP_HOST`/`AGENT_MCP_PORT`，剥离 `HOME`/`USERPROFILE` 与自定义变量） | `dsh-plugin-huaanwork/src/huaanwork-host/agent-package/runtime.ts:31, 432, 574-586` |
| MCP 挂载路径与调用约束 | 宿主以 `http://127.0.0.1:${String(port)}/mcp` 挂载包级 MCP；单次调用默认超时 `DEFAULT_TOOL_CALL_TIMEOUT_MS = 60_000`（60 秒）；`SERVER_NAME_PATTERN = /^[A-Za-z0-9_-]{1,32}$/`，公开工具名上限 64 字符 | `dsh-plugin-huaanwork/src/huaanwork-host/agent-package/host.ts:1106, 1698`；`deepseek-harness/packages/mcp/mcp-client/src/index.ts:37, 40`；`docs/superpowers/specs/2026-11-21-expert-team-design.md:108` |
| 智能体包 manifest 严格白名单 | `MANIFEST_KEYS` / `TOOLS_KEYS` / `MCP_KEYS` 拒绝任何未知键（`rejectUnknownKeys`） | `packages/agent-package-format/src/manifest.ts:40-58` |
| 自动化无人值守与脚本执行契约 | `UNATTENDED_TOOL_NAMES` 仅限 `kind='agent'`；`kind='script'` 由 `runScript` 调 `bash -lc` / `pwsh -NoLogo -Command`（`cwd = admission.root`，即绑定项目时为 `project.root`、未绑定时为中立自动化目录 `neutralAutomationRootPath`；`spawn` 不设置额外 `env`，宿主不注入 `FUND_AUDIT_*` / `AGENT_*`；空闲无输出超时终止，退出码 `0` 为成功/非 `0` 为 `error`）；输出上限 `OUTPUT_MAX_CHARS = 32 * 1024`，单任务运行记录保留上限 **`RUNS_LIMIT = 50`**（`AUTOMATION_SESSION_RETAIN_LIMIT = 20` 仅限 `agent` 会话目录，`script` 任务 `sessionId = undefined`）；失败/超时发射 `automation/run-end`，由渲染端 `App.tsx` 调 `notifyRunFailed()` 弹系统 `Notification`（不经 `notifyOnJobFailure`） | `dsh-plugin-huaanwork/src/huaanwork-host/stores.ts:427`；`automations-store.ts:54, 60-70, 520, 590`；`automations-host.ts:235-241, 531-594, 717-729, 761, 889-898`；`client-huaanwork/App.tsx:2479-2483`；`api.ts:362-368` |
| 内网端点白名单与 DNS 语义 | `isLanEndpoint` 放行回环、RFC1918、链路本地、IPv6 ULA 与 `.local`；不做 DNS 解析，普通域名默认拒绝 | `packages/huaanwork-policy/src/network.ts:53-68` |
| Artifact 链接与沙箱渲染边界 | HTML Artifact 运行在 `<iframe sandbox="allow-scripts">`（无 `allow-popups`/`allow-top-navigation`），外链跳转被沙箱阻断；Markdown Artifact 直接在主渲染区渲染，但 `MarkdownText` 的 `sanitizeUrl` 仅放行绝对 `http:`/`https:`/`mailto:`，相对路径（含带 `?` 的 `/audit/...?...`）会被剥离为纯文本不可点击；绝对 HTTP(S) 链接经 `shell.openExternal` 由系统浏览器打开 | `dsh-plugin-huaanwork/src/client-huaanwork/ArtifactHtmlView.tsx:8, 112`；`ArtifactMarkdownView.tsx:7, 85-86`；`deepseek-harness/packages/client/ui-primitives/src/markdown/render.tsx:53-68, 542-579`；`file-link.ts:13`；`electron-shell-generation.ts:617-621`；`README.zh.md:210` |
| 智能体包子会话护栏与读取边界 | `read`/`read_file`/`glob`/`grep` 在全部三档（`ask`/`smart`/`full`）强制 `pathsAreInside(workspaceRoot)`；默认 `ask` 档下 `packageRuntime` 仅放行本会话已挂载 `mcp__*`，普通 `bash`/`pwsh` 返回 `ask` 且子会话无审批界面被拒；`smart`/`full` 档普通单条 `bash`/`pwsh` 直接放行且不做工作区路径检查 | `packages/huaanwork-policy/src/decide.ts:85-98, 170-181, 220-248`；`dsh-plugin-huaanwork/src/huaanwork-guardrails/policy.ts:477-482` |
| 专家团成员准入边界 | 裁定 R3 仅允许本地创建或已安装启用的智能体包入团，排除 `kind="tool"` 与 legacy 智能体 | `docs/superpowers/specs/2026-11-21-expert-team-design.md:70` |

---

## 1. 最终边界与裁定记录（Locked Decisions）

| 编号 | 裁定 | 源码依据与工程意义 |
| --- | --- | --- |
| **D1** | **服务端彻底零 LLM 模式**（新增独立总开关 `SERVER_ZERO_LLM_MODE`） | `SERVER_ZERO_LLM_MODE=True` 时**显式忽略**已配置的 `LLM_API_KEY`（不仅依赖 Key 为空）：仅运行 DOCX/PDF 解析、HTML 转换与 `sections` 持久化 + `fund_extractor` + **通道 U（UFA 硬勾稽）** + **独立确定性禁用词正则** + 确定性证据装配；**即使 `audit_only=True` 时 `report.parsed_structure` 残存旧 `extracted_data` 亦强制跳过通道 B**，同时跳过 Stage 2.5（5 路 LLM 提取）、Stage 3（`ExtractionDispatcher`）、通道 C/L；**2026-12-14 Owner R-5 裁定：零 LLM 重跑保留既有 `extracted_data` / `extraction_output` / `extraction_warnings` 与 `extracted_*` 表，无新提取结果时不得空调用会先删后插的 `persist_extracted_data`；保留内容仅作历史/跨期产物，不得冒充本轮新提取，标准模式产生新结果后方可刷新，清除须另立显式裁定**；`persist_pipeline_issues` 采用 **Scoped Diff** 仅淘汰本次实际执行作用域的待处理行，存量报告上的待处理非禁用词 `ai_audit` 与通道 B `data_validator` 行保持保留；**不再依赖 `LLM_API_KEY` 与 `channel_l_worker`** |
| **D2** | **禁用词正则从通道 C 剥离、独立受控并统一入口** | `text_banned_word_hits.py` 为纯正则毫秒级扫描（零 LLM），现挂在 `text_auditor.py:124-150`。将其抽为独立服务 `run_banned_word_scan()`，新增独立 `system_config` 开关 `audit_channel_banned_words_enabled`（与通道 U/B/C 同为 fail-open，缺省开，仅值为 `"false"` 时关闭），在 `audit_pipeline.py` 中由**零 LLM 与标准两种模式统一按该开关调用一次**，并从 `text_auditor.py` 移除对应段；产出 `issue_source="banned_word"`、`element_type="text"`，纳入 `_PIPELINE_OWNED_SOURCES`。**历史旧 `ai_audit` 禁用词数据不做全量迁移**，旧报告在零 LLM / 禁用词扫描重跑时，Scoped Diff **仅对精确匹配旧禁用词形态（`title.startswith("禁用词：")` 且 `description.startswith("命中禁用词「")`，见 `text_banned_word_hits.py:118-126`）的待处理 `ai_audit` 行置「已消除」**并生成 `banned_word` 新行，绝不误消除存量待处理的非禁用词 LLM `ai_audit` 行 |
| **D3** | **文字合规与错别字回写原工作台 `audit_issue` 表** | 经 `POST /api/v1/integration/reports/{id}/external-issues` 回写，使用 `issue_source="huaanwork_compliance"` / `"huaanwork_typo"` + `element_type="text"`。`result_aggregator.py:21` 仅覆写 `_PIPELINE_OWNED_SOURCES`，外来来源**永不被通道 U 重跑误删**；`auditPanelClassification.ts:146-152` 按 `elementType === 'text'` 自动归入「文字表述」页签并补齐显式 `issueSource` 兜底 |
| **D4** | **回写强制过服务端 Quote Gate（扩展共享能力，不动旧签名）** | 保持 `text_quote_gate.py:37-59` 原 `quote_gate()` 签名不变（零回归）；将 `text_banned_word_hits.py:14-37` 的 `_normalize_with_map` 提升为 `text_quote_gate.normalize_with_map()` 共用，并新增结构化校验函数 `validate_external_issue_quote()`。强制 `quote` ≥ 8 字符且为章节连续子串；`original`（`huaanwork_typo` 必填）∈ `quote`；偏移映射失败时**优雅降级为仅存 `quote` 省略偏移**；冻结完整 `rejected[].reason` 枚举 |
| **D5** | **回写并发锁、Scoped Diff 与「已消除」行复活规则** | 同报告回写加**两级锁**（Redis 锁 `lock:integration:ext_issues:{report_id}:{issue_source}` + PG `Report` 行锁 `FOR UPDATE`，锁冲突返回 HTTP `409`）；消除使用原子条件更新 `WHERE status = '待处理'`。状态保护集合严格引用 `routers/issues.py:31` `VALID_STATUSES` 的人工处置状态 `{已确认, 已驳回, 已忽略, 已修订, 已关闭}`；**再次命中系统自标 `已消除` 旧行时，原位复活为 `待处理` 并刷新正文（计入 `reopened`，不建重复行）**——该复活由回写引擎直写数据库状态，**不经过 `routers/issues.py:35-45` 的用户状态机 `validate_status_transition()`**（用户侧仍仅允许 `已消除 → 已确认`） |
| **D6** | **工作台精确高亮、安全 DOM 渲染与跨段降级** | `docx_html_converter.py:59, 89` 输出 `<div data-node-id="{sec_id}">`（同时修补 `audit_pipeline.py:614-622` 手工重审路径漏写 `"sections"` 的既有缺口）；`highlight.ts` 使用 `TreeWalker(NodeFilter.SHOW_TEXT)` + 规范化映射定位跨行内节点原文，仅用 `document.createElement('mark')`（禁用 `innerHTML` 防 XSS）；DOM 未命中子串时**降级定位到章节并提示**；`useAuditWorkbench.ts` 消费 `?issueId=`，配合 `LoginView.vue` 同源校验保留深链接回跳 |
| **D7** | **鉴权采用 Scoped API Key（`haw_ak_`）与实时失效机制** | 绑定真实 `User` 实体，权限 = `User.role` ∩ `User.allowed_fund_codes` ∩ `ApiKey.scopes`；`get_current_user` 每次请求直查 DB（无权限缓存），禁用/降权/吊销即时生效；限流键使用 `api_key.id`（UUID）；`last_used_at` 按 **300 秒**节流更新；`ALLOW_SELF_SERVICE_API_KEYS` 默认 `False`；`memory:read` 仅限 `admin`/`rule_admin`；**集成重跑传入 `force_rerun=true` 时额外强制校验 `ROLE_HIERARCHY >= rule_admin`（level ≥ 3，对齐 `routers/reports.py:577-585`）** |
| **D8** | **薄 MCP Bridge 智能体包 + 锚点精确校验 + 分离 `0600` 凭证 + 内网 IP 钉死** | 桌面端核心零改动。由用户/IT 在沙箱外手工运行 `init-fund-audit-client.mjs`（支持 `--profile-dir`，目录不存在即报错不静默新建）生成 `{profileDir}/fund-audit-client.json`（`0600`，只读/初审 Key）与仅复核员本机另存的 `{profileDir}/fund-audit-reviewer.json`（`0600`，短有效期写回 Key）。因运行时不透传自定义 env/参数且无临时拷贝，Bridge 固定通过 `import.meta.url` 上溯 4 层推导 `{profileDir}`，严格校验 `dirname/../../agent.json`（`slug` 匹配）与 `basename(up3) === 'agents'`，否则 fail-closed；监听 `AGENT_MCP_HOST`/`AGENT_MCP_PORT` 的 `POST /mcp`（< 50ms 过 5s 门禁），单次远端调用 ≤ 45s、响应 ≤ 24 KiB 分页。内网校验默认仅放行字面内网 IP 与 `.local`（`network.ts:53-68`）；可选域名模式改用 `node:http(s)` 自定义 `lookup` 钉死单次解析验证的内网 IP 且禁止 3xx 重定向，并如实记录 `smart`/`full` 档 `bash`/`pwsh` 读凭证的残余风险（§4.1） |
| **D9** | **保持内置 `typo-check` 不变，新建 `@fund-typo` 双模包并明确 `ask` 档边界** | 内置 `dsh-plugin-huaanwork/agent-packages/typo-check`（`tools.mode: "none"`）**保持原样不改动**；新建 `fund-typo`（`tools.mode: "mcp"`）复制并适配其 7 类金融错别字规则与双盲双 lane 提示词（建立两包规则同步检查清单）。**默认 `ask` 档下仅支持传 `report_id` 的只读 MCP 路径**（绕开 `ask` 档 `bash/pwsh` 拦截）；未传 `report_id` 的本地 DOCX 回退依赖 `bash`/`pwsh` 提取（沿用 `typo-check` R9）。**机制澄清（2026-12-20 三档真机实测，缺口 3）**：上游对**每个被派发子会话**一律钉死 `approval/policy=never`（`deepseek-harness/packages/subagent/subagent/src/child-agent.ts:253`，注释逐字「regardless of the parent's own policy」；`packages/interaction/user-approval/src/index.ts:275` 在任何 answerer 之前确定性 `rejected`），桌面侧不设置 `permissionPresets`、也不设会话级 sandbox override。**钉死本身与档位无关，但「是否 raise ask」由档位决定**，故可观测的拒绝是档位相关的：`ask` 档 bash 会 `approval/asked` → 同毫秒 `decided:rejected`；`smart`/`full` 档 bash 不 raise ask，`textutil` 本地提取真跑成功（smart 档实测 `wc` = 380 行 / 15,656 B）。**因此原文「仅在 `smart`/`full` 档可用」在效果上成立**，只是实现为「审批钉死 + 档位决定是否 raise ask」，而非 DOCX 专属工具门。另 `smart` 档仍拒 shell 元字符（桌面 `huaanwork-policy` 自己的护栏，与上游审批是两层），`full` 档放行。该路径**不存在工具级 DOCX 门控**——`fund-typo` 白名单只有 `get_sections_toc`/`get_sections_text`，从不挂 `upload_and_audit`，「未上传」是**白名单保证**而非克制。**persona 的拒绝提示是档位条件的，不是独立第二层防线**：smart/full 档 bash 放行后模型照常本地提取并审校，并未拒绝（实测证伪「即使 bash 被放行 persona 仍拒绝」的假设）。提示词硬约束 `quote` 截取含错词的 **15–40 字完整句段**（≥ 8 字下限） |
| **D10** | **自动化与批量扫描分工** | 服务端 `scanner.py` 发现新文件时创建**新版本 `Report` 记录**（`version="修订稿"`，`scanner.py:555-595`）并跑**通道 U + 禁用词**确定性结果（既有旧报告的定期重跑则由人工/集成端点按 Scoped Diff 触发）；HuaAnWork `script` 自动化按 **§4.3.1 脚本契约**（绝对脚本路径 + `.profile-root` 寻址）直连 HTTPS 执行工作日披露简报与**每小时一次**规则引擎健康巡检（适配 `RUNS_LIMIT = 50` 运行记录保留上限）；全套专家团（含合规+错别字+回写）在 HuaAnWork 内按报告触发 |
| **D11** | **专家团主交付 Artifact 保持默认 `markdown`（禁止覆盖为 `html`），深链接须为绝对 HTTP(S) URL** | 团队默认 `artifactFormat` 已为 `"markdown"`，**禁止覆盖为 `"html"`**（`ArtifactHtmlView.tsx:8, 112` 运行于 `<iframe sandbox="allow-scripts">` 会阻断外链；放弃 v2.0 HTML KPI 卡片视觉为有意取舍）。同时 `MarkdownText` 的 `sanitizeUrl`（`render.tsx:53-68, 542-545`）会拒绝相对路径并渲染为不可点纯文本，Artifact 中的工作台深链接**必须使用完整绝对 HTTP(S) URL**（来自服务端 `INTEGRATION_WEB_BASE_URL` 拼出的 `workbench_url` / `workbench_issue_url`）；基准 URL 为空时退化为纯文本报告/问题编号，严禁输出相对 `/audit/...` |

---

## 2. 总体架构与闭环数据流

```mermaid
flowchart TB
    subgraph DESKTOP["HuaAnWork Desktop（全部 AI 审校 · 桌面核心零改动）"]
        CHAT["会话交互 & Markdown 主 Artifact 交付"]
        TEAM["专家团 @team:fund-report-audit<br/>(动态派工 + 并行执行 + 统一审查 + 1轮返修)"]
        subgraph PKGS["4 个 M2 签名智能体包（零依赖 Node MCP Bridge）"]
            P1["@fund-recon<br/>本地上传/触发硬勾稽/根因分诊"]
            P2["@fund-compliance<br/>5大维度文字合规审校"]
            P3["@fund-typo<br/>7类金融错别字双盲检测(复用typo-check规则)"]
            P4["@fund-reviewer (reviewer)<br/>独立质检 + 经Quote Gate回写原工作台"]
        end
        SK["技能中心 Skills<br/>(/fund-precheck · /fund-compliance-spec · /fund-recon-guide)"]
        KB["HuaAnWork 知识库<br/>(监管法规 + 表述规范 + confirmed记忆只读导出)"]
        AUTO["script 自动化任务<br/>(每日披露简报 · 每小时规则引擎巡检)"]
        CRED["{profileDir}/fund-audit-client.json (0600)"]
        LOC["工作区本地 DOCX/PDF"]
    end

    subgraph SERVER["定期报告数字员工（彻底零 LLM · 纯规则与真相源底座）"]
        AUTH["双轨认证：JWT ∥ Scoped API Key (haw_ak_)<br/>→ RBAC + allowed_fund_codes + audit_logs"]
        GW["统一集成网关<br/>HTTPS (/api/v1/integration/*) + MCP (POST /mcp)"]
        ZERO["纯确定性流水线 (SERVER_ZERO_LLM_MODE=true)<br/>DOCX修转算 → fund_extractor → 通道U(UFA) + 禁用词正则"]
        QG["回写引擎 (external_issue_writer)<br/>并发锁 + 双层Quote Gate + Per-Source Scoped Diff"]
        EV["确定性证据装配 (assemble_evidence_pack)"]
        WB["原 Vue 3 审核工作台<br/>https://.../audit/{reportId}?issueId={issueId}<br/>(统一高亮 + 问题状态机 + 提交复核)"]
        PG[("PostgreSQL 16 + Redis 7")]
    end

    CHAT --> TEAM --> PKGS
    CRED -.->|运行时只读| PKGS & AUTO
    LOC -.->|realpath校验上传| P1
    KB -.->|kb_search| P2 & P4
    SK -.->|独立 / 唤起| CHAT
    P1 & P2 & P3 & P4 -->|"内网 HTTPS (≤24KiB分页)"| GW
    AUTO -->|"直连内网 HTTPS"| GW
    GW --> AUTH --> ZERO & QG & EV
    ZERO & QG & EV --> PG
    CHAT -.->|"Markdown Artifact 可点击绝对深链接"| WB
    WB --> PG
```

---

## 3. 服务端改造规格（`数字员工`）

### 3.1 彻底零 LLM 模式（`SERVER_ZERO_LLM_MODE`）与来源值影响面

#### 配置项（`数字员工/backend/app/core/config.py`）

- `SERVER_ZERO_LLM_MODE: bool = False`：主总开关。为 `True` 时**显式忽略**环境中已配置的 `LLM_API_KEY`，强制所有流水线运行于彻底零 LLM 模式。
- `INTEGRATION_WEB_BASE_URL: str = ""`：工作台前端基准 URL（如 `https://fund-audit.internal.company.com`）。**生产禁止回落 `localhost`**：当配置为空且 `APP_DEBUG=False` 时，API 返回 `workbench_url: null` / `workbench_issue_url: null`；仅当 `APP_DEBUG=True` 且配置为空时允许回落 `http://localhost:5173`。
- `ALLOW_SELF_SERVICE_API_KEYS: bool = False`：默认禁止普通用户自助签发 API Key。

#### 流水线阶段 × 零 LLM 行为对照表

经源码核实：`channel_u_service.py:66-176, 272-330` 读取 `Report` 元数据、DOCX 磁盘路径、`DbConfigLoader`、`report.raw_text` 与 `report.parsed_structure["sections"]`（仅章节标题），**完全不依赖** Stage 2.5 `extracted_data` 与 Stage 3 `extraction_output`；同时修复 `audit_pipeline.py:614-622`（`audit_only=False` 手工触发路径）未把 `"sections"` 写入 `report.parsed_structure` 的既有缺口，与 `extraction_pipeline.py:257` 保持一致。

在 `audit_pipeline.py:44-77` 的 `_AUDIT_CHANNEL_FLAG_KEYS` 中新增独立开关 `"banned_words": "audit_channel_banned_words_enabled"`（与 `u`/`b`/`c` 一致采用 fail-open：缺省开启，仅当 `SystemConfig` 值明确为 `"false"` 时跳过）。

| 流水线阶段 | 源码位置（现状判据） | `SERVER_ZERO_LLM_MODE=True` 行为 |
| --- | --- | --- |
| 文档解析 / DOCX 修转算 / HTML / 章节落库 | `extraction_pipeline.py:198-265` / `audit_pipeline.py:554-623` | **执行**（并在 `audit_pipeline.py:614` 补齐写入 `"sections"` 到 `parsed_structure`） |
| Stage 2.5（5 路 LLM 结构化提取） | `extraction_pipeline.py:268` / `audit_pipeline.py:638` | **强制跳过**（即使 `LLM_API_KEY` 非空） |
| Stage 3（`ExtractionDispatcher` 内容提取） | `extraction_pipeline.py:285-296` / `audit_pipeline.py:681-707` | **强制跳过**（`extraction_dispatcher.py` 降级启发式仅出 2 项且非 UFA 依赖，不参与零 LLM 链路） |
| Stage 3.5 子任务 N — 通道 U（UFA 硬勾稽） | `audit_pipeline.py:732-761` / `channel_u_service.py` | **执行**（受 `audit_channel_u_enabled` 控制，仅 DOCX；`issue_source="data_validator"`, `element_type="data"`） |
| Stage 3.5 子任务 N — 通道 B（`db_validator`） | `audit_pipeline.py:713-715, 764-778` | **强制跳过**（即使 `audit_only=True` 时 `report.parsed_structure` 残存旧 `extracted_data` 亦强制跳过；Scoped Diff 保留存量待处理通道 B 行不消除） |
| Stage 3.5 — 确定性禁用词扫描（新增独立步骤） | 抽离自 `text_auditor.py:124-150` | **执行**（独立受 `audit_channel_banned_words_enabled` 控制，与 `audit_channel_c_enabled` 解耦；零 LLM 与标准两种模式均统一在此执行一次 `run_banned_word_scan()`，`issue_source="banned_word"`, `element_type="text"`，带 `highlight_pos`） |
| Stage 3.5 子任务 T — 通道 C（`text_auditor` LLM） | `audit_pipeline.py:785-834` | **强制跳过**（标准模式下仅跑 LLM 章节与交叉审校，不再重复跑禁用词） |
| Stage 4 — 通道 L filter 批量复核 | `audit_pipeline.py:856-929` | **强制跳过**（无需启动 `channel_l_worker`） |
| `result_aggregator` 聚合入库（Scoped Diff + Replace 边界） | `result_aggregator.py:21, 65-122`；`channel_u_service.py:216-223` | **执行 Scoped Diff**：`_PIPELINE_OWNED_SOURCES = ("ai_audit", "data_validator", "rule", "banned_word")`，永不触碰 `huaanwork_compliance` / `huaanwork_typo` / `channel_l` / `manual`。<br/>**`mode="diff"` 按本次实际执行通道收窄消除范围**（新增 `executed_scopes`）：<br/>① 通道 U 已执行 → 仅消除 `data_validator` 且命中 `_CHANNEL_U_TITLE_MARKERS`（`"数据稽核："` / `"[提取缺失] 应采集表未找到："`）的待处理行；<br/>② 通道 B 已执行 → 才消除 `data_validator` 非通道 U（`DBValidator`）待处理行，零 LLM 跳过 B 时保留；<br/>③ 禁用词扫描已执行 → 消除未再检出的 `banned_word` 待处理行，并仅对**精确匹配旧禁用词形态（`title.startswith("禁用词：")` 且 `description.startswith("命中禁用词「")`）**的存量待处理 `ai_audit` 行置「已消除」；<br/>④ 通道 C 已执行（标准模式）→ 才消除其余全部未再检出的待处理 `ai_audit` 行，零 LLM 跳过 C 时存量待处理的非禁用词 `ai_audit` 行**保持「待处理」不动**。<br/>**`mode="replace"`（仅 `force_rerun=true`）** 按 `result_aggregator.py:75-79` 物理删除 `_PIPELINE_OWNED_SOURCES` 下**包含「已确认」在内的全部自有流水线行**，故仅限 `rule_admin`（level ≥ 3）触发 |

> **目标耗时与基线测量**：零 LLM 模式下单份标准 50 页 DOCX 审核耗时目标 **< 30 秒**，以 Phase 1a 实测 `LLM_API_KEY=""` + `SERVER_ZERO_LLM_MODE=true` 空跑基线为准。

#### `issue_source` 变更全仓影响面清单

| 模块 / 文件 | 现状行为 | 同步改动要求 |
| --- | --- | --- |
| `数字员工/backend/app/models/models.py:158` | `issue_source` 列为 `String(32)` | 新值 `banned_word`(11) / `huaanwork_compliance`(20) / `huaanwork_typo`(14) 均 ≤ 32 字符，无需改表结构 |
| `数字员工/backend/app/services/analytics_classification.py:8-13` | `SOURCE_LABEL_MAP` 仅映射旧 4 来源，未命中回落 `element_type="text"` | 显式补充 `banned_word`、`huaanwork_compliance`、`huaanwork_typo` 归入「文字表述」 |
| `数字员工/backend/app/services/analytics_metrics.py:23-31` | `ROBOT_DIMENSIONS` 按旧来源聚合能力雷达 | 将 `banned_word` 纳入「规则引擎」维度；将 `huaanwork_compliance`、`huaanwork_typo` 纳入「文字审核」维度 |
| `数字员工/backend/app/routers/analytics.py:394` & `services/export.py` | 动态 `GROUP BY issue_source` / 按 `severity, status` 聚合 | 原生兼容，无硬编码拦截 |
| `数字员工/frontend/src/views/audit-workbench/auditPanelClassification.ts:146-152` | 优先读 `elementType === 'text'`，次选 `issueSource` | 保持 `elementType === 'text'` 优先，并显式补齐 3 个新 `issueSource` 归类 `'text'` |
| `数字员工/frontend/src/views/audit-workbench/issuePresentation.ts:11-17` | `SOURCE_LABELS` 映射展示标签 | 补充 `banned_word` / `huaanwork_compliance` / `huaanwork_typo` 中文标签 |
| 历史存量报告中的旧 `ai_audit` 禁用词问题 | 无 `highlight_pos`、来源为 `ai_audit` | **不做历史数据全量迁移**；旧报告重跑时由 Scoped Diff 精确识别 `title.startswith("禁用词：")` 且 `description.startswith("命中禁用词「")` 的待处理旧 `ai_audit` 行置「已消除」并写入 `banned_word` 新行（保留非禁用词待处理 `ai_audit` 行） |

#### 非零 LLM 端点优雅降级

- `SERVER_ZERO_LLM_MODE=True` 时，`/api/robot/chat`（LLM 路径）与 `/api/channel-l/runs`（创建按需运行）返回 HTTP `503` + `{"code": "ZERO_LLM_MODE_ENABLED", "message": "服务端已切换为纯规则模式，文字与智能对话审核请通过 HuaAnWork 平台执行"}`；
- `GET /api/health` 新增 `"llm_mode": "zero_llm" | "standard"`。

---

### 3.2 Scoped API Key 鉴权模型（含 I1 与 P2-8 决策锁定）

#### 数据库表 `integration_api_keys`（新建 Alembic 迁移，配套完整 `downgrade()`）

在 `数字员工/backend/app/models/models.py` 新增 ORM 模型 `IntegrationApiKey`：

| 列名 | 类型 | 约束 | 说明 |
| --- | --- | --- | --- |
| `id` | `UUID(as_uuid=True)` | PK | 主键（**同时作为 Redis 限流桶标识 `rate_limit:integration:{id}`，消除前缀碰撞**） |
| `user_id` | `UUID(as_uuid=True)` | FK → `users.id`, NOT NULL, Indexed | 绑定的真实系统用户（决定 RBAC 角色与 `allowed_fund_codes`） |
| `name` | `String(80)` | NOT NULL | 展示名（如 `张三-HuaAnWork本机`、`日报自动化机器人`） |
| `key_prefix` | `String(16)` | NOT NULL, Indexed | 前 12 字符用于识别与日志展示（如 `haw_ak_9f3a2`） |
| `key_hash` | `String(64)` | UNIQUE, NOT NULL | `SHA-256(raw_key)` 十六进制摘要（明文仅创建时返回一次，绝不落库） |
| `scopes` | `JSONB` | NOT NULL | 允许的细粒度权限集合 |
| `expires_at` | `DateTime(timezone=True)` | NULLABLE | 过期时间（推荐默认 90 天，最长 365 天；自助签发上限 90 天） |
| `revoked_at` | `DateTime(timezone=True)` | NULLABLE | 撤销时刻，非空即失效 |
| `last_used_at` | `DateTime(timezone=True)` | NULLABLE | 最近使用时间（**按 300 秒节流条件 UPDATE**，避免每次读请求写库） |
| `last_used_ip` | `String(64)` | NULLABLE | 最近调用源 IP |
| `created_by` | `UUID(as_uuid=True)` | FK → `users.id`, NULLABLE | 创建人 |
| `created_at` | `DateTime(timezone=True)` | `server_default=func.now()` | 创建时间 |

#### 6 个原子 Scope 与角色映射（对照 `core/rbac.py:12-18`）

`数字员工/backend/app/core/rbac.py:12-18` 定义 `ROLE_HIERARCHY = {"admin": 4, "rule_admin": 3, "reviewer": 2, "auditor": 1, "fund_accountant": 1}`，`auditor` 与 `fund_accountant` 同属 level 1（均受 `allowed_fund_codes` 白名单约束）。Scope 顺序与 §3.3 端点表严格对齐：

| Scope | 覆盖能力 | 自助签发允许（仅当开关开启） | 最低关联角色约束（`ROLE_HIERARCHY`） |
| --- | --- | --- | --- |
| `metrics:read` | 集成健康检查、披露窗口进度、审核质量指标、每日简报 | ✅（上限 90 天） | `auditor / fund_accountant`（level ≥ 1） |
| `reports:audit` | 上传文档并触发纯规则审核、常规 diff 重跑（`force_rerun=false`；`force_rerun=true` 额外要求 `rule_admin`） | ✅（上限 90 天） | `auditor / fund_accountant`（level ≥ 1；仅 `force_rerun=true` 须 `rule_admin` level ≥ 3） |
| `reports:read` | 报告列表/摘要/章节目录与原文/问题列表/UFA 摘要/任务进度 | ✅（上限 90 天） | `auditor / fund_accountant`（level ≥ 1） |
| `evidence:read` | 确定性证据包装配（勾稽规则/UFA 失败行/底稿字段值） | ✅（上限 90 天） | `auditor / fund_accountant`（level ≥ 1） |
| **`issues:write_external`** | 经 Quote Gate 校验后回写 `huaanwork_compliance` / `huaanwork_typo` 问题 | ❌ **禁止自助签发** | `reviewer` 及以上（level ≥ 2：由管理员按需为复核员或专项账号签发） |
| **`memory:read`** | 只读导出全局 `confirmed` 态工作记忆（因 `memory_service.py` 无 `fund_code` 元数据，不做易误判的文本脱敏） | ❌ **禁止自助签发** | **`rule_admin` 及以上（level ≥ 3：`admin` / `rule_admin`）**（拒绝 level 1–2 导出） |

#### 双轨鉴权与即时生效机制（`数字员工/backend/app/core/security.py`）

- **即时生效（无权限缓存）**：继承现有 `get_current_user`（`security.py:51-78`）每次请求实时查库的设计，不使用进程内用户/密钥缓存；用户停用（`is_active=False`）、角色变更、`allowed_fund_codes` 收缩或 API Key 吊销均**在下一个请求立即生效**。
- **鉴权链路**：`Authorization: Bearer haw_ak_...` → 按 `key_hash` 查表 + `hmac.compare_digest` 校验 → 验证未撤销/未过期/`user.is_active` → 挂载 `request.state.api_key` → 执行限流（`rate_limit:integration:{api_key.id}`，默认 60 req/min）与 300s 节流 `last_used_at` 更新 → 返回关联 `User`。
- **管理路由**：`/api/admin/api-keys`（`admin` 全量签发/查询/吊销）+ `/api/auth/api-keys`（受 `ALLOW_SELF_SERVICE_API_KEYS` 控制，默认 `False` 返回 `403`；开启时仅允许上述 4 个 level ≥ 1 Scope 且 `expires_at ≤ 90d`）。

---

### 3.3 精简版 HTTPS 集成网关（`/api/v1/integration/*`，共 13 个端点）

所有端点统一返回 `{"ok": true, "result": ...}` 或 `{"ok": false, "code": "...", "error": "中文原因"}`，认证/限流/冲突错误返回 `401` / `403` / `409` / `429`。列表与正文接口经 `cap_paginated_payload()` 强制保证 **UTF-8 序列化 ≤ 24,576 字节**（参考 `docs/superpowers/specs/2026-10-13-agents-catalog-integration-design.md` 的 24 KiB 分页红线）。下表耗时均为目标响应预算（局域网内、单并发、PG/Redis 就绪条件）。

| # | 方法与路径 | Scope | 目标耗时 | 核心契约 |
| --- | --- | --- | --- | --- |
| 1 | `GET /api/v1/integration/health` | `metrics:read` | 目标 <200ms | 返回 `llm_mode`、UFA 规则数、`ruleset_revision`、禁用词数、`banned_words_enabled`、扫描器运行态 |
| 2 | `POST /api/v1/integration/reports/upload-and-audit` | `reports:audit` | 目标 <2s | `multipart/form-data`（`file` 受 `MAX_UPLOAD_SIZE_MB` 默认 50 MiB 单一配置源门禁，超限 413 `FILE_TOO_LARGE`；可选 `fund_code`/`report_type`/`period_end`/`idempotency_key`，`report_type` 落盘前校验 ≤20 字符合法类型）→ 文件名与基金白名单校验 → 异步触发纯规则流水线，秒回 `{report_id, task_id, state, workbench_url}`。2026-12-14 Owner 裁定（含 P1B-M9）：非空 key 以 `integration_upload_idempotency` 表 `(user_id,idempotency_key)` 唯一约束持久化；同 key 同文件哈希重放原 ID（**基金/报告类型/期末等元数据以首次建档为准，不随重放请求更新；基金白名单校验先于幂等查询，不存在跨基金泄露**），不同哈希 409，无 key 每次新建，Redis 不作为防重复建档的唯一依据 |
| 3 | `POST /api/v1/integration/reports/{report_id}/audit` | `reports:audit` | 目标 <500ms | 触发重跑纯规则审核（默认 `force_rerun: bool=false` 走安全 Scoped Diff，允许 level ≥ 1 触发——相对旧 `/api/reports/{id}/audit` `reviewer` 门槛为有意放宽；**若传入 `force_rerun=true` 走 `mode="replace"` 会物理删除 `_PIPELINE_OWNED_SOURCES` 下含「已确认」在内的全部自有流水线行，强制要求关联用户 `ROLE_HIERARCHY >= rule_admin`（level ≥ 3，否则返回 `403 FORCE_RERUN_FORBIDDEN`，对齐 `reports.py:577-585`）**）→ 秒回 `{report_id, task_id, state}` |
| 4 | `GET /api/v1/integration/tasks/{task_id}` | `reports:read` | 目标 <200ms | 返回 `{task_id, report_id, state, current_stage, progress_pct, issues_found, error, poll_hint_sec}` |
| 5 | `GET /api/v1/integration/reports` | `reports:read` | 目标 <300ms | 按 `fund_code`/`report_type`/`period`/`status`/`issue_level` 分页查询（自动套 `filter_reports_query`） |
| 6 | `GET /api/v1/integration/reports/{report_id}/summary` | `reports:read` | 目标 <400ms | 报告元数据、状态、按 `issue_source`（含新来源）与严重度聚合的计数、UFA 章节摘要与 `workbench_url` |
| 7 | `GET /api/v1/integration/reports/{report_id}/sections` | `reports:read` | 目标 <400ms | `mode=toc` 返回目录（`section_id`, `title`, `level`, `char_count`, **`content_hint: "text" \| "table_heavy"`**）；`mode=content` 按 `section_ids` / `offset` 24 KiB 分页返回干净纯文本 |
| 8 | `GET /api/v1/integration/reports/{report_id}/issues` | `reports:read` | 目标 <400ms | 按 `severity`/`issue_source`/`status`/`section` 游标分页；每条附 `workbench_issue_url` |
| 9 | `GET /api/v1/integration/reports/{report_id}/ufa-summary` | `reports:read` | 目标 <400ms | 委托现有 UFA 汇总：通过/失败/缺字段统计、Top 失败规则码与章节归因 |
| 10 | `POST /api/v1/integration/evidence-pack` | `evidence:read` | 目标 <500ms | 纯确定性！入参 `{report_id, issue_id? , rule_code?}` → 委托 `issue_triage_service.py` 的 `assemble_evidence_pack` / `assemble_recon_only_pack` 返回 `rule`、`recon_results`（≤10）、`field_values`（≤20）、`missing` |
| 11 | **`POST /api/v1/integration/reports/{report_id}/external-issues`** | **`issues:write_external`** | 目标 <500ms | **核心回写端点**（详细契约见 §3.4） |
| 12 | `GET /api/v1/integration/brief/daily` | `metrics:read` | 目标 <400ms | 披露窗口工作日进度 + 近 3 工作日审核统计 + 高危待处理报告 Top 10 + 扫描器状态 |
| 13 | `GET /api/v1/integration/memory/export` | `memory:read`（仅 `rule_admin`+） | 目标 <400ms | 只读游标分页导出 `confirmed` 工作记忆（支持 `limit` 1..100 与 `cursor`；返回 `{items, total, next_cursor, truncated}`，按 `(updated_at, name)` 升序全序并带完整原文与 `content_sha256`，受 24,576 B 包络守卫；单条超限返回 500 / MCP 业务错误 `MEMORY_ITEM_TOO_LARGE`，绝不截断 `content`） |

---

### 3.4 外部问题回写端点详细规格（`external-issues`，含 C3 与 I2 决策）

#### 请求 Schema

```json
{
  "issue_source": "huaanwork_compliance",
  "sync_mode": "diff",
  "scanned_section_ids": ["sec_1", "sec_3", "sec_4"],
  "agent_run_ref": "teamRunId-or-sessionId",
  "issues": [
    {
      "external_key": "optional-stable-hash",
      "section_id": "sec_3",
      "severity": "warning",
      "category": "表述合规",
      "title": "管理人报告中存在不当收益承诺表述",
      "quote": "本基金力争为投资者实现稳健保本收益的目标",
      "original": "稳健保本收益",
      "suggestion": "删除「保本」表述，调整为合规风险收益特征描述",
      "description": "根据公募基金宣传推介与信息披露规范，定期报告不得出现保本保收益暗示。",
      "confidence": 0.92
    }
  ]
}
```

#### Quote Gate 共享复用与结构化校验契约（I2 决策锁定）

1. **保持旧函数向后兼容**：`text_quote_gate.py:37-59` 的 `quote_gate(issue, section_full_text)` 签名与返回值 `(bool, str | None)` 保持零改动；
2. **提升共享映射函数**：将 `text_banned_word_hits.py:14-37` 的 `_normalize_with_map` 提升为 `text_quote_gate.normalize_with_map(text)`（两者共用，消除重复逻辑）；
3. **新增结构化外部回写校验器**：`validate_external_issue_quote(section_full_text, quote, *, original=None, require_original=False) -> QuoteValidationResult`：
   - 校验步骤与**完整拒绝原因枚举（`rejected[].reason`）**：
     1. `invalid_field`：缺失必填字段或类型/长度越界；
     2. `section_not_found`：`section_id` 未命中 `report.parsed_structure["sections"]`；
     3. `quote_too_short`：`len(normalize_quote_text(quote)) < QUOTE_MIN_CHARS`（8 字符）；
     4. `dropped_quote_mismatch`：规范化后的 `quote` 不是 `normalize_quote_text(section_full_text)` 的连续子串；
     5. `original_missing`：`issue_source == "huaanwork_typo"`（`require_original=True`）时 `original` 为空；
     6. `original_not_in_quote`：提供了 `original` 时，`normalize_quote_text(original)` 不是 `normalize_quote_text(quote)` 的子串；
     7. `duplicate_in_batch`：同一请求批次内生成了相同的 `dedupe_key`（按先到保留、重复拒绝处理）；
     8. `payload_too_large`（由 `external_issue_writer` 写前探测施加，BE-2 P1B-I3 补齐）：单条新建问题序列化为集成 DTO（含 worst-case `created_at`/`next_cursor`）后超出 24,576 字节上限，写前直接拒单，防止写入“单条即超限”毒丸行导致 #8 列表游标永久堵死。
   - **偏移映射降级策略**：使用 `normalize_with_map(section_full_text)` 反推 `startOffset` / `endOffset`；若遇极端 Unicode 组合字符或映射越界，**优雅降级为仅落库 `quote`（省略 `startOffset`/`endOffset`）**，不拒绝已通过内容校验的合法问题。

#### 并发安全、状态保护与「已消除」行复活规则（C3 决策锁定）

1. **两级并发锁**：
   - 先尝试获取 Redis 互斥锁 `lock:integration:ext_issues:{report_id}:{issue_source}`（TTL 30s，仅持有有效 token 释放）；获取失败直接返回 HTTP `409 CONCURRENT_WRITE`（Redis 不可用时降级为仅靠 DB 行锁）；
   - 进入 DB 事务后对父行执行 `SELECT id FROM report WHERE id = :rid FOR UPDATE`（SQLite 测试环境沿用 `result_aggregator.py:149-152` 捕获 `OperationalError` 降级），串行化同报告并发写。
2. **状态集合单源引用**：直接引用 `数字员工/backend/app/routers/issues.py:31` 的 `VALID_STATUSES`，定义人工已处置集合 `HUMAN_PRESERVED_STATUSES = frozenset({"已确认", "已驳回", "已忽略", "已修订", "已关闭"})`（排除系统态 `"待处理"` 与 `"已消除"`）。
3. **Per-Source Scoped Diff 与「已消除」行处理**：
   - 仅查询 `AuditIssue` 中 `report_id == rid AND issue_source == req.issue_source` 的既有行，按 `dedupe_key = external_key or sha1(f"{section_id}|{normalize(quote)}|{title}")[:16]` 匹配（优先匹配 `highlight_pos['externalKey']`）：
     - 命中行状态 ∈ `HUMAN_PRESERVED_STATUSES` → **保持原状态与人工意见绝不覆写**，记入 `preserved_handled`；
     - 命中行状态 == `"待处理"` → 幂等更新 `severity`/`description`/`ai_suggestion`/`highlight_pos`，记入 `updated`；
     - **命中行状态 == `"已消除"` → 原位复活为 `"待处理"`**，刷新 `severity`/`description`/`ai_suggestion`/`highlight_pos`（避免产生重复问题单，同时不覆盖历史上人工确认/驳回记录），记入 `reopened`；**该系统复活由 `external_issue_writer` 直接更新数据库 `status` 字段，不走 `routers/issues.py:35-45` 的用户状态机 `validate_status_transition()`**（工作台人工侧 `STATUS_TRANSITIONS["已消除"] = {"已确认"}` 保持不变）；
     - 未命中 → 新增 `AuditIssue`（`status="待处理"`），记入 `created`；
   - 当 `sync_mode == "diff"` 且 `scanned_section_ids` 非空时：使用**原子条件更新** `UPDATE audit_issue SET status = '已消除' WHERE id IN (:stale_ids) AND status = '待处理'`，即使在锁边界外与用户状态提交发生竞态，也绝不会把刚刚人工置为「已确认」的行误置为「已消除」。
   - **完整性守卫（2026-12-20 新增，Owner 裁定内容型）**：`scanned_section_ids` 是客户端声明，**不构成消除依据**。消除前逐行复检该旧行的原文引用（`highlight_pos.quote`，缺失时回退 `description` 的 `原文引用:` 标记）经 `normalize_quote_text` 规范化后是否**仍是当前章节 `full_text` 的连续子串**：仍在 ⇒ 拒绝消除、保持「待处理」；无法核实（缺引用、引用短于 `QUOTE_MIN_CHARS`、章节已不存在、`full_text` 非字符串）⇒ **fail-closed 同样保留**。被保留的行计入响应新字段 **`preserved_stale`**，调用方必须如实回报，不得渲染成「已消除」或「本批无遗留」。理由：2026-12-19 真机负例实测「只读第一页却声明 `sec7`」两次各得 `eliminated=1`，提示词不是安全边界；本守卫零新增状态、不改读路径，直接封死该数据丢失路径。
4. **审计日志与响应**：
   - 经 `log_action` 写 `audit_logs`（记录 `key_prefix`、`issue_source`、`created/updated/reopened/preserved_handled/preserved_stale/eliminated`）；
   - 响应体新增 `reopened` 与 `preserved_stale` 字段，并在 `issues[]` 中按 `INTEGRATION_WEB_BASE_URL` 策略返回 `workbench_issue_url`（生产未配时为 `null`）。

---

### 3.5 Streamable HTTP MCP Server（`POST /mcp`）与前端工作台改造

1. **服务端 `POST /mcp`**（`数字员工/backend/app/routers/mcp_server.py`，零新增第三方依赖）：
   - **协议范围声明**：实现**无状态 Streamable HTTP JSON-RPC 2.0 子集**（支持 `initialize` `2024-11-05`、`notifications/initialized` HTTP `202`、`ping`、`tools/list`、`tools/call`）；**不支持**服务端主动 SSE 推送（server-initiated notifications）、长连接 `Mcp-Session-Id` 状态、`resources/*` 与 `prompts/*`（与 `HuaAnWork-Desktop` 测试 fixture 及 `@deepseek-ai/dsh-mcp-client` 调用路径完全对齐）。
   - `tools/list` 按当前 API Key Scopes 动态裁剪，全部方法须通过专门的 MCP 协议一致性单测。
2. **`数字员工` 前端安全高亮与登录跳转（I3 + I4）**：
   - `issuePresentation.ts`：`SOURCE_LABELS` 增加 `banned_word`、`huaanwork_compliance`、`huaanwork_typo`。
   - `auditPanelClassification.ts`：补充 3 个新 `issue_source` 归类 `'text'`。
   - `useAuditWorkbench.ts`：报告与问题列表就绪后消费 `route.query.issueId`，调用 `handleSelectIssue(issueId)`。
   - **`highlight.ts` 跨节点安全文本高亮（I3）**：
     1. 定位到 `[data-node-id="${nodeId}"]`（缺失时按 `sectionTitle` 回退）；
     2. 通过 `document.createTreeWalker(target, NodeFilter.SHOW_TEXT)` 构建「规范化文本索引 ↔ `(TextNode, offset)`」映射（跳过已有高亮包裹且规避 `innerHTML` 拼接，杜绝 XSS）；
     3. 若命中多处重复文本，优先选择最接近 `highlightPos.startOffset` 的位置，否则取章节内首次命中；
     4. 将命中的多个连续文本节点切片分别用 `document.createElement('mark')`（class `agent-quote-mark`）包裹并滚动定位，切换或取消选中时清理上一次临时 `<mark>` 并 `normalize()` 合并邻接文本节点；
     5. **定位失败降级**：若因排版换行或特殊符号导致子串在 DOM 中未命中，仍滚动并闪烁所属 `[data-node-id]` 容器，同时返回 `false` 供工作台展示非阻塞提示「未精确定位到原句，已定位至所属章节」。
   - **`LoginView.vue` 登录回跳核实与加固（I4）**：
     - 已源码核实 `router/index.ts:136, 144` 使用 `redirect: to.fullPath`（完整保留 `?issueId=...` 参数）且 `LoginView.vue:75-76` 跳回 `redirect`；补充**站内相对路径校验**（仅允许 `redirect.startsWith('/') && !redirect.startsWith('//')`，防止开放重定向）及前端单测回归锁。

---

## 4. HuaAnWork 平台接入载体规格（桌面核心零改动）

### 4.1 本机凭证配置与薄 MCP Bridge 契约（含 P2-1 / P2-5 / P2-7 / G4-4 / G4-6 闭环）

- **凭证初始化边界（P2-7 + G4-6 + R3-3）**：
  - 提供独立客户端配置脚本 `init-fund-audit-client.mjs`，**必须由用户或 IT 运维在智能体沙箱外手动执行**（绝不由任何智能体调用）；支持 `--profile-dir <path>` 显式指定目录（默认取平台默认路径：macOS/Linux `~/.huaanwork/profiles/desktop`，Windows `%USERPROFILE%\.huaanwork\profiles\desktop`）。**目标 `{profileDir}` 不存在时立即报错退出，禁止静默新建目录**；
  - **按角色与职责隔离凭证（G4-6）**：
    - `auditor` / `fund_accountant` 本机仅生成 `{profileDir}/fund-audit-client.json`（POSIX `0600` / Windows 当前用户 ACL），仅写入含 `metrics:read`、`reports:audit`、`reports:read`、`evidence:read` 的只读/初审 Key，磁盘不存写回 Key；
    - `reviewer` 及以上本机实行**只读 Key 与写回 Key 分离落盘**：`{profileDir}/fund-audit-client.json`（`0600`）仅放只读/初审 Key 供 `fund-recon`、`fund-compliance`、`fund-typo` 及自动化脚本使用；`{profileDir}/fund-audit-reviewer.json`（`0600`，仅复核员本机生成，写回 Key 建议较短有效期如 **30 天**）专供 `fund-reviewer` 加载调用 `write_external_issues`；未配置 `fund-audit-reviewer.json` 时 `fund-reviewer` 自动回退只读 Key 并在回写阶段按无权降级出终审报告。
- **配置 Schema**：字段为 `apiBaseUrl` / `webBaseUrl` / `apiKey` / `timeoutMs` / `allowSelfSignedTls` / `allowLanHostname`（布尔，默认 `false`）。
- **唯一路径推导与精确锚点校验（P2-1）**：
  - 运行时由 `runtime.ts:432, 486, 574-586` 以 `[process.execPath, scriptPath]` 启动且剥离 `HOME`/自定义 env（仅注入 `AGENT_MCP_HOST` 与 `AGENT_MCP_PORT`），**不设任何不可达的 CLI 参数或环境变量覆盖分支**；
  - Bridge 唯一通过 `import.meta.url`（`runtime.ts:232` 保证在 `{profileDir}/agents/<slug>/tools/mcp/server.mjs` 原地执行）定位：
    1. 检查 `dirname/../../agent.json` 存在且解析后 `manifest.slug` 等于本包预期 `slug`；
    2. 检查 `basename(resolve(dirname, '../../..')) === 'agents'`；
    3. 上溯 4 层得到 `{profileDir}`，读取 `{profileDir}/fund-audit-client.json`（`fund-reviewer` 优先读取 `{profileDir}/fund-audit-reviewer.json` 获取写回 Key，缺失时回退只读配置）；任何锚点不满足即 **fail-closed** 返回中文配置指引，绝不回显 `apiKey` 或无关路径。
- **MCP 监听契约（P2-1）**：
  - 使用零第三方依赖 `node:http` 监听 `process.env.AGENT_MCP_HOST ?? '127.0.0.1'` 与 `Number(process.env.AGENT_MCP_PORT)`，响应 `POST /mcp`（与 `host.ts:1106, 1698` 挂载 URL `http://127.0.0.1:${port}/mcp` 严格匹配）。
  - 启动期内存静态暴露工具 Schema（< 50ms 完成 MCP 握手，远低于 `runtime.ts:23` 5s 预算）；单次远端请求超时 30s（上限 45s，低于 `mcp-client/src/index.ts:37` 60s 硬顶）。
- **内网地址校验与抗 DNS 重绑定（P2-5 + G4-4）**：
  - **默认契约**：严格对齐 `packages/huaanwork-policy/src/network.ts:53-68` 的 `isLanEndpoint` 规则，**仅放行字面内网 IP（回环、RFC1918、链路本地、IPv6 ULA）与 `.local`**，拒绝普通域名；
  - **可选域名模式（仅当配置显式开启 `allowLanHostname: true`）**：**禁用「先 `dns.lookup` 再 `fetch(hostname)`」的双解析模式**；所有远端请求统一经零依赖 `node:http` / `node:https` 发起并传入自定义 `lookup` 回调，在建连的同一次 DNS 解析中校验返回的全部 IP 均落入内网网段，并**直接将已校验的单个内网 IP 钉死到本次 socket 连接**（保留 TLS SNI `servername` 与证书主机名校验），同时**禁止自动跟随 3xx 重定向**（收到 `300–399` 响应即报错拒绝）。**残余前提声明**：开启域名模式仍依赖企业内网 DNS 解析结果可信与 HTTPS 证书校验。
- **工作区文件与敏感信息约束**：
  - `@fund-recon` 上传本地文件前强制校验 `realpath(file)` 位于 `realpath(process.cwd())` 内 + 后缀仅 `.docx/.pdf` + ≤ 50 MiB；
  - 脱敏所有异常，绝不在 stdout/stderr 或工具结果中回显 `apiKey`。
- **威胁模型与残余风险（R3-1 / G4-6 校准）**：
  1. **文件工具读取边界**：`packages/huaanwork-policy/src/decide.ts:93-98, 170-181` 对 `read`/`read_file`/`glob`/`grep` 在**全部三档（`ask`/`smart`/`full`）**强制 `pathsAreInside(workspaceRoot)`，只要工作区不包含 `{profileDir}`（**严禁将 `$HOME` 或用户目录根目录设为工作区**），文件读取工具无法读取 `{profileDir}/fund-audit-*.json`。
  2. **默认 `ask` 档边界**：`dsh-plugin-huaanwork/src/huaanwork-guardrails/policy.ts:477-482` 的 `packageRuntime` 仅放行本会话已挂载的 `mcp__*` 工具；普通 `bash`/`pwsh` 在 `ask` 档返回 `ask`（`decide.ts:247`），且智能体包子会话没有审批界面会被自动拒绝，文档提示注入无法借 `bash`/`pwsh` 读取凭证。
  3. **`smart` / `full` 档残余风险**：`decide.ts:247` 允许无元字符的非高危单条 `bash`/`pwsh` 命令在 `smart`/`full` 档直接放行且不做工作区路径检查，而 `workspace-write` 沙箱仅约束写、不拦截读工作区外文件。若用户在 `smart`/`full` 档审校含恶意提示注入的文档，模型可能借单条 `bash`/`pwsh`（如 `cat`）读取同操作系统用户下 `{profileDir}/fund-audit-*.json`（含 `0600` 凭证）并在对话或回写内容中泄出；Bridge 输出脱敏无法管到智能体直接调用 shell 读文件。
  4. **纵深缓解措施**：① 生产审校推荐始终保持默认 `ask` 档且禁止以 `$HOME` 为工作区；② 仅在复核员本机落盘独立 `fund-audit-reviewer.json` 并缩短写回 Key 有效期（30 天），普通审校机零写回权限暴露；③ 服务端通过 `audit_logs` 与 `last_used_ip` 审计异常调用并由 Quote Gate 拦截凭空捏造问题；④ 在 4 个智能体包提示词中声明禁止访问 `{profileDir}`（提示词仅作纵深提醒，不视为硬安全边界）。

---

### 4.2 四个 M2 签名智能体包规格（含 P2-3 / P2-4 / P2-6 / P2-7 闭环）

所有包遵循 `packages/agent-package-format/src/manifest.ts:40-58` 严格 Schema，走 M2 离线 Ed25519 签名上架 `agent-catalog-server`。所有 `slug` ≤ 15 字符、`rawName` ≤ 21 字符；按专家团公开名 `mcp__<slug>__<8位后缀>__<rawName>`（固定前缀 `17 + len(slug) + len(rawName)`）计算，四包最长公开工具名均 ≤ 51 字符，保持在 64 字符以内以维持可读命名（**注**：上游 `mcp-client` 对超 64 字符工具名会做规范化与哈希改写而非报错拒绝，此处短命名属于可读性推荐而非硬性阻断约束）；`allowSkills: []` 保开箱即用。

| 包 `slug`（长度） | `displayName` | 团内角色 | 团队态最长公共工具名 | 暴露 MCP 工具（最小权限） | 职责与核心工作流 |
| --- | --- | --- | --- | --- | --- |
| **`fund-recon`** (10) | 定期报告勾稽专员 | `executor` | **45** ≤ 64 | `upload_and_audit`, `trigger_audit`, `get_audit_status`, `list_reports`, `get_report_summary`, `get_ufa_summary`, `query_audit_issues`, `get_evidence_pack` | ① 上传工作区 DOCX/PDF 并触发服务端纯规则引擎；② 汇总数值勾稽与禁用词问题；③ 对高危/中危 UFA 失败项拉取确定性 `evidence_pack`，由本机大模型完成 5 类根因推理 |
| **`fund-compliance`** (15) | 定期报告合规审校 | `executor` | **50** ≤ 64 | `get_sections_toc`, `get_sections_text`, `get_report_summary`, `query_audit_issues` | ① 拉取章节目录，自动跳过 `table_heavy` 纯附注大表，锁定文字披露类章节；② 结合 HuaAnWork 法规知识库按 **5 大维度**（`text_auditor.py:8-13`）≤ 25k 字分批审查；③ 严格输出带 ≥ 8 字原文逐字引用（`quote`）与 `section_id` 的结构化清单 |
| **`fund-typo`** (9) | 定期报告错别字检测 | `executor` | **43** ≤ 64 | `get_sections_toc`, `get_sections_text` | **独立新建包，保持内置 `typo-check` 不变（P2-4 + G4-8）**：完整复制并适配 `agent-packages/typo-check/skill/SKILL.md` 的 7 类金融错别字规则、明确不报项、两可词与双盲双 lane + 仲裁机制；**默认 `ask` 档仅支持传 `report_id` 的只读 MCP 路径**（拉取服务端干净章节，绕开 `ask` 档 `bash/pwsh` 拦截）；未传 `report_id` 时兼容本地 DOCX，但该回退沿用 `typo-check` R9 依赖 `bash`/`pwsh` 提取，**在 `ask` 档被拒时如实提示用户先上传拿 `report_id` 或切换 `smart` 档；机制为派发级 `approval/policy=never` 钉死 + 档位决定是否 raise ask，`smart`/`full` 档本地回退已三档真机实测可用（见 D9 机制澄清）**；**硬约束 `quote` 截取包含错别字的 15–40 字完整句段** + 精确错词 `original`。**双盲取数方式（2026-12-20，缺口 4 方案 B）**：C4 v1 不给孙代挂包运行时附件，depth-2 lane 实测 0 个 `mcp__*`、0 次 bridge 调用、9/10 `NO_ACTION` ⇒ 改为**成员自己翻页读全正文后逐字内联进两个 lane 的 prompt**，lane 是纯文本审查员（禁 MCP、禁读本地派生物、禁自派 subagent）；双盲独立性来自两 lane 互不可见对方结果，不来自各自取数。内置 `typo-check` 保持字节不变，该偏离登记在 `fund-typo/RULES_SYNC.md`。两包规则变动时按同步清单人工对齐 |
| **`fund-reviewer`** (13) | 定期报告终审质检 | `reviewer` | **51** ≤ 64（`write_external_issues` 21 字符） | **`get_sections_toc`**, `get_report_summary`, `get_sections_text`, `query_audit_issues`, `get_ufa_summary`, **`write_external_issues`** | ① 独立交叉核验三路产出（核对统计、抽检原文引用、去除与 `banned_word` 重复条目）；② 优先加载 `{profileDir}/fund-audit-reviewer.json`（缺失时回退 `fund-audit-client.json`），审核通过后调用 `write_external_issues` 分 `huaanwork_compliance` / `huaanwork_typo` 写入原工作台并回报接收/拒绝明细；③ **权限不足降级（P2-7）**：若未配置写回 Key 或服务端返回 `403`，仍正常输出完整终审意见与问题清单，并明确提示「当前账号未开通工作台回写权限，已跳过回写，请联系管理员为复核账号签发写回 Key」；④ **TOC 挂载（2026-12-20，缺口 1 方案 A）**：`scanned_section_ids` 的完整性前置要求模型核实章节 id 全集，而正文分页只返回有正文的章节（空章节不出现在 `items` 里）⇒ 必须挂 `get_sections_toc` 取得权威全集与 `char_count`，否则模型只能猜 id（2026-12-19 实测声明 50 节、实读 36 节、含不存在的 `sec50`）。本项取代 `P2C-M1` 当时选择的「删 TOC 句」分支——该分支的降级理由「完整性前置不依赖 TOC」已被真机证伪 |

---

### 4.3 专家团、Skill、知识库与自动化配置（含 D11 / P2-2 / G4-3 / G4-5 闭环）

1. **专家团（`@team:fund-report-audit`）**：遵循 `docs/superpowers/specs/2026-11-21-expert-team-design.md` 的 `ExpertTeam` 数据结构；先派 `@fund-recon` 完成硬勾稽拿到 `report_id` → 并行派 `@fund-compliance` 与 `@fund-typo` 审校文字章节 → `unified` 统一审查（`maxRevisionRounds: 1`），由 `@fund-reviewer` 核验并回写工作台 → 主会话团长经 `result_present` 交付**保持默认 `markdown` 格式的主 Artifact（严禁覆盖 `artifactFormat` 为 `"html"`**；避免 `ArtifactHtmlView` 的 `<iframe sandbox="allow-scripts">` 阻断外链，**放弃 v2.0 设想的 HTML KPI 视觉卡片为换取外链可点击的有意取舍**）。因 `MarkdownText` 的 `sanitizeUrl`（`render.tsx:53-68, 542-545`）会丢弃相对路径，Artifact 中所有工作台深链接**必须使用服务端返回的绝对 URL `https://.../audit/{reportId}?issueId={issueId}`**（`workbench_url` / `workbench_issue_url`）；若 `INTEGRATION_WEB_BASE_URL` 未配置导致 URL 为 `null`，降级输出纯文本报告/问题编号，**严禁输出相对 `/audit/...`**。
2. **技能中心（Skills）**：`fund-compliance-spec`、`fund-disclosure-precheck`、`fund-recon-triage-playbook`（独立 `/skill` 复用，不阻塞包启动）。
3. **知识库（Knowledge Base）**：仅使用具备 `memory:read` 权限的 `admin` / `rule_admin` Key 运行 `export-kb-corpus.mjs`，通过 #13 分页接口（`limit` + `next_cursor` 翻页遍历）单向同步 `confirmed` 记忆（完整 `content` + `content_sha256`，并处理单条超限 `MEMORY_ITEM_TOO_LARGE`）+ 法规文件至只读知识库目录。
4. **自动化任务（Automations，`script` 型）**：基于 `templates/automations.json` 契约提供「披露期每日审核简报」（工作日 `08:30`）与「纯规则引擎健康巡检」（**每小时一次** `hourly`, `minute: 0`）。

#### 4.3.1 脚本自动化运行契约（P2-2 / G4-5 / G4-9 闭环）

因 `automations-host.ts:889-894` 以 `cwd = admission.root`（绑定项目时为 `project.root`、未绑定时为中立自动化目录 `neutralAutomationRootPath`，**均非脚本存放目录**）调用 `runScript`，且 `automations-host.ts:539-544` `spawn` 不传额外 `env`（宿主既不注入 `AGENT_*` 也不注入 `FUND_AUDIT_CLIENT_CONFIG`）：

- **落盘位置、初始化与绝对路径命令（G4-5 + R3-3）**：`init-fund-audit-client.mjs`（支持 `--profile-dir <path>`，目标目录不存在即报错退出、不静默创建）将脚本安装至 `{profileDir}/scripts/fund-audit/`（含 `fund-audit-daily-brief.mjs`、`fund-audit-health-check.mjs` 及无 Node 替代脚本 `*.sh` / `*.ps1`），在同目录写入 `.profile-root` 指针记录 `{profileDir}` 绝对路径，并**按 `{profileDir}` 实际绝对路径生成自动化任务命令**（含空格路径自动引号转义，绝不使用依赖工作区的相对路径 `node scripts/...`）。
- **命令形态与无 Node 替代脚本（G4-9）**：打包态 Electron 不向系统 `PATH` 暴露内置 `node`（注：仅 MCP Bridge 由桌面端直接以 Electron 内置 `process.execPath` 跑在 Node ≥ 22 上，`HuaAnWork-Desktop/package.json:8`）。外部办公机脚本默认调用系统 `node`（**要求 ≥ 18**，推荐 ≥ 20 LTS，仅使用原生 `fetch` 与内置模块）；对于未安装全局 Node.js 的办公机，提供**无 Node 替代模板**——POSIX 仅使用系统自带 `bash` + `curl` + `awk`/`sed`（不使用 macOS 未必预装的 `python3`），Windows 使用纯 `pwsh`（`Invoke-RestMethod` + `ConvertFrom-Json`）。
- **凭证读取与直连模式（G4-5）**：脚本**直连服务端 HTTPS 集成网关**（不经过 MCP Bridge）。凭证查找顺序：**① 主路径**——从脚本自身位置（Node `import.meta.url` / `bash` `$0` / `pwsh` `$PSScriptRoot`）同目录读取 `.profile-root` 指向的 `{profileDir}/fund-audit-client.json`；**② 回退路径**——平台默认 profile 路径（macOS/Linux `~/.huaanwork/profiles/desktop/fund-audit-client.json`，Windows `%USERPROFILE%\.huaanwork\profiles\desktop\fund-audit-client.json`）；`FUND_AUDIT_CLIENT_CONFIG` 仅作为**进程启动前系统/用户 Shell 已预先设置时的最高优先级可选覆盖**（宿主不会注入）。
- **输出预算与空闲超时防护**：输出严格裁剪为 **≤ 24 KiB**（留足余量，低于 `automations-store.ts:520` `OUTPUT_MAX_CHARS = 32 * 1024` 截断线）；HTTP 请求设 20 秒超时并在发起时输出首行状态日志，避免触发无输出空闲超时。
- **告警语义与保留窗口（实测源码纠偏）**：
  - 正常完成以 **退出码 `0`** 退出；
  - `fund-audit-health-check` 检测到服务端不可达、`llm_mode !== "zero_llm"`、`ufa_rules_count === 0` 或扫描器停滞异常时，输出明确中文告警摘要并以**退出码 `1`** 退出；`automations-host.ts:627, 898` 将该次运行标为 `status: 'error'` 并发射 `automation/run-end` 事件，由桌面端渲染层 `App.tsx:2479-2483` 经 `runEndNeedsFailureNotice(event.status)` 调用 `notifyRunFailed()`（`api.ts:362-368`，Web `Notification` API，**不经过 `notifyOnJobFailure` 开关**；当桌面端在线且系统通知权限开启时弹出失败提醒，否则静默降级并在任务历史保留 `error` 记录）；
  - 巡检频率设定为**每小时一次**（每日 24 次），对照 `stores.ts:427` 的 **`RUNS_LIMIT = 50`**（每个任务保留最近 50 条运行记录，覆盖约 50 小时 / 超 2 天历史窗口；`AUTOMATION_SESSION_RETAIN_LIMIT = 20` 仅控制 `agent` 型任务会话目录，`script` 型任务不创建 `sessionId`）。

---

## 5. 实施里程碑、工作量拆分与迁移回滚（含 I5 校准）

### Phase 1a：纯规则底座 + 鉴权 + 回写核心（预估 5–6 人日）

| 路径 | 改动摘要 |
| --- | --- |
| `数字员工/backend/app/core/config.py` | 新增 `SERVER_ZERO_LLM_MODE`、`INTEGRATION_WEB_BASE_URL`（空默认）、`ALLOW_SELF_SERVICE_API_KEYS`（`False` 默认） |
| `数字员工/backend/app/models/models.py` + 新 Alembic 迁移 | 新增 `IntegrationApiKey` 表（含完整 `downgrade()` 删除表与索引） |
| `数字员工/backend/app/core/security.py` + `routers/api_keys.py` + `schemas/api_key.py` | `haw_ak_` 双轨实时鉴权、`api_key.id` 限流、300s 节流 `last_used_at`、`require_scope()`、管理与受限自助路由（含 `fund_accountant` level-1 同权校验，以及 `force_rerun=true` 的 `rule_admin` level ≥ 3 强校验） |
| `数字员工/backend/app/services/extraction_pipeline.py` & `audit_pipeline.py` & `text_auditor.py` & `result_aggregator.py` | 强制 `SERVER_ZERO_LLM_MODE` 跳过所有 LLM 节点与通道 B（含 `audit_only=True` 残存 `extracted_data`）；补齐 `audit_pipeline.py:614` `"sections"` 落库；抽离 `run_banned_word_scan()` 与独立开关 `audit_channel_banned_words_enabled` 并去重；`persist_pipeline_issues` 实施 **Scoped Diff 消除作用域改造**（按实际执行通道收窄，零 LLM 保留待处理非禁用词 `ai_audit` 与通道 B `data_validator`、仅精确淘汰旧禁用词形态 `ai_audit`），`_PIPELINE_OWNED_SOURCES` 纳管 `banned_word` 隔离 `huaanwork_*` |
| `数字员工/backend/app/services/text_quote_gate.py` & `text_banned_word_hits.py` & `external_issue_writer.py` | 提升 `normalize_with_map()`；新增 `validate_external_issue_quote()`（7 种 Quote Gate 拒绝原因枚举 + `external_issue_writer` 第 8 项写拒绝原因 `payload_too_large` + 偏移降级）；实现 Redis+DB 两级锁、原子条件更新与 `已消除` 原位复活（`reopened` 系统态直写，不经 `validate_status_transition`） |
| `数字员工/backend/app/services/analytics_classification.py` & `analytics_metrics.py` | 补齐 `banned_word` / `huaanwork_*` 来源分类与雷达映射 |
| `数字员工/backend/tests/test_phase1a_*.py` + 空跑基线实测 | 覆盖零 LLM 实测耗时基线（`LLM_API_KEY=""` + `SERVER_ZERO_LLM_MODE=true`）、外发 LLM 拦截断言、`audit_channel_banned_words_enabled` 独立启停、Scoped Diff 保留待处理非禁用词 `ai_audit` 与通道 B `data_validator`（及旧禁用词 `ai_audit` 淘汰）、level-1/2 调 `force_rerun=true` 拒 `403 FORCE_RERUN_FORBIDDEN`、API Key 实时吊销/白名单/限流、并发回写 `409`、Quote Gate 全原因枚举、`已消除` 复活与人工状态不覆写 |

### Phase 1b：完整集成网关 + MCP Server + 前端精准高亮（预估 4–5 人日）

| 路径 | 改动摘要 |
| --- | --- |
| `数字员工/backend/app/services/integration_service.py` + `schemas/integration.py` + `routers/integration.py` | 完成全部 13 个 `/api/v1/integration/*` 端点、幂等上传、24 KiB 分页守卫、`POST /reports/{id}/audit` 的 `force_rerun=true` `rule_admin` 门禁、`memory:read` 角色限制（`rule_admin`+） |
| `数字员工/backend/app/routers/mcp_server.py` + `main.py` | 注册无状态 Streamable HTTP `POST /mcp`（按 Scope 裁剪工具）与协议一致性测试 |
| `数字员工/frontend/src/views/audit-workbench/{issuePresentation.ts,auditPanelClassification.ts,useAuditWorkbench.ts,highlight.ts}` + `LoginView.vue` | 新来源标签与分类、`?issueId=` 自动选中、跨节点 `TreeWalker` 安全 `<mark>` 高亮与降级提示、登录 `redirect` 相对路径校验与 Vitest 单测 |

### Phase 2：HuaAnWork 四智能体包 + 专家团 + 自动化脚本 + 联调（预估 7–9 人日）

| 产出 | 改动摘要 |
| --- | --- |
| Bridge 共享内核、构建脚本与配置工具 | 单一源码 `bridge-core.mjs`（含 `node:http(s)` 自定义 `lookup` 单次解析钉死内网 IP + 禁止 3xx 重定向）+ `scripts/build-fund-audit-packages.mjs`（构建并分发至 4 个包 `tools/mcp/server.mjs`，自动校验 4 份内核 SHA-256 一致、单文件 < 25 KiB 及 `parseAgentPackageManifest` 通过）+ 沙箱外手工执行的 `init-fund-audit-client.mjs`（支持 `--profile-dir` 且缺失即报错、双 Key 分离落盘 `fund-audit-client.json` / `fund-audit-reviewer.json`、写 `.profile-root` 与脚本、按绝对路径生成自动化命令） |
| 自动化脚本与模板（自 Phase 1b 归并） | `fund-audit-daily-brief.mjs`、`fund-audit-health-check.mjs`（系统 `node` ≥ 18）、无 Node 替代 `.sh`（`bash` + `curl` + `awk`/`sed`，无 `python3`）/ `.ps1`（`pwsh`）脚本，以及使用脚本绝对路径的 `automations.json` 每小时/每日生成模板 |
| 4 个智能体包 | `fund-recon`、`fund-compliance`、`fund-typo`（独立于内置 `typo-check`，含 15–40 字完整 `quote` 约束、规则同步清单；仅 `report_id` MCP 路径支持默认 `ask` 档，本地 DOCX 回退注明仅 `smart`/`full` 档）、`fund-reviewer`（优先读 `fund-audit-reviewer.json`，含无写回权限/`403` 降级），走 M2 离线 Ed25519 签名上架 |
| 专家团 + Skills + KB 导出 | `fund-report-audit` 模板（保持默认 `artifactFormat: "markdown"` 不覆盖为 `html`，仅输出绝对 HTTP(S) 工作台深链接）、3 个技能中心 Skill、`export-kb-corpus.mjs` |
| 端到端验收证据 | 真机脱敏报告全链验收 + 安全负例验证 |

### Alembic 迁移与回滚方案

- 数据库结构共新增两张表：Phase 1a `integration_api_keys`，以及 2026-12-14 Owner 裁定的 Phase 1b `integration_upload_idempotency`（`audit_issue.issue_source` 现有 `String(32)` 足够，无需改列）。
- `integration_api_keys` 的 `upgrade()` 创建表与 `user_id`、`key_prefix`、`key_hash` 索引；`downgrade()` 先删索引再 `op.drop_table("integration_api_keys")`。
- `integration_upload_idempotency` 持久化 `(user_id,idempotency_key)` 唯一约束、文件 SHA-256、`report_id/task_id` 与调度认领状态，不存文件内容或 API Key；其迁移提供完整 `downgrade()`，并在独立 PG 验证 upgrade→downgrade→upgrade。回滚只删除新增表，对既有业务表与历史审核问题零影响。

---

## 6. 核心验收清单（客观 PASS 判据）

1. **彻底零 LLM、Scoped Diff 与无外发网络验证**：
   - 在集成测试中使用 monkeypatch 拦截 `LLMClient` 所有方法及 `httpx.AsyncClient.send`（调用即失败断言），配置 `SERVER_ZERO_LLM_MODE=true`（即使同时保留非空 `LLM_API_KEY`）跑通手工触发（`audit_only=False`）与扫描入库（`audit_only=True`）两条路径，确认零 LLM 调用且 `parsed_structure.sections` 均已完整落库；
   - **Scoped Diff 留存验证（G4-1）**：在存量报告预置 1 条「待处理」非禁用词 `ai_audit`、1 条「待处理」旧禁用词 `ai_audit`（`title="禁用词：..."` + `description="命中禁用词「..."`）、1 条「待处理」通道 B `data_validator`（并在 `parsed_structure` 保留旧 `extracted_data`），在 `SERVER_ZERO_LLM_MODE=true` 下跑通 `audit_only=True` 与 `audit_only=False` 两条 diff 路径，验证：通道 B 未执行、旧禁用词 `ai_audit` 置「已消除」且生成 `banned_word` 新行、**非禁用词 `ai_audit` 与通道 B `data_validator` 均保持「待处理」未被误消除**；
   - 实测清空 `LLM_API_KEY`、不启动 `channel_l_worker` 跑标准 50 页测试 DOCX，记录通道 U + 禁用词耗时基线；验证 `audit_channel_banned_words_enabled=false` 时跳过禁用词扫描，且标准模式下禁用词与通道 C 互不重复。
2. **回写 Quote Gate、并发锁、`force_rerun` 门禁与状态机保护**：
   - 分别提交命中 7 种 Quote Gate 拒绝原因（`section_not_found`、`quote_too_short`、`dropped_quote_mismatch`、`original_missing`、`original_not_in_quote`、`duplicate_in_batch`、`invalid_field`）与第 8 项写前体积拒单（`payload_too_large`）的样本，确认均进 `rejected[]` 不入库；Unicode 跨行映射失败样本触发降级只存 `quote` 不拒单；
   - 并发发起同 `(report_id, issue_source)` 回写，确认互斥返回 `409 CONCURRENT_WRITE`；
   - **`force_rerun` 权限与存量保护验证（G4-2）**：① level-1（`auditor`/`fund_accountant`）与 level-2（`reviewer`）调用 `POST /api/v1/integration/reports/{id}/audit` 传入 `force_rerun=true` 均返回 `403 FORCE_RERUN_FORBIDDEN`；② level-1 调集成重跑（`force_rerun=false` Scoped Diff）后，1 条「已确认」的 `data_validator` 与 1 条「已确认」的非禁用词 `ai_audit` 仍保持「已确认」；③ `rule_admin` 调 `force_rerun=true` 后，已确认的 `huaanwork_*` 保持「已确认」，流水线自有行按 `replace` 契约重建；
   - 外部回写 `sync_mode="diff"` 将未命中旧行置为「已消除」后再次回写命中同一问题，确认由回写引擎直接更新状态原位 `reopened` 恢复为「待处理」（不调用用户态 `validate_status_transition`）且无重复行。
3. **鉴权、限流与深链接配置边界**：
   - 停用用户 / 吊销 API Key / 收缩 `allowed_fund_codes` 后下一次请求立即返回 `401` / `403`；验证 `fund_accountant` 可正常使用已授权只读/提审 Scope，`auditor`/`fund_accountant` 调 `memory:read` 及 `issues:write_external`、自助签发默认关闭均返回 `403`；限流按 `api_key.id` 独立隔离；
   - `APP_DEBUG=False` 且未配 `INTEGRATION_WEB_BASE_URL` 时，接口返回 `workbench_url: null`（无 `localhost` 泄露）；未登录打开 `/audit/{reportId}?issueId={issueId}` 登录后自动跳回目标报告与问题高亮；
   - `POST /mcp` 通过 `initialize` / `tools/list` / `tools/call` / 越权工具拒绝 / 24,576 B 分页上限协议一致性测试。
4. **前端安全 DOM 高亮与 XSS 防护**：
   - Vitest 覆盖跨行内标签（`<b>`/`<span>`）文本高亮、多空白规范化匹配、同章节重复文本优先匹配、定位失败降级提示，以及含 `<script>`/`<img onerror>` 的恶意 `quote` 不产生可执行 DOM 节点。
5. **HuaAnWork 全链、网络防重绑定、脚本契约与安全边界**：
   - 运行 `scripts/build-fund-audit-packages.mjs` 验证四包 `tools/mcp/server.mjs` 内核 SHA-256 完全一致、单文件 < 25 KiB、全部通过 `parseAgentPackageManifest`；
   - 默认 `ask` 档下运行 `@team:fund-report-audit ./测试年报.docx`，无需切 `smart` 档或人工逐次审批，自动完成「工作区上传硬勾稽 → 并行合规+双盲错别字 → 独立审查经 Quote Gate 回写 → **保持默认 Markdown 主 Artifact 交付，输出由 `INTEGRATION_WEB_BASE_URL` 拼出的绝对 `http(s)://.../audit/{id}?issueId=...` 深链接并可点击在系统浏览器打开**」（同时确认相对 `/audit/...` 不会被渲染为可点击链接，且基准 URL 为空时退化为纯文本问题编号）；
   - 验证 `@fund-typo`：`ask` 档传 `report_id` 走 MCP 跑通双盲检测（**双盲判据按缺口 4 方案 B 改述**：成员自己翻页读到 `next_offset === null` 后把正文逐字内联给两个 lane，两 lane 各自独立产出 findings 且互不可见对方结果；**不再要求 lane 自身发起 bridge 调用**——C4 v1 不给孙代挂 MCP，该要求结构上不可满足）；未传 `report_id` 的本地 DOCX 回退被拒并如实提示上传或切 `smart` 档，**取证须写明机制是「派发级 `approval/policy=never` 钉死 + 档位决定是否 raise ask」，不得记成 DOCX 专属工具级门控**；`smart`/`full` 档放行已于 2026-12-20 三档真机实测确认（smart 档 `textutil` 真跑、`wc` 380 行/15,656 B；full 档连 shell 元字符也放行），**persona 的拒绝提示是档位条件的、不是独立第二层防线**；
   - 验证凭证隔离与降级：`fund-audit-reviewer.json` 缺失或无 `issues:write_external` 权限返回 `403` 时，`@fund-reviewer` 降级出完整终审意见；非复核员机器上不落盘写回 Key；
   - 验证 Bridge 网络安全与重绑定防护：Bridge `POST /mcp` 握手 < 1s；拒绝工作区外路径/符号链接、拒绝字面公网 IP 与默认拒绝普通域名、拒绝 3xx 重定向；开启 `allowLanHostname: true` 时单测 mock 自定义 `lookup` 返回公网 IP 被拒绝建连；
   - 验证安装器与脚本契约：`init-fund-audit-client.mjs --profile-dir` 对不存在目录报错退出；生成带脚本绝对路径的命令，在非脚本目录 `cwd` 且宿主未注入 `FUND_AUDIT_CLIENT_CONFIG` 时成功读 `.profile-root` 并直连 HTTPS；巡检异常返回退出码 `1`，记录为 `error` 并触发 `automation/run-end` → `notifyRunFailed()` 通知路径。

---

## 7. 修订记录

### v2.0 → v2.1（第一轮评审校准）

| 评审项 | 复核校准与决策 | 修订落点 |
| --- | --- | --- |
| **C1 + 额外 P0** | 核实 `audit_pipeline.py` 三处 `LLM_API_KEY` 判断与 `channel_u_service.py` 零 Stage 2.5/3 依赖；额外发现 `audit_pipeline.py:614` 漏落库 `"sections"`；改用目标耗时与空跑基线 | §1 D1、§3.1 阶段对照表、`audit_pipeline` 修复、§5 Phase 1a、§6 #1 |
| **C2** | 确认禁用词归属变更影响面；抽离统一 `run_banned_word_scan()` 消除标准模式重复；明确历史 `ai_audit` 数据不迁移；全仓补齐 `analytics_classification` / `analytics_metrics` / 前端分类 | §1 D2、§3.1 影响面清单、§5 Phase 1a |
| **C3** | 引入 Redis + DB 行锁（并发返回 `409`）与 `WHERE status='待处理'` 原子消除；引用 `routers/issues.py` `VALID_STATUSES`；明确「已消除」再命中原位 `reopened` | §1 D5、§3.4 并发与 Diff 规则、§6 #2 |
| **I1（决策项 1）** | 确定默认 `ALLOW_SELF_SERVICE_API_KEYS=False` 且永久禁止自助申请写回/记忆导出；`memory:read` 仅限 `rule_admin`+；限流改用 `api_key.id`、无权限缓存即时生效、`last_used_at` 300s 节流 | §1 D7、§3.2、§6 #3 |
| **I2（决策项 2）** | 保留 `quote_gate()` 原签名；提升 `normalize_with_map()`；新增 `validate_external_issue_quote()` + 7 种 `rejected[].reason` 枚举 + 偏移降级；`@fund-typo` 强约束 15–40 字完整句段 | §1 D4/D9、§3.4、§4.2、§6 #2 |
| **I3 / I4 / I5 & Minor** | 规范 `TreeWalker` 安全 `<mark>` 高亮、生产空 URL 不回落 localhost、`LoginView` 相对路径校验；Phase 1 拆分为 1a/1b 附 `downgrade()` 回滚方案；界定无状态 `POST /mcp` | §1 D6、§3.1、§3.5、§5、§6 |

### v2.1 → v2.2（第二轮复审与桌面源码核实校准）

| 评审项 | 复核校准结论 | 修订落点 |
| --- | --- | --- |
| **P2-1** | 核实 `runtime.ts:432,486,574-586` 与 `host.ts:1106,1698`：删掉不可达的显式 env/参数路径分支，仅留 `import.meta.url` 推导并精确校验 `dirname/../../agent.json` 与 `basename(up3)==='agents'`；明确监听 `AGENT_MCP_HOST`/`AGENT_MCP_PORT` 的 `POST /mcp` | 顶部源码凭据表、§1 D8、§4.1 |
| **P2-2** | 核实 `automations-host.ts:531-594` 与 `automations-store.ts:54,520`：新增脚本自动化运行契约（落盘目录、无 Node 兜底、凭证寻址、≤ 24 KiB 输出、异常退出码 `1` 告警、巡检改每小时匹配 20 条保留上限） | 顶部源码凭据表、§1 D10、§4.3.1、§5 Phase 1b、§6 #5 |
| **P2-3** | 按 `17 + len(slug) + len(rawName)` 修正 4 包长度（45 / **50** / **43** / **51**），移除错误的 `rawName ≤ 19` 表述，明确 ≤ 64 字符为可读性建议而非硬门禁 | §4.2 |
| **P2-4** | 明确内置 `typo-check`（`tools.mode: "none"`）不变，新建 `@fund-typo` 独立复制其规则与双盲提示词并建立同步清单 | §1 D9、§4.2、§5 Phase 2 |
| **P2-5** | 对齐 `network.ts:53-68` `isLanEndpoint` 口径，域名需经 `dns.lookup({ all: true })` 全部解析 IP 校验入内网且设 `redirect: 'error'` 防 DNS 重绑定 | 顶部源码凭据表、§4.1、§6 #5 |
| **P2-6** | 新增 `scripts/build-fund-audit-packages.mjs` 单核分发构建与 4 包 SHA-256 一致性 / < 25 KiB 检查 | §5 Phase 2、§6 #5 |
| **P2-7** | 明确 `init-fund-audit-client.mjs` 由用户/IT 在沙箱外手工运行与管理员分发写回 Key 策略；补充 `@fund-reviewer` 遇 `403` 无写回权限时的降级行为 | §1 D8、§4.1、§4.2、§6 #5 |
| **P2-8** | 核实 `core/rbac.py:12-18` `ROLE_HIERARCHY`，明确 `fund_accountant` 与 `auditor` 同属 level 1，可申请与使用 level-1 Scope | §3.2、§5 Phase 1a、§6 #3 |
| **P2-9** | 新增独立开关 `audit_channel_banned_words_enabled`（与通道 C 解耦，fail-open 默认开启），确保标准模式下通道 C 开关不影响确定性禁用词扫描 | §1 D2、§3.1、§5 Phase 1a、§6 #1 |
| **额外发现 P1（Artifact 深链接）** | 核实 `ArtifactHtmlView.tsx:8, 112` 使用 `<iframe sandbox="allow-scripts">` 阻断外链；主交付改为 `ArtifactMarkdownView`（`artifactFormat: "markdown"`）保证深链接可点击打开原工作台 | 顶部源码凭据表、§1 D11、§2、§4.3、§5 Phase 2、§6 #5 |

### v2.2 → v2.3（第四轮复核 §9 逐项源码校准）

| 评审项 | 复核校准结论 | 修订落点 |
| --- | --- | --- |
| **G4-1**（部分属实含夸大） | 核实 `result_aggregator.py:108-114` 会误消除零 LLM 跳过通道 C/B 的待处理行且 `audit_pipeline.py:713-715` 在 `audit_only=True` 仍读旧 `extracted_data`，但需纠偏「D10 夜间扫描是受影响主路径」（`scanner.py:555-595` 建新版本 `Report` 无旧问题，实际影响既有报告重跑）。改为 **Scoped Diff**（按实际执行通道收窄，保留非禁用词待处理 `ai_audit` 与通道 B `data_validator`、仅精确匹配旧禁用词形态淘汰）+ 零 LLM 强制跳过通道 B | §1 D1/D2/D10、§3.1 阶段表与影响面清单、§5 Phase 1a、§6 #1 |
| **G4-2**（属实） | 核实 `result_aggregator.py:75-79` `mode="replace"` 无状态过滤物理删全源、`reports.py:577-585` 要求 `rule_admin`。集成 `force_rerun=true` 恢复强制 `ROLE_HIERARCHY >= rule_admin`（`403 FORCE_RERUN_FORBIDDEN`）并补足留存断言 | §1 D7、§3.2、§3.3 #3、§5 Phase 1a/1b、§6 #2 |
| **G4-3**（属实） | 核实 `render.tsx:53-68, 542-579` 与 `file-link.ts:13` 会将相对 `/audit/...` 剥为纯文本；D11 改为「禁止覆盖 `artifactFormat` 为 `html`、深链接必须为 `INTEGRATION_WEB_BASE_URL` 绝对 HTTP(S) URL（空则退化纯文本编号）」 | 顶部源码凭据表、§1 D11、§2、§4.3、§5 Phase 2、§6 #5 |
| **G4-4**（属实） | 核实「先 `dns.lookup` 再 `fetch`」存在 TOCTOU 竞争且 `redirect: 'error'` 不防重绑定；改为默认仅字面内网 IP/`.local`，可选域名模式用 `node:http(s)` 自定义 `lookup` 单次解析钉死内网 IP + 禁 3xx 重定向 | §1 D8、§4.1、§5 Phase 2、§6 #5 |
| **G4-5**（属实） | 核实 `automations-host.ts:235-241, 539-544, 889-894` 以 `admission.root` 为 `cwd` 且 `spawn` 不注入自定义 env；改为 `init-fund-audit-client.mjs` 生成脚本绝对路径命令、凭证主靠同目录 `.profile-root` 寻址 | 顶部源码凭据表、§1 D10、§4.3.1、§5 Phase 2、§6 #5 |
| **G4-6**（属实，校准 R3-1） | 核实 `decide.ts:93-98, 170-181, 247` 与 `policy.ts:477-482`：`read_file` 全档限工作区、`ask` 档 `bash` 在子会话被拒、真实残余风险在 `smart`/`full` 档单条 `bash`/`pwsh`。补写威胁模型与 `fund-audit-reviewer.json` 写回 Key 分离配置 | 顶部源码凭据表、§1 D8、§4.1、§4.2、§5 Phase 2、§6 #5 |
| **G4-7**（属实） | 核实 `issues.py:35-37` `STATUS_TRANSITIONS` 不含 `已消除 → 待处理`；明确 `reopened` 由回写引擎直写状态字段，不走 `validate_status_transition` | §1 D5、§3.4、§5 Phase 1a、§6 #2 |
| **G4-8**（属实） | 核实 `typo-check/skill/SKILL.md:16, 22-23, 54` 依赖 `bash`/`pwsh`；明确 `@fund-typo` 传 `report_id` 的 MCP 路径才兼容默认 `ask` 档，本地 DOCX 回退仅限 `smart`/`full` 档 | §1 D9、§4.2、§5 Phase 2、§6 #5 |
| **G4-9**（4 项属实 + 2 项源码事实纠偏） | 吸收：`init-fund-audit-client.mjs --profile-dir` 且缺失即报错；自动化脚本移入 Phase 2；去掉「零依赖」与 `python3`（改 `bash+curl+awk/sed` / `pwsh`）；脚本 `node` 放宽 ≥ 18（仅 Bridge 用 Electron 内置 Node ≥ 22，`package.json:8`）；放弃 HTML KPI 卡片注明为有意取舍。**纠偏两项误读**：① 脚本运行记录留存上限为 `stores.ts:427` **`RUNS_LIMIT = 50`**（`AUTOMATION_SESSION_RETAIN_LIMIT = 20` 仅限 `agent` 会话目录）；② 脚本失败通知经 `automations-host.ts:717-729` `automation/run-end` → `App.tsx:2479-2483` → `api.ts:362-368` `notifyRunFailed()`，不经过 `notifications.ts:66` 的 `notifyOnJobFailure` | 顶部源码凭据表、§1 D8/D10/D11、§4.1、§4.3、§4.3.1、§5 Phase 1b/2、§6 #5 |
