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

function nativePathReason(value) {
  const lower = value.toLowerCase()
  if (/\.(?:node|dll|dylib|so(?:\.\d+)*|exe)$/u.test(lower)) return `native payload: ${value}`
  if (/(?:^|\/)binding\.gyp$/u.test(lower)) return `native build definition: ${value}`
  if (/(?:^|\/)prebuilds?\//u.test(lower)) return `prebuilt native payload directory: ${value}`
  return null
}

function fileViolations(file) {
  const violations = []
  for (const candidate of [file.path, file.target].filter(value => typeof value === 'string' && value !== '')) {
    const reason = nativePathReason(candidate)
    if (reason !== null) violations.push(file.target === undefined ? reason : `${file.kind} ${file.path}: ${reason}`)
  }
  return violations
}

function parsePaxRecords(data) {
  const records = new Map()
  let offset = 0
  while (offset < data.length) {
    const space = data.indexOf(0x20, offset)
    if (space === -1) break
    const length = Number.parseInt(data.toString('latin1', offset, space), 10)
    if (!Number.isSafeInteger(length) || length <= space - offset + 1) throw new Error('Invalid PAX record length')
    const end = offset + length
    if (end > data.length) throw new Error('Truncated PAX record')
    const record = data.toString('utf8', space + 1, end - 1)
    const equals = record.indexOf('=')
    if (equals === -1) throw new Error('Invalid PAX record')
    records.set(record.slice(0, equals), record.slice(equals + 1))
    offset = end
  }
  return records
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
  let pendingLongName = null
  let pendingLongLink = null
  let pendingPax = null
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
    const headerLink = tarString(archive, offset + 157, 100)
    const type = archive[offset + 156]
    const dataStart = offset + 512
    const dataEnd = dataStart + size
    if (dataEnd > archive.length) throw new Error(`Truncated tar entry: ${name}`)
    const data = archive.subarray(dataStart, dataEnd)
    entries += 1
    if (entries > 1_000_000) throw new Error('Tar entry count exceeds audit safety bound')

    if (type === 0x4c) {
      pendingLongName = data.toString('utf8').replace(/\0+$/u, '')
      if (pendingLongName === '') throw new Error('Empty GNU long name entry')
    } else if (type === 0x4b) {
      pendingLongLink = data.toString('utf8').replace(/\0+$/u, '')
      if (pendingLongLink === '') throw new Error('Empty GNU long link entry')
    } else if (type === 0x78) {
      pendingPax = parsePaxRecords(data)
    } else if (type === 0x67) {
      throw new Error('Global PAX headers cannot be evaluated safely')
    } else if (type === 0x35) {
      pendingLongName = null
      pendingLongLink = null
      pendingPax = null
    } else if (type === 0 || type === 0x30 || type === 0x31 || type === 0x32) {
      const filePath = pendingPax?.get('path') ?? pendingLongName ?? (prefix === '' ? name : `${prefix}/${name}`)
      if (filePath === '') throw new Error('Tar entry has an empty path')
      const linkTarget = pendingPax?.get('linkpath') ?? pendingLongLink ?? (headerLink === '' ? null : headerLink)
      if (type === 0 || type === 0x30) {
        files.push({ path: filePath, kind: 'file', bytes: size })
        if (/(?:^|\/)package\.json$/u.test(filePath)) {
          try { manifests.push(JSON.parse(data.toString('utf8'))) } catch (error) {
            throw new Error(`Invalid ${filePath}: ${error.message}`, { cause: error })
          }
        }
      } else {
        if (linkTarget === null || linkTarget === '') throw new Error(`Tar link entry ${filePath} has no target path`)
        if (/(?:^|\/)package\.json$/u.test(filePath) || /(?:^|\/)package\.json$/u.test(linkTarget)) {
          throw new Error(`Cannot evaluate tar link ${filePath} to ${linkTarget}: package.json content is not directly readable`)
        }
        files.push({
          path: filePath,
          kind: type === 0x31 ? 'hardlink' : 'symlink',
          bytes: 0,
          target: linkTarget,
        })
      }
      pendingLongName = null
      pendingLongLink = null
      pendingPax = null
    } else {
      throw new Error(`Unsupported tar entry type 0x${type.toString(16)} for ${name}; cannot evaluate safely`)
    }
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

const PACKAGE_NOT_FOUND_CODE = 'LEGACY_OFFICE_PACKAGE_NOT_FOUND'

function packageNotFound(name, fromDirectory) {
  const error = new Error(`Unable to locate installed dependency ${name} from ${fromDirectory}`)
  error.code = PACKAGE_NOT_FOUND_CODE
  error.packageName = name
  return error
}

function isMissingOptional(error, dependency) {
  return error.code === PACKAGE_NOT_FOUND_CODE && error.packageName === dependency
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
    throw packageNotFound(name, fromDirectory)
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
        // Only a genuinely absent optional package is treated as an out-of-target optional.
        // Required-dependency failures inside an installed optional package must stay fatal.
        if (!isMissingOptional(error, dependency)) throw error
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
      if (!isMissingOptional(error, name)) throw error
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

const YARN_LOCK_FORMAT_MIN = 4
const YARN_LOCK_FORMAT_MAX = 10

function unquoteLockValue(raw) {
  const value = raw.trim()
  if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) return value.slice(1, -1)
  if (value.includes('"')) throw new Error(`Malformed quoted lockfile value: ${value}`)
  return value
}

function splitLockDescriptors(rawKey) {
  // Yarn Berry quotes the whole `descA, descB` scalar, so strip one outer pair before splitting.
  let key = rawKey.trim()
  if (key.length >= 2 && key.startsWith('"') && key.endsWith('"')) key = key.slice(1, -1)
  if (key.includes('"')) throw new Error(`Malformed quoted lockfile key: ${rawKey}`)
  const descriptors = key.split(',').map(descriptor => descriptor.trim())
  if (descriptors.some(descriptor => descriptor === '')) throw new Error(`Empty lockfile descriptor: ${rawKey}`)
  return descriptors
}

function parseLockFormatVersion(raw) {
  if (!/^\d+$/u.test(raw.trim())) throw new Error(`Invalid Yarn lockfile __metadata version: ${raw.trim()}`)
  const version = Number(raw.trim())
  if (version < YARN_LOCK_FORMAT_MIN || version > YARN_LOCK_FORMAT_MAX) {
    throw new Error(`Unsupported Yarn lockfile format version ${version}; expected ${YARN_LOCK_FORMAT_MIN}-${YARN_LOCK_FORMAT_MAX}`)
  }
  return version
}

function parseLockedPackageVersion(raw, descriptors) {
  const version = unquoteLockValue(raw)
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/u.test(version)) {
    throw new Error(`Invalid lockfile version ${version} for ${descriptors.join(', ')}`)
  }
  return version
}

/**
 * Parse a Yarn Berry (v4-v10) text lockfile. The top-level `__metadata` block is a lockfile
 * header, not a package: returning it as a descriptor would fake a package named `__metadata`.
 */
export function parseYarnLockVersions(lockText) {
  if (typeof lockText !== 'string' || lockText.trim() === '') throw new Error('Yarn lockfile content is empty')
  const versions = new Map()
  let formatVersion = null
  let cacheKey = null
  let block = null
  const finishBlock = () => {
    if (block === null) return
    if (!block.metadata && block.version === null) {
      throw new Error(`Yarn lockfile entry "${block.descriptors.join(', ')}" has no version field`)
    }
    block = null
  }
  for (const [index, line] of lockText.split(/\r?\n/u).entries()) {
    if (line === '' || line.startsWith('#')) continue
    if (line.startsWith(' ')) {
      if (block === null) throw new Error(`Unexpected indented Yarn lockfile line ${index + 1}`)
      // Only exactly two spaces carry block fields; deeper indentation is dependency metadata.
      if (line.startsWith('   ')) continue
      const field = /^ {2}([A-Za-z][A-Za-z0-9]*):(?: (.*))?$/u.exec(line)
      if (field === null) throw new Error(`Malformed Yarn lockfile field on line ${index + 1}: ${line.trim()}`)
      const [, key, rawValue = ''] = field
      if (block.metadata) {
        if (key === 'version') formatVersion = parseLockFormatVersion(rawValue)
        if (key === 'cacheKey') cacheKey = unquoteLockValue(rawValue)
        continue
      }
      if (key !== 'version') continue
      if (block.version !== null) throw new Error(`Duplicate lockfile version for ${block.descriptors.join(', ')}`)
      block.version = parseLockedPackageVersion(rawValue, block.descriptors)
      for (const descriptor of block.descriptors) versions.set(descriptor, block.version)
      continue
    }
    const keyLine = line.trimEnd()
    if (!keyLine.endsWith(':')) throw new Error(`Malformed Yarn lockfile key line ${index + 1}: ${line}`)
    finishBlock()
    const descriptors = splitLockDescriptors(keyLine.slice(0, -1))
    block = { metadata: descriptors.length === 1 && descriptors[0] === '__metadata', descriptors, version: null }
  }
  finishBlock()
  if (formatVersion === null) {
    throw new Error('Not a Yarn Berry lockfile: top-level __metadata version is missing')
  }
  return { formatVersion, cacheKey, versions }
}

const YARN_LOCK_PATH = path.join(REPOSITORY_ROOT, 'yarn.lock')

/** Build a descriptor resolver from a real Yarn Berry lockfile; parse failures are never a silent miss. */
export async function createYarnLockResolver({ lockPath = YARN_LOCK_PATH, readLock = readFile } = {}) {
  const absoluteLockPath = path.resolve(lockPath)
  let lockText
  try {
    lockText = await readLock(absoluteLockPath, 'utf8')
  } catch (error) {
    throw new Error(`Unable to read Yarn lockfile ${absoluteLockPath}: ${error.message}`, { cause: error })
  }
  const { formatVersion, versions } = parseYarnLockVersions(lockText)
  return {
    path: absoluteLockPath,
    formatVersion,
    descriptorCount: versions.size,
    resolve(name, range) {
      for (const descriptor of [`${name}@${range}`, `${name}@npm:${range}`]) {
        const version = versions.get(descriptor)
        if (version !== undefined) return { version, source: 'yarn.lock' }
      }
      return null
    },
  }
}

function exactManifestFor(metadata, version, label) {
  if (metadata?.versions !== undefined) {
    const selected = metadata.versions[version]
    if (selected === undefined) throw new Error(`Registry metadata has no ${label}@${version}`)
    return selected
  }
  if (metadata?.version !== undefined && metadata.version !== version) {
    throw new Error(`Resolved ${label} version ${version} differs from metadata ${metadata.version}`)
  }
  return metadata
}

export async function auditIntroducedPackages({
  introduced,
  baseline = { packages: [] },
  fetchMetadata = defaultFetchMetadata,
  fetchTarball = defaultFetchTarball,
  inspectTarball: inspect = inspectTarball,
  resolveVersion,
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
    const optionalResolution = []
    try {
      let provenance
      if (entry.dist?.tarball === undefined) {
        metadata = await fetchMetadata(entry.name, entry.version)
        if (metadata?.versions !== undefined) metadata = exactManifestFor(metadata, entry.version, identity)
        provenance = {
          source: 'registry',
          registry: 'https://registry.npmjs.org',
          tarball: metadata?.dist?.tarball,
        }
      } else {
        metadata = entry
        provenance = { source: 'installed-or-pinned', tarball: entry.dist.tarball }
      }
      tarballUrl = metadata.dist?.tarball
      if (typeof tarballUrl !== 'string') throw new Error(`No tarball URL for ${identity}`)
      const optionalDependencies = Object.entries(metadata.optionalDependencies ?? {})
      for (const [name, range] of optionalDependencies) {
        // Ruling: every target OS/CPU optional tarball is in scope; never filter by host.
        const resolution = resolveVersion === undefined
          ? (semver.valid(range) === range ? { version: range, source: 'exact-range' } : null)
          : await resolveVersion(name, range)
        if (resolution === null || resolution === undefined) {
          throw new Error(`No yarn.lock or installed resolution for optional dependency ${name}@${range}; refusing to guess a version`)
        }
        const pinned = exactManifestFor(await fetchMetadata(name, resolution.version), resolution.version, name)
        if (typeof pinned.version !== 'string') throw new Error(`No resolved version for optional ${name}@${range}`)
        optionalResolution.push({ name, range, version: resolution.version, source: resolution.source })
        queue.push({ ...pinned, relation: 'optional', optional: true, resolution: { version: resolution.version, source: resolution.source } })
      }
      const bytes = await fetchTarball(tarballUrl)
      const inspection = inspect(bytes)
      const target = { os: metadata.os ?? ['any'], cpu: metadata.cpu ?? ['any'] }
      evaluations.push({
        name: entry.name, version: metadata.version ?? entry.version, relation: entry.relation,
        optional: entry.optional === true || entry.relation === 'optional', tarball: tarballUrl, target,
        status: inspection.ok ? 'EVALUATED' : 'NATIVE-VIOLATION',
        files: inspection.files, violations: inspection.violations,
        provenance, optionalResolution, resolution: entry.resolution,
      })
      violations.push(...inspection.violations.map(violation => `${identity}: ${violation}`))
    } catch (error) {
      const message = `${identity}: ${error.message}`
      errors.push(message)
      evaluations.push({
        name: entry.name, version: entry.version, relation: entry.relation,
        optional: entry.optional === true || entry.relation === 'optional', tarball: tarballUrl,
        status: 'NOT-EVALUATED', error: message, files: [], violations: [], optionalResolution,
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

function notEvaluatedReport(candidateId, error) {
  return {
    schema: 'legacy-office-native-audit-v1',
    status: 'NOT-EVALUATED',
    ok: false,
    candidateId: candidateId ?? null,
    introducedCount: 0,
    evaluations: [],
    errors: [error.message ?? String(error)],
    violations: [],
  }
}

async function writeFailureArtifact(outputPath, candidateId, error) {
  if (outputPath === undefined) return
  try {
    await writeJson(outputPath, notEvaluatedReport(candidateId, error))
  } catch {
    // The original failure is more informative than a second write failure.
  }
}

async function optionalLockResolver() {
  try {
    return await createYarnLockResolver()
  } catch (error) {
    // A lockfile that cannot be read or parsed must not look like "descriptor absent":
    // every optional lookup fails closed with the lockfile error attached.
    return {
      path: YARN_LOCK_PATH,
      formatVersion: null,
      descriptorCount: 0,
      error: error.message,
      resolve() {
        throw new Error(`Yarn lockfile is not evaluable for optional resolution: ${error.message}`, { cause: error })
      },
    }
  }
}

async function main() {
  const { command, options } = parseArgs(process.argv.slice(2))
  if (command === 'snapshot') {
    try {
      await writeJson(options.output, await snapshotDependencies())
    } catch (error) {
      await writeFailureArtifact(options.output, null, error)
      throw error
    }
    return
  }
  if (command === 'closure') {
    try {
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
      const lock = await optionalLockResolver()
      const lockfile = {
        path: lock.path,
        status: lock.error === undefined ? 'PARSED' : 'UNAVAILABLE',
        formatVersion: lock.formatVersion,
        descriptorCount: lock.descriptorCount,
        ...(lock.error === undefined ? {} : { error: lock.error }),
      }
      const report = rootIntroduced ? {
        ...await auditIntroducedPackages({ introduced, baseline, resolveVersion: lock.resolve }),
        candidateId: candidate.id,
        lockfile,
        removed: comparison.removed,
      } : {
        schema: 'legacy-office-native-audit-v1', status: 'NOT-EVALUATED', ok: false,
        candidateId: candidate.id, introducedCount: introduced.length, evaluations: [],
        errors: [`Candidate root ${candidate.package}@${candidate.version} is not newly introduced; baseline or installation is not reproducible`],
        violations: [], lockfile, removed: comparison.removed,
      }
      await writeJson(options.output, report)
      if (!report.ok) process.exitCode = 1
      return
    } catch (error) {
      await writeFailureArtifact(options.output, options.candidate, error)
      throw error
    }
  }
  throw new Error(`Unknown audit command: ${command ?? '(missing)'}; expected snapshot or closure`)
}

if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    console.error(error.stack ?? error.message)
    process.exitCode = 1
  })
}
