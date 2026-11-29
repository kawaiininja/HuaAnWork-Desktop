import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { isDeepStrictEqual } from 'node:util'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const WORKSPACE_ROOT = path.resolve(HERE, '../..')
const REPOSITORY_ROOT = path.resolve(WORKSPACE_ROOT, '..')
const DEFAULT_FIXTURE_DIR = path.join(WORKSPACE_ROOT, 'tests/fixtures/knowledge/legacy-office')
const EVIDENCE_LEVELS = new Set(['E2E-REAL', 'E2E-SYNTHETIC', 'UNIT', 'MOCK', 'BLOCKED'])

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex')
}

function clone(value) {
  return value === undefined ? undefined : structuredClone(value)
}

function candidateById(candidates, candidateId) {
  const candidate = candidates.find(entry => entry.id === candidateId)
  if (candidate === undefined) throw new Error(`Unknown candidate: ${candidateId}`)
  return candidate
}

function rawCandidateExpectation(candidate, sample) {
  const group = candidate.expected?.[sample.classId]
  if (group === undefined) throw new Error(`Candidate ${candidate.id} has no ${sample.classId} expectation`)
  if (sample.classId === 'M1') return group.outcome
  if (sample.classId === 'R1') {
    const expectation = group.documentCases?.[sample.caseId]
    if (expectation === undefined) throw new Error(`Candidate ${candidate.id} has no R1/${sample.caseId} expectation`)
    return expectation
  }
  if (['D4', 'X3', 'P3'].includes(sample.classId)) {
    const expectation = group.cases?.[sample.caseId]
    if (expectation === undefined) throw new Error(`Candidate ${candidate.id} has no ${sample.classId}/${sample.caseId} expectation`)
    return expectation
  }
  return group
}

function expectedLocators(raw) {
  if (raw.status === 'skipped') return null
  if (Array.isArray(raw.sheets)) return raw.sheets.map(sheet => clone(sheet.coordinate))
  if (Array.isArray(raw.slides)) return raw.slides.map(slide => ({ kind: 'slide', slide: slide.slide }))
  if (raw.coordinateKind === 'file') return { kind: 'file' }
  if (raw.status === 'partial') return raw.locator ?? null
  return null
}

function normalizeExpectationBranch(branch, { sample, evidence, locator }) {
  const normalized = clone(branch)
  normalized.statusReason ??= null
  normalized.evidence = evidence
  normalized.locator = clone(locator === undefined ? expectedLocators(branch) : locator)
  if (sample !== undefined) {
    normalized.requiredText = [...new Set([...(sample.requiredText ?? []), ...(branch.requiredText ?? [])])]
    normalized.forbiddenText = [...new Set([...(sample.forbiddenText ?? []), ...(branch.forbiddenText ?? [])])]
    if (sample.sha256 !== undefined) normalized.sha256 = sample.sha256
  }
  // Global invariant: every skipped outcome, including underspecified R1/X3 source records, is zero-section.
  if (normalized.status === 'skipped') normalized.sections = []
  return normalized
}

function normalizeExpectation(expectation, options) {
  if (expectation.oneOf !== undefined) {
    return { oneOf: expectation.oneOf.map(branch => normalizeExpectationBranch(branch, options)) }
  }
  return normalizeExpectationBranch(expectation, options)
}

function assertDeclaredOutcomeMatches(raw, declared, label) {
  for (const key of Object.keys(declared)) {
    if (!['status', 'statusReason', 'sections', 'locator', 'evidence'].includes(key)) {
      throw new Error(`${label} has unsupported expectation override ${key}`)
    }
  }
  for (const key of ['status', 'statusReason']) {
    const rawValue = raw[key] ?? null
    const declaredValue = declared[key] ?? null
    if (!Object.hasOwn(declared, key) || rawValue !== declaredValue) throw new Error(`${label} differs from candidates.json field ${key}`)
  }
  if (raw.sections !== undefined && !isDeepStrictEqual(raw.sections, declared.sections)) {
    throw new Error(`${label} differs from candidates.json field sections`)
  }
}

export function resolveCandidateExpectation({ candidate, sample, evidence = 'E2E-SYNTHETIC', useManifest = true }) {
  const raw = rawCandidateExpectation(candidate, sample)
  const declared = useManifest ? sample.expectedByCandidate?.[candidate.id] : undefined
  const rawBranches = raw.oneOf ?? [raw]
  const declaredBranches = declared === undefined ? rawBranches : (declared.oneOf ?? [declared])
  if (rawBranches.length !== declaredBranches.length) throw new Error(`${sample.id}/${candidate.id} has wrong oneOf branch count`)
  const sourceBranches = rawBranches.map((rawBranch, index) => {
    const declaredBranch = declaredBranches[index]
    if (declared !== undefined) assertDeclaredOutcomeMatches(rawBranch, declaredBranch, `${sample.id}/${candidate.id}`)
    return { ...rawBranch, ...declaredBranch }
  })
  const source = raw.oneOf === undefined ? sourceBranches[0] : { oneOf: sourceBranches }
  return normalizeExpectation(source, { sample, evidence })
}

export function validateManifest(manifest, { candidates, generatorIds, allowCandidateSuperset = false } = {}) {
  if (manifest?.schema !== 'legacy-office-manifest-v1' || !Array.isArray(manifest.samples)) {
    throw new Error('Invalid legacy office manifest schema')
  }
  const ids = new Set()
  for (const sample of manifest.samples) {
    if (ids.has(sample.id)) throw new Error(`duplicate sample id: ${sample.id}`)
    ids.add(sample.id)
  }
  for (const sample of manifest.samples) {
    for (const field of ['id', 'classId', 'format', 'path', 'generator', 'sha256']) {
      if (typeof sample[field] !== 'string' || sample[field] === '') throw new Error(`Manifest sample is missing ${field}`)
    }
    if (path.isAbsolute(sample.path) || sample.path.split('/').includes('..')) throw new Error(`Unsafe sample path: ${sample.path}`)
    if (!/^[a-f0-9]{64}$/u.test(sample.sha256)) throw new Error(`Invalid SHA-256 for ${sample.id}`)
    if (!Array.isArray(sample.requiredText) || !Array.isArray(sample.forbiddenText)) throw new Error(`Text rules must be arrays for ${sample.id}`)
    if (!Object.hasOwn(sample, 'locator')) throw new Error(`Missing locator for ${sample.id}`)
    if (generatorIds !== undefined && !generatorIds.includes(sample.generator)) throw new Error(`Missing generator implementation: ${sample.generator}`)
    const applicable = candidates.filter(candidate => candidate.format === sample.format && candidate.expected?.[sample.classId] !== undefined)
    const declaredIds = Object.keys(sample.expectedByCandidate ?? {})
    if ((!allowCandidateSuperset && declaredIds.length !== applicable.length) || applicable.some(candidate => !Object.hasOwn(sample.expectedByCandidate, candidate.id))) {
      throw new Error(`${sample.id} expectedByCandidate does not exactly cover its format candidates`)
    }
    for (const candidate of applicable) {
      const expectation = resolveCandidateExpectation({ candidate, sample })
      for (const branch of expectation.oneOf ?? [expectation]) {
        if (!['indexed', 'partial', 'skipped', 'error'].includes(branch.status)) throw new Error(`Invalid status for ${sample.id}/${candidate.id}`)
        if (!Object.hasOwn(branch, 'statusReason') || !Object.hasOwn(branch, 'locator')) throw new Error(`Incomplete outcome for ${sample.id}/${candidate.id}`)
        if (!EVIDENCE_LEVELS.has(branch.evidence)) throw new Error(`Invalid evidence for ${sample.id}/${candidate.id}`)
        if (branch.status === 'skipped' && !isDeepStrictEqual(branch.sections, [])) throw new Error(`Skipped outcome must have sections: [] for ${sample.id}/${candidate.id}`)
      }
    }
    if (['D1', 'D2', 'X1', 'P1'].includes(sample.classId)) {
      for (const candidate of applicable.filter(entry => entry.parser !== 'none')) {
        const expectation = sample.expectedByCandidate[candidate.id]
        if (expectation.status !== 'indexed' || expectation.oneOf !== undefined) throw new Error(`${sample.id} must require indexed for ${candidate.id}`)
      }
    }
  }
  return { ok: true, sampleCount: manifest.samples.length }
}

export async function verifyFixtureFile(fixturePath, expectedSha256, { readFile: read = readFile } = {}) {
  const bytes = await read(fixturePath)
  const actual = sha256(bytes)
  if (actual !== expectedSha256) throw new Error(`SHA-256 mismatch for ${fixturePath}: expected ${expectedSha256}, got ${actual}`)
  return { path: fixturePath, bytes: bytes.length, sha256: actual }
}

export async function materializeManifest({
  manifest, fixtureDir = DEFAULT_FIXTURE_DIR, outputDir, candidates, generateFixture, allowCandidateSuperset = false,
}) {
  validateManifest(manifest, { candidates, allowCandidateSuperset })
  if (outputDir === undefined) throw new Error('materializeManifest requires outputDir')
  let generate = generateFixture
  if (generate === undefined) {
    const module = await import(pathToFileURL(path.join(fixtureDir, 'generators.ts')).href)
    generate = module.generateLegacyOfficeFixture
  }
  const materialized = []
  for (const sample of manifest.samples) {
    const destination = path.resolve(outputDir, sample.path)
    const relative = path.relative(path.resolve(outputDir), destination)
    if (relative.startsWith('..') || path.isAbsolute(relative)) throw new Error(`Unsafe generated path: ${sample.path}`)
    const bytes = generate(sample.generator)
    if (!Buffer.isBuffer(bytes)) throw new Error(`Generator ${sample.generator} did not return Buffer`)
    const actualSha = sha256(bytes)
    if (actualSha !== sample.sha256) throw new Error(`SHA-256 mismatch for generated ${sample.id}: expected ${sample.sha256}, got ${actualSha}`)
    await mkdir(path.dirname(destination), { recursive: true })
    await writeFile(destination, bytes)
    await verifyFixtureFile(destination, sample.sha256)
    materialized.push({ ...sample, manifestPath: sample.path, path: destination })
  }
  return materialized
}

function textOf(actual) {
  if (typeof actual.text === 'string') return actual.text
  if (Array.isArray(actual.sections)) return actual.sections.map(section => section.text ?? '').join('\n')
  return ''
}

function normalizedLines(value) {
  return value.replaceAll('\r\n', '\n').replaceAll('\r', '\n').split('\n').filter(line => line !== '')
}

function deepSubset(actual, expected, label, errors) {
  if (isDeepStrictEqual(actual, expected)) return
  if (expected !== null && typeof expected === 'object' && !Array.isArray(expected) && actual !== null && typeof actual === 'object' && !Array.isArray(actual)) {
    for (const [key, value] of Object.entries(expected)) {
      if (!Object.hasOwn(actual, key)) errors.push(`${label}.${key} is missing`)
      else deepSubset(actual[key], value, `${label}.${key}`, errors)
    }
    return
  }
  errors.push(`${label} mismatch: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`)
}

function validateSingleMatrix(actualValue, expected) {
  const actual = actualValue ?? {}
  const errors = []
  if (actual.kind === 'pool') errors.push(`pool result ${actual.reason} cannot satisfy a document outcome`)
  if (Object.hasOwn(expected, 'status') && actual.status !== expected.status) errors.push(`status mismatch: expected ${expected.status}, got ${actual.status}`)
  if (Object.hasOwn(expected, 'statusReason')) {
    const actualReason = actual.statusReason ?? null
    if (actualReason !== expected.statusReason) errors.push(`statusReason mismatch: expected ${expected.statusReason}, got ${actualReason}`)
  }
  if (actual.status === 'skipped' && !isDeepStrictEqual(actual.sections, [])) errors.push('skipped outcome must have sections: []')
  const text = textOf(actual)
  const contentText = [text, JSON.stringify(actual.sheets ?? ''), JSON.stringify(actual.slides ?? '')].join('\n')
  if (actual.status !== 'skipped') {
    for (const required of expected.requiredText ?? []) if (!contentText.includes(required)) errors.push(`required text missing: ${required}`)
  }
  for (const forbidden of expected.forbiddenText ?? []) if (contentText.includes(forbidden)) errors.push(`forbidden text present: ${forbidden}`)
  if (expected.sha256 !== undefined && actual.sha256 !== expected.sha256) errors.push(`SHA-256 mismatch: expected ${expected.sha256}, got ${actual.sha256}`)
  if (expected.evidence !== undefined && actual.evidence !== expected.evidence) errors.push(`evidence mismatch: expected ${expected.evidence}, got ${actual.evidence}`)
  if (Object.hasOwn(expected, 'locator')) {
    if (expected.locator === null) {
      if (actual.locator !== undefined && actual.locator !== null) errors.push('locator must be null')
    } else {
      const locators = actual.locator !== undefined ? actual.locator : actual.sections?.map(section => section.locator)
      if (!isDeepStrictEqual(locators, expected.locator)) {
        const found = !Array.isArray(expected.locator) && Array.isArray(locators) && locators.some(locator => isDeepStrictEqual(locator, expected.locator))
        if (!found) errors.push(`locator mismatch: expected ${JSON.stringify(expected.locator)}, got ${JSON.stringify(locators)}`)
      }
    }
  }
  if (expected.normalizedTextLines !== undefined) {
    deepSubset(actual.normalizedTextLines ?? normalizedLines(text), expected.normalizedTextLines, 'normalizedTextLines', errors)
  }
  if (expected.normalizedBodyTableLines !== undefined) {
    deepSubset(actual.normalizedBodyTableLines ?? normalizedLines(text), expected.normalizedBodyTableLines, 'normalizedBodyTableLines', errors)
  }
  const derived = { uncaughtException: false }
  const reserved = new Set(['requiredText', 'forbiddenText', 'locator', 'evidence', 'sha256', 'status', 'statusReason', 'sections', 'normalizedTextLines', 'normalizedBodyTableLines'])
  for (const [key, value] of Object.entries(expected)) {
    if (reserved.has(key)) continue
    if (key === 'coordinateKind') {
      deepSubset(actual.coordinateKind ?? (expected.locator?.kind === 'file' ? 'file' : undefined), value, key, errors)
    } else if (Object.hasOwn(derived, key) && actual[key] === undefined) {
      deepSubset(derived[key], value, key, errors)
    } else {
      deepSubset(actual[key], value, key, errors)
    }
  }
  if (expected.sections !== undefined) deepSubset(actual.sections, expected.sections, 'sections', errors)
  return errors
}

export function validateMatrix({ actual, expected }) {
  if (expected?.oneOf !== undefined) {
    const attempts = expected.oneOf.map(branch => validateSingleMatrix(actual, branch))
    const passing = attempts.findIndex(errors => errors.length === 0)
    return passing === -1
      ? { ok: false, errors: attempts.flatMap((errors, index) => errors.map(error => `oneOf[${index}]: ${error}`)) }
      : { ok: true, errors: [], matchedBranch: passing }
  }
  const errors = validateSingleMatrix(actual, expected ?? {})
  return { ok: errors.length === 0, errors }
}

export function classifyExtractionResult(result) {
  if (result?.ok === false) return { kind: 'pool', ok: false, reason: result.reason, error: result.error }
  if (result?.ok === true && result.doc !== undefined) return { kind: 'document', ...result.doc }
  return { kind: 'pool', ok: false, reason: 'invalid-pool-result', error: 'Extraction pool returned no document outcome' }
}

function installSpec(candidate) {
  if (candidate.parser === 'none') return null
  if (typeof candidate.package !== 'string' || typeof candidate.source !== 'string') throw new Error(`Candidate ${candidate.id} lacks package/source`)
  return `${candidate.package}@${candidate.source}`
}

function runInstall(specs, cwd, spawn) {
  if (specs.length === 0) return
  const result = spawn('corepack', ['yarn', 'workspace', 'dsh-plugin-huaanwork', 'add', '--exact', ...specs], {
    cwd, stdio: 'inherit', env: process.env,
  })
  if (result.error !== undefined) throw result.error
  if (result.status !== 0) throw new Error(`workspace add failed with exit code ${String(result.status)}`)
}

export async function installCandidate({ candidateId, candidates, cwd = REPOSITORY_ROOT, spawn = spawnSync }) {
  const candidate = candidateById(candidates, candidateId)
  const spec = installSpec(candidate)
  if (spec === null) return { status: 'NO-OP', candidateId, reason: 'parser-none' }
  runInstall([spec], cwd, spawn)
  return { status: 'INSTALLED', candidateId, spec }
}

function validateSelection(selection, candidates) {
  if (!Array.isArray(selection?.selections)) throw new Error('Invalid final-selection schema')
  const formats = new Set()
  for (const selected of selection.selections) {
    if (!['doc', 'xls', 'ppt'].includes(selected.format) || formats.has(selected.format)) throw new Error(`Invalid or duplicate selection format: ${selected.format}`)
    formats.add(selected.format)
    const candidate = candidateById(candidates, selected.candidateId)
    if (candidate.format !== selected.format) throw new Error(`Selection format mismatch for ${selected.candidateId}`)
    if (!['LOCKED', 'FAIL-CLOSED-ONLY'].includes(selected.outcome)) throw new Error(`Invalid selection outcome for ${selected.candidateId}`)
    if (selected.outcome === 'LOCKED' && candidate.parser === 'none') throw new Error(`LOCKED requires a real parser for ${selected.candidateId}`)
    if (selected.outcome === 'FAIL-CLOSED-ONLY' && candidate.parser !== 'none') throw new Error(`FAIL-CLOSED-ONLY requires parser:none for ${selected.candidateId}`)
  }
  if (formats.size !== 3) throw new Error('final-selection must select exactly doc, xls and ppt')
  return selection.selections.map(selected => ({ ...selected, candidate: candidateById(candidates, selected.candidateId) }))
}

export async function installSelection({ selection, candidates, cwd = REPOSITORY_ROOT, spawn = spawnSync }) {
  const selected = validateSelection(selection, candidates)
  const specs = [...new Set(selected.filter(entry => entry.outcome === 'LOCKED').map(entry => installSpec(entry.candidate)))]
  runInstall(specs, cwd, spawn)
  return { status: specs.length === 0 ? 'NO-OP' : 'INSTALLED', specs }
}

async function defaultPoolFactory(options) {
  const module = await import(pathToFileURL(path.join(WORKSPACE_ROOT, 'src/huaanwork-host/knowledge/extraction-pool.ts')).href)
  return module.createExtractionPool(options)
}

function scrubPoolEnvironment() {
  delete process.env.ELECTRON_RUN_AS_NODE
  delete process.env.VITEST
}

function extractionRequest(sample) {
  return {
    sourceRoot: path.dirname(sample.path),
    filePath: sample.path,
    relPath: path.basename(sample.path),
    maxBytes: 50 * 1024 * 1024,
    maxDocTextBytes: 10 * 1024 * 1024,
  }
}

export async function executeMatrix({
  candidate, manifest, fixtureDir = DEFAULT_FIXTURE_DIR, outputDir,
  loadPool, evidence = loadPool === undefined ? 'E2E-SYNTHETIC' : 'MOCK',
}) {
  const selectedManifest = {
    ...manifest,
    samples: manifest.samples.filter(sample => Object.hasOwn(sample.expectedByCandidate, candidate.id)),
  }
  validateManifest(selectedManifest, { candidates: [candidate], allowCandidateSuperset: true })
  scrubPoolEnvironment()
  const samples = await materializeManifest({ manifest: selectedManifest, fixtureDir, outputDir, candidates: [candidate], allowCandidateSuperset: true })
  const pool = await (loadPool ?? defaultPoolFactory)({})
  assert.equal(pool.config.timeoutMs, 60000, 'default extraction timeout must be 60000ms')
  assert.equal(pool.config.maxOldGenerationSizeMb, 256, 'default old-generation limit must be 256MB')
  const results = []
  try {
    for (const sample of samples) {
      const expected = resolveCandidateExpectation({ candidate, sample, evidence })
      const started = performance.now()
      let extraction
      try {
        extraction = await pool.extractFile('legacy-office-spike', extractionRequest(sample))
      } catch (error) {
        extraction = { ok: false, reason: 'worker-crashed', error: error.message }
      }
      const classified = classifyExtractionResult(extraction)
      const actual = {
        ...classified,
        text: classified.kind === 'document' ? textOf(classified) : '',
        sha256: extraction?.sha256,
        evidence,
        truncated: extraction?.truncated,
        durationMs: performance.now() - started,
        observedHeapBytes: process.memoryUsage().heapUsed,
      }
      const validation = validateMatrix({ actual, expected })
      results.push({ id: sample.id, path: sample.path, sha256: sample.sha256, expected, actual, ...validation })
    }
  } finally {
    await pool.dispose()
  }
  return {
    schema: 'legacy-office-matrix-v1', candidateId: candidate.id, evidence,
    platform: process.platform, arch: process.arch,
    config: { timeoutMs: pool.config.timeoutMs, maxOldGenerationSizeMb: pool.config.maxOldGenerationSizeMb },
    results, ok: results.every(result => result.ok),
  }
}

export async function runResourceProbe({ candidate, createPool, evidence = createPool === undefined ? 'E2E-SYNTHETIC' : 'MOCK' }) {
  const factory = createPool ?? defaultPoolFactory
  const previousVitest = process.env.VITEST
  try {
    scrubPoolEnvironment()
    const defaultPool = await factory({})
    try {
      const defaultAssertions = {
        timeoutMs: defaultPool.config.timeoutMs,
        maxOldGenerationSizeMb: defaultPool.config.maxOldGenerationSizeMb,
      }
      assert.deepEqual(defaultAssertions, { timeoutMs: 60000, maxOldGenerationSizeMb: 256 })
      let testPool
      try {
        process.env.VITEST = '1'
        testPool = await factory({ timeoutMs: 100 })
        assert.equal(testPool.config.timeoutMs, 100)
        assert.equal(testPool.config.maxOldGenerationSizeMb, 256)
        const request = {
          ...extractionRequest({ path: fileURLToPath(import.meta.url) }),
          debugBusyLoopMs: 500,
        }
        const first = await testPool.extractFile('legacy-office-resource-spike', request)
        const workerTerminated = first.ok === false && first.reason === 'extract-timeout' && testPool.activeWorkerCount() === 0
        const followUpRequest = extractionRequest({ path: fileURLToPath(import.meta.url) })
        const second = await testPool.extractFile('legacy-office-resource-spike', followUpRequest)
        const replacementWorkerCreated = second.ok === true && testPool.activeWorkerCount() > 0
        const shortenedSeam = {
          timeoutMs: 100, busyLoopMs: 500, poolResult: first.reason,
          workerTerminated, replacementWorkerCreated, mainProcessAlive: true,
          observedHeapBytes: process.memoryUsage().heapUsed,
        }
        return {
          schema: 'legacy-office-resources-v1', candidateId: candidate.id, evidence,
          defaultAssertions, shortenedSeam,
          ok: first.ok === false && first.reason === 'extract-timeout' && workerTerminated && replacementWorkerCreated,
        }
      } finally {
        if (testPool !== undefined) await testPool.dispose()
      }
    } finally {
      await defaultPool.dispose()
    }
  } finally {
    if (previousVitest === undefined) delete process.env.VITEST
    else process.env.VITEST = previousVitest
  }
}

async function writeJsonAtomic(outputPath, value) {
  const absolute = path.resolve(outputPath)
  await mkdir(path.dirname(absolute), { recursive: true })
  const temporary = `${absolute}.${process.pid}.${Date.now()}.tmp`
  await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`)
  await rename(temporary, absolute)
  return absolute
}

export async function preparePackaged({
  selectionPath, outputPath, candidates, fixtureDir = DEFAULT_FIXTURE_DIR, outputDir,
}) {
  const selectionBytes = await readFile(path.resolve(selectionPath))
  const selection = JSON.parse(selectionBytes.toString('utf8'))
  const selected = validateSelection(selection, candidates)
  const manifest = JSON.parse(await readFile(path.join(fixtureDir, 'manifest.json'), 'utf8'))
  const materials = await materializeManifest({ manifest, fixtureDir, outputDir, candidates })
  const samples = []
  for (const selectedEntry of selected) {
    for (const sample of materials.filter(entry => Object.hasOwn(entry.expectedByCandidate, selectedEntry.candidate.id))) {
      const expected = resolveCandidateExpectation({ candidate: selectedEntry.candidate, sample })
      samples.push({ id: sample.id, path: path.resolve(sample.path), sha256: sample.sha256, expected })
    }
  }
  const input = { selectionSha256: sha256(selectionBytes), samples }
  await writeJsonAtomic(outputPath, input)
  return input
}

const MATRIX_STATUSES = new Set(['indexed', 'partial', 'skipped', 'error'])

function validatePackagedExpectedBranch(branch, label) {
  if (branch === null || typeof branch !== 'object' || Array.isArray(branch)) {
    throw new Error(`Invalid packaged expected branch for ${label}`)
  }
  if (branch.oneOf !== undefined) {
    if (!Array.isArray(branch.oneOf) || branch.oneOf.length === 0) throw new Error(`Invalid packaged expected oneOf for ${label}`)
    branch.oneOf.forEach((entry, index) => validatePackagedExpectedBranch(entry, `${label}.oneOf[${index}]`))
    return
  }
  if (typeof branch.status !== 'string' || !MATRIX_STATUSES.has(branch.status)) throw new Error(`Missing or invalid packaged expected status for ${label}`)
  if (!Object.hasOwn(branch, 'statusReason')) throw new Error(`Missing packaged expected statusReason for ${label}`)
  if (!Object.hasOwn(branch, 'locator')) throw new Error(`Missing packaged expected locator for ${label}`)
  if (typeof branch.evidence !== 'string' || !EVIDENCE_LEVELS.has(branch.evidence)) throw new Error(`Missing or invalid packaged expected evidence for ${label}`)
  if (branch.status === 'skipped' && !isDeepStrictEqual(branch.sections, [])) throw new Error(`Skipped packaged expected must have sections: [] for ${label}`)
  for (const field of ['requiredText', 'forbiddenText']) {
    if (branch[field] !== undefined && (!Array.isArray(branch[field]) || branch[field].some(value => typeof value !== 'string'))) {
      throw new Error(`Invalid packaged expected ${field} for ${label}`)
    }
  }
  if (branch.sha256 !== undefined && (typeof branch.sha256 !== 'string' || !/^[a-f0-9]{64}$/u.test(branch.sha256))) {
    throw new Error(`Invalid packaged expected sha256 for ${label}`)
  }
}

function validatePackagedInput(input) {
  if (input === null || typeof input !== 'object' || !isDeepStrictEqual(Object.keys(input).sort(), ['samples', 'selectionSha256']) || !Array.isArray(input.samples)) {
    throw new Error('Invalid packaged input schema')
  }
  if (!/^[a-f0-9]{64}$/u.test(input.selectionSha256)) throw new Error('Invalid packaged selectionSha256')
  const ids = new Set()
  for (const sample of input.samples) {
    if (!isDeepStrictEqual(Object.keys(sample).sort(), ['expected', 'id', 'path', 'sha256'])) throw new Error(`Invalid packaged sample schema for ${sample.id}`)
    if (typeof sample.id !== 'string' || ids.has(sample.id) || !path.isAbsolute(sample.path) || !/^[a-f0-9]{64}$/u.test(sample.sha256)) {
      throw new Error(`Invalid packaged sample identity or duplicate sample id: ${sample.id}`)
    }
    ids.add(sample.id)
    validatePackagedExpectedBranch(sample.expected, sample.id)
  }
}

export async function verifyPackaged({ inputPath, outputPath }) {
  const inputText = await readFile(path.resolve(inputPath), 'utf8')
  const input = JSON.parse(inputText)
  validatePackagedInput(input)
  const output = JSON.parse(await readFile(path.resolve(outputPath), 'utf8'))
  if (output?.schema !== 'legacy-office-packaged-matrix-v1' || !Array.isArray(output.results)) {
    throw new Error('Invalid packaged output schema; an OK marker is insufficient')
  }
  if (output.selectionSha256 !== input.selectionSha256) throw new Error('packaged selectionSha256 mismatch')
  if (output.inputSha256 !== sha256(inputText)) throw new Error('packaged inputSha256 mismatch')
  if (output.results.length !== input.samples.length) throw new Error('packaged result count mismatch')
  const remaining = new Map(output.results.map(result => [result.id, result]))
  if (remaining.size !== output.results.length) throw new Error('duplicate packaged result id')
  for (const sample of input.samples) {
    const result = remaining.get(sample.id)
    if (result === undefined) throw new Error(`Missing packaged result ${sample.id}`)
    remaining.delete(sample.id)
    await verifyFixtureFile(sample.path, sample.sha256)
    if (result.path !== sample.path || result.sha256 !== sample.sha256) throw new Error(`packaged sample SHA/path mismatch for ${sample.id}`)
    if (result.actual === null || typeof result.actual !== 'object' || result.actual.kind !== 'document') {
      throw new Error(`packaged actual result for ${sample.id} must be a document outcome with kind 'document'`)
    }
    const validation = validateMatrix({ actual: result.actual, expected: sample.expected })
    if (!validation.ok) throw new Error(`packaged actual result mismatch for ${sample.id}: ${validation.errors.join('; ')}`)
  }
  if (remaining.size !== 0) throw new Error('packaged output contains unexpected sample IDs')
  return { ok: true, sampleCount: input.samples.length }
}

function parseArgs(argv) {
  const [command, ...rest] = argv
  const options = {}
  for (let index = 0; index < rest.length;) {
    const key = rest[index]
    if (!key?.startsWith('--')) throw new Error(`Invalid arguments: ${argv.join(' ')}`)
    if (key === '--test-seam') {
      options['test-seam'] = true
      index += 1
    } else {
      if (rest[index + 1] === undefined) throw new Error(`Missing value for ${key}`)
      options[key.slice(2)] = rest[index + 1]
      index += 2
    }
  }
  return { command, options }
}

async function loadFixtures() {
  const [candidateDocument, manifest] = await Promise.all([
    readFile(path.join(DEFAULT_FIXTURE_DIR, 'candidates.json'), 'utf8').then(JSON.parse),
    readFile(path.join(DEFAULT_FIXTURE_DIR, 'manifest.json'), 'utf8').then(JSON.parse),
  ])
  return { candidates: candidateDocument.candidates, manifest }
}

async function main() {
  const { command, options } = parseArgs(process.argv.slice(2))
  const { candidates, manifest } = await loadFixtures()
  if (command === 'install') {
    if (options.candidate !== undefined) {
      console.log(JSON.stringify(await installCandidate({ candidateId: options.candidate, candidates })))
    } else if (options.selection !== undefined) {
      const selection = JSON.parse(await readFile(path.resolve(options.selection), 'utf8'))
      console.log(JSON.stringify(await installSelection({ selection, candidates })))
    } else throw new Error('install requires --candidate or --selection')
    return
  }
  if (command === 'matrix') {
    if (!options.candidate || !options.output) throw new Error('matrix requires --candidate and --output')
    const report = await executeMatrix({
      candidate: candidateById(candidates, options.candidate), manifest,
      outputDir: path.join(path.dirname(path.resolve(options.output)), 'fixtures'),
    })
    await writeJsonAtomic(options.output, report)
    if (!report.ok) process.exitCode = 1
    return
  }
  if (command === 'resources') {
    if (!options.candidate || !options.output || options['test-seam'] !== true) throw new Error('resources requires --candidate, --output and --test-seam')
    const report = await runResourceProbe({ candidate: candidateById(candidates, options.candidate) })
    await writeJsonAtomic(options.output, report)
    if (!report.ok) process.exitCode = 1
    return
  }
  if (command === 'prepare-packaged') {
    if (!options.selection || !options.output) throw new Error('prepare-packaged requires --selection and --output')
    await preparePackaged({
      selectionPath: options.selection, outputPath: options.output, candidates,
      outputDir: path.join(path.dirname(path.resolve(options.output)), 'fixtures'),
    })
    return
  }
  if (command === 'verify-packaged') {
    if (!options.input || !options.output) throw new Error('verify-packaged requires --input and --output')
    console.log(JSON.stringify(await verifyPackaged({ inputPath: options.input, outputPath: options.output })))
    return
  }
  throw new Error(`Unknown run command: ${command ?? '(missing)'}`)
}

if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    console.error(error.stack ?? error.message)
    process.exitCode = 1
  })
}
