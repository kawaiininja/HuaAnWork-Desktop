/**
 * Manual real-Electron verification probe for knowledge vision offscreen rendering (M2-2).
 *
 * Kept outside headless `corepack yarn check` (per repository headless-safe rules).
 * Exercises the built production runtime (`lib/electron-runtime.js` +
 * `lib/knowledge-offscreen-renderer.js`) inside real Electron 44:
 * 1. I-1: 12 sequential PDF render batches reuse a single non-persistent partition/Session.
 * 2. A-M4: 2x A4 Chinese CID PDF render + live local HTTP/WS zero-network verification.
 * 3. A-M1: Transparent WebP scaling preserves PNG output (including offscreen canvas path).
 */
'use strict'

const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const http = require('node:http')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { app, BrowserWindow, nativeImage, session } = require('electron')

app.on('window-all-closed', () => {})

const PKG_ROOT = path.resolve(__dirname, '..')
const BATCH_COUNT = 12

function toFileUrl(relPath) {
  return pathToFileURL(path.join(PKG_ROOT, relPath)).href
}

function mb(bytes) {
  return Number((bytes / (1024 * 1024)).toFixed(2))
}

async function runProbe() {
  const { ElectronDesktopRuntime, knowledgeOffscreenRendererPath } = await import(toFileUrl('lib/electron-runtime.js'))
  const {
    KNOWLEDGE_OFFSCREEN_PARTITION,
    computePdfRenderScale,
    installKnowledgeOffscreenGuards,
    knowledgeOffscreenWindowOptions,
  } = await import(toFileUrl('src/knowledge-offscreen.ts'))
  const { buildMinimalChineseCidPdf } = await import(toFileUrl('src/huaanwork-host/knowledge/pdf-fixture.ts'))

  let serverHits = 0
  const server = http.createServer((_req, res) => {
    serverHits += 1
    res.writeHead(200)
    res.end('ok')
  })
  server.on('upgrade', (_req, socket) => {
    serverHits += 1
    socket.destroy()
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  assert.ok(address && typeof address === 'object', 'expected local server address')
  const port = address.port

  const originalFromPartition = session.fromPartition.bind(session)
  const seenPartitions = []
  const seenSessions = new Set()
  session.fromPartition = (partition, options) => {
    seenPartitions.push(partition)
    const ses = originalFromPartition(partition, options)
    seenSessions.add(ses)
    return ses
  }

  try {
    const runtime = new ElectronDesktopRuntime(async () => {})
    const cidPdf = buildMinimalChineseCidPdf()
    const pdfBase64 = cidPdf.toString('base64')
    const expectedScale = computePdfRenderScale(595, 842, 1568)
    const expectedWidth = Math.round(595 * expectedScale)
    const expectedHeight = Math.round(842 * expectedScale)

    const rssSamplesMb = { start: mb(process.memoryUsage().rss) }
    let firstPageDims = null

    // Probe 1 (I-1 + A-M4): 12 sequential batches over one shared non-persistent partition
    for (let batch = 1; batch <= BATCH_COUNT; batch += 1) {
      const rendered = await runtime.renderPdfPages({ pdfBase64, pages: [1] })
      assert.equal(rendered.length, 1, `batch ${batch} should render 1 page`)
      const page = rendered[0]
      assert.equal(page.mimeType, 'image/jpeg')
      assert.equal(page.width, expectedWidth)
      assert.equal(page.height, expectedHeight)
      const jpegBytes = Buffer.from(page.imageBase64, 'base64')
      assert.equal(jpegBytes[0], 0xff, 'JPEG SOI byte 0')
      assert.equal(jpegBytes[1], 0xd8, 'JPEG SOI byte 1')
      assert.equal(BrowserWindow.getAllWindows().length, 0, 'no offscreen BrowserWindow may remain after batch')
      firstPageDims ??= { width: page.width, height: page.height, jpegBytes: jpegBytes.byteLength }
      if (batch === 1 || batch === 6 || batch === BATCH_COUNT) {
        rssSamplesMb[`batch_${batch}`] = mb(process.memoryUsage().rss)
      }
    }

    assert.equal(seenPartitions.length, BATCH_COUNT)
    assert.equal(new Set(seenPartitions).size, 1)
    assert.equal(seenPartitions[0], KNOWLEDGE_OFFSCREEN_PARTITION)
    assert.equal(seenSessions.size, 1, 'Electron Session object must be reused across all batches')

    // Probe 2 (A-M4 zero-network adversarial HTTP + WebSocket check + WebP fixture generation)
    const rendererSource = readFileSync(knowledgeOffscreenRendererPath(), 'utf8')
    const advWindow = new BrowserWindow(knowledgeOffscreenWindowOptions(KNOWLEDGE_OFFSCREEN_PARTITION))
    const disposeAdvGuards = installKnowledgeOffscreenGuards(
      originalFromPartition(KNOWLEDGE_OFFSCREEN_PARTITION),
      advWindow.webContents,
    )
    let adversarialResult
    let transparentWebpBase64
    let bridgeWebpResult
    try {
      try {
        await advWindow.webContents.loadURL('about:blank')
      } catch {
        // Guard cancellation is fail-closed; default about:blank document remains injectable.
      }
      adversarialResult = await advWindow.webContents.executeJavaScript(`(async () => {
        let fetchOutcome = 'unexpected-success';
        try {
          await fetch('http://127.0.0.1:${port}/probe');
        } catch (error) {
          fetchOutcome = 'rejected:' + (error && error.name ? error.name : String(error));
        }
        const wsOutcome = await new Promise((resolve) => {
          const ws = new WebSocket('ws://127.0.0.1:${port}/ws');
          ws.addEventListener('open', () => resolve('unexpected-open'), { once: true });
          ws.addEventListener('error', () => resolve('error'), { once: true });
        });
        return { fetchOutcome, wsOutcome };
      })()`)

      transparentWebpBase64 = await advWindow.webContents.executeJavaScript(`(() => {
        const canvas = document.createElement('canvas');
        canvas.width = 64;
        canvas.height = 64;
        const ctx = canvas.getContext('2d');
        ctx.clearRect(0, 0, 64, 64);
        ctx.fillStyle = 'rgba(10, 20, 30, 0.5)';
        ctx.fillRect(0, 0, 32, 64);
        return canvas.toDataURL('image/webp').replace(/^data:image\\/webp;base64,/, '');
      })()`)

      await advWindow.webContents.executeJavaScript(rendererSource)
      bridgeWebpResult = await advWindow.webContents.executeJavaScript(
        `globalThis.__huaanworkKnowledgeOffscreen.scaleImage(${JSON.stringify(transparentWebpBase64)}, "image/webp", 1568)`,
      )
    } finally {
      disposeAdvGuards()
      if (!advWindow.isDestroyed()) advWindow.destroy()
    }

    assert.equal(BrowserWindow.getAllWindows().length, 0)
    assert.ok(adversarialResult.fetchOutcome.startsWith('rejected:'), `fetch must be rejected: ${JSON.stringify(adversarialResult)}`)
    assert.equal(adversarialResult.wsOutcome, 'error')
    assert.equal(serverHits, 0, 'zero-network guard must prevent all local HTTP/WS hits')

    // Probe 3 (A-M1 WebP transparency preservation on both bridge and runtime)
    assert.equal(bridgeWebpResult.mimeType, 'image/png')
    const bridgePngBytes = Buffer.from(bridgeWebpResult.imageBase64, 'base64')
    assert.deepEqual(Array.from(bridgePngBytes.subarray(0, 4)), [0x89, 0x50, 0x4e, 0x47])

    const webpBytes = Buffer.from(transparentWebpBase64, 'base64')
    const nativeEmptyOnWebp = nativeImage.createFromBuffer(webpBytes).isEmpty()
    const runtimeScaled = await runtime.scaleImageForVision({
      imageBase64: transparentWebpBase64,
      mimeType: 'image/webp',
    })
    assert.equal(runtimeScaled.mimeType, 'image/png')
    const runtimePngBytes = Buffer.from(runtimeScaled.imageBase64, 'base64')
    assert.deepEqual(Array.from(runtimePngBytes.subarray(0, 4)), [0x89, 0x50, 0x4e, 0x47])
    assert.equal(BrowserWindow.getAllWindows().length, 0)

    process.stdout.write(`${JSON.stringify({
      ok: true,
      electronVersion: process.versions.electron,
      batches: BATCH_COUNT,
      uniquePartitions: new Set(seenPartitions).size,
      uniqueSessionObjects: seenSessions.size,
      partition: KNOWLEDGE_OFFSCREEN_PARTITION,
      renderedA4CidPage: firstPageDims,
      rssSamplesMb,
      adversarialResult,
      serverHits,
      nativeEmptyOnWebp,
      runtimeScaledWebp: { mimeType: runtimeScaled.mimeType, width: runtimeScaled.width, height: runtimeScaled.height },
      leftoverWindows: BrowserWindow.getAllWindows().length,
    }, null, 2)}\n`)
  } finally {
    session.fromPartition = originalFromPartition
    await new Promise((resolve) => server.close(resolve))
  }
}

app.whenReady()
  .then(runProbe)
  .then(() => { app.exit(0) })
  .catch((error) => {
    process.stderr.write(`verify-knowledge-offscreen-probe failed: ${error && error.stack ? error.stack : String(error)}\n`)
    app.exit(1)
  })
