# 基金定期报告审校 Phase 2（huaanwork 四包）集成验收证据

- 日期：2026-12-19
- 分支：`feat/fund-report-phase2`
- 实现基线 HEAD（Task 1–5 已提交）：`b762586b964f8e2a691bafff341790f480c8db26`
- 本 Task 6 提交范围：`docs/evidence/fund-report-phase2.md`、`dsh-plugin-huaanwork/tests/huaanwork-host/fund-audit-e2e.spec.ts`
- 运行环境：macOS 27.0.1（arm64）、Node `v22.23.2`、Corepack Yarn `4.18.0`、`deepseek-harness/` 子模块工作树干净

> 口径声明：本文件严格区分 headless/Vitest 证据与真机/M2 证据。凡未获操作者当次批准、缺少凭据、隔离 profile 或 GUI/KB 挂载动作的条目，一律标 `BLOCKED` 或 `PENDING`；不以 Vitest 结果冒充真机通过，不以未签名本地拷贝冒充 M2 通过。

## 0. 结论摘要

| 项目 | 状态 |
| --- | --- |
| Step 1 新增 e2e 规格（`fund-audit-e2e.spec.ts`） | PASS（headless，1/1） |
| Step 1 构建脚本 + 三个工作区测试 | PASS（全部退出码 0） |
| Step 1 `corepack yarn check` | **PASS（退出码 0，全链绿）**：首次运行时暴露的两处分支既有门禁失败已由后续提交修复——`734f077357 docs: trim trailing whitespace in phase1b review`（仅裁剪 `docs/superpowers/plans/2026-12-14-fund-report-phase1b-code-review.md` 的行尾空格）与 `8c0309451d test: include fund audit bundled skills in guard count`（`tests/huaanwork-guardrails/skills.spec.ts` 固定清单 26→29，精确追加 `fund-compliance-spec` / `fund-disclosure-precheck` / `fund-recon-triage-playbook`，计数 29，非放宽断言）。控制器在两次修复后复跑完整 `corepack yarn check` **退出码 0**：`dsh-plugin-huaanwork` vitest 372 passed files / 4 skipped（376）、6162 passed / 15 skipped tests（6177），其余工作区检查全部通过，无剩余失败。详见 §1.2 |
| Step 2 M2 离线签名 / 审批 / 安装 | **BLOCKED**：未获当次操作者批准，无离线测试私钥与隔离 catalog/consumer profile |
| Step 3 真机合成报告全链与负例 | **BLOCKED / PENDING**：未获批准，无隔离 profile、真实 GUI 自动化与测试模型；KB 挂载为 `PENDING` |
| Phase 2 完成判据 | 逐条见 §4（headless 部分 PASS，真机 / M2 部分 BLOCKED / PENDING） |

## 1. Step 1：端到端 mock 集成测试与全量无头门禁

### 1.1 新增规格与构建

`dsh-plugin-huaanwork/tests/huaanwork-host/fund-audit-e2e.spec.ts` 按 brief 复用 `tests/fixtures/expert-team/driver.ts` 的真实 `bootCompositionHost` / `disposeCompositionEnvironment` 生命周期与 `session.send`、包 activation、动态派工和 Artifact 存储，断言 `executionOrder: 'dynamic'`、`maxParallel: 2`、`reviewVerdicts: ['pass']`、`dualMcp: true`、`delivery: 'artifact'` 下：

- `result.run.status === 'completed'`
- `result.parentMcpToolNames` 为空（父会话不挂 MCP 工具）
- `result.primaryArtifactIds` 长度为 1
- `result.artifact?.format === 'markdown'`

**范围声明**：该 fixture 只有两个执行者，只验证本团队依赖的动态专家团引擎能力，**不代表四包业务全链或四包真实编排顺序**；四包真实编排只能由 Step 3 隔离 profile 真机运行标记通过（本 Task 未执行，见 §3）。

| 命令 | 退出码 | 结果 |
| --- | --- | --- |
| `corepack yarn workspace dsh-plugin-huaanwork vitest run tests/huaanwork-host/fund-audit-e2e.spec.ts` | 0 | `1 file passed; 1 test passed`（8,986 ms） |
| `node --experimental-strip-types dsh-plugin-huaanwork/scripts/build-fund-audit-packages.mjs` | 0 | `fund-audit bridge built: 4 packages, sha256=ea535a8c8f21075c046607e337055b6de39a3279d8e162324435f40749b2d215, bytes=25419`（< 25,600） |
| `node --experimental-strip-types dsh-plugin-huaanwork/scripts/build-fund-audit-packages.mjs --check` | 0 | `fund-audit bridge verified: 4 packages`，同一 SHA-256；四份 `tools/mcp/server.mjs` 无工作树 diff |
| `corepack yarn workspace @huaanwork/agent-package-format test` | 0 | 35 pass / 0 fail |
| `corepack yarn workspace @huaanwork/catalog-signing test` | 0 | 13 pass / 0 fail |
| `corepack yarn workspace @huaanwork/policy test` | 0 | 68 pass / 2 skipped / 0 fail |

Task 1–5 定向测试（历史执行记录，均绿）：`fund-audit-bridge.spec.ts` 75、`fund-audit-packages.spec.ts` 29、`fund-audit-installer.spec.ts` 26、`fund-audit-automations.spec.ts` 32、`fund-audit-team.spec.ts` 29；Task 5 时全部 fund-audit 规格合计 191/191 通过。本 Task 复跑全部 6 个 fund-audit 规格（含新增 `fund-audit-e2e.spec.ts`）：`corepack yarn workspace dsh-plugin-huaanwork vitest run tests/huaanwork-host/fund-audit-automations.spec.ts tests/huaanwork-host/fund-audit-bridge.spec.ts tests/huaanwork-host/fund-audit-e2e.spec.ts tests/huaanwork-host/fund-audit-installer.spec.ts tests/huaanwork-host/fund-audit-packages.spec.ts tests/huaanwork-host/fund-audit-team.spec.ts` → 退出码 0，`6 files passed; 192 passed (192)`。

四包各自的 Bridge 工具、Quote Gate 载荷、403 降级、`report_id`/本地 DOCX 档位边界与 URL null 输出由 Task 1–5 定向测试覆盖；不以上述两执行者 fixture 推断四包真实编排。

### 1.2 `corepack yarn check`（最终全链绿）

Task 6 首次运行 `corepack yarn check` 时曾退出码 1，暴露两处分支既有门禁失败（均非 Task 6 文件引入，且未为变绿改动根门禁、`package.json`、`workspaces` 或 `src/`），随后由两个修复提交解决：

- `734f077357 docs: trim trailing whitespace in phase1b review`：仅裁剪 `docs/superpowers/plans/2026-12-14-fund-report-phase1b-code-review.md` 的行尾空格，解决 `check:whitespace` 失败（原由早于 Task 1 的 `0f9208ce7a` 引入）。
- `8c0309451d test: include fund audit bundled skills in guard count`：`tests/huaanwork-guardrails/skills.spec.ts` 的固定内置技能清单 26→29，精确追加 `fund-compliance-spec`、`fund-disclosure-precheck`、`fund-recon-triage-playbook` 三项并更新计数为 29（精确清单更新，不是放宽断言），解决 Task 5 新增三个内置技能目录导致的 2 项 vitest 失败。

控制器在两次修复落地后复跑完整根链：

```bash
corepack yarn check
```

结果：**退出码 0（全链通过，无剩余失败）**。复跑摘要：

| 检查 | 结果 |
| --- | --- |
| `dsh-plugin-huaanwork` vitest | `372 passed / 4 skipped`（文件，共 376）；`6162 passed / 15 skipped`（用例，共 6177） |
| `market-server check` | 14 files / 244 tests 通过 |
| `update-server check` | 5 files / 88 tests 通过 |
| `@huaanwork/skill-format check` | 50 通过 |
| `@huaanwork/agent-package-format check` | 35 通过 |
| `@huaanwork/catalog-signing check` | 13 通过 |
| `agent-catalog-server check` | 7 files / 112 tests 通过 |
| `agent-catalog-admin check` | 15 通过 |

根链其余工作区检查（`check:whitespace`、`check:layout`、`test:aa-connector`、`dsh-community-fabric check`、`dsh-community-market check`、`dsh-plugin-huaanwork check` 含其全部 `verify:*` 门禁）均在本次全链执行中通过；无任何剩余失败。

## 2. Step 2：本地 M2 离线签名上架

**状态：`BLOCKED`** — 未获操作者当次明确批准，缺少操作者提供的离线测试私钥（`SIGNING_KEY`）与隔离 catalog server/admin 启动动作。本 Task 未启动任何 catalog/admin 服务、未签名、未审批、未安装、未改动任何真实 profile。**未生成任何 M2 digest / submission UUID / 审批回执，不得视为 M2 通过。**

已阅读 `docs/huaanwork-agent-packages-m2.md`（§3 环境变量与三 token：`AGENT_CATALOG_TOKEN` / `AGENT_CATALOG_PUBLISH_TOKEN` / `AGENT_CATALOG_ADMIN_TOKEN`、`AGENT_CATALOG_KEYRING_PATH`、`AGENT_CATALOG_ENTRIES_DIR`、`AGENT_CATALOG_DATA_DIR`；§6 发布→离线审查→签名；§7 安装启用）与 `docs/huaanwork-three-agent-packages-release.md`（§1 legacy `kind:"tool"` 冲突须先退役；§3 上架步骤）的当前流程。待批准后执行的必做清单：

- [ ] 启动隔离 catalog server/admin（隔离 `AGENT_CATALOG_ENTRIES_DIR` / `AGENT_CATALOG_DATA_DIR`、测试 keyring、隔离端口；三 token 使用测试值，不复用生产凭据）— `BLOCKED`
- [ ] 四包（`fund-recon` / `fund-compliance` / `fund-typo` / `fund-reviewer`）分别经桌面 `publishLocalAgentPackage` 提交，记录四组独立 `SUBMISSION_ID` 与 `REVIEW_DIR` — `BLOCKED`
- [ ] 每包独立执行 `node --experimental-strip-types agent-catalog-admin/src/cli.ts review "$SUBMISSION_ID" --out "$REVIEW_DIR"` — `BLOCKED`
- [ ] 每包独立执行 `node --experimental-strip-types agent-catalog-admin/src/cli.ts approve "$SUBMISSION_ID" --review "$REVIEW_DIR/review.json" --private-key "$SIGNING_KEY" --slot 1 --yes`（`SIGNING_KEY` 指向操作者提供的离线测试私钥；四包互不复用审批回执）— `BLOCKED`
- [ ] 上架前检查四 slug 无 legacy `kind:"tool"` 冲突；发现冲突须记录并停止该包发布，不得绕过 — `BLOCKED`（未检查，无冲突记录）
- [ ] 签名后由隔离 consumer profile 安装启用，重新计算安装目录 digest 与审批 digest 一致 — `BLOCKED`

M2 digest 记录：无（未执行签名上架）。残余风险和未完成项：无有效签名上架证据，四包目前仅为仓库内未签名本地包。

## 3. Step 3：真机合成报告全链与负例

**状态：`BLOCKED` / `PENDING`** — 未获操作者当次批准，无合成脱敏 `测试年报.docx`、隔离 profile、内网 HTTPS 服务、测试模型与真实 GUI 自动化；本 Task 未自动化 GUI、未启动真实应用、未改动真实 profile。以下各项均未执行，无截图/日志产物（不列虚假路径）：

**前置（Q-2 裁定，必做）**：由操作者按安装器 stdout 打印的参数在 HuaAnWork 自动化界面新建两条 `kind=script` 任务（每日 `weekly days:[1,2,3,4,5] time:"08:30"`、巡检 `hourly minute:0`，command 为安装器给出的绝对路径），创建后核对 `{profileDir}/automations.json` 中宿主已写入 `id`/`createdAt`/`nextRunAt`（`nextRunAt` 缺失则永不触发）且 `automation.list` 可见 — **`PENDING`**（操作者 GUI 动作）。前置未完成，第 6/7 项一律 `BLOCKED`。

1. 默认 ask 运行 `@team:fund-report-audit ./测试年报.docx`，观察 recon → 并行 compliance/typo → reviewer → Markdown Artifact — `BLOCKED`
2. quote 回写、按 `禁用词：` 标题前缀去重 `banned_word`、绝对深链在系统浏览器打开；`INTEGRATION_WEB_BASE_URL=""` 时仅文本编号、相对 `/audit/...` 不可点击；逐条核对回执 `created/updated/reopened/preserved_handled/eliminated` 与 `rejected[]` — `BLOCKED`
3. `@fund-typo` 传 `report_id` 在 ask 成功；本地 DOCX 在 ask 被拒并提示上传或切 smart；仅明确批准的 smart 测试跑本地回退 — `BLOCKED`
4. 无 reviewer 文件 / 只读 Key 403 时完整终审仍交付；auditor 机无 reviewer 文件 — `BLOCKED`
5. Bridge 握手 <1s；公网 IP、普通域名、3xx、符号链接逃逸、工作区外文件均拒绝；`allowLanHostname=true` 的 mock lookup 公网/混合地址拒绝；字面 IPv6 ULA（`https://[fd00::1]`）与 IPv4-mapped IPv6 放行 — `BLOCKED`（真机未验证；对应单测断言见 §4 判据 3，不以单测冒充真机）
6. 非脚本 cwd、无 `FUND_AUDIT_CLIENT_CONFIG` 环境手跑每日与巡检；健康退出 0/异常退出 1/运行记录为 error/`automation/run-end → notifyRunFailed()` 系统通知（无通知权限时历史仍保留 error）；「未配置扫描器」合法环境实测退出 0 且无告警；另观察 `trigger=schedule` 真实调度触发的一次巡检运行记录 — `BLOCKED`（前置 GUI 注册未完成，无真实调度与系统通知验证）
7. 已注册每小时任务连续模拟/等待至少 51 次运行，确认仅最近 50 条（`RUNS_LIMIT=50`），不以 `AUTOMATION_SESSION_RETAIN_LIMIT` 描述 script — `BLOCKED`
8. 正文翻页与消除语义负例（本轮新增，必跑）：正文超过单页 24,576 字节的合成报告，`fund-compliance`/`fund-typo` 实际多次 `get_sections_text` 且 `offset` 递进至 `next_offset === null`、审校覆盖末页章节；「只读第一页就回写」人为截断翻页负例确认既有「待处理」被置为「已消除」并由 persona `scanned_section_ids` 完整性前置拦住（数据丢失负例）— `BLOCKED`
9. 双盲深度：`subagent.maxDepth` 有效值为 2，`fund-typo` 双 lane 真实派发；若编辑器清空导致有效值为 1，须如实报「深度不足、双盲未成立」— `BLOCKED`（headless 侧产品默认 `maxDepth=2` 见 `tests/profile.spec.ts`，有效值真机验证未执行）
10. KB 消费路径：语料目录由操作者挂载为知识库后 `fund-compliance` 经 `kb_search` 命中法规条文并据此给出依据；未挂载时标 `PENDING` 并确认 persona 输出「未挂载法规库」提示而非虚构条文 — **`PENDING`**（语料挂载是操作者动作；Task 5 已产出导出器与语料格式测试，挂载与命中未执行）

未执行的真实 GUI / Windows / 第二台机器项均如实登记为未验证，无真机证据产物。

**残余 smart/full 风险（如实保留，未宣称消除）**：

- 智能体不得调用安装器；`smart/full` 档 shell 可读同用户凭证的残余风险未消除，生产推荐 `ask` 档，禁止 `$HOME` 或用户目录根作为工作区。
- `fund-typo` 的 `report_id` MCP 路径支持 `ask`；本地 DOCX 回退只在 `smart/full`，`ask` 被拒时提示上传或切换档位。
- 提示词不是安全边界；四份 persona 均声明不得访问 `{profileDir}`、不得运行安装器、不得读取/打印 `fund-audit-*.json`，但不能据此声称 `smart/full` 风险消失。
- `subagent.maxDepth` 编辑器清空后可能瞬时残留有效值 1（fail closed），真机行为未验证（Step 3 第 9 项）。
- Windows ACL / `.ps1` 脚本、Windows 实机与第二台机器未在本机验证；系统通知权限（`notifyRunFailed()`）未验证。

## 4. Phase 2 完成判据逐条状态

| # | 判据 | 状态 | 证据与缺口 |
| --- | --- | --- | --- |
| 1 | 四份 Bridge SHA-256 一致、单文件 <25 KiB、manifest/文件集/单文件 persona 与 skill ≤32 KiB/组合 persona ≤64 KiB/公开工具名（团队路径开销 17，全局最长 51）全通过，核心运行时和内置 typo-check 零改动 | **PASS（headless）** | 本 Task 构建 `--check` 退出码 0，四份 `server.mjs` 与 `bridge-core.mjs` 同 SHA-256 `ea535a8c8f21075c046607e337055b6de39a3279d8e162324435f40749b2d215`，25,419 B < 25,600 B；`fund-audit-packages.spec.ts`（29 例，Task 3 绿）断言四份字节一致、manifest/文件集/persona+skill ≤32 KiB/组合 ≤64 KiB/团队路径 17 且全局最长 51；内置 `typo-check` 目录 digest 固定 `4e2db230…b353` 并锁定，工作树未触碰；`deepseek-harness` 与核心运行时零改动 |
| 2 | ask 下 `report_id` 全链可用；本地 DOCX 档位边界、双盲规则（`maxDepth` 有效值 2）、15–40 字 quote、reviewer 403 降级和凭证分离均验证 | **PARTIAL**：headless 契约 PASS / 真机 BLOCKED | headless：`fund-audit-bridge.spec.ts` 覆盖工具路由、schema、403 错误码与脱敏、reviewer/client 凭证分离；`fund-audit-packages.spec.ts` 断言 persona/skill 的 `maxDepth`/「深度不足」/双盲/15–40 字 quote 门槛/`smart/full`/本地 DOCX ask 拒绝/403 降级原句；`profile.spec.ts` 覆盖产品默认 `subagent.maxDepth=2`。真机 ask 全链与 `maxDepth` 有效值：Step 3 第 1/3/9 项 `BLOCKED` |
| 3 | 默认 LAN、自定义 lookup 钉死、禁 3xx、上传 realpath（multipart 字段名 `file`）、错误脱敏和 smart/full 残余风险说明均有证据；字面 IPv6 ULA 与 IPv4-mapped 放行、`localhost` 有意收紧均有断言 | **PASS（headless 断言）/ 真机 BLOCKED** | `fund-audit-bridge.spec.ts`（75 例）断言 LAN CIDR 表、`localhost`/`.localhost` 为 false（有意收紧）、`fc00::/7`（含 `fd00::1`）与 IPv4-mapped（点分与十六进制）放行、`allowLanHostname` 自定义 lookup 全答案校验并钉死首地址、3xx 不读 Location 拒绝、上传 `realpath` 包含检查/扩展名/符号链接逃逸拒绝/multipart 字段 `file`、`safeError` 脱敏；smart/full 残余风险在四份 persona/skill 说明并断言；真机侧 Step 3 第 5 项 `BLOCKED` |
| 4 | 包络解包契约有定向证据：`requestIntegration()`/`getJson()` 成功只返回 `result`，`ok:false`/非 2xx 抛带 `code` 的脱敏错误；健康脚本在 `zero_llm` 包络下退出 0、在 `standard` 包络下退出 1，未配置扫描器的合法环境实测退出 0 | **PASS（headless 实测，loopback HTTPS mock）** | `fund-audit-bridge.spec.ts` 覆盖 `requestIntegration` 解包一次、`ok:false`/403 的 `code` 与脱敏；`fund-audit-automations.spec.ts` 覆盖 `getJson` 契约与健康脚本子进程实测：`zero_llm` 退出 0、`standard` 退出 1、未配置扫描器的合法环境退出 0 且无告警；Task 4/5 执行全绿 |
| 5 | 正文翻页与消除语义有证据：三个消费正文的包都按 `next_offset` 读到 `null`；`section_ids` 空数组被本地拒绝而非发空串；`scanned_section_ids` 只含已读完整章节，「只读第一页就回写」的数据丢失负例已实测并被 persona 前置拦住 | **PARTIAL**：契约断言 PASS / 数据丢失负例实测 BLOCKED | headless：三个消费正文包的 persona/skill 翻页硬约束（`next_offset === null`、`unicode_codepoint`、24,576 字节）逐字断言；`section_ids` 空数组（`[]`/`['']`/`['   ']` 等）本地 `-32602 INVALID_PARAMS` 拒绝且不触达传输层；`fund-reviewer` persona/skill 断言 `scanned_section_ids` 只含读到 `next_offset === null` 的章节与「已消除」语义。**未实测**：服务端真实多页翻页与「只读第一页就回写 → 既有待处理被置为已消除」数据丢失负例（Step 3 第 8 项 `BLOCKED`） |
| 6 | 回写契约完整：`issue_source`/`sync_mode`/`scanned_section_ids`/`agent_run_ref`/`issues[]` 与逐条字段上限均按服务端 Schema 构造，`rejected[]` 与 `eliminated` 明细被透传并复核；`force_rerun` 的 403 `FORCE_RERUN_FORBIDDEN` 原样透传 | **PASS（headless 契约）/ 真机 BLOCKED** | `fund-audit-bridge.spec.ts` 断言 `write_external_issues` 两种 `issue_source`、`sync_mode:"diff"`、`report_id` 仅入 URL、body 不含 `report_id`、完整 `issues[]` 逐字段上限 schema（`external_key` ≤128、`title` ≤500、`quote` ≤5000、`original` ≤2000、`suggestion` ≤5000、`description` ≤10000、`confidence` 0..1、`maxItems:500`、`additionalProperties:false`）、`rejected[]`/`eliminated` 透传、`FORCE_RERUN_FORBIDDEN` 原样 `isError` 透传；`scanned_section_ids`/`agent_run_ref` 由 `fund-reviewer`/`fund-typo` persona/skill 断言。真实服务端往返与逐条回执复核：Step 3 第 2 项 `BLOCKED` |
| 7 | 专家团顺序和一轮返修正确定，主 Artifact 为 Markdown，深链绝对或 null 纯文本；三 Skill 可用，KB 导出按 `next_cursor` 翻页、落盘文件名逐字用 `name`、单条超限 `MEMORY_ITEM_TOO_LARGE` 与 `RESPONSE_TOO_LARGE` 显式失败并有测试证据，告警交叉引用服务端 `P1B-M13`；语料挂载与 `kb_search` 命中为独立验收项，未挂载标 `PENDING` | **PASS（headless）＋ KB 挂载 PENDING** | 专家团：Task 5 `fund-report-audit.team.json`（recon → 并行 compliance/typo → reviewer、`maxRevisionRounds:1`）经 `validateExpertTeam` 与 `createExpertTeamStore` 校验及顺序断言；本 Task `fund-audit-e2e.spec.ts` 以真实组合宿主（两执行者 fixture）验证动态派工与 Markdown 主 Artifact（仅引擎能力，不代表四包真实编排）。深链绝对或 null 纯文本：模板/skill 断言。三 Skill：模板解析 + 安装器落盘 `{profileDir}/skills/<name>/SKILL.md` 有 headless 测试（真实 GUI 加载 `BLOCKED`）；三个内置技能目录已由提交 `8c0309451d` 精确纳入 `tests/huaanwork-guardrails/skills.spec.ts` 固定清单（26→29，追加 `fund-compliance-spec` / `fund-disclosure-precheck` / `fund-recon-triage-playbook`，计数 29，非放宽断言），全量 vitest 通过（见 §1.2）。KB 导出（Task 5，19 例）：`limit=100` + `next_cursor` 翻页至 `null`、文件名逐字用服务端 `name`、`MEMORY_ITEM_TOO_LARGE`/`RESPONSE_TOO_LARGE` 显式失败（保留已写文件、`complete:false`、触发游标、中文告警含「服务端存在已登记的单条超限阻塞（P1B-M13）」原句）、SHA-256 复核、越界拒绝。KB 挂载与 `kb_search` 命中：**PENDING**（操作者动作；未挂载回退「未挂载法规库，仅按通用规范判断」已断言） |
| 8 | 安装器缺失目录失败，双 Key 0600/ACL，`--role` 与 scope 对应关系已提示（reviewer 不能导出 KB、auditor 不能回写），自动化绝对路径/.profile-root/20s/24KiB/退出码全部验证；两条任务已由操作者在 GUI 注册进 `{profileDir}/automations.json` 且宿主写入了 `id`/`createdAt`/`nextRunAt`，50 条运行窗口与 `trigger=schedule` 真实触发均有证据；安装器只写 `.reference.json`、未触碰宿主注册表 | **PARTIAL**：headless PASS / GUI 注册与调度 BLOCKED | headless：`fund-audit-installer.spec.ts`（26 例）与 `fund-audit-automations.spec.ts`（32 例）覆盖缺失 profile 拒绝且不创建、双 Key 0600（POSIX 模式断言）、`--role` 与 scope 能力表提示（reviewer 不能导出 KB、auditor 不能回写）、绝对路径 command、`.profile-root`、20s 超时、24,576 字节守卫、退出码 0/1 与 `zero_llm`/`standard`/未配置扫描器语义、只写 `fund-audit-automations.reference.json` 且不写/不改宿主 `automations.json`。未验证：Windows ACL（`whoami`/`icacls`）与 `.ps1` 真跑（macOS 仅静态断言）。**BLOCKED/PENDING**：两条任务 GUI 注册、宿主写入 `id`/`createdAt`/`nextRunAt`、`automation.list` 可见、50 条运行窗口、`trigger=schedule` 真实触发（Step 3 前置与第 6/7 项） |
| 9 | M2 签名与真机全链只有实际执行才标 PASS；所有缺凭据、未批准、Windows/第二台机器或通知权限缺口均如实登记 | **已遵守 / 缺口如实登记** | M2 离线签名 = `BLOCKED`（无当次批准、无私钥、无隔离 catalog/consumer profile）；真机全链 = `BLOCKED`；KB 挂载 = `PENDING`；Windows ACL / `.ps1` / Windows 实机 / 第二台机器 = 未验证（沿用 M2 既有豁免口径，不声称跨机通过）；系统通知权限（`notifyRunFailed()`）= 未验证 |

## 5. Step 4：最终卫生检查与提交范围

| 命令 | 退出码 | 输出摘要 |
| --- | --- | --- |
| `git diff --check` | 0 | 无输出（工作树无行尾空格/冲突标记） |
| `git status --short` | 0 | 提交前：仅见既有未提交修改 `M docs/superpowers/plans/2026-12-13-fund-report-phase2-huaanwork-packages.md`、`M docs/superpowers/plans/2026-12-18-fund-report-phase2-plan-review.md`，以及本 Task 新增 `?? docs/evidence/fund-report-phase2.md`、`?? dsh-plugin-huaanwork/tests/huaanwork-host/fund-audit-e2e.spec.ts`（两份既有修改的 plan 文档保持未提交，未被本 Task 改动）；提交后工作树仅余这两份既有修改的 plan 文档 |
| `git -C deepseek-harness status --porcelain` | 0 | 空（子模块工作树干净） |

- 暂存并提交范围仅限 `docs/evidence/fund-report-phase2.md` 与 `dsh-plugin-huaanwork/tests/huaanwork-host/fund-audit-e2e.spec.ts`，提交信息 `test: verify fund audit huaanwork integration`。
- 敏感信息核对：本文件与新增 spec 不含真实 apiKey、私钥、profile 内容、模型响应敏感内容、测试 DOCX 或构建缓存；`lib/`、`dist/` 属 `.gitignore` 忽略目录，未进入提交；内置 `typo-check` 三文件 SHA-256 记录为 `e896e18fd8a591cc11283d7298fbc7c56932cd0c45c59af256fc1a2ea84a3eb4`（agent.json）、`f6062b5cfb5069b3ac9e6daf5a732e26019868651af03a8fa607d51908d600b1`（persona.md）、`a1d3aba7f4b08ce245bd70b08434191ec9fdd2afdb233e39c75b3cec02149c98`（skill/SKILL.md），均未改动。

## 6. 评审修复波复验记录（2026-12-19，基于 HEAD `d044565d84` + §十一 校准修复）

> 说明：§0–§5 为历史执行记录，按约定原样保留不改写。本节记录基于已提交 HEAD `d044565d84` 对 `2026-12-19-fund-report-phase2-code-review.md` §十一发现的校准修复与实跑复验结果（随本修复波提交入库）。

- 基线 HEAD：`d044565d848871e0da17815b8bf5cb8fb681d360`（`fix: close fund audit phase2 code review findings`）
- 本批修复范围：
  - `P2C-I6`：`dsh-plugin-huaanwork/scripts/fund-audit/fund-audit-health-check.sh`、`fund-audit-daily-brief.sh` 收紧 `parse_ipv4()`（拒绝前导零）并新增 `is_numeric_host()`（拦截 2/3 段缩写、单整数、十六进制、尾点 IPv4、数字 TLD 等数值型主机）及 host 基本字符集校验；`dsh-plugin-huaanwork/tests/huaanwork-host/fund-audit-automations.spec.ts` 新增零触网回环代理回归测试（覆盖两份 `.sh` 与数字开头合法域名正例 `123.internal:8443`）。
  - `P2C-I7`：`dsh-plugin-huaanwork/scripts/fund-audit/init-fund-audit-client.mjs` 新增 `hasExistingPath()`（`lstatSync`），在低权限角色（`auditor` / `fund_accountant`）写入任何文件前若检测到既有 `fund-audit-reviewer.json` 即 fail-closed；`dsh-plugin-huaanwork/tests/huaanwork-host/fund-audit-installer.spec.ts` 新增全部 6 种降级组合与无 `--force` 残留场景测试。
  - `P2C-M7`：`dsh-plugin-huaanwork/tests/huaanwork-host/fund-audit-automations.spec.ts` 将原单条 `it.runIf(HAS_PWSH)` 拆分为 3 条独立用例（302 重定向、健康/异常包络、每日简报包络）。本机无 `pwsh`，3 条均如实显示跳过。
  - `P2C-M6`：`docs/superpowers/plans/2026-12-18-fund-report-phase2-plan-review.md` 文首新增引用块对齐 §15 状态（「修订已落盘，待独立对抗复评」，非 GO），保留初评历史原文。
  - `P2C-M8`：追加本节刷新最终 HEAD 与修复波复验结果。

| 命令 / 检查 | 退出码 | 结果 |
| --- | --- | --- |
| `node --experimental-strip-types dsh-plugin-huaanwork/scripts/build-fund-audit-packages.mjs --check` | 0 | `4 packages, sha256=7988aca6736541cf567312325455101afa025e2904a24ecc35ff519ff0766f86, bytes=25469`（< 25,600） |
| `node --check dsh-plugin-huaanwork/scripts/fund-audit/*.mjs` 与两份 `.sh` 的 `bash -n` | 0 | 全部通过 |
| `git diff --stat 6bbdf341a31e1538eca50b357f02280bacb44ba7 -- dsh-plugin-huaanwork/src dsh-plugin-huaanwork/package.json package.json deepseek-harness` | 0 | 空输出（核心运行时与依赖清单零差异） |
| `corepack yarn workspace dsh-plugin-huaanwork vitest run` 上述 6 个 `fund-audit` 规格 | 0 | `6 files passed; 222 passed / 3 skipped (225)`（`automations` 38 passed + 3 skipped、`bridge` 76、`e2e` 1、`installer` 46、`packages` 29、`team` 32） |
| `corepack yarn workspace dsh-plugin-huaanwork typecheck` | 0 | 通过，无诊断输出 |
| `corepack yarn workspace dsh-plugin-huaanwork test` | 0 | `372 passed / 4 skipped (376)` 文件；`6192 passed / 18 skipped (6210)` 用例 |
| `@huaanwork/agent-package-format` / `@huaanwork/catalog-signing` / `@huaanwork/policy` / `@huaanwork/skill-format` `test` | 0 | 分别 35 pass、13 pass、68 pass / 2 skipped、50 pass |
| `corepack yarn check`（完整根门禁） | 0 | 重跑全链通过（3m32s）：`dsh-plugin-huaanwork` vitest `372 passed / 4 skipped (376)` 文件、`6192 passed / 18 skipped (6210)` 用例；`market-server` `14/244`、`update-server` `5/88`、`@huaanwork/skill-format` `50`、`@huaanwork/agent-package-format` `35`、`@huaanwork/catalog-signing` `13`、`agent-catalog-server` `7/112`、`agent-catalog-admin` `15` 及全部 `verify:*` / 卫生 / 布局门禁通过。首次运行曾因无关用例 `tests/huaanwork-host/knowledge-hybrid-search.spec.ts:518` 偶发竞态（期望 `0.4` 实得 `0.64`）退出 1，未改源码重跑后退出 0 |

**未验证 / 仍阻塞项（维持原口径）**：M2 离线签名、隔离 profile 真机全链、真实多页正文回写负例、GUI 两条自动化任务注册与 `trigger=schedule`、KB 语料挂载与 `kb_search` 命中、Windows ACL 与 `.ps1` 真跑（本机无 `pwsh`，3 条 PowerShell 行为用例跳过）、第二台机器及系统通知权限仍为 `BLOCKED` / `PENDING` / 未验证。
