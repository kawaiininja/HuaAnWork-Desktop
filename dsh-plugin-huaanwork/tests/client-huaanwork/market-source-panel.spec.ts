// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, createElement, useSyncExternalStore } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import type {
  DesktopMarketProvider,
  DesktopSettingsView,
} from "../../src/client/desktop-settings-api.ts";
import MarketSourcePanel from "../../src/client-huaanwork/MarketSourcePanel.tsx";
import type { MarketStateView } from "../../src/client-huaanwork/logic/market.ts";
import { createPluginMarketApi, type PluginMarketApi } from "../../src/client-huaanwork/logic/marketApi.ts";
import {
  createPluginMarketController,
  type PluginMarketController,
} from "../../src/client-huaanwork/logic/pluginMarketController.ts";

const MARKET_ORIGIN = "http://market.intra.example:8787";

let root: Root | undefined;
let container: HTMLDivElement | undefined;
const controllers: PluginMarketController[] = [];

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function settingsView(
  requested: DesktopMarketProvider,
  effective: DesktopMarketProvider,
): DesktopSettingsView {
  return {
    current: "default",
    profiles: [{ name: "default", exists: true, webCapable: true, selectable: true, deletable: false }],
    aa: { requested: false, effective: false },
    market: { requested, effective, legacyDefaulted: false },
    web: {
      localUrl: `http://127.0.0.1:53000/?token=${"a".repeat(43)}`,
      lanUrls: [],
      lanState: "inactive",
      lanError: null,
      lanCaFingerprint: null,
      lanCaUrls: [],
    },
  };
}

function marketStateView(ready = true): MarketStateView {
  return {
    provider: "huaanwork-market",
    origin: MARKET_ORIGIN,
    executing: false,
    verification: { ready, ...(ready ? { currentKeyId: "ab".repeat(32) } : {}) },
    catalog: { maxAcceptedRevision: 7 },
    desktopActions: { requestRestart: true },
  };
}

function createFakeApi(overrides: Partial<PluginMarketApi> = {}): PluginMarketApi {
  return {
    inventory: vi.fn(async () => ({
      scope: "source-scope",
      basis: "manifest" as const,
      bundles: [],
      immutable: [],
      dependencyNames: [],
    })),
    catalog: vi.fn(async () => {
      throw new Error("catalog unused");
    }),
    state: vi.fn(async () => marketStateView()),
    settings: vi.fn(async () => settingsView("disabled", "disabled")),
    preview: vi.fn(async () => {
      throw new Error("preview unused");
    }),
    installMarket: vi.fn(async () => ({ bundles: [] })),
    installLocal: vi.fn(async () => ({ bundles: [] })),
    remove: vi.fn(async () => ({ bundles: [] })),
    selectMarket: vi.fn(async () => ({ accepted: true as const, restartRequired: true })),
    restart: vi.fn(async () => ({ status: "accepted" as const })),
    ...overrides,
  };
}

function SourcePanelHarness({
  controller,
  onConfirmingChange,
}: {
  controller: PluginMarketController;
  onConfirmingChange?: (open: boolean) => void;
}) {
  const snapshot = useSyncExternalStore(controller.subscribe, controller.getSnapshot);
  return createElement(MarketSourcePanel, {
    snapshot,
    controller,
    onConfirmingChange,
  });
}

async function mountSourcePanel(
  api: PluginMarketApi,
  options: { onConfirmingChange?: (open: boolean) => void; visible?: boolean } = {},
): Promise<{ view: HTMLDivElement; controller: PluginMarketController }> {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  const controller = createPluginMarketController(api);
  controllers.push(controller);
  if (options.visible !== false) controller.setVisible(false, true);
  await act(async () => {
    root!.render(
      createElement(SourcePanelHarness, {
        controller,
        onConfirmingChange: options.onConfirmingChange,
      }),
    );
  });
  await act(async () => {});
  return { view: container, controller };
}

function buttonByText(view: ParentNode, label: string): HTMLButtonElement {
  const button = [...view.querySelectorAll("button")].find((item) => (item.textContent ?? "").trim() === label);
  if (!button) throw new Error(`button not found: ${label}`);
  return button as HTMLButtonElement;
}

function panelSource(): string {
  return readFileSync(
    resolve(import.meta.dirname, "../../src/client-huaanwork/MarketSourcePanel.tsx"),
    "utf8",
  );
}

function stylesSource(): string {
  return readFileSync(
    resolve(import.meta.dirname, "../../src/client-huaanwork/styles.css"),
    "utf8",
  );
}

function cssBlock(css: string, header: string): string | null {
  const start = css.indexOf(header);
  if (start < 0) return null;
  const open = css.indexOf("{", start);
  const close = css.indexOf("}", open);
  if (open < 0 || close < 0) return null;
  return css.slice(open + 1, close);
}

afterEach(async () => {
  await act(async () => {
    root?.unmount();
  });
  while (controllers.length > 0) controllers.pop()?.dispose();
  root = undefined;
  container?.remove();
  container = undefined;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("MarketSourcePanel copy & style invariants (D4 / P3-2 / P3-4)", () => {
  it("keeps the honest single-trusted-source statement without milestone promises or disabled box", () => {
    const src = panelSource();
    expect(src).not.toMatch(/将在\s*M\d+\s*提供/u);
    expect(src).not.toContain("market-source-disabled");
    expect(src).toContain("当前仅支持企业统一配置的单一受信任源。");
    expect(src).not.toContain("本地安装」页签");
  });

  it("gives .plugin-confirm-dialog .banner var(--radius-md) and .market-switch:focus-visible a ring (P3-2 / P3-4)", () => {
    const css = stylesSource();
    const bannerBlock = cssBlock(css, ".plugin-confirm-dialog .banner {");
    expect(bannerBlock).not.toBeNull();
    expect(bannerBlock).toContain("border-radius: var(--radius-md);");

    expect(css).toContain(".market-switch:focus-visible");
    expect(css).toMatch(/\.market-switch:focus-visible[\s\S]*?box-shadow:\s*0 0 0 3px var\(--accent-soft\);/);
  });
});

describe("MarketSourcePanel settings × marketState matrix", () => {
  it("disabled / disabled renders unchecked switch, skips state, and avoids inventing default URLs", async () => {
    const api = createFakeApi({
      settings: vi.fn(async () => settingsView("disabled", "disabled")),
    });
    const { view } = await mountSourcePanel(api);

    const toggle = view.querySelector<HTMLInputElement>('input[type="checkbox"][role="switch"]');
    expect(toggle).not.toBeNull();
    expect(toggle!.checked).toBe(false);
    expect(api.state).not.toHaveBeenCalled();
    expect(view.textContent).toContain("当前仅支持企业统一配置的单一受信任源。");
    expect(view.textContent).not.toContain(MARKET_ORIGIN);

    const details = view.querySelector("details.market-details") as HTMLDetailsElement;
    expect(details).not.toBeNull();
    expect(details.open).toBe(false);
    expect(details.querySelector("summary")?.getAttribute("tabindex")).toBe("0");
  });

  it("huaanwork-market / disabled keeps switch checked with restart banner without claiming running", async () => {
    const api = createFakeApi({
      settings: vi.fn(async () => settingsView("huaanwork-market", "disabled")),
    });
    const { view } = await mountSourcePanel(api);

    const toggle = view.querySelector<HTMLInputElement>('[role="switch"]');
    expect(toggle?.checked).toBe(true);
    expect(api.state).not.toHaveBeenCalled();
    const banner = view.querySelector('[data-testid="restart-pending-banner"]');
    expect(banner).not.toBeNull();
    expect(banner!.textContent).toContain("重启应用后生效");
    expect(view.textContent).not.toContain("信任锚已配置");
    expect(view.textContent).not.toContain("当前目录已验签");
  });

  it("disabled / huaanwork-market keeps switch unchecked, shows running-until-restart, and loads state", async () => {
    const api = createFakeApi({
      settings: vi.fn(async () => settingsView("disabled", "huaanwork-market")),
    });
    const { view } = await mountSourcePanel(api);

    const toggle = view.querySelector<HTMLInputElement>('[role="switch"]');
    expect(toggle?.checked).toBe(false);
    expect(api.state).toHaveBeenCalledTimes(1);
    expect(view.textContent).toContain("当前仍运行");
    expect(view.textContent).toContain("重启后停用");
    expect(view.querySelector('[data-testid="restart-pending-banner"]')).not.toBeNull();
  });

  it("huaanwork-market / huaanwork-market reads state and labels trust anchor honestly", async () => {
    const api = createFakeApi({
      settings: vi.fn(async () => settingsView("huaanwork-market", "huaanwork-market")),
      state: vi.fn(async () => marketStateView(true)),
    });
    const { view } = await mountSourcePanel(api);

    expect(view.querySelector<HTMLInputElement>('[role="switch"]')?.checked).toBe(true);
    expect(view.querySelector('[data-testid="restart-pending-banner"]')).toBeNull();
    expect(view.textContent).toContain("市场设置");
    expect(view.textContent).toContain("关闭后，仍可管理与安装本地插件。");
    expect(view.textContent).toContain("来源地址由企业部署方配置，此处不可修改。");
    expect(view.textContent).toContain("当前仅支持企业统一配置的单一受信任源。");
    expect(view.textContent).toContain("信任锚已配置");
    expect(view.textContent).not.toContain("当前目录已验签");
    const details = view.querySelector("details.market-details") as HTMLDetailsElement;
    expect(details.open).toBe(false);
    expect(details.textContent).toContain(MARKET_ORIGIN);
    expect(details.textContent).toContain("ab".repeat(32));
    expect(details.textContent).toContain("7");
    expect(view.querySelectorAll('input[type="text"], input[type="url"], textarea')).toHaveLength(0);
  });

  it("settings loading hides switch and settings error offers retry", async () => {
    const pending = deferred<DesktopSettingsView>();
    const api = createFakeApi({
      settings: vi.fn()
        .mockReturnValueOnce(pending.promise)
        .mockRejectedValueOnce(new Error("settings down"))
        .mockResolvedValueOnce(settingsView("disabled", "disabled")),
    });
    const { view, controller } = await mountSourcePanel(api);

    // Loading state: never renders a fake unchecked switch or broken details text.
    expect(view.querySelector('[role="switch"]')).toBeNull();
    expect(view.textContent).toContain("正在读取当前市场来源");
    expect(view.textContent).toContain("正在读取来源与校验信息");
    expect(view.textContent).not.toContain("当前生效来源为 ");

    await act(async () => {
      pending.resolve(settingsView("disabled", "disabled"));
      await Promise.resolve();
    });
    // Force an error refresh to verify error + retry UI.
    await act(async () => {
      await controller.refreshSettings();
    });
    expect(view.querySelector('[role="switch"]')).toBeNull();
    expect(view.textContent).toContain("无法读取当前市场来源");

    await act(async () => {
      buttonByText(view, "重试").click();
    });
    expect(view.querySelector('[role="switch"]')).not.toBeNull();
  });

  it("effective huaanwork-market with state 404 shows ErrorPanel and retries via refreshMarketState only (D10)", async () => {
    let stateFail = true;
    const api = createFakeApi({
      settings: vi.fn(async () => settingsView("huaanwork-market", "huaanwork-market")),
      state: vi.fn(async () => {
        if (stateFail) {
          const err = new Error("not found") as Error & { code?: string; status?: number };
          err.code = "not-found";
          err.status = 404;
          throw err;
        }
        return marketStateView();
      }),
    });
    const { view } = await mountSourcePanel(api);

    const errPanel = view.querySelector(".market-error");
    expect(errPanel).not.toBeNull();
    expect(errPanel!.textContent).toContain("市场接口暂不可用");
    expect(errPanel!.textContent).not.toContain("设置 → 插件");
    expect(errPanel!.textContent).not.toContain("→");

    const settingsCallsBefore = vi.mocked(api.settings).mock.calls.length;
    stateFail = false;
    await act(async () => {
      buttonByText(errPanel!, "重试").click();
    });
    expect(api.state).toHaveBeenCalledTimes(2);
    expect(api.settings).toHaveBeenCalledTimes(settingsCallsBefore);
    expect(view.querySelector(".market-error")).toBeNull();
    expect(view.textContent).toContain(MARKET_ORIGIN);
  });

  it("legacy provider exposes exact id, unchecked switch, and disable/enable confirmations", async () => {
    const api = createFakeApi({
      settings: vi.fn(async () => settingsView("community-market", "community-market")),
    });
    const { view } = await mountSourcePanel(api);

    expect(view.textContent).toContain("community-market");
    expect(view.textContent).not.toContain("dsh-market");
    const toggle = view.querySelector<HTMLInputElement>('[role="switch"]')!;
    expect(toggle.checked).toBe(false);

    // 停用当前来源 → confirming = disabled
    await act(async () => {
      buttonByText(view, "停用当前来源").click();
    });
    const disableDialog = view.querySelector('[role="dialog"][aria-modal="true"]') as HTMLElement;
    expect(disableDialog).not.toBeNull();
    expect(disableDialog.textContent).toContain("关闭后不加载市场");
    await act(async () => {
      buttonByText(disableDialog, "取消").click();
    });
    expect(view.querySelector('[role="dialog"][aria-modal="true"]')).toBeNull();

    // Switch click → confirming = huaanwork-market
    await act(async () => {
      toggle.click();
    });
    const enableDialog = view.querySelector('[role="dialog"][aria-modal="true"]') as HTMLElement;
    expect(enableDialog).not.toBeNull();
    expect(enableDialog.textContent).toContain("启用后重启加载企业内网市场");
  });
});

describe("MarketSourcePanel confirmation, errors, Escape and persistent restart", () => {
  it("document Escape closes PluginConfirmDialog even when focus moved outside (C1)", async () => {
    const api = createFakeApi({
      settings: vi.fn(async () => settingsView("disabled", "disabled")),
    });
    const onConfirmingChange = vi.fn();
    const { view } = await mountSourcePanel(api, { onConfirmingChange });

    const toggle = view.querySelector<HTMLInputElement>('[role="switch"]')!;
    await act(async () => {
      toggle.click();
    });
    expect(onConfirmingChange).toHaveBeenLastCalledWith(true);
    const dialog = view.querySelector('[role="dialog"][aria-modal="true"]') as HTMLElement;
    expect(dialog).not.toBeNull();

    const outside = view.querySelector<HTMLElement>("details.market-details summary")!;
    outside.focus();
    expect(dialog.contains(document.activeElement)).toBe(false);

    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(view.querySelector('[role="dialog"][aria-modal="true"]')).toBeNull();
    expect(onConfirmingChange).toHaveBeenLastCalledWith(false);
    expect(api.selectMarket).not.toHaveBeenCalled();
  });

  it("save failed keeps dialog open with retry and preserves requested; save unknown locks confirm until refreshed", async () => {
    const api = createFakeApi({
      settings: vi.fn()
        .mockResolvedValueOnce(settingsView("disabled", "disabled"))
        .mockRejectedValueOnce(new Error("refresh failed"))
        .mockResolvedValueOnce(settingsView("huaanwork-market", "disabled")),
      selectMarket: vi.fn()
        .mockRejectedValueOnce(Object.assign(new Error("bad config"), { status: 400 }))
        .mockRejectedValueOnce(Object.assign(new Error("socket reset"), { uncertainOutcome: true })),
    });
    const { view } = await mountSourcePanel(api);

    // Failed (definite 400): stays open, confirm enabled for retry, requested stays disabled.
    await act(async () => {
      view.querySelector<HTMLInputElement>('[role="switch"]')!.click();
    });
    const dialog = view.querySelector('[role="dialog"][aria-modal="true"]') as HTMLElement;
    await act(async () => {
      buttonByText(dialog, "保存并重启").click();
    });
    const failedAlert = dialog.querySelector('.banner.error[role="alert"]');
    expect(failedAlert?.textContent).toContain("来源保存失败");
    expect(view.querySelector<HTMLInputElement>('[role="switch"]')?.checked).toBe(false);
    expect(buttonByText(dialog, "保存并重启").disabled).toBe(false);

    // Retry triggers unknown outcome: confirm becomes disabled, refresh button appears.
    await act(async () => {
      buttonByText(dialog, "保存并重启").click();
    });
    expect(buttonByText(dialog, "保存并重启").disabled).toBe(true);
    expect(dialog.textContent).toContain("请求结果无法确认");

    // Refresh fails -> stays open with error.
    await act(async () => {
      buttonByText(dialog, "刷新设置状态").click();
    });
    expect(view.querySelector('[role="dialog"][aria-modal="true"]')).not.toBeNull();

    // Refresh succeeds -> clears 'source' error and closes dialog, showing actual requested state.
    await act(async () => {
      buttonByText(dialog, "刷新设置状态").click();
    });
    expect(view.querySelector('[role="dialog"][aria-modal="true"]')).toBeNull();
    expect(view.querySelector<HTMLInputElement>('[role="switch"]')?.checked).toBe(true);
    expect(view.querySelector('[role="alert"]')).toBeNull();
  });

  it("save ok with restart failure updates requested, closes dialog, and displays restart error banner", async () => {
    const api = createFakeApi({
      settings: vi.fn()
        .mockResolvedValueOnce(settingsView("disabled", "disabled"))
        .mockResolvedValueOnce(settingsView("huaanwork-market", "disabled")),
      selectMarket: vi.fn(async () => ({ accepted: true as const, restartRequired: true })),
      restart: vi.fn(async () => {
        throw new Error("ipc timeout");
      }),
    });
    const { view } = await mountSourcePanel(api);

    await act(async () => {
      view.querySelector<HTMLInputElement>('[role="switch"]')!.click();
    });
    await act(async () => {
      buttonByText(view.querySelector('[role="dialog"]')!, "保存并重启").click();
    });

    expect(view.querySelector('[role="dialog"][aria-modal="true"]')).toBeNull();
    expect(view.querySelector<HTMLInputElement>('[role="switch"]')?.checked).toBe(true);
    const alert = view.querySelector('.banner.error[role="alert"]');
    expect(alert).not.toBeNull();
    expect(alert!.textContent).toContain("手动退出并重新打开应用");
    expect(view.querySelector('[data-testid="restart-pending-banner"]')).not.toBeNull();
  });

  it("merges pending plugin restart banner with source mismatch and routes restart-pending-banner to /api/desktop/restart", async () => {
    let lastRestartPath: string | null = null;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL): Promise<Response> => {
        const path = String(input);
        if (path === "/api/desktop/settings") {
          return {
            ok: true,
            status: 200,
            json: async () => settingsView("huaanwork-market", "disabled"),
          } as unknown as Response;
        }
        if (path === "/api/desktop/restart") {
          lastRestartPath = path;
          return { ok: true, status: 202, json: async () => ({ accepted: true }) } as unknown as Response;
        }
        if (path === "/api/huaanwork-market/desktop/request-restart") {
          lastRestartPath = path;
          return { ok: true, status: 200, json: async () => ({ restarting: true }) } as unknown as Response;
        }
        throw new Error(`unexpected fetch: ${path}`);
      }),
    );

    const baseApi = createPluginMarketApi();
    const api: PluginMarketApi = {
      ...baseApi,
      inventory: vi.fn(async () => ({
        scope: "scope-merge",
        basis: "manifest" as const,
        bundles: ["base"],
        immutable: [],
        dependencyNames: [],
      })),
      installLocal: vi.fn(async () => ({ bundles: ["base"], restarting: false })),
    };

    const { view, controller } = await mountSourcePanel(api);
    await act(async () => {
      await controller.refreshInventory();
    });
    api.inventory = vi.fn(async () => ({
      scope: "scope-merge",
      basis: "manifest" as const,
      bundles: ["base", "demo"],
      immutable: [],
      dependencyNames: ["demo"],
    }));
    await act(async () => {
      await controller.installLocal("/local/demo.tgz");
    });

    const banners = view.querySelectorAll(".banner.market-pending");
    expect(banners).toHaveLength(1);
    const pendingBanner = view.querySelector('[data-testid="restart-pending-banner"]')!;
    expect(pendingBanner.textContent).toContain("插件增删");

    await act(async () => {
      buttonByText(pendingBanner, "立即重启").click();
    });
    expect(lastRestartPath).toBe("/api/desktop/restart");
  });

  it("preserves pending plugin restart banner when settings read fails (F3)", async () => {
    const api = createFakeApi({
      inventory: vi.fn(async () => ({
        scope: "scope-err",
        basis: "manifest" as const,
        bundles: ["base"],
        immutable: [],
        dependencyNames: [],
      })),
      settings: vi.fn()
        .mockResolvedValueOnce(settingsView("disabled", "disabled"))
        .mockRejectedValueOnce(new Error("settings unreadable")),
      installLocal: vi.fn(async () => ({ bundles: ["base"], restarting: false })),
    });
    const { view, controller } = await mountSourcePanel(api);

    await act(async () => {
      await controller.refreshInventory();
    });
    await act(async () => {
      await controller.installLocal("/local/demo.tgz");
    });
    await act(async () => {
      await controller.refreshSettings();
    });

    expect(view.querySelector('[role="switch"]')).toBeNull();
    expect(view.textContent).toContain("无法读取当前市场来源");
    const pendingBanner = view.querySelector(".banner.market-pending");
    expect(pendingBanner).not.toBeNull();
    expect(pendingBanner!.textContent).toContain("已取消重启：插件已写入清单，下次启动时生效");
    expect(pendingBanner!.textContent).toContain("请手动退出并重新打开应用以生效");
  });

  it("disables source switch when a background plugin operation is in flight (F3)", async () => {
    const installGate = deferred<{ bundles: string[]; restarting: boolean }>();
    const api = createFakeApi({
      inventory: vi.fn(async () => ({
        scope: "scope-op",
        basis: "manifest" as const,
        bundles: ["base"],
        immutable: [],
        dependencyNames: [],
      })),
      settings: vi.fn(async () => settingsView("disabled", "disabled")),
      installLocal: vi.fn(() => installGate.promise),
    });
    const { view, controller } = await mountSourcePanel(api);

    await act(async () => {
      await controller.refreshInventory();
    });
    let op!: ReturnType<typeof controller.installLocal>;
    await act(async () => {
      op = controller.installLocal("/local/in-flight.tgz");
    });

    const toggle = view.querySelector<HTMLInputElement>('[role="switch"]')!;
    expect(toggle.disabled).toBe(true);
    await act(async () => {
      toggle.click();
    });
    expect(view.querySelector('[role="dialog"][aria-modal="true"]')).toBeNull();

    await act(async () => {
      installGate.resolve({ bundles: ["base"], restarting: false });
      await op;
    });
    expect(view.querySelector<HTMLInputElement>('[role="switch"]')!.disabled).toBe(false);
  });

  it("ignores late refreshSettings reconciliation if confirm dialog was closed in flight (F4)", async () => {
    const delayedRefresh = deferred<DesktopSettingsView>();
    const api = createFakeApi({
      settings: vi.fn()
        .mockResolvedValueOnce(settingsView("disabled", "disabled"))
        .mockReturnValueOnce(delayedRefresh.promise),
      selectMarket: vi.fn().mockRejectedValueOnce(
        Object.assign(new Error("socket reset"), { uncertainOutcome: true }),
      ),
    });
    const { view } = await mountSourcePanel(api);

    await act(async () => {
      view.querySelector<HTMLInputElement>('[role="switch"]')!.click();
    });
    const dialog1 = view.querySelector('[role="dialog"][aria-modal="true"]') as HTMLElement;
    await act(async () => {
      buttonByText(dialog1, "保存并重启").click();
    });
    expect(dialog1.textContent).toContain("请求结果无法确认");

    await act(async () => {
      buttonByText(dialog1, "刷新设置状态").click();
    });
    // User cancels confirm dialog while refreshSettings is still in flight, then reopens confirm dialog.
    await act(async () => {
      buttonByText(dialog1, "取消").click();
    });
    expect(view.querySelector('[role="dialog"][aria-modal="true"]')).toBeNull();

    await act(async () => {
      view.querySelector<HTMLInputElement>('[role="switch"]')!.click();
    });
    expect(view.querySelector('[role="dialog"][aria-modal="true"]')).not.toBeNull();

    // Late refresh resolves: must NOT close the newly opened dialog from a new session.
    await act(async () => {
      delayedRefresh.resolve(settingsView("huaanwork-market", "disabled"));
      await Promise.resolve();
    });
    expect(view.querySelector('[role="dialog"][aria-modal="true"]')).not.toBeNull();
  });

  it("keeps the source switch enabled while its confirm dialog is open and restores focus on cancel", async () => {
    const api = createFakeApi({
      settings: vi.fn(async () => settingsView("disabled", "disabled")),
    });
    const { view } = await mountSourcePanel(api);
    const toggle = view.querySelector<HTMLInputElement>('[role="switch"]')!;
    toggle.focus();

    await act(async () => {
      toggle.click();
    });
    const dialog = view.querySelector('[role="dialog"][aria-modal="true"]') as HTMLElement;
    expect(dialog).not.toBeNull();
    expect(toggle.disabled).toBe(false);

    await act(async () => {
      toggle.click();
    });
    expect(view.querySelectorAll('[role="dialog"][aria-modal="true"]')).toHaveLength(1);

    await act(async () => {
      buttonByText(dialog, "取消").click();
    });
    expect(view.querySelector('[role="dialog"][aria-modal="true"]')).toBeNull();
    expect(document.activeElement).toBe(toggle);
    expect(api.selectMarket).not.toHaveBeenCalled();
  });
});
