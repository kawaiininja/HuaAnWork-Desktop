import { createHash } from 'node:crypto'
import { lstat, mkdir, readdir, readFile, readlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const SPIKE_ADDED_FILE_BUDGET = 1500
export const SPIKE_ADDED_BYTE_BUDGET = 128 * 1024 * 1024
export const INVENTORY_SCHEMA = 'legacy-office-package-inventory-v1'

const DEFAULT_FS = { lstat, readdir, readFile, readlink }
const ALLOWED_KINDS = new Set(['file', 'symlink', 'other'])
const ALLOWED_PLATFORMS = new Set(['darwin', 'win32', 'linux'])
const ALLOWED_ARCHES = new Set(['x64', 'arm64', 'universal'])

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex')
}

function safeAdd(total, value, label) {
  if (!Number.isSafeInteger(value)) throw new Error(`Unsafe ${label} byte count`)
  const next = total + value
  if (!Number.isSafeInteger(next)) throw new Error(`Unsafe ${label} byte total exceeds safe integers`)
  return next
}

function canonicalRelativePath(value, label) {
  if (typeof value !== 'string' || value === '') throw new Error(`Invalid ${label} inventory path`)
  if (value.includes('\\')) throw new Error(`Unsafe ${label} inventory path (non-canonical backslash): ${value}`)
  if (path.posix.isAbsolute(value)) throw new Error(`Unsafe ${label} inventory path (non-canonical absolute): ${value}`)
  if (value === '.' || value === '..' || value.startsWith('../')) throw new Error(`Unsafe ${label} inventory path (non-canonical traversal): ${value}`)
  if (path.posix.normalize(value) !== value || value.split('/').includes('')) {
    throw new Error(`Unsafe ${label} inventory path (non-canonical relative POSIX): ${value}`)
  }
  return value
}

function platformForDirectory(directory) {
  const name = path.basename(path.resolve(directory))
  if (name === 'mac-arm64') return { platform: 'darwin', arch: 'arm64', kind: 'mac' }
  if (name === 'mac') return { platform: 'darwin', arch: 'x64', kind: 'mac' }
  if (name === 'mac-universal') return { platform: 'darwin', arch: 'universal', kind: 'mac' }
  if (name === 'win-unpacked') return { platform: 'win32', arch: 'x64', kind: 'resources' }
  if (name === 'linux-unpacked') return { platform: 'linux', arch: 'x64', kind: 'resources' }
  if (name === 'linux-arm64-unpacked') return { platform: 'linux', arch: 'arm64', kind: 'resources' }
  throw new Error(`Cannot resolve app root: unsupported --app-out-dir mapping ${name}`)
}

export async function resolveAppRoot(appOutDir) {
  const absolute = path.resolve(appOutDir)
  const resolved = platformForDirectory(absolute)
  let appRoot
  if (resolved.kind === 'mac') {
    const entries = await readdir(absolute, { withFileTypes: true })
    const bundles = entries.filter(entry => entry.isDirectory() && entry.name.endsWith('.app'))
    if (bundles.length !== 1) {
      throw new Error(`Cannot resolve app root: expected one .app bundle, found ${bundles.length}; ambiguous or missing app root`)
    }
    appRoot = path.join(absolute, bundles[0].name, 'Contents', 'Resources', 'app')
  } else {
    appRoot = path.join(absolute, 'resources', 'app')
  }
  const stats = await lstat(appRoot)
  if (!stats.isDirectory()) throw new Error(`Cannot resolve app root: not a directory: ${appRoot}`)
  return { ...resolved, appOutDir: absolute, appRoot }
}

/** Recursively inventory every entry without following symlinks or truncating the list. */
export async function inventoryTree(root, fs = DEFAULT_FS) {
  const absoluteRoot = path.resolve(root)
  const files = []

  async function visit(directory, relativeDirectory = '') {
    const names = await fs.readdir(directory)
    names.sort((left, right) => String(left).localeCompare(String(right)))
    for (const nameValue of names) {
      const name = String(nameValue)
      const absolute = path.join(directory, name)
      const relative = relativeDirectory === '' ? name : `${relativeDirectory}/${name}`
      let stats
      try {
        stats = await fs.lstat(absolute)
      } catch (error) {
        throw new Error(`lstat failed for ${absolute}: ${error.message}`, { cause: error })
      }
      if (stats.isSymbolicLink()) {
        const target = await fs.readlink(absolute)
        files.push({ path: relative, kind: 'symlink', bytes: 0, target, sha256: sha256(target) })
      } else if (stats.isDirectory()) {
        await visit(absolute, relative)
      } else if (stats.isFile()) {
        let bytes
        try {
          bytes = await fs.readFile(absolute)
        } catch (error) {
          throw new Error(`read failed for ${absolute}: ${error.message}`, { cause: error })
        }
        files.push({ path: relative, kind: 'file', bytes: stats.size, sha256: sha256(bytes) })
      } else {
        files.push({ path: relative, kind: 'other', bytes: 0, sha256: sha256(relative) })
      }
    }
  }

  const rootStats = await fs.lstat(absoluteRoot)
  if (!rootStats.isDirectory()) throw new Error(`Inventory root is not a directory: ${absoluteRoot}`)
  await visit(absoluteRoot)
  files.sort((left, right) => left.path.localeCompare(right.path))
  return {
    schema: INVENTORY_SCHEMA,
    appRoot: absoluteRoot,
    fileCount: files.length,
    totalBytes: files.reduce((sum, entry) => sum + entry.bytes, 0),
    files,
  }
}

export async function inventoryApp(appOutDir) {
  const resolved = await resolveAppRoot(appOutDir)
  return { ...await inventoryTree(resolved.appRoot), ...resolved }
}

function nativeReason(entry) {
  for (const candidate of [entry.path, entry.target].filter(value => typeof value === 'string' && value !== '')) {
    const lower = candidate.toLowerCase()
    if (/\.(?:node|dll|dylib|so(?:\.\d+)*|exe)$/u.test(lower)) return `native payload added or changed: ${entry.path}`
    if (/(?:^|\/)binding\.gyp$/u.test(lower)) return `native build definition added or changed: ${entry.path}`
    if (/(?:^|\/)prebuilds?\//u.test(lower)) return `native prebuild added or changed: ${entry.path}`
  }
  return null
}

function uniqueMap(entries, label) {
  if (!Array.isArray(entries)) throw new Error(`Invalid ${label} inventory entries`)
  const map = new Map()
  for (const entry of entries) {
    const entryPath = canonicalRelativePath(entry?.path, label)
    if (!Number.isSafeInteger(entry.bytes) || entry.bytes < 0) throw new Error(`Invalid ${label} inventory entry bytes`)
    if (map.has(entryPath)) throw new Error(`Duplicate ${label} inventory path: ${entryPath}`)
    map.set(entryPath, entry)
  }
  return map
}

/** Validate the machine-generated inventory before any comparison is allowed. */
export function validateInventory(inventory, { label = 'inventory', allowEmpty = false } = {}) {
  if (inventory === null || typeof inventory !== 'object') throw new Error(`Invalid ${label} schema`)
  if (inventory.schema !== INVENTORY_SCHEMA) throw new Error(`Invalid ${label} schema`)
  if (!Array.isArray(inventory.files)) throw new Error(`Invalid ${label} files`)
  if (!Number.isSafeInteger(inventory.fileCount) || inventory.fileCount !== inventory.files.length) {
    throw new Error(`${label} fileCount does not match files.length`)
  }
  if (!Number.isSafeInteger(inventory.totalBytes) || inventory.totalBytes !== safeSumInventory(inventory.files, label)) {
    throw new Error(`${label} totalBytes does not match the file inventory`)
  }
  if (typeof inventory.platform !== 'string' || !ALLOWED_PLATFORMS.has(inventory.platform)) throw new Error(`Invalid ${label} platform`)
  if (typeof inventory.arch !== 'string' || !ALLOWED_ARCHES.has(inventory.arch)) throw new Error(`Invalid ${label} arch`)
  if (inventory.files.length === 0 && !allowEmpty) throw new Error(`${label} inventory is empty; a non-empty candidate is required`)
  const entries = uniqueMap(inventory.files, label)
  for (const entry of entries.values()) {
    if (!ALLOWED_KINDS.has(entry.kind)) throw new Error(`Invalid ${label} inventory kind for ${entry.path}`)
    if (typeof entry.sha256 !== 'string' || !/^[a-f0-9]{64}$/u.test(entry.sha256)) throw new Error(`Invalid ${label} sha256 for ${entry.path}`)
    if (entry.kind === 'symlink' && typeof entry.target !== 'string') throw new Error(`Missing ${label} symlink target for ${entry.path}`)
  }
  return inventory
}

function safeSumInventory(entries, label) {
  let total = 0
  for (const entry of entries) {
    if (!Number.isSafeInteger(entry?.bytes) || entry.bytes < 0) throw new Error(`Invalid ${label} inventory entry bytes`)
    total = safeAdd(total, entry.bytes, label)
  }
  return total
}

function normalizeAllowRebuiltPreexistingNative(paths) {
  if (!Array.isArray(paths)) throw new Error('Invalid allow-rebuilt-preexisting-native option: expected an array')
  const allowed = new Set()
  for (const rawPath of paths) {
    if (typeof rawPath !== 'string' || rawPath.includes('*') || rawPath.includes('?')) {
      throw new Error(`Unsafe allow-rebuilt-preexisting-native path (wildcards disallowed): ${String(rawPath)}`)
    }
    const canonical = canonicalRelativePath(rawPath, 'allow-rebuilt-preexisting-native')
    if (allowed.has(canonical)) {
      throw new Error(`Duplicate allow-rebuilt-preexisting-native path: ${canonical}`)
    }
    allowed.add(canonical)
  }
  return allowed
}

export function compareInventories(baseline, candidate, options = {}) {
  validateInventory(baseline, { label: 'baseline' })
  validateInventory(candidate, { label: 'candidate' })
  if (baseline.platform !== candidate.platform || baseline.arch !== candidate.arch) {
    throw new Error(`Inventory platform/arch mismatch: ${baseline.platform}/${baseline.arch} vs ${candidate.platform}/${candidate.arch}`)
  }
  return compareTrees(baseline.files, candidate.files, options)
}

export function compareTrees(baselineEntries, candidateEntries, options = {}) {
  const allowRebuiltSet = normalizeAllowRebuiltPreexistingNative(options.allowRebuiltPreexistingNative ?? [])
  const baseline = uniqueMap(baselineEntries, 'baseline')
  const candidate = uniqueMap(candidateEntries, 'candidate')
  const added = []
  const removed = []
  const changed = []
  for (const [entryPath, after] of candidate) {
    const before = baseline.get(entryPath)
    if (before === undefined) {
      added.push({ ...after })
      continue
    }
    if (before.bytes !== after.bytes || before.sha256 !== after.sha256 || before.kind !== after.kind || before.target !== after.target) {
      changed.push({
        path: entryPath,
        beforeBytes: before.bytes,
        afterBytes: after.bytes,
        bytesDelta: after.bytes - before.bytes,
        beforeSha256: before.sha256,
        afterSha256: after.sha256,
      })
    }
  }
  for (const [entryPath, before] of baseline) {
    if (!candidate.has(entryPath)) removed.push({ ...before })
  }
  added.sort((left, right) => left.path.localeCompare(right.path))
  removed.sort((left, right) => left.path.localeCompare(right.path))
  changed.sort((left, right) => left.path.localeCompare(right.path))
  let addedBytes = 0
  for (const entry of added) addedBytes = safeAdd(addedBytes, entry.bytes, 'added')
  let removedBytes = 0
  for (const entry of removed) removedBytes = safeAdd(removedBytes, entry.bytes, 'removed')
  let changedBytes = 0
  for (const entry of changed) changedBytes = safeAdd(changedBytes, entry.bytesDelta, 'changed')
  const netBytes = safeAdd(safeAdd(addedBytes, -removedBytes, 'net'), changedBytes, 'net')
  const budgetViolations = []
  if (added.length > SPIKE_ADDED_FILE_BUDGET) {
    budgetViolations.push(`added files ${added.length} exceed ${SPIKE_ADDED_FILE_BUDGET}`)
  }
  if (addedBytes > SPIKE_ADDED_BYTE_BUDGET) {
    budgetViolations.push(`added bytes ${addedBytes} exceed ${SPIKE_ADDED_BYTE_BUDGET}`)
  }
  const removalViolations = removed.map(entry => `removed file without an allowlist: ${entry.path}`)
  const nativeViolations = []
  const rebuiltPreexistingNativeAllowed = []
  for (const entry of added) {
    const reason = nativeReason(entry)
    if (reason !== null) nativeViolations.push(reason)
  }
  for (const entry of changed) {
    const before = baseline.get(entry.path)
    const after = candidate.get(entry.path)
    const reason = nativeReason(after)
    if (reason === null) continue
    if (
      allowRebuiltSet.has(entry.path)
      && entry.bytesDelta === 0
      && before?.kind === 'file'
      && after?.kind === 'file'
    ) {
      rebuiltPreexistingNativeAllowed.push({
        path: entry.path,
        bytes: entry.afterBytes,
        beforeSha256: entry.beforeSha256,
        afterSha256: entry.afterSha256,
        reason: 'pre-existing native prebuild rebuilt with identical byte size',
      })
    } else {
      nativeViolations.push(reason)
    }
  }
  return {
    schema: 'legacy-office-package-delta-v1',
    added, removed, changed,
    addedFiles: added.length,
    removedFiles: removed.length,
    changedFiles: changed.length,
    addedBytes, removedBytes, changedBytes, netBytes,
    budget: { maxAddedFiles: SPIKE_ADDED_FILE_BUDGET, maxAddedBytes: SPIKE_ADDED_BYTE_BUDGET },
    budgetViolations, removalViolations, nativeViolations, rebuiltPreexistingNativeAllowed,
    ok: budgetViolations.length === 0 && removalViolations.length === 0 && nativeViolations.length === 0,
  }
}

function parseArgs(argv) {
  const [command, ...rest] = argv
  const options = {}
  for (let index = 0; index < rest.length; index += 2) {
    const key = rest[index]
    if (!key?.startsWith('--') || rest[index + 1] === undefined) throw new Error(`Invalid arguments: ${argv.join(' ')}`)
    const name = key.slice(2)
    if (name === 'allow-rebuilt-preexisting-native') {
      options[name] ??= []
      options[name].push(rest[index + 1])
    } else {
      options[name] = rest[index + 1]
    }
  }
  return { command, options }
}

async function writeJson(outputPath, value) {
  const absolute = path.resolve(outputPath)
  await mkdir(path.dirname(absolute), { recursive: true })
  await writeFile(absolute, `${JSON.stringify(value, null, 2)}\n`)
}

async function main() {
  const { command, options } = parseArgs(process.argv.slice(2))
  if (command === 'inventory') {
    if (!options['app-out-dir'] || !options.output) throw new Error('inventory requires --app-out-dir and --output')
    const inventory = await inventoryApp(options['app-out-dir'])
    await writeJson(options.output, inventory)
    return
  }
  if (command === 'compare') {
    if (!options.baseline || !options.candidate || !options.output) throw new Error('compare requires --baseline, --candidate and --output')
    const baseline = JSON.parse(await readFile(path.resolve(options.baseline), 'utf8'))
    const candidate = JSON.parse(await readFile(path.resolve(options.candidate), 'utf8'))
    const diff = compareInventories(baseline, candidate, {
      allowRebuiltPreexistingNative: options['allow-rebuilt-preexisting-native'] ?? [],
    })
    await writeJson(options.output, diff)
    if (!diff.ok) process.exitCode = 1
    return
  }
  throw new Error(`Unknown measure command: ${command ?? '(missing)'}; expected inventory or compare`)
}

if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    console.error(error.stack ?? error.message)
    process.exitCode = 1
  })
}
