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
  inspectTarball,
} from './audit.mjs'
import {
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

test('selection install dedupes LOCKED dependencies and skips fail-closed targets', async () => {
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
  ]))
  assert.equal(result.ok, false)
  assert.match(result.violations.join('\n'), /install script/)
  assert.match(result.violations.join('\n'), /native/)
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

test('app root resolution handles all planned platform mappings and rejects ambiguity', async (t) => {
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
  const ambiguous = path.join(directory, 'mac-ambiguous')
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
    ],
  )
  assert.deepEqual(diff.added.map(entry => entry.path), ['b.js', 'bad.node'])
  assert.deepEqual(diff.removed.map(entry => entry.path), ['removed.js'])
  assert.deepEqual(diff.changed, [{
    path: 'changed.js', beforeBytes: 5, afterBytes: 12, bytesDelta: 7, beforeSha256: 'old', afterSha256: 'new',
  }])
  assert.equal(diff.addedBytes, 23)
  assert.equal(diff.removedBytes, 7)
  assert.equal(diff.netBytes, 23)
  assert.match(diff.nativeViolations.join('\n'), /bad\.node/)
  const overBudget = compareTrees([], Array.from({ length: 1501 }, (_, index) => ({ path: `${index}.js`, bytes: 1, sha256: 'x' })))
  assert.match(overBudget.budgetViolations.join('\n'), /1500/)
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
