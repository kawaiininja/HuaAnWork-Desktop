# M2-0 旧版 Office 选型与样本验证报告（Task 1–6 全门禁通过与规格闭环）

- **执行日期**：2026-11-29
- **预研计划**：[`2026-11-25-knowledge-base-m2-0-legacy-office-spike.md`](./2026-11-25-knowledge-base-m2-0-legacy-office-spike.md)（计划复审结论 `GO`：[`2026-11-29-knowledge-base-m2-0-plan-review.md`](./2026-11-29-knowledge-base-m2-0-plan-review.md)）
- **基线环境**：执行分支 `feat/knowledge-base-m2-0-legacy-office-execution`（基线提交 `c4fe65a62cd14c7df58643174bed71fdf8686300`；`master` 合入基底 `937e3b4442`）；Node `v22.23.2`、Yarn `4.18.0`、macOS `27.0.1` (`26A434`) / `darwin/arm64`；`deepseek-harness` 固定 `1600d8a1e140dcde43a1a0941940a0480712c011` 未修改；原始记录见 [environment.json](../../evidence/knowledge-m2-0/environment.json)。

---

## A. 结论与逐格式出口

本门禁已在 `darwin/arm64` 完成 Task 1–5 全部技术验证、Task 6 Step 1 依赖/源码字节级回滚（[final-selection.json](../../evidence/knowledge-m2-0/final-selection.json)）、Task 6 Step 2 规格回填以及 Task 6 Step 3 主工作树无头全仓门禁。三种旧版 Office 格式均获得可发布的 **`LOCKED`** 出口（`.doc` FastSave 与 `.ppt` 增量保存按证据边界收窄为 fail-closed）；**无任一格式落入 `NO-GO`**。真 Office 样本（`E2E-REAL`）为 **`BLOCKED`**，非 `darwin/arm64` 打包为 **`PACKAGED-PENDING`**。

| 格式 | 出口 | 锁定 `candidateId` | 精确库与版本 / 获取渠道 | Tarball SHA-256 | 新增依赖（含传递） | SPDX | 溯源坐标 | 证据等级 / 打包平台 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `.doc` | **`LOCKED`**（FastSave 收窄为 fail-closed） | `doc-cfb-clx-pcd` | `cfb@1.2.2`（`https://registry.npmjs.org/cfb/-/cfb-1.2.2.tgz`）+ 自有有界 Clx/Pcd 只读实现 | `1dc1e4ae89d7b400bac9bbaa1963af701842e38afa756c272cb441ab6266d512` | 3 个（`cfb@1.2.2`、`adler-32@1.3.1`、`crc-32@1.2.2`；与 `.ppt` 共享） | Apache-2.0 | `{ kind: 'file' }`（显式 `statusReason: 'legacy-doc-file-coordinates'`） | `E2E-SYNTHETIC` / `darwin/arm64`（其余平台 `PACKAGED-PENDING`；`E2E-REAL` `BLOCKED`） |
| `.xls` | **`LOCKED`** | `xls-sheetjs-0-20-3` | SheetJS CE `xlsx@0.20.3` CommonJS 入口（`https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz`）+ 有界 OLE2/BIFF 预检 | `8dc73fc3b00203e72d176e85b50938627c7b086e607c682e8d3c22c02bb99fe8` | 1 个（`xlsx@0.20.3`；0 传递依赖） | Apache-2.0 | `{ kind: 'sheet', sheet, rowStart, rowEnd }` | `E2E-SYNTHETIC` / `darwin/arm64`（其余平台 `PACKAGED-PENDING`；`E2E-REAL` `BLOCKED`） |
| `.ppt` | **`LOCKED`**（增量保存收窄为 fail-closed） | `ppt-cfb-current-persist` | `cfb@1.2.2`（与 `.doc` 共用同源同版）+ 自有有界 `CurrentUserAtom` → 最新 `UserEditAtom` → `PersistDirectoryAtom` 只读实现 | 同 `cfb@1.2.2` | 0 边际新增（复用 `.doc` 的 `cfb@1.2.2` 闭包） | Apache-2.0 | `{ kind: 'slide', slide }`（禁止降为文件级） | `E2E-SYNTHETIC` / `darwin/arm64`（其余平台 `PACKAGED-PENDING`；`E2E-REAL` `BLOCKED`） |

- **合并运行期新增闭包总计**：仅 **4 个包**（`cfb@1.2.2`、`adler-32@1.3.1`、`crc-32@1.2.2`、`xlsx@0.20.3`），全部声明 `Apache-2.0`，全部随包附带 `LICENSE` 文件，零新增 native 载荷。
- **合并发货体积增量（`darwin/arm64` `package:dir`）**：`addedFiles: 43`（预算上限 1,500）、`addedBytes: 8,436,837` 字节（约 8.05 MiB；预算上限 128 MiB = `134,217,728` 字节）、`removedFiles: 0`、`nativeViolations: []`（预存 `fs-ext` 同字节重编已按审核开关显式记录，见 §C）。
- **合并打包 Extraction Worker 冒烟**：真实 `HuaAnWork.app`（Electron `RunAsNode` + `disableAsarArchiveView(import.meta.url)`）跑通全部 **30 个样本**，`verify-packaged` 退出码 `0`（`{"ok":true,"sampleCount":30}`）。
- **Task 6 全仓门禁状态**：`PASS`（主工作树 `darwin/arm64` 实测通过：`self-test.spec.mjs` 41/41 PASS / 退出码 `0`、`env -u ELECTRON_RUN_AS_NODE corepack yarn check` 退出码 `0`、`git diff --check` 退出码 `0`，完整日志见 [task6-check.log](../../evidence/knowledge-m2-0/task6-check.log)）。

---

## B. 候选对比、必拒项与平手裁决

### B.1 全部评估对象总览（5 真实候选 + 1 预检拒绝包 + 3 独立 `parser:none` 目标）

| ID / 包名 | 格式 | 来源与版本 | SPDX / 闭包 | 静态门禁（Task 3） | Worker 矩阵与资源缝（Task 4） | 选型结果与依据 |
| --- | --- | --- | --- | --- | --- | --- |
| **`doc-cfb-clx-pcd`** | `.doc` | `cfb@1.2.2` + 自有 Clx/Pcd | Apache-2.0 / 3 包 | `PASS`（0 新增 CVE；全部带 `LICENSE`；0 notices 缺陷） | 12/12 `PASS`；resources `PASS` | **入选 `LOCKED`（FastSave 收窄 fail-closed）** |
| `doc-word-extractor` | `.doc` | `word-extractor@1.0.4`（npm） | MIT+ISC / 6 包（`saxes@5.0.1`、`yauzl@2.10.0` 等） | `PASS`（附带裁决 C：[`verify:notices`](../../../dsh-plugin-huaanwork/scripts/verify-licenses.mjs) 按包名去重覆盖 `saxes@6.0.0`，且 `saxes@5.0.1` 缺 `LICENSE` 文件） | 12/12 `PASS`（Task 4 已对 D3 FastSave fail-closed）；resources `PASS` | **未入选**（平手落败，见 B.2） |
| `doc-fail-closed` | `.doc` | `parser: none`（无新增依赖） | — / 0 包 | 跳过试装（`NO-OP`） | 12/12 `PASS`（独立探测器）；resources `PASS` | 保底基线保留验证，不作为最终出口 |
| **`xls-sheetjs-0-20-3`** | `.xls` | SheetJS CE `xlsx@0.20.3`（官方 CDN CJS） | Apache-2.0 / 1 包（0 依赖） | `PASS`（[裁决 B](../../evidence/knowledge-m2-0/controller-adjudications.md#b-sheetjs-0203-advisory-conflict-pass-with-retained-conflict)：保留 OSV 2 条已修复记录，0.20.3 不受影响） | 11/11 `PASS`（含 X1 SST 跨 CONTINUE、X2 BIFF5 codepage 936、X3 文本上限）；resources `PASS` | **入选 `LOCKED`** |
| `xls-cfb-biff` | `.xls` | `cfb@1.2.2` + 自有 BIFF5/8 | Apache-2.0 / 3 包 | `PASS` | 11/11 `PASS`；resources `PASS` | **未入选**（平手落败：自有 BIFF 状态机维护/审计面远大于现成 0 依赖 SheetJS） |
| `xls-fail-closed` | `.xls` | `parser: none`（无新增依赖） | — / 0 包 | 跳过试装（`NO-OP`） | 11/11 `PASS`（独立探测器）；resources `PASS` | 保底基线保留验证，不作为最终出口 |
| **`ppt-cfb-current-persist`** | `.ppt` | `cfb@1.2.2` + 自有 current-persist | Apache-2.0 / 3 包（与 `.doc` 共享） | `PASS` | 7/7 `PASS`；resources `PASS` | **入选 `LOCKED`（增量保存收窄 fail-closed）** |
| `ppt-to-text@1.0.1` | `.ppt` | npm `1.0.1`（Task 1 只读静态拒绝：[ppt-to-text-static-rejection.log](../../evidence/knowledge-m2-0/ppt-to-text-static-rejection.log)） | Apache-2.0 根 / 14 外部依赖（共 15 包，MIT/ISC/Apache-2.0） | 未进入试装（Task 1 静态拒绝） | 未运行（命中硬拒绝） | **拒绝**：`ppt.js` 第二遍（L901–906）将 `pptblob.l = 0` 并对整条 `PowerPoint Document` 流跑 `recordhopper` 收集 `RT_Slide`/`RT_Document`，未使用 L894 赋值的 `opts.persist` 过滤活跃 `PersistDirectoryAtom` 对象 |
| `ppt-fail-closed` | `.ppt` | `parser: none`（无新增依赖） | — / 0 包 | 跳过试装（`NO-OP`） | 7/7 `PASS`（独立探测器）；resources `PASS` | 保底基线保留验证，不作为最终出口 |

候选完整机器定义与静态元数据见 [candidates.json](../../../dsh-plugin-huaanwork/tests/fixtures/knowledge/legacy-office/candidates.json)。

### B.2 必拒项与平手顺序复核

按预研计划的平手次序（**安全证据更完整 → 维护态更好 → 新增闭包更小 → 许可证更简单**）逐格式裁决：

1. **`.doc`：`doc-cfb-clx-pcd` 胜过 `doc-word-extractor`**
   - **安全与合规证据**：`doc-cfb-clx-pcd` 的全部 3 个包（`cfb@1.2.2`、`adler-32@1.3.1`、`crc-32@1.2.2`）均附带 `LICENSE` 且无 notices 缺陷；`doc-word-extractor` 命中 [控制器裁决 C](../../evidence/knowledge-m2-0/controller-adjudications.md#c-verifynotices-name-only-dedupe-defect-not-a-license-gate-failure)：嵌套 `saxes@5.0.1` 在 `THIRD_PARTY_NOTICES.md` 生成中覆盖宿主已有的 `saxes@6.0.0`，且 `saxes@5.0.1` tarball 内无 `LICENSE`/`NOTICE`/`COPYING` 文件（若选用须在 M2 额外修复 notices 生成器并手补 ISC 声明）。同时自有 Clx/Pcd 路径直接控制 `FibBase.fComplex`、`fcClx/lcbClx` 与 8 位压缩片段 MS-DOC 映射，不引入未用到的 ZIP/XML 库（`yauzl`/`saxes`/`fd-slicer`/`pend`/`buffer-crc32`）。
   - **维护态**：`cfb@1.2.2`（2022-04-06）晚于 `word-extractor@1.0.4`（2021-07-26），尽管自有 Clx/Pcd 代码需在 M2 接受完整源码边界审计（见 §F）。
   - **新增闭包**：`3` 个包（且与 `.ppt` 共享后 `.doc`+`.ppt` 总计仍仅 `3` 个）< `6` 个包。
   - **许可证**：单一 `Apache-2.0` < `MIT + ISC`。
   - **能力收窄**：鉴于 `E2E-REAL` `BLOCKED`（无真 Office VM 产出的 FastSave 样本），在没有真实 Word `FibBase.fComplex = 1` 多编辑增量实证前，Task 5 合并适配器与 M2 规格统一将 `FibBase.fComplex = 1` 收窄为 fail-closed（`skipped: legacy-doc-fastsave-unsupported`），不冒进宣称支持 FastSave 正文重建。

2. **`.xls`：`xls-sheetjs-0-20-3` 胜过 `xls-cfb-biff`**
   - **来源合规**：严格锁定官方 CDN `https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz`（SHA-256 `8dc73fc3...`）与 CommonJS `require('xlsx')`；明令禁止 npm 过时版本 `xlsx@0.18.5` 或浮动标签。
   - **安全证据**：经 [控制器裁决 B](../../evidence/knowledge-m2-0/controller-adjudications.md#b-sheetjs-0203-advisory-conflict-pass-with-retained-conflict) 与外层有界 OLE2 + BIFF 记录长度 + `FILEPASS`（`0x002f`）预检，0.20.3 处于 CVE-2023-30533（修复于 `0.19.3`）与 CVE-2024-22363（修复于 `0.20.2`）受影响范围之外，且修正后的 npm bulk 查询返回 0 命中。
   - **维护态与闭包**：SheetJS 官方发布（2024-07-18；文档更新 2026-08-03）且 **0 传递依赖**（1 包 vs 3 包 + 自研完整 BIFF5/8 状态机审计成本）；单一 `Apache-2.0`。
   - **ESM 说明**：已验证 CommonJS 路径在打包后 Electron Worker 内无需额外注入即可正确解析 BIFF8 中文与 BIFF5 codepage 936（`X1`、`X2` 均 `indexed`）。若 M2 未来改用 ESM 入口，仍须按文档注入 `cpexcel.full.mjs`。

3. **`.ppt`：`ppt-cfb-current-persist` 唯一真实可行候选 → `LOCKED`（增量保存收窄为 fail-closed）**
   - 唯一找到的现成包 `ppt-to-text@1.0.1` 在 Task 1 即因忽略 `opts.persist`（`ppt.js` L894 与 L901–906）、从 `l = 0` 全流扫描历史记录而静态淘汰（[ppt-to-text-static-rejection.log](../../evidence/knowledge-m2-0/ppt-to-text-static-rejection.log)）。
   - `ppt-cfb-current-persist` 复用 `.doc` 已引入的 `cfb@1.2.2`（0 边际依赖），在受控 `CurrentUserAtom` → 最新 `UserEditAtom` → `PersistDirectoryAtom` → `SlidePersistAtom` → `Slide` 路径上验证 `TextCharsAtom`（UTF-16LE）与 `TextBytesAtom`（高字节为 `0x00` 的 UTF-16 低字节）提取与 `{ kind: 'slide', slide }` 精确坐标。
   - **能力收窄**：鉴于 `E2E-REAL` `BLOCKED`（无真 PowerPoint VM 增量保存样本），Task 5 合并适配器与 M2 规格将 `UserEditAtom.offsetLastEdit !== 0` 的增量编辑链收窄为 fail-closed（`skipped: legacy-ppt-incremental-unsupported`），绝不通过扫描历史原子降级。

---

## C. 许可证、Notice、零 Native、Advisory 与打包体积证据

### C.1 静态门禁（Task 3 单候选 + 控制器裁决 + Task 5 合并安装）

1. **基线快照与工具链 trace**：
   - 生产基线：[dependency-baseline.json](../../evidence/knowledge-m2-0/dependency-baseline.json)（721 个 `name@version` 对 / 695 个唯一包名）。
   - Yarn audit 异常记录：[audit-tooling-trace.log](../../evidence/knowledge-m2-0/audit-tooling-trace.log) 与 [baseline-production-audit.log](../../evidence/knowledge-m2-0/baseline-production-audit.log)。仓内根命令对空根依赖发 `{}`，workspace/`--all` 触发 Yarn 4.18 内部断言，故经 [裁决 A](../../evidence/knowledge-m2-0/controller-adjudications.md#a-advisory-gate-substitution-accepted-only-on-corrected-full-closure-evidence) 采纳等价的 `{ "<name>": ["<version>"] }` npm bulk 端点全闭包直查 + 逐新增包 OSV 精确查询 + 正向对照（`lodash@4.17.20` 命中 4 条含 2 High：[positive-control-npm-bulk-corrected.json](../../evidence/knowledge-m2-0/positive-control-npm-bulk-corrected.json)）与旧格式空查询复现（[invalid-payload-shape-reproduction-corrected.json](../../evidence/knowledge-m2-0/invalid-payload-shape-reproduction-corrected.json)）。原始误构键输出保留为无效历史存档，不作通过依据（详述见 [advisory-correction-note.md](../../evidence/knowledge-m2-0/advisory-correction-note.md)）。
2. **修正后 Advisory 实测结果（2026-11-29T11:07:34Z–11:07:37Z）**：
   - 基线 721 对 / 695 包名命中 **10 个受影响包名 / 12 个 `name@version` 对 / 43 条 advisory 记录（42 个唯一 ID）：Critical 0、High 24、Moderate 16、Low 3**（[baseline-npm-bulk-advisories-corrected.json](../../evidence/knowledge-m2-0/baseline-npm-bulk-advisories-corrected.json)）。该 43 条属**仓库既有基线风险**，未获豁免，须独立跟踪治理。
   - 全部 5 个候选闭包（727 / 724 / 722 / 724 / 724 对）返回完全相同的 43 条记录，**新增或升级 Advisory 均为 0**（[advisory-corrected-comparison.json](../../evidence/knowledge-m2-0/advisory-corrected-comparison.json) / [advisory-corrected-comparison.log](../../evidence/knowledge-m2-0/advisory-corrected-comparison.log)）。
   - **SheetJS `xlsx@0.20.3` 保留冲突裁决**：OSV 精确查询返回 `GHSA-4r6h-8v6p-xvw6`（CVE-2023-30533）和 `GHSA-5pgg-2g8v-p4x9`（CVE-2024-22363）两条 HIGH 记录，因 OSV SEMVER range 只有 `introduced: "0"` 而无 `fixed` 事件；经一手官网通告原文核对（[official-advisory-CVE-2023-30533.txt](../../evidence/knowledge-m2-0/xls-sheetjs-0-20-3/official-advisory-CVE-2023-30533.txt) 修复于 `0.19.3`；[official-advisory-CVE-2024-22363.txt](../../evidence/knowledge-m2-0/xls-sheetjs-0-20-3/official-advisory-CVE-2024-22363.txt) 修复于 `0.20.2`），且修正后的 npm bulk 查询对 `xlsx@0.20.3` 返回空结果，裁决 B 判静态 **`PASS`**，要求 M2 合入依赖前必须重跑精确查询。
3. **跨平台 Tarball 零 Native 与可复现性（Task 3）**：
   - `doc-cfb-clx-pcd` / `ppt-cfb-current-persist`：[verdict.json](../../evidence/knowledge-m2-0/doc-cfb-clx-pcd/verdict.json)、[install.log](../../evidence/knowledge-m2-0/doc-cfb-clx-pcd/install.log)、[licenses.log](../../evidence/knowledge-m2-0/doc-cfb-clx-pcd/licenses.log)、[notices.diff](../../evidence/knowledge-m2-0/doc-cfb-clx-pcd/notices.diff)、[native.json](../../evidence/knowledge-m2-0/doc-cfb-clx-pcd/native.json)、[tarball-reproducibility.log](../../evidence/knowledge-m2-0/doc-cfb-clx-pcd/tarball-reproducibility.log)、[audit-osv.json](../../evidence/knowledge-m2-0/doc-cfb-clx-pcd/audit-osv.json)、[restore.log](../../evidence/knowledge-m2-0/doc-cfb-clx-pcd/restore.log)。
   - `xls-sheetjs-0-20-3`：[verdict.json](../../evidence/knowledge-m2-0/xls-sheetjs-0-20-3/verdict.json)、[install.log](../../evidence/knowledge-m2-0/xls-sheetjs-0-20-3/install.log)、[licenses.log](../../evidence/knowledge-m2-0/xls-sheetjs-0-20-3/licenses.log)、[notices.diff](../../evidence/knowledge-m2-0/xls-sheetjs-0-20-3/notices.diff)、[native.json](../../evidence/knowledge-m2-0/xls-sheetjs-0-20-3/native.json)、[tarball-reproducibility.log](../../evidence/knowledge-m2-0/xls-sheetjs-0-20-3/tarball-reproducibility.log)、[audit-osv.json](../../evidence/knowledge-m2-0/xls-sheetjs-0-20-3/audit-osv.json)、[restore.log](../../evidence/knowledge-m2-0/xls-sheetjs-0-20-3/restore.log)。
   - 其余三个候选静态证据索引：[doc-word-extractor/verdict.json](../../evidence/knowledge-m2-0/doc-word-extractor/verdict.json)、[xls-cfb-biff/verdict.json](../../evidence/knowledge-m2-0/xls-cfb-biff/verdict.json)、[ppt-cfb-current-persist/verdict.json](../../evidence/knowledge-m2-0/ppt-cfb-current-persist/verdict.json)。
4. **最终组合一次安装、许可证与 Notice 实测（Task 5）**：
   - 安装命令：`node dsh-plugin-huaanwork/scripts/legacy-office-spike/run.mjs install --selection docs/evidence/knowledge-m2-0/final-selection.json` → 退出码 `0`，去重合并安装 `cfb@https://registry.npmjs.org/cfb/-/cfb-1.2.2.tgz` 与 `xlsx@https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz`（[install.log](../../evidence/knowledge-m2-0/final-combination/install.log)、[dependency.diff](../../evidence/knowledge-m2-0/final-combination/dependency.diff)）。
   - `corepack yarn workspace dsh-plugin-huaanwork verify:licenses` → 退出码 `0`：`705 packages checked (10 bundled); 2 use notice-required licenses (LGPL-3.0-or-later)`（[licenses.log](../../evidence/knowledge-m2-0/final-combination/licenses.log)）。
   - `corepack yarn workspace dsh-plugin-huaanwork verify:notices` → 退出码 `0`，仅在 `THIRD_PARTY_NOTICES.md` 新增 4 条 `Apache-2.0` 记录（`adler-32 1.3.1`、`cfb 1.2.2`、`crc-32 1.2.2`、`xlsx 0.20.3`），无任何删改或覆写（[notices.log](../../evidence/knowledge-m2-0/final-combination/notices.log)、[notices.diff](../../evidence/knowledge-m2-0/final-combination/notices.diff)）。捕获 diff 后已立即恢复 `THIRD_PARTY_NOTICES.md`。

### C.2 `darwin/arm64` 打包 Worker 冒烟与真实 App 文件树增量预算（Task 5）

| 检查项 | 命令 / 路径 | 实测结果 | 预算 / 门禁门槛 | 状态 |
| --- | --- | --- | --- | --- |
| 无候选基线打包与清单 | `node scripts/prepare-agents-anywhere-runtime.mjs` + `env -u ELECTRON_RUN_AS_NODE corepack yarn workspace dsh-plugin-huaanwork package:dir` + `measure.mjs inventory` | `30,434` 文件、`895,808,403` 字节；退出码 `0` | 基线非空且完整打包/afterPack/fuses/Worker 冒烟通过 | `PASS`（[package-baseline.log](../../evidence/knowledge-m2-0/package-baseline.log)、[package-baseline.json](../../evidence/knowledge-m2-0/package-baseline.json)） |
| 最终组合打包与 Worker 冒烟 | `HUAANWORK_LEGACY_OFFICE_SPIKE_MANIFEST=... HUAANWORK_LEGACY_OFFICE_SPIKE_OUTPUT=... corepack yarn workspace dsh-plugin-huaanwork package:dir` + `run.mjs verify-packaged` | `30,477` 文件、`904,338,559` 字节；`verify-packaged` 退出码 `0`（`{"ok":true,"sampleCount":30}`）；构建清理前检查 `dist/` 中 `extraction-worker.js` 首条执行语句仍为 `disableAsarArchiveView(import.meta.url)`（随 Task 6 Step 1 删除 `dist/` 后保留 [package-dir.log](../../evidence/knowledge-m2-0/final-combination/package-dir.log) 内 `corrupt.asar` 打包冒烟 `EXIT_CODE=0` 与 `extraction-worker.ts` 源码入口实证） | 30 个样本全部在真实打包 Electron `RunAsNode` Worker 中命中精确契约且不污染 `stdout` | `PASS`（[package-dir.log](../../evidence/knowledge-m2-0/final-combination/package-dir.log)、[packaged-input.json](../../evidence/knowledge-m2-0/final-combination/packaged-input.json)、[packaged-matrix.json](../../evidence/knowledge-m2-0/final-combination/packaged-matrix.json)、[verify-packaged.log](../../evidence/knowledge-m2-0/final-combination/verify-packaged.log)） |
| 发货树增量与预算比对 | `measure.mjs compare --baseline ... --candidate ... --allow-rebuilt-preexisting-native node_modules/fs-ext/prebuilds/darwin-arm64/electron.abi149.node --output docs/evidence/knowledge-m2-0/package-delta.json` | `addedFiles: 43`（`adler-32` 5 / 15,297 B；`cfb` 10 / 361,306 B；`crc-32` 7 / 24,032 B；`xlsx` 21 / 8,036,202 B）、`addedBytes: 8,436,837`（约 8.05 MiB）、`removedFiles: 0`、`changedFiles: 6`、`changedBytes: +93,319`、`netBytes: +8,530,156`、`nativeViolations: []`、`ok: true` | `addedFiles ≤ 1,500`、`addedBytes ≤ 134,217,728`（128 MiB）、`removedFiles = 0`、零新增 native | `PASS`（[package-candidate.json](../../evidence/knowledge-m2-0/package-candidate.json)、[package-delta.json](../../evidence/knowledge-m2-0/package-delta.json)、[fs-ext-rebuild-proof.log](../../evidence/knowledge-m2-0/final-combination/fs-ext-rebuild-proof.log)） |
| 临时修改清理与字节级回滚 | Task 6 Step 1（见 [task6-restore.log](../../evidence/knowledge-m2-0/final-combination/task6-restore.log)） | 删除 `legacy-office-spike.ts`、`final-combination/fixtures`、`dist`；恢复 5 个临时修改文件（`git diff --exit-code` 针对该 5 个文件返回 `0`）并执行 `corepack yarn install --immutable`；`node_modules/{cfb,xlsx}` 均已移除（工作树其余改动仅限本报告、实证文件与 `measure.mjs` / `self-test.spec.mjs`） | 生产 manifest、lockfile、notices 与生产提取器零 diff | `PASS`（[task6-restore.log](../../evidence/knowledge-m2-0/final-combination/task6-restore.log)） |

- **透明记录 1（隔离工作树 `uv` 权限恢复）**：全新 worktree 仅运行 `corepack yarn install --immutable` 会使 `dsh-plugin-huaanwork/node_modules/@dataiku/uv-darwin-*/bin/uv` 保持 `0644`（主工作树因曾跑过 `aa:prepare-release` / `verify:aa` 已是 `0755`）。为使工作树 `corepack yarn workspace dsh-plugin-huaanwork package:dir` 真实执行完整 `afterPack`，基线与合并打包均先运行了仓库自有脚本 `node scripts/prepare-agents-anywhere-runtime.mjs`（仅对 `node_modules/@dataiku/uv-darwin-*/bin/uv` 执行 `chmod 0755`，零文件增删或跟踪改动）。
- **透明记录 2（`fs-ext` 预存原生模块重编与 `measure.mjs` 审核开关）**：`dsh-plugin-huaanwork` 的 `package:dir` 每次都会执行 `yarn run prepare:electron-native`（`scripts/prepare-fs-ext.ts`）从源码重编既有依赖 `fs-ext@2.1.1`。macOS Mach-O 编译会生成不同的 `LC_UUID` 与 ad-hoc 签名哈希，导致同一 `62,312` 字节的 `node_modules/fs-ext/prebuilds/darwin-arm64/electron.abi149.node` 在基线与候选两次打包间 SHA-256 不同（`838b29a365b207b776502a2b753a89d70ff9e53b2ab4396d34a540b9f8ce1024` → `fac57ef14291a33ea6ac25f934cac0c6c50625d9a18fc80725f745d51e0658d0`，`bytesDelta: 0`）。严格默认 `measure.mjs compare` 返回退出码 `1` 仅命中该单一文件（[fs-ext-rebuild-proof.log](../../evidence/knowledge-m2-0/final-combination/fs-ext-rebuild-proof.log)）。按计划裁决，`measure.mjs` 保持默认严格 fail-closed，新增显式、拒绝通配符且要求 `bytesDelta === 0` + 双方均为常规文件的 `--allow-rebuilt-preexisting-native` 参数（并在 `self-test.spec.mjs` 新增 1 条正向与 6 条负向断言，工作树实测 `41/41 PASS`，见 [self-test-step3.log](../../evidence/knowledge-m2-0/final-combination/self-test-step3.log)），且 `fs-ext` 的 `package.json`/`yarn.lock` 与其余 7 个文件 SHA-256 均逐字节一致、候选代码与依赖闭包均未引用 `fs-ext`。
- **变动文件完整清单（`package-delta.json`）**：6 个 `changed` 文件严格归因于 `lib/huaanwork-host/knowledge/extraction-worker.js`（+29,241 B）、`lib/huaanwork-host/knowledge/extraction-worker.js.map`（+56,290 B）、`lib/packaged-runtime-smoke.js`（+2,687 B）、`lib/packaged-runtime-smoke.js.map`（+4,973 B）、`package.json`（+128 B）以及上述 `node_modules/fs-ext/prebuilds/darwin-arm64/electron.abi149.node`（+0 B）。`added` 43 个文件全部位于 `node_modules/{adler-32,cfb,crc-32,xlsx}/`。

### C.3 完整仓内门禁（Task 6 Step 3 — 主工作树实测通过）

在主工作树 `/Users/amonmiao/Downloads/cursor/智能办公平台/HuaAnWork-Desktop`（`feat/knowledge-base-m2-0-legacy-office`、基于工作树合并提交 `33f139a0d5`、`darwin/arm64`）无并发 AA 门禁顺序执行全部三项门禁（完整脱敏输出见 [task6-check.log](../../evidence/knowledge-m2-0/task6-check.log)）：

- `node --test dsh-plugin-huaanwork/scripts/legacy-office-spike/self-test.spec.mjs`：`PASS`（`41/41 pass`，`SELF_TEST_EXIT=0`；工作树阶段存档见 [self-test-step3.log](../../evidence/knowledge-m2-0/final-combination/self-test-step3.log)）
- `env -u ELECTRON_RUN_AS_NODE corepack yarn check`（覆盖 `check:whitespace`、`check:layout`、`test:aa-connector` 及全部 workspace 检查；含 `verify-licenses: 701 packages checked (10 bundled); 2 use notice-required licenses (LGPL-3.0-or-later)`）：`PASS`（`YARN_CHECK_EXIT=0`，`darwin/arm64`）
- `git diff --check`：`PASS`（`GIT_DIFF_CHECK_EXIT=0`）

---

## D. 12 类样本矩阵与资源门禁

### D.1 样本来源与 `provenance.json` 边界

根据 [office-produced/provenance.json](../../../dsh-plugin-huaanwork/tests/fixtures/knowledge/legacy-office/office-produced/provenance.json)：

- **`E2E-REAL`**：`BLOCKED`（当前无隔离 Office VM 与授权 Microsoft Office 产品，仓库内未产生也未入库任何真 Office 生成的 `.doc`/`.xls`/`.ppt` 二进制文件）。
- **`E2E-SYNTHETIC`**：30 个确定性样本全部由纯 JS/TS 生成器 [generators.ts](../../../dsh-plugin-huaanwork/tests/fixtures/knowledge/legacy-office/generators.ts) 按 [manifest.json](../../../dsh-plugin-huaanwork/tests/fixtures/knowledge/legacy-office/manifest.json) 现场生成并校验 SHA-256。
- 因此，`.doc` FastSave（`D3`）与 `.ppt` 增量保存（`P2`）在本轮已**显式收窄为 fail-closed**（仅在真实打包矩阵中验证检测到对应标志/链并明确拒绝），不得宣称验证了真 Office 的多轮增量保存文本重构。

### D.2 选定组合 30 样本全矩阵（Task 4 独立 Worker + Task 5 打包 Electron Worker）

说明：
- Task 4 命令：`env -u ELECTRON_RUN_AS_NODE node dsh-plugin-huaanwork/scripts/legacy-office-spike/run.mjs matrix --candidate <id> --output docs/evidence/knowledge-m2-0/<id>/matrix.json`（其中 `<id>` 分别为 `doc-cfb-clx-pcd`、`xls-sheetjs-0-20-3`、`ppt-cfb-current-persist`）。
- Task 5 打包命令：`env -u ELECTRON_RUN_AS_NODE HUAANWORK_LEGACY_OFFICE_SPIKE_MANIFEST=... HUAANWORK_LEGACY_OFFICE_SPIKE_OUTPUT=... corepack yarn workspace dsh-plugin-huaanwork package:dir` + `run.mjs verify-packaged`。
- 堆字段严格记录 `observedHeapBytes`（单次采样 `process.memoryUsage().heapUsed`），不代表峰值堆。

| 样本 ID | 类别 | 来源 | SHA-256 | 命令 | 期望状态 / reason | Task 4 实际（独立） | Task 5 实际（打包） | required / forbidden 断言 | 坐标（Task 5） | 耗时（T4 / T5） | `observedHeapBytes`（T4 / T5） | 证据等级 | 平台 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `D1` | `D1` | `generators.ts:d1-standard` | `9e66bcccf01c888f15db974101860b8896547b72481a6f518bd989b5d4221e6f` | Task4 `matrix --candidate doc-cfb-clx-pcd` + Task5 `package:dir` smoke | indexed (`legacy-doc-file-coordinates`) | indexed (`legacy-doc-file-coordinates`) | indexed (`legacy-doc-file-coordinates`) | req: D1_当前正文_UTF16LE, D1_当前正文_8BIT; forb: - | `{"kind":"file"}` | 50.57 ms / 50.80 ms | 8658640 / 10841056 | `E2E-SYNTHETIC` | `darwin/arm64` |
| `D2` | `D2` | `generators.ts:d2-body-table-headers` | `f6eb972dc556bf219a480a539d3178d3ead6c92a607aba6cfeaa57e8bb6dddb3` | Task4 `matrix --candidate doc-cfb-clx-pcd` + Task5 `package:dir` smoke | indexed (`legacy-doc-file-coordinates`) | indexed (`legacy-doc-file-coordinates`) | indexed (`legacy-doc-file-coordinates`) | req: D2_正文, D2_表格表头, D2_表格单元格甲, D2_表格单元格乙; forb: - | `{"kind":"file"}; {"kind":"file"}` | 1.15 ms / 0.73 ms | 8698592 / 10850820 | `E2E-SYNTHETIC` | `darwin/arm64` |
| `D3` | `D3` | `generators.ts:d3-fastsave` | `ca686e55ad1809e5df1367aaa94ef08ad5931d444f8cb00be7157e14be12a216` | Task4 `matrix --candidate doc-cfb-clx-pcd` + Task5 `package:dir` smoke | indexed (`legacy-doc-file-coordinates`) 或 skipped (`legacy-doc-fastsave-unsupported`) | indexed (`legacy-doc-file-coordinates`) | skipped (`legacy-doc-fastsave-unsupported`) | req: D3_当前正文; forb: D3_已删除正文_SENTINEL | `-` | 0.78 ms / 0.65 ms | 8759128 / 10868532 | `E2E-SYNTHETIC` | `darwin/arm64` |
| `D4-encrypted-doc` | `D4` | `generators.ts:d4-encrypted-doc` | `eab8d475459061814be44ea2ec7be6208cf04dac7690f7d0588bd6ff9dcab874` | Task4 `matrix --candidate doc-cfb-clx-pcd` + Task5 `package:dir` smoke | skipped (`encrypted`) | skipped (`encrypted`) | skipped (`encrypted`) | req: -; forb: D4_ENCRYPTED | `-` | 0.61 ms / 0.48 ms | 8803048 / 10873708 | `E2E-SYNTHETIC` | `darwin/arm64` |
| `D4-truncated-ole2-doc` | `D4` | `generators.ts:d4-truncated-ole2-doc` | `b081c7eb7b74e665b23bd249d331082c5aceeab7eba4049c2cc3c4170045894c` | Task4 `matrix --candidate doc-cfb-clx-pcd` + Task5 `package:dir` smoke | skipped (`corrupt-ole2`) | skipped (`corrupt-ole2`) | skipped (`corrupt-ole2`) | req: -; forb: - | `-` | 0.66 ms / 0.53 ms | 8839704 / 10877940 | `E2E-SYNTHETIC` | `darwin/arm64` |
| `X1` | `X1` | `generators.ts:x1-biff8` | `d3c9f2a670c6b03b173cdc944650a8451f27ffc8fb7d3f50777e2565ff4ba084` | Task4 `matrix --candidate xls-sheetjs-0-20-3` + Task5 `package:dir` smoke | indexed | indexed | indexed | req: 姓名, 数值, 公式缓存, X1_SST_CONTINUE_中文_完整; forb: - | `{"kind":"sheet","sheet":"中文表","rowStart":1,"rowEnd":3}; {"kind":"sheet","sheet":"跨段表","rowStart":1,"rowEnd":2}` | 100.15 ms / 2.09 ms | 10221136 / 10935848 | `E2E-SYNTHETIC` | `darwin/arm64` |
| `X2` | `X2` | `generators.ts:x2-biff5` | `87a744526695180166ff322f2f66c98f90de1fac7bf7e0594d091be7146ac385` | Task4 `matrix --candidate xls-sheetjs-0-20-3` + Task5 `package:dir` smoke | indexed 或 skipped (`legacy-xls-biff5-unsupported`) | indexed | indexed | req: 旧版中文, 项目, 值, 中文; forb: - | `{"kind":"sheet","sheet":"旧版中文","rowStart":1,"rowEnd":2}` | 1.17 ms / 0.59 ms | 10289840 / 10942704 | `E2E-SYNTHETIC` | `darwin/arm64` |
| `X3-encrypted-xls` | `X3` | `generators.ts:x3-encrypted-xls` | `c700240a8184bf61d938cbff4f816f69a0f4ad637c1bd9fedc2d53ee4fac0509` | Task4 `matrix --candidate xls-sheetjs-0-20-3` + Task5 `package:dir` smoke | skipped (`encrypted`) | skipped (`encrypted`) | skipped (`encrypted`) | req: -; forb: - | `-` | 0.69 ms / 0.36 ms | 10347280 / 10947992 | `E2E-SYNTHETIC` | `darwin/arm64` |
| `X3-oversized-or-malformed-record` | `X3` | `generators.ts:x3-oversized-or-malformed-record` | `4d0aef1e1491797f1692a87eb64c2dc8bd67158daca061161daeef22cd4197f0` | Task4 `matrix --candidate xls-sheetjs-0-20-3` + Task5 `package:dir` smoke | skipped (`legacy-xls-unsupported`) | skipped (`legacy-xls-unsupported`) | skipped (`legacy-xls-unsupported`) | req: -; forb: - | `-` | 0.51 ms / 0.33 ms | 10368000 / 10952144 | `E2E-SYNTHETIC` | `darwin/arm64` |
| `X3-text-limit` | `X3` | `generators.ts:x3-text-limit` | `c46962d517df0c43d057e392802b196531648e5cf35040934518922d8edf6357` | Task4 `matrix --candidate xls-sheetjs-0-20-3` + Task5 `package:dir` smoke | partial (`text-truncated`) | partial (`text-truncated`) | partial (`text-truncated`) | req: X3_TEXT_LIMIT_; forb: - | `{"kind":"sheet","sheet":"文本上限","rowStart":1,"rowEnd":1400}` | 194.56 ms / 138.24 ms | 21101720 / 22661076 | `E2E-SYNTHETIC` | `darwin/arm64` |
| `P1` | `P1` | `generators.ts:p1-current-slides` | `5f156b4b538ef41bb69c0d3bd68c45831ce44099af76c15c5a0a501004609119` | Task4 `matrix --candidate ppt-cfb-current-persist` + Task5 `package:dir` smoke | indexed | indexed | indexed | req: P1_第一页_中文, P1_第二页_当前文本; forb: - | `{"kind":"slide","slide":1}; {"kind":"slide","slide":2}` | 58.51 ms / 0.68 ms | 10189904 / 22693448 | `E2E-SYNTHETIC` | `darwin/arm64` |
| `P2` | `P2` | `generators.ts:p2-incremental-deleted-slide` | `bbfac82f333c7b2f0ca6c885db921cbee22a8e95d2000b76ee02f00948d2bd48` | Task4 `matrix --candidate ppt-cfb-current-persist` + Task5 `package:dir` smoke | indexed 或 skipped (`legacy-ppt-incremental-unsupported`) | indexed | skipped (`legacy-ppt-incremental-unsupported`) | req: P2_当前幻灯片; forb: P2_已删除幻灯片_SENTINEL | `-` | 0.89 ms / 0.57 ms | 10230136 / 22698860 | `E2E-SYNTHETIC` | `darwin/arm64` |
| `P3-encrypted-ppt` | `P3` | `generators.ts:p3-encrypted-ppt` | `1f90d25290692d9596607ef4134f233c00b3fb90074b2a21d7c77799044bee7d` | Task4 `matrix --candidate ppt-cfb-current-persist` + Task5 `package:dir` smoke | skipped (`encrypted`) | skipped (`encrypted`) | skipped (`encrypted`) | req: -; forb: P3_加密占位文本 | `-` | 0.64 ms / 0.44 ms | 10290352 / 22702960 | `E2E-SYNTHETIC` | `darwin/arm64` |
| `P3-corrupt-ole2-ppt` | `P3` | `generators.ts:p3-corrupt-ole2-ppt` | `4920f3216e6f1a8c564fd1831bd15f2f71c1819627c67c3993b8440cea432237` | Task4 `matrix --candidate ppt-cfb-current-persist` + Task5 `package:dir` smoke | skipped (`corrupt-ole2`) | skipped (`corrupt-ole2`) | skipped (`corrupt-ole2`) | req: -; forb: - | `-` | 0.41 ms / 0.39 ms | 10308104 / 22707060 | `E2E-SYNTHETIC` | `darwin/arm64` |
| `M1-rtf-as-doc` | `M1` | `generators.ts:m1-rtf` | `b6077da405917779b9b6ce13367f4c1cdc7d7c1f1092fdb74936433053b25cd9` | Task4 `matrix --candidate doc-cfb-clx-pcd` + Task5 `package:dir` smoke | skipped (`legacy-office-container-mismatch`) | skipped (`legacy-office-container-mismatch`) | skipped (`legacy-office-container-mismatch`) | req: -; forb: M1_RTF_SENTINEL | `-` | 0.41 ms / 0.63 ms | 8860248 / 10893976 | `E2E-SYNTHETIC` | `darwin/arm64` |
| `M1-html-as-doc` | `M1` | `generators.ts:m1-html` | `9862134179cbfd1804b54e584478b08466995e8124352c65c9b2c0dfd5e8db21` | Task4 `matrix --candidate doc-cfb-clx-pcd` + Task5 `package:dir` smoke | skipped (`legacy-office-container-mismatch`) | skipped (`legacy-office-container-mismatch`) | skipped (`legacy-office-container-mismatch`) | req: -; forb: M1_HTML_SENTINEL | `-` | 0.44 ms / 0.41 ms | 8885888 / 10899900 | `E2E-SYNTHETIC` | `darwin/arm64` |
| `M1-ooxml-as-doc` | `M1` | `generators.ts:m1-ooxml` | `32b6e0dd998dab2697346ac9dbd7878d76c403330cbf17ee4bc26f986928f7a4` | Task4 `matrix --candidate doc-cfb-clx-pcd` + Task5 `package:dir` smoke | skipped (`legacy-office-container-mismatch`) | skipped (`legacy-office-container-mismatch`) | skipped (`legacy-office-container-mismatch`) | req: -; forb: M1_OOXML_SENTINEL | `-` | 0.56 ms / 0.46 ms | 8902696 / 10911120 | `E2E-SYNTHETIC` | `darwin/arm64` |
| `M1-rtf-as-xls` | `M1` | `generators.ts:m1-rtf` | `b6077da405917779b9b6ce13367f4c1cdc7d7c1f1092fdb74936433053b25cd9` | Task4 `matrix --candidate xls-sheetjs-0-20-3` + Task5 `package:dir` smoke | skipped (`legacy-office-container-mismatch`) | skipped (`legacy-office-container-mismatch`) | skipped (`legacy-office-container-mismatch`) | req: -; forb: M1_RTF_SENTINEL | `-` | 0.91 ms / 1.47 ms | 20456744 / 22666536 | `E2E-SYNTHETIC` | `darwin/arm64` |
| `M1-html-as-xls` | `M1` | `generators.ts:m1-html` | `9862134179cbfd1804b54e584478b08466995e8124352c65c9b2c0dfd5e8db21` | Task4 `matrix --candidate xls-sheetjs-0-20-3` + Task5 `package:dir` smoke | skipped (`legacy-office-container-mismatch`) | skipped (`legacy-office-container-mismatch`) | skipped (`legacy-office-container-mismatch`) | req: -; forb: M1_HTML_SENTINEL | `-` | 0.49 ms / 0.45 ms | 20474992 / 22670840 | `E2E-SYNTHETIC` | `darwin/arm64` |
| `M1-ooxml-as-xls` | `M1` | `generators.ts:m1-ooxml` | `32b6e0dd998dab2697346ac9dbd7878d76c403330cbf17ee4bc26f986928f7a4` | Task4 `matrix --candidate xls-sheetjs-0-20-3` + Task5 `package:dir` smoke | skipped (`legacy-office-container-mismatch`) | skipped (`legacy-office-container-mismatch`) | skipped (`legacy-office-container-mismatch`) | req: -; forb: M1_OOXML_SENTINEL | `-` | 0.45 ms / 0.38 ms | 20579040 / 22687296 | `E2E-SYNTHETIC` | `darwin/arm64` |
| `R1-doc-oversized-record` | `R1` | `generators.ts:r1-doc-oversized-record` | `fc7e1f70ba126eef11f5452f3ac1afe7c7d8401bf56ff872d98bc88b189b8a25` | Task4 `matrix --candidate doc-cfb-clx-pcd` + Task5 `package:dir` smoke | skipped (`legacy-doc-unsupported`) | skipped (`legacy-doc-unsupported`) | skipped (`legacy-doc-unsupported`) | req: -; forb: - | `-` | 0.70 ms / 0.52 ms | 8946912 / 10915588 | `E2E-SYNTHETIC` | `darwin/arm64` |
| `R1-doc-ole2-sector-loop` | `R1` | `generators.ts:r1-doc-sector-loop` | `1104fdc0c67ba4836457de8179ea0e00c47562332462e767b50fd45cb934c735` | Task4 `matrix --candidate doc-cfb-clx-pcd` + Task5 `package:dir` smoke | skipped (`corrupt-ole2`) | skipped (`corrupt-ole2`) | skipped (`corrupt-ole2`) | req: -; forb: - | `-` | 0.56 ms / 0.41 ms | 8969472 / 10920596 | `E2E-SYNTHETIC` | `darwin/arm64` |
| `R1-doc-ole2-sector-overlap` | `R1` | `generators.ts:r1-doc-sector-overlap` | `d9fea4316ca79f022b2a7664c1c01e5aac29661110fd6bc691ff3f335e27aa8d` | Task4 `matrix --candidate doc-cfb-clx-pcd` + Task5 `package:dir` smoke | skipped (`corrupt-ole2`) | skipped (`corrupt-ole2`) | skipped (`corrupt-ole2`) | req: -; forb: - | `-` | 0.51 ms / 1.00 ms | 8992960 / 10924668 | `E2E-SYNTHETIC` | `darwin/arm64` |
| `R1-doc-word-6-or-95` | `R1` | `generators.ts:r1-word-6-or-95` | `128ea95453479f03c613ece518259811da090b021b095e87c51afd8776a1c433` | Task4 `matrix --candidate doc-cfb-clx-pcd` + Task5 `package:dir` smoke | skipped (`legacy-doc-version-unsupported`) | skipped (`legacy-doc-version-unsupported`) | skipped (`legacy-doc-version-unsupported`) | req: -; forb: - | `-` | 0.42 ms / 0.41 ms | 9009280 / 10928916 | `E2E-SYNTHETIC` | `darwin/arm64` |
| `R1-xls-oversized-record` | `R1` | `generators.ts:r1-xls-oversized-record` | `4d0aef1e1491797f1692a87eb64c2dc8bd67158daca061161daeef22cd4197f0` | Task4 `matrix --candidate xls-sheetjs-0-20-3` + Task5 `package:dir` smoke | skipped (`legacy-xls-unsupported`) | skipped (`legacy-xls-unsupported`) | skipped (`legacy-xls-unsupported`) | req: -; forb: - | `-` | 0.52 ms / 0.38 ms | 20491712 / 22674972 | `E2E-SYNTHETIC` | `darwin/arm64` |
| `R1-xls-ole2-sector-loop` | `R1` | `generators.ts:r1-xls-sector-loop` | `9ac88a9c4754ebf34a0a4fad0f6218f1da9b20bdba3d65d654702daeb527b46b` | Task4 `matrix --candidate xls-sheetjs-0-20-3` + Task5 `package:dir` smoke | skipped (`corrupt-ole2`) | skipped (`corrupt-ole2`) | skipped (`corrupt-ole2`) | req: -; forb: - | `-` | 0.79 ms / 0.44 ms | 20537456 / 22679072 | `E2E-SYNTHETIC` | `darwin/arm64` |
| `R1-xls-ole2-sector-overlap` | `R1` | `generators.ts:r1-xls-sector-overlap` | `8894fb944d29eea437c0f50ec48b97fd2c3ba733a129662e3b812f4a2122d7f9` | Task4 `matrix --candidate xls-sheetjs-0-20-3` + Task5 `package:dir` smoke | skipped (`corrupt-ole2`) | skipped (`corrupt-ole2`) | skipped (`corrupt-ole2`) | req: -; forb: - | `-` | 0.71 ms / 0.43 ms | 20555088 / 22683172 | `E2E-SYNTHETIC` | `darwin/arm64` |
| `R1-ppt-oversized-record` | `R1` | `generators.ts:r1-ppt-oversized-record` | `9a6db43b8b4298f29a5005a53e576062fb920166e2d5db1987673bc5b4a39b05` | Task4 `matrix --candidate ppt-cfb-current-persist` + Task5 `package:dir` smoke | skipped (`legacy-ppt-unsupported`) | skipped (`legacy-ppt-unsupported`) | skipped (`legacy-ppt-unsupported`) | req: -; forb: - | `-` | 1.03 ms / 0.44 ms | 9399312 / 22711172 | `E2E-SYNTHETIC` | `darwin/arm64` |
| `R1-ppt-ole2-sector-loop` | `R1` | `generators.ts:r1-ppt-sector-loop` | `1b1209b91fd1c77e3b618306c8dc6bc2bce1ea5156deef190069cbf348eb562a` | Task4 `matrix --candidate ppt-cfb-current-persist` + Task5 `package:dir` smoke | skipped (`corrupt-ole2`) | skipped (`corrupt-ole2`) | skipped (`corrupt-ole2`) | req: -; forb: - | `-` | 0.69 ms / 0.36 ms | 8670200 / 22715272 | `E2E-SYNTHETIC` | `darwin/arm64` |
| `R1-ppt-ole2-sector-overlap` | `R1` | `generators.ts:r1-ppt-sector-overlap` | `6d52e7bb57144c02fbf0e7d4f9cb2b36093f48e1b3d81a525b9d7b5c23745ccb` | Task4 `matrix --candidate ppt-cfb-current-persist` + Task5 `package:dir` smoke | skipped (`corrupt-ole2`) | skipped (`corrupt-ole2`) | skipped (`corrupt-ole2`) | req: -; forb: - | `-` | 0.81 ms / 0.37 ms | 8691072 / 22719372 | `E2E-SYNTHETIC` | `darwin/arm64` |

补充探针实证（Task 4 `task4-probes.log` / `compressed-mapping-probe.log`）：
- `.doc` 入库样本 `D1` 输出 `["D1_当前正文_UTF16LE", "D1_当前正文_8BIT"]`；另在 [doc-cfb-clx-pcd/compressed-mapping-probe.log](../../evidence/knowledge-m2-0/doc-cfb-clx-pcd/compressed-mapping-probe.log) 中以基于 `D1` 派生并改写单字节 `0x92` 的临时探针（`0x92 0x31 ...`）实证 MS-DOC 8 位压缩片段严格映射为 `’1_当前正文_8BIT`（`U+2019`），而非 GBK 猜测。
- `.doc` `D2` 返回真实正文/表格 `D2_正文`、`D2_表格表头`、`D2_表格单元格甲`、`D2_表格单元格乙`，且从 `PlcfHdd` 单独读取 `D2_页眉`、`D2_页脚`；其他真 Office 页眉页脚变体（首/奇偶页、文本框、链接 story）仍未实证（见 §F）。
- `.xls` `X1` 校验公式缓存 `C2=4`、`C3=6` 与 SST 跨 `CONTINUE` 字符串 `X1_SST_CONTINUE_中文_完整`；`X2` BIFF5 实证 codepage `936` 解码 `旧版中文`（`项目/值`、`中文/7`）；`X3-text-limit` 在达到 `10,485,758` 字节文本上限后返回 `partial: text-truncated`，保留 sheet 坐标且无静默丢文本（[xls-sheetjs-0-20-3/task4-probes.log](../../evidence/knowledge-m2-0/xls-sheetjs-0-20-3/task4-probes.log)）。

其余 5 个对比目标（含 3 个独立 `parser:none` 目标）Task 4 矩阵结果同样全部 `PASS`：
- `doc-word-extractor` 12/12 `PASS`（[matrix.json](../../evidence/knowledge-m2-0/doc-word-extractor/matrix.json)）
- `doc-fail-closed` 12/12 `PASS`（[matrix.json](../../evidence/knowledge-m2-0/doc-fail-closed/matrix.json)）
- `xls-cfb-biff` 11/11 `PASS`（[matrix.json](../../evidence/knowledge-m2-0/xls-cfb-biff/matrix.json)）
- `xls-fail-closed` 11/11 `PASS`（[matrix.json](../../evidence/knowledge-m2-0/xls-fail-closed/matrix.json)）
- `ppt-fail-closed` 7/7 `PASS`（[matrix.json](../../evidence/knowledge-m2-0/ppt-fail-closed/matrix.json)）

### D.3 Worker 默认资源上限与缩短测试缝实证（Task 4 `run.mjs resources --test-seam`）

全部 8 个目标在移除 `ELECTRON_RUN_AS_NODE` / `VITEST` 后均校验真实默认配置 `timeoutMs === 60000`、`maxOldGenerationSizeMb === 256`；随后仅在测试 Worker 期间局部设置 `VITEST=1`（dispose 后恢复），以 `timeoutMs=100` / `debugBusyLoopMs=500` 触发池超时 `extract-timeout`、销毁原 Worker（`activeWorkerCount() === 0`）、重建替代 Worker 处理后续请求，并保持主进程存活：

| 目标 ID | 默认常量校验 | `poolResult` / 超时参数 | `workerTerminated` / `replacementWorkerCreated` | `observedHeapBytes` | 证据 |
| --- | --- | --- | --- | --- | --- |
| `doc-cfb-clx-pcd` | `60000 ms` / `256 MB` | `extract-timeout` (`100 ms` / `500 ms`) | `true` / `true` | `8467216` | [resources.json](../../evidence/knowledge-m2-0/doc-cfb-clx-pcd/resources.json) |
| `xls-sheetjs-0-20-3` | `60000 ms` / `256 MB` | `extract-timeout` (`100 ms` / `500 ms`) | `true` / `true` | `8466400` | [resources.json](../../evidence/knowledge-m2-0/xls-sheetjs-0-20-3/resources.json) |
| `ppt-cfb-current-persist` | `60000 ms` / `256 MB` | `extract-timeout` (`100 ms` / `500 ms`) | `true` / `true` | `8360552` | [resources.json](../../evidence/knowledge-m2-0/ppt-cfb-current-persist/resources.json) |
| `doc-word-extractor` | `60000 ms` / `256 MB` | `extract-timeout` (`100 ms` / `500 ms`) | `true` / `true` | `8366280` | [resources.json](../../evidence/knowledge-m2-0/doc-word-extractor/resources.json) |
| `doc-fail-closed` | `60000 ms` / `256 MB` | `extract-timeout` (`100 ms` / `500 ms`) | `true` / `true` | `8363544` | [resources.json](../../evidence/knowledge-m2-0/doc-fail-closed/resources.json) |
| `xls-cfb-biff` | `60000 ms` / `256 MB` | `extract-timeout` (`100 ms` / `500 ms`) | `true` / `true` | `8461568` | [resources.json](../../evidence/knowledge-m2-0/xls-cfb-biff/resources.json) |
| `xls-fail-closed` | `60000 ms` / `256 MB` | `extract-timeout` (`100 ms` / `500 ms`) | `true` / `true` | `8364024` | [resources.json](../../evidence/knowledge-m2-0/xls-fail-closed/resources.json) |
| `ppt-fail-closed` | `60000 ms` / `256 MB` | `extract-timeout` (`100 ms` / `500 ms`) | `true` / `true` | `8363184` | [resources.json](../../evidence/knowledge-m2-0/ppt-fail-closed/resources.json) |

---

## E. 未支持流、Fail-Closed 边界与最小 `statusReason` 集合

M2 实施必须原样实现并在 [`knowledge-extractors.spec.ts`](../../../dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-extractors.spec.ts)（及 `tsconfig.tests.json` 覆盖的后续 M2 同级提取器/Worker 回归测试）中钉住以下机器常量（绝不将任意未捕获异常降级为有效正文）：

| `statusReason` 机器常量 | 文档 `status` | 触发边界与用户可见语义 |
| --- | --- | --- |
| `legacy-doc-file-coordinates` | `indexed` | `.doc` 成功按文件级坐标 `{ kind: 'file' }` 提取，状态显式披露文件级定位 |
| `legacy-doc-headers-footers-unsupported` | `partial` | 当 `.doc` 路径未提取页眉页脚时（或超出基础 `PlcfHdd` 支撑边界），必须以 `partial` 标明页眉页脚未完整覆盖 |
| `legacy-doc-fastsave-unsupported` | `skipped`（`sections: []`） | `.doc` 检测到 `FibBase.fComplex = 1` 时（按本门禁无真样本收窄边界）保守跳过，绝不复活历史字节 |
| `legacy-doc-version-unsupported` | `skipped`（`sections: []`） | `.doc` `nFib < 0x00c1`（Word 6 / Word 95 及更早版本）明确跳过 |
| `legacy-doc-unsupported` | `skipped`（`sections: []`） | `.doc` 缺少表流、`fcClx/lcbClx` 越界或畸形 Clx/Pcd 记录（分配前验长） |
| `legacy-xls-biff5-unsupported` | `skipped`（`sections: []`） | `.xls` BIFF5 遇无法验证的 codepage 或不受支持记录时明确跳过，绝不以 GBK 猜译 |
| `legacy-xls-unsupported` | `skipped`（`sections: []`） | `.xls` BIFF 记录越界/畸形、不支持的 BIFF 版本或超过记录上限（分配前验长） |
| `legacy-ppt-incremental-unsupported` | `skipped`（`sections: []`） | `.ppt` `UserEditAtom.offsetLastEdit !== 0` 增量保存链（按本门禁无真样本收窄边界），或当前 persist directory / 对象引用缺失/不一致，绝不扫描历史原子降级 |
| `legacy-ppt-unsupported` | `skipped`（`sections: []`） | `.ppt` 缺少 `PowerPoint Document` / `Current User`、记录头超长/超预算或结构不受支持 |
| `legacy-office-container-mismatch` | `skipped`（`sections: []`） | 文件魔数非 CFB/OLE2（如 RTF、HTML、OOXML ZIP 伪装 `.doc`/`.xls`/`.ppt`）或缺少对应内部主文档流（`WordDocument` / `Workbook` / `Book`），严禁按扩展名 fallback |
| `encrypted` | `skipped`（`sections: []`） | `.doc` FIB 加密位、`.xls` BIFF `FILEPASS`（`0x002f`）、`.ppt` `CurrentUserAtom` 加密标记（`0xf3d1c4df`）或 `EncryptedSummary` 流 |
| `corrupt-ole2` | `skipped`（`sections: []`） | 截断 OLE2 头、非法扇区位移、FAT/DIFAT/directory/miniFAT 越界、环链、扇区重叠、短链或截断 FIB/CurrentUser 记录 |
| `text-truncated` | `partial` | 提取文本或切片触及单文档 `10 MB`（`MAX_DOC_TEXT_BYTES`）或 `500` 片上限时显式截断，保留已提取坐标，绝不静默丢文本 |

此外，Worker 池层面保持现有 `extract-timeout`（60 秒超时后终止并替换 Worker）与 `worker-crashed` 分型，不与普通文档结果混用。

---

## F. 风险、未验证项与 M2 实施前置义务

1. **`E2E-REAL`（`BLOCKED`）**：当前环境没有隔离 Office VM 与正版 Office 产品，全部 30 个测试样本均为 `E2E-SYNTHETIC`。对应能力已收窄（`.doc` FastSave 与 `.ppt` 增量保存统一 fail-closed）。真实中文 `.doc`/`.xls`/`.ppt`（含真 Office 多版本、真加密文档、真多态页眉页脚与文本框）列为规格 §11.2 真机验收必测项，不伪称已获无头实证。
2. **`PACKAGED-PENDING`（跨平台与其它架构）**：本轮打包 Worker 冒烟与体积增量对比仅在 **`darwin/arm64`** 实测；`win32/x64`、`darwin/x64`、`darwin/universal`、`linux/x64`、`linux/arm64` 均标记 `PACKAGED-PENDING`，须在对应打包机与 M2 真机验收中补齐。
3. **M2 生产实现源码与边界审计义务**：
   - 临时 spike 代码（`legacy-office-spike.ts`）已按约束清理；M2 正式实现自研 `.doc` Clx/Pcd 与 `.ppt` current-persist 读取器前，必须逐行审计所有偏移/长度计算防溢出与预分配校验（包含 `cPersist >= 1` 多条目、递归深度上限、`.doc` 校验链顺序必须先检查 `fib.fastSave`（`FibBase.fComplex = 1`）再调用 `parseClx`（紧随 `encrypted` 与 `nFib` 之后，确保受损 `Clx` 的 FastSave 文档稳定返回 `legacy-doc-fastsave-unsupported` 而非 `legacy-doc-unsupported`）、Word 字段码 `\x13...\x14...\x15` 过滤、全格式——显式含 `.ppt` 在内——统一 `maxDocTextBytes` 截断及 `PlcfHdd` 页眉页脚边界与 `partial: legacy-doc-headers-footers-unsupported` 触发逻辑）。
   - `.xls` 正式适配器必须保留有界 OLE2 + BIFF 记录长度 + `FILEPASS` 预检，避免将未经边界校验的畸形流直接传入 `XLSX.read`。
4. **SheetJS Advisory 合入前重查（裁决 B）**：M2 正式往 `dsh-plugin-huaanwork/package.json` 写入 `xlsx@https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz` 前，必须重新查询精确版本 Advisory 与官网通告；若届时出现影响 `0.20.3` 实际读路径且无修复/缓解的新高危漏洞，本选型结论自动失效并须重新评审。
5. **仓库既有基线 Advisory（非 M2-0 引入）**：基线 721 包存在 43 条既有 npm bulk advisory 记录（24 High），属于仓库存量风险，未在本门禁中豁免，需另案跟踪升级治理。
6. **Task 6 Step 3 全仓门禁已通过并回填**：在主工作树（`darwin/arm64`）无并发 AA 门禁顺序运行 `node --test dsh-plugin-huaanwork/scripts/legacy-office-spike/self-test.spec.mjs`（`41/41 pass`、`SELF_TEST_EXIT=0`）、`env -u ELECTRON_RUN_AS_NODE corepack yarn check`（`YARN_CHECK_EXIT=0`）与 `git diff --check`（`GIT_DIFF_CHECK_EXIT=0`），完整日志见 [task6-check.log](../../evidence/knowledge-m2-0/task6-check.log)。

---

## G. 规格回填摘要与 diff

独立评审（`m2-0-report-reviewer` / `af04c986-3abc-4ee5-a604-fc9efb1da7c6`）于 2026-11-29 给出 **`GO`（0B / 0I / 0M）** 后，Task 6 Step 2 已完成两份规格文档回填（具体行变动以提交时 `git diff` 核验为准）：

- [`../specs/2026-11-24-knowledge-base-design.md`](../specs/2026-11-24-knowledge-base-design.md)：
  - 文件头（日期/状态行）：日期更新为 `2026-11-29`，明确 **`M2-0` 已完成并锁定选型与 fail-closed 边界**，解除 M2 实施计划撰写前置阻塞，同时列出 §6.2 / §12 的源码审计、`xlsx@0.20.3` Advisory 重查、真机 `E2E-REAL` 与跨平台 `PACKAGED-PENDING` 约束。
  - §6.2（表格与依赖说明段）：将 `旧版 Office` 一行拆分为 `旧版 Word`（`.doc`、`doc-cfb-clx-pcd`）、`旧版 Excel`（`.xls`、`xls-sheetjs-0-20-3`）、`旧版 PowerPoint`（`.ppt`、`ppt-cfb-current-persist`）三行，回填精确依赖/版本/渠道、4 个 `Apache-2.0` 包、`darwin/arm64` 实测打包体积增量（`addedFiles = 43`、`addedBytes = 8,436,837` B、`removedFiles = 0`、`netBytes = +8,530,156` B、零新增原生二进制）与其他平台 `PACKAGED-PENDING`、FastSave / PPT 增量保存 fail-closed 收窄、全量 locked `statusReason`、溯源坐标与 M2 三项前置义务（含先检 `fib.fastSave` 再调 `parseClx` 与 `xlsx@0.20.3` 合入前重查）。
  - §11.1(3)：接入入库无头 30 样本清单 [`manifest.json`](../../../dsh-plugin-huaanwork/tests/fixtures/knowledge/legacy-office/manifest.json) 与 [`generators.ts`](../../../dsh-plugin-huaanwork/tests/fixtures/knowledge/legacy-office/generators.ts)，明确 `office-produced/` 真 Office 样本未入库（`E2E-REAL: BLOCKED`）并归入 §11.2 真机验收。
  - §12 里程碑表：将 `M2-0` 标为 **`DONE`（2026-11-29）**，将 `M2` 验收栏对齐为“按 `M2-0` 锁定结果实现的 `.doc`/`.xls`/`.ppt` 提取器、源码审计与 `xlsx@0.20.3` Advisory 重查、`PACKAGED-PENDING` 跨平台实证与 §11.2 视觉/真 Office `E2E-REAL`”。
- [`../specs/2026-11-24-knowledge-base-design-review.md`](../specs/2026-11-24-knowledge-base-design-review.md)：
  - 保留 §§1–17 全部历史正文与行文零修改，在文末新增 `## 18. M2-0 闭环（2026-11-29）`（§18.1–§18.4），固化三格式锁定方案与合规/打包摘要、诚实披露 `E2E-REAL: BLOCKED` / `PACKAGED-PENDING` / 生产零污染边界、列明 M2 代码审计与 Advisory 重查前置义务，并登记独立评审 `GO` 签字与 **`M2-0` `DONE` / M2 `UNBLOCKED FOR WRITING-PLANS`** 最新准入结论。
