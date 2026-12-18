# 《定期报告 Phase 2（四智能体包、专家团与自动化接入）》实施计划评审意见（Plan Review）

- **日期**：2026-12-18
- **审阅目标**：[`2026-12-13-fund-report-phase2-huaanwork-packages.md`](./2026-12-13-fund-report-phase2-huaanwork-packages.md)（工作区全文，Task 1–6；本轮评审前 761 行，第二阶段就地修订后 799 行）
- **对照基准**：
  - 设计规格：[`2026-12-13-fund-report-digital-employee-integration-design.md`](../specs/2026-12-13-fund-report-digital-employee-integration-design.md)（v2.3 §1 D8–D11、§3.3、§4.2、§4.3、§5 Phase 2、§6 #5）
  - 规格评审：[`2026-12-13-fund-report-digital-employee-integration-design-review.md`](../specs/2026-12-13-fund-report-digital-employee-integration-design-review.md)
  - 前置计划：[`2026-12-13-fund-report-phase1a-deterministic-core.md`](./2026-12-13-fund-report-phase1a-deterministic-core.md)、[`2026-12-13-fund-report-phase1b-integration-workbench.md`](./2026-12-13-fund-report-phase1b-integration-workbench.md)
  - Phase 1b Owner 裁定：[`2026-12-14-fund-report-phase1b-code-review.md`](./2026-12-14-fund-report-phase1b-code-review.md) §14.6/§14.7（债 #13「待 Phase 2 实施」的承接依据）
  - 文档仓：`/Users/amonmiao/Downloads/cursor/智能办公平台/HuaAnWork-Desktop`，HEAD `0f9208ce7a`，计划自述源码核对基线 `bbe8026ca9`
  - 实现仓（Phase 1b 服务契约实跑地）：`/Users/amonmiao/Downloads/cursor/智能办公平台/数字员工`
- **评审方法**：三模型协作流水线（`code-review-primary` 初评 → `code-review-calibrator` 逐条裁决并就地修订 → `code-review-adversary` 对抗裁决）。三个阶段严格串行、原文传递。第二阶段直接修订了计划正文（`+57 / −19`），第三阶段只读反证。控制器（本文档作者）在汇总前独立复核了对抗阶段的承重结论与全部 `file:line` 引用，并补充核对了两个后端契约事实。
- **判定**：**`Request changes`（未达到可实施质量基准）。**
  - 阻断 **2** 项（`P2-I8` 响应包络、`P2-I9` 正文翻页契约），两阶段均漏检、**尚未修订**。
  - 已闭环 **7** 项（`P2-I1`–`P2-I7`），第二阶段已写入计划正文。
  - 不阻断 **8** 项（`P2-N1`–`P2-N8`）。
  - **0** 项要求推翻总体方向（非 NO-GO）：零改动核心运行时、单核 Bridge 四包分发、`fund-typo` 独立包、ask/smart/full 分档、`apiBaseUrl` 纯 origin + 固定前缀这几处选择都成立。
- **编号约定**：本轮使用 `P2-I*` / `P2-N*`，与同目录 Phase 1b Plan Review 的 `B-*`/`I-*`/`N-*`、Phase 1b Code Review 的 `P1B-I*`/`P1B-M*` 相互独立。每条在标题后标注三阶段原始编号，保证评审轨迹可追溯。

严重度口径（沿用本仓库计划评审先例，按本轮的安全与数据边界改写）：

- **阻断（I / Important，未修）**：按计划中的实现片段直接编码，会让自动化在合法环境持续误报，或让两个审校包在不完整正文上静默产出结论；执行者无论选哪种解释，都必然偏离计划或真实服务契约之一。
- **已闭环（I / Important，已修）**：规格点名的行为、上限或状态机在任务步骤里缺失或自相矛盾；本轮已写入正文，不再阻断。
- **不阻断（N / Minor）**：常量来源失真、表述与实际不符、mock 形态需补一句说明。不改变主链路是否可开工。

---

## 1. 判定与三阶段计数

| 阶段 | 子代理 | 产出 | 结论 |
| --- | --- | --- | --- |
| 1 初评 | `code-review-primary` | Critical 0 / Important 5 / Minor 2 | 需修订 |
| 2 校准修订 | `code-review-calibrator` | 7 条全部成立（驳回 0），补充 1 条（`S-1`），`N-2` 上调 Important；就地修订计划 `+57 / −19` | Approve（移交对抗） |
| 3 对抗裁决 | `code-review-adversary` | 推翻校准「正文已可机械执行」的结论；新增 `I-6`；另列 6 项 Minor | **Request changes / 不通过** |

§5 的 8 项 Minor 由三个来源构成，计数口径在此说明以免下一轮误判为重复：对抗阶段显式列出的 6 项（对应 `P2-N2`、`P2-N3`、`P2-N4`、`P2-N6`、`P2-N8` 与 §5 末尾「其他」的第 3 条）、对抗阶段在 `I-3` 复核中顺带记为「Minor 措辞差」的 1 项（`P2-N1`）、控制器补充的 2 项（`P2-N5`、`P2-N7`，另含「其他」的前 2 条）。§5 每项标题后标注来源阶段。

对抗阶段推翻的两点：

1. 校准「`I-1`…`I-5`/`N-1`/`N-2`/`S-1` 全部成立并已修订，正文已无失效命令、无未声明导出、无代码/文字矛盾、无路径歧义、债 #13 已承接」——其中「债 #13 已承接」仅成立到「显式失败语义正确」；为承接它而新增的 Task 5 红测 mock 遗漏 `{ok, result}` 包络，Task 4 健康脚本依赖未定义的 `getJson` 解包语义，故「正文无矛盾 / 可机械执行」不成立。
2. 校准「机械门禁通过」——只能证明文本结构与字段引用；未验证响应包络，故其对 Task 5 新红测有效性的隐含背书被推翻。

---

## 2. 已对齐、可保留的部分

以下均经控制器或子代理读码核实，不必重复怀疑：

1. **规格主干覆盖完整。** D8（锚点 / 双 Key / 0600 / IP 钉死）、D9（`fund-typo` 独立包 + ask 档 `report_id` 路径 + 15–40 字 quote）、D10（每日 + 每小时脚本）、D11（`artifactFormat: "markdown"` + 绝对深链 / null 退化）在 Task 1–6 均有对应任务与验收点；规格 §6 #5 的六项判据逐条落到 Task 6 Step 3 与「Phase 2 完成判据」。
2. **四包工具集与服务端注册表一致。** `PACKAGE_TOOLS`（计划 `:58-71`）的 11 个唯一工具名全部存在于实现仓 `backend/app/services/mcp_tools.py:423-692` 的 `TOOL_REGISTRY`；计划 `ROUTES`（`:265-277`）的 11 条路径与实现仓 `backend/app/routers/integration.py` 的 13 个 `@router.*` 逐条对应（未纳入 Bridge 的 `get_integration_health` / `get_daily_brief` / `export_confirmed_memory` 由自动化脚本与 KB 导出器直连 HTTP，划分合理）。
3. **`/api/v1/integration` 前缀成立。** 实现仓 `backend/app/main.py:254` 以 `prefix="/api"` 挂载，`backend/app/routers/integration.py:49` 声明 `APIRouter(prefix="/v1/integration", route_class=IntegrationAPIRoute)`，合成前缀与规格 §3.3 端点表一致。`P2-I4` 的修订方向正确。
4. **仓库事实引用质量高。** 内置 `typo-check` 目录摘要 `4e2db230…b353` 按计划算法在基线重算一致；规则编号 `1,2,3,4,5,6a,8`、无类别 7 / 6b 启用属实；`seed-agent-packages.mjs` 拒绝 `tools.mode !== "none"` 属实；`RUNS_LIMIT=50`、`OUTPUT_MAX_CHARS=32*1024`、`AUTOMATION_SESSION_RETAIN_LIMIT=20`、`notifyRunFailed` 与 `notifyOnJobFailure` 的分工、内置 `templates/automations.json` 6 项、`MAX_PERSONA_BYTES=64*1024`、`HEALTH_TIMEOUT_MS=5_000` 均属实。
5. **依赖链闭合。** Task 1→2→3→4→5→6 单向依赖（Task 5 修改 Task 4 安装器属前向扩展），无循环；M2 签名、真机、第二台机器等外向步骤以 `BLOCKED/PENDING` 显式登记而非冒充通过，符合「零改动核心 / 根配置 / submodule」的自我约束。
6. **安全验收点齐备。** 0600 / ACL、`allowLanHostname` 自定义 `lookup` 钉死 + 禁 3xx、上传 `realpath`、错误脱敏、ask/smart/full 分档与禁止 agent 调安装器均有可验证断言。
7. **`scanner_configured` 契约真实存在。** 实现仓 `backend/app/services/integration_service.py:1452-1466` 的 `build_integration_health` 返回 `scanner_configured` 与 `scanner_running` 两个字段，`P2-I2` 的双条件修订有服务端依据。
8. **债 #13 的「显式失败、不跳过」裁定正确。** 实现仓 `integration_service.py:1717-1732` 对单条超限抛 `HTTPException(500, detail={"code": "MEMORY_ITEM_TOO_LARGE", "message": ...})`，detail 中**不含可推进游标**；`cap_paginated_payload`（`:146-168`）的 `next_cursor` 仅由成功页最后保留项编码。故校准阶段「不得静默截断或跳过，保留已落盘文件 + `complete:false` + 退出 1」是正确的、非臆断。
9. **KB 落盘字段有服务端对应。** 实现仓 `backend/app/services/memory_service.py:206-213` 的条目含 `name` / `title` / `content` / `metadata` / `content_sha256` / `updated_at`，计划「按 `{name, content}` 写 Markdown 并用 `content_sha256` 比对」成立。

---

## 3. Important（已由第二阶段修订闭环，不再阻断）

### P2-I1（原 `I-1`）· `agent-package-format build` 命令不存在，Task 2/6 的验证命令不可运行

- **状态**：**已修订**（计划 `:284`、`:288`、`:418`、`:721`）。
- **原失败场景**：worker 在 Task 2 Step 4 执行 `corepack yarn workspace @huaanwork/agent-package-format build && … vitest run …`。Yarn 报 `Couldn't find a script named 'build'` 并以非 0 退出，`&&` 后的测试根本不执行；Task 6 Step 1 同样卡在门禁第一行，先红后绿循环无法进入测试阶段。
- **证据**：`packages/agent-package-format/package.json` 的 `scripts` 只有 `test` / `typecheck` / `check`，`exports` 直接指向 `./src/index.ts` / `./src/manifest.ts` / `./src/digest.ts` / `./src/bundle.ts`，包内无 `dist/`。既有先例 `seed-agent-packages.mjs` 同样需要 strip/transform flag。
- **修订内容**：删除 `build` 前置；三处构建脚本调用改为 `node --experimental-strip-types dsh-plugin-huaanwork/scripts/build-fund-audit-packages.mjs`；`Run` 命令去掉 `&&` 前置；措辞由「构建后的导出」改为「源码直出的导出」，并写明「脚本必须从仓库检出处执行，临时目录只承载输出副本」。
- **残余**：`dsh-plugin-huaanwork/package.json:433` 中该依赖位于 `devDependencies`（`"*"`），计划 `:284` 写「已声明该 workspace 依赖」——表述成立但不精确，见 `P2-N6`。

### P2-I2（原 `I-2`）· 健康巡检代码与文字说明互相矛盾，未配置扫描器的合法环境持续误报

- **状态**：**已修订**（计划 `:478`、`:530`、`:539`）。
- **原失败场景**：worker 照抄代码段实现 `fund-audit-health-check.mjs`，其中 `if (health.scanner_running !== true) failures.push(...)`。在 `scanner_configured=false`（未启用扫描器，`scanner_running` 必然为 false）的合法内网环境，每小时巡检都输出中文告警、退出码 1、运行记录标 `error` 并触发 `automation/run-end → notifyRunFailed()`。
- **证据**：实现仓 `integration_service.py:1452-1466` 确认 health 同时返回 `scanner_configured` 与 `scanner_running`；Phase 1b 计划 `:1697` 明确「未配置不属于停滞」。
- **修订内容**：代码段改为 `if (health.scanner_configured === true && health.scanner_running !== true)`；Step 1 参数化用例增 `scanner_configured=false && scanner_running=false → 退出 0 且不输出告警`；补充约束由「契约应另含 `scanner_configured`」改为「契约已含」。

### P2-I3（原 `I-3`）· Task 1 红测调用了未声明、未要求导出的 `isDefaultLanUrl()`

- **状态**：**已修订**（计划 `:99`、`:161`）。
- **原失败场景**：worker 按 Step 3 实现并导出 `PACKAGE_TOOLS` / `resolveBridgeContext` / `loadBridgeConfig` / `isLanAddress` / `requestIntegration` / `safeError`，随后跑红测，`core.isDefaultLanUrl` 为 `undefined`，五条参数化用例全部 `TypeError: core.isDefaultLanUrl is not a function`；若为过测临时加 stub，又无任何步骤规定该函数的判定语义，实现结果不可判定。
- **证据**：修订前全文 grep，`isDefaultLanUrl` 仅出现 1 次（红测内）；Produces 清单无该导出；Step 3 无该函数定义。
- **修订内容**：Produces 增补 `isDefaultLanUrl()`；Step 3 补与红测五组用例一一对应的判定表（字面 IP 落 CIDR 表 → `true`；`.local` → `true`；`localhost` / 普通域名 / 公网字面 IP → `false`），并固定 `requestIntegration()` 的三分支分工。
- **残余**：判定表把 `localhost` 归为 `false`，比 `packages/huaanwork-policy/src/network.ts:43-51` 的 `isLocalEndpoint`（`:46` 放行 `localhost` 与 `.localhost`）更严。方向是收紧，不阻断，见 `P2-N1`。

### P2-I4（原 `I-4`）· ROUTES 相对路径与 `apiBaseUrl` 之间缺前缀拼接约定

- **状态**：**已修订**（计划 `:89`、`:280`）。
- **原失败场景**：worker 按 `ROUTES`（`['GET', '/reports']` 等）与 `requestIntegration()` 直接 `apiBaseUrl + route` 拼接，得到 `https://192.168.1.20:8443/reports`；真实端点是 `/api/v1/integration/reports`，14 个工具全部 404，ask 档全链不可用。反向若把 `apiBaseUrl` 配成含前缀，则健康脚本的 `getJson('/api/v1/integration/health')` 变成双前缀。计划未规定哪一方负责加前缀，两条路径无法同时正确。
- **证据**：修订前全文 `api/v1` 仅出现 1 次（健康脚本）；§1.2 的 `apiBaseUrl` 示例为纯 origin；`ROUTES` 均为不带前缀的相对路径。
- **修订内容**：§1.2 固定「`apiBaseUrl` 必须是纯 origin（`pathname === '/'`，无 query/hash，不得带路径前缀，否则按配置错误 fail-closed）；`requestIntegration()` 统一以 `new URL('/api/v1/integration' + routePath, apiBaseUrl)` 构造；自动化 `getJson(path)` 要求 `path` 自带 `/api/v1/integration/` 前缀——两处共用『origin + 完整路径』这一条约定，禁止任何一方重复拼接」；Task 2 Step 3 增实际请求 URL 断言与配置负例。
- **残余**：Task 2 把「Step 1 测试须断言 URL … 并断言配置负例」写在 Step 3，而 Step 1 红测块内没有这些用例，先红后绿顺序上要求 worker 回改已写测试。见 `P2-N2`。

### P2-I5（原 `I-5`）· Phase 1b 已签署移交的债 #13 未被 Task 5 承接

- **状态**：**已修订**（计划 `:585`、`:674`、`:778`），但**修订引入的 mock 与真实包络矛盾**，见 `P2-I8`。
- **原失败场景**：`export-kb-corpus.mjs` 按「调 #13，按 `{name, content}` 写 Markdown」实现为一次性请求。confirmed 记忆总量超过 24 KiB（#13 单次响应包络上限）时只落盘第一页，其余静默丢失而 `manifest.json` 声称完整；遇单条超限 `MEMORY_ITEM_TOO_LARGE`（HTTP 500）无处理分支。
- **证据**：规格 `:335` 要求「`limit` + `next_cursor` 翻页遍历…并处理单条超限 `MEMORY_ITEM_TOO_LARGE`」；Phase 1b code-review `:509` / `:908` / `:929` 将其列为「待 Phase 2 实施」的延期项。修订前 Task 5 全文只出现「调 #13」，无 `next_cursor`、无 `MEMORY_ITEM_TOO_LARGE`、无分页红测。
- **修订内容**：Step 1 增两页翻页 + 单条超限红测；Step 3 明确 `limit=100` 循环携带 `next_cursor` 直至 `null`、落盘 SHA-256 与服务端 `content_sha256` 比对、超限时 `complete:false` + 中文告警 + 退出 1 且保留已落盘文件；参数表增 `--admin-config`；完成判据同步。
- **残余**：落盘文件名未定义（服务端 `name` 已含 `.md` 后缀），见 `P2-N5`。

### P2-I6（原 `N-2`，校准上调 Important）· MCP 握手测试存在启动竞态

- **状态**：**已修订**（计划 `:205`、`:216-227`、`:237`、`:289`）。
- **原失败场景**：测试用 `listen(0)` 取端口后关闭，再 spawn 子进程绑定同端口；spawn 后无就绪等待即发 `initialize`，子进程尚未 `listen` 时 `fetch` 抛 `ECONNREFUSED`。子进程 Node 冷启动需数十毫秒，该失败近乎必然而非「偶发」，Task 2 Step 4 无法转绿。
- **证据**：宿主 `dsh-plugin-huaanwork/src/huaanwork-host/agent-package/runtime.ts:427` 用 `findFreeLoopbackPort()`（定义在 `:646`）、`:438` 用 `waitForTcp(child, port, deadline, signal)`（定义在 `:593`）轮询就绪——宿主自身即如此，计划测试缺此步。
- **修订内容**：Step 1 增 `waitForMcp` TCP 轮询 helper（25ms 间隔、5s 上限）；`startedAt` 保持在 spawn 之前；Step 4 Expected 明确「握手 <1s（自 spawn 起至 `initialize` 成功）」。
- **残余**：代码片段缺 `connect`（`node:net`）与 `spawn`（`node:child_process`）导入，`port` 取值也未在片段中展示；`<1s` 含 Node 冷启动，高负载 CI 有抖动风险。见 `P2-N3`。

### P2-I7（原 `S-1`，校准补充）· Task 1 红测动态导入路径少一级

- **状态**：**已修订**（计划 `:112-113`）。
- **原失败场景**：spec 位于 `dsh-plugin-huaanwork/tests/huaanwork-host/`，原路径 `'../scripts/fund-audit/bridge-core.mjs'` 解析到不存在的 `tests/scripts/`。Step 2 红测因路径错误「假红」，Step 4 实现正确也永不转绿。
- **证据**：既有 spec（`agent-package-catalog-install.spec.ts` 等）一律为两级回退。
- **修订内容**：改为 `'../../scripts/fund-audit/bridge-core.mjs'` 并加注释说明原因。

---

## 4. Important（未修，阻断放行）

### P2-I8（原 `I-6`，对抗阶段新增）· 集成响应 `{ok, result}` 包络在全计划缺席，本轮新增的 Task 5 红测 mock 与真实契约直接矛盾

- **判定**：CONFIRMED（控制器已独立复核规格与实现仓两侧）。
- **位置**：
  - 规格 `2026-12-13-fund-report-digital-employee-integration-design.md:183`
  - 实现仓 `backend/app/services/integration_http.py:20-28`
  - 实现仓 `backend/app/routers/integration.py:60-66`（health）、`:279-286`（brief/daily）、`:288-296`（memory/export）
  - 计划 `2026-12-13-fund-report-phase2-huaanwork-packages.md:526`（`getJson`）、`:585`（Task 5 mock）、`:282`（MCP 错误映射）
- **规则与实证**：
  - 规格 `:183`：「所有端点统一返回 `{"ok": true, "result": ...}` 或 `{"ok": false, "code": "...", "error": "中文原因"}`」。
  - 实现仓 `integration_http.py:20-22`：`def integration_ok(result): return {"ok": True, "result": result}`；`:24-28`：`integration_error` 返回 `{"ok": False, "code": code, "error": message}`。
  - 三个相关端点**全部**走 `integration_ok(...)`：`integration_health` 返回 `integration_ok(build_integration_health(db))`；`integration_daily_brief` 返回 `integration_ok(get_daily_brief(db, current_user))`；`integration_memory_export` 返回 `integration_ok(export_confirmed_memories_page(limit=limit, cursor=cursor))`。
  - `cap_paginated_payload`（`integration_service.py:146-168`）返回的是 `{items, total, next_cursor, truncated}`，**该对象本身还要再被 `integration_ok` 包一层**。
  - 单条超限的错误体：实现仓 `integration_service.py:1717-1732` 抛 `HTTPException(500, detail={"code": "MEMORY_ITEM_TOO_LARGE", "message": ...})`，经 `IntegrationAPIRoute` → `integration_http_error`（`integration_http.py:31-48`，从 `detail` dict 取 `code` / `message`）→ 最终响应体 `{"ok": false, "code": "MEMORY_ITEM_TOO_LARGE", "error": "单条 confirmed 记忆超出 … 字节上限：<name>"}`，**无游标**。
- **计划内的表现**：
  - 全文检索 `包络` / `.result` / `unwrap` / `解包` 无任何命中（仅 MCP JSON-RPC 响应的 `result`）。
  - Task 4 `:526`：`const health = await getJson('/api/v1/integration/health')` 后直接读 `health.llm_mode` / `health.ufa_rules_count` / `health.scanner_configured`。若 `getJson` 按字面返回解析后的响应体，则三者恒为 `undefined`，`undefined !== 'zero_llm'` 恒真，**合法环境每次都报「服务端未处于零 LLM 模式」并退出 1**——与 `P2-I2` 同类误报复发。
  - Task 5 `:585`（本轮修订新增）把本地 mock #13 的返回写成裸页对象 `{items:[a], total:3, next_cursor:'c1', truncated:true}`，没有 `{ok:true, result:{...}}`；错误用例也只说「错误码 `MEMORY_ITEM_TOO_LARGE`」，未给真实错误体 `{ok:false, code, error}`。
  - Task 2 `:282` 已写「服务端 `{ok:false}` 映射 `isError:true` 并保留 code」，说明计划知道包络存在，却从未规定 `requestIntegration()` / `getJson()` 成功路径返回 `result` 还是整包，也未规定非 2xx / `ok:false` 的错误对象形状。
- **失败场景（不可判定）**：
  - 路径 A：worker 依 Task 4 片段把 `getJson` 实现为「解包 `result`、`ok:false` / 非 2xx 抛带 `code` 的错误」——则 Task 5 红测在 `{items…}.result === undefined` 上必红，worker 必须**违背计划写死的 mock 载荷**才能转绿。
  - 路径 B：worker 按字面让 `getJson` 返回裸体以迎合 mock——则 Task 4 健康脚本对真实服务必然误报，Task 5 对真实服务读到 `body.items === undefined`。
  - 两条路径至少一处不可判定，且任一选择都会让另一处的定向测试失去意义。
- **修法**：
  1. 在 §1.2 或 Task 4 明确：`getJson(path)` 解包并返回服务端 `result`；`ok:false` / 非 2xx 抛出带 `code` / `error` 的脱敏错误。`requestIntegration()` 同样以 `ok:true` 时的 `result` 为返回值，`{ok:false}` 映射 `isError:true` 并保留 `code`。
  2. 将 Task 5 `:585` 的 mock #13 载荷改为真实包络：正常页 `{ok:true, result:{items:[a], total:3, next_cursor:'c1', truncated:true}}`（第二页同理 `next_cursor:null`）；500 页 `{ok:false, code:'MEMORY_ITEM_TOO_LARGE', error:'单条 confirmed 记忆超出 …'}`，并写明「出错页游标」为触发该页请求所携带的 `cursor`。
  3. 补一条断言：Task 4 健康脚本在 mock 返回 `{ok:true, result:{llm_mode:'zero_llm', …}}` 时退出 0，且在 `{ok:true, result:{llm_mode:'standard'}}` 时退出 1——使解包语义不可复现地错。

### P2-I9（控制器补充，两阶段均漏检）· `get_sections_text` 缺 `offset` / `next_offset` 翻页契约，两个审校包会在不完整正文上静默产出结论

- **判定**：CONFIRMED（控制器读实现仓 `integration_sections.py` 与计划 `ROUTES` / persona 后确认）。
- **位置**：
  - 计划 `:271-272`（`ROUTES` 的 `get_sections_toc` / `get_sections_text`）
  - 计划 `:413`（`fund-compliance` persona「每批 ≤25,000 字」）
  - 实现仓 `backend/app/services/integration_sections.py:119-143`（toc）、`:146-172`（content payload）、`:175-211`（content 分页）
- **规则与实证**：
  - 规格 `:193`：`mode=content` 按 `section_ids` / `offset` 做 24 KiB 分页返回干净纯文本。
  - 实现仓 `build_sections_content`（`:175-211`）以二分扩张找到仍 ≤ `MAX_PAYLOAD_BYTES`（24,576）的最大 `end`，`lo <= offset` 时抛 `ValueError` → 服务端转为 `500 RESPONSE_TOO_LARGE`。
  - 实现仓 `_content_payload`（`:146-172`）返回 `{mode:"content", offset_encoding:"unicode_codepoint", items:[{section_id, title, offset, text}], next_offset, truncated}`——**`next_offset` 非 `null` 即表示正文未读完**。
  - 实现仓 `build_sections_toc`（`:119-143`）返回 `{mode:"toc", items:[{section_id, title, level, char_count, content_hint}], total, truncated}`；章节过多时按条收缩并标 `truncated:true`，且**目录无续页游标契约**。
- **计划内的表现**：
  - `ROUTES` 把两条路径写死为 `'/reports/{id}/sections?mode=toc'` 与 `'?mode=content'`，**没有 `section_ids` 与 `offset` 参数**。Task 2 Step 3 只说「实现时给 `list_reports`/`get_sections_text`/`query_audit_issues`/`get_evidence_pack`/`write_external_issues`/`trigger_audit` 明确追加 query/body 的函数」，未给出 `offset` 翻页契约，也未提 `next_offset` 与 `offset_encoding`。
  - `fund-compliance` persona 要求「每批 ≤25,000 字」——中文按 UTF-8 约 3 字节/字，25,000 字约 75,000 字节，**远超 24,576 字节包络**。该数值与服务端硬上限直接矛盾，且没有说明「一批」如何通过 `offset` 取得。
  - `fund-typo` 的主路径是 `report_id → toc → content`，同样依赖正文翻页；计划未规定工具如何把 `next_offset` 传回下一次调用。
- **失败场景**：`fund-typo` 与 `fund-compliance` 的唯一数据入口就是这两个工具。Bridge 若只暴露 `?mode=content` 而无 `offset`，工具只能拿到第一页（约 8,000 中文字），**7 类错别字检测与五维度合规审校都会在不完整正文上运行，且不会报错**——这是静默漏审，不是可见失败。worker 面临三种不可判定的解释：① 只读第一页（漏审）；② 自行在工具内循环 `offset` 直至 `next_offset === null`（计划未授权，工具语义变成「一次调用读全文」，与 24 KiB 预算冲突）；③ 把翻页责任推给模型（模型看不到 `next_offset` 契约时无法可靠循环）。
- **修法**：
  1. 在 `ROUTES` / `TOOL_DEFINITIONS` 明确 `get_sections_text` 的入参含 `section_ids?: string[]`（HTTP 侧逗号分隔）与 `offset?: number`（`unicode_codepoint`），并把 `next_offset` / `truncated` / `offset_encoding` 作为出参原样透传给模型。
  2. 在 Task 3 的两个 persona 中把「每批 ≤25,000 字」改为「单次调用受 24,576 UTF-8 字节包络约束，按 `next_offset` 循环直至 `null` 才算读完全部正文；未读完不得下结论」，并写明「`toc.truncated === true` 时目录本身不完整，须如实告知用户」。
  3. 补红测：mock `mode=content` 返回 `next_offset: 1200`，断言工具出参保留该值；断言 `next_offset: null` 时 `truncated === false`。

---

## 5. 不阻断项（N — 修订时顺手写入）

### P2-N1（对抗阶段，`I-3` 复核顺带登记）· `isDefaultLanUrl` 判定表与 `isLocalEndpoint` 不完全对齐

计划 `:161` 把 `localhost` 归为 `false`，而 `packages/huaanwork-policy/src/network.ts:43-51` 的 `isLocalEndpoint`（`:46` `hostname === "localhost" || hostname.endsWith(".localhost")`）放行 `localhost`。规格 `:305` 自身写「字面内网 IP … 与 `.local`」，故计划比「严格对齐既有 policy 判定」更严。方向是收紧，不构成阻塞，但应在计划中写明这是有意收紧而非对齐失败，避免后续 reviewer 反复质疑。

### P2-N2（对抗阶段）· Task 2 的 URL / 配置负例断言写在 Step 3，Step 1 红测块内没有

计划 `:280` 写「Step 1 测试须用 mock transport 断言 … 并同时断言 `apiBaseUrl` 带 `/api/v1/integration` 路径时 `loadBridgeConfig()` 以中文配置错误 fail-closed」，但 Step 1 红测块（`:207-251`）内无这些用例。先红后绿顺序上要求 worker 回改已写测试。应把断言移入 Step 1 块。

### P2-N3（对抗阶段）· `waitForMcp` 代码片段不完整

计划 `:216-227` 的片段缺 `connect`（`node:net`）与 `spawn`（`node:child_process`）导入，`port` 变量来源也未在片段中展示。属片段不完整而非错误。

### P2-N4（对抗阶段）· Task 4 健康 mock 的 TLS 形态未写明

计划 `:476` 写「健康 mock 使用本地回环服务」，而 §1.2（`:89`）规定 `apiBaseUrl` 只能 HTTPS、开发回环 HTTP 必须由测试注入 transport。该用例 spawn 子进程，无法注入 transport；worker 只能自行改用自签 HTTPS + `--allow-self-signed-tls`（仓库存在 `lan-https-certificate.ts`，openssl 可造）。计划未写明 mock 的 TLS 与证书来源，易返工。

### P2-N5（控制器补充）· KB 落盘文件名未定义

服务端 `memory_service.py:207` 的 `name` 是 `path.name`，**已含 `.md` 后缀**。计划 `:674` 只说「逐条按 `{name, content}` 写 Markdown」，未规定落盘文件名是直接用 `name` 还是另取 `title`。若 worker 用 `title` 作文件名，可能与 `name` 冲突或丢失 `.md` 后缀。

### P2-N6（对抗阶段）· 工具名长度常量 `17` 与实际前缀不符，且与同文档另一句不自洽

计划 `:326` 用 `17 + slug.length + rawName.length` 估算公开名长度。实际前缀由 `dsh-plugin-huaanwork/src/huaanwork-guardrails/agent-mcp.ts:118` 的 `const prefix = \`mcp__${opts.serverName}__\`` 构造，常量应为 `7`（`mcp__` 5 + `__` 2）。当前值更大仍能通过（最长 `17 + 15 + 21 = 53 ≤ 64`），只是来源失真。另计划 `:357` 写「team 公开最长名不超过 51」，与该常量推得的 53 不自洽。

### P2-N7（控制器补充）· 安装器 `--role` 与后端 scope 的对应关系未定义

计划 `:490` 的安装器参数含 `--role auditor|fund_accountant|reviewer|rule_admin|admin`，但未规定该角色如何映射到签发 Key 的 scope。实现仓 `backend/app/services/api_key_service.py:27-37` 定义 `ALL_SCOPES` / `SELF_SERVICE_SCOPES` / `SCOPE_MIN_LEVEL`（`issues:write_external` 需 level 2、`memory:read` 需 level 3）。计划也未写明自动化脚本（health / daily-brief）所需 scope 是 `metrics:read`（实现仓 `integration.py:62`、`:281`）。Key 由操作者从服务端签发后经环境变量传入，故 `--role` 的实际用途（记录 / 校验 / 仅提示）未定义。

### P2-N8（对抗阶段）· 文末「校准记录」章节会污染「旧措辞清零」类机械门禁

第二阶段在计划末尾追加了 `## 校准记录`（`:784-799`），其中引用了被替换的旧措辞（`agent-package-format build`、一级导入路径、裸 `scanner_running` 判断等）。这意味着用 grep 做「旧命令清零」门禁会永远有命中。建议将该章节移出计划正文（迁入本评审文档或独立评审记录），正文修订不受影响。

### 其他（不单独立项）

- （控制器补充）`trigger_audit` 未提 `force_rerun` 参数与 `403 FORCE_RERUN_FORBIDDEN` 语义（规格 `:189`：传入 `force_rerun=true` 走 `mode="replace"` 会物理删除自有流水线行，强制要求 `ROLE_HIERARCHY >= rule_admin`）。
- （控制器补充）`list_reports` / `query_audit_issues` 的 `limit` + `cursor` 复合游标（实现仓 `integration.py:106-135`、`:169-195`）未在 `ROUTES` 体现。
- （对抗阶段）Task 2 Interfaces 写「Consumes: … Phase 1b 14 工具名」，而 `ROUTES` 只有 11 条、`PACKAGE_TOOLS` 只有 11 个唯一工具名。表述与实际不符（子集一致，非全等）。

---

## 6. 放行前置条件（Request changes → GO 出口）

必须关闭全部两项阻断项后重新进入对抗裁决：

- [ ] **P2-I8**：§1.2 或 Task 4 明确 `getJson` / `requestIntegration` 的成功返回值是服务端 `result`、错误对象形状为 `{ok:false, code, error}`；Task 5 `:585` 的 mock #13 载荷改为真实包络（正常页与 500 页各一）；补一条解包语义红测。
- [ ] **P2-I9**：`ROUTES` / `TOOL_DEFINITIONS` 补 `get_sections_text` 的 `section_ids` / `offset` 入参与 `next_offset` / `truncated` / `offset_encoding` 出参；两个 persona 的「每批 ≤25,000 字」改为「按 `next_offset` 循环至 `null` 才算读完，未读完不得下结论」；补翻页红测。
- [ ] 建议同批处理 `P2-N1`–`P2-N8`：写明 `localhost` 为有意收紧；URL / 配置负例断言移入 Task 2 Step 1；补 `connect` / `spawn` 导入；写明健康 mock 的自签 HTTPS + `--allow-self-signed-tls`；定义 KB 落盘文件名；修正 `17` 常量与 `:357` 的 51；定义 `--role` 与 scope 的对应；将文末「校准记录」移出计划正文。
- [ ] 关闭后需重新走一遍对抗裁决（本轮第三阶段结论为不通过，不因第二阶段自评而放行）。

---

## 7. 独立核验回执（控制器亲核）

| 项 | 核验方式 | 结果 |
| --- | --- | --- |
| 规格 `:183` 的 `{ok, result}` 包络 | 读规格原文 | 成立 |
| `integration_http.py:20-28` 的 `integration_ok` / `integration_error` | 读实现仓源码 | 成立 |
| health / brief / memory-export 三端点均走 `integration_ok` | 读 `integration.py:60-66`、`:279-286`、`:288-296` | 成立（`P2-I8` 承重） |
| `MEMORY_ITEM_TOO_LARGE` 的 500 错误体无游标 | 读 `integration_service.py:1717-1732` + `integration_http.py:31-48` | 成立（校准的「显式失败」裁定正确） |
| `cap_paginated_payload` 返回 `{items,total,next_cursor,truncated}` 且被再包一层 | 读 `integration_service.py:146-168` | 成立 |
| `/api/v1/integration` 合成前缀 | 读 `main.py:254` + `integration.py:49` | 成立（`P2-I4` 修订方向正确） |
| `build_integration_health` 含 `scanner_configured` / `scanner_running` | 读 `integration_service.py:1452-1466` | 成立（`P2-I2` 有服务端依据） |
| 记忆条目含 `content_sha256` / `name`（已带 `.md`） | 读 `memory_service.py:206-213` | 成立（`P2-N5` 依据） |
| `mode=content` 的 `next_offset` / `offset_encoding` 分页语义 | 读 `integration_sections.py:146-172`、`:175-211` | 成立（`P2-I9` 承重） |
| `agent-package-format` 无 `build` 脚本、`exports` 直指 `src/*.ts` | 读 `packages/agent-package-format/package.json` | 成立（`P2-I1` 依据） |
| 该依赖位于 `dsh-plugin-huaanwork` 的 `devDependencies` | 读 `dsh-plugin-huaanwork/package.json:433` | 成立（`P2-N6` 依据） |
| 宿主 `waitForTcp` / `findFreeLoopbackPort` 存在 | 读 `runtime.ts:427`、`:438`、`:593`、`:646` | 成立（`P2-I6` 依据） |
| 公开工具名前缀为 `mcp__${serverName}__`（常量 7） | 读 `agent-mcp.ts:118` | 成立（`P2-N6` 依据） |
| 四包 11 个工具名存在于 `TOOL_REGISTRY` | 读 `mcp_tools.py:423-692` | 成立 |
| 计划修订实际落盘 | `git status --short` → 仅该计划文件 `M`；`git diff --stat` → 1 file, `+57 / −19`；行数 761 → 799 | 成立 |
| 环境 | Node `v22.23.2` | 与计划 Global Constraints 的 `^22.19.0` 或 `>=24.0.0` 相容 |

---

## 8. 本轮未执行项（诚实登记）

- **未运行 Vitest / pytest**：本轮对象是计划文档，仓库无对应新增测试。第二阶段写入的红测与断言未实际执行，其可运行性由本评审的静态核对支撑。
- **未在真实 profile / 真机验证**：M2 离线签名、真机全链、第二台机器、Windows ACL 均未执行，计划本身也将其标为 `BLOCKED/PENDING`。
- **未修改规格、Phase 1a / 1b 计划或任何源码**：本轮唯一被修改的文件是 phase2 计划（第二阶段），本评审文档为新增文件。
- **未提交、未推送**：工作区改动保持未提交状态，由操作者决定纳管时机。
- **Phase 1b Owner rulings 存放处已澄清**：初评曾标记「§14 rulings 存放文档待确认」，经核实位于 `2026-12-14-fund-report-phase1b-code-review.md` §14.6/§14.7，Phase 1b 计划正文内无 rulings。Task 5 对债 #13 的承接据此校准，无需另行改文。

---

## 9. 修订轨迹与文档卫生

- 第二阶段对计划正文的修订共 8 处（`P2-I1`–`P2-I7` + 完成判据同步），已在 §3 逐条登记位置与内容。
- 第二阶段在计划末尾追加的 `## 校准记录`（`:784-799`）属评审轨迹而非实现内容，且会污染「旧措辞清零」类机械门禁（`P2-N8`）。本评审文档已完整承接该轨迹，建议从计划正文移除该章节。
- 三阶段原始编号映射：`P2-I1`↔`I-1`、`P2-I2`↔`I-2`、`P2-I3`↔`I-3`、`P2-I4`↔`I-4`、`P2-I5`↔`I-5`、`P2-I6`↔`N-2`（校准上调）、`P2-I7`↔`S-1`（校准补充）、`P2-I8`↔`I-6`（对抗新增）、`P2-I9`（控制器补充）。
- 各节保留本轮原文；后续复审应新增章节而非覆盖本轮记录。
