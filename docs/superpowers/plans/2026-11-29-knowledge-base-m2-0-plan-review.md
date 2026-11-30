# 《知识库 M2-0（旧版 Office 选型与样本验证门禁）》计划评审意见（Plan Review）

- **日期**：2026-11-29
- **审阅目标**：[`2026-11-25-knowledge-base-m2-0-legacy-office-spike.md`](./2026-11-25-knowledge-base-m2-0-legacy-office-spike.md)（88 行，Task 1–3）
- **对照基准**：
  - 设计规格：[`2026-11-24-knowledge-base-design.md`](../specs/2026-11-24-knowledge-base-design.md)（v2.5 §§0、2.3、6.2、6.3、11.1、11.2、12、13 `D4`/`D16`）
  - 六轮评审：[`2026-11-24-knowledge-base-design-review.md`](../specs/2026-11-24-knowledge-base-design-review.md)（§14 `K5-I6`、§15、§17）
  - 仓内事实：`dsh-plugin-huaanwork/package.json`（`verify:licenses` / `verify:notices`）、`dsh-plugin-huaanwork/scripts/verify-licenses.mjs`、`scripts/verify-packaged-runtime.ts`、`dsh-plugin-huaanwork/tests/fixtures/knowledge/generators.ts`、`dsh-plugin-huaanwork/src/huaanwork-host/knowledge/extractors/`
- **代码基线**：外层仓库 `master` `937e3b4442`（M1-3 已合入）；计划文件自 `c512e33005` 起跟踪；上游子模块只读核验，未改动。
- **评审方法**：主会话只读核查。逐条对照规格与评审原文；对计划引用的命令、脚本、常量、夹具约定和 `status_reason` 取值逐项读码反证；未修改计划、规格或实现文件。
- **首轮判定（2026-11-29）**：**`ITERATE`（未达到可实施质量基准，暂不按 Task 1→3 执行）。** 阻断 **0** 项 / 同轮应补 **5** 项（`P2-I1`～`P2-I5`）/ 不阻断 **6** 项（`P2-N1`～`P2-N6`）。**0** 项要求推翻总体方向（非 NO-GO）：门禁范围、12 类样本矩阵与规格锚点成立，问题集中在样本证据、选型判定、执行命令、体积测量和交付物完整性。
- **Owner 裁定（2026-11-29）**：`R-1` 格式级 fail-closed 接受、`R-2` 允许真旧版 Office 产样本，见 §5。裁定后无待拍板项；相关修法仍须写入计划正文并聚焦复审。
- **当前准入**：`ITERATE`，出口见 §6。

严重度口径（沿用 M1-1 / M1-2 / M1-3 先例）：

- **阻断（B / Blocker）**：安全边界 fail-open、违反 `AGENTS.md` 强制前置门禁、上游/宿主真实契约不成立导致核心链路必然失效或挂死、跨里程碑硬冲突或关键能力全计划无人认领。
- **同轮应补（I / Important）**：规格点名的行为、上限、状态机或判别性证据缺失/漂移，实施时会迫使执行者临场发挥或使门禁结论不可复核。
- **不阻断（N / Minor）**：术语精度、命令/路径细节或可顺手收敛的边角问题，不阻塞主链路正确性。

---

## 1. 已对齐、可保留的部分

1. **门禁定位与规格映射完整。** 计划 Goal（L5）与规格 §6.2 L255、§12 L604、`D4` L616、`D16` L628 对齐；Architecture（L7）明确"不阻断 M1、不在门禁前引入生产依赖"，与评审 `K5-I6`（§14 L386）的"若只能先写研究任务，应把它列为 M2 的前置门禁"一致。
2. **12 类样本覆盖规格点名项。** L52–L67 逐行覆盖 UTF-16LE 中文、表格/页眉页脚、FastSave、加密/损坏、BIFF8/BIFF5、PPT 文本原子与增量编辑、伪装扩展名、畸形长度字段；计数确为 12。坐标 `{ kind: 'sheet', sheet, rowStart, rowEnd }` 与 `{ kind: 'slide', slide }` 与规格 §6.2 L253 完全一致。
3. **安全底线表述保守。** L20 明确 FastSave 要么正确应用 Piece Table，要么 fail-closed，绝不复活已删正文；加密/DRM/损坏流 skipped + `status_reason`；256 MB 堆、60 秒超时、10 MB 文本上限与规格 §2.3 L75、§6.2 L246 一致。现有 `encrypted`（`extractors/pdf-text.ts:190`）与 `corrupt-pdf`（`:198`）为 `corrupt-ole2` 提供了命名先例。
4. **工具与常量引用基本属实。** `corepack yarn workspace dsh-plugin-huaanwork verify:licenses` 的 workspace 名正确（`dsh-plugin-huaanwork/package.json` 的 `name` 字段）；`verify:licenses` / `verify:notices` 脚本与 `THIRD_PARTY_NOTICES.md` 均存在于该 workspace；1,500 files / 128 MiB 在 `scripts/verify-packaged-runtime.ts:71-75` 有真实常量。
5. **交付方向正确。** 选型报告、样本矩阵、规格 §6.2/§12 回填三件套与评审 `K5-I6` 的闭环要求一致；Task 3 的提交范围覆盖报告与两份规格文档，方向成立（范围仍见 `P2-I5`）。

## 2. 阻断项（B — 必须先修订计划，否则不可开工）

**0 项。** 计划没有安全 fail-open 表述，没有与 `AGENTS.md` 硬门禁冲突，没有要求推翻 M2 架构，也没有把 M1 已锁定能力拖回未决状态。下面的 5 项同轮应补不改变总体方向；但在写入计划前，Task 1–3 无法被独立执行者按现稿复核。

## 3. 同轮应补项（I — 修订计划时一并写入正文）

### P2-I1【样本证据】样本来源、夹具形态与证据等级未定义，且计划内部口径冲突

- **位置**：Architecture L7（"真实样本测试矩阵"）与 Task 2 L49（"合成/脱敏样本集"）冲突；Task 2 Step 2 L69 未写来源与执行方式。
- **规则与实证**：
  - 规格 §11.2 L592 要求"经 M2-0 锁定的 `.doc`/`.xls`/`.ppt` 真实中文样本可正常提取或按边界 fail-closed"。
  - 仓内 knowledge 夹具惯例是纯 JS/TS 字节构造：[`generators.ts`](../../../dsh-plugin-huaanwork/tests/fixtures/knowledge/generators.ts) 生成最小 docx/xlsx/pptx、ZIP 炸弹、加密 ZIP 与超条目 ZIP；中文 CID PDF 在 `src/huaanwork-host/knowledge/pdf-fixture.ts`。`git ls-files` 中没有任何 `.doc/.xls/.ppt` 二进制夹具。
  - Word FastSave 与 PowerPoint 增量保存是 Microsoft Office 专有保存行为，LibreOffice 不提供对应生成能力；仅靠最小合成文件无法证明这两行的真实行为。
  - 计划未指定：生成器路径、真 Office 产样本的来源/版本、样本是否入库、每格证据等级、拿不到时的处理。
- **修法（含 §5 `R-2` 裁定）**：
  1. Task 2 `Files:` 拆成两类：`tests/fixtures/knowledge/legacy-office/generators.ts`（纯 JS 构造：标准/表格/损坏/伪装/畸形长度/超时）与 `tests/fixtures/knowledge/legacy-office/office-produced/`（真 Office 产出，或"生成记录 + 校验和"二选一）。
  2. 真样本在隔离 VM 中用非机密合成内容生成；报告逐样本记录 Office 产品与版本、OS、生成步骤、脱敏处理；禁止带客户数据；入库前核对体积与许可证。
  3. 报告矩阵每格必须标证据等级：`E2E-REAL` / `E2E-SYNTHETIC` / `UNIT` / `MOCK` / `BLOCKED`；未实跑的格不得写成"通过"。
  4. FastSave 与 PPT 增量两行建议优先用真 Office 样本；纯 JS 构造样本保留为回归与损坏场景。
  5. Task 3 的 `git add` 纳入生成器/夹具（见 `P2-I5`）。

### P2-I2【判定规则】"选型锁定"没有可判定标准与出口

- **位置**：Task 1 Step 1 L29–L34（只有"对比"）；Task 3 Step 1 L79（直接回填）。
- **规则与实证**：计划没有必拒项、比较维度、平手规则、`locked` 的定义（报告填到什么程度、谁签字），也没有"无合格候选"的出口。规格 §12 L604–L605 把 `.doc`/`.xls`/`.ppt` 三种格式都列入发布范围，若不预先定义出口，回填会变成不可复核的叙述。
- **修法（含 §5 `R-1` 裁定）**：
  1. 必拒项：非 `ALLOWED_LICENSES`、任何原生二进制/`.node`/prebuilds、不可复现获取、无法在 60 秒/256 MB 内完成或检出、已知高危 CVE 未缓解。
  2. 比较维度：FastSave/Piece Table 能力、编码（UTF-16LE/GBK）、加密与损坏检测、坐标粒度、维护态（最后发版/未决 CVE）、依赖数量与体积、Worker/Node 兼容性。
  3. 平手规则：优先维护态更好、依赖面更小、许可证更简的方案；自研仅在现成库全部命中必拒项时启用，并需说明工作量与回归策略。
  4. `locked` 的定义：报告逐格式一行，含库名、精确版本、SPDX、传递依赖清单、获取渠道（npm registry 或官方 tarball 的锁版本方式）、`verify:licenses`/`verify:notices` 原始输出、体积增量、样本矩阵、未支持流与 `status_reason`、坐标粒度、维护态/CVE 证据；经评审签字后才算锁定。
  5. 三态出口：`LOCKED` / `FAIL-CLOSED-ONLY` / `NO-GO`。`R-1` 已接受格式级 fail-closed 为合法出口；回填规格时须写明该格式用户可见行为（`skipped` + `status_reason`）与发布口径。`NO-GO` 仅在连 fail-closed 检测都不可靠或许可证/体积硬门禁失败时使用，并需 Owner 另行裁定。
  6. SheetJS 必须写明合法渠道的获取与锁版本方式，并确认 `verify:licenses` 能读到其 manifest。

### P2-I3【执行载体】spike 脚本、命令、断言与试装/回滚流程缺失

- **位置**：Task 1 Step 2 L36–L42；Task 2 Step 2 L69；Tech Stack L9（"Vitest"无落点）。
- **规则与实证**：
  - Task 2 Step 2 只有"跑通全部样本"，没有脚本路径、运行命令、断言格式、预期输出或失败判据。
  - Task 1 Step 2 的"确认无原生产物"没有具体命令。
  - `verify:licenses` 读取的是已安装 `node_modules`（`scripts/verify-licenses.mjs:101-111`）；试装候选需要在 workspace 内 `yarn add`，会修改 `dsh-plugin-huaanwork/package.json` 与根 `yarn.lock`。仓里使用 `corepack yarn install --immutable`，计划只写"临时分支或隔离工作区"，没有回滚与证据留存口径。
  - `verify:notices` 的 `--notices` 是**写入型**（`verify-licenses.mjs:283-335` 直接 `writeFileSync`），不是纯校验；试装后会改写 `THIRD_PARTY_NOTICES.md`。
- **修法**：
  1. 明确一个 spike 载体，例如 `dsh-plugin-huaanwork/scripts/spike-legacy-office.mjs`（或 `tests/huaanwork-host/legacy-office-spike.spec.ts`），写清命令、输入、退出码、输出格式（JSON + 表格），每格期望（提取文本摘要/状态/耗时/堆峰值），并复用 Extraction Worker 的 256 MB/60 秒限制。
  2. 试装流程写死：临时分支 → `yarn workspace dsh-plugin-huaanwork add <candidate>` → `corepack yarn install` → 运行 `verify:licenses` 并保存原始输出 → 记录 `yarn.lock` diff → 运行 `verify:notices` 后**还原** `THIRD_PARTY_NOTICES.md`（或明确不入库）→ 回滚 `package.json` / `yarn.lock`。报告保存命令与输出摘要。
  3. 零原生二进制核查给具体命令（如 `find node_modules/<pkg> -name '*.node' -o -name 'binding.gyp' -o -name prebuilds`），并记录结果。
  4. 候选锁定前至少跑一次 `tsdown` 打包 + Extraction Worker 入口冒烟（含 `disableAsarArchiveView`），避免 Vitest 通过但打包态失败；若本轮不做，报告中必须标为未验证并进入 M2 计划风险。
  5. 明确 spike 测试文件在 `tsconfig.tests.json` / lint / typecheck 的落点（若放 `tests/`，确认被现有 tsconfig 覆盖；若放 `scripts/`，确认不进产品包）。

### P2-I4【体积预算】1,500 files / 128 MiB 的测量口径与工具未落地

- **位置**：Global Constraints L19；Task 1 Step 2 L42。
- **规则与实证**：`scripts/verify-packaged-runtime.ts:71-75` 确有 `MAX_UNPACKED_RUNTIME_FILES = 1_500` 与 `MAX_UNPACKED_RUNTIME_BYTES = 128 MiB`，由 electron-builder `afterPack`（根 `package.json:479`）执行。但它测量的是 **ASAR 旁边 unpacked 的物理文件**（"Maximum physical file count accepted beside ASAR after smart unpack"），纯 JS 依赖打进 `app.asar` 后不计入；它还会拒绝把桌面代码/数据放进 unpacked。计划只复述数字，没有点名校验器，也没有给出纯 JS 候选的增量测量方式；照现稿执行，这项检查很可能测不到目标。
- **修法**：
  1. 写明两层预算：① `afterPack` unpacked 预算（现有 1,500 / 128 MiB；M2-0 要求"不新增 unpacked 项"）；② `app.asar` 增量（试装前后各构建一次 `package:dir`，用 asar list/stat 记录文件数与字节数，先测当前基线，再设定可接受增量或至少把数值交给 M2 计划决策）。
  2. 若候选会触发 smart-unpack（原生二进制），按 Global Constraints 直接必拒。
  3. 报告记录基线、候选增量与测量命令；不得只写"在预算内"。

### P2-I5【交付物】报告模板、提交范围与 M2 复用未定义

- **位置**：Task 1 L27（报告创建）；Task 2 L49–L50（夹具）；Task 3 L76–L84（回填与提交）。
- **规则与实证**：报告没有固定章节；Task 3 `git add`（L84）只加报告和两份规格，未包含 Task 2 创建的夹具目录；未说明夹具是否入库、是否按规格 §11.1(3) L577 留给 M2 样本矩阵复用；review 文档写"Modify"，未说明按仓里 §14–§17 先例追加带日期的闭环段落。
- **修法**：
  1. 报告固定章节：A 结论与逐格式三态；B 候选对比与必拒项；C 许可证/通知/原生/体积证据（原始输出路径）；D 样本矩阵（来源、命令、结果、证据等级、`status_reason`、坐标粒度）；E 未支持流与用户可见行为；F 风险/限制/未验证项；G 规格回填 diff。
  2. `git add` 纳入 `dsh-plugin-huaanwork/tests/fixtures/knowledge/legacy-office/`（或 generators 文件）。
  3. 明确夹具入库策略与 M2 §11.1(3) 复用；review 文档追加 `## 18. M2-0 闭环（2026-…）` 类似段落，不改历史结论。

## 4. 不阻断项（N — 同轮顺手清）

- **P2-N1 时间盒与中间检查点缺失。** "bounded spike" 没有时限；Task 3 直接提交回填，回填前没有 Owner/评审检查点。建议加"预研时间盒 + 报告初稿评审后再回填"。
- **P2-N2 新 `status_reason` 没有注册点说明。** 现有 `encrypted`（`pdf-text.ts:190`）、`corrupt-pdf`（`:198`）、`unsupported-format`（`extractors/index.ts:134`）为散落常量；`corrupt-ole2`、`legacy-doc-fastsave-unsupported`、`legacy-xls-biff5-unsupported` 写在哪、M2 测试如何钉住，应写明。
- **P2-N3 已知格式坑未进矩阵。** 建议补 BIFF8 `SST` 跨 `CONTINUE`、OLE2 扇区链环/重叠、Word 6/95 `wIdent`/`nFib`；这些是常见的挂死/误解析输入。
- **P2-N4 `fComplex` 术语精度。** `fComplex` 是 complex-file/片段表标志，不是 FastSave 专用标志。建议写成"能正确应用 Piece Table 才输出；否则对 `fComplex = 1` 保守 fail-closed"，避免把普通 complex 文档一律判 FastSave 或漏检增量保存。
- **P2-N5 工具与措辞精确度。** `verify:notices` 是写入型生成器；`scripts/verify-licenses.mjs` 与 `THIRD_PARTY_NOTICES.md` 实际在 `dsh-plugin-huaanwork/` 下；"全部候选库必须通过"建议改为"锁定候选及其传递依赖"；报告落点是否放在 `docs/evidence/` 可与仓里惯例对齐。
- **P2-N6 维护态/CVE 核查不完整。** 目前只对 SheetJS 提到 CVE；建议每个候选记录 OSV/npm audit 结果、最后发版时间与未决 issue。

## 5. Owner 裁定（2026-11-29）

### R-1 格式级 fail-closed：接受

- **裁定**：格式级 fail-closed 可以接受（某格式不做文本提取，按 `skipped` + 明确 `status_reason` 处理）。
- **对计划的影响**：`P2-I2` 的出口从"待拍板"改为三态定义中的合法 `FAIL-CLOSED-ONLY`；规格 §6.2/§12 回填时必须写明该格式的用户可见行为与发布口径；但 fail-closed-only 仍需用样本证明"能识别并拒绝"，不能把"解析器报错"当作通过。若后续要把该格式移出交付范围，那是另一个产品裁定，不在本裁定内。
- **复审要求**：计划正文须出现三态出口与对应验收证据；不得留"待 Owner 裁定"占位。

### R-2 真旧版 Office 产样本：允许

- **裁定**：允许用真旧版 Office 产样本；这是 FastSave 与 PPT 增量保存两行的首选证据来源。
- **约束**：隔离 VM、非机密合成内容、记录 Office 产品/版本与 OS、脱敏元数据、禁止客户数据；入库前核对体积与许可证；无法入库时保存生成记录与校验和。
- **对计划的影响**：`P2-I1` 的样本来源问题关闭为"真样本 + 纯 JS 构造样本"双轨；报告仍须逐格标注 `E2E-REAL` / `E2E-SYNTHETIC` 等证据等级。

## 6. 复审准入清单（ITERATE → GO 出口）

1. `P2-I1`～`P2-I5` 全部写入计划正文，含 `R-1`/`R-2` 的落地表述；
2. Task 2 有明确的 spike 载体、命令、断言与预期输出；
3. 报告模板、夹具入库策略与 Task 3 `git add` 范围补齐；
4. 两层体积预算的测量命令与基线记录写入 Task 1/2；
5. 规格回填内容包含逐格式三态、`status_reason`、坐标粒度与样本 provenance；
6. 聚焦复审（只审 §3 的 5 项与 §5 的落地）通过后，方可进入 M2 实施计划撰写。

## 7. 断言反证核验表

| 计划/评审断言 | 证据 | 结论 |
| --- | --- | --- |
| `verify:licenses` / `verify:notices` 命令可用 | `dsh-plugin-huaanwork/package.json` scripts；workspace `name` 为 `dsh-plugin-huaanwork`；两文件均存在 | 成立 |
| `verify:notices` 是"校验" | `scripts/verify-licenses.mjs:283-335` 的 `--notices` 直接 `writeFileSync` | 表述不准确（`P2-N5`） |
| 256 MB 堆 / 60 秒 / 10 MB 文本上限 | 规格 §2.3 L75、§6.2 L246 | 成立 |
| 1,500 files / 128 MiB | 规格 §6.2 L258；`scripts/verify-packaged-runtime.ts:71-75` | 常量成立；测量范围仅 ASAR 旁 unpacked（`P2-I4`） |
| 坐标 `{ kind: 'sheet', sheet, rowStart, rowEnd }` / `{ kind: 'slide', slide }` | 规格 §6.2 L253 | 成立 |
| 12 类必测样本 | 计划 L52–L67 逐行计数 | 成立 |
| `tests/fixtures/knowledge/legacy-office/` 是既有夹具惯例 | 目录不存在；仓内只有 `tests/fixtures/knowledge/generators.ts`；`git ls-files` 无二进制 Office 夹具 | 需明确夹具形态（`P2-I1`） |
| `fComplex = 1` 即 FastSave 标志 | `fComplex` 表示 complex file/片段表存在，非 FastSave 专用 | 术语不精确（`P2-N4`） |
| 临时分支足以隔离试装 | `verify:licenses` 读取已安装 `node_modules`；`yarn add` 会改 workspace `package.json` 与根 `yarn.lock`；计划无回滚流程 | 需补（`P2-I3`） |
| M2-0 不阻断 M1 | 规格 §12 L604、`D16` L628；评审 §15/§17 | 成立 |

**本次评审边界**：只读评审，未修改计划、规格、实现或测试；`ITERATE` 的出口以 §6 为准。

---

## 8. 复核校准（2026-11-29，Qoder；对照源码、仓内契约与格式规范）

> 本节是对 DeepSeek 首轮意见的独立反证，不改写 §1–§7 原稿。复核范围覆盖 `P2-I1`–`P2-I5`、`P2-N1`–`P2-N6`、`R-1`/`R-2` 及 §7 的断言表。代码基线仍为 `937e3b4442c1143f1aba42b5fe645e60ea26326b`；原评审文件当时未跟踪，复核过程不覆盖其原文。

### 8.1 中文判决

**首轮 `ITERATE` 的方向成立：0 Blocker / 5 Important 可维持；6 个 Minor 中 5 个全部或部分成立，`P2-N4` 为明确误报。** 没有需要推翻 `R-1`/`R-2` 的新事项，也没有新增 owner 拍板点。需要纠正的不是门禁目标，而是若干执行修法：`app.asar` 测量不适用于当前 `asar: false` 产品；单个候选失败不能直接等同全门禁 `NO-GO`；本机 `node_modules` 扫描不足以证明跨平台零新增 native；未临时接入真实 Extraction Worker 时，`tsdown`/Worker 冒烟没有鉴别力。

### 8.2 逐项校准表

| 编号 | 校准结论 | 技术反证与计划处置 |
| --- | --- | --- |
| **P2-I1** | **核心成立，两处措辞夸大；维持 Important** | “真实样本矩阵”与“合成/脱敏样本集”并非逻辑冲突：真实 Office 生成的文件也可以使用合成非机密内容，纯 JS 字节夹具也可形成真实解析路径证据。真正缺口是 provenance、证据等级、必测行通过条件和 M2 复用边界，故维持 Important。`LibreOffice 不提供对应生成能力` 是绝对化否定，原稿未给一手证据，本复核也未找到足以证明该否定的一手资料；计划不依赖该断言，按 `R-2` 将真 Office 作为 FastSave/PPT 增量首选，并把其他生成物的结构验证与证据等级单独记录。 |
| **P2-I2** | **缺口成立，两条修法过度；维持 Important** | 原计划确实没有必拒项、平手规则、`locked` 定义与出口。**校准一**：自研不应被限制为“现成库全部命中必拒项”才可启用；现成库若不能证明当前正文/当前幻灯片、资源边界或坐标要求，同样可触发自研比较。**校准二**：某个候选的许可证、native、CVE 或体积失败只拒绝该候选；在 `R-1` 下仍可走格式级 `FAIL-CLOSED-ONLY`，不能据此直接判全门禁 `NO-GO`。`NO-GO` 仅表示 M2-0 无法凭可靠证据关闭，不是可发布格式状态。 |
| **P2-I3** | **核心成立，执行示例需重写；维持 Important** | 无脚本、命令、断言与退出码属实，`verify:notices` 会写文件也属实（`verify-licenses.mjs:283-335`）。但 `yarn add` 已执行安装，随后再强制 `yarn install` 不是必要步骤；单条 `find node_modules/<pkg>` 既漏传递依赖，也漏未在当前 OS/CPU 安装的 optional native 包，不能证明 macOS/Windows 零新增 native。根 `.yarnrc.yml:10-16` 仅保证 current OS + x64/arm64，并不覆盖 Windows。另一个原评审未指出的风险是：候选回滚后若把依赖候选的 Vitest 文件留在 `tests/**/*.spec.ts`，默认 `corepack yarn test` 会失败；修订计划改用显式运行的 `.mjs` spike runner，并不让临时适配器进入最终生产 diff。 |
| **P2-I4** | **测量盲区成立，但关键事实与修法错误；维持 Important** | 常量实际位于 `dsh-plugin-huaanwork/scripts/verify-packaged-runtime.ts:71-75`，不是原评审写的根 `scripts/`。当前 `dsh-plugin-huaanwork/package.json:474-479,509-570` 明确 `asar: false`。`verifyPackagedRuntime` 在非 ASAR 分支测量 `resources/app`（macOS 为 `Contents/Resources/app`）后于 `:824-854` 直接 `return summarizeUnpackedRuntime(files)`，**不会执行 1,500 files / 128 MiB 阈值**；这些阈值只在 ASAR selective-unpack 分支 `:755-763` 生效。因此“测 `app.asar` 增量”不可用，“afterPack 通过即总体积通过”也不可用。计划改为同机同 arch 的真实 `package:dir` 文件树精确清单 diff，并把 1,500 files / 128 MiB 明示为 **M2-0 候选新增发货量的保守增量上限**，不得冒充现有 afterPack 已对整包强制执行的总量阈值。 |
| **P2-I5** | **成立；维持 Important** | 报告章节、夹具/脚本/evidence 提交范围和规格评审追加式闭环确实缺失。补充口径：未入库的真 Office 文件只能算 `E2E-REAL` 验收证据，不能同时宣称可由 M2 无头测试复用；生成记录与 SHA-256 必须保留，M2 计划须显式承接该覆盖边界。 |
| **P2-N1** | **部分成立；维持 Minor** | 报告初稿评审后再回填规格是有效检查点。是否设固定小时数不是正确性必要条件，采用“短名单检查点 + 报告初稿检查点 + 未实跑不得通过”的有界范围，不设置无依据工期。 |
| **P2-N2** | **成立；维持 Minor** | `ExtractedDocument.statusReason` 当前是自由字符串（`types.ts:120-129`），不存在必须修改的中央枚举。计划应锁定逐格式机器值及 M2 回归断言位置，而不是虚构“注册表”。 |
| **P2-N3** | **成立且应并入现有负例行；维持 Minor** | BIFF8 `SST *Continue` 有 [MS-XLS Globals Substream](https://learn.microsoft.com/en-us/openspecs/office_file_formats/ms-xls/ca4c1748-8729-4a93-abb9-4602b3a01fb1) 直接规范依据；OLE2 环/重叠与 Word 6/95 可纳入损坏/版本 fail-closed 断言。它们不是新增第 13 类样本，而是既有行的必测变体。 |
| **P2-N4** | **误报，不采纳** | 当前 [MS-DOC FibBase](https://learn.microsoft.com/en-us/openspecs/office_file_formats/ms-doc/26fb6c06-4e5c-4778-ab4e-edbf26a545bb) 明确定义 `FibBase.fComplex`：“the last save operation ... was an incremental save operation”；`cQuickSaves` 还记录旧版连续 incremental save 次数。原评审所称“complex-file/片段表标志、不是 FastSave 专用”混淆了另一字段 [MS-DOC Prm1](https://learn.microsoft.com/en-us/openspecs/office_file_formats/ms-doc/6891279f-5855-441b-96f2-7455081147be) 的 `Prm.fComplex`。计划保留按 `FibBase.fComplex` 检测 incremental/FastSave 的安全口径，仅补足字段命名空间；无论该位为何值，都禁止绕过 Clx/Pcd 当前正文映射直接扫描历史字节。 |
| **P2-N5** | **成立，并补两个路径纠错；维持 Minor** | `verify:notices` 是生成/写入而非只读校验；两个 license/notices 文件均在 `dsh-plugin-huaanwork/`。此外 `verify-packaged-runtime.ts` 与 `afterPack` 配置也在该 workspace，不在根 `scripts/`/根 `package.json`。门禁对象改成“进入实测及最终锁定的候选与其新增传递闭包”，被拒绝候选只需保留拒绝证据。证据统一落 `docs/evidence/knowledge-m2-0/`。 |
| **P2-N6** | **成立；维持 Minor** | 每个候选都应记录版本、发布/维护证据与 advisory。仓内实际可用命令为 `corepack yarn workspace dsh-plugin-huaanwork npm audit --recursive --environment production --severity high --json`；官方 tarball 若未被 npm audit 正确识别，还须按精确包名/版本补 OSV 查询，不能把“工具无输出”写成“无 CVE”。 |

### 8.3 原评审遗漏、同轮一并修正的精度问题

1. **Word 压缩文本不等于 GBK。** [MS-DOC FcCompressed](https://learn.microsoft.com/en-us/openspecs/office_file_formats/ms-doc/aa2e55a2-f4f2-4795-bab5-6d9d7a0ed249) 规定未压缩片段为 16-bit Unicode，压缩片段为 8-bit Unicode 加显式码点映射；不能把所有 8 位片段直接交给 GBK 解码。若另声明支持旧 Word/代码页流，必须按对应 FIB/版本与代码页独立验证。
2. **PPT `TextBytesAtom` 不是普通 ASCII/GBK 流。** [MS-PPT TextBytesAtom](https://learn.microsoft.com/en-us/openspecs/office_file_formats/ms-ppt/80aae34b-2699-43fa-9e6a-c560ae790cd7) 定义每项为高字节 `0x00` 的 UTF-16 字符低字节；[TextCharsAtom](https://learn.microsoft.com/en-us/openspecs/office_file_formats/ms-ppt/a3c5c8d5-e530-4167-a242-7743bc99aeac) 才是 UTF-16 字符数组。计划按此修正，禁止以“ASCII”概括所有非 ASCII 字节。
3. **PPT 当前代际定位是安全必要条件。** [MS-PPT File Structure](https://learn.microsoft.com/en-us/openspecs/office_file_formats/ms-ppt/5bda8009-6612-4679-a6eb-6fb83cbcf195) 要求从 `CurrentUserAtom.offsetToCurrentEdit` 找最新 `UserEditAtom`，构造 persist object directory 时忽略旧版本；[UserEditAtom](https://learn.microsoft.com/en-us/openspecs/office_file_formats/ms-ppt/3ffb3fab-95de-4873-98aa-d508fbbac981) 同时给出前向编辑链与当前 persist directory 偏移。只扫描所有 `TextCharsAtom`/`TextBytesAtom` 不是可接受的“降级解析”。
4. **表格/页眉页脚行需要断言边界。** 原计划样本名包含页眉页脚，预期却只写正文与表格。修订后明确：正文与表格文字是必要断言；页眉页脚是否提取、遗漏时如何标 `partial`，必须在支持矩阵明示，不得用样本名暗示未验证能力。
5. **现有包体积观察器不是门禁测量器。** `src/packaged-runtime-smoke.ts:302-334` 的 `measurePackagedTree` 有 60,000 条目上限并跳过读取错误，且 `:236-245` 明确只作观察、绝不影响冒烟结论。M2-0 必须使用独立、遇到读取错误即失败、输出逐文件清单的测量脚本。

### 8.4 校准后的修订边界

- 保留 `R-1`：格式级 `FAIL-CLOSED-ONLY` 是合法发布出口，但必须以实际样本证明识别并拒绝，不能把任意解析异常当作通过。
- 保留 `R-2`：允许隔离 VM 真旧版 Office 生成非机密样本；记录产品/版本/OS/步骤/元数据清理/SHA-256，不能入库时不得虚称 M2 无头可复用。
- 每个格式输出 `LOCKED` / `FAIL-CLOSED-ONLY`；`NO-GO` 只用于整体门禁无法关闭。候选失败、证据 `BLOCKED`、工具未评估与真实机器未验证必须分栏，不得互相顶替。
- 修订计划完成后再做一轮只覆盖上述 5 Important、5 有效 Minor、R-1/R-2 与本节新增精度项的聚焦复审；复审通过前仍不进入 M2 实施计划撰写。

---

## 9. 聚焦复审与闭环（2026-11-29，独立 general-purpose reviewer + 修正后复核）

### 9.1 首轮聚焦复审判决

**`ITERATE`：0 Blocker / 4 Important / 2 Minor。** 复审确认 §8 的格式规范、`asar:false`、证据等级与最终提交边界均已正确落入计划，但发现候选生命周期和 packaged 证据链仍有缺口。逐项技术核对后，6 项均成立，无夸大项：

| 编号 | 核实问题 | 计划修正 |
| --- | --- | --- |
| **I-1** | Task 3 每候选回滚后，Task 4 直接跑矩阵，可能只剩偶然残留的 `node_modules`。 | Task 2 增加精确 `run.mjs install` 接口；Task 4 每个真实候选在 Worker 接线前重新 `add --exact package@source`，矩阵/resources 后再次删除临时接线、恢复 manifest/lockfile/notices 并 `install --immutable`。 |
| **I-2** | `FAIL-CLOSED-ONLY` 要求 `parser:none`，原命令却只能运行带包候选，且被拒候选不能进入矩阵。 | candidates.json 固定登记 `doc-fail-closed` / `xls-fail-closed` / `ppt-fail-closed` 三个无依赖目标及精确期望；install 对其成功 no-op，独立临时 detector 跑 matrix/resources/packaged，不复用被拒候选证据。 |
| **I-3** | 三种格式可分别选库，原计划却只打单一 finalist，未验证最终组合的 Worker 与 added files/bytes。 | 新增 `final-selection.json`；一次安装全部 `LOCKED` 依赖、跳过 fail-closed、接入全格式 dispatcher，只跑一次最终组合 `package:dir`、组合矩阵和整树 diff。 |
| **I-4** | packaged 子进程 stderr 被 `spawnSync` 捕获，成功时不转发；`tee` 得不到计划中的 JSON，且输入/输出文件没有完整生产者。 | 登记 `packaged-input.json` schema；增加绝对 `HUAANWORK_LEGACY_OFFICE_SPIKE_OUTPUT`，临时 smoke 直接原子写 `packaged-matrix.json`；新增 `verify-packaged` 校验输入 SHA、选择集、全部样本与实际结果，禁止事后补写。 |
| **M-1** | Worker 只在 `VITEST` 下执行 busy-loop，普通 Node runner 不会自动启用测试缝。 | `resources --test-seam` 仅创建测试 Worker 前局部设置 `VITEST=1`，dispose 后恢复；matrix/packaged 明确清除，不混淆 shortened seam 与真实 60 秒。 |
| **M-2** | 清单命令只覆盖 macOS arm64/Windows。 | `measure --app-out-dir` 增加 macOS x64/arm64/universal、Windows x64、Linux x64/arm64 映射，再定位平台 app root；缺失或歧义失败。 |

### 9.2 修正后闭环复核

由另一名独立 reviewer 只读复核上述六项及相邻清理清单，结论为：

**`GO`：0 Blocker / 0 Important / 0 Minor。** 六项均已闭环，未发现本轮修正引入直接自相矛盾；所有 `Temporary` 文件仍由 Task 6 最终清理覆盖。复核未修改文件、未提交。

### 9.3 最新准入含义

- **M2-0 预研计划质量：`GO`，可按修订后的 Task 1–6 执行。** §1–§6 的 `ITERATE` 是首轮历史状态，本节是最新结论。
- **M2-0 门禁本身：尚未执行。** 本轮只修改计划与评审文档，没有试装候选、生成/运行真实样本、执行 `package:dir` 或回填规格；不得把本 `GO` 写成选型锁定或样本矩阵通过。
- **M2 实施计划：继续 `GATED BY M2-0`。** §6 第 6 项的“聚焦复审通过”只解除预研计划执行准入，不能跳过 Task 1–6；必须待三种格式实际得到 `LOCKED` / `FAIL-CLOSED-ONLY`、完整门禁通过并回填 §6.2/§12 后，才可撰写 M2 实施计划。
- **Owner 待拍板项：0。** `R-1`/`R-2` 无需重裁；后续若要移出格式、提高增量预算或把缺失证据豁免为通过，才是新的 owner 裁定。
