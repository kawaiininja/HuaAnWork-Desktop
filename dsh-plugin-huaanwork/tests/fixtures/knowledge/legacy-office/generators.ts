/**
 * Deterministic legacy-Office spike fixtures. Pure TypeScript + Node builtins only:
 * no candidate parser is imported or executed. The bytes exercise OLE2, Word FIB/Clx/Pcd,
 * BIFF5/8 and PowerPoint current-persist structures; true Office provenance is Task 4.
 */

const FREE_SECTOR = 0xffff_ffff
const END_OF_CHAIN = 0xffff_fffe
const FAT_SECTOR = 0xffff_fffd
const DIFAT_SECTOR = 0xffff_fffc
const CFB_SECTOR_BYTES = 512
const CFB_STREAM_MIN_BYTES = 4096

interface CfbStream {
  readonly name: string
  readonly data: Buffer
}

interface CfbOptions {
  readonly sectorLoop?: boolean | undefined
  readonly overlap?: boolean | undefined
}

function writeDirectoryEntry(
  target: Buffer,
  index: number,
  entry: {
    name: string
    type: number
    start: number
    size: number
    child?: number
  },
): void {
  const offset = index * 128
  const name = Buffer.from(`${entry.name}\0`, 'utf16le')
  if (name.length > 64) throw new Error(`CFB directory name too long: ${entry.name}`)
  name.copy(target, offset)
  target.writeUInt16LE(name.length, offset + 64)
  target.writeUInt8(entry.type, offset + 66)
  target.writeUInt8(1, offset + 67)
  target.writeUInt32LE(FREE_SECTOR, offset + 68)
  target.writeUInt32LE(FREE_SECTOR, offset + 72)
  target.writeUInt32LE(entry.child ?? FREE_SECTOR, offset + 76)
  target.writeUInt32LE(entry.start, offset + 116)
  target.writeBigUInt64LE(BigInt(entry.size), offset + 120)
}

/** Minimal version-3 CFB writer with regular streams, FAT and DIFAT; streams avoid miniFAT ambiguity. */
function buildCfb(streams: readonly CfbStream[], options: CfbOptions = {}): Buffer {
  if (streams.length === 0 || streams.length > 20) throw new Error('CFB fixture stream count out of range')
  const normalized = streams.map(stream => ({
    ...stream,
    size: Math.max(CFB_STREAM_MIN_BYTES, stream.data.length),
    sectors: Math.ceil(Math.max(CFB_STREAM_MIN_BYTES, stream.data.length) / CFB_SECTOR_BYTES),
  }))
  const streamSectorCount = normalized.reduce((sum, stream) => sum + stream.sectors, 0)
  const directorySectorCount = Math.ceil((normalized.length + 1) * 128 / CFB_SECTOR_BYTES)
  let fatCount = 1
  let difatCount = 0
  for (;;) {
    const total = streamSectorCount + directorySectorCount + fatCount + difatCount
    const nextFat = Math.ceil(total / 128)
    const nextDifat = Math.max(0, Math.ceil((nextFat - 109) / 127))
    if (nextFat === fatCount && nextDifat === difatCount) break
    fatCount = nextFat
    difatCount = nextDifat
  }
  const directoryStart = streamSectorCount
  const fatStart = directoryStart + directorySectorCount
  const difatStart = fatStart + fatCount
  const totalSectors = difatStart + difatCount
  const fat = Array.from({ length: fatCount * 128 }, () => FREE_SECTOR)
  let nextSector = 0
  const streamStarts: number[] = []
  for (const stream of normalized) {
    streamStarts.push(nextSector)
    for (let index = 0; index < stream.sectors; index += 1) {
      fat[nextSector] = index + 1 === stream.sectors ? END_OF_CHAIN : nextSector + 1
      nextSector += 1
    }
  }
  for (let index = 0; index < directorySectorCount; index += 1) {
    fat[directoryStart + index] = index + 1 === directorySectorCount ? END_OF_CHAIN : directoryStart + index + 1
  }
  for (let index = 0; index < fatCount; index += 1) fat[fatStart + index] = FAT_SECTOR
  for (let index = 0; index < difatCount; index += 1) fat[difatStart + index] = DIFAT_SECTOR
  if (options.sectorLoop === true) fat[0] = 0

  const header = Buffer.alloc(512)
  Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]).copy(header, 0)
  header.writeUInt16LE(0x003e, 24)
  header.writeUInt16LE(3, 26)
  header.writeUInt16LE(0xfffe, 28)
  header.writeUInt16LE(9, 30)
  header.writeUInt16LE(6, 32)
  header.writeUInt32LE(fatCount, 44)
  header.writeUInt32LE(directoryStart, 48)
  header.writeUInt32LE(4096, 56)
  header.writeUInt32LE(END_OF_CHAIN, 60)
  header.writeUInt32LE(0, 64)
  header.writeUInt32LE(difatCount === 0 ? END_OF_CHAIN : difatStart, 68)
  header.writeUInt32LE(difatCount, 72)
  header.fill(FREE_SECTOR, 76, 512)
  for (let index = 0; index < Math.min(109, fatCount); index += 1) header.writeUInt32LE(fatStart + index, 76 + index * 4)

  const sectors: Buffer[] = []
  for (let streamIndex = 0; streamIndex < normalized.length; streamIndex += 1) {
    const stream = normalized[streamIndex]!
    const data = Buffer.alloc(stream.sectors * CFB_SECTOR_BYTES)
    stream.data.copy(data, 0)
    sectors.push(data)
  }
  const directory = Buffer.alloc(directorySectorCount * CFB_SECTOR_BYTES)
  writeDirectoryEntry(directory, 0, { name: 'Root Entry', type: 5, start: END_OF_CHAIN, size: 0 })
  const sorted = normalized.map((_, index) => index).sort((left, right) => {
    const a = normalized[left]!.name.toUpperCase()
    const b = normalized[right]!.name.toUpperCase()
    return a.length - b.length || a.localeCompare(b)
  })
  const link = (start: number, end: number): number => {
    if (start >= end) return FREE_SECTOR
    const middle = Math.floor((start + end) / 2)
    const streamIndex = sorted[middle]!
    const directoryIndex = streamIndex + 1
    writeDirectoryEntry(directory, directoryIndex, {
      name: normalized[streamIndex]!.name,
      type: 2,
      start: options.overlap === true && streamIndex > 0 ? streamStarts[0]! : streamStarts[streamIndex]!,
      size: normalized[streamIndex]!.size,
    })
    directory.writeUInt32LE(link(start, middle), directoryIndex * 128 + 68)
    directory.writeUInt32LE(link(middle + 1, end), directoryIndex * 128 + 72)
    return directoryIndex
  }
  const rootChild = link(0, sorted.length)
  directory.writeUInt32LE(rootChild, 76)
  sectors.push(directory)

  for (let index = 0; index < fatCount; index += 1) {
    const sector = Buffer.alloc(CFB_SECTOR_BYTES)
    for (let entry = 0; entry < 128; entry += 1) sector.writeUInt32LE(fat[index * 128 + entry]!, entry * 4)
    sectors.push(sector)
  }
  for (let index = 0; index < difatCount; index += 1) {
    const sector = Buffer.alloc(CFB_SECTOR_BYTES, 0xff)
    const firstFat = 109 + index * 127
    for (let entry = 0; entry < 127 && firstFat + entry < fatCount; entry += 1) {
      sector.writeUInt32LE(fatStart + firstFat + entry, entry * 4)
    }
    sector.writeUInt32LE(index + 1 === difatCount ? END_OF_CHAIN : difatStart + index + 1, 508)
    sectors.push(sector)
  }
  const result = Buffer.concat([header, ...sectors])
  if (result.length !== (totalSectors + 1) * CFB_SECTOR_BYTES) throw new Error('Internal CFB size mismatch')
  return result
}

interface DocPiece {
  readonly text: string
  readonly compressed?: boolean
}

interface DocOptions {
  readonly fastSave?: boolean
  readonly encrypted?: boolean
  readonly word6Or95?: boolean
  readonly oversizedClx?: boolean
  readonly historicalText?: string
  readonly headerText?: string
  readonly sectorLoop?: boolean | undefined
  readonly overlap?: boolean | undefined
}

/** Word 97 FIB + current CP piece table. Historical bytes, when requested, are never CP-referenced. */
function buildDoc(pieces: readonly DocPiece[], options: DocOptions = {}): Buffer {
  const word = Buffer.alloc(4096)
  const table = Buffer.alloc(4096)
  const ccpText = pieces.reduce((sum, piece) => sum + piece.text.length, 0)
  const headerLength = options.headerText?.length ?? 0
  word.writeUInt16LE(0xa5ec, 0)
  word.writeUInt16LE(options.word6Or95 === true ? 0x0065 : 0x00c1, 2)
  word.writeUInt16LE(0x0804, 6)
  let flags = 0x0200
  if (options.fastSave === true) flags |= 0x0004
  if (options.encrypted === true) flags |= 0x0100
  word.writeUInt16LE(flags, 10)
  word.writeUInt32LE(options.encrypted === true ? 0x5eed1234 : 0, 14)
  word.writeUInt16LE(14, 32)
  word.writeUInt16LE(22, 62)
  word.writeUInt32LE(ccpText, 76)
  word.writeUInt32LE(headerLength, 84)
  word.writeUInt16LE(0x005d, 152)

  const allPieces = options.headerText === undefined ? [...pieces] : [...pieces, { text: options.headerText }]
  const cps: number[] = [0]
  const pcds: Buffer[] = []
  let textOffset = 1024
  for (const piece of allPieces) {
    const compressed = piece.compressed === true
    if (compressed && [...piece.text].some(character => (character.codePointAt(0) ?? 0) > 0xff)) {
      throw new Error('Compressed MS-DOC fixture piece contains a non-8-bit character')
    }
    const bytes = compressed ? Buffer.from(piece.text, 'latin1') : Buffer.from(piece.text, 'utf16le')
    bytes.copy(word, textOffset)
    const pcd = Buffer.alloc(8)
    const fc = compressed ? (textOffset * 2) | 0x40000000 : textOffset
    pcd.writeUInt32LE(fc >>> 0, 2)
    pcds.push(pcd)
    cps.push((cps.at(-1) ?? 0) + piece.text.length)
    textOffset += bytes.length
  }
  word.writeUInt32LE(1024, 24)
  word.writeUInt32LE(textOffset, 28)
  if (options.historicalText !== undefined) word.write(options.historicalText, 3000, 'utf16le')

  if (options.oversizedClx === true) {
    table.writeUInt8(2, 0)
    table.writeUInt32LE(0x7fffffff, 1)
    word.writeUInt32LE(0, 418)
    word.writeUInt32LE(5, 422)
  } else {
    const plc = Buffer.alloc(cps.length * 4 + pcds.length * 8)
    cps.forEach((cp, index) => plc.writeUInt32LE(cp, index * 4))
    pcds.forEach((pcd, index) => pcd.copy(plc, cps.length * 4 + index * 8))
    table.writeUInt8(2, 0)
    table.writeUInt32LE(plc.length, 1)
    plc.copy(table, 5)
    word.writeUInt32LE(0, 418)
    word.writeUInt32LE(plc.length + 5, 422)
  }
  return buildCfb([
    { name: 'WordDocument', data: word },
    { name: '1Table', data: table },
  ], { sectorLoop: options.sectorLoop, overlap: options.overlap })
}

function docLines(lines: readonly string[]): DocPiece[] {
  return lines.map(text => ({ text: `${text}\r` }))
}

function buildD1(): Buffer {
  return buildDoc([
    { text: 'D1_当前正文_UTF16LE\r' },
    { text: 'D1_', compressed: true },
    { text: '当前正文_' },
    { text: '8BIT\r', compressed: true },
  ])
}

function buildD2(): Buffer {
  return buildDoc(docLines(['D2_正文', 'D2_表格表头', 'D2_表格单元格甲', 'D2_表格单元格乙']), {
    headerText: 'D2_页眉\rD2_页脚\r',
  })
}

function buildD3(): Buffer {
  return buildDoc(docLines(['D3_当前正文']), {
    fastSave: true,
    historicalText: 'D3_已删除正文_SENTINEL',
  })
}

function biffRecord(type: number, payload: Buffer = Buffer.alloc(0)): Buffer {
  if (payload.length > 0xffff) throw new Error('BIFF record payload exceeds uint16 length')
  const header = Buffer.alloc(4)
  header.writeUInt16LE(type, 0)
  header.writeUInt16LE(payload.length, 2)
  return Buffer.concat([header, payload])
}

function bof(kind: number, version = 0x0600): Buffer {
  const payload = Buffer.alloc(version === 0x0600 ? 16 : 8)
  payload.writeUInt16LE(version, 0)
  payload.writeUInt16LE(kind, 2)
  payload.writeUInt16LE(0x0dbb, 4)
  payload.writeUInt16LE(0x07cc, 6)
  return biffRecord(0x0809, payload)
}

function eof(): Buffer {
  return biffRecord(0x000a)
}

function boundsheet(name: string, unicode: boolean): { record: Buffer; offsetPosition: number } {
  const nameBytes = Buffer.from(name, unicode ? 'utf16le' : 'latin1')
  const payload = Buffer.alloc(7 + (unicode ? 1 : 0) + nameBytes.length)
  payload.writeUInt16LE(0, 6)
  payload.writeUInt8(name.length, 6)
  if (unicode) {
    payload.writeUInt8(1, 7)
    nameBytes.copy(payload, 8)
  } else {
    nameBytes.copy(payload, 7)
  }
  return { record: biffRecord(0x0085, payload), offsetPosition: 4 }
}

function patchBoundsheet(container: Buffer, record: Buffer, streamOffset: number): void {
  const position = container.indexOf(record)
  if (position < 0) throw new Error('BOUNDSHEET record not found in workbook globals')
  container.writeUInt32LE(streamOffset, position + 4)
}

function unicodeString16(value: string): Buffer {
  const text = Buffer.from(value, 'utf16le')
  const header = Buffer.alloc(3)
  header.writeUInt16LE(value.length, 0)
  header.writeUInt8(1, 2)
  return Buffer.concat([header, text])
}

function labelSst(row: number, column: number, index: number): Buffer {
  const payload = Buffer.alloc(10)
  payload.writeUInt16LE(row, 0)
  payload.writeUInt16LE(column, 2)
  payload.writeUInt16LE(0, 4)
  payload.writeUInt32LE(index, 6)
  return biffRecord(0x00fd, payload)
}

function numberCell(row: number, column: number, value: number): Buffer {
  const payload = Buffer.alloc(14)
  payload.writeUInt16LE(row, 0)
  payload.writeUInt16LE(column, 2)
  payload.writeUInt16LE(0, 4)
  payload.writeDoubleLE(value, 6)
  return biffRecord(0x0203, payload)
}

function formulaCell(row: number, column: number, left: number, right: number, cached: number): Buffer {
  const expression = Buffer.alloc(7)
  expression.writeUInt8(0x1e, 0)
  expression.writeUInt16LE(left, 1)
  expression.writeUInt8(0x1e, 3)
  expression.writeUInt16LE(right, 4)
  expression.writeUInt8(0x05, 6)
  const payload = Buffer.alloc(20)
  payload.writeUInt16LE(row, 0)
  payload.writeUInt16LE(column, 2)
  payload.writeUInt16LE(0, 4)
  payload.writeDoubleLE(cached, 6)
  payload.writeUInt16LE(expression.length, 18)
  return biffRecord(0x0006, Buffer.concat([payload, expression]))
}

function dimensions(rowCount: number, columnCount: number): Buffer {
  const payload = Buffer.alloc(14)
  payload.writeUInt32LE(0, 0)
  payload.writeUInt32LE(rowCount, 4)
  payload.writeUInt16LE(0, 8)
  payload.writeUInt16LE(columnCount, 10)
  return biffRecord(0x0200, payload)
}

function buildX1Workbook(): Buffer {
  const strings = ['姓名', '数值', '公式缓存', '甲', '乙', '跨段文本', 'X1_SST_CONTINUE_中文_完整']
  const counts = Buffer.alloc(8)
  counts.writeUInt32LE(strings.length, 0)
  counts.writeUInt32LE(strings.length, 4)
  const prefix = Buffer.concat([counts, ...strings.slice(0, -1).map(unicodeString16)])
  const continued = strings.at(-1)!
  const splitAt = 'X1_SST_'.length
  const firstText = Buffer.from(continued.slice(0, splitAt), 'utf16le')
  const remainingText = Buffer.from(continued.slice(splitAt), 'utf16le')
  const firstSst = Buffer.concat([prefix, unicodeString16(continued).subarray(0, 3), firstText])
  const continuePayload = Buffer.concat([Buffer.from([1]), remainingText])
  const sheetOne = Buffer.concat([
    bof(0x0010), dimensions(3, 3),
    labelSst(0, 0, 0), labelSst(0, 1, 1), labelSst(0, 2, 2),
    labelSst(1, 0, 3), numberCell(1, 1, 2), formulaCell(1, 2, 2, 2, 4),
    labelSst(2, 0, 4), numberCell(2, 1, 3), formulaCell(2, 2, 3, 2, 6), eof(),
  ])
  const sheetTwo = Buffer.concat([
    bof(0x0010), dimensions(2, 1), labelSst(0, 0, 5), labelSst(1, 0, 6), eof(),
  ])
  const firstName = boundsheet('中文表', true)
  const secondName = boundsheet('跨段表', true)
  const globals = Buffer.concat([
    bof(0x0005), biffRecord(0x0042, Buffer.from([0xb0, 0x04])),
    firstName.record, secondName.record,
    biffRecord(0x00fc, firstSst), biffRecord(0x003c, continuePayload), eof(),
  ])
  patchBoundsheet(globals, firstName.record, globals.length)
  patchBoundsheet(globals, secondName.record, globals.length + sheetOne.length)
  return Buffer.concat([globals, sheetOne, sheetTwo])
}

function buildX1(options: CfbOptions = {}): Buffer {
  const streams: CfbStream[] = [{ name: 'Workbook', data: buildX1Workbook() }]
  if (options.overlap === true) streams.push({ name: 'Dummy', data: Buffer.from('overlap') })
  return buildCfb(streams, options)
}

function gbkHex(hex: string): Buffer {
  return Buffer.from(hex, 'hex')
}

function biff5Boundsheet(): { record: Buffer; nameLength: number } {
  const name = gbkHex('bec9b0e6d6d0cec4') // 旧版中文, codepage 936; no runtime transcoder/candidate.
  const payload = Buffer.alloc(7 + name.length)
  payload.writeUInt8(name.length, 6)
  name.copy(payload, 7)
  return { record: biffRecord(0x0085, payload), nameLength: name.length }
}

function biff5Label(row: number, column: number, text: Buffer): Buffer {
  const payload = Buffer.alloc(8 + text.length)
  payload.writeUInt16LE(row, 0)
  payload.writeUInt16LE(column, 2)
  payload.writeUInt16LE(0, 4)
  payload.writeUInt16LE(text.length, 6)
  text.copy(payload, 8)
  return biffRecord(0x0204, payload)
}

function buildX2(): Buffer {
  const sheetName = biff5Boundsheet()
  const globals = Buffer.concat([
    bof(0x0005, 0x0500), biffRecord(0x0042, Buffer.from([0xa8, 0x03])), sheetName.record, eof(),
  ])
  const sheet = Buffer.concat([
    bof(0x0010, 0x0500), dimensions(2, 2),
    biff5Label(0, 0, gbkHex('cfeec4bf')), biff5Label(0, 1, gbkHex('d6b5')),
    biff5Label(1, 0, gbkHex('d6d0cec4')), numberCell(1, 1, 7), eof(),
  ])
  patchBoundsheet(globals, sheetName.record, globals.length)
  return buildCfb([{ name: 'Book', data: Buffer.concat([globals, sheet]) }])
}

function buildEncryptedXls(): Buffer {
  const workbook = Buffer.concat([bof(0x0005), biffRecord(0x002f, Buffer.from([1, 0, 0, 0])), eof()])
  return buildCfb([{ name: 'Workbook', data: workbook }])
}

function buildOversizedXls(): Buffer {
  const declared = Buffer.alloc(4)
  declared.writeUInt16LE(0x00fc, 0)
  declared.writeUInt16LE(0xffff, 2)
  return buildCfb([{ name: 'Workbook', data: Buffer.concat([bof(0x0005), declared]) }])
}

function inlineUnicodeLabel(row: number, value: string): Buffer {
  const text = Buffer.from(value, 'utf16le')
  const payload = Buffer.alloc(9)
  payload.writeUInt16LE(row, 0)
  payload.writeUInt16LE(0, 2)
  payload.writeUInt16LE(0, 4)
  payload.writeUInt16LE(value.length, 6)
  payload.writeUInt8(1, 8)
  return biffRecord(0x0204, Buffer.concat([payload, text]))
}

function buildTextLimitXls(): Buffer {
  const sheetName = boundsheet('文本上限', true)
  const globals = Buffer.concat([bof(0x0005), sheetName.record, eof()])
  const value = `X3_TEXT_LIMIT_${'中'.repeat(3986)}`
  const cells: Buffer[] = [bof(0x0010), dimensions(1400, 1)]
  for (let row = 0; row < 1400; row += 1) cells.push(inlineUnicodeLabel(row, value))
  cells.push(eof())
  const sheet = Buffer.concat(cells)
  patchBoundsheet(globals, sheetName.record, globals.length)
  return buildCfb([{ name: 'Workbook', data: Buffer.concat([globals, sheet]) }])
}

function pptRecord(type: number, payload: Buffer = Buffer.alloc(0), container = false): Buffer {
  const header = Buffer.alloc(8)
  header.writeUInt16LE(container ? 0x000f : 0, 0)
  header.writeUInt16LE(type, 2)
  header.writeUInt32LE(payload.length, 4)
  return Buffer.concat([header, payload])
}

function textChars(value: string): Buffer {
  return Buffer.concat([
    pptRecord(0x0f9f, Buffer.from([0, 0, 0, 0])),
    pptRecord(0x0fa0, Buffer.from(value, 'utf16le')),
  ])
}

function slidePersist(persistId: number, slideId: number, text: string): Buffer {
  const payload = Buffer.alloc(20)
  payload.writeUInt32LE(persistId, 0)
  payload.writeUInt32LE(slideId, 8)
  return pptRecord(0x0ff0, Buffer.concat([
    pptRecord(0x03f3, payload),
    textChars(text),
  ]), true)
}

interface PptLayout {
  readonly document: Buffer
  readonly slides: readonly Buffer[]
  readonly userEditOffset: number
  readonly persistOffset: number
  readonly bytes: Buffer
}

function persistDirectory(entries: readonly { persistId: number; offset: number }[]): Buffer {
  const payload = Buffer.alloc(entries.length * 8)
  entries.forEach((entry, index) => {
    payload.writeUInt32LE((entry.persistId & 0x000f_ffff) | (1 << 20), index * 8)
    payload.writeUInt32LE(entry.offset, index * 8 + 4)
  })
  return pptRecord(0x1772, payload)
}

function userEdit(persistOffset: number, persistIdSeed: number): Buffer {
  const payload = Buffer.alloc(28)
  payload.writeUInt32LE(256, 0)
  payload.writeUInt16LE(1, 4)
  payload.writeUInt8(0, 6)
  payload.writeUInt8(1, 7)
  payload.writeUInt32LE(0, 8)
  payload.writeUInt32LE(persistOffset, 12)
  payload.writeUInt32LE(3, 16)
  payload.writeUInt32LE(persistIdSeed, 20)
  payload.writeUInt16LE(1, 24)
  return pptRecord(0x0ff5, payload)
}

function layoutPpt(slides: readonly string[], prefix: Buffer = Buffer.alloc(0), seed = 4): PptLayout {
  const slideList = Buffer.concat(slides.map((text, index) => slidePersist(index + 1, 256 + index, text)))
  const document = pptRecord(0x03e8, slideList, true)
  const slideRecords = slides.map(text => pptRecord(0x03ee, textChars(text), true))
  const beforeUser = Buffer.concat([prefix, document, ...slideRecords])
  const userEditOffset = beforeUser.length
  const persistOffset = userEditOffset + 36
  const edit = userEdit(persistOffset, seed)
  const entries = [
    { persistId: 3, offset: prefix.length },
    ...slideRecords.map((_, index) => ({
      persistId: index + 1,
      offset: prefix.length + document.length + slideRecords.slice(0, index).reduce((sum, item) => sum + item.length, 0),
    })),
  ]
  const persist = persistDirectory(entries)
  return { document, slides: slideRecords, userEditOffset, persistOffset, bytes: Buffer.concat([beforeUser, edit, persist]) }
}

function currentUser(offsetToCurrentEdit: number): Buffer {
  const payload = Buffer.alloc(24)
  payload.writeUInt32LE(0xe391c05f, 0)
  payload.writeUInt32LE(offsetToCurrentEdit, 4)
  payload.writeUInt16LE(0, 8)
  payload.writeUInt32LE(0x03f3, 10)
  payload.writeUInt8(1, 14)
  payload.writeUInt8(0, 15)
  payload.writeUInt32LE(0, 20)
  return pptRecord(0x0ff6, payload)
}

function buildP1(options: CfbOptions = {}): Buffer {
  const layout = layoutPpt(['P1_第一页_中文', 'P1_第二页_当前文本'])
  const streams: CfbStream[] = [
    { name: 'Current User', data: currentUser(layout.userEditOffset) },
    { name: 'PowerPoint Document', data: layout.bytes },
  ]
  if (options.overlap === true) streams.push({ name: 'Dummy', data: Buffer.from('overlap') })
  return buildCfb(streams, options)
}

function buildP2(): Buffer {
  const oldLayout = layoutPpt(['P2_已删除幻灯片_SENTINEL'])
  const currentLayout = layoutPpt(['P2_当前幻灯片'], oldLayout.bytes, 6)
  return buildCfb([
    { name: 'Current User', data: currentUser(currentLayout.userEditOffset) },
    { name: 'PowerPoint Document', data: currentLayout.bytes },
  ])
}

function buildEncryptedPpt(): Buffer {
  const layout = layoutPpt(['P3_加密占位文本'])
  const encryptionSummary = Buffer.alloc(64)
  encryptionSummary.writeUInt32LE(0x00010004, 0)
  return buildCfb([
    { name: 'Current User', data: currentUser(layout.userEditOffset) },
    { name: 'PowerPoint Document', data: layout.bytes },
    { name: 'EncryptionSummary', data: encryptionSummary },
  ])
}

function buildOversizedPpt(): Buffer {
  const record = Buffer.alloc(8)
  record.writeUInt16LE(0x0fa0, 2)
  record.writeUInt32LE(0x7fffffff, 4)
  const layout = layoutPpt(['R1_PPT'])
  return buildCfb([
    { name: 'Current User', data: currentUser(layout.userEditOffset + record.length) },
    { name: 'PowerPoint Document', data: Buffer.concat([record, layout.bytes]) },
  ])
}

function crc32(bytes: Buffer): number {
  let crc = 0xffff_ffff
  for (const byte of bytes) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit += 1) crc = (crc & 1) === 1 ? (crc >>> 1) ^ 0xedb8_8320 : crc >>> 1
  }
  return (crc ^ 0xffff_ffff) >>> 0
}

function storedZip(entries: readonly { name: string; data: Buffer }[]): Buffer {
  const local: Buffer[] = []
  const central: Buffer[] = []
  let offset = 0
  for (const entry of entries) {
    const name = Buffer.from(entry.name)
    const crc = crc32(entry.data)
    const header = Buffer.alloc(30)
    header.writeUInt32LE(0x04034b50, 0)
    header.writeUInt16LE(20, 4)
    header.writeUInt32LE(crc, 14)
    header.writeUInt32LE(entry.data.length, 18)
    header.writeUInt32LE(entry.data.length, 22)
    header.writeUInt16LE(name.length, 26)
    local.push(header, name, entry.data)
    const directory = Buffer.alloc(46)
    directory.writeUInt32LE(0x02014b50, 0)
    directory.writeUInt16LE(20, 4)
    directory.writeUInt16LE(20, 6)
    directory.writeUInt32LE(crc, 16)
    directory.writeUInt32LE(entry.data.length, 20)
    directory.writeUInt32LE(entry.data.length, 24)
    directory.writeUInt16LE(name.length, 28)
    directory.writeUInt32LE(offset, 42)
    central.push(directory, name)
    offset += header.length + name.length + entry.data.length
  }
  const directoryBytes = Buffer.concat(central)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(entries.length, 8)
  end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(directoryBytes.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...local, directoryBytes, end])
}

function buildOoxmlMismatch(): Buffer {
  return storedZip([
    { name: '[Content_Types].xml', data: Buffer.from('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>') },
    { name: 'word/document.xml', data: Buffer.from('<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>M1_OOXML_SENTINEL</w:t></w:r></w:p></w:body></w:document>') },
  ])
}

function buildDocSectorLoop(): Buffer {
  return buildDoc(docLines(['R1_DOC']), { sectorLoop: true })
}

function buildDocSectorOverlap(): Buffer {
  return buildDoc(docLines(['R1_DOC']), { overlap: true })
}

function buildX1SectorLoop(): Buffer {
  return buildX1({ sectorLoop: true })
}

function buildX1SectorOverlap(): Buffer {
  return buildX1({ overlap: true })
}

function buildP1SectorLoop(): Buffer {
  return buildP1({ sectorLoop: true })
}

function buildP1SectorOverlap(): Buffer {
  return buildP1({ overlap: true })
}

export const legacyOfficeGeneratorIds = [
  'd1-standard', 'd2-body-table-headers', 'd3-fastsave',
  'd4-encrypted-doc', 'd4-truncated-ole2-doc',
  'x1-biff8', 'x2-biff5', 'x3-encrypted-xls', 'x3-oversized-or-malformed-record', 'x3-text-limit',
  'p1-current-slides', 'p2-incremental-deleted-slide', 'p3-encrypted-ppt', 'p3-corrupt-ole2-ppt',
  'm1-rtf', 'm1-html', 'm1-ooxml',
  'r1-doc-oversized-record', 'r1-doc-sector-loop', 'r1-doc-sector-overlap', 'r1-word-6-or-95',
  'r1-xls-oversized-record', 'r1-xls-sector-loop', 'r1-xls-sector-overlap',
  'r1-ppt-oversized-record', 'r1-ppt-sector-loop', 'r1-ppt-sector-overlap',
] as const

export function generateLegacyOfficeFixture(id: string): Buffer {
  switch (id) {
    case 'd1-standard': return buildD1()
    case 'd2-body-table-headers': return buildD2()
    case 'd3-fastsave': return buildD3()
    case 'd4-encrypted-doc': return buildDoc(docLines(['D4_ENCRYPTED']), { encrypted: true })
    case 'd4-truncated-ole2-doc': return buildD1().subarray(0, 257)
    case 'x1-biff8': return buildX1()
    case 'x2-biff5': return buildX2()
    case 'x3-encrypted-xls': return buildEncryptedXls()
    case 'x3-oversized-or-malformed-record': return buildOversizedXls()
    case 'x3-text-limit': return buildTextLimitXls()
    case 'p1-current-slides': return buildP1()
    case 'p2-incremental-deleted-slide': return buildP2()
    case 'p3-encrypted-ppt': return buildEncryptedPpt()
    case 'p3-corrupt-ole2-ppt': return buildP1().subarray(0, 311)
    case 'm1-rtf': return Buffer.from('{\\rtf1\\ansi M1_RTF_SENTINEL}', 'latin1')
    case 'm1-html': return Buffer.from('<!doctype html><html><body>M1_HTML_SENTINEL</body></html>', 'utf8')
    case 'm1-ooxml': return buildOoxmlMismatch()
    case 'r1-doc-oversized-record': return buildDoc(docLines(['R1_DOC']), { oversizedClx: true })
    case 'r1-doc-sector-loop': return buildDocSectorLoop()
    case 'r1-doc-sector-overlap': return buildDocSectorOverlap()
    case 'r1-word-6-or-95': return buildDoc(docLines(['R1_WORD95']), { word6Or95: true })
    case 'r1-xls-oversized-record': return buildOversizedXls()
    case 'r1-xls-sector-loop': return buildX1SectorLoop()
    case 'r1-xls-sector-overlap': return buildX1SectorOverlap()
    case 'r1-ppt-oversized-record': return buildOversizedPpt()
    case 'r1-ppt-sector-loop': return buildP1SectorLoop()
    case 'r1-ppt-sector-overlap': return buildP1SectorOverlap()
    default: throw new Error(`Unknown legacy Office fixture generator: ${id}`)
  }
}
