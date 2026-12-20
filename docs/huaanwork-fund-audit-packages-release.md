# 基金定期报告审校四包生产上架与联调 Runbook（R1 / R3 / R6）

- 日期：2026-12-20
- 性质：**生产上架与联调指引，不是执行记录**。本仓库未触碰生产 catalog、未生成/未持有/未提交任何生产私钥；生产签名、生产 keyring 下发与生产目录运维全部是 owner / 运维动作。
- 上级 runbook：[`docs/huaanwork-agent-packages-m2.md`](./huaanwork-agent-packages-m2.md)（下称 M2 runbook）。M2 的服务启动、keyring 纪律、审查/签名/安装/撤销命令均以该文件为准，本文不另造冲突命令。
- 关联文档：[`docs/huaanwork-three-agent-packages-release.md`](./huaanwork-three-agent-packages-release.md)（三包上架先例）、[`docs/superpowers/specs/2026-12-13-fund-report-digital-employee-integration-design.md`](./superpowers/specs/2026-12-13-fund-report-digital-employee-integration-design.md)（设计规格）、[`docs/evidence/fund-report-phase2.md`](./evidence/fund-report-phase2.md)（Phase 2 验收证据与裁定）。

## 0. 对象、运行时前提与三包指引差异

四包源位于 `dsh-plugin-huaanwork/agent-packages/`：

| slug | displayName | 角色 | tools |
| --- | --- | --- | --- |
| `fund-recon` | 定期报告勾稽专员 | 上传报告、硬勾稽与证据分诊 | `mcp`（`tools/mcp/server.mjs`） |
| `fund-compliance` | 定期报告合规专员 | 章节法规与禁用词审校 | `mcp`（`tools/mcp/server.mjs`） |
| `fund-typo` | 定期报告错别字检测 | 独立于内置 `typo-check` 的双盲错别字审校 | `mcp`（`tools/mcp/server.mjs`） |
| `fund-reviewer` | 定期报告终审复核员 | 核验、TOC 全集比对与 Quote Gate 回写 | `mcp`（`tools/mcp/server.mjs`） |

与三包上架指引的关键差异：

- **必须使用四包专用播种脚本** `dsh-plugin-huaanwork/scripts/fund-audit/seed-fund-audit-packages.mjs`。不得复用 `scripts/seed-agent-packages.mjs`（后者仅支持 `tools.mode="none"`，会拒绝 MCP 包）。
- **单核 Bridge 一致性**：四份 `tools/mcp/server.mjs` 由单一源码 `dsh-plugin-huaanwork/scripts/fund-audit/bridge-core.mjs` 构建分发，SHA-256 必须完全一致且单文件 `< 25 KiB`（当前基线 25,506 B）。
- **内置 `typo-check` 保持不变**：`fund-typo` 是独立包，内置 `typo-check` 字节不受影响；运行目录不会写入 `fund-typo/RULES_SYNC.md`。
- **运行时前提**：
  - 默认 `guard_mode: "ask"`（推荐生产档位；`smart`/`full` 下同用户 shell 读取凭据的残余风险未消除，工作区严禁设为 `$HOME` 或用户目录根）。
  - 产品默认 `subagent.maxDepth = 2`（双盲方案 B 由成员会话翻页读全正文后逐字内联交给两个 depth-2 lane；lane 不挂 MCP 工具是预期设计）。
  - `fund-reviewer` 已挂载 `get_sections_toc`，并要求回写回执携带内容型守卫字段 `preserved_stale`（服务端对应提交 `1344f89`，已在后端 `origin/main`）。
  - **隔离验证 ≠ 生产上架验收（R1）**：`m2-sign-fund-audit-packages.mjs` 的一次性 keyring 与临时目录 PASS 仅证明签名链路可用，不替代本指引的生产上架步骤。

## 1. 前置冲突核对（R1）

在向生产 catalog 提交任何包之前，必须确认生产 `{AGENT_CATALOG_ENTRIES_DIR}` 中不存在与四个 slug 同名的 legacy 条目（`fund-recon` / `fund-compliance` / `fund-typo` / `fund-reviewer`）。

- `agent-catalog-server` 的 `legacyConflict()` 会对同名 legacy 条目返回 `409 legacy-conflict`；且新包未设置 `migrationFrom`，因此同名条目（尤其 `kind:"tool"`）必须在提交前退役。
- 退役属于部署侧运维动作（`{AGENT_CATALOG_ENTRIES_DIR}` 由服务端只读枚举，见 M2 runbook §2）。
- 执行 §3.2 播种脚本时传入 `--entries-dir <生产 entriesDir>` 可在写入任何包前自动做冲突预检（若检测到同名条目即 fail-closed 退出）。

## 2. 签名纪律（R1）

完整要求见 **M2 runbook §4**。关键约束：

- 生产 Ed25519 私钥仅存放在离线签名机（PKCS#8 PEM，`chmod 0600`），绝不进入 git、Profile、catalog 服务或桌面设置。
- 生产公钥 keyring 由 IT 下发到每个需要安装/运行的 Profile：`{profileDir}/agent-catalog-keyring.json`（恰好一个 `slot: 1`，最多一个 `slot: 2`；`keyId` 等于公钥字节 SHA-256）。
- CI、隔离探针与验收脚本生成的临时密钥**永不**进入生产 keyring。
- 双槽轮换与吊销均走离线配置/CLI，桌面端不提供 keyring 编辑 UI。

## 3. 四包生产上架步骤（R1）

### 3.1 源码与 Bridge 预检

在仓库根目录执行：

```bash
node --experimental-strip-types dsh-plugin-huaanwork/scripts/build-fund-audit-packages.mjs --check
```

预期退出码 `0`，输出 `fund-audit bridge verified: 4 packages, sha256=..., bytes=...`（且 `bytes < 25600`）。

### 3.2 播种到生产 creator profile

```bash
node --experimental-transform-types \
  dsh-plugin-huaanwork/scripts/fund-audit/seed-fund-audit-packages.mjs \
  --profile <生产 creator profileDir> \
  --entries-dir <生产 entriesDir>
```

脚本行为与约束：

- 目标 `<生产 creator profileDir>` 必须已存在且为目录；缺失时 fail-closed，不静默创建。
- 若目标 profile 内任意目标 slug 已存在 `catalog:<slug>` 状态键或 `.signature/` 目录，立即在零写入前拒绝退出（避免破坏已签名消费 profile）。
- 写入前先完成全部四包 manifest、单文件/整包字节预算、`validateAgentPackageFiles` 与单核 Bridge SHA-256 校验，并保留 `agents-state.json` 中其他无关条目。
- 成功后 stdout 输出 JSON，包含 `seeded`、`bridgeSha256`、`entriesPrecheck` 与四包各自重新生成的 `draftId`。
- **发布后不要重跑本脚本**：脚本以 `replace: true` 写入并把本地状态重置为 `{ enabled: true, publishStatus: "none" }`，重跑会替换源并重置本地发布记录。

### 3.3 提交发布 → 离线逐包审查与签名（M2 runbook §6）

按 **M2 runbook §6** 原文执行，四包必须逐包独立处理、**互不复用**回执：

1. 在 creator 桌面端「我的智能体」逐个提交 `fund-recon`、`fund-compliance`、`fund-typo`、`fund-reviewer`，记录 4 组独立 `submissionId`。
2. 在离线签名机设置 `AGENT_CATALOG_URL` 与三 token 后，对每个 `submissionId` 独立执行 `pending` → `review <submissionId> --out <独立 reviewDir>`。
3. 核对复算 digest 一致后，逐包执行 `approve <submissionId> --review <reviewDir>/review.json --private-key <离线签名机私钥> --slot 1 --yes`。
4. 驳回、下架申请、撤销语义与命令均以 M2 runbook §6 / §8 为准。

### 3.4 客户端安装、启用与运行前验签（M2 runbook §7 / §8）

- 在目标消费端确认已下发生产 `agent-catalog-keyring.json` 后，从广场安装四包。
- 首次安装默认关闭，需逐包启用；更新只允许向上版本；每次 `@slug` 运行前都会重新验签并检查撤销列表。
- 下架（delist）只修改目录元数据与卡片状态，不是安全处置；撤销（revoke）才中止运行且不可逆。

## 4. 服务端部署、客户端安装与 R3 合规切换检查清单

### 4.1 服务端环境变量与数据前置（`数字员工/backend`）

- [ ] `SERVER_ZERO_LLM_MODE=true`（零 LLM 规则引擎模式，确保巡检健康门禁通过）。
- [ ] `APP_DEBUG=false`，并配置强随机 `JWT_SECRET`（不得沿用开发默认值）。
- [ ] `INTEGRATION_WEB_BASE_URL` 设为办公网可达的真实 HTTPS 源（确保工作台深链接为绝对 URL，无相对 `/audit/...`）。
- [ ] TLS 终结层直接提供 HTTPS，**禁止** `80 -> 443` 或其他 3xx 重定向（Bridge 与脚本一律拒绝跟随 3xx）。
- [ ] 数据库已执行 `alembic upgrade head`、`ensure_ufa_rules_db.py`（确认 `ufa_rules_count > 0`），且 `audit_channel_banned_words_enabled=true`。
- [ ] 已维护目标基金白名单（`fund` 表与用户 `allowed_fund_codes`），避免预期授权拒绝 `422 FUND_REQUIRED`。
- [ ] 已将 `SCAN_WATCH_DIR` / `SCAN_TARGET_DIR` 指向专用业务目录（而非个人桌面）。
- [ ] 持有效 Key 请求 `GET /api/v1/integration/health` 返回 HTTP 200 且 `llm_mode === "zero_llm"`、`ufa_rules_count > 0`。

### 4.2 角色分级 Scoped Key 与客户端安装

- [ ] 经管理员接口按最小权限签发 Key：
  - `auditor` / `fund_accountant`（level 1）：只含只读/提审 Scope，不含 `issues:write_external` 与 `memory:read`。
  - `reviewer`（level 2）：只读 client Key 与写回 reviewer Key（含 `issues:write_external`）分离签发。
  - `rule_admin` / `admin`（level ≥ 3）：如需导出 KB，另签独立含 `memory:read` 的管理员 client Key。
- [ ] 在沙箱外执行 `init-fund-audit-client.mjs`（目标 `--profile-dir` 必须已存在；POSIX 自动按 `0600` 落盘，Windows ACL 仍待 R5 验证）：
  - 若由 `reviewer+` 降级重装为 `auditor`/`fund_accountant`，须先按 fail-closed 提示显式移除旧 `fund-audit-reviewer.json`。
- [ ] 按安装器 stdout 打印的绝对路径参数，在桌面端 GUI 手工新建两条 `kind=script` 自动化任务（每日简报工作日 `08:30`、每小时巡检 `hourly minute: 0`），并核对 `{profileDir}/automations.json` 中宿主已写入 `id`、`createdAt`、`nextRunAt`。
- [ ] 桌面端确认工作区不是 `$HOME` 或用户目录根，默认使用 `guard_mode: "ask"`。

### 4.3 R3 外部模型 Override 退场检查表

> 验收期曾按 Owner 裁定 R3 显式 override 规格第 31 行（将真实季报发送至外部模型 deepseek/kimi）。**该状态不是合规，生产上线前必须完成以下切换与签核：**

- [ ] 将桌面端模型配置切换为内网/经合规审批的 LLM 端点，移除外网模型凭据与端点。
- [ ] 重新核验 `allow_network` 与网络出口策略，确认报告正文不会发往未经批准的外部服务。
- [ ] 在生产预发环境用合规模型重跑一次 `@team:fund-report-audit`，留存脱敏证据与 Owner 签核记录，正式关闭 R3 override。

（在未完成上述切换前，联调记录必须显式标注「仍沿用既有配置，未切换内网模型」。）

## 5. 真实法规知识库导出与挂载清单（R6）

- [ ] 使用独立的 `admin` / `rule_admin` 配置文件运行导出器（**不得**复用 `fund-audit-reviewer.json`）：

```bash
node dsh-plugin-huaanwork/scripts/fund-audit/export-kb-corpus.mjs \
  --profile-dir <profileDir> \
  --admin-config <adminClientConfig.json> \
  --regulations-dir <真实法规目录> \
  --output-dir <新的空输出目录>
```

- [ ] **格式限制注意**：`export-kb-corpus.mjs` 当前只复制 `.md` / `.txt` / `.pdf` 三类法规文件，会跳过 `.docx` 及其他扩展名。若法规目录中含 `.docx` 核心法规，须先在暂存副本中转为 `.md`/`.txt`/`.pdf` 再导出，或经变更与单测更新导出器白名单后再执行。
- [ ] 校验导出输出：`exit 0`、`manifest.json` 中 `complete: true`、且 `regulations/` 目录下存在真实法规文件（若出现 `MEMORY_ITEM_TOO_LARGE` / `RESPONSE_TOO_LARGE`，按服务端 `P1B-M13` 告警处置后更换空输出目录重跑）。
- [ ] **挂载前排除 `manifest.json`**：将 `manifest.json` 移出/排除出待挂载目录，避免 FTS 检索产生自指噪声（Phase 2 R6 复盘结论）。
- [ ] 在桌面端知识库挂载该语料目录并等待索引完成，随后运行 `@fund-compliance` 验证 `kb_search` 真实命中法规条文并给出引用依据（未完成前，R6 判据保持 `VACUOUS / NOT MET`）。

## 6. 完整 `@team:fund-report-audit` 联调检查清单与验证边界

### 6.1 联调逐项核对

- [ ] 四包均已完成签名安装或受控隔离部署并处于启用态，且 `build-fund-audit-packages.mjs --check` 通过。
- [ ] 运行 `@team:fund-report-audit ./<目标报告>.docx`（默认 `ask` 档），确认编排顺序：`fund-recon` → 并行 `fund-compliance` + `fund-typo` → `fund-reviewer` → 默认 `markdown` 主 Artifact。
- [ ] `@fund-recon`：上传并触发零 LLM 硬勾稽，`report_id` 正确传递。
- [ ] `@fund-compliance`：按 `next_offset === null` 读全目标章节；`kb_search` 命中真实法规条文（R6）且引用与正文一致。
- [ ] `@fund-typo`：成员会话自行读全正文并逐字内联交给两个 depth-2 lane（方案 B），两 lane `mcp_count=0` 为预期且各自产出覆盖内联范围的结构化裁定。
- [ ] `@fund-reviewer`：自主调用 `get_sections_toc` 获取权威章节 id 全集，`scanned_section_ids` 等于 TOC 非空集且等于实读集（零虚构、零过度声明）。
- [ ] `write_external_issues` 回执逐条核对：`created` / `updated` / `reopened` / `preserved_handled` / `eliminated` / **`preserved_stale`** 与 `rejected[]` 均与预期一致；若 `preserved_stale` 非 0，终审报告逐条说明保留原因。
- [ ] 深链接核对：`INTEGRATION_WEB_BASE_URL` 已配时输出绝对 HTTP(S) 深链且可在浏览器直达目标报告与 `?issueId=` 高亮；未配时仅输出纯文本编号、无相对 `/audit/...`。
- [ ] 负例与自动化复核：无写回权限或 `403` 时完整终审仍交付；每小时巡检与每日简报在无 `FUND_AUDIT_CLIENT_CONFIG` 环境下运行正常且退出码符合预期。

### 6.2 验证边界声明

- **R5（Windows 办公机实测）**：按 Owner 指示跳过；Windows ACL、`$IsWindows` 真分支、`X1` CRLF 单测健壮性与跨机验收均维持**未验证**，不得声称跨机通过。
- **R1 / R3 / R6**：在各自分节的运维/联调动作实际完成并留存脱敏证据前，本指引本身不构成任何一项通过证明。
- **证据卫生**：联调回执与日志不得包含真实 `apiKey`、离线私钥、生产 `profile` 原文、未脱敏数据库口令或模型敏感响应。
