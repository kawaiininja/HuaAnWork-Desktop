# 知识库 M2-2（`feat/knowledge-base-m2-2-vision-transcription-offscreen`）Code Review

> **落档说明（2026-12-04）：** 本文是对 M2-2 实施分支的**合并质量**代码评审，对照设计规格与实施计划，独立于 [`2026-12-02-knowledge-base-m2-2-plan-review.md`](./2026-12-02-knowledge-base-m2-2-plan-review.md)（计划评审）与计划收口节 §750–771 已闭合的 16 项 Important（A-I1…D-I2）。本文的 I-1/I-2/I-3 与 A-M*/B-M*/C-M*/D1-M*/D2-M* 是**本轮新发现**，编号与计划已闭合项不冲突。三项 Important 均由控制器一手反证核实（Electron v44.0.0 C++ 源码、pdfjs 6.5.438 worker 源码、sync-engine 实现）；Minor 为各面 reviewer 报告，除标注外控制器未逐条一手复核。

- **日期：** 2026-12-04
- **审阅目标：** 分支 `feat/knowledge-base-m2-2-vision-transcription-offscreen`
  - 共同基线（`master` / merge-base）：`6a19aaa158b3b4dee402dbfb53e3980732761ff1`
  - 评审 `HEAD`：`787baf90479d3d02bc196b623d1a30d394d525e7`
  - 范围：18 个提交、51 个文件，`9960 insertions(+), 173 deletions(-)`
  - 上游子模块 `deepseek-harness/`：本范围无修改（E 面一手核实）
  - 分支状态：未推送到 `origin`，无对应 PR，本轮无 PR CI 证据；工作区干净（`git status --short` 空，`git diff HEAD -- src` 空）
- **对照依据：**
  - 设计规格：[2026-11-24-knowledge-base-design.md](../specs/2026-11-24-knowledge-base-design.md)（v2.5 §§5.3、6.2、6.3、6.4、7.1、9.4、10、11.1–11.2、12、13 D4/D6/D15/D17/D19）
  - 实施计划：[2026-11-30-knowledge-base-m2-2-vision-transcription-offscreen.md](./2026-11-30-knowledge-base-m2-2-vision-transcription-offscreen.md)（Global Constraints、Task 1–7、收口节 §741–809）
  - 计划评审：[2026-12-02-knowledge-base-m2-2-plan-review.md](./2026-12-02-knowledge-base-m2-2-plan-review.md)（R-1 选 B / N-8 设置页交接已写入计划）
- **评审方式：** 按 `superpowers:requesting-code-review` 派发 6 个互不重叠的独立 `general-purpose` reviewer，分面只读审查；每位 reviewer 被要求直接读规格/计划对应章节、复核计划已闭合项在当前代码是否真闭合、重点挑 post-gate 提交 `787baf9047` 的新问题、区分无头覆盖与真机 PENDING/BLOCKED、限定输出长度、不得再派发子代理：
  - **A 面**：零出网离屏渲染 + Electron 原生生命周期 + 渲染倍率（`knowledge-offscreen*.ts`、`electron-runtime.ts`、`host-runtime-bridge.ts`、`runtime.ts`、`tsdown.config.ts` 及对应测试）
  - **B 面**：PDF 提取 + 视觉页检测 + 嵌图整页等价 + 解码预算（`extractors/pdf-text.ts`、`extractors/index.ts`、`extraction-worker.ts`、`extraction-pool.ts`、`knowledge-extractors.spec.ts`、`generators.ts`）
  - **C 面**：视觉转写流水线 + 模型解析 + `knowledgeHttpFetch` + 视觉设置（`vision.ts`、`vision-config.ts`、`http-fetch.ts`、`settings.ts`、`types.ts` 及对应测试）
  - **D1 面**：sync-engine 补跑/漂移/按库取消/维护门闩 + storage schema（`sync-engine.ts`、`host.ts`、`storage-*.ts` 及对应测试）
  - **D2 面**：表内路由/契约 + 客户端 UI（`knowledge-routes.ts`、`routes.ts`、`index.ts`、`KnowledgeBaseView.tsx`、`Settings.tsx`、`api.ts`、`knowledgeLogic.ts`、`rpc-types.ts` 及对应测试）
  - **E 面**：dshmarket 桌面补丁窄范围例外 + 打包/依赖闭包（`.yarn/patches/dshmarket-desktop.patch`、`yarn.lock`、`dshmarket-compat.spec.ts`、`package.spec.ts`、`tsdown.config.ts` 闭包面）
  - 控制器在落档前对**全部 3 项 Important** 一手读码/读上游源码反证，并核实门禁时间线覆盖 HEAD；下文标注校准结果。
- **范围外：** 真机/GUI 走查、打包应用零出网抓包、真实多模态端点、Host 换代/退出残留、Windows 全矩阵、打包体积增量仍 PENDING/BLOCKED（规格 §11.2 / §12 发布门禁），非本轮无头合并阻断项。

---

## 一、落档校准与证据边界

### 1.1 门禁凭据与时间线（控制器核实覆盖 HEAD，本轮未重跑全量门禁）

计划收口节 §807 记录了一次**重跑**全量门禁，跑的正是随后成为 `787baf9047` 的工作树：

| 项 | 记录 |
| :--- | :--- |
| 命令 | `env -u ELECTRON_RUN_AS_NODE corepack yarn check && git diff --check 6a19aaa158` |
| 时间 | 2026-12-04 **07:41:04–07:44:33 UTC** |
| 退出码 | **0**，`GIT_DIFF_CHECK_OK` |
| Desktop | 358 文件通过 / 4 跳过（362）；**5660 用例通过 / 15 跳过**（5675） |
| 其余 workspace | community-market 13/303、market-server 14/244、update-server 5/88、agent-catalog-server 7/112（CLI 15/15） |
| 许可证 / 操作可靠性 | verify-licenses 705 包（10 bundled）；verify-operation-reliability 7 操作 / 18 故障契约 |
| 定向 6 文件 | knowledge-offscreen / electron-runtime / knowledge-vision / knowledge-sync-engine / knowledge-routes / KnowledgeBaseView 365/365 |
| 提交时间 | `787baf9047` 于 **07:50:43 UTC**（门禁之后），提交内容 = 被门禁的工作树 |

**控制器核实：** `git show -s --date=iso-local`（TZ=UTC）确认提交 07:50:43 UTC 晚于门禁 07:44:33 UTC；`git status --short` 与 `git diff HEAD -- src` 均空，工作树无门禁后源码漂移。故 §807 门禁凭据**有效覆盖当前 HEAD**，不是沿用旧提交 `3de9ecacde`（02:25 UTC）的绿。

**诚实边界：** 本轮控制器**未重跑**完整 `corepack yarn check`；上述退出码/计数引自计划 §807 落盘记录（凭据 `gate-3de9ecacde.receipt` 及 §807 校准后重跑记录），控制器只核实了**时间线与范围覆盖**，未独立复现退出码。§808 如实记录首次重跑曾触发 M1 既有竞态 `knowledge-lifecycle.spec.ts:790`（本次未改 `safe-read.ts` 与该文件），单独重跑 19/19 通过后全量复跑全绿。

### 1.2 本轮一手反证取证

| 断言 | 一手来源 | 结论 |
| :--- | :--- | :--- |
| Electron 非持久上下文永久保留 | `electron/electron` **v44.0.0** `shell/browser/electron_browser_context.cc`：`ContextMap()` = `base::NoDestructor<std::map<PartitionKey, unique_ptr<ElectronBrowserContext>>>`；`From()` 按 partition 键插入；唯一清除 `DestroyAllContexts()`（退场）；无 per-session 销毁 API | **成立**（I-1） |
| 本仓 Electron 版本 | `dsh-plugin-huaanwork/package.json:426/454` = `44.0.0`；`node_modules/electron/package.json` = `44.0.0` | 与上游源码版本一致 |
| JPX 码流维度绕过 dict 预检 | pdfjs **6.5.438** `legacy/build/pdf.worker.mjs`：`buildPaintImageXObject` 40501–40507 用 **dict** W/H 检 `maxImageSize`；`PDFImage` 构造器 39093–39124 从 JPX 码流覆盖维度；`getReducePowerForJPX` 9029–9030 = `getReducePower(w,h,2^30/(comps*4))` | **成立**（I-3，有界） |
| retrySkipped 缺源不可用守卫 | `sync-engine.ts:2283–2301`（无 `sourceUnavailable` 检查）对照 `:1743–1745`（rebuildIndex 有）；`errorInput` `:793–807` 保留快照 size/mtime + 当前 hash、落 `status:'error'`；`classifyFailure` `:816–818` `read-error`→`record-error` | **成立**（I-2） |
| D19 谓词精确 | `storage-db.ts:1139–1146` 漂移组（needs-vision/partial-needs-vision/vision-page-limit）+ 瞬态组（vision-failed/vision-native-unavailable/vision-network-blocked，无 hash 门）；`text-truncated` 两组皆不入；均 `visionEnabled` 门控（`:1153/:1200`）；边界断言 `knowledge-storage.spec.ts:999–1056` | **成立**（已对齐） |
| 市场补丁守窄范围 | `git show f4eaf1f7b6 --stat` 仅 4 个批准文件；`yarn.lock` 仅补丁 hash `88f811→da7c73`；dshmarket 两侧均 **1.85.2**；无子模块/依赖/门禁脚本改动 | **成立**（已对齐） |

### 1.3 记账惯例

计划 Task 1–7 的 `- [ ]` 沿用同系列未勾选惯例（M1-1/M1-2/M1-3/m2-0 同），不作为本轮缺陷；实施完成证据以收口节 §741–809 与门禁凭据为准。

---

## 二、已经对齐的部分（按面）

### 2.1 A 面：零出网离屏渲染 + 原生生命周期 + 倍率
- **零出网守卫真正无条件**：`knowledge-offscreen.ts:243` 单参 `onBeforeRequest`（无 `urls` filter、无 scheme 白名单），模块不取 settings 参数、从不引用 `allow_network`；绑定 `session.fromPartition(partition)` 与建窗同一对象（`electron-runtime.ts:1253–1287`），身份断言 `tests/electron-runtime.spec.ts:3572–3580`。七项隔离 flags 精确、无业务 `preload`、拒 `persist:`（`knowledge-offscreen.ts:193–209`），整对象相等断言 `spec:3556`；守卫测试驱动**真实** listener 跨 9 scheme（`knowledge-offscreen.spec.ts:140–156`）。
- **A-I1…A-I4 当前代码确闭合**：`adoptHostShell:519`/shell disposer `:535`/`prepareToQuit:1453` 均取消排队工作；`scheduleKnowledgeVisionTask:1339/1374` 挡退出后建窗；`release` 幂等不毁后继（`:1258–1260`，`spec:3795–3834`）；独立 100 ms 清理竞态 + `clearTimeout`（`:1267–1281`）；编码字节上限先于 `Buffer.from`、真实 PNG/JPEG/WebP 头部解析 + 32 Mi-pixel 预检先于 `nativeImage.createFromBuffer`（`:1143–1153`）。
- **post-gate 倍率正确**：`computePdfRenderScale` = `min(2, maxEdge/longest)`，光栅路径严格不放大；`readKnowledgePdfOperatorList` fail-closed 对 pdfjs 6.5.438 流错误路径（`pdf.mjs:23358–23377` 设 `lastChunk` 不调 `_renderPageChunk`）正确抛错。桥接先校验再分发、转发 `signal`、35 s RPC > 30 s 渲染、HostRpc 超时发 `cancel`→handler abort。bundle 真单 IIFE、pdfjs 内联、零 `sharp`。

### 2.2 B 面：PDF 保真 + 视觉页检测 + 解码前置
- **B-I1 整页等价是真证明**：`pdf-text.ts:460–493` 要求恰一个 `paintImageXObject`、无其它图像 op、`rotate=0/userUnit=1/view` 原点 0、宽高比 ≤1e-6、整 op 流（减 `dependency`、一对 `q/Q`）等于 `[transform, paintImageXObject]` 且 CTM 恰 `[w,0,0,h,0,0]`；任何 clip/text/drawing/form/state op 破坏即渲染。10 个几何反例驱动真实 pdfjs（`spec:707–727`）。
- **B-I3 / fail-closed**：8 个图像 op（`pdf-text.ts:193–202`）匹配 installed OPS 83–90；NONVISUAL 白名单（`207–220`）无 drawing op，未知/drawing opcode→`visual=true`；operator-list 失败→`visual=true`（`422`）。
- **B-新 字体修复真实**：`hasTextOps` 取 4 个 showText op（`223,435`），`textChars===0 && hasTextOps→vision`（`621`），对 pdfjs `ErrorFont` 路径核实；真实悬空字体夹具 + 禁用/启用/混合/真空白/正常字体/beginText-only 测试（`spec:1061–1135`）。
- **B-I6 预解码 / B-M12 硬上限 / B-I2 少字保留 / hash**：`maxImageSize=32MiB/4`（`560`），pdfjs 预分配抛错，原型 spy 证明零解码对象 resolve（`spec:759–799`）；页 clamp `Math.min(50,…)`（`vision.ts:136–139`），worker 不截断；少字正文保留（`pdf-text.ts:634`）；hash 覆盖四输入（`extract-config.ts:33–41`）。

### 2.3 C 面：视觉流水线 + 网络门禁 + 设置
- **`knowledgeHttpFetch` fail-closed**（`http-fetch.ts:94–162`）：协议白名单→`workNetworkGateError`→send；`redirect:'manual'` + 显式 3xx 阻断 + body cancel；错误体不读；每错误串 `maskSecrets()`；真实 `readCappedBytes` + `AbortSignal.any(timeout, caller)`。控制器旁证：Node 24 fetch `manual` 返回真实 302（`type:basic`），3xx 分支生产可达。vision.ts 无重复门禁（拒绝 Minor#3 已遵守）。
- **模型解析 fail-closed**（`vision-config.ts:35–54`）：空 id 仅跟随 `supports_vision===true` 的激活模型；显式 id 须存在且支持视觉；绝不回落文本模型；委托单一 `computeExtractConfigHash`。
- **并发 1 / 50 页常量 / 失败处理**：串行队列尾随**实际执行**（`vision.ts:331–351`），`dispose()` 立即 abort 返回（`667–672`，<100 ms 测试）；`MAX_VISION_PDF_PAGES=50` 固定常量（`types.ts:20`）无设置/输入框，生产 context 钉住（`host.ts:364`），测试缝 clamp ≤50，入 hash；三引擎路径共享单 transcriber（`host.ts:350–353`）→全局并发 1。C-I3/C-I6 在 `sync-engine.ts:858–884` 闭合（意外拒绝→`vision-failed`+基线 hash、正文保留；warning→脱敏告警；瞬态计失败）。
- **设置保留 `supports_vision`**（`settings.ts:152–153/218–219/259–262`，编辑路径 `Settings.tsx:446–447/567`）：仅显式 `true` 置位（默认 false），字段级保留、无提前 M2-3 表单；磁盘往返 + 0o600 测试。

### 2.4 D1 面：补跑谓词 + 维护门闩 + 按库取消 + schema
- **D19 谓词精确**（见 §1.2）：漂移组与瞬态组分离、`text-truncated` 排除、均 `visionEnabled` 门控，边界真断言。
- **C-I4 / C-I2 / D-M1 闭合**：维护锁先于异步候选查询（`sync-engine.ts:2302–2318`）+ 批内重验（`:2347–2351`），真实门控查询竞态测试（`spec:2464–2586`，含接管悬挂普通同步不双转写）；`cancelRetrySkipped` 无控制器即 no-op（`:2379–2384`），排空计数证明不排无关同步/重建。
- **post-gate §798/§800 当前代码成立**：`!ctx.visionEnabled` 先于 `extractFile`（`:2100–2105`）与 transcribe/upsert（`:2195–2199`）；`stopSequence` 后查 aborted/disposed（`:2335`）；enqueue 二次查询前复核 live context（`:2341–2348`）；告警 abort 仍 flush（`:2267`）；逐文档提交保留 partial 文档/分片（真实分片正文比较 `:2732–2783`）。
- **无静默漂移重跑 / 按库代际取消 / schema v2**：size+mtime 短路覆盖 startup/debounce/periodic/manual/resume，仅 rebind 重提漂移行（`:1041–1065`）；`AbortSignal.any([controller, runtime.visionAbort])`（`:2038`），代际轮转先于 chain-await；schema v2 幂等可空 `ALTER TABLE`（`storage-db.ts:551–560`），无 FTS 重建、无编码入 `status_reason`，对真实恢复 v1 形状与重建暂存测试；C-I5 存储 seam 比较有效切片正文 + 排序坐标 + 页列（`:699–719/:779–788`），`doc_id` 按 rel_path 与重建快照继承。

### 2.5 D2 面：路由契约 + 权威运行态 UI
- **路由 108→109 四处同步**：`api.ts:96` 增 `knowledge.retrySkipped` 且不入 `LONG_RUNNING_METHODS`（`api.ts:12–18`）；`route-contract.spec.ts:518–527`、`api.spec.ts:190`、`routes.spec.ts:57–60`、`knowledge-organizer.spec.ts:1454` 均断言 **109**；风格同 `expertTeam.*`。
- **D-I2 权威运行态竞态健全**：可选 `retryingSkipped`（`rpc-types.ts:781`）由 `composeSummary` 对 list/changed 发出（`host.ts:490`），受理前同步置位（`sync-engine.ts:2307`）；UI seq-capture 交接（`KnowledgeBaseView.tsx:488–491/728–729`）只让**受理后启动**的加载清本地 pending，陈旧受理前快照绝不丢取消入口。
- **post-gate §805 成立**：`retryActive && count===0` 保留「正在补全扫描件…」与取消按钮并排（`KnowledgeBaseView.tsx:1141–1143/1156–1165`）；`maintenanceLocked`（`983`）锁变更但不锁取消（`1160` 仅 `busy==="retry"` 门控）。jsdom 真实组件覆盖 A→B→A、失败终态、计数归零、取消失败保留、重复提交 no-op。

### 2.6 E 面：市场补丁窄范围 + 打包闭包
- **范围精确**：`f4eaf1f7b6` 仅触 4 个批准文件；`yarn.lock` 仅补丁 hash + checksum；dshmarket 两侧 **1.85.2**；零子模块/依赖/门禁脚本改动。补丁正确把宿主提供市场注入新监视器库存（`.yarn/patches/dshmarket-desktop.patch:36–52` 对齐 `node_modules/dshmarket/lib/update-notifications.js:90–95`），`readInstalled` 新鲜读盘不跨调用泄漏。
- **真实行为测试 + 防漂移钉版**：`dshmarket-compat.spec.ts:314/350` 驱动真实 patched `routes.js`（仅 mock undici transport），断言宿主市场更新存活 `current=1.85.2, stale:false` 与 Profile 优先级/失效；`package.spec.ts:157–176` 从 `manifest.dependencies.dshmarket` 派生精确 semver，强于旧写死 1.73.7。
- **离屏闭包**（`tsdown.config.ts:115–141`）：独立 IIFE/browser 段，四段 `clean:false`，`entryFileNames:'[name].js'`，`alwaysBundle:[/^pdfjs-dist(?:\/|$)/]`；产物 3.24 MB 零顶层 import/export、零 sharp、无静态 CMap/Wasm base64；零新增 npm 依赖（pdfjs-dist/sharp 基线已存在），`THIRD_PARTY_NOTICES.md:627` 已列 pdfjs-dist（Apache-2.0）。

---

## 三、问题清单

### Critical（必须修复）

**无。** 六面均 0 Critical。

### Important（合并前修复或由 owner 显式豁免）

> 以下 3 项均由控制器一手反证核实（§1.2），非仅 reviewer 断言。

#### I-1【A 面】Electron 离屏浏览器上下文无界泄漏（资源）
- **位置：** `electron-runtime.ts:1253–1255`（`knowledgeOffscreenSequence++` 铸唯一 partition → `session.fromPartition`）；序号定义 `:387–388`；Artifact 窗同模式 `:1018`。
- **一手核实：** Electron **v44.0.0** `electron_browser_context.cc`：`ContextMap()` 为 `base::NoDestructor<std::map<PartitionKey, unique_ptr<ElectronBrowserContext>>>`，`From()` 按唯一 partition 键插入新上下文，**唯一**清除是退场 `DestroyAllContexts()`，无 per-session 销毁 API。`clearCache`/`clearStorageData` 只清数据、不销毁上下文对象（且自身会实例化 storage partition）。
- **影响：** 每批（1–3 页）永久保留一个浏览器上下文 + 网络/cookie/pref/storage 分区；一份 50 页 PDF ≈17 批（`:1176`）+ 每次 WebP 回退一个，长索引会话无界增长直到重启。计划 §790「非持久唯一 partition、永不复用」残余当初只裁定**数据残留**，从未裁定**上下文累积**。
- **为何 Important 非 Critical：** 无数据丢失、无安全洞（每上下文拒绝守卫仍生效），退场即清；属长会话内存退化。
- **修法：** 复用**一个专用非持久 partition**（或小 bounded 池）；窗口/文档仍每次新建、无条件拒绝守卫仍在，规格「独立非持久 partition」全部不变量存活。补多批 RSS/上下文计数探针。详见 §五 R-1。

#### I-2【D1 面】补跑遇源目录不可用 → 粘滞 error 行（健壮性 / 违反 §10）
- **位置：** `sync-engine.ts:2283–2301`（`retrySkipped` 同步段查 delete/maintain/recovery/visionEnabled，**无** `sourceUnavailable` 守卫）；对照 `:1743–1745`（`rebuildIndex` 有 `if (runtime.sourceUnavailable) throw 'source-unavailable'`）；`errorInput` `:793–807`（保留快照 `size`/`mtimeMs` + **当前** `extractConfigHash`，落 `status:'error'`）；`classifyFailure` `:816–818`（`read-error`→`record-error`）；落点 `:2164–2176`。
- **一手核实：** 源缺失/不可读（或批中途被拔）时，每候选 `extractFile` 失败 `read-error`→`record-error`→`errorInput` 把 vision-skipped 行改写成 `error` 行并保留快照 size/mtime。源恢复后：常规同步 size+mtime 短路（`:1041`）不重提；`error`/`read-error` 在 D19 谓词外（`storage-db.ts:1139–1146`）；error 行带**当前** hash 故重绑漂移豁免（`extract_config_hash <> ?`）也不命中 → 仅重建或 touch 文件可恢复。UI 补跑横幅未按 source-unavailable 门控（`KnowledgeBaseView.tsx:1133`，D2 跨面），用户可达。
- **为何 Important 非 Critical：** 被改写的是本就 skipped（未索引）的行，无已索引正文丢失，可经重建恢复；但违反规格 §10「源不可用保留索引」契约且恢复路径非显然。
- **修法：** `retrySkipped` 同步段镜像 `rebuildIndex` 的 source-unavailable 拒绝；`runRetryBatch` 把源级读失败按整批中止而非逐文件落 error 行。详见 §五 R-2。

#### I-3【B 面】JPX 码流维度绕过 32 MiB 预解码预算 + 注释夸大（有界 / 仅对抗性）
- **位置：** `pdf-text.ts:555`（注释「Enforced by pdfjs before raw image allocation」）、`:560`（`maxImageSize = MAX_VISION_WORK_EMBEDDED_BYTES/4`）；事后拒绝 `encodeDecodedImageToPng` `:332`。
- **一手核实：** pdfjs **6.5.438** `pdf.worker.mjs`：`buildPaintImageXObject` 40501–40507 用 **dict** W/H 检 `maxImageSize`（先于分配）；`PDFImage` 构造器 39093–39124 随后从 **JPX 码流**覆盖维度（`JpxImage.parseImageProperties`），`getReducePowerForJPX`（9029–9030）只夹到 `2^30/(comps*4)` px（1-comp ≈268 MB），远超 32 MiB 产品预算；openjpeg `_init_pixels`（15137）按码流分配。
- **影响：** 构造小 dict 维度 + 大码流的 JPX 在预检放行后按码流分配，违反 §781 item5「尺寸异常须完整解码前明确拒绝或安全降级」；注释对 JPX **不成立**。
- **为何 Important 非 Critical（有界）：** 仅对抗性（合法高分辨率图 dict/码流一致会被 dict 预检抓）；`getReducePowerForJPX` 提供有界降分辨率；Worker `maxOldGenerationSizeMb:256` + 60 s terminate 隔离 OOM→`worker-crashed`，同库继续；无静默内容丢失（超限→渲染回退）。JBIG2/JPX 真实解码与 50 MiB 最坏峰值仍 PENDING（计划 §748 诚实标注）。
- **修法（二选一）：** 最低限度**改正夸大注释 + 登记 owner 残余**（承认 JPX 绕过有 Worker 隔离 + reducePower 兜底）；或产品侧加 JPX/JBIG2 头部维度预检。详见 §五 R-3。

### Minor（建议处置，不阻塞）

> 各面 reviewer 报告，file:line 为 reviewer 取证；除 §1.2 已核实者外控制器未逐条一手复核。

#### A 面（5）
- **A-M1** WebP 回退恒出白底 JPEG、硬编码 `mimeType:'image/jpeg'`（`knowledge-offscreen-renderer.ts:232–235` + `electron-runtime.ts:258`）。§780 裁定 #4 要求可能含 alpha 的原生输入保留 PNG；原生路径合规（`:1159`），但回退（唯一 WebP 路径）不合规。无内容丢失（白非黑），A-I2 缺陷已闭合；属保真/裁定偏差。
- **A-M2** 每次调用重读 3.24 MB bundle 并重解析路径（`electron-runtime.ts:1298`）；assets 已缓存（`:1397`）但此处未缓存。
- **A-M3** 任务期间保留全部 chunk 字符串（~67 MB，`:1201/215–223`）且调用方仍持 `pdfBase64` → 50 MB 输入时主进程峰值 ~184 MB；「bytes only live during splitting」注释偏乐观。
- **A-M4** **无已提交的真实请求测试**：对抗 fetch/WebSocket 探针只在未提交 `/tmp/m22-probe`（`task-3-report.md:106–109`），CI 无法回归；唯一真实桥接测试是拒绝（`knowledge-offscreen.spec.ts:29`）；记录的真实输出 `595×842`（`task-3-report.md:114`）**早于 2× 放大修复**，新倍率无正向真渲染覆盖。
- **A-M5** 渲染器页侧不强制 1–3 页界与 `maxEdgePx`（`renderer:154`），仅主进程校验。

#### B 面（2）
- **B-M1** 字体兜底部分残留：`pdf-text.ts:621` 仅在 `textChars===0` 触发；混合字体页（有效字体出 1–29 字 + 悬空字体正文被抽空）保留少字、静默丢其余、无 `needs-vision` 标记。在少字裁定内但未登记；仅畸形 PDF 边缘。
- **B-M2** 空断言：`spec:794` `errors.every(...)` 在 `errors` 空时恒真；needs-vision 断言仍覆盖两条投递路径，但宜加 `errors.length>0` 或显式不完整列表用例钉住机制。

#### C 面（4）
- **C-M1** `vision.ts:251–253` 忽略 `result.truncated`；512 KiB 截断的 200 体依赖 JSON.parse 失败。实际 fail-closed（截断 JSON 无法解析除非尾部纯空白），但显式 `truncated→vision-failed` 会让上限自证/可测。
- **C-M2** `http-fetch.ts:113` `timeoutMs` 未校验；负/NaN 使 `AbortSignal.timeout` 抛→非结构化拒绝。vision 已归一（`vision.ts:131–134`）无活跃影响；M2-3 embedding/连通性消费者到来前宜夹紧。
- **C-M3** `settings.ts:264–272` `mergeSettings` 从传入数组重建条目；任何省略 `supports_vision` 的全量写者会静默清除它。第一方编辑路径已客户端修复、平铺字段更新保留，无活跃缺陷；host merge 对其它全量数组写者不防御。按 agreed fix scope 可接受，M2-3 表单时复访。
- **C-M4** `vision-config.ts:44–53` hash 按 entry **id** 而非 model/base_url：同 id 原地改模型不失效旧转写。规格只要求 id 级身份——设计观察，非违规。

#### D1 面（3）
- **D1-M1** 非成功补跑路径快照元数据陈旧：skip/error/dehydrated upsert 用首次候选查询的 size/mtime（`:2058–2063`→`:2068/:2146/:2166`）；查询与批之间文件变更会记陈旧元数据（经 mtime 失配自愈，但宜用重验行元数据）。
- **D1-M2** `queuedCount` 返回重验前快照长度（`:2375`），批处理合格子集，完成摘要计子集（`:2272`）；UI「N 份」可高估—— cosmetic。
- **D1-M3** transcribe await 期间视觉被禁用仍 upsert 已完成文件（`:2200–2228`）；与「停剩余」语义及告警措辞一致，但宜注释钉住意图。

#### D2 面（3）
- **D2-M1** 「卸载重挂载」声明夸大：`KnowledgeBaseView.spec.tsx:1088` 测试名 / `:1105` 注释称「卸载重挂载」，实为 `rerenderView`（`:140–153`，同根重渲染、无 unmount）。新挂载恢复由初始 `mount()` + wire `retryingSkipped:true` 覆盖，但 unmount-while-pending→remount 未 exercised；计划 §789「重挂载」覆盖声明部分不准。宜加 `root.unmount()`+`mount()` 腿或改措辞。
- **D2-M2** 晚到响应回归缺测：§782 要求晚到响应回归；守卫存在且健全（`KnowledgeBaseView.tsx:725/741–743/757–766`），但无测试切库中途断言陈旧受理不 latch 新库 pending/busy。宜加 deferred-promise 测试。
- **D2-M3** 既有人性化缺口新可达：`knowledge-base-not-found`/`knowledge-base-deleting` 不在 `HUMANIZED_KNOWLEDGE_ERRORS`（`knowledgeLogic.ts:67–86`），回落返回原始英文（`:502`）。删库后补跑/取消露未翻译文本。sync/rebuild 既有、非本轮引入；硬化波次修。

---

## 四、覆盖矩阵（规格/计划要求 → 面 → 状态）

| 要求 | 来源 | 面 | 状态 |
| :--- | :--- | :--- | :--- |
| 离屏七 flags + 无条件零出网（不受 allow_network）+ 非持久 partition + 禁导航/重定向/弹窗/权限 + 无业务 preload | 规格 §6.3 / 计划 GC §26 | A | 对齐（守卫真实测试）；**partition 唯一化致上下文泄漏 = I-1** |
| 1–3 页 / 30 s 超时 / adoptHostShell + prepareToQuit 销毁窗+缓存+取消排队 | 规格 §6.3 / §10 | A | 对齐（A-I1/A-I3 闭合）；页侧界仅主进程校验 = A-M5 |
| 主进程缩放长边 ≤1568 px / Worker 零 sharp 零 nativeImage / 2× 离屏放大上限 | 规格 §6.3 / 计划 §799 | A/E | 对齐（倍率正确、闭包零 sharp）；新倍率无正向真渲染覆盖 = A-M4 |
| 视觉页 = <30 非空字符 + 图像/绘图 op；嵌图整页等价优先；覆盖实际 op；字体空文本 fail-closed | 规格 §6.3 / 计划 §779 | B | 对齐（B-I1/I2/I3/新 闭合，真实 pdfjs）；混合字体部分残留 = B-M1 |
| 解码预算 50 MiB 编码 / 32 MiB raw worker 单图前置 / 128 MiB RGBA 原生；超限不静默空白 | 计划 §781 | B/A | 单图前置对齐（B-I6）；**JPX 码流绕过 dict 预检 + 注释夸大 = I-3** |
| `MAX_VISION_PDF_PAGES=50` 固定常量入 hash / 无输入框 / 超限 partial / 并发 1 | 规格 §6.3 / 计划 GC §27 | C/B | 对齐（clamp ≤50、四输入 hash、单 transcriber） |
| 模型解析 supports_vision 默认 false / 空 id 跟随激活视觉模型 / 编辑保留字段 | 规格 §6.3 / 计划 §762 | C | 对齐（fail-closed 解析、字段级保留）；host merge 不防御其它写者 = C-M3 |
| `knowledgeHttpFetch` 唯一出口：http/https + redirect manual + timeout + readCappedBytes + allow_network + isLanEndpoint + maskSecrets | 规格 §6.3 / §10 | C | 对齐（真实门禁测试、Node 24 旁证）；timeoutMs 未夹紧 = C-M2 |
| 视觉关 → 图片 skipped、混合 PDF 文字页入库；意外失败 vision-failed + 基线指纹；warning 入告警 | 规格 §6.3 / §10 / 计划 §765–768 | C/D1 | 对齐（C-I3/C-I6 闭合于 sync-engine seam） |
| D19 补跑谓词严格 6 视觉原因、排除 text-truncated、瞬态不漂移门控但仍 visionEnabled 门控 | 规格 D19 / 计划 GC §29 | D1 | **对齐（一手核实精确 + 边界真断言）** |
| extract_config_hash 漂移 → 「补全…N 份」；常规同步不悄悄重跑 | 规格 §6.3 item7 / 计划 GC §28 | D1/D2 | 对齐（size+mtime 短路、仅 rebind 例外）；**源不可用补跑致粘滞 error = I-2** |
| 维护门闩 maintainingIds + 停机序列 + 锁前置候选查询 + 取消幂等 no-op + 按库代际取消 | 规格 §6.4 / D17 / 计划 §777 | D1 | 对齐（C-I4/C-I2/D-M1/B-I4 闭合，真实竞态测试） |
| schema v2 parsed_pages/total_pages 幂等迁移 / doc_id 永久 / C-I5 正文+坐标继承 | 规格 §7.1 / D6 / 计划 §778 | D1 | 对齐（真实 v1 恢复 + 重建暂存测试） |
| 路由 108→109 + api.ts 一致 + 4 契约测试 + 不入 LONG_RUNNING + 取消复用同路由 | 规格 §11.1(9) / D15 / 计划 GC §32 | D2 | 对齐（四处断言 109） |
| 权威 retryingSkipped 运行态（不依赖候选数）+ 切库/重挂载/失败/归零/晚到响应 | 计划 §782 / §769 | D2 | 对齐（seq-capture 竞态健全）；重挂载声明夸大 = D2-M1、晚到响应缺测 = D2-M2 |
| 设置页视觉下拉 + 生效指示 | 规格 §6.3 item1 | D2 | **计划正当推迟 M2-3**（GC §29/§32，R-1/N-8）；非缺陷 |
| 市场补丁守 Owner 窄范围（固定 1.85.2、不升级依赖/不改子模块/不绕门禁）+ 打包闭包 | 计划 §745 / §725 / 规格 §6.2 | E | 对齐（一手核实范围精确、闭包零 sharp）；体积增量 PACKAGED-PENDING |

---

## 五、需 owner 裁定项（含推荐意见与理由）

> 三项 Important 的处置需 owner 拍板。每项给推荐意见 + 理由。**I-3 的注释改正属文档诚实硬约束，无论裁定如何都必须做**（不可保留对 JPX 不成立的「Enforced by pdfjs before raw image allocation」）。

### R-1（对应 I-1）：离屏 partition 策略——每次唯一 vs 复用专用分区
- **选项 A（推荐）：** 改为复用**一个专用非持久 partition**（或小 bounded 池），窗口/文档仍每次新建、无条件拒绝守卫仍安装；同步把计划 §790 残余措辞从「永不复用」细化为「数据残留经拒绝守卫 + clearCache/clearStorageData + 新窗口隔离；上下文累积经复用单一分区有界」，并补多批 RSS/上下文计数探针。
- **选项 B：** 显式豁免上下文累积（接受长会话内存增长直到重启），登记 owner 残余 + 探针证据，I-1 降 Minor 入债务表。
- **推荐意见：选 A。**
- **理由：** ① 泄漏已一手核实（Electron v44 `ContextMap` 无 per-session 销毁、退场才清），每 50 页 PDF ≈17 上下文，长索引会话无界增长，是真实资源退化而非理论风险；② 规格 §6.3 只要求「独立非持久 partition」（独立于业务会话、非持久），**复用单一专用分区完全满足**——唯一化是过度实现，把数据隔离误当成必须靠分区唯一性，而实际数据隔离由无条件拒绝守卫（零网络→零 cookie/storage 写入）+ 清理 + 新窗口保证；③ 修法便宜、全部安全不变量存活、无功能回归面；④ 选 B 需真机探针证明增长可接受，而该探针本身属 PENDING 真机项，用未跑证据豁免已核实泄漏不符合「诚实阻塞优于绕过」。

### R-2（对应 I-2）：补跑源不可用守卫
- **选项 A（推荐）：** `retrySkipped` 同步段镜像 `rebuildIndex:1743–1745` 的 `if (runtime.sourceUnavailable) throw 'source-unavailable'`；并在 `runRetryBatch` 把源级读失败（整批同源不可读）按整批中止处理，不逐文件落 error 行。补两条回归：源不可用拒绝补跑、批中途源被拔不产生粘滞 error 行。
- **选项 B：** 仅加同步段守卫（覆盖常见「源已不可用再点补跑」），批中途被拔的罕见竞态登记残余。
- **推荐意见：选 A（至少同步段守卫必修；批中途整批中止一并修）。**
- **理由：** ① 违反规格 §10「源目录消失/断盘/无权限 → 保留索引」契约——把可恢复 skipped 行改写成粘滞 error 行，且常规同步/D19 谓词/重绑漂移三条恢复路全失效，仅重建或 touch 可恢复，恢复路径非显然；② 用户可达（UI 补跑横幅未按 source-unavailable 门控）；③ 同仓 `rebuildIndex` 已有完全相同的守卫先例，镜像它是最小、最一致、最低风险的修法；④ 不修则「补全扫描件」在源临时不可用（外置盘/网络共享）这一**常见**场景下反而损坏文档状态，与功能意图相悖。此项无正当豁免理由，建议直接修。

### R-3（对应 I-3）：JPX 解码预算绕过处置
- **选项 A（推荐）：** **改正 `pdf-text.ts:555` 夸大注释**（明确 `maxImageSize` 预检用 dict 维度，JPX/JBIG2 码流维度可绕过，由 `getReducePowerForJPX` 有界降分辨率 + Worker 256 MB/terminate 隔离兜底），并把该绕过**登记为 owner 残余**入债务表；JPX/JBIG2 头部维度预检留待安全硬化波次。
- **选项 B：** 本轮即加产品侧 JPX/JBIG2 头部维度预检（解析码流维度，超 32 MiB 预算在完整解码前拒绝/降级），并补边界回归。
- **推荐意见：选 A（注释必改 + 登记残余；预检延后硬化波次）。**
- **理由：** ① 仅对抗性——合法高分辨率图 dict/码流维度一致，dict 预检即抓；构造小 dict + 大码流 JPX 是单用户本地威胁模型（规格 D2）下的边缘恶意输入，非产品真实用例；② **有界**：`getReducePowerForJPX` 夹到 `2^30/(comps*4)` px，Worker `maxOldGenerationSizeMb:256` + 60 s terminate 把 OOM 隔离为 `worker-crashed`、同库继续，无 Host 崩溃、无静默内容丢失（超限→渲染回退）；③ 头部预检需自研 JPX/JBIG2 码流解析，属新攻击面/新维护负担，YAGNI——当前无真实用户场景触发，宜与既有「read-side realpath / 安全硬化波次」债务同批；④ 但**注释夸大类文档诚实问题不可豁免**：对 JPX 不成立的「Enforced by pdfjs before raw image allocation」会误导后续维护者以为预算普适，必须改正并如实登记残余边界。若 owner 认为对抗性扫描件是真实威胁（如索引不可信第三方 PDF），则升级选 B。

---

## 六、处置建议与合并评估

### 6.1 建议本轮关闭（合并前）
- **I-1**：按 R-1 选 A 复用专用非持久 partition + 更新 §790 残余措辞 + 多批探针。
- **I-2**：按 R-2 选 A 镜像 source-unavailable 守卫 + 批中途整批中止 + 两条回归。
- **I-3**：按 R-3 选 A **改正注释（必做）** + 登记 owner 残余；头部预检延后。
- **A-M4（证据诚实部分）**：把对抗零出网探针从 `/tmp` 落为已提交测试（或如实登记「无 CI 回归」残余）；标注 `595×842` 真实渲染证据早于 2× 修复、新倍率无正向真渲染覆盖——不得以旧证据声称新倍率已真机验证。
- **D2-M1 / D2-M2**：改「卸载重挂载」措辞或加真正 unmount→remount 腿；补晚到响应 deferred-promise 回归（§782 明列）。
- **B-M2**：空断言加 `errors.length>0` 钉住机制（低成本）。

### 6.2 建议延后并登记（不阻断合并）
- A-M1（WebP 回退 PNG 保真）、A-M2（bundle 重读缓存）、A-M3（chunk 字符串峰值注释）、A-M5（页侧界）、B-M1（混合字体残留）、C-M1/C-M2/C-M3/C-M4、D1-M1/D1-M2/D1-M3、D2-M3（人性化缺口）并入 `AGENTS.md` 知识库 M2-2 residuals 行，指向本文 §三 Minor 逐条追踪。
- I-3 的 JPX/JBIG2 头部维度预检（若 R-3 选 A）入安全硬化波次债务。

### 6.3 合并前必须补的证据
1. **修复后重跑完整 `corepack yarn check` 退出码 0 的落盘记录**（含 `git diff --check 6a19aaa158`）。按同系列方法学：重定向到日志并显式记录 `GATE_EXIT=$?`，不用管道；不与另一条含 `verify:aa` 的命令并发。**§807 门禁凭据只覆盖修复前 HEAD，I-1/I-2/I-3 修复后源码变化不得沿用旧绿。**
2. **I-1 多批 RSS/上下文计数探针**（若 R-1 选 A）：证明复用分区后上下文不再随批数无界增长。
3. **A-M4 零出网 CI 回归**：对抗探针落提交或如实登记残余。

### 6.4 仍 PENDING/BLOCKED 的真机项（措辞诚实，无「未跑说成已跑」）
计划 §735–739 / §791 矩阵保持：① 真实打包应用离屏零出网抓包/分块注入内存平稳（macOS/Windows PENDING）；② 真实本地/局域网/公网多模态端点 `isLanEndpoint` + 1568 px 缩放 + WebP 回退 + 中文转写质量（BLOCKED/PENDING）；③ Host 换代/退出无残留离屏窗/partition 缓存（PENDING）；④ 打包体积增量 `addedFiles ≤1500 / addedBytes ≤134217728`（PACKAGED-PENDING）；⑤ Windows 全矩阵。按规格 §12 这些是 **M2 发布门禁**，非无头合并阻断项；代码/文档无谎称通过。修复后浏览器点击复验因本会话 Browser 面板未开未跑（jsdom 34 项覆盖状态机），不得记为已验收（计划 §789）。

### Assessment

**能否合并：修完可以（With fixes）。**

**理由：** 六面实现主体质量高——零出网守卫真正无条件、A-I1…A-I4 与 B-I1…I6/字体 fail-closed 当前代码确闭合、`knowledgeHttpFetch` fail-closed 门禁、并发 1 与 50 页固定常量、**D19 谓词一手核实精确**、维护门闩/按库代际取消/锁前置候选查询、schema v2 幂等迁移、路由 109 四处契约同步、权威 `retryingSkipped` 竞态健全、市场补丁一手核实守 Owner 窄范围（固定 1.85.2、零子模块/依赖/门禁改动），均被真实 pdfjs/SQLite/Worker/生产路由/真实组件测试钉住；**0 Critical**，门禁凭据有效覆盖 HEAD。但 **3 项 Important 经控制器一手反证核实成立**：I-1（Electron v44 上下文无界泄漏，已对上游 C++ 源码核实）、I-2（补跑源不可用致粘滞 error 行，违反 §10 且用户可达）、I-3（JPX 码流绕过 dict 预检 + 注释夸大，有界/仅对抗性）。I-1/I-2 建议直接修（便宜、有先例、无正当豁免理由），I-3 至少改正注释 + 登记残余（预检可延后硬化波次）。**修完 3 项 Important 并重跑门禁退出码 0 后达到无头合并质量基准；真机/打包/Windows 验收仍按 §6.4 随发布门禁补，不得以无头门禁或 MOCK 证据替换。**

---

## 七、裁定与修复记录（2026-12-04 `/receiving-code-review` 一手复核与修复收口）

> 本节保留 §§1–6 原文用于审计追踪，记录基于源码、本地 `electron@44.0.0`、`pdfjs-dist@6.5.438` 与真 Electron 实测对全篇结论的一手复核校准、采纳裁定与修复闭环结果。

### 7.1 一手复核校准结论（对 §§1–6）

1. **基线与重要项 I-1 / I-3**：准确成立。
   - 基线：`HEAD 787baf9047`、`merge-base 6a19aaa158`、18 提交、51 文件、`9960+/173-`、`deepseek-harness/` 无修改、`f4eaf1f7b6` 仅改 4 个批准文件、`787baf9047` 提交时间 `2026-12-04 07:50:43 UTC` 晚于 §807 门禁结束 `07:44:33 UTC`。
   - **I-1**：`electron-runtime.ts:388,1253–1255` 确实每批递增 `knowledgeOffscreenSequence++`，对应 Electron `44.0.0` 上游 `ContextMap()` 仅在退场 `DestroyAllContexts()` 清空。
   - **I-3**：本地 `node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs` 实证 `buildPaintImageXObject`（40501–40507）用 dict W/H 检查 `maxImageSize`，`PDFImage` 构造器（39093–39124）从 JPX 码流覆盖维度并经 `getReducePowerForJPX`（9029–9030）截到 `2^30/(comps*4)`、`openjpeg` `_init_pixels`（15137）按码流分配；`pdf-text.ts:555` 原注释确实夸大。
2. **重要项 I-2 校准补正（影响被低估）**：原评审称「被改写的是本就 skipped（未索引）的行，无已索引正文丢失」**对 `partial` 候选不成立**。D19 补跑集合包含 `partial-needs-vision`、`vision-page-limit` 及部分成功页的瞬态失败行；`errorInput()`（`sync-engine.ts:793–806`）写死 `chunks: []`，源不可用时直接执行 `retrySkipped` 会**清空 `partial` 文档已有可用切片**并覆写为带快照 `size/mtimeMs` + 当前 `extractConfigHash` 的粘滞 `error` 行。问题真实性成立且严重度高于原文描述。
3. **B-M2 实测校准（不可盲加 `errors.length > 0`）**：对本地 `pdfjs-dist@6.5.438` `buildScannedImagePdf(1, { imageWidth: 3050, imageHeight: 2900 })` 实跑证明，原始 `page.getOperatorList()` **直接 resolve 为 `fnArray.length = 0` 而不抛错**，因此 `knowledge-extractors.spec.ts:794` 的 `errors` 确实恒为空，若直接断言 `errors.length > 0` 会假红；真正拦住残缺流的是 `readKnowledgePdfOperatorList` 检测不到 `_renderPageChunk({ lastChunk: true })`。故测试改为同时统计未收到 `lastChunk: true` 的 `incompleteDeliveries` 并断言 `errors.length + incompleteDeliveries >= 2`，再对 `readKnowledgePdfOperatorList` 补直接单测。
4. **A-M4 门禁边界校准**：仓内 `AGENTS.md` 规定 `corepack yarn check` / Vitest 保持无头安全，不得在单测里拉起真实 `BrowserWindow`。因此拆为两层闭环：① 在 `tests/knowledge-offscreen.spec.ts` 新增无头真 `knowledge-offscreen-renderer.ts` + 真 `pdfjs` 的 2× A4 渲染单测（断言 `1109×1568`）；② 新增显式手动真 Electron 44 探针脚本 `dsh-plugin-huaanwork/scripts/verify-knowledge-offscreen-probe.cjs`（不入 `yarn check`）并在本机实跑通过。
5. **D2-M2 联动发现**：核对 `KnowledgeBaseView.tsx:430–440` 时发现 `resetDetail()` 自增了 `wikiSeq` / `wikiFileSeq` / `docsSeq` / `eventsSeq`，但漏了 `retrySeq.current += 1`，快速 `A → B → A` 切换时旧请求仍可能命中 `activeIdRef.current === id && seq === retrySeq.current`，一并补齐。
6. **其余 Minor 复核**：`A-M1`、`A-M2`、`A-M3`、`A-M5`、`B-M1`、`C-M1`、`C-M2`、`C-M3`、`C-M4`、`D1-M1`、`D1-M2`、`D1-M3`、`D2-M1`、`D2-M3` 经逐一读码均确认事实准确；其中 `B-M1`（拓宽 `textChars === 0` 会破坏 `B-I2` 少字正文保留）、`C-M3`（涉及 `M2-3` 取消勾选视觉表单语义）、`C-M4`（符合规格 `id` 级身份）、`D1-M2`（§790 已接受的受理语义）按规则延后登记，其余全部本轮闭合。

### 7.2 采纳裁定与本轮闭合清单

- **R-1 采纳选项 A（I-1 闭合）**：`knowledge-offscreen.ts` 新增固定非持久 `KNOWLEDGE_OFFSCREEN_PARTITION = createKnowledgeOffscreenPartition('shared')`；`electron-runtime.ts` 移除 `knowledgeOffscreenSequence++`，所有离屏渲染/回退缩放批复用同一专用非持久 partition（`BrowserWindow` 仍每批新建即毁，保留无条件全取消守卫与独立 100 ms `clearCache`/`clearStorageData`），并同步更新计划 §790 残余措辞。Artifact 全屏窗口（`:1018`）未做超出范围的无关修改。
- **R-2 采纳选项 A（I-2 闭合）**：`sync-engine.ts` 的 `retrySkipped` 在同步/锁前阶段、获得维护锁后候选查询前、`enqueue` 批执行前与 `runRetryBatch` 遇读失败时均通过 `isSourceDirReadable` 校验源目录可达性；源不可用时拒绝/整批中止、置 `sourceUnavailable` 并记 `source_unavailable` 事件，绝不覆写 `partial` 切片或落粘滞 `error` 行；单文件缺失在源可读时仍保持单文件隔离。同步在 `KnowledgeBaseView.tsx` 对 `activePhase === "source-unavailable"` 禁用补跑提交按钮（取消入口保持可用）。
- **R-3 采纳选项 A（I-3 注释闭合 + 预检延期）**：修正 `pdf-text.ts:555`（及 `knowledge-offscreen-renderer.ts` 对应行）注释，明确 `maxImageSize` 为 PDF 图像字典 W/H 预检、对抗性 JPX 码流维度由 `getReducePowerForJPX` + 256 MB/60 s Worker 隔离 + 解码后检查兜底；JPX/JBIG2 码流头部预检登记入 `AGENTS.md` 安全硬化波次债务。
- **本轮一并闭合的 Minor**：
  - `A-M1`：`knowledge-offscreen-renderer.ts` `scaleImage` 对非 `image/jpeg` 输入不填白底且输出 `image/png`，`electron-runtime.ts` `parseKnowledgeScaledImage` 校验并透传 `'image/jpeg' | 'image/png'`。
  - `A-M2`：`electron-runtime.ts` 新增 `knowledgeOffscreenRendererPayload()` 进程级缓存，避免每批重读 3+ MB bundle。
  - `A-M3`：`electron-runtime.ts` 以 4 字符对齐的流式切片生成器 `iterKnowledgeOffscreenPdfChunks` 替代整包 `Buffer.from` + 全量 `chunks[]`。
  - `A-M4`：提交无头真渲染器 2× A4 测试（`tests/knowledge-offscreen.spec.ts`）与手动真 Electron 44 探针（`scripts/verify-knowledge-offscreen-probe.cjs`）。
  - `A-M5`：`knowledge-offscreen-renderer.ts` 页内 `renderPdfPages`/`scaleImage` 补充 1–3 页升序与 `[64, 1568]` `maxEdgePx` 校验。
  - `B-M2`：`tests/huaanwork-host/knowledge-extractors.spec.ts` 补齐非空 `errors.length + incompleteDeliveries >= 2` 断言，并在 `tests/knowledge-offscreen.spec.ts` 直测 `readKnowledgePdfOperatorList`。
  - `C-M1`：`vision.ts` 在 `JSON.parse` 前显式判定 `result.truncated` 并返回 `vision-failed`。
  - `C-M2`：`http-fetch.ts` 新增 `normalizeTimeoutMs` 夹紧非正/非有限 `timeoutMs`。
  - `D1-M1` / `D1-M3`：`sync-engine.ts` 重验批取用最新 `stable` 行元数据并补 `ctx.visionEnabled` 中途关闭的落库语义注释。
  - `D2-M1` / `D2-M2` / `D2-M3`：`KnowledgeBaseView.tsx` `resetDetail()` 补 `retrySeq.current += 1`；`knowledgeLogic.ts` 补齐 `knowledge-base-not-found` / `knowledge-base-deleting` 中文映射；`KnowledgeBaseView.spec.tsx` 替换为真实 `unmountView()` + `mount()` 腿并补充异步晚到响应（`A → B`、`B → A → B`、取消晚到）与 `source-unavailable` UI 回归。
- **明确延后并登记 `AGENTS.md`**：`I-3` JPX/JBIG2 码流头部预检、`B-M1`、`C-M3`、`C-M4`、`D1-M2`；§6.4 全部真机/打包/Windows 发布门禁保持 `PENDING` / `BLOCKED`。

### 7.3 真 Electron 44.0.0 实测探针证据（2026-12-05，macOS 本机）

- **命令**：`corepack yarn workspace dsh-plugin-huaanwork build && env -u ELECTRON_RUN_AS_NODE ./dsh-plugin-huaanwork/node_modules/.bin/electron dsh-plugin-huaanwork/scripts/verify-knowledge-offscreen-probe.cjs`（退出码 **0**）
- **实测结果**：
  - `electronVersion`: `"44.0.0"`；12 批连续 `renderPdfPages` 共 `uniquePartitions: 1`（`huaanwork-kb-vision-shared`）、`uniqueSessionObjects: 1`、`leftoverWindows: 0`；
  - 中文 CID A4（`595×842`）真实离屏渲染输出 `width: 1108, height: 1568, jpegBytes: 25807`（2× 放大修复首次获真 Electron 正向实证）；
  - RSS 采样（MB）：`start: 146.05` → `batch_1: 206.48` → `batch_6: 217.16` → `batch_12: 229.45`；
  - 本地 HTTP/WS 对抗探针：`fetch` `rejected:TypeError`、`WebSocket` `error`，本地服务 `serverHits: 0`；
  - 透明 WebP 回退：`nativeEmptyOnWebp: true`（确认在 macOS Electron 44 真正进入 `performKnowledgeImageScale`），输出 `mimeType: "image/png"`（`64×64`，PNG 魔数校验通过）。

### 7.4 修复后全量无头门禁凭据

- **命令：** `env -u ELECTRON_RUN_AS_NODE corepack yarn check && git diff --check 6a19aaa158`
- **时间：** `2026-12-04 16:10:40Z–16:14:11Z`（UTC；北京时间 `2026-12-05 00:10:40–00:14:11`）
- **退出码：** `0`（`GATE_EXIT=0`、`GIT_DIFF_CHECK_OK`，未并发其它 `verify:aa` 任务，一次全绿）
- **结果计数：**
  - `dsh-plugin-huaanwork`：358 文件通过 / 4 跳过（362）；**5674 用例通过 / 15 跳过**（5689；较校准前 5660 新增 14 条回归用例）
  - 其余 workspace：`dsh-community-market` 13/303、`market-server` 14/244、`update-server` 5/88、`agent-catalog-server` 7/112（CLI 15/15）
  - 守卫闭包：`verify-bundled-runtime` 155 文件 / 10 bundled、`verify-licenses` 705 包（10 bundled）、`verify-operation-reliability` 7 操作 / 18 故障契约、`verify-bilingual-docs` 51 记录 / 102 文档、`sync-vendored-runtime` 341 包（`1600d8a1e1`）、`lib/knowledge-offscreen-renderer.js` 存在且零 `sharp` / 零裸 `pdfjs-dist` import
- **未变更边界：** 本文 §6.4 所列真机/打包/Windows 发布门禁仍保持 `PENDING` / `BLOCKED`；当前工作区含未提交校准修复与文档更新（按审阅流程保留工作区供检视后提交）。

### 7.5 控制器独立复核（2026-12-05，对 Gemini 修复与 §7.1–7.4 的一手反证）

> 本节由控制器（主会话）在 Gemini 修复后独立读码、重跑门禁与真 Electron 探针落档，对 §7.1–7.4 的结论与证据做一手反证。§§1–6 与 §7.1–7.4 原文保留用于审计。修复仍为**未提交工作区改动**（`HEAD` 仍 `787baf9047`）。

**一手重跑凭据（macOS darwin arm64 本机，日志落盘 `/tmp/m22-reverify-*.log`）：**

| 命令 | 结果 | 退出码 |
| :--- | :--- | :--- |
| `workspace dsh-plugin-huaanwork typecheck`（6 tsc 工程） | 通过（含 `const`-between-imports 编译无碍） | 0 |
| 定向 8 个变更测试文件 | 8 文件 / **462 用例通过** | 0 |
| 全量 `workspace dsh-plugin-huaanwork test` | 358 文件 / 4 跳过；**5674 通过 / 15 跳过**（与 §7.4 计数一致） | 0 |
| `workspace dsh-plugin-huaanwork build` | `lib/knowledge-offscreen-renderer.js` 3.24 MB | 0 |
| `workspace dsh-plugin-huaanwork verify:bundled` | 155 文件 / 10 bundled，11/11 | 0 |
| 真 Electron 44 探针 `scripts/verify-knowledge-offscreen-probe.cjs` | 见下 | 0 |

**探针一手复现（`/tmp/m22-reverify-probe.log`，与 §7.3 一致）：** `electronVersion 44.0.0`；12 批 `uniquePartitions:1` / `uniqueSessionObjects:1` / `partition huaanwork-kb-vision-shared` / `leftoverWindows:0`；`renderedA4CidPage 1108×1568 jpegBytes 25807`；`serverHits:0`（`fetch rejected:TypeError` / `ws error`）；`nativeEmptyOnWebp:true` → `runtimeScaledWebp image/png 64×64`；RSS `start 145.91 → batch_12 229.02`（§7.3 采样 variance 内）。**I-1 上下文累积经真实 Session 对象 identity 实证有界（恒 1 个）；A-M1 PNG alpha、A-M4 零出网与 2× 真渲染均获真 Electron 正向证据。** RSS 适度增长属每批 PDF 重解析/IPC 工作集与堆高水位，非上下文无界累积（`uniqueSessionObjects:1` 已钉住）。

**接受的校准补正（控制器一手核实成立）：**
- **I-2 严重度上修**：`storage-db.ts:790–791` `upsertDocument` 先 `DELETE FROM chunks_fts/chunks WHERE doc_id` 再插入；`errorInput` `chunks:[]` → 源不可用补跑会**清空 `partial-needs-vision`/`vision-page-limit` 文档已索引切片**。原 §三 I-2「无已索引正文丢失」低估，Gemini §7.1 item2 补正成立；新测试以 `mergedChunkText` 前后相等断言钉住切片保留（`knowledge-sync-engine.spec.ts` 源缺失/批中途消失两例）。
- **B-M2 机制补正**：pdfjs 6.5 `getOperatorList` 在 `maxImageSize` 触发时 resolve 空 `fnArray` 而不抛错，原 §三 B-M2 建议 `errors.length>0` 会假红；Gemini 改 `_renderPageChunk` 钩子统计 `incompleteDeliveries` + `errors.length+incompleteDeliveries>=2` 正确，并补 `readKnowledgePdfOperatorList` 直测。

**控制器新增次要观察（不阻断）：**
- `isSourceDirReadable`（`sync-engine.ts:351–360`）POSIX 用 `R_OK|X_OK`，而 `host.sourceUnavailableFor`（`host.ts:583–587`）仅 `R_OK`；注释称「镜像」不精确。对正常 `0o755` 目录无差异，仅对只读不可遍历目录更严（fail-closed，补跑本就需要遍历权限），且对账 walk 最终也会标记不可用，**无回归**。建议注释改为「较 host 探针多要求 `X_OK` 遍历权限」。
- `sync-engine.ts` 顶部 `const { R_OK } = fsConstants` 置于 import 组之间：仓内无 eslint `import/first` 规则、typecheck 通过，属 cosmetic；宜移到 import 块之后。

**证据诚实性核实：** §7.3/§7.4 落档时工作区无对应落盘 receipt（`/tmp` 仅见 Dec 3/4 旧 log）；控制器已独立重跑复现（本节凭据），确认 Gemini 声明**属实、非伪造**。§7.4 完整根 `check` 的 `verify:aa` / 其余 workspace 腿控制器未重跑，但本修复 diff 仅触 `dsh-plugin-huaanwork` 源码/测试 + 文档，未触其它 workspace；**合并前仍须按 §6.3 重跑完整根 `corepack yarn check` 并落盘 receipt**。

**裁定归属：** §7.2「采纳裁定 R-1/R-2/R-3 选项 A」为实现方按控制器 §五推荐意见的采纳，用户已授权 Gemini 修复；R-3 的 JPX/JBIG2 头部预检延期已登记 `AGENTS.md` 安全硬化波次。正式 owner 亲裁（尤其 R-3 残余延期）建议合并前确认。

**复核判决：修复质量高。** 3 项 Important 全部闭合且经一手反证 + 真 Electron 实证；14 项 Minor 闭合、5 项延期登记；typecheck / 全量 desktop 5674 / build / verify:bundled / 探针均退出码 0，无回归。剩余合并前步骤：提交工作区 + 完整根 `check` 落盘 receipt（§6.3）。真机/打包/Windows 发布门禁仍 `PENDING`/`BLOCKED`。

### 7.6 Owner 裁定与收尾门禁（2026-12-05）

用户（owner）2026-12-05 对 §7.5 剩余项逐条亲裁：

1. **提交**：授权提交工作区修复 + 文档（仅 `commit`，不 `push`）。
2. **完整根门禁**：合并前重跑并落盘 receipt——已执行，见下。
3. **R-3 延期亲裁确认**：JPX/JBIG2 码流头部维度预检正式延期入安全硬化波次（`AGENTS.md` 已登记）；此为 **owner 亲裁**，非仅 controller ruling。
4. **顺手修 2 次要观察**：已修——`sync-engine.ts` 将 `const { R_OK } = fsConstants` 移至 import 块后（line 57）；`isSourceDirReadable` 注释改为「较 `host.sourceUnavailableFor`（仅 `R_OK`）多要求 POSIX `X_OK` 遍历权限……fail-closed 更严；正常目录无差异」。

**收尾完整根门禁凭据（控制器一手重跑，含 §7.5 后 2 项次要修复）：**

- 命令：`env -u ELECTRON_RUN_AS_NODE corepack yarn check && git diff --check 6a19aaa158`
- 日志：`/tmp/m22-reverify-rootcheck.log`（2026-12-05）
- 退出码：**`GATE_EXIT=0`、`GIT_DIFF_CHECK_EXIT=0`**
- 计数：desktop 358 文件 / 4 跳过、**5674 通过 / 15 跳过**；community-market 303；market-server 14/244；update-server 5/88；agent-catalog-server 7/112；verify-bundled 155 文件 / 10 bundled；verify-licenses 705 包（10 bundled，2 LGPL notice）；verify-operation-reliability 7 操作 / 18 故障契约。
- 另（§7.5）：typecheck 0、定向 8 文件 462 用例 0、build 0、verify:bundled 0、真 Electron 44 探针 0。

**合并前状态：** 3 项 Important + 14 Minor 闭合，5 Minor 延期登记（owner 亲裁），完整根门禁绿（receipt 落盘），修复已提交为 `787baf9047` / `a485304040`。macOS 真机/打包验收结果见下文 `## 八`；Gemini 4 独立合并前复审见 `## 九`，其校准与修复收口见 `## 十`；Windows 全量打包/真机/发布门禁仍 `PENDING`/`BLOCKED`。

---

## 八、macOS 真机与打包验收（2026-12-05）

本轮针对清洁工作树分支 `feat/knowledge-base-m2-2-vision-transcription-offscreen`（`HEAD a4853040404d3bbc733e648c2b09f367aab41e5e`，merge-base `6a19aaa158b3b4dee402dbfb53e3980732761ff1`）在 macOS `27.0.1`（`Build 26A434`，`arm64`；Node `v22.23.2`；Electron `44.0.0`）补齐真机与打包验收。全部运行时状态严格隔离在 `/tmp/m2-2-real-acceptance-20261205/`，未改动用户生产目录与 `deepseek-harness/`。

### 8.1 打包产物、无头包冒烟与资源检查（PASS）

- **打包构建**：`node scripts/prepare-agents-anywhere-runtime.mjs && env -u ELECTRON_RUN_AS_NODE corepack yarn workspace dsh-plugin-huaanwork package:dir` 退出码 `0`（`afterPack` 与 `@electron/fuses` 通过），产出 `dsh-plugin-huaanwork/dist/mac-arm64/HuaAnWork.app`。
- **打包运行时冒烟**：`ELECTRON_RUN_AS_NODE=1 .../HuaAnWork.app/Contents/MacOS/HuaAnWork .../Contents/Resources/app/lib/packaged-runtime-smoke.js` 退出码 `0`：
  `[knowledge-smoke] package files=30562 bytes=915596800 canvasBytes=0 disposeMs=1.2`，`DSH_PACKAGED_RUNTIME_OK`。
- **打包目录与依赖核查**：
  - `Contents/Resources/app/lib/knowledge-offscreen-renderer.js` 为 `3,246,602` B（sha256 `b2cb251bdd395e990853f703faacc7ab321453f98b714a8098f2ab191b6f13cf`）；
  - `node_modules/pdfjs-dist/{cmaps,standard_fonts,wasm}` 分别包含 `169` / `16` / `15` 个静态资源文件；
  - `node_modules` 中 `@napi-rs/canvas*` 为 `0`；`knowledge-offscreen-renderer.js`、`electron-runtime.js`、`huaanwork-host/{index,knowledge/extraction-worker,knowledge/storage-worker}.js` 零 `sharp` 运行时导入。

### 8.2 打包体积增量测量（`6a19aaa158` 基线 vs `a485304040` 候选，PASS）

使用临时只读工作树构建 merge-base `6a19aaa158`（`30,555` 文件 / `906,218,806` B）后执行 `node dsh-plugin-huaanwork/scripts/legacy-office-spike/measure.mjs compare` 对比候选包（`30,562` 文件 / `915,596,800` B）：

| 指标 | 实测值 | 预算/预期 | 结论 |
| :--- | :--- | :--- | :--- |
| `addedFiles` / `addedBytes` | `25` 文件 / `13,399,597` B（`12.78 MiB`） | `<= 1,500` 文件 / `<= 134,217,728` B（`128 MiB`） | `PASS`（`budgetViolations = []`） |
| `removedFiles` / `removedBytes` | `18` 文件 / `4,162,693` B | tsdown hash 分块替换（1:1 映射新增块） | `PASS` |
| `changedFiles` / `changedBytes` | `21` 文件 / `+141,090` B | host/worker/client 增量变化 | `PASS` |
| `netBytes` | `+9,377,994` B（`+8.94 MiB`） | 主体为 `knowledge-offscreen-renderer.js` 与 `.js.map` | `PASS` |
| `sharp` / `@napi-rs/canvas` 增量 | `0` 新增 / `0` 删除 / `0` 变更（包内既有 `sharp` 资源 `55` 个文件零变化） | 零 `canvas`、零新增 `sharp` | `PASS` |
| 原生 `.node` 差异 | 仅既有 `fs-ext`：`darwin-arm64` 重编前后字节不变（`62,312` B）；基线临时单架构工作树缺既有 `darwin-x64/electron.abi149.node`（`40,536` B） | 零新增第三方原生插件或 npm 依赖 | `PASS` |

### 8.3 Electron 44 打包 Bundle 离屏压力与安全对抗探针（PASS）

以真实 Electron `44.0.0` 直接加载 `HuaAnWork.app/Contents/Resources/app/lib/electron-runtime.js` 与 `lib/knowledge-offscreen-DD7RjhAd.js`（共 `12` 批次，含 `10×` 中文 CID A4 PDF `1108×1568` JPEG `25,807` B，及 `2×` 3 页分批渲染的 `16,105,695` B / `21,474,260` base64 字符 6 页矢量 PDF，每批 `7` chunk → 完整输出 `6` 页 `1108×1568`）：

- **共享非持久化隔离**：`uniquePartitions = 1`（`huaanwork-kb-vision-shared`）、`uniqueSessionObjects = 1`、`leftoverWindows = 0`、`partitionDirOnDisk = false`；RSS 采样 `148.23 -> 211.41 -> 232.7 -> 277.02 -> 294.2 MB` 平稳收敛。
- **网络零外发拦截**：离屏页面注入内网代理探针与 `fetch`（本地/外网）、`WebSocket`、`<img>` 请求均被截断（`fetchOutcome = 'rejected:TypeError'`、`externalFetchOutcome = 'rejected:TypeError'`、`wsOutcome = 'error'`、`imgOutcome = 'error'`），本地探测服务 `serverHits = 0`、陷阱代理 `proxyHits = 0`。
- **`.webp` 与大图缩放回退**：`nativeEmptyOnWebp = true`，离屏 `<canvas>` 成功导出 `1568×784` PNG（`120,260` B，`transparentPixels = 1,178,644`、`opaquePixels = 37,365`、`webpAlphaPreserved = true`）；超宽 `.png`/`.jpg` 分别输出 `1568×1045`。

### 8.4 真实打包应用 `HuaAnWork.app` GUI 端到端验收（`acceptance-report.json`，退出码 `0`）

1. **场景 4.1（`allow_network = true` 离屏渲染与代理零命中，PASS）**：
   - 知识库 `KB-A`（6 份文档）全部进入 `indexed`（`totalChunks = 14`、`retryableSkippedDocs = 0`），捕获端点共收到 `13` 次调用：`8×` A4 JPEG `1108×1568`、`2×` Letter 混合页 JPEG `1212×1568`、`1×` `.webp`→PNG `1568×784`（保留透明通道）、`1×` PNG `1568×1045`、`1×` JPG `1568×1045`；含 `16,105,695` B 6 页 PDF 分块注入；`orphanAboutBlankTargets = 0`、`trapProxyHits = 0`。
2. **场景 4.2（`isLanEndpoint` 矩阵 + 真实公网多模态 `k3.1-pro`，规则与公网转写 PASS；本地/局域网模型端点边界如 §8.5）**：
   - `allow_network = false` 下 4 项网络矩阵全部按预期落库：
     - `MacBook-Pro-14.local`（双栈 `::1`）：HTTP 200 → `indexed`；
     - RFC1918 `192.168.1.35`（双栈本机回环捕获服务）：HTTP 200 → `indexed`；
     - 公网 `https://api.kimi.ai/coding/v1`：`skipped` / `vision-network-blocked`；
     - HTTP `302` 重定向至公网：首跳后拦截 `skipped` / `vision-network-blocked`。
   - **非阻塞观察项**：`maskSecrets()`（`dsh-plugin-huaanwork/src/mask-secrets.ts:6,27`）仅剥离 URL 末尾 ASCII 标点 `[),.;]+`，使 `workNetworkGateError` 中紧跟 URL 的中文全角字符被当作 URL 一并编码，告警正文出现 `https://api.kimi.ai/coding/v1/chat/completions%EF%BC%89%E3%80%82%E8%AF%B7%E5%9C%A8 设置...`；记入非阻塞 Minor 观测。
   - **真实公网多模态端点 `k3.1-pro`（`https://api.kimi.ai/coding/v1`，`allow_network = true`）**：`KB-VLM` 两份文件均实际完成视觉转写并 `indexed`（`alerts = []`）：`chinese-scan-a4.pdf`（`extractMode = 'vision'`，`1/1` 页）完整转写出中文正文与 Markdown 表格（含 `唯一核验码：HA–2026–1205`、`| 研发中心 | 12800元 |`）；`chinese-transparent-large.webp`（`extractMode = 'vision'`）准确转写出`华安知识库透明WebP验收`与`唯一核验码：星桥计划-9527`。
3. **场景 4.3（`KnowledgeBaseView` UI 走查、`D19` 与 `I-2` 门禁，PASS）**：
   - 关闭视觉时隐藏补跑横幅（`bannerCount = 0`）；关闭视觉态触发 stale 补跑返回 `409 knowledge-vision-disabled` 且界面报错`未开启视觉转写，请先在设置中启用视觉模型`；提交补跑后显示`取消补跑`并支持 `KB-B -> KB-A -> KB-B` 切库保持状态，取消后保留 `b-mixed.pdf` 第 1 页纯文本分片；`chmod 0o000` 触发 `409 source-unavailable` 且 UI 禁用补跑、展示`重新选择文件夹`并保留 `partial`/`skipped`；恢复权限同步后 UI 补跑完成 `3/3` 全 `indexed`、横幅消失、事件页记录 8 条完整时间线；未知 ID 返回 `404 knowledge-base-not-found`。
4. **场景 4.4（Host 热重启 `adoptHostShell` 与 `< 1,000 ms` 退出，PASS）**：
   - 在视觉转写进行中调用 `window.huaanworkAcceptance.restartHost()`：`Host PID 27177 -> 27269`、`sameDocument = true`、`sameMainRun = true`（Main 日志 `mainRunCount = 1`）、`orphanAboutBlankTargets = 0`，随后新增 `post-restart-scan.pdf` 在新 Host + 接管 shell 上顺利完成离屏渲染并 `indexed`。
   - 两次真实 macOS `Command+Q`（`osascript-cmd-q`，`appleError = null`）：视觉转写进行中退出 **583 ms**（exit `0`），热重启空闲退出 **378 ms**（exit `0`）；每次退出后 `lingeringAfterQuit = 0` 且 `Partitions/huaanwork-kb-vision-shared` 均未落盘。

<details>
<summary>GUI 关键截图清单（已通过视觉读取核验）与密钥清理核查</summary>

| 截图文件 | 大小 (B) | SHA-256 | 核验状态 |
| :--- | :--- | :--- | :--- |
| `01-boot.png` | `183,721` | `3e534dc8e33a456aa56d0ef5221c2bbf55e366c2d60627da00b7b6b0bcb0cbe7` | `PASS`（主界面就绪） |
| `02-kb-b-retry-banner.png` | `327,395` | `e10d6e4c5d5a8f885d80f1740d1a3e897aa7c9fd6121eeb7a9d64d93a9536ce9` | `PASS`（D19 横幅与可用按钮） |
| `03-retrying-in-flight.png` | `334,286` | `054c0faa3f3736b6eb827ec5d6a3c79f020febf88a1e04e632785e9d268704af` | `PASS`（同步中 0/3、取消补跑、并发按钮禁用） |
| `04-source-unavailable-ui.png` | `367,615` | `0c3ce7a5e6211ce9242faa84a1b253c675bbd963516b5330f646c630d8b5555e` | `PASS`（I-2 禁用补跑、重新选择文件夹） |
| `05-kb-b-docs-indexed.png` | `334,479` | `ef4695a81c8c8a80f273a21d624a5d3a4929c480ff1213418b2d930ec9ded222` | `PASS`（3/3 已索引，混合/视觉提取标签正确） |
| `06-kb-b-events.png` | `391,686` | `554d3ba9ef763913b762420432de107f166bb2a47701645af6ff252becd840f8` | `PASS`（8 条整理事件完整时间线） |

验收完成后已清理 `/tmp/m2-2-real-acceptance-20261205/` 内所有临时运行时与拷贝配置目录，并对剩余 `44` 个证据文件对照本地 `2` 个生产 `api_key` 执行全量扫描：**`rawKeyHits = 0`**，无残留 `HuaAnWork` 进程，仅保留主工作树。

</details>

### 8.5 诚实验收矩阵与遗留边界

| 验收维度 | macOS 状态 | Windows 状态 | 诚实说明与边界 |
| :--- | :--- | :--- | :--- |
| 无头完整根门禁（§7.6 + 复核） | `PASS` | `PENDING` | 本地 macOS 全通过；Windows CI/真机未在本轮运行 |
| 打包构建 / 运行时冒烟 / 体积增量 | `PASS` | `PENDING` | macOS `addedFiles=25`、`netBytes=8.94 MiB`、零 `sharp`/原生新增；Windows 未打包实测 |
| 规格 §11.2 项 1：打包离屏与零外发/分块内存 | `PASS` | `PENDING` | macOS 实测通过（12 批 + E2E 13 调用，代理 `0` 命中，无落盘） |
| 规格 §11.2 项 2：本地/LAN/公网真实 VLM | `PARTIAL` | `BLOCKED` / `PENDING` | macOS 公网真实 `k3.1-pro` 准确完成中文+表格+`.webp` 转写；`.local` 与 `192.168.1.35` 已验证真机路由、HTTP 200 与 `1,568 px` 转写闭环，但对端为本机双栈捕获服务而非独立局域网/本机真实多模态推理服务 |
| 规格 §11.2 项 3：Host 重启与 `< 1 s` 退出 | `PASS` | `PENDING` | macOS `adoptHostShell` 与两次 `Command+Q`（`583 ms` / `378 ms`）零残留通过 |

**当前总结：** 仓库仅更新本轮验收相关文档，零产品/测试代码改动；macOS 侧打包、离屏隔离、`adoptHostShell` / 退出预算、UI 交互与公网真实 VLM 中文转写已闭环实证，仅本地/局域网真实多模态服务对端记为 `PARTIAL`，Windows 全量打包与真机门禁仍为 `BLOCKED`/`PENDING`。

---

## 九、Gemini 4 独立合并前复审（2026-12-05）

> **审阅模型 / 审核方：** Gemini 4（按 `superpowers:requesting-code-review` 派发 4 个互不重叠的独立只读分面评审子代理，覆盖全部 55 个变更文件与工作区 3 份未提交文档改动，并由主控完成一手源码反证核实与本地无头复验；本文保留 §§1–8 原文用于审计追踪。）

### 9.1 审阅范围与本轮一手只读复验

- **审阅目标：** 分支 `feat/knowledge-base-m2-2-vision-transcription-offscreen`
  - 共同基线（`master` / merge-base）：`6a19aaa158b3b4dee402dbfb53e3980732761ff1`
  - 当前 `HEAD`：`a4853040404d3bbc733e648c2b09f367aab41e5e`（另含工作区 `AGENTS.md`、实施计划及本评审文档 3 份未提交修改）
- **对照依据：**
  - 设计规格：[`2026-11-24-knowledge-base-design.md`](../specs/2026-11-24-knowledge-base-design.md)（v2.5）
  - 实施计划：[`2026-11-30-knowledge-base-m2-2-vision-transcription-offscreen.md`](./2026-11-30-knowledge-base-m2-2-vision-transcription-offscreen.md)
- **本轮一手只读实跑凭据（macOS 本机）：**
  - `git diff --check 6a19aaa158` 与工作区 `git diff --check`：**通过（`DIFF_CHECK_OK`）**；`deepseek-harness/` 子模块 pin `1600d8a1e1` **零修改**；`git show --stat f4eaf1f7b6` 确认市场补丁例外严格仅改 4 个批准文件（`.yarn/patches/dshmarket-desktop.patch`、`tests/dshmarket-compat.spec.ts`、`tests/package.spec.ts`、`yarn.lock`）。
  - 零 `sharp` 运行时导入检查与 `dsh-plugin-huaanwork/lib/knowledge-offscreen-renderer.js`（`3,246,602` B）零裸 `pdfjs-dist` / `sharp` 导入检查：**通过（`NO_SHARP_OK`、`BUNDLE_CHECKS_OK`）**。
  - `corepack yarn workspace dsh-plugin-huaanwork typecheck`：**通过（退出码 `0`）**。
  - 19 个 M2-2 相关测试文件运行：**19 文件通过，816 passed | 1 skipped**。
  - `corepack yarn check:whitespace && corepack yarn check:layout`、`verify:closure`、`verify:bundled`（155 文件 / 10 bundled）、`verify:licenses`（705 包 / 10 bundled）、`verify:operations`（7 操作 / 18 故障契约）：**全部通过（退出码 `0`）**。
- **诚实边界：** 本轮未重跑含 `verify:aa` 的完整根 `corepack yarn check`（且当前工作区仍有未提交文档改动）；真机矩阵中 macOS 本地/局域网真实多模态模型端点仍为 `PARTIAL`（见 §8.5），Windows 全量打包与真机门禁仍为 `PENDING` / `BLOCKED`（属规格 §12 发布门禁，非无头合并阻断项）。

### 9.2 已核实达标部分（Strengths）

1. **零出网离屏与 Electron 原生生命周期**（`knowledge-offscreen.ts`、`knowledge-offscreen-renderer.ts`、`electron-runtime.ts`、`host-runtime-bridge.ts`、`tsdown.config.ts`）：7 项隔离标志、无业务 `preload`、拒绝 `persist:`、单参数无 `urls` filter 全取消 `onBeforeRequest`（完全解耦 `allow_network`）、窗口与守卫同源绑定 `KNOWLEDGE_OFFSCREEN_PARTITION`（闭合 `I-1` Electron v44 `ContextMap` 泄漏）；4 字符对齐流式 base64 分片、WebP PNG alpha 回退保留、2× A4 离屏渲染倍率（光栅严格不放大）、35 s RPC > 30 s 渲染超时、`adoptHostShell`/`createShellDisposer`/`prepareToQuit` 退场清理与 100 ms 缓存清理边界、`lib/knowledge-offscreen-renderer.js` 单文件 IIFE 内联 `pdfjs-dist` 与 `WorkerMessageHandler`（`clean: false`、零 `sharp`）均核实成立。
2. **PDF 视觉页合取判定、嵌图整页等价与 Worker 隔离**（`extractors/pdf-text.ts`、`extractors/index.ts`、`extraction-worker.ts`、`extraction-pool.ts`）：核对 `pdfjs-dist@6.5.438` 全部 94 个 opcode：`< 30` 非空字符与视觉操作符合取、悬空字体 `textChars === 0 && hasTextOps` fail-closed、`pickEmbeddedImageCandidate` 整页等价证明、`readPdfObjectWithTimeout` 异步回调读取、纯 JS PNG 编码、Transferable 独立切片防 slab 误 detach、表外图片改判 `unsupported-format` 及 `I-3` 诚实注释均已对齐。
3. **串行视觉转写流水线与设置解析**（`vision.ts`、`vision-config.ts`、`Settings.tsx`）：并发严格为 1、`dispose()` 立即 abort 不阻塞 1 秒退场、`MAX_VISION_PDF_PAGES = 50` 硬钳制与唯一 `computeExtractConfigHash` 委托、三档状态优先级（失败原因 > `text-truncated` > `vision-page-limit`）、单文档 fail-fast、0 页失败回落基线指纹、`truncated` 响应拦截及编辑模型保留 `supports_vision`（未提前交付 M2-3 表单）均核实成立。
4. **D19 补跑谓词、有效内容继承与路由契约**（`storage-db.ts`、`host.ts`、`knowledge-routes.ts`、`api.ts`、`KnowledgeBaseView.tsx`）：D19 精确 6 视觉原因（漂移组 vs 瞬态组、严格排除 `text-truncated`）、C-I5 有效切片+坐标指纹继承、常规同步不因指纹漂移重跑未改文件（保留 `rebind` 与云占位水合两处例外）、`maintainingIds` 解锁后再通知整理、109 条表内路由四处契约同步、6+13 个 `DOC_STATUS_REASON_LABELS` 文案及 `dshmarket@1.85.2` 窄补丁均核实成立。

### 9.3 问题清单（0 Critical / 6 Important / 9 Minor）

#### Critical（必须修复）

**无。** 四个独立审查面均 0 Critical。

#### Important（合并前应修复；均经一手源码核实，采用 `G4-I*` 编号以区分 §三 已闭合项 `I-1`–`I-3`）

- **`G4-I1`：`knowledgeHttpFetch` 在 `network-blocked` 与 `invalid-url` 路径原样泄漏 URL 内嵌凭据**
  - **位置：** `dsh-plugin-huaanwork/src/huaanwork-host/knowledge/http-fetch.ts:105, 114–117`（联动 `packages/huaanwork-policy/src/network.ts:84–87` 与 `dsh-plugin-huaanwork/src/mask-secrets.ts:6, 26–40`）
  - **原因与影响：** `http-fetch.ts:114` 把原始 `opts.url` 传给 `workNetworkGateError`，后者直接拼接 `当前端点为公网地址（${baseUrl}）。请在...`。`maskSecrets` 中 `WEB_URL` 会把紧跟的 `）。请在` 一起匹配进 URL，而 `maskUrl` 仅剥离 ASCII `[),.;]`；当 `opts.url` 无路径（如 `https://alice:hunter2@api.openai.com:8443` 或 `https://alice:hunter2@api.openai.com`）时，`new URL(...)` 抛 `TypeError`，`catch` 原样返回 `raw`，导致 `alice:hunter2` 未脱敏直落事件/告警/日志。同样地，`:105` 回显未解析原始 `opts.url`（如含非法端口 `https://alice:hunter2@host:bad/v1`）也会绕过 `maskUrl` 原样泄漏凭据。
  - **修法：** `:114` 改为 `workNetworkGateError({ allowNetwork: opts.allowNetwork, baseUrl: url.origin })`（`isLanEndpoint` 仅读 `hostname`，判定等价，且在剥离凭据的同时一并消除 `）。请在` 百分号编码）；`:105` 不回显未解析原始 URL（或先剥离 `//[^/\s]+@` 再脱敏）；在 `knowledge-http-fetch.spec.ts` 补无路径与畸形端口含凭据 URL 的脱敏回归。

- **`G4-I2`：`KnowledgeBaseView` 的 `runRetrySkippedCancel` 漏调 `void loadBases()`，幂等 no-op 取消或漏收推送时界面永久锁死**
  - **位置：** `dsh-plugin-huaanwork/src/client-huaanwork/KnowledgeBaseView.tsx:748–771`（对比 `runOrganizeCancel:793–809` 与 `sync-engine.ts:2449–2454`）
  - **原因与影响：** 其余所有变更操作成功后均调用 `void loadBases()`，唯独 `runRetrySkippedCancel` 遗漏。当补跑恰在点击前结束、或 `knowledge/changed` 推送在瞬态断连时丢失，宿主 `cancelRetrySkipped` 走幂等 no-op 返回 200 且**不发 `knowledge/changed`**；客户端 `active.retryingSkipped` 永久保持 `true`，界面提示「已取消补跑」的同时却一直保留「取消补跑」且 `maintenanceLocked` 永久禁用全部维护操作。`KnowledgeBaseView.spec.tsx:1007–1019` 因测试手动推进 `knowledgeChangeSignal` 掩盖了此缺口。
  - **修法：** 在 `KnowledgeBaseView.tsx:764` 后补 `void loadBases();`，并在 `KnowledgeBaseView.spec.tsx` 补「无 `knowledgeChangeSignal` 推送的 no-op 取消后自动刷新解锁」回归。

- **`G4-I3`：`rebuildIndex` 与常规 `prepareFile` 中途源目录不可读缺 `isSourceDirReadable` 守卫，慢速 VLM 重建断盘会覆盖健康主库**
  - **位置：** `dsh-plugin-huaanwork/src/huaanwork-host/knowledge/sync-engine.ts:1857–1909, 1949`（`rebuildIndex`）与 `:939–985, 1312–1349`（`prepareFile` / `reconcileInner`）
  - **原因与影响：** `a485304040` 的 `I-2` 仅守住了 `retrySkipped` / `runRetryBatch`，但 M2-2 在 `rebuildIndex` 与 `prepareFile` 同样引入了耗时可达数分钟的串行 VLM 转写。若 `walkSourceDirectory` 之后发生断盘/卸载/失权：`rebuildIndex` 对后续文件收到 `read-error` 后落 `record-error` 写入空切片 `errorInput`（`chunks: []`）到暂存库并走 `commitRebuild`（`:1949`），**永久覆盖健康主库**；`prepareFile` 同样会用粘滞 `error` 行覆盖剩余文件的已索引/`partial` 切片，违反规格 §6.4 与 §10。
  - **修法：** `rebuildIndex` 遇 `read-error`（或 `extractFile` 抛错）时复检 `isSourceDirReadable`，不可读则置 `sourceUnavailable`、关 Watcher 并抛 `source-unavailable` 触发 `abortRebuild` 回滚旧库；`prepareFile` 遇 `read-error` 且源不可读时返回 `{ kind: 'source-unavailable' }`，由 `reconcileInner` 调 `markRuntimeSourceUnavailable` 早退保切片；在 `knowledge-sync-engine.spec.ts` 补两条回归测试。

- **`G4-I4`：`notifySettingsChanged` 回归测试实质空洞，且 `settings.set → notifySettingsChanged()` 与路由层 `409 source-unavailable` / `knowledge-base-busy` 缺测**
  - **位置：** `dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-routes.spec.ts:1337–1359, 1541–1570`、`src/huaanwork-host/routes.ts:751–758`、`src/huaanwork-host/knowledge/host.ts:655–665`
  - **原因与影响：** `knowledge-routes.spec.ts:1541–1570` 调用 `notifySettingsChanged()` 后只断言 `await harness.host.list()`，而 `host.list()`（`host.ts:655–665`）本身无条件执行 `refreshStats()`——即便删掉 `notifySettingsChanged()` 函数体该测试仍 100% 通过。同时全仓缺乏经 `PUT /huaanwork/settings` 触发 `notifySettingsChanged()` 的集成测试（及无关字段负例），以及 `knowledge.retrySkipped` 路由层 `409 source-unavailable` / `knowledge-base-busy` 断言。
  - **修法：** 改写 `:1541–1570` 直接断言 `host.get(kbId)` 缓存与 `host.onChanged` 推送帧（不调 `host.list()`）；补 `settings.set` 集成测试与 `knowledge.retrySkipped` 路由层 `409 source-unavailable` / `knowledge-base-busy` 测试。

- **`G4-I5`：多页累计嵌图字节上限（`pdf-text.ts:631`）在现有测试缝下不可达且未真正测试**
  - **位置：** `dsh-plugin-huaanwork/src/huaanwork-host/knowledge/extractors/pdf-text.ts:472–474, 628–635` 与 `tests/huaanwork-host/knowledge-extractors.spec.ts:916–929`
  - **原因与影响：** `knowledge-extractors.spec.ts:922` 传入 `maxVisionEmbeddedBytes: 16`，但 `pickEmbeddedImageCandidate`（`pdf-text.ts:474`）对所有 `pixels * 4 >= 1_000_000`（`MIN_EMBEDDED_IMAGE_PIXELS = 250_000`）先判定 `pixels * 4 > maxEmbeddedBytes` 直接返回 `undefined`，导致 `:631` 多页累计 PNG 字节上限判断从未执行；生产路径累计预算耗尽后，后续页仍会先解码再 zlib 编码 PNG 随后丢弃。
  - **修法：** `:474` 单图 raw 预检固定以 `MAX_VISION_WORK_EMBEDDED_BYTES` 为界，`:628` 增加 `&& embeddedBytes < maxEmbeddedBytes` 早退；更新 `knowledge-extractors.spec.ts:916–929` 以 1 页实际 PNG 字节数作 `maxVisionEmbeddedBytes`，断言第 1 页命中 `embeddedImage`、第 2 页超累计上限回退离屏且带 `pdfBytes`（并保留 16 B 全回退断言）。

- **`G4-I6`：工作区 3 份未提交文档存在失效路径与前后矛盾状态，合并前需收口提交**
  - **位置：** `AGENTS.md:75`、`docs/superpowers/plans/2026-12-04-knowledge-base-m2-2-code-review.md:347`、`docs/superpowers/plans/2026-11-30-knowledge-base-m2-2-vision-transcription-offscreen.md:743, 748, 791, 797, 809`（对比 `:732–739`）
  - **原因与影响：** `AGENTS.md:75` 列出不存在的 `dsh-plugin-huaanwork/src/huaanwork-host/knowledge/settings.ts`（实际位于 `dsh-plugin-huaanwork/src/huaanwork-host/settings.ts`）；本评审文档 `:347` 保留 `工作区待提交。`，与 `§八`（`:353` 注明已提交 `HEAD a485304040`）冲突；实施计划 `:743, 748, 791, 797, 809` 仍写 `PACKAGED-PENDING` 与 `未执行 git commit`，与 `:732–739` 的 `2026-12-05` macOS 实测矩阵矛盾。
  - **修法：** 修正上述三处文档路径与状态表述，随代码修复一并提交保持工作区干净。

#### Minor（建议顺手打磨或登记延后，采用 `G4-M*` 编号，不阻断合并）

- **`G4-M1`**：`dsh-plugin-huaanwork/src/huaanwork-host/knowledge/sync-engine.ts:1914–1915` — `rebuildIndex` 中误粘 `runRetryBatch` 的 `D1-M3` 注释（`rebuildIndex` 不会停止剩余项），且 `const transcribed` 缩进错位为 6 空格。
- **`G4-M2`**：`dsh-plugin-huaanwork/src/electron-runtime.ts:1255–1301` — `cancelKnowledgeVisionTasks` 先同步 `window.destroy()`，随后 `finally` 再调 `disposeGuards?.()`；将 `disposeGuards?.()` 移入 `release()` 于 `window.destroy()` 前调用更稳妥（对齐 `releaseArtifactWindow`）。
- **`G4-M3`**：`dsh-plugin-huaanwork/src/electron-runtime.ts:1154–1161` — `nativeImage` 路径缺少 `output.isEmpty()` / `encoded.byteLength === 0` 防护。
- **`G4-M4`**：`dsh-plugin-huaanwork/src/knowledge-offscreen-renderer.ts:206, 247` — `:247` `finally` 中 `await loadingTask.destroy()` 未 `.catch(() => {})`（teardown 抛错会掩盖原始渲染错）；`:206` 注释写 `Worker isolation`，实际运行在离屏渲染进程（30 s 超时 + 每批销毁）。
- **`G4-M5`**：`dsh-plugin-huaanwork/src/knowledge-offscreen.ts:155, 257, 319–327` — `requireBase64` 先对超长串跑正则再判 `maxLength`，`MAX_PDF_BASE64_LENGTH` 比 50 MiB 多容 1 字节；`:257` 注释称 `webRequest` 无注销 API（实际是有意保持共享 partition 永久 fail-closed）。
- **`G4-M6`**：`dsh-plugin-huaanwork/src/huaanwork-host/knowledge/http-fetch.ts:56–64, 120–158` — `maxResponseBytes` 未对 `NaN`/`Infinity` 归一；`normalizeTimeoutMs` 未夹紧 32-bit 定时器上限；已 abort 的 `callerSignal` 可早退；`:137` 可并入 `response.type === 'opaqueredirect'`；`describeError` 可展开 `error.cause`。
- **`G4-M7`**：`dsh-plugin-huaanwork/src/huaanwork-host/knowledge/extractors/pdf-text.ts:327–348` 与 `vision.ts:240–249` — `encodeDecodedImageToPng` 可交叉校验 `image.width/height === candidate.width/height`；`vision.ts:249` 的 `if (options.signal.aborted)` 提前到 `if (!result.ok)` 前可省去中止后的多余切片。
- **`G4-M8`**：`dsh-plugin-huaanwork/src/client-huaanwork/KnowledgeBaseView.tsx:1481, 1555` — 重建确认弹窗「确认重建」按钮仅判 `busy !== null` 未用 `maintenanceLocked`；新建库支持格式说明未更新覆盖 M2-1 / M2-2（可随 M2-3 同步）。
- **`G4-M9`**：小幅生命周期、清理与窄单测补充 — `sync-engine.ts:1547–1562` `haltRuntime` 同步中止 `retryControllers`；`host.ts:570–580` `notifySettingsChanged` 缺 `if (disposed) return` 且有监听者时触发双重 `refreshStats`；`storage-db.ts:1142–1146` `retryableSkippedSql(withHashGate)` 存在死分支；若干旧计数注释（`routes.ts:1837`、`route-contract.spec.ts:8`、`knowledge-routes.spec.ts:407/411`、`electron-runtime.spec.ts:282`）；以及窄单测补充（`knowledge-vision.spec.ts` 的 `image/png` / `textTruncated` / 穿插页、`api.spec.ts` 超时断言、`settings.spec.ts` `api_key` 编辑、`knowledgeLogic.spec.ts` `knowledge-vision-disabled`、`verify-knowledge-offscreen-probe.cjs:133–172` 透明像素与缩放到 `1,568` px 断言）。

### 9.4 评审结论（Assessment）

- **能否合并：修完可以（With fixes）。**
- **评审理由：** 分支主体架构、零出网离屏隔离、Electron 生命周期、PDF 视觉页合取与整页等价证明、串行转写流水线、D19 补跑谓词与 109 条路由契约整体质量很高（0 Critical），且 `a485304040` 对上一轮 `I-1`–`I-3` 的修复稳固无回归。修完新发现的 6 项 Important（`G4-I1`–`G4-I6`）、提交保持工作区干净并重跑完整 `env -u ELECTRON_RUN_AS_NODE corepack yarn check` 退出码 `0` 后，即达到无头合并质量基准；Windows 全量打包/真机矩阵与物理局域网 VLM 实测继续按规格 §12 作为发布门禁跟踪。

---

## 十、Gemini 4 复审的一手校准与修复收口（2026-12-05 `/receiving-code-review`）

> 本节由控制器对 `## 九` 逐条独立反证后追加；`§§1–9` 原文保留用于审计追踪。校准原则：他方结论一律先查源码/实跑复现，再定严重度与处方；不成立或过度声称的部分明确反驳，不静默照单全收。

### 10.1 复核方法

- **一手源码核对：** 对 6 项 Important 与 9 项 Minor 全部读取被指控位置的当前源码，并对照 merge-base `6a19aaa158` 判定「本分支引入」还是「既有机制」。
- **变异测试（坐实空洞指控）：** 把被测代码改成 no-op / 删除被测分支，再跑原测试；仍绿即证明测试空洞。修复后重跑同一变异，必须变红才认定回归有效。
- **实测探针：** 直接以 Node 加载 `mask-secrets.ts` + `@huaanwork/policy/network` 与修复后的 `knowledgeHttpFetch`，打印真实脱敏输出，不靠推断。

### 10.2 Important 逐项校准

| 编号 | 复核结论 | 校准要点 |
| :--- | :--- | :--- |
| `G4-I1` | **成立（实测复现凭据泄漏）** | 真正泄漏的两例是「无路径**带端口**」的 `network-blocked` 文案与「畸形端口」的 `invalid-url` 回显。评审所称「无路径无端口也泄漏」**不准确**：该例实际被脱敏，只是 URL 被 punycode 化。 |
| `G4-I2` | **成立** | `cancelRetrySkipped` 无控制器即幂等 no-op 且不发 `knowledge/changed`；客户端唯一刷新源是推送与显式 `loadBases()`，故漏收推送时 `retryingSkipped` 永久为真、`maintenanceLocked` 锁死全部维护操作。 |
| `G4-I3` | **成立，但定性需校准** | `read-error → errorInput` 在 merge-base 已存在（base `803/831/1747`），**不是 M2-2 引入的回归**；M2-2 把暴露窗口从秒级拉到分钟级。「永久覆盖」一词**站得住**：`errorInput` 保留 `size/mtimeMs`，而 `planReconcile` 门闩正是 `size+mtimeMs`，`sha256:''` 不触发重提，盘挂回来不会自愈，只能手动重建。 |
| `G4-I4` | **成立（变异坐实）** | `notifySettingsChanged` 改成直接 `return` 后原测试**仍 100% 通过**：`host.list()` 无条件 `refreshStats()`，断言与通知路径无关。 |
| `G4-I5` | **成立（变异坐实）** | 删掉累计字节上限判断整段后，名为「caps cumulative embedded bytes」的测试**仍通过**：`maxVisionEmbeddedBytes: 16` 在单图 raw 预检（`pixels*4 >= 1,000,000`）就被拒，累计分支从未执行。 |
| `G4-I6` | **成立** | `AGENTS.md` 的 `knowledge/settings.ts` 确实不存在（实为 `huaanwork-host/settings.ts`）；评审 `:347`「工作区待提交」与 §八 已提交 `HEAD` 冲突；计划文档多处 `PACKAGED-PENDING` / `未执行 git commit` 与 2026-12-05 实测矩阵矛盾。 |

### 10.3 Important 修复落点

- **`G4-I1`**：`http-fetch.ts` 门禁改传 `url.origin`（`isLanEndpoint` 只读 hostname，判定等价，同时剥掉内嵌凭据与查询串）；`invalid-url` 回显先经 `withoutUserInfo()` 剥 `//user:pass@` 再脱敏。`knowledge-http-fetch.spec.ts` 补 3 条回归（带端口无路径、畸形端口、无端口无路径）+ 1 条 origin 判定等价回归（RFC1918 / 回环 / IPv6 / `.local` 含凭据仍放行，公网仍拒绝）。
- **`G4-I2`**：`KnowledgeBaseView.tsx` `runRetrySkippedCancel` 成功后补 `void loadBases()`；`KnowledgeBaseView.spec.tsx` 补「**不推进** `knowledgeChangeSignal` 的 no-op 取消后自动刷新解锁」回归（断言 `knowledge.list` 调用次数增加、取消按钮消失、`同步文件` 解除禁用）。
- **`G4-I3`**：`rebuildIndex` 遇 `read-error` 复检 `isSourceDirReadable`，不可读则置 `sourceUnavailable` 并抛 `source-unavailable`，由既有 catch 走 `abortRebuild` 回滚旧库；`prepareFile` 的 `hashProbe` 与 `extracted` 两处失败分支同样复检，返回新增 `FileOutcome` `source-unavailable`，由 `reconcileInner` 调 `markRuntimeSourceUnavailable` 早退保切片。单文件权限失败仍按规格 §2.3 隔离（源目录可读时照落 error 行）。`knowledge-sync-engine.spec.ts` 补重建中途断盘回滚、普通同步中途断盘不落粘滞 error 行两条回归。
- **`G4-I4`**：改写 I-3 测试为「先等 `onChanged` 推送帧、再断言 `host.get()` 缓存」，**全程不调 `host.list()`**，并在每次切换前静默 400 ms（> 200 ms 合并窗口）后清空帧，确保帧只可能来自 `notifySettingsChanged`；补 `settings.set` 路由集成测试（视觉字段触发推送 + 无关字段 `max_concurrent_turns` 负例零推送）与 `knowledge.retrySkipped` 路由层 `409 knowledge-base-busy` / `409 source-unavailable` 两例。
- **`G4-I5`**：单图 raw 预检收敛为只判 `MAX_VISION_WORK_EMBEDDED_BYTES`（解码分配预算），累计编码预算交由调用点判定，并补 `embeddedBytes < maxEmbeddedBytes` 耗尽早退；`pickEmbeddedImageCandidate` / `tryExtractEmbeddedImage` 去掉不再使用的 `maxEmbeddedBytes` 形参。**生产零行为变化**：`maxVisionEmbeddedBytes` 是测试缝，生产恒为 32 MiB，两式等价。测试改为自校准缝值（第 1 页实际 PNG 字节与 +1），分别覆盖累计和分支与早退分支，并保留 16 B 全回退断言。
- **`G4-I6`**：修正 `AGENTS.md` 路径（并按本波次实际改动补 `storage-db.ts`/`host.ts`/`routes.ts`）；评审 `:347` 改为已提交 `787baf9047` / `a485304040`；计划文档 `:725` 补 macOS 实测 `PASS` 注记，并对 2026-12-04 各历史小节加**历史快照声明**前向指针（不逐句改写历史记录）。

### 10.4 变异测试凭据（修复后回归非空洞）

| 变异 | 修复前 | 修复后 |
| :--- | :--- | :--- |
| `notifySettingsChanged`  body 改 `return` | 原测试 **PASS**（空洞） | 改写后测试 **FAIL** |
| 删除 `pdf-text.ts` 累计字节上限判断 | 原测试 **PASS**（空洞） | 改写后测试 **FAIL**（`visionPages[1].embeddedImage` 非空） |
| 删除 `sync-engine.ts` 三处 `read-error` 源可读性守卫 | — | 两条新回归 **FAIL**（重建 resolve 而非 reject；同步相位停在 `watching`） |
| 删除 `runRetrySkippedCancel` 的 `void loadBases()` | — | 新回归 **FAIL**（`expected 1 to be greater than 1`） |
| 删除 `routes.ts` 的 `getKnowledgeHost()?.notifySettingsChanged()` | — | `settings.set` 集成测试 **FAIL**（等不到推送帧） |

### 10.5 Minor 处置

**已修复：**

- `G4-M1`：`rebuildIndex` 误粘的 `D1-M3` 注释改为如实描述（重建不停剩余项，后续文件按每轮实时 `ctx` 走纯提取），并修正 `const transcribed` 的 6 空格错位缩进。
- `G4-M2`：`disposeGuards?.()` 移入 `release()` 且在 `window.destroy()` **之前**调用，对齐 `releaseArtifactWindow` 先撤监听再销毁的既有先例；取消路径直接调 `release()` 时不再对已销毁 WebContents 解绑。**位置标注校准**：评审所指 `1255–1301` 实为 `withKnowledgeOffscreenPage`，`cancelKnowledgeVisionTasks` 在 `1404–1408`。
- `G4-M3`：原生路径补 `output.isEmpty() || encoded.byteLength === 0` fail-closed。**校准**：在 header 预检 + `!image.isEmpty()` 之下实际不可达，但原生路径不经 `parseKnowledgeScaledImage`/`requireImageBase64`，故按外部 API 边界补防护，避免带着非零宽高把空图交给模型。
- `G4-M4`：`await loadingTask.destroy().catch(() => {})`，teardown 失败不再掩盖原始渲染错；`Worker isolation` 注释改为「每批离屏进程隔离（30 s 超时 + 窗口销毁）」——pdfjs 在本页以 **fake worker 主线程**运行，不存在 Worker 隔离。
- `G4-M5`：`requireBase64` 先判长度再跑正则；补 padding 感知的精确字节判定，闭合「字符数恰好等于上界且无 padding 时多解出 1 字节」；`webRequest` 注释由「没有注销 API」改为如实的「单监听替换语义，**有意**不撤下全取消守卫以保持共享 partition 永久 fail-closed」。`knowledge-offscreen.spec.ts` 补精确 50 MiB 边界双向断言。
- `G4-M6`（**部分**）：只修 `maxResponseBytes` 的 NaN/Infinity 归一（`readCappedBytes` 对二者永不截断），与同文件 `normalizeTimeoutMs` 同口径，并补回归。
- `G4-M7`（**一半**）：`encodeDecodedImageToPng` 增加解码尺寸与操作符声明尺寸的交叉校验，不一致即回退离屏（降采样/部分码流会使整页等价证明失效）。
- `G4-M8`：重建确认弹窗「确认重建」按钮改判 `maintenanceLocked`；新建库支持格式文案补 `.doc/.xls/.ppt` 与「扫描件 PDF 需配置视觉模型才能转写」。
- `G4-M9`（**部分**）：`notifySettingsChanged` 补 `if (disposed) return`；删除 `retryableSkippedSql(withHashGate)` 的死参数与死分支（两处调用恒传 `true`）；修正失效计数注释 `routes.ts` 16→17、`route-contract.spec.ts` 108→109，以及 `electron-runtime.spec.ts` 的「每次新建 Session」改为「复用共享非持久 partition，每批新建 BrowserWindow+WebContents」。

**反驳（不修，附技术理由）：**

- **`G4-M9` `haltRuntime` 应同步 abort `retryControllers`：冗余。** `rotateRuntimeVision` 已 abort 在途视觉信号（HTTP 立即中止），`runtime.epoch += 1` 使批次在下一检查点退出，dispose 路径另有全量 abort + clear。再加一次 abort 不改变任何可观测行为。
- **`G4-M9` `knowledge-routes.spec.ts:407/411` 的「16 条路由」是失效计数：不成立。** 该键集测试实际覆盖 16 个方法，第 17 个 `knowledge.retrySkipped` 另有专属契约测试块。计数与其断言范围一致，不改。
- **`G4-M6` 把 `response.type === 'opaqueredirect'` 并入 3xx 分支：Node 侧死代码。** 实测本机 Node undici 在 `redirect:'manual'` 下返回 `status=302`、`type='basic'`（`opaqueredirect` 是浏览器 fetch 语义）。现有 `status >= 300 && status < 400` 判定已完整覆盖，不加不可达分支。

**登记延后（不阻断合并）：**

- `G4-M6` 余项：32-bit 定时器夹紧与 pre-aborted 早退**生产不可达**（`host.ts:351` 构造转写器不传 `requestTimeoutMs`，恒为 `DEFAULT_VISION_REQUEST_TIMEOUT_MS = 60_000`）；`describeError` 展开 `error.cause` 属诊断增强。
- `G4-M7` 余项：`vision.ts` 把 `signal.aborted` 检查提到 `!result.ok` 之前会改变「`network-blocked` 且已中止」的归类（由失败改判中止），属行为变更而非纯优化，需单独裁定与回归（裁定项见 §10.8 R-5）。
- `G4-M9` 余项：`notifySettingsChanged` 有监听者时的双重 `refreshStats`（`flushChanged` 再算一次）——代价是每库两条 COUNT，改动会引入 `host.get()` 缓存延迟，得不偿失；其余窄单测补充（`knowledge-vision` 的 `image/png` / `textTruncated` / 穿插页、`api.spec` 超时断言、`settings.spec` `api_key` 编辑、`knowledgeLogic` 的 `knowledge-vision-disabled`、探针透明像素与 1,568 px 断言）。
- **`G4-I1` 残留（共享 helper，爆炸半径超出 M2-2；裁定项见 §10.8 R-4）：** `maskSecrets` 的 `WEB_URL` 会把尾随中文吞进 URL——默认端口端点被 punycode 化（`api.openai.com).xn--3dsv24j`）、带路径端点被百分号编码。修它需改 `mask-secrets.ts` 的 URL 字符类（排除 CJK），影响全产品日志/事件脱敏，留给安全加固波次单独裁定。本轮已把 `http-fetch.ts` 注释改为如实描述该残留，不声称已消除。
- **范围外同类观察：** `session-models.ts:63` 同样把原始 `endpoint.base_url` 传给 `workNetworkGateError`，属 M2-2 未改动的既有路径，登记给同一加固波次。

### 10.6 附带发现（测试基础设施）

`pdfjs.getDocument({ data })` 会 **detach 入参底层 ArrayBuffer**：同一 `Buffer` 连续传两次 `extractFromBuffer`，第二次必然拿不到 `visionWork`。改写累计预算测试时首次即踩到该假失败，已改为每次调用传 `Buffer.from(buffer)` 独立副本。生产路径不受影响（`pdf-text.ts:546` 已保留 `originalPdfBytes` 防御性拷贝）。

### 10.7 门禁与合并判决

- **定向面：** `knowledge-http-fetch`、`knowledge-extractors`、`knowledge-sync-engine`、`knowledge-routes`、`route-contract`、`KnowledgeBaseView`、`knowledge-offscreen`、`electron-runtime`、`knowledge-vision` 共 9 文件 **473/473 通过**；`dsh-plugin-huaanwork typecheck` 退出码 **0**。
- **完整根门禁（权威凭据，覆盖代码修复 + §十全文含 §10.8 裁定项 + `AGENTS.md` 债务行的最终树）：** `env -u ELECTRON_RUN_AS_NODE corepack yarn check`，`2026-12-05 06:12:10–06:15:39 UTC`，**退出码 0**；`git diff --check` 与 `git diff --check 6a19aaa158` 均 `OK`；Desktop **358 文件通过 / 4 跳过（362）**、**5682 测试通过 / 15 跳过（5697）**；`dsh-community-market` 13 文件 / 303 测试；`market-server` 14 文件 / 244 测试；`update-server` 5 文件 / 88 测试；`agent-catalog-server` 7 文件 / 112 测试；`verify:bundled` 155 文件 / 10 bundled；`verify:licenses` 705 包（10 bundled，2 个 LGPL notice）；`verify:operations` 7 操作 / 18 故障契约。凭据落盘 `.sdd/m2-2-g4/gate-rulings-final.log`（本地不入库，已加 `.git/info/exclude`）。
- **中间轮次（同样退出码 0，仅作过程留痕）：** `05:41:22–05:44:51`（`gate-final.log`，代码修复 + §十正文）、`05:45:52–05:49:20`（`gate-docs-final.log`，加 `AGENTS.md` 债务行）、`05:50:15–05:52:26`（`gate-authoritative.log`，`routes.ts` 通知调用变异复验后按字节还原——还原后该文件工作区 diff 仅剩 16→17 注释一行）、`06:08:19–06:11:52`（`gate-rulings.log`，加 §10.8 R-4/R-5）。最后一轮之后又纠正了 R-4 中「带路径端点被百分号编码」的过度声称（origin 已剥路径，该形态只存在于修复前），并同步 `http-fetch.ts` 注释与 `AGENTS.md` 措辞，故以 `06:12:10` 那轮为最终权威凭据。
- **文档收尾自检：** 本 receipt 文字自身在权威门禁之后写入（自指不可避免），故另跑文档敏感的 `check:whitespace` 与 `check:layout` 确认最终文档树通过：`check:whitespace` 退出码 **0**、`check:layout` 退出码 **0**（含 `verify-readme-versions` 4 处版本串一致）；凭据 `.sdd/m2-2-g4/doc-checks-final.log`。
- **判决：** 6 项 Important 全部按校准后结论闭合，Minor 按上文「已修复 / 反驳 / 延后」三档处置。**无头层面达到合并质量基准**；Windows 全量打包/真机矩阵与物理局域网 VLM 实测仍按规格 §12 作为发布门禁 `PENDING` / `BLOCKED`，本节不宣称其通过。**Owner 2026-12-05 已亲裁 R-4 选 A、R-5 选 A（均登记延后，不阻断本轮合并，详见 §10.9）。**

### 10.8 需 owner 裁定项（本轮新增，编号续 §五 R-1–R-3）

> 两项均已在 §10.5 登记延后，此处按 §五 体例补齐选项 / 推荐 / 理由，交 owner 拍板。**两项都不阻断本轮无头合并**：`G4-I1` 的凭据泄漏本体已修复并有回归，残留只是文案污染；`G4-M7` 余项是窄竞态下的归类口径。

#### R-4（对应 `G4-I1` 残留）：`maskSecrets` 的 `WEB_URL` 吞尾随中文——用户可见文案污染

- **已核实事实（一手实跑，非推断）：**
  - `WEB_URL = /https?:\/\/[^\s<>"']+/giu` 会把 URL 后紧跟的中文一并吞进匹配（直到下一个 ASCII 空格），`maskUrl` 的尾随剥离只认 ASCII `[),.;]`，剥不掉 `）。请在`。
  - 传 `url.origin` 后实测输出：**凡默认端口端点**（无论原 URL 是否带路径，origin 已剥掉路径）→ `当前端点为公网地址（https://api.openai.com).xn--3dsv24j/ 设置 → 权限 …`（主机名被 punycode 化、句子被截断）；**带非默认端口**端点 → `new URL` 因非法端口抛错、`catch` 原样返回，文案完整。「`）。请在` 被百分号编码进路径」是**修复前**传原始 `opts.url` 时的形态，修复后不再出现（origin 无路径）。
  - **用户可见面已确认：** `vision.ts` 把该文案作为 `failure.message` → `warning` → `sync-engine.ts:887` 拼进告警 `detail` 与 `summary`（`视觉转写失败（${detail}）: ${relPath}`）→ `KnowledgeBaseView.tsx:1455` 直接渲染 `row.record.summary`。故事件页会显示被污染的端点，**不是仅落日志**。文档状态标签走固定 `DOC_STATUS_REASON_LABELS`（`vision-network-blocked` → 「视觉转写请求被网络策略拦截（需允许访问该端点）」），该面不受影响。
  - **可达性高：** `allow_network` 缺省 `false`，用户填公网 VLM 端点即触发，属默认配置下的常见误配路径。
  - **同类范围外实例：** `session-models.ts:63` 同样把原始 `endpoint.base_url` 传给 `workNetworkGateError`（M2-2 未改动该文件）。
- **选项 A（推荐）：** 本轮不动共享 helper，登记为 owner 残余并**单独开一个安全加固/脱敏任务**修 `mask-secrets.ts` 的 URL 字符类（排除 CJK 区段：`\u3000-\u303f` 标点、`\u4e00-\u9fff` 汉字、`\uff00-\uffef` 全角），同批覆盖 `session-models.ts` 同类实例，并补全产品脱敏回归（含「URL 后紧跟中文标点/汉字」「IRI 百分号编码」「既有 `）。` 尾随剥离」三组）。`http-fetch.ts` 注释已如实描述该残留，不声称已消除。
- **选项 B：** 本轮即在知识库路径绕开共享 helper——`network-blocked` 分支改用 `url.host`（**无 scheme**，`WEB_URL` 根本不匹配，与本文件 `timeout` / `http-error` / `redirect-blocked` 三个分支既有口径一致），自行拼用户指引文案。零共享 helper 改动、立即消除用户可见污染。
- **选项 C：** 接受现状为永久残余，仅保留注释与债务表登记。
- **推荐意见：选 A。** 若 owner 认为「默认配置下用户可见坏文案」不可跨里程碑留存，则升级选 B 作为本轮临时止血，A 仍另开任务收口。
- **理由：** ① 选 B 会把联网门禁的**用户指引文案复制成第二份真相**（`@huaanwork/policy/network` 是 sidecar 与 bundle 共用的单点），策略文案日后改动必然漂移，且只治知识库一处、`session-models.ts` 与全产品日志/事件仍坏；② 选 A 修的是单点根因，一次覆盖所有调用面，符合「修触发源而非放宽/绕过」的既有口径；③ 但 `mask-secrets.ts` 是**全产品脱敏单点**，改 URL 字符类会影响每一条日志/事件/告警的脱敏结果，爆炸半径明确超出 M2-2，按仓库惯例应单独成任务并跑全量门禁 + 脱敏回归，不宜夹带在视觉转写分支里；④ 选 C 不推荐——已确认用户可见且默认路径可达，与「文档诚实 + 不拿未跑证据豁免已核实缺陷」的口径相悖；⑤ 无论选哪项，**凭据泄漏本体已闭合**（`url.origin` + `withoutUserInfo`，4 条回归 + 变异验证），R-4 只决定文案污染的收口时机与落点。

#### R-5（对应 `G4-M7` 余项）：`vision.ts` 是否把 `signal.aborted` 检查提到 `!result.ok` 之前

- **已核实事实：** 当前顺序为「先按 `result.reason` 归类失败 → 再查 `options.signal.aborted`」。提前后，**「请求已失败且调用方恰好已中止」**的窄竞态会由 `vision-network-blocked` / `vision-failed` 改判为抛 `abortError()`。
- **选项 A（推荐）：** 维持现状，登记延后。
- **选项 B：** 本轮提前该检查，并补「失败响应 + 已中止信号」竞态回归，明确取消优先于失败归类。
- **推荐意见：选 A。**
- **理由：** ① **可观测收益很窄**：`runRetryBatch` 在 `transcribeVisionWork` 之后、写库之前已有 `if (visionSignal.aborted) { aborted = true; break }`（`sync-engine.ts:2263`），取消时**不会**落失败行；`transcribeVisionWork` 的 catch 也已 `if (signal?.aborted === true …) return undefined`。故「取消却留下假失败行」这一实际损害在补跑路径已被挡住；② 既有测试 `knowledge-vision.spec.ts:812`「an aborted input signal rejects in-flight work without a failure result」与 6+ 处 `vision-network-blocked` 归类断言构成现行口径，提前检查属**行为变更而非纯优化**，需专门竞态回归才能安全落地；③ 普通同步 `prepareFile` 转写后只查 `epoch` / `isRuntimeLive`、**未查** `visionAbort.signal.aborted`，若真要收口「取消优先」，该处缺口比 `vision.ts` 的检查顺序更值得先裁定——建议把两者合并成同一个「视觉取消归类口径」任务，而不是只挪一行；④ 该项无用户可达损害证据，不满足本轮必修门槛。

### 10.9 Owner 裁定结果（2026-12-05）

- **R-4 裁定：选 A（Owner 2026-12-05 亲裁）** — 本轮不动共享 `mask-secrets.ts`，另开独立安全脱敏任务根治 `WEB_URL` 尾随中文吞并并同批核查 `session-models.ts:63`；同时记录 Gemini 4 复核提醒：切分边界优先按全角/CJK 标点界符（如 `（）`。，；：「」【】《》、！？`\u3000`）截断，避免粗暴排除全部汉字导致合法中文路径后的 `?token=` 脱离 `maskUrl` 脱敏。
- **R-5 裁定：选 A（Owner 2026-12-05 亲裁）** — 维持 `vision.ts:249` 现状并延后；同时记录 Gemini 4 复核校准：`enqueue()`（`vision.ts:339–341`）在信号中止时已同步以 `AbortError` 结束调用方 Promise（无调用方可见归类差异），且 `sync-engine.ts` 全部 3 处 `rotateRuntimeVision`（`:1566`/`:1612`/`:1680`）均与 `runtime.epoch += 1` 同步绑定（`prepareFile:993` 当前无活跃漏口）。

## 十一、合并前收尾（2026-12-05，HEAD 锚定门禁与 owner 合并裁定）

### 11.1 HEAD 锚定的完整根门禁凭据

- **为什么重跑：** §10.7 的权威凭据（`06:12:10–06:15:39 UTC`，Desktop `5682/5697`）之后分支又落了 `7885ea9e03`（`tests/electron-runtime.spec.ts` +32 行离屏 fail-closed 守卫测试、`AGENTS.md` 1 行措辞）。按「修复后源码变化不得沿用旧绿」口径，旧凭据不覆盖 HEAD，合并前必须重跑。
- **命令与环境：** `corepack yarn check`；`ELECTRON_RUN_AS_NODE` 实测为 unset（等价于 `env -u ELECTRON_RUN_AS_NODE`）；未与任何其它含 `verify:aa` 的命令并发。
- **时间线与退出码：** `2026-12-05 07:02:34–07:06:06 UTC`，**`GATE_EXIT=0`**（显式记录 `$?`，未用管道吞码）。
- **计数（逐腿取自落盘日志，非转录旧稿）：** Desktop **358 文件通过 / 4 跳过（362）**、**5685 测试通过 / 15 跳过（5700）**——较 §10.7 恰 **+3**，与 HEAD 新增守卫测试数一致；`dsh-community-market` 13 文件 / 303 测试；`market-server` 14 文件 / 244 测试；`update-server` 5 文件 / 88 测试；`agent-catalog-server` 7 文件 / 112 测试；15 个 `node --test` 套件全部 `# fail 0`。
- **范围核实（控制器一手，不止看退出码）：** `tsdown` ×2 + `vite` 生产构建 ×2 + 6 个 `tsc` 项目均执行；`verify-bilingual-docs` 51 记录 / 102 文档、`verify-market-dependency-direction` 552 源文件、`sync-vendored-runtime` huaanwork 341 包 @ `1600d8a1e1`、`verify-layout` @ `1600d8a1e1`、`verify-readme-versions` 4 处版本串、`verify-fabric-docs` 20 文件 / 10 双语对、`verify-market-docs` 12 文件 / 6 双语对 / 4 schema、`verify-runtime-closure` **316 首方节点闭合**、`verify-bundled-runtime` **155 文件 / 10 bundled**、`verify-profile-boot` **两次通过**（`verify:profile` 与 `verify:aa`）、`verify-licenses` **705 包（10 bundled，2 个 LGPL notice）**、`verify-operation-reliability` **7 操作 / 18 故障契约**：全部在日志中可见并通过。
- **空白/冲突标记：** `git diff --check` 与 `git diff --check 6a19aaa158` 均退出码 **0**。
- **门禁后工作树：** `git status --short` 为空——build 的图标生成与 `verify:aa` 的制品准备均未污染跟踪文件，无需额外提交或分诊。
- **凭据落盘：** `.sdd/m2-2-merge/gate-head-7885ea9e03.log`（本地不入库，`/.sdd/` 已在 `.git/info/exclude`）。

### 11.2 Owner 合并裁定（2026-12-05 亲裁，编号续 §10.8 R-4/R-5）

- **R-6 PR 范围：裁定「基座 4 个未推送提交一起进 M2-2 PR」。** 已核实事实：本地 `master`（`6a19aaa158`）领先 `origin/master`（`cedc7245da`，PR #37 合并点）**4 个未推送提交**——`27682a95a6`（dshmarket 刷新到 1.85.2 + AA 制品 main `2211bc1`，含 1.1 MB tgz、补丁与 lockfile）、`a875fdccc4` / `331f8b09bc` / `6a19aaa158`（M2-2 计划评审三轮 docs）；且 `git merge-base master HEAD` = `6a19aaa158`，即这 4 个提交正是本分支基座。GitHub 侧 `master` **未设分支保护**、无强制 required checks，`delete_branch_on_merge=false`。裁定**不**直推 master、**不**拆第二个 PR，全部随本 PR 走 PR CI，以换取门禁覆盖完整；**代价如实登记：** 发布依赖刷新与知识库功能同处一个 PR，范围不纯。
- **R-7 真机证据缺口：裁定「照 M1-3 / M2-1 先例带 PENDING 合并」。** §八的 macOS 打包 / 包冒烟 / 尺寸 delta / Electron 44 探针 / GUI E2E / 公网 VLM 证据全部锚定 `a485304040`，**未在 HEAD `7885ea9e03` 复跑**；Windows 全量打包 / UI / 尺寸 delta / 端点 / 发布门禁仍 `BLOCKED` / `PENDING`；规格 §11.2 第 2 项物理局域网 VLM 端点仍 `PARTIAL`（命中的是本机双栈抓包 mock）。裁定：无头门禁全绿即达**合并**质量基准，上述项作为**发布门禁**继续跟踪，本节与 PR 描述均不宣称其通过。
- **R-8 收尾流程 skill：裁定「先跑流程、事后沉淀」。** 本次按现有口径执行「查未提交改动 → 推送建 PR → 盯 PR CI → 合并 master → 盯 master CI → 分支清理与远端本地对齐」，完成后再以本次真实执行（含 R-6 这类基座拓扑坑）为素材写项目级 skill，不在合并前插入未经验证的流程文档。

### 11.3 文档收尾自检

本节全文在 §11.1 门禁之后写入（自指不可避免），沿用 §10.7 方法学另跑文档敏感腿确认最终文档树：`corepack yarn check:whitespace` **退出码 0**、`corepack yarn check:layout` **退出码 0**（含 `verify-readme-versions` 4 处版本串一致、`verify-bilingual-docs` 51 记录 / 102 文档、`sync-vendored-runtime` huaanwork 341 包、`verify-layout` @ `1600d8a1e1`），`git diff --check` **退出码 0**；时间线 `2026-12-05 07:12:48 UTC` 收尾，凭据 `.sdd/m2-2-merge/doc-checks-final.log`。本行退出码为回填（回填只改数字字符，不改空白与布局约束），回填后已复跑同两腿确认仍为 `0`。
