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
