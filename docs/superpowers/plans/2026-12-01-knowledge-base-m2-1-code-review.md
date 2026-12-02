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

- **当前判定（Sonnet 三轮独立复核，2026-12-01）：** **Ready to merge: Yes（原评为 With fixes；`SN-I-1`、`SN-I-2`、校准升级的 `SN-M-1` 及 `SN-M-9` 已于工作树校准闭环并补齐 6 条回归测试，最新全仓 `corepack yarn check` 5416/15 EXIT:0；其余 `SN-M-2`–`SN-M-8` 校准结论与诚实边界见 §8.8）。**
- **当前判定（Grok 四轮独立复核，2026-12-02）：** **Ready to merge: Yes（原评为 With fixes；`GK-I-1` 含校准识别的 `type === 0` 兄弟环、线性尾子节点环与非流非零 `size` 触发 `SIGABRT` 扩展，以及 `GK-M-1` 采用 `END_OF_CHAIN || FREE_SECTOR` 兼容口径，均已在工作树闭环并补齐 5 条回归测试 `PRE-27`–`PRE-31`，最新全仓 `corepack yarn check` 5421/15 EXIT:0；校准结论与诚实边界见 §9.8）。**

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

---

## 八、三轮独立复核（Sonnet 审核，2026-12-01）

> 本节由 **Sonnet** 模型独立复核后写入，结论独立于 §§五–七（不采信其 `Yes`），以下为对 `HEAD` `8640b483bf` 的意见。本轮为只读评审：未修改任何源码、测试或证据文件，未创建提交。

### 8.1 范围与现场验证

- 对象：`master`（= merge-base `0aa38d88b5`）..`HEAD` `8640b483bf`，25 个提交、25 个文件、`17980 insertions(+), 9 deletions(-)`；`master` 即 merge-base，可快进合并；`deepseek-harness/` 子模块零改动。
- 范围：逐行读码 `ole2-preflight.ts`、`legacy-doc.ts`、`legacy-xls.ts`、`legacy-ppt.ts`、`extractors/index.ts`、`sync-engine.ts` 增量、`packaged-runtime-smoke.ts` 增量、`package.json` / `yarn.lock` / `THIRD_PARTY_NOTICES.md`，并抽读测试与夹具。
- 现场实跑：

| 检查项 | 结果 |
| :--- | :--- |
| `corepack yarn install --immutable` | EXIT 0，`yarn.lock` 与工作区无变化 |
| `corepack yarn typecheck`（`dsh-plugin-huaanwork`，6 个 tsconfig） | EXIT 0 |
| 3 个 knowledge 专项 spec（`knowledge-legacy-office` / `knowledge-extractors` / `knowledge-sync-engine`） | **173/173** 通过 |
| 全量 `vitest run`（沙箱内） | 23 条失败，6 个文件：`knowledge-lifecycle`、`guardrails/{bridge,git.cordis,policy.cordis}`、`expert-team-composition`、`host-process-integration`；均为沙箱限制（git 写入、watcher、host 进程）所致 |
| 上述 6 个文件关闭沙箱重跑 | **107/107** 通过；合计与 §7.7 自述 `5410 passed \| 15 skipped` 一致 |
| `verify:licenses` / `check:whitespace` / `git diff --check` | 均通过 |
| 自写对抗性探针（见 8.2） | `SN-I-1`、`SN-I-2` 复现 |

- **未重跑**完整 `env -u ELECTRON_RUN_AS_NODE corepack yarn check`（build 与 `verify:*` 系列），沿用 §7.7 与 [final-check-postfix.log](../../evidence/knowledge-m2-1/final-check-postfix.log) 的证据。

### 8.2 判定

- **Ready to merge：With fixes。** 无 Critical；2 项 Important 为本轮新发现，§§五–七均未覆盖。两者都不破坏安全边界（Worker 隔离有效、失败落 `error` 行、宿主不受影响），但按本分支既有口径（`DS-I-1`：逼近 60 s 超时的 CPU 放大记为 Important）应在合并前处理。

### 8.3 Important（合并前修复，或经 Owner 书面接受）

#### SN-I-1【性能 DoS】`.doc` `buildFileSections` 的 `lastIndexOf('\n')` 在无换行正文上为二次方复杂度

- **位置：** [`buildFileSections`](../../../dsh-plugin-huaanwork/src/huaanwork-host/knowledge/extractors/legacy-doc.ts#L383-L402)，具体为 `legacy-doc.ts:391` 的 `text.lastIndexOf('\n', end - 1)`。
- **问题分析：** 正文不含 `\n` 时，每切一块（`DOC_SECTION_TARGET_CHARS = 2_000`）`lastIndexOf` 都向前扫到字符串开头，总代价随正文长度平方增长。块数受 `maxDocTextBytes = 10 MiB` 约束，但每块扫描长度随位置递增，不受该预算保护。
- **现场实测**（合成 `.doc`，`WordDocument` 全为 `0x41`、单 piece、压缩片，`maxDocTextBytes = 10 MiB`，探针 `/tmp/review-probe-doc.mts`）：

| 正文长度 | 耗时 | 状态 |
| ---: | ---: | :--- |
| 1,000,000 | 142 ms | `indexed` |
| 2,500,000 | 799 ms | `indexed` |
| 5,000,000 | 3,147 ms | `indexed` |
| 9,000,000 | 10,107 ms | `indexed` |
| 20,000,000（文件 20 MB，输出截断至 10 MiB） | **14,087 ms** | `partial: text-truncated`，5243 sections |

  规模每放大 2× 耗时约放大 4×，与二次方吻合。慢机器（如 Windows 笔记本）上将逼近 60 s 的 `extract-timeout`，期间占住并发仅 1–2 的提取 Worker。真实文档每段以 `\r` 结尾（规范化为 `\n`），通常不触发；单段超长或无段落标记的文档会触发。
- **修复建议：** 把换行回溯限制在 `[start + DOC_SECTION_TARGET_CHARS / 2, end)` 窗口内（手写向前循环，或先 `slice` 再 `lastIndexOf`），行为不变；补一条「≥ 5 MB 无换行正文耗时有界」回归用例。

#### SN-I-2【内存上限 / 覆盖悬崖】`.xls` 缺少行/单元格上限，较大真实表格会打爆 256 MB Extraction Worker

- **位置：** [`extractLegacyXlsDocument`](../../../dsh-plugin-huaanwork/src/huaanwork-host/knowledge/extractors/legacy-xls.ts#L303-L353) 中 `xlsx.read(...)` 之后的 [`collectSparseCells`](../../../dsh-plugin-huaanwork/src/huaanwork-host/knowledge/extractors/legacy-xls.ts#L184-L196)。
- **问题分析：** BIFF 预检只限制记录数（`MAX_BIFF_RECORDS = 500_000`）与记录边界；`xlsx.read` 未传 `sheetRows`，SheetJS 会把整张表全部物化为工作表对象，随后 `collectSparseCells` 再对全部键建 `SparseCell[]` 并排序。`maxDocTextBytes` 仅在 `readWorkbookText` 之后才生效，无法约束物化阶段的堆占用。
- **现场实测**（SheetJS `bookType: 'biff8'` 生成，20 列，数据为文本与数字交替；经真实 `ExtractionPool`，`EXTRACTION_WORKER_MAX_OLD_GEN_MB = 256`；探针 `/tmp/review-pool.mts`）：

| 行 × 列 | 文件大小 | 结果 |
| :--- | ---: | :--- |
| 3,000 × 20 | 1.5 MB | 正常 |
| 8,000 × 20 | 4.0 MB | 正常 |
| 12,000 × 20 | 6.1 MB | 正常 |
| 20,000 × 20（约 40 万格） | **10.3 MB** | **`ok: false`，`worker-crashed: Worker terminated due to reaching memory limit: JS heap out of memory`** |

  同一 10.3 MB 文件在直接调用（`--max-old-space-size=256`）下同样 OOM，放宽到 512 MB 或默认堆则通过（约 450–470 MB RSS），说明是堆上限而非逻辑错误。
- **影响面（已核对 `sync-engine.ts:742-757` 的 `classifyFailure`）：** `worker-crashed` 归入 `record-error`，落 `error` 行并保留 `(size, mtimeMs)`，不会被 5 分钟周期对账反复打崩 Worker，宿主不受影响，故不涉及安全边界；但 10 MB 量级的企业报表属常见文件，用户只会看到「错误原因：worker-crashed」，既无法理解也不会被索引。
- **修复建议：** 二选一：
  1. 给 `xlsx.read` 传 `sheetRows`（按行数上限），或在预检阶段统计 `DIMENSIONS` / 单元格记录上限，超限时降级 `partial: text-truncated` 或 `legacy-xls-unsupported`，并补「≥ 40 万格不 OOM」回归；
  2. 不修则须在 `CLAUDE.md` / `AGENTS.md` 的 Known tech debt 表登记该覆盖悬崖（约 40 万格 / 10 MB 量级）并取得 Owner 书面接受。

### 8.4 Minor（不阻塞合并）

| 编号 | 位置 | 说明 |
| :--- | :--- | :--- |
| SN-M-1 | `legacy-doc.ts:323-343` | **未闭合字段起始符使正文静默消失仍报 `indexed`。** 孤立的 `\x13` 使 `hiddenCount` 永不归零，其后全部正文被隐藏。探针 `fieldbegin`：20,000,000 个 `0x13` → `indexed`、`legacy-doc-file-coordinates`、**0 个 section**，且 `displaySegments` 随之增长（RSS 约 445 MB，未触发 256 MB 限制下的崩溃，但已逼近）。建议字段栈在末尾仍未清空时降级 `partial`，并为 `displaySegments` 设深度上限。 |
| SN-M-2 | 测试夹具 | **自造夹具互相印证。** 30 个样本全部由 `tests/fixtures/knowledge/legacy-office/generators.ts` 生成，与提取器出自同一实现假设；`office-produced/` 仅含 `provenance.json`。真实 Office 样本的兼容性只能依赖 §7.5 所述的本地验证，CI 不守护。`E2E-REAL` 仍为 `BLOCKED`，已如实登记，本项仅提示风险。 |
| SN-M-3 | `packaged-runtime-smoke.ts:509-516` | **打包冒烟中的 `.ppt` 没有真正跑 PPT 提取。** 其输入为 8 字节 `NOT_OLE2`，只覆盖 `legacy-office-container-mismatch` 分支，不证明打包态 `.ppt` current-persist 路径可用（`cfb` 由 `.doc` 样本间接证明已加载）。该文件另含约 300 行 Base64 常量。 |
| SN-M-4 | `sync-engine.ts` `caseSensitivePinned` | 为测试新增的生产字段，与 M2-1 主题无关，已由 §7.4 D3 登记，仍属 diff 噪声。 |
| SN-M-5 | `sync-engine.ts` §6.4 分支 | **M1 遗留行不会自动重提。** 按 Owner 对规格 §6.4 的裁定，只有重绑目录才会对指纹漂移的 `.doc/.xls/.ppt` 旧行重提。本轮未核实「重建索引」是否也覆盖这些文件，建议在发版说明中写明升级后的预期行为。 |
| SN-M-6 | `package.json` / `yarn.lock` | `xlsx` 锁定自 `https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz`（有 checksum）。内网或离线 CI / 镜像需能访问该域名，或预置缓存；建议写入 `docs/release-checklist.md`。 |
| SN-M-7 | 分支卫生 | 18k 行中约 13k 为文档与证据，含两份约 3.5k 行的 check 日志（其中 `final-check.log` 已标 superseded 仍在库）、M2-2 / M2-3 计划文档与大量 `docs: refresh evidence` 提交。建议 squash 合并，或至少移除过期日志。 |
| SN-M-8 | `KnowledgeBaseView.tsx:187-192` | 前端直接显示原始状态码（如「跳过原因：legacy-doc-fastsave-unsupported」）。M1 的 `unsupported-format` 同样如此，故非回退；中文映射按计划留待 M2-2 Task 6。 |
| SN-M-9 | `legacy-ppt.ts:268-277` | `decodePptTextAtom` 的 docblock 被后一段 `normalizePptText` 注释顶替，函数本身无说明。 |

### 8.5 独立验证到的正面

- **fail-closed 一致：** `preflightOle2Container` 在任何分配前校验，减法式 `inBounds` 防溢出，加密判定先于缺流判定。
- **提取器不抛出：** 三个提取器都收敛到锁定的 13 个 `statusReason`；`.xls` 成功路径不写 `statusReason`，满足 `exactOptionalPropertyTypes`。
- **懒加载与依赖：** `xlsx` 仅在 BIFF 预检通过后才 `require`；新增 `cfb` / `xlsx` 及其传递依赖许可证声明与 `verify:licenses` 输出一致。
- **重绑指纹分支：** 仅 `trigger === 'rebind'` 时对指纹漂移行重提，普通对账仍保持 `size + mtimeMs` 门闩，无副作用。
- **类型与测试：** `typecheck` 全绿；对抗性用例覆盖 piece 复用、`PlcfHdd` 边界、`DIMENSIONS` 稀疏膨胀与 `SlidePersistAtom` 重复引用。

### 8.6 合入出口

1. 修 `SN-I-1`（约 5 行）并补回归用例。
2. 对 `SN-I-2` 二选一：加 `sheetRows` / 单元格上限并补回归，或登记 tech-debt 并取得 Owner 书面接受。
3. 在最终提交上重跑一次完整 `env -u ELECTRON_RUN_AS_NODE corepack yarn check` 并刷新 [final-check-postfix.log](../../evidence/knowledge-m2-1/final-check-postfix.log)，随后建议 squash 合并。

### 8.7 诚实边界

- `E2E-REAL` 仍 `BLOCKED`、全平台 `PACKAGED-PENDING`，本轮未改变；真实样本兼容性、打包态 `.ppt` 提取、Windows 慢机上的 `SN-I-1` 实际耗时均未现场验证。
- `SN-I-2` 的 OOM 阈值取自 macOS arm64 + Node 22.23.2 + SheetJS 自生成样本，真实 Excel 生成的 `.xls`（样式、共享字符串比例不同）阈值会有出入，不应当作精确门限。
- 本轮探针脚本位于 `/tmp/review-*.mts`，未入库。

### 8.8 校准复核与闭环修复（2026-12-01）

> 本节记录按 `/receiving-code-review` 对 §8.1–§8.7 每条结论进行源码对照与现场探针反证后的校准结果、已落地修复与闭环门禁验证（保留 §8.1–§8.7 原文零修改，当前工作树基于 `8640b483bf` 未提交）。

#### 校准复核结论表

| 编号 | 复核结论 | 校准后定级 | 证据与处理 |
| :--- | :--- | :--- | :--- |
| `SN-I-1` | **完全成立** | Important（**已修复**） | 实测 `buildFileSections` 对无换行 1M / 2.5M / 5M `.doc` 耗时 128.8 / 742.4 / 2,927.1 ms，确为 O(N²)；[chunker.ts](../../../dsh-plugin-huaanwork/src/huaanwork-host/knowledge/chunker.ts#L78-L84) 已有界。已改用仅扫 `[start + 1000, end)` 的有界向前循环（`legacy-doc.ts:404-410`）。 |
| `SN-I-2` | **完全成立，且需避开固定 `sheetRows` 陷阱** | Important（**已修复**） | 实测 20k×20（400k 格，10.2 MB）在 256 MB `ExtractionPool` 崩溃 `worker-crashed: JS heap out of memory`。单设固定 `sheetRows` 对多表或宽表仍 OOM，且不可信任 `DIMENSIONS`（否则破坏 `XLS-16`）；单开 `dense: true` 在 800k–1.2M 格仍 OOM。已改由 `preflightBiffStream` 按 `substreamDepth <= 1` 统计逐行真实单元格数与 SST 去重串数（`MAX_XLS_SST_STRINGS = 500_000`），超 `MAX_XLS_MATERIALIZED_CELLS = 120_000` 时计算累计跨表 `sheetRows` 传入 `xlsx.read(..., { dense: true, cellText: false })` 并置 `text-truncated`（首行即超限直接 fail-closed）；`readWorkbookText` 改为直读 `worksheet['!data']` 稀疏下标，移除 `SparseCell[]` 与 `.sort()`。 |
| `SN-M-1` | **OOM 风险成立并升级；`partial` 修法驳回** | **Important**（**已修复**） | 实测 `35,000,000` 字节 `0x13`（33.7 MB `< MAX_FILE_BYTES`）在 256 MB `ExtractionPool` 500.3 ms 即报 `worker-crashed: JS heap out of memory`。驳回 Sonnet 建议的「正文未闭合字段降级 `partial`」：13 个 `LEGACY_OFFICE_STATUS_REASONS` 为锁定契约，`text-truncated` 仅用于字节/分片截断，`legacy-doc-headers-footers-unsupported` 专指页眉页脚/文本框，禁止新增第 14 个原因码。已增 `MAX_DOC_FIELD_DEPTH = 64` 并在 `decodeNormalizedCpSpan` 返回 `malformedField = fieldDepthExceeded || (!truncated && hiddenCount > 0)`：正文命中返回 `skipped: 'legacy-doc-unsupported'`，页眉页脚 story 命中降级 `partial: 'legacy-doc-headers-footers-unsupported'`，正常预算截断仍为 `partial: 'text-truncated'`。 |
| `SN-M-2` | **属实（已诚实边界）** | 已知边界 | `E2E-REAL` 仍为 `BLOCKED`，已在报告/计划/审计文档如实标注；合成矩阵保留不变。 |
| `SN-M-3` | **属实（按计划设计）** | 不修改 | `packaged-runtime-smoke.ts:452,509-515` 的 8 字节 `NOT_OLE2` 系按计划评审 §3 `I-3` / §7 `I-3` 故意设计，用于验证容器失败边界并避免额外膨胀源码 Base64；[boundary-audit.md](../../evidence/knowledge-m2-1/boundary-audit.md#L191) 已明示该边界。 |
| `SN-M-4` | **属实（测试必要缝）** | 不修改 | `sync-engine.ts:210,1562,1994` 的 `caseSensitivePinned` 在生产恒为 `false`，用于阻止 `rebindSourceDir` 覆盖 `SYN-04` 的 `setCaseSensitiveForTest(kbId, false)` 以保证 Linux CI 确定性；已在 `boundary-audit.md:203` 登记。 |
| `SN-M-5` | **前半属实，后半已核实覆盖** | 文档澄清 | 依 Owner 对规格 §6.4 裁定，普通同步不重提指纹漂移行、仅重绑重提；对 Sonnet「未核实重建是否覆盖」的疑问，已核实 `sync-engine.ts:1711-1716` `rebuildIndex` 直接走 `pool.extractFile` 绕过 `size/mtimeMs` 与 `hashOnly`，并由 `SYN-01` 回归锁定。 |
| `SN-M-6` | **属实（保留清单范围）** | 记录提示 | `package.json:422` 从 `https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz` 锁定依赖（含 `yarn.lock` 校验和）；离线 CI/内网构建环境需预置 Yarn 缓存或代理放行该 URL。因 [release-checklist.md](../../release-checklist.md) 含发布门禁结构守卫且不属于 M2-1 范围，不在本分支修改。 |
| `SN-M-7` | **属实** | 合并阶段处置 | `final-check.log` 第 4 行已标 `# Superseded:`，M2-2/M2-3 计划按 Owner 裁定 `71166683e2` 同枝跟踪；按不擅改历史原则保留，合并时可由 Owner 决定是否 squash。 |
| `SN-M-8` | **属实（按计划留待 M2-2）** | 不修改 | M2-1 硬红线要求零前端改动，13 个锁定状态码的中文 `docReasonLabel` 映射按计划由 M2-2 Task 6 承接。 |
| `SN-M-9` | **属实** | Minor（**已修复**） | 已将 `decodePptTextAtom` 的 JSDoc 从 `normalizePptText` 上方移回 `legacy-ppt.ts:286-290` 函数紧邻处。 |

#### 新增回归测试与证据同步

- **源码改动：** [legacy-doc.ts](../../../dsh-plugin-huaanwork/src/huaanwork-host/knowledge/extractors/legacy-doc.ts)（有界换行回扫 + `MAX_DOC_FIELD_DEPTH = 64` + `malformedField` 判定）、[legacy-xls.ts](../../../dsh-plugin-huaanwork/src/huaanwork-host/knowledge/extractors/legacy-xls.ts)（`MAX_XLS_SST_STRINGS = 500_000` + `MAX_XLS_MATERIALIZED_CELLS = 120_000` 动态 `sheetRows` + `dense: true, cellText: false` 直读 `!data`）、[legacy-ppt.ts](../../../dsh-plugin-huaanwork/src/huaanwork-host/knowledge/extractors/legacy-ppt.ts)（`decodePptTextAtom` JSDoc 归位）。
- **新增 6 条回归（[knowledge-legacy-office.spec.ts](../../../dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-legacy-office.spec.ts)）：**
  - `DOC-31`（5 MB 无换行 `.doc` 耗时 `< 1,500 ms`、2,500 sections 完整保留）；
  - `DOC-32`（65 个与 1,000,000 个 `\x13` 在 `< 500 ms` 内收敛为 `legacy-doc-unsupported`，10 层合法嵌套字段仍正常 `indexed`）；
  - `DOC-33`（正文未闭合 `\x13` 返回 `legacy-doc-unsupported`，页眉 story 未闭合 `\x13` 保留正文与页脚并降级 `legacy-doc-headers-footers-unsupported`，字段显示文本触及字节上限保持 `text-truncated`）；
  - `XLS-18`（20,000×20 / 40 万格 `.xls` 经真实 256 MB `ExtractionPool` 成功截断为 `partial: 'text-truncated'`，不崩溃）；
  - `XLS-19`（5 表 × 1,500×20 `MulRk` 工作簿验证跨表累计 `sheetRows` 约束下保留全部 5 张表且 `rowEnd <= 1,200`）；
  - `XLS-20`（`SST > 500,000` 去重串与第 0 行单行超 `120,000` 格均在 `XLSX.read` 前 fail-closed）。
- **逐行审计同步：** [boundary-audit.md](../../evidence/knowledge-m2-1/boundary-audit.md) 全量重锚 `49` 处 `file:line` 引用（0 越界）并补充 `DOC-31`–`DOC-33`、`XLS-18`–`XLS-20`。

#### 闭环后实测验证

1. **修复后独立探针复测：**
   - `SN-I-1`（无换行合成 `.doc`）：1M / 2.5M / 5M / 9M / 20M 耗时分别为 **16.4 / 35.8 / 56.2 / 102.2 / 120.1 ms**（原 9M 为 10,107 ms，100× 加速，恢复线性 O(N)）。
   - `SN-M-1`（35M `0x13` `.doc` 经真实 256 MB `ExtractionPool`）：**112.4 ms** 返回 `ok: true, status: 'skipped', statusReason: 'legacy-doc-unsupported'`（不再 `worker-crashed`）。
   - `SN-I-2`（20,000×20 / 10.17 MB `.xls` 经真实 256 MB `ExtractionPool`）：**356.6 ms** 返回 `ok: true, status: 'partial', statusReason: 'text-truncated', chunks: 500`（不再 `worker-crashed`）。
2. **定向回归 + 类型检查：**
   - 3 个 knowledge spec（`knowledge-legacy-office` 138 + `knowledge-extractors` 21 + `knowledge-sync-engine` 20）→ **3 files / 179 passed**；`typecheck`（6 个工程）→ **EXIT:0**。
3. **全仓无头门禁（独跑，无并发 AA 门禁）：**
   - `env -u ELECTRON_RUN_AS_NODE corepack yarn check` → **EXIT:0**（完整日志见刷新后的 [final-check-postfix.log](../../evidence/knowledge-m2-1/final-check-postfix.log)，`3517` 行；按既有约定清理 tsdown 行 2 处行尾空格并在日志头说明）：
     - `dsh-plugin-huaanwork` Vitest：`355 passed | 4 skipped (359)` files / **`5416 passed | 15 skipped (5431)`** tests；
     - 其余工作区 Vitest：`13/13 (303)`、`14/14 (244)`、`5/5 (88)`、`7/7 (112)`；全部 15 项 TAP 校验套件 **`# fail 0`**、`verify:licenses` 检查 `705 packages checked (10 bundled); 2 use notice-required licenses (LGPL-3.0-or-later)`。
   - 构建产物 `dsh-plugin-huaanwork/lib/huaanwork-host/knowledge/extraction-worker.js`（`116,700` 字节）：`disableAsarArchiveView(import.meta.url)`（`:3048`）保持先于 `blockOptionalCanvasAddon()`（`:3049`）；`loadXlsx()`（`:1736`）保持惰性加载。
   - `git submodule status` 确认 `deepseek-harness/` 未修改（`1600d8a1e1`）。
- **闭环后判定：Ready to merge: Yes。** 诚实边界维持不变（`E2E-REAL` BLOCKED、全平台 `PACKAGED-PENDING`、真实样本不入库）。

---

## 九、四轮独立复核（Grok 审核，2026-12-02）

> 本节由 **Grok** 模型独立复核后写入，结论独立于 §§五–八（不采信其 `Yes`），以下为对 `HEAD` `aeacad52e3f415cc2e8a3a4597e73fdf833e8814` 的意见。本轮为只读评审：未修改任何源码、测试或证据文件，未创建提交。

### 9.1 范围与现场验证

- 对象：`master`（= merge-base `0aa38d88b5b4da70e54a347ea917ad5186113b69`）..`HEAD` `aeacad52e3f4`，27 个提交、25 个文件、`18497 insertions(+), 9 deletions(-)`。工作树干净。`deepseek-harness/` 与 `src/client-huaanwork/` 零改动。
- 范围：通读 `ole2-preflight.ts`、`legacy-doc.ts`，并核对 `legacy-xls.ts`、`legacy-ppt.ts`、`extractors/index.ts` 的分派与失败分类、`sync-engine.ts` 的 `trigger === 'rebind'` 两处守卫，以及 `package.json` 的精确 tarball。对照 `cfb@1.2.2` 的 `dist/cfb.js` `build_full_paths`（约 502–538 行）与 `sleuth_fat`（约 556–568 行）。
- 现场实跑（macOS arm64，Node `v22.23.2`）：自写 1536 字节 OLE2 v3 容器（1 个 FAT 扇区 + 1 个目录扇区，FAT 链合法），经 `preflightOle2Container` 后把同一缓冲交给 `CFB.read`，Worker `resourceLimits.maxOldGenerationSizeMb = 256`。探针未入库。
- **未重跑**完整 `env -u ELECTRON_RUN_AS_NODE corepack yarn check`，也未重跑 knowledge 专项 spec。本轮阻断项是现有样本未覆盖的目录成环，不是已有门禁的回退。

### 9.2 判定

- **Ready to merge：With fixes。** 无 Critical。1 项 Important 为本轮新发现，§§五–八均未覆盖。Worker 隔离仍然有效（宿主进程不被打死，失败可落 `error` 行），但按本分支既有口径（敌意容器必须在 `CFB.read` 之前收敛为 `corrupt-ole2`，而不是 `worker-crashed`）应在合并前处理。

### 9.3 Important（合并前修复）

#### GK-I-1【内存 DoS】目录红黑树兄弟指针成环穿过 OLE2 预检，`CFB.read` 不抛异常，256 MB Worker OOM

- **位置：**
  - [`preflightOle2Container` 目录流扫描](../../../dsh-plugin-huaanwork/src/huaanwork-host/knowledge/extractors/ole2-preflight.ts#L214-L238)：只读对象类型（偏移 66）、流大小（偏移 120）和起始扇区（偏移 116）。类型不是 `2`，或流大小为 `0`，直接 `continue`。左兄弟、右兄弟、子节点（目录项偏移 68 / 72 / 76）完全不读。
  - [`readCfbContainer`](../../../dsh-plugin-huaanwork/src/huaanwork-host/knowledge/extractors/ole2-preflight.ts#L273-L278)：只接住 `CFB.read` 抛出的异常。
  - 调用点在找主流之前：[`.doc`](../../../dsh-plugin-huaanwork/src/huaanwork-host/knowledge/extractors/legacy-doc.ts#L427-L431)、[`.xls`](../../../dsh-plugin-huaanwork/src/huaanwork-host/knowledge/extractors/legacy-xls.ts#L390-L394)、[`.ppt`](../../../dsh-plugin-huaanwork/src/huaanwork-host/knowledge/extractors/legacy-ppt.ts#L447-L450)。一个只有成环目录、没有 `WordDocument` / `Workbook` / `PowerPoint Document` 的文件也会进入 `CFB.read`。
  - `cfb@1.2.2` `dist/cfb.js` `build_full_paths`（约 508–518 行）：已解析出父节点的条目，若左/右兄弟的 `lastIndexOf` 落在当前游标之前，会把该下标再次 `push` 进队列。两个条目互指时队列每次加一，循环本身不抛错。
- **问题分析：** 预检把「FAT / DIFAT / MiniFAT 成环与跨流重叠」挡在 `CFB.read` 之前，但目录红黑树的边不在这张清单里。兄弟互指的容器 FAT 完全合法，预检返回 `{ ok: true }`。`build_full_paths` 的队列增长不抛异常，`readCfbContainer` 的 `try/catch` 接不住；堆涨到 Worker 上限后，由父进程看到 `worker-crashed`，而不是 `corrupt-ole2`。
- **现场实测**（1536 字节 v3 容器；根条目 child = 1；未使用的第 4 个目录槽显式写成 `NOSTREAM`，避免零填充链接干扰）：

| 构造 | `preflightOle2Container` | `CFB.read`（256 MB Worker） |
| :--- | :--- | :--- |
| 条目 1 与条目 2 的 **left 互指**（type `2`，size `0`） | `{ ok: true }` | **530 ms** 后 Worker 死亡：`JS heap out of memory` |
| 条目 1 与条目 2 的 **child 互指**（type `1`，size `0`） | `{ ok: true }` | 13 ms 内抛出 `Invalid string length`，能被 `try/catch` 收成 `corrupt-ole2` |
| 条目 1 的 left = `1000000` | `{ ok: true }` | 13 ms 内抛出 `Cannot read properties of undefined (reading 'L')`，同样能被 catch |

  子节点成环和越界下标不是这条缺口：它们已经靠 `cfb` 抛异常被收成 `corrupt-ole2`。必须复现的是**兄弟互指**。右兄弟互指与更长的左右兄弟环走同一入队路径。
- **影响面（已核对 [`classifyFailure`](../../../dsh-plugin-huaanwork/src/huaanwork-host/knowledge/sync-engine.ts#L747-L754)）：** `worker-crashed` 归入 `record-error`，落 `error` 行并保留 `(size, mtimeMs)`，5 分钟周期对账不会反复打崩 Worker，宿主不受影响。提取槽会在这次 OOM 中死掉并重启。用户看到的是 `worker-crashed`，不是锁定原因码 `corrupt-ole2`。这与本分支已经按 Important 修掉的 piece 放大、单元格物化是同一类问题。
- **修复建议：** 在 `preflightOle2Container` 返回成功前，检查每个目录槽的 left / right / child：必须是 `0xFFFFFFFF`（`NOSTREAM`），或落在 `0 .. directoryEntryCount - 1`。沿这三条边做访问次数不超过条目数的遍历，成环即返回 `corrupt-ole2`。回归要用上面这个 left 互指样本，断言预检与 `extractLegacyDocDocument` 都在短时间内返回 `corrupt-ole2`。只测 child 成环会假绿。

### 9.4 Minor（不阻塞合并）

#### GK-M-1【预检与 `cfb` 的 DIFAT 终止哨兵不一致】

- **位置：** [`preflightOle2Container` DIFAT 收集](../../../dsh-plugin-huaanwork/src/huaanwork-host/knowledge/extractors/ole2-preflight.ts#L118-L136)。`numDifatSectors === 0` 时不检查 `firstDifatSector`；计数非零时，最后一扇的下一指针读出后被丢掉。
- **问题分析：** `cfb@1.2.2` `sleuth_fat` 在剩余计数为 0、且下一扇区不是 `ENDOFCHAIN` / `FREESECT` 时，仍会再读一个 DIFAT 扇区并把其中的 FAT 扇区号追加到 `fat_addrs`。已通过声明 FAT 校验的低位流不使用这些额外高位槽，本轮没有复现出第二条无界循环。这是两个解析器的边界分裂，不是 `GK-I-1` 那种 Worker OOM。
- **修复建议：** `numDifatSectors === 0` 时要求 `firstDifatSector === 0xFFFFFFFE`；非零链走完后，要求最后的下一指针也是 `0xFFFFFFFE`。

### 9.5 独立验证到的正面

- OLE2 扇区公式是 `(sector + 1) * sectorSize`，v3 / v4 共用；扇区号严格小于 `maxSectors`；`MAX_FAT_ENTRIES = 500_000`。减法式 `inBounds` 仍在。
- 加密流先于缺主流：`.doc` / `.xls` 查 `EncryptionInfo` / `EncryptedPackage`；`.ppt` 另查 `EncryptedSummary`、`CurrentUserAtom` 令牌 `0xF3D1C4DF` 与 `encryptSessionPersistIdRef`。缺 `PowerPoint Document` 是 `legacy-ppt-unsupported`。
- `.doc`：32 字节 FIB 之后按 `wIdent` 分流，Word 2.0 / 6 / 95 返回 `legacy-doc-version-unsupported`；FastSave 在 `0x01AA` 与 `parseDocPieces` 之前；`ccpText > lastCpEnd` 为 `legacy-doc-unsupported`；字段码在各 CP 区间内过滤；文本框复用 `legacy-doc-headers-footers-unsupported`，没有第 14 个原因码。
- `.xls`：`FILEPASS`、非白名单 BIFF5 codepage、记录数超限在 `loadXlsx()` 之前返回；`xlsx` 只在 `loadXlsx()` 内 `require`；`package.json` 为精确 tarball。读表走 `worksheet['!data']`，不走 `!ref`。
- `.ppt`：`offsetLastEdit !== 0` 返回 `legacy-ppt-incremental-unsupported` 且 `sections` 为空。
- `findCfbEntry` 去掉的是 `FullPaths[0]`，不是写死的 `Root Entry/`。
- 配置指纹重提只在 `trigger === 'rebind'`：同路径分支 [`sync-engine.ts:918`](../../../dsh-plugin-huaanwork/src/huaanwork-host/knowledge/sync-engine.ts#L918) 与大小写重命名分支 [`sync-engine.ts:1138`](../../../dsh-plugin-huaanwork/src/huaanwork-host/knowledge/sync-engine.ts#L1138)。启动、周期、手动对账不使用该触发器。

### 9.6 合入出口

1. 在预检中拒绝目录 left / right / child 越界与成环，使 `GK-I-1` 的兄弟互指样本在进入 `CFB.read` 之前返回 `corrupt-ole2`。
2. 为该样本补回归：预检原因与 `extractLegacyDocDocument` 的 `skipped` / `corrupt-ole2` 都要断言，并且调用必须在短时间内返回。不要只用 child 成环样本。
3. `GK-M-1` 可随手补上 DIFAT 终止哨兵，不作为本轮合入条件。
4. 修完后在最新提交上重跑一次完整 `env -u ELECTRON_RUN_AS_NODE corepack yarn check`。本轮没有新的全仓日志。

### 9.7 诚实边界

- `E2E-REAL` 仍 `BLOCKED`，全平台 `PACKAGED-PENDING` 不变。本轮没有用真实 Office 文件验证目录成环，样本是手写的最小 OLE2 头。
- OOM 计时取自 macOS arm64 + Node `v22.23.2` + `cfb@1.2.2`，256 MB 老生代上限。530 ms 是这次探针的观测值，不是门限。
- 子节点成环与越界下标在这次探针里已被异常接住。把它们写成与兄弟成环相同的无界循环，会和实测不符。
- 探针脚本在当次会话中执行，未入库。

### 9.8 校准复核与闭环修复（2026-12-02）

> 本节记录按 `/receiving-code-review` 对 §9.1–§9.7 每条结论进行源码对照、`cfb@1.2.2` / `xlsx@0.20.3` 源码核查、全量 16 份有效合成 OLE2 夹具 + 3 份本地真实样本不变量扫描及 256 MB Worker / 子进程现场探针反证后的校准结果、已落地修复与闭环门禁验证（保留 §9.1–§9.7 原文零修改，当前工作树基于 `aeacad52e3f415cc2e8a3a4597e73fdf833e8814` 未提交）。

#### 校准复核结论表

| 编号 | 复核结论 | 校准后定级 | 证据与处理 |
| :--- | :--- | :--- | :--- |
| `§9.1` / `§9.5` | **全部属实** | 基线确认 | 核实 `0aa38d88b5..aeacad52e3` 恰为 27 个提交、25 个文件、`18497 insertions(+), 9 deletions(-)`，`deepseek-harness/` 与 `src/client-huaanwork/` 零改动；`cfb@1.2.2` `build_full_paths`（`cfb.js:502-538`，与 `dist/cfb.js` 及 `xlsx.js:1731-1767` 一致）与 `sleuth_fat`（`cfb.js:556-569` / `xlsx.js:1785-1798`）源码相符；[sync-engine.ts:747-754](../../../dsh-plugin-huaanwork/src/huaanwork-host/knowledge/sync-engine.ts#L747-L754) `classifyFailure` 将 `worker-crashed` 归为 `record-error` 属实。 |
| `GK-I-1` | **核心结论成立，含 1 处局部不准确泛化与 3 处关键校准扩展** | Important（**已修复**） | 1. **核心 OOM 复现：** 自构造 1,536 B v3 左兄弟互指样本（`1.L=2, 2.L=1`，`type=2, size=0`，slot 3 `NOSTREAM`）通过旧版 `preflightOle2Container`（`{ ok: true }`），在 256 MB Worker 中 **540 ms** `JS heap out of memory`（与 Grok 530 ms 一致）；`1.L=1_000_000` 13 ms 抛 `Cannot read properties of undefined (reading 'L')`。<br>2. **纠正 Grok §9.3 / §9.7「子节点成环总被 `Invalid string length` 接住」的泛化：** 2 节点互指（`1.C=2, 2.C=1`）14 ms 抛 `Invalid string length` 仅因 `i=1` 位于环上导致 `FP[1]` 指数倍增；当低索引条目（slot 1，`dad[1]=5` via `6.L=1`）汇入高索引 `child` 环（`5.C=6, 6.C=5`）时，`build_full_paths`（`cfb.js:527-530`）线性拼接 ConsString `"b/a/b/a/..."`，**481 ms 即打爆 256 MB Worker `JS heap out of memory` 而不抛出异常**，子节点成环同样是真实 OOM 向量。<br>3. **校准扩展 A（`type === 0` 空槽指针兼容性与绕过）：** MS-CFB §2.6.1 允许未分配槽位全零填充，全部 16 份有效 OLE2 合成夹具（`generators.ts:114`）及 `buildMinimalV4Container`/`buildMiniStreamContainer` 尾部空槽均为 `L=0, R=0, C=0`（Office 与 SheetJS 写 `NOSTREAM`）。但 `build_full_paths`（`cfb.js:508-518`）仍遍历 `type === 0` 槽位，实测 `0.C=3, 1(type=0).L=2, 1.R=3, 2(type=0).L=1` 在 **568 ms** 打崩 256 MB Worker OOM。修法要求根 `0` 无兄弟（`L=R=NOSTREAM`），并要求 `type === 0` 槽仅允许 `L, R, C ∈ {0, NOSTREAM}`。<br>4. **校准扩展 B（全局图不变量）：** 在 [ole2-preflight.ts:224-325](../../../dsh-plugin-huaanwork/src/huaanwork-host/knowledge/extractors/ole2-preflight.ts#L224-L325) 拒绝非 `{0, 1, 2}` 类型、重复根、流带非 `NOSTREAM` 子指针、越界目标及 `inDegree > 1` 共享节点，并以 `inDegree === 0` 全部活跃条目为起点做迭代 DFS 验证 `visitedDirectoryCount === activeDirectoryEntries`，同时封死可达环与孤立非根环。<br>5. **校准扩展 C（同循环衍生非流非零 `size` 触发宿主 `SIGABRT`）：** 旧代码 `ole2-preflight.ts:216` 直接跳过 `type !== 2`，而 `cfb.js:647-662` 仅排除 `type === 5`，任何 `type === 1/0` 且 `size >= 4096` 仍会进入无防环检测的 `get_sector_list`（`cfb.js:572-587`）。实测 2,560 B v3 样本（`type=1, size=4096, start=3`，`fat[2]=3, fat[3]=3`）在 **504 ms** 直接触发 V8 `FatalProcessOutOfMemory` → **`SIGABRT` 杀掉父进程**。已按 MS-CFB §2.6.1/§2.6.3 强制 `type === 0/1` 的 `size === 0`（保持 v3 忽略高 32 位兼容，仅 `sectorShift === 12` 校验高 32 位）。<br>扫描 3 份本地真实样本（84 项 `.doc` 最大深度 6、`.xls`、根名 `R` 的 `.ppt`）、全部 16 份有效 OLE2 夹具与 SheetJS BIFF8 产出，上述不变量均 **0 异常**。 |
| `GK-M-1` | **分析属实，终止哨兵放宽兼容 `FREE_SECTOR`** | Minor（**已修复**） | 核对 `cfb@1.2.2` `sleuth_fat`（`cfb.js:556-569`）：`idx !== ENDOFCHAIN && idx !== FREESECT` 时即使剩余计数为 0 仍会多读一扇 DIFAT；但 `sleuth_fat`（`:558-560`）与本预检 `walkFatChain`（`ole2-preflight.ts:168`）均视 `END_OF_CHAIN`（`0xFFFFFFFE`）与 `FREE_SECTOR`（`0xFFFFFFFF`）为干净空链终止符。拒绝 Grok「仅允许 `0xFFFFFFFE`」的过严建议，在 [ole2-preflight.ts:124-147](../../../dsh-plugin-huaanwork/src/huaanwork-host/knowledge/extractors/ole2-preflight.ts#L124-L147) 统一校验 `difatTerminator`（`numDifatSectors === 0` 查 `firstDifatSector`，`> 0` 查末扇下一指针）必须为 `END_OF_CHAIN` 或 `FREE_SECTOR`。 |

#### 新增回归测试与证据同步

- **源码改动：** [ole2-preflight.ts](../../../dsh-plugin-huaanwork/src/huaanwork-host/knowledge/extractors/ole2-preflight.ts)（DIFAT 终止哨兵 `END_OF_CHAIN || FREE_SECTOR` 校验、根/流/存储/`type === 0` 指针与非流 `size === 0` 校验、`inDegree <= 1` 与全活跃森林迭代 DFS 无环校验）。
- **新增 5 条回归（[knowledge-legacy-office.spec.ts](../../../dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-legacy-office.spec.ts#L484-L661)）：**
  - `PRE-27`（1,536 B 左兄弟互指 `.doc`/`.xls`/`.ppt` 均 `< 500 ms` 返回 `skipped: corrupt-ole2`，覆盖右兄弟互指与 `type === 0` 兄弟互指）；
  - `PRE-28`（2 节点子节点环、低索引汇入高索引线性尾 `child` 环、越界下标 `1_000_000`、共享节点 `inDegree > 1`、孤立环、流带子指针、根带兄弟与重复根均 fail-closed）；
  - `PRE-29`（2,560 B `type === 1/0` 非零 `size` 指向 FAT 死循环收敛为 `corrupt-ole2`，同时验证 v3 存储脏高 32 位兼容放行与 v4 存储非零高 32 位拒绝）；
  - `PRE-30`（`numDifatSectors = 0` 非哨兵 `firstDifatSector = 2` 拒绝、`FREE_SECTOR` 放行，以及 110 FAT / 1 DIFAT 扇区链尾指针 `0` 拒绝 vs `END_OF_CHAIN` / `FREE_SECTOR` 放行）；
  - `PRE-31`（1,536 B 兄弟互指与 2,560 B 存储 FAT 死循环样本经真实 256 MB `ExtractionPool` 均干净返回 `ok: true, status: 'skipped', statusReason: 'corrupt-ole2'`，不崩溃不中止进程）。
- **逐行审计同步：** [boundary-audit.md](../../evidence/knowledge-m2-1/boundary-audit.md) 重锚全部 `ole2-preflight.ts` 引用（138 处 `file:line` 校验 0 越界、0 失效相对链接），更新 `EXTRA-1`/`EXTRA-2` 并新增 `EXTRA-7` 与 `PRE-27`–`PRE-31`。

#### 闭环后实测验证

1. **真实样本无头回归与定向验证：**
   - 本地 3 份非入库真实样本实跑：`一切的现在都孕育着未来.doc`（`3,106,816 B`）→ `preflight: { ok: true }`、`partial / legacy-doc-headers-footers-unsupported`（18 sections）；`勾稽关系规则_补充.xls`（`253,952 B`）→ `preflight: { ok: true }`、`indexed`（6 sections）；`Trade Service-Presentation.ppt`（`3,805,696 B`）→ `preflight: { ok: true }`、`indexed`（68 slides）。
   - 定向 3 个 knowledge spec（`knowledge-legacy-office` 143 + `knowledge-extractors` 21 + `knowledge-sync-engine` 20）→ **3 files / 184 passed**；`typecheck`（6 个工程）→ **EXIT:0**。
2. **全仓无头门禁（独跑，无并发 AA 门禁）：**
   - `env -u ELECTRON_RUN_AS_NODE corepack yarn check` → **EXIT:0**（完整日志见刷新后的 [final-check-postfix.log](../../evidence/knowledge-m2-1/final-check-postfix.log)，`3520` 行；按既有约定清理 tsdown 行 `522, 562` 处行尾空格并在日志头说明）：
     - `dsh-plugin-huaanwork` Vitest：`355 passed | 4 skipped (359)` files / **`5421 passed | 15 skipped (5436)`** tests；
     - 其余工作区 Vitest：`13/13 (303)`、`14/14 (244)`、`5/5 (88)`、`7/7 (112)`；全部 15 项 TAP 校验套件 **`# fail 0`**、`contract-types: 4 generated type files written`、`verify-licenses` 检查 `705 packages checked (10 bundled); 2 use notice-required licenses (LGPL-3.0-or-later)`。
   - 构建产物 `dsh-plugin-huaanwork/lib/huaanwork-host/knowledge/extraction-worker.js`（`119,710` 字节）：`disableAsarArchiveView(import.meta.url)`（`:3107`）紧邻先于 `blockOptionalCanvasAddon()`（`:3108`）；`loadXlsx()`（`:1795`）保持惰性 `require$1("xlsx")`（`:1796`）。
   - `git submodule status` 确认 `deepseek-harness/` 未修改（`1600d8a1e1`）；`git diff --check` 与 `corepack yarn check:whitespace` 均返回 `0`。
- **闭环后判定：Ready to merge: Yes。** 诚实边界维持不变（`E2E-REAL` BLOCKED、全平台 `PACKAGED-PENDING`、真实样本不入库）。
