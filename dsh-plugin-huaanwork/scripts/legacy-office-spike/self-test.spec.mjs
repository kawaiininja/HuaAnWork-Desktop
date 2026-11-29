import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

import {
  classifyExtractionResult,
  executeMatrix,
  installCandidate,
  installSelection,
  materializeManifest,
  preparePackaged,
  resolveCandidateExpectation,
  runResourceProbe,
  validateManifest,
  validateMatrix,
  verifyFixtureFile,
  verifyPackaged,
} from './run.mjs'
import {
  auditIntroducedPackages,
  compareDependencySnapshots,
  createYarnLockResolver,
  inspectTarball,
  parseYarnLockVersions,
  snapshotDependencies,
} from './audit.mjs'
import {
  compareInventories,
  compareTrees,
  inventoryTree,
  resolveAppRoot,
} from './measure.mjs'
import {
  generateLegacyOfficeFixture,
  legacyOfficeGeneratorIds,
} from '../../tests/fixtures/knowledge/legacy-office/generators.ts'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const FIXTURE_DIR = path.resolve(HERE, '../../tests/fixtures/knowledge/legacy-office')
const candidatesDocument = JSON.parse(await readFile(path.join(FIXTURE_DIR, 'candidates.json'), 'utf8'))
const candidates = candidatesDocument.candidates

async function temporaryDirectory(t) {
  const directory = await mkdtemp(path.join(tmpdir(), 'legacy-office-spike-'))
  t.after(async () => { await rm(directory, { recursive: true, force: true }) })
  return directory
}

function successfulSpawn(calls) {
  return (command, args, options) => {
    calls.push({ command, args, options })
    return { status: 0, stdout: '', stderr: '' }
  }
}

const END_OF_CHAIN = 0xffff_fffe
const FREE_SECTOR = 0xffff_ffff

function readCfbStreams(bytes) {
  assert.equal(bytes.subarray(0, 8).toString('hex'), 'd0cf11e0a1b11ae1')
  const sectorSize = 1 << bytes.readUInt16LE(30)
  assert.equal(sectorSize, 512)
  const fatCount = bytes.readUInt32LE(44)
  const directoryStart = bytes.readUInt32LE(48)
  const difatStart = bytes.readUInt32LE(68)
  const difatCount = bytes.readUInt32LE(72)
  const fatSectors = []
  for (let index = 0; index < 109 && fatSectors.length < fatCount; index += 1) {
    const sector = bytes.readUInt32LE(76 + index * 4)
    if (sector !== FREE_SECTOR) fatSectors.push(sector)
  }
  let difatSector = difatStart
  for (let index = 0; index < difatCount; index += 1) {
    const base = 512 + difatSector * sectorSize
    for (let entry = 0; entry < sectorSize / 4 - 1 && fatSectors.length < fatCount; entry += 1) {
      const sector = bytes.readUInt32LE(base + entry * 4)
      if (sector !== FREE_SECTOR) fatSectors.push(sector)
    }
    difatSector = bytes.readUInt32LE(base + sectorSize - 4)
  }
  const fat = []
  for (const sector of fatSectors) {
    const base = 512 + sector * sectorSize
    for (let entry = 0; entry < sectorSize / 4; entry += 1) fat.push(bytes.readUInt32LE(base + entry * 4))
  }
  const chain = start => {
    const chunks = []
    const seen = new Set()
    let current = start
    while (current !== END_OF_CHAIN && current !== FREE_SECTOR) {
      if (seen.has(current)) throw new Error('CFB sector loop')
      seen.add(current)
      const base = 512 + current * sectorSize
      chunks.push(bytes.subarray(base, base + sectorSize))
      current = fat[current]
    }
    return Buffer.concat(chunks)
  }
  const directory = chain(directoryStart)
  const streams = new Map()
  for (let offset = 0; offset + 128 <= directory.length; offset += 128) {
    const nameLength = directory.readUInt16LE(offset + 64)
    if (nameLength < 2 || directory.readUInt8(offset + 66) !== 2) continue
    const name = directory.toString('utf16le', offset, offset + nameLength - 2)
    const start = directory.readUInt32LE(offset + 116)
    const size = Number(directory.readBigUInt64LE(offset + 120))
    streams.set(name, chain(start).subarray(0, size))
  }
  return streams
}

function pptRecords(bytes) {
  const records = []
  let offset = 0
  while (offset + 8 <= bytes.length) {
    if (bytes.subarray(offset, offset + 8).every(byte => byte === 0)) break
    const versionInstance = bytes.readUInt16LE(offset)
    const type = bytes.readUInt16LE(offset + 2)
    const length = bytes.readUInt32LE(offset + 4)
    if (offset + 8 + length > bytes.length) throw new Error(`Truncated PPT record ${type.toString(16)} at ${offset}`)
    records.push({
      offset, type, recVer: versionInstance & 0xf, recInstance: versionInstance >>> 4, length,
      payload: bytes.subarray(offset + 8, offset + 8 + length),
    })
    offset += 8 + length
  }
  return records
}

function findPptRecords(bytes, type) {
  return pptRecords(bytes).filter(record => record.type === type)
}

function decodeUtf16(bytes) {
  return bytes.toString('utf16le')
}


test('matrix rejects revived deleted content and wrong evidence', () => {
  const result = validateMatrix({
    actual: { status: 'indexed', sections: [], text: '当前正文DELETED_SECRET', evidence: 'E2E-REAL' },
    expected: { forbiddenText: ['DELETED_SECRET'], evidence: 'E2E-SYNTHETIC' },
  })
  assert.equal(result.ok, false)
  assert.match(result.errors.join('\n'), /forbidden text/)
  assert.match(result.errors.join('\n'), /evidence/)
})

test('matrix enforces exact outcome, required text, locator, SHA and skipped sections', () => {
  const expected = {
    status: 'indexed', statusReason: null, sections: undefined,
    requiredText: ['当前正文'], forbiddenText: ['旧正文'],
    locator: { kind: 'file' }, sha256: 'a'.repeat(64), evidence: 'E2E-SYNTHETIC',
  }
  const actual = {
    status: 'indexed', statusReason: null, text: '当前正文', evidence: 'E2E-SYNTHETIC',
    sha256: 'a'.repeat(64), sections: [{ text: '当前正文', locator: { kind: 'file' } }],
  }
  assert.deepEqual(validateMatrix({ actual, expected }).errors, [])
  assert.equal(validateMatrix({ actual: { ...actual, status: 'skipped' }, expected }).ok, false)
  assert.equal(validateMatrix({ actual: { ...actual, text: '其他' }, expected }).ok, false)
  assert.equal(validateMatrix({ actual: { ...actual, sha256: 'b'.repeat(64) }, expected }).ok, false)
  assert.equal(validateMatrix({
    actual: { status: 'skipped', statusReason: 'x', sections: [{ text: 'leak' }], evidence: 'UNIT' },
    expected: { status: 'skipped', statusReason: 'x', sections: [], evidence: 'UNIT' },
  }).ok, false)
})

test('matrix cannot hide forbidden structured text or omit fallback evidence', () => {
  const hidden = validateMatrix({
    actual: { status: 'indexed', text: 'P2_当前幻灯片', sections: [], slides: [{ slide: 2, text: 'P2_已删除幻灯片_SENTINEL' }], evidence: 'E2E-SYNTHETIC' },
    expected: { status: 'indexed', forbiddenText: ['P2_已删除幻灯片_SENTINEL'], evidence: 'E2E-SYNTHETIC' },
  })
  assert.equal(hidden.ok, false)
  const fallback = validateMatrix({
    actual: { status: 'skipped', statusReason: 'legacy-office-container-mismatch', sections: [], evidence: 'E2E-SYNTHETIC' },
    expected: { status: 'skipped', statusReason: 'legacy-office-container-mismatch', sections: [], extensionFallbackUsed: false, evidence: 'E2E-SYNTHETIC' },
  })
  assert.equal(fallback.ok, false)
})

test('document outcomes and pool failures cannot be confused', () => {
  const pool = classifyExtractionResult({ ok: false, reason: 'extract-timeout' })
  assert.deepEqual(pool, { kind: 'pool', ok: false, reason: 'extract-timeout', error: undefined })
  assert.equal(validateMatrix({ actual: pool, expected: { status: 'skipped', evidence: 'UNIT' } }).ok, false)
  assert.equal(classifyExtractionResult({ ok: true, doc: { status: 'indexed', sections: [] } }).kind, 'document')
})

test('manifest validation rejects duplicate sample IDs', () => {
  const sample = {
    id: 'D1', classId: 'D1', path: 'D1.doc', generator: 'd1-standard',
    expectedByCandidate: {}, requiredText: [], forbiddenText: [], locator: { kind: 'file' }, sha256: 'a'.repeat(64),
  }
  assert.throws(
    () => validateManifest({ schema: 'legacy-office-manifest-v1', samples: [sample, { ...sample }] }, { candidates, checkGenerator: false }),
    /duplicate sample id/iu,
  )
})

test('fixture verification rejects SHA mismatch and propagates read failures', async (t) => {
  const directory = await temporaryDirectory(t)
  const fixture = path.join(directory, 'bad.doc')
  await writeFile(fixture, 'not the declared bytes')
  await assert.rejects(verifyFixtureFile(fixture, '0'.repeat(64)), /SHA-256 mismatch/)
  await assert.rejects(
    verifyFixtureFile(fixture, '0'.repeat(64), { readFile: async () => { throw new Error('INJECTED_READ_FAILURE') } }),
    /INJECTED_READ_FAILURE/,
  )
})

test('install candidate uses exact package@source and parser:none is a no-op', async () => {
  const calls = []
  const result = await installCandidate({
    candidateId: 'doc-word-extractor', candidates, cwd: '/repo', spawn: successfulSpawn(calls),
  })
  assert.equal(result.status, 'INSTALLED')
  assert.deepEqual(calls, [{
    command: 'corepack',
    args: [
      'yarn', 'workspace', 'dsh-plugin-huaanwork', 'add', '--exact',
      'word-extractor@https://registry.npmjs.org/word-extractor/-/word-extractor-1.0.4.tgz',
    ],
    options: { cwd: '/repo', stdio: 'inherit', env: process.env },
  }])
  const noOpCalls = []
  assert.deepEqual(
    await installCandidate({ candidateId: 'doc-fail-closed', candidates, spawn: successfulSpawn(noOpCalls) }),
    { status: 'NO-OP', candidateId: 'doc-fail-closed', reason: 'parser-none' },
  )
  assert.equal(noOpCalls.length, 0)
})

test('selection install batches LOCKED dependencies and skips fail-closed targets', async () => {
  const calls = []
  const selection = { selections: [
    { format: 'doc', candidateId: 'doc-word-extractor', outcome: 'LOCKED' },
    { format: 'xls', candidateId: 'xls-cfb-biff', outcome: 'LOCKED' },
    { format: 'ppt', candidateId: 'ppt-fail-closed', outcome: 'FAIL-CLOSED-ONLY' },
  ] }
  await installSelection({ selection, candidates, cwd: '/repo', spawn: successfulSpawn(calls) })
  assert.equal(calls.length, 1)
  assert.deepEqual(calls[0].args.slice(-2), [
    'word-extractor@https://registry.npmjs.org/word-extractor/-/word-extractor-1.0.4.tgz',
    'cfb@https://registry.npmjs.org/cfb/-/cfb-1.2.2.tgz',
  ])
  await assert.rejects(installSelection({
    selection: { selections: [{ format: 'ppt', candidateId: 'ppt-cfb-current-persist', outcome: 'FAIL-CLOSED-ONLY' }] },
    candidates, spawn: successfulSpawn([]),
  }), /FAIL-CLOSED-ONLY.*parser:none/)
})

test('selection install dedupes identical package@source specs into one argument', async () => {
  const calls = []
  const selection = { selections: [
    { format: 'doc', candidateId: 'doc-cfb-clx-pcd', outcome: 'LOCKED' },
    { format: 'xls', candidateId: 'xls-fail-closed', outcome: 'FAIL-CLOSED-ONLY' },
    { format: 'ppt', candidateId: 'ppt-cfb-current-persist', outcome: 'LOCKED' },
  ] }
  const result = await installSelection({ selection, candidates, cwd: '/repo', spawn: successfulSpawn(calls) })
  assert.equal(calls.length, 1)
  assert.deepEqual(calls[0].args.slice(-1), ['cfb@https://registry.npmjs.org/cfb/-/cfb-1.2.2.tgz'])
  assert.deepEqual(result.specs, ['cfb@https://registry.npmjs.org/cfb/-/cfb-1.2.2.tgz'])
})

test('matrix removes Electron/Vitest variables before loading the real pool factory', async (t) => {
  const directory = await temporaryDirectory(t)
  const manifest = JSON.parse(await readFile(path.join(FIXTURE_DIR, 'manifest.json'), 'utf8'))
  const sample = manifest.samples.find(entry => entry.id === 'D4-encrypted-doc')
  assert.ok(sample)
  const oldElectron = process.env.ELECTRON_RUN_AS_NODE
  const oldVitest = process.env.VITEST
  process.env.ELECTRON_RUN_AS_NODE = '1'
  process.env.VITEST = '1'
  t.after(() => {
    if (oldElectron === undefined) delete process.env.ELECTRON_RUN_AS_NODE
    else process.env.ELECTRON_RUN_AS_NODE = oldElectron
    if (oldVitest === undefined) delete process.env.VITEST
    else process.env.VITEST = oldVitest
  })
  let loaded = false
  const output = await executeMatrix({
    candidate: candidates.find(entry => entry.id === 'doc-word-extractor'),
    manifest: { schema: 'legacy-office-manifest-v1', samples: [sample] }, fixtureDir: FIXTURE_DIR, outputDir: directory,
    loadPool: async () => {
      loaded = true
      assert.equal(process.env.ELECTRON_RUN_AS_NODE, undefined)
      assert.equal(process.env.VITEST, undefined)
      return {
        config: { timeoutMs: 60000, maxOldGenerationSizeMb: 256 },
        async extractFile(_kbId, request) {
          return {
            ok: true, sha256: sample.sha256, size: 1, mtimeMs: 0,
            doc: { format: 'doc', extractMode: 'none', extractConfigHash: 'MOCK', status: 'skipped', statusReason: 'encrypted', sections: [] },
            chunks: [], truncated: false, request,
          }
        },
        async dispose() {},
      }
    },
  })
  assert.equal(loaded, true)
  assert.equal(output.ok, true)
  assert.equal(output.evidence, 'MOCK')
  assert.equal(output.results[0].actual.kind, 'document')
})

test('resource seam checks defaults, uses 100ms/500ms, and restores VITEST after disposal', async () => {
  const previous = process.env.VITEST
  process.env.VITEST = 'original'
  const requests = []
  let disposed = false
  try {
    const result = await runResourceProbe({
      candidate: candidates.find(entry => entry.id === 'doc-fail-closed'),
      evidence: 'MOCK',
      createPool: options => {
        if (options?.timeoutMs === 100) {
          assert.equal(process.env.VITEST, '1')
          return {
            config: { timeoutMs: 100, maxOldGenerationSizeMb: 256 },
            activeWorkerCount: () => requests.length < 2 ? 0 : 1,
            extractFile: async (_kbId, request) => {
              requests.push(request)
              if (requests.length === 1) return { ok: false, reason: 'extract-timeout' }
              return { ok: true, doc: { status: 'skipped', statusReason: 'legacy-doc-unsupported', sections: [] } }
            },
            dispose: async () => { disposed = true },
          }
        }
        return { config: { timeoutMs: 60000, maxOldGenerationSizeMb: 256 }, dispose: async () => {} }
      },
    })
    assert.equal(disposed, true)
    assert.equal(process.env.VITEST, 'original')
    assert.deepEqual(result.defaultAssertions, { timeoutMs: 60000, maxOldGenerationSizeMb: 256 })
    assert.equal(result.shortenedSeam.timeoutMs, 100)
    assert.equal(result.shortenedSeam.busyLoopMs, 500)
    assert.equal(result.shortenedSeam.poolResult, 'extract-timeout')
    assert.equal(result.shortenedSeam.workerTerminated, true)
    assert.equal(result.shortenedSeam.replacementWorkerCreated, true)
    assert.equal(requests[0].debugBusyLoopMs, 500)
    assert.equal(requests[1].debugBusyLoopMs, undefined)
  } finally {
    if (previous === undefined) delete process.env.VITEST
    else process.env.VITEST = previous
  }
})

test('resource probe restores VITEST when default assertions or disposal throw', async () => {
  const previous = process.env.VITEST
  process.env.VITEST = 'original'
  const candidate = candidates.find(entry => entry.id === 'doc-fail-closed')
  try {
    await assert.rejects(runResourceProbe({
      candidate, evidence: 'MOCK',
      createPool: () => ({ config: { timeoutMs: 1, maxOldGenerationSizeMb: 256 }, dispose: async () => {} }),
    }), /timeout/i)
    assert.equal(process.env.VITEST, 'original')
    let disposed = false
    await assert.rejects(runResourceProbe({
      candidate, evidence: 'MOCK',
      createPool: options => (options?.timeoutMs === 100
        ? {
            config: { timeoutMs: 100, maxOldGenerationSizeMb: 256 },
            activeWorkerCount: () => 1,
            extractFile: async () => ({ ok: false, reason: 'extract-timeout' }),
            dispose: async () => { disposed = true; throw new Error('INJECTED_DISPOSE_FAILURE') },
          }
        : {
            config: { timeoutMs: 60000, maxOldGenerationSizeMb: 256 },
            dispose: async () => {},
          }),
    }), /INJECTED_DISPOSE_FAILURE/)
    assert.equal(disposed, true)
    assert.equal(process.env.VITEST, 'original')
  } finally {
    if (previous === undefined) delete process.env.VITEST
    else process.env.VITEST = previous
  }
})

test('prepare-packaged derives absolute paths, real SHA and selected expectations', async (t) => {
  const directory = await temporaryDirectory(t)
  const selectionPath = path.join(directory, 'final-selection.json')
  const outputPath = path.join(directory, 'packaged-input.json')
  const selection = { selections: [
    { format: 'doc', candidateId: 'doc-word-extractor', outcome: 'LOCKED' },
    { format: 'xls', candidateId: 'xls-fail-closed', outcome: 'FAIL-CLOSED-ONLY' },
    { format: 'ppt', candidateId: 'ppt-cfb-current-persist', outcome: 'LOCKED' },
  ] }
  await writeFile(selectionPath, JSON.stringify(selection))
  const input = await preparePackaged({
    selectionPath, outputPath, candidates, fixtureDir: FIXTURE_DIR,
    outputDir: path.join(directory, 'fixtures'),
  })
  assert.match(input.selectionSha256, /^[a-f0-9]{64}$/)
  for (const id of ['D1', 'D3', 'D4-encrypted-doc', 'X1', 'X3-encrypted-xls', 'P1', 'P2', 'P3-encrypted-ppt']) {
    assert.ok(input.samples.some(sample => sample.id === id), `missing packaged sample ${id}`)
  }
  for (const sample of input.samples) {
    assert.equal(path.isAbsolute(sample.path), true)
    assert.match(sample.sha256, /^[a-f0-9]{64}$/)
    for (const branch of sample.expected.oneOf ?? [sample.expected]) {
      assert.ok(['indexed', 'partial', 'skipped'].includes(branch.status))
      assert.equal(branch.evidence, 'E2E-SYNTHETIC')
      if (branch.status === 'skipped') assert.deepEqual(branch.sections, [])
    }
  }
  assert.equal(input.samples.find(sample => sample.id === 'X1').expected.statusReason, 'legacy-xls-unsupported')
  assert.equal(JSON.parse(await readFile(outputPath, 'utf8')).selectionSha256, input.selectionSha256)
})

test('verify-packaged rejects an OK marker and validates selection, SHA and every actual result', async (t) => {
  const directory = await temporaryDirectory(t)
  const fixture = path.join(directory, 'sample.doc')
  await writeFile(fixture, 'fixture')
  const { createHash } = await import('node:crypto')
  const sha256 = createHash('sha256').update('fixture').digest('hex')
  const inputPath = path.join(directory, 'packaged-input.json')
  const outputPath = path.join(directory, 'packaged-matrix.json')
  const input = { selectionSha256: 'a'.repeat(64), samples: [{
    id: 'D4-encrypted-doc', path: fixture, sha256,
    expected: { status: 'skipped', statusReason: 'encrypted', sections: [], locator: null, evidence: 'E2E-SYNTHETIC' },
  }] }
  const inputText = JSON.stringify(input, null, 2)
  await writeFile(inputPath, inputText)
  await writeFile(outputPath, JSON.stringify({ ok: true }))
  await assert.rejects(verifyPackaged({ inputPath, outputPath }), /schema/)
  const validOutput = {
    schema: 'legacy-office-packaged-matrix-v1',
    selectionSha256: input.selectionSha256,
    inputSha256: createHash('sha256').update(inputText).digest('hex'),
    results: [{
      id: 'D4-encrypted-doc', path: fixture, sha256,
      actual: { kind: 'document', status: 'skipped', statusReason: 'encrypted', sections: [], text: '', evidence: 'E2E-SYNTHETIC' },
    }],
  }
  await writeFile(outputPath, JSON.stringify(validOutput))
  assert.equal((await verifyPackaged({ inputPath, outputPath })).ok, true)
  await writeFile(outputPath, JSON.stringify({ ...validOutput, selectionSha256: 'b'.repeat(64) }))
  await assert.rejects(verifyPackaged({ inputPath, outputPath }), /selectionSha256/)
  await writeFile(outputPath, JSON.stringify({
    ...validOutput,
    results: [{ ...validOutput.results[0], actual: { ...validOutput.results[0].actual, statusReason: 'corrupt-ole2' } }],
  }))
  await assert.rejects(verifyPackaged({ inputPath, outputPath }), /statusReason/)
  await writeFile(outputPath, JSON.stringify(validOutput))
  await writeFile(fixture, 'changed')
  await assert.rejects(verifyPackaged({ inputPath, outputPath }), /SHA-256 mismatch/)
})

test('verify-packaged rejects empty expectations and non-document or kind-less actual results', async (t) => {
  const directory = await temporaryDirectory(t)
  const fixture = path.join(directory, 'sample.doc')
  await writeFile(fixture, 'fixture')
  const { createHash } = await import('node:crypto')
  const sha256 = createHash('sha256').update('fixture').digest('hex')
  const inputPath = path.join(directory, 'packaged-input.json')
  const outputPath = path.join(directory, 'packaged-matrix.json')
  const validExpected = { status: 'skipped', statusReason: 'encrypted', sections: [], locator: null, evidence: 'E2E-SYNTHETIC' }
  const buildInput = expected => ({ selectionSha256: 'a'.repeat(64), samples: [{ id: 'D4-encrypted-doc', path: fixture, sha256, expected }] })
  for (const expected of [null, {}, { status: 'skipped' }, { ...validExpected, evidence: 'NOT-A-LEVEL' }]) {
    await writeFile(inputPath, JSON.stringify(buildInput(expected)))
    await assert.rejects(verifyPackaged({ inputPath, outputPath }), /expected|evidence|statusReason|locator|status/u)
  }
  const input = buildInput(validExpected)
  const inputText = JSON.stringify(input, null, 2)
  await writeFile(inputPath, inputText)
  const output = {
    schema: 'legacy-office-packaged-matrix-v1',
    selectionSha256: input.selectionSha256,
    inputSha256: createHash('sha256').update(inputText).digest('hex'),
    results: [{
      id: 'D4-encrypted-doc', path: fixture, sha256,
      actual: { kind: 'document', status: 'skipped', statusReason: 'encrypted', sections: [], text: '', evidence: 'E2E-SYNTHETIC' },
    }],
  }
  await writeFile(outputPath, JSON.stringify(output))
  assert.equal((await verifyPackaged({ inputPath, outputPath })).ok, true)
  for (const actual of [
    { ...output.results[0].actual, kind: 'pool' },
    (({ kind, ...rest }) => rest)(output.results[0].actual),
  ]) {
    await writeFile(outputPath, JSON.stringify({ ...output, results: [{ ...output.results[0], actual }] }))
    await assert.rejects(verifyPackaged({ inputPath, outputPath }), /document/u)
  }
})

test('dependency compare reports only newly introduced direct/transitive/optional packages', () => {
  const baseline = { packages: [{ name: 'existing', version: '1.0.0', relation: 'direct' }] }
  const current = { packages: [
    { name: 'existing', version: '1.0.0', relation: 'direct' },
    { name: 'root-new', version: '1.0.0', relation: 'direct' },
    { name: 'leaf-new', version: '2.0.0', relation: 'transitive' },
    { name: 'native-optional', version: '3.0.0', relation: 'optional', optional: true },
  ] }
  assert.deepEqual(compareDependencySnapshots(baseline, current).introduced.map(entry => entry.name), [
    'root-new', 'leaf-new', 'native-optional',
  ])
})

test('tarball inspection detects native payloads and install scripts without executing them', async () => {
  const { gzipSync } = await import('node:zlib')
  const tar = (entries) => {
    const chunks = []
    for (const entry of entries) {
      const data = Buffer.from(entry.data)
      const header = Buffer.alloc(512)
      header.write(entry.name, 0, 256, 'utf8')
      header.write('0000644\0', 100, 8, 'latin1')
      header.write('0000000\0', 108, 8, 'latin1')
      header.write('0000000\0', 116, 8, 'latin1')
      header.write(`${data.length.toString(8).padStart(11, '0')}\0`, 124, 12, 'latin1')
      header.write('00000000000\0', 136, 12, 'latin1')
      header.fill(0x20, 148, 156)
      header[156] = 0x30
      header.write('ustar\0', 257, 6, 'latin1')
      header.write('00', 263, 2, 'latin1')
      let checksum = 0
      for (const byte of header) checksum += byte
      header.write(`${checksum.toString(8).padStart(6, '0')}\0 `, 148, 8, 'latin1')
      chunks.push(header, data, Buffer.alloc((512 - data.length % 512) % 512))
    }
    return gzipSync(Buffer.concat([...chunks, Buffer.alloc(1024)]))
  }
  const result = inspectTarball(tar([
    { name: 'package/package.json', data: JSON.stringify({ scripts: { install: 'node-gyp rebuild' } }) },
    { name: 'package/prebuilds/darwin-arm64/native.node', data: 'not loaded' },
    { name: 'package/vendor/libvips-cpp.so.42', data: 'versioned shared library' },
    { name: 'package/vendor/libfoo.so.1.2', data: 'versioned shared library' },
  ]))
  assert.equal(result.ok, false)
  assert.match(result.violations.join('\n'), /install script/)
  assert.match(result.violations.join('\n'), /native/)
  assert.match(result.violations.join('\n'), /libvips-cpp\.so\.42/u)
  assert.match(result.violations.join('\n'), /libfoo\.so\.1\.2/u)
})

test('tarball inspection resolves links and long names instead of silently skipping them', async () => {
  const { gzipSync } = await import('node:zlib')
  const header = (name, data, type, linkName = '') => {
    const block = Buffer.alloc(512)
    block.write(name, 0, 100, 'utf8')
    block.write('0000644\0', 100, 8, 'latin1')
    block.write('0000000\0', 108, 8, 'latin1')
    block.write('0000000\0', 116, 8, 'latin1')
    block.write(`${data.length.toString(8).padStart(11, '0')}\0`, 124, 12, 'latin1')
    block.write('00000000000\0', 136, 12, 'latin1')
    block.fill(0x20, 148, 156)
    block[156] = type
    block.write('ustar\0', 257, 6, 'latin1')
    block.write('00', 263, 2, 'latin1')
    if (linkName !== '') block.write(linkName, 157, 100, 'utf8')
    let checksum = 0
    for (const byte of block) checksum += byte
    block.write(`${checksum.toString(8).padStart(6, '0')}\0 `, 148, 8, 'latin1')
    return [block, data, Buffer.alloc((512 - data.length % 512) % 512)]
  }
  const archive = entries => gzipSync(Buffer.concat([...entries.flat(), Buffer.alloc(1024)]))
  const symlink = inspectTarball(archive([
    header('package/link', Buffer.alloc(0), 0x32, '../outside/libnative.so.1'),
  ]))
  assert.equal(symlink.ok, false)
  assert.match(symlink.violations.join('\n'), /symlink.*libnative\.so\.1/u)
  const hardlink = inspectTarball(archive([
    header('package/hard.node', Buffer.alloc(0), 0x31, 'package/other.node'),
  ]))
  assert.equal(hardlink.ok, false)
  assert.match(hardlink.violations.join('\n'), /hardlink.*hard\.node|hard\.node.*hardlink/u)
  const longName = 'package/long/'.padEnd(120, 'x') + 'hidden.dylib'
  const gnu = inspectTarball(archive([
    header('././@LongLink', Buffer.from(`${longName}\0`), 0x4c),
    header('package/truncated', Buffer.from('payload'), 0x30),
  ]))
  assert.equal(gnu.ok, false)
  assert.match(gnu.violations.join('\n'), /hidden\.dylib/u)
  const paxRecord = (() => {
    const body = `path=package/pax/very/long/path/native.node\n`
    const length = Buffer.byteLength(body) + 5
    return Buffer.from(`${String(length).padStart(4, '0')} ${body}`)
  })()
  const pax = inspectTarball(archive([
    header('PaxHeaders.0/entry', paxRecord, 0x78),
    header('package/pax-entry', Buffer.from('payload'), 0x30),
  ]))
  assert.equal(pax.ok, false)
  assert.match(pax.violations.join('\n'), /native\.node/u)
  assert.throws(() => inspectTarball(archive([
    header('package/device', Buffer.alloc(0), 0x33),
  ])), /unsupported tar entry type/iu)
})

test('closure audit enumerates target optional tarballs and fails NOT-EVALUATED on fetch/read errors', async () => {
  const fetched = []
  const evaluations = await auditIntroducedPackages({
    introduced: [{ name: 'root-new', version: '1.0.0', relation: 'direct' }],
    fetchMetadata: async name => {
      if (name === 'root-new') return {
        name, version: '1.0.0', dist: { tarball: 'https://example.invalid/root.tgz' },
        optionalDependencies: { 'native-darwin-arm64': '1.0.0', 'native-win32-x64': '1.0.0' },
      }
      return {
        name, version: '1.0.0', dist: { tarball: `https://example.invalid/${name}.tgz` },
        os: name.includes('darwin') ? ['darwin'] : ['win32'],
        cpu: name.includes('arm64') ? ['arm64'] : ['x64'],
      }
    },
    fetchTarball: async url => {
      fetched.push(url)
      if (url.includes('win32')) throw new Error('INJECTED_FETCH_FAILURE')
      return Buffer.from('not-a-tarball')
    },
    inspectTarball: buffer => {
      if (buffer.toString() === 'not-a-tarball') throw new Error('INJECTED_READ_FAILURE')
      return { ok: true, violations: [], files: [] }
    },
  })
  assert.ok(fetched.some(url => url.includes('darwin')))
  assert.ok(fetched.some(url => url.includes('win32')))
  assert.equal(evaluations.status, 'NOT-EVALUATED')
  assert.match(evaluations.errors.join('\n'), /INJECTED_FETCH_FAILURE/)
})

test('closure audit refuses guessed optional versions and records lockfile provenance', async () => {
  const manifestFor = name => ({
    name, version: '2.0.0', dist: { tarball: `https://example.invalid/${name}-2.0.0.tgz` },
  })
  const guesses = []
  const refused = await auditIntroducedPackages({
    introduced: [{ name: 'root-new', version: '1.0.0', relation: 'direct' }],
    fetchMetadata: async name => (name === 'root-new'
      ? { name, version: '1.0.0', dist: { tarball: 'https://example.invalid/root.tgz' }, optionalDependencies: { 'native-linux-x64': '^2.0.0' } }
      : manifestFor(name)),
    fetchTarball: async url => { guesses.push(url); return Buffer.from('tar') },
    inspectTarball: () => ({ ok: true, violations: [], files: [] }),
  })
  assert.equal(refused.status, 'NOT-EVALUATED')
  assert.match(refused.errors.join('\n'), /lockfile|resolution/u)
  assert.equal(guesses.some(url => url.includes('native-linux-x64')), false)

  const resolvedUrls = []
  const resolved = await auditIntroducedPackages({
    introduced: [{ name: 'root-new', version: '1.0.0', relation: 'direct' }],
    resolveVersion: (name, range) => name === 'native-linux-x64' && range === '^2.0.0'
      ? { version: '2.0.0', source: 'yarn.lock' }
      : null,
    fetchMetadata: async (name, version) => (name === 'root-new'
      ? { name, version: '1.0.0', dist: { tarball: 'https://example.invalid/root.tgz' }, optionalDependencies: { 'native-linux-x64': '^2.0.0' } }
      : { ...manifestFor(name), version }),
    fetchTarball: async url => { resolvedUrls.push(url); return Buffer.from('tar') },
    inspectTarball: () => ({ ok: true, violations: [], files: [] }),
  })
  assert.equal(resolved.status, 'EVALUATED')
  assert.ok(resolvedUrls.some(url => url.includes('native-linux-x64-2.0.0.tgz')))
  const optionalEvaluation = resolved.evaluations.find(entry => entry.name === 'native-linux-x64')
  assert.equal(optionalEvaluation.resolution.source, 'yarn.lock')
  assert.equal(optionalEvaluation.resolution.version, '2.0.0')
})

test('closure audit keeps every target-OS optional tarball in scope and records registry provenance', async () => {
  const fetched = []
  const report = await auditIntroducedPackages({
    introduced: [{ name: 'root-new', version: '1.0.0', relation: 'direct' }],
    resolveVersion: (name, range) => ({ version: '1.0.0', source: 'yarn.lock' }),
    fetchMetadata: async name => (name === 'root-new'
      ? {
          name, version: '1.0.0', dist: { tarball: 'https://example.invalid/root.tgz' },
          optionalDependencies: { 'native-darwin-arm64': '^1.0.0', 'native-win32-x64': '^1.0.0' },
        }
      : { name, version: '1.0.0', dist: { tarball: `https://example.invalid/${name}.tgz` }, os: [name.includes('win32') ? 'win32' : 'darwin'], cpu: [name.includes('arm64') ? 'arm64' : 'x64'] }),
    fetchTarball: async url => { fetched.push(url); return Buffer.from(url) },
    inspectTarball: buffer => (buffer.toString().includes('win32')
      ? { ok: false, violations: ['native payload: package/win32.node'], files: [] }
      : { ok: true, violations: [], files: [] }),
  })
  assert.ok(fetched.some(url => url.includes('darwin')))
  assert.ok(fetched.some(url => url.includes('win32')))
  assert.equal(report.status, 'NATIVE-VIOLATION')
  const rootEvaluation = report.evaluations.find(entry => entry.name === 'root-new')
  assert.equal(rootEvaluation.provenance.source, 'registry')
  assert.equal(rootEvaluation.provenance.tarball, 'https://example.invalid/root.tgz')
})

test('yarn.lock parsing skips the __metadata block and resolves every descriptor of a shared entry', () => {
  const parsed = parseYarnLockVersions([
    '# This file is generated by running "yarn install" inside your project.',
    '',
    '__metadata:',
    '  version: 10',
    '  cacheKey: 10c0',
    '',
    '"native-linux-x64@npm:^2.0.0, native-linux-x64@npm:~2.0.1":',
    '  version: 2.0.2',
    '  resolution: "native-linux-x64@npm:2.0.2"',
    '  checksum: 10c0/0123456789abcdef',
    '  languageName: node',
    '  linkType: hard',
    '',
    '"@scope/native@npm:^1.0.0":',
    '  version: 1.2.3',
    '  resolution: "@scope/native@npm:1.2.3"',
    '  dependencies:',
    '    child-native: "npm:^4.0.0"',
    '',
  ].join('\n'))
  assert.equal(parsed.formatVersion, 10)
  assert.equal(parsed.versions.has('__metadata'), false)
  assert.equal(parsed.versions.get('native-linux-x64@npm:^2.0.0'), '2.0.2')
  assert.equal(parsed.versions.get('native-linux-x64@npm:~2.0.1'), '2.0.2')
  assert.equal(parsed.versions.get('@scope/native@npm:^1.0.0'), '1.2.3')
  assert.equal(parsed.versions.get('native-linux-x64@npm:^9.0.0'), undefined)
})

test('yarn.lock parsing accepts the repository lockfile and distinguishes genuinely absent descriptors', async () => {
  const lockText = await readFile(path.resolve(HERE, '../../../yarn.lock'), 'utf8')
  const workspaceManifest = JSON.parse(await readFile(path.resolve(HERE, '../../package.json'), 'utf8'))
  const parsed = parseYarnLockVersions(lockText)
  assert.equal(parsed.formatVersion, 10)
  assert.ok(parsed.versions.size > 1_000, `expected a populated lockfile, got ${parsed.versions.size} entries`)
  assert.equal(parsed.versions.has('__metadata'), false)
  const semverRange = workspaceManifest.dependencies.semver
  const resolved = parsed.versions.get(`semver@npm:${semverRange}`)
  assert.match(resolved, /^7\.\d+\.\d+$/u, `semver@npm:${semverRange} must resolve from the real lockfile`)
  assert.equal(parsed.versions.get('legacy-office-absent-native@npm:^1.0.0'), undefined)
})

test('optional lock resolver reports provenance and never turns a lock failure into an absent descriptor', async (t) => {
  const resolver = await createYarnLockResolver()
  assert.match(resolver.path, /yarn\.lock$/u)
  assert.equal(resolver.formatVersion, 10)
  assert.ok(resolver.descriptorCount > 1_000, `expected a populated lockfile, got ${resolver.descriptorCount}`)
  const workspaceManifest = JSON.parse(await readFile(path.resolve(HERE, '../../package.json'), 'utf8'))
  const hit = resolver.resolve('semver', workspaceManifest.dependencies.semver)
  assert.equal(hit.source, 'yarn.lock')
  assert.match(hit.version, /^7\.\d+\.\d+$/u)
  assert.equal(resolver.resolve('legacy-office-absent-native', '^1.0.0'), null)

  const directory = await temporaryDirectory(t)
  await assert.rejects(
    createYarnLockResolver({ lockPath: path.join(directory, 'missing.lock') }),
    /Yarn lockfile/u,
  )
  const brokenPath = path.join(directory, 'broken.lock')
  await writeFile(brokenPath, '"broken@npm:^1.0.0":\n  resolution: "broken@npm:1.0.0"\n')
  await assert.rejects(createYarnLockResolver({ lockPath: brokenPath }), /broken@npm:\^1\.0\.0.*version/u)
  const metadataLessPath = path.join(directory, 'no-metadata.lock')
  await writeFile(metadataLessPath, '"broken@npm:^1.0.0":\n  version: 1.0.0\n  resolution: "broken@npm:1.0.0"\n')
  await assert.rejects(createYarnLockResolver({ lockPath: metadataLessPath }), /__metadata/u)
  const legacyPath = path.join(directory, 'legacy-v1.lock')
  await writeFile(legacyPath, 'broken@^1.0.0:\n  version "1.0.0"\n')
  await assert.rejects(createYarnLockResolver({ lockPath: legacyPath }), /Malformed Yarn lockfile field/u)
})

test('closure audit surfaces an unevaluable lockfile as scoped NOT-EVALUATED instead of an absent entry', async () => {
  const report = await auditIntroducedPackages({
    introduced: [{ name: 'root-new', version: '1.0.0', relation: 'direct' }],
    resolveVersion: () => { throw new Error('Yarn lockfile is not evaluable: INJECTED_LOCK_FAILURE') },
    fetchMetadata: async name => ({
      name, version: '1.0.0', dist: { tarball: `https://example.invalid/${name}.tgz` },
      optionalDependencies: { 'native-linux-x64': '^2.0.0' },
    }),
    fetchTarball: async () => Buffer.from('tar'),
    inspectTarball: () => ({ ok: true, violations: [], files: [] }),
  })
  assert.equal(report.status, 'NOT-EVALUATED')
  assert.match(report.errors.join('\n'), /INJECTED_LOCK_FAILURE/u)
  assert.doesNotMatch(report.errors.join('\n'), /No yarn\.lock or installed resolution/u)
  const evaluation = report.evaluations.find(entry => entry.name === 'root-new')
  assert.equal(evaluation.status, 'NOT-EVALUATED')
})

test('dependency snapshot rethrows genuine required failures of installed optional packages', async (t) => {
  const directory = await temporaryDirectory(t)
  const workspace = path.join(directory, 'workspace')
  await import('node:fs/promises').then(({ mkdir }) => mkdir(path.join(workspace, 'node_modules/optional-parent'), { recursive: true }))
  await import('node:fs/promises').then(({ writeFile: write }) => Promise.all([
    write(path.join(workspace, 'package.json'), JSON.stringify({
      name: 'fixture-workspace', version: '1.0.0', optionalDependencies: { 'optional-parent': '1.0.0' },
    })),
    write(path.join(workspace, 'node_modules/optional-parent/package.json'), JSON.stringify({
      name: 'optional-parent', version: '1.0.0', dependencies: { 'required-child': '1.0.0' },
    })),
  ]))
  await assert.rejects(snapshotDependencies({ workspaceRoot: workspace }), /required-child/u)

  const absentWorkspace = path.join(directory, 'absent')
  await import('node:fs/promises').then(({ mkdir }) => mkdir(absentWorkspace, { recursive: true }))
  await import('node:fs/promises').then(({ writeFile: write }) => write(path.join(absentWorkspace, 'package.json'), JSON.stringify({
    name: 'absent-workspace', version: '1.0.0', optionalDependencies: { 'absent-native': '1.0.0' },
  })))
  const snapshot = await snapshotDependencies({ workspaceRoot: absentWorkspace })
  assert.equal(snapshot.packageCount, 0)
})

test('audit closure writes a candidate-scoped NOT-EVALUATED artifact for input failures', async (t) => {
  const directory = await temporaryDirectory(t)
  const outputPath = path.join(directory, 'closure.json')
  const auditScript = path.join(HERE, 'audit.mjs')
  const { spawnSync } = await import('node:child_process')
  const run = args => spawnSync(process.execPath, [auditScript, 'closure', ...args], { encoding: 'utf8' })
  const unknownCandidate = run(['--candidate', 'not-a-candidate', '--baseline', path.join(directory, 'missing.json'), '--output', outputPath])
  assert.notEqual(unknownCandidate.status, 0)
  const unknownReport = JSON.parse(await readFile(outputPath, 'utf8'))
  assert.equal(unknownReport.status, 'NOT-EVALUATED')
  assert.equal(unknownReport.candidateId, 'not-a-candidate')
  assert.match(unknownReport.errors.join('\n'), /Unknown candidate/u)

  const badBaseline = run(['--candidate', 'doc-word-extractor', '--baseline', path.join(directory, 'missing.json'), '--output', outputPath])
  assert.notEqual(badBaseline.status, 0)
  const baselineReport = JSON.parse(await readFile(outputPath, 'utf8'))
  assert.equal(baselineReport.status, 'NOT-EVALUATED')
  assert.equal(baselineReport.candidateId, 'doc-word-extractor')
  assert.equal(baselineReport.ok, false)
})

test('app root resolution handles exactly the six contract mappings and rejects anything else', async (t) => {
  const directory = await temporaryDirectory(t)
  const mappings = [
    ['mac-arm64', 'HuaAnWork.app/Contents/Resources/app'],
    ['mac', 'HuaAnWork.app/Contents/Resources/app'],
    ['mac-universal', 'HuaAnWork.app/Contents/Resources/app'],
    ['win-unpacked', 'resources/app'],
    ['linux-unpacked', 'resources/app'],
    ['linux-arm64-unpacked', 'resources/app'],
  ]
  for (const [outName, relativeRoot] of mappings) {
    const root = path.join(directory, outName, relativeRoot)
    await import('node:fs/promises').then(({ mkdir }) => mkdir(root, { recursive: true }))
    assert.equal((await resolveAppRoot(path.join(directory, outName))).appRoot, root)
  }
  await assert.rejects(resolveAppRoot(path.join(directory, 'missing')), /app root/)
  for (const wildcard of ['mac-other', 'mac-arm64-extra', 'win-x64']) {
    const unsupported = path.join(directory, wildcard)
    await import('node:fs/promises').then(({ mkdir }) => mkdir(path.join(unsupported, 'HuaAnWork.app/Contents/Resources/app'), { recursive: true }))
    await assert.rejects(resolveAppRoot(unsupported), /unsupported --app-out-dir/u)
  }
  const ambiguous = path.join(directory, 'mac-ambiguous', 'mac')
  await import('node:fs/promises').then(({ mkdir }) => Promise.all([
    mkdir(path.join(ambiguous, 'One.app/Contents/Resources/app'), { recursive: true }),
    mkdir(path.join(ambiguous, 'Two.app/Contents/Resources/app'), { recursive: true }),
  ]))
  await assert.rejects(resolveAppRoot(ambiguous), /ambiguous/)
})

test('package compare counts actual additions, removals, changes, bytes, budget and native violations', () => {
  const diff = compareTrees(
    [
      { path: 'a.js', bytes: 10, sha256: 'a' }, { path: 'removed.js', bytes: 7, sha256: 'r' },
      { path: 'changed.js', bytes: 5, sha256: 'old' },
    ],
    [
      { path: 'a.js', bytes: 10, sha256: 'a' }, { path: 'b.js', bytes: 20, sha256: 'b' },
      { path: 'changed.js', bytes: 12, sha256: 'new' }, { path: 'bad.node', bytes: 3, sha256: 'n' },
      { path: 'libversioned.so.42', bytes: 4, sha256: 's' },
    ],
  )
  assert.deepEqual(diff.added.map(entry => entry.path), ['b.js', 'bad.node', 'libversioned.so.42'])
  assert.deepEqual(diff.removed.map(entry => entry.path), ['removed.js'])
  assert.deepEqual(diff.changed, [{
    path: 'changed.js', beforeBytes: 5, afterBytes: 12, bytesDelta: 7, beforeSha256: 'old', afterSha256: 'new',
  }])
  assert.equal(diff.addedBytes, 27)
  assert.equal(diff.removedBytes, 7)
  assert.equal(diff.netBytes, 27)
  assert.equal(diff.ok, false)
  assert.match(diff.removalViolations.join('\n'), /removed\.js/u)
  assert.match(diff.nativeViolations.join('\n'), /bad\.node/u)
  assert.match(diff.nativeViolations.join('\n'), /libversioned\.so\.42/u)
  const overBudget = compareTrees([], Array.from({ length: 1501 }, (_, index) => ({ path: `${index}.js`, bytes: 1, sha256: 'x' })))
  assert.match(overBudget.budgetViolations.join('\n'), /1500/)
})

test('package compare fails removals and an empty candidate instead of reporting zero additions', () => {
  const removed = compareTrees([{ path: 'a.js', bytes: 10, sha256: 'a' }], [])
  assert.equal(removed.ok, false)
  assert.equal(removed.addedFiles, 0)
  assert.deepEqual(removed.removalViolations, ['removed file without an allowlist: a.js'])
  const baseline = {
    schema: 'legacy-office-package-inventory-v1', appRoot: '/baseline', platform: 'darwin', arch: 'arm64',
    fileCount: 1, totalBytes: 10, files: [{ path: 'a.js', kind: 'file', bytes: 10, sha256: 'a'.repeat(64) }],
  }
  assert.throws(() => compareInventories(baseline, {
    ...baseline, appRoot: '/candidate', fileCount: 0, totalBytes: 0, files: [],
  }), /non-empty|empty/u)
})

test('inventory compare validates schema, counts, totals, SHA, kind, platform and arch', () => {
  const baseline = {
    schema: 'legacy-office-package-inventory-v1', appRoot: '/baseline', platform: 'darwin', arch: 'arm64',
    fileCount: 1, totalBytes: 10, files: [{ path: 'a.js', kind: 'file', bytes: 10, sha256: 'a'.repeat(64) }],
  }
  const candidate = { ...baseline, appRoot: '/candidate' }
  assert.equal(compareInventories(baseline, candidate).ok, true)
  const invalidCandidates = [
    [{ ...candidate, schema: 'other' }, /schema/u],
    [{ ...candidate, fileCount: 2 }, /fileCount/u],
    [{ ...candidate, totalBytes: 11 }, /totalBytes/u],
    [{ ...candidate, platform: 'win32' }, /platform\/arch|platform/u],
    [{ ...candidate, arch: 'ia32' }, /platform\/arch|arch/u],
    [{ ...candidate, files: [{ ...candidate.files[0], sha256: 'zz' }] }, /sha256/ui],
    [{ ...candidate, files: [{ ...candidate.files[0], kind: 'device' }] }, /kind/u],
    [{ ...candidate, files: [{ ...candidate.files[0], bytes: -1 }], totalBytes: -1 }, /bytes/u],
    [{ ...candidate, files: undefined }, /files/u],
  ]
  for (const [invalid, pattern] of invalidCandidates) {
    assert.throws(() => compareInventories(baseline, invalid), pattern)
  }
  assert.throws(() => compareInventories(baseline, { ...candidate, files: [{ path: '/abs.js', kind: 'file', bytes: 1, sha256: 'a'.repeat(64) }], fileCount: 1, totalBytes: 1 }), /canonical/u)
})

test('package compare rejects aliasing paths and unsafe totals', () => {
  for (const unsafe of ['/abs/a.js', '../a.js', './a.js', 'dir\\a.js', 'a//b.js', 'a/../b.js', '.']) {
    assert.throws(
      () => compareTrees([], [{ path: unsafe, bytes: 1, sha256: 'a' }]),
      /canonical/u,
      unsafe,
    )
  }
  assert.throws(() => compareTrees([], [
    { path: 'a.js', bytes: Number.MAX_SAFE_INTEGER, sha256: 'a' },
    { path: 'b.js', bytes: Number.MAX_SAFE_INTEGER, sha256: 'b' },
  ]), /safe/u)
})

test('inventory has no 60000-file cap and propagates lstat/read failures', async () => {
  const names = Array.from({ length: 60001 }, (_, index) => `f${index}`)
  const root = path.join(tmpdir(), 'virtual-inventory')
  const virtualFs = {
    lstat: async target => {
      if (target === root) return { isDirectory: () => true, isSymbolicLink: () => false, isFile: () => false }
      return { isDirectory: () => false, isSymbolicLink: () => false, isFile: () => true, size: 0 }
    },
    readdir: async () => names,
    readFile: async () => Buffer.alloc(0),
    readlink: async () => { throw new Error('unexpected readlink') },
  }
  const inventory = await inventoryTree(root, virtualFs)
  assert.equal(inventory.fileCount, 60001)
  assert.equal(inventory.files.length, 60001)
  await assert.rejects(inventoryTree(root, { ...virtualFs, lstat: async () => { throw new Error('INJECTED_LSTAT_FAILURE') } }), /INJECTED_LSTAT_FAILURE/)
  await assert.rejects(inventoryTree(root, { ...virtualFs, readFile: async () => { throw new Error('INJECTED_READ_FAILURE') } }), /INJECTED_READ_FAILURE/)
})

test('manifest covers all matrix classes, exact selected candidates and implemented deterministic generators', async (t) => {
  const manifest = JSON.parse(await readFile(path.join(FIXTURE_DIR, 'manifest.json'), 'utf8'))
  const validated = validateManifest(manifest, { candidates, generatorIds: legacyOfficeGeneratorIds })
  assert.equal(validated.ok, true)
  assert.deepEqual([...new Set(manifest.samples.map(sample => sample.classId))].sort(), [
    'D1', 'D2', 'D3', 'D4', 'M1', 'P1', 'P2', 'P3', 'R1', 'X1', 'X2', 'X3',
  ])
  assert.equal(new Set(manifest.samples.map(sample => sample.id)).size, manifest.samples.length)
  for (const sample of manifest.samples) {
    assert.ok(legacyOfficeGeneratorIds.includes(sample.generator), sample.generator)
    const first = generateLegacyOfficeFixture(sample.generator)
    const second = generateLegacyOfficeFixture(sample.generator)
    assert.ok(Buffer.isBuffer(first))
    assert.deepEqual(first, second, `${sample.generator} is not deterministic`)
    assert.ok(sample.requiredText.every(value => typeof value === 'string'))
    assert.ok(sample.forbiddenText.every(value => typeof value === 'string'))
    for (const [candidateId, expectation] of Object.entries(sample.expectedByCandidate)) {
      assert.ok(candidates.some(candidate => candidate.id === candidateId), candidateId)
      for (const branch of expectation.oneOf ?? [expectation]) {
        assert.ok(Object.hasOwn(branch, 'status'), `${sample.id}/${candidateId} status`)
        assert.ok(Object.hasOwn(branch, 'statusReason'), `${sample.id}/${candidateId} statusReason`)
        assert.ok(Object.hasOwn(branch, 'locator'), `${sample.id}/${candidateId} locator`)
        assert.equal(branch.evidence, 'E2E-SYNTHETIC')
        if (branch.status === 'skipped') assert.deepEqual(branch.sections, [], `${sample.id}/${candidateId}`)
      }
    }
  }
  const directory = await temporaryDirectory(t)
  const materialized = await materializeManifest({ manifest, fixtureDir: FIXTURE_DIR, outputDir: directory, candidates })
  assert.equal(materialized.length, manifest.samples.length)
  for (const sample of materialized) await verifyFixtureFile(sample.path, sample.sha256)
})

test('global resolver adds empty sections to every skipped R1/X3 outcome without rewriting candidates', () => {
  for (const candidate of candidates) {
    for (const sampleId of ['R1-oversized-record', 'R1-ole2-sector-loop', 'R1-ole2-sector-overlap', 'X3-oversized-or-malformed-record']) {
      const sample = {
        id: sampleId,
        classId: sampleId.startsWith('X') ? 'X3' : 'R1',
        caseId: sampleId.replace(/^(?:R1|X3)-/u, ''),
        format: candidate.format,
      }
      let resolved
      try { resolved = resolveCandidateExpectation({ candidate, sample, evidence: 'UNIT' }) } catch { continue }
      for (const branch of resolved.oneOf ?? [resolved]) {
        if (branch.status === 'skipped') assert.deepEqual(branch.sections, [], `${candidate.id}/${sampleId}`)
      }
    }
  }
})

test('P1 current chain follows MS-PPT CurrentUserAtom, UserEditAtom, PersistDirectoryAtom and SlidePersistAtom layouts', () => {
  const streams = readCfbStreams(generateLegacyOfficeFixture('p1-current-slides'))
  const current = pptRecords(streams.get('Current User'))
  assert.equal(current.length, 1)
  assert.equal(current[0].type, 0x0ff6)
  const currentUser = current[0].payload
  assert.equal(currentUser.readUInt32LE(0), 0x14, 'CurrentUserAtom size MUST be 0x14')
  assert.equal(currentUser.readUInt32LE(4), 0xe391c05f, 'unencrypted headerToken')
  assert.equal(currentUser.readUInt16LE(12), 0, 'lenUserName')
  assert.equal(currentUser.readUInt16LE(14), 0x03f4, 'docFileVersion')
  assert.equal(currentUser.readUInt8(16), 3, 'majorVersion')
  assert.equal(currentUser.readUInt8(17), 0, 'minorVersion')
  assert.ok([8, 9].includes(currentUser.readUInt32LE(20)), 'relVersion MUST be 8 or 9')

  const document = streams.get('PowerPoint Document')
  const records = pptRecords(document)
  const userEditOffset = currentUser.readUInt32LE(8)
  const userEdit = records.find(record => record.type === 0x0ff5)
  assert.ok(userEdit, 'UserEditAtom must be reachable')
  assert.equal(userEdit.offset, userEditOffset, 'offsetToCurrentEdit must point at the UserEditAtom')
  const edit = userEdit.payload
  assert.equal(edit.readUInt16LE(4), 0, 'UserEditAtom version SHOULD be 0')
  assert.equal(edit.readUInt8(6), 0, 'minorVersion')
  assert.equal(edit.readUInt8(7), 3, 'majorVersion MUST be 3')
  assert.equal(edit.readUInt32LE(0), 257, 'lastSlideIdRef must identify the last slide')
  const offsetLastEdit = edit.readUInt32LE(8)
  const persistDirectoryOffset = edit.readUInt32LE(12)
  assert.equal(offsetLastEdit, 0)
  assert.ok(persistDirectoryOffset > offsetLastEdit && persistDirectoryOffset < userEdit.offset, 'persist directory must sit below UserEditAtom')
  assert.equal(edit.readUInt32LE(16), 1, 'docPersistIdRef MUST be 1')
  assert.ok(edit.readUInt32LE(20) > 3, 'persistIdSeed must cover all persist ids')

  const persistDirectory = records.find(record => record.offset === persistDirectoryOffset)
  assert.equal(persistDirectory.type, 0x1772)
  const entries = []
  for (let offset = 0; offset + 8 <= persistDirectory.payload.length; offset += 8) {
    const identity = persistDirectory.payload.readUInt32LE(offset)
    const count = identity >>> 20
    assert.equal(count, 1)
    const persistId = identity & 0xfffff
    const target = persistDirectory.payload.readUInt32LE(offset + 4)
    assert.ok(target >= offsetLastEdit && target < persistDirectoryOffset)
    entries.push({ persistId, target })
  }
  assert.deepEqual(entries.map(entry => entry.persistId), [1, 2, 3])
  assert.equal(entries[0].target, records[0].offset, 'DocumentContainer persist object')
  const slideContainers = records.filter(record => record.type === 0x03ee)
  assert.deepEqual(entries.slice(1).map(entry => entry.target), slideContainers.map(record => record.offset))

  const slidePersistAtoms = []
  const collect = record => {
    if (record.type === 0x03f3) slidePersistAtoms.push(record)
    if (record.type === 0x03e8 || record.type === 0x0ff0) {
      for (const child of pptRecords(record.payload)) collect(child)
    }
  }
  for (const record of records) collect(record)
  assert.equal(slidePersistAtoms.length, 2)
  assert.deepEqual(slidePersistAtoms.map(atom => atom.payload.readUInt32LE(8)), [1, 1], 'cTexts must be 1')
  assert.deepEqual(slidePersistAtoms.map(atom => atom.payload.readUInt32LE(12)), [256, 257], 'slideId at documented offset')
  assert.deepEqual(slidePersistAtoms.map(atom => atom.payload.readUInt32LE(0)), [2, 3])
})

test('P2 incremental chain links the previous edit and excludes the deleted slide from the current directory', () => {
  const streams = readCfbStreams(generateLegacyOfficeFixture('p2-incremental-deleted-slide'))
  const document = streams.get('PowerPoint Document')
  const currentUser = pptRecords(streams.get('Current User'))[0].payload
  const userEditOffset = currentUser.readUInt32LE(8)
  assert.equal(document.readUInt16LE(userEditOffset + 2), 0x0ff5)
  const edit = document.subarray(userEditOffset + 8, userEditOffset + 36)
  const offsetLastEdit = edit.readUInt32LE(8)
  const persistDirectoryOffset = edit.readUInt32LE(12)
  assert.ok(offsetLastEdit > 0, 'incremental edit must reference the previous UserEditAtom')
  assert.equal(document.readUInt16LE(offsetLastEdit + 2), 0x0ff5)
  assert.ok(persistDirectoryOffset > offsetLastEdit && persistDirectoryOffset < userEditOffset)
  const directoryLength = document.readUInt32LE(persistDirectoryOffset + 4)
  for (let offset = persistDirectoryOffset + 8; offset + 8 <= persistDirectoryOffset + 8 + directoryLength; offset += 8) {
    const target = document.readUInt32LE(offset + 4)
    assert.ok(target >= offsetLastEdit && target < persistDirectoryOffset)
  }
})

test('P3 declares encryption through CurrentUserAtom, CryptSession10Container and the EncryptedSummary stream', () => {
  const streams = readCfbStreams(generateLegacyOfficeFixture('p3-encrypted-ppt'))
  const currentUser = pptRecords(streams.get('Current User'))[0].payload
  assert.equal(currentUser.readUInt32LE(4), 0xf3d1c4df, 'encrypted headerToken')
  assert.ok(streams.has('EncryptedSummary'), 'stream name MUST be EncryptedSummary')
  assert.equal(streams.has('EncryptionSummary'), false)
  const document = streams.get('PowerPoint Document')
  const records = pptRecords(document)
  const userEdits = records.filter(record => record.type === 0x0ff5)
  assert.equal(userEdits.length, 1, 'encrypted stream MUST contain exactly one UserEditAtom')
  const edit = userEdits[0].payload
  assert.equal(edit.length, 0x20, 'encrypted UserEditAtom must carry encryptSessionPersistIdRef')
  const encryptPersistId = edit.readUInt32LE(28)
  const persistDirectoryOffset = edit.readUInt32LE(12)
  const persistDirectory = records.find(record => record.offset === persistDirectoryOffset)
  assert.equal(persistDirectory.type, 0x1772)
  let cryptSessionOffset
  for (let offset = 0; offset + 8 <= persistDirectory.payload.length; offset += 8) {
    const identity = persistDirectory.payload.readUInt32LE(offset)
    if ((identity & 0xfffff) === encryptPersistId) cryptSessionOffset = persistDirectory.payload.readUInt32LE(offset + 4)
  }
  assert.ok(cryptSessionOffset !== undefined, 'encryptSessionPersistIdRef must resolve')
  assert.equal(document.readUInt16LE(cryptSessionOffset + 2), 0x2f14, 'CryptSession10Container record type')
  assert.equal(document.readUInt16LE(cryptSessionOffset) & 0xf, 0xf, 'CryptSession10Container recVer MUST be 0xF')
  const cryptSession = records.find(record => record.offset === cryptSessionOffset).payload
  assert.equal(cryptSession.readUInt16LE(0), 3, 'CryptSession10Container vMajor')
  assert.equal(cryptSession.readUInt16LE(2), 2, 'CryptSession10Container vMinor')
  const encryptionHeaderSize = cryptSession.readUInt32LE(8)
  assert.equal(encryptionHeaderSize, cryptSession.length - 12 - 60, 'EncryptionHeaderSize excludes the RC4 verifier')
  const encryptionHeader = cryptSession.subarray(12, 12 + encryptionHeaderSize)
  const cbName = encryptionHeader.readUInt32LE(32)
  assert.equal(cbName % 2, 0, 'cbName MUST count bytes of a UTF-16 name')
  const cspName = encryptionHeader.subarray(36, 36 + cbName)
  assert.equal(cspName.readUInt16LE(cbName - 2), 0, 'CSPName MUST be NUL terminated')
  assert.equal(cspName.toString('utf16le'), 'Microsoft Base Cryptographic Provider v1.0\u0000')
})

test('R1 oversized PPT shifts the whole chain by the oversized record length', () => {
  const streams = readCfbStreams(generateLegacyOfficeFixture('r1-ppt-oversized-record'))
  const document = streams.get('PowerPoint Document')
  assert.equal(document.readUInt16LE(2), 0x0fa0, 'oversized record leads the stream')
  assert.equal(document.readUInt32LE(4), 0x7fffffff)
  const currentUser = pptRecords(streams.get('Current User'))[0].payload
  const userEditOffset = currentUser.readUInt32LE(8)
  assert.ok(userEditOffset > 8, 'CurrentUserAtom must point past the oversized record')
  assert.equal(document.readUInt16LE(userEditOffset + 2), 0x0ff5)
  const edit = document.subarray(userEditOffset + 8, userEditOffset + 36)
  const persistDirectoryOffset = edit.readUInt32LE(12)
  assert.ok(persistDirectoryOffset > 8 && persistDirectoryOffset < userEditOffset)
  const directoryLength = document.readUInt32LE(persistDirectoryOffset + 4)
  assert.ok(directoryLength > 0)
  for (let offset = persistDirectoryOffset + 8; offset + 8 <= persistDirectoryOffset + 8 + directoryLength; offset += 8) {
    const target = document.readUInt32LE(offset + 4)
    assert.ok(target >= 8, 'persist offset must be shifted by the oversized record length')
    assert.ok(target < persistDirectoryOffset)
  }
})

test('D2 contains a real Word table (cell marks, TAP and PlcfHdd) instead of overclaimed paragraphs', () => {
  const streams = readCfbStreams(generateLegacyOfficeFixture('d2-body-table-headers'))
  const word = streams.get('WordDocument')
  const table = streams.get('1Table')
  const mainText = 'D2_正文\rD2_表格表头\x07D2_表格单元格甲\x07\x07D2_表格单元格乙\r'
  const headerText = 'D2_页眉\r\rD2_页脚\r\r\r'
  assert.equal(decodeUtf16(word.subarray(1024, 1024 + mainText.length * 2)), mainText)
  assert.equal(decodeUtf16(word.subarray(1024 + mainText.length * 2, 1024 + (mainText.length + headerText.length) * 2)), headerText)
  assert.equal(word.readUInt32LE(76), mainText.length, 'ccpText')
  assert.equal(word.readUInt32LE(84), headerText.length, 'ccpHdd')

  const plcfHddOffset = word.readUInt32LE(242)
  const plcfHddLength = word.readUInt32LE(246)
  assert.equal(plcfHddLength, 14 * 4)
  const headerStories = []
  for (let index = 0; index < 14; index += 1) headerStories.push(table.readUInt32LE(plcfHddOffset + index * 4))
  assert.deepEqual(headerStories, [0, 0, 0, 0, 0, 0, 0, 0, 7, 7, 14, 14, 14, headerText.length])
  assert.equal(headerStories[12], headerText.length - 1, 'second-to-last PlcfHdd CP MUST equal ccpHdd-1')

  const papxPlcOffset = word.readUInt32LE(258)
  assert.equal(word.readUInt32LE(262), 12)
  assert.equal(table.readUInt32LE(papxPlcOffset), 1024, 'PlcBtePapx start FC')
  assert.equal(table.readUInt32LE(papxPlcOffset + 4), 1024 + (mainText.length + headerText.length) * 2, 'PlcBtePapx end FC')
  const papxPage = word.subarray(table.readUInt32LE(papxPlcOffset + 8) * 512)
  assert.equal(papxPage[511], 10, 'PapxFkp cpara')
  const offsets = [1, 2, 3].map(index => papxPage[44 + index * 13])
  assert.ok(offsets.every(value => value > 0), 'table cell and row paragraphs must carry PAPX')
  const props = offsets.map(value => papxPage.subarray(value * 2 + 1, value * 2 + 1 + (papxPage[value * 2] * 2 - 1)))
  assert.ok(props[0].includes(Buffer.from([0x16, 0x24])), 'cell paragraph sprmPFInTable')
  assert.ok(props[0].includes(Buffer.from([0x49, 0x66])), 'cell paragraph sprmPItap')
  assert.ok(props[2].includes(Buffer.from([0x17, 0x24])), 'row mark sprmPFTtp')
  assert.ok(props[2].includes(Buffer.from([0x08, 0xd6])), 'row mark sprmTDefTable')
  assert.equal(papxPage[44], 0, 'body paragraph before the table stays default')

  const chpxPlcOffset = word.readUInt32LE(250)
  assert.equal(word.readUInt32LE(254), 12)
  const chpxPage = word.subarray(table.readUInt32LE(chpxPlcOffset + 8) * 512)
  assert.equal(chpxPage[511], 1, 'ChpxFkp crun')
  assert.equal(chpxPage.readUInt32LE(0), 1024)
  assert.equal(chpxPage.readUInt32LE(4), 1024 + (mainText.length + headerText.length) * 2)
})

test('package compare keeps rebuilt pre-existing native strict by default and allows only exact same-size file rebuilds when opted in', () => {
  const nativePath = 'node_modules/fs-ext/prebuilds/darwin-arm64/electron.abi149.node'
  const beforeSha = '1'.repeat(64)
  const afterSha = '2'.repeat(64)
  const baseline = [{ path: nativePath, kind: 'file', bytes: 62312, sha256: beforeSha }]
  const candidateSameBytes = [{ path: nativePath, kind: 'file', bytes: 62312, sha256: afterSha }]

  const strictDiff = compareTrees(baseline, candidateSameBytes)
  assert.equal(strictDiff.ok, false)
  assert.deepEqual(strictDiff.nativeViolations, [`native payload added or changed: ${nativePath}`])
  assert.deepEqual(strictDiff.rebuiltPreexistingNativeAllowed, [])

  const optedInDiff = compareTrees(baseline, candidateSameBytes, { allowRebuiltPreexistingNative: [nativePath] })
  assert.equal(optedInDiff.ok, true)
  assert.deepEqual(optedInDiff.nativeViolations, [])
  assert.deepEqual(optedInDiff.rebuiltPreexistingNativeAllowed, [{
    path: nativePath,
    bytes: 62312,
    beforeSha256: beforeSha,
    afterSha256: afterSha,
    reason: 'pre-existing native prebuild rebuilt with identical byte size',
  }])

  const addedSamePath = compareTrees([], candidateSameBytes, { allowRebuiltPreexistingNative: [nativePath] })
  assert.equal(addedSamePath.ok, false)
  assert.deepEqual(addedSamePath.nativeViolations, [`native payload added or changed: ${nativePath}`])
  assert.deepEqual(addedSamePath.rebuiltPreexistingNativeAllowed, [])

  const sizeChanged = compareTrees(baseline, [{ path: nativePath, kind: 'file', bytes: 62313, sha256: afterSha }], {
    allowRebuiltPreexistingNative: [nativePath],
  })
  assert.equal(sizeChanged.ok, false)
  assert.deepEqual(sizeChanged.nativeViolations, [`native payload added or changed: ${nativePath}`])

  const symlinkChanged = compareTrees(
    [{ path: nativePath, kind: 'symlink', bytes: 0, target: 'a.node', sha256: beforeSha }],
    [{ path: nativePath, kind: 'symlink', bytes: 0, target: 'b.node', sha256: afterSha }],
    { allowRebuiltPreexistingNative: [nativePath] },
  )
  assert.equal(symlinkChanged.ok, false)
  assert.deepEqual(symlinkChanged.nativeViolations, [`native payload added or changed: ${nativePath}`])

  for (const invalid of ['node_modules/fs-ext/*.node', 'node_modules/fs-ext/prebuilds/darwin-arm64/electron.abi14?.node', '../escape.node', '/abs.node', 'a\\b.node']) {
    assert.throws(() => compareTrees(baseline, candidateSameBytes, { allowRebuiltPreexistingNative: [invalid] }), /Unsafe|canonical/u)
  }
  assert.throws(() => compareTrees(baseline, candidateSameBytes, { allowRebuiltPreexistingNative: [nativePath, nativePath] }), /Duplicate/u)
})
