import { createRequire } from 'node:module'

import type { CFB$Container, CFB$Entry } from 'cfb'

const CFB = createRequire(import.meta.url)('cfb') as typeof import('cfb')

/**
 * Locked legacy Office skip reasons shared by the DOC/XLS/PPT extractors.
 * Order is part of the M2-1 plan contract; do not reorder or add values
 * without an explicit ruling.
 */
export const LEGACY_OFFICE_STATUS_REASONS = [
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
] as const

export type LegacyOfficeStatusReason = (typeof LEGACY_OFFICE_STATUS_REASONS)[number]

export type Ole2PreflightResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: 'legacy-office-container-mismatch' | 'corrupt-ole2' }

/**
 * Non-negative subtraction bounds check: never evaluates `offset + size`, so
 * hostile 32-bit sector numbers cannot overflow a bounds test.
 */
export function inBounds(length: number, offset: number, size: number): boolean {
  return Number.isSafeInteger(offset) && Number.isSafeInteger(size)
    && offset >= 0 && size >= 0 && size <= length && offset <= length - size
}

const CFB_MAGIC = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])
const CFB_HEADER_BYTES = 512
const FREE_SECTOR = 0xffff_ffff
const END_OF_CHAIN = 0xffff_fffe
const SPECIAL_SECTOR_MIN = 0xffff_fffc
const NO_STREAM = 0xffff_ffff
const MINI_SECTOR_SHIFT = 6
const MINI_SECTOR_SIZE = 64
const MAX_FAT_ENTRIES = 500_000
const MAX_DIR_ENTRIES = 16_384
const HEADER_DIFAT_ENTRIES = 109
const DIRECTORY_ENTRY_SIZE = 128
const DIR_TYPE_UNKNOWN = 0
const DIR_TYPE_STORAGE = 1
const DIR_TYPE_STREAM = 2
const DIR_TYPE_ROOT = 5

const CONTAINER_MISMATCH: Ole2PreflightResult = { ok: false, reason: 'legacy-office-container-mismatch' }
const CORRUPT: Ole2PreflightResult = { ok: false, reason: 'corrupt-ole2' }
const VALID: Ole2PreflightResult = { ok: true }

/**
 * Bounded MS-CFB container preflight shared by the legacy DOC/XLS/PPT extractors.
 *
 * Validates the header, sector geometry, DIFAT/FAT/directory/MiniFAT/MiniStream
 * chains, DIFAT terminating sentinel, directory entry types/sizes/tree acyclicity
 * and cross-ownership overlaps before any extractor allocates memory for stream
 * data. A non-matching 8-byte OLE2 signature is the only outcome mapped to
 * `legacy-office-container-mismatch`; every structural violation is
 * `corrupt-ole2`. The container is not exposed here: extractors re-read it with
 * `CFB.read` after this fail-closed gate passes.
 */
export function preflightOle2Container(buffer: Buffer): Ole2PreflightResult {
  if (buffer.byteLength < CFB_MAGIC.byteLength || !buffer.subarray(0, CFB_MAGIC.byteLength).equals(CFB_MAGIC)) {
    return CONTAINER_MISMATCH
  }
  if (buffer.byteLength < CFB_HEADER_BYTES) return CORRUPT
  if (buffer.readUInt16LE(28) !== 0xfffe) return CORRUPT
  const sectorShift = buffer.readUInt16LE(30)
  if (sectorShift !== 9 && sectorShift !== 12) return CORRUPT
  const sectorSize = 1 << sectorShift
  if (buffer.readUInt16LE(32) !== MINI_SECTOR_SHIFT) return CORRUPT
  if (buffer.byteLength < sectorSize) return CORRUPT
  // Sector 0 starts immediately after the header sector for both v3 (512B) and v4 (4096B).
  const maxSectors = Math.floor((buffer.byteLength - sectorSize) / sectorSize)
  if (maxSectors < 1) return CORRUPT

  const entriesPerSector = sectorSize / 4
  const maxFatSectors = Math.floor(MAX_FAT_ENTRIES / entriesPerSector)
  const numFatSectors = buffer.readUInt32LE(44)
  if (numFatSectors < 1 || numFatSectors > Math.min(maxSectors, maxFatSectors)) return CORRUPT
  const firstDirSector = buffer.readUInt32LE(48)
  const miniStreamCutoffSize = buffer.readUInt32LE(56)
  // MS-CFB §2.2: this field MUST be 4096. cfb@1.2.2 rejects anything else,
  // but only after this preflight; fail closed here so the two gates agree.
  if (miniStreamCutoffSize !== 4096) return CORRUPT
  const firstMiniFatSector = buffer.readUInt32LE(60)
  const numMiniFatSectors = buffer.readUInt32LE(64)
  const firstDifatSector = buffer.readUInt32LE(68)
  const numDifatSectors = buffer.readUInt32LE(72)
  if (numDifatSectors > maxSectors || numMiniFatSectors > maxSectors) return CORRUPT

  const allocatedSectors = new Set<number>()
  const claimSector = (sector: number): boolean => {
    if (!Number.isSafeInteger(sector) || sector >= maxSectors) return false
    if (!inBounds(buffer.byteLength, (sector + 1) * sectorSize, sectorSize)) return false
    if (allocatedSectors.has(sector)) return false
    allocatedSectors.add(sector)
    return true
  }

  // DIFAT: first 109 entries live in the header, further FAT sector ids follow the
  // DIFAT sector chain. The declared FAT count must match the collected ids exactly.
  const fatSectorIds: number[] = []
  for (let index = 0; index < HEADER_DIFAT_ENTRIES; index += 1) {
    const sector = buffer.readUInt32LE(76 + index * 4)
    if (sector !== FREE_SECTOR) {
      fatSectorIds.push(sector)
      if (fatSectorIds.length > numFatSectors) return CORRUPT
    }
  }
  let difatTerminator = firstDifatSector
  if (numDifatSectors > 0) {
    const visitedDifat = new Set<number>()
    let difatSector = firstDifatSector
    for (let index = 0; index < numDifatSectors; index += 1) {
      if (difatSector === END_OF_CHAIN || difatSector === FREE_SECTOR) return CORRUPT
      if (visitedDifat.has(difatSector)) return CORRUPT
      visitedDifat.add(difatSector)
      if (!claimSector(difatSector)) return CORRUPT
      const base = (difatSector + 1) * sectorSize
      for (let entry = 0; entry < entriesPerSector - 1; entry += 1) {
        const sector = buffer.readUInt32LE(base + entry * 4)
        if (sector !== FREE_SECTOR) {
          fatSectorIds.push(sector)
          if (fatSectorIds.length > numFatSectors) return CORRUPT
        }
      }
      difatSector = buffer.readUInt32LE(base + sectorSize - 4)
    }
    difatTerminator = difatSector
  }
  // cfb@1.2.2 `sleuth_fat` reads one more DIFAT sector when remaining count
  // hits 0 unless the terminating pointer is ENDOFCHAIN or FREESECT.
  if (difatTerminator !== END_OF_CHAIN && difatTerminator !== FREE_SECTOR) return CORRUPT
  if (fatSectorIds.length !== numFatSectors) return CORRUPT

  // Flat FAT. Allocation is safe: numFatSectors was capped by MAX_FAT_ENTRIES
  // before this point, so the Uint32Array is at most 500_000 entries.
  const fat = new Uint32Array(numFatSectors * entriesPerSector)
  for (let index = 0; index < numFatSectors; index += 1) {
    const sector = fatSectorIds[index]!
    if (!claimSector(sector)) return CORRUPT
    const base = (sector + 1) * sectorSize
    for (let entry = 0; entry < entriesPerSector; entry += 1) {
      fat[index * entriesPerSector + entry] = buffer.readUInt32LE(base + entry * 4)
    }
  }
  for (let index = 0; index < fat.length; index += 1) {
    const value = fat[index]!
    if (value < SPECIAL_SECTOR_MIN && value >= maxSectors) return CORRUPT
  }

  const walkFatChain = (start: number, expectedSectors: number, capSectors: number): number[] | undefined => {
    if (expectedSectors === 0) {
      return start === END_OF_CHAIN || start === FREE_SECTOR ? [] : undefined
    }
    const sectors: number[] = []
    let current = start
    while (current !== END_OF_CHAIN) {
      if (current === FREE_SECTOR) return undefined
      if (sectors.length >= capSectors) return undefined
      if (!Number.isSafeInteger(current) || current < 0 || current >= maxSectors || current >= fat.length) {
        return undefined
      }
      if (allocatedSectors.has(current)) return undefined
      allocatedSectors.add(current)
      sectors.push(current)
      current = fat[current]!
    }
    return sectors.length < expectedSectors ? undefined : sectors
  }

  const maxDirectorySectors = Math.ceil((MAX_DIR_ENTRIES * DIRECTORY_ENTRY_SIZE) / sectorSize)
  const directorySectors = walkFatChain(firstDirSector, 1, maxDirectorySectors)
  if (directorySectors === undefined) return CORRUPT
  const directoryEntryCount = directorySectors.length * (sectorSize / DIRECTORY_ENTRY_SIZE)
  if (directoryEntryCount > MAX_DIR_ENTRIES) return CORRUPT
  const directoryBytes = Buffer.concat(
    directorySectors.map(sector => buffer.subarray((sector + 1) * sectorSize, (sector + 2) * sectorSize)),
  )

  // Root entry 0 (type 5) owns the MiniStream in regular sectors.
  if (directoryBytes.readUInt8(66) !== DIR_TYPE_ROOT) return CORRUPT
  const rootSize = directoryBytes.readUInt32LE(120)
  // v3 stream sizes are 32-bit. MS-CFB says readers should ignore a dirty
  // high dword left by older writers. v4 sizes are 64-bit; a non-zero high
  // dword is outside the FAT cap this preflight can prove, so it stays corrupt.
  const hasUnexpectedHighSize = (offset: number): boolean =>
    sectorShift === 12 && directoryBytes.readUInt32LE(offset + 124) !== 0
  if (hasUnexpectedHighSize(0)) return CORRUPT
  let miniStreamExtent = 0
  if (rootSize > 0) {
    const rootSectors = walkFatChain(directoryBytes.readUInt32LE(116), Math.ceil(rootSize / sectorSize), maxSectors)
    if (rootSectors === undefined) return CORRUPT
    miniStreamExtent = rootSize
  }

  let miniFat: Uint32Array | undefined
  if (numMiniFatSectors > 0) {
    const miniFatSectors = walkFatChain(firstMiniFatSector, numMiniFatSectors, maxSectors)
    if (miniFatSectors === undefined || miniFatSectors.length !== numMiniFatSectors) return CORRUPT
    const miniFatEntryCount = numMiniFatSectors * entriesPerSector
    miniFat = new Uint32Array(miniFatEntryCount)
    for (let index = 0; index < miniFatEntryCount; index += 1) {
      const sector = miniFatSectors[Math.floor(index / entriesPerSector)]!
      const within = (index % entriesPerSector) * 4
      miniFat[index] = buffer.readUInt32LE((sector + 1) * sectorSize + within)
    }
  }

  // Directory entries: validate types, non-stream sizes (cfb's read_directory
  // invokes get_sector_list whenever size >= 4096 and type !== 5), red-black
  // tree / child invariants, and stream sector chains before CFB.read walks
  // build_full_paths (which enters an unbounded push loop on sibling cycles
  // or ConsString OOM on child cycles).
  if (directoryBytes.readUInt32LE(68) !== NO_STREAM || directoryBytes.readUInt32LE(72) !== NO_STREAM) {
    return CORRUPT
  }
  const inDegree = new Uint8Array(directoryEntryCount)
  const recordDirectoryEdge = (target: number): boolean => {
    if (target === NO_STREAM) return true
    if (target === 0 || target >= directoryEntryCount) return false
    const targetType = directoryBytes.readUInt8(target * DIRECTORY_ENTRY_SIZE + 66)
    if (targetType !== DIR_TYPE_STORAGE && targetType !== DIR_TYPE_STREAM) return false
    if (inDegree[target]! !== 0) return false
    inDegree[target] = 1
    return true
  }
  if (!recordDirectoryEdge(directoryBytes.readUInt32LE(76))) return CORRUPT
  let activeDirectoryEntries = 1

  const allocatedMiniSectors = new Set<number>()
  for (let entryIndex = 1; entryIndex < directoryEntryCount; entryIndex += 1) {
    const offset = entryIndex * DIRECTORY_ENTRY_SIZE
    const type = directoryBytes.readUInt8(offset + 66)
    const left = directoryBytes.readUInt32LE(offset + 68)
    const right = directoryBytes.readUInt32LE(offset + 72)
    const child = directoryBytes.readUInt32LE(offset + 76)
    const size = directoryBytes.readUInt32LE(offset + 120)

    if (type === DIR_TYPE_UNKNOWN) {
      // MS-CFB §2.6.1 zero-fills unallocated slots, while some writers fill
      // pointers with NOSTREAM; disallow any other target because build_full_paths
      // still iterates type === 0 entries.
      const validEmptyLink = (link: number): boolean => link === NO_STREAM || link === 0
      if (!validEmptyLink(left) || !validEmptyLink(right) || !validEmptyLink(child)) return CORRUPT
      if (size !== 0 || hasUnexpectedHighSize(offset)) return CORRUPT
      continue
    }

    if (type !== DIR_TYPE_STORAGE && type !== DIR_TYPE_STREAM) return CORRUPT
    if (hasUnexpectedHighSize(offset)) return CORRUPT
    activeDirectoryEntries += 1

    if (type === DIR_TYPE_STORAGE) {
      if (size !== 0) return CORRUPT
      if (!recordDirectoryEdge(left) || !recordDirectoryEdge(right) || !recordDirectoryEdge(child)) return CORRUPT
      continue
    }

    if (child !== NO_STREAM) return CORRUPT
    if (!recordDirectoryEdge(left) || !recordDirectoryEdge(right)) return CORRUPT
    if (size === 0) continue

    const start = directoryBytes.readUInt32LE(offset + 116)
    if (size < miniStreamCutoffSize) {
      if (miniFat === undefined || miniStreamExtent === 0) return CORRUPT
      const expectedMiniSectors = Math.ceil(size / MINI_SECTOR_SIZE)
      let current = start
      let miniSectors = 0
      while (current !== END_OF_CHAIN) {
        if (current === FREE_SECTOR) return CORRUPT
        if (current >= miniFat.length) return CORRUPT
        if (!inBounds(miniStreamExtent, current * MINI_SECTOR_SIZE, MINI_SECTOR_SIZE)) return CORRUPT
        if (allocatedMiniSectors.has(current)) return CORRUPT
        allocatedMiniSectors.add(current)
        miniSectors += 1
        current = miniFat[current]!
      }
      if (miniSectors < expectedMiniSectors) return CORRUPT
    } else {
      if (walkFatChain(start, Math.ceil(size / sectorSize), maxSectors) === undefined) return CORRUPT
    }
  }

  // Since every active entry has in-degree <= 1, an iterative DFS starting from
  // all in-degree 0 active entries visits every active entry iff the directory
  // contains no reachable or disconnected sibling/child cycles.
  const visitedDirectory = new Uint8Array(directoryEntryCount)
  const directoryStack: number[] = []
  for (let entryIndex = 0; entryIndex < directoryEntryCount; entryIndex += 1) {
    const type = directoryBytes.readUInt8(entryIndex * DIRECTORY_ENTRY_SIZE + 66)
    if (type !== DIR_TYPE_UNKNOWN && inDegree[entryIndex] === 0) {
      directoryStack.push(entryIndex)
    }
  }
  let visitedDirectoryCount = 0
  while (directoryStack.length > 0) {
    const current = directoryStack.pop()!
    if (visitedDirectory[current] !== 0) return CORRUPT
    visitedDirectory[current] = 1
    visitedDirectoryCount += 1
    const offset = current * DIRECTORY_ENTRY_SIZE
    const left = directoryBytes.readUInt32LE(offset + 68)
    const right = directoryBytes.readUInt32LE(offset + 72)
    const child = directoryBytes.readUInt32LE(offset + 76)
    if (left !== NO_STREAM) directoryStack.push(left)
    if (right !== NO_STREAM) directoryStack.push(right)
    if (child !== NO_STREAM) directoryStack.push(child)
  }
  if (visitedDirectoryCount !== activeDirectoryEntries) return CORRUPT

  return VALID
}

const ROOT_ENTRY_PREFIX = 'Root Entry/'

/**
 * Finds a CFB stream entry by candidate stream name. FullPaths and FileIndex are
 * scanned together; the leading root-storage prefix is stripped and the
 * candidate stream names are matched case-insensitively (lowercase equality).
 */
export function findCfbEntry(container: CFB$Container, candidateNames: readonly string[]): CFB$Entry | undefined {
  const candidates = new Set<string>()
  for (const name of candidateNames) candidates.add(name.toLowerCase())
  // MS-CFB root storage name is implementation-defined (a real .ppt names it "R"),
  // so strip the actual root path rather than a hardcoded "Root Entry/".
  const rootPath = container.FullPaths[0]
  const rootPrefix = typeof rootPath === 'string' && rootPath.endsWith('/') ? rootPath : ROOT_ENTRY_PREFIX
  const entryCount = Math.min(container.FullPaths.length, container.FileIndex.length)
  for (let index = 0; index < entryCount; index += 1) {
    const path = container.FullPaths[index]
    const entry = container.FileIndex[index]
    if (path === undefined || entry === undefined) continue
    const name = path.startsWith(rootPrefix) ? path.slice(rootPrefix.length) : path
    if (candidates.has(name.toLowerCase())) return entry
  }
  return undefined
}

/**
 * Reads an OLE2 container with CFB, returning `undefined` when container
 * parsing fails so callers classify parse errors uniformly without throwing.
 */
export function readCfbContainer(buffer: Buffer): CFB$Container | undefined {
  try {
    return CFB.read(buffer, { type: 'buffer' })
  } catch {
    return undefined
  }
}

/** Finds the first matching CFB entry preserving `candidateNames` priority order. */
export function findCfbEntryInOrder(
  container: CFB$Container,
  candidateNames: readonly string[],
): CFB$Entry | undefined {
  for (const name of candidateNames) {
    const entry = findCfbEntry(container, [name])
    if (entry !== undefined) return entry
  }
  return undefined
}

/**
 * True only when at least one candidate name resolves to a real CFB stream
 * entry (`type === 2`), ignoring storages (`type === 1`) and the root (`type === 5`).
 * Iterating candidates individually ensures a storage under an earlier candidate
 * never hides a real stream under a later candidate.
 */
export function isCfbStream(container: CFB$Container, candidateNames: readonly string[]): boolean {
  for (const name of candidateNames) {
    if (findCfbEntry(container, [name])?.type === 2) return true
  }
  return false
}

/**
 * Normalizes a CFB stream entry to a `Buffer`. `cfb` leaves `content` undefined
 * for zero-size mini streams and `null` on storages, so a non-stream or empty
 * entry is reported as absent instead of throwing from `Buffer.from`.
 */
export function cfbStreamBuffer(entry: CFB$Entry | undefined): Buffer | undefined {
  if (entry === undefined || entry.type !== 2) return undefined
  const content: unknown = entry.content
  if (content instanceof Uint8Array) return Buffer.from(content)
  if (Array.isArray(content)) return Buffer.from(content as number[])
  return undefined
}
