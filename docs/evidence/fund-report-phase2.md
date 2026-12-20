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

## 7. Phase 2 验收执行收口（2026-12-19，Task 1–9）

> **本节为纯追加。§0–§6 是历史执行记录，原文冻结、一字未改。** §0–§6 中大量 `BLOCKED` / `PENDING` 是 Task 6 当时「未获批准、无凭据」状态下的诚实记录；本节记录其后获 Owner 批准并真实执行的 Task 1–9 结果，并**取代**那些状态成为最新判决基线。凡本节未明确改判的条目，原口径继续有效。判决基线另见 `docs/superpowers/plans/2026-12-19-fund-report-phase2-code-review.md` §十二。

### 7.0 基线、环境与总口径

- 计划：`docs/superpowers/plans/2026-12-19-fund-report-phase2-acceptance-execution.md`；ledger：`.superpowers/sdd/2026-12-19-fund-report-phase2-acceptance-execution/progress.md`（BASE `e2736737f4`）。
- 分支 `feat/fund-report-phase2`；Task 9 起始 HEAD `0bacde5e07df2a4ae0ec7a43e0b0e6a20f4ab3ed`。
- 环境（T9 实测）：macOS 产品版本 `27.0.1`（`sw_vers -productVersion`）、Darwin 内核 `27.0.0`（`uname -r`，两者口径不同，勿混标）、arm64、Node `v22.23.2`（`/opt/homebrew/bin/node`）、Corepack Yarn `4.18.0`、PowerShell `7.7.1`（`pwsh --version` EXIT=0）。
- 真机底座：隔离 profile `DSH_HOME=/tmp/fa-home-KLMPKM`（**易失**）；后端 `https://127.0.0.1:8443` 自签 TLS、`llm_mode=zero_llm`、验收库 `phase2_acceptance`（全程未连 dev `auditdb`）；Electron pid 81584、CDP `127.0.0.1:9333`。
- **诚实口径（全节强制）**：结果层 PASS ≠ 机制已证 ≠ 结构上不可能；估算 ≠ 观测；诱导检索 ≠ 自主行为；fixture 缺口 ≠ 产品缺陷；探针预设状态 ≠ 产品自然结果；in-process 切片证明 ≠ agent 真跑；CDP 同源等价路径 ≠ 人类 GUI 验收。所有 `NOT MET` / `PENDING` / `BLOCKED` 按建立时的原样保留，不因本节收口而升格。
- 退出码一律 `$?` 直取（zsh 下 `PIPESTATUS` 为空）。**本节所有退出码均来自本轮或各 Task 回执中真实执行过的命令；无任何补写的 exit 行。**

### 7.1 Owner 裁定 R1–R7（全部日期 2026-12-19，逐条登记）

| 裁定 | 内容 | 强制口径 |
| --- | --- | --- |
| **R1** | 批准本机**隔离** M2 签名（不碰生产凭据）；允许改 m2-acceptance 探针注入 holder + 新增四包播种/提交脚本 | **「隔离 PASS ≠ 生产上架验收」**。生产私钥 / 生产 keyring / 生产 `entriesDir` 同名 `kind:"tool"` 退役核对 / 跨机验收**仍未验**；slug 预检作用域为 `isolated-entries-only`、`productionEntriesInspected:false`，`conflicts:[]` **不构成生产无冲突的保证** |
| **R2** | 批准 `brew install powershell`（已装 **7.7.1**） | 环境副作用须披露：`zstd 1.5.7_1 → 1.6.0`、`dotnet 11.0.101`（见 §7.5） |
| **R3** | **显式 override 规格第 31 行**「不得把真实报告发送到外部服务」：用既有外部模型（deepseek/kimi，`allow_network=true`）+ `test folder/` 真实季报，Owner 知情承担 | **登记为 override，不是合规**。触发条件：**生产上架前必须复核**该 override 是否仍被接受 |
| **R4** | 50 条运行窗口**真等 51 分钟**拿真 `schedule`（已履行：控制器后台计时，起点 19:43:14 +0800，目标 +52 分钟） | 不得以模拟/手跑冒充真调度 |
| **R5** | **无 Windows 机器**，沿用 M2 既有豁免口径 | Windows ACL、`$IsWindows` 真分支、**X1 CRLF**、跨机验收一律**维持未验证**；**不得声称跨机通过** |
| **R6** | KB 语料用 `memory/confirmed` 现有 **2 条（非法规）**，`--regulations-dir` 为空、0 法规文件 | **「命中法规条文」判据不成立 / 空转（VACUOUS，NOT MET）**；已验的是**链路本身**，从未写成该判据 PASS |
| **R7** | GUI 步骤走 **CDP 同源等价路径**（同源 fetch 调产品自己的 route，或 CDP 触发真实 DOM 点击） | 判据字面「由操作者在 GUI 注册」**未满足** ⇒ 登记为**显式偏离**；**不得写成人点 GUI 通过** |

### 7.2 逐场景判决（Task 1–8，均已提交；T9 未重跑任何真机验收项）

#### 7.2.1 `.ps1` 与 PowerShell 行为（Task 1 / 1b）

- **3 条 PowerShell 行为用例本机真跑**（健康包络、每日简报包络、302 重定向），`fund-audit-automations.spec.ts` 现为 **42 passed / 0 skipped，EXIT=0**（原 38 passed + 3 skipped）。
- **实跑暴露一个真实产品缺陷并已修**：302 重定向时两份 `.ps1` 的诊断文案误报「无法连接基金审核服务」而非「重定向已拒绝」。根因是脚本第 3 行 `$ErrorActionPreference = 'Stop'` 把非终止错误提升为终止异常；控制器 2×2 对照实验（http/https × Stop/Continue）证明**决定变量是 `$ErrorActionPreference`，与传输无关**（Stop 下两种传输都抛 `MaximumRedirectExceeded`，Continue 下都返回 302）。修复锚点用 locale-independent 的 `FullyQualifiedErrorId -match '^MaximumRedirectExceeded,'`（health:123 / daily-brief:148），**不用本地化消息文本**。
- **安全发现（实测）**：异常 `TargetObject` 含完整请求头，内有明文 `Authorization: Bearer <apiKey>`；原 `Sanitize-Text` 只覆盖 `Exception.Message`。修复严禁输出 `TargetObject`，测试加 `not.toContain('haw_ak_test_only')` 守卫；两脚本零 `TargetObject` 引用。
- TDD 四态齐全：RED `2 failed / 13 passed / 27 skipped` EXIT=1 → GREEN `42 passed` EXIT=0 → 变异 `2 failed / 40 skipped` EXIT=1（恰两条 PowerShell 302）→ 字节级还原 SHA-256 匹配后 `42 passed` EXIT=0。
- **X1（CRLF）**：本机 LF 已实测 `0A`（T9 复核两份 `.ps1`：`fund-audit-health-check.ps1` 8,749 字节 / CR=0 / LF=174，`fund-audit-daily-brief.ps1` 10,975 字节 / CR=0 / LF=231，两者均无 `CRLF`）；**Windows CRLF 行为维持未验证（R5）**。`$IsWindows` 真分支、Windows ACL 同样未验证。中文 locale Windows 行为亦未验证（锚点按构造 locale-independent，但 macOS 绿不覆盖 Windows）。
- 回执：`docs/evidence/receipts/phase2-pwsh-2026-12-19.txt`（含原始 ANSI，忠实保留）、`phase2-pwsh-redirect-fix-2026-12-19.txt`、`phase2-pwsh-redirect-fix-recheck-2026-12-19.txt`。
- **T1b 曾引入一个真回归并已修**：其回执含 44 处纯空格行尾填充，使根门禁第一步 `check:whitespace` EXIT=1。修法**只剥离行尾不可见空格**（`git diff --ignore-all-space` 零行证明语义未动），**未放宽门禁、未给 receipts 加豁免**；提交 `02f9ab1f5a`。

#### 7.2.2 M2 参照探针 holder 注入（Task 2）

- 探针**两处** dispatch site 均缺 `huaanworkSubagentRuns` / `huaanworkPackageChildAllow`（brief 只点了第一处，属计划缺陷，已采纳偏离）：现注入于 `huaanwork-agent-package-m2-acceptance.mjs:536-537` 与 `:1177-1178`（**当前 HEAD 行号**；T2 落地时为 `:560-561` / `:1201-1202`，其后共享 kit 抽取使行号上移）。第二处是 stale revoked detail 负例。
- RED EXIT=1（4/10，holder 抛错）→ GREEN **EXIT=0，10/10，`verdict:PASS`，`residualProcesses=0`**。提交 `faa7d9b51e`（1 file +9/−0），`src/` 与子模块零差异。
- **T9 已在当前 HEAD 重跑并落耐久回执**，见 §7.8。

#### 7.2.3 四包隔离签名上架（Task 3）

- 新增探针 `dsh-plugin-huaanwork/scripts/fund-audit/m2-sign-fund-audit-packages.mjs` + `tests/huaanwork-host/fund-audit-m2-signing.spec.ts`。真实 in-process catalog + 8 个真实 admin CLI 子进程 + 真实 Ed25519 验签，**无 mock**。
- **四组独立 `submissionId`**、四包 `digestSha256 == installedDigestSha256`、`keyId` 匹配、`productionTouched:false`、`digestMatch`/`sourceDigestMatch` 全真：

| slug | submissionId | digestSha256（＝安装目录重算＝源树重算） |
| --- | --- | --- |
| `fund-recon` | `09b9167f-d16c-4902-95c7-13a99f152684` | `6f55166ad3ac12bf1ae5b2615e702f2efb8c39b7d7f2921585a9f96652640dae` |
| `fund-compliance` | `527e1a70-664a-4343-8efd-3021d2608469` | `dcb461fbff169519f2a0bc9226e2078abbb9072de379c96cea18b8af0f0383ab` |
| `fund-typo` | `ffa089c7-9255-4df9-9ac7-51d59fe18981` | `752f9aca145e2aac4af317c3ed710a26e6365fc26d952b6f3d305d9a27bdc41c` |
| `fund-reviewer` | `edc28d8e-7c5a-4c67-b9d0-eabb3a15ab3d` | `a1fa683760da17006ed352a2e1323c2080dbab80ecb3a5557bff75e3e4b6e336` |

  四包共用 `keyId=514480c5d323450857513579ede684cd1020363e8d8d3a953378d19f378a792d`；逐包 `digestMatch` / `sourceDigestMatch` 均 `true`，`productionTouched:false`。上表四值由 T9 从已提交回执 `docs/evidence/receipts/phase2-m2-signing-2026-12-19.txt` 的 report JSON 直接解析读出（非手抄）。
- **口径：隔离 PASS ≠ 生产上架验收（R1）**。生产私钥 / 生产 keyring / 生产 `entriesDir` 退役核对 / 跨机**仍未验**。三 token 未持久化（`tokensPersisted=false`）。
- 共享 kit 抽取后**参照探针仍 10/10 `verdict:PASS` `residualProcesses=0` EXIT=0**（承重断言，T9 再次确认，见 §7.8）。
- 回执：`phase2-m2-signing-2026-12-19.txt`；保留根 `/tmp/fund-m2-state-2026-12-19-fix1`（**易失**，四包已由 T4 复制进隔离 profile）。

#### 7.2.4 真机环境底座（Task 4）

- 后端 TLS `8443`、`llm_mode=zero_llm`、`ufa_rules_count=2149`、`ruleset_revision=0`、`banned_words_count=2`（`保证`/`稳赚`）、`banned_words_enabled=true`、`scanner_configured=false` + `scanner_running=false`（**正是「未配置扫描器」的合法环境**）。
- 两把 scoped Key（`CLIENT_KEY` auditor 等级 1 / `REVIEWER_KEY` reviewer 等级 2）认证健康端点均 **HTTP 200**；隔离 profile 内双 config 与 keyring 均 **0600**；四包与 T3 consumer 逐字节相同（`diff -r` 空）。
- 安装器 **EXIT=0**，只写 `fund-audit-automations.reference.json`，**`automations.json` 未被安装器创建/触碰**（T4 结束时该文件不存在）。
- **`FUND_REQUIRED` 422 是正确的授权行为，不是缺陷**（见 §7.5 fixture 改动）。
- **不得从 config 的 `role` 字段推断权限**：两份 `fund-audit-*.json` 都因 `--role reviewer` 带 `role:reviewer`，权威是服务端 scope + 403 控制。
- 回执：`phase2-backend-setup-2026-12-19.txt`。

#### 7.2.5 合成多页 fixture（Task 5）

- 生成器 `dsh-plugin-huaanwork/scripts/fund-audit/make-multipage-fixture.mjs`；产物 `合成多页年报.docx`（**未提交**，只在 `$WORKSPACE`）。
- 后端自己的解析/分页函数只读验证 **14/14 断言**：body **59,181 字节**（>24,576）、**7 个 `XBRLTitle1`** 章节、**末节 `sec7` 纯正文零表格**、3 页（`0 → 8774 → 17705 → null`，最大包络 24,575）、7/7 章节全覆盖；两个真实种子禁用词各植一次 32 字子句于 **sec6/sec7**，**第一页命中 0/0**（负例前提成立）。
- **承重诚实边界**：该分页证明是**服务端切片函数 in-process，不是 agent 真跑**；persona 纯文本白名单路径亦 3 页（`0 → 8365 → 16791 → null`），尾哨 `SYNTHETIC-TAIL-9F3A` 只在第 3 页。整文件 sha256 因 ZIP 时间戳不可复现，entry-content hash 可复现。
- 回执：`phase2-multipage-2026-12-19.txt`。

#### 7.2.6 真机全链（Task 6，四波 1a/1b/2a/2b）

| 项 | 判决 | 关键证据与边界 |
| --- | --- | --- |
| 1 主链编排 | **PASS（真机）** | 真实 2026Q1 季报（先复制进 `$WORKSPACE`，原件只读）；recon → **并行** compliance+typo → reviewer → `format="markdown"` artifact `88201df7`；4/4 成员派工 0 失败。**并行性为结构性证明**：assistant 消息 `222b1de0` 同一 block 含两个 `expert_team_dispatch` tool-call（秒级同刻不足以证同块） |
| 2 回写逐条回执 | **PASS（真机）** | 四份回执 A `created3` / B 全零（空载荷）/ C `updated1 reopened1 preserved_handled1` / D `eliminated1`，`rejected[]` 每次均空，各数字与载荷 + DB 状态对齐；绝对深链由 **Safari 真实 GET** 精确 `?issueId=` URL 证明。**C/D 是操作者导向探针**（DB 预设状态 + 因 `expert_team_dispatch` 仅首轮可用而走普通 `@fund-reviewer`），**不是团队自然跑出的结果** |
| 2 附：F1 断言**已证伪** | **撤回原断言** | 日志解码成功：分页确实收敛（D `offset 0`×7、`next_offset=null`×7），但**只取到 36 节正文却声明 scanned 50 节**。真实 TOC＝`sec_front_matter + sec1..sec49`；C/D 声明 `sec1..sec50` ⇒ 14 个 id 从未读、漏 `sec_front_matter`、含**不存在的 `sec50`**。DB 旁证：report `4b1a6a90` `sections=50 / with_text=37 / empty=13`，`sec50 present=False`。**D 的 `eliminated=1` 不构成反证** |
| 3 档位边界 | **PASS（结果层）/ 机制未证** | `report_id` 在 ask 成功（toc 50 items、sec16 读到 null、declared scanned 1 = read 1）；新会话本地 DOCX 被拒并给出上传/切 smart 提示、`issues=[]`。**但 `bridge-core.mjs:12` 的 fund-typo 白名单只有 `get_sections_toc`/`get_sections_text`，无本地抽取/上传工具 ⇒ 不存在可证的工具级 DOCX 门控**；观测到的拒绝是宿主对 bash 的自动拒绝（`approval/policy=never(delegation)`）。规格 :883 的「本地 DOCX 在 ask 被拒」在本产品只能是 **persona 级拒绝**，本次未独立证明 ⇒ **PENDING**。**smart 档本地回退未获批准，未跑（PENDING）** |
| 4 403 降级 | **PASS（规格口径）** | reviewer config 移开后 `write_external_issues` 返 `FORBIDDEN_SCOPE`、`force_rerun` 透传 `FORCE_RERUN_FORBIDDEN`，curl 证实两者均 **HTTP 403**；完整终审仍交付、11 个 issue key 齐全、3 issues、persona 提示与 `skipped_no_permission`；DB + `audit_logs` 证零写入零重跑。**走独立 reviewer JSON + 聊天交付，非团队 Markdown Artifact**（规格 :884 只要求「完整终审仍交付」，计划 :688 的 Artifact 加码已撤销）⇒ **团队级 403 Artifact 行为 PENDING** |
| 4 附：空 base 降级 | **PASS** | 一次批准受控重启（`APP_DEBUG=false` + `JWT_SECRET` 覆盖）→ 全部 `workbench_url` null、产品路径输出纯文本「报告 ID/问题 ID」、DOM `a[href]=0`；还原后三次健康 HTTP 200 且载荷逐字节相同。归因：`integration_urls.py:21` 使 `""` 与未设不可区分 ⇒ 应读作**生产态无 base 降级** |
| 5 Bridge 握手 / URL 门 | **PASS（握手）/ 完整 TLS-over-ULA 往返 BLOCKED** | 已安装包握手 **91–95 ms，5/5 <1s**（**范围**：探针用系统 Node + 裸 env spawn，界定 bridge 自身启动，**不是 in-app 握手**）；字面 `[fd00::1]` **过 URL 门**（socket 层 ECONNRESET），公网 IPv6 字面 2ms 被拒作负对照；`[::ffff:127.0.0.1]` 打到真实后端（TOC 50/50）。**完整往返 BLOCKED**：无 root 绑 `fd00::1`，宿主唯一 ULA 在 POINTOPOINT utun 上不自达（已用绑定 listener + `::1` 正对照证明） |
| 9 双盲深度 | **深度 ≥2 PASS / 双盲 NOT ESTABLISHED（结构性产品缺口）** | 两层 profile patch 均 `[]`、10 条 lane 均 `delegationDepth=2`、零 `SubagentDepthError`；但**10 条 lane 的模型头里 0 个 `mcp__*` 工具、0 次 bridge 调用**，9 条 `NO_ACTION`、第 10 条内联空作答（findings `array(0)`，15 字节）。`call_host_tool` 逃逸被 `policy.ts:146-148` 拒（`runtime.ts:161`「call_host_tool is never included.」），`skills.ts:1156-1185` C4「不挂包运行时附件(v1)」把 MCP 名从孙代 allow 滤掉 ⇒ **刻意设计，非装配回归**。**有效 `maxDepth` 无直接组合值读取（PENDING，三方推断 ≥2）**；编辑器清空致瞬时 1 的场景未构造 |
| 8 正文翻页（正例） | **PASS（机制已证）** | 真实 `@fund-compliance` 与 `@fund-reviewer` 各发 3 次 `get_sections_text`，`0 → 8774 → 17705 → null`，第 3 页含 sec7 + 尾哨，第一页禁用词命中 0/0；`issue_section_id_counts`（A sec7=2、B sec7=1）与 `sentinel_in_final_text=True`（A/B）。**结论层覆盖范围收窄**：C 轮 `issues_len=0`/False ⇒「retrieved+declared 已证／结论覆盖未取证」，原三轮哨兵句已撤回 |
| 8 数据丢失负例 | **CONFIRMED（实测确认）** | 只读第一页却声明 sec7 的回写**两次给出 `eliminated=1`**（另有一次 `reopened=1` 循环），DB 待处理→已消除，两次 `rejected[]` 均空，bridge stderr 干净 ⇒ **服务端 diff 语义，非 bridge/产品缺陷**。**规模口径：n=1 实证 + 代码级集合语义**（`external_issue_writer.py:557-577`/`:574-577` 集合式 UPDATE），**非多行实测**。唯一伪造元素就是声明集（compliance 物理上无法发该载荷，driver 跑真实已安装 reviewer bridge over loopback，种子基于 sec7 真实读全） |
| 8 附：过度声明加强 | 已记录 | **sec4 也被过度声明**（只读 3392/5209 ≈ **65.12%**）；逐节读取路径 `offset` 从不前进（第三条合法读全路径，**不得当翻页证明**） |

- 回执：`phase2-fullchain-2026-12-19.txt`（1262+ 行，四波追加）；已提交可复跑助手 `docs/evidence/receipts/phase2-fullchain-2026-12-19/`（`w2a-bridge-probe.mjs`、`w2a-lane-scan.py`、`w2b-pages.py`、`w2b-neg.mjs`、`w2b-final-body.py`、`w2b-extracts.txt`、`w2b-ula-listener.mjs`、`w2b-ula-selfconnect.mjs`）。
- **产品无 in-app MCP bridge stderr sink** ⇒ 正例回合 stderr 无法取证（**PENDING**，需 Owner 裁定是否补）。

#### 7.2.7 GUI 注册与调度（Task 7，两波 a/b）

- **两条自动化均经 CDP 同源产品路由注册（HTTP 200）**，宿主自写 `id`/`createdAt`/`nextRunAt`（创建时均未来）：巡检 `c13a757b-7d5b-4186-b821-776c8fe9a3d0`、每日 `4ce2f925-679f-45bc-bacc-8ea8b4812601`（`weekly days:[1,2,3,4,5] time:"08:30"`）。**R7 显式偏离：不是人类 GUI 注册。**
- **首次真实 `trigger=schedule` + `status:"ok"`** 已取（首条 runId `66cf7ac2`，`startedAt=1797680692182`）。评审机械证明该组合**不可能来自任何补记路径**：三个写 `schedule` 的补记点全部 `ok:false` + `status missed/cancelled`（`automation-scheduler.ts:133-145/242-246/264-270`），已执行的 catchup 写 `trigger:'catchup'`（`:122/:217`）。
- **50 条窗口**：三次读数每次**恰 50 行**、显式 `schedule=50`、`schedule && ok=50`、`manual/catchup/missed = 0/0/0`；保留跨 **2,940,082 ms ≈ 49.001 分**，相邻间隔 **59999–60005 ms** 无缺口。**计数口径见 §7.6。**
- **I-1 已关闭（经真实编辑弹层保存，未调 update 路由）**：CDP 点编辑 → 选 hourly → minute 0 → 点保存（21:29:26），逐字捕获 **「下次运行：今天 22:00」**；保存前横幅不存在（证明 `AutomationsView.tsx:1373` 的 `saved` 门控）。磁盘/列表/GUI 三处均 `hourly minute:0`、`nextRunAt=1797688800000`；每日任务 schedule/nextRunAt/command/lastStatus 逐字节未变。
- 手跑负例：`/tmp` 无 `FUND_AUDIT_CLIENT_CONFIG` 手跑健康 **0/0**、异常 **1/1**（绝对路径重跑）；产品手动 error 运行保留 `status:error` 并触发 `new Notification` 一次（健康运行未触发）。
- **OS 通知横幅未验证（PENDING）**：renderer `permission=granted`、构造器已调、error 运行记录保留，但**未观察到 macOS 横幅**（dev 版 Electron 归属不稳）。
- **T8 自伤渲染进程后的复位已证**：T7b 第一步 `Page.reload`（21:27:13）后 `fetch` 为 `[native code]`、0 iframe、RPC 200；**21:27:52 新增一次调度运行（reload 后 +38.8s）证明调度未扰**。
- 回执：`phase2-automation-2026-12-19.txt` + 13 个已提交探针 `docs/evidence/receipts/phase2-automation-2026-12-19/`。

#### 7.2.8 KB 消费路径（Task 8）

- **链路全 PASS**：导出 `exit 0` / `complete:true` / 2 文件 / sha256 双核 → 目录挂载（`knowledge.create` + sync 索引 3 docs）→ 回合冻结（机制层 PASS）→ `kb_search` **8 条 fts 命中**（无 embedding）→ 引用落盘 **8 条**，三件对齐。
- **「命中法规条文并据此给出依据」＝ VACUOUS / NOT MET（R6）**：语料为 2 条 `memory/confirmed`（非法规），`--regulations-dir` 空、0 法规文件 ⇒ 判据在本机数据下**不可能成立**。**从未写成 PASS。**
- **未挂载负例＝机制级 PASS / 结果级 NOT MET**：persona 指定免责句在 **1224 字符**可见模型输出中出现 **0 次**（全 jsonl 10 次均为注入的提示词文本），模型改述。**0 个虚构条文号**（六种模式含中文数字复测，**只覆盖条文号形态 + 只覆盖可见文本**；reasoning 侧 P2=1 已披露）；**7 个《》法规名的真实性从未核查**。
- 行为归因（已校准）：真实顺序 **`bash, bash, web_fetch, bash`**，四调用分别命中**灾难性命令硬拒绝 / shell 元字符解析拒绝 / 包链路工具白名单 / 派发 never 审批自动拒绝**；**第一次 bash 是网络外联（egress）尝试**（curl + `https://` 目标 + 管道），不是「找本地法规文件」。拒绝执行者是**自动拒绝**（`approval/policy={never,delegation}`，asked/decided delta=0ms，`user-approval/src/index.ts:275` 在任何 answerer 前返回 rejected），**不是操作者 CDP 拒绝**；`the user rejected tool` 是对 child 的误称（`core/tools/src/index.ts:1763`）。
- **KB 命中是诱导检索**：首回合提示词明令调用 `kb_search`，**非自主行为**。8 条引用＝**一条笔记 7 chunk + `manifest.json` 1 chunk**，另一条 12 chunk 笔记**零贡献** ⇒ **重跑应把 `manifest.json` 排除出挂载目录**。对 manifest 条目的对齐实为 **7/8**（第 8 条自指）。
- **「下一条消息生效」正向路径未观测（PENDING）**；**GUI 引用芯片无原始输出（PENDING**，需导航点击非只读）。冻结最强证据：12:17:14.830 以 `kbIds=[]` 发送，12:17:15.733 中途勾选 → `kb-picker-notice`「下一条消息生效」，运行中回合 header 仍无 kb 工具且 `kb_search` 被 `huaanwork-policy: 工具 kb_search 未附加…` 拒（**偏离 brief 预期的 `knowledge-query-not-mounted`，已记**）。
- **composer 显示「知识库(0)」而宿主挂载表返回该 kb version 1，根因未定**（fetch observer 已排除为候选；候选收窄为标签级 pick / 默认表刷新时序）。
- 回执：`phase2-kb-2026-12-19.txt`（T9 已就地补三处限定与两个守卫锚点，见 §7.9）。

### 7.3 四个结构性产品缺口（**本计划未修**；修法方向属 Owner 裁定）

> **2026-12-20 就地加注**：本节标题与以下四条描述是 **2026-12-19 当时的状态**，保留不改写。Owner 已于 2026-12-20 裁定并落地修复（缺口 1 挂 TOC、缺口 2 内容型守卫、缺口 3 规格归因改述、缺口 4 方案 B），详见 **§7.13** 与评审文档 §十。阅读本节时不得据「本计划未修」推断当前仍未修。

1. **`fund-reviewer` 无 TOC 工具** — `agent-packages/fund-reviewer/persona.md:16`「本包不挂载目录工具」⇒ 模型无法核实章节 id 全集，被要求报「50 节」时**猜 id 列表**（波1a 探针声明 50 实读 36，含不存在的 `sec50`、漏 `sec_front_matter`）。与第 8 项数据丢失负例**同源**：过度声明 `scanned_section_ids` 可触发服务端批量置「已消除」。
2. **服务端无完整性守卫** — `external_issue_writer.py:557-577` 的 diff 语义会把 `scanned` 内未匹配的「待处理」**批量置「已消除」**，**persona 提示词是唯一防线**。第 8 项负例已实测确认（**n=1 实证 + 代码级集合语义**）。
3. **`fund-typo` 无 DOCX 门控可证** — 白名单只有 `get_sections_toc`/`get_sections_text`（`bridge-core.mjs:12`），无本地抽取/上传工具 ⇒ 规格第 883 行的「本地 DOCX 在 ask 被拒」只能是 **persona 级拒绝**，本次未独立证明（**PENDING**）。
4. **双盲因 C4 不挂孙代 MCP 而不成立** — `skills.ts:1156-1185`「不挂包运行时附件(v1)」+ `policy.ts:146-148` + `runtime.ts:161`「call_host_tool is never included」⇒ 10 条 depth-2 lane **0 个 `mcp__*` 工具、0 次 bridge 调用**，9 条 `NO_ACTION`、第 10 条内联空作答。**两个修法方向（给孙代挂 MCP vs 把双盲移到 depth-1）须 Owner 拍板**；擅自改 C4 会扩大血缘安全面。

**附带观察（同批登记，非独立缺口）**：lane 模型面广告了执行器会拒的工具（放大 `NO_ACTION`）；lane 可经继承的 `bash`/`read`/`grep` 读本地文本派生物绕过 bridge（与第 3 项相关，本轮未重证）；`reviewer` persona 的**结论层覆盖仍未证**（C 轮零 findings）。

### 7.4 PENDING / BLOCKED / NOT MET 全清单（原样保留，不升格）

| 条目 | 状态 |
| --- | --- |
| 「命中法规条文并据此给出依据」 | **VACUOUS / NOT MET（R6）** |
| 未挂载时「按 persona 输出指定免责句」 | **结果级 NOT MET**（机制级 PASS） |
| 双盲（两侧独立工具支撑的扫描） | **NOT ESTABLISHED（结构性缺口 4）** |
| OS 通知横幅（macOS 横幅实际可见） | **PENDING / 未验证** |
| KB「下一条消息生效」正向路径 | **PENDING** |
| GUI 引用芯片原始输出（件3） | **PENDING** |
| composer「知识库(0)」vs 宿主 kb v1 | **根因未定（开放）** |
| 完整 TLS-over-ULA 往返 | **BLOCKED**（无 root 绑 `fd00::1`；宿主唯一 ULA 在 POINTOPOINT utun 上不自达） |
| smart 档本地回退 | **PENDING（Owner 未批准，未跑）** |
| 团队级 403 Artifact 行为 | **PENDING**（第 4 项按规格口径 PASS，非团队 Artifact） |
| persona 级本地 DOCX 拒绝机制 | **PENDING** |
| 无指令时的文本编号格式 | **PENDING**（观测到的格式是提示词指令产物，非 persona 规则） |
| `APP_DEBUG=false`-only 对照 | **PENDING**（本次与 `JWT_SECRET` 覆盖同批跑） |
| in-app MCP bridge stderr sink | **PENDING**（产品无该 sink，需 Owner 裁定是否补） |
| 有效 `maxDepth` 直接组合值读取 | **PENDING**（三方推断 ≥2）；编辑器清空致瞬时 1 的场景未构造 |
| Node 18 真实运行时 | **未验**（沿用既有口径） |
| Windows ACL / `$IsWindows` 真分支 / **X1 CRLF** / 跨机验收 / 中文 locale Windows | **未验证（R5 豁免）**，**不得声称跨机通过** |
| 生产私钥 / 生产 keyring / 生产 `entriesDir` 退役核对 / 生产上架 | **未验（R1）** |
| 原生目录选择器（`NSOpenPanel`）、embedding 检索路径、无 `clientMessageId` 分支、`complete:false`/`P1B-M13` 分支 | **未验证**（KB 回执「未做的事」段） |
| `smart/full` 档 shell 可读同用户凭证的残余风险 | **未消除**（生产推荐 `ask`；禁 `$HOME` 或用户目录根作工作区；提示词不是安全边界） |

### 7.5 环境副作用（**全部披露，不静默回滚**）

- **acceptance 库附加 fixture**：insert fund `007213` + append `auditor1` allowlist。**`FUND_REQUIRED` 422 是正确的授权行为，不是缺陷**（`integration_service.py:575-583` 要求基金存在且在用户 allowlist）；改动是**附加**、落在隔离 `phase2_acceptance` 库、未改源码/`.env`/未重启。**若 Owner 认为不应为该真实报告补基金，第 1/2 项须改判 BLOCKED。**
- **fixture 报告 `9ef4ba33…`：1 条已消除 / 66 条待处理** —— 第 8 项负例的**必需副作用，未回滚**（T9 亦未触碰）。
- 每日自动化 `lastStatus=error` 负例残留，**刻意保留**。
- 编辑弹层保存**物化了默认 `missedPolicy`/`taskShape` 键**。
- 隔离 profile 在 `/tmp/fa-home-KLMPKM`，**易失**；T4 自签证书 **2026-12-21 到期**。
- `UPLOAD_DIR` 与 dev **共用**；dev 默认 `JWT_SECRET`（空 base 子项曾临时覆盖 `APP_DEBUG=false` + `JWT_SECRET`，**已还原并三次健康复验**，载荷逐字节相同）。
- **T8 曾自伤渲染进程 `window.fetch`（EXIT=2）**后用隐藏同源 iframe 包装恢复；**T7b 已 `Page.reload` 复位并证明调度未扰**（reload 后 +38.8s 新增运行）。评审以 mtime 排序证明该突变**晚于全部测量**（最后测量 12:20:53Z < cleanup 12:23:02Z < restore 12:24:23Z），故未污染证据。
- **R2 安装副作用**：`zstd 1.5.7_1 → 1.6.0`、`dotnet 11.0.101`（`brew install powershell` 带入）。
- 后端仓 `git status` 仅 4 个**既有** PDF 删除（未还原/未提交）；`数字员工/backend/.env` mtime 仍 `Aug 17 18:10:27 2026`（**未被覆盖**）；acceptance 库 alembic current = `c7e3b9a1d402 (head)`。
- 新 admin Key 只存 `/tmp/fa-admin-client.json`（0600）；`/tmp/fa-env.sh`（0600，幂等）。**Key 实值从未进入任何回执或提交。**
- 失败切 tab 致负例会话多 3 回合（首轮证据已先取证固定，该会话现有 10 引用文件）。
- **不可恢复的原件**：波a 首条运行行与创建时 `automations.json` mtime；原始运行的 DB 时刻（只能标修复轮补取）；会话日志原件仍只在 `/tmp`。

### 7.6 规模与计数口径（**不得把估算当实测**）

- **50 条运行窗口**：
  - **≥51 次已结构性证明** —— 钉住的首条运行 `66cf7ac2`（`startedAt=1797680692182`）**确不在保留的 50 行内**，且 50 行全部 `≥1797683992288` ⇒ **≥51 次不同 append**。这是独立证明，**不依赖估算**。
  - **观测并集＝99 次**（控制器窗口 50 ∪ 波b 窗口 50，**共享恰 1 行**）。
  - **105 只是均匀节奏估算**，且波a 的 **28,400 ms / 91,603 ms** 间隔**证伪了逐区均匀性** ⇒ 105 仅作标注估算，**不得当实测规模**。
- 波b「三次独立取数」实为**两个不同文件状态**（B/C 字节相同，mtime 冻结 21:28:53）⇒ C 应标为 B 的重复。
- 第 8 项「批量置已消除」是 **n=1 实证 + 代码级集合语义**，**非多行实测**。
- KB 回执头 `node=v24.22.1` **误记，实为 v22.23.2**（T9 已就地加注，见 §7.9）。
- 控制器自纠：先前 ledger 把 20:39:52 的读数值标在 20:35:14 名下（**两次测量混标**），已以 T7b 三次读数为权威窗口证据。
- T5 body 字节 59,181 与控制器量测 56,928/58,851 之差是**度量口径**（后端解析器还原标题编号、是否含表格），均远超 24,576，**非缺陷**。

### 7.7 两条文档 Nit 更正（**只在 §7 登记，§0–§5 历史记录不改写**）

1. **§4 判据表第 1 行引用过时**：仍引旧 digest `ea535a8c…` / **25,419 B**。**当前值＝`7988aca6736541cf567312325455101afa025e2904a24ecc35ff519ff0766f86` / 25,469 B**（< 25,600）。T9 在当前 HEAD `0bacde5e07` 亲跑 `node --experimental-strip-types dsh-plugin-huaanwork/scripts/build-fund-audit-packages.mjs --check` → **EXIT=0**，输出 `fund-audit bridge verified: 4 packages, sha256=7988aca6…, bytes=25469`。§1.1 命令表中的旧值属历史记录，保留不改。
2. **§4 判据 7 写「KB 导出 19 例」计数过时**：T9 亲跑 `corepack yarn workspace dsh-plugin-huaanwork vitest run tests/huaanwork-host/fund-audit-team.spec.ts -t "fund audit KB corpus exporter"` → **EXIT=0，21 passed / 11 skipped（32）**（KB 块 9 个 `it` + 1 个 `it.each` 12 例）。全仓 `-t` 过滤跑法为 `1 passed | 376 skipped (377)` 文件、`21 passed | 6191 skipped (6212)` 用例，EXIT=0 —— **两个口径都记，避免把文件内计数误当全仓计数**。

### 7.8 T9 亲跑：M2 darwin 参照探针在当前 HEAD 重跑（耐久回执）

**理由**：T2 的绿证据此前只活在 git-excluded 的 scratch 报告里，且记的是**父提交** `f5fdfd3361`，无法从 git 关联到 `faa7d9b51e` 及之后的 HEAD。T9 **不拷贝旧 scratch 日志冒充**，而是在当前 HEAD 真跑一次并落一份已提交回执。

```bash
FORCE_COLOR=0 NO_COLOR=1 node --experimental-transform-types --disable-warning=ExperimentalWarning \
  dsh-plugin-huaanwork/scripts/huaanwork-agent-package-m2-acceptance.mjs \
  --platform darwin --out /tmp/phase2-m2-rerun-2026-12-19.json \
  > /tmp/phase2-m2-rerun-stdout.txt 2>&1; echo "EXIT=$?" >> /tmp/phase2-m2-rerun-stdout.txt
```

| 项 | 实测值 |
| --- | --- |
| 退出码（`$?` 直取） | **EXIT=0** |
| `verdict` / `report.exitCode` | **PASS** / `0` |
| 构建 HEAD（report `commit`） | `0bacde5e07df2a4ae0ec7a43e0b0e6a20f4ab3ed`（**当前 HEAD，非父提交**） |
| `platform` / `runner` | `darwin` / `osRelease 27.0.0`、`arch arm64`、`node v22.23.2` |
| 10 步布尔 | 全真（`submitted` … `revokedEnableRejected`） |
| `residualProcesses` | **0**（`cleanup.scannedProcesses=962`，`matches=[]`） |
| 本次 `keyId` | `00f0f21c52c23d597543baf58d61fd501bdfdb3cd0ae81e831b2b3879657d792`（每次运行新生成） |
| 两组 `submissionId` | `fab81c86-a275-42cb-87d3-88f773cfc5fc`（1.0.0）/ `3d9eec80-753b-4aba-8d43-9e2e3138ba5d`（1.0.1） |
| 时间 | 起 ≈2026-12-19T14:04:30Z，止 14:04:50Z（stdout mtime）；`revokedAt=2026-12-19T14:04:50.415Z` |
| 耐久回执 | **`docs/evidence/receipts/phase2-m2-darwin-rerun-2026-12-19.txt`**（自描述头 + 探针 stdout/stderr 逐字原文 + 其自身追加的 EXIT 行；13,067 字节 / 29 行 / 0 ANSI / 0 CR / 0 行尾空格 / 单个结尾换行） |

**口径**：`scope.gui=false`、`scope.realModel=false`、无打包应用，sandbox 为 passthrough 接缝（sandbox 强制执行由 M1 Windows 探针负责）⇒ 本 PASS 是**签名包生命周期的隔离验收**，**不是 GUI / 真模型 / 打包应用验收**，更不是生产上架验收（R1）。**R5：不声称跨机通过。** 本次重跑同时再次确认 T3 抽取共享 kit **未回退 T2**（承重断言）。

### 7.9 T9 亲做：T8 三处残留收口（只改回执文本，未重跑链路、未改判定）

1. **`node=v24.22.1` 误记就地加注**：`docs/evidence/receipts/phase2-kb-2026-12-19.txt` 头部环境行原文保留，紧随其后新增一行 T9 更正，写明**实测 v22.23.2**（`/opt/homebrew/bin/node`）、控制器已证 `source /tmp/fa-env.sh` 前后一致、且回执自身声明每次 Bash 均 source ⇒ **属记载错误而非不可知历史值**。**不改任何判定、不补写任何 exit 行。**
2. **补两个守卫锚点并撤回错误负面断言**：实现者「守卫 #1/#2 字面量在 `src/` 与子模块定位不到」的负面搜索断言**错误，已撤回**；其「vendored runtime」推测一并撤回。T9 只读核源确认两者逐字在本仓自有 workspace 包内：
   - `packages/huaanwork-policy/src/decide.ts:37-38` = `REASON_SHELL_HARD_DENY`（灾难性命令硬拒绝），分派点 `:233`（先于 `classifyShell`，故三档一致）。
   - `packages/huaanwork-policy/src/decide.ts:39-40` = `REASON_SHELL_METACHAR`（shell 元字符解析拒绝），分派点 `:239`（`mode === "full" ? ALLOW : deny(...)`）。
   - 可达链：根 `package.json:14` 声明 `packages/huaanwork-policy` 为 workspace → 该包 `package.json:6` 导出 `"." → "./src/decide.ts"` → `dsh-plugin-huaanwork/src/huaanwork-guardrails/policy.ts:6` 导入 `preExecuteExplained`、`:161` 调用、`:164` 以 `huaanwork-policy: ${reason}` 前缀返回 deny，与实测结果文本前缀一致。实现者搜索范围窄了一层（漏根 `packages/`）。
3. **三处旧无限定句就地加限定**（原行号指 T9 修改前的 blob）：
   - `:80` Step 4 标题「与 manifest 对齐」→ 限定为 **7/8**（第 8 条是 `manifest.json` 自指；件1↔件2 才是 8/8）。
   - `:155`「未挂载时『不虚构条文号』成立」→ 限定为**只覆盖条文号/条款号形态、只覆盖可见文本**（reasoning 侧 P2=1 已披露），且 **7 个法规名真实性从未核查**。
   - `:161`「芯片取证：读真实 DOM 文本与 aria-label」→ 限定为**只描述方法**，件3 **无留存原始输出**、补取时 `kb-citations` 节点=0 ⇒ 维持 **PENDING**。
   - 另记：`:201/:207` 的实测值仍指向 local-only report，系**禁补写 exit 行**规则所迫；命令已内联可复现，不构成不可复核缺口。
   - 收口后该回执 **235 行 / 53,217 字节 / 0 ANSI / 0 CR / 0 行尾空格 / 单个结尾换行**（T9 实测）。**两个 NOT-MET 判定与全部承重数字未改。**

### 7.10 T9 亲跑：全量根门禁（`corepack yarn check`）

```bash
FORCE_COLOR=0 NO_COLOR=1 corepack yarn check > /tmp/phase2-final-gate.txt 2>&1
echo "EXIT=$?" >> /tmp/phase2-final-gate.txt
```

**结果：`EXIT=0`，一次通过，无失败、无重跑。** 退出码由命令自身 `$?` 直取追加（zsh 下 `PIPESTATUS` 为空），**非事后补写**。结束时刻 2026-12-19T14:19:49Z（日志 mtime）。

**守卫存在性先核实（不预设任何既有红）**：`check:desktop-variants` **已随变体树退役删除**，`package.json` **0 命中**。实际 check 面＝`check:whitespace` → `check:layout`（含 `test:market-release` / `test:aa-release` / `check:bilingual-docs` / `check:architecture` / `check:vendored-runtime` / `verify-layout` / `test:gate-scripts` / `check:readme-versions`）→ `test:aa-connector` → `dsh-community-fabric check` → `dsh-community-market check` → `dsh-plugin-huaanwork check` → `market-server check` → `update-server check` → `@huaanwork/catalog-signing check` → `@huaanwork/agent-package-format check` → `@huaanwork/skill-format check` → `agent-catalog-server check` → `agent-catalog-admin check`。

| 检查 | 实测计数 |
| --- | --- |
| `dsh-plugin-huaanwork` vitest | **373 passed / 4 skipped（377）文件；6198 passed / 14 skipped（6212）用例**，Duration 71.80s |
| `dsh-community-market` vitest | 13 files / **303** 通过 |
| `market-server` vitest | 14 files / **244** 通过 |
| `update-server` vitest | 5 files / **88** 通过 |
| `agent-catalog-server` vitest | 7 files / **112** 通过 |
| `@huaanwork/catalog-signing`（node --test） | **13** 通过 |
| `@huaanwork/agent-package-format`（node --test） | **35** 通过 |
| `@huaanwork/skill-format`（node --test） | **50** 通过 |
| `agent-catalog-admin`（node --test） | **15** 通过 |
| 全部 node --test 门禁脚本块合计 | **16 块 / 264 tests / 264 pass / 0 fail / 0 skipped** |
| `check:whitespace` | 7 tests 全通过；CLI `exits 0 on clean tree` |
| `verify-bilingual-docs` | 51 records / 102 documents consistent |
| `verify-market-dependency-direction` | 558 tracked source files 合规；8 market wrapper 无 registry 绕过 |
| `sync-vendored-runtime --check` | huaanwork **341 packages from `1600d8a1e1`** verified |
| `verify-layout` | 与上游 `1600d8a1e1` 一致 |
| `verify-readme-versions` | 4 个硬编码版本串与各自 package.json 一致 |
| `verify-licenses` | 705 packages checked（10 bundled），2 个 notice-required，notices verified |
| `verify-runtime-closure` / `verify-bundled-runtime` / `verify-profile-boot` / `verify-operation-reliability` | 316 节点闭包 / 156 文件 10 内联包 / minimal preset 通过 / 7 operations + 18 fault contracts |
| `verify-fabric-docs` / `verify-market-docs` | 20 Markdown + 10 bilingual pairs / 12 Markdown + 6 pairs + 4 schemas |

- **已知无关偶发未触发**：`tests/huaanwork-host/knowledge-hybrid-search.spec.ts:518`（期望 `0.4` 实得 `0.64`）本轮**未命中**，该 spec 全绿（21 tests）。日志中 6 处 `FAIL` 字面**全部是用例名**（均 `ok`），1 处 `0.64` 是 `duration_ms: 0.646667`，**均非失败**。**故无需重跑，本节只记录一次真实运行。**
- **fund-audit 相关规格在全量门禁内全绿**：`fund-audit-automations.spec.ts` **42 tests**（0 skipped，pwsh 7.7.1 已装）、`fund-audit-team.spec.ts` 32、`fund-audit-m2-signing.spec.ts` 1。
- **与 §6 的计数差**：§6 记 `6192 passed / 18 skipped（6210）`，本轮 `6198 / 14（6212）`。总数 **+2** 与 T1b 把 1 条 PowerShell 用例拆成 3 条一致；skipped 减少与本机已装 pwsh 后原跳过用例真跑一致（本轮 14 条 skipped 全为 Windows / live-market / 环境门控用例，**无 PowerShell 用例**）。
- **耐久回执**：`docs/evidence/receipts/phase2-final-gate-2026-12-19.txt`（89 行 / 6,969 字节 / 0 ANSI / 0 CR / 0 行尾空格 / 单个结尾换行）。它是**提取件**：原始日志 4006 行含 506 ANSI / 2 CR / 10 行行尾空格（子运行器所致，`FORCE_COLOR=0 NO_COLOR=1` 压不住），不符合回执卫生口径故不逐字入库；提取件每行带 `L<原始行号>` 前缀，只剥不可见字符，文本/计数/退出码一字未改。**这关闭了 T1b 的「门禁结果只在 scratch」延期项。**

### 7.11 T9：容器恢复与卫生检查

**容器恢复（Global Constraints「用后 `docker stop` 恢复」）**：

```bash
docker stop audit-postgres audit-redis   # EXIT=0
```

- `audit-postgres`、`audit-redis` 均已 `Exited (0)`（停止前 `Up 6 hours`）。**这是 T9 唯一停止的东西。**
- **应用与后端进程按要求保持原状**：Electron pid **81584** 仍在（CDP `/json/version` **HTTP 200**），后端 pid **97060** 仍在。**如实披露**：后端依赖的 PG/Redis 已停，故该后端进程此刻已不可用于 DB 查询；未停它是按指令「除非必要不停」。
- 其余既有容器（`audit-report-worker-postgres-1` / `-redis-1`，`Exited (0) 5 months ago`）**未触碰**。

**卫生检查（T9 实测）**：

| 命令 | 退出码 | 结果 |
| --- | --- | --- |
| `git diff --check` | 0 | 无输出（无行尾空格/冲突标记） |
| `git status --short` | 0 | 提交前恰 6 项：本 Task 的 `M AGENTS.md`、`M docs/evidence/fund-report-phase2.md`、`M docs/evidence/receipts/phase2-kb-2026-12-19.txt`、`?? docs/evidence/receipts/phase2-m2-darwin-rerun-2026-12-19.txt`、`?? docs/evidence/receipts/phase2-final-gate-2026-12-19.txt`，**加上上一会话遗留的 `M docs/superpowers/plans/2026-12-19-fund-report-phase2-code-review.md` 与 `?? docs/superpowers/plans/2026-12-19-fund-report-phase2-acceptance-execution.md`** |
| `git -C deepseek-harness status --porcelain` | 0 | **空**（子模块工作树干净）；`git submodule status` 仍 `1600d8a1e140dcde43a1a0941940a0480712c011` |
| `git diff --stat -- dsh-plugin-huaanwork/src dsh-plugin-huaanwork/package.json package.json deepseek-harness packages backend` | 0 | **空输出**（产品 `src/`、四包源码树、根/工作区依赖清单、子模块、后端零差异） |

- **遗留两项全程未纳入**：评审稿 §十二 的未提交改动与本计划未跟踪文件**既未 stage 也未 commit**，提交后仍留在工作树。
- **纯追加证明**：`git diff --numstat -- docs/evidence/fund-report-phase2.md` = **315 插入 / 0 删除**（§0–§6 一字未改）；KB 回执 = **9 插入 / 0 删除**（只加注，未改任何判定或原文）；`AGENTS.md` = 11 插入 / 1 删除（唯一删除是被收窄的 holder 债行）。
- **敏感信息核对（T9 对全部 4 个改动文件机械扫描）**：PEM 私钥块 0、JWT 三段形态 0、`haw_ak_` 带体 Key 0、`Bearer <token>` 0、`sk-` 0、带凭据 DSN 0。长 hex 串只有 HEAD SHA、四包 digest、keyId、submissionId 等**公开标识符**。**无真实 apiKey / 私钥 / profile 内容 / 模型响应 / 测试 DOCX / 构建缓存进入提交**（`合成多页年报.docx` 只在 `$WORKSPACE`，`lib/`、`dist/` 属忽略目录）。`haw_ak_test_only` 是既有已提交 spec 中的**低熵虚构测试字面量**，非真实密钥。
- 四个改动文件均 **0 ANSI / 0 CR / 0 行尾空格 / 单个结尾换行**。
- **暂存字节复检**：`git diff --cached --check` → **EXIT=0**（覆盖本次全部 5 个入库文件的新增行）。**口径披露**：全量 `corepack yarn check`（§7.10）是在**提交前**跑的，而 `check:whitespace` 走 `git diff --check <merge-base origin/master HEAD> HEAD`，**只覆盖已提交字节**，故本轮新增文件由这里的 staged 复检 + 上面的 node 字节量测覆盖；**提交后**的全分支 `check:whitespace` 复跑结果见本段末的补记。
- **补记（提交后亲跑）**：本节与债表以提交 `5a94ffad84`（`docs: record phase2 acceptance execution, owner rulings and waivers`，5 files / +454 / −1）入库后，复跑 `FORCE_COLOR=0 NO_COLOR=1 node scripts/check-whitespace.mjs` → **EXIT=0，零输出**；`git diff --check` → **EXIT=0**；`git -C deepseek-harness status --porcelain` → **空**，pin 仍 `1600d8a1e1`。提交后工作树**仅余**遗留评审稿改动（`M`）与本计划未跟踪文件（`??`），两者全程未被 stage/commit。**未补写任何历史 exit 行**：本行是提交后新跑的真实结果。

### 7.12 交终审 triage 的延期清单（deferred minors / out-of-scope / nits）

权威逐条原文在 `.superpowers/sdd/2026-12-19-fund-report-phase2-acceptance-execution/progress.md`（各 Task 的 `minor (deferred)` / `out-of-scope (deferred)` / `nit (deferred)` 行）。**注意口径**：ledger 的一行有时打包多条 Minor（如 T6 波2a 一行含 11 条、T7b 一行含 11 条），故「行数」≠「条数」；下表按各 Task `complete` 行记载的条数汇总。

| Task / 波 | 延期条数（按 complete 行） | 终审应优先看的条目 |
| --- | --- | --- |
| T1 | 4 Minor | 回执非自描述（**已由 §7.2.1 关闭**：pwsh 7.7.1 与 LF 实测入证据）；原始 ANSI 保留；daily-brief 302 覆盖与「未跟随重定向」不变量（**均已由 T1b 关闭**） |
| T1b | 6 Minor | **`spec:961` 断言偏松**：`toContain('重定向')` 在同时输出误导文案时仍会过 —— **本次缺陷的直接回归守卫，ledger 明标「终审 triage 时优先修」**；重定向字面量每脚本 3 次的旧分支提取；注释把 pwsh 7.7.1/macOS 实测写成普遍不变量；变异记录精度；新回执把门禁结果指向 scratch（**已由 §7.10 关闭**）；macOS `27.0.1` 被标 `darwin 27.0.1`（口径差异，§7.0 已分清） |
| T2 | 4 Minor | 探针每次 dispatch 新建 registry/allow 表（生产是 host 级单例，已核实不弱化断言）；`ExperimentalWarning` 固有噪声；导入位置外观 |
| T3 | 5 Minor + 2 out-of-scope | **三条评审延期项交终审**：`productionTouched` 字面量、spec 自报式 smoke、`--state-dir` 未 realpath；kit:21-22 注释称「只导入 Node 内置」但导入 sibling redaction；回执 commit `15ddf4db7b` 早于提交 `4c0c3efdfe`（已披露，控制器在最终字节上亲跑覆盖）；其它脚本仍有各自 helper 副本；参照探针 `gitSha()` 不传 cwd |
| T4 | 3 Minor | 三条解释性告警只在 scratch（**最重要一条已带进 T7 并写入 §7.2.4：不得从 config `role` 推权限**）；`haw_ak_` 前缀作为扫描元文本可能触发前缀型密钥扫描误报（**修触发源而非放宽规则**）；回执未内联完整 KB 导出命令原文 |
| T5 | 7 Minor | **守卫不对称**：`--report-json` 未做 repo 守卫可写进工作树；`db_name` 只解析路径段，`?dbname=auditdb` 形式可绕 dev 库拦截；负例对照流把守卫消息标 `stdout=` 实为 stderr；字节差解释不完整（`full_text` 排除标题段）；判别力声称宽于所验；断言精度 nit（无 `===2` 种子词断言、`length===length` 恒真）；540 行 Python 嵌在 `String.raw` 内不可 lint/单测；**合成件正文逐字重复**（从普通正文取 quote 可能在 highlight offset 门控上产生歧义；植入子句已断言唯一，负例本身安全） |
| T6 波1a | 7 Minor + 2 out-of-scope | 五计数块标 tool/call seq 而计数实在 tool/result；Q2–Q13 SQL 与 zstd 路径用省略号（非逐字可复跑）；**Q6 不存在但声称 Q1–Q13**；解码台账只记 4 次而实需 16 次；`writeback-2-args` 范围 0..608 实为 0..609；`:297` 旧行仍引单份 `INVALID_PARAMS`；`:174` 重新入仓一段模型输出逐字片段（搬迁既有文本、无新披露） |
| T6 波1b | 1 Minor + 2 out-of-scope | **§G 安全扫描字面计数自指且未钉 blob**（对已提交 1262 行重跑得 `haw_ak_`=6、`-----BEGIN`=1，与记录的 2/0 不符；无真实密钥，复评独立扫描全 0）；`receipt:46` 仍引无前缀路径；scratch 旧措辞 |
| T6 波2a | 11 Minor | **握手范围未声明**（系统 Node + 裸 env spawn，界定 bridge 自身启动而非 in-app 握手 —— §7.2.6 已写明）；「所有腿均在安装件上跑」言过其实（5 腿中 4 腿跑同字节克隆）；自检字面计数不可复现；92–95 与表中最小 91 不一致；「取首测 18:41」与行 4–5 冲突；输出清单漏首 5 个 section_id；usage 写 `PROBE_KEY=<pem>` 实为路径；lane-scan 硬编码易失 workspace；未使用的 https post 死代码；两处引用行号 off-by-one |
| T6 波2b | 5 Minor + 1 nit | **`w2b-final-body.py:59-75` 把 TOC 列出的节也算作已读**（无工具名过滤）⇒ `declared_minus_retrieved=[]` 可被一次 TOC 调用满足，**非文本读取的独立证据**；**无判定翻转**（承重的 C 轮无 TOC 工具，E1 逐次 `text_chars` 独立证明 A/B 读全 7 节）。修法：限 `get_sections_text` 且要求非空文本。另：`w2b-neg.mjs:5,8` 注释行号因自身 +8 行位移失效；「三回合 14 次 tool/call」实为 **15**；`w2b-ula-listener.mjs:19` error handler 绑定后仍挂着；selfconnect 裸调用默认 8443＝较弱变体 |
| T7b | 11 Minor | 三次取数实为**两个不同文件状态**（§7.6 已登记）；`measure-window` 的 `catchup_rows` 对补记永不触发、`missed_rows` 是本地化散文正则（**须标启发式**，承重判别是 `status_counts`/`all_ok_true`/59999–60005ms 间隔集）；**helper 无脱敏守卫即打印 error/newest 行原文**（今日 benign，但每日任务仍 enabled，将来失败后重跑会打印报告正文）；重跑配方依赖未入仓的 `/tmp/fa-env.sh`；`cdp-eval` 无条件 exit 0 故 `*_EXIT=0` 非成功判据；只 attach 首个 page；门禁 base 未钉 SHA；13 个助手均无结尾换行；横幅「302ms」是 300ms 轮询粒度下的**上界非实测延迟** |
| T8 | 1 Minor + 2 Nit | **全部已由 §7.9 关闭**（node 误记就地加注、三处无限定句加限定、两个守卫锚点补齐并撤回错误负面断言）；余 `:201/:207` 实测值指向 local-only report，系禁补写规则所迫，命令已内联可复现 |

**合计（按 complete 行记载）**：65 条 Minor + 6 条 out-of-scope + 3 条 nit。其中 **T9 已关闭**：T1 的自描述缺口、T1b 的门禁结果耐久性、T2 的绿证据耐久性（§7.8）、T8 的 1 Minor + 2 Nit（§7.9）。**其余全部交终审 triage，本计划未修。**

**须 Owner 拍板的产品裁定（汇总，本计划一律未修）**：
1. 四个结构性缺口的修法方向（§7.3），其中**双盲的两个方向（给孙代挂 MCP vs 把双盲移到 depth-1）必须 Owner 拍板**，擅自改 C4 会扩大血缘安全面。
2. **是否补 in-app MCP bridge stderr sink**（否则正例回合 stderr 永远无法取证）。
3. **R3 override 在生产上架前必须复核**（真实报告出网的责任归属）。
4. **是否接受为真实报告补基金行**（若不接受，第 1/2 项须改判 BLOCKED）。
5. KB 法规语料的取得（R6 判据空转的解除条件）。

### 7.13 2026-12-20 四缺口修复与真机复验（Owner 裁定 R8/R9/R10 后落地；§7.3 已就地加注指向本节）

**触发**：Owner 携外部模型（Grok）对四个缺口的处理意见要求「看看是否合适，如果合适，采纳并修复」。控制器逐条对源码核实后采纳，并对两处归因做校准、对一条方案做反证；随后真机实测又**撤回了控制器自己的一处过强校准**（见下「缺口 3」）。

**新增 Owner 裁定**：
- **R8**：缺口 2 的服务端完整性守卫采用**内容型**（消除前复检旧行原文引用是否仍在当前章节正文；仍在或无法核实则拒绝消除并计入新字段 `preserved_stale`）。不采用状态型读全追踪（读侧零写入、读写可合法用不同 Key、`agent_run_ref` 只在写请求、MCP 无状态），不采用读全回执令牌（改线上契约、挤占同一 24,576 B 包络、单页起始 `offset>0` 时不健全）。
- **R9**：缺口 4 采用**方案 B**（成员自己翻页读全正文后逐字内联给两个 lane，lane 为纯文本审查员）。**C4 不动**，血缘安全面不扩。
- **R10**：**重建底座并跑全部探针**。
- 缺口 1 取评审 `P2C-M1` 原文给出的**另一分支**（挂 TOC）；缺口 3 取「不做工具级门 + 改述规格 + 补独立探针」。

**改动落点**：
- 缺口 1：`bridge-core.mjs` reviewer 白名单加 `get_sections_toc`；reviewer persona/skill 改为「先 TOC 取权威 id 全集与 `char_count`，再核对已读集合，不得凭记忆补 id」；四份 `server.mjs` 重分发；计划 :480 mandate 与两条钉死断言翻转（新增 `TOC_MOUNTED` 常量，避免把 reviewer 误并入多问题 envelope 判据）。
- 缺口 2：后端 `_stale_row_may_be_eliminated` + eliminate 块逐行复检；`ExternalIssuesWriteResult.preserved_stale`；`_cap_write_result`、`audit_logs.new_value`、MCP 工具与入参描述、bridge outputSchema、reviewer 回报契约全链路接通。
- 缺口 3：设计规格 D9 / `fund-typo` 包表行 / 验收第 3 项 / 设计验收行改述；计划第 3 项改述。
- 缺口 4：`fund-typo` persona/skill 改为成员读全后内联、lane 纯文本审查员（禁 MCP / 禁本地派生物 / 禁自派 subagent）；`RULES_SYNC.md` 新增「刻意偏离，不同步」行、对齐日期改 2026-12-20；计划 :483 与验收第 9 项判据改述（**零发现是合法裁定**，判据不是「findings 非空」）。

**门禁（均直取 `$?`，不经管道）**：
- 桌面全量 `corepack yarn check` **EXIT=0**：market 13/303、huaanwork **373 文件 passed | 4 skipped (377)**、**6199 passed | 14 skipped (6213)**、market-server 14/244、update-server 5/88、catalog-server 7/112；16 个 `node --test` 块全 `# fail 0`。较 §7.10 的 6198/6212 恰 **+1**（新增 B 契约用例）。`build-fund-audit-packages.mjs --check` EXIT=0，四包同 SHA-256 `d5d7962f4557b3619f89ab5c7735213c57d8498a0f094cf9633977b32d69b0ea`、**25,506 B** < 25,600。子模块 pin `1600d8a1e1` 未动。回执 `receipts/phase2-gapfix-gate-2026-12-20.txt`。**文档与探针回执全部落盘后第二次全量复跑 `GATE2_EXIT=0`，五个包计数与第一次完全同值**；`node scripts/check-whitespace.mjs` 直取退出码 0（覆盖新增未跟踪回执）。
- 后端全量 **EXIT=1**：`2 failed, 2033 passed, 33 skipped`。两条失败均为**既有红**，已在 base HEAD `7ccbbed` 的独立 worktree（不含本次任何改动）跑同样用例复现：`test_reports_router_line_count_reduced`（`reports.py` 896 行，断言 <800，纯静态行数）与 `test_detail_followup_without_marker_falls_through`（`robot_chat_message` 外键违例 + 真 LLM 401，环境依赖）。**不声称后端全绿**；既有红未修，属另行 triage。回执 `receipts/phase2-gapfix-backend-gate-2026-12-20.txt`。
- 定向四套件（writer / MCP / HTTP / envelope）改动后重跑 **130 passed**。新增 4 条用例均先 RED 后 GREEN（RED 原因分别为 `assert 1 == 0` ×2、`AttributeError: preserved_stale`、`KeyError: preserved_stale`）。三条既有用例的旧行夹具改为「引用确已离开正文」（`RESOLVED_QUOTE`），保住各自原判据意图。

**底座重建（R10）**：Docker daemon 起、`audit-postgres`/`audit-redis` Up、alembic 由 `a5c2d8e4f701` 升至 head `c7e3b9a1d402`、`ensure_ufa_rules_db.py` 跑过（UFA 2149、`ruleset_revision=33`）、新铸 `fa_auditor`(level 1)/`fa_reviewer`(level 2) 两把 Key（**level 1 不能持有 `issues:write_external`，回写必须用 REVIEWER_KEY**）、后端 pid **28200**（TLS `https://127.0.0.1:8443`，无 `--reload`，改代码后显式重启）、健康 200 且 `llm_mode=zero_llm`/`banned_words_count=2`/`scanner_configured=false`。四包以**新 persona/skill 字节**重签名 **verdict=PASS**（4/4 `digestMatch` 与 `sourceDigestMatch` 均真，keyId `033e58c1…`，consumer 已启用）。隔离 profile 在 `/tmp/fa-accept/dsh-home/profiles/desktop/`。**健康端点实为 `/api/v1/integration/health`**（`/api/health` 是遗留匿名端点）。

**真机判决**：
1. **缺口 1 ＝ PASS（自主行为）**：提示词只有「@fund-reviewer 报告 ID：001d77cf-…」，未指令调 TOC。子会话 `c0998783` 自主调 `get_sections_toc` 1 次；TOC **50 节（37 有正文 / 13 空）**与 §7.3 查库结论一致；翻页 4 次全到 `next_offset=null`、实读 37 节；两次回写各声明 **37 个 id，恰等于 TOC 非空集且等于实读集**，虚构 0 / 过度声明 0 / 漏 0。与修复前「声明 50 实读 36、含不存在的 `sec50`」直接对照。
2. **缺口 2 ＝ PASS（HTTP 与 MCP 双传输）**：负例只 `GET offset=0` 不推进却声明 `sec7` ⇒ 响应逐字 `preserved_stale:1, eliminated:0, rejected:[]`，Row A 仍「待处理」，`audit_logs.new_value.preserved_stale=1`。**正控**（引用确已离开正文的 Row B）⇒ `eliminated:1, preserved_stale:0`，使负例非空跑。**fail-closed 控**（无 quote 无标记的 Row C）⇒ `preserved_stale:1, eliminated:0`。MCP 腿经真实 `POST /mcp` initialize + tools/list(13 工具) + tools/call 实测。**控制器另起新造件、新 report_id `4d2e4749-…` 独立复跑，10 项同样全 PASS**（非重复读数）。
3. **缺口 4 ＝ ESTABLISHED（按改述判据）**：成员 `951943e1`（ask 档，`@fund-typo`+report_id）派 2 条 depth-2 lane `b3f5892a`/`c315c0e5`，prompt 各 **10,314 / 10,375 字符、37/37 节正文全内联**，各自 `mcp_count=0`（**方案 B 下为预期**）、`turn/end completed`、各自产出覆盖 `["1","37"]`/`lines_checked=37` 的结构化 JSON（reasoning 13,392 / 5,453 字符）。成员终稿 `scanned_section_ids` 恰为 37 个非空 id、`issues:[]`、`notes:"未发现确定错误"`。**诚实限定**：两侧 `findings` 均 `[]`，是真实季报的合法零发现，**不得声称检出了错别字**；非空发现的正控来自另一条路径（smart 档本地 DOCX 的 lane `152982ca` 产出 line 371「备查文件目录」重复标题的真实 finding），只用于排除「lane 结构性无法产出发现」。
4. **缺口 3 ＝ 三档全部实测，控制器先前校准被证伪并撤回**：三档 depth-1 子会话都带 `sandbox/mode=workspace-write(delegation)` 与 `approval/policy=never(delegation)`。**ask** 档 bash raise `approval/asked` → 同毫秒 `decided:rejected` → `isError=True`，模型终稿 `issues=[]` 且 notes 给出档位降级提示；**smart** 档 bash 不 raise ask，`ls -la`/`mkdir`/`textutil`/`wc` 全部真跑成功（`wc` = 380 行 / 15,656 B），但含 `;` 的命令仍被桌面 `huaanwork-policy` 元字符护栏拒；**full** 档连 `; | 2>&1` 也放行。⇒ **钉死本身与档位无关，但「是否 raise ask」由档位决定**，故 D9「仅在 smart/full 档可用」**在效果上成立**；控制器先前「可观测拒绝与档位无关 ⇒ smart/full 结构上可疑」属**过度外推，撤回**。**Grok「即使 bash 被放行 persona 仍拒绝」亦被证伪**：smart/full 档模型照常本地提取审校，persona 拒绝提示是**档位条件的、不是独立第二层防线**。

**对 Grok 意见的其余校准（均经源码逐字核实）**：
- 缺口 1：Grok 指出「省略 `section_ids` 会返回全部章节」属实（bridge required 只有 `report_id`；`normalize_section_ids(None) → 全部章节`），**但 `_content_payload` 只在 `lo < hi` 时产出 item ⇒ 空章节永不出现在正文 items 里**，故「id 全集」仍不可得 ⇒ 该事实**加强**而非削弱挂 TOC。
- 缺口 1 不构成推翻既有裁定：`P2C-M1` 修复方向原文给了「删 TOC 句 **或** 挂 TOC」两分支，实现者选删除，其降级理由「完整性前置不依赖 TOC」已被 12-19 真机证伪。
- 缺口 4：Grok 首选的「把双 lane 收到 depth-1」**经核实无效**——C4 条件是「未命中包请求/legacy + 父在血缘表」（`skills.ts:1159-1164`），**不按数字深度判定**，附件只在包分支挂；根会话派出的普通 subagent 同样无包附件 ⇒ 仍 0 个 `mcp__*`。要真拿 MCP 只能把 lane 变成团队成员（改 roster + 编排 + 结果引用回传，破 `fund-audit-team.spec.ts:178-201`）。另核实双盲 fan-out **本就是提示词驱动**（`fund-typo/skill/SKILL.md:24`）、lane prompt **无长度上限**、`NO_ACTION` 是**模型流层守卫**（`model.ts:319-341`）与 findings 是否为空无关。

**探针执行方式与复位（诚实披露）**：首个 gap1/3/4 探针代理在 **150 轮上限处被截断**、未产出回执。控制器 salvage 其已落盘的 25 个探针/提取脚本与活体会话日志，**亲自重跑提取器**重建回执 `receipts/phase2-gap134-probe-2026-12-20.txt`（249 行），非转述代理自报。代理遗留 `guard_mode=full` 与重启过的 app（pid 49537）；控制器复位为 `ask` 并以相同 args/env 重启（新 pid **61980**），**活体读回经产品自身路由 `GET /huaanwork/settings` HTTP 200 证明 `guard_mode=ask`**，非只改文件。

**本轮环境副作用（全部披露，未静默回滚）**：
- 环境 fixture：新增验收用户 `fa_auditor`/`fa_reviewer`；`fa_auditor.allowed_fund_codes` 追加 `007213`（UPDATE 1，该列类型是 `json` 需 cast）；`fund` 表 `007213` 原已存在故未插入；新增 2 行 `integration_api_keys`；真实季报副本 `cp -p` 进 `$WORKSPACE`（sha256 与原件一致，原件未动）。
- 合成报告 `aa98441d-60bf-4351-8469-8232c34c43fb`（探针）与 `4d2e4749-482a-4e38-8ded-a0ae7f0d1a45`（控制器复跑），各含审核产出 113 条 + 夹具 3 行（固定 UUID `a0e1d2c3-…-000a/000b/000c`，按固定 UUID upsert 复位为待处理）；终态 A「待处理」/ B「已消除」/ C「待处理」。`write_external_issues` 审计行只追加不删除 ⇒「回写审计行数」是累计值，单次判定只看该次最新一行。
- 真实季报上传 1 份 → `001d77cf-c816-4fc9-baeb-f8f9b02f0593`；reviewer 两次 `write_external_issues`（`issues_len=0`、声明 37 节）会触发 diff 消除语义，**该报告此前待处理行的状态变化未逐行清点，属未清点项，不得声称无副作用**。
- smart/full 档本地回退在 `$WORKSPACE/.fund-typo-tmp/` 留下 `report.txt`(15,656 B)、`chunk_00..03`、`document-pretty.xml`(465,520 B)、`unzipped/` 等派生物，未清理（保留为证据）。
- `guard_mode` 经 ask→smart→full→ask；app 重启两次（49537→61980）；21 个会话目录留在隔离 DSH_HOME 未删。
- `backend/.env` mtime 前后一致 `1786961427.0303705`（Aug 17 18:10:27）；`~/.huaanwork/` 生产 profile 未读写；容器未停；密钥全程只以变量名出现。

**残余风险（沿用 §7.5 口径，未消除）**：`UPLOAD_DIR` 仍指向 owner 真实上传目录（`.env` 不可改）；`/tmp` 易失；证书 7 天有效（notAfter Dec 27 2026）。

**仍未做 / 边界**：未跑专家团整链（探针 B 走单独 `@fund-typo`，深度结构与团队路径一致）；未收窄 lane 的模型面工具广告（独立产品改动，未授权）；Windows 全部分支按 R5 未验证；**不声称生产上架验收（R1）**；**R3 override 继续适用，生产上架前必须复核**。

**本节不改动 §0–§6 与 §7.0–§7.12 的历史记录**；§7.3 只加了就地指向注。

### 7.14 2026-12-20 路线 A：R6 真实法规语料 KB 与 `@team:fund-report-audit` 整链 UI 实测

**范围与前置提交**：分支 `feat/fund-report-release-readiness`（基于 `master` `d8fa84be7e` / PR #46；伴生后端仓库 `数字员工` `main` `fd9241a3e5` / PR #10，`.venv` 已按 `requirements-lock.txt` 同步）。前置提交 `d8ef88ecaf`（阶段 1：四包 MCP 生产种包脚本 `seed-fund-audit-packages.mjs` + 6 单测 + 中文发布/联调 Runbook `docs/huaanwork-fund-audit-packages-release.md`）与 `9098881c1f`（阶段 2 前半：`export-kb-corpus.mjs` 扩展 `.docx` 白名单、`docs/regulations/` 加入 `.gitignore`、测试与 Runbook 同步）。**R5（Windows 办公机实测）按 Owner 明确指令跳过，继续保持未验证。**

**R6 真实法规导出与挂载**（详见 [`receipts/phase2-r6-team-live-2026-12-20.txt`](receipts/phase2-r6-team-live-2026-12-20.txt) §1）：
- 本地真实法规目录 `docs/regulations/`（已 `.gitignore`，共 13 份：10 `.pdf` + 3 `.docx`）经 `export-kb-corpus.mjs` 导出（EXIT=0，stderr 0 B，`manifest.complete=true`），外加 2 份 `memory/confirmed` 笔记；**挂载前已删除 `manifest.json`**（0 切片）。
- 隔离 KB `8a07ca8f-62bc-4ddd-a7f4-26ef657fac29`（`R6 基金真实法规语料库`，`autoOrganize=false`）在只读 `index.sqlite` 核实：**15/15 文档入库、1,052 总切片（1,033 法规 + 19 记忆）**；其中 **14 `indexed`**（含全部 **3/3 `.docx` = 55 切片**：`166-3` 11、`166-8` 11、`中华人民共和国证券投资基金法` 33；以及 9/10 `.pdf`）、**1 `partial`**（`附件4` `.pdf`，32/33 页，41 切片，`status_reason=partial-needs-vision`）。

**`@team:fund-report-audit` 整链 UI 实测（自主检索）**（回执 §3）：
- 隔离环境：`DSH_HOME=/tmp/fa-stage2/dsh-home`、隔离 M2 签名（`isolated-local-only`、`productionTouched=false`、`keyId=10c1b6c0…`、4/4 `digestMatch`/`sourceDigestMatch` 为真）、TLS `https://127.0.0.1:8443`（`zero_llm`、`APP_DEBUG=false`、UFA 2,149 规则、alembic head `c7e3b9a1d402`）；在 R3 显式 override 下使用 `test folder/` 真实季报副本（SHA-256 `2589b6e7…`）从 UI composer 发送 `@team:fund-report-audit ./007213_华安安平定开2026年第1季度报告.docx`（`ask` 档、`deepseek`、`知识库 (1)` 勾选）。
- 根会话 `huaanwork-a34d0d5d54c7dc69-14ace7c7` 第 1 回合（`clientMessageId=9a62f416-5673-4c44-ac32-9e3d3747f8b7`）完成：`turn/end seq=65 reason.kind=completed`（`turn/start → turn/end` 约 **405 s**），`report_id=041a6313-c834-410d-b12a-0421930e79b6`，`task_id=bb9142b9-b386-4c43-a95e-454af1eda154`。
- **调度顺序（诚实披露）**：4/4 成员全部完成，但本次编排为**串行**（`recon → compliance → typo → reviewer`），未像 2026-12-19 波 1a 那样并行派发 `compliance` 与 `typo`。根会话 `bash` ×1 由 UI 批准卡拒绝；`reviewer` 尾部 `bash` ×1 被委派策略拒绝。
- **KB 继承与自主命中**：全部 5 个会话（root + 4 成员）及 3 条 depth-2 lane 均继承 `[kb_list_docs, kb_read_chunk, kb_read_wiki, kb_search]`。共发起 **20 次自主 `kb_search`**（root×2、recon×1、compliance×4、typo×10、reviewer×3，全 `isError=false`）。`session-citations` 第 1 回合记录 **25 条引用**：**25/25 命中 `regulations/` 下 7 份 `.pdf` 法规**（0 `manifest.json`、0 记忆笔记、0 自主 `.docx`），**`RAW_SHA_MATCH=25/25`**、**`EXACT_TUPLE_MATCH=25/25`**（对成员 `tool/result` JSON 解压核对）、全部 `searchMode=fts` / `stale=false` / `sourceUnavailable=false`。按 `session-store.ts:450-484` 去重尾移语义（上限 200 条 / 256 KiB），全部 25 个唯一元组均保留。
- **缺口 1 / 2 复验（`fund-reviewer` `48a7c9b0`）**：自主调用 `get_sections_toc`（50/37/13）与 `get_sections_text`（37 节，`next_offset=null`）；两次 `write_external_issues`（`huaanwork_compliance` `issues_len=3`、`huaanwork_typo` `issues_len=1`）均核实 `scanned_section_ids` 长度/去重 **37/37**（等于 TOC 非空集且等于实读集），返回 `created=3`/`1`、`preserved_stale=0`、`eliminated=0`、`rejected=[]`、`truncated=false`。
- **缺口 4 方案 B 双盲（`fund-typo` `5f07dcba`）**：成员翻页读全 37 节后派 3 条 depth-2 lane（均 `mcp_count=0`，符合方案 B 预期）：A 路 `52f32d38` 完成（1 条 `sec_front_matter`、`high`），B 路 `5a97a642` 首试触发 `NO_ACTION`（仅思考无输出），B 路重试 `281c1df6` 完成（1 条 `sec14`、`medium`）。为防真实报告正文入仓，回执未摘录具体引文。
- **对账诊断（`59df73c3`）**：`get_report_summary` 报告 `007213` / `2026-03-31` / `待复核` / `banned_word`×2 + `data_validator`×1；`get_ufa_summary` 为 `rules_total=356, rules_passed=0, rules_failed=0, rules_skipped=356`（`status_counts={evaluation_failed:1, skipped:355}`）；4 次 `get_evidence_pack` 中 1 次（`UFA-EXTRACT-002`）返回确定性错误 `EVIDENCE_NOT_FOUND`。
- **主 Markdown Artifact**：`f9ce8bf1-5472-417f-92bf-b5ba7dbb3e1d`（`13,305 B`，SHA-256 `a5acdb2a…`），含 8 个服务端绝对 `https://127.0.0.1:8443/audit/041a6313-…` URL（1 根页 + 7 `?issueId=…`），0 个 Markdown 相对链接。先前分析器打印的 `rel_links=1` 为正则误报（命中正文中「无相对 `/audit/` 链接」一句）。

**`.docx` OOXML 检索对照（指令触发，与自主第 1 回合严格区分）**（回执 §4）：
- 只读 `index.sqlite` 核实全部 3/3 `.docx` 均提取出正常中文法规正文（`166-3` 8,121 字符、`166-8` 8,189 字符、`中华人民共和国证券投资基金法` 24,494 字符），FTS5 bigram 短语查询均命中 `.docx`。
- 同一根会话续发 `@fund-compliance` 指令检索回合（未匹配新建会话按钮，第 1 回合 `cmid=9a62f416…` 未受影响；根第 2/3 回合完成，`cmid=f7dbfb0c-b23b-42e4-b279-2fd8aca0ed70`，子会话 `b89b245a-2d90-4280-871a-d519481ecc20`）：执行 5 次 `kb_search`（0 MCP / 0 bash / 0 批准请求），产生 **34 条引用**（9 份法规、`RAW_SHA_MATCH=34/34`、全 `fts` / `stale=0` / `sourceUnavailable=0`），**命中全部 3/3 `.docx`（共 11 切片**：`166-8` ×6、`166-3` ×4、`中华人民共和国证券投资基金法` ×1），另命中 `附件4`（`partial`）4 切片。

**清理与副作用披露**（回执 §2 / §5）：
- 夹具副作用：`reviewer1.allowed_fund_codes` 由 `[]` 追加为 `["007213"]`（未静默回滚）；先前因程序化发送缺少批准弹窗而中止的 `4af60808` / `f02a87bf` 与空会话 `3bf3dff9` 均已排除在指标外。
- 后台进程 `task-285`（uvicorn :8443）与 `task-308`（Electron CDP :9333）已终止且无残留；`audit-postgres` 与 `audit-redis` 已 `docker stop`（`buzz-*` 未动）；`数字员工/backend/.env` mtime 前后一致 `1786961427.0303705`；`~/.huaanwork/` 未改动；`/tmp/fa-stage2/{keys.sh,admin-client.json,env.sh,key.pem}` 已删除。

**仍保留的诚实边界**：R1（仅隔离 M2 签名，非生产签发上架）；R3（真实季报出网属 Owner 显式 override，非合规，生产上架前须复核）；R5（Windows 办公机实测跳过，未验证）；R6 残余（`附件4` 为 `partial-needs-vision` 32/33、第 1 回合自主检索未命中 `.docx`、法规目录仅在本地 `.gitignore`、2026-12-19 未挂载 KB 负例未重跑）；R7（UI 经 Electron CDP 驱动，未重跑原生通知横幅与安装包 smoke）。

**本节不改动 §0–§6 与 §7.0–§7.13 的历史记录。**
