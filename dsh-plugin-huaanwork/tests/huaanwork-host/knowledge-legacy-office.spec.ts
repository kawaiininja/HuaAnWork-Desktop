import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'
import { isDeepStrictEqual } from 'node:util'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { generateLegacyOfficeFixture } from '../fixtures/knowledge/legacy-office/generators.ts'
import { createExtractionPool } from '../../src/huaanwork-host/knowledge/extraction-pool.ts'
import {
  computeExtractConfigHash,
  extractFromBuffer,
  extractLegacyDocDocument as extractLegacyDocFromDispatch,
  extractLegacyPptDocument as extractLegacyPptFromDispatch,
  extractLegacyXlsDocument as extractLegacyXlsFromDispatch,
  LEGACY_OFFICE_STATUS_REASONS as DISPATCH_LEGACY_OFFICE_STATUS_REASONS,
} from '../../src/huaanwork-host/knowledge/extractors/index.ts'
import type { LegacyOfficeExtractionInput } from '../../src/huaanwork-host/knowledge/extractors/index.ts'
import { MAX_DOC_TEXT_BYTES } from '../../src/huaanwork-host/knowledge/types.ts'
import {
  LEGACY_OFFICE_STATUS_REASONS,
  cfbStreamBuffer,
  findCfbEntry,
  findCfbEntryInOrder,
  inBounds,
  isCfbStream,
  preflightOle2Container,
  readCfbContainer,
} from '../../src/huaanwork-host/knowledge/extractors/ole2-preflight.ts'
import { extractLegacyDocDocument } from '../../src/huaanwork-host/knowledge/extractors/legacy-doc.ts'
import { extractLegacyXlsDocument } from '../../src/huaanwork-host/knowledge/extractors/legacy-xls.ts'
import { extractLegacyPptDocument } from '../../src/huaanwork-host/knowledge/extractors/legacy-ppt.ts'

const CFB_MAGIC = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])
const FREE_SECTOR = 0xffff_ffff
const END_OF_CHAIN = 0xffff_fffe
const FAT_SECTOR = 0xffff_fffd
const DIFAT_SECTOR = 0xffff_fffc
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

  it('ignores dirty high 32 bits of a v3 stream size', () => {
    const buffer = fixture('d1-standard')
    const wordDocument = findDirectoryEntryOffset(buffer, 'WordDocument')
    buffer.writeUInt32LE(0xdeadbeef, wordDocument + 124)
    expect(preflightOle2Container(buffer)).toEqual({ ok: true })
    expect(extractDoc(buffer).status).toBe('indexed')
  })

  it('rejects a non-zero high 32-bit stream size on an OLE2 v4 container', () => {
    const buffer = buildMinimalV4Container()
    const data = findDirectoryEntryOffset(buffer, 'Data')
    buffer.writeUInt32LE(1, data + 124)
    expect(preflightOle2Container(buffer)).toEqual(corruptResult)
  })

  it('rejects a mini stream cutoff other than 4096 before CFB parses it', () => {
    // No user stream is below 8192, so the rest of the container stays consistent
    // when the cutoff changes. Preflight must still reject the non-canonical value.
    const buffer = Buffer.alloc(512 * 3)
    CFB_MAGIC.copy(buffer, 0)
    buffer.writeUInt16LE(0x003e, 24)
    buffer.writeUInt16LE(3, 26)
    buffer.writeUInt16LE(0xfffe, 28)
    buffer.writeUInt16LE(9, 30)
    buffer.writeUInt16LE(6, 32)
    buffer.writeUInt32LE(1, 44)
    buffer.writeUInt32LE(1, 48)
    buffer.writeUInt32LE(8192, 56)
    buffer.writeUInt32LE(END_OF_CHAIN, 60)
    buffer.writeUInt32LE(0, 64)
    buffer.writeUInt32LE(END_OF_CHAIN, 68)
    buffer.writeUInt32LE(0, 72)
    buffer.fill(0xff, 76, 512)
    buffer.writeUInt32LE(0, 76)
    buffer.fill(0xff, 512, 1024)
    buffer.writeUInt32LE(END_OF_CHAIN, 512 + 4)
    writeDirectoryEntry(buffer, 1024, { name: 'Root Entry', type: 5, start: END_OF_CHAIN, size: 0 })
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

  /** Minimal v3 OLE2 container for directory-graph, storage-size and FAT-loop tests. */
  const buildV3DirectoryContainer = (
    entries: readonly Partial<TestDirectoryEntry>[],
    options: { readonly extraSectors?: number } = {},
  ): Buffer => {
    const sectorSize = 512
    const entriesPerSector = 4
    const dirSectors = Math.max(1, Math.ceil(entries.length / entriesPerSector))
    const totalSectors = 1 + dirSectors + (options.extraSectors ?? 0)
    const buffer = Buffer.alloc(sectorSize * (1 + totalSectors))
    CFB_MAGIC.copy(buffer, 0)
    buffer.writeUInt16LE(0x003e, 24)
    buffer.writeUInt16LE(3, 26)
    buffer.writeUInt16LE(0xfffe, 28)
    buffer.writeUInt16LE(9, 30)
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
    for (let index = 0; index < dirSectors; index += 1) {
      const sector = 1 + index
      buffer.writeUInt32LE(index + 1 === dirSectors ? END_OF_CHAIN : sector + 1, fatOffset + sector * 4)
    }

    const totalSlots = dirSectors * entriesPerSector
    for (let slot = 0; slot < totalSlots; slot += 1) {
      const spec = entries[slot]
      const entryOffset = (2 + Math.floor(slot / entriesPerSector)) * sectorSize + (slot % entriesPerSector) * 128
      writeDirectoryEntry(buffer, entryOffset, {
        name: spec?.name ?? '',
        type: spec?.type ?? 0,
        start: spec?.start ?? END_OF_CHAIN,
        size: spec?.size ?? 0,
        ...(spec?.left !== undefined ? { left: spec.left } : {}),
        ...(spec?.right !== undefined ? { right: spec.right } : {}),
        ...(spec?.child !== undefined ? { child: spec.child } : {}),
      })
    }
    return buffer
  }

  /** Storage/unallocated entry with size >= 4096 pointing to an unreferenced FAT loop (sectors 2 <-> 3). */
  const buildLoopingStorageContainer = (entryType: 0 | 1): Buffer => {
    const container = buildV3DirectoryContainer(
      [
        { name: 'Root Entry', type: 5, child: 1 },
        { name: entryType === 1 ? 'Storage' : '', type: entryType, start: 3, size: 4096 },
      ],
      { extraSectors: 2 },
    )
    container.writeUInt32LE(3, 512 + 2 * 4)
    container.writeUInt32LE(3, 512 + 3 * 4)
    return container
  }

  /** Minimal v3 OLE2 container with 110 FAT sectors and 1 DIFAT sector (109 header + 1 DIFAT). */
  const buildMultiDifatContainer = (difatNextPointer: number): Buffer => {
    const sectorSize = 512
    const numFatSectors = 110
    const difatSector = 110
    const dirSector = 111
    const totalSectors = 112
    const buffer = Buffer.alloc(sectorSize * (1 + totalSectors))
    CFB_MAGIC.copy(buffer, 0)
    buffer.writeUInt16LE(0x003e, 24)
    buffer.writeUInt16LE(3, 26)
    buffer.writeUInt16LE(0xfffe, 28)
    buffer.writeUInt16LE(9, 30)
    buffer.writeUInt16LE(6, 32)
    buffer.writeUInt32LE(numFatSectors, 44)
    buffer.writeUInt32LE(dirSector, 48)
    buffer.writeUInt32LE(4096, 56)
    buffer.writeUInt32LE(END_OF_CHAIN, 60)
    buffer.writeUInt32LE(0, 64)
    buffer.writeUInt32LE(difatSector, 68)
    buffer.writeUInt32LE(1, 72)
    buffer.fill(0xff, 76, 512)
    for (let index = 0; index < 109; index += 1) {
      buffer.writeUInt32LE(index, 76 + index * 4)
    }

    for (let fatIdx = 0; fatIdx < numFatSectors; fatIdx += 1) {
      const fatOffset = (fatIdx + 1) * sectorSize
      buffer.fill(0xff, fatOffset, fatOffset + sectorSize)
    }
    const writeFat = (sector: number, value: number): void => {
      const fatIdx = Math.floor(sector / 128)
      const within = (sector % 128) * 4
      buffer.writeUInt32LE(value >>> 0, (fatIdx + 1) * sectorSize + within)
    }
    for (let fatIdx = 0; fatIdx < numFatSectors; fatIdx += 1) writeFat(fatIdx, FAT_SECTOR)
    writeFat(difatSector, DIFAT_SECTOR)
    writeFat(dirSector, END_OF_CHAIN)

    const difatOffset = (difatSector + 1) * sectorSize
    buffer.fill(0xff, difatOffset, difatOffset + sectorSize)
    buffer.writeUInt32LE(109, difatOffset)
    buffer.writeUInt32LE(difatNextPointer >>> 0, difatOffset + sectorSize - 4)

    const dirOffset = (dirSector + 1) * sectorSize
    writeDirectoryEntry(buffer, dirOffset, { name: 'Root Entry', type: 5, start: END_OF_CHAIN, size: 0 })
    for (let slot = 1; slot < 4; slot += 1) {
      writeDirectoryEntry(buffer, dirOffset + slot * 128, { name: '', type: 0, start: END_OF_CHAIN, size: 0 })
    }
    return buffer
  }

  it('rejects directory sibling cycles (GK-I-1 left/right/type-0) before CFB.read OOMs', () => {
    const leftCycle = buildV3DirectoryContainer([
      { name: 'Root Entry', type: 5, child: 1 },
      { name: 'A', type: 2, left: 2, size: 0 },
      { name: 'B', type: 2, left: 1, size: 0 },
    ])
    expect(leftCycle.byteLength).toBe(1536)
    expect(preflightOle2Container(leftCycle)).toEqual(corruptResult)
    const start = performance.now()
    for (const extracted of [extractDoc(leftCycle), extractXls(leftCycle), extractPpt(leftCycle)]) {
      expect(extracted.status).toBe('skipped')
      expect(extracted.statusReason).toBe('corrupt-ole2')
    }
    expect(performance.now() - start).toBeLessThan(500)

    const rightCycle = buildV3DirectoryContainer([
      { name: 'Root Entry', type: 5, child: 1 },
      { name: 'A', type: 2, right: 2, size: 0 },
      { name: 'B', type: 2, right: 1, size: 0 },
    ])
    expect(preflightOle2Container(rightCycle)).toEqual(corruptResult)
    expect(extractDoc(rightCycle)).toMatchObject({ status: 'skipped', statusReason: 'corrupt-ole2' })

    const unallocatedSiblingCycle = buildV3DirectoryContainer([
      { name: 'Root Entry', type: 5, child: 3 },
      { type: 0, left: 2, right: 3 },
      { type: 0, left: 1 },
      { name: 'A', type: 2, size: 0 },
    ])
    expect(preflightOle2Container(unallocatedSiblingCycle)).toEqual(corruptResult)
    expect(extractDoc(unallocatedSiblingCycle)).toMatchObject({ status: 'skipped', statusReason: 'corrupt-ole2' })
  })

  it('rejects directory child cycles (including linear-tail OOM), OOB links, shared nodes and invalid types', () => {
    const twoNodeChildCycle = buildV3DirectoryContainer([
      { name: 'Root Entry', type: 5, child: 1 },
      { name: 'A', type: 1, child: 2 },
      { name: 'B', type: 1, child: 1 },
    ])
    expect(preflightOle2Container(twoNodeChildCycle)).toEqual(corruptResult)

    // Lower-index stream (slot 1) chained into a higher-index child cycle (5 <-> 6)
    // causes linear ConsString OOM in cfb@1.2.2 build_full_paths without throwing.
    const linearTailChildCycle = buildV3DirectoryContainer([
      { name: 'Root Entry', type: 5, child: 5 },
      { name: 'x', type: 2 },
      { type: 0 },
      { type: 0 },
      { type: 0 },
      { name: 'a', type: 1, child: 6 },
      { name: 'b', type: 1, child: 5, left: 1 },
    ])
    expect(preflightOle2Container(linearTailChildCycle)).toEqual(corruptResult)
    expect(extractDoc(linearTailChildCycle)).toMatchObject({ status: 'skipped', statusReason: 'corrupt-ole2' })

    const oobSibling = buildV3DirectoryContainer([
      { name: 'Root Entry', type: 5, child: 1 },
      { name: 'A', type: 2, left: 1_000_000 },
    ])
    expect(preflightOle2Container(oobSibling)).toEqual(corruptResult)

    const sharedNode = buildV3DirectoryContainer([
      { name: 'Root Entry', type: 5, child: 1 },
      { name: 'A', type: 2, left: 2, right: 2 },
      { name: 'B', type: 2 },
    ])
    expect(preflightOle2Container(sharedNode)).toEqual(corruptResult)

    const disconnectedCycle = buildV3DirectoryContainer([
      { name: 'Root Entry', type: 5, child: 1 },
      { name: 'A', type: 2 },
      { name: 'B', type: 2, left: 3 },
      { name: 'C', type: 2, left: 2 },
    ])
    expect(preflightOle2Container(disconnectedCycle)).toEqual(corruptResult)

    const streamWithChild = buildV3DirectoryContainer([
      { name: 'Root Entry', type: 5, child: 1 },
      { name: 'A', type: 2, child: 2 },
      { name: 'B', type: 2 },
    ])
    expect(preflightOle2Container(streamWithChild)).toEqual(corruptResult)

    const rootWithSibling = buildV3DirectoryContainer([
      { name: 'Root Entry', type: 5, left: 1, child: 1 },
      { name: 'A', type: 2 },
    ])
    expect(preflightOle2Container(rootWithSibling)).toEqual(corruptResult)

    const duplicateRoot = buildV3DirectoryContainer([
      { name: 'Root Entry', type: 5, child: 1 },
      { name: 'Root2', type: 5 },
    ])
    expect(preflightOle2Container(duplicateRoot)).toEqual(corruptResult)
  })

  it('rejects non-stream directory entries with non-zero stream sizes and preserves v3/v4 storage sizeHigh rules', () => {
    const storageLoop = buildLoopingStorageContainer(1)
    expect(storageLoop.byteLength).toBe(2560)
    expect(preflightOle2Container(storageLoop)).toEqual(corruptResult)
    expect(extractDoc(storageLoop)).toMatchObject({ status: 'skipped', statusReason: 'corrupt-ole2' })

    const unallocatedLoop = buildLoopingStorageContainer(0)
    expect(preflightOle2Container(unallocatedLoop)).toEqual(corruptResult)
    expect(extractDoc(unallocatedLoop)).toMatchObject({ status: 'skipped', statusReason: 'corrupt-ole2' })

    // v3 storage ignores dirty high 32-bit size; v4 storage rejects non-zero high 32-bit size.
    const v3StorageDirtyHigh = buildV3DirectoryContainer([
      { name: 'Root Entry', type: 5, child: 1 },
      { name: 'Folder', type: 1, size: 0 },
    ])
    const folderOffset = findDirectoryEntryOffset(v3StorageDirtyHigh, 'Folder')
    v3StorageDirtyHigh.writeUInt32LE(0xdeadbeef, folderOffset + 124)
    expect(preflightOle2Container(v3StorageDirtyHigh)).toEqual({ ok: true })

    const v4StorageDirtyHigh = buildMinimalV4Container()
    const v4DataOffset = findDirectoryEntryOffset(v4StorageDirtyHigh, 'Data')
    v4StorageDirtyHigh.writeUInt8(1, v4DataOffset + 66)
    v4StorageDirtyHigh.writeUInt32LE(END_OF_CHAIN, v4DataOffset + 116)
    v4StorageDirtyHigh.writeUInt32LE(0, v4DataOffset + 120)
    expect(preflightOle2Container(v4StorageDirtyHigh)).toEqual({ ok: true })
    v4StorageDirtyHigh.writeUInt32LE(1, v4DataOffset + 124)
    expect(preflightOle2Container(v4StorageDirtyHigh)).toEqual(corruptResult)
  })

  it('validates DIFAT terminating sentinels (GK-M-1) while accepting both ENDOFCHAIN and FREESECT', () => {
    const rogueFirstDifat = buildV3DirectoryContainer(
      [
        { name: 'Root Entry', type: 5, child: 1 },
        { name: 'A', type: 2, size: 0 },
      ],
      { extraSectors: 1 },
    )
    rogueFirstDifat.writeUInt32LE(2, 68)
    expect(preflightOle2Container(rogueFirstDifat)).toEqual(corruptResult)

    const freeFirstDifat = buildV3DirectoryContainer([
      { name: 'Root Entry', type: 5, child: 1 },
      { name: 'A', type: 2, size: 0 },
    ])
    freeFirstDifat.writeUInt32LE(FREE_SECTOR, 68)
    expect(preflightOle2Container(freeFirstDifat)).toEqual({ ok: true })

    expect(preflightOle2Container(buildMultiDifatContainer(0))).toEqual(corruptResult)
    expect(preflightOle2Container(buildMultiDifatContainer(END_OF_CHAIN))).toEqual({ ok: true })
    expect(preflightOle2Container(buildMultiDifatContainer(FREE_SECTOR))).toEqual({ ok: true })
  })

  it('rejects directory sibling cycles and storage FAT loops in the 256 MB ExtractionPool without crashing', async () => {
    const leftCycle = buildV3DirectoryContainer([
      { name: 'Root Entry', type: 5, child: 1 },
      { name: 'A', type: 2, left: 2, size: 0 },
      { name: 'B', type: 2, left: 1, size: 0 },
    ])
    const storageLoop = buildLoopingStorageContainer(1)

    const dir = mkdtempSync(join(tmpdir(), 'kb-ole2-preflight-'))
    const cyclePath = join(dir, 'sibling-cycle.doc')
    const loopPath = join(dir, 'storage-fat-loop.doc')
    writeFileSync(cyclePath, leftCycle)
    writeFileSync(loopPath, storageLoop)
    const pool = createExtractionPool({ maxWorkers: 1 })
    try {
      for (const [id, filePath, relPath] of [
        ['cycle', cyclePath, 'sibling-cycle.doc'],
        ['loop', loopPath, 'storage-fat-loop.doc'],
      ] as const) {
        const extracted = await pool.extractFile(id, { sourceRoot: dir, filePath, relPath })
        expect(extracted.ok).toBe(true)
        if (!extracted.ok || extracted.hashOnly === true) throw new Error('expected extracted document')
        expect(extracted.doc.status).toBe('skipped')
        expect(extracted.doc.statusReason).toBe('corrupt-ole2')
      }
    } finally {
      await pool.dispose()
      rmSync(dir, { recursive: true, force: true })
    }
  }, 30_000)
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

  it('finds streams when the root storage is not named "Root Entry" (real .ppt root "R")', () => {
    const container = CFB.read(fixture('d1-standard'), { type: 'buffer' })
    // MS-CFB root storage name is implementation-defined; a real .ppt names it "R".
    const renamed = {
      ...container,
      FullPaths: container.FullPaths.map(p => p.startsWith('Root Entry/') ? `R/${p.slice('Root Entry/'.length)}` : p),
      FileIndex: container.FileIndex.map((e, i) => (i === 0 ? { ...e, name: 'R' } : e)),
    }
    expect(findCfbEntry(renamed, ['WordDocument'])?.name).toBe('WordDocument')
    expect(findCfbEntry(renamed, ['1Table'])?.name).toBe('1Table')
    expect(findCfbEntry(renamed, ['absent'])).toBeUndefined()
  })

  it('shares readCfbContainer, priority lookup, stream type guard and buffer normalization', () => {
    expect(readCfbContainer(Buffer.from('not-ole2'))).toBeUndefined()
    const container = readCfbContainer(fixture('d1-standard'))
    expect(container).toBeDefined()
    if (container === undefined) throw new Error('expected CFB container')

    const custom = {
      FullPaths: ['Root Entry/', 'Root Entry/Book', 'Root Entry/Workbook', 'Root Entry/StorageOnly'],
      FileIndex: [
        { name: 'Root Entry', type: 5, content: [] },
        { name: 'Book', type: 2, content: Uint8Array.from([1, 2]) },
        { name: 'Workbook', type: 2, content: [3, 4] },
        { name: 'StorageOnly', type: 1, content: null },
      ],
    } as unknown as Parameters<typeof findCfbEntryInOrder>[0]

    expect(findCfbEntryInOrder(custom, ['Workbook', 'Book'])?.name).toBe('Workbook')
    expect(isCfbStream(custom, ['StorageOnly', 'Workbook'])).toBe(true)
    expect(isCfbStream(custom, ['StorageOnly'])).toBe(false)
    expect(cfbStreamBuffer(findCfbEntry(custom, ['Book']))).toEqual(Buffer.from([1, 2]))
    expect(cfbStreamBuffer(findCfbEntry(custom, ['Workbook']))).toEqual(Buffer.from([3, 4]))
    expect(cfbStreamBuffer(findCfbEntry(custom, ['StorageOnly']))).toBeUndefined()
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

/**
 * Word 97 container holding one large compressed piece filled with `byteFill`.
 * Used to test O(N) section splitting and O(1) deep field nesting rejection.
 */
function buildLargeCompressedDoc(byteFill: number, charCount: number): Buffer {
  const CFB = createRequire(import.meta.url)('cfb') as typeof import('cfb')
  const textStart = 0x200
  const word = Buffer.alloc(textStart + charCount)
  word.writeUInt16LE(0xa5ec, 0)
  word.writeUInt16LE(0x00c1, 2)
  word.writeUInt16LE(0x0200, 10)
  word.writeUInt32LE(charCount, 0x004c)
  word.fill(byteFill, textStart, textStart + charCount)
  const table = Buffer.alloc(4096)
  table.writeUInt8(0x02, 0)
  table.writeUInt32LE(16, 1)
  table.writeUInt32LE(0, 5)
  table.writeUInt32LE(charCount, 9)
  table.writeUInt32LE(((textStart * 2) | 0x4000_0000) >>> 0, 15)
  word.writeUInt32LE(0, 0x01a2)
  word.writeUInt32LE(21, 0x01a6)
  const container = CFB.utils.cfb_new()
  CFB.utils.cfb_add(container, 'WordDocument', word)
  CFB.utils.cfb_add(container, '1Table', table)
  return Buffer.from(CFB.write(container, { type: 'buffer' }))
}

/**
 * Word 97 container whose piece table points every piece at the same compressed
 * byte range. `pieceCount * pieceBytes` is the decoded character count.
 */
function buildReusedPieceDoc(pieceCount: number, pieceBytes: number): Buffer {
  const CFB = createRequire(import.meta.url)('cfb') as typeof import('cfb')
  const word = Buffer.alloc(Math.max(4096, pieceBytes))
  word.writeUInt16LE(0xa5ec, 0)
  word.writeUInt16LE(0x00c1, 2)
  word.writeUInt16LE(0x0200, 10)
  word.writeUInt32LE(10, 0x004c)
  const plcBytes = (pieceCount + 1) * 4 + pieceCount * 8
  const table = Buffer.alloc(plcBytes + 5)
  table.writeUInt8(0x02, 0)
  table.writeUInt32LE(plcBytes, 1)
  for (let index = 0; index <= pieceCount; index += 1) {
    table.writeUInt32LE(index * pieceBytes, 5 + index * 4)
  }
  const pcdBase = 5 + (pieceCount + 1) * 4
  for (let index = 0; index < pieceCount; index += 1) {
    table.writeUInt32LE(0x4000_0000, pcdBase + index * 8 + 2)
  }
  word.writeUInt32LE(0, 0x01a2)
  word.writeUInt32LE(table.length, 0x01a6)
  const container = CFB.utils.cfb_new()
  CFB.utils.cfb_add(container, 'WordDocument', word)
  CFB.utils.cfb_add(container, '1Table', table)
  return Buffer.from(CFB.write(container, { type: 'buffer' }))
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

  it('degrades when a PlcfHdd story ends past ccpHdd', () => {
    const buffer = fixture('d2-body-table-headers')
    const wordOffset = cfbStreamDataOffset(buffer, 'WordDocument')
    buffer.writeUInt32LE(1, wordOffset + 0x0054) // ccpHdd
    const doc = extractDoc(buffer)
    expect(doc.status).toBe('partial')
    expect(doc.statusReason).toBe('legacy-doc-headers-footers-unsupported')
    const text = mergedSectionText(doc)
    expect(text).toContain('D2_正文')
    expect(text).toContain('D2_表格单元格甲')
  })

  it('degrades when PlcfHdd is too short to reach the header stories', () => {
    const buffer = fixture('d2-body-table-headers')
    const wordOffset = cfbStreamDataOffset(buffer, 'WordDocument')
    buffer.writeUInt32LE(12, wordOffset + 0x00f6) // lcbPlcfHdd = 12 -> storyCount 1, loop never starts
    const doc = extractDoc(buffer)
    expect(doc.status).toBe('partial')
    expect(doc.statusReason).toBe('legacy-doc-headers-footers-unsupported')
    const text = mergedSectionText(doc)
    expect(text).toContain('D2_正文')
    expect(text).not.toContain('D2_页眉')
    expect(text).not.toContain('D2_页脚')
  })

  it('degrades when PlcfHdd covers the header but not the declared ccpHdd footer', () => {
    const buffer = fixture('d2-body-table-headers')
    const wordOffset = cfbStreamDataOffset(buffer, 'WordDocument')
    buffer.writeUInt32LE(40, wordOffset + 0x00f6)
    const doc = extractDoc(buffer)
    expect(doc.status).toBe('partial')
    expect(doc.statusReason).toBe('legacy-doc-headers-footers-unsupported')
    const text = mergedSectionText(doc)
    expect(text).toContain('D2_正文')
    expect(text).toContain('D2_页眉')
    expect(text).not.toContain('D2_页脚')
  })

  it('degrades to headers-footers-unsupported when ccpHdd > 0 but PlcfHdd describes zero stories', () => {
    const buffer = fixture('d2-body-table-headers')
    const wordOffset = cfbStreamDataOffset(buffer, 'WordDocument')
    buffer.writeUInt32LE(8, wordOffset + 0x00f6) // lcbPlcfHdd = 8 -> 2 CPs -> 0 stories
    const doc = extractDoc(buffer)
    expect(doc.status).toBe('partial')
    expect(doc.statusReason).toBe('legacy-doc-headers-footers-unsupported')
    const text = mergedSectionText(doc)
    expect(text).toContain('D2_正文')
    expect(text).toContain('D2_表格单元格甲')
    expect(text).not.toContain('D2_页眉')
  })

  it('downgrades instead of O(stories x pieces) decode when PlcfHdd story count exceeds the hard cap', () => {
    const buffer = fixture('d2-body-table-headers')
    const wordOffset = cfbStreamDataOffset(buffer, 'WordDocument')
    const tableOffset = cfbStreamDataOffset(buffer, '1Table')
    buffer.writeUInt32LE(113, wordOffset + 0x00f2) // fcPlcfHdd into the free table region
    buffer.writeUInt32LE(3980, wordOffset + 0x00f6) // 995 CPs -> 993 stories > MAX_DOC_HDD_STORIES
    buffer.fill(0, tableOffset + 113, tableOffset + 113 + 3980)
    const doc = extractDoc(buffer)
    expect(doc.status).toBe('partial')
    expect(doc.statusReason).toBe('legacy-doc-headers-footers-unsupported')
    expect(mergedSectionText(doc)).toContain('D2_正文')
  })

  it('degrades when lcbPlcfHdd is 28 (fewer than the 8-CP minimum)', () => {
    const buffer = fixture('d2-body-table-headers')
    const wordOffset = cfbStreamDataOffset(buffer, 'WordDocument')
    buffer.writeUInt32LE(28, wordOffset + 0x00f6)
    const doc = extractDoc(buffer)
    expect(doc.status).toBe('partial')
    expect(doc.statusReason).toBe('legacy-doc-headers-footers-unsupported')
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
    // The second-to-last CP only terminates the last real story ([MS-DOC]
    // Plcfhdd); the final CP is undefined and MUST be ignored.
    buffer.writeUInt32LE(0x1000, tableOffset + fcPlcfHdd + (lcbPlcfHdd / 4 - 2) * 4)
    const doc = extractDoc(buffer)
    expect(doc.status).toBe('partial')
    expect(doc.statusReason).toBe('legacy-doc-headers-footers-unsupported')
    const text = mergedSectionText(doc)
    expect(text).toContain('D2_正文')
    expect(text).toContain('D2_页眉')
    expect(text).toContain('D2_页脚')
  })

  it('ignores the undefined final PlcfHdd CP instead of slicing a phantom story', () => {
    for (const hostileLastCp of [0x1000, 0]) {
      const buffer = fixture('d2-body-table-headers')
      const wordOffset = cfbStreamDataOffset(buffer, 'WordDocument')
      const tableOffset = cfbStreamDataOffset(buffer, '1Table')
      const fcPlcfHdd = buffer.readUInt32LE(wordOffset + 0x00f2)
      const lcbPlcfHdd = buffer.readUInt32LE(wordOffset + 0x00f6)
      expect(lcbPlcfHdd).toBe(56)
      // The final CP is undefined per [MS-DOC] Plcfhdd and must never be read.
      buffer.writeUInt32LE(hostileLastCp, tableOffset + fcPlcfHdd + (lcbPlcfHdd / 4 - 1) * 4)
      const doc = extractDoc(buffer)
      expect(doc.status).toBe('indexed')
      expect(doc.statusReason).toBe('legacy-doc-file-coordinates')
      const text = mergedSectionText(doc)
      expect(text).toContain('D2_正文')
      expect(text).toContain('D2_页眉')
      expect(text).toContain('D2_页脚')
    }
  })

  it('degrades when ccpHdd = 1 and lcbPlcfHdd = 12 cannot hold the 6 separator CPs', () => {
    const buffer = fixture('d2-body-table-headers')
    const wordOffset = cfbStreamDataOffset(buffer, 'WordDocument')
    buffer.writeUInt32LE(1, wordOffset + 0x0054) // ccpHdd = 1 -> ccpHdd - 1 = 0
    buffer.writeUInt32LE(12, wordOffset + 0x00f6) // lcbPlcfHdd = 12 (< 32 bytes)
    const doc = extractDoc(buffer)
    expect(doc.status).toBe('partial')
    expect(doc.statusReason).toBe('legacy-doc-headers-footers-unsupported')
    expect(mergedSectionText(doc)).toContain('D2_正文')
  })

  it('keeps indexed status when PlcfHdd separators cover ccpHdd and header/footer stories are empty', () => {
    const buffer = fixture('d2-body-table-headers')
    const wordOffset = cfbStreamDataOffset(buffer, 'WordDocument')
    const tableOffset = cfbStreamDataOffset(buffer, '1Table')
    const fcPlcfHdd = buffer.readUInt32LE(wordOffset + 0x00f2)
    const lcbPlcfHdd = buffer.readUInt32LE(wordOffset + 0x00f6)
    expect(lcbPlcfHdd).toBe(56) // 14 CPs -> stories 0..11 + lastStoryCp + undefined sentinel
    // Stories 0..5 cover [0..14]; stories 6..11 are all empty [14..14]; lastStoryCp = 14 (ccpHdd - 1).
    buffer.writeUInt32LE(0, tableOffset + fcPlcfHdd)
    for (let cpIndex = 1; cpIndex <= 12; cpIndex += 1) {
      buffer.writeUInt32LE(14, tableOffset + fcPlcfHdd + cpIndex * 4)
    }
    buffer.writeUInt32LE(15, tableOffset + fcPlcfHdd + 13 * 4)
    const doc = extractDoc(buffer)
    expect(doc.status).toBe('indexed')
    expect(doc.statusReason).toBe('legacy-doc-file-coordinates')
    expect(mergedSectionText(doc)).toContain('D2_正文')
  })

  it('rejects piece tables that reuse one byte range beyond the expansion cap', () => {
    const pieceBytes = 4096
    const pieceCount = Math.floor((10 * 1024 * 1024 * 2) / pieceBytes) + 1
    const buffer = buildReusedPieceDoc(pieceCount, pieceBytes)
    const doc = extractDoc(buffer)
    expect(doc.status).toBe('skipped')
    expect(doc.statusReason).toBe('legacy-doc-unsupported')
    expect(doc.sections).toEqual([])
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

  it('counts maxDocTextBytes after filtering field instructions and preserves surrogate pairs and CRLF', () => {
    const raw = '\x13 HYPERLINK "https://example.com/very-long-url-1234567890" \x14短链接\x15\r'
    const linkDoc = extractDoc(buildSinglePieceDoc(Buffer.from(raw, 'utf16le'), false), 24)
    expect(linkDoc.status).toBe('indexed')
    expect(linkDoc.statusReason).toBe('legacy-doc-file-coordinates')
    expect(mergedSectionText(linkDoc).trim()).toBe('短链接')

    const astralBuffer = buildSinglePieceDoc(Buffer.from('A\r\n😀B', 'utf16le'), false)
    const exactPairDoc = extractDoc(astralBuffer, 6)
    expect(exactPairDoc.status).toBe('partial')
    expect(exactPairDoc.statusReason).toBe('text-truncated')
    expect(mergedSectionText(exactPairDoc)).toBe('A\n😀')

    const splitPairDoc = extractDoc(astralBuffer, 5)
    expect(splitPairDoc.status).toBe('partial')
    expect(splitPairDoc.statusReason).toBe('text-truncated')
    expect(mergedSectionText(splitPairDoc)).toBe('A\n')
    expect(Buffer.from(mergedSectionText(splitPairDoc), 'utf8').toString('utf8')).toBe('A\n')
  })

  it('splits a 5 MB no-newline .doc in bounded linear time', () => {
    const buffer = buildLargeCompressedDoc(0x41, 5_000_000)
    const start = performance.now()
    const doc = extractDoc(buffer, MAX_DOC_TEXT_BYTES)
    const elapsedMs = performance.now() - start
    expect(doc.status).toBe('indexed')
    expect(doc.statusReason).toBe('legacy-doc-file-coordinates')
    expect(doc.sections).toHaveLength(2_500)
    expect(doc.sections.reduce((sum, section) => sum + section.text.length, 0)).toBe(5_000_000)
    expect(elapsedMs).toBeLessThan(1_500)
  })

  it('rejects deeply nested Word field codes fail-closed without exhausting Worker heap', () => {
    const overCap = extractDoc(buildSinglePieceDoc(Buffer.alloc(65, 0x13), true))
    expect(overCap.status).toBe('skipped')
    expect(overCap.statusReason).toBe('legacy-doc-unsupported')
    expect(overCap.sections).toEqual([])

    const start = performance.now()
    const huge = extractDoc(buildLargeCompressedDoc(0x13, 1_000_000))
    const elapsedMs = performance.now() - start
    expect(huge.status).toBe('skipped')
    expect(huge.statusReason).toBe('legacy-doc-unsupported')
    expect(huge.sections).toEqual([])
    expect(elapsedMs).toBeLessThan(500)

    const nestedTen = `${'\x13 F \x14'.repeat(10)}可见${'\x15'.repeat(10)}`
    const okDoc = extractDoc(buildSinglePieceDoc(Buffer.from(nestedTen, 'utf16le'), false))
    expect(okDoc.status).toBe('indexed')
    expect(okDoc.statusReason).toBe('legacy-doc-file-coordinates')
    expect(mergedSectionText(okDoc)).toBe('可见')
  })

  it('rejects unclosed hidden body fields while preserving header-story downgrade and budget truncation', () => {
    const bodyUnclosed = extractDoc(buildSinglePieceDoc(Buffer.from('前文\x13被吞正文', 'utf16le'), false))
    expect(bodyUnclosed.status).toBe('skipped')
    expect(bodyUnclosed.statusReason).toBe('legacy-doc-unsupported')
    expect(bodyUnclosed.sections).toEqual([])

    const headerBuffer = fixture('d2-body-table-headers')
    const headerNeedle = Buffer.from('D2_页眉', 'utf16le')
    const headerAt = headerBuffer.indexOf(headerNeedle)
    expect(headerAt).toBeGreaterThanOrEqual(0)
    Buffer.from('\x13页眉隐藏 ', 'utf16le').copy(headerBuffer, headerAt)
    const headerDoc = extractDoc(headerBuffer)
    expect(headerDoc.status).toBe('partial')
    expect(headerDoc.statusReason).toBe('legacy-doc-headers-footers-unsupported')
    const headerText = mergedSectionText(headerDoc)
    expect(headerText).toContain('D2_正文')
    expect(headerText).toContain('D2_页脚')
    expect(headerText).not.toContain('页眉隐藏')

    const midFieldTruncated = extractDoc(
      buildSinglePieceDoc(Buffer.from('\x13 HYPERLINK "https://example.com" \x14超长显示文本\x15', 'utf16le'), false),
      6,
    )
    expect(midFieldTruncated.status).toBe('partial')
    expect(midFieldTruncated.statusReason).toBe('text-truncated')
    expect(mergedSectionText(midFieldTruncated)).toBe('超长')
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

  it('keeps real cells when DIMENSIONS claims a huge empty grid', () => {
    const pattern = Buffer.from([
      0x00, 0x02, 0x0e, 0x00,
      0x00, 0x00, 0x00, 0x00, 0x03, 0x00, 0x00, 0x00,
      0x00, 0x00, 0x03, 0x00, 0x00, 0x00,
    ])
    for (const [rows, cols] of [[5000, 256], [65536, 256], [1_000_000, 16_384]] as const) {
      const buffer = fixture('x1-biff8')
      const at = buffer.indexOf(pattern)
      expect(at).toBeGreaterThanOrEqual(0)
      buffer.writeUInt32LE(rows, at + 8)
      buffer.writeUInt16LE(cols, at + 14)
      const doc = extractXls(buffer, 25_000)
      expect(doc.status, `${rows}x${cols}`).toBe('indexed')
      expect(Object.hasOwn(doc, 'statusReason')).toBe(false)
      expect(doc.sections.map(section => section.locator)).toEqual([
        { kind: 'sheet', sheet: '中文表', rowStart: 1, rowEnd: 3 },
        { kind: 'sheet', sheet: '跨段表', rowStart: 1, rowEnd: 2 },
      ])
      expect(doc.sections[0]?.text).toBe('姓名\t数值\t公式缓存\n甲\t2\t4\n乙\t3\t6')
      expect(doc.sections[0]?.headerRow).toBe('姓名\t数值\t公式缓存')
      expect(doc.sections[1]?.text).toBe('跨段文本\nX1_SST_CONTINUE_中文_完整')
      expect(doc.sections[0]?.text.includes('\t\t')).toBe(false)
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

  it('classifies any SheetJS-phase failure as legacy-xls-unsupported, never extract-failed', () => {
    const XLSX = createRequire(import.meta.url)('xlsx') as typeof import('xlsx')
    const readSpy = vi.spyOn(XLSX, 'read').mockImplementation(() => {
      throw new Error('synthetic SheetJS failure')
    })
    try {
      // 预检已通过的 BIFF8 工作簿：SheetJS 惰性加载 / read / 解码 / 遍历任一阶段抛错
      // 都必须由 `.xls` 提取器局部 catch 收敛为 `legacy-xls-unsupported`。
      const doc = extractXls(fixture('x1-biff8'))
      expect(doc.status).toBe('skipped')
      expect(doc.statusReason).toBe('legacy-xls-unsupported')
      expect(doc.extractMode).toBe('none')
      expect(doc.sections).toEqual([])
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

  it('streams wide sparse rows without tab-padding col gaps or exceeding budget in headerRow', () => {
    const CFB = createRequire(import.meta.url)('cfb') as typeof import('cfb')
    const globalsBof = Buffer.alloc(16)
    globalsBof.writeUInt16LE(0x0600, 0)
    globalsBof.writeUInt16LE(0x0005, 2)
    const globalsBofRecord = biffRecord(0x0809, globalsBof)
    const boundsheetPayload = Buffer.alloc(10)
    const lbPlyPos = globalsBofRecord.byteLength + 4 + boundsheetPayload.byteLength + 4
    boundsheetPayload.writeUInt32LE(lbPlyPos, 0)
    boundsheetPayload.writeUInt16LE(0, 4) // visible worksheet
    boundsheetPayload.writeUInt8(2, 6) // cch = 2 ('S1')
    boundsheetPayload.writeUInt8(0, 7) // fHighByte = 0
    boundsheetPayload.write('S1', 8, 'ascii')
    const globals = [globalsBofRecord, biffRecord(0x0085, boundsheetPayload), biffRecord(0x000a)]

    const sheetBof = Buffer.alloc(16)
    sheetBof.writeUInt16LE(0x0600, 0)
    sheetBof.writeUInt16LE(0x0010, 2)
    const rkRecord = (row: number, col: number, intValue: number): Buffer => {
      const payload = Buffer.alloc(10)
      payload.writeUInt16LE(row, 0)
      payload.writeUInt16LE(col, 2)
      payload.writeUInt16LE(0, 4)
      payload.writeUInt32LE(((intValue << 2) | 0x02) >>> 0, 6)
      return biffRecord(0x027e, payload)
    }
    const sheetRecords: Buffer[] = [biffRecord(0x0809, sheetBof)]
    for (let row = 0; row < 200; row += 1) {
      sheetRecords.push(rkRecord(row, 0, row * 2 + 1), rkRecord(row, 16_383, row * 2 + 2))
    }
    sheetRecords.push(biffRecord(0x000a))
    const workbookStream = Buffer.concat([...globals, ...sheetRecords])
    const container = CFB.utils.cfb_new()
    CFB.utils.cfb_add(container, 'Workbook', workbookStream)
    const buffer = Buffer.from(CFB.write(container, { type: 'buffer' }))

    const doc = extractXls(buffer, 100)
    expect(doc.status).toBe('partial')
    expect(doc.statusReason).toBe('text-truncated')
    expect(doc.sections).toHaveLength(1)
    expect(doc.sections[0]?.headerRow).toBe('1\t2')
    expect(Buffer.byteLength(doc.sections[0]?.text ?? '', 'utf8')).toBeLessThanOrEqual(100)
    expect(doc.sections[0]?.text.includes('\t\t')).toBe(false)
  })

  it('extracts a 20,000 x 20 (400k-cell) .xls inside the 256 MB ExtractionPool without OOM', async () => {
    const XLSX = createRequire(import.meta.url)('xlsx') as typeof import('xlsx')
    const rows = 20_000
    const cols = 20
    const aoa: Array<Array<string | number>> = []
    for (let row = 0; row < rows; row += 1) {
      const cells: Array<string | number> = []
      for (let col = 0; col < cols; col += 1) {
        cells.push(col % 2 === 0 ? `val_${row}_${col}` : row * 100 + col)
      }
      aoa.push(cells)
    }
    const ws = XLSX.utils.aoa_to_sheet(aoa, { dense: true })
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, ws, 'Data')
    const buffer = Buffer.from(XLSX.write(wb, { bookType: 'biff8', type: 'buffer' }))

    const direct = extractXls(buffer, MAX_DOC_TEXT_BYTES)
    expect(direct.status).toBe('partial')
    expect(direct.statusReason).toBe('text-truncated')
    expect(direct.sections.length).toBeGreaterThan(0)
    expect(direct.sections[0]?.headerRow).toContain('val_0_0')
    for (const section of direct.sections) {
      expect(section.locator.kind).toBe('sheet')
      if (section.locator.kind === 'sheet') expect(section.locator.rowEnd).toBeLessThanOrEqual(6_000)
    }

    const dir = mkdtempSync(join(tmpdir(), 'kb-xls-20k-'))
    const filePath = join(dir, 'large-400k.xls')
    writeFileSync(filePath, buffer)
    const pool = createExtractionPool({ maxWorkers: 1 })
    try {
      const extracted = await pool.extractFile('xls-20k', {
        sourceRoot: dir,
        filePath,
        relPath: 'large-400k.xls',
      })
      expect(extracted.ok).toBe(true)
      if (!extracted.ok || extracted.hashOnly === true) throw new Error('expected extracted document')
      expect(extracted.doc.status).toBe('partial')
      expect(extracted.doc.statusReason).toBe('text-truncated')
      expect(extracted.chunks.length).toBeGreaterThan(0)
    } finally {
      await pool.dispose()
      rmSync(dir, { recursive: true, force: true })
    }
  }, 30_000)

  it('bounds multi-sheet BIFF8 workbooks via dynamic cumulative sheetRows', () => {
    const CFB = createRequire(import.meta.url)('cfb') as typeof import('cfb')
    const mulRkRecord = (row: number, cols: number): Buffer => {
      const payload = Buffer.alloc(6 + cols * 6)
      payload.writeUInt16LE(row, 0)
      payload.writeUInt16LE(0, 2)
      for (let col = 0; col < cols; col += 1) {
        const rkVal = row * cols + col
        payload.writeUInt16LE(0, 4 + col * 6)
        payload.writeUInt32LE(((rkVal << 2) | 0x02) >>> 0, 6 + col * 6)
      }
      payload.writeUInt16LE(cols - 1, 4 + cols * 6)
      return biffRecord(0x00bd, payload)
    }
    const globalsBofPayload = Buffer.alloc(16)
    globalsBofPayload.writeUInt16LE(0x0600, 0)
    globalsBofPayload.writeUInt16LE(0x0005, 2)
    const sheetBofPayload = Buffer.alloc(16)
    sheetBofPayload.writeUInt16LE(0x0600, 0)
    sheetBofPayload.writeUInt16LE(0x0010, 2)
    const sheetChunks: Buffer[] = [biffRecord(0x0809, sheetBofPayload)]
    for (let row = 0; row < 1_500; row += 1) sheetChunks.push(mulRkRecord(row, 20))
    sheetChunks.push(biffRecord(0x000a))
    const singleSheet = Buffer.concat(sheetChunks)

    const sheetCount = 5
    const boundSheetSize = 4 + 10
    const globalsHeaderSize = 4 + globalsBofPayload.byteLength
    const globalsEndSize = 4
    const globalsTotal = globalsHeaderSize + sheetCount * boundSheetSize + globalsEndSize
    const globalsParts: Buffer[] = [biffRecord(0x0809, globalsBofPayload)]
    for (let sheet = 0; sheet < sheetCount; sheet += 1) {
      const bsPayload = Buffer.alloc(10)
      bsPayload.writeUInt32LE(globalsTotal + sheet * singleSheet.byteLength, 0)
      bsPayload.writeUInt16LE(0, 4)
      bsPayload.writeUInt8(2, 6)
      bsPayload.writeUInt8(0, 7)
      bsPayload.write(`S${sheet + 1}`, 8, 'ascii')
      globalsParts.push(biffRecord(0x0085, bsPayload))
    }
    globalsParts.push(biffRecord(0x000a))
    const stream = Buffer.concat([
      ...globalsParts,
      ...Array.from({ length: sheetCount }, () => singleSheet),
    ])
    const container = CFB.utils.cfb_new()
    CFB.utils.cfb_add(container, 'Workbook', stream)
    const doc = extractXls(Buffer.from(CFB.write(container, { type: 'buffer' })), MAX_DOC_TEXT_BYTES)
    expect(doc.status).toBe('partial')
    expect(doc.statusReason).toBe('text-truncated')
    const sheetNames = new Set<string>()
    for (const section of doc.sections) {
      expect(section.locator.kind).toBe('sheet')
      if (section.locator.kind === 'sheet') {
        sheetNames.add(section.locator.sheet)
        expect(section.locator.rowEnd).toBeLessThanOrEqual(1_200)
      }
    }
    expect([...sheetNames]).toEqual(['S1', 'S2', 'S3', 'S4', 'S5'])
  })

  it('fails closed before XLSX.read when SST strings exceed cap or row 0 exceeds cell budget', () => {
    const CFB = createRequire(import.meta.url)('cfb') as typeof import('cfb')
    const XLSX = createRequire(import.meta.url)('xlsx') as typeof import('xlsx')
    const readSpy = vi.spyOn(XLSX, 'read')
    try {
      const globalsBof = Buffer.alloc(16)
      globalsBof.writeUInt16LE(0x0600, 0)
      globalsBof.writeUInt16LE(0x0005, 2)
      const sstFirst = Buffer.alloc(8 + 7_992)
      sstFirst.writeUInt32LE(500_001, 0)
      sstFirst.writeUInt32LE(500_001, 4)
      const continueChunks = Array.from({ length: 188 }, () => biffRecord(0x003c, Buffer.alloc(8_000)))
      const sstStream = Buffer.concat([
        biffRecord(0x0809, globalsBof),
        biffRecord(0x00fc, sstFirst),
        ...continueChunks,
        biffRecord(0x000a),
      ])
      const sstCfb = CFB.utils.cfb_new()
      CFB.utils.cfb_add(sstCfb, 'Workbook', sstStream)
      const sstDoc = extractXls(Buffer.from(CFB.write(sstCfb, { type: 'buffer' })))
      expect(sstDoc.status).toBe('skipped')
      expect(sstDoc.statusReason).toBe('legacy-xls-unsupported')

      const sheetBof = Buffer.alloc(16)
      sheetBof.writeUInt16LE(0x0600, 0)
      sheetBof.writeUInt16LE(0x0010, 2)
      const bsPayload = Buffer.alloc(10)
      bsPayload.writeUInt32LE(4 + 16 + 4 + 10 + 4, 0)
      bsPayload.writeUInt8(2, 6)
      bsPayload.write('S1', 8, 'ascii')
      const widePayload = Buffer.alloc(6 + 250 * 6)
      widePayload.writeUInt16LE(249, 4 + 250 * 6)
      const wideMulRk = biffRecord(0x00bd, widePayload)
      const row0Stream = Buffer.concat([
        biffRecord(0x0809, globalsBof),
        biffRecord(0x0085, bsPayload),
        biffRecord(0x000a),
        biffRecord(0x0809, sheetBof),
        ...Array.from({ length: 500 }, () => wideMulRk),
        biffRecord(0x000a),
      ])
      const row0Cfb = CFB.utils.cfb_new()
      CFB.utils.cfb_add(row0Cfb, 'Workbook', row0Stream)
      const row0Doc = extractXls(Buffer.from(CFB.write(row0Cfb, { type: 'buffer' })))
      expect(row0Doc.status).toBe('skipped')
      expect(row0Doc.statusReason).toBe('legacy-xls-unsupported')

      expect(readSpy).not.toHaveBeenCalled()
    } finally {
      readSpy.mockRestore()
    }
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

/* -------------------------------------------------------------------------- */
/* Legacy .ppt (current-persist traversal, plan M2-1 Task 5)                  */
/* -------------------------------------------------------------------------- */

const PPT_MAX_TEXT_BYTES = 1_000_000
const PPT_DOCUMENT = 0x03e8
const PPT_SLIDE = 0x03ee
const PPT_SLIDE_PERSIST_ATOM = 0x03f3
const PPT_TEXT_HEADER_ATOM = 0x0f9f
const PPT_TEXT_CHARS_ATOM = 0x0fa0
const PPT_TEXT_BYTES_ATOM = 0x0fa8
const PPT_SLIDE_LIST_WITH_TEXT = 0x0ff0
const PPT_USER_EDIT_ATOM = 0x0ff5
const PPT_CURRENT_USER_ATOM = 0x0ff6
const PPT_PERSIST_DIRECTORY_ATOM = 0x1772
const PPT_NORMAL_CURRENT_USER_TOKEN = 0xe391c05f
const PPT_ENCRYPTED_CURRENT_USER_TOKEN = 0xf3d1c4df

function extractPpt(buffer: Buffer, maxDocTextBytes = PPT_MAX_TEXT_BYTES) {
  return extractLegacyPptDocument({ buffer, extractConfigHash: 'legacy-ppt-spec', maxDocTextBytes })
}

/** Minimal MS-PPT record: 8-byte header (recVerInstance/recType/recLen) + payload. */
function pptRecord(type: number, payload: Buffer = Buffer.alloc(0), recVerInstance = 0): Buffer {
  const header = Buffer.alloc(8)
  header.writeUInt16LE(recVerInstance, 0)
  header.writeUInt16LE(type, 2)
  header.writeUInt32LE(payload.length, 4)
  return Buffer.concat([header, payload])
}

/** Container record: recVer = 0xF in the low nibble, `recInstance` in the high 12 bits. */
function pptContainer(type: number, children: readonly Buffer[], recInstance = 0): Buffer {
  return pptRecord(type, Buffer.concat(children), 0x000f | (recInstance << 4))
}

/** TextHeaderAtom + TextCharsAtom, mirroring how real PowerPoint stores UTF-16 text runs. */
function pptTextChars(text: string): Buffer {
  return Buffer.concat([
    pptRecord(PPT_TEXT_HEADER_ATOM, Buffer.alloc(4)),
    pptRecord(PPT_TEXT_CHARS_ATOM, Buffer.from(text, 'utf16le')),
  ])
}

/** TextHeaderAtom + TextBytesAtom (each byte is the low byte of a UTF-16 character). */
function pptTextBytes(bytes: readonly number[]): Buffer {
  return Buffer.concat([
    pptRecord(PPT_TEXT_HEADER_ATOM, Buffer.alloc(4)),
    pptRecord(PPT_TEXT_BYTES_ATOM, Buffer.from(bytes)),
  ])
}

/** MS-PPT SlidePersistAtom: persistIdRef (u32) at payload offset 0, 20-byte payload. */
function pptSlidePersistAtom(persistId: number): Buffer {
  const payload = Buffer.alloc(20)
  payload.writeUInt32LE(persistId, 0)
  payload.writeUInt32LE(0, 4)
  payload.writeUInt32LE(1, 8)
  payload.writeUInt32LE(0x100 + persistId, 12)
  return pptRecord(PPT_SLIDE_PERSIST_ATOM, payload)
}

/** CurrentUserAtom stream: `offsetToCurrentEdit` (payload +8) and the 0xE391C05F/0xF3D1C4DF token (+4). */
function pptCurrentUserStream(offsetToCurrentEdit: number, headerToken = PPT_NORMAL_CURRENT_USER_TOKEN): Buffer {
  const payload = Buffer.alloc(24)
  payload.writeUInt32LE(0x14, 0)
  payload.writeUInt32LE(headerToken >>> 0, 4)
  payload.writeUInt32LE(offsetToCurrentEdit, 8)
  payload.writeUInt16LE(0, 12) // lenUserName
  payload.writeUInt16LE(0x03f4, 14) // docFileVersion
  payload.writeUInt8(3, 16)
  payload.writeUInt8(0, 17)
  payload.writeUInt32LE(8, 20) // relVersion
  return pptRecord(PPT_CURRENT_USER_ATOM, payload)
}

/**
 * Minimal OLE2 v4 container whose streams are padded to whole 4096-byte sectors
 * (declared stream size >= miniStreamCutoffSize, so they live in the regular FAT).
 */
function buildPptContainer(streams: readonly { readonly name: string; readonly data: Buffer }[]): Buffer {
  if (streams.length === 0 || streams.length > 20) throw new Error('inline PPT container stream count out of range')
  const sectorSize = 4096
  const padded = streams.map(stream => {
    const data = Buffer.alloc(Math.max(sectorSize, Math.ceil(stream.data.length / sectorSize) * sectorSize))
    stream.data.copy(data, 0)
    return { name: stream.name, data }
  })
  const directoryEntries = padded.length + 1
  const directorySectors = Math.ceil((directoryEntries * 128) / sectorSize)
  const directorySector = 1
  const firstStreamSector = directorySector + directorySectors
  let totalStreamSectors = 0
  for (const stream of padded) totalStreamSectors += stream.data.length / sectorSize
  const totalSectors = firstStreamSector + totalStreamSectors
  if (totalSectors > sectorSize / 4) throw new Error('inline PPT container needs more than one FAT sector')

  const buffer = Buffer.alloc(sectorSize * (totalSectors + 1))
  CFB_MAGIC.copy(buffer, 0)
  buffer.writeUInt16LE(0x003e, 24)
  buffer.writeUInt16LE(4, 26)
  buffer.writeUInt16LE(0xfffe, 28)
  buffer.writeUInt16LE(12, 30)
  buffer.writeUInt16LE(6, 32)
  buffer.writeUInt32LE(1, 44)
  buffer.writeUInt32LE(directorySector, 48)
  buffer.writeUInt32LE(4096, 56)
  buffer.writeUInt32LE(END_OF_CHAIN, 60)
  buffer.writeUInt32LE(0, 64)
  buffer.writeUInt32LE(END_OF_CHAIN, 68)
  buffer.writeUInt32LE(0, 72)
  buffer.fill(0xff, 76, 512)
  buffer.writeUInt32LE(0, 76) // DIFAT[0] = FAT sector 0

  const fatOffset = sectorSize
  buffer.fill(0xff, fatOffset, fatOffset + sectorSize)
  buffer.writeUInt32LE(FAT_SECTOR, fatOffset)
  for (let index = 0; index < directorySectors; index += 1) {
    const sector = directorySector + index
    buffer.writeUInt32LE(index + 1 === directorySectors ? END_OF_CHAIN : sector + 1, fatOffset + sector * 4)
  }
  let sector = firstStreamSector
  for (const stream of padded) {
    const sectors = stream.data.length / sectorSize
    for (let index = 0; index < sectors; index += 1) {
      buffer.writeUInt32LE(index + 1 === sectors ? END_OF_CHAIN : sector + 1, fatOffset + sector * 4)
      sector += 1
    }
  }

  const directoryOffset = (directorySector + 1) * sectorSize
  writeDirectoryEntry(buffer, directoryOffset, { name: 'Root Entry', type: 5, start: END_OF_CHAIN, size: 0, child: 1 })
  let streamStart = firstStreamSector
  padded.forEach((stream, index) => {
    writeDirectoryEntry(buffer, directoryOffset + (index + 1) * 128, {
      name: stream.name,
      type: 2,
      start: streamStart,
      size: stream.data.length,
      ...(index + 1 < padded.length ? { right: index + 2 } : {}),
    })
    stream.data.copy(buffer, (streamStart + 1) * sectorSize)
    streamStart += stream.data.length / sectorSize
  })
  return buffer
}

interface PptInlineObject {
  readonly persistId: number
  readonly record: Buffer
}

/** PersistDirectoryAtom payload: one `cPersist === 1` entry per object, or one grouped entry. */
function pptPersistDirectory(placed: readonly { readonly persistId: number; readonly offset: number }[], grouped: boolean): Buffer {
  if (!grouped) {
    const payload = Buffer.alloc(placed.length * 8)
    placed.forEach((entry, index) => {
      payload.writeUInt32LE((entry.persistId & 0x000f_ffff) | (1 << 20), index * 8)
      payload.writeUInt32LE(entry.offset, index * 8 + 4)
    })
    return pptRecord(PPT_PERSIST_DIRECTORY_ATOM, payload)
  }
  const sorted = [...placed].sort((left, right) => left.persistId - right.persistId)
  const first = sorted[0]
  if (first === undefined) throw new Error('grouped persist directory requires at least one object')
  sorted.forEach((entry, index) => {
    if (entry.persistId !== first.persistId + index) throw new Error('grouped persist ids must be consecutive')
  })
  const payload = Buffer.alloc(4 + sorted.length * 4)
  payload.writeUInt32LE((first.persistId & 0x000f_ffff) | (sorted.length << 20), 0)
  sorted.forEach((entry, index) => payload.writeUInt32LE(entry.offset, 4 + index * 4))
  return pptRecord(PPT_PERSIST_DIRECTORY_ATOM, payload)
}

/**
 * Current-persist stream: objects at their persist offsets, then the current
 * PersistDirectoryAtom and UserEditAtom. No historical atoms are chained.
 */
function buildPptInlineLayout(options: {
  readonly prefix?: Buffer
  readonly objects: readonly PptInlineObject[]
  readonly groupedPersistEntries?: boolean
  readonly docPersistId?: number
  readonly offsetLastEdit?: number
  readonly encryptSessionPersistIdRef?: number
}): { readonly bytes: Buffer; readonly userEditOffset: number } {
  const prefix = options.prefix ?? Buffer.alloc(0)
  let cursor = prefix.length
  const placed: { persistId: number; offset: number }[] = []
  for (const object of options.objects) {
    placed.push({ persistId: object.persistId, offset: cursor })
    cursor += object.record.length
  }
  const persistObjects = Buffer.concat([prefix, ...options.objects.map(object => object.record)])
  const persistOffset = persistObjects.length
  const persistRecord = pptPersistDirectory(placed, options.groupedPersistEntries === true)
  const userEditOffset = persistOffset + persistRecord.length
  const encryptRef = options.encryptSessionPersistIdRef
  const payload = Buffer.alloc(encryptRef === undefined ? 28 : 32)
  payload.writeUInt32LE(0x100, 0) // lastSlideIdRef
  payload.writeUInt16LE(0, 4)
  payload.writeUInt8(0, 6)
  payload.writeUInt8(3, 7)
  payload.writeUInt32LE(options.offsetLastEdit ?? 0, 8)
  payload.writeUInt32LE(persistOffset, 12)
  payload.writeUInt32LE(options.docPersistId ?? 1, 16)
  payload.writeUInt32LE(Math.max(4, ...placed.map(entry => entry.persistId)) + 1, 20)
  payload.writeUInt16LE(1, 24) // lastView
  if (encryptRef !== undefined) payload.writeUInt32LE(encryptRef, 28)
  return {
    bytes: Buffer.concat([persistObjects, persistRecord, pptRecord(PPT_USER_EDIT_ATOM, payload)]),
    userEditOffset,
  }
}

/** One document + one SlideListWithText (default `recInstance === 0`) + one referenced Slide. */
function buildSingleSlidePpt(options: {
  readonly placeholderTexts?: readonly string[]
  readonly slideAtoms?: readonly Buffer[]
  readonly slideContainers?: readonly Buffer[]
  readonly listInstance?: number
  readonly documentPersistId?: number
  readonly slidePersistId?: number
  readonly groupedPersistEntries?: boolean
  readonly currentUserToken?: number
  readonly encryptSessionPersistIdRef?: number
}): Buffer {
  const documentPersistId = options.documentPersistId ?? 1
  const slidePersistId = options.slidePersistId ?? 2
  const slideList = pptContainer(PPT_SLIDE_LIST_WITH_TEXT, [
    pptSlidePersistAtom(slidePersistId),
    ...(options.placeholderTexts ?? []).map(pptTextChars),
  ], options.listInstance ?? 0)
  const document = pptContainer(PPT_DOCUMENT, [slideList])
  const slide = pptContainer(PPT_SLIDE, [...(options.slideContainers ?? []), ...(options.slideAtoms ?? [])])
  const layout = buildPptInlineLayout({
    objects: [
      { persistId: documentPersistId, record: document },
      { persistId: slidePersistId, record: slide },
    ],
    docPersistId: documentPersistId,
    ...(options.groupedPersistEntries === undefined ? {} : { groupedPersistEntries: options.groupedPersistEntries }),
    ...(options.encryptSessionPersistIdRef === undefined
      ? {}
      : { encryptSessionPersistIdRef: options.encryptSessionPersistIdRef }),
  })
  return buildPptContainer([
    {
      name: 'Current User',
      data: pptCurrentUserStream(layout.userEditOffset, options.currentUserToken),
    },
    { name: 'PowerPoint Document', data: layout.bytes },
  ])
}

describe('legacy .ppt extractor', () => {
  it('P1: indexes both current slides with per-slide SlideListWithText/Slide dedupe', () => {
    const doc = extractPpt(fixture('p1-current-slides'))
    expect(doc.format).toBe('ppt')
    expect(doc.extractMode).toBe('text')
    expect(doc.extractConfigHash).toBe('legacy-ppt-spec')
    expect(doc.status).toBe('indexed')
    expect(Object.hasOwn(doc, 'statusReason')).toBe(false)
    expect(doc.sections.map(section => section.locator)).toEqual([
      { kind: 'slide', slide: 1 },
      { kind: 'slide', slide: 2 },
    ])
    // The fixture stores identical text in the SlideListWithText placeholder and
    // the Slide (0x03EE) subtree, so both pages must appear exactly once.
    expect(doc.sections.map(section => section.text)).toEqual(['P1_第一页_中文', 'P1_第二页_当前文本'])
    const merged = doc.sections.map(section => section.text).join('\n')
    expect(merged.match(/P1_第一页_中文/gu)).toHaveLength(1)
    expect(merged.match(/P1_第二页_当前文本/gu)).toHaveLength(1)
  })

  it('rejects a SlideListWithText that repeats one slide offset', () => {
    const slidePersistId = 2
    const slideList = pptContainer(PPT_SLIDE_LIST_WITH_TEXT, [
      pptSlidePersistAtom(slidePersistId),
      pptTextChars('只应出现一次'),
      pptSlidePersistAtom(slidePersistId),
    ])
    const document = pptContainer(PPT_DOCUMENT, [slideList])
    const slide = pptContainer(PPT_SLIDE, [pptTextChars('只应出现一次')])
    const layout = buildPptInlineLayout({
      objects: [
        { persistId: 1, record: document },
        { persistId: slidePersistId, record: slide },
      ],
      docPersistId: 1,
    })
    const buffer = buildPptContainer([
      { name: 'Current User', data: pptCurrentUserStream(layout.userEditOffset) },
      { name: 'PowerPoint Document', data: layout.bytes },
    ])
    expect(preflightOle2Container(buffer)).toEqual({ ok: true })
    const doc = extractPpt(buffer)
    expect(doc.status).toBe('skipped')
    expect(doc.statusReason).toBe('legacy-ppt-incremental-unsupported')
    expect(doc.sections).toEqual([])
  })

  it('extracts SlideListWithText placeholder atoms when the Slide subtree carries no text', () => {
    const buffer = buildSingleSlidePpt({ placeholderTexts: ['占位标题', '占位正文'] })
    expect(preflightOle2Container(buffer)).toEqual({ ok: true })
    const doc = extractPpt(buffer)
    expect(doc.status).toBe('indexed')
    expect(doc.sections).toHaveLength(1)
    expect(doc.sections[0]?.locator).toEqual({ kind: 'slide', slide: 1 })
    expect(doc.sections[0]?.text).toBe('占位标题\n占位正文')
  })

  it('keeps a distinct placeholder title and Slide textbox text in order', () => {
    const buffer = buildSingleSlidePpt({
      placeholderTexts: ['主标题'],
      slideAtoms: [pptTextChars('补充框')],
    })
    expect(preflightOle2Container(buffer)).toEqual({ ok: true })
    const doc = extractPpt(buffer)
    expect(doc.status).toBe('indexed')
    expect(doc.sections).toHaveLength(1)
    expect(doc.sections[0]?.text).toBe('主标题\n补充框')
  })

  it('ignores SlideListWithText lists whose recInstance is not 0 (notes/master lists)', () => {
    const normalList = pptContainer(PPT_SLIDE_LIST_WITH_TEXT, [
      pptSlidePersistAtom(2),
      pptTextChars('正文占位'),
    ], 0)
    const notesList = pptContainer(PPT_SLIDE_LIST_WITH_TEXT, [
      pptSlidePersistAtom(3),
      pptTextChars('备注占位_不应并入'),
    ], 1)
    const document = pptContainer(PPT_DOCUMENT, [normalList, notesList])
    const normalSlide = pptContainer(PPT_SLIDE, [pptTextChars('正文文本框')])
    const notesSlide = pptContainer(PPT_SLIDE, [pptTextChars('备注文本框_不应并入')])
    const layout = buildPptInlineLayout({
      objects: [
        { persistId: 1, record: document },
        { persistId: 2, record: normalSlide },
        { persistId: 3, record: notesSlide },
      ],
    })
    const buffer = buildPptContainer([
      { name: 'Current User', data: pptCurrentUserStream(layout.userEditOffset) },
      { name: 'PowerPoint Document', data: layout.bytes },
    ])
    expect(preflightOle2Container(buffer)).toEqual({ ok: true })
    const doc = extractPpt(buffer)
    expect(doc.status).toBe('indexed')
    expect(doc.sections).toHaveLength(1)
    expect(doc.sections[0]?.locator).toEqual({ kind: 'slide', slide: 1 })
    expect(doc.sections[0]?.text).toBe('正文占位\n正文文本框')
    expect(doc.sections[0]?.text).not.toContain('备注')
  })

  it('P2: refuses an incremental-save chain instead of resurrecting deleted slides', () => {
    const doc = extractPpt(fixture('p2-incremental-deleted-slide'))
    expect(doc.status).toBe('skipped')
    expect(doc.statusReason).toBe('legacy-ppt-incremental-unsupported')
    expect(doc.extractMode).toBe('none')
    expect(doc.sections).toEqual([])
    expect(JSON.stringify(doc)).not.toContain('P2_已删除幻灯片_SENTINEL')
  })

  it('collects no text from historical top-level atoms outside the current persist directory', () => {
    // A historical DocumentContainer/Slide pair whose slide lists reference a
    // persist id absent from the current directory sits before the current
    // objects. The offset-0 boundary scan walks these records, but neither the
    // scan nor the traversal may collect their text or follow their references.
    const historicalDocument = pptContainer(PPT_DOCUMENT, [
      pptContainer(PPT_SLIDE_LIST_WITH_TEXT, [
        pptSlidePersistAtom(99),
        pptTextChars('历史文档_SENTINEL'),
      ]),
    ])
    const historicalSlide = pptContainer(PPT_SLIDE, [pptTextChars('历史幻灯片_SENTINEL')])
    const prefix = Buffer.concat([historicalDocument, historicalSlide])
    const currentDocument = pptContainer(PPT_DOCUMENT, [
      pptContainer(PPT_SLIDE_LIST_WITH_TEXT, [
        pptSlidePersistAtom(2),
        pptTextChars('当前占位'),
      ]),
    ])
    const currentSlide = pptContainer(PPT_SLIDE, [pptTextChars('当前文本框')])
    const layout = buildPptInlineLayout({
      prefix,
      objects: [
        { persistId: 1, record: currentDocument },
        { persistId: 2, record: currentSlide },
      ],
    })
    const buffer = buildPptContainer([
      { name: 'Current User', data: pptCurrentUserStream(layout.userEditOffset) },
      { name: 'PowerPoint Document', data: layout.bytes },
    ])
    expect(preflightOle2Container(buffer)).toEqual({ ok: true })
    const doc = extractPpt(buffer)
    expect(doc.status).toBe('indexed')
    expect(doc.sections).toHaveLength(1)
    expect(doc.sections[0]?.text).toBe('当前占位\n当前文本框')
    expect(JSON.stringify(doc)).not.toContain('SENTINEL')
  })

  it('follows the dynamic docPersistIdRef instead of hardcoding persist id 1', () => {
    const buffer = buildSingleSlidePpt({
      placeholderTexts: ['动态标题占位'],
      slideAtoms: [pptTextChars('动态文本框')],
      documentPersistId: 5,
      slidePersistId: 6,
    })
    expect(preflightOle2Container(buffer)).toEqual({ ok: true })
    const doc = extractPpt(buffer)
    expect(doc.status).toBe('indexed')
    expect(doc.sections).toHaveLength(1)
    expect(doc.sections[0]?.locator).toEqual({ kind: 'slide', slide: 1 })
    expect(doc.sections[0]?.text).toBe('动态标题占位\n动态文本框')
  })

  it('decodes one PersistDirectoryAtom entry covering consecutive ids (cPersist >= 2)', () => {
    const slideList = pptContainer(PPT_SLIDE_LIST_WITH_TEXT, [
      pptSlidePersistAtom(2),
      pptTextChars('第一页占位'),
      pptSlidePersistAtom(3),
      pptTextChars('第二页占位'),
    ])
    const document = pptContainer(PPT_DOCUMENT, [slideList])
    const firstSlide = pptContainer(PPT_SLIDE, [pptTextChars('第一页文本框')])
    const secondSlide = pptContainer(PPT_SLIDE, [pptTextChars('第二页文本框')])
    const layout = buildPptInlineLayout({
      objects: [
        { persistId: 1, record: document },
        { persistId: 2, record: firstSlide },
        { persistId: 3, record: secondSlide },
      ],
      groupedPersistEntries: true,
    })
    const buffer = buildPptContainer([
      { name: 'Current User', data: pptCurrentUserStream(layout.userEditOffset) },
      { name: 'PowerPoint Document', data: layout.bytes },
    ])
    expect(preflightOle2Container(buffer)).toEqual({ ok: true })
    const doc = extractPpt(buffer)
    expect(doc.status).toBe('indexed')
    expect(doc.sections.map(section => section.locator)).toEqual([
      { kind: 'slide', slide: 1 },
      { kind: 'slide', slide: 2 },
    ])
    expect(doc.sections.map(section => section.text)).toEqual([
      '第一页占位\n第一页文本框',
      '第二页占位\n第二页文本框',
    ])
  })

  it('normalizes paragraph and vertical-tab breaks inside a text atom', () => {
    const buffer = buildSingleSlidePpt({ slideAtoms: [pptTextChars('第一段\r第二段\u000b第三段')] })
    expect(preflightOle2Container(buffer)).toEqual({ ok: true })
    const doc = extractPpt(buffer)
    expect(doc.status).toBe('indexed')
    expect(doc.sections[0]?.text).toBe('第一段\n第二段\n第三段')
  })

  it('widens TextBytesAtom bytes to UTF-16 with a zero high byte', () => {
    const buffer = buildSingleSlidePpt({ slideAtoms: [pptTextBytes([0x50, 0x54, 0xe9])] })
    expect(preflightOle2Container(buffer)).toEqual({ ok: true })
    const doc = extractPpt(buffer)
    expect(doc.status).toBe('indexed')
    expect(doc.sections).toHaveLength(1)
    const expected = `PT${String.fromCharCode(0xe9)}`
    expect(doc.sections[0]?.text).toBe(expected)
    expect(Buffer.byteLength(expected, 'utf8')).toBe(4)
  })

  it('P3-encrypted-ppt: classifies the encrypted fixture as encrypted', () => {
    const doc = extractPpt(fixture('p3-encrypted-ppt'))
    expect(doc.status).toBe('skipped')
    expect(doc.statusReason).toBe('encrypted')
    expect(doc.extractMode).toBe('none')
    expect(doc.sections).toEqual([])
    expect(JSON.stringify(doc)).not.toContain('P3_加密占位文本')
  })

  it('classifies an EncryptionInfo/EncryptedPackage-only OLE2 as encrypted without a PowerPoint Document stream', () => {
    const buffer = buildPptContainer([
      { name: 'EncryptionInfo', data: Buffer.from([0x04, 0x00, 0x02, 0x00]) },
      { name: 'EncryptedPackage', data: Buffer.from([0x01, 0x00, 0x00, 0x00]) },
    ])
    expect(preflightOle2Container(buffer)).toEqual({ ok: true })
    const doc = extractPpt(buffer)
    expect(doc.status).toBe('skipped')
    expect(doc.statusReason).toBe('encrypted')
    expect(doc.sections).toEqual([])
  })

  it('classifies CurrentUserAtom.headerToken 0xF3D1C4DF as encrypted without any encryption stream', () => {
    const buffer = buildSingleSlidePpt({
      placeholderTexts: ['令牌加密占位'],
      currentUserToken: PPT_ENCRYPTED_CURRENT_USER_TOKEN,
    })
    expect(preflightOle2Container(buffer)).toEqual({ ok: true })
    const doc = extractPpt(buffer)
    expect(doc.status).toBe('skipped')
    expect(doc.statusReason).toBe('encrypted')
    expect(doc.sections).toEqual([])
  })

  it('classifies UserEditAtom.encryptSessionPersistIdRef !== 0 as encrypted without any encryption stream', () => {
    const buffer = buildSingleSlidePpt({
      placeholderTexts: ['会话加密占位'],
      encryptSessionPersistIdRef: 9,
    })
    expect(preflightOle2Container(buffer)).toEqual({ ok: true })
    const doc = extractPpt(buffer)
    expect(doc.status).toBe('skipped')
    expect(doc.statusReason).toBe('encrypted')
    expect(doc.sections).toEqual([])
  })

  it.each(['p3-corrupt-ole2-ppt', 'r1-ppt-sector-loop', 'r1-ppt-sector-overlap'] as const)(
    'classifies corrupt OLE2 fixture %s as corrupt-ole2',
    id => {
      const doc = extractPpt(fixture(id))
      expect(doc.status).toBe('skipped')
      expect(doc.statusReason).toBe('corrupt-ole2')
      expect(doc.extractMode).toBe('none')
      expect(doc.sections).toEqual([])
    },
  )

  it('R1-ppt-oversized-record: rejects the oversized record header at stream offset 0', () => {
    const doc = extractPpt(fixture('r1-ppt-oversized-record'))
    expect(doc.status).toBe('skipped')
    expect(doc.statusReason).toBe('legacy-ppt-unsupported')
    expect(doc.extractMode).toBe('none')
    expect(doc.sections).toEqual([])
  })

  it('returns legacy-ppt-unsupported when the Current User stream is absent', () => {
    const layout = buildPptInlineLayout({
      objects: [
        { persistId: 1, record: pptContainer(PPT_DOCUMENT, []) },
      ],
    })
    const buffer = buildPptContainer([{ name: 'PowerPoint Document', data: layout.bytes }])
    expect(preflightOle2Container(buffer)).toEqual({ ok: true })
    const doc = extractPpt(buffer)
    expect(doc.status).toBe('skipped')
    expect(doc.statusReason).toBe('legacy-ppt-unsupported')
    expect(doc.sections).toEqual([])
  })

  it('returns legacy-ppt-unsupported (not container-mismatch) for legal OLE2 without a PowerPoint Document stream', () => {
    const buffer = buildPptContainer([
      { name: 'Current User', data: pptCurrentUserStream(0) },
      { name: 'Data', data: Buffer.from('NOT_A_PPT_STREAM') },
    ])
    expect(preflightOle2Container(buffer)).toEqual({ ok: true })
    const doc = extractPpt(buffer)
    expect(doc.status).toBe('skipped')
    expect(doc.statusReason).toBe('legacy-ppt-unsupported')
    expect(doc.sections).toEqual([])
  })

  it('fails closed when container nesting exceeds MAX_PPT_DEPTH (32)', () => {
    let nested = pptTextChars('深度越界文本')
    for (let depth = 0; depth < 40; depth += 1) nested = pptContainer(0x040c, [nested])
    const buffer = buildSingleSlidePpt({ slideContainers: [nested] })
    expect(preflightOle2Container(buffer)).toEqual({ ok: true })
    const doc = extractPpt(buffer)
    expect(doc.status).toBe('skipped')
    expect(doc.statusReason).toBe('legacy-ppt-unsupported')
    expect(doc.sections).toEqual([])
  })

  it('truncates slide sections at maxDocTextBytes while keeping slide locators', () => {
    const doc = extractPpt(fixture('p1-current-slides'), 24)
    expect(doc.status).toBe('partial')
    expect(doc.statusReason).toBe('text-truncated')
    expect(doc.extractMode).toBe('text')
    expect(doc.sections.map(section => section.locator)).toEqual([
      { kind: 'slide', slide: 1 },
      { kind: 'slide', slide: 2 },
    ])
    expect(doc.sections[0]?.text).toBe('P1_第一页_中文')
    expect(doc.sections[1]?.text).toBe('P1_')
    const totalBytes = doc.sections.reduce((sum, section) => sum + Buffer.byteLength(section.text, 'utf8'), 0)
    expect(totalBytes).toBeLessThanOrEqual(24)
    expect(totalBytes).toBeGreaterThan(20)
  })

  it('reports text-truncated when slide 1 hits exact byte budget and slide 2 follows', () => {
    const exactSlide1Bytes = Buffer.byteLength('P1_第一页_中文', 'utf8')
    expect(exactSlide1Bytes).toBe(19)
    const doc = extractPpt(fixture('p1-current-slides'), exactSlide1Bytes)
    expect(doc.status).toBe('partial')
    expect(doc.statusReason).toBe('text-truncated')
    expect(doc.sections).toHaveLength(1)
    expect(doc.sections[0]?.locator).toEqual({ kind: 'slide', slide: 1 })
    expect(doc.sections[0]?.text).toBe('P1_第一页_中文')
  })
})

/* -------------------------------------------------------------------------- */
/* M2-1 Task 6: 30-sample manifest matrix, 13-reason coverage, fingerprint     */
/* -------------------------------------------------------------------------- */

interface LegacyOfficeManifestLocatorFile {
  readonly kind: 'file'
}

interface LegacyOfficeManifestLocatorSheet {
  readonly kind: 'sheet'
  readonly sheet: string
  readonly rowStart: number
  readonly rowEnd: number
}

interface LegacyOfficeManifestLocatorSlide {
  readonly kind: 'slide'
  readonly slide: number
}

type LegacyOfficeManifestLocator =
  | LegacyOfficeManifestLocatorFile
  | LegacyOfficeManifestLocatorSheet
  | LegacyOfficeManifestLocatorSlide

/** `oneOf` 分支（D3 / P2 / X2）只保留 M2-0 `run.mjs` 使用过的字段。 */
interface LegacyOfficeManifestOutcome {
  readonly status?: 'indexed' | 'partial' | 'skipped' | 'error'
  readonly statusReason?: string | null
  readonly sections?: readonly unknown[]
  readonly locator?: LegacyOfficeManifestLocator | readonly LegacyOfficeManifestLocator[] | null
  readonly evidence?: string
  readonly oneOf?: readonly LegacyOfficeManifestOutcome[]
}

interface LegacyOfficeManifestSample {
  readonly id: string
  readonly classId: string
  readonly caseId?: string
  readonly format: 'doc' | 'xls' | 'ppt'
  readonly path: string
  readonly generator: string
  readonly requiredText: readonly string[]
  readonly forbiddenText: readonly string[]
  readonly locator: LegacyOfficeManifestLocator | readonly LegacyOfficeManifestLocator[] | null
  readonly sha256: string
  readonly expectedByCandidate: Record<string, LegacyOfficeManifestOutcome | undefined>
}

interface LegacyOfficeManifestFile {
  readonly schema: string
  readonly samples: readonly LegacyOfficeManifestSample[]
}

/** 测试侧最小结构契约：同时接受 `extractFromBuffer` 结果与 Worker 回传的 `doc`。 */
interface LegacyOfficeDocumentShape {
  readonly format: string
  readonly status: 'indexed' | 'partial' | 'skipped' | 'error'
  readonly statusReason?: string
  readonly sections: readonly {
    readonly headingPath?: string
    readonly locator: unknown
    readonly text: string
  }[]
}

const LEGACY_OFFICE_MANIFEST = JSON.parse(
  readFileSync(new URL('../fixtures/knowledge/legacy-office/manifest.json', import.meta.url), 'utf8'),
) as LegacyOfficeManifestFile

/** 每个格式在 M2-0 锁定的选定候选（manifest `expectedByCandidate` 键）。 */
const LEGACY_OFFICE_SELECTED_CANDIDATE: Record<LegacyOfficeManifestSample['format'], string> = {
  doc: 'doc-cfb-clx-pcd',
  xls: 'xls-sheetjs-0-20-3',
  ppt: 'ppt-cfb-current-persist',
}

/** 四个样本由收窄断言覆盖（D3 / P2 fail-closed、X2 BIFF5 codepage、X3 生产分批截断）。 */
const LEGACY_OFFICE_NARROWED_SAMPLE_IDS: ReadonlySet<string> = new Set([
  'D3',
  'P2',
  'X2',
  'X3-text-limit',
])

const legacyOfficeTempDirs: string[] = []

function makeLegacyOfficeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  legacyOfficeTempDirs.push(dir)
  return dir
}

function sha256HexOf(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex')
}

function isManifestLocatorArray(
  value: LegacyOfficeManifestLocator | readonly LegacyOfficeManifestLocator[],
): value is readonly LegacyOfficeManifestLocator[] {
  return Array.isArray(value)
}

function selectedOutcomeFor(sample: LegacyOfficeManifestSample): LegacyOfficeManifestOutcome {
  const outcome = sample.expectedByCandidate[LEGACY_OFFICE_SELECTED_CANDIDATE[sample.format]]
  if (outcome === undefined) {
    throw new Error(`manifest sample ${sample.id} lacks its selected candidate outcome`)
  }
  return outcome
}

/** 全部 30 个样本共用的正文契约：requiredText / forbiddenText / 成功 `.doc` 坐标披露。 */
function assertLegacyOfficeSampleText(
  sample: LegacyOfficeManifestSample,
  doc: LegacyOfficeDocumentShape,
  label: string,
): void {
  expect(doc.format, `${label}: format`).toBe(sample.format)
  // 与 M2-0 `run.mjs` 一致：可见正文连同 section 标题路径（表格名）一起参与文本比对。
  const contentText = [
    doc.sections.map(section => section.text).join('\n'),
    doc.sections.map(section => section.headingPath ?? '').join('\n'),
  ].join('\n')
  // requiredText 只对非 skipped 结果成立（D3/P2 的收窄分支按设计无正文）。
  if (doc.status !== 'skipped') {
    for (const required of sample.requiredText) {
      expect(contentText, `${label}: requiredText ${required}`).toContain(required)
    }
  }
  for (const forbidden of sample.forbiddenText) {
    expect(contentText, `${label}: forbiddenText ${forbidden}`).not.toContain(forbidden)
  }
  if (sample.format === 'doc' && doc.status === 'indexed') {
    expect(doc.statusReason, `${label}: successful .doc must disclose file coordinates`)
      .toBe('legacy-doc-file-coordinates')
  }
}

/**
 * 非收窄样本精确命中 manifest 选定候选：status / statusReason（`null` 规范化为属性缺省）、
 * sections、locator 与 ran.mjs 相同的包含语义（对象期望只需实际数组中至少一项深度相等）。
 */
function assertLegacyOfficeOutcome(
  sample: LegacyOfficeManifestSample,
  expectation: LegacyOfficeManifestOutcome,
  doc: LegacyOfficeDocumentShape,
  label: string,
): void {
  expect(doc.status, `${label}: status`).toBe(expectation.status)
  const expectedReason = expectation.statusReason ?? undefined
  if (expectedReason === undefined) {
    expect(Object.hasOwn(doc, 'statusReason'), `${label}: statusReason must be absent`).toBe(false)
  } else {
    expect(Object.hasOwn(doc, 'statusReason'), `${label}: statusReason must be present`).toBe(true)
    expect(doc.statusReason, `${label}: statusReason`).toBe(expectedReason)
  }
  if (expectation.sections !== undefined) {
    expect(doc.sections.length, `${label}: sections length`).toBe(expectation.sections.length)
  }
  const expectedLocator = expectation.locator !== undefined ? expectation.locator : sample.locator
  if (expectedLocator === null) {
    expect(doc.sections, `${label}: skipped sample has no sections or locators`).toEqual([])
    return
  }
  const locators = doc.sections.map(section => section.locator)
  if (isManifestLocatorArray(expectedLocator)) {
    expect(locators, `${label}: locator array`).toEqual([...expectedLocator])
    return
  }
  expect(
    locators.some(locator => isDeepStrictEqual(locator, expectedLocator)),
    `${label}: locator containment ${JSON.stringify(expectedLocator)}`,
  ).toBe(true)
}

function requireSheetLocator(
  locator: unknown,
  label: string,
): { readonly sheet: string; readonly rowStart: number; readonly rowEnd: number } {
  const record = typeof locator === 'object' && locator !== null ? locator as Record<string, unknown> : undefined
  if (record === undefined || record['kind'] !== 'sheet') {
    throw new Error(`${label}: expected a sheet locator, got ${JSON.stringify(locator)}`)
  }
  const sheet = record['sheet']
  const rowStart = record['rowStart']
  const rowEnd = record['rowEnd']
  if (typeof sheet !== 'string' || typeof rowStart !== 'number' || typeof rowEnd !== 'number') {
    throw new Error(`${label}: malformed sheet locator ${JSON.stringify(locator)}`)
  }
  return { sheet, rowStart, rowEnd }
}

/**
 * `X3-text-limit` 的生产契约：按 200 行分批且流式早停，不再是 M2-0 spike 单表到第
 * 1400 行；坐标仍严格 `{ kind: 'sheet', sheet: '文本上限', 1..1400 }` 且单调不重叠。
 */
function assertX3TextLimitNarrowed(doc: LegacyOfficeDocumentShape, label: string): void {
  expect(doc.status, `${label}: status`).toBe('partial')
  expect(doc.statusReason, `${label}: statusReason`).toBe('text-truncated')
  expect(doc.sections.length, `${label}: non-empty sections`).toBeGreaterThan(0)
  expect(
    doc.sections.map(section => section.text).join('\n'),
    `${label}: X3_TEXT_LIMIT_ required text`,
  ).toContain('X3_TEXT_LIMIT_')
  let totalBytes = 0
  let previousRowEnd = 0
  doc.sections.forEach((section, index) => {
    const { sheet, rowStart, rowEnd } = requireSheetLocator(section.locator, `${label}: section ${String(index)}`)
    expect(sheet, `${label}: section ${String(index)} sheet`).toBe('文本上限')
    expect(rowStart, `${label}: section ${String(index)} rowStart`).toBeGreaterThanOrEqual(1)
    expect(rowEnd, `${label}: section ${String(index)} rowEnd`).toBeGreaterThanOrEqual(rowStart)
    expect(rowEnd, `${label}: section ${String(index)} rowEnd`).toBeLessThanOrEqual(1400)
    expect(rowEnd - rowStart + 1, `${label}: section ${String(index)} spans at most 200 rows`).toBeLessThanOrEqual(200)
    if (index === 0) expect(rowStart, `${label}: first section starts at row 1`).toBe(1)
    expect(rowStart, `${label}: section ${String(index)} must not overlap the previous range`)
      .toBeGreaterThan(previousRowEnd)
    previousRowEnd = rowEnd
    totalBytes += Buffer.byteLength(section.text, 'utf8')
  })
  expect(totalBytes, `${label}: total UTF-8 bytes`).toBeLessThanOrEqual(MAX_DOC_TEXT_BYTES)
}

/** 依样本 ID 分派收窄断言；其余 26 个样本走 manifest 精确比对。 */
function assertLegacyOfficeSampleOutcome(
  sample: LegacyOfficeManifestSample,
  doc: LegacyOfficeDocumentShape,
  label: string,
): void {
  if (sample.id === 'D3') {
    expect(doc.status, `${label}: D3 status`).toBe('skipped')
    expect(doc.statusReason, `${label}: D3 statusReason`).toBe('legacy-doc-fastsave-unsupported')
    expect(doc.sections, `${label}: D3 sections`).toEqual([])
  } else if (sample.id === 'P2') {
    expect(doc.status, `${label}: P2 status`).toBe('skipped')
    expect(doc.statusReason, `${label}: P2 statusReason`).toBe('legacy-ppt-incremental-unsupported')
    expect(doc.sections, `${label}: P2 sections`).toEqual([])
  } else if (sample.id === 'X2') {
    // BIFF5 codepage 936 已实测锁定：不再放宽为 oneOf 中的 skipped。
    expect(doc.status, `${label}: X2 status`).toBe('indexed')
    expect(Object.hasOwn(doc, 'statusReason'), `${label}: X2 statusReason must be absent`).toBe(false)
    expect(
      doc.sections.some(section => isDeepStrictEqual(section.locator, {
        kind: 'sheet',
        sheet: '旧版中文',
        rowStart: 1,
        rowEnd: 2,
      })),
      `${label}: X2 sheet locator`,
    ).toBe(true)
  } else if (sample.id === 'X3-text-limit') {
    assertX3TextLimitNarrowed(doc, label)
  } else {
    assertLegacyOfficeOutcome(sample, selectedOutcomeFor(sample), doc, label)
  }
  if (sample.id === 'X1' || sample.id === 'X2' || sample.id === 'P1') {
    expect(Object.hasOwn(doc, 'statusReason'), `${label}: successful sample keeps statusReason absent`).toBe(false)
  }
}

describe('legacy Office 30-sample manifest matrix (M2-1 Task 6)', () => {
  afterEach(() => {
    for (const dir of legacyOfficeTempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
  })

  const samples = LEGACY_OFFICE_MANIFEST.samples

  it('locks 30 unique manifest samples and the four narrowed sample ids', () => {
    expect(samples).toHaveLength(30)
    expect(new Set(samples.map(sample => sample.id)).size).toBe(30)
    expect(samples.filter(sample => LEGACY_OFFICE_NARROWED_SAMPLE_IDS.has(sample.id)).map(sample => sample.id).sort())
      .toEqual(['D3', 'P2', 'X2', 'X3-text-limit'])
  })

  it('matches manifest status/statusReason/text/locator/sha256 for all 30 samples via extractFromBuffer', async () => {
    for (const sample of samples) {
      const label = `extractFromBuffer ${sample.id}`
      const bytes = generateLegacyOfficeFixture(sample.generator)
      expect(sha256HexOf(bytes), `${label}: generator sha256`).toBe(sample.sha256)
      const doc = await extractFromBuffer({ buffer: bytes, ext: `.${sample.format}` })
      expect(doc.extractConfigHash, `${label}: extractConfigHash`).toBe(computeExtractConfigHash())
      assertLegacyOfficeSampleText(sample, doc, label)
      assertLegacyOfficeSampleOutcome(sample, doc, label)
    }
  }, 120_000)

  it('matches manifest status/statusReason/text/locator/sha256 for all 30 samples through a real ExtractionPool worker', async () => {
    const sourceDir = makeLegacyOfficeTempDir('kb-legacy-office-matrix-')
    const pool = createExtractionPool()
    try {
      expect(pool.config).toEqual({ maxWorkers: 1, timeoutMs: 60_000, maxOldGenerationSizeMb: 256 })
      for (const sample of samples) {
        const label = `ExtractionPool ${sample.id}`
        const bytes = generateLegacyOfficeFixture(sample.generator)
        expect(sha256HexOf(bytes), `${label}: generator sha256`).toBe(sample.sha256)
        const relPath = `${sample.id}.${sample.format}`
        const filePath = join(sourceDir, relPath)
        writeFileSync(filePath, bytes)
        const extracted = await pool.extractFile('kb-legacy-office-matrix', {
          sourceRoot: sourceDir,
          filePath,
          relPath,
        })
        if (!extracted.ok) throw new Error(`${label}: worker extraction failed: ${extracted.reason}`)
        if (extracted.hashOnly === true) throw new Error(`${label}: worker returned no document payload`)
        expect(extracted.sha256, `${label}: worker sha256`).toBe(sample.sha256)
        expect(extracted.size, `${label}: worker size`).toBe(bytes.byteLength)
        expect(extracted.doc.extractConfigHash, `${label}: extractConfigHash`).toBe(computeExtractConfigHash())
        assertLegacyOfficeSampleText(sample, extracted.doc, label)
        assertLegacyOfficeSampleOutcome(sample, extracted.doc, label)
      }
    } finally {
      await pool.dispose()
    }
  }, 180_000)

  it('exercises all 13 LEGACY_OFFICE_STATUS_REASONS values with the production dispatch', async () => {
    interface ReasonCase {
      readonly reason: (typeof LEGACY_OFFICE_STATUS_REASONS)[number]
      readonly status: 'indexed' | 'partial' | 'skipped'
      readonly label: string
      readonly run: () => Promise<LegacyOfficeDocumentShape>
    }
    const d2WithoutPlcfHdd = (): Buffer => {
      const buffer = fixture('d2-body-table-headers')
      const wordOffset = cfbStreamDataOffset(buffer, 'WordDocument')
      buffer.writeUInt32LE(0, wordOffset + 0x00f6)
      return buffer
    }
    const reasonCases: readonly ReasonCase[] = [
      { reason: 'legacy-doc-file-coordinates', status: 'indexed', label: 'D1',
        run: () => extractFromBuffer({ buffer: fixture('d1-standard'), ext: '.doc' }) },
      { reason: 'legacy-doc-headers-footers-unsupported', status: 'partial', label: 'D2 without PlcfHdd',
        run: () => extractFromBuffer({ buffer: d2WithoutPlcfHdd(), ext: '.doc' }) },
      { reason: 'legacy-doc-fastsave-unsupported', status: 'skipped', label: 'D3',
        run: () => extractFromBuffer({ buffer: fixture('d3-fastsave'), ext: '.doc' }) },
      { reason: 'legacy-doc-version-unsupported', status: 'skipped', label: 'R1 word-6-or-95',
        run: () => extractFromBuffer({ buffer: fixture('r1-word-6-or-95'), ext: '.doc' }) },
      { reason: 'legacy-doc-unsupported', status: 'skipped', label: 'R1 doc oversized Clx',
        run: () => extractFromBuffer({ buffer: fixture('r1-doc-oversized-record'), ext: '.doc' }) },
      { reason: 'legacy-xls-biff5-unsupported', status: 'skipped', label: 'BIFF5 codepage 437',
        run: () => extractFromBuffer({
          buffer: buildMiniStreamContainerWith([{ name: 'Book', data: biff5WorkbookStream(437) }]),
          ext: '.xls',
        }) },
      { reason: 'legacy-xls-unsupported', status: 'skipped', label: 'X3 oversized BIFF record',
        run: () => extractFromBuffer({ buffer: fixture('x3-oversized-or-malformed-record'), ext: '.xls' }) },
      { reason: 'legacy-ppt-incremental-unsupported', status: 'skipped', label: 'P2',
        run: () => extractFromBuffer({ buffer: fixture('p2-incremental-deleted-slide'), ext: '.ppt' }) },
      { reason: 'legacy-ppt-unsupported', status: 'skipped', label: 'R1 ppt oversized record',
        run: () => extractFromBuffer({ buffer: fixture('r1-ppt-oversized-record'), ext: '.ppt' }) },
      { reason: 'legacy-office-container-mismatch', status: 'skipped', label: 'M1 RTF disguised as .doc',
        run: () => extractFromBuffer({ buffer: fixture('m1-rtf'), ext: '.doc' }) },
      { reason: 'encrypted', status: 'skipped', label: 'D4 encrypted .doc',
        run: () => extractFromBuffer({ buffer: fixture('d4-encrypted-doc'), ext: '.doc' }) },
      { reason: 'corrupt-ole2', status: 'skipped', label: 'D4 truncated OLE2 .doc',
        run: () => extractFromBuffer({ buffer: fixture('d4-truncated-ole2-doc'), ext: '.doc' }) },
      { reason: 'text-truncated', status: 'partial', label: 'D1 with a 24-byte budget',
        run: () => extractFromBuffer({ buffer: fixture('d1-standard'), ext: '.doc', maxDocTextBytes: 24 }) },
    ]
    const covered = new Map<string, string>()
    for (const reasonCase of reasonCases) {
      const doc = await reasonCase.run()
      expect(doc.status, `${reasonCase.label}: status`).toBe(reasonCase.status)
      expect(doc.statusReason, `${reasonCase.label}: statusReason`).toBe(reasonCase.reason)
      expect(covered.has(reasonCase.reason), `${reasonCase.reason} covered twice`).toBe(false)
      covered.set(reasonCase.reason, reasonCase.label)
    }
    expect(covered.size).toBe(13)
    expect([...covered.keys()].sort()).toEqual([...LEGACY_OFFICE_STATUS_REASONS].sort())
  }, 60_000)

  it('re-exports the three extractors, the reason tuple and LegacyOfficeExtractionInput from the dispatch module', () => {
    expect(DISPATCH_LEGACY_OFFICE_STATUS_REASONS).toBe(LEGACY_OFFICE_STATUS_REASONS)
    expect(extractLegacyDocFromDispatch).toBe(extractLegacyDocDocument)
    expect(extractLegacyXlsFromDispatch).toBe(extractLegacyXlsDocument)
    expect(extractLegacyPptFromDispatch).toBe(extractLegacyPptDocument)
    const input: LegacyOfficeExtractionInput = {
      buffer: fixture('d1-standard'),
      extractConfigHash: computeExtractConfigHash({ pipelineVersion: 'm1-v1' }),
      maxDocTextBytes: 1_000_000,
    }
    const doc = extractLegacyDocFromDispatch(input)
    expect(doc.extractConfigHash).toBe(computeExtractConfigHash({ pipelineVersion: 'm1-v1' }))
    expect(doc.status).toBe('indexed')
  })

  it('changes the extract config fingerprint from m1-v1 to m2-v1 (fingerprint-only proof)', () => {
    expect(computeExtractConfigHash()).not.toBe(computeExtractConfigHash({ pipelineVersion: 'm1-v1' }))
  })
})
