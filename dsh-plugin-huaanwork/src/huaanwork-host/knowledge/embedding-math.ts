/**
 * 知识库 Embedding 的纯数学原语：canonical base URL、`model_key`、L2 单位向量
 * 编解码、非对齐安全的点积与定长 Top-K 小根堆（规格 §7.2 / 计划 Task 1）。
 *
 * 本文件会被 Worker/测试以 `.ts` 源码直接加载（Node type-stripping），因此
 * 不得使用 `enum`、构造器参数属性或 `namespace`；纯类型导入必须写
 * `import type`，相对导入保留 `.ts` 后缀。
 *
 * `normalizeEmbeddingBaseUrl` 是端点身份的唯一口径：Task 3 的
 * `buildEmbeddingsUrl` 必须复用它拼 `/embeddings`，禁止第二套拼接规则，
 * 否则同一端点会因裸地址 / `/v1` / `/v1/embeddings` 写法不同而分裂 `model_key`。
 */

import { createHash } from 'node:crypto'

/** 向量维度上限（规格 §7.2）：单条 embedding 最大 4096 维。 */
export const MAX_EMBEDDING_DIMS = 4096

const EMBEDDINGS_SUFFIX = '/embeddings'
const V1_SUFFIX = '/v1'

/** 宿主字节序探测：小端时对齐的 `Uint8Array` 可直接走 `Float32Array` 视图。 */
const IS_LITTLE_ENDIAN_HOST = new Uint8Array(new Uint16Array([0x0102]).buffer)[0] === 0x02

/**
 * 把用户输入的 Embedding base URL 归一为无尾斜杠的 canonical 形式：
 * `http(s)://host[:port]/<path>/v1`。裸地址、`/v1`、`/v1/`、`/v1/embeddings`
 * 全都归一到同一字符串；query、fragment、userinfo 与其它协议显式拒绝，
 * 避免悄悄改变端点语义（评审 I-9 / N-12）。
 */
export function normalizeEmbeddingBaseUrl(raw: string): string {
  let url: URL
  try {
    url = new URL(raw.trim())
  } catch {
    throw new Error('embedding base URL must be an absolute http(s) URL')
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(`embedding base URL protocol must be http or https, got "${url.protocol}"`)
  }
  if (url.username !== '' || url.password !== '') {
    throw new Error('embedding base URL must not contain credentials')
  }
  if (url.search !== '') throw new Error('embedding base URL must not contain a query string')
  if (url.hash !== '') throw new Error('embedding base URL must not contain a fragment')

  let path = url.pathname.replace(/\/+$/u, '')
  if (path.endsWith(`${V1_SUFFIX}${EMBEDDINGS_SUFFIX}`)) {
    path = path.slice(0, -EMBEDDINGS_SUFFIX.length)
  }
  if (!path.endsWith(V1_SUFFIX)) path = `${path}${V1_SUFFIX}`
  // `url.host` 已小写化 hostname 并省略默认端口（http:80 / https:443）。
  return `${url.protocol}//${url.host}${path}`
}

/**
 * 计算 Embedding 模型身份键（SHA-256 hex）：`canonicalBaseUrl\0model\0dims`。
 * 地址先经 `normalizeEmbeddingBaseUrl` 归一，因此同一端点的常见写法共用一个
 * key；同名同维的权重替换无法被识别，需改模型名或重建索引（规格 §7.2）。
 */
export function computeEmbeddingModelKey(baseUrl: string, model: string, dims: number): string {
  if (!Number.isInteger(dims) || dims < 1 || dims > MAX_EMBEDDING_DIMS) {
    throw new Error(`embedding dims must be an integer between 1 and ${MAX_EMBEDDING_DIMS}`)
  }
  const canonical = normalizeEmbeddingBaseUrl(baseUrl)
  return createHash('sha256').update(`${canonical}\0${model.trim()}\0${String(dims)}`).digest('hex')
}

/** 校验并 L2 单位化：长度 1..4096、全部有限、范数 > 0，否则抛错。 */
function toUnitVector(values: readonly number[]): Float32Array {
  if (values.length < 1 || values.length > MAX_EMBEDDING_DIMS) {
    throw new Error(`embedding vector length must be between 1 and ${MAX_EMBEDDING_DIMS}`)
  }
  let sumSquares = 0
  for (let index = 0; index < values.length; index += 1) {
    const value = values[index]!
    if (!Number.isFinite(value)) throw new Error('embedding vector values must be finite numbers')
    sumSquares += value * value
  }
  if (!(sumSquares > 0) || !Number.isFinite(sumSquares)) {
    throw new Error('embedding vector norm must be finite and greater than zero')
  }
  const norm = Math.sqrt(sumSquares)
  const unit = new Float32Array(values.length)
  for (let index = 0; index < values.length; index += 1) {
    unit[index] = values[index]! / norm
  }
  return unit
}

/**
 * 查询向量：L2 单位化为 `Float32Array`，与 BLOB 内存储精度一致，
 * 让查询侧与索引侧走同一套浮点语义。
 */
export function decodeQueryUnitVector(values: readonly number[]): Float32Array {
  return toUnitVector(values)
}

/**
 * 索引向量：L2 单位化后显式按小端序写入 `Uint8Array`（`DataView.setFloat32`），
 * 保证 macOS / Windows 落盘字节一致；`byteLength` 恒为 `dims * 4`。
 */
export function encodeUnitVectorBlob(values: readonly number[]): Uint8Array {
  const unit = toUnitVector(values)
  const blob = new Uint8Array(unit.length * 4)
  const view = new DataView(blob.buffer, blob.byteOffset, blob.byteLength)
  for (let index = 0; index < unit.length; index += 1) {
    view.setFloat32(index * 4, unit[index]!, true)
  }
  return blob
}

/**
 * 查询单位向量与已存 BLOB 的点积（两者都应是单位向量，结果即余弦相似度）。
 * 维度不符或 BLOB 截断/损坏时返回 `Number.NaN` 交给调用方跳过，不抛错。
 * SQLite 返回的 `Uint8Array` 可能非 4 字节对齐（`byteOffset % 4 !== 0`）或
 * 宿主为大端，此时回退到 `DataView.getFloat32(..., true)` 逐元素读取。
 */
export function dotProductBlob(queryUnit: Float32Array, blob: Uint8Array, expectedDims: number): number {
  if (!Number.isInteger(expectedDims) || expectedDims < 1 || expectedDims > MAX_EMBEDDING_DIMS) {
    return Number.NaN
  }
  if (queryUnit.length !== expectedDims || blob.byteLength !== expectedDims * 4) return Number.NaN
  let sum = 0
  if (blob.byteOffset % 4 === 0 && IS_LITTLE_ENDIAN_HOST) {
    const stored = new Float32Array(blob.buffer, blob.byteOffset, expectedDims)
    for (let index = 0; index < expectedDims; index += 1) {
      sum += queryUnit[index]! * stored[index]!
    }
  } else {
    const view = new DataView(blob.buffer, blob.byteOffset, blob.byteLength)
    for (let index = 0; index < expectedDims; index += 1) {
      sum += queryUnit[index]! * view.getFloat32(index * 4, true)
    }
  }
  return Number.isFinite(sum) ? sum : Number.NaN
}

interface HeapEntry<T> {
  readonly score: number
  readonly item: T
  /** 插入序号：同分且无 tie-breaker 时保留先到者（稳定 Top-K）。 */
  readonly order: number
}

/**
 * 定长 Top-K 小根堆：堆顶是当前 K 条中最差的一条；达到容量后仅当新条目
 * 更优（分数更高，或同分时 tie-breaker 判定更优、无 tie-breaker 时先到者优先）
 * 才替换堆顶并下沉。`toSortedDesc()` 返回按分数降序、同分按 tie-breaker
 * 升序（无 tie-breaker 时先到者在前）的稳定数组。
 */
export class FixedMinHeap<T> {
  private readonly capacity: number
  private readonly compareTie: ((a: T, b: T) => number) | undefined
  private readonly heap: Array<HeapEntry<T>> = []
  private nextOrder = 0

  constructor(capacity: number, compareTie?: (a: T, b: T) => number) {
    if (!Number.isInteger(capacity) || capacity < 1) {
      throw new Error('FixedMinHeap capacity must be a positive integer')
    }
    this.capacity = capacity
    this.compareTie = compareTie
  }

  get size(): number {
    return this.heap.length
  }

  push(score: number, item: T): void {
    // 损坏向量会产出 NaN/Infinity 分数；直接丢弃，避免污染 Top-K 结果。
    if (!Number.isFinite(score)) return
    const entry: HeapEntry<T> = { score, item, order: this.nextOrder }
    this.nextOrder += 1
    if (this.heap.length < this.capacity) {
      this.heap.push(entry)
      this.siftUp(this.heap.length - 1)
      return
    }
    const root = this.heap[0]!
    if (!this.isWorse(root, entry)) return
    this.heap[0] = entry
    this.siftDown(0)
  }

  toSortedDesc(): Array<{ score: number; item: T }> {
    return this.heap
      .slice()
      .sort((left, right) => (this.isWorse(left, right) ? 1 : -1))
      .map(({ score, item }) => ({ score, item }))
  }

  /** 小根堆序：返回 true 表示 `left` 比 `right` 更差、应更靠近堆顶。 */
  private isWorse(left: HeapEntry<T>, right: HeapEntry<T>): boolean {
    if (left.score !== right.score) return left.score < right.score
    if (this.compareTie) {
      const tied = this.compareTie(left.item, right.item)
      // 比较器约定：负数表示 left 更优（排在前面）。
      if (tied !== 0) return tied > 0
    }
    return left.order > right.order
  }

  private siftUp(startIndex: number): void {
    let index = startIndex
    while (index > 0) {
      const parent = (index - 1) >> 1
      if (!this.isWorse(this.heap[index]!, this.heap[parent]!)) break
      const tmp = this.heap[index]!
      this.heap[index] = this.heap[parent]!
      this.heap[parent] = tmp
      index = parent
    }
  }

  private siftDown(startIndex: number): void {
    let index = startIndex
    const length = this.heap.length
    for (;;) {
      const left = index * 2 + 1
      const right = left + 1
      let worst = index
      if (left < length && this.isWorse(this.heap[left]!, this.heap[worst]!)) worst = left
      if (right < length && this.isWorse(this.heap[right]!, this.heap[worst]!)) worst = right
      if (worst === index) return
      const tmp = this.heap[index]!
      this.heap[index] = this.heap[worst]!
      this.heap[worst] = tmp
      index = worst
    }
  }
}
