# 《知识库 M2-2（条件视觉转写 + 零出网 `knowledgeNative` 离屏渲染）》实施计划评审意见（Plan Review）

- **日期**：2026-12-02
- **审阅目标**：[`2026-11-30-knowledge-base-m2-2-vision-transcription-offscreen.md`](./2026-11-30-knowledge-base-m2-2-vision-transcription-offscreen.md)（570 行，Task 1–7）
- **对照基准**：
  - 设计规格：[`2026-11-24-knowledge-base-design.md`](../specs/2026-11-24-knowledge-base-design.md)（v2.5 §§0、2.3、5.3、6.2–6.4、7.1、9.3–9.4、10、11.1–11.2、12、13 D4/D6/D12/D15/D16）
  - 计划评审先例与严重度口径：[`2026-11-30-knowledge-base-m2-1-plan-review.md`](./2026-11-30-knowledge-base-m2-1-plan-review.md)
  - 跨计划交接：[`2026-11-30-knowledge-base-m2-1-legacy-office-extractors.md`](./2026-11-30-knowledge-base-m2-1-legacy-office-extractors.md)（L44 文案交接、L191–195 升级注记、L700–702/L777 重绑裁定）、[`2026-11-30-knowledge-base-m2-3-embedding-hybrid-search-settings.md`](./2026-11-30-knowledge-base-m2-3-embedding-hybrid-search-settings.md)（Goal/Task 5 设置页认领、L539 下拉文案）、[`2026-11-25-knowledge-base-m2-0-legacy-office-report.md`](./2026-11-25-knowledge-base-m2-0-legacy-office-report.md) §E（13 个 `statusReason`）
  - 仓内事实：`dsh-plugin-huaanwork/src/huaanwork-host/knowledge/{extractors/extract-config.ts,types.ts,sync-engine.ts,extractors/pdf-text.ts,extraction-pool.ts,extraction-worker.ts,host.ts,events.ts}`、`src/{host-rpc.ts,host-runtime-bridge.ts,runtime.ts,electron-runtime.ts,mask-secrets.ts}`、`src/client-huaanwork/{api.ts,logic/knowledgeLogic.ts,KnowledgeBaseView.tsx}`、`src/huaanwork-host/routes.ts`、`tests/huaanwork-host/knowledge-extractors.spec.ts`、`node_modules/pdfjs-dist`
- **代码基线**：外层仓库 `HEAD` `27682a95a6`（M2-1 已合并，`EXTRACTOR_PIPELINE_VERSION = 'm2-v1'`，路由表 108 条）。上游子模块只读引用，本轮未改动。
- **评审方法**：三个独立只读评审面并行（R1 规格符合性与覆盖 / R2 现码锚点与可实施性 / R3 安全·生命周期·并发架构），主会话对全部 B/I 与关键 N 项逐条独立反证、核一手来源后校准严重度；未修改计划、规格或实现文件，未运行构建/测试。
- **首轮判定（2026-12-02）**：**`ITERATE`（未达到可实施质量基准，暂不按 Task 1→7 执行）。** 阻断 **0** 项 / 同轮应补 **13** 项（`I-1`～`I-13`）/ 不阻断 **11** 项（`N-1`～`N-11`）。**0** 项要求推翻总体方向（非 NO-GO）：双通道物理隔离、§6.3 全部数值边界、路由账目、跨计划交接与超时/门闩/退场机制均有真实先例承接；问题集中在普通同步主链路接线、指纹函数集成、补跑生命周期与离线渲染资产确定性注入。
- **待 Owner 拍板**：**1** 项（`R-1` / `I-13`）→ **已裁定：选 B**（Owner，2026-12-02，见 §5/§7.4）。
- **当时准入（2026-12-02 聚焦复审后；§9 一度改判 ITERATE，§11 复核后恢复 GO）**：**`GO`**。Gemini 修订稿经独立核实关闭 I-1～I-12 与全部 N 项（§7），R-1 经 Owner 裁定选 B、I-13 实现自洽。可按 Task 1→7 执行；执行期仍受 `AGENTS.md` 门禁与真机逐项取证约束（计划 GO ≠ 门禁 PASS）。
- **当前准入（2026-12-02 DeepSeek 复核 Grok 修订后，见 §11）**：~~`GO`（0 B / 0 I）~~ **已被 §12 hy4 复核推翻**。
- **最新准入（2026-12-03 qwen4 修订复核，见 §21）**：**`ITERATE`**。`S5-I-2` / `S5-I-3` 已关闭；`S5-I-1` 的截断提升规则与优先级互相矛盾，`S5-I-4` 的整批失败 `runtime.lastError` 可见性无写接入线，仍残留 2 项 Important。§20 的 `GO` 被本轮复核推翻。
- **Step 5 审核准入（2026-12-03，见 §18）**：**`ITERATE`**。§17 的 `GO` 已被 Step 5 全量复核推翻：新增 4 项 Important（`S5-I-1`～`S5-I-4`），其中纯扫描截断、整理通知丢失、重建指纹误继承均已用最小探针/真实临时 SQLite 复现。§17 已关闭项不重开。
- **前一轮准入（2026-12-03 qwen4 写回与复核，见 §15–§17）**：~~`ITERATE`（§15/§16）~~ **已解除**。**`GO`**。`hy4-2-B-1`（IIFE 产物名 + `test -f` 存在性断言）、`hy4-2-I-1`（页数字段透传）、`hy4-2-I-2`（partition 同源绑定）三项已由 qwen4 写回计划正文（695→700 行，`a875fdccc4`），经最小 tsdown 实测与独立复核关闭；`hy4-2-N-1`～`N-5` 同步写回。该准入现已被 §18 取代。

严重度口径（沿用 M1-1 / M1-2 / M1-3 / M2-0 / M2-1 先例）：

- **阻断（B / Blocker）**：安全边界 fail-open、违反 `AGENTS.md` 强制前置门禁、上游/宿主真实契约不成立导致核心链路必然失效或挂死、跨里程碑硬冲突或关键能力全计划无人认领。
- **同轮应补（I / Important）**：规格点名的行为、上限、状态机或判别性证据缺失/漂移，实施时会迫使执行者临场发挥或使门禁结论不可复核。
- **不阻断（N / Minor）**：术语精度、命令/路径细节或可顺手收敛的边角问题，不阻塞主链路正确性。

---

## 1. 已对齐、可保留的部分

1. **§6.3 数值边界全有落点。** `< 30` 非空字符 + 图像/绘图操作符判定、嵌图优先、长边 `1,568 px`、单次 1–3 页 / `30 s`、全局并发 `1`、`MAX_VISION_PDF_PAGES = 50` 固定常量 + 内部测试缝（Task 2/4/5），与规格 §2.3、§6.3、§11.1(3) 逐项一致。`MAX_VISION_PDF_PAGES = 50` 已存在于 `types.ts:20`，无需新建（见 I-2）。
2. **路由账目与契约测试精确吻合。** 现 `ROUTE_TABLE = 108`（`routes.ts:669`）；钉死总数的恰为计划点名的 4 处（`routes.spec.ts:59/252`、`api.spec.ts:190`、`route-contract.spec.ts:516-517`、`knowledge-organizer.spec.ts:1455`）；`market-routes.spec.ts:237` 已是 `>= 108` 无需改。`108 → 109` 与 M2-3 的 `109 → 110`（`testEmbedding`）衔接一致（规格 §11.1(9)、D15）。
3. **设置页延后是双向协调的 M2 内分工。** 本计划 L30 明示留待 M2-3；M2-3 Goal/Task 5 明确认领视觉下拉 + `supports_vision` 开关 + 50 页只读说明，并复用 M2-2 的设置字段与 `knowledgeHttpFetch`。无需 Owner 裁定（但见 N-8 文案冲突）。
4. **RPC 超时链与中止机制有真实先例。** `host-rpc.ts:16` 默认 `30_000 ms`；`call(method, args, signal?, timeoutMs?)`（`:24`）与计划 `rpc.call(..., signal, 35_000)` 参数序一致；cancel→AbortController 机制真实（`:67-75`）。30 s 渲染预算先于 35 s RPC 超时完成清理的排序成立。
5. **离屏守卫与生命周期对齐 artifact 窗口先例。** `adoptHostShell`（`electron-runtime.ts:343`）、`createShellDisposer`（`:367`）、`prepareToQuit`（`:1011`）均存在；artifact 非持久 partition（`:856`）、守卫（`:888-921`）、幂等释放（`:927-939`）可对齐；守卫先于 `loadURL`、每任务销毁 + `clearCache/clearStorageData` 设计成立。1 秒退场可由 `host.dispose` race 预算兜底，vision dispose 并行中止可纳入。
6. **13 个旧版 Office `statusReason` 与 M2-0 报告 §E 逐字一致**（`ole2-preflight.ts:12-26` 现码核对）；`retrySkipped` 严格仅限视觉原因，遵守 M2-1 计划 L194 边界；空白页不误标 `needs-vision` 有专测意图（但锚点漂移，见 N-1）。
7. **Worker 零 native 红线与现池先例一致。** `extraction-worker.ts:88` `extractFromBuffer` 调用、`extraction-pool.ts:39-81` 请求/结果形状、`index.ts:133-140` 图片今日 `skipped: needs-vision`、256 MB / 60 s 池契约均属实；双通道物理隔离（Worker 纯 JS 初筛 / 主进程窄能力）架构成立。
8. **TDD 命令与构建配置可执行。** vitest include `tests/**/*.spec.ts(x)`、workspace `test = vitest run`，文件过滤命令有效；tsdown `0.22.2` 数组配置可加 browser IIFE 段；pdfjs `6.5.438` legacy `pdf.mjs`/`pdf.worker.mjs`/`cmaps`/`standard_fonts` 齐备；policy `workNetworkGateError({allowNetwork,baseUrl})`（`network.ts:81`）、`isLanEndpoint`（`:58`）、`readCappedBytes(stream,maxBytes)`（`http-cap.ts:31`）签名与计划一致。

## 2. 阻断项（B — 必须先修订计划，否则不可开工）

**0 项。** 计划没有把零出网写成可豁免、没有要求修改 `deepseek-harness/` 或 `packages/huaanwork-policy/`、没有增删路由账目错误，也没有确证的 fail-open 安全洞。下面 13 项同轮应补不改变双通道拆分与任务顺序；写入正文前，Task 1/4/6 无法按现稿独立执行，Task 3/5 的离线渲染与失败语义不可复核。

## 3. 同轮应补项（I — 修订计划时一并写入正文）

### I-1【主链路接线】普通同步的视觉转写幸福路径全计划无人接线

- **位置**：Task 6 Step 3.2（L521–523）、Task 5（L408–476）、Task 6 Step 3.3（L525）。
- **规则与实证**：规格 §6.3/§5.1 要求新扫描件经普通阶段 1 入库即可检索。计划只在 `retrySkipped` 内写了 `visionWork → visionTranscriber.transcribe → 写库`；普通路径仅「传最新 `getExtractContext()`」给提取，没有 `prepareFile` 结果 `visionWork → transcribe → indexed` 的接线步骤；`host.ts` 步骤只覆盖 `ZERO_STATS`/`refreshStats`/`retrySkipped`，无 transcriber 创建/注入；全计划无「开视觉 + 新扫描 PDF 经 `syncNow` → `indexed`」端到端测试。
- **修法**：Task 6 补普通路径接线子步骤（`prepareFile` 返回 `visionWork` 时调 `transcribe`，成功/降级写库与指纹），明列 `host.ts` 创建 `createKnowledgeVisionTranscriber` 并注入 sync-engine，补新文件幸福路径 + 视觉关闭降级两条端到端测试。

### I-2【指纹集成】新造 `computeSettingsExtractConfigHash` 与既有唯一指纹分叉

- **位置**：L27/L83/L133/L525；规格 §6.2 L248、§6.4、D6。
- **规则与实证**：`computeExtractConfigHash(opts)` 已存在于 `extractors/extract-config.ts:33-40`，对规范 JSON `{ pipelineVersion, visionEnabled, visionModelId, maxVisionPdfPages }` 取 SHA-256，**恰好覆盖规格四输入**；`MAX_VISION_PDF_PAGES = 50` 已在 `types.ts:20`。`sync-engine.ts:814/918` 的比较点已用该函数。计划全文未提 `extract-config.ts`，另造 `computeSettingsExtractConfigHash(settings, …)` 且未定义委托关系；双指纹并存会使漂移统计、重绑短路与 `hashProbe` 失真。
- **修法**：Task 1 声明 `computeSettingsExtractConfigHash` 必须委托 `extract-config.ts` 叶子模块（settings → `ExtractConfigOptions` 映射），或直接在消费点调既有函数；标注常量已存在无需新建；全部比较点统一经 `getExtractContext()` 取同一指纹。

### I-3【补跑门】瞬态失败文档被指纹漂移谓词永久锁死，`allow_network` 变更空转

- **位置**：Task 6 Step 3.1 SQL（L516–519）、L526；规格 §10 L562。
- **规则与实证**：SQL 强制 `extract_config_hash <> 当前`。在当前指纹下失败的 `vision-failed` / `vision-network-blocked` / `vision-native-unavailable` 文档指纹等于当前值，**永不计数**；`allow_network` / `base_url` 不参与指纹（`extract-config.ts:34-39` 四输入核对），L526 的「即时重算」对这类文档空转，补跑入口消失。规格 §10 明写「视觉不可用…界面有补跑入口」。
- **修法**：可恢复瞬态原因不受指纹漂移门控（仍受 `visionEnabled` 门控），或仅转写成功才推进 `extract_config_hash`；补「当前指纹下 network-blocked → 开 `allow_network` → 计数出现 → retrySkipped 成功」回归。

### I-4【结果契约】`VisionTranscribeResult` 未定义，`vision-failed` 写入条件无步骤无测试

- **位置**：L429（接口引用）、Task 5 Step 1/3、Task 6 L506/L517 依赖该常量。
- **规则与实证**：`transcribe(): Promise<VisionTranscribeResult>` 的类型全计划未给出；HTTP 错/超时/解析失败何时写 `vision-failed`、与 `vision-network-blocked`/`vision-native-unavailable` 如何区分，无实现步骤与测试，但 Task 6 SQL 与文案已依赖它。
- **修法**：Task 5 定义结果契约（status/statusReason/parsedPages/sections/extractMode 等）与失败→状态映射表，补判别性测试。

### I-5【验收诚实性】真机验收未分平台未标状态，打包体积证据无人认领

- **位置**：Task 7 + Verification 节（L551–570）；规格 §11.2、§12、§6.2。
- **规则与实证**：规格 §11.2 要求 macOS 与 Windows；M2-1 先例与 M2-3 Task 6 Step 3 均逐项标 `PENDING`/`BLOCKED`/waiver。本计划 3 条必测项未分平台、未标证据状态，隐含未跑的真机/真模型检查会通过。新离屏 IIFE 内联 pdfjs（含 wasm，见 I-8）的打包体积/delta 证据或 `PACKAGED-PENDING` 登记无人认领（§6.2 合入前打包体积检查义务）。
- **修法**：逐项标平台 + 证据状态（真模型不可得标 `BLOCKED`，Windows 标 `PENDING` 或沿用 waiver 先例）；Task 7 登记 package-delta 证据义务（零新增 npm 依赖，许可证门禁平凡满足，但 bundle 增量须实证或标 `PACKAGED-PENDING`）。

### I-6【重绑裁定回归】无条件「不重跑」红线措辞会删掉 Owner 裁定的重绑漂移分支

- **位置**：L28/L522；M2-1 计划 L191–195/L700–702/L777（Owner 裁定，评审稿 §8.5）。
- **规则与实证**：`sync-engine.ts:918-924` 已合并 `trigger === 'rebind' && doc.extractConfigHash !== computeExtractConfigHash()` 重提分支（注释明写「启动/防抖/周期/手动/恢复对账保持门闩」）；`:903-916` 另有云占位水合例外。M2-2 红线写成「`size + mtimeMs` 未变时**不重跑**」的无条件句，且 Task 6 要改 `sync-engine.ts`；照字面实施会移除/覆盖这两个既有例外分支。
- **修法**：红线措辞显式豁免 `trigger === 'rebind'` 配置漂移分支与云占位水合分支；补回归断言重绑漂移重提仍生效、普通同步仍不重跑。

### I-7【零出网完整性】scheme 枚举 vs 规格「全部请求」，WebP 回退与全取消潜在自相矛盾

- **位置**：Task 2 Step 1（L209）、Task 3（L280）；规格 §6.3 L267。
- **规则与实证**：规格要求 `onBeforeRequest` 无条件拒绝该 partition **全部请求**；计划只测 `http/https/ws/wss/file` 五 scheme。若实施者按 `urls` filter 注册即对未列 scheme fail-open。`data:`/`blob:` 是否被 webRequest 拦截需实施期验证；WebP 回退 `scaleImage(dataUrl)` 若依赖被拦截的 scheme 则与全取消自相矛盾。
- **修法**：明确无 `urls` filter 注册；补 `data:`/`blob:`/`ftp:` 用例与实施期验证注记；回退改 `createImageBitmap(字节)`（经 `executeJavaScript` 传参）或验证 `data:` 豁免后写明依据。

### I-8【离线渲染资产】CMap/StandardFonts/wasm 确定性注入欠规格，JBIG2/JPX 扫描件会触发被取消的 fetch

- **位置**：Task 3 Step 3.1（L281）；规格 §6.2/§6.3。
- **规则与实证**：pdfjs `6.5.438` 确认；`node_modules/pdfjs-dist/wasm/` 含 `jbig2.wasm` 与 openjpeg/qcms 许可证——扫描件常用 JBIG2/JPX 压缩，pdfjs 6.x 经 wasm 解码，零出网下 fetch 必被取消。计划「可把高频 CMap 或…注入」含糊，未提 wasm；`useWorkerFetch:false` 在页内需自定义 `CMapReaderFactory`/`BinaryDataFactory`。现码 `pdf-text.ts:176-178` 的 `NodeBinaryDataFactory` + `cMapUrl` 先例只适用 Node 侧，离屏页不能复用。
- **修法**：改为必选确定性注入——全量 `cmaps`/`standard_fonts`/wasm 打进 IIFE 或经主进程预读注入页内内存字典；钉住注入机制与「中文 CID + JBIG2/JPX 夹具零请求渲染成功」断言。

### I-9【渲染器定位与注入预算】dev/asar 资产定位与 ~67 MB base64 入页方式未指定

- **位置**：Task 3（L275–283）。
- **规则与实证**：`lib/knowledge-offscreen-renderer.js` 在 dev 与打包 asar 下如何定位未写（仓内 worker-paths 先例可仿）；50 MB PDF → ~67 MB base64 串 + 数 MB 脚本串经 `executeJavaScript` 注入、每批重建窗口，内存/IPC 极限未验证。
- **修法**：写明资产定位模式（仿 worker-paths）；写明分块注入或单窗口复用 + 内存预算；标「需实施期验证」并给验证步骤。

### I-10【retrySkipped 生命周期】缺停机序列与并发守卫，与在途 reconcile/整理互踩

- **位置**：Task 6 Step 3.2（L523）；规格 §6.4。
- **规则与实证**：`acquireLifecycleLock(kbId,'maintain')` 真实存在（`sync-engine.ts:1509`，fail-fast busy），但计划只取锁，未要求置 `maintaining` 阶段、走 `stopSequence`（`:1521-1536`：epoch+1 → 停 Watcher → 清防抖/dirty → 取消整理 → `abortAndDrainKb` → await chain）、无 epoch/`WHERE` 守卫。锁获取前已启动的在途提取/整理仍会写库。
- **修法**：复用 rebind/rebuild 停机序列，`finally` 恢复 Watcher 与阶段；写库带 epoch/`WHERE sha256` 守卫；或显式论证 retrySkipped 可免停机并补并发回归。

### I-11【retrySkipped 同步语义】小时级串行视觉 vs 30 分钟客户端上限与维护锁长阻塞

- **位置**：L503/L527；规格 §9.3。
- **规则与实证**：`{accepted, retriedCount}` 暗示同步完成（sync 路由先例）；`LONG_REQUEST_TIMEOUT_MS = 30 * 60_000`（`api.ts:19`）。2,000 份库串行视觉（并发 1、每份 ≤50 页 × 模型延迟）可达小时级，超客户端上限且无取消路由，维护锁长期阻塞 sync/rebuild。
- **修法**：改为受理 + 进度事件（`retriedCount` 经事件/统计收敛）或分批上限 + 取消入口；明写路由返回语义与锁持有期。属计划作者设计选择，无需 Owner 裁定（规格未钉返回形状）。

### I-12【visionWork 内存与 pdfjs API】无总量上限，`objs.get` 未解析即抛，DCT/JPX 输出未必 RGBA

- **位置**：Task 4（L324–381）。
- **规则与实证**：50 页 × `embeddedImage` 可达百 MB；`resourceLimits.maxOldGenerationSizeMb = 256` 不约束外部缓冲。pdfjs `page.objs.get(objId)` 对未解析对象直接抛（需 `has()`/callback 取数）；DCT/JPX 解码输出未必 RGBA。计划按「安全转存 RGB/RGBA PNG」一笔带过。
- **修法**：给 `visionWork` 总量帽 + Transferable 转移；取数改 `has()`/callback，失败回退离屏渲染；标「需实施期验证」并给 pdfjs API 探针步骤。

### I-13【产品缺口·需 Owner 裁定】字符预算截断的扫描/混合 PDF 永不可补

- **位置**：Task 6 SQL 原因集（L517）；规格 §6.3 L270 文案「补全此前跳过或截断的扫描件（N 份）」。
- **规则与实证**：扫描/混合 PDF 触字符预算截断时 `statusReason = 'text-truncated'`（`pdf-text.ts` 现码与 `knowledge-extractors.spec.ts:435-461` 既有断言），不在视觉原因集，永不被 `retrySkipped` 发现。规格文案「截断的扫描件」可argued覆盖它们；M2-1 L194 边界又要求 retrySkipped 严格面向视觉跳过/截断扫描件。扩谓词或收窄文案是产品决定。
- **修法**：**请 Owner 裁定**：(a) 谓词扩至「视觉页存在且 `text-truncated`」的文档，或 (b) 维持视觉原因集并把文案/帮助收窄为「视觉跳过/页数截断」。裁定后写入 Task 6 并补对应回归。

## 4. 不阻断项（N — 可顺手收敛，不阻塞主链路）

| 编号 | 位置 | 问题与修法 |
| :--- | :--- | :--- |
| N-1 | 计划 L319/L365 | 测试锚点漂移：`buildMultiPageAsciiPdf([page1Text,'',''])` 实在 `knowledge-extractors.spec.ts:435-461`（qwen4 Minor 4），403–431 是 md/html/encrypted 断言。改锚点；注意该测试既有 `partial-needs-vision` 预期将随空白页判别翻转，属计划已声明的校准。 |
| N-2 | 计划 L529 | `knowledge-base-busy` 已人性化（`knowledgeLogic.ts:77`，M1-3 关闭项）。删「增加 knowledge-base-busy」，仅补视觉错误文案。 |
| N-3 | 计划 L380–381 | `pdf-text.ts:79-82/94-97` 局部结构类型 `PdfPageProxy`/`PdfJsModule` 无 `getOperatorList`/`objs`/`OPS`；Task 4 增补「widen 局部接口并导入 OPS」子步骤，否则 typecheck 必失败。 |
| N-4 | 计划 L7/L9/L140 | `maskSecrets` 实在本地 `src/mask-secrets.ts`（`knowledge/events.ts:22` 相对引入），policy 包无此导出。写明本地导入路径，避免误触「不修改 packages/」红线。 |
| N-5 | 计划 L296 | `grep -rn "sharp" … \|\| echo ZERO_SHARP_OK` 会被计划自身要求的「零 sharp」类注释误触，且 `\|\| echo` 使退出码恒 0。改 `grep -rnE "(import\|require).*sharp"` 导入形态匹配并去掉 `\|\| echo` 兜底。 |
| N-6 | 计划 L540–545 | Task 6 整目录 staged（`tests/`、`src/client-huaanwork/`）违反按具体文件 add 纪律；Files 头漏列 Step 1 点名的 `knowledge-storage.spec.ts`（文件存在）。逐文件列出并补该 spec。 |
| N-7 | 计划 Task 6 L506/L529 | 未承接 M2-1 L44 文案交接：`legacy-doc-headers-footers-unsupported` 须表达「页眉页脚/文本框等辅助内容可能未完整提取，正文仍保留」，不得新增第 14 个原因码或暗示正文丢失。Task 6 钉住该措辞。 |
| N-8 | M2-3 计划 L539 | 跨计划文案冲突：M2-3 把空 ID 标「停用（仅文本提取）」，与 M2-2 `resolveVisionModel` 空 ID 自动跟随激活视觉模型语义（L111–112）矛盾，生效指示会误报。修在 M2-3：改「跟随激活模型」并按 `resolveVisionModel` 展示生效；本计划登记交接约束。 |
| N-9 | 计划 L382 vs Task 4 Step 1 | 「未开视觉混合 PDF 文字页照常入库（`partial-needs-vision`）」仅实现注记、无显式测试。Task 4 补 `visionEnabled:false` 混合 PDF 断言。 |
| N-10 | 计划 L461 | 单文档内无 fail-fast：死端点每文档被打 ≤50 次。首个 `network-blocked`/`http-error` 即中止剩余页并标 `partial`。 |
| N-11 | 计划 L286 | 主进程串行队列未定义 abort 丢弃排队任务/启动前查 signal；`scaleImageForVision` 走默认 30 s RPC 且排在渲染后易误失败。补队列取消语义 + scale 独立超时。 |

## 5. 需 Owner 拍板项

### R-1（对应 I-13）：`text-truncated` 扫描/混合 PDF 是否纳入「补全…截断的扫描件」补跑谓词

- **背景与实证**：
  - 规格 §6.3 L270 按钮文案「补全此前跳过或截断的扫描件（N 份）」；§10 L562 要求视觉不可用时「界面有补跑入口」。
  - 现码：扫描/混合 PDF 触字符预算（`MAX_DOC_TEXT_BYTES`）截断时 `status='partial'`、`statusReason='text-truncated'`（`pdf-text.ts` 预算早停；`knowledge-extractors.spec.ts:435-461` 既有断言钉住该行为）。
  - 计划 Task 6 SQL（L517）原因集仅含 6 个视觉原因，`text-truncated` 不在内 → 含未转写视觉页的截断文档永不被 `retrySkipped` 发现，与按钮文案承诺不符。
  - M2-1 计划 L194 边界：`retrySkipped` 严格面向视觉跳过/截断扫描件，不得代替旧 Office 重提（两选项均须遵守）。
- **选项 A（扩谓词，文案不变）**：SQL 增「`status_reason='text-truncated'` 且文档含视觉页」分支。
  - 判别字段须落库或复用：`extract_mode='mixed'` 可作代理，但视觉关闭时混合 PDF 也为 `mixed`，谓词须与 `visionEnabled` 门控一致；纯文字 PDF 的 `text-truncated` 不得计数。
  - 影响：补跑重提整份文档（含文字页），模型调用量上升；Task 6 须补判别断言与「纯文字 `text-truncated` 不计数」回归。
- **选项 B（收窄文案，谓词不变）**：维持视觉原因集；按钮/帮助文案收窄为「补全此前视觉跳过或页数截断的扫描件（N 份）」，字符预算截断走既有「重建索引」或文件变更路径。
  - 影响：零谓词改动；但用户可见文案与规格 §6.3 原文漂移，须规格回填裁定 + Owner 认可。
- **初审建议**：倾向 A（规格文案已承诺「截断的扫描件」）。**Owner 终裁选 B**（2026-12-02，见下表）：现码二次反证发现 A 的 `extract_mode='mixed'` 代理有早停漏报（预算首页耗尽即 `break` 落 `text`，`knowledge-extractors.spec.ts:435-461` 钉住）与已转写满 500 片文档误报双重缺陷，B 更稳妥；字符/切片超限重提走既有「重建索引」。
- **裁定记录**（对齐规格 §13 Decision Log 口径）：

| 编号 | 决策 | 理由 | 状态 |
| :--- | :--- | :--- | :--- |
| R-1 | **采用选项 B**（维持 6 个视觉原因集，不纳入 `text-truncated`） | 规格 §6.3 L269–270 原文将「截断的扫描件」定义为 50 页 `vision-page-limit`；选项 A 用 `extract_mode = 'mixed'` 代理存在早停漏报（预算先耗尽时 `break` 落 `text`）与已转写 500 片文档误报双重缺陷；字符/切片超限文档如需重提继续走既有「重建索引」 | **已裁定（选 B）** |

- 其余 I-1～I-12 修法均为工程决定，写入正文如下；I-11 的异步受理/取消语义已按“不扩路由总数（保持 109）”方案落地。

## 6. 出口与复审准入

- I-1～I-13（含 R-1 选 B 裁定）与 N-1～N-11 已写入 M2-2 / M2-3 计划正文（Gemini 处置记录见 §8）。
- **聚焦复审已完成（§7）**：主会话独立核实全部 I 项落点、现码校准与新增技术断言，经 Owner 裁定 R-1 选 B，最终判定 **`GO`**。
- 可按 Task 1→7 执行；执行期仍受 `AGENTS.md` 门禁约束（`env -u ELECTRON_RUN_AS_NODE corepack yarn check`，不与其它 `verify:aa` 并发）。
- 本判定不等于门禁 PASS：计划 GO 后仍须逐 Task 跑红绿、全仓门禁与真机验收逐项取证（I-5）。

---

## 7. 聚焦复审（2026-12-02，Gemini 修订稿）

- **复审对象**：修订后计划（660 行，+164/−75）与 M2-3 联动修订（L539/L553，+2/−2）。
- **方法**：按 §6 出口只核 I 项落点与新增步骤可执行性；主会话独立核实修订新增的**全部**现码锚点与 pdfjs API 断言（不采信修订稿自述），未重开全面评审。
- **判定**：**13/13 I 项核实关闭，11/11 N 项关闭。** 修订稿技术断言全部经一手来源核实成立，未引入新的 B/I 级问题。R-1 经 Owner 裁定**选 B**（2026-12-02），I-13 实现自洽。**最终判定：`GO`。**

### 7.1 I 项落点核实

| 项 | 修订落点 | 独立核实 | 状态 |
| :--- | :--- | :--- | :--- |
| I-1 主链路接线 | L542–545 测试、L578 prepareFile、L579 rebuild、L587–588 host 创建/注入/dispose | `prepareFile:757`、rebuild 提取环 `1711–1777`、`index.ts:345 createKnowledgeHost`、`host.ts:59` 950ms 预算均属实 | **关闭** |
| I-2 指纹集成 | L27/L85/L118/L137 委托 + L577 迁移 5 处 | `extract-config.ts:33-40` 覆盖四输入；`sync-engine` 无参点 `712/729/814/918/1139` 精确属实 | **关闭** |
| I-3 瞬态补跑 | L569–572 两段 SQL、L487/L507 基准指纹、L552 回归、L574 sameContent 加固 | `storage-db.ts:715-716` 现仅比 sha256+hash，加固成立；瞬态组不受指纹门控 | **关闭** |
| I-4 结果契约 | L449–462 接口、L483–489 判别矩阵、L502–507 映射表 | `ChunkDraft`（types.ts:131）存在；失败→状态映射完整 | **关闭** |
| I-5 验收诚实性 | L632–645 打包登记、L653–659 平台矩阵 | `verify:bundled/licenses/notices` 脚本属实；PACKAGED-PENDING/BLOCKED 标注诚实 | **关闭** |
| I-6 重绑裁定回归 | L28/L546–548/L580 显式保留两例外 | 云占位 `903–917`、重绑 `918–925`/`1138–1139` 均属实 | **关闭** |
| I-7 零出网完整性 | L26/L214/L232 无 filter、L267/L290 createImageBitmap、L275 探针 | 全 scheme 取消 + Blob 回退避免 dataUrl 拦截，逻辑成立 | **关闭** |
| I-8 离线资产注入 | L287–288 BinaryDataFactory/wasm、L272 测试、L396 Node wasmUrl | pdfjs API 组合核实成立（见 §7.2） | **关闭** |
| I-9 资产定位/预算 | L295 定位、L297 分块注入、L275 探针 | `package.json:479 asar:false`、`desktopPreloadPath:108`、`worker-paths.ts` 均属实 | **关闭** |
| I-10 停机序列 | L584 stopSequence + epoch 守卫、L554 并发测试 | `stopSequence` 共享函数真实（sync-engine:1521） | **关闭** |
| I-11 异步语义 | L32/L556/L582–585 非阻塞受理 + 同路由取消 | 绕开 30min 上限；路由仍 109；取消入口齐 | **关闭** |
| I-12 visionWork 帽/objs | L335 32MB 帽、L384/L398–402 has()/callback/ImageKind、L408 Transferable | `ImageKind` 三值属实；objs 同步 get 抛错判断成立 | **关闭** |
| I-13 / R-1 | L29/L553/L572/L595 选 B 实现 | 实现自洽；Owner 已裁定选 B（2026-12-02） | **关闭** |

### 7.2 修订新增技术断言核实（全部成立）

- **pdfjs 6.5.438**：`useWorkerFetch:false` + 自定义 `BinaryDataFactory` + `useWasm:true` 组合成立——「If true, BinaryDataFactory ignored」注释属 `useWorkerFetch`（api.d.ts:99-105）**非** `useWasm`；`CMapReaderFactory` 在 v6 types 全树 0 命中（确已移除）；`fetch({kind,filename})` 接口属实（binary_data_factory.d.ts:10）；`jbig2.wasm`/`openjpeg.wasm`/`qcms_bg.wasm` 与 `*_nowasm_fallback.js` 齐备，`useWasm:false` 动态 import 回退在零出网下必败的警告有据。
- **sync-engine**：5 处无参 `computeExtractConfigHash()`（712/729/814/918/1139）精确属实；`prepareFile:757`、rebuild 提取环 1711–1777、云占位 903–917、重绑 918–925/1138–1139 均核实。
- **bridge**：`send()`（host-runtime-bridge.ts:85-94）现按 interactive 白名单切换 `0`/`undefined`，修订稿「需增 `timeoutMs?` 参数」判断准确。
- **其余锚点**：`index.ts:345`、`storage-db.ts:715` sameContent、`package.json:479 asar:false`、`desktopPreloadPath:108`、`worker-paths.ts`、`host.ts:59 DEFAULT_KNOWLEDGE_DISPOSE_BUDGET_MS=950`、`verify:bundled/licenses/notices` 全部属实。

### 7.3 N 项与跨计划交接

- N-1～N-11 全部落点关闭（锚点 435–461、busy 已存在不重复、widen 类型、mask-secrets 本地路径、`! grep` 导入形态门禁、逐文件 staged + 补 knowledge-storage.spec、页眉页脚文案钉死、visionEnabled:false 断言、fail-fast、队列取消 + scale 35s）。
- **N-8 跨计划关闭**：M2-3 L539 改「自动（跟随当前激活模型）」并按 `resolveVisionModel` 展示生效，L553 测试同步覆盖空值跟随语义。

### 7.4 R-1 裁定（已关闭）

- 修订稿 L29 标「R-1 裁定边界（选 B）」；初审时本会话无 Owner 裁定记录，经聚焦复审 surfaced 后 **Owner 于 2026-12-02 裁定选 B**。
- B 的实现自洽：谓词排除 `text-truncated`（L572）+ 按钮辅助文案收窄（L595）+ 排他回归（L553）；按钮主文案仍与规格 §6.3 原文一致。
- 规格 §13 已补 **D19** 裁定记录（「截断」仅指视觉页数上限，字符预算截断走重建索引/文件变更）。I-13 关闭，最终判定 `GO`。

---

## 8. 修订与校准处置记录（Gemini，2026-12-02）

按 Owner 拍板（**R-1 选 B**）与现码二次反证校准后，本轮对 [`2026-11-30-knowledge-base-m2-2-vision-transcription-offscreen.md`](./2026-11-30-knowledge-base-m2-2-vision-transcription-offscreen.md) 与 [`2026-11-30-knowledge-base-m2-3-embedding-hybrid-search-settings.md`](./2026-11-30-knowledge-base-m2-3-embedding-hybrid-search-settings.md) 完成以下修订：

1. **I-1（主链路与宿主全接线）**：M2-2 Task 6 补全 `prepareFile`（`sync-engine.ts:757-861`）与被首轮评审漏列的 `rebuildIndex`（`sync-engine.ts:1711-1777`）两条视觉转写接线；明确 `src/huaanwork-host/index.ts:345` 向 `createKnowledgeHost` 注入 `getKnowledgeNative` 与 `readSettings`，在 `host.ts` 创建 `visionTranscriber` 并将 `visionTranscriber.dispose()` 纳入 `host.dispose()` 1 秒预算；补充新文件 `syncNow`、关闭降级与 `rebuildIndex` 保留三项端到端回归。
2. **I-2（统一配置指纹与 5 处调用迁移）**：Task 1 声明复用 `./types.ts` 的 `MAX_VISION_PDF_PAGES` 并委托 `./extractors/extract-config.ts` 的 `computeExtractConfigHash`；Task 6 显式迁移 `sync-engine.ts` 全部 **5** 处无参 `computeExtractConfigHash()` 调用（`L712` / `L729` / `L814` / `L918` / `L1139`）至 `getExtractContext().extractConfigHash`。
3. **I-3（瞬态失败解闩与 `planForExistingDocument` 加固）**：Task 6 `storage-db.ts` 改为“视觉漂移门控组 + 无指纹不等限制的瞬态可恢复失败组”两段 SQL；`vision.ts` 规定 0 视觉页瞬态降级输出非视觉基准指纹；同步加固 `storage-db.ts:715` `planForExistingDocument()`，把 `status` / `status_reason` / `extract_mode` / `parsed_pages` 变化纳入失效条件，杜绝混合 PDF 补跑恢复后误保留旧 `organized_sha256`。
4. **I-4 / N-10（`VisionTranscribeResult`、映射表与单文档 fail-fast）**：Task 5 补齐 `VisionTranscribeResult` 契约、失败→状态映射表、0 视觉页基准指纹规则、`vision-failed` 判别测试，以及单文档遇 `network-blocked` / `redirect-blocked` / `vision-native-unavailable` / 致命 HTTP 错 / 超时立即中止的 fail-fast 回归。
5. **I-5（打包体积与分平台诚实标注）**：Task 7 与 Verification 补充无头 `verify:bundled` / `verify:licenses` 门禁与实跑前 `PACKAGED-PENDING` 登记，验收矩阵按 `macOS` / `Windows` 分栏标 `PENDING` / `BLOCKED`。
6. **I-6（重绑与云占位例外保留）**：Global Constraints 与 Task 6 显式豁免并保留 `sync-engine.ts:903-917`（云占位水合）与 `L918-925` / `L1138-1139`（`trigger === 'rebind'` 配置漂移重提）分支并补回归。
7. **I-7 / I-8 / I-9（离屏零出网、pdfjs v6 真实资产接口与 `asar: false` 定位）**：
   - `webRequest.onBeforeRequest` 明确不带 `urls` filter 注册；WebP 回退改用 `scaleImage(bytes, mimeType, maxEdgePx)` + `createImageBitmap(Blob)` 并标真 Electron 探针注记；
   - 按 `node_modules/pdfjs-dist` `6.5.438` 实核 API 校准：移除不存在的 `CMapReaderFactory`，改用单一 `InMemoryBinaryDataFactory` 承接 `cMapUrl` / `standardFontDataUrl` / `wasmUrl`，禁用 `useWasm: false`（防动态 fallback import），主进程按需/缓存读取本地目录注入页内内存字典，不把 ~3.8 MB 静态塞入 IIFE；
   - 按 `package.json:479` 全平台 `"asar": false` 实情校准定位模式（`src/` vs `lib/`），禁止每批重建/单次拼接 ~67 MB base64，改为有界分块 `executeJavaScript` 注入并标实测注记。
8. **I-10 / I-11 / N-11（`retrySkipped` 后台受理与生命周期 + `send()` 扩展）**：Task 6 `knowledge.retrySkipped` 保持第 109 条路由不增新路由、**不**进 `LONG_RUNNING_METHODS`、接受 `{ id, cancel?: boolean }` 并返回 `{ accepted, queuedCount }`；后台走完整 `stopSequence` + `maintaining` + `acquireLifecycleLock` + `runtime.chain` + `epoch`/`WHERE`/`retrySignal` 守卫与 `dispose()` 中止退场。Task 2 补齐 `host-runtime-bridge.ts:85-94` 私有 `send()` 的可选 `timeoutMs` 扩展，与 Task 3 串行队列入队/出队前 `AbortSignal` 校验对齐。
9. **I-12 / N-3（`visionWork` 上限、Transferable 与 pdfjs v6 `commonObjs`/`wasmUrl`）**：Task 4 新增 `MAX_VISION_WORK_EMBEDDED_BYTES = 32 MB` 与独立切片 `ArrayBuffer` Transferable 转移；明确按 `objId.startsWith('g_')` 区分 `page.commonObjs` / `page.objs`、严禁无回调同步 `get()`、显式处理 `ImageKind`（含 `GRAYSCALE_1BPP`）、在 `pdf-text.ts` 局部类型补齐所需成员并给 `getDocument` 补传 `wasmUrl`。
10. **I-13 / R-1（Owner 选 B）与其余 N 项 / 跨切点收口**：维持 6 个视觉原因集并排除 `text-truncated`（UI 附提示并加排他回归）；同步修正 `N-1`（行号 `435-461`）、`N-2`（删重复 `knowledge-base-busy`）、`N-4`（`../../mask-secrets.ts`）、`N-5`（取反 `! grep -rnE`）、`N-6`（逐文件 `git add` + 补 `knowledge-storage.spec.ts`）、`N-7`（承接 `legacy-doc-headers-footers-unsupported` M2-1 L44 文案）、`N-8`（M2-3 L539/L553 视觉下拉改为「自动（跟随当前激活模型）」）、`N-9`（`visionEnabled: false` 显式回归），并把 `KnowledgeBaseStats.retryableSkippedDocs?: number` 设为可选以兼容既有测试桩。

> **复审衔接**：本节为 Gemini 修订处置记录（修订时未签 GO）。主会话独立聚焦复审见 **§7**——已逐条核实全部 I 项落点、现码锚点与 pdfjs API 断言，经 Owner 裁定 R-1 选 B，**最终判定 `GO`**。

---

## 9. 补充独立复审（DeepSeek，2026-12-02）

- **审核方**：DeepSeek（Qoder 主会话），独立于 §7/§8 的 Gemini 修订与主会话聚焦复审。
- **对象**：修订后计划 [`2026-11-30-knowledge-base-m2-2-vision-transcription-offscreen.md`](./2026-11-30-knowledge-base-m2-2-vision-transcription-offscreen.md)（659 行）对照设计规格 [`2026-11-24-knowledge-base-design.md`](../specs/2026-11-24-knowledge-base-design.md)（v2.5，含 D19）与现码基线 `27682a95a6`。
- **方法**：两个独立只读评审面并行（S1 规格符合性与覆盖 / S2 现码锚点与技术断言可实施性），主会话对全部 B/I 逐条一手反证、核现码与 `pdfjs-dist` 源码后校准严重度；未采信 §7/§8 自述结论，未修改计划/规格/实现文件，未运行构建与测试。
- **判定**：**`ITERATE`（未达到可实施质量基准）。0 阻断 / 4 项同轮应补（`DS-I-1`～`DS-I-4`，DS 前缀避免与本稿既有 I 编号冲突）/ 11 项不阻断（`DS-N-1`～`DS-N-11`）。** 双通道物理隔离、零出网边界、§6.3 数值边界、路由账目与跨计划交接均成立，无需推翻总体方向；4 项 I 均为小改（预计计划正文 +40 行内），写回后复核即转 `GO`。**本轮无需 Owner 裁定。**
- **与 §7 的关系**：§7 列出的 13 项 I 与 11 项 N 落点经本轮抽查确实已关闭；但 §7 只核其上轮落点，未重开新面。本轮重新按规格与现码全量复审，新发现 4 处缺口，故修正“当前准入”。

### 9.1 同轮应补（DS-I）

**DS-I-1【数据通路】`visionWork` 的生产接口不存在**

- **位置**：计划 Task 4 Interfaces（L359–370）、Step 3.3（L406–408）、测试 Step 1（L380–384）。
- **证据**：`extractors/index.ts:86` 的 `extractFromBuffer(input): Promise<ExtractedDocument>` 只返回文档；`types.ts:120–129` 的 `ExtractedDocument` 无 `visionPages`/`embeddedImage`/`pdfBytes`；`ExtractFromBufferInput`（`extractors/index.ts:67–76`）无 `visionEnabled`/`maxVisionPdfPages`；`extraction-worker.ts:88` 现调用只传 `buffer`/`ext`/`maxDocTextBytes`。PDF 视觉页与嵌图只有提取器内部知道，Worker 无法按计划“自行附带 `visionWork`”。
- **修法**：Task 4 明确定义提取器返回 `{ doc, vision }`（或给 `ExtractFromBufferInput/Result` 增视觉返回与请求字段），写入 Interfaces 与 Files，并让测试断言该返回值。

**DS-I-2【补跑闭环】非 M2 图片扩展名去留未决，补跑计数会永久卡住**

- **位置**：计划 Task 4（L382、L405–406）、Task 6 SQL（L569–572）与 UI（L595）；规格 §6.2 图片行、D19。
- **证据**：`extractors/index.ts:54–65` 的 `IMAGE_EXTENSIONS` 含 `.gif`/`.bmp`/`.tif`/`.tiff`/`.heic`/`.heif`，:133–141 一律返回 `extractMode: 'vision'` + `skipped: 'needs-vision'`。计划锁 `VISION_IMAGE_EXTENSIONS` 为 png/jpg/jpeg/webp 四种，测试却写“保持 `unsupported-format` **或明确状态**”两可。按未改判读法，这类文件被 `retrySkipped` 计入、重跑后仍是 `needs-vision`，「补全（N 份）」永不清零。
- **修法**：钉死非 4 种图片扩展改判 `skipped: 'unsupported-format'`，或从补跑 SQL 排除，并补断言。

**DS-I-3【构建】新 IIFE 段缺 `clean:false` 与 pdfjs 内联机制**

- **位置**：计划 Task 3 Step 3.2（L291–292）。
- **证据**：`tsdown.config.ts` 三个既有段全部 `clean:false` 且共用 `outDir: 'lib'`（首段 `:74`，另有 `deps.alwaysBundle` 先例 `:82–90`）；`pdfjs-dist` 属 `package.json:414` dependencies，tsdown 默认外置。计划只说“将 `pdfjs-dist` 代码内联”，未给 `alwaysBundle`/`noExternal`，也未写 `clean:false`/`outDir`——照字面实施可能清空 `lib/`，或产出带裸 `import "pdfjs-dist"` 的 IIFE 导致 `executeJavaScript` 必坏。
- **修法**：写明沿用数组段（`clean:false`、`outDir: 'lib'`）并加 `deps.alwaysBundle: ['pdfjs-dist']`（或等价内联开关）。

**DS-I-4【规格判别】视觉页 AND 谓词缺负例**

- **位置**：规格 §6.3（“非空字符少于 30 **且** 含图像/绘图指令”）；计划架构 L7、实现 L397、夹具 L375–379。
- **证据**：现码 `pdf-text.ts:225–227` 仅按 `countNonWhitespace(text) < MIN_TEXT_PAGE_CHARS` 判视觉，无操作符合取；计划 `detectVisualPage` 只查操作符，测试仅有“低字符 + 操作符”正例与“纯空白”反例，缺“>30 字 + 含图像/绘图”反例。按实施步骤字面（纯操作符检测）不会被测出错判。
- **修法**：Step 3 明写合取条件（低文本 **且** 视觉操作符），补一条“>30 字 + 图像”不判视觉的断言。

### 9.2 不阻断（DS-N）

| 编号 | 位置 | 问题 / 修法 |
| :--- | :--- | :--- |
| DS-N-1 | 计划 L527 / L170 | 行号小漂移：`types.ts` 接口实为 242–251（计划 242–252）；`runtime.ts` 接口实为 163–168（计划 158–168）。 |
| DS-N-2 | 计划 L480 | Task 5 测试 #3“5 页…[1,2,3], [4,5,6], [7] 三批”页数与批数矛盾；拆成 5 页两批 / 7 页三批。 |
| DS-N-3 | 计划 L136 | `route-contract.spec.ts` 有**两份** settings 键表（125–156 与 303–322），`knowledge_vision_model_id` 需同步两处。 |
| DS-N-4 | 计划 L559 / L594 | `docReasonLabel` 只补 4 个视觉原因；D19 六因中 `needs-vision`/`partial-needs-vision` 仍裸码（M2-1 L44 要求“与视觉原因一并补齐”）。 |
| DS-N-5 | 计划 L489 / L503 | 单文档 fail-fast 漏 `network-error`（死端点 ECONNREFUSED 仍可能打满 50 页）；补入矩阵或显式说明。 |
| DS-N-6 | 计划 L191 / L297 | Host→主进程 RPC 仍整包 `pdfBase64`（~67 MB），与页内 `executeJavaScript` 分块不同层；补 RPC 分块或内存预算说明。 |
| DS-N-7 | 计划 L590 | `notifySettingsChanged` 未在 `KnowledgeHost` 接口/host.ts 步骤点名（语义已由调用点与测试固定）；补一行。 |
| DS-N-8 | 计划 L214 / L271 | 守卫先于 `loadURL('about:blank')` 与真机探针不互斥；若探针显示 about:blank 被拦截，写明次序回退。 |
| DS-N-9 | 计划 L306 | Task 3 Step 4 的 `grep` 路径假定仓库根 cwd；改用包内路径或显式 `cd`。 |
| DS-N-10 | 计划 L508 | chunker 选项名是 `maxTextBytes`（`chunker.ts:145`）；新接口字段映射即可，避免误改名。 |
| DS-N-11 | 计划 L645 / M2-3 L600 | 跨平台 `package:dir` 体积证据两计划均标 `PACKAGED-PENDING`；M2 发布门槛关闭前需明确认领方（发布流程或专门验收任务）。 |

### 9.3 已核实成立（本轮一手复核）

- **pdfjs v6（6.5.438）**：`BinaryDataFactory.fetch({kind,filename})` 三类资产成立；`useWorkerFetch:false` 才启用该工厂、“忽略 BinaryDataFactory”注释属 `useWorkerFetch` 非 `useWasm`；`CMapReaderFactory` 在 v6 types 零命中；`useWasm:false` 经 `WasmImage.#getJsInstance` 动态 import `*_nowasm_fallback.js`（worker 构建内实核）；`wasm/` 含 `jbig2.wasm`/`openjpeg.wasm`/`qcms_bg.wasm`；`globalThis.pdfjsWorker` 是 v6 fake-worker 正式入口（`pdf.mjs` 构造时优先检查）。
- **现码锚点**：`extract-config.ts:33-40`、`types.ts:20`、`sync-engine.ts` 无参哈希 712/729/814/918/1139、`stopSequence:1521`、`acquireLifecycleLock:1509`、`prepareFile:757`、云占位 903–917、rebind 918–925/1138–1139、rebuild 提取环 1711–1777、`routes.ts:669`、108 四处钉死、`host-rpc.ts:16`、`host-runtime-bridge.ts:85-94`、`electron-runtime.ts` 108/343/367/1011/856/888-921/927-939、`package.json:479 asar:false`、`host.ts:59`、`index.ts:345`、`storage-db.ts:715` 均属实。
- **语义**：`planForExistingDocument` 的 `sameContent`（现仅比 `sha256` + `extract_config_hash`）在计划加固后可支撑补跑后 `organized_sha256` 归零；D19 规格回填与 M2-3 L539/L553 交接无夹带、无硬冲突、无双重认领。

### 9.4 出口

- `DS-I-1`～`DS-I-4` 写回计划正文（`DS-I-4` 含一条负例断言）后，由同一审核方复核落点；确认关闭后本稿“当前准入”转 `GO`。
- `DS-N` 可顺手带上，不阻塞复审。
- 本轮无需 Owner 裁定；`DS-I-2` 若 Owner 对 gif/tif/heic 等格式是否纳入视觉转写有产品意见，可另立裁定，否则按工程默认（改判 `unsupported-format`）执行。
- **准入更新**：§10 对照现码校准了本节。`DS-I-2` 的「计数永不清零」与 `DS-N-11` 的「两计划均标 `PACKAGED-PENDING`」不成立；其余缺口已写入计划。当前准入以 §10 为准。

---

## 10. §9 校准与写回（2026-12-02）

- **对象**：§9 的 `DS-I-1`～`DS-I-4` 与 `DS-N-1`～`DS-N-11`。对照修订前计划、规格 §6.2 / §6.3 / D19、现码，以及 `tsdown@0.22.2` 的 `clean = true` 默认值与生产依赖外置逻辑。
- **结论**：4 项同轮应补里，3 项按原缺口写回，1 项（`DS-I-2`）保留处置、撤回后果。11 项不阻断里，10 项写回，`DS-N-11` 不采纳。没有需要 Owner 重新裁定的项。**当前准入：`GO`。**

### 10.1 夸大与误报

**`DS-I-1` 缺口成立，建议的包装返回值不采用。** `extractFromBuffer`（`extractors/index.ts:86`）只返回 `ExtractedDocument`，`extraction-worker.ts:88` 也只传入 `buffer` / `ext` / `maxDocTextBytes`。计划让 Worker「自行附带 `visionWork`」，但页检测只发生在提取器内部，这条缝确实没写上。计划自己的测试已经要求 `extractFromBuffer` 的返回值上带 `visionWork` 字段。改成 `{ doc, vision }` 会拆掉 `knowledge-extractors.spec.ts` 与 `knowledge-legacy-office.spec.ts` 里按文档字段直接读取的调用。写回为 `ExtractedDocument & { visionWork? }`。`maxVisionPdfPages` 不进提取器入参，页数截断仍只在 `vision.ts`，避免两处各截一次。

**`DS-I-2` 两可写法成立，「补全（N 份）永不清零」不成立。** 规格 §6.2 只列 `.png` / `.jpg` / `.jpeg` / `.webp`。现码 `IMAGE_EXTENSIONS`（`extractors/index.ts:54-65, 133-141`）把 `.gif` / `.bmp` / `.tif` / `.tiff` / `.heic` / `.heif` 记为 `needs-vision`。计划测试写成「`unsupported-format` 或明确状态」，实施时可以两读。但补跑漂移组的条件是 `extract_config_hash <> current` 且 `status_reason` 属于 `needs-vision` / `partial-needs-vision` / `vision-page-limit`。只要重提取把当前指纹写回，这份文档就退出漂移组；瞬态组不含 `needs-vision`。计数会清掉，不会死锁。真正的问题是这些文件在指纹变化时误入补跑集，而视觉管线转写不了它们。写回只钉死改判 `unsupported-format`，不另做 SQL 排除名单。

**`DS-I-3` 成立。** `tsdown.config.ts` 三段都是 `clean: false`、`outDir: 'lib'`。`tsdown@0.22.2` 在 `resolveUserConfig` 里把缺省 `clean` 设为 `true`，`cleanOutDir` 在各段写出之前按 `outDir` 删文件。`pdfjs-dist` 在 `package.json` dependencies，未列入 `deps.alwaysBundle` 时按生产依赖外置。计划只写「内联 pdfjs-dist」，照字面会清 `lib/`，或留下裸 `import "pdfjs-dist"`。

**`DS-I-4` 成立。** 规格 §6.3 与计划架构概述都是「非空字符少于 30 **且** 含图像/绘图指令」。Task 4 实现步骤只写了操作符检测。已有夹具覆盖「少字 + 图像」和「纯空白」，没有「同一页 >30 字 + 图像」。只按操作符实现不会被现有测试抓住。

**`DS-N-1` 行号漂移成立，复审给出的 `runtime.ts` 区间也偏了。** `KnowledgeBaseStats` 是 `types.ts:242-251`，计划写成 `242-252`。`KnowledgeNativeCapability` 的文档注释从 `runtime.ts:158` 到 `163`，接口本体是 `164-167`。计划的 `158-168` 多一行；复审写的 `163-168` 把注释结尾当成接口起点。写回 `158-167`。

**`DS-N-2` 成立。** 「5 页」与 `[1,2,3]`、`[4,5,6]`、`[7]` 三批不能同时成立。拆成 5 页两批、7 页三批。

**`DS-N-3` 成立。** `route-contract.spec.ts` 的 `CLIENT_REQUIRED_KEYS`（约 125–156 行）与 `SERVER_EXPECTED_KEYS`（约 303–334 行）被同一条测试做双向严格相等。计划只点了前一份。

**`DS-N-4` 成立。** D19 的六个视觉原因里，计划的 `docReasonLabel` 只列了后四个。`needs-vision` / `partial-needs-vision` 会继续显示裸码。M2-1 要求中文文案与视觉原因一起补。

**`DS-N-5` 成立。** `KnowledgeHttpFetchResult` 有 `network-error`，状态映射也把它收成 `vision-failed`，但 fail-fast 枚举没写它。死端点上的 `ECONNREFUSED` 可以不触发「请求次数 === 1」。

**`DS-N-6` 现象成立，不新增分块 RPC。** `KnowledgePdfRenderInput.pdfBase64` 仍是 Host→主进程的一整包；页内 `executeJavaScript` 分块盖不住这一层。约 67 MB 是 50 MB 文件上限的 base64 上界，不是典型体积。分块 RPC 是另一套协议，这里不需要。写回的是解码后丢掉 base64 字符串、不跨任务保留。

**`DS-N-7` 成立。** 测试和 `settings.set` 调用了 `notifySettingsChanged()`，全仓现码没有这个方法，`KnowledgeHost` 步骤也没点名它。

**`DS-N-8` 成立。** 守卫步骤要求 `loadURL('about:blank')` 之前装全取消，探针步骤又要求这次加载不被拦截。探针失败时没有回退，只能临时改成 scheme 白名单。写回：被拦截就不调用 `loadURL`，用窗口默认 `about:blank` 文档，仍然全取消。

**`DS-N-9` 成立，但是与本计划其它仓库根相对路径同一约定。** 补了一句「从仓库根目录执行」。

**`DS-N-10` 成立。** `chunkExtractedDocument` 的选项是 `maxTextBytes`（`chunker.ts:145`）。计划写成「按 `maxDocTextBytes` 切片」，容易被改成不存在的选项名。

**`DS-N-11` 不采纳。** M2-2 已把 `package:dir` 体积标为 `PACKAGED-PENDING`，这是上一轮 I-5 的诚实标注。M2-3 约 600 行是「M2 全仓无头门禁与 §11.2 真机验收清单」的任务标题，正文没有 `PACKAGED-PENDING`、`package:dir` 或 `addedBytes`。「两计划均标」不成立。不再单立认领方；未实跑仍不记 PASS。

### 10.2 写回位置

计划 [`2026-11-30-knowledge-base-m2-2-vision-transcription-offscreen.md`](./2026-11-30-knowledge-base-m2-2-vision-transcription-offscreen.md)：

1. Task 4：`ExtractFromBufferResult`、Worker 只抄返回值上的 `visionWork`、视觉页合取与「>30 字 + 图像」负例、六种表外图片改判 `unsupported-format`。
2. Task 6：表外图片不进补跑计数；旧 `needs-vision` 行重提取后改写；无 `visionWork` 时不调用 `transcribe`。
3. Task 3：第四段 `clean: false` 与 `deps.alwaysBundle: ['pdfjs-dist']`；`about:blank` 回退；整包 `pdfBase64` 的内存预算；仓库根目录执行 `grep`。
4. Task 1 / Task 5 / Task 6：两份 settings 键表、5 页与 7 页分列、`network-error` 进入 fail-fast、`maxTextBytes`、六个视觉原因的中文文案、`KnowledgeHost.notifySettingsChanged()`。
5. 行号锚点改为 `runtime.ts:158-167`、`types.ts:242-251`。

### 10.3 准入

成立的缺口已经写进计划正文。`DS-I-2` 按规格 §6.2 的四种图片执行，不把「计数永不清零」当作开工条件。`DS-N-11` 不改计划。**当前准入：`GO`。**

---

## 11. Grok 修订复核（DeepSeek，2026-12-02）

- **对象**：Grok 修订后的计划（690 行）与 §10 处置记录。
- **方法**：只读核对全部修订落点与 §10 两条反驳的事实依据；对照现码、规格与计划正文，不采信处置自述；未修改计划/规格/实现，未运行构建与测试。
- **判定**：**`GO`（0 阻断 / 0 同轮应补）。** 前轮 4 项 I 全部关闭；11 项 N 中 10 项写回关闭、`DS-N-11` 撤回；本轮未发现新缺口。

### 11.1 两条反驳的裁定

**`DS-I-2` 的「补全（N 份）永不清零」后果撤回。** 复核确认：漂移组 SQL（计划 L601）要求 `extract_config_hash <> current`；`retrySkipped` 重提取会把当前指纹写回（计划测试 L580 钉住「更新为新 `extract_config_hash` 且 `status: 'indexed'`」，L615 仅在带 `visionWork` 时才走转写），文档随即退出漂移组；瞬态组（L602）不含 `needs-vision`。因此即便不按 Grok 的改判方案，也不会死锁——我原先的后果推断忽略了重提取写回当前指纹。两可写法已钉死：表外六种图片无论视觉开关均改判 `skipped: 'unsupported-format'`、`extractMode: 'none'`（L408、L435），旧 `needs-vision` 行经补跑改写（L584、L615），缺口关闭。

**`DS-N-11` 撤回。** 复核 M2-3 计划 Task 6（L600–643）：确为「M2 全仓无头门禁与 §11.2 真机验收清单」，正文无 `PACKAGED-PENDING`、`package:dir`、`addedBytes` 字样，且全文检索零命中。「两计划均标 `PACKAGED-PENDING`」不成立。M2-2 的 `PACKAGED-PENDING` 是上一轮 I-5 的诚实挂起；跨平台打包实证属 M2 发布门槛，由发布流程执行，不作为 M2-2 计划缺陷。

### 11.2 修订落点抽查（全部关闭）

| 项 | 落点 | 复核结论 |
| :--- | :--- | :--- |
| DS-I-1 | 计划 L376–393（类型归属）、L401（合取夹具）、L409（负例）、L433（`extractFromBuffer` 返回交叉类型）、L437–438（Worker 只抄返回值） | 关闭。`ExtractionVisionWork` 可放提取器侧或 `types.ts` 并由 `extraction-pool.ts` 再导出，明确「提取器不得 import extraction-pool」；`visionEnabled` 进入提取器、`maxVisionPdfPages` 留在请求层；未采用 `{ doc, vision }` 包装的替换方案合理（避免拆既有测试调用）。 |
| DS-I-2 | 计划 L408、L435（改判）、L584、L615（旧行改写）、L601–602（SQL 不变） | 关闭（后果撤回，见 11.1）。 |
| DS-I-3 | 计划 L292–293 | 关闭。第四段写明 `outDir: 'lib'`、必须 `clean: false`（tsdown 0.22.2 默认 `true`）、`deps: { alwaysBundle: ['pdfjs-dist'] }`。 |
| DS-I-4 | 计划 L425（合取实现）、L401（`buildTextPageWithInlineImagePdf` 夹具）、L409（「>30 字 + 图像」不判视觉断言） | 关闭。 |
| DS-N-1 | 计划 L170（`runtime.ts:158-167`）、L557（`types.ts:242-251`） | 关闭；复核确认接口本体为 `runtime.ts:164-167`，计划区间含 JSDoc 起点，属可接受写法。 |
| DS-N-2 | 计划 L510 | 关闭（5 页两批 / 7 页三批分列）。 |
| DS-N-3 | 计划 L136 | 关闭（两份键表均点名）。 |
| DS-N-4 | 计划 L590、L625 | 关闭（6 个视觉原因含 `needs-vision` / `partial-needs-vision` 中文文案）。 |
| DS-N-5 | 计划 L519、L533 | 关闭（`network-error` 进入 fail-fast）。 |
| DS-N-6 | 计划 L191、L299 | 关闭（整包 RPC 保留，写明 67 MB 为上界与内存预算，不新增分块 RPC）。 |
| DS-N-7 | 计划 L619、L621 | 关闭（`KnowledgeHost.notifySettingsChanged()` 显式定义与调用）。 |
| DS-N-8 | 计划 L214、L271、L300 | 关闭（about:blank 被拦截时不调用 `loadURL`，禁止 scheme 白名单）。 |
| DS-N-9 | 计划 L305 | 关闭（命令从仓库根目录执行）。 |
| DS-N-10 | 计划 L538 | 关闭（`chunkExtractedDocument(doc, { maxTextBytes })`）。 |
| DS-N-11 | — | 撤回（见 11.1）。 |

### 11.3 复核注记（不影响准入）

- `retrySkipped` 后台序列（L615）只写「重跑 `pool.extractFile(..., retrySignal)`」，未像 `prepareFile`（L609）与 `rebuildIndex`（L610）那样显式列出 `{ extractConfigHash, visionEnabled, maxVisionPdfPages }` 透传。Step 1 测试（L580–584）会兜住 `visionEnabled`/指纹写回偏差；建议实施时顺手对齐两处已点名透传的写法，避免执行者只传 `retrySignal`。

### 11.4 准入

- 前轮 `DS-I-1`～`DS-I-4` 全部关闭；`DS-I-2` 后果与 `DS-N-11` 经反证撤回；本轮无新增 B/I。
- **当时准入：`GO`**（已被 §12 hy4 复核推翻），可按 Task 1→7 执行。执行期仍受 `AGENTS.md` 门禁约束（`env -u ELECTRON_RUN_AS_NODE corepack yarn check`，不与其它 `verify:aa` 并发）；计划 GO ≠ 门禁 PASS，真机验收逐项取证仍按 §11.2 矩阵诚实标注。

---

## 12. hy4 独立复核（2026-12-03）

- **审核方**：hy4（本轮独立复核；不采信 §7–§11 的自述结论，全部锚点一手核对）
- **对象**：修订后计划（690 行，Task 1–7）对照规格 v2.5（含 D19）、现码基线 `27682a95a6` 与 `tsdown@0.22.2` / `pdfjs-dist@6.5.438` 实装
- **方法**：逐条核实计划全部现码锚点与构建配置；对唯一新增 Important 项执行**最小 tsdown 实测构建**（临时探针文件已删除，未改任何源/计划文件）反证，并对修法做对照实测
- **判定**：**`ITERATE`（未达到可实施质量基准）。0 阻断 / 2 项同轮应补（`hy4-I-1`、`hy4-I-2`）/ 2 项不阻断（`hy4-N-1`、`hy4-N-2`）。** 前四轮 `GO` 结论被本轮推翻：`hy4-I-1` 会让零出网离屏渲染产物在 `executeJavaScript` 加载时必然失效；`hy4-I-2` 属内存/寿命估算的任务粒度歧义，非方向错误。
- **与 §7–§11 的关系**：§7–§11 的 I/N 项落点经抽查确实已关闭；但四轮均未重开「构建配置是否真正内联子路径导入」与「离屏窗口按批/按文档生命周期」两个面，故本轮新增 2 项 I。

### 12.1 同轮应补（hy4-I）

**`hy4-I-1`【构建·已实测】`deps.alwaysBundle: ['pdfjs-dist']` 无法内联计划实际使用的子路径导入，IIFE 产物必然失效**

- **位置**：计划 L286（Task 3 Step 3.1）、L293（Step 3.2）。
- **证据链**（全部一手核实 + 实测）：
  1. L286 明确要捆绑 `pdfjs-dist/legacy/build/pdf.mjs` 与 `pdfjs-dist/legacy/build/pdf.worker.mjs`（子路径导入）；`pdfjs-dist@6.5.438` 的 `package.json` 无 `exports` 字段、`main: build/pdf.mjs`，主入口不是 legacy 子路径。
  2. `tsdown@0.22.2` 的 `matchPattern`（`node_modules/tsdown/dist/general-Cp4NiJNK.mjs:22-29`）对字符串模式是 `id === pattern || picomatch(pattern)(id)`；实测 `picomatch('pdfjs-dist')('pdfjs-dist/legacy/build/pdf.mjs') === false`。
  3. `externalStrategy`（`format-DMceewlS.mjs:146-163`）先判 `jsAlwaysBundle(id)`（不匹配 → 不内联），随后命中生产依赖前缀规则 `deps.some(dep => id.startsWith(dep + '/'))` → **仍外置**。`pdfjs-dist` 在 `package.json:414` 的 `dependencies` 中。
  4. **实测构建**（最小 IIFE 段，`alwaysBundle: ['pdfjs-dist']`，`outDir` 指向 `/tmp`）：发出 `[MISSING_GLOBAL_NAME] No name was provided for external module "pdfjs-dist/legacy/build/pdf.worker.mjs"`，产物为 `(function(pdfjs_dist_legacy_build_pdf_worker_mjs) { console.log(pdfjs_dist_legacy_build_pdf_worker_mjs.WorkerMessageHandler) })(pdfjs_dist_legacy_build_pdf_worker_mjs)`——IIFE 依赖一个不存在的外部全局，`executeJavaScript` 注入后 `WorkerMessageHandler` 为 `undefined`，整条离屏渲染通路失效。
  5. **修法实测**：改为 `deps: { alwaysBundle: [/^pdfjs-dist(?:\/|$)/] }` 后重建，产物 2,249,156 B（pdfjs 完整内联），零外部全局引用、零裸 `import`。
- **修法**：计划 L293 的字符串模式改为正则 `[/^pdfjs-dist(?:\/|$)/]`（或 `['pdfjs-dist', 'pdfjs-dist/**']`）；并在 Task 3 Step 4 增加构建产物断言 `! grep -nE "^(import|export) .*from ['\"]pdfjs-dist" lib/knowledge-offscreen-renderer.js` 与「无 `MISSING_GLOBAL_NAME` 警告」，避免 DS-I-3 只改一半。

**`hy4-I-2`【寿命/预算】离屏窗口生命周期与内存预算的「任务」粒度歧义**

- **位置**：L191（`pdfBase64` 整包）、L298（窗口清理）、L299（内存预算）、L510（1–3 页/批）。
- **证据**：`renderPdfPages` 单次 `pages` 仅 1–3 页，但每次 RPC 都整包传 `pdfBase64`。`MAX_VISION_PDF_PAGES = 50` 的 50 页扫描件需 **≈17 次** `renderPdfPages`，每次重建窗口、重发 ~67 MB base64、重做一次完整 PDF 解析；而 L299 的「单任务按一份 base64 + 一份解码字节 + 页内分块缓冲估算」与 L298「绝不跨任务保留带数据的离屏缓存」把「任务」写成单次调用，估算与实测差 ≈17×。L298 内部「禁止每批重建窗口反复」与「单次渲染完毕即释放窗口」两句对「批」是哪种粒度读法相反。
- **修法**：明确「任务 = 一份文档」——在该文档的 17 次批量渲染间复用同一窗口与页内已解码 `pdfBytes`/pdfjs 实例，文档结束时才 `releaseKnowledgeOffscreenWindow()`；或若坚持每批建窗，则把内存预算改写为按批计并登记 17× IPC/解析代价为已知限制。补一条「7 页文档只建一次窗」的断言，消除歧义。

### 12.2 不阻断（hy4-N）

| 编号 | 位置 | 问题与修法 |
| :--- | :--- | :--- |
| hy4-N-1 | L51–56（Task 1 `Files:` 头） | 漏列 `tests/huaanwork-host/route-contract.spec.ts`，但 Step 3.1 与 `git add` 均要改它（与此前已闭合的 N-6 同类）。补入 `Files:` 头。 |
| hy4-N-2 | L614 / L622 | `retrySkipped` 在 `visionEnabled === false` 或维护锁 busy 时返回的具体错误码未钉、无断言（busy 可复用已有 `knowledge-base-busy`）。写明拒绝语义并补回归。 |

### 12.3 hy4 已核实成立（不重复前轮结论）

- 计划全部现码锚点一手核实成立：`types.ts:20`、`extract-config.ts:33-40`（`ExtractConfigOptions` 全可选、四输入齐全）、`host-rpc.ts:16/24`、`host-runtime-bridge.ts:85-99` 私有 `send()`、`sync-engine.ts:712/729/814/918/1139` 五处无参哈希、`storage-db.ts:698/715`、云占位 `903-917` 与重绑 `918-925/1138-1139`、`routes.spec.ts:59/252` = 108、`KnowledgeBaseView.tsx:187` `docReasonLabel` 现为裸码、`EXTRACTOR_PIPELINE_VERSION` 与 108 条路由。
- `pdfjs-dist@6.5.438` 真实 API：`BinaryDataFactory.fetch({kind, filename})` 三资产、`useWorkerFetch:false` 才启用工厂、`CMapReaderFactory` 零命中、`wasm/` 三 wasm 齐备、`globalThis.pdfjsWorker` fake-worker 入口。
- `workNetworkGateError` / `isLanEndpoint`（`network.ts:58/81`）、`readCappedBytes`（`http-cap.ts:31`）、`MIN_TEXT_PAGE_CHARS = 30`（`pdf-text.ts:62`）、`pool.extractFile(kbId, req, signal)` 均属实。
- 规格符合性：§6.3 数值边界、D19 六原因谓词与瞬态组两段 SQL、§10 补跑入口、路由 108→109 与 M2-3 的 109→110 交接、四处 `sync-engine` 例外保留、零出网无 filter 守卫与 `about:blank` 回退——均成立，无新增规格缺口或 fail-open 安全洞。

### 12.4 出口与复审准入

- `hy4-I-1`、`hy4-I-2` 写回计划正文后，按 §12.1 的实测方法复核：以正则模式重建 IIFE 并断言零外部全局引用；明确窗口/任务粒度并补「7 页一次建窗」断言。两 I 关闭即转 `GO`。
- `hy4-N-1`、`hy4-N-2` 可顺手带上，不阻塞复审。
- 本轮无需 Owner 裁定；`hy4-I-2` 若选择「每批建窗」需实施者接受 17× IPC/解析代价并登记为已知限制，不推翻双通道方向。
- **当前准入：`ITERATE`**（以本节为准）。计划 GO ≠ 门禁 PASS；执行期仍受 `AGENTS.md` 门禁与 §11.2 真机逐项取证约束。

---

## 13. 主会话对 §12 的独立反证与校准（2026-12-03）

- **审核方**：Qoder 主会话。不采信 hy4 自述实测，自建最小 IIFE 探针重跑对照（临时目录跑完即删，未改任何源/计划文件）；逐条核对计划、规格与现码锚点。
- **判定**：**§12 `ITERATE` 成立，维持为当前准入。** `hy4-I-1` 独立复现、完全成立；`hy4-I-2` 核心成立但需三处校准（§13.2）；`hy4-N-1`/`hy4-N-2` 成立；§12.3 锚点抽查全部吻合。0 阻断 / 2 同轮应补 / 2 不阻断的计数与 §12 一致。

### 13.1 `hy4-I-1` 独立复现（成立）

- **源码核实**：`tsdown@0.22.2` `matchPattern`（`general-Cp4NiJNK.mjs:22-29`）字符串模式为 `id === pattern || picomatch(pattern)(id)`；实测 `picomatch('pdfjs-dist')('pdfjs-dist/legacy/build/pdf.mjs') === false`、`picomatch('pdfjs-dist/**')` 与 `/^pdfjs-dist(?:\/|$)/` 均匹配。`externalStrategy`（`format-DMceewlS.mjs:146-163`）先判 `jsAlwaysBundle`（由 `normalizeDepsOptions` 包 `matchPattern` 构成），不中则命中 `deps.some(dep => id.startsWith(dep + '/'))` 生产依赖前缀外置。`pdfjs-dist@6.5.438` 无 `exports`、`main: build/pdf.mjs`；`package.json:414` 属 `dependencies`。均与 hy4 引用一致。
- **自跑探针**：字符串模式产物 **0.21 kB**，发 `[MISSING_GLOBAL_NAME]` 警告，IIFE 形如 `(function(pdfjs_dist_legacy_build_pdf_worker_mjs){…})(pdfjs_dist_legacy_build_pdf_worker_mjs)`，依赖不存在的外部全局；正则模式产物 **2,249,430 B**（hy4 报 2,249,156 B，差 274 B 来自探针入口路径注释，结论同一），IIFE 头 `(function() {` 零外部全局、零裸 `import`/`export`。
- **精度修正（不改结论）**：字符串产物经 `executeJavaScript` 注入时因未声明全局直接抛 `ReferenceError`，比 hy4 所述「`WorkerMessageHandler` 为 `undefined`」失效更早更彻底。
- **补充理由（支持把产物断言写进 Step 4）**：Task 3 Step 4 无头门禁走 mocked Electron，不加载真实 bundle；坏产物可通过全部无头门禁、直到真机验收才暴露。故 hy4 提议的「裸 `import` grep + 无 `MISSING_GLOBAL_NAME`」双断言必须与模式修正一并写回，只改模式不加断言仍可能回归。
- **严重度**：I 恰当。一行修正 + 已实测修法，方向不变；与 DS-I-3 同域同档。§9/§10 写回的 `['pdfjs-dist']` 修法本身有缺陷、§11 明言「未运行构建与测试」，hy4「前轮均未实测内联效果」属实。

### 13.2 `hy4-I-2` 校准（核心成立，三处措辞/处方需修正）

**成立部分（一手核实）**：L298 同段并存「禁止每批重建窗口反复」与「单次渲染完毕……立即调用 `releaseKnowledgeOffscreenWindow()`」，两种粒度读法冲突；L299「单任务」估算与「绝不跨任务保留」未定义「任务」；规格 L267 只钉「单次 1–3 页、超时 30 秒、adopt/quit 销毁」，未钉批间粒度；`KnowledgePdfRenderInput`（L190–195）无文档标识。`ceil(50/3) = 17` 次调用、每次整包 `pdfBase64`（L191/L299）属实。计划内部矛盾真实存在，写回钉死粒度是正当的 I。

**校准一：「估算与实测差 ≈17×」作为内存预算断言不成立。** L299 是峰值内存估算；两种粒度读法下峰值均 ≈1×（L289 每次渲染完毕即 `page.cleanup()`/`loadingTask.destroy()`/清空页内缓冲，无跨调用累积）。17× 是**累计 IPC 字节与整份 PDF 重解析次数**（时间/CPU 代价），不是同时内存。写回时须按此口径改写，不得把 L299 内存估算标为 17× 失真。

**校准二：17× 是最坏路径而非常态。** 仅当 50 页全为视觉页且嵌图抽取全部失败（纯矢量/不可安全转码扫描件）时走满 17 次离屏；嵌图优先路径（Task 4/5）完全不调 `renderPdfPages`。~67 MB 是 50 MB 上限的 base64 上界，非典型体积（L299 已写明）。

**校准三：修法 A 不是纯措辞修正。** 「任务 = 一份文档、跨 17 次调用复用窗口与已解码字节」需要文档身份或显式释放机制：现窄契约入参无 `docId`，`KnowledgeNativeCapability` 无 release 方法。选修法 A 必须同时写明机制（入参增可选文档令牌，或主进程按内容哈希缓存并定义逐出）；修法 B（每批建窗 + 登记累计代价为已知限制）与现契约兼容。写回必须二选一并钉死，不能留给实施者两读。

**严重度**：I 可接受（实施契约内部矛盾、实施者可两读），非正确性/安全缺陷；与 hy4「非方向错误」一致。

### 13.3 N 项与锚点抽查

- **`hy4-N-1` 成立**：Task 1 `Files:` 头（L51–56）漏 `route-contract.spec.ts`；L136 要改它、L161 `git add` 含它。N 档恰当。
- **`hy4-N-2` 成立**：L613「校验存在/非维护/非恢复态且 `visionEnabled === true`」未钉拒绝错误码，规格 §10 亦未钉；L585 只钉了补跑进行中**其它**操作的 busy。现码 `knowledge-base-busy` 约定真实存在（`sync-engine.ts:1305-1309`、`knowledgeLogic.ts:77`），busy 复用有据；`visionEnabled === false` 的拒绝码确属未钉。N 档恰当。
- **§12.3 锚点抽查全部吻合**：`types.ts:20`、`extract-config.ts:33-40`、`pdf-text.ts:62`、`sync-engine.ts:712/729/814/918/1139` 五处无参哈希、`routes.spec.ts:59/252 = 108`、`KnowledgeBaseView.tsx:187` 裸码现状、`host-runtime-bridge.ts:85` 私有 `send()`、`host-rpc.ts:16/24`、`network.ts:58/81`、`http-cap.ts:31`、`storage-db.ts:698/715`、云占位 `903-917`、重绑 `918`、`extraction-pool.ts:114`；pdfjs v6 API（`BinaryDataFactory`/`useWorkerFetch` 逻辑 `pdf.mjs:22641/22653`、`CMapReaderFactory` 零命中、`wasm/` 三 wasm、`globalThis.pdfjsWorker` 入口 `pdf.mjs:23578`）均属实。

### 13.4 出口与复审准入

- **维持 §12 `ITERATE`**。写回要求：
  1. `hy4-I-1`：L293 改正则（或 globstar），Task 3 Step 4 增「裸 `import` grep + 无 `MISSING_GLOBAL_NAME`」双产物断言；写回后按 §12.1/§13.1 实测法复核。
  2. `hy4-I-2`：A/B 二选一钉死。选 A 须补文档身份/释放机制与「7 页文档只建一次窗」断言；选 B 须把预算口径改为按批峰值、登记最坏路径累计 17× IPC/解析代价为已知限制，并按 §13.2 校准一修正「内存估算 17× 失真」措辞。
  3. `hy4-N-1`/`hy4-N-2` 顺手带上，不阻塞复审。
- 本轮无需 Owner 裁定；`hy4-I-2` 的 A/B 属工程取舍钉死项，写回方必须显式选择并记录，不得留给实施者自行两读。
- 措辞注记：「前四轮 GO 结论被推翻」中 §9 实为 ITERATE；现行有效 GO 出自 §10.3/§11.4，推翻实质正确。
- 两 I 关闭后转 `GO`。计划 GO ≠ 门禁 PASS；执行期仍受 `AGENTS.md` 门禁与真机逐项取证约束。

---

## 14. §13.4 写回与实测复核（2026-12-03）

- **执行方**：Qoder 主会话。按 §13.4 将两 I 两 N 写回计划正文（I-1 正则 + 双产物断言；I-2 选 B 钉死每批建窗），随后按 §12.1/§13.1 实测法自建探针复核（临时目录与日志跑完即删，未改任何源码）。
- **写回落点**（写回后行号，计划 695 行）：
  1. **hy4-I-1**：Task 3 Step 3.2（L295）改 `deps: { alwaysBundle: [/^pdfjs-dist(?:\/|$)/] }`，显式禁止字符串模式并写明 `matchPattern` 机制与 `ReferenceError` 后果；Task 3 Step 4（L310–318）构建日志捕获 + 「无 `MISSING_GLOBAL_NAME`」与「无裸 `import`/`export`」双产物断言，并写明 mocked Electron 不加载真实 bundle、产物断言是坏 bundle 在无头门禁内唯一拦截点。
  2. **hy4-I-2 选 B**：Task 3 Step 3.3（L300）钉死「任务 = 单次 `renderPdfPages` 调用，每批建窗，绝不跨调用复用窗口或页内数据」，删除「禁止每批重建窗口反复」矛盾句；（L301）峰值内存按单次调用 ≈1× 估算，登记最坏路径（50 页全视觉且嵌图抽取全败）`ceil(50/3) = 17` 次调用的**累计** IPC/解析 ≈17× 为已知限制，按 §13.2 校准一写明属时间/CPU 代价、非峰值内存，嵌图优先路径不产生该代价，不引入跨调用复用或文档身份缓存。Task 3 Step 1（L275）新增每批建窗断言：7 页文档 3 次调用 → `BrowserWindow` 构造 `=== 3`、`destroy()` `=== 3`、每次 `clearCache()`/`clearStorageData()`。
  3. **hy4-N-1**：Task 1 `Files:` 头（L57）补 `route-contract.spec.ts`。
  4. **hy4-N-2**：Task 6 `Files:`（L561）`types.ts:59-68` 的 `KnowledgeErrorCode` 增 `knowledge-vision-disabled`；Step 3.2（L618）钉死拒绝语义——`knowledge-base-not-found` / `knowledge-base-deleting` / `knowledge-base-busy` / `wiki-reset-pending` / `index-error` 对齐 `host.ts:371-384,1012-1013` 既有门禁，`visionEnabled !== true` 抛新码 `knowledge-vision-disabled`（`KNOWLEDGE_ERROR_STATUS` 映射 `409`）；Step 1（L590）拒绝码回归断言；Step 3.3（L629）`HUMANIZED_KNOWLEDGE_ERRORS` 中文文案；`host.retrySkipped` 同步段增 `visionEnabled` 检查（L625）。
- **实测复核证据**：
  - **正则变体（与写回后计划逐字一致）**：构建退出码 `0`；产物 **2,249,430 B**，IIFE 头 `(function() {` 零外部全局、零裸 `import`/`export`；断言一（无 `MISSING_GLOBAL_NAME`）退出码 `0`、断言二（无裸 `import`）退出码 `0`。**I-1 双断言 PASS**。
  - **对抗变体（旧字符串模式）**：构建退出码 `0`（构建本身不失败）；断言一退出码 `1`（`MISSING_GLOBAL_NAME` 命中，拦截成功）；断言二退出码 `0`（外部全局失效模式无裸 import，grep 单独漏检）。证明双断言缺一不可，与 §13.1 补充理由一致。
  - **I-2 文本复核**：矛盾句已消除、「任务」粒度唯一、17× 口径已按校准一修正、每批建窗断言已就位。3 构造/3 销毁的运行时行为属 Task 3 实施期测试证据，本轮不预 claim PASS。
  - 计划 `git diff --check` 干净；全文不再有生效的字符串 `alwaysBundle` 模式（仅存于禁止条款引文）。
- **准入**：**`GO`**（`hy4-I-1`/`hy4-I-2` 关闭，`hy4-N-1`/`hy4-N-2` 已写回；§12/§13 的 `ITERATE` 解除）。计划 GO ≠ 门禁 PASS；执行期仍受 `AGENTS.md` 门禁（`env -u ELECTRON_RUN_AS_NODE corepack yarn check`，不与其它 `verify:aa` 并发）与 §11.2 真机逐项取证约束；最坏路径 17× 累计 IPC/解析代价已作为已知限制登记于计划正文。

---

## 15. hy4 第二轮独立复核（2026-12-03）

- **审核方**：hy4（本会话模型 Hy4 flash；第二轮独立复核，不采信 §7–§14 的自述结论，全部锚点一手核对）
- **对象**：当前工作树计划（695 行，Task 1–7）对照规格 v2.5（含 D19）、现码基线 `27682a95a6` 与 `tsdown@0.22.2` / `pdfjs-dist@6.5.438` 实装
- **方法**：三个独立只读评审面并行（R1 规格符合性与覆盖 / R2 现码锚点与可实施性 / R3 构建·零出网·生命周期），主会话对全部 B/I 与关键 N 项逐条独立反证、核一手来源后校准严重度；对阻断项自建**最小 tsdown 实测构建**（`/tmp` 探针跑完即删）。经用户明确授权写回本评审文档；未修改计划、规格、实现或测试文件，未运行全仓门禁。
- **判定**：**`ITERATE`（未达到可实施质量基准）**。1 阻断 / 2 同轮应补 / 5 不阻断。§14 的 `GO` 被推翻：前五轮只验 `alwaysBundle` 正则与「裸 `import` / `MISSING_GLOBAL_NAME`」双断言，未重开「产物文件名」「跨模块页数字段透传」「零出网 session 接线断言」三个面。

### 15.1 阻断（hy4-2-B）

**`hy4-2-B-1`【构建·已实测】IIFE 产物文件名与计划三处引用不一致，核心链路与门禁同时失效**

- **位置**：计划 L293–295（Task 3 Step 3.2）、L298、L312（Step 4）、L681（打包登记）。
- **证据链**（全部一手核实 + 实测）：
  1. 计划 L293–295 列 `format: 'iife'`、`platform: 'browser'`、`minify: false`、`sourcemap: true`、`clean: false`、`outDir: 'lib'`、`deps: { alwaysBundle: [/^pdfjs-dist(?:\/|$)/] }`，**未含** `outputOptions.entryFileNames`。
  2. 实测最小 tsdown 探针（选项与计划逐字一致）：产物为 `lib/r.iife.js`；加 `fixedExtension: false` 仍为 `lib/r.iife.js`；仅 `outputOptions: { entryFileNames: '[name].js' }` 产出 `lib/r2.js`。
  3. 现码 `tsdown.config.ts:111-113` 的 preload 段已有 `outputOptions.entryFileNames: '[name].cjs'` 先例，可直接复用。
  4. 后果：L298 `new URL('./knowledge-offscreen-renderer.js', import.meta.url)` 必然 ENOENT → `renderPdfPages` 全挂；L312 `! grep … lib/knowledge-offscreen-renderer.js` 在文件不存在时 grep 退出码 `2` → `!` 得 `1` → 门禁假失败（或有人以空 stub 文件使断言失效）。
- **修法**：第四段补 `outputOptions: { entryFileNames: '[name].js' }`，同步 L298/L312/L681；Step 4 增产物存在性断言 `test -f lib/knowledge-offscreen-renderer.js`。
- **严重度**：B。核心链路必然失效，且现有双断言恰好拦不住。

### 15.2 同轮应补（hy4-2-I）

**`hy4-2-I-1`【数据通路】转写页数字段未透传到存储**

- **位置**：计划 L492–493、L515、L614、L615、L620。
- **规则与实证**：规格 §7.1:313 要求 `upsertDocument` 与 `upsertRebuildDocument` 两条路径都透传 PDF 页数字段，§9.4:539 要求「已解析前 50/182 页」。计划定义 `parsedPages?`/`totalPages?` 并在 L515 单测断言（`parsedPages: 2, totalPages: 5`），但三处写库步骤只写「以转写结果写 `storage.upsertDocument`/`upsertRebuildDocument`」，未点名页数字段。现码 `sync-engine.ts:853-854,1774-1775` 用 `extracted.doc.parsedPages`；`pdf-text.ts:257-266` 对扫描页返回 `parsedPages: 0, totalPages: 5`。照现码写会得到 `0/5` 而非 `2/5`。
- **修法**：L614/L615/L620 显式要求 `upsert*` 输入带 `transcribed.parsedPages`/`transcribed.totalPages`（纯提取路径才回退 `extracted.doc`），补一条经 `knowledge.docs` 的端到端断言（截断 `2/5` + 全转 `5/5`）。

**`hy4-2-I-2`【零出网】partition 接线不变量无断言**

- **位置**：计划 L214、L215、L277。
- **规则与实证**：规格 §6.3 要求「无条件拒绝该 partition 全部请求」。L214 断言 `show`/`offscreen`/`sandbox`/无 `preload`/拒绝 `persist:`，但**未断言** `webPreferences.partition === partition`；L215 又只喂 `fakeSession`。实现者若忘把窗口绑到 `session.fromPartition(partition)`，守卫装到别的 session，构成真 fail-open，现测试看不见。L277 探针只走 `about:blank`/`createImageBitmap`，未在隔离 partition 内实际发起 `fetch`/`ws`。
- **修法**：L214 增 `webPreferences.partition === partition` 断言，并断言守卫使用 `session.fromPartition(partition)`；L277 补「在隔离 partition 内发起 `fetch('https://…')`/`ws:` 并被取消」的对抗探针并记录所走路径。

### 15.3 不阻断（hy4-2-N）

| 编号 | 位置 | 问题与修法 |
| :--- | :--- | :--- |
| hy4-2-N-1 | 计划 L428–435；`pdf-text.ts:230-234` | `getTextContent()` 后立即 `page.cleanup()`；`getOperatorList()`/`objs` 视觉检测须在同 `try` 内清理前完成，Task 4 点名该时序。 |
| hy4-2-N-2 | 计划 L374/L388；`pdf-text.ts:64-68` | `PdfTextExtractionInput` 未声明 `visionEnabled`；`exactOptionalPropertyTypes` 下 `index.ts:104` 转发会报错，补 `readonly visionEnabled?: boolean`。 |
| hy4-2-N-3 | 计划 L31/L221/L277；`host-rpc.ts:16` | 35 s RPC 从 send 起算、30 s 渲染从 handler 起算，前置开销 >5 s 会先被 host 拒绝；L277 实测该开销或把 30 s 改从 handler 起算。 |
| hy4-2-N-4 | 计划 L533/L621 | `dispose()` 未写明 abort 后立即返回、不 await 在途 30 s 渲染，否则击穿 950 ms 退场预算。 |
| hy4-2-N-5 | 计划 L290/L604–605；`storage-db.ts:698/715/1092` | 行号精度：`getStats` 实为 `:1092`，`:698/:715` 是 `planForExistingDocument`/`sameContent`；`!useWorkerFetch` 下 `qcms_bg.wasm` 非必需（`jbig2`/`openjpeg` 才是）。 |

### 15.4 本轮已核实成立（不重复前轮结论）

- **规格覆盖**：§6.3 合取判定与「>30 字 + 图像」负例、嵌图优先、1568 px / 1–3 页 / 30 s / 并发 1 / `MAX_VISION_PDF_PAGES = 50` 测试缝；§6.2 四种图片 + 六种表外格式改判；§6.4 云占位与重绑两例外保留；D19 六原因与 `text-truncated` 排除、瞬态组不受指纹门控但受 `visionEnabled` 门控；`PACKAGED-PENDING` 与分平台 `PENDING`/`BLOCKED` 矩阵。
- **路由与交接**：108→109 四处契约、`{ id, cancel: true }` 复用同路由、`{ accepted, queuedCount }` 非阻塞、不入 `LONG_RUNNING_METHODS`；M2-1 的 13 个原因与页眉页脚文案、M2-3 的 110 路由与设置页认领无冲突。
- **构建与安全（前轮面）**：tsdown `clean` 默认 `true` 与字符串模式失效、正则 `alwaysBundle` 内联、双产物断言；pdfjs v6 `BinaryDataFactory.fetch`/`CMapReaderFactory` 零命中/三 wasm/`globalThis.pdfjsWorker`；零 `sharp` 门禁。
- **现码锚点**：`types.ts:20/59-68/242-251`、`extract-config.ts:33-40`、五处无参哈希 `712/729/814/918/1139`、`stopSequence:1521`、`acquireLifecycleLock:1509`、`prepareFile:757`、rebuild `1711-1777`、`host-rpc.ts:16/24`、`electron-runtime.ts:343/367/1011`、`routes.ts:669`、`KnowledgeBaseView.tsx:187` 裸码现状均属实；三路面中 `api.spec.ts` 初报的路径错误经复核实为 L32 裸文件名简写，L570/L635/L656 路径正确，已撤回。

### 15.5 出口与复审准入

- `hy4-2-B-1` / `hy4-2-I-1` / `hy4-2-I-2` 写回计划正文后，按 §15.1 的实测法复核：重建 IIFE 并断言**产物存在** + 零外部全局 + 无裸 `import`；复核页数字段经 `knowledge.docs` 端到端；复核 partition 接线断言与对抗探针。三项关闭即转 `GO`。
- `hy4-2-N-1`～`hy4-2-N-5` 可顺手带上，不阻塞复审。
- 本轮无需 Owner 裁定：三项均为工程钉死项，不推翻双通道物理隔离与零出网方向。
- **当前准入：`ITERATE`**（以本节为准）。计划 GO ≠ 门禁 PASS；执行期仍受 `AGENTS.md` 门禁与 §11.2 真机逐项取证约束；最坏路径 17× 累计 IPC/解析代价仍为已登记限制。

---

## 16. 主会话对 §15 的独立反证与校准（2026-12-03）

- **审核方**：Qoder 主会话。不采信 hy4 自述实测，自建三变体命名探针（真实入口名 `knowledge-offscreen-renderer.ts`、选项与计划逐字一致，跑完即删）；逐条核对规格与现码锚点。
- **判定**：**§15 `ITERATE` 成立，维持为当前准入。** 1 B / 2 I / 5 N 计数与 §15 一致；`hy4-2-B-1` 核心独立复现，但其门禁后果子断言方向反了（实际行为更严重，见 §16.1）；其余各项全部成立。

### 16.1 `hy4-2-B-1` 独立复现（成立，B 恰当；一处子断言校准）

- **源码核实**：tsdown `build-BxT2lm9L.mjs:449` 对 iife/umd **无条件**追加 `.${format}` 后缀；`fixedExtension` 只影响 es/cjs 的扩展名选择（`options-DWGUHu4D.mjs:718` 默认 `platform === 'node'`），不影响 iife 后缀；`outExtensions` 也只改扩展名、不去后缀。故唯一修法是 `outputOptions.entryFileNames`。
- **自跑三变体探针**（iife / browser / minify:false / sourcemap:true / clean:false / 正则 alwaysBundle）：
  - 与计划逐字一致选项 → 产物 `knowledge-offscreen-renderer.iife.js`；
  - 加 `fixedExtension: false` → **仍** `.iife.js`（hy4 该子断言成立）；
  - 加 `outputOptions: { entryFileNames: '[name].js' }` → `knowledge-offscreen-renderer.js`（修法成立）。
  - 三变体均零 `MISSING_GLOBAL_NAME`（正则内联不受命名影响）。
- **现码先例**：`tsdown.config.ts:111-113` preload 段 `entryFileNames: '[name].cjs'` 属实。
- **校准（方向反了，实际更严重）**：hy4 称「文件不存在时 grep 退出码 `2` → `!` 得 `1` → 门禁假失败」。实测相反：grep 退出码 `2`，`!` 取反得 **`0`，门禁静默通过（假通过）**。即文件名错误时双断言（构建日志干净 + grep 对缺失文件静默放行）**全绿**，无头门禁完全失明，只有真机 `new URL` ENOENT 才暴露。这强化 B 严重度与 `test -f` 存在性断言的必要性；修法本身不受影响。
- **后果核实**：计划 L298 `new URL('./knowledge-offscreen-renderer.js', …)` 必然 ENOENT → `renderPdfPages` 全挂；L312 grep、L681 打包登记同名引用属实。三处引用本身写的就是 `.js`，补 `entryFileNames` 后产物与引用自然一致，无需改引用文本。
- **前轮盲区认领**：§14 探针只验「内联」（对探针实际产物名 grep），未把「产物文件名契约」与计划三处引用对照；本轮把存在性 + 文件名断言补进实测法。

### 16.2 `hy4-2-I-1` / `hy4-2-I-2`（均成立）

- **I-1**：规格 L313（§7.1 两条 upsert 透传页数字段）、L539（§9.4「已解析前 50/182 页」）属实；现码 `sync-engine.ts:853-854/1774-1775` 取 `extracted.doc.parsedPages`；`pdf-text.ts:257-264` 纯扫描分支 `parsedPages: 0`。计划 L492–493 定义字段、L515/L539 只断言 transcribe 层，L614/L615/L620 三处写库未点名 `transcribed.parsedPages/totalPages`，无 `knowledge.docs` 端到端断言。照现码惯性实施会写 `0/5` 而非 `2/5`，缺口真实。I 恰当。
- **I-2**：全计划 grep `fromPartition` / `webPreferences.partition` **零命中**；L214/L271 断言列表无 partition 绑定；L215 守卫只喂 `fakeSession`；L277 探针无隔离 partition 内 `fetch`/`ws` 对抗项。窗口若未绑 `session.fromPartition(partition)`，守卫装到空 session，构成真 fail-open 且现有测试全绿。I 恰当（安全不变量断言缺口，非方向错误）。

### 16.3 `hy4-2-N-1`～`N-5`（全部成立，N-5 一处澄清）

- **N-1**：`pdf-text.ts:230-234` 确为 `getTextContent` 后 `finally page.cleanup()`，视觉检测在 cleanup 之后；Task 4 须点名「`getOperatorList`/`objs` 取数在 cleanup 前、同 `try` 内完成」。成立。
- **N-2**：`PdfTextExtractionInput`（`pdf-text.ts:64-68`）无 `visionEnabled`；`index.ts:104` 只转发三字段；`exactOptionalPropertyTypes` 下补转发必类型错，typecheck 会抓，N 恰当。成立。
- **N-3**：`host-rpc.ts:24-36` `setTimeout(abort, timeoutMs)` 自 `call()` 发送起算；35 s RPC 与 30 s 渲染起算点差 + 前置分块注入开销 >5 s 会先被 host 拒绝；计划未钉 30 s 起算点。成立（L277 探针已测 IPC 耗时，顺带补测即可）。
- **N-4**：计划 L533 `dispose()` 只写「置标志并中止 AbortController 集合」，未写明「abort 后立即返回、不 await 在途渲染」；L624 并入 950 ms 退场预算。成立。
- **N-5**：`getStats` 实为 `storage-db.ts:1092`；`qcms_bg.wasm` 在 `!useWorkerFetch` 下非必需——`pdf.worker.mjs:8340-8343` `QCMS.setOptions` 于 `!useWorkerFetch` 时直接 `#useWasm = false`；jbig2/openjpeg 经 `FetchBinaryData` 工厂路径（`14424-14431`）才是必需。澄清：计划 L604 本身未给 `getStats` 错行号，行号纠正主要对 §12.3 锚点清单；L610「`:715 planForExistingDocument()`」指向该函数内 `sameContent` 行（函数起点 698），可接受、可收紧。成立（trivial）。

### 16.4 §15.4 锚点抽查与出口

- 抽查全部吻合：`prepareFile:757`、`acquireLifecycleLock:1509`、`stopSequence:1521`、`routes.ts:669` `ROUTE_TABLE`、`electron-runtime.ts:343/367/1011`（adoptHostShell/createShellDisposer/prepareToQuit）、`types.ts:59-68`、`host-rpc.ts:16/24`。`api.spec.ts` 路径误报已在 §15.4 自行撤回，诚实处置 noted。
- **出口：维持 `ITERATE`**。写回要求：
  1. **B-1**：第四段补 `outputOptions: { entryFileNames: '[name].js' }`；Step 4 在 grep 前增 `test -f dsh-plugin-huaanwork/lib/knowledge-offscreen-renderer.js` 存在性断言。写回后按 §16.1 三变体法复核：产物存在 + 文件名与三处引用一致 + 零外部全局 + 无裸 `import`。
  2. **I-1**：L614/L615/L620 显式点名 `upsert*` 输入带 `transcribed.parsedPages/totalPages`（纯提取路径才回退 `extracted.doc`），补经 `knowledge.docs` 的端到端断言（截断 `2/5` + 全转 `5/5`）。
  3. **I-2**：实现步骤点名窗口 `webPreferences.partition` 与守卫 `session.fromPartition(partition)` 同源绑定；L214 增 `webPreferences.partition === partition` 与守卫 session 绑定断言；L277 探针补「隔离 partition 内发起 `fetch('https://…')`/`ws:` 被取消」对抗项并记录所走路径。
  4. **N-1～N-5** 顺手带上，不阻塞复审。
- 本轮无需 Owner 裁定；三项均为工程钉死项，不推翻双通道物理隔离与零出网方向。
- 三项关闭后转 `GO`。计划 GO ≠ 门禁 PASS；执行期仍受 `AGENTS.md` 门禁与 §11.2 真机逐项取证约束。

---

## 17. §16.4 写回与实测复核（2026-12-03）

- **执行方**：Qoder 主会话。按 §16.4 将 `hy4-2-B-1` / `hy4-2-I-1` / `hy4-2-I-2` 与 `hy4-2-N-1`～`N-5` 写回计划正文（695 → 700 行），随后按 §16.1 实测法自建探针复核（临时目录与日志跑完即删，未改任何源码）。
- **写回落点**（写回后行号）：
  1. **B-1**：Task 3 Step 3.2（L296）第四段补 `outputOptions: { entryFileNames: '[name].js' }`，写明 `.iife` 后缀无条件追加、`fixedExtension`/`outExtensions` 去不掉、漏写则三处引用 ENOENT 且 `! grep` 静默假通过；Step 4（L313）在 grep 前增 `test -f dsh-plugin-huaanwork/lib/knowledge-offscreen-renderer.js` 存在性断言，Expected 改为**三产物断言**并写明取反陷阱。资产定位（L299）、Step 4 grep（L315）、Task 7 打包登记（L686）三处引用本就是 `.js`，补开关后产物与引用自然一致，未改引用文本。
  2. **I-1**：`prepareFile`（L619）、`rebuildIndex`（L620）、`retrySkipped` 后台序列（L625）三处写库显式点名 `parsedPages`/`totalPages` 取 `transcribed.*`，仅纯提取路径回退 `extracted.doc`，并写明照现码惯性会得 `0/N`；Task 6 Step 1（L584）增经 `knowledge.docs` 的端到端断言（截断 `2/5` + 全转 `5/5`，`syncNow` 与 `rebuildIndex` 双路径）。
  3. **I-2**：Task 2 实现（L233）点名 `knowledgeOffscreenWindowOptions` 写 `webPreferences.partition` 恒等入参；Task 3 实现（L301）新增「partition 同源绑定」 bullet——窗口经 `session.fromPartition(...)` 取 session、守卫接收同一对象、严禁窗口默认 session + 守卫隔离 partition 的 fail-open；测试（L214）增 `webPreferences.partition === partition` 断言、（L272）增守卫 session 与窗口 `webContents.session` 严格同一断言；探针（L278）增隔离 partition 内 `fetch('https://example.invalid/')` / `new WebSocket('wss://example.invalid/')` 被取消的对抗项并记录路径。
  4. **N-1/N-2**：Task 4 Step 3.1（L429）点名 `PdfTextExtractionInput` 补 `visionEnabled?` 与 `index.ts:104` 转发、`getOperatorList`/`objs` 取数移到 `page.cleanup()` 之前同 `try` 内。
  5. **N-3**：30 s 预算自 handler 进入起算（含分块注入）钉入 L302；探针（L278）补前置开销实测与 35 s RPC 余量确认，开销挤压余量时上调 `timeoutMs` 而非压缩渲染预算。
  6. **N-4**：`vision.ts` `dispose()`（L537）写明 abort 后立即返回、绝不 await 在途渲染/HTTP，保 950 ms 退场预算。
  7. **N-5**：`getStats:1092` / `planForExistingDocument:698` 行号钉入 L609，二阶坑引用收紧为 `698/715`（L615）；资产清单（L291）移除 `qcms_bg.wasm` 必需项，写明 `useWorkerFetch: false` 下 `QCMS.setOptions` 直接禁用、不注入。
- **实测复核证据**（最终配置 = 正则 alwaysBundle + `entryFileNames: '[name].js'`，真实入口名）：
  - 构建退出码 `0`；`test -f lib/knowledge-offscreen-renderer.js` 退出码 `0`（**产物存在且文件名与计划三处引用一致**）；
  - 无 `MISSING_GLOBAL_NAME` 断言退出码 `0`；无裸 `import`/`export` 断言退出码 `0`；
  - 产物 **2,249,509 B**，IIFE 头 `(function() {` 零外部全局。**B-1 三断言 PASS**。
  - I-1/I-2/N 项为契约与断言钉死项，经文本一致性复核（关键短语 grep 全中、`git diff --check` 干净、qcms 仅存于「非必需」条款）；端到端页数、partition 绑定与 fetch/ws 对抗探针的运行时行为属实施期测试证据，本轮不预 claim PASS。
- **准入**：**`GO`**（`hy4-2-B-1`/`I-1`/`I-2` 关闭，`N-1`～`N-5` 已写回；§15/§16 的 `ITERATE` 解除）。计划 GO ≠ 门禁 PASS；执行期仍受 `AGENTS.md` 门禁（`env -u ELECTRON_RUN_AS_NODE corepack yarn check`，不与其它 `verify:aa` 并发）与 §11.2 真机逐项取证约束；最坏路径 17× 累计 IPC/解析代价仍为已登记限制。

---

## 18. Step 5 审核：全量复核与四项 Important（2026-12-03）

- **审核对象**：当前 M2-2 计划正文（700 行，`HEAD = 331f8b09bc7a`）与设计规格 v2.5；§17 的写回成果不重复评审。
- **方法**：先对上一轮两项候选做反证，再分规格覆盖、原生渲染、同步状态机、接口/UI/测试四个面全量复查；对可实证项运行最小 Node/真实临时 SQLite 探针。探针未改仓库文件，临时目录已清理，`git status --short` 为空。
- **判定**：**`ITERATE`**。新增 **4 项 Important**（`S5-I-1`～`S5-I-4`），0 项新增 Blocker；§17 的 `GO` 取代。三项数据/状态问题已实证，一项为明确的计划缺口。

### 18.1 上一轮候选的校准（避免误报）

1. **pdfjs `RenderParameters.canvas` 必填**：类型事实成立（`pdfjs-dist/types/src/display/api.d.ts:405`），计划 L292 的 `page.render({ canvasContext, viewport })` 会触发严格 `typecheck`；但运行时可从 `canvasContext.canvas` 推导，修正为 `{ canvas: null, canvasContext, viewport }` 即可。**降为 Minor，不作为本轮 Important。**
2. **普通同步/重建缺少视觉任务取消接线**：原 Important 撤回。`runtime.epoch` 阻止旧结果写库，`stopSequence()` 等待 `runtime.chain` 收尾，Host 退场由并行 `visionTranscriber.dispose()` 受 950 ms 预算保护；规格未要求暂停监听立即取消视觉 HTTP/渲染。准确描述是“维护响应可能等待当前视觉任务完成”，属响应性改进项。
3. **pdfjs detach `pdfBytes` 怀疑**：实测排除。当前 `pdf-text.ts` 使用内存 fake worker；最小探针中 `getDocument()` 完成后输入 `data.buffer.byteLength` 仍为 `8192`，未 detach。`sendWithPromise(..., [data.buffer])` 只有在真实可转移 MessagePort 上才产生 detach，不能据源码静态推断当前路径必现。

### 18.2 `S5-I-1`：纯扫描 PDF 转写成功后漏报文本截断

- **计划位置**：L543–546。
- **规格位置**：§2.3（L75）单文档 10 MB / 500 片硬上限；§9.4（L539）截断状态汇总。
- **复现证据**：以 `status: 'indexed'`、`extractMode: 'vision'` 的纯扫描文档调用现有 `chunkExtractedDocument()`，注入 `maxTextBytes: 1000`，实际输出：

```json
{"inputStatus":"indexed","truncated":true,"chunks":1,"outputBytes":999,"statusIfPlanMappingUnchanged":"indexed","requiredStatus":"partial","requiredReason":"text-truncated"}
```

- **失败路径**：L543 规定“全部视觉页成功 → `indexed`”；L546 虽调用切片器，但未像混合 PDF 一样把 `truncated: true` 提升为 `partial: 'text-truncated'`。50 页纯扫描 PDF 全部转写成功但超 10 MB / 500 片时，界面显示完整索引、截断汇总漏计；按 D19 又不能经 `retrySkipped` 补跑。
- **最小修法**：Task 5 明确纯扫描路径在切片截断时同样返回 `partial: 'text-truncated'`，并补“视觉全部成功 + 500/10 MB 截断”判别测试。

### 18.3 `S5-I-2`：补跑成功后的整理通知被维护锁吞掉

- **计划位置**：L625、L630。
- **源码锚点**：`host.ts:1382-1384`（通知同步进入 `scheduleEvaluate`）、`organizer.ts:962-973`（同步筛候选且空候选不重试）、`host.ts:1034-1042`（`maintainingIds` 直接跳过）。
- **复现证据**：真实 `createKnowledgeOrganizer().scheduleEvaluate()` 探针得到：

```json
[{"maintaining":true,"admitted":false},{"maintaining":false,"admitted":true}]
```

单独执行维护期间一次评估并等待后，调用次数仍为 `1`，无自行重试。

- **失败路径**：计划在后台序列中、`maintainingIds` 解锁前调用 `onIndexCommitted`；整理评估同步过滤掉该库。暂停监听的库补跑成功后 `organized_sha256` 已清空，但之后没有周期对账兜底，新增视觉内容长期不进入 Wiki。
- **最小修法**：在解锁后重新通知整理，或显式排队一次解锁后的评估；补“暂停监听 + 补跑成功 + 解锁后实际进入整理”的端到端测试。

### 18.4 `S5-I-3`：重建误继承旧 `organized_sha256`

- **计划位置**：L615、L620。
- **源码锚点**：`storage-db.ts:1508-1519`。
- **复现证据**：真实临时 SQLite 库先写入 2 页 `indexed` 文档并标记整理；重建时以同 sha、同配置指纹、`partial: 'vision-failed'`、`parsedPages: 1` 提交，实际结果：

```json
{"commit":true,"inputStatus":"partial","inputReason":"vision-failed","inputParsedPages":1,"storedStatus":"partial","storedReason":"vision-failed","storedParsedPages":1,"organizedSha256":"same-sha","expectedOrganizedSha256":null}
```

- **失败路径**：计划只加固普通路径 `planForExistingDocument.sameContent`，重建 staging 仍只比较 sha、配置指纹和 Wiki 卡片有效性，不比较本次提取的 `status` / `statusReason` / `extractMode` / `parsedPages`。内容减少却保留旧整理指纹，阶段 2 跳过重整理，Wiki 保留过期结论。
- **最小修法**：staging 继承采用与普通路径一致的内容有效性判断；补“同指纹但视觉部分失败/页数减少时不得继承”的重建回归。

### 18.5 `S5-I-4`：`retrySkipped` 缺单文件失败隔离与后台拒绝收口

- **计划位置**：L625、L632。
- **源码锚点**：`sync-engine.ts:823-838`（普通路径区分 `aborted` / `retryable` / `record-error`，失败写错误行后继续）、`knowledge-routes.ts:333-335`（手动整理后台任务 `.catch()` 先例）。
- **失败路径**：计划只写“否则按提取结果写库”，未定义 `pool.extractFile()` 返回 `!ok` 的错误落库/继续策略，也未消费后台 `done` 的 rejection。批次首份文件提取或写库失败时，后续候选不再处理；路由已返回 `accepted: true`，用户看不到失败，且可能产生未处理拒绝。
- **最小修法**：复用普通路径 `classifyFailure` 口径，区分取消、可重试与确定性错误；后台 `done` 增加脱敏错误日志及状态/事件收口；补“首份失败、后续继续”和“后台 rejection 被消费”测试。

### 18.6 Step 5 出口

- `S5-I-1`～`S5-I-4` 全部写入计划正文并完成针对性复审后，才恢复 `GO`。
- 本轮无需 Owner 裁定；均为工程状态机/失败闭环修正，不推翻双通道隔离与零出网方向。
- 计划 GO ≠ 门禁 PASS；执行期仍受 `AGENTS.md` 门禁与 §11.2 真机逐项取证约束。

---

## 19. 主会话对 §18 的独立反证与校准（2026-12-03）

- **执行方**：Qoder 主会话。不采信 §18 结论，按其锚点重读一手源码，并自建三类探针独立复现（真实临时 SQLite 走 `openKnowledgeDb` / `markOrganizedAtomic` / `beginRebuildStaging`；真实 `chunkExtractedDocument`；真实 `createKnowledgeOrganizer().scheduleEvaluate()` 配假 host 候选筛）。探针建在 `/tmp` 外部目录、跑完即删，未改任何仓库源码；`git status --short` 仅剩本评审稿自身。
- **总判定**：**四项 Important 全部成立，零误报**。源码锚点逐一核对吻合（`host.ts:1382`/`1037`、`organizer.ts:962`/`973`、`storage-db.ts:1513-1518`、`sync-engine.ts:823-838`、`knowledge-routes.ts:333-335`、`api.d.ts:405`）。**三处措辞/影响面需校准，一处需补强先例**；严重度维持 4 Important / 0 Blocker。

### 19.1 `S5-I-1`（成立，Important 恰当；两处措辞校准）

- **机制确证**：`chunkExtractedDocument`（`chunker.ts:138-186`）只返回 `{ chunks, truncated }`，**从不改 `status`**；提升 `partial: 'text-truncated'` 是调用方职责，现码唯一先例在 `extraction-worker.ts:97-99`。计划 L544 为混合 PDF 明写该提升，L543 纯扫描路径只写「全部视觉页成功 → `indexed`」，L546 只说「再经切片器切片」——**不对称是客观文本事实**，实现者照抄即漏报。
- **校准 1（探针证明力）**：§18.2 注入 `maxTextBytes: 1000` 的探针只证明「切片器不改 status」（这是设计如此，非缺陷），**不构成计划缺陷的实证**。缺陷凭据是 L543/L544 的文本不对称 + D19 排除后果，不是该 JSON。
- **校准 2（可达性，实测）**：`MAX_VISION_PDF_PAGES = 50` 是硬常量、无设置项、仅允许注入更小值（计划 L27）。实测 50 页纯扫描文档：
  - 8,000 字/页 → **500 片、`truncated: true`、1,138,329 B**；
  - 6,000 字/页 → 450 片、`truncated: false`；4,500 字/页 → 350 片。
  即 **500 片上限可达，但需 ≈≥7,000 字/页持续 50 页**（密集扫描件/表格版式），属低概率真实场景。
- **校准 3（10 MB 分支不可达）**：`CHUNK_MAX_CHARS = 800`（`chunker.ts:26`）× 500 片 ⇒ 视觉路径切片输出上界 ≈1.6 MB（即便 4 B/字），**永远先触 500 片、10 MB 分支在视觉路径不可达**。§18.2「超 10 MB / 500 片」应收紧为「500 片」。
- **后果确证**：规格 D19（L633）明写 `text-truncated` **不纳入** `retrySkipped`，故漏报文档既显示完整索引、又不进截断汇总（§9.4）、又不能补跑。三重后果成立，Important 恰当。

### 19.2 `S5-I-2`（成立，Important 恰当；一处补强、一处影响面校准）

- **独立复现**：假 host 在 `maintaining` 时返回空候选，真实 `scheduleEvaluate()` 结果 `[{"maintaining":true,"candidates":0,"listCalls":1},{"afterWaitMs":300,"listCalls":1,"selfRetried":false},{"maintaining":false,"listCalls":2}]`——**空候选不自行重试**确证。`maintaining` 过滤本身由 `host.ts:1037` 一手读码确证（`deletingIds.has || maintainingIds.has → continue`）。 organizer 仅两处自排期（`organizer.ts:621` 零进展退避、`954` 批后 `scheduleNext`），候选被过滤即无 claim、无自排期。
- **补强（现码已有正确先例，计划是偏离）**：`engine.rebuildIndex`（`sync-engine.ts:1596-1864`）**全程不调 `onIndexCommitted`**；`host.rebuildIndex` 在 `finally` 里 `maintainingIds.delete(kbId)`（`host.ts:902`）**之后**才 `notifyOrganizerPending(kbId)`（`host.ts:913`，且排除 `wiki-reset-pending` / `index-error`）。计划把通知放在解锁前，是对既有正确模式的偏离，修法即照抄该模式。
- **校准（影响面）**：`notifyPending` 是**全局**排期（`index.ts:380` 忽略 `kbId`、扫整个注册表），所以任一其它库提交、手动整理或用户队列排空都会顺带救回本库；未暂停监听的库还会在下次周期对账自愈（`canRunBackgroundSync` 排除 `watchPaused`，`sync-engine.ts:444-449`）。故「长期不进入 Wiki」只在**单库 + 暂停监听（或源不可用）+ 无其它整理活动**时成立，不是普遍永久丢失。措辞应加此边界。

### 19.3 `S5-I-3`（成立，实证逐字复现）

- **独立复现**（真实临时 SQLite，2 页 `indexed` + 已 mark 整理 → 同 sha / 同配置指纹 / `partial: 'vision-failed'` / `parsedPages: 1` 提交 staging）：
  `{"marked":true,"storedStatus":"partial","storedReason":"vision-failed","storedParsedPages":1,"organizedSha256":"same-sha","expectedOrganizedSha256":null}`——与 §18.4 逐字一致。
- **精确落点补充**（§18.4 只给了继承判定，修法需要三处）：`RebuildSnapshotDoc`（`storage-db.ts:250-255`）只带 `docId`/`wikiNotePath`/`organizedSha256`/`extractConfigHash`，**缺 4 个内容有效性字段**；`readSnapshotFromDb` 的 SELECT（`storage-db.ts:1332`）未取这 4 列；继承判定在 `storage-db.ts:1513-1518`。普通路径口径在 `planForExistingDocument`（`storage-db.ts:698`，`sameContent` 在 `715`）。
- 内容减少却保留旧整理指纹 ⇒ 阶段 2 跳过重整理、Wiki 留过期结论。Important 恰当。

### 19.4 `S5-I-4`（成立，计划缺口确证；一处措辞校准）

- **缺口确证**：全计划 grep `classifyFailure` / `record-error` / `失败隔离` / `catch` / `rejection` **零命中**。普通路径 `sync-engine.ts:823-838` 与后台 `.catch()` 先例 `knowledge-routes.ts:333-335` 均存在且规格 §2.3 明写「单文件失败隔离」，计划确实未落到 `retrySkipped`。
- **校准（后果是条件式，不是已实证）**：「首份失败后续不再处理」是**实现者采用最直白 `await` 串行写法时**的后果，不是已运行观测；应写成条件式缺口而非既定行为。
- **补充（收口位置）**：`host` 侧若用 `void done.finally(() => maintainingIds.delete(...))` 摘门闩，`finally` 会**继续传播拒绝**，同样产生未处理拒绝；收口必须 `.catch()` 在 `.then()` 之前。另：Desktop 自带 uncaught-exception handler 保留 `unhandledRejection`（`desktop-logger.ts:138-143`），故后果是日志/潜在崩溃而非静默丢失，§18.5 的「可能」措辞恰当。

### 19.5 §18.1 三项自校准复核（全部成立，无需翻案）

1. **`canvas` 必填降 Minor——成立**。`api.d.ts:405` 为必填 `canvas: HTMLCanvasElement | null`；运行时 `pdf.mjs:23050` 的 `canvas = canvasContext.canvas` 是**解构默认值，仅 `undefined` 时生效**，显式 `canvas: null` 走 `pdf.mjs:24260` 的 `_canvasContext` 分支（类型注释明确祝福该用法），故处方 `{ canvas: null, canvasContext, viewport }` 正确。Task 3 Step 4 的 `typecheck` 必然拦住，降 Minor 恰当。
2. **取消接线撤回——成立**。`sync-engine` 无 per-runtime `AbortController`（只有 `pool.abortAndDrainKb`），`stopSequence:1536` `await runtime.chain`；退场由并行 `visionTranscriber.dispose()` 在 950 ms 预算内保护。要做到暂停即时取消视觉需新增 per-runtime controller，属响应性改进而非本轮钉死项。
3. **`pdfBytes` detach 排除——成立**。实测 Node 下 `typeof Worker === 'undefined'`，pdfjs 走 fake worker（`pdf.mjs:23535`/`23583`），无真实 MessagePort 结构化克隆转移，不会 detach。静态读 `sendWithPromise(..., [data.buffer])` 推断必现是误报，撤回正确。

### 19.6 出口与复审准入

- **出口：维持 `ITERATE`**。写回要求（校准后）：
  1. **`S5-I-1`**：Task 5 纯扫描路径补「切片截断 → `partial: 'text-truncated'`」，并把提升规则写成**全路径统一**（照 `extraction-worker.ts:97-99`），优先级与混合路径一致（`text-truncated` 先于 `vision-page-limit`）；补「视觉全成功 + 切片截断」判别测试（经 `maxDocTextBytes` 测试缝注入，不假装 10 MB 可达）。
  2. **`S5-I-2`**：`retrySkipped` 的整理通知移到**引擎 `finally` 释放维护锁 + host `maintainingIds.delete` 之后**，照 `host.rebuildIndex:902/913` 模式并排除两种恢复相位；补「暂停监听 + 补跑成功 + 解锁后实际进入整理」端到端测试。
  3. **`S5-I-3`**：`RebuildSnapshotDoc` 与 `readSnapshotFromDb` SELECT 补 4 字段，staging 继承采用与 `planForExistingDocument.sameContent` 一致的内容有效性判断；补「同指纹但视觉部分失败/页数减少时不得继承」重建回归。
  4. **`S5-I-4`**：`retrySkipped` 复用 `classifyFailure` 口径做单文件失败隔离，后台 `done` 先 `.catch` 脱敏日志再 `.then` 收口；补「首份失败、后续继续」与「后台 rejection 被消费」测试。
  5. **Minor 顺手**：Task 3 渲染调用改 `{ canvas: null, canvasContext, viewport }`。
- 本轮无需 Owner 裁定；四项均为工程状态机/失败闭环修正，不推翻双通道物理隔离与零出网方向。
- 四项关闭后转 `GO`。计划 GO ≠ 门禁 PASS；执行期仍受 `AGENTS.md` 门禁与 §11.2 真机逐项取证约束。

---

## 20. §19.6 写回与针对性复核（2026-12-03）

- **执行方**：Qoder 主会话。按 §19.6 将四项 Important 与 `canvas` Minor 写回计划正文（**700 → 731 行**），随后逐处读回落点做针对性复核。未改任何源码；`git diff --check` 退出码 `0`；`git status --short` 仅本评审稿与 M2-2 计划两份文档。
- **写回落点**（写回后行号）：
  1. **`S5-I-1`**：Task 5 Step 3.4 纯扫描分支（**L544**）补「未报错但先触字符/切片上限 → `partial: 'text-truncated'`」；新增 Step 3.6（**L548-550**）把提升写成**全路径统一规则**并钉死优先级 `失败原因 > text-truncated > vision-page-limit`（沿用 L545 混合路径既有口径，未新增裁定），附 §19.1 实测可达性与「10 MB 不可达」告诫；Task 5 Step 1 新增第 8 条判别测试（**L528**），经 `maxDocTextBytes` 测试缝注入，覆盖三条路径 + 两组优先级。
  2. **`S5-I-2`**：Task 6 Step 3.2 后台序列（**L634**）删去维护期内的 `onIndexCommitted`，汇总改用**既有** `sync_completed` 事件；新增「整理通知必须在解锁之后」bullet（**L636-637**）钉死 `host.rebuildIndex:902/913` 先例与影响面边界；Step 3.3 新增 `.catch().then()` 收口代码块（**L643-659**），顺序为 `catch → maintainingIds.delete → refreshStats → 相位守卫 → notifyOrganizerPending → notifyChanged`；Step 1 新增「解锁后实际进入整理」端到端测试（**L601**，`watchPaused: true` 排除自愈，并要求反向回归变红）。
  3. **`S5-I-3`**：Task 6 Step 3.1 新增 staging 三处同改 bullet（**L624**）——`RebuildSnapshotDoc:250-255` 补四字段、`readSnapshotFromDb` SELECT `1332` 补四列、继承判定 `1513-1518` 与 `sameContent` 逐条同口径；Step 1 新增重建回归（**L589**），四字段各造一组变化 + 四项全同仍继承的保守回归。
  4. **`S5-I-4`**：Task 6 Step 3.2 新增单文件失败隔离 bullet（**L635**），五类 `classifyFailure` 分支逐一钉死并要求写库抛错同样隔离；Step 3.3 收口块消费 `done` 拒绝；Step 1 新增「首份失败、后续继续」（**L602**）与「后台 rejection 被消费 + `unhandledRejection` 计数 0」（**L603**）两条测试。
  5. **Minor**：Task 3 渲染调用（**L292**）改 `page.render({ canvas: null, canvasContext, viewport })`，并写明必填类型事实与 `pdf.mjs:23050/24260` 运行时依据。
- **针对性复核（本轮实做，非文本 grep 充数）**：
  - **自洽性**：读回 L543-550 发现初稿「三条路径都必须落 `text-truncated`」与同段「失败原因保留」自相矛盾，已改为「映射结果仍为 `indexed` 时才提升」，与 `extraction-worker.ts:97-99` 先例逐字对齐；优先级与 L545 混合路径一致，无双重口径。
  - **不越界**：初稿曾发明 `retry_failed` 事件种类与 `routeCtx.logger` / `describeError` 调用。核查后全部撤回——`KnowledgeEventKind`（`types.ts:72-91`）是**封闭联合**，新增会牵动客户端标签与契约测试；`host.ts` 无 logger 注入（既有约定是 `console.warn`，`458`/`1386`），`describeError` 是各模块**私有未导出**助手。改用既有 `sync_completed` / `file_error` / `file_skipped` + `runtime.lastError` 状态帧收口，`maskSecrets` 按 `events.ts:22` 先例从 `'../../mask-secrets.ts'` 导入。
  - **引用真实性**：收口块引用的 `disposed`（`host.ts:309`）、`notifyChanged`（`464`）、`refreshStats`（`500`）、`maintainingIds`、`notifyOrganizerPending`（`1382`）与 `appendRuntimeEvent` 均已核实存在；`classifyFailure` 五分支与 `sync-engine.ts:823-838` 现码逐条对齐。
  - **并发/退场不回归**：`maintainingIds` 改由 `.then` 摘除后，`done` 落定到微任务之间并发调用仍见门闩 → 继续返回 `knowledge-base-busy`（fail-closed，与 I-10/I-11 既有测试不冲突）；退场路径 `notifyOrganizerPending` 落到已 dispose 的 organizer 时 `scheduleEvaluate` 首行即返回，无副作用。
  - **关键短语落盘**：`S5-I-1`×3 / `S5-I-2`×3 / `S5-I-3`×2 / `S5-I-4`×4 / `canvas: null` / `classifyFailure` / `readSnapshotFromDb` / `1513-1518` / `unhandledRejection` / 「不新增 `KnowledgeEventKind`」全部命中。
- **证据边界（不预 claim）**：§19 的三类探针证明的是**修复前缺陷真实存在**；四项修复的运行时行为（端到端截断状态、解锁后实际开批、staging 不继承、首份失败后续继续、零未处理拒绝）属**实施期测试证据**，本轮只做契约与落点钉死，不声称已 PASS。
- **准入**：**`GO`**（`S5-I-1`～`S5-I-4` 与 `canvas` Minor 已写回并经针对性复核；§18 的 `ITERATE` 解除）。计划 GO ≠ 门禁 PASS；执行期仍受 `AGENTS.md` 门禁（`env -u ELECTRON_RUN_AS_NODE corepack yarn check`，不与其它 `verify:aa` 并发）与 §11.2 真机逐项取证约束；最坏路径 17× 累计 IPC/解析代价仍为已登记限制。

---

## 21. qwen4 修订复核：两项关闭、两项残留（2026-12-03）

- **复核对象**：qwen4 写回后的 M2-2 计划（700 → 731 行）及 §20 的 `GO` 结论。
- **方法**：只读检查计划 diff、逐项对照现码和新增测试；对规则冲突运行最小状态探针。未修改计划或源码，未运行完整构建/测试。
- **判定**：**`ITERATE`**。`S5-I-2` / `S5-I-3` 关闭，`canvas` Minor 关闭；`S5-I-1` / `S5-I-4` 仍有 Important 残留。§20 的 `GO` 撤回，其余已关闭评审不重开。

### 21.1 已关闭项

1. **`S5-I-2`（解锁后通知整理）关闭**：计划 L634-637 已移除维护期内的 `onIndexCommitted`；L643-655 的 `.catch().then()` 顺序正确——先消费拒绝，再摘 `maintainingIds`，随后刷新统计并通知整理。暂停监听 + 解锁后实际开批的端到端测试已补齐。
2. **`S5-I-3`（重建误继承整理指纹）关闭**：计划 L624 完整覆盖 `RebuildSnapshotDoc` 补四字段、`readSnapshotFromDb` SELECT 补四列、staging 继承判定与 `sameContent` 同口径三处；四字段分别变化及全同仍继承的回归测试完整。
3. **`canvas` Minor 关闭**：计划 L292 已改为 `page.render({ canvas: null, canvasContext, viewport })`，与 pdfjs v6 必填类型及 context 运行时分支一致。

### 21.2 残留 `S5-I-1`：截断提升规则与优先级矛盾

- **计划位置**：L548-550；相关测试 L528。
- **冲突**：L548 规定只有映射结果仍为 `indexed` 时才提升为 `partial: 'text-truncated'`；同段优先级又要求「页数上限 + 切片截断」时 `text-truncated` 优先于 `vision-page-limit`。同时触顶时原状态已是 `partial: 'vision-page-limit'`，不满足「仍为 indexed」，按提升规则不会覆盖。
- **最小状态探针**：

```json
{
  "indexed": "partial/text-truncated",
  "pageLimit": "partial/vision-page-limit",
  "expectedPageLimit": "partial/text-truncated"
}
```

- **影响**：L528 测试期望 `text-truncated`，实现者却无法同时满足 L548 规则与优先级；二者会改变 `retrySkipped` 资格和界面截断原因。
- **最小修法**：提升条件改为——`indexed + truncated` → `partial: 'text-truncated'`；`partial: 'vision-page-limit' + truncated` → `partial: 'text-truncated'`；已是失败原因则保留失败原因。

### 21.3 残留 `S5-I-4`：整批失败的用户可见性没有写接入线

- **计划位置**：L643-660；相关测试 L603。
- **现状**：host 收口块的 `.catch()` 只写脱敏 `console.warn`，随后摘锁、刷新统计、通知整理；L660 声称整批失败经 `runtime.lastError + 状态帧收口`，但没有任何步骤写入 `runtime.lastError`。
- **源码事实**：`runtime` 是 `sync-engine.ts` 的私有状态，`getState()` 在 `sync-engine.ts:1979` 仅透传已有 `lastError`；host 收口代码没有对应接口或权限。L603 测试也只断言日志、锁释放和 `unhandledRejection === 0`，未断言状态帧含错误。
- **失败场景**：后台整批抛错后，拒绝被消费、维护锁释放，但界面状态没有错误，用户仍看不到补跑失败。
- **最小修法**：在引擎 `done` 的 catch 中设置脱敏后的 `runtime.lastError` 并触发 `onStateChanged`，再 rethrow 给 host 收口；或新增明确的引擎错误状态接口。测试需断言 `knowledge/changed` 摘要包含 `lastError`。

### 21.4 出口

- 仅剩上述两项规则/接线修正；完成后可恢复 `GO`，无需重开其它评审或 Owner 裁定。
- 计划 GO ≠ 门禁 PASS；执行期仍受 `AGENTS.md` 门禁与 §11.2 真机逐项取证约束。

---

## 22. 主会话对 §21 的复核、校准与写回（2026-12-03）

- **执行方**：Qoder 主会话。两项残留逐一独立核实后写回（计划 **731 → 739 行**）。未改任何源码；`git diff --check` 退出码 `0`；`git status --short` 仅本评审稿与 M2-2 计划两份文档。
- **判定**：两项残留**全部成立，零误报**。其中 `S5-I-1` 是 §20 自修时新引入的矛盾（我在 §20 修掉一处矛盾又造出另一处，如实记账）；`S5-I-4` 的缺口成立，但 **§21.3 的最小修法不足以达成它自己声明的目标**，需补一处才闭环。

### 22.1 `S5-I-1` 残留（成立，Important 恰当）

- 逐字复核 §20 写回的 L548：提升门是「映射结果**仍为 `indexed`**」，同段优先级却要求「页数上限 + 切片截断 → `text-truncated` 优先」。同时触顶时状态已是 `partial: 'vision-page-limit'`，过不了提升门 ⇒ **规则与优先级互相抵消**，L528 测试无法被任何实现同时满足。§21.2 的状态探针结论正确。
- **写回**：提升条件改为**三档**（L548-552）——`indexed + truncated` → `text-truncated`；`partial: 'vision-page-limit' + truncated` → **改写**为 `text-truncated`；已落失败原因 → 保留失败原因。并把 L544/L545 两条 PDF 路径的「先触…否则…」歧义措辞改成「切片截断 → `text-truncated`（同时触页数上限仍以此为准）；仅触页数上限 → `vision-page-limit`」。L528 测试补第二档的显式注入（`maxVisionPdfPages = 2` + 小 `maxDocTextBytes` 同时触顶）与「仅页数上限仍落 `vision-page-limit`」的保守回归。

### 22.2 `S5-I-4` 残留（成立；处方需补强）

- **缺口确证**：`runtime` 是 `sync-engine.ts` 私有状态，`lastError` 的 14 处写入全在引擎内（`533`/`547`/`648`/`659`/`1013`/`1053`/`1255`/`1279`/`1359`/`1376`/`1579`/`1846`），`getState` 只在 `1979` 透传；host 收口块确实无接口可写。§20 的 L660「经 `runtime.lastError` + 状态帧收口」是**无落点的空话**，§21.3 抓得对。
- **校准（§21.3 处方不足）**：只写 `lastError` + `onStateChanged` **仍看不到失败**——`lastError` 虽在 `KnowledgeBaseStateWire`（`rpc-types.ts:777`）上，但 `src/client-huaanwork/` **零消费者**（全目录 grep 只命中该类型声明与 `api.ts` 里一个同名局部变量，无任何组件读它）。真实可见面是整理事件页：渲染 `record.summary` + 级别徽标（`KnowledgeBaseView.tsx:1305-1312`），`relPath` 可选。
- **再校准（不能用 `sync_completed` 顶替）**：`EVENT_FILTERS`（`events.ts:55-74`）按**种类**而非级别分胶囊，`sync_completed: ['sync']`，即便 `level: 'error'` 也进不了「告警与错误」。既有 19 种里 `file_error: ['alerts']` 且 `relPath` 可选，是唯一非操作专属的告警位。
- **写回**（L640-643）：引擎 `catch` 四步钉死——① 写脱敏 `runtime.lastError`（`describeError` 用本模块私有助手 `sync-engine.ts:238`，`maskSecrets` 按 `events.ts:22` 先例新增导入）；② 追加既有 `file_error` 事件（`level: 'error'`、无 `relPath`、`summary` 写「补全扫描件失败：<脱敏原因>」）；③ `notifyStateChanged(runtime)`（`sync-engine.ts:335`）；④ rethrow 交 host `.catch()`。L668 改为明确 **host 只消费拒绝 + 摘门闩 + 通知，不负责错误落盘**。L607 测试从 3 条断言扩到 6 条，新增 `state.lastError` 非空且脱敏、`filter: 'alerts'` 能读到该事件，并写明「⑤⑥ 缺一即判红」。
- **不新增种类**：`retry_failed` 需同改 `types.ts:72-91` 封闭联合、`EVENT_FILTERS` 编译期全覆盖锁、`rpc-types.ts` 线上联合与契约测试，超出最小修法，明确**不做**。`lastError` 全仓无清空点，本任务不新增清空逻辑。

### 22.3 §21.1 三项关闭复核

- `S5-I-2` / `S5-I-3` / `canvas` Minor 的关闭判定与落点行号复核吻合，不重开。本轮编辑曾误把 `S5-I-2` bullet 的抬头并入 `lastError` 注记，读回时发现并已拆回原状（L643/644），`S5-I-2` 正文未丢失。

### 22.4 出口与准入

- **准入**：**`GO`**（`S5-I-1` / `S5-I-4` 残留已按校准后处方写回；§21 的 `ITERATE` 解除，§20 的 `GO` 恢复）。四项 Important 与 `canvas` Minor 全部关闭，无需 Owner 裁定。
- **证据边界**：本轮是契约与落点钉死 + 一手源码核实；三档提升、引擎错误落盘与告警可见性的运行时行为属**实施期测试证据**，不预 claim PASS。
- 计划 GO ≠ 门禁 PASS；执行期仍受 `AGENTS.md` 门禁（`env -u ELECTRON_RUN_AS_NODE corepack yarn check`，不与其它 `verify:aa` 并发）与 §11.2 真机逐项取证约束；最坏路径 17× 累计 IPC/解析代价仍为已登记限制。
