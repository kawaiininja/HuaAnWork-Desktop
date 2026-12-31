import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'

import {
  BUNDLED_FIRST_PARTY_PACKAGES,
  BUNDLED_THIRD_PARTY_PACKAGES,
  collectLicenseGraph,
  parseNoticesDocument,
  renderNotices,
  verifyNoticesFreshness,
} from './verify-licenses.mjs'

const packageRoot = join(import.meta.dirname, '..')
const BUNDLED_OPTIONS = {
  bundledFirstPartyPackages: ['@huaanwork/policy'],
  bundledThirdPartyPackages: [{ name: 'tar', owner: '@huaanwork/policy' }],
}

function writeJson(filePath, data) {
  mkdirSync(dirname(filePath), { recursive: true })
  writeFileSync(filePath, `${JSON.stringify(data, null, 2)}\n`)
}

function writePkg(root, pkgName, manifest, extraFiles = {}) {
  const pkgDir = join(root, 'node_modules', ...pkgName.split('/'))
  writeJson(join(pkgDir, 'package.json'), { name: pkgName, ...manifest })
  for (const [relPath, content] of Object.entries(extraFiles)) {
    const full = join(pkgDir, relPath)
    mkdirSync(dirname(full), { recursive: true })
    writeFileSync(full, content)
  }
}

function removePkg(root, pkgName) {
  rmSync(join(root, 'node_modules', ...pkgName.split('/')), { recursive: true, force: true })
}

function buildCrossOsFixture({ installedPlatform = 'darwin' } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'huaanwork-verify-licenses-'))
  writeJson(join(root, 'package.json'), {
    name: 'fixture-desktop',
    version: '1.0.0',
    license: 'MIT',
    dependencies: {
      dshmarket: '1.73.7',
      sharp: '0.35.5',
      'pdfjs-dist': '5.0.0',
    },
  })

  writePkg(root, 'dshmarket', { version: '1.73.7', license: 'MIT' })
  writePkg(root, 'sharp', {
    version: '0.35.5',
    license: 'Apache-2.0',
    optionalDependencies: {
      '@img/sharp-darwin-arm64': '0.35.5',
      '@img/sharp-libvips-darwin-arm64': '1.3.4',
      '@img/sharp-linux-x64': '0.35.5',
      '@img/sharp-libvips-linux-x64': '1.3.4',
    },
  })
  writePkg(root, 'pdfjs-dist', {
    version: '5.0.0',
    license: 'Apache-2.0',
    optionalDependencies: {
      '@napi-rs/canvas': '0.1.0',
    },
  })
  // Excluded optional package may be present in node_modules but must never ship or appear in notices.
  writePkg(root, '@napi-rs/canvas', { version: '0.1.0', license: 'MIT' })

  if (installedPlatform === 'darwin') {
    writePkg(root, '@img/sharp-darwin-arm64', { version: '0.35.5', license: 'Apache-2.0' })
    writePkg(root, '@img/sharp-libvips-darwin-arm64', { version: '1.3.4', license: 'LGPL-3.0-or-later' })
  } else {
    writePkg(root, '@img/sharp-linux-x64', { version: '0.35.5', license: 'Apache-2.0' })
    writePkg(root, '@img/sharp-libvips-linux-x64', { version: '1.3.4', license: 'LGPL-3.0-or-later' })
  }

  // Bundled closure fixture.
  writePkg(root, '@huaanwork/policy', { version: '0.1.0', license: 'MIT' })
  const tarDir = join(root, 'node_modules', '@huaanwork', 'policy', 'node_modules', 'tar')
  writeJson(join(tarDir, 'package.json'), { name: 'tar', version: '7.5.22', license: 'BlueOak-1.0.0' })
  writeFileSync(join(tarDir, 'LICENSE'), 'Blue Oak Model License 1.0.0\n')

  return root
}

function generateFixtureNotices(root) {
  const graph = collectLicenseGraph(root, BUNDLED_OPTIONS)
  assert.deepEqual(graph.failures, [])
  const noticesPath = join(root, 'THIRD_PARTY_NOTICES.md')
  writeFileSync(noticesPath, renderNotices(graph.manifests, graph.noticeOnly))
  return { graph, noticesPath }
}

function checkFixture(root, noticesPath) {
  const graph = collectLicenseGraph(root, BUNDLED_OPTIONS)
  assert.deepEqual(graph.failures, [])
  return verifyNoticesFreshness({
    noticesPath,
    manifests: graph.manifests,
    declaredOptionalNames: graph.declaredOptionalNames,
  })
}

test('cross-OS CI simulation passes when notices match macOS and catches all invariant drifts', (t) => {
  const root = buildCrossOsFixture({ installedPlatform: 'darwin' })
  t.after(() => rmSync(root, { recursive: true, force: true }))

  const { noticesPath } = generateFixtureNotices(root)
  const originalNotices = readFileSync(noticesPath, 'utf8')
  assert.deepEqual(checkFixture(root, noticesPath), [])

  // Swap installed optional packages from darwin to linux (simulating ubuntu-latest CI).
  removePkg(root, '@img/sharp-darwin-arm64')
  removePkg(root, '@img/sharp-libvips-darwin-arm64')
  writePkg(root, '@img/sharp-linux-x64', { version: '0.35.5', license: 'Apache-2.0' })
  writePkg(root, '@img/sharp-libvips-linux-x64', { version: '1.3.4', license: 'LGPL-3.0-or-later' })

  // 1. Cross-OS Linux CI check passes against macOS-generated THIRD_PARTY_NOTICES.md.
  assert.deepEqual(checkFixture(root, noticesPath), [])

  // 2. Bumping a required package version fails.
  writePkg(root, 'dshmarket', { version: '1.85.2', license: 'MIT' })
  assert.match(checkFixture(root, noticesPath).join('\n'), /dshmarket.*1\.73\.7.*1\.85\.2/)
  writePkg(root, 'dshmarket', { version: '1.73.7', license: 'MIT' })

  // 3. Changing a required package license fails (PR #39 MIT -> Apache-2.0 regression).
  writePkg(root, 'dshmarket', { version: '1.73.7', license: 'Apache-2.0' })
  assert.match(checkFixture(root, noticesPath).join('\n'), /dshmarket.*MIT.*Apache-2\.0/)
  writePkg(root, 'dshmarket', { version: '1.73.7', license: 'MIT' })

  // 4. Adding a new required dependency without refreshing notices fails.
  const rootManifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  writeJson(join(root, 'package.json'), {
    ...rootManifest,
    dependencies: { ...rootManifest.dependencies, 'new-dep': '1.2.3' },
  })
  writePkg(root, 'new-dep', { version: '1.2.3', license: 'MIT' })
  assert.match(checkFixture(root, noticesPath).join('\n'), /new-dep: missing from THIRD_PARTY_NOTICES\.md/)
  writeJson(join(root, 'package.json'), rootManifest)
  removePkg(root, 'new-dep')

  // 5. Removing a required dependency leaves a zombie row in notices and fails.
  writeJson(join(root, 'package.json'), {
    ...rootManifest,
    dependencies: { sharp: '0.35.5', 'pdfjs-dist': '5.0.0' },
  })
  removePkg(root, 'dshmarket')
  assert.match(checkFixture(root, noticesPath).join('\n'), /stale or unexpected entry.*dshmarket/)
  writeJson(join(root, 'package.json'), rootManifest)
  writePkg(root, 'dshmarket', { version: '1.73.7', license: 'MIT' })

  // 6. Leaving an excluded @napi-rs/canvas row in notices fails.
  writeFileSync(
    noticesPath,
    originalNotices.replace(
      '| dshmarket | 1.73.7 | MIT | installed |',
      '| @napi-rs/canvas | 0.1.0 | MIT | installed |\n| dshmarket | 1.73.7 | MIT | installed |',
    ),
  )
  assert.match(checkFixture(root, noticesPath).join('\n'), /stale or unexpected entry.*@napi-rs\/canvas/)
  writeFileSync(noticesPath, originalNotices)

  // 7. Removing parent `sharp` leaves orphaned darwin optional rows in notices and fails.
  writeJson(join(root, 'package.json'), {
    ...rootManifest,
    dependencies: { dshmarket: '1.73.7', 'pdfjs-dist': '5.0.0' },
  })
  const orphanIssues = checkFixture(root, noticesPath).join('\n')
  assert.match(orphanIssues, /stale or unexpected entry.*@img\/sharp-darwin-arm64/)
  assert.match(orphanIssues, /stale or unexpected entry.*@img\/sharp-libvips-darwin-arm64/)
  writeJson(join(root, 'package.json'), rootManifest)

  // 8. Mutating a bundled package version or verbatim license appendix fails.
  writeFileSync(noticesPath, originalNotices.replace('| tar | 7.5.22 | BlueOak-1.0.0 | bundled |', '| tar | 7.5.21 | BlueOak-1.0.0 | bundled |'))
  assert.match(checkFixture(root, noticesPath).join('\n'), /tar.*7\.5\.21.*7\.5\.22/)
  writeFileSync(noticesPath, originalNotices.replace('Blue Oak Model License 1.0.0', 'Tampered License Text'))
  assert.match(checkFixture(root, noticesPath).join('\n'), /tar: bundled license appendix text.*differs/)
  writeFileSync(noticesPath, originalNotices)

  // 9. Missing or mismatched notice-required callout fails.
  writeFileSync(
    noticesPath,
    originalNotices.replace(
      '> Notice-required licenses in use: LGPL-3.0-or-later. Their license texts ship inside node_modules and licenses/; see the package LICENSE files and licenses/ for the full terms.\n',
      '',
    ),
  )
  assert.match(checkFixture(root, noticesPath).join('\n'), /notice-required callout mismatch/)
  writeFileSync(
    noticesPath,
    originalNotices.replace('Notice-required licenses in use: LGPL-3.0-or-later', 'Notice-required licenses in use: Apache-2.0 AND LGPL-3.0-or-later'),
  )
  assert.match(checkFixture(root, noticesPath).join('\n'), /notice-required callout mismatch/)
})

test('same-OS strictness catches missing or mutated host optional rows', (t) => {
  const root = buildCrossOsFixture({ installedPlatform: 'darwin' })
  t.after(() => rmSync(root, { recursive: true, force: true }))

  const { noticesPath } = generateFixtureNotices(root)
  const originalNotices = readFileSync(noticesPath, 'utf8')

  // Deleting one darwin optional row fails on macOS.
  writeFileSync(noticesPath, originalNotices.replace('| @img/sharp-darwin-arm64 | 0.35.5 | Apache-2.0 | installed |\n', ''))
  assert.match(checkFixture(root, noticesPath).join('\n'), /@img\/sharp-darwin-arm64: missing host optional package/)

  // Mutating one darwin optional row version fails on macOS.
  writeFileSync(noticesPath, originalNotices.replace('| @img/sharp-darwin-arm64 | 0.35.5 | Apache-2.0 | installed |', '| @img/sharp-darwin-arm64 | 0.35.4 | Apache-2.0 | installed |'))
  assert.match(checkFixture(root, noticesPath).join('\n'), /@img\/sharp-darwin-arm64.*0\.35\.4.*0\.35\.5/)

  // Hand-stripping all platform optional rows fails even with no overlap.
  writeFileSync(
    noticesPath,
    originalNotices
      .replace('| @img/sharp-darwin-arm64 | 0.35.5 | Apache-2.0 | installed |\n', '')
      .replace('| @img/sharp-libvips-darwin-arm64 | 1.3.4 | LGPL-3.0-or-later | installed |\n', '')
      .replace('> Notice-required licenses in use: LGPL-3.0-or-later. Their license texts ship inside node_modules and licenses/; see the package LICENSE files and licenses/ for the full terms.\n', ''),
  )
  assert.match(checkFixture(root, noticesPath).join('\n'), /missing platform optional packages for this host/)
})

test('tolerates CRLF line endings in THIRD_PARTY_NOTICES.md', (t) => {
  const root = buildCrossOsFixture({ installedPlatform: 'darwin' })
  t.after(() => rmSync(root, { recursive: true, force: true }))

  const { noticesPath } = generateFixtureNotices(root)
  const crlf = readFileSync(noticesPath, 'utf8').replace(/\n/g, '\r\n')
  writeFileSync(noticesPath, crlf)

  assert.deepEqual(checkFixture(root, noticesPath), [])
  const parsed = parseNoticesDocument(crlf)
  assert.deepEqual(parsed.failures, [])
})

test('CLI --notices repairs a stale file while default and --check-notices fail closed on drift', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'huaanwork-cli-notices-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))

  writeJson(join(root, 'package.json'), {
    name: 'cli-fixture',
    version: '1.0.0',
    license: 'MIT',
    dependencies: { dshmarket: '1.85.2' },
  })
  writePkg(root, 'dshmarket', { version: '1.85.2', license: 'MIT' })
  for (const name of BUNDLED_FIRST_PARTY_PACKAGES) {
    writePkg(root, name, { version: '0.1.0', license: 'MIT' })
  }
  for (const { name, owner } of BUNDLED_THIRD_PARTY_PACKAGES) {
    const ownerDir = join(root, 'node_modules', ...owner.split('/'), 'node_modules', ...name.split('/'))
    writeJson(join(ownerDir, 'package.json'), { name, version: '7.5.22', license: 'BlueOak-1.0.0' })
    writeFileSync(join(ownerDir, 'LICENSE'), 'Blue Oak Model License 1.0.0\n')
  }

  // Copy verify-licenses.mjs under a temp package root so main() uses that root.
  mkdirSync(join(root, 'scripts'), { recursive: true })
  const scriptCopy = join(root, 'scripts', 'verify-licenses.mjs')
  writeFileSync(scriptCopy, readFileSync(join(packageRoot, 'scripts', 'verify-licenses.mjs'), 'utf8'))

  // Seed a stale THIRD_PARTY_NOTICES.md and verify --notices repairs it without pre-failing.
  const committed = join(root, 'THIRD_PARTY_NOTICES.md')
  writeFileSync(committed, '# Third-Party Notices\n| Package | Version | License | Bundling |\n| --- | --- | --- | --- |\n| dshmarket | 1.73.7 | MIT | installed |\n')

  const staleCheck = spawnSync(process.execPath, [scriptCopy], { cwd: root, encoding: 'utf8' })
  assert.equal(staleCheck.status, 1)
  assert.match(staleCheck.stderr, /verify:notices/)

  const repair = spawnSync(process.execPath, [scriptCopy, '--notices', 'THIRD_PARTY_NOTICES.md'], { cwd: root, encoding: 'utf8' })
  assert.equal(repair.status, 0, repair.stderr)

  const afterRepair = spawnSync(process.execPath, [scriptCopy], { cwd: root, encoding: 'utf8' })
  assert.equal(afterRepair.status, 0, afterRepair.stderr)
  assert.match(afterRepair.stdout, /notices verified/)

  const badFlags = spawnSync(process.execPath, [scriptCopy, '--notices', 'a.md', '--check-notices', 'b.md'], { cwd: root, encoding: 'utf8' })
  assert.equal(badFlags.status, 1)
})

test('live repository verify-licenses passes and rejects PR #39 AA/dshmarket drift via --check-notices', (t) => {
  const livePass = spawnSync(process.execPath, ['scripts/verify-licenses.mjs'], {
    cwd: packageRoot,
    encoding: 'utf8',
  })
  assert.equal(livePass.status, 0, livePass.stderr)
  assert.match(livePass.stdout, /notices verified/)

  const scratch = mkdtempSync(join(tmpdir(), 'huaanwork-live-notices-drift-'))
  t.after(() => rmSync(scratch, { recursive: true, force: true }))
  const driftedPath = join(scratch, 'THIRD_PARTY_NOTICES.md')
  const current = readFileSync(join(packageRoot, 'THIRD_PARTY_NOTICES.md'), 'utf8')
  const drifted = current.replace(
    /\| @agents-anywhere\/dsh-bridge-next \| [^|]+ \| Apache-2\.0 \| installed \|/u,
    '| @agents-anywhere/dsh-bridge-next | 2.1.0-desktop.c46f5479651eb.r7f334f77 | MIT | installed |',
  )
  assert.notEqual(drifted, current, 'expected current THIRD_PARTY_NOTICES.md to contain AA bridge Apache-2.0 row')
  writeFileSync(driftedPath, drifted)

  const liveDrift = spawnSync(process.execPath, ['scripts/verify-licenses.mjs', '--check-notices', driftedPath], {
    cwd: packageRoot,
    encoding: 'utf8',
  })
  assert.equal(liveDrift.status, 1)
  assert.match(liveDrift.stderr, /@agents-anywhere\/dsh-bridge-next/)
  assert.match(liveDrift.stderr, /verify:notices/)
})

test('static native library compliance fails closed on missing artifacts, patch drift, or notices tampering', (t) => {
  const outer = mkdtempSync(join(tmpdir(), 'huaanwork-static-native-'))
  t.after(() => rmSync(outer, { recursive: true, force: true }))
  const root = join(outer, 'desktop')
  const patchDir = join(outer, 'patches')
  mkdirSync(patchDir, { recursive: true })
  const patchBody = 'diff --git a/binding.gyp b/binding.gyp\n'
  writeFileSync(join(patchDir, 'uiohook-napi@1.5.5.patch'), patchBody)

  writeJson(join(root, 'package.json'), {
    name: 'static-fixture',
    version: '1.0.0',
    license: 'MIT',
    dependencies: { 'uiohook-napi': '1.5.5' },
  })
  writePkg(root, 'uiohook-napi', { version: '1.5.5', license: 'MIT' }, {
    LICENSE: 'MIT\n',
    'binding.gyp': '{}\n',
  })
  writePkg(root, '@huaanwork/policy', { version: '0.1.0', license: 'MIT' })
  const tarDir = join(root, 'node_modules', '@huaanwork', 'policy', 'node_modules', 'tar')
  writeJson(join(tarDir, 'package.json'), { name: 'tar', version: '7.5.22', license: 'BlueOak-1.0.0' })
  writeFileSync(join(tarDir, 'LICENSE'), 'Blue Oak Model License 1.0.0\n')

  const licensesDir = join(root, 'licenses')
  mkdirSync(licensesDir, { recursive: true })
  const noticeBody = '# libUIOHook\nLGPL-3.0-or-later\n2026-12-29\nlicenses/LGPL-3.0.txt\nlicenses/GPL-3.0.txt\nlicenses/uiohook-napi-binding.gyp\n'
  writeFileSync(join(licensesDir, 'libuiohook-NOTICE.md'), noticeBody)
  writeFileSync(join(licensesDir, 'LGPL-3.0.txt'), 'GNU LESSER GENERAL PUBLIC LICENSE\nVersion 3, 29 June 2007\n')
  writeFileSync(join(licensesDir, 'GPL-3.0.txt'), 'GNU GENERAL PUBLIC LICENSE\nVersion 3, 29 June 2007\n')
  writeFileSync(join(licensesDir, 'uiohook-napi@1.5.5.patch'), patchBody)
  writeFileSync(join(licensesDir, 'uiohook-napi-binding.gyp'), '{}\n')

  const graph = collectLicenseGraph(root, BUNDLED_OPTIONS)
  assert.deepEqual(graph.failures, [])
  const noticesPath = join(root, 'THIRD_PARTY_NOTICES.md')
  const rendered = renderNotices(graph.manifests, graph.noticeOnly)
  writeFileSync(noticesPath, rendered)
  assert.match(rendered, /\| libuiohook \| vendored-in-uiohook-napi-1\.5\.5\+huaanwork\.20261229 \| LGPL-3\.0-or-later \| static-native \|/)
  assert.match(rendered, /### libuiohook vendored-in-uiohook-napi-1\.5\.5\+huaanwork\.20261229 \(LGPL-3\.0-or-later\)/)
  assert.deepEqual(verifyNoticesFreshness({
    noticesPath,
    manifests: graph.manifests,
    declaredOptionalNames: graph.declaredOptionalNames,
  }), [])

  // Tampering the notices row or appendix text fails freshness check.
  writeFileSync(noticesPath, rendered.replace('static-native |', 'installed |'))
  assert.match(verifyNoticesFreshness({
    noticesPath,
    manifests: graph.manifests,
    declaredOptionalNames: graph.declaredOptionalNames,
  }).join('\n'), /libuiohook/)
  writeFileSync(noticesPath, rendered.replace('2026-12-29', '2026-12-01'))
  assert.match(verifyNoticesFreshness({
    noticesPath,
    manifests: graph.manifests,
    declaredOptionalNames: graph.declaredOptionalNames,
  }).join('\n'), /libuiohook: bundled license appendix text.*differs/)
  writeFileSync(noticesPath, rendered)

  // Missing LGPL text, GPL text, binding.gyp, or drifted patch each fail closed.
  rmSync(join(licensesDir, 'LGPL-3.0.txt'))
  assert.match(collectLicenseGraph(root, BUNDLED_OPTIONS).failures.join('\n'), /missing required compliance file licenses\/LGPL-3\.0\.txt/)
  writeFileSync(join(licensesDir, 'LGPL-3.0.txt'), 'GNU LESSER GENERAL PUBLIC LICENSE\nVersion 3, 29 June 2007\n')

  rmSync(join(licensesDir, 'GPL-3.0.txt'))
  assert.match(collectLicenseGraph(root, BUNDLED_OPTIONS).failures.join('\n'), /missing required compliance file licenses\/GPL-3\.0\.txt/)
  writeFileSync(join(licensesDir, 'GPL-3.0.txt'), 'GNU GENERAL PUBLIC LICENSE\nVersion 3, 29 June 2007\n')

  rmSync(join(root, 'node_modules', 'uiohook-napi', 'binding.gyp'))
  assert.match(collectLicenseGraph(root, BUNDLED_OPTIONS).failures.join('\n'), /missing required host package file uiohook-napi\/binding\.gyp/)
  writeFileSync(join(root, 'node_modules', 'uiohook-napi', 'binding.gyp'), '{}\n')

  writeFileSync(join(licensesDir, 'uiohook-napi@1.5.5.patch'), 'drifted patch\n')
  assert.match(collectLicenseGraph(root, BUNDLED_OPTIONS).failures.join('\n'), /differs from repository patch/)
  writeFileSync(join(licensesDir, 'uiohook-napi@1.5.5.patch'), patchBody)

  writeFileSync(join(licensesDir, 'uiohook-napi-binding.gyp'), '{"drifted": true}\n')
  assert.match(collectLicenseGraph(root, BUNDLED_OPTIONS).failures.join('\n'), /differs from uiohook-napi\/binding\.gyp/)
  writeFileSync(join(licensesDir, 'uiohook-napi-binding.gyp'), '{}\n')
})
