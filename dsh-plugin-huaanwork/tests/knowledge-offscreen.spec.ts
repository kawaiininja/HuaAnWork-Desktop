/**
 * 知识库视觉离屏渲染的纯逻辑契约:窗口参数、零出网守卫与入参校验。
 *
 * 本模块不加载 Electron;真实 Electron 对 `about:blank` / `data:` / `blob:` 的
 * 拦截表现与 partition 对抗探针在 Task 3 用真实 Electron 实测。
 */
import { describe, expect, it, vi } from 'vitest'
import { buildScannedImagePdf, buildVisionImageHeader } from './fixtures/knowledge/generators.ts'
import { readKnowledgeImageHeader, readKnowledgePdfOperatorList, validateKnowledgeImageByteLength } from '../src/knowledge-offscreen.ts'
import {
  computePdfRenderScale,
  computeScaledDimensions,
  createKnowledgeOffscreenPartition,
  installKnowledgeOffscreenGuards,
  KNOWLEDGE_OFFSCREEN_MAX_PAGES_PER_BATCH,
  KNOWLEDGE_OFFSCREEN_MAX_PDF_BYTES,
  KNOWLEDGE_OFFSCREEN_PARTITION,
  KNOWLEDGE_OFFSCREEN_TIMEOUT_MS,
  knowledgeOffscreenWindowOptions,
  KNOWLEDGE_PDF_RENDER_MAX_UPSCALE,
  KNOWLEDGE_VISION_MAX_EDGE_PX,
  validateRenderPdfPagesInput,
  validateScaleImageInput,
  type KnowledgeOffscreenSessionLike,
  type KnowledgeOffscreenWebContentsLike,
} from '../src/knowledge-offscreen.ts'

const PARTITION = 'huaanwork-kb-vision-test'

it('rejects an oversized PDF image in the real offscreen pdfjs path before canvas allocation', async () => {
  await import('../src/knowledge-offscreen-renderer.ts')
  const bridge = (globalThis as unknown as {
    __huaanworkKnowledgeOffscreen: {
      pushPdfChunk(base64: string): void
      renderPdfPages(pages: number[], maxEdge: number): Promise<unknown>
      dispose(): void
    }
  }).__huaanworkKnowledgeOffscreen
  // Tiny DCT stream, huge declared dimensions; never allocate the claimed bitmap.
  const bytes = buildScannedImagePdf(1, { imageWidth: 6000, imageHeight: 6000, brokenImage: true })
  bridge.pushPdfChunk(bytes.toString('base64'))
  try {
    await expect(bridge.renderPdfPages([1], 1568)).rejects.toThrow(/incomplete PDF operator list|maximum allowed size/u)
  } finally {
    bridge.dispose()
  }
})

it('renders a standard A4 PDF page at up to 2x scale in the headless offscreen pdfjs bridge', async () => {
  await import('../src/knowledge-offscreen-renderer.ts')
  const bridge = (globalThis as unknown as {
    __huaanworkKnowledgeOffscreen: {
      pushPdfChunk(base64: string): void
      renderPdfPages(pages: number[], maxEdge: number): Promise<Array<{ page: number; imageBase64: string; mimeType: string; width: number; height: number }>>
      dispose(): void
    }
  }).__huaanworkKnowledgeOffscreen
  const a4Bytes = buildScannedImagePdf(1, { mode: 'vector', pageWidth: 595.28, pageHeight: 841.89 })
  const createdCanvases: Array<{ width: number; height: number; fillCalls: number }> = []
  const originalDocument = globalThis.document
  const stubContext = (canvasRef: { width: number; height: number }, record: { fillCalls: number }) => ({
    canvas: canvasRef,
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    miterLimit: 10,
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    fillRect: () => { record.fillCalls += 1 },
    save: () => undefined,
    restore: () => undefined,
    scale: () => undefined,
    translate: () => undefined,
    transform: () => undefined,
    setTransform: () => undefined,
    resetTransform: () => undefined,
    setLineDash: () => undefined,
    beginPath: () => undefined,
    closePath: () => undefined,
    moveTo: () => undefined,
    lineTo: () => undefined,
    bezierCurveTo: () => undefined,
    quadraticCurveTo: () => undefined,
    rect: () => undefined,
    clip: () => undefined,
    fill: () => undefined,
    stroke: () => undefined,
    clearRect: () => undefined,
    drawImage: () => undefined,
    createImageData: (w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
    putImageData: () => undefined,
    getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
    measureText: () => ({ width: 0 }),
    fillText: () => undefined,
    strokeText: () => undefined,
  })
  globalThis.document = {
    createElement: (tag: string) => {
      if (tag !== 'canvas') throw new Error(`unexpected element: ${tag}`)
      const record = { width: 0, height: 0, fillCalls: 0 }
      createdCanvases.push(record)
      const canvasEl = {
        get width() { return record.width },
        set width(value: number) { record.width = value },
        get height() { return record.height },
        set height(value: number) { record.height = value },
        getContext: () => ctx,
        toDataURL: (mime: string) => mime === 'image/jpeg' ? 'data:image/jpeg;base64,/9j/dGVzdA==' : 'data:image/png;base64,iVBOR',
      }
      const ctx = stubContext(canvasEl, record)
      return canvasEl
    },
  } as unknown as Document
  bridge.pushPdfChunk(a4Bytes.toString('base64'))
  try {
    const pages = await bridge.renderPdfPages([1], 1568)
    expect(pages).toEqual([
      { page: 1, imageBase64: '/9j/dGVzdA==', mimeType: 'image/jpeg', width: 1109, height: 1568 },
    ])
    expect(createdCanvases[0]?.fillCalls).toBeGreaterThanOrEqual(1)
  } finally {
    bridge.dispose()
    globalThis.document = originalDocument
  }
})

it('enforces page batch bounds and maxEdgePx bounds inside the page-side bridge', async () => {
  await import('../src/knowledge-offscreen-renderer.ts')
  const bridge = (globalThis as unknown as {
    __huaanworkKnowledgeOffscreen: {
      renderPdfPages(pages: number[], maxEdge: number): Promise<unknown>
    }
  }).__huaanworkKnowledgeOffscreen
  await expect(bridge.renderPdfPages([], 1568)).rejects.toThrow(/1 to 3/u)
  await expect(bridge.renderPdfPages([1, 2, 3, 4], 1568)).rejects.toThrow(/1 to 3/u)
  await expect(bridge.renderPdfPages([2, 1], 1568)).rejects.toThrow(/ascending positive integer/u)
  await expect(bridge.renderPdfPages([1], 63)).rejects.toThrow(/maxEdgePx/u)
  await expect(bridge.renderPdfPages([1], 1569)).rejects.toThrow(/maxEdgePx/u)
})

it('preserves PNG output without white backdrop in page-side scaleImage for non-JPEG inputs', async () => {
  await import('../src/knowledge-offscreen-renderer.ts')
  const bridge = (globalThis as unknown as {
    __huaanworkKnowledgeOffscreen: {
      scaleImage(imageBase64: string, mimeType: string, maxEdgePx: number): Promise<{ imageBase64: string; mimeType: string; width: number; height: number }>
    }
  }).__huaanworkKnowledgeOffscreen
  const originalDocument = globalThis.document
  const originalCreateImageBitmap = globalThis.createImageBitmap
  const fillCalls: string[] = []
  globalThis.createImageBitmap = vi.fn(async () => ({ width: 3136, height: 1568, close: vi.fn() }) as unknown as ImageBitmap)
  globalThis.document = {
    createElement: () => {
      const ctx = {
        fillStyle: '',
        fillRect: () => { fillCalls.push(String(ctx.fillStyle)) },
        drawImage: vi.fn(),
      }
      return {
        width: 0,
        height: 0,
        getContext: () => ctx,
        toDataURL: (mime: string) => mime === 'image/png' ? 'data:image/png;base64,iVBORw0KGgo=' : 'data:image/jpeg;base64,/9j/anBn',
      }
    },
  } as unknown as Document
  try {
    const webpScaled = await bridge.scaleImage('UklGRg==', 'image/webp', 1568)
    expect(webpScaled).toEqual({ imageBase64: 'iVBORw0KGgo=', mimeType: 'image/png', width: 1568, height: 784 })
    expect(fillCalls).toEqual([])

    const jpegScaled = await bridge.scaleImage('/9j/AA==', 'image/jpeg', 1568)
    expect(jpegScaled).toEqual({ imageBase64: '/9j/anBn', mimeType: 'image/jpeg', width: 1568, height: 784 })
    expect(fillCalls).toEqual(['#ffffff'])
  } finally {
    globalThis.document = originalDocument
    globalThis.createImageBitmap = originalCreateImageBitmap
  }
})

describe('readKnowledgePdfOperatorList', () => {
  it('resolves when _renderPageChunk signals lastChunk and rejects on incomplete delivery', async () => {
    const completePage = {
      _renderPageChunk(chunk: { lastChunk?: boolean }) {
        return chunk
      },
      async getOperatorList() {
        this._renderPageChunk({ lastChunk: true })
        return { fnArray: [1], argsArray: [[]] }
      },
    }
    await expect(readKnowledgePdfOperatorList(completePage)).resolves.toEqual({ fnArray: [1], argsArray: [[]] })

    const incompletePage = {
      _renderPageChunk(chunk: { lastChunk?: boolean }) {
        return chunk
      },
      async getOperatorList() {
        return { fnArray: [], argsArray: [] }
      },
    }
    await expect(readKnowledgePdfOperatorList(incompletePage)).rejects.toThrow(/incomplete PDF operator list/u)
  })
})

function fakeSession(): {
  session: KnowledgeOffscreenSessionLike
  onBeforeRequest: ReturnType<typeof vi.fn>
  setPermissionCheckHandler: ReturnType<typeof vi.fn>
  setPermissionRequestHandler: ReturnType<typeof vi.fn>
} {
  const onBeforeRequest = vi.fn()
  const setPermissionCheckHandler = vi.fn()
  const setPermissionRequestHandler = vi.fn()
  const session: KnowledgeOffscreenSessionLike = {
    webRequest: { onBeforeRequest },
    setPermissionCheckHandler,
    setPermissionRequestHandler,
  }
  return { session, onBeforeRequest, setPermissionCheckHandler, setPermissionRequestHandler }
}

type NavigationListener = (event: { preventDefault(): void }) => void

function fakeContents(): {
  contents: KnowledgeOffscreenWebContentsLike
  listeners: Map<string, NavigationListener>
  on: ReturnType<typeof vi.fn>
  off: ReturnType<typeof vi.fn>
  setWindowOpenHandler: ReturnType<typeof vi.fn>
} {
  const listeners = new Map<string, NavigationListener>()
  const on = vi.fn((event: string, listener: NavigationListener) => { listeners.set(event, listener) })
  const off = vi.fn((event: string) => { listeners.delete(event) })
  const setWindowOpenHandler = vi.fn()
  const contents: KnowledgeOffscreenWebContentsLike = { on, off, setWindowOpenHandler }
  return { contents, listeners, on, off, setWindowOpenHandler }
}

describe('knowledge offscreen constants', () => {
  it('pins the shared vision limits from the plan', () => {
    expect(KNOWLEDGE_VISION_MAX_EDGE_PX).toBe(1_568)
    expect(KNOWLEDGE_OFFSCREEN_MAX_PAGES_PER_BATCH).toBe(3)
    expect(KNOWLEDGE_OFFSCREEN_TIMEOUT_MS).toBe(30_000)
    expect(KNOWLEDGE_OFFSCREEN_MAX_PDF_BYTES).toBe(50 * 1024 * 1024)
  })
})

describe('createKnowledgeOffscreenPartition', () => {
  it('names the isolated non-persistent partition from a single segment id', () => {
    expect(createKnowledgeOffscreenPartition('runtime-1')).toBe('huaanwork-kb-vision-runtime-1')
    expect(KNOWLEDGE_OFFSCREEN_PARTITION).toMatch(/^huaanwork-kb-vision-/u)
    expect(KNOWLEDGE_OFFSCREEN_PARTITION.toLowerCase().startsWith('persist:')).toBe(false)
  })

  it('rejects ids that are not a single path segment', () => {
    expect(() => createKnowledgeOffscreenPartition('')).toThrow(/single segment/)
    expect(() => createKnowledgeOffscreenPartition('a:b')).toThrow(/single segment/)
    expect(() => createKnowledgeOffscreenPartition('../escape')).toThrow(/single segment/)
  })
})

describe('knowledgeOffscreenWindowOptions', () => {
  it('builds an invisible sandboxed window pinned to the given non-persistent partition', () => {
    const options = knowledgeOffscreenWindowOptions(PARTITION)
    expect(options.show).toBe(false)
    expect(options.webPreferences).toMatchObject({
      offscreen: true,
      sandbox: true,
      nodeIntegration: false,
      contextIsolation: true,
      webSecurity: true,
      plugins: false,
    })
    // hy4-2-I-2:窗口参数必须与守卫 session 同源绑定同一个非持久 partition。
    expect(options.webPreferences.partition).toBe(PARTITION)
    expect(options.webPreferences).not.toHaveProperty('preload')
  })

  it('rejects persistent partitions and empty names', () => {
    expect(() => knowledgeOffscreenWindowOptions(`persist:${PARTITION}`)).toThrow(/non-persistent/)
    expect(() => knowledgeOffscreenWindowOptions('')).toThrow(/non-persistent/)
  })
})

describe('installKnowledgeOffscreenGuards', () => {
  it('cancels every request on the partition without any urls filter', () => {
    const { session, onBeforeRequest } = fakeSession()
    const { contents } = fakeContents()
    const dispose = installKnowledgeOffscreenGuards(session, contents)
    try {
      // 零出网绝对红线:只传监听器,绝不带 urls filter / scheme 白名单。
      expect(onBeforeRequest).toHaveBeenCalledTimes(1)
      const registration = onBeforeRequest.mock.calls[0]!
      expect(registration).toHaveLength(1)
      const listener = registration[0] as (
        details: { url: string },
        callback: (response: { cancel: boolean }) => void,
      ) => void
      const urls = [
        'http://127.0.0.1:1234/',
        'https://api.example.com/v1',
        'ws://127.0.0.1:1234/socket',
        'wss://api.example.com/socket',
        'file:///tmp/secret.pdf',
        'ftp://example.com/file',
        'data:text/plain,hello',
        'blob:null/00000000-0000-4000-8000-000000000000',
        'custom://opaque-scheme',
      ]
      for (const url of urls) {
        const callback = vi.fn()
        listener({ url }, callback)
        expect(callback, url).toHaveBeenCalledTimes(1)
        expect(callback, url).toHaveBeenCalledWith({ cancel: true })
      }
    } finally { dispose() }
  })

  it('denies permissions, popups and navigation on the offscreen window', () => {
    const { session, setPermissionCheckHandler, setPermissionRequestHandler } = fakeSession()
    const { contents, listeners, on, setWindowOpenHandler } = fakeContents()
    const dispose = installKnowledgeOffscreenGuards(session, contents)
    try {
      const check = setPermissionCheckHandler.mock.calls[0]![0] as (...args: unknown[]) => boolean
      expect(check()).toBe(false)
      const request = setPermissionRequestHandler.mock.calls[0]![0] as (
        contents: unknown,
        permission: string,
        callback: (granted: boolean) => void,
      ) => void
      const granted = vi.fn()
      request(null, 'media', granted)
      expect(granted).toHaveBeenCalledWith(false)
      const open = setWindowOpenHandler.mock.calls[0]![0] as () => { action: 'deny' }
      expect(open()).toEqual({ action: 'deny' })
      expect(on.mock.calls.map(call => call[0] as string)).toEqual(['will-navigate', 'will-redirect'])
      for (const event of ['will-navigate', 'will-redirect'] as const) {
        const preventDefault = vi.fn()
        listeners.get(event)!({ preventDefault })
        expect(preventDefault, event).toHaveBeenCalledOnce()
      }
    } finally { dispose() }
  })

  it('disposes navigation listeners idempotently while the partition stays fail-closed', () => {
    const { session, onBeforeRequest } = fakeSession()
    const { contents, listeners, off } = fakeContents()
    const dispose = installKnowledgeOffscreenGuards(session, contents)
    dispose()
    dispose()
    expect(off).toHaveBeenCalledTimes(2)
    expect(listeners.size).toBe(0)
    // 清理不得把 partition 恢复成放行:Electron 的 onBeforeRequest 无注销 API,
    // session 级全取消守卫保持安装是 fail-closed 方向。
    expect(onBeforeRequest).toHaveBeenCalledTimes(1)
  })
})

describe('computeScaledDimensions', () => {
  it('scales the longest edge to the max edge without changing the aspect ratio', () => {
    expect(computeScaledDimensions(3136, 1568, 1568)).toEqual({ width: 1568, height: 784 })
    expect(computeScaledDimensions(1000, 2500, 1568)).toEqual({ width: 627, height: 1568 })
  })

  it('never upscales images already within the max edge', () => {
    expect(computeScaledDimensions(800, 600, 1568)).toEqual({ width: 800, height: 600 })
  })
})

describe('computePdfRenderScale', () => {
  it('scales standard A4 and US Letter PDF pages up to maxEdgePx within the 2x cap', () => {
    const a4Scale = computePdfRenderScale(595.28, 841.89, 1568)
    expect(a4Scale).toBeGreaterThan(1.8)
    expect(a4Scale).toBeLessThan(KNOWLEDGE_PDF_RENDER_MAX_UPSCALE)
    expect(Math.round(595.28 * a4Scale)).toBe(1109)
    expect(Math.round(841.89 * a4Scale)).toBe(1568)

    const letterScale = computePdfRenderScale(612, 792, 1568)
    expect(Math.round(612 * letterScale)).toBe(1212)
    expect(Math.round(792 * letterScale)).toBe(1568)
  })

  it('downscales oversized pages and caps tiny pages at 2x', () => {
    const a0Scale = computePdfRenderScale(2384, 3370, 1568)
    expect(a0Scale).toBeLessThan(1)
    expect(Math.round(3370 * a0Scale)).toBe(1568)

    const tinyScale = computePdfRenderScale(100, 100, 1568)
    expect(tinyScale).toBe(2)
    expect(Math.round(100 * tinyScale)).toBe(200)

    const smallCapScale = computePdfRenderScale(595.28, 841.89, 64)
    expect(Math.round(841.89 * smallCapScale)).toBe(64)
  })

  it('rejects invalid page dimensions or non-positive maxEdgePx', () => {
    expect(() => computePdfRenderScale(0, 842, 1568)).toThrow(/positive finite/)
    expect(() => computePdfRenderScale(595, -1, 1568)).toThrow(/positive finite/)
    expect(() => computePdfRenderScale(595, 842, 0)).toThrow(/positive integer/)
    expect(() => computePdfRenderScale(595, 842, 1568.5)).toThrow(/positive integer/)
  })
})

describe('image decode preflight', () => {
  it.each(['png', 'jpeg', 'vp8', 'vp8l', 'vp8x'] as const)('reads real %s dimension headers without a full decoder', format => {
    expect(readKnowledgeImageHeader(buildVisionImageHeader(format, 800, 600)))
      .toEqual({ width: 800, height: 600, mimeType: format === 'png' ? 'image/png' : format === 'jpeg' ? 'image/jpeg' : 'image/webp' })
  })

  it.each(['png', 'jpeg', 'vp8', 'vp8l', 'vp8x'] as const)('rejects tiny %s headers declaring more than 128 MiB RGBA', format => {
    expect(() => readKnowledgeImageHeader(buildVisionImageHeader(format, 6000, 6000))).toThrow(/decoded/u)
  })

  it('allows exactly 32 Mi pixels but rejects zero and overflowing PNG dimensions', () => {
    expect(readKnowledgeImageHeader(buildVisionImageHeader('png', 8192, 4096))).toMatchObject({ width: 8192, height: 4096 })
    for (const [width, height] of [[0, 1], [1, 0], [8192, 4097], [0xffffffff, 0xffffffff]]) {
      expect(() => readKnowledgeImageHeader(buildVisionImageHeader('png', width!, height!))).toThrow(/dimensions|decoded/u)
    }
  })

  it('rejects unknown, truncated and malformed dimension headers without a decoder fallback', () => {
    for (const format of ['png', 'jpeg', 'vp8', 'vp8l', 'vp8x'] as const) {
      const bytes = buildVisionImageHeader(format, 800, 600)
      for (const length of [0, 8, bytes.length - 4]) {
        expect(() => readKnowledgeImageHeader(bytes.subarray(0, length))).toThrow(/header/u)
      }
    }
    expect(() => readKnowledgeImageHeader(Buffer.from('not an image'))).toThrow(/header/u)
    const jpeg = buildVisionImageHeader('jpeg', 800, 600)
    jpeg.writeUInt16BE(0xffff, 4)
    expect(() => readKnowledgeImageHeader(jpeg)).toThrow(/header/u)
  })

  it('validates embedded WebP frame dimensions instead of trusting only the extended canvas', () => {
    const canvas = buildVisionImageHeader('vp8x', 800, 600)
    const image = buildVisionImageHeader('vp8l', 6000, 6000).subarray(12)
    const bytes = Buffer.concat([canvas, image])
    bytes.writeUInt32LE(bytes.length - 8, 4)
    expect(() => readKnowledgeImageHeader(bytes)).toThrow(/decoded|dimensions/u)
    const valid = Buffer.concat([canvas, buildVisionImageHeader('vp8l', 800, 600).subarray(12)])
    valid.writeUInt32LE(valid.length - 8, 4)
    expect(readKnowledgeImageHeader(valid)).toMatchObject({ width: 800, height: 600 })
    const mismatch = Buffer.concat([canvas, buildVisionImageHeader('vp8', 900, 600).subarray(12)])
    mismatch.writeUInt32LE(mismatch.length - 8, 4)
    expect(() => readKnowledgeImageHeader(mismatch)).toThrow(/dimensions/u)
  })

  it('rejects invalid animated WebP frame geometry before decoding', () => {
    const canvas = buildVisionImageHeader('vp8x', 800, 600)
    canvas[20] = 2
    const frame = Buffer.alloc(24)
    frame.write('ANMF')
    const image = buildVisionImageHeader('vp8l', 6000, 6000).subarray(12)
    frame.writeUInt32LE(16 + image.length, 4)
    frame.writeUIntLE(5999, 14, 3)
    frame.writeUIntLE(5999, 17, 3)
    const bytes = Buffer.concat([canvas, frame, image])
    bytes.writeUInt32LE(bytes.length - 8, 4)
    expect(() => readKnowledgeImageHeader(bytes)).toThrow(/decoded|dimensions/u)
  })

  it('bounds encoded bytes without allocating the declared input', () => {
    expect(() => validateKnowledgeImageByteLength(50 * 1024 * 1024)).not.toThrow()
    for (const size of [50 * 1024 * 1024 + 1, Infinity, NaN, -1, 1.5]) {
      expect(() => validateKnowledgeImageByteLength(size)).toThrow(/50 MB/u)
    }
  })
})

describe('validateScaleImageInput', () => {
  it('normalizes a minimal scale request without inventing maxEdgePx', () => {
    const input = validateScaleImageInput({ imageBase64: 'aGVsbG8=', mimeType: 'image/png' })
    expect(input).toEqual({ imageBase64: 'aGVsbG8=', mimeType: 'image/png' })
    expect('maxEdgePx' in input).toBe(false)
    expect(validateScaleImageInput({ imageBase64: 'aGVsbG8=', mimeType: 'image/jpeg', maxEdgePx: 1568 }))
      .toEqual({ imageBase64: 'aGVsbG8=', mimeType: 'image/jpeg', maxEdgePx: 1568 })
    expect(validateScaleImageInput({ imageBase64: 'aGVsbG8=', mimeType: 'image/webp', maxEdgePx: 64 }))
      .toEqual({ imageBase64: 'aGVsbG8=', mimeType: 'image/webp', maxEdgePx: 64 })
  })

  it('rejects non-base64 bytes, foreign mime types and out-of-range edges', () => {
    expect(() => validateScaleImageInput({ imageBase64: '', mimeType: 'image/png' })).toThrow(/base64/)
    expect(() => validateScaleImageInput({ imageBase64: 'aGVsbG8', mimeType: 'image/png' })).toThrow(/base64/)
    expect(() => validateScaleImageInput({ imageBase64: 'a$VsbG8=', mimeType: 'image/png' })).toThrow(/base64/)
    expect(() => validateScaleImageInput({ imageBase64: 'aGVsbG8=', mimeType: 'image/gif' })).toThrow(/mimeType/)
    expect(() => validateScaleImageInput({ imageBase64: 'aGVsbG8=', mimeType: 'image/png', maxEdgePx: 63 }))
      .toThrow(/maxEdgePx/)
    expect(() => validateScaleImageInput({ imageBase64: 'aGVsbG8=', mimeType: 'image/png', maxEdgePx: 1569 }))
      .toThrow(/maxEdgePx/)
    expect(() => validateScaleImageInput({ imageBase64: 'aGVsbG8=', mimeType: 'image/png', maxEdgePx: 64.5 }))
      .toThrow(/maxEdgePx/)
    expect(() => validateScaleImageInput(null)).toThrow(/input object/)
  })
})

describe('validateRenderPdfPagesInput', () => {
  const valid = { pdfBase64: 'JVBERi0xLjQK', pages: [1, 2, 3] } as const

  it('normalizes a valid batch and preserves ascending pages', () => {
    expect(validateRenderPdfPagesInput(valid)).toEqual({ pdfBase64: valid.pdfBase64, pages: [1, 2, 3] })
    expect(validateRenderPdfPagesInput({ ...valid, pages: [7], maxEdgePx: 1568, timeoutMs: 30_000 }))
      .toEqual({ pdfBase64: valid.pdfBase64, pages: [7], maxEdgePx: 1568, timeoutMs: 30_000 })
  })

  it('rejects empty or oversized page batches', () => {
    expect(() => validateRenderPdfPagesInput({ ...valid, pages: [] })).toThrow(/1 to 3/)
    expect(() => validateRenderPdfPagesInput({ ...valid, pages: [1, 2, 3, 4] })).toThrow(/1 to 3/)
    expect(() => validateRenderPdfPagesInput({ ...valid, pages: '1' })).toThrow(/1 to 3/)
  })

  it('rejects non-positive, fractional, duplicate or descending page numbers', () => {
    expect(() => validateRenderPdfPagesInput({ ...valid, pages: [0] })).toThrow(/ascending positive integer/)
    expect(() => validateRenderPdfPagesInput({ ...valid, pages: [-1] })).toThrow(/ascending positive integer/)
    expect(() => validateRenderPdfPagesInput({ ...valid, pages: [1.5] })).toThrow(/ascending positive integer/)
    expect(() => validateRenderPdfPagesInput({ ...valid, pages: [1, 1] })).toThrow(/ascending positive integer/)
    expect(() => validateRenderPdfPagesInput({ ...valid, pages: [2, 1] })).toThrow(/ascending positive integer/)
  })

  it('rejects invalid or oversized pdf base64', () => {
    expect(() => validateRenderPdfPagesInput({ ...valid, pdfBase64: '' })).toThrow(/base64/)
    expect(() => validateRenderPdfPagesInput({ ...valid, pdfBase64: 'JVBERi0xLjQ' })).toThrow(/base64/)
    expect(() => validateRenderPdfPagesInput({ ...valid, pdfBase64: 'JVBE$i0=' })).toThrow(/base64/)
    // 50 MB 源文件上限的 base64 上界之外一律拒绝,避免跨进程整包失控。
    const oversized = 'A'.repeat(Math.ceil(KNOWLEDGE_OFFSCREEN_MAX_PDF_BYTES / 3) * 4 + 4)
    expect(() => validateRenderPdfPagesInput({ ...valid, pdfBase64: oversized })).toThrow(/50 MB/)
    // 字符数恰好等于上界时无 padding 会多解出 1 字节,必须按精确字节判定拒绝;
    // 同长度带 padding 的精确 50 MiB 必须放行。
    const atCharBound = 'A'.repeat(Math.ceil(KNOWLEDGE_OFFSCREEN_MAX_PDF_BYTES / 3) * 4)
    expect(() => validateRenderPdfPagesInput({ ...valid, pdfBase64: atCharBound })).toThrow(/50 MB/)
    const exactLimit = `${atCharBound.slice(0, -1)}=`
    expect(validateRenderPdfPagesInput({ ...valid, pdfBase64: exactLimit }).pdfBase64).toBe(exactLimit)
  })

  it('rejects out-of-range render clamps', () => {
    expect(() => validateRenderPdfPagesInput({ ...valid, maxEdgePx: 63 })).toThrow(/maxEdgePx/)
    expect(() => validateRenderPdfPagesInput({ ...valid, maxEdgePx: 1569 })).toThrow(/maxEdgePx/)
    expect(() => validateRenderPdfPagesInput({ ...valid, timeoutMs: 999 })).toThrow(/timeoutMs/)
    expect(() => validateRenderPdfPagesInput({ ...valid, timeoutMs: 30_001 })).toThrow(/timeoutMs/)
    expect(() => validateRenderPdfPagesInput({ ...valid, timeoutMs: 1.5 })).toThrow(/timeoutMs/)
  })
})
