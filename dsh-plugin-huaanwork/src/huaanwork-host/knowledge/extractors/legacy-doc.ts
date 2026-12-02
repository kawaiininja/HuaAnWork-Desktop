/**
 * 有界旧版 Word（`.doc`，MS-DOC Word 97–2003）文本提取器（计划 M2-1 Task 3）。
 *
 * 校验与读取顺序是安全契约（M2-0 报告 §F 第 3 条 / 必改项 #3/#4/#5/#8）：
 * 1. `preflightOle2Container` 先行，容器级失败不进入 `cfb`；
 * 2. 共享 `readCfbContainer` 包住 `CFB.read`，失败一律 `skipped: 'corrupt-ole2'`；
 * 3. 加密包流 `EncryptionInfo` / `EncryptedPackage` 先于 `WordDocument` 判定；
 * 4. FIB 基础头 `>= 32` 字节后按 `wIdent` 分流（Word 2.0/6/95 与未知魔数）；
 * 5. Word 97+ 严格先查加密、再查 `nFib`、最后查 FastSave，全部先于
 *    `0x01AA` 变长头校验与 Clx 解析（FastSave 必须稳定返回
 *    `legacy-doc-fastsave-unsupported`，即使 Clx 同时受损）；
 * 6. Clx/Pcd 完全只读遍历，记录数 / 片数 / Clx 字节数均有硬上限；
 * 7. 8 位压缩片段按 MS-DOC 映射解码；正文与 `PlcfHdd` 各 story 按各自 CP
 *    区间流式执行字段码状态机与 `\x07` / `\r\n` 规范化，避免字段码指令与
 *    后续 story 坐标互相干扰，并按规范化可见 UTF-8 输出计量 `maxDocTextBytes`；
 *    字段嵌套超 `MAX_DOC_FIELD_DEPTH` 或未闭合隐藏字段触发 fail-closed
 *    （正文返回 `legacy-doc-unsupported`，页眉页脚 story 降级为
 *    `legacy-doc-headers-footers-unsupported`）；
 * 8. 片字节总和超过 `min(max(WordDocument 长度 * 2, MAX_DOC_TEXT_BYTES * 2), 64 MiB)`
 *    时直接 `legacy-doc-unsupported`，避免同一段字节被重复引用打穿 Worker 堆；
 *    文本总量受 `maxDocTextBytes` 约束，`buildFileSections` 仅在有界窗口内
 *    回找换行，截断绝不劈裂 UTF-8 字符或 UTF-16 代理对。
 *
 * 本文件会被 Worker / 测试以 `.ts` 源码直接加载（Node type-stripping），
 * 因此不得使用 `enum`、构造器参数属性或 `namespace`；纯类型导入必须写
 * `import type`，相对导入保留 `.ts` 后缀。
 */

import type { ExtractedDocument, ExtractedSection } from '../types.ts'
import { MAX_DOC_TEXT_BYTES } from '../types.ts'
import {
  cfbStreamBuffer,
  findCfbEntry,
  inBounds,
  isCfbStream,
  preflightOle2Container,
  readCfbContainer,
} from './ole2-preflight.ts'
import { applySectionTextBudget } from './text.ts'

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
/** PlcfHdd story 数硬上限：逐 story 解码全量扫 piece，无界时 O(stories×pieces) 可撞 60s 超时。 */
const MAX_DOC_HDD_STORIES = 512
/** Word 字段嵌套深度硬上限（Word 自身上限 20 层）；防止重复 `\x13` 打爆 Worker 256 MB 堆。 */
const MAX_DOC_FIELD_DEPTH = 64
/** 片表总展开字节数硬上限，防止重叠片乘出远超流大小与预算的大文本。 */
const MAX_DOC_RAW_BYTES = 64 * 1024 * 1024
/** 流式解码输出字符批刷新阈值。 */
const DOC_DECODE_CHUNK_CPS = 4_096
/** 单个页眉/页脚 story 解码前对换行/去重的额外余量（字节）。 */
const DOC_HEADER_STORY_SLACK_BYTES = 4_096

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

interface NormalizedDocSpanResult {
  readonly text: string
  readonly usedBytes: number
  readonly truncated: boolean
  readonly malformedField: boolean
}

function pieceTableRawBytes(pieces: readonly DocPiece[]): number {
  let total = 0
  for (const piece of pieces) {
    const chars = piece.cpEnd - piece.cpStart
    total += piece.compressed ? chars : chars * 2
  }
  return total
}

/**
 * Decodes `[cpStart, cpEnd)` with streaming field-code filtering and line-break
 * normalization, counting UTF-8 bytes of the visible output rather than raw CP
 * bytes. Stops immediately once emitted UTF-8 bytes would exceed `budgetBytes`,
 * carrying `\r\n` and UTF-16 surrogate pairs cleanly across piece boundaries.
 */
function decodeNormalizedCpSpan(
  wordStream: Buffer,
  pieces: readonly DocPiece[],
  cpStart: number,
  cpEnd: number,
  budgetBytes: number,
): NormalizedDocSpanResult {
  const budget = Number.isFinite(budgetBytes) ? Math.max(0, Math.floor(budgetBytes)) : 0
  const chunks: string[] = []
  let outCodes: number[] = []
  let usedBytes = 0
  let truncated = false
  let fieldDepthExceeded = false

  const displaySegments: boolean[] = []
  let hiddenCount = 0
  let pendingCr = false
  let pendingHighSurrogate: number | undefined

  const pushOutputCode = (code: number, utf8Bytes: number): boolean => {
    if (usedBytes + utf8Bytes > budget) {
      truncated = true
      return false
    }
    usedBytes += utf8Bytes
    outCodes.push(code)
    if (outCodes.length >= DOC_DECODE_CHUNK_CPS) {
      chunks.push(String.fromCharCode(...outCodes))
      outCodes = []
    }
    return true
  }

  const pushOutputPair = (hi: number, lo: number): boolean => {
    if (usedBytes + 4 > budget) {
      truncated = true
      return false
    }
    usedBytes += 4
    outCodes.push(hi, lo)
    if (outCodes.length >= DOC_DECODE_CHUNK_CPS) {
      chunks.push(String.fromCharCode(...outCodes))
      outCodes = []
    }
    return true
  }

  const emitVisibleCode = (rawCode: number): boolean => {
    if (pendingHighSurrogate !== undefined) {
      const hi = pendingHighSurrogate
      if (rawCode >= 0xdc00 && rawCode <= 0xdfff) {
        pendingHighSurrogate = undefined
        return pushOutputPair(hi, rawCode)
      }
      pendingHighSurrogate = undefined
      if (!pushOutputCode(hi, 3)) return false
    }

    if (rawCode === 0x0a) {
      pendingCr = false
      return pushOutputCode(0x0a, 1)
    }
    if (pendingCr) {
      pendingCr = false
      if (!pushOutputCode(0x0a, 1)) return false
    }
    if (rawCode === 0x0d) {
      pendingCr = true
      return true
    }
    if (rawCode === 0x07 || rawCode === 0x0b || rawCode === 0x0c) {
      return pushOutputCode(0x0a, 1)
    }
    if (rawCode <= 0x08 || (rawCode >= 0x0e && rawCode <= 0x1f)) {
      return true
    }
    if (rawCode >= 0xd800 && rawCode <= 0xdbff) {
      pendingHighSurrogate = rawCode
      return true
    }

    const utf8Bytes = rawCode <= 0x7f ? 1 : rawCode <= 0x7ff ? 2 : 3
    return pushOutputCode(rawCode, utf8Bytes)
  }

  const consumeCodeUnit = (code: number): boolean => {
    if (code === FIELD_BEGIN) {
      if (displaySegments.length >= MAX_DOC_FIELD_DEPTH) {
        fieldDepthExceeded = true
        return false
      }
      displaySegments.push(false)
      hiddenCount += 1
      return true
    }
    if (code === FIELD_SEPARATOR) {
      if (displaySegments.length > 0) {
        if (!displaySegments[displaySegments.length - 1]) hiddenCount -= 1
        displaySegments[displaySegments.length - 1] = true
      }
      return true
    }
    if (code === FIELD_END) {
      if (displaySegments.length > 0 && displaySegments.pop() === false) hiddenCount -= 1
      return true
    }
    if (hiddenCount === 0) {
      return emitVisibleCode(code)
    }
    return true
  }

  const finalize = (): NormalizedDocSpanResult => {
    const malformedField = fieldDepthExceeded || (!truncated && hiddenCount > 0)
    if (!truncated && !fieldDepthExceeded && pendingHighSurrogate !== undefined) {
      const hi = pendingHighSurrogate
      pendingHighSurrogate = undefined
      pushOutputCode(hi, 3)
    }
    if (!truncated && !fieldDepthExceeded && pendingCr) {
      pendingCr = false
      pushOutputCode(0x0a, 1)
    }
    if (outCodes.length > 0) chunks.push(String.fromCharCode(...outCodes))
    return { text: chunks.join(''), usedBytes, truncated, malformedField }
  }

  for (const piece of pieces) {
    if (piece.cpEnd <= cpStart || piece.cpStart >= cpEnd) continue
    const from = Math.max(piece.cpStart, cpStart)
    const to = Math.min(piece.cpEnd, cpEnd)
    const localFrom = from - piece.cpStart
    const localTo = to - piece.cpStart
    if (piece.compressed) {
      for (let offset = localFrom; offset < localTo; offset += 1) {
        const byte = wordStream.readUInt8(piece.byteOffset + offset)
        const code = byte >= 0x80 && byte <= 0x9f ? MS_DOC_8BIT_HIGH[byte - 0x80] ?? byte : byte
        if (!consumeCodeUnit(code)) return finalize()
      }
    } else {
      for (let offset = localFrom; offset < localTo; offset += 1) {
        const code = wordStream.readUInt16LE(piece.byteOffset + offset * 2)
        if (!consumeCodeUnit(code)) return finalize()
      }
    }
  }
  return finalize()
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
      const minBreak = start + Math.floor(DOC_SECTION_TARGET_CHARS / 2)
      for (let index = end - 1; index >= minBreak; index -= 1) {
        if (text.charCodeAt(index) === 0x0a) {
          end = index + 1
          break
        }
      }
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

  const container = readCfbContainer(input.buffer)
  if (container === undefined) return skippedDocument(input.extractConfigHash, 'corrupt-ole2')

  // Encrypted OOXML-in-OLE2 containers expose no WordDocument stream; the
  // encryption markers must win over the container-mismatch classification.
  if (isCfbStream(container, ['EncryptionInfo', 'EncryptedPackage'])) {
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
  const lastPiece = pieces[pieces.length - 1]
  const lastCpEnd = lastPiece === undefined ? 0 : lastPiece.cpEnd
  // Never let a short piece table satisfy a larger ccpText.
  if (fields.ccpText > lastCpEnd) return skippedDocument(input.extractConfigHash, 'legacy-doc-unsupported')
  // Overlapping pieces can multiply one byte range into far more characters
  // than the Word stream or the text budget can justify.
  const expansionCap = Math.min(Math.max(wordStream.byteLength * 2, MAX_DOC_TEXT_BYTES * 2), MAX_DOC_RAW_BYTES)
  if (pieceTableRawBytes(pieces) > expansionCap) {
    return skippedDocument(input.extractConfigHash, 'legacy-doc-unsupported')
  }

  const budget = Number.isFinite(input.maxDocTextBytes) ? Math.max(0, Math.floor(input.maxDocTextBytes)) : 0
  const bodyDecoded = decodeNormalizedCpSpan(wordStream, pieces, 0, fields.ccpText, budget)
  if (bodyDecoded.malformedField) {
    return skippedDocument(input.extractConfigHash, 'legacy-doc-unsupported')
  }
  const bodySections = buildFileSections(bodyDecoded.text)
  let bodySectionBytes = 0
  for (const section of bodySections) bodySectionBytes += Buffer.byteLength(section.text, 'utf8')

  const headerFooterLines: string[] = []
  const seenLines = new Set<string>()
  let headerLinesBytes = 0
  let headersFootersUnsupported = false
  let headerTruncated = false
  if (!bodyDecoded.truncated && fields.ccpHdd > 0) {
    const storyBase = fields.ccpText + fields.ccpFtn
    if (storyBase + fields.ccpHdd > lastCpEnd) {
      headersFootersUnsupported = true
    } else if (
      fields.lcbPlcfHdd >= 32 // >= 8 CPs: 6 separator CPs + >= 0 h/f CPs + terminating lastStoryCp + undefined sentinel CP
      && fields.lcbPlcfHdd % 4 === 0
      && inBounds(tableStream.byteLength, fields.fcPlcfHdd, fields.lcbPlcfHdd)
    ) {
      // Per [MS-DOC] Plcfhdd, each CP except the last two begins a story: the
      // second-to-last CP only ends the last story and MUST equal ccpHdd - 1
      // (or ccpHdd), while the last CP is undefined and MUST be ignored.
      const storyCount = fields.lcbPlcfHdd / 4 - 2
      let previousEnd = 0
      for (let story = 0; story < storyCount; story += 1) {
        if (story >= MAX_DOC_HDD_STORIES) {
          headersFootersUnsupported = true
          break
        }
        const start = tableStream.readUInt32LE(fields.fcPlcfHdd + story * 4)
        const end = tableStream.readUInt32LE(fields.fcPlcfHdd + (story + 1) * 4)
        if (
          start < previousEnd
          || end < start
          || end > fields.ccpHdd
          || storyBase + end > lastCpEnd
        ) {
          headersFootersUnsupported = true
          break
        }
        previousEnd = end
        // Stories 0..5 are the MS-DOC footnote/endnote separator CPs; real
        // header/footer variants start at 6 and are extracted in PlcfHdd order.
        if (story < 6 || end === start || headerTruncated) continue
        const remainingForHeaders = Math.max(0, budget - bodySectionBytes - headerLinesBytes)
        const storyLimit = remainingForHeaders + DOC_HEADER_STORY_SLACK_BYTES
        const storyDecoded = decodeNormalizedCpSpan(
          wordStream,
          pieces,
          storyBase + start,
          storyBase + end,
          storyLimit,
        )
        if (storyDecoded.malformedField) {
          headersFootersUnsupported = true
          continue
        }
        if (storyDecoded.truncated) headerTruncated = true
        for (const line of storyDecoded.text.split('\n')) {
          if (line.trim() === '' || seenLines.has(line)) continue
          seenLines.add(line)
          const lineBytes = Buffer.byteLength(line, 'utf8')
          headerLinesBytes += headerFooterLines.length === 0 ? lineBytes : lineBytes + 1
          headerFooterLines.push(line)
          if (bodySectionBytes + headerLinesBytes > budget) {
            headerTruncated = true
            break
          }
        }
      }
      if (!headersFootersUnsupported && (previousEnd < fields.ccpHdd - 1 || previousEnd > fields.ccpHdd)) {
        headersFootersUnsupported = true
      }
    } else {
      headersFootersUnsupported = true
    }
  }
  // Textbox stories need FKP/Drawing parsing beyond this extractor's scope; the
  // shared umbrella reason covers them without adding a 14th status code.
  if (fields.ccpTxbx > 0 || fields.ccpHdrTxbx > 0) headersFootersUnsupported = true

  const sections = [
    ...bodySections,
    ...buildFileSections(headerFooterLines.join('\n')),
  ]
  const budgeted = applySectionTextBudget(sections, input.maxDocTextBytes)
  const truncated = budgeted.truncated || bodyDecoded.truncated || headerTruncated
  const status = truncated ? 'partial' : headersFootersUnsupported ? 'partial' : 'indexed'
  const statusReason = truncated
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
