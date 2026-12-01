# 知识库 M2-1（`feat/knowledge-base-m2-1-legacy-office-extractors`）Code Review

- **日期：** 2026-12-01
- **审阅目标：** 分支 `feat/knowledge-base-m2-1-legacy-office-extractors`
  - 共同基线（`master` / merge-base）：`0aa38d88b5b4da70e54a347ea917ad5186113b69`
  - 初审 `HEAD`：`bb0eeb7d4eb84efd80247542e344d29d630d35ed`
  - 闭环复核 `HEAD`：`88ed75b08f5edde0e3d56705762f710f499ea4c6`（代码、测试与 [boundary-audit.md](../../evidence/knowledge-m2-1/boundary-audit.md)）
  - 初审范围：20 个提交、24 个变更文件，`17015 insertions(+), 2 deletions(-)`（闭环提交另增补 8 个文件 `857 insertions(+), 280 deletions(-)`）
  - 上游子模块 `deepseek-harness/`：未修改，固定于 `1600d8a1e140dcde43a1a0941940a0480712c011`（`dsh-v0.2.1-alpha.2-981-g1600d8a1e1`）
- **对照依据：**
  - 设计规格：[2026-11-24-knowledge-base-design.md](../specs/2026-11-24-knowledge-base-design.md)（v2.5 §§2.3、6.2、6.4、11.1、11.2、12）
  - 实施计划：[2026-11-30-knowledge-base-m2-1-legacy-office-extractors.md](./2026-11-30-knowledge-base-m2-1-legacy-office-extractors.md)（Global Constraints、Task 0–6）
  - 计划评审：[2026-11-30-knowledge-base-m2-1-plan-review.md](./2026-11-30-knowledge-base-m2-1-plan-review.md)（Owner 裁定 §8.5 / §10）
  - M2-0 报告：[2026-11-25-knowledge-base-m2-0-legacy-office-report.md](./2026-11-25-knowledge-base-m2-0-legacy-office-report.md)（§E、§F）
- **评审方式：** 在初审 `HEAD` `bb0eeb7d4e` 上执行只读逐行源码审查与对抗性探针（见 §§一–五）；随后对两轮修复开展代码复核、定向回归、产物/许可证核查，并于 `88ed75b08f` 上刷新全仓无头门禁（见 §六）。
- **范围外 / 诚实保留的非合入阻断门禁：**
  - `E2E-REAL`（规格 §11.2 真实 Microsoft Office VM 多版本/真加密/复杂页眉页脚与文本框实测）仍为 `BLOCKED`；
  - 跨平台打包体积增量对比与 `packaged-runtime-smoke` 实测（含 `darwin/arm64` 及 `win32/x64`、`darwin/x64`、`darwin/universal`、`linux/x64`、`linux/arm64`）按 Owner 裁定（计划评审 §8.5 / §10.3）统一保留为 `PACKAGED-PENDING`；
  - 前端 `KnowledgeBaseView.tsx` 保持零改动，13 个锁定 `statusReason` 的中文可读文案留待 M2-2 Task 6 统一接入 `docReasonLabel`；
  - 仓库既有基线 43 条 npm bulk advisory（721 对基线中 24 High / 16 Moderate / 3 Low）属存量治理项，M2-1 引入 0 新增、0 升级。
- **当前判定（2026-12-01 复核更新）：** **Ready to merge: Yes（`I-1`–`I-3`、`M-1`–`M-5` 及二轮复核发现 `F-1`–`F-4` 已全部闭环，全仓门禁通过；原初审判定为 With fixes，闭环复核见 §六）。**
- **当前判定（DeepSeek 二轮独立复核，2026-12-01）：** **Ready to merge: Yes（`DS-I-1` 与全部 Minor 已于 `40d07b9b62` 闭环，全仓 check 5410/15 EXIT:0；闭环见 §7.7）。**

严重度口径：

- **Critical：** 安全边界 fail-open、数据丢失、核心功能不可用、违反子模块/路由契约或严重并发破坏。
- **Important：** 明确的正确性、鲁棒性、性能 DoS/OOM 或审计边界缺口，合并前应修复。
- **Minor：** 兼容细节、代码去重或边角对齐问题，不阻塞修完 Important 后的合入。

---

## 一、落档校准与证据边界

### 1.1 本轮现场实跑验证与退出码

本地 macOS（darwin arm64），均在 `HEAD` `bb0eeb7d4eb84efd80247542e344d29d630d35ed` 现场执行并观察结果：

| 检查项 | 命令 / 对象 | 实测结果 | 退出码 |
| :--- | :--- | :--- | :--- |
| 定向 Vitest | `corepack yarn workspace dsh-plugin-huaanwork test tests/huaanwork-host/knowledge-legacy-office.spec.ts tests/huaanwork-host/knowledge-extractors.spec.ts tests/huaanwork-host/knowledge-sync-engine.spec.ts` | 3 文件、153 用例全通过（114 + 21 + 18） | 0 |
| TypeScript 检查 | `corepack yarn workspace dsh-plugin-huaanwork typecheck` | 6 个 `tsconfig*.json` 工程（含 `tsconfig.tests.knowledge.json`）全通过 | 0 |
| 空白/冲突检查 | `git diff --check` | 无尾随空白或冲突标记 | 0 |
| 许可证校验 | `corepack yarn workspace dsh-plugin-huaanwork verify:licenses` | `705 packages checked (10 bundled); 2 use notice-required licenses (LGPL-3.0-or-later)` | 0 |
| Notices 实生成比对 | `node dsh-plugin-huaanwork/scripts/verify-licenses.mjs --notices /tmp/m2-1-notices-check.md && diff -u dsh-plugin-huaanwork/THIRD_PARTY_NOTICES.md /tmp/m2-1-notices-check.md` | 与已提交 `THIRD_PARTY_NOTICES.md` 零差异 | 0 |
| 零 native 二进制扫描 | `find dsh-plugin-huaanwork/node_modules/{adler-32,cfb,crc-32,xlsx} -type f \( -name '*.node' -o -name '*.dll' -o -name '*.dylib' -o -name '*.so*' -o -name 'binding.gyp' -o -path '*/prebuilds/*' \)` | 0 文件命中 | 0 |
| 构建产物惰性加载与入口顺序 | 检查 `dsh-plugin-huaanwork/lib/huaanwork-host/knowledge/extraction-worker.js` | `disableAsarArchiveView(import.meta.url)` 位于 Worker 入口首条执行语句（L2896）；`loadXlsx()` 仅在 BIFF 预检通过后调用（L1632–L1638、L1871） | — |
| 打包冒烟常量核对 | 重算 `packaged-runtime-smoke.ts` 中 `LEGACY_SMOKE_DOC_BASE64` / `LEGACY_SMOKE_XLS_BASE64` | DOC: `9728` B (`9e66bcccf01c888f15db974101860b8896547b72481a6f518bd989b5d4221e6f`)；XLS: `5632` B (`d3c9f2a670c6b03b173cdc944650a8451f27ffc8fb7d3f50777e2565ff4ba084`)，与计划逐字一致 | — |
| 完整闭包 Advisory 核对 | 校验 [advisory-recheck-closure.json](../../evidence/knowledge-m2-1/advisory-recheck-closure.json) | SHA-256 `b525dc9f...` 匹配；`pairs: 725` / `names: 699`（基线 721 / 695）；`httpStatus: 200`；正向对照 `lodash@4.17.20` 返回 4 条；`introduced: 0` / `upgraded: 0` / `ok: true` | — |
| 逐行审计锚点核对 | 对照 [boundary-audit.md](../../evidence/knowledge-m2-1/boundary-audit.md) 检查源码行号 | 全部主要锚点与当前 `HEAD` 行号一致 | — |

### 1.2 未重跑腿与既有全仓证据边界

- **本轮只读评审未重新执行完整 `env -u ELECTRON_RUN_AS_NODE corepack yarn check`**。仓内已落盘 [final-check-postfix.log](../../evidence/knowledge-m2-1/final-check-postfix.log)，其记录运行在 `805c28c952`（初审快照；闭环复核后该日志已刷新至 `88ed75b08f`，见 §6.3；到 `HEAD` `bb0eeb7d4e` 仅修改该日志文件本身），显示 `EXIT:0`（`dsh-plugin-huaanwork` Vitest 355 files / 5390 passed / 15 skipped，及 `build`、`typecheck`、`verify:closure`、`verify:bundled`、`verify:cli`、`verify:loader`、`verify:profile`、`verify:host`、`verify:expert-team`、`verify:aa`、`verify:licenses`、`verify:operations` 全通过）。
- **修完本轮 Important 项后，必须在最新提交上重新运行一次完整 `env -u ELECTRON_RUN_AS_NODE corepack yarn check`**，不可继续沿用修复前的日志。
- `E2E-REAL`（§11.2）与全部平台打包实测（`PACKAGED-PENDING`）仍未执行，本文档不将其记为通过。

### 1.3 落档边界

本次审查仅新增本评审文档 [2026-12-01-knowledge-base-m2-1-code-review.md](./2026-12-01-knowledge-base-m2-1-code-review.md)，未修改任何源码、测试或证据文件，也未创建提交。

---

## 二、已经对齐的部分

1. **锁定依赖、许可证与 Advisory 门禁严格闭环**：
   - [package.json](../../../dsh-plugin-huaanwork/package.json#L403-L422) 与 [yarn.lock](../../../yarn.lock#L9795-L9803) 精确锁定 `cfb@https://registry.npmjs.org/cfb/-/cfb-1.2.2.tgz`（带动 `adler-32@1.3.1`、`crc-32@1.2.2`）与 `xlsx@https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz`，无浮动标签与 `0.18.5`。
   - [THIRD_PARTY_NOTICES.md](../../../dsh-plugin-huaanwork/THIRD_PARTY_NOTICES.md#L429-L704) 精确新增 4 条 `Apache-2.0` 记录且与 `verify-licenses.mjs --notices` 输出完全一致；四包内零 native 二进制文件。
   - [advisory-recheck.md](../../evidence/knowledge-m2-1/advisory-recheck.md)、[advisory-recheck.json](../../evidence/knowledge-m2-1/advisory-recheck.json) 与 [advisory-recheck-closure.json](../../evidence/knowledge-m2-1/advisory-recheck-closure.json) 完整履行 M2-0 裁决 A/B（包含 `dsh-community-market` 与 `dshmarket`，43 条基线记录零新增、零升级）。
2. **仓库硬红线与 Node type-stripping 约束守住**：
   - `deepseek-harness/` 子模块零改动（`1600d8a1e1`），`packages/huaanwork-policy/`、`src/client-huaanwork/` 与 108 条路由表零修改。
   - 新增提取器模块严格遵守 Node native type-stripping 规则（无 `enum`、无构造器参数属性、无 `namespace`，纯类型用 `import type`，相对导入保留 `.ts`），`exactOptionalPropertyTypes` 下成功 `.xls`/`.ppt` 不写入 `statusReason`。
   - [extraction-worker.ts](../../../dsh-plugin-huaanwork/src/huaanwork-host/knowledge/extraction-worker.ts#L33) 首条语句保持 `disableAsarArchiveView(import.meta.url)`，pool 默认 `60_000 ms` / `256 MB` 不变；[packaged-runtime-smoke.ts](../../../dsh-plugin-huaanwork/src/packaged-runtime-smoke.ts#L138-L516) 自包含无 `tests/` 导入或临时环境变量钩子，且 `disposeMs < 1_000` 退场预算口径未被加载耗时污染。
3. **Global Constraints 8 项必改项与实测发现修复到位**：
   - **OLE2 容器预检（FIX-1 / FIX-2）**：[ole2-preflight.ts](../../../dsh-plugin-huaanwork/src/huaanwork-host/knowledge/extractors/ole2-preflight.ts#L65-L232) 统一 `(sector + 1) * sectorSize` 偏移公式与严格 `sector >= maxSectors` 检查，修复 v4 4096B 扇区与差一越界；设置 `MAX_FAT_ENTRIES = 500_000` 硬上限、要求 `fatSectorIds.length === numFatSectors`、完整检查 DIFAT/FAT/Directory/MiniStream/miniFAT 环链与跨流重叠；`findCfbEntry`（`:241-257`，提交 `c4a78eda1c`）剥离实际根路径 `FullPaths[0]`，修复非 `"Root Entry"` 根名（如真实 `.ppt` 的 `"R"`）。
   - **`.doc` 校验链顺序与字符映射（FIX-3 / FIX-4 / FIX-5 / FIX-8）**：[legacy-doc.ts](../../../dsh-plugin-huaanwork/src/huaanwork-host/knowledge/extractors/legacy-doc.ts#L328-L455) 先查 `EncryptionInfo`/`EncryptedPackage`，再以 `32` 字节基础头分流 `0xA5DB`/`0xA5DC`/未知 `wIdent`，Word 97+ 按 `encrypted → nFib → FastSave` 顺序并在 `0x01AA` 与 `parseClx` 之前判定；32 项 `MS_DOC_8BIT_HIGH` 写全，CP 切片后执行嵌套字段码状态机，并经 `e3c6c7436c` 修正 `PlcfHdd` 末位未定义 CP。
   - **`.xls` 预检与选流一致（FIX-6 / FIX-8）**：[legacy-xls.ts](../../../dsh-plugin-huaanwork/src/huaanwork-host/knowledge/extractors/legacy-xls.ts#L109-L203) 经 `b9058074ca` 修正 `Workbook` 优先查找以匹配 SheetJS `xlsx.js:20399` 顺序，消除双流容器预检绕过；`MAX_BIFF_RECORDS = 500_000` 超限显式 fail-closed；BIFF5 仅放行实证锁定的 codepage `936`；SheetJS 仅在预检后惰性 `require('xlsx')` 且全阶段异常独立收敛为 `legacy-xls-unsupported`。
   - **`.ppt` current-persist 与占位符提取（FIX-7 / FIX-8）**：[legacy-ppt.ts](../../../dsh-plugin-huaanwork/src/huaanwork-host/knowledge/extractors/legacy-ppt.ts#L181-L483) 先查 `EncryptedSummary`/`EncryptionInfo`/`EncryptedPackage`、合法 OLE2 缺流报 `legacy-ppt-unsupported`、offset 0 有界记录头扫描覆盖 persist 子树外畸形记录、`offsetLastEdit !== 0` fail-closed、`encryptSessionPersistIdRef` 校验、动态 `docPersistIdRef`、`cPersist >= 1` 多连续条目、`SlideListWithText(recInstance === 0)` 占位符与 `Slide(0x03EE)` 合并去重。
4. **§6.4 重绑配置指纹分支精确落地**：
   - [types.ts](../../../dsh-plugin-huaanwork/src/huaanwork-host/knowledge/types.ts#L21) 升级 `EXTRACTOR_PIPELINE_VERSION = 'm2-v1'`；[sync-engine.ts](../../../dsh-plugin-huaanwork/src/huaanwork-host/knowledge/sync-engine.ts#L916-L923) 仅在 `opts.trigger === 'rebind'` 时把元数据未变但 `extractConfigHash` 漂移的行纳入 `upserts`，配合 [storage-db.ts](../../../dsh-plugin-huaanwork/src/huaanwork-host/knowledge/storage-db.ts#L715-L724) 保留 `doc_id` 完整重提；普通/启动/周期/手动对账保持 `size + mtimeMs` 门闩不变。
5. **矩阵与回归测试**：
   - [knowledge-legacy-office.spec.ts](../../../dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-legacy-office.spec.ts)（114 用例）、[knowledge-extractors.spec.ts](../../../dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-extractors.spec.ts)（21 用例）与 [knowledge-sync-engine.spec.ts](../../../dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-sync-engine.spec.ts)（18 用例）覆盖 30 样本矩阵（直调 + 真实 `ExtractionPool` Worker）、全部 13 个 `LEGACY_OFFICE_STATUS_REASONS`、及普通同步不动 vs 重绑配置漂移重提回归。

---

## 三、问题清单

### Critical（必须修复）

无。

### Important（合并前修复）

#### I-1【性能 DoS + 正确性】`.xls` 按 `!ref`（`DIMENSIONS`）稠密遍历导致小文件 60s Worker 超时、空行膨胀与误报 `text-truncated` 丢表

- **位置：**
  - [`buildRowLine`](../../../dsh-plugin-huaanwork/src/huaanwork-host/knowledge/extractors/legacy-xls.ts#L206-L215)
  - [`readWorkbookText`](../../../dsh-plugin-huaanwork/src/huaanwork-host/knowledge/extractors/legacy-xls.ts#L241-L296)
- **问题分析：**
  `readWorkbookText` 对每张工作表读取 `worksheet['!ref']`，再用 `decode_range(ref)` 执行双层稠密循环 `for (row = range.s.r..range.e.r)` × `for (column = range.s.c..range.e.c)`，逐格拼接 `encode_cell({ r, c })`。而 SheetJS `0.20.3` 会原样信任 BIFF8 `DIMENSIONS` 记录作为 `ws['!ref']`，即便该表实际只有寥寥数个有效单元格：
  1. **合法 BIFF8 稀疏表退化与膨胀：** 在 5,632 字节的 `x1-biff8` 夹具（实际仅 9 个单元格）中，仅修改 Sheet 1 的 `DIMENSIONS` 记录（偏移 `706`）为 BIFF8 合法上限 `65536 × 256`，现场实测单表耗时 **4,815.2 ms**；`section[0]` 被 197 行纯 `\t` 空行膨胀至 **51,233 字节**，`headerRow` 带 253 个尾随 `\t`（279 字节）。数张正常带有格式尾行/整列格式设置（`rwMac = 65536, colMac = 256`）的真 Excel 表即可直接击穿单文件 60 秒超时（`extract-timeout`）。
  2. **超大 `!ref` 绕过 `maxDocTextBytes` 触发 60s CPU DoS：** 将同一 5,632 字节样本的 `DIMENSIONS` 改为 `1,000,000 × 16,384`，文件通过全部 OLE2 与 BIFF 预检，`XLSX.read` 产出 `!ref = "A1:XFD1000000"`。循环每积累 `XLSX_SECTION_ROWS = 200` 个全空行（`200 × 16,383` 个 `\t` ≈ `3.28 MB < 10 MB`），进入 `flush()` 时因 `if (text.trim() === '') return`（`:262`）直接返回且**不累加 `usedBytes`**，导致 `usedBytes + sectionBytes > budget` 永不生效，稠密循环空转约 **164 亿次**直至 Worker 被 60 秒强杀。
  3. **空行制表符耗尽预算并静默丢失后续工作表：** 将同一 5,632 字节样本的 `DIMENSIONS` 改为 `5000 × 256` 并以 `maxDocTextBytes = 25_000` 实测，Sheet 1 第 4..100 行全空的 255 个 `\t` 触发 `:281` `usedBytes + sectionBytes > budget`，返回 `status: 'partial', statusReason: 'text-truncated'`，**直接丢弃第二张有效工作表 `跨段表`**（`has sheet2: false`）。
- **修复建议：**
  放弃按 `decode_range(ws['!ref'])` 稠密枚举所有 `(r, c)`。改为遍历 `Object.keys(worksheet)`（跳过 `!` 开头元数据键），通过 `xlsx.utils.decode_cell(addr)` 仅收集真实存在且 `cell?.v !== undefined && cell?.v !== null` 的单元格并按行号升序归组；忽略全空行，行内按该行实际存在的最小至最大非空列（或全表真实非空列边界）拼接并裁掉尾随空白列，再按非空行组块（每组最多 `XLSX_SECTION_ROWS = 200` 行，保持 1 基 `rowStart`/`rowEnd` 与 `headerRow`）并在达到 `maxDocTextBytes` 时早停截断。复杂度降为 `O(实际非空单元格数 log 实际非空单元格数)`，同时需注意处理工作表首个真实非空行不是第 1 行时的 `headerRow` 语义与 `X1`/`X2`/`X3-text-limit` 既有坐标一致，并补齐大 `DIMENSIONS` 稀疏表对抗性回归用例。

#### I-2【内存安全 + M2-0 §F.3】`.doc` Piece 复用与 `.ppt` `SlidePersistAtom` 复用缺乏总量/重复引用上限，可在预算截断前打崩 256 MB Worker

- **位置：**
  - `.doc`：[`parseDocPieces`](../../../dsh-plugin-huaanwork/src/huaanwork-host/knowledge/extractors/legacy-doc.ts#L174-L251)、[`extractLegacyDocDocument`](../../../dsh-plugin-huaanwork/src/huaanwork-host/knowledge/extractors/legacy-doc.ts#L383-L388)
  - `.ppt`：[`readCurrentPersistSlides`](../../../dsh-plugin-huaanwork/src/huaanwork-host/knowledge/extractors/legacy-ppt.ts#L388-L416)、[`extractLegacyPptDocument`](../../../dsh-plugin-huaanwork/src/huaanwork-host/knowledge/extractors/legacy-ppt.ts#L464-L470)
- **问题分析：**
  两处解析器都只在全量物化所有文档文本之后才调用 `applySectionTextBudget` 裁剪到 `maxDocTextBytes`（10 MB），而预检仅检查单次偏移是否在流界内，未限制多个引用指向同一字节切片导致的指数/线性放大：
  1. **`.doc` Piece 复用放大：** `parseDocPieces` 允许最多 `MAX_DOC_PIECES = 200_000` 个 piece 全部指向 `WordDocument` 同一段字节，不检查 `cpEnd` 上界或累计解码字节数，随后 `decodeDocPieceText` 一次性将全部 piece 拼成完整 `rawText`（`ccpText` 可以极小，如 `10`）。现场以 9.7 KB `d1-standard` 构造 300 个复用 4,096B 压缩片的样本实测，`preflight` 为 `{ ok: true }`，单次调用即解码 **1.39 MB**（**143× 放大**）且因 `ccpText = 10` 报 `indexed`；按同一机制构造约 1.5 MB `.doc`（85,899 piece 复用 ~100 KB 切片）即可通过全部预检并触发数 GB 字符串分配，直接使 256 MB Extraction Worker OOM 崩溃（`worker-crashed`），绕开 `legacy-doc-unsupported` / `text-truncated` 锁定原因码。
  2. **`.ppt` `SlidePersistAtom` / `slideOffset` 复用放大：** `readCurrentPersistSlides` 允许在单个 `SlideListWithText` 内放置任意多个指向同一 `slidePersistId`（或同一 `slideOffset`）的 `SlidePersistAtom`。现场构造仅 **28,672 字节** 的 `.ppt`（200 个 `SlidePersistAtom` 均引用同一 4 KB `Slide` 文本），`preflight` 通过后实测输出 **200 张幻灯片 / 400,000 字符**（**14× 放大**）；在 `MAX_PPT_RECORDS = 100_000` 以内，仅 ~350 KB 输入（10,000 个 `SlidePersistAtom` 引用同一 50 KB 幻灯片）即可在 `:470` `applySectionTextBudget` 之前分配 **500 MB** 字符串打爆 Worker 堆。
- **修复建议：**
  - **`.doc`：** 在 `parseDocPieces` 中校验 `totalRawPieceBytes`（各片字节长度之和）及总 CP 数上限；针对非 FastSave 文档，合法多片分割不应成百倍复用同一正文流（可设如 `totalRawPieceBytes > Math.max(wordLength * 4, MAX_DOC_TEXT_BYTES * 4)` 或上限阈值直接返回 `undefined` → `legacy-doc-unsupported`，注意保留实测安全裕度并允许单字节/双字节正常交错片）；同时无需先全量解码再切片，可在 `decodeDocPieceText` 前先依据末片 `cpEnd` 校验 `fields.ccpText <= lastCpEnd`，仅解码正文 `[0, ccpText)` 与页眉页脚 `[storyBase, storyBase + ccpHdd)` 覆盖到的片区间，并在正文超过 `maxDocTextBytes` 时提前终止解码（保留 `partial: 'text-truncated'`，保证大文件不 OOM）。
  - **`.ppt`：** 在 `readCurrentPersistSlides` 中维护 `seenSlideOffsets = new Set<number>()`（或 `seenSlidePersistIds`），对重复指向同一 `slideOffset` 的 `SlidePersistAtom` fail-closed（抛出 `LegacyPptError('legacy-ppt-incremental-unsupported')`）；同时在 `finishSlide()` 中实时累计 UTF-8 字节预算，一旦触及 `maxDocTextBytes` 立即封口当前页并停止遍历后续幻灯片。补齐 `.doc` piece 复用炸弹与 `.ppt` `SlidePersistAtom` 重复引用回归测试。

#### I-3【边界漏放】`.doc` `PlcfHdd` 缺少 `end <= ccpHdd` 约束且 `lcbPlcfHdd ∈ {12..28}` 仍绕过退化降级门槛

- **位置：** [`extractLegacyDocDocument`](../../../dsh-plugin-huaanwork/src/huaanwork-host/knowledge/extractors/legacy-doc.ts#L395-L430)
- **问题分析：**
  1. **单 story 终点未受 `ccpHdd` 约束：** 第 416 行仅检查 `if (end < start || storyBase + end > rawText.length)`，未校验 `end <= fields.ccpHdd`。按照 [MS-DOC] CP 布局，`[storyBase, storyBase + ccpHdd)` 是页眉页脚故事总区，其后紧跟批注（`ccpAtn`）、尾注（`ccpEdn`）、文本框（`ccpTxbx`）等其他故事。现场将 `d2-body-table-headers` 的 `ccpHdd` 改小为 `1`（`rawText.length` 仍足够大）实测：返回 `status: 'indexed', statusReason: 'legacy-doc-file-coordinates'`，且静默把越出 `ccpHdd` 的文本按页眉页脚提取出来。
  2. **`lcbPlcfHdd` 门控仍低于最小有效页眉页脚表长：** 提交 `d6a12c49fd` 将 `:400` 从 `>= 8` 改为 `>= 12`，但 `:408` 计算 `storyCount = fields.lcbPlcfHdd / 4 - 2` 且 `:412` 跳过前 6 个分隔符故事（从 `story = 6` 开始循环）。因此当 `lcbPlcfHdd` 为 `12, 16, 20, 24, 28`（3–7 个 CP，对应 `storyCount = 1..5`，不足 [MS-DOC] §2.8.15 的 6 个分隔符槽 + 至少 1 个故事终结 CP + 1 个未定义末位 CP = 32 字节）时，虽然 `fields.ccpHdd > 0`，`for (story = 6; story < storyCount)` 循环执行 0 次，既不提取页眉页脚也不置 `headersFootersUnsupported = true`。现场将 `d2-body-table-headers` 的 `lcbPlcfHdd` 改为 `12` 实测：返回 `status: 'indexed', statusReason: 'legacy-doc-file-coordinates'` 且 `D2_页眉`/`D2_页脚` 静默丢失。
- **修复建议：**
  - 第 400 行改为 `fields.lcbPlcfHdd >= 32`（至少 8 个 CP，确保 `storyCount >= 6`；若 `storyCount === 6` 时循环仍 0 次且 `ccpHdd > 0` 说明无任何有效 story 槽，也可统一要求 `>= 36` 或在 `ccpHdd > 0` 且未提取到任何 story 且非全空时判定 `headersFootersUnsupported = true`——至少在门控层 `lcbPlcfHdd >= 32` 可立即拦截 `12..28`，`>= 36` 则直接要求至少存在 1 个故事 `story = 6`）；
  - 第 416 行改为 `if (end < start || end > fields.ccpHdd || storyBase + end > rawText.length)`（同步保持 `:417` 置 `headersFootersUnsupported = true`）；
  - 在 `knowledge-legacy-office.spec.ts` 为 `end > ccpHdd` 与 `lcbPlcfHdd = 12 / 28 / 32` 补齐回归用例。

---

### Minor（不阻塞合入，建议顺手清理）

#### M-1【真实文档兼容性】OLE2 v3 目录项高 32 位 `Stream Size` 强检为 0，与 MS-CFB §2.6.1 冲突

- **位置：** [ole2-preflight.ts](../../../dsh-plugin-huaanwork/src/huaanwork-host/knowledge/extractors/ole2-preflight.ts#L180)、[ole2-preflight.ts](../../../dsh-plugin-huaanwork/src/huaanwork-host/knowledge/extractors/ole2-preflight.ts#L208)
- **说明：** MS-CFB §2.6.1 规定在 v3（`sectorShift === 9`，512B 扇区）下流大小只有 32 位，高 32 位（目录项偏移 `+124`）必须被读取器忽略（部分旧版 Office/第三方生成工具未将其清零）；`cfb@1.2.2` 自身也只读低 32 位（实测将 `d1-standard` 目录项 `+124` 写 `0xdeadbeef` 时，`CFB.read` 正常读出 4096B，而 `preflightOle2Container` 返回 `corrupt-ole2`）。建议仅在 `sectorShift === 12`（v4）时要求高 32 位为 0。

#### M-2【预检一致性】`ole2-preflight.ts` 未在预检阶段拦截非 `4096` 的 `miniStreamCutoffSize`

- **位置：** [ole2-preflight.ts](../../../dsh-plugin-huaanwork/src/huaanwork-host/knowledge/extractors/ole2-preflight.ts#L85)
- **说明：** MS-CFB §2.2 规定 `miniStreamCutoffSize` 必须为 `0x00001000 (4096)`。现场构造 `miniStreamCutoffSize = 8192` 的合法头与常规 FAT 自环时，`preflightOle2Container` 返回 `{ ok: true }`，依赖后续 `CFB.read` 抛 `Mini Stream Cutoff Size` 被局部 `catch` 收敛为 `corrupt-ole2`。建议在 `:85` 直接加 `if (miniStreamCutoffSize !== 4096) return CORRUPT`。

#### M-3【分片与检索质量】`.ppt` `TextCharsAtom`/`TextBytesAtom` 未将 `\r`/`\u000b` 规范化为 `\n`

- **位置：** [legacy-ppt.ts](../../../dsh-plugin-huaanwork/src/huaanwork-host/knowledge/extractors/legacy-ppt.ts#L288-L305)
- **说明：** MS-PPT 文本原子内以 `\r`（`0x0D`）和 `\x0b`（垂直制表符）作为段落/软换行分隔符，而 [chunker.ts](../../../dsh-plugin-huaanwork/src/huaanwork-host/knowledge/chunker.ts#L30-L43) 的 `BREAK_CHARS` 仅含 `\n` 不含 `\r`。参考 [legacy-doc.ts](../../../dsh-plugin-huaanwork/src/huaanwork-host/knowledge/extractors/legacy-doc.ts#L297-L299) 在 `decodePptTextAtom` 末尾对 `\r\n` / `\r` / `\u000b` 统一规范化为 `\n`（并去除无用 C0 控制符），可避免真实多段落长幻灯片无法按自然段断句切分或输出裸 `\r`。

#### M-4【边界一致性】大小写不敏感卷重绑时，`caseRenames` 分支遗漏 `extractConfigHash` 漂移检查

- **位置：** [sync-engine.ts](../../../dsh-plugin-huaanwork/src/huaanwork-host/knowledge/sync-engine.ts#L894-L897)、[sync-engine.ts](../../../dsh-plugin-huaanwork/src/huaanwork-host/knowledge/sync-engine.ts#L1135)
- **说明：** 若用户在 macOS/Windows 重绑目录时恰好有某个历史 M1 文件只改了文件名大小写（`size` 与 `mtimeMs` 未变），`planReconcile` 会将其归入 `caseRenames` 并 `continue`，而 `:1135` 仅判断 `size/mtimeMs` 变化才补进 `upserts`，导致该文件不会在重绑时按 §6.4 重提。可在 `:1135` 补充 `|| (opts.trigger === 'rebind' && entry.doc.extractConfigHash !== computeExtractConfigHash())`。

#### M-5【代码去重】三个旧版 Office 提取器重复实现 CFB 流辅助函数

- **位置：** [legacy-doc.ts](../../../dsh-plugin-huaanwork/src/huaanwork-host/knowledge/extractors/legacy-doc.ts#L31-L128)、[legacy-xls.ts](../../../dsh-plugin-huaanwork/src/huaanwork-host/knowledge/extractors/legacy-xls.ts#L39-L134)、[legacy-ppt.ts](../../../dsh-plugin-huaanwork/src/huaanwork-host/knowledge/extractors/legacy-ppt.ts#L44-L152)
- **说明：** `createRequire(import.meta.url)('cfb')`、`isCfbStream` 与 `cfbStreamBuffer` 在三个文件各自复制了一份，且构建后在 `extraction-worker.js` 中也生成三份副本。可收敛为 `ole2-preflight.ts` 或共享内部模块中的唯一辅助实现（注意 `legacy-xls.ts` 的 `findCfbEntryInOrder` 优先序语义必须保持）。

### 分支文件范围透明提示（已获授权，不计缺陷）

- 提交 `71166683e2` 除跟踪 M2-1 实施计划与计划评审文档外，一并跟踪了后续里程碑文档 [2026-11-30-knowledge-base-m2-2-vision-transcription-offscreen.md](./2026-11-30-knowledge-base-m2-2-vision-transcription-offscreen.md) 与 [2026-11-30-knowledge-base-m2-3-embedding-hybrid-search-settings.md](./2026-11-30-knowledge-base-m2-3-embedding-hybrid-search-settings.md)，提交说明明确引用了 Owner 裁定；本项非实现缺陷，合并前仅需确认该文档一并入库符合预期即可。

---

## 四、修复建议与合入出口清单

1. **修复 I-1 / I-2 / I-3（建议顺手一并处理 M-1 / M-2 / M-3 / M-4）**：
   - `.xls` 改为基于 `Object.keys(worksheet)` + `decode_cell` 的稀疏行读取，消除 `!ref` / `DIMENSIONS` 稠密膨胀与误截断丢表；
   - `.doc` 增加片解码累计上限、`ccpText` 预检及按需片区间解码（带 `maxDocTextBytes` 早停）；`.ppt` 增加 `seenSlideOffsets` 去重 fail-closed 与逐页预算早停；
   - `.doc` `PlcfHdd` 收紧最小表长至 `>= 32`（或 `>= 36`）并增加 `end <= fields.ccpHdd` 校验。
2. **补充对抗性回归测试**：
   - `.xls`：`65536 × 256` 稀疏表不超时不膨胀、`1,000,000 × 16,384` 超大 `DIMENSIONS` 不卡死、低预算稀疏表不误报 `text-truncated` 并保留第二张工作表；
   - `.doc`：piece 复用放大炸弹收敛为 `legacy-doc-unsupported`、`end > ccpHdd` 与 `lcbPlcfHdd = 12 / 28` 均降级 `partial: 'legacy-doc-headers-footers-unsupported'`；
   - `.ppt`：`SlidePersistAtom` 重复 `slideOffset` 收敛 fail-closed、多页按预算早停。
3. **更新审计锚点与刷新全仓门禁**：
   - 同步更新 [boundary-audit.md](../../evidence/knowledge-m2-1/boundary-audit.md) 的代码行号锚点与测试 ID 索引；
   - 在最终修复提交后执行：
     - `corepack yarn workspace dsh-plugin-huaanwork test tests/huaanwork-host/knowledge-legacy-office.spec.ts tests/huaanwork-host/knowledge-extractors.spec.ts tests/huaanwork-host/knowledge-sync-engine.spec.ts`
     - `env -u ELECTRON_RUN_AS_NODE corepack yarn check`（更新全仓门禁落盘证据）
     - `git diff --check`

---

## 五、总体评估

- **Ready to merge?** **With fixes（暂不直接合并，修复 3 项 Important 后可合并）**
- **Reasoning：** 分支的选型锁定、Tarball/License/Notices/Advisory 合规闭环、30 样本 + 13 `statusReason` 回归矩阵、§6.4 重绑配置指纹分支以及不改子模块/前端/路由表的硬红线均已高质量兑现；但实测探针发现 `.xls` 按 `!ref` 稠密遍历会在合法稀疏表或畸形 `DIMENSIONS` 上引发 60 秒 Worker 超时及误截断丢表，`.doc`/`.ppt` 缺乏片与幻灯片复用上限可在预算截断前击穿 256 MB 堆，且 `.doc` `PlcfHdd` 存在 `end > ccpHdd` 与 `lcbPlcfHdd = 12..28` 两处边界漏放。三项问题全部落在 M2-0 §F 第 3 条逐行边界审计要求之内，定位精确、修改可控，修完并刷新 `corepack yarn check` 后即达到可合并质量基准。

---

## 六、修复复核与合入前闭环验证（2026-12-01）

### 6.1 第一轮修复复核发现（`M-5` 未动 + `F-1`–`F-4` 回归）

针对上述初审结论，第一轮补丁先闭合了 `M-1`–`M-4`（`ole2-preflight.ts` v3 脏高 32 位 / v4 高 32 位与 `miniStreamCutoffSize !== 4096`、`legacy-ppt.ts` `\r`/`\v` 换行规范化、`sync-engine.ts` 重绑大小写重命名配置指纹检查），并部分收敛了 `I-1`–`I-3`，但逐行复核与对抗探针暴露出以下缺口与新回归：

1. **M-5 未闭环**：`readCfbContainer`、`isCfbStream`、`cfbStreamBuffer` 仍在 `.doc` / `.xls` / `.ppt` 三处各自复制；
2. **F-1（`.ppt` 恰好命中首页字节预算漏判截断）**：[legacy-ppt.ts](../../../dsh-plugin-huaanwork/src/huaanwork-host/knowledge/extractors/legacy-ppt.ts) 原 `if (usedBytes >= budget) stop = true` 在 Slide 1 恰好等于 `maxDocTextBytes` 时提前停止，后续 `applySectionTextBudget` 仅见 1 页而误报 `indexed` 并静默丢失 Slide 2（`p1-current-slides`、`maxDocTextBytes = 19` 复现）；
3. **F-2（`.doc` 按原始字段指令消耗预算）**：[legacy-doc.ts](../../../dsh-plugin-huaanwork/src/huaanwork-host/knowledge/extractors/legacy-doc.ts) 先用原始 CP 字符计 `maxDocTextBytes` 再过滤 `\x13...\x14...\x15`，导致超长字段指令后的短显示文本在过滤前即被截空（`sections: []` + `partial: 'text-truncated'`），且 `expansionCap` 仍允许 4 倍放大；
4. **F-3（`.doc` `PlcfHdd` 两向边界偏差）**：仍放行 `lcbPlcfHdd >= 12`（使 `ccpHdd = 1, lcbPlcfHdd = 12` 逃逸为 `indexed`），同时因跳过空 `stories 6..11` 使 `coveredEnd` 判据把合法的“仅含分隔 `stories 0..5`”文档误降级为 `legacy-doc-headers-footers-unsupported`；
5. **F-4（`.xls` 稀疏宽表列间 `\t` 填充与全表预物化）**：[legacy-xls.ts](../../../dsh-plugin-huaanwork/src/huaanwork-host/knowledge/extractors/legacy-xls.ts) `lineForRow` 按 `first.column..last.column` 填 `\t` 且 `readWorkbookText` 先构造完整 `rows[]` 再截断，在 `col = 0` + `col = 16383` 的 200×2 `RK` 稀疏表（`8,704 B`、`maxDocTextBytes = 100`）上膨胀出 `16,385` 字符 `headerRow` 并全量物化全部行。

### 6.2 闭环修复（提交 `88ed75b08f`）

- **`M-5`（共享 CFB 助手下沉）**：在 [ole2-preflight.ts](../../../dsh-plugin-huaanwork/src/huaanwork-host/knowledge/extractors/ole2-preflight.ts) 统一导出 `readCfbContainer`、`findCfbEntryInOrder`、`isCfbStream`、`cfbStreamBuffer`，其中 `isCfbStream` 对候选名逐一检查以避免前置同名 storage 遮蔽后续真实 stream；移除 `.doc` / `.xls` / `.ppt` 三处重复实现与顶层 `CFB` 声明。
- **`F-1`（`.ppt` 早停边界）**：将 [legacy-ppt.ts](../../../dsh-plugin-huaanwork/src/huaanwork-host/knowledge/extractors/legacy-ppt.ts) 停止条件改为 `if (usedBytes > budget) stop = true`（恰等于预算时继续探测下一页并交给 `applySectionTextBudget` 判定截断），并用 `isCfbStream(container, ENCRYPTION_STREAM_NAMES)` 收拢加密流判定。
- **`I-2` + `F-2`（`.doc` 展开上限与流式规范化解码）**：在 [legacy-doc.ts](../../../dsh-plugin-huaanwork/src/huaanwork-host/knowledge/extractors/legacy-doc.ts) 收紧 `expansionCap = min(max(wordStream.byteLength * 2, MAX_DOC_TEXT_BYTES * 2), 64 MiB)`；以流式 `decodeNormalizedCpSpan` 替代先切原始串再过滤的做法，跨 piece/chunk 保持字段栈、`\r\n` 折叠与 UTF-16 代理对边界，仅对可见规范化输出累计 UTF-8 字节预算；`PlcfHdd` 各 story `>= 6` 亦按自身 `[storyBase + start, storyBase + end)` CP 区间流式解码。
- **`I-3` + `F-3`（`.doc` `PlcfHdd` 门槛与覆盖终值校验）**：要求 `lcbPlcfHdd >= 32`（至少容纳 6 个分隔 story + 终止 CP + MS-DOC 末位未定义哨兵 CP），对全表执行单调升序与 `end <= ccpHdd` / `storyBase + end <= lastCpEnd` 校验，并以末个实 story 终点 `previousEnd` 处于 `[ccpHdd - 1, ccpHdd]` 取代 `coveredEnd`，消除 `ccpHdd = 1, lcb = 12` 漏放与纯分隔 story 文档误降级。
- **`I-1` + `F-4`（`.xls` 流式稀疏行与有界 `headerRow`）**：对齐 `ooxml.ts` 将 `lineForRow` 改为仅拼接非空单元格（`rowCells.map(cell => cell.value).join('\t')`），在 `readWorkbookText` 中随读随计字节、触发 `budget` 即停止并按剩余预算裁剪 `headerRow`。
- **审计文档同步**：重锚 [boundary-audit.md](../../evidence/knowledge-m2-1/boundary-audit.md) 全部 `file:line` 引用，并将 17 条新用例（`PRE-23`–`PRE-26`、`DOC-24`–`DOC-30`、`XLS-16`–`XLS-17`、`PPT-20`–`PPT-22`、`SYN-04`）录入 §4。

### 6.3 闭环验证实测结果

1. **定向回归 + 类型检查 + 探针验证（提交 `88ed75b08f`）**：
   - `vitest run`（[knowledge-legacy-office.spec.ts](../../../dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-legacy-office.spec.ts) `130` 项 + [knowledge-extractors.spec.ts](../../../dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-extractors.spec.ts) `21` 项 + [knowledge-sync-engine.spec.ts](../../../dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-sync-engine.spec.ts) `19` 项）→ **3 files / 170 passed**；`corepack yarn typecheck` → **EXIT 0**。
   - 独立探针实测：
     - `F-1`（`p1-current-slides`，`maxDocTextBytes = 19`）→ `status: 'partial'`, `statusReason: 'text-truncated'`, `slideCount: 1`, `slide1: 'P1_第一页_中文'`；
     - `F-4`（`8,704 B` 200×2 宽稀疏 BIFF8 `.xls`，`col = 0 / 16383`，`maxDocTextBytes = 100`）→ `52.67 ms`（含冷进程首次惰性加载 `xlsx`），`status: 'partial'`, `statusReason: 'text-truncated'`, `headerRow: '1\t2'`, `textBytes: 100`, `hasDoubleTab: false`。
   - [boundary-audit.md](../../evidence/knowledge-m2-1/boundary-audit.md) 校验：`0` 失效相对链接、`0` 越界 `file:line` 引用。
2. **全仓无头门禁与产物/许可证核查（提交 `88ed75b08f` 独跑，无并发 AA 门禁）**：
   - `env -u ELECTRON_RUN_AS_NODE corepack yarn check` → **EXIT:0**，完整日志见 [final-check-postfix.log](../../evidence/knowledge-m2-1/final-check-postfix.log)（`3513` 行；按既有约定清理 tsdown 输出行 `2` 处行尾空格并在日志头说明）：
     - `dsh-plugin-huaanwork` 主套 Vitest：`355 passed | 4 skipped (359)` files / `5407 passed | 15 skipped (5422)` tests；
     - 其余工作区包 Vitest：`13/13 (303)`、`14/14 (244)`、`5/5 (88)`、`7/7 (112)`；
     - Node TAP 校验套件（共 15 项子套件，含 closure / bundled / cli / loader / profile / host / expert-team / aa / licenses / operations）：全部 **`# fail 0`**，`contract-types: 4 generated type files written`。
   - 构建产物 `dsh-plugin-huaanwork/lib/huaanwork-host/knowledge/extraction-worker.js`（`112,582` 字节）：Worker 入口段保持 `disableAsarArchiveView(import.meta.url)` 先于 `blockOptionalCanvasAddon()`（第 `2945`–`2946` 行），`loadXlsx()` 定义于第 `1703` 行且其前无顶层 `require("xlsx")`（惰性加载契约未破坏）。
   - 许可证与声明核查：`node dsh-plugin-huaanwork/scripts/verify-licenses.mjs --notices` 检查 `705 packages checked (10 bundled); 2 use notice-required licenses (LGPL-3.0-or-later)`，与 `THIRD_PARTY_NOTICES.md` 零差异；`git diff --check` 与 `corepack yarn check:whitespace` 均返回 `0`。

### 6.4 复核后总体结论（维持诚实边界）

- **Ready to merge?** **Yes**
- **诚实边界维持不变：** `E2E-REAL`（规格 §11.2 隔离 Office VM 全真样本）仍为 **`BLOCKED`**；全 6 平台打包实测与体积门禁仍为 **`PACKAGED-PENDING`**；前端 `KnowledgeBaseView.tsx` 13 个 `statusReason` 的中文可读映射仍按计划保留至 M2-2 Task 6。
- **结论说明：** 初审识别的全部 Important 与 Minor 问题以及二轮复核发现的 `F-1`–`F-4` 均已修复并被回归测试与全仓门禁闭环锁定，分支 `feat/knowledge-base-m2-1-legacy-office-extractors` 已达到可合并质量基准。

---

## 七、二轮独立复核（DeepSeek 审核，2026-12-01）

> 本节由 **DeepSeek** 模型在追加轮次执行独立复核后写入，结论独立于本稿 §§五–六（不采信其 `Yes`），以下为当前 `HEAD` 的最新意见。

### 7.1 范围与独立性

- 复核 `HEAD` `0fe191b22bf4de3a7c62b00a319205c21d9016a5`（基线 `0aa38d88b5`），聚焦上轮全量评审锚点 `5125e0b3e3` 之后的增量，三面独立评审（D1 `.xls`/预检/sync-engine、D2 `.doc`/`.ppt`、D3 证据/提交/计划闭环），并对关键 Important 独立读码反证。
- 协调者亲自在该 HEAD 重跑 `env -u ELECTRON_RUN_AS_NODE corepack yarn check`：**EXIT:0**，`dsh-plugin-huaanwork` **5407 passed | 15 skipped (5422)**，与本稿 §6.3 数字吻合（已独立复现，非采信日志）。

### 7.2 判定

- **Ready to merge：With fixes（1 项 Important 未闭环，其余 Minor 不阻断）。**

### 7.3 Important（合并前必修；本轮新发现，本稿 §§五–六 未覆盖）

- **DS-I-1【性能放大 / 重构回归】`.doc` `PlcfHdd` 逐 story 解码退化为 O(storyCount × pieceCount）**
  - 位置：`legacy-doc.ts:353-372`（`decodeNormalizedCpSpan` 每次全量 `for (const piece of pieces)` 扫描）、`legacy-doc.ts:490-527`（story 循环逐 story 调用该函数）；`storyCount = lcbPlcfHdd/4 - 2` 仅受 `lcbPlcfHdd` 约束、无上限。
  - 影响：`88ed75b08f` 为修 `I-2` 内存 OOM 改流式解码后引入的 CPU 放大回归（旧实现切预建 `rawText` 无此开销）。独立探针构造 1.6 MB 样本（约 99k stories × 100k pieces）实测 **9.1 s 且返回 `indexed`（无截断信号）**；按 `MAX_DOC_PIECES` 与 lcb 上限外推约 36–40 s，可逼近 60 s Worker 超时，单文件长时间占用提取 worker。
  - 修法：story CP 升序，改用单调 piece 游标（摊销 O(span + pieces)）；或对 `storyCount` 设上限（超限置 `headersFootersUnsupported`，注意多节文档误降级），并补对抗回归。
  - 状态：**已闭环（CLOSED，`40d07b9b62`）**：`MAX_DOC_HDD_STORIES = 512` 上限 + 对抗回归；全仓 check 刷新 EXIT:0（§7.7）。

### 7.4 Minor（ACCEPTABLE-DEFERRED，不阻断）

- D1：xls 稀疏行先建 `SparseCell[]` 再 slice 的有界瞬时堆（`legacy-xls.ts:184-196`）；对抗回归仅到 5000×256，未覆盖 65536×256 / 1e6×16384 与「首个非空行非第 1 行」语义（`knowledge-legacy-office.spec.ts:1129`）；重绑大小写重命名守卫缺负向回归（`sync-engine.ts:1138-1139`）。
- D2：`displaySegments.every` 逐可见码点 O(depth)（`legacy-doc.ts:333`）；`PlcfHdd` 纯分隔 8-CP / 28B 退化 / 跨 piece 字段码与代理对缺内联回归；`.ppt` 单个 atom 先物化、`maxDocTextBytes` 非内存上限（`legacy-ppt.ts:289-306`）。
- D3：本稿 §1.2 仍写日志运行于 `805c28c952`（现记录为 `88ed75b08f`）；§6.3 行数/字节数偏差（`3510` vs 实际约 `3513` 行；`106,365 B` 为字符数、实际约 `112,582` 字节）；`boundary-audit.md` 两处 1 行锚点（`FIB_BASE_HEADER_BYTES` 实际 `:41`、`MAX_CLX_BYTES` 在 `:45` 未含入 `46-52`）；`final-check.log` 未标 superseded；提交 `71166683e2` 连带跟踪 M2-2/M2-3 计划仅提交说明称 owner ruling；`sync-engine.ts:210,1562` 新增 `caseSensitivePinned` 测试 seam 未登记（生产默认 `false`，无影响）。
- 计划与实现偏差（建议同步计划，避免按计划改回）：Task 4 Step 3 第 5 条仍写 `decode_range(ws['!ref'])` 稠密枚举（实现已改稀疏）；Task 3 Step 3 门槛仍写 `lcbPlcfHdd >= 12`（实现已收严 `>= 32`）；Plan Series 与 32 个勾选框未更新状态。

### 7.5 独立验证到的正面

- `.xls` 稀疏枚举确消除旧稠密 DoS：65536×256 / 1e6×16384 畸形 `DIMENSIONS` → ms 级、双表保留、locator 与既有断言一致；`Workbook`→`Book` 优先级与 `cfb.js` 根锚定等价（三种伪造容器无绕过）；`.doc` 字段码/代理对/CRLF 跨 piece 正确、`PlcfHdd` 收紧且纯分隔 story 不误降级；6 份真实样本（含根名 `R` 的 3.8 MB `.ppt`）零误杀；依赖/许可证/红线/诚实边界完整。

### 7.6 诚实边界

- `E2E-REAL` 仍 `BLOCKED`、全平台 `PACKAGED-PENDING` 不变；本轮为增量三面独立评审 + 全量证据/计划闭环复核，未改动部分沿用上轮全量 `Yes`。
- 修完 `DS-I-1` 后须在最新提交刷新全仓 `corepack yarn check`，并同步计划 Task 3/Task 4 与本审计锚点。

### 7.7 闭环（DeepSeek 修复轮，提交 `40d07b9b62`）

- `DS-I-1`：`legacy-doc.ts` 增 `MAX_DOC_HDD_STORIES = 512`，story 循环超限即置 `headersFootersUnsupported` 并 break（降级 partial、正文保留），消除 O(stories×pieces) CPU 放大；回归「993 story 构造样本降级」与「lcb=28 降级」。
- Minor 闭环：D2-M1 字段可见性改 `hiddenCount` 计数器（O(1)/码点）；D2-M3 `.ppt` 单 atom 按 `MAX_DOC_TEXT_BYTES` 截断；D1-M1 `.xls` 行拼接去 slice；D1-M2 稀疏 DIMENSIONS 参数化 5000/65536/1e6；D1-M3 非重绑大小写重命名负向回归（Linux 大小写敏感卷跳过）；D3-M1..M6 评审稿数字/审计锚点/`caseSensitivePinned` 登记/`final-check.log` superseded/跟踪裁定引用修正；计划 Task 3 `>=32`、Task 4 稀疏枚举、32 勾选框与 Plan Series DONE 同步。
- 门禁：聚焦 3 spec **173/173**、typecheck 0；`env -u ELECTRON_RUN_AS_NODE corepack yarn check` 于 `40d07b9b62` **EXIT:0**，`dsh-plugin-huaanwork` **5410 passed | 15 skipped (5425)**（见刷新后的 [final-check-postfix.log](../../evidence/knowledge-m2-1/final-check-postfix.log)）。
- **闭环后判定：Ready to merge: Yes。** 诚实边界不变（`E2E-REAL` BLOCKED、全平台 `PACKAGED-PENDING`、真实样本不入库）。
