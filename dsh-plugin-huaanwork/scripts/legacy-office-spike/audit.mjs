import { gunzipSync } from 'node:zlib'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const WORKSPACE_ROOT = path.resolve(HERE, '../..')
const REPOSITORY_ROOT = path.resolve(WORKSPACE_ROOT, '..')
const FIXTURE_DIR = path.join(WORKSPACE_ROOT, 'tests/fixtures/knowledge/legacy-office')
const require = createRequire(import.meta.url)
const semver = require('semver')

function packageKey(entry) {
  return `${entry.name}@${entry.version}`
}

function registryName(name) {
  return name.startsWith('@') ? name.replace('/', '%2f') : name
}

async function fetchJson(url) {
  const response = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(30_000) })
  if (!response.ok) throw new Error(`GET ${url} returned HTTP ${response.status}`)
  return await response.json()
}

async function defaultFetchMetadata(name, version) {
  const packument = await fetchJson(`https://registry.npmjs.org/${registryName(name)}`)
  const selected = packument.versions?.[version]
    ?? packument.versions?.[semver.maxSatisfying(Object.keys(packument.versions ?? {}), version)]
  if (selected === undefined) throw new Error(`Registry has no ${name}@${version} manifest`)
  return selected
}

async function defaultFetchTarball(url) {
  const response = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(60_000) })
  if (!response.ok) throw new Error(`GET ${url} returned HTTP ${response.status}`)
  const bytes = Buffer.from(await response.arrayBuffer())
  if (bytes.length > 256 * 1024 * 1024) throw new Error(`Tarball exceeds audit read budget: ${url}`)
  return bytes
}

function tarString(block, start, length) {
  const end = block.indexOf(0, start)
  return block.toString('utf8', start, end === -1 || end > start + length ? start + length : end)
}

function tarNumber(block, start, length) {
  const text = tarString(block, start, length).trim()
  if (text === '') return 0
  if (!/^[0-7]+$/u.test(text)) throw new Error(`Invalid tar octal field at byte ${start}`)
  const value = Number.parseInt(text, 8)
  if (!Number.isSafeInteger(value) || value < 0) throw new Error(`Unsafe tar size at byte ${start}`)
  return value
}

function validateTarChecksum(block, offset) {
  let actual = 0
  for (let index = 0; index < 512; index += 1) {
    actual += index >= 148 && index < 156 ? 0x20 : block[offset + index]
  }
  const declared = tarNumber(block, offset + 148, 8)
  if (actual !== declared) throw new Error(`Invalid tar checksum at byte ${offset}`)
}

function fileViolations(file) {
  const lower = file.path.toLowerCase()
  const violations = []
  if (/\.(?:node|dll|dylib|so|exe)$/u.test(lower)) violations.push(`native payload: ${file.path}`)
  if (/(?:^|\/)binding\.gyp$/u.test(lower)) violations.push(`native build definition: ${file.path}`)
  if (/(?:^|\/)prebuilds?\//u.test(lower)) violations.push(`prebuilt native payload directory: ${file.path}`)
  return violations
}

/** Read-only gzip/tar inspection. No package code or lifecycle script is executed. */
export function inspectTarball(tarball) {
  let archive
  try {
    archive = gunzipSync(tarball, { maxOutputLength: 512 * 1024 * 1024 })
  } catch (error) {
    throw new Error(`Unable to inflate package tarball: ${error.message}`, { cause: error })
  }
  const files = []
  const manifests = []
  let offset = 0
  let entries = 0
  while (offset < archive.length) {
    if (offset + 512 > archive.length) throw new Error('Truncated tar header')
    const block = archive.subarray(offset, offset + 512)
    if (block.every(byte => byte === 0)) {
      offset += 512
      continue
    }
    validateTarChecksum(archive, offset)
    const size = tarNumber(archive, offset + 124, 12)
    const name = tarString(archive, offset, 100)
    const prefix = tarString(archive, offset + 345, 155)
    const filePath = prefix === '' ? name : `${prefix}/${name}`
    const type = archive[offset + 156]
    const dataStart = offset + 512
    const dataEnd = dataStart + size
    if (dataEnd > archive.length) throw new Error(`Truncated tar entry: ${filePath}`)
    if ((type === 0 || type === 0x30) && filePath !== '') {
      const data = archive.subarray(dataStart, dataEnd)
      files.push({ path: filePath, bytes: size })
      if (/(?:^|\/)package\.json$/u.test(filePath)) {
        try { manifests.push(JSON.parse(data.toString('utf8'))) } catch (error) {
          throw new Error(`Invalid ${filePath}: ${error.message}`, { cause: error })
        }
      }
    }
    entries += 1
    if (entries > 1_000_000) throw new Error('Tar entry count exceeds audit safety bound')
    offset = dataStart + Math.ceil(size / 512) * 512
  }
  if (files.length === 0) throw new Error('Tarball contains no regular files')
  const violations = files.flatMap(fileViolations)
  for (const manifest of manifests) {
    for (const script of ['preinstall', 'install', 'postinstall']) {
      if (manifest.scripts?.[script] !== undefined) violations.push(`install script ${script}: ${manifest.scripts[script]}`)
    }
  }
  return { ok: violations.length === 0, files, violations }
}

function snapshotRelation(relations) {
  if (relations.has('direct')) return 'direct'
  if (relations.has('transitive')) return 'transitive'
  return 'optional'
}

export async function snapshotDependencies({ workspaceRoot = WORKSPACE_ROOT } = {}) {
  const absoluteWorkspace = path.resolve(workspaceRoot)
  const rootManifest = JSON.parse(await readFile(path.join(absoluteWorkspace, 'package.json'), 'utf8'))
  const packages = new Map()

  async function locatePackage(name, fromDirectory) {
    let current = fromDirectory
    for (;;) {
      const candidate = path.join(current, 'node_modules', ...name.split('/'))
      try {
        const manifestPath = path.join(candidate, 'package.json')
        const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
        return { directory: candidate, manifest }
      } catch (error) {
        if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error
      }
      if (path.resolve(current) === path.resolve(REPOSITORY_ROOT) || path.dirname(current) === current) break
      current = path.dirname(current)
    }
    throw new Error(`Unable to locate installed dependency ${name} from ${fromDirectory}`)
  }

  async function addPackage(name, range, relation, fromDirectory, ancestry) {
    const located = await locatePackage(name, fromDirectory)
    const { manifest, directory } = located
    if (manifest.name !== name || typeof manifest.version !== 'string') {
      throw new Error(`Installed package identity mismatch for ${name} at ${directory}`)
    }
    const key = `${name}@${manifest.version}`
    const identity = fromDirectory
    let record = packages.get(key)
    if (record === undefined) {
      record = {
        name, version: manifest.version, relations: new Set(), directory,
        manifest, visited: new Set(),
      }
      packages.set(key, record)
    }
    record.relations.add(relation)
    if (record.visited.has(identity)) return
    record.visited.add(identity)
    const required = Object.entries(manifest.dependencies ?? {})
    const optional = Object.entries(manifest.optionalDependencies ?? {})
    for (const [dependency, dependencyRange] of required) {
      await addPackage(dependency, dependencyRange, relation === 'direct' ? 'transitive' : relation, directory, identity)
    }
    for (const [dependency, dependencyRange] of optional) {
      if (required.some(([requiredName]) => requiredName === dependency)) continue
      try {
        await addPackage(dependency, dependencyRange, 'optional', directory, identity)
      } catch (error) {
        // Optional packages for other OS/CPU targets are evaluated from registry metadata by closure.
        if (!error.message.startsWith('Unable to locate installed dependency')) throw error
        record.missingOptional ??= []
        record.missingOptional.push({ name: dependency, range: dependencyRange, reason: error.message })
      }
    }
  }

  const required = Object.entries(rootManifest.dependencies ?? {})
  const optional = Object.entries(rootManifest.optionalDependencies ?? {})
  for (const [name, range] of required) await addPackage(name, range, 'direct', absoluteWorkspace, 'root')
  for (const [name, range] of optional) {
    if (required.some(([requiredName]) => requiredName === name)) continue
    try { await addPackage(name, range, 'optional', absoluteWorkspace, 'root') } catch (error) {
      if (!error.message.startsWith('Unable to locate installed dependency')) throw error
    }
  }
  return {
    schema: 'legacy-office-dependency-snapshot-v1',
    workspace: { name: rootManifest.name, version: rootManifest.version },
    packageCount: packages.size,
    packages: [...packages.values()].map(record => ({
      name: record.name,
      version: record.version,
      relation: snapshotRelation(record.relations),
      optional: record.relations.has('optional') && !record.relations.has('direct') && !record.relations.has('transitive'),
      dist: record.manifest._resolved === undefined ? undefined : { tarball: record.manifest._resolved },
      os: record.manifest.os,
      cpu: record.manifest.cpu,
      scripts: record.manifest.scripts,
      dependencies: record.manifest.dependencies,
      optionalDependencies: record.manifest.optionalDependencies,
      missingOptional: record.missingOptional,
    })).sort((left, right) => packageKey(left).localeCompare(packageKey(right))),
  }
}

export function compareDependencySnapshots(baseline, current) {
  const before = new Map(baseline.packages.map(entry => [packageKey(entry), entry]))
  const after = new Map(current.packages.map(entry => [packageKey(entry), entry]))
  return {
    introduced: current.packages.filter(entry => !before.has(packageKey(entry))),
    removed: baseline.packages.filter(entry => !after.has(packageKey(entry))),
  }
}

function selectedOptionalManifest(metadata, range) {
  if (metadata.versions === undefined) return metadata
  const version = semver.valid(range) ?? semver.maxSatisfying(Object.keys(metadata.versions), range)
  const selected = version === null ? undefined : metadata.versions[version]
  if (selected === undefined) throw new Error(`Unable to resolve optional dependency range ${range}`)
  return selected
}

export async function auditIntroducedPackages({
  introduced,
  baseline = { packages: [] },
  fetchMetadata = defaultFetchMetadata,
  fetchTarball = defaultFetchTarball,
  inspectTarball: inspect = inspectTarball,
}) {
  const baselineKeys = new Set(baseline.packages.map(packageKey))
  const evaluations = []
  const errors = []
  const violations = []
  const seen = new Set()
  const queue = [...introduced]
  for (const entry of queue) {
    const identity = packageKey(entry)
    if (seen.has(identity) || baselineKeys.has(identity)) continue
    seen.add(identity)
    let metadata
    let tarballUrl
    try {
      metadata = entry.dist?.tarball === undefined
        ? selectedOptionalManifest(await fetchMetadata(entry.name, entry.version), entry.version)
        : entry
      tarballUrl = metadata.dist?.tarball
      if (typeof tarballUrl !== 'string') throw new Error(`No tarball URL for ${identity}`)
      const optionalDependencies = Object.entries(metadata.optionalDependencies ?? {})
      for (const [name, range] of optionalDependencies) {
        const optionalMetadata = selectedOptionalManifest(await fetchMetadata(name, range), range)
        if (typeof optionalMetadata.version !== 'string') throw new Error(`No resolved version for optional ${name}@${range}`)
        queue.push({ ...optionalMetadata, relation: 'optional', optional: true })
      }
      const bytes = await fetchTarball(tarballUrl)
      const inspection = inspect(bytes)
      const target = { os: metadata.os ?? ['any'], cpu: metadata.cpu ?? ['any'] }
      evaluations.push({
        name: entry.name, version: metadata.version ?? entry.version, relation: entry.relation,
        optional: entry.optional === true || entry.relation === 'optional', tarball: tarballUrl, target,
        status: inspection.ok ? 'EVALUATED' : 'NATIVE-VIOLATION',
        files: inspection.files, violations: inspection.violations,
      })
      violations.push(...inspection.violations.map(violation => `${identity}: ${violation}`))
    } catch (error) {
      const message = `${identity}: ${error.message}`
      errors.push(message)
      evaluations.push({
        name: entry.name, version: entry.version, relation: entry.relation,
        optional: entry.optional === true || entry.relation === 'optional', tarball: tarballUrl,
        status: 'NOT-EVALUATED', error: message, files: [], violations: [],
      })
    }
  }
  return {
    schema: 'legacy-office-native-audit-v1',
    status: errors.length > 0 ? 'NOT-EVALUATED' : violations.length > 0 ? 'NATIVE-VIOLATION' : 'EVALUATED',
    ok: errors.length === 0 && violations.length === 0,
    introducedCount: introduced.length,
    evaluations, errors, violations,
  }
}

function parseArgs(argv) {
  const [command, ...rest] = argv
  const options = {}
  for (let index = 0; index < rest.length; index += 2) {
    const key = rest[index]
    if (!key?.startsWith('--') || rest[index + 1] === undefined) throw new Error(`Invalid arguments: ${argv.join(' ')}`)
    options[key.slice(2)] = rest[index + 1]
  }
  return { command, options }
}

async function writeJson(outputPath, value) {
  if (outputPath === undefined) throw new Error('Missing --output')
  const absolute = path.resolve(outputPath)
  await mkdir(path.dirname(absolute), { recursive: true })
  await writeFile(absolute, `${JSON.stringify(value, null, 2)}\n`)
}

async function main() {
  const { command, options } = parseArgs(process.argv.slice(2))
  if (command === 'snapshot') {
    await writeJson(options.output, await snapshotDependencies())
    return
  }
  if (command === 'closure') {
    if (!options.candidate || !options.baseline) throw new Error('closure requires --candidate and --baseline')
    const candidates = JSON.parse(await readFile(path.join(FIXTURE_DIR, 'candidates.json'), 'utf8')).candidates
    const candidate = candidates.find(entry => entry.id === options.candidate)
    if (candidate === undefined) throw new Error(`Unknown candidate: ${options.candidate}`)
    if (candidate.parser === 'none') {
      await writeJson(options.output, { schema: 'legacy-office-native-audit-v1', status: 'EVALUATED', ok: true, candidateId: candidate.id, introducedCount: 0, evaluations: [], errors: [], violations: [] })
      return
    }
    const baseline = JSON.parse(await readFile(path.resolve(options.baseline), 'utf8'))
    const current = await snapshotDependencies()
    const comparison = compareDependencySnapshots(baseline, current)
    const introduced = comparison.introduced.map(entry => entry.name === candidate.package && candidate.source
      ? { ...entry, dist: { tarball: candidate.source } }
      : entry)
    const rootIntroduced = introduced.some(entry => entry.name === candidate.package && entry.version === candidate.version)
    const report = rootIntroduced ? {
      ...await auditIntroducedPackages({ introduced, baseline }),
      candidateId: candidate.id,
      removed: comparison.removed,
    } : {
      schema: 'legacy-office-native-audit-v1', status: 'NOT-EVALUATED', ok: false,
      candidateId: candidate.id, introducedCount: introduced.length, evaluations: [],
      errors: [`Candidate root ${candidate.package}@${candidate.version} is not newly introduced; baseline or installation is not reproducible`],
      violations: [], removed: comparison.removed,
    }
    await writeJson(options.output, report)
    if (!report.ok) process.exitCode = 1
    return
  }
  throw new Error(`Unknown audit command: ${command ?? '(missing)'}; expected snapshot or closure`)
}

if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    console.error(error.stack ?? error.message)
    process.exitCode = 1
  })
}
