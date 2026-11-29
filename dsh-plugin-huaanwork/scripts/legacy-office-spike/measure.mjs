import { createHash } from 'node:crypto'
import { lstat, mkdir, readdir, readFile, readlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const SPIKE_ADDED_FILE_BUDGET = 1500
export const SPIKE_ADDED_BYTE_BUDGET = 128 * 1024 * 1024

const DEFAULT_FS = { lstat, readdir, readFile, readlink }

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex')
}

function platformForDirectory(directory) {
  const name = path.basename(path.resolve(directory))
  if (name === 'mac-arm64') return { platform: 'darwin', arch: 'arm64', kind: 'mac' }
  if (name === 'mac') return { platform: 'darwin', arch: 'x64', kind: 'mac' }
  if (name === 'mac-universal') return { platform: 'darwin', arch: 'universal', kind: 'mac' }
  if (name.startsWith('mac-')) return { platform: 'darwin', arch: 'unknown', kind: 'mac' }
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
    schema: 'legacy-office-package-inventory-v1',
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
  const lower = entry.path.toLowerCase()
  if (/\.(?:node|dll|dylib|so|exe)$/u.test(lower)) return `native payload added or changed: ${entry.path}`
  if (/(?:^|\/)binding\.gyp$/u.test(lower)) return `native build definition added or changed: ${entry.path}`
  if (/(?:^|\/)prebuilds?\//u.test(lower)) return `native prebuild added or changed: ${entry.path}`
  return null
}

function uniqueMap(entries, label) {
  const map = new Map()
  for (const entry of entries) {
    if (typeof entry.path !== 'string' || !Number.isSafeInteger(entry.bytes) || entry.bytes < 0) {
      throw new Error(`Invalid ${label} inventory entry`)
    }
    if (map.has(entry.path)) throw new Error(`Duplicate ${label} inventory path: ${entry.path}`)
    map.set(entry.path, entry)
  }
  return map
}

export function compareTrees(baselineEntries, candidateEntries) {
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
  const addedBytes = added.reduce((sum, entry) => sum + entry.bytes, 0)
  const removedBytes = removed.reduce((sum, entry) => sum + entry.bytes, 0)
  const changedBytes = changed.reduce((sum, entry) => sum + entry.bytesDelta, 0)
  const netBytes = addedBytes - removedBytes + changedBytes
  const budgetViolations = []
  if (added.length > SPIKE_ADDED_FILE_BUDGET) {
    budgetViolations.push(`added files ${added.length} exceed ${SPIKE_ADDED_FILE_BUDGET}`)
  }
  if (addedBytes > SPIKE_ADDED_BYTE_BUDGET) {
    budgetViolations.push(`added bytes ${addedBytes} exceed ${SPIKE_ADDED_BYTE_BUDGET}`)
  }
  const nativeViolations = [...added, ...changed].map(nativeReason).filter(Boolean)
  return {
    schema: 'legacy-office-package-delta-v1',
    added, removed, changed,
    addedFiles: added.length,
    removedFiles: removed.length,
    changedFiles: changed.length,
    addedBytes, removedBytes, changedBytes, netBytes,
    budget: { maxAddedFiles: SPIKE_ADDED_FILE_BUDGET, maxAddedBytes: SPIKE_ADDED_BYTE_BUDGET },
    budgetViolations, nativeViolations,
    ok: budgetViolations.length === 0 && nativeViolations.length === 0,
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
    const diff = compareTrees(baseline.files, candidate.files)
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
