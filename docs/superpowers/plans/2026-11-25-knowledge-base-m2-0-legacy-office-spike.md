# Knowledge Base M2-0: Legacy Office Technical Selection & Fixture Gate Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Create the execution worktree with superpowers:using-git-worktrees. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 完成规格 v2.5 §6.2 / §12 的 `M2-0` 前置门禁：逐格式锁定 `.doc`、`.xls`、`.ppt` 的纯 JS 方案与精确版本，或按 `R-1` 锁定格式级 fail-closed，并用可复核样本、真实 Worker、打包与许可证证据回填规格后再撰写 M2 实施计划。

**Architecture:** 本任务是有界预研，不阻断 M1，也不把试装依赖或临时解析器接入提交进生产。候选只在隔离 worktree 试装；最终提交保留报告、原始证据、可复用夹具和显式运行的 spike 工具，生产 manifest、lockfile、notices 与临时 Worker 接线均恢复到执行前字节。

**Tech Stack:** Node.js `22.19+ / 24+`、Yarn `4.18.0`、`node:worker_threads`、Vitest/Node test（仅工具自测）、`verify:licenses`、`verify:notices`、`tsdown`、Electron Builder `package:dir`。

**Spec:** [`docs/superpowers/specs/2026-11-24-knowledge-base-design.md`](../specs/2026-11-24-knowledge-base-design.md)（v2.5 §§2.3、6.2、11、12、D4/D16）
**Review:** [`docs/superpowers/plans/2026-11-29-knowledge-base-m2-0-plan-review.md`](./2026-11-29-knowledge-base-m2-0-plan-review.md)（§5 `R-1`/`R-2`；§8 校准；§9 聚焦复审闭环 `GO: 0B/0I/0M`）
**Plan status:** `GO` 仅表示本预研计划可执行；不代表 M2-0 已实施或通过，仍须完成 Task 1–6 与规格回填后才能撰写 M2 实施计划。

## Global Constraints

- 不修改 `deepseek-harness/`；不要求用户安装 Python、LibreOffice 或 Microsoft Office。真 Office 只可在隔离 VM 生成测试夹具，不是产品运行时依赖。
- 最终锁定的候选及其新增传递闭包必须通过 `verify:licenses`，满足 `ALLOWED_LICENSES`；不得新增 `.node`、DLL、dylib、so、exe、`binding.gyp`、prebuilds 或 install-time native 编译。现有产品已有 native 包不视为候选新增，但候选运行时也不得加载它们。
- `verify:notices` 会覆写 `dsh-plugin-huaanwork/THIRD_PARTY_NOTICES.md`，不是只读校验。生成结果和 diff 留证后必须恢复原文件；最终 M2-0 diff 不含 `package.json`、根 `yarn.lock` 或 notices 变化。
- 单文件 ≤50 MB、提取文本 ≤10 MB、≤500 切片；Extraction Worker `maxOldGenerationSizeMb = 256`，单文件超时 60 秒。资源测试不得把缩短超时的测试缝写成真实等待 60 秒，也不得把采样堆值写成真实峰值。
- Word 不得绕过 Clx/Pcd 当前正文映射扫描历史字节。`FibBase.fComplex = 1` 表示最后保存为 incremental save；不能可靠应用 Piece Table 时必须以 `legacy-doc-fastsave-unsupported` 跳过。`FcCompressed` 的 8 位文本按 MS-DOC Unicode 映射解码，不得统一当 GBK。
- PPT 必须从 `CurrentUserAtom.offsetToCurrentEdit` 定位最新 `UserEditAtom` 并构造当前 persist object directory；禁止扫描全部文本原子作为降级。`TextCharsAtom` 是 UTF-16；`TextBytesAtom` 每项是高字节为零的 UTF-16 字符低字节，不是普通 ASCII/GBK 流。
- 加密、DRM、损坏、超时和不支持的流必须 fail-closed；不得把任意解析器异常当成有效降级。 deleted-text/deleted-slide sentinel 绝不能出现在输出。
- 当前产品 `asar: false`。1,500 files / 128 MiB 在现有校验器中只限制 ASAR selective-unpack；本计划把它作为**候选新增发货文件的保守增量上限**（added files ≤1,500 且 added bytes ≤128 MiB），不得声称 afterPack 已对整包执行该总量阈值。
- 证据等级只用 `E2E-REAL` / `E2E-SYNTHETIC` / `UNIT` / `MOCK` / `BLOCKED`。`UNIT` 只支持内部细节，`MOCK` 只用于工具自测；12 类主矩阵必须由真实 Extraction Worker 跑出 E2E 证据。未执行、工具未评估、未打包验证分别标 `BLOCKED` / `NOT-EVALUATED` / `PACKAGED-PENDING`，不得写成通过。
- 最终只提交计划内文档、`scripts/legacy-office-spike/*.mjs` 与夹具。spike 脚本不得被默认 `corepack yarn test` 自动收集，纯 TS 夹具生成器不得 import 候选包。

## Decision and Evidence Contract

每个格式只有两种可发布出口：

| 出口 | 必须证明的内容 |
| --- | --- |
| `LOCKED` | 精确库/版本/获取渠道与新增闭包通过静态门禁；声明能力均有对应 E2E 样本；当前 host 的打包 Worker 冒烟通过；新增发货量不超预算；不支持流有明确 `statusReason`；经独立评审签字。 |
| `FAIL-CLOSED-ONLY` | `parser: none`；有效旧格式与加密/损坏/伪装样本均被明确识别并以格式专用 reason 跳过；无新增解析依赖；当前 host 的打包 Worker 冒烟通过；经独立评审签字。 |

`NO-GO` 只表示任一格式两种出口都无法凭可靠证据关闭，从而整体 M2-0 不能完成；单个候选失败只拒绝该候选，不叫 `NO-GO`。移出交付范围或提高预算属于新的 owner 裁定，不得由执行者自行决定。

报告固定为 A 结论、B 候选对比、C 许可证/notice/native/advisory/体积证据、D 12 类样本矩阵、E 未支持流与 reason、F 风险/未验证项、G 规格回填 diff。每个样本记录来源、SHA-256、命令、期望/实际状态、required/forbidden 文本、坐标、耗时、采样堆观测、证据等级和平台。

## File Map

- `docs/superpowers/plans/2026-11-25-knowledge-base-m2-0-legacy-office-report.md`：唯一选型结论与矩阵正文。
- `docs/evidence/knowledge-m2-0/`：环境、命令原始输出、候选 diff、逐文件包清单和临时 Worker patch。
- `dsh-plugin-huaanwork/scripts/legacy-office-spike/{run,audit,measure}.mjs`：矩阵执行、跨平台 native 审核、精确包清单/diff。
- `dsh-plugin-huaanwork/scripts/legacy-office-spike/self-test.spec.mjs`：工具自测；只由显式 Node test 命令运行。
- `dsh-plugin-huaanwork/tests/fixtures/knowledge/legacy-office/generators.ts`：无候选依赖的纯 JS 字节构造。
- 同目录 `manifest.json` / `candidates.json`：样本定义与逐候选精确版本、期望结果。
- 同目录 `office-produced/`：可入库真 Office 文件及 `provenance.json`；未入库文件也在 provenance 记录 SHA-256 和保存位置，不伪称可无头复用。

---

### Task 1: 锁定执行边界、候选短名单与通过规则

**Files:**
- Create: `docs/superpowers/plans/2026-11-25-knowledge-base-m2-0-legacy-office-report.md`
- Create: `docs/evidence/knowledge-m2-0/environment.json`
- Create: `dsh-plugin-huaanwork/tests/fixtures/knowledge/legacy-office/candidates.json`

- [ ] **Step 1: 在干净隔离 worktree 固定基线**

执行 `git status --short`、`git rev-parse HEAD`、`git submodule status deepseek-harness`、`node --version`、`corepack yarn --version`，把结果、OS/arch、是否设 `ELECTRON_RUN_AS_NODE` 写入 environment.json。预期：除本计划已提交的规划改动外无在途修改；运行 spike 前清除 `ELECTRON_RUN_AS_NODE`，不得污染用户生产 profile。

- [ ] **Step 2: 建立候选表与必拒项**

逐格式记录精确版本、官方获取 URL、SPDX、传递依赖、维护态和 Worker 兼容性。`.doc` 比较 `word-extractor` 与纯 JS CFB + 自有 Clx/Pcd 只读实现；`.xls` 比较 SheetJS 官方 tarball 与经审计 BIFF 方案；`.ppt` 比较现成包与 CFB + 当前 persist directory 自有实现。

SheetJS 不得以 npm `xlsx@0.18.5` 作为最新版；当前官方 NodeJS 文档给出的候选是 `xlsx@https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz`。若评估其 ESM 入口，必须验证 legacy codepage 的显式注入；若用 CommonJS，必须验证打包后的模块解析。候选版本在执行日重新核对 advisory，但不以 `latest` 代替精确版本。

必拒项为：许可证不合规、不可复现获取、新增 native、无法受 60 秒/256 MB/文本上限约束、影响实际解析路径且未修复或缓解的 high/critical advisory、无法保证当前正文/当前幻灯片。平手时依次选安全证据更完整、维护态更好、新增闭包更小、许可证更简者；现成库不能满足功能或安全要求时即可比较自研，不要求它先命中硬拒绝。

- [ ] **Step 3: 短名单检查点**

报告 A–G 章节和 candidates.json 顶层 `{ "candidates": [...] }` 至少包含每个执行目标的 `id/format/package/version/source/parser/expected`。除真实候选外，固定登记 `doc-fail-closed`、`xls-fail-closed`、`ppt-fail-closed` 三个 `parser:none`、`package/version:null` 的无依赖目标及各自精确期望矩阵；它们跳过 Task 3 试装，使用临时 detector 独立证明识别/拒绝，绝不复用被拒候选的结果。由未执行调研的评审者只检查短名单和判定规则；通过后才试装。此处不设无依据的小时工期，短名单不得无限扩张。

### Task 2: 用 TDD 建立可复现 spike 工具与夹具框架

**Files:**
- Create: `dsh-plugin-huaanwork/scripts/legacy-office-spike/run.mjs`
- Create: `dsh-plugin-huaanwork/scripts/legacy-office-spike/audit.mjs`
- Create: `dsh-plugin-huaanwork/scripts/legacy-office-spike/measure.mjs`
- Create: `dsh-plugin-huaanwork/scripts/legacy-office-spike/self-test.spec.mjs`
- Create: `dsh-plugin-huaanwork/tests/fixtures/knowledge/legacy-office/generators.ts`
- Create: `dsh-plugin-huaanwork/tests/fixtures/knowledge/legacy-office/manifest.json`

**Interfaces:**
- `run.mjs install --candidate "${CANDIDATE_ID}"`：读取 candidates.json 的 `package/source`，以 workspace `add --exact package@source` 重装；`parser:none` 目标成功 no-op。`install --selection final-selection.json` 去重后一次安装全部 `LOCKED` 依赖并跳过 fail-closed 格式。
- `run.mjs matrix --candidate "${CANDIDATE_ID}" --output MATRIX_JSON`：经真实 `createExtractionPool` 执行 manifest；动态 import 前删除 `ELECTRON_RUN_AS_NODE` 和 `VITEST`。
- `run.mjs resources --candidate "${CANDIDATE_ID}" --test-seam`：断言默认 `timeoutMs === 60000`、`maxOldGenerationSizeMb === 256`；仅创建该测试 Worker 前局部设置 `VITEST=1`，dispose 后立即恢复，再以 100 ms 超时/500 ms busy-loop 验证 `extract-timeout`。matrix/packaged 不得继承此变量。
- `run.mjs prepare-packaged --selection final-selection.json --output packaged-input.json`：按最终选择集生成绝对样本路径、SHA-256 和精确期望，包含 D1/X1/P1、各 fail-closed 及可得的 D3/P2，不写死示例结果。
- `run.mjs verify-packaged --input packaged-input.json --output packaged-matrix.json`：校验 packaged 输出文件存在、schema/选择集/样本 SHA 与期望完整匹配，不能只检查 OK marker。
- `audit.mjs snapshot|closure`：比较候选新增闭包，枚举所有 OS/CPU optional tarball；任何获取或读取失败为 `NOT-EVALUATED`，不得静默通过。
- `measure.mjs inventory|compare`：从 `--app-out-dir` 按平台解析实际 app root，递归 lstat 全部文件，读错即失败，无 60,000 条上限；输出 added/removed/changed 文件与字节。

- [ ] **Step 1: 先写失败自测**

至少包含以下等价断言：

```js
test('matrix rejects revived deleted content and wrong evidence', () => {
  assert.equal(validateMatrix({ actual: { text: '当前正文DELETED_SECRET', evidence: 'E2E-REAL' },
    expected: { forbiddenText: ['DELETED_SECRET'], evidence: 'E2E-SYNTHETIC' } }).ok, false)
})
test('package compare counts only actual additions against the spike budget', () => {
  const diff = compareTrees(
    [{ path: 'a.js', bytes: 10 }],
    [{ path: 'a.js', bytes: 10 }, { path: 'b.js', bytes: 20 }],
  )
  assert.deepEqual(diff.added, [{ path: 'b.js', bytes: 20 }])
})
```

另测 manifest SHA-256 不符、重复样本 ID、文件读取失败、非文档 pool 结果与文档结果不能混淆。

- [ ] **Step 2: 验证自测先失败再实现**

运行 `node --test dsh-plugin-huaanwork/scripts/legacy-office-spike/self-test.spec.mjs`，预期先因模块/断言未实现而 FAIL。实现最小 runner、audit、measure 后重跑，预期全部 PASS；自测可使用 MOCK，但报告主矩阵不得引用这些 MOCK 结果。

- [ ] **Step 3: 定义机器可校验样本 manifest**

每项包含 `id/path/generator/expectedByCandidate/requiredText/forbiddenText/locator/sha256`。`candidates.json` 的期望必须是精确 `status + statusReason + locator`；不得让标准有效样本同时接受“成功提取”和“整格式跳过”，否则静默全跳也会假通过。

---

### Task 3: 逐候选试装并完成静态门禁与字节级回滚

**Files:**
- Create: `docs/evidence/knowledge-m2-0/<candidate-id>/{dependency,notices,native,audit,licenses}.log`
- Temporary: `dsh-plugin-huaanwork/package.json`、根 `yarn.lock`、`dsh-plugin-huaanwork/THIRD_PARTY_NOTICES.md`

> `<candidate-id>` 在命令中只能替换为 candidates.json 已登记的稳定 ID，不是未决内容；每个候选单独目录，原始输出含退出码。

- [ ] **Step 1: 保存基线并试装精确版本**

先运行 `node dsh-plugin-huaanwork/scripts/legacy-office-spike/audit.mjs snapshot --output docs/evidence/knowledge-m2-0/dependency-baseline.json`。普通 npm 候选使用：

```bash
export CANDIDATE_ID=doc-word-extractor
node dsh-plugin-huaanwork/scripts/legacy-office-spike/run.mjs install --candidate "${CANDIDATE_ID}"
```

`run.mjs install` 必须等价于 `corepack yarn workspace dsh-plugin-huaanwork add --exact package@source`，其中 npm 候选的 `source` 是精确版本，官方 tarball 候选的 `source` 是锁版本 URL；禁止 `latest`、caret 或 tilde。例如 SheetJS 执行目标等价于 `corepack yarn workspace dsh-plugin-huaanwork add --exact 'xlsx@https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz'`。`yarn add` 已完成安装，不再重复 install；三个 `parser:none` 目标不执行本 Task 的试装步骤。

- [ ] **Step 2: 保存许可证、notice、advisory 与新增 native 证据**

在 `set -o pipefail` 下逐条执行并用 `tee` 保存输出；任何非零退出码都记录为该候选失败，不能继续声称其静态门禁通过：

```bash
corepack yarn workspace dsh-plugin-huaanwork verify:licenses
corepack yarn workspace dsh-plugin-huaanwork verify:notices
corepack yarn workspace dsh-plugin-huaanwork npm audit --recursive --environment production --severity high --json
node dsh-plugin-huaanwork/scripts/legacy-office-spike/audit.mjs closure --candidate "${CANDIDATE_ID}" --baseline docs/evidence/knowledge-m2-0/dependency-baseline.json --output docs/evidence/knowledge-m2-0/"${CANDIDATE_ID}"/native.json
```

`closure` 不只扫描当前 `node_modules`：它须解析新增直接/传递/optional 依赖，下载但不执行各目标 OS/CPU tarball，检查 native 文件和安装脚本。无法获取某平台包或 Yarn/npm audit 未识别官方 tarball 时标 `NOT-EVALUATED`，再按精确 npm 包名/版本查询 OSV；无输出不等于无 CVE。不得用 `--ignore` 隐藏 advisory。

另存 `git diff -- dsh-plugin-huaanwork/package.json yarn.lock` 与 notices diff。`verify:licenses` 全 workspace 通过时，仍须人工核对候选新增包的 SPDX 是本门禁允许值，不能把现有 `NOTICE_LICENSES` 兼容当作候选自动合格。

- [ ] **Step 3: 每候选结束恢复并验证**

只在本任务创建的干净 worktree 中执行：

```bash
git restore --source=HEAD --worktree -- dsh-plugin-huaanwork/package.json yarn.lock dsh-plugin-huaanwork/THIRD_PARTY_NOTICES.md
corepack yarn install --immutable
git diff --exit-code -- dsh-plugin-huaanwork/package.json yarn.lock dsh-plugin-huaanwork/THIRD_PARTY_NOTICES.md
```

预期最后一条零输出、退出码 0。静态失败的候选保留拒绝证据，不再进入矩阵；这不阻止其他候选或 `FAIL-CLOSED-ONLY`。

### Task 4: 生成双轨样本并跑真实 Extraction Worker 矩阵

**Files:**
- Create: `dsh-plugin-huaanwork/tests/fixtures/knowledge/legacy-office/office-produced/provenance.json`
- Create: `docs/evidence/knowledge-m2-0/<candidate-id>/{worker-integration.patch,matrix.json,resources.json}`
- Temporary: `dsh-plugin-huaanwork/src/huaanwork-host/knowledge/extractors/legacy-office-spike.ts`
- Temporary: `dsh-plugin-huaanwork/src/huaanwork-host/knowledge/extractors/index.ts`

**Temporary interface:** `extractLegacyOfficeSpike(input: ExtractFromBufferInput): Promise<ExtractedDocument>`。临时 dispatcher 只把 `.doc/.xls/.ppt` 交给该函数；返回 `format/extractMode/extractConfigHash/status/statusReason/sections`，不得绕过现有 chunker 和文本上限。完成后把临时 diff 保存为 worker-integration.patch，不把该生产接线提交。

- [ ] **Step 1: 构造并登记 12 类样本**

| ID | 样本与必要变体 | 通过断言 |
| --- | --- | --- |
| D1 | 标准中文 `.doc`，UTF-16 与 8 位压缩片段 | 当前正文准确；8 位片段按 MS-DOC 映射，不以 GBK 猜测。 |
| D2 | 含表格、页眉页脚的中文 `.doc` | 正文与表格必断言；页眉页脚是否提取及 `partial` 边界单列，不由样本名暗示已支持。 |
| D3 | 真 Word incremental/FastSave，含 deleted-text sentinel | 只输出当前正文，或 `skipped: legacy-doc-fastsave-unsupported`；sentinel 必缺席。 |
| D4 | 密码加密 `.doc` + 截断 OLE2 | 分别 `skipped: encrypted` / `corrupt-ole2`，无未捕获异常。 |
| X1 | 中文 BIFF8 多表、数字/公式缓存值 + `SST` 跨 `CONTINUE` | 表名、表头、行值与 `{kind:'sheet',sheet,rowStart,rowEnd}` 正确；不得拼接错字符串。 |
| X2 | BIFF5 工作簿 | 正确提取，或 `skipped: legacy-xls-biff5-unsupported`；codepage 支持必须有实证。 |
| X3 | 加密 `.xls` + 超大/畸形记录 | 明确跳过；文本上限触发时只能 `partial: text-truncated`，不得静默丢文本。 |
| P1 | 标准中文多页 `.ppt` | 当前页文本准确；优先 `{kind:'slide',slide}`，文件级降级须 `partial` 并写明 reason。 |
| P2 | 真 PowerPoint 增量保存且删除一页，含 deleted-slide sentinel | 只输出当前幻灯片，或 `skipped: legacy-ppt-incremental-unsupported`；sentinel 必缺席。 |
| P3 | 加密 `.ppt` + 损坏 OLE2 | 明确 `encrypted` / `corrupt-ole2`。 |
| M1 | RTF/HTML/OOXML 伪装为 `.doc`/`.xls` | 按真实魔数走安全路径，或 `skipped: legacy-office-container-mismatch`；不得按后缀猜正文。 |
| R1 | 超长记录、OLE2 扇区环/重叠、Word 6/95、超时与堆边界 | 长度在分配前校验并跳过；不支持版本有专用 reason；Worker 池可终止且主进程存活。 |

真 Office 文件在隔离 VM 用空白文档和非机密合成内容制作，记录产品/版本、OS、逐步操作、保存格式、元数据清理、字节数、SHA-256 和仓库 MIT 覆盖下的合成内容来源。D3/P2 首选 `E2E-REAL`；没有真样本时不得声称验证了真实 Office 行为，可将该能力收窄为 fail-closed，但必须用结构已校验的合成样本证明检测。未入库真样本只算真机证据，不算 M2 无头可复用夹具。

- [ ] **Step 2: 重装当前目标、临时接入并运行矩阵**

Task 3 已逐候选恢复依赖，因此每个真实候选在接线前必须重新精确安装，不能依赖可能残留的 `node_modules`。三个 fail-closed 目标由 install 成功 no-op，但必须有各自的临时 detector：校验容器/版本/加密或增量标志并返回 candidates.json 中的精确 reason，而不是调用任何被拒解析器。

把临时生产 diff 写入 worker-integration.patch 后执行。patch 必须同时包含 tracked dispatcher diff 和新建 adapter 的完整字节：`git diff -- .../extractors/index.ts > worker-integration.patch` 后，再以 `git diff --no-index /dev/null .../legacy-office-spike.ts >> worker-integration.patch` 追加（该命令差异时预期退出码 1）；不得只用会漏掉 untracked 文件的普通 `git diff`。

```bash
export CANDIDATE_ID=doc-word-extractor
node dsh-plugin-huaanwork/scripts/legacy-office-spike/run.mjs install --candidate "${CANDIDATE_ID}"
node dsh-plugin-huaanwork/scripts/legacy-office-spike/run.mjs matrix --candidate "${CANDIDATE_ID}" --output docs/evidence/knowledge-m2-0/"${CANDIDATE_ID}"/matrix.json
node dsh-plugin-huaanwork/scripts/legacy-office-spike/run.mjs resources --candidate "${CANDIDATE_ID}" --test-seam --output docs/evidence/knowledge-m2-0/"${CANDIDATE_ID}"/resources.json
```

预期命令退出码 0 仅表示全部期望匹配；任一失败、崩溃或 `BLOCKED` 均非 PASS。矩阵输出文档结果与 `extract-timeout`/`worker-crashed` 等 pool 结果必须分型。资源行同时保存默认 60 秒/256 MB 常量断言和 shortened seam；`resources` 在创建测试 Worker 前局部设置 `VITEST=1` 并在 dispose 后恢复，matrix 不得继承。采样堆只命名 `observedHeapBytes`，不得命名 `peakHeapBytes`。

每个目标运行后立即恢复，避免污染下一目标：

```bash
rm -f dsh-plugin-huaanwork/src/huaanwork-host/knowledge/extractors/legacy-office-spike.ts
git restore --source=HEAD --worktree -- dsh-plugin-huaanwork/package.json yarn.lock dsh-plugin-huaanwork/THIRD_PARTY_NOTICES.md dsh-plugin-huaanwork/src/huaanwork-host/knowledge/extractors/index.ts
corepack yarn install --immutable
git diff --exit-code -- dsh-plugin-huaanwork/package.json yarn.lock dsh-plugin-huaanwork/THIRD_PARTY_NOTICES.md dsh-plugin-huaanwork/src/huaanwork-host/knowledge/extractors/index.ts
```

- [ ] **Step 3: 锁定最小 reason 集**

至少使用 `legacy-doc-unsupported`、`legacy-doc-fastsave-unsupported`、`legacy-doc-version-unsupported`、`legacy-xls-unsupported`、`legacy-xls-biff5-unsupported`、`legacy-ppt-unsupported`、`legacy-ppt-incremental-unsupported`、`legacy-office-container-mismatch`、`encrypted`、`corrupt-ole2`、`text-truncated`。文件级坐标降级和各 `partial` reason 也必须逐格式列出。当前没有中央 reason 枚举，本任务只在报告/candidates.json 固定机器值；M2 计划必须在提取器与 Worker 测试钉住这些值。

---

### Task 5: 对最终逐格式选定组合做 package:dir Worker 冒烟与发货树门禁

**Files:**
- Create: `docs/evidence/knowledge-m2-0/final-selection.json`
- Create: `docs/evidence/knowledge-m2-0/final-combination/packaged-input.json`
- Create: `docs/evidence/knowledge-m2-0/final-combination/{package-dir.log,packaged-matrix.json}`
- Create: `docs/evidence/knowledge-m2-0/package-{baseline,candidate,delta}.json`
- Temporary: Task 3 的依赖/notices 文件、Task 4 的两个提取器文件、`dsh-plugin-huaanwork/src/packaged-runtime-smoke.ts`

`final-selection.json` 固定为 `{ "selections": [{ "format": "doc", "candidateId": "doc-word-extractor", "outcome": "LOCKED" }, { "format": "xls", "candidateId": "xls-fail-closed", "outcome": "FAIL-CLOSED-ONLY" }, { "format": "ppt", "candidateId": "ppt-fail-closed", "outcome": "FAIL-CLOSED-ONLY" }] }` 的三项结构；实际 ID/出口只能取 Task 4 已证实目标，示例不预设最终选型。组合门禁必须一次覆盖三种格式，不能以三个独立候选的增量相加替代。

- [ ] **Step 1: 先测无候选基线**

使用 workspace 命令避免 root `package:dir` 刷新 market/AA 而引入无关 diff；它会经 `afterAllArtifactBuild` 启动真实 Electron RunAsNode 和现有知识 Worker 冒烟：

```bash
set -o pipefail
corepack yarn workspace dsh-plugin-huaanwork package:dir 2>&1 | tee docs/evidence/knowledge-m2-0/package-baseline.log
node dsh-plugin-huaanwork/scripts/legacy-office-spike/measure.mjs inventory --app-out-dir dsh-plugin-huaanwork/dist/mac-arm64 --output docs/evidence/knowledge-m2-0/package-baseline.json
```

`--app-out-dir` 映射为：macOS arm64 `dist/mac-arm64`、macOS x64 `dist/mac`、macOS universal `dist/mac-universal`、Windows x64 `dist/win-unpacked`、Linux x64 `dist/linux-unpacked`、Linux arm64 `dist/linux-arm64-unpacked`；measure 再按平台定位 `Contents/Resources/app` 或 `resources/app`，找不到或出现歧义即失败。非当前 host 平台不得伪造运行结果，另记 `PACKAGED-PENDING`。基线与候选必须同机、同 arch、同一基础 commit、同一环境；日志不得出现 `ELECTRON_RUN_AS_NODE` 继承冲突。

- [ ] **Step 2: 一次安装最终组合并运行临时 packaged 冒烟**

`run.mjs install --selection` 将三种格式所有 `LOCKED` 目标去重后一次精确安装，fail-closed 格式无依赖；临时 dispatcher 同时接入全部选定实现/detector。不得只选择单个 `CANDIDATE_ID`。

`packaged-input.json` 在执行前由 runner 生成，schema 固定为 `{ "selectionSha256": "...", "samples": [{ "id": "D1", "path": "/absolute/fixture.doc", "sha256": "...", "expected": { "status": "indexed" } }] }`，并包含 X1/P1、各 fail-closed 及 D3/P2（有真样本时）；实际期望取 final-selection 对应 candidates.json，不能用示例 `D1` 期望覆盖其他样本。

临时 packaged smoke 只在两个测试环境变量同时存在时运行：从 `HUAANWORK_LEGACY_OFFICE_SPIKE_MANIFEST` 读输入，经同一 `createExtractionPool` 执行全部样本，再把逐样本实际结果、选择集和输入 SHA 通过“临时文件 + rename”原子写入 `HUAANWORK_LEGACY_OFFICE_SPIKE_OUTPUT`。现有 `spawnSync` 成功时不会转发子进程 stderr，因此不得再依赖 `tee` 捕获 `[legacy-office-spike]` JSON；`package:dir` 后必须由 `verify-packaged` 检查该输出文件。

```bash
node dsh-plugin-huaanwork/scripts/legacy-office-spike/run.mjs install --selection docs/evidence/knowledge-m2-0/final-selection.json
node dsh-plugin-huaanwork/scripts/legacy-office-spike/run.mjs prepare-packaged \
  --selection docs/evidence/knowledge-m2-0/final-selection.json \
  --output docs/evidence/knowledge-m2-0/final-combination/packaged-input.json
HUAANWORK_LEGACY_OFFICE_SPIKE_MANIFEST="$PWD/docs/evidence/knowledge-m2-0/final-combination/packaged-input.json" \
HUAANWORK_LEGACY_OFFICE_SPIKE_OUTPUT="$PWD/docs/evidence/knowledge-m2-0/final-combination/packaged-matrix.json" \
  corepack yarn workspace dsh-plugin-huaanwork package:dir 2>&1 | tee docs/evidence/knowledge-m2-0/final-combination/package-dir.log
node dsh-plugin-huaanwork/scripts/legacy-office-spike/run.mjs verify-packaged \
  --input docs/evidence/knowledge-m2-0/final-combination/packaged-input.json \
  --output docs/evidence/knowledge-m2-0/final-combination/packaged-matrix.json
```

预期：既有 `afterPack`、fuse、AA、PDF/SQLite/Worker 冒烟和组合矩阵全部通过，verify-packaged 退出码 0；`extraction-worker.ts` 首条执行语句仍是 `disableAsarArchiveView(import.meta.url)`。仅跑 `tsdown`、独立 adapter、最终 OK marker 或事后补写 JSON 都不算此步证据。

- [ ] **Step 3: 比较真实 app 文件树并执行预算**

```bash
node dsh-plugin-huaanwork/scripts/legacy-office-spike/measure.mjs inventory --app-out-dir dsh-plugin-huaanwork/dist/mac-arm64 --output docs/evidence/knowledge-m2-0/package-candidate.json
node dsh-plugin-huaanwork/scripts/legacy-office-spike/measure.mjs compare --baseline docs/evidence/knowledge-m2-0/package-baseline.json --candidate docs/evidence/knowledge-m2-0/package-candidate.json --output docs/evidence/knowledge-m2-0/package-delta.json
```

Step 3 的 `--app-out-dir` 必须与 Step 1 当前 host/arch 相同。`compare` 以最终组合的 added files/bytes 执行 1,500/128 MiB 上限，同时报告净变化和每个新增/删除/变化文件；任何新增 native 或无法解释的构建差异均失败。不得复用 `packaged-runtime-smoke.ts` 中会吞读错且截断 60,000 条目的观察函数，也不得寻找不存在的 `app.asar`。当前 `asar:false` 分支只打印 inventory，本 compare 才是 M2-0 组合增量预算判据。

- [ ] **Step 4: 报告初稿评审**

按 A–G 完成报告初稿，逐格式给出出口、精确版本或 `parser:none`、reason、坐标、样本 provenance、体积和未验证平台。独立评审只接受实际日志；关键声明有 `BLOCKED`/`NOT-EVALUATED` 时收窄能力或改选 fail-closed，不得回填“已支持”。评审签字后才进入 Task 6 规格修改。

### Task 6: 清理临时改动、回填规格并执行完整门禁

**Files:**
- Modify: `docs/superpowers/specs/2026-11-24-knowledge-base-design.md`（版本/状态、§6.2、§11.1(3)、§12）
- Modify: `docs/superpowers/specs/2026-11-24-knowledge-base-design-review.md`（追加新一节，不改历史结论）
- Update: `docs/superpowers/plans/2026-11-25-knowledge-base-m2-0-legacy-office-report.md`

- [ ] **Step 1: 恢复所有一次性改动**

```bash
rm -f dsh-plugin-huaanwork/src/huaanwork-host/knowledge/extractors/legacy-office-spike.ts
git restore --source=HEAD --worktree -- \
  dsh-plugin-huaanwork/package.json yarn.lock \
  dsh-plugin-huaanwork/THIRD_PARTY_NOTICES.md \
  dsh-plugin-huaanwork/src/huaanwork-host/knowledge/extractors/index.ts \
  dsh-plugin-huaanwork/src/packaged-runtime-smoke.ts
corepack yarn install --immutable
git diff --exit-code -- \
  dsh-plugin-huaanwork/package.json yarn.lock \
  dsh-plugin-huaanwork/THIRD_PARTY_NOTICES.md \
  dsh-plugin-huaanwork/src/huaanwork-host/knowledge/extractors/index.ts \
  dsh-plugin-huaanwork/src/packaged-runtime-smoke.ts
```

随后 `git status --short` 只能看到报告、证据、spike 工具、夹具和两份规格的预期变化；不得用 `git clean` 删除未登记文件。

- [ ] **Step 2: 回填规格与评审闭环**

§6.2 将旧 Office 拆成逐格式条目，写清库名/精确版本/官方渠道或 `parser:none`、SPDX 与新增闭包证据链接、支持/不支持矩阵、坐标、reason、打包平台和报告链接。`FAIL-CLOSED-ONLY` 必须写用户可见 `skipped + statusReason`，不能伪装成提取器已交付。§11.1(3) 指向可入库复用的同一 manifest；未入库真样本只列 §11.2 真机证据。§12 将 M2-0 标为完成，并把 M2 的“旧 Office 提取器”表述对齐为“按 M2-0 锁定结果提取或格式级 fail-closed”。

规格评审追加 `## 18. M2-0 闭环（实际日期）`，记录三种格式各自出口、证据、未验证项和评审人；不得修改 §14–§17 历史结论，也不得把 Windows/另一 arch 的 `PACKAGED-PENDING` 写成已通过。

- [ ] **Step 3: 跑完整验证并保存退出码**

```bash
node --test dsh-plugin-huaanwork/scripts/legacy-office-spike/self-test.spec.mjs
corepack yarn check
git diff --check
```

预期全部 PASS；`corepack yarn check` 不与其他 AA-bearing gate 并发。若 market/AA freshness、平台或既有门禁失败，如实记录并阻止 M2-0 完成，不能以“文档任务”豁免或把 PR CI 与本地结果混称。最终报告将完整命令、退出码、平台与日志链接列入 C/F。

- [ ] **Step 4: 只提交门禁产物**

```bash
git add \
  docs/superpowers/plans/2026-11-25-knowledge-base-m2-0-legacy-office-report.md \
  docs/evidence/knowledge-m2-0 \
  dsh-plugin-huaanwork/scripts/legacy-office-spike \
  dsh-plugin-huaanwork/tests/fixtures/knowledge/legacy-office \
  docs/superpowers/specs/2026-11-24-knowledge-base-design.md \
  docs/superpowers/specs/2026-11-24-knowledge-base-design-review.md
git diff --cached --check
git commit -m "docs(knowledge): complete M2-0 legacy Office selection gate"
```

提交后再次 `git status --short`，不得残留候选依赖、临时生产接线或 notices 改动。只有三种格式均为 `LOCKED` 或 `FAIL-CLOSED-ONLY`、完整门禁通过且规格已回填，才可开始撰写 M2 实施计划；任一 `NO-GO` 则保持阻塞并提交 owner 裁定，而不是降低证据标准。
