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
 *    锁定的 codepage `936`（其余代码页绝不猜译）；同时统计 SST 去重字符串数
 *    （超过 `MAX_XLS_SST_STRINGS` fail-closed）与各行实际单元格计数，若全表
 *    超过 `MAX_XLS_MATERIALIZED_CELLS` 则按行预算计算精确 `sheetRows` 传入
 *    `XLSX.read` 并标为截断（单行首行即超限则 fail-closed），防止 256 MB Worker
 *    在物化阶段 OOM；
 * 5. SheetJS 必须真正惰性加载：模块顶部只创建 `createRequire` 与缓存 loader，
 *    预检全部通过后才 `require('xlsx')`；
 * 6. 以 `dense: true, cellText: false` 解析并直接遍历 `worksheet['!data']`
 *    稀疏数组下标（禁用 `sheet_to_json`，也不按 `!ref` / `DIMENSIONS` 稠密扫
 *    空格，不额外构建/排序 `SparseCell[]`）。每 200 个非空行成批产出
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

import type { CellObject, WorkBook, WorkSheet } from 'xlsx'

import type { ExtractedDocument, ExtractedSection } from '../types.ts'
import type { LegacyOfficeStatusReason } from './ole2-preflight.ts'
import type { LegacyOfficeExtractionInput } from './legacy-doc.ts'
import {
  cfbStreamBuffer,
  findCfbEntryInOrder,
  inBounds,
  isCfbStream,
  preflightOle2Container,
  readCfbContainer,
} from './ole2-preflight.ts'
import { truncateToUtf8Bytes } from './text.ts'

const require = createRequire(import.meta.url)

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
/** SheetJS dense 物化单元格预算：在 256 MB Worker 堆内安全完成解析并触发截断。 */
const MAX_XLS_MATERIALIZED_CELLS = 120_000
/** BIFF8 SST 去重字符串数硬上限，防止超大共享字符串表在 SheetJS 解析时打穿堆。 */
const MAX_XLS_SST_STRINGS = 500_000
/** MS-XLS 行号为 16 位无符号整数（0..65535）。 */
const MAX_BIFF_ROWS = 65_536

const BIFF_RECORD_HEADER_BYTES = 4
const BIFF_BOF_BIFF2 = 0x0009
const BIFF_BOF_BIFF3 = 0x0209
const BIFF_BOF_BIFF4 = 0x0409
const BIFF_BOF = 0x0809
const BIFF_EOF = 0x000a
const BIFF_FILEPASS = 0x002f
const BIFF_CONTINUE = 0x003c
const BIFF_CODEPAGE = 0x0042
const BIFF_MULRK = 0x00bd
const BIFF_SST = 0x00fc
const BIFF8_VERSION = 0x0600
const BIFF5_VERSION = 0x0500

/** MS-XLS 携带可物化单元格的记录类型（不含仅样式占位的 BLANK/MULBLANK）。 */
const BIFF_SINGLE_CELL_RECORDS: ReadonlySet<number> = new Set([
  0x0002, // BIFF2INT
  0x0003, // BIFF2NUM
  0x0004, // BIFF2STR
  0x0005, // BIFF2BOOLERR
  0x0006, // BIFF2FORMULA
  0x00d6, // RString
  0x00fd, // LabelSst
  0x0203, // Number
  0x0204, // Label
  0x0205, // BoolErr
  0x0206, // BIFF3/4 Formula
  0x027e, // RK
  0x0406, // Formula
])

/**
 * M2-1 只锁定 D1/X2 已实测的 codepage `936`；`437` / `950` / `1200` / `1252` /
 * `65001` 等既不支持也不猜译，未来需要真实样本逐 codepage 实证后再扩展白名单。
 */
const SUPPORTED_BIFF5_CODEPAGES: ReadonlySet<number> = new Set([936])

type BiffPreflightResult =
  | {
    readonly ok: true
    readonly sheetRows?: number
    readonly rowTruncated: boolean
  }
  | {
    readonly ok: false
    readonly reason: 'encrypted' | 'legacy-xls-biff5-unsupported' | 'legacy-xls-unsupported'
  }

const BIFF_VALID: BiffPreflightResult = { ok: true, rowTruncated: false }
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
 * Bounded BIFF record walk over the `Workbook` / `Book` stream. Every record
 * header and payload is bounds-checked before it is read; any out-of-bounds
 * shape returns `legacy-xls-unsupported` instead of reaching `XLSX.read`.
 *
 * The record count is capped by `maxRecords` and exceeding it returns the same
 * explicit fail-closed result (the spike's `malformed: true`), never a silent
 * scan stop that would let the damaged workbook through to SheetJS.
 */
function preflightBiffStream(
  stream: Buffer,
  maxRecords = MAX_BIFF_RECORDS,
  maxMaterializedCells = MAX_XLS_MATERIALIZED_CELLS,
): BiffPreflightResult {
  const length = stream.byteLength
  let offset = 0
  let records = 0
  let biffVersion = 0
  let biff5Codepage: number | undefined
  let globalsEnded = false
  let substreamDepth = 0
  let inSst = false
  let sstUnique = 0
  let sstPayloadBytes = 0
  let cellsPerRow: Uint32Array | undefined
  let totalCells = 0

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

    if (recId === BIFF_SST && recLen >= 8) {
      inSst = true
      sstUnique = stream.readUInt32LE(offset + 8)
      sstPayloadBytes = recLen - 8
      if (Math.min(sstUnique, Math.floor(sstPayloadBytes / 3)) > MAX_XLS_SST_STRINGS) {
        return BIFF_MALFORMED
      }
    } else if (inSst && recId === BIFF_CONTINUE) {
      sstPayloadBytes += recLen
      if (Math.min(sstUnique, Math.floor(sstPayloadBytes / 3)) > MAX_XLS_SST_STRINGS) {
        return BIFF_MALFORMED
      }
    } else {
      inSst = false
    }

    if (recId === BIFF_BOF || recId === BIFF_BOF_BIFF4 || recId === BIFF_BOF_BIFF3 || recId === BIFF_BOF_BIFF2) {
      substreamDepth += 1
    } else if (recId === BIFF_EOF) {
      if (substreamDepth > 0) substreamDepth -= 1
      if (!globalsEnded && substreamDepth === 0) {
        globalsEnded = true
        if (
          biffVersion === BIFF5_VERSION
          && (biff5Codepage === undefined || !SUPPORTED_BIFF5_CODEPAGES.has(biff5Codepage))
        ) {
          return BIFF5_CODEPAGE_UNSUPPORTED
        }
      }
    } else if (
      !globalsEnded
      && recId === BIFF_CODEPAGE
      && biffVersion === BIFF5_VERSION
      && recLen >= 2
      && biff5Codepage === undefined
    ) {
      biff5Codepage = stream.readUInt16LE(offset + 4)
    } else if (substreamDepth <= 1) {
      let cellAdd = 0
      if (recId === BIFF_MULRK) {
        cellAdd = recLen >= 12 ? Math.floor((recLen - 6) / 6) : 0
      } else if (BIFF_SINGLE_CELL_RECORDS.has(recId) && recLen >= 2) {
        cellAdd = 1
      }
      if (cellAdd > 0) {
        const row = stream.readUInt16LE(offset + 4)
        cellsPerRow ??= new Uint32Array(MAX_BIFF_ROWS)
        cellsPerRow[row] = (cellsPerRow[row] ?? 0) + cellAdd
        totalCells += cellAdd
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
  if (totalCells <= maxMaterializedCells || cellsPerRow === undefined) {
    return BIFF_VALID
  }
  let accumulated = 0
  let limitRow = 0
  for (let row = 0; row < MAX_BIFF_ROWS; row += 1) {
    const rowCells = cellsPerRow[row] ?? 0
    if (accumulated + rowCells > maxMaterializedCells) break
    accumulated += rowCells
    limitRow = row + 1
  }
  if (accumulated === 0) return BIFF_MALFORMED
  return { ok: true, sheetRows: limitRow, rowTruncated: true }
}

function parseArrayIndex(key: string): number {
  const index = Number(key)
  if (!Number.isInteger(index) || index < 0 || String(index) !== key) return -1
  return index
}

/** Joins one dense row's non-empty cells by `\t` without padding sparse column gaps (matches `ooxml.ts`). */
function readDenseRowLine(row: readonly (CellObject | undefined)[]): string | undefined {
  let line = ''
  let hasCell = false
  for (const colKey of Object.keys(row)) {
    const column = parseArrayIndex(colKey)
    if (column < 0) continue
    const value: unknown = row[column]?.v
    if (value === undefined || value === null || value === '') continue
    line += (hasCell ? '\t' : '') + String(value)
    hasCell = true
  }
  return hasCell ? line : undefined
}

interface WorkbookTextResult {
  readonly sections: ExtractedSection[]
  readonly truncated: boolean
}

/**
 * Streaming walk over `dense` worksheet rows (`worksheet['!data']`, never
 * `sheet_to_json` and never the `!ref` rectangle). Non-empty rows are grouped
 * into `XLSX_SECTION_ROWS` sections. `headerRow` is the sheet's first
 * non-empty row bounded to remaining budget, and locators use that row's real
 * 1-based number. UTF-8 bytes are tracked row by row without building an
 * intermediate `SparseCell[]` array; once `maxDocTextBytes` would be exceeded
 * the current section is closed with `truncateToUtf8Bytes` and every further
 * row / sheet read stops.
 *
 * Truncation is a normal return value: no exception is used, so the SheetJS
 * fallback `catch` can never rewrite it.
 */
function readWorkbookText(
  workbook: WorkBook,
  maxDocTextBytes: number,
): WorkbookTextResult {
  const budget = Number.isFinite(maxDocTextBytes) ? Math.max(0, Math.floor(maxDocTextBytes)) : 0
  const sections: ExtractedSection[] = []
  let usedBytes = 0

  for (const sheetName of workbook.SheetNames) {
    const worksheet: WorkSheet | undefined = workbook.Sheets[sheetName]
    if (worksheet === undefined) continue
    const denseRows = worksheet['!data']
    if (!Array.isArray(denseRows)) continue

    let lines: string[] = []
    let sectionBytes = 0
    let rowStart = 1
    let rowEnd = 0
    let headerRow: string | undefined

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
        ...(headerRow === undefined || headerRow === '' ? {} : { headerRow }),
      })
    }

    for (const rowKey of Object.keys(denseRows)) {
      const row = parseArrayIndex(rowKey)
      if (row < 0) continue
      const rowCells = denseRows[row]
      if (!Array.isArray(rowCells)) continue
      const line = readDenseRowLine(rowCells)
      if (line === undefined) continue

      if (headerRow === undefined) {
        headerRow = truncateToUtf8Bytes(line, Math.max(0, budget - usedBytes))
      }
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
            ...(headerRow === undefined || headerRow === '' ? {} : { headerRow }),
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

  const container = readCfbContainer(input.buffer)
  if (container === undefined) return skippedXlsDocument(input.extractConfigHash, 'corrupt-ole2')

  // Encrypted OOXML-in-OLE2 containers expose no Workbook/Book stream; the
  // encryption markers must win over the container-mismatch classification.
  if (isCfbStream(container, ['EncryptionInfo', 'EncryptedPackage'])) {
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
  // cell traversal): any unknown load/parse/read error degrades to
  // `legacy-xls-unsupported` instead of `extract-failed`.
  // The `CFB.read` classification above stays separate.
  try {
    const xlsx = loadXlsx()
    const workbook = xlsx.read(input.buffer, {
      type: 'buffer',
      dense: true,
      cellFormula: false,
      cellHTML: false,
      cellStyles: false,
      cellNF: false,
      cellText: false,
      WTF: false,
      ...(biff.sheetRows === undefined ? {} : { sheetRows: biff.sheetRows }),
    })
    const text = readWorkbookText(workbook, input.maxDocTextBytes)
    const truncated = text.truncated || biff.rowTruncated
    return {
      format: 'xls',
      extractMode: 'text',
      extractConfigHash: input.extractConfigHash,
      status: truncated ? 'partial' : 'indexed',
      ...(truncated ? { statusReason: 'text-truncated' } : {}),
      sections: text.sections,
    }
  } catch {
    return skippedXlsDocument(input.extractConfigHash, 'legacy-xls-unsupported')
  }
}
