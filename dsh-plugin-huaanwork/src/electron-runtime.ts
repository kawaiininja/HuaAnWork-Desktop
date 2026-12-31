/** Electron implementation of the launcher-provided desktop runtime capability. */

import {
  app,
  BrowserWindow,
  dialog,
  nativeImage,
  nativeTheme,
  net,
  Notification,
  powerMonitor,
  powerSaveBlocker,
  session,
  shell,
  utilityProcess,
} from 'electron'
import type { WebContents } from 'electron'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, readdirSync } from 'node:fs'
import { rename, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { RemoteControlOffer, remoteControlOfferCopy } from './remote-control-offer.ts'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { Readable } from 'node:stream'
import { fileURLToPath } from 'node:url'
import { desktopTerminalStateDirectory, openDesktopTerminal } from './desktop-terminal.ts'
import { showDesktopMessageBox } from './desktop-dialog-window.ts'
import { packagedDependencyPath } from './packaged-runtime-path.ts'
import {
  authenticateRendererSession,
  ElectronShellGeneration,
  installRendererAccessHeader,
} from './electron-shell-generation.ts'
import { installArtifactFrameGuard, type ArtifactFrameGuard } from './artifact-frame-guard.ts'
import { artifactWindowOptions, artifactWindowUrl } from './artifact-window.ts'
import { isPlatformLoginDestination, type DesktopPlatformLoginRequest } from './platform-login.ts'
import { PLATFORM_LOGIN_TITLE, platformLoginUrl } from './platform-login-window.ts'
import type { DesktopOpenWorkspaceDelivery } from './launch-workspace-contract.ts'
import { electronPlatformStrategy, type ElectronPlatformStrategy } from './electron-platform.ts'
import type {
  ArtifactNativeCapability,
  DesktopNotification,
  DesktopLocale,
  DesktopPlatform,
  DesktopRuntime,
  DesktopShellSpec,
  DesktopTerminalSpec,
  DesktopThemeSource,
  DesktopTrayItem,
  DesktopTrayItemGroup,
  DesktopTrayItemRegistration,
  DesktopUpdateAdapter,
  KnowledgeNativeCapability,
  KnowledgePdfRenderInput,
  KnowledgePdfRenderedPage,
  KnowledgeVisionImageOutput,
  KnowledgeVisionScaleInput,
} from './runtime.ts'
import {
  computeScaledDimensions,
  installKnowledgeOffscreenGuards,
  KNOWLEDGE_OFFSCREEN_PARTITION,
  knowledgeOffscreenWindowOptions,
  KNOWLEDGE_OFFSCREEN_TIMEOUT_MS,
  KNOWLEDGE_VISION_MAX_EDGE_PX,
  readKnowledgeImageHeader,
  validateRenderPdfPagesInput,
  validateScaleImageInput,
} from './knowledge-offscreen.ts'
import type { ArtifactRef } from './client-huaanwork/rpc-types.ts'
import type { RendererBootReport } from './renderer-boot-contract.ts'
import type { OsObserverRuntime, SystemResumeRuntime } from './host-runtime-bridge.ts'
import type { OsActivityBatch, OsObserverStatus } from './huaanwork-host/skill-discovery/types.ts'
import {
  createOsObserverSupervisor,
  type OsObserverSupervisor,
  type OsWorkerProcess,
} from './os-observer/supervisor.ts'
import { resolveOsObserverWorkerPath } from './os-observer/worker-paths.ts'
import {
  openOsPermissionSettings as openSystemPermissionSettings,
  probeOsPermissions,
} from './os-observer/permissions.ts'
import {
  DesktopRendererHealthGate,
  type DesktopRendererHealthGateOptions,
  type RendererHealthFailureReason,
  type RendererHealthVerdict,
} from './renderer-health.ts'
import { formatDesktopExitCode, type DesktopLogger } from './desktop-logger.ts'
import { exportDesktopDiagnostics } from './diagnostic-export.ts'
import {
  desktopDiagnosticsPrivacyCopy,
  desktopLocaleFromLanguageTag,
  desktopRestartConfirmationCopy,
  desktopTrayLabel,
  rendererRecoveryCopy,
} from './tray-locale.ts'
import {
  desktopUpdateFilename,
  downloadDesktopUpdate,
  pendingDesktopUpdateArtifact,
  recordDesktopUpdateArtifact,
  resolveDesktopUpdateArtifact,
  type DesktopUpdateArtifact,
  type UpdateArtifactResponse,
} from './update-download.ts'
import { resolveUpdateOrigin, type UpdateCheckResult } from './update-checker.ts'
import type { DesktopInstallationId } from './desktop-installation-id.ts'
import { DESKTOP_RELEASE_CHANNEL } from './product-identity.ts'
import type { DesktopReleaseChannel } from './update-checker.ts'
import {
  type WindowsVolumeQuery,
} from './windows-volume-diagnostics.ts'
import { ElectronWorkspaceAdmission } from './workspace-admission.ts'
import { ProfileCreateWindow, type ProfileCreateWindowOptions } from './profile-create-window.ts'
import { desktopNativeCopy } from './native-dialog-copy.ts'
import {
  FileMainWindowStateStore,
  type MainWindowStateStore,
} from './main-window-state.ts'

/**
 * Read the desktop package version instead of Electron's development-app version.
 * @param moduleUrl - module below the package's `src` or `lib` directory.
 * @returns validated desktop product version.
 */
export function desktopProductVersion(moduleUrl: string = import.meta.url): string {
  const value: unknown = JSON.parse(readFileSync(new URL('../package.json', moduleUrl), 'utf8'))
  if (value === null || typeof value !== 'object' || typeof (value as { version?: unknown }).version !== 'string') {
    throw new Error('dsh-plugin-desktop: package.json has no product version')
  }
  return (value as { version: string }).version
}

/** Resolve the CommonJS preload emitted beside the Electron runtime bundle. */
export function desktopPreloadPath(moduleUrl: string = import.meta.url): string {
  return fileURLToPath(new URL('./preload.cjs', moduleUrl))
}

/** 离屏渲染页内桥的全局名;与 knowledge-offscreen-renderer.ts 的暴露名一致。 */
const KNOWLEDGE_OFFSCREEN_BRIDGE = 'globalThis.__huaanworkKnowledgeOffscreen'
/** 页内注入分片上限(3 MiB base64,落入计划的 2–4 MiB 区间):禁止整包 ~67 MB 塞入单次 executeJavaScript。 */
const KNOWLEDGE_OFFSCREEN_INJECTION_CHUNK_BASE64_LENGTH = 3 * 1024 * 1024
/** 视觉 JPEG 质量,与页内 canvas.toDataURL('image/jpeg', 0.85) 一致。 */
const KNOWLEDGE_VISION_JPEG_QUALITY = 85
const KNOWLEDGE_OFFSCREEN_FAILURE = 'knowledge-offscreen-render-failed'
const KNOWLEDGE_ABORTED = 'aborted'
const KNOWLEDGE_OFFSCREEN_TIMEOUT = 'knowledge-offscreen-timeout'

/** 页内渲染器 bundle 的构建产物定位:构建树取同目录;源码/Vitest 树回退包根 lib/。 */
export function knowledgeOffscreenRendererPath(moduleUrl: string = import.meta.url): string {
  const builtinUrl = new URL('./knowledge-offscreen-renderer.js', moduleUrl)
  if (existsSync(builtinUrl)) return fileURLToPath(builtinUrl)
  let directory = dirname(fileURLToPath(moduleUrl))
  for (let depth = 0; depth < 8; depth += 1) {
    if (existsSync(join(directory, 'package.json'))) {
      return join(directory, 'lib', 'knowledge-offscreen-renderer.js')
    }
    const parent = dirname(directory)
    if (parent === directory) break
    directory = parent
  }
  throw new Error('dsh-plugin-desktop: could not locate the knowledge offscreen renderer artifact')
}

interface KnowledgeOffscreenAssetPayload {
  readonly kind: 'cMapUrl' | 'standardFontDataUrl' | 'wasmUrl'
  readonly filename: string
  readonly base64: string
}

/**
 * 本地 pdfjs 离线资产清单:CMap、StandardFonts 与 JBIG2/OpenJPEG wasm 预读进内存,
 * 每次建窗时按有界批次注入页内字典(`useWorkerFetch: false` 的唯一取数入口)。
 * `qcms_bg.wasm` 不注入:该路径下 pdfjs `QCMS.setOptions` 直接禁用 wasm 色彩管理
 * (hy4-2-N-5),只有 jbig2/openjpeg 会经 `FetchBinaryData` 工厂取数。
 */
const KNOWLEDGE_OFFSCREEN_ASSET_SOURCES: ReadonlyArray<{
  readonly kind: KnowledgeOffscreenAssetPayload['kind']
  readonly directory: string
  readonly allow: (filename: string) => boolean
}> = [
  { kind: 'cMapUrl', directory: 'cmaps', allow: filename => filename.endsWith('.bcmap') },
  { kind: 'standardFontDataUrl', directory: 'standard_fonts', allow: filename => filename.endsWith('.pfb') || filename.endsWith('.ttf') },
  { kind: 'wasmUrl', directory: 'wasm', allow: filename => filename === 'jbig2.wasm' || filename === 'openjpeg.wasm' },
]

/** 从本地 node_modules/pdfjs-dist 预读全部必需离线资产(base64 供页内注入)。 */
function loadKnowledgeOffscreenAssets(): readonly KnowledgeOffscreenAssetPayload[] {
  const packageRoot = dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'))
  const assets: KnowledgeOffscreenAssetPayload[] = []
  for (const source of KNOWLEDGE_OFFSCREEN_ASSET_SOURCES) {
    const directory = join(packageRoot, source.directory)
    for (const filename of readdirSync(directory).sort()) {
      if (!source.allow(filename)) continue
      assets.push({ kind: source.kind, filename, base64: readFileSync(join(directory, filename)).toString('base64') })
    }
  }
  return assets
}

/** 把资产列表压成每次 executeJavaScript ≤ 3 MiB base64 的有界批次。 */
function* batchKnowledgeOffscreenAssets(
  assets: readonly KnowledgeOffscreenAssetPayload[],
): Generator<readonly KnowledgeOffscreenAssetPayload[]> {
  let batch: KnowledgeOffscreenAssetPayload[] = []
  let size = 0
  for (const asset of assets) {
    if (batch.length > 0 && size + asset.base64.length > KNOWLEDGE_OFFSCREEN_INJECTION_CHUNK_BASE64_LENGTH) {
      yield batch
      batch = []
      size = 0
    }
    batch.push(asset)
    size += asset.base64.length
  }
  if (batch.length > 0) yield batch
}

/**
 * 按 4 字符对齐的 base64 边界流式切片（每片精确 ≤ 3 MiB），避免整包解码 Buffer
 * 与全量 chunk 数组同时驻留主进程堆。调用方须先经 validateRenderPdfPagesInput 校验。
 */
function* iterKnowledgeOffscreenPdfChunks(pdfBase64: string): Generator<string> {
  const chunkLength = KNOWLEDGE_OFFSCREEN_INJECTION_CHUNK_BASE64_LENGTH
    - (KNOWLEDGE_OFFSCREEN_INJECTION_CHUNK_BASE64_LENGTH % 4)
  for (let offset = 0; offset < pdfBase64.length; offset += chunkLength) {
    yield pdfBase64.slice(offset, offset + chunkLength)
  }
}

function requireImageBase64(value: unknown): string {
  if (typeof value !== 'string' || value.length === 0) throw new Error(KNOWLEDGE_OFFSCREEN_FAILURE)
  return value
}

function requirePixelDimension(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) throw new Error(KNOWLEDGE_OFFSCREEN_FAILURE)
  return value
}

/** 校验页内桥返回的渲染结果,坏形状绝不透传为 RPC 成功。 */
function parseKnowledgePdfRenderedPages(value: unknown): readonly KnowledgePdfRenderedPage[] {
  if (!Array.isArray(value) || value.length === 0) throw new Error(KNOWLEDGE_OFFSCREEN_FAILURE)
  return value.map((entry: unknown): KnowledgePdfRenderedPage => {
    if (entry === null || typeof entry !== 'object') throw new Error(KNOWLEDGE_OFFSCREEN_FAILURE)
    const page = entry as Record<string, unknown>
    if (page.mimeType !== 'image/jpeg') throw new Error(KNOWLEDGE_OFFSCREEN_FAILURE)
    return {
      page: requirePixelDimension(page.page),
      imageBase64: requireImageBase64(page.imageBase64),
      mimeType: 'image/jpeg',
      width: requirePixelDimension(page.width),
      height: requirePixelDimension(page.height),
    }
  })
}

/** 校验页内桥返回的缩放结果。 */
function parseKnowledgeScaledImage(value: unknown): KnowledgeVisionImageOutput {
  if (value === null || typeof value !== 'object') throw new Error(KNOWLEDGE_OFFSCREEN_FAILURE)
  const entry = value as Record<string, unknown>
  if (entry.mimeType !== 'image/jpeg' && entry.mimeType !== 'image/png') throw new Error(KNOWLEDGE_OFFSCREEN_FAILURE)
  return {
    imageBase64: requireImageBase64(entry.imageBase64),
    mimeType: entry.mimeType,
    width: requirePixelDimension(entry.width),
    height: requirePixelDimension(entry.height),
  }
}

const PRODUCT_VERSION = desktopProductVersion()

/** Main-process deadline for one Renderer generation to settle its client Loader. */
export const RENDERER_BOOT_TIMEOUT_MS = 30_000
const OS_PERMISSION_RECHECK_DEBOUNCE_MS = 250

/** HTTP statuses whose Response must be constructed without a body stream. */
const NULL_BODY_STATUSES = new Set([204, 205, 304])

/**
 * Download-request adapter over Electron `net.request`. `net.fetch` cannot
 * supply the HTTPS check: its Response carries an empty `url` (a
 * documented Electron limitation), so redirects are followed here and the
 * settled URL is reported alongside the response for validation.
 */
export function requestDesktopArtifact(url: string, init: RequestInit): Promise<UpdateArtifactResponse> {
  return new Promise((resolve, reject) => {
    const request = net.request({ url, method: 'GET', redirect: 'manual' })
    let finalUrl = url
    let settled = false
    const headers = new Headers(init.headers)
    // Approximates the fetch `cache: 'no-store` intent over the Chromium net stack.
    headers.set('cache-control', 'no-cache')
    headers.forEach((value, key) => { request.setHeader(key, value) })
    request.on('redirect', (_status, _method, redirectUrl) => {
      finalUrl = redirectUrl
      request.followRedirect()
    })
    request.on('response', incoming => {
      if (settled) return
      settled = true
      const status = incoming.statusCode
      if (status === undefined) {
        reject(new Error('dsh-plugin-desktop: the update download response carried no HTTP status.'))
        return
      }
      const headers = new Headers()
      for (const [key, value] of Object.entries(incoming.headers)) {
        for (const item of Array.isArray(value) ? value : [value]) headers.append(key, item)
      }
      try {
        resolve({
          // Constructing a Response with a body throws synchronously for
          // null-body statuses (204/205/304), and a synchronous throw inside
          // this event callback would escape the Promise and crash the main
          // process, so those statuses resolve without a body stream and any
          // construction failure rejects instead.
          response: new Response(
            NULL_BODY_STATUSES.has(status)
              ? null
              : Readable.toWeb(incoming as unknown as Readable) as unknown as ReadableStream<Uint8Array>,
            { status, headers },
          ),
          finalUrl,
        })
      } catch (cause) {
        reject(cause instanceof Error ? cause : new Error(String(cause)))
      }
    })
    request.on('abort', () => {
      if (settled) return
      settled = true
      // ClientRequest.abort() emits 'abort', not 'error', so without this
      // handler a pre-response cancellation would leave the promise pending.
      reject(init.signal instanceof AbortSignal && init.signal.reason !== undefined
        ? init.signal.reason
        : new DOMException('The operation was aborted', 'AbortError'))
    })
    request.on('error', cause => {
      if (settled) return
      settled = true
      reject(cause)
    })
    const signal = init.signal
    if (signal instanceof AbortSignal) {
      if (signal.aborted) {
        request.abort()
        return
      }
      signal.addEventListener('abort', () => { request.abort() }, { once: true })
    }
    request.end()
  })
}

/** Native adapter used by the DSH Desktop launcher and owned by its Cordis shell plugin. */
export class ElectronDesktopRuntime implements DesktopRuntime, ArtifactNativeCapability, KnowledgeNativeCapability, SystemResumeRuntime, OsObserverRuntime {
  setupOnboarding?: import('./setup-onboarding-bridge.ts').DesktopOnboardingBridge
  readonly platform: DesktopPlatform
  private readonly platformStrategy: ElectronPlatformStrategy
  readonly updates: DesktopUpdateAdapter

  private generation: ElectronShellGeneration | undefined
  private currentLocale: DesktopLocale = 'en'
  private scheduled: DesktopShellSpec | undefined
  private mountTask: Promise<void> | undefined
  private adoptingHostShell = false
  private activeShellDisposer: (() => Promise<void>) | undefined
  private shellDisposerBeforeAdoption: (() => Promise<void>) | undefined
  private shellThemeSourceToRestore: typeof nativeTheme.themeSource | undefined
  private quitting = false
  private readonly trayItems = new Map<symbol, DesktopTrayItem>()
  private terminalSpec: DesktopTerminalSpec | undefined
  private diagnosticExport: Promise<void> | undefined
  private readonly workspaceAdmission: ElectronWorkspaceAdmission
  private updateCleanupTask: Promise<void> | undefined
  private rendererHealthGate: DesktopRendererHealthGate | undefined
  private rendererBootHealthy = false
  private profileCreateWindow: ProfileCreateWindow | undefined
  private restartRequest: Promise<void> | undefined
  /** requestConfirmedRestart 的在途去重字段;确认后不清理(进程将进入 teardown)。 */
  private confirmedRestartRequest: Promise<boolean> | undefined
  /** powerSaveBlocker.start 返回的 id;未持有时为 undefined。重复 hold/release 幂等。 */
  private keepAwakeBlockerId: number | undefined
  private hostStoppedRecovery: Promise<void> | undefined
  private remoteOffer: RemoteControlOffer | undefined
  /** 单例全屏 Artifact 窗口;不存在时 Artifact surface 报 artifact-window-unavailable。 */
  private artifactWindow: BrowserWindow | undefined
  private artifactFrameGuard: ArtifactFrameGuard | undefined
  private removeArtifactAccessHeader: (() => void) | undefined
  /** 打开请求在实例内串行;不复用其他窗口的 listener 或模块级状态。 */
  private artifactOpenTask: Promise<void> = Promise.resolve()
  /** 视觉缩放/PDF 离屏渲染的串行队列;任一时刻至多一个离屏窗口存活。 */
  private knowledgeVisionTask: Promise<void> = Promise.resolve()
  private readonly knowledgeVisionControllers = new Set<AbortController>()
  private knowledgeOffscreenRelease: (() => Promise<void>) | undefined
  /** 本地 pdfjs 离线资产缓存(进程级;与用户文档数据无关,不跨任务携带页内内容)。 */
  private knowledgeOffscreenAssets: readonly KnowledgeOffscreenAssetPayload[] | undefined
  /** 页内渲染器 IIFE 源码缓存(进程级静态构建产物,与用户文档数据无关)。 */
  private knowledgeOffscreenRendererSource: string | undefined
  private readonly osActivityListeners = new Set<(batch: OsActivityBatch) => void>()
  private readonly osStatusListeners = new Set<(status: OsObserverStatus) => void>()
  private osPermissionRecheckTimer: ReturnType<typeof setTimeout> | undefined
  private osPermissionRecheckArmed = false
  private readonly onOsPermissionReactivation = (): void => {
    this.scheduleOsPermissionRecheck()
  }
  private readonly osObserverSupervisor: OsObserverSupervisor

  constructor(
    private readonly restart: (target?: 'recovery' | 'safe-mode') => Promise<void>,
    private readonly onRendererBoot: (report: RendererBootReport) => boolean | void = () => {},
    private readonly logger: DesktopLogger | undefined = undefined,
    workspaceVolumeQuery: WindowsVolumeQuery | undefined = undefined,
    private readonly mainWindowState: MainWindowStateStore = new FileMainWindowStateStore(app.getPath('userData')),
    installationId?: DesktopInstallationId,
  ) {
    this.platformStrategy = electronPlatformStrategy()
    this.platform = this.platformStrategy.platform
    const platformStrategy = this.platformStrategy
    this.workspaceAdmission = new ElectronWorkspaceAdmission({
      platform: this.platform,
      canPickDirectory: platformStrategy.canPickDirectory,
      locale: () => this.currentLocale,
      showOpenDialog: async options => this.generation === undefined
        ? await dialog.showOpenDialog(options)
        : await this.generation.showOpenDialog(options),
      showMessageBox: async options => await this.showDesktopMessageBox(options),
      logError: message => { this.logError(message) },
      ...(workspaceVolumeQuery === undefined ? {} : { volumeQuery: workspaceVolumeQuery }),
    })
    this.updates = {
      get isPackaged() { return app.isPackaged },
      get canDownload() { return app.isPackaged && platformStrategy.updateDownloadPlatform !== undefined },
      get currentVersion() { return PRODUCT_VERSION },
      get releaseChannel() { return DESKTOP_RELEASE_CHANNEL },
      get statePath() { return join(app.getPath('userData'), 'updates', 'state.json') },
      ...(installationId === undefined ? {} : { installationId }),
      request: (url, init) => net.fetch(url, init),
      confirmDownload: (version, channel) => this.confirmUpdateDownload(version, channel),
      showManualCheckResult: result => this.showManualUpdateCheckResult(result),
      downloadAndOpen: (version, signal, channel, installerSha256) => this.downloadAndOpenUpdate(version, signal, channel, installerSha256),
      notify: notification => { this.showNotification(notification) },
    }
    this.osObserverSupervisor = createOsObserverSupervisor({
      platform: process.platform,
      selfPid: process.pid,
      probePermissions: probeOsPermissions,
      fork: () =>
        utilityProcess.fork(resolveOsObserverWorkerPath(), [], {
          serviceName: 'huaanwork-os-observer',
        }) as unknown as OsWorkerProcess,
      onBatch: (batch) => {
        for (const fn of [...this.osActivityListeners]) fn(batch)
      },
      onDiagnostic: message => { this.logError(message) },
      onStatusChanged: (status) => {
        this.syncOsPermissionRecheckArming(status)
        for (const fn of [...this.osStatusListeners]) fn(status)
      },
    })
  }

  private armOsPermissionRecheck(): void {
    if (this.osPermissionRecheckArmed || this.quitting) return
    this.osPermissionRecheckArmed = true
    app.on('did-become-active', this.onOsPermissionReactivation)
    app.on('browser-window-focus', this.onOsPermissionReactivation)
  }

  private disarmOsPermissionRecheck(): void {
    if (this.osPermissionRecheckTimer !== undefined) {
      clearTimeout(this.osPermissionRecheckTimer)
      this.osPermissionRecheckTimer = undefined
    }
    if (!this.osPermissionRecheckArmed) return
    this.osPermissionRecheckArmed = false
    app.off('did-become-active', this.onOsPermissionReactivation)
    app.off('browser-window-focus', this.onOsPermissionReactivation)
  }

  private syncOsPermissionRecheckArming(status: OsObserverStatus): void {
    if (!this.quitting && status.platform === 'darwin' && status.state === 'permission-required') {
      this.armOsPermissionRecheck()
    } else {
      this.disarmOsPermissionRecheck()
    }
  }

  private scheduleOsPermissionRecheck(): void {
    if (this.quitting) return
    const current = this.osObserverSupervisor.getStatus()
    if (current.platform !== 'darwin' || current.state !== 'permission-required') {
      this.disarmOsPermissionRecheck()
      return
    }
    if (this.osPermissionRecheckTimer !== undefined) clearTimeout(this.osPermissionRecheckTimer)
    this.osPermissionRecheckTimer = setTimeout(() => {
      this.osPermissionRecheckTimer = undefined
      if (this.quitting) return
      void this.osObserverSupervisor.recheckPermissions()
        .then((next) => { this.syncOsPermissionRecheckArming(next) })
        .catch(() => { /* 被动复查异常绝不外溢成未处理拒绝 */ })
    }, OS_PERMISSION_RECHECK_DEBOUNCE_MS)
    this.osPermissionRecheckTimer.unref?.()
  }

  /** Log an Electron-scope error to the sink, falling back to stderr without a logger. */
  private logError(message: string): void {
    if (this.logger !== undefined) this.logger.error(message)
    else process.stderr.write(`${message}\n`)
  }

  /** @inheritdoc */
  get locale(): DesktopLocale {
    return this.currentLocale
  }

  /** Terminal failure class for the first Renderer boot report, when it failed. */
  get rendererBootFailureReason(): RendererHealthFailureReason | undefined {
    return this.rendererHealthGate?.failureReason
  }

  /** Arm the health gate immediately before the native shell starts loading. */
  beginRendererBootMonitoring(
    options: DesktopRendererHealthGateOptions,
    timeoutMs: number = RENDERER_BOOT_TIMEOUT_MS,
  ): Promise<RendererHealthVerdict> {
    if (this.rendererHealthGate !== undefined) {
      throw new Error('dsh-plugin-desktop: renderer boot monitoring already started')
    }
    const gate = new DesktopRendererHealthGate(options)
    this.rendererHealthGate = gate
    return gate.begin(timeoutMs).then((verdict) => {
      this.handleRendererBootVerdict(verdict.report)
      return verdict
    })
  }

  /** Stop a pending deadline while startup is being torn down for another failure. */
  stopRendererBootMonitoring(): void {
    this.rendererHealthGate?.stop()
  }

  /** Arm adoption before the old Host can dispose its native shell effect. */
  beginHostShellAdoption(): void {
    if (this.adoptingHostShell) throw new Error('dsh-plugin-desktop: Host shell adoption is already armed')
    if (this.generation === undefined || this.mountTask === undefined || this.scheduled === undefined) {
      throw new Error('dsh-plugin-desktop: Host shell adoption requires a mounted shell')
    }
    this.adoptingHostShell = true
    this.shellDisposerBeforeAdoption = this.activeShellDisposer
  }

  /** Prove the replacement Host actually adopted the shell before releasing its predecessor. */
  completeHostShellAdoption(): void {
    if (this.adoptingHostShell || this.activeShellDisposer === this.shellDisposerBeforeAdoption) {
      throw new Error('dsh-plugin-desktop: Host shell adoption did not complete')
    }
    this.shellDisposerBeforeAdoption = undefined
  }

  /** Abort arming without discarding the active shell owner or its final cleanup path. */
  cancelHostShellAdoption(): void {
    this.adoptingHostShell = false
    this.shellDisposerBeforeAdoption = undefined
  }

  /** @inheritdoc */
  schedule(spec: DesktopShellSpec): () => Promise<void> {
    if (this.adoptingHostShell) return this.adoptHostShell(spec)
    if (this.scheduled !== undefined || this.mountTask !== undefined) {
      throw new Error('dsh-plugin-desktop: a native shell generation is already registered')
    }
    this.shellThemeSourceToRestore = nativeTheme.themeSource
    this.scheduled = spec
    return this.createShellDisposer(spec)
  }

  private adoptHostShell(spec: DesktopShellSpec): () => Promise<void> {
    const current = this.scheduled
    const generation = this.generation
    if (current === undefined || generation === undefined || this.mountTask === undefined) {
      throw new Error('dsh-plugin-desktop: Host shell adoption requires a mounted shell')
    }
    const sameOrigin = new URL(current.url).origin === new URL(spec.url).origin
    const sameHeader = current.rendererAccessHeader.name === spec.rendererAccessHeader.name
      && current.rendererAccessHeader.value === spec.rendererAccessHeader.value
    if (!sameOrigin || !sameHeader) {
      throw new Error('dsh-plugin-desktop: Host restart changed the renderer origin or access header')
    }
    this.scheduled = spec
    generation.adoptSpec(spec)
    // Host handover must invalidate queued work as well as the old windows.
    this.releaseArtifactWindow()
    this.cancelKnowledgeVisionTasks()
    this.remoteOffer = this.createRemoteControlOffer(spec)
    if (this.platform !== 'linux') nativeTheme.themeSource = spec.readThemeSource()
    this.rebuildTrayMenu()
    this.rebuildApplicationMenu()
    this.adoptingHostShell = false
    return this.createShellDisposer(spec)
  }

  private createShellDisposer(spec: DesktopShellSpec): () => Promise<void> {
    let disposed = false
    const dispose = async (): Promise<void> => {
      // Adoption transfers the one real shell owner. Releasing an older Host
      // bridge afterwards must not destroy the generation adopted by its successor.
      if (disposed || this.activeShellDisposer !== dispose) return
      disposed = true
      this.cancelKnowledgeVisionTasks()
      this.disarmOsPermissionRecheck()
      try { await this.osObserverSupervisor.stop(150) } catch { /* 有界停机绝不阻塞窗口清理 */ }
      try {
        await this.mountTask
      } finally {
        try {
          this.profileCreateWindow?.close()
          this.profileCreateWindow = undefined
          this.releaseArtifactWindow()
          await this.generation?.release()
        } finally {
          this.generation = undefined
          this.mountTask = undefined
          this.remoteOffer = undefined
          if (this.activeShellDisposer === dispose) this.activeShellDisposer = undefined
          if (this.scheduled === spec) {
            if (this.platform !== 'linux' && this.shellThemeSourceToRestore !== undefined) {
              nativeTheme.themeSource = this.shellThemeSourceToRestore
            }
            this.scheduled = undefined
            this.shellThemeSourceToRestore = undefined
          }
        }
      }
    }
    this.activeShellDisposer = dispose
    return dispose
  }

  private createRemoteControlOffer(spec: DesktopShellSpec): RemoteControlOffer | undefined {
    if (!spec.readRemoteControl || !spec.enableRemoteControl) return undefined
    return new RemoteControlOffer({
      path: join(app.getPath('userData'), 'remote-control-offer-seen'),
      readEnabled: spec.readRemoteControl,
      enable: spec.enableRemoteControl,
      confirm: async copy => (await this.showDesktopMessageBox({
        type: 'question', title: copy.title, message: copy.message, detail: copy.detail,
        buttons: [copy.confirm, copy.cancel], defaultId: 1, cancelId: 1, noLink: true,
      })).response === 0,
      reportError: cause => this.logError(`Remote control notice: ${String(cause)}`),
    })
  }

  /** @inheritdoc */
  mountScheduled(beforeInteractive?: () => void): Promise<void> {
    const spec = this.scheduled
    if (spec === undefined) {
      return Promise.reject(new Error('dsh-plugin-desktop: the Cordis shell plugin did not register a window'))
    }
    if (this.mountTask === undefined) {
      this.setLocalePreference(spec.readLocalePreference())
      this.remoteOffer = this.createRemoteControlOffer(spec)
      const generation = new ElectronShellGeneration({
        platform: this.platformStrategy,
        spec,
        preloadPath: desktopPreloadPath(),
        pickDirectory: () => this.pickDirectory(),
        buildApplicationMenuItems: () => this.buildApplicationMenuItems(),
        isQuitting: () => this.quitting,
        buildTrayTemplate: () => this.buildTrayTemplate(this.scheduled ?? spec),
        stopRendererBootMonitoring: () => { this.stopRendererBootMonitoring() },
        abortRendererBootMonitoring: cause => { this.rendererHealthGate?.stop(cause) },
        failRendererBoot: error => { this.failRendererBoot('renderer-failed', error) },
        canRecoverRenderer: () => this.rendererBootHealthy,
        rendererRecoveryCopy: () => rendererRecoveryCopy[this.currentLocale],
        logError: message => { this.logError(message) },
        mainWindowState: this.mainWindowState,
        platformLoginTitle: () => PLATFORM_LOGIN_TITLE[this.currentLocale],
        setupOnboarding: this.setupOnboarding,
        chromeActions: {
          ...(this.remoteOffer ? { remoteControl: {
            read: () => this.remoteOffer?.read() ?? Promise.resolve({ enabled: false, seen: true }),
            open: async () => {
              const offer = this.remoteOffer
              if (offer === undefined) return
              try { await offer.open(this.locale) }
              catch (cause) {
                this.logError(`Remote control activation failed: ${String(cause)}`)
                const copy = remoteControlOfferCopy[this.locale]
                await this.showDesktopMessageBox({ type: 'error', title: copy.failed, message: copy.failed, detail: copy.retry })
              }
            },
          } } : {}),
          locale: () => this.locale,
          version: PRODUCT_VERSION,
          openTerminal: () => { this.openTerminal() },
          restart: () => this.requestRestart(),
          restartToRecovery: () => this.requestRecoveryRestart(),
          reload: () => { this.reloadRenderer() },
          developerTools: () => { this.toggleDeveloperTools() },
          exportDiagnostics: () => this.exportDiagnostics(),
          checkForUpdates: async () => {
            const command = [...this.trayItems.values()].find(item => item.id === 'check-for-updates')
            if (command === undefined || command.enabled?.() === false) throw new Error('Desktop update check is unavailable')
            await command.invoke()
          },
        },
      })
      this.generation = generation
      this.mountTask = generation.mount(beforeInteractive).then(() => {
        this.rendererHealthGate?.acceptNativeMount()
        void this.offerUpdateArtifactCleanup().catch((cause: unknown) => {
          this.logError(`dsh-plugin-desktop: failed to resolve update installer cleanup: ${cause instanceof Error ? cause.message : String(cause)}`)
        })
      }).catch((cause: unknown) => {
        if (this.generation === generation) this.generation = undefined
        throw cause
      })
    }
    return this.mountTask
  }

  /** @inheritdoc */
  show(): void {
    this.generation?.show()
  }

  /** @inheritdoc */
  notifyAttention(notification: DesktopNotification): void {
    this.generation?.notifyAttention(notification)
  }

  /** @inheritdoc */
  platformLogin(request: DesktopPlatformLoginRequest): void {
    if (this.quitting) return
    if (request.action === 'close') {
      this.generation?.closePlatformLogin()
      if (request.focus) this.show()
      return
    }
    if (!isPlatformLoginDestination(request.url)) {
      this.logError('dsh-plugin-desktop: refused a platform sign-in page outside HTTPS or loopback HTTP')
      return
    }
    const url = platformLoginUrl(request.url, nativeTheme.shouldUseDarkColors)
    // A system browser reaches the Host's loopback callback only while browser access is on;
    // otherwise the built-in window replays the callback with the renderer's credentials.
    if (request.external) {
      void shell.openExternal(url).catch((cause: unknown) => {
        this.logError(`dsh-plugin-desktop: failed to open the platform sign-in page: ${cause instanceof Error ? cause.message : String(cause)}`)
      })
      return
    }
    this.generation?.openPlatformLogin(url)
  }

  /** @inheritdoc */
  async pickDirectory(): Promise<string | null> {
    return await this.workspaceAdmission.pickDirectory()
  }

  /** @inheritdoc */
  async validateDirectory(path: string): Promise<boolean> {
    return await this.workspaceAdmission.validateDirectory(path)
  }

  /**
   * Apply native policy to a folder named by a launch.
   *
   * Launch hand-offs stay off the Host runtime contract: the path is native
   * input that the main process already owns, and nothing in the Host needs to
   * be able to ask for it.
   * @param path - absolute folder the launch asked Desktop to open.
   * @returns whether the folder may be registered as a workspace.
   */
  async admitWorkspacePath(path: string): Promise<boolean> {
    return await this.workspaceAdmission.admitWorkspacePath(path)
  }

  /**
   * Hand one admitted launch folder to the mounted Host page.
   * @param path - absolute folder already admitted by native policy.
   * @returns how the page took the folder, or `'unavailable'` before a shell
   *   generation is mounted.
   */
  async openWorkspacePath(path: string): Promise<DesktopOpenWorkspaceDelivery | 'unavailable'> {
    const generation = this.generation
    if (generation === undefined) return 'unavailable'
    return await generation.openWorkspacePath(path)
  }

  /** @inheritdoc */
  openProfileCreateWindow(options: Omit<ProfileCreateWindowOptions, 'locale'>): void {
    if (this.profileCreateWindow === undefined) {
      this.profileCreateWindow = new ProfileCreateWindow({
        ...options,
        locale: this.locale,
      })
    }
    this.profileCreateWindow.open()
  }

  /** @inheritdoc */
  registerTrayItem(item: DesktopTrayItem): DesktopTrayItemRegistration {
    const key = Symbol()
    this.trayItems.set(key, item)
    this.rebuildTrayMenu()
    this.rebuildApplicationMenu()
    let active = true
    return {
      refresh: () => {
        if (!active) return
        this.rebuildTrayMenu()
        this.rebuildApplicationMenu()
      },
      dispose: () => {
        if (!active) return
        active = false
        this.trayItems.delete(key)
        this.rebuildTrayMenu()
        this.rebuildApplicationMenu()
      },
    }
  }

  /**
   * Fix the profile identity before Cordis plugins can contribute terminal commands.
   * @param spec - launcher-resolved desktop profile and Harness home.
   */
  configureTerminal(spec: DesktopTerminalSpec): void {
    if (this.terminalSpec !== undefined) {
      throw new Error('dsh-plugin-desktop: terminal profile is already configured')
    }
    this.terminalSpec = { ...spec }
  }

  /** @inheritdoc */
  openTerminal(): void {
    try {
      const spec = this.terminalSpec
      if (spec === undefined) {
        throw new Error('dsh-plugin-desktop: terminal profile is not configured')
      }
      const electronVersion = process.versions.electron
      if (electronVersion === undefined) {
        throw new Error('dsh-plugin-desktop: terminal requires the Electron runtime version')
      }
      openDesktopTerminal({
        platform: this.platform,
        appExecutable: process.execPath,
        dshBootstrapPath: fileURLToPath(new URL('./desktop-cli.js', import.meta.url)),
        pnpmBinPath: packagedDependencyPath(import.meta.url, 'pnpm/bin/pnpm.mjs'),
        electronVersion,
        profileName: spec.profileName,
        productVersion: PRODUCT_VERSION,
        profileDir: spec.profileDir,
        homeDir: spec.homeDir,
        stateDir: desktopTerminalStateDirectory(app.getPath('userData'), spec.profileName),
        spawn,
        onLaunchError: cause => { this.reportTerminalLaunchError(cause) },
      })
    } catch (cause) {
      this.reportTerminalLaunchError(cause)
    }
  }

  /** @inheritdoc */
  reloadRenderer(): void {
    if (this.generation === undefined) {
      throw new Error('dsh-plugin-desktop: renderer reload requires an active shell generation')
    }
    this.generation.reloadRenderer()
  }

  /** @inheritdoc */
  toggleDeveloperTools(): void {
    if (this.generation === undefined) {
      throw new Error('dsh-plugin-desktop: Developer Tools require an active shell generation')
    }
    this.generation.toggleDeveloperTools()
  }

  /** @inheritdoc */
  exportDiagnostics(): Promise<void> {
    if (this.diagnosticExport !== undefined) return this.diagnosticExport
    const operation = this.performDiagnosticExport().finally(() => {
      if (this.diagnosticExport === operation) this.diagnosticExport = undefined
    })
    this.diagnosticExport = operation
    return operation
  }

  private async performDiagnosticExport(): Promise<void> {
    const copy = desktopDiagnosticsPrivacyCopy(this.locale)
    try {
      const confirmation = await this.showDesktopMessageBox({
        type: 'warning',
        title: copy.title,
        message: copy.message,
        detail: copy.detail,
        buttons: [copy.confirm, copy.cancel],
        defaultId: 1,
        cancelId: 1,
        noLink: true,
      })
      if (confirmation.response !== 0) return
      const path = await exportDesktopDiagnostics(app.getPath('userData'), {
        appVersion: PRODUCT_VERSION,
        crashDumpsDir: app.getPath('crashDumps'),
      })
      shell.showItemInFolder(path)
    } catch (cause) {
      this.reportDiagnosticExportError(cause)
    }
  }

  /** @inheritdoc */
  reportRendererBoot(report: RendererBootReport): void {
    this.rendererHealthGate?.report(report)
    this.generation?.reportRendererRecovery(report)
  }

  private handleRendererBootVerdict(report: RendererBootReport): void {
    this.rendererBootHealthy = report.status === 'healthy'
    if (report.status === 'failed') {
      const plugins = report.plugins.length === 0 ? 'Unknown client plugin' : report.plugins.join(', ')
      const error = report.error === undefined ? 'The client Loader did not provide an error message.' : report.error
      this.logError(`dsh-plugin-desktop: renderer boot failed (plugins: ${plugins}): ${error}`)
    }
    let handled = false
    try {
      handled = this.onRendererBoot(report) === true
    } catch (cause) {
      this.logError(`dsh-plugin-desktop: failed to persist renderer boot health: ${cause instanceof Error ? cause.message : String(cause)}`)
    }
    if (report.status === 'failed' && !handled) {
      void this.showRendererBootRecovery(report).catch((cause: unknown) => {
        this.logError(`dsh-plugin-desktop: failed to show plugin recovery: ${cause instanceof Error ? cause.message : String(cause)}`)
      })
    }
  }

  /** @inheritdoc */
  setLocalePreference(preference: DesktopLocale | undefined): void {
    const locale = preference ?? desktopLocaleFromLanguageTag(app.getLocale())
    if (locale === this.currentLocale) return
    this.currentLocale = locale
    this.rebuildTrayMenu()
    this.rebuildApplicationMenu()
  }

  /** @inheritdoc */
  setThemeSource(source: DesktopThemeSource): void {
    if (this.platform !== 'linux' && this.generation !== undefined) {
      nativeTheme.themeSource = source
    }
  }

  /** @inheritdoc */
  async requestRestart(): Promise<void> {
    if (this.quitting) return
    if (this.restartRequest !== undefined) return await this.restartRequest
    const request = this.confirmAndRestart('normal').finally(() => {
      if (this.restartRequest === request) this.restartRequest = undefined
    })
    this.restartRequest = request
    await request
  }

  /** @inheritdoc */
  async requestRecoveryRestart(): Promise<void> {
    if (this.quitting) return
    if (this.restartRequest !== undefined) return await this.restartRequest
    const request = this.confirmAndRestart('recovery').finally(() => {
      if (this.restartRequest === request) this.restartRequest = undefined
    })
    this.restartRequest = request
    await request
  }

  async requestSafeModeRestart(): Promise<void> {
    if (this.quitting) return
    if (this.restartRequest !== undefined) return await this.restartRequest
    const request = this.confirmAndRestart('safe-mode').finally(() => {
      if (this.restartRequest === request) this.restartRequest = undefined
    })
    this.restartRequest = request
    await request
  }

  private async confirmAndRestart(target: 'normal' | 'recovery' | 'safe-mode'): Promise<void> {
    if (await this.confirmRestartIntent(target)) await this.restart(target === 'normal' ? undefined : target)
  }

  /**
   * huaanwork workspace 切换专用(M3 评审 D2 修复):与 requestRestart 同一个
   * 原生确认框,但把用户裁决回传调用方——确认则先 resolve true(让 RPC 应答与
   * HTTP 响应先于 teardown 写出),下一拍才发起 relaunch;取消/退出中 resolve
   * false,不产生任何状态变更。确认后字段不再清除:teardown 期间的后续调用
   * 同答 true、不再弹框;relaunch 失败则清除字段允许重试。与 restartRequest
   * 互不去重:两类对话框并发需要「重启框挂起时再切工作区」,概率极低且各自语义
   * 独立,不为它耦合并发状态。
   */
  async requestConfirmedRestart(): Promise<boolean> {
    if (this.quitting) return false
    if (this.confirmedRestartRequest !== undefined) return await this.confirmedRestartRequest
    const request = this.confirmRestartIntent('normal')
    this.confirmedRestartRequest = request
    const confirmed = await request
    if (this.confirmedRestartRequest !== request) return confirmed
    if (!confirmed) {
      this.confirmedRestartRequest = undefined
      return false
    }
    setImmediate(() => {
      void this.restart(undefined).catch((cause: unknown) => {
        this.logError(`Confirmed restart failed: ${cause instanceof Error ? cause.message : String(cause)}`)
        if (this.confirmedRestartRequest === request) this.confirmedRestartRequest = undefined
      })
    })
    return true
  }

  /**
   * 保持唤醒(M4):hold=true 且当前未持有则 powerSaveBlocker.start('prevent-display-sleep');
   * hold=false 释放。重复调用幂等。不在 DesktopRuntime 上——Host 经 KeepAwakeRuntime 窄化。
   */
  async setKeepAwake(hold: boolean): Promise<void> {
    if (hold) {
      if (this.keepAwakeBlockerId !== undefined && powerSaveBlocker.isStarted(this.keepAwakeBlockerId)) return
      this.keepAwakeBlockerId = powerSaveBlocker.start('prevent-display-sleep')
      return
    }
    const id = this.keepAwakeBlockerId
    if (id === undefined) return
    this.keepAwakeBlockerId = undefined
    if (powerSaveBlocker.isStarted(id)) powerSaveBlocker.stop(id)
  }

  /**
   * 系统休眠恢复桥（R3-I3）：main 侧把 `powerMonitor` 的 `resume` 事件转成 Host
   * 窄接口回调。每次订阅绑定独立包装函数与 active 标志，重复取消是真正 no-op，
   * 不会误伤复用同一 `listener` 引用的其他订阅。
   */
  subscribeSystemResume(listener: () => void): () => void {
    let active = true
    const handler = (): void => {
      if (!active) return
      listener()
    }
    powerMonitor.on('resume', handler)
    return () => {
      if (!active) return
      active = false
      powerMonitor.off('resume', handler)
    }
  }

  /**
   * OS 活动订阅（窄接口 OsObserverRuntime）：每次订阅独立包装函数与 active 闩，
   * 幂等卸载只移除自身，不会误伤复用同一 listener 的其他订阅。
   */
  subscribeOsActivity(listener: (batch: OsActivityBatch) => void): () => void {
    let active = true
    const handler = (batch: OsActivityBatch): void => {
      if (!active) return
      listener(batch)
    }
    this.osActivityListeners.add(handler)
    return () => {
      if (!active) return
      active = false
      this.osActivityListeners.delete(handler)
    }
  }

  subscribeOsStatus(listener: (status: OsObserverStatus) => void): () => void {
    let active = true
    const handler = (status: OsObserverStatus): void => {
      if (!active) return
      listener(status)
    }
    this.osStatusListeners.add(handler)
    return () => {
      if (!active) return
      active = false
      this.osStatusListeners.delete(handler)
    }
  }

  getOsObserverStatus(): Promise<OsObserverStatus> {
    return Promise.resolve(this.osObserverSupervisor.getStatus())
  }

  async syncOsObserverState(input: { enabled: boolean; disclosureAcked: boolean }): Promise<OsObserverStatus> {
    // 防御性 quitting 守卫：prepareToQuit 时 Host 已 dispose 且同 tick app.exit，生产场景不可达；
    // 廉价兜底避免退出窗口内再驱动 supervisor 启停（非修复可达缺陷）。
    if (this.quitting) return this.osObserverSupervisor.getStatus()
    try {
      return await this.osObserverSupervisor.syncState(input)
    } finally {
      this.syncOsPermissionRecheckArming(this.osObserverSupervisor.getStatus())
    }
  }

  openOsPermissionSettings(): Promise<{ opened: boolean; detail?: string }> {
    return openSystemPermissionSettings(process.platform)
  }

  /** 弹原生重启确认框,只回传用户裁决;是否/何时 restart 由调用方决定。 */
  private async confirmRestartIntent(target: 'normal' | 'recovery' | 'safe-mode'): Promise<boolean> {
    const copy = desktopRestartConfirmationCopy(this.currentLocale, target)
    const options: Electron.MessageBoxOptions = {
      type: 'question',
      title: copy.title,
      message: copy.message,
      detail: copy.detail,
      buttons: [copy.confirm, copy.cancel],
      defaultId: 1,
      cancelId: 1,
      noLink: true,
    }
    const result = await this.showDesktopMessageBox(options)
    return result.response === 0
  }

  /** @inheritdoc */
  async openArtifactFullscreen(target: ArtifactRef): Promise<void> {
    // 同一实例内串行:失败不阻塞后续请求。
    const task = this.artifactOpenTask.then(
      () => this.openArtifactFullscreenNow(target),
      () => this.openArtifactFullscreenNow(target),
    )
    this.artifactOpenTask = task.then(() => undefined, () => undefined)
    await task
  }

  private async openArtifactFullscreenNow(target: ArtifactRef): Promise<void> {
    const spec = this.scheduled
    if (spec === undefined) throw new Error('artifact-window-unavailable')
    const origin = new URL(spec.url).origin
    let window = this.artifactWindow
    if (window === undefined || window.isDestroyed()) {
      this.artifactWindow = undefined
      // 独占非持久 partition 只在建窗时生成;复用同一 WebContents 时 session 随窗口生命周期不变。
      const partition = `huaanwork-artifact-${randomUUID()}`
      window = new BrowserWindow(artifactWindowOptions(spec, target, partition))
      this.artifactWindow = window
      this.artifactFrameGuard = installArtifactFrameGuard(window.webContents)
      this.configureArtifactWindow(window, origin)
      window.on('closed', () => {
        // 用户关闭也走同一幂等释放路径;主窗口 listener 不受影响。
        this.releaseArtifactWindow()
      })
    }
    const contents: WebContents = window.webContents
    try {
      // about:blank 不需要服务端鉴权:先撤下旧内容,再替换本窗口自己的 header listener。
      await contents.loadURL('about:blank')
      const removePrevious = this.removeArtifactAccessHeader
      this.removeArtifactAccessHeader = undefined
      removePrevious?.()
      await authenticateRendererSession(contents, spec)
      this.removeArtifactAccessHeader = installRendererAccessHeader(
        contents,
        origin,
        spec.rendererAccessHeader,
      )
      await contents.loadURL(artifactWindowUrl(spec, target))
      window.focus()
    } catch (error) {
      this.releaseArtifactWindow()
      throw error
    }
  }

  /** 与主窗口相同的顶层同源导航约束与安全外链策略;不创建第二个应用窗口。 */
  private configureArtifactWindow(window: BrowserWindow, origin: string): void {
    const contents = window.webContents
    const sameOrigin = (url: string): boolean => {
      try {
        return new URL(url).origin === origin
      } catch {
        return false
      }
    }
    contents.on('will-navigate', (event: Electron.Event, url: string) => {
      if (!sameOrigin(url)) event.preventDefault()
    })
    contents.on('will-redirect', (
      event: Electron.Event,
      url: string,
      _isInPlace: boolean,
      isMainFrame: boolean,
    ) => {
      if (isMainFrame && !sameOrigin(url)) event.preventDefault()
    })
    contents.setWindowOpenHandler(({ url }) => {
      try {
        const target = new URL(url)
        if (target.protocol === 'https:' || target.protocol === 'http:' || target.protocol === 'mailto:') {
          void shell.openExternal(target.href).catch((cause: unknown) => {
            this.logError(`dsh-plugin-desktop: failed to open external link: ${cause instanceof Error ? cause.message : String(cause)}`)
          })
        }
      } catch {
        // A malformed target is denied by the same result.
      }
      return { action: 'deny' }
    })
  }

  /**
   * 关闭/移交/退出共用的幂等释放:撤下本窗口的 header listener、frame 防护与窗口。
   * 只触碰 Artifact 窗口自身;主窗口的 listener 与 RPC 保持有效。
   */
  private releaseArtifactWindow(): void {
    const window = this.artifactWindow
    this.artifactWindow = undefined
    const guard = this.artifactFrameGuard
    this.artifactFrameGuard = undefined
    const removeAccessHeader = this.removeArtifactAccessHeader
    this.removeArtifactAccessHeader = undefined
    // session 级 listener 需要显式撤下;frame 防护随销毁的 WebContents 一起消失。
    removeAccessHeader?.()
    if (window === undefined || window.isDestroyed()) return
    guard?.dispose()
    window.destroy()
  }

  /** @inheritdoc */
  async prepareArtifactFrame(input: { surface: 'main' | 'artifact'; frameName: string }): Promise<void> {
    if (input.surface === 'artifact') {
      const window = this.artifactWindow
      const guard = this.artifactFrameGuard
      if (window === undefined || window.isDestroyed() || guard === undefined) {
        throw new Error('artifact-window-unavailable')
      }
      guard.registerEmptyFrame(input.frameName)
      return
    }
    const generation = this.generation
    if (generation === undefined) throw new Error('artifact-window-unavailable')
    generation.registerArtifactFrame(input.frameName)
  }

  /**
   * @inheritdoc
   *
   * 只定位不打开：路径的库内包含性（`realpath` 在 `sourceDir` 内）由 Host 路由
   * 校验后才调用这里，Electron 侧绝不 `shell.openPath` 文件内容。
   */
  async revealInFolder(path: string): Promise<void> {
    if (typeof path !== 'string' || path === '') throw new Error('knowledge-reveal-path-required')
    shell.showItemInFolder(path)
  }

  /**
   * @inheritdoc
   *
   * 优先走 `nativeImage`(PNG/JPEG 零窗口、零网络);`createFromBuffer` 解码为空
   * (典型为 WebP)时回退到同一零出网离屏画布桥,页内只用
   * `createImageBitmap(new Blob([...]))`,绝不 `img.src = dataUrl`。
   */
  async scaleImageForVision(
    input: KnowledgeVisionScaleInput,
    signal?: AbortSignal,
  ): Promise<KnowledgeVisionImageOutput> {
    const deadlineMs = Date.now() + KNOWLEDGE_OFFSCREEN_TIMEOUT_MS
    if (this.quitting || signal?.aborted) throw new Error(KNOWLEDGE_ABORTED)
    input = validateScaleImageInput(input)
    const maxEdgePx = input.maxEdgePx ?? KNOWLEDGE_VISION_MAX_EDGE_PX
    const bytes = Buffer.from(input.imageBase64, 'base64')
    const header = readKnowledgeImageHeader(bytes)
    if (header.mimeType !== input.mimeType) throw new Error('scaleImageForVision mimeType does not match the image header')
    if (Date.now() >= deadlineMs) throw new Error(KNOWLEDGE_OFFSCREEN_TIMEOUT)
    const image = nativeImage.createFromBuffer(bytes)
    if (Date.now() >= deadlineMs) throw new Error(KNOWLEDGE_OFFSCREEN_TIMEOUT)
    if (!image.isEmpty()) {
      const size = image.getSize()
      if (size.width * size.height !== header.width * header.height) throw new Error(KNOWLEDGE_OFFSCREEN_FAILURE)
      const scaled = computeScaledDimensions(size.width, size.height, maxEdgePx)
      const output = scaled.width === size.width && scaled.height === size.height
        ? image
        : image.resize({ width: scaled.width, height: scaled.height })
      // JPEG is opaque; preserve alpha in every other native format.
      const mimeType = header.mimeType === 'image/jpeg' ? 'image/jpeg' : 'image/png'
      const encoded = mimeType === 'image/jpeg' ? output.toJPEG(KNOWLEDGE_VISION_JPEG_QUALITY) : output.toPNG()
      // 原生编码失败会返回空缓冲;绝不带着非零宽高把空图交给模型(fail closed)。
      if (output.isEmpty() || encoded.byteLength === 0) throw new Error(KNOWLEDGE_OFFSCREEN_FAILURE)
      const imageBase64 = encoded.toString('base64')
      if (Date.now() >= deadlineMs) throw new Error(KNOWLEDGE_OFFSCREEN_TIMEOUT)
      return { imageBase64, mimeType, width: scaled.width, height: scaled.height }
    }
    return await this.scheduleKnowledgeVisionTask(
      taskSignal => this.performKnowledgeImageScale(input, maxEdgePx, taskSignal),
      signal,
      deadlineMs,
    )
  }

  /**
   * @inheritdoc
   *
   * 每批新建并销毁一个沙箱离屏窗口（复用单一专用非持久 partition 以界定 Electron
   * ContextMap）；渲染完成/超时/中止/异常后立即销毁窗口并清空 session cache/storage,
   * 窗口与页内数据跨调用零复用。已知限制:50 页纯视觉且嵌图全败的最坏路径须 ≈17 批,
   * 每批重传整份 pdfBase64 并重解析——属累计 IPC/CPU 代价,不是峰值内存。
   */
  async renderPdfPages(
    input: KnowledgePdfRenderInput,
    signal?: AbortSignal,
  ): Promise<readonly KnowledgePdfRenderedPage[]> {
    if (this.quitting || signal?.aborted) throw new Error(KNOWLEDGE_ABORTED)
    const validated = validateRenderPdfPagesInput(input)
    const deadlineMs = Date.now() + (validated.timeoutMs ?? KNOWLEDGE_OFFSCREEN_TIMEOUT_MS)
    return await this.scheduleKnowledgeVisionTask(
      taskSignal => this.performKnowledgePdfRender(validated, taskSignal),
      signal,
      deadlineMs,
    )
  }

  /** 单批 PDF 离屏渲染:流式 3 MiB base64 分片注入、页内桥逐页出图。 */
  private async performKnowledgePdfRender(
    input: KnowledgePdfRenderInput,
    signal: AbortSignal,
  ): Promise<readonly KnowledgePdfRenderedPage[]> {
    const maxEdgePx = input.maxEdgePx ?? KNOWLEDGE_VISION_MAX_EDGE_PX
    const pages = [...input.pages]
    const assets = this.knowledgeOffscreenAssetsPayload()
    return await this.withKnowledgeOffscreenPage(signal, async contents => {
      // 按 4 字符对齐的 base64 切片流式推入,避免主进程额外滞留全量解码 Buffer 与全部分片数组。
      for (const chunk of iterKnowledgeOffscreenPdfChunks(input.pdfBase64)) {
        signal.throwIfAborted()
        await this.awaitKnowledgeOffscreenStep(
          contents.executeJavaScript(`${KNOWLEDGE_OFFSCREEN_BRIDGE}.pushPdfChunk(${JSON.stringify(chunk)})`),
          signal,
        )
      }
      for (const batch of batchKnowledgeOffscreenAssets(assets)) {
        signal.throwIfAborted()
        await this.awaitKnowledgeOffscreenStep(
          contents.executeJavaScript(`${KNOWLEDGE_OFFSCREEN_BRIDGE}.loadAssets(${JSON.stringify(batch)})`),
          signal,
        )
      }
      signal.throwIfAborted()
      const result: unknown = await this.awaitKnowledgeOffscreenStep(
        contents.executeJavaScript(
          `${KNOWLEDGE_OFFSCREEN_BRIDGE}.renderPdfPages(${JSON.stringify(pages)}, ${maxEdgePx})`,
        ),
        signal,
      )
      return parseKnowledgePdfRenderedPages(result)
    })
  }

  /** WebP 回退缩放:在零出网离屏页内用 createImageBitmap(Blob) + canvas 出图（保留 PNG alpha）。 */
  private async performKnowledgeImageScale(
    input: KnowledgeVisionScaleInput,
    maxEdgePx: number,
    signal: AbortSignal,
  ): Promise<KnowledgeVisionImageOutput> {
    return await this.withKnowledgeOffscreenPage(signal, async contents => {
      signal.throwIfAborted()
      const result: unknown = await this.awaitKnowledgeOffscreenStep(
        contents.executeJavaScript(
          `${KNOWLEDGE_OFFSCREEN_BRIDGE}.scaleImage(${JSON.stringify(input.imageBase64)}, ${JSON.stringify(input.mimeType)}, ${maxEdgePx})`,
        ),
        signal,
      )
      return parseKnowledgeScaledImage(result)
    })
  }

  /** 每次渲染/回退缩放新建一个复用专用非持久 partition 的沙箱离屏窗口;结束即销毁并清理缓存。 */
  private async withKnowledgeOffscreenPage<T>(
    signal: AbortSignal,
    work: (contents: WebContents) => Promise<T>,
  ): Promise<T> {
    signal.throwIfAborted()
    const partition = KNOWLEDGE_OFFSCREEN_PARTITION
    const offscreenSession = session.fromPartition(partition)
    const window = new BrowserWindow(knowledgeOffscreenWindowOptions(partition))
    let cleanup: Promise<void> | undefined
    let disposeGuards: (() => void) | undefined
    const release = (): Promise<void> => {
      if (cleanup !== undefined) return cleanup
      if (this.knowledgeOffscreenRelease === release) this.knowledgeOffscreenRelease = undefined
      const report = (cause: unknown): void => {
        this.logError(`dsh-plugin-desktop: failed to clean the knowledge vision session: ${cause instanceof Error ? cause.message : String(cause)}`)
      }
      // 先解绑导航监听再销毁窗口(对齐 releaseArtifactWindow):取消路径直接调 release(),
      // 若留到 finally 才解绑就会作用于已销毁的 WebContents。disposer 自身幂等。
      try { disposeGuards?.() } catch (cause) { report(cause) }
      try {
        if (!window.isDestroyed()) window.destroy()
      } catch (cause) { report(cause) }
      cleanup = (async () => {
        let timer: ReturnType<typeof setTimeout> | undefined
        try {
          // Independent cleanup attempts share 100 ms, leaving room in the one-second exit budget.
          await Promise.race([
            Promise.all([
              Promise.resolve().then(() => offscreenSession.clearCache()).catch(report),
              Promise.resolve().then(() => offscreenSession.clearStorageData()).catch(report),
            ]),
            new Promise<void>(resolve => { timer = setTimeout(resolve, 100) }),
          ])
        } finally {
          if (timer !== undefined) clearTimeout(timer)
        }
      })()
      return cleanup
    }
    this.knowledgeOffscreenRelease = release
    try {
      disposeGuards = installKnowledgeOffscreenGuards(offscreenSession, window.webContents)
      signal.throwIfAborted()
      try {
        // 真 Electron 探针已实测:无 filter 全取消守卫下 about:blank 仍可加载,
        // 故默认走这条顺序;若被取消(或悬挂于预算)则回退到窗口自带的默认
        // about:blank 文档直接注入——绝不给 onBeforeRequest 增加 scheme 白名单。
        await this.awaitKnowledgeOffscreenStep(window.webContents.loadURL('about:blank'), signal)
      } catch {
        // 中止会在下一行显式抛出;守卫取消/导航失败时默认文档仍可注入。
      }
      signal.throwIfAborted()
      const rendererSource = this.knowledgeOffscreenRendererPayload()
      await this.awaitKnowledgeOffscreenStep(window.webContents.executeJavaScript(rendererSource), signal)
      signal.throwIfAborted()
      return await work(window.webContents)
    } finally {
      await release()
    }
  }

  /** 与 signal/timeout 竞速的单步:中止时立即以 reason 结束,不等悬挂的页内调用。 */
  private async awaitKnowledgeOffscreenStep<T>(pending: Promise<T>, signal: AbortSignal): Promise<T> {
    signal.throwIfAborted()
    return await new Promise<T>((resolve, reject) => {
      const onAbort = (): void => {
        reject(signal.reason instanceof Error ? signal.reason : new Error(KNOWLEDGE_ABORTED))
      }
      signal.addEventListener('abort', onAbort, { once: true })
      pending.then(
        value => {
          signal.removeEventListener('abort', onAbort)
          resolve(value)
        },
        (error: unknown) => {
          signal.removeEventListener('abort', onAbort)
          reject(error)
        },
      )
    })
  }

  /**
   * 视觉任务的串行队列与预算闸门:入队前与轮到执行前都检查 abort;
   * 排队中被 abort/超时立即 reject 且绝不建窗;执行中 abort/超时经
   * 内部 AbortController 传播,由任务自身的 finally 完成销毁与清理。
   */
  private scheduleKnowledgeVisionTask<T>(
    work: (signal: AbortSignal) => Promise<T>,
    signal: AbortSignal | undefined,
    deadlineMs: number,
  ): Promise<T> {
    const abortedError = (): Error => new Error(KNOWLEDGE_ABORTED)
    if (this.quitting || signal?.aborted) return Promise.reject(abortedError())
    const controller = new AbortController()
    this.knowledgeVisionControllers.add(controller)
    const previous = this.knowledgeVisionTask
    return new Promise<T>((resolve, reject) => {
      let settled = false
      let started = false
      let timer: ReturnType<typeof setTimeout> | undefined
      const onAbort = (): void => { controller.abort(abortedError()) }
      const onTaskAbort = (): void => {
        if (!started) settle(() => { reject(controller.signal.reason) })
      }
      const timeout = (): void => { controller.abort(new Error(KNOWLEDGE_OFFSCREEN_TIMEOUT)) }
      const settle = (settleWith: () => void): void => {
        if (settled) return
        settled = true
        if (timer !== undefined) {
          clearTimeout(timer)
          timer = undefined
        }
        signal?.removeEventListener('abort', onAbort)
        controller.signal.removeEventListener('abort', onTaskAbort)
        this.knowledgeVisionControllers.delete(controller)
        settleWith()
      }
      controller.signal.addEventListener('abort', onTaskAbort, { once: true })
      const remaining = deadlineMs - Date.now()
      if (remaining <= 0) {
        timeout()
        return
      }
      timer = setTimeout(timeout, remaining)
      signal?.addEventListener('abort', onAbort, { once: true })
      const queued = previous.then(async () => {
        started = true
        if (settled || this.quitting || controller.signal.aborted) throw abortedError()
        if (Date.now() >= deadlineMs) throw new Error(KNOWLEDGE_OFFSCREEN_TIMEOUT)
        return await work(controller.signal)
      })
      this.knowledgeVisionTask = queued.then(() => undefined, () => undefined)
      queued.then(
        value => {
          settle(() => {
            // 预算闸门按「handler 进入起算」:即使任务恰在截止后完成也不得算成功。
            if (controller.signal.aborted && controller.signal.reason instanceof Error) {
              reject(controller.signal.reason)
              return
            }
            resolve(value)
          })
        },
        (error: unknown) => { settle(() => { reject(error) }) },
      )
    })
  }

  /** 本地 pdfjs 离线资产的进程级缓存;只缓存不随文档变化的静态资产字节。 */
  private knowledgeOffscreenAssetsPayload(): readonly KnowledgeOffscreenAssetPayload[] {
    this.knowledgeOffscreenAssets ??= loadKnowledgeOffscreenAssets()
    return this.knowledgeOffscreenAssets
  }

  /** 页内渲染器 bundle 源码的进程级缓存;避免每批重复读盘 3+ MB。 */
  private knowledgeOffscreenRendererPayload(): string {
    this.knowledgeOffscreenRendererSource ??= readFileSync(knowledgeOffscreenRendererPath(), 'utf8')
    return this.knowledgeOffscreenRendererSource
  }

  private cancelKnowledgeVisionTasks(): void {
    for (const controller of this.knowledgeVisionControllers) controller.abort(new Error(KNOWLEDGE_ABORTED))
    this.knowledgeVisionControllers.clear()
    void this.knowledgeOffscreenRelease?.()
  }

  /** @inheritdoc */
  async saveArtifact(input: {
    downloadName: string
    contentBase64: string
    surface: 'main' | 'artifact'
  }): Promise<{ saved: false } | { saved: true; path: string }> {
    const owner = input.surface === 'artifact' ? this.artifactWindow : this.mainArtifactOwner()
    if (input.surface === 'artifact' && (owner === undefined || owner.isDestroyed())) {
      throw new Error('artifact-window-unavailable')
    }
    const target = await this.showArtifactSaveDialog(
      owner !== undefined && !owner.isDestroyed() ? owner : undefined,
      { defaultPath: input.downloadName },
    )
    if (target.canceled || !target.filePath) return { saved: false }
    const content = Buffer.from(input.contentBase64, 'base64')
    const temporary = `${target.filePath}.huaanwork-${randomUUID()}.tmp`
    try {
      await writeFile(temporary, content, { flag: 'wx' })
      await rename(temporary, target.filePath)
      return { saved: true, path: target.filePath }
    } catch (error) {
      await rm(temporary, { force: true }).catch(() => undefined)
      throw error
    }
  }

  /** 主窗口 renderer 的保存对话框挂主窗口;未挂载时退回无 parent 的系统对话框。 */
  private mainArtifactOwner(): BrowserWindow | undefined {
    const window = this.generation?.mainWindow()
    return window === undefined || window.isDestroyed() ? undefined : window
  }

  private async showArtifactSaveDialog(
    owner: BrowserWindow | undefined,
    options: Electron.SaveDialogOptions,
  ): Promise<Electron.SaveDialogReturnValue> {
    return owner === undefined
      ? await dialog.showSaveDialog(options)
      : await dialog.showSaveDialog(owner, options)
  }

  /** @inheritdoc */
  prepareToQuit(): void {
    this.quitting = true
    this.disarmOsPermissionRecheck()
    this.releaseArtifactWindow()
    this.cancelKnowledgeVisionTasks()
    // 同步 void：立即非阻塞发出停机信号，回收完成由 createShellDisposer 兜底 await。
    // stop() 在预算硬超时时会 reject（非成功）：这里必须捕获并记有界诊断，绝不制造 unhandled rejection。
    void this.osObserverSupervisor.stop(150).catch(() => {
      this.logError('系统操作观察进程停机未在预算内完成，未退出进程由后台继续回收。')
    })
    this.generation?.stopRendererRecovery()
    this.generation?.closePlatformLogin()
    this.stopRendererBootMonitoring()
  }

  private failRendererBoot(reason: RendererHealthFailureReason, error: string): void {
    this.rendererHealthGate?.fail(reason, error)
  }

  /**
   * Offer an in-app way out after the supervised Host exits on its own. Kept off
   * the shared `DesktopRuntime` contract on purpose: only the Electron main
   * process supervises the Host, and the Host must never be able to ask for this.
   * @param exit - the reported exit code, shown so a report can name it.
   */
  async showHostStoppedRecovery(exit: { readonly exitCode: number }): Promise<void> {
    if (this.quitting) return
    // A Host death arrives once, but the renderer keeps failing against the
    // gone endpoint afterwards. One dialog per death, never a stack of them.
    if (this.hostStoppedRecovery !== undefined) return await this.hostStoppedRecovery
    const request = this.confirmHostStopped(exit).finally(() => {
      if (this.hostStoppedRecovery === request) this.hostStoppedRecovery = undefined
    })
    this.hostStoppedRecovery = request
    await request
  }

  private async confirmHostStopped(exit: { readonly exitCode: number }): Promise<void> {
    const copy = desktopNativeCopy(this.currentLocale)
    const result = await this.showDesktopMessageBox({
      type: 'error',
      title: copy.hostStoppedTitle,
      message: copy.hostStoppedMessage,
      detail: `${copy.hostStoppedDetail(formatDesktopExitCode(exit.exitCode))}\n\n${copy.hostStoppedInstructions}`,
      buttons: [copy.restart, copy.openTerminal, copy.dismiss],
      defaultId: 0,
      cancelId: 2,
      noLink: true,
    })
    if (result.response === 0) await this.requestRestart()
    else if (result.response === 1) this.openTerminal()
  }

  private async showRendererBootRecovery(report: Extract<RendererBootReport, { status: 'failed' }>): Promise<void> {
    const copy = desktopNativeCopy(this.currentLocale)
    const plugins = report.plugins.length === 0
      ? copy.unknownPlugin
      : report.plugins.map(plugin => `- ${plugin}`).join('\n')
    const error = report.error === undefined ? copy.missingPluginError : report.error
    const result = await this.showDesktopMessageBox({
      type: 'error',
      title: copy.pluginRecoveryTitle,
      message: copy.pluginRecoveryMessage,
      detail: `${copy.failedPlugins}\n${plugins}\n\n${error}\n\n${copy.pluginRecoveryInstructions}`,
      buttons: [copy.openTerminal, copy.restart, copy.dismiss],
      defaultId: 0,
      cancelId: 2,
      noLink: true,
    })
    if (result.response === 0) this.openTerminal()
    else if (result.response === 1) await this.requestRestart()
  }

  private contributedTrayItems(group: DesktopTrayItemGroup): Electron.MenuItemConstructorOptions[] {
    return [...this.trayItems.values()]
      .filter(item => item.group === group)
      .sort((left, right) => left.order - right.order)
      .map((item): Electron.MenuItemConstructorOptions => {
        const common = {
          label: item.label(),
          enabled: item.enabled?.() ?? true,
        }
        if (item.submenu !== undefined) {
          return {
            ...common,
            submenu: item.submenu().map(command => ({
              label: command.label(),
              enabled: command.enabled?.() ?? true,
              ...(command.type === undefined ? {} : { type: command.type }),
              ...(command.checked === undefined ? {} : { checked: command.checked() }),
              click: this.trayCommand(() => command.invoke()),
            })),
          }
        }
        return {
          ...common,
          click: this.trayCommand(() => item.invoke()),
        }
      })
  }

  /** Contain asynchronous contribution failures outside Electron menu callbacks. */
  private trayCommand(invoke: () => void | Promise<void>): () => void {
    return () => {
      void Promise.resolve().then(invoke).catch((cause: unknown) => {
        this.logError(`dsh-plugin-desktop: tray command failed: ${cause instanceof Error ? cause.message : String(cause)}`)
      })
    }
  }

  private showNotification(notification: DesktopNotification): void {
    if (!Notification.isSupported()) return
    const nativeNotification = new Notification({
      title: notification.title,
      body: notification.body,
    })
    nativeNotification.once('click', () => { this.show() })
    nativeNotification.show()
  }

  private async showUpdateMessageBox(options: Electron.MessageBoxOptions): Promise<Electron.MessageBoxReturnValue> {
    return await this.showDesktopMessageBox(options)
  }

  private async showDesktopMessageBox(options: Electron.MessageBoxOptions): Promise<Electron.MessageBoxReturnValue> {
    return this.generation === undefined
      ? await showDesktopMessageBox(options)
      : await this.generation.showMessageBox(options)
  }

  private async showUpdateSaveDialog(options: Electron.SaveDialogOptions): Promise<Electron.SaveDialogReturnValue> {
    return this.generation === undefined
      ? await dialog.showSaveDialog(options)
      : await this.generation.showSaveDialog(options)
  }

  /** Ask before making the fixed download endpoint's counted request. */
  private async confirmUpdateDownload(
    version: string,
    channel: DesktopReleaseChannel = 'stable',
  ): Promise<boolean> {
    const copy = desktopNativeCopy(this.currentLocale)
    const result = await this.showUpdateMessageBox({
      type: 'info',
      title: copy.updateAvailableTitle,
      message: copy.updateAvailableMessage(version),
      detail: channel === DESKTOP_RELEASE_CHANNEL
        ? copy.downloadUpdate
        : copy.installStableAlongsideBeta,
      buttons: [copy.download, copy.later],
      defaultId: 1,
      cancelId: 1,
      noLink: true,
    })
    return result.response === 0
  }

  /** Report one user-triggered check without exposing network or response details. */
  private async showManualUpdateCheckResult(result: UpdateCheckResult | null): Promise<void> {
    const copy = desktopNativeCopy(this.currentLocale)
    if (result === null) {
      await this.showUpdateMessageBox({
        type: 'warning',
        title: copy.updateCheckFailedTitle,
        message: copy.updateCheckFailedMessage,
        detail: copy.tryAgainLater,
        buttons: [copy.ok],
        defaultId: 0,
        noLink: true,
      })
      return
    }

    if (result.status === 'up-to-date') {
      await this.showUpdateMessageBox({
        type: 'info',
        title: copy.upToDateTitle,
        message: copy.upToDateMessage,
        detail: copy.installedVersion(result.currentVersion),
        buttons: [copy.ok],
        defaultId: 0,
        noLink: true,
      })
      return
    }

    await this.showUpdateMessageBox({
      type: 'info',
      title: copy.updateAvailableTitle,
      message: copy.updateAvailableMessage(result.latestVersion),
      detail: copy.installerUnavailable,
      buttons: [copy.ok],
      defaultId: 0,
      noLink: true,
    })
  }

  /** Download a confirmed installer and hand it to the native installation flow. */
  private async downloadAndOpenUpdate(
    version: string,
    signal: AbortSignal,
    channel: DesktopReleaseChannel = 'stable',
    installerSha256?: Readonly<Partial<Record<'win32' | 'darwin', string>>>,
  ): Promise<void> {
    const copy = desktopNativeCopy(this.currentLocale)
    const platform = this.platformStrategy.updateDownloadPlatform
    if (platform === undefined) {
      throw new Error(`dsh-plugin-desktop: updates are unavailable on ${this.platform}`)
    }
    const destinationPath = await this.chooseUpdateDestination(version, channel)
    if (destinationPath === undefined) return
    signal.throwIfAborted()
    const artifactPath = await downloadDesktopUpdate({
      platform,
      version,
      ...(channel === 'stable' ? {} : { channel }),
      destinationPath,
      request: requestDesktopArtifact,
      signal,
      // The upstream origin gate defaults to https-only when no expected origin
      // is passed; this variant's deployment origin is http intranet, so pass
      // it explicitly — same-origin http stays allowed; foreign hosts follow
      // the upstream HTTPS-only policy (M9 real-machine finding: without this
      // the download aborted with "The update download must settle on HTTPS").
      origin: resolveUpdateOrigin(),
      ...(installerSha256?.[platform] === undefined ? {} : { expectedSha256: installerSha256[platform] }),
    })
    signal.throwIfAborted()
    const artifact: DesktopUpdateArtifact = { platform, version, path: artifactPath }
    try {
      await recordDesktopUpdateArtifact(app.getPath('userData'), artifact)
    } catch (cause) {
      this.logError(`dsh-plugin-desktop: failed to remember update installer for cleanup: ${cause instanceof Error ? cause.message : String(cause)}`)
    }

    if (platform === 'darwin') {
      const openError = await shell.openPath(artifactPath)
      if (openError !== '') throw new Error(`dsh-plugin-desktop: failed to open update disk image: ${openError}`)
      signal.throwIfAborted()
      await this.showUpdateMessageBox({
        type: 'info',
        title: copy.updateDownloadedTitle,
        message: copy.updateReady(version),
        detail: copy.macInstallInstructions,
        buttons: [copy.ok],
        defaultId: 0,
        noLink: true,
      })
      return
    }

    const result = await this.showUpdateMessageBox({
      type: 'info',
      title: copy.updateDownloadedTitle,
      message: copy.updateReady(version),
      detail: copy.windowsInstallQuestion,
      buttons: [copy.restartAndInstall, copy.later],
      defaultId: 1,
      cancelId: 1,
      noLink: true,
    })
    if (result.response !== 0) return

    const spec = this.scheduled
    if (spec === undefined) throw new Error('dsh-plugin-desktop: no active shell can exit for update installation')
    signal.throwIfAborted()
    await this.launchWindowsUpdateInstaller(artifactPath)
    this.quitting = true
    spec.requestQuit(0)
  }

  private async chooseUpdateDestination(
    version: string,
    channel: DesktopReleaseChannel = 'stable',
  ): Promise<string | undefined> {
    if (this.platform !== 'darwin' && this.platform !== 'win32') return undefined
    const copy = desktopNativeCopy(this.currentLocale)
    const filename = desktopUpdateFilename(this.platform, version, channel)
    const extension = this.platform === 'darwin' ? 'dmg' : 'exe'
    const result = await this.showUpdateSaveDialog({
      title: copy.saveInstallerTitle,
      defaultPath: join(app.getPath('downloads'), filename),
      buttonLabel: copy.saveAndDownload,
      filters: [{
        name: this.platform === 'darwin'
          ? copy.diskImage
          : copy.windowsInstaller,
        extensions: [extension],
      }],
      properties: ['createDirectory', 'showOverwriteConfirmation', 'dontAddToRecent'],
    })
    return result.canceled ? undefined : result.filePath
  }

  private offerUpdateArtifactCleanup(): Promise<void> {
    if (this.updateCleanupTask !== undefined) return this.updateCleanupTask
    const task = this.performUpdateArtifactCleanup().finally(() => {
      if (this.updateCleanupTask === task) this.updateCleanupTask = undefined
    })
    this.updateCleanupTask = task
    return task
  }

  private async performUpdateArtifactCleanup(): Promise<void> {
    if (this.platform !== 'darwin' && this.platform !== 'win32') return
    const userDataPath = app.getPath('userData')
    const artifact = await pendingDesktopUpdateArtifact(userDataPath, PRODUCT_VERSION, this.platform)
    if (artifact === undefined) return
    const copy = desktopNativeCopy(this.currentLocale)
    const result = await this.showUpdateMessageBox({
      type: 'question',
      title: copy.removeInstallerTitle,
      message: copy.updateInstalled(artifact.version),
      detail: copy.removeInstallerQuestion(artifact.path),
      buttons: [copy.deleteInstaller, copy.keepInstaller],
      defaultId: 1,
      cancelId: 1,
      noLink: true,
    })
    await resolveDesktopUpdateArtifact(userDataPath, artifact, result.response === 0)
  }

  /** Start the downloaded NSIS installer visibly before releasing the current process. */
  private async launchWindowsUpdateInstaller(installerPath: string): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      let child: ReturnType<typeof spawn>
      try {
        child = spawn(installerPath, ['--updated', '--force-run'], {
          detached: true,
          stdio: 'ignore',
          shell: false,
          // UV_PROCESS_WINDOWS_HIDE also applies SW_HIDE to GUI processes,
          // which leaves an interactive NSIS installer running invisibly.
          windowsHide: false,
        })
      } catch (cause) {
        reject(cause)
        return
      }
      const fail = (cause: Error): void => { reject(cause) }
      child.once('error', fail)
      child.once('spawn', () => {
        child.off('error', fail)
        child.once('error', cause => {
          this.logError(`dsh-plugin-desktop: update installer failed after launch: ${cause.message}`)
        })
        child.unref()
        resolve()
      })
    })
  }

  /** Keep native-terminal launch failures visible in a packaged GUI process. */
  private reportTerminalLaunchError(cause: unknown): void {
    const error = cause instanceof Error ? cause : new Error(String(cause))
    const copy = desktopNativeCopy(this.currentLocale)
    this.logError(`dsh-plugin-desktop: failed to open terminal: ${error.message}`)
    void this.showDesktopMessageBox({
      type: 'error',
      title: copy.terminalErrorTitle,
      message: copy.terminalErrorMessage,
      detail: error.message,
      buttons: [copy.ok],
      defaultId: 0,
      cancelId: 0,
    }).catch((dialogCause: unknown) => {
      this.logError(`dsh-plugin-desktop: failed to show terminal error: ${dialogCause instanceof Error ? dialogCause.message : String(dialogCause)}`)
    })
  }

  /** Keep diagnostic export failures visible in a packaged GUI process. */
  private reportDiagnosticExportError(cause: unknown): void {
    const error = cause instanceof Error ? cause : new Error(String(cause))
    const copy = desktopNativeCopy(this.currentLocale)
    this.logError(`dsh-plugin-desktop: failed to export diagnostics: ${error.message}`)
    void this.showDesktopMessageBox({
      type: 'error',
      title: copy.diagnosticsErrorTitle,
      message: copy.diagnosticsErrorMessage,
      detail: error.message,
      buttons: [copy.ok],
      defaultId: 0,
      cancelId: 0,
    }).catch((dialogCause: unknown) => {
      this.logError(`dsh-plugin-desktop: failed to show diagnostics error: ${dialogCause instanceof Error ? dialogCause.message : String(dialogCause)}`)
    })
  }

  private buildTrayTemplate(spec: DesktopShellSpec): Electron.MenuItemConstructorOptions[] {
    const show = (): void => { this.show() }
    const tools = this.contributedTrayItems('tools')
    const profiles = this.contributedTrayItems('profiles')
    const status = this.contributedTrayItems('status')
    // The in-app "Reload interface" control lives inside the renderer, so it is
    // gone exactly when it is needed. This native twin keeps one restore path
    // reachable after the window has stopped drawing anything.
    const reloadRenderer = (): void => {
      try {
        this.generation?.requestRendererReload()
      } catch (cause) {
        this.logError(`dsh-plugin-desktop: failed to reload the renderer from the tray: ${cause instanceof Error ? cause.message : String(cause)}`)
      }
    }
    const template: Electron.MenuItemConstructorOptions[] = [
      { label: desktopTrayLabel(this.locale, 'openDesktop', spec.productName), click: show },
      { label: desktopTrayLabel(this.locale, 'reloadRenderer'), click: reloadRenderer },
    ]
    if (tools.length > 0) template.push({ type: 'separator' }, ...tools)
    if (profiles.length > 0) template.push({ type: 'separator' }, ...profiles)
    if (status.length > 0) template.push({ type: 'separator' }, ...status)
    template.push(
      { type: 'separator' },
      { label: desktopTrayLabel(this.locale, 'quit'), click: () => { spec.requestQuit(0) } },
    )
    return template
  }

  private rebuildTrayMenu(): void {
    const spec = this.scheduled
    if (spec === undefined) return
    this.generation?.refreshTrayMenu()
  }

  /** Rebuild the macOS application menu from the same native, Host-owned commands as the tray. */
  private rebuildApplicationMenu(): void {
    this.platformStrategy.refreshApplicationMenu(this.buildApplicationMenuItems())
  }

  /** Keep the app menu renderer-free by reusing trusted native tray contributions. */
  private buildApplicationMenuItems(): Electron.MenuItemConstructorOptions[] {
    const tools = this.contributedTrayItems('tools')
    const profiles = this.contributedTrayItems('profiles')
    const items: Electron.MenuItemConstructorOptions[] = []
    if (tools.length > 0) items.push(...tools)
    if (tools.length > 0 && profiles.length > 0) items.push({ type: 'separator' })
    if (profiles.length > 0) items.push(...profiles)
    const status = this.contributedTrayItems('status')
    if (status.length > 0) {
      if (items.length > 0) items.push({ type: 'separator' })
      items.push(...status)
    }
    return items
  }
}
