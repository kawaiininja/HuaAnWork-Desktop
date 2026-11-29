/** Electron implementation of the launcher-provided desktop runtime capability. */

import {
  app,
  BrowserWindow,
  dialog,
  nativeTheme,
  net,
  Notification,
  powerMonitor,
  powerSaveBlocker,
  shell,
} from 'electron'
import type { WebContents } from 'electron'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { rename, rm, writeFile } from 'node:fs/promises'
import { RemoteControlOffer, remoteControlOfferCopy } from './remote-control-offer.ts'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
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
} from './runtime.ts'
import type { ArtifactRef } from './client-huaanwork/rpc-types.ts'
import type { RendererBootReport } from './renderer-boot-contract.ts'
import type { SystemResumeRuntime } from './host-runtime-bridge.ts'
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

const PRODUCT_VERSION = desktopProductVersion()

/** Main-process deadline for one Renderer generation to settle its client Loader. */
export const RENDERER_BOOT_TIMEOUT_MS = 30_000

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
export class ElectronDesktopRuntime implements DesktopRuntime, ArtifactNativeCapability, KnowledgeNativeCapability, SystemResumeRuntime {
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
    // Host handover 后旧的 Artifact 窗口属于上一代 Shell;按同一释放路径关闭。
    this.releaseArtifactWindow()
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
    this.releaseArtifactWindow()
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
