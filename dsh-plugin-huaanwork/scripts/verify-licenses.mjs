/**
 * Verify every package whose code ships inside the desktop installers carries
 * a permissive license that allows redistribution, and ensure
 * `THIRD_PARTY_NOTICES.md` matches the current dependency graph.
 *
 * Three graphs are walked:
 *
 * - the required installed production graph (`dependencies` starting from this
 *   package manifest), which is platform-independent across macOS, Linux CI,
 *   and Windows;
 * - the host-installed optional production graph (`optionalDependencies`
 *   reachable from the required graph and their transitive closure);
 * - the bundled runtime closure: modules compiled into `lib/` at build time by
 *   tsdown (see `deps.alwaysBundle` in `tsdown.config.ts`). Their code ships
 *   inside the application even though it never appears in the installer's
 *   `node_modules` tree, so it needs the same license proof. The boundary of
 *   that closure is pinned by `scripts/huaanwork-verify-bundled-runtime.mjs`.
 *
 * Fails when a package has no license field and no LICENSE file, when its
 * license is not on the redistribution allowlist, or (unless `--notices` is
 * regenerating the file) when `THIRD_PARTY_NOTICES.md` drifts from the current
 * platform-independent graph, host optional closure, notice callout, or
 * bundled verbatim license appendices.
 *
 * @module scripts/verify-licenses
 */

import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/** Licenses accepted for redistribution inside the desktop installers. */
export const ALLOWED_LICENSES = new Set([
  'MIT',
  'Apache-2.0',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'ISC',
  '0BSD',
  'Unlicense',
  'MPL-2.0',
  'CC0-1.0',
  '(MIT OR CC0-1.0)',
  'Zlib',
  'Python-2.0',
  // Blue Oak Model License 1.0.0: permissive, OSI-approved, and the license of
  // `tar` and two of its bundled dependencies. It requires shipping a copy of
  // the license text, which the notices generator reproduces below.
  'BlueOak-1.0.0',
])

/**
 * Licenses that permit redistribution only when their notice obligations are
 * honored. Sharp ships libvips as a separate @img/sharp-libvips-* package on
 * macOS and inside the @img/sharp-win32-* package on Windows. Their license
 * texts ship inside node_modules in the installer. Keep this list minimal and
 * review any addition.
 */
export const NOTICE_LICENSES = new Set([
  'LGPL-3.0-or-later',
  'Apache-2.0 AND LGPL-3.0-or-later',
])

/** First-party modules compiled into `lib/`; the repository LICENSE governs them. */
export const BUNDLED_FIRST_PARTY_PACKAGES = [
  '@huaanwork/agent-package-format',
  '@huaanwork/catalog-signing',
  '@huaanwork/policy',
  '@huaanwork/skill-format',
]

/**
 * Third-party packages compiled into `lib/` instead of installed in
 * `node_modules`. Each entry names the package whose manifest owns it in the
 * workspace install: Yarn puts `tar` under
 * `packages/agent-package-format/node_modules/tar`, so it must be resolved
 * from that manifest — resolving from this package's root would read the
 * hoisted copy instead of the bytes the bundler compiled in.
 */
export const BUNDLED_THIRD_PARTY_PACKAGES = [
  { name: 'tar', owner: '@huaanwork/agent-package-format' },
]

/**
 * Third-party libraries statically linked into native addons whose outer npm
 * manifest declares a permissive wrapper license. Keeping them explicit here
 * makes generated notices, callouts, full license texts, and patch provenance
 * fail closed whenever a required artifact drifts or disappears.
 */
export const STATIC_NATIVE_LIBRARIES = [
  {
    name: 'libuiohook',
    hostPackage: 'uiohook-napi',
    version: 'vendored-in-uiohook-napi-1.5.5+huaanwork.20261229',
    license: 'LGPL-3.0-or-later',
    noticePath: 'licenses/libuiohook-NOTICE.md',
    requiredFiles: [
      'licenses/libuiohook-NOTICE.md',
      'licenses/LGPL-3.0.txt',
      'licenses/GPL-3.0.txt',
      'licenses/uiohook-napi@1.5.5.patch',
      'licenses/uiohook-napi-binding.gyp',
    ],
    requiredHostFiles: ['binding.gyp'],
    hostFileMirrors: [
      { hostRelPath: 'binding.gyp', shippedPath: 'licenses/uiohook-napi-binding.gyp' },
    ],
    repoPatchPath: '../patches/uiohook-napi@1.5.5.patch',
    shippedPatchPath: 'licenses/uiohook-napi@1.5.5.patch',
    licenseTextAssertions: [
      { path: 'licenses/LGPL-3.0.txt', mustContain: ['GNU LESSER GENERAL PUBLIC LICENSE', 'Version 3, 29 June 2007'] },
      { path: 'licenses/GPL-3.0.txt', mustContain: ['GNU GENERAL PUBLIC LICENSE', 'Version 3, 29 June 2007'] },
      { path: 'licenses/libuiohook-NOTICE.md', mustContain: ['LGPL-3.0-or-later', '2026-12-29', 'LGPL-3.0.txt', 'GPL-3.0.txt', 'licenses/uiohook-napi-binding.gyp'] },
    ],
  },
]

/**
 * @typedef {{
 *   name: string,
 *   manifestPath: string,
 *   bundling: 'installed' | 'bundled' | 'static-native',
 *   firstParty: boolean,
 *   optionalOnly: boolean,
 *   isRoot?: boolean,
 * }} QueueEntry
 *
 * @typedef {{
 *   name: string,
 *   version: string | undefined,
 *   license: string,
 *   bundling: 'installed' | 'bundled' | 'static-native',
 *   firstParty: boolean,
 *   optionalOnly: boolean,
 *   manifestPath: string,
 *   noticePath?: string,
 * }} CollectedManifest
 *
 * @typedef {{
 *   name: string,
 *   version: string,
 *   license: string,
 *   bundling: 'installed' | 'bundled' | 'static-native',
 * }} NoticeTableRow
 */

/**
 * Locate one installed package manifest by walking node_modules directories
 * upward from the parent manifest. Reads the real package.json regardless of
 * the package's `exports` map, which often hides the `./package.json` subpath.
 */
function resolvePackageManifest(name, fromManifestPath) {
  const segments = name.split('/')
  const folder = name.startsWith('@') ? segments.slice(0, 2).join('/') : segments[0]
  const entry = name.startsWith('@') ? segments.slice(2).join('/') : segments.slice(1).join('/')
  let dir = dirname(fromManifestPath)
  for (;;) {
    const candidate = join(dir, 'node_modules', folder, entry, 'package.json')
    if (existsSync(candidate)) return candidate
    const parent = dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  return undefined
}

/** Follow workspace symlinks so nested lookups start in the real package. */
function realManifestPath(path) {
  try {
    return realpathSync(path)
  } catch {
    return path
  }
}

/** Normalize the license field of one package manifest. */
function licenseExpression(manifest) {
  const value = manifest.license
  if (typeof value === 'string') return value
  if (typeof value === 'object' && value !== null && typeof value.type === 'string') return value.type
  if (Array.isArray(manifest.licenses)) {
    return manifest.licenses
      .map((item) => (typeof item === 'string' ? item : item.type))
      .filter(Boolean)
      .join(' OR ')
  }
  return undefined
}

/** Locate the license text shipped inside one installed package. */
function licenseTextPath(packageDirectory) {
  for (const file of ['LICENSE', 'LICENSE.md', 'LICENSE.txt']) {
    const candidate = join(packageDirectory, file)
    if (existsSync(candidate)) return candidate
  }
  return undefined
}

function bundledLicenseText(entry) {
  if (entry.bundling === 'static-native' && entry.noticePath !== undefined) {
    return readFileSync(entry.noticePath, 'utf8').trim()
  }
  const textPath = licenseTextPath(dirname(entry.manifestPath))
  return textPath === undefined
    ? 'This package does not ship a license file; see the package repository for the full terms.'
    : readFileSync(textPath, 'utf8').trim()
}

/**
 * Optional dependencies explicitly excluded from packaged installers by
 * `package.json` `build.files` (and blocked at runtime by
 * `blockOptionalCanvasAddon()`). Excluding them here keeps license verification
 * and `THIRD_PARTY_NOTICES.md` aligned with what actually ships.
 */
export function isExcludedOptionalPackage(name) {
  return name === '@napi-rs/canvas' || name.startsWith('@napi-rs/canvas-')
}

/**
 * Walk the required installed, host-optional installed, and bundled dependency
 * graphs starting from `packageRoot`, verifying each license.
 *
 * @param {string} packageRoot - path to the workspace root directory.
 * @param {{
 *   bundledFirstPartyPackages?: readonly string[],
 *   bundledThirdPartyPackages?: readonly { name: string, owner: string }[],
 *   staticNativeLibraries?: typeof STATIC_NATIVE_LIBRARIES,
 * }} [options] - optional bundled closure / static native library overrides for isolated tests.
 */
export function collectLicenseGraph(packageRoot, options = {}) {
  const bundledFirstPartyPackages = options.bundledFirstPartyPackages ?? BUNDLED_FIRST_PARTY_PACKAGES
  const bundledThirdPartyPackages = options.bundledThirdPartyPackages ?? BUNDLED_THIRD_PARTY_PACKAGES
  const staticNativeLibraries = options.staticNativeLibraries ?? STATIC_NATIVE_LIBRARIES
  const bundledPackages = [
    ...bundledFirstPartyPackages,
    ...bundledThirdPartyPackages.map(entry => entry.name),
  ]

  const rootManifestPath = join(packageRoot, 'package.json')
  const rootManifest = JSON.parse(readFileSync(rootManifestPath, 'utf8'))
  const rootName = rootManifest.name ?? 'dsh-plugin-huaanwork'

  const failures = []
  const seen = new Set()
  /** @type {CollectedManifest[]} */
  const manifests = []
  const declaredOptionalNames = new Set()
  /** @type {{ name: string, fromManifestPath: string }[]} */
  const pendingOptionalEdges = []

  const rootLicense = licenseExpression(rootManifest)
  if (rootLicense === undefined || !ALLOWED_LICENSES.has(rootLicense)) {
    failures.push(`repository package.json: license ${JSON.stringify(rootLicense)} is not on the redistribution allowlist`)
  }

  /**
   * Verify one queue entry and append its production dependencies.
   * @param {QueueEntry} current - entry to verify.
   * @param {QueueEntry[]} queue - queue the dependencies are appended to.
   * @param {{ deferOptional: boolean }} visitOptions - whether to defer `optionalDependencies` until Pass 2.
   */
  function visit(current, queue, visitOptions) {
    if (seen.has(current.name)) return
    seen.add(current.name)
    const manifest = JSON.parse(readFileSync(current.manifestPath, 'utf8'))

    if (!current.isRoot) {
      const declared = licenseExpression(manifest)
      let license = declared
      if (current.firstParty) {
        // First-party workspace modules are covered by the repository LICENSE;
        // a conflicting declaration would need its own license text shipped.
        if (declared !== undefined && declared !== rootLicense) {
          failures.push(`${current.name}: declares ${JSON.stringify(declared)} but the repository license is ${JSON.stringify(rootLicense)}`)
        }
        license = rootLicense
      } else {
        const hasLicenseFile = licenseTextPath(dirname(current.manifestPath)) !== undefined
        if (license === undefined && !hasLicenseFile) {
          failures.push(`${current.name}: no license field and no LICENSE file`)
        } else if (license !== undefined && license.startsWith('SEE LICENSE IN ')) {
          if (!hasLicenseFile) {
            failures.push(`${current.name}: license refers to ${JSON.stringify(license)} but no LICENSE file is shipped`)
          }
        } else if (license !== undefined && !ALLOWED_LICENSES.has(license) && !NOTICE_LICENSES.has(license)) {
          failures.push(`${current.name}: license ${JSON.stringify(license)} is not on the redistribution allowlist`)
        }
      }
      manifests.push({
        name: current.name,
        version: manifest.version,
        license: license ?? 'SEE LICENSE FILE',
        bundling: current.bundling,
        firstParty: current.firstParty,
        optionalOnly: current.optionalOnly,
        manifestPath: current.manifestPath,
      })
    }

    for (const section of ['dependencies', 'optionalDependencies']) {
      for (const name of Object.keys(manifest[section] ?? {})) {
        if (section === 'optionalDependencies' && isExcludedOptionalPackage(name)) continue
        if (section === 'optionalDependencies') {
          declaredOptionalNames.add(name)
          if (visitOptions.deferOptional) {
            pendingOptionalEdges.push({ name, fromManifestPath: current.manifestPath })
            continue
          }
        }
        const resolved = resolvePackageManifest(name, current.manifestPath)
        if (resolved === undefined) {
          // Optional dependencies may legitimately be absent on this platform.
          if (section === 'optionalDependencies') continue
          failures.push(`${current.name} -> ${name}: could not locate its manifest`)
          continue
        }
        queue.push({
          name,
          manifestPath: resolved,
          bundling: current.bundling,
          // Dependencies of a bundled module are compiled in too; workspace
          // packages among them stay first-party.
          firstParty: current.bundling === 'bundled' && name.startsWith('@huaanwork/'),
          optionalOnly: current.optionalOnly,
        })
      }
    }
  }

  // Pass 1: required installed dependencies (platform-independent invariant set).
  const installedRequiredQueue = [{
    name: rootName,
    manifestPath: rootManifestPath,
    bundling: 'installed',
    firstParty: false,
    optionalOnly: false,
    isRoot: true,
  }]
  for (let index = 0; index < installedRequiredQueue.length; index += 1) {
    const current = installedRequiredQueue[index]
    if (current === undefined) continue
    visit(current, installedRequiredQueue, { deferOptional: true })
  }

  // Pass 2: optional dependencies installed on this host and their closure.
  const installedOptionalQueue = []
  for (const edge of pendingOptionalEdges) {
    const resolved = resolvePackageManifest(edge.name, edge.fromManifestPath)
    if (resolved === undefined) continue
    installedOptionalQueue.push({
      name: edge.name,
      manifestPath: resolved,
      bundling: 'installed',
      firstParty: false,
      optionalOnly: true,
    })
  }
  for (let index = 0; index < installedOptionalQueue.length; index += 1) {
    const current = installedOptionalQueue[index]
    if (current === undefined) continue
    visit(current, installedOptionalQueue, { deferOptional: false })
  }

  // Pass 3: bundled runtime closure compiled into lib/.
  const bundledQueue = []
  for (const name of bundledFirstPartyPackages) {
    const manifestPath = resolvePackageManifest(name, rootManifestPath)
    if (manifestPath === undefined) {
      failures.push(`${name}: bundled first-party package manifest is missing`)
      continue
    }
    bundledQueue.push({ name, manifestPath: realManifestPath(manifestPath), bundling: 'bundled', firstParty: true, optionalOnly: false })
  }
  for (const { name, owner } of bundledThirdPartyPackages) {
    const ownerManifestPath = resolvePackageManifest(owner, rootManifestPath)
    if (ownerManifestPath === undefined) {
      failures.push(`${name}: could not locate the manifest of its workspace owner ${owner}`)
      continue
    }
    const manifestPath = resolvePackageManifest(name, realManifestPath(ownerManifestPath))
    if (manifestPath === undefined) {
      failures.push(`${name}: could not locate its manifest inside ${owner}`)
      continue
    }
    bundledQueue.push({ name, manifestPath, bundling: 'bundled', firstParty: false, optionalOnly: false })
  }
  for (let index = 0; index < bundledQueue.length; index += 1) {
    const current = bundledQueue[index]
    if (current === undefined) continue
    visit(current, bundledQueue, { deferOptional: false })
  }

  // A bundled package that was never visited would pass silently; the declared
  // closure and the traversed one must be the same set.
  for (const name of bundledPackages) {
    if (!seen.has(name)) failures.push(`${name}: declared as bundled but was never verified`)
  }

  // Pass 4: static native libraries embedded inside visited native addons.
  for (const lib of staticNativeLibraries) {
    if (!seen.has(lib.hostPackage)) continue
    if (!ALLOWED_LICENSES.has(lib.license) && !NOTICE_LICENSES.has(lib.license)) {
      failures.push(`${lib.name}: static-native license ${JSON.stringify(lib.license)} is not on the redistribution allowlist`)
    }
    const noticeAbsPath = resolve(packageRoot, lib.noticePath)
    let libValid = true
    for (const relPath of lib.requiredFiles) {
      const absPath = resolve(packageRoot, relPath)
      if (!existsSync(absPath)) {
        failures.push(`${lib.name}: missing required compliance file ${relPath}`)
        libValid = false
      } else if (readFileSync(absPath, 'utf8').trim() === '') {
        failures.push(`${lib.name}: required compliance file ${relPath} is empty`)
        libValid = false
      }
    }
    for (const assertion of lib.licenseTextAssertions ?? []) {
      const absPath = resolve(packageRoot, assertion.path)
      if (!existsSync(absPath)) continue
      const content = readFileSync(absPath, 'utf8')
      for (const snippet of assertion.mustContain) {
        if (!content.includes(snippet)) {
          failures.push(`${lib.name}: ${assertion.path} is missing expected text ${JSON.stringify(snippet)}`)
          libValid = false
        }
      }
    }
    if (existsSync(noticeAbsPath)) {
      const noticeContent = readFileSync(noticeAbsPath, 'utf8').replace(/\r\n/g, '\n')
      if (noticeContent.split('\n').some(line => line === '```')) {
        failures.push(`${lib.name}: ${lib.noticePath} must not contain a standalone triple-backtick fence line`)
        libValid = false
      }
    }
    const hostManifest = manifests.find(entry => entry.name === lib.hostPackage)
    if (hostManifest !== undefined) {
      const hostDir = dirname(hostManifest.manifestPath)
      for (const hostRelPath of lib.requiredHostFiles ?? []) {
        if (!existsSync(join(hostDir, hostRelPath))) {
          failures.push(`${lib.name}: missing required host package file ${lib.hostPackage}/${hostRelPath}`)
          libValid = false
        }
      }
      for (const mirror of lib.hostFileMirrors ?? []) {
        const hostAbs = join(hostDir, mirror.hostRelPath)
        const shippedAbs = resolve(packageRoot, mirror.shippedPath)
        if (existsSync(hostAbs) && existsSync(shippedAbs)) {
          const hostBytes = readFileSync(hostAbs)
          const shippedBytes = readFileSync(shippedAbs)
          if (!hostBytes.equals(shippedBytes)) {
            failures.push(`${lib.name}: shipped ${mirror.shippedPath} differs from ${lib.hostPackage}/${mirror.hostRelPath}`)
            libValid = false
          }
        }
      }
    }
    if (lib.repoPatchPath !== undefined && lib.shippedPatchPath !== undefined) {
      const repoPatchAbs = resolve(packageRoot, lib.repoPatchPath)
      const shippedPatchAbs = resolve(packageRoot, lib.shippedPatchPath)
      if (existsSync(repoPatchAbs) && existsSync(shippedPatchAbs)) {
        const repoBytes = readFileSync(repoPatchAbs)
        const shippedBytes = readFileSync(shippedPatchAbs)
        if (!repoBytes.equals(shippedBytes)) {
          failures.push(`${lib.name}: shipped patch ${lib.shippedPatchPath} differs from repository patch ${lib.repoPatchPath}`)
          libValid = false
        }
      }
    }
    if (libValid) {
      manifests.push({
        name: lib.name,
        version: lib.version,
        license: lib.license,
        bundling: 'static-native',
        firstParty: false,
        optionalOnly: false,
        manifestPath: noticeAbsPath,
        noticePath: noticeAbsPath,
      })
    }
  }

  const noticeOnly = manifests.filter(entry => NOTICE_LICENSES.has(entry.license))
  const total = seen.size - 1
  const bundledCount = manifests.filter(entry => entry.bundling === 'bundled').length
  return {
    failures,
    manifests,
    declaredOptionalNames,
    noticeOnly,
    total,
    bundledCount,
  }
}

/**
 * Render `THIRD_PARTY_NOTICES.md` from collected license manifests.
 *
 * @param {readonly CollectedManifest[]} manifests - collected package manifests.
 * @param {readonly CollectedManifest[]} noticeOnly - subset requiring license notices.
 * @returns {string} rendered markdown content.
 */
export function renderNotices(manifests, noticeOnly) {
  const appendixEntries = manifests
    .filter(entry => (entry.bundling === 'bundled' && !entry.firstParty) || entry.bundling === 'static-native')
    .sort((a, b) => a.name.localeCompare(b.name))
  const overview = [
    '# Third-Party Notices',
    '',
    'DSH Desktop distributes the following packages inside its installers.',
    'Packages marked "installed" ship under node_modules with their own license text in the application files.',
    'Packages marked "bundled" are compiled into the application\'s own JavaScript output by the bundler;',
    'their license texts are reproduced verbatim at the end of this file. Bundled @huaanwork/* modules are',
    'first-party code covered by the repository LICENSE.',
    'Libraries marked "static-native" are statically linked into a native addon; their attribution,',
    'modification, and relinking notices are reproduced verbatim at the end of this file, and full',
    'license texts plus matching patches ship under licenses/.',
    'This list records package names, versions, licenses, and how each package ships.',
    '',
    '| Package | Version | License | Bundling |',
    '| --- | --- | --- | --- |',
    ...[...manifests]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map(entry => `| ${entry.name} | ${entry.version ?? ''} | ${entry.license} | ${entry.bundling} |`),
    '',
    noticeOnly.length === 0
      ? ''
      : `> Notice-required licenses in use: ${[...new Set(noticeOnly.map(entry => entry.license))].join(', ')}. Their license texts ship inside node_modules and licenses/; see the package LICENSE files and licenses/ for the full terms.`,
  ].filter(line => line !== '')

  // Verbatim license texts keep their own blank lines, so they are appended
  // after the empty-line-free overview instead of being filtered with it.
  const appendix = appendixEntries.flatMap((entry) => {
    const text = bundledLicenseText(entry)
    // Fenced so the license text renders verbatim: its own headings must not
    // collide with the section headings above.
    return [
      `### ${entry.name} ${entry.version ?? ''} (${entry.license})`,
      '',
      '```',
      text,
      '```',
      '',
    ]
  })
  return appendix.length === 0
    ? overview.join('\n')
    : `${[...overview, '', ...appendix].join('\n').replace(/\n+$/, '')}`
}

const CALLOUT_PATTERN = /^> Notice-required licenses in use: (.+)\. Their license texts ship inside node_modules and licenses\/; see the package LICENSE files and licenses\/ for the full terms\.$/u
const APPENDIX_HEADING_PATTERN = /^### (\S+) /u
const TABLE_HEADER = '| Package | Version | License | Bundling |'
const TABLE_SEPARATOR = '| --- | --- | --- | --- |'

/**
 * Parse a `THIRD_PARTY_NOTICES.md` file into structured table rows, callout,
 * and verbatim bundled license appendix sections.
 *
 * @param {string} markdown - raw markdown text.
 */
export function parseNoticesDocument(markdown) {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n')
  /** @type {Map<string, NoticeTableRow>} */
  const rows = new Map()
  /** @type {string[] | null} */
  let noticeCalloutLicenses = null
  /** @type {Map<string, { heading: string, text: string }>} */
  const appendix = new Map()
  const failures = []

  if (lines[0] !== '# Third-Party Notices') {
    failures.push('THIRD_PARTY_NOTICES.md must start with "# Third-Party Notices"')
    return { rows, noticeCalloutLicenses, appendix, failures }
  }

  const headerIndex = lines.indexOf(TABLE_HEADER)
  if (headerIndex <= 0 || lines[headerIndex + 1] !== TABLE_SEPARATOR) {
    failures.push(`THIRD_PARTY_NOTICES.md is missing table header ${JSON.stringify(TABLE_HEADER)}`)
    return { rows, noticeCalloutLicenses, appendix, failures }
  }

  for (let index = 1; index < headerIndex; index += 1) {
    const line = lines[index]
    if (line === undefined) continue
    if (line.startsWith('|') || line.startsWith('> ') || line.startsWith('#')) {
      failures.push(`unexpected structural line before notices table at line ${index + 1}: ${line}`)
      return { rows, noticeCalloutLicenses, appendix, failures }
    }
  }

  let index = headerIndex + 2
  while (index < lines.length && lines[index]?.startsWith('|')) {
    const line = lines[index]
    if (line === undefined) break
    if (!line.startsWith('| ') || !line.endsWith(' |')) {
      failures.push(`malformed table row at line ${index + 1}: ${line}`)
      index += 1
      continue
    }
    const parts = line.slice(2, -2).split(' | ')
    if (parts.length !== 4) {
      failures.push(`malformed table row at line ${index + 1}: expected 4 columns, got ${parts.length}`)
      index += 1
      continue
    }
    const [name = '', version = '', license = '', bundling = ''] = parts
    if (name === '' || license === '' || (bundling !== 'installed' && bundling !== 'bundled' && bundling !== 'static-native')) {
      failures.push(`invalid table cell values at line ${index + 1}: ${line}`)
      index += 1
      continue
    }
    if (rows.has(name)) {
      failures.push(`duplicate package row in THIRD_PARTY_NOTICES.md: ${name}`)
      index += 1
      continue
    }
    rows.set(name, { name, version, license, bundling })
    index += 1
  }

  if (rows.size === 0) {
    failures.push('THIRD_PARTY_NOTICES.md contains no package rows')
  }

  while (index < lines.length) {
    const line = lines[index]
    if (line === undefined || line === '') {
      index += 1
      continue
    }
    if (line.startsWith('> ')) {
      const match = CALLOUT_PATTERN.exec(line)
      if (match === null || match[1] === undefined) {
        failures.push(`malformed notice-required callout at line ${index + 1}: ${line}`)
        index += 1
        continue
      }
      if (noticeCalloutLicenses !== null) {
        failures.push(`duplicate notice-required callout at line ${index + 1}`)
        index += 1
        continue
      }
      const parsedLicenses = match[1].split(', ').map(item => item.trim())
      if (parsedLicenses.some(item => item === '')) {
        failures.push(`empty license token in notice-required callout at line ${index + 1}`)
      } else {
        noticeCalloutLicenses = parsedLicenses
      }
      index += 1
      continue
    }
    if (line.startsWith('### ')) {
      const match = APPENDIX_HEADING_PATTERN.exec(line)
      if (match === null || match[1] === undefined) {
        failures.push(`malformed bundled license appendix heading at line ${index + 1}: ${line}`)
        index += 1
        continue
      }
      const pkgName = match[1]
      if (appendix.has(pkgName)) {
        failures.push(`duplicate bundled license appendix entry: ${pkgName}`)
        index += 1
        continue
      }
      if (lines[index + 1] !== '' || lines[index + 2] !== '```') {
        failures.push(`bundled license appendix for ${pkgName} must open a fenced code block after a blank line`)
        index += 1
        continue
      }
      let closeIndex = -1
      for (let cursor = index + 3; cursor < lines.length; cursor += 1) {
        if (lines[cursor] === '```') {
          closeIndex = cursor
          break
        }
      }
      if (closeIndex === -1) {
        failures.push(`unclosed code block in bundled license appendix for ${pkgName}`)
        break
      }
      appendix.set(pkgName, {
        heading: line,
        text: lines.slice(index + 3, closeIndex).join('\n'),
      })
      index = closeIndex + 1
      continue
    }
    failures.push(`unexpected content in THIRD_PARTY_NOTICES.md at line ${index + 1}: ${line}`)
    index += 1
  }

  return { rows, noticeCalloutLicenses, appendix, failures }
}

/**
 * Verify that `noticesPath` accurately reflects the current license graph:
 * - all platform-independent packages (required installed + bundled) match
 *   version, license, and bundling mode;
 * - host-installed optional packages match if present on this OS, and on hosts
 *   matching the notices OS all host optional packages must be present;
 * - no stale, excluded, or orphaned package rows remain;
 * - the notice-required callout and bundled license appendix stay in sync.
 *
 * @param {{
 *   noticesPath: string,
 *   manifests: readonly CollectedManifest[],
 *   declaredOptionalNames: ReadonlySet<string>,
 * }} params - target file path and collected graph data.
 * @returns {string[]} list of freshness violations (empty when up to date).
 */
export function verifyNoticesFreshness({ noticesPath, manifests, declaredOptionalNames }) {
  if (!existsSync(noticesPath)) {
    return [`THIRD_PARTY_NOTICES.md is missing at ${noticesPath}`]
  }
  const parsed = parseNoticesDocument(readFileSync(noticesPath, 'utf8'))
  if (parsed.failures.length > 0) {
    return parsed.failures
  }

  const { rows, noticeCalloutLicenses, appendix } = parsed
  const failures = []

  const invariantEntries = manifests.filter(entry => !entry.optionalOnly)
  const hostOptionalEntries = manifests.filter(entry => entry.optionalOnly)
  const invariantByName = new Map(invariantEntries.map(entry => [entry.name, entry]))
  const hostOptionalByName = new Map(hostOptionalEntries.map(entry => [entry.name, entry]))

  // Rule 1: required installed + bundled packages must match exact metadata.
  for (const entry of invariantEntries) {
    const expectedVersion = entry.version ?? ''
    const recorded = rows.get(entry.name)
    if (recorded === undefined) {
      failures.push(`${entry.name}: missing from THIRD_PARTY_NOTICES.md (expected ${expectedVersion} ${entry.license} ${entry.bundling})`)
      continue
    }
    if (recorded.version !== expectedVersion || recorded.license !== entry.license || recorded.bundling !== entry.bundling) {
      failures.push(
        `${entry.name}: THIRD_PARTY_NOTICES.md records ${recorded.version} (${recorded.license}, ${recorded.bundling}) ` +
        `but current graph has ${expectedVersion} (${entry.license}, ${entry.bundling})`,
      )
    }
  }

  // Rule 2: host optional packages must match when recorded; if any host
  // optional package appears in the table, all of them must be present so
  // partial same-OS omissions cannot slip past.
  for (const entry of hostOptionalEntries) {
    const expectedVersion = entry.version ?? ''
    const recorded = rows.get(entry.name)
    if (recorded === undefined) continue
    if (recorded.version !== expectedVersion || recorded.license !== entry.license || recorded.bundling !== entry.bundling) {
      failures.push(
        `${entry.name}: THIRD_PARTY_NOTICES.md records ${recorded.version} (${recorded.license}, ${recorded.bundling}) ` +
        `but current graph has ${expectedVersion} (${entry.license}, ${entry.bundling})`,
      )
    }
  }
  const hasHostOptionalOverlap = hostOptionalEntries.some(entry => rows.has(entry.name))
  const hasOtherOptionalRows = [...rows.values()].some(
    row => !invariantByName.has(row.name) && declaredOptionalNames.has(row.name),
  )
  if (hasHostOptionalOverlap) {
    for (const entry of hostOptionalEntries) {
      if (!rows.has(entry.name)) {
        failures.push(`${entry.name}: missing host optional package from THIRD_PARTY_NOTICES.md`)
      }
    }
  } else if (hostOptionalEntries.length > 0 && !hasOtherOptionalRows) {
    failures.push('THIRD_PARTY_NOTICES.md is missing platform optional packages for this host')
  }

  // Rule 3: reject stale/zombie/excluded rows and orphaned other-OS optionals.
  for (const row of rows.values()) {
    if (invariantByName.has(row.name) || hostOptionalByName.has(row.name)) continue
    const licenseAllowed = ALLOWED_LICENSES.has(row.license)
      || NOTICE_LICENSES.has(row.license)
      || row.license === 'SEE LICENSE FILE'
      || row.license.startsWith('SEE LICENSE IN ')
    if (row.bundling === 'installed' && declaredOptionalNames.has(row.name) && licenseAllowed) {
      continue
    }
    failures.push(`stale or unexpected entry in THIRD_PARTY_NOTICES.md: ${row.name} (${row.version}, ${row.license}, ${row.bundling})`)
  }

  // Rule 4: notice-required callout must match the recorded notice licenses.
  const recordedNoticeLicenses = [...new Set(
    [...rows.values()]
      .filter(row => NOTICE_LICENSES.has(row.license))
      .map(row => row.license),
  )].sort()
  const calloutLicenses = noticeCalloutLicenses === null ? [] : [...noticeCalloutLicenses].sort()
  if (recordedNoticeLicenses.length === 0) {
    if (noticeCalloutLicenses !== null) {
      failures.push(`THIRD_PARTY_NOTICES.md has notice-required callout (${calloutLicenses.join(', ')}) but records no notice-required packages`)
    }
  } else if (
    noticeCalloutLicenses === null
    || recordedNoticeLicenses.length !== calloutLicenses.length
    || recordedNoticeLicenses.some((license, index) => license !== calloutLicenses[index])
  ) {
    failures.push(
      `THIRD_PARTY_NOTICES.md notice-required callout mismatch: expected [${recordedNoticeLicenses.join(', ')}], ` +
      `found [${calloutLicenses.join(', ')}]`,
    )
  }

  // Rule 5: bundled third-party and static-native verbatim appendix entries must match shipped texts.
  const expectedAppendixEntries = manifests.filter(
    entry => (entry.bundling === 'bundled' && !entry.firstParty) || entry.bundling === 'static-native',
  )
  const expectedAppendixNames = new Set(expectedAppendixEntries.map(entry => entry.name))
  for (const entry of expectedAppendixEntries) {
    const recorded = appendix.get(entry.name)
    const expectedHeading = `### ${entry.name} ${entry.version ?? ''} (${entry.license})`
    const expectedText = bundledLicenseText(entry).replace(/\r\n/g, '\n')
    if (recorded === undefined) {
      failures.push(`${entry.name}: missing bundled license appendix section in THIRD_PARTY_NOTICES.md`)
      continue
    }
    if (recorded.heading !== expectedHeading) {
      failures.push(`${entry.name}: bundled license appendix heading ${JSON.stringify(recorded.heading)} does not match ${JSON.stringify(expectedHeading)}`)
    }
    if (recorded.text !== expectedText) {
      failures.push(`${entry.name}: bundled license appendix text in THIRD_PARTY_NOTICES.md differs from shipped license text`)
    }
  }
  for (const name of appendix.keys()) {
    if (!expectedAppendixNames.has(name)) {
      failures.push(`stale or unexpected bundled license appendix entry in THIRD_PARTY_NOTICES.md: ${name}`)
    }
  }

  return failures
}

function parseCliArgs(argv) {
  /** @type {string | undefined} */
  let noticesTarget
  /** @type {string | undefined} */
  let checkNoticesTarget
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--notices') {
      if (noticesTarget !== undefined) {
        return { error: 'verify-licenses: --notices cannot be specified more than once' }
      }
      const next = argv[index + 1]
      if (next === undefined || next === '' || next.startsWith('-')) {
        return { error: 'verify-licenses: --notices requires a file path' }
      }
      noticesTarget = next
      index += 1
      continue
    }
    if (arg === '--check-notices') {
      if (checkNoticesTarget !== undefined) {
        return { error: 'verify-licenses: --check-notices cannot be specified more than once' }
      }
      const next = argv[index + 1]
      if (next === undefined || next === '' || next.startsWith('-')) {
        return { error: 'verify-licenses: --check-notices requires a file path' }
      }
      checkNoticesTarget = next
      index += 1
      continue
    }
    return { error: `verify-licenses: unknown argument ${JSON.stringify(arg)}` }
  }
  if (noticesTarget !== undefined && checkNoticesTarget !== undefined) {
    return { error: 'verify-licenses: --notices and --check-notices cannot be used together' }
  }
  return { noticesTarget, checkNoticesTarget }
}

function main() {
  const packageRoot = dirname(dirname(fileURLToPath(import.meta.url)))
  const parsedArgs = parseCliArgs(process.argv.slice(2))
  if (parsedArgs.error !== undefined) {
    process.stderr.write(`${parsedArgs.error}\n`)
    process.exit(1)
  }

  const graph = collectLicenseGraph(packageRoot)
  if (graph.failures.length > 0) {
    process.stderr.write(`verify-licenses: ${graph.failures.length} package(s) need attention\n`)
    for (const failure of graph.failures) process.stderr.write(`- ${failure}\n`)
    process.exit(1)
  }

  if (parsedArgs.noticesTarget !== undefined) {
    const content = renderNotices(graph.manifests, graph.noticeOnly)
    writeFileSync(resolve(packageRoot, parsedArgs.noticesTarget), content)
  } else {
    const targetPath = parsedArgs.checkNoticesTarget === undefined
      ? join(packageRoot, 'THIRD_PARTY_NOTICES.md')
      : resolve(packageRoot, parsedArgs.checkNoticesTarget)
    const noticesFailures = verifyNoticesFreshness({
      noticesPath: targetPath,
      manifests: graph.manifests,
      declaredOptionalNames: graph.declaredOptionalNames,
    })
    if (noticesFailures.length > 0) {
      process.stderr.write(`verify-licenses: ${noticesFailures.length} THIRD_PARTY_NOTICES.md issue(s):\n`)
      for (const failure of noticesFailures) process.stderr.write(`- ${failure}\n`)
      process.stderr.write(
        'verify-licenses: THIRD_PARTY_NOTICES.md is out of date; run `yarn workspace dsh-plugin-huaanwork verify:notices` and commit the updated file.\n',
      )
      process.exit(1)
    }
  }

  const noticesSuffix = parsedArgs.noticesTarget === undefined ? '; notices verified' : ''
  const summary = graph.noticeOnly.length === 0
    ? `verify-licenses: ${graph.total} packages (${graph.bundledCount} bundled) carry redistribution-safe licenses${noticesSuffix}`
    : `verify-licenses: ${graph.total} packages checked (${graph.bundledCount} bundled); ${graph.noticeOnly.length} use notice-required licenses (${[...new Set(graph.noticeOnly.map(entry => entry.license))].join(', ')})${noticesSuffix}`
  process.stdout.write(`${summary}\n`)
}

const invokedPath = process.argv[1]
if (invokedPath !== undefined && realManifestPath(fileURLToPath(import.meta.url)) === realManifestPath(resolve(invokedPath))) {
  main()
}
