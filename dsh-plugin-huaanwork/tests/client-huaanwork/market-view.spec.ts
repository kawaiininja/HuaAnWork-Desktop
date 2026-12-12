// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, createElement, useSyncExternalStore } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../../src/client-huaanwork/api.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/client-huaanwork/api.ts")>();
  return {
    ...actual,
    pickDirectoryDetailed: vi.fn(),
  };
});

import type {
  DesktopMarketProvider,
  DesktopSettingsView,
} from "../../src/client/desktop-settings-api.ts";
import MarketView from "../../src/client-huaanwork/MarketView.tsx";
import { pickDirectoryDetailed } from "../../src/client-huaanwork/api.ts";
import {
  formatMarketSize,
  type MarketArtifactSummary,
  type MarketCatalogItem,
  type MarketCatalogView,
  type MarketPreviewView,
  type MarketStateView,
} from "../../src/client-huaanwork/logic/market.ts";
import {
  createPluginMarketApi,
  type PluginMarketApi,
} from "../../src/client-huaanwork/logic/marketApi.ts";
import {
  createPluginMarketController,
  type PluginMarketController,
} from "../../src/client-huaanwork/logic/pluginMarketController.ts";
import type { PluginInventoryView } from "../../src/client-huaanwork/rpc-types.ts";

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

function makeInventory(
  bundles: string[] = [],
  overrides: Partial<PluginInventoryView> = {},
): PluginInventoryView {
  return {
    scope: "scope-a",
    basis: "manifest",
    bundles,
    immutable: [],
    dependencyNames: [],
    ...overrides,
  };
}

function makeSettings(
  effective: DesktopMarketProvider = "huaanwork-market",
  requested: DesktopMarketProvider = effective,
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

function makeState(overrides: Partial<MarketStateView> = {}): MarketStateView {
  return {
    provider: "huaanwork-market",
    origin: MARKET_ORIGIN,
    executing: false,
    verification: { ready: true, currentKeyId: "ab".repeat(32) },
    catalog: { maxAcceptedRevision: 3 },
    desktopActions: { requestRestart: true },
    ...overrides,
  };
}

function makeCatalog(
  items: MarketCatalogItem[] = [],
  artifacts: MarketArtifactSummary[] = [],
  revision = 3,
): MarketCatalogView {
  return {
    schemaVersion: "1.0.0",
    source: {
      sourceRecordId: "huaanwork-intranet",
      providerId: "huaanwork-market",
      adapterId: "huaanwork-market",
      registrationKind: "market",
      fetchedAt: "2026-12-09T00:00:00.000Z",
      finalUrl: MARKET_ORIGIN,
    },
    items,
    page: { total: items.length },
    revision,
    artifacts,
  };
}

function makeFakeApi(overrides: Partial<PluginMarketApi> = {}): PluginMarketApi {
  return {
    inventory: vi.fn(async () => makeInventory()),
    catalog: vi.fn(async () => makeCatalog()),
    state: vi.fn(async () => makeState()),
    settings: vi.fn(async () => makeSettings()),
    preview: vi.fn(async (name, version): Promise<MarketPreviewView> => ({
      name,
      version,
      sha256: "a".repeat(64),
      size: 2048,
      tarballUrl: `${MARKET_ORIGIN}/${name}-${version}.tgz`,
    })),
    installMarket: vi.fn(async () => ({ bundles: [], restarting: false })),
    installLocal: vi.fn(async () => ({ bundles: [], restarting: false })),
    remove: vi.fn(async () => ({ bundles: [], restarting: false })),
    selectMarket: vi.fn(async () => ({ accepted: true as const, restartRequired: true })),
    restart: vi.fn(async () => ({ status: "accepted" as const })),
    ...overrides,
  };
}

function MarketHarness({
  controller,
  onOpenPluginSettings,
}: {
  controller: PluginMarketController;
  onOpenPluginSettings: () => void;
}) {
  const snapshot = useSyncExternalStore(controller.subscribe, controller.getSnapshot);
  return createElement(MarketView, {
    snapshot,
    controller,
    onOpenPluginSettings,
  });
}

async function mountMarket(
  api: PluginMarketApi,
  options: { onOpenPluginSettings?: () => void; flushInitial?: boolean } = {},
): Promise<{
  view: HTMLDivElement;
  controller: PluginMarketController;
  onOpenPluginSettings: ReturnType<typeof vi.fn<() => void>>;
}> {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  const controller = createPluginMarketController(api);
  controllers.push(controller);
  const onOpenPluginSettings = options.onOpenPluginSettings
    ? (options.onOpenPluginSettings as ReturnType<typeof vi.fn<() => void>>)
    : vi.fn<() => void>();
  controller.setVisible(true, false);
  await act(async () => {
    root!.render(createElement(MarketHarness, { controller, onOpenPluginSettings }));
  });
  if (options.flushInitial !== false) {
    await act(async () => {});
  }
  return { view: container, controller, onOpenPluginSettings };
}

function buttonByText(view: ParentNode, label: string): HTMLButtonElement {
  const button = [...view.querySelectorAll("button")].find((item) => (item.textContent ?? "").trim() === label);
  if (!button) throw new Error(`button not found: ${label}`);
  return button as HTMLButtonElement;
}

function typeInto(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  if (!setter) throw new Error("input value setter unavailable");
  setter.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

function cardByHeading(view: ParentNode, title: string): HTMLElement {
  const card = [...view.querySelectorAll<HTMLElement>(".market-card")].find(
    (item) => (item.querySelector("h3")?.textContent ?? "").trim() === title,
  );
  if (!card) throw new Error(`market card not found: ${title}`);
  return card;
}

function removeExplanation(view: HTMLElement, button: HTMLButtonElement): string {
  const ids = (button.getAttribute("aria-describedby") ?? "").split(/\s+/u).filter((id) => id !== "");
  const described = ids.map((id) => view.ownerDocument.getElementById(id)?.textContent ?? "").join(" ");
  return `${button.getAttribute("title") ?? ""} ${described}`.trim();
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
  vi.mocked(pickDirectoryDetailed).mockReset();
});

describe("MarketView consolidated three-tab layout, toolbar and entry boundaries", () => {
  it("defaults to 全部 with aria-pressed filter buttons, keeps toolbar actions enabled, and routes 管理插件 vs 管理", async () => {
    const api = makeFakeApi({
      inventory: vi.fn(async () => makeInventory(["local-only-plugin", "installed-remote"])),
      catalog: vi.fn(async () =>
        makeCatalog(
          [
            {
              id: "remote-a",
              name: "remote-a",
              displayName: "Remote Alpha",
              summary: "Available summary",
              categories: ["tools"],
              latestVersion: "1.2.0",
            },
            {
              id: "remote-installed",
              name: "installed-remote",
              displayName: "Installed Remote",
              latestVersion: "9.9.9",
            },
          ],
          [
            { name: "remote-a", version: "1.2.0", sha256: "a".repeat(64), size: 4096 },
            { name: "installed-remote", version: "9.9.9", sha256: "b".repeat(64), size: 1024 },
          ],
        ),
      ),
    });

    const { view, onOpenPluginSettings } = await mountMarket(api);

    expect(view.querySelector('[role="tablist"]')).toBeNull();
    expect(view.querySelector('[role="tab"]')).toBeNull();
    expect(view.querySelector('[aria-selected]')).toBeNull();
    expect(
      [...view.querySelectorAll('[aria-pressed="true"]')].some((button) => button.textContent === "全部"),
    ).toBe(true);
    expect(buttonByText(view, "从本地安装").disabled).toBe(false);
    expect(buttonByText(view, "管理插件").disabled).toBe(false);
    expect(view.querySelector("button button")).toBeNull();

    // Available card displays installable version + size; installed card does not fake local version with latestVersion.
    const availableCard = cardByHeading(view, "Remote Alpha");
    expect(availableCard.textContent).toContain("可安装版本 1.2.0");
    expect(availableCard.textContent).toContain(formatMarketSize(4096));
    expect(availableCard.textContent).toContain("tools");

    const installedInAll = cardByHeading(view, "Installed Remote");
    expect(installedInAll.textContent).toContain("已安装");
    expect(installedInAll.textContent).not.toContain("9.9.9");

    // Toolbar 管理插件 opens plugin settings.
    await act(async () => {
      buttonByText(view, "管理插件").click();
    });
    expect(onOpenPluginSettings).toHaveBeenCalledTimes(1);

    // Search in 全部 then click card 管理 → switches to 已安装 and clears search without opening settings.
    const searchInput = view.querySelector<HTMLInputElement>('input[aria-label="搜索插件"]')!;
    await act(async () => {
      typeInto(searchInput, "Installed");
    });
    await act(async () => {
      buttonByText(cardByHeading(view, "Installed Remote"), "管理").click();
    });
    expect(onOpenPluginSettings).toHaveBeenCalledTimes(1);
    expect(
      [...view.querySelectorAll('[aria-pressed="true"]')].some((button) => button.textContent === "已安装"),
    ).toBe(true);
    expect(searchInput.value).toBe("");
    expect(view.textContent).toContain("local-only-plugin");
    expect(view.textContent).toContain("installed-remote");
    expect(view.textContent).not.toContain("9.9.9");
  });

  it("keeps local inventory and toolbar actions intact when remote is disabled, 502, or signature-rejected", async () => {
    for (const scenario of ["disabled", "unreachable", "verification"] as const) {
      const api = makeFakeApi({
        inventory: vi.fn(async () => makeInventory(["local-only-plugin"])),
        settings: vi.fn(async () =>
          scenario === "disabled" ? makeSettings("disabled", "disabled") : makeSettings("huaanwork-market"),
        ),
        catalog: vi.fn(async () => {
          if (scenario === "unreachable") {
            throw Object.assign(new Error("connect ECONNREFUSED"), { code: "market-unreachable", status: 502 });
          }
          throw Object.assign(new Error("bad signature"), { code: "market-verification-failed", status: 502 });
        }),
        state: vi.fn(async () => {
          if (scenario === "unreachable") {
            throw Object.assign(new Error("connect ECONNREFUSED"), { code: "market-unreachable", status: 502 });
          }
          return makeState({ verification: { ready: false } });
        }),
      });

      const { view } = await mountMarket(api);
      expect(buttonByText(view, "从本地安装").disabled).toBe(false);
      expect(buttonByText(view, "管理插件").disabled).toBe(false);
      if (scenario === "disabled") {
        expect(view.textContent).toContain("插件市场未启用");
        expect(view.textContent).toContain("前往设置 → 插件");
      } else {
        const panel = view.querySelector(".market-error");
        expect(panel).not.toBeNull();
        expect(panel!.textContent).toContain(scenario === "unreachable" ? "内网市场不可达" : "目录签名校验失败");
      }

      await act(async () => {
        buttonByText(view, "已安装").click();
      });
      expect(view.textContent).toContain("local-only-plugin");
      expect(view.querySelector(".market-error")).toBeNull();
      expect(view.querySelector(".market-state-hint")?.textContent ?? "").toBe("");

      await act(async () => {
        root?.unmount();
      });
      container?.remove();
    }
  });
});

describe("MarketView 8 card states and 3-phase loading/error/empty matrix", () => {
  it("renders all catalog & installed card states accurately including unknown retry and immutable protection", async () => {
    const api = makeFakeApi({
      inventory: vi.fn(async () =>
        makeInventory(["user-pkg", "@deepseek-ai/dsh-base"], {
          immutable: ["@deepseek-ai/dsh-base"],
          dependencyNames: ["dep-pkg"],
        }),
      ),
      catalog: vi.fn(async () =>
        makeCatalog(
          [
            { id: "avail", name: "avail-pkg", displayName: "Avail Card", latestVersion: "1.0.0" },
            { id: "inst", name: "user-pkg", displayName: "User Card", latestVersion: "2.0.0" },
            { id: "dep", name: "dep-pkg", displayName: "Dep Card", latestVersion: "1.0.0" },
            { id: "no-art", name: "noart-pkg", displayName: "NoArtifact Card", latestVersion: "1.0.0" },
          ],
          [
            { name: "avail-pkg", version: "1.0.0", sha256: "a".repeat(64), size: 1200 },
            { name: "dep-pkg", version: "1.0.0", sha256: "b".repeat(64), size: 500 },
          ],
        ),
      ),
    });

    const { view, controller } = await mountMarket(api);

    // 1. available
    const availCard = cardByHeading(view, "Avail Card");
    expect(availCard.querySelector(".market-card-status")).toBeNull();
    expect(buttonByText(availCard, "安装").disabled).toBe(false);

    // 2. installed (with pending.added → 待重启)
    const instCard = cardByHeading(view, "User Card");
    expect(instCard.textContent).toContain("已安装");
    expect(buttonByText(instCard, "管理")).toBeDefined();

    // 3. dependency-only
    const depCard = cardByHeading(view, "Dep Card");
    expect(depCard.textContent).toContain("已存在，未列入插件清单");
    expect(depCard.querySelectorAll("button")).toHaveLength(0);

    // 4. no-artifact
    const noArtCard = cardByHeading(view, "NoArtifact Card");
    expect(noArtCard.textContent).toContain("暂无安装包");
    const disabledInstall = buttonByText(noArtCard, "安装");
    expect(disabledInstall.disabled).toBe(true);
    const describedId = disabledInstall.getAttribute("aria-describedby");
    expect(describedId).toBeTruthy();
    const noArtReason = view.ownerDocument.getElementById(describedId!);
    expect(noArtReason?.textContent).toContain("暂无安装包");
    expect(noArtCard.querySelector(".market-card-body")?.contains(noArtReason!)).toBe(true);
    expect(noArtCard.querySelector(".market-card-actions")?.textContent).toBe("安装");
    expect(noArtCard.textContent).not.toContain("可安装版本");

    // 5. installed tab: user vs immutable
    await act(async () => {
      buttonByText(view, "已安装").click();
    });
    const userCard = cardByHeading(view, "user-pkg");
    expect(buttonByText(userCard, "移除").disabled).toBe(false);
    const immCard = cardByHeading(view, "@deepseek-ai/dsh-base");
    expect(immCard.textContent).toContain("应用内置");
    const immBtn = buttonByText(immCard, "移除");
    expect(immBtn.disabled).toBe(true);
    const immDescId = immBtn.getAttribute("aria-describedby");
    expect(immDescId).toBeTruthy();
    expect(view.ownerDocument.getElementById(immDescId!)?.textContent).toBe("随应用分发，不能移除");
    expect(removeExplanation(view, immBtn)).toContain("随应用分发，不能移除");

    // 6. unknown inventory state on 全部 → cards show 安装状态未知 + 重试读取本地状态
    vi.mocked(api.inventory)
      .mockRejectedValueOnce(new Error("manifest broken"))
      .mockResolvedValueOnce(makeInventory(["user-pkg"]));
    await act(async () => {
      await controller.refreshInventory();
    });
    await act(async () => {
      buttonByText(view, "全部").click();
    });
    const unknownCard = cardByHeading(view, "Avail Card");
    expect(unknownCard.textContent).toContain("安装状态未知");
    expect([...unknownCard.querySelectorAll("button")].some((btn) => btn.textContent === "管理")).toBe(false);
    await act(async () => {
      buttonByText(unknownCard, "重试读取本地状态").click();
    });
    expect(buttonByText(cardByHeading(view, "Avail Card"), "安装").disabled).toBe(false);
  });

  it("never flashes zero or false empty states across loading, error, legacy, and empty/search-miss", async () => {
    const pendingSettings = deferred<DesktopSettingsView>();
    const pendingInventory = deferred<PluginInventoryView>();
    const api = makeFakeApi({
      settings: vi.fn()
        .mockReturnValueOnce(pendingSettings.promise)
        .mockResolvedValueOnce(makeSettings("community-market", "community-market"))
        .mockResolvedValueOnce(makeSettings("huaanwork-market")),
      inventory: vi.fn()
        .mockReturnValueOnce(pendingInventory.promise)
        .mockResolvedValueOnce(makeInventory([]))
        .mockRejectedValueOnce(new Error("io fail"))
        .mockResolvedValueOnce(makeInventory([])),
      catalog: vi.fn(async () => makeCatalog([{ id: "a", name: "a", latestVersion: "1.0.0" }], [])),
    });

    const { view, controller } = await mountMarket(api, { flushInitial: false });
    expect(view.querySelector(".market-list-bar")?.textContent).toContain("加载中…");
    expect(view.textContent).not.toContain("暂无可安装插件");
    expect(view.textContent).not.toContain("当前档案暂无插件");

    await act(async () => {
      buttonByText(view, "可安装").click();
    });
    expect(view.querySelector(".market-list-bar")?.textContent).toContain("加载中…");
    expect(view.textContent).not.toContain("暂无可安装插件");

    // disabled with pending requested=huaanwork-market
    await act(async () => {
      pendingSettings.resolve(makeSettings("disabled", "huaanwork-market"));
      pendingInventory.resolve(makeInventory([]));
      await Promise.resolve();
    });
    expect(view.textContent).toContain("已保存启用华安内网市场，重启后生效");
    expect(view.textContent).not.toContain("暂无可安装插件");
    expect(view.querySelector(".market-list-bar")?.textContent).not.toContain("加载中…");

    // legacy effective
    await act(async () => {
      await controller.refresh();
    });
    expect(view.textContent).toContain("community-market");
    expect(view.textContent).not.toContain("插件市场未启用");
    expect(view.querySelector(".market-list-bar")?.textContent).not.toContain("加载中…");
    expect(view.querySelector(".market-state-hint")?.textContent).toContain("来源：community-market");

    // inventory error on 可安装 shows 读取失败 + retry (while settings is huaanwork-market)
    await act(async () => {
      await controller.refresh();
    });
    expect(view.querySelector(".market-list-bar")?.textContent).toContain("读取失败");
    expect(view.textContent).not.toContain("暂无可安装插件");

    // installed empty vs inventory error (P27)
    await act(async () => {
      buttonByText(view, "已安装").click();
    });
    expect(view.querySelector(".market-list-bar")?.textContent).toContain("读取失败");
    expect(view.textContent).not.toContain("当前档案暂无插件");
    await act(async () => {
      buttonByText(view, "重试读取本地状态").click();
    });
    expect(view.textContent).toContain("当前档案暂无插件");

    // 可安装 genuine empty & 全部 genuine empty vs search miss
    await act(async () => {
      buttonByText(view, "可安装").click();
    });
    expect(view.textContent).toContain("暂无可安装插件");
    await act(async () => {
      buttonByText(view, "全部").click();
    });
    const searchInput = view.querySelector<HTMLInputElement>('input[aria-label="搜索插件"]')!;
    await act(async () => {
      typeInto(searchInput, "not-found-xyz");
    });
    expect(view.textContent).toContain("没有匹配的插件");
    await act(async () => {
      buttonByText(view, "清空搜索").click();
    });
    expect(searchInput.value).toBe("");
    expect(view.textContent).toContain("a");
  });

  it("does not liter-copy immutable names into MarketView or logic/market.ts (P26)", () => {
    const forbiddenBundles = [
      "@deepseek-ai/dsh-base",
      "@deepseek-ai/dsh-web-app",
      "@deepseek-ai/dsh-desktop-app",
      "dsh-community-market",
      "dsh-web-app",
      "dsh-desktop-app",
    ];
    for (const file of ["MarketView.tsx", "logic/market.ts"]) {
      const source = readFileSync(resolve(import.meta.dirname, `../../src/client-huaanwork/${file}`), "utf8");
      for (const name of forbiddenBundles) {
        expect(source, `${file} 不得出现名单字面量 ${name}`).not.toContain(`"${name}"`);
        expect(source, `${file} 不得出现名单字面量 ${name}`).not.toContain(`'${name}'`);
        expect(source, `${file} 不得出现名单字面量 ${name}`).not.toContain(`\`${name}\``);
      }
    }
    const marketLogic = readFileSync(resolve(import.meta.dirname, "../../src/client-huaanwork/logic/market.ts"), "utf8");
    expect(marketLogic).not.toContain(`"huaanwork-market"`);
    const market = readFileSync(resolve(import.meta.dirname, "../../src/client-huaanwork/MarketView.tsx"), "utf8");
    expect(market).toContain("immutable");
    expect(market).toContain("immutableRemoveReason(immutable, name)");
  });
});

describe("MarketView async preview, market install, remote polling and error retry", () => {
  it("preserves trigger focus during previewLoading with aria-disabled and restores focus on Escape and previewError (I1)", async () => {
    const firstPreview = deferred<MarketPreviewView>();
    const api = makeFakeApi({
      inventory: vi.fn(async () => makeInventory([])),
      catalog: vi.fn(async () =>
        makeCatalog(
          [{ id: "alpha", name: "alpha", displayName: "Alpha 助手", latestVersion: "1.0.0" }],
          [{ name: "alpha", version: "1.0.0", sha256: "a".repeat(64), size: 2048 }],
        ),
      ),
      preview: vi.fn()
        .mockReturnValueOnce(firstPreview.promise)
        .mockRejectedValueOnce(Object.assign(new Error("bad signature"), { code: "market-verification-failed", status: 502 }))
        .mockRejectedValueOnce(Object.assign(new Error("connect ECONNREFUSED"), { code: "market-unreachable", status: 502 })),
    });

    const { view } = await mountMarket(api);
    const installBtn = buttonByText(cardByHeading(view, "Alpha 助手"), "安装");
    installBtn.focus();

    await act(async () => {
      installBtn.click();
    });
    expect(installBtn.getAttribute("aria-disabled")).toBe("true");
    expect(installBtn.disabled).toBe(false);
    expect(document.activeElement).toBe(installBtn);

    await act(async () => {
      firstPreview.resolve({
        name: "alpha",
        version: "1.0.0",
        sha256: "a".repeat(64),
        size: 2048,
        tarballUrl: `${MARKET_ORIGIN}/alpha-1.0.0.tgz`,
      });
      await Promise.resolve();
    });

    const dialog = view.querySelector('[role="dialog"][aria-modal="true"]') as HTMLElement;
    expect(dialog).not.toBeNull();
    expect(dialog.getAttribute("aria-labelledby")).toBeTruthy();
    expect(dialog.textContent).toContain("Alpha 助手");
    expect(dialog.textContent).toContain("签名用于验证来源与完整性；插件代码仍以当前用户权限运行，请仅安装你信任的插件。");

    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(view.querySelector('[role="dialog"][aria-modal="true"]')).toBeNull();
    expect(document.activeElement).toBe(installBtn);

    // Fail-closed previewError (no bypass copy) keeps focus on install button and dismisses cleanly.
    await act(async () => {
      installBtn.click();
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(document.activeElement).toBe(installBtn);
    const verificationBanner = view.querySelector(".market-error");
    expect(verificationBanner?.textContent).toContain("目录签名校验失败");
    expect(verificationBanner?.textContent).not.toContain("从本地安装");
    await act(async () => {
      buttonByText(verificationBanner!, "关闭提示").click();
    });
    expect(view.querySelector(".market-error")).toBeNull();

    // Unreachable previewError preserves focus and shows unreachable copy.
    await act(async () => {
      installBtn.click();
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(document.activeElement).toBe(installBtn);
    expect(view.querySelector(".market-error")?.textContent).toContain("内网市场不可达");
  });

  it("does not steal focus from another open modal dialog when async preview fails (F5)", async () => {
    const delayedPreview = deferred<MarketPreviewView>();
    const api = makeFakeApi({
      inventory: vi.fn(async () => makeInventory([])),
      catalog: vi.fn(async () =>
        makeCatalog(
          [{ id: "alpha", name: "alpha", displayName: "Alpha 助手", latestVersion: "1.0.0" }],
          [{ name: "alpha", version: "1.0.0", sha256: "a".repeat(64), size: 2048 }],
        ),
      ),
      preview: vi.fn().mockReturnValueOnce(delayedPreview.promise),
    });

    const { view } = await mountMarket(api);
    const installBtn = buttonByText(cardByHeading(view, "Alpha 助手"), "安装");
    installBtn.focus();
    await act(async () => {
      installBtn.click();
    });

    // Open local install dialog while preview request is still pending.
    await act(async () => {
      buttonByText(view, "从本地安装").click();
    });
    const localDialog = view.querySelector('[role="dialog"][aria-modal="true"]') as HTMLElement;
    expect(localDialog).not.toBeNull();
    expect(document.activeElement?.textContent).toBe("取消");

    await act(async () => {
      delayedPreview.reject(Object.assign(new Error("connect ECONNREFUSED"), { code: "market-unreachable", status: 502 }));
      await Promise.resolve();
    });
    await act(async () => {});

    expect(localDialog.contains(document.activeElement)).toBe(true);
    expect(document.activeElement?.textContent).toBe("取消");
  });

  it("installs from 可安装, removes card, falls back focus to listRegionRef, and wires pending restart (A04 / P28)", async () => {
    let lastRestartPath: string | null = null;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL): Promise<Response> => {
        const path = String(input);
        if (path === "/api/huaanwork-market/desktop/request-restart") {
          lastRestartPath = path;
          return { ok: true, status: 200, json: async () => ({ restarting: false, message: "已取消重启：变更已保存" }) } as unknown as Response;
        }
        throw new Error(`unexpected fetch: ${path}`);
      }),
    );

    let bundles: string[] = [];
    const base = createPluginMarketApi();
    const api: PluginMarketApi = {
      ...base,
      inventory: vi.fn(async () => makeInventory(bundles)),
      settings: vi.fn(async () => makeSettings()),
      state: vi.fn(async () => makeState()),
      catalog: vi.fn(async () =>
        makeCatalog(
          [{ id: "alpha", name: "alpha", displayName: "Alpha 助手", latestVersion: "1.0.0" }],
          [{ name: "alpha", version: "1.0.0", sha256: "a".repeat(64), size: 2048 }],
        ),
      ),
      preview: vi.fn(async () => ({
        name: "alpha",
        version: "1.0.0",
        sha256: "a".repeat(64),
        size: 2048,
        tarballUrl: `${MARKET_ORIGIN}/alpha-1.0.0.tgz`,
      })),
      installMarket: vi.fn(async () => {
        bundles = ["alpha"];
        return {
          bundles: [],
          restarting: false,
          message: "已取消重启：插件已写入清单，下次启动时生效",
        };
      }),
    };

    const { view } = await mountMarket(api);
    await act(async () => {
      buttonByText(view, "可安装").click();
    });
    const installBtn = buttonByText(cardByHeading(view, "Alpha 助手"), "安装");
    installBtn.focus();
    await act(async () => {
      installBtn.click();
    });
    const dialog = view.querySelector('[role="dialog"][aria-modal="true"]') as HTMLElement;
    await act(async () => {
      buttonByText(dialog, "安装").click();
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(view.querySelector(".market-card")).toBeNull();
    expect(view.textContent).toContain("暂无可安装插件");
    expect(document.activeElement).toBe(view.querySelector(".market-list-region"));
    const pending = view.querySelector(".market-pending")!;
    expect(pending.textContent).toContain("已取消重启：插件已写入清单，下次启动时生效");
    expect(view.textContent?.split("已取消重启：插件已写入清单，下次启动时生效").length).toBe(2);

    await act(async () => {
      buttonByText(pending, "立即重启").click();
    });
    expect(lastRestartPath).toBe("/api/huaanwork-market/desktop/request-restart");
    expect(pending.textContent).toContain("已取消重启：插件已写入清单，下次启动时生效");
  });

  it("handles remoteExecuting polling recovery, abandonment budget, and error retry (D13 / N-4 / N1)", async () => {
    vi.useFakeTimers();
    let stateCalls = 0;
    let catalogFails = true;
    const api = makeFakeApi({
      state: vi.fn(async () => {
        stateCalls += 1;
        if (stateCalls === 1) return makeState({ executing: true });
        throw Object.assign(new Error("down"), { code: "market-unreachable", status: 502 });
      }),
      catalog: vi.fn(async () => {
        if (catalogFails) throw Object.assign(new Error("down"), { code: "market-unreachable", status: 502 });
        return makeCatalog([{ id: "a", name: "a", latestVersion: "1.0.0" }], []);
      }),
    });

    const { view } = await mountMarket(api);
    expect(view.querySelector('[role="status"]')?.textContent).toContain("市场安装正在进行中");
    expect(view.querySelector(".market-error")).not.toBeNull();

    for (let i = 0; i < 3; i += 1) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2000);
      });
    }
    expect(view.querySelector(".banner.error")?.textContent).toContain("无法确认远端市场安装状态");

    catalogFails = false;
    await act(async () => {
      buttonByText(view.querySelector(".market-error")!, "重试").click();
    });
    expect(view.querySelector(".market-error")).toBeNull();
    expect(view.textContent).toContain("a");
  });
});

describe("MarketView local install dialog, remove confirm, and cross-unmount recovery", () => {
  it("validates local install picker, risk copy, Enter/confirm guards, unknown reconciliation, and fresh inventory reread", async () => {
    const pickerDeferred = deferred<{ available: boolean; path: string | null }>();
    let bundles = ["base"];
    const api = makeFakeApi({
      inventory: vi.fn(async () => makeInventory(bundles)),
      settings: vi.fn(async () => makeSettings("disabled", "disabled")),
      installLocal: vi.fn()
        .mockRejectedValueOnce(Object.assign(new Error("bad path"), { code: "bad-request", status: 400 }))
        .mockRejectedValueOnce(Object.assign(new Error("post-write boom"), { code: "plugin-error", status: 400 }))
        .mockImplementationOnce(async () => {
          bundles = ["base", "demo-local"];
          // Return stale bundles intentionally; UI must rely on reread inventory!
          return { bundles: ["base"], restarting: false };
        }),
    });

    const { view } = await mountMarket(api);
    await act(async () => {
      buttonByText(view, "从本地安装").click();
    });
    const dialog = view.querySelector('[role="dialog"][aria-modal="true"]') as HTMLElement;
    expect(dialog.textContent).toContain("不经过市场签名与制品完整性校验链");
    expect(dialog.textContent).toContain("当前本机用户权限");
    expect(dialog.textContent).toContain("模型工具护栏不等于插件代码沙箱");
    expect(dialog.textContent).not.toContain("sidecar");

    // Late picker result ignored if dialog closed.
    vi.mocked(pickDirectoryDetailed).mockReturnValueOnce(pickerDeferred.promise);
    const pickBtn = buttonByText(dialog, "浏览目录…");
    await act(async () => {
      pickBtn.click();
    });
    expect(pickBtn.getAttribute("aria-disabled")).toBe("true");
    await act(async () => {
      buttonByText(dialog, "取消").click();
    });
    await act(async () => {
      pickerDeferred.resolve({ available: true, path: "/late/ignored" });
      await Promise.resolve();
    });
    expect(view.querySelector('[role="dialog"][aria-modal="true"]')).toBeNull();
    expect(api.installLocal).not.toHaveBeenCalled();

    // Reopen: picker unavailable shows hint; cancel keeps input; failed retains path and clears on edit.
    await act(async () => {
      buttonByText(view, "从本地安装").click();
    });
    const dialog2 = view.querySelector('[role="dialog"][aria-modal="true"]') as HTMLElement;
    const pathInput = dialog2.querySelector<HTMLInputElement>('input[aria-label="本地插件路径"]')!;
    expect(pathInput.classList.contains("market-path-input")).toBe(true);
    const confirmBtn = buttonByText(dialog2, "安装");
    expect(confirmBtn.disabled).toBe(true);

    vi.mocked(pickDirectoryDetailed).mockResolvedValueOnce({ available: false, path: null });
    await act(async () => {
      buttonByText(dialog2, "浏览目录…").click();
    });
    expect(dialog2.textContent).toContain("当前环境不支持目录选择器");
    expect(dialog2.contains(document.activeElement)).toBe(true);

    // Blank/Enter does not submit.
    await act(async () => {
      pathInput.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    expect(api.installLocal).not.toHaveBeenCalled();

    await act(async () => {
      typeInto(pathInput, "https://github.com/evil/plugin");
    });
    await act(async () => {
      confirmBtn.click();
    });
    expect(dialog2.textContent).toContain("安装失败");
    expect(pathInput.value).toBe("https://github.com/evil/plugin");

    // Editing clears failed error; unknown error locks confirm until refreshed.
    await act(async () => {
      typeInto(pathInput, "/local/demo.tgz");
    });
    expect(dialog2.textContent).not.toContain("安装失败");

    await act(async () => {
      pathInput.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    expect(confirmBtn.disabled).toBe(true);
    expect(dialog2.textContent).toContain("请求结果无法确认");

    // Typing or pressing Enter while opUnknown stays blocked!
    await act(async () => {
      typeInto(pathInput, "/local/demo-2.tgz");
    });
    expect(confirmBtn.disabled).toBe(true);
    await act(async () => {
      pathInput.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    expect(api.installLocal).toHaveBeenCalledTimes(2);

    // Refresh reconciles unknown and closes with neutral notice.
    await act(async () => {
      buttonByText(dialog2, "刷新本地清单核对").click();
    });
    expect(view.querySelector('[role="dialog"][aria-modal="true"]')).toBeNull();
    expect(view.textContent).toContain("已刷新本地清单，请核对目标插件是否已列入清单");

    // Reopen and succeed → jumps to 已安装 and displays refreshed inventory item.
    vi.mocked(pickDirectoryDetailed).mockResolvedValueOnce({ available: true, path: "/local/demo-ok" });
    await act(async () => {
      buttonByText(view, "从本地安装").click();
    });
    const dialog3 = view.querySelector('[role="dialog"][aria-modal="true"]') as HTMLElement;
    await act(async () => {
      buttonByText(dialog3, "浏览目录…").click();
    });
    expect(api.installLocal).toHaveBeenCalledTimes(2);
    await act(async () => {
      buttonByText(dialog3, "安装").click();
    });
    expect(view.querySelector('[role="dialog"][aria-modal="true"]')).toBeNull();
    expect(
      [...view.querySelectorAll('[aria-pressed="true"]')].some((button) => button.textContent === "已安装"),
    ).toBe(true);
    expect(view.textContent).toContain("demo-local");
    expect(view.querySelector(".market-pending")?.textContent).toContain("已取消重启：插件已写入清单，下次启动时生效");
  });

  it("disables local confirm when inventory is broken and retries inside dialog (A17)", async () => {
    const api = makeFakeApi({
      inventory: vi.fn()
        .mockRejectedValueOnce(new Error("corrupt json"))
        .mockResolvedValueOnce(makeInventory(["base"])),
    });
    const { view } = await mountMarket(api);
    await act(async () => {
      buttonByText(view, "从本地安装").click();
    });
    const dialog = view.querySelector('[role="dialog"][aria-modal="true"]') as HTMLElement;
    const input = dialog.querySelector<HTMLInputElement>('input[aria-label="本地插件路径"]')!;
    await act(async () => {
      typeInto(input, "/local/demo.tgz");
    });
    expect(buttonByText(dialog, "安装").disabled).toBe(true);
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    expect(api.installLocal).not.toHaveBeenCalled();

    await act(async () => {
      buttonByText(dialog, "重试读取本地状态").click();
    });
    expect(buttonByText(dialog, "安装").disabled).toBe(false);
  });

  it("guards remove with confirmation, double-click safety (P2-3), unknown reconciliation, and vacuum focus fallback (A04 / A12)", async () => {
    let bundles = ["alpha"];
    const removeGate = deferred<{ bundles?: string[]; restarting?: boolean; message?: string }>();
    const api = makeFakeApi({
      inventory: vi.fn(async () => makeInventory(bundles)),
      remove: vi.fn()
        .mockReturnValueOnce(removeGate.promise)
        .mockRejectedValueOnce(Object.assign(new Error("post-write err"), { code: "plugin-error", status: 400 })),
    });

    const { view, controller } = await mountMarket(api);
    await act(async () => {
      buttonByText(view, "已安装").click();
    });
    await act(async () => {
      buttonByText(cardByHeading(view, "alpha"), "移除").click();
    });
    const cancelDialog = view.querySelector('[role="dialog"][aria-modal="true"]') as HTMLElement;
    expect(cancelDialog.textContent).toContain("alpha");
    expect(cancelDialog.textContent).toContain("移除后重启不再加载");
    await act(async () => {
      buttonByText(cancelDialog, "取消").click();
    });
    expect(api.remove).not.toHaveBeenCalled();

    // P2-3 double-click inside remove confirm dialog: only 1 remove API call.
    await act(async () => {
      buttonByText(cardByHeading(view, "alpha"), "移除").click();
    });
    const confirmDialog = view.querySelector('[role="dialog"][aria-modal="true"]') as HTMLElement;
    const confirmBtn = buttonByText(confirmDialog, "移除");
    await act(async () => {
      confirmBtn.click();
      confirmBtn.click();
    });
    expect(api.remove).toHaveBeenCalledTimes(1);

    // Resolve removal of last item → vacuum empty state, focus moves to listRegionRef, pending banner says removed.
    bundles = [];
    await act(async () => {
      removeGate.resolve({ bundles: ["alpha"], restarting: false });
      await Promise.resolve();
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(view.querySelector(".market-card")).toBeNull();
    expect(view.textContent).toContain("当前档案暂无插件");
    expect(document.activeElement).toBe(view.querySelector(".market-list-region"));
    expect(view.querySelector(".market-pending")?.textContent).toContain(
      "已取消重启：插件已从清单移除，下次启动时不再加载",
    );

    // Unknown remove reconciliation when item is removed vs still present.
    bundles = ["beta"];
    await act(async () => {
      await controller.refreshInventory();
    });
    await act(async () => {
      buttonByText(cardByHeading(view, "beta"), "移除").click();
    });
    const betaDialog = view.querySelector('[role="dialog"][aria-modal="true"]') as HTMLElement;
    await act(async () => {
      buttonByText(betaDialog, "移除").click();
    });
    expect(buttonByText(betaDialog, "移除").disabled).toBe(true);
    bundles = [];
    await act(async () => {
      buttonByText(betaDialog, "刷新本地清单核对").click();
    });
    expect(view.querySelector('[role="dialog"][aria-modal="true"]')).toBeNull();
    expect(view.textContent).toContain("经核对，beta 已从清单移除，下次启动时不再加载");
  });

  it("renders cross-unmount operationError banner when background local/remove operation ends unknown or failed", async () => {
    const writeGate = deferred<{ bundles: string[]; restarting: boolean }>();
    const api = makeFakeApi({
      inventory: vi.fn(async () => makeInventory(["base"])),
      installLocal: vi.fn(() => writeGate.promise),
    });

    const { view, controller } = await mountMarket(api);
    let pendingOp!: ReturnType<typeof controller.installLocal>;
    await act(async () => {
      pendingOp = controller.installLocal("/local/bg.tgz");
      // User leaves market while operation is in flight.
      controller.setVisible(false, false);
    });

    await act(async () => {
      writeGate.reject(Object.assign(new Error("timeout"), { uncertainOutcome: true }));
      await pendingOp;
    });

    // User returns to market: operationError is shown at top with read-only refresh button.
    await act(async () => {
      controller.setVisible(true, false);
    });
    await act(async () => {});
    const errBanner = view.querySelector('.banner.error[role="alert"]');
    expect(errBanner).not.toBeNull();
    expect(errBanner!.textContent).toContain("请求结果无法确认");
    await act(async () => {
      buttonByText(errBanner!, "关闭提示").click();
    });
    expect(view.querySelector('.banner.error[role="alert"]')).toBeNull();
  });

  it("resets local dialogs and stale local notices when snapshot.scope changes (F4)", async () => {
    let scope = "scope-1";
    const api = makeFakeApi({
      inventory: vi.fn(async () => makeInventory(["alpha"], { scope })),
    });
    const { view, controller } = await mountMarket(api);

    await act(async () => {
      buttonByText(view, "从本地安装").click();
    });
    const dialog = view.querySelector('[role="dialog"][aria-modal="true"]') as HTMLElement;
    const input = dialog.querySelector<HTMLInputElement>('input[aria-label="本地插件路径"]')!;
    await act(async () => {
      typeInto(input, "/local/unsaved.tgz");
    });

    scope = "scope-2";
    await act(async () => {
      await controller.refreshInventory();
    });
    expect(view.querySelector('[role="dialog"][aria-modal="true"]')).toBeNull();

    await act(async () => {
      buttonByText(view, "从本地安装").click();
    });
    const reopenedInput = view.querySelector<HTMLInputElement>('input[aria-label="本地插件路径"]')!;
    expect(reopenedInput.value).toBe("");
  });

  it("uses design system error palette rather than ghost tokens (P23) and typography scale (P3-3)", () => {
    const css = readFileSync(resolve(import.meta.dirname, "../../src/client-huaanwork/styles.css"), "utf8");
    expect(css).not.toContain("--error-border");
    expect(css).toContain("border: 1px solid var(--error)");
    const hint = cssBlock(css, ".market-state-hint {");
    const version = cssBlock(css, ".market-version {");
    expect(hint).toContain("font-size: 11px;");
    expect(version).toContain("font-size: 12.5px;");
    expect(hint).not.toContain("font-size: 12px;");
    expect(version).not.toContain("font-size: 12px;");
    const pathCss = cssBlock(css, ".market-path-input {");
    expect(pathCss).toContain("flex: 1;");
    expect(pathCss).toContain("min-width: 0;");
  });
});
