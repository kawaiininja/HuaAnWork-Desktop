import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'
import { generateLegacyOfficeFixture } from '../fixtures/knowledge/legacy-office/generators.ts'
import {
  LEGACY_OFFICE_STATUS_REASONS,
  findCfbEntry,
  inBounds,
  preflightOle2Container,
} from '../../src/huaanwork-host/knowledge/extractors/ole2-preflight.ts'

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
  target.writeUInt32LE(FREE_SECTOR, offset + 68)
  target.writeUInt32LE(FREE_SECTOR, offset + 72)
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
