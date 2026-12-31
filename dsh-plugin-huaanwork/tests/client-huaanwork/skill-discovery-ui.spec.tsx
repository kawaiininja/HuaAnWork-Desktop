// @vitest-environment jsdom
/**
 * Task 11：双入口确认接入（App.tsx / SkillsView.tsx / Settings.tsx）与样式同步的组件级契约测试。
 * 沿用仓库 createRoot + act 形态（不引入 @testing-library/react），RPC 与 WS 全部 mock，
 * 零真实模型 / hook / 网络请求。
 */
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { act, useSyncExternalStore, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RpcEvent } from "../../src/client-huaanwork/rpc-types.ts";

const wsRegistry = vi.hoisted(() => ({
  handlers: new Set<(event: unknown) => void>(),
  exitHandlers: new Set<(state: { ready: boolean }) => void>(),
}));

vi.mock("../../src/client-huaanwork/api.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/client-huaanwork/api.ts")>();
  return {
    ...actual,
    rpcCall: vi.fn(),
    onSidecarEvent: vi.fn(async (handler: (event: unknown) => void) => {
      wsRegistry.handlers.add(handler);
      return () => {
        wsRegistry.handlers.delete(handler);
      };
    }),
    onSidecarExit: vi.fn(async (handler: (state: { ready: boolean }) => void) => {
      wsRegistry.exitHandlers.add(handler);
      return () => {
        wsRegistry.exitHandlers.delete(handler);
      };
    }),
    hasGit: vi.fn(async () => false),
    listTree: vi.fn(async () => []),
    pickDirectory: vi.fn(async () => undefined),
    notifyRunFailed: vi.fn(async () => undefined),
    setKeepAwake: vi.fn(async () => true),
  };
});

import { rpcCall } from "../../src/client-huaanwork/api.ts";
import App from "../../src/client-huaanwork/App.tsx";
import SkillsView from "../../src/client-huaanwork/SkillsView.tsx";
import Settings, { type ModelSettingsPayload, type SettingsSection } from "../../src/client-huaanwork/Settings.tsx";
import type { PluginMarketApi } from "../../src/client-huaanwork/logic/marketApi.ts";
import {
  createPluginMarketController,
  type PluginMarketController,
} from "../../src/client-huaanwork/logic/pluginMarketController.ts";
import type {
  CenterSkillInfo,
  LocalSkillInfo,
  OsObserverStatus,
  SkillSuggestionAcceptResult,
  SkillSuggestionItem,
  SkillSuggestionListResult,
} from "../../src/client-huaanwork/rpc-types.ts";
import type { DesktopSettingsView } from "../../src/client/desktop-settings-api.ts";

const rpc = vi.mocked(rpcCall);

const MAIN_SESSION = "huaanwork-0123456789abcdef";
const OTHER_SESSION = "huaanwork-fedcba9876543210";
const DISCOVERY_SESSION = "huaanwork-skill-discovery-slot";
const NEUTRAL_ROOT = "/tmp/skill-discovery-ui-neutral";

const WINDOWS_POINT_1 =
  "仅采集前景应用/窗口切换、快捷键与字符脱盲输入突发，绝不记录明文击键或剪贴板正文，自动跳过密码管理器、锁屏/UAC、无痕浏览窗口与 HuaAnWork 自身窗口；";
const WINDOWS_POINT_2 = "管理员提权窗口受 UIPI 限制自动跳过；";
const WINDOWS_POINT_3 =
  "轨迹与候选仅存本机，确认前不写入技能库，若公网开启且无可用局域网模型，脱盲后的元信息可能经公网端点归纳；";
const WINDOWS_POINT_4 = "点击「暂不开启」不影响应用内主会话与子会话的默认监测。";
const CLEAR_CONFIRM_COPY =
  "清空后不会保存任何技能，也不会永久屏蔽这些操作模式；若后续再次高频重复，仍可能重新生成建议。";
const DEFAULT_DISABLED_GUIDE = "为保障安全，新沉淀技能默认未启用，确认后可一键开启";
const CONFIRMED_ACK_UIPI_COPY = "管理员提权窗口受 UIPI 限制自动跳过（普通权限即可运行，不弹 UAC）。";

type MockBackend = {
  settings: Record<string, unknown>;
  settingsSetResponse: (() => unknown) | undefined;
  suggestions: SkillSuggestionListResult;
  listResponse: (() => unknown) | undefined;
  mine: LocalSkillInfo[];
  center: CenterSkillInfo[];
  sessionList: Array<Record<string, unknown>>;
  onSessionSend: ((params: Record<string, unknown>) => unknown) | undefined;
  onAccept: ((params: Record<string, unknown>) => SkillSuggestionAcceptResult | Promise<SkillSuggestionAcceptResult>) | undefined;
  onAckOsDisclosure: (() => unknown) | undefined;
  onOpenOsPermissions: (() => unknown) | undefined;
  onResetFilters: (() => unknown) | undefined;
  onClearPending: (() => unknown) | undefined;
};

let backend: MockBackend;
let activeControllers: PluginMarketController[];

function makeBackend(): MockBackend {
  return {
    settings: {
      models: [],
      active_model_id: "",
      theme: "system",
      allow_network: false,
      keep_awake: true,
      max_concurrent_turns: 3,
      skill_discovery_enabled: true,
      os_observer_disclosure_acked: false,
    },
    settingsSetResponse: undefined,
    suggestions: {
      items: [],
      enabled: true,
      suppressedCount: 0,
      activeDraftSessionIds: [],
      osObserverStatus: { platform: "darwin", state: "disabled" },
    },
    listResponse: undefined,
    mine: [],
    center: [],
    sessionList: [],
    onSessionSend: undefined,
    onAccept: undefined,
    onAckOsDisclosure: undefined,
    onOpenOsPermissions: undefined,
    onResetFilters: undefined,
    onClearPending: undefined,
  };
}

function rpcImplementation(): (method: string, params?: unknown) => Promise<unknown> {
  return async (method: string, params?: unknown) => {
    const p = (params ?? {}) as Record<string, unknown>;
    switch (method) {
      case "auth.status":
        return { state: "logged-in", username: "tester" };
      case "status.get":
        return { ready: true };
      case "settings.get":
        return { ...backend.settings };
      case "settings.set": {
        if (backend.settingsSetResponse) return backend.settingsSetResponse();
        Object.assign(backend.settings, p);
        if (typeof p.skill_discovery_enabled === "boolean") {
          backend.suggestions.enabled = p.skill_discovery_enabled;
        }
        if (typeof p.os_observer_disclosure_acked === "boolean") {
          // 与宿主 mergeSettings 同步保持一致
          backend.settings.os_observer_disclosure_acked = p.os_observer_disclosure_acked;
        }
        return { ...backend.settings };
      }
      case "skillSuggestion.list":
        return backend.listResponse ? backend.listResponse() : structuredClone(backend.suggestions);
      case "skillSuggestion.accept":
        if (backend.onAccept) return backend.onAccept(p);
        return { ok: true, name: undefined };
      case "skillSuggestion.dismiss":
        return { ok: true, removed: true };
      case "skillSuggestion.suppress":
        return { ok: true, removed: true, suppressedCount: backend.suggestions.suppressedCount + 1 };
      case "skillSuggestion.clearPending":
        if (backend.onClearPending) return backend.onClearPending();
        return { ok: true, cleared: backend.suggestions.items.length };
      case "skillSuggestion.resetFilters":
        if (backend.onResetFilters) return backend.onResetFilters();
        return { ok: true, recoveredFromCorrupt: true };
      case "skillSuggestion.openOsPermissions":
        if (backend.onOpenOsPermissions) return backend.onOpenOsPermissions();
        return { opened: true };
      case "skillSuggestion.ackOsDisclosure":
        if (backend.onAckOsDisclosure) return backend.onAckOsDisclosure();
        return { ok: true, osObserverStatus: { platform: "win32", state: "active" } };
      case "session.new":
        return { sessionId: MAIN_SESSION, cwd: NEUTRAL_ROOT };
      case "session.list":
        return backend.sessionList;
      case "session.send":
        if (backend.onSessionSend) return backend.onSessionSend(p);
        return { started: true, sessionId: typeof p.sessionId === "string" ? p.sessionId : MAIN_SESSION };
      case "session.knowledge.get":
        return { kbIds: [], citations: [], version: 1 };
      case "session.open":
        return { records: [] };
      case "subagent.list":
      case "expertTeam.runList":
        return { generation: "gen-1", revision: 1, runs: [] };
      case "project.list":
        return { projects: [] };
      case "automation.list":
        return { automations: [], runs: {}, missed: {} };
      case "task.list":
        return { tasks: [] };
      case "artifact.list":
        return { artifacts: [] };
      case "skill.invocableList":
        return { skills: [] };
      case "skill.mineList":
        return { skills: backend.mine };
      case "skill.centerList":
        return { skills: backend.center };
      case "agent.invocableList":
        return { items: [] };
      case "expertTeam.invocableList":
        return { teams: [] };
      case "knowledge.list":
        return { knowledgeBases: [] };
      case "workspace.close":
        return { workspaceRoot: NEUTRAL_ROOT };
      default:
        return {};
    }
  };
}

// —— DOM 辅助（作用域限定到挂载容器，避免跨测试污染） ——
function normalize(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function accessibleName(el: Element): string {
  const ariaLabel = el.getAttribute("aria-label");
  if (ariaLabel) return normalize(ariaLabel);
  const labelledBy = el.getAttribute("aria-labelledby");
  if (labelledBy) {
    return normalize(
      labelledBy
        .split(/\s+/)
        .map((id) => el.ownerDocument.getElementById(id)?.textContent ?? "")
        .join(" "),
    );
  }
  return normalize(el.textContent ?? "");
}

function nameMatches(actual: string, expected: string | RegExp | undefined): boolean {
  if (expected === undefined) return true;
  return typeof expected === "string" ? actual === expected : expected.test(actual);
}

function roleSelector(role: string): string {
  if (role === "button") return 'button, [role="button"]';
  if (role === "checkbox") return 'input[type="checkbox"], [role="checkbox"]';
  return `[role="${role}"]`;
}

function queryAllByRole(scope: ParentNode, role: string, options?: { name?: string | RegExp }): HTMLElement[] {
  return Array.from(scope.querySelectorAll<HTMLElement>(roleSelector(role))).filter((el) =>
    nameMatches(accessibleName(el), options?.name),
  );
}

function queryByRole(scope: ParentNode, role: string, options?: { name?: string | RegExp }): HTMLElement | null {
  const all = queryAllByRole(scope, role, options);
  if (all.length > 1) throw new Error(`Multiple role="${role}" name=${String(options?.name)} (${all.length})`);
  return all[0] ?? null;
}

function getByRole(scope: ParentNode, role: string, options?: { name?: string | RegExp }): HTMLElement {
  const found = queryByRole(scope, role, options);
  if (!found) throw new Error(`Missing role="${role}" name=${String(options?.name)}`);
  return found;
}

// —— DOM 辅助（作用域限定到挂载容器，避免跨测试污染） ——

function buttonWithText(scope: ParentNode, text: string): HTMLButtonElement {
  const buttons = Array.from(scope.querySelectorAll<HTMLButtonElement>("button")).filter(
    (button) => normalize(button.textContent ?? "") === text,
  );
  if (buttons.length !== 1) throw new Error(`Expected 1 button "${text}", got ${buttons.length}`);
  return buttons[0]!;
}

function findButtonWithText(scope: ParentNode, text: string): HTMLButtonElement | undefined {
  return Array.from(scope.querySelectorAll<HTMLButtonElement>("button")).find(
    (button) => normalize(button.textContent ?? "") === text,
  );
}

/** Settings「已确认披露后」专属 UIPI 提示行（精确整行匹配，避免与披露卡正文中的 UIPI 字样混淆）。 */
function confirmedAckUipiNote(scope: ParentNode): HTMLElement | undefined {
  return Array.from(scope.querySelectorAll<HTMLElement>(".skill-discovery-os-box p.hint")).find(
    (el) => normalize(el.textContent ?? "") === CONFIRMED_ACK_UIPI_COPY,
  );
}

function skillsFilterTab(scope: ParentNode, label: "技能中心" | "我的技能"): HTMLButtonElement {
  const tabs = Array.from(scope.querySelectorAll<HTMLButtonElement>(".page-tools button.filter-tab")).filter(
    (button) => normalize(button.textContent ?? "") === label,
  );
  if (tabs.length !== 1) throw new Error(`Expected 1 filter tab "${label}", got ${tabs.length}`);
  return tabs[0]!;
}

function methodCalls(method: string): Array<unknown> {
  return rpc.mock.calls.filter(([m]) => m === method).map(([, params]) => params);
}

const mounted: Array<{ root: Root; container: HTMLDivElement }> = [];

async function flush(turns = 5): Promise<void> {
  for (let index = 0; index < turns; index += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

async function renderElement(element: ReactElement): Promise<{
  container: HTMLDivElement;
  rerender: (next: ReactElement) => Promise<void>;
}> {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  mounted.push({ root, container });
  await act(async () => {
    root.render(element);
  });
  return {
    container,
    rerender: async (next: ReactElement) => {
      await act(async () => {
        root.render(next);
      });
      await flush(2);
    },
  };
}

async function emitWs(event: Record<string, unknown>): Promise<void> {
  await act(async () => {
    for (const handler of [...wsRegistry.handlers]) handler(event as unknown as RpcEvent);
  });
  await flush(3);
}

async function click(el: Element | null | undefined): Promise<void> {
  if (!el) throw new Error("click target missing");
  await act(async () => {
    (el as HTMLElement).click();
  });
  await flush(4);
}

async function clickExactText(scope: ParentNode, text: string): Promise<void> {
  await click(buttonWithText(scope, text));
}

async function typeInto(input: HTMLInputElement | HTMLTextAreaElement, value: string): Promise<void> {
  const proto = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  if (!setter) throw new Error("value setter missing");
  await act(async () => {
    setter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await flush(2);
}

async function setCheckbox(input: HTMLInputElement, checked: boolean): Promise<void> {
  await act(async () => {
    if (input.checked !== checked) input.click();
  });
  await flush(4);
}

function skillSuggestionCheckbox(scope: ParentNode): HTMLInputElement {
  const input = getByRole(scope, "checkbox", { name: "自动发现可复用技能" });
  if (!(input instanceof HTMLInputElement)) throw new Error("expected checkbox input");
  return input;
}

// —— 测试夹具 ——

function makeLocalSkill(name: string, enabled = false): LocalSkillInfo {
  return {
    name,
    description: `本地技能 ${name}`,
    source: "user",
    enabled,
    origin: { kind: "created" },
    contentDigest: "sha256:" + "c".repeat(64),
    publishState: "not-published",
  };
}

function makeSuggestion(overrides: Partial<SkillSuggestionItem> = {}): SkillSuggestionItem {
  return {
    suggestionId: "11111111-1111-4111-8111-111111111111",
    sourceKind: "main-session",
    patternFingerprint: "fp-main-1",
    createdAt: "2026-12-28T10:00:00.000Z",
    expiresAt: "2027-01-27T10:00:00.000Z",
    sourceSessionId: MAIN_SESSION,
    proposal: {
      name: "weekly-report-flow",
      description: "按固定结构汇总周报",
      whenToUse: "每周整理周报数据时",
      body: "1. 读取数据表\n2. 汇总核心指标\n3. 按模板输出结论",
    },
    summarySteps: ["读取数据", "汇总指标", "生成周报"],
    evidence: {
      triggerKind: "cross-session",
      hitCount: 4,
      sessionCount: 4,
      windowDays: 14,
      sampleTitles: ["周报汇总", "数据复盘"],
    },
    ...overrides,
  };
}

function stubDesktopSettings(): DesktopSettingsView {
  return {
    current: "default",
    profiles: [],
    aa: { requested: false, effective: false },
    market: { requested: "disabled", effective: "disabled", legacyDefaulted: false },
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

function createMarketController(): PluginMarketController {
  const api: PluginMarketApi = {
    inventory: vi.fn(async () => ({ scope: "s", basis: "manifest" as const, bundles: [], immutable: [], dependencyNames: [] })),
    catalog: vi.fn(async () => {
      throw new Error("catalog unused");
    }),
    state: vi.fn(async () => {
      throw new Error("state unused");
    }),
    settings: vi.fn(async () => stubDesktopSettings()),
    preview: vi.fn(async () => {
      throw new Error("preview unused");
    }),
    installMarket: vi.fn(async () => ({ bundles: [] })),
    installLocal: vi.fn(async () => ({ bundles: [] })),
    remove: vi.fn(async () => ({ bundles: [] })),
    selectMarket: vi.fn(async () => ({ accepted: true as const, restartRequired: true })),
    restart: vi.fn(async () => ({ status: "accepted" as const })),
  };
  const controller = createPluginMarketController(api);
  activeControllers.push(controller);
  return controller;
}

function SettingsTestHarness({
  controller,
  section,
  onSkillDiscoveryChange,
  skillDiscoverySignal,
}: {
  controller: PluginMarketController;
  section: SettingsSection;
  onSkillDiscoveryChange?: () => void;
  skillDiscoverySignal?: number;
}) {
  const snapshot = useSyncExternalStore(controller.subscribe, controller.getSnapshot);
  return (
    <Settings
      onClose={() => undefined}
      section={section}
      onSectionChange={() => undefined}
      theme="system"
      onThemeChange={async () => undefined}
      username="tester"
      onChangePassword={async () => undefined}
      keepAwakeUnavailable={false}
      pluginMarket={{ snapshot, controller }}
      onOpenPluginMarket={() => undefined}
      {...(onSkillDiscoveryChange ? { onSkillDiscoveryChange } : {})}
      {...(skillDiscoverySignal !== undefined ? { skillDiscoverySignal } : {})}
    />
  );
}

async function mountSettingsAt(section: SettingsSection, onSkillDiscoveryChange?: () => void): Promise<HTMLDivElement> {
  const controller = createMarketController();
  const { container } = await renderElement(
    <SettingsTestHarness
      controller={controller}
      section={section}
      {...(onSkillDiscoveryChange ? { onSkillDiscoveryChange } : {})}
    />,
  );
  await flush(6);
  return container;
}

// —— 生命周期与全局桩 ——

const stylesCss = readFileSync(
  join(resolve(import.meta.dirname, "../../src/client-huaanwork"), "styles.css"),
  "utf8",
);

let styleEl: HTMLStyleElement | undefined;
let originalScrollIntoView: Element["scrollIntoView"] | undefined;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  backend = makeBackend();
  activeControllers = [];
  wsRegistry.handlers.clear();
  wsRegistry.exitHandlers.clear();
  rpc.mockReset();
  rpc.mockImplementation(rpcImplementation() as never);
  // 兜底禁止任何真实网络请求。
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      throw new Error("real network fetch is forbidden in skill-discovery-ui tests");
    }),
  );
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    configurable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => undefined,
      removeListener: () => undefined,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      dispatchEvent: () => false,
    }),
  });
  originalScrollIntoView = Element.prototype.scrollIntoView;
  Element.prototype.scrollIntoView = vi.fn() as never;
  window.confirm = vi.fn(() => true);
  styleEl = document.createElement("style");
  styleEl.textContent = stylesCss;
  document.head.append(styleEl);
});

afterEach(async () => {
  for (const entry of mounted.splice(0).reverse()) {
    await act(async () => {
      entry.root.unmount();
    });
    entry.container.remove();
  }
  for (const controller of activeControllers.splice(0)) controller.dispose();
  styleEl?.remove();
  styleEl = undefined;
  if (originalScrollIntoView) Element.prototype.scrollIntoView = originalScrollIntoView;
  wsRegistry.handlers.clear();
  wsRegistry.exitHandlers.clear();
  rpc.mockReset();
  vi.unstubAllGlobals();
});

async function mountApp(): Promise<HTMLDivElement> {
  const { container } = await renderElement(<App />);
  await flush(8);
  return container;
}

function sidebarSkillsButton(scope: ParentNode): HTMLButtonElement {
  const button = scope.querySelector<HTMLButtonElement>('button[title="技能中心"]');
  if (!button) throw new Error("sidebar 技能中心 button missing");
  return button;
}

// ══════════════════════════════════════════════════════════════════════════
// 1. App.tsx：客户端流隔离、空闲停靠卡、保存成功卡与侧栏智能落点
// ══════════════════════════════════════════════════════════════════════════

describe("App 自动技能发现：后台会话流隔离与空闲停靠卡", () => {
  it("drops streaming/end events from discovery sessions and keeps them out of sidebar and tab.items", async () => {
    backend.sessionList = [
      { id: MAIN_SESSION, title: "普通主会话", messageCount: 2, turnCount: 1, cwd: NEUTRAL_ROOT },
      { id: DISCOVERY_SESSION, title: "后台归纳槽会话", messageCount: 9, turnCount: 9, cwd: NEUTRAL_ROOT },
    ];
    const view = await mountApp();
    expect(view.querySelector(".sidebar")?.textContent).not.toContain("后台归纳槽会话");
    expect(view.querySelector(".sidebar")?.textContent).not.toContain(DISCOVERY_SESSION);

    const chatLog = view.querySelector(".chat-log") as HTMLElement;
    expect(chatLog).toBeTruthy();
    const baselineText = chatLog.textContent;

    await emitWs({ event: "token", text: "DISCOVERY_LEAK_TOKEN", sessionId: DISCOVERY_SESSION });
    await emitWs({ event: "reasoning", text: "DISCOVERY_LEAK_THOUGHT", sessionId: DISCOVERY_SESSION, final: true });
    await emitWs({
      event: "tool/start",
      name: "bash",
      callId: "disc-call-1",
      args: '{"command":"echo DISCOVERY_LEAK_CMD"}',
      sessionId: DISCOVERY_SESSION,
    });
    await emitWs({ event: "session/end", ok: false, error: "DISCOVERY_LEAK_ERROR", sessionId: DISCOVERY_SESSION });

    expect(view.textContent).not.toContain("DISCOVERY_LEAK_TOKEN");
    expect(view.textContent).not.toContain("DISCOVERY_LEAK_THOUGHT");
    expect(view.textContent).not.toContain("DISCOVERY_LEAK_CMD");
    expect(view.textContent).not.toContain("DISCOVERY_LEAK_ERROR");
    expect(chatLog.textContent).toBe(baselineText);

    // 正向对照：普通用户会话的 token 照常进入对话。
    await emitWs({ event: "token", text: "NORMAL_SESSION_TOKEN_OK", sessionId: MAIN_SESSION });
    expect(chatLog.textContent).toContain("NORMAL_SESSION_TOKEN_OK");
  });

  it("renders matching pending suggestion only above composer for idle session and never in tab.items", async () => {
    const mineItem = makeSuggestion();
    backend.suggestions.items = [
      mineItem,
      makeSuggestion({
        suggestionId: "22222222-2222-4222-8222-222222222222",
        proposal: { ...mineItem.proposal, name: "other-session-skill" },
        sourceSessionId: OTHER_SESSION,
      }),
      makeSuggestion({
        suggestionId: "33333333-3333-4333-8333-333333333333",
        sourceKind: "os-activity",
        proposal: { ...mineItem.proposal, name: "os-global-skill" },
        sourceSessionId: undefined,
      }),
    ];
    const view = await mountApp();

    const dock = view.querySelector<HTMLElement>(".skill-suggestion-dock");
    expect(dock).not.toBeNull();
    expect(dock!.textContent).toContain("weekly-report-flow");
    expect(dock!.textContent).not.toContain("other-session-skill");
    expect(dock!.textContent).not.toContain("os-global-skill");

    const composer = view.querySelector("form.composer") as HTMLElement;
    expect(composer).not.toBeNull();
    expect(composer.contains(dock)).toBe(false);
    expect((dock!.compareDocumentPosition(composer) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0).toBe(true);
    // 不写入 tab.items / .chat-log
    expect(view.querySelector(".chat-log")?.textContent).not.toContain("weekly-report-flow");
    expect(view.querySelector(".chat-log")?.contains(dock)).toBe(false);
  });

  it("pins the explicit isSkillDiscoverySessionId early-return gate next to isKbOrganizeSessionId and list filters", () => {
    const appSource = readFileSync(
      join(resolve(import.meta.dirname, "../../src/client-huaanwork"), "App.tsx"),
      "utf8",
    );
    // 与 isKbOrganizeSessionId 同级的显式早退（规格 §5.3 #8，防流式/结束/通知事件穿透到通用会话通道）。
    expect(appSource).toMatch(
      /if \(typeof eventSessionId === "string" && isKbOrganizeSessionId\(eventSessionId\)\) return;\s*if \(typeof eventSessionId === "string" && isSkillDiscoverySessionId\(eventSessionId\)\) return;/,
    );
    expect(appSource).toMatch(/isSkillDiscoverySessionId/);
  });

  it("hides dock when session has active creation draft, discovery is disabled, or candidate is not pending for it", async () => {
    backend.suggestions.items = [makeSuggestion()];
    const view = await mountApp();
    expect(view.querySelector(".skill-suggestion-dock")).not.toBeNull();

    backend.suggestions.activeDraftSessionIds = [MAIN_SESSION];
    await emitWs({ event: "skill-suggestion/changed", pendingCount: 1 });
    expect(view.querySelector(".skill-suggestion-dock")).toBeNull();

    backend.suggestions.activeDraftSessionIds = [];
    backend.suggestions.enabled = false;
    await emitWs({ event: "skill-suggestion/changed", pendingCount: 1 });
    expect(view.querySelector(".skill-suggestion-dock")).toBeNull();

    backend.suggestions.enabled = true;
    backend.suggestions.items = [makeSuggestion({ sourceSessionId: OTHER_SESSION })];
    await emitWs({ event: "skill-suggestion/changed", pendingCount: 1 });
    expect(view.querySelector(".skill-suggestion-dock")).toBeNull();
  });

  it("collapses immediately on new message send, restores on idle session/end, and syncs removal on skill-suggestion/changed", async () => {
    backend.suggestions.items = [makeSuggestion()];
    let releaseSend: ((value: unknown) => void) | undefined;
    backend.onSessionSend = () =>
      new Promise((resolve) => {
        releaseSend = resolve;
      });
    const view = await mountApp();
    expect(view.querySelector(".skill-suggestion-dock")).not.toBeNull();

    const textarea = view.querySelector("form.composer textarea") as HTMLTextAreaElement;
    expect(textarea).not.toBeNull();
    await typeInto(textarea, "请再帮我汇总一次本周数据");

    await act(async () => {
      (view.querySelector("form.composer") as HTMLFormElement).dispatchEvent(
        new Event("submit", { bubbles: true, cancelable: true }),
      );
      await Promise.resolve();
    });
    // session.send 应答未回、用户已发起新消息：立即折叠。
    expect(view.querySelector(".skill-suggestion-dock")).toBeNull();

    await act(async () => {
      releaseSend?.({ started: true, sessionId: MAIN_SESSION });
      await Promise.resolve();
    });
    await flush(3);
    expect(view.querySelector(".skill-suggestion-dock")).toBeNull();

    await emitWs({ event: "session/end", ok: true, sessionId: MAIN_SESSION });
    expect(view.querySelector(".skill-suggestion-dock")).not.toBeNull();

    // 在我的技能或外部处理后实时同步消失。
    backend.suggestions.items = [];
    const listCallsBefore = methodCalls("skillSuggestion.list").length;
    await emitWs({ event: "skill-suggestion/changed", pendingCount: 0 });
    expect(methodCalls("skillSuggestion.list").length).toBeGreaterThan(listCallsBefore);
    expect(view.querySelector(".skill-suggestion-dock")).toBeNull();
  });

  it("disables dock card actions when host is not ready", async () => {
    backend.suggestions.items = [makeSuggestion()];
    const view = await mountApp();
    await emitWs({ event: "sidecar/status", ready: false });
    const confirm = getByRole(view, "button", { name: "确认保存至本地" }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
  });

  it("accepts from dock and shows SkillSuccessCard (draftId=suggestionId) with 前往我的技能 navigation", async () => {
    const item = makeSuggestion();
    backend.suggestions.items = [item];
    backend.onAccept = (params) => {
      backend.suggestions.items = [];
      return { ok: true, name: item.proposal.name, suggestionId: params.suggestionId } as SkillSuggestionAcceptResult;
    };
    const view = await mountApp();
    expect(view.querySelector(".skill-suggestion-dock")).not.toBeNull();

    await clickExactText(view, "确认保存至本地");
    expect(methodCalls("skillSuggestion.accept")).toEqual([{ suggestionId: item.suggestionId }]);

    const successCard = view.querySelector<HTMLElement>(".skill-success-card");
    expect(successCard).not.toBeNull();
    expect(successCard!.getAttribute("data-draft-id")).toBe(item.suggestionId);
    expect(successCard!.textContent).toContain(item.proposal.name);
    expect(view.querySelector(".chat-log")?.textContent ?? "").not.toContain("skill-success-card");

    await clickExactText(successCard!, "前往我的技能");
    const mineTab = skillsFilterTab(view, "我的技能");
    expect(mineTab.className).toContain("on");
  });

  it("handles name conflict inline with 改名后保存 opening keyed SkillEditorModal (focus name) and saves override", async () => {
    const item = makeSuggestion();
    backend.suggestions.items = [item];
    let attempts = 0;
    backend.onAccept = (params) => {
      attempts += 1;
      if (attempts === 1) {
        return { ok: false, fieldErrors: [{ field: "name", message: "已存在同名技能" }] };
      }
      const override = params.override as { name?: string } | undefined;
      backend.suggestions.items = [];
      return { ok: true, name: override?.name ?? item.proposal.name };
    };
    const view = await mountApp();

    await clickExactText(view, "确认保存至本地");
    const dock = view.querySelector<HTMLElement>(".skill-suggestion-dock") as HTMLElement;
    expect(dock.querySelector('[role="alert"]')?.textContent).toContain("已存在同名技能");

    await clickExactText(dock, "改名后保存");
    const dialog = getByRole(view, "dialog");
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(dialog.textContent).toContain("审阅并保存技能");
    const nameInput = dialog.querySelector<HTMLInputElement>('input[placeholder="如：daily-report"]');
    expect(nameInput).not.toBeNull();
    expect(nameInput!.value).toBe(item.proposal.name);

    await typeInto(nameInput!, "weekly-report-renamed");
    await clickExactText(dialog, "保存至本地");

    expect(view.querySelector('[role="dialog"]')).toBeNull();
    expect(methodCalls("skillSuggestion.accept")).toHaveLength(2);
    const secondCall = methodCalls("skillSuggestion.accept")[1] as {
      suggestionId: string;
      override: { name: string };
    };
    expect(secondCall.suggestionId).toBe(item.suggestionId);
    expect(secondCall.override.name).toBe("weekly-report-renamed");
    expect(view.querySelector(".skill-success-card")).not.toBeNull();
  });

  it("rename editor blocks reserved skill names with zero accept RPC (RESERVED_SKILL_NAMES parity)", async () => {
    const item = makeSuggestion();
    backend.suggestions.items = [item];
    backend.mine = [makeLocalSkill("taken-existing", false)];
    const view = await mountApp();

    await clickExactText(view, "编辑后保存");
    const dialog = getByRole(view, "dialog");
    const nameInput = dialog.querySelector<HTMLInputElement>('input[placeholder="如：daily-report"]');
    expect(nameInput).not.toBeNull();

    // 已有本地技能名仍被拒绝。
    await typeInto(nameInput!, "taken-existing");
    await clickExactText(dialog, "保存至本地");
    await flush(2);
    expect(methodCalls("skillSuggestion.accept")).toHaveLength(0);
    expect(dialog.textContent).toContain("已存在同名技能");

    // 保留名（系统/内部技能名）与 SkillsView 的 takenNames 口径一致，客户端即拦截且零 RPC。
    for (const reserved of ["explore", "skill-discovery", "create-skill"]) {
      await typeInto(nameInput!, reserved);
      await clickExactText(dialog, "保存至本地");
      await flush(2);
      expect(methodCalls("skillSuggestion.accept"), reserved).toHaveLength(0);
      expect(dialog.textContent).toContain("已存在同名技能");
    }
    expect(view.querySelector('[role="dialog"]')).not.toBeNull();
  });

  it("keeps candidate pending on editor cancel; dismiss and suppress call their RPCs and remove dock card", async () => {
    const item = makeSuggestion();
    backend.suggestions.items = [item];
    const view = await mountApp();

    await clickExactText(view, "编辑后保存");
    const dialog = getByRole(view, "dialog");
    expect(dialog.textContent).toContain("取消后候选仍保留在待确认队列");
    await clickExactText(dialog, "取消");
    expect(view.querySelector('[role="dialog"]')).toBeNull();
    expect(methodCalls("skillSuggestion.accept")).toHaveLength(0);
    expect(view.querySelector(".skill-suggestion-dock")).not.toBeNull();

    await clickExactText(view, "暂不保存");
    expect(methodCalls("skillSuggestion.dismiss")).toEqual([{ suggestionId: item.suggestionId }]);
    expect(view.querySelector(".skill-suggestion-dock")).toBeNull();
    expect(view.querySelectorAll(".skill-success-card")).toHaveLength(0);

    // 第二条候选：不再提醒此类
    const item2 = makeSuggestion({
      suggestionId: "44444444-4444-4444-8444-444444444444",
      proposal: { ...item.proposal, name: "second-suggestion" },
    });
    backend.suggestions.items = [item2];
    await emitWs({ event: "skill-suggestion/changed", pendingCount: 1 });
    expect(view.querySelector(".skill-suggestion-dock")).not.toBeNull();
    await clickExactText(view, "不再提醒此类（仅抑制这一类操作模式）");
    expect(methodCalls("skillSuggestion.suppress")).toEqual([{ suggestionId: item2.suggestionId }]);
    expect(view.querySelector(".skill-suggestion-dock")).toBeNull();
  });
});

describe("App 侧栏「技能中心」角标智能落点", () => {
  it("pendingCount > 0: shows nav-badge, lands on mine (also on repeated nav click), collapsed keeps .sidecar-badge dot", async () => {
    backend.suggestions.items = [
      makeSuggestion(),
      makeSuggestion({
        suggestionId: "55555555-5555-4555-8555-555555555555",
        proposal: { ...makeSuggestion().proposal, name: "second-pending" },
        sourceSessionId: OTHER_SESSION,
      }),
    ];
    const view = await mountApp();

    const navButton = sidebarSkillsButton(view);
    const navBadge = navButton.querySelector(".nav-badge");
    expect(navBadge).not.toBeNull();
    expect(navBadge!.textContent).toBe("2");

    await click(navButton);
    expect(skillsFilterTab(view, "我的技能").className).toContain("on");

    // 已在技能页时再次点击侧栏入口仍智能落入 mine。
    await click(skillsFilterTab(view, "技能中心"));
    expect(skillsFilterTab(view, "技能中心").className).toContain("on");
    await click(navButton);
    expect(skillsFilterTab(view, "我的技能").className).toContain("on");

    // 折叠侧栏：保留 .sidecar-badge 红点。
    await click(getByRole(view, "button", { name: "收起导航" }));
    const collapsedNav = sidebarSkillsButton(view);
    const dot = collapsedNav.querySelector<HTMLElement>(".sidecar-badge");
    expect(dot).not.toBeNull();
    expect(dot!.textContent).toBe("");
    expect(getComputedStyle(dot!).display).toBe("block");
    expect(dot!.classList.contains("nav-badge")).toBe(false);
  });

  it("pendingCount === 0: no badge and navigation lands on center", async () => {
    backend.suggestions.items = [];
    const view = await mountApp();
    const navButton = sidebarSkillsButton(view);
    expect(navButton.querySelector(".nav-badge")).toBeNull();
    expect(navButton.querySelector(".sidecar-badge")).toBeNull();

    await click(navButton);
    expect(skillsFilterTab(view, "技能中心").className).toContain("on");
    expect(skillsFilterTab(view, "我的技能").className).not.toContain("on");
  });
});

// ══════════════════════════════════════════════════════════════════════════
// 2. SkillsView：常驻状态条、Windows 披露卡、队列、一键清空、页内保存高亮
// ══════════════════════════════════════════════════════════════════════════

describe("SkillsView 自动技能发现双入口与披露", () => {
  it("renders persistent status bar even at pendingCount === 0 with honest privacy/OS endpoint copy and prefers authoritative suggestions prop", async () => {
    backend.listResponse = () => {
      throw new Error("skillSuggestion.list must not be called when authoritative suggestions prop is provided");
    };
    const authoritative: SkillSuggestionListResult = {
      items: [],
      enabled: true,
      suppressedCount: 2,
      activeDraftSessionIds: [],
      osObserverStatus: { platform: "darwin", state: "active" },
    };
    const onRefreshSuggestions = vi.fn(async () => undefined);
    const { container, rerender } = await renderElement(
      <SkillsView initialTab="mine" suggestions={authoritative} onRefreshSuggestions={onRefreshSuggestions} />,
    );
    await flush(4);

    expect(methodCalls("skillSuggestion.list")).toHaveLength(0);
    const bar = container.querySelector<HTMLElement>('[aria-label="自动技能发现状态"]');
    expect(bar).not.toBeNull();
    expect(bar!.textContent).toContain("自动技能发现已开启");
    expect(bar!.textContent).toContain("轨迹与候选仅存本机，确认前不写入技能库");
    expect(bar!.textContent).toContain("应用内本地模型会话绝不外发公网");
    expect(bar!.textContent).toMatch(/公网开启且无(可用)?局域网模型时可能经(当前允许的)?公网(模型)?端点归纳/);
    expect(bar!.textContent).toContain("已忽略 2 项");
    expect(skillSuggestionCheckbox(bar!).checked).toBe(true);
    expect(buttonWithText(container, "一键清空")).toBeDefined();

    // 权威 props 更新时队列随之同步，不走自身降级拉取。
    const nextItem = makeSuggestion({ proposal: { ...makeSuggestion().proposal, name: "prop-synced-skill" } });
    await rerender(
      <SkillsView
        initialTab="mine"
        suggestions={{ ...authoritative, items: [nextItem] }}
        onRefreshSuggestions={onRefreshSuggestions}
      />,
    );
    expect(container.textContent).toContain("prop-synced-skill");
    expect(container.textContent).toContain("待确认技能建议（1）");
    expect(methodCalls("skillSuggestion.list")).toHaveLength(0);
  });

  it("falls back to skillSuggestion.list on mine tab only when suggestions prop is absent", async () => {
    backend.suggestions.items = [makeSuggestion()];
    const { container } = await renderElement(<SkillsView initialTab="center" />);
    await flush(4);
    expect(methodCalls("skillSuggestion.list")).toHaveLength(0);

    await clickExactText(container, "我的技能");
    await flush(4);
    expect(methodCalls("skillSuggestion.list").length).toBeGreaterThan(0);
    expect(container.textContent).toContain("weekly-report-flow");
  });

  it("toggles discovery from persistent status bar via settings.set({ skill_discovery_enabled })", async () => {
    backend.suggestions.osObserverStatus = { platform: "darwin", state: "active" };
    const onRefreshSuggestions = vi.fn(async () => undefined);
    const { container } = await renderElement(
      <SkillsView
        initialTab="mine"
        suggestions={structuredClone(backend.suggestions)}
        onRefreshSuggestions={onRefreshSuggestions}
      />,
    );
    await flush(3);
    rpc.mockClear();

    await setCheckbox(skillSuggestionCheckbox(container), false);
    expect(methodCalls("settings.set")).toEqual([{ skill_discovery_enabled: false }]);
    expect(skillSuggestionCheckbox(container).checked).toBe(false);
    expect(container.textContent).toContain("自动技能发现已关闭");
    // 不调用 ackOsDisclosure，也不清空候选或写正式技能。
    expect(methodCalls("skillSuggestion.ackOsDisclosure")).toHaveLength(0);
    expect(methodCalls("skillSuggestion.accept")).toHaveLength(0);
  });

  it("Windows disclosure card renders exact 4 frozen points; 暂不开启 only collapses; persistent bar 开启系统级监测 acks and reopens", async () => {
    backend.suggestions.osObserverStatus = { platform: "win32", state: "disclosure-required" };
    backend.suggestions.enabled = true;
    const ackStatus: OsObserverStatus = { platform: "win32", state: "active" };
    backend.onAckOsDisclosure = () => {
      backend.suggestions.osObserverStatus = ackStatus;
      return { ok: true, osObserverStatus: ackStatus };
    };

    // 使用独立降级模式（不传 suggestions），验证组件自身行为与 RPC 直连。
    const { container } = await renderElement(<SkillsView initialTab="mine" />);
    await flush(5);

    const disclosure = container.querySelector<HTMLElement>('section[aria-label="系统级操作模式监测说明"]');
    expect(disclosure).not.toBeNull();
    for (const point of [WINDOWS_POINT_1, WINDOWS_POINT_2, WINDOWS_POINT_3, WINDOWS_POINT_4]) {
      expect(disclosure!.textContent).toContain(point);
    }
    // 4 个要点逐条固化在 li 中。
    expect(disclosure!.querySelectorAll("li")).toHaveLength(4);

    rpc.mockClear();
    await clickExactText(disclosure!, "暂不开启");
    expect(methodCalls("skillSuggestion.ackOsDisclosure")).toHaveLength(0);
    expect(methodCalls("settings.set")).toHaveLength(0);
    expect(methodCalls("skillSuggestion.list")).toHaveLength(0);
    expect(container.querySelector('section[aria-label="系统级操作模式监测说明"]')).toBeNull();

    // 常驻状态条仍在、应用内监测未关闭，并保留「开启系统级监测」随时重开。
    const bar = container.querySelector<HTMLElement>('[aria-label="自动技能发现状态"]') as HTMLElement;
    expect(bar).not.toBeNull();
    expect(bar.textContent).toContain("自动技能发现已开启");
    const reopen = buttonWithText(bar, "开启系统级监测");

    await click(reopen);
    expect(methodCalls("skillSuggestion.ackOsDisclosure")).toHaveLength(1);
    expect(container.querySelector('section[aria-label="系统级操作模式监测说明"]')).toBeNull();
    expect(container.querySelector('[aria-label="自动技能发现状态"]')?.getAttribute("data-os-state") ?? container.textContent).toBeTruthy();
    expect(container.querySelector<HTMLElement>('[aria-label="自动技能发现状态"]')!.textContent).toContain("UIPI");
  });

  it("macOS permission-required renders 前往系统设置授权 calling openOsPermissions", async () => {
    backend.suggestions.osObserverStatus = { platform: "darwin", state: "permission-required" };
    backend.onOpenOsPermissions = () => ({ opened: true });
    const { container } = await renderElement(<SkillsView initialTab="mine" />);
    await flush(5);

    const bar = container.querySelector<HTMLElement>('[aria-label="自动技能发现状态"]') as HTMLElement;
    expect(bar).not.toBeNull();
    const button = buttonWithText(bar, "前往系统设置授权");
    await click(button);
    expect(methodCalls("skillSuggestion.openOsPermissions").length).toBeGreaterThan(0);
    expect(methodCalls("skillSuggestion.ackOsDisclosure")).toHaveLength(0);
  });

  it("stateCorrupt shows actionable alert and 重置过滤状态 button calling resetFilters", async () => {
    backend.suggestions.stateCorrupt = "state.json 解析失败：Unexpected token";
    backend.onResetFilters = () => {
      delete backend.suggestions.stateCorrupt;
      return { ok: true, recoveredFromCorrupt: true };
    };
    const { container } = await renderElement(<SkillsView initialTab="mine" />);
    await flush(5);

    const alert = queryByRole(container, "alert");
    expect(alert?.textContent).toContain("state.json 解析失败");
    await clickExactText(container, "重置过滤状态");
    expect(methodCalls("skillSuggestion.resetFilters")).toHaveLength(1);
    expect(container.textContent).not.toContain("state.json 解析失败");
  });

  it("stateCorrupt alert and 重置过滤状态 reappear when list returns the exact same stateCorrupt after a clean reset", async () => {
    const CORRUPT = "state.json 解析失败：Unexpected end of JSON input";
    let currentCorrupt: string | undefined = CORRUPT;
    backend.suggestions.items = [];
    backend.listResponse = () => {
      const base = structuredClone(backend.suggestions);
      delete base.stateCorrupt;
      return currentCorrupt ? { ...base, stateCorrupt: currentCorrupt } : base;
    };
    backend.onResetFilters = () => {
      // 与宿主一致：resetFilters 成功会写入干净 state.json，下一次 list 的 stateCorrupt 清除。
      currentCorrupt = undefined;
      return { ok: true, recoveredFromCorrupt: true };
    };

    const { container } = await renderElement(<SkillsView initialTab="mine" />);
    await flush(5);

    expect(queryByRole(container, "alert")?.textContent).toContain(CORRUPT);
    expect(buttonWithText(container, "重置过滤状态").disabled).toBe(false);

    // 第一次重置成功：list 恢复干净，告警与重置按钮消失。
    await clickExactText(container, "重置过滤状态");
    expect(methodCalls("skillSuggestion.resetFilters")).toHaveLength(1);
    expect(queryByRole(container, "alert")).toBeNull();
    expect(findButtonWithText(container, "重置过滤状态")).toBeUndefined();
    expect(container.textContent).not.toContain(CORRUPT);

    // 同一 SkillsView 挂载实例内（仅切内部页签触发重新拉取 list，不卸载组件），出现完全相同的 stateCorrupt。
    currentCorrupt = CORRUPT;
    await click(skillsFilterTab(container, "技能中心"));
    await click(skillsFilterTab(container, "我的技能"));
    await flush(5);

    const alertAgain = queryByRole(container, "alert");
    expect(alertAgain).not.toBeNull();
    expect(alertAgain!.textContent).toContain(CORRUPT);
    expect(buttonWithText(container, "重置过滤状态").disabled).toBe(false);
  });

  it("authoritative suggestions prop re-shows identical recurring stateCorrupt in the same SkillsView mount", async () => {
    const CORRUPT = "state.json schemaVersion 必须为 1";
    const base: SkillSuggestionListResult = {
      ...structuredClone(backend.suggestions),
      items: [],
      stateCorrupt: CORRUPT,
    };
    const onRefreshSuggestions = vi.fn(async () => undefined);
    const { container, rerender } = await renderElement(
      <SkillsView initialTab="mine" suggestions={base} onRefreshSuggestions={onRefreshSuggestions} />,
    );
    await flush(4);
    expect(queryByRole(container, "alert")?.textContent).toContain(CORRUPT);

    await clickExactText(container, "重置过滤状态");
    expect(methodCalls("skillSuggestion.resetFilters")).toHaveLength(1);
    expect(onRefreshSuggestions).toHaveBeenCalled();

    const clean: SkillSuggestionListResult = { ...base, suppressedCount: 0 };
    delete clean.stateCorrupt;
    await rerender(<SkillsView initialTab="mine" suggestions={clean} onRefreshSuggestions={onRefreshSuggestions} />);
    expect(queryByRole(container, "alert")).toBeNull();
    expect(findButtonWithText(container, "重置过滤状态")).toBeUndefined();

    const recurring: SkillSuggestionListResult = { ...clean, stateCorrupt: CORRUPT };
    await rerender(<SkillsView initialTab="mine" suggestions={recurring} onRefreshSuggestions={onRefreshSuggestions} />);
    const alertAgain = queryByRole(container, "alert");
    expect(alertAgain).not.toBeNull();
    expect(alertAgain!.textContent).toContain(CORRUPT);
    expect(buttonWithText(container, "重置过滤状态").disabled).toBe(false);
  });

  it("一键清空 opens confirmation with exact frozen copy and only calls clearPending after explicit confirm", async () => {
    backend.suggestions.items = [
      makeSuggestion(),
      makeSuggestion({
        suggestionId: "66666666-6666-4666-8666-666666666666",
        proposal: { ...makeSuggestion().proposal, name: "queue-second" },
        sourceKind: "os-activity",
        sourceSessionId: undefined,
      }),
    ];
    backend.onClearPending = () => {
      backend.suggestions.items = [];
      return { ok: true, cleared: 2 };
    };
    const { container } = await renderElement(<SkillsView initialTab="mine" />);
    await flush(5);

    await clickExactText(container, "一键清空");
    const dialog = getByRole(container, "dialog");
    expect(dialog.textContent).toContain(CLEAR_CONFIRM_COPY);
    expect(methodCalls("skillSuggestion.clearPending")).toHaveLength(0);

    await clickExactText(dialog, "取消");
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(methodCalls("skillSuggestion.clearPending")).toHaveLength(0);
    expect(container.textContent).toContain("weekly-report-flow");

    await clickExactText(container, "一键清空");
    await clickExactText(getByRole(container, "dialog"), "确认清空");
    expect(methodCalls("skillSuggestion.clearPending")).toHaveLength(1);
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(container.textContent).not.toContain("待确认技能建议（");
    // 清空绝不写入正式技能。
    expect(methodCalls("skill.create")).toHaveLength(0);
    expect(methodCalls("skillSuggestion.accept")).toHaveLength(0);
  });

  it("in-page direct save refreshes mine list, highlights row + 启用 button with default-disabled guidance, and never shows SkillSuccessCard", async () => {
    const item = makeSuggestion();
    backend.suggestions.items = [item];
    backend.mine = [];
    backend.onAccept = () => {
      backend.suggestions.items = [];
      backend.mine = [makeLocalSkill(item.proposal.name, false)];
      return { ok: true, name: item.proposal.name };
    };
    const { container } = await renderElement(<SkillsView initialTab="mine" />);
    await flush(5);

    await clickExactText(container, "确认保存至本地");
    expect(methodCalls("skillSuggestion.accept")).toEqual([{ suggestionId: item.suggestionId }]);
    expect(container.querySelector(".skill-success-card")).toBeNull();
    expect(container.textContent).not.toContain("前往我的技能");

    const highlightedRow = container.querySelector<HTMLElement>(".skill-row-highlight");
    expect(highlightedRow).not.toBeNull();
    expect(highlightedRow!.textContent).toContain(item.proposal.name);
    expect(highlightedRow!.textContent).toContain(DEFAULT_DISABLED_GUIDE);
    const enableButton = getByRole(highlightedRow!, "button", { name: `启用技能 ${item.proposal.name}` });
    expect(enableButton.getAttribute("aria-pressed")).toBe("false");
    expect(enableButton.className).toMatch(/skill-enable-highlight|btn-dark/);
    expect(container.textContent).not.toContain("待确认技能建议（1）");
  });

  it("in-page edit-save via SkillEditorModal accept-suggestion highlights row and closes modal on success", async () => {
    const item = makeSuggestion();
    backend.suggestions.items = [item];
    backend.mine = [];
    backend.onAccept = (params) => {
      const override = params.override as { name?: string } | undefined;
      const savedName = override?.name ?? item.proposal.name;
      backend.suggestions.items = [];
      backend.mine = [makeLocalSkill(savedName, false)];
      return { ok: true, name: savedName };
    };
    const { container } = await renderElement(<SkillsView initialTab="mine" />);
    await flush(5);

    await clickExactText(container, "编辑后保存");
    const dialog = getByRole(container, "dialog");
    expect(dialog.textContent).toContain("审阅并保存技能");
    await clickExactText(dialog, "保存至本地");

    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(container.querySelector(".skill-success-card")).toBeNull();
    expect(container.querySelector(".skill-row-highlight")?.textContent).toContain(DEFAULT_DISABLED_GUIDE);
    expect(methodCalls("skillSuggestion.accept")).toHaveLength(1);
  });
});

// ══════════════════════════════════════════════════════════════════════════
// 3. Settings → 权限：ModelSettingsPayload 缺省语义与开关/重置/OS 入口
// ══════════════════════════════════════════════════════════════════════════

describe("Settings → 权限 自动技能发现契约", () => {
  it("ModelSettingsPayload extends both fields and defaults missing skill_discovery_enabled to true and os_observer_disclosure_acked to false", async () => {
    const payload: ModelSettingsPayload = {
      skill_discovery_enabled: false,
      os_observer_disclosure_acked: true,
    };
    expect(payload.skill_discovery_enabled).toBe(false);
    expect(payload.os_observer_disclosure_acked).toBe(true);

    // 缺省字段：skill_discovery_enabled !== false → 开启；os_observer_disclosure_acked === true → false（未确认披露）。
    delete backend.settings.skill_discovery_enabled;
    delete backend.settings.os_observer_disclosure_acked;
    backend.suggestions.osObserverStatus = { platform: "win32", state: "disclosure-required" };

    const view = await mountSettingsAt("permissions");
    expect(skillSuggestionCheckbox(view).checked).toBe(true);
    expect(buttonWithText(view, "开启系统级监测")).toBeDefined();
    expect(findButtonWithText(view, "暂不开启")).toBeDefined();
    // 未确认披露时不得展示“确认后 UIPI 跳过”已完成态（data-os-observer-state 来自 list，故同时断言真实 UIPI 节点与入口）。
    expect(view.querySelector<HTMLElement>("[data-os-observer-state]")?.getAttribute("data-os-observer-state")).toBe(
      "disclosure-required",
    );
    expect(confirmedAckUipiNote(view)).toBeUndefined();
    expect(buttonWithText(view, "开启系统级监测").disabled).toBe(false);
  });

  it("os_observer_disclosure_acked === true gates the confirmed-ack UIPI note in non-active OS states (missing/false hidden, true shown) and keeps 开启系统级监测 available", async () => {
    const osBoxOf = (view: ParentNode): HTMLElement => {
      const el = view.querySelector<HTMLElement>(".skill-discovery-os-box[data-os-observer-state]");
      if (!el) throw new Error("missing .skill-discovery-os-box");
      return el;
    };

    // 非 active 状态（disabled / degraded）避开 `osDisclosureAcked || state === "active"` 右值分支干扰。
    for (const state of ["disabled", "degraded"] as const) {
      // 缺字段：按 === true 回显未确认（false），不渲染确认后 UIPI 提示行。
      delete backend.settings.os_observer_disclosure_acked;
      backend.suggestions.osObserverStatus = { platform: "win32", state };
      const missingView = await mountSettingsAt("permissions");
      expect(osBoxOf(missingView).getAttribute("data-os-observer-state")).toBe(state);
      expect(confirmedAckUipiNote(missingView)).toBeUndefined();
      expect(osBoxOf(missingView).textContent).not.toContain("UIPI");

      // 显式 false：同样不渲染确认后 UIPI 提示行。
      backend.settings.os_observer_disclosure_acked = false;
      const falseView = await mountSettingsAt("permissions");
      expect(osBoxOf(falseView).getAttribute("data-os-observer-state")).toBe(state);
      expect(confirmedAckUipiNote(falseView)).toBeUndefined();
      expect(osBoxOf(falseView).textContent).not.toContain("UIPI");

      // 显式 true：仅凭 osDisclosureAcked（非 active）即渲染确认后 UIPI 提示行。
      backend.settings.os_observer_disclosure_acked = true;
      const trueView = await mountSettingsAt("permissions");
      expect(osBoxOf(trueView).getAttribute("data-os-observer-state")).toBe(state);
      expect(confirmedAckUipiNote(trueView)).toBeDefined();
      expect(osBoxOf(trueView).textContent).toContain(CONFIRMED_ACK_UIPI_COPY);
    }

    // 未确认（缺字段 / 显式 false）时披露态「开启系统级监测」入口仍在且可点击。
    for (const acked of [undefined, false] as const) {
      if (acked === undefined) delete backend.settings.os_observer_disclosure_acked;
      else backend.settings.os_observer_disclosure_acked = acked;
      backend.suggestions.osObserverStatus = { platform: "win32", state: "disclosure-required" };
      const view = await mountSettingsAt("permissions");
      expect(osBoxOf(view).getAttribute("data-os-observer-state")).toBe("disclosure-required");
      expect(confirmedAckUipiNote(view)).toBeUndefined();
      expect(buttonWithText(view, "开启系统级监测").disabled).toBe(false);
    }
  });

  it("shows 自动发现可复用技能 toggle calling settings.set, suppressed count reset, OS status actions and sensitive-app/privacy copy", async () => {
    backend.settings.skill_discovery_enabled = false;
    backend.suggestions.enabled = false;
    backend.suggestions.suppressedCount = 3;
    backend.suggestions.osObserverStatus = { platform: "darwin", state: "permission-required" };
    backend.onResetFilters = () => {
      backend.suggestions.suppressedCount = 0;
      return { ok: true, recoveredFromCorrupt: false };
    };
    const onDiscoveryChange = vi.fn();

    const view = await mountSettingsAt("permissions", onDiscoveryChange);
    const checkbox = skillSuggestionCheckbox(view);
    expect(checkbox.checked).toBe(false);

    await setCheckbox(checkbox, true);
    expect(methodCalls("settings.set").some((call) => JSON.stringify(call) === JSON.stringify({ skill_discovery_enabled: true }))).toBe(
      true,
    );
    expect(skillSuggestionCheckbox(view).checked).toBe(true);

    const resetBtn = buttonWithText(view, "重置已忽略模式（当前已忽略 3 项）");
    await click(resetBtn);
    expect(methodCalls("skillSuggestion.resetFilters")).toHaveLength(1);
    expect(buttonWithText(view, "重置已忽略模式（当前已忽略 0 项）")).toBeDefined();

    // OS 状态与 macOS 授权入口。
    const osStateEl = view.querySelector<HTMLElement>("[data-os-observer-state]");
    expect(osStateEl?.getAttribute("data-os-observer-state")).toBe("permission-required");
    await clickExactText(view, "前往系统设置授权");
    expect(methodCalls("skillSuggestion.openOsPermissions")).toHaveLength(1);

    // 常驻端点披露与敏感应用硬黑名单说明。
    expect(view.textContent).toContain("轨迹与候选仅存本机，确认前不写入技能库");
    expect(view.textContent).toContain("绝不外发公网");
    expect(view.textContent).toMatch(/无可用局域网模型且公网开启时可能经当前允许的公网模型端点归纳/);
    expect(view.textContent).toMatch(/密码管理器/);
    expect(view.textContent).toMatch(/UAC/);
    expect(view.textContent).toMatch(/无痕/);
    expect(view.textContent).toMatch(/HuaAnWork/);
    expect(view.textContent).toMatch(/明文击键/);
    expect(view.textContent).toMatch(/剪贴板/);
  });

  it("Windows disclosure entry in Settings calls ackOsDisclosure and shows UIPI note once acked", async () => {
    backend.suggestions.osObserverStatus = { platform: "win32", state: "disclosure-required" };
    backend.settings.os_observer_disclosure_acked = false;
    // 故意让后续 skillSuggestion.list 保持静态 disclosure-required，验证 ack 返回的权威 osObserverStatus 不被旧 list 覆盖。
    backend.onAckOsDisclosure = () => ({
      ok: true,
      osObserverStatus: { platform: "win32", state: "active" },
    });

    const view = await mountSettingsAt("permissions");
    expect(view.querySelector("[data-os-observer-state]")?.getAttribute("data-os-observer-state")).toBe(
      "disclosure-required",
    );
    await clickExactText(view, "开启系统级监测");
    expect(methodCalls("skillSuggestion.ackOsDisclosure")).toHaveLength(1);
    expect(view.querySelector("[data-os-observer-state]")?.getAttribute("data-os-observer-state")).toBe("active");
    expect(view.textContent).toContain("UIPI");
  });

  it("Settings macOS permission action preserves status entry across {} list responses", async () => {
    backend.suggestions.osObserverStatus = { platform: "darwin", state: "permission-required" };
    backend.onOpenOsPermissions = () => {
      backend.listResponse = () => ({});
      return { opened: true };
    };
    const view = await mountSettingsAt("permissions");
    await clickExactText(view, "前往系统设置授权");
    expect(methodCalls("skillSuggestion.openOsPermissions")).toHaveLength(1);
    expect(view.querySelector("[data-os-observer-state]")?.getAttribute("data-os-observer-state")).toBe(
      "permission-required",
    );
    expect(buttonWithText(view, "前往系统设置授权")).toBeDefined();
  });

  it("handles {} fallbacks for skillSuggestion.list and settings.set without crashing", async () => {
    backend.listResponse = () => ({});
    backend.settingsSetResponse = () => ({});
    const view = await mountSettingsAt("permissions");

    expect(view.querySelector(".perm-pane")).not.toBeNull();
    const checkbox = skillSuggestionCheckbox(view);
    expect(checkbox.checked).toBe(true);
    expect(buttonWithText(view, "重置已忽略模式（当前已忽略 0 项）")).toBeDefined();

    await setCheckbox(checkbox, false);
    expect(methodCalls("settings.set")).toContainEqual({ skill_discovery_enabled: false });
    expect(skillSuggestionCheckbox(view).checked).toBe(false);

    await clickExactText(view, "重置已忽略模式（当前已忽略 0 项）");
    expect(methodCalls("skillSuggestion.resetFilters")).toHaveLength(1);
  });
});

describe("styles.css 自动技能发现中性视觉契约", () => {
  it("declares dock, suggestion card (neutral surface/border, zero approval tokens), status bar and row highlight rules", () => {
    const cardBlock = /\.skill-suggestion-card\s*\{([^}]*)\}/.exec(stylesCss)?.[1];
    expect(cardBlock).toBeDefined();
    expect(cardBlock).toMatch(/var\(--surface\)/);
    expect(cardBlock).toMatch(/var\(--border/);
    expect(cardBlock).not.toContain("--approval");
    expect(stylesCss).toMatch(/\.skill-suggestion-dock\s*\{/);
    expect(stylesCss).toMatch(/\.skill-discovery-status-bar\s*\{/);
    expect(stylesCss).toMatch(/\.skill-row-highlight\s*\{/);
    expect(stylesCss).toMatch(/\.shell\.collapsed \.nav-it \.sidecar-badge\s*\{/);
  });
});

// ══════════════════════════════════════════════════════════════════════════
// 4. 校准修复波 B.UI（B1–B8）：禁用态视觉、披露折叠持久化、平台闸门、
//    草稿生命周期刷新、无守卫 RPC 竞态、乐观覆盖让位与 UI 细节
// ══════════════════════════════════════════════════════════════════════════

function navButtonByTitle(scope: ParentNode, title: string): HTMLButtonElement {
  const button = scope.querySelector<HTMLButtonElement>(`button[title="${title}"]`);
  if (!button) throw new Error(`sidebar button title="${title}" missing`);
  return button;
}

function statusBar(scope: ParentNode): HTMLElement {
  const bar = scope.querySelector<HTMLElement>('[aria-label="自动技能发现状态"]');
  if (!bar) throw new Error("persistent status bar missing");
  return bar;
}

function disclosureCard(scope: ParentNode): HTMLElement | null {
  return scope.querySelector<HTMLElement>('section[aria-label="系统级操作模式监测说明"]');
}

/** 提前卸载当前挂载（模拟应用重启/分区切换），afterEach 的清理对空数组幂等。 */
async function unmountAll(): Promise<void> {
  for (const entry of mounted.splice(0).reverse()) {
    await act(async () => {
      entry.root.unmount();
    });
    entry.container.remove();
  }
}

function authoritative(overrides: Partial<SkillSuggestionListResult> = {}): SkillSuggestionListResult {
  return { ...structuredClone(backend.suggestions), ...overrides };
}

function agentConfirmCard(): Record<string, unknown> {
  return {
    mode: "create",
    displayName: "报表助手",
    slug: "report-helper",
    description: "汇总报表",
    personaSummary: "严谨的报表助手",
    skillSummary: "无附加技能",
    tools: "none",
    toolLabel: "无外部工具",
    warning: "新建智能体默认关闭",
    consentHint: "确认后才写入本地",
  };
}

describe("B1 真 disabled 按钮的禁用态视觉", () => {
  it("断连时建议卡的 .btn-dark / .filter-tab 与既有 .btn:disabled 同口径置灰", async () => {
    const { container } = await renderElement(
      <SkillsView initialTab="mine" suggestions={authoritative({ items: [makeSuggestion()] })} suggestionsUnavailable />,
    );
    await flush(4);

    const confirm = buttonWithText(container, "确认保存至本地");
    const dismiss = buttonWithText(container, "暂不保存");
    expect(confirm.classList.contains("btn-dark")).toBe(true);
    expect(dismiss.classList.contains("filter-tab")).toBe(true);
    for (const button of [confirm, dismiss]) {
      expect(button.disabled).toBe(true);
      expect(getComputedStyle(button).opacity).toBe("0.5");
      expect(getComputedStyle(button).cursor).toBe("default");
    }
  });

  it("可用态不得被置灰：禁用规则只限 :disabled，常态仍是手型可点", async () => {
    const { container } = await renderElement(
      <SkillsView initialTab="mine" suggestions={authoritative({ items: [makeSuggestion()] })} />,
    );
    await flush(4);

    for (const button of [buttonWithText(container, "确认保存至本地"), buttonWithText(container, "暂不保存")]) {
      expect(button.disabled).toBe(false);
      expect(getComputedStyle(button).cursor).toBe("pointer");
      expect(getComputedStyle(button).opacity).not.toBe("0.5");
    }
  });
});

describe("B2 披露折叠态跨技能页卸载保持 + 断连/空队列禁用", () => {
  it("「暂不开启」后切走再切回技能页不重弹披露卡，且披露门未被自动确认", async () => {
    backend.suggestions.osObserverStatus = { platform: "win32", state: "disclosure-required" };
    const view = await mountApp();
    await click(sidebarSkillsButton(view));
    await click(skillsFilterTab(view, "我的技能"));
    expect(disclosureCard(view)).not.toBeNull();

    const settingsWritesBefore = methodCalls("settings.set").length;
    await clickExactText(disclosureCard(view)!, "暂不开启");
    expect(disclosureCard(view)).toBeNull();
    expect(methodCalls("skillSuggestion.ackOsDisclosure")).toHaveLength(0);

    // 技能页是条件渲染：切到自动化页会真正卸载 SkillsView，再切回必须保持折叠。
    await click(navButtonByTitle(view, "自动化"));
    expect(view.querySelector('[aria-label="自动技能发现状态"]')).toBeNull();
    await click(sidebarSkillsButton(view));
    await click(skillsFilterTab(view, "我的技能"));

    expect(disclosureCard(view)).toBeNull();
    expect(buttonWithText(statusBar(view), "开启系统级监测").disabled).toBe(false);
    // 折叠只是 UI 偏好：绝不代替用户确认披露，也不写设置。
    expect(methodCalls("skillSuggestion.ackOsDisclosure")).toHaveLength(0);
    expect(methodCalls("settings.set")).toHaveLength(settingsWritesBefore);
    expect(statusBar(view).getAttribute("data-os-state")).toBe("disclosure-required");
  });

  it("折叠偏好只活在本次 App 生命周期：新实例仍按宿主 disclosure-required 重新征询", async () => {
    backend.suggestions.osObserverStatus = { platform: "win32", state: "disclosure-required" };
    const first = await mountApp();
    await click(sidebarSkillsButton(first));
    await click(skillsFilterTab(first, "我的技能"));
    await clickExactText(disclosureCard(first)!, "暂不开启");
    expect(disclosureCard(first)).toBeNull();

    await unmountAll();
    const second = await mountApp();
    await click(sidebarSkillsButton(second));
    await click(skillsFilterTab(second, "我的技能"));
    expect(disclosureCard(second)).not.toBeNull();
    expect(methodCalls("skillSuggestion.ackOsDisclosure")).toHaveLength(0);
  });

  it("断连时「一键清空」与「重置过滤状态」禁用且零 RPC、零确认框", async () => {
    const { container } = await renderElement(
      <SkillsView
        initialTab="mine"
        suggestions={authoritative({ items: [makeSuggestion()], stateCorrupt: "state.json 解析失败" })}
        suggestionsUnavailable
      />,
    );
    await flush(4);

    const clear = buttonWithText(container, "一键清空");
    const reset = buttonWithText(container, "重置过滤状态");
    expect(clear.disabled).toBe(true);
    expect(reset.disabled).toBe(true);
    await click(clear);
    await click(reset);
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(methodCalls("skillSuggestion.clearPending")).toHaveLength(0);
    expect(methodCalls("skillSuggestion.resetFilters")).toHaveLength(0);
  });

  it("0 条待确认时「一键清空」禁用且不开「全部 0 条」确认框；有候选时恢复可用", async () => {
    const { container, rerender } = await renderElement(
      <SkillsView initialTab="mine" suggestions={authoritative({ items: [] })} />,
    );
    await flush(4);

    const clear = buttonWithText(container, "一键清空");
    expect(clear.disabled).toBe(true);
    await click(clear);
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(methodCalls("skillSuggestion.clearPending")).toHaveLength(0);

    await rerender(<SkillsView initialTab="mine" suggestions={authoritative({ items: [makeSuggestion()] })} />);
    expect(buttonWithText(container, "一键清空").disabled).toBe(false);
    await click(buttonWithText(container, "一键清空"));
    expect(getByRole(container, "dialog").textContent).toContain("全部 1 条");
  });
});

describe("B3 UIPI/UAC 文案的平台闸门", () => {
  it("SkillsView：darwin-active 不显示 Windows 专属 UIPI 文案，win32-active 仍显示", async () => {
    for (const [platform, expected] of [["darwin", false], ["win32", true]] as const) {
      const { container } = await renderElement(
        <SkillsView initialTab="mine" suggestions={authoritative({ osObserverStatus: { platform, state: "active" } })} />,
      );
      await flush(3);
      expect(statusBar(container).textContent!.includes("UIPI")).toBe(expected);
      await unmountAll();
    }
  });

  it("Settings：darwin 下即便 active/已确认披露也不显示 UIPI/UAC 文案", async () => {
    for (const state of ["active", "degraded"] as const) {
      backend.settings.os_observer_disclosure_acked = true;
      backend.suggestions.osObserverStatus = { platform: "darwin", state };
      const view = await mountSettingsAt("permissions");
      const box = view.querySelector<HTMLElement>(".skill-discovery-os-box");
      expect(box).not.toBeNull();
      expect(box!.textContent).not.toContain("UIPI");
      expect(box!.textContent).not.toContain("UAC");
      expect(confirmedAckUipiNote(view)).toBeUndefined();
      await unmountAll();
    }
  });
});

describe("B4 草稿生命周期同步 activeDraftSessionIds", () => {
  it("skill/confirm 起点与 skill/success、skill/notice 终态都刷新候选", async () => {
    backend.suggestions.items = [makeSuggestion()];
    const view = await mountApp();
    expect(view.querySelector(".skill-suggestion-dock")).not.toBeNull();

    backend.suggestions.activeDraftSessionIds = [MAIN_SESSION];
    const before = methodCalls("skillSuggestion.list").length;
    await emitWs({
      event: "skill/confirm",
      sessionId: MAIN_SESSION,
      card: { name: "draft-skill", description: "草稿", contentPreview: "1. 步骤" },
    });
    expect(methodCalls("skillSuggestion.list").length).toBeGreaterThan(before);
    expect(view.querySelector(".skill-suggestion-dock")).toBeNull();

    backend.suggestions.activeDraftSessionIds = [];
    await emitWs({ event: "skill/success", sessionId: MAIN_SESSION, draftId: "draft-1", name: "draft-skill", text: "已创建" });
    expect(view.querySelector(".skill-suggestion-dock")).not.toBeNull();

    backend.suggestions.activeDraftSessionIds = [MAIN_SESSION];
    await emitWs({ event: "skill/notice", sessionId: MAIN_SESSION, text: "已取消创建", terminal: "cancelled" });
    expect(view.querySelector(".skill-suggestion-dock")).toBeNull();
  });

  it("agent/confirm、agent/notice 与 agent/changed 同样刷新候选", async () => {
    backend.suggestions.items = [makeSuggestion()];
    const view = await mountApp();
    expect(view.querySelector(".skill-suggestion-dock")).not.toBeNull();

    backend.suggestions.activeDraftSessionIds = [MAIN_SESSION];
    await emitWs({ event: "agent/confirm", sessionId: MAIN_SESSION, card: agentConfirmCard() });
    expect(view.querySelector(".skill-suggestion-dock")).toBeNull();

    backend.suggestions.activeDraftSessionIds = [];
    await emitWs({ event: "agent/notice", sessionId: MAIN_SESSION, text: "已写入智能体 @report-helper。" });
    expect(view.querySelector(".skill-suggestion-dock")).not.toBeNull();

    backend.suggestions.activeDraftSessionIds = [MAIN_SESSION];
    await emitWs({ event: "agent/changed", slug: "report-helper" });
    expect(view.querySelector(".skill-suggestion-dock")).toBeNull();
  });
});

describe("B5 两处真实无守卫 RPC 的单调序号与卸载取消", () => {
  it("SkillsView 降级拉取：切页签后过期应答不覆盖更新的一次", async () => {
    const pending: Array<(value: unknown) => void> = [];
    backend.listResponse = () => new Promise((resolve) => { pending.push(resolve); });
    const { container } = await renderElement(<SkillsView initialTab="mine" />);
    await flush(3);
    expect(pending).toHaveLength(1);

    await click(skillsFilterTab(container, "技能中心"));
    await click(skillsFilterTab(container, "我的技能"));
    await flush(3);
    expect(pending).toHaveLength(2);

    const newer = authoritative({
      items: [makeSuggestion({ proposal: { ...makeSuggestion().proposal, name: "newer-skill" } })],
    });
    await act(async () => { pending[1]!(newer); });
    await flush(3);
    expect(container.textContent).toContain("newer-skill");

    const stale = authoritative({
      items: [makeSuggestion({ proposal: { ...makeSuggestion().proposal, name: "stale-skill" } })],
    });
    await act(async () => { pending[0]!(stale); });
    await flush(3);
    expect(container.textContent).toContain("newer-skill");
    expect(container.textContent).not.toContain("stale-skill");
  });

  it("Settings 权限分区：切走再切回后过期 list 应答不覆盖新值", async () => {
    const pending: Array<(value: unknown) => void> = [];
    backend.listResponse = () => new Promise((resolve) => { pending.push(resolve); });
    const controller = createMarketController();
    const { container, rerender } = await renderElement(
      <SettingsTestHarness controller={controller} section="permissions" />,
    );
    await flush(4);
    const firstIndex = pending.length - 1;
    expect(firstIndex).toBeGreaterThanOrEqual(0);

    await rerender(<SettingsTestHarness controller={controller} section="model" />);
    await rerender(<SettingsTestHarness controller={controller} section="permissions" />);
    await flush(4);
    const secondIndex = pending.length - 1;
    expect(secondIndex).toBeGreaterThan(firstIndex);

    await act(async () => {
      pending[secondIndex]!({ items: [], suppressedCount: 5, osObserverStatus: { platform: "darwin", state: "disabled" } });
    });
    await flush(3);
    expect(buttonWithText(container, "重置已忽略模式（当前已忽略 5 项）")).toBeDefined();

    await act(async () => {
      pending[firstIndex]!({ items: [], suppressedCount: 9, osObserverStatus: { platform: "darwin", state: "disabled" } });
    });
    await flush(3);
    expect(buttonWithText(container, "重置已忽略模式（当前已忽略 5 项）")).toBeDefined();
    expect(findButtonWithText(container, "重置已忽略模式（当前已忽略 9 项）")).toBeUndefined();
  });
});

describe("B6 乐观 OS 覆盖让位真实状态迁移", () => {
  it("真实源滞后时保留乐观 active；真实源迁移到 degraded 第三态即清除覆盖", async () => {
    backend.suggestions.osObserverStatus = { platform: "win32", state: "disclosure-required" };
    // ack 成功但 list 仍返回旧的 disclosure-required：乐观覆盖必须继续生效。
    backend.onAckOsDisclosure = () => ({ ok: true, osObserverStatus: { platform: "win32", state: "active" } });
    const { container } = await renderElement(<SkillsView initialTab="mine" />);
    await flush(5);
    await clickExactText(disclosureCard(container)!, "开启系统级监测");
    expect(statusBar(container).textContent).toContain("系统级操作监测运行中");
    expect(statusBar(container).textContent).toContain("UIPI");

    // 真实源迁移到既不等于乐观 active、也不等于覆盖前 disclosure-required 的第三态。
    backend.suggestions.osObserverStatus = { platform: "win32", state: "degraded", detail: "探针不可用" };
    await click(skillsFilterTab(container, "技能中心"));
    await click(skillsFilterTab(container, "我的技能"));
    await flush(5);

    const bar = statusBar(container);
    expect(bar.getAttribute("data-os-state")).toBe("degraded");
    expect(bar.textContent).toContain("系统级操作监测已降级");
    expect(bar.textContent).toContain("探针不可用");
    expect(bar.textContent).not.toContain("系统级操作监测运行中");
    expect(bar.textContent).not.toContain("UIPI");
  });
});

describe("B7 成功卡与建议卡互斥 + 已忽略计数口径", () => {
  it("成功卡展示期间压住下一张建议卡；前往我的技能后建议卡才回到停靠位", async () => {
    const first = makeSuggestion();
    const second = makeSuggestion({
      suggestionId: "77777777-7777-4777-8777-777777777777",
      proposal: { ...makeSuggestion().proposal, name: "next-pending-skill" },
    });
    backend.suggestions.items = [first, second];
    backend.onAccept = () => {
      backend.suggestions.items = [second];
      return { ok: true, name: first.proposal.name };
    };
    const view = await mountApp();
    expect(view.querySelector(".skill-suggestion-card")?.textContent).toContain(first.proposal.name);

    await clickExactText(view, "确认保存至本地");
    expect(view.querySelector(".skill-suggestion-success-dock")).not.toBeNull();
    expect(view.querySelector(".skill-suggestion-card")).toBeNull();
    expect(view.textContent).not.toContain("next-pending-skill");

    await clickExactText(view.querySelector(".skill-success-card")!, "前往我的技能");
    expect(view.querySelector(".skill-suggestion-success-dock")).toBeNull();
    expect(view.querySelector(".skill-suggestion-card")?.textContent).toContain("next-pending-skill");
  });

  it("「已忽略 N 项」明确只计永久抑制，与重置范围（含冷却期）区分", async () => {
    const { container, rerender } = await renderElement(
      <SkillsView initialTab="mine" suggestions={authoritative({ items: [], suppressedCount: 2 })} />,
    );
    await flush(3);
    expect(statusBar(container).textContent).toContain("已忽略 2 项（永久抑制，不含冷却期）");

    await rerender(<SkillsView initialTab="mine" suggestions={authoritative({ items: [], suppressedCount: 0 })} />);
    expect(statusBar(container).textContent).toContain("已忽略 0 项（永久抑制，不含冷却期）");
  });
});

describe("B8 UI 细节：状态 detail、Settings 损坏告警、侧栏角标可及名称", () => {
  it("SkillsView 常驻状态条带上 osObserverStatus.detail；无 detail 时不留空括号", async () => {
    const { container } = await renderElement(
      <SkillsView
        initialTab="mine"
        suggestions={authoritative({ osObserverStatus: { platform: "darwin", state: "degraded", detail: "辅助功能权限被撤销" } })}
      />,
    );
    await flush(3);
    expect(statusBar(container).textContent).toContain("系统级操作监测已降级");
    expect(statusBar(container).textContent).toContain("（辅助功能权限被撤销）");
    await unmountAll();

    const plain = await renderElement(
      <SkillsView initialTab="mine" suggestions={authoritative({ osObserverStatus: { platform: "darwin", state: "degraded" } })} />,
    );
    await flush(3);
    expect(statusBar(plain.container).textContent).toContain("系统级操作监测已降级：已回退为仅应用内监测");
    expect(statusBar(plain.container).textContent).not.toContain("（）");
  });

  it("Settings 权限分区展示 stateCorrupt 可操作告警，重置后消失；无损坏时不渲染告警", async () => {
    backend.suggestions.stateCorrupt = "state.json schemaVersion 必须为 1";
    backend.onResetFilters = () => {
      delete backend.suggestions.stateCorrupt;
      return { ok: true, recoveredFromCorrupt: true };
    };
    const view = await mountSettingsAt("permissions");
    const alert = queryByRole(view, "alert");
    expect(alert).not.toBeNull();
    expect(alert!.textContent).toContain("技能发现过滤状态异常：state.json schemaVersion 必须为 1");

    await clickExactText(alert!, "重置过滤状态");
    expect(methodCalls("skillSuggestion.resetFilters")).toHaveLength(1);
    expect(queryByRole(view, "alert")).toBeNull();
    await unmountAll();

    const clean = await mountSettingsAt("permissions");
    expect(queryByRole(clean, "alert")).toBeNull();
    expect(findButtonWithText(clean, "重置过滤状态")).toBeUndefined();
  });

  it("侧栏「技能中心」可及名称带上待确认计数（角标 aria-hidden 不再吞掉计数）", async () => {
    backend.suggestions.items = [
      makeSuggestion(),
      makeSuggestion({
        suggestionId: "88888888-8888-4888-8888-888888888888",
        proposal: { ...makeSuggestion().proposal, name: "second-pending" },
        sourceSessionId: OTHER_SESSION,
      }),
    ];
    const view = await mountApp();
    const navButton = sidebarSkillsButton(view);
    expect(navButton.getAttribute("aria-label")).toBe("技能中心（2 项待确认技能建议）");
    expect(navButton.querySelector(".nav-badge")?.getAttribute("aria-hidden")).toBe("true");

    // 折叠侧栏只剩红点：计数仍必须可从可及名称获知。
    await click(getByRole(view, "button", { name: "收起导航" }));
    const collapsed = sidebarSkillsButton(view);
    expect(collapsed.querySelector(".sidecar-badge")?.textContent).toBe("");
    expect(collapsed.getAttribute("aria-label")).toBe("技能中心（2 项待确认技能建议）");
    await unmountAll();

    backend.suggestions.items = [];
    const empty = await mountApp();
    expect(sidebarSkillsButton(empty).getAttribute("aria-label")).toBe("技能中心");
  });

  it("K3-I1 Settings 权限分区收到 skillDiscoverySignal 递增后自动刷新 OS 状态（permission-required -> active）", async () => {
    backend.suggestions.osObserverStatus = { platform: "darwin", state: "permission-required", detail: "need TCC" };
    const controller = createMarketController();
    const { rerender, container } = await renderElement(
      <SettingsTestHarness controller={controller} section="permissions" skillDiscoverySignal={0} />,
    );
    await flush(6);
    expect(container.querySelector(".skill-discovery-os-box")?.getAttribute("data-os-observer-state")).toBe("permission-required");
    expect(findButtonWithText(container, "前往系统设置授权")).toBeDefined();

    backend.suggestions.osObserverStatus = { platform: "darwin", state: "active" };
    await rerender(
      <SettingsTestHarness controller={controller} section="permissions" skillDiscoverySignal={1} />,
    );
    await flush(6);
    expect(container.querySelector(".skill-discovery-os-box")?.getAttribute("data-os-observer-state")).toBe("active");
    expect(findButtonWithText(container, "前往系统设置授权")).toBeUndefined();
  });

  it("K3-I1 App 收到 WS skill-suggestion/changed 后经 skillDiscoverySignal 实时刷新已打开的 Settings 权限分区 OS 状态", async () => {
    backend.suggestions.osObserverStatus = { platform: "darwin", state: "permission-required", detail: "need TCC" };
    const view = await mountApp();
    await clickExactText(view, "仅局域网");
    await flush(6);
    expect(view.querySelector(".skill-discovery-os-box")?.getAttribute("data-os-observer-state")).toBe("permission-required");
    expect(findButtonWithText(view, "前往系统设置授权")).toBeDefined();

    backend.suggestions.osObserverStatus = { platform: "darwin", state: "active" };
    await emitWs({ event: "skill-suggestion/changed", pendingCount: 0 });
    await flush(6);
    expect(view.querySelector(".skill-discovery-os-box")?.getAttribute("data-os-observer-state")).toBe("active");
    expect(findButtonWithText(view, "前往系统设置授权")).toBeUndefined();
  });
});

describe("B1/B8 styles.css 禁用态与长文本换行/成功语义色契约", () => {
  const blockOf = (selector: string): string => {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const match = new RegExp(`${escaped}\\s*\\{([^}]*)\\}`).exec(stylesCss);
    expect(match?.[1], `missing CSS block for ${selector}`).toBeDefined();
    return match![1]!;
  };

  it(".btn-dark:disabled / .filter-tab:disabled 与既有禁用口径一致（opacity .5 + cursor default）", () => {
    const disabled = blockOf(".btn-dark:disabled,\n.filter-tab:disabled");
    expect(disabled).toMatch(/opacity:\s*0\.5;/);
    expect(disabled).toMatch(/cursor:\s*default;/);
    // 既有禁用先例保持不变，新规则与它们同口径。
    expect(blockOf(".btn:disabled")).toMatch(/opacity:\s*0\.5;/);
    expect(blockOf(".skill-card-actions button:disabled")).toMatch(/cursor:\s*default;/);
  });

  it("建议卡标题/摘要/证据补 overflow-wrap:anywhere，正文 pre 既有的 anywhere 不得丢失", () => {
    for (const selector of [
      ".skill-suggestion-header strong",
      ".skill-suggestion-summary",
      ".skill-suggestion-evidence",
      ".skill-suggestion-body pre",
    ]) {
      expect(blockOf(selector)).toMatch(/overflow-wrap:\s*anywhere;/);
    }
  });

  it("停靠成功卡标题复位为成功语义色，不再继承确认卡的审批琥珀", () => {
    const dockTtl = blockOf(".skill-suggestion-success-dock .skill-success-card .ttl");
    expect(dockTtl).toMatch(/color:\s*var\(--success\);/);
    expect(dockTtl).not.toContain("--approval");
    // 确认卡标题仍是审批琥珀（未被顺手改动）。
    expect(blockOf(".skill-confirm-card .ttl,\n.skill-success-card .ttl")).toMatch(/color:\s*var\(--approval\);/);
  });
});
