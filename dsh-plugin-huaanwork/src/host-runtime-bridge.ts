/** Native capability adapters; frontend HTTP and WebSocket connections are unchanged. */
import type {
  ArtifactNativeCapability,
  DesktopLocale,
  DesktopRuntime,
  DesktopShellSpec,
  DesktopTrayItem,
  DesktopTrayItemRegistration,
  DesktopUpdateAdapter,
  KnowledgeNativeCapability,
} from './runtime.ts'
import type { ArtifactRef } from './client-huaanwork/rpc-types.ts'
import type { OsActivityBatch, OsObserverStatus } from './huaanwork-host/skill-discovery/types.ts'
import { isArtifactFrameName } from './artifact-window.ts'
import { HostRpc } from './host-rpc.ts'
import { validateRenderPdfPagesInput, validateScaleImageInput } from './knowledge-offscreen.ts'
import { isSinglePathSegment } from './path-segment.ts'
import { parseDesktopPlatformLoginRequest } from './platform-login.ts'

/**
 * 视觉 RPC 超时:主进程渲染预算 30 s(含注入),RPC 放宽到 35 s,让主进程先完成
 * 窗口销毁与 partition 缓存清理,再把失败交给 Host(不触碰 HostRpc 的 30 s 默认值)。
 */
const KNOWLEDGE_NATIVE_RPC_TIMEOUT_MS = 35_000

export type RuntimeSnapshot = Pick<DesktopRuntime, 'platform' | 'locale'> & {
  updates: Omit<DesktopUpdateAdapter, 'request' | 'confirmDownload' | 'showManualCheckResult' | 'downloadAndOpen' | 'notify'>
}

/**
 * huaanwork workspace 切换扩展(M3 评审 D2 修复):Electron 侧把原生确认框的裁决
 * 回传 Host——确认 = true(relaunch 在应答之后才发起),取消/退出中 = false。
 * 不并入 DesktopRuntime 接口:既有实现/stub 零改动,Host 侧由 huaanwork-host 显式窄化。
 */
export interface ConfirmedRestartRuntime extends DesktopRuntime {
  requestConfirmedRestart(): Promise<boolean>
}

/**
 * keep-awake 扩展:方法可选,不并入 DesktopRuntime。非 Electron Host 靠
 * typeof === 'function' 判空后抛 KeepAwakeUnavailableError,而不是裸 TypeError。
 */
export interface KeepAwakeRuntime extends DesktopRuntime {
  setKeepAwake?(hold: boolean): Promise<void>
}

/**
 * 系统休眠恢复扩展(R3-I3):方法可选,不并入 DesktopRuntime。Host 侧
 * `createHostRuntime` 实现它,main 侧 `bindNativeRuntime` 无条件注册
 * `native:subscribeSystemResume` / `native:unsubscribeSystemResume`——裸测试桩
 * 缺方法时静默 no-op,绝不出现 `Unknown Host operation`。
 */
export interface SystemResumeRuntime extends DesktopRuntime {
  subscribeSystemResume?(listener: () => void): () => void
}

/**
 * OS 级操作观察桥（窄可选接口，不并入 DesktopRuntime）：Host 只经此桥通信，
 * 绝不直接加载原生钩子，也不引用仅限 Electron Main 的权限设置模块。
 */
export interface OsObserverRuntime extends DesktopRuntime {
  subscribeOsActivity?(listener: (batch: OsActivityBatch) => void): () => void
  subscribeOsStatus?(listener: (status: OsObserverStatus) => void): () => void
  getOsObserverStatus?(): Promise<OsObserverStatus>
  syncOsObserverState?(input: { enabled: boolean; disclosureAcked: boolean }): Promise<OsObserverStatus>
  openOsPermissionSettings?(): Promise<{ opened: boolean; detail?: string }>
}

export const KEEP_AWAKE_UNAVAILABLE_MESSAGE = 'huaanwork-host: desktopRuntime 缺少 setKeepAwake()(保持唤醒需要 Electron powerSaveBlocker;请使用 ElectronDesktopRuntime)'

export class KeepAwakeUnavailableError extends Error {
  constructor() {
    super(KEEP_AWAKE_UNAVAILABLE_MESSAGE)
    this.name = 'KeepAwakeUnavailableError'
  }
}

/** 窄化后调用 setKeepAwake;缺方法时抛具名错误,而不是裸 TypeError。 */
export function callSetKeepAwake(runtime: DesktopRuntime, hold: boolean): Promise<void> {
  const setKeepAwake = (runtime as KeepAwakeRuntime).setKeepAwake
  if (typeof setKeepAwake !== 'function') throw new KeepAwakeUnavailableError()
  return setKeepAwake.call(runtime, hold)
}

export function runtimeSnapshot(runtime: DesktopRuntime): RuntimeSnapshot {
  const { isPackaged, canDownload, currentVersion, releaseChannel, statePath, installationId } = runtime.updates
  return { platform: runtime.platform, locale: runtime.locale,
    updates: { isPackaged, canDownload, currentVersion, statePath,
      ...(releaseChannel ? { releaseChannel } : {}), ...(installationId ? { installationId } : {}) } }
}

/** Keep functions in their owning process and send snapshots plus opaque callback IDs. */
export function createHostRuntime(
  rpc: HostRpc,
  snapshot: RuntimeSnapshot,
): ConfirmedRestartRuntime & KeepAwakeRuntime & ArtifactNativeCapability & KnowledgeNativeCapability & SystemResumeRuntime & OsObserverRuntime {
  let sequence = 0
  let locale = snapshot.locale
  const calls = new Set<Promise<unknown>>()
  const setup: Promise<unknown>[] = []
  let booting = true
  const trayPublishers = new Map<string, () => Promise<void>>()
  const trackSetup = (task: Promise<unknown>) => { if (booting) setup.push(task) }
  const shellSpecs = new Map<string, DesktopShellSpec>()
  const send = <T = void>(method: string, args: unknown[] = [], signal?: AbortSignal, timeoutMs?: number): Promise<T> => {
    const interactive = ['update:confirmDownload', 'update:showManualCheckResult', 'update:downloadAndOpen',
      'native:pickDirectory', 'native:exportDiagnostics', 'native:requestConfirmedRestart',
      'native:saveArtifact'].includes(method)
    const task = rpc.call<T>(method, args, signal, timeoutMs ?? (interactive ? 0 : undefined))
    calls.add(task)
    // Report fire-and-forget failures without creating an unhandled rejection.
    void task.then(() => calls.delete(task), error => { calls.delete(task); process.stderr.write(`${String(error)}\n`) })
    return task
  }
  const callbacks = (handlers: Record<string, (...args: any[]) => unknown>) => {
    const id = `callback:${++sequence}`
    const releases = Object.entries(handlers).map(([name, handler]) => rpc.handle(`${id}:${name}`, args => handler(...args)))
    return { id, release: () => releases.forEach(dispose => { dispose() }) }
  }
  // Electron resolves the system fallback; the startup snapshot may still be English.
  let localeSync = Promise.resolve()
  const syncLocale = (preference: DesktopLocale | undefined): Promise<void> => {
    localeSync = localeSync.catch(() => {}).then(async () => {
      locale = await send<DesktopLocale>('native:setLocalePreference', [preference])
      await Promise.all([...trayPublishers.values()].map(publish => publish()))
    })
    return localeSync
  }
  // Artifact 原生能力:窄接口,生产装配恒提供;Host 侧缺能力时由路由报错。
  const artifactNativeMethods: ArtifactNativeCapability = {
    openArtifactFullscreen: input => send('native:openArtifactFullscreen', [input]),
    saveArtifact: input => send('native:saveArtifact', [input]),
    prepareArtifactFrame: input => send('native:prepareArtifactFrame', [input]),
  }
  // 知识库原生能力:默认隔离 Host 的唯一装配点;只转发,不加任何行为。
  const knowledgeNativeMethods: KnowledgeNativeCapability = {
    revealInFolder: path => send('native:revealKnowledgePath', [path]),
    // 视觉缩放与离屏渲染:30 s 渲染预算之后才由 35 s RPC 超时接管失败。
    scaleImageForVision: (input, signal) =>
      send('native:scaleKnowledgeImage', [input], signal, KNOWLEDGE_NATIVE_RPC_TIMEOUT_MS),
    renderPdfPages: (input, signal) =>
      send('native:renderKnowledgePdfPages', [input], signal, KNOWLEDGE_NATIVE_RPC_TIMEOUT_MS),
  }
  const runtime: ConfirmedRestartRuntime & KeepAwakeRuntime & ArtifactNativeCapability & KnowledgeNativeCapability & SystemResumeRuntime & OsObserverRuntime = {
    platform: snapshot.platform,
    get locale() { return locale },
    ...artifactNativeMethods,
    ...knowledgeNativeMethods,
    updates: {
      ...snapshot.updates,
      request: async (url, init) => {
        const { signal, ...options } = init
        const response = await send<{ body: string; status: number; headers: [string, string][] }>('update:request',
          [url, { ...options, headers: [...new Headers(init.headers).entries()] }], signal ?? undefined)
        return new Response([204, 205, 304].includes(response.status) ? null : response.body, { status: response.status, headers: response.headers })
      },
      confirmDownload: (version, channel) => send('update:confirmDownload', [version, channel]),
      showManualCheckResult: result => send('update:showManualCheckResult', [result]),
      downloadAndOpen: (version, signal, channel, expectedSha256) => send('update:downloadAndOpen', [version, channel, expectedSha256], signal),
      notify: notification => { void send('update:notify', [notification]) },
    },
    schedule(spec) {
      const callback = callbacks({ quit: spec.requestQuit, mode: spec.requestModeChange,
        ...(spec.readRemoteControl ? { remoteRead: spec.readRemoteControl } : {}),
        ...(spec.enableRemoteControl ? { remoteEnable: spec.enableRemoteControl } : {}),
        ...(spec.applySetupSettings ? { setup: spec.applySetupSettings } : {}),
      })
      const { readLocalePreference, readThemeSource, requestQuit: _quit, requestModeChange: _mode, readRemoteControl: _remoteRead, enableRemoteControl: _remoteEnable, applySetupSettings: _setup, ...data } = spec
      shellSpecs.set(callback.id, spec)
      trackSetup(send('shell:schedule', [callback.id, data, readLocalePreference(), readThemeSource(), Boolean(spec.readRemoteControl && spec.enableRemoteControl), Boolean(spec.applySetupSettings)]))
      return async () => { try { await send('shell:dispose', [callback.id]) } finally { shellSpecs.delete(callback.id); callback.release() } }
    },
    // The parent mounts only after Host boot and this barrier finish.
    async mountScheduled() {
      await Promise.all(setup)
      setup.length = 0
      booting = false
      for (const [id, spec] of shellSpecs) {
        const preference = spec.readLocalePreference()
        await syncLocale(preference)
        await send('shell:preferences', [id, preference, spec.readThemeSource()])
      }
    },
    registerTrayItem(item) {
      const id = `tray:${++sequence}`
      let releases: (() => void)[] = []
      const publish = () => {
        for (const release of releases) release()
        releases = []
        const project = (entry: DesktopTrayItem | NonNullable<ReturnType<NonNullable<DesktopTrayItem['submenu']>>>[number], index: number) => {
          const method = `${id}:${index}`
          releases.push(rpc.handle(method, () => entry.invoke()))
          return { label: entry.label(), enabled: entry.enabled?.() ?? true,
            checked: 'checked' in entry ? entry.checked?.() ?? false : false, type: 'type' in entry ? entry.type : undefined, method }
        }
        const task = send<void>('tray:set', [id, { ...project(item, -1), group: item.group, order: item.order, id: item.id,
          submenu: item.submenu?.().map((entry, index) => project(entry, index)) }])
        trackSetup(task)
        return task
      }
      trayPublishers.set(id, publish)
      publish()
      return { refresh: publish, dispose() { trayPublishers.delete(id); releases.forEach(release => { release() }); void send('tray:dispose', [id]) } }
    },
    show() { void send('native:show') },
    notifyAttention(value) { void send('native:notifyAttention', [value]) },
    openTerminal() { void send('native:openTerminal') },
    reloadRenderer() { void send('native:reloadRenderer') },
    toggleDeveloperTools() { void send('native:toggleDeveloperTools') },
    exportDiagnostics: () => send('native:exportDiagnostics'),
    pickDirectory: () => send('native:pickDirectory'),
    validateDirectory: path => send('native:validateDirectory', [path]),
    platformLogin(request) { void send('native:platformLogin', [request]) },
    reportRendererBoot: report => { void send('native:reportRendererBoot', [report]) },
    setLocalePreference(preference) {
      void syncLocale(preference).catch(error => process.stderr.write(`${String(error)}\n`))
    },
    setThemeSource(source) { void send('native:setThemeSource', [source]) },
    requestRestart: () => send('native:requestRestart'),
    requestRecoveryRestart: () => send('native:requestRecoveryRestart'),
    requestConfirmedRestart: () => send<boolean>('native:requestConfirmedRestart'),
    // 不进 interactive 名单:powerSaveBlocker 是即时调用,沿用默认 RPC 超时。
    setKeepAwake: hold => send('native:setKeepAwake', [hold]),
    // 系统休眠恢复（R3-I3）：main 侧监听 powerMonitor 后经回调 ID 反向推送；
    // 取消幂等：先置 active=false 并释放本地回调 handler，再通知 main 卸载监听。
    subscribeSystemResume(listener: () => void): () => void {
      let active = true
      const callback = callbacks({
        resume: () => {
          if (active) listener()
        },
      })
      void send('native:subscribeSystemResume', [callback.id]).catch(() => {
        // send() 已统一将失败写入 stderr；此处仅做幂等清理，不重复输出。
        if (!active) return
        active = false
        callback.release()
      })
      return () => {
        if (!active) return
        active = false
        callback.release()
        void send('native:unsubscribeSystemResume', [callback.id])
      }
    },
    subscribeOsActivity(listener: (batch: OsActivityBatch) => void): () => void {
      let active = true
      const callback = callbacks({
        batch: (batch: OsActivityBatch) => {
          if (active) listener(batch)
        },
      })
      void send('native:subscribeOsActivity', [callback.id]).catch(() => {
        if (!active) return
        active = false
        callback.release()
      })
      return () => {
        if (!active) return
        active = false
        callback.release()
        void send('native:unsubscribeOsActivity', [callback.id])
      }
    },
    subscribeOsStatus(listener: (status: OsObserverStatus) => void): () => void {
      let active = true
      const callback = callbacks({
        status: (status: OsObserverStatus) => {
          if (active) listener(status)
        },
      })
      void send('native:subscribeOsStatus', [callback.id]).catch(() => {
        if (!active) return
        active = false
        callback.release()
      })
      return () => {
        if (!active) return
        active = false
        callback.release()
        void send('native:unsubscribeOsStatus', [callback.id])
      }
    },
    getOsObserverStatus: () => send<OsObserverStatus>('native:getOsObserverStatus'),
    syncOsObserverState: input => send<OsObserverStatus>('native:syncOsObserverState', [input]),
    openOsPermissionSettings: () => send<{ opened: boolean; detail?: string }>('native:openOsPermissionSettings'),
    prepareToQuit() { void send('native:prepareToQuit') },
    openProfileCreateWindow(options) {
      const callback = callbacks({
        submit: async name => { await options.onSubmit(name); callback.release() },
        cancel: () => { options.onCancel?.(); callback.release() },
      })
      void send('native:openProfileCreateWindow', [callback.id])
    },
  }
  return runtime
}

const ARTIFACT_BASE64_PATTERN = /^[A-Za-z0-9+/]*={0,2}$/u

function parseArtifactTarget(method: string, value: unknown): ArtifactRef {
  const input = (typeof value === 'object' && value !== null ? value : {}) as Partial<ArtifactRef>
  if (!isSinglePathSegment(input.sessionId) || !isSinglePathSegment(input.artifactId)) {
    throw new Error(`${method} requires valid sessionId and artifactId`)
  }
  return { sessionId: input.sessionId, artifactId: input.artifactId }
}

function parseArtifactSurface(method: string, value: unknown): 'main' | 'artifact' {
  if (value !== 'main' && value !== 'artifact') {
    throw new Error(`${method} requires surface 'main' or 'artifact'`)
  }
  return value
}

function parseArtifactSaveInput(method: string, value: unknown): {
  downloadName: string
  contentBase64: string
  surface: 'main' | 'artifact'
} {
  const input = (typeof value === 'object' && value !== null ? value : {}) as {
    downloadName?: unknown
    contentBase64?: unknown
    surface?: unknown
  }
  if (typeof input.downloadName !== 'string' || input.downloadName.length === 0) {
    throw new Error(`${method} requires a downloadName`)
  }
  if (typeof input.contentBase64 !== 'string' || input.contentBase64.length % 4 !== 0
    || !ARTIFACT_BASE64_PATTERN.test(input.contentBase64)) {
    throw new Error(`${method} requires base64 content`)
  }
  return {
    downloadName: input.downloadName,
    contentBase64: input.contentBase64,
    surface: parseArtifactSurface(method, input.surface),
  }
}

function parseArtifactFrameInput(method: string, value: unknown): {
  surface: 'main' | 'artifact'
  frameName: string
} {
  const input = (typeof value === 'object' && value !== null ? value : {}) as {
    surface?: unknown
    frameName?: unknown
  }
  if (!isArtifactFrameName(input.frameName)) {
    throw new Error(`${method} requires a huaanwork-artifact frame name`)
  }
  return { surface: parseArtifactSurface(method, input.surface), frameName: input.frameName }
}

/** 检查三个窄方法后返回原生 Artifact 能力;缺少任一方法即视为未装配。 */
export function narrowArtifactNativeCapability(
  runtime: DesktopRuntime,
): ArtifactNativeCapability | undefined {
  const candidate = runtime as Partial<ArtifactNativeCapability>
  return typeof candidate.openArtifactFullscreen === 'function'
    && typeof candidate.saveArtifact === 'function'
    && typeof candidate.prepareArtifactFrame === 'function'
    ? candidate as ArtifactNativeCapability
    : undefined
}

/**
 * 检查唯一必需的窄方法后返回知识库原生能力;缺失即未装配(无头环境由路由明确报 503)。
 * 视觉方法仍按方法名在调用点判空(老桩只实现 revealInFolder 不受影响)。
 */
export function narrowKnowledgeNativeCapability(
  runtime: DesktopRuntime,
): KnowledgeNativeCapability | undefined {
  const candidate = runtime as Partial<KnowledgeNativeCapability>
  return typeof candidate.revealInFolder === 'function' ? candidate as KnowledgeNativeCapability : undefined
}

export interface HostNativeRuntimeBinding {
  /** Keep the mounted shell when the old Host gracefully disposes its effects. */
  retainShell(): void
  /** Detach this Host's native resources; only final mode destroys retained shells. */
  release(options?: { preserveShell?: boolean }): Promise<void>
}

/** Install only the declared native surface; never expose arbitrary Electron APIs. */
export function bindNativeRuntime(rpc: HostRpc, runtime: DesktopRuntime): HostNativeRuntimeBinding {
  const trays = new Map<string, DesktopTrayItemRegistration>()
  const shells = new Map<string, () => Promise<void>>()
  const retainedShells = new Map<string, () => Promise<void>>()
  const preferences = new Map<string, { locale: any; theme: any }>()
  /** 已挂载的系统休眠订阅:回调 ID → 卸载函数,`detachHostResources` 统一释放。 */
  const resumeSubscriptions = new Map<string, () => void>()
  /** 已挂载的 OS 活动订阅：回调 ID → 卸载函数，detachHostResources 统一释放。 */
  const osActivitySubscriptions = new Map<string, () => void>()
  const osStatusSubscriptions = new Map<string, () => void>()
  const releases: (() => void)[] = []
  let retainingShell = false
  let detached = false
  const handle = (name: string, fn: (args: any[], signal: AbortSignal) => unknown) => { releases.push(rpc.handle(name, fn)) }
  const callback = (method: string, args: unknown[] = []) => rpc.call(method, args)
  const report = (promise: Promise<unknown>) => { void promise.catch(error => process.stderr.write(`${String(error)}\n`)) }
  for (const method of ['show', 'notifyAttention', 'openTerminal', 'reloadRenderer', 'toggleDeveloperTools',
    'exportDiagnostics', 'pickDirectory', 'validateDirectory', 'reportRendererBoot',
    'setThemeSource', 'prepareToQuit'] as const) {
    handle(`native:${method}`, args => (runtime[method] as (...args: any[]) => unknown).apply(runtime, args))
  }
  handle('native:platformLogin', ([request]) => { runtime.platformLogin(parseDesktopPlatformLoginRequest(request)) })
  handle('native:setLocalePreference', ([preference]) => {
    runtime.setLocalePreference(preference)
    return runtime.locale
  })
  // Acknowledge restart before teardown can close the channel used by this call.
  for (const method of ['requestRestart', 'requestRecoveryRestart'] as const) {
    handle(`native:${method}`, () => { setImmediate(() => report(runtime[method]())) })
  }
  // 确认回传型重启:ElectronDesktopRuntime 把 relaunch 推迟到本应答之后,可直接 await。
  handle('native:requestConfirmedRestart', () =>
    (runtime as ConfirmedRestartRuntime).requestConfirmedRestart())
  handle('native:setKeepAwake', async ([hold]) => {
    if (typeof hold !== 'boolean') throw new Error('native:setKeepAwake requires a boolean hold')
    return callSetKeepAwake(runtime, hold)
  })
  // 系统休眠恢复（R3-I3）：两个 handler **无条件注册**（绝不因测试桩缺方法就让
  // HostRpc 抛 `Unknown Host operation`）；缺少 `subscribeSystemResume` 时静默
  // no-op 返回。真实订阅存进 Map，`detachHostResources` 时全部卸载。
  handle('native:subscribeSystemResume', ([id]) => {
    if (typeof id !== 'string' || id === '') {
      throw new Error('native:subscribeSystemResume requires a callback id')
    }
    // 同一 ID 重复订阅按替换处理：先移出旧映射再释放，避免新订阅失败时残留旧监听。
    const previous = resumeSubscriptions.get(id)
    resumeSubscriptions.delete(id)
    previous?.()
    const subscribe = (runtime as SystemResumeRuntime).subscribeSystemResume
    if (typeof subscribe !== 'function') return undefined
    const release = subscribe.call(runtime, () => {
      report(callback(`${id}:resume`))
    })
    resumeSubscriptions.set(id, typeof release === 'function' ? release : () => {})
    return undefined
  })
  handle('native:unsubscribeSystemResume', ([id]) => {
    if (typeof id !== 'string' || id === '') {
      throw new Error('native:unsubscribeSystemResume requires a callback id')
    }
    const release = resumeSubscriptions.get(id)
    resumeSubscriptions.delete(id)
    release?.()
    return undefined
  })
  // OS 级操作观察：七个 handler 全部无条件注册；测试桩缺方法时返回 unsupported / no-op，
  // 绝不抛 Unknown Host operation。订阅卸载在 detachHostResources 统一执行。
  handle('native:subscribeOsActivity', ([id]) => {
    if (typeof id !== 'string' || id === '') {
      throw new Error('native:subscribeOsActivity requires a callback id')
    }
    const previous = osActivitySubscriptions.get(id)
    osActivitySubscriptions.delete(id)
    previous?.()
    const subscribe = (runtime as OsObserverRuntime).subscribeOsActivity
    if (typeof subscribe !== 'function') return undefined
    const release = subscribe.call(runtime, (batch) => {
      report(callback(`${id}:batch`, [batch]))
    })
    osActivitySubscriptions.set(id, typeof release === 'function' ? release : () => {})
    return undefined
  })
  handle('native:unsubscribeOsActivity', ([id]) => {
    if (typeof id !== 'string' || id === '') {
      throw new Error('native:unsubscribeOsActivity requires a callback id')
    }
    const release = osActivitySubscriptions.get(id)
    osActivitySubscriptions.delete(id)
    release?.()
    return undefined
  })
  handle('native:subscribeOsStatus', ([id]) => {
    if (typeof id !== 'string' || id === '') {
      throw new Error('native:subscribeOsStatus requires a callback id')
    }
    const previous = osStatusSubscriptions.get(id)
    osStatusSubscriptions.delete(id)
    previous?.()
    const subscribe = (runtime as OsObserverRuntime).subscribeOsStatus
    if (typeof subscribe !== 'function') return undefined
    const release = subscribe.call(runtime, (status) => {
      report(callback(`${id}:status`, [status]))
    })
    osStatusSubscriptions.set(id, typeof release === 'function' ? release : () => {})
    return undefined
  })
  handle('native:unsubscribeOsStatus', ([id]) => {
    if (typeof id !== 'string' || id === '') {
      throw new Error('native:unsubscribeOsStatus requires a callback id')
    }
    const release = osStatusSubscriptions.get(id)
    osStatusSubscriptions.delete(id)
    release?.()
    return undefined
  })
  handle('native:getOsObserverStatus', () => {
    const getStatus = (runtime as OsObserverRuntime).getOsObserverStatus
    if (typeof getStatus !== 'function') return { platform: process.platform, state: 'unsupported' }
    return getStatus.call(runtime)
  })
  handle('native:syncOsObserverState', ([input]) => {
    const sync = (runtime as OsObserverRuntime).syncOsObserverState
    if (typeof sync !== 'function') return { platform: process.platform, state: 'unsupported' }
    const candidate = (typeof input === 'object' && input !== null ? input : {}) as {
      enabled?: unknown
      disclosureAcked?: unknown
    }
    return sync.call(runtime, {
      enabled: candidate.enabled === true,
      disclosureAcked: candidate.disclosureAcked === true,
    })
  })
  handle('native:openOsPermissionSettings', () => {
    const openSettings = (runtime as OsObserverRuntime).openOsPermissionSettings
    if (typeof openSettings !== 'function') {
      return { opened: false, detail: '当前运行时不支持系统级权限设置跳转。' }
    }
    return openSettings.call(runtime)
  })
  // Artifact 原生能力只在三个方法齐备时注册;测试桩不被迫实现。
  const artifactCapability = (): ArtifactNativeCapability => {
    const capability = narrowArtifactNativeCapability(runtime)
    if (capability === undefined) throw new Error('artifact-native-unavailable')
    return capability
  }
  handle('native:openArtifactFullscreen', ([input]) =>
    artifactCapability().openArtifactFullscreen(parseArtifactTarget('native:openArtifactFullscreen', input)))
  handle('native:saveArtifact', ([input]) =>
    artifactCapability().saveArtifact(parseArtifactSaveInput('native:saveArtifact', input)))
  handle('native:prepareArtifactFrame', ([input]) =>
    artifactCapability().prepareArtifactFrame(parseArtifactFrameInput('native:prepareArtifactFrame', input)))
  handle('native:openProfileCreateWindow', ([id]) => runtime.openProfileCreateWindow({
    onSubmit: name => callback(`${id}:submit`, [name]), onCancel: () => report(callback(`${id}:cancel`)),
  }))
  // 知识库「在文件夹中显示」与视觉能力:缺窄方法即无头装配,按明确错误拒绝,
  // 绝不回落打开文件。视觉 RPC 先严格校验入参,再判空方法,最后透传 signal。
  const knowledgeCapability = (): KnowledgeNativeCapability => {
    const capability = narrowKnowledgeNativeCapability(runtime)
    if (capability === undefined) throw new Error('knowledge-native-unavailable')
    return capability
  }
  handle('native:revealKnowledgePath', ([path]) => {
    if (typeof path !== 'string' || path === '') throw new Error('native:revealKnowledgePath requires a path')
    return knowledgeCapability().revealInFolder(path)
  })
  handle('native:scaleKnowledgeImage', ([input], signal) => {
    const validated = validateScaleImageInput(input)
    const capability = knowledgeCapability()
    if (typeof capability.scaleImageForVision !== 'function') throw new Error('knowledge-native-unavailable')
    return capability.scaleImageForVision(validated, signal)
  })
  handle('native:renderKnowledgePdfPages', ([input], signal) => {
    const validated = validateRenderPdfPagesInput(input)
    const capability = knowledgeCapability()
    if (typeof capability.renderPdfPages !== 'function') throw new Error('knowledge-native-unavailable')
    return capability.renderPdfPages(validated, signal)
  })
  handle('shell:schedule', ([id, data, locale, theme, remoteControl, setupSettings]) => {
    if (shells.has(id)) throw new Error('Duplicate Host shell')
    const state = { locale, theme }
    preferences.set(id, state)
    shells.set(id, runtime.schedule({ ...data,
      readLocalePreference: () => state.locale, readThemeSource: () => state.theme,
      requestQuit: code => report(callback(`${id}:quit`, [code])),
      requestModeChange: mode => callback(`${id}:mode`, [mode]),
      ...(remoteControl ? {
        readRemoteControl: () => callback(`${id}:remoteRead`),
        enableRemoteControl: () => callback(`${id}:remoteEnable`),
      } : {}),
      ...(setupSettings ? {
        applySetupSettings: (settings: unknown) => callback(`${id}:setup`, [settings]),
      } : {}),
    } as DesktopShellSpec))
  })
  handle('shell:preferences', ([id, locale, theme]) => {
    const state = preferences.get(id)
    if (!state) throw new Error('Host shell is unavailable')
    state.locale = locale; state.theme = theme
  })
  handle('shell:dispose', async ([id]) => {
    const dispose = shells.get(id)
    shells.delete(id)
    preferences.delete(id)
    if (dispose === undefined) return
    if (retainingShell) retainedShells.set(id, dispose)
    else await dispose()
  })
  handle('tray:set', ([id, data]) => {
    trays.get(id)?.dispose()
    const project = (entry: any) => ({ ...entry, label: () => entry.label, enabled: () => entry.enabled,
      checked: () => entry.checked, invoke: () => callback(entry.method) })
    trays.set(id, runtime.registerTrayItem({ ...project(data), submenu: data.submenu ? () => data.submenu.map(project) : undefined }))
  })
  handle('tray:dispose', ([id]) => { trays.get(id)?.dispose(); trays.delete(id) })
  handle('update:request', async ([url, init], signal) => {
    const response = await runtime.updates.request(url, { ...init, signal })
    return { body: await response.text(), status: response.status, headers: [...response.headers.entries()] }
  })
  handle('update:confirmDownload', ([version, channel]) => runtime.updates.confirmDownload(version, channel))
  handle('update:showManualCheckResult', ([result]) => runtime.updates.showManualCheckResult(result))
  handle('update:downloadAndOpen', ([version, channel, expectedSha256], signal) => runtime.updates.downloadAndOpen(version, signal, channel, expectedSha256))
  handle('update:notify', ([value]) => runtime.updates.notify(value))
  const detachHostResources = (): void => {
    if (detached) return
    detached = true
    resumeSubscriptions.forEach(release => { release() })
    resumeSubscriptions.clear()
    osActivitySubscriptions.forEach(release => { try { release() } catch { /* ignore */ } })
    osActivitySubscriptions.clear()
    osStatusSubscriptions.forEach(release => { try { release() } catch { /* ignore */ } })
    osStatusSubscriptions.clear()
    trays.forEach(tray => { tray.dispose() })
    trays.clear()
    releases.forEach(release => { release() })
    releases.length = 0
  }
  return {
    retainShell() { retainingShell = true },
    async release(options = {}) {
      retainingShell = options.preserveShell === true
      detachHostResources()
      if (retainingShell) {
        for (const [id, dispose] of shells) retainedShells.set(id, dispose)
      } else {
        await Promise.all([...shells.values(), ...retainedShells.values()].map(dispose => dispose()))
        retainedShells.clear()
      }
      shells.clear()
      preferences.clear()
    },
  }
}
