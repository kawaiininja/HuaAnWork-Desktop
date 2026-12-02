/**
 * 有界旧版 PowerPoint（`.ppt`，MS-PPT 97–2003）文本提取器（计划 M2-1 Task 5）。
 *
 * 校验与读取顺序是安全契约（M2-0 报告 §E / §F 第 3 条 / 必改项 #7 / #8）：
 * 1. `preflightOle2Container` 先行，容器级失败不进入 `cfb`；
 * 2. `CFB.read` 包在局部 `try/catch` 中，失败一律 `skipped: 'corrupt-ole2'`；
 * 3. 加密流 `EncryptedSummary` / `EncryptionInfo` / `EncryptedPackage` 先于
 *    `PowerPoint Document` / `Current User` 判定（P3 夹具含 `EncryptedSummary`，
 *    另外两条触发器仍须独立可达）；
 * 4. 合法 OLE2 但缺 `PowerPoint Document` / `Current User` → `legacy-ppt-unsupported`
 *    （只有魔数非 CFB 才由 preflight 报 `legacy-office-container-mismatch`）；
 * 5. 在解析 `CurrentUserAtom` 与进入 current-persist 子树之前，从
 *    `PowerPoint Document` 流 offset 0 起做整流有界记录头扫描：只校验记录边界
 *    （覆盖 `R1-ppt-oversized-record` 这类位于 persist 子树之外的畸形记录），
 *    不读取任何 `TextCharsAtom` / `TextBytesAtom` 载荷、不跟随旧 persist 引用，
 *    因此绝不与“绝不扫历史原子复活删除页”冲突；
 * 6. `UserEditAtom.offsetLastEdit !== 0` 的增量保存链立即 fail-closed
 *    （`legacy-ppt-incremental-unsupported`），绝不在历史原子中降级搜索；
 * 7. `docPersistIdRef` 动态读取（绝不硬编码 1）；`PersistDirectoryAtom` 严格按
 *    `[headerWord, offset_0, ..., offset_{cPersist-1}]` 解码（`cPersist >= 1`，
 *    条目总数受 `MAX_PERSIST_ENTRIES` 约束）；
 * 8. 受控递归（深度 `MAX_PPT_DEPTH`、记录数 `MAX_PPT_RECORDS`）只遍历 current
 *    persist 容器：`DocumentContainer` → `SlideListWithText(recInstance === 0)`
 *    → `SlidePersistAtom` → `Slide (0x03EE)`；按单张幻灯片合并 `SlideListWithText`
 *    同级占位符文本与 `Slide` 子树文本，并去除完全相同的重复块；
 * 9. `TextBytesAtom` 单字节按“高字节 0x00 的 UTF-16 低字节”扩宽；
 * 10. 全格式统一 `maxDocTextBytes` 截断，保留 `{ kind: 'slide', slide }` 坐标。
 *
 * 本文件会被 Worker / 测试以 `.ts` 源码直接加载（Node type-stripping），
 * 因此不得使用 `enum`、构造器参数属性或 `namespace`；纯类型导入必须写
 * `import type`，相对导入保留 `.ts` 后缀。
 */

import type { ExtractedDocument, ExtractedSection } from '../types.ts'
import type { LegacyOfficeStatusReason } from './ole2-preflight.ts'
import type { LegacyOfficeExtractionInput } from './legacy-doc.ts'
import {
  cfbStreamBuffer,
  findCfbEntry,
  inBounds,
  isCfbStream,
  preflightOle2Container,
  readCfbContainer,
} from './ole2-preflight.ts'
import { applySectionTextBudget, truncateToUtf8Bytes } from './text.ts'
import { MAX_DOC_TEXT_BYTES } from '../types.ts'

/** 整流记录头扫描与受控遍历的记录数硬上限（分配前 fail-closed）。 */
const MAX_PPT_RECORDS = 100_000
/** 容器递归深度硬上限（DocumentContainer → SlideListWithText → Slide 子树）。 */
const MAX_PPT_DEPTH = 32
/** PersistDirectoryAtom 解码条目总数硬上限。 */
const MAX_PERSIST_ENTRIES = 100_000

const RECORD_HEADER_BYTES = 8
const RECORD_CONTAINER_VER = 0x0f

const RECORD_TYPE_DOCUMENT = 0x03e8
const RECORD_TYPE_SLIDE = 0x03ee
const RECORD_TYPE_SLIDE_PERSIST_ATOM = 0x03f3
const RECORD_TYPE_TEXT_CHARS_ATOM = 0x0fa0
const RECORD_TYPE_TEXT_BYTES_ATOM = 0x0fa8
const RECORD_TYPE_SLIDE_LIST_WITH_TEXT = 0x0ff0
const RECORD_TYPE_USER_EDIT_ATOM = 0x0ff5
const RECORD_TYPE_CURRENT_USER_ATOM = 0x0ff6
const RECORD_TYPE_PERSIST_DIRECTORY_ATOM = 0x1772

/** MS-PPT CurrentUserAtom.headerToken（未加密）与加密占位令牌。 */
const CURRENT_USER_HEADER_TOKEN = 0xe391c05f
const CURRENT_USER_ENCRYPTED_TOKEN = 0xf3d1c4df
const CURRENT_USER_MIN_PAYLOAD_BYTES = 20
const CURRENT_USER_HEADER_TOKEN_OFFSET = 4
const CURRENT_USER_OFFSET_TO_CURRENT_EDIT = 8

/** MS-PPT UserEditAtom 载荷内偏移（均在 8 字节记录头之后）。 */
const USER_EDIT_OFFSET_LAST_EDIT = 8
const USER_EDIT_OFFSET_PERSIST_DIRECTORY = 12
const USER_EDIT_DOC_PERSIST_ID_REF = 16
const USER_EDIT_ENCRYPT_SESSION_PERSIST_ID_REF = 28
const USER_EDIT_MIN_PAYLOAD_BYTES = 28
/** 带 `encryptSessionPersistIdRef` 的 UserEditAtom 最小载荷（28 + 4）。 */
const USER_EDIT_ENCRYPTED_PAYLOAD_BYTES = 32

const SLIDE_PERSIST_ATOM_MIN_PAYLOAD_BYTES = 20

/** `[headerWord]` 的位域：persistId 低 20 位、cPersist 高 12 位（MS-PPT §2.4.3.3）。 */
const PERSIST_ID_MASK = 0x000f_ffff
const CPERSIST_SHIFT = 20
const CPERSIST_MASK = 0x0fff

const ENCRYPTION_STREAM_NAMES = ['EncryptedSummary', 'EncryptionInfo', 'EncryptedPackage'] as const

interface PptRecord {
  readonly type: number
  readonly recVer: number
  readonly recInstance: number
  readonly bodyStart: number
  readonly bodyEnd: number
}

interface PptSlideText {
  readonly slide: number
  readonly text: string
}

type PptSkipReason = 'legacy-ppt-unsupported' | 'legacy-ppt-incremental-unsupported'

/** 受控遍历内部的 fail-closed 信号；只在提取器内被捕获并映射为 skipped。 */
class LegacyPptError extends Error {
  readonly reason: PptSkipReason

  constructor(reason: PptSkipReason) {
    super(reason)
    this.name = 'LegacyPptError'
    this.reason = reason
  }
}

type StageResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly reason: LegacyOfficeStatusReason }

const INCREMENTAL_FAILURE: StageResult<never> = { ok: false, reason: 'legacy-ppt-incremental-unsupported' }

function skippedPptDocument(extractConfigHash: string, statusReason: LegacyOfficeStatusReason): ExtractedDocument {
  return {
    format: 'ppt',
    extractMode: 'none',
    extractConfigHash,
    status: 'skipped',
    statusReason,
    sections: [],
  }
}

/**
 * Bounded record reader. Every header and declared body must fit inside the
 * stream before a `PptRecord` is returned; malformed shapes return `undefined`
 * so callers decide between stage-specific and traversal fail-closed reasons.
 */
function tryReadRecordAt(stream: Buffer, offset: number): PptRecord | undefined {
  if (!inBounds(stream.byteLength, offset, RECORD_HEADER_BYTES)) return undefined
  const versionInstance = stream.readUInt16LE(offset)
  const type = stream.readUInt16LE(offset + 2)
  const length = stream.readUInt32LE(offset + 4)
  if (!inBounds(stream.byteLength, offset + RECORD_HEADER_BYTES, length)) return undefined
  return {
    type,
    recVer: versionInstance & 0x000f,
    recInstance: versionInstance >>> 4,
    bodyStart: offset + RECORD_HEADER_BYTES,
    bodyEnd: offset + RECORD_HEADER_BYTES + length,
  }
}

/**
 * Whole-stream record-header walk from offset 0 (reference baseline
 * `scanRecordHeaders`). It validates record boundaries ONLY: no text atom
 * payload is read and no persist reference is followed. A zero type/length
 * header is the baseline's trailing zero-padding terminator; fewer than eight
 * trailing bytes are ignored by the baseline loop.
 */
function scanPptRecordHeaders(stream: Buffer): boolean {
  let offset = 0
  let count = 0
  while (inBounds(stream.byteLength, offset, RECORD_HEADER_BYTES)) {
    const type = stream.readUInt16LE(offset + 2)
    const length = stream.readUInt32LE(offset + 4)
    if (type === 0 && length === 0) return true
    if (!inBounds(stream.byteLength, offset + RECORD_HEADER_BYTES, length)) return false
    count += 1
    if (count > MAX_PPT_RECORDS) return false
    offset += RECORD_HEADER_BYTES + length
  }
  return true
}

/**
 * Parses `CurrentUserAtom` (8-byte record header at stream offset 0) and its
 * `offsetToCurrentEdit`. A truncated record is `corrupt-ole2`; a non-CurrentUser
 * record or a payload shorter than 20 bytes is `legacy-ppt-unsupported`.
 */
function readCurrentUserAtom(currentUser: Buffer, pptLength: number): StageResult<number> {
  const record = tryReadRecordAt(currentUser, 0)
  if (record === undefined) return { ok: false, reason: 'corrupt-ole2' }
  if (record.type !== RECORD_TYPE_CURRENT_USER_ATOM) return { ok: false, reason: 'legacy-ppt-unsupported' }
  const payloadLength = record.bodyEnd - record.bodyStart
  if (payloadLength < CURRENT_USER_MIN_PAYLOAD_BYTES) return { ok: false, reason: 'legacy-ppt-unsupported' }
  const headerToken = currentUser.readUInt32LE(record.bodyStart + CURRENT_USER_HEADER_TOKEN_OFFSET)
  if (headerToken === CURRENT_USER_ENCRYPTED_TOKEN) return { ok: false, reason: 'encrypted' }
  if (headerToken !== CURRENT_USER_HEADER_TOKEN) return { ok: false, reason: 'corrupt-ole2' }
  const offsetToCurrentEdit = currentUser.readUInt32LE(record.bodyStart + CURRENT_USER_OFFSET_TO_CURRENT_EDIT)
  if (!inBounds(pptLength, offsetToCurrentEdit, RECORD_HEADER_BYTES)) {
    return { ok: false, reason: 'corrupt-ole2' }
  }
  return { ok: true, value: offsetToCurrentEdit }
}

interface UserEditFields {
  readonly offsetPersistDirectory: number
  readonly docPersistIdRef: number
}

/**
 * Parses the current `UserEditAtom`. The incremental check (`offsetLastEdit`)
 * runs before the encryption field and before any persist-directory read; a
 * non-zero `encryptSessionPersistIdRef` (present when `recLen >= 32`) is
 * `encrypted`. `docPersistIdRef` is read dynamically and must be non-zero.
 */
function readUserEditAtom(ppt: Buffer, editOffset: number): StageResult<UserEditFields> {
  const record = tryReadRecordAt(ppt, editOffset)
  if (record === undefined || record.type !== RECORD_TYPE_USER_EDIT_ATOM) return INCREMENTAL_FAILURE
  const payloadLength = record.bodyEnd - record.bodyStart
  if (payloadLength < USER_EDIT_MIN_PAYLOAD_BYTES) return INCREMENTAL_FAILURE
  const offsetLastEdit = ppt.readUInt32LE(record.bodyStart + USER_EDIT_OFFSET_LAST_EDIT)
  if (offsetLastEdit !== 0) return INCREMENTAL_FAILURE
  if (
    payloadLength >= USER_EDIT_ENCRYPTED_PAYLOAD_BYTES
    && ppt.readUInt32LE(record.bodyStart + USER_EDIT_ENCRYPT_SESSION_PERSIST_ID_REF) !== 0
  ) {
    return { ok: false, reason: 'encrypted' }
  }
  const docPersistIdRef = ppt.readUInt32LE(record.bodyStart + USER_EDIT_DOC_PERSIST_ID_REF)
  if (docPersistIdRef === 0) return INCREMENTAL_FAILURE
  return {
    ok: true,
    value: {
      offsetPersistDirectory: ppt.readUInt32LE(record.bodyStart + USER_EDIT_OFFSET_PERSIST_DIRECTORY),
      docPersistIdRef,
    },
  }
}

/**
 * Strictly decodes `PersistDirectoryAtom` entries: every `headerWord` carries
 * `persistId` / `cPersist`, followed by exactly `cPersist` u32 offsets. A
 * `cPersist < 1`, an out-of-bounds entry run, or more than
 * `MAX_PERSIST_ENTRIES` decoded entries fails closed as
 * `legacy-ppt-incremental-unsupported` (the current persist directory is
 * inconsistent).
 */
function readPersistDirectory(ppt: Buffer, persistOffset: number): StageResult<Map<number, number>> {
  const record = tryReadRecordAt(ppt, persistOffset)
  if (record === undefined || record.type !== RECORD_TYPE_PERSIST_DIRECTORY_ATOM) return INCREMENTAL_FAILURE
  const persistMap = new Map<number, number>()
  let cursor = record.bodyStart
  let entries = 0
  while (cursor < record.bodyEnd) {
    if (!inBounds(record.bodyEnd, cursor, 4)) return INCREMENTAL_FAILURE
    const headerWord = ppt.readUInt32LE(cursor)
    cursor += 4
    const persistId = headerWord & PERSIST_ID_MASK
    const cPersist = (headerWord >>> CPERSIST_SHIFT) & CPERSIST_MASK
    if (cPersist < 1) return INCREMENTAL_FAILURE
    if (!inBounds(record.bodyEnd, cursor, cPersist * 4)) return INCREMENTAL_FAILURE
    entries += cPersist
    if (entries > MAX_PERSIST_ENTRIES) return INCREMENTAL_FAILURE
    for (let index = 0; index < cPersist; index += 1) {
      persistMap.set(persistId + index, ppt.readUInt32LE(cursor))
      cursor += 4
    }
  }
  return { ok: true, value: persistMap }
}

/** MS-PPT stores paragraph breaks as CR and soft breaks as vertical tab. */
function normalizePptText(text: string): string {
  let normalized = ''
  for (let index = 0; index < text.length; index += 1) {
    const current = text[index]
    const next = text[index + 1]
    if (current === '\r' && next === '\n') {
      normalized += '\n'
      index += 1
      continue
    }
    if (current === '\r' || current === '\u000b') {
      normalized += '\n'
      continue
    }
    normalized += current ?? ''
  }
  return normalized
}

/**
 * Decodes one text atom. `TextCharsAtom` is UTF-16LE (an odd trailing byte is
 * dropped); `TextBytesAtom` bytes widen to UTF-16 with a zero high byte.
 */
function decodePptTextAtom(ppt: Buffer, record: PptRecord): string {
  const byteLength = record.bodyEnd - record.bodyStart
  if (record.type === RECORD_TYPE_TEXT_CHARS_ATOM) {
    const evenLength = byteLength - (byteLength % 2)
    return truncateToUtf8Bytes(normalizePptText(ppt.toString('utf16le', record.bodyStart, record.bodyStart + evenLength)), MAX_DOC_TEXT_BYTES)
  }
  let text = ''
  let units: number[] = []
  for (let offset = record.bodyStart; offset < record.bodyEnd; offset += 1) {
    units.push(ppt.readUInt8(offset))
    if (units.length === 8_192) {
      text += String.fromCharCode(...units)
      units = []
    }
  }
  if (units.length > 0) text += String.fromCharCode(...units)
  return truncateToUtf8Bytes(normalizePptText(text), MAX_DOC_TEXT_BYTES)
}

/**
 * Collects `TextCharsAtom` / `TextBytesAtom` text from one container subtree.
 * Recursion is limited by `readRecordTree`'s depth guard; nested `Slide`
 * records are not descended into so an embedded slide cannot leak its text
 * into the enclosing shape text.
 */
function collectSlideTexts(
  ppt: Buffer,
  container: PptRecord,
  childDepth: number,
  readRecordTree: (offset: number, depth: number) => PptRecord,
): string[] {
  const texts: string[] = []
  let cursor = container.bodyStart
  while (cursor < container.bodyEnd) {
    const child = readRecordTree(cursor, childDepth)
    if (child.bodyEnd > container.bodyEnd) throw new LegacyPptError('legacy-ppt-unsupported')
    if (child.type === RECORD_TYPE_TEXT_CHARS_ATOM || child.type === RECORD_TYPE_TEXT_BYTES_ATOM) {
      texts.push(decodePptTextAtom(ppt, child))
    } else if (child.recVer === RECORD_CONTAINER_VER && child.type !== RECORD_TYPE_SLIDE) {
      for (const text of collectSlideTexts(ppt, child, childDepth + 1, readRecordTree)) texts.push(text)
    }
    cursor = child.bodyEnd
  }
  return texts
}

/**
 * Walks ONLY the current persist subtree: `DocumentContainer` (resolved through
 * `persistMap.get(docPersistIdRef)`) → `SlideListWithText` with
 * `recInstance === 0` → `SlidePersistAtom` → `Slide (0x03EE)`. Each slide merges
 * its `SlideListWithText` placeholder text block and its `Slide` subtree text
 * block, dropping the second block only when it is exactly identical.
 *
 * Record reads inside this walk are bounded by `MAX_PPT_DEPTH` and
 * `MAX_PPT_RECORDS`; violations raise `LegacyPptError('legacy-ppt-unsupported')`
 * and never leak. Missing or mismatched persist objects, and a second
 * `SlidePersistAtom` pointing at a slide offset already emitted, fail closed as
 * `legacy-ppt-incremental-unsupported`. Once collected text reaches
 * `maxDocTextBytes` the walk stops; the caller still applies the byte budget.
 */
function readCurrentPersistSlides(
  ppt: Buffer,
  persistMap: ReadonlyMap<number, number>,
  docPersistIdRef: number,
  maxDocTextBytes: number,
): PptSlideText[] {
  let recordCount = 0
  const readRecordTree = (offset: number, depth: number): PptRecord => {
    if (depth > MAX_PPT_DEPTH) throw new LegacyPptError('legacy-ppt-unsupported')
    const record = tryReadRecordAt(ppt, offset)
    if (record === undefined) throw new LegacyPptError('legacy-ppt-unsupported')
    recordCount += 1
    if (recordCount > MAX_PPT_RECORDS) throw new LegacyPptError('legacy-ppt-unsupported')
    return record
  }

  const documentOffset = persistMap.get(docPersistIdRef)
  if (documentOffset === undefined) throw new LegacyPptError('legacy-ppt-incremental-unsupported')
  const document = readRecordTree(documentOffset, 0)
  if (document.type !== RECORD_TYPE_DOCUMENT) throw new LegacyPptError('legacy-ppt-incremental-unsupported')

  const slides: PptSlideText[] = []
  const seenSlideOffsets = new Set<number>()
  let slideNumber = 0
  let usedBytes = 0
  let stop = false
  const budget = Number.isFinite(maxDocTextBytes) ? Math.max(0, Math.floor(maxDocTextBytes)) : 0
  let current: { readonly slide: number; readonly placeholder: string[]; readonly slideTexts: string[] } | undefined

  const finishSlide = (): void => {
    if (current === undefined) return
    const placeholderText = current.placeholder.join('\n')
    const slideBodyText = current.slideTexts.join('\n')
    const blocks: string[] = []
    if (placeholderText !== '') blocks.push(placeholderText)
    if (slideBodyText !== '' && slideBodyText !== placeholderText) blocks.push(slideBodyText)
    const text = blocks.join('\n')
    if (text.trim() !== '') {
      slides.push({ slide: current.slide, text })
      usedBytes += Buffer.byteLength(text, 'utf8')
      if (usedBytes > budget) stop = true
    }
    current = undefined
  }

  let cursor = document.bodyStart
  while (cursor < document.bodyEnd && !stop) {
    const child = readRecordTree(cursor, 1)
    if (child.bodyEnd > document.bodyEnd) throw new LegacyPptError('legacy-ppt-unsupported')
    if (child.type === RECORD_TYPE_SLIDE_LIST_WITH_TEXT && child.recInstance === 0) {
      let listCursor = child.bodyStart
      while (listCursor < child.bodyEnd && !stop) {
        const item = readRecordTree(listCursor, 2)
        if (item.bodyEnd > child.bodyEnd) throw new LegacyPptError('legacy-ppt-unsupported')
        if (item.type === RECORD_TYPE_SLIDE_PERSIST_ATOM) {
          finishSlide()
          if (stop) break
          if (item.bodyEnd - item.bodyStart < SLIDE_PERSIST_ATOM_MIN_PAYLOAD_BYTES) {
            throw new LegacyPptError('legacy-ppt-incremental-unsupported')
          }
          const slidePersistId = ppt.readUInt32LE(item.bodyStart)
          const slideOffset = persistMap.get(slidePersistId)
          if (slideOffset === undefined) throw new LegacyPptError('legacy-ppt-incremental-unsupported')
          if (seenSlideOffsets.has(slideOffset)) throw new LegacyPptError('legacy-ppt-incremental-unsupported')
          seenSlideOffsets.add(slideOffset)
          const slideRecord = readRecordTree(slideOffset, 2)
          if (slideRecord.type !== RECORD_TYPE_SLIDE) {
            throw new LegacyPptError('legacy-ppt-incremental-unsupported')
          }
          slideNumber += 1
          current = {
            slide: slideNumber,
            placeholder: [],
            slideTexts: collectSlideTexts(ppt, slideRecord, 3, readRecordTree),
          }
        } else if (
          item.type === RECORD_TYPE_TEXT_CHARS_ATOM
          || item.type === RECORD_TYPE_TEXT_BYTES_ATOM
        ) {
          current?.placeholder.push(decodePptTextAtom(ppt, item))
        }
        listCursor = item.bodyEnd
      }
      finishSlide()
    }
    cursor = child.bodyEnd
  }
  finishSlide()
  return slides
}

/**
 * Extracts one `.ppt` document. Never throws: every malformed shape converges to
 * a `skipped` document with one of the locked `LEGACY_OFFICE_STATUS_REASONS`.
 */
export function extractLegacyPptDocument(input: LegacyOfficeExtractionInput): ExtractedDocument {
  const preflight = preflightOle2Container(input.buffer)
  if (!preflight.ok) return skippedPptDocument(input.extractConfigHash, preflight.reason)

  const container = readCfbContainer(input.buffer)
  if (container === undefined) return skippedPptDocument(input.extractConfigHash, 'corrupt-ole2')

  // Encryption markers must win over the missing-main-stream classification:
  // an encrypted package OLE2 has no PowerPoint Document stream at all.
  if (isCfbStream(container, ENCRYPTION_STREAM_NAMES)) {
    return skippedPptDocument(input.extractConfigHash, 'encrypted')
  }

  const pptStream = cfbStreamBuffer(findCfbEntry(container, ['PowerPoint Document']))
  if (pptStream === undefined) return skippedPptDocument(input.extractConfigHash, 'legacy-ppt-unsupported')
  const currentUserStream = cfbStreamBuffer(findCfbEntry(container, ['Current User']))
  if (currentUserStream === undefined) return skippedPptDocument(input.extractConfigHash, 'legacy-ppt-unsupported')

  // Boundary-only scan before any CurrentUserAtom parse or persist traversal.
  if (!scanPptRecordHeaders(pptStream)) return skippedPptDocument(input.extractConfigHash, 'legacy-ppt-unsupported')

  const currentUser = readCurrentUserAtom(currentUserStream, pptStream.byteLength)
  if (!currentUser.ok) return skippedPptDocument(input.extractConfigHash, currentUser.reason)

  const userEdit = readUserEditAtom(pptStream, currentUser.value)
  if (!userEdit.ok) return skippedPptDocument(input.extractConfigHash, userEdit.reason)

  const persist = readPersistDirectory(pptStream, userEdit.value.offsetPersistDirectory)
  if (!persist.ok) return skippedPptDocument(input.extractConfigHash, persist.reason)

  try {
    const slideTexts = readCurrentPersistSlides(
      pptStream,
      persist.value,
      userEdit.value.docPersistIdRef,
      input.maxDocTextBytes,
    )
    const sections: ExtractedSection[] = slideTexts.map(slide => ({
      headingPath: '',
      locator: { kind: 'slide', slide: slide.slide },
      text: slide.text,
    }))
    const budgeted = applySectionTextBudget(sections, input.maxDocTextBytes)
    return {
      format: 'ppt',
      extractMode: 'text',
      extractConfigHash: input.extractConfigHash,
      status: budgeted.truncated ? 'partial' : 'indexed',
      ...(budgeted.truncated ? { statusReason: 'text-truncated' } : {}),
      sections: budgeted.sections,
    }
  } catch (error) {
    if (error instanceof LegacyPptError) return skippedPptDocument(input.extractConfigHash, error.reason)
    return skippedPptDocument(input.extractConfigHash, 'legacy-ppt-unsupported')
  }
}
