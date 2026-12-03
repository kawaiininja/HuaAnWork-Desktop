# Knowledge Base M2-3 (Embedding + 95% 覆盖率 RRF 混合检索 + 设置页「知识库增强」) 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 对齐 `docs/superpowers/specs/2026-11-24-knowledge-base-design.md`（v2.5 §§6.3、7.1–7.2、9.4、11.1–11.2、12、13），在 M2-1 与 M2-2 基础上交付 M2-3：异步 OpenAI 兼容 `/v1/embeddings` 补向量、按 `(chunk_id, model_key)` 写入 Schema v2 `chunk_embeddings`、Storage Worker 基于 `StatementSync.iterate()` 游标 + 定长小根堆的低内存点积扫描、95% 覆盖率阈值的单库 RRF 混合检索（`fts` / `fts-backfilling` / `fts-fallback` / `hybrid`）、`knowledge.testEmbedding`（`isLanEndpoint` 门禁 + `maskSecrets()` 脱敏且不回显上游报错正文，路由 `109 → 110`），以及设置页「知识库增强」界面（覆盖 M2-2 视觉模型选择与 M2-3 Embedding 配置）。

**Architecture:**
- **前置依赖（必须先落地）：** [M2-1 旧版 Office 提取器计划](docs/superpowers/plans/2026-11-30-knowledge-base-m2-1-legacy-office-extractors.md) 与 [M2-2 条件视觉转写与零出网离屏渲染计划](docs/superpowers/plans/2026-11-30-knowledge-base-m2-2-vision-transcription-offscreen.md)。M2-3 直接复用 M2-2 已持久化的 `ModelEntry.supports_vision`、`AppSettings.knowledge_vision_model_id`、共享无跳转业务出口 `knowledgeHttpFetch`（`dsh-plugin-huaanwork/src/huaanwork-host/knowledge/http-fetch.ts`）以及 `routes.ts` / `host.ts` 的 `notifySettingsChanged()` 刷新钩子，绝不重复实现网络门禁或设置广播逻辑。
- **`model_key` 与归一化向量存储：** 直接使用 Schema v2 已建表 `chunk_embeddings(chunk_id, model_key, dims, vector_blob, updated_at)`（`PRIMARY KEY (chunk_id, model_key)`，`idx_chunk_embeddings_model`），其中 `model_key = sha256(normalizedBaseUrl + '\0' + normalizedModel + '\0' + String(dims))`。入库前在宿主内做 L2 单位化（`1 <= dims <= 4096`，零范数与非有限值显式拒绝）并按小端序 IEEE-754 `Float32` 写入 `Uint8Array`，因此查询时余弦相似度等价于纯点积。Worker 通过扫描库内极少量的 `SELECT DISTINCT dims FROM chunk_embeddings` 并按 `computeEmbeddingModelKey(baseUrl, model, dims)` 匹配现有索引，无需新增表或做启动探测请求即可在重启后零开销识别已有覆盖率。
- **Worker 游标 + 定长小根堆低内存扫描：** `searchVectorTopK` 在 Knowledge Storage Worker 内执行，严格使用 `node:sqlite` 的 `StatementSync.iterate()` 流式游标配合容量上限 `K = 60` 的 `FixedMinHeap`，严禁 `.all()` 一次性装载全库 50,000 片向量。鉴于 `node:sqlite` 返回的 `BLOB`（`Uint8Array`）不保证 4 字节对齐，点积实现必须在 `byteOffset % 4 === 0` 快速路径之外提供 `DataView.getFloat32(..., true)` 非对齐回退路径，并对截断/损坏的 `vector_blob` 做容错跳过。
- **有效文档口径与 95% 覆盖率检索状态机：** 沿用 `storage-db.ts` 的 `ORGANIZE_ELIGIBLE_SQL` 语义，仅统计 `d.status IN ('indexed', 'partial')` 的有效切片作为分母（与已落库的 `skipped` / `error` 文档隔离）。未配 Embedding 走 `fts`；覆盖率 `< 95%` 直接走 `fts-backfilling` 并触发低优先级并发 `1` 异步补跑（绝不阻塞检索与入库）；覆盖率 `>= 95%` 时对查询文本发起 **5 秒硬超时** `embedQuery`：成功则对达标知识库取 Top-60 向量命中并经 `fuseSingleKbRrf`（`Σ 1 / (60 + rank)`）取单库 Top-30 再送入既有 `mergeMultiKbResults` 返回 `hybrid`；超时/HTTP 报错/`allow_network: false` 拦截则透明降级纯 FTS5 并标记 `fts-fallback`。
- **浏览器侧零 Node 依赖告警：** `Settings.tsx` 运行于渲染进程浏览器环境，**严禁导入 `@huaanwork/policy/network`（含 `node:net`）**。设置页复用 `dsh-plugin-huaanwork/src/client-huaanwork/logic/agentsLogic.ts` 已导出的纯浏览器函数 `looksLikeLanUrl` 展示局域网/公网告警与一键跳转「权限」，真正发包前仍由 Host 侧 `knowledgeHttpFetch` / `isLanEndpoint` 执行权威 fail-closed 拦截。

**Tech Stack:** Electron / Node.js（`>=22.19.0` / `>=24.0.0`）、`node:sqlite`（`StatementSync.iterate()` + Schema v2 `chunk_embeddings`）、`node:crypto`（SHA-256）、React 18/19（`Settings.tsx`）+ `styles.css` / `gen:styles`、Vitest + TypeScript。

---

## 全局约束与代码锚点

1. **Type-stripping 约束（`knowledge/*.ts`）：** 该目录下文件可被 Node 直接加载执行，须保持 `import type` 显式类型导入、`import ... from './xxx.ts'`（或 `.js` 与既有模块一致）扩展名、禁用运行时 `enum` 与构造函数参数属性（`constructor(private ...)`）。
2. **路由契约同步（`109 → 110`）：** M2-2 已将路由总数从 `108` 推至 `109`（`knowledge.retrySkipped`）；M2-3 注册第 **110** 条路由 `knowledge.testEmbedding`，必须同步更新：
   - `dsh-plugin-huaanwork/src/client-huaanwork/api.ts`（`ROUTES`）
   - `dsh-plugin-huaanwork/tests/huaanwork-host/routes.spec.ts`
   - `dsh-plugin-huaanwork/tests/huaanwork-host/route-contract.spec.ts`（含 `110` 条长度断言、契约返回键，以及 `125–156` 行 `settings.get` / `settings.set` 校验键集合）
   - `dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-organizer.spec.ts`
   - `dsh-plugin-huaanwork/tests/client-huaanwork/api.spec.ts`
3. **`isLanEndpoint` 语义诚实（无 DNS 解析）：** `@huaanwork/policy/network` 的 `isLanEndpoint` 允许 loopback（`localhost`、`*.localhost`、`127.0.0.0/8`、`::1`）、RFC1918（`10/8`、`172.16/12`、`192.168/16`）、链路本地（`169.254/16`、`fe80::/10`）、IPv6 ULA（`fc00::/7`）与 `*.local` 主机名；不做 DNS 解析（`gpu-box.local` 放行，`nas.internal` 拦截）。UI 文案必须准确说明这一点，严禁误写为“拦截所有内网域名”。
4. **脱敏与零上游正文回显：** `knowledge.testEmbedding` 与后台补向量错误均经 `maskSecrets()`（`dsh-plugin-huaanwork/src/huaanwork-host/knowledge/events.ts`）脱敏，且非 2xx 响应严禁读取并回显原始 HTTP 响应体或 bearer 密钥。
5. **CSS 产物同步：** 修改 `dsh-plugin-huaanwork/src/client-huaanwork/styles.css` 后必须执行 `corepack yarn workspace dsh-plugin-huaanwork gen:styles` 刷新并提交 `styles.generated.ts`。
6. **工作区纪律：** 绝不修改 `deepseek-harness/`；不在计划执行阶段并发运行含 `verify:aa` 的门禁；全仓门禁通过前不做 `git commit`（以下各 Task 的 `git commit` 命令供执行本计划的代理在单步绿灯后使用）。

---

## 交付顺序

| Task | 范围 | 核心产出 |
| ---- | ---- | -------- |
| Task 1 | Embedding 设置契约与向量/堆数学原语 | `AppSettings.knowledge_embedding`、`route-contract` 校验键、`embedding-math.ts` |
| Task 2 | Storage Worker 游标扫描与单库 RRF 融合 | `storage-{protocol,db,worker,client}.ts`、`ranker.ts` (`fuseSingleKbRrf`) |
| Task 3 | 异步 `/v1/embeddings` 客户端与并发 `1` 补跑器 | `embedder.ts`（5s 查询超时、`testEmbeddingEndpoint`、低优先级后台队列） |
| Task 4 | 95% 混合检索状态机与路由 `109 → 110` | `host.ts` 4 模式路由、`notifySettingsChanged()`、`knowledge.testEmbedding` |
| Task 5 | 设置页「知识库增强」UI 与样式生成 | `Settings.tsx`（`supports_vision`、Vision 选择与 50 页只读说明、Embedding、LAN 告警）、`gen:styles` |
| Task 6 | M2 全仓无头门禁与 §11.2 真机验收清单 | `corepack yarn check`、§11.2 macOS/Windows 真机逐项检查表 |

---

## Task 1: `AppSettings.knowledge_embedding` 持久化契约与 `embedding-math.ts`

**Files:**
- Modify: `dsh-plugin-huaanwork/src/huaanwork-host/settings.ts`
- Modify: `dsh-plugin-huaanwork/src/huaanwork-host/routes.ts`
- Create: `dsh-plugin-huaanwork/src/huaanwork-host/knowledge/embedding-math.ts`
- Modify: `dsh-plugin-huaanwork/tests/huaanwork-host/settings.spec.ts`
- Modify: `dsh-plugin-huaanwork/tests/huaanwork-host/route-contract.spec.ts`
- Create: `dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-embedding-math.spec.ts`

**Interfaces:**
```ts
// settings.ts
export type KnowledgeEmbeddingSettings = {
  base_url: string
  model: string
  api_key: string
}
// AppSettings 新增字段（紧接 M2-2 的 knowledge_vision_model_id）：
knowledge_embedding: KnowledgeEmbeddingSettings // 默认 { base_url: '', model: '', api_key: '' }

// knowledge/embedding-math.ts
export const MAX_EMBEDDING_DIMS = 4096
export function normalizeEmbeddingBaseUrl(raw: string): string
export function computeEmbeddingModelKey(baseUrl: string, model: string, dims: number): string
export function encodeUnitVectorBlob(values: readonly number[]): Uint8Array
export function decodeQueryUnitVector(values: readonly number[]): Float32Array
export function dotProductBlob(queryUnit: Float32Array, blob: Uint8Array, expectedDims: number): number
export class FixedMinHeap<T> {
  constructor(capacity: number, compareTie?: (a: T, b: T) => number)
  get size(): number
  push(score: number, item: T): void
  toSortedDesc(): Array<{ score: number; item: T }>
}
```

- [ ] **Step 1: 写失败测试（`knowledge_embedding` 设置契约与向量/小根堆数学原语）**

1. 查看 `dsh-plugin-huaanwork/tests/huaanwork-host/settings.spec.ts` 与 `dsh-plugin-huaanwork/tests/huaanwork-host/route-contract.spec.ts:125-156`（`settings.get` / `settings.set` `CLIENT_REQUIRED_KEYS`），补充断言：
   - `emptySettings().knowledge_embedding` 等于 `{ base_url: '', model: '', api_key: '' }`；
   - `parseSettings()` 对缺失 `knowledge_embedding` 的旧版 `settings.json` 自动回填默认值，对传入对象做 `base_url` / `model` `.trim()` 与非字符串安全兜底；
   - `mergeSettings()` 允许显式传入 `api_key: ''` 清空（无密钥本地 Ollama/vLLM 必需），且当兄弟设置更新（如仅改 `theme`）省略 `knowledge_embedding` 时原值保持不丢；
   - `route-contract.spec.ts` 的 `settings.get` / `settings.set` 必含键列表加入 `knowledge_embedding`。
2. 新建 `dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-embedding-math.spec.ts`：
   ```ts
   import { describe, expect, it } from 'vitest'
   import {
     MAX_EMBEDDING_DIMS,
     computeEmbeddingModelKey,
     decodeQueryUnitVector,
     dotProductBlob,
     encodeUnitVectorBlob,
     FixedMinHeap,
   } from '../../src/huaanwork-host/knowledge/embedding-math.ts'

   describe('embedding-math', () => {
     it('computes deterministic model_key from normalized base_url + \\0 + model + \\0 + dims', () => {
       const k1 = computeEmbeddingModelKey('http://127.0.0.1:11434/v1/', 'bge-m3', 1024)
       const k2 = computeEmbeddingModelKey('http://127.0.0.1:11434/v1', 'bge-m3', 1024)
       const k3 = computeEmbeddingModelKey('http://127.0.0.1:11434/v1', 'bge-m3', 1536)
       const k4 = computeEmbeddingModelKey('http://127.0.0.1:11434/v1', 'nomic-embed-text', 1024)
       expect(k1).toBe(k2)
       expect(k1).toMatch(/^[0-9a-f]{64}$/)
       expect(k1).not.toBe(k3)
       expect(k1).not.toBe(k4)
     })

     it('handles L2 encoding and unaligned SQLite Uint8Array dotProductBlob', () => {
       const blob = encodeUnitVectorBlob([3, 4])
       const query = decodeQueryUnitVector([3, 4])
       expect(blob.byteLength).toBe(8)
       const padded = new Uint8Array(blob.byteLength + 3)
       padded.set(blob, 1)
       const unaligned = padded.subarray(1, 1 + blob.byteLength)
       expect(unaligned.byteOffset % 4).toBe(1)
       expect(dotProductBlob(query, unaligned, 2)).toBeCloseTo(1, 5)
       expect(Number.isNaN(dotProductBlob(query, unaligned.subarray(0, 4), 2))).toBe(true)
     })

     it('rejects empty, >4096 dims, non-finite, and zero-norm vectors', () => {
       expect(() => encodeUnitVectorBlob([])).toThrow()
       expect(() => encodeUnitVectorBlob([0, 0, 0])).toThrow()
       expect(() => encodeUnitVectorBlob([1, Number.NaN])).toThrow()
       expect(() => encodeUnitVectorBlob(new Array(MAX_EMBEDDING_DIMS + 1).fill(1))).toThrow()
     })

     it('bounds FixedMinHeap to capacity K and returns descending top scores', () => {
       const heap = new FixedMinHeap<string>(3)
       for (const [score, item] of [
         [0.2, 'c1'],
         [0.9, 'c2'],
         [0.4, 'c3'],
         [0.95, 'c4'],
         [0.1, 'c5'],
         [0.7, 'c6'],
       ] as const) {
         heap.push(score, item)
       }
       expect(heap.size).toBe(3)
       expect(heap.toSortedDesc().map((x) => x.item)).toEqual(['c4', 'c2', 'c6'])
     })
   })
   ```

- [ ] **Step 2: 运行测试确认失败（Red）**

Run:
```bash
corepack yarn workspace dsh-plugin-huaanwork test \
  tests/huaanwork-host/knowledge-embedding-math.spec.ts \
  tests/huaanwork-host/settings.spec.ts \
  tests/huaanwork-host/route-contract.spec.ts
```
Expected: FAIL（`embedding-math.ts` 与 `knowledge_embedding` 尚未实现）。

- [ ] **Step 3: 实现 `embedding-math.ts` 与 `AppSettings.knowledge_embedding`**

1. 新建 `dsh-plugin-huaanwork/src/huaanwork-host/knowledge/embedding-math.ts`：
   - `normalizeEmbeddingBaseUrl(raw)`：`.trim()` 并去掉末尾多余 `/`；
   - `computeEmbeddingModelKey(baseUrl, model, dims)`：校验 `Number.isInteger(dims) && dims >= 1 && dims <= MAX_EMBEDDING_DIMS`，计算 SHA-256 hex(`${normalizeEmbeddingBaseUrl(baseUrl)}\0${model.trim()}\0${String(dims)}`)；
   - `decodeQueryUnitVector(values)`：校验长度 `1..MAX_EMBEDDING_DIMS`、全部有限、范数 `> 0`，写入 L2 单位化 `Float32Array`；
   - `encodeUnitVectorBlob(values)`：复用上述单位化结果，按 `DataView.setFloat32(i * 4, unit[i], true)` 显式写小端序 `Uint8Array`（跨端字节序一致）；
   - `dotProductBlob(queryUnit, blob, expectedDims)`：校验 `queryUnit.length === expectedDims` 且 `blob.byteLength === expectedDims * 4`（否则返回 `Number.NaN`）；若 `blob.byteOffset % 4 === 0 && isLittleEndianHost` 走 `Float32Array` 视图，否则走 `new DataView(blob.buffer, blob.byteOffset, blob.byteLength).getFloat32(i * 4, true)` 非对齐回退，最后校验累加结果 `Number.isFinite`；
   - `FixedMinHeap<T>`：纯 JS 索引定长二叉最小堆，达到容量后仅当 `score > heap[0].score`（或同分 tie-breaker 更优）时替换堆顶并下沉，`toSortedDesc()` 返回降序数组。
2. 更新 `dsh-plugin-huaanwork/src/huaanwork-host/settings.ts` 与 `routes.ts:733-759`：
   - 定义 `KnowledgeEmbeddingSettings` 并加入 `AppSettings`；更新 `emptySettings()`、`parseSettings()`、`mergeSettings()`；
   - 核对 `routes.ts` `settings.set` 可透传 `knowledge_embedding` 并按 `0o600` 原子写盘（`writeHuaanworkSettings`）。

- [ ] **Step 4: 重跑测试确认绿灯（Green）**

Run:
```bash
corepack yarn workspace dsh-plugin-huaanwork test \
  tests/huaanwork-host/knowledge-embedding-math.spec.ts \
  tests/huaanwork-host/settings.spec.ts \
  tests/huaanwork-host/route-contract.spec.ts
```
Expected: PASS。

- [ ] **Step 5: 提交 Task 1**

```bash
git add dsh-plugin-huaanwork/src/huaanwork-host/settings.ts \
  dsh-plugin-huaanwork/src/huaanwork-host/routes.ts \
  dsh-plugin-huaanwork/src/huaanwork-host/knowledge/embedding-math.ts \
  dsh-plugin-huaanwork/tests/huaanwork-host/settings.spec.ts \
  dsh-plugin-huaanwork/tests/huaanwork-host/route-contract.spec.ts \
  dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-embedding-math.spec.ts
git commit -m "feat(knowledge): add embedding settings contract and L2 vector/heap math"
```

---

## Task 2: Storage Worker 游标向量 Top-K 扫描与单库 `fuseSingleKbRrf`

**Files:**
- Modify: `dsh-plugin-huaanwork/src/huaanwork-host/knowledge/storage-protocol.ts`
- Modify: `dsh-plugin-huaanwork/src/huaanwork-host/knowledge/storage-db.ts`
- Modify: `dsh-plugin-huaanwork/src/huaanwork-host/knowledge/storage-worker.ts`
- Modify: `dsh-plugin-huaanwork/src/huaanwork-host/knowledge/storage-client.ts`
- Modify: `dsh-plugin-huaanwork/src/huaanwork-host/knowledge/ranker.ts`
- Modify/Create: `dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-storage.spec.ts`
- Modify/Create: `dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-text-search.spec.ts`（或新增 `knowledge-hybrid-ranker.spec.ts`）

**Interfaces:**
```ts
// storage-db.ts / storage-client.ts
export interface EmbeddingCoverageState {
  readonly modelKey: string | null
  readonly dims: number | null
  readonly eligibleChunks: number
  readonly embeddedChunks: number
  readonly coverage: number
}
export interface EmbeddingWriteItem {
  readonly chunkId: string
  readonly modelKey: string
  readonly dims: number
  readonly vector: Uint8Array
}
export interface MissingEmbeddingChunk {
  readonly chunkId: string
  readonly docId: string
  readonly content: string
}
export interface VectorKbCandidate extends Omit<SingleKbCandidate, 'bm25'> {
  readonly cosine: number
}
export function resolveEmbeddingModelState(db: DatabaseSync, baseUrl: string, model: string): EmbeddingCoverageState
export function putEmbeddingsBatch(db: DatabaseSync, items: readonly EmbeddingWriteItem[], updatedAt?: number): void
export function listChunksMissingEmbedding(db: DatabaseSync, modelKey: string | null, limit: number): readonly MissingEmbeddingChunk[]
export function searchVectorTopK(db: DatabaseSync, modelKey: string, queryUnitBytes: Uint8Array, dims: number, limit: number): readonly VectorKbCandidate[]

// ranker.ts
export interface HybridRankedCandidate extends Omit<SingleKbCandidate, 'bm25'> {
  readonly bm25?: number
  readonly cosine?: number
  readonly rrfScore: number
}
export function fuseSingleKbRrf(
  ftsHits: readonly SingleKbCandidate[],
  vectorHits: readonly VectorKbCandidate[],
  limit?: number,
): readonly HybridRankedCandidate[]
```

- [ ] **Step 1: 查看 `storage-db.ts` / `ranker.ts` 并编写失败测试**

1. 检查 `dsh-plugin-huaanwork/src/huaanwork-host/knowledge/storage-db.ts`（`searchFts`、`putEmbedding`、`countEmbeddings` 与 `documents` 列名：注意文件字节数列名为 `d.size`，文档状态有效集合沿用 `ORGANIZE_ELIGIBLE_SQL` 的 `d.status IN ('indexed', 'partial')`）及 `storage-protocol.ts` / `storage-worker.ts` / `storage-client.ts` / `ranker.ts`（`mergeMultiKbResults`）。
2. 在 `tests/huaanwork-host/knowledge-storage.spec.ts`（或新建 `tests/huaanwork-host/knowledge-embedding-storage.spec.ts`）补齐覆盖：
   - 保持既有 `putEmbedding` 与 `countEmbeddings(db, docId)` 不破；`putEmbeddingsBatch` 事务批量写入并支持同 `chunk_id` 在不同 `model_key` 下共存；
   - `resolveEmbeddingModelState(baseUrl, model)`：
     - 库空时 `eligibleChunks === 0, coverage === 1`；
     - 仅有旧模型 `model-a` 向量时，查 `model-b` 返回 `modelKey: null, embeddedChunks: 0, coverage: 0`；
     - 已有匹配 `(baseUrl, model, dims)` 向量行时（包含 `indexed` 与已切出有效切片的 `partial` 文档，忽略 `skipped`/`error`），无需外部请求即算出准确 `coverage`；
   - `listChunksMissingEmbedding(modelKey, limit)` 只挑 `d.status IN ('indexed', 'partial')` 且尚未写入该 `modelKey` 的切片；
   - `searchVectorTopK` 通过 `StatementSync.iterate()` 游标扫描并结合 `FixedMinHeap` 取 Top-K，遇到损坏/截断 `vector_blob` 安全跳过不抛错，且经真实 Worker `StorageClient` 往返与 `< 900 ms` 退场全部绿灯。
3. 在 `tests/huaanwork-host/knowledge-text-search.spec.ts`（或 `knowledge-hybrid-ranker.spec.ts`）补齐：
   - `fuseSingleKbRrf`：双路均排第 1 得 `2 / 61`；仅向量命中的语义切片（无任何 FTS 字面交集）保留完整 `locator`、`headingPath`、`sha256`、`extractConfigHash`、`docSize`、`docMtimeMs` 并以 `1 / (60 + vecRank)` 进入前 `limit = 30`；随后接入既有 `mergeMultiKbResults` 保持多库合并语义完整。

- [ ] **Step 2: 运行测试确认失败（Red）**

Run:
```bash
corepack yarn workspace dsh-plugin-huaanwork test \
  tests/huaanwork-host/knowledge-storage.spec.ts \
  tests/huaanwork-host/knowledge-text-search.spec.ts
```
Expected: FAIL（新增存储方法与 `fuseSingleKbRrf` 未定义）。

- [ ] **Step 3: 实现 Worker 游标向量检索与 `fuseSingleKbRrf`**

1. **`storage-db.ts`：**
   - 保留现有 `putEmbedding` 与 `countEmbeddings(db, docId)`；
   - `resolveEmbeddingModelState(db, baseUrl, model)`：
     - 用 `SELECT COUNT(*) AS n FROM chunks c INNER JOIN documents d ON d.doc_id = c.doc_id WHERE d.status IN ('indexed', 'partial')` 计算 `eligibleChunks`；
     - 查 `SELECT DISTINCT dims FROM chunk_embeddings`，对每个候选 `dims` 计算 `candidateKey = computeEmbeddingModelKey(baseUrl, model, dims)`，查询该 `candidateKey` 是否存在（`SELECT 1 FROM chunk_embeddings WHERE model_key = ? LIMIT 1`）并统计 `d.status IN ('indexed', 'partial')` 下已覆盖切片数与 `MAX(ce.updated_at)`；选最新有效匹配，若全无匹配则返回 `{ modelKey: null, dims: null, eligibleChunks, embeddedChunks: 0, coverage: eligibleChunks === 0 ? 1 : 0 }`；
   - `putEmbeddingsBatch(db, items, updatedAt)`：开启事务 `BEGIN IMMEDIATE` ... `COMMIT`（失败 `ROLLBACK`），使用 `INSERT OR REPLACE INTO chunk_embeddings(chunk_id, model_key, dims, vector_blob, updated_at) VALUES (?, ?, ?, ?, ?)`；
   - `listChunksMissingEmbedding(db, modelKey, limit)`：限定 `d.status IN ('indexed', 'partial')`，`modelKey === null` 时按 `c.doc_id, c.ordinal LIMIT ?` 取出首批待补切片以发现模型 `dims`，否则过滤 `NOT EXISTS (SELECT 1 FROM chunk_embeddings ce WHERE ce.chunk_id = c.chunk_id AND ce.model_key = ?)`；
   - `searchVectorTopK(db, kbId, kbName, modelKey, queryUnitBytes, dims, limit)`：
     - 将 `queryUnitBytes`（校验 `dims * 4`）通过小端 `DataView` 解码为对齐 `Float32Array`；
     - 执行 `const stmt = db.prepare(...)` + `for (const row of stmt.iterate(modelKey, dims))`（**禁止 `.all()`**），联接 `documents d` 读取 `d.rel_path`、`d.sha256`、`d.extract_config_hash`、`d.size AS docSize`、`d.mtime_ms AS docMtimeMs`，仅筛选 `d.status IN ('indexed', 'partial')`；
     - 调 `dotProductBlob(queryF32, row.vector_blob, dims)`，跳过 `!Number.isFinite(score)` 行，推入 `FixedMinHeap(limit)`；
     - 遍历结束后仅对 Top-K 出堆元素解析 `JSON.parse(row.locator_json)`，降序返回 `VectorKbCandidate[]`。
2. **`storage-protocol.ts` / `storage-worker.ts` / `storage-client.ts`：** 注册 `resolveEmbeddingModelState`、`putEmbeddingsBatch`、`listChunksMissingEmbedding`、`searchVectorTopK` 的强类型 Worker 消息，确保 `Uint8Array` 经 `worker_threads` 正常克隆传递。
3. **`ranker.ts`：**
   - 实现 `fuseSingleKbRrf(ftsHits, vectorHits, limit = 30)`：按 `chunkId` 汇总两路排名（1-based），计算 `(ftsRank ? 1 / (60 + ftsRank) : 0) + (vecRank ? 1 / (60 + vecRank) : 0)`，按得分降序（同分优先 `ftsRank`、次之 `vecRank`、再 `chunkId` 字典序）截断至 Top-`limit`；
   - 让 `mergeMultiKbResults` 支持接收 `SingleKbCandidate | HybridRankedCandidate`（若某分支字段含 `bm25?` 保持兼容，既有 FTS 行为零回归）。

- [ ] **Step 4: 运行测试确认绿灯（Green）**

Run:
```bash
corepack yarn workspace dsh-plugin-huaanwork test \
  tests/huaanwork-host/knowledge-storage.spec.ts \
  tests/huaanwork-host/knowledge-text-search.spec.ts \
  tests/huaanwork-host/knowledge-organizer.spec.ts
```
Expected: PASS。

- [ ] **Step 5: 提交 Task 2**

```bash
git add dsh-plugin-huaanwork/src/huaanwork-host/knowledge/storage-protocol.ts \
  dsh-plugin-huaanwork/src/huaanwork-host/knowledge/storage-db.ts \
  dsh-plugin-huaanwork/src/huaanwork-host/knowledge/storage-worker.ts \
  dsh-plugin-huaanwork/src/huaanwork-host/knowledge/storage-client.ts \
  dsh-plugin-huaanwork/src/huaanwork-host/knowledge/ranker.ts \
  dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-storage.spec.ts \
  dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-text-search.spec.ts
git commit -m "feat(knowledge): add Worker vector top-K cursor scan and single-KB RRF fusion"
```

---

## Task 3: 异步 `/v1/embeddings` 客户端、`testEmbeddingEndpoint` 与并发 `1` 后台补跑（`embedder.ts`）

**Files:**
- Create: `dsh-plugin-huaanwork/src/huaanwork-host/knowledge/embedder.ts`
- Create: `dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-embedder.spec.ts`

**Interfaces:**
```ts
// knowledge/embedder.ts
export const EMBED_QUERY_TIMEOUT_MS = 5_000
export const EMBED_BACKFILL_BATCH_TIMEOUT_MS = 30_000
export const EMBED_BACKFILL_BATCH_SIZE = 16

export interface EmbeddingEndpointConfig {
  readonly baseUrl: string
  readonly model: string
  readonly apiKey: string
}

export type TestEmbeddingOutcome =
  | { readonly ok: true; readonly dims: number; readonly latencyMs: number; readonly modelKey: string }
  | { readonly ok: false; readonly errorCode: string; readonly message: string }

export function buildEmbeddingsUrl(baseUrl: string): string
export function embedQuery(
  config: EmbeddingEndpointConfig,
  queryText: string,
  opts: { allowNetwork: boolean; timeoutMs?: number; signal?: AbortSignal; fetchImpl?: typeof fetch },
): Promise<{ modelKey: string; dims: number; unitVectorBytes: Uint8Array; unitVector: Float32Array }>
export function testEmbeddingEndpoint(
  config: EmbeddingEndpointConfig,
  allowNetwork: boolean,
  fetchImpl?: typeof fetch,
): Promise<TestEmbeddingOutcome>
export function createEmbeddingBackfillController(deps: ...): EmbeddingBackfillController
```

- [ ] **Step 1: 查看 M2-2 `http-fetch.ts` 与 `events.ts`（`maskSecrets`），编写失败测试**

1. 核对 M2-2 创建的 `dsh-plugin-huaanwork/src/huaanwork-host/knowledge/http-fetch.ts`（`knowledgeHttpFetch` 已封装 `workNetworkGateError({ allowNetwork, baseUrl })`、`redirect: 'manual'`、`readCappedBytes`、超时取消与 `maskSecrets()` 非 2xx 状态整理，不读取上游响应体正文）。
2. 新建 `dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-embedder.spec.ts`（使用 Vitest `describe`/`it`/`expect`/`vi` + 本地可控 mock/回调 `fetchImpl`）：
   - `buildEmbeddingsUrl`：`http://127.0.0.1:11434/v1` / `http://127.0.0.1:11434` 均归一化为 `.../v1/embeddings`，显式传入 `.../v1/embeddings` 不重复拼接；
   - `embedQuery`：
     - `apiKey === ''`（Ollama/vLLM 本地无密钥）时不发 `Authorization` 头；非空时发送 `Bearer <apiKey>`；
     - 拒绝 `301`/`302` 重定向、超 `5,000 ms` 触发超时中止、拒绝 `dims > 4096` 或 `data.length` 不匹配、输出 L2 单位化向量与精确 `modelKey`；
   - `testEmbeddingEndpoint`：
     - `allowNetwork: false` 时：`https://api.openai.com/v1` 与 `http://nas.internal:11434/v1` 直接在门禁返回 `network-blocked`（不发起实际网络请求），`http://127.0.0.1:11434/v1` 与 `http://gpu-box.local:11434/v1` 放行；
     - 上游返回 HTTP `401` / `500` 且正文携带 `"sk-secret-abc999 internal stack trace"` 时，返回 `{ ok: false, errorCode: 'http-error', message }`，断言 `message` **不含** `"internal stack trace"` 或 `"sk-secret-abc999"`（经 `maskSecrets()` 脱敏且零回显正文）；
   - 后台补跑调度器：
     - 多知识库并发排期严格保持 **并发 `1`**，按 `batchSize = 16` 逐批经 `knowledgeHttpFetch` 调用 `/v1/embeddings` 并 `putEmbeddingsBatch`，批间 `setImmediate` 让出事件循环；
     - 当 `resolveEmbeddingModelState` 初始返回 `modelKey: null` 时，第一批响应自然揭示 `dims`，计算 `modelKey` 后入库并继续补齐剩余切片；
     - `cancelKb(kbId)` 在重建/删除时立即中断在途 HTTP 与队列任务；
     - `updateConfig(nextConfig, allowNetwork)` 触发配置变更代际自增，中断旧模型补跑并重排新模型；
     - `dispose()` 立即 abort 在途请求并在 `< 100 ms` 内收敛（不拖垮 1 秒退场预算）；
     - 连续错误触发指数退避（例如 `5s -> 15s -> 60s`）并通过脱敏事件/状态可读，不陷入死循环打满日志或卡死 FTS5。

- [ ] **Step 2: 运行测试确认失败（Red）**

Run:
```bash
corepack yarn workspace dsh-plugin-huaanwork test tests/huaanwork-host/knowledge-embedder.spec.ts
```
Expected: FAIL（`embedder.ts` 尚未创建）。

- [ ] **Step 3: 实现 `embedder.ts`**

1. URL 与请求调用：所有外部 HTTP 请求**全部**走 `./http-fetch.ts` 的 `knowledgeHttpFetch`，禁用重定向（`redirect: 'manual'`）、应用响应上限（如 `4 * 1024 * 1024` 字节足够承载 16×4096 向量 JSON）、执行 `allowNetwork` + `isLanEndpoint`。
2. 解析 OpenAI `/v1/embeddings` 响应 JSON `{ data: [{ index?: number, embedding: number[] }, ...] }`：
   - 按 `index`（若存在）重排并校验返回条数等于输入批大小、同批向量维度一致且均调用 `encodeUnitVectorBlob` 验证通过；
3. `embedQuery` 固定默认 `EMBED_QUERY_TIMEOUT_MS = 5_000`；`testEmbeddingEndpoint` 使用 `{ model, input: 'ping' }` + `5_000 ms` 超时测通并计算延迟与维度，任何错误仅由 `knowledgeHttpFetch` 脱敏状态 + `maskSecrets()` 生成简短中文/可读错误消息，绝不转发上游响应体。
4. `createEmbeddingBackfillController`：
   - 维护单队列与单工位循环（并发严格为 `1`）、每库 `AbortController`、全局 `disposed` 标记与代际版本号 `configEpoch`；
   - 批间通过 `setImmediate` 让出控制权，避免抢占前台 FTS5 与 IPC；
   - 暴露 `getStatus(kbId)` / `dispose()` 供 `host.ts` 与退场预算控制。

- [ ] **Step 4: 运行测试确认绿灯（Green）**

Run:
```bash
corepack yarn workspace dsh-plugin-huaanwork test tests/huaanwork-host/knowledge-embedder.spec.ts
```
Expected: PASS。

- [ ] **Step 5: 提交 Task 3**

```bash
git add dsh-plugin-huaanwork/src/huaanwork-host/knowledge/embedder.ts \
  dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-embedder.spec.ts
git commit -m "feat(knowledge): add async /v1/embeddings client, backfill controller, and testEmbedding"
```

---

## Task 4: `host.ts` 95% 阈值混合检索状态机、设置刷新接线与 `knowledge.testEmbedding` 路由（`109 → 110`）

**Files:**
- Modify: `dsh-plugin-huaanwork/src/huaanwork-host/knowledge/host.ts`
- Modify: `dsh-plugin-huaanwork/src/huaanwork-host/knowledge-routes.ts`
- Modify: `dsh-plugin-huaanwork/src/huaanwork-host/routes.ts`
- Modify: `dsh-plugin-huaanwork/src/huaanwork-host/index.ts`
- Modify: `dsh-plugin-huaanwork/src/client-huaanwork/api.ts`
- Modify: `dsh-plugin-huaanwork/src/client-huaanwork/rpc-types.ts`
- Modify: `dsh-plugin-huaanwork/tests/huaanwork-host/routes.spec.ts`
- Modify: `dsh-plugin-huaanwork/tests/huaanwork-host/route-contract.spec.ts`
- Modify: `dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-organizer.spec.ts`
- Modify: `dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-routes.spec.ts`
- Modify: `dsh-plugin-huaanwork/tests/client-huaanwork/api.spec.ts`
- Create: `dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-hybrid-search.spec.ts`

**Interfaces:**
- `host.ts`:
  - `KnowledgeHostOptions` 支持 `getEmbeddingConfig?: () => EmbeddingEndpointConfig & { allowNetwork: boolean }` 与 `embeddingFetch?: typeof fetch`；
  - 复用并扩展 M2-2 引入的 `notifySettingsChanged()`：刷新视觉统计的同时比较并通知 `backfiller.updateConfig(...)`；
  - 暴露 `testEmbedding(input: { baseUrl: string; model: string; apiKey: string })`。
- RPC 契约（`knowledge.testEmbedding`，路由表第 **110** 条）：
  - 请求：`{ base_url: string; model: string; api_key?: string }`（注意：**明确放行 `api_key: ''`**，仅当缺失时按 `''` 处理，不报错）；
  - 响应（`TestEmbeddingResult`）：`{ ok: boolean; dims?: number; latencyMs?: number; modelKey?: string; errorCode?: string; message?: string }`。

- [ ] **Step 1: 写失败测试（混合检索 4 状态、`model_key` 切换隔离、生命周期取消与 `110` 路由契约）**

1. 新建 `dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-hybrid-search.spec.ts`（在测试内起一个本地 `node:http` `127.0.0.1:0` `/v1/embeddings` 假服务，配合真实 `StorageClient` + `KnowledgeHost`）：
   - **未配置（`base_url: ''` 或 `model: ''`）**：`search()` 返回 `searchMode: 'fts'` 且本地假服务收包为 `0`；
   - **覆盖率 `< 95%`（如 `eligibleChunks = 25`、已埋 `10` 片 `40%`）**：`search()` 立即返回 `searchMode: 'fts-backfilling'`（不等待 `/v1/embeddings` 查询调用），同时触发后台补跑；等待补跑达到 `100%` 后再次检索自动变为 `searchMode: 'hybrid'`；
   - **覆盖率边界 `>= 95%`（`19 / 20 = 95%` 与 `20 / 20 = 100%`）**：即使查询词与文档无字面重叠（FTS5 命中 `0` 条），向量相似切片通过 `fuseSingleKbRrf` 进入 Top-K，返回 `searchMode: 'hybrid'` 且引用元数据完整（通过 `query-tools.ts` `kb_search` 亦正确透传 `searchMode`）；
   - **覆盖率 `>= 95%` 下查询 Embedding 失败（超时 `> 5s` / HTTP `500` / 切 `allow_network: false` + 公网地址）**：搜索**不抛错**，稳定回退纯 FTS5 并标记 `searchMode: 'fts-fallback'`；
   - **切换模型 `model_key` 隔离**：从 `model-a`（100%）切到 `model-b` 触发 `notifySettingsChanged()` 后，新 `model_key` 覆盖率归零，检索立即切为 `fts-backfilling` 并后台按新 `model_key` 补向量，同时保留旧 `model-a` 行以便切回时即时恢复；
   - **删除/重建/退场边界**：`removeKb` / `rebuildKb` 立即取消在途补跑；`host.dispose()` 在 `DEFAULT_KNOWLEDGE_DISPOSE_BUDGET_MS`（950 ms）内完成退场。
2. 更新 4 处路由契约测试 + `knowledge-routes.spec.ts`：
   - 路由总计数 `109 → 110`，新增 `knowledge.testEmbedding`（`POST /huaanwork/knowledge/testEmbedding`）；
   - 验证 `knowledge.testEmbedding` 的 `bodyRecord` 校验、允许空 `api_key: ''`、`allow_network: false` 拦公网、`maskSecrets()` 脱敏、且**绝不篡改已保存的 `settings.json`**。

- [ ] **Step 2: 运行测试确认失败（Red）**

Run:
```bash
corepack yarn workspace dsh-plugin-huaanwork test \
  tests/huaanwork-host/knowledge-hybrid-search.spec.ts \
  tests/huaanwork-host/knowledge-routes.spec.ts \
  tests/huaanwork-host/routes.spec.ts \
  tests/huaanwork-host/route-contract.spec.ts \
  tests/huaanwork-host/knowledge-organizer.spec.ts \
  tests/client-huaanwork/api.spec.ts
```
Expected: FAIL。

- [ ] **Step 3: 在 `host.ts`、`knowledge-routes.ts`、`routes.ts`、`index.ts`、`api.ts` 与 `rpc-types.ts` 接入实现**

1. **`host.ts`：**
   - 创建 `backfiller = createEmbeddingBackfillController(...)`；
   - 在文档索引提交（`ingest` / `sync` / `rescan` 写入有效切片后）以及 `notifySettingsChanged()` 时，若 `baseUrl && model` 非空，对打开且非重建中的知识库调用 `backfiller.scheduleKb(kbId)`（并在 `notifySettingsChanged()` 中传入最新 config + `allowNetwork` 调用 `backfiller.updateConfig(...)`）；
   - 在 `removeKb`、`rebuildKb` 调 `backfiller.cancelKb(kbId)`，在 `dispose()` 内调 `await backfiller.dispose()`（与 M2-2 `visionTranscriber.dispose()` 并行收口于 950 ms 预算内）；
   - 替换 `search()` 中既有 `searchMode: 'fts'` 固定返回逻辑（约第 1244 行）：
     - 先对每个目标知识库运行既有 FTS5 检索与 `rerankSingleKbCandidates`；
     - 读取当前 `{ baseUrl, model, apiKey, allowNetwork }`；未配 `baseUrl` 或 `model` 时直接按 `'fts'` 返回；
     - 逐库调用 `storage.resolveEmbeddingModelState(baseUrl, model)`：
       - 若某库 `eligibleChunks > 0 && coverage < 0.95`：该库保持 FTS5 结果（标记 `'fts-backfilling'`）并触发 `backfiller.scheduleKb(kbId)`；
       - 若至少一个目标库满足 `eligibleChunks > 0 && coverage >= 0.95`：发起单次 `embedQuery(config, query, { allowNetwork, timeoutMs: EMBED_QUERY_TIMEOUT_MS })`：
         - 失败（含超时 / HTTP 错误 / `network-blocked`）：所有参与检索的库安全回退纯 FTS5，标记 `'fts-fallback'`；
         - 成功：对每个 `>= 0.95` 的库执行 `storage.searchVectorTopK(state.modelKey, result.unitVectorBytes, result.dims, 60)` 并调用 `fuseSingleKbRrf(ftsHits, vectorHits, 30)`，标记 `'hybrid'`；
     - 各库候选列表按既有路径送入 `mergeMultiKbResults`，计算 `sourceUnavailable` / `stale` 并把每条命中自带的 `searchMode` 透传到 `query-tools.ts`（`kb_search`）和会话引用持久化。
2. **`knowledge-routes.ts` / `routes.ts` / `index.ts`：**
   - `knowledge-routes.ts` 注册 `knowledge.testEmbedding`（校验 `base_url` 与 `model` 为非空字符串，`api_key` 为可选字符串缺省按 `''`，读取当前 `allow_network` 调 `host.testEmbedding(...)`）；
   - `routes.ts` `settings.set`（M2-2 已在配置变更后调 `getKnowledgeHost()?.notifySettingsChanged()`）补充在 `knowledge_embedding` 变更时一并触发 `notifySettingsChanged()`；
   - `index.ts` 将 `getEmbeddingConfig`（读取最新 `settings.knowledge_embedding` 与 `settings.allow_network`）注入 `createKnowledgeHost`。
3. **`client-huaanwork/api.ts` & `rpc-types.ts`：**
   - `ROUTES` 加入 `'knowledge.testEmbedding'`（总计 110 条）；
   - `rpc-types.ts` 新增 `TestEmbeddingResult`（并确认 `KnowledgeChunkCitationWire.searchMode` 已覆盖 `'fts' | 'fts-backfilling' | 'fts-fallback' | 'hybrid' | 'chunk'`）。

- [ ] **Step 4: 运行全组路由与混合检索测试确认绿灯（Green）**

Run:
```bash
corepack yarn workspace dsh-plugin-huaanwork test \
  tests/huaanwork-host/knowledge-hybrid-search.spec.ts \
  tests/huaanwork-host/knowledge-routes.spec.ts \
  tests/huaanwork-host/routes.spec.ts \
  tests/huaanwork-host/route-contract.spec.ts \
  tests/huaanwork-host/knowledge-organizer.spec.ts \
  tests/client-huaanwork/api.spec.ts
```
Expected: PASS（全部 4 处契约测试严格通过 `110` 条路由断言）。

- [ ] **Step 5: 提交 Task 4**

```bash
git add dsh-plugin-huaanwork/src/huaanwork-host/knowledge/host.ts \
  dsh-plugin-huaanwork/src/huaanwork-host/knowledge-routes.ts \
  dsh-plugin-huaanwork/src/huaanwork-host/routes.ts \
  dsh-plugin-huaanwork/src/huaanwork-host/index.ts \
  dsh-plugin-huaanwork/src/client-huaanwork/api.ts \
  dsh-plugin-huaanwork/src/client-huaanwork/rpc-types.ts \
  dsh-plugin-huaanwork/tests/huaanwork-host/routes.spec.ts \
  dsh-plugin-huaanwork/tests/huaanwork-host/route-contract.spec.ts \
  dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-organizer.spec.ts \
  dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-routes.spec.ts \
  dsh-plugin-huaanwork/tests/client-huaanwork/api.spec.ts \
  dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-hybrid-search.spec.ts
git commit -m "feat(knowledge): wire 95% coverage RRF hybrid search and knowledge.testEmbedding route"
```

---

## Task 5: 设置页「知识库增强」UI 与样式同步（`Settings.tsx` + `styles.css` + `gen:styles`）

**Files:**
- Modify: `dsh-plugin-huaanwork/src/client-huaanwork/Settings.tsx`
- Modify: `dsh-plugin-huaanwork/src/client-huaanwork/styles.css`
- Regenerate: `dsh-plugin-huaanwork/src/client-huaanwork/styles.generated.ts`
- Modify: `dsh-plugin-huaanwork/tests/client-huaanwork/settings.spec.ts`
- Inspect/Modify (if needed): `dsh-plugin-huaanwork/src/client-huaanwork/KnowledgeBaseView.tsx`（确认引用或详情中 `fts-backfilling` / `fts-fallback` / `hybrid` 文案展示完整）

**UI 规格要求（§§6.3、9.4、13 D12）：**
1. **模型列表卡片增加 `supports_vision` 开关与徽标：**
   - 在 `Settings.tsx` 的 `ModelEntry` 与 `Draft` 增加 `supports_vision?: boolean`；
   - 模型编辑表单增加勾选框 `支持图片/PDF 视觉理解（supports_vision）`；已勾选视觉的已保存模型行展示紧凑徽标（如 `视觉`），随既有 `settings.set` 保存 `models`。
2. **「知识库增强」分区（位于 `section === 'model'` 下方，紧跟既有模型/任务配置卡片）：**
   - **视觉转写子区（消费并展示 M2-2 设置）：**
     - 下拉框列出 `自动（跟随当前激活模型）`（`""`）与所有 `supports_vision === true` 的已保存模型；生效状态严格按 M2-2 `resolveVisionModel(settings)` 展示（选 `""` 且当前激活模型支持视觉时显示「已生效：跟随当前激活模型」，激活模型不支持视觉时显示「未启用（当前激活模型不支持视觉）」；若已保存的 `knowledge_vision_model_id` 因模型删除或取消勾选失效，显示失效提示并标记为未启用）；
     - 展示当前状态与只读上限说明：`扫描 PDF / 图片最多转写前 50 页`——**绝不渲染可编辑页数输入框**；
   - **语义向量检索（Embedding）子区：**
     - 三项独立输入，必须带中文 + 括号英文字段名标签：
       - `接口地址（base_url）`（如 `http://127.0.0.1:11434/v1`）
       - `模型名称（model）`（如 `bge-m3`）
       - `接口密钥（api_key，可空）`（密码输入框，允许留空）
     - **纯浏览器侧局域网告警：** 从 `./logic/agentsLogic` 导入 `looksLikeLanUrl`（**绝不导入 `@huaanwork/policy/network`**），且当用户从「权限」标签切回「模型」时确保 `allow_network` 状态保持最新；当 `!allowNetwork && embeddingDraft.base_url.trim() && !looksLikeLanUrl(embeddingDraft.base_url)` 时渲染醒目提示框：准确说明仅环回（`localhost` / `127.0.0.1` / `::1`）、私有网段（`10/8`、`172.16/12`、`192.168/16`、ULA / link-local）和 `*.local` 主机名可免联网访问，公网与普通内网主机名（如 `.internal`，无 DNS 解析）将被拦截，并附带按钮 `前往「权限」开启联网` 点击调用 `onSectionChange('permissions')`。
     - 操作按钮：`测试连接`（调用 `rpcCall('knowledge.testEmbedding', { base_url, model, api_key })`，展示 `连接成功 · 维度 <dims> · <latencyMs> ms` 或脱敏错误信息）与 `保存知识库设置`（写入 `knowledge_vision_model_id` 与 `knowledge_embedding` 并同步刷新）。

- [ ] **Step 1: 在 `dsh-plugin-huaanwork/tests/client-huaanwork/settings.spec.ts` 编写失败 UI 测试**

1. 查看 `dsh-plugin-huaanwork/tests/client-huaanwork/settings.spec.ts` 既有 jsdom 挂载与 `rpcCall` mock 用法；
2. 补齐如下测试断言：
   - 勾选某模型 `supports_vision` 后，该模型出现在「知识库增强」视觉转写下拉列表中，未勾选模型不出现；下拉含 `自动（跟随当前激活模型）`（`""`）选项，且能分别覆盖选 `""` 时当前激活模型支持/不支持视觉的生效状态展示，以及已保存 `knowledge_vision_model_id` 因目标模型删除或取消勾选失效时的失效提示；
   - 页面包含 `最多转写前 50 页` 只读提示，且**不存在**任何可编辑数字页数输入框；
   - Embedding 区域严格渲染 `接口地址（base_url）`、`模型名称（model）`、`接口密钥（api_key，可空）` 三个标签；
   - `allow_network: false` 下输入 `https://api.openai.com/v1` 展示联网告警，点击 `前往「权限」开启联网` 调用 `onSectionChange('permissions')`；改为 `http://127.0.0.1:11434/v1` 或 `http://gpu-box.local:11434/v1` 时不显示该告警；
   - 点击 `测试连接` 触发 `knowledge.testEmbedding`（支持 `api_key === ''`），展示返回维度或脱敏错误；点击保存调用 `settings.set` 提交 `knowledge_vision_model_id` 与 `knowledge_embedding`。

- [ ] **Step 2: 运行客户端测试确认失败（Red）**

Run:
```bash
corepack yarn workspace dsh-plugin-huaanwork test tests/client-huaanwork/settings.spec.ts
```
Expected: FAIL。

- [ ] **Step 3: 实现 `Settings.tsx`、`styles.css`、检验引用模式文案并运行 `gen:styles`**

1. 编辑 `dsh-plugin-huaanwork/src/client-huaanwork/Settings.tsx`：引入 `{ looksLikeLanUrl }` from `'./logic/agentsLogic'`，实现模型视觉开关与「知识库增强」交互表单（确保在 `section === 'model'` 激活时刷新读取最新 `allow_network` 状态）；
2. 检查引用徽标与检索模式展示组件（M1-3 会话引用 / `KnowledgeBaseView.tsx`），确保 `'hybrid'` / `'fts-backfilling'` / `'fts-fallback'` / `'fts'` 各自展示可读中文状态而不退化为同一标签；
3. 在 `dsh-plugin-huaanwork/src/client-huaanwork/styles.css` 添加适配既有视觉规范的「知识库增强」卡片、徽标与告警条样式，并执行：
   ```bash
   corepack yarn workspace dsh-plugin-huaanwork gen:styles
   ```

- [ ] **Step 4: 运行客户端测试与类型检查确认绿灯（Green）**

Run:
```bash
corepack yarn workspace dsh-plugin-huaanwork gen:styles
corepack yarn workspace dsh-plugin-huaanwork test \
  tests/client-huaanwork/settings.spec.ts \
  tests/client-huaanwork/api.spec.ts
corepack yarn workspace dsh-plugin-huaanwork exec tsc -p tsconfig.tests.client.json --noEmit
```
Expected: PASS。

- [ ] **Step 5: 提交 Task 5**

```bash
git add dsh-plugin-huaanwork/src/client-huaanwork/Settings.tsx \
  dsh-plugin-huaanwork/src/client-huaanwork/styles.css \
  dsh-plugin-huaanwork/src/client-huaanwork/styles.generated.ts \
  dsh-plugin-huaanwork/tests/client-huaanwork/settings.spec.ts
git commit -m "feat(client): add knowledge enhancement settings UI for vision and embedding"
```

---

## Task 6: M2 全仓无头门禁与 §11.2 真机验收清单

**Files:**
- 仅验证与门禁检查（如发现类型/测试回归则就地修补后再验证，不扩写需求范围）

- [ ] **Step 1: 顺序执行全部 M2 专项测试与 TypeScript 检查**

```bash
corepack yarn workspace dsh-plugin-huaanwork test \
  tests/huaanwork-host/knowledge-embedding-math.spec.ts \
  tests/huaanwork-host/knowledge-storage.spec.ts \
  tests/huaanwork-host/knowledge-text-search.spec.ts \
  tests/huaanwork-host/knowledge-embedder.spec.ts \
  tests/huaanwork-host/knowledge-hybrid-search.spec.ts \
  tests/huaanwork-host/knowledge-routes.spec.ts \
  tests/huaanwork-host/knowledge-organizer.spec.ts \
  tests/client-huaanwork/settings.spec.ts \
  tests/client-huaanwork/api.spec.ts
corepack yarn workspace dsh-plugin-huaanwork exec tsc -p tsconfig.tests.client.json --noEmit
corepack yarn workspace dsh-plugin-huaanwork exec tsc -p tsconfig.tests.json --noEmit
corepack yarn workspace dsh-plugin-huaanwork typecheck
```
Expected: 全部退出码 `0`（0 失败、0 跳过）。

- [ ] **Step 2: 顺序执行根仓库全量无头门禁与格式检查**

```bash
env -u ELECTRON_RUN_AS_NODE corepack yarn check
git diff --check
```
Expected: 退出码 `0`、`gen:styles` 产物干净、绝不与其它 `verify:aa` 门禁并发执行。

- [ ] **Step 3: 执行并逐项留证 §11.2 M2 真机验收检查表**

在真实打包应用（macOS `.app` 与 Windows 安装包分别留证；未跑通平台须明确标为 Pending/Waived，不得混充 Pass）验证：
1. **旧版 Office 提取（`.doc` / `.xls` / `.ppt`）**：导入 30 份人工构造样本，核对正文提取完整性与 13 种 `statusReason` 在知识库详情页准确可读；
2. **`knowledgeNative` 零出网离屏渲染**：打开含外部 `https://` 图片、字体、`fetch` 与样式的恶意 PDF/HTML 样本，抓包/代理确认离屏窗口零出网请求；
3. **条件视觉与补跑闭环**：在设置页「知识库增强」启用视觉模型后导入超 50 页扫描 PDF 与图片，核对 `MAX_VISION_PDF_PAGES = 50` 截断、普通同步不悄然重跑、`retrySkipped` 补全此前跳过/截断扫描件及退出清理无残留离屏窗口；
4. **Embedding 补跑、混合检索与网络门禁**：
   - 在 `allow_network: false` 下配置无密钥本地 Ollama/vLLM（`127.0.0.1` / `*.local`），确认 `测试连接` 成功、公网与 `.internal` 被拦截且可跳转「权限」；
   - 核对覆盖率 `< 95%` 时返回 `fts-backfilling`、后台补跑至 `>= 95%` 后切为 `hybrid` 并能召回语义无字面重叠文档、停掉本地模型后安全回退 `fts-fallback`；
   - 核对大容量向量库游标扫描内存平稳，且真实 `Cmd+Q` / 退出满足 1 秒退场预算。
