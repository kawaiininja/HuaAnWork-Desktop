#!/usr/bin/env node
/**
 * Real-app Advanced Electron CDP acceptance for the Settings UI optimization.
 *
 * Drives the built HuaAnWork Electron renderer against an isolated
 * `DSH_HOME` + `--user-data-dir` + workspace under `os.tmpdir()` with dummy
 * local model endpoints only. Never reads production settings, never sets
 * `HUAANWORK_ACCEPTANCE_HOOKS=1`, never makes external network requests, and
 * never saves market sources or triggers app restart.
 *
 * Outputs `facts.json` and 5 PNG screenshots into `--out <dir>` ONLY.
 * Leaves visual judgement to manual review (`PENDING_MANUAL_REVIEW`).
 *
 * Exit: 0 PASS / 1 FAIL / 2 usage / 3 BLOCKED (missing precondition).
 *
 * Usage:
 *   node dsh-plugin-huaanwork/scripts/huaanwork-accept-settings-ui.mjs \
 *     [--out <dir>] [--timeout <ms>]
 */
import { execFileSync, spawn } from 'node:child_process'
import { createHash, randomBytes, scrypt } from 'node:crypto'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import { createServer } from 'node:net'
import { arch as osArch, platform as osPlatform, release as osRelease, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { promisify } from 'node:util'

import { initProfile } from '@deepseek-ai/dsh-app-boot'
import { isSeq, parseDocument } from 'yaml'

const scryptAsync = promisify(scrypt)
const PACKAGE_ROOT = fileURLToPath(new URL('../', import.meta.url))
const MAIN_PATH = join(PACKAGE_ROOT, 'lib', 'main.js')
const CLIENT_BUNDLE_PATH = join(PACKAGE_ROOT, 'lib', 'client.js')
const AUTH_USERNAME = 'acceptance'
const AUTH_PASSWORD = randomBytes(16).toString('base64url')
const SAFE_MARGIN = 12
const SHELL_TOP_EXPECTED = 32
const DRAG_HANDLE_TITLE = '拖动以移动设置窗口'
// Pre-existing out-of-scope observation: `.model-card-head > div` lacks `min-width: 0`
// (`styles.css:2504-2524`), so an ultra-long single-line model URL overflows the card.
// Spec §2.2 / §5.1 / §8.2.4 forbid editing model-card CSS here; seed realistic local models.

const CHECK_IDS = [
  'precondition-and-divider-isolation',
  'column-drag-interrupted-by-settings',
  'titlebar-mouse-drag-and-cleanup',
  'real-touch-drag-and-cancel',
  'resize-panel-growth-and-480px-first-frame',
  'scrollbar-geometry-and-tab-switch',
  'right-edge-input-focus-ring',
  'dragged-panel-and-market-confirm-dialog',
]

class BlockedError extends Error {
  constructor(message, detail = {}) {
    super(message)
    this.name = 'BlockedError'
    this.detail = detail
  }
}

class AssertionFailure extends Error {
  constructor(message, detail = {}) {
    super(message)
    this.name = 'AssertionFailure'
    this.detail = detail
  }
}

function assert(condition, message, detail) {
  if (!condition) throw new AssertionFailure(message, detail)
}

function parseArguments(argv) {
  const parsed = { outDir: undefined, timeout: 120_000 }
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index]
    const value = argv[index + 1]
    if (token === '--out') {
      if (value === undefined || value.startsWith('--')) {
        console.error('--out requires a directory path')
        process.exit(2)
      }
      parsed.outDir = resolve(value)
      index += 1
    } else if (token === '--timeout') {
      if (value === undefined || value.startsWith('--')) {
        console.error('--timeout requires a millisecond integer')
        process.exit(2)
      }
      parsed.timeout = Number(value)
      index += 1
    } else {
      console.error(`unknown argument: ${token}`)
      console.error('usage: node dsh-plugin-huaanwork/scripts/huaanwork-accept-settings-ui.mjs [--out <dir>] [--timeout <ms>]')
      process.exit(2)
    }
  }
  if (!Number.isSafeInteger(parsed.timeout) || parsed.timeout < 15_000) {
    console.error('--timeout must be an integer of at least 15000ms')
    process.exit(2)
  }
  if (parsed.outDir === undefined) {
    parsed.outDir = mkdtempSync(join(tmpdir(), 'huaanwork-settings-ui-acceptance-'))
  }
  return parsed
}

function delay(ms) {
  return new Promise((resolveDelay) => { setTimeout(resolveDelay, ms) })
}

function readJson(filePath) {
  try {
    return JSON.parse(readFileSync(filePath, 'utf8'))
  } catch {
    return undefined
  }
}

function clip(text, max = 600) {
  const value = typeof text === 'string' ? text : String(text ?? '')
  return value.length <= max ? value : `${value.slice(0, max)}…`
}

function appVersions() {
  const desktop = readJson(join(PACKAGE_ROOT, 'package.json'))?.version
  const require = createRequire(import.meta.url)
  const dshManifest = require.resolve('@deepseek-ai/dsh/package.json')
  const dsh = readJson(dshManifest)?.version
  if (typeof desktop !== 'string' || desktop === '') throw new Error('desktop package version is missing')
  if (typeof dsh !== 'string' || dsh === '') throw new Error('dsh package version is missing')
  return { desktop, dsh }
}

function newestSourceMtime() {
  let newest = 0
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const entryPath = join(dir, entry.name)
      if (entry.isDirectory()) walk(entryPath)
      else if (/\.(?:[cm]?[jt]sx?|css)$/u.test(entry.name)) {
        newest = Math.max(newest, statSync(entryPath).mtimeMs)
      }
    }
  }
  walk(join(PACKAGE_ROOT, 'src'))
  return newest
}

function requireFreshBuild() {
  if (!existsSync(MAIN_PATH)) {
    throw new BlockedError(`built main process is missing: ${MAIN_PATH}; run corepack yarn workspace dsh-plugin-huaanwork build`)
  }
  if (!existsSync(CLIENT_BUNDLE_PATH)) {
    throw new BlockedError(`built client bundle is missing: ${CLIENT_BUNDLE_PATH}; run corepack yarn workspace dsh-plugin-huaanwork build`)
  }
  const libMtime = statSync(MAIN_PATH).mtimeMs
  const clientMtime = statSync(CLIENT_BUNDLE_PATH).mtimeMs
  const sourceMtime = newestSourceMtime()
  if (libMtime < sourceMtime) {
    throw new BlockedError(
      `built lib/main.js is older than src (lib ${new Date(libMtime).toISOString()} < src ${new Date(sourceMtime).toISOString()}); rebuild dsh-plugin-huaanwork`,
    )
  }
  if (clientMtime < sourceMtime) {
    throw new BlockedError(
      `built lib/client.js is older than src (client ${new Date(clientMtime).toISOString()} < src ${new Date(sourceMtime).toISOString()}); rebuild dsh-plugin-huaanwork`,
    )
  }
  return {
    libMainMtime: new Date(libMtime).toISOString(),
    libClientMtime: new Date(clientMtime).toISOString(),
    newestSourceMtime: new Date(sourceMtime).toISOString(),
  }
}

function requireElectronNative() {
  const require = createRequire(import.meta.url)
  let fsExtRoot
  try {
    fsExtRoot = dirname(require.resolve('fs-ext/package.json'))
  } catch (cause) {
    throw new BlockedError(`fs-ext is not installed: ${cause instanceof Error ? cause.message : String(cause)}`, {
      remediation: 'corepack yarn install --immutable',
    })
  }
  const dir = join(fsExtRoot, 'prebuilds', `${osPlatform()}-${osArch()}`)
  const files = existsSync(dir) ? readdirSync(dir).filter((name) => /^electron\.abi\d+\.node$/u.test(name)).sort() : []
  if (files.length === 0) {
    throw new BlockedError(`Electron-ABI fs-ext binding is missing under ${dir}`, {
      remediation: 'corepack yarn workspace dsh-plugin-huaanwork prepare:electron-native',
    })
  }
  return { path: join(dir, files[0]), files }
}

function buildDummyModels(localModelUrl) {
  return [
    {
      id: 'dummy-model-1',
      name: 'Local Model 1',
      base_url: localModelUrl,
      model: 'deepseek-chat',
      api_key: '',
    },
    ...Array.from({ length: 8 }, (_, idx) => ({
      id: `dummy-model-${idx + 2}`,
      name: `Local Dummy Model ${idx + 2}`,
      base_url: localModelUrl,
      model: `local-dummy-model-${idx + 2}`,
      api_key: '',
    })),
  ]
}

function setupWizardStatePath(userDataDirPath, profileDir) {
  const profileHash = createHash('sha256').update(resolve(profileDir)).digest('hex')
  return join(userDataDirPath, 'profile-setup', profileHash, 'state.json')
}

async function writeAuthState(profileDir) {
  const salt = randomBytes(16)
  const hash = await scryptAsync(AUTH_PASSWORD, salt, 32, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 })
  const accountPath = join(profileDir, 'account.json')
  const sessionPath = join(profileDir, 'auth-session.json')
  writeFileSync(accountPath, `${JSON.stringify({
    username: AUTH_USERNAME,
    salt: salt.toString('base64'),
    hash: hash.toString('base64'),
    kdf: 'scrypt',
    N: 16384,
    r: 8,
    p: 1,
  }, null, 2)}\n`, { mode: 0o600 })
  writeFileSync(sessionPath, `${JSON.stringify({ username: AUTH_USERNAME }, null, 2)}\n`, { mode: 0o600 })
  if (process.platform !== 'win32') {
    chmodSync(accountPath, 0o600)
    chmodSync(sessionPath, 0o600)
  }
}

function writeDesktopShellPatch(profileDir) {
  const patchPath = join(profileDir, 'cordis.patch.yml')
  const entry = {
    id: 'desktop-shell',
    name: 'dsh-plugin-huaanwork',
    config: {
      mode: 'advanced',
      minWidth: 640,
      minHeight: 480,
    },
  }
  const existing = existsSync(patchPath) ? readFileSync(patchPath, 'utf8') : '[]\n'
  const doc = parseDocument(existing)
  if (doc.errors.length > 0) {
    throw new Error(`failed to parse ${patchPath}: ${doc.errors.map((err) => err.message).join('; ')}`)
  }
  if (doc.contents === null) {
    doc.contents = doc.createNode([entry])
  } else {
    if (!isSeq(doc.contents)) {
      throw new Error(`expected top-level YAML sequence in ${patchPath}`)
    }
    const existingIndex = doc.contents.items.findIndex(
      (item) => item !== null && typeof item === 'object' && typeof item.get === 'function' && item.get('id') === 'desktop-shell',
    )
    if (existingIndex >= 0) {
      doc.setIn([existingIndex], doc.createNode(entry))
    } else {
      doc.add(doc.createNode(entry))
    }
  }
  writeFileSync(patchPath, doc.toString(), 'utf8')
  return patchPath
}

async function prepareIsolatedProfile({ homeDir, userDataDir, workspaceDir, localModelUrl }) {
  const versions = appVersions()
  const profileDir = join(homeDir, 'profiles', 'desktop')
  const parentDir = dirname(homeDir)
  mkdirSync(parentDir, { recursive: true })
  initProfile(profileDir, ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app'])
  writeDesktopShellPatch(profileDir)

  mkdirSync(workspaceDir, { recursive: true })
  writeFileSync(join(workspaceDir, 'README.md'), '# settings ui acceptance workspace\n', 'utf8')

  const models = buildDummyModels(localModelUrl)
  const flat = {
    base_url: localModelUrl,
    model: models[0].model,
    api_key: '',
    models,
    active_model_id: models[0].id,
    allow_network: false,
  }
  writeFileSync(join(parentDir, 'settings.json'), `${JSON.stringify(flat, null, 2)}\n`, 'utf8')
  writeFileSync(join(profileDir, 'huaanwork-settings.json'), `${JSON.stringify({
    theme: 'light',
    ...flat,
    guard_mode: 'smart',
    keep_awake: false,
  }, null, 2)}\n`, 'utf8')
  writeFileSync(join(profileDir, 'huaanwork-workspace.json'), `${JSON.stringify({
    pendingRoot: workspaceDir,
    writtenAt: new Date().toISOString(),
  })}\n`, 'utf8')

  await writeAuthState(profileDir)

  const statePath = setupWizardStatePath(userDataDir, profileDir)
  mkdirSync(dirname(statePath), { recursive: true, mode: 0o700 })
  if (process.platform !== 'win32') chmodSync(dirname(statePath), 0o700)
  writeFileSync(statePath, `${JSON.stringify({
    version: 2,
    profileHash: createHash('sha256').update(resolve(profileDir)).digest('hex'),
    outcome: 'skipped',
    desktopVersion: versions.desktop,
    dshVersion: versions.dsh,
    setupRevision: 1,
    recordedAt: new Date().toISOString(),
  }, null, 2)}\n`, { mode: 0o600 })
  if (process.platform !== 'win32') chmodSync(statePath, 0o600)

  return { profileDir, versions, modelCount: models.length }
}

function freePort() {
  return new Promise((resolvePort, rejectPort) => {
    const server = createServer()
    server.once('error', rejectPort)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      server.close(() => {
        if (address === null || typeof address === 'string') {
          rejectPort(new Error('free port probe did not bind a TCP port'))
        } else {
          resolvePort(address.port)
        }
      })
    })
  })
}

async function listPageTargets(cdpPort, remainingMs = 5_000) {
  try {
    const response = await fetch(`http://127.0.0.1:${cdpPort}/json/list`, {
      signal: AbortSignal.timeout(Math.min(5_000, Math.max(500, remainingMs))),
    })
    if (!response.ok) return []
    const targets = await response.json()
    return targets.filter((target) => target.type === 'page' && typeof target.webSocketDebuggerUrl === 'string')
  } catch {
    return []
  }
}

async function connectCdp(wsUrl, timeoutMs, { enableDomains = true } = {}) {
  const socket = new WebSocket(wsUrl)
  await new Promise((resolveOpen, rejectOpen) => {
    const onOpen = () => {
      clearTimeout(timer)
      socket.removeEventListener('error', onError)
      resolveOpen()
    }
    const onError = () => {
      clearTimeout(timer)
      socket.removeEventListener('open', onOpen)
      try { socket.close() } catch { /* already closed */ }
      rejectOpen(new Error('CDP WebSocket failed'))
    }
    const timer = setTimeout(() => {
      socket.removeEventListener('open', onOpen)
      socket.removeEventListener('error', onError)
      try { socket.close() } catch { /* already closed */ }
      rejectOpen(new Error(`CDP WebSocket did not open in ${timeoutMs}ms`))
    }, timeoutMs)
    socket.addEventListener('open', onOpen, { once: true })
    socket.addEventListener('error', onError, { once: true })
  })
  let sequence = 0
  const pending = new Map()
  const rejectPending = (cause) => {
    for (const entry of pending.values()) {
      clearTimeout(entry.timer)
      entry.reject(cause)
    }
    pending.clear()
  }
  const close = () => {
    rejectPending(new Error('CDP client closed'))
    try { socket.close() } catch { /* already closed */ }
  }
  socket.addEventListener('close', () => { rejectPending(new Error('CDP target closed')) })
  socket.addEventListener('error', () => { rejectPending(new Error('CDP WebSocket failed')) })
  socket.addEventListener('message', (event) => {
    let message
    try {
      message = JSON.parse(String(event.data))
    } catch (parseError) {
      rejectPending(new Error(`invalid CDP JSON message: ${parseError instanceof Error ? parseError.message : String(parseError)}`))
      return
    }
    if (!message.id) return
    const entry = pending.get(message.id)
    if (!entry) return
    pending.delete(message.id)
    clearTimeout(entry.timer)
    if (message.error) entry.reject(new Error(JSON.stringify(message.error)))
    else entry.resolve(message.result)
  })
  const call = (method, params = {}) => new Promise((resolveCall, rejectCall) => {
    if (socket.readyState !== WebSocket.OPEN) {
      rejectCall(new Error(`CDP socket is not open when calling ${method}`))
      return
    }
    const id = ++sequence
    const timer = setTimeout(() => {
      pending.delete(id)
      rejectCall(new Error(`${method} timed out after ${timeoutMs}ms`))
    }, timeoutMs)
    pending.set(id, { resolve: resolveCall, reject: rejectCall, timer })
    try {
      socket.send(JSON.stringify({ id, method, params }))
    } catch (sendError) {
      pending.delete(id)
      clearTimeout(timer)
      rejectCall(sendError instanceof Error ? sendError : new Error(String(sendError)))
    }
  })
  const evaluate = async (expression) => {
    const response = await call('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
      userGesture: true,
    })
    if (response.exceptionDetails) {
      throw new Error(response.exceptionDetails.exception?.description ?? response.exceptionDetails.text ?? 'evaluation failed')
    }
    return response.result?.value
  }
  if (enableDomains) {
    try {
      await call('Runtime.enable')
      await call('Page.enable')
    } catch (enableError) {
      close()
      throw enableError
    }
  }
  return { call, evaluate, close }
}

async function waitFor(label, probe, timeoutMs = 30_000, intervalMs = 150) {
  const deadline = Date.now() + timeoutMs
  let last
  while (Date.now() < deadline) {
    try {
      last = await probe()
      if (last?.ok === true) return last.value
    } catch (cause) {
      last = { error: cause instanceof Error ? cause.message : String(cause) }
    }
    await delay(intervalMs)
  }
  throw new Error(`${label} timed out after ${timeoutMs}ms; last=${clip(JSON.stringify(last), 800)}`)
}

async function waitRafs(client, count = 2) {
  await client.evaluate(`new Promise((resolve) => {
    let remaining = ${Math.max(1, count)};
    const step = () => {
      remaining -= 1;
      if (remaining <= 0) resolve(true);
      else requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  })`)
}

function clampExpectedAxis(boundsStart, boundsEnd, panelStart, panelEnd, safeMargin = SAFE_MARGIN) {
  const free = (boundsEnd - boundsStart) - (panelEnd - panelStart)
  if (free < 0) return { free, margin: 0, overflow: true }
  const margin = Math.min(safeMargin, Math.max(0, free / 2))
  return { free, margin, overflow: false }
}

function assertPanelWithinShellFormula(panelRect, shellRect, label, tolerance = 1) {
  const xAxis = clampExpectedAxis(shellRect.left, shellRect.right, panelRect.left, panelRect.right)
  const yAxis = clampExpectedAxis(shellRect.top, shellRect.bottom, panelRect.top, panelRect.bottom)
  const leftGap = panelRect.left - shellRect.left
  const rightGap = shellRect.right - panelRect.right
  const topGap = panelRect.top - shellRect.top
  const bottomGap = shellRect.bottom - panelRect.bottom

  if (!xAxis.overflow) {
    assert(leftGap >= xAxis.margin - tolerance, `${label}: leftGap ${leftGap.toFixed(2)} < expected margin ${xAxis.margin.toFixed(2)}`, { panelRect, shellRect, leftGap, rightGap, topGap, bottomGap, xAxis, yAxis })
    assert(rightGap >= xAxis.margin - tolerance, `${label}: rightGap ${rightGap.toFixed(2)} < expected margin ${xAxis.margin.toFixed(2)}`, { panelRect, shellRect, leftGap, rightGap, topGap, bottomGap, xAxis, yAxis })
  } else {
    assert(Math.abs(rightGap) <= tolerance, `${label}: overflowing X axis must pin right edge (rightGap=${rightGap.toFixed(2)})`, { panelRect, shellRect, rightGap, xAxis })
  }

  if (!yAxis.overflow) {
    assert(topGap >= yAxis.margin - tolerance, `${label}: topGap ${topGap.toFixed(2)} < expected margin ${yAxis.margin.toFixed(2)}`, { panelRect, shellRect, leftGap, rightGap, topGap, bottomGap, xAxis, yAxis })
    assert(bottomGap >= yAxis.margin - tolerance, `${label}: bottomGap ${bottomGap.toFixed(2)} < expected margin ${yAxis.margin.toFixed(2)}`, { panelRect, shellRect, leftGap, rightGap, topGap, bottomGap, xAxis, yAxis })
  } else {
    assert(Math.abs(topGap) <= tolerance, `${label}: overflowing Y axis must pin top edge (topGap=${topGap.toFixed(2)})`, { panelRect, shellRect, topGap, yAxis })
  }

  assert(panelRect.top >= shellRect.top - tolerance, `${label}: panel.top ${panelRect.top.toFixed(2)} entered drag region above shell.top ${shellRect.top.toFixed(2)}`, { panelRect, shellRect })
  return {
    leftGap,
    rightGap,
    topGap,
    bottomGap,
    freeX: xAxis.free,
    freeY: yAxis.free,
    marginX: xAxis.margin,
    marginY: yAxis.margin,
    overflowX: xAxis.overflow,
    overflowY: yAxis.overflow,
  }
}

async function sendShortcutSettings(client) {
  const isDarwin = process.platform === 'darwin'
  const modifiers = isDarwin ? 4 : 2
  await client.call('Input.dispatchKeyEvent', {
    type: 'keyDown',
    modifiers,
    key: ',',
    code: 'Comma',
    text: ',',
    unmodifiedText: ',',
    windowsVirtualKeyCode: 188,
    nativeVirtualKeyCode: 188,
  })
  await client.call('Input.dispatchKeyEvent', {
    type: 'keyUp',
    modifiers,
    key: ',',
    code: 'Comma',
    windowsVirtualKeyCode: 188,
    nativeVirtualKeyCode: 188,
  })
}

async function sendEscape(client) {
  await client.call('Input.dispatchKeyEvent', {
    type: 'keyDown',
    key: 'Escape',
    code: 'Escape',
    windowsVirtualKeyCode: 27,
    nativeVirtualKeyCode: 27,
  })
  await client.call('Input.dispatchKeyEvent', {
    type: 'keyUp',
    key: 'Escape',
    code: 'Escape',
    windowsVirtualKeyCode: 27,
    nativeVirtualKeyCode: 27,
  })
}

async function dispatchMouseDrag(client, startX, startY, dx, dy, { steps = 8, release = true, onMidDrag } = {}) {
  await client.call('Input.dispatchMouseEvent', {
    type: 'mouseMoved',
    x: startX,
    y: startY,
    button: 'none',
    buttons: 0,
  })
  await client.call('Input.dispatchMouseEvent', {
    type: 'mousePressed',
    x: startX,
    y: startY,
    button: 'left',
    buttons: 1,
    clickCount: 1,
  })
  let lastX = startX
  let lastY = startY
  for (let step = 1; step <= steps; step += 1) {
    lastX = startX + (dx * step) / steps
    lastY = startY + (dy * step) / steps
    await client.call('Input.dispatchMouseEvent', {
      type: 'mouseMoved',
      x: lastX,
      y: lastY,
      button: 'left',
      buttons: 1,
    })
  }
  await waitRafs(client, 2)
  const midResult = onMidDrag ? await onMidDrag({ x: lastX, y: lastY }) : undefined
  if (release) {
    await client.call('Input.dispatchMouseEvent', {
      type: 'mouseReleased',
      x: lastX,
      y: lastY,
      button: 'left',
      buttons: 0,
      clickCount: 1,
    })
    await waitRafs(client, 2)
  }
  return { endX: lastX, endY: lastY, midResult }
}

async function dispatchTouchDrag(client, startX, startY, dx, dy, { steps = 8, endType = 'touchEnd', stepDelayMs = 0, onMidDrag } = {}) {
  const mkPoint = (x, y) => [{ x, y, radiusX: 2, radiusY: 2, force: 1, id: 1 }]
  await client.call('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: mkPoint(startX, startY),
  })
  let lastX = startX
  let lastY = startY
  for (let step = 1; step <= steps; step += 1) {
    lastX = startX + (dx * step) / steps
    lastY = startY + (dy * step) / steps
    await client.call('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: mkPoint(lastX, lastY),
    })
    if (stepDelayMs > 0) await delay(stepDelayMs)
  }
  await waitRafs(client, 2)
  const midResult = onMidDrag ? await onMidDrag({ x: lastX, y: lastY }) : undefined
  if (endType === 'touchEnd' || endType === 'touchCancel') {
    await client.call('Input.dispatchTouchEvent', {
      type: endType,
      touchPoints: [],
    })
    await waitRafs(client, 2)
  }
  return { endX: lastX, endY: lastY, midResult }
}

async function probeBrowserWindowBounds(cdpPort, targetId, resizeState) {
  if (resizeState.probed) return resizeState
  resizeState.probed = true
  let browserCdp
  try {
    const response = await fetch(`http://127.0.0.1:${cdpPort}/json/version`, {
      signal: AbortSignal.timeout(5_000),
    })
    if (!response.ok) throw new Error(`/json/version returned ${response.status}`)
    const info = await response.json()
    if (typeof info?.webSocketDebuggerUrl !== 'string') {
      throw new Error('/json/version missing webSocketDebuggerUrl')
    }
    browserCdp = await connectCdp(info.webSocketDebuggerUrl, 5_000, { enableDomains: false })
    const { windowId } = await browserCdp.call('Browser.getWindowForTarget', { targetId })
    const { bounds } = await browserCdp.call('Browser.getWindowBounds', { windowId })
    await browserCdp.call('Browser.setWindowBounds', {
      windowId,
      bounds: { width: bounds.width, height: bounds.height, windowState: 'normal' },
    })
    resizeState.mode = 'Browser.setWindowBounds'
    resizeState.browserCdp = browserCdp
    resizeState.windowId = windowId
    resizeState.adaptationNote = 'none (native CDP Browser.setWindowBounds available)'
    return resizeState
  } catch (error) {
    browserCdp?.close()
    const message = error instanceof Error ? error.message : String(error)
    const isUnsupported = message.includes('-32601')
    resizeState.mode = 'window.resizeTo'
    resizeState.adaptationNote = isUnsupported
      ? `window.resizeTo fallback because CDP returned -32601 for Browser.getWindowForTarget / Browser.setWindowBounds (${message})`
      : `window.resizeTo fallback because Browser.setWindowBounds probe failed (${message})`
    return resizeState
  }
}

async function setInnerViewportSize(client, cdpPort, resizeState, targetW, targetH, { tolerance = 1, maxIterations = 6 } = {}) {
  await probeBrowserWindowBounds(cdpPort, client.targetId, resizeState)
  const history = []
  for (let attempt = 0; attempt < maxIterations; attempt += 1) {
    const metrics = await client.evaluate(`({
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
      outerWidth: window.outerWidth,
      outerHeight: window.outerHeight,
    })`)
    history.push({ attempt, metrics })
    if (
      Math.abs(metrics.innerWidth - targetW) <= tolerance &&
      Math.abs(metrics.innerHeight - targetH) <= tolerance
    ) {
      return { ok: true, method: resizeState.mode, metrics, history }
    }
    const frameW = Math.max(0, metrics.outerWidth - metrics.innerWidth)
    const frameH = Math.max(0, metrics.outerHeight - metrics.innerHeight)
    const nextWidth = Math.round(targetW + frameW)
    const nextHeight = Math.round(targetH + frameH)
    if (resizeState.mode === 'Browser.setWindowBounds' && resizeState.browserCdp) {
      await resizeState.browserCdp.call('Browser.setWindowBounds', {
        windowId: resizeState.windowId,
        bounds: { width: nextWidth, height: nextHeight, windowState: 'normal' },
      })
    } else {
      await client.evaluate(`window.resizeTo(${nextWidth}, ${nextHeight})`)
    }
    await delay(180)
    await waitRafs(client, 3)
  }
  const finalMetrics = await client.evaluate(`({
    innerWidth: window.innerWidth,
    innerHeight: window.innerHeight,
    outerWidth: window.outerWidth,
    outerHeight: window.outerHeight,
  })`)
  const ok =
    Math.abs(finalMetrics.innerWidth - targetW) <= tolerance &&
    Math.abs(finalMetrics.innerHeight - targetH) <= tolerance
  return { ok, method: resizeState.mode, metrics: finalMetrics, history }
}

async function getSettingsGeometry(client) {
  return client.evaluate(`(() => {
    const shell = document.querySelector('.app-shell')
    const overlay = document.querySelector('.settings-main-overlay')
    const panel = document.querySelector('.settings-main-panel')
    const handle = document.querySelector('.settings-drag-handle')
    const pane = document.querySelector('.settings-pane')
    const r = (el) => {
      if (!el) return null
      const b = el.getBoundingClientRect()
      return { left: b.left, top: b.top, right: b.right, bottom: b.bottom, width: b.width, height: b.height }
    }
    return {
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
      shell: r(shell),
      overlay: overlay ? { rect: r(overlay), zIndex: getComputedStyle(overlay).zIndex } : null,
      panel: panel ? {
        rect: r(panel),
        styleLeft: panel.style.left,
        styleTop: panel.style.top,
        isDragging: panel.classList.contains('is-dragging'),
      } : null,
      handle: handle ? { rect: r(handle), title: handle.getAttribute('title') } : null,
      pane: pane ? {
        rect: r(pane),
        scrollTop: pane.scrollTop,
        scrollHeight: pane.scrollHeight,
        clientHeight: pane.clientHeight,
        scrollWidth: pane.scrollWidth,
        clientWidth: pane.clientWidth,
        touchAction: getComputedStyle(pane).touchAction,
        paddingRight: getComputedStyle(pane).paddingRight,
        scrollbarGutter: getComputedStyle(pane).scrollbarGutter,
      } : null,
    }
  })()`)
}

async function openSettingsViaButton(client) {
  const alreadyOpen = await client.evaluate(`document.querySelector('.settings-main-overlay') !== null`)
  if (alreadyOpen) return
  const opened = await client.evaluate(`(() => {
    const row = document.querySelector('.side-footer .user-row')
    if (!row) return { ok: false, reason: 'user-row missing' }
    row.click()
    return { ok: true }
  })()`)
  if (opened?.ok !== true) throw new Error(`failed to open account menu: ${JSON.stringify(opened)}`)
  await waitFor('account menu settings item', async () => {
    const ok = await client.evaluate(`(() => {
      const items = [...document.querySelectorAll('.account-menu [role="menuitem"]')]
      const settingsBtn = items.find((el) => (el.textContent ?? '').includes('设置'))
      if (!settingsBtn) return false
      settingsBtn.click()
      return true
    })()`)
    return { ok: ok === true, value: ok }
  }, 5_000, 50)
  await waitFor('settings overlay open', async () => {
    const ok = await client.evaluate(`document.querySelector('.settings-main-panel') !== null`)
    return { ok: ok === true, value: ok }
  }, 5_000, 50)
  await waitRafs(client, 3)
}

async function closeSettingsViaButton(client) {
  const present = await client.evaluate(`document.querySelector('.settings-main-panel') !== null`)
  if (!present) return
  const clicked = await client.evaluate(`(() => {
    const btn = document.querySelector('.settings-drag-header button')
    if (!btn) return { ok: false, reason: 'close button missing' }
    if (btn.disabled) return { ok: false, reason: 'close button disabled' }
    btn.click()
    return { ok: true }
  })()`)
  assert(clicked?.ok === true, `closeSettingsViaButton failed: ${JSON.stringify(clicked)}`)
  await waitFor('settings overlay closed', async () => {
    const gone = await client.evaluate(`document.querySelector('.settings-main-overlay') === null`)
    return { ok: gone === true, value: gone }
  }, 5_000, 50)
  await waitRafs(client, 2)
}

async function selectSettingsSection(client, label) {
  const res = await client.evaluate(`(() => {
    const btns = [...document.querySelectorAll('.settings-nav button')]
    const btn = btns.find((el) => (el.textContent ?? '').trim() === ${JSON.stringify(label)})
    if (!btn) return { ok: false, reason: 'nav button missing', labels: btns.map((b) => (b.textContent ?? '').trim()) }
    btn.click()
    return { ok: true }
  })()`)
  assert(res?.ok === true, `failed to switch settings section to ${label}: ${JSON.stringify(res)}`)
  await waitRafs(client, 3)
}

async function capturePng(client, outDir, name, screenshots) {
  const captured = await client.call('Page.captureScreenshot', { format: 'png', fromSurface: true })
  if (typeof captured?.data !== 'string' || captured.data === '') {
    throw new Error(`screenshot ${name} was empty`)
  }
  const bytes = Buffer.from(captured.data, 'base64')
  const filePath = join(outDir, name)
  writeFileSync(filePath, bytes)
  const meta = {
    name,
    path: filePath,
    bytes: bytes.byteLength,
    sha256: createHash('sha256').update(bytes).digest('hex'),
  }
  screenshots.push(meta)
  return meta
}

async function ensureLoggedIn(client) {
  const probeExpr = `(() => ({
    hasAuth: document.querySelector('.auth-gate') !== null,
    hasComposer: document.querySelector('.composer textarea') !== null,
    hasShell: document.querySelector('.app-shell') !== null,
  }))()`
  const state = await client.evaluate(probeExpr)
  if (state?.hasComposer === true && state?.hasShell === true) return
  if (state?.hasAuth !== true) {
    await waitFor('composer or auth gate', async () => {
      const p = await client.evaluate(probeExpr)
      return { ok: (p?.hasComposer === true && p?.hasShell === true) || p?.hasAuth === true, value: p }
    }, 90_000, 300)
    return ensureLoggedIn(client)
  }
  const submitted = await client.evaluate(`(() => {
    const inputs = [...document.querySelectorAll('.auth-card input')]
    if (inputs.length < 2) return { ok: false, reason: 'auth inputs missing' }
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
    const values = [${JSON.stringify(AUTH_USERNAME)}, ${JSON.stringify(AUTH_PASSWORD)}, ${JSON.stringify(AUTH_PASSWORD)}]
    inputs.forEach((input, index) => {
      setter.call(input, values[index] ?? values[1])
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    const submit = document.querySelector('.auth-card button[type="submit"]')
    if (!submit || submit.disabled) return { ok: false, reason: 'auth submit unavailable' }
    submit.click()
    return { ok: true }
  })()`)
  assert(submitted?.ok === true, `auth submission failed: ${JSON.stringify(submitted)}`)
  await waitFor('composer and shell after auth', async () => {
    const p = await client.evaluate(probeExpr)
    return { ok: p?.hasComposer === true && p?.hasShell === true, value: p }
  }, 60_000, 300)
}

async function launchElectron({ homeDir, userDataDir, cdpPort, logBuffer }) {
  const require = createRequire(import.meta.url)
  const electronPath = require('electron')
  if (typeof electronPath !== 'string') throw new Error('electron package did not provide an executable path')
  const env = { ...process.env }
  for (const key of Object.keys(env)) {
    if (
      key === 'ELECTRON_RUN_AS_NODE' ||
      key === 'NODE_OPTIONS' ||
      key === 'HUAANWORK_ACCEPTANCE_HOOKS' ||
      /^(?:HTTP_PROXY|HTTPS_PROXY|ALL_PROXY|NO_PROXY)$/iu.test(key) ||
      /^(?:DSH_|DEEPSEEK_|OPENAI_|ANTHROPIC_|AZURE_OPENAI_|GOOGLE_API_KEY|GEMINI_API_KEY)/u.test(key)
    ) {
      delete env[key]
    }
  }
  env.DSH_HOME = homeDir
  env.DSH_TELEMETRY_DISABLED = '1'
  env.ELECTRON_ENABLE_LOGGING = '1'
  const child = spawn(electronPath, [
    MAIN_PATH,
    `--remote-debugging-port=${cdpPort}`,
    `--user-data-dir=${userDataDir}`,
    '--no-first-run',
    '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding',
  ], {
    cwd: PACKAGE_ROOT,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
    detached: process.platform !== 'win32',
  })
  const launchState = { exited: false, code: null, signal: null, spawnError: null }
  const push = (prefix, chunk) => {
    const line = `[${prefix}] ${chunk.toString('utf8')}`
    logBuffer.push(line)
    if (logBuffer.length > 200) logBuffer.shift()
  }
  child.on('error', (error) => {
    launchState.spawnError = error
    push('error', error instanceof Error ? error.message : String(error))
  })
  child.once('exit', (code, signal) => {
    launchState.exited = true
    launchState.code = code
    launchState.signal = signal
  })
  child.stdout?.on('data', (chunk) => push('stdout', chunk))
  child.stderr?.on('data', (chunk) => push('stderr', chunk))
  return { child, launchState }
}

async function connectAppPage(cdpPort, timeoutMs, launchState, logBuffer) {
  let sawWizard = false
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (launchState.spawnError !== null) {
      throw new Error(`Electron failed to spawn: ${launchState.spawnError.message}; logs=${clip(logBuffer.slice(-15).join(''), 800)}`)
    }
    if (launchState.exited) {
      throw new Error(`Electron exited early (code=${String(launchState.code)}, signal=${String(launchState.signal)}); logs=${clip(logBuffer.slice(-15).join(''), 800)}`)
    }
    const remainingMs = deadline - Date.now()
    const targets = await listPageTargets(cdpPort, remainingMs)
    for (const target of targets) {
      const url = String(target.url ?? '')
      if (url.startsWith('devtools://')) continue
      if (url.startsWith('dsh-setup-wizard:')) {
        sawWizard = true
        continue
      }
      let client
      try {
        client = await connectCdp(target.webSocketDebuggerUrl, Math.min(10_000, Math.max(1_000, deadline - Date.now())))
        const probe = await client.evaluate(`({
          hasAuth: document.querySelector('.auth-gate') !== null,
          hasComposer: document.querySelector('.composer textarea') !== null,
          hasShell: document.querySelector('.app-shell') !== null,
        })`)
        if (probe?.hasAuth === true || probe?.hasComposer === true || probe?.hasShell === true) {
          client.targetId = target.id
          return client
        }
        client.close()
      } catch {
        client?.close()
      }
    }
    await delay(500)
  }
  throw new Error(`app page target timed out after ${timeoutMs}ms (sawWizard=${sawWizard}); logs=${clip(logBuffer.slice(-15).join(''), 800)}`)
}

async function runScene1(client, outDir, screenshots) {
  const initial = await client.evaluate(`(() => {
    const appShell = document.querySelector('.app-shell')
    const shell = document.querySelector('.shell')
    const toggle = document.querySelector('.right-toggle')
    return {
      shellTop: appShell ? appShell.getBoundingClientRect().top : null,
      rightCollapsed: shell ? shell.classList.contains('right-collapsed') : false,
      hasLeftDivider: document.querySelector('.col-divider-left') !== null,
      hasRightDivider: document.querySelector('.col-divider-right') !== null,
      toggleAriaLabel: toggle?.getAttribute('aria-label') ?? null,
      toggleTitle: toggle?.getAttribute('title') ?? null,
      svgHasTitle: toggle?.querySelector('svg title') !== null,
    }
  })()`)

  assert(initial.shellTop === SHELL_TOP_EXPECTED, `expected .app-shell top === ${SHELL_TOP_EXPECTED}, got ${String(initial.shellTop)}`, initial)
  assert(initial.rightCollapsed === true, 'expected right sidebar to start collapsed on launch', initial)
  assert(initial.hasLeftDivider === true && initial.hasRightDivider === false, 'expected only .col-divider-left on launch when right sidebar is collapsed', initial)
  assert(initial.toggleAriaLabel === '展开面板' && initial.toggleTitle === '展开面板' && initial.svgHasTitle === false, 'expected right sidebar toggle to expose 展开面板 without hardcoded SVG title on launch', initial)

  const expanded = await client.evaluate(`(() => {
    const toggle = document.querySelector('.right-toggle')
    if (!toggle) return false
    toggle.click()
    return true
  })()`)
  assert(expanded === true, 'expected .right-toggle button to exist so right sidebar can be expanded', initial)

  let prevPaneWidth = null
  await waitFor('right sidebar expand transition', async () => {
    const state = await client.evaluate(`(() => {
      const shell = document.querySelector('.shell')
      const pane = document.querySelector('.right-pane')
      return {
        rightCollapsed: shell ? shell.classList.contains('right-collapsed') : true,
        hasRightDivider: document.querySelector('.col-divider-right') !== null,
        width: pane ? pane.getBoundingClientRect().width : 0,
      }
    })()`)
    const settled = prevPaneWidth !== null && state.width >= 280 && Math.abs(state.width - prevPaneWidth) <= 0.5
    prevPaneWidth = state.width
    return {
      ok: state.rightCollapsed === false && state.hasRightDivider === true && settled,
      value: state,
    }
  }, 5_000, 120)
  await waitRafs(client, 3)

  const pre = await client.evaluate(`(() => {
    const shell = document.querySelector('.app-shell')
    const left = document.querySelector('.col-divider-left')
    const right = document.querySelector('.col-divider-right')
    const center = (el) => {
      if (!el) return null
      const b = el.getBoundingClientRect()
      return { x: b.left + b.width / 2, y: b.top + b.height / 2, rect: { left: b.left, top: b.top, right: b.right, bottom: b.bottom, width: b.width, height: b.height } }
    }
    return {
      shellTop: shell ? shell.getBoundingClientRect().top : null,
      left: center(left),
      right: center(right),
    }
  })()`)

  assert(pre.shellTop === SHELL_TOP_EXPECTED, `expected .app-shell top === ${SHELL_TOP_EXPECTED}, got ${String(pre.shellTop)}`, pre)
  assert(pre.left !== null && pre.right !== null, 'both .col-divider-left and .col-divider-right must exist after expanding right sidebar in main view', pre)

  await openSettingsViaButton(client)

  const openCheck = await client.evaluate(`(({ lx, ly, rx, ry }) => {
    const overlay = document.querySelector('.settings-main-overlay')
    const dividers = [...document.querySelectorAll('.col-divider')].map((el) => ({
      className: el.className,
      visibility: getComputedStyle(el).visibility,
      pointerEvents: getComputedStyle(el).pointerEvents,
    }))
    const hitInfo = (x, y) => {
      const el = document.elementFromPoint(x, y)
      return {
        tag: el?.tagName ?? null,
        className: typeof el?.className === 'string' ? el.className : '',
        isOrInsideDivider: Boolean(el?.closest('.col-divider')),
      }
    }
    return {
      overlayPresent: overlay !== null,
      overlayZIndex: overlay ? getComputedStyle(overlay).zIndex : null,
      dividers,
      leftHit: hitInfo(lx, ly),
      rightHit: hitInfo(rx, ry),
    }
  })(${JSON.stringify({ lx: pre.left.x, ly: pre.left.y, rx: pre.right.x, ry: pre.right.y })})`)

  assert(openCheck.overlayPresent === true, '.settings-main-overlay must exist when Settings is open', openCheck)
  assert(openCheck.overlayZIndex === '30', `expected .settings-main-overlay zIndex === '30', got ${String(openCheck.overlayZIndex)}`, openCheck)
  assert(openCheck.dividers.length === 2, `expected 2 rendered .col-divider elements, got ${openCheck.dividers.length}`, openCheck)
  for (const d of openCheck.dividers) {
    assert(d.visibility === 'hidden', `divider ${d.className} visibility must be hidden while Settings open, got ${d.visibility}`, openCheck)
    assert(d.pointerEvents === 'none', `divider ${d.className} pointerEvents must be none while Settings open, got ${d.pointerEvents}`, openCheck)
  }
  assert(openCheck.leftHit.isOrInsideDivider === false, 'elementFromPoint at left divider center hit a .col-divider while Settings open', openCheck)
  assert(openCheck.rightHit.isOrInsideDivider === false, 'elementFromPoint at right divider center hit a .col-divider while Settings open', openCheck)

  await capturePng(client, outDir, '01-settings-open-dividers.png', screenshots)

  await closeSettingsViaButton(client)

  const closedCheck = await client.evaluate(`(({ lx, ly, rx, ry }) => {
    const read = (sel) => {
      const el = document.querySelector(sel)
      return el ? { visibility: getComputedStyle(el).visibility, pointerEvents: getComputedStyle(el).pointerEvents } : null
    }
    const hitInfo = (x, y) => {
      const el = document.elementFromPoint(x, y)
      return {
        className: typeof el?.className === 'string' ? el.className : '',
        isOrInsideDivider: Boolean(el?.closest('.col-divider')),
      }
    }
    return {
      left: read('.col-divider-left'),
      right: read('.col-divider-right'),
      leftHit: hitInfo(lx, ly),
      rightHit: hitInfo(rx, ry),
    }
  })(${JSON.stringify({ lx: pre.left.x, ly: pre.left.y, rx: pre.right.x, ry: pre.right.y })})`)

  assert(closedCheck.left?.visibility === 'visible' && closedCheck.left?.pointerEvents !== 'none', 'left divider must be restored after closing Settings', closedCheck)
  assert(closedCheck.right?.visibility === 'visible' && closedCheck.right?.pointerEvents !== 'none', 'right divider must be restored after closing Settings', closedCheck)
  assert(closedCheck.leftHit.isOrInsideDivider === true, 'elementFromPoint at left divider center must hit .col-divider after closing Settings', closedCheck)
  assert(closedCheck.rightHit.isOrInsideDivider === true, 'elementFromPoint at right divider center must hit .col-divider after closing Settings', closedCheck)

  return { ok: true, initial, shellTop: pre.shellTop, preDividers: pre, openCheck, closedCheck }
}

async function runScene2(client) {
  const results = {}
  for (const side of ['left', 'right']) {
    const cssVar = side === 'left' ? '--left-w' : '--right-w'
    const dividerSel = `.col-divider-${side}`
    const shift = side === 'left' ? 60 : -60
    const extraShift = side === 'left' ? 80 : -80

    const start = await client.evaluate(`(() => {
      const shell = document.querySelector('.shell')
      const divider = document.querySelector(${JSON.stringify(dividerSel)})
      const b = divider.getBoundingClientRect()
      return {
        widthCss: shell.style.getPropertyValue(${JSON.stringify(cssVar)}),
        x: b.left + b.width / 2,
        y: b.top + b.height / 2,
      }
    })()`)

    const startWidth = parseFloat(start.widthCss)
    assert(Number.isFinite(startWidth), `invalid starting ${cssVar}: ${start.widthCss}`, start)

    let interruptedState
    const drag = await dispatchMouseDrag(client, start.x, start.y, shift, 0, {
      steps: 6,
      release: false,
      onMidDrag: async () => {
        const mid = await client.evaluate(`(() => {
          const shell = document.querySelector('.shell')
          const divider = document.querySelector(${JSON.stringify(dividerSel)})
          return {
            shellDragging: shell.classList.contains('dragging'),
            dividerOn: divider.classList.contains('on'),
            widthCss: shell.style.getPropertyValue(${JSON.stringify(cssVar)}),
          }
        })()`)
        const midWidth = parseFloat(mid.widthCss)
        assert(mid.shellDragging === true, `${side}: .shell.dragging must be active during divider drag`, mid)
        assert(mid.dividerOn === true, `${side}: ${dividerSel}.on must be active during divider drag`, mid)
        assert(Math.abs(midWidth - startWidth) >= 20, `${side}: width must clearly change during drag (${startWidth} -> ${midWidth})`, mid)

        await sendShortcutSettings(client)
        await waitFor(`settings open via shortcut during ${side} drag`, async () => {
          const open = await client.evaluate(`document.querySelector('.settings-main-overlay') !== null`)
          return { ok: open === true, value: open }
        }, 5_000, 50)
        await waitRafs(client, 3)

        interruptedState = await client.evaluate(`(() => {
          const shell = document.querySelector('.shell')
          const divider = document.querySelector(${JSON.stringify(dividerSel)})
          return {
            settingsOpen: document.querySelector('.settings-main-overlay') !== null,
            shellDragging: shell.classList.contains('dragging'),
            dividerOn: divider.classList.contains('on'),
            widthCss: shell.style.getPropertyValue(${JSON.stringify(cssVar)}),
          }
        })()`)
        return { mid, interruptedState }
      },
    })

    const midWidth = parseFloat(drag.midResult.mid.widthCss)
    const preservedWidth = parseFloat(interruptedState.widthCss)
    assert(interruptedState.settingsOpen === true, `${side}: Settings did not open on shortcut`, interruptedState)
    assert(interruptedState.shellDragging === false, `${side}: .shell.dragging must clear when Settings opens`, interruptedState)
    assert(interruptedState.dividerOn === false, `${side}: ${dividerSel}.on must clear when Settings opens`, interruptedState)
    assert(Math.abs(preservedWidth - midWidth) <= 0.5, `${side}: width not preserved on interrupt (${midWidth} -> ${preservedWidth})`, interruptedState)

    // Further mouse move while button is still logically down, then release.
    await client.call('Input.dispatchMouseEvent', {
      type: 'mouseMoved',
      x: drag.endX + extraShift,
      y: drag.endY,
      button: 'left',
      buttons: 1,
    })
    await waitRafs(client, 2)
    await client.call('Input.dispatchMouseEvent', {
      type: 'mouseReleased',
      x: drag.endX + extraShift,
      y: drag.endY,
      button: 'left',
      buttons: 0,
      clickCount: 1,
    })
    await waitRafs(client, 2)

    const afterExtra = await client.evaluate(`document.querySelector('.shell').style.getPropertyValue(${JSON.stringify(cssVar)})`)
    assert(Math.abs(parseFloat(afterExtra) - preservedWidth) <= 0.5, `${side}: width changed after Settings opened (${preservedWidth} -> ${afterExtra})`)

    await closeSettingsViaButton(client)

    const restored = await client.evaluate(`(() => {
      const shell = document.querySelector('.shell')
      const divider = document.querySelector(${JSON.stringify(dividerSel)})
      return {
        widthCss: shell.style.getPropertyValue(${JSON.stringify(cssVar)}),
        visibility: getComputedStyle(divider).visibility,
        pointerEvents: getComputedStyle(divider).pointerEvents,
      }
    })()`)
    assert(Math.abs(parseFloat(restored.widthCss) - preservedWidth) <= 0.5, `${side}: width not preserved after closing Settings`, restored)
    assert(restored.visibility === 'visible' && restored.pointerEvents !== 'none', `${side}: divider not restored after closing Settings`, restored)

    results[side] = { startWidth, midWidth, preservedWidth, afterExtra: parseFloat(afterExtra), restored }
  }
  return { ok: true, results }
}

async function runScene3(client) {
  await openSettingsViaButton(client)
  await selectSettingsSection(client, '模型')

  const initial = await getSettingsGeometry(client)
  assert(initial.panel !== null && initial.handle !== null && initial.pane !== null, 'settings panel/handle/pane missing', initial)
  assert(initial.pane.scrollHeight > initial.pane.clientHeight, 'model pane must overflow vertically for scrollTop preservation test', initial.pane)

  // Verify title attribute placement strictly on .settings-drag-handle.
  const titleChecks = await client.evaluate(`(() => {
    const header = document.querySelector('.settings-drag-header')
    const handle = document.querySelector('.settings-drag-handle')
    const closeBtn = document.querySelector('.settings-drag-header button')
    return {
      headerTitle: header?.getAttribute('title') ?? null,
      handleTitle: handle?.getAttribute('title') ?? null,
      closeBtnTitle: closeBtn?.getAttribute('title') ?? null,
      closeInsideHandle: Boolean(handle && closeBtn && handle.contains(closeBtn)),
      closeBtnCenter: closeBtn ? (() => { const b = closeBtn.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 } })() : null,
      navCenter: (() => {
        const nav = document.querySelector('.settings-nav')
        if (!nav) return null
        const b = nav.getBoundingClientRect()
        return { x: b.left + b.width / 2, y: b.bottom - 10 }
      })(),
    }
  })()`)
  assert(titleChecks.handleTitle === DRAG_HANDLE_TITLE, `expected handle title === ${DRAG_HANDLE_TITLE}, got ${String(titleChecks.handleTitle)}`, titleChecks)
  assert(titleChecks.headerTitle === null, `header must NOT carry drag title, got ${String(titleChecks.headerTitle)}`, titleChecks)
  assert(titleChecks.closeBtnTitle === null, `close button must NOT carry drag title, got ${String(titleChecks.closeBtnTitle)}`, titleChecks)
  assert(titleChecks.closeInsideHandle === false, 'close button must NOT be nested inside .settings-drag-handle', titleChecks)

  // Scroll pane down using real mouseWheel input (Spec §8.3.9).
  await client.evaluate(`(() => {
    const pane = document.querySelector('.settings-pane')
    pane.scrollTop = 0
  })()`)
  await waitRafs(client, 2)
  const wheelGeom = await getSettingsGeometry(client)
  const paneStartX = wheelGeom.pane.rect.left + 80
  const paneStartY = wheelGeom.pane.rect.top + 80
  await client.call('Input.dispatchMouseEvent', {
    type: 'mouseMoved',
    x: paneStartX,
    y: paneStartY,
    button: 'none',
    buttons: 0,
  })
  await client.call('Input.dispatchMouseEvent', {
    type: 'mouseWheel',
    x: paneStartX,
    y: paneStartY,
    deltaX: 0,
    deltaY: 180,
  })
  await waitRafs(client, 3)
  const scrollTarget = await client.evaluate(`document.querySelector('.settings-pane').scrollTop`)
  assert(scrollTarget > 0, `expected mouseWheel scrollTop > 0, got ${scrollTarget}`)
  const mouseWheel = { scrollTopBefore: 0, scrollTopAfter: scrollTarget, deltaY: 180 }

  // Non-drag attempt inside .settings-pane.
  const beforePaneDrag = await getSettingsGeometry(client)
  await dispatchMouseDrag(client, paneStartX, paneStartY, 120, 60, {
    steps: 5,
    onMidDrag: async () => {
      const dragging = await client.evaluate(`document.querySelector('.settings-main-panel').classList.contains('is-dragging')`)
      assert(dragging === false, 'dragging inside .settings-pane must not activate .is-dragging')
    },
  })
  const afterPaneDrag = await getSettingsGeometry(client)
  assert(
    Math.abs(afterPaneDrag.panel.rect.left - beforePaneDrag.panel.rect.left) <= 0.5 &&
    Math.abs(afterPaneDrag.panel.rect.top - beforePaneDrag.panel.rect.top) <= 0.5,
    'dragging inside .settings-pane moved panel',
    { before: beforePaneDrag.panel.rect, after: afterPaneDrag.panel.rect },
  )

  // Non-drag attempt on Close button (drag away before releasing so click does not fire).
  assert(titleChecks.closeBtnCenter !== null, 'close button center missing for non-drag check', titleChecks)
  const dragOff = await dispatchMouseDrag(client, titleChecks.closeBtnCenter.x, titleChecks.closeBtnCenter.y, -80, 120, {
    steps: 4,
    release: false,
    onMidDrag: async () => {
      const dragging = await client.evaluate(`document.querySelector('.settings-main-panel').classList.contains('is-dragging')`)
      assert(dragging === false, 'dragging starting on Close button must not activate .is-dragging')
    },
  })
  await client.call('Input.dispatchMouseEvent', {
    type: 'mouseReleased',
    x: dragOff.endX,
    y: dragOff.endY,
    button: 'left',
    buttons: 0,
    clickCount: 1,
  })
  await waitRafs(client, 2)
  const afterCloseBtnDrag = await getSettingsGeometry(client)
  assert(afterCloseBtnDrag.panel !== null, 'dragging off Close button must keep Settings open')
  assert(
    Math.abs(afterCloseBtnDrag.panel.rect.left - beforePaneDrag.panel.rect.left) <= 0.5 &&
    Math.abs(afterCloseBtnDrag.panel.rect.top - beforePaneDrag.panel.rect.top) <= 0.5,
    'dragging starting on Close button moved panel',
  )

  // Non-drag attempt on .settings-nav empty bottom area.
  assert(titleChecks.navCenter !== null, '.settings-nav center missing for non-drag check', titleChecks)
  await dispatchMouseDrag(client, titleChecks.navCenter.x, titleChecks.navCenter.y, 120, 60, {
    steps: 5,
    onMidDrag: async () => {
      const dragging = await client.evaluate(`document.querySelector('.settings-main-panel').classList.contains('is-dragging')`)
      assert(dragging === false, 'dragging inside .settings-nav must not activate .is-dragging')
    },
  })
  const afterNavDrag = await getSettingsGeometry(client)
  assert(
    Math.abs(afterNavDrag.panel.rect.left - beforePaneDrag.panel.rect.left) <= 0.5 &&
    Math.abs(afterNavDrag.panel.rect.top - beforePaneDrag.panel.rect.top) <= 0.5,
    'dragging inside .settings-nav moved panel',
    { before: beforePaneDrag.panel.rect, after: afterNavDrag.panel.rect },
  )

  // Drag far past all 4 edges and 4 diagonals.
  const extremes = [
    { name: 'top', dx: 0, dy: -2000 },
    { name: 'bottom', dx: 0, dy: 2000 },
    { name: 'left', dx: -2000, dy: 0 },
    { name: 'right', dx: 2000, dy: 0 },
    { name: 'top-left', dx: -2000, dy: -2000 },
    { name: 'top-right', dx: 2000, dy: -2000 },
    { name: 'bottom-left', dx: -2000, dy: 2000 },
    { name: 'bottom-right', dx: 2000, dy: 2000 },
  ]
  const edgeMeasurements = {}
  for (const dir of extremes) {
    const pre = await getSettingsGeometry(client)
    const hx = pre.handle.rect.left + pre.handle.rect.width / 2
    const hy = pre.handle.rect.top + pre.handle.rect.height / 2
    let sawDragging = false
    await dispatchMouseDrag(client, hx, hy, dir.dx, dir.dy, {
      steps: 8,
      onMidDrag: async () => {
        sawDragging = await client.evaluate(`document.querySelector('.settings-main-panel').classList.contains('is-dragging')`)
      },
    })
    assert(sawDragging === true, `mouse drag (${dir.name}) must set .is-dragging while dragging`)
    const post = await getSettingsGeometry(client)
    assert(post.panel.isDragging === false, `mouse drag (${dir.name}) must clear .is-dragging after mouseReleased`)
    const gaps = assertPanelWithinShellFormula(post.panel.rect, post.shell, `mouse drag ${dir.name}`)
    assert(post.panel.rect.top >= SHELL_TOP_EXPECTED + SAFE_MARGIN - 1, `mouse drag (${dir.name}): panel.top ${post.panel.rect.top} violated drag region`, post.panel.rect)
    edgeMeasurements[dir.name] = { rect: post.panel.rect, gaps }
  }

  // Stray mouseMoved after mouseReleased must not move panel.
  const beforeStray = await getSettingsGeometry(client)
  await client.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 100, y: 100, button: 'none', buttons: 0 })
  await client.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 600, y: 400, button: 'none', buttons: 0 })
  await waitRafs(client, 2)
  const afterStray = await getSettingsGeometry(client)
  assert(
    Math.abs(afterStray.panel.rect.left - beforeStray.panel.rect.left) <= 0.5 &&
    Math.abs(afterStray.panel.rect.top - beforeStray.panel.rect.top) <= 0.5,
    'stray mouseMoved after mouseReleased moved panel',
    { before: beforeStray.panel.rect, after: afterStray.panel.rect },
  )

  // ScrollTop must be unchanged.
  assert(
    Math.abs(afterStray.pane.scrollTop - scrollTarget) <= 1,
    `scrollTop changed during drags (${scrollTarget} -> ${afterStray.pane.scrollTop})`,
  )

  // Real mouse lostpointercapture cleanup (Spec §8.3.4 / §10.3).
  await client.evaluate(`(() => {
    const handle = document.querySelector('.settings-drag-handle')
    const state = {
      activePointerId: null,
      lostEvents: [],
      onDown: (e) => { state.activePointerId = e.pointerId },
      onLost: (e) => { state.lostEvents.push({ isTrusted: e.isTrusted, pointerId: e.pointerId }) },
    }
    handle.addEventListener('pointerdown', state.onDown)
    handle.addEventListener('lostpointercapture', state.onLost)
    window.__mouseLostCaptureProbe = state
  })()`)
  let mouseLostCapture
  try {
    const preLostDrag = await getSettingsGeometry(client)
    const lhx = preLostDrag.handle.rect.left + preLostDrag.handle.rect.width / 2
    const lhy = preLostDrag.handle.rect.top + preLostDrag.handle.rect.height / 2
    const lostDrag = await dispatchMouseDrag(client, lhx, lhy, -80, -40, {
      steps: 5,
      release: false,
    })
    const midLost = await client.evaluate(`(() => {
      const handle = document.querySelector('.settings-drag-handle')
      const panel = document.querySelector('.settings-main-panel')
      const pr = panel.getBoundingClientRect()
      const pid = window.__mouseLostCaptureProbe.activePointerId
      return {
        pointerId: pid,
        isDragging: panel.classList.contains('is-dragging'),
        hasCapture: pid !== null ? handle.hasPointerCapture(pid) : false,
        rect: { left: pr.left, top: pr.top, right: pr.right, bottom: pr.bottom },
      }
    })()`)
    const movedDx = midLost.rect.left - preLostDrag.panel.rect.left
    const movedDy = midLost.rect.top - preLostDrag.panel.rect.top
    assert(midLost.pointerId !== null, 'lostpointercapture probe did not observe pointerdown pointerId')
    assert(midLost.isDragging === true, 'mouse drag before lostpointercapture must set .is-dragging')
    assert(midLost.hasCapture === true, 'mouse drag before lostpointercapture must hold pointer capture', midLost)
    assert(
      Math.abs(movedDx) >= 20 || Math.abs(movedDy) >= 10,
      `mouse drag before lostpointercapture did not move panel clearly (dx=${movedDx.toFixed(2)}, dy=${movedDy.toFixed(2)})`,
    )

    // First try the Spec §10.3 focus-loss return sequence: mouseMoved with buttons: 0 without mouseReleased.
    await client.call('Input.dispatchMouseEvent', {
      type: 'mouseMoved',
      x: lostDrag.endX - 60,
      y: lostDrag.endY - 30,
      button: 'none',
      buttons: 0,
    })
    await waitRafs(client, 3)

    let lostState = await client.evaluate(`(() => {
      const handle = document.querySelector('.settings-drag-handle')
      const panel = document.querySelector('.settings-main-panel')
      const state = window.__mouseLostCaptureProbe
      const pid = state.activePointerId
      return {
        isDragging: panel.classList.contains('is-dragging'),
        hasCapture: pid !== null ? handle.hasPointerCapture(pid) : false,
        lostEvents: state.lostEvents,
      }
    })()`)

    const trigger = 'cdp-buttons0-mouseMoved'
    const trustedEvents = lostState.lostEvents.filter(
      (ev) => ev.isTrusted === true && ev.pointerId === midLost.pointerId,
    )
    assert(
      trustedEvents.length >= 1,
      `expected >= 1 trusted lostpointercapture for pointerId=${midLost.pointerId}`,
      lostState,
    )
    assert(lostState.isDragging === false, 'lostpointercapture must clear .is-dragging', lostState)
    assert(lostState.hasCapture === false, 'lostpointercapture must release pointer capture', lostState)

    const afterLostGeom = await getSettingsGeometry(client)
    await client.call('Input.dispatchMouseEvent', {
      type: 'mouseMoved',
      x: lostDrag.endX + 120,
      y: lostDrag.endY + 80,
      button: 'none',
      buttons: 0,
    })
    await client.call('Input.dispatchMouseEvent', {
      type: 'mouseMoved',
      x: lostDrag.endX + 160,
      y: lostDrag.endY + 100,
      button: 'left',
      buttons: 1,
    })
    await waitRafs(client, 2)
    const afterFollowMove = await getSettingsGeometry(client)
    const movedAfterLostCapture =
      Math.abs(afterFollowMove.panel.rect.left - afterLostGeom.panel.rect.left) > 0.5 ||
      Math.abs(afterFollowMove.panel.rect.top - afterLostGeom.panel.rect.top) > 0.5
    assert(movedAfterLostCapture === false, 'panel moved on mouseMoved after lostpointercapture', {
      before: afterLostGeom.panel.rect,
      after: afterFollowMove.panel.rect,
    })

    // Cleanly release the logically pressed virtual mouse button.
    await client.call('Input.dispatchMouseEvent', {
      type: 'mouseReleased',
      x: lostDrag.endX + 160,
      y: lostDrag.endY + 100,
      button: 'left',
      buttons: 0,
      clickCount: 1,
    })
    await waitRafs(client, 2)

    assert(
      Math.abs(afterFollowMove.pane.scrollTop - scrollTarget) <= 1,
      `scrollTop changed during lostpointercapture drag (${scrollTarget} -> ${afterFollowMove.pane.scrollTop})`,
    )

    mouseLostCapture = {
      trigger,
      pointerId: midLost.pointerId,
      trustedEventCount: trustedEvents.length,
      clearedAfterLostCapture: !lostState.isDragging && !lostState.hasCapture,
      movedAfterLostCapture,
    }
  } finally {
    await client.evaluate(`(() => {
      const handle = document.querySelector('.settings-drag-handle')
      const state = window.__mouseLostCaptureProbe
      if (handle && state) {
        handle.removeEventListener('pointerdown', state.onDown)
        handle.removeEventListener('lostpointercapture', state.onLost)
      }
      delete window.__mouseLostCaptureProbe
    })()`)
  }

  // Switch section model -> permissions and verify panel (left, top) preserved.
  const beforeSwitch = await getSettingsGeometry(client)
  await selectSettingsSection(client, '权限')
  const afterSwitch = await getSettingsGeometry(client)
  assert(
    Math.abs(afterSwitch.panel.rect.left - beforeSwitch.panel.rect.left) <= 1 &&
    Math.abs(afterSwitch.panel.rect.top - beforeSwitch.panel.rect.top) <= 1,
    'panel offset changed on section switch model -> permissions',
    { before: beforeSwitch.panel.rect, after: afterSwitch.panel.rect },
  )

  // Close & reopen -> offset reset to centered (0, 0).
  await selectSettingsSection(client, '模型')
  await closeSettingsViaButton(client)
  await openSettingsViaButton(client)
  const reopened = await getSettingsGeometry(client)
  const centerDeltaX = Math.abs((reopened.panel.rect.left + reopened.panel.rect.width / 2) - (reopened.innerWidth / 2))
  const centerDeltaY = Math.abs((reopened.panel.rect.top + reopened.panel.rect.height / 2) - (reopened.innerHeight / 2))
  assert(
    reopened.panel.styleLeft === '0px' && reopened.panel.styleTop === '0px',
    `expected offset reset to 0px/0px after reopen, got ${reopened.panel.styleLeft}/${reopened.panel.styleTop}`,
  )
  assert(centerDeltaX <= 1 && centerDeltaY <= 1, `reopened panel not centered (deltaX=${centerDeltaX.toFixed(2)}, deltaY=${centerDeltaY.toFixed(2)})`, reopened.panel.rect)

  return {
    ok: true,
    titleChecks,
    mouseWheel,
    scrollTopPreserved: { before: scrollTarget, after: afterStray.pane.scrollTop },
    mouseLostCapture,
    edgeMeasurements,
    reopenCenterDelta: { x: centerDeltaX, y: centerDeltaY },
  }
}

async function runScene4(client) {
  const before = await getSettingsGeometry(client)
  const hx = before.handle.rect.left + before.handle.rect.width / 2
  const hy = before.handle.rect.top + before.handle.rect.height / 2

  // 1. Touch drag on handle -> touchEnd.
  let sawDragging = false
  await dispatchTouchDrag(client, hx, hy, 120, 40, {
    steps: 8,
    endType: 'touchEnd',
    onMidDrag: async () => {
      sawDragging = await client.evaluate(`document.querySelector('.settings-main-panel').classList.contains('is-dragging')`)
    },
  })
  const afterDrag = await getSettingsGeometry(client)
  const dx = afterDrag.panel.rect.left - before.panel.rect.left
  const dy = afterDrag.panel.rect.top - before.panel.rect.top
  assert(sawDragging === true, 'touch drag on handle must activate .is-dragging')
  assert(afterDrag.panel.isDragging === false, 'touchEnd must clear .is-dragging')
  assert(dx > 40 && dy > 15, `touch drag did not move panel substantially (dx=${dx.toFixed(2)}, dy=${dy.toFixed(2)})`)

  // 2. Touch drag on handle -> touchCancel -> follow-up mouse move must not move panel.
  // Note: Chromium CDP rejects touchMove with no active touch after touchCancel (-32602).
  const hx2 = afterDrag.handle.rect.left + afterDrag.handle.rect.width / 2
  const hy2 = afterDrag.handle.rect.top + afterDrag.handle.rect.height / 2
  let cancelMidDragging = false
  let cancelMidDelta = { dx: 0, dy: 0 }
  const cancelDrag = await dispatchTouchDrag(client, hx2, hy2, -60, 20, {
    steps: 5,
    endType: 'touchCancel',
    onMidDrag: async () => {
      const mid = await getSettingsGeometry(client)
      cancelMidDragging = mid.panel.isDragging
      cancelMidDelta = {
        dx: mid.panel.rect.left - afterDrag.panel.rect.left,
        dy: mid.panel.rect.top - afterDrag.panel.rect.top,
      }
      assert(cancelMidDragging === true, 'touch drag before touchCancel must activate .is-dragging')
      assert(
        Math.abs(cancelMidDelta.dx) > 20 || Math.abs(cancelMidDelta.dy) > 10,
        `touch drag did not move panel before touchCancel (dx=${cancelMidDelta.dx.toFixed(2)}, dy=${cancelMidDelta.dy.toFixed(2)})`,
      )
    },
  })
  const afterCancel = await getSettingsGeometry(client)
  assert(afterCancel.panel.isDragging === false, 'touchCancel must clear .is-dragging')
  await client.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: cancelDrag.endX - 100, y: cancelDrag.endY + 40, button: 'none', buttons: 0 })
  await waitRafs(client, 2)
  const afterPostCancel = await getSettingsGeometry(client)
  assert(
    Math.abs(afterPostCancel.panel.rect.left - afterCancel.panel.rect.left) <= 0.5 &&
    Math.abs(afterPostCancel.panel.rect.top - afterCancel.panel.rect.top) <= 0.5,
    'panel moved after touchCancel on follow-up move',
    { afterCancel: afterCancel.panel.rect, afterPostCancel: afterPostCancel.panel.rect },
  )

  // 3. Touch gesture inside .settings-pane must scroll the pane without moving panel; touchAction !== 'none'.
  assert(afterPostCancel.pane.touchAction !== 'none', `.settings-pane touchAction must not be 'none', got ${afterPostCancel.pane.touchAction}`)
  await client.evaluate(`(() => {
    const pane = document.querySelector('.settings-pane')
    if (pane) pane.scrollTop = 0
  })()`)
  await waitRafs(client, 2)
  const prePaneTouch = await getSettingsGeometry(client)
  assert(prePaneTouch.pane.scrollHeight > prePaneTouch.pane.clientHeight, 'model pane must overflow vertically for content touch scroll check', prePaneTouch.pane)
  const px = prePaneTouch.pane.rect.left + 80
  const py = prePaneTouch.pane.rect.top + Math.min(260, prePaneTouch.pane.rect.height - 60)
  await dispatchTouchDrag(client, px, py, 0, -160, {
    steps: 10,
    endType: 'touchEnd',
    stepDelayMs: 16,
    onMidDrag: async () => {
      const dragging = await client.evaluate(`document.querySelector('.settings-main-panel').classList.contains('is-dragging')`)
      assert(dragging === false, 'touch gesture inside .settings-pane must not set .is-dragging')
    },
  })
  const afterPaneTouch = await getSettingsGeometry(client)
  assert(
    Math.abs(afterPaneTouch.panel.rect.left - prePaneTouch.panel.rect.left) <= 0.5 &&
    Math.abs(afterPaneTouch.panel.rect.top - prePaneTouch.panel.rect.top) <= 0.5,
    'touch gesture inside .settings-pane moved panel',
  )
  const paneTouchScrollMethod = 'Input.dispatchTouchEvent'
  const paneScrollTopAfter = afterPaneTouch.pane.scrollTop
  assert(paneScrollTopAfter > 0, `expected .settings-pane.scrollTop > 0 after touch scroll (${paneTouchScrollMethod}), got ${paneScrollTopAfter}`)

  return {
    ok: true,
    dragDelta: { dx, dy },
    sawDragging,
    clearedAfterTouchEnd: !afterDrag.panel.isDragging,
    cancelMidDragging,
    cancelMidDelta,
    clearedAfterTouchCancel: !afterCancel.panel.isDragging,
    paneTouchAction: afterPostCancel.pane.touchAction,
    paneTouchScroll: {
      method: paneTouchScrollMethod,
      scrollTopBefore: 0,
      scrollTopAfter: paneScrollTopAfter,
    },
  }
}

async function runScene5(client, cdpPort, resizeState) {
  // 1. Window shrink & expand.
  const preCorner = await getSettingsGeometry(client)
  await dispatchMouseDrag(
    client,
    preCorner.handle.rect.left + preCorner.handle.rect.width / 2,
    preCorner.handle.rect.top + preCorner.handle.rect.height / 2,
    2000,
    2000,
    { steps: 6 },
  )
  const shrunkResize = await setInnerViewportSize(client, cdpPort, resizeState, 900, 640, { tolerance: 2 })
  assert(shrunkResize.ok === true, `failed to shrink viewport to 900x640: got ${shrunkResize.metrics.innerWidth}x${shrunkResize.metrics.innerHeight}`)
  await waitRafs(client, 4)
  const shrunkGeom = await getSettingsGeometry(client)
  const shrunkGaps = assertPanelWithinShellFormula(shrunkGeom.panel.rect, shrunkGeom.shell, 'shrunk 900x640')

  const expandedResize = await setInnerViewportSize(client, cdpPort, resizeState, 1280, 840, { tolerance: 2 })
  assert(expandedResize.ok === true, `failed to expand viewport back to 1280x840: got ${expandedResize.metrics.innerWidth}x${expandedResize.metrics.innerHeight}`)
  await waitRafs(client, 4)
  const expandedGeom = await getSettingsGeometry(client)
  const expandedGaps = assertPanelWithinShellFormula(expandedGeom.panel.rect, expandedGeom.shell, 'expanded 1280x840')

  // 2. Panel-only size change (account tab -> status bar renders outside .settings-pane).
  await selectSettingsSection(client, '账户')
  const preAccountDrag = await getSettingsGeometry(client)
  await dispatchMouseDrag(
    client,
    preAccountDrag.handle.rect.left + preAccountDrag.handle.rect.width / 2,
    preAccountDrag.handle.rect.top + preAccountDrag.handle.rect.height / 2,
    0,
    2000,
    { steps: 6 },
  )
  const beforeGrowth = await getSettingsGeometry(client)
  const submitted = await client.evaluate(`(() => {
    const btns = [...document.querySelectorAll('.settings-pane form button[type="submit"]')]
    const btn = btns.find((el) => (el.textContent ?? '').includes('更改密码'))
    if (!btn) return false
    btn.click()
    return true
  })()`)
  assert(submitted === true, 'account password submit button missing')
  const statusCheck = await waitFor('status bar visible outside .settings-pane', async () => {
    const info = await client.evaluate(`(() => {
      const status = document.querySelector('.settings-main-panel .status')
      const pane = document.querySelector('.settings-pane')
      return status ? { text: status.textContent ?? '', outsidePane: Boolean(pane && !pane.contains(status)) } : null
    })()`)
    return { ok: info !== null && info.text.length > 0, value: info }
  }, 5_000, 50)
  assert(statusCheck.outsidePane === true, 'expected <p className="status"> to render outside .settings-pane', statusCheck)
  await waitRafs(client, 4)
  const afterGrowth = await getSettingsGeometry(client)
  assert(afterGrowth.innerHeight === beforeGrowth.innerHeight, `window.innerHeight changed during panel-only growth (${beforeGrowth.innerHeight} -> ${afterGrowth.innerHeight})`)
  assert(afterGrowth.panel.rect.height > beforeGrowth.panel.rect.height, `panel height did not grow after status rendered (${beforeGrowth.panel.rect.height} -> ${afterGrowth.panel.rect.height})`)
  const growthGaps = assertPanelWithinShellFormula(afterGrowth.panel.rect, afterGrowth.shell, 'panel-only growth')

  // 3. 480px CSS viewport first-frame check.
  await selectSettingsSection(client, '模型')
  await closeSettingsViaButton(client)

  const vp480 = await setInnerViewportSize(client, cdpPort, resizeState, 1024, 480, { tolerance: 1 })
  assert(vp480.ok === true, `failed to shrink CSS viewport height to 480 (got ${vp480.metrics.innerWidth}x${vp480.metrics.innerHeight})`, vp480)
  const pre480ShellTop = await client.evaluate(`document.querySelector('.app-shell')?.getBoundingClientRect().top ?? null`)
  assert(pre480ShellTop === SHELL_TOP_EXPECTED, `at 480px viewport expected shell.top === ${SHELL_TOP_EXPECTED}, got ${String(pre480ShellTop)}`)

  await client.evaluate(`(() => {
    window.__firstFrameProbe = { done: false, first: null, settled: null }
    const capture = (el) => {
      const shell = document.querySelector('.app-shell')
      const b = el.getBoundingClientRect()
      const sb = shell.getBoundingClientRect()
      return {
        panelRect: { left: b.left, top: b.top, right: b.right, bottom: b.bottom, width: b.width, height: b.height },
        shellRect: { left: sb.left, top: sb.top, right: sb.right, bottom: sb.bottom, width: sb.width, height: sb.height },
        styleLeft: el.style.left,
        styleTop: el.style.top,
        ts: performance.now(),
      }
    }
    const obs = new MutationObserver(() => {
      const panel = document.querySelector('.settings-main-panel')
      if (!panel) return
      obs.disconnect()
      requestAnimationFrame(() => {
        window.__firstFrameProbe.first = capture(panel)
        let rem = 5
        const tick = () => {
          rem -= 1
          if (rem <= 0) {
            window.__firstFrameProbe.settled = capture(panel)
            window.__firstFrameProbe.done = true
          } else {
            requestAnimationFrame(tick)
          }
        }
        requestAnimationFrame(tick)
      })
    })
    obs.observe(document.body, { childList: true, subtree: true })
  })()`)

  await openSettingsViaButton(client)

  const probe = await waitFor('480px first-frame probe', async () => {
    const data = await client.evaluate(`window.__firstFrameProbe`)
    return { ok: data?.done === true, value: data }
  }, 10_000, 50)
  await client.evaluate(`delete window.__firstFrameProbe`)

  const firstFrameGaps = assertPanelWithinShellFormula(probe.first.panelRect, probe.first.shellRect, '480px first frame')
  const settledGaps = assertPanelWithinShellFormula(probe.settled.panelRect, probe.settled.shellRect, '480px settled')
  assert(
    Math.abs(probe.first.panelRect.top - probe.settled.panelRect.top) <= 1 &&
    Math.abs(probe.first.panelRect.left - probe.settled.panelRect.left) <= 1,
    '480px first-frame jumped between first rAF and settled frame',
    probe,
  )

  // Restore viewport to 1280x840.
  const restoredVp = await setInnerViewportSize(client, cdpPort, resizeState, 1280, 840, { tolerance: 1 })
  assert(restoredVp.ok === true, `failed to restore viewport to 1280x840: got ${restoredVp.metrics.innerWidth}x${restoredVp.metrics.innerHeight}`)
  await waitRafs(client, 4)

  return {
    ok: true,
    shrunk: { viewport: shrunkResize.metrics, rect: shrunkGeom.panel.rect, gaps: shrunkGaps },
    expanded: { viewport: expandedResize.metrics, rect: expandedGeom.panel.rect, gaps: expandedGaps },
    panelOnlyGrowth: {
      innerHeightBefore: beforeGrowth.innerHeight,
      innerHeightAfter: afterGrowth.innerHeight,
      heightBefore: beforeGrowth.panel.rect.height,
      heightAfter: afterGrowth.panel.rect.height,
      deltaHeight: afterGrowth.panel.rect.height - beforeGrowth.panel.rect.height,
      statusOutsidePane: statusCheck.outsidePane,
      gaps: growthGaps,
    },
    viewport480FirstFrame: {
      viewport: vp480.metrics,
      resizeMethod: vp480.method,
      panelHeight: probe.first.panelRect.height,
      shellHeight: probe.first.shellRect.height,
      offsetY: probe.first.styleTop,
      first: probe.first,
      settled: probe.settled,
      firstFrameGaps,
      settledGaps,
      jumpTop: probe.settled.panelRect.top - probe.first.panelRect.top,
      jumpLeft: probe.settled.panelRect.left - probe.first.panelRect.left,
    },
  }
}

async function runScene6(client, outDir, screenshots) {
  await selectSettingsSection(client, '模型')
  await client.evaluate(`(() => {
    const pane = document.querySelector('.settings-pane')
    if (pane) pane.scrollTop = 0
  })()`)
  await waitRafs(client, 3)

  const modelMetrics = await client.evaluate(`(() => {
    const pane = document.querySelector('.settings-pane')
    const nav = document.querySelector('.settings-nav')
    const list = document.querySelector('.model-list')
    const paneRect = pane.getBoundingClientRect()
    const viewportRight = paneRect.left + pane.clientWidth
    const cards = [...document.querySelectorAll('.model-card')].map((card, index) => {
      const cr = card.getBoundingClientRect()
      const headDiv = card.querySelector('.model-card-head > div')
      const meta = card.querySelector('.model-card-meta')
      const hr = headDiv?.getBoundingClientRect() ?? null
      const mr = meta?.getBoundingClientRect() ?? null
      return {
        index,
        text: (meta?.textContent ?? '').slice(0, 120),
        cardRight: cr.right,
        cardWidth: cr.width,
        cardOverflow: cr.right > viewportRight + 1,
        headDivRight: hr?.right ?? null,
        headDivScrollW: headDiv?.scrollWidth ?? null,
        headDivClientW: headDiv?.clientWidth ?? null,
        headDivOverflowsCard: hr ? hr.right > cr.right + 0.5 : false,
        metaRight: mr?.right ?? null,
        metaScrollW: meta?.scrollWidth ?? null,
        metaClientW: meta?.clientWidth ?? null,
        metaOverflowsCard: mr ? mr.right > cr.right + 0.5 : false,
      }
    })
    window.__settingsPaneRef = pane
    return {
      paneRect: { left: paneRect.left, top: paneRect.top, right: paneRect.right, bottom: paneRect.bottom, width: paneRect.width, height: paneRect.height },
      clientWidth: pane.clientWidth,
      clientHeight: pane.clientHeight,
      scrollWidth: pane.scrollWidth,
      scrollHeight: pane.scrollHeight,
      scrollbarWidth: paneRect.width - pane.clientWidth,
      paddingRight: getComputedStyle(pane).paddingRight,
      scrollbarGutter: getComputedStyle(pane).scrollbarGutter,
      navWidth: nav.getBoundingClientRect().width,
      viewportRight,
      contentRight: list ? list.getBoundingClientRect().right : null,
      contentRightGap: list ? viewportRight - list.getBoundingClientRect().right : null,
      hasHorizontalOverflow: pane.scrollWidth > pane.clientWidth + 1,
      anyCardOverflow: cards.some((c) => c.cardOverflow || c.headDivOverflowsCard || c.metaOverflowsCard),
      cards,
    }
  })()`)

  assert(modelMetrics.scrollHeight > modelMetrics.clientHeight, 'model tab must overflow vertically', modelMetrics)
  assert(modelMetrics.scrollbarGutter === 'stable', `expected model .settings-pane scrollbarGutter === 'stable', got ${modelMetrics.scrollbarGutter}`, modelMetrics)
  assert(modelMetrics.paddingRight === '10px', `expected model .settings-pane paddingRight === '10px', got ${modelMetrics.paddingRight}`, modelMetrics)
  assert(modelMetrics.scrollbarWidth > 0, `expected classic non-overlay scrollbarWidth > 0, got ${modelMetrics.scrollbarWidth}`, modelMetrics)
  assert(Math.abs(modelMetrics.navWidth - 140) <= 1, `expected .settings-nav width === 140px, got ${modelMetrics.navWidth}`, modelMetrics)
  assert(modelMetrics.contentRightGap !== null && Math.abs(modelMetrics.contentRightGap - 10) <= 1, `expected contentRightGap === 10px, got ${String(modelMetrics.contentRightGap)}`, modelMetrics)
  assert(modelMetrics.hasHorizontalOverflow === false, `model tab has horizontal overflow (scrollWidth=${modelMetrics.scrollWidth} > clientWidth=${modelMetrics.clientWidth})`, modelMetrics)
  assert(modelMetrics.anyCardOverflow === false, 'one or more model cards overflowed horizontally', modelMetrics.cards)

  await capturePng(client, outDir, '02-settings-scrollbar-model.png', screenshots)

  await selectSettingsSection(client, '权限')

  const permMetrics = await client.evaluate(`(() => {
    const pane = document.querySelector('.settings-pane')
    const sameNode = pane === window.__settingsPaneRef
    delete window.__settingsPaneRef
    const paneRect = pane.getBoundingClientRect()
    const viewportRight = paneRect.left + pane.clientWidth
    const firstChild = pane.querySelector('.perm-pane')
    const cs = getComputedStyle(pane)
    return {
      sameNode,
      paneRect: { left: paneRect.left, top: paneRect.top, right: paneRect.right, bottom: paneRect.bottom, width: paneRect.width, height: paneRect.height },
      clientWidth: pane.clientWidth,
      clientHeight: pane.clientHeight,
      scrollWidth: pane.scrollWidth,
      scrollHeight: pane.scrollHeight,
      scrollbarWidth: paneRect.width - pane.clientWidth,
      paddingRight: cs.paddingRight,
      scrollbarGutter: cs.scrollbarGutter,
      viewportRight,
      contentRight: firstChild ? firstChild.getBoundingClientRect().right : null,
      contentRightGap: firstChild ? viewportRight - firstChild.getBoundingClientRect().right : null,
      hasHorizontalOverflow: pane.scrollWidth > pane.clientWidth + 1,
      overflowsVertically: pane.scrollHeight > pane.clientHeight,
    }
  })()`)

  assert(permMetrics.sameNode === true, 'switching tab replaced .settings-pane DOM node')
  assert(permMetrics.scrollbarGutter === 'stable', `expected permissions .settings-pane scrollbarGutter === 'stable', got ${permMetrics.scrollbarGutter}`, permMetrics)
  assert(permMetrics.paddingRight === '10px', `expected permissions .settings-pane paddingRight === '10px', got ${permMetrics.paddingRight}`, permMetrics)
  assert(permMetrics.scrollbarWidth > 0, `expected permissions scrollbarWidth > 0, got ${permMetrics.scrollbarWidth}`, permMetrics)
  assert(Math.abs(permMetrics.paneRect.width - modelMetrics.paneRect.width) <= 0.5, 'pane border-box width changed on tab switch', { modelMetrics, permMetrics })
  assert(Math.abs(permMetrics.paneRect.height - modelMetrics.paneRect.height) <= 0.5, 'pane border-box height changed on tab switch', { modelMetrics, permMetrics })
  assert(Math.abs(permMetrics.clientWidth - modelMetrics.clientWidth) <= 0.5, `pane clientWidth changed on tab switch (${modelMetrics.clientWidth} -> ${permMetrics.clientWidth})`, { modelMetrics, permMetrics })
  assert(Math.abs(permMetrics.viewportRight - modelMetrics.viewportRight) <= 1, `pane viewportRight changed on tab switch (${modelMetrics.viewportRight} -> ${permMetrics.viewportRight})`, { modelMetrics, permMetrics })
  assert(modelMetrics.contentRight !== null && permMetrics.contentRight !== null && Math.abs(permMetrics.contentRight - modelMetrics.contentRight) <= 1, `contentRight changed on tab switch (${String(modelMetrics.contentRight)} -> ${String(permMetrics.contentRight)})`, { modelMetrics, permMetrics })
  assert(permMetrics.contentRightGap !== null && Math.abs(permMetrics.contentRightGap - 10) <= 1, `permissions contentRightGap expected 10px, got ${String(permMetrics.contentRightGap)}`, permMetrics)
  assert(permMetrics.hasHorizontalOverflow === false, 'permissions tab has horizontal overflow', permMetrics)

  await capturePng(client, outDir, '03-settings-scrollbar-permissions.png', screenshots)

  return {
    ok: true,
    note: `model overflowsVertically=${modelMetrics.scrollHeight > modelMetrics.clientHeight} (${modelMetrics.scrollHeight}>${modelMetrics.clientHeight}); permissions overflowsVertically=${permMetrics.overflowsVertically} (${permMetrics.scrollHeight}>${permMetrics.clientHeight}) at ${modelMetrics.paneRect.height}px height`,
    model: {
      paneWidth: modelMetrics.paneRect.width,
      paneHeight: modelMetrics.paneRect.height,
      paneRight: modelMetrics.paneRect.right,
      clientWidth: modelMetrics.clientWidth,
      clientHeight: modelMetrics.clientHeight,
      scrollWidth: modelMetrics.scrollWidth,
      scrollHeight: modelMetrics.scrollHeight,
      overflowsVertically: modelMetrics.scrollHeight > modelMetrics.clientHeight,
      scrollbarWidth: modelMetrics.scrollbarWidth,
      paddingRight: modelMetrics.paddingRight,
      scrollbarGutter: modelMetrics.scrollbarGutter,
      navWidth: modelMetrics.navWidth,
      viewportRight: modelMetrics.viewportRight,
      contentRight: modelMetrics.contentRight,
      contentRightGap: modelMetrics.contentRightGap,
      hasHorizontalOverflow: modelMetrics.hasHorizontalOverflow,
      anyCardOverflow: modelMetrics.anyCardOverflow,
      firstCard: modelMetrics.cards[0],
    },
    permissions: permMetrics,
  }
}

async function runScene7(client, outDir, screenshots) {
  await selectSettingsSection(client, '模型')
  const clickedAdd = await client.evaluate(`(() => {
    const btns = [...document.querySelectorAll('.settings-pane > button')]
    const btn = btns.find((el) => (el.textContent ?? '').trim() === '添加模型')
    if (!btn) return false
    btn.scrollIntoView({ block: 'center' })
    btn.click()
    return true
  })()`)
  assert(clickedAdd === true, '添加模型 button missing on model tab')
  await waitFor('model form input', async () => {
    const ok = await client.evaluate(`document.querySelector('.model-form input') !== null`)
    return { ok: ok === true, value: ok }
  }, 5_000, 50)
  await waitRafs(client, 3)

  // Focus the immediately preceding focusable control, then reach .model-form input via real Tab keys.
  const seededFocus = await client.evaluate(`(() => {
    const input = document.querySelector('.model-form input')
    const cardBtns = [...document.querySelectorAll('.model-card button:not(:disabled)')]
    const prev = cardBtns[cardBtns.length - 1]
    if (!input || !prev) return false
    prev.scrollIntoView({ block: 'center' })
    prev.focus()
    return document.activeElement === prev
  })()`)
  assert(seededFocus === true, 'could not focus preceding .model-card button before Tabbing to .model-form input')

  let tabPressCount = 0
  let tabReached = false
  for (let step = 1; step <= 10; step += 1) {
    await client.call('Input.dispatchKeyEvent', {
      type: 'keyDown',
      key: 'Tab',
      code: 'Tab',
      windowsVirtualKeyCode: 9,
      nativeVirtualKeyCode: 9,
    })
    await client.call('Input.dispatchKeyEvent', {
      type: 'keyUp',
      key: 'Tab',
      code: 'Tab',
      windowsVirtualKeyCode: 9,
      nativeVirtualKeyCode: 9,
    })
    tabPressCount = step
    await waitRafs(client, 1)
    const isTarget = await client.evaluate(`document.activeElement === document.querySelector('.model-form input')`)
    if (isTarget === true) {
      tabReached = true
      break
    }
  }
  assert(tabReached === true, `real keyboard Tab did not reach .model-form input within ${tabPressCount} presses`)

  const focusInfo = await client.evaluate(`(() => {
    const pane = document.querySelector('.settings-pane')
    const input = document.querySelector('.model-form input')
    input.scrollIntoView({ block: 'center' })
    const pr = pane.getBoundingClientRect()
    const ir = input.getBoundingClientRect()
    const viewportRight = pr.left + pane.clientWidth
    const viewportBottom = pr.top + pane.clientHeight
    const cs = getComputedStyle(input)
    return {
      isActiveElement: document.activeElement === input,
      matchesFocus: input.matches(':focus'),
      boxShadow: cs.boxShadow,
      borderColor: cs.borderColor,
      inputRect: { left: ir.left, top: ir.top, right: ir.right, bottom: ir.bottom, width: ir.width, height: ir.height },
      paneRect: { left: pr.left, top: pr.top, right: pr.right, bottom: pr.bottom, width: pr.width, height: pr.height },
      viewportRight,
      viewportBottom,
      distances: {
        left: ir.left - pr.left,
        right: viewportRight - ir.right,
        top: ir.top - pr.top,
        bottom: viewportBottom - ir.bottom,
      },
      ringFitsLeft: ir.left - 3 >= pr.left - 0.5,
      ringFitsRight: ir.right + 3 <= viewportRight + 0.5,
    }
  })()`)

  assert(focusInfo.isActiveElement === true && focusInfo.matchesFocus === true, 'model form input did not receive focus', focusInfo)
  assert(focusInfo.boxShadow !== 'none', `expected visible focus ring boxShadow, got ${String(focusInfo.boxShadow)}`, focusInfo)
  assert(focusInfo.distances.right <= 12, `input is not near the right content edge (right gap=${focusInfo.distances.right.toFixed(2)}px)`, focusInfo)
  assert(focusInfo.ringFitsRight === true, `right 3px focus ring clipped (right gap=${focusInfo.distances.right.toFixed(2)}px)`, focusInfo)

  await capturePng(client, outDir, '04-settings-focus-ring.png', screenshots)

  await client.evaluate(`(() => {
    const btns = [...document.querySelectorAll('.model-form button[type="button"]')]
    btns.find((el) => (el.textContent ?? '').trim() === '取消')?.click()
  })()`)
  await waitRafs(client, 2)

  return { ok: true, tabPressCount, tabReached, focusInfo }
}

async function runScene8(client, outDir, screenshots) {
  await selectSettingsSection(client, '插件')
  await waitFor('enabled .market-switch', async () => {
    const state = await client.evaluate(`(() => {
      const sw = document.querySelector('.market-switch')
      return sw ? { present: true, disabled: sw.disabled } : { present: false }
    })()`)
    return { ok: state.present === true && state.disabled === false, value: state }
  }, 15_000, 200)
  await waitRafs(client, 3)

  // Drag panel to a clear non-zero offset.
  const preDrag = await getSettingsGeometry(client)
  await dispatchMouseDrag(
    client,
    preDrag.handle.rect.left + preDrag.handle.rect.width / 2,
    preDrag.handle.rect.top + preDrag.handle.rect.height / 2,
    140,
    50,
    { steps: 8 },
  )
  const panelBefore = await getSettingsGeometry(client)
  const movedX = panelBefore.panel.rect.left - preDrag.panel.rect.left
  const movedY = panelBefore.panel.rect.top - preDrag.panel.rect.top
  assert(Math.abs(movedX) >= 40 && Math.abs(movedY) >= 20, `panel was not dragged to a clear non-zero offset (dx=${movedX.toFixed(2)}, dy=${movedY.toFixed(2)})`)

  // Focus & click .market-switch using real mouse click so focus restoration matches user flow.
  const switchCenter = await client.evaluate(`(() => {
    const sw = document.querySelector('.market-switch')
    sw.scrollIntoView({ block: 'center' })
    const b = sw.getBoundingClientRect()
    return { x: b.left + b.width / 2, y: b.top + b.height / 2 }
  })()`)
  await client.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: switchCenter.x, y: switchCenter.y, button: 'none', buttons: 0 })
  await client.call('Input.dispatchMouseEvent', { type: 'mousePressed', x: switchCenter.x, y: switchCenter.y, button: 'left', buttons: 1, clickCount: 1 })
  await client.call('Input.dispatchMouseEvent', { type: 'mouseReleased', x: switchCenter.x, y: switchCenter.y, button: 'left', buttons: 0, clickCount: 1 })

  await waitFor('plugin confirm dialog open', async () => {
    const ok = await client.evaluate(`document.querySelector('.plugin-confirm-dialog') !== null`)
    return { ok: ok === true, value: ok }
  }, 5_000, 50)
  await waitRafs(client, 3)

  const confirmCheck = await client.evaluate(`(() => {
    const dialog = document.querySelector('.plugin-confirm-dialog')
    const overlay = dialog.closest('.settings-overlay')
    const mainOverlay = document.querySelector('.settings-main-overlay')
    const vw = window.innerWidth
    const vh = window.innerHeight
    const or = overlay.getBoundingClientRect()
    const dr = dialog.getBoundingClientRect()
    const cornerHit = (x, y) => {
      const el = document.elementFromPoint(x, y)
      return {
        x,
        y,
        hitsConfirmOverlay: Boolean(el && (el === overlay || overlay.contains(el)) && el !== mainOverlay),
        className: typeof el?.className === 'string' ? el.className : '',
      }
    }
    const btns = [...dialog.querySelectorAll('button')]
    const btnHit = (label) => {
      const b = btns.find((el) => (el.textContent ?? '').trim() === label)
      if (!b) return { found: false }
      const r = b.getBoundingClientRect()
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
      return { found: true, hittable: hit === b || b.contains(hit), disabled: b.disabled }
    }
    return {
      vw,
      vh,
      overlayRect: { left: or.left, top: or.top, right: or.right, bottom: or.bottom, width: or.width, height: or.height },
      dialogRect: { left: dr.left, top: dr.top, right: dr.right, bottom: dr.bottom, width: dr.width, height: dr.height },
      centerDeltaX: Math.abs((dr.left + dr.width / 2) - vw / 2),
      centerDeltaY: Math.abs((dr.top + dr.height / 2) - vh / 2),
      corners: [
        cornerHit(2, 2),
        cornerHit(vw - 2, 2),
        cornerHit(2, vh - 2),
        cornerHit(vw - 2, vh - 2),
      ],
      cancelBtn: btnHit('取消'),
      confirmBtn: btnHit('保存并重启'),
    }
  })()`)

  assert(
    Math.abs(confirmCheck.overlayRect.left) <= 1 &&
    Math.abs(confirmCheck.overlayRect.top) <= 1 &&
    Math.abs(confirmCheck.overlayRect.width - confirmCheck.vw) <= 1 &&
    Math.abs(confirmCheck.overlayRect.height - confirmCheck.vh) <= 1,
    'confirm dialog overlay does not cover full viewport',
    confirmCheck,
  )
  for (const corner of confirmCheck.corners) {
    assert(corner.hitsConfirmOverlay === true, `viewport corner (${corner.x},${corner.y}) did not hit confirm overlay`, corner)
  }
  assert(confirmCheck.centerDeltaX <= 4 && confirmCheck.centerDeltaY <= 4, 'confirm dialog is not centered in viewport', confirmCheck)
  assert(confirmCheck.cancelBtn.found && confirmCheck.cancelBtn.hittable, '取消 button not hittable', confirmCheck.cancelBtn)
  assert(confirmCheck.confirmBtn.found && confirmCheck.confirmBtn.hittable, '保存并重启 button not hittable', confirmCheck.confirmBtn)

  await capturePng(client, outDir, '05-settings-confirm-dialog-dragged.png', screenshots)

  // Press Escape — must close ONLY PluginConfirmDialog, never Settings, preserving offset & focus.
  await sendEscape(client)
  await waitFor('plugin confirm dialog closed', async () => {
    const gone = await client.evaluate(`document.querySelector('.plugin-confirm-dialog') === null`)
    return { ok: gone === true, value: gone }
  }, 5_000, 50)
  await waitRafs(client, 3)

  const afterEsc = await client.evaluate(`(() => {
    const panel = document.querySelector('.settings-main-panel')
    const sw = document.querySelector('.market-switch')
    const pr = panel?.getBoundingClientRect() ?? null
    return {
      confirmStillPresent: document.querySelector('.plugin-confirm-dialog') !== null,
      settingsStillOpen: panel !== null,
      styleLeft: panel?.style.left ?? null,
      styleTop: panel?.style.top ?? null,
      rect: pr ? { left: pr.left, top: pr.top, right: pr.right, bottom: pr.bottom } : null,
      focusOnSwitch: document.activeElement === sw,
      activeTag: document.activeElement?.tagName ?? null,
      activeClass: typeof document.activeElement?.className === 'string' ? document.activeElement.className : '',
    }
  })()`)

  assert(afterEsc.confirmStillPresent === false, 'confirm dialog remained open after Escape')
  assert(afterEsc.settingsStillOpen === true, 'main Settings closed on Escape when only confirm dialog should close')
  assert(
    Math.abs(afterEsc.rect.left - panelBefore.panel.rect.left) <= 1 &&
    Math.abs(afterEsc.rect.top - panelBefore.panel.rect.top) <= 1,
    'main Settings offset shifted after closing confirm dialog',
    { before: panelBefore.panel.rect, after: afterEsc.rect },
  )
  assert(afterEsc.focusOnSwitch === true, `focus not restored to .market-switch after Escape (active=${afterEsc.activeTag}.${afterEsc.activeClass})`, afterEsc)

  return {
    ok: true,
    panelOffsetBefore: { styleLeft: panelBefore.panel.styleLeft, styleTop: panelBefore.panel.styleTop, rect: panelBefore.panel.rect, movedX, movedY },
    confirmCheck,
    afterEsc,
  }
}

async function terminateProcess(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) {
    return { exited: true, forcedKill: false }
  }
  const signalTree = (sig) => {
    if (child.pid === undefined) return
    if (process.platform === 'win32') {
      execFileSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore' })
      return
    }
    try {
      process.kill(-child.pid, sig)
    } catch {
      try { child.kill(sig) } catch { /* already gone */ }
    }
  }
  let forcedKill = false
  try {
    signalTree('SIGTERM')
    if (process.platform === 'win32') forcedKill = true
  } catch { /* already gone */ }
  const deadline = Date.now() + 10_000
  while (child.exitCode === null && child.signalCode === null && Date.now() < deadline) {
    await delay(150)
  }
  if (child.exitCode === null && child.signalCode === null && process.platform !== 'win32') {
    forcedKill = true
    try { signalTree('SIGKILL') } catch { /* already gone */ }
    const killDeadline = Date.now() + 5_000
    while (child.exitCode === null && child.signalCode === null && Date.now() < killDeadline) {
      await delay(100)
    }
  }
  const exited = child.exitCode !== null || child.signalCode !== null
  return { exited, forcedKill }
}

async function main() {
  const options = parseArguments(process.argv.slice(2))
  mkdirSync(options.outDir, { recursive: true })

  const startedAt = new Date().toISOString()
  const screenshots = []
  const logBuffer = []
  const resizeState = { probed: false, mode: null, browserCdp: null, windowId: null, adaptationNote: 'not probed yet' }
  const facts = {
    schemaVersion: 1,
    outcome: 'PENDING',
    platform: osPlatform(),
    arch: osArch(),
    release: osRelease(),
    node: process.version,
    startedAt,
    finishedAt: null,
    preconditions: {},
    cdpAdaptations: {
      windowResize: 'not probed yet',
      postTouchCancel: 'stray mouseMoved + pane touch gesture because CDP rejects touchMove after touchCancel with -32602',
      mousePointerCancel: 'CDP Input.dispatchMouseEvent has no mouseCancel primitive and Spec §10.3 confirmed macOS Electron 44 window blur emits blur -> lostpointercapture rather than mouse pointercancel; real Chromium onPointerCancel is exercised via touchCancel in Scene 4 and mouse pointercancel is covered in jsdom (settings.spec.ts).',
      mouseLostCapture: 'not run yet',
    },
    knownPreexistingObservation: {
      location: 'dsh-plugin-huaanwork/src/client-huaanwork/styles.css:2504-2524',
      summary: '.model-card-head > div lacks min-width: 0; intentionally untouched per Spec §2.2 / §5.1 / §8.2.4 (synthetic 789px single-line URL overflows card width 437px and triggers horizontal scroll). Realistic local model entries used instead.',
    },
    knownPreexistingLeftFocusRingObservation: {
      location: 'dsh-plugin-huaanwork/src/client-huaanwork/styles.css:2212-2222',
      summary: '.settings-pane has pre-existing padding-left: 0 with overflow: auto, so distances.left = 0 and ringFitsLeft = false for the 3px outer box-shadow; intentionally untouched per Spec §5.2 (which adds only padding-right: 10px).',
    },
    checks: {},
    errors: [],
    isolatedCleanup: 'pending',
    visualReview: {
      status: 'PENDING_MANUAL_REVIEW',
      screenshots: [],
    },
  }

  let tempRoot
  let appProcess
  let appCdp
  let exitCode = 1
  let finalized = false

  const finalize = async (signalLabel) => {
    if (finalized) return
    finalized = true
    if (signalLabel) {
      facts.outcome = 'FAIL'
      facts.errors.push(`interrupted by signal ${signalLabel}`)
      exitCode = 1
    }
    try { appCdp?.close() } catch { /* best effort */ }
    try { resizeState.browserCdp?.close() } catch { /* best effort */ }
    const termResult = await terminateProcess(appProcess)
    facts.processTermination = termResult
    if (!termResult.exited) {
      facts.outcome = 'FAIL'
      facts.errors.push('Electron process did not exit cleanly after termination attempts')
      exitCode = 1
    }

    if (tempRoot !== undefined) {
      try {
        rmSync(tempRoot, { recursive: true, force: true })
        facts.isolatedCleanup = existsSync(tempRoot) ? `failed: tempRoot still exists ${tempRoot}` : 'removed'
      } catch (cleanupError) {
        const detail = cleanupError instanceof Error ? cleanupError.message : String(cleanupError)
        facts.isolatedCleanup = `failed: ${detail}`
        facts.errors.push(`isolated cleanup failed for ${tempRoot}: ${detail}`)
      }
    } else {
      facts.isolatedCleanup = 'not-created'
    }

    if (facts.isolatedCleanup.startsWith('failed:')) {
      facts.outcome = 'FAIL'
      exitCode = 1
    }

    facts.cdpAdaptations.windowResize = resizeState.adaptationNote
    if (facts.checks['titlebar-mouse-drag-and-cleanup']?.mouseLostCapture?.trigger === 'cdp-buttons0-mouseMoved') {
      facts.cdpAdaptations.mouseLostCapture = 'native CDP buttons:0 mouseMoved'
    }
    facts.finishedAt = new Date().toISOString()
    facts.visualReview = {
      status: 'PENDING_MANUAL_REVIEW',
      screenshots,
    }
    const factsPath = join(options.outDir, 'facts.json')
    writeFileSync(factsPath, `${JSON.stringify(facts, null, 2)}\n`, 'utf8')
    process.stdout.write(`[done] outcome=${facts.outcome} exitCode=${exitCode} facts=${factsPath}\n`)
    process.exitCode = exitCode
  }

  const onSignal = (sig) => {
    void finalize(sig).finally(() => process.exit(exitCode || 1))
  }
  process.once('SIGINT', onSignal)
  process.once('SIGTERM', onSignal)

  try {
    facts.preconditions.build = requireFreshBuild()
    facts.preconditions.electronNative = requireElectronNative()

    tempRoot = mkdtempSync(join(tmpdir(), 'huaanwork-settings-ui-'))
    const homeDir = join(tempRoot, 'dsh-home')
    const userDataDir = join(tempRoot, 'user-data')
    const workspaceDir = join(tempRoot, 'workspace')
    const unusedModelPort = await freePort()
    const localModelUrl = `http://127.0.0.1:${unusedModelPort}/v1`
    const profileMeta = await prepareIsolatedProfile({ homeDir, userDataDir, workspaceDir, localModelUrl })
    facts.preconditions.profile = {
      versions: profileMeta.versions,
      modelCount: profileMeta.modelCount,
      minHeightPatched: 480,
      unusedModelUrl: localModelUrl,
    }

    const cdpPort = await freePort()
    const launched = await launchElectron({ homeDir, userDataDir, cdpPort, logBuffer })
    appProcess = launched.child
    appCdp = await connectAppPage(cdpPort, options.timeout, launched.launchState, logBuffer)
    await ensureLoggedIn(appCdp)

    // Ensure initial viewport is 1280x840 CSS px cleanly.
    const initVp = await setInnerViewportSize(appCdp, cdpPort, resizeState, 1280, 840, { tolerance: 2 })
    assert(initVp.ok === true, `could not set initial viewport to 1280x840 (got ${initVp.metrics.innerWidth}x${initVp.metrics.innerHeight})`, initVp)
    await waitRafs(appCdp, 4)

    const scenes = [
      ['precondition-and-divider-isolation', () => runScene1(appCdp, options.outDir, screenshots)],
      ['column-drag-interrupted-by-settings', () => runScene2(appCdp)],
      ['titlebar-mouse-drag-and-cleanup', () => runScene3(appCdp)],
      ['real-touch-drag-and-cancel', () => runScene4(appCdp)],
      ['resize-panel-growth-and-480px-first-frame', () => runScene5(appCdp, cdpPort, resizeState)],
      ['scrollbar-geometry-and-tab-switch', () => runScene6(appCdp, options.outDir, screenshots)],
      ['right-edge-input-focus-ring', () => runScene7(appCdp, options.outDir, screenshots)],
      ['dragged-panel-and-market-confirm-dialog', () => runScene8(appCdp, options.outDir, screenshots)],
    ]

    for (const [id, fn] of scenes) {
      process.stdout.write(`[scene] ${id} ...\n`)
      const result = await fn()
      facts.checks[id] = result
      process.stdout.write(`[scene] ${id} PASS\n`)
    }

    const missing = CHECK_IDS.filter((id) => facts.checks[id]?.ok !== true)
    assert(missing.length === 0, `incomplete checks: ${missing.join(', ')}`)
    facts.outcome = 'PASS'
    exitCode = 0
  } catch (error) {
    if (error instanceof BlockedError) {
      facts.outcome = 'BLOCKED'
      facts.blocked = { cause: error.message, detail: error.detail }
      facts.errors.push(error.message)
      exitCode = 3
    } else {
      facts.outcome = 'FAIL'
      facts.errors.push(String(error?.stack ?? error))
      if (error instanceof AssertionFailure && error.detail !== undefined) {
        facts.failureDetail = error.detail
      }
      if (logBuffer.length > 0) {
        facts.appLogTail = logBuffer.slice(-40)
      }
      exitCode = 1
    }
    process.stderr.write(`[${facts.outcome}] ${error instanceof Error ? error.message : String(error)}\n`)
  } finally {
    process.removeListener('SIGINT', onSignal)
    process.removeListener('SIGTERM', onSignal)
    await finalize(null)
  }
}

const invokedPath = process.argv[1] === undefined ? undefined : pathToFileURL(resolve(process.argv[1])).href
if (invokedPath === import.meta.url) {
  await main()
}
