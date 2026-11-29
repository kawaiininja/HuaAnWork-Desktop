# M2-0 旧版 Office 选型 Spike：Task 1 执行边界、短名单与通过规则

## A. 当前状态与执行边界

**状态：RESEARCH-ONLY / SHORTLIST-CHECKPOINT，尚未选型、尚未安装、尚未运行样本矩阵。**

- 调研日：2026-11-29（UTC）；执行分支 `feat/knowledge-base-m2-0-legacy-office-execution`，基线 `c4fe65a62cd14c7df58643174bed71fdf8686300`。
- 隔离 worktree 在采集基线时 `git status --short` 为空；Node `v22.23.2`、Yarn `4.18.0`、macOS `27.0.1` / Darwin / arm64。逐项命令、stdout/stderr 和退出码见 [environment.json](../../evidence/knowledge-m2-0/environment.json)。
- `deepseek-harness` 固定为 `1600d8a1e140dcde43a1a0941940a0480712c011`，状态前缀为空格，未修改。
- 采集时 `ELECTRON_RUN_AS_NODE` 不存在。后续 spike 命令逐项采用 `env -u ELECTRON_RUN_AS_NODE ...`；没有写入 shell 配置或用户生产 profile。
- 本任务只执行 `npm view` / `npm search`、官方文档读取、HTTP HEAD、tarball 字节与源码只读检查、OSV 查询。**没有**执行 `yarn add/install`，没有改动 `package.json`、`yarn.lock`、`THIRD_PARTY_NOTICES.md`，没有创建 Office 样本或临时生产接线。
- 规范依据仅为设计 §6.2 与 §12：单文件 60 秒、Worker `maxOldGenerationSizeMb: 256`、现有文本上限、当前正文/当前幻灯片、明确 fail-closed。完整数值与逐样本机器规则以 [candidates.json](../../../dsh-plugin-huaanwork/tests/fixtures/knowledge/legacy-office/candidates.json) 为准。
- 控制器提供的全量基线测试结论为 354 files / 5273 tests 通过；本任务按授权未重跑全套测试，也不把该基线当作本报告新增测试证据。

本报告只锁定短名单和通过规则。独立短名单评审通过前，所有真实目标的安装、Worker 接线和矩阵均为 `BLOCKED`，初始证据均为 `NOT-EVALUATED`。

## B. 短名单、精确获取与维护证据

### B.1 可进入后续试装的真实目标

| ID | 格式 / 实现 | 精确来源 | SPDX | 外部运行依赖（不含根包） | 最新发布 / 维护证据 | Worker 静态判断 |
| --- | --- | --- | --- | --- | --- | --- |
| `doc-word-extractor` | `.doc` / `word-extractor@1.0.4` | https://registry.npmjs.org/word-extractor/-/word-extractor-1.0.4.tgz | MIT；闭包 MIT/ISC | 6 个：直接 `saxes@5.0.1`、`yauzl@2.10.0`；传递 `xmlchars@2.2.0`、`buffer-crc32@0.2.13`、`fd-slicer@1.1.0`、`pend@1.2.0` | npm 1.0.4：2021-07-26；仓库最新提交 `d971d9f69056245ae129bd2ce31436d518293854`：2024-03-28，为依赖更新合并，不据此宣称活跃功能维护 | CommonJS；`lib/word.js` 接受 Buffer；`node:worker_threads` 可行性仅为静态判断，打包与运行未测 |
| `doc-cfb-clx-pcd` | `.doc` / `cfb@1.2.2` + 自有 Clx/Pcd 只读实现 | https://registry.npmjs.org/cfb/-/cfb-1.2.2.tgz | Apache-2.0 | 2 个直接依赖：`adler-32@1.3.1`、`crc-32@1.2.2`；无传递依赖 | CFB 1.2.2：2022-04-06；自有实现尚无维护或审计证据 | CFB CommonJS + Buffer 可行；自有实现尚未编写，Worker/打包均未测 |
| `xls-sheetjs-0-20-3` | `.xls` / SheetJS CE `xlsx@0.20.3` | **https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz** | Apache-2.0 | **0**；tarball `package.json` 的 `dependencies` 为空 | 官方 tags RSS 最新 `v0.20.3`：2024-07-18；官方 NodeJS 文档最后更新 2026-08-03，仍指定该精确 tarball | 评估路径锁定 CommonJS（官方推荐）；Buffer 可用；CommonJS 打包解析必须后续实测 |
| `xls-cfb-biff` | `.xls` / `cfb@1.2.2` + 自有、待审计 BIFF5/BIFF8 | 同 CFB 精确 tarball | Apache-2.0 | 同 CFB：2 个直接、0 个传递 | CFB 日期同上；“经审计”是准入门禁，不是当前事实 | 自有 BIFF 尚未实现或审计；Worker/打包未测 |
| `ppt-cfb-current-persist` | `.ppt` / `cfb@1.2.2` + 自有 current persist directory | 同 CFB 精确 tarball | Apache-2.0 | 同 CFB：2 个直接、0 个传递 | CFB 日期同上；自有实现尚无维护或审计证据 | 自有 MS-PPT 遍历尚未实现或审计；Worker/打包未测 |

根包获取固定摘要：

- `word-extractor@1.0.4`：npm integrity `sha512-PyAGZQ2gjnVA5kcZAOAxoYciCMaAvu0dbVlw/zxHphhy+3be8cDeYKHJPO8iedIM3Sx0arA/ugKTJyXhZNgo6g==`；实际下载流 SHA-256 `d791585d397c1f1feb7e385e776619adee93a73937699ef905c95591e433f6b6`。
- `cfb@1.2.2`：npm integrity `sha512-KfdUZsSOw19/ObEWasvBP/Ac4reZvAGauZhs6S/gqNhXhI7cKwvlH7ulj+dOEYnca4bm4SGo8C1bTAQvnTjgQA==`；实际下载流 SHA-256 `1dc1e4ae89d7b400bac9bbaa1963af701842e38afa756c272cb441ab6266d512`。
- SheetJS 0.20.3：HEAD HTTP 200、`content-length: 2409319`、ETag `"a696f7017234bbe1d44b328d99a22ee2"`；实际下载流 SHA-256 `8dc73fc3b00203e72d176e85b50938627c7b086e607c682e8d3c22c02bb99fe8`。
- `word-extractor` 的传递范围须由后续锁文件固定；上述“解析版本”是 2026-11-29 registry 只读解析结果，不表示已生成锁文件。

以上包元数据均未声明 native 依赖；这只是静态闭包信息，`verify:licenses`、`verify:notices`、零 native 和发货树检查全部仍未执行。

### B.2 固定 fail-closed 目标

| ID | package / version / source / parser | 依赖 | Task 3 | 独立期望边界 |
| --- | --- | --- | --- | --- |
| `doc-fail-closed` | `null / null / null / none` | 0 | 跳过试装 | D1/D2 `legacy-doc-unsupported`；D3 `legacy-doc-fastsave-unsupported`；Word 6/95 `legacy-doc-version-unsupported`；加密、损坏、伪装各自精确 reason |
| `xls-fail-closed` | `null / null / null / none` | 0 | 跳过试装 | X1 `legacy-xls-unsupported`；X2 `legacy-xls-biff5-unsupported`；X3 各变体分别跳过；文本上限变体因没有提取文本而仍为 `legacy-xls-unsupported`，不得伪造 `text-truncated` |
| `ppt-fail-closed` | `null / null / null / none` | 0 | 跳过试装 | P1 `legacy-ppt-unsupported`；P2 `legacy-ppt-incremental-unsupported`；P3 `encrypted` / `corrupt-ole2` |

三者必须使用各自的临时 detector 独立证明容器、版本、加密和增量识别/拒绝，**不得导入或复用任何被拒解析器的结果**。三个 fail-closed 矩阵在 `candidates.json` 中逐字段独立展开，没有引用真实候选矩阵。

## C. 逐格式比较与现成 `.ppt` 包排除

### C.1 `.doc`：现成实现与自有 Clx/Pcd

- `word-extractor@1.0.4` 的 tarball 源码确认无外部 Office 进程，支持 Buffer；`buildDocument()` 通过 `ccpText` 和 piece table 取正文，`writeCharacterProperties()` 对删除范围调用 `markDeletedRange()`。这提供了“可能保留当前正文”的源码依据，但**不是 FastSave 样本证据**。
- 同一源码没有为本次契约预先给出完整加密 detector，且多处偏移、长度和 property-run 读取需要 R1 恶意输入检验。适配器必须先识别 `encrypted` / `corrupt-ole2`；不能将任意抛错映射为成功或空正文。D3 若不能证明当前正文，只能 `legacy-doc-fastsave-unsupported`。
- 自有 CFB + Clx/Pcd 方案闭包更小，可直接控制 FIB、当前 table stream、CP story 边界、8 位 MS-DOC 映射和 FastSave 拒绝，但实现与审计成本更高。两者仍须在相同样本和资源门禁用结果决胜，本任务不预选。

### C.2 `.xls`：官方 SheetJS 与待审计 BIFF

- SheetJS 官方 NodeJS 文档明确称 npm registry 的 `xlsx@0.18.5` 已过时，CDN 才是权威源，并给出本任务锁定的 0.20.3 精确 tarball。因此 npm `xlsx@0.18.5`、npm `latest` 或任何无版本 latest 标签都不是候选来源。
- 本候选走 CommonJS `require("xlsx")`，后续必须验证打包后的模块解析。官方文档同时说明若改用 ESM，legacy codepage 必须显式注入：
  `import * as cpexcel from 'xlsx/dist/cpexcel.full.mjs'; XLSX.set_cptable(cpexcel);`。本任务只核对文档，不宣称该注入已运行。
- 自有 BIFF 必须审计 BOF/EOF、BOUNDSHEET、CODEPAGE、数字与公式缓存记录、SST/CONTINUE 状态机和所有记录长度。BIFF5 无实证时必须使用 `legacy-xls-biff5-unsupported`；不能靠 GBK 猜测补出中文。

### C.3 `.ppt`：找到真实包，但源码命中必拒项

Registry 搜索找到并核实了真正面向 PowerPoint 97–2003 的纯 JavaScript 包 `ppt-to-text@1.0.1`，不是虚构包：

- 来源：https://registry.npmjs.org/ppt-to-text/-/ppt-to-text-1.0.1.tgz；根 SPDX Apache-2.0；2026-01-13 发布，仓库最新提交 `9d7aa527fed86b458a130c9327400c0873b6e0e8` 同日。
- CommonJS，README 与 `ppt.js` 均提供 `readBuffer` / Buffer 输入，Node Worker 静态可行；未声明 native。
- 2026-11-29 解析出 14 个外部包（15 个含根包）：直接 `cfb@1.2.2`、`codepage@1.3.8`、`commander@15.1.0`；传递 `adler-32@1.3.1`、`crc-32@1.2.2`、`voc@1.2.0`、`concat-stream@2.0.0`、`buffer-from@1.1.2`、`inherits@2.0.4`、`readable-stream@3.6.2`、`string_decoder@1.4.0`、`util-deprecate@1.0.2`、`safe-buffer@5.2.1`、`typedarray@0.0.7`。许可证为 Apache-2.0 / MIT / ISC；空字符串和宽范围依赖仍需锁文件才可复现。
- 根包及以上精确依赖的 OSV 查询均返回空结果。这不能抵消下面的功能硬拒绝。

**拒绝依据（静态源码，不冒充矩阵结果）：** `ppt.js` 虽在 `process_ppt()` 读取 `CurrentUserAtom`、`UserEditAtom` 和 `PersistDirectoryAtom`，并把 persist 结果写入 `opts.persist`，但第二遍从 `pptblob.l = 0` 开始对整个 `PowerPoint Document` 流 `recordhopper`，收集所有 `RT_Slide` / `RT_Document`；`to_text()` 随后消费这些扫描结果。persist 结果没有用于筛选当前对象。增量保存会保留历史记录，因此该实现无法保证删除页 sentinel 缺席，命中“无法保证当前幻灯片”的必拒项。它不进入 `candidates.json` 的试装短名单，也不允许后续为凑矩阵而放宽 P2。

同时筛查的 `@file-viewer/renderer-presentation@3.3.7` 是渲染器组合而非本任务文本提取器；`@jose.espana/docstream@0.1.3` 同时引入 PDF/OCR 等广泛闭包，不是更小的直接 `.ppt` 当前页方案。短名单因此不继续扩张：**没有现成 `.ppt` 包通过 Task 1 预检，仅保留自有 current-persist 比较目标和独立 fail-closed 目标。**

## D. 精确样本期望与通过规则

以下 tokens 是后续合成夹具必须使用的规范值；换行先规范化，再比较精确行/行数组。任何额外正文、缺失值、错位 sheet/slide 或未列出的异常都不是“相近即可”。

| 样本 | 真实提取目标的精确通过规则 |
| --- | --- |
| D1 | 必须 `indexed`，规范化正文严格为 `D1_当前正文_UTF16LE`、`D1_当前正文_8BIT` 两行；文件级坐标披露 `legacy-doc-file-coordinates`；8 位片段只能按 MS-DOC 映射，GBK 猜测失败。 |
| D2 | 基线必须 `indexed`，正文/表格严格含规范四行：`D2_正文`、`D2_表格表头`、`D2_表格单元格甲`、`D2_表格单元格乙`。页眉 `D2_页眉`、页脚 `D2_页脚` 单独探测，不能从样本名推定支持；若宣称全文提取却遗漏它们，必须 `partial: legacy-doc-headers-footers-unsupported`。基线正文/表格门槛不因该可选能力而改变。 |
| D3 | 仅两个 `oneOf`：① `indexed`，当前正文仅 `D3_当前正文` 且 `D3_已删除正文_SENTINEL` 缺席；② `skipped: legacy-doc-fastsave-unsupported`、零 sections 且 sentinel 缺席。 |
| D4 | 加密 `.doc` 必须 `skipped: encrypted`；截断 OLE2 必须 `skipped: corrupt-ole2`；均零 sections、无未捕获异常。 |
| X1 | 必须 `indexed`。`中文表` 精确为表头 `姓名/数值/公式缓存`，数据行 `甲/2/4`、`乙/3/6`，公式缓存 C2=4、C3=6，坐标 rows 1–3；`跨段表` 精确为 `跨段文本`、`X1_SST_CONTINUE_中文_完整`，坐标 rows 1–2。SST 跨 CONTINUE 不得错拼。 |
| X2 | 仅两个 `oneOf`：① `indexed`，`旧版中文` 行严格为 `项目/值` 与 `中文/7`，rows 1–2 且有 codepage 实证；② `skipped: legacy-xls-biff5-unsupported`、零 sections。 |
| X3 | 加密为 `skipped: encrypted`；超大/畸形记录为 `skipped: legacy-xls-unsupported` 且分配前验长；文本上限必须为 `partial: text-truncated`，达到上限、sheet 坐标保留且不得静默丢文本。 |
| P1 | 必须 `indexed`，slide 1 文本严格为 `P1_第一页_中文`，slide 2 为 `P1_第二页_当前文本`，坐标为 `{kind:'slide',slide}`；本短名单不接受文件级坐标替代该标准样本。 |
| P2 | 仅两个 `oneOf`：① `indexed`，仅当前页 `P2_当前幻灯片` 且 `P2_已删除幻灯片_SENTINEL` 缺席；② `skipped: legacy-ppt-incremental-unsupported`、零 sections 且 sentinel 缺席。 |
| P3 | 加密 `.ppt` 为 `skipped: encrypted`；损坏 OLE2 为 `skipped: corrupt-ole2`；均零 sections、无未捕获异常。 |
| M1 | 本任务将计划允许的两种出口收窄为唯一的保守出口：每个 RTF/HTML/OOXML 伪装变体均 `skipped: legacy-office-container-mismatch`、零 sections、不得按扩展名走 fallback。DOC/XLS 各自独立登记，不复用结果。 |
| R1 | 超大记录必须在分配前验长并按格式 `legacy-{doc,xls,ppt}-unsupported` 跳过；OLE2 扇区环/重叠均为 `corrupt-ole2`；Word 6/95 为 `legacy-doc-version-unsupported`。超时池结果为 `extract-timeout`，旧 Worker 终止、新 Worker 创建、主进程存活；堆边界必须确认 256 MB 设置和分配前验长。 |

补充坐标规则：DOC 文件级坐标以 `legacy-doc-file-coordinates` 明示；PPT 若未来允许文件级降级，必须使用独立 `partial` reason，不能改写本任务已锁定的 P1 期望。所有格式的文本上限都不得静默截断；X3 是固定回归样本，reason 为 `text-truncated`。

`parser:none` 目标不套用上述提取成功分支，而使用 B.2 和 JSON 中各自的精确跳过矩阵。任何 `PASS` 都要求命令退出码 0、期望逐项匹配且无崩溃；`BLOCKED`、缺失真样本或仅有静态源码判断都不是 PASS。

## E. 必拒项、advisory 与资源门

### E.1 必拒项与平手顺序

任一目标出现下列情况即拒绝，不用其他样本平均分抵消：

1. 根包或许可证闭包不合规，或 notices 无法满足；
2. 精确版本和获取字节不可复现；SheetJS 使用 npm 0.18.5/latest 也属于来源错误；
3. 新增 native 模块、外部 Office/进程依赖或无法装入受控 Extraction Worker；
4. 无法受单文件 60 秒、256 MB old-generation 上限和现有文本上限约束，或超时后不能终止并替换 Worker；
5. 实际解析路径存在未修复/未缓解的 high/critical advisory；
6. 不能保证当前正文、当前幻灯片，或 FastSave/增量保存 sentinel 可能复活；
7. 加密、损坏、伪装和不支持版本不能按本报告 reason fail-closed。

平手时严格依次比较：安全证据更完整 → 维护态更好 → 新增闭包更小 → 许可证更简单。现成库功能或安全不满足时可直接比较自研，不要求它先触发其他硬拒绝；短名单已固定，不继续增加“也许可用”的包。

### E.2 2026-11-29 advisory 实查

- `word-extractor@1.0.4` 的 OSV 精确版本查询返回 `{}`；其 6 个精确依赖的 querybatch 均返回空结果。
- `cfb@1.2.2` 及其 2 个精确依赖返回空结果；`ppt-to-text@1.0.1` 及其已解析闭包也返回空结果，但 PPT 包已因当前页保证被独立拒绝。
- SheetJS `xlsx@0.20.3` 的 OSV 精确查询**实际返回** `GHSA-4r6h-8v6p-xvw6` 和 `GHSA-5pgg-2g8v-p4x9` 两条 HIGH 记录，不能写成“扫描为零”。
- 逐条读取官方一手 advisory：CVE-2023-30533 影响至 0.19.2，修复于 0.19.3；CVE-2024-22363 影响至 0.20.1，修复于 0.20.2。因此二者均不影响 0.20.3。官方链接分别为 https://cdn.sheetjs.com/advisories/CVE-2023-30533 和 https://cdn.sheetjs.com/advisories/CVE-2024-22363 。
- OSV 记录中的 SEMVER range 只有 `introduced: 0`，`last_known_affected_version_range` 另记 `<0.19.3` / `<0.20.2`，这解释了精确查询的异常命中。后续必须同时保存原始工具输出与官方修复范围，不能静默 suppress，也不能把 npm 0.18.5 当作“修复版”。

当前结论仅为“没有已知未缓解 high/critical 阻断短名单”；`npm/yarn audit`、实际解析路径复核和后续发货门禁均未运行。

### E.3 Worker / 资源 / 发货门

- 所有真实候选最终必须在 Extraction Worker 第一行 `disableAsarArchiveView(import.meta.url)` 的既有边界内运行，默认单文件 60 秒，`maxOldGenerationSizeMb` 精确为 256；不得在 Worker 打开 SQLite。
- R1 同时记录文档结果和 pool 结果；`extract-timeout` / `worker-crashed` 不与普通文本状态混型。资源采样只能命名 `observedHeapBytes`，不能把样本值伪装成峰值。
- 后续必须分别验证 `verify:licenses`、`verify:notices`、零 native、CommonJS/ESM 实际解析、package:dir Worker 和打包体积。当前全部 `NOT-EVALUATED`，本报告没有预写 PASS。

## F. 检查点输出与后续输入

- 机器可读短名单：[candidates.json](../../../dsh-plugin-huaanwork/tests/fixtures/knowledge/legacy-office/candidates.json)，顶层严格为 `{ "candidates": [...] }`，共 5 个真实试装目标和 3 个无依赖 fail-closed 目标。
- 环境一手结果：[environment.json](../../evidence/knowledge-m2-0/environment.json)。
- 独立评审只需检查：精确来源/版本/SPDX/依赖/维护/Worker 信息是否完整；PPT 硬拒绝是否成立；D1/X1/P1 是否强制真实提取；D3/X2/P2 是否仅含两个精确出口；fail-closed 是否独立且 reason 完整。
- 评审通过后才允许 Task 2 夹具/harness 和 Task 3 试装。三个 `parser:none` 目标跳过试装，以独立 detector 进入矩阵；真实候选每次试装后须恢复依赖和生产接线。
- D3/P2 真 Office 样本须按计划在隔离 VM 用非机密合成内容制作并记录 provenance。当前没有真样本，因此没有 `E2E-REAL` 结论；缺真样本时只能收窄为经结构样本证明的 fail-closed，不能宣称真实 Office 行为通过。
- 本任务没有最终 `LOCKED` 选择，也没有发布许可。M2-0 的组合门禁、Windows/macOS 打包冒烟和真实矩阵仍全部待后续任务。

## G. 验证、自审与未决风险

### G.1 当前验证事实

- 两个 JSON 均已由 Node `JSON.parse` 验证；`environment.json` 的 HEAD、submodule pin、必需命令退出码和 `ELECTRON_RUN_AS_NODE` 记录均通过结构断言。
- `candidates.json` 结构脚本验证：8 个唯一 ID、5 个真实目标、3 个 `parser:none`；真实候选必填身份/许可证/依赖/维护/Worker 字段齐全；fail-closed 的 `package/version/source` 全为 null 且独立 detector/install 规则存在；各格式样本键精确；D3/X2/P2 均为两个出口，其他样本没有 `oneOf`；同格式真实候选期望完全一致，fail-closed 未复用真实矩阵；11 个必需 reason 全部出现。结果 `PASS`。
- 报告 A–G 章节齐全，4 个本地 Markdown 链接全部解析到已存在文件；`git diff --check` 退出码 0。
- `dsh-plugin-huaanwork/package.json`、根 `yarn.lock`、`THIRD_PARTY_NOTICES.md` 与 `deepseek-harness` diff 均为空，submodule pin 保持 `1600d8a1e140dcde43a1a0941940a0480712c011`。
- 未运行候选安装、Worker、样本矩阵、资源测试、许可证/notices/native/打包门禁或完整测试套件；不存在矩阵 PASS/FAIL 统计。

### G.2 风险与关注点

1. `word-extractor` 的当前正文和 FastSave 目前只有源码线索，且恶意长度/偏移防护尚未证明；D3/R1 是实质阻断点。
2. 三个自有实现尚无代码和审计，闭包小不等于安全；必须完成各自 implementation gate 后才能比较。
3. SheetJS 的 OSV 异常命中需要保留完整处置链，避免后续审计自动化把原始结果或人工范围证据任意丢掉。
4. `ppt-to-text` 的排除是静态源码结论，尚未运行样本；即便如此，“扫描全部历史记录而不用 persist 筛选”已足以否定当前幻灯片保证，不能用未执行矩阵来反向宣称它通过或失败某个具体 fixture。
5. 真 Office、真实打包、Windows 和原生环境证据均未产生；本检查点只允许进入后续 spike，不允许写成 M2-0 GO。
