# Knowledge Base M2-2: Conditional Vision Transcription & Zero-Network `knowledgeNative` Offscreen Rendering Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在 M2-1 之上交付条件多模态视觉转写与零出网离屏渲染管线：`supports_vision` / `knowledge_vision_model_id` 配置与解析、共享 `knowledgeHttpFetch`、Electron 主进程 `knowledgeNative`（`scaleImageForVision` 与 `renderPdfPages`，零 `sharp`、Worker 不碰 `nativeImage`、独立非持久 partition 无条件零出网、`adoptHostShell()` 与 `prepareToQuit()` 销毁窗口和缓存）、`MAX_VISION_PDF_PAGES = 50` 常量上限、`extract_config_hash` 漂移检测，以及 `knowledge.retrySkipped`（路由 `108 → 109`）与维护页「补全此前跳过或截断的扫描件（N 份）」闭环。

**Architecture:** 视觉转写拆为两条物理隔离的通道：（1）Worker 线程只做源目录只读与纯 JS PDF/图片初筛（读取 `< 30` 非空白字符且含图像/绘图操作符的页，优先尝试从 PDF 抽取整页嵌图字节），绝不调用 `nativeImage`、`sharp` 或发起网络；（2）Electron 主进程提供窄能力 `knowledgeNative`，以 `nativeImage` 缩放标准位图、以无 preload / `offscreen: true` / 独立非持久 partition / `webRequest.onBeforeRequest` 全取消的离屏窗口按 1–3 页（≤ 30 s）渲染复杂扫描 PDF 页并缩放到长边 ≤ 1,568 px。Host 侧通过全局并发 `1` 的串行队列协调转写并通过唯一 HTTP 出口 `knowledgeHttpFetch`（`http:`/`https:`、`redirect: 'manual'`、超时、`readCappedBytes`、`allow_network` + `isLanEndpoint`、`maskSecrets()`）调用 OpenAI 兼容 `/chat/completions`。

**Tech Stack:** TypeScript、Node.js `22.19+ / 24+`、Electron 44（`BrowserWindow` `offscreen: true`、`nativeImage`、`session` `webRequest`）、`pdfjs-dist`（内存 `WorkerMessageHandler` + `getOperatorList`）、`@huaanwork/policy/network` & `@huaanwork/policy/http-cap`、Vitest、React 18、tsdown。

**Spec:** [`docs/superpowers/specs/2026-11-24-knowledge-base-design.md`](../specs/2026-11-24-knowledge-base-design.md)（v2.5 §0、§2.3、§6.2–§6.3、§7.1、§9.3–§9.4、§10、§11）
**Prerequisite:** M2-1（[`2026-11-30-knowledge-base-m2-1-legacy-office-extractors.md`](./2026-11-30-knowledge-base-m2-1-legacy-office-extractors.md)）已完成并通过 `corepack yarn check`。

**Plan Series:**
- **M1-1–M1-3 & M2-0**：参见 M2-1 文档头互链
- **M2-1**：[`2026-11-30-knowledge-base-m2-1-legacy-office-extractors.md`](./2026-11-30-knowledge-base-m2-1-legacy-office-extractors.md)
- **M2-2（本计划）**：条件视觉转写与 `knowledgeNative` 零出网离屏渲染
- **M2-3**：[`2026-11-30-knowledge-base-m2-3-embedding-hybrid-search-settings.md`](./2026-11-30-knowledge-base-m2-3-embedding-hybrid-search-settings.md)

---

## Global Constraints

- 全部改动收敛在 `dsh-plugin-huaanwork/`，不修改 `packages/huaanwork-policy/`，严禁修改 `deepseek-harness/` 子模块。
- **零 `sharp` / 零 Worker `nativeImage` 红线**：知识库运行时（`src/huaanwork-host/knowledge/`、`src/electron-runtime.ts`、`src/knowledge-offscreen*.ts`）绝不 `import 'sharp'`，也绝不在 `worker_threads` 内导入 Electron 或 `nativeImage`。
- **离屏窗口零出网绝对不可豁免**：即使 `settings.allow_network === true`，视觉离屏 partition 的 `webRequest.onBeforeRequest` 仍必须**不带 `urls` filter** 注册（无条件 `callback({ cancel: true })` 拒绝该 partition 全部请求，严禁按 scheme 白名单注册），并禁用导航、重定向、弹窗、权限请求、plugins 与业务 `preload`。
- **复用既有常量与唯一指纹函数**：`MAX_VISION_PDF_PAGES = 50` 已存在于 `dsh-plugin-huaanwork/src/huaanwork-host/knowledge/types.ts:20`（绝不新建重复常量，绝不在设置页或路由增加页数输入框，仅在内部测试缝允许注入更小正整数）；配置指纹必须复用/委托 `dsh-plugin-huaanwork/src/huaanwork-host/knowledge/extractors/extract-config.ts:33-40` 的 `computeExtractConfigHash(opts)`，绝不另起平行哈希。
- **常规同步不悄悄重跑未改文件（显式保留既有例外）**：`extract_config_hash` 变化后，常规对账（`startup` / `debounce` / `periodic` / `manual` / `resume`）对 `size` + `mtimeMs` 未变文件保持短路，仅统计 `retryableSkippedDocs` 提示用户经 `knowledge.retrySkipped` 补跑；**显式保留** `sync-engine.ts` 既有两处例外，严禁在改写对账时误删：① `trigger === 'rebind' && doc.extractConfigHash !== currentExtractConfigHash`（Owner 裁定已并入 M2-1，`sync-engine.ts:918-925, 1138-1139`）；② `cloud-placeholder-dehydrated` 水合复探（`sync-engine.ts:903-917`）。
- **R-1 裁定边界（选 B）与 N-8 设置页交接约束**：`retryableSkippedDocs` 与 `knowledge.retrySkipped` 严格仅覆盖 6 个视觉原因（`needs-vision`、`partial-needs-vision`、`vision-page-limit`、`vision-failed`、`vision-native-unavailable`、`vision-network-blocked`），**不纳入** `text-truncated`（10 MB / 500 片硬上限不因视觉配置变化而解除，需重提走「重建索引」或文件变更）。留待 M2-3 交付的设置页视觉下拉中，空值 `""` 必须展示「自动（跟随当前激活模型）」并严格按 `resolveVisionModel(settings)` 展示生效状态，不得标为「停用（仅文本提取）」。
- **`maskSecrets` 本地路径**：从本地 `dsh-plugin-huaanwork/src/mask-secrets.ts`（`knowledge/` 下用 `../../mask-secrets.ts`，对齐 `events.ts:22`）导入，`@huaanwork/policy` 无此导出。
- **Host RPC 超时对齐**：`src/host-rpc.ts:16` 默认 RPC 超时为 `30_000 ms`，与 `renderPdfPages` 内部 30 秒预算相等；`createHostRuntime` 转发 `native:renderKnowledgePdfPages` 与 `native:scaleKnowledgeImage` 时必须传递 `timeoutMs = 35_000 ms`（扩展 `host-runtime-bridge.ts` 私有 `send()`）与 `AbortSignal`，让主进程 30 秒定时器及串行队列先完成窗口销毁与清理。
- **路由表计数与异步契约同步**：M2-2 仅注册第 **109** 条路由 `knowledge.retrySkipped`（`108 → 109`，不增设取消路由，取消复用同路由 `{ id, cancel: true }`；非阻塞后台受理并返回 `{ accepted, queuedCount }`，**不**加入 `LONG_RUNNING_METHODS`），必须同步更新 `api.ts` 与全部 4 处契约测试（`routes.spec.ts`、`api.spec.ts`、`route-contract.spec.ts`、`knowledge-organizer.spec.ts`）。设置页「知识库增强」表单留待 M2-3 一次交付。
- **Node type-stripping & 严格 TypeScript**：`types.ts`、`extraction-worker.ts`、`extraction-pool.ts`、`extractors/*.ts`、`storage-*.ts`、`vision-config.ts` 保持无 `enum` / 无参数属性 / 无 `namespace` / `import type` / `.ts` 相对后缀；遵守 `exactOptionalPropertyTypes: true` 与 `noUncheckedIndexedAccess: true`。

---

## Delivery Order

1. **Task 1**：视觉设置字段（`ModelEntry.supports_vision`、`AppSettings.knowledge_vision_model_id`）、`resolveVisionModel` 与共享业务出口 `knowledgeHttpFetch`。
2. **Task 2**：`KnowledgeNativeCapability` 窄接口扩展、`knowledge-offscreen.ts` 零出网安全参数与桥接转发（`host-runtime-bridge.ts`）。
3. **Task 3**：主进程离屏浏览器 bundle（`knowledge-offscreen-renderer.ts`，零 `sharp`）与 `ElectronDesktopRuntime` 缩放/渲染及 `adoptHostShell()` / `prepareToQuit()` 销毁。
4. **Task 4**：Extraction Worker PDF 视觉页操作符判定、嵌图优先抽取、`extractConfigHash` 透传与图片格式扩展。
5. **Task 5**：Host 视觉转写流水线（`vision.ts`，并发 `1`、`MAX_VISION_PDF_PAGES = 50` 截断、嵌图优先 + 1–3 页离屏渲染、脱敏告警与优雅降级）。
6. **Task 6**：`retryableSkippedDocs` 统计、`knowledge.retrySkipped`（路由 `108 → 109`）、普通 sync 不悄悄重跑红线、设置变更刷新与维护页「补全扫描件」UI。
7. **Task 7**：M2-2 全仓无头门禁与真机验收清单。

---

### Task 1: 视觉设置字段、模型解析器与共享 `knowledgeHttpFetch`

**Files:**
- Modify: `dsh-plugin-huaanwork/src/huaanwork-host/settings.ts:13-355`
- Create: `dsh-plugin-huaanwork/src/huaanwork-host/knowledge/vision-config.ts`
- Create: `dsh-plugin-huaanwork/src/huaanwork-host/knowledge/http-fetch.ts`
- Modify: `dsh-plugin-huaanwork/tests/huaanwork-host/settings.spec.ts`
- Create: `dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-http-fetch.spec.ts`
- Modify: `dsh-plugin-huaanwork/tests/huaanwork-host/route-contract.spec.ts`

**Interfaces:**
```ts
// settings.ts
export type ModelEntry = {
  id: string
  name: string
  base_url: string
  model: string
  api_key: string
  /** 是否支持多模态视觉输入（M2-2 知识库图片/扫描 PDF 转写，默认 false）。 */
  supports_vision?: boolean
}
// AppSettings 增加：
knowledge_vision_model_id: string // 默认 ""

// knowledge/vision-config.ts
export interface ResolvedVisionConfig {
  readonly enabled: boolean
  readonly visionModelId: string
  readonly endpoint?: {
    readonly id: string
    readonly base_url: string
    readonly model: string
    readonly api_key: string
  }
}
export function resolveVisionModel(settings: AppSettings): ResolvedVisionConfig
/** 复用 `./types.ts` 的 `MAX_VISION_PDF_PAGES` 并委托 `./extractors/extract-config.ts` 的 `computeExtractConfigHash`。 */
export function computeSettingsExtractConfigHash(settings: AppSettings, maxVisionPdfPages?: number): string

// knowledge/http-fetch.ts
export interface KnowledgeHttpFetchOptions {
  readonly url: string
  readonly method?: 'GET' | 'POST'
  readonly headers?: Readonly<Record<string, string>>
  readonly body?: string
  readonly allowNetwork: boolean
  readonly timeoutMs: number
  readonly maxResponseBytes?: number
  readonly signal?: AbortSignal
  readonly fetchImpl?: typeof fetch
}
export type KnowledgeHttpFetchResult =
  | { readonly ok: true; readonly status: number; readonly bytes: Uint8Array; readonly truncated: boolean }
  | { readonly ok: false; readonly reason: 'invalid-url' | 'network-blocked' | 'redirect-blocked' | 'timeout' | 'aborted' | 'http-error' | 'network-error'; readonly status?: number; readonly error: string }
export function knowledgeHttpFetch(opts: KnowledgeHttpFetchOptions): Promise<KnowledgeHttpFetchResult>
```

- [ ] **Step 1: 写失败测试（设置字段 + 视觉模型解析 + `knowledgeHttpFetch` 安全门禁）**

1. 在 `tests/huaanwork-host/settings.spec.ts` 新增：
   - 验证 `emptySettings()` 与 `parseSettings({})` 保留既有字段同时增加 `knowledge_vision_model_id: ''`，原有 `toEqual(emptySettings())` 保持绿色；
   - 验证 `ModelEntry.supports_vision` 缺省不强制出现或为 `false`，当传入 `supports_vision: true` 时保留并写盘（`0o600`），传入非布尔值忽略/归一为 `false`；
   - 验证 `mergeSettings` 对 `knowledge_vision_model_id` 局部更新与清空。
2. 新建 `tests/huaanwork-host/knowledge-http-fetch.spec.ts`：
   - 验证 `resolveVisionModel`:
     - `knowledge_vision_model_id === ''` 且当前激活模型 `supports_vision !== true` → `{ enabled: false, visionModelId: '' }`；
     - `knowledge_vision_model_id === ''` 且当前激活模型 `supports_vision === true` → 启用并选用激活模型；
     - `knowledge_vision_model_id === 'v1'` 且 `'v1'` 存在且 `supports_vision === true` → 启用并选用 `'v1'`；
     - `knowledge_vision_model_id === 'v1'` 但 `'v1'` 已删除或 `supports_vision !== true` → `{ enabled: false, visionModelId: '' }`（绝不静默回落普通文本模型）；
   - 验证 `computeSettingsExtractConfigHash` 与直接调用 `extract-config.ts` 的 `computeExtractConfigHash({ visionEnabled, visionModelId, maxVisionPdfPages })` 逐字节一致（未新建常量或平行哈希）；
   - 验证 `knowledgeHttpFetch`:
     - 拒绝 `file:` / `ftp:` / `javascript:` / 非法 URL → `invalid-url`；
     - `allowNetwork: false` 时：放行 `http://127.0.0.1:11434/v1`、`http://localhost:8080/v1`、`http://10.0.0.2/v1`、`http://192.168.1.10/v1`、`http://gpu-box.local:11434/v1`、`http://[::1]:8080/v1`、`http://[fd12::1]:11434/v1`；拒绝 `https://api.openai.com/v1` 与 `http://nas.internal:11434/v1` → `network-blocked`；
     - `allowNetwork: true` 时放行公网；
     - `redirect: 'manual'` 下遇到 `302` / `307`（包括从内网跳公网）直接返回 `redirect-blocked`；
     - 上游返回 `401` / `500` 带正文 `"sk-secret-abc123 raw body leak"` 且请求含 `Authorization: Bearer sk-secret-abc123` 时：返回 `http-error`，`error` 只含脱敏后的 HTTP 状态与端点主机信息，**绝不含 `"raw body leak"` 或 `"sk-secret-abc123"`**；
     - 超出 `maxResponseBytes` 通过 `readCappedBytes` 截断不撑爆堆；超时与 `AbortSignal` 分别收敛为 `timeout` / `aborted`。

- [ ] **Step 2: 运行测试确认失败**

Run: `corepack yarn workspace dsh-plugin-huaanwork test tests/huaanwork-host/settings.spec.ts tests/huaanwork-host/knowledge-http-fetch.spec.ts`
Expected: FAIL（新增模块与字段尚未实现）。

- [ ] **Step 3: 实现 `settings.ts`、`vision-config.ts` 与 `http-fetch.ts`**

1. 编辑 `dsh-plugin-huaanwork/src/huaanwork-host/settings.ts`：
   - `parseEntry` 仅在 `rec.supports_vision === true` 时写 `supports_vision: true`（保持现有 `DEFAULT_ENTRY` 与未勾选条目的既有结构完全向后兼容，或统一布尔归一化后同步 `emptySettings()` 测试预期；注意检查 `tests/huaanwork-host/settings.spec.ts` 与 `tests/huaanwork-host/route-contract.spec.ts` 的 `settings.get` / `settings.set` 必选键）；
   - `AppSettings` / `defaultSettings` / `parseSettings` / `mergeSettings` 新增 `knowledge_vision_model_id: ''`。将该字段设为 `AppSettings` 顶层字段，并**同时**写入 `route-contract.spec.ts` 的两份键表：`CLIENT_REQUIRED_KEYS`（约 125–156 行）与 `SERVER_EXPECTED_KEYS`（约 303–334 行）的 `settings.get` / `settings.set`。该测试对这两份表做双向严格相等，只改一处会失败。不改路由总长度 108。
2. 创建 `dsh-plugin-huaanwork/src/huaanwork-host/knowledge/vision-config.ts`：实现 `resolveVisionModel(settings)` 与 `computeSettingsExtractConfigHash(settings, maxVisionPdfPages = MAX_VISION_PDF_PAGES)`；其中 `MAX_VISION_PDF_PAGES` 直接从 `./types.ts` 导入（不重复定义），哈希计算**直接委托** `./extractors/extract-config.ts` 的 `computeExtractConfigHash({ visionEnabled: resolved.enabled, visionModelId: resolved.visionModelId, maxVisionPdfPages })`。
3. 创建 `dsh-plugin-huaanwork/src/huaanwork-host/knowledge/http-fetch.ts`：
   - 从 `../../mask-secrets.ts` 导入 `maskSecrets`（对齐 `events.ts:22`，绝不触碰 `packages/huaanwork-policy/`）；
   - 使用 `new URL(opts.url)` 校验 `protocol === 'http:' || protocol === 'https:'`；
   - 使用 `workNetworkGateError({ allowNetwork: opts.allowNetwork, baseUrl: opts.url })`；
   - 使用 `AbortSignal.any(...)` 组合 `AbortSignal.timeout(opts.timeoutMs)` 与调用方 `opts.signal`；
   - 传 `redirect: 'manual'` 调 `(opts.fetchImpl ?? fetch)(...)`；
   - 对 `res.status >= 300 && res.status < 400` 取消 body 并返回 `redirect-blocked`；
   - 对 `!res.ok` 取消 body（**不读响应体正文**）并返回 `maskSecrets(...)` 格式化状态错；
   - 对 `res.ok` 调 `readCappedBytes(res.body, opts.maxResponseBytes ?? 2 * 1024 * 1024)` 返回原始截断安全字节。

- [ ] **Step 4: 运行测试并做 TypeScript 检查**

Run: `corepack yarn workspace dsh-plugin-huaanwork test tests/huaanwork-host/settings.spec.ts tests/huaanwork-host/knowledge-http-fetch.spec.ts tests/huaanwork-host/route-contract.spec.ts && corepack yarn workspace dsh-plugin-huaanwork typecheck`
Expected: PASS。

- [ ] **Step 5: 提交 Task 1**

```bash
git add dsh-plugin-huaanwork/src/huaanwork-host/settings.ts \
  dsh-plugin-huaanwork/src/huaanwork-host/knowledge/vision-config.ts \
  dsh-plugin-huaanwork/src/huaanwork-host/knowledge/http-fetch.ts \
  dsh-plugin-huaanwork/tests/huaanwork-host/settings.spec.ts \
  dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-http-fetch.spec.ts \
  dsh-plugin-huaanwork/tests/huaanwork-host/route-contract.spec.ts
git commit -m "feat(knowledge): add vision model settings and shared knowledgeHttpFetch"
```

---

### Task 2: `knowledgeNative` 窄接口扩展、`knowledge-offscreen.ts` 纯安全守卫与 RPC 桥接

**Files:**
- Modify: `dsh-plugin-huaanwork/src/runtime.ts:158-167`
- Create: `dsh-plugin-huaanwork/src/knowledge-offscreen.ts`
- Modify: `dsh-plugin-huaanwork/src/host-runtime-bridge.ts:85-130,300-405`
- Create: `dsh-plugin-huaanwork/tests/knowledge-offscreen.spec.ts`
- Modify: `dsh-plugin-huaanwork/tests/host-runtime-bridge.spec.ts`

**Interfaces:**
```ts
// runtime.ts
export interface KnowledgeVisionScaleInput {
  readonly imageBase64: string
  readonly mimeType: 'image/png' | 'image/jpeg' | 'image/webp'
  readonly maxEdgePx?: number
}
export interface KnowledgeVisionImageOutput {
  readonly imageBase64: string
  readonly mimeType: 'image/jpeg' | 'image/png'
  readonly width: number
  readonly height: number
}
export interface KnowledgePdfRenderInput {
  readonly pdfBase64: string // Host→主进程一次整包。50 MB 文件上限的 base64 上界约 67 MB；不为此新增分块 RPC
  readonly pages: readonly number[] // 1-based, 1..3 页
  readonly maxEdgePx?: number
  readonly timeoutMs?: number
}
export interface KnowledgePdfRenderedPage {
  readonly page: number
  readonly imageBase64: string
  readonly mimeType: 'image/jpeg'
  readonly width: number
  readonly height: number
}
export interface KnowledgeNativeCapability {
  revealInFolder(path: string): Promise<void>
  scaleImageForVision?(input: KnowledgeVisionScaleInput, signal?: AbortSignal): Promise<KnowledgeVisionImageOutput>
  renderPdfPages?(input: KnowledgePdfRenderInput, signal?: AbortSignal): Promise<readonly KnowledgePdfRenderedPage[]>
}
```

- [ ] **Step 1: 编写失败测试（离屏参数 + 零出网守卫 + RPC 参数校验与无头失败）**

1. 新建 `tests/knowledge-offscreen.spec.ts`：
   - `knowledgeOffscreenWindowOptions(partition)` 断言：`show: false`、`webPreferences.offscreen === true`、`sandbox === true`、`nodeIntegration === false`、`contextIsolation === true`、`webSecurity === true`、`plugins === false`、无 `preload`、拒绝 `persist:` 持久化 partition、**`webPreferences.partition === partition`**（hy4-2-I-2：窗口-守卫同源绑定不变量，漏此断言则错绑 session 的 fail-open 对测试不可见）；
   - `installKnowledgeOffscreenGuards(fakeSession, fakeContents)` 断言：`webRequest.onBeforeRequest` **不带 `urls` filter** 直接注册全取消监听，对 `http:`/`https:`/`ws:`/`wss:`/`file:`/`ftp:`/`data:`/`blob:`/`custom:` 一律调用 `cb({ cancel: true })`（不受任何网络开关影响）、`setPermissionCheckHandler` 返回 `false`、`setPermissionRequestHandler` 回调 `false`、`setWindowOpenHandler` 返回 `{ action: 'deny' }`、`will-navigate` 与 `will-redirect` 触发 `event.preventDefault()`（注：真实 Electron 对 `about:blank`/`data:`/`blob:` 的拦截表现须在 Task 3 实测验证。若 `loadURL('about:blank')` 被这次无 filter 全取消拦截，按 Task 3 的次序回退处理，禁止改成按 scheme 放行）；
   - `computeScaledDimensions`：`(3136, 1568, 1568) → (1568, 784)`、`(800, 600, 1568) → (800, 600)`（不放大）、`(1000, 2500, 1568) → (627, 1568)`；
   - `validateRenderPdfPagesInput`：空页码 / 超过 3 页（4 页）/ 非法页码 `0` / `-1` / `1.5` / 超长 base64 均抛明确校验错。
2. 在 `tests/host-runtime-bridge.spec.ts` 新增：
   - 既有只实现 `revealInFolder` 的测试桩仍然通过 `narrowKnowledgeNativeCapability`；
   - `bindNativeRuntime` 对 `native:scaleKnowledgeImage` 与 `native:renderKnowledgePdfPages` 缺方法时抛 `'knowledge-native-unavailable'`，有方法时校验入参并精确透传与转发 `AbortSignal`；
   - `createHostRuntime` 调用 `renderPdfPages` 与 `scaleImageForVision` 时均向 `HostRpc.call` 传入 `timeoutMs >= 35_000`（不触碰 30_000 ms 默认超时）与 `AbortSignal`。

- [ ] **Step 2: 运行测试确认失败**

Run: `corepack yarn workspace dsh-plugin-huaanwork test tests/knowledge-offscreen.spec.ts tests/host-runtime-bridge.spec.ts`
Expected: FAIL。

- [ ] **Step 3: 实现 `knowledge-offscreen.ts` 并更新 `runtime.ts` 与 `host-runtime-bridge.ts`**

1. `src/knowledge-offscreen.ts` 纯逻辑零 Electron 运行时导入实现：
   - 常量 `KNOWLEDGE_VISION_MAX_EDGE_PX = 1_568`、`KNOWLEDGE_OFFSCREEN_MAX_PAGES_PER_BATCH = 3`、`KNOWLEDGE_OFFSCREEN_TIMEOUT_MS = 30_000`、`KNOWLEDGE_OFFSCREEN_MAX_PDF_BYTES = 50 * 1024 * 1024`；
   - `createKnowledgeOffscreenPartition(id)` 强制校验单段 id 并返回 `huaanwork-kb-vision-${id}`；
   - `knowledgeOffscreenWindowOptions(partition)` 返回 `show: false` 与 `webPreferences`：`offscreen: true`、`sandbox: true`、`nodeIntegration: false`、`contextIsolation: true`、`webSecurity: true`、`plugins: false`、**`partition` 恒等于入参 partition**（拒绝 `persist:` 前缀）、无 `preload`（hy4-2-I-2）；
   - `installKnowledgeOffscreenGuards` 绑定所有 5 道防护并在返回的 disposer 中清理；其中 `webRequest.onBeforeRequest` 必须**不带 `urls` filter** 直接注册全取消回调 `(_details, cb) => cb({ cancel: true })`；
   - `validateScaleImageInput` 与 `validateRenderPdfPagesInput` 严格校验 base64、页数 `[1, 3]`、去重或保序正整数页码、长边钳制 `[64, 1568]`、超时钳制 `[1_000, 30_000]`。
2. `src/host-runtime-bridge.ts`：
   - 扩展既有私有 `send(method, args, signal?, timeoutMs?)`（现有 L85–L94 仅按 `interactive` 白名单切换 `0` 或 `undefined`，需新增可选 `timeoutMs?: number` 以保留 `calls` 追踪并在未传时保持旧行为）；
   - `createHostRuntime`: `scaleImageForVision` 转发 `native:scaleKnowledgeImage`（传 `signal` 与 `35_000`）；`renderPdfPages` 转发 `native:renderKnowledgePdfPages`（传 `signal` 与 `35_000`）；
   - `bindNativeRuntime`: 在注册 `native:scaleKnowledgeImage` / `native:renderKnowledgePdfPages` 时接收 `([input], signal)`，分别通过 `validateScaleImageInput` / `validateRenderPdfPagesInput` 校验入参，再检查 `typeof candidate.scaleImageForVision === 'function'` / `typeof candidate.renderPdfPages === 'function'`，缺失一律抛 `new Error('knowledge-native-unavailable')`，有方法时向 `capability` 透传 `signal`。

- [ ] **Step 4: 运行测试并做 TypeScript 检查**

Run: `corepack yarn workspace dsh-plugin-huaanwork test tests/knowledge-offscreen.spec.ts tests/host-runtime-bridge.spec.ts && corepack yarn workspace dsh-plugin-huaanwork typecheck`
Expected: PASS。

- [ ] **Step 5: 提交 Task 2**

```bash
git add dsh-plugin-huaanwork/src/runtime.ts dsh-plugin-huaanwork/src/knowledge-offscreen.ts dsh-plugin-huaanwork/src/host-runtime-bridge.ts \
  dsh-plugin-huaanwork/tests/knowledge-offscreen.spec.ts dsh-plugin-huaanwork/tests/host-runtime-bridge.spec.ts
git commit -m "feat(knowledge): extend knowledgeNative contract and zero-network offscreen guards"
```

---

### Task 3: 主进程离屏 PDF 渲染与图像缩放实现（零 `sharp` + 独立 Bundle）

**Files:**
- Create: `dsh-plugin-huaanwork/src/knowledge-offscreen-renderer.ts`
- Modify: `dsh-plugin-huaanwork/tsdown.config.ts`
- Modify: `dsh-plugin-huaanwork/src/electron-runtime.ts:1-60,340-395,955-1020`
- Modify: `dsh-plugin-huaanwork/tests/electron-runtime.spec.ts`

- [ ] **Step 1: 写失败测试（主进程缩放、离屏渲染、超时销毁与生命周期清理）**

在 `tests/electron-runtime.spec.ts` 扩展 Electron mock 覆盖：
1. `scaleImageForVision`：
   - `nativeImage.createFromBuffer` 返回非空大图（如 `3136x1568`）时调用 `resize({ width: 1568, height: 784 })` 并输出 `image/jpeg`（不创建 `BrowserWindow`、不加载 `sharp`）；
   - 当 `nativeImage.createFromBuffer` 返回 `isEmpty() === true`（模拟 WebP/特殊格式）时，回退至同一离屏零出网 `<canvas>` 窗口（传入 `Uint8Array` + `mimeType` 调 `createImageBitmap(new Blob([bytes], { type }))`，不走 `img.src = dataUrl`），缩放到长边 `<= 1568`；
   - 在排队中收到 `AbortSignal` 时立即丢弃任务并 reject `'aborted'`，绝不新建离屏窗口；
2. `renderPdfPages`：
   - 验证新建 `BrowserWindow` 使用 `knowledgeOffscreenWindowOptions(partition)`（`show: false`, `offscreen: true`, `sandbox: true`, `nodeIntegration: false`, `contextIsolation: true`, `webSecurity: true`, `plugins: false`, 无 `preload`, `partition === partition`），并断言 `installKnowledgeOffscreenGuards` 接收的 session 对象与窗口 `webContents.session` **严格同一**（即 `session.fromPartition(partition)`，hy4-2-I-2 同源绑定不变量）；
   - 验证在注入任何渲染脚本**之前**已对 `ses.webRequest.onBeforeRequest` 注册**无 `urls` filter** 全取消回调（`{ cancel: true }`）及权限/导航/弹窗拦截。默认路径是先注册守卫、再 `loadURL('about:blank')`。若实施期探针证明该 `loadURL` 本身被全取消拦截：测试改为断言**不调用** `loadURL`，并在窗口默认 `about:blank` 文档上注入；两种路径都不得改成 scheme 白名单；
   - 验证离线资产注入（中文 CID CMap + `jbig2.wasm` / `openjpeg.wasm` 样本在零网络拦截下通过内存 `BinaryDataFactory` 完成离屏渲染，且不触发网络请求）；
   - 验证大 PDF 分块注入与超出 30 秒超时或 `AbortSignal` 触发时立即销毁离屏窗口并清理 session cache/storage（含排队中即被 `AbortSignal` 取消不建窗）；
   - **每批建窗断言（hy4-I-2 选 B）**：连续 3 次 `renderPdfPages` 调用（模拟 7 页文档的 `[1,2,3]`、`[4,5,6]`、`[7]` 三批）断言 `BrowserWindow` 构造次数严格 `=== 3`、`destroy()` 次数严格 `=== 3`、每次调用均触发 `ses.clearCache()`/`ses.clearStorageData()`，跨调用零窗口复用；
3. `adoptHostShell()` 与 `prepareToQuit()` 调用后，若存在残留离屏窗口必须立即 `destroy()` 并清理对应 session cache/storage；
4. **实施期真 Electron 探针注记**：在真实 Electron 窗口下实测无 filter `onBeforeRequest` 对 `loadURL('about:blank')` 与 `createImageBitmap(Blob)` 的拦截结果。`about:blank` 未被取消则走默认 `loadURL` 路径；被取消则改走「不调用 `loadURL`」的回退，并在验收记录里写明走了哪条。`createImageBitmap(Blob)` 必须零拦截通过。同时实测多 MB PDF 分块 `executeJavaScript` 注入的内存峰值、IPC 耗时与超时清理。**零出网对抗探针（hy4-2-I-2）**：在隔离 partition 页内实际发起 `fetch('https://example.invalid/')` 与 `new WebSocket('wss://example.invalid/')`，断言两者均被全取消守卫拦截（fetch reject / ws 关闭），并记录所走路径；不得只验 `about:blank` 加载。**前置开销实测（hy4-2-N-3）**：测量分块注入前置耗时，确认 35 s RPC 余量足够（30 s 渲染预算自 handler 进入起算、含注入；RPC 35 s 自 send 起算）；若实测开销挤压余量，上调 `timeoutMs` 而非压缩渲染预算。

- [ ] **Step 2: 运行测试确认失败**

Run: `corepack yarn workspace dsh-plugin-huaanwork test tests/electron-runtime.spec.ts`
Expected: FAIL。

- [ ] **Step 3: 实现 `knowledge-offscreen-renderer.ts`、`tsdown.config.ts` 浏览器 IIFE 构建与 `electron-runtime.ts`**

1. 创建 `dsh-plugin-huaanwork/src/knowledge-offscreen-renderer.ts`：
   - 在完全离线的 `about:blank` 页中通过 `webContents.executeJavaScript` 注入后暴露 `globalThis.__huaanworkKnowledgeOffscreen`：
     - 同步捆绑 `pdfjs-dist/legacy/build/pdf.mjs` 与 `pdfjs-dist/legacy/build/pdf.worker.mjs`（注入 `globalThis.pdfjsWorker = { WorkerMessageHandler }`），零外链、零动态 `import(workerSrc)`；
     - **离线资产确定性注入（对齐 `pdfjs-dist@6.5.438` API）**：pdfjs v6 **无 `CMapReaderFactory`**，统一经单一 **`BinaryDataFactory`** 加载三类资产。在渲染器内实现 `InMemoryBinaryDataFactory`（支持 `fetch({ kind: 'cMapUrl' | 'standardFontDataUrl' | 'wasmUrl', filename })` 从页内内存字典读取字节），调用 `pdfjs.getDocument({ data: pdfBytes, BinaryDataFactory: InMemoryBinaryDataFactory, useWorkerFetch: false, useWasm: true, cMapUrl: 'mem://cmaps/', cMapPacked: true, standardFontDataUrl: 'mem://standard_fonts/', wasmUrl: 'mem://wasm/', isEvalSupported: false, useSystemFonts: false, disableFontFace: true, isOffscreenCanvasSupported: false })`（**严禁**设 `useWasm: false`，否则 pdfjs v6 `WasmImage.#getJsInstance` 会动态 `import(*_nowasm_fallback.js)` 并在零出网下必败）；
     - 配套接收主进程按需/缓存从本地 `node_modules/pdfjs-dist/{cmaps,standard_fonts,wasm}`（经 `require.resolve('pdfjs-dist/package.json')` 定位，含 `jbig2.wasm`、`openjpeg.wasm` 及所需 CMap / StandardFonts；`qcms_bg.wasm` 在 `useWorkerFetch: false` 下**非必需**——pdfjs `QCMS.setOptions` 直接禁用 wasm 色彩管理，不注入，hy4-2-N-5）预读并注入页内内存字典的数据（**不**将 ~3.8 MB 全部静态打进 `lib/knowledge-offscreen-renderer.js` bundle）；
     - 支持按有界分块接收并拼装 `pdfBytes` 缓冲，对 `pages`（1–3 页）逐页创建白底 `<canvas>`（缩放因子按原尺寸与 `maxEdgePx = 1568` 计算），`page.render({ canvas: null, canvasContext, viewport }).promise` 渲染后导出 `canvas.toDataURL('image/jpeg', 0.85)` 去掉前缀得到 base64，完成后立即 `page.cleanup()`、`loadingTask.destroy()` 并清空页内缓冲引用（**`canvas` 必须显式写 `null`**：`pdfjs-dist/types/src/display/api.d.ts:405` 的 `RenderParameters.canvas` 是**必填**属性，漏写触发严格 `typecheck` 失败；`pdf.mjs:23050` 的 `canvas = canvasContext.canvas` 是解构默认值、仅 `undefined` 时生效，显式 `null` 走 `pdf.mjs:24260` 的 `_canvasContext` 分支，正是类型注释祝福的 context 用法。评审 §19.5 已核实）；
     - 暴露 `scaleImage(bytes: Uint8Array, mimeType: string, maxEdgePx: number)` 供 WebP 回退缩放：使用 `createImageBitmap(new Blob([bytes], { type: mimeType }))` 绘制到白底 `<canvas>` 并导出 JPEG base64，彻底避免 `img.src = dataUrl` 触发无 filter `onBeforeRequest` 拦截。
2. 修改 `dsh-plugin-huaanwork/tsdown.config.ts`：
   - 在现有 `defineConfig([...])` 数组中新增第四段，编译 `src/knowledge-offscreen-renderer.ts` → `lib/knowledge-offscreen-renderer.js`。沿用既有段的 `outDir: 'lib'`，并**必须**写 `clean: false`。tsdown `0.22.2` 的 `clean` 默认是 `true`；`cleanOutDir` 会在任一配置段把 `outDir` 列入清理目标，并在各段写出之前删掉该目录里的文件。漏写 `clean: false` 会清掉另外三段已经或即将写入的 `lib/`。
   - `format: 'iife'`、`platform: 'browser'`、`minify: false`、`sourcemap: true`，并**必须写 `outputOptions: { entryFileNames: '[name].js' }`**（hy4-2-B-1：tsdown 对 iife 产物无条件追加 `.iife` 后缀，默认产出 `knowledge-offscreen-renderer.iife.js`，`fixedExtension`/`outExtensions` 均去不掉；漏写则资产定位、Step 4 断言与 Task 7 打包登记三处对 `lib/knowledge-offscreen-renderer.js` 的引用全部 ENOENT，且 `! grep` 对缺失文件静默放行、无头门禁全绿失明。评审稿 §15.1/§16.1 已实测复现；preload 段 `tsdown.config.ts:111-113` 有 `entryFileNames` 先例）。`pdfjs-dist` 在 `package.json` 的 `dependencies` 里，tsdown 默认把生产依赖外置。本段必须写 `deps: { alwaysBundle: [/^pdfjs-dist(?:\/|$)/] }`（不要用已废弃的 `noExternal`；**绝不用字符串模式 `['pdfjs-dist']`**——tsdown `0.22.2` 的 `matchPattern` 对字符串走 `id === pattern || picomatch(pattern)(id)`，匹配不上 `pdfjs-dist/legacy/build/pdf.mjs` 等子路径 id，随后命中生产依赖前缀规则仍被外置，IIFE 依赖不存在的外部全局，`executeJavaScript` 注入即抛 `ReferenceError`；评审稿 §12.1/§13.1 已实测复现）。只写「把 pdfjs-dist 内联」而不加这个开关，会产出带裸 `import "pdfjs-dist"` 的 IIFE，`executeJavaScript` 无法加载。
3. 修改 `dsh-plugin-huaanwork/src/electron-runtime.ts`：
   - 从 `'electron'` 导入 `nativeImage`、`session`；
   - **资产定位（`package.json:479` 全平台 `"asar": false`）**：通过 `new URL('./knowledge-offscreen-renderer.js', import.meta.url)` 定位构建产物（源码/Vitest 环境按包根回退 `lib/knowledge-offscreen-renderer.js`，仿 `desktopPreloadPath` 与 `worker-paths.ts` 模式，不依赖 asar 解包）；
   - 在 `ElectronDesktopRuntime` 内添加串行队列 `knowledgeVisionTask` 与 `knowledgeOffscreenWindow: BrowserWindow | undefined` / `knowledgeOffscreenCleanup: (() => Promise<void>) | undefined`：队列在入队前与轮到执行前均检查 `signal?.aborted`，已中止任务立即丢弃并 reject `'aborted'`（不建窗）；
   - **partition 同源绑定（hy4-2-I-2）**：离屏窗口必须经 `session.fromPartition(createKnowledgeOffscreenPartition(...))` 取得 session，`knowledgeOffscreenWindowOptions(partition)` 写入 `webPreferences.partition = partition`，`installKnowledgeOffscreenGuards` 接收**同一个 session 对象**；严禁窗口落在默认 session 而守卫装在隔离 partition（构成零出网 fail-open）；
   - **入页与内存预算（任务 = 单次 `renderPdfPages` 调用，每批建窗，hy4-I-2 选 B 钉死）**：每次 `renderPdfPages` 调用（1–3 页）新建离屏窗口，单次渲染完毕、超 30 秒超时（**预算自 handler 进入起算，含分块注入与渲染**，hy4-2-N-3）、触发 `AbortSignal` 或异常后立即调用 `releaseKnowledgeOffscreenWindow()` 销毁窗口与 `ses.clearCache()` + `ses.clearStorageData()`；**绝不跨调用复用窗口或页内数据**，绝不跨任务保留带数据的离屏缓存。禁止一次性拼接 ~67 MB base64 串进单个 `executeJavaScript`，改为通过有界分块（如 2–4 MiB base64 分片经 `executeJavaScript` 写入页内 `Uint8Array` 缓冲，并按需注入已缓存的本地 CMap/StandardFonts/Wasm 字典）。`scaleImageForVision` 在 WebP 回退时复用同一串行队列、取消检查与清理逻辑；
   - **Host→主进程 RPC 仍是整包**：`KnowledgePdfRenderInput.pdfBase64` 一次传入整份 PDF。约 67 MB 只是 50 MB 文件上限的 base64 上界，不是典型体积。不新增分块 RPC。主进程解码进页内 `Uint8Array` 后立即丢掉这份 base64 字符串；**峰值内存**按单次调用「一份 base64 + 一份解码字节 + 页内分块缓冲」估算（≈1×，调用结束随窗口销毁释放，不跨调用累积）。**已知限制（hy4-I-2 选 B，接受并登记）**：50 页纯视觉 PDF 且嵌图抽取全部失败的最坏路径需 `ceil(50/3) = 17` 次调用，每次重传整份 `pdfBase64`（上界 ~67 MB）、重建窗口并重做一次完整 PDF 解析——**累计** IPC 字节与解析次数 ≈17× 单次调用，属时间/CPU 代价，**不是峰值内存**；嵌图优先路径不产生该代价。不为此引入跨调用窗口复用或文档身份缓存（窄契约无文档标识）；
   - **`about:blank` 次序回退**：默认先装无 filter 全取消守卫，再 `loadURL('about:blank')`。实施期探针若证明这次 `loadURL` 被守卫取消，则不调用 `loadURL`，直接在 `BrowserWindow` 自带的默认 `about:blank` 文档上 `executeJavaScript`。不得为此给 `onBeforeRequest` 增加 scheme 白名单；
   - 在 `adoptHostShell()`、`createShellDisposer()`、`prepareToQuit()` 均调用 `void this.releaseKnowledgeOffscreenWindow()`。

- [ ] **Step 4: 验证构建产物零 `sharp` 并运行测试**

以下命令从仓库根目录执行（`grep` 路径相对仓库根，不从 `dsh-plugin-huaanwork/` 起）。

```bash
corepack yarn workspace dsh-plugin-huaanwork build > /tmp/m2-2-task3-build.log 2>&1
test -f dsh-plugin-huaanwork/lib/knowledge-offscreen-renderer.js
! grep -n "MISSING_GLOBAL_NAME" /tmp/m2-2-task3-build.log
! grep -nE "^(import|export) .*from ['\"]pdfjs-dist" dsh-plugin-huaanwork/lib/knowledge-offscreen-renderer.js
corepack yarn workspace dsh-plugin-huaanwork test tests/electron-runtime.spec.ts
corepack yarn workspace dsh-plugin-huaanwork typecheck
! grep -rnE "(\bfrom\s+['\"]sharp|require\s*\(\s*['\"]sharp|\bimport\s*\(\s*['\"]sharp)" dsh-plugin-huaanwork/src/huaanwork-host/knowledge/ dsh-plugin-huaanwork/src/electron-runtime.ts dsh-plugin-huaanwork/src/knowledge-offscreen*.ts
```

Expected: 全部命令退出码 `0`（零 `sharp` 运行时导入），测试与 typecheck 均 PASS。**三产物断言（hy4-I-1 / hy4-2-B-1）**：`test -f` 存在性断言必须最先跑——`! grep` 对缺失文件退出码 `2` 取反得 `0` 会**静默假通过**（§16.1 实测），存在性断言堵住该盲区；`MISSING_GLOBAL_NAME` 检查捕获「子路径被外置成不存在的外部全局」失效模式，裸 `import`/`export` grep 捕获「漏写 alwaysBundle」失效模式，三者缺一不可——本 Step 的 Electron 测试走 mock，不加载真实 bundle，产物断言是坏 bundle 在无头门禁内唯一的拦截点。构建日志为临时文件，不提交。

- [ ] **Step 5: 提交 Task 3**

```bash
git add dsh-plugin-huaanwork/src/knowledge-offscreen-renderer.ts dsh-plugin-huaanwork/tsdown.config.ts \
  dsh-plugin-huaanwork/src/electron-runtime.ts dsh-plugin-huaanwork/tests/electron-runtime.spec.ts
git commit -m "feat(knowledge): implement zero-network Electron offscreen PDF renderer and image scaler"
```

---

### Task 4: Extraction Worker PDF 视觉页检测、嵌图优先抽取与 `extractConfigHash` 透传

**Files:**
- Modify: `dsh-plugin-huaanwork/src/huaanwork-host/knowledge/extractors/pdf-text.ts:60-318`
- Modify: `dsh-plugin-huaanwork/src/huaanwork-host/knowledge/extractors/index.ts:50-137`
- Modify: `dsh-plugin-huaanwork/src/huaanwork-host/knowledge/extraction-pool.ts:39-85`
- Modify: `dsh-plugin-huaanwork/src/huaanwork-host/knowledge/extraction-worker.ts:85-115`
- Modify: `dsh-plugin-huaanwork/tests/fixtures/knowledge/generators.ts:360-399`
- Modify: `dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-extractors.spec.ts:435-461`

**Interfaces:**
```ts
// extraction-pool.ts
/** 单份文档 `visionWork` 嵌图字节硬上限（超出回退离屏渲染，不撑爆 256 MB Worker）。 */
export const MAX_VISION_WORK_EMBEDDED_BYTES = 32 * 1024 * 1024

export interface PdfVisionCandidate {
  readonly page: number
  /** 优先抽取出的整页主嵌图（如存在）；缺省表示需走主进程 `renderPdfPages`。 */
  readonly embeddedImage?: {
    readonly bytes: Uint8Array
    readonly mimeType: 'image/png' | 'image/jpeg'
  }
}

export type ExtractionVisionWork =
  | {
      readonly kind: 'image'
      readonly ext: '.png' | '.jpg' | '.jpeg' | '.webp'
      readonly mimeType: 'image/png' | 'image/jpeg' | 'image/webp'
      readonly imageBytes: Uint8Array
    }
  | {
      readonly kind: 'pdf'
      readonly totalPages: number
      readonly textSections: readonly ExtractedSection[]
      readonly textTruncated: boolean
      readonly visionPages: readonly PdfVisionCandidate[]
      /** 仅当存在未提取到整页嵌图的页且 `visionEnabled === true` 时才随消息返回 PDF 原字节，减少跨线程复制。 */
      readonly pdfBytes?: Uint8Array
    }

// ExtractionFileRequest 新增可选字段：
readonly extractConfigHash?: string
readonly visionEnabled?: boolean
readonly maxVisionPdfPages?: number // 只交给 Host / vision.ts 做页数截断，不传进提取器

// ExtractionFileResult 成功分支新增可选字段：
readonly visionWork?: ExtractionVisionWork

// extractors/index.ts — 视觉页的生产返回。类型放在提取器侧（或 types.ts），
// 由 extraction-pool.ts 再导出。提取器不得 import extraction-pool.ts。
export interface ExtractFromBufferInput {
  readonly buffer: Buffer
  readonly ext: string
  readonly extractConfigHash?: string
  readonly maxDocTextBytes?: number
  /** 为 true 时，图片/视觉 PDF 才在返回值上附带 visionWork。不在此入参里截断页数。 */
  readonly visionEnabled?: boolean
}
/**
 * 顶层仍是 ExtractedDocument 的字段，可选附带 visionWork。
 * 禁止改成 `{ doc, vision }` 包装：现有提取测试都按文档字段直接读取。
 */
export type ExtractFromBufferResult = ExtractedDocument & {
  readonly visionWork?: ExtractionVisionWork
}
export function extractFromBuffer(input: ExtractFromBufferInput): Promise<ExtractFromBufferResult>
```

- [ ] **Step 1: 写失败测试（操作符检测、嵌图直取、`extractConfigHash` 透传与空白页区分）**

1. 在 `tests/fixtures/knowledge/generators.ts` 新增：
   - `buildScannedImagePdf(pageCount, opts?)`：构造含真实 `/Subtype /Image`（或绘图矢量指令 `0 0 500 700 re f`）内容流的 PDF（非空字符 `< 30`）；
   - `buildMixedTextAndScannedPdf()`：第 1 页 > 30 字正文 + 第 2/3 页真实绘图/图像流；
   - `buildTextPageWithInlineImagePdf()`：同一页同时有 > 30 个非空白字符，以及图像或绘图指令。
2. 在 `tests/huaanwork-host/knowledge-extractors.spec.ts`：
   - **同步校准第 435–461 行既有测试**（`qwen4 Minor 4`）：将 `buildMultiPageAsciiPdf([page1Text, '', ''])` 替换为 `buildMixedTextAndScannedPdf()`（并新增一条断言：纯空白页 PDF（无字符也无图像/绘图指令）返回 `indexed`，不误标 `needs-vision`！）；
   - 新增 **N-9 显式关闭视觉断言**：传入 `visionEnabled: false` 提取 `buildMixedTextAndScannedPdf()`，断言第 1 页文字 `sections` 照常保留、`status: 'partial'`、`statusReason: 'partial-needs-vision'`、`extractMode: 'mixed'` 且 `visionWork === undefined`；
   - 新增测试：
     - `extractFromBuffer` 传入自定义 `extractConfigHash` 并传给 `extraction-worker.ts` 时，`doc.extractConfigHash` 与传入一致；
     - `visionEnabled: true` 时提取 `.png`/`.jpg`/`.webp`，返回值顶层仍是文档字段并带 `visionWork: { kind: 'image', ... }`（不是 `{ doc, vision }` 包装）；`visionEnabled: false` 时这四种仍是 `skipped: 'needs-vision'` 且 `visionWork === undefined`；
     - `.gif` / `.bmp` / `.tif` / `.tiff` / `.heic` / `.heif` 无论 `visionEnabled` 都是 `skipped: 'unsupported-format'`、`extractMode: 'none'`、`visionWork === undefined`（规格 §6.2 表外；不得保留现码的 `needs-vision`）；
     - **合取负例**：`visionEnabled: true` 提取 `buildTextPageWithInlineImagePdf()` 返回 `status: 'indexed'`、`extractMode: 'text'`、`visionWork === undefined`；
     - `visionEnabled: true` 提取含嵌图 PDF 时优先返回 `embeddedImage` 且 `pdfBytes === undefined`；仅含矢量绘图指令无嵌图时返回 `visionPages` + `pdfBytes`；
     - **I-12 嵌图上限与 `objs`/`commonObjs` 边界**：累计嵌图超过 `MAX_VISION_WORK_EMBEDDED_BYTES`（测试缝注小上限或大图）时超限页回退离屏渲染并返回 `pdfBytes`；覆盖跨页复用图像 `g_*`（`page.commonObjs`）、`ImageKind.GRAYSCALE_1BPP` / `RGB_24BPP` / `RGBA_32BPP`、未解析对象回调等待（`has()`/`get(objId, cb, errCb)`）与解码失败安全回退离屏渲染；验证 `extraction-worker.ts` 通过 Transferable 转移独立切片 `ArrayBuffer` 不影响池稳定性；
     - Extraction Worker 运行全程不导入 `sharp` 或 `electron`。

- [ ] **Step 2: 运行测试确认失败**

Run: `corepack yarn workspace dsh-plugin-huaanwork test tests/huaanwork-host/knowledge-extractors.spec.ts`
Expected: FAIL。

- [ ] **Step 3: 升级 `pdf-text.ts`、`index.ts`、`extraction-pool.ts` 与 `extraction-worker.ts`**

1. `extractors/pdf-text.ts`：
   - **入参类型与 cleanup 时序（hy4-2-N-2 / N-1）**：`PdfTextExtractionInput`（`pdf-text.ts:64-68`）补 `readonly visionEnabled?: boolean`，`extractors/index.ts:104` 转发同步补该字段（`exactOptionalPropertyTypes` 下仅有值时附带）；现码 `pdf-text.ts:230-234` 在 `getTextContent()` 后 `finally page.cleanup()`——`getOperatorList()`/`objs`/`commonObjs` 取数必须移到 `cleanup()` **之前**、同一 `try` 内完成（cleanup 挪到视觉检测与嵌图抽取之后），否则操作符/嵌图取数命中已清理的页资源；
   - **N-3**：拓宽 `pdf-text.ts:79-97` 的局部结构类型 `PdfPageProxy`（补 `getOperatorList()`、`objs`、`commonObjs`）与 `PdfJsModule`（补 `OPS`、`ImageKind`），避免严格 `typecheck` 报错；
   - **I-12（`wasmUrl`）**：在 `pdf-text.ts:174-183` 的 `pdfjs.getDocument(...)` 补传 `wasmUrl: \`${join(pdfPackageRoot(), 'wasm')}/\``（供 `NodeBinaryDataFactory` 解码 JBIG2/JPX 图像，异常仍被捕获并回退离屏渲染）；
   - 实现 `detectVisualPage(pdfjs, page)`：调 `page.getOperatorList()` 检查 `fnArray` 是否命中图像操作符（`OPS.paintImageXObject`、`OPS.paintInlineImageXObject`、`OPS.paintImageMaskXObject`、`OPS.paintImageXObjectRepeat`）或绘图指令（`OPS.paintFormXObjectBegin`、`OPS.constructPath`、`OPS.stroke`、`OPS.fill`、`OPS.eoFill`、`OPS.fillStroke`、`OPS.shadingFill`）；
   - **视觉页是合取，不是单看操作符**（规格 §6.3）：先算 `countNonWhitespace(text)`。`>= MIN_TEXT_PAGE_CHARS`（`pdf-text.ts` 既有常量，值为 30）的页一律当文字页，不再取操作符——因此「>30 字且含图像/绘图」不进 `visionPages`。只有少字页才调 `detectVisualPage`；少字且命中操作符才是视觉页。少字但无图像/绘图（含纯空白）当普通空页，不记 `needs-vision` / `partial-needs-vision`。禁止退回现码的「只看少字」，也禁止改成「只看操作符」；
   - **I-12（`objs`/`commonObjs` 与 `ImageKind` 安全转存）**：对命中视觉且是单一大图像主导整页（如无多余文字、单个图像 XObject 面积占页面合理比例且 raw `width * height * 4 <= 32 MB`、且累计嵌入字节不超过 `MAX_VISION_WORK_EMBEDDED_BYTES`）时：
     - 根据 `objId.startsWith('g_')` 分别从 `page.commonObjs` 或 `page.objs` 取数；
     - **严禁直接同步调用 `objs.get(objId)`**（未解析对象会直接 `throw`），必须先查 `has(objId)` 或使用回调形式 `get(objId, cb, errCb)` 配合超时守卫；
     - 显式处理 `ImageKind.GRAYSCALE_1BPP`（展开为灰度/RGB）、`ImageKind.RGB_24BPP`、`ImageKind.RGBA_32BPP`，并使用纯 JS/zlib 写 PNG 头（零 `sharp` / `@napi-rs/canvas`）；其余无法安全转换格式、超时、报错或超出 `MAX_VISION_WORK_EMBEDDED_BYTES` 的页均安全回退为离屏渲染（`embeddedImage: undefined` 并随 `visionWork` 返回 `pdfBytes`）；
     - **实施期探针验证注记**：实施时须用真实 pdfjs 解析含 `commonObjs`（`g_*`）与 `GRAYSCALE_1BPP` 的 PDF 样本探针验证取数与 PNG 编码产物无失真；
   - 少字且命中操作符的页记入返回值上的 `visionWork.visionPages`（`visionEnabled === true` 时）。`visionEnabled === false` 时不带 `visionWork`，但仍按同一合取条件汇总为 `needs-vision` / `partial-needs-vision`，保证未开视觉入库后能被 `retrySkipped` 发现。纯空白页不记视觉。
2. `extractors/index.ts`：
   - `extractFromBuffer` 增加 `visionEnabled?`，返回 `ExtractFromBufferResult`（文档字段在顶层，可选 `visionWork`）。`extractPdfTextDocument` 同步返回该交叉类型，由它产出 PDF 的 `visionPages` / `embeddedImage` / `pdfBytes`。Worker 不得自己重做页检测。
   - 锁死 M2 视觉图片扩展名集合 `VISION_IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp'])`（对齐规格 §6.2 表格）。`visionEnabled === true` 时这四种把已读入的缓冲放进 `visionWork: { kind: 'image', ... }`；`visionEnabled !== true` 时仍是 `skipped: 'needs-vision'` 且不带 `visionWork`。
   - 现码 `IMAGE_EXTENSIONS` 里的 `.gif` / `.bmp` / `.tif` / `.tiff` / `.heic` / `.heif` **改判** `skipped: 'unsupported-format'`、`extractMode: 'none'`，无论视觉开关，且不产生 `visionWork`。不要保留「或明确状态」这种两可写法，也不要另做一份补跑 SQL 排除名单：改判后它们的 `status_reason` 不属于 6 个视觉原因。
3. `extraction-worker.ts`：
   - 第 88 行调用 `extractFromBuffer` 时透传 `extractConfigHash` / `visionEnabled`。`maxVisionPdfPages` 留在 `ExtractionFileRequest` 上交给 Host，不传进提取器，避免 Worker 与 `vision.ts` 各截一次页。
   - `visionWork` 只从 `extractFromBuffer` 的返回值抄到 `ExtractionFileResult`。没有视觉页或 `visionEnabled !== true` 时省略该字段。将 `visionWork` 中各**独立持有**的 `Uint8Array.buffer`（若为较大共享 `Buffer` 的子视图须先 `.slice().buffer` 独立）列入 `parentPort?.postMessage(response, transferList)`，防止 256 MB Worker 外部内存翻倍拷贝或误 detach。

- [ ] **Step 4: 运行测试并做 TypeScript 检查**

Run: `corepack yarn workspace dsh-plugin-huaanwork test tests/huaanwork-host/knowledge-extractors.spec.ts && corepack yarn workspace dsh-plugin-huaanwork typecheck`
Expected: PASS。

- [ ] **Step 5: 提交 Task 4**

```bash
git add dsh-plugin-huaanwork/src/huaanwork-host/knowledge/extractors/pdf-text.ts \
  dsh-plugin-huaanwork/src/huaanwork-host/knowledge/extractors/index.ts \
  dsh-plugin-huaanwork/src/huaanwork-host/knowledge/extraction-pool.ts \
  dsh-plugin-huaanwork/src/huaanwork-host/knowledge/extraction-worker.ts \
  dsh-plugin-huaanwork/tests/fixtures/knowledge/generators.ts \
  dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-extractors.spec.ts
git commit -m "feat(knowledge): detect visual PDF pages via operator list and propagate extractConfigHash"
```

---

### Task 5: Host 视觉转写流水线（并发 `1`、`MAX_VISION_PDF_PAGES = 50` 截断与优雅降级）

**Files:**
- Create: `dsh-plugin-huaanwork/src/huaanwork-host/knowledge/vision.ts`
- Create: `dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-vision.spec.ts`

**Interfaces:**
```ts
export interface VisionTranscribeInput {
  readonly kbId: string
  readonly relPath: string
  readonly extractConfigHash: string
  readonly maxDocTextBytes: number
  readonly visionWork: ExtractionVisionWork
  readonly visionConfig: ResolvedVisionConfig
  readonly allowNetwork: boolean
  readonly maxVisionPdfPages?: number
  readonly signal?: AbortSignal
}

export interface VisionTranscribeResult {
  readonly format: string
  readonly extractMode: 'text' | 'vision' | 'mixed' | 'none'
  readonly extractConfigHash: string
  readonly status: 'indexed' | 'partial' | 'skipped' | 'error'
  readonly statusReason?: string
  readonly sections: readonly ExtractedSection[]
  readonly chunks: readonly ChunkDraft[]
  readonly truncated: boolean
  readonly totalPages?: number
  readonly parsedPages?: number
  readonly transcribedVisionPages: number
  readonly warning?: string
}

export interface VisionTranscriber {
  transcribe(input: VisionTranscribeInput): Promise<VisionTranscribeResult>
  dispose(): Promise<void>
}
export function createKnowledgeVisionTranscriber(opts: {
  readonly getKnowledgeNative: () => KnowledgeNativeCapability | undefined
  readonly fetchImpl?: typeof fetch
  readonly requestTimeoutMs?: number
}): VisionTranscriber
```

- [ ] **Step 1: 编写失败测试**

创建 `tests/huaanwork-host/knowledge-vision.spec.ts`：
1. 独立图片（`.png` / `.jpg` / `.webp`）：先调 `knowledgeNative.scaleImageForVision({ maxEdgePx: 1568 }, signal)`，再调 OpenAI `/chat/completions`（含 `image_url` data URL），返回 `extractMode: 'vision'`, `status: 'indexed'`, section `{ kind: 'image' }` 并完成切片；
2. PDF 嵌图直取优先：当 `visionPages` 带有 `embeddedImage` 时，只调 `scaleImageForVision`，**绝不调** `renderPdfPages`；
3. PDF 离屏批量渲染（1–3 页/批）：5 页纯矢量/扫描 PDF 按 `[1,2,3]`、`[4,5]` 两批调用 `renderPdfPages`；另测 7 页且 `maxVisionPdfPages = 7` 时按 `[1,2,3]`、`[4,5,6]`、`[7]` 三批。不要把 5 页写成上面这三批；
4. **`MAX_VISION_PDF_PAGES` 硬截断**：注入 `maxVisionPdfPages = 2` 处理 5 页扫描 PDF，断言仅转写前 2 页，返回 `status: 'partial'`, `statusReason: 'vision-page-limit'`, `parsedPages: 2`, `totalPages: 5`；混合 PDF（1 页文字 + 3 页扫描）注入 `maxVisionPdfPages = 2` 后返回 `extractMode: 'mixed'`, `status: 'partial'`, `statusReason: 'vision-page-limit'`, `parsedPages: 3`（1 文字 + 2 视觉）, `totalPages: 4`；
5. **并发 `1` 串行验证**：同时投递 3 个视觉转写任务，记录并发高水位线严格 `=== 1`；
6. **降级、失败映射与脱敏（I-4）**：
   - `knowledgeNative` 缺失或无 `scaleImageForVision`/`renderPdfPages` → 图片返回 `skipped: 'vision-native-unavailable'`，混合 PDF 保留文字页返回 `partial: 'vision-native-unavailable'`；
   - `allowNetwork: false` 且公网模型（或重定向 `redirect-blocked`）→ 图片 `skipped: 'vision-network-blocked'`、混合 PDF 保留文字页 `partial: 'vision-network-blocked'`；
   - **I-4 `vision-failed` 判别矩阵**：模型返回 HTTP 500（含密钥/响应体）、请求超时（`timeout`）、非法 JSON 或空 `choices` → 独立图片产出 `skipped: 'vision-failed'`、混合 PDF 保留文字页产出 `partial: 'vision-failed'`，且 `warning` 经 `maskSecrets()` 脱敏、不含原始 HTTP 响应体；
   - **I-3 配套指纹约束**：当 `transcribedVisionPages === 0` 且因上述瞬态原因降级时，结果的 `extractConfigHash` 为非视觉基准指纹 `computeExtractConfigHash({ visionEnabled: false })`；
   - `AbortSignal` 或 `dispose()` 立即中止在途等待（不落地失败状态）；
7. **单文档 fail-fast 回归（N-10）**：5 页扫描 PDF 在第 1 页遇到 `network-blocked`、`redirect-blocked`、`network-error`（如 `ECONNREFUSED`）、`vision-native-unavailable` 或致命 HTTP 错（500/401/403/404）/超时后立即中止剩余页面，断言模型请求总数严格 `=== 1`（绝不向死端点连打 50 次）；若前 1 页成功、第 2 页失败则停止后续 3 页并按 `partial` 返回已成功页。
8. **切片截断判别（S5-I-1）**：纯扫描 PDF **全部视觉页成功**但注入小 `maxDocTextBytes` 使切片器 `truncated: true` → 断言 `status: 'partial'`、`statusReason: 'text-truncated'`（**不是** `indexed`）、`extractMode: 'vision'`；混合 PDF 在同一注入下断言同一原因；独立图片同一注入下同样断言。再断言三档优先级：「视觉页失败 + 切片截断」保留失败原因（`vision-failed` 等）；「已因页数上限落 `partial: 'vision-page-limit'` + 切片截断」**必须被改写**为 `text-truncated`（第二档，注入 `maxVisionPdfPages = 2` 且小 `maxDocTextBytes` 同时触顶）；「仅页数上限、未切片截断」仍落 `vision-page-limit`。**不得**写「10 MB 截断」的可达性断言（视觉路径不可达，见 Step 3.6）。

- [ ] **Step 2: 运行测试确认失败**

Run: `corepack yarn workspace dsh-plugin-huaanwork test tests/huaanwork-host/knowledge-vision.spec.ts`
Expected: FAIL。

- [ ] **Step 3: 实现 `vision.ts`**

要点：
1. 全局 Promise 队列维持严格并发 `1`；`dispose()` 置标志并中止内部 `AbortController` 集合后**立即返回，绝不 await 在途 `renderPdfPages`/HTTP 请求**（hy4-2-N-4：在途任务经 abort 信号自行收敛、不落地 DB，否则击穿 `host.dispose()` 的 950 ms 退场预算）；遭遇 `aborted` 时立即停止并不落地失败文档行（由调用方决定中止/回滚）。
2. 规范化 OpenAI 兼容 endpoint：`${base_url.replace(/\/+$/u, '')}/chat/completions`，`Authorization` 仅在 `api_key.trim() !== ''` 时附带；向 `scaleImageForVision` / `renderPdfPages` / `knowledgeHttpFetch` 统一透传联合取消信号。
3. 响应解析只读取 `choices[0].message.content`（字符串或 `type === 'text'` 数组段拼接；JSON 解析失败或内容为空视为 `'vision-failed'`），通过 `knowledgeHttpFetch` 的 `maxResponseBytes = 512 * 1024` 限制，失败消息经 `maskSecrets()` 且不含原始 HTTP 响应体。
4. **失败→状态映射表（I-4）与单文档 fail-fast（N-10）**：
   - **单文档 fail-fast**：同一文档内任一视觉页遇到 `vision-native-unavailable`、`network-blocked` / `redirect-blocked`（`vision-network-blocked`）、`network-error`（连接失败，如 `ECONNREFUSED`；状态仍映射为 `vision-failed`）、致命 HTTP 错（`401` / `403` / `404` / `5xx`）或请求超时（`timeout`）时立即中止该文档剩余视觉页，绝不循环打满 50 次；
   - **独立图片**：成功 → `indexed`（`extractMode: 'vision'`, `transcribedVisionPages: 1`）；`knowledgeNative` 不可用 → `skipped: 'vision-native-unavailable'`；`network-blocked` / `redirect-blocked` → `skipped: 'vision-network-blocked'`；HTTP 错 / 超时 / 网络错误 / 非法 JSON / 空文本 / 离屏异常 → `skipped: 'vision-failed'`；
   - **纯扫描 PDF（0 文字页）**：全部视觉页成功且未触字符/切片上限 → `indexed`（`extractMode: 'vision'`）；未报错且切片截断 → `partial: 'text-truncated'`（S5-I-1：即便同时触页数上限也以此为准，口径与下面混合路径完全一致，纯扫描路径绝不因「视觉全成功」就漏报文本截断）；未报错且仅触 `maxVisionPdfPages` → `partial: 'vision-page-limit'`；`transcribedVisionPages === 0` 且遇上述三类失败 → `skipped` 对应原因（`vision-native-unavailable` / `vision-network-blocked` / `vision-failed`）；部分页已转写后遇错 → `partial` 对应原因且 `parsedPages = transcribedVisionPages`；
   - **混合 PDF（文字页 > 0）**：视觉页全成功且未触上限 → `indexed`（`extractMode: 'mixed'`）；已转写页遇错 → 保留文字页及已转写视觉页、`extractMode: 'mixed'`、`status: 'partial'`、对应失败原因；未报错且切片截断 → `partial: 'text-truncated'`（同时触页数上限时仍以此为准），未报错且仅触 `maxVisionPdfPages` → `partial: 'vision-page-limit'`；
   - **0 视觉页降级基准指纹**：只要 `transcribedVisionPages === 0` 且按 `vision-failed` / `vision-network-blocked` / `vision-native-unavailable` 降级，输出的 `extractConfigHash` 固定回退为 `computeExtractConfigHash({ visionEnabled: false })`，确保与完整视觉指纹严格区分。
5. PDF 按页码升序合并 `textSections` 与转写成功的视觉页 `ExtractedSection`（`locator: { kind: 'page', page, mode: 'vision' }`），再经 `chunkExtractedDocument(doc, { maxTextBytes: maxDocTextBytes })` 切片。选项名是 `maxTextBytes`（`chunker.ts` 现有字段），不要把参数改名为 `maxDocTextBytes`。按 `exactOptionalPropertyTypes` 约束仅在有值时附带可选属性（`statusReason` / `parsedPages` / `totalPages` / `warning`）。
6. **切片截断统一提升（S5-I-1，全路径无例外）**：`chunkExtractedDocument`（`chunker.ts:138-186`）只返回 `{ chunks, truncated }`、**从不改 `status`**，提升是调用方职责——现码唯一先例是 `extraction-worker.ts:97-99`（`chunked.truncated && doc.status === 'indexed'` → `partial: 'text-truncated'`）。因此提升条件按映射结果分**三档，无例外**（S5-I-1 残留修正：不得写成「仅 `indexed` 才提升」，那会与下面的优先级自相矛盾）：
   - `indexed` + `truncated` → `partial: 'text-truncated'`；
   - `partial: 'vision-page-limit'` + `truncated` → **改写**为 `partial: 'text-truncated'`（页数上限与切片截断同时命中时切片截断优先，与上面第 4 条两条 PDF 路径「同时触顶仍以切片截断为准」的口径一致）；
   - 已因**失败原因**落 `partial` / `skipped`（`vision-failed` / `vision-network-blocked` / `vision-native-unavailable`）→ **保留失败原因**，不被 `text-truncated` 覆盖。
   - 即优先级 **失败原因 > `text-truncated` > `vision-page-limit`**，沿用第 4 条既有口径，不新增裁定。任何情况下都绝不把 `indexed` 留在截断结果上。
   - **可达性口径（评审 §19.1 实测，写测试时不得夸大）**：`MAX_VISION_PDF_PAGES = 50` 是硬常量、无设置项，500 片上限需 ≈≥7,000 字/页持续 50 页（实测 8,000 字/页 → 500 片 `truncated`、1,138,329 B；6,000 字/页 → 450 片未截断）；**10 MB 分支在视觉路径不可达**（500 片 × `CHUNK_MAX_CHARS = 800` 上界 ≈1.6 MB，永远先触 500 片）。判别测试经 `maxDocTextBytes` 测试缝注入小预算，不得声称 10 MB 可达。
   - **为什么必须修**：规格 D19 明写 `text-truncated` **不纳入** `retrySkipped`，漏报文档会同时「显示完整索引 + 不进 §9.4 截断汇总 + 不能补跑」，属静默内容丢失。

- [ ] **Step 4: 运行测试并做 TypeScript 检查**

Run: `corepack yarn workspace dsh-plugin-huaanwork test tests/huaanwork-host/knowledge-vision.spec.ts && corepack yarn workspace dsh-plugin-huaanwork typecheck`
Expected: PASS。

- [ ] **Step 5: 提交 Task 5**

```bash
git add dsh-plugin-huaanwork/src/huaanwork-host/knowledge/vision.ts dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-vision.spec.ts
git commit -m "feat(knowledge): implement serial conditional vision transcription pipeline"
```

---

### Task 6: `extract_config_hash` 漂移统计、`knowledge.retrySkipped` 补跑闭环（路由 `108 → 109`）与维护页 UI

**Files:**
- Modify: `dsh-plugin-huaanwork/src/huaanwork-host/knowledge/types.ts:59-68,242-251`（`KnowledgeErrorCode` 增 `knowledge-vision-disabled`；`KnowledgeBaseStats` 增可选 `retryableSkippedDocs?: number`；`storage-db.ts` 与 `ZERO_STATS` 恒填整数 `>= 0`，避免破坏既有测试桩）
- Modify: `dsh-plugin-huaanwork/src/huaanwork-host/knowledge/storage-db.ts`、`storage-protocol.ts`、`storage-worker.ts`、`storage-client.ts`
- Modify: `dsh-plugin-huaanwork/src/huaanwork-host/knowledge/sync-engine.ts`
- Modify: `dsh-plugin-huaanwork/src/huaanwork-host/knowledge/host.ts`
- Modify: `dsh-plugin-huaanwork/src/huaanwork-host/index.ts` & `routes.ts:733-759`
- Modify: `dsh-plugin-huaanwork/src/huaanwork-host/knowledge-routes.ts`
- Modify: `dsh-plugin-huaanwork/src/client-huaanwork/api.ts`
- Modify: `dsh-plugin-huaanwork/src/client-huaanwork/rpc-types.ts`（`KnowledgeBaseStatsWire` 增 `retryableSkippedDocs?: number`）
- Modify: `dsh-plugin-huaanwork/src/client-huaanwork/KnowledgeBaseView.tsx` & `logic/knowledgeLogic.ts`
- Modify: `dsh-plugin-huaanwork/tests/huaanwork-host/routes.spec.ts`、`tests/client-huaanwork/api.spec.ts`、`tests/huaanwork-host/route-contract.spec.ts`、`tests/huaanwork-host/knowledge-organizer.spec.ts`
- Modify: `dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-routes.spec.ts`、`knowledge-storage.spec.ts`、`knowledge-sync-engine.spec.ts`、`tests/client-huaanwork/KnowledgeBaseView.spec.tsx`

- [ ] **Step 1: 写失败测试（主链路接线、统计、`retrySkipped` 闭环、不悄悄重跑红线、`109` 路由契约与 UI）**

1. `tests/huaanwork-host/knowledge-storage.spec.ts` / `knowledge-sync-engine.spec.ts`：
   - **普通同步幸福路径 + 关闭降级 + 重建保留（I-1）**：
     - 开启视觉时入库新扫描 PDF 与图片，经普通 `syncNow` 直接走 `visionWork → visionTranscriber.transcribe` 落库为 `status: 'indexed'` 且可被 FTS 检索；
     - 关闭视觉时入库新扫描 PDF 与图片落 `skipped: 'needs-vision'`；
     - 开启视觉时对已索引扫描件执行 `rebuildIndex`，保留视觉转写结果而不退回 `skipped`；
     - **页数字段端到端（hy4-2-I-1）**：注入 `maxVisionPdfPages = 2` 入库 5 页扫描 PDF，`syncNow` 后经 `knowledge.docs` 断言 `parsedPages === 2, totalPages === 5`（而非提取层的 `0/5`）；全转 5 页扫描 PDF 断言 `5/5`；`rebuildIndex` 路径对这两组值同样断言；
     - **重建 staging 不得误继承整理指纹（S5-I-3）**：先入库 2 页 `indexed` 扫描 PDF 并经 `markOrganizedAtomic` 标记整理（`wiki/docs/<docId>.md` 为可继承的非空常规文件），再在**同 `sha256` + 同 `extract_config_hash`** 下以 `partial: 'vision-failed'` + `parsedPages: 1` 走 `rebuildIndex`；断言新库 `organized_sha256 === null`（而非 `'same-sha'`）、`doc_id` 与 `wiki_note_path` 仍保留。四个字段各造一组变化（`status` / `status_reason` / `extract_mode` / `parsed_pages`）分别断言不继承；四项全同则仍继承（保守回归，不得把既有继承能力一并砍掉）。普通同步路径经 `planForExistingDocument` 的同一组断言同样覆盖。
   - **核心红线 + 重绑/云占位豁免（I-6）**：
     - 视觉关闭时入库 `scan.pdf`（`skipped: 'needs-vision'`）与 `photo.png`（`skipped: 'needs-vision'`）；开启视觉使 `extractConfigHash` 变化后，执行常规 `syncNow` 且文件 `size + mtimeMs` 未变：**不会**自动重跑视觉，`retryableSkippedDocs === 2`；
     - 在同一指纹漂移下执行 `rebindSourceDir` 仍按 M2-1 §6.4 裁定重提配置漂移行并保留 `doc_id`（云占位水合例外亦保持生效）；
   - **补跑闭环与瞬态恢复（I-3 / I-10 / I-11 / R-1 选 B）**：
     - 执行 `retrySkipped(kbId)`（`await done`）：两份文档均绕过 `mtime+size` 缓存重跑并更新为新 `extract_config_hash` 与 `status: 'indexed'`，随后 `retryableSkippedDocs === 0`；
     - 注入 `maxVisionPdfPages: 2 → 4` 变更配置指纹后，原 `statusReason === 'vision-page-limit'` 截断文档同样计入 `retryableSkippedDocs` 并在 `retrySkipped` 后补齐到第 4 页；
     - **I-3 瞬态失败回归**：当前视觉指纹下 `allow_network: false` 产出 `vision-network-blocked`（混合 PDF 先被阶段 2 标记 `organized_sha256`），开启 `allow_network: true` + `notifySettingsChanged()` 后（即便指纹四输入未变）`retryableSkippedDocs === 1`；`retrySkipped` 成功后变为 `indexed`、`organized_sha256 === null`（重新进入待整理）、`retryableSkippedDocs === 0`；
     - **R-1 选 B 排他回归**：纯文字 `text-truncated` 与混合 `text-truncated` 文档均**不**计入 `retryableSkippedDocs`，也不被 `retrySkipped` 选中；
     - **表外图片**：`.gif` / `.tif` / `.heic` 入库为 `unsupported-format`，不计入 `retryableSkippedDocs`。此前若已以 `needs-vision` 落库，`retrySkipped` 重提取后改写成 `unsupported-format`，随后计数不再包含它们；
     - **生命周期并发与取消（I-10 / I-11）**：`retrySkipped` 进行中并发 `sync`/`rebuild`/`update(sourceDir)` 返回 `knowledge-base-busy`；`retrySkipped` 启动先走 `stopSequence` 取消在途整理与旧提取；调用 `cancelRetrySkipped(kbId)` 中止在途补跑并返回。
     - **拒绝码回归（hy4-N-2）**：`retrySkipped` 在 `visionEnabled === false` 时抛 `knowledge-vision-disabled`、维护锁占用时抛 `knowledge-base-busy`、未注册库抛 `knowledge-base-not-found`、删除中抛 `knowledge-base-deleting`；路由层 `knowledge-vision-disabled` 映射 HTTP `409`；`HUMANIZED_KNOWLEDGE_ERRORS` 对该码展示可读中文而非裸码。
     - **解锁后实际进入整理（S5-I-2）**：库置 `watchPaused: true`（排除周期对账自愈）且无其它库活动，混合 PDF 先被阶段 2 标记 `organized_sha256`，再经 `retrySkipped` 补跑成功；`await done` 后断言 `organized_sha256 === null` **且**整理评估真的为该库开过批（`listOrganizeCandidates` 在通知时刻已不含 `maintainingIds`，organizer 实际 admit），而不是只断言指纹被清空。反向回归：把通知刻意放回维护期内，该测试必须变红。
     - **单文件失败隔离（S5-I-4）**：3 份候选中第 1 份 `pool.extractFile` 返回 `!ok`（分别注入 `record-error` / `record-too-large` / `skip` / `retryable` 四类），断言后 2 份仍被处理并落 `indexed`，第 1 份按分类落 `error` / `skipped` / 不写行 / 不写 error 行，且 `file_error`/`file_skipped` 告警事件可见；注入 `aborted` 时整批停止且不落失败行。再注入「写库抛错」断言同样只隔离该份。
     - **后台拒绝被消费 + 整批失败真的可见（S5-I-4）**：让后台序列在单文件隔离之外整批抛错（如 `abortAndDrainKb` 或事件落盘失败），断言：① 路由仍先返回 `{ accepted: true, queuedCount }`；② host 侧 `console.warn` 收到脱敏消息（不含密钥/上游正文）；③ `maintainingIds` 已摘除（后续 `sync` 不再 `knowledge-base-busy`）；④ **无未处理拒绝**（测试进程 `unhandledRejection` 计数为 0）；⑤ `knowledge/changed` 摘要的 `state.lastError` 非空且已脱敏；⑥ 经 `knowledge.events` 以 `filter: 'alerts'` 能读到该条 `file_error`（`level: 'error'`、无 `relPath`、`summary` 含「补全扫描件失败」）。⑤⑥ 缺一即判红——只断言日志/锁/计数会漏掉「用户看不到失败」这个本体。
2. 4 处路由契约测试 + `knowledge-routes.spec.ts`：
   - `ROUTE_TABLE` 与 `ROUTES` 从 `108` 增至 `109`（不新增取消路由，**不**加入 `LONG_RUNNING_METHODS`），新增 `knowledge.retrySkipped` (`POST /huaanwork/knowledge/retrySkipped`)，支持 `{ id, cancel?: boolean }`，必含返回键 `['accepted', 'queuedCount']`。
3. `tests/client-huaanwork/KnowledgeBaseView.spec.tsx`：
   - 当 `kb.stats.retryableSkippedDocs === 3` 时页面渲染按钮 `补全此前跳过或截断的扫描件（3 份）` 及 R-1 选 B 辅助提示（明确仅补跑未开视觉/失败/超 50 页扫描件，超 10 MB/500 片文本上限需走重建索引），点击触发 `rpcCall('knowledge.retrySkipped', { id })`；补跑进行中可触发 `{ id, cancel: true }`；为 `0` 或未提供时不显示；
   - 校验 `docReasonLabel` 对 6 个视觉原因与 M2-1 全部 13 个 `LEGACY_OFFICE_STATUS_REASONS`（`legacy-doc-file-coordinates`、`legacy-doc-headers-footers-unsupported`、`legacy-doc-fastsave-unsupported`、`legacy-doc-version-unsupported`、`legacy-doc-unsupported`、`legacy-xls-biff5-unsupported`、`legacy-xls-unsupported`、`legacy-ppt-incremental-unsupported`、`legacy-ppt-unsupported`、`legacy-office-container-mismatch`、`encrypted`、`corrupt-ole2`、`text-truncated`）均展示可读中文文案而非裸机器常量。6 个视觉原因是 `needs-vision`（「未开启视觉转写，该图片或扫描件已跳过」）、`partial-needs-vision`（「文字页已入库，扫描页因未开启视觉转写而跳过」）、`vision-page-limit`、`vision-native-unavailable`、`vision-network-blocked`、`vision-failed`。并**精确断言** `legacy-doc-headers-footers-unsupported` 文案表达「页眉页脚/文本框等辅助内容可能未完整提取，正文仍保留」（不新增第 14 个原因码）。

- [ ] **Step 2: 运行测试确认失败**

Run: `corepack yarn workspace dsh-plugin-huaanwork test tests/huaanwork-host/knowledge-storage.spec.ts tests/huaanwork-host/knowledge-sync-engine.spec.ts tests/huaanwork-host/knowledge-routes.spec.ts tests/huaanwork-host/route-contract.spec.ts tests/client-huaanwork/KnowledgeBaseView.spec.tsx`
Expected: FAIL。

- [ ] **Step 3: 实现存储查询、同步引擎补跑、宿主接线、路由与 UI**

1. `storage-db.ts`（`getStats:1092`、`listRetryableSkippedDocs` & `planForExistingDocument:698`）：
   - `getStats(db, opts?: { currentExtractConfigHash?: string; visionEnabled?: boolean })`：当 `visionEnabled === true && currentExtractConfigHash` 给出时，统计满足以下**两段联合条件**的文档数作为 `retryableSkippedDocs`：
     - **视觉漂移门控组**：`extract_config_hash <> ? AND status IN ('skipped', 'partial') AND status_reason IN ('needs-vision', 'partial-needs-vision', 'vision-page-limit')`；
     - **瞬态可恢复失败组**（**不受 `extract_config_hash <> ?` 门控**，仍受 `visionEnabled === true` 门控，I-3）：`status IN ('skipped', 'partial') AND status_reason IN ('vision-failed', 'vision-native-unavailable', 'vision-network-blocked')`。
     - 严格排除 `text-truncated`（R-1 选 B）与损坏/不支持的旧版办公文件（M2-1 边界）。
   - `listRetryableSkippedDocs(db, currentExtractConfigHash, visionEnabled)` 复用同一 SQL 条件返回 `DocumentRecordSummary[]`。
   - **二阶坑加固（`storage-db.ts:698/715` `planForExistingDocument()` 的 `sameContent`）**：`sameContent` 除比较 `sha256` 与 `extract_config_hash` 外，必须同时检查 `status`、`status_reason`、`extract_mode`、`parsed_pages` 均未变化（即 `text(row['status']) === input.status && textOrNull(row['status_reason']) === (input.statusReason ?? null) && text(row['extract_mode']) === input.extractMode && integerOrNull(row['parsed_pages']) === (input.parsedPages ?? null)`），防止混合 PDF 从瞬态视觉失败恢复为完整转写时误沿用旧 `organized_sha256` 跳过阶段 2 重整理。
   - **重建 staging 继承同口径加固（S5-I-3，`storage-db.ts:250-255` / `1332` / `1513-1518`）**：上一条只加固普通路径，**重建 staging 是独立代码路径且现码更弱**——`RebuildSnapshotDoc`（`250-255`）只带 `docId` / `wikiNotePath` / `organizedSha256` / `extractConfigHash`，`readSnapshotFromDb` 的 SELECT（`1332`）也没取内容列，于是 `1513-1518` 的继承判定只比 sha + 配置指纹 + Wiki 卡片有效性。必须三处一起改：`RebuildSnapshotDoc` 补 `status` / `statusReason` / `extractMode` / `parsedPages` 四字段、SELECT 补 `status, status_reason, extract_mode, parsed_pages`、继承判定与上面 `sameContent` **逐条同口径**（四项任一变化即 `organizedSha256 = null`）。评审 §19.3 已用真实临时 SQLite 复现：同 sha / 同配置指纹下以 `partial: 'vision-failed'` + `parsedPages: 1` 提交 staging，仍继承 `organized_sha256 = 'same-sha'`，导致内容减少却跳过阶段 2 重整理、Wiki 保留过期结论。
2. `sync-engine.ts`：
   - 接收 `getExtractContext: () => { extractConfigHash: string; visionEnabled: boolean; allowNetwork: boolean; visionConfig: ResolvedVisionConfig; maxVisionPdfPages: number }` 与 `visionTranscriber`；
   - **迁移全部 5 处无参 `computeExtractConfigHash()`**（I-2）：将 `L712`（`skippedInput`）、`L729`（`errorInput`）、`L814`（`hashProbe`）、`L918`（`planReconcile` 重绑）、`L1139`（`caseRenames` 重绑）全部改为读取 `getExtractContext().extractConfigHash`；
   - **普通同步 `prepareFile` 接线（I-1，`sync-engine.ts:757-861`）**：向 `pool.extractFile` 透传 `{ extractConfigHash, visionEnabled, maxVisionPdfPages }`；当返回 `extracted.visionWork !== undefined && ctx.visionEnabled` 时，调用 `visionTranscriber.transcribe(...)`（调用前后复核 `runtime.epoch === epoch && isRuntimeLive(runtime)`，若中止返回 `{ kind: 'aborted' }`），以转写结果写 `storage.upsertDocument`，**`parsedPages`/`totalPages` 必须取 `transcribed.parsedPages`/`transcribed.totalPages`**（hy4-2-I-1：仅无 `visionWork` 的纯提取路径才回退 `extracted.doc` 页数字段；照现码 `extracted.doc.parsedPages` 惯性会把扫描页写成 `0/N`）；
   - **重建索引 `rebuildIndex` 接线（I-1，`sync-engine.ts:1711-1777`）**：向 `pool.extractFile` 透传 `{ extractConfigHash, visionEnabled, maxVisionPdfPages }`，并在有 `visionWork` 且 `ctx.visionEnabled` 时调用 `visionTranscriber.transcribe(...)` 写入 `storage.upsertRebuildDocument`，**页数字段同样取转写结果**（hy4-2-I-1，口径同 `prepareFile`）；
   - **普通对账路径守则（I-6）**：`planReconcile` 对常规触发保持 `size + mtimeMs` 短路，**显式保留** `L903-917`（云占位水合）与 `L918-925` / `L1138-1139`（`trigger === 'rebind'` 配置漂移重提分支）；
   - **实现 `retrySkipped(kbId)` 与 `cancelRetrySkipped(kbId)`（I-10 / I-11）**：
     - **拒绝语义钉死（hy4-N-2）**：未注册库抛 `knowledge-base-not-found`；删除中抛 `knowledge-base-deleting`；维护锁占用抛 `knowledge-base-busy`；`wiki-reset-pending` / `index-error` 恢复态抛对应相位码（对齐 `host.ts:371-384,1012-1013` 既有门禁）；`visionEnabled !== true` 抛新码 `knowledge-vision-disabled`（加入 `types.ts` 的 `KnowledgeErrorCode` 与 `knowledge-routes.ts` 的 `KNOWLEDGE_ERROR_STATUS`，映射 `409`）。校验通过后先读取 `listRetryableSkippedDocs(...)`；若为空立即返回 `{ queuedCount: 0, done: Promise.resolve() }`；
     - 同步获取维护锁（`acquireLifecycleLock(kbId, 'maintain')`）并创建每库 `retryAbortController`，立即返回 `{ queuedCount, done }` 供路由非阻塞受理与单测 `await done`；
     - 后台 `done` 序列：置 `runtime.maintaining = true` → 执行共享 `stopSequence(runtime)`（`epoch += 1`、停 Watcher、清防抖/dirty、取消整理、`abortAndDrainKb`、等 `runtime.chain`）→ 挂入 `runtime.chain` → 置 `runtime.phase = 'syncing'`、`runtime.progress = { completed: 0, total }` 推状态帧 → 逐条绕过 `mtime+size` 缓存重跑 `pool.extractFile(..., retrySignal)`；**仅当**结果带 `visionWork` 时才调用 `visionTranscriber.transcribe(..., retrySignal)`，否则按提取结果写库（已落库的 `.gif` 等会从 `needs-vision` 改写成 `unsupported-format`）；转写路径写库的 `parsedPages`/`totalPages` 同样取转写结果（hy4-2-I-1，口径同 `prepareFile`）→ 写库前复核 `runtime.epoch === runEpoch && !retrySignal.aborted && isRuntimeLive(runtime)` → 用**既有** `sync_completed` 事件写补跑汇总（含成功/跳过/失败计数）；`finally` 清除 `progress`、`maintaining = false`、释放锁、恢复 Watcher 与相位并推最新状态帧；
     - **单文件失败隔离（S5-I-4，规格 §2.3「单文件失败隔离」）**：`pool.extractFile()` 返回 `!ok` 时**必须**复用普通路径 `sync-engine.ts:823-838` 的 `classifyFailure(reason)` 口径，绝不把首份失败升级成整批中断——`aborted` → 停止整批并按取消收尾（不落失败行）；`record-too-large` → 写 `skipped` 行后 `continue`；`skip`（越界符号链接/环/非普通文件）→ 只记告警、不写 documents、`continue`；`record-error` → 写 `error` 行后 `continue`；`retryable`（`inode-replaced`）→ 不写 error 行、`continue` 留给下次同步。写库自身抛错同样按单文件隔离：记 `file_error` 告警事件后继续下一份，绝不 `throw` 出循环。每份失败都要进 `alertEvents` 并经现有 `appendRuntimeEvent` 落盘，用户可见。
     - **整批失败的引擎侧收口（S5-I-4 残留，用户可见性唯一落点）**：单文件隔离之后仍可能整批抛错（`abortAndDrainKb`、事件落盘、Storage 通道等基础设施失败）。后台序列的 `catch` 必须依次做四件事，**缺一即用户看不到失败**：① `runtime.lastError = maskSecrets(describeError(error))`（`runtime` 是引擎私有状态，host 无权写；先例 `rebuildIndex` 的 `sync-engine.ts:1846`，`describeError` 是本模块私有助手 `sync-engine.ts:238`，`maskSecrets` 需按 `events.ts:22` 先例从 `'../../mask-secrets.ts'` 新增导入）；② 追加**既有** `file_error` 事件（`level: 'error'`、**不带 `relPath`**、`summary` 写明「补全扫描件失败：<脱敏原因>」）；③ `notifyStateChanged(runtime)`（`sync-engine.ts:335`）推状态帧；④ 再 rethrow 交 host 的 `.catch()` 消费（Step 3.3）。`finally` 的解锁/恢复相位/推帧保持不变。
       - **为什么只写 `lastError` 不够（评审 §22 实测）**：`lastError` 虽在 `KnowledgeBaseStateWire`（`rpc-types.ts:777`）上并由 `getState`（`sync-engine.ts:1979`）透传，但 `src/client-huaanwork/` **零消费者**——没有任何组件读它。整理事件页才是真实可见面：渲染 `record.summary` + 级别徽标（`KnowledgeBaseView.tsx:1305-1312`），`relPath` 可选。
       - **为什么用 `file_error` 而不是 `sync_completed` 或新种类**：`EVENT_FILTERS`（`events.ts:55-74`）按**种类**而非级别分胶囊，`sync_completed` 只映射 `['sync']`，即便 `level: 'error'` 也进不了「告警与错误」；`file_error` 映射 `['alerts']` 且 `relPath` 可选，是既有 19 种里唯一非操作专属的告警位。新增 `retry_failed` 需同时改 `types.ts:72-91` 封闭联合、`EVENT_FILTERS` 的编译期全覆盖锁、`rpc-types.ts` 线上联合与契约测试，超出本轮最小修法，**不做**。
       - `lastError` 沿用现码语义：全仓无清空点（`sync-engine.ts` 14 处写入、零处置 `undefined`），本任务不新增清空逻辑。
     - **整理通知必须在解锁之后（S5-I-2）**：后台序列**绝不**在 `runtime.maintaining === true` / 维护锁未释放期间调 `onIndexCommitted(kbId)`。现码 `host.listOrganizeCandidates`（`host.ts:1037`）同步跳过 `maintainingIds`，`organizer.scheduleEvaluate`（`organizer.ts:962/973`）拿到空候选后**不自行重试**（仅 `621` 零进展退避与 `954` 批后 `scheduleNext` 两处自排期，都要求先有 claim），通知会被静默吞掉。正确模式已存在于 `host.rebuildIndex`：`engine.rebuildIndex` 全程不调 `onIndexCommitted`，由 host 在 `finally` 的 `maintainingIds.delete(kbId)`（`host.ts:902`）**之后**才 `notifyOrganizerPending(kbId)`（`host.ts:913`）。`retrySkipped` 照抄该模式，通知点见 Step 3.3。
       - 影响面边界（评审 §19.2 实测）：`notifyPending` 是全局排期（`index.ts:380` 忽略 `kbId` 扫全注册表），任一其它库提交/手动整理/用户队列排空都会顺带救回；未暂停监听的库还会在下次周期对账自愈（`canRunBackgroundSync` 排除 `watchPaused`，`sync-engine.ts:444-449`）。因此漏通知的永久丢失面是**单库 + 暂停监听（或源不可用）+ 无其它整理活动**——正是「暂停监听后安全移动目录再补跑」的主用例。
     - `cancelRetrySkipped(kbId)` 中止该库 `retryAbortController` 并调用 `pool.abortAndDrainKb(kbId)`；`engine.dispose()` 同步中止全部 `retryAbortController` 并并行调用 `visionTranscriber.dispose()`（纳入 1 秒退场预算）。
3. `host.ts` / `index.ts` / `routes.ts`：
   - `dsh-plugin-huaanwork/src/huaanwork-host/index.ts:345` 向 `createKnowledgeHost(...)` 注入 `getKnowledgeNative: () => routeCtx.knowledgeNative` 与 `readSettings: () => readHuaanworkSettingsSync(config.profileDir)`；
   - `host.ts` 的 `KnowledgeHost` 增加 `notifySettingsChanged(): void`。该方法用当前 `computeSettingsExtractConfigHash(settings)` 与 `visionConfig.enabled` 重算 `statsCache` 并推 `knowledge/changed`。`routes.ts` 只调用它，不在路由里重算。创建 `visionTranscriber = createKnowledgeVisionTranscriber({ getKnowledgeNative })` 并注入 `createKnowledgeSyncEngine`，同时把 `visionTranscriber.dispose()` 并入 `host.dispose()` 的并行任务表（950 ms / 1 秒退场预算内）；`ZERO_STATS` 补 `retryableSkippedDocs: 0`，`refreshStats` 与 `retrySkipped` 传入当前 `computeSettingsExtractConfigHash(settings)` 与 `visionConfig.enabled`；
   - `host.retrySkipped(kbId)` 在同步段检查注册表/`deletingIds`/`maintainingIds` 与 `visionEnabled`（拒绝码按 Step 3.2 钉死语义）并调 `engine.retrySkipped(kbId)`（同时受 `maintainingIds` 门闩保护直至 `done` 落定），路由直接返回 `{ accepted: true, queuedCount }`；`host.cancelRetrySkipped(kbId)` 触发取消；
   - **后台 `done` 收口与解锁后通知（S5-I-2 / S5-I-4，照 `host.rebuildIndex:893-916` 模式）**：路由已先返回 `accepted: true`，`done` 的拒绝**必须**在 host 侧被消费，否则用户看不到失败且产生未处理拒绝（Desktop 的 uncaught-exception handler 保留该事件，`desktop-logger.ts:138-143`）。钉死写法与顺序：
     ```ts
     void done
       .catch((error: unknown) => {
         // 脱敏日志；绝不把已受理的补跑改判成路由失败
         console.warn(`[knowledge] retrySkipped background failed for ${kbId}: ${maskSecrets(String(error))}`)
       })
       .then(async () => {
         maintainingIds.delete(kbId)                 // 必须先摘门闩
         await refreshStats(kbId).catch(() => undefined)
         const phase = engine.getState(kbId)?.phase
         if (queuedCount > 0 && phase !== 'wiki-reset-pending' && phase !== 'index-error') {
           notifyOrganizerPending(kbId)              // 再通知整理，否则被候选筛吞掉
         }
         if (!disposed) notifyChanged(kbId)
       })
     ```
     日志用 `host.ts` 既有 `console.warn` 约定（该文件无 logger 注入，见 `host.ts:458/1386`），`maskSecrets` 从 `'../../mask-secrets.ts'` 导入（先例 `knowledge/events.ts:22`）；`describeError` 是各模块私有助手、未导出，不要在 host 里凭空调用。**host 侧只负责消费拒绝 + 摘门闩 + 通知，不负责错误落盘**：`runtime` 是引擎私有状态，整批失败的 `lastError`、告警事件与状态帧全部由 Step 3.2 的引擎 `catch` 写（见「整批失败的引擎侧收口」），host 这边写不进去也不该写。逐份失败经既有 `file_error` / `file_skipped` 事件可见；**不新增 `KnowledgeEventKind`**（`types.ts:72-91` 是封闭联合，`EVENT_FILTERS` 编译期锁全覆盖，新增会牵动线上联合与契约测试，超出本轮最小修法）。
     **`.catch()` 必须在 `.then()` 之前**：`void done.finally(() => maintainingIds.delete(...))` 会继续传播拒绝，等于没收口。`knowledge-routes.ts:333-335`（手动整理后台 `void background.catch(logger)`）是同类先例，但那条只需日志，本条还要摘门闩 + 通知，故用 `.catch().then()` 链。取消（`cancelRetrySkipped`）与 Host 退场同样走这条收口，不得泄漏 `maintainingIds`。
   - `routes.ts` 的 `settings.set` 在变更 `models`、`active_model_id`、`knowledge_vision_model_id`、`allow_network` 后调用 `getKnowledgeHost()?.notifySettingsChanged()`；
   - `knowledge-routes.ts` 注册 `knowledge.retrySkipped`（第 109 条，接受 `{ id, cancel?: boolean }` 并返回 `{ accepted, queuedCount }`）；`api.ts` 仅加入 `ROUTES`（**不**加入 `LONG_RUNNING_METHODS`），4 处契约测试全部更新为 **109**。
4. `KnowledgeBaseView.tsx` & `logic/knowledgeLogic.ts`：
   - `HUMANIZED_KNOWLEDGE_ERRORS` 补 `knowledge-vision-disabled` → 「未开启视觉转写，请先在设置中启用视觉模型」（`knowledge-base-busy` 已在 `knowledgeLogic.ts:77` 存在，无需重复添加）；
   - `docReasonLabel` 同时覆盖 **6 个视觉原因**与 **M2-1 全部 13 个旧版 Office `statusReason`**（`legacy-doc-file-coordinates` / `legacy-doc-headers-footers-unsupported` / `legacy-doc-fastsave-unsupported` / `legacy-doc-version-unsupported` / `legacy-doc-unsupported` / `legacy-xls-biff5-unsupported` / `legacy-xls-unsupported` / `legacy-ppt-incremental-unsupported` / `legacy-ppt-unsupported` / `legacy-office-container-mismatch` / `encrypted` / `corrupt-ole2` / `text-truncated`），对照 M2-0 报告 §E 展示清晰中文说明而非裸机器码。视觉原因里 `needs-vision` 写「未开启视觉转写，该图片或扫描件已跳过」，`partial-needs-vision` 写「文字页已入库，扫描页因未开启视觉转写而跳过」，另外四个是 `vision-page-limit` / `vision-native-unavailable` / `vision-network-blocked` / `vision-failed`。其中 `legacy-doc-headers-footers-unsupported` 必须表达「页眉页脚/文本框等辅助内容可能未完整提取，正文仍保留」（不新增第 14 个原因码或暗示正文丢失）；
   - 详情头部在 `(active.stats.retryableSkippedDocs ?? 0) > 0` 时渲染提示条、按钮 `补全此前跳过或截断的扫描件（${active.stats.retryableSkippedDocs} 份）`、R-1 选 B 辅助说明（「仅补跑因未开视觉、视觉失败或超过 50 页上限跳过/截断的扫描件；超 10 MB / 500 片文本上限的文档请使用重建索引」），以及补跑进行中取消按钮（`rpcCall('knowledge.retrySkipped', { id, cancel: true })`）。

- [ ] **Step 4: 运行测试并做全工程类型检查**

Run: `corepack yarn workspace dsh-plugin-huaanwork test tests/huaanwork-host/knowledge-storage.spec.ts tests/huaanwork-host/knowledge-sync-engine.spec.ts tests/huaanwork-host/knowledge-routes.spec.ts tests/huaanwork-host/route-contract.spec.ts tests/huaanwork-host/routes.spec.ts tests/huaanwork-host/knowledge-organizer.spec.ts tests/client-huaanwork/api.spec.ts tests/client-huaanwork/KnowledgeBaseView.spec.tsx && corepack yarn workspace dsh-plugin-huaanwork typecheck`
Expected: PASS。

- [ ] **Step 5: 提交 Task 6**

```bash
git add dsh-plugin-huaanwork/src/huaanwork-host/knowledge/types.ts \
  dsh-plugin-huaanwork/src/huaanwork-host/knowledge/storage-db.ts \
  dsh-plugin-huaanwork/src/huaanwork-host/knowledge/storage-protocol.ts \
  dsh-plugin-huaanwork/src/huaanwork-host/knowledge/storage-worker.ts \
  dsh-plugin-huaanwork/src/huaanwork-host/knowledge/storage-client.ts \
  dsh-plugin-huaanwork/src/huaanwork-host/knowledge/sync-engine.ts \
  dsh-plugin-huaanwork/src/huaanwork-host/knowledge/host.ts \
  dsh-plugin-huaanwork/src/huaanwork-host/index.ts \
  dsh-plugin-huaanwork/src/huaanwork-host/routes.ts \
  dsh-plugin-huaanwork/src/huaanwork-host/knowledge-routes.ts \
  dsh-plugin-huaanwork/src/client-huaanwork/api.ts \
  dsh-plugin-huaanwork/src/client-huaanwork/rpc-types.ts \
  dsh-plugin-huaanwork/src/client-huaanwork/KnowledgeBaseView.tsx \
  dsh-plugin-huaanwork/src/client-huaanwork/logic/knowledgeLogic.ts \
  dsh-plugin-huaanwork/tests/huaanwork-host/routes.spec.ts \
  dsh-plugin-huaanwork/tests/client-huaanwork/api.spec.ts \
  dsh-plugin-huaanwork/tests/huaanwork-host/route-contract.spec.ts \
  dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-organizer.spec.ts \
  dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-routes.spec.ts \
  dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-storage.spec.ts \
  dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-sync-engine.spec.ts \
  dsh-plugin-huaanwork/tests/client-huaanwork/KnowledgeBaseView.spec.tsx
git commit -m "feat(knowledge): add extract_config_hash drift tracking and knowledge.retrySkipped loop"
```

---

### Task 7: M2-2 全仓无头门禁与打包/真机证据登记

- [ ] **Step 1: 顺序执行全仓无头检查**

```bash
env -u ELECTRON_RUN_AS_NODE corepack yarn check
git diff --check
```

Expected: 全部退出码 `0`（含 `verify:bundled` 与 `verify:licenses`；不与其它 `verify:aa` 任务并发）。

- [ ] **Step 2: 登记打包体积与真机验收证据状态（不伪造 PASS）**

- **打包闭包与体积检查（规格 §6.2）**：M2-2 零新增 npm 依赖（`verify:licenses` / `verify:notices` 平凡满足），但新增独立 IIFE `lib/knowledge-offscreen-renderer.js`（内联 `pdfjs-dist` JS 构建，不含全量静态 CMap/Wasm base64）。无头门禁须验证 `verify:bundled` / `verify:licenses` 通过；真实打包 `package:dir` 体积增量（`addedFiles <= 1,500`、`addedBytes <= 134,217,728`）在未实跑平台诚实标为 `PACKAGED-PENDING`（macOS 已于 2026-12-05 实测 `PASS`，见下文矩阵；Windows 仍 `PACKAGED-PENDING`）。

---

## Verification & Real-Machine Acceptance (M2-2)

- **无头门禁**：`corepack yarn workspace dsh-plugin-huaanwork typecheck`、`corepack yarn workspace dsh-plugin-huaanwork test`、`env -u ELECTRON_RUN_AS_NODE corepack yarn check`（含 `verify:bundled`、`verify:licenses`）全通过，零 `sharp` 运行时导入，离屏安全守卫与 `knowledge.retrySkipped` 109 路由契约全绿。
- **打包体积增量**：macOS `PASS`（2026-12-05 实测 `package:dir` + `measure.mjs compare` 对比 merge-base `6a19aaa158` 与候选 `a485304040`：`addedFiles = 25 <= 1,500`、`addedBytes = 13,399,597` B / `12.78 MiB <= 134,217,728` B、`netBytes = +9,377,994` B，零 `sharp`/`canvas` 增量、零新增原生依赖）；Windows 仍 `PACKAGED-PENDING`。
- **真机验收矩阵（规格 §11.2，按平台诚实标注；macOS 详细实证与截图清单见 `docs/superpowers/plans/2026-12-04-knowledge-base-m2-2-code-review.md` §八）**：

| 验收项 | macOS | Windows | 说明 |
| :--- | :--- | :--- | :--- |
| 1. 真实打包应用（`allow_network = true`）触发扫描 PDF 离屏渲染，`about:blank` + `createImageBitmap` + 抓包/代理确认零请求与分块注入内存平稳 | `PASS`（2026-12-05） | `PENDING` | Electron `44.0.0` 12 批压测 + `HuaAnWork.app` 实测 `6` 文件/`14` 分片/`13` 捕获全通过，`.webp` 透明回退保真，陷阱代理 `0` 命中、无持久化目录、RSS `148.23 -> 294.2 MB` |
| 2. 真实本地/局域网多模态模型（`.local`、RFC1918、公网各一）验证 `isLanEndpoint`、`1,568 px` 长边缩放、`.webp` 回退渲染与转写中文质量 | `PARTIAL`（2026-12-05） | `BLOCKED` / `PENDING` | 公网真实 VLM `k3.1-pro`（`https://api.kimi.ai/coding/v1`）已实测完成扫描 PDF（含 Markdown 表格与`HA–2026–1205`）及透明 `.webp` 中文转写；`.local` 与 `192.168.1.35`（`allow_network = false`）与 302 拦截均实测通过，但本地/LAN 对端为双栈模拟捕获服务而非独立物理机 Ollama/vLLM 真实多模态模型 |
| 3. Host 重启切换 (`adoptHostShell`) 与退出 (`prepareToQuit`) 后无残留离屏 `BrowserWindow` 或 partition 缓存 | `PASS`（2026-12-05） | `PENDING` | `HuaAnWork.app` 在视觉转写进行中 `restartHost`（PID `27177 -> 27269`）后新增扫描件继续正常转写；两次真实 `Command+Q` 耗时 `583 ms` / `378 ms`（均 `< 1,000 ms`），零残留进程与目录 |

## 实施收口记录（2026-12-04，无头门禁已闭环）

> **历史快照声明（2026-12-05 补注）：** 本节及其后各 2026-12-04 小节均为当时状态的历史记录，不再逐句改写。其中「打包体积 `PACKAGED-PENDING`」「未执行 `git commit`」「工作区待提交」等表述只描述 2026-12-04 当时状态：macOS 打包体积与真机矩阵已于 2026-12-05 实测更新（见上文验收矩阵与 [`2026-12-04-knowledge-base-m2-2-code-review.md`](./2026-12-04-knowledge-base-m2-2-code-review.md) §八），修复亦已提交为 `787baf9047` / `a485304040`。Windows 全量打包/真机/发布门禁仍 `PENDING` / `BLOCKED`，未宣称通过。

- 功能分支：`feat/knowledge-base-m2-2-vision-transcription-offscreen`。Task 1–6 首轮实现 + 任务级评审、全分支四面终审、统一修复波次、定向复审与完整门禁均已完成。**无头层面可进入合并评审；真实模型 / 打包 / Windows 验收仍按矩阵 PENDING/BLOCKED，不宣称通过。**
- Task 7 首次失败：已提交测试文件的 EOF 空行，修复提交 `9b8321f860`。工作区 `git diff --check` 不能替代 `git diff --check <merge-base> HEAD`。
- 后续失败：先前 dshmarket 1.85.2 升级的兼容补丁未把宿主提供的市场加入新监视器库存，导致更新结果被过滤；包测试仍写死旧版本 1.73.7。Owner 于 2026-12-04 明确批准本次范围例外：只修既有 `.yarn/patches/dshmarket-desktop.patch`、对应 `yarn.lock` 与桌面测试，不升级依赖、不改子模块、不绕过门禁。修复提交 `f4eaf1f7b6`；独立复审 0 Critical / 0 Important / 0 Minor。
- 在 **`f4eaf1f7b6`** 上完整运行 `env -u ELECTRON_RUN_AS_NODE corepack yarn check`：2026-12-04 01:03:52–01:07:27 UTC，**退出码 0**。Desktop 358 测试文件通过 / 4 跳过，5548 测试通过 / 15 跳过；许可证检查 705 包（10 bundled）；完整根链未跳过任何步骤。这是**该提交**的门禁证据，不能覆盖后续修复，也不能抵销终审缺陷。
- 浏览器走查使用真实 `KnowledgeBaseView` 组件与隔离合成 RPC：提交、取消参数、成功后隐藏、零/缺计数隐藏、关闭视觉的中文错误、文档/事件标签已实测；失败终态残留取消按钮也已复现。标记为 **MOCK-RPC / REAL-BROWSER**，不是正式应用、真实模型或 Windows 验收。
- 原生探针中的中文 CID 文本 PDF 能证明 bundle、CMap 与文本渲染路径可执行，**不能据此声称 JBIG2/JPX 解码已经实测通过**；24 MiB 注入数据不构成 50 MiB 最坏峰值内存证明。打包体积与本节平台矩阵仍保持上述 `PACKAGED-PENDING` / `PENDING` / `BLOCKED`。

### 终审统一修复单（去重后 16 项 Important + 1 项必须修复的 Minor）

| 编号 | 确认的问题 | 处置（修复提交 / 定向复审） |
| :--- | :--- | :--- |
| A-I1 | 原生生命周期只销毁当前窗口，未取消排队工作，退出后仍可建窗 | `bfaafdfb5e`；复审 ADDRESSED |
| A-I2 | 透明黑字图片直接转 JPEG 后变成全黑，丢失有效内容 | `bfaafdfb5e`；隔离 Electron 像素探针 + 复审 ADDRESSED |
| A-I3 | session 清理无时间边界，取消/超时后仍可能卡住串行队列 | `bfaafdfb5e`（独立 100 ms 清理预算）；复审 ADDRESSED |
| A-I4 | 原生图片完整解码前缺编码字节与像素预算 | `bfaafdfb5e`（真实头部 + 尺寸预检）；复审 ADDRESSED |
| B-I1 | 高像素单图并不等于整页，直取会丢文字、绘图、旋转与裁剪语义 | `82a19767c0`（整页等价白名单）；复审 ADDRESSED |
| B-I2 | 非视觉的少字正文被当成空白，显示 indexed 但正文丢失 | `82a19767c0`；复审 ADDRESSED |
| B-I3 | 当前 pdfjs 的 solid/group/repeat 图像操作符未覆盖，可能误报空白 | `82a19767c0`；复审 ADDRESSED |
| B-I4 / C-I1 / D-I3 | 视觉排队取消不立即生效，普通同步/维护未接入按库取消通道 | `82a19767c0`（排队）+ `c33fa0b009`（按库代际信号）；复审 ADDRESSED |
| B-I5 / D-I1 | 现有模型编辑会丢弃已保存的 `supports_vision` | `720a3bdf27`（仅保留字段，不提前交付 M2-3 表单）；复审 ADDRESSED |
| B-I6 | Worker 图像预算在解码后检查，不能限制解码前分配 | `82a19767c0`（单图前置 + 完整流校验）；复审 ADDRESSED；不宣称多图累计内存上界 |
| C-I2 / D-M1 | 没有活动补跑时，过期取消仍会中止无关同步/重建 | `c33fa0b009`（无控制器即幂等 no-op）；复审 ADDRESSED |
| C-I3 | 意外转写异常回退 `needs-vision + current hash`，使失败文档退出补跑集合 | `3bf580af7d`（vision-failed + 基线指纹）；复审 ADDRESSED |
| C-I4 | 异步查询候选后才获取引擎维护锁，后台对账可使候选过期 | `c33fa0b009`（锁前置 + 批内重验）；复审 ADDRESSED |
| C-I5 | 相同源指纹和元数据不保证模型转写正文相同，整理指纹仍可能错误继承 | `3bf580af7d`（有效切片正文 + 坐标同口径）；复审 ADDRESSED |
| C-I6 | 混合文档视觉失败被汇总为成功，正常返回的 warning 未进入告警 | `3bf580af7d`（共享脱敏告警 + 瞬态计失败）；复审 ADDRESSED |
| D-I2 | UI 用候选计数推断运行态，切库/重挂载丢取消、失败后又残留取消 | `c33fa0b009` + `884ca228c4`（权威 `retryingSkipped`）；复审 ADDRESSED |
| B-M12 | 测试缝允许把默认 50 页调得更大，违反固定硬上限 | `82a19767c0`（clamp 50）；复审 ADDRESSED |
| B-新 | `stopAtErrors:true` 使悬空字体引用静默变空白页（修复波次引入） | `3de9ecacde`（含文字操作符但空文本 → fail-closed 记视觉）；复审 ADDRESSED |

### 控制器实施口径修正（后续代码与测试须一起验证）

以下只修复已证明的内容正确性、资源边界与生命周期缺口，不新增路由、数据库迁移或视觉设置控件；与上文旧任务步骤冲突时以此为准。其代价必须随最终验证记录保留。

1. **维护与取消**：候选异步查询前即获取引擎维护权，并在旧工作停止后稳定获取或复核候选；无活动补跑时取消必须幂等无副作用。代价：受理时序或计数快照可能改变，须回归异步受理、空集合、失败、取消及后台对账竞争。
2. **整理继承**：普通与重建路径除源/配置/四项元数据外，还比较实际有效切片正文及坐标；真正内容相同仍允许继承，不另造配置指纹。代价：增加读取/比较开销，测试必须防止不必要的重整理。
3. **PDF 保真**：直取嵌图必须证明整页等价，不确定即离屏渲染；少字但非空的非视觉页照常保留文字；覆盖当前实际图像操作符。代价：复杂页增加渲染成本，短正文页的 `parsedPages` 可能增加。
4. **透明图片**：可能含 alpha 的原生输入保留 PNG，而非无条件强转 JPEG；已知不透明 JPEG 仍可输出 JPEG。现有返回类型允许 PNG。代价：模型请求图像字节可能增加，但仍受缩放尺寸边界约束。
5. **解码资源**：图片编码字节上限 50 MiB；Worker 单图预解码使用现有 32 MiB raw 预算；原生/离屏逻辑 RGBA 解码预算为 128 MiB（32 Mi 像素），尺寸异常须在完整解码前明确拒绝或安全降级。严格 pdfjs 错误不得把超限图静默变成空白页。这**不是整个进程 RSS 或多图累计内存上界的承诺**。代价：极高分辨率合法图片可能需要先缩小；罕见头部格式必须经边界回归，不能不加验证地回落原生解码。
6. **真实运行态**：通过既有 list/changed 的可选 `retryingSkipped` 字段传递按库补跑状态，取消入口不依赖候选数；现有模型编辑保留 `supports_vision`。代价：增加一个可选线缆字段并改变控件过渡时序，须回归切库、重挂载、失败、计数归零与晚到响应。

### 最终验证与残余（2026-12-04）

- **修复波次提交**：`82a19767c0`（PDF 保真/解码前置/排队取消/硬上限）、`bfaafdfb5e`（原生生命周期/清理/PNG alpha/头部预检）、`3bf580af7d`（异常恢复/正文继承/告警计数）、`c33fa0b009`（按库代际取消/维护锁前置/权威运行态后端）、`884ca228c4`（权威运行态 UI）、`720a3bdf27`（模型编辑保留 `supports_vision`）、`3de9ecacde`（字体兜底 fail-closed）。
- **定向复审**：A/B/C/D 四面 + 字体修复 B2 全部 ADDRESSED，修复 diff 无新增 Critical/Important。
- **最终完整门禁**：在 **`3de9ecacde`** 上 `env -u ELECTRON_RUN_AS_NODE corepack yarn check`，2026-12-04 02:25:43–02:29:09 UTC，**退出码 0**；Desktop 358 文件 / 5650 测试通过、15 跳过；许可证 705 包（10 bundled）；操作可靠性 7 操作 / 18 故障契约。凭据见 SDD 工作区 `gate-3de9ecacde.receipt`。
- **浏览器边界（如实标注）**：修复前曾以隔离 Vite 预览 + MOCK RPC 驱动真实 `KnowledgeBaseView` 完成点击走查（提交/取消/隐藏/中文错误/失败残留取消复现）。修复后的交互复验因本会话 Browser 面板未打开而**未执行**；组件状态机由 34 项 jsdom 真实渲染测试覆盖（含 A→B→A、重挂载、失败终态、计数归零、取消失败、重复提交）。**MOCK-RPC / jsdom 不替代正式应用、真实模型或 Windows 验收。**
- **残余 Minor（接受延期，不阻断合并）**：原生清理 100 ms 超时未清完静默（复用单一专用非持久 partition，隔离业务会话并界定 Electron `ContextMap`，每批新建/销毁 `BrowserWindow` + 100 ms 有界 cache/storage 清理 + 无条件全取消守卫）；头部预检严格拒绝带尾部字节的 WebP/TEM；`readKnowledgePdfOperatorList` 依赖 pdfjs 私有 `_renderPageChunk`（版本耦合，仅首次读新页）；尺寸仅比乘积；纯空格文字页过度触发视觉（fail-closed 可恢复）；夹具对象号 99 在 ≥48 页撞号（测试夹具注记）；抛错型字体降级整档 error 属既有 corrupt-PDF 契约；`queuedCount` 为受理语义可大于实处理（UI 用权威 `retryingSkipped`）；取消按钮待引擎 finally 帧才消失（再点幂等）。
- **仍 PENDING/BLOCKED**：打包体积 `PACKAGED-PENDING`；真实打包离屏零出网/抓包、真实多模态端点、Host 换代/退出残留、Windows 全矩阵按上文矩阵保持未通过标记，不得以无头门禁或 MOCK 证据替换。

### 合并评审校准与收口（2026-12-04 `/receiving-code-review`）

对基于 `merge-base 6a19aaa158` / `HEAD e9ca89f5ae`（含未提交工作区 8 个文件，对应 `HEAD` 之上 7 处修复）的合并评审结论完成源码与测试核验（anti-sycophancy 复核），处置如下：

1. **Important #1（确认）**：保留工作区 8 个未提交修复文件并完成重跑校验与文档收口；本文末仍保持**未执行 `git commit`** 以便审阅 diff 后提交合并。
2. **Important #2（确认并修复）**：`sync-engine.ts` 新增 `VISION_DISABLED_RETRY_ALERT`（`kind: 'file_skipped'`, `level: 'warn'`, `detail: 'knowledge-vision-disabled'`），在 `runRetryBatch` 进入 `pool.extractFile` 前及 `transcribeVisionWork` / `storage.upsertDocument` 前检查 `!ctx.visionEnabled`，命中后中止本批并保留剩余 `partial` 文档与分片；`tests/huaanwork-host/knowledge-sync-engine.spec.ts` 新增对应回归测试。
3. **Important #3（部分校准并修复）**：原评审“几乎 100% A4/Letter 扫描件退化”表述偏重——以像素为单位 `MediaBox` 且不超过 `8.38M px` 的扫描 PDF 仍可走内嵌图路径，但以 `72 pt/in` 计量的标准 A4/Letter 页面一旦进入离屏渲染（`595×842` / `612×792`）确实因 `scale = Math.min(1, ...)` 退化为 `1.0`（72 DPI）。已在 `src/knowledge-offscreen.ts` 新增 `KNOWLEDGE_PDF_RENDER_MAX_UPSCALE = 2` 与 `computePdfRenderScale(width, height, maxEdgePx)`（将离屏渲染放大倍率上限限制为 2x 并夹紧至 `[1, maxEdgePx]`，仅作用于 `src/knowledge-offscreen-renderer.ts` 的 `renderPdfPages`；光栅图 `computeScaledDimensions` / `scaleImage` 保持严格不放大），并在 `tests/knowledge-offscreen.spec.ts` 新增边界测试。
4. **Minor #1（确认并修复）**：`sync-engine.ts` `retrySkipped` 在 `await stopSequence(runtime)` 后检查 `controller.signal.aborted || disposed`，并在 `enqueue` 内通过实时 `getExtractContext()` 复核 `liveCtx.visionEnabled` 后再查询候选，避免取消后仍写入 `file_error` 告警与冗余查询；`tests/huaanwork-host/knowledge-sync-engine.spec.ts` 新增回归测试。
5. **Minor #2a（确认并修复）**：`src/electron-runtime.ts` `ElectronDesktopRuntime.renderPdfPages` 入口补充 `if (this.quitting || signal?.aborted) throw new Error(KNOWLEDGE_ABORTED)` 与 `validateRenderPdfPagesInput(input)`，使直调 runtime 与 bridge 契约一致；`tests/electron-runtime.spec.ts` 新增入口校验测试。
6. **Minor #2b（拒绝，YAGNI）**：不在 `performKnowledgeImageScale` 引入额外 WebP 分块缩放机制。
7. **Minor #3（拒绝）**：不在 `vision.ts` 重复前置 `workNetworkGateError`，保持 `knowledgeHttpFetch` 为单一网络门禁，避免无端更改 `invalid-url` 等既有错误分类。
8. **Minor #4（撤回）**：保留 `extractors/pdf-text.ts` 中 `originalPdfBytes` 的防御性拷贝，遵循 `pdfjs` `getDocument({ data })` 可能 detach 底层 `ArrayBuffer` 的契约。
9. **Minor #5（确认并修复）**：`src/client-huaanwork/KnowledgeBaseView.tsx` 在 `retryActive && retryableSkippedCount === 0` 时保留 `<span>正在补全扫描件…</span>` 与取消按钮并排提示；`tests/client-huaanwork/KnowledgeBaseView.spec.tsx` 新增断言覆盖。

- **校准后全量门禁**：`env -u ELECTRON_RUN_AS_NODE corepack yarn check && git diff --check 6a19aaa158`，`2026-12-04 07:41:04–07:44:33 UTC`，**退出码 0**，`GIT_DIFF_CHECK_OK`；`dsh-plugin-huaanwork` 358 文件通过 / 4 跳过（362）、5660 测试通过 / 15 跳过（5675）；`dsh-community-market` 13 文件 / 303 测试；`market-server` 14 文件 / 244 测试；`update-server` 5 文件 / 88 测试；`agent-catalog-server` 7 文件 / 112 测试（CLI 15/15）；`verify-licenses` 705 包（10 bundled）；`verify-operation-reliability` 7 操作 / 18 故障契约；定向 6 文件（`knowledge-offscreen`、`electron-runtime`、`knowledge-vision`、`knowledge-sync-engine`、`knowledge-routes`、`KnowledgeBaseView`）365/365 通过，`knowledge-offscreen-renderer.js` 无 `sharp` 运行时引入且无裸 `pdfjs-dist` import。
- **既有并发抖动如实记录**：首次重跑全量门禁时曾触发 M1 既有竞态 `tests/huaanwork-host/knowledge-lifecycle.spec.ts:790`（`resumeWatch({ awaitReconcile: false })` 与 `chmodSync(dirA, 0o000)` 并发竞态；本次 M2-2 未改动 `safe-read.ts` 与该测试文件），单独重跑 19/19 通过，随后完整全量门禁复跑 358/362 全绿通过。
- **未变边界**：上方验收矩阵中标注的 `PACKAGED-PENDING`、`PENDING` 与 `BLOCKED` 实机/打包/Windows 验收项保持不变，均未宣称已通过。
