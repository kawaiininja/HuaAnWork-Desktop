/**
 * 有界旧版 Word（`.doc`，MS-DOC Word 97–2003）文本提取器（计划 M2-1 Task 3）。
 *
 * 校验与读取顺序是安全契约（M2-0 报告 §F 第 3 条 / 必改项 #3/#4/#5/#8）：
 * 1. `preflightOle2Container` 先行，容器级失败不进入 `cfb`；
 * 2. `CFB.read` 包在局部 `try/catch` 中，失败一律 `skipped: 'corrupt-ole2'`；
 * 3. 加密包流 `EncryptionInfo` / `EncryptedPackage` 先于 `WordDocument` 判定；
 * 4. FIB 基础头 `>= 32` 字节后按 `wIdent` 分流（Word 2.0/6/95 与未知魔数）；
 * 5. Word 97+ 严格先查加密、再查 `nFib`、最后查 FastSave，全部先于
 *    `0x01AA` 变长头校验与 Clx 解析（FastSave 必须稳定返回
 *    `legacy-doc-fastsave-unsupported`，即使 Clx 同时受损）；
 * 6. Clx/Pcd 完全只读遍历，记录数 / 片数 / Clx 字节数均有硬上限；
 * 7. 8 位压缩片段按 MS-DOC 映射解码，先得到**保持 CP 坐标的原始文本**；
 * 8. 按 CP 切出正文与 `PlcfHdd` 页眉页脚 story 后才执行字段码状态机与
 *    `\x07` / `\r` 规范化，避免删除字段码平移后续 story 坐标；
 * 9. 文本总量受 `maxDocTextBytes` 约束，截断绝不劈裂 UTF-8 字符。
 *
 * 本文件会被 Worker / 测试以 `.ts` 源码直接加载（Node type-stripping），
 * 因此不得使用 `enum`、构造器参数属性或 `namespace`；纯类型导入必须写
 * `import type`，相对导入保留 `.ts` 后缀。
 */

import { createRequire } from 'node:module'

import type { CFB$Container, CFB$Entry } from 'cfb'

import type { ExtractedDocument, ExtractedSection } from '../types.ts'
import { findCfbEntry, inBounds, preflightOle2Container } from './ole2-preflight.ts'
import { applySectionTextBudget } from './text.ts'

const CFB = createRequire(import.meta.url)('cfb') as typeof import('cfb')

/** 单 section 的目标字符数；locator 仍是文件级，故仅用于切块。 */
const DOC_SECTION_TARGET_CHARS = 2_000

/** FIB 基础头（`FibBase`，32 字节）；不足即 `corrupt-ole2`。 */
const FIB_BASE_HEADER_BYTES = 32
/** Word 97+ 变长 FIB 头（含 `FibRgFcLcb97` 到 `fcClx`/`lcbClx` 的最小长度）。 */
const FIB_VARIABLE_HEADER_BYTES = 0x01aa
/** Clx 字节数硬上限，防止恶意 `lcbClx` 触发大切片。 */
const MAX_CLX_BYTES = 16 * 1024 * 1024
/** `ClxGrpprl` 记录数硬上限。 */
const MAX_GRPPRL_COUNT = 10_000
/** 单个 Pcdt 的 piece 数硬上限。 */
const MAX_DOC_PIECES = 200_000

const WORD_IDENT_WORD_97 = 0xa5ec
const WORD_IDENT_WORD_2 = 0xa5db
const WORD_IDENT_WORD_6_95 = 0xa5dc
/** Word 97 起始的 `nFib` 下限；更早版本按版本不支持 fail-closed。 */
const MIN_WORD_97_N_FIB = 0x00c1

const FIB_FLAG_ENCRYPTED = 0x0100
const FIB_FLAG_ENCRYPTED_ALT = 0x8000
const FIB_FLAG_FAST_SAVE = 0x0004
const FIB_FLAG_TABLE_1 = 0x0200

/** PCD `fc` 的压缩位；置位时实际字节偏移为 `(fc & 0x3FFF_FFFF) >>> 1`。 */
const PCD_COMPRESSED_FLAG = 0x4000_0000
const PCD_FC_MASK = 0x3fff_ffff

const FIELD_BEGIN = 0x13
const FIELD_SEPARATOR = 0x14
const FIELD_END = 0x15

/** MS-DOC §2.4.1：8 位压缩片段 `0x80..0x9F` 的 Unicode 映射（32 项，绝不按 GBK 猜译）。 */
const MS_DOC_8BIT_HIGH = [
  0x20ac, 0x0081, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021,
  0x02c6, 0x2030, 0x0160, 0x2039, 0x0152, 0x008d, 0x017d, 0x008f,
  0x0090, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014,
  0x02dc, 0x2122, 0x0161, 0x203a, 0x0153, 0x009d, 0x017e, 0x0178,
] as const

/** 旧版 Office 提取器的共享输入契约；XLS/PPT 提取器以 `import type` 复用。 */
export interface LegacyOfficeExtractionInput {
  readonly buffer: Buffer
  readonly extractConfigHash: string
  readonly maxDocTextBytes: number
}

interface DocFibFields {
  readonly ccpText: number
  readonly ccpFtn: number
  readonly ccpHdd: number
  readonly ccpTxbx: number
  readonly ccpHdrTxbx: number
  readonly fcPlcfHdd: number
  readonly lcbPlcfHdd: number
  readonly fcClx: number
  readonly lcbClx: number
}

interface DocPiece {
  readonly cpStart: number
  readonly cpEnd: number
  readonly byteOffset: number
  readonly compressed: boolean
}

function skippedDocument(extractConfigHash: string, statusReason: string): ExtractedDocument {
  return {
    format: 'doc',
    extractMode: 'none',
    extractConfigHash,
    status: 'skipped',
    statusReason,
    sections: [],
  }
}

/** True only for real CFB stream entries (type 2), never storages or the root. */
function isCfbStream(container: CFB$Container, candidateNames: readonly string[]): boolean {
  const entry = findCfbEntry(container, candidateNames)
  return entry !== undefined && entry.type === 2
}

/**
 * Normalizes a CFB stream entry to a Buffer. `cfb` leaves `content` undefined for
 * zero-size mini streams and null on storages, so a non-stream or empty entry is
 * reported as absent instead of throwing from `Buffer.from`.
 */
function cfbStreamBuffer(entry: CFB$Entry | undefined): Buffer | undefined {
  if (entry === undefined || entry.type !== 2) return undefined
  const content: unknown = entry.content
  if (content instanceof Uint8Array) return Buffer.from(content)
  if (Array.isArray(content)) return Buffer.from(content as number[])
  return undefined
}

/**
 * Reads the `FibRgLw97` / `FibRgFcLcb97` fields this extractor needs. Every read
 * is gated by `inBounds`; the `fibRgLw97`/`fibRgFcLcb97` offsets are fixed by
 * MS-DOC and do not depend on `nFib` variants beyond Word 97.
 */
function readFibFields(wordStream: Buffer): DocFibFields | undefined {
  const length = wordStream.byteLength
  const reads = [
    [0x004c, 4],
    [0x0050, 4],
    [0x0054, 4],
    [0x0064, 4],
    [0x0068, 4],
    [0x00f2, 4],
    [0x00f6, 4],
    [0x01a2, 4],
    [0x01a6, 4],
  ] as const
  for (const [offset, size] of reads) {
    if (!inBounds(length, offset, size)) return undefined
  }
  return {
    ccpText: wordStream.readUInt32LE(0x004c),
    ccpFtn: wordStream.readUInt32LE(0x0050),
    ccpHdd: wordStream.readUInt32LE(0x0054),
    ccpTxbx: wordStream.readUInt32LE(0x0064),
    ccpHdrTxbx: wordStream.readUInt32LE(0x0068),
    fcPlcfHdd: wordStream.readUInt32LE(0x00f2),
    lcbPlcfHdd: wordStream.readUInt32LE(0x00f6),
    fcClx: wordStream.readUInt32LE(0x01a2),
    lcbClx: wordStream.readUInt32LE(0x01a6),
  }
}

/**
 * Bounded read-only Clx walk. `0x01` grpprl records are skipped with a count cap;
 * the single `0x02` Pcdt must satisfy the exact `12n + 4` shape and every piece
 * CP/fc range must map inside the WordDocument stream. Returns `undefined` for
 * every malformed shape so the caller can fail closed without throwing.
 *
 * CP coordinates must start at 0 and be contiguous: decoded text is a plain
 * concatenation of the pieces, so a gap or overlap would silently shift every
 * later story slice.
 */
function parseDocPieces(
  tableStream: Buffer,
  fd: { readonly fcClx: number; readonly lcbClx: number },
  wordLength: number,
): DocPiece[] | undefined {
  if (fd.lcbClx === 0 || fd.lcbClx > MAX_CLX_BYTES) return undefined
  if (!inBounds(tableStream.byteLength, fd.fcClx, fd.lcbClx)) return undefined
  const clxEnd = fd.fcClx + fd.lcbClx
  let cursor = fd.fcClx
  let grpprlCount = 0

  while (cursor < clxEnd) {
    const clxt = tableStream.readUInt8(cursor)
    if (clxt === 0x01) {
      if (cursor > clxEnd - 3) return undefined
      const cbGrpprl = tableStream.readUInt16LE(cursor + 1)
      grpprlCount += 1
      if (grpprlCount > MAX_GRPPRL_COUNT) return undefined
      cursor += 3 + cbGrpprl
      if (cursor > clxEnd) return undefined
      continue
    }
    if (clxt !== 0x02) return undefined
    if (clxEnd - cursor < 5) return undefined
    const lcbPcdt = tableStream.readUInt32LE(cursor + 1)
    if (lcbPcdt < 4 || lcbPcdt > clxEnd - (cursor + 5)) return undefined
    if ((lcbPcdt - 4) % 12 !== 0) return undefined
    const pieceCount = (lcbPcdt - 4) / 12
    if (pieceCount > MAX_DOC_PIECES) return undefined

    const plcStart = cursor + 5
    const pieces: DocPiece[] = []
    let previousEnd = 0
    for (let index = 0; index < pieceCount; index += 1) {
      const cpStart = tableStream.readUInt32LE(plcStart + index * 4)
      const cpEnd = tableStream.readUInt32LE(plcStart + (index + 1) * 4)
      if (cpStart >= cpEnd || cpStart !== previousEnd) return undefined
      previousEnd = cpEnd
      const pcdOffset = plcStart + (pieceCount + 1) * 4 + index * 8
      const fc = tableStream.readUInt32LE(pcdOffset + 2)
      const compressed = (fc & PCD_COMPRESSED_FLAG) !== 0
      const byteOffset = compressed ? ((fc & PCD_FC_MASK) >>> 1) : fc
      const byteLen = compressed ? cpEnd - cpStart : (cpEnd - cpStart) * 2
      if (!inBounds(wordLength, byteOffset, byteLen)) return undefined
      pieces.push({ cpStart, cpEnd, byteOffset, compressed })
    }
    return pieces
  }
  return undefined
}

/** Decodes every piece into raw CP-coordinate text, keeping field codes intact. */
function decodeDocPieceText(wordStream: Buffer, pieces: readonly DocPiece[]): string {
  let text = ''
  for (const piece of pieces) {
    if (piece.compressed) {
      const byteLength = piece.cpEnd - piece.cpStart
      let units: number[] = []
      for (let offset = 0; offset < byteLength; offset += 1) {
        const byte = wordStream.readUInt8(piece.byteOffset + offset)
        units.push(
          byte >= 0x80 && byte <= 0x9f
            ? MS_DOC_8BIT_HIGH[byte - 0x80] ?? byte
            : byte,
        )
        if (units.length === 8_192) {
          text += String.fromCharCode(...units)
          units = []
        }
      }
      if (units.length > 0) text += String.fromCharCode(...units)
    } else {
      const byteLength = (piece.cpEnd - piece.cpStart) * 2
      text += wordStream.toString('utf16le', piece.byteOffset, piece.byteOffset + byteLength)
    }
  }
  return text
}

/**
 * Field-code state machine: `\x13` opens an instruction field, `\x14` enters the
 * display segment at the current depth, `\x15` closes the innermost field.
 * Characters are emitted only while every open field is in its display segment,
 * so nested instruction text (`\x13 IF \x13 PAGE \x15 ...`) never leaks.
 */
function filterDocFieldCodes(raw: string): string {
  const parts: string[] = []
  const displaySegments: boolean[] = []
  let start = 0

  const flush = (end: number): void => {
    if (end <= start) return
    if (displaySegments.every(segment => segment)) parts.push(raw.slice(start, end))
  }

  for (let index = 0; index < raw.length; index += 1) {
    const code = raw.charCodeAt(index)
    if (code === FIELD_BEGIN) {
      flush(index)
      displaySegments.push(false)
      start = index + 1
    } else if (code === FIELD_SEPARATOR) {
      flush(index)
      if (displaySegments.length > 0) displaySegments[displaySegments.length - 1] = true
      start = index + 1
    } else if (code === FIELD_END) {
      flush(index)
      if (displaySegments.length > 0) displaySegments.pop()
      start = index + 1
    }
  }
  flush(raw.length)
  return parts.join('')
}

/**
 * Applies field-code filtering and line-break normalization to one already
 * CP-sliced story. `\x07` (cell/row mark) and `\r` become `\n`; remaining C0
 * controls are dropped while C1 code points (`U+0081`, `U+008D`, `U+008F`,
 * `U+0090`, `U+009D`) survive because they are part of the MS-DOC mapping.
 */
function normalizeDocStoryText(raw: string): string {
  return filterDocFieldCodes(raw)
    .replace(/\r\n/gu, '\n')
    .replace(/[\r\u0007\u000b\u000c]/gu, '\n')
    .replace(/[\u0000-\u0006\u0008\u000e-\u001f]/gu, '')
}

/** Splits one story into `DOC_SECTION_TARGET_CHARS`-ish chunks without splitting surrogate pairs. */
function buildFileSections(text: string): ExtractedSection[] {
  const sections: ExtractedSection[] = []
  let start = 0
  while (start < text.length) {
    let end = Math.min(text.length, start + DOC_SECTION_TARGET_CHARS)
    if (end < text.length) {
      const last = text.charCodeAt(end - 1)
      if (last >= 0xd800 && last <= 0xdbff) end -= 1
      const lineBreak = text.lastIndexOf('\n', end - 1)
      if (lineBreak >= start + Math.floor(DOC_SECTION_TARGET_CHARS / 2)) end = lineBreak + 1
    }
    if (end <= start) end = Math.min(text.length, start + DOC_SECTION_TARGET_CHARS)
    const chunk = text.slice(start, end)
    if (chunk.trim() !== '') {
      sections.push({ headingPath: '', locator: { kind: 'file' }, text: chunk })
    }
    start = end
  }
  return sections
}

/**
 * Extracts one `.doc` document. Never throws: every malformed shape converges to
 * a `skipped` document with one of the locked `LEGACY_OFFICE_STATUS_REASONS`.
 */
export function extractLegacyDocDocument(input: LegacyOfficeExtractionInput): ExtractedDocument {
  const preflight = preflightOle2Container(input.buffer)
  if (!preflight.ok) return skippedDocument(input.extractConfigHash, preflight.reason)

  let container: CFB$Container
  try {
    container = CFB.read(input.buffer, { type: 'buffer' })
  } catch {
    return skippedDocument(input.extractConfigHash, 'corrupt-ole2')
  }

  // Encrypted OOXML-in-OLE2 containers expose no WordDocument stream; the
  // encryption markers must win over the container-mismatch classification.
  if (isCfbStream(container, ['EncryptionInfo']) || isCfbStream(container, ['EncryptedPackage'])) {
    return skippedDocument(input.extractConfigHash, 'encrypted')
  }

  const wordEntry = findCfbEntry(container, ['WordDocument'])
  if (wordEntry === undefined || wordEntry.type !== 2) {
    return skippedDocument(input.extractConfigHash, 'legacy-office-container-mismatch')
  }
  const wordStream = cfbStreamBuffer(wordEntry)
  if (wordStream === undefined || wordStream.byteLength < FIB_BASE_HEADER_BYTES) {
    return skippedDocument(input.extractConfigHash, 'corrupt-ole2')
  }

  const wIdent = wordStream.readUInt16LE(0)
  const nFib = wordStream.readUInt16LE(2)
  const flags = wordStream.readUInt16LE(10)

  // Branch A: Word 2.0 / 6.0 / 95 — no Word 97 FIB layout applies.
  if (wIdent === WORD_IDENT_WORD_2 || wIdent === WORD_IDENT_WORD_6_95) {
    if ((flags & FIB_FLAG_ENCRYPTED) !== 0) return skippedDocument(input.extractConfigHash, 'encrypted')
    return skippedDocument(input.extractConfigHash, 'legacy-doc-version-unsupported')
  }
  // Branch B: neither Word 97 nor a known pre-97 magic.
  if (wIdent !== WORD_IDENT_WORD_97) return skippedDocument(input.extractConfigHash, 'corrupt-ole2')

  // Branch C: Word 97–2003. These three checks must run in this order and all
  // before the 0x01AA variable-header check and before any Clx parsing, so a
  // FastSave document with a damaged Clx still returns fastsave-unsupported.
  if ((flags & (FIB_FLAG_ENCRYPTED | FIB_FLAG_ENCRYPTED_ALT)) !== 0) {
    return skippedDocument(input.extractConfigHash, 'encrypted')
  }
  if (nFib < MIN_WORD_97_N_FIB) return skippedDocument(input.extractConfigHash, 'legacy-doc-version-unsupported')
  if ((flags & FIB_FLAG_FAST_SAVE) !== 0) return skippedDocument(input.extractConfigHash, 'legacy-doc-fastsave-unsupported')
  if (wordStream.byteLength < FIB_VARIABLE_HEADER_BYTES) return skippedDocument(input.extractConfigHash, 'corrupt-ole2')

  const fields = readFibFields(wordStream)
  if (fields === undefined) return skippedDocument(input.extractConfigHash, 'legacy-doc-unsupported')

  const tableStreamName = (flags & FIB_FLAG_TABLE_1) !== 0 ? '1Table' : '0Table'
  const tableStream = cfbStreamBuffer(findCfbEntry(container, [tableStreamName]))
  if (tableStream === undefined) return skippedDocument(input.extractConfigHash, 'legacy-doc-unsupported')

  const pieces = parseDocPieces(tableStream, { fcClx: fields.fcClx, lcbClx: fields.lcbClx }, wordStream.byteLength)
  if (pieces === undefined) return skippedDocument(input.extractConfigHash, 'legacy-doc-unsupported')
  const rawText = decodeDocPieceText(wordStream, pieces)

  // Never let `slice(0, ccpText)` silently short-read and still report success.
  if (fields.ccpText > rawText.length) return skippedDocument(input.extractConfigHash, 'legacy-doc-unsupported')

  const bodyText = normalizeDocStoryText(rawText.slice(0, fields.ccpText))

  const headerFooterLines: string[] = []
  const seenLines = new Set<string>()
  let headersFootersUnsupported = false
  if (fields.ccpHdd > 0) {
    const storyBase = fields.ccpText + fields.ccpFtn
    if (storyBase + fields.ccpHdd > rawText.length) {
      headersFootersUnsupported = true
    } else if (
      fields.lcbPlcfHdd >= 12 // >= 3 CPs (>= 1 story); a 2-CP/0-story PlcfHdd cannot describe ccpHdd > 0 text
      && fields.lcbPlcfHdd % 4 === 0
      && inBounds(tableStream.byteLength, fields.fcPlcfHdd, fields.lcbPlcfHdd)
    ) {
      // Per [MS-DOC] Plcfhdd, each CP except the last two begins a story: the
      // second-to-last CP only ends the last story and MUST equal ccpHdd - 1,
      // while the last CP is undefined and MUST be ignored. With n CPs only
      // stories 0..n-3 are real, so the phantom final story is excluded here.
      const storyCount = fields.lcbPlcfHdd / 4 - 2
      // Stories 0..5 are the MS-DOC separator CPs; every later story is a real
      // header/footer variant and is extracted in PlcfHdd order without trying
      // to classify odd/even/first-page slots.
      for (let story = 6; story < storyCount; story += 1) {
        const start = tableStream.readUInt32LE(fields.fcPlcfHdd + story * 4)
        const end = tableStream.readUInt32LE(fields.fcPlcfHdd + (story + 1) * 4)
        if (end === start) continue
        if (end < start || storyBase + end > rawText.length) {
          headersFootersUnsupported = true
          continue
        }
        const storyText = normalizeDocStoryText(rawText.slice(storyBase + start, storyBase + end))
        for (const line of storyText.split('\n')) {
          if (line.trim() === '' || seenLines.has(line)) continue
          seenLines.add(line)
          headerFooterLines.push(line)
        }
      }
    } else {
      headersFootersUnsupported = true
    }
  }
  // Textbox stories need FKP/Drawing parsing beyond this extractor's scope; the
  // shared umbrella reason covers them without adding a 14th status code.
  if (fields.ccpTxbx > 0 || fields.ccpHdrTxbx > 0) headersFootersUnsupported = true

  const sections = [
    ...buildFileSections(bodyText),
    ...buildFileSections(headerFooterLines.join('\n')),
  ]
  const budgeted = applySectionTextBudget(sections, input.maxDocTextBytes)
  const status = budgeted.truncated ? 'partial' : headersFootersUnsupported ? 'partial' : 'indexed'
  const statusReason = budgeted.truncated
    ? 'text-truncated'
    : headersFootersUnsupported
      ? 'legacy-doc-headers-footers-unsupported'
      : 'legacy-doc-file-coordinates'

  return {
    format: 'doc',
    extractMode: 'text',
    extractConfigHash: input.extractConfigHash,
    status,
    statusReason,
    sections: budgeted.sections,
  }
}
