# Fund-report Phase 2 验收执行独立评审（结构性缺口与裁定全录）

> 本文件是**独立评审文档**，供 Owner 后续处理。它不替代任何既有评审：代码侧判决基线仍是 [`2026-12-19-fund-report-phase2-code-review.md`](./2026-12-19-fund-report-phase2-code-review.md) §十二；本文件记录的是**验收执行阶段**（T1–T9）新发现的结构性产品缺口、全部控制器裁定、以及延期清单 triage。
>
> 与既有文档的关系：验收事实与逐场景判据在 [`../../evidence/fund-report-phase2.md`](../../evidence/fund-report-phase2.md) §7（§0–§6 冻结）；债务登记在 `AGENTS.md` 债表；本文件是**缺口与裁定的可处理清单**。

## 抬头与评审对象定版

| 项 | 值 |
| --- | --- |
| 仓库 | `/Users/amonmiao/Downloads/cursor/智能办公平台/HuaAnWork-Desktop` |
| 分支 | `feat/fund-report-phase2` |
| 执行计划 | [`2026-12-19-fund-report-phase2-acceptance-execution.md`](./2026-12-19-fund-report-phase2-acceptance-execution.md) |
| 规格（约束权威） | [`2026-12-13-fund-report-phase2-huaanwork-packages.md`](./2026-12-13-fund-report-phase2-huaanwork-packages.md) Task 6 + 完成判据 |
| 范围 | `e2736737f4..a58da5170e`，30 commits / 42 files / +7237 −38 |
| 方法 | SDD：每 Task 新实现者 + 独立任务评审 + 修复轮 scoped 复评；控制器逐处承重复核与独立反证；末尾整支终审（四遍自审） |
| 门禁 | 控制器**独立复跑** `corepack yarn check` → `GATE_EXIT=0`；huaanwork 373 passed / 4 skipped (377) 文件、**6198 passed / 14 skipped (6212)** 用例；容器已停状态下仍全绿 |
| 执行边界 | 止于**本地提交**。push / PR / 向上合并（main、父分支）**未授权、未执行** |
| 工作区 | `.superpowers/sdd/2026-12-19-fund-report-phase2-acceptance-execution/`（ledger + 全部 brief/report/评审包，**保留为证据档**） |

## 一、判决

**代码侧合并：Ready**（0 Critical / 0 Important / 8 Minor）。整支终审 triage：**合并前必修＝无**。

**Phase 2 验收完成：Partial**。五个目标场景都真实执行了，但下列判据按 Owner 裁定仍为 NOT-MET / PENDING / BLOCKED，**不得因代码绿而写成验收通过**：

- R6：KB「命中法规条文」**空转 / NOT MET**（语料是 2 条非法规笔记）
- KB 未挂载负例：机制 PASS，**结果 NOT MET**（persona 免责原句在模型输出中出现 0 次）
- 第 9 项：**双盲 NOT ESTABLISHED**（结构性缺口 4）
- 「persona 前置拦住数据丢失」**未证**（缺口 1/2；过度声明已实证）
- 第 3 项：fund-typo ask 档 DOCX 拒绝 **结果层 PASS / 机制 PENDING**（缺口 3）
- PENDING：smart 回退（未获批准）、团队级 403 Artifact、OS 通知横幅、KB「下一条消息生效」正向路径、GUI 引用芯片原始输出、in-app MCP bridge stderr sink、有效 `maxDepth` 直读、无指令时文本编号、`APP_DEBUG=false`-only 对照
- BLOCKED：完整 TLS-over-ULA 往返（无 root 绑 `fd00::1`）
- R5：Windows ACL、`$IsWindows` 真分支、X1 CRLF、中文 locale Windows、跨机验收**全部未验证**
- R1：生产私钥 / 生产 keyring / 生产 entriesDir 退役 / 生产上架**未验证**
- **R3：生产上架前必须复核**（真实报告出网是显式 override）

## 二、五场景执行结果

| 场景 | 结果 | 承重证据 |
| --- | --- | --- |
| M2 离线签名 | **真跑通**（隔离口径） | 四包独立 submissionId；源树→审批回执→安装目录**三方 digest 相等**、keyId 匹配；`productionTouched:false`；一次性 keyring 不碰生产凭据。**隔离 PASS ≠ 生产上架验收（R1）** |
| 真机全链 | 主链 PASS，双盲未成立 | recon→并行 compliance/typo→reviewer→Markdown Artifact，4/4 派工；四份回写回执逐条核对（`created/updated/reopened/preserved_handled/eliminated` + `rejected[]`）；绝对深链由 Safari 真实 GET 证明；403 双码（`FORBIDDEN_SCOPE`/`FORCE_RERUN_FORBIDDEN`）完整终审仍交付；握手 **91–95ms**（5/5 <1s）；**第 8 项数据丢失负例实测确认** |
| GUI 注册 + `trigger=schedule` | PASS（CDP 等价路径，R7） | 两条 `kind=script` 经产品路由注册，宿主写 `id`/`createdAt`/`nextRunAt`；**≥51 次由「首条运行被挤出保留窗口」结构性证明**，观测并集 **99** 次，恰留 **50** 行全为显式 `trigger=schedule` + `status=ok`（零 manual/catchup/missed）；I-1 经**编辑弹层保存**关闭并捕获「下次运行：今天 22:00」；巡检已回 `hourly minute:0` |
| KB 语料挂载 | 链路 PASS，判据空转 | 导出→目录挂载→回合冻结→**8 条 fts 命中**→**8 条引用**三件对齐（manifest 对齐 **7/8**，第 8 条自指）；**法规命中判据 VACUOUS/NOT MET（R6）**；命中是**诱导检索非自主**；覆盖仅 1 条笔记 7 chunk + `manifest.json` 1 chunk |
| `.ps1` 真跑 | PASS（macOS 分支） | pwsh 7.7.1 真跑，`fund-audit-automations.spec.ts` **42 passed / 0 skipped**；真跑暴露重定向诊断缺陷并修复（**变异反证四态**：RED 2 failed → GREEN 42 → 注释锚点 2 failed/40 skipped → 字节级还原 42）；Windows 分支按 R5 未验证 |

## 三、四个结构性产品缺口（**均未在本计划修复，修法属 Owner 裁定**）

> 共同特征：都是**既有设计**而非本支引入；都由**真机执行**暴露，静态审查与 headless 门禁抓不到；都已登记入 `AGENTS.md` 债表。

### 缺口 1 · `fund-reviewer` 没有 TOC 工具 ⇒ 模型只能猜 `scanned_section_ids`

**机制**：`dsh-plugin-huaanwork/agent-packages/fund-reviewer/persona.md:16` 明写「本包不挂载目录工具」；`bridge-core.mjs:13` 的 reviewer 白名单为 `['get_report_summary','get_sections_text','query_audit_issues','get_ufa_summary','write_external_issues']`——**无 `get_sections_toc`**。而 `persona.md:12` 的完整性前置要求「只把读到 `next_offset===null` 的章节列入 `scanned_section_ids`」。模型无法取得章节 id 全集，被要求报「50 节」时只能猜。

**实测后果**：探针声明 `sec1..sec50`，实际只取到 **36 节正文**；真实 TOC 是 `sec_front_matter + sec1..sec49`（50 节中 **37 节有正文、13 节空**），**`sec50` 根本不存在**，且漏了 `sec_front_matter`。另 **`sec4` 也被声明却只读约 65.12%**（3392/5209 字符）。控制器已独立查 `report.parsed_structure` 逐值核实。

**风险**：与缺口 2 叠加即构成**活的数据丢失路径**——过度声明的章节内未匹配「待处理」会被服务端批量置「已消除」。本次未造成丢失仅因过度声明的 id 恰好都无正文。

**修法方向（二选一，需 Owner 拍板）**：
- A：给 `fund-reviewer` 挂 `get_sections_toc`，使完整性前置可被模型自行核实；
- B：改完整性前置的表述与校验方式，不再要求模型声明它无法核实的 id 全集。

**触发条件**：任何依赖 `scanned_section_ids` 的回写上线前。
**证据**：evidence §7.2.6 / §7.3；`docs/evidence/receipts/phase2-fullchain-2026-12-19.txt`。

### 缺口 2 · 服务端无完整性守卫 ⇒ persona 提示词是唯一防线

**机制**：`数字员工/backend/app/services/external_issue_writer.py:557-577`——`sync_mode=="diff"` 且 `scanned_section_ids` 非空时，按 `report_id`/`issue_source`/`section.in_`/`status=="待处理"` 过滤，减去 `matched_ids|created_ids`，其余**批量 `.update({"status":"已消除"})`**。服务端**不校验**声明的章节是否真被读全。

**实测确认（第 8 项负例）**：只读第一页却声明 `sec7`，两次回写各得 `eliminated=1`（另有一次 `reopened=1` 循环），DB 由「待处理」变「已消除」，两次 `rejected[]` 均空，Bridge stderr 干净。**危险来自服务端 diff 语义，不是 bridge 或产品缺陷。**

**规模口径**：**n=1 实证 + 代码级集合语义**（`:574-577` 的集合式 UPDATE），**不是多行实测**。再种 2–3 行会在 fixture 报告留更多未回滚副作用，故未做。

**风险**：提示词不是安全边界。缺口 1 使模型必然过度声明，缺口 2 使过度声明直接变成数据丢失。

**修法方向（需 Owner 拍板）**：加服务端完整性守卫（例如要求 `scanned_section_ids` 附带每节读到 `next_offset===null` 的可验证凭据，或对未读全的章节拒绝 eliminate）。

**触发条件**：回写路径生产启用前。
**遗留副作用**：fixture 报告 `9ef4ba33…` 保留 **1 条已消除 / 66 条待处理**，负例必需，**刻意未回滚**。
**证据**：evidence §7.2.6 item 8 / §7.5；`docs/evidence/receipts/phase2-fullchain-2026-12-19/w2b-neg.mjs`、`w2b-extracts.txt`。

### 缺口 3 · `fund-typo` 的 ask 档 DOCX 门控**不可证**

**机制**：`bridge-core.mjs:12` 的 `fund-typo` 白名单**只有** `['get_sections_toc','get_sections_text']`——**无本地抽取工具、无 `upload_and_audit`**。故规格第 883 行「本地 DOCX 在 ask 被拒并提示上传或切 smart」**不存在可被证明的工具级门控**，只能是 **persona 级拒绝**。

**实测**：观测到的拒绝是**宿主对 `bash ls -la` 的自动拒绝**（`approval/policy=never(source=delegation)`），**不是产品 ask 档门控**。提示与 `issues=[]` 确实出现，但路径先经 bash 拒绝，故 persona 级拒绝机制本身仍未独立证明。

**判定**：第 3 项 **结果层 PASS / 机制未证**，persona 级机制 **PENDING**。「未上传」是**白名单保证**（该包从不挂 `upload_and_audit`），不是靠克制。

**修法方向（需 Owner 拍板）**：是否要求一个可证的工具级门控；若否，则规格第 883 行应改述为 persona 级行为并给出可验证的取证方式。

**触发条件**：把 ask 档 DOCX 拒绝记为「机制已验证」之前。
**证据**：evidence §7.2.6 item 3；`phase2-fullchain-2026-12-19.txt` 波1b 块。

### 缺口 4 · 双盲因 C4 不挂孙代 MCP 而**结构上不成立**

**机制链（三处均已逐字核实）**：
- `dsh-plugin-huaanwork/src/huaanwork-guardrails/skills.ts:1156-1185`（C4 分支）注释明写「**不挂包运行时附件(v1)**；allow ∩ schemas 自然滤掉未挂载的运行时工具名」；
- `huaanwork-guardrails/policy.ts:146-148` 对不在血缘 allow 内的工具直接 deny；
- `huaanwork-host/agent-package/runtime.ts:161` 逐字「`call_host_tool` is never included」。

**实测**：有效深度上限 **≥2**（两层 profile patch 均 `[]`、10 条 lane 均 `delegationDepth=2`、零 `SubagentDepthError`），**但 10 条 lane 的模型头里 0 个 `mcp__*` 工具、0 次 bridge 调用**；`call_host_tool` 逃逸尝试被拒；**9 条 `NO_ACTION`**（`model.ts:316-341`），第 10 条内联作答且 findings 为空。**两侧都没有独立工具支撑的扫描。**

**判定**：第 9 项 **双盲 NOT ESTABLISHED**。这是**刻意的 C4 v1 设计**，不是装配回归。不得因存在 depth-2 子会话就推断双盲成立。

**修法方向（二选一，需 Owner 拍板）**：
- A：给孙代挂 MCP 运行时附件；
- B：把双盲移到 depth-1。

**⚠️ 擅自改 C4 会扩大血缘安全面**，故本计划未动产品代码。

**附带开放项**：lane 的模型面**广告了执行器会拒的工具**（放大 `NO_ACTION`）；lane 可经继承的 `bash`/`read`/`grep` 读本地文本派生物**绕过 bridge**（与缺口 3 相关，本轮未重证）。
**触发条件**：宣称双盲成立之前。
**证据**：evidence §7.2.6 item 9 / §7.3；`phase2-fullchain-2026-12-19/w2a-lane-scan.py`（已扩展输出拒绝计数与 body 形状）。

## 四、其他需 Owner 处理的事项

| 项 | 状态 | 需要 |
| --- | --- | --- |
| **R3 真实报告出网** | 显式 override 规格第 31 行，Owner 知情承担 | **生产上架前必须复核**；不得写成合规 |
| **R6 法规语料** | 判据空转（语料为 2 条非法规笔记） | 提供真实法规目录后重跑；重跑须把 `manifest.json` 排除出挂载目录 |
| **R5 Windows** | 无机器，全部 Windows 项未验证 | Windows 主机窗口；沿用 M2 既有豁免口径，**不得声称跨机通过** |
| **R1 生产上架** | 隔离签名 PASS ≠ 生产验收 | 生产私钥 / keyring 下发 / entriesDir 同名 `kind:"tool"` 退役核对 / 第二台机器 |
| **in-app MCP bridge stderr sink** | 产品无此 sink，正例回合 stderr 不可取证 | 裁定是否补 |
| **composer 显示「知识库(0)」** | 宿主挂载表返回 kb v1，**根因未定**（fetch observer 已排除） | 后续排查 |
| **隔离环境易失** | profile 在 `/tmp/fa-home-KLMPKM`；自签证书 **2026-12-21 到期** | 重跑前重新 provision |
| **环境副作用** | acceptance 库附加 fund `007213` + allowlist；fixture 1/66；每日 `lastStatus=error` 残留；弹层保存物化默认 `missedPolicy`/`taskShape` | 均刻意未回滚，已披露 |

## 五、延期清单 triage（整支终审结论）

**合并前必修：无。** 65 Minor + 6 out-of-scope + 3 nit 全为打磨、证据助手卫生、验收工具纵深防御，**无一构成安全绕过、数据丢失或承重判据假 PASS**。

**若开修复波，建议的廉价捆绑（非阻断）**：
- `huaanwork-acceptance-probe-kit.mjs:22` 注释称「只导入 Node 内置」但 `:29` 导入 sibling redaction 模块——修正依赖契约；
- `fund-audit-automations.spec.ts:928-946` 的 health 302 用例**缺** daily-brief 用例在 `:962` 有的 `not.toContain('haw_ak_test_only')` 泄密守卫——补齐对称覆盖；
- 两处 302 断言 `toContain('重定向')` 偏松，加 `.not.toContain('无法连接')` 硬化；
- `measure-window.mjs:65,70` 无脱敏守卫即打印 `newest_row_verbatim`/`error_row_output_verbatim`——每日自动化仍 enabled，将来失败后重跑会打印报告正文，**重跑前须加守卫**。

**验收工具硬化（下一波）**：`--state-dir`/`--report-json` 加 realpath 与 repo 守卫；`db_name` 改查询参数解析（现 `?dbname=auditdb` 可绕 dev 库拦截）；`w2b-final-body.py:59-75` 加 `get_sections_text` 工具名过滤（现把 TOC 列出的节也算作已读，**无判定翻转**但非独立证据）。

**证据精度（外观）**：§7.11「315 插入」实为 317、「4 个改动文件」实为 5；13 个 automation 助手缺结尾换行；`cdp-eval.mjs` 无条件 `exit 0`（成功靠 payload 非退出码）；`AGENTS.md:72` 收窄后 Files 列丢了 darwin 文件名致锚点不自解析；测试计数 +2 的归因应为「automations +1 与新增 m2-signing spec +1」。

**范围外（刻意未动）**：其它探针的 helper 副本、M2 `gitSha()` 不传 cwd——为保持 F4 diff 为 import-only 而保留。

## 六、执行过程中的方法论收获（供后续同类工作复用）

1. **静态关闭项真跑会翻案**：`.ps1` 重定向诊断在评审里以「源码 + 静态断言」关闭，真跑立刻暴露缺陷。
2. **归因冲突要做对照实验隔离变量**：HTTP/HTTPS 与 `ErrorActionPreference` 曾被混淆，2x2 对照才定位真变量。
3. **恒真式预检必须自描述覆盖范围**：隔离目录上的 slug 冲突预检 `[]` 会被误读为生产保证。
4. **判据先核工具白名单可测性**：`fund-typo` 无 DOCX 工具 ⇒ 规格那条根本不可按字面证。
5. **计划加码按规格撤销**：「终审 Artifact 完整」是执行计划自行加码，规格只要求「完整终审仍交付」。
6. **承重断言要有取证路径**：「真实读全 50 节」被解码日志**证伪**（不是降级），并因此暴露缺口 1。
7. **估算 ≠ 观测，优先结构性证明**：≥51 次由首条被挤出证明；105 只是均匀节奏估算，观测并集 99。
8. **结果层 PASS ≠ 机制已证 ≠ 结构上不可能**：三档必须分开写。
9. **150 轮截断根因是自建基础设施**：salvage 已起实例 + 禁造工具 + 按轮次拆波 + 长时等待归控制器。
10. **易失原件先取证再改措辞**；耐久件要附可复跑助手；过度脱敏会毁掉负例自描述。
11. **「既有红」先核守卫是否还存在**：`check:desktop-variants` 已随变体树退役删除。
12. **实现者的「定位不到」也是缺席声称**：monorepo 仓根 `packages/` 最常漏搜。

## 七、全部控制器裁定（88 条，逐字自 ledger 抽取）

> 下列每条按作出顺序排列，格式为 `裁定内容 — 若错：代价`。原文逐字取自 `.superpowers/sdd/2026-12-19-fund-report-phase2-acceptance-execution/progress.md`，未改写。编号为本文件所加。

1. 直接在 feat/fund-report-phase2 上执行，不另建 worktree — 该分支已是本工作专属功能分支（非 main/master）；真机验收需要已装依赖、已初始化子模块、可启动 GUI 与本机后端，worktree 需重装依赖且无法承载真机链路 — 若错：改动落在共享功能分支上，回退靠 git revert；代价可控。
2. 顺序派发，绝不并行实现者 — 计划各 Task 共享同一隔离 profile/后端/GUI 实例，并行会互相踩 — 若错：无。
3. 遗留未提交改动 docs/superpowers/plans/2026-12-19-fund-report-phase2-code-review.md（§十二，+63/−1，上一会话产物）全程不纳入本计划任何提交，只显式暂存本计划产物 — 若错：无（保留原状）。
4. 无 TodoWrite/TaskCreate 工具暴露，本 ledger 即 todo 追踪载体 — 若错：无。
5. Global Constraints 白名单「只新增 dsh-plugin-huaanwork/{...} 内文件及验收证据」不含 AGENTS.md，但 T9 要回写债表 — 沿用 Phase 1b D1 债表回写先例，债务登记属验收证据范畴，允许 — 若错：多改一个文档文件，可 revert。
6. R7（CDP 同源等价路径）替代判据字面「由操作者在 GUI 注册」 — 宿主仍自写 id/createdAt/nextRunAt，机制等价；证据必须写成「CDP 同源等价路径注册」并登记为显式偏离，不得写成人点 GUI 通过 — 若错：判据字面未满足被误读为已满足，故措辞强制。
7. R3 是显式 override 规格第 31 行（真实报告送外部模型），不是合规 — 证据与本计划均登记为 override + Owner 知情承担 + 日期 — 若错：真实报告出网的责任归属不清，故强制登记。
8. 扫描所得 5 处修正已回写计划正文（T2 Produces 去掉 holder 复用声称、T3 新增 --state-dir 保留签名产物、T4 env 落 /tmp/fa-env.sh 0600 + 导出 WORKSPACE、T6 先把真实季报复制进 WORKSPACE、T8 先 mkdir regulations-dir）— brief 由修正后正文抽取，故自带修正 — 若错：无。
9. 本 harness 无 per-dispatch 选模型能力，全部实现者/评审者模型继承会话 — 若错：成本高于最优分配，无正确性影响。
10. Owner 2026-12-19 追加授权「T1–T9 全程不停下询问，冲突自裁记 ledger，末尾汇总所有 Ruling」⇒ 按 SDD 连续执行，仅在四类停止条件（不可逆/破坏性操作、安全敏感、本工作树外副作用如 merge/push/publish、计划彻底破损）才停 — 若错：无。
11. 授权范围止于本地提交；push / PR / 向上合并（main、父分支）未授权，不执行 — 若错：无（保留原状待另行裁定）。
12. T1 的 brief 预期值（41 passed/EXIT=0）本身错了——它假定脚本正确。T1 的实际职责是「真跑 + 如实记录」，该职责已完成且诚实。红是产品缺陷证据，不是 T1 的失败。T1 按诚实记录交付物评审，预期值更正为 1 failed/40 passed/EXIT=1 — 若错：把产品缺陷误记为 T1 未完成，导致重复派发。
13. 新缺陷定级 **Important，非 Critical** — 控制器独立反证确认安全不变量成立（exit 1、未跟随重定向、mock 只收到一次 health 请求）；缺陷是诊断文案误报「无法连接」而非「重定向已拒绝」，且使含该 spec 的门禁由绿转红 — 若错：低估为 Minor 会让红门禁带病合并。
14. 插入 **Task 1b** 修两份 .ps1 的重定向诊断 + 补 daily-brief pwsh 覆盖，TDD + 变异反证，必须在 T9 全量门禁之前完成 — 若错：T9 门禁必红，无法收口。
15. 评审 Important#1 **部分成立、部分被证伪**。成立部分：`(?i)redirection` 是英文-only 正则，本机 pwsh 错误流为 zh-CN 本地化，中文 Windows 是真实部署目标 ⇒ locale 隐患必须进修复（T1b 已用 FullyQualifiedErrorId 锚点，不受影响）。**被证伪部分**：评审把 HTTP/HTTPS 差异归因于传输，源于控制器前两次探针同时改了两个变量。控制器补做 2x2 对照实验（http/https × Stop/Continue）：**Stop 下两种传输都抛 MaximumRedirectExceeded，Continue 下两种传输都返回 302** ⇒ 决定变量是 `$ErrorActionPreference`，与传输无关。已核实两份脚本第 3 行均设 `Stop`（health:3、daily-brief:3），故**在产品内该缺陷是无条件的**，实现者「两个 .ps1 诊断分支全落空」的原述成立，评审的「transport-specific」更正不采纳 — 若错：修复方向被误导向传输分支，而真正锚点仍是 EAP+ErrorId。
16. 该 Important 指向的是**未提交的 report 文档诊断措辞**，非产品代码；修复设计（T1b brief）已用 locale-independent 锚点，无需改代码方向。纠正由本 ledger + T9 证据承载，不回改 T1 已提交回执（回执是忠实原始日志，按约定不改写）— 若错：report 与 ledger 措辞不一致，以 ledger 与 T9 证据为准。
17. ⚠️「根门禁由绿转红」由控制器承接：T1b 修好后该 spec 应回绿，T9 全量门禁亲跑确认；在 T1b 完成前，含该 spec 的门禁为**已知红**，不得误读为回归 — 若错：T9 把已知红当新回归排查，浪费时间。
18. ⚠️「遗留文档指纹/子模块 pin」控制器亲验：`git status --short` 仅 `M` 遗留评审稿 + `??` 本计划新文件；`git submodule status` 仍 `1600d8a1e1`。两项关闭 — 若错：无。
19. ⚠️「无 Location 的 3xx / 304 诊断在 catch 之后、超出本任务范围」由控制器实跑闭合 — 304 无 Location → RETURNED=304，由 catch 后 3xx 守卫（health:140 / brief:165）接住；302 无 Location → 仍 THREW MaximumRedirectExceeded，由新锚点接住。**两条路径诊断均正确**，非缺口 — 若错：无。
20. ⚠️「中文 locale Windows 行为」按 R5 维持未验证，入 Windows 缺口登记；锚点按构造 locale-independent，macOS 绿不覆盖 Windows — 若错：无。
21. ⚠️「全量门禁」归 T9 亲跑。评审提到既有 `check:desktop-variants` 红（源自实现者 report §8.4 与项目记忆），**T9 必须先核实该红在当前 HEAD 是否仍存在并归因，不得预设为既有红而放过真回归** — 若错：把本支回归误归既有红。
22. brief 只点了第一个 dispatch  site（:550-559），实现者发现**第二个 site（:1192，stale revoked detail 负例）同样缺 holder**，只修第一处会停在 9/10 同一抛错。实现者两处都注入并单独保留中间红证据 —— **brief 不完整属计划缺陷，采纳该偏离**；控制器亲验两处均在（:560-561、:1201-1202）— 若错：第二处负例仍红，探针无法全绿。
23. 这是 **T1b 引入的真回归，不是既有红**（T2 实现者称「pre-existing」是相对其自身工作而言，控制器更正归因）。开 **T1b fix round 1**。
24. 修法＝**只剥离行尾不可见空格/tab**，不改任何 exit 行、计数、哈希、断言文本；随后重跑 whitespace 门禁取 EXIT=0，并**重跑 focused spec 取新的 42 passed/EXIT=0** 作为修复后耐久确认。不重跑整个四态 TDD  cycle（红/变异/还原已由控制器与评审席分别独立复核，评审席亲跑 shasum 比对还原哈希）— 若错：剥离若误伤语义行会破坏证据，故要求逐行核对语义不变量。
25. **不放宽门禁、不给 receipts 加豁免**（弱化守卫不可接受）；也不向回执追加说明段（保持其为忠实日志），归一化事实记于 commit message + 本 ledger + T9 证据 — 若错：无。
26. ⚠️「src/子模块零差异 + 工作树仅两处遗留脏项」控制器亲验闭合：`git diff --stat f5fdfd3361..faa7d9b51e -- dsh-plugin-huaanwork/src deepseek-harness` 空输出；子模块 pin 仍 `1600d8a1e1` — 若错：无。
27. ⚠️「AGENTS.md 债表仍同时点名 m2 与 windows 两探针」归 T9：把 `AGENTS.md:72` 收窄为 Windows 半侧（R5 无机器），darwin 半侧记关闭 — 若错：债表口径与实际不符。
28. ⚠️「绿证据只存 git-excluded scratch 且记的是父提交 f5fdfd3361」——**T9 必须在当时 HEAD 重跑 M2 darwin 探针并落一份已提交耐久回执**（本计划结束时 scratch 会被删，证据不能只活在那里；且现回执无法从 git 关联到 faa7d9b51e）。不采用「拷贝 scratch 日志冒充」— 若错：T2 的 PASS 证据随工作区删除而丢失。
29. 实现者一处刻意偏离——`FORCE_COLOR=0` 仍出 ANSI，因 vitest 的 tinyrainbow 判 env 中 ** presence 而非 value**（node_modules/tinyrainbow/dist/index.js:61），改用 `FORCE_COLOR=0 NO_COLOR=1`。采纳：达成裁定目标（0 ANSI/0 填充），两次运行均 42 passed EXIT=0，无补写 — 若错：无。
30. scoped 复评的 FIX_BASE 取 **faa7d9b51e**（修复前 HEAD）而非 T1b 评审所见的 f5fdfd3361，以免把 T2 已批准的探针改动混进修复 diff — 若错：复评范围含已评审代码，浪费且可能重复发现。
31. **纠正控制器自身过时记忆** — 项目记忆称 `check:desktop-variants` 在 HEAD 本就红；复评指出该字符串不在 package.json，控制器亲验 **0 命中**，该守卫随 variant 树退役已删除。实际 check 面＝bilingual-docs / architecture / vendored-runtime / readme-versions / whitespace / layout / check。**T9 不得去找一个不存在的守卫，也不得预设任何既有红** — 若错：T9 把真回归误归「既有红」而放过。
32. **F1 slug 预检恒真** — 采纳「字段自描述」为 `slugPrecheck:{scope:'isolated-entries-only',conflicts:[],productionEntriesInspected:false}` + 中文 log 说明；**不采纳评审另一处方「读生产 entries 目录」**，那会破坏 R1 隔离前提。生产同名 kind:tool 退役核对仍是操作者动作，T9 须登记 — 若错：`[]` 被误读为生产无冲突保证（假绿）。
33. **F2 端口设计** — 原 brief 写死 18080+50 候选探测是错的，**以参照实现为准**改 `port:0`/`listen(0)`，删 portOpen/findFreePort/BASE_PORT/PORT_PROBE_LIMIT，消除 probe→listen TOCTOU — 若错：无（临时端口是参照既有做法，脚本已报告实际端口）。
34. **F3 R1 口径缺失** — 在 main 加 log 行使今后每份回执自带「隔离 PASS ≠ 生产上架验收」+ R1/日期，并**重跑重新生成已提交回执**，不手工补写旧回执 — 若错：唯一耐久件缺裁定口径，scratch 删除后丢失。
35. **F4 六 helper 逐字复制** — 采纳抽取共享 kit（仓库先例：redaction 已抽模块而非加第四份副本），但**范围以 F2 删除后仍真正共享者为限**（portOpen 已删、bootCatalog 变形，不计入）；两探针都改导入。**承重断言：参照探针改后必须仍 10/10 verdict:PASS residualProcesses=0 EXIT=0**，不得回退 T2 — 若错：将来修 secret 注册/keyring 安装要两处镜像；或改写探针把 T2 成果弄红。
36. 纳入 5 条 Minor 同批修（F5 源树→副本逐字断言进回执、F6 --out 写包 try、F7 gitSha 传 cwd、F8 --disable-warning=ExperimentalWarning、F9 写明 token 未持久化故 T4 须自铸）——均涉证据耐久或正确性，且 scratch 会删 — 若错：无。
37. 延期 3 条 Minor（productionTouched 字面量、spec 自报式 smoke、--state-dir 未 realpath）交终审 triage — 若错：纵深防御缺口留待终审。
38. ⚠️「RED/GREEN 与全分支门禁只在 scratch」→ T9 须重落 GREEN 回执（与既有 T9 carry 合并）；⚠️「源树→副本相等从未断言」→ 由 F5 关闭；⚠️「T4 实际消费跨任务」→ 评审已亲验 handoff 产物存在（四包 .signature 双件、四份独立 review.json、三个 0600 权限），T4 派发时再验。
39. 控制器初判「audit-postgres/audit-redis 容器不存在」是**错的**——`docker ps -a | head -8` 截断了列表。全量 grep 确认两容器**存在**，状态 `Exited (0) 2 days ago`（与 Phase 1b「用后 docker stop 恢复」一致），`docker start` 可用。另核实 backend/.venv 的 python/uvicorn/alembic 均在，8443 空闲 — 若错：无（已纠正）。
40. 原计划 T4 **漏写「把 T3 已签名四包复制进隔离 profile」步骤**，而 T4 Interfaces 声称消费 T3 产物 ⇒ 补 **Step 5b**：从 `/tmp/fund-m2-state-2026-12-19-fix1/consumer` 复制 `agents/` + `agents-state.json` + `agent-catalog-keyring.json`（0600）进 `$DSH_HOME/profiles/desktop`。已核实该 consumer 布局确为这三项 — 若错：T6 主链无四包可用，全链跑不起来。
41. T4 结束时**必须保留 PG/Redis 与后端运行**（T5–T8 消费），容器 teardown 归 T9；Global Constraints 的「容器用后 docker stop 恢复」在 T9 履行 — 若错：后续任务无后端可用。
42. brief Step 3 的匿名 curl **取不到 llm_mode**（健康端点需 `metrics:read`）⇒ brief 缺陷，采纳「记真实 401 + 认证后验证」，brief 该步应加 Authorization 头 — 若错：把 401 误当服务未起。
43. brief 的引号 heredoc 每次 source 都会重新 mktemp ⇒ 采纳实现者「冻结已解析路径使 env 幂等」，否则后续 Task 会指向空目录 — 若错：T5–T8 全部找不到 profile。
44. 新增 Step 1b 运行既有 `ensure_ufa_rules_db.py`（seed 后 UFA 规则为 0，会硬失败 T7 巡检）＋**用 env 关掉文件夹扫描器以保护 Owner 真实 Desktop 目录** — 两者均采纳，后者是必要的安全动作 — 若错：T7 巡检必红；或后端扫到 Owner 真实文件。
45. ⚠️ 三项控制器亲验闭合 — `数字员工/backend/.env` mtime 仍 **Aug 17 18:10:27 2026**（未被覆盖）；acceptance 库 alembic current = **c7e3b9a1d402 (head)**；`diff -r` T3 consumer/agents vs 隔离 profile/agents **空**（四包逐字节相同）；CLIENT_KEY 与 REVIEWER_KEY 认证健康端点均 **HTTP 200** — 若错：无。
46. **计划排序缺陷修正** — 原 T5 Step 3–5（上传/跑 @fund-compliance 确认翻页/数据丢失负例）需要已启动的桌面应用与 CDP，而启动应用在 T6 ⇒ **T5 只做 Step 1–2（生成器 + 结构验证）**，Step 3–5 移入 **T6 Step 7b**。已回写计划正文并重抽 T5/T6 brief — 若错：T5 在无应用环境下无法执行翻页验证，会假报或卡死。
47. ⚠️「persona 纯文本白名单分页补充（0→8365→16791、第一页零命中）**不在任何已提交产物中，且已提交脚本不可复现**（verify_docx 走未过滤列表，无白名单开关）」→ **carry 到 T6 必须在 persona 路径上重新推导**。这是负例成立的前提，不能只靠 scratch 补充 — 若错：负例建立在未验证的分页边界上。
48. ⚠️「17 条 ZIP 相等与三次运行内容 hash 只在回执、/tmp 结构 JSON 在 diff 外」→ 由控制器独立 DOCX 量测覆盖（标题/字节/表格/禁用词计数），闭合 — 若错：无。
49. **T6 拆两波派发**（计划仍是一个 Task）——T6 含 7 个真机项 + CDP 通道搭建，按 150 轮截断常态单次派发极可能截断。波1 = Step 1–5（起临时构建 + CDP + 第 1/2/3/4 项）；波2 = Step 6/7/7b（第 5/9/8 项）。两波共用同一 brief 与同一运行中应用 — 若错：单次派发截断丢失后半证据。
50. **salvage 现有应用实例，不重启**——基础设施（启动 + CDP + 正确 profile）已真实就绪，重派者直接 attach pid 81584 / CDP 9333 — 若错：无（重启反而丢失已就绪状态并再烧轮次）。
51. **根因＝未复用现成 harness**。仓库已有 `dsh-plugin-huaanwork/scripts/huaanwork-accept-three-packages.mjs`，其 `:620-684` 是完整的 CDP attach 实现（`/json/list` 过滤 type==='page' → webSocketDebuggerUrl → WebSocket → `Runtime.evaluate`）。重派者**禁止新建 launcher / log sink / CDP 客户端库**，只允许内联一个 ≤40 行的 Runtime.evaluate 助手，轮次必须花在验收项上 — 若错：再次 150 轮截断。
52. **波1 再拆细**：波1a = 第 1+2 项（一次团队真跑 + 该次回写回执逐条核对，二者同源不可分）；波1b = 第 3+4 项（档位边界 + 403 降级，各自独立跑）。波2 仍为第 5/9/8 项 — 若错：单次范围过大再截断。
53. **采纳实现者对 acceptance 库的两处附加 fixture 改动**（insert fund 007213 + append auditor1 allowlist）。理由：`FUND_REQUIRED` 422 是**正确的授权行为而非缺陷**（`integration_service.py:575-583` 要求基金存在且在用户 allowlist），T4 种子只是没含该基金；改动是**附加**、落在隔离 `phase2_acceptance` 库、未改源码/.env/未重启。第1/2项判定维持 PASS。**但必须在证据中显式登记为环境 fixture 改动**，不得写成产品自然行为 — 若错：Owner 若认为不应为该真实报告补基金，第1/2项须改判 BLOCKED。
54. **C/D 两份回执是操作者导向探针**（DB 预设状态 + 因 `expert_team_dispatch` 仅首轮可用而走普通 `@fund-reviewer`）。采纳为合法探针方法，但证据必须披露**这不是团队自然跑出的结果** — 若错：把人为预设状态误读为产品自然产生 reopened/eliminated。
55. `INTEGRATION_WEB_BASE_URL=""` 纯文本降级子项需 `APP_DEBUG=false` ⇒ **批准一次受控后端重启**加该 env 跑该子项后还原（隔离 acceptance 实例、可逆），归**波1b**执行；波1a 记 BLOCKED 是诚实的 — 若错：重启影响 T7/T8，故要求跑完还原并复验健康。
56. **实现者 Concern 3 是承重发现，carry 到波2**：artifact 自报 fund-typo 第二 lane 反复失败 ⇒ **双盲已降级**，不得因存在 d=2 子会话就推断双盲成立。波2 第9项必须查实际 lane 派发与失败原因，若确未成立须如实报「深度不足/双盲未成立」 — 若错：把单 lane 结果冒充双盲通过。
57. **Important F1 成立且承重** — 探针「真实读全 50 节」是纯断言，而它是把 D 的 eliminated=1 与第8项数据丢失负例区分开的**唯一依据**；探针指令只描述逐字重放未描述读正文。裁定必须解码会话日志取真证，**三种结果都要如实写**（翻页证实 / 未翻页则改述来源并披露 D 与危险载荷同形 / 日志已清理则记无法复核并降级断言）。禁止无证据维持原断言 — 若错：把危险载荷当安全反证，第8项负例必要性被掩盖。
58. **Important F2 成立** — 全部原件只在易失 /tmp，计数/rejected[]/issues[] 动作字段/DB 快照本不含敏感文本却未入仓；DB 旁证连命令与退出码都未进台账。裁定追加「脱敏计数提取（可机复核）」节，DB 只读补取须标明是修复轮补取 — 若错：scratch 删除后两项 PASS 无法独立复核。
59. 8 条 Minor 全纳入本轮（均证据完整性/耐久性，无需重跑真机）：并行证据粒度（秒级同刻不证同块）、改用字面 PENDING/BLOCKED token、补 R1/R5 免责句、双盲降级独立小标题+解释「派工4/失败0」是成员级不含 6 条 d=2 lane、全列 6 条 href 并解释 6vs5、记 C/D 走普通 @fund-reviewer 的原因（expert_team_dispatch 仅首回合）、5 秒重试间隔的会话 id 与归因、夹具 INSERT 占位与明文基金名口径不一致。
60. **时间窗** — 原件只在 /tmp，故修复轮**先做 F1 日志解码再做文字修补**；禁重跑真机主链（已 PASS，重跑浪费轮次且可能改 DB 状态），DB 补取限只读 — 若错：原件被清理后永不可复核。
61. **新发现产品缺口（非本计划引入）** — fund-reviewer 包缺 TOC 工具 ⇒ 模型无法核实章节 id 全集，persona 的 `scanned_section_ids` 完整性前置在实践中靠猜。这与第8项数据丢失负例同源，**须由 T9 登记入债表**，并把第8项从「必跑」升级为「承重必跑」 — 若错：过度声明 scanned 可触发服务端批量置「已消除」的数据丢失路径。
62. **Important 1 成立** — 控制器亲验 `bridge-core.mjs:12` 的 fund-typo 白名单**只有 get_sections_toc/get_sections_text**，无本地抽取/上传工具 ⇒ **不存在可证的工具级 DOCX 门控**；观测到的拒绝是宿主对 bash 的自动拒绝（approval/policy=never(delegation)），非产品 ask 档门控。裁定改标 PASS（结果层）/机制未证、删 ask 因果句、写明白名单事实；规格 :883 的「本地 DOCX 在 ask 被拒」在本产品只能是 **persona 级拒绝**，本次未独立证明 ⇒ 标 PENDING — 若错：把宿主自动拒绝误当产品档位门控通过。
63. **Important 2 是计划自身加码，撤销** — 控制器亲验规格 `2026-12-13-…-packages.md:884` 原文只要求「完整终审仍交付」，**无 Artifact 要求**；「终审 Artifact 完整」是本执行计划 :688 自行加码。以规格为准 ⇒ 独立 reviewer JSON + 聊天交付**满足规格**，第5项判 PASS（规格口径），但须显式披露非团队 Markdown Artifact，团队级 403 Artifact 行为标 PENDING。已同步改掉计划 :688 — 若错：以计划加码误判规格判据未达。
64. 纳入 8 条 Minor（空 base 归因：integration_urls.py:21 使 ""与未设不可区分⇒改述「生产态无 base 降级」；文本编号格式是提示词指令产物非 persona 规则；DB 基线时刻晚于两探针故覆盖窗口须写明；声明窗口漏两时刻；6/5 vs 4/4 计数与「逐字同构」未对齐；补逐字可复跑命令；引用路径补 dsh-plugin-huaanwork 前缀；补 ask 为生产推荐档位）。延期 3 项 PENDING（团队级 403 Artifact、persona 级 DOCX 拒绝机制、无指令时文本编号）。
65. **第9项判「双盲未成立（结构性产品缺口）」，不在本计划内修产品**。这是既有设计缺口（C4 v1 刻意不挂孙代运行时附件），非本支引入。两个修法方向（给孙代挂 MCP vs 把双盲移到 depth-1）属**产品裁定，须 Owner 拍板**，由 T9 登记入债表并在末尾 Ruling 汇总里 surface — 若错：擅自改 C4 会扩大血缘安全面。
66. ⚠️3（HEAD 的 whitespace exit 只在 scratch）控制器已亲跑 EXIT=0，闭合。
67. ⚠️1（已提交 lane 扫描器不输出 3 条 call_host_tool 拒绝文本/7 段推理流/15 字节 findings 体，易失性警告只在 scratch）与 ⚠️2（sudo -n 拒绝与免 bridge 自连对照未存文件、自标形式重建）→ **并入波2b 趁 /tmp 尚在时闭合**：扩展 lane 扫描输出拒绝计数与 body 形状/长度列、把自连对照存为第三个已提交助手 — 若错：原件清理后这些承重观察永不可复核。
68. **F1 成立** — 末页「结论覆盖」PASS 超出提取件（只证 sec7 被读取+声明，未证结论带 sec7 发现）。裁定扩展提取器输出 per-issue section_id 计数 + sentinel_in_final_text 布尔并重跑；拿不出就降级为「retrieved+declared 已证／结论覆盖未取证」并撤回 R:1598 — 若错：把读取覆盖误当结论覆盖。
69. **F2 成立** — 第8项(c) 承重机检是内联 heredoc，仓内无法再生 persona 前置对照，/tmp 清理后退化为纯转写（正是 D1/D2 受命消除的失效模式）。裁定持久化为 EV sibling 脚本并从 E3 引用 — 若错：brief 强制要素不可复核。
70. **F3 成立** — D2 helper 硬编码 8443（该端口无 ULA listener），而 2a 对照跑在成功绑定的 ULA listener 端口 59701 ⇒「等价可复跑」言过其实。裁定 port 改 argv + 写明须先 bind，然后重跑 bound listener 或改述为「无 listener 变体」。BLOCKED 判定本身成立（ETIMEDOUT 非 ECONNREFUSED 仍指路由黑洞）— 若错：承载 2a 因果声称的实验仍不可复跑。
71. 纳入 7 条 Minor（正例 Bridge stderr 缺失须查 sink 或标 PENDING、neg usage 漏 W2B_REPORT_ID 与结构 JSON 前置、pages 打印漏 report_id、「逐值一致」实为长度相等、「同一文本」由长度推定不成立、2a 校准实为**确认**非纠正且误引目标、**sec4 也被过度声明只读约 65%** 加强发现）。
72. **M8 延期** — 「批量置已消除」只在 n=1 实证，批量性靠 external_issue_writer.py:574-577 集合式 UPDATE（评审已核）。再种 2–3 行会留更多未回滚副作用，代码级集合语义已足；须明写「n=1 实证 + 代码级集合语义」 — 若错：规模声称被误读为多行实测。
73. **T7 拆两波并由控制器管理 51 分钟计时** — R4 要求真等 51 分钟拿真 schedule；子代理若自行等待会轮询烧轮次（前次 150 轮截断教训）。T7a＝CDP 注册两条 + 核三字段 + 改 cron `* * * * *` + 手跑负例与通知观察 + 确认首次真 schedule；随后**控制器起后台计时**，到点派 T7b 验 50 条窗口并改回 hourly — 若错：无（计时由控制器承担，子代理只做可立即完成的工作）。
74. **I-1 采纳评审处方，并入波b 执行** — 「GUI 显示下次运行」只存在于 `AutomationsView.tsx:1375`，在编辑弹层内**且 gated on `saved`**（:1373），故开弹层不够、必须在其中发生一次保存。波b 的 Step 7「改回 hourly」**改为经编辑弹层保存**（CDP 驱动 UI），使 savedNextRun 渲染并捕获文本 ⇒ 零额外成本关闭 I-1，**不需 Owner 豁免**。**禁止波b 用另一次 update 路由调用敷衍关闭** — 若错：brief 字面判据仍未满足却被记 PASS。
75. **T7a 的修复轮并入 T7b（波b）**，因波b 本就要改同一份回执并做弹层保存；9 条 Minor（创建时快照与切换后快照混排、每日任务误标 hourly→weekly、截断冒充逐字、负例命令用 basename 在 /tmp 不可解析、error output 过度脱敏致「退出码1」不可验、六个 /tmp 探针未入仓不可重建、安装器证据转述非引用、两提交只记一次门禁、每日 lastStatus=error 残留未列入副作用清单）一并在波b 落地，**须赶在 scratch 删除前** — 若错：耐久件精度与可复跑性缺口随 scratch 消失。
76. 窗口证据由控制器亲取并记于本 ledger；**T7b 须把这份计数与时间戳落进已提交回执**（/tmp 易失），并复跑一次确认仍是 50 — 若错：窗口证据随 /tmp 清理丢失。
77. T8 仍在跑，按「禁并行实现者」**等 T8 完成再派 T7b**；期间 cron 继续跑不影响（文件已封顶 50）— 若错：无。
78. **T8 自报曾删除渲染进程自有 window.fetch（EXIT=2）并用隐藏同源 iframe 包装恢复，残留至页面重载** ⇒ 裁定 **T7b 第一步先 CDP Page.reload 清残留并复验 fetch/RPC 与调度仍在累积**（自动化跑在 host 不在 renderer，重载不扰调度）；该环境突变交 T8 评审席判是否污染测量 — 若错：后续 CDP 探针在残留态下取到失真结果。
79. **F1 成立** — 回执:100 把唯一真实模型负例写错：真实顺序 `bash,bash,web_fetch,bash`；审批拒绝属**第三次 bash**（callId aeb217b5）非 web_fetch；web_fetch 由**白名单策略**拒；**第一次 bash 是灾难性命令硬拒绝（curl/wget）＝网络外联尝试，不是找本地法规文件**。错误归因会把 fail-closed 功劳记错守卫并误导后续建议（report §12.2 提议收紧已生效的白名单）。裁定改回执为实测顺序+逐次守卫+**写明拒绝执行者**（R7 要求），网络外联尝试须如实写不得美化；**两个判定不变** — 若错：唯一耐久记录失真，安全观察被掩盖。
80. 纳入 10 条 Minor（DOM 字符数 124/58 vs 实际发送 107/41 差 mention 前缀、虚构正则无留存工件须内联且限定只覆盖条文号、S1 三时刻须内联+复验经包装跑故无法发现包装自身回归+restore 只重写字符串入参、件3 GUI 芯片无原始输出、8 条中 6 条省略 sha256 且 manifest 那条自指故对齐实为 7/8、**探针诱导未披露**（提示词明令调用 kb_search）、**「下一条生效」正向路径未观测须 PENDING**、耐久指针指向将删 scratch、S3 候选漏记 observer 排除、命中只 exercised 一条笔记+manifest.json 被算知识命中）。
81. T7b 仍在跑，按禁并行实现者**等 T7b 完成再派 T8 修复轮**；M4 的 DOM 补取不得与 T7b 抢渲染进程 — 若错：两个实现者同时操作同一渲染进程互相污染。
82. T7b 指出控制器先前窗口条目**时间标签自相矛盾**，核实成立并纠正：计时器快照在 **20:35:14** 读到 `last_startedAt=1797683692278`（＝**20:34:52**）；控制器随后另一次活体 recount 读到 `1797683992288`（＝**20:39:52**）。先前 ledger 把后者的值标在 20:35:14 名下 ⇒ **两次测量混标**。以 T7b 的三次独立读数（21:28:07 / 21:32:00 / 21:35:39）为权威窗口证据 — 若错：窗口时间线失真。
83. **≥51 已由「首条运行被挤出」独立证明，无需估算** — 钉住的首条 66cf7ac2（startedAt=1797680692182）确不在保留 50 行内，且 50 行全部 ≥1797683992288 ⇒ ≥51 次不同 append。**105 只是均匀节奏估算**，而波a 行证伪被逐区的均匀性（28,400ms / 91,603ms）；**观测并集＝99 次**（控制器窗口 50 ∪ 波b 窗口 50，共享恰 1 行）。T9 须以「≥51 已证 + 99 次观测」为准，105 仅作标注估算 — 若错：把估算当实测规模。
84. **复评证伪实现者的「守卫 #1/#2 字面量定位不到」声称** — 两者逐字在 `packages/huaanwork-policy/src/decide.ts:37-38`（REASON_SHELL_HARD_DENY）与 `:39-40`（REASON_SHELL_METACHAR），:233/:239 分派，package.json:14 声明为 workspace，由 policy.ts:6→:161→:164 到达。实现者搜索范围窄了一层。缺口本身是诚实记录（未猜锚点、回执无此声称，只在未提交 report），但**负面搜索断言错误、「vendored runtime」推测须撤回**，T9 补这两个锚点 — 若错：把可定位的守卫误记为不可定位。
85. **不执行 finishing-a-development-branch 的合并/推送流程** — push / PR / 向上合并未获授权（见授权边界裁定），止于本地提交并报告裁定 — 若错：无。
86. **保留本工作区不删除**（偏离 SDD「终审干净后 rm -rf workspace」）— 依据 M6 先例「ledger 作为证据档保留」，且 85 条 Ruling 与逐 Task 取证只存在于此，删除属不可逆操作；用户可另行决定删除 — 若错：留下 git-excluded scratch 目录，无正确性影响。
87. 终审 8 条 Minor 全部**park 并记延期**（triage 判必修＝无），不开最终修复波 — 若错：打磨项随船，均已登记可后续处理。
88. **控制器起后台计时 bafrv1azh**，目标 = 起点 + 52 分钟（覆盖 51 次 1 分钟 cron + tick 粒度），到点自动数 runs.jsonl 行数与显式 schedule 计数并通知；期间不派子代理等待 — 若错：无。

## 八、证据索引

| 类别 | 路径 |
| --- | --- |
| 执行计划 | `docs/superpowers/plans/2026-12-19-fund-report-phase2-acceptance-execution.md`（未跟踪，尚未提交） |
| 验收证据 §7 | `docs/evidence/fund-report-phase2.md`（§0–§6 冻结，§7 纯追加 317 行，已字节级自证） |
| 债务登记 | `AGENTS.md` 债表 line 72 收窄 + 10 新行 |
| 逐 Task 回执 | `docs/evidence/receipts/phase2-{pwsh,pwsh-redirect-fix,pwsh-redirect-fix-recheck,m2-signing,backend-setup,multipage,fullchain,automation,kb,m2-darwin-rerun,final-gate}-2026-12-19.txt` |
| 可复跑助手 | `docs/evidence/receipts/phase2-fullchain-2026-12-19/`（8 个）、`phase2-automation-2026-12-19/`（13 个） |
| ledger / brief / report / 评审包 | `.superpowers/sdd/2026-12-19-fund-report-phase2-acceptance-execution/`（git-excluded，保留为证据档） |

## 九、未执行事项

- **push / PR / 向上合并（main、父分支）未授权、未执行**，止于本地提交。
- 工作树仍只余上一会话遗留的 `2026-12-19-fund-report-phase2-code-review.md` §十二 未提交改动（+63/−1）与本执行计划未跟踪文件，**全程未纳入任何提交**。
- 四个结构性缺口**未修产品代码**；修法方向待 Owner 裁定。（**2026-12-20 就地更新：本行已过期——Owner 已裁定并落地修复，见 §十。本行保留为 2026-12-19 当时的状态记录。**）
- `deepseek-harness` 子模块零改动（porcelain 空，pin `1600d8a1e1`）；核心 `src/` 除既有 C4/policy 设计外未被本计划触碰。
- 容器 `audit-postgres`/`audit-redis` 已 `docker stop` 恢复；app pid 81584 与后端 pid 97060 按指示留运行。

## 十、2026-12-20 四缺口修复（Owner 裁定后落地）

> 触发：Owner 携外部模型（Grok）对四个缺口的处理意见要求「看看是否合适，如果合适，采纳并修复」。控制器逐条对源码核实后采纳，并对两处归因做了校准、对一条方案做了反证。本节记录裁定、改动与校准；**真机复验结论另见 §10.4**。

### 10.1 新增 Owner 裁定

- **R8（缺口 2 机制）**：服务端完整性守卫采用**内容型**——消除前复检旧行原文引用是否仍在当前章节正文，仍在或无法核实则拒绝消除并计入新字段 `preserved_stale`。**不采用**状态型读全追踪（读侧零写入、读写可合法用不同 Key、`agent_run_ref` 只在写请求、MCP 无状态 ⇒ 需新建 run 关联与读侧持久化，代价高一个量级），**不采用**读全回执令牌（改线上契约、挤占同一 24,576 B 包络、单页起始 `offset>0` 时回执不健全）。
- **R9（缺口 4 方向）**：采用**方案 B**——成员自己翻页读全正文后逐字内联给两个 lane，lane 为纯文本审查员。**C4 不动**，血缘安全面不扩。
- **R10（探针范围）**：**重建底座并跑全部探针**（`/tmp/fa-*` 已全删、app/后端进程已不在、Docker daemon 曾未运行）。
- 缺口 1 采用评审 `P2C-M1` 原文给出的**另一分支**（挂 TOC），缺口 3 采用「不做工具级门 + 改述规格 + 补独立探针」。

### 10.2 对 Grok 意见的校准与反证（均经源码逐字核实）

1. **缺口 1 的措辞校准（部分采纳）**：Grok 指出「省略 `section_ids` 时 `get_sections_text` 返回全部章节，模型并非绝对拿不到 id」——**前半句属实**（bridge 入参 required 只有 `report_id`；`integration_sections.normalize_section_ids(None) → None → selected = list(sections)`）。**但 `_content_payload` 只在 `lo < hi` 时产出 item ⇒ 空章节永不出现在正文 items 里**，故「章节 id 全集」仍不可得，评审原句对「全集」成立。该事实**加强**而非削弱挂 TOC 的必要性。
2. **缺口 1 不构成推翻既有裁定**：`P2C-M1` 的修复方向原文是「从 reviewer 提示词删掉 TOC 句，**或**把 `get_sections_toc` 加入 reviewer 工具集」，实现者选了删除分支，其降级理由「`scanned_section_ids` 的完整性前置也不依赖 TOC 工具」**已被 2026-12-19 真机证伪**（声明 50 实读 36、含不存在的 `sec50`）。本次取另一分支。
3. **缺口 3 的归因：控制器先前的校准过强，现已按真机实测撤回**。成立的一半：上游对**每个被派发子会话**一律钉死 `approval/policy=never`（`deepseek-harness/packages/subagent/subagent/src/child-agent.ts:253`，注释逐字「the approval policy is pinned to `'never'` regardless of the parent's own policy」；`packages/interaction/user-approval/src/index.ts:275` 在任何 answerer 之前确定性返回 `rejected`），桌面侧 `src/` 内 `permissionPresets` 0 命中、不设会话级 sandbox override ⇒ **钉死本身与 `guard_mode` 无关**。**被证伪的一半**：控制器据此推断「可观测的拒绝与档位无关、D9『仅在 smart/full 档可用』结构上可疑」——**过度外推，撤回**。三档真机实测（§10.4）表明：钉死只拒「ask」，而**是否 raise ask 才由档位决定**。ask 档 bash 会 `approval/asked` → 同毫秒 `decided:rejected`；smart/full 档 bash 根本不 raise ask，`textutil` 真跑成功（smart 档 `wc` 得 380 行 / 15,656 B）。故 **D9 原文「仅在 smart/full 档可用」在效果上成立**，评审原句「不是产品 ask 档门控」也不够准确——它确实是档位相关的拒绝，只是实现为「审批钉死 + 档位决定是否 raise ask」，而非 DOCX 专属工具门。另 smart 档仍拒 shell 元字符（桌面 `huaanwork-policy` 自己的护栏，与上游审批是两层），full 档放行。
   **Grok 第 3 条的剩余前提也被证伪**：「即使 bash 被放行，persona 仍拒绝」——smart/full 档 bash 放行后模型**并未拒绝**，而是照常 `textutil` 本地提取并审校。persona 的拒绝提示是**档位条件的**，不存在独立于档位门的第二层 persona 拒绝。因此「补一次独立探针证明 persona 级拒绝」这个目标本身不成立，应改为登记「persona 提示随档位降级、不是独立防线」。
4. **缺口 4 的首选方案反证（不采纳「收到 depth-1」）**：C4 分支条件是「未命中包请求与 legacy + 父会话在血缘表」（`skills.ts:1159-1164`），**不按数字深度判定**；附件只在包分支挂（`skills.ts:1106-1117`、`agent-package/host.ts:1738-1741`/`:1170`）。根会话派出的**普通** subagent 同样没有包附件 ⇒ 单纯把 lane 移到 depth-1 仍是 0 个 `mcp__*`。要真拿到 MCP 只能把 lane 变成团队成员（改 roster + 编排 + 结果引用回传，受成员上限 8 / 单成员信号量 1 / maxParallel 2 约束，并破 `fund-audit-team.spec.ts:178-201`）。另核实：双盲 fan-out **本就是提示词驱动**（`fund-typo/skill/SKILL.md:24`），产品 TS 无 lane 实现；lane prompt **无长度上限**（32/64 KiB 上限只管 persona）；`NO_ACTION` 是**模型流层守卫**（`model.ts:319-341`：两次尝试后仍无工具调用且正文 ≤40 字），与 findings 是否为空无关。

### 10.3 已落地改动（代码 + 规格 + 测试）

| 缺口 | 改动 | 门禁 |
| --- | --- | --- |
| 1 | `bridge-core.mjs` reviewer 白名单加 `get_sections_toc`；persona/skill 改为「先 TOC 取权威 id 全集与 `char_count`，再据此核对已读集合，不得凭记忆补 id」；四份 `server.mjs` 重分发；计划 :480 mandate 与两条钉死断言翻转（新增 `TOC_MOUNTED` 常量，避免误把 reviewer 并入多问题 envelope 判据） | 7 个 fund-audit 套件 **228 passed**；内核 **25,506 B** < 25,600 |
| 2 | 后端 `_stale_row_may_be_eliminated` + eliminate 块改为逐行复检；`ExternalIssuesWriteResult.preserved_stale`；`_cap_write_result` 与 `audit_logs.new_value` 同步带该字段；MCP 工具描述与 `scanned_section_ids` 描述改述；bridge outputSchema 加 `preserved_stale:i`；reviewer persona/skill 回报契约加该字段与「非 0 时逐条说明」 | 后端 writer/MCP/HTTP/envelope 四套件 **130 passed**；TDD 四态（RED 3 条 → GREEN → 审计日志 RED `KeyError` → GREEN） |
| 3 | 设计规格 D9、`fund-typo` 包表行、验收第 3 项、设计验收行全部改述为派发级钉死口径；`smart/full` 可用性标 PENDING | 文档改动，无代码 |
| 4 | `fund-typo` persona/skill 改为成员读全后内联、lane 纯文本审查员（禁 MCP/禁本地派生物/禁自派 subagent）；`RULES_SYNC.md` 新增「刻意偏离，不同步」行并对齐日期改 2026-12-20；计划 :483 与验收第 9 项判据改述 | 新增 B 契约断言先 RED 后 GREEN；内置 `typo-check` **零改动**（`git status` 该目录空） |

**桌面全量门禁（改动后亲跑）**：`env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS NO_COLOR=1 FORCE_COLOR=0 corepack yarn check` **EXIT=0**（直取 `$?`）。汇总行集合：market 13 文件/303、huaanwork **373 文件 passed | 4 skipped (377)**、**6199 passed | 14 skipped (6213)**、market-server 14/244、update-server 5/88、catalog-server 7/112；16 个 `node --test` 块全部 `# fail 0`。较 T9 的 6198/6212 恰 **+1**，即新增的 B 契约用例。`build-fund-audit-packages.mjs --check` EXIT=0，四包同 SHA-256 `d5d7962f…78ec22`、**25,506 B** < 25,600。子模块 pin `1600d8a1e1` 未动。耐久回执：`docs/evidence/receipts/phase2-gapfix-gate-2026-12-20.txt`。**文档与探针回执全部落盘后已第二次全量复跑，`GATE2_EXIT=0` 且五个包计数与第一次完全同值**（无 flake、无文档门禁回归）；`node scripts/check-whitespace.mjs` 直取退出码 0（覆盖本轮新增的未跟踪回执，`git diff --check` 不覆盖未跟踪件）。

**既有红（非本次回归，已在 base HEAD `7ccbbed` 的独立 worktree 复现证明）**：后端全量 **EXIT=1**，`2 failed, 2033 passed, 33 skipped`——`test_h1_h2_fix.py::test_reports_router_line_count_reduced`（`reports.py` 896 行，断言 <800，纯静态行数）与 `test_robot_channel_l_sse.py::test_detail_followup_without_marker_falls_through`（`robot_chat_message` 外键违例 + 真 LLM 401，环境依赖）。两条在不含本次任何改动的 base 工作树跑同样用例同样失败，工作树已清理。**不声称后端全绿**；既有红未修，属另行 triage。耐久回执：`docs/evidence/receipts/phase2-gapfix-backend-gate-2026-12-20.txt`。**注意：后台管道通知的 exit 0 是 `tail` 的退出码，不是 pytest 的；判决以直取的 `$?` 与汇总行为准。**

**内容型守卫的已知语义后果（刻意接受，非缺陷）**：
- 它**不验证「是否读全」**，只验证「消除的语义前提是否成立」。若某旧行的引用确已离开正文，即使调用方谎报已扫，消除仍会发生——但此时消除本身是正当的，故不构成数据丢失。反之，引用仍在正文时一律拒绝消除，这正是已实测负例的封死点。
- **合法消除会被收窄**：若某问题靠「别处新增披露」等方式解决、而原引用句仍逐字留在正文中，本守卫会拒绝自动消除，须由人工在工作台处置。这是保守方向的刻意取舍（宁可留待处理，不可误消除）。
- **无法核实一律 fail-closed**：缺引用、引用短于 8 字、章节已不存在、`full_text` 非字符串 ⇒ 保留。历史上由本 writer 写入的行都带 ≥8 字 quote（写入侧 Quote Gate 强制），故该分支主要影响手工种子行与历史遗留行。
- 重提取会**原位重建同一 Report 行**的 `parsed_structure`，故「引用消失」可能只是重解析产物；本守卫只把它用作**拒绝消除**的依据方向之外的放行条件，不用它证明问题已解决，方向是保守的。

### 10.4 真机复验（R10）

底座已重建：Docker daemon 起、`audit-postgres`/`audit-redis` Up、alembic 升至 head `c7e3b9a1d402`、`ensure_ufa_rules_db.py` 跑过（UFA 2149）、新铸 `fa_auditor`/`fa_reviewer` 两把 Key（**level 1 不能持有 `issues:write_external`，回写必须用 REVIEWER_KEY**）、后端 pid **28200**（TLS `https://127.0.0.1:8443`，无 `--reload`，改代码后已显式重启）、健康 200 且 `llm_mode=zero_llm`/`scanner_configured=false`。四包以**新 persona/skill 字节**重签名 **verdict=PASS**（4/4 `digestMatch` 与 `sourceDigestMatch` 均真，keyId `033e58c1…`，consumer 已启用）。隔离 profile 组装于 `/tmp/fa-accept/dsh-home/profiles/desktop/`，`guard_mode:"ask"`，模型沿用既有外部模型（**R3 override 继续适用**）。app 以 CDP 9333 起，page target 就绪。

**环境 fixture（非产品自然行为，须登记）**：新增两个验收用户 `fa_auditor`/`fa_reviewer`；`fa_auditor.allowed_fund_codes` 追加 `007213`（UPDATE 1）；`fund` 表 `007213` 原已存在故未插入；真实季报副本已 `cp -p` 进 `$WORKSPACE`（sha256 与原件一致，原件未动）。

**残余风险（沿用 T4 口径，未消除）**：`UPLOAD_DIR` 仍指向 owner 真实上传目录（`.env` 不可改）；`/tmp` 易失；证书 7 天有效。

**探针 verdict**：

- **缺口 2（内容型守卫）＝PASS，HTTP 与 MCP 两条真实传输均已实测**。回执 `docs/evidence/receipts/phase2-guard-probe-2026-12-20.txt`（588 行）+ 可重跑脚本 `phase2-guard-probe-2026-12-20/guard_probe.py`；**控制器独立复跑**另落 `phase2-guard-probe-recheck-2026-12-20.txt`（579 行，新造件、新 `report_id=4d2e4749-482a-4e38-8ded-a0ae7f0d1a45`，非重复读数），10 项全 PASS：
  - 造件器 exit 0 / `RESULT=PASS`，正文 59,181 B、7 章、**3 页**，偏移链 `0 → 8774 → 17705 → null`，第 1 页只含 sec1–sec4；
  - **负例**：只读第一页却声明 sec7 ⇒ `eliminated=0`、`preserved_stale=1`、`rejected=[]`，Row A 仍「待处理」，`audit_logs.new_value.preserved_stale=1`；
  - **正控（使负例非空跑）**：引用确已离开正文的 Row B ⇒ `eliminated=1`、`preserved_stale=0`、B 转「已消除」而 A 仍「待处理」；
  - **fail-closed 控**：无 quote 无「原文引用:」标记的 Row C ⇒ `preserved_stale=1`、`eliminated=0`、C 仍「待处理」；
  - **MCP 传输腿**：真实 `POST /mcp` initialize + tools/list（13 工具）+ tools/call ⇒ 同判定，**非 PENDING**；
  - `backend/.env` mtime 前后一致 `1786961427.0303705`。
- **缺口 1（reviewer 挂 TOC）＝PASS，且为自主行为**。回执 `docs/evidence/receipts/phase2-gap134-probe-2026-12-20.txt` §2。提示词逐字只有「@fund-reviewer 报告 ID：001d77cf-…」，**未指令调 TOC、未给章节数或 id 列表**。子会话 `c0998783`（depth=1）自主调 `get_sections_toc` 1 次；TOC **50 节（37 有正文 / 13 空）**与 12-19 查库结论一致；正文翻页 4 次全部到 `next_offset=null`、实读 37 节；两次回写各声明 **37 个 id，恰等于 TOC 非空集且等于实读集**，虚构 0 / 过度声明 0 / 漏声明 0。与修复前「声明 50 实读 36、含不存在的 `sec50`、漏 `sec_front_matter`」直接对照 ⇒ 缺口 1 已封死。
- **缺口 4（双盲方案 B）＝ESTABLISHED（按改述后的判据）**。回执 §3。成员 `951943e1`（depth=1，ask 档，`@fund-typo` + report_id）派 2 条 lane：`b3f5892a` / `c315c0e5` 均 depth=2，prompt 各 **10,314 / 10,375 字符且 37/37 节正文全内联**，各自 `request/header` 的 `mcp_count=0`（**方案 B 下为预期，非降级**），各自 `turn/end completed`，各自产出覆盖 `responsibility_range ["1","37"]` / `lines_checked=37` 的结构化 JSON（reasoning 13,392 / 5,453 字符）⇒ 两侧都真的扫了同一份成员取回的正文且互不可见。成员终稿 `scanned_section_ids` 恰为 37 个非空 id、`issues:[]`、`notes:"未发现确定错误"`。与修复前「10 lane 0 个 `mcp__*`、0 次 bridge、9 条 `NO_ACTION`」根本不同。
  **诚实限定**：两侧 `findings` 均为 `[]`，是真实季报的合法零发现，**不得声称双盲检出了错别字**；判据是「各自独立产出覆盖内联范围的结构化裁定」。非空发现的正控来自**另一条路径**（smart 档本地 DOCX 运行的 lane `152982ca` 产出 line 371「备查文件目录」重复标题的真实 finding），只用于排除「lane 结构性无法产出发现」，不是同一次运行。lane 模型面仍广告 22 个工具而执行期会拒，本波未收窄（独立产品改动，未授权）。
- **缺口 3（DOCX 档位机制）＝三档全部实测，结论与控制器先前校准相反**。回执 §4。三档 depth-1 子会话都带 `sandbox/mode=workspace-write(delegation)` 与 `approval/policy=never(delegation)`；**ask 档** bash raise `approval/asked` → 同毫秒 `decided:rejected` → `isError=True`「the user rejected tool "bash"」，模型终稿 `issues=[]` 且 notes 给出「档位降级…请切换 smart 档…或先上传拿 report_id」；**smart 档** bash 不 raise ask，`ls -la`/`mkdir`/`textutil -convert txt`/`wc` 全部真跑成功（`wc` = 380 行 / 15,656 B），但含 `;` 的命令仍被桌面 `huaanwork-policy` 元字符护栏拒；**full 档** 连 `; | 2>&1` 也放行，`textutil` 与 `perl` 扫描均真跑。⇒ **D9「仅在 smart/full 档可用」在效果上成立**，控制器「结构上可疑」的推断撤回（见 §10.2 第 3 条）。**Grok「即使 bash 被放行 persona 仍拒绝」被证伪**：smart/full 档模型照常本地提取审校，persona 拒绝提示是档位条件的，不是独立第二层防线。
- **探针执行方式披露**：首个探针代理在 **150 轮上限处被截断**，未产出回执。控制器 salvage 其已落盘的 25 个探针/提取脚本与活体会话日志，**亲自重跑提取器**重建回执，不是转述代理自报。代理遗留 `guard_mode=full` 与重启过的 app（pid 49537）；控制器已复位为 `ask` 并以相同 args/env 重启（新 pid **61980**），**活体读回经产品自身路由 `GET /huaanwork/settings` HTTP 200 证明 `guard_mode=ask`**，非只改文件。

**探针自身的两处偏差（已披露，非产品缺陷）**：① 造件器的 DB 直读分支在本环境 **BLOCKED**——它按库名 `auditdb` 判为 dev 库拒绝取词，而本机验收库恰好也叫 `auditdb`（这正是 T5 延期 Minor「`?dbname=` 可绕 dev 库拦截」的同一处守卫）；改用造件器自带 `--banned-words`，词仍来自同一张 `text_audit_rule` 的只读 SELECT（保证/稳赚），「每词一次、首现第 2 页及以后」断言不变，未自造生成器。② 首轮重跑因上一轮遗留夹具 C 与 B 同节导致第 6 步 FAIL，属**探针夹具排序缺陷**，已把 C 独立到第三个第 1 页之外的章节并加一条披露的基线归位 UPDATE，之后连续两轮全项 PASS。

**本轮新增环境副作用（全部披露，未静默回滚）**：合成报告 `aa98441d-60bf-4351-8469-8232c34c43fb`（探针）与 `4d2e4749-482a-4e38-8ded-a0ae7f0d1a45`（控制器复跑），各含审核产出 113 条 + 夹具 3 行（固定 UUID `a0e1d2c3-…-000a/000b/000c`，按固定 UUID upsert 并复位为待处理）；终态 A「待处理」/ B「已消除」/ C「待处理」；`write_external_issues` 审计行只追加不删除，故「回写审计行数」是累计值，单次判定只看该次最新一行。
