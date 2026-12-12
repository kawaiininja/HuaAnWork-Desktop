import type {
  DesktopMarketProvider,
  DesktopSettingsView,
} from "../../client/desktop-settings-api.ts"
import { maskSecrets } from "../../mask-secrets.ts"
import type { PluginInventoryView } from "../rpc-types.ts"
import {
  RESTART_CANCELLED_PENDING_NOTICE,
  RESTART_UNAVAILABLE_NOTICE,
  type MarketBrowseTab,
  type MarketCard,
  type MarketCatalogView,
  type MarketMutationResult,
  type MarketPreviewView,
  type MarketStateView,
} from "./market.ts"
import { presentMarketError, type MarketErrorPresentation } from "./marketErrors.ts"
import {
  isDefinitePreWriteMutationError,
  isUncertainOutcomeError,
  type ExecutableRestartRoute,
  type PluginMarketApi,
} from "./marketApi.ts"
import { resolveRestartAvailability } from "./restartAvailability.ts"

export type Resource<T, E = string> =
  | { phase: "idle"; value: null; error: null }
  | { phase: "loading"; value: null; error: null }
  | { phase: "ready"; value: T; error: null }
  | { phase: "error"; value: null; error: E }

export type MutationOutcome = "saved" | "restarting" | "failed" | "unknown" | "ignored"
export type PluginOperationKind = "market-install" | "local-install" | "remove" | "source" | "restart"

export interface MutationResult {
  outcome: MutationOutcome
  message?: string
  error?: string
  presentation?: MarketErrorPresentation
  restartRequired?: boolean
}

export interface MarketPreviewState {
  displayName: string
  detail: MarketPreviewView
}

export interface PendingRestartState {
  saved: boolean
  hasInstall: boolean
  hasRemove: boolean
  added: string[]
  removed: string[]
  uncertain: boolean
}

export interface PluginMarketSnapshot {
  tab: MarketBrowseTab
  search: string
  inventory: Resource<PluginInventoryView>
  catalog: Resource<MarketCatalogView, MarketErrorPresentation>
  settings: Resource<DesktopSettingsView>
  marketState: Resource<MarketStateView, MarketErrorPresentation>
  scope: string | null
  observingConnection: boolean
  operation: { id: number; kind: PluginOperationKind; target: string } | null
  remoteExecuting: boolean
  previewLoading: boolean
  preview: MarketPreviewState | null
  previewError: MarketErrorPresentation | null
  operationError: {
    kind: PluginOperationKind
    outcome: "failed" | "unknown"
    target: string
    message: string
    presentation?: MarketErrorPresentation
  } | null
  notice: { text: string; error: boolean } | null
  pending: PendingRestartState
}

export interface PluginMarketController {
  getSnapshot(): PluginMarketSnapshot
  subscribe(listener: () => void): () => void
  setVisible(market: boolean, pluginSettings: boolean): void
  setTab(tab: MarketBrowseTab): void
  setSearch(search: string): void
  showInstalled(): void
  resetBrowse(): void
  refresh(): Promise<void>
  refreshInventory(): Promise<PluginInventoryView | null>
  refreshSettings(): Promise<DesktopSettingsView | null>
  refreshMarketState(): Promise<void>
  requestPreview(card: MarketCard): Promise<void>
  closePreview(): void
  clearPreviewError(): void
  clearOperationError(kind?: PluginOperationKind): void
  clearNotice(): void
  confirmMarket(): Promise<MutationResult>
  installLocal(source: string): Promise<MutationResult>
  remove(name: string): Promise<MutationResult>
  selectMarket(provider: DesktopMarketProvider): Promise<MutationResult>
  restart(preferredRoute?: ExecutableRestartRoute): Promise<MutationResult>
  connectionLost(): void
  connectionReady(): Promise<void>
  dispose(): void
}

type ReadStatus<T> =
  | { status: "ready"; value: T }
  | { status: "error" }
  | { status: "superseded" }
  | { status: "disposed" }

interface OperationContext {
  id: number
  epoch: number
  kind: PluginOperationKind
  target: string
  previousBundles: string[]
}

interface InventoryInFlight {
  id: number
  epoch: number
  promise: Promise<ReadStatus<PluginInventoryView>>
  supersede(): void
}

const REMOTE_POLL_INTERVAL_MS = 2000
const REMOTE_POLL_FAILURE_BUDGET = 3
const REMOTE_POLL_TOTAL_BUDGET_MS = 10 * 60 * 1000
const UNCERTAIN_MESSAGE = "请求结果无法确认，变更可能已经保存。请先刷新本地清单核对，不要盲目重复提交。"
const REMOTE_UNKNOWN_NOTICE = "无法确认远端市场安装状态，已解除界面锁定；请刷新状态确认。"

function idle<T, E = string>(): Resource<T, E> {
  return { phase: "idle", value: null, error: null }
}

function initialPending(): PendingRestartState {
  return {
    saved: false,
    hasInstall: false,
    hasRemove: false,
    added: [],
    removed: [],
    uncertain: false,
  }
}

function initialSnapshot(): PluginMarketSnapshot {
  return {
    tab: "all",
    search: "",
    inventory: idle(),
    catalog: idle(),
    settings: idle(),
    marketState: idle(),
    scope: null,
    observingConnection: false,
    operation: null,
    remoteExecuting: false,
    previewLoading: false,
    preview: null,
    previewError: null,
    operationError: null,
    notice: null,
    pending: initialPending(),
  }
}

function shouldProbeMarketRemote(resource: Resource<DesktopSettingsView>): boolean {
  return resource.phase === "error"
    || (resource.phase === "ready" && resource.value.market.effective === "huaanwork-market")
}

function errorText(error: unknown): string {
  return maskSecrets(error instanceof Error ? error.message : String(error)).slice(0, 500)
}

function errorCode(error: unknown): string | undefined {
  if (!(error instanceof Error)) return undefined
  const code = (error as { code?: unknown }).code
  return typeof code === "string" ? code : undefined
}

function mergeNames(current: readonly string[], additions: readonly string[]): string[] {
  return [...new Set([...current, ...additions])]
}

export function createPluginMarketController(api: PluginMarketApi): PluginMarketController {
  let snapshot = initialSnapshot()
  let disposed = false
  let marketVisible = false
  let settingsVisible = false
  let operationEpoch = 0
  let nextOperationId = 0
  let refreshSequence = 0
  let settingsOpenSequence = 0
  let inventorySequence = 0
  let settingsSequence = 0
  let catalogSequence = 0
  let marketStateSequence = 0
  let previewSequence = 0
  let pendingCatalogRefresh = false
  let settingsFollowUp: "refresh" | "open-settings" | "adopt" | null = null
  let connectionGeneration = 0
  let selfHealSettings = false
  let inFlightInventory: InventoryInFlight | null = null
  let remoteTimer: ReturnType<typeof setTimeout> | null = null
  let remotePollGeneration = 0
  let remotePollStartedAt = 0
  let remotePollFailures = 0
  const listeners = new Set<() => void>()

  function patch(next: Partial<PluginMarketSnapshot>): void {
    if (disposed) return
    const changed: Partial<PluginMarketSnapshot> = {}
    let hasChange = false
    for (const [key, value] of Object.entries(next) as Array<[
      keyof PluginMarketSnapshot,
      PluginMarketSnapshot[keyof PluginMarketSnapshot],
    ]>) {
      if (Object.is(snapshot[key], value)) continue
      changed[key] = value as never
      hasChange = true
    }
    if (!hasChange) return
    snapshot = { ...snapshot, ...changed }
    for (const listener of [...listeners]) listener()
  }

  function patchPending(next: Partial<PendingRestartState>): void {
    patch({ pending: { ...snapshot.pending, ...next } })
  }

  function isVisible(): boolean {
    return marketVisible || settingsVisible
  }

  // 计划 §3.4：离开页面后，只要还有 scope、在飞写、待重启或远端安装观察，
  // 宿主重连仍要核对清单。轮询和目录刷新继续只在页面可见时进行。
  function isDomainActivated(): boolean {
    return snapshot.scope !== null
      || isVisible()
      || snapshot.operation !== null
      || snapshot.pending.saved
      || snapshot.remoteExecuting
  }

  function isConnectionCurrent(generation: number | undefined): boolean {
    return generation === undefined || generation === connectionGeneration
  }

  function isCurrent(context: OperationContext): boolean {
    return !disposed
      && context.epoch === operationEpoch
      && snapshot.operation?.id === context.id
  }

  function invalidatePreview(): void {
    previewSequence += 1
    patch({ preview: null, previewLoading: false, previewError: null })
  }

  function stopRemotePolling(): void {
    remotePollGeneration += 1
    if (remoteTimer !== null) clearTimeout(remoteTimer)
    remoteTimer = null
    remotePollStartedAt = 0
    remotePollFailures = 0
  }

  function setRemoteExecuting(executing: boolean): void {
    if (!executing) stopRemotePolling()
    patch({ remoteExecuting: executing })
    if (executing) startRemotePolling()
  }

  function startRemotePolling(): void {
    if (disposed || observing() || !isVisible() || !snapshot.remoteExecuting || remoteTimer !== null) return
    if (remotePollStartedAt === 0) remotePollStartedAt = Date.now()
    const generation = ++remotePollGeneration
    remoteTimer = setTimeout(() => {
      remoteTimer = null
      void pollRemote(generation)
    }, REMOTE_POLL_INTERVAL_MS)
  }

  function observing(): boolean {
    return snapshot.observingConnection
  }

  function giveUpRemoteObservation(): void {
    setRemoteExecuting(false)
    patch({ notice: { text: REMOTE_UNKNOWN_NOTICE, error: true } })
    void fetchInventoryInternal()
  }

  async function pollRemote(generation: number): Promise<void> {
    if (disposed || generation !== remotePollGeneration || observing() || !isVisible()) return
    try {
      const view = await api.state()
      if (disposed || generation !== remotePollGeneration || observing() || !isVisible()) return
      remotePollFailures = 0
      patch({ marketState: { phase: "ready", value: view, error: null } })
      if (view.executing === true) {
        if (Date.now() - remotePollStartedAt >= REMOTE_POLL_TOTAL_BUDGET_MS) {
          giveUpRemoteObservation()
          return
        }
        patch({ remoteExecuting: true })
        startRemotePolling()
        return
      }
      setRemoteExecuting(false)
      await fetchInventoryInternal()
    } catch {
      if (disposed || generation !== remotePollGeneration || observing() || !isVisible()) return
      remotePollFailures += 1
      if (remotePollFailures >= REMOTE_POLL_FAILURE_BUDGET) {
        giveUpRemoteObservation()
        return
      }
      startRemotePolling()
    }
  }

  function beginResource<T, E>(resource: Resource<T, E>): Resource<T, E> {
    return resource.phase === "ready"
      ? resource
      : { phase: "loading", value: null, error: null }
  }

  async function refreshSettingsInternal(input: {
    preserveReadyOnError?: boolean
  } = {}): Promise<ReadStatus<DesktopSettingsView>> {
    if (disposed) return { status: "disposed" }
    const sequence = ++settingsSequence
    const epoch = operationEpoch
    const wasReady = snapshot.settings.phase === "ready"
    patch({ settings: beginResource(snapshot.settings) })
    let value: DesktopSettingsView
    try {
      value = await api.settings()
    } catch (error) {
      if (disposed) return { status: "disposed" }
      if (sequence !== settingsSequence || epoch !== operationEpoch) return { status: "superseded" }
      if (!(input.preserveReadyOnError === true && wasReady && snapshot.settings.phase === "ready")) {
        patch({ settings: { phase: "error", value: null, error: errorText(error) } })
      }
      return { status: "error" }
    }
    if (disposed) return { status: "disposed" }
    if (sequence !== settingsSequence || epoch !== operationEpoch) return { status: "superseded" }
    selfHealSettings = false
    patch({ settings: { phase: "ready", value, error: null } })
    if (value.market.effective !== "huaanwork-market") {
      // effective 是运行代事实；接受 disabled/legacy 后，旧 catalog/state
      // 响应必须立即失去写回资格，不能把 remoteExecuting 重新拉起。
      catalogSequence += 1
      marketStateSequence += 1
      setRemoteExecuting(false)
      patch({ catalog: idle(), marketState: idle() })
    }
    return { status: "ready", value }
  }

  async function refreshCatalogInternal(): Promise<ReadStatus<MarketCatalogView>> {
    if (disposed) return { status: "disposed" }
    const sequence = ++catalogSequence
    const epoch = operationEpoch
    patch({ catalog: beginResource(snapshot.catalog) })
    try {
      const value = await api.catalog()
      if (disposed) return { status: "disposed" }
      if (sequence !== catalogSequence || epoch !== operationEpoch) return { status: "superseded" }
      patch({ catalog: { phase: "ready", value, error: null } })
      return { status: "ready", value }
    } catch (error) {
      if (disposed) return { status: "disposed" }
      if (sequence !== catalogSequence || epoch !== operationEpoch) return { status: "superseded" }
      patch({
        catalog: {
          phase: "error",
          value: null,
          error: presentMarketError(error, "market"),
        },
      })
      return { status: "error" }
    }
  }

  async function refreshMarketStateInternal(): Promise<ReadStatus<MarketStateView>> {
    if (disposed) return { status: "disposed" }
    const sequence = ++marketStateSequence
    const epoch = operationEpoch
    patch({ marketState: beginResource(snapshot.marketState) })
    try {
      const value = await api.state()
      if (disposed) return { status: "disposed" }
      if (sequence !== marketStateSequence || epoch !== operationEpoch) return { status: "superseded" }
      remotePollFailures = 0
      patch({ marketState: { phase: "ready", value, error: null } })
      setRemoteExecuting(value.executing === true)
      return { status: "ready", value }
    } catch (error) {
      if (disposed) return { status: "disposed" }
      if (sequence !== marketStateSequence || epoch !== operationEpoch) return { status: "superseded" }
      patch({
        marketState: {
          phase: "error",
          value: null,
          error: presentMarketError(error, "settings"),
        },
      })
      return { status: "error" }
    }
  }

  async function adoptInventory(
    value: PluginInventoryView,
    expectedConnectionGeneration?: number,
  ): Promise<void> {
    if (!isConnectionCurrent(expectedConnectionGeneration)) return
    if (snapshot.scope === null || snapshot.scope === value.scope) {
      patch({ inventory: { phase: "ready", value, error: null }, scope: value.scope })
      return
    }

    operationEpoch += 1
    const epoch = operationEpoch
    refreshSequence += 1
    settingsOpenSequence += 1
    inventorySequence += 1
    settingsSequence += 1
    catalogSequence += 1
    marketStateSequence += 1
    pendingCatalogRefresh = false
    settingsFollowUp = null
    selfHealSettings = false
    invalidatePreview()
    stopRemotePolling()
    patch({
      inventory: { phase: "ready", value, error: null },
      scope: value.scope,
      catalog: idle(),
      settings: idle(),
      marketState: idle(),
      pending: initialPending(),
      operation: null,
      operationError: null,
      notice: null,
      remoteExecuting: false,
      observingConnection: false,
    })

    if (!isVisible()) return
    settingsFollowUp = "adopt"
    const settingsResult = await refreshSettingsInternal()
    if (disposed || epoch !== operationEpoch || settingsResult.status === "superseded") return
    await completeSettingsFollowUp("adopt", expectedConnectionGeneration)
  }

  function fetchInventoryInternal(expectedConnectionGeneration?: number): Promise<ReadStatus<PluginInventoryView>> {
    if (disposed) return Promise.resolve({ status: "disposed" })
    inFlightInventory?.supersede()
    const id = ++inventorySequence
    const epoch = operationEpoch
    patch({ inventory: beginResource(snapshot.inventory) })

    let settle!: (result: ReadStatus<PluginInventoryView>) => void
    let settled = false
    const promise = new Promise<ReadStatus<PluginInventoryView>>(resolve => {
      settle = result => {
        if (settled) return
        settled = true
        resolve(result)
      }
    })
    const entry: InventoryInFlight = {
      id,
      epoch,
      promise,
      supersede: () => settle({ status: "superseded" }),
    }
    inFlightInventory = entry

    let request: Promise<PluginInventoryView>
    try {
      request = api.inventory()
    } catch (error) {
      request = Promise.reject(error)
    }
    void (async () => {
      try {
        const value = await request
        if (disposed) {
          settle({ status: "disposed" })
          return
        }
        if (id !== inventorySequence || epoch !== operationEpoch || !isConnectionCurrent(expectedConnectionGeneration)) {
          settle({ status: "superseded" })
          return
        }
        await adoptInventory(value, expectedConnectionGeneration)
        if (disposed) {
          settle({ status: "disposed" })
          return
        }
        if (epoch !== operationEpoch || !isConnectionCurrent(expectedConnectionGeneration)) {
          settle({ status: "superseded" })
          return
        }
        settle({ status: "ready", value })
      } catch (error) {
        if (disposed) {
          settle({ status: "disposed" })
          return
        }
        if (id !== inventorySequence || epoch !== operationEpoch || !isConnectionCurrent(expectedConnectionGeneration)) {
          settle({ status: "superseded" })
          return
        }
        patch({ inventory: { phase: "error", value: null, error: errorText(error) } })
        settle({ status: "error" })
      } finally {
        if (inFlightInventory === entry) inFlightInventory = null
      }
    })()
    return promise
  }

  async function completeSettingsFollowUp(
    kind: "refresh" | "open-settings" | "adopt",
    expectedConnectionGeneration?: number,
  ): Promise<void> {
    if (settingsFollowUp !== kind) return
    settingsFollowUp = null
    if (!isConnectionCurrent(expectedConnectionGeneration)) return
    if (kind === "refresh" && !marketVisible) {
      pendingCatalogRefresh = false
      return
    }
    if (kind === "open-settings" && !settingsVisible) return
    if (!shouldProbeMarketRemote(snapshot.settings)) {
      pendingCatalogRefresh = false
      return
    }

    const reads: Promise<unknown>[] = []
    if (kind === "open-settings") {
      reads.push(refreshMarketStateInternal())
      if (marketVisible && (snapshot.catalog.phase === "idle" || pendingCatalogRefresh)) {
        pendingCatalogRefresh = false
        reads.push(refreshCatalogInternal())
      }
    } else if (marketVisible) {
      pendingCatalogRefresh = false
      reads.push(refreshCatalogInternal(), refreshMarketStateInternal())
    } else if (kind === "adopt" && settingsVisible) {
      reads.push(refreshMarketStateInternal())
    }
    await Promise.all(reads)
  }

  async function refreshInternal(
    skipInventory: boolean,
    expectedConnectionGeneration?: number,
  ): Promise<void> {
    if (disposed || !isConnectionCurrent(expectedConnectionGeneration)) return
    const epoch = operationEpoch
    const sequence = ++refreshSequence
    pendingCatalogRefresh = true
    settingsFollowUp = "refresh"
    const inventoryRead = skipInventory
      ? Promise.resolve(null)
      : fetchInventoryInternal(expectedConnectionGeneration)
    const [inventoryResult, settingsResult] = await Promise.all([
      inventoryRead,
      refreshSettingsInternal(),
    ])
    if (disposed || epoch !== operationEpoch || sequence !== refreshSequence) return
    if (settingsResult.status === "superseded") return
    if (inventoryResult?.status === "disposed" || settingsResult.status === "disposed") return
    await completeSettingsFollowUp("refresh", expectedConnectionGeneration)
  }

  async function openSettingsRefresh(expectedConnectionGeneration?: number): Promise<void> {
    if (disposed || !isConnectionCurrent(expectedConnectionGeneration)) return
    const epoch = operationEpoch
    const sequence = ++settingsOpenSequence
    settingsFollowUp = "open-settings"
    const settingsResult = await refreshSettingsInternal()
    if (disposed || epoch !== operationEpoch || sequence !== settingsOpenSequence) return
    if (settingsResult.status === "superseded" || settingsResult.status === "disposed") return
    await completeSettingsFollowUp("open-settings", expectedConnectionGeneration)
  }

  function beginOperation(
    kind: PluginOperationKind,
    target: string,
    requiresInventory: boolean,
    preservePreview = false,
  ): OperationContext | null {
    if (disposed || snapshot.operation !== null) return null
    if (requiresInventory && (snapshot.inventory.phase !== "ready" || snapshot.scope === null)) return null
    if (!preservePreview) invalidatePreview()
    const context: OperationContext = {
      id: ++nextOperationId,
      epoch: operationEpoch,
      kind,
      target,
      previousBundles: snapshot.inventory.phase === "ready" ? [...snapshot.inventory.value.bundles] : [],
    }
    patch({
      operation: { id: context.id, kind, target },
      operationError: null,
      previewError: null,
      notice: null,
    })
    return context
  }

  function finishOperation(context: OperationContext): void {
    if (isCurrent(context)) patch({ operation: null })
  }

  function ignoredResult(): MutationResult {
    return { outcome: "ignored" }
  }

  function markSaved(kind: PluginOperationKind): void {
    patchPending({
      saved: true,
      hasInstall: snapshot.pending.hasInstall || kind === "local-install" || kind === "market-install",
      hasRemove: snapshot.pending.hasRemove || kind === "remove",
    })
    if (!selfHealSettings && (snapshot.settings.phase === "idle" || snapshot.settings.phase === "error")) {
      selfHealSettings = true
      void refreshSettingsInternal()
    }
  }

  async function postWriteInventory(context: OperationContext): Promise<ReadStatus<PluginInventoryView>> {
    let result = await fetchInventoryInternal()
    while (result.status === "superseded") {
      if (disposed) return { status: "disposed" }
      if (context.epoch !== operationEpoch) return result
      const current = inFlightInventory
      if (current !== null && current.epoch === context.epoch) {
        result = await current.promise
        continue
      }
      // 只有最新请求已经结算、没有可跟随的 inFlight 时，snapshot 才代表
      // 最新结果；C 仍在飞时绝不能回落到 A 的旧 ready。
      if (snapshot.inventory.phase === "ready" && snapshot.scope !== null) {
        return { status: "ready", value: snapshot.inventory.value }
      }
      return result
    }
    return result
  }

  function reconcilePending(
    context: OperationContext,
    result: MarketMutationResult,
    refreshed: PluginInventoryView,
  ): void {
    if (refreshed.scope !== snapshot.scope) {
      patchPending({ uncertain: true })
      return
    }
    if (context.kind === "remove") {
      const stillPresent = refreshed.bundles.includes(context.target)
      patchPending({
        removed: stillPresent ? snapshot.pending.removed : mergeNames(snapshot.pending.removed, [context.target]),
        uncertain: snapshot.pending.uncertain || stillPresent,
      })
      return
    }
    if (!Array.isArray(result.bundles)) {
      patchPending({ uncertain: true })
      return
    }
    const responseBundles = new Set(result.bundles)
    const additions = refreshed.bundles.filter(name => !responseBundles.has(name))
    patchPending({ added: mergeNames(snapshot.pending.added, additions) })
  }

  async function runArchiveMutation(
    context: OperationContext,
    write: () => Promise<MarketMutationResult>,
  ): Promise<MutationResult> {
    try {
      const result = await write()
      if (!isCurrent(context)) return ignoredResult()
      if (result.restarting === true) {
        if (context.kind === "market-install") {
          setRemoteExecuting(false)
          invalidatePreview()
        }
        const message = result.message ?? "正在重启…"
        patch({ notice: { text: message, error: false } })
        return { outcome: "restarting", message }
      }

      markSaved(context.kind)
      if (context.kind === "market-install") setRemoteExecuting(false)
      const refreshed = await postWriteInventory(context)
      if (!isCurrent(context)) return ignoredResult()
      if (refreshed.status === "ready") reconcilePending(context, result, refreshed.value)
      else patchPending({ uncertain: true })

      if (context.kind === "local-install") showInstalled()
      if (context.kind === "market-install") invalidatePreview()
      const message = result.message ?? RESTART_CANCELLED_PENDING_NOTICE
      patch({ notice: { text: message, error: false } })
      return { outcome: "saved", message, restartRequired: true }
    } catch (error) {
      if (!isCurrent(context)) return ignoredResult()
      if (isUncertainOutcomeError(error) || !isDefinitePreWriteMutationError(error)) {
        if (context.kind === "market-install") invalidatePreview()
        patch({
          operationError: {
            kind: context.kind,
            outcome: "unknown",
            target: context.target,
            message: UNCERTAIN_MESSAGE,
          },
        })
        const reads: Promise<unknown>[] = [postWriteInventory(context)]
        if (context.kind === "market-install" && marketVisible) reads.push(refreshMarketStateInternal())
        await Promise.all(reads)
        if (!isCurrent(context)) return ignoredResult()
        return { outcome: "unknown", error: UNCERTAIN_MESSAGE }
      }

      const presentation = context.kind === "market-install"
        ? presentMarketError(error, "market")
        : undefined
      const code = errorCode(error)
      const message = code === "pnpm-busy"
        ? "已有插件操作正在进行，请等待完成后再试"
        : context.kind === "local-install"
          ? `安装失败：${errorText(error)}`
          : context.kind === "remove"
            ? `移除失败：${errorText(error)}`
            : presentation === undefined ? errorText(error) : `${presentation.title}：${presentation.body}`
      if (context.kind === "market-install") {
        invalidatePreview()
        if (code === "market-execute-busy") {
          if (marketVisible) await refreshMarketStateInternal()
        } else {
          setRemoteExecuting(false)
        }
      }
      if (!isCurrent(context)) return ignoredResult()
      patch({
        operationError: {
          kind: context.kind,
          outcome: "failed",
          target: context.target,
          message,
          ...(presentation === undefined ? {} : { presentation }),
        },
      })
      return { outcome: "failed", error: message, ...(presentation === undefined ? {} : { presentation }) }
    } finally {
      finishOperation(context)
    }
  }

  function restartFailure(context: OperationContext, error: unknown): MutationResult {
    const detail = errorText(error)
    const message = `${RESTART_UNAVAILABLE_NOTICE}${detail === "" ? "" : `（${detail}）`}`
    if (isCurrent(context)) {
      patch({
        operationError: {
          kind: "restart",
          outcome: "failed",
          target: context.target,
          message,
        },
      })
    }
    return { outcome: "failed", error: message }
  }

  async function performRestart(
    context: OperationContext,
    route: ExecutableRestartRoute,
  ): Promise<MutationResult> {
    try {
      const result = await api.restart(route)
      if (!isCurrent(context)) return ignoredResult()
      if (result.status === "restarting") {
        const message = result.message ?? "正在重启…"
        patch({ notice: { text: message, error: false } })
        return { outcome: "restarting", message }
      }
      const message = result.status === "cancelled"
        ? result.message ?? RESTART_CANCELLED_PENDING_NOTICE
        : result.message ?? "已保存并请求重启"
      patch({ notice: { text: message, error: false } })
      return { outcome: "saved", message, restartRequired: true, error: undefined }
    } catch (error) {
      if (!isCurrent(context)) return ignoredResult()
      return restartFailure(context, error)
    }
  }

  function setVisible(market: boolean, pluginSettings: boolean): void {
    if (disposed) return
    const marketOpened = !marketVisible && market
    const settingsOpened = !settingsVisible && pluginSettings
    if (marketVisible === market && settingsVisible === pluginSettings) return
    if (!market) {
      pendingCatalogRefresh = false
      invalidatePreview()
    }
    marketVisible = market
    settingsVisible = pluginSettings
    if (!isVisible()) stopRemotePolling()
    // PM-I2: 切离时预算已清零而 remoteExecuting 仍为真;返回后即使 state() 读取失败
    // 也要恢复同一套轮询预算,耗尽后由 giveUpRemoteObservation 解除锁定。
    else if (snapshot.remoteExecuting) startRemotePolling()
    if (marketOpened) void refreshInternal(false)
    else if (settingsOpened) void openSettingsRefresh()
  }

  function setTab(tab: MarketBrowseTab): void {
    if (disposed || snapshot.tab === tab) return
    invalidatePreview()
    patch({ tab })
  }

  function setSearch(search: string): void {
    if (disposed || snapshot.search === search) return
    patch({ search })
  }

  function showInstalled(): void {
    if (disposed) return
    invalidatePreview()
    patch({ tab: "installed", search: "" })
  }

  function resetBrowse(): void {
    if (disposed) return
    invalidatePreview()
    patch({ tab: "all", search: "" })
  }

  async function requestPreview(target: MarketCard): Promise<void> {
    if (disposed || !marketVisible || snapshot.operation !== null || snapshot.remoteExecuting) return
    const version = target.item.latestVersion
    if (version === undefined) return
    const sequence = ++previewSequence
    const epoch = operationEpoch
    patch({ preview: null, previewLoading: true, previewError: null })
    try {
      const detail = await api.preview(target.packageName, version)
      if (disposed || sequence !== previewSequence || epoch !== operationEpoch || !marketVisible) return
      if (snapshot.operation !== null || snapshot.remoteExecuting) {
        patch({ previewLoading: false })
        return
      }
      patch({
        preview: {
          displayName: target.item.displayName?.trim() || target.packageName,
          detail,
        },
        previewLoading: false,
        previewError: null,
      })
    } catch (error) {
      if (disposed || sequence !== previewSequence || epoch !== operationEpoch) return
      patch({ previewLoading: false, previewError: presentMarketError(error, "market") })
    }
  }

  async function confirmMarket(): Promise<MutationResult> {
    const current = snapshot.preview
    if (current === null) return ignoredResult()
    const context = beginOperation("market-install", current.detail.name, true, true)
    if (context === null) return ignoredResult()
    return runArchiveMutation(context, () => api.installMarket(current.detail.name, current.detail.version))
  }

  async function installLocal(source: string): Promise<MutationResult> {
    const context = beginOperation("local-install", source, true)
    if (context === null) return ignoredResult()
    return runArchiveMutation(context, () => api.installLocal(source))
  }

  async function remove(name: string): Promise<MutationResult> {
    const context = beginOperation("remove", name, true)
    if (context === null) return ignoredResult()
    return runArchiveMutation(context, () => api.remove(name))
  }

  async function selectMarket(provider: DesktopMarketProvider): Promise<MutationResult> {
    const context = beginOperation("source", provider, false)
    if (context === null) return ignoredResult()
    try {
      let acceptance
      try {
        acceptance = await api.selectMarket(provider)
      } catch (error) {
        if (!isCurrent(context)) return ignoredResult()
        const uncertain = isUncertainOutcomeError(error)
        const message = uncertain ? UNCERTAIN_MESSAGE : `来源保存失败：${errorText(error)}`
        patch({
          operationError: {
            kind: "source",
            outcome: uncertain ? "unknown" : "failed",
            target: provider,
            message,
          },
        })
        return { outcome: uncertain ? "unknown" : "failed", error: message }
      }
      if (!isCurrent(context)) return ignoredResult()

      if (snapshot.settings.phase === "ready") {
        const current = snapshot.settings.value
        patch({
          settings: {
            phase: "ready",
            value: {
              ...current,
              market: { ...current.market, requested: provider },
            },
            error: null,
          },
        })
      }
      await refreshSettingsInternal({ preserveReadyOnError: true })
      if (!isCurrent(context)) return ignoredResult()
      if (!acceptance.restartRequired) {
        const message = "来源已保存，无需重启"
        patch({ notice: { text: message, error: false } })
        return { outcome: "saved", message, restartRequired: false }
      }

      patch({ operation: { id: context.id, kind: "restart", target: provider } })
      const restarted = await performRestart(context, "desktop-route")
      if (restarted.outcome === "ignored") return restarted
      if (restarted.outcome === "failed") {
        return {
          outcome: "saved",
          restartRequired: true,
          error: restarted.error,
          message: "来源已保存，请手动退出并重新打开应用以生效",
        }
      }
      return {
        outcome: "saved",
        restartRequired: true,
        message: restarted.message ?? "已保存并请求重启",
      }
    } finally {
      finishOperation(context)
    }
  }

  async function restart(preferredRoute?: ExecutableRestartRoute): Promise<MutationResult> {
    const context = beginOperation("restart", preferredRoute ?? "auto", false)
    if (context === null) return ignoredResult()
    try {
      const marketRestartAction = snapshot.marketState.phase === "ready"
        && snapshot.marketState.value.desktopActions.requestRestart
      const desktopRestartRoute = snapshot.settings.phase === "ready"
      const preferredUsable = preferredRoute === "market-action"
        ? marketRestartAction
        : preferredRoute === "desktop-route" ? desktopRestartRoute : false
      const resolved = resolveRestartAvailability({ marketRestartAction, desktopRestartRoute })
      const route = preferredUsable && preferredRoute !== undefined ? preferredRoute : resolved.route
      if (route === "none") return restartFailure(context, new Error(""))
      return await performRestart(context, route)
    } finally {
      finishOperation(context)
    }
  }

  function connectionLost(): void {
    if (disposed || !isDomainActivated()) return
    connectionGeneration += 1
    patch({ observingConnection: true })
    stopRemotePolling()
  }

  async function connectionReady(): Promise<void> {
    if (disposed) return
    const generation = ++connectionGeneration
    if (!isDomainActivated()) {
      patch({ observingConnection: false })
      return
    }
    const epoch = operationEpoch
    await fetchInventoryInternal(generation)
    if (disposed || generation !== connectionGeneration || epoch !== operationEpoch) return
    patch({ observingConnection: false })
    if (snapshot.remoteExecuting) startRemotePolling()
    if (marketVisible) await refreshInternal(true, generation)
    else if (settingsVisible) await openSettingsRefresh(generation)
  }

  function dispose(): void {
    if (disposed) return
    disposed = true
    connectionGeneration += 1
    settingsFollowUp = null
    operationEpoch += 1
    refreshSequence += 1
    settingsOpenSequence += 1
    inventorySequence += 1
    settingsSequence += 1
    catalogSequence += 1
    marketStateSequence += 1
    previewSequence += 1
    inFlightInventory?.supersede()
    inFlightInventory = null
    stopRemotePolling()
    listeners.clear()
  }

  return {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      if (disposed) return () => {}
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    setVisible,
    setTab,
    setSearch,
    showInstalled,
    resetBrowse,
    refresh: () => refreshInternal(false),
    async refreshInventory() {
      const result = await fetchInventoryInternal()
      return result.status === "ready" ? result.value : null
    },
    async refreshSettings() {
      const result = await refreshSettingsInternal()
      if (result.status !== "superseded" && result.status !== "disposed" && settingsFollowUp !== null) {
        await completeSettingsFollowUp(settingsFollowUp)
      }
      return result.status === "ready" ? result.value : null
    },
    refreshMarketState: async () => {
      await refreshMarketStateInternal()
    },
    requestPreview,
    closePreview: invalidatePreview,
    clearPreviewError: () => patch({ previewError: null }),
    clearOperationError(kind) {
      if (kind !== undefined && snapshot.operationError?.kind !== kind) return
      patch({ operationError: null })
    },
    clearNotice: () => patch({ notice: null }),
    confirmMarket,
    installLocal,
    remove,
    selectMarket,
    restart,
    connectionLost,
    connectionReady,
    dispose,
  }
}
