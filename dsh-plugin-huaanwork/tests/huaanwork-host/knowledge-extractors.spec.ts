import { mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Worker } from 'node:worker_threads'
import { inflateSync } from 'node:zlib'
import { afterEach, describe, expect, it } from 'vitest'
import { createExtractionPool, MAX_VISION_WORK_EMBEDDED_BYTES } from '../../src/huaanwork-host/knowledge/extraction-pool.ts'
import type { ExtractionWorkerReadyMessage, ExtractionWorkerResponse } from '../../src/huaanwork-host/knowledge/extraction-pool.ts'
import { resolveKnowledgeWorkerUrl } from '../../src/huaanwork-host/knowledge/worker-paths.ts'
import { hashHandle, openVerifiedSourceFile, readAndHashHandle, walkSourceDirectory } from '../../src/huaanwork-host/knowledge/safe-read.ts'
import { computeExtractConfigHash, extractFromBuffer, TEXT_EXTENSIONS } from '../../src/huaanwork-host/knowledge/extractors/index.ts'
import { blockOptionalCanvasAddon, detectVisualPage, readPdfObjectWithTimeout } from '../../src/huaanwork-host/knowledge/extractors/pdf-text.ts'
import { decodeHtmlEntities } from '../../src/huaanwork-host/knowledge/extractors/text.ts'
import { generateLegacyOfficeFixture } from '../fixtures/knowledge/legacy-office/generators.ts'
import {
  buildDanglingFontPdf,
  buildDocxWithTabsAndBreaks,
  buildEncryptedZipBuffer,
  buildForgedZeroSizeZipBombDocx,
  buildMinimalChineseCidPdf,
  buildMinimalDocx,
  buildMinimalPptx,
  buildMinimalXlsx,
  buildMixedTextAndScannedPdf,
  buildMultiPageAsciiPdf,
  buildOverEntryLimitZipDocx,
  buildPasswordProtectedPdf,
  buildRichSelfClosingXlsx,
  buildScannedImagePdf,
  buildTextPageWithInlineImagePdf,
  buildValidZip64Docx,
  buildWorkbookBombXlsx,
  buildZipBuffer,
  MIXED_PDF_FIRST_PAGE_TEXT,
} from '../fixtures/knowledge/generators.ts'

const DIR_SYMLINK_TYPE = process.platform === 'win32' ? 'junction' : 'dir'
const extractorTempDirs: string[] = []
function makeExtractorTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  extractorTempDirs.push(dir)
  return dir
}

describe('knowledge safe-read chain and document extractors', () => {
  afterEach(() => {
    for (const dir of extractorTempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
  })
  it('blocks outside symlinks/junctions, loops, inode replacement, and oversized files; allows in-source links via single FileHandle', async () => {
    const root = mkdtempSync(join(tmpdir(), 'kb-safe-'))
    const sourceDir = join(root, 'src')
    const outsideDir = join(root, 'outside')
    mkdirSync(join(sourceDir, 'sub', 'inner'), { recursive: true })
    mkdirSync(outsideDir, { recursive: true })
    writeFileSync(join(outsideDir, 'secret.txt'), 'TOP_SECRET')
    writeFileSync(join(sourceDir, 'ok.txt'), 'hello')
    writeFileSync(join(sourceDir, 'sub', 'inner', 'inside.txt'), 'in-source-target')
    writeFileSync(join(sourceDir, 'big.txt'), 'x'.repeat(2_048))

    symlinkSync(outsideDir, join(sourceDir, 'escape-dir'), DIR_SYMLINK_TYPE)
    symlinkSync(sourceDir, join(sourceDir, 'sub', 'loop'), DIR_SYMLINK_TYPE)
    // In-source valid directory link / Windows junction (R3-I4)
    symlinkSync(join(sourceDir, 'sub', 'inner'), join(sourceDir, 'inside-dir-link'), DIR_SYMLINK_TYPE)

    let hasFileSymlinks = true
    try {
      symlinkSync(join(outsideDir, 'secret.txt'), join(sourceDir, 'escape-file.txt'))
      symlinkSync(join(sourceDir, 'ok.txt'), join(sourceDir, 'inside-file-link.txt'))
    } catch (err) {
      if (process.platform === 'win32' && (err as NodeJS.ErrnoException).code === 'EPERM') {
        hasFileSymlinks = false
      } else {
        throw err
      }
    }

    const walked = await walkSourceDirectory(sourceDir)
    expect(walked.skipped.some(s => s.reason === 'symlink-outside-source')).toBe(true)
    expect(walked.skipped.some(s => s.reason === 'symlink-loop')).toBe(true)
    // M-17: skipped entries are the documented public shape { relPath, reason }.
    for (const entry of walked.skipped) {
      expect(Object.keys(entry).sort()).toEqual(['reason', 'relPath'])
    }
    expect(walked.files.some(f => f.relPath === 'ok.txt')).toBe(true)

    if (hasFileSymlinks) {
      const outsideRes = await openVerifiedSourceFile(sourceDir, join(sourceDir, 'escape-file.txt'))
      expect(outsideRes).toMatchObject({ ok: false, reason: 'symlink-outside-source' })

      // In-source valid file symlink opens once and reads strictly from the verified FileHandle
      const insideFileRes = await openVerifiedSourceFile(sourceDir, join(sourceDir, 'inside-file-link.txt'))
      expect(insideFileRes.ok).toBe(true)
      if (insideFileRes.ok) {
        try {
          const read = await readAndHashHandle(insideFileRes.handle, 1_024)
          expect(read.ok).toBe(true)
          if (read.ok) expect(read.buffer.toString('utf8')).toBe('hello')
        } finally {
          await insideFileRes.handle.close()
        }
      }
    }

    // Outside directory junction/symlink target is also blocked at openVerifiedSourceFile
    const outsideDirRes = await openVerifiedSourceFile(sourceDir, join(sourceDir, 'escape-dir', 'secret.txt'))
    expect(outsideDirRes).toMatchObject({ ok: false, reason: 'symlink-outside-source' })

    // In-source directory junction/symlink target succeeds via single FileHandle
    const insideDirRes = await openVerifiedSourceFile(sourceDir, join(sourceDir, 'inside-dir-link', 'inside.txt'))
    expect(insideDirRes.ok).toBe(true)
    if (insideDirRes.ok) {
      try {
        const read = await readAndHashHandle(insideDirRes.handle, 1_024)
        expect(read.ok).toBe(true)
        if (read.ok) expect(read.buffer.toString('utf8')).toBe('in-source-target')
      } finally {
        await insideDirRes.handle.close()
      }
    }

    const bigRes = await openVerifiedSourceFile(sourceDir, join(sourceDir, 'big.txt'), { maxBytes: 1_024 })
    expect(bigRes).toMatchObject({ ok: false, reason: 'file-too-large' })

    // M-17: a path through a directory link loop is rejected at open time.
    const loopRes = await openVerifiedSourceFile(sourceDir, join(sourceDir, 'sub', 'loop', 'ok.txt'))
    expect(loopRes).toMatchObject({ ok: false, reason: 'symlink-loop' })

    // readAndHashHandle only consumes the verified handle and aborts over budget.
    const bigOpen = await openVerifiedSourceFile(sourceDir, join(sourceDir, 'big.txt'), { maxBytes: 4_096 })
    expect(bigOpen.ok).toBe(true)
    if (bigOpen.ok) {
      try {
        expect(await readAndHashHandle(bigOpen.handle, 1_024)).toMatchObject({ ok: false, reason: 'file-too-large' })
      } finally {
        await bigOpen.handle.close()
      }
    }

    // Simulate TOCTOU replacement between pre-lstat and open
    const target = join(sourceDir, 'swap.txt')
    const replacement = join(sourceDir, 'swap-new.txt')
    writeFileSync(target, 'v1')
    writeFileSync(replacement, 'v2')
    const swapped = await openVerifiedSourceFile(sourceDir, target, {
      beforeOpenHook: () => { renameSync(replacement, target) },
    })
    expect(swapped).toMatchObject({ ok: false, reason: 'inode-replaced' })
  })

  it.each([
    ['.md', '# 标题\n正文'],
    ['.txt', '纯文本说明'],
    ['.csv', 'code,rate\n001,1.5%'],
    ['.tsv', 'code\trate\n001\t1.5%'],
    ['.json', '{"fund":"A","rate":0.015}'],
    ['.yaml', 'fund: A\nrate: 0.015'],
    ['.yml', 'fund: B\nrate: 0.02'],
    ['.xml', '<policy><rule>合规</rule></policy>'],
    ['.html', '<h1>风控规则</h1><p>禁止越权</p>'],
    ['.htm', '<p>旧版页面</p>'],
    ['.ts', 'export const rate = 0.015\n'],
    ['.py', 'def calc_rate():\n    return 0.015\n'],
    ['.sql', 'SELECT rate FROM funds;\n'],
  ] as const)('extracts M1 text/code/table format %s with line locator', async (ext, content) => {
    const doc = await extractFromBuffer({ buffer: Buffer.from(content, 'utf8'), ext })
    expect(doc.status).toBe('indexed')
    expect(doc.sections[0]?.locator.kind).toBe('line')
    expect(doc.sections.map(s => s.text).join('\n').length).toBeGreaterThan(0)
  })

  it('extracts GB18030, HTML, DOCX/XLSX/PPTX, Chinese CID PDF, skips audio/video, and blocks forged size=0 zip bombs & encrypted archives', async () => {
    const cfg1 = computeExtractConfigHash()
    const cfg2 = computeExtractConfigHash({ visionEnabled: true, visionModelId: 'vlm-1' })
    expect(cfg1).not.toBe(cfg2)

    // GB18030 Chinese text (bytes for "合规审查" in GB18030: ba cf b9 e6 c9 f3 b2 e9)
    const gbBuf = Buffer.from([0xba, 0xcf, 0xb9, 0xe6, 0xc9, 0xf3, 0xb2, 0xe9])
    const gbDoc = await extractFromBuffer({ buffer: gbBuf, ext: '.txt' })
    expect(gbDoc.status).toBe('indexed')
    expect(gbDoc.sections[0]?.text).toContain('合规审查')

    // HTML strips tags and keeps heading + line locator
    const htmlDoc = await extractFromBuffer({
      buffer: Buffer.from('<html><body><h1>风控规则</h1><p>禁止越权</p></body></html>'),
      ext: '.html',
    })
    expect(htmlDoc.sections.map(s => s.text).join(' ')).toContain('禁止越权')
    expect(htmlDoc.sections[0]?.locator.kind).toBe('line')
    // R3-I5: headings survive tag stripping and stay in headingPath.
    expect(htmlDoc.sections.some(s => s.headingPath.includes('风控规则'))).toBe(true)

    // OOXML normal extraction
    const docx = await extractFromBuffer({ buffer: buildMinimalDocx('产品合规说明书'), ext: '.docx' })
    expect(docx.status).toBe('indexed')
    expect(docx.sections.map(s => s.text).join('\n')).toContain('产品合规说明书')

    const xlsx = await extractFromBuffer({ buffer: buildMinimalXlsx('表1', [['代码', '税率'], ['001', '1.5%']]), ext: '.xlsx' })
    expect(xlsx.status).toBe('indexed')
    expect(xlsx.sections[0]?.headerRow).toContain('代码')
    expect(xlsx.sections[0]?.locator.kind).toBe('sheet')

    const pptx = await extractFromBuffer({ buffer: buildMinimalPptx(['第一页 基金概览']), ext: '.pptx' })
    expect(pptx.status).toBe('indexed')
    expect(pptx.sections[0]?.locator).toEqual({ kind: 'slide', slide: 1 })

    // B-1 regression: forged Central Directory header.size = 0 zip bomb inflating > 20 MB MUST fail-closed without OOM
    const forgedBomb = await extractFromBuffer({ buffer: buildForgedZeroSizeZipBombDocx(25 * 1024 * 1024), ext: '.docx' })
    expect(forgedBomb).toMatchObject({ status: 'skipped', statusReason: 'zip-limit-exceeded' })

    const overEntries = await extractFromBuffer({ buffer: buildOverEntryLimitZipDocx(2_005), ext: '.docx' })
    expect(overEntries).toMatchObject({ status: 'skipped', statusReason: 'zip-limit-exceeded' })

    const encryptedZip = await extractFromBuffer({ buffer: buildEncryptedZipBuffer(), ext: '.docx' })
    expect(encryptedZip).toMatchObject({ status: 'skipped', statusReason: 'encrypted' })

    // Password-protected Office OOXML is wrapped in OLE2 (magic D0 CF 11 E0 A1 B1 1A E1)
    const ole2EncryptedDocx = await extractFromBuffer({ buffer: Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0x00]), ext: '.docx' })
    expect(ole2EncryptedDocx).toMatchObject({ status: 'skipped', statusReason: 'encrypted' })

    // Real Chinese CID PDF with CMap
    const pdfDoc = await extractFromBuffer({ buffer: buildMinimalChineseCidPdf(), ext: '.pdf' })
    expect(pdfDoc.status).toBe('indexed')
    expect(pdfDoc.sections[0]?.locator).toEqual({ kind: 'page', page: 1, mode: 'text' })
    expect(pdfDoc.sections.map(s => s.text).join('')).toMatch(/[\u4e00-\u9fff]/u)

    // Audio / video directly skipped
    expect(await extractFromBuffer({ buffer: Buffer.from('000'), ext: '.mp4' })).toMatchObject({ status: 'skipped', statusReason: 'unsupported-media' })
    expect(await extractFromBuffer({ buffer: Buffer.from('000'), ext: '.mp3' })).toMatchObject({ status: 'skipped', statusReason: 'unsupported-media' })
  })

  it('covers the whole M1 TEXT_EXTENSIONS matrix', async () => {
    for (const ext of TEXT_EXTENSIONS) {
      const doc = await extractFromBuffer({ buffer: Buffer.from('合规审查 2026', 'utf8'), ext })
      expect(doc.status, ext).toBe('indexed')
      expect(doc.sections[0]?.locator.kind, ext).toBe('line')
    }
  })

  it('dispatches .doc/.xls/.ppt to the M2-1 legacy extractors instead of unsupported-format', async () => {
    const doc = await extractFromBuffer({ buffer: generateLegacyOfficeFixture('d1-standard'), ext: '.doc' })
    expect(doc.format).toBe('doc')
    expect(doc.status).toBe('indexed')
    expect(doc.statusReason).toBe('legacy-doc-file-coordinates')
    expect(doc.sections.map(section => section.text).join('\n')).toContain('D1_当前正文_UTF16LE')

    const xls = await extractFromBuffer({ buffer: generateLegacyOfficeFixture('x1-biff8'), ext: '.xls' })
    expect(xls.format).toBe('xls')
    expect(xls.status).toBe('indexed')
    expect(Object.hasOwn(xls, 'statusReason')).toBe(false)
    expect(xls.sections.map(section => section.text).join('\n')).toContain('X1_SST_CONTINUE_中文_完整')

    const ppt = await extractFromBuffer({ buffer: generateLegacyOfficeFixture('p1-current-slides'), ext: '.ppt' })
    expect(ppt.format).toBe('ppt')
    expect(ppt.status).toBe('indexed')
    expect(ppt.sections.map(section => section.locator)).toEqual([
      { kind: 'slide', slide: 1 },
      { kind: 'slide', slide: 2 },
    ])

    // 扩展名归一化（大写 / 无点）后仍进入同一旧版 Office 分支。
    const uppercase = await extractFromBuffer({ buffer: generateLegacyOfficeFixture('d1-standard'), ext: 'DOC' })
    expect(uppercase.format).toBe('doc')
    expect(uppercase.statusReason).toBe('legacy-doc-file-coordinates')

    // 未知后缀仍保持 unsupported-format，新增分支不吞掉其它格式的既有结论。
    expect(await extractFromBuffer({ buffer: Buffer.from('x'), ext: '.bin' }))
      .toMatchObject({ status: 'skipped', statusReason: 'unsupported-format' })
  })

  it('caps text at maxDocTextBytes with a partial status and never splits UTF-8 characters', async () => {
    const content = '合规审查'.repeat(1_000)
    const budget = 1_001
    const doc = await extractFromBuffer({ buffer: Buffer.from(content, 'utf8'), ext: '.txt', maxDocTextBytes: budget })
    expect(doc.status).toBe('partial')
    expect(doc.statusReason).toBe('text-truncated')
    const text = doc.sections.map(s => s.text).join('\n')
    expect(Buffer.byteLength(text, 'utf8')).toBeLessThanOrEqual(budget)
    expect(text).not.toContain('\uFFFD')
  })

  it('blocks @napi-rs/canvas in Extraction Worker & dev/test (I-1) and decodes Chinese CID PDF without inline ToUnicode (M-5)', async () => {
    const pdfBytes = buildMinimalChineseCidPdf()
    // M-5：样本不含内联 /ToUnicode，强制依赖 pdfjs 预定义 CMap（UniGB-UCS2-H + Adobe-GB1-UCS2）。
    expect(pdfBytes.toString('latin1')).not.toContain('/ToUnicode')

    const dir = mkdtempSync(join(tmpdir(), 'kb-pdf-no-canvas-'))
    const pdfPath = join(dir, 'cid-only.pdf')
    writeFileSync(pdfPath, pdfBytes)

    const pool = createExtractionPool({ maxWorkers: 1 })
    try {
      const extracted = await pool.extractFile('kb-pdf', {
        sourceRoot: dir,
        filePath: pdfPath,
        relPath: 'cid-only.pdf',
      })
      expect(extracted.ok).toBe(true)
      if (extracted.ok && extracted.hashOnly !== true) {
        const text = extracted.doc.sections.map(s => s.text).join('')
        expect(text).toContain('产品合规说明书')
      }
    } finally {
      await pool.dispose()
    }

    // I-1（Minor 6）：直接在真实 Extraction Worker 线程内验证 pdf.mjs 加载时拦截了 @napi-rs/canvas，
    // 而不只在 Vitest 主进程断言。
    const directWorker = new Worker(resolveKnowledgeWorkerUrl('extraction-worker'), { stderr: true })
    let workerStderr = ''
    directWorker.stderr?.setEncoding('utf8')
    directWorker.stderr?.on('data', (chunk: string) => {
      workerStderr += chunk
    })
    try {
      const workerResult = await new Promise<ExtractionWorkerResponse>((resolve, reject) => {
        directWorker.once('error', reject)
        directWorker.on('message', (msg: ExtractionWorkerReadyMessage | ExtractionWorkerResponse) => {
          if ('ready' in msg && msg.ready) {
            directWorker.postMessage({
              id: 1,
              request: {
                sourceRoot: dir,
                filePath: pdfPath,
                relPath: 'cid-only.pdf',
              },
            })
            return
          }
          resolve(msg as ExtractionWorkerResponse)
        })
      })
      expect(workerResult.ok).toBe(true)
      if (workerResult.ok && workerResult.result.ok && workerResult.result.hashOnly !== true) {
        expect(workerResult.result.doc.sections.map(s => s.text).join('')).toContain('产品合规说明书')
      }
      expect(workerStderr).toContain('@napi-rs/canvas is disabled in knowledge extraction')
    } finally {
      await directWorker.terminate()
    }

    // I-1：当前进程执行过 pdf-text 后，@napi-rs/canvas 解析同样被 registerHooks 拦截且未进入 require.cache。
    const req = createRequire(import.meta.url)
    expect(() => req('@napi-rs/canvas')).toThrow(/MODULE_NOT_FOUND|disabled/u)
    expect(Object.keys(req.cache).filter(key => key.includes('@napi-rs/canvas'))).toEqual([])
  })

  it('handles self-closing OOXML tags (C-3), tabs/breaks, ZIP64, workbook bombs, ReDoS, entities, UTF-16 BOM, code fences, and encrypted PDF (I-8 / M-5)', async () => {
    // C-3 + M-5：自闭合 <c/> / <row/> / <t/>、多 <t> 内联串、单引号属性与 workbook.xml.rels 映射。
    const richXlsx = await extractFromBuffer({ buffer: buildRichSelfClosingXlsx(), ext: '.xlsx' })
    expect(richXlsx.status).toBe('indexed')
    const sheet1Section = richXlsx.sections.find(s => s.headingPath === '附表甲')
    const sheet2Section = richXlsx.sections.find(s => s.headingPath === '风控总表')
    expect(sheet1Section).toBeDefined()
    expect(sheet1Section?.text).toContain('列头甲')
    expect(sheet1Section?.text).toContain('第一条关键数据')
    expect(sheet1Section?.text).toContain('合规')
    expect(sheet1Section?.locator).toEqual({ kind: 'sheet', sheet: '附表甲', rowStart: 1, rowEnd: 5 })
    expect(sheet2Section?.text).toContain('空后拼接')

    // I-8：DOCX 真实 <w:tab/> / <w:br/> 与字面 &lt;w:br/&gt; 不串扰。
    const tabDocx = await extractFromBuffer({ buffer: buildDocxWithTabsAndBreaks(), ext: '.docx' })
    expect(tabDocx.status).toBe('indexed')
    const tabText = tabDocx.sections.map(s => s.text).join('\n')
    expect(tabText).toContain('列一\t列二\n字面<w:br/>保持原样')

    // I-8：xl/workbook.xml 炸弹不再被吞掉。
    const wbBomb = await extractFromBuffer({ buffer: buildWorkbookBombXlsx(), ext: '.xlsx' })
    expect(wbBomb).toMatchObject({ status: 'skipped', statusReason: 'zip-limit-exceeded' })

    // I-8：合法 ZIP64 归档（EOCD 0xFFFF）正常解析。
    const zip64Doc = await extractFromBuffer({ buffer: buildValidZip64Docx('ZIP64 正常内容'), ext: '.docx' })
    expect(zip64Doc.status).toBe('indexed')
    expect(zip64Doc.sections[0]?.text).toContain('ZIP64 正常内容')

    // I-8：未闭合标签恶意输入保持 O(N) 线性耗时（无 ReDoS 回溯）。
    const t0 = performance.now()
    const malformedDocx = buildZipBuffer([
      { name: 'word/document.xml', data: Buffer.from('<w:p>'.repeat(30_000), 'utf8') },
    ])
    const malformedRes = await extractFromBuffer({ buffer: malformedDocx, ext: '.docx' })
    expect(malformedRes.status).toBe('indexed')
    const malformedHtml = await extractFromBuffer({
      buffer: Buffer.from(`${'<!--'.repeat(20_000)}${'<script>'.repeat(20_000)}<p>正文</p>`, 'utf8'),
      ext: '.html',
    })
    expect(malformedHtml.status).toBe('indexed')
    expect(performance.now() - t0).toBeLessThan(1_000)

    // I-8：HTML 实体解码拒绝原型链属性、畸形十进制与孤立代理。
    expect(decodeHtmlEntities('&constructor; &toString; &#12abc; &#0; &#xD800; &amp; &#65; &#x4E2D;'))
      .toBe('&constructor; &toString; &#12abc; &#0; &#xD800; & A 中')

    // I-8 / M-5：UTF-16LE / UTF-16BE BOM 解码与二进制 NUL 检测。
    const utf16Le = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('中文UTF16LE', 'utf16le')])
    const leDoc = await extractFromBuffer({ buffer: utf16Le, ext: '.txt' })
    expect(leDoc.status).toBe('indexed')
    expect(leDoc.sections[0]?.text).toContain('中文UTF16LE')
    const utf16BePayload = Buffer.from('中文UTF16BE', 'utf16le')
    for (let i = 0; i + 1 < utf16BePayload.length; i += 2) {
      const lo = utf16BePayload[i]!
      utf16BePayload[i] = utf16BePayload[i + 1]!
      utf16BePayload[i + 1] = lo
    }
    const beDoc = await extractFromBuffer({ buffer: Buffer.concat([Buffer.from([0xfe, 0xff]), utf16BePayload]), ext: '.txt' })
    expect(beDoc.status).toBe('indexed')
    expect(beDoc.sections[0]?.text).toContain('中文UTF16BE')
    expect(await extractFromBuffer({ buffer: Buffer.from([0x41, 0x00, 0x42, 0x00]), ext: '.txt' }))
      .toMatchObject({ status: 'skipped', statusReason: 'binary-content' })

    // M-5：Markdown 代码块内的 # 注释不污染 headingPath；HTML 多行标题折叠为单行。
    const mdFence = await extractFromBuffer({
      buffer: Buffer.from('# 真标题\n```bash\n# 代码注释不是标题\necho ok\n```\n正文\n', 'utf8'),
      ext: '.md',
    })
    expect(mdFence.sections.every(s => !s.headingPath.includes('代码注释不是标题'))).toBe(true)
    const multiLineH1 = await extractFromBuffer({
      buffer: Buffer.from('<h1>第一行\n第二行</h1><p>内容</p>', 'utf8'),
      ext: '.html',
    })
    expect(multiLineH1.sections.some(s => s.headingPath === '第一行 第二行')).toBe(true)

    // I-8：密码保护 PDF 归类为 skipped: 'encrypted'（与 OOXML 对齐）。
    const encPdf = await extractFromBuffer({ buffer: buildPasswordProtectedPdf(), ext: '.pdf' })
    expect(encPdf).toMatchObject({ status: 'skipped', statusReason: 'encrypted' })

    // qwen4 Minor 1：Markdown 标题行对 `#`×40,000 + `a` 保持 O(N) 线性耗时，且正确保留 `# C#` 与剥离闭合 `###`。
    const headingStart = performance.now()
    const pathologicalMd = await extractFromBuffer({
      buffer: Buffer.from(`# ${'#'.repeat(40_000)}a\n正文内容\n`, 'utf8'),
      ext: '.md',
    })
    expect(performance.now() - headingStart).toBeLessThan(500)
    expect(pathologicalMd.status).toBe('indexed')
    const csharpMd = await extractFromBuffer({
      buffer: Buffer.from('# C#\n首段\n## 闭合标题 ###  \n次段\n# ###\n三段\n', 'utf8'),
      ext: '.md',
    })
    expect(csharpMd.sections.some(s => s.headingPath === 'C#')).toBe(true)
    expect(csharpMd.sections.some(s => s.headingPath === 'C# > 闭合标题')).toBe(true)

    // qwen4 Minor 4 / M2-2 N-1：PDF 预算在首页精确用尽后，后续扫描/矢量页立即早停并标 text-truncated，
    // 不误标 partial-needs-vision（样本已从「空白页」校准为真实矢量扫描页）。
    const page1Text = MIXED_PDF_FIRST_PAGE_TEXT
    const multiPagePdf = buildMixedTextAndScannedPdf()
    const exactBudgetPdf = await extractFromBuffer({
      buffer: multiPagePdf,
      ext: '.pdf',
      maxDocTextBytes: Buffer.byteLength(page1Text, 'utf8'),
    })
    expect(exactBudgetPdf).toMatchObject({
      status: 'partial',
      statusReason: 'text-truncated',
      extractMode: 'text',
      totalPages: 3,
      parsedPages: 1,
    })
    const ampleBudgetPdf = await extractFromBuffer({
      buffer: multiPagePdf,
      ext: '.pdf',
      maxDocTextBytes: 10_000,
    })
    expect(ampleBudgetPdf).toMatchObject({
      status: 'partial',
      statusReason: 'partial-needs-vision',
      extractMode: 'mixed',
      totalPages: 3,
      parsedPages: 1,
    })
  })

  it('blocks in-source UNC symlinks (C-4), stops subdir loops on hop 1 and realpath-mismatched checkPathSegments (I-5), streams hashHandle (I-8), maps open ELOOP to inode-replaced (M-5), and marks 500-chunk truncation as partial (I-6)', async () => {
    const root = makeExtractorTempDir('kb-safe-c4-i5-')
    const src = join(root, 'src')
    mkdirSync(join(src, 'sub', 'child'), { recursive: true })
    writeFileSync(join(src, 'sub', 'child', 'doc.txt'), 'hello-stream')
    symlinkSync(join(src, 'sub'), join(src, 'sub', 'child', 'loop-back'), DIR_SYMLINK_TYPE)

    if (process.platform !== 'win32') {
      symlinkSync('\\\\evil\\share\\secret.txt', join(src, 'unc-inside.txt'))
    }

    // I-5：非根子目录环 sub/child/loop-back -> sub 在首跳即被阻断，不重复产出 doc.txt。
    const walked = await walkSourceDirectory(src)
    expect(walked.files.filter(f => f.relPath.endsWith('doc.txt'))).toHaveLength(1)
    expect(walked.skipped.some(s => s.relPath === 'sub/child/loop-back' && s.reason === 'symlink-loop')).toBe(true)
    if (process.platform !== 'win32') {
      expect(walked.skipped.some(s => s.relPath === 'unc-inside.txt' && s.reason === 'symlink-outside-source')).toBe(true)
      await expect(openVerifiedSourceFile(src, join(src, 'unc-inside.txt')))
        .resolves.toMatchObject({ ok: false, reason: 'symlink-outside-source' })
    }

    // I-5：sourceRoot 为词法符号链接而 candidatePath 已是 realpath 时，checkPathSegments 仍有效拦住目录环。
    const realSrc = realpathSync(src)
    const lexicalSrcLink = join(root, 'lexical-src')
    symlinkSync(realSrc, lexicalSrcLink, DIR_SYMLINK_TYPE)
    await expect(openVerifiedSourceFile(lexicalSrcLink, join(realSrc, 'sub', 'child', 'loop-back', 'child', 'doc.txt')))
      .resolves.toMatchObject({ ok: false, reason: 'symlink-loop' })

    // I-8：hashHandle 与 readAndHashHandle 结果一致。
    const docFile = join(src, 'sub', 'child', 'doc.txt')
    const h1 = await openVerifiedSourceFile(src, docFile)
    const h2 = await openVerifiedSourceFile(src, docFile)
    expect(h1.ok && h2.ok).toBe(true)
    if (h1.ok && h2.ok) {
      try {
        const full = await readAndHashHandle(h1.handle)
        const streamed = await hashHandle(h2.handle)
        expect(full.ok && streamed.ok).toBe(true)
        if (full.ok && streamed.ok) expect(streamed.sha256).toBe(full.sha256)
      } finally {
        await h1.handle.close()
        await h2.handle.close()
      }
    }

    // M-5：beforeOpenHook 将普通文件替换为符号链接时，POSIX open(O_NOFOLLOW) 的 ELOOP 映射为 inode-replaced。
    if (process.platform !== 'win32') {
      const swapFile = join(src, 'toctou-link.txt')
      writeFileSync(swapFile, 'original')
      const res = await openVerifiedSourceFile(src, swapFile, {
        beforeOpenHook: () => {
          unlinkSync(swapFile)
          symlinkSync(docFile, swapFile)
        },
      })
      expect(res).toMatchObject({ ok: false, reason: 'inode-replaced' })
    }

    // I-6：超过 500 切片但未超 10 MB 文本上限的大文件必须提升为 status: 'partial', statusReason: 'text-truncated'。
    const hugeMd = join(src, 'over-500-chunks.md')
    writeFileSync(hugeMd, Array.from({ length: 520 }, (_, i) => `# 章节 ${String(i)}\n段落内容 ${'甲'.repeat(20)}`).join('\n'))
    const pool = createExtractionPool({ maxWorkers: 1 })
    try {
      const extracted = await pool.extractFile('kb-500', {
        sourceRoot: src,
        filePath: hugeMd,
        relPath: 'over-500-chunks.md',
      })
      expect(extracted.ok).toBe(true)
      if (extracted.ok && extracted.hashOnly !== true) {
        expect(extracted.truncated).toBe(true)
        expect(extracted.chunks).toHaveLength(500)
        expect(extracted.doc.status).toBe('partial')
        expect(extracted.doc.statusReason).toBe('text-truncated')
      }
    } finally {
      await pool.dispose()
    }

    // qwen4 Minor 5：普通目录触发目录数上限时必须上报 `max-dirs-exceeded`，不得误报 `symlink-loop`。
    const capDir = makeExtractorTempDir('kb-walk-dir-cap-')
    mkdirSync(join(capDir, 'd1'), { recursive: true })
    mkdirSync(join(capDir, 'd2'), { recursive: true })
    mkdirSync(join(capDir, 'd3'), { recursive: true })
    writeFileSync(join(capDir, 'd1', 'a.txt'), 'a')
    writeFileSync(join(capDir, 'd2', 'b.txt'), 'b')
    const cappedWalk = await walkSourceDirectory(capDir, { maxWalkedDirs: 1 })
    expect(cappedWalk.skipped.some(s => s.reason === 'max-dirs-exceeded')).toBe(true)
    expect(cappedWalk.skipped.some(s => s.reason === 'symlink-loop')).toBe(false)
  })
})

/** 解析 PNG 头：签名后第一个块必须是 IHDR（宽/高/位深/颜色类型）。 */
function readPngHeader(bytes: Uint8Array): { width: number; height: number; bitDepth: number; colorType: number } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
  expect(Array.from(bytes.subarray(0, 8))).toEqual(signature)
  expect(String.fromCharCode(...bytes.subarray(12, 16))).toBe('IHDR')
  return {
    width: view.getUint32(16),
    height: view.getUint32(20),
    bitDepth: view.getUint8(24),
    colorType: view.getUint8(25),
  }
}

/** 解出 PNG 的扫描线字节（测试用的编码器只写一个 IDAT，滤镜全为 0）。 */
function readPngScanlines(bytes: Uint8Array): Uint8Array {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let offset = 8
  while (offset + 8 <= bytes.byteLength) {
    const length = view.getUint32(offset)
    const type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8))
    if (type === 'IDAT') return inflateSync(bytes.subarray(offset + 8, offset + 8 + length))
    offset += 12 + length
  }
  throw new Error('PNG IDAT chunk not found')
}

describe('knowledge vision extraction handoff (M2-2 Task 4)', () => {
  afterEach(() => {
    for (const dir of extractorTempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
  })

  it('propagates an explicit extractConfigHash through the extraction worker', async () => {
    const dir = makeExtractorTempDir('kb-vision-hash-')
    const filePath = join(dir, 'note.txt')
    writeFileSync(filePath, '合规审查 2026')
    const pool = createExtractionPool({ maxWorkers: 1, timeoutMs: 30_000 })
    try {
      const extracted = await pool.extractFile('kb-vision-hash', {
        sourceRoot: dir,
        filePath,
        relPath: 'note.txt',
        extractConfigHash: 'cfg-m2-2-custom',
      })
      expect(extracted.ok).toBe(true)
      if (extracted.ok && extracted.hashOnly !== true) {
        expect(extracted.doc.extractConfigHash).toBe('cfg-m2-2-custom')
        expect(extracted.visionWork).toBeUndefined()
      }
    } finally {
      await pool.dispose()
    }
  })

  it('attaches image vision work only when vision is enabled and keeps document fields at the top level', async () => {
    const imageBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01, 0x02, 0x03])
    const cases = [
      ['.png', 'image/png'],
      ['.jpg', 'image/jpeg'],
      ['.jpeg', 'image/jpeg'],
      ['.webp', 'image/webp'],
    ] as const
    for (const [ext, mimeType] of cases) {
      const doc = await extractFromBuffer({ buffer: imageBytes, ext, visionEnabled: true })
      expect(doc.status, ext).toBe('skipped')
      expect(doc.statusReason, ext).toBe('needs-vision')
      expect(doc.extractMode, ext).toBe('vision')
      // 顶层仍是文档字段，绝不包装成 `{ doc, vision }`。
      expect(Object.hasOwn(doc, 'doc'), ext).toBe(false)
      const work = doc.visionWork
      expect(work?.kind, ext).toBe('image')
      if (work === undefined || work.kind !== 'image') throw new Error(`expected image vision work for ${ext}`)
      expect(work.ext).toBe(ext)
      expect(work.mimeType).toBe(mimeType)
      expect(Array.from(work.imageBytes)).toEqual(Array.from(imageBytes))

      const disabled = await extractFromBuffer({ buffer: imageBytes, ext, visionEnabled: false })
      expect(disabled, ext).toMatchObject({ status: 'skipped', statusReason: 'needs-vision', extractMode: 'vision' })
      expect(disabled.visionWork, ext).toBeUndefined()
    }
  })

  it('reclassifies gif/bmp/tif/tiff/heic/heif as unsupported-format regardless of the vision switch', async () => {
    for (const ext of ['.gif', '.bmp', '.tif', '.tiff', '.heic', '.heif']) {
      for (const visionEnabled of [false, true]) {
        const doc = await extractFromBuffer({ buffer: Buffer.from('legacy-image-payload'), ext, visionEnabled })
        expect(doc, `${ext}:${String(visionEnabled)}`).toMatchObject({
          status: 'skipped',
          statusReason: 'unsupported-format',
          extractMode: 'none',
        })
        expect(doc.visionWork, ext).toBeUndefined()
      }
    }
  })

  it('never marks a text page that also paints an inline image as a vision page (conjunction)', async () => {
    const pdfBytes = buildTextPageWithInlineImagePdf()
    expect(pdfBytes.toString('latin1')).toContain(' BI ')
    const doc = await extractFromBuffer({ buffer: pdfBytes, ext: '.pdf', visionEnabled: true })
    expect(doc).toMatchObject({ status: 'indexed', extractMode: 'text', totalPages: 1, parsedPages: 1 })
    expect(doc.sections.map(section => section.text).join('')).toContain(MIXED_PDF_FIRST_PAGE_TEXT)
    expect(doc.visionWork).toBeUndefined()
  })

  it('keeps vision-disabled aggregation while dropping visionWork (N-9) and treats blank pages as indexed', async () => {
    const disabled = await extractFromBuffer({ buffer: buildMixedTextAndScannedPdf(), ext: '.pdf', visionEnabled: false })
    expect(disabled).toMatchObject({
      status: 'partial',
      statusReason: 'partial-needs-vision',
      extractMode: 'mixed',
      totalPages: 3,
      parsedPages: 1,
    })
    expect(disabled.sections.map(section => section.text).join('')).toContain(MIXED_PDF_FIRST_PAGE_TEXT)
    expect(disabled.visionWork).toBeUndefined()

    // 纯空白页（无字符、无图像/绘图）不得误标 needs-vision。
    const blank = await extractFromBuffer({ buffer: buildMultiPageAsciiPdf(['', '', '']), ext: '.pdf' })
    expect(blank).toMatchObject({ status: 'indexed', extractMode: 'text', totalPages: 3, parsedPages: 0 })
    expect(blank.statusReason).toBeUndefined()
    expect(blank.visionWork).toBeUndefined()
  })

  it.each([1, 29, 30])('retains a nonvisual %i-character page as text', async (length) => {
    const text = 'A'.repeat(length)
    const doc = await extractFromBuffer({ buffer: buildMultiPageAsciiPdf([text]), ext: '.pdf', visionEnabled: true })
    expect(doc).toMatchObject({ status: 'indexed', parsedPages: 1, totalPages: 1 })
    expect(doc.sections).toEqual([{ headingPath: '', locator: { kind: 'page', page: 1, mode: 'text' }, text }])
    expect(doc.visionWork).toBeUndefined()
  })

  it('retains short text among blank/long pages and applies the existing text budget', async () => {
    const pages = ['', 'X', 'A'.repeat(29), 'B'.repeat(30)]
    const doc = await extractFromBuffer({ buffer: buildMultiPageAsciiPdf(pages), ext: '.pdf' })
    expect(doc.parsedPages).toBe(3)
    expect(doc.sections.map(section => section.text)).toEqual(pages.slice(1))
    const capped = await extractFromBuffer({ buffer: buildMultiPageAsciiPdf(pages), ext: '.pdf', maxDocTextBytes: 10 })
    expect(capped).toMatchObject({ status: 'partial', statusReason: 'text-truncated', parsedPages: 2 })
    expect(capped.sections.map(section => section.text).join('')).toBe(`X${'A'.repeat(9)}`)
  })

  it.each([
    ['small image with short label', { imageTransform: '80 0 0 60 100 100', afterImage: 'BT /F1 12 Tf 20 20 Td (SECRET LABEL) Tj ET' }],
    ['full image with short label', { afterImage: 'BT /F1 12 Tf 20 20 Td (SECRET LABEL) Tj ET' }],
    ['additional vector', { afterImage: '0 0 100 100 re f' }],
    ['rotated page', { pageAttributes: '/Rotate 90' }],
    ['cropped page', { pageAttributes: '/CropBox [100 100 500 500]' }],
    ['clip', { beforeImage: '0 0 400 300 re W n' }],
    ['mirrored image', { imageTransform: '-800 0 0 600 800 0' }],
    ['extra transform', { beforeImage: '1 0 0 1 20 20 cm' }],
    ['non-equivalent aspect ratio', { pageWidth: 612, pageHeight: 792, imageTransform: '612 0 0 792 0 0' }],
    ['image exceeds visible page', { pageWidth: 612, pageHeight: 792 }],
  ] as const)('renders the full page rather than extracting an unsafe XObject: %s', async (_label, options) => {
    const bytes = buildScannedImagePdf(1, options)
    const doc = await extractFromBuffer({ buffer: Buffer.from(bytes), ext: '.pdf', visionEnabled: true })
    const work = doc.visionWork
    if (work === undefined || work.kind !== 'pdf') throw new Error('expected visual fallback')
    expect(work.visionPages.map(candidate => candidate.page)).toEqual([1])
    expect(work.visionPages[0]?.embeddedImage).toBeUndefined()
    expect(work.pdfBytes).toBeDefined()
    expect(Buffer.from(work.pdfBytes!).equals(bytes)).toBe(true)
  })

  it('detects the real pdfjs solid-color image mask instead of indexing it as blank', async () => {
    const doc = await extractFromBuffer({
      buffer: buildScannedImagePdf(1, { solidMask: true, imageWidth: 1, imageHeight: 1, pageWidth: 800, pageHeight: 600, imageTransform: '800 0 0 600 0 0' }),
      ext: '.pdf', visionEnabled: true,
    })
    expect(doc).toMatchObject({ status: 'skipped', statusReason: 'needs-vision' })
    expect(doc.visionWork).toMatchObject({ kind: 'pdf', visionPages: [{ page: 1 }] })
    expect(doc.visionWork?.kind === 'pdf' && doc.visionWork.pdfBytes).toBeTruthy()
  })

  it.each([
    'paintImageMaskXObjectGroup', 'paintInlineImageXObjectGroup', 'paintImageMaskXObjectRepeat',
    'paintSolidColorImageMask', 'closeStroke', 'eoFillStroke', 'closeFillStroke', 'closeEOFillStroke', 'rawFillPath',
    'unknown-future-visual-op',
  ])('conservatively detects visual operator %s without permitting direct extraction', async (name) => {
    blockOptionalCanvasAddon()
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
    const ops = pdfjs.OPS as unknown as Record<string, number>
    const page = {
      _renderPageChunk: (_chunk: unknown) => undefined,
      async getOperatorList() {
        this._renderPageChunk({ lastChunk: true })
        return { fnArray: [ops[name] ?? 9999], argsArray: [[]] }
      },
    }
    const detection = await detectVisualPage(pdfjs as unknown as Parameters<typeof detectVisualPage>[0], page)
    expect(detection.visual).toBe(true)
    expect(detection.imageObjects).toEqual([])
  })

  it('rejects a real over-limit PDF image before resolving any decoded image object', async () => {
    blockOptionalCanvasAddon()
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
    pdfjs.GlobalWorkerOptions.workerSrc = pathToFileURL(createRequire(import.meta.url).resolve('pdfjs-dist/legacy/build/pdf.worker.mjs')).href
    const scratchTask = pdfjs.getDocument({ data: Uint8Array.from(buildMultiPageAsciiPdf([''])) })
    const page = await (await scratchTask.promise).getPage(1)
    const prototype = Object.getPrototypeOf(page) as {
      getOperatorList: () => Promise<{ fnArray: number[]; argsArray: unknown[][] }>
      _renderPageChunk?: (chunk: { lastChunk?: boolean }) => void
    }
    const original = prototype.getOperatorList
    const originalRenderChunk = prototype._renderPageChunk
    const errors: string[] = []
    const decodedBytes: number[] = []
    let incompleteDeliveries = 0
    prototype.getOperatorList = async function (this: typeof page) {
      let sawLastChunk = false
      const ownRenderChunk = Object.hasOwn(this, '_renderPageChunk')
      const pageWithHook = this as unknown as { _renderPageChunk?: (chunk: { lastChunk?: boolean }) => void }
      const currentRenderChunk = pageWithHook._renderPageChunk
      if (typeof currentRenderChunk === 'function') {
        pageWithHook._renderPageChunk = function (chunk: { lastChunk?: boolean }) {
          if (chunk?.lastChunk === true) sawLastChunk = true
          return currentRenderChunk.call(this, chunk)
        }
      }
      try {
        const list = await original.call(this)
        if (!sawLastChunk) incompleteDeliveries += 1
        for (let index = 0; index < list.fnArray.length; index += 1) {
          if (list.fnArray[index] !== pdfjs.OPS.paintImageXObject) continue
          const id = String(list.argsArray[index]?.[0])
          const image = await readPdfObjectWithTimeout(id.startsWith('g_') ? this.commonObjs : this.objs, id, 1000) as { data?: Uint8Array } | undefined
          if (image?.data !== undefined) decodedBytes.push(image.data.byteLength)
        }
        return list
      } catch (error) {
        errors.push(String(error))
        throw error
      } finally {
        if (typeof currentRenderChunk === 'function') {
          if (ownRenderChunk) pageWithHook._renderPageChunk = currentRenderChunk
          else delete pageWithHook._renderPageChunk
        }
      }
    }
    try {
      // ~8.85M pixels: controlled ~26MB RGB fixture, not an OOM-scale probe.
      for (const visionEnabled of [false, true]) {
        const doc = await extractFromBuffer({ buffer: buildScannedImagePdf(1, { imageWidth: 3050, imageHeight: 2900 }), ext: '.pdf', visionEnabled })
        expect(doc).toMatchObject({ status: 'skipped', statusReason: 'needs-vision' })
        if (visionEnabled) expect(doc.visionWork).toMatchObject({ kind: 'pdf', visionPages: [{ page: 1 }] })
      }
      expect(decodedBytes).toEqual([])
      // pdfjs 6.5 resolves an incomplete list without lastChunk:true when maxImageSize trips;
      // ensure this assertion is non-vacuous across both runs.
      expect(errors.length + incompleteDeliveries).toBeGreaterThanOrEqual(2)
      expect(errors.every(error => error.includes('maximum allowed size'))).toBe(true)
    } finally {
      prototype.getOperatorList = original
      if (originalRenderChunk !== undefined) prototype._renderPageChunk = originalRenderChunk
      await scratchTask.destroy()
    }
  })

  it('extracts an equivalent whole-page image as PNG from page.objs and shared g_* commonObjs', async () => {
    const doc = await extractFromBuffer({ buffer: buildScannedImagePdf(2), ext: '.pdf', visionEnabled: true })
    expect(doc).toMatchObject({
      status: 'skipped',
      statusReason: 'needs-vision',
      extractMode: 'vision',
      totalPages: 2,
      parsedPages: 0,
    })
    const work = doc.visionWork
    if (work === undefined || work.kind !== 'pdf') throw new Error('expected pdf vision work')
    expect(work.textSections).toEqual([])
    expect(work.textTruncated).toBe(false)
    expect(work.visionPages.map(candidate => candidate.page)).toEqual([1, 2])
    for (const candidate of work.visionPages) {
      expect(candidate.embeddedImage?.mimeType, `page ${String(candidate.page)}`).toBe('image/png')
      if (candidate.embeddedImage === undefined) throw new Error(`page ${String(candidate.page)} should embed its image`)
      expect(readPngHeader(candidate.embeddedImage.bytes)).toEqual({ width: 800, height: 600, bitDepth: 8, colorType: 2 })
      const scanlines = readPngScanlines(candidate.embeddedImage.bytes)
      expect(scanlines.byteLength).toBe((800 * 3 + 1) * 600)
      // 滤镜字节 0 + 首像素 RGB(0,0,0)：无损直取，不走离屏渲染。
      expect([scanlines[0], scanlines[1], scanlines[2], scanlines[3]]).toEqual([0, 0, 0, 0])
    }
    expect(work.pdfBytes).toBeUndefined()
  })

  it('encodes GRAYSCALE_1BPP and RGBA_32BPP page images without distortion', async () => {
    const grayDoc = await extractFromBuffer({
      buffer: buildScannedImagePdf(1, { imageKind: 'gray1' }),
      ext: '.pdf',
      visionEnabled: true,
    })
    const grayWork = grayDoc.visionWork
    if (grayWork === undefined || grayWork.kind !== 'pdf') throw new Error('expected pdf vision work')
    const grayImage = grayWork.visionPages[0]?.embeddedImage
    if (grayImage === undefined) throw new Error('expected embedded gray image')
    expect(readPngHeader(grayImage.bytes)).toEqual({ width: 800, height: 600, bitDepth: 8, colorType: 0 })
    const grayScanlines = readPngScanlines(grayImage.bytes)
    expect(grayScanlines.byteLength).toBe((800 + 1) * 600)
    // 首源字节 0xFF → 8 个白像素；次源字节 0x55 → 0,255,0,255...
    expect(Array.from(grayScanlines.subarray(1, 9))).toEqual([255, 255, 255, 255, 255, 255, 255, 255])
    expect(Array.from(grayScanlines.subarray(9, 13))).toEqual([0, 255, 0, 255])

    const rgbaDoc = await extractFromBuffer({
      buffer: buildScannedImagePdf(1, { imageKind: 'rgba' }),
      ext: '.pdf',
      visionEnabled: true,
    })
    const rgbaWork = rgbaDoc.visionWork
    if (rgbaWork === undefined || rgbaWork.kind !== 'pdf') throw new Error('expected pdf vision work')
    const rgbaImage = rgbaWork.visionPages[0]?.embeddedImage
    if (rgbaImage === undefined) throw new Error('expected embedded rgba image')
    expect(readPngHeader(rgbaImage.bytes)).toEqual({ width: 800, height: 600, bitDepth: 8, colorType: 6 })
    const rgbaScanlines = readPngScanlines(rgbaImage.bytes)
    expect(rgbaScanlines.byteLength).toBe((800 * 4 + 1) * 600)
    expect(Array.from(rgbaScanlines.subarray(1, 5))).toEqual([0, 0, 0, 255])
  })

  it('falls back to pdfBytes for vector pages, decode failures and oversize embedded images', async () => {
    const vectorBytes = buildScannedImagePdf(2, { mode: 'vector' })
    const vectorDoc = await extractFromBuffer({ buffer: vectorBytes, ext: '.pdf', visionEnabled: true })
    const vectorWork = vectorDoc.visionWork
    if (vectorWork === undefined || vectorWork.kind !== 'pdf') throw new Error('expected pdf vision work')
    expect(vectorWork.visionPages.map(candidate => candidate.page)).toEqual([1, 2])
    expect(vectorWork.visionPages.every(candidate => candidate.embeddedImage === undefined)).toBe(true)
    expect(vectorWork.pdfBytes).toBeDefined()
    expect(Array.from(vectorWork.pdfBytes ?? [])).toEqual(Array.from(vectorBytes))

    const brokenDoc = await extractFromBuffer({
      buffer: buildScannedImagePdf(1, { brokenImage: true }),
      ext: '.pdf',
      visionEnabled: true,
    })
    const brokenWork = brokenDoc.visionWork
    if (brokenWork === undefined || brokenWork.kind !== 'pdf') throw new Error('expected pdf vision work')
    expect(brokenWork.visionPages).toHaveLength(1)
    expect(brokenWork.visionPages[0]?.embeddedImage).toBeUndefined()
    expect(brokenWork.pdfBytes).toBeDefined()

    // raw width * height * 4 = 3050 * 2900 * 4 = 35,380,000 B > 32 MiB：超限页回退离屏渲染。
    const oversizeDoc = await extractFromBuffer({
      buffer: buildScannedImagePdf(1, { imageWidth: 3050, imageHeight: 2900 }),
      ext: '.pdf',
      visionEnabled: true,
    })
    const oversizeWork = oversizeDoc.visionWork
    if (oversizeWork === undefined || oversizeWork.kind !== 'pdf') throw new Error('expected pdf vision work')
    expect(oversizeWork.visionPages).toHaveLength(1)
    expect(oversizeWork.visionPages[0]?.embeddedImage).toBeUndefined()
    expect(oversizeWork.pdfBytes).toBeDefined()
  })

  it('caps cumulative embedded bytes with MAX_VISION_WORK_EMBEDDED_BYTES', async () => {
    expect(MAX_VISION_WORK_EMBEDDED_BYTES).toBe(32 * 1024 * 1024)
    const buffer = buildScannedImagePdf(2)
    // pdfjs getDocument({ data }) 会 detach 入参底层 ArrayBuffer：每次调用都传独立副本。
    const full = await extractFromBuffer({ buffer: Buffer.from(buffer), ext: '.pdf', visionEnabled: true })
    const fullWork = full.visionWork
    if (fullWork === undefined || fullWork.kind !== 'pdf') throw new Error('expected pdf vision work')
    // 各页复用同一 XObject，PNG 字节相同；以第 1 页实际字节自校准缝值。
    const pageBytes = fullWork.visionPages[0]?.embeddedImage?.bytes.byteLength ?? 0
    expect(pageBytes).toBeGreaterThan(0)
    expect(fullWork.visionPages.every(candidate => candidate.embeddedImage?.bytes.byteLength === pageBytes)).toBe(true)

    // 缝值 = 第 1 页 PNG + 1：第 1 页命中嵌图，第 2 页触发累计上限并回退离屏。
    const capped = await extractFromBuffer({
      buffer: Buffer.from(buffer),
      ext: '.pdf',
      visionEnabled: true,
      maxVisionEmbeddedBytes: pageBytes + 1,
    })
    const work = capped.visionWork
    if (work === undefined || work.kind !== 'pdf') throw new Error('expected pdf vision work')
    expect(work.visionPages).toHaveLength(2)
    expect(work.visionPages[0]?.embeddedImage?.bytes.byteLength).toBe(pageBytes)
    expect(work.visionPages[1]?.embeddedImage).toBeUndefined()
    expect(work.pdfBytes).toBeDefined()

    // 缝值恰好等于第 1 页字节：预算耗尽后第 2 页早退，不再解码/编码。
    const exhausted = await extractFromBuffer({
      buffer: Buffer.from(buffer),
      ext: '.pdf',
      visionEnabled: true,
      maxVisionEmbeddedBytes: pageBytes,
    })
    const exhaustedWork = exhausted.visionWork
    if (exhaustedWork === undefined || exhaustedWork.kind !== 'pdf') throw new Error('expected pdf vision work')
    expect(exhaustedWork.visionPages[0]?.embeddedImage?.bytes.byteLength).toBe(pageBytes)
    expect(exhaustedWork.visionPages[1]?.embeddedImage).toBeUndefined()
    expect(exhaustedWork.pdfBytes).toBeDefined()

    // 远小于任何单页 PNG 的预算：两页全部回退离屏渲染。
    const tiny = await extractFromBuffer({ buffer: Buffer.from(buffer), ext: '.pdf', visionEnabled: true, maxVisionEmbeddedBytes: 16 })
    const tinyWork = tiny.visionWork
    if (tinyWork === undefined || tinyWork.kind !== 'pdf') throw new Error('expected pdf vision work')
    expect(tinyWork.visionPages).toHaveLength(2)
    expect(tinyWork.visionPages.every(candidate => candidate.embeddedImage === undefined)).toBe(true)
    expect(tinyWork.pdfBytes).toBeDefined()
  })

  it('guards page object reads with has()/callback and a timeout instead of sync get()', async () => {
    await expect(readPdfObjectWithTimeout({ has: () => true, get: () => ({ kind: 2 }) }, 'img_1', 50))
      .resolves.toEqual({ kind: 2 })
    await expect(readPdfObjectWithTimeout({
      has: () => true,
      get: () => { throw new Error("Requesting object that isn't resolved yet img_1.") },
    }, 'img_1', 50)).resolves.toBeUndefined()
    await expect(readPdfObjectWithTimeout({
      has: () => false,
      get: (_objId: string, callback?: (data: unknown) => void) => {
        setTimeout(() => { callback?.({ kind: 2 }) }, 1)
        return null
      },
    }, 'img_1', 1_000)).resolves.toEqual({ kind: 2 })
    const startedAt = Date.now()
    await expect(readPdfObjectWithTimeout({ has: () => false, get: () => null }, 'img_1', 10))
      .resolves.toBeUndefined()
    expect(Date.now() - startedAt).toBeLessThan(1_000)
    await expect(readPdfObjectWithTimeout({
      has: () => false,
      get: (_objId: string, _callback?: (data: unknown) => void, errorCallback?: (error: unknown) => void) => {
        errorCallback?.(new Error('decode failed'))
        return null
      },
    }, 'img_1', 1_000)).resolves.toBeUndefined()
  })

  it('transfers independent vision buffers through the worker without destabilizing the pool', async () => {
    const dir = makeExtractorTempDir('kb-vision-transfer-')
    const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x10, 0x20, 0x30, 0x40])
    const imagePath = join(dir, 'scan.png')
    writeFileSync(imagePath, pngBytes)
    const vectorBytes = buildScannedImagePdf(2, { mode: 'vector' })
    const vectorPath = join(dir, 'vector.pdf')
    writeFileSync(vectorPath, vectorBytes)
    const pool = createExtractionPool({ maxWorkers: 1, timeoutMs: 30_000 })
    try {
      const image = await pool.extractFile('kb-vision-transfer', {
        sourceRoot: dir,
        filePath: imagePath,
        relPath: 'scan.png',
        visionEnabled: true,
      })
      expect(image.ok).toBe(true)
      if (image.ok && image.hashOnly !== true) {
        const work = image.visionWork
        if (work === undefined || work.kind !== 'image') throw new Error('expected image vision work from worker')
        expect(Array.from(work.imageBytes)).toEqual(Array.from(pngBytes))
        // Transferable 转移的是独立切片（byteOffset 归零、长度与 ArrayBuffer 一致）。
        expect(work.imageBytes.buffer.byteLength).toBe(work.imageBytes.byteLength)
        expect(image.doc.statusReason).toBe('needs-vision')
      }

      // `maxVisionPdfPages` 只交给 Host / vision.ts：Worker 绝不自己截断页数。
      const vector = await pool.extractFile('kb-vision-transfer', {
        sourceRoot: dir,
        filePath: vectorPath,
        relPath: 'vector.pdf',
        visionEnabled: true,
        maxVisionPdfPages: 1,
      })
      expect(vector.ok).toBe(true)
      if (vector.ok && vector.hashOnly !== true) {
        const work = vector.visionWork
        if (work === undefined || work.kind !== 'pdf') throw new Error('expected pdf vision work from worker')
        expect(work.visionPages).toHaveLength(2)
        expect(work.pdfBytes).toBeDefined()
        expect(Array.from(work.pdfBytes ?? [])).toEqual(Array.from(vectorBytes))
        expect(work.pdfBytes?.buffer.byteLength).toBe(work.pdfBytes?.byteLength)
      }

      // 同一 Worker 线程继续复用：转移列表没有 detach 响应里的其它缓冲。
      const again = await pool.extractFile('kb-vision-transfer', {
        sourceRoot: dir,
        filePath: imagePath,
        relPath: 'scan.png',
        visionEnabled: true,
      })
      expect(again.ok).toBe(true)
    } finally {
      await pool.dispose()
    }

    // Extraction Worker 运行全程（含提取器模块图）不导入 electron / sharp。
    for (const relativePath of ['extraction-worker.ts', 'extraction-pool.ts', 'extractors/pdf-text.ts', 'extractors/index.ts']) {
      const source = readFileSync(new URL(`../../src/huaanwork-host/knowledge/${relativePath}`, import.meta.url), 'utf8')
      expect(source, relativePath).not.toMatch(/\bfrom\s+['"](?:electron|sharp)['"]|require\(\s*['"](?:electron|sharp)['"]\s*\)/u)
    }
  })

  it('treats a low-text page as visual when its operator list cannot be parsed (fail-closed seam)', async () => {
    blockOptionalCanvasAddon()
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
    const damagedPage: Parameters<typeof detectVisualPage>[1] = {
      getOperatorList: () => Promise.reject(new Error('simulated damaged operator stream')),
    }
    const detection = await detectVisualPage(
      pdfjs as unknown as Parameters<typeof detectVisualPage>[0],
      damagedPage,
    )
    // 真实 pdfjs 6.5.438 默认 ignoreErrors=true，内容流损坏通常被吞掉；此处分词面注入
    // getOperatorList() 拒绝，钉住「无法证明无图像/绘图即按视觉页处理」的 fail-closed 语义。
    expect(detection).toEqual({ visual: true, hasTextOps: false, imageObjects: [], hasOtherImageOps: false })
  })

  it('never drops a low-text page whose getOperatorList() rejects: needs-vision aggregation and visionPages', async () => {
    blockOptionalCanvasAddon()
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
    pdfjs.GlobalWorkerOptions.workerSrc = pathToFileURL(
      createRequire(import.meta.url).resolve('pdfjs-dist/legacy/build/pdf.worker.mjs'),
    ).href
    // 借一份真实 pdfjs 页面拿到 `PDFPageProxy` 原型，再让所有页的 `getOperatorList()`
    // 统一拒绝；随后 `finally` 还原，避免影响同文件其它用例。
    const scratchTask = pdfjs.getDocument({ data: Uint8Array.from(buildMultiPageAsciiPdf([''])) })
    const scratchPdf = await scratchTask.promise
    const scratchPage = await scratchPdf.getPage(1)
    const pagePrototype = Object.getPrototypeOf(scratchPage) as { getOperatorList: () => Promise<unknown> }
    const originalGetOperatorList = pagePrototype.getOperatorList
    pagePrototype.getOperatorList = () => Promise.reject(new Error('simulated operator-list parse failure'))
    try {
      // 同样是「单页零文字」样本：正常解析时是 indexed 空页；操作符流解析失败后
      // fail-open 会把它静默丢弃并误报 indexed，fail-closed 必须聚合成 needs-vision。
      const blankPdf = buildMultiPageAsciiPdf([''])
      const disabled = await extractFromBuffer({ buffer: Buffer.from(blankPdf), ext: '.pdf', visionEnabled: false })
      expect(disabled).toMatchObject({
        status: 'skipped',
        statusReason: 'needs-vision',
        extractMode: 'vision',
        totalPages: 1,
        parsedPages: 0,
      })
      expect(disabled.visionWork).toBeUndefined()

      const enabled = await extractFromBuffer({ buffer: Buffer.from(blankPdf), ext: '.pdf', visionEnabled: true })
      expect(enabled).toMatchObject({
        status: 'skipped',
        statusReason: 'needs-vision',
        extractMode: 'vision',
        totalPages: 1,
        parsedPages: 0,
      })
      const work = enabled.visionWork
      if (work === undefined || work.kind !== 'pdf') throw new Error('expected pdf vision work')
      // 该页必须进入 visionPages 并由主进程离屏渲染兜底（无嵌图可直取 → 随 pdfBytes 回传）。
      expect(work.visionPages).toEqual([{ page: 1 }])
      expect(work.pdfBytes).toBeDefined()
      expect(Array.from(work.pdfBytes ?? [])).toEqual(Array.from(blankPdf))
    } finally {
      pagePrototype.getOperatorList = originalGetOperatorList
      await scratchTask.destroy().catch(() => undefined)
    }
  })

  it('fails closed when strict font fallback empties a page that still shows text operators', async () => {
    const body = 'IMPORTANT NOTICE ABOUT THE PAYMENT'
    const danglingPdf = buildDanglingFontPdf([{ text: body }])
    // 真实 pdfjs 6.5：stopAtErrors 把悬空 /F1 99 0 R 兜底成 errorFont，正文抽取为空但操作符流仍含 showText。
    const disabled = await extractFromBuffer({ buffer: Buffer.from(danglingPdf), ext: '.pdf', visionEnabled: false })
    expect(disabled).toMatchObject({
      status: 'skipped',
      statusReason: 'needs-vision',
      extractMode: 'vision',
      totalPages: 1,
      parsedPages: 0,
    })
    expect(disabled.sections).toEqual([])
    expect(disabled.visionWork).toBeUndefined()

    const enabled = await extractFromBuffer({ buffer: Buffer.from(danglingPdf), ext: '.pdf', visionEnabled: true })
    expect(enabled).toMatchObject({
      status: 'skipped',
      statusReason: 'needs-vision',
      extractMode: 'vision',
      totalPages: 1,
      parsedPages: 0,
    })
    const work = enabled.visionWork
    if (work === undefined || work.kind !== 'pdf') throw new Error('expected pdf vision work')
    // 无嵌图可直取：该页必须进 visionPages 并随 pdfBytes 回退离屏渲染。
    expect(work.visionPages).toEqual([{ page: 1 }])
    expect(work.pdfBytes).toBeDefined()
    expect(Array.from(work.pdfBytes ?? [])).toEqual(Array.from(danglingPdf))

    // 混合聚合：正常文字页保留正文，悬空字体页记 needs-vision，真空白页不误伤。
    const mixedPdf = buildDanglingFontPdf([{ text: 'A'.repeat(40), dangling: false }, { text: body }, { text: '' }])
    const mixedDisabled = await extractFromBuffer({ buffer: Buffer.from(mixedPdf), ext: '.pdf', visionEnabled: false })
    expect(mixedDisabled).toMatchObject({
      status: 'partial',
      statusReason: 'partial-needs-vision',
      extractMode: 'mixed',
      totalPages: 3,
      parsedPages: 1,
    })
    expect(mixedDisabled.sections.map(section => section.text)).toEqual(['A'.repeat(40)])
    expect(mixedDisabled.visionWork).toBeUndefined()
    const mixedEnabled = await extractFromBuffer({ buffer: Buffer.from(mixedPdf), ext: '.pdf', visionEnabled: true })
    expect(mixedEnabled).toMatchObject({ status: 'partial', statusReason: 'partial-needs-vision', totalPages: 3, parsedPages: 1 })
    const mixedWork = mixedEnabled.visionWork
    if (mixedWork === undefined || mixedWork.kind !== 'pdf') throw new Error('expected mixed pdf vision work')
    expect(mixedWork.visionPages).toEqual([{ page: 2 }])
    expect(mixedWork.pdfBytes).toBeDefined()

    // 真空白页（空内容流、无文字操作符）仍按普通空页 indexed；正常字体文字页不受影响。
    const blank = await extractFromBuffer({ buffer: buildDanglingFontPdf([{ text: '' }]), ext: '.pdf', visionEnabled: true })
    expect(blank).toMatchObject({ status: 'indexed', extractMode: 'text', totalPages: 1, parsedPages: 0 })
    expect(blank.statusReason).toBeUndefined()
    expect(blank.visionWork).toBeUndefined()
    const normal = await extractFromBuffer({ buffer: buildDanglingFontPdf([{ text: body, dangling: false }]), ext: '.pdf', visionEnabled: true })
    expect(normal).toMatchObject({ status: 'indexed', extractMode: 'text', totalPages: 1, parsedPages: 1 })
    expect(normal.sections.map(section => section.text)).toEqual([body])
    expect(normal.visionWork).toBeUndefined()
  })

  it('does not count beginText alone as text-showing evidence', async () => {
    blockOptionalCanvasAddon()
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
    const ops = pdfjs.OPS as unknown as Record<string, number>
    const page = {
      _renderPageChunk: (_chunk: unknown) => undefined,
      async getOperatorList() {
        this._renderPageChunk({ lastChunk: true })
        return { fnArray: [ops['beginText'] ?? 9999, ops['endText'] ?? 9999], argsArray: [[], []] }
      },
    }
    const detection = await detectVisualPage(pdfjs as unknown as Parameters<typeof detectVisualPage>[0], page)
    expect(detection.visual).toBe(false)
    expect(detection.hasTextOps).toBe(false)
  })
})
