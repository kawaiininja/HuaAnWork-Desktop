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
- **离屏窗口零出网绝对不可豁免**：即使 `settings.allow_network === true`，视觉离屏 partition 的 `webRequest.onBeforeRequest` 仍无条件 `callback({ cancel: true })`，并禁用导航、重定向、弹窗、权限请求、plugins 与业务 `preload`。
- **`MAX_VISION_PDF_PAGES = 50` 是固定代码常量**：绝不在设置页或路由增加页数输入框；仅在内部测试缝允许注入更小正整数，并参与 `computeExtractConfigHash`。
- **普通同步不得悄悄重跑未改文件**：`extract_config_hash` 变化后，普通 `knowledge.sync` / 5 分钟周期对账对 `size` + `mtimeMs` 未变的文件保持短路（或跳过），仅统计 `retryableSkippedDocs` 提示用户通过 `knowledge.retrySkipped` 补跑。
- **Host RPC 超时对齐**：`src/host-rpc.ts:16` 默认 RPC 超时为 `30_000 ms`，与 `renderPdfPages` 内部 30 秒预算相等；`createHostRuntime` 转发 `native:renderKnowledgePdfPages` 时必须传递更宽裕的 RPC 超时（`35_000 ms`）与 `AbortSignal`，让主进程 30 秒定时器先完成窗口销毁与清理。
- **路由表计数同步**：M2-2 注册第 **109** 条路由 `knowledge.retrySkipped`，必须同步更新 `api.ts` 与全部 4 处契约测试（`routes.spec.ts`、`api.spec.ts`、`route-contract.spec.ts`、`knowledge-organizer.spec.ts`）。设置页「知识库增强」表单留待 M2-3 一次交付。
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
   - `parseEntry` 仅在 `rec.supports_vision === true` 时写 `supports_vision: true`（保持现有 `DEFAULT_ENTRY` 与未勾选条目的既有结构完全向后兼容，或统一布尔归一化后同步 `emptySettings()` 测试预期；注意检查 `tests/huaanwork-host/settings.spec.ts` 与 `tests/huaanwork-host/route-contract.spec.ts:125-156` 的 `settings.get` / `settings.set` 必选键）；
   - `AppSettings` / `defaultSettings` / `parseSettings` / `mergeSettings` 新增 `knowledge_vision_model_id: ''`（注意同步添加到 `route-contract.spec.ts` 如将其列入必含键，或在 M2-2/M2-3 统一确认）。**推荐**：将 `knowledge_vision_model_id` 设为 `AppSettings` 顶层字段并在 `route-contract.spec.ts` `settings.get`/`settings.set` 校验键列表同步更新（不改路由总长度 108）。
2. 创建 `dsh-plugin-huaanwork/src/huaanwork-host/knowledge/vision-config.ts`：实现 `resolveVisionModel(settings)` 与 `computeSettingsExtractConfigHash(settings, maxVisionPdfPages = MAX_VISION_PDF_PAGES)`。
3. 创建 `dsh-plugin-huaanwork/src/huaanwork-host/knowledge/http-fetch.ts`：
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
- Modify: `dsh-plugin-huaanwork/src/runtime.ts:158-168`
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
  readonly pdfBase64: string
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
  scaleImageForVision?(input: KnowledgeVisionScaleInput): Promise<KnowledgeVisionImageOutput>
  renderPdfPages?(input: KnowledgePdfRenderInput, signal?: AbortSignal): Promise<readonly KnowledgePdfRenderedPage[]>
}
```

- [ ] **Step 1: 编写失败测试（离屏参数 + 零出网守卫 + RPC 参数校验与无头失败）**

1. 新建 `tests/knowledge-offscreen.spec.ts`：
   - `knowledgeOffscreenWindowOptions(partition)` 断言：`show: false`、`webPreferences.offscreen === true`、`sandbox === true`、`nodeIntegration === false`、`contextIsolation === true`、`webSecurity === true`、`plugins === false`、无 `preload`、拒绝 `persist:` 持久化 partition；
   - `installKnowledgeOffscreenGuards(fakeSession, fakeContents)` 断言：`webRequest.onBeforeRequest` 对 `http:`/`https:`/`ws:`/`wss:`/`file:` 一律调用 `cb({ cancel: true })`（不受任何网络开关影响）、`setPermissionCheckHandler` 返回 `false`、`setPermissionRequestHandler` 回调 `false`、`setWindowOpenHandler` 返回 `{ action: 'deny' }`、`will-navigate` 与 `will-redirect` 触发 `event.preventDefault()`；
   - `computeScaledDimensions`：`(3136, 1568, 1568) → (1568, 784)`、`(800, 600, 1568) → (800, 600)`（不放大）、`(1000, 2500, 1568) → (627, 1568)`；
   - `validateRenderPdfPagesInput`：空页码 / 超过 3 页（4 页）/ 非法页码 `0` / `-1` / `1.5` / 超长 base64 均抛明确校验错。
2. 在 `tests/host-runtime-bridge.spec.ts` 新增：
   - 既有只实现 `revealInFolder` 的测试桩仍然通过 `narrowKnowledgeNativeCapability`；
   - `bindNativeRuntime` 对 `native:scaleKnowledgeImage` 与 `native:renderKnowledgePdfPages` 缺方法时抛 `'knowledge-native-unavailable'`，有方法时校验入参并精确透传与转发 `AbortSignal`；
   - `createHostRuntime` 调用 `renderPdfPages` 时向 `HostRpc.call` 传入 `timeoutMs >= 35_000`（不触碰 30_000 ms 默认超时）。

- [ ] **Step 2: 运行测试确认失败**

Run: `corepack yarn workspace dsh-plugin-huaanwork test tests/knowledge-offscreen.spec.ts tests/host-runtime-bridge.spec.ts`
Expected: FAIL。

- [ ] **Step 3: 实现 `knowledge-offscreen.ts` 并更新 `runtime.ts` 与 `host-runtime-bridge.ts`**

1. `src/knowledge-offscreen.ts` 纯逻辑零 Electron 运行时导入实现：
   - 常量 `KNOWLEDGE_VISION_MAX_EDGE_PX = 1_568`、`KNOWLEDGE_OFFSCREEN_MAX_PAGES_PER_BATCH = 3`、`KNOWLEDGE_OFFSCREEN_TIMEOUT_MS = 30_000`、`KNOWLEDGE_OFFSCREEN_MAX_PDF_BYTES = 50 * 1024 * 1024`；
   - `createKnowledgeOffscreenPartition(id)` 强制校验单段 id 并返回 `huaanwork-kb-vision-${id}`；
   - `installKnowledgeOffscreenGuards` 绑定所有 5 道防护并在返回的 disposer 中清理；
   - `validateScaleImageInput` 与 `validateRenderPdfPagesInput` 严格校验 base64、页数 `[1, 3]`、去重或保序正整数页码、长边钳制 `[64, 1568]`、超时钳制 `[1_000, 30_000]`。
2. `src/host-runtime-bridge.ts`：
   - `createHostRuntime`: `scaleImageForVision` 转发 `native:scaleKnowledgeImage`；`renderPdfPages` 转发 `native:renderKnowledgePdfPages`，`rpc.call(..., signal, 35_000)`；
   - `bindNativeRuntime`: 在注册 `native:scaleKnowledgeImage` / `native:renderKnowledgePdfPages` 前分别通过 `validateScaleImageInput` / `validateRenderPdfPagesInput` 校验入参，再检查 `typeof candidate.scaleImageForVision === 'function'` / `typeof candidate.renderPdfPages === 'function'`，缺失一律抛 `new Error('knowledge-native-unavailable')`。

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
   - 当 `nativeImage.createFromBuffer` 返回 `isEmpty() === true`（模拟 WebP/特殊格式）时，回退至同一离屏零出网 `<canvas>` 窗口缩放到长边 `<= 1568`；
2. `renderPdfPages`：
   - 验证新建 `BrowserWindow` 使用 `knowledgeOffscreenWindowOptions(partition)`（`show: false`, `offscreen: true`, `sandbox: true`, `nodeIntegration: false`, `contextIsolation: true`, `webSecurity: true`, `plugins: false`, 无 `preload`）；
   - 验证在 `loadURL('about:blank')` **之前** 已对 `ses.webRequest.onBeforeRequest` 注册全取消回调（`{ cancel: true }`）及权限/导航/弹窗拦截；
   - 验证超出 30 秒超时或 `AbortSignal` 触发时立即销毁离屏窗口并清理 session cache/storage；
3. `adoptHostShell()` 与 `prepareToQuit()` 调用后，若存在残留离屏窗口必须立即 `destroy()` 并清理对应 session cache/storage。

- [ ] **Step 2: 运行测试确认失败**

Run: `corepack yarn workspace dsh-plugin-huaanwork test tests/electron-runtime.spec.ts`
Expected: FAIL。

- [ ] **Step 3: 实现 `knowledge-offscreen-renderer.ts`、`tsdown.config.ts` 浏览器 IIFE 构建与 `electron-runtime.ts`**

1. 创建 `dsh-plugin-huaanwork/src/knowledge-offscreen-renderer.ts`：
   - 在完全离线的 `about:blank` 页中通过 `webContents.executeJavaScript` 注入后暴露 `globalThis.__huaanworkKnowledgeOffscreen`：
     - 同步捆绑 `pdfjs-dist/legacy/build/pdf.mjs` 与 `pdfjs-dist/legacy/build/pdf.worker.mjs`（注入 `globalThis.pdfjsWorker = { WorkerMessageHandler }`），零外链、零动态 `import(workerSrc)`；
     - 调用 `pdfjs.getDocument({ data: pdfBytes, useWorkerFetch: false, isEvalSupported: false, useSystemFonts: false, disableFontFace: true, isOffscreenCanvasSupported: false })`；
     - 对 `pages`（1–3 页）逐页创建白底 `<canvas>`（缩放因子按原尺寸与 `maxEdgePx = 1568` 计算），`page.render({ canvasContext, viewport }).promise` 渲染后导出 `canvas.toDataURL('image/jpeg', 0.85)` 去掉前缀得到 base64，完成后立即 `page.cleanup()` 与 `loadingTask.destroy()`；
     - 同时暴露 `scaleImage(dataUrl, maxEdgePx)` 供 WebP 回退缩放。
   - **打包 CMap / StandardFonts 注意**：在离屏纯内存渲染器中，若不走 HTTP fetch，可把高频 CMap 或通过主进程预先按 `executeJavaScript` 或内联 `BinaryDataFactory` 读取本地 `node_modules/pdfjs-dist/{cmaps,standard_fonts}` 注入页内内存字典，确保扫描件含少量中文矢量字符时不发出任何请求也能渲染。
2. 修改 `dsh-plugin-huaanwork/tsdown.config.ts`：
   - 新增独立配置段编译 `src/knowledge-offscreen-renderer.ts` → `lib/knowledge-offscreen-renderer.js`（`format: 'iife'`, `platform: 'browser'`, `minify: false`, `sourcemap: true`，将 `pdfjs-dist` 内联进该独立脚本以便 `executeJavaScript` 一次注入）。
3. 修改 `dsh-plugin-huaanwork/src/electron-runtime.ts`：
   - 从 `'electron'` 导入 `nativeImage`、`session`；
   - 在 `ElectronDesktopRuntime` 内添加串行队列 `knowledgeVisionTask` 与 `knowledgeOffscreenWindow: BrowserWindow | undefined` / `knowledgeOffscreenCleanup: (() => Promise<void>) | undefined`；
   - 实现 `scaleImageForVision` 与 `renderPdfPages`：每次渲染完毕（或超 30 秒超时 / `AbortSignal` / 异常）后立即调用 `releaseKnowledgeOffscreenWindow()` 销毁窗口与 `ses.clearCache()` + `ses.clearStorageData()`，绝不跨任务保留带数据的离屏缓存；
   - 在 `adoptHostShell()`、`createShellDisposer()`、`prepareToQuit()` 均调用 `void this.releaseKnowledgeOffscreenWindow()`。

- [ ] **Step 4: 验证构建产物零 `sharp` 并运行测试**

```bash
corepack yarn workspace dsh-plugin-huaanwork build
corepack yarn workspace dsh-plugin-huaanwork test tests/electron-runtime.spec.ts
corepack yarn workspace dsh-plugin-huaanwork typecheck
grep -rn "sharp" dsh-plugin-huaanwork/src/huaanwork-host/knowledge/ dsh-plugin-huaanwork/src/electron-runtime.ts dsh-plugin-huaanwork/src/knowledge-offscreen*.ts || echo "ZERO_SHARP_OK"
```

Expected: `ZERO_SHARP_OK`，测试与 typecheck 均 PASS。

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
- Modify: `dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-extractors.spec.ts:403-431`

**Interfaces:**
```ts
// extraction-pool.ts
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
readonly maxVisionPdfPages?: number

// ExtractionFileResult 成功分支新增可选字段：
readonly visionWork?: ExtractionVisionWork
```

- [ ] **Step 1: 写失败测试（操作符检测、嵌图直取、`extractConfigHash` 透传与空白页区分）**

1. 在 `tests/fixtures/knowledge/generators.ts` 新增：
   - `buildScannedImagePdf(pageCount, opts?)`：构造含真实 `/Subtype /Image`（或绘图矢量指令 `0 0 500 700 re f`）内容流的 PDF（非空字符 `< 30`）；
   - `buildMixedTextAndScannedPdf()`：第 1 页 > 30 字正文 + 第 2/3 页真实绘图/图像流。
2. 在 `tests/huaanwork-host/knowledge-extractors.spec.ts`：
   - **同步校准第 403–430 行既有测试**：将 `buildMultiPageAsciiPdf([page1Text, '', ''])` 替换为 `buildMixedTextAndScannedPdf()`（并新增一条断言：纯空白页 PDF（无字符也无图像/绘图指令）返回 `indexed`，不误标 `needs-vision`！）；
   - 新增测试：
     - `extractFromBuffer` 传入自定义 `extractConfigHash` 并传给 `extraction-worker.ts` 时，`doc.extractConfigHash` 与传入一致；
     - `visionEnabled: true` 时提取 `.png`/`.jpg`/`.webp` 返回 `visionWork: { kind: 'image', ... }`；非支持扩展名（如 `.gif`/`.bmp` 若不进 M2 视觉支持集合）保持 `skipped: 'unsupported-format'` 或明确状态；
     - `visionEnabled: true` 提取含嵌图 PDF 时优先返回 `embeddedImage` 且 `pdfBytes === undefined`；仅含矢量绘图指令无嵌图时返回 `visionPages` + `pdfBytes`；
     - Extraction Worker 运行全程不导入 `sharp` 或 `electron`。

- [ ] **Step 2: 运行测试确认失败**

Run: `corepack yarn workspace dsh-plugin-huaanwork test tests/huaanwork-host/knowledge-extractors.spec.ts`
Expected: FAIL。

- [ ] **Step 3: 升级 `pdf-text.ts`、`index.ts`、`extraction-pool.ts` 与 `extraction-worker.ts`**

1. `extractors/pdf-text.ts`：
   - 实现 `detectVisualPage(pdfjs, page)`：调 `page.getOperatorList()` 检查 `fnArray` 是否命中图像操作符（`OPS.paintImageXObject`、`OPS.paintInlineImageXObject`、`OPS.paintImageMaskXObject`、`OPS.paintImageXObjectRepeat`）或绘图指令（`OPS.paintFormXObjectBegin`、`OPS.constructPath`、`OPS.stroke`、`OPS.fill`、`OPS.eoFill`、`OPS.fillStroke`、`OPS.shadingFill`）；
   - 对命中视觉且是单一大图像主导整页（如无多余文字、单个图像 XObject 面积占页面合理比例且 raw `width * height * 4 <= 32 MB`）时，从 `page.objs.get(objId)` 安全转存 RGB/RGBA PNG（使用纯 JS/zlib 写无压缩或 deflate PNG 头，无需 `sharp` / `@napi-rs/canvas`！）作为 `embeddedImage`；否则标记需离屏渲染；
   - 记录所有需视觉页列表，交 `visionWork` 或在 `visionEnabled === false` 时汇总为 `needs-vision` / `partial-needs-vision`（且即使 `visionEnabled === false`，也应检测并计数需视觉页，保证未开视觉入库后文档标为 `needs-vision` / `partial-needs-vision` 以便后续开启视觉后被 `retrySkipped` 精准发现！）。
2. `extractors/index.ts`：
   - 锁死 M2 视觉图片扩展名集合 `VISION_IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp'])`（对齐规格 §6.2 表格）。
3. `extraction-worker.ts`：
   - 第 88 行调用 `extractFromBuffer` 时透传 `...(request.extractConfigHash === undefined ? {} : { extractConfigHash: request.extractConfigHash })`；
   - 当 `request.visionEnabled === true` 且文档为图片或含视觉 PDF 页时，附带 `visionWork` 回传 Host（读取自同一个已验证的 `opened.handle`）。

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
1. 独立图片（`.png` / `.jpg` / `.webp`）：先调 `knowledgeNative.scaleImageForVision({ maxEdgePx: 1568 })`，再调 OpenAI `/chat/completions`（含 `image_url` data URL），返回 `extractMode: 'vision'`, `status: 'indexed'`, section `{ kind: 'image' }` 并完成切片；
2. PDF 嵌图直取优先：当 `visionPages` 带有 `embeddedImage` 时，只调 `scaleImageForVision`，**绝不调** `renderPdfPages`；
3. PDF 离屏批量渲染（1–3 页/批）：5 页纯矢量/扫描 PDF 在 `maxVisionPdfPages` 未受限或 7 页（`maxVisionPdfPages = 7`）时，按 `[1,2,3]`, `[4,5,6]`, `[7]` 三批调用 `renderPdfPages`；
4. **`MAX_VISION_PDF_PAGES` 硬截断**：注入 `maxVisionPdfPages = 2` 处理 5 页扫描 PDF，断言仅转写前 2 页，返回 `status: 'partial'`, `statusReason: 'vision-page-limit'`, `parsedPages: 2`, `totalPages: 5`；混合 PDF（1 页文字 + 3 页扫描）注入 `maxVisionPdfPages = 2` 后返回 `extractMode: 'mixed'`, `status: 'partial'`, `statusReason: 'vision-page-limit'`, `parsedPages: 3`（1 文字 + 2 视觉）, `totalPages: 4`；
5. **并发 `1` 串行验证**：同时投递 3 个视觉转写任务，记录并发高水位线严格 `=== 1`；
6. **降级与脱敏**：
   - `knowledgeNative` 缺失或无 `scaleImageForVision`/`renderPdfPages` → 图片返回 `skipped: 'vision-native-unavailable'`，混合 PDF 保留文字页返回 `partial: 'vision-native-unavailable'`；
   - `allowNetwork: false` 且公网模型 → `vision-network-blocked`；
   - 模型 HTTP 500 含密钥/响应体 → 错误字符串经 `maskSecrets()` 且不含响应体；
   - `AbortSignal` 或 `dispose()` 立即中止在途等待。

- [ ] **Step 2: 运行测试确认失败**

Run: `corepack yarn workspace dsh-plugin-huaanwork test tests/huaanwork-host/knowledge-vision.spec.ts`
Expected: FAIL。

- [ ] **Step 3: 实现 `vision.ts`**

要点：
1. 全局 Promise 队列维持严格并发 `1`；`dispose()` 置标志并中止内部 `AbortController` 集合。
2. 规范化 OpenAI 兼容 endpoint：`${base_url.replace(/\/+$/u, '')}/chat/completions`，`Authorization` 仅在 `api_key.trim() !== ''` 时附带。
3. 响应解析只读取 `choices[0].message.content`（字符串或 `type === 'text'` 数组段拼接），通过 `knowledgeHttpFetch` 的 `maxResponseBytes = 512 * 1024` 限制，失败消息经 `maskSecrets()` 且不含原始 HTTP 响应体。
4. PDF 按页码升序合并 `textSections` 与转写成功的视觉页 `ExtractedSection`（`locator: { kind: 'page', page, mode: 'vision' }`），再经 `chunkExtractedDocument` 按 `maxDocTextBytes` 切片；如触发字符预算或 `MAX_CHUNKS_PER_DOC` 则标 `text-truncated`，如触发 `maxVisionPdfPages` 截断且未被字符预算截断则标 `vision-page-limit`。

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
- Modify: `dsh-plugin-huaanwork/src/huaanwork-host/knowledge/types.ts:242-252`（`KnowledgeBaseStats` 增 `retryableSkippedDocs: number`）
- Modify: `dsh-plugin-huaanwork/src/huaanwork-host/knowledge/storage-db.ts`、`storage-protocol.ts`、`storage-worker.ts`、`storage-client.ts`
- Modify: `dsh-plugin-huaanwork/src/huaanwork-host/knowledge/sync-engine.ts`
- Modify: `dsh-plugin-huaanwork/src/huaanwork-host/knowledge/host.ts`
- Modify: `dsh-plugin-huaanwork/src/huaanwork-host/index.ts` & `routes.ts:733-759`
- Modify: `dsh-plugin-huaanwork/src/huaanwork-host/knowledge-routes.ts`
- Modify: `dsh-plugin-huaanwork/src/client-huaanwork/api.ts`
- Modify: `dsh-plugin-huaanwork/src/client-huaanwork/rpc-types.ts`
- Modify: `dsh-plugin-huaanwork/src/client-huaanwork/KnowledgeBaseView.tsx` & `logic/knowledgeLogic.ts`
- Modify: `dsh-plugin-huaanwork/tests/huaanwork-host/routes.spec.ts`、`tests/client-huaanwork/api.spec.ts`、`tests/huaanwork-host/route-contract.spec.ts`、`tests/huaanwork-host/knowledge-organizer.spec.ts`
- Modify: `dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-routes.spec.ts`、`knowledge-sync-engine.spec.ts`、`tests/client-huaanwork/KnowledgeBaseView.spec.tsx`

- [ ] **Step 1: 写失败测试（统计、`retrySkipped` 闭环、不悄悄重跑红线、`109` 路由契约与 UI）**

1. `tests/huaanwork-host/knowledge-storage.spec.ts` / `knowledge-sync-engine.spec.ts`：
   - **核心红线**：视觉关闭时入库 `scan.pdf`（`skipped: 'needs-vision'`）与 `photo.png`（`skipped: 'needs-vision'`）；开启视觉使 `extractConfigHash` 变化后，执行常规 `syncNow` 且文件 `size + mtimeMs` 未变：**不会**自动重跑视觉，`retryableSkippedDocs === 2`；
   - 执行 `retrySkipped(kbId)`：两份文档均绕过 `mtime+size` 缓存重跑并更新为新 `extract_config_hash` 与 `status: 'indexed'`，随后 `retryableSkippedDocs === 0`；
   - 注入 `maxVisionPdfPages: 2 → 4` 变更配置指纹后，原 `statusReason === 'vision-page-limit'` 截断文档同样计入 `retryableSkippedDocs` 并在 `retrySkipped` 后补齐到第 4 页；
   - `retrySkipped` 进行中并发 `sync`/`rebuild` 返回 `knowledge-base-busy`。
2. 4 处路由契约测试 + `knowledge-routes.spec.ts`：
   - `ROUTE_TABLE` 与 `ROUTES` 从 `108` 增至 `109`，新增 `knowledge.retrySkipped` (`POST /huaanwork/knowledge/retrySkipped`)，必含返回键 `['accepted', 'retriedCount']`。
3. `tests/client-huaanwork/KnowledgeBaseView.spec.tsx`：
   - 当 `kb.stats.retryableSkippedDocs === 3` 时页面渲染按钮 `补全此前跳过或截断的扫描件（3 份）`，点击触发 `rpcCall('knowledge.retrySkipped', { id })`；为 `0` 或未提供时不显示；
   - 校验 `docReasonLabel` 对 4 个视觉原因（`vision-page-limit` / `vision-native-unavailable` / `vision-network-blocked` / `vision-failed`）与 M2-1 全部 13 个 `LEGACY_OFFICE_STATUS_REASONS`（`legacy-doc-file-coordinates`、`legacy-doc-headers-footers-unsupported`、`legacy-doc-fastsave-unsupported`、`legacy-doc-version-unsupported`、`legacy-doc-unsupported`、`legacy-xls-biff5-unsupported`、`legacy-xls-unsupported`、`legacy-ppt-incremental-unsupported`、`legacy-ppt-unsupported`、`legacy-office-container-mismatch`、`encrypted`、`corrupt-ole2`、`text-truncated`）均展示可读中文文案而非裸机器常量。

- [ ] **Step 2: 运行测试确认失败**

Run: `corepack yarn workspace dsh-plugin-huaanwork test tests/huaanwork-host/knowledge-sync-engine.spec.ts tests/huaanwork-host/knowledge-routes.spec.ts tests/huaanwork-host/route-contract.spec.ts tests/client-huaanwork/KnowledgeBaseView.spec.tsx`
Expected: FAIL。

- [ ] **Step 3: 实现存储查询、同步引擎补跑、宿主接线、路由与 UI**

1. `storage-db.ts`（`getStats` & `listRetryableSkippedDocs`）：
   - `getStats(db, opts?: { currentExtractConfigHash?: string; visionEnabled?: boolean })`：当 `visionEnabled === true && currentExtractConfigHash` 给出时，统计满足以下条件的文档数作为 `retryableSkippedDocs`：
     `extract_config_hash <> ? AND status IN ('skipped', 'partial') AND status_reason IN ('needs-vision', 'partial-needs-vision', 'vision-page-limit', 'vision-failed', 'vision-native-unavailable', 'vision-network-blocked')`
     （以及老版本管线遗留的 `legacy-*-unsupported` 在管线版本变化时可单独视需求或按可恢复扫描件口径限制为视觉原因集合——本计划严格对齐规格 §6.3 文案「补全此前跳过或截断的扫描件（N 份）」，仅匹配视觉跳过/截断原因，避免把不支持的损坏旧办公文件算进扫描件提示）；
   - `listRetryableSkippedDocs(db, currentExtractConfigHash, visionEnabled)` 返回满足同一 SQL 条件的 `DocumentRecordSummary[]`。
2. `sync-engine.ts`：
   - 接收 `getExtractContext: () => { extractConfigHash: string; visionEnabled: boolean; allowNetwork: boolean; visionConfig: ResolvedVisionConfig; maxVisionPdfPages: number }` 与 `visionTranscriber`；
   - **普通对账路径守则**：在 `planReconcile` 中，`file.size === doc.size && file.mtimeMs === doc.mtimeMs` 时**不重跑**（保持 M1 快速路径，确保开视觉后点「同步文件」绝不悄悄重跑扫描件）；仅当文件物理 `mtimeMs/size` 改变走 `prepareFile` 时，才传最新 `getExtractContext()`；
   - 实现 `retrySkipped(kbId)`：获取维护锁（`acquireLifecycleLock(kbId, 'maintain')`）或互斥于 `sync`/`rebuild`，读 `listRetryableSkippedDocs` 逐条绕过 `mtime+size` 缓存重跑 `pool.extractFile(..., { extractConfigHash, visionEnabled, maxVisionPdfPages })` → 如有 `visionWork` 则调用 `visionTranscriber.transcribe(...)` → 写库并更新 `extract_config_hash`、推送进度、`onIndexCommitted` 与总结事件，返回 `{ retriedCount }`；Host 退场 `dispose()` 时并行调用 `visionTranscriber.dispose()`（纳入 1 秒退场预算）。
3. `host.ts` / `index.ts` / `routes.ts`：
   - `host.ts` 的 `ZERO_STATS` 补 `retryableSkippedDocs: 0`，`refreshStats` 与 `retrySkipped` 传入当前 `computeSettingsExtractConfigHash(settings)` 与 `visionConfig.enabled`；
   - `routes.ts` 的 `settings.set` 在变更 `models`、`active_model_id`、`knowledge_vision_model_id`、`allow_network` 后触发 `getKnowledgeHost()?.notifySettingsChanged()`，即时重算 `statsCache` 并推 `knowledge/changed`；
   - `knowledge-routes.ts` 注册 `knowledge.retrySkipped`（第 109 条），`api.ts` 加入 `ROUTES` 与 `LONG_RUNNING_METHODS`，4 处契约测试全部更新为 **109**。
4. `KnowledgeBaseView.tsx` & `logic/knowledgeLogic.ts`：
   - `HUMANIZED_KNOWLEDGE_ERRORS` 增加 `knowledge-base-busy` / 视觉错误提示；`docReasonLabel` 同时覆盖 **4 个视觉原因**（`vision-page-limit` / `vision-native-unavailable` / `vision-network-blocked` / `vision-failed`）与 **M2-1 全部 13 个旧版 Office `statusReason`**（`legacy-doc-file-coordinates` / `legacy-doc-headers-footers-unsupported` / `legacy-doc-fastsave-unsupported` / `legacy-doc-version-unsupported` / `legacy-doc-unsupported` / `legacy-xls-biff5-unsupported` / `legacy-xls-unsupported` / `legacy-ppt-incremental-unsupported` / `legacy-ppt-unsupported` / `legacy-office-container-mismatch` / `encrypted` / `corrupt-ole2` / `text-truncated`），对照 M2-0 报告 §E 展示清晰中文说明而非裸机器码；
   - 详情头部在 `(active.stats.retryableSkippedDocs ?? 0) > 0` 时渲染提示条与按钮 `补全此前跳过或截断的扫描件（${active.stats.retryableSkippedDocs} 份）`。

- [ ] **Step 4: 运行测试并做全工程类型检查**

Run: `corepack yarn workspace dsh-plugin-huaanwork test tests/huaanwork-host/knowledge-sync-engine.spec.ts tests/huaanwork-host/knowledge-routes.spec.ts tests/huaanwork-host/route-contract.spec.ts tests/huaanwork-host/routes.spec.ts tests/huaanwork-host/knowledge-organizer.spec.ts tests/client-huaanwork/api.spec.ts tests/client-huaanwork/KnowledgeBaseView.spec.tsx && corepack yarn workspace dsh-plugin-huaanwork typecheck`
Expected: PASS。

- [ ] **Step 5: 提交 Task 6**

```bash
git add dsh-plugin-huaanwork/src/huaanwork-host/knowledge/ \
  dsh-plugin-huaanwork/src/huaanwork-host/index.ts \
  dsh-plugin-huaanwork/src/huaanwork-host/routes.ts \
  dsh-plugin-huaanwork/src/huaanwork-host/knowledge-routes.ts \
  dsh-plugin-huaanwork/src/client-huaanwork/ \
  dsh-plugin-huaanwork/tests/
git commit -m "feat(knowledge): add extract_config_hash drift tracking and knowledge.retrySkipped loop"
```

---

### Task 7: M2-2 全仓无头门禁

- [ ] **Step 1: 顺序执行全仓无头检查**

```bash
env -u ELECTRON_RUN_AS_NODE corepack yarn check
git diff --check
```

Expected: 全部退出码 `0`（不与其它 `verify:aa` 任务并发）。

---

## Verification & Real-Machine Acceptance (M2-2)

- **无头门禁**：`corepack yarn workspace dsh-plugin-huaanwork typecheck`、`corepack yarn workspace dsh-plugin-huaanwork test`、`env -u ELECTRON_RUN_AS_NODE corepack yarn check` 全通过，零 `sharp` 运行时导入，离屏安全守卫与 `knowledge.retrySkipped` 109 路由契约全绿。
- **真机验收必测项（规格 §11.2）**：
  1. 在真实打包应用（开启 `allow_network = true`）下触发扫描 PDF 离屏渲染，用本地代理/抓包验证离屏窗口无法发出任何外部或本地网络请求；
  2. 在真实本地/局域网多模态模型（`.local`、RFC1918、公网各一）下验证 `isLanEndpoint` 门禁、`1,568 px` 长边缩放、`.webp` 回退渲染与转写中文质量；
  3. 验证 Host 重启切换 (`adoptHostShell`) 与退出 (`prepareToQuit`) 后无残留离屏 `BrowserWindow` 或 partition 缓存。
