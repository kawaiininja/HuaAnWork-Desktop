// @vitest-environment jsdom
import {
  act,
  createElement,
  useEffect,
  useState,
  useSyncExternalStore,
} from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../../src/client-huaanwork/api.ts", () => ({
  rpcCall: vi.fn(),
  pickDirectoryDetailed: vi.fn(async () => ({ available: true, path: null })),
}));

import type { DesktopSettingsView } from "../../src/client/desktop-settings-api.ts";
import { rpcCall } from "../../src/client-huaanwork/api.ts";
import type {
  MarketArtifactSummary,
  MarketCatalogItem,
  MarketCatalogView,
  MarketPreviewView,
  MarketStateView,
} from "../../src/client-huaanwork/logic/market.ts";
import type { PluginMarketApi } from "../../src/client-huaanwork/logic/marketApi.ts";
import {
  createPluginMarketController,
  type PluginMarketController,
} from "../../src/client-huaanwork/logic/pluginMarketController.ts";
import MarketView from "../../src/client-huaanwork/MarketView.tsx";
import type { PluginInventoryView } from "../../src/client-huaanwork/rpc-types.ts";
import Settings, {
  type ModelSettingsPayload,
  type SettingsSection,
} from "../../src/client-huaanwork/Settings.tsx";

const MARKET_ORIGIN = "https://market.huaan.internal";

const BASE_MODEL_SETTINGS: ModelSettingsPayload = {
  models: [
    {
      id: "local-a",
      name: "本地 A",
      base_url: "http://127.0.0.1:11434/v1",
      model: "a",
      api_key: "",
    },
  ],
  active_model_id: "local-a",
  allow_network: false,
  keep_awake: true,
  max_concurrent_turns: 3,
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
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
    scope: "scope-flow",
    basis: "manifest",
    bundles,
    immutable: [],
    dependencyNames: [],
    ...overrides,
  };
}

function makeSettings(
  effective: "disabled" | "huaanwork-market" = "huaanwork-market",
  requested: "disabled" | "huaanwork-market" = effective,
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
    catalog: { maxAcceptedRevision: 5 },
    desktopActions: { requestRestart: true },
    ...overrides,
  };
}

function makeCatalog(
  items: MarketCatalogItem[] = [],
  artifacts: MarketArtifactSummary[] = [],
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
    revision: 5,
    artifacts,
  };
}

function makeApi(overrides: Partial<PluginMarketApi> = {}): PluginMarketApi {
  return {
    inventory: vi.fn(async () => makeInventory(["remote-installed"])),
    catalog: vi.fn(async () =>
      makeCatalog(
        [
          {
            id: "alpha-id",
            name: "alpha-plugin",
            displayName: "Alpha 助手",
            summary: "企业智能助手",
            latestVersion: "1.0.0",
          },
          {
            id: "remote-id",
            name: "remote-installed",
            displayName: "Remote 已装",
            summary: "已安装的远端插件",
            latestVersion: "2.0.0",
          },
        ],
        [
          { name: "alpha-plugin", version: "1.0.0", sha256: "a".repeat(64), size: 2048 },
          { name: "remote-installed", version: "2.0.0", sha256: "b".repeat(64), size: 4096 },
        ],
      ),
    ),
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

function FlowAppHarness({
  controller,
  initialView = "market",
  canLeaveView,
}: {
  controller: PluginMarketController;
  initialView?: "main" | "market";
  canLeaveView?: (next: "main" | "market") => boolean;
}) {
  const [view, setView] = useState<"main" | "market">(initialView);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [section, setSection] = useState<SettingsSection>("account");
  const snapshot = useSyncExternalStore(controller.subscribe, controller.getSnapshot);

  useEffect(() => {
    controller.setVisible(view === "market", settingsOpen && section === "plugins");
  }, [controller, view, settingsOpen, section]);

  const goToMarket = () => {
    if (view !== "market") {
      if (canLeaveView && !canLeaveView("market")) return;
      controller.resetBrowse();
      setView("market");
    }
    setSettingsOpen(false);
  };

  return (
    <div className="flow-app">
      <nav aria-label="视图切换">
        <button type="button" onClick={() => setView("main")}>
          切换到主页
        </button>
        <button type="button" onClick={() => setView("market")}>
          切换到插件市场
        </button>
        <button
          type="button"
          onClick={() => {
            setSection("account");
            setSettingsOpen(true);
          }}
        >
          打开设置
        </button>
      </nav>
      <div data-testid="active-view">{view}</div>

      {view === "market" ? (
        <MarketView
          snapshot={snapshot}
          controller={controller}
          onOpenPluginSettings={() => {
            setSection("plugins");
            setSettingsOpen(true);
          }}
        />
      ) : (
        <div className="main-placeholder">主页对话区</div>
      )}

      {settingsOpen ? (
        <Settings
          onClose={() => setSettingsOpen(false)}
          section={section}
          onSectionChange={setSection}
          theme="light"
          onThemeChange={async () => {}}
          username="tester"
          onChangePassword={async () => {}}
          keepAwakeUnavailable={false}
          pluginMarket={{ snapshot, controller }}
          onOpenPluginMarket={goToMarket}
        />
      ) : null}
    </div>
  );
}

let root: Root | undefined;
let container: HTMLDivElement | undefined;
const controllers: PluginMarketController[] = [];

async function mountFlow(
  api: PluginMarketApi,
  options: {
    initialView?: "main" | "market";
    canLeaveView?: (next: "main" | "market") => boolean;
  } = {},
): Promise<{ view: HTMLDivElement; controller: PluginMarketController }> {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.mocked(rpcCall).mockImplementation(async (method) =>
    method === "settings.get" ? { ...BASE_MODEL_SETTINGS } : {},
  );
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  const controller = createPluginMarketController(api);
  controllers.push(controller);
  await act(async () => {
    root!.render(
      createElement(FlowAppHarness, {
        controller,
        initialView: options.initialView,
        canLeaveView: options.canLeaveView,
      }),
    );
  });
  await act(async () => {});
  return { view: container, controller };
}

function buttonByText(rootNode: ParentNode, label: string): HTMLButtonElement {
  const button = [...rootNode.querySelectorAll("button")].find(
    (item) => (item.textContent ?? "").trim() === label,
  );
  if (!button) throw new Error(`button not found: ${label}`);
  return button as HTMLButtonElement;
}

function typeInto(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  if (!setter) throw new Error("input value setter unavailable");
  setter.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

function cardByHeading(rootNode: ParentNode, title: string): HTMLElement {
  const card = [...rootNode.querySelectorAll<HTMLElement>(".market-card")].find(
    (item) => (item.querySelector("h3")?.textContent ?? "").trim() === title,
  );
  if (!card) throw new Error(`market card not found: ${title}`);
  return card;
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
  vi.clearAllMocks();
});

describe("Combined plugin market + settings flow (Task 5)", () => {
  it("1. market search -> toolbar 管理插件 -> close Settings preserves tab & search with 0 writes", async () => {
    const api = makeApi();
    const { view } = await mountFlow(api);

    await act(async () => {
      buttonByText(view, "可安装").click();
    });
    const search = view.querySelector<HTMLInputElement>('input[aria-label="搜索插件"]')!;
    await act(async () => {
      typeInto(search, "alpha");
    });

    await act(async () => {
      buttonByText(view, "管理插件").click();
    });
    const settingsDialog = view.querySelector(".settings-overlay");
    expect(settingsDialog).not.toBeNull();
    expect(view.querySelector('.settings-nav button[aria-current="page"]')?.textContent).toBe("插件");
    expect(view.querySelector(".settings-pane")?.textContent).toContain("市场设置");

    await act(async () => {
      buttonByText(settingsDialog!, "关闭").click();
    });
    expect(view.querySelector(".settings-overlay")).toBeNull();
    expect(view.querySelector('[data-testid="active-view"]')?.textContent).toBe("market");
    expect(
      [...view.querySelectorAll('[aria-pressed="true"]')].some((node) => node.textContent === "可安装"),
    ).toBe(true);
    expect(view.querySelector<HTMLInputElement>('input[aria-label="搜索插件"]')?.value).toBe("alpha");
    expect(api.installMarket).not.toHaveBeenCalled();
    expect(api.installLocal).not.toHaveBeenCalled();
    expect(api.remove).not.toHaveBeenCalled();
    expect(api.selectMarket).not.toHaveBeenCalled();
    expect(api.restart).not.toHaveBeenCalled();
  });

  it("2. catalog item 管理 switches to 已安装, clears search, and does not open Settings", async () => {
    const api = makeApi();
    const { view } = await mountFlow(api);

    const search = view.querySelector<HTMLInputElement>('input[aria-label="搜索插件"]')!;
    await act(async () => {
      typeInto(search, "remote");
    });
    const card = cardByHeading(view, "Remote 已装");
    await act(async () => {
      buttonByText(card, "管理").click();
    });

    expect(view.querySelector(".settings-overlay")).toBeNull();
    expect(
      [...view.querySelectorAll('[aria-pressed="true"]')].some((node) => node.textContent === "已安装"),
    ).toBe(true);
    expect(view.querySelector<HTMLInputElement>('input[aria-label="搜索插件"]')?.value).toBe("");
  });

  it("3. 前往插件市场 from another view resets to 全部+empty, preserves when on market, and honors leave guard", async () => {
    const api = makeApi();
    const { view } = await mountFlow(api);

    // Dirty browse state on market, leave to main, open Settings -> 插件 -> 前往插件市场 → reset to 全部 + "".
    await act(async () => {
      buttonByText(view, "已安装").click();
    });
    await act(async () => {
      typeInto(view.querySelector<HTMLInputElement>('input[aria-label="搜索插件"]')!, "stale-query");
    });
    await act(async () => {
      buttonByText(view, "切换到主页").click();
    });
    expect(view.querySelector('[data-testid="active-view"]')?.textContent).toBe("main");

    await act(async () => {
      buttonByText(view, "打开设置").click();
    });
    await act(async () => {
      buttonByText(view.querySelector(".settings-nav")!, "插件").click();
    });
    await act(async () => {
      buttonByText(view.querySelector(".settings-overlay")!, "前往插件市场").click();
    });

    expect(view.querySelector(".settings-overlay")).toBeNull();
    expect(view.querySelector('[data-testid="active-view"]')?.textContent).toBe("market");
    expect(
      [...view.querySelectorAll('[aria-pressed="true"]')].some((node) => node.textContent === "全部"),
    ).toBe(true);
    expect(view.querySelector<HTMLInputElement>('input[aria-label="搜索插件"]')?.value).toBe("");

    // Already on market: retain tab + search when returning via 前往插件市场.
    await act(async () => {
      buttonByText(view, "已安装").click();
    });
    await act(async () => {
      typeInto(view.querySelector<HTMLInputElement>('input[aria-label="搜索插件"]')!, "keep-me");
    });
    await act(async () => {
      buttonByText(view, "管理插件").click();
    });
    await act(async () => {
      buttonByText(view.querySelector(".settings-overlay")!, "前往插件市场").click();
    });
    expect(view.querySelector(".settings-overlay")).toBeNull();
    expect(
      [...view.querySelectorAll('[aria-pressed="true"]')].some((node) => node.textContent === "已安装"),
    ).toBe(true);
    expect(view.querySelector<HTMLInputElement>('input[aria-label="搜索插件"]')?.value).toBe("keep-me");

    // Leave guard contract (real App.tsx expert-team guard additionally verified in appWiring.spec.ts & Task 6).
    await act(async () => {
      root?.unmount();
    });
    container?.remove();
    const blocked = await mountFlow(api, {
      initialView: "main",
      canLeaveView: () => false,
    });
    await act(async () => {
      buttonByText(blocked.view, "打开设置").click();
    });
    await act(async () => {
      buttonByText(blocked.view.querySelector(".settings-nav")!, "插件").click();
    });
    await act(async () => {
      buttonByText(blocked.view.querySelector(".settings-overlay")!, "前往插件市场").click();
    });
    expect(blocked.view.querySelector(".settings-overlay")).not.toBeNull();
    expect(blocked.view.querySelector('[data-testid="active-view"]')?.textContent).toBe("main");
  });

  it("4. local install finishes in background while MarketView is unmounted -> return recovers reread item & pending banner", async () => {
    const writeGate = deferred<{ bundles: string[]; restarting: boolean }>();
    let bundles = ["base"];
    const api = makeApi({
      inventory: vi.fn(async () => makeInventory(bundles)),
      installLocal: vi.fn(() => {
        bundles = ["base", "bg-installed-plugin"];
        return writeGate.promise;
      }),
    });
    const { view } = await mountFlow(api);

    await act(async () => {
      buttonByText(view, "从本地安装").click();
    });
    const dialog = view.querySelector('[role="dialog"][aria-modal="true"]') as HTMLElement;
    await act(async () => {
      typeInto(dialog.querySelector<HTMLInputElement>('input[aria-label="本地插件路径"]')!, "/local/bg.tgz");
    });
    await act(async () => {
      buttonByText(dialog, "安装").click();
    });
    expect(api.installLocal).toHaveBeenCalledTimes(1);

    // Unmount MarketView while local install is still in flight.
    await act(async () => {
      buttonByText(view, "切换到主页").click();
    });
    expect(view.querySelector('[data-testid="active-view"]')?.textContent).toBe("main");

    await act(async () => {
      // Stale response bundles omit bg-installed-plugin intentionally.
      writeGate.resolve({ bundles: ["base"], restarting: false });
      await Promise.resolve();
    });
    await act(async () => {});

    // Return to market -> shows newly reread bg-installed-plugin on 已安装 and saved pending banner.
    await act(async () => {
      buttonByText(view, "切换到插件市场").click();
    });
    expect(api.installLocal).toHaveBeenCalledTimes(1);
    expect(
      [...view.querySelectorAll('[aria-pressed="true"]')].some((node) => node.textContent === "已安装"),
    ).toBe(true);
    expect(view.querySelector<HTMLInputElement>('input[aria-label="搜索插件"]')?.value).toBe("");
    expect(view.textContent).toContain("bg-installed-plugin");
    expect(view.querySelector(".market-pending")?.textContent).toContain(
      "已取消重启：插件已写入清单，下次启动时生效",
    );
  });

  it("5. remove + cancel restart -> leave and return keeps card absent and preserves removed pending banner", async () => {
    let bundles = ["removable-pkg", "other-pkg"];
    const api = makeApi({
      inventory: vi.fn(async () => makeInventory(bundles)),
      remove: vi.fn(async (name) => {
        bundles = bundles.filter((item) => item !== name);
        // Intentionally return stale pre-remove bundles.
        return { bundles: ["removable-pkg", "other-pkg"], restarting: false };
      }),
    });
    const { view } = await mountFlow(api);

    await act(async () => {
      buttonByText(view, "已安装").click();
    });
    await act(async () => {
      buttonByText(cardByHeading(view, "removable-pkg"), "移除").click();
    });
    const dialog = view.querySelector('[role="dialog"][aria-modal="true"]') as HTMLElement;
    await act(async () => {
      buttonByText(dialog, "移除").click();
    });

    expect(view.textContent).not.toContain("removable-pkg");
    expect(view.querySelector(".market-pending")?.textContent).toContain(
      "已取消重启：插件已从清单移除，下次启动时不再加载",
    );

    await act(async () => {
      buttonByText(view, "切换到主页").click();
    });
    await act(async () => {
      buttonByText(view, "切换到插件市场").click();
    });
    await act(async () => {
      buttonByText(view, "已安装").click();
    });

    expect(view.textContent).not.toContain("removable-pkg");
    expect(view.querySelector(".market-pending")?.textContent).toContain(
      "已取消重启：插件已从清单移除，下次启动时不再加载",
    );
  });

  it("6. Settings source confirm -> Escape closes only child dialog; saving locks both Settings and confirm", async () => {
    const selectGate = deferred<{ accepted: true; restartRequired: boolean }>();
    const api = makeApi({
      settings: vi.fn(async () => makeSettings("disabled", "disabled")),
      selectMarket: vi.fn(() => selectGate.promise),
    });
    const { view } = await mountFlow(api);

    await act(async () => {
      buttonByText(view, "管理插件").click();
    });
    expect(view.querySelectorAll('[role="dialog"][aria-modal="true"]')).toHaveLength(1);

    await act(async () => {
      view.querySelector<HTMLInputElement>('[role="switch"]')!.click();
    });
    expect(view.querySelectorAll('[role="dialog"][aria-modal="true"]')).toHaveLength(2);

    // Escape closes child confirm only; parent Settings stays mounted.
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(view.querySelectorAll('[role="dialog"][aria-modal="true"]')).toHaveLength(1);
    expect(view.querySelector(".settings-overlay")).not.toBeNull();
    expect(api.selectMarket).not.toHaveBeenCalled();

    // Reopen and begin saving -> busy keeps both dialogs locked against Escape & 关闭.
    await act(async () => {
      view.querySelector<HTMLInputElement>('[role="switch"]')!.click();
    });
    const childDialog = view.querySelectorAll('[role="dialog"][aria-modal="true"]')[1] as HTMLElement;
    await act(async () => {
      buttonByText(childDialog, "保存并重启").click();
    });
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      buttonByText(view.querySelector(".settings-overlay")!, "关闭").click();
    });
    expect(view.querySelectorAll('[role="dialog"][aria-modal="true"]')).toHaveLength(2);

    await act(async () => {
      selectGate.resolve({ accepted: true as const, restartRequired: true });
      await Promise.resolve();
    });
    await act(async () => {});
    expect(view.querySelectorAll('[role="dialog"][aria-modal="true"]')).toHaveLength(1);
    expect(buttonByText(view.querySelector(".settings-overlay")!, "关闭").disabled).toBe(false);
  });

  it("7. repeated unmount/remount of market in the same App keeps one controller, one poll loop, and 0 automatic writes", async () => {
    vi.useFakeTimers();
    const api = makeApi({
      state: vi.fn(async () => makeState({ executing: true })),
    });
    const { view } = await mountFlow(api);

    // Toggle main <-> market twice.
    for (let i = 0; i < 2; i += 1) {
      await act(async () => {
        buttonByText(view, "切换到主页").click();
      });
      await act(async () => {
        buttonByText(view, "切换到插件市场").click();
      });
    }

    const stateCallsAfterRemount = vi.mocked(api.state).mock.calls.length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(vi.mocked(api.state).mock.calls.length - stateCallsAfterRemount).toBe(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(vi.mocked(api.state).mock.calls.length - stateCallsAfterRemount).toBe(2);

    expect(api.installMarket).not.toHaveBeenCalled();
    expect(api.installLocal).not.toHaveBeenCalled();
    expect(api.remove).not.toHaveBeenCalled();
    expect(api.selectMarket).not.toHaveBeenCalled();
    expect(api.restart).not.toHaveBeenCalled();
  });

  it("8. broken inventory + healthy catalog shows unknown/no-zero/read-error across all three tabs and recovers on retry", async () => {
    let broken = true;
    const api = makeApi({
      inventory: vi.fn(async () => {
        if (broken) throw new Error("package.json malformed");
        return makeInventory(["remote-installed"]);
      }),
    });
    const { view } = await mountFlow(api);

    // 全部: catalog cards show 安装状态未知, no 管理, no enabled 安装.
    const alphaCard = cardByHeading(view, "Alpha 助手");
    expect(alphaCard.textContent).toContain("安装状态未知");
    expect([...view.querySelectorAll("button")].some((btn) => btn.textContent === "管理")).toBe(false);
    expect([...alphaCard.querySelectorAll("button")].some((btn) => btn.textContent === "安装")).toBe(false);

    // 可安装: shows 读取失败 rather than 共 0 项 or 暂无可安装插件.
    await act(async () => {
      buttonByText(view, "可安装").click();
    });
    expect(view.querySelector(".market-list-bar")?.textContent).toContain("读取失败");
    expect(view.textContent).not.toContain("共 0 项");
    expect(view.textContent).not.toContain("暂无可安装插件");

    // 已安装: shows 读取失败 and retry recovers all tabs.
    await act(async () => {
      buttonByText(view, "已安装").click();
    });
    expect(view.querySelector(".market-list-bar")?.textContent).toContain("读取失败");
    expect(view.textContent).not.toContain("当前档案暂无插件");

    broken = false;
    await act(async () => {
      buttonByText(view.querySelector(".market-list-region")!, "重试读取本地状态").click();
    });
    expect(view.textContent).toContain("remote-installed");

    await act(async () => {
      buttonByText(view, "可安装").click();
    });
    expect(cardByHeading(view, "Alpha 助手").textContent).toContain("安装");
  });

  it("9. scope change while old write is in flight ignores stale write settlement on new scope", async () => {
    const staleWrite = deferred<{ bundles: string[]; restarting: boolean }>();
    let currentScope = "scope-old";
    let currentBundles = ["old-pkg"];
    const api = makeApi({
      inventory: vi.fn(async () => makeInventory(currentBundles, { scope: currentScope })),
      installLocal: vi.fn(() => staleWrite.promise),
    });
    const { view } = await mountFlow(api);

    await act(async () => {
      buttonByText(view, "从本地安装").click();
    });
    const dialog = view.querySelector('[role="dialog"][aria-modal="true"]') as HTMLElement;
    await act(async () => {
      typeInto(dialog.querySelector<HTMLInputElement>('input[aria-label="本地插件路径"]')!, "/local/old.tgz");
    });
    await act(async () => {
      buttonByText(dialog, "安装").click();
    });

    // Leave market; profile/scope switches before returning.
    await act(async () => {
      buttonByText(view, "切换到主页").click();
    });
    currentScope = "scope-new";
    currentBundles = ["new-scope-only"];
    await act(async () => {
      buttonByText(view, "切换到插件市场").click();
    });
    expect(
      [...view.querySelectorAll('[aria-pressed="true"]')].some((node) => node.textContent === "全部"),
    ).toBe(true);

    // Old write resolves late with restarting=false: must not pollute scope-new with stale jump/notice/pending!
    await act(async () => {
      staleWrite.resolve({ bundles: ["old-pkg", "stale-installed"], restarting: false });
      await Promise.resolve();
    });
    await act(async () => {});

    expect(
      [...view.querySelectorAll('[aria-pressed="true"]')].some((node) => node.textContent === "全部"),
    ).toBe(true);
    expect(view.querySelector(".market-pending")).toBeNull();
    expect(view.textContent).not.toContain("已取消重启");

    await act(async () => {
      buttonByText(view, "已安装").click();
    });
    expect(view.textContent).toContain("new-scope-only");
    expect(view.textContent).not.toContain("stale-installed");
    expect(view.textContent).not.toContain("old-pkg");
  });
});
