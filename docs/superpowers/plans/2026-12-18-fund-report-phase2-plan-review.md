# 《定期报告 Phase 2（四智能体包、专家团与自动化接入）》实施计划评审意见（Plan Review）

> **最新状态见 §15（2026-12-18 第三轮修订）：** 初评阻断项 `P2-I8` / `P2-I9` 及 §14 `Q-1` / `Q-2` 均已于 §12 / §15 落盘修订至计划正文。按 §15.5 出口口径，本计划文档本身处于「**修订已落盘，待独立对抗复评**」（不是 GO），不得将计划文档写成 GO。下文抬头「判定」项（原第 13–17 行）为初评历史结论，按约定保留原文不覆盖；后续代码实施与评审结论见 [`2026-12-19-fund-report-phase2-code-review.md`](./2026-12-19-fund-report-phase2-code-review.md)。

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

---

## 10. 复核校准（控制器第二轮，2026-12-18，独立反证）

- **触发**：操作者要求「复核评审意见的准确性和完整性，然后基于校准后的评审结论修订计划」。
- **方法**：按面拆 4 个**只读**核验席并行取证（后端服务契约 / 包格式与构建可行性 / 桌面常量与宿主运行时 / 规格与 Phase 1a-1b 交叉引用），控制器本人另做计划内部一致性核对、缺席声称 grep、以及**对核验席承重声称的二次反证**。所有写进计划的精确值均由控制器亲核，不直接采信核验席转述。
- **环境对账**：文档仓 HEAD `6bbdf341a3`（原评审基线 `0f9208ce7a` 的后继）；计划自述源码基线 `bbe8026ca9` 仍是 HEAD 祖先，且 `bbe8026ca9..HEAD` 对 `dsh-plugin-huaanwork/{src,agent-packages,templates}` 与 `packages/` 的 `git diff --stat` **为空**——8 个中间提交全是文档，故计划常量无漂移。实现仓 HEAD `7ccbbed`。Node `v22.23.2`（与 `^22.19.0 || >=24.0.0` 相容）。
- **本节结论**：原评审 **2 项阻断成立且其中 1 项严重度被低估**，**7 项已闭环成立**，但原评审自身有 **4 处事实/算术错误**、**2 处修法偏差**，并**漏检 2 项阻断级缺陷 + 8 类不阻断缺陷**。校准后阻断项为 **4**（`P2-I8`/`P2-I9`/`P2-I10`/`P2-I11`），不阻断项为 **14**。

### 10.1 原评审自身错误（必须纠正，否则修订会改错方向）

| 原条目 | 原声称 | 反证结果 | 决定性证据 |
| --- | --- | --- | --- |
| **`P2-N6`** | 「常量应为 `7`，`17` 来源失真」；「`:357` 的 51 与常量推得的 53 不自洽」 | **REFUTED（整条撤销）** | `17` 是**专家团路径**开销，不是普通 `@智能体` 路径：`expert-team/dispatch.ts:27-29` 的 `teamMcpServerName(slug, reservedChildId)` = `slug.slice(0,22) + '__' + childId 前 8 位`，故公开名 = `mcp__`(5) + serverName + `__`(2) + rawName，开销 `5+2+8+2=17`。`agent-mcp.ts:118` 的 7 只适用于 serverName==slug 的普通路径。按各包**最长** rawName 复算：recon 17+10+18=**45**、compliance 17+15+18=**50**、typo 17+9+17=**43**、reviewer 17+13+21=**51**，全局最长 51，与 `:357` 完全自洽。原评审的 `53=17+15+21` 把 `fund-compliance` 的 slug 长度配上了只属 `fund-reviewer` 的 `write_external_issues`，是**不存在的组合**。规格 `:320` 与规格评审 `:201` 早已裁定 45/50/43/51 ✅ |
| **§5「其他」第 3 条** | 「Task 2 写『Phase 1b 14 工具名』与实际的 11 不符」 | **计数 limb REFUTED** | 控制器自行枚举 `TOOL_REGISTRY`：**恰 14 项**（`get_integration_health`/`upload_and_audit`/`trigger_audit`/`get_audit_status`/`list_reports`/`get_report_summary`/`get_sections_toc`/`get_sections_text`/`query_audit_issues`/`get_ufa_summary`/`get_evidence_pack`/`write_external_issues`/`get_daily_brief`/`export_confirmed_memory`）；phase1b 计划 `:115`「固定 14 个公开工具」。故「14 工具名」对注册表而言字面为真，关系是**子集**而非「表述与实际不符」。降级为措辞澄清 |
| **`P2-N1`** | 比对对象是 `network.ts:43-51` 的 `isLocalEndpoint` | **引用 REFUTED，实质成立** | 正确比对对象是 **`isLanEndpoint`（`network.ts:58-68`）**；`isLocalEndpoint` 只放行回环，会拒掉 192.168/`fd00`/`.local`，拿它比对会得出「计划五组用例全错」的假结论。逐用例重算：计划五组与 `isLanEndpoint` **完全一致**，唯一分歧是 `localhost`（原评审还漏了 `.localhost`）→ 有意收紧成立 |
| **§2 第 2 条** | 「11 条路径与 13 个 `@router.*` 逐条对应」 | **算术不精确** | 13 个端点中 3 个（health/brief/memory-export）有意不纳入 Bridge，剩 **10 个端点由 11 条 ROUTES 覆盖**——`sections` 一个端点服务 `toc`/`content` 两个工具。路径与方法本身逐条匹配，无错配 |

另有 3 处不精确（不影响结论，已一并校正）：`P2-I6` 称「25ms 间隔…宿主同法」，宿主 `waitForTcp` 实为 **`delay(50)`（`runtime.ts:601`）+ `socket.setTimeout(250)`（`:639`）+ `child.hasExited()` 提前退出（`:596`/`:598`）**，25ms 是计划自选值；`P2-I8` 的注册表引用止于 `mcp_tools.py:690` 而非 `:692`；`P2-N3` 只点了 `port`，实际未声明标识符是 **`connect`/`spawn`/`port`/`serverPath`** 四个。

### 10.2 原评审修法偏差（照抄会改错）

1. **`P2-I9` 修法 2 会偏离规格**：「每批 ≤25,000 字」**出自规格 `:325` 本身**，不是计划臆造。直接把它替换成「单次受 24,576 字节包络约束」会与规格冲突。正确校准：25,000 字是**模型审校的批次粒度**，24,576 字节是**传输层单次上限**（中文约 3 字节/字 ⇒ 单次约 8,000 字），一批需累积约 3 次翻页结果——两者并存，计划须写明这层关系而不是二选一。
2. **`P2-I9` 修法范围漏了两处**：① 消费 `get_sections_text` 的是**三个包**（`fund-compliance`/`fund-typo`/`fund-reviewer`，reviewer 抽检 quote 同样要读正文），不是「两个审校包」；② 「25,000 字」在 HEAD 计划里是**两处**——`fund-compliance` persona（`:413`）与 `fund-compliance-spec` SKILL.md 字面量（`:666`），即**一个 persona + 一个 Skill**，原修法只点了 persona、漏了 Skill 字面量。`fund-typo`/`fund-reviewer` 的 persona 原本**不含**该数值，对它们是要**新增**翻页约束而非替换数值。
   > **本节自身纠错（§14 `Q-9`）**：本条初稿误写为「三处（两个 persona + SKILL）」。经 `git show HEAD:…plan.md | grep` 反证，两个历史提交均只有 2 处、1 个 persona。计数已按事实更正；「修法漏了 Skill 字面量」与「三个包共用约束」两点实质结论不变，修订后正文以共用硬约束段 + compliance persona + SKILL 三处覆盖三个包，实质达标。
3. **`P2-I9` 严重度被低估**：原评审定性为「静默漏审」。实证更重——`schemas/integration.py:36` 的 `sync_mode` 是 `Literal["diff"]`（**唯一取值且默认生效**），`external_issue_writer.py:556-575` 在 `sync_mode=="diff"` 且 `scanned_section_ids` 非空时，把这些章节内未被本批命中/新建的「待处理」同来源问题置为「已消除」。故**只读第一页就声明该章节已扫描 = 物理消除既有问题 = 数据丢失**，不是漏审。已据此升级定性并新增 `P2-I10`。

### 10.3 严重度口径（本轮沿用并显式化）

- **阻断**：计划内两条陈述无法同时满足，或缺失的契约使任一实现选择都会静默破坏生产行为/数据。
- **不阻断**：计划不完整，但缺失处只有唯一显然修法、失败是响亮的（TypeError/422/测试红），且无静默生产风险。
- 据此本轮**拒绝把两类问题上调为阻断**：IPv6 方括号（`P2-N11`）与 `validateAgentPackageFiles` 导出子路径（`P2-N12`）虽会让测试红，但红测本身正确、修法唯一且仓库已有同形先例，属红绿循环正常工作，故定不阻断。这区别于 `P2-I7`（路径错误导致**假红**、红测失去测量意义）。

---

## 11. 新增发现（原评审漏检，控制器本轮取证）

### P2-I10（阻断）· `write_external_issues` 请求 envelope 与响应明细全缺席，核心回写工具无法照计划实现

- **缺席声称已自证**：对计划全文 grep `issue_source`/`sync_mode`/`scanned_section_ids`/`agent_run_ref`/`external_key`/`rejected`/`eliminated`/`huaanwork_compliance`/`huaanwork_typo` → **0 命中**。
- **真实契约**（实现仓 `backend/app/schemas/integration.py:35-39`）：`issue_source: Literal["huaanwork_compliance","huaanwork_typo"]` **必填无默认**；`sync_mode: Literal["diff"]="diff"`；`scanned_section_ids: list[str]` ≤500；`agent_run_ref: str|None` ≤128；`issues: list[dict]` ≤500。响应 `ExternalIssuesWriteResult` = `{created,updated,reopened,preserved_handled,eliminated,issues,rejected,truncated}`。
- **逐条字段上限**（`external_issue_writer.py:88-126`）：`section_id` 非空 ≤100、`severity` ∈danger/warning/info、`title` 非空 ≤500、`quote` ≤5000、`description` **必填字符串** ≤10000、`category` ≤50、`external_key` ≤128、`suggestion` ≤5000、`original` ≤2000、`confidence` ∈[0,1] 且显式拒绝布尔。
- **失败场景**：`issue_source` 是 envelope 级必填字段，缺失触发 FastAPI **422**（不进 `rejected[]`，与逐条字段错误不同路径）；worker 照计划只能造出缺该字段的请求体，回写全链不可用。规格 `:210-212` 与 §3.4 早已给出完整 Schema，计划却只写了逐条输出 JSON。
- **与 `P2-I9` 复合**：见 §10.2 第 3 条的数据丢失机制。
- **修法**：Task 2 Step 3 写死 envelope + 逐条上限 + `rejected[]`/`eliminated` 透传；Task 2 Step 1 增回写 envelope 红测；Task 3 的 `fund-reviewer` persona 写死「`scanned_section_ids` 只列已读到 `next_offset===null` 的章节」+ 按 `禁用词：` 前缀去重 + 回报消除明细。

### P2-I11（阻断，吸收原 `P2-N4`）· Task 4 健康 mock 与「Step 3 完整参数」互斥，`expect(status).toBe(0)` 永不可能成立

- **矛盾**：Step 1 原文「以 Step 3 的完整参数调用安装器」+「健康 mock 使用本地回环服务」，而 Step 3 的参数块把 `--api-base-url` 写死为远端 `https://192.168.1.20:8443`。照抄则健康脚本去连测试环境不存在的内网地址；改指回环又撞上 §1.2「只能 HTTPS」与「回环 HTTP 必须由测试注入 transport」——而健康脚本是 spawn 出的子进程，**无法注入 transport**。原 `P2-N4` 只点了 TLS 形态，漏了这条 URL/参数互斥。
- **修法（已落盘）**：用**既有 devDependency `selfsigned@5.5.0`**（`dsh-plugin-huaanwork/package.json` 已声明，无需新增依赖、无需 openssl）照抄 `tests/lan-https-ingress.spec.ts:25-45` 的 CA+leaf 两段式，leaf 的 `subjectAltName` 含 `{type:7, ip:'127.0.0.1'}`；`https.createServer({key,cert})` 起回环 mock 并 `listen(0,'127.0.0.1')`；安装器以 `--api-base-url https://127.0.0.1:<mockPort> --allow-self-signed-tls` 调用（该 flag 是 Step 3 已有可选项，非新增生产分支）。「完整参数」明确释义为**完整参数集**而非照抄示例值。Bridge 单测仍走注入 transport，两条路径不得混用。

### 不阻断项（`P2-N9`–`P2-N16`，均已同批写入正文）

| 编号 | 发现 | 决定性证据 |
| --- | --- | --- |
| **`P2-N9`** | 其余工具入参/出参未绑定真实 DTO：① `upload_and_audit` 的 multipart 字段名 **`file`** 与可选 form `idempotency_key/fund_code/report_type/period_end` 从未写出；② `get_evidence_pack` 的 `issue_id`(UUID)/`rule_code` 至少给一个、同空 422 `INVALID_REQUEST`、404 `EVIDENCE_NOT_FOUND`、`recon_results`≤10/`field_values`≤20；③ `get_ufa_summary` 真实出参是 `{available,extract_run_id,rules_total,rules_passed,rules_failed,rules_skipped,status_counts,top_failed_rules,chapter_distribution}`，**无提取运行时 `available:false`**，计划却写 `{passed,failed}`；④ #12 真实出参 `generated_at/disclosure_window{in_window,progress_pct,window_start,window_end,workdays_total,workdays_elapsed}/recent_audit_quality/high_risk_pending/scanner/truncated`，计划只写「工作日进度/近 3 日统计/Top 10」无可绑定字段；⑤ banned_word 去重键是 `title` 以 **`禁用词：`** 开头 | `routers/integration.py:81-85`、`:261-276`；`integration_service.py:1558`/`:1565`/`:1573`/`:1578`、`:1304-1312`/`:1355-1366`、`:1653-1668`；`result_aggregator.py:46`、`text_banned_word_hits.py:100` |
| **`P2-N10`** | `force_rerun` 与 list/issues 的 `limit`+`cursor` 未在 `ROUTES` 体现（原「其他」前 2 条，本轮立项）。`force_rerun` 是规格 D7 规则，不宜继续「不单独立项」 | `schemas/integration.py:56`；`core/security.py:162-165`（level<3 → 403 `FORCE_RERUN_FORBIDDEN`）；`routers/integration.py:113-114`、`:176-177` |
| **`P2-N11`** | IPv6 字面量方括号未剥离，计划判定表与**自身红测**矛盾：`new URL('https://[fd00::1]').hostname === '[fd00::1]'`、`net.isIP(...) === 0`（控制器 `node -e` 实测），按计划「hostname 为字面 IP」规则得 `false`，而红测期望 `true`。另 `servername` 不得用带括号的 hostname，字面 IP 分支应省略 SNI | 仓库既有同形处理 `packages/huaanwork-policy/src/network.ts:31-32`（`hostname.slice(1,-1)`，注释明写 WHATWG 保留方括号）、`client-huaanwork/logic/agentsLogic.ts:117-119` |
| **`P2-N12`** | ① **`validateAgentPackageFiles` 不从包根导出**：`index.ts:1-28` 只重导出 `parseAgentPackageManifest`/`readUnsignedPackageFiles`/`createAgentPackageDigest`/`verifyAgentPackageDigest`/`verifyAgentPackageDirectory` 与 bundle 系列，该函数仅在 `digest.ts:298`，须走 `/digest` 子路径，否则得 `undefined` 并在调用处抛 TypeError；② 计划只引「组合 persona ≤64 KiB」，漏了**单文件 `persona.md`/`skill/SKILL.md` 各 ≤32 KiB 的写入门** | `packages/agent-package-format/src/index.ts:1-28`、`digest.ts:298`；`agent-package/store.ts:37-38`（两个 `32*1024`）vs `agent-package/runtime.ts:18`（`64*1024` 组合上限） |
| **`P2-N13`** | KB 语料**只产不用**：规格 `:325` 要求 `fund-compliance`「结合 HuaAnWork 法规知识库」、`:78` 架构图 `KB -.->|kb_search| P2 & P4`，而计划 `kb_search` **0 命中**、「知识库」只出现在一个 Step 标题里。`kb_search` 是宿主既有回合挂载只读工具，非集成端点 | `huaanwork-host/knowledge/tool-names.ts:8` 的 `KB_QUERY_TOOLS`；`huaanwork-guardrails/knowledge-prompt.ts:99` |
| **`P2-N14`** | 双盲双 lane 需 `subagent` 深度 ≥2，计划 `maxDepth` **0 命中**、无断言。产品默认 2，但编辑器清空后可残留有效值 1，届时 lane 无法派发 | 规格评审 `:135`「双盲需 `subagent` 且深度 ≥ 2…`maxDepth=2`：主会话→成员→lane 刚好够用」 |
| **`P2-N15`** | KB 导出未交叉引用**已登记的服务端缺陷** `P1B-M13`，也未处理兄弟错误 `RESPONSE_TOO_LARGE`。原文案把超限只写成「操作者处置该条记忆」，会让操作者误以为是导出器 bug 或反复重跑可成功 | `2026-12-14-fund-report-phase1b-code-review.md:613`「记忆导出遇到单条超限即停，游标越不过这条，后面的记忆拉不下来；每一页都会同步重读全部 confirmed 文件」；`:553` 已把该阻塞挂在 `#13` 上 |
| **`P2-N16`** | 文档卫生与覆盖：① Global Constraints 称「规格与评审两份**未跟踪**文件」——`git ls-files` 证实规格、规格评审、本计划、本评审**四份均已跟踪**，陈述已失效；② Task 3 的 `EXPECTED` 每包只列 2 个工具，导致**四包中三个的完整工具集永不被断言**；③ Task 6 的 e2e 片段缺 `beforeAll(bootCompositionHost)`/`afterAll(disposeCompositionEnvironment)`，而 `activeCompositionContext()` 在未 boot 时**直接抛错** | `git ls-files` 输出；计划原 `EXPECTED` 映射；`tests/fixtures/expert-team/driver.ts:96-101`（`throw new Error('expert-team composition host is not booted')`），既有范式见 `tests/huaanwork-host/expert-team-composition.spec.ts:20-26` |

`P2-N3` 范围同时扩展：除 Task 2 的 `connect/spawn/port/serverPath` 外，Task 2 夹具还缺 **server.mjs 来源**（须复制实现后的 bridge 字节，不是 Task 1 的 `'// fixture'` 占位）与 **profile 凭证配置**（缺配置子进程 fail-closed 退出，`waitForMcp` 白等 5s）；Task 3 片段缺 `createHash/readdirSync/readFileSync/relative/sep/join/PACKAGES/parseAgentPackageManifest` 全部导入；Task 4 缺 `INSTALLER`、Task 5 缺 `TEAM_TEMPLATE`；Task 6 缺生命周期钩子（见 `P2-N16`③）。

### 11.1 原评审承重结论的二次反证（控制器亲核，不采信转述）

| 声称 | 亲核方式 | 结果 |
| --- | --- | --- |
| `{ok,result}` 包络与三端点包装 | 读 `integration_http.py:21`/`:27`、`integration.py:66`/`:285`/`:295` | 成立 |
| **24 KiB 上限按含包络的完整 wire body 计** | 读 `integration_service.py:100-101`：`len(JSONResponse(content=integration_ok(result)).body)` | 成立（原评审未点明，已补进计划 §1.2） |
| `MEMORY_ITEM_TOO_LARGE` 错误体无游标 | 读 `integration_service.py:1726-1732` + `integration_http.py:33-35` | 成立 |
| diff 消除既有「待处理」问题 | 读 `external_issue_writer.py:556-575` + `schemas/integration.py:36`（`Literal["diff"]`） | 成立（`P2-I9` 升级依据） |
| `section_ids` 空值归一为「全部章节」 | 读 `integration_sections.py:41-52`（`cleaned or None`）+ `mcp_tools.py:558` 的 `minItems:1` | 成立（空数组→空串会静默扩大范围） |
| `TOOL_REGISTRY` 恰 14 项 | 控制器自行正则枚举注册表键 | 成立（推翻原「其他」第 3 条计数 limb） |
| 团队公开名开销 17、全局最长 51 | 读 `dispatch.ts:17`/`:27-29` + `agent-mcp.ts:118`，自行复算四包 | 成立（推翻 `P2-N6`） |
| IPv6 hostname 带方括号、`isIP` 为 0 | `node -e` 实测 | 成立 |
| `validateAgentPackageFiles` 不在根导出面 | 读 `index.ts:1-28` 全文 + `digest.ts:298` | 成立 |
| `--experimental-strip-types` 对本构建脚本足够 | 读三包 `src` 的 import 后缀与语法、`digest.test.ts` 先例、workspace symlink 真实路径 | 成立（**原评审隐含的「命令可能不可运行」被推翻**）；但 `route-errors.ts` 实在 **`src/huaanwork-host/`**，核验席转述的 `huaanwork-guardrails/` 目录有误，已按亲核结果写入计划 |
| 角色层级与 scope 门槛 | 读 `core/rbac.py:12-18`、`api_key_service.py:27-37` | 成立（admin4/rule_admin3/reviewer2/auditor1/fund_accountant1；`issues:write_external`≥2、`memory:read`≥3） |
| `name` 已含 `.md`、`title` 可不同 | 读 `memory_service.py:206-213` | 成立 |
| `limit=100` 合法 | 读 `integration.py:290`（`Query(20, ge=1, le=100)`） | 成立 |
| typo-check digest 与七个标题 | 核验席按计划算法重算 + 控制器读源文件标题 | digest 逐字一致；`15–40`/`smart/full` 字面量**源文件不含**，须由 Step 3 自行写入（计划已写明） |
| 基线无源码漂移 | `git merge-base --is-ancestor` + `git diff --stat bbe8026ca9..HEAD -- …` | 成立（diff 为空） |
| 根 `check` 门禁可用 | 读根 `package.json` scripts | 成立；**`check:desktop-variants` 已不存在**（项目记忆中「该门禁既有红」的条目已失效，本轮不适用） |

---

## 12. 修订回执（本轮对计划正文的改动）

计划由 **799 → 889 行**。全部 4 项阻断与 14 项不阻断均已写入正文；`P2-N6` 撤销后保留 `17`/`51` 并补上推导，避免后续评审反复质疑。

| 位置 | 改动 | 关闭 |
| --- | --- | --- |
| Global Constraints | 基线漂移对账结论；四份文档均已跟踪；单文件 persona/skill ≤32 KiB 与组合 ≤64 KiB 双上限；`validateAgentPackageFiles` 的 `/digest` 子路径与根导出面清单 | `P2-N12`/`P2-N16`① |
| §1.1 | 11-of-14 子集澄清；**三个包**共用正文翻页硬约束 + 数据丢失机制前置说明 | 原「其他」③、`P2-I9` 范围 |
| §1.2 | 新增「响应包络与解包」契约：成功只返回 `result`、`ok:false`/非 2xx 抛带 `code` 脱敏错误、24,576 按完整 wire body、分页字段在 `result` 内层、`MEMORY_ITEM_TOO_LARGE`/`RESPONSE_TOO_LARGE` 错误体形状 | **`P2-I8`** |
| Task 1 Step 3 | hostname 小写化 + **剥 IPv6 方括号**；比对对象改为 `isLanEndpoint`；`localhost`/`.localhost` 有意收紧声明；`servername` 剥括号且字面 IP 省略 SNI；成功只返回 `result` | `P2-N1`/`P2-N11` |
| Task 2 Interfaces + Step 1 | 子集澄清；夹具自足（导入清单、server.mjs 来源、profile 凭证、`port`）；`waitForMcp` 增子进程已退出提前失败 + 250ms socket 超时；**URL/配置负例断言移入 Step 1**；新增包络解包、正文翻页透传（含空 `section_ids` 拒绝）、回写 envelope 三组红测 | `P2-N2`/`P2-N3`/`P2-I8`/`P2-I9`/`P2-I10` |
| Task 2 Step 3 | `ROUTES` 补全 query 构造；**逐工具入参/出参契约表**（含 `file` 字段名、`force_rerun` 403、`limit`/`cursor`、`offset`/`section_ids`、evidence-pack 422/404、UFA `available:false`）；`section_ids` 空值陷阱；回写 envelope + 逐条上限 + `rejected[]`/`eliminated` 透传 + `scanned_section_ids` 消除语义；构建脚本 strip-types 可行性论证与「只许 import 格式包、不许 import desktop src」硬约束 | **`P2-I9`**/**`P2-I10`**/`P2-N9`/`P2-N10`/`P2-N12` |
| Task 3 Step 1 | 工具集改为直接复用 `PACKAGE_TOOLS`（全量断言）；导入与 `PACKAGES` 常量清单；`17` 推导 + 四包 45/50/43/51 复算 + 「>64 不报错只截断加哈希」；七个标题逐字锚点；`15–40`/`smart/full` 须自行写入；新增 persona 翻页/`scanned_section_ids`/`maxDepth`/`kb_search` 字面量断言 | `P2-N6` 撤销后的防复发、`P2-N16`② |
| Task 3 Step 3 | 三包共用翻页硬约束段（含 25,000 字批次 vs 24 KiB 传输的并存关系）；recon 绑定 UFA 真实字段与 evidence-pack 入参；compliance 增 `kb_search`；typo 增双 lane 各自读完整 + `maxDepth` 2；reviewer 增 `禁用词：` 去重键、`scanned_section_ids` 完整性前置、消除明细回报 | `P2-I9`/`P2-I10`/`P2-N9`/`P2-N13`/`P2-N14` |
| Task 4 Step 1 | **回环 HTTPS mock 四步固定写法**（`selfsigned` CA+leaf、SAN 含 127.0.0.1、安装器指向 mock + `--allow-self-signed-tls`、子进程只给 PATH）；「完整参数」释义；新增解包语义红测（`zero_llm`→0、`standard`→1） | **`P2-I11`**（吸收 `P2-N4`）/`P2-I8` |
| Task 4 Step 3 | `getJson` 语义写死（解包/脱敏/20s/24,576/`allowSelfSignedTls`），与 Bridge 四条语义逐字一致；#12 真实字段绑定；**`--role`→scope 对应表**（reviewer 不能导出 KB、auditor 不能回写、health/brief 只需 `metrics:read`） | `P2-I8`/`P2-N7`/`P2-N9`④ |
| Task 5 Step 1 + Step 3 | mock #13 三组载荷改真实包络（含 `RESPONSE_TOO_LARGE`）；Skill 流程补翻页与 `kb_search`；落盘文件名逐字用 `name`（不得用 `title`、不得再加后缀、同名冲突即失败）；`limit=100` 合法性；告警交叉引用 `P1B-M13`；**KB 挂载为操作者动作 + 独立验收项** | `P2-I8`/`P2-N5`/`P2-N13`/`P2-N15` |
| Task 6 Step 1 + Step 3 | e2e 片段补 `beforeAll`/`afterAll` 生命周期；验收新增第 8 项**正文翻页与消除语义数据丢失负例（必跑）**、第 9 项双盲深度、第 10 项 KB 消费路径；第 2/5/6 项补回写明细、IPv6 字面量真机放行、未配置扫描器真机退出 0 | `P2-N16`③/`P2-N11`/`P2-N14`/`P2-N13`/`P2-I9` |
| 完成判据 + 文末 | 判据同步到上述全部契约；**移除文末校准章节**，改为指向本文档的指针段（不引用任何旧措辞） | `P2-N8` |

**机械门禁自查（控制器实跑）**：对修订后计划 grep `agent-package-format build` / `每批 ≤25,000 字` / `校准记录` / 一级导入路径 / 裸 `?mode=content'` → **全部 0 命中**，`P2-N8` 的污染已消除。新增契约命中数：`next_offset` 12、`scanned_section_ids` 10、`issue_source` 6、`包络` 9、`selfsigned` 2、`bootCompositionHost` 2、`kb_search` 6、`禁用词：` 2、`FORCE_RERUN_FORBIDDEN` 2、`P1B-M13` 2、`方括号` 3。交叉引用（§1.1→Task 2 Step 3、Task 2 Step 3→Step 1 第 1/2 组、Task 3→Task 5 Step 3、Task 4 Step 1→Step 3 flag、Task 5→Task 4 mock）逐条解析成立。

> 首轮自查曾发现新写的指针段自身引用了旧措辞、使门禁重新出现 3 处命中——已改写为不含旧措辞的版本后复跑归零。此处如实登记，避免「门禁绿」被误读为一次写成。

### 12.1 本轮未执行项（诚实登记，不得据此宣称 GO）

- **未运行任何 Vitest / pytest / 构建**：本轮对象仍是计划文档，仓库无对应新增测试或源码。所有新写红测的可运行性由静态核对 + 既有先例支撑，**未实跑**。
- **未做独立对抗复评**：本轮由控制器本人校准并修订，**没有第三方对抗席对修订后正文再裁决**。按原 §6 出口条件「关闭后需重新走一遍对抗裁决」，**该条件尚未满足**，故本轮判定为「修订已落盘，待独立对抗复评」，**不是 GO**。
- **未在真机 / 真实 profile 验证**：M2 离线签名、真机全链、第二台机器、Windows ACL、未配置扫描器真机巡检、数据丢失负例均未执行，计划本身标 `BLOCKED/PENDING`。
- **未修改规格、Phase 1a/1b 计划或任何源码**：本轮只改 phase2 计划与本评审文档。`P2-I9` 与规格 `:325` 的关系按「批次粒度 vs 传输上限并存」校准，**未改规格**；若后续对抗席认为仍需规格层澄清，须另行提请 Owner 裁定。
- **未提交、未推送**：改动保持未提交，由操作者决定纳管时机。

---

## 13. 承接：第二阶段校准记录原表（自计划正文迁出，关闭 `P2-N8`）

> 原表位于计划 `## 校准记录（三阶段质检第二阶段，基于 HEAD 0f9208ce7a）`，因引用被替换的旧措辞会污染「旧措辞清零」门禁，现逐字迁入本文档保存。计划正文已移除该章节。

| 编号 | 初评级别 | 裁决 | 正文修订点 |
| --- | --- | --- | --- |
| I-1 | Important | 成立 | Task 2 Step 3 删除不存在的 `@huaanwork/agent-package-format build` 前置步骤，改为 `node --experimental-strip-types` 直接运行并动态 import 源码导出；Task 2 Step 4 Run 命令、Task 3 Step 3 与 Task 6 Step 1 的构建脚本调用同步加该 flag |
| I-2 | Important | 成立 | Task 4 Step 1 参数化用例增 `scanner_configured=false && scanner_running=false → 退出 0`；Step 3 代码段改为 `scanner_configured === true && scanner_running !== true` 才报警；补充约束改为"契约已含 `scanner_configured`" |
| I-3 | Important | 成立 | Task 1 Produces 增补 `isDefaultLanUrl()`；Step 3 补与红测五组用例对应的判定表及 `requestIntegration()` 三分支分工 |
| I-4 | Important | 成立 | §1.2 固定 `apiBaseUrl` 为纯 origin 且 fail-closed 拒绝路径前缀，`requestIntegration()` 统一拼 `/api/v1/integration`，自动化 `getJson(path)` 要求 `path` 自带前缀；Task 2 Step 3 增实际请求 URL 断言与配置负例 |
| I-5 | Important | 成立 | Task 5 Step 1 增 #13 两页翻页红测与 `MEMORY_ITEM_TOO_LARGE` 显式失败红测；Step 3 导出器按 `next_cursor` 循环、`limit=100`、落盘 SHA-256 与服务端比对、超限时 `complete:false` + 告警 + 退出 1；参数表增 `--admin-config`；完成判据同步 |
| N-1 | Minor | 成立（修正建议） | Task 3 Step 1 断言改为 `### 类别 N：` 标题锚点并增 `### 类别 5：专名前后不一致`；负断言改为 `not.toContain('### 类别 7'/'### 类别 6b')`——源 SKILL.md 正文含「原类别 7 已移除」字样，初评建议的 `not.toContain('类别 7')` 会误红 |
| N-2 | Minor | 成立，级别上调 Important | 宿主 `agent-package/runtime.ts` 以 `waitForTcp` 轮询就绪，计划测试缺此步会近乎必然 `ECONNREFUSED`；Task 2 Step 1 增 `waitForMcp` TCP 轮询 helper，`startedAt` 保持在 spawn 之前，Step 4 Expected 明确计时起点 |
| S-1 | 补充 Important | 成立 | Task 1 Step 1 动态导入路径由 `../scripts/fund-audit/bridge-core.mjs` 修正为 `../../scripts/fund-audit/bridge-core.mjs`（spec 位于 `tests/huaanwork-host/`，既有 spec 均为两级回退），否则 Step 2 红测因路径错误而"假红"、Step 4 永不转绿 |

初评"待执行者确认"项已由需求方确认：phase1b owner rulings 实际位于 `2026-12-14-fund-report-phase1b-code-review.md` §14.6/§14.7，phase1b 计划正文无 rulings；本计划 Task 5 对债 #13 的承接据此校准，无需另行改文。

> 注：本表 `N-1` 行（typo 标题锚点修正）在原评审 §3 的 `P2-I1`–`P2-I7` 映射中**没有对应条目**，属第二阶段实际改过但未被原评审单独立项的第 8 处正文修订。迁出后在此保留，避免轨迹丢失。

---

## 14. 独立对抗复评（2026-12-18，第三模型 `code-review-adversary`）

- **触发**：§6 出口条件「关闭后需重新走一遍对抗裁决」与 §12.1 控制器自登记「未做第三方对抗复评、不是 GO」。按此把 §10–§13 的第二轮复核校准结论交第三模型独立反证。
- **方法**：`code-review-adversary`（deepseek-v4.1-flash，只读）独立读计划正文（889 行）与本文档全文、对照实现仓/规格逐条构造反例；控制器本人不采信其转述，对承重结论另做读码与 node 实测复现。本轮沿用「反证优先」：只有无法构造成立反例时才判该条成立。
- **环境对账**：文档仓 HEAD `6bbdf341a3`、工作树仅计划与本文档两份 `M`；实现仓 HEAD `7ccbbed`；计划自述源码基线 `bbe8026ca9` 对 `dsh-plugin-huaanwork/{src,agent-packages,templates}` 与 `packages/` 零源码漂移已复核。
- **判定**：**`Request changes` / 不通过**。新增阻断 **2**（`Q-1`/`Q-2`），Minor **11**（`Q-3`–`Q-11`）。原四项阻断中 `P2-I8`/`P2-I9`/`P2-I10` 经反证成立，`P2-I11` 的「固定写法」未真正关闭（即 `Q-1`）。**本判定为当前最新放行口径，取代 §13 之前的自评；按 §9 纪律旧节原文保留不覆盖。**

### 14.1 阻断（未修，阻断放行）

#### Q-1（阻断）· Task 4/5 的进程内 HTTPS mock 与 `spawnSync` 互相死锁，`expect(status).toBe(0)` 永不可能成立

- **位置**：计划 `:518`、`:527`（`spawnSync(process.execPath, …)`）、`:537`（自足导入含 `spawnSync` + `node:https.createServer`）、`:541-542`（进程内 `createServer({key,cert}, handler)` 起回环 mock）、`:548`（解包语义红测要求健康脚本退出 0）、`:670`（Task 5 KB 导出器复用同一 mock 模式）。
- **失败场景**：worker 照「固定写法」在 spec 内 `createServer` 起 mock、`spawnSync` 跑 `fund-audit-health-check.mjs`。`spawnSync` 阻塞测试进程事件循环，进程内 HTTPS 服务器无法完成 TLS 握手；子进程等满 20s `AbortController` 后取消并退出 1，`spawnSync` 返回 `status=1`，所有依赖该 mock 的用例（含 `zero_llm→0` 解包红测）确定性失败。该模式向 Task 5 导出器用例传播。
- **亲核实测**：控制器另跑同形最小复现（同进程 `http.createServer` + `spawnSync` 子进程 `fetch`，超时 2s）→ `status=1, signal=null, stdout="TIMEOUT"`，子进程始终收不到响应。对抗席同形复现 `status null / signal SIGTERM`。两路独立实测一致。
- **结论**：`P2-I11` 的 URL/参数互斥已消除、证书与 flag 属实，但原始失败场景「断言不可能成立」未消除，故 `P2-I11` **未真正关闭**。
- **最小修法**：带 mock 的子进程用例改 async `spawn`（await `'close'`，收集 stdout/stderr）或 `execFile`；`spawnSync` 只留给不触网用例（如缺目录负例）；同步修正 `:537` 导入清单、`:543` 措辞，并在 Task 5 `:670` 写明导出器同样必须 async spawn。

#### Q-2（阻断）· 安装器写出的自动化任务不在宿主读取的文件里，且缺 `id`/`createdAt`，D10 自动化不会运行

- **位置**：计划 `:509`（测试读 `fund-audit-automations.json`）、`:581-604`（模板两对象 + 输出到 `{profileDir}/fund-audit-automations.json`）、`:848-849`（Task 6 要求运行记录、通知、51 次/50 条窗口）。
- **宿主事实**（亲核 `stores.ts`）：注册表固定为 `{profileDir}/automations.json`（`:447`）；`isAutomationInfo` 要求 `id: string`、`createdAt: number`（`:450-463`）；`readAutomationRegistry` 对不合规条目**静默过滤**（`:476-492`）；模板只读内置 `templates/automations.json`（`:654-661`，而计划 `:19` 禁止修改它）；`src/` 全文无 `fund-audit-automations` 引用。
- **失败场景**：安装器成功退出、任务文件内容正确、`fund-audit-automations.spec.ts` 通过；但宿主启动后只读 `automations.json`，两条任务从未注册——每日简报与每小时巡检永不触发，`automation/run-end → notifyRunFailed()` 通知与 50 条运行窗口均不存在。即使自行并入 `automations.json`，因缺 `id`/`createdAt` 且外层为数组而非 `{automations:[…]}` 注册表对象，仍被 `isAutomationInfo` 静默丢弃。
- **最小修法**（二选一，推荐前者）：① 安装器改为向 `{profileDir}/automations.json` 合并（不存在则建 `{automations:[]}`；既有条目保留；每条补 `id`(UUID)/`createdAt`(ms)/`projectId:null`/`enabled`/`command`/`schedule`），按 `isAutomationInfo` 断言，Task 4 红测改验宿主可见路径；② 或把「在 GUI 由模板创建两条自动化」写成操作者动作 + Task 6 验收前置，并完成判据登记。

### 14.2 不阻断项（Minor，修订时顺手写入）

| 编号 | 发现 | 决定性证据 |
| --- | --- | --- |
| `Q-3` | §1.2 `:97` 把 `health.llm_mode` 举为「禁止的整包直读」，但 Task 4 `:608/:613` 明确 `health` 已是解包后的 `result` 并直接读该字段，两处自相矛盾；照 `:97` 字面会把正确写法判为禁止项 | 计划 `:97` vs `:608`/`:613`/`:548` |
| `Q-4` | Task 5 `:760` 用「循环携带上一次响应 `result.next_cursor`」描述解包后取值；按 §1.2 `getJson` 已返回 `result`，字面写 `page.result.next_cursor` 得 `undefined`（响亮失败，非静默） | 计划 `:95`/`:606`/`:760` |
| `Q-5` | `selfsigned@5.5.0` 实为 `dependencies`（`package.json:418`）而非 `devDependencies`（`:432` 起）；依赖确已声明、可 import，仅措辞失准 | `dsh-plugin-huaanwork/package.json:418`、`:432-433` |
| `Q-6` | Task 5 Step 1 `:655` 引用常量 `TEAM_TEMPLATE`，但 Task 5 无导入清单/常量定义（原 `P2-N3` 扩展已点名该缺口，仍未闭合） | 计划 `:655`（唯一出现处） |
| `Q-7` | Task 2 组3 `:274` 断言 URL 参数序 `?mode=content&offset=1200&section_ids=…`，但 `:296` 为 `qs({mode, section_ids, offset})` 未规定排序；按对象插入序实现会在绿灯阶段确定性失败 | 计划 `:274` vs `:296` |
| `Q-8` | `get_sections_toc` 表里 `:295/:312` 称支持可选 `section_ids`，但服务端 toc 分支实际忽略该参数 | `integration_service.py:1157-1158`、`integration_sections.build_sections_toc` |
| `Q-9` | 本文档 §10.2 第2条称「25,000 字在三处（两个 persona + SKILL）」与 HEAD 事实不符：`git show HEAD` 仅 `:413`(compliance persona) 与 `:666`(SKILL) 两处、1 个 persona；修订后正文以共用约束(`:471`)+compliance(`:474`)+SKILL(`:752`) 覆盖三 persona，实质达标 | `git show HEAD:…plan.md \| grep`，两个历史提交均 2 处 |
| `Q-10` | §1.2 `:91` 说「测试注入 transport」、Task 2 四组「mock transport」，但注入缝（函数参数或模块级钩子）未定义，worker 需自行发明 API；不阻塞，建议显式写一笔 | 计划 `:91`、`:272-275`、`:108` |
| `Q-11` | `get_ufa_summary` 出参表 `:315` 漏 `truncated`（超限时会追加 `truncated:true`，仅极端体量出现） | `integration_service.py:1368-1373` |

### 14.3 对抗逐组裁决（对 §10–§13 校准结论的反证结果）

| 组 | 裁决 | 说明 |
| --- | --- | --- |
| A1 `P2-I8` | 成立（关闭），带 Minor 措辞矛盾（Q-3） | 全计划无整包直读/二次解包路径；mock 载荷全带真实包络 |
| A2 `P2-I9` | 成立（关闭） | 入参/出参、空数组陷阱、三 persona 共用硬约束、Skill、数据丢失前置、红测均落盘且与实现仓吻合 |
| A3 `P2-I10` | 成立（关闭） | envelope、必填 `issue_source`→422、逐条上限、`rejected[]`/`eliminated`、消除语义前置与 schema/校验器逐字吻合 |
| A4 `P2-I11` | **推翻（未关闭）** | 证书两段式、SAN `{type:7,ip:'127.0.0.1'}`、flag、参数集释义均属实；但 `spawnSync` 死锁使断言仍不可能成立（Q-1）；附带 selfsigned 依赖类别写错（Q-5） |
| B §10.1 全部纠正 | 成立 | N6 整条撤销、N1→`isLanEndpoint`、14 工具/10 端点/11 路线、3 处不精确（含 `runtime.ts` 精确行号）全部亲核吻合 |
| B §10.2 修法偏差 | ①成立；②**推翻**（Q-9）；③成立 | ①25k 出自规格 `:325`、批次/传输并存正确；②「三处/两 persona」计数错误但修订后实质达标；③数据丢失定性有 `external_issue_writer.py:556-577` 支撑 |
| C 14 项不阻断 | 13 项成立，N3 的 Task 5 部分未修（Q-6） | N1/N2/N4/N5/N7–N16 均实质写入且无新矛盾；`TEAM_TEMPLATE` 仍无定义 |
| D 机械门禁与承重事实 | 成立 | 旧措辞实测全 0（裸 `../scripts/fund-audit` 0 命中、2 处均为 `../../`）；§12 计数与 `grep -c` 逐项一致；指针段干净；四文档已跟踪；`check:desktop-variants` 不存在；基线零漂移；typo-check digest 复算一致 |
| E 校准新缺陷 | 部分成立，另发现 Q-1/Q-2/Q-7/Q-8 | Task 2 组1/2/4、Task 4 解包语义、Task 5 三组 mock、新参数无越界均成立；校准自身漏掉 mock 可运行性、自动化注册路径、参数顺序、toc 参数 |

### 14.4 控制器亲核回执

- **Q-1 独立实测**：同进程 `http.createServer` + `spawnSync` 子进程 `fetch`（2s 超时）→ `status=1, signal=null, stdout="TIMEOUT"`；与对抗席 `status null / signal SIGTERM` 一致。
- **Q-2 亲核**：`grep -nE "automations\.json|isAutomationInfo|readAutomationRegistry" stores.ts` → `:447` 路径、`:450-463` `createdAt`、`:476-492` 过滤；`grep -rn "fund-audit-automations" src/` → 无命中。
- **Q-5 亲核**：`node -e` 读 `package.json` → `dependencies.selfsigned=5.5.0`、`devDependencies.selfsigned=undefined`。
- **Q-9 亲核**：`git show HEAD:…plan.md | grep` → 仅 2 行（413/666）；对抗席另核两个历史提交均 2 处。
- **门禁复跑**：旧措辞 `agent-package-format build` / `每批 ≤25,000 字` / `校准记录` / 裸 `?mode=content'` 全 0；§12 新增契约计数 `grep -c` 逐项吻合（12/10/6/9/2/2/6/2/2/2/3）。
- **环境**：`git rev-parse HEAD=6bbdf341a3`；`git status --short` 仅两份文档 `M`；`merge-base --is-ancestor bbe8026c HEAD` 真；`git diff --stat bbe8026c..HEAD -- dsh-plugin-huaanwork/{src,agent-packages,templates} packages` 为空。

### 14.5 未执行项（诚实登记，不得据此宣称 GO）

- 本轮对象仍是计划文档，仓库无对应新增测试或源码；所有红测可运行性仅由静态核对 + 同形最小复现支撑，**未实跑 Vitest / pytest / 构建**。
- 未修改规格、Phase 1a/1b 计划或任何源码；本轮只新增本文档 §14 一节。
- 未提交、未推送；工作树改动由操作者决定纳管时机。
- 关闭阻断后仍须按 §6 出口**重走一遍独立对抗裁决**（本轮第三阶段结论为不通过，不因任何自评放行）。

### 14.6 放行出口（更新 §6）

- [ ] **Q-1**：Task 4/5 所有「mock + 子进程」用例改 async `spawn`/`execFile` 等退出（或 mock 独立进程），修正 `:537`/`:543`/`:670`。
- [ ] **Q-2**：自动化注册接入 `{profileDir}/automations.json`（补 `id`/`createdAt`/registry 形状，按 `isAutomationInfo` 断言）或改显式操作者步骤入 Task 6/完成判据。
- [ ] 建议同批 Q-3–Q-11 的 Minor 措辞/常量/顺序/计数修正（其中 Q-9 为本文档自身错误，须改 §10.2②）。
- [ ] 关闭后重新走一遍独立对抗裁决。

---

## 15. 第三轮：§14 对抗意见的复核与修订（控制器，2026-12-18）

- **触发**：操作者「看一下 plan review 最新的评审意见，然后修订计划」。
- **方法**：沿用反证优先。§14 的 2 项阻断与 9 项 Minor 逐条独立取证，**不采信对抗席转述**；Q-1 由控制器另跑同形最小复现，Q-2/Q-5/Q-8/Q-9/Q-11 由控制器亲自读码/`node -e`/`git show` 复核。
- **结论**：**§14 全部 11 条成立**（含推翻我方 §10.2② 计数的 `Q-9`）。另发现 **§14 给 `Q-2` 推荐的修法①本身不完整**，照抄仍会产出永不触发的任务（见 15.1）。`Q-2` 的修法方向属产品裁定，已提请操作者拍板。

### 15.1 逐条反证回执

| 编号 | 裁决 | 控制器亲核证据 |
| --- | --- | --- |
| **`Q-1`** | **成立（阻断）** | 自跑最小复现：同进程 `http.createServer` + `spawnSync` 子进程 `fetch`（2s 超时）→ 子进程 stdout 只有 `TIMEOUT AbortError`，**始终收不到响应**。机制确认：`spawnSync` 阻塞事件循环，进程内 server 无法握手。与对抗席 `status null / SIGTERM` 同因异果（本复现子进程自行 catch 后 exit 0，健康脚本按契约会 exit 1），死锁结论一致 |
| **`Q-2`** | **成立（阻断）** | `stores.ts:446-448` `automationRegistryPath = join(storageRoot,'automations.json')`；`:450-463` `isAutomationInfo` 要求 `id:string`/`projectId:string\|null`/`name`/`kind`/`schedule` 对象/`createdAt:number`；`:476-492` 不合规条目 `.filter(isAutomationInfo)` **静默丢弃**、外层必须是 `{automations:[…]}`；`:654-661` `TEMPLATES_PATH` 写死内置 `templates/automations.json`；`grep -rn fund-audit-automations src/` → **0 命中**；`runsDir(config.profileDir)`（`index.ts:275`）证实 storageRoot==profileDir |
| **`Q-3`** | 成立 | 计划 `:97` 原文把 `health.llm_mode` 列为禁止项，而 Task 4 代码段的 `health` 已是解包后 `result`，两处字面冲突 |
| **`Q-4`** | 成立 | 计划 `:760` 写「上一次响应 `result.next_cursor`」，与 §1.2「`getJson` 已返回 `result`」冲突，字面实现得 `undefined` |
| **`Q-5`** | 成立 | `node -e` 读 `dsh-plugin-huaanwork/package.json`：`dependencies.selfsigned = 5.5.0`、`devDependencies.selfsigned = undefined`。我方 §12 与 Task 4 原文误写 devDependency |
| **`Q-6`** | 成立 | `grep -n TEAM_TEMPLATE` 全计划**仅 1 命中**（使用处），无定义；我方 §12 声称已补 Task 5 导入清单，实际只补了 Task 2/3/4/6 |
| **`Q-7`** | 成立 | 断言写死 `?mode=content&offset=…&section_ids=…`，而 `ROUTES` 是 `qs({mode, section_ids, offset})`，按插入序必然产出 `mode,section_ids,offset`，绿灯阶段确定性失败 |
| **`Q-8`** | 成立 | `integration_service.py:1157-1158`：`if mode == "toc": return build_sections_toc(sections)`——**不传 `section_ids`**；`build_sections_toc(sections)` 签名只接受 sections。我方参数表给了假承诺 |
| **`Q-9`** | **成立（我方错误）** | `git show HEAD:…plan.md \| grep 25,000\|25000` → 仅 `:413`（compliance persona）与 `:666`（SKILL）**两行**。§10.2② 已就地更正并留纠错注 |
| **`Q-10`** | 成立 | 计划多处写「注入 transport / mock transport」，但注入缝签名与边界从未定义 |
| **`Q-11`** | 成立 | `integration_service.py:1368-1373`：缩减 `chapter_distribution`/`top_failed_rules` 时 `payload["truncated"] = True`，仍超限则 500 `RESPONSE_TOO_LARGE`。我方出参表漏 `truncated` |

**§14 修法①的不完整之处（控制器新发现，对抗席漏）**：`automations-store.ts:244-250` 的 `dueAutomations` 要求 **`item.nextRunAt !== undefined`** 且 `nextRunAt <= now` 且在宽限内才触发；`:270-273` 的 `missedAutomations` 对 `nextRunAt === undefined` 直接 `continue`。而 §14 `Q-2` 修法①只列了补 `id`/`createdAt`/`projectId`/`enabled`/`command`/`schedule`——**照它写出的任务永不触发、也不会被补跑**，等于把「文件路径错」换成「字段缺失」，阻断未消除。另：`createAutomation` 受 `MAX_AUTOMATIONS = 50`（`automations-store.ts:49`）约束；宿主写注册表用**进程内** promise 锁 + 原子 rename（`stores.ts:440-444`、`:508-515`），沙箱外安装器并发写**无跨进程互斥**，可能覆盖宿主写入。

### 15.2 `Q-2` 方向裁定（操作者拍板）

控制器把上述两点（修法①缺 `nextRunAt`、跨进程写竞争）连同两个可选方向提请操作者裁定，**操作者选择「操作者 GUI 注册」**：

- 安装器只写脚本/凭证/`.profile-root` 与 **`fund-audit-automations.reference.json`** 参考件（模板形状，**不含 `id`/`createdAt`/`nextRunAt`**），并打印两条任务的 GUI 创建参数与「本文件不会被宿主自动读取」提示。
- 两条任务由操作者在自动化界面新建，宿主 `createAutomation` 自动生成 `id`/`createdAt`/`nextRunAt`——**无需在零依赖脚本里复刻 `nextFireAfter` 的 weekly/hourly 语义，也无跨进程写竞争**。
- 与本计划既有「安装器不修改 agents-state、团队默认不启用、由操作者在 catalog 安装后启用」是同一模式，不新增信任面。
- 代价如实登记：D10 自动化多一步操作者动作；`templates/fund-audit/automations.json` 降为操作者参考源（宿主模板加载器只读内置文件，本来也不会读它）；**「任务真的注册并触发」只能在 Task 6 真机验收**，参考件单测不得冒充。

### 15.3 修订回执（计划 889 → 920 行）

| 位置 | 改动 | 关闭 |
| --- | --- | --- |
| Global Constraints `:30` | 补「任务注册是操作者 GUI 动作、宿主只读 `automations.json` 且要求 `nextRunAt`、安装器只写参考件」 | `Q-2` |
| 文件职责表 `:44` | 安装器职责补「不写宿主 automations 注册表」 | `Q-2` |
| §1.2 解包契约 | 禁止项改为「① 对已解包值二次解包 ② 拿**未解包原始 body** 直读业务字段」，并显式声明 Task 4 的 `health.llm_mode` 是**正确写法** | `Q-3` |
| Task 1 Step 3 | 新增**测试注入缝定义**：`requestIntegration(routePath, args, options?)` 的 `options.transport` 签名 + 三条边界（只替换 socket 层、安全负例不得绕过策略、生产不得经 env/CLI 启用） | `Q-10` |
| Task 2 Step 1 组3 | 参数断言改为 `new URL(actual).searchParams` **逐键比对、显式禁止断言排列顺序** | `Q-7` |
| Task 2 Step 3 | `ROUTES.get_sections_toc` 去掉 `section_ids`；参数表 toc 行改为「仅 `mode=toc`，不接受 `section_ids`（服务端忽略）」；UFA 行补 `truncated` 与 500 `RESPONSE_TOO_LARGE` | `Q-8`/`Q-11` |
| Task 4 Step 1 | 新增**同步/异步硬规则** + `runNode` async spawn helper；`readReference` 读 `.reference.json`；缺目录负例保留 `spawnSync`（不触网）；`makeInstalledProfile(handler)` 改 async 并返回 `{profile,port,close}`、要求 `finally` 关闭；导入清单补 `spawn`；`selfsigned` 更正为 **`dependencies`**；新增 **Q-2 裁定段**（宿主注册表事实 + 四条安装器约束 + 验收归属）；解包红测显式要求 `runNode` | **`Q-1`**/**`Q-2`**/`Q-5` |
| Task 4 Step 3 | 输出文件改 `.reference.json` 并声明非注册表、禁写 `automations.json`；补宿主 `spawn(pwsh/bash, ['-lc', command])` 执行事实；要求 stdout 打印 GUI 创建参数 | `Q-2` |
| Task 5 Step 1 | 新增导入与常量清单（**`TEAM_TEMPLATE`**/`SKILLS`/`EXPORTER`/`parseSkillMarkdown`）；KB 用例显式要求复用 Task 4 mock + **async spawn** | `Q-6`/`Q-1` |
| Task 5 Step 3 | `result.next_cursor` → **`page.next_cursor`**，并显式禁止 `page.result.next_cursor` | `Q-4` |
| Task 6 Step 3 | 新增**前置必做段**：操作者 GUI 新建两条任务 → 核对宿主已写 `id`/`createdAt`/`nextRunAt` → `automation.list` 可见；未完成则第 6/7 项标 `BLOCKED`。第 6 项补 `trigger=schedule` 真实触发证据；第 7 项点名 `RUNS_LIMIT=50` 与 `AUTOMATION_SESSION_RETAIN_LIMIT` 区别 | `Q-2` |
| 完成判据 | 自动化条目改为「已 GUI 注册 + 宿主写入三字段 + 50 条窗口 + `trigger=schedule` 证据 + 安装器未触碰注册表」 | `Q-2` |
| 本文档 §10.2② | 计数由「三处/两 persona」更正为「两处/一 persona + 一 Skill」，并留纠错注 | `Q-9` |

### 15.4 机械门禁与一致性自查（控制器实跑）

- 旧措辞清零：`agent-package-format build` / `每批 ≤25,000 字` / `校准记录` / 裸 `?mode=content'` → **全 0**。
- `fund-audit-automations` 全部命中已核对：参考件一律带 `.reference`，其余命中是测试文件名 `fund-audit-automations.spec.ts`（与注册表无关）与「宿主不读它」的说明句。
- `spawnSync` 全部命中已核对：仅存于硬规则说明、缺目录负例（不触网）、以及「不得用 spawnSync」的禁止句；触网用例一律 `runNode`/async spawn。
- `devDependency \`selfsigned\`` → 0 命中（已更正为 `dependencies`）。
- `TEAM_TEMPLATE` 现有定义处与使用处各 1 命中。
- 交叉引用解析成立：Task 5 → Task 4 mock/硬规则；Task 4 Step 3 → Step 1 的 Q-2 裁定；Task 6 前置 → 第 6/7 项 `BLOCKED` 条件。
- **首轮自查后又抓到一处同类缺口**：新写的 Task 4 片段引用了未定义的 `healthyHandler`（与 `Q-6` 同类）。已改为片段内联 handler，复跑 `grep -c healthyHandler` → 0。此处如实登记，避免「一次写成」的错觉；计划行数因此由 916 增至 920。

### 15.5 未执行项（诚实登记，不得据此宣称 GO）

- **未实跑 Vitest / pytest / 构建**：对象仍是计划文档，仓库无对应新增测试或源码。Q-1 的最小复现是**独立同形脚本**，不是计划红测本身；新写红测的可运行性仍由静态核对 + 同形复现支撑。
- **未做本轮修订后的独立对抗复评**：本轮由控制器本人复核 §14 并修订，**没有第三方对修订后正文再裁决**。按 §6 / §14.6 出口条件，**仍须重走一遍独立对抗裁决**，故当前判定为「修订已落盘，待独立对抗复评」，**不是 GO**。
- **未在真机 / 真实 profile 验证**：M2 签名、真机全链、GUI 注册两条任务、`trigger=schedule` 触发、51 次/50 条窗口、数据丢失负例、Windows/第二台机器均未执行。
- **未修改规格、Phase 1a/1b 计划或任何源码**：本轮只改 phase2 计划与本文档。`Q-2` 的方向由操作者裁定，未改规格 D10 文字；若后续对抗席认为规格需同步澄清「自动化注册为操作者动作」，须另行提请 Owner。
- **未提交、未推送**：工作树仅计划与本文档两份 `M`，纳管时机由操作者决定。
