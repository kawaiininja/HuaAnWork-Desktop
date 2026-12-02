# 《知识库 M2-1（旧版 Office 提取器 `.doc` / `.xls` / `.ppt`）》实施计划评审意见（Plan Review）

- **日期**：2026-11-30
- **审阅目标**：[`2026-11-30-knowledge-base-m2-1-legacy-office-extractors.md`](./2026-11-30-knowledge-base-m2-1-legacy-office-extractors.md)（627 行，Task 0–6）
- **对照基准**：
  - 设计规格：[`2026-11-24-knowledge-base-design.md`](../specs/2026-11-24-knowledge-base-design.md)（v2.5 §§6.2、6.3、6.4、11.1、11.2、12）
  - M2-0 报告：[`2026-11-25-knowledge-base-m2-0-legacy-office-report.md`](./2026-11-25-knowledge-base-m2-0-legacy-office-report.md)（§E、§F）
  - 计划评审先例：[`2026-11-29-knowledge-base-m2-0-plan-review.md`](./2026-11-29-knowledge-base-m2-0-plan-review.md)
  - 仓内事实：`dsh-plugin-huaanwork/src/huaanwork-host/knowledge/{sync-engine.ts,extraction-worker.ts,extractors/index.ts,extractors/pdf-text.ts,types.ts}`、`src/packaged-runtime-smoke.ts`、`tests/fixtures/knowledge/legacy-office/{manifest.json,generators.ts}`、`.yarnrc.yml`
- **代码基线**：外层仓库 `HEAD` `0aa38d88b5b4`，与计划 Baseline 一致。上游子模块按计划所写 pin 只读引用，本轮未改动。
- **评审方法**：主会话只读核查。逐条对照规格 §6.2 三行锁定方案、报告 §E 的 13 个 `statusReason`、§F 的合入前义务，以及计划引用的命令、常量、夹具 ID 与同步短路；未修改计划、规格或实现文件。
- **首轮判定（2026-11-30）**：**`ITERATE`（未达到可实施质量基准，暂不按 Task 0→6 执行）。** 阻断 **0** 项 / 同轮应补 **3** 项（`I-1`～`I-3`）/ 不阻断 **10** 项（`N-1`～`N-10`）。**0** 项要求推翻总体方向（非 NO-GO）：选型锁、失败边界、30 样本与 13 个机器常量都有任务承接，问题集中在 BIFF5 白名单、升级后重提路径和打包冒烟字节。
- **当前准入**：`ITERATE`，出口见 §6。无待 Owner 拍板项；三处修法已写在 §3，写入计划正文后做聚焦复审。

严重度口径（沿用 M1-1 / M1-2 / M1-3 / M2-0 先例）：

- **阻断（B / Blocker）**：安全边界 fail-open、违反 `AGENTS.md` 强制前置门禁、上游/宿主真实契约不成立导致核心链路必然失效或挂死、跨里程碑硬冲突或关键能力全计划无人认领。
- **同轮应补（I / Important）**：规格点名的行为、上限、状态机或判别性证据缺失/漂移，实施时会迫使执行者临场发挥或使门禁结论不可复核。
- **不阻断（N / Minor）**：术语精度、命令/路径细节或可顺手收敛的边角问题，不阻塞主链路正确性。

---

## 1. 已对齐、可保留的部分

1. **三个锁定方案都落在独立任务里。** `.doc` 走 `doc-cfb-clx-pcd`（Task 3），`.xls` 走 `xls-sheetjs-0-20-3`（Task 4），`.ppt` 走 `ppt-cfb-current-persist`（Task 5）。Tarball URL 与 SHA-256 与 M2-0 报告一致：`cfb@1.2.2` 为 `1dc1e4ae89d7b400bac9bbaa1963af701842e38afa756c272cb441ab6266d512`，`xlsx@0.20.3` 为 `8dc73fc3b00203e72d176e85b50938627c7b086e607c682e8d3c22c02bb99fe8`。
2. **失败边界按 M2-0 收窄。** FastSave（`FibBase.fComplex = 1`）与 PPT 增量（`UserEditAtom.offsetLastEdit !== 0`）都是 `skipped` 且 `sections: []`。`.doc` 的加密、`nFib`、FastSave 写在 `parseClx` 与 `0x01AA` 之前。加密流先于主文档流缺失，避免加密 OOXML-in-OLE2 被记成容器不匹配。Global Constraints 列出的 8 项必改（7 处 spike 缺陷 + 加密流顺序）在 Task 2–5 有对应步骤，Task 6 要求落到 `boundary-audit.md`。
3. **样本与收窄断言对得上现有夹具。** `manifest.json` 共 30 条样本。计划点名的生成器 ID 都在 `generators.ts` 的 `switch` 中；`m1-rtf` / `m1-html` / `m1-ooxml` 被多条 manifest 按扩展名复用。manifest 里锁定候选的 `oneOf` 只有 `D3`、`X2`、`P2` 三处，Task 6 都收成单一结果。`X3-text-limit` 从 spike 的「单表 `rowEnd: 1400`」改成 200 行分批并在 `maxDocTextBytes` 处早停。`D2` 的 `D2_页眉` / `D2_页脚` 由 `generators.ts` 的 `buildPlcfHdd` 写入。
4. **Worker 与打包红线引用的是现码。** `disableAsarArchiveView(import.meta.url)`、`60_000` ms、`256` MB、`pool.config`、`types.ts:21` 的 `EXTRACTOR_PIPELINE_VERSION = 'm1-v1'`、路由表长度 108 均成立。`.yarnrc.yml` 的 `nmHoistingLimits: workspaces` 使计划里的 `dsh-plugin-huaanwork/node_modules/{adler-32,cfb,crc-32,xlsx}` 查找路径成立。
5. **验收边界写得诚实。** `office-produced/provenance.json` 仍是 `E2E-REAL: BLOCKED`。计划把真 Office VM 与 `win32/x64`、`darwin/x64`、`darwin/universal`、`linux/x64`、`linux/arm64` 标为待验，没有把合成样本写成真机通过。13 个机器常量的中文文案留到 [`M2-2` Task 6](./2026-11-30-knowledge-base-m2-2-vision-transcription-offscreen.md) 的 `docReasonLabel`，该任务已逐项列出这 13 个常量。

## 2. 阻断项（B — 必须先修订计划，否则不可开工）

**0 项。** 计划没有把加密、FastSave 或 PPT 增量写成可输出正文，没有要求修改 `deepseek-harness/`，也没有增删路由。下面 3 项同轮应补不改变提取器拆分；写入正文前，Task 4 与 Task 6 无法按现稿独立执行，Task 1 的升级注记也无法复核。

## 3. 同轮应补项（I — 修订计划时一并写入正文）

### I-1【BIFF5 白名单】五元集合与「验证后再纳入」互相卡死，且超出已实证范围

- **位置**：Task 4 Step 1 第 2 点（计划约 L427–L430）与 Step 3 第 3 点（`SUPPORTED_BIFF5_CODEPAGES = new Set([936, 950, 1200, 1252, 65001])`）。
- **规则与实证**：
  - 规格 §6.2 旧版 Excel 行与 M2-0 报告只锁定 BIFF5 codepage `936`。现成夹具是 `generators.ts` 的 `x2-biff5`。
  - 计划同时把白名单写成上述五元集合，并要求「逐个写单测验证后再纳入」。`950`、`1200`、`1252`、`65001` 没有生成器，也没有 SheetJS `0.20.3` 的既有样本。
  - `1200` 或 `65001` 只要有一个不能无损往返，Step 1 的测试与 Step 3 的硬编码集合就会互相卡死，执行者必须改白名单才能继续。
- **修法**：Task 4 的成功标准收成三条：
  1. `X2` / codepage `936` 必须 `status: 'indexed'`，表名与单元格文本按 manifest 命中；
  2. 未验证 codepage、缺失 `CODEPAGE`、以及 `437` / `9999` 必须 `skipped: 'legacy-xls-biff5-unsupported'`、`sections: []`；
  3. 其余 codepage 只有在最小夹具经过 `XLSX.read` 断言通过后才加入白名单。加不进去不算 Task 4 失败，也不得猜译。

### I-2【升级重提】注记把重绑和 hashProbe 写成了当前对账并不存在的行为

- **位置**：Task 1 Step 2 注记（计划 L189）；Task 6 Step 2 第 3 点再次把 hashProbe 写成指纹变化后的重提通道（计划约 L585）。
- **规则与实证**：
  - 计划写：流水线版本升到 `m2-v1` 后，重绑源目录的文件，以及走进 `sync-engine.ts:810-815` hashProbe 的旧文件，都会因新指纹重提。同一段又写：`size + mtimeMs` 未变的存量 `.doc` / `.xls` / `.ppt` 在普通 `knowledge.sync` 上短路，须走 `knowledge.rebuild` 或编辑文件。
  - 现行对账在 `sync-engine.ts:899-916`：`size` 与 `mtimeMs` 都没变时，文件不会进入 `prepareFile`，L810 的 hashProbe 不会运行。`rebindSourceDir` 在 `sync-engine.ts:1561` 调用的仍是这条 `reconcile`（`allowRename: false`）。
  - 规格 §6.4 重绑的短路条件是 `sha256` 与 `extract_config_hash` 同时一致；配置指纹变化应重提。规格 §6.3 则要求普通同步在 `mtime+size` 未变时不悄悄重跑。强制忽略 `size`/`mtimeMs` 缓存的路径是重建，见 `sync-engine.ts:1697` 一带的 `pool.extractFile`。
  - 计划没有修改 `sync-engine` 的任务。注记把两套语义叠在一起，执行者无法判断要不要改对账，存量旧文档的升级路径也不可复核。
- **修法**：改写 Task 1 注记与 Task 6 的指纹断言说明，并配一条可执行口径：
  1. M2-1 不改 size/mtime 门闩。`mtime+size` 未变的存量 `.doc` / `.xls` / `.ppt` 在普通同步和重绑时都保持原 `unsupported-format` 行。
  2. 只有 `knowledge.rebuild`，或文件 `size` / `mtimeMs` 变化之后进入 hashProbe，才会读到新的 `extract_config_hash` 并重提。
  3. 若要把规格 §6.4「重绑时比较 `extract_config_hash`」补进本计划，单独立项，并且不得让普通同步悄悄重跑。

### I-3【打包冒烟】要求抽出预期文本，但没有字节，也不能引用测试夹具

- **位置**：Task 6 Step 3（计划 L587–L589）；Global Constraints 要求 `src/packaged-runtime-smoke.ts` 不能 `import tests/`。
- **规则与实证**：
  - 该步要求在 `smokeKnowledgeWorkers` 内用内联的最小 `.doc` / `.xls` / `.ppt` 抽出预期文本，并确认 `cfb` 与 `xlsx` 能在打包 Worker（`lib/huaanwork-host/knowledge/extraction-worker.js`，`ELECTRON_RUN_AS_NODE` + `disableAsarArchiveView`）里加载。
  - `generators.ts` 在 `tests/fixtures/knowledge/legacy-office/`。冒烟文件不能引用它。
  - M2-0 的 [`packaged-smoke.patch`](../../evidence/knowledge-m2-0/final-combination/packaged-smoke.patch) 靠 `HUAANWORK_LEGACY_OFFICE_SPIKE_*` 读取外部样本。计划已禁止保留这套钩子，这个禁止应保留。
  - 「最小合法文档」和「预期文本」都没有落到字节或字符串。现有 `1_000` ms 预算是 `packaged-runtime-smoke.ts:232` 的 `disposeMs`，量的是 Worker 退场，不覆盖加载约 8 MiB 的 `xlsx`。
- **修法**：在 Task 6 Step 3 写死三份可粘贴缓冲，放在 `src/` 内或直接写进冒烟文件：
  1. 一份能抽出固定字符串的短 `.doc`；
  2. 一份能抽出固定单元格文本的短 BIFF8 `.xls`；
  3. 一份魔数错误、结果为 `legacy-office-container-mismatch` 的缓冲。
  预期字符串写死。退场断言继续用现有 `disposeMs < 1_000`，不要把加载 `xlsx` 的耗时算进这条预算。

## 4. 不阻断项（N — 同轮顺手清）

- **N-1 `require` 与 ESM。** Task 4 Step 3 写成 `const xlsx = require('xlsx')`。Global Constraints 与 `pdf-text.ts:24-32` 的可运行写法是 `createRequire(import.meta.url)`。按字面写进 ESM 提取器，`NodeNext` 类型检查过不了。
- **N-2 PPT 主流缺失的原因码。** 计划在缺少 `PowerPoint Document` 流时返回 `legacy-office-container-mismatch`。报告 §E 把缺 `PowerPoint Document` / `Current User` 都记为 `legacy-ppt-unsupported`。30 个样本没有「合法 OLE2、无 `PowerPoint Document`」这一支。
- **N-3 8 位压缩映射不完整。** Task 3 用省略号描述 `0x80..0x9F`，并写了 `0x80 → U+20AC`。`worker-integration.patch` 约 403–409 行的表从 `0x82` 开始，没有 `0x80`。`D1` 的压缩片段是 ASCII；现有样本只钉得住 `0x92 → U+2019`。
- **N-4 `package.json` 行号。** 计划写修改 `package.json:400-425`。`dependencies` 从约 225 行开始，`pdfjs-dist` 在 413 行。`yarn add` 会自行插入，行号不必照抄。
- **N-5 CFB 类型未定义。** Task 2 接口使用 `CfbContainer` / `CfbEntry`，全文没有定义。补丁用的是本地结构类型，加上 `CFB.read` 结果的 `FullPaths` / `FileIndex`。
- **N-6 文本框复用页眉页脚原因。** `ccpTxbx > 0` 被标成 `legacy-doc-headers-footers-unsupported`。规格 §6.2 这句指的是页眉页脚超出基础 `PlcfHdd` 或未覆盖。正文仍会保留，原因文案会指向页眉页脚。
- **N-7 异常出口。** `extractors/index.ts` 的 `try` 在约 111 行结束。计划给出的 `.doc` / `.xls` / `.ppt` 分支若贴在最终 `unsupported-format` 之前，会落在 `try` 外。`CFB.read` 抛错会变成 Worker `read-error`；放进 `try` 则会变成 `extract-failed`。两条都不是 13 个锁定原因。`CFB.read` 的异常应在提取函数内收成 `corrupt-ole2`。
- **N-8 500 片上限已在 Worker。** `extraction-worker.ts:97-100` 只把 `indexed` 提升为 `partial: 'text-truncated'`。提取器不必再做一套 500 片截断。已经是 `partial` 的页眉页脚降级不会被这行改写。
- **N-9 成功文档的 `statusReason`。** manifest 里成功的 `.xls` / `.ppt` 是 `statusReason: null`。`exactOptionalPropertyTypes` 下应省略该字段。成功的 `.doc` 才带 `legacy-doc-file-coordinates`。
- **N-10 界面裸机器码的交接。** M2-1 合入而 M2-2 未合入时，`docReasonLabel` 会原样显示这 13 个常量。M2-2 Task 6 已经接手中文文案，M2-1 保持零前端改动即可。

## 5. 复审准入清单（ITERATE → GO 出口）

1. `I-1`～`I-3` 全部写入计划正文，含 Task 4 的成功标准、Task 1/Task 6 的重提口径、Task 6 Step 3 的三份缓冲与预期字符串；
2. Task 4 以 codepage `936` 为锁定成功路径；未验证 codepage 保持 `legacy-xls-biff5-unsupported`，扩展白名单失败不算任务失败；
3. 升级注记与 `sync-engine.ts:899-916`、`:1561`、`:1697` 一致：普通同步与重绑不因仅 `extract_config_hash` 变化而重提；强制重提只走重建，或走 size/mtime 变化后的 hashProbe；
4. 打包冒烟不恢复 `HUAANWORK_LEGACY_OFFICE_SPIKE_*`，也不 `import tests/`；
5. 聚焦复审只审 §3 的 3 项。通过后可按 Task 0→6 开工。`N-1`～`N-10` 可在修订时顺手写入，不单列复审轮次。

## 6. 断言反证核验表

| 计划/评审断言 | 证据 | 结论 |
| --- | --- | --- |
| `cfb@1.2.2` / `xlsx@0.20.3` 的 URL 与 SHA-256 | 计划 Global Constraints；M2-0 报告 §A | 与报告一致 |
| FastSave / PPT 增量 fail-closed，且先于 `parseClx` | 计划 Task 3 Step 3、Task 5 Step 3；规格 §6.2 | 成立 |
| manifest 30 条，计划点名的生成器 ID 存在 | `manifest.json` 样本 `id`；`generators.ts:924-950` | 成立。生成器少于 30，因伪装样本跨扩展名复用 |
| `D3` / `X2` / `P2` 是锁定候选仅有的 `oneOf` | `manifest.json` 约 L33、L86、L144 | 成立；Task 6 已收窄 |
| `D2_页眉` / `D2_页脚` 在夹具中 | `generators.ts` `buildD2` / `buildPlcfHdd` | 成立 |
| 池默认 `60_000` ms / `256` MB，且 `pool.config` 可读 | `extraction-pool.ts:198-203` | 成立 |
| 路由保持 108 | `tests/huaanwork-host/routes.spec.ts:59`、`knowledge-organizer.spec.ts:1455` | 成立 |
| 依赖装在插件自己的 `node_modules` | `.yarnrc.yml` `nodeLinker: node-modules`、`nmHoistingLimits: workspaces` | 成立 |
| hashProbe 会在仅指纹变化时重提存量文件 | `sync-engine.ts:810-815` 只在 `prepareFile` 内；`:899-916` 在 size/mtime 未变时不进入；重绑 `:1561` 走同一 `reconcile` | 不成立（`I-2`） |
| 重建会忽略 size/mtime 重新提取 | `sync-engine.ts:1697` | 成立 |
| `1_000` ms 是整段提取预算 | `packaged-runtime-smoke.ts:232` 断言的是 `disposeMs` | 预算对象是退场（`I-3`） |
| `require('xlsx')` 可在提取器源码中直接使用 | `pdf-text.ts:24-32` 使用 `createRequire`；`tsconfig.json` 为 `NodeNext` | 需改成 `createRequire`（`N-1`） |
| 500 片截断尚无落点 | `extraction-worker.ts:97-100` 已把 `indexed` 提升为 `text-truncated` | 已有落点（`N-8`） |
| 13 个原因的中文文案无人认领 | M2-2 计划约 L506、L529 的 `docReasonLabel` | 已由 M2-2 接手（`N-10`） |
| `E2E-REAL` 仍阻塞 | `office-produced/provenance.json` `status: BLOCKED` | 成立；计划未把合成样本写成真机通过 |

**本次评审边界**：只读评审，未修改计划、规格、实现或测试。`ITERATE` 的出口以 §5 为准。

---

## 7. Qoder 校准复核与修订处置（2026-11-30）

- **复核方式**：独立对照计划、规格 §6.2/§6.3/§6.4、M2-0 报告 §E、当前 `sync-engine` / `extractors` / `chunker` / `packaged-runtime-smoke`、锁定 CFB tarball 类型声明与确定性夹具生成器；未把评审断言当作事实来源。
- **校准判决**：原 `ITERATE` 方向成立。校准后为 **0 Blocker / 4 Important / 7 Minor / 2 无对应计划缺陷**；`N-2` 因直接漂移规格锁定原因码而升级为 Important，`N-8` 与 `N-10` 不计缺陷。没有新增 Owner 拍板项，也不需要推翻三格式提取器拆分。
- **文档处置**：已按本表修订 M2-1 计划；本节只追加校准结论，不改写上方 Grok 原始评审。文档修订不等于产品门禁 `PASS`，也不替代 §5 的聚焦复审。

| 原项 | 校准结论 | 计划处置 |
| --- | --- | --- |
| `I-1` | **成立，但“互相卡死”措辞夸大。** 规格与 M2-0 只实证 codepage `936`；五元集合作为必验出口确实超范围且验收口径不清，但执行者可通过收窄集合解决，并非逻辑死锁。 | Task 4 只把 `936` 列为成功路径；`437`、缺失、`9999` 及其余未实证 codepage 均 fail-closed。`950` / `1200` / `1252` / `65001` 不再属于 M2-1 必做扩展。 |
| `I-2` | **成立。** `hashProbe` 位于 `prepareFile`，普通对账与重绑都先受 `size/mtimeMs` 门闩限制；仅指纹变化不会让未变文件进入该通道。 | 改写 Task 1 与 Task 6：普通同步和元数据未变的重绑不重提；元数据变化后的 `hashProbe` 与 `knowledge.rebuild` 才重提。增加同步引擎回归，不暗中修改对账实现。若未来补齐规格 §6.4 的“同 `sha256`、不同配置指纹、同元数据”重绑分支，另立任务。 |
| `I-3` | **部分成立。** 冒烟字节、固定文本与断言不够具体是真问题；但原计划写的是“退场时间”，并未把 `1_000 ms` 误写成提取或模块加载预算。要求在计划中粘贴完整 Base64 也不是唯一可执行解。 | Task 6 选定确定性 `d1-standard` / `x1-biff8` 与 8 字节非法 PPT，记录字节长度、SHA-256、固定文本和状态断言；用一次性生成命令产出源码 Base64 常量，运行时仍不引用 `tests/`。`disposeMs < 1_000` 继续只测既有退场预算。 |
| `N-1` | **成立。** `NodeNext` 源码不能按字面使用未定义的全局 `require`。 | 改为模块级 `createRequire(import.meta.url)` 后再加载 `xlsx`。 |
| `N-2` | **成立，升级为 Important。** M2-0 报告 §E 明确把缺 `PowerPoint Document` / `Current User` 都锁为 `legacy-ppt-unsupported`，这是机器契约漂移，不只是术语问题。 | Task 5 改原因码，并新增“合法 OLE2、缺 PowerPoint 主流”的失败测试；非 OLE2 魔数仍为 `legacy-office-container-mismatch`。 |
| `N-3` | **成立。** 计划省略号与 spike 缺项都不足以钉住完整映射；`D1` 本身只有 ASCII 压缩片段，既有补充探针只覆盖 `0x92`。 | 写全 `0x80..0x9F` 32 项码点，并增加 `0x80` / `0x81` / `0x92` / `0x9F` 探针。 |
| `N-4` | **成立但仅编辑性问题。** 当前 `dependencies` 从约 225 行开始，`yarn add` 也不应受旧行号约束。 | 删除 `package.json` 行号范围。 |
| `N-5` | **成立。** 计划引用了未定义类型；锁定 `cfb@1.2.2` 自带 `CFB$Container` / `CFB$Entry` 声明，可直接使用。 | Task 2 改为 `import type` 使用锁定包的真实类型，不再自造未定义名称。 |
| `N-6` | **部分成立，属于语义澄清而非原因码错误。** 文本框确实不是页眉页脚，但 M2-1 只有锁定的辅助 story 降级常量，正文保留与 `partial` 行为不能改；不能擅自新增第 14 个原因码。 | 明确该常量在此覆盖“页眉页脚/文本框等辅助 story 未完整覆盖”，记录文案交接；保留正文与既有机器常量。 |
| `N-7` | **成立但原文是条件性风险。** 分支若放在现有 `try` 外会成为 Worker `read-error`，放内又不局部捕获则成为 `extract-failed`；spike 的既定映射是 `corrupt-ole2`。 | 三分支明确放入现有 `try`，各提取器单独捕获 `CFB.read` 异常并返回 `skipped: corrupt-ole2`；`XLSX.read` 的异常分类保持独立。 |
| `N-8` | **无对应计划缺陷。** 现码确实由 `chunker` + `extraction-worker` 负责 500 片截断，但 M2-1 计划从未要求提取器再实现一套片数上限。 | 无需行为修改；不在提取器新增重复 500 片逻辑。 |
| `N-9` | **成立为契约澄清，并非已证明计划要求写入 `null`。** `ExtractedDocument.statusReason?: string` 不能显式赋 `null`/`undefined`；manifest 的 `null` 是夹具期望值表示。 | Task 6 明确成功 `.xls` / `.ppt` 省略该属性，成功 `.doc` 保留文件级坐标原因；矩阵比较时规范化 manifest 的 `null`。 |
| `N-10` | **无对应计划缺陷。** M2-1 Global Constraints 与验收段已经写明裸机器码过渡态及 M2-2 Task 6 的 13 项文案交接，M2-2 也逐项列出这些常量。 | 保持 M2-1 零前端改动，不重复修改 M2-2。 |

### 7.1 修订后复审边界

聚焦复审应核对 Task 1 / Task 4 / Task 5 / Task 6 的上述落点，并额外确认升级后的 `N-2` 已有测试；无需因 `N-8` 或 `N-10` 再开修改项。本复核只证明计划已按校准结论修订，不声明实现、真机验收或全仓门禁已经通过。

---

## 8. DeepSeek 独立复审（2026-11-30，第二轮聚焦复审）

- **审核**：DeepSeek（独立复审；本轮用两个只读评审面——规格符合性、可执行性与代码事实——再由主会话逐项反证并校准严重度）。
- **审阅目标**：[`2026-11-30-knowledge-base-m2-1-legacy-office-extractors.md`](./2026-11-30-knowledge-base-m2-1-legacy-office-extractors.md)（当前 691 行，Task 0–6）。
- **对照基准**：设计规格 v2.5 §6.2 / §6.3 / §6.4 / §11.1(3) / §11.2 / §12；M2-0 报告 §E / §F；[`controller-adjudications.md`](../../evidence/knowledge-m2-0/controller-adjudications.md)；`manifest.json` / `generators.ts`；当前 `extractors/`、`sync-engine.ts`、`packaged-runtime-smoke.ts`、`verify-licenses.mjs` 等现码。
- **代码基线**：外层仓库 `0aa38d88b5`；上游子模块 pin 未改动。
- **评审方法**：只读核查。把先例评审 §7 的“已修订”声明当作待核实声明，不当作事实来源；本轮未修改计划、规格、实现或测试。
- **判决（2026-11-30）**：**`ITERATE`（不能按现稿开工）。** 总体方向与 M2-0 选型不需要推翻；先例 §7 的 `I-1`～`I-3`、`N-1`～`N-10` 基本已落到正文。本轮新增 **1 项阻断级（锁定验收矩阵必失败，非安全越界 fail-open）/ 8 项同轮应补 / 9 项不阻断**，仍需 Owner 拍板 2 项（见 §8.5）。

### 8.1 阻断级（B — 开工前必修）

**B-1 `R1-ppt-oversized-record` 与 Task 5 的 persist-only 遍历互斥。**

- **证据**：`generators.ts:823-831` 在 `PowerPoint Document` 流 offset 0 放置 `type=0x0FA0,len=0x7FFFFFFF` 的伪记录，`DocumentContainer` 在 offset 8；`manifest.json` 的 `R1-ppt-oversized-record` 对 `ppt-cfb-current-persist` 锁定为 `skipped: legacy-ppt-unsupported`。
- **冲突**：计划 L519 要求该样本返回 `legacy-ppt-unsupported`，但计划 L551-555 只从 `persistMap.get(docPersistIdRef)` 的子树遍历，永不读 offset 0；按现稿会忽略伪记录并把 `R1_PPT` 索引成 `indexed`，与锁定值和 Task 6 的 30 样本矩阵必然冲突。
- **修法**：进入 persist 子树前从 offset 0 做一次有界记录头/长度扫描（只校验、不收集文本），超界或超记录数立即 `legacy-ppt-unsupported`；这与“绝不扫历史原子收正文”不冲突。若 Owner 反而要改 M2-0 的锁定期望，属另一条裁定；建议补扫描。
- **定级说明**：这不是越界读的安全 fail-open，但它是锁定验收的必失败项，按本轮口径计为阻断级。

### 8.2 同轮应补（I — 修订计划时一并写入正文）

**I-1【OLE2 FAT 数量精确性不足，且缺判别性回归】**
计划 L292 写 `fatSectorIds.length <= Math.min(numFatSectors, maxFatSectors)`，而 spike 基线是 `!== numFatSectors` 即 `corrupt`（`worker-integration.patch:188`）；`<=` 会放过“声明 FAT 扇区多于 DIFAT 实际条目”的畸形容器，后续 FAT 数组被零填充，属边界 fail-open。修法：改为 `=== numFatSectors`，并补 `sector == maxSectors` 一越界、`numFatSectors > maxFatSectors`、miniFAT 环/短链、v4 各一条回归。

**I-2【`.doc` 缺 `ccpText > text.length` 与 story 越界的 fail-closed】**
计划 L407-408 只对页眉/脚注切片做 `<= text.length` 校验，正文本体没有上界；spike 在 `worker-integration.patch:511` 明确有 `ccpText > text.length → legacy-doc-unsupported`。若畸形 FIB 的 `ccpText` 大于 piece 文本总长，`slice` 会静默返回短文本并按 `indexed` 处理。修法：读取故事前断言 `ccpText <= text.length` 及全部 story 区间上界；任一 story 越界置 `headersFootersUnsupported = true`，补 `ccpText > text.length` 回归。

**I-3【打包冒烟没有可执行入口与证据落盘】**
Task 6 Step 3（L619-652）只修改 `smokeKnowledgeWorkers`，但该函数只经 electron-builder `package:dir`/afterPack 执行（`packaged-runtime-smoke.ts:452`、`verify-packaged-runtime.ts:366`）；`package.json:208` 的 `check` 不打包。Task 6 Step 4 只跑定向 vitest + typecheck + `yarn check`，所以“cfb + xlsx 三项 PASS”按现命令链永远不会执行；Verification 段（L689-691）只把其它平台标 `PACKAGED-PENDING`，未给 darwin/arm64 的执行命令与体积证据。修法：补 `corepack yarn workspace dsh-plugin-huaanwork package:dir`（含 M2-0 报告 L97 的 `prepare-agents-anywhere-runtime` 前置），把 `package-dir.log` 与 Worker 输出落 `docs/evidence/knowledge-m2-1/`；按规格 §6.2 的 1,500 文件 / 128 MiB 打包体积门禁产出 `measure` 对比。

**I-4【SheetJS “预检通过后加载”与模块顶部 `require` 矛盾】**
计划 L472 写“仅在预检通过后加载 SheetJS CJS”，L474-478 却给出模块顶部 `const xlsx = require('xlsx')`；Task 6 Step 1 又让 `extractors/index.ts` 静态 import 三个提取器，导致 Worker 对 `.txt` / `.pdf` 等所有格式启动即加载约 8 MiB 的 `xlsx`（M2-0 `package-delta.json` 实测 8,036,202 B），依赖损坏还会把全部格式拖成 `worker-crashed`。修法：模块顶只留 `createRequire`，按 `pdf-text.ts:104` 的 `loadPdfjs` 惰性先例改为 `let cached; const loadXlsx = () => (cached ??= require('xlsx'))`，BIFF 预检通过后再调用。

**I-5【裁决 A 的完整闭包重查没有可复核证据】**
计划 L197 只要求“再次请求……追加记录至 `advisory-recheck.md`”；`controller-adjudications.md` §A 要求 canonical payload、package/version 对计数、payload sha256、时间戳、原始响应/状态、正确载荷正向对照，并按 `name@version + advisory ID` 对照 43 条基线。Task 0 的 `advisory-recheck.json` 只含 4 个包，不能替代完整闭包证据。修法：加一次性脚本写 `advisory-recheck-closure.json`（可复用 `scripts/legacy-office-spike/audit.mjs` 的 `snapshotDependencies` / `compareDependencySnapshots`），再把摘要追加到 md。

**I-6【PPT 加密触发器测试被 `EncryptedSummary` 短路】**
计划 L517 声称 P3 覆盖 `EncryptedSummary`、`0xF3D1C4DF`、`encryptSessionPersistIdRef !== 0`；但 L534 先查 `EncryptedSummary` 并直接返回，P3 夹具（`generators.ts:811-818`）同时含该流，token 与 `encryptSessionPersistIdRef` 分支实际不可达。修法：补两个内联 `.ppt`——仅 token=`0xF3D1C4DF`（无 `EncryptedSummary`）与仅 `encryptSessionPersistIdRef !== 0`（无加密流）——分别断言 `encrypted`。

**I-7【miniFAT / mini-stream 正负路径没有回归】**
Task 2 Step 3 要求校验 `size < miniStreamCutoffSize` 的 mini 链与 Root MiniStream，但 30 个夹具全走常规 FAT（`generators.ts:50-56` 把所有流垫到 ≥4096，Root Entry `size:0`），Task 2 的内联 v4 容器也不含 mini。真实 `.doc`/`.xls`/`.ppt` 普遍带小流，该路径实现错会 fail-closed 全部真文件，而 `E2E-REAL` 仍 `BLOCKED`。修法：新增一个合法 mini-stream CFB（miniFAT + Root 链）正例与一个 miniFAT 环/短链负例。

**I-8【§6.4 重绑配置指纹分支无人承接】**
计划 L189-193 承认当前 `size + mtimeMs` 门闩会让“同 `sha256`、不同 `extract_config_hash`、同元数据”的重绑不重提，并说“须另立 sync-engine 任务”，但没有任务编号与验收；规格 §6.4 L279 是规范要求。修法：要么把该分支纳入 M2-1（改 `sync-engine` + 专门回归），要么登记后续任务/裁定，不得只留一句“另立”。

### 8.3 不阻断（N — 同轮顺手清）

- **N-1** `XLSX_SECTION_ROWS` 在 `extractors/ooxml.ts:40` 是文件私有 `const`、未导出；计划 L450/L481 当既有可复用常量使用。建议在 `legacy-xls.ts` 自建同名常量或显式导出。
- **N-2** `package.json:208` 的 `check` 只含 `verify:licenses`，不含 `verify:notices`；Task 6 Step 4 的 Expected 列了 `notices`，且 `check` 还含未列出的 `verify:cli/loader/expert-team/operations`。建议把 `verify:notices` 显式加入命令，或删掉该期望。
- **N-3** M2-0 报告没有“§F.3”小节；逐行审计义务在 `2026-11-25-knowledge-base-m2-0-legacy-office-report.md:219`（§F 第 3 条）。计划 L365/L531/L656 的引用编号应改。
- **N-4** Task 3 Step 1 #5 的“`wordStream` 短于 `0x01AA`”必须仍 ≥32 字节，否则 Step 3 #3 的 `byteLength >= 32` 会先返回 `corrupt-ole2`，拿不到 `legacy-doc-fastsave-unsupported`；写明下界。
- **N-5** 计划 L481 只对 `XLSX.read` 做局部 `try/catch`；读表阶段的 `decode_range` / 单元格遍历异常会落到 `extract-failed`（13 个原因之外）。建议把读表阶段一并映射为 `legacy-xls-unsupported`。
- **N-6** `cfb` 是 CJS（`cfb.js` 结尾 `module.exports = CFB`），计划只给了 `import type`；运行时取值方式未写明。建议明确 `const CFB = createRequire(import.meta.url)('cfb')`，避免 `import * as CFB` 在 NodeNext 下具名导出为空。
- **N-7** Task 6 Step 2 #4 的“播种两条 M1 历史行”若在启动前执行，需先 `storage.openKb(kbId, kbDir)`（`storage-worker.ts` 走 `requireEntry`），否则 `upsertDocument` 会失败；写明先 `openKb` 或改为启动后 `watchPaused` 再 upsert。
- **N-8** D2 的 `manifest.json` `requiredText` / `locator` 不含页眉页脚；Task 6 L608 的“精确命中 locator”建议沿用 M2-0 `run.mjs` 的包含语义，并注明 `D2_页眉` / `D2_页脚` 只由 Task 3 Step 1 #3 断言。
- **N-9** Task 3 Step 1 #4 把脚注/批注/尾注的 best-effort 增强写成“精确 CP 切片”断言，属规格外增项；建议标为可选探针，不纳入 Task 3 的失败条件。

### 8.4 已核实成立 / 已闭合

- 先例 §7 声称的 `I-1`～`I-3`、`N-1`～`N-10` 基本已落到正文：936 白名单（L444-447）、重提口径与同步回归（L189-193、L613-617）、Base64 字节/SHA（L639-640）、`.ppt` 缺主流 `legacy-ppt-unsupported`（L535）、32 项 8 位表（L395-402）、`CFB$Container`/`CFB$Entry` 真类型（L234-236）。
- 三格式锁定、13 个 `statusReason`、30 样本、tarball SHA、notices 四条新增、43 条 Advisory 基线（Critical 0 / High 24 / Moderate 16 / Low 3）与现码/证据一致。
- 实测 `d1-standard` 9,728 B / `9e66bccc…`、`x1-biff8` 5,632 B / `d3c9f2a6…`，与计划 L639-640 一致；`computeExtractConfigHash(opts)` 接受 `pipelineVersion`；`fullRechunkCount` 可由 `getMetricsForTest` 读取；`pool.config.timeoutMs/maxOldGenerationSizeMb` 暴露；`sync-engine.ts:810-812/899-916/1561/1697` 的 hashProbe、size/mtime 门闩、重绑与重建口径与计划一致。

### 8.5 Owner 拍板

1. **§6.4 的“重绑比较 `extract_config_hash`”分支**：纳入 M2-1（需要改 `sync-engine` 并补专门回归），还是登记为后续任务/裁定？
- 纳入 M2-1
2. **darwin/arm64 的打包冒烟与 1,500 文件 / 128 MiB 体积证据**：本计划必须完成，还是和其余平台一起标 `PACKAGED-PENDING`？
- 和其余平台一起标 `PACKAGED-PENDING`

### 8.6 复审边界与出口

- 本节是只读复审结论，不声明实现、真机 `E2E-REAL`、打包验收或全仓门禁已经通过；文档修订不等于产品门禁 `PASS`。
- 出口：`B-1` 与 `I-1`～`I-8` 写入计划正文并补相应测试/执行入口；Owner 对 §8.5 两项给出裁定；随后做一次聚焦复审。`N-1`～`N-9` 可在修订时顺手写入，不单列复审轮次。

---

## 9. DeepSeek 校准复核与计划修订处置（2026-11-30）

- **复核方式**：不直接采用 §8 的结论，重新对照计划、规格 §6.2/§6.3/§6.4、M2-0 报告/裁决、spike patch、夹具生成器、manifest、同步引擎、打包 hooks 与测量/审计脚本；未修改实现或运行产品门禁。
- **总体校准**：§8 的核心技术事实均有现码或证据支撑，未发现凭空捏造的功能性误报；但有定级与措辞夸大。原 `B-1` 降为 **Important（开工前必修）**，因此校准后为 **0 项安全/核心链路阻断**；`I-1` 的“边界 fail-open”、`I-5` 的“没有可复核证据”、`I-8` 的“必须 Owner 拍板”均收紧为下表口径。`N-2` / `N-8` / `N-9` 属文档表述或范围问题，不应被读成产品缺陷。
- **独立复审边界**：修订后的聚焦子代理复核因 HTTP 429 未执行；本节只记录主会话的独立事实核验与文档处置，不冒充新增独立评审签字。
- **取代声明（2026-11-30 后续）**：本节 `I-3` / `I-8` 两行的处置与 §8.5 已记录的 Owner 答复（“纳入 M2-1”“和其余平台一起标 `PACKAGED-PENDING`”）相反，**已被 §10 按 Owner 裁定取代**；其余行仍有效。阅读时以 §10 与计划正文为准。

| §8 项 | 校准结论 | M2-1 计划处置 |
| --- | --- | --- |
| `B-1` PPT oversized | **事实成立，定级过高。** persist-only 遍历确实读不到 offset 0 的超大伪记录，会让 `R1-ppt-oversized-record` 锁定矩阵失败；但这是可局部修复的验收契约冲突，不是已证明的越界读或核心链路失效。 | Task 5 Step 3 新增从 offset 0 起的有界整流记录头扫描，只校验边界、不读取文本载荷；保留 `legacy-ppt-unsupported` 锁定期望。 |
| `I-1` FAT / `I-7` miniFAT | **成立，但“fail-open”措辞过强。** 当前证据直接证明的是校验与 spike 精确契约漂移，以及正负路径缺测，不直接证明可利用越界。 | FAT 数量改 `=== numFatSectors`；补差一越界、显式 FAT 上限、合法 MiniStream、miniFAT 环与短链用例。 |
| `I-2` `.doc` 上界 | **成立。** spike 已有 `ccpText > text.length` fail-closed，计划原稿缺失；页眉页脚单 story 越界也不能静默 `indexed`。 | Task 3 补正文/全部相关 story 上界、story 越界降级与两条回归。 |
| `I-3` 打包执行 | **成立，但不是新增 Owner 产品裁定。** 计划已声明打包冒烟 PASS 与规格 §6.2 打包体积门禁，就必须提供真实执行路径；其余平台仍可 `PACKAGED-PENDING`。 | 〔已被 §10 取代〕原处置：Task 1 先生成同机 `darwin/arm64` 基线，Task 6 实跑 `package:dir` + 三格式冒烟 + `measure.mjs inventory/compare`，落盘 baseline/candidate/delta/log。Owner 裁定改为全部 `PACKAGED-PENDING`，见 §10。 |
| `I-4` SheetJS 加载 | **成立。** “预检后加载”与模块顶部 `require` 互斥；影响是所有格式承担额外加载成本和启动失败面，不夸大为必然 crash。 | 改为模块顶部只建 `createRequire` 与缓存 loader，预检后调用；CFB 也明确 `createRequire` 取值。 |
| `I-5` 裁决 A 证据 | **成立为证据契约不完整。** 原计划并非完全不要求原始结果，而是缺可复现脚本、字段、比较键与正向对照口径。 | 新增完整一次性脚本和 `advisory-recheck-closure.json`，保留 canonical payload、pair/name 计数、payload SHA-256、HTTP 状态、原始响应、正向对照、逐记录比较及退出码。 |
| `I-6` PPT 加密触发器 | **成立。** P3 的 `EncryptedSummary` 会短路 token 与 `encryptSessionPersistIdRef` 分支。 | Task 5 新增两个不含加密包装流的内联 PPT，分别独立覆盖 token 与 session persist 引用。 |
| `I-8` §6.4 重绑分支 | **缺口成立，但不必升级 Owner 拍板。** M2-1 已明确不改 `sync-engine`，正确处置是登记阻塞 M2 总体完成的后续任务，而非暗中扩大本计划。 | 〔已被 §10 取代〕原处置：登记 **M2-F1** 延后任务。Owner 裁定改为**纳入 M2-1**（Task 6 定向修改 `sync-engine` + 回归），见 §10。 |
| `N-1`～`N-9` | 均为可执行的精度/范围修订；其中 `N-2` 是 `check` 覆盖范围表述，`N-8` 是 manifest 比较语义，`N-9` 是“best-effort 却有强制断言”的范围矛盾。 | 本地定义 `XLSX_SECTION_ROWS`；SheetJS 读表阶段统一异常分类；改 §F 第 3 条引用、FastSave 下界、`openKb` 播种、D2 包含语义；notices 证据归 Task 1；**删除规格外脚注/批注/尾注增强及其强制断言**，而非继续保留可选功能。 |

### 9.1 本轮反证新增的漏项

1. **完整闭包枚举口径**：原计划“排除 workspace 包”与 M2-0 基线不一致。实测 `snapshotDependencies` 当前返回 721 个 pair，基线 payload 也为 721 pair / 695 names，且包含 `dsh-community-market` 与 `dshmarket`；已改为同口径完整闭包，避免比较失真。
2. **`.doc` CP 坐标与字段码顺序**：8 位映射可发生于 piece 解码，但字段码过滤/换行规范化必须在正文与页眉页脚完成 CP 切片之后执行；否则删除字段码会平移后续 story 坐标。已在 Task 3 明确该顺序。

### 9.2 修订后状态

- 计划已写入上述全部处置；Markdown fence 配对、嵌入 Advisory JavaScript 语法、`snapshotDependencies` / `measure.mjs` 命令与现有打包 hooks 已做主会话核验。
- 从当前事实核验看，未发现剩余会让 Task 0→6 按现稿必然卡住的缺陷；但因聚焦子代理复核未执行，本节**不签署新的独立 GO**，也不声明实现、真机验收或全仓门禁已经通过。

---

## 10. 独立聚焦复审与 Owner 裁定再对齐（2026-11-30，第三轮）

### 10.1 第一轮独立聚焦复审（子代理，再对齐前）

- **结论 GO**：§8 全部项（含降级后的 `B-1`）经独立反证真实闭合，0 B / 0 I / 3 N。离线实算复核：完整闭包 canonical payload 与 M2-0 基线**逐字节相同**（721 pair / 695 names，SHA-256 `279f9dc8…`，含 `dsh-community-market` / `dshmarket`），43 条归因（24 High / 16 Moderate / 3 Low）用基线原始响应离线重算 key 全等；30 样本 SHA 全量重算 0 漂移；4 段内嵌 node 脚本 `node --check` 全通过、fence 全配对。
- **3 条 N**：N-1 打包冒烟“日志证明”口径不可直接复核（`runPackagedElectron` 成功时不回显 stdout/stderr）；N-2 `cfb` 类型名仓内离线不可核实；N-3 **评审稿 §8.5 Owner 答复与 §9 处置/计划正文相反且未标取代**。

### 10.2 主会话反证：N-3 实为授权冲突（比子代理定级更重）

- §8.5 已记录 Owner 答复：第 1 题“**纳入 M2-1**”、第 2 题“**和其余平台一起标 `PACKAGED-PENDING`**”。§9 的 `I-8`（登记 M2-F1 延后）与 `I-3`（darwin/arm64 强制实跑）恰好与这两条裁定相反。子代理把 N-3 仅当文档卫生，低估了严重度；按 receiving-code-review“与人类伙伴既有决定冲突须先对齐”的规则，这是开工前必须纠正的授权冲突，不是顺手清项。
- 主会话另用 unpkg `cfb@1.2.2/types/index.d.ts` 核实 `CFB$Container` / `CFB$Entry` 确为真实导出（消解 N-2）；N-1 随打包延后自然消解。

### 10.3 按 Owner 裁定的计划再对齐

1. **§6.4 重绑配置指纹分支纳入 M2-1**：移除 M2-F1 延后登记；Task 6 Step 2 新增第 5 点，对 `sync-engine.ts` `planReconcile` 做仅 `trigger === 'rebind'` 生效的最小定向修改（同 `relPath` 分支追加 `else if (opts.trigger === 'rebind' && doc.extractConfigHash !== computeExtractConfigHash()) upserts.push(...)`），并配两组回归（普通 `syncNow` 不重提断言置于重绑之前；重绑同元数据配置漂移行重提且保留 `doc_id`；配置已匹配行在 `planReconcile` 即被排除）。Task 1 注记、Plan Series、Files、git add、Verification 全链同步；普通/启动/周期同步门闩不变。
2. **打包实测全部 `PACKAGED-PENDING`（含 darwin/arm64）**：撤回 Task 1 打包基线 `package:dir` 与 Task 6 强制 `package:dir`/`measure` 执行及 baseline/candidate/delta/log 证据；仅保留 `packaged-runtime-smoke.ts` 冒烟代码扩展与三份固定断言的编写；后续打包验收口径（`package:dir` + `measure inventory/compare` + 精确 `fs-ext` 豁免）保留备将来执行，M2-1 不宣称打包 PASS。

### 10.4 第二轮独立聚焦复核（子代理，再对齐后）

- **结论 GO**：两条 Owner 裁定均正确、可执行落实；追加的 `planReconcile` 定向修改与现码逐项相容（`computeExtractConfigHash` 已 import、`ReconcileTrigger` 含 `'rebind'`、`upserts` 形状一致、`hashProbe` 同 sha 不同 config 完整重提、`storage-db` 按 `rel_path` 复用 `doc_id`、既有重绑回归无冲突）；§8 全部技术项保持闭合；打包延后后无“必须实跑”残留、证据文件纳入正确。0 B / 0 I / 2 N。
- **2 条 N 处置**：N-1（配置已匹配行“hashProbe 短路”机理注记不准 + 普通同步断言顺序可能空转）已在计划 Task 6 Step 2 第 5 点改为“`planReconcile` 即被排除”并把普通同步断言前置；N-2（§9 历史记录未标取代）已在本节与 §9 加取代声明。

### 10.5 最终判决

- **计划层面 GO**：§8 各项全部闭合，两条 Owner 裁定正确落实，两轮独立聚焦复核均给 GO，无新增 B/I。可按 Task 0→6 开工。
- **边界**：本判决只针对计划文档质量与 Owner 对齐，**不**声明实现、`corepack yarn check`、真机 `E2E-REAL` 或打包验收已通过；打包实测与真 Office 验收仍按 `PACKAGED-PENDING` / `E2E-REAL: BLOCKED` 诚实保留。
