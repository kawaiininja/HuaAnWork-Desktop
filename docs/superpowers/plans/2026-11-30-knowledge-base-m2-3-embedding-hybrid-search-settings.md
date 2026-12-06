# Knowledge Base M2-3 (Embedding + 95% 覆盖率 RRF 混合检索 + 设置页「知识库增强」) 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在 M2-1 与 M2-2 基础上交付可临时停用且保留配置的 OpenAI 兼容 Embedding、低内存向量 Top-30、95% 覆盖率单库 RRF 混合检索、脱敏连通性测试与设置页「知识库增强」，并诚实汇总 M2 全量发布门禁。

**Architecture:**
- **复用既有资产：** M2-3 复用 M2-2 已持久化的 `ModelEntry.supports_vision`、`AppSettings.knowledge_vision_model_id`、共享无跳转出口 `knowledgeHttpFetch`、生产已注入的 `readSettings` 与 `notifySettingsChanged()`。Embedding 配置由 Host 的 `currentEmbeddingContext()` 实时派生，不新增平行 `getEmbeddingConfig` 读取缝；仅保留 `embeddingFetch?: typeof fetch` 作为测试缝。
- **统一端点身份与向量编码：** `model_key = sha256(canonicalBaseUrl + '\0' + model.trim() + '\0' + String(dims))`。裸地址、`/v1`、`/v1/embeddings` 先归一为同一 canonical base URL；query、fragment、userinfo 与不支持的协议显式拒绝，不静默改写端点。向量入库前 L2 单位化并写小端 `Float32`。该 key 不识别同名同维的权重替换；这种部署变化须改模型名或重建索引，M2-3 不新增权重指纹服务。
- **Worker 游标 + 轻量堆：** `searchVectorTopK` 使用 `StatementSync.iterate()`，扫描阶段只把 `chunkId/score` 放入容量 30 的 `FixedMinHeap`，严禁 `.all()` 装载全库向量；Top-K 后再水合正文与溯源字段。非对齐 BLOB 走 `DataView.getFloat32(..., true)`，截断/损坏向量跳过。
- **活体 dims 驱动的 95% 状态机：** 仅统计 `d.status IN ('indexed', 'partial')` 的切片。`enabled=false` 或配置不完整走 `fts`；覆盖率 `<95%` 走 `fts-backfilling` 并异步补跑；预选覆盖率达标时发起一次 5 秒 `embedQuery`，随后必须按返回的 `result.modelKey/result.dims` 重新解析覆盖率。活体 key 达标才取向量 Top-30 并与 FTS 重排后的 Top-30 做 RRF；失配则定向补跑活体 key，绝不使用旧 key 空扫后伪报 `hybrid`。历史 dims 切回时可直接复用其已有覆盖。
- **回填与维护同一停机契约：** 后台批量请求超时 30 秒、全局并发 1。rebind/rebuild/retrySkipped 改库前和 remove 关库前必须 `await cancelAndDrainKb(kbId)`；维护中排期被门闩跳过时，在 Host 解锁后补偿。失败复用现有 `file_error` 告警事件，按 `(kbId, modelKey, errorCode)` 去重，不扩事件 union。
- **旧向量保留与容量边界：** M2-3 不自动清理旧 `model_key`，保留切回能力；这是已裁定的容量债务，不宣称有 LRU、GC 或体积告警。真机验收记录 `index.sqlite`/WAL 增长，重建索引可回收派生向量；用户索引位于 profile，不计入安装包体积。
- **浏览器侧零 Node 依赖：** `Settings.tsx` 只使用纯浏览器 `looksLikeLanUrl` 做提示，禁止导入含 `node:net` 的 `@huaanwork/policy/network`；Host 的 `knowledgeHttpFetch/isLanEndpoint` 仍是权威 fail-closed 门禁。

**Tech Stack:** Electron / Node.js（`>=22.19.0` / `>=24.0.0`）、`node:sqlite`、Schema v2 `chunk_embeddings`、`node:crypto`、React + `styles.css` / `gen:styles`、Vitest + TypeScript。

**Spec:** [`docs/superpowers/specs/2026-11-24-knowledge-base-design.md`](../specs/2026-11-24-knowledge-base-design.md)（v2.5 §§2.3、6.3–6.4、7.1–7.2、8.3、9.3–9.4、10、11.1–11.2、12、13）。

---

## 全局约束与代码锚点

1. **Type-stripping 约束（`knowledge/*.ts`）：** 该目录下文件可被 Node 直接加载执行，须保持 `import type` 显式类型导入、`import ... from './xxx.ts'`（或 `.js` 与既有模块一致）扩展名、禁用运行时 `enum` 与构造函数参数属性（`constructor(private ...)`）。
2. **路由契约同步（`109 → 110`）：** M2-2 已将路由总数从 `108` 推至 `109`（`knowledge.retrySkipped`）；M2-3 注册第 **110** 条路由 `knowledge.testEmbedding`，必须同步更新：
   - `dsh-plugin-huaanwork/src/client-huaanwork/api.ts`（`ROUTES`）
   - `dsh-plugin-huaanwork/tests/huaanwork-host/routes.spec.ts`
   - `dsh-plugin-huaanwork/tests/huaanwork-host/route-contract.spec.ts`：路由总数改 `110`；`settings.get/settings.set` 在 `CLIENT_REQUIRED_KEYS` 与 `SERVER_EXPECTED_KEYS` 两张表都加入 `knowledge_embedding`；新路由必须同时登记 `CLIENT_REQUIRED_KEYS`、`SERVER_EXPECTED_KEYS`、`OPTIONAL_KEYS_WHITELIST`，并用非空条目断言和成功/失败运行时键测试防止 `?? []` 空洞通过。
   - `dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-organizer.spec.ts`
   - `dsh-plugin-huaanwork/tests/client-huaanwork/api.spec.ts`
3. **`isLanEndpoint` 语义诚实（无 DNS 解析）：** `@huaanwork/policy/network` 的 `isLanEndpoint` 允许 loopback（`localhost`、`*.localhost`、`127.0.0.0/8`、`::1`）、RFC1918（`10/8`、`172.16/12`、`192.168/16`）、链路本地（`169.254/16`、`fe80::/10`）、IPv6 ULA（`fc00::/7`）与 `*.local` 主机名；不做 DNS 解析（`gpu-box.local` 放行，`nas.internal` 拦截）。UI 文案必须准确说明这一点，严禁误写为“拦截所有内网域名”。
4. **脱敏与零上游正文回显：** `knowledge.testEmbedding` 与后台补向量错误均经 `maskSecrets()` 脱敏。`knowledge/embedder.ts` 的正确导入是 `../../mask-secrets.ts`，不是 `./events.ts` 或 `../mask-secrets.ts`；非 2xx 响应严禁读取并回显原始 HTTP 响应体或 bearer 密钥。
5. **CSS 产物同步：** 修改 `dsh-plugin-huaanwork/src/client-huaanwork/styles.css` 后必须执行 `corepack yarn workspace dsh-plugin-huaanwork gen:styles` 刷新并提交 `styles.generated.ts`。
6. **工作区与提交纪律：** 绝不修改 `deepseek-harness/`；不并发运行含 `verify:aa` 的门禁。Task 1–5 在各自定向 Green 后按本 Task 文件清单提交；Task 6 最后运行全仓 `check`。Task 6 若发现回归，返回所属 Task 修复、按该 Task 清单提交并重跑全组，不留无主修补。

---

## 规格偏差与 Owner 裁定（2026-12-06，均已采纳）

1. **R-1 / 原 I-5：补回 `enabled`，默认 `false`。** 停用保留配置且零查询、零回填；启用但 `base_url/model` 不完整显示“配置未完整”并继续零请求。
2. **R-2 / 原 I-6：线缆保留 `error`，增加可选 `errorCode`，不公开 `modelKey`。** `modelKey` 仅供内部检索；UI 按稳定错误码渲染自有中文，未知错误才显示脱敏 `error`。
3. **R-3 / 原 I-7：FTS 与向量进入单库 RRF 前各取 Top-30。** FTS 仍是 SQL Top-60 后重排为 30；向量堆容量为 30。本期不采用无相关性证据的向量 Top-60。
4. **R-4 / 原 I-10：本期不自动清理旧模型向量。** 明确容量债务、保留重建回收手段并补磁盘实测；不宣称已有 GC/LRU/告警，后续限额另立任务。
5. **R-5 / 原 I-12：复用 `file_error` 作为回填失败告警。** 不新增 `KnowledgeEventKind`，不采用仅 `console.warn` 的不可见方案；按 `(kbId, modelKey, errorCode)` 聚合去重。

查询 5 秒是前台降级口径，后台批量 30 秒是独立口径，不视为规格冲突。同名同维更换模型权重属于已知边界：当前 key 无法识别，须改模型名或重建索引。

**无需改动项：** 零新增 npm 依赖；无新 Worker 入口，`tsdown.config.ts` 不改；`tsconfig.tests.json` 通配覆盖新 spec；`testEmbedding` 不进 `LONG_RUNNING_METHODS`；`rpc-types.ts` 与 `App.tsx` 已有四态检索模式，Task 5 只核对，不重复实现。

---

## 交付顺序

| Task | 范围 | 核心产出 |
| ---- | ---- | -------- |
| Task 1 | Embedding 设置契约与向量/堆数学原语 | `AppSettings.knowledge_embedding`、`route-contract` 校验键、`embedding-math.ts` |
| Task 2 | Storage Worker 游标扫描与单库 RRF 融合 | `storage-{protocol,db,worker,client}.ts`、`ranker.ts` (`fuseSingleKbRrf`) |
| Task 3 | 异步 `/v1/embeddings` 客户端与并发 `1` 补跑器 | `embedder.ts`（严格响应校验、5s 查询/30s 批量、定向回填、异步排空） |
| Task 4 | 活体 key 混合检索、维护停机与路由 `109 → 110` | `host.ts` 4 模式、`sync-engine.ts` 停机钩子、`file_error`、`knowledge.testEmbedding` |
| Task 5 | 设置页「知识库增强」UI 与样式生成 | `Settings.tsx`（视觉设置、Embedding 开关与配置、LAN 告警）、`gen:styles` |
| Task 6 | 全仓无头门禁与 M2 发布门禁汇总 | `corepack yarn check`、既有证据引用、本期打包/真机/容量增量矩阵 |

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
  enabled: boolean
  base_url: string
  model: string
  api_key: string
}
// AppSettings 新增字段（紧接 M2-2 的 knowledge_vision_model_id）：
knowledge_embedding: KnowledgeEmbeddingSettings
// 默认 { enabled: false, base_url: '', model: '', api_key: '' }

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

1. 查看 `settings.spec.ts` 与 `route-contract.spec.ts` 的三张契约表，补充断言：
   - `emptySettings().knowledge_embedding` 等于 `{ enabled:false, base_url:'', model:'', api_key:'' }`；修改一次返回值中的嵌套字段后，再次调用仍返回默认值，证明没有共享模块级嵌套引用；
   - `parseSettings()` 对缺失字段的旧版 `settings.json` 回填默认值，`enabled` 仅接受 boolean，`base_url/model` `.trim()`，其它非字符串安全兜底；
   - `mergeSettings()` 在字段省略时保留原对象，在字段出现时校验并**整对象替换**，不做原地逐字段合并；允许 `api_key:''` 清空，兄弟设置更新不丢配置；
   - `settings.get/settings.set` 在 `CLIENT_REQUIRED_KEYS` 与 `SERVER_EXPECTED_KEYS` 两张表都加入 `knowledge_embedding`。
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
     normalizeEmbeddingBaseUrl,
   } from '../../src/huaanwork-host/knowledge/embedding-math.ts'

   describe('embedding-math', () => {
     it('canonicalizes equivalent endpoints before computing model_key', () => {
       const forms = [
         'http://127.0.0.1:11434',
         'http://127.0.0.1:11434/v1',
         'http://127.0.0.1:11434/v1/',
         'http://127.0.0.1:11434/v1/embeddings',
       ]
       const keys = forms.map((baseUrl) => computeEmbeddingModelKey(baseUrl, 'bge-m3', 1024))
       expect(new Set(keys).size).toBe(1)
       expect(keys[0]).toMatch(/^[0-9a-f]{64}$/)
       expect(computeEmbeddingModelKey(forms[1]!, 'bge-m3', 1536)).not.toBe(keys[0])
       expect(computeEmbeddingModelKey(forms[1]!, 'nomic-embed-text', 1024)).not.toBe(keys[0])
       expect(normalizeEmbeddingBaseUrl('HTTP://LOCALHOST:11434')).toBe('http://localhost:11434/v1')
       for (const invalid of ['http://h/v1?x=1', 'http://h/v1#x', 'http://u:p@h/v1', 'ftp://h/v1']) {
         expect(() => normalizeEmbeddingBaseUrl(invalid)).toThrow()
       }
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
   - `normalizeEmbeddingBaseUrl(raw)`：用 `new URL(raw.trim())` 解析，只允许 `http:/https:`，拒绝 username/password/search/hash；规范化 hostname 与尾斜杠。路径以 `/v1/embeddings` 结尾时去掉 `/embeddings`，以 `/v1` 结尾时保留，其余路径追加 `/v1`，返回无尾斜杠的 canonical base URL；Task 3 的 `buildEmbeddingsUrl` 必须复用它，禁止第二套拼接规则；
   - `computeEmbeddingModelKey(baseUrl, model, dims)`：校验 `Number.isInteger(dims) && dims >= 1 && dims <= MAX_EMBEDDING_DIMS`，计算 SHA-256 hex(`${normalizeEmbeddingBaseUrl(baseUrl)}\0${model.trim()}\0${String(dims)}`)；
   - `decodeQueryUnitVector(values)`：校验长度 `1..MAX_EMBEDDING_DIMS`、全部有限、范数 `> 0`，写入 L2 单位化 `Float32Array`；
   - `encodeUnitVectorBlob(values)`：复用上述单位化结果，按 `DataView.setFloat32(i * 4, unit[i], true)` 显式写小端序 `Uint8Array`（跨端字节序一致）；
   - `dotProductBlob(queryUnit, blob, expectedDims)`：校验 `queryUnit.length === expectedDims` 且 `blob.byteLength === expectedDims * 4`（否则返回 `Number.NaN`）；若 `blob.byteOffset % 4 === 0 && isLittleEndianHost` 走 `Float32Array` 视图，否则走 `new DataView(blob.buffer, blob.byteOffset, blob.byteLength).getFloat32(i * 4, true)` 非对齐回退，最后校验累加结果 `Number.isFinite`；
   - `FixedMinHeap<T>`：纯 JS 索引定长二叉最小堆，达到容量后仅当 `score > heap[0].score`（或同分 tie-breaker 更优）时替换堆顶并下沉，`toSortedDesc()` 返回降序数组。
2. 更新 `settings.ts` 与 `routes.ts` 的 `settings.set`：
   - 定义四字段 `KnowledgeEmbeddingSettings` 并加入 `AppSettings`；`emptySettings()` 像 `models` 一样克隆嵌套对象；
   - `parseSettings()` 严格解析 boolean/string 并回填默认；`mergeSettings()` 在 `knowledge_embedding` 出现时整对象替换、省略时保留，不原地修改默认对象；
   - 核对 `settings.set` 可透传该字段并按 `0o600` 原子写盘（`writeHuaanworkSettings`）。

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
- Create: `dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-embedding-storage.spec.ts`
- Create: `dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-hybrid-ranker.spec.ts`
- Test only (do not modify): `dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-sync-engine.spec.ts`（既有 `putEmbedding/countEmbeddings` 回归）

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
export function resolveEmbeddingModelState(
  db: DatabaseSync,
  baseUrl: string,
  model: string,
  dims?: number,
): EmbeddingCoverageState
export function putEmbeddingsBatch(db: DatabaseSync, items: readonly EmbeddingWriteItem[], updatedAt?: number): void
export function listChunksMissingEmbedding(
  db: DatabaseSync,
  modelKey: string | null,
  limit: number,
): readonly MissingEmbeddingChunk[]
export function searchVectorTopK(
  db: DatabaseSync,
  kbId: string,
  kbName: string,
  modelKey: string,
  queryUnitBytes: Uint8Array,
  dims: number,
  limit: number,
): readonly VectorKbCandidate[]
// StorageClient 同参，但不传 db，首个参数为 kbId。

// ranker.ts（候选类型统一放这里，避免 storage-db ↔ ranker 的反向 type-only 依赖）
export interface VectorKbCandidate extends Omit<SingleKbCandidate, 'bm25'> {
  readonly cosine: number
}
export interface HybridRankedCandidate extends Omit<SingleKbCandidate, 'bm25'> {
  readonly bm25?: number
  readonly cosine?: number
  readonly rrfScore: number
}
export type RankedKbCandidate = SingleKbCandidate | HybridRankedCandidate
export function fuseSingleKbRrf(
  ftsHits: readonly SingleKbCandidate[],
  vectorHits: readonly VectorKbCandidate[],
  limit?: number,
): readonly HybridRankedCandidate[]
export function mergeMultiKbResults(
  perKbLists: readonly (readonly RankedKbCandidate[])[],
  rawQuery: string,
  topK?: number,
): Array<RankedKbCandidate & { score: number }>
```

- [ ] **Step 1: 查看 `storage-db.ts` / `ranker.ts` 并编写失败测试**

1. 检查 `dsh-plugin-huaanwork/src/huaanwork-host/knowledge/storage-db.ts`（`searchFts`、`putEmbedding`、`countEmbeddings` 与 `documents` 列名：注意文件字节数列名为 `d.size`，文档状态有效集合沿用 `ORGANIZE_ELIGIBLE_SQL` 的 `d.status IN ('indexed', 'partial')`）及 `storage-protocol.ts` / `storage-worker.ts` / `storage-client.ts` / `ranker.ts`（`mergeMultiKbResults`）。
2. 新建 `knowledge-embedding-storage.spec.ts`：
   - `putEmbeddingsBatch` 事务写入、同 `chunk_id` 多模型共存，既有 `putEmbedding/countEmbeddings` 行为不变；
   - 空库 `eligibleChunks=0, coverage=1`；查不存在模型返回零覆盖；`indexed/partial` 纳入、`skipped/error` 排除；
   - 同名模型同时有 1024/1536 维时，省略 `dims` 选 `MAX(updated_at)` 最新匹配，显式传 `dims` 则只解析该活体 key；因此较旧 dims 切回仍能得到原有覆盖，不被误报为零；
   - `listChunksMissingEmbedding` 只返回有效缺失切片；
   - `searchVectorTopK` 在 `limit=30` 时正确取 Top-30，损坏/截断 BLOB 跳过；最终候选包含 `content/locator/headingPath/sha256/extractConfigHash/docSize/docMtimeMs`，并经真实 Worker 往返验证 `Uint8Array` 克隆和既有 `<900 ms` Storage 退场。
3. 新建 `knowledge-hybrid-ranker.spec.ts`：
   - 双路均第 1 得 `2/61`，向量独有命中得 `1/(60+vecRank)`，同分按 FTS rank、向量 rank、`chunkId` 决胜；
   - 向量独有语义切片保留完整正文与溯源字段并进入 `limit=30`；
   - `mergeMultiKbResults` 接收 `RankedKbCandidate` 后仍保持原短语加分、多库名次和 `topK` 截断；FTS-only 调用无需构造 `rrfScore`。

- [ ] **Step 2: 运行测试确认失败（Red）**

Run:
```bash
corepack yarn workspace dsh-plugin-huaanwork test \
  tests/huaanwork-host/knowledge-embedding-storage.spec.ts \
  tests/huaanwork-host/knowledge-hybrid-ranker.spec.ts
```
Expected: FAIL（新增存储方法与 `fuseSingleKbRrf` 未定义）。

- [ ] **Step 3: 实现 Worker 游标向量检索与 `fuseSingleKbRrf`**

1. **`storage-db.ts`：**
   - 保留现有 `putEmbedding` 与 `countEmbeddings(db, docId)`；
   - `resolveEmbeddingModelState(db, baseUrl, model, dims?)`：
     - 用有效状态 JOIN 计算 `eligibleChunks`；
     - `dims` 省略时查 `SELECT DISTINCT dims FROM chunk_embeddings`，为每个候选计算 key、统计有效覆盖与 `MAX(updated_at)`，选最新有效匹配；
     - `dims` 提供时只计算 `computeEmbeddingModelKey(baseUrl, model, dims)` 并解析该 key，允许复用较旧历史 dims；
     - 无匹配返回 `{modelKey:null,dims:null,eligibleChunks,embeddedChunks:0,coverage:eligibleChunks===0?1:0}`；
   - `putEmbeddingsBatch(db, items, updatedAt)`：开启事务 `BEGIN IMMEDIATE` ... `COMMIT`（失败 `ROLLBACK`），使用 `INSERT OR REPLACE INTO chunk_embeddings(chunk_id, model_key, dims, vector_blob, updated_at) VALUES (?, ?, ?, ?, ?)`；
   - `listChunksMissingEmbedding(db, modelKey, limit)`：限定 `d.status IN ('indexed', 'partial')`，`modelKey === null` 时按 `c.doc_id, c.ordinal LIMIT ?` 取出首批待补切片以发现模型 `dims`，否则过滤 `NOT EXISTS (SELECT 1 FROM chunk_embeddings ce WHERE ce.chunk_id = c.chunk_id AND ce.model_key = ?)`；
   - `searchVectorTopK(db, kbId, kbName, modelKey, queryUnitBytes, dims, limit)`：
     - 校验 `queryUnitBytes.byteLength===dims*4`，以小端 `DataView` 解码为对齐 `Float32Array`；
     - 扫描 SQL 只投影 `ce.chunk_id/ce.vector_blob`，JOIN `chunks/documents` 限定有效状态；`for (const row of stmt.iterate(modelKey,dims))` 流式执行，禁止 `.all()`；
     - 点积非有限行跳过，堆项仅为 `{score,item:chunkId}`，容量为调用方 `limit`（生产 30）；
     - 出堆后按 `chunkId` 二次查询水合 `c.chunk_id,c.doc_id,c.ordinal,c.heading_path,c.locator_json,c.content` 与 `d.rel_path,d.sha256,d.extract_config_hash,d.size,d.mtime_ms`；此时才解析 locator，并按堆顺序返回 `VectorKbCandidate[]`，保证短语加分和 excerpt 都有正文。
2. **`storage-protocol.ts` / `storage-worker.ts` / `storage-client.ts`：** 注册 `resolveEmbeddingModelState`、`putEmbeddingsBatch`、`listChunksMissingEmbedding`、`searchVectorTopK` 的强类型 Worker 消息，确保 `Uint8Array` 经 `worker_threads` 正常克隆传递。
3. **`ranker.ts`：**
   - 实现 `fuseSingleKbRrf(ftsHits, vectorHits, limit = 30)`：按 `chunkId` 汇总两路排名（1-based），计算 `(ftsRank ? 1 / (60 + ftsRank) : 0) + (vecRank ? 1 / (60 + vecRank) : 0)`，按得分降序（同分优先 `ftsRank`、次之 `vecRank`、再 `chunkId` 字典序）截断至 Top-`limit`；
   - 将 `mergeMultiKbResults` 的入参与返回类型精确改为 Interfaces 中的 `RankedKbCandidate` 形式；不要把 FTS-only 候选强制构造成 `rrfScore` 必填对象。Task 4 同步把 `host.ts` 的 `perKb` 和调用点改为 `RankedKbCandidate[]`。

- [ ] **Step 4: 运行测试确认绿灯（Green）**

Run:
```bash
corepack yarn workspace dsh-plugin-huaanwork test \
  tests/huaanwork-host/knowledge-embedding-storage.spec.ts \
  tests/huaanwork-host/knowledge-hybrid-ranker.spec.ts \
  tests/huaanwork-host/knowledge-sync-engine.spec.ts \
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
  dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-embedding-storage.spec.ts \
  dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-hybrid-ranker.spec.ts
git commit -m "feat(knowledge): add Worker vector top-K cursor scan and single-KB RRF fusion"
```

---

## Task 3: 异步 `/v1/embeddings` 客户端、`testEmbeddingEndpoint` 与并发 `1` 后台补跑（`embedder.ts`）

**Files:**
- Create: `dsh-plugin-huaanwork/src/huaanwork-host/knowledge/embedder.ts`
- Create: `dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-embedder.spec.ts`

**Interfaces:**
```ts
// knowledge/embedder.ts；存储类型用 import type 引入
export const EMBED_QUERY_TIMEOUT_MS = 5_000
export const EMBED_BACKFILL_BATCH_TIMEOUT_MS = 30_000
export const EMBED_BACKFILL_BATCH_SIZE = 16

export interface EmbeddingEndpointConfig {
  readonly baseUrl: string
  readonly model: string
  readonly apiKey: string
}
export interface ResolvedEmbeddingConfig extends EmbeddingEndpointConfig {
  readonly enabled: boolean
  readonly allowNetwork: boolean
}
export interface EmbeddingBackfillTarget {
  readonly modelKey: string
  readonly dims: number
}
export interface EmbeddingBackfillStatus {
  readonly state: 'queued' | 'running' | 'backoff'
  readonly modelKey: string | null
  readonly dims: number | null
  readonly lastErrorCode?: string
  readonly lastError?: string
  readonly retryAfterMs?: number
}
export interface EmbeddingBackfillDeps {
  readonly getConfig: () => ResolvedEmbeddingConfig
  readonly resolveState: (
    kbId: string,
    baseUrl: string,
    model: string,
    dims?: number,
  ) => Promise<EmbeddingCoverageState>
  readonly listMissing: (
    kbId: string,
    modelKey: string | null,
    limit: number,
  ) => Promise<readonly MissingEmbeddingChunk[]>
  readonly putBatch: (kbId: string, items: readonly EmbeddingWriteItem[]) => Promise<void>
  readonly appendFailure: (
    kbId: string,
    failure: { readonly modelKey: string | null; readonly errorCode: string; readonly message: string },
  ) => Promise<void>
  readonly fetchImpl?: typeof fetch
}
export interface EmbeddingBackfillController {
  scheduleKb(kbId: string, target?: EmbeddingBackfillTarget): void
  updateConfig(): void
  cancelAndDrainKb(kbId: string): Promise<void>
  getStatus(kbId: string): EmbeddingBackfillStatus | undefined
  dispose(): Promise<void>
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
export function createEmbeddingBackfillController(deps: EmbeddingBackfillDeps): EmbeddingBackfillController
```

- [ ] **Step 1: 查看 `http-fetch.ts`、`src/mask-secrets.ts` 与 `events.ts`，编写失败测试**

1. 核对 M2-2 创建的 `dsh-plugin-huaanwork/src/huaanwork-host/knowledge/http-fetch.ts`（`knowledgeHttpFetch` 已封装 `workNetworkGateError({ allowNetwork, baseUrl })`、`redirect: 'manual'`、`readCappedBytes`、超时取消与 `maskSecrets()` 非 2xx 状态整理，不读取上游响应体正文）。
2. 新建 `dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-embedder.spec.ts`（使用 Vitest `describe`/`it`/`expect`/`vi` + 本地可控 mock/回调 `fetchImpl`）：
   - `buildEmbeddingsUrl`：`http://127.0.0.1:11434/v1` / `http://127.0.0.1:11434` 均归一化为 `.../v1/embeddings`，显式传入 `.../v1/embeddings` 不重复拼接；
   - `embedQuery`：
     - `apiKey === ''`（Ollama/vLLM 本地无密钥）时不发 `Authorization` 头；非空时发送 `Bearer <apiKey>`；
     - 拒绝 `301/302`、5 秒超时、`dims>4096`、返回条数不符、截断响应、非法 JSON 与非有限/零范数向量，统一为脱敏 `invalid-response` 或既有网络错误，不抛穿队列；
     - `index` 若出现，全部条目必须恰好覆盖 `0..N-1` 各一次；只有全部缺失才按数组顺序。混合缺失、非整数、负数、重复、越界均拒绝且零写库，补对抗测试证明不会把文本与向量错配；
     - 合法响应输出 L2 单位化向量与精确 `modelKey`；
   - `testEmbeddingEndpoint`：
     - `allowNetwork: false` 时：`https://api.openai.com/v1` 与 `http://nas.internal:11434/v1` 直接在门禁返回 `network-blocked`（不发起实际网络请求），`http://127.0.0.1:11434/v1` 与 `http://gpu-box.local:11434/v1` 放行；
     - 上游返回 HTTP `401` / `500` 且正文携带 `"sk-secret-abc999 internal stack trace"` 时，返回 `{ ok: false, errorCode: 'http-error', message }`，断言 `message` **不含** `"internal stack trace"` 或 `"sk-secret-abc999"`（经 `maskSecrets()` 脱敏且零回显正文）；
   - 后台补跑调度器：
     - 多知识库严格并发 1、`batchSize=16`、批间 `setImmediate`；`enabled=false` 或配置不完整时不发请求；
     - 初始无 key 时允许第一批响应揭示 dims；目标 key 已明确（预选或 `scheduleKb` 显式传入）时，响应 key/dims 不一致必须丢弃该批、零写库，并以活体 key 重排，不得写回旧 key；
     - `cancelAndDrainKb(kbId)` 不仅 abort HTTP，还等待当前循环退出且不再写 Storage 后才 resolve；
     - `updateConfig()` 从注入的 `getConfig()` 读取最新值，配置或启停变化增加 epoch、取消旧任务；禁用后队列与在途任务都停止；
     - `dispose()` 清退避计时器并 abort，在 `<100 ms` 内收敛；
     - 连续错误按 `5s -> 15s -> 60s` 退避；同一 `(kbId,modelKey,errorCode)` 不重复追加事件，状态保留脱敏错误，恢复成功后清除该签名。

- [ ] **Step 2: 运行测试确认失败（Red）**

Run:
```bash
corepack yarn workspace dsh-plugin-huaanwork test tests/huaanwork-host/knowledge-embedder.spec.ts
```
Expected: FAIL（`embedder.ts` 尚未创建）。

- [ ] **Step 3: 实现 `embedder.ts`**

1. URL 与请求：`buildEmbeddingsUrl(baseUrl) = normalizeEmbeddingBaseUrl(baseUrl) + '/embeddings'`。所有 HTTP 走 `knowledgeHttpFetch`，禁用重定向、应用 4 MiB 上限、执行 `allowNetwork/isLanEndpoint`；`apiKey===''` 不发 Authorization，非空只发 Bearer 头。
2. 解析 `{data:[{index?:number,embedding:number[]},...]}` 时先检查 `truncated===false` 与 JSON 可解析，再检查条数、index 完整性、维度一致及单位化。若任一条目带 index，排序前验证其集合严格等于 `0..N-1`；混合缺失或任何非法 index 都返回 `invalid-response`。
3. `embedQuery` 默认 5 秒；`testEmbeddingEndpoint` 用 `{model,input:'ping'}` 和 5 秒超时。内部成功结果保留 `modelKey` 供检索，Task 4 的 RPC 映射不得公开它。错误由 `knowledgeHttpFetch` 的脱敏状态与 `../../mask-secrets.ts` 生成简短消息，绝不读取或转发上游错误正文。
4. `createEmbeddingBackfillController` 按 Interfaces 注入存储与事件回调：维护单队列/单工位、每库 AbortController、`configEpoch`、目标 key 与每库 drain Promise。只有 `resolveState` 找不到 key 时才走首探；目标明确后失配批次不得 `putBatch`。`appendFailure` 前按 `(kbId,modelKey,errorCode)` 去重，`getStatus` 暴露脱敏状态，`cancelAndDrainKb/dispose` 必须等待循环与写库收敛。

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
- Modify: `dsh-plugin-huaanwork/src/huaanwork-host/knowledge/sync-engine.ts`
- Modify: `dsh-plugin-huaanwork/src/huaanwork-host/knowledge-routes.ts`
- Modify: `dsh-plugin-huaanwork/src/huaanwork-host/routes.ts`
- Modify: `dsh-plugin-huaanwork/src/client-huaanwork/api.ts`
- Modify: `dsh-plugin-huaanwork/src/client-huaanwork/rpc-types.ts`
- Modify: `dsh-plugin-huaanwork/tests/huaanwork-host/routes.spec.ts`
- Modify: `dsh-plugin-huaanwork/tests/huaanwork-host/route-contract.spec.ts`
- Modify: `dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-organizer.spec.ts`
- Modify: `dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-routes.spec.ts`
- Modify: `dsh-plugin-huaanwork/tests/client-huaanwork/api.spec.ts`
- Create: `dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-hybrid-search.spec.ts`
- Modify: `dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-sync-engine.spec.ts`（维护前 awaited quiesce 钩子）
- Modify: `dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-query-tools.spec.ts`（检索模式透传）
- Test only (do not modify): `dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-lifecycle.spec.ts`
- Test only (do not modify): `dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-m1-e2e.spec.ts`

**Interfaces:**
- `KnowledgeHostOptions` 只新增 `embeddingFetch?: typeof fetch`；配置由既有 `readSettings` 经 `currentEmbeddingContext(): ResolvedEmbeddingConfig` 派生。`notifySettingsChanged()` 同时刷新视觉统计并调用 `backfiller.updateConfig()`。
- `KnowledgeSyncEngineOptions` 新增 `quiesceEmbeddingForKb?: (kbId:string)=>Promise<void>`；共享 `stopSequence` 在任何切片/FTS/向量替换前 await 它。
- `host.testEmbedding(input:{baseUrl:string;model:string;apiKey:string})` 调 Task 3 后映射为公开线缆，不返回内部 `modelKey`。
- RPC 请求：`{base_url:string;model:string;api_key?:string}`，空字符串密钥合法。
- RPC 响应：
  ```ts
  export type TestEmbeddingResult =
    | { readonly ok:true; readonly dims:number; readonly latencyMs:number }
    | { readonly ok:false; readonly errorCode:string; readonly error:string }
  ```
- `route-contract.spec.ts` 新路由三表：
  ```ts
  CLIENT_REQUIRED_KEYS['knowledge.testEmbedding'] = ['ok']
  SERVER_EXPECTED_KEYS['knowledge.testEmbedding'] = ['ok','dims','latencyMs','error','errorCode']
  OPTIONAL_KEYS_WHITELIST['knowledge.testEmbedding'] = ['dims','latencyMs','error','errorCode']
  ```

- [ ] **Step 1: 写失败测试（混合检索 4 状态、`model_key` 切换隔离、生命周期取消与 `110` 路由契约）**

1. 新建 `dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-hybrid-search.spec.ts`（在测试内起一个本地 `node:http` `127.0.0.1:0` `/v1/embeddings` 假服务，配合真实 `StorageClient` + `KnowledgeHost`）：
   - **停用或配置不完整**：`enabled=false` 即使配置完整也返回 `fts`、零请求且配置仍保留；`enabled=true` 但 `base_url/model` 任一为空同样 `fts`、零请求；
   - **覆盖率 `< 95%`（如 `eligibleChunks = 25`、已埋 `10` 片 `40%`）**：`search()` 立即返回 `searchMode: 'fts-backfilling'`（不等待 `/v1/embeddings` 查询调用），同时触发后台补跑；等待补跑达到 `100%` 后再次检索自动变为 `searchMode: 'hybrid'`；
   - **覆盖率边界 `>= 95%`（`19 / 20 = 95%` 与 `20 / 20 = 100%`）**：即使查询词与文档无字面重叠（FTS5 命中 `0` 条），向量相似切片通过 `fuseSingleKbRrf` 进入 Top-K，返回 `searchMode: 'hybrid'` 且引用元数据完整（通过 `query-tools.ts` `kb_search` 亦正确透传 `searchMode`）；
   - **覆盖率 `>= 95%` 下查询 Embedding 失败（超时 `> 5s` / HTTP `500` / 切 `allow_network: false` + 公网地址）**：搜索**不抛错**，稳定回退纯 FTS5 并标记 `searchMode: 'fts-fallback'`；
   - **切换模型 `model_key` 隔离**：从 `model-a`（100%）切到 `model-b` 触发 `notifySettingsChanged()` 后，新 key 覆盖率归零并定向补跑，旧行保留；
   - **同名模型 dims 漂移**：库内 1024 维满覆盖而假服务改返 1536 维时，查询不得拿旧 key 空扫后标 `hybrid`；应按活体 1536 key 重算覆盖、标 `fts-backfilling` 并定向补齐。随后服务切回 1024 维，必须立即复用旧 1024 覆盖进入 `hybrid`，不得重补；
   - **维护排空**：用可控在途请求证明 rebind/rebuild/retrySkipped 在切片替换前已 await drain，remove 在关 SQLite/删目录前已 drain；rebind 与 retry 的补偿排期发生在 Host 解锁后，零候选 retry 不取消回填；rebuild 成功立即重排，boot 未变化库允许由检索懒恢复；
   - **失败可见性与退场**：同一失败签名只落一条无 `relPath` 的 `file_error`，`filter:'alerts'` 可读且摘要脱敏；`host.dispose()` 在 950 ms 预算内完成。
2. 更新 4 处路由契约测试 + `knowledge-routes.spec.ts`：
   - 路由总计数 `109 → 110`，新增 `knowledge.testEmbedding`（`POST /huaanwork/knowledge/testEmbedding`）；
   - 验证 `bodyRecord`、空 `api_key`、公网门禁、脱敏且不修改已保存设置；分别断言成功实际键 `{ok,dims,latencyMs}`、失败实际键 `{ok,errorCode,error}`，并断言三张表都存在本路由条目，防止 `?? []` 空洞通过。

- [ ] **Step 2: 运行测试确认失败（Red）**

Run:
```bash
corepack yarn workspace dsh-plugin-huaanwork test \
  tests/huaanwork-host/knowledge-hybrid-search.spec.ts \
  tests/huaanwork-host/knowledge-sync-engine.spec.ts \
  tests/huaanwork-host/knowledge-query-tools.spec.ts \
  tests/huaanwork-host/knowledge-lifecycle.spec.ts \
  tests/huaanwork-host/knowledge-m1-e2e.spec.ts \
  tests/huaanwork-host/knowledge-routes.spec.ts \
  tests/huaanwork-host/routes.spec.ts \
  tests/huaanwork-host/route-contract.spec.ts \
  tests/huaanwork-host/knowledge-organizer.spec.ts \
  tests/client-huaanwork/api.spec.ts
```
Expected: FAIL。

- [ ] **Step 3: 在 `host.ts`、`sync-engine.ts`、路由与客户端类型中接入实现**

1. **Host 配置、排期与维护：**
   - 从既有 `readSettings` 派生 `{enabled,baseUrl,model,apiKey,allowNetwork}`，创建 Task 3 `backfiller`；`index.ts` 不新增读取缝；
   - `onIndexCommitted` 与 `notifySettingsChanged` 通过同一 `scheduleEmbedding(kbId,target?)` 排期，门闩为：已打开、非 deleting/maintaining、非 `wiki-reset-pending/index-error`、`enabled=true` 且配置完整；
   - 将 `quiesceEmbeddingForKb=backfiller.cancelAndDrainKb` 注入 `sync-engine`，在共享 `stopSequence` 改库前 await；`remove` 在取得 delete lifecycle lock 后、`shutdownKbForDelete/closeKb` 前 await；
   - rebuild 成功且相位正常时立即排期；rebind 在 `update` 成功 finally 解锁后按 `rebindSucceeded` 补偿；非零 retry 在 `done` 收口解锁后补偿，零候选不取消；`dispose` 与视觉清理并行等待 backfiller；
   - `appendFailure` 用 `appendKnowledgeEvent(neutralKnowledgeRootPath(profileDir,kbId), {kind:'file_error',level:'error',summary:'向量回填失败：<脱敏原因>',detail})`，不传 `relPath`，由控制器去重。
2. **替换 `search()` 固定 `fts` 的逻辑（当前 `host.ts:1296-1376`）：**
   - 先按既有路径做 FTS Top-60 → `rerankSingleKbCandidates` Top-30；`perKb` 与 merge 调用使用 Task 2 `RankedKbCandidate` 类型；
   - `enabled=false` 或配置不完整直接返回 `fts`。否则逐库解析预选 state：有效切片且 `<0.95` 的库标 `fts-backfilling` 并排期，空库保持 `fts`；
   - 至少一库预选达标才发起一次 5 秒 `embedQuery`。失败时所有参与库回退纯 FTS 并标 `fts-fallback`；
   - 成功后，对每个预选达标库用 `resolveEmbeddingModelState(baseUrl,model,result.dims)` 重新解析，并要求 `state.modelKey===result.modelKey && state.coverage>=0.95` 才检索；
   - 活体 key 失配或覆盖不足时，该库标 `fts-backfilling`，调用 `scheduleKb(kbId,{modelKey:result.modelKey,dims:result.dims})`；不得查询旧 key。历史 dims 若已有覆盖则直接复用；
   - 达标库执行 `storage.searchVectorTopK(kbId,kbName,result.modelKey,result.unitVectorBytes,result.dims,30)`，与 FTS Top-30 `fuseSingleKbRrf(...,30)` 后标 `hybrid`；
   - 各库候选送入 `mergeMultiKbResults`，保留 `sourceUnavailable/stale`，把每条命中的 `searchMode` 透传到 `query-tools.ts` 和会话引用持久化。
3. **路由与客户端：**
   - `knowledge-routes.ts` 注册第 110 条路由，校验请求并读取当前 `allow_network`；`host.testEmbedding` 成功映射 `{ok:true,dims,latencyMs}`，失败映射 `{ok:false,errorCode,error:message}`；
   - `routes.ts settings.set` 在 `knowledge_embedding` 变更时调用 `notifySettingsChanged()`；测试连接本身绝不写 settings；
   - `api.ts ROUTES` 加方法，`rpc-types.ts` 按 Interfaces 添加 `TestEmbeddingResult`；既有五值 `searchMode` 联合不改。

- [ ] **Step 4: 运行全组路由与混合检索测试确认绿灯（Green）**

Run:
```bash
corepack yarn workspace dsh-plugin-huaanwork test \
  tests/huaanwork-host/knowledge-hybrid-search.spec.ts \
  tests/huaanwork-host/knowledge-sync-engine.spec.ts \
  tests/huaanwork-host/knowledge-query-tools.spec.ts \
  tests/huaanwork-host/knowledge-lifecycle.spec.ts \
  tests/huaanwork-host/knowledge-m1-e2e.spec.ts \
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
  dsh-plugin-huaanwork/src/huaanwork-host/knowledge/sync-engine.ts \
  dsh-plugin-huaanwork/src/huaanwork-host/knowledge-routes.ts \
  dsh-plugin-huaanwork/src/huaanwork-host/routes.ts \
  dsh-plugin-huaanwork/src/client-huaanwork/api.ts \
  dsh-plugin-huaanwork/src/client-huaanwork/rpc-types.ts \
  dsh-plugin-huaanwork/tests/huaanwork-host/routes.spec.ts \
  dsh-plugin-huaanwork/tests/huaanwork-host/route-contract.spec.ts \
  dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-organizer.spec.ts \
  dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-routes.spec.ts \
  dsh-plugin-huaanwork/tests/client-huaanwork/api.spec.ts \
  dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-hybrid-search.spec.ts \
  dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-sync-engine.spec.ts \
  dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-query-tools.spec.ts
git commit -m "feat(knowledge): wire 95% coverage RRF hybrid search and knowledge.testEmbedding route"
```

---

## Task 5: 设置页「知识库增强」UI 与样式同步（`Settings.tsx` + `styles.css` + `gen:styles`）

**Files:**
- Modify: `dsh-plugin-huaanwork/src/client-huaanwork/Settings.tsx`
- Modify: `dsh-plugin-huaanwork/src/client-huaanwork/styles.css`
- Regenerate: `dsh-plugin-huaanwork/src/client-huaanwork/styles.generated.ts`
- Modify: `dsh-plugin-huaanwork/tests/client-huaanwork/settings.spec.ts`
- Verify only (do not modify): `dsh-plugin-huaanwork/src/client-huaanwork/App.tsx`（`KNOWLEDGE_SEARCH_MODE_LABELS` 已有四态中文）
- Verify only (do not modify): `dsh-plugin-huaanwork/src/client-huaanwork/rpc-types.ts`（Task 4 已添加测试响应类型，既有 `searchMode` 五值完整）

**UI 规格要求（§§6.3、9.4、13 D12）：**
1. **模型列表卡片增加视觉控件（字段已存在）：**
   - `ModelEntry` 与 `Draft` 的 `supports_vision?: boolean` 已由 M2-2 落地，本期只新增勾选框与已保存模型徽标；初值取自正在编辑的 entry；
   - 保留 `settings.spec.ts` 的 B-I5 回归：编辑名称/密钥不得把既有 `true` 变成 `false`，也不得因未定义初值意外重写其它模型字段。
2. **「知识库增强」分区（位于 `section === 'model'` 下方，紧跟既有模型/任务配置卡片）：**
   - **视觉转写子区（消费并展示 M2-2 设置）：**
     - 下拉框列出 `自动（跟随当前激活模型）`（`""`）与所有 `supports_vision === true` 的已保存模型；生效状态严格按 M2-2 `resolveVisionModel(settings)` 展示（选 `""` 且当前激活模型支持视觉时显示「已生效：跟随当前激活模型」，激活模型不支持视觉时显示「未启用（当前激活模型不支持视觉）」；若已保存的 `knowledge_vision_model_id` 因模型删除或取消勾选失效，显示失效提示并标记为未启用）；
     - 展示当前状态与只读上限说明：`扫描 PDF / 图片最多转写前 50 页`——**绝不渲染可编辑页数输入框**；
   - **语义向量检索（Embedding）子区：**
     - 顶部提供 `启用语义向量检索（enabled）` 开关，默认关闭；关闭时保留下列配置并显示「已停用，配置已保留」，启用但地址/模型不完整显示「配置未完整」，两种状态都不得发查询或回填请求；
     - 三项独立输入，必须带中文 + 括号英文字段名标签：
       - `接口地址（base_url）`（如 `http://127.0.0.1:11434/v1`）
       - `模型名称（model）`（如 `bge-m3`）
       - `接口密钥（api_key，可空）`（密码输入框，允许留空）
     - **纯浏览器侧局域网告警：** 从 `./logic/agentsLogic` 导入 `looksLikeLanUrl`（**绝不导入 `@huaanwork/policy/network`**），且当用户从「权限」标签切回「模型」时确保 `allow_network` 状态保持最新；当 `!allowNetwork && embeddingDraft.base_url.trim() && !looksLikeLanUrl(embeddingDraft.base_url)` 时渲染醒目提示框：准确说明仅环回（`localhost` / `127.0.0.1` / `::1`）、私有网段（`10/8`、`172.16/12`、`192.168/16`、ULA / link-local）和 `*.local` 主机名可免联网访问，公网与普通内网主机名（如 `.internal`，无 DNS 解析）将被拦截，并附带按钮 `前往「权限」开启联网` 点击调用 `onSectionChange('permissions')`。
     - 操作按钮：`测试连接` 可在停用时手动测试当前草稿，成功显示维度与延迟；失败优先按 `errorCode` 显示自有中文（`network-blocked` 给权限跳转），未知错误才显示脱敏 `error`，不得直接展示被共享 mask 缺陷污染的整句。`保存知识库设置` 一次提交 `knowledge_vision_model_id` 与完整四字段 `knowledge_embedding`；
     - 扩展 `ModelSettingsPayload` 以读取/回写 `knowledge_vision_model_id` 和 `knowledge_embedding`。这只是响应/草稿类型契约：`rpcCall` 的 params 是 `unknown`，不要声称对象字面量会触发 excess-property 错误。

- [ ] **Step 1: 在 `dsh-plugin-huaanwork/tests/client-huaanwork/settings.spec.ts` 编写失败 UI 测试**

1. 查看 `dsh-plugin-huaanwork/tests/client-huaanwork/settings.spec.ts` 既有 jsdom 挂载与 `rpcCall` mock 用法；
2. 补齐如下测试断言：
   - 勾选某模型 `supports_vision` 后，该模型出现在「知识库增强」视觉转写下拉列表中，未勾选模型不出现；下拉含 `自动（跟随当前激活模型）`（`""`）选项，且能分别覆盖选 `""` 时当前激活模型支持/不支持视觉的生效状态展示，以及已保存 `knowledge_vision_model_id` 因目标模型删除或取消勾选失效时的失效提示；
   - 页面包含 `最多转写前 50 页` 只读提示，且**不存在**任何可编辑数字页数输入框；
   - Embedding 区域严格渲染 `接口地址（base_url）`、`模型名称（model）`、`接口密钥（api_key，可空）` 三个标签；
   - `allow_network: false` 下输入 `https://api.openai.com/v1` 展示联网告警，点击 `前往「权限」开启联网` 调用 `onSectionChange('permissions')`；改为 `http://127.0.0.1:11434/v1` 或 `http://gpu-box.local:11434/v1` 时不显示该告警；
   - Embedding 默认 `enabled=false`；关闭后保存仍保留三字符串配置并显示停用状态，启用但字段不完整显示配置未完整；
   - 点击 `测试连接` 支持空密钥，成功展示维度/延迟；`network-blocked` 按 errorCode 展示稳定中文和权限跳转，未知失败展示脱敏 `error`；
   - 点击保存提交完整 `{enabled,base_url,model,api_key}` 与 `knowledge_vision_model_id`，并核对 `ModelSettingsPayload` 回写不丢字段。

- [ ] **Step 2: 运行客户端测试确认失败（Red）**

Run:
```bash
corepack yarn workspace dsh-plugin-huaanwork test tests/client-huaanwork/settings.spec.ts
```
Expected: FAIL。

- [ ] **Step 3: 实现 `Settings.tsx`、`styles.css`、检验引用模式文案并运行 `gen:styles`**

1. 编辑 `dsh-plugin-huaanwork/src/client-huaanwork/Settings.tsx`：引入 `{ looksLikeLanUrl }` from `'./logic/agentsLogic'`，实现模型视觉开关与「知识库增强」交互表单（确保在 `section === 'model'` 激活时刷新读取最新 `allow_network` 状态）；
2. 核对 `App.tsx` 的 `KNOWLEDGE_SEARCH_MODE_LABELS` 与引用渲染点已覆盖 `'hybrid'/'fts-backfilling'/'fts-fallback'/'fts'`；这些是既有实现，本期不改 `KnowledgeBaseView.tsx`，四态真实预览留 Task 6 验收；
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

## Task 6: 全仓无头门禁与 M2 发布门禁汇总

**Files:**
- 验证阶段不预设功能修补；发现回归时返回所属 Task 修复、测试并提交。
- 实跑打包/真机时新增：`docs/evidence/knowledge-m2-3/` 中对应 JSON、日志与截图；未实跑平台不创建空证据或 PASS 文件。

- [ ] **Step 1: 顺序执行全部 M2 专项测试与 TypeScript 检查**

```bash
corepack yarn workspace dsh-plugin-huaanwork test \
  tests/huaanwork-host/knowledge-embedding-math.spec.ts \
  tests/huaanwork-host/knowledge-embedding-storage.spec.ts \
  tests/huaanwork-host/knowledge-hybrid-ranker.spec.ts \
  tests/huaanwork-host/knowledge-embedder.spec.ts \
  tests/huaanwork-host/knowledge-hybrid-search.spec.ts \
  tests/huaanwork-host/knowledge-sync-engine.spec.ts \
  tests/huaanwork-host/knowledge-query-tools.spec.ts \
  tests/huaanwork-host/knowledge-lifecycle.spec.ts \
  tests/huaanwork-host/knowledge-m1-e2e.spec.ts \
  tests/huaanwork-host/knowledge-routes.spec.ts \
  tests/huaanwork-host/knowledge-organizer.spec.ts \
  tests/client-huaanwork/settings.spec.ts \
  tests/client-huaanwork/api.spec.ts
corepack yarn workspace dsh-plugin-huaanwork exec tsc -p tsconfig.tests.client.json --noEmit
corepack yarn workspace dsh-plugin-huaanwork exec tsc -p tsconfig.tests.json --noEmit
corepack yarn workspace dsh-plugin-huaanwork typecheck
```
Expected: 全部命令退出码 `0`、0 失败。新增 M2-3 用例不得跳过；既有平台条件跳过（如 Linux 大小写卷、Windows/root 权限语义）逐项记录原因，不要求跨平台总跳过数伪为零。

- [ ] **Step 2: 顺序执行根仓库全量无头门禁与格式检查**

```bash
env -u ELECTRON_RUN_AS_NODE corepack yarn check
git diff --check
```
Expected: 退出码 `0`、`gen:styles` 产物干净、绝不与其它 `verify:aa` 门禁并发执行。

- [ ] **Step 3: 汇总既有 M2 证据并执行 M2-3 本期增量验收**

1. **引用已关闭工作，不重复分派旧实施债：**
   - M2-1 Advisory 重查与闭包证据：`docs/evidence/knowledge-m2-1/advisory-recheck.md`、`advisory-recheck.json`、`advisory-recheck-closure.json`；逐行边界审计：`docs/evidence/knowledge-m2-1/boundary-audit.md`。本期零依赖变更，不重跑成新的功能任务；
   - 30 份合成 Office 样本是 M2-1 已落地的无头回归，不是 `E2E-REAL`。真实 Microsoft Office VM 多版本、真加密、复杂页眉页脚与文本框仍为独立真机项，未跑必须标 `BLOCKED/PENDING`；
   - M2-2 macOS 打包、离屏零出网、真实公网 VLM、重启与退出证据引用 `2026-12-04-knowledge-base-m2-2-code-review.md` §§8、10.7、11 及 M2-2 计划验收矩阵；物理 LAN VLM、Windows 与其它未跑平台保持原 `PARTIAL/PENDING/BLOCKED`，不得自动升级为 PASS。
2. **执行 M2-3 打包体积增量：** 每个实际验收平台先用 `superpowers:using-git-worktrees` 在本分支 merge-base 建隔离 baseline，完成子模块/依赖初始化并构建 baseline；候选 HEAD 单独构建。以 macOS arm64 为例：
   ```bash
   mkdir -p .sdd docs/evidence/knowledge-m2-3
   BASE_SHA="$(git merge-base master HEAD)"
   BASELINE_ROOT="$PWD/.sdd/knowledge-m2-3-baseline"
   git worktree add "$BASELINE_ROOT" "$BASE_SHA"
   (cd "$BASELINE_ROOT" && env -u ELECTRON_RUN_AS_NODE corepack yarn workspace dsh-plugin-huaanwork package:dir)
   node "$BASELINE_ROOT/dsh-plugin-huaanwork/scripts/legacy-office-spike/measure.mjs" inventory \
     --app-out-dir "$BASELINE_ROOT/dsh-plugin-huaanwork/dist/mac-arm64" \
     --output "$PWD/docs/evidence/knowledge-m2-3/package-baseline-darwin-arm64.json"
   env -u ELECTRON_RUN_AS_NODE corepack yarn workspace dsh-plugin-huaanwork package:dir
   node dsh-plugin-huaanwork/scripts/legacy-office-spike/measure.mjs inventory \
     --app-out-dir dsh-plugin-huaanwork/dist/mac-arm64 \
     --output docs/evidence/knowledge-m2-3/package-candidate-darwin-arm64.json
   node dsh-plugin-huaanwork/scripts/legacy-office-spike/measure.mjs compare \
     --baseline docs/evidence/knowledge-m2-3/package-baseline-darwin-arm64.json \
     --candidate docs/evidence/knowledge-m2-3/package-candidate-darwin-arm64.json \
     --output docs/evidence/knowledge-m2-3/package-delta-darwin-arm64.json
   ```
   macOS 以外平台使用该机器实际 `app-out-dir` 与平台后缀，不能套用 `mac-arm64` 路径。验收门为 `addedFiles<=1500`、`addedBytes<=134217728`、`removedFiles=0`、`nativeViolations=[]`。零新增 npm 依赖不免除 bundle 增量实测；未跑平台标 `PACKAGED-PENDING`。
3. **在真实打包应用逐项留证：**
   - **启停与门禁：** 默认 `enabled=false` 时保留配置、零请求；启用但字段不完整零请求；`allow_network=false` 下无密钥 `127.0.0.1/*.local` 可测通，公网与 `.internal` 被拦截并可跳转权限；
   - **四态检索：** 覆盖 `<95%` 为 `fts-backfilling`，达标后 `hybrid` 并召回无字面重叠文档，停止模型后 `fts-fallback`，停用后 `fts`；引用芯片和右侧预览分别展示四态中文；
   - **dims 漂移与保留：** 同名模型 1024→1536 维时定向补跑且不假 `hybrid`，切回 1024 可复用旧向量；多次切模型后旧行仍在，本期不宣称自动清理；
   - **维护与退场：** rebind/rebuild/retrySkipped/remove 有在途回填时均能先排空再继续；Windows 特别检查删库/重建后的文件锁与残留，真实 `Cmd+Q`/退出满足 1 秒预算；
   - **容量与性能：** 对受控大库记录扫描耗时、Storage Worker 串行 FTS 响应、RSS，以及切模型前后 `index.sqlite/-wal` 字节。50k×1024 可作为基准场景，但不设易抖动的 CI 硬墙钟；覆盖率缓存只有 profiling 证明需要时另立优化。用户索引体积与安装包体积分表记录，重建可回收派生向量。
4. **状态口径：** 每项按 macOS/Windows 分别记录 `PASS/PARTIAL/PENDING/BLOCKED` 和证据路径。带 PENDING 的里程碑合并不等同发布 PASS；只有 Owner 另行明示才能写 `Waived`，本轮未作此裁定。
