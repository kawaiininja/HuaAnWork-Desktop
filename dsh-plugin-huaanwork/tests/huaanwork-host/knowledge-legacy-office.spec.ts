import { createRequire } from 'node:module'
import { describe, expect, it, vi } from 'vitest'
import { generateLegacyOfficeFixture } from '../fixtures/knowledge/legacy-office/generators.ts'
import {
  LEGACY_OFFICE_STATUS_REASONS,
  findCfbEntry,
  inBounds,
  preflightOle2Container,
} from '../../src/huaanwork-host/knowledge/extractors/ole2-preflight.ts'
import { extractLegacyDocDocument } from '../../src/huaanwork-host/knowledge/extractors/legacy-doc.ts'
import { extractLegacyXlsDocument } from '../../src/huaanwork-host/knowledge/extractors/legacy-xls.ts'

const CFB_MAGIC = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])
const FREE_SECTOR = 0xffff_ffff
const END_OF_CHAIN = 0xffff_fffe
const FAT_SECTOR = 0xffff_fffd
const MINI_SECTOR_SIZE = 64
const MINI_FAT_OFFSET = 2 * 512
const MAX_FAT_ENTRIES = 500_000
const V3_MAX_FAT_SECTORS = 3_906

interface TestDirectoryEntry {
  readonly name: string
  readonly type: number
  readonly start: number
  readonly size: number
  readonly child?: number
  readonly left?: number
  readonly right?: number
}

/** Copies a generator fixture so inline mutations never touch the locked generator module. */
function fixture(id: string): Buffer {
  return Buffer.from(generateLegacyOfficeFixture(id))
}

function writeDirectoryEntry(target: Buffer, offset: number, entry: TestDirectoryEntry): void {
  const name = Buffer.from(`${entry.name}\0`, 'utf16le')
  name.copy(target, offset)
  target.writeUInt16LE(name.length, offset + 64)
  target.writeUInt8(entry.type, offset + 66)
  target.writeUInt8(1, offset + 67)
  target.writeUInt32LE(entry.left ?? FREE_SECTOR, offset + 68)
  target.writeUInt32LE(entry.right ?? FREE_SECTOR, offset + 72)
  target.writeUInt32LE(entry.child ?? FREE_SECTOR, offset + 76)
  target.writeUInt32LE(entry.start, offset + 116)
  target.writeUInt32LE(entry.size, offset + 120)
  target.writeUInt32LE(0, offset + 124)
}

/** Locates a named 128-byte directory entry by its unique UTF-16LE name. */
function findDirectoryEntryOffset(buffer: Buffer, name: string): number {
  const needle = Buffer.from(`${name}\0`, 'utf16le')
  const offset = buffer.indexOf(needle)
  if (offset < 0 || offset % 128 !== 0) throw new Error(`directory entry ${name} was not found`)
  if (buffer.indexOf(needle, offset + 1) >= 0) throw new Error(`directory entry ${name} is not unique`)
  if (buffer.readUInt16LE(offset + 64) !== needle.length) {
    throw new Error(`directory entry ${name} has an unexpected name length`)
  }
  return offset
}

function countHeaderDifatEntries(buffer: Buffer): number {
  let count = 0
  for (let index = 0; index < 109; index += 1) {
    if (buffer.readUInt32LE(76 + index * 4) !== FREE_SECTOR) count += 1
  }
  return count
}

/**
 * Minimal OLE2 v4 container per MS-CFB §2.2: 4096-byte header sector, FAT sector 0,
 * directory sector 1 and one regular 4096-byte data stream in sector 2.
 */
function buildMinimalV4Container(): Buffer {
  const sectorSize = 4096
  const buffer = Buffer.alloc(sectorSize * 4)
  CFB_MAGIC.copy(buffer, 0)
  buffer.writeUInt16LE(0x003e, 24)
  buffer.writeUInt16LE(4, 26)
  buffer.writeUInt16LE(0xfffe, 28)
  buffer.writeUInt16LE(12, 30)
  buffer.writeUInt16LE(6, 32)
  buffer.writeUInt32LE(1, 44)
  buffer.writeUInt32LE(1, 48)
  buffer.writeUInt32LE(4096, 56)
  buffer.writeUInt32LE(END_OF_CHAIN, 60)
  buffer.writeUInt32LE(0, 64)
  buffer.writeUInt32LE(END_OF_CHAIN, 68)
  buffer.writeUInt32LE(0, 72)
  buffer.fill(0xff, 76, 512)
  buffer.writeUInt32LE(0, 76)

  const fatOffset = sectorSize
  buffer.fill(0xff, fatOffset, fatOffset + sectorSize)
  buffer.writeUInt32LE(FAT_SECTOR, fatOffset)
  buffer.writeUInt32LE(END_OF_CHAIN, fatOffset + 4)
  buffer.writeUInt32LE(END_OF_CHAIN, fatOffset + 8)

  const directoryOffset = sectorSize * 2
  writeDirectoryEntry(buffer, directoryOffset, { name: 'Root Entry', type: 5, start: END_OF_CHAIN, size: 0, child: 1 })
  writeDirectoryEntry(buffer, directoryOffset + 128, { name: 'Data', type: 2, start: 2, size: 4096 })
  buffer.write('V4_MINIMAL', sectorSize * 3, 'latin1')
  return buffer
}

/**
 * Minimal OLE2 v3 container with one 128-byte stream stored in a two mini-sector
 * MiniStream: sector 0 = MiniStream, sector 1 = miniFAT, sector 2 = directory, sector 3 = FAT.
 */
function buildMiniStreamContainer(): Buffer {
  const sectorSize = 512
  const buffer = Buffer.alloc(sectorSize * 5)
  CFB_MAGIC.copy(buffer, 0)
  buffer.writeUInt16LE(0x003e, 24)
  buffer.writeUInt16LE(3, 26)
  buffer.writeUInt16LE(0xfffe, 28)
  buffer.writeUInt16LE(9, 30)
  buffer.writeUInt16LE(6, 32)
  buffer.writeUInt32LE(1, 44)
  buffer.writeUInt32LE(2, 48)
  buffer.writeUInt32LE(4096, 56)
  buffer.writeUInt32LE(1, 60)
  buffer.writeUInt32LE(1, 64)
  buffer.writeUInt32LE(END_OF_CHAIN, 68)
  buffer.writeUInt32LE(0, 72)
  buffer.fill(0xff, 76, 512)
  buffer.writeUInt32LE(3, 76)

  buffer.write('SMALL_STREAM_CONTENT', sectorSize, 'latin1')

  buffer.fill(0xff, MINI_FAT_OFFSET, MINI_FAT_OFFSET + sectorSize)
  buffer.writeUInt32LE(1, MINI_FAT_OFFSET)
  buffer.writeUInt32LE(END_OF_CHAIN, MINI_FAT_OFFSET + 4)

  const directoryOffset = 3 * sectorSize
  writeDirectoryEntry(buffer, directoryOffset, { name: 'Root Entry', type: 5, start: 0, size: 128, child: 1 })
  writeDirectoryEntry(buffer, directoryOffset + 128, { name: 'Small', type: 2, start: 0, size: 128 })

  const fatOffset = 4 * sectorSize
  buffer.fill(0xff, fatOffset, fatOffset + sectorSize)
  buffer.writeUInt32LE(END_OF_CHAIN, fatOffset)
  buffer.writeUInt32LE(END_OF_CHAIN, fatOffset + 4)
  buffer.writeUInt32LE(END_OF_CHAIN, fatOffset + 8)
  buffer.writeUInt32LE(FAT_SECTOR, fatOffset + 12)
  return buffer
}

const corruptResult = { ok: false, reason: 'corrupt-ole2' } as const

describe('legacy Office status reasons', () => {
  it('locks the 13 legacy Office status reasons in plan order', () => {
    expect(LEGACY_OFFICE_STATUS_REASONS).toEqual([
      'legacy-doc-file-coordinates',
      'legacy-doc-headers-footers-unsupported',
      'legacy-doc-fastsave-unsupported',
      'legacy-doc-version-unsupported',
      'legacy-doc-unsupported',
      'legacy-xls-biff5-unsupported',
      'legacy-xls-unsupported',
      'legacy-ppt-incremental-unsupported',
      'legacy-ppt-unsupported',
      'legacy-office-container-mismatch',
      'encrypted',
      'corrupt-ole2',
      'text-truncated',
    ])
    expect(new Set(LEGACY_OFFICE_STATUS_REASONS).size).toBe(13)
  })
})

describe('legacy Office OLE2 container preflight', () => {
  // Generator ids below are lowercase-hyphenated; manifest ids are the uppercase-prefixed
  // samples (M1-rtf-as-*, M1-html-as-*, M1-ooxml-as-*, D4-truncated-ole2-doc, P3-corrupt-ole2-ppt, R1-*).
  it.each(['m1-rtf', 'm1-html', 'm1-ooxml'])(
    'classifies disguised container %s as legacy-office-container-mismatch',
    id => {
      expect(preflightOle2Container(generateLegacyOfficeFixture(id))).toEqual({
        ok: false,
        reason: 'legacy-office-container-mismatch',
      })
    },
  )

  it.each([
    'd4-truncated-ole2-doc',
    'p3-corrupt-ole2-ppt',
    'r1-doc-sector-loop',
    'r1-doc-sector-overlap',
    'r1-xls-sector-loop',
    'r1-xls-sector-overlap',
    'r1-ppt-sector-loop',
    'r1-ppt-sector-overlap',
  ])('rejects corrupt OLE2 container %s', id => {
    expect(preflightOle2Container(generateLegacyOfficeFixture(id))).toEqual(corruptResult)
  })

  it.each(['d1-standard', 'x1-biff8', 'p1-current-slides'])('accepts valid OLE2 container %s', id => {
    expect(preflightOle2Container(generateLegacyOfficeFixture(id))).toEqual({ ok: true })
  })

  it('rejects an unsupported sectorShift', () => {
    const buffer = fixture('d1-standard')
    buffer.writeUInt16LE(10, 30)
    expect(preflightOle2Container(buffer)).toEqual(corruptResult)
  })

  it('rejects an invalid mini sector shift', () => {
    const buffer = fixture('d1-standard')
    buffer.writeUInt16LE(5, 32)
    expect(preflightOle2Container(buffer)).toEqual(corruptResult)
  })

  it('rejects a stream whose declared size exceeds its FAT chain', () => {
    const buffer = fixture('d1-standard')
    const wordDocument = findDirectoryEntryOffset(buffer, 'WordDocument')
    expect(buffer.readUInt32LE(wordDocument + 120)).toBe(4096)
    buffer.writeUInt32LE(0x0010_0000, wordDocument + 120)
    expect(preflightOle2Container(buffer)).toEqual(corruptResult)
  })

  it('accepts a minimal OLE2 v4 container with 4096-byte sectors', () => {
    expect(preflightOle2Container(buildMinimalV4Container())).toEqual({ ok: true })
  })

  it('rejects a FAT sector count that does not exactly match the DIFAT', () => {
    const buffer = fixture('d1-standard')
    const declared = buffer.readUInt32LE(44)
    expect(declared).toBe(countHeaderDifatEntries(buffer))
    buffer.writeUInt32LE(declared + 1, 44)
    expect(preflightOle2Container(buffer)).toEqual(corruptResult)
  })

  it('rejects a directory sector exactly one past the last legal sector', () => {
    const buffer = fixture('d1-standard')
    const sectorSize = 1 << buffer.readUInt16LE(30)
    const maxSectors = Math.floor((buffer.byteLength - sectorSize) / sectorSize)
    buffer.writeUInt32LE(maxSectors, 48)
    expect(preflightOle2Container(buffer)).toEqual(corruptResult)
  })

  it('rejects FAT sectors beyond the explicit 500k-entry hard cap', () => {
    const sectorSize = 512
    const buffer = Buffer.alloc(3_000_000)
    CFB_MAGIC.copy(buffer, 0)
    buffer.writeUInt16LE(0xfffe, 28)
    buffer.writeUInt16LE(9, 30)
    buffer.writeUInt16LE(6, 32)
    buffer.writeUInt32LE(0, 48)
    buffer.writeUInt32LE(END_OF_CHAIN, 68)
    buffer.writeUInt32LE(0, 72)
    const maxSectors = Math.floor((buffer.byteLength - sectorSize) / sectorSize)
    const maxFatSectors = Math.floor(MAX_FAT_ENTRIES / (sectorSize / 4))
    expect(maxFatSectors).toBe(V3_MAX_FAT_SECTORS)
    expect(maxSectors).toBeGreaterThan(maxFatSectors + 1)
    buffer.writeUInt32LE(maxFatSectors + 1, 44)
    expect(preflightOle2Container(buffer)).toEqual(corruptResult)
  })

  it('rejects a firstDifatSector chain that ends before the declared DIFAT count', () => {
    const buffer = fixture('d1-standard')
    buffer.writeUInt32LE(1, 72)
    buffer.writeUInt32LE(END_OF_CHAIN, 68)
    expect(preflightOle2Container(buffer)).toEqual(corruptResult)
  })

  it('accepts a small stream stored in the miniFAT MiniStream', () => {
    expect(preflightOle2Container(buildMiniStreamContainer())).toEqual({ ok: true })
  })

  it('rejects a miniFAT chain that loops onto itself', () => {
    const buffer = buildMiniStreamContainer()
    buffer.writeUInt32LE(0, MINI_FAT_OFFSET)
    expect(preflightOle2Container(buffer)).toEqual(corruptResult)
  })

  it('rejects a MiniStream chain shorter than the declared root size', () => {
    const buffer = buildMiniStreamContainer()
    const root = findDirectoryEntryOffset(buffer, 'Root Entry')
    buffer.writeUInt32LE(1024, root + 120)
    expect(preflightOle2Container(buffer)).toEqual(corruptResult)
  })

  it('rejects a mini sector chain shorter than the declared stream size', () => {
    const buffer = buildMiniStreamContainer()
    const small = findDirectoryEntryOffset(buffer, 'Small')
    buffer.writeUInt32LE(192, small + 120)
    expect(preflightOle2Container(buffer)).toEqual(corruptResult)
  })

  it('rejects a miniFAT chain shorter than its declared sector count', () => {
    const buffer = buildMiniStreamContainer()
    buffer.writeUInt32LE(2, 64)
    expect(preflightOle2Container(buffer)).toEqual(corruptResult)
  })

  it('rejects a mini sector chain that leaves the MiniStream extent', () => {
    const buffer = buildMiniStreamContainer()
    const root = findDirectoryEntryOffset(buffer, 'Root Entry')
    buffer.writeUInt32LE(MINI_SECTOR_SIZE, root + 120)
    expect(preflightOle2Container(buffer)).toEqual(corruptResult)
  })
})

describe('legacy Office CFB entry lookup', () => {
  const CFB = createRequire(import.meta.url)('cfb') as typeof import('cfb')

  it('matches stream names case-insensitively after stripping the Root Entry prefix', () => {
    const container = CFB.read(fixture('d1-standard'), { type: 'buffer' })
    expect(findCfbEntry(container, ['WORDDOCUMENT'])?.name).toBe('WordDocument')
    expect(findCfbEntry(container, ['absent', '1table'])?.name).toBe('1Table')
    expect(findCfbEntry(container, ['absent'])).toBeUndefined()
  })

  it('returns undefined instead of throwing when FullPaths and FileIndex disagree', () => {
    const container = CFB.read(fixture('d1-standard'), { type: 'buffer' })
    const truncated = { FullPaths: container.FullPaths, FileIndex: container.FileIndex.slice(0, 1) }
    expect(findCfbEntry(truncated, ['WordDocument'])).toBeUndefined()
  })
})

describe('OLE2 bounds helper', () => {
  it('bounds offsets and sizes without overflowing', () => {
    expect(inBounds(10, 0, 10)).toBe(true)
    expect(inBounds(10, 10, 0)).toBe(true)
    expect(inBounds(10, 0, 11)).toBe(false)
    expect(inBounds(10, 11, 0)).toBe(false)
    expect(inBounds(10, -1, 0)).toBe(false)
    expect(inBounds(10, 0, -1)).toBe(false)
    expect(inBounds(10, 0.5, 0)).toBe(false)
    expect(inBounds(10, 0, Number.MAX_SAFE_INTEGER + 1)).toBe(false)
    expect(inBounds(Number.MAX_SAFE_INTEGER, 1, Number.MAX_SAFE_INTEGER)).toBe(false)
  })
})

/* -------------------------------------------------------------------------- */
/* Legacy .doc (MS-DOC Clx/Pcd, plan M2-1 Task 3)                             */
/* -------------------------------------------------------------------------- */

const DOC_MAX_TEXT_BYTES = 1_000_000

/** MS-DOC 8-bit compressed-piece mapping for `0x80..0x9F` (MS-DOC §2.4.1). */
const DOC_8BIT_EXPECTED = [
  0x20ac, 0x0081, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021,
  0x02c6, 0x2030, 0x0160, 0x2039, 0x0152, 0x008d, 0x017d, 0x008f,
  0x0090, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014,
  0x02dc, 0x2122, 0x0161, 0x203a, 0x0153, 0x009d, 0x017e, 0x0178,
] as const

function extractDoc(buffer: Buffer, maxDocTextBytes = DOC_MAX_TEXT_BYTES) {
  return extractLegacyDocDocument({ buffer, extractConfigHash: 'legacy-doc-spec', maxDocTextBytes })
}

function mergedSectionText(doc: ReturnType<typeof extractLegacyDocDocument>): string {
  return doc.sections.map(section => section.text).join('\n')
}

/** Sector-aligned data offset of a regular (>= 4096-byte) generator stream. */
function cfbStreamDataOffset(buffer: Buffer, name: string): number {
  const entry = findDirectoryEntryOffset(buffer, name)
  const sectorSize = 1 << buffer.readUInt16LE(30)
  return (buffer.readUInt32LE(entry + 116) + 1) * sectorSize
}

/** Renames one CFB directory entry to synthesize missing/encrypted stream sets. */
function renameCfbStream(buffer: Buffer, from: string, to: string): void {
  const offset = findDirectoryEntryOffset(buffer, from)
  const name = Buffer.from(`${to}\0`, 'utf16le')
  if (name.length > 64) throw new Error(`CFB stream name too long: ${to}`)
  buffer.fill(0, offset, offset + 64)
  name.copy(buffer, offset)
  buffer.writeUInt16LE(name.length, offset + 64)
}

/**
 * D1 copy whose single piece table points at `data` placed at WordDocument + 2048.
 * `compressed` writes raw 8-bit MS-DOC bytes; otherwise `data` must be UTF-16LE.
 */
function buildSinglePieceDoc(data: Buffer, compressed: boolean): Buffer {
  if (!compressed && data.length % 2 !== 0) throw new Error('UTF-16LE piece byte length must be even')
  if (data.length > 2048) throw new Error('probe piece exceeds the fixture WordDocument stream')
  const buffer = fixture('d1-standard')
  const wordOffset = cfbStreamDataOffset(buffer, 'WordDocument')
  const tableOffset = cfbStreamDataOffset(buffer, '1Table')
  data.copy(buffer, wordOffset + 2048)
  const cpLength = compressed ? data.length : data.length / 2
  buffer.writeUInt32LE(cpLength, wordOffset + 0x004c) // ccpText
  buffer.writeUInt32LE(0, wordOffset + 0x0050) // ccpFtn
  buffer.writeUInt32LE(0, wordOffset + 0x0054) // ccpHdd
  buffer.writeUInt32LE(0, wordOffset + 0x0064) // ccpTxbx
  buffer.writeUInt32LE(0, wordOffset + 0x0068) // ccpHdrTxbx
  buffer.writeUInt32LE(0, wordOffset + 0x00f2) // fcPlcfHdd
  buffer.writeUInt32LE(0, wordOffset + 0x00f6) // lcbPlcfHdd
  const fc = compressed ? ((2048 * 2) | 0x4000_0000) >>> 0 : 2048
  buffer.writeUInt8(0x02, tableOffset) // Pcdt
  buffer.writeUInt32LE(16, tableOffset + 1) // lcbPcdt = 4 + 12 * 1 piece
  buffer.writeUInt32LE(0, tableOffset + 5) // cpStart
  buffer.writeUInt32LE(cpLength, tableOffset + 9) // cpEnd
  buffer.writeUInt32LE(0, tableOffset + 13) // PCD bitfield
  buffer.writeUInt32LE(fc, tableOffset + 15) // PCD fc
  buffer.writeUInt16LE(0, tableOffset + 19) // PCD prm
  buffer.writeUInt32LE(21, wordOffset + 0x01a6) // lcbClx = 5 + 16
  return buffer
}

interface MiniStreamSpec {
  readonly name: string
  readonly data: Buffer
}

/**
 * OLE2 v3 container keeping one or two streams in a MiniStream:
 * sector 0 = MiniStream, 1 = miniFAT, 2 = directory, 3 = FAT.
 * Directory entries 1..n are right-siblings hanging off the root child.
 */
function buildMiniStreamContainerWith(streams: readonly MiniStreamSpec[]): Buffer {
  if (streams.length === 0 || streams.length > 2) throw new Error('mini container supports one or two streams')
  const sectorSize = 512
  const buffer = Buffer.alloc(sectorSize * 5)
  CFB_MAGIC.copy(buffer, 0)
  buffer.writeUInt16LE(0x003e, 24)
  buffer.writeUInt16LE(3, 26)
  buffer.writeUInt16LE(0xfffe, 28)
  buffer.writeUInt16LE(9, 30)
  buffer.writeUInt16LE(6, 32)
  buffer.writeUInt32LE(1, 44)
  buffer.writeUInt32LE(2, 48)
  buffer.writeUInt32LE(4096, 56)
  buffer.writeUInt32LE(1, 60)
  buffer.writeUInt32LE(1, 64)
  buffer.writeUInt32LE(END_OF_CHAIN, 68)
  buffer.writeUInt32LE(0, 72)
  buffer.fill(0xff, 76, 512)
  buffer.writeUInt32LE(3, 76)

  const starts: number[] = []
  const miniFat: number[] = []
  let miniSectors = 0
  for (const stream of streams) {
    starts.push(miniSectors)
    const sectors = Math.ceil(stream.data.length / MINI_SECTOR_SIZE)
    for (let index = 0; index < sectors; index += 1) {
      miniFat[miniSectors + index] = index === sectors - 1 ? END_OF_CHAIN : miniSectors + index + 1
    }
    miniSectors += sectors
  }
  const miniStream = Buffer.alloc(miniSectors * MINI_SECTOR_SIZE)
  streams.forEach((stream, index) => stream.data.copy(miniStream, starts[index]! * MINI_SECTOR_SIZE))
  miniStream.copy(buffer, sectorSize)

  buffer.fill(0xff, MINI_FAT_OFFSET, MINI_FAT_OFFSET + sectorSize)
  miniFat.forEach((value, index) => buffer.writeUInt32LE(value, MINI_FAT_OFFSET + index * 4))

  const directoryOffset = 3 * sectorSize
  writeDirectoryEntry(buffer, directoryOffset, {
    name: 'Root Entry',
    type: 5,
    start: 0,
    size: miniSectors * MINI_SECTOR_SIZE,
    child: 1,
  })
  streams.forEach((stream, index) => {
    writeDirectoryEntry(buffer, directoryOffset + (index + 1) * 128, {
      name: stream.name,
      type: 2,
      start: starts[index]!,
      size: stream.data.length,
      ...(index + 1 < streams.length ? { right: index + 2 } : {}),
    })
  })

  const fatOffset = 4 * sectorSize
  buffer.fill(0xff, fatOffset, fatOffset + sectorSize)
  buffer.writeUInt32LE(END_OF_CHAIN, fatOffset)
  buffer.writeUInt32LE(END_OF_CHAIN, fatOffset + 4)
  buffer.writeUInt32LE(END_OF_CHAIN, fatOffset + 8)
  buffer.writeUInt32LE(FAT_SECTOR, fatOffset + 12)
  return buffer
}

describe('legacy .doc extractor', () => {
  it('D1: extracts UTF-16LE and 8-bit body pieces with file coordinates', () => {
    const doc = extractDoc(fixture('d1-standard'))
    expect(doc.format).toBe('doc')
    expect(doc.extractMode).toBe('text')
    expect(doc.extractConfigHash).toBe('legacy-doc-spec')
    expect(doc.status).toBe('indexed')
    expect(doc.statusReason).toBe('legacy-doc-file-coordinates')
    expect(doc.sections.length).toBeGreaterThan(0)
    for (const section of doc.sections) {
      expect(section.locator).toEqual({ kind: 'file' })
      expect(Object.hasOwn(section, 'headerRow')).toBe(false)
    }
    const text = mergedSectionText(doc)
    expect(text).toContain('D1_当前正文_UTF16LE')
    expect(text).toContain('D1_当前正文_8BIT')
    expect(text).not.toContain('\uFFFD')
  })

  const compressedProbeCases: ReadonlyArray<readonly [readonly number[], string]> = [
    [[0x80], '\u20ac'],
    [[0x81], '\u0081'],
    [[0x92, 0x31, 0x5f], '\u20191_'],
    [[0x9f], '\u0178'],
  ]
  for (const [bytes, expected] of compressedProbeCases) {
    it(`decodes compressed bytes ${bytes.map(byte => `0x${byte.toString(16)}`).join(' ')} via the MS-DOC mapping, never GBK`, () => {
      const doc = extractDoc(buildSinglePieceDoc(Buffer.from(bytes), true))
      expect(doc.status).toBe('indexed')
      expect(mergedSectionText(doc)).toBe(expected)
    })
  }

  it('maps the complete 0x80..0x9F table end-to-end', () => {
    expect(DOC_8BIT_EXPECTED).toHaveLength(32)
    expect(DOC_8BIT_EXPECTED[0]).toBe(0x20ac)
    expect(DOC_8BIT_EXPECTED[1]).toBe(0x0081)
    expect(DOC_8BIT_EXPECTED[0x92 - 0x80]).toBe(0x2019)
    expect(DOC_8BIT_EXPECTED[0x9f - 0x80]).toBe(0x0178)
    const bytes = Buffer.from(Array.from({ length: 32 }, (_, index) => 0x80 + index))
    const doc = extractDoc(buildSinglePieceDoc(bytes, true))
    expect(doc.status).toBe('indexed')
    expect(mergedSectionText(doc)).toBe(String.fromCharCode(...DOC_8BIT_EXPECTED))
  })

  it('D2: extracts body, Word table cells, header and footer stories', () => {
    const doc = extractDoc(fixture('d2-body-table-headers'))
    expect(doc.status).toBe('indexed')
    expect(doc.statusReason).toBe('legacy-doc-file-coordinates')
    const text = mergedSectionText(doc)
    for (const required of ['D2_正文', 'D2_表格表头', 'D2_表格单元格甲', 'D2_表格单元格乙', 'D2_页眉', 'D2_页脚']) {
      expect(text).toContain(required)
    }
    for (const section of doc.sections) expect(section.locator).toEqual({ kind: 'file' })
  })

  it('degrades to headers-footers-unsupported when ccpHdd > 0 but PlcfHdd is missing', () => {
    const buffer = fixture('d2-body-table-headers')
    const wordOffset = cfbStreamDataOffset(buffer, 'WordDocument')
    buffer.writeUInt32LE(0, wordOffset + 0x00f6) // lcbPlcfHdd
    const doc = extractDoc(buffer)
    expect(doc.status).toBe('partial')
    expect(doc.statusReason).toBe('legacy-doc-headers-footers-unsupported')
    const text = mergedSectionText(doc)
    expect(text).toContain('D2_正文')
    expect(text).toContain('D2_表格单元格甲')
    expect(text).not.toContain('D2_页眉')
  })

  it('degrades to headers-footers-unsupported when textbox stories exist', () => {
    const buffer = fixture('d2-body-table-headers')
    const wordOffset = cfbStreamDataOffset(buffer, 'WordDocument')
    buffer.writeUInt32LE(1, wordOffset + 0x0064) // ccpTxbx
    const doc = extractDoc(buffer)
    expect(doc.status).toBe('partial')
    expect(doc.statusReason).toBe('legacy-doc-headers-footers-unsupported')
    const text = mergedSectionText(doc)
    expect(text).toContain('D2_正文')
    expect(text).toContain('D2_页眉')
  })

  it('keeps the body and other stories when one PlcfHdd story ends past the decoded text', () => {
    const buffer = fixture('d2-body-table-headers')
    const wordOffset = cfbStreamDataOffset(buffer, 'WordDocument')
    const tableOffset = cfbStreamDataOffset(buffer, '1Table')
    const fcPlcfHdd = buffer.readUInt32LE(wordOffset + 0x00f2)
    const lcbPlcfHdd = buffer.readUInt32LE(wordOffset + 0x00f6)
    expect(lcbPlcfHdd).toBe(56)
    buffer.writeUInt32LE(0x1000, tableOffset + fcPlcfHdd + (lcbPlcfHdd / 4 - 1) * 4)
    const doc = extractDoc(buffer)
    expect(doc.status).toBe('partial')
    expect(doc.statusReason).toBe('legacy-doc-headers-footers-unsupported')
    const text = mergedSectionText(doc)
    expect(text).toContain('D2_正文')
    expect(text).toContain('D2_页眉')
    expect(text).toContain('D2_页脚')
  })

  it('skips when ccpText exceeds the decoded piece text instead of short-reading', () => {
    const buffer = fixture('d1-standard')
    const wordOffset = cfbStreamDataOffset(buffer, 'WordDocument')
    buffer.writeUInt32LE(1_000, wordOffset + 0x004c) // ccpText
    const doc = extractDoc(buffer)
    expect(doc.status).toBe('skipped')
    expect(doc.statusReason).toBe('legacy-doc-unsupported')
    expect(doc.extractMode).toBe('none')
    expect(doc.sections).toEqual([])
  })

  it('rejects FastSave D3 fail-closed', () => {
    const doc = extractDoc(fixture('d3-fastsave'))
    expect(doc.status).toBe('skipped')
    expect(doc.statusReason).toBe('legacy-doc-fastsave-unsupported')
    expect(doc.sections).toEqual([])
  })

  it('checks FastSave before damaged fcClx/lcbClx bounds', () => {
    const buffer = fixture('d3-fastsave')
    const wordOffset = cfbStreamDataOffset(buffer, 'WordDocument')
    buffer.writeUInt32LE(0xffff_0000, wordOffset + 0x01a2) // fcClx
    buffer.writeUInt32LE(0x7fff_ffff, wordOffset + 0x01a6) // lcbClx
    const doc = extractDoc(buffer)
    expect(doc.status).toBe('skipped')
    expect(doc.statusReason).toBe('legacy-doc-fastsave-unsupported')
    expect(doc.sections).toEqual([])
  })

  it('checks FastSave before the 0x01AA variable FIB header', () => {
    const word = Buffer.alloc(128)
    word.writeUInt16LE(0xa5ec, 0)
    word.writeUInt16LE(0x00c1, 2)
    word.writeUInt16LE(0x0204, 10) // 1Table | FastSave
    const doc = extractDoc(buildMiniStreamContainerWith([{ name: 'WordDocument', data: word }]))
    expect(doc.status).toBe('skipped')
    expect(doc.statusReason).toBe('legacy-doc-fastsave-unsupported')
    expect(doc.sections).toEqual([])
  })

  it('returns corrupt-ole2 for a WordDocument shorter than the 32-byte FIB base header', () => {
    const word = Buffer.alloc(24)
    word.writeUInt16LE(0xa5ec, 0)
    word.writeUInt16LE(0x00c1, 2)
    word.writeUInt16LE(0x0200, 10)
    const doc = extractDoc(buildMiniStreamContainerWith([{ name: 'WordDocument', data: word }]))
    expect(doc.status).toBe('skipped')
    expect(doc.statusReason).toBe('corrupt-ole2')
    expect(doc.sections).toEqual([])
  })

  it('returns corrupt-ole2 for a zero-size WordDocument stream without throwing', () => {
    const doc = extractDoc(buildMiniStreamContainerWith([{ name: 'WordDocument', data: Buffer.alloc(0) }]))
    expect(doc.status).toBe('skipped')
    expect(doc.statusReason).toBe('corrupt-ole2')
    expect(doc.sections).toEqual([])
  })

  it.each([
    ['d4-encrypted-doc', 'encrypted'],
    ['r1-word-6-or-95', 'legacy-doc-version-unsupported'],
    ['r1-doc-oversized-record', 'legacy-doc-unsupported'],
  ] as const)('classifies fixture %s as skipped:%s', (id, reason) => {
    const doc = extractDoc(fixture(id))
    expect(doc.status).toBe('skipped')
    expect(doc.statusReason).toBe(reason)
    expect(doc.extractMode).toBe('none')
    expect(doc.sections).toEqual([])
  })

  for (const wIdent of [0xa5db, 0xa5dc] as const) {
    it(`rejects pre-97 wIdent 0x${wIdent.toString(16)} as version-unsupported below 0x01AA`, () => {
      const word = Buffer.alloc(128)
      word.writeUInt16LE(wIdent, 0)
      word.writeUInt16LE(0x0065, 2)
      word.writeUInt16LE(0, 10)
      const doc = extractDoc(buildMiniStreamContainerWith([{ name: 'WordDocument', data: word }]))
      expect(doc.status).toBe('skipped')
      expect(doc.statusReason).toBe('legacy-doc-version-unsupported')
      expect(doc.sections).toEqual([])
    })
  }

  it('rejects an encrypted pre-97 WordDocument as encrypted', () => {
    const word = Buffer.alloc(128)
    word.writeUInt16LE(0xa5db, 0)
    word.writeUInt16LE(0x0065, 2)
    word.writeUInt16LE(0x0100, 10)
    const doc = extractDoc(buildMiniStreamContainerWith([{ name: 'WordDocument', data: word }]))
    expect(doc.status).toBe('skipped')
    expect(doc.statusReason).toBe('encrypted')
    expect(doc.sections).toEqual([])
  })

  it('rejects an unknown wIdent as corrupt-ole2', () => {
    const word = Buffer.alloc(128)
    word.writeUInt16LE(0x1234, 0)
    word.writeUInt16LE(0x00c1, 2)
    word.writeUInt16LE(0, 10)
    const doc = extractDoc(buildMiniStreamContainerWith([{ name: 'WordDocument', data: word }]))
    expect(doc.status).toBe('skipped')
    expect(doc.statusReason).toBe('corrupt-ole2')
    expect(doc.sections).toEqual([])
  })

  it('returns encrypted for an OLE2 encrypted package before looking for WordDocument', () => {
    const buffer = fixture('d1-standard')
    renameCfbStream(buffer, 'WordDocument', 'EncryptionInfo')
    renameCfbStream(buffer, '1Table', 'EncryptedPackage')
    const doc = extractDoc(buffer)
    expect(doc.status).toBe('skipped')
    expect(doc.statusReason).toBe('encrypted')
    expect(doc.sections).toEqual([])
  })

  it('returns container-mismatch when the WordDocument stream is absent', () => {
    const buffer = fixture('d1-standard')
    renameCfbStream(buffer, 'WordDocument', 'Renamed')
    const doc = extractDoc(buffer)
    expect(doc.status).toBe('skipped')
    expect(doc.statusReason).toBe('legacy-office-container-mismatch')
  })

  it('maps preflight failures before any CFB parse', () => {
    expect(extractDoc(fixture('m1-rtf')).statusReason).toBe('legacy-office-container-mismatch')
    expect(extractDoc(fixture('d4-truncated-ole2-doc')).statusReason).toBe('corrupt-ole2')
  })

  it('filters nested Word field codes after CP slicing', () => {
    const raw = '\x13 HYPERLINK "https://x" \x14显示文本\x15\r\x13 IF \x13 PAGE \x15 \x14结果\x15\r'
    const doc = extractDoc(buildSinglePieceDoc(Buffer.from(raw, 'utf16le'), false))
    expect(doc.status).toBe('indexed')
    const text = mergedSectionText(doc)
    expect(text.trim()).toBe('显示文本\n结果')
    expect(text).not.toContain('HYPERLINK')
    expect(text).not.toContain('https://x')
    expect(text).not.toContain('PAGE')
  })

  it('truncates to maxDocTextBytes without splitting UTF-8 characters', () => {
    const doc = extractDoc(fixture('d1-standard'), 24)
    expect(doc.status).toBe('partial')
    expect(doc.statusReason).toBe('text-truncated')
    const text = mergedSectionText(doc)
    expect(text).toBe('D1_当前正文_UTF16LE\n')
    expect(Buffer.byteLength(text, 'utf8')).toBeLessThanOrEqual(24)
    expect(Buffer.from(text, 'utf8').toString('utf8')).toBe(text)
    expect(text).not.toContain('\uFFFD')
  })
})

/* -------------------------------------------------------------------------- */
/* Legacy .xls (BIFF/FILEPASS preflight + xlsx 0.20.3, plan M2-1 Task 4)      */
/* -------------------------------------------------------------------------- */

const XLS_MAX_TEXT_BYTES = 1_000_000

function extractXls(buffer: Buffer, maxDocTextBytes = XLS_MAX_TEXT_BYTES) {
  return extractLegacyXlsDocument({ buffer, extractConfigHash: 'legacy-xls-spec', maxDocTextBytes })
}

/** Minimal BIFF record wrapper mirroring the generator helpers. */
function biffRecord(type: number, payload: Buffer = Buffer.alloc(0)): Buffer {
  const header = Buffer.alloc(4)
  header.writeUInt16LE(type, 0)
  header.writeUInt16LE(payload.length, 2)
  return Buffer.concat([header, payload])
}

/**
 * Preflight-only BIFF5 workbook stream: `BOF(0x0500)` + optional `CODEPAGE(0x0042)`
 * + `EOF`. Enough to discriminate the codepage whitelist before SheetJS ever runs.
 */
function biff5WorkbookStream(codepage: number | undefined): Buffer {
  const bofPayload = Buffer.alloc(8)
  bofPayload.writeUInt16LE(0x0500, 0)
  bofPayload.writeUInt16LE(0x0005, 2)
  const records = [biffRecord(0x0809, bofPayload)]
  if (codepage !== undefined) {
    const codepagePayload = Buffer.alloc(2)
    codepagePayload.writeUInt16LE(codepage, 0)
    records.push(biffRecord(0x0042, codepagePayload))
  }
  records.push(biffRecord(0x000a))
  return Buffer.concat(records)
}

/**
 * Minimal BIFF8 workbook stream: `BOF(0x0600)` + optional extra records + `EOF`.
 * Passes the bounded BIFF preflight, so it can stand in for a benign `Book`
 * stream or carry a preflight-rejected record such as `FILEPASS`.
 */
function biff8WorkbookStream(extraRecords: readonly Buffer[] = []): Buffer {
  const bofPayload = Buffer.alloc(8)
  bofPayload.writeUInt16LE(0x0600, 0)
  bofPayload.writeUInt16LE(0x0005, 2)
  return Buffer.concat([biffRecord(0x0809, bofPayload), ...extraRecords, biffRecord(0x000a)])
}

/**
 * In-bounds BIFF8 stream with `recordCount` zero-length records after `BOF`:
 * `recordCount + 1` scanned records, used to prove the explicit
 * `MAX_BIFF_RECORDS = 500_000` fail-closed branch (never a silent scan stop).
 */
function biff8RecordCountStream(recordCount: number): Buffer {
  const stream = Buffer.alloc(4 + 16 + recordCount * 4)
  stream.writeUInt16LE(0x0809, 0)
  stream.writeUInt16LE(16, 2)
  stream.writeUInt16LE(0x0600, 4)
  stream.writeUInt16LE(0x0005, 6)
  return stream
}

/**
 * Minimal OLE2 v4 container with one regular (4 KiB-sector) stream:
 * `fat` FAT sectors, one directory sector and the stream sectors.
 */
function buildV4ContainerWithStream(name: string, data: Buffer): Buffer {
  const sectorSize = 4096
  if (data.byteLength === 0) throw new Error('v4 fixture stream must not be empty')
  const streamSectors = Math.ceil(data.byteLength / sectorSize)
  let fatSectors = 1
  for (;;) {
    const needed = Math.ceil((fatSectors + 1 + streamSectors) / (sectorSize / 4))
    if (needed === fatSectors) break
    fatSectors = needed
  }
  const directorySector = fatSectors
  const streamStart = fatSectors + 1
  const totalSectors = streamStart + streamSectors
  const buffer = Buffer.alloc(sectorSize * (totalSectors + 1))
  CFB_MAGIC.copy(buffer, 0)
  buffer.writeUInt16LE(0x003e, 24)
  buffer.writeUInt16LE(4, 26)
  buffer.writeUInt16LE(0xfffe, 28)
  buffer.writeUInt16LE(12, 30)
  buffer.writeUInt16LE(6, 32)
  buffer.writeUInt32LE(fatSectors, 44)
  buffer.writeUInt32LE(directorySector, 48)
  buffer.writeUInt32LE(4096, 56)
  buffer.writeUInt32LE(END_OF_CHAIN, 60)
  buffer.writeUInt32LE(0, 64)
  buffer.writeUInt32LE(END_OF_CHAIN, 68)
  buffer.writeUInt32LE(0, 72)
  buffer.fill(0xff, 76, 512)
  for (let index = 0; index < fatSectors; index += 1) buffer.writeUInt32LE(index, 76 + index * 4)

  const fatOffset = sectorSize
  buffer.fill(0xff, fatOffset, fatOffset + fatSectors * sectorSize)
  for (let index = 0; index < fatSectors; index += 1) buffer.writeUInt32LE(FAT_SECTOR, fatOffset + index * 4)
  buffer.writeUInt32LE(END_OF_CHAIN, fatOffset + directorySector * 4)
  for (let index = 0; index < streamSectors; index += 1) {
    const sector = streamStart + index
    buffer.writeUInt32LE(index + 1 === streamSectors ? END_OF_CHAIN : sector + 1, fatOffset + sector * 4)
  }

  const directoryOffset = (directorySector + 1) * sectorSize
  writeDirectoryEntry(buffer, directoryOffset, { name: 'Root Entry', type: 5, start: END_OF_CHAIN, size: 0, child: 1 })
  writeDirectoryEntry(buffer, directoryOffset + 128, { name, type: 2, start: streamStart, size: data.byteLength })
  data.copy(buffer, (streamStart + 1) * sectorSize)
  return buffer
}

describe('legacy .xls extractor', () => {
  it('X1: extracts BIFF8 sheets with sheet locators, header rows, cached formula values and SST CONTINUE text', () => {
    const doc = extractXls(fixture('x1-biff8'))
    expect(doc.format).toBe('xls')
    expect(doc.extractMode).toBe('text')
    expect(doc.extractConfigHash).toBe('legacy-xls-spec')
    expect(doc.status).toBe('indexed')
    expect(Object.hasOwn(doc, 'statusReason')).toBe(false)
    expect(doc.sections.map(section => section.locator)).toEqual([
      { kind: 'sheet', sheet: '中文表', rowStart: 1, rowEnd: 3 },
      { kind: 'sheet', sheet: '跨段表', rowStart: 1, rowEnd: 2 },
    ])
    expect(doc.sections.map(section => section.headingPath)).toEqual(['中文表', '跨段表'])
    expect(doc.sections.map(section => section.headerRow)).toEqual([
      '姓名\t数值\t公式缓存',
      '跨段文本',
    ])
    // cellFormula: false must still expose the cached results (4 and 6).
    expect(doc.sections[0]?.text).toBe('姓名\t数值\t公式缓存\n甲\t2\t4\n乙\t3\t6')
    expect(doc.sections[1]?.text).toBe('跨段文本\nX1_SST_CONTINUE_中文_完整')
    for (const section of doc.sections) {
      expect(section.text).not.toContain('\uFFFD')
      expect(Object.keys(section.locator).sort()).toEqual(['kind', 'rowEnd', 'rowStart', 'sheet'])
    }
  })

  it('X2: extracts the locked BIFF5 codepage 936 workbook without mojibake', () => {
    const doc = extractXls(fixture('x2-biff5'))
    expect(doc.status).toBe('indexed')
    expect(Object.hasOwn(doc, 'statusReason')).toBe(false)
    expect(doc.sections).toHaveLength(1)
    const section = doc.sections[0]!
    expect(section.locator).toEqual({ kind: 'sheet', sheet: '旧版中文', rowStart: 1, rowEnd: 2 })
    expect(section.headingPath).toBe('旧版中文')
    expect(section.headerRow).toBe('项目\t值')
    expect(section.text).toBe('项目\t值\n中文\t7')
    expect(section.text).not.toContain('\uFFFD')
  })

  for (const codepage of [437, 950, 1200, 1252, 65001, 9999] as const) {
    it(`rejects BIFF5 codepage ${codepage} fail-closed instead of guessing a transcoding`, () => {
      const buffer = buildMiniStreamContainerWith([{ name: 'Book', data: biff5WorkbookStream(codepage) }])
      expect(preflightOle2Container(buffer)).toEqual({ ok: true })
      const doc = extractXls(buffer)
      expect(doc.status).toBe('skipped')
      expect(doc.statusReason).toBe('legacy-xls-biff5-unsupported')
      expect(doc.extractMode).toBe('none')
      expect(doc.sections).toEqual([])
    })
  }

  it('rejects a BIFF5 workbook with no CODEPAGE record before the first EOF', () => {
    const buffer = buildMiniStreamContainerWith([{ name: 'Book', data: biff5WorkbookStream(undefined) }])
    expect(preflightOle2Container(buffer)).toEqual({ ok: true })
    const doc = extractXls(buffer)
    expect(doc.status).toBe('skipped')
    expect(doc.statusReason).toBe('legacy-xls-biff5-unsupported')
    expect(doc.sections).toEqual([])
  })

  it('X3-encrypted-xls: classifies a FILEPASS workbook as encrypted', () => {
    const doc = extractXls(fixture('x3-encrypted-xls'))
    expect(doc.status).toBe('skipped')
    expect(doc.statusReason).toBe('encrypted')
    expect(doc.extractMode).toBe('none')
    expect(doc.sections).toEqual([])
  })

  it('classifies an EncryptionInfo/EncryptedPackage-only OLE2 as encrypted, not container-mismatch', () => {
    const buffer = buildMiniStreamContainerWith([
      { name: 'EncryptionInfo', data: Buffer.from([0x04, 0x00, 0x02, 0x00]) },
      { name: 'EncryptedPackage', data: Buffer.from([0x01, 0x00, 0x00, 0x00]) },
    ])
    expect(preflightOle2Container(buffer)).toEqual({ ok: true })
    const doc = extractXls(buffer)
    expect(doc.status).toBe('skipped')
    expect(doc.statusReason).toBe('encrypted')
    expect(doc.sections).toEqual([])
  })

  it('validates the Workbook stream SheetJS parses, not the container-order-first Book stream', () => {
    // MS-CFB sorts `Book` before `Workbook`, so a container-order lookup
    // (`findCfbEntry(container, ['Workbook', 'Book'])`) validated the benign
    // `Book` while SheetJS parses `/Workbook` first (`xlsx.js:20399`).
    const dualStream = (workbookStream: Buffer): Buffer => buildMiniStreamContainerWith([
      { name: 'Book', data: biff8WorkbookStream() },
      { name: 'Workbook', data: workbookStream },
    ])

    const filepassBuffer = dualStream(biff8WorkbookStream([biffRecord(0x002f, Buffer.alloc(6))]))
    expect(preflightOle2Container(filepassBuffer)).toEqual({ ok: true })
    const filepassDoc = extractXls(filepassBuffer)
    expect(filepassDoc.status).toBe('skipped')
    expect(filepassDoc.statusReason).toBe('encrypted')
    expect(filepassDoc.extractMode).toBe('none')
    expect(filepassDoc.sections).toEqual([])

    const biff5Buffer = dualStream(biff5WorkbookStream(437))
    expect(preflightOle2Container(biff5Buffer)).toEqual({ ok: true })
    const biff5Doc = extractXls(biff5Buffer)
    expect(biff5Doc.status).toBe('skipped')
    expect(biff5Doc.statusReason).toBe('legacy-xls-biff5-unsupported')
    expect(biff5Doc.sections).toEqual([])
  })

  for (const id of ['x3-oversized-or-malformed-record', 'r1-xls-oversized-record'] as const) {
    it(`classifies oversized BIFF record fixture ${id} as legacy-xls-unsupported`, () => {
      const doc = extractXls(fixture(id))
      expect(doc.status).toBe('skipped')
      expect(doc.statusReason).toBe('legacy-xls-unsupported')
      expect(doc.extractMode).toBe('none')
      expect(doc.sections).toEqual([])
    })
  }

  it('fails closed once the BIFF record count exceeds MAX_BIFF_RECORDS (500_001 records)', () => {
    const buffer = buildV4ContainerWithStream('Workbook', biff8RecordCountStream(500_000))
    expect(preflightOle2Container(buffer)).toEqual({ ok: true })
    const doc = extractXls(buffer)
    expect(doc.status).toBe('skipped')
    expect(doc.statusReason).toBe('legacy-xls-unsupported')
    expect(doc.sections).toEqual([])
  })

  it('never feeds encrypted, malformed or unsupported-codepage streams to XLSX.read', () => {
    const XLSX = createRequire(import.meta.url)('xlsx') as typeof import('xlsx')
    const readSpy = vi.spyOn(XLSX, 'read')
    try {
      expect(extractXls(fixture('x3-encrypted-xls')).statusReason).toBe('encrypted')
      expect(extractXls(fixture('x3-oversized-or-malformed-record')).statusReason).toBe('legacy-xls-unsupported')
      expect(extractXls(fixture('r1-xls-oversized-record')).statusReason).toBe('legacy-xls-unsupported')
      expect(extractXls(buildV4ContainerWithStream('Workbook', biff8RecordCountStream(500_000))).statusReason)
        .toBe('legacy-xls-unsupported')
      expect(extractXls(buildMiniStreamContainerWith([{ name: 'Book', data: biff5WorkbookStream(437) }])).statusReason)
        .toBe('legacy-xls-biff5-unsupported')
      expect(readSpy).not.toHaveBeenCalled()
      // Positive control: a preflight-clean BIFF8 workbook does reach SheetJS.
      expect(extractXls(fixture('x1-biff8')).status).toBe('indexed')
      expect(readSpy).toHaveBeenCalledTimes(1)
    } finally {
      readSpy.mockRestore()
    }
  })

  it('X3-text-limit: truncates streaming sections at the byte budget and keeps sheet coordinates', () => {
    const maxDocTextBytes = 25_000
    const doc = extractXls(fixture('x3-text-limit'), maxDocTextBytes)
    expect(doc.status).toBe('partial')
    expect(doc.statusReason).toBe('text-truncated')
    expect(doc.extractMode).toBe('text')
    expect(doc.sections.length).toBeGreaterThan(0)
    let totalBytes = 0
    for (const section of doc.sections) {
      const locator = section.locator
      if (locator.kind !== 'sheet') throw new Error('xls sections must use sheet locators')
      expect(Object.keys(locator).sort()).toEqual(['kind', 'rowEnd', 'rowStart', 'sheet'])
      expect(locator.sheet).toBe('文本上限')
      expect(locator.rowStart).toBeGreaterThanOrEqual(1)
      expect(locator.rowEnd).toBeGreaterThanOrEqual(locator.rowStart)
      expect(locator.rowEnd - locator.rowStart + 1).toBeLessThanOrEqual(200)
      expect(Buffer.from(section.text, 'utf8').toString('utf8')).toBe(section.text)
      expect(section.text).not.toContain('\uFFFD')
      totalBytes += Buffer.byteLength(section.text, 'utf8')
    }
    expect(totalBytes).toBeLessThanOrEqual(maxDocTextBytes)
    // The budget is consumed up to the last whole UTF-8 character boundary.
    expect(totalBytes).toBeGreaterThanOrEqual(maxDocTextBytes - 2)
    expect(doc.sections.length).toBe(1)
    expect(doc.sections[0]?.headerRow?.startsWith('X3_TEXT_LIMIT_')).toBe(true)
    expect(doc.sections[0]?.locator).toMatchObject({ kind: 'sheet', rowStart: 1 })
  })

  for (const id of ['m1-rtf', 'm1-html', 'm1-ooxml'] as const) {
    it(`classifies disguised ${id} payload as legacy-office-container-mismatch`, () => {
      const doc = extractXls(fixture(id))
      expect(doc.status).toBe('skipped')
      expect(doc.statusReason).toBe('legacy-office-container-mismatch')
      expect(doc.sections).toEqual([])
    })
  }

  for (const id of ['r1-xls-sector-loop', 'r1-xls-sector-overlap'] as const) {
    it(`classifies corrupt OLE2 fixture ${id} as corrupt-ole2`, () => {
      const doc = extractXls(fixture(id))
      expect(doc.status).toBe('skipped')
      expect(doc.statusReason).toBe('corrupt-ole2')
      expect(doc.sections).toEqual([])
    })
  }

  it('returns container-mismatch when neither Workbook nor Book stream exists', () => {
    const buffer = fixture('x1-biff8')
    renameCfbStream(buffer, 'Workbook', 'Renamed')
    const doc = extractXls(buffer)
    expect(doc.status).toBe('skipped')
    expect(doc.statusReason).toBe('legacy-office-container-mismatch')
    expect(doc.sections).toEqual([])
  })
})
