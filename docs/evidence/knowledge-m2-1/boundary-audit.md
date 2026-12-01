# M2-1 旧版 Office 提取器逐行边界审计对照（`boundary-audit.md`）

> 交付物依据：[`docs/superpowers/plans/2026-11-25-knowledge-base-m2-0-legacy-office-report.md`](../../superpowers/plans/2026-11-25-knowledge-base-m2-0-legacy-office-report.md) §F 第 3 条；
> 必改项清单依据：[M2-1 计划 Global Constraints](../../superpowers/plans/2026-11-30-knowledge-base-m2-1-legacy-office-extractors.md)（7 处 spike 缺陷 + 1 项加密流顺序加固）。
>
> 审计对象：M2-1 实现并经 7-Minor 修复提交 `d6a12c49fd` 校正。文中行号均为该提交上的精确位置；
> 测试 ID 索引见 §4，执行入口为
> `corepack yarn workspace dsh-plugin-huaanwork test tests/huaanwork-host/knowledge-legacy-office.spec.ts tests/huaanwork-host/knowledge-extractors.spec.ts tests/huaanwork-host/knowledge-sync-engine.spec.ts`。

## 1. M2-0 报告 §F 第 3 条边界检查 → 生产位置 → 测试

| # | §F 第 3 条要求 | 生产实现（file:line） | 自动化测试 |
| --- | --- | --- | --- |
| F3-1 | 逐行审计所有偏移/长度计算，防溢出 | 共享非负减法边界 `inBounds`：`extractors/ole2-preflight.ts:34-37`；OLE2 扇区几何与分配：`ole2-preflight.ts:65-99`；`.doc` Clx/PlcfHdd/文本片：`extractors/legacy-doc.ts:135-162,174-223`；BIFF 记录头/载荷：`extractors/legacy-xls.ts:145-203`；PPT 8 字节记录头/载荷：`extractors/legacy-ppt.ts:159-172,181-194` | PRE-20（`inBounds` 溢出/负值/小数/非法整数）、PRE-02、DOC-08、XLS-09、PPT-15 |
| F3-2 | 分配前验长与预分配校验（记录数/片数/字节数硬上限） | FAT 条目 | `ole2-preflight.ts:46,80-83`；目录条目 `:47-50,168-175`；`MAX_CLX_BYTES = 16 MiB` / `MAX_GRPPRL_COUNT = 10_000` / `MAX_DOC_PIECES = 200_000`：`legacy-doc.ts:41-45,179-202`；`MAX_BIFF_RECORDS = 500_000`：`legacy-xls.ts:59,161`；`MAX_PPT_RECORDS = 100_000` / `MAX_PPT_DEPTH = 32` / `MAX_PERSIST_ENTRIES = 100_000`：`legacy-ppt.ts:47-51,190,272-275,353-357` | PRE-10、DOC-14（`r1-doc-oversized-record`）、XLS-09、PPT-18 |
| F3-3 | `cPersist >= 1` 多条目 | `readPersistDirectory` 严格 `[headerWord, offset_0 … offset_{cPersist-1}]`：`legacy-ppt.ts:265-281`；`cPersist < 1` fail-closed `:272` | PPT-08（`cPersist >= 2` 连续 id）、PPT-18 |
| F3-4 | 递归深度上限 | `MAX_PPT_DEPTH = 32` 在 `readRecordTree` 入口校验：`legacy-ppt.ts:352-358`；`collectSlideTexts` 不进入嵌套 `Slide`：`:313-332` | PPT-18 |
| F3-5 | `.doc` 校验链顺序：`encrypted` → `nFib` → `fastSave`，全部先于 `0x01AA` 变长头与 Clx 解析 | `legacy-doc.ts:369-384`（加密 `369-371`、`nFib` `372`、FastSave `373`、变长头 `374`、`readFibFields` `376`、表流 `379-381`、`parseDocPieces` `383-384`） | DOC-09（D3 fail-closed）、DOC-10（FastSave 先于受损 `fcClx/lcbClx`）、DOC-11（FastSave 先于 `0x01AA`） |
| F3-6 | Word 字段码 `\x13 … \x14 … \x15` 过滤 | `filterDocFieldCodes`（嵌套深度栈、仅显示段输出）：`legacy-doc.ts:259-287`；CP 切片后再规范化：`:295-300,390` | DOC-21 |
| F3-7 | 全格式统一 `maxDocTextBytes` 截断（显式含 `.ppt`） | `.doc`：`legacy-doc.ts:435-445`；`.xls` 流式早停 + UTF-8 安全截断：`legacy-xls.ts:232-298`（预算判定 `281-291`，`truncateToUtf8Bytes` `282`）；`.ppt`：`legacy-ppt.ts:465-477` | DOC-22、XLS-12、PPT-19、MAT-02、MAT-03 |
| F3-8 | `PlcfHdd` 页眉页脚边界与 `partial: legacy-doc-headers-footers-unsupported` 触发 | `legacy-doc.ts:392-430`（`storyBase + ccpHdd` 上界 `397`、`lcb >= 12` 即 storyCount >= 1 门槛 `400`、单 story 端点 `416`、缺/退化 `PlcfHdd` `427-429`、文本框 `433`）、状态/原因合成 `440-445` | DOC-04、DOC-05、DOC-06、DOC-07、DOC-23 |
| F3-9 | `.xls` 保留有界 OLE2 + BIFF 记录长度 + `FILEPASS` 预检，畸形流绝不进 `XLSX.read` | 容器预检 `legacy-xls.ts:305-306`；`FILEPASS`/`BOF`/记录越界/`MAX_BIFF_RECORDS`/BIFF5 codepage：`legacy-xls.ts:145-203`；预检通过后才 `loadXlsx()`：`:328-336` | XLS-05、XLS-07、XLS-09、XLS-10 |

## 2. Global Constraints 8 项必改项（7 处 spike 缺陷 + 1 项加密流顺序加固）

| # | 必改项 | 生产实现（file:line） | 自动化测试 |
| --- | --- | --- | --- |
| FIX-1 | 不得硬编码 `512 + sector * sectorSize`；扇区越界不得写成 `sector > maxSector`（差一越界） | 统一扇区公式 `(sector + 1) * sectorSize` 且 `claimSector` 用 `sector >= maxSectors` 拒绝：`ole2-preflight.ts:93-99`；v3/v4 `sectorShift` 9/12：`:70-78` | PRE-07（v4 4096B 扇区正路径）、PRE-09（目录扇区恰越界一格 fail-closed） |
| FIX-2 | FAT 扇区数必须有显式 `MAX_FAT_ENTRIES` 硬上限，而非仅按文件体积隐式受限 | `MAX_FAT_ENTRIES = 500_000`：`ole2-preflight.ts:46`；`maxFatSectors` 与声明值比较：`:80-83`；扁平 FAT 特殊值校验：`:143-146` | PRE-10（500k 条目硬上限）、PRE-08 |
| FIX-3 | 短 FIB 的真实 Word 2.0/6.0/95（`wIdent` `0xa5db`/`0xa5dc`）不得被误判 `corrupt-ole2`；基础头只需 32 字节 | `FIB_BASE_HEADER_BYTES = 32`：`legacy-doc.ts:37,350-352`；`wIdent` 分流（预 97 分支先于 `0x01AA`）：`:354-364` | DOC-15（两个 `wIdent`）、DOC-16（预 97 加密）、DOC-12（<32 字节仍 `corrupt-ole2`） |
| FIX-4 | 必须先检查 `fastSave` 再调 `parseClx`（紧随 `encrypted` 与 `nFib` 之后） | `legacy-doc.ts:369-384` | DOC-09、DOC-10、DOC-11 |
| FIX-5 | 缺失 Word 字段码过滤与 `partial: legacy-doc-headers-footers-unsupported` 降级 | `filterDocFieldCodes` `legacy-doc.ts:259-287`；页眉页脚/文本框/退化 PlcfHdd 降级与原因 `:392-445` | DOC-21、DOC-05、DOC-06、DOC-07、DOC-23 |
| FIX-6 | `.xls` 超过 `MAX_RECORDS` 必须 fail-closed（不得 `malformed: false` 静默停扫），且校验 BIFF5 codepage 白名单 | `records > maxRecords → BIFF_MALFORMED`：`legacy-xls.ts:159-162`；`SUPPORTED_BIFF5_CODEPAGES = {936}` 与 globals EOF 后复核：`:73,170-181,196-201` | XLS-09（500_001 条显式失败）、XLS-03（437/950/1200/1252/65001/9999）、XLS-04（无 CODEPAGE） |
| FIX-7 | `.ppt` 必须统一 `maxDocTextBytes` 截断、读取 `SlideListWithText`（`recInstance === 0`）占位符并校验 `encryptSessionPersistIdRef` | 占位符与 `Slide` 子树合并去重：`legacy-ppt.ts:370-380,386-417`；`encryptSessionPersistIdRef !== 0 → encrypted`：`:235-240`；预算截断：`:465-477` | PPT-01、PPT-02、PPT-03、PPT-13、PPT-19 |
| FIX-8 | 加密流顺序加固：打开 CFB 后先查 `EncryptionInfo` / `EncryptedPackage`（`.ppt` 另含 `EncryptedSummary`），再判主文档流缺失，防止加密 OOXML-in-OLE2 误报 `legacy-office-container-mismatch` | `.doc`：`legacy-doc.ts:341-343`；`.xls`：`legacy-xls.ts:317-319`；`.ppt`：`legacy-ppt.ts:89,442-444` | DOC-18、XLS-06、PPT-11、PPT-10（`EncryptedSummary`）、PPT-12（headerToken `0xf3d1c4df`）、PPT-13（`encryptSessionPersistIdRef`） |

## 3. 追加审计项（Task 6 Step 4 专项）

| # | 审计项 | 生产实现（file:line） | 自动化测试 |
| --- | --- | --- | --- |
| EXTRA-1 | **FAT/DIFAT 精确数量**：声明 FAT 扇区数必须与 header 109 项 + DIFAT 链收集到的 id 数完全一致，且每个 FAT/DIFAT 扇区只被认领一次 | `ole2-preflight.ts:104-130`（header DIFAT `104-110`、DIFAT 链 `111-129`、精确相等 `130`）；扇区重复认领 `:93-99` | PRE-08、PRE-11 |
| EXTRA-2 | **miniFAT/MiniStream 正负路径**：正路径接受 128 字节 mini 流；负路径拒绝 miniFAT 自环、MiniStream 根链短于声明、mini 链短于流声明、miniFAT 链短于声明扇区数、mini 扇区越出 MiniStream 范围 | `ole2-preflight.ts:177-186`（root MiniStream 扩展）、`188-199`（miniFAT 载入）、`201-229`（mini 扇区所有权与链长） | PRE-12（正）、PRE-13、PRE-14、PRE-15、PRE-16、PRE-17 |
| EXTRA-3 | **`.doc` `ccpText`/story 上界**：`ccpText` 超过解码片文本必须跳过而非短读；`storyBase + ccpHdd` 与单 story 端点均受解码文本长度约束，越界降级 `partial` 且不丢正文；`ccpHdd > 0` 但 PlcfHdd 退化为 0 story（`lcb < 12`）同样降级 | `legacy-doc.ts:388`（`ccpText > rawText.length`）、`397`（`storyBase + ccpHdd > rawText.length`）、`400`（`lcb >= 12` 门槛）、`416`（`end < start || storyBase + end > rawText.length`） | DOC-08、DOC-05、DOC-07、DOC-23 |
| EXTRA-4 | **`.ppt` 整流记录头扫描**：进入 `CurrentUserAtom`/persist 子树之前，从 `PowerPoint Document` offset 0 起只校验记录边界（覆盖 persist 子树外的畸形记录），不读任何文本原子、不跟随历史 persist 引用 | `scanPptRecordHeaders`：`legacy-ppt.ts:181-194`；调用点先于 `readCurrentUserAtom`：`:452-455` | PPT-15（offset 0 超大记录）、PPT-06（历史顶层原子文本不得复活） |
| EXTRA-5 | **SheetJS 惰性加载**：模块顶部只创建 `createRequire` 与缓存 loader，OLE2/BIFF/`FILEPASS`/codepage 预检全部通过后才 `require('xlsx')` | `legacy-xls.ts:39-53`（顶部 `xlsxModule` 未初始化）、`:328-336`（预检后才 `loadXlsx()`） | XLS-10（readSpy：全部预检拒绝输入零 `XLSX.read`，预检干净样本恰 1 次；加载顺序为结构性保证，本仓库未单设模块加载顺序断言） |
| EXTRA-6 | **SheetJS 全阶段异常分类**：惰性加载、`read`、`decode_range`、`encode_cell`、单元格遍历任一阶段抛错都收敛为 `skipped: legacy-xls-unsupported`，绝不被分派层兜底改写为 `extract-failed` | 单一局部 `try/catch`：`legacy-xls.ts:335-356`；`CFB.read` 分类独立于 `:308-313` | XLS-11（`XLSX.read` 抛错 → `legacy-xls-unsupported`）、XLS-10 |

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

### 4.1 分派接入对照

| 接入点 | 生产位置 | 测试 |
| --- | --- | --- |
| `.doc` / `.xls` / `.ppt` 分派分支（位于既有 `try` 内、`.pdf` 之后、`catch` 之前） | `extractors/index.ts:106-114` | DSP-01、MAT-02、MAT-03 |
| 再导出 `LEGACY_OFFICE_STATUS_REASONS` / 三个提取函数 / `LegacyOfficeExtractionInput` | `extractors/index.ts:152-155` | MAT-05 |
| 指纹 `m1-v1 → m2-v1` 纯函数 | `extractors/extract-config.ts:33-41` + `types.ts:21` | MAT-06 |
| §6.4 重绑配置指纹分支（仅 `trigger === 'rebind'`） | `sync-engine.ts:916-923`；重绑对账入口 `:1568`；`hashProbe` 短路/完整重提 `:791,810-815`；计数 `:857` | SYN-02、SYN-01 |
| 普通同步门闩不变（`size + mtimeMs`） | `sync-engine.ts:899-900` | SYN-01、SYN-02 |

### 4.2 打包冒烟代码（`PACKAGED-PENDING`）

`packaged-runtime-smoke.ts` 的三份固定断言只交付**代码**，由 electron-builder
`afterAllArtifactBuild` → `verify-electron-fuses.ts` 拉起，`corepack yarn check`
不执行它；本轮未运行 `package:dir`，任何平台都不得宣称打包 `PASS`。

| 冒烟项 | 生产位置 | 断言 |
| --- | --- | --- |
| Base64 常量（`d1-standard` 9,728 B / `x1-biff8` 5,632 B） | `packaged-runtime-smoke.ts:138-144,277`（长度/SHA 常量 `:138-141`、`LEGACY_SMOKE_DOC_BASE64` `:144`、`LEGACY_SMOKE_XLS_BASE64` `:277`） | 写盘后长度 + SHA-256 复核 `:453-465`；`legacy-smoke.ppt` 恰为 8 字节 `4e4f545f4f4c4532` `:467-470`（辅助 `sha256Hex` `:547-549`、`isSheetLocator` `:552-560`） |
| `.doc` → `indexed` + `legacy-doc-file-coordinates` + `D1_当前正文_UTF16LE` / `D1_当前正文_8BIT` | `:486-495` | 打包态 `cfb` 与 `.doc` 分支真实执行 |
| `.xls` → `indexed`、无自有 `statusReason`、`X1_SST_CONTINUE_中文_完整`、`中文表` 1..3 sheet 坐标 | `:497-507` | 打包态 `xlsx` CommonJS 真实加载执行 |
| `.ppt` → `skipped: legacy-office-container-mismatch` + 0 sections | `:509-514` | 仅验证分派与容器失败边界 |
| 退场预算只覆盖 `Promise.allSettled([storage.dispose(), pool.dispose()])`（`disposeMs < 1_000`） | `:516-521,522-532` | 三份提取与 `cfb`/`xlsx` 加载不计入该预算；无新增加载时长门禁 |

## 5. 诚实边界与未覆盖项

- **`E2E-REAL`（规格 §11.2）仍为 `BLOCKED`**：30 个样本全部是 `E2E-SYNTHETIC`（`generators.ts` 纯 TypeScript 生成，无真 Office 产物）。真实中文 `.doc`/`.xls`/`.ppt`（含真加密、多版本、复杂页眉页脚/文本框、PPT 占位符、FastSave/增量 PPT）须在隔离 Office VM 中按 §11.2 验收；本审计不得被读作真机实证。
- **`PACKAGED-PENDING`（全部平台）**：`win32/x64`、`darwin/x64`、`darwin/universal`、`darwin/arm64`、`linux/x64`、`linux/arm64` 均未在本轮执行打包冒烟与体积增量核对（`addedFiles <= 1,500`、`addedBytes <= 134,217,728`、`removedFiles = 0`、`nativeViolations = []`）。`smokeKnowledgeWorkers` 的 M2-1 段仅为源码扩展。
- **SheetJS 惰性加载**：仓库未单设“模块加载顺序”断言；证据是模块顶部只登记 loader（`legacy-xls.ts:39-53`）+ `XLSX.read` spy 证明全部预检拒绝输入零读取（XLS-10）。新增的 XLS-11 用 `XLSX.read` 抛错直接覆盖“加载后任一阶段异常”的收敛路径。
- **`legacy-doc-headers-footers-unsupported` 的文案**：M2-1 只钉住 13 个机器常量；中文可读映射与 `KnowledgeBaseView.tsx` 视觉原因统一留待 M2-2 Task 6（本计划零前端改动）。
- **§6.3 不悄悄重跑**：普通/启动/防抖/周期/手动/恢复对账仍只以 `size + mtimeMs` 为门闩（`sync-engine.ts:899-900`；SYN-01/SYN-02 均先断言非重绑不重提）；配置漂移只在重绑（`:916-923`）、`rebuildIndex`（SYN-01(c)）或文件元数据变化后的 `hashProbe`（SYN-01(b)）路径重提。
- **BIFF 尾部零填充容忍（有意放宽，已回填计划）**：`preflightBiffStream` 对尾部不足 4 字节且全为零的 CFB 扇区垫齐容忍退出（`legacy-xls.ts:153-192`），非零残留或零记录仍 fail-closed；与计划字面「任一越界即 unsupported」的偏差为安全等价的鲁棒性放宽，已在计划 Task 4 Step 3 注明（A-M1）。
- **非标准根存储名（真实样本测出并修复）**：MS-CFB 根存储名实现自定义；一份真实 .ppt 根名为 `R`，`findCfbEntry` 原硬编码 `Root Entry/` 前缀致误报缺流 `legacy-ppt-unsupported`。改为剥离实际根路径 `FullPaths[0]`（`ole2-preflight.ts:241-257`，提交 `c4a78eda1c`），回归 PRE-22。四份真实样本无头直跑最新代码：.xls `indexed`（6 表）/ .doc `partial`（正文保留、页眉页脚降级）/ .ppt `indexed`（68 slides）/ .pdf `partial`（mixed，329 页）；真实样本按隐私裁定不入库，§11.2 全真机 `E2E-REAL` 仍 BLOCKED。
- **行号锚定（已校正，原 Parked 解除）**：本文行号锚定 7-Minor 修复提交 `d6a12c49fd` 与根名修复提交 `c4a78eda1c`（findCfbEntry 改动位于 `:241+`，不影响本文 ≤229 的 ole2-preflight 引用）。`legacy-doc.ts` 经 `e3c6c7436c`（PlcfHdd 末位 CP，旧 404 行处净增 4 行）后，本轮 A-M2 门槛收紧仅改 `:400` 同行尾注释、不增行；F3-7/F3-8/FIX-5/EXTRA-3 四行原 ≥404 引用已按 +4 校正到当前提交（`412→416`、`423-425→427-429`、`429→433`、`431-441→435-445`、`436-441→440-445`；区间起点 <404 者不变）。本文件无程序化消费者。
