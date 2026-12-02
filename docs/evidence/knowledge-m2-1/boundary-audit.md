# M2-1 旧版 Office 提取器逐行边界审计对照（`boundary-audit.md`）

> 交付物依据：[`docs/superpowers/plans/2026-11-25-knowledge-base-m2-0-legacy-office-report.md`](../../superpowers/plans/2026-11-25-knowledge-base-m2-0-legacy-office-report.md) §F 第 3 条；
> 必改项清单依据：[M2-1 计划 Global Constraints](../../superpowers/plans/2026-11-30-knowledge-base-m2-1-legacy-office-extractors.md)（7 处 spike 缺陷 + 1 项加密流顺序加固）。
>
> 审计对象：M2-1 实现并经四轮 Code Review 闭环修复（含初审 `I-1`–`I-3`/`F-1`–`F-4`/`M-1`–`M-5`、DeepSeek `DS-I-1`/Minors、Sonnet `SN-I-1`/`SN-I-2`/`SN-M-1`/`SN-M-9` 校准修复及 Grok `GK-I-1`（含校准扩展）/`GK-M-1` 校准修复）对齐当前代码状态。文中行号均与当前工作树源码逐行一致；
> 测试 ID 索引见 §4，执行入口为
> `corepack yarn workspace dsh-plugin-huaanwork test tests/huaanwork-host/knowledge-legacy-office.spec.ts tests/huaanwork-host/knowledge-extractors.spec.ts tests/huaanwork-host/knowledge-sync-engine.spec.ts`。

## 1. M2-0 报告 §F 第 3 条边界检查 → 生产位置 → 测试

| # | §F 第 3 条要求 | 生产实现（file:line） | 自动化测试 |
| --- | --- | --- | --- |
| F3-1 | 逐行审计所有偏移/长度计算，防溢出 | 共享非负减法边界 `inBounds`：`extractors/ole2-preflight.ts:38-41`；OLE2 扇区几何与分配：`ole2-preflight.ts:75-112`；`.doc` Clx/PlcfHdd/文本片：`extractors/legacy-doc.ts:134-161,173-222`；BIFF 记录头/载荷：`extractors/legacy-xls.ts:152-270`；PPT 8 字节记录头/载荷：`extractors/legacy-ppt.ts:141-154,163-176` | PRE-20（`inBounds` 溢出/负值/小数/非法整数）、PRE-02、DOC-08、XLS-09、PPT-15 |
| F3-2 | 分配前验长与预分配校验（记录数/片数/字节数硬上限） | FAT 条目：`ole2-preflight.ts:51,91-93`；目录条目与图/非流校验 `:52,186-193,229-325`；`MAX_CLX_BYTES = 16 MiB` / `MAX_GRPPRL_COUNT = 10_000` / `MAX_DOC_PIECES = 200_000` / `MAX_DOC_HDD_STORIES = 512` / `MAX_DOC_FIELD_DEPTH = 64` / `MAX_DOC_RAW_BYTES = 64 MiB` 与 `pieceTableRawBytes`/`expansionCap`：`legacy-doc.ts:49-59,178-201,231-238,485-488`；`MAX_BIFF_RECORDS = 500_000` / `MAX_XLS_MATERIALIZED_CELLS = 120_000` / `MAX_XLS_SST_STRINGS = 500_000`：`legacy-xls.ts:70-76,178,187-201,224-237,257-269`；`MAX_PPT_RECORDS = 100_000` / `MAX_PPT_DEPTH = 32` / `MAX_PERSIST_ENTRIES = 100_000`：`legacy-ppt.ts:49-53,172,257,358-362` | PRE-10、PRE-27、PRE-28、PRE-29、PRE-31、DOC-14（`r1-doc-oversized-record`）、DOC-29、DOC-32、DOC-33、XLS-09、XLS-18、XLS-19、XLS-20、PPT-18 |
| F3-3 | `cPersist >= 1` 多条目 | `readPersistDirectory` 严格 `[headerWord, offset_0 … offset_{cPersist-1}]`：`legacy-ppt.ts:242-264`；`cPersist < 1` fail-closed `:254` | PPT-08（`cPersist >= 2` 连续 id）、PPT-18 |
| F3-4 | 递归深度上限 | `MAX_PPT_DEPTH = 32` 在 `readRecordTree` 入口校验：`legacy-ppt.ts:357-364`；`collectSlideTexts` 不进入嵌套 `Slide`：`:315-334` | PPT-18 |
| F3-5 | `.doc` 校验链顺序：`encrypted` → `nFib` → `fastSave`，全部先于 `0x01AA` 变长头与 Clx 解析 | `legacy-doc.ts:463-478`（加密 `463-465`、`nFib` `466`、FastSave `467`、变长头 `468`、`readFibFields` `470-471`、表流 `473-475`、`parseDocPieces` `477-478`） | DOC-09（D3 fail-closed）、DOC-10（FastSave 先于受损 `fcClx/lcbClx`）、DOC-11（FastSave 先于 `0x01AA`） |
| F3-6 | Word 字段码 `\x13 … \x14 … \x15` 过滤 | 流式 `decodeNormalizedCpSpan`（嵌套字段栈 + `hiddenCount` + `MAX_DOC_FIELD_DEPTH = 64`、未闭合隐藏字段判定 `malformedField`、`\r\n` 折叠、UTF-16 代理对边界与规范化输出计字节）：`legacy-doc.ts:246-393`；`buildFileSections` 有界窗口回找换行 `:396-420`；正文与各 `PlcfHdd` story 分别按自身 CP 区间解码：`:491-494,540-550` | DOC-21、DOC-30、DOC-31、DOC-32、DOC-33 |
| F3-7 | 全格式统一 `maxDocTextBytes` 截断（显式含 `.ppt`） | `.doc` 流式按规范化可见输出计量 `maxDocTextBytes` + `applySectionTextBudget` 兜底：`legacy-doc.ts:246-393,491,538-551,579-586`；`.xls` BIFF 预检动态 `sheetRows` 预算 + `dense` 流式行预算 + `truncateToUtf8Bytes`：`legacy-xls.ts:257-383,418-438`（`headerRow` `:357-359`、预算判定 `:366`、`truncateToUtf8Bytes` `:367`、`rowTruncated` `:430`）；`.ppt` `usedBytes > budget` 早停与单 atom 截断 + 预算裁剪：`legacy-ppt.ts:294,306,390,487-495` | DOC-22、DOC-30、DOC-31、XLS-12、XLS-16、XLS-17、XLS-18、XLS-19、PPT-19、PPT-22、MAT-02、MAT-03 |
| F3-8 | `PlcfHdd` 页眉页脚边界与 `partial: legacy-doc-headers-footers-unsupported` 触发 | `legacy-doc.ts:504-586`（`storyBase + ccpHdd` 上界 `506`、`lcbPlcfHdd >= 32` 门槛 `509`、`MAX_DOC_HDD_STORIES = 512` `519-522`、每 story 端点单调与越界校验 `525-533`、story 字段码异常降级 `547-550`、`previousEnd` 覆盖终值校验 `564-566`、缺/退化 `PlcfHdd` `567-569`、文本框 `573`）、状态/原因合成 `580-586` | DOC-04、DOC-05、DOC-06、DOC-07、DOC-23、DOC-24、DOC-25、DOC-26、DOC-27、DOC-28、DOC-33 |
| F3-9 | `.xls` 保留有界 OLE2 + BIFF 记录长度 + `FILEPASS` 预检，畸形流绝不进 `XLSX.read` | 容器预检与优先序选流 `legacy-xls.ts:390-407`；`FILEPASS`/`BOF`/记录越界/`MAX_BIFF_RECORDS`/`MAX_XLS_SST_STRINGS`/`MAX_XLS_MATERIALIZED_CELLS`/BIFF5 codepage：`legacy-xls.ts:152-270`；预检通过后才 `loadXlsx()`：`:417-428` | XLS-05、XLS-07、XLS-09、XLS-10、XLS-20 |

## 2. Global Constraints 8 项必改项（7 处 spike 缺陷 + 1 项加密流顺序加固）

| # | 必改项 | 生产实现（file:line） | 自动化测试 |
| --- | --- | --- | --- |
| FIX-1 | 不得硬编码 `512 + sector * sectorSize`；扇区越界不得写成 `sector > maxSector`（差一越界） | 统一扇区公式 `(sector + 1) * sectorSize` 且 `claimSector` 用 `sector >= maxSectors` 拒绝：`ole2-preflight.ts:106-112`；v3/v4 `sectorShift` 9/12：`:81-84`；`miniStreamCutoffSize !== 4096` 提前拒绝：`:95-98` | PRE-07（v4 4096B 扇区正路径）、PRE-09（目录扇区恰越界一格 fail-closed）、PRE-25 |
| FIX-2 | FAT 扇区数必须有显式 `MAX_FAT_ENTRIES` 硬上限，而非仅按文件体积隐式受限 | `MAX_FAT_ENTRIES = 500_000`：`ole2-preflight.ts:51`；`maxFatSectors` 与声明值比较：`:91-93`；扁平 FAT 特殊值校验：`:152-164` | PRE-10（500k 条目硬上限）、PRE-08 |
| FIX-3 | 短 FIB 的真实 Word 2.0/6.0/95（`wIdent` `0xa5db`/`0xa5dc`）不得被误判 `corrupt-ole2`；基础头只需 32 字节 | `FIB_BASE_HEADER_BYTES = 32`：`legacy-doc.ts:45,444-446`；`wIdent` 分流（预 97 分支先于 `0x01AA`）：`:453-458` | DOC-15（两个 `wIdent`）、DOC-16（预 97 加密）、DOC-12（<32 字节仍 `corrupt-ole2`） |
| FIX-4 | 必须先检查 `fastSave` 再调 `parseClx`（紧随 `encrypted` 与 `nFib` 之后） | `legacy-doc.ts:463-478` | DOC-09、DOC-10、DOC-11 |
| FIX-5 | 缺失 Word 字段码过滤与 `partial: legacy-doc-headers-footers-unsupported` 降级 | 流式 `decodeNormalizedCpSpan`：`legacy-doc.ts:246-393`；页眉页脚/文本框/退化 `PlcfHdd` 降级与原因 `:504-586` | DOC-21、DOC-30、DOC-32、DOC-33、DOC-05、DOC-06、DOC-07、DOC-23、DOC-24、DOC-25、DOC-26、DOC-27、DOC-28 |
| FIX-6 | `.xls` 超过 `MAX_RECORDS` 必须 fail-closed（不得 `malformed: false` 静默停扫），且校验 BIFF5 codepage 白名单 | `records > maxRecords → BIFF_MALFORMED`：`legacy-xls.ts:177-178`；`SUPPORTED_BIFF5_CODEPAGES = {936}` 与 globals EOF 后复核：`:113,205-224,251-256` | XLS-09（500_001 条显式失败）、XLS-03（437/950/1200/1252/65001/9999）、XLS-04（无 CODEPAGE） |
| FIX-7 | `.ppt` 必须统一 `maxDocTextBytes` 截断、读取 `SlideListWithText`（`recInstance === 0`）占位符并校验 `encryptSessionPersistIdRef` | 占位符与 `Slide` 子树合并去重及 `seenSlideOffsets` 去重：`legacy-ppt.ts:371-433`（换行规范 `:267-284`）；`encryptSessionPersistIdRef !== 0 → encrypted`：`:217-222`；预算早停与裁剪：`:390,487-495` | PPT-01、PPT-02、PPT-03、PPT-13、PPT-19、PPT-20、PPT-21、PPT-22 |
| FIX-8 | 加密流顺序加固：打开 CFB 后先查 `EncryptionInfo` / `EncryptedPackage`（`.ppt` 另含 `EncryptedSummary`），再判主文档流缺失，防止加密 OOXML-in-OLE2 误报 `legacy-office-container-mismatch` | 共享 `readCfbContainer` / `isCfbStream`：`ole2-preflight.ts:358-389`；`.doc`：`legacy-doc.ts:430-437`；`.xls`：`legacy-xls.ts:393-400`；`.ppt`：`legacy-ppt.ts:91,449-456` | PRE-26、DOC-18、XLS-06、PPT-11、PPT-10（`EncryptedSummary`）、PPT-12（headerToken `0xf3d1c4df`）、PPT-13（`encryptSessionPersistIdRef`） |

## 3. 追加审计项（Task 6 Step 4 专项）

| # | 审计项 | 生产实现（file:line） | 自动化测试 |
| --- | --- | --- | --- |
| EXTRA-1 | **FAT/DIFAT 精确数量与终止哨兵**：声明 FAT 扇区数必须与 header 109 项 + DIFAT 链收集到的 id 数完全一致，每个 FAT/DIFAT 扇区只被认领一次，且 DIFAT 链首/尾终止指针必须为 `END_OF_CHAIN` 或 `FREE_SECTOR`（防 `cfb@1.2.2` `sleuth_fat` 越链多读） | `ole2-preflight.ts:116-148`（header DIFAT `116-123`、DIFAT 链 `124-144`、DIFAT 终止哨兵 `145-147`、精确相等 `148`）；扇区重复认领 `:106-112` | PRE-08、PRE-11、PRE-30 |
| EXTRA-2 | **miniFAT/MiniStream 正负路径与 v3/v4 高 32 位**：正路径接受 128 字节 mini 流与 v3 脏高 32 位（含 storage/stream）；负路径拒绝 v4 非零高 32 位、miniFAT 自环、MiniStream 根链短于声明、mini 链短于声明、miniFAT 链短于声明扇区数、mini 扇区越出 MiniStream 范围 | `ole2-preflight.ts:195-209`（root MiniStream 扩展，共享 `hasUnexpectedHighSize` v4 校验 `:201-203`）、`211-222`（miniFAT 载入）、`264-296`（storage/stream v4 高 32 位校验 `:265` 与 mini 扇区所有权/链长 `:279-296`） | PRE-12（正）、PRE-13、PRE-14、PRE-15、PRE-16、PRE-17、PRE-23、PRE-24、PRE-29 |
| EXTRA-7 | **目录红黑树/子树无环 forest 与非流零尺寸（Grok §9 `GK-I-1` 及校准扩展）**：拒绝目录兄弟/子节点（含 `type === 0` 空槽非 `0/NOSTREAM` 指针、越界下标、重复入度 `inDegree > 1`、孤立/线性尾子节点环、流自带子指针、根带兄弟、重复根及非法类型）；同时拒绝 `type === 0/1` 携带非零 `size` 以阻断 `cfb` `read_directory` 走 `get_sector_list` 无防环 FAT 死循环导致 V8 `SIGABRT` | `ole2-preflight.ts:229-276,299-325`（根兄弟与边登记 `229-243`、`type === 0` 兼容校验 `254-262`、`type === 1/2` 与非流 `size === 0` 校验 `264-275`、全局 `inDegree === 0` 迭代 DFS 无环校验 `299-325`） | PRE-27、PRE-28、PRE-29、PRE-31 |
| EXTRA-3 | **`.doc` `ccpText`/片表展开、`PlcfHdd` 上下界与有界分段/字段**：`ccpText` 超过片表末尾跳过；片表展开总字节超 `min(max(WordDocument*2, 20 MiB), 64 MiB)` 直接跳过；字段嵌套深度超 `MAX_DOC_FIELD_DEPTH = 64` 或正文未闭合隐藏字段返回 `legacy-doc-unsupported`；`buildFileSections` 限定在 `[start + 1000, end)` 窗口回找换行；`ccpHdd > 0` 要求 `lcbPlcfHdd >= 32` 且单调有界、`previousEnd` 覆盖至 `ccpHdd - 1..ccpHdd`（仅含分隔 story `0..5` 的空页眉文档保持 `indexed`），越界/残缺/字段异常 story 降级 `partial` 且保留正文 | `legacy-doc.ts:482`（`ccpText > lastCpEnd`）、`485-488`（`expansionCap`）、`332-339,359,492-494`（字段深度与未闭合隐藏字段 fail-closed）、`404-410`（有界换行回扫）、`506`（`storyBase + ccpHdd > lastCpEnd`）、`509`（`lcbPlcfHdd >= 32`）、`519-533`（story 上限与边界）、`547-550`（story 字段降级）、`564-566`（`previousEnd` 终值覆盖） | DOC-08、DOC-05、DOC-07、DOC-23、DOC-24、DOC-25、DOC-26、DOC-27、DOC-28、DOC-29、DOC-31、DOC-32、DOC-33 |
| EXTRA-4 | **`.ppt` 整流记录头扫描**：进入 `CurrentUserAtom`/persist 子树之前，从 `PowerPoint Document` offset 0 起只校验记录边界（覆盖 persist 子树外的畸形记录），不读任何文本原子、不跟随历史 persist 引用 | `scanPptRecordHeaders`：`legacy-ppt.ts:163-176`；调用点先于 `readCurrentUserAtom`：`:464-466` | PPT-15（offset 0 超大记录）、PPT-06（历史顶层原子文本不得复活） |
| EXTRA-5 | **SheetJS 惰性加载**：模块顶部只创建 `createRequire` 与缓存 loader，OLE2/BIFF/`FILEPASS`/codepage/SST/单元格预算预检全部通过后才 `require('xlsx')` | `legacy-xls.ts:55-64`（顶部 `xlsxModule` 未初始化）、`:417-428`（预检后才 `loadXlsx()`） | XLS-10（readSpy：全部预检拒绝输入零 `XLSX.read`，预检干净样本恰 1 次）、XLS-20 |
| EXTRA-6 | **SheetJS 全阶段异常分类、`dense` 物化预算与流式稀疏读取**：预检统计 SST 去重数（≤ `500_000`）及各行真实单元格数，超 `MAX_XLS_MATERIALIZED_CELLS = 120_000` 注入精确 `sheetRows` 并在 256 MB Worker 内触发 `text-truncated`（首行超限 fail-closed）；以 `dense: true, cellText: false` 读表并直读 `worksheet['!data']`，消除 `SparseCell[]` 堆放大；惰性加载、`read`、`readDenseRowLine`、`readWorkbookText` 任一阶段抛错均收敛为 `skipped: legacy-xls-unsupported`，绝不被分派层兜底改写为 `extract-failed` | 单一局部 `try/catch`：`legacy-xls.ts:416-441`；共享 `readCfbContainer` 分类独立于 `:393-394`（`ole2-preflight.ts:273-279`）；SST 与逐行单元格计数/动态 `sheetRows` `:187-201,224-237,257-269`；`dense: true`/`cellText: false`/直读 `!data` `:272-383,418-438` | XLS-11（`XLSX.read` 抛错 → `legacy-xls-unsupported`）、XLS-10、XLS-16、XLS-17、XLS-18、XLS-19、XLS-20 |

## 4. 测试用例 ID 索引

测试文件：
`L` = `dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-legacy-office.spec.ts`
`E` = `dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-extractors.spec.ts`
`S` = `dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-sync-engine.spec.ts`

| ID | 文件 | 用例标题（`describe > it`，参数化用例列出实参） |
| --- | --- | --- |
| PRE-01 | L | OLE2 container preflight > `classifies disguised container <id> as legacy-office-container-mismatch`（`m1-rtf` / `m1-html` / `m1-ooxml`） |
| PRE-02 | L | OLE2 container preflight > `rejects corrupt OLE2 container <id>`（`d4-truncated-ole2-doc` / `p3-corrupt-ole2-ppt` / 六个 sector-loop/overlap） |
| PRE-03 | L | OLE2 container preflight > `accepts valid OLE2 container <id>`（`d1-standard` / `x1-biff8` / `p1-current-slides`） |
| PRE-04 | L | `rejects an unsupported sectorShift` |
| PRE-05 | L | `rejects an invalid mini sector shift` |
| PRE-06 | L | `rejects a stream whose declared size exceeds its FAT chain` |
| PRE-07 | L | `accepts a minimal OLE2 v4 container with 4096-byte sectors` |
| PRE-08 | L | `rejects a FAT sector count that does not exactly match the DIFAT` |
| PRE-09 | L | `rejects a directory sector exactly one past the last legal sector` |
| PRE-10 | L | `rejects FAT sectors beyond the explicit 500k-entry hard cap` |
| PRE-11 | L | `rejects a firstDifatSector chain that ends before the declared DIFAT count` |
| PRE-12 | L | `accepts a small stream stored in the miniFAT MiniStream` |
| PRE-13 | L | `rejects a miniFAT chain that loops onto itself` |
| PRE-14 | L | `rejects a MiniStream chain shorter than the declared root size` |
| PRE-15 | L | `rejects a mini sector chain shorter than the declared stream size` |
| PRE-16 | L | `rejects a miniFAT chain shorter than its declared sector count` |
| PRE-17 | L | `rejects a mini sector chain that leaves the MiniStream extent` |
| PRE-18 | L | CFB entry lookup > `matches stream names case-insensitively after stripping the Root Entry prefix` |
| PRE-19 | L | CFB entry lookup > `returns undefined instead of throwing when FullPaths and FileIndex disagree` |
| PRE-20 | L | OLE2 bounds helper > `bounds offsets and sizes without overflowing` |
| PRE-21 | L | status reasons > `locks the 13 legacy Office status reasons in plan order` |
| PRE-22 | L | CFB entry lookup > `finds streams when the root storage is not named "Root Entry" (real .ppt root "R")` |
| PRE-23 | L | OLE2 container preflight > `ignores dirty high 32 bits of a v3 stream size` |
| PRE-24 | L | OLE2 container preflight > `rejects a non-zero high 32-bit stream size on an OLE2 v4 container` |
| PRE-25 | L | OLE2 container preflight > `rejects a mini stream cutoff other than 4096 before CFB parses it` |
| PRE-26 | L | CFB entry lookup > `shares readCfbContainer, priority lookup, stream type guard and buffer normalization` |
| PRE-27 | L | OLE2 container preflight > `rejects directory sibling cycles (GK-I-1 left/right/type-0) before CFB.read OOMs` |
| PRE-28 | L | OLE2 container preflight > `rejects directory child cycles (including linear-tail OOM), OOB links, shared nodes and invalid types` |
| PRE-29 | L | OLE2 container preflight > `rejects non-stream directory entries with non-zero stream sizes and preserves v3/v4 storage sizeHigh rules` |
| PRE-30 | L | OLE2 container preflight > `validates DIFAT terminating sentinels (GK-M-1) while accepting both ENDOFCHAIN and FREESECT` |
| PRE-31 | L | OLE2 container preflight > `rejects directory sibling cycles and storage FAT loops in the 256 MB ExtractionPool without crashing` |
| DOC-01 | L | `.doc` > `D1: extracts UTF-16LE and 8-bit body pieces with file coordinates` |
| DOC-02 | L | `.doc` > `decodes compressed bytes <bytes> via the MS-DOC mapping, never GBK`（`0x80` / `0x81` / `0x92 0x31 0x5f` / `0x9f`） |
| DOC-03 | L | `.doc` > `maps the complete 0x80..0x9F table end-to-end` |
| DOC-04 | L | `.doc` > `D2: extracts body, Word table cells, header and footer stories` |
| DOC-05 | L | `.doc` > `degrades to headers-footers-unsupported when ccpHdd > 0 but PlcfHdd is missing` |
| DOC-06 | L | `.doc` > `degrades to headers-footers-unsupported when textbox stories exist` |
| DOC-07 | L | `.doc` > `keeps the body and other stories when one PlcfHdd story ends past the decoded text` |
| DOC-08 | L | `.doc` > `skips when ccpText exceeds the decoded piece text instead of short-reading` |
| DOC-09 | L | `.doc` > `rejects FastSave D3 fail-closed` |
| DOC-10 | L | `.doc` > `checks FastSave before damaged fcClx/lcbClx bounds` |
| DOC-11 | L | `.doc` > `checks FastSave before the 0x01AA variable FIB header` |
| DOC-12 | L | `.doc` > `returns corrupt-ole2 for a WordDocument shorter than the 32-byte FIB base header` |
| DOC-13 | L | `.doc` > `returns corrupt-ole2 for a zero-size WordDocument stream without throwing` |
| DOC-14 | L | `.doc` > `classifies fixture <id> as skipped:<reason>`（`d4-encrypted-doc`/`encrypted`、`r1-word-6-or-95`/`legacy-doc-version-unsupported`、`r1-doc-oversized-record`/`legacy-doc-unsupported`） |
| DOC-15 | L | `.doc` > `rejects pre-97 wIdent 0x<hex> as version-unsupported below 0x01AA`（`0xa5db` / `0xa5dc`） |
| DOC-16 | L | `.doc` > `rejects an encrypted pre-97 WordDocument as encrypted` |
| DOC-17 | L | `.doc` > `rejects an unknown wIdent as corrupt-ole2` |
| DOC-18 | L | `.doc` > `returns encrypted for an OLE2 encrypted package before looking for WordDocument` |
| DOC-19 | L | `.doc` > `returns container-mismatch when the WordDocument stream is absent` |
| DOC-20 | L | `.doc` > `maps preflight failures before any CFB parse` |
| DOC-21 | L | `.doc` > `filters nested Word field codes after CP slicing` |
| DOC-22 | L | `.doc` > `truncates to maxDocTextBytes without splitting UTF-8 characters` |
| DOC-23 | L | `.doc` > `degrades to headers-footers-unsupported when ccpHdd > 0 but PlcfHdd describes zero stories` |
| DOC-24 | L | `.doc` > `degrades when a PlcfHdd story ends past ccpHdd` |
| DOC-25 | L | `.doc` > `degrades when PlcfHdd is too short to reach the header stories` |
| DOC-26 | L | `.doc` > `degrades when PlcfHdd covers the header but not the declared ccpHdd footer` |
| DOC-27 | L | `.doc` > `degrades when ccpHdd = 1 and lcbPlcfHdd = 12 cannot hold the 6 separator CPs` |
| DOC-28 | L | `.doc` > `keeps indexed status when PlcfHdd separators cover ccpHdd and header/footer stories are empty` |
| DOC-29 | L | `.doc` > `rejects piece tables that reuse one byte range beyond the expansion cap` |
| DOC-30 | L | `.doc` > `counts maxDocTextBytes after filtering field instructions and preserves surrogate pairs and CRLF` |
| DOC-31 | L | `.doc` > `splits a 5 MB no-newline .doc in bounded linear time` |
| DOC-32 | L | `.doc` > `rejects deeply nested Word field codes fail-closed without exhausting Worker heap` |
| DOC-33 | L | `.doc` > `rejects unclosed hidden body fields while preserving header-story downgrade and budget truncation` |
| XLS-01 | L | `.xls` > `X1: extracts BIFF8 sheets with sheet locators, header rows, cached formula values and SST CONTINUE text` |
| XLS-02 | L | `.xls` > `X2: extracts the locked BIFF5 codepage 936 workbook without mojibake` |
| XLS-03 | L | `.xls` > `rejects BIFF5 codepage <n> fail-closed instead of guessing a transcoding`（437 / 950 / 1200 / 1252 / 65001 / 9999） |
| XLS-04 | L | `.xls` > `rejects a BIFF5 workbook with no CODEPAGE record before the first EOF` |
| XLS-05 | L | `.xls` > `X3-encrypted-xls: classifies a FILEPASS workbook as encrypted` |
| XLS-06 | L | `.xls` > `classifies an EncryptionInfo/EncryptedPackage-only OLE2 as encrypted, not container-mismatch` |
| XLS-07 | L | `.xls` > `validates the Workbook stream SheetJS parses, not the container-order-first Book stream` |
| XLS-08 | L | `.xls` > `classifies oversized BIFF record fixture <id> as legacy-xls-unsupported`（`x3-oversized-or-malformed-record` / `r1-xls-oversized-record`） |
| XLS-09 | L | `.xls` > `fails closed once the BIFF record count exceeds MAX_BIFF_RECORDS (500_001 records)` |
| XLS-10 | L | `.xls` > `never feeds encrypted, malformed or unsupported-codepage streams to XLSX.read` |
| XLS-11 | L | `.xls` > `classifies any SheetJS-phase failure as legacy-xls-unsupported, never extract-failed` |
| XLS-12 | L | `.xls` > `X3-text-limit: truncates streaming sections at the byte budget and keeps sheet coordinates` |
| XLS-13 | L | `.xls` > `classifies disguised <id> payload as legacy-office-container-mismatch`（`m1-rtf` / `m1-html` / `m1-ooxml`） |
| XLS-14 | L | `.xls` > `classifies corrupt OLE2 fixture <id> as corrupt-ole2`（`r1-xls-sector-loop` / `r1-xls-sector-overlap`） |
| XLS-15 | L | `.xls` > `returns container-mismatch when neither Workbook nor Book stream exists` |
| XLS-16 | L | `.xls` > `keeps real cells when DIMENSIONS claims a huge empty grid` |
| XLS-17 | L | `.xls` > `streams wide sparse rows without tab-padding col gaps or exceeding budget in headerRow` |
| XLS-18 | L | `.xls` > `extracts a 20,000 x 20 (400k-cell) .xls inside the 256 MB ExtractionPool without OOM` |
| XLS-19 | L | `.xls` > `bounds multi-sheet BIFF8 workbooks via dynamic cumulative sheetRows` |
| XLS-20 | L | `.xls` > `fails closed before XLSX.read when SST strings exceed cap or row 0 exceeds cell budget` |
| PPT-01 | L | `.ppt` > `P1: indexes both current slides with per-slide SlideListWithText/Slide dedupe` |
| PPT-02 | L | `.ppt` > `extracts SlideListWithText placeholder atoms when the Slide subtree carries no text` |
| PPT-03 | L | `.ppt` > `keeps a distinct placeholder title and Slide textbox text in order` |
| PPT-04 | L | `.ppt` > `ignores SlideListWithText lists whose recInstance is not 0 (notes/master lists)` |
| PPT-05 | L | `.ppt` > `P2: refuses an incremental-save chain instead of resurrecting deleted slides` |
| PPT-06 | L | `.ppt` > `collects no text from historical top-level atoms outside the current persist directory` |
| PPT-07 | L | `.ppt` > `follows the dynamic docPersistIdRef instead of hardcoding persist id 1` |
| PPT-08 | L | `.ppt` > `decodes one PersistDirectoryAtom entry covering consecutive ids (cPersist >= 2)` |
| PPT-09 | L | `.ppt` > `widens TextBytesAtom bytes to UTF-16 with a zero high byte` |
| PPT-10 | L | `.ppt` > `P3-encrypted-ppt: classifies the encrypted fixture as encrypted` |
| PPT-11 | L | `.ppt` > `classifies an EncryptionInfo/EncryptedPackage-only OLE2 as encrypted without a PowerPoint Document stream` |
| PPT-12 | L | `.ppt` > `classifies CurrentUserAtom.headerToken 0xF3D1C4DF as encrypted without any encryption stream` |
| PPT-13 | L | `.ppt` > `classifies UserEditAtom.encryptSessionPersistIdRef !== 0 as encrypted without any encryption stream` |
| PPT-14 | L | `.ppt` > `classifies corrupt OLE2 fixture <id> as corrupt-ole2`（`p3-corrupt-ole2-ppt` / `r1-ppt-sector-loop` / `r1-ppt-sector-overlap`） |
| PPT-15 | L | `.ppt` > `R1-ppt-oversized-record: rejects the oversized record header at stream offset 0` |
| PPT-16 | L | `.ppt` > `returns legacy-ppt-unsupported when the Current User stream is absent` |
| PPT-17 | L | `.ppt` > `returns legacy-ppt-unsupported (not container-mismatch) for legal OLE2 without a PowerPoint Document stream` |
| PPT-18 | L | `.ppt` > `fails closed when container nesting exceeds MAX_PPT_DEPTH (32)` |
| PPT-19 | L | `.ppt` > `truncates slide sections at maxDocTextBytes while keeping slide locators` |
| PPT-20 | L | `.ppt` > `rejects a SlideListWithText that repeats one slide offset` |
| PPT-21 | L | `.ppt` > `normalizes paragraph and vertical-tab breaks inside a text atom` |
| PPT-22 | L | `.ppt` > `reports text-truncated when slide 1 hits exact byte budget and slide 2 follows` |
| MAT-01 | L | matrix > `locks 30 unique manifest samples and the four narrowed sample ids` |
| MAT-02 | L | matrix > `matches manifest status/statusReason/text/locator/sha256 for all 30 samples via extractFromBuffer` |
| MAT-03 | L | matrix > `matches manifest status/statusReason/text/locator/sha256 for all 30 samples through a real ExtractionPool worker` |
| MAT-04 | L | matrix > `exercises all 13 LEGACY_OFFICE_STATUS_REASONS values with the production dispatch` |
| MAT-05 | L | matrix > `re-exports the three extractors, the reason tuple and LegacyOfficeExtractionInput from the dispatch module` |
| MAT-06 | L | matrix > `changes the extract config fingerprint from m1-v1 to m2-v1 (fingerprint-only proof)` |
| DSP-01 | E | `dispatches .doc/.xls/.ppt to the M2-1 legacy extractors instead of unsupported-format` |
| SYN-01 | S | `re-extracts M1-era legacy Office rows only through hashProbe or rebuildIndex (spec §6.3)` |
| SYN-02 | S | `re-extracts config-fingerprint drift rows only on rebind, never on a normal sync (owner ruling §6.4)` |
| SYN-03 | S | `enforces spec defaults (1 worker, capped at 2, 60s timeout, 256 MB heap) and classifies cloud placeholders` |
| SYN-04 | S | `re-extracts a case-only rename on rebind when the extract config hash drifted` |

### 4.1 分派接入对照

| 接入点 | 生产位置 | 测试 |
| --- | --- | --- |
| `.doc` / `.xls` / `.ppt` 分派分支（位于既有 `try` 内、`.pdf` 之后、`catch` 之前） | `extractors/index.ts:106-114` | DSP-01、MAT-02、MAT-03 |
| 再导出 `LEGACY_OFFICE_STATUS_REASONS` / 三个提取函数 / `LegacyOfficeExtractionInput` | `extractors/index.ts:152-155` | MAT-05 |
| 指纹 `m1-v1 → m2-v1` 纯函数 | `extractors/extract-config.ts:33-41` + `types.ts:21` | MAT-06 |
| §6.4 重绑配置指纹分支（仅 `trigger === 'rebind'`，含大小写重命名） | `sync-engine.ts:918-925,1138-1140`；重绑对账入口 `:1575`；`hashProbe` 短路/完整重提 `:793,812-817`；计数 `:859` | SYN-02、SYN-04、SYN-01 |
| 普通同步门闩不变（`size + mtimeMs`） | `sync-engine.ts:901-902` | SYN-01、SYN-02 |

### 4.2 打包冒烟代码（`PACKAGED-PENDING`）

`dsh-plugin-huaanwork/src/packaged-runtime-smoke.ts` 的三份固定断言只交付**代码**，由 electron-builder
`afterAllArtifactBuild` → `verify-electron-fuses.ts` 拉起，`corepack yarn check`
不执行它；本轮未运行 `package:dir`，任何平台都不得宣称打包 `PASS`。

| 冒烟项 | 生产位置 | 断言 |
| --- | --- | --- |
| Base64 常量（`d1-standard` 9,728 B / `x1-biff8` 5,632 B） | `packaged-runtime-smoke.ts:138-144,277`（长度/SHA 常量 `:138-141`、`LEGACY_SMOKE_DOC_BASE64` `:144`、`LEGACY_SMOKE_XLS_BASE64` `:277`） | 写盘后长度 + SHA-256 复核 `:454-465`；`legacy-smoke.ppt` 恰为 8 字节 `4e4f545f4f4c4532` `:468-470`（辅助 `sha256Hex` `:547-549`、`isSheetLocator` `:552-560`） |
| `.doc` → `indexed` + `legacy-doc-file-coordinates` + `D1_当前正文_UTF16LE` / `D1_当前正文_8BIT` | `:486-495` | 打包态 `cfb` 与 `.doc` 分支真实执行 |
| `.xls` → `indexed`、无自有 `statusReason`、`X1_SST_CONTINUE_中文_完整`、`中文表` 1..3 sheet 坐标 | `:497-506` | 打包态 `xlsx` CommonJS 真实加载执行 |
| `.ppt` → `skipped: legacy-office-container-mismatch` + 0 sections | `:509-514` | 仅验证分派与容器失败边界 |
| 退场预算只覆盖 `Promise.allSettled([storage.dispose(), pool.dispose()])`（`disposeMs < 1_000`） | `:519-521,522-532` | 三份提取与 `cfb`/`xlsx` 加载不计入该预算；无新增加载时长门禁 |

## 5. 诚实边界与未覆盖项

- **`E2E-REAL`（规格 §11.2）仍为 `BLOCKED`**：30 个样本全部是 `E2E-SYNTHETIC`（`generators.ts` 纯 TypeScript 生成，无真 Office 产物）。真实中文 `.doc`/`.xls`/`.ppt`（含真加密、多版本、复杂页眉页脚/文本框、PPT 占位符、FastSave/增量 PPT）须在隔离 Office VM 中按 §11.2 验收；本审计不得被读作真机实证。
- **`PACKAGED-PENDING`（全部平台）**：`win32/x64`、`darwin/x64`、`darwin/universal`、`darwin/arm64`、`linux/x64`、`linux/arm64` 均未在本轮执行打包冒烟与体积增量核对（`addedFiles <= 1,500`、`addedBytes <= 134,217,728`、`removedFiles = 0`、`nativeViolations = []`）。`smokeKnowledgeWorkers` 的 M2-1 段仅为源码扩展。
- **SheetJS 惰性加载与 `dense` 物化保护**：仓库未单设“模块加载顺序”断言；证据是模块顶部只登记 loader（`legacy-xls.ts:55-64`）+ `XLSX.read` spy 证明全部预检拒绝输入零读取（XLS-10、XLS-20）。XLS-11 用 `XLSX.read` 抛错直接覆盖“加载后任一阶段异常”的收敛路径，XLS-16/XLS-17 分别验证忽略 `DIMENSIONS` 与无 `\t\t` 填充的流式稀疏预算，XLS-18/XLS-19/XLS-20 验证 256 MB Worker 40 万格不 OOM、跨表累计 `sheetRows` 动态约束及 SST/首行硬上限 fail-closed。
- **`legacy-doc-headers-footers-unsupported` 的文案**：M2-1 只钉住 13 个机器常量；中文可读映射与 `KnowledgeBaseView.tsx` 视觉原因统一留待 M2-2 Task 6（本计划零前端改动）。
- **§6.3 不悄悄重跑**：普通/启动/防抖/周期/手动/恢复对账仍只以 `size + mtimeMs` 为门闩（`sync-engine.ts:901-902`；SYN-01/SYN-02 均先断言非重绑不重提）；配置漂移只在重绑（`:918-925,1138-1140`）、`rebuildIndex`（SYN-01(c)）或文件元数据变化后的 `hashProbe`（SYN-01(b)）路径重提。
- **BIFF 尾部零填充容忍（有意放宽，已回填计划）**：`preflightBiffStream` 对尾部不足 4 字节且全为零的 CFB 扇区垫齐容忍退出（`legacy-xls.ts:170-247`），非零残留或零记录仍 fail-closed；与计划字面「任一越界即 unsupported」的偏差为安全等价的鲁棒性放宽，已在计划 Task 4 Step 3 注明（A-M1）。
- **非标准根存储名（真实样本测出并修复）**：MS-CFB 根存储名实现自定义；一份真实 .ppt 根名为 `R`，`findCfbEntry` 剥离实际根路径 `FullPaths[0]`（`ole2-preflight.ts:336-352`，提交 `c4a78eda1c`），回归 PRE-22。四份真实样本无头直跑：.xls `indexed`（6 表）/ .doc `partial`（正文保留、页眉页脚降级）/ .ppt `indexed`（68 slides）/ .pdf `partial`（mixed，329 页）；真实样本按隐私裁定不入库，§11.2 全真机 `E2E-REAL` 仍 BLOCKED。
- **测试 seam 登记**：`sync-engine.ts:210,1328,1562,1994` 的 `caseSensitivePinned` 为测试钩子（生产初始化 `false`、仅测试置 `true`），重绑时跳过大小写重探；生产行为不变，非未登记的生产语义改动。
- **行号锚定（已与四轮独立复核闭环同步）**：本文全部 `file:line` 引用已依据初审闭环（`I-1`–`I-3`、`F-1`–`F-4`、`M-1`–`M-5`）、DeepSeek 二轮复核闭环（`DS-I-1` 及 Minors）、Sonnet 三轮校准闭环（`SN-I-1`、`SN-I-2`、`SN-M-1`、`SN-M-9`）及 Grok 四轮校准闭环（`GK-I-1` 及校准扩展、`GK-M-1`）后的当前源码逐行核对，并录入 §4 中 `DOC-31`–`DOC-33`、`XLS-18`–`XLS-20` 与 `PRE-27`–`PRE-31` 共 11 条新用例；`packaged-runtime-smoke.ts` 已在 `dsh-plugin-huaanwork/src/packaged-runtime-smoke.ts` 原位复核。本文件无程序化消费者。
