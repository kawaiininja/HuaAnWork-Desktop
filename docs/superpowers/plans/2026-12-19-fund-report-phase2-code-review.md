# 定期报告 Phase 2（`feat/fund-report-phase2`）独立代码评审

> 对已完成实施做独立、只读、基于证据的代码评审。评审对照实施计划、设计规格与 Phase 2 完成判据，把实施方证据视为待核验声明。独立 reviewer 全面审查后，由控制器对全部 Important 的承重源码路径做复核与严重度校准。
>
> 本轮发现编号使用 `P2C-I*` / `P2C-M*`，与同目录 Plan Review 的 `P2-I*` / `P2-N*`、Phase 1b Code Review 的 `P1B-I*` / `P1B-M*` 相互独立。
>
> **最新复核见 §十二（2026-12-19，评审对象为已提交 HEAD `e2736737f4`）：三模型对抗裁决 `Approve with comments`，质检通过；`P2C-I6`、`P2C-I7`、`P2C-M7`、`P2C-M8`、`P2C-M6` 全部关闭，新增 X1（Minor）与 N-1（Nit）均为非阻断后续项。** §一至 §九是对已提交 HEAD `5689698596` 的初评，§十是对当时工作区未提交修复的复核，§十一是对已提交 HEAD `d044565d84` 的复审，均保留原文，后续复核不覆盖历史。§八的合并前置勾选以初评时点为准，当前结论以 §十二为准。

## 抬头与评审对象定版

| 项 | 值 |
| --- | --- |
| 文档仓 / 实现仓 | `/Users/amonmiao/Downloads/cursor/智能办公平台/HuaAnWork-Desktop` |
| 分支 | `feat/fund-report-phase2` |
| Base | `6bbdf341a31e1538eca50b357f02280bacb44ba7`（`master` merge-base） |
| Head | `56896985960e4a8c5454a17db5a76ac665f6c3e9`（`docs: record green full gate for fund audit phase2`） |
| 提交范围 | 11 commits：`933ba6cced` … `5689698596` |
| Diff 规模 | 42 文件，+9929 / −16 |
| 评审日期 | 2026-12-19 |
| 评审方法 | 独立 reviewer 只读审查 + 控制器承重源码复核与严重度校准。本轮未复跑 `corepack yarn check`，未启动 Electron，未执行 M2 签名或真机全链。证据文件中的 headless 全绿记录保持为实施者声明。 |
| 需求依据 | [实施计划（HEAD 提交版，799 行）](./2026-12-13-fund-report-phase2-huaanwork-packages.md)；[设计规格 v2.3](../specs/2026-12-13-fund-report-digital-employee-integration-design.md) §1 D8–D11、§3.3、§4、§5 Phase 2、§6 #5；[计划评审](./2026-12-18-fund-report-phase2-plan-review.md) |
| 实施方证据 | [`docs/evidence/fund-report-phase2.md`](../../evidence/fund-report-phase2.md) |
| 工作树边界 | 评审时仅见既有未提交修改：`docs/superpowers/plans/2026-12-13-fund-report-phase2-huaanwork-packages.md`、`docs/superpowers/plans/2026-12-18-fund-report-phase2-plan-review.md`。代码判定以已提交 HEAD 为准。 |

**路径约定**：除特别说明外，下文代码路径均相对本仓库根目录。
**判定约定**：`CONFIRMED` 表示源码路径可确定成立，不等同于每项都做了真实服务或 Windows 复现。本轮以读码与对照测试断言为主，不把阅读源码写成运行复现。

---

## 一、总判决与三档计数

**Ready to merge：With fixes。当前不建议直接合并。**

| 级别 | 独立 reviewer | 控制器校准后 |
| --- | --- | --- |
| Critical | 0 | **0** |
| Important | 7 | **5**（`P2C-I1`–`P2C-I5`） |
| Minor | 4 | **6**（`P2C-M1`–`P2C-M6`） |

校准动作：独立 reviewer 的第 6 条（reviewer 提示词引用未挂载的 `get_sections_toc`）和第 7 条（Bridge 本地校验不执行 `maxLength` / `maxItems`）降为 Minor，分别记为 `P2C-M1`、`P2C-M2`。其余 Important 经源码复核后维持。

主体实现符合计划方向：核心运行时零改动、单核 Bridge 四包同分发、双凭证、包络解包、正文翻页契约、安装器 Q-2 参考件、KB 导出失败闭合，以及证据对 M2 / 真机缺口的诚实登记，均已落地。计划评审曾阻断的 `P2-I8`（响应包络）与 `P2-I9`（正文翻页）已在代码和 headless 测试中闭环。

合并前仍有五类问题：

1. **Windows 无 Node 回退会跟随 HTTP 重定向**，随后的 3xx 检查看不到原始跳转。
2. **自动化与 KB 出站没有复用 Bridge 的 LAN 策略**，同一把 API Key 可被送到 Bridge 会拒绝的目标。
3. **`.sh` / `.ps1` 读取凭证时不检查 `0600`**，与 Node 路径的权限门不一致。
4. **安装器只在 `--role reviewer` 时写写回 Key**，`rule_admin` / `admin` 没有受支持的双凭证安装路径。
5. **三个文字审校包的提示词要求“只输出”单条问题 JSON**，与多问题回写和完整终审交付冲突。

这些问题不能由现有 headless 测试数量抵消。建议合并前关闭全部 Important；如需延期，必须形成显式 Owner 裁定。M2 签名与真机全链在证据中已标 `BLOCKED` / `PENDING`，属于验收缺口，不记为本次代码 Critical。

---

## 二、已验证的核心强项

1. **硬约束守住。** `git diff --stat master...HEAD -- dsh-plugin-huaanwork/src dsh-plugin-huaanwork/package.json package.json deepseek-harness` 为空。内置 `agent-packages/typo-check/` 未被本分支改动。四份 `agent-packages/fund-*/tools/mcp/server.mjs` 与 `scripts/fund-audit/bridge-core.mjs` 同 SHA-256 `ea535a8c8f21075c046607e337055b6de39a3279d8e162324435f40749b2d215`，单文件 25,419 B，低于 25 KiB。

2. **Bridge 安全内核是实装。** `bridge-core.mjs` 从 `import.meta.url` 推导 profile，校验 slug 与 `agents` 锚点；`fund-reviewer` 优先读 `fund-audit-reviewer.json`，缺失回退 client；POSIX 宽于 `0600` 的配置 fail-closed（`:166`）；`apiBaseUrl` 必须是 HTTPS 纯 origin；默认只放行字面 LAN / `.local`；`allowLanHostname=true` 时自定义 `lookup` 钉死已验证内网 IP 并保留 SNI（`:308-322`）；3xx 拒绝；上传走 `realpath` 包含检查。`fund-audit-bridge.spec.ts` 覆盖公网 IP、普通域名、混合 DNS、重定向与脱敏负例。

3. **`P2-I8` 已在代码闭环。** Bridge `requestIntegration()`、自动化 `getJson()`、KB 导出都只返回解包后的 `result`；`ok:false` 与非 2xx 带 `code` 失败。健康脚本在 `{"ok":true,"result":{"llm_mode":"zero_llm",...}}` 包络下退出 0 的测试，能钉死“不解包就会把 `llm_mode` 读成 `undefined` 并误报”。

4. **`P2-I9` 已在契约层闭环。** `get_sections_text` 接受 `section_ids` / `offset` 并返回 `next_offset`；空数组 `section_ids` 本地 `-32602` / `INVALID_PARAMS` 拒绝（`fund-audit-bridge.spec.ts:1319-1388`）。三个读正文的 persona 写入了 `next_offset === null` 硬约束。真实多页报告和“只读第一页就回写”的数据丢失负例仍是真机 `BLOCKED`，证据未把 headless 断言写成该项 PASS。

5. **安装器与 KB 导出主路径闭合。** 目标 profile 不存在时退出非零且不创建目录；POSIX 配置按 `0600` 落盘；只写 `{profileDir}/fund-audit-automations.reference.json`，不碰宿主 `automations.json`。KB 导出按已解包页面的 `next_cursor` 翻页（`export-kb-corpus.mjs:375-395`），落盘文件名逐字用服务端 `name`，写后重算 SHA-256，遇到 `MEMORY_ITEM_TOO_LARGE` / `RESPONSE_TOO_LARGE` 保留已写文件、`complete:false` 并引用 `P1B-M13`。

6. **证据口径诚实。** `docs/evidence/fund-report-phase2.md` 把 M2 离线签名、真机合成报告全链、KB 挂载、Windows ACL / `.ps1`、GUI 注册与 `trigger=schedule` 分别标为 `BLOCKED` / `PENDING`，没有把 Vitest 写成 M2 或真机通过。`fund-audit-e2e.spec.ts` 也声明两执行者 fixture 只验证动态专家团引擎，不代表四包真实编排。

---

## 三、Important 发现（5 项）

### P2C-I1 · PowerShell 自动化跟随 HTTP 重定向，3xx 检查落在最终响应上

- **判定**：CONFIRMED。控制器复核两份 `.ps1` 的请求参数与状态检查顺序。本轮未在 Windows / `pwsh` 上实跑。
- **位置**：
  - `dsh-plugin-huaanwork/scripts/fund-audit/fund-audit-health-check.ps1:53-70`
  - `dsh-plugin-huaanwork/scripts/fund-audit/fund-audit-daily-brief.ps1:78-95`
- **规格 / 计划**：计划全局约束要求任何 `300–399` 响应拒绝。Node `getJson` 在收到 3xx 后销毁响应并失败（`fund-audit-script-common.mjs:239-243`）。`.sh` 的 `curl` 未加 `-L`，随后检查 3xx。
- **机制**：两份 `.ps1` 调用 `Invoke-WebRequest` 时只设置了 `TimeoutSec`、`SkipHttpErrorCheck` 和可选 `SkipCertificateCheck`，没有 `-MaximumRedirection 0`。PowerShell 7 默认最多跟随 5 次重定向。脚本在请求返回后才检查 `$status -ge 300 -and $status -lt 400`；若跳转已被跟随，这里看到的是最终状态，通常已是 2xx。
- **为何重要**：这是 Windows 无 Node 回退路径。跟随重定向时，`Authorization: Bearer …` 可能被带到跳转目标。同一集成链路的 Node 与 bash 路径会拒绝 3xx，PowerShell 路径不会。
- **修复方向**：请求参数增加 `-MaximumRedirection 0`；在解析 body 前把 3xx 当失败。若环境有 `pwsh`，补一条 mock 302 子进程测试，断言退出码 1 且未请求跳转目标。
- **必须补测**：302 / 301 不被跟随；`Authorization` 不出现在第二跳。

### P2C-I2 · 自动化与 KB HTTP 客户端保存了 `allowLanHostname`，出站却不执行 LAN / DNS 策略

- **判定**：CONFIRMED。控制器复核配置解析、`https.request` 与安装器 URL 校验。
- **位置**：
  - `dsh-plugin-huaanwork/scripts/fund-audit/fund-audit-script-common.mjs:148-150`、`:209-237`、`:282-298`
  - `dsh-plugin-huaanwork/scripts/fund-audit/export-kb-corpus.mjs:173-185`、`:375`
  - `dsh-plugin-huaanwork/scripts/fund-audit/init-fund-audit-client.mjs:146-158`
  - `.sh` / `.ps1` 的 `curl` / `Invoke-WebRequest` 调用
- **规格 / 计划**：规格 D8 把自定义 `lookup` 钉死写在 Bridge 上。计划全局约束（HEAD 提交版 `:25`）把“默认只放行字面回环 / RFC1918 / 链路本地 / IPv6 ULA 与 `.local`；普通域名默认拒绝”写成 Phase 2 全局规则。配置 Schema 含 `allowLanHostname`。Task 4 正文没有单独写出自动化必须复用 `pinnedLookup`。
- **机制**：Node 自动化与 KB 导出解析并返回 `allowLanHostname`，随后 `https.request(url)` 走系统解析。`.sh` / `.ps1` 同样直连配置中的 `apiBaseUrl`。安装器只校验 HTTPS、无 userinfo、纯 origin，接受 `https://8.8.8.8` 或 `https://fund.internal`。Bridge 对这两类目标会 `UNTRUSTED_TARGET`。
- **校准说明**：本条维持 Important，因为同一把 `apiKey` 会被巡检、日报和 KB 导出送出，且配置字段已经声明了 LAN 开关却未消费。它不是 Bridge 安全内核失效。Task 4 未要求 curl / PowerShell 实现与 Node 完全相同的 DNS 钉死；最低修复是安装时与 `getJson` 对字面公网 IP、默认普通域名 fail-closed。完整 `lookup` 钉死可作为同一修复波的加强项。
- **为何重要**：Bridge 拒绝的目标，小时巡检、每日简报和 KB 导出仍可能把 Bearer Key 发出去。操作者手填或事后改配置即可触发。
- **修复方向**：`getJson` 与安装器复用 Bridge 的默认 LAN 判定；`allowLanHostname=true` 时至少拒绝解析结果中的公网地址。无 Node 脚本至少拒绝字面公网 IP 与非 `.local` 普通域名。补负例：`https://8.8.8.8` 与默认 `https://fund.internal` 在自动化 / 导出路径失败且不发请求。

### P2C-I3 · `.sh` 与 `.ps1` 读取凭证时不检查 POSIX `0600`

- **判定**：CONFIRMED。
- **位置**：
  - `dsh-plugin-huaanwork/scripts/fund-audit/fund-audit-health-check.sh:162-171`
  - `dsh-plugin-huaanwork/scripts/fund-audit/fund-audit-daily-brief.sh:251-260`
  - `dsh-plugin-huaanwork/scripts/fund-audit/fund-audit-health-check.ps1:41-49`
  - `dsh-plugin-huaanwork/scripts/fund-audit/fund-audit-daily-brief.ps1:66-74`
- **对照已实现路径**：
  - Bridge：`bridge-core.mjs:166`
  - Node 自动化：`fund-audit-script-common.mjs:165`
  - KB 导出：`export-kb-corpus.mjs:131`
- **规格 / 计划**：凭证文件 POSIX `0600` / Windows 当前用户 ACL。Node 路径在读 Key 前拒绝 `(mode & 077) != 0`。
- **机制**：无 Node 脚本只检查配置文件存在且能解析出 `apiBaseUrl` / `apiKey`，然后读取 Key。权限过宽的 `fund-audit-client.json` 会被 `node …/fund-audit-health-check.mjs` 拒绝，却能被 `bash …/fund-audit-health-check.sh` 继续使用。
- **为何重要**：双凭证 / `0600` 是本机残余风险控制的一部分。回退脚本把这道门拆掉后，同一 profile 上 Node 与 bash 的失败闭合行为不一致。
- **修复方向**：POSIX 上在读 Key 前要求 group/other 位为 0；Windows 继续由安装器 ACL 负责，并在脚本注释中写明运行时不重查 mode bits。补一条 `chmod 0644` 后 bash 健康检查退出非零的测试。

### P2C-I4 · 安装器只在 `--role reviewer` 时写入 `fund-audit-reviewer.json`

- **判定**：CONFIRMED。
- **位置**：
  - `dsh-plugin-huaanwork/scripts/fund-audit/init-fund-audit-client.mjs:416-419`、`:439-444`
  - `dsh-plugin-huaanwork/tests/huaanwork-host/fund-audit-installer.spec.ts:380-391`
- **规格 / 计划**：规格 §4.1 写明「`reviewer` 及以上本机实行只读 Key 与写回 Key 分离落盘」。计划全局约束（HEAD 提交版 `:26`）写明「只有 reviewer+ 本机可写后者」。Task 4 Step 1 的验收句只点了 auditor 无 reviewer 文件、reviewer 两文件分离，没有把 `rule_admin` / `admin` 写进同一断言。
- **机制**：`FUND_AUDIT_REVIEWER_API_KEY` 仅在 `options.role === 'reviewer'` 时被采纳。`--role rule_admin` 或 `--role admin` 即使传入写回 Key，也只写 `fund-audit-client.json`。测试把“非 reviewer 角色永不写 reviewer 文件”锁成预期行为。
- **为何重要**：`rule_admin` / `admin` 的层级高于 `reviewer`，同一台机器可以跑 `fund-reviewer` 回写。没有受支持的安装路径时，操作者只能把写回 Key 放进 client 文件，或手工复制 reviewer 文件。前者会拆掉 auditor / reviewer 分文件隔离。
- **修复方向**：`reviewer`、`rule_admin`、`admin` 在提供 `FUND_AUDIT_REVIEWER_API_KEY` 时都写 `fund-audit-reviewer.json`；`auditor` / `fund_accountant` 继续只写 client 文件。改掉 installer 测试中“非 reviewer 角色永不写 reviewer 文件”的断言，改为按角色分层。

### P2C-I5 · compliance / typo / reviewer 提示词要求“只输出”单条问题 JSON

- **判定**：CONFIRMED。同时记为计划缺陷：HEAD 提交版计划 `:455-471` 要求三份文字问题提示词包含这段单对象契约，实现按计划原文落地。
- **位置**：
  - `dsh-plugin-huaanwork/agent-packages/fund-compliance/persona.md:19-32`
  - `dsh-plugin-huaanwork/agent-packages/fund-typo/persona.md:20-33`
  - `dsh-plugin-huaanwork/agent-packages/fund-reviewer/persona.md:26-39`
  - 对应三份 `skill/SKILL.md` 的输出契约段
  - `dsh-plugin-huaanwork/tests/huaanwork-host/fund-audit-packages.spec.ts:254-259`（断言提示词包含该单对象契约）
- **机制**：提示词写「只输出 JSON」，并给出单个问题对象。真实报告会有多条问题。`fund-reviewer` 还要交付完整终审、`created/updated/reopened/preserved_handled/eliminated` 与 `rejected[]`，以及 403 降级原句。`write_external_issues` 的载荷根是 `issues[]`。
- **为何重要**：严格遵守提示词的模型无法合法返回问题列表或完整终审。专家团 reviewer 的 `outputInstructions` 要求绝对深链和 403 仍交付完整终审，与“只输出单条问题对象”互相冲突。真机 Step 3 一旦开跑，这条会直接表现为交付物形态错误。
- **修复方向**：保留单条字段契约，把根对象改成 `issues[]`，reviewer 再包一层终审 / 回执 / 降级字段。同步改计划原文和 `fund-audit-packages.spec.ts` 的字符串断言。此项需要计划与实现一起改，不能只改测试。

---

## 四、Minor 发现（6 项）

### P2C-M1 · `fund-reviewer` 提示词引用了未挂载的 `get_sections_toc`

- **判定**：CONFIRMED。独立 reviewer 原列为 Important；控制器降为 Minor。
- **位置**：
  - `dsh-plugin-huaanwork/agent-packages/fund-reviewer/persona.md:16`
  - `dsh-plugin-huaanwork/agent-packages/fund-reviewer/skill/SKILL.md:17`
  - `dsh-plugin-huaanwork/tests/huaanwork-host/fund-audit-packages.spec.ts:245-251`（要求三份 skill 都含 `get_sections_toc`）
- **机制**：reviewer 工具集是 `get_report_summary`、`get_sections_text`、`query_audit_issues`、`get_ufa_summary`、`write_external_issues`。计划要求把共用翻页段逐字写入三个读正文的 persona，该段含 `get_sections_toc.truncated`。reviewer 仍可用 `get_sections_text` 按 `next_offset` 翻页；`scanned_section_ids` 的完整性前置也不依赖 TOC 工具。
- **为何降级**：这是提示词与最小权限工具集不一致。模型若尝试调用 TOC 会失败，但抽检正文的主路径仍在。它不构成与 `P2C-I5` 同级的交付契约破裂。
- **修复方向**：从 reviewer 提示词删掉 TOC 句，或把 `get_sections_toc` 加入 reviewer 工具集。测试不要在 reviewer skill 上强制 `get_sections_toc`，除非该工具已挂载。

### P2C-M2 · Bridge 本地校验不执行 schema 已声明的 `maxLength` / `maxItems`

- **判定**：CONFIRMED。独立 reviewer 原列为 Important；控制器降为 Minor。
- **位置**：
  - `dsh-plugin-huaanwork/scripts/fund-audit/bridge-core.mjs:346-357`（`ok()`）
  - `dsh-plugin-huaanwork/tests/huaanwork-host/fund-audit-bridge.spec.ts:1526-1545`
- **机制**：`ok()` 检查类型、`enum`、数值上下界、`minLength`（且要求 trim 非空）、`minItems`、`required`、`anyOf`、`additionalProperties: false`。schema 里已声明的 `maxLength`、`maxItems` 没有进入校验。测试只断言 schema 对象含这些关键字。
- **为何降级**：服务端仍是字段上限的权威校验点。本地门比展示给模型的 schema 更松，超长 `quote` 或 501 条 `issues` 会先打到服务端。这是纵深缺口和测试空洞，不是已证实的数据丢失或凭证泄漏。
- **修复方向**：在 `ok()` 中执行 `maxLength` / `maxItems`；补 `tools/call` 用例，发送 501 条 issues 或 5001 字 `quote`，期望本地 `-32602` 且传输层零调用。

### P2C-M3 · `.sh` 在完整包络上刮业务字段

- **判定**：CONFIRMED。
- **位置**：
  - `dsh-plugin-huaanwork/scripts/fund-audit/fund-audit-health-check.sh:197-214`
  - `dsh-plugin-huaanwork/scripts/fund-audit/fund-audit-daily-brief.sh:286-300`
- **机制**：脚本在确认 `"ok": true` 后，用 awk 从完整 body 取 `llm_mode`、`ufa_rules_count`、简报字段。当前这些字段名在包络外层不出现，所以现网形态下能工作。`P2-I8` 要求先解包再读 `result`。
- **修复方向**：先抽出 `result` 对象，再读健康 / 简报字段。

### P2C-M4 · `.sh` 不要求纯 origin `apiBaseUrl`

- **判定**：CONFIRMED。
- **位置**：`dsh-plugin-huaanwork/scripts/fund-audit/fund-audit-health-check.sh:172-175`；`fund-audit-daily-brief.sh:261-264` 同形。
- **机制**：只检查 `https://` 前缀。Node `loadAutomationConfig` 拒绝带路径的 `apiBaseUrl`。手改配置后，无 Node 路径可能拼出重复的 `/api/v1/integration`。
- **修复方向**：与 Node 路径对齐，拒绝 pathname 非 `/`、带 query / hash 的 URL。

### P2C-M5 · PowerShell 测试只做源码字符串检查

- **判定**：CONFIRMED。
- **位置**：`dsh-plugin-huaanwork/tests/huaanwork-host/fund-audit-automations.spec.ts:778-790`
- **机制**：`.ps1` 覆盖检查 `$PSScriptRoot`、`Invoke-WebRequest`、`TimeoutSec = 20` 等文本。重定向、包络解包、`scanner_configured` 语义都未执行。这与证据中 Windows `BLOCKED` 一致，也解释了 `P2C-I1` 为什么没有被本机门禁抓住。
- **修复方向**：有 `pwsh` 的环境跑健康 / 简报子进程；至少静态断言源码含 `-MaximumRedirection 0`。无 `pwsh` 时继续标 Windows `BLOCKED`，不要把字符串检查写成行为通过。

### P2C-M6 · HEAD 上的计划 / 计划评审文档落后于已提交代码

- **判定**：CONFIRMED。
- **位置**：
  - HEAD `docs/superpowers/plans/2026-12-13-fund-report-phase2-huaanwork-packages.md`（799 行）：Task 4 仍写安装器输出 `{profileDir}/fund-audit-automations.json`（提交版 `:448`、`:521`）
  - HEAD `docs/superpowers/plans/2026-12-18-fund-report-phase2-plan-review.md`：判定仍为 `Request changes`，`P2-I8` / `P2-I9` 仍标尚未修订
- **机制**：实现已按后续 Q-2 裁定改写 `fund-audit-automations.reference.json`，并在代码中闭环包络与翻页。工作区未提交的计划修订更接近现状，但不属于本次代码判定范围。
- **修复方向**：将计划 / 计划评审的文档更新单独提交，使 HEAD 文档与已关闭的 `P2-I8` / `P2-I9` 和 Q-2 参考件一致。不要把未提交工作区文档当成已入库结论。

---

## 五、计划偏差

| 项 | 提交版计划 | HEAD 实现 | 裁定 |
| --- | --- | --- | --- |
| 自动化落盘文件 | Task 4 写 `{profileDir}/fund-audit-automations.json` | 写 `fund-audit-automations.reference.json`，不碰宿主 `automations.json` | 相对提交版计划是偏离；相对 Q-2 裁定与证据文档是正确实现 |
| `P2-I8` / `P2-I9` | 提交版计划评审仍标未修订 | Bridge、`getJson`、KB 导出、persona 与 headless 测试已闭环 | 代码已关闭计划评审阻断项；真机多页与数据丢失负例仍 `BLOCKED` |
| 单条问题 JSON 契约 | 计划要求三份提示词包含该单对象 | 按计划原文写入 | 实现服从计划；产品契约问题见 `P2C-I5` |
| 共用翻页段含 `get_sections_toc` | 要求逐字写入三个 persona | reviewer 也写入了该段 | 实现服从计划；提示词不一致见 `P2C-M1` |
| `localhost` 默认拒绝 | 计划判定表将 `localhost` 标为 false | Bridge 测试覆盖该收紧 | 有意收紧，已有断言 |

---

## 六、独立 reviewer 与控制器校准对照

| 独立 reviewer 条目 | 原级别 | 校准后 | 说明 |
| --- | --- | --- | --- |
| PowerShell 跟随重定向 | Important | Important `P2C-I1` | 源码确认未设 `-MaximumRedirection 0`；3xx 检查在请求返回之后 |
| 自动化 / KB 跳过 LAN 策略 | Important | Important `P2C-I2` | 事实成立。规格 D8 的钉死条款主要写在 Bridge；计划全局约束更宽。最低修复是 fail-closed，完整 DNS 钉死为加强项 |
| `.sh` / `.ps1` 不查 `0600` | Important | Important `P2C-I3` | Node 三处有检查，四处无 Node 脚本没有 |
| 仅 `--role reviewer` 写 reviewer 文件 | Important | Important `P2C-I4` | 规格与全局约束写 reviewer+；Task 4 验收句只点了 reviewer |
| 单条问题 JSON 输出契约 | Important | Important `P2C-I5` | 实现按计划原文落地；仍是产品契约缺陷 |
| reviewer 引用 `get_sections_toc` | Important | Minor `P2C-M1` | 主路径仍可通过 `get_sections_text` 翻页 |
| `ok()` 不执行 `maxLength` / `maxItems` | Important | Minor `P2C-M2` | 服务端仍校验；本地门与 schema 展示不一致 |
| `.sh` 整包刮字段 | Minor | Minor `P2C-M3` | 维持 |
| `.sh` 不要求纯 origin | Minor | Minor `P2C-M4` | 维持 |
| `.ps1` 仅字符串测试 | Minor | Minor `P2C-M5` | 维持 |
| HEAD 计划文档滞后 | Minor | Minor `P2C-M6` | 维持。工作区未提交修订不纳入代码判定 |

独立 reviewer 未报 Critical。控制器复核后同意：当前没有必须立刻停工的数据丢失、凭证回显或核心运行时改动。

---

## 七、验收缺口（不记为代码缺陷）

下列项目在证据中已如实登记，本评审不把它们改写成实现失败，也不把 headless PASS 升级为这些项的 PASS：

- M2 离线签名、审批、隔离 profile 安装：`BLOCKED`
- 真机合成报告全链、quote 回写回执、ask / smart 档位、403 降级：`BLOCKED`
- 正文多页真机翻页与“只读第一页就回写”数据丢失负例：`BLOCKED`
- 操作者 GUI 注册自动化、`trigger=schedule`、50 条运行窗口：`BLOCKED` / `PENDING`
- KB 语料挂载与 `kb_search` 命中：`PENDING`
- Windows ACL、`.ps1` 真跑、Windows 实机、第二台机器、系统通知权限：未验证

`P2C-I1` 与 `P2C-M5` 与 Windows 未验证重叠：代码缺陷本身已能从源码判定，不依赖 Windows 实跑才成立。

---

## 八、合并前置

关闭下列各项之前，不建议合并：

- [ ] `P2C-I1` PowerShell 禁止跟随重定向，并补 3xx 负例或静态断言
- [ ] `P2C-I2` 自动化 / KB / 安装器对非 LAN 目标 fail-closed
- [ ] `P2C-I3` 无 Node 脚本在 POSIX 上执行 `0600` 检查
- [ ] `P2C-I4` `reviewer` / `rule_admin` / `admin` 可安装分离的写回 Key
- [ ] `P2C-I5` 三份文字审校提示词改为多问题 / 终审 envelope，并同步计划与测试

Minor 可在同一修复波顺手处理，或登记为后续项。`P2C-M6` 应在合并前让 HEAD 文档与代码一致。

修完 Important 之后，Phase 2 完成仍取决于证据清单中的 M2 签名与隔离 profile 真机全链。当前 headless 全绿不能单独作为 Phase 2 完成证明。

---

## 九、本轮处置

- 审查阶段未修改产品代码、测试、规格、计划或验收证据。
- 经本次要求，仅新增本 code review 文档。
- 未创建 git commit。
- 工作区原有的两份未提交计划文档保持未纳入本文件的代码判定。

---

## 十、修复波复核（2026-12-19，工作区未提交）

- **对象**：相对初评 HEAD `5689698596` 的工作区修复。修复未提交。本复核只读对照源码与定向测试，没有再改产品代码。
- **范围**：`dsh-plugin-huaanwork/scripts/fund-audit/`、四包 `persona.md` / `skill/SKILL.md` / `tools/mcp/server.mjs`，以及 `fund-audit-{bridge,installer,packages,automations,team}.spec.ts`。计划与计划评审的既有未提交修改仍在工作区，其中实施计划已把单对象输出契约改成多问题 / 终审 envelope。
- **门禁**：`node --experimental-strip-types dsh-plugin-huaanwork/scripts/build-fund-audit-packages.mjs --check` 退出码 0。四份 `server.mjs` 与 `bridge-core.mjs` 同 SHA-256 `7988aca6736541cf567312325455101afa025e2904a24ecc35ff519ff0766f86`，25,469 B，仍低于 25,600 B。
- **测试**：`corepack yarn workspace dsh-plugin-huaanwork vitest run` 上述 5 个规格，**5 files passed；213 passed / 1 skipped（214）**。跳过的是 `fund-audit-automations.spec.ts` 里 `it.runIf(HAS_PWSH)` 的 PowerShell 行为用例。本机没有 `pwsh`，该用例未执行。

### 10.1 逐条关闭

| 编号 | 复核 | 证据 |
| --- | --- | --- |
| `P2C-I1` | **关闭（源码 + 静态断言；pwsh 行为未在本机实跑）** | 两份 `.ps1` 设置 `MaximumRedirection = 0`，并在解析 body 前检查 3xx；异常路径把重定向状态和消息里的 redirection 当成拒绝跟随。`fund-audit-automations.spec.ts` 断言该参数出现，且 3xx 检查位于 `GetByteCount` / `ConvertFrom-Json` 之前。bash 路径另有实跑：302 只打到 `/api/v1/integration/health`，退出码 1。 |
| `P2C-I2` | **关闭（最低修复已落地；钉死程度见 §10.2）** | `fund-audit-script-common.mjs` 的 `assertAllowedTargetUrl()` 拒绝字面公网 IP 与默认普通域名；`allowLanHostname=true` 时 `pinnedLookup` 要求全部答案为内网并钉死首地址。`getJson()` 把该 `lookup` 传给 `https.request`。安装器在写文件前调用同一判定，公网字面 IP 即使带 `--allow-lan-hostname` 也不落盘。KB 导出在读配置时调用 `assertAllowedTargetUrl()`。定向测试覆盖 `8.8.8.8`、`::ffff:8.8.8.8`、`fund.internal`、混合 DNS，以及钉死后的成功请求。 |
| `P2C-I3` | **关闭（macOS bash 已实跑）** | `.sh` 在读 Key 前用 `ls -Lld` 要求 group/other 六位为 `------`。`.ps1` 在非 Windows 上用 `GetUnixFileMode` 检查 `(mode & 0x3F) == 0`，Windows 仍交给安装器 ACL，并在注释中写明。`chmod 0644` 后两份 bash 脚本退出码 1、stderr 含 `0600`、mock 请求数为 0。 |
| `P2C-I4` | **关闭** | `init-fund-audit-client.mjs` 以 `roleInfo.level >= 2` 决定是否采纳 `FUND_AUDIT_REVIEWER_API_KEY`。`reviewer` / `rule_admin` / `admin` 写入分离的 `0600` reviewer 文件；`auditor` / `fund_accountant` 即使传入写回 Key 也不写该文件。安装器测试按这三个角色断言两份 Key 不同且互不回显。 |
| `P2C-I5` | **关闭** | `fund-compliance` / `fund-typo` 的 persona 与 skill 改为 `issues[]` envelope，含 `scanned_section_ids`、`toc_truncated`、`notes`，零发现为 `"issues": []`。`fund-reviewer` 改为终审 envelope，含 `summary`、`issues[]`、`writeback.results` 的回执字段，并在专家团 `kind=review` 时另起最后一行输出 `[VERDICT: PASS]` 或 `[VERDICT: REVISE]`。包测试改为断言这些字面量。工作区实施计划 `:455` 起已改成同一契约。 |
| `P2C-M1` | **关闭** | reviewer persona / skill 不再出现 `get_sections_toc`，改为上游 `toc_truncated === true`。compliance / typo 仍保留目录工具说明。测试分别断言 reviewer 不含该工具名、另两包仍含。 |
| `P2C-M2` | **关闭** | `bridge-core.mjs` 的 `ok()` 对字符串比较 `maxLength`（按码点），对数组比较 `maxItems`。`write_external_issues` 的 501 条 issues、501 个 `scanned_section_ids`、5001 字 `quote`、129 字 `agent_run_ref` 均为本地 `-32602`，传输调用次数为 0；上限边界值放行且只调用 1 次。 |
| `P2C-M3` | **关闭（bash 已实跑）** | `.sh` 用 `json_top_field` 只取顶层 `result`，再从该对象读 `llm_mode` 等字段。外层伪造 `llm_mode:"zero_llm"`、内层 `result.llm_mode:"standard"` 的用例退出码 1，并报「服务端未处于零 LLM 模式」。缺 `result` 的包络按无效包络失败。 |
| `P2C-M4` | **关闭（bash 已实跑）** | `.sh` 拒绝带路径、query、hash 和 userinfo 的 `apiBaseUrl`。对应负例在发请求前退出码 1。 |
| `P2C-M5` | **关闭到评审所要求的程度** | `.ps1` 仍有源码断言，但断言已覆盖 `MaximumRedirection = 0`、纯 origin、`Test-LanAddress`、`GetHostAddresses` 与 3xx 检查顺序。另有 `runIf(HAS_PWSH)` 的 302 / 健康包络行为测试。本机无 `pwsh`，该测试跳过，不把字符串检查写成 Windows 行为通过。 |
| `P2C-M6` | **未关闭** | 工作区实施计划已含 `.reference.json`、包络解包和多问题输出契约，但该文件与计划评审都还没提交。计划评审文首仍写 `Request changes`，并称 `P2-I8` / `P2-I9` 尚未修订；后文 §15 才记录修订落盘且「待独立对抗复评」。已提交 HEAD 的文档状态与初评一致。 |

### 10.2 关闭后仍保留的残余

这些不重新打开已关闭条目，也不构成新的 Important。

1. **无 Node 路径没有做到与 Bridge 相同的同次 DNS 钉死。** `.sh` 对 `.local` 和 `allowLanHostname=true` 的普通域名只做名字放行，随后 `curl` 按系统解析建连。`.ps1` 先用 `GetHostAddresses` 要求全部地址为内网，但 `Invoke-WebRequest` 仍按主机名再解析一次。Node `getJson()` 已把校验过的地址钉进同一次 `lookup`。
2. **`.sh` 的 IPv6 ULA 判定要求首个 hextet 写成 4 位。** `fd00::1` 会放行；`fd0::1` 这类省略前导零的写法会判失败。Node `BlockList` 接受后者。安装器与 bash 负例覆盖的是 `fd00::1`。
3. **PowerShell 行为测试依赖本机 `pwsh`。** 本次 1 条跳过即该用例。Windows ACL、`.ps1` 真跑、真机全链与 M2 签名仍按证据文件保持 `BLOCKED` / 未验证。

### 10.3 复核后的合并口径

代码侧五条 Important 与 `P2C-M1`–`P2C-M5` 可以视为已在工作区修复。修复还没有提交，所以当前分支 HEAD 仍是初评时的 `5689698596`。

Phase 2 完成判据没有因此变成 PASS。M2 签名、隔离 profile 真机全链、GUI 注册与 KB 挂载仍是证据里的 `BLOCKED` / `PENDING`。`P2C-M6` 要等计划与计划评审入库，并且计划评审文首与后文的放行口径对齐之后才算关闭。

本复核未创建 git commit。

---

## 十一、最终 HEAD 独立复审（2026-12-19）

### 11.1 评审对象与总判决

| 项 | 值 |
| --- | --- |
| 分支 | `feat/fund-report-phase2` |
| Base | `6bbdf341a31e1538eca50b357f02280bacb44ba7`（`master` merge-base） |
| Head | `d044565d848871e0da17815b8bf5cb8fb681d360`（`fix: close fund audit phase2 code review findings`） |
| 范围 | 12 commits，45 文件，+11,946 / −107；审查完整 `BASE..HEAD`，不是只审最后一个提交 |
| 方法 | 独立 reviewer 只读审查、实际测试与本地探针，控制器再核对全部新增 Important 的承重源码。评审过程未修改仓库、未提交、未安装依赖；测试结束后工作树干净。本节是评审完成后应要求补录的文档变更，不改变上述评审对象 |

**代码侧：`Request changes`。本轮新增 0 Critical / 2 Important / 2 Minor，不建议合并当前 HEAD。** 主体实现、核心隔离和大部分上一轮修复仍成立，但 `P2C-I6` 的 Shell 目标规范化绕过与 `P2C-I7` 的角色降级旧 Key 残留均已由探针复现，不能由现有测试全绿抵消。

**Phase 2 验收仍为 `BLOCKED` / `PENDING`，未完成。** 代码侧合并裁定与 Phase 2 完成判据继续分开，不能把本轮任何 headless PASS 写成 M2、真机、GUI、KB 或 Windows 验收通过。

### 11.2 新增 Important（2 项）

#### P2C-I6 · Shell 回退的 IPv4 校验与 curl 实际目标不一致，可绕过公网 IP 拒绝

- **判定**：CONFIRMED（源码复核 + macOS 本机零外网探针）。
- **位置**：
  - `dsh-plugin-huaanwork/scripts/fund-audit/fund-audit-health-check.sh:121-135`、`:204-216`、`:364-369`
  - `dsh-plugin-huaanwork/scripts/fund-audit/fund-audit-daily-brief.sh:121-135`、`:204-217`、`:475-480`
- **失败场景**：配置手改为 `https://010.0.0.1`，保持默认 `allowLanHostname:false`。Shell/awk 把 `010` 按十进制 10 解释为 RFC1918 地址并放行；本机 curl 却把同一主机规范化为公网地址 `8.0.0.1`。Node 路径经 WHATWG URL 规范化后判为非 LAN，不受此特定问题影响。
- **实际复现**：以仅监听回环地址的本地 HTTP 代理运行当前健康脚本，探针得到 `status=1`、`connectTarget="8.0.0.1:443"`、`stderr="基金规则引擎巡检异常：无法连接基金审核服务"`。状态 1 来自代理主动断开后的连接失败，不是安全策略拒绝；脚本已经尝试连接公网目标。探针未使用真实 Key，也未向外部地址发请求。
- **影响**：违反“公网字面 IP 在发请求前 fail-closed”的要求。curl 参数包含 `Authorization: Bearer …`；若错误目标具备受信任证书，或同时开启自签 TLS，凭据可能被交给公网服务。同类不一致还包括 `0127.0.0.1 → 87.0.0.1`、`1.1.1 → 1.1.0.1` 和单整数 `134744072 → 8.8.8.8`。
- **修复与必须补测**：不要用与 curl 不同的自定义十进制解释直接放行原始 authority。至少拒绝前导零、非四段数字、单整数、十六进制及其他数值型主机写法；两份 `.sh` 同步修复，并为上述形式补零触网回归测试。该发现是 `P2C-I2` 在 Shell 回退路径上的新变体，Node/KB 已落地的修复不因本条失效。

#### P2C-I7 · `--force` 角色降级会静默保留并继续优先使用旧写回 Key

- **判定**：CONFIRMED（源码复核 + 临时 profile 探针）。
- **位置**：
  - `dsh-plugin-huaanwork/scripts/fund-audit/init-fund-audit-client.mjs:447-458`、`:460-474`、`:506-509`、`:554-558`
  - `dsh-plugin-huaanwork/scripts/fund-audit/bridge-core.mjs:180-183`
- **失败场景**：先以 `reviewer` 安装 client Key 和 reviewer 写回 Key，再以 `auditor --force` 重装且只提供新的只读 client Key。低权限角色的 `configTargets` 不含 reviewer 文件，因此旧文件既不进入覆盖校验，也没有“旧 reviewer 文件仍存在”的警告；`fund-reviewer` 下一次启动仍按 Bridge 顺序优先读取它。
- **实际复现**：两次安装均退出 0；第二次安装后 `reviewerFileRemains=true`、`selectedCredential="stale-write-back"`、`secondWarnsAboutStaleReviewer=false`。临时目录已清理，未使用真实凭据。
- **影响**：本机角色已显示为 auditor，但只要旧 reviewer Key 尚未在服务端吊销，profile 仍保留实际回写能力，破坏最小权限预期。这不依赖服务端 RBAC 失效，也不表示 `--role` 本身能改变服务端 scope。
- **修复与必须补测**：低权限角色检测到既有 reviewer 文件时，在写任何文件前 fail-closed 并要求操作者显式移除，或提供单独的显式删除流程；不建议无提示自动删除。补 `reviewer` / `rule_admin` / `admin` 转为 `auditor` / `fund_accountant` 的转换测试。原 `P2C-I4` 的 reviewer+ 双 Key 安装能力已关闭，本条跟踪其未覆盖的降级残留。

### 11.3 新增 Minor（2 项）

#### P2C-M7 · PowerShell 行为用例声称覆盖健康包络，实际只执行 302 分支

- **判定**：CONFIRMED。
- **位置**：`dsh-plugin-huaanwork/tests/huaanwork-host/fund-audit-automations.spec.ts:927-949`；对照 §10.1 的 `P2C-M5` 关闭声明（`:292`）。
- **机制与影响**：用例名为“rejects 302 … and passes healthy envelopes”，但 handler 对 `/health` 永远返回 302，健康响应分支不可达；`runPwsh` 只调用一次并断言退出 1。即使环境安装了 `pwsh`，健康响应解析、字段判断、正常退出 0 和每日简报行为仍无该用例保护。建议拆成独立的 302、健康成功和每日简报到子进程用例。本机没有 `pwsh`，本轮仍只能记为跳过。

#### P2C-M8 · 最终修复提交后的证据和评审状态未刷新

- **判定**：CONFIRMED；本节补录后**本文入口已刷新，当前剩余项仅为 evidence 追加最终 HEAD 记录**。
- **位置**：`docs/evidence/fund-report-phase2.md:38-44`；补录前的本文文首（已由本节更新）；历史 §10.3 `:305`（按约定保留原文）。
- **机制与影响**：证据仍记录旧 SHA `ea535a8c…`、25,419 B 和 192 个定向测试；当前 HEAD 实际为 `7988aca6…`、25,469 B，六个定向规格为 214 passed / 1 skipped。补录前的本文文首曾把 §十作为最新复核；历史 §10.3 按当时状态记载“修复未提交”“HEAD 仍是 `5689698596`”“`P2C-M6` 未关闭”。当前评审对象 HEAD 已是 `d044565d84`，相关计划文档也已入库，但计划评审自身的状态对齐仍按 §11.4 的 `P2C-M6` 行单独跟踪。这些旧执行记录不因此变成虚假记录，但不能单独构成最终修复提交的验收证据。本节已把文首最新复核入口推进到 §十一，§十按历史原文保留；`docs/evidence/fund-report-phase2.md` 应另追加最终 HEAD 的验证记录，而不是改写历史执行结果。

### 11.4 旧问题回归与仍成立的强项

| 项 | 本轮结论 |
| --- | --- |
| Q-1 `spawnSync` 死锁 | **已关闭**。触网健康、简报、导出用例统一 async `spawn`；`spawnSync` 仅用于离线安装器、缺目录及 `pwsh` 探测 |
| Q-2 自动化注册表零写入 | **已关闭**。只写 `.reference.json` 并输出 GUI 参数，宿主 `automations.json` 保持零改动；真实 GUI 注册与调度仍是验收缺口 |
| `P2C-I1` / `I3` / `I5`、`M1`–`M4` | 对应源码修复仍成立；POSIX/bash 已有实测，Windows ACL 与 PowerShell 真跑仍未验证 |
| `P2C-I2` | **部分关闭**。Node/KB 路径的 LAN 校验和 DNS 钉死已落地；Shell 新变体由 `P2C-I6` 跟踪 |
| `P2C-I4` / `P2C-M5` | 原 reviewer+ 双 Key 安装问题已关闭，但降级残留见 `P2C-I7`；PowerShell 覆盖声明需按 `P2C-M7` 收紧 |
| `P2C-M6` | **未入库缺口已关闭，完整关闭条件仍未满足**。`d044565d84` 已将计划、计划评审与本文入库；但按 §10.3 的既定条件，计划评审文首 `:13-14` 与后文 `:548-551` 的状态对齐仍未完成，不能把整条 M6 标为实质关闭。最终 HEAD 证据刷新见 `P2C-M8` |

核心 `src/`、根/插件 `package.json` 与 `deepseek-harness` 子模块在评审范围内零差异。四份 Bridge 与 `bridge-core.mjs` 字节一致，SHA-256 为 `7988aca6736541cf567312325455101afa025e2904a24ecc35ff519ff0766f86`，25,469 B，低于 25,600 B。Node 网络内核、schema 上限、空/空白 `section_ids` 本地拒绝、包络解包、正文翻页、KB 导出失败语义和安装器 Q-2 参考件仍有真实测试支撑。

### 11.5 本轮实际验证

| 命令 / 检查 | 实际结果 |
| --- | --- |
| `git status --short --branch`、`rev-parse`、`merge-base`、`rev-list --count`、完整 diff 清单 | HEAD/基线吻合，12 commits；测试结束后、补录本节前工作树干净 |
| `git diff --check 6bbdf341a3..d044565d84` | 退出 0 |
| 核心 `src/`、两个 `package.json`、子模块的范围 diff | 无输出，零改动 |
| `node --experimental-strip-types dsh-plugin-huaanwork/scripts/build-fund-audit-packages.mjs --check` | 退出 0；四包一致，`7988aca6…f0766f86`，25,469 B |
| 对全部新增/分发 `.mjs` 执行 `node --check`，对两份 `.sh` 执行 `bash -n` | 全部退出 0 |
| `corepack yarn workspace dsh-plugin-huaanwork vitest run tests/huaanwork-host/fund-audit-automations.spec.ts tests/huaanwork-host/fund-audit-bridge.spec.ts tests/huaanwork-host/fund-audit-e2e.spec.ts tests/huaanwork-host/fund-audit-installer.spec.ts tests/huaanwork-host/fund-audit-packages.spec.ts tests/huaanwork-host/fund-audit-team.spec.ts` | 6 files passed；214 passed / 1 skipped |
| `corepack yarn workspace dsh-plugin-huaanwork test` | 372 files passed / 4 skipped；6184 passed / 16 skipped |
| `corepack yarn workspace dsh-plugin-huaanwork typecheck` | 通过，无诊断输出 |
| `corepack yarn check:whitespace`、`corepack yarn check:layout` | 分别 7/7、退出 0，通过 |
| agent-package-format / catalog-signing / policy / skill-format 测试 | 35；13；68 passed + 2 skipped；50，均退出 0 |
| 本地回环代理 + 当前 Shell 脚本探针 | 复现 `P2C-I6`；零外部网络请求、零真实凭据 |
| 临时 profile 的 reviewer → auditor 安装与 Bridge 读配置探针 | 复现 `P2C-I7`；临时目录已清理 |
| `command -v pwsh` | 无输出；PowerShell 行为用例因此跳过 |

本轮**未执行完整 `corepack yarn check`**：其 `dsh-plugin-huaanwork check` 会先运行 `build`，生成或覆盖构建产物，并包含运行资产准备步骤；为遵守只读评审约束而跳过。因此本节只声明上述实际执行的门禁通过，不声称本轮复跑了完整 `yarn check`。探针调试中首次 Shell 探针因相对路径错误退出 127、首次角色探针未在首次安装提供 reviewer Key；两者均更正后重跑，错误结果未作为产品证据。

### 11.6 合并与验收口径

- 合并前必须关闭 `P2C-I6`、`P2C-I7` 并补对应回归测试；`P2C-M7`、`P2C-M8` 可在同一修复波处理，但不得把测试名称或历史证据当作未执行行为的覆盖证明。
- M2 离线签名、真实隔离 profile 与真实 DOCX/模型全链、真实多页正文回写负例、GUI 两条任务及 `trigger=schedule`、KB 目录挂载、Windows ACL/PowerShell 真跑仍按证据保持 `BLOCKED` / `PENDING`。
- 无 Node 回退的同次 DNS 钉死差距仍是已登记残余；本轮只在当前 Node 22 下检查 Node 18 兼容性，未使用真实 Node 18 运行时。`smart/full` 下同用户 shell 读取凭据的风险仍在，生产继续使用 `ask`，提示词本身不构成安全边界。
- 本节仅补录评审发现，未修改产品代码、测试或验收证据，未创建 git commit。

---

## 十二、Gemini 修复波三模型复核（2026-12-19）

### 12.1 评审对象与最终裁决

| 项 | 值 |
| --- | --- |
| 分支 | `feat/fund-report-phase2` |
| 修复范围 | `d044565d848871e0da17815b8bf5cb8fb681d360..e2736737f4b37414f36796409a90cf243a177a59` |
| 修复提交 | `e2736737f4`（`fix: close fund audit phase2 section 11 review findings`），单提交、8 文件、+463 / −18 |
| 方法 | `code-review-primary` 初评 → `code-review-calibrator` 逐条校准 → `code-review-adversary` 对抗裁决；三阶段严格串行，报告原文逐字传递 |
| 执行边界 | 三阶段均只读，未修改产品代码、测试或文档，未提交、未安装依赖；评审结束后、补录本节前工作树干净 |

**最终裁决：`Approve with comments`，质检通过，代码侧复核通过、可合并。** §十一的 `P2C-I6`、`P2C-I7`、`P2C-M7`、`P2C-M8` 与遗留的 `P2C-M6` 均有关闭证据；未发现新的 Critical / Important，也未发现新的安全绕过或安装器部分写入。对抗阶段新增 **X1（Minor）**，校准阶段登记 **N-1（Nit）**，两者均为非阻断后续项，因此不能写成“零发现”。

**Phase 2 整体验收仍为 `BLOCKED` / `PENDING`，未完成。** 本次放行只针对 `d044565d84..e2736737f4` 的代码修复波，不把 headless 测试、静态 PowerShell 审查或历史全链记录升级为 M2、真机、GUI、KB、Windows 或 Node 18 验收通过。

### 12.2 上轮发现逐项关闭

| 编号 | 复核结论 | 承重证据 |
| --- | --- | --- |
| `P2C-I6` | **已关闭** | 两份 `.sh` 的 `validate_api_base_url` 逐字节一致；严格 `parse_ipv4` 拒绝前导零、超长与非四段形式，`is_numeric_host` 在 `.local` / `allowLanHostname` 放行前拦截八进制、十六进制、缩写、单整数、尾点及数字 TLD，IPv4-mapped IPv6 同步收紧。真实 TCP 代理回归测试以 `proxySeen=[]` 证明负例零触网，并用 `123.internal:8443` 的 `CONNECT` 正例证明代理有效。校准探针 70 例全部符合预期；对抗阶段另以 15 种形式做 base/fixed 变异对照，base 全部触达 curl，fixed 全部在校验层拒绝 |
| `P2C-I7` | **已关闭** | `init-fund-audit-client.mjs:243-251` 的 `hasExistingPath()` 使用 `lstatSync`，仅 `ENOENT` 视为不存在，其余异常 fail-closed；低权限角色检查 `:470-474` 早于全部写操作（首批 `mkdirSync` 在 `:497`）。测试覆盖全部 6 种 reviewer/rule_admin/admin → auditor/fund_accountant 组合及无 `--force` 残留，断言旧文件不变、错误不含 Key；Bridge 读取旧 reviewer Key 与删除后回退新 client Key 的前后对照成立 |
| `P2C-M7` | **已关闭（覆盖结构修复；pwsh 行为仍未实跑）** | 原单条 PowerShell 用例拆为 302、健康/异常包络、每日简报三条（`fund-audit-automations.spec.ts:928`、`:948`、`:984`），名称、可达分支与断言一致。本机无 `pwsh`，3 条均如实跳过；此处关闭的是上一轮“只有 302 却声称健康覆盖”的缺陷，不是宣称 Windows/pwsh 行为通过 |
| `P2C-M8` | **已关闭** | `docs/evidence/fund-report-phase2.md:143-166` 纯追加修复波复验记录，明确 §0–§5 历史原文保留。六个规格 222 passed / 3 skipped、全插件 6192 passed / 18 skipped、Bridge SHA/25,469 B、typecheck、whitespace 等均获独立复现。提交自身 SHA 无法在提交内自引用，不以 evidence 未出现 `e2736737f4` 字面量为由保持本条开放 |
| `P2C-M6` | **已关闭（状态口径对齐）** | `2026-12-18-fund-report-phase2-plan-review.md` 文首新增最新状态引用块，明确“修订已落盘，待独立对抗复评（不是 GO）”及抬头为初评历史结论，与 §15.5 一致；初评原文未改写。本关闭不表示计划评审自身已被改写成 GO |

核心 `src/`、根/插件 `package.json` 与 `deepseek-harness` 子模块相对 `6bbdf341a3` 仍零差异；四份 Bridge 与核心仍为同一 SHA-256 `7988aca6736541cf567312325455101afa025e2904a24ecc35ff519ff0766f86`、25,469 B。本轮功能侧收紧会拒绝 `10.0.0.1.`、展开式 IPv4-mapped IPv6 和非 ASCII/IDN 主机名，均按 fail-closed 预期处理，不记为新缺陷。

### 12.3 非阻断后续项

#### X1 · 新增 PowerShell 用例的首行断言未归一化 CRLF（Minor）

- **位置**：`dsh-plugin-huaanwork/tests/huaanwork-host/fund-audit-automations.spec.ts:953`、`:1001`；`firstLine` helper `:133`。
- **对抗判定**：两条新增用例使用 `firstLine(result.stdout) === STATUS_LINE`，而 `firstLine` 只按 `\n` 切分。在 Windows + `pwsh` 目标环境中，stdout 若为 CRLF，首行会残留 `\r` 并使断言失败；`lastLine` 因 `trimEnd()` 不受影响。这是按设计可能失败的测试健壮性问题，不是产品代码安全回归，也不构成假通过。
- **证据边界与处置**：本机无 `pwsh`，本条为静态判定，需 Windows/pwsh 实跑确认；不阻塞当前代码合并。后续在 `firstLine` / `lastLine` 统一归一化 `\r\n`，或使用等价的 `trim` / `\r?\n` 处理，再运行对应三条 PowerShell 用例。

#### N-1 · 安装器告警路径的极低可达性写后异常（Nit）

- **位置**：`dsh-plugin-huaanwork/scripts/fund-audit/init-fund-audit-client.mjs:572`。
- **判定**：`canWriteBack && !reviewerKey` 的告警路径复用 `hasExistingPath`；若此处 `lstatSync` 抛非 `ENOENT` 异常，可能在此前配置写入后以失败退出，与“仅告警”语义不完全一致。可达性要求同一目录在此前写入成功后发生并发权限或命名空间异常，实际极低；校准与对抗均维持 Nit，不升级、不在本波顺手修改。

### 12.4 三阶段实际复验与未验证项

| 命令 / 检查 | 复核结果 |
| --- | --- |
| 六个 `fund-audit-*.spec.ts` 定向 Vitest | 6 files passed；222 passed / 3 skipped（225） |
| `corepack yarn workspace dsh-plugin-huaanwork test` | 372 files passed / 4 skipped（376）；6192 passed / 18 skipped（6210） |
| `node --experimental-strip-types dsh-plugin-huaanwork/scripts/build-fund-audit-packages.mjs --check` | 退出 0；四包一致，`7988aca6…f0766f86`，25,469 B |
| `corepack yarn workspace dsh-plugin-huaanwork typecheck` | 退出 0，无诊断输出 |
| `corepack yarn check:whitespace`、`corepack yarn check:layout` | 7/7 通过；退出 0 |
| `.mjs` 的 `node --check`、两份 `.sh` 的 `bash -n`、`git diff --check d044565d84..e2736737f4` | 全部退出 0 |
| Shell 真实脚本边界探针、本地 TCP 代理、base/fixed 变异对照 | 数值主机负例全部在校验层拒绝；合法内网/域名对照正常进入连接阶段；代理正例证实 `CONNECT` 有效 |
| 临时 profile 的安装器角色降级、dangling symlink / 目录探针 | 写前拒绝、旧文件不变、stderr 不泄 Key；干净 profile 对照可正常安装 |

本轮**未独立复跑完整 `corepack yarn check`**。`docs/evidence/fund-report-phase2.md:164` 的 3m32s 全链 PASS 及首次偶发竞态记录属于 Gemini 的执行记录；本轮只独立复现上表中的测试、类型、空白、布局和探针分量，不把该历史全链记录写成本轮亲跑。

仍未验证：3 条 PowerShell 用例的 Windows/pwsh 真跑（含 X1 确认）、真实 Node 18 运行时、M2 离线签名、隔离 profile 与真实 DOCX/模型全链、真实多页正文回写负例、GUI 两条任务与 `trigger=schedule`、KB 挂载与 `kb_search`、Windows ACL、第二台机器及系统通知权限。以上继续按证据保持 `BLOCKED` / `PENDING` / 未验证。

本节是在三模型复核通过后应要求更新的评审文档；未修改产品代码、测试、evidence 或计划评审，未创建 git commit。
