// @vitest-environment jsdom

import { act, createElement, StrictMode } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"

import type {
  DesktopMarketProvider,
  DesktopRestartAcceptance,
  DesktopSettingsView,
} from "../../src/client/desktop-settings-api.ts"
import { onSidecarEvent, onSidecarExit } from "../../src/client-huaanwork/api.ts"
import type { PluginInventoryView } from "../../src/client-huaanwork/rpc-types.ts"
import {
  createPluginMarketController,
  type PluginMarketController,
  type PluginMarketSnapshot,
} from "../../src/client-huaanwork/logic/pluginMarketController.ts"
import {
  createPluginMarketApi,
  isUncertainOutcomeError,
  type MarketTransportError,
  type PluginMarketApi,
} from "../../src/client-huaanwork/logic/marketApi.ts"
import * as marketApiModule from "../../src/client-huaanwork/logic/marketApi.ts"
import type {
  MarketCard,
  MarketCatalogView,
  MarketPreviewView,
  MarketStateView,
} from "../../src/client-huaanwork/logic/market.ts"
import { usePluginMarket } from "../../src/client-huaanwork/usePluginMarket.ts"

vi.mock("../../src/client-huaanwork/api.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/client-huaanwork/api.ts")>()
  return {
    ...actual,
    onSidecarEvent: vi.fn(),
    onSidecarExit: vi.fn(),
  }
})

type MockApi = {
  [K in keyof PluginMarketApi]: PluginMarketApi[K] & ReturnType<typeof vi.fn>
}

interface Deferred<T> {
  promise: Promise<T>
  resolve(value: T): void
  reject(reason: unknown): void
}

interface Harness {
  api: MockApi
  controller: PluginMarketController
  snapshot(): PluginMarketSnapshot
}

const controllers: PluginMarketController[] = []
const roots: Root[] = []

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })
  return { promise, resolve, reject }
}

async function flush(rounds = 20): Promise<void> {
  for (let index = 0; index < rounds; index += 1) await Promise.resolve()
}

function inventory(
  scope = "scope-a",
  bundles = ["base"],
): PluginInventoryView {
  return {
    scope,
    basis: "manifest",
    bundles: [...bundles],
    immutable: [],
    dependencyNames: [],
  }
}

function settings(
  effective: DesktopMarketProvider = "huaanwork-market",
  requested: DesktopMarketProvider = effective,
): DesktopSettingsView {
  return {
    current: "desktop",
    profiles: [],
    market: { requested, effective, legacyDefaulted: false },
    web: {
      localUrl: `http://127.0.0.1:43120/?token=${"a".repeat(43)}`,
      lanUrls: [],
      lanState: "inactive",
      lanError: null,
      lanCaFingerprint: null,
      lanCaUrls: [],
    },
  }
}

function catalog(revision = 1): MarketCatalogView {
  return {
    schemaVersion: "1.0.0",
    source: {
      sourceRecordId: "source",
      providerId: "huaanwork-market",
      adapterId: "adapter",
      registrationKind: "signed",
      fetchedAt: "2026-12-10T00:00:00.000Z",
      finalUrl: "https://market.invalid",
    },
    items: [{
      id: "demo@1.0.0",
      name: "demo",
      displayName: "Demo",
      package: { registry: "npm", name: "demo" },
      latestVersion: "1.0.0",
    }],
    page: { total: 1 },
    revision,
    artifacts: [{
      name: "demo",
      version: "1.0.0",
      sha256: "a".repeat(64),
      size: 42,
    }],
  }
}

function state(executing = false, requestRestart = true): MarketStateView {
  return {
    provider: "huaanwork-market",
    origin: "https://market.invalid",
    verification: { ready: true },
    catalog: { maxAcceptedRevision: 1 },
    desktopActions: { requestRestart },
    executing,
  }
}

function preview(name = "demo", version = "1.0.0"): MarketPreviewView {
  return {
    name,
    version,
    sha256: "a".repeat(64),
    size: 42,
    tarballUrl: "https://market.invalid/demo.tgz",
  }
}

function card(name = "demo", version = "1.0.0"): MarketCard {
  return {
    item: {
      id: `${name}@${version}`,
      name,
      displayName: name,
      package: { registry: "npm", name },
      latestVersion: version,
    },
    packageName: name,
    artifact: {
      name,
      version,
      sha256: "a".repeat(64),
      size: 42,
    },
    state: "available",
  }
}

function acceptance(restartRequired = true): DesktopRestartAcceptance {
  return { accepted: true, restartRequired }
}

function transportError(
  code: string | undefined,
  status = 400,
  uncertainOutcome = false,
  message = code ?? "transport failed",
): MarketTransportError {
  const error = new Error(message) as MarketTransportError
  if (code !== undefined) error.code = code
  error.status = status
  error.uncertainOutcome = uncertainOutcome
  return error
}

function makeHarness(overrides: Partial<PluginMarketApi> = {}): Harness {
  const api = {
    inventory: vi.fn(async () => inventory()),
    catalog: vi.fn(async () => catalog()),
    state: vi.fn(async () => state()),
    settings: vi.fn(async () => settings()),
    preview: vi.fn(async (name: string, version: string) => preview(name, version)),
    installMarket: vi.fn(async () => ({ bundles: ["base", "demo"] })),
    installLocal: vi.fn(async () => ({ bundles: ["base", "demo"] })),
    remove: vi.fn(async () => ({ bundles: [] })),
    selectMarket: vi.fn(async () => acceptance()),
    restart: vi.fn(async (route: "market-action" | "desktop-route") => ({
      status: route === "desktop-route" ? "accepted" as const : "cancelled" as const,
      message: "已取消重启",
    })),
  } as unknown as MockApi
  Object.assign(api, overrides)
  const controller = createPluginMarketController(api)
  controllers.push(controller)
  return { api, controller, snapshot: () => controller.getSnapshot() }
}

async function activate(
  harness: Harness,
  marketVisible = true,
  settingsVisible = false,
): Promise<void> {
  harness.controller.setVisible(marketVisible, settingsVisible)
  await flush()
}

async function openPreview(harness: Harness, target = card()): Promise<void> {
  await harness.controller.requestPreview(target)
  expect(harness.snapshot().preview?.detail).toEqual(preview(target.packageName, target.item.latestVersion ?? "1.0.0"))
}

function jsonResponse(status: number, body: unknown, invalidJson = false): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => {
      if (invalidJson) throw new SyntaxError("truncated json")
      return body
    },
  } as Response
}

function realHarness(
  fetchImpl: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>,
): Harness {
  const fetchMock = vi.fn(fetchImpl)
  vi.stubGlobal("fetch", fetchMock)
  const api = createPluginMarketApi()
  const controller = createPluginMarketController(api)
  controllers.push(controller)
  return {
    api: api as MockApi,
    controller,
    snapshot: () => controller.getSnapshot(),
  }
}

beforeEach(() => {
  const actGlobal = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  actGlobal.IS_REACT_ACT_ENVIRONMENT = true
  vi.stubGlobal("fetch", vi.fn())
  vi.mocked(onSidecarEvent).mockReset().mockResolvedValue(() => {})
  vi.mocked(onSidecarExit).mockReset().mockResolvedValue(() => {})
  if (typeof AbortSignal.timeout !== "function") {
    vi.stubGlobal("AbortSignal", class {
      static timeout(): AbortSignal {
        return new AbortController().signal
      }
    })
  }
})

afterEach(() => {
  while (controllers.length > 0) controllers.pop()?.dispose()
  while (roots.length > 0) {
    const root = roots.pop()
    if (root) act(() => root.unmount())
  }
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe("C01-C05 mutation lifetime, sequencing and scope adoption", () => {
  test("C01 local install is single-flight in the same tick", async () => {
    const write = deferred<Awaited<ReturnType<PluginMarketApi["installLocal"]>>>()
    const harness = makeHarness({ installLocal: vi.fn(() => write.promise) })
    await activate(harness)

    const first = harness.controller.installLocal("/tmp/demo")
    const second = harness.controller.installLocal("/tmp/demo")

    await expect(second).resolves.toMatchObject({ outcome: "ignored" })
    expect(harness.api.installLocal).toHaveBeenCalledTimes(1)
    write.resolve({ bundles: ["base", "demo"] })
    await expect(first).resolves.toMatchObject({ outcome: "saved" })
    expect(harness.api.installLocal).toHaveBeenCalledTimes(1)
  })

  test("C01 remove is single-flight in the same tick", async () => {
    const write = deferred<Awaited<ReturnType<PluginMarketApi["remove"]>>>()
    const harness = makeHarness({ remove: vi.fn(() => write.promise) })
    await activate(harness)

    const first = harness.controller.remove("demo")
    const second = harness.controller.remove("demo")

    await expect(second).resolves.toMatchObject({ outcome: "ignored" })
    expect(harness.api.remove).toHaveBeenCalledTimes(1)
    write.resolve({ bundles: ["base"] })
    await expect(first).resolves.toMatchObject({ outcome: "saved" })
    expect(harness.api.remove).toHaveBeenCalledTimes(1)
  })

  test("C01 market confirmation is single-flight in the same tick", async () => {
    const write = deferred<Awaited<ReturnType<PluginMarketApi["installMarket"]>>>()
    const harness = makeHarness({ installMarket: vi.fn(() => write.promise) })
    await activate(harness)
    await openPreview(harness)

    const first = harness.controller.confirmMarket()
    const second = harness.controller.confirmMarket()

    await expect(second).resolves.toMatchObject({ outcome: "ignored" })
    expect(harness.api.installMarket).toHaveBeenCalledTimes(1)
    write.resolve({ bundles: ["base", "demo"] })
    await expect(first).resolves.toMatchObject({ outcome: "saved" })
    expect(harness.api.installMarket).toHaveBeenCalledTimes(1)
  })

  test("C02a newest preview wins out-of-order completion and only that preview executes", async () => {
    const first = deferred<MarketPreviewView>()
    const second = deferred<MarketPreviewView>()
    const harness = makeHarness({
      preview: vi.fn()
        .mockImplementationOnce(() => first.promise)
        .mockImplementationOnce(() => second.promise),
    })
    await activate(harness)

    const requestA = harness.controller.requestPreview(card("a", "1.0.0"))
    const requestB = harness.controller.requestPreview(card("b", "2.0.0"))
    second.resolve(preview("b", "2.0.0"))
    await requestB
    expect(harness.snapshot().preview?.detail.name).toBe("b")
    expect(harness.snapshot().previewLoading).toBe(false)

    first.resolve(preview("a", "1.0.0"))
    await requestA
    expect(harness.snapshot().preview?.detail.name).toBe("b")
    await harness.controller.confirmMarket()
    expect(harness.api.installMarket).toHaveBeenCalledTimes(1)
    expect(harness.api.installMarket).toHaveBeenCalledWith("b", "2.0.0")
  })

  test("C02b an in-flight preview does not reopen after leaving and returning", async () => {
    const pending = deferred<MarketPreviewView>()
    const harness = makeHarness({ preview: vi.fn(() => pending.promise) })
    await activate(harness)

    const request = harness.controller.requestPreview(card())
    harness.controller.setVisible(false, false)
    harness.controller.setVisible(true, false)
    pending.resolve(preview())
    await request
    await flush()

    expect(harness.snapshot().preview).toBeNull()
    expect(harness.snapshot().previewLoading).toBe(false)
  })

  test("C02c an already open preview is not restored after leaving and returning", async () => {
    const harness = makeHarness()
    await activate(harness)
    await openPreview(harness)

    harness.controller.setVisible(false, false)
    harness.controller.setVisible(true, false)
    await flush()

    expect(harness.snapshot().preview).toBeNull()
  })

  test("core local write survives page remount and reconciles the refreshed inventory", async () => {
    const write = deferred<Awaited<ReturnType<PluginMarketApi["installLocal"]>>>()
    const refreshed = deferred<PluginInventoryView>()
    const harness = makeHarness({ installLocal: vi.fn(() => write.promise) })
    await activate(harness)
    harness.controller.setSearch("old")
    harness.api.inventory.mockImplementationOnce(() => refreshed.promise)

    const resultPromise = harness.controller.installLocal("/tmp/demo")
    harness.controller.setVisible(false, false)
    write.resolve({ bundles: ["base"] })
    await flush(3)
    refreshed.resolve(inventory("scope-a", ["base", "demo"]))
    const result = await resultPromise

    expect(result.outcome).toBe("saved")
    expect(harness.snapshot().pending).toMatchObject({
      saved: true,
      hasInstall: true,
      added: ["demo"],
      uncertain: false,
    })
    expect(harness.snapshot().inventory).toMatchObject({
      phase: "ready",
      value: { bundles: ["base", "demo"] },
    })
    expect(harness.snapshot().tab).toBe("installed")
    expect(harness.snapshot().search).toBe("")
    expect(harness.api.installLocal).toHaveBeenCalledTimes(1)
  })

  test("core a successful write with a failed reread stays saved and uncertain", async () => {
    const harness = makeHarness()
    await activate(harness)
    harness.api.inventory.mockRejectedValueOnce(new Error("inventory unavailable"))

    const result = await harness.controller.installLocal("/tmp/demo")

    expect(result.outcome).toBe("saved")
    expect(harness.snapshot().pending).toMatchObject({
      saved: true,
      hasInstall: true,
      uncertain: true,
    })
    expect(harness.snapshot().inventory.phase).toBe("error")
    expect(harness.snapshot().operationError).toBeNull()
    expect(harness.snapshot().inventory.phase).not.toBe("ready")
  })

  test("core stale inventory responses and errors never replace a newer response", async () => {
    const first = deferred<PluginInventoryView>()
    const second = deferred<PluginInventoryView>()
    const harness = makeHarness({
      inventory: vi.fn()
        .mockImplementationOnce(() => first.promise)
        .mockImplementationOnce(() => second.promise),
      settings: vi.fn(async () => settings("disabled")),
    })

    const oldRefresh = harness.controller.refreshInventory()
    const newRefresh = harness.controller.refreshInventory()
    second.resolve(inventory("scope-a", ["new"]))
    await newRefresh
    first.reject(new Error("stale failure"))
    await oldRefresh

    expect(harness.snapshot().inventory).toMatchObject({
      phase: "ready",
      value: { bundles: ["new"] },
    })
  })

  test("C03 saved pending state survives disconnect and same-scope reconciliation", async () => {
    const harness = makeHarness()
    await activate(harness)
    await harness.controller.installLocal("/tmp/demo")
    expect(harness.snapshot().pending.saved).toBe(true)
    harness.api.inventory.mockResolvedValue(inventory("scope-a", ["base", "demo"]))

    harness.controller.connectionLost()
    expect(harness.snapshot().observingConnection).toBe(true)
    await harness.controller.connectionReady()

    expect(harness.snapshot().observingConnection).toBe(false)
    expect(harness.snapshot().pending).toMatchObject({ saved: true, hasInstall: true })
    expect(harness.snapshot().inventory.value?.bundles).toContain("demo")
  })

  test("C04 an old write cannot mutate a newly adopted scope", async () => {
    const write = deferred<Awaited<ReturnType<PluginMarketApi["installLocal"]>>>()
    const harness = makeHarness({ installLocal: vi.fn(() => write.promise) })
    await activate(harness)
    harness.controller.setTab("installed")
    harness.controller.setSearch("keep")
    const resultPromise = harness.controller.installLocal("/tmp/old")

    harness.api.settings.mockResolvedValueOnce(settings("disabled"))
    harness.api.inventory.mockResolvedValueOnce(inventory("scope-b", ["new-scope"]))
    harness.api.catalog.mockClear()
    harness.api.state.mockClear()
    await harness.controller.refreshInventory()
    const newWrite = deferred<Awaited<ReturnType<PluginMarketApi["installLocal"]>>>()
    harness.api.installLocal.mockImplementationOnce(() => newWrite.promise)
    harness.api.inventory.mockResolvedValue(inventory("scope-b", ["new-scope", "new"]))
    const newResultPromise = harness.controller.installLocal("/tmp/new")
    const newOperation = harness.snapshot().operation
    expect(newOperation).toMatchObject({ kind: "local-install", target: "/tmp/new" })

    write.resolve({ bundles: ["base", "old"] })
    await expect(resultPromise).resolves.toMatchObject({ outcome: "ignored" })
    await flush()

    expect(harness.snapshot().scope).toBe("scope-b")
    expect(harness.snapshot().inventory.value?.bundles).toEqual(["new-scope"])
    expect(harness.snapshot().pending).toEqual({
      saved: false,
      hasInstall: false,
      hasRemove: false,
      added: [],
      removed: [],
      uncertain: false,
    })
    expect(harness.snapshot().operation).toEqual(newOperation)
    expect(harness.snapshot().operation?.id).toBe(newOperation?.id)
    expect(harness.snapshot().notice).toBeNull()
    expect(harness.snapshot().tab).toBe("installed")
    expect(harness.snapshot().search).toBe("keep")
    expect(harness.api.catalog).not.toHaveBeenCalled()
    expect(harness.api.state).not.toHaveBeenCalled()

    newWrite.resolve({ bundles: ["new-scope"] })
    await expect(newResultPromise).resolves.toMatchObject({ outcome: "saved" })
    expect(harness.snapshot().operation).toBeNull()
  })

  test("C04 scope adoption supersedes an old refresh and awaits settings before visible remote reads", async () => {
    const oldSettings = deferred<DesktopSettingsView>()
    const newSettings = deferred<DesktopSettingsView>()
    const calls: string[] = []
    const harness = makeHarness({
      catalog: vi.fn(async () => {
        calls.push("catalog")
        return catalog()
      }),
      state: vi.fn(async () => {
        calls.push("state")
        return state()
      }),
    })
    await activate(harness)
    calls.length = 0
    harness.api.settings
      .mockImplementationOnce(() => oldSettings.promise)
      .mockImplementationOnce(() => newSettings.promise)
    harness.api.inventory.mockClear()
    const oldRefresh = harness.controller.refresh()
    harness.api.inventory.mockResolvedValueOnce(inventory("scope-b", ["new"]))
    const adopting = harness.controller.refreshInventory()
    await flush(2)

    newSettings.resolve(settings("huaanwork-market"))
    oldSettings.resolve(settings("disabled"))
    await Promise.all([oldRefresh, adopting])
    await flush()

    expect(harness.snapshot().scope).toBe("scope-b")
    expect(calls).toEqual(["catalog", "state"])
    expect(harness.api.inventory).toHaveBeenCalledTimes(2)
  })

  test("C05 a concurrent refresh supersedes the post-write reread without inventing uncertainty", async () => {
    const postWrite = deferred<PluginInventoryView>()
    const harness = makeHarness()
    await activate(harness)
    harness.api.inventory
      .mockImplementationOnce(() => postWrite.promise)
      .mockResolvedValueOnce(inventory("scope-a", ["base", "demo"]))

    const resultPromise = harness.controller.installLocal("/tmp/demo")
    await flush(2)
    const refreshing = harness.controller.refresh()
    await Promise.all([resultPromise, refreshing])
    postWrite.reject(new Error("superseded read failed"))
    await flush()

    expect(await resultPromise).toMatchObject({ outcome: "saved" })
    expect(harness.snapshot().inventory.phase).toBe("ready")
    expect(harness.snapshot().pending).toMatchObject({ saved: true, uncertain: false })
  })

  test("C05 restarting short-circuits markSaved and post-write inventory refresh", async () => {
    const harness = makeHarness({
      installLocal: vi.fn(async () => ({ bundles: ["base", "demo"], restarting: true })),
    })
    await activate(harness)
    harness.api.inventory.mockClear()

    const result = await harness.controller.installLocal("/tmp/demo")

    expect(result.outcome).toBe("restarting")
    expect(harness.snapshot().pending.saved).toBe(false)
    expect(harness.api.inventory).not.toHaveBeenCalled()
  })
})

describe("C06-C10 observation and settings independence", () => {
  test("C06 three remote state failures end observation without clearing the local operation", async () => {
    vi.useFakeTimers()
    const harness = makeHarness({
      state: vi.fn()
        .mockResolvedValueOnce(state(true))
        .mockRejectedValue(new Error("state unavailable")),
    })
    await activate(harness)
    expect(harness.snapshot().remoteExecuting).toBe(true)
    harness.api.inventory.mockClear()
    const localWrite = deferred<Awaited<ReturnType<PluginMarketApi["installLocal"]>>>()
    harness.api.installLocal.mockImplementationOnce(() => localWrite.promise)
    const localResult = harness.controller.installLocal("/tmp/still-running")
    const localOperation = harness.snapshot().operation

    await vi.advanceTimersByTimeAsync(6000)

    expect(harness.snapshot().remoteExecuting).toBe(false)
    expect(harness.snapshot().operation).toEqual(localOperation)
    expect(harness.snapshot().operation).toMatchObject({ kind: "local-install", target: "/tmp/still-running" })
    expect(harness.snapshot().notice?.text).toBe("无法确认远端市场安装状态，已解除界面锁定；请刷新状态确认。")
    expect(harness.api.inventory).toHaveBeenCalledTimes(1)
    localWrite.resolve({ bundles: ["base", "demo"] })
    await expect(localResult).resolves.toMatchObject({ outcome: "saved" })
    expect(harness.snapshot().operation).toBeNull()
  })

  test("C06 a remote observation older than ten minutes ends with the same honest notice", async () => {
    vi.useFakeTimers()
    const harness = makeHarness({ state: vi.fn(async () => state(true)) })
    await activate(harness)
    expect(harness.snapshot().remoteExecuting).toBe(true)

    await vi.advanceTimersByTimeAsync(10 * 60 * 1000 + 2000)

    expect(harness.snapshot().remoteExecuting).toBe(false)
    expect(harness.snapshot().notice?.text).toBe("无法确认远端市场安装状态，已解除界面锁定；请刷新状态确认。")
  })

  test("settings disabled invalidates older in-flight catalog/state responses and polling", async () => {
    vi.useFakeTimers()
    const oldCatalog = deferred<MarketCatalogView>()
    const oldState = deferred<MarketStateView>()
    const harness = makeHarness({
      catalog: vi.fn(() => oldCatalog.promise),
      state: vi.fn(() => oldState.promise),
    })
    harness.controller.setVisible(true, false)
    await flush()
    expect(harness.api.catalog).toHaveBeenCalledTimes(1)
    expect(harness.api.state).toHaveBeenCalledTimes(1)

    harness.api.settings.mockResolvedValueOnce(settings("disabled"))
    await harness.controller.refreshSettings()
    expect(harness.snapshot().catalog.phase).toBe("idle")
    expect(harness.snapshot().marketState.phase).toBe("idle")
    expect(harness.snapshot().remoteExecuting).toBe(false)

    oldCatalog.resolve(catalog(99))
    oldState.resolve(state(true))
    await flush()

    expect(harness.snapshot().catalog.phase).toBe("idle")
    expect(harness.snapshot().marketState.phase).toBe("idle")
    expect(harness.snapshot().remoteExecuting).toBe(false)
    const stateCalls = harness.api.state.mock.calls.length
    await vi.advanceTimersByTimeAsync(10_000)
    expect(harness.api.state).toHaveBeenCalledTimes(stateCalls)
    expect(harness.api.catalog).toHaveBeenCalledTimes(1)
  })

  test("C07 executing=false cannot clear a still-pending local write", async () => {
    const write = deferred<Awaited<ReturnType<PluginMarketApi["installLocal"]>>>()
    const harness = makeHarness({ installLocal: vi.fn(() => write.promise) })
    await activate(harness)
    const resultPromise = harness.controller.installLocal("/tmp/demo")

    await harness.controller.refreshMarketState()

    expect(harness.snapshot().operation).toMatchObject({ kind: "local-install", target: "/tmp/demo" })
    expect(harness.snapshot().remoteExecuting).toBe(false)
    write.resolve({ bundles: ["base", "demo"] })
    await expect(resultPromise).resolves.toMatchObject({ outcome: "saved" })
  })

  test("C08 source persistence followed by restart failure is saved, not a source failure", async () => {
    const harness = makeHarness({
      settings: vi.fn()
        .mockResolvedValueOnce(settings("disabled"))
        .mockResolvedValue(settings("disabled", "huaanwork-market")),
      selectMarket: vi.fn(async () => acceptance(true)),
      restart: vi.fn(async () => { throw new Error("restart rejected") }),
    })
    await activate(harness, false, true)

    const result = await harness.controller.selectMarket("huaanwork-market")

    expect(result).toMatchObject({ outcome: "saved", restartRequired: true })
    expect(result.error).toContain("restart rejected")
    expect(harness.snapshot().settings).toMatchObject({
      phase: "ready",
      value: { market: { requested: "huaanwork-market" } },
    })
    expect(harness.snapshot().operationError).toMatchObject({ kind: "restart", outcome: "failed" })
    expect(harness.api.restart).toHaveBeenCalledWith("desktop-route")
  })

  test("C09 effective disabled performs zero remote reads and leaves local writes usable", async () => {
    const harness = makeHarness({ settings: vi.fn(async () => settings("disabled")) })
    await activate(harness)

    expect(harness.snapshot().inventory.phase).toBe("ready")
    expect(harness.snapshot().catalog.phase).toBe("idle")
    expect(harness.snapshot().marketState.phase).toBe("idle")
    expect(harness.api.catalog).not.toHaveBeenCalled()
    expect(harness.api.state).not.toHaveBeenCalled()
    await expect(harness.controller.installLocal("/tmp/demo")).resolves.toMatchObject({ outcome: "saved" })
  })

  test("C10 settings failure still probes remote routes and preserves a 404 classification", async () => {
    const harness = makeHarness({
      settings: vi.fn(async () => { throw new Error("settings unavailable") }),
      catalog: vi.fn(async () => { throw transportError("not-found", 404) }),
    })
    await activate(harness)

    expect(harness.api.catalog).toHaveBeenCalledTimes(1)
    expect(harness.api.state).toHaveBeenCalledTimes(1)
    expect(harness.snapshot().catalog).toMatchObject({
      phase: "error",
      error: { kind: "not-registered" },
    })
    expect(harness.snapshot().marketState.phase).toBe("ready")
    await expect(harness.controller.installLocal("/tmp/demo")).resolves.toMatchObject({ outcome: "saved" })
  })

  test("C10 settings failure with a 200 catalog remains independently ready", async () => {
    const harness = makeHarness({
      settings: vi.fn(async () => { throw new Error("settings unavailable") }),
    })
    await activate(harness)

    expect(harness.snapshot().catalog.phase).toBe("ready")
    expect(harness.snapshot().marketState.phase).toBe("ready")
    expect(harness.snapshot().settings.phase).toBe("error")
  })
})

describe("C11-C15 honest mutation outcomes and restart routing", () => {
  test.each([
    ["local-install"],
    ["remove"],
    ["market-install"],
  ])("C11 %s uncertain outcome reconciles once without retry or fake pending", async (kind) => {
    const uncertain = transportError("plugin-error", 400, true)
    const harness = makeHarness({
      installLocal: vi.fn(async () => { throw uncertain }),
      installMarket: vi.fn(async () => { throw uncertain }),
      remove: vi.fn(async () => { throw uncertain }),
    })
    await activate(harness)
    if (kind === "market-install") await openPreview(harness)
    harness.api.inventory.mockClear()
    harness.api.state.mockClear()

    const result = kind === "local-install"
      ? await harness.controller.installLocal("/tmp/demo")
      : kind === "remove"
        ? await harness.controller.remove("demo")
        : await harness.controller.confirmMarket()

    expect(result.outcome).toBe("unknown")
    expect(harness.snapshot().operationError).toMatchObject({
      kind,
      outcome: "unknown",
      message: "请求结果无法确认，变更可能已经保存。请先刷新本地清单核对，不要盲目重复提交。",
    })
    expect(harness.snapshot().pending.saved).toBe(false)
    expect(harness.api.inventory).toHaveBeenCalledTimes(1)
    expect(harness.api.state).toHaveBeenCalledTimes(kind === "market-install" ? 1 : 0)
    expect(harness.api[kind === "local-install" ? "installLocal" : kind === "remove" ? "remove" : "installMarket"])
      .toHaveBeenCalledTimes(1)
  })

  test.each([
    "bad-request",
    "forbidden",
    "pnpm-busy",
    "pnpm-unavailable",
    "market-config",
    "market-package-not-found",
    "market-artifact-url",
    "market-artifact-origin",
    "market-artifact-io",
    "market-manifest-files",
    "market-verification-unavailable",
    "market-verification-failed",
    "market-sha256-mismatch",
    "market-invalid-tarball",
    "market-install-gate",
    "market-execute-busy",
    "plugin-stage-failed",
  ])("C11 definite pre-write code %s remains failed", async (code) => {
    const harness = makeHarness({
      installLocal: vi.fn(async () => { throw transportError(code, 400) }),
    })
    await activate(harness)

    const result = await harness.controller.installLocal("/tmp/demo")

    expect(result.outcome).toBe("failed")
    expect(harness.snapshot().operationError).toMatchObject({ kind: "local-install", outcome: "failed" })
    expect(harness.snapshot().pending.saved).toBe(false)
  })

  test.each([
    "plugin-error",
    "internal",
    "market-unreachable",
    "unknown-code",
    undefined,
  ])("C11 non-whitelisted code %s is uncertain", async (code) => {
    const harness = makeHarness({
      remove: vi.fn(async () => { throw transportError(code, 500) }),
    })
    await activate(harness)

    await expect(harness.controller.remove("demo")).resolves.toMatchObject({ outcome: "unknown" })
    expect(harness.snapshot().operationError?.outcome).toBe("unknown")
  })

  test("C11 local busy and ordinary failures keep their local copy", async () => {
    const busy = makeHarness({
      installLocal: vi.fn(async () => { throw transportError("pnpm-busy", 409) }),
    })
    await activate(busy)
    await busy.controller.installLocal("/tmp/demo")
    expect(busy.snapshot().operationError?.message).toBe("已有插件操作正在进行，请等待完成后再试")

    const failed = makeHarness({
      remove: vi.fn(async () => { throw transportError("bad-request", 400, false, "bad bundle") }),
    })
    await activate(failed)
    await failed.controller.remove("demo")
    expect(failed.snapshot().operationError?.message).toBe("移除失败：bad bundle")
  })

  test("C11 selectMarket definite non-2xx remains a source failure", async () => {
    const harness = makeHarness({
      selectMarket: vi.fn(async () => { throw transportError("bad-request", 400) }),
    })
    await activate(harness, false, true)

    await expect(harness.controller.selectMarket("disabled")).resolves.toMatchObject({ outcome: "failed" })
    expect(harness.snapshot().operationError).toMatchObject({ kind: "source", outcome: "failed" })
    expect(harness.api.restart).not.toHaveBeenCalled()
  })

  test("C12 dispose prevents late notifications and reads without aborting the host write", async () => {
    const write = deferred<Awaited<ReturnType<PluginMarketApi["installLocal"]>>>()
    const harness = makeHarness({ installLocal: vi.fn(() => write.promise) })
    await activate(harness)
    const listener = vi.fn()
    harness.controller.subscribe(listener)
    const resultPromise = harness.controller.installLocal("/tmp/demo")
    harness.api.inventory.mockClear()
    listener.mockClear()

    harness.controller.dispose()
    write.resolve({ bundles: ["base", "demo"] })

    await expect(resultPromise).resolves.toMatchObject({ outcome: "ignored" })
    expect(listener).not.toHaveBeenCalled()
    expect(harness.api.inventory).not.toHaveBeenCalled()
    expect(harness.api.installLocal).toHaveBeenCalledTimes(1)
  })

  test("C13 first activation is parallel, disabled avoids remote, and desktop accepted restart retains pending", async () => {
    const initialInventory = deferred<PluginInventoryView>()
    const initialSettings = deferred<DesktopSettingsView>()
    const harness = makeHarness({
      inventory: vi.fn(() => initialInventory.promise),
      settings: vi.fn(() => initialSettings.promise),
      restart: vi.fn(async () => ({ status: "accepted" as const })),
    })
    expect(harness.snapshot().settings.phase).toBe("idle")

    harness.controller.setVisible(true, false)
    expect(harness.api.inventory).toHaveBeenCalledTimes(1)
    expect(harness.api.settings).toHaveBeenCalledTimes(1)
    expect(harness.api.catalog).not.toHaveBeenCalled()
    expect(harness.api.state).not.toHaveBeenCalled()
    initialInventory.resolve(inventory())
    initialSettings.resolve(settings("disabled"))
    await flush()
    expect(harness.api.catalog).not.toHaveBeenCalled()
    expect(harness.api.state).not.toHaveBeenCalled()

    await harness.controller.installLocal("/tmp/demo")
    const result = await harness.controller.restart()
    expect(result.outcome).toBe("saved")
    expect(harness.api.restart).toHaveBeenCalledWith("desktop-route")
    expect(harness.snapshot().pending).toMatchObject({ saved: true, hasInstall: true })
  })

  test("C14 direct settings writes do not require inventory and restartRequired=false skips restart", async () => {
    const harness = makeHarness({
      inventory: vi.fn(async () => { throw new Error("inventory unavailable") }),
      settings: vi.fn()
        .mockResolvedValueOnce(settings("disabled"))
        .mockResolvedValue(settings("disabled", "huaanwork-market")),
      selectMarket: vi.fn(async () => acceptance(false)),
    })
    await activate(harness, false, true)
    expect(harness.snapshot().inventory.phase).toBe("idle")

    const result = await harness.controller.selectMarket("huaanwork-market")

    expect(result.outcome).toBe("saved")
    expect(result.restartRequired).toBe(false)
    expect(harness.api.restart).not.toHaveBeenCalled()
    expect(harness.snapshot().settings.value?.market.requested).toBe("huaanwork-market")
  })

  test("C15 remove cancellation with failed reread remains saved with remove uncertainty", async () => {
    const harness = makeHarness()
    await activate(harness)
    harness.api.inventory.mockRejectedValueOnce(new Error("inventory unavailable"))

    const result = await harness.controller.remove("demo")

    expect(result.outcome).toBe("saved")
    expect(harness.snapshot().pending).toMatchObject({
      saved: true,
      hasRemove: true,
      uncertain: true,
    })
  })
})

describe("C16-C20 restart, reconnection and fine-grained races", () => {
  test("C16 market cancelled is saved without an error and retains pending", async () => {
    const harness = makeHarness({
      restart: vi.fn(async () => ({ status: "cancelled" as const, message: "已取消重启" })),
    })
    await activate(harness)
    await harness.controller.installLocal("/tmp/demo")

    const result = await harness.controller.restart("market-action")

    expect(result).toMatchObject({ outcome: "saved", error: undefined })
    expect(harness.snapshot().pending.saved).toBe(true)
    expect(harness.snapshot().notice?.error).toBe(false)
  })

  test("C16 market restarting and desktop accepted map to their distinct outcomes", async () => {
    const market = makeHarness({
      restart: vi.fn(async () => ({ status: "restarting" as const })),
    })
    await activate(market)
    await expect(market.controller.restart("market-action")).resolves.toMatchObject({ outcome: "restarting" })

    const desktop = makeHarness({
      restart: vi.fn(async () => ({ status: "accepted" as const })),
    })
    await activate(desktop)
    await expect(desktop.controller.restart("desktop-route")).resolves.toMatchObject({ outcome: "saved" })
  })

  test("C16 unavailable and rejected restart preserve pending and provide manual guidance", async () => {
    const unavailable = makeHarness({
      settings: vi.fn(async () => { throw new Error("settings unavailable") }),
      state: vi.fn(async () => state(false, false)),
    })
    await activate(unavailable)
    await unavailable.controller.installLocal("/tmp/demo")

    const none = await unavailable.controller.restart()
    expect(none.outcome).toBe("failed")
    expect(none.error).toContain("手动退出并重新打开")
    expect(unavailable.snapshot().pending.saved).toBe(true)
    expect(unavailable.snapshot().operationError).toMatchObject({ kind: "restart", outcome: "failed" })

    const rejected = makeHarness({
      restart: vi.fn(async () => { throw new Error("native rejected") }),
    })
    await activate(rejected)
    const failed = await rejected.controller.restart("market-action")
    expect(failed.outcome).toBe("failed")
    expect(failed.error).toContain("手动退出并重新打开")
  })

  test("C16 a usable preferred desktop route wins over the market route", async () => {
    const harness = makeHarness({
      restart: vi.fn(async () => ({ status: "accepted" as const })),
    })
    await activate(harness)

    await harness.controller.restart("desktop-route")

    expect(harness.api.restart).toHaveBeenCalledWith("desktop-route")
  })

  test("C17 markSaved self-heals missing settings once and refreshMarketState only reads state", async () => {
    const harness = makeHarness({
      settings: vi.fn()
        .mockRejectedValueOnce(new Error("temporary"))
        .mockResolvedValue(settings()),
    })
    await activate(harness)
    expect(harness.snapshot().settings.phase).toBe("error")
    harness.api.settings.mockClear()

    await harness.controller.installLocal("/tmp/demo")
    await flush()
    expect(harness.api.settings).toHaveBeenCalledTimes(1)
    expect(harness.snapshot().pending.saved).toBe(true)

    for (const method of ["inventory", "catalog", "settings", "preview", "installMarket", "installLocal", "remove", "selectMarket", "restart"] as const) {
      harness.api[method].mockClear()
    }
    harness.api.state.mockClear()
    await harness.controller.refreshMarketState()
    expect(harness.api.state).toHaveBeenCalledTimes(1)
    for (const method of ["inventory", "catalog", "settings", "preview", "installMarket", "installLocal", "remove", "selectMarket", "restart"] as const) {
      expect(harness.api[method]).not.toHaveBeenCalled()
    }

    await expect(harness.controller.refreshSettings()).resolves.toEqual(settings())
    harness.api.settings.mockRejectedValueOnce(new Error("read failed"))
    await expect(harness.controller.refreshSettings()).resolves.toBeNull()
  })

  test("C18 inactive ready is a no-op; active loss pauses polling and same-scope ready refreshes once", async () => {
    vi.useFakeTimers()
    const inactive = makeHarness()
    await inactive.controller.connectionReady()
    expect(inactive.api.inventory).not.toHaveBeenCalled()

    const harness = makeHarness({ state: vi.fn(async () => state(true)) })
    await activate(harness)
    await harness.controller.installLocal("/tmp/demo")
    harness.controller.connectionLost()
    expect(harness.snapshot().observingConnection).toBe(true)
    const stateCalls = harness.api.state.mock.calls.length
    await vi.advanceTimersByTimeAsync(10_000)
    expect(harness.api.state).toHaveBeenCalledTimes(stateCalls)
    expect(harness.snapshot().pending.saved).toBe(true)

    harness.api.inventory.mockClear()
    await harness.controller.connectionReady()
    expect(harness.snapshot().observingConnection).toBe(false)
    expect(harness.api.inventory).toHaveBeenCalledTimes(1)
    expect(harness.snapshot().pending.saved).toBe(true)
    expect(harness.snapshot().remoteExecuting).toBe(true)
  })

  test("C18 scope-changing ready lets adoption own the refresh without duplicate inventory", async () => {
    const harness = makeHarness()
    await activate(harness)
    harness.controller.connectionLost()
    harness.api.inventory.mockClear()
    harness.api.inventory.mockResolvedValueOnce(inventory("scope-b", ["new"]))

    await harness.controller.connectionReady()

    expect(harness.snapshot().scope).toBe("scope-b")
    expect(harness.api.inventory).toHaveBeenCalledTimes(1)
    expect(harness.snapshot().observingConnection).toBe(false)
  })

  test("G4-I3 a hidden pending restart adopts the new host scope and drops the old banner", async () => {
    const harness = makeHarness()
    await activate(harness)
    await harness.controller.installLocal("/tmp/demo")
    expect(harness.snapshot().pending.saved).toBe(true)
    expect(harness.snapshot().notice).not.toBeNull()

    harness.controller.setVisible(false, false)
    harness.api.inventory.mockClear()
    harness.api.catalog.mockClear()
    harness.api.state.mockClear()
    harness.api.settings.mockClear()

    harness.controller.connectionLost()
    expect(harness.snapshot().observingConnection).toBe(true)
    expect(harness.snapshot().pending.saved).toBe(true)
    expect(harness.api.inventory).not.toHaveBeenCalled()

    harness.api.inventory.mockResolvedValueOnce(inventory("scope-b", ["base", "demo"]))
    await harness.controller.connectionReady()

    expect(harness.api.inventory).toHaveBeenCalledTimes(1)
    expect(harness.api.catalog).not.toHaveBeenCalled()
    expect(harness.api.state).not.toHaveBeenCalled()
    expect(harness.api.settings).not.toHaveBeenCalled()
    expect(harness.snapshot().scope).toBe("scope-b")
    expect(harness.snapshot().pending.saved).toBe(false)
    expect(harness.snapshot().notice).toBeNull()
    expect(harness.snapshot().observingConnection).toBe(false)

    harness.controller.setVisible(false, true)
    await flush()
    expect(harness.snapshot().pending.saved).toBe(false)
  })

  test("G4-I3 a hidden pending restart keeps the banner when the same host reconnects", async () => {
    const harness = makeHarness()
    await activate(harness)
    await harness.controller.installLocal("/tmp/demo")
    harness.controller.setVisible(false, false)
    harness.api.inventory.mockClear()
    harness.api.catalog.mockClear()
    harness.api.state.mockClear()
    harness.api.settings.mockClear()

    harness.controller.connectionLost()
    await harness.controller.connectionReady()

    expect(harness.api.inventory).toHaveBeenCalledTimes(1)
    expect(harness.api.catalog).not.toHaveBeenCalled()
    expect(harness.api.state).not.toHaveBeenCalled()
    expect(harness.snapshot().scope).toBe("scope-a")
    expect(harness.snapshot().pending.saved).toBe(true)
    expect(harness.snapshot().observingConnection).toBe(false)
  })

  test("C19 invisible failures retain exact operation errors and clearing is precise", async () => {
    const write = deferred<Awaited<ReturnType<PluginMarketApi["installLocal"]>>>()
    const harness = makeHarness({ installLocal: vi.fn(() => write.promise) })
    await activate(harness)
    const resultPromise = harness.controller.installLocal("/tmp/original")
    harness.controller.setVisible(false, false)
    write.reject(transportError("bad-request", 400, false, "bad source"))

    await expect(resultPromise).resolves.toMatchObject({ outcome: "failed" })
    expect(harness.snapshot().operationError).toMatchObject({
      kind: "local-install",
      outcome: "failed",
      target: "/tmp/original",
      message: "安装失败：bad source",
    })
    harness.controller.clearOperationError("remove")
    expect(harness.snapshot().operationError).not.toBeNull()
    harness.controller.clearOperationError("local-install")
    expect(harness.snapshot().operationError).toBeNull()

    const unknown = deferred<Awaited<ReturnType<PluginMarketApi["remove"]>>>()
    harness.api.remove.mockImplementationOnce(() => unknown.promise)
    const removing = harness.controller.remove("demo")
    unknown.reject(transportError("internal", 500, true))
    await expect(removing).resolves.toMatchObject({ outcome: "unknown" })
    expect(harness.snapshot().operationError).toMatchObject({ kind: "remove", outcome: "unknown", target: "demo" })
    harness.controller.clearOperationError()
    expect(harness.snapshot().operationError).toBeNull()
  })

  test("C20 source save with transient settings failure preserves ready optimistic state", async () => {
    const harness = makeHarness({
      settings: vi.fn(async () => settings("disabled")),
      restart: vi.fn(async () => ({ status: "accepted" as const })),
    })
    await activate(harness, false, true)
    harness.api.settings.mockRejectedValueOnce(new Error("transient settings read"))

    const result = await harness.controller.selectMarket("huaanwork-market")

    expect(result.outcome).toBe("saved")
    expect(harness.snapshot().settings.phase).toBe("ready")
    expect(harness.snapshot().settings.value?.market.requested).toBe("huaanwork-market")
    expect(harness.api.restart).toHaveBeenCalledWith("desktop-route")
  })

  test("C20 background revalidation keeps ready resources ready", async () => {
    const nextInventory = deferred<PluginInventoryView>()
    const nextSettings = deferred<DesktopSettingsView>()
    const harness = makeHarness()
    await activate(harness)
    const readyInventory = harness.snapshot().inventory
    const readySettings = harness.snapshot().settings
    harness.api.inventory.mockImplementationOnce(() => nextInventory.promise)
    harness.api.settings.mockImplementationOnce(() => nextSettings.promise)

    const refreshing = harness.controller.refresh()
    await flush(2)
    expect(harness.snapshot().inventory).toBe(readyInventory)
    expect(harness.snapshot().settings).toBe(readySettings)
    nextInventory.resolve(inventory("scope-a", ["base", "next"]))
    nextSettings.resolve(settings())
    await refreshing
    expect(harness.snapshot().inventory.phase).toBe("ready")
  })

  test("C20 openSettings supersedes refresh and consumes pendingCatalogRefresh", async () => {
    const firstSettings = deferred<DesktopSettingsView>()
    const secondSettings = deferred<DesktopSettingsView>()
    const harness = makeHarness({
      catalog: vi.fn(async () => { throw transportError("market-unreachable", 502) }),
    })
    await activate(harness)
    expect(harness.snapshot().catalog.phase).toBe("error")
    harness.api.settings
      .mockImplementationOnce(() => firstSettings.promise)
      .mockImplementationOnce(() => secondSettings.promise)
    harness.api.catalog.mockResolvedValue(catalog(2))
    harness.api.catalog.mockClear()

    const refreshing = harness.controller.refresh()
    harness.controller.setVisible(true, true)
    secondSettings.resolve(settings())
    firstSettings.resolve(settings())
    await refreshing
    await flush()

    expect(harness.snapshot().catalog).toMatchObject({ phase: "ready", value: { revision: 2 } })
    expect(harness.api.catalog).toHaveBeenCalledTimes(1)
  })

  test.each([
    ["restarting", { restarting: true }, undefined, false],
    ["saved", { bundles: ["base", "demo"] }, undefined, false],
    ["failed", undefined, "bad-request", false],
  ])("C20 remoteExecuting %s settlement stops observation", async (_label, success, errorCode, expectedRemote) => {
    const harness = makeHarness({
      installMarket: vi.fn(async () => {
        if (errorCode !== undefined) throw transportError(errorCode, 400)
        return success
      }),
    })
    await activate(harness)
    await openPreview(harness)
    harness.api.state.mockResolvedValue(state(true))
    await harness.controller.refreshMarketState()
    expect(harness.snapshot().remoteExecuting).toBe(true)

    await harness.controller.confirmMarket()

    expect(harness.snapshot().remoteExecuting).toBe(expectedRemote)
  })

  test.each([
    ["market-execute-busy"],
    ["internal"],
  ])("C20 remoteExecuting %s probes state instead of blindly unlocking", async (code) => {
    const harness = makeHarness({
      installMarket: vi.fn(async () => { throw transportError(code, code === "internal" ? 500 : 409, code === "internal") }),
    })
    await activate(harness)
    await openPreview(harness)
    harness.api.state.mockResolvedValue(state(true))
    await harness.controller.refreshMarketState()
    harness.api.state.mockClear()
    harness.api.state.mockResolvedValue(state(false))

    await harness.controller.confirmMarket()

    expect(harness.api.state).toHaveBeenCalledTimes(1)
    expect(harness.snapshot().remoteExecuting).toBe(false)
  })

  test("C20 preview guards and invalidation, invisible refresh, and restarting close", async () => {
    const write = deferred<Awaited<ReturnType<PluginMarketApi["installLocal"]>>>()
    const harness = makeHarness({ installLocal: vi.fn(() => write.promise) })
    await activate(harness)
    const installing = harness.controller.installLocal("/tmp/demo")
    await harness.controller.requestPreview(card())
    expect(harness.api.preview).not.toHaveBeenCalled()
    write.resolve({ bundles: ["base", "demo"] })
    await installing

    await openPreview(harness)
    harness.controller.setTab("all")
    expect(harness.snapshot().preview).toBeNull()
    await openPreview(harness)
    harness.controller.setSearch("query")
    harness.controller.showInstalled()
    expect(harness.snapshot().preview).toBeNull()
    expect(harness.snapshot().search).toBe("")

    harness.api.state.mockResolvedValue(state(true))
    await harness.controller.refreshMarketState()
    await harness.controller.requestPreview(card())
    expect(harness.api.preview).toHaveBeenCalledTimes(2)

    const restarting = makeHarness({
      installMarket: vi.fn(async () => ({ restarting: true })),
    })
    await activate(restarting)
    await openPreview(restarting)
    await restarting.controller.confirmMarket()
    expect(restarting.snapshot().preview).toBeNull()

    const pendingSettings = deferred<DesktopSettingsView>()
    const invisible = makeHarness({ settings: vi.fn(() => pendingSettings.promise) })
    invisible.controller.setVisible(true, false)
    invisible.controller.setVisible(false, false)
    const refreshing = invisible.controller.refresh()
    pendingSettings.resolve(settings())
    await refreshing
    expect(invisible.api.catalog).not.toHaveBeenCalled()
    expect(invisible.api.state).not.toHaveBeenCalled()
  })
})

describe("real PluginMarketApi transport", () => {
  test("market install network and malformed 2xx failures are uncertain", async () => {
    const api = createPluginMarketApi()
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("connection reset") }))
    const network = await api.installMarket("demo", "1.0.0").catch((error: unknown) => error)
    expect(network).toMatchObject({ code: "market-unreachable", uncertainOutcome: true })
    expect(isUncertainOutcomeError(network)).toBe(true)

    for (const body of [
      null,
      [],
      "text",
      { bundles: "not-an-array", restarting: "not-a-boolean" },
    ]) {
      vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(200, body)))
      const malformed = await api.installMarket("demo", "1.0.0").catch((error: unknown) => error)
      expect(isUncertainOutcomeError(malformed)).toBe(true)
    }
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(200, undefined, true)))
    const truncated = await api.installMarket("demo", "1.0.0").catch((error: unknown) => error)
    expect(isUncertainOutcomeError(truncated)).toBe(true)
  })

  test("malformed market 2xx fields drive real-transport unknown reconciliation without saved pending", async () => {
    const calls: string[] = []
    let bundles = ["base"]
    const harness = realHarness(async (input, init) => {
      const path = String(input)
      calls.push(`${init?.method ?? "GET"} ${path}`)
      if (path === "/huaanwork/plugin/list") return jsonResponse(200, inventory("scope-a", bundles))
      if (path === "/api/desktop/settings") return jsonResponse(200, settings())
      if (path === "/api/huaanwork-market/catalog") return jsonResponse(200, catalog())
      if (path === "/api/huaanwork-market/state") return jsonResponse(200, state(false))
      if (path === "/api/huaanwork-market/operations/preview") return jsonResponse(200, preview())
      if (path === "/api/huaanwork-market/operations/execute") {
        bundles = ["base", "demo"]
        return jsonResponse(200, { bundles: "not-an-array", restarting: "not-a-boolean" })
      }
      throw new Error(`unexpected path ${path}`)
    })
    await activate(harness)
    await openPreview(harness)

    const result = await harness.controller.confirmMarket()

    expect(result.outcome).toBe("unknown")
    expect(harness.snapshot().operationError).toMatchObject({
      kind: "market-install",
      outcome: "unknown",
      target: "demo",
      message: "请求结果无法确认，变更可能已经保存。请先刷新本地清单核对，不要盲目重复提交。",
    })
    expect(harness.snapshot().pending).toEqual({
      saved: false,
      hasInstall: false,
      hasRemove: false,
      added: [],
      removed: [],
      uncertain: false,
    })
    expect(calls.filter(call => call.endsWith("/api/huaanwork-market/operations/execute"))).toHaveLength(1)
    expect(calls.filter(call => call.endsWith("/huaanwork/plugin/list"))).toHaveLength(2)
    expect(harness.snapshot().inventory.value?.bundles).toEqual(["base", "demo"])
  })

  test.each([
    ["market-unreachable"],
    ["internal"],
  ])("market install 502 %s is uncertain", async (code) => {
    const api = createPluginMarketApi()
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(502, {
      error: { code, message: "post-write restart failed" },
    })))

    const error = await api.installMarket("demo", "1.0.0").catch((cause: unknown) => cause)
    expect(error).toMatchObject({ code, status: 502, uncertainOutcome: true })
  })

  test("local rpc failures preserve status and classify plugin-error as uncertain at either status", async () => {
    const api = createPluginMarketApi()
    for (const status of [400, 500]) {
      vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(status, {
        error: { code: "plugin-error", message: "restart failed" },
      })))
      const error = await api.installLocal("/tmp/demo").catch((cause: unknown) => cause)
      expect(error).toMatchObject({ code: "plugin-error", status, uncertainOutcome: true })
    }

    vi.stubGlobal("fetch", vi.fn(async () => { throw Object.freeze({ reason: "reset" }) }))
    const frozen = await api.remove("demo").catch((cause: unknown) => cause)
    expect(frozen).toBeInstanceOf(Error)
    expect(isUncertainOutcomeError(frozen)).toBe(true)

    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(200, undefined)))
    const empty = await api.installLocal("/tmp/demo").catch((cause: unknown) => cause)
    expect(isUncertainOutcomeError(empty)).toBe(true)

    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(400, {
      error: { code: "bad-request", message: "bad source" },
    })))
    const definite = await api.installLocal("/tmp/demo").catch((cause: unknown) => cause)
    expect(definite).toMatchObject({ code: "bad-request", status: 400, uncertainOutcome: false })

    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(500, {
      error: { code: "plugin-pack-failed", message: "pnpm pack of the plugin source failed (exit 1)" },
    })))
    const packed = await api.installLocal("/tmp/demo").catch((cause: unknown) => cause)
    expect(packed).toMatchObject({ code: "plugin-pack-failed", status: 500, uncertainOutcome: false })

    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(500, {
      error: { code: "plugin-stage-failed", message: "plugin add: could not stage the local source into .market-artifacts (ENOTDIR)" },
    })))
    const staged = await api.installLocal("/tmp/demo").catch((cause: unknown) => cause)
    expect(staged).toMatchObject({ code: "plugin-stage-failed", status: 500, uncertainOutcome: false })

    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(400, {
      error: { code: "invalid-package-identity", message: "name mismatch" },
    })))
    const identity = await api.installMarket("demo", "1.0.0").catch((cause: unknown) => cause)
    expect(identity).toMatchObject({ code: "invalid-package-identity", status: 400, uncertainOutcome: false })
  })

  test("selectMarket uses per-call status and marks a saved 202 parse failure uncertain", async () => {
    const api = createPluginMarketApi()
    const first = deferred<Response>()
    const second = deferred<Response>()
    vi.stubGlobal("fetch", vi.fn()
      .mockImplementationOnce(() => first.promise)
      .mockImplementationOnce(() => second.promise))

    const savedButUnreadable = api.selectMarket("huaanwork-market")
    const explicitlyRejected = api.selectMarket("disabled")
    first.resolve(jsonResponse(202, undefined, true))
    second.resolve(jsonResponse(400, { error: { message: "rejected" } }))
    const [firstResult, secondResult] = await Promise.allSettled([savedButUnreadable, explicitlyRejected])

    expect(firstResult.status).toBe("rejected")
    expect(secondResult.status).toBe("rejected")
    expect(isUncertainOutcomeError(firstResult.status === "rejected" ? firstResult.reason : null)).toBe(true)
    expect(isUncertainOutcomeError(secondResult.status === "rejected" ? secondResult.reason : null)).toBe(false)

    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("offline") }))
    const network = await api.selectMarket("disabled").catch((cause: unknown) => cause)
    expect(isUncertainOutcomeError(network)).toBe(true)
  })

  test("restart transport maps market and desktop acknowledgements", async () => {
    const api = createPluginMarketApi()
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(200, { restarting: true })))
    await expect(api.restart("market-action")).resolves.toEqual({ status: "restarting" })

    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(200, { restarting: false, message: "cancelled" })))
    await expect(api.restart("market-action")).resolves.toEqual({ status: "cancelled", message: "cancelled" })

    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(202, { accepted: true })))
    await expect(api.restart("desktop-route")).resolves.toEqual({ status: "accepted" })
  })

  test("C20 concurrent source unknown and settings read do not contaminate each other", async () => {
    const requests: string[] = []
    const harness = realHarness(async (input) => {
      const path = String(input)
      requests.push(path)
      if (path === "/api/desktop/market/select") return jsonResponse(202, undefined, true)
      if (path === "/api/desktop/settings") return jsonResponse(200, settings("disabled"))
      throw new Error(`unexpected path ${path}`)
    })

    const [result] = await Promise.all([
      harness.controller.selectMarket("huaanwork-market"),
      harness.controller.refreshSettings(),
    ])

    expect(result.outcome).toBe("unknown")
    expect(harness.snapshot().operationError).toMatchObject({ kind: "source", outcome: "unknown" })
    expect(harness.snapshot().settings.phase).toBe("ready")
    expect(requests.filter(path => path === "/api/desktop/market/select")).toHaveLength(1)
  })
})

describe("C21 real transport reconciliation", () => {
  test("PM-I1 pre-write bad-request from the real plugin.add body is a definite failure and keeps retry open", async () => {
    const calls: string[] = []
    const harness = realHarness(async (input) => {
      const path = String(input)
      calls.push(path)
      if (path === "/huaanwork/plugin/list") return jsonResponse(200, inventory("scope-a", ["base"]))
      if (path === "/api/desktop/settings") return jsonResponse(200, settings("disabled"))
      if (path === "/huaanwork/plugin/add") {
        return jsonResponse(400, { error: { code: "bad-request", message: "remote plugin sources are not allowed: https://github.com/x/y" } })
      }
      throw new Error(`unexpected path ${path}`)
    })
    await activate(harness)

    const result = await harness.controller.installLocal("https://github.com/x/y")

    expect(result.outcome).toBe("failed")
    expect(harness.snapshot().operationError).toMatchObject({ kind: "local-install", outcome: "failed" })
    expect(harness.snapshot().operationError?.message ?? "").not.toContain("变更可能已经保存")
  })

  test("PM-I1 pre-write bad-request from the real plugin.remove body is a definite failure", async () => {
    const harness = realHarness(async (input) => {
      const path = String(input)
      if (path === "/huaanwork/plugin/list") return jsonResponse(200, inventory("scope-a", ["base", "demo"]))
      if (path === "/api/desktop/settings") return jsonResponse(200, settings("disabled"))
      if (path === "/huaanwork/plugin/remove") {
        return jsonResponse(400, { error: { code: "bad-request", message: "cannot remove protected package base" } })
      }
      throw new Error(`unexpected path ${path}`)
    })
    await activate(harness)

    const result = await harness.controller.remove("base")

    expect(result.outcome).toBe("failed")
    expect(harness.snapshot().operationError).toMatchObject({ kind: "remove", outcome: "failed" })
  })

  test("C21a plugin-error after local add is unknown and rereads exactly once", async () => {
    const calls: Array<{ path: string; method?: string }> = []
    let bundles = ["base"]
    const harness = realHarness(async (input, init) => {
      const path = String(input)
      calls.push({ path, method: init?.method })
      if (path === "/huaanwork/plugin/list") return jsonResponse(200, inventory("scope-a", bundles))
      if (path === "/api/desktop/settings") return jsonResponse(200, settings("disabled"))
      if (path === "/huaanwork/plugin/add") {
        bundles = ["base", "demo"]
        return jsonResponse(400, { error: { code: "plugin-error", message: "restart failed after write" } })
      }
      throw new Error(`unexpected path ${path}`)
    })
    await activate(harness)

    const result = await harness.controller.installLocal("/tmp/original-source")

    expect(result.outcome).toBe("unknown")
    expect(harness.snapshot().operationError).toMatchObject({
      kind: "local-install",
      outcome: "unknown",
      target: "/tmp/original-source",
    })
    expect(harness.snapshot().operationError?.message).toBe("请求结果无法确认，变更可能已经保存。请先刷新本地清单核对，不要盲目重复提交。")
    expect(calls.filter(call => call.path === "/huaanwork/plugin/add")).toHaveLength(1)
    expect(calls.filter(call => call.path === "/huaanwork/plugin/list")).toHaveLength(2)
    expect(harness.snapshot().inventory).toMatchObject({ phase: "ready", value: { bundles: ["base", "demo"] } })
    expect(harness.snapshot().pending).toEqual({
      saved: false,
      hasInstall: false,
      hasRemove: false,
      added: [],
      removed: [],
      uncertain: false,
    })
    expect(harness.snapshot().notice?.text ?? "").not.toContain("安装失败")
  })

  test("C21b plugin-error after remove is unknown and reconciles the remaining base", async () => {
    const calls: string[] = []
    let bundles = ["base", "demo"]
    const harness = realHarness(async (input, init) => {
      const path = String(input)
      calls.push(`${init?.method ?? "GET"} ${path}`)
      if (path === "/huaanwork/plugin/list") return jsonResponse(200, inventory("scope-a", bundles))
      if (path === "/api/desktop/settings") return jsonResponse(200, settings("disabled"))
      if (path === "/huaanwork/plugin/remove") {
        bundles = ["base"]
        return jsonResponse(400, { error: { code: "plugin-error", message: "restart failed after write" } })
      }
      throw new Error(`unexpected path ${path}`)
    })
    await activate(harness)

    const result = await harness.controller.remove("demo")

    expect(result.outcome).toBe("unknown")
    expect(harness.snapshot().operationError).toMatchObject({ kind: "remove", outcome: "unknown", target: "demo" })
    expect(harness.snapshot().operationError?.message).toBe("请求结果无法确认，变更可能已经保存。请先刷新本地清单核对，不要盲目重复提交。")
    expect(calls.filter(call => call.endsWith("/huaanwork/plugin/remove"))).toHaveLength(1)
    expect(calls.filter(call => call.endsWith("/huaanwork/plugin/list"))).toHaveLength(2)
    expect(harness.snapshot().inventory.value?.bundles).toEqual(["base"])
    expect(harness.snapshot().pending).toEqual({
      saved: false,
      hasInstall: false,
      hasRemove: false,
      added: [],
      removed: [],
      uncertain: false,
    })
  })

  test("C21c internal after market execute is unknown and only visible market state is probed", async () => {
    const calls: string[] = []
    let bundles = ["base"]
    const harness = realHarness(async (input, init) => {
      const path = String(input)
      calls.push(`${init?.method ?? "GET"} ${path}`)
      if (path === "/huaanwork/plugin/list") return jsonResponse(200, inventory("scope-a", bundles))
      if (path === "/api/desktop/settings") return jsonResponse(200, settings())
      if (path === "/api/huaanwork-market/catalog") return jsonResponse(200, catalog())
      if (path === "/api/huaanwork-market/state") return jsonResponse(200, state(false))
      if (path === "/api/huaanwork-market/operations/preview") return jsonResponse(200, preview("@huaanwork/sample", "1.2.3"))
      if (path === "/api/huaanwork-market/operations/execute") {
        bundles = ["base", "@huaanwork/sample"]
        return jsonResponse(500, { error: { code: "internal", message: "Internal Server Error" } })
      }
      throw new Error(`unexpected path ${path}`)
    })
    await activate(harness)
    await openPreview(harness, card("@huaanwork/sample", "1.2.3"))
    const stateBefore = calls.filter(call => call.endsWith("/api/huaanwork-market/state")).length

    const result = await harness.controller.confirmMarket()

    expect(result.outcome).toBe("unknown")
    expect(harness.snapshot().operationError).toMatchObject({
      kind: "market-install",
      outcome: "unknown",
      target: "@huaanwork/sample",
    })
    expect(harness.snapshot().operationError?.message).toBe("请求结果无法确认，变更可能已经保存。请先刷新本地清单核对，不要盲目重复提交。")
    expect(calls.filter(call => call.endsWith("/api/huaanwork-market/operations/execute"))).toHaveLength(1)
    expect(calls.filter(call => call.endsWith("/huaanwork/plugin/list"))).toHaveLength(2)
    expect(calls.filter(call => call.endsWith("/api/huaanwork-market/state"))).toHaveLength(stateBefore + 1)
    expect(harness.snapshot().inventory.value?.bundles).toContain("@huaanwork/sample")
    expect(harness.snapshot().pending).toEqual({
      saved: false,
      hasInstall: false,
      hasRemove: false,
      added: [],
      removed: [],
      uncertain: false,
    })
  })

  test("G4-I4 invalid-package-identity from market execute is a definite install-gate failure", async () => {
    const harness = realHarness(async (input) => {
      const path = String(input)
      if (path === "/huaanwork/plugin/list") return jsonResponse(200, inventory())
      if (path === "/api/desktop/settings") return jsonResponse(200, settings())
      if (path === "/api/huaanwork-market/catalog") return jsonResponse(200, catalog())
      if (path === "/api/huaanwork-market/state") return jsonResponse(200, state(false))
      if (path === "/api/huaanwork-market/operations/preview") return jsonResponse(200, preview("@huaanwork/sample", "1.2.3"))
      if (path === "/api/huaanwork-market/operations/execute") {
        return jsonResponse(400, { error: { code: "invalid-package-identity", message: "name mismatch" } })
      }
      throw new Error(`unexpected path ${path}`)
    })
    await activate(harness)
    await openPreview(harness, card("@huaanwork/sample", "1.2.3"))

    const result = await harness.controller.confirmMarket()

    expect(result.outcome).toBe("failed")
    expect(harness.snapshot().operationError).toMatchObject({
      kind: "market-install",
      outcome: "failed",
      target: "@huaanwork/sample",
    })
    expect(harness.snapshot().operationError?.message).toContain("插件未通过安装预检")
    expect(harness.snapshot().pending.saved).toBe(false)
  })
})

describe("quality review transport deadlines and controller races", () => {
  test("G4-I1 market execute does not abort while fetch is still waiting on the host", async () => {
    vi.useFakeTimers()
    const api = createPluginMarketApi()
    const fetchMock = vi.fn((_input: unknown, init?: RequestInit) => {
      expect(init?.signal).toBeUndefined()
      return new Promise<Response>(() => {})
    })
    vi.stubGlobal("fetch", fetchMock)
    let settled = false
    void api.installMarket("demo", "1.0.0").then(() => { settled = true }, () => { settled = true })

    await vi.advanceTimersByTimeAsync(60_000)

    expect(settled).toBe(false)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
  })

  test("G4-I1 market execute does not abort when the response body is still unread", async () => {
    vi.useFakeTimers()
    const api = createPluginMarketApi()
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: () => new Promise<unknown>(() => {}),
    } as unknown as Response))
    vi.stubGlobal("fetch", fetchMock)
    let settled = false
    void api.installMarket("demo", "1.0.0").then(() => { settled = true }, () => { settled = true })

    await vi.advanceTimersByTimeAsync(60_000)

    expect(settled).toBe(false)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
  })

  test("I-1 state and settings pending fetches settle before the remote observation budget", async () => {
    vi.useFakeTimers()
    const api = createPluginMarketApi()
    const fetchMock = vi.fn(() => new Promise<Response>(() => {}))
    vi.stubGlobal("fetch", fetchMock)
    const stateOutcome = api.state().catch((error: unknown) => error)
    let stateSettled = false
    void stateOutcome.then(() => { stateSettled = true })

    await vi.advanceTimersByTimeAsync(60_000)

    expect(stateSettled).toBe(true)
    expect(await stateOutcome).toMatchObject({ code: "market-unreachable", uncertainOutcome: false })
    expect(vi.getTimerCount()).toBe(0)

    const settingsOutcome = api.settings().catch((error: unknown) => error)
    let settingsSettled = false
    void settingsOutcome.then(() => { settingsSettled = true })
    await vi.advanceTimersByTimeAsync(60_000)

    expect(settingsSettled).toBe(true)
    expect(await settingsOutcome).toBeInstanceOf(Error)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(vi.getTimerCount()).toBe(0)
  })

  test("I-1 selectMarket preserves saved-202 uncertain semantics when its JSON body never settles", async () => {
    vi.useFakeTimers()
    const api = createPluginMarketApi()
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 202,
      json: () => new Promise<unknown>(() => {}),
    } as unknown as Response))
    vi.stubGlobal("fetch", fetchMock)
    const outcome = api.selectMarket("huaanwork-market").catch((error: unknown) => error)
    let settled = false
    void outcome.then(() => { settled = true })

    await vi.advanceTimersByTimeAsync(60_000)

    expect(settled).toBe(true)
    expect(await outcome).toMatchObject({ status: 202, uncertainOutcome: true })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
  })

  test("I-2 a second lost during same-scope ready keeps observation paused and blocks owned refreshes", async () => {
    vi.useFakeTimers()
    const harness = makeHarness({ state: vi.fn(async () => state(true)) })
    await activate(harness)
    harness.controller.connectionLost()
    const nextInventory = deferred<PluginInventoryView>()
    harness.api.inventory.mockImplementationOnce(() => nextInventory.promise)
    const ready = harness.controller.connectionReady()
    harness.controller.connectionLost()
    const counts = {
      settings: harness.api.settings.mock.calls.length,
      catalog: harness.api.catalog.mock.calls.length,
      state: harness.api.state.mock.calls.length,
    }

    nextInventory.resolve(inventory())
    await ready
    await vi.advanceTimersByTimeAsync(10_000)

    expect(harness.snapshot().observingConnection).toBe(true)
    expect(harness.api.settings).toHaveBeenCalledTimes(counts.settings)
    expect(harness.api.catalog).toHaveBeenCalledTimes(counts.catalog)
    expect(harness.api.state).toHaveBeenCalledTimes(counts.state)
    expect(harness.snapshot().remoteExecuting).toBe(true)
  })

  test("I-2 a second lost during scope adoption blocks adoption-owned remote reads", async () => {
    vi.useFakeTimers()
    const harness = makeHarness({ state: vi.fn(async () => state(true)) })
    await activate(harness)
    harness.controller.connectionLost()
    const nextInventory = deferred<PluginInventoryView>()
    harness.api.inventory.mockImplementationOnce(() => nextInventory.promise)
    const ready = harness.controller.connectionReady()
    harness.controller.connectionLost()
    const counts = {
      settings: harness.api.settings.mock.calls.length,
      catalog: harness.api.catalog.mock.calls.length,
      state: harness.api.state.mock.calls.length,
    }

    nextInventory.resolve(inventory("scope-b", ["new-scope"]))
    await ready
    await vi.advanceTimersByTimeAsync(10_000)

    expect(harness.snapshot().observingConnection).toBe(true)
    expect(harness.api.settings).toHaveBeenCalledTimes(counts.settings)
    expect(harness.api.catalog).toHaveBeenCalledTimes(counts.catalog)
    expect(harness.api.state).toHaveBeenCalledTimes(counts.state)
  })

  test("I-3 a winning public refreshSettings completes the pending refresh exactly once", async () => {
    const first = deferred<DesktopSettingsView>()
    const second = deferred<DesktopSettingsView>()
    const harness = makeHarness()
    await activate(harness)
    harness.api.settings
      .mockImplementationOnce(() => first.promise)
      .mockImplementationOnce(() => second.promise)
    const refreshing = harness.controller.refresh()
    const publicRead = harness.controller.refreshSettings()
    const settingsBefore = harness.api.settings.mock.calls.length - 2
    harness.api.catalog.mockClear()
    harness.api.state.mockClear()

    second.resolve(settings())
    await expect(publicRead).resolves.toEqual(settings())
    first.resolve(settings())
    await refreshing
    await flush()

    expect(harness.api.settings).toHaveBeenCalledTimes(settingsBefore + 2)
    expect(harness.api.catalog).toHaveBeenCalledTimes(1)
    expect(harness.api.state).toHaveBeenCalledTimes(1)
  })

  test("I-3 a winning public refreshSettings failure still probes once without duplicate requests", async () => {
    const first = deferred<DesktopSettingsView>()
    const second = deferred<DesktopSettingsView>()
    const harness = makeHarness()
    await activate(harness)
    harness.api.settings
      .mockImplementationOnce(() => first.promise)
      .mockImplementationOnce(() => second.promise)
    const refreshing = harness.controller.refresh()
    const publicRead = harness.controller.refreshSettings()
    const settingsBefore = harness.api.settings.mock.calls.length - 2
    harness.api.catalog.mockClear()
    harness.api.state.mockClear()

    second.reject(new Error("public settings failed"))
    await expect(publicRead).resolves.toBeNull()
    first.resolve(settings())
    await refreshing
    await flush()

    expect(harness.snapshot().settings.phase).toBe("error")
    expect(harness.api.settings).toHaveBeenCalledTimes(settingsBefore + 2)
    expect(harness.api.catalog).toHaveBeenCalledTimes(1)
    expect(harness.api.state).toHaveBeenCalledTimes(1)
  })

  test("I-4 post-write reconciliation follows A→B→C until C succeeds", async () => {
    const first = deferred<PluginInventoryView>()
    const second = deferred<PluginInventoryView>()
    const third = deferred<PluginInventoryView>()
    const harness = makeHarness({
      installLocal: vi.fn(async () => ({ bundles: ["base"] })),
    })
    await activate(harness)
    harness.api.inventory
      .mockImplementationOnce(() => first.promise)
      .mockImplementationOnce(() => second.promise)
      .mockImplementationOnce(() => third.promise)
    const writing = harness.controller.installLocal("/tmp/demo")
    await flush(2)
    const refreshingB = harness.controller.refreshInventory()
    await flush()
    const refreshingC = harness.controller.refreshInventory()
    let writeSettled = false
    void writing.then(() => { writeSettled = true })
    await flush()

    expect(writeSettled).toBe(false)
    third.resolve(inventory("scope-a", ["base", "c"]))
    await Promise.all([writing, refreshingB, refreshingC])

    expect(harness.snapshot().inventory.value?.bundles).toEqual(["base", "c"])
    expect(harness.snapshot().pending).toMatchObject({
      saved: true,
      added: ["c"],
      uncertain: false,
    })
  })

  test("I-4 post-write reconciliation follows A→B→C and preserves C failure uncertainty", async () => {
    const first = deferred<PluginInventoryView>()
    const second = deferred<PluginInventoryView>()
    const third = deferred<PluginInventoryView>()
    const harness = makeHarness()
    await activate(harness)
    harness.api.inventory
      .mockImplementationOnce(() => first.promise)
      .mockImplementationOnce(() => second.promise)
      .mockImplementationOnce(() => third.promise)
    const writing = harness.controller.installLocal("/tmp/demo")
    await flush(2)
    const refreshingB = harness.controller.refreshInventory()
    await flush()
    const refreshingC = harness.controller.refreshInventory()
    let writeSettled = false
    void writing.then(() => { writeSettled = true })
    await flush()

    expect(writeSettled).toBe(false)
    third.reject(new Error("C inventory failed"))
    await Promise.all([writing, refreshingB, refreshingC])

    expect(harness.snapshot().inventory.phase).toBe("error")
    expect(harness.snapshot().pending).toMatchObject({ saved: true, uncertain: true })
  })

  test("I-5 real catalog and preview transports reject non-JSON 2xx bodies", async () => {
    const api = createPluginMarketApi()
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(200, undefined, true)))
    await expect(api.catalog()).rejects.toThrow()
    await expect(api.preview("demo", "1.0.0")).rejects.toThrow()
  })

  test("I-5 a non-JSON catalog response becomes a controlled controller error", async () => {
    const harness = realHarness(async (input) => {
      const path = String(input)
      if (path === "/huaanwork/plugin/list") return jsonResponse(200, inventory())
      if (path === "/api/desktop/settings") return jsonResponse(200, settings())
      if (path === "/api/huaanwork-market/state") return jsonResponse(200, state(false))
      if (path === "/api/huaanwork-market/catalog") return jsonResponse(200, undefined, true)
      throw new Error(`unexpected path ${path}`)
    })
    await activate(harness)

    expect(harness.snapshot().catalog.phase).toBe("error")
    expect(harness.snapshot().catalog.value).toBeNull()
    expect(harness.snapshot().catalog.error).not.toBeNull()
    expect(harness.snapshot().marketState.phase).toBe("ready")
  })

  test("I-5 a non-JSON preview response becomes previewError instead of an undefined detail", async () => {
    const harness = realHarness(async (input) => {
      const path = String(input)
      if (path === "/huaanwork/plugin/list") return jsonResponse(200, inventory())
      if (path === "/api/desktop/settings") return jsonResponse(200, settings("disabled"))
      if (path === "/api/huaanwork-market/operations/preview") return jsonResponse(200, undefined, true)
      throw new Error(`unexpected path ${path}`)
    })
    await activate(harness)

    await harness.controller.requestPreview(card())

    expect(harness.snapshot().preview).toBeNull()
    expect(harness.snapshot().previewLoading).toBe(false)
    expect(harness.snapshot().previewError).not.toBeNull()
  })

  test("PM-M1 preview title falls back to the package name for a whitespace-only displayName", async () => {
    const harness = makeHarness({ settings: vi.fn(async () => settings("disabled")) })
    await activate(harness)
    const target = card()
    target.item.displayName = "   "

    await harness.controller.requestPreview(target)

    expect(harness.snapshot().preview?.displayName).toBe(target.packageName)
  })

  test("PM-I2 leaving and returning while remote install is observed keeps the poll budget when state reads keep failing", async () => {
    vi.useFakeTimers()
    const harness = makeHarness({ state: vi.fn(async () => state(true)) })
    await activate(harness)
    expect(harness.snapshot().remoteExecuting).toBe(true)

    harness.controller.setVisible(false, false)
    harness.api.state.mockRejectedValue(new Error("market unreachable"))
    harness.controller.setVisible(true, false)
    await vi.advanceTimersByTimeAsync(10_000)

    expect(harness.snapshot().remoteExecuting).toBe(false)
    expect(harness.snapshot().notice?.text).toBe("无法确认远端市场安装状态，已解除界面锁定；请刷新状态确认。")
  })

  test("M-2 a valid manual state success resets consecutive failures but not the total budget", async () => {
    vi.useFakeTimers()
    const harness = makeHarness({ state: vi.fn(async () => state(true)) })
    await activate(harness)
    harness.api.state
      .mockRejectedValueOnce(new Error("poll failure 1"))
      .mockRejectedValueOnce(new Error("poll failure 2"))
    await vi.advanceTimersByTimeAsync(4000)
    expect(harness.snapshot().remoteExecuting).toBe(true)

    harness.api.state.mockResolvedValueOnce(state(true))
    await harness.controller.refreshMarketState()
    harness.api.state.mockRejectedValueOnce(new Error("poll failure after manual success"))
    await vi.advanceTimersByTimeAsync(2000)
    expect(harness.snapshot().remoteExecuting).toBe(true)

    harness.api.state.mockResolvedValue(state(true))
    await vi.advanceTimersByTimeAsync(594_000)

    expect(harness.snapshot().remoteExecuting).toBe(false)
    expect(harness.snapshot().notice?.text).toBe("无法确认远端市场安装状态，已解除界面锁定；请刷新状态确认。")
  })
})

describe("usePluginMarket", () => {
  test("StrictMode replay does not permanently dispose the owned controller", async () => {
    const harness = makeHarness({ settings: vi.fn(async () => settings("disabled")) })
    vi.spyOn(marketApiModule, "createPluginMarketApi").mockReturnValue(harness.api)
    const eventDisposer = vi.fn()
    const exitDisposer = vi.fn()
    vi.mocked(onSidecarEvent).mockResolvedValue(eventDisposer)
    vi.mocked(onSidecarExit).mockResolvedValue(exitDisposer)
    let latest: ReturnType<typeof usePluginMarket> | null = null
    const current = () => latest as NonNullable<typeof latest>
    function Probe(): null {
      latest = usePluginMarket({ marketVisible: true, settingsVisible: false })
      return null
    }
    const container = document.createElement("div")
    document.body.append(container)
    const root = createRoot(container)
    roots.push(root)

    await act(async () => {
      root.render(createElement(StrictMode, null, createElement(Probe)))
      await flush()
    })
    expect(current().snapshot.inventory.phase).toBe("ready")

    await act(async () => {
      const result = await current().controller.installLocal("/tmp/hook")
      expect(result.outcome).toBe("saved")
    })
    expect(current().snapshot.pending.hasInstall).toBe(true)

    await act(async () => {
      root.unmount()
      await flush()
    })
    expect(eventDisposer).toHaveBeenCalled()
    expect(exitDisposer).toHaveBeenCalled()
    container.remove()
  })

  test("a late asynchronous event disposer is invoked immediately after effect cleanup", async () => {
    const harness = makeHarness()
    vi.spyOn(marketApiModule, "createPluginMarketApi").mockReturnValue(harness.api)
    const subscription = deferred<() => void>()
    vi.mocked(onSidecarEvent).mockImplementation(() => subscription.promise)
    const container = document.createElement("div")
    const root = createRoot(container)
    roots.push(root)
    function Probe(): null {
      usePluginMarket({ marketVisible: false, settingsVisible: false })
      return null
    }

    await act(async () => {
      root.render(createElement(Probe))
      await flush()
    })
    await act(async () => {
      root.unmount()
      await flush()
    })
    const disposer = vi.fn()
    subscription.resolve(disposer)
    await flush()

    expect(disposer).toHaveBeenCalledTimes(1)
  })
})
