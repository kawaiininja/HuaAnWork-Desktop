/**
 * 有界旧版 Excel（`.xls`，BIFF5 / BIFF8）文本提取器（计划 M2-1 Task 4）。
 *
 * 校验与读取顺序是安全契约（M2-0 报告 §F 必改项 #6 / #8）：
 * 1. `preflightOle2Container` 先行，容器级失败不进入 `cfb`；
 * 2. `CFB.read` 包在局部 `try/catch` 中，失败一律 `skipped: 'corrupt-ole2'`，
 *    与后续 SheetJS 异常分类彼此独立；
 * 3. 加密包流 `EncryptionInfo` / `EncryptedPackage` 先于 `Workbook` / `Book` 判定；
 * 4. `Workbook` / `Book` 流（`Workbook` 优先，与 SheetJS 选流一致）在交给
 *    SheetJS 之前先做有界 BIFF 预检：逐条记录校验
 *    `inBounds`（任何越界 → `legacy-xls-unsupported`），记录数超过
 *    `MAX_BIFF_RECORDS` 显式 fail-closed（绝不静默停止扫描后继续读表），首条必须
 *    是 BIFF8/BIFF5 的 `BOF`，任意 `FILEPASS` → `encrypted`，BIFF5 只接受已实测
 *    锁定的 codepage `936`（其余代码页绝不猜译）；
 * 5. SheetJS 必须真正惰性加载：模块顶部只创建 `createRequire` 与缓存 loader，
 *    预检全部通过后才 `require('xlsx')`；
 * 6. 按格流式遍历（禁用 `sheet_to_json`），每 200 行成批产出
 *    `{ kind: 'sheet', sheet, rowStart, rowEnd }` section（1 基行号 + `headerRow`，
 *    对齐 `ooxml.ts` 的 xlsx 契约）；每拼一行即累计 UTF-8 字节，达到
 *    `maxDocTextBytes` 立即用 `truncateToUtf8Bytes` 封口当前 section 并停止所有
 *    后续行 / 表读取。正常截断是返回值而非异常，不得被 SheetJS 异常兜底改写。
 *
 * 本文件会被 Worker / 测试以 `.ts` 源码直接加载（Node type-stripping），
 * 因此不得使用 `enum`、构造器参数属性或 `namespace`；纯类型导入必须写
 * `import type`，相对导入保留 `.ts` 后缀。
 */

import { createRequire } from 'node:module'

import type { CFB$Container, CFB$Entry } from 'cfb'
import type { Range, WorkBook, WorkSheet } from 'xlsx'

import type { ExtractedDocument, ExtractedSection } from '../types.ts'
import type { LegacyOfficeStatusReason } from './ole2-preflight.ts'
import type { LegacyOfficeExtractionInput } from './legacy-doc.ts'
import { findCfbEntry, inBounds, preflightOle2Container } from './ole2-preflight.ts'
import { truncateToUtf8Bytes } from './text.ts'

const require = createRequire(import.meta.url)
const CFB = require('cfb') as typeof import('cfb')

type XlsxModule = typeof import('xlsx')

let xlsxModule: XlsxModule | undefined

/**
 * 真正惰性加载 SheetJS：模块顶部只登记 loader，只有 OLE2 / BIFF / `FILEPASS` /
 * codepage 预检全部通过后才付出 `xlsx` 的模块加载成本与失败面。
 */
function loadXlsx(): XlsxModule {
  xlsxModule ??= require('xlsx') as XlsxModule
  return xlsxModule
}

/** 与 `ooxml.ts` 的 xlsx section 契约一致：每 200 行一个 section。 */
const XLSX_SECTION_ROWS = 200

/** BIFF 记录数硬上限；超限显式 fail-closed，严禁静默停止扫描后继续读表。 */
const MAX_BIFF_RECORDS = 500_000

const BIFF_RECORD_HEADER_BYTES = 4
const BIFF_BOF = 0x0809
const BIFF_EOF = 0x000a
const BIFF_FILEPASS = 0x002f
const BIFF_CODEPAGE = 0x0042
const BIFF8_VERSION = 0x0600
const BIFF5_VERSION = 0x0500

/**
 * M2-1 只锁定 D1/X2 已实测的 codepage `936`；`437` / `950` / `1200` / `1252` /
 * `65001` 等既不支持也不猜译，未来需要真实样本逐 codepage 实证后再扩展白名单。
 */
const SUPPORTED_BIFF5_CODEPAGES: ReadonlySet<number> = new Set([936])

type BiffPreflightResult =
  | { readonly ok: true }
  | {
    readonly ok: false
    readonly reason: 'encrypted' | 'legacy-xls-biff5-unsupported' | 'legacy-xls-unsupported'
  }

const BIFF_VALID: BiffPreflightResult = { ok: true }
/** 显式 `malformed: true` 的等价结果：结构未知 / 越界 / 超限都 fail-closed。 */
const BIFF_MALFORMED: BiffPreflightResult = { ok: false, reason: 'legacy-xls-unsupported' }
const BIFF_ENCRYPTED: BiffPreflightResult = { ok: false, reason: 'encrypted' }
const BIFF5_CODEPAGE_UNSUPPORTED: BiffPreflightResult = { ok: false, reason: 'legacy-xls-biff5-unsupported' }

function skippedXlsDocument(extractConfigHash: string, statusReason: LegacyOfficeStatusReason): ExtractedDocument {
  return {
    format: 'xls',
    extractMode: 'none',
    extractConfigHash,
    status: 'skipped',
    statusReason,
    sections: [],
  }
}

/**
 * Preference-ordered CFB entry lookup: every candidate name is resolved on its
 * own and the first existing entry wins. This mirrors SheetJS stream selection,
 * `CFB.find(cfb, '/Workbook') || CFB.find(cfb, '/Book')`
 * (`node_modules/xlsx/xlsx.js:20399`). A single combined
 * `findCfbEntry(container, ['Workbook', 'Book'])` call would instead depend on
 * container order: MS-CFB sorts `Book` before `Workbook`, so a crafted
 * dual-stream container could pass preflight on `Book` while SheetJS parses the
 * unchecked `Workbook` (e.g. hiding `FILEPASS` or a non-936 BIFF5 codepage).
 */
function findCfbEntryInOrder(container: CFB$Container, candidateNames: readonly string[]): CFB$Entry | undefined {
  for (const name of candidateNames) {
    const entry = findCfbEntry(container, [name])
    if (entry !== undefined) return entry
  }
  return undefined
}

/** True only for real CFB stream entries (type 2), never storages or the root. */
function isCfbStream(container: CFB$Container, candidateNames: readonly string[]): boolean {
  return findCfbEntryInOrder(container, candidateNames)?.type === 2
}

/**
 * Normalizes a CFB stream entry to a Buffer (mirrors Task 3's `.doc` guard):
 * `cfb` leaves `content` undefined for zero-size mini streams and null on
 * storages, so a non-stream or empty entry is reported as absent instead of
 * throwing from `Buffer.from`.
 */
function cfbStreamBuffer(entry: CFB$Entry | undefined): Buffer | undefined {
  if (entry === undefined || entry.type !== 2) return undefined
  const content: unknown = entry.content
  if (content instanceof Uint8Array) return Buffer.from(content)
  if (Array.isArray(content)) return Buffer.from(content as number[])
  return undefined
}

/**
 * Bounded BIFF record walk over the `Workbook` / `Book` stream. Every record
 * header and payload is bounds-checked before it is read; any out-of-bounds
 * shape returns `legacy-xls-unsupported` instead of reaching `XLSX.read`.
 *
 * The record count is capped by `maxRecords` and exceeding it returns the same
 * explicit fail-closed result (the spike's `malformed: true`), never a silent
 * scan stop that would let the damaged workbook through to SheetJS.
 */
function preflightBiffStream(stream: Buffer, maxRecords = MAX_BIFF_RECORDS): BiffPreflightResult {
  const length = stream.byteLength
  let offset = 0
  let records = 0
  let biffVersion = 0
  let biff5Codepage: number | undefined
  let globalsEnded = false

  while (offset < length) {
    // Fewer than 4 remaining bytes cannot hold a record header: only zero
    // padding is tolerated (checked after the loop), everything else fails closed.
    if (!inBounds(length, offset, BIFF_RECORD_HEADER_BYTES)) break
    const recId = stream.readUInt16LE(offset)
    const recLen = stream.readUInt16LE(offset + 2)
    if (!inBounds(length, offset + 4, recLen)) return BIFF_MALFORMED
    records += 1
    if (records > maxRecords) return BIFF_MALFORMED

    if (records === 1) {
      if (recId !== BIFF_BOF || recLen < 4) return BIFF_MALFORMED
      biffVersion = stream.readUInt16LE(offset + 4)
      if (biffVersion !== BIFF8_VERSION && biffVersion !== BIFF5_VERSION) return BIFF_MALFORMED
    }
    if (recId === BIFF_FILEPASS) return BIFF_ENCRYPTED

    if (!globalsEnded) {
      if (recId === BIFF_CODEPAGE && biffVersion === BIFF5_VERSION && recLen >= 2 && biff5Codepage === undefined) {
        biff5Codepage = stream.readUInt16LE(offset + 4)
      } else if (recId === BIFF_EOF) {
        globalsEnded = true
        if (
          biffVersion === BIFF5_VERSION
          && (biff5Codepage === undefined || !SUPPORTED_BIFF5_CODEPAGES.has(biff5Codepage))
        ) {
          return BIFF5_CODEPAGE_UNSUPPORTED
        }
      }
    }
    offset += 4 + recLen
  }

  // CFB writers may declare a sector-padded stream size, leaving 1..3 trailing
  // bytes that cannot form a record header. Zero padding is benign; any other
  // residue, or a stream with no record at all, stays fail-closed.
  if (records === 0) return BIFF_MALFORMED
  for (let index = offset; index < length; index += 1) {
    if (stream.readUInt8(index) !== 0) return BIFF_MALFORMED
  }

  // A BIFF5 workbook whose globals never declare a locked codepage (including a
  // stream that ends before its first EOF) is rejected fail-closed.
  if (
    biffVersion === BIFF5_VERSION
    && (biff5Codepage === undefined || !SUPPORTED_BIFF5_CODEPAGES.has(biff5Codepage))
  ) {
    return BIFF5_CODEPAGE_UNSUPPORTED
  }
  return BIFF_VALID
}

/** Reads one row cell-by-cell (`encode_cell` + `ws[addr]?.v`), keeping column positions. */
function buildRowLine(xlsx: XlsxModule, worksheet: WorkSheet, row: number, range: Range): string {
  const values: string[] = []
  for (let column = range.s.c; column <= range.e.c; column += 1) {
    const address = xlsx.utils.encode_cell({ r: row, c: column })
    const cell = worksheet[address] as { readonly v?: unknown } | undefined
    const value = cell?.v
    values.push(value === undefined || value === null ? '' : String(value))
  }
  return values.join('\t')
}

interface WorkbookTextResult {
  readonly sections: ExtractedSection[]
  readonly truncated: boolean
}

/**
 * Streaming per-cell workbook walk (never `sheet_to_json`): rows are grouped into
 * `XLSX_SECTION_ROWS`-row sections with the sheet's first row as `headerRow`, and
 * the cumulative UTF-8 byte count is re-checked after every appended line. Once
 * `maxDocTextBytes` would be exceeded the current section is closed with
 * `truncateToUtf8Bytes` and every further row / sheet read stops.
 *
 * Truncation is a normal return value: no exception is used, so the SheetJS
 * fallback `catch` can never rewrite it.
 */
function readWorkbookText(
  xlsx: XlsxModule,
  workbook: WorkBook,
  maxDocTextBytes: number,
): WorkbookTextResult {
  const budget = Number.isFinite(maxDocTextBytes) ? Math.max(0, Math.floor(maxDocTextBytes)) : 0
  const sections: ExtractedSection[] = []
  let usedBytes = 0

  for (const sheetName of workbook.SheetNames) {
    const worksheet: WorkSheet | undefined = workbook.Sheets[sheetName]
    if (worksheet === undefined) continue
    const ref = worksheet['!ref']
    if (typeof ref !== 'string' || ref === '') continue
    const range = xlsx.utils.decode_range(ref)

    let headerRow = ''
    let lines: string[] = []
    let sectionBytes = 0
    let rowStart = 1
    let rowEnd = 0

    const flush = (): void => {
      if (lines.length === 0) return
      const text = lines.join('\n')
      const bytes = sectionBytes
      const start = rowStart
      const end = rowEnd
      lines = []
      sectionBytes = 0
      if (text.trim() === '') return
      usedBytes += bytes
      sections.push({
        headingPath: sheetName,
        locator: { kind: 'sheet', sheet: sheetName, rowStart: start, rowEnd: end },
        text,
        ...(headerRow === '' ? {} : { headerRow }),
      })
    }

    for (let row = range.s.r; row <= range.e.r; row += 1) {
      const line = buildRowLine(xlsx, worksheet, row, range)
      if (row === range.s.r) headerRow = line
      if (lines.length === 0) rowStart = row + 1
      const lineBytes = Buffer.byteLength(line, 'utf8')
      sectionBytes += lines.length === 0 ? lineBytes : lineBytes + 1
      lines.push(line)
      rowEnd = row + 1

      if (usedBytes + sectionBytes > budget) {
        const tail = truncateToUtf8Bytes(lines.join('\n'), budget - usedBytes)
        if (tail.trim() !== '') {
          sections.push({
            headingPath: sheetName,
            locator: { kind: 'sheet', sheet: sheetName, rowStart, rowEnd },
            text: tail,
            ...(headerRow === '' ? {} : { headerRow }),
          })
        }
        return { sections, truncated: true }
      }
      if (lines.length >= XLSX_SECTION_ROWS) flush()
    }
    flush()
  }
  return { sections, truncated: false }
}

/**
 * Extracts one `.xls` document. Never throws: every malformed shape converges to
 * a `skipped` document with one of the locked `LEGACY_OFFICE_STATUS_REASONS`.
 */
export function extractLegacyXlsDocument(input: LegacyOfficeExtractionInput): ExtractedDocument {
  const preflight = preflightOle2Container(input.buffer)
  if (!preflight.ok) return skippedXlsDocument(input.extractConfigHash, preflight.reason)

  let container: CFB$Container
  try {
    container = CFB.read(input.buffer, { type: 'buffer' })
  } catch {
    return skippedXlsDocument(input.extractConfigHash, 'corrupt-ole2')
  }

  // Encrypted OOXML-in-OLE2 containers expose no Workbook/Book stream; the
  // encryption markers must win over the container-mismatch classification.
  if (isCfbStream(container, ['EncryptionInfo']) || isCfbStream(container, ['EncryptedPackage'])) {
    return skippedXlsDocument(input.extractConfigHash, 'encrypted')
  }

  const workbookEntry = findCfbEntryInOrder(container, ['Workbook', 'Book'])
  if (workbookEntry === undefined || workbookEntry.type !== 2) {
    return skippedXlsDocument(input.extractConfigHash, 'legacy-office-container-mismatch')
  }
  const workbookStream = cfbStreamBuffer(workbookEntry)
  if (workbookStream === undefined) return skippedXlsDocument(input.extractConfigHash, 'corrupt-ole2')

  const biff = preflightBiffStream(workbookStream)
  if (!biff.ok) return skippedXlsDocument(input.extractConfigHash, biff.reason)

  // One local try/catch over the whole SheetJS phase (lazy load, read,
  // decode_range, encode_cell, cell traversal): any unknown load/parse/read
  // error degrades to `legacy-xls-unsupported` instead of `extract-failed`.
  // The `CFB.read` classification above stays separate.
  try {
    const xlsx = loadXlsx()
    const workbook = xlsx.read(input.buffer, {
      type: 'buffer',
      cellFormula: false,
      cellHTML: false,
      cellStyles: false,
      cellNF: false,
      WTF: false,
    })
    const text = readWorkbookText(xlsx, workbook, input.maxDocTextBytes)
    return {
      format: 'xls',
      extractMode: 'text',
      extractConfigHash: input.extractConfigHash,
      status: text.truncated ? 'partial' : 'indexed',
      ...(text.truncated ? { statusReason: 'text-truncated' } : {}),
      sections: text.sections,
    }
  } catch {
    return skippedXlsDocument(input.extractConfigHash, 'legacy-xls-unsupported')
  }
}
