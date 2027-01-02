// @vitest-environment jsdom
/**
 * Task 1：主设置弹层层级、0–2 条三栏分隔条隔离与列宽拖拽收尾回归测试。
 * 所有 RPC / WS / 样式注入 / pointer-capture / rect 辅助均限定在本文件内，
 * 不引入 @testing-library/react 或真实网络/进程依赖。
 * 注意：jsdom 的 computed visibility/pointer-events 与 mock releasePointerCapture
 * 不能替代真实浏览器 hit-test 验收（真实 hit-test 由后续 Task 4 覆盖）。
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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

const rpc = vi.mocked(rpcCall);
const stylesCss = readFileSync(resolve(import.meta.dirname, "../../src/client-huaanwork/styles.css"), "utf8");

const MAIN_SESSION = "huaanwork-0123456789abcdef";
const NEUTRAL_ROOT = "/tmp/app-settings-neutral";

const SHELL_RECT: DOMRect = {
  x: 0,
  y: 32,
  left: 0,
  top: 32,
  right: 1200,
  bottom: 840,
  width: 1200,
  height: 808,
  toJSON() {
    return this;
  },
};

function makeRpcMock(): (method: string) => Promise<unknown> {
  return async (method: string) => {
    switch (method) {
      case "auth.status":
        return { state: "logged-in", username: "tester" };
      case "status.get":
        return { ready: true };
      case "settings.get":
        return {
          models: [],
          active_model_id: "",
          theme: "system",
          allow_network: false,
          keep_awake: true,
          max_concurrent_turns: 3,
          skill_discovery_enabled: true,
          os_observer_disclosure_acked: false,
        };
      case "skillSuggestion.list":
        return {
          items: [],
          enabled: true,
          suppressedCount: 0,
          activeDraftSessionIds: [],
          osObserverStatus: { platform: "darwin", state: "disabled" },
        };
      case "session.new":
        return { sessionId: MAIN_SESSION, cwd: NEUTRAL_ROOT };
      case "session.list":
        return [];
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
      case "skill.mineList":
      case "skill.centerList":
        return { skills: [] };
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

function createPointerEvent(
  type: string,
  init: { pointerId: number; clientX?: number; clientY?: number; isPrimary?: boolean; pointerType?: string; button?: number },
): Event {
  if (typeof PointerEvent === "function") {
    return new PointerEvent(type, {
      bubbles: true,
      cancelable: true,
      pointerId: init.pointerId,
      clientX: init.clientX ?? 0,
      clientY: init.clientY ?? 0,
      isPrimary: init.isPrimary ?? true,
      pointerType: init.pointerType ?? "mouse",
      button: init.button ?? 0,
    });
  }
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: init.clientX ?? 0,
    clientY: init.clientY ?? 0,
    button: init.button ?? 0,
  });
  Object.defineProperties(event, {
    pointerId: { value: init.pointerId, configurable: true },
    isPrimary: { value: init.isPrimary ?? true, configurable: true },
    pointerType: { value: init.pointerType ?? "mouse", configurable: true },
  });
  return event;
}

type PointerCaptureController = {
  setSpy: ReturnType<typeof vi.fn<(this: Element, pointerId: number) => void>>;
  hasSpy: ReturnType<typeof vi.fn<(this: Element, pointerId: number) => boolean>>;
  releaseSpy: ReturnType<typeof vi.fn<(this: Element, pointerId: number) => void>>;
  dropCaptureAndDispatchLost: (element: Element, pointerId: number) => void;
  restore: () => void;
};

function installPointerCaptureMock(): PointerCaptureController {
  const captured = new WeakMap<Element, Set<number>>();
  const originalSet = Object.getOwnPropertyDescriptor(Element.prototype, "setPointerCapture");
  const originalHas = Object.getOwnPropertyDescriptor(Element.prototype, "hasPointerCapture");
  const originalRelease = Object.getOwnPropertyDescriptor(Element.prototype, "releasePointerCapture");

  const setSpy = vi.fn(function (this: Element, pointerId: number) {
    let ids = captured.get(this);
    if (!ids) {
      ids = new Set<number>();
      captured.set(this, ids);
    }
    ids.add(pointerId);
  });

  const hasSpy = vi.fn(function (this: Element, pointerId: number) {
    return captured.get(this)?.has(pointerId) ?? false;
  });

  const releaseSpy = vi.fn(function (this: Element, pointerId: number) {
    const ids = captured.get(this);
    if (!ids?.has(pointerId)) return;
    ids.delete(pointerId);
    this.dispatchEvent(createPointerEvent("lostpointercapture", { pointerId }));
  });

  Object.defineProperty(Element.prototype, "setPointerCapture", {
    configurable: true,
    writable: true,
    value: setSpy,
  });
  Object.defineProperty(Element.prototype, "hasPointerCapture", {
    configurable: true,
    writable: true,
    value: hasSpy,
  });
  Object.defineProperty(Element.prototype, "releasePointerCapture", {
    configurable: true,
    writable: true,
    value: releaseSpy,
  });

  return {
    setSpy,
    hasSpy,
    releaseSpy,
    dropCaptureAndDispatchLost(element: Element, pointerId: number) {
      // Per Pointer Events spec, capture is already cleared before lostpointercapture fires.
      captured.get(element)?.delete(pointerId);
      element.dispatchEvent(createPointerEvent("lostpointercapture", { pointerId }));
    },
    restore() {
      if (originalSet) Object.defineProperty(Element.prototype, "setPointerCapture", originalSet);
      else delete (Element.prototype as Partial<Element>).setPointerCapture;
      if (originalHas) Object.defineProperty(Element.prototype, "hasPointerCapture", originalHas);
      else delete (Element.prototype as Partial<Element>).hasPointerCapture;
      if (originalRelease) Object.defineProperty(Element.prototype, "releasePointerCapture", originalRelease);
      else delete (Element.prototype as Partial<Element>).releasePointerCapture;
    },
  };
}

function installShellRectMock(): () => void {
  const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "getBoundingClientRect");
  const baseGetRect = HTMLElement.prototype.getBoundingClientRect;
  Object.defineProperty(HTMLElement.prototype, "getBoundingClientRect", {
    configurable: true,
    writable: true,
    value(this: HTMLElement) {
      if (this.classList.contains("shell")) return SHELL_RECT;
      return typeof baseGetRect === "function" ? baseGetRect.call(this) : SHELL_RECT;
    },
  });
  return () => {
    if (original) Object.defineProperty(HTMLElement.prototype, "getBoundingClientRect", original);
    else delete (HTMLElement.prototype as Partial<HTMLElement>).getBoundingClientRect;
  };
}

async function flush(turns = 5): Promise<void> {
  for (let i = 0; i < turns; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

async function click(el: Element | null | undefined): Promise<void> {
  if (!el) throw new Error("click target missing");
  await act(async () => {
    (el as HTMLElement).click();
  });
  await flush(4);
}

async function dispatchKeyShortcut(init: { metaKey?: boolean; ctrlKey?: boolean; key: string }): Promise<void> {
  await act(async () => {
    window.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }));
  });
  await flush(4);
}

function normalize(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function buttonWithText(scope: ParentNode, text: string): HTMLButtonElement {
  const matches = Array.from(scope.querySelectorAll<HTMLButtonElement>("button")).filter(
    (button) => normalize(button.textContent ?? "") === text,
  );
  if (matches.length !== 1) throw new Error(`Expected 1 button "${text}", got ${matches.length}`);
  return matches[0]!;
}

function requireElement<T extends Element>(scope: ParentNode, selector: string): T {
  const found = scope.querySelector<T>(selector);
  if (!found) throw new Error(`Missing element matching ${selector}`);
  return found;
}

function dividerClasses(scope: ParentNode): string[] {
  return Array.from(scope.querySelectorAll<HTMLElement>(".col-divider")).map((el) =>
    el.classList.contains("col-divider-left") ? "col-divider-left" : "col-divider-right",
  );
}

function releaseCallsFor(controller: PointerCaptureController): Array<{ element: Element; pointerId: number }> {
  return controller.releaseSpy.mock.contexts.map((ctx, idx) => ({
    element: ctx,
    pointerId: controller.releaseSpy.mock.calls[idx]![0],
  }));
}

function assertDividerDragStopped(
  shell: HTMLDivElement,
  divider: HTMLDivElement,
  side: "left" | "right",
  pointerId: number,
  expectedWidth: number,
  controller: PointerCaptureController,
  expectedReleases: Array<{ element: Element; pointerId: number }>,
): void {
  const widthProp = side === "left" ? "--left-w" : "--right-w";
  expect(releaseCallsFor(controller)).toEqual(expectedReleases);
  expect(divider.hasPointerCapture(pointerId)).toBe(false);
  expect(shell.classList.contains("dragging")).toBe(false);
  expect(divider.classList.contains("on")).toBe(false);
  expect(shell.style.getPropertyValue(widthProp)).toBe(`${expectedWidth}px`);
  expect(side === "left" ? divider.style.left : divider.style.right).toBe(`${expectedWidth}px`);
}

let mounted: Array<{ root: Root; container: HTMLDivElement }> = [];
let styleEl: HTMLStyleElement | undefined;
let pointerCapture: PointerCaptureController | undefined;
let restoreShellRect: (() => void) | undefined;
let originalScrollIntoViewDescriptor: PropertyDescriptor | undefined;
let originalMatchMedia: PropertyDescriptor | undefined;
let originalConfirm: PropertyDescriptor | undefined;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  wsRegistry.handlers.clear();
  wsRegistry.exitHandlers.clear();
  rpc.mockReset();
  rpc.mockImplementation(makeRpcMock() as never);
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      throw new Error("real network fetch is forbidden in appSettings tests");
    }),
  );
  originalMatchMedia = Object.getOwnPropertyDescriptor(window, "matchMedia");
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
  originalScrollIntoViewDescriptor = Object.getOwnPropertyDescriptor(Element.prototype, "scrollIntoView");
  Object.defineProperty(Element.prototype, "scrollIntoView", {
    configurable: true,
    writable: true,
    value: vi.fn(),
  });
  originalConfirm = Object.getOwnPropertyDescriptor(window, "confirm");
  Object.defineProperty(window, "confirm", {
    writable: true,
    configurable: true,
    value: vi.fn(() => true),
  });
  styleEl = document.createElement("style");
  styleEl.textContent = stylesCss;
  document.head.append(styleEl);
  pointerCapture = installPointerCaptureMock();
  restoreShellRect = installShellRectMock();
});

afterEach(async () => {
  for (const entry of mounted.splice(0).reverse()) {
    await act(async () => {
      entry.root.unmount();
    });
    entry.container.remove();
  }
  restoreShellRect?.();
  restoreShellRect = undefined;
  pointerCapture?.restore();
  pointerCapture = undefined;
  styleEl?.remove();
  styleEl = undefined;
  if (originalScrollIntoViewDescriptor) {
    Object.defineProperty(Element.prototype, "scrollIntoView", originalScrollIntoViewDescriptor);
  } else {
    delete (Element.prototype as Partial<Element>).scrollIntoView;
  }
  originalScrollIntoViewDescriptor = undefined;
  if (originalMatchMedia) Object.defineProperty(window, "matchMedia", originalMatchMedia);
  else delete (window as Partial<Window>).matchMedia;
  originalMatchMedia = undefined;
  if (originalConfirm) Object.defineProperty(window, "confirm", originalConfirm);
  else delete (window as Partial<Window>).confirm;
  originalConfirm = undefined;
  wsRegistry.handlers.clear();
  wsRegistry.exitHandlers.clear();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

async function mountApp(): Promise<HTMLDivElement> {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  mounted.push({ root, container });
  await act(async () => {
    root.render(<App />);
  });
  await flush(8);
  return container;
}

describe("App 右侧边栏默认收纳与展开切换", () => {
  it("应用打开时右侧边栏默认收纳，点击切换按钮可展开与再次收起", async () => {
    const container = await mountApp();
    const shell = requireElement<HTMLDivElement>(container, ".shell");
    const navToggle = requireElement<HTMLButtonElement>(container, ".nav-toggle");
    const toggle = requireElement<HTMLButtonElement>(container, ".right-toggle");

    expect(navToggle.getAttribute("aria-label")).toBe("收起导航");
    expect(navToggle.getAttribute("title")).toBe("收起导航 ⌘B");
    expect(navToggle.querySelector("svg title")).toBeNull();
    expect(shell.classList.contains("right-collapsed")).toBe(true);
    expect(dividerClasses(container)).toEqual(["col-divider-left"]);
    expect(shell.style.getPropertyValue("--right-w")).toBe("360px");
    expect(toggle.getAttribute("aria-label")).toBe("展开面板");
    expect(toggle.getAttribute("title")).toBe("展开面板");
    expect(toggle.querySelector("svg title")).toBeNull();

    await click(toggle);
    expect(shell.classList.contains("right-collapsed")).toBe(false);
    expect(dividerClasses(container)).toEqual(["col-divider-left", "col-divider-right"]);
    expect(shell.style.getPropertyValue("--right-w")).toBe("360px");
    expect(toggle.getAttribute("aria-label")).toBe("收起面板");
    expect(toggle.getAttribute("title")).toBe("收起面板");

    await click(toggle);
    expect(shell.classList.contains("right-collapsed")).toBe(true);
    expect(dividerClasses(container)).toEqual(["col-divider-left"]);
    expect(toggle.getAttribute("aria-label")).toBe("展开面板");
    expect(toggle.getAttribute("title")).toBe("展开面板");
    await click(navToggle);
    expect(navToggle.getAttribute("aria-label")).toBe("展开导航");
    expect(navToggle.getAttribute("title")).toBe("展开导航 ⌘B");
    expect(navToggle.querySelector("svg title")).toBeNull();
    await click(navToggle);
    expect(navToggle.getAttribute("aria-label")).toBe("收起导航");
    expect(navToggle.getAttribute("title")).toBe("收起导航 ⌘B");
  });

  it("右栏展开状态仅本次会话有效，不持久化，重新挂载后回到默认收纳", async () => {
    const first = await mountApp();
    const firstShell = requireElement<HTMLDivElement>(first, ".shell");
    await click(requireElement(first, ".right-toggle"));
    expect(firstShell.classList.contains("right-collapsed")).toBe(false);

    const entry = mounted.pop()!;
    await act(async () => {
      entry.root.unmount();
    });
    entry.container.remove();

    const second = await mountApp();
    const secondShell = requireElement<HTMLDivElement>(second, ".shell");
    expect(secondShell.classList.contains("right-collapsed")).toBe(true);
    expect(dividerClasses(second)).toEqual(["col-divider-left"]);
  });
});

describe("App 主设置弹窗层级与分隔条隔离", () => {
  it.each([
    {
      label: "左右两条分隔条都在场",
      collapseLeft: false,
      collapseRight: false,
      expectedDividers: ["col-divider-left", "col-divider-right"],
    },
    {
      label: "仅左分隔条在场（右栏收起）",
      collapseLeft: false,
      collapseRight: true,
      expectedDividers: ["col-divider-left"],
    },
    {
      label: "仅右分隔条在场（左栏收起）",
      collapseLeft: true,
      collapseRight: false,
      expectedDividers: ["col-divider-right"],
    },
    {
      label: "无分隔条在场（左右栏均收起）",
      collapseLeft: true,
      collapseRight: true,
      expectedDividers: [],
    },
  ])("$label：打开设置时提升主设置层并隐藏全部在场分隔条，关闭后按原状态恢复", async ({
    collapseLeft,
    collapseRight,
    expectedDividers,
  }) => {
    const container = await mountApp();
    if (collapseLeft) await click(requireElement(container, ".nav-toggle"));
    if (!collapseRight) await click(requireElement(container, ".right-toggle"));

    const shell = requireElement<HTMLDivElement>(container, ".shell");
    expect(dividerClasses(container)).toEqual(expectedDividers);
    expect(shell.classList.contains("settings-open")).toBe(false);
    for (const divider of container.querySelectorAll<HTMLElement>(".col-divider")) {
      const style = window.getComputedStyle(divider);
      expect(style.visibility).not.toBe("hidden");
      expect(style.pointerEvents).not.toBe("none");
    }

    await dispatchKeyShortcut({ metaKey: true, key: "," });

    const overlay = requireElement<HTMLDivElement>(container, ".settings-main-overlay");
    expect(window.getComputedStyle(overlay).zIndex).toBe("30");
    expect(shell.classList.contains("settings-open")).toBe(true);

    const openDividers = Array.from(container.querySelectorAll<HTMLElement>(".col-divider"));
    expect(openDividers).toHaveLength(expectedDividers.length);
    for (const divider of openDividers) {
      const style = window.getComputedStyle(divider);
      expect(style.visibility).toBe("hidden");
      expect(style.pointerEvents).toBe("none");
    }

    await click(buttonWithText(overlay, "关闭"));

    expect(container.querySelector(".settings-main-overlay")).toBeNull();
    expect(shell.classList.contains("settings-open")).toBe(false);
    expect(dividerClasses(container)).toEqual(expectedDividers);
    for (const divider of container.querySelectorAll<HTMLElement>(".col-divider")) {
      const style = window.getComputedStyle(divider);
      expect(style.visibility).not.toBe("hidden");
      expect(style.pointerEvents).not.toBe("none");
    }
  });

  it("左栏拖拽被 ⌘, 打断时释放指针捕获、清理拖拽态并保留已调宽度", async () => {
    const container = await mountApp();
    const shell = requireElement<HTMLDivElement>(container, ".shell");
    const leftDivider = requireElement<HTMLDivElement>(container, ".col-divider-left");
    const pointerId = 11;

    await act(async () => {
      leftDivider.dispatchEvent(createPointerEvent("pointerdown", { pointerId, clientX: 240 }));
    });
    expect(leftDivider.hasPointerCapture(pointerId)).toBe(true);
    expect(shell.classList.contains("dragging")).toBe(true);
    expect(leftDivider.classList.contains("on")).toBe(true);

    await act(async () => {
      leftDivider.dispatchEvent(createPointerEvent("pointermove", { pointerId, clientX: 340 }));
    });
    expect(shell.style.getPropertyValue("--left-w")).toBe("340px");
    expect(leftDivider.style.left).toBe("340px");

    await dispatchKeyShortcut({ metaKey: true, key: "," });

    expect(container.querySelector(".settings-main-overlay")).not.toBeNull();
    assertDividerDragStopped(shell, leftDivider, "left", pointerId, 340, pointerCapture!, [
      { element: leftDivider, pointerId },
    ]);

    await act(async () => {
      leftDivider.dispatchEvent(createPointerEvent("pointermove", { pointerId, clientX: 460 }));
    });
    expect(shell.style.getPropertyValue("--left-w")).toBe("340px");
    expect(leftDivider.style.left).toBe("340px");
  });

  it("右栏拖拽被 Ctrl+, 打断时释放指针捕获、清理拖拽态并保留已调宽度", async () => {
    const container = await mountApp();
    await click(requireElement(container, ".right-toggle"));
    const shell = requireElement<HTMLDivElement>(container, ".shell");
    const rightDivider = requireElement<HTMLDivElement>(container, ".col-divider-right");
    const pointerId = 12;

    await act(async () => {
      rightDivider.dispatchEvent(createPointerEvent("pointerdown", { pointerId, clientX: 840 }));
    });
    expect(rightDivider.hasPointerCapture(pointerId)).toBe(true);
    expect(shell.classList.contains("dragging")).toBe(true);
    expect(rightDivider.classList.contains("on")).toBe(true);

    await act(async () => {
      rightDivider.dispatchEvent(createPointerEvent("pointermove", { pointerId, clientX: 760 }));
    });
    expect(shell.style.getPropertyValue("--right-w")).toBe("440px");
    expect(rightDivider.style.right).toBe("440px");

    await dispatchKeyShortcut({ ctrlKey: true, key: "," });

    expect(container.querySelector(".settings-main-overlay")).not.toBeNull();
    assertDividerDragStopped(shell, rightDivider, "right", pointerId, 440, pointerCapture!, [
      { element: rightDivider, pointerId },
    ]);

    await act(async () => {
      rightDivider.dispatchEvent(createPointerEvent("pointermove", { pointerId, clientX: 600 }));
    });
    expect(shell.style.getPropertyValue("--right-w")).toBe("440px");
    expect(rightDivider.style.right).toBe("440px");
  });

  it("拖拽中通过普通 openSettings() 入口（仅局域网芯片）打开设置同样完成完整收尾", async () => {
    const container = await mountApp();
    const shell = requireElement<HTMLDivElement>(container, ".shell");
    const leftDivider = requireElement<HTMLDivElement>(container, ".col-divider-left");
    const pointerId = 13;

    await act(async () => {
      leftDivider.dispatchEvent(createPointerEvent("pointerdown", { pointerId, clientX: 240 }));
      leftDivider.dispatchEvent(createPointerEvent("pointermove", { pointerId, clientX: 320 }));
    });
    expect(shell.style.getPropertyValue("--left-w")).toBe("320px");
    expect(shell.classList.contains("dragging")).toBe(true);
    expect(leftDivider.classList.contains("on")).toBe(true);

    await click(buttonWithText(container, "仅局域网"));

    expect(container.querySelector(".settings-main-overlay")).not.toBeNull();
    assertDividerDragStopped(shell, leftDivider, "left", pointerId, 320, pointerCapture!, [
      { element: leftDivider, pointerId },
    ]);

    await act(async () => {
      leftDivider.dispatchEvent(createPointerEvent("pointermove", { pointerId, clientX: 480 }));
    });
    expect(shell.style.getPropertyValue("--left-w")).toBe("320px");
    expect(leftDivider.style.left).toBe("320px");
  });

  it("未在拖拽中打开设置不抛错且不调用 releasePointerCapture", async () => {
    const container = await mountApp();

    await dispatchKeyShortcut({ metaKey: true, key: "," });

    expect(container.querySelector(".settings-main-overlay")).not.toBeNull();
    expect(pointerCapture?.releaseSpy).not.toHaveBeenCalled();
  });

  it("直接收到 lostpointercapture 时结束拖拽且不再重复调用 releasePointerCapture", async () => {
    const container = await mountApp();
    const shell = requireElement<HTMLDivElement>(container, ".shell");
    const leftDivider = requireElement<HTMLDivElement>(container, ".col-divider-left");
    const pointerId = 14;

    await act(async () => {
      leftDivider.dispatchEvent(createPointerEvent("pointerdown", { pointerId, clientX: 240 }));
      leftDivider.dispatchEvent(createPointerEvent("pointermove", { pointerId, clientX: 330 }));
    });
    expect(shell.style.getPropertyValue("--left-w")).toBe("330px");

    await act(async () => {
      pointerCapture!.dropCaptureAndDispatchLost(leftDivider, pointerId);
    });

    assertDividerDragStopped(shell, leftDivider, "left", pointerId, 330, pointerCapture!, []);

    await act(async () => {
      leftDivider.dispatchEvent(createPointerEvent("pointermove", { pointerId, clientX: 450 }));
    });
    expect(shell.style.getPropertyValue("--left-w")).toBe("330px");
  });

  it("非当前 pointerId 的 pointermove/pointerup 被忽略，不影响进行中的拖拽", async () => {
    const container = await mountApp();
    const shell = requireElement<HTMLDivElement>(container, ".shell");
    const leftDivider = requireElement<HTMLDivElement>(container, ".col-divider-left");

    await act(async () => {
      leftDivider.dispatchEvent(createPointerEvent("pointerdown", { pointerId: 15, clientX: 240 }));
      leftDivider.dispatchEvent(createPointerEvent("pointermove", { pointerId: 15, clientX: 300 }));
    });
    await act(async () => {
      leftDivider.dispatchEvent(createPointerEvent("pointermove", { pointerId: 99, clientX: 500 }));
      leftDivider.dispatchEvent(createPointerEvent("pointerup", { pointerId: 99, clientX: 500 }));
    });

    expect(shell.style.getPropertyValue("--left-w")).toBe("300px");
    expect(shell.classList.contains("dragging")).toBe(true);
    expect(leftDivider.hasPointerCapture(15)).toBe(true);
    expect(pointerCapture?.releaseSpy).not.toHaveBeenCalled();

    await act(async () => {
      leftDivider.dispatchEvent(createPointerEvent("pointermove", { pointerId: 15, clientX: 360 }));
      leftDivider.dispatchEvent(createPointerEvent("pointerup", { pointerId: 15, clientX: 360 }));
    });
    assertDividerDragStopped(shell, leftDivider, "left", 15, 360, pointerCapture!, [
      { element: leftDivider, pointerId: 15 },
    ]);
  });

  it.each([
    {
      label: "左栏拖拽中经 ⌘B 收起左栏",
      side: "left" as const,
      pointerId: 16,
      startX: 240,
      moveX: 340,
      expectedWidth: 340,
      collapse: async () => {
        await dispatchKeyShortcut({ metaKey: true, key: "b" });
      },
    },
    {
      label: "右栏拖拽中收起右栏",
      side: "right" as const,
      pointerId: 17,
      startX: 840,
      moveX: 760,
      expectedWidth: 440,
      collapse: async (container: HTMLDivElement) => {
        await click(requireElement(container, ".right-toggle"));
      },
    },
  ])("$label 时通过 useLayoutEffect 释放指针捕获并结束拖拽态", async ({
    side,
    pointerId,
    startX,
    moveX,
    expectedWidth,
    collapse,
  }) => {
    const container = await mountApp();
    if (side === "right") await click(requireElement(container, ".right-toggle"));
    const shell = requireElement<HTMLDivElement>(container, ".shell");
    const divider = requireElement<HTMLDivElement>(container, side === "left" ? ".col-divider-left" : ".col-divider-right");

    await act(async () => {
      divider.dispatchEvent(createPointerEvent("pointerdown", { pointerId, clientX: startX }));
      divider.dispatchEvent(createPointerEvent("pointermove", { pointerId, clientX: moveX }));
    });
    expect(shell.classList.contains("dragging")).toBe(true);
    expect(shell.style.getPropertyValue(side === "left" ? "--left-w" : "--right-w")).toBe(`${expectedWidth}px`);

    await collapse(container);

    expect(releaseCallsFor(pointerCapture!)).toEqual([{ element: divider, pointerId }]);
    expect(divider.hasPointerCapture(pointerId)).toBe(false);
    expect(shell.classList.contains("dragging")).toBe(false);
    expect(shell.style.getPropertyValue(side === "left" ? "--left-w" : "--right-w")).toBe(`${expectedWidth}px`);

    await act(async () => {
      divider.dispatchEvent(createPointerEvent("pointermove", { pointerId, clientX: startX + 200 }));
    });
    expect(shell.style.getPropertyValue(side === "left" ? "--left-w" : "--right-w")).toBe(`${expectedWidth}px`);
  });

  it("设置已打开时 startColumnDrag 直接返回，不建立捕获也不进入拖拽态", async () => {
    const container = await mountApp();
    const shell = requireElement<HTMLDivElement>(container, ".shell");
    const leftDivider = requireElement<HTMLDivElement>(container, ".col-divider-left");

    await dispatchKeyShortcut({ metaKey: true, key: "," });
    expect(container.querySelector(".settings-main-overlay")).not.toBeNull();

    await act(async () => {
      leftDivider.dispatchEvent(createPointerEvent("pointerdown", { pointerId: 18, clientX: 240 }));
      leftDivider.dispatchEvent(createPointerEvent("pointermove", { pointerId: 18, clientX: 360 }));
    });

    expect(pointerCapture?.setSpy).not.toHaveBeenCalled();
    expect(pointerCapture?.releaseSpy).not.toHaveBeenCalled();
    expect(shell.classList.contains("dragging")).toBe(false);
    expect(leftDivider.classList.contains("on")).toBe(false);
    expect(shell.style.getPropertyValue("--left-w")).toBe("240px");
  });

  it("第二个指针接管拖拽前先结束并释放上一个指针会话", async () => {
    const container = await mountApp();
    await click(requireElement(container, ".right-toggle"));
    const shell = requireElement<HTMLDivElement>(container, ".shell");
    const leftDivider = requireElement<HTMLDivElement>(container, ".col-divider-left");
    const rightDivider = requireElement<HTMLDivElement>(container, ".col-divider-right");

    await act(async () => {
      leftDivider.dispatchEvent(createPointerEvent("pointerdown", { pointerId: 21, clientX: 240 }));
      leftDivider.dispatchEvent(createPointerEvent("pointermove", { pointerId: 21, clientX: 310 }));
    });
    expect(shell.style.getPropertyValue("--left-w")).toBe("310px");

    await act(async () => {
      rightDivider.dispatchEvent(createPointerEvent("pointerdown", { pointerId: 22, clientX: 840 }));
    });

    expect(releaseCallsFor(pointerCapture!)).toEqual([{ element: leftDivider, pointerId: 21 }]);
    expect(leftDivider.hasPointerCapture(21)).toBe(false);
    expect(leftDivider.classList.contains("on")).toBe(false);
    expect(rightDivider.hasPointerCapture(22)).toBe(true);
    expect(rightDivider.classList.contains("on")).toBe(true);
    expect(shell.classList.contains("dragging")).toBe(true);

    await act(async () => {
      leftDivider.dispatchEvent(createPointerEvent("pointermove", { pointerId: 21, clientX: 460 }));
      rightDivider.dispatchEvent(createPointerEvent("pointermove", { pointerId: 22, clientX: 780 }));
    });
    expect(shell.style.getPropertyValue("--left-w")).toBe("310px");
    expect(shell.style.getPropertyValue("--right-w")).toBe("420px");
  });

  it("组件卸载时清理进行中的拖拽并释放指针捕获", async () => {
    const container = await mountApp();
    const leftDivider = requireElement<HTMLDivElement>(container, ".col-divider-left");

    await act(async () => {
      leftDivider.dispatchEvent(createPointerEvent("pointerdown", { pointerId: 31, clientX: 240 }));
    });
    expect(leftDivider.hasPointerCapture(31)).toBe(true);

    const entry = mounted.pop()!;
    await act(async () => {
      entry.root.unmount();
    });
    entry.container.remove();

    expect(releaseCallsFor(pointerCapture!)).toEqual([{ element: leftDivider, pointerId: 31 }]);
    expect(leftDivider.hasPointerCapture(31)).toBe(false);
  });

  it("startColumnDrag 忽略次要按键与非主指针，不建立捕获也不改变列宽", async () => {
    const container = await mountApp();
    const shell = requireElement<HTMLDivElement>(container, ".shell");
    const leftDivider = requireElement<HTMLDivElement>(container, ".col-divider-left");

    await act(async () => {
      leftDivider.dispatchEvent(createPointerEvent("pointerdown", { pointerId: 51, clientX: 240, button: 2 }));
      leftDivider.dispatchEvent(createPointerEvent("pointermove", { pointerId: 51, clientX: 360 }));
      leftDivider.dispatchEvent(createPointerEvent("pointerdown", { pointerId: 52, clientX: 240, isPrimary: false }));
      leftDivider.dispatchEvent(createPointerEvent("pointermove", { pointerId: 52, clientX: 360 }));
    });

    expect(pointerCapture?.setSpy).not.toHaveBeenCalled();
    expect(pointerCapture?.releaseSpy).not.toHaveBeenCalled();
    expect(shell.classList.contains("dragging")).toBe(false);
    expect(leftDivider.classList.contains("on")).toBe(false);
    expect(shell.style.getPropertyValue("--left-w")).toBe("240px");
  });

  it("setPointerCapture 抛错时回滚拖拽状态且不残留捕获", async () => {
    const container = await mountApp();
    const shell = requireElement<HTMLDivElement>(container, ".shell");
    const leftDivider = requireElement<HTMLDivElement>(container, ".col-divider-left");
    pointerCapture!.setSpy.mockImplementationOnce(() => {
      throw new Error("capture failed");
    });

    await act(async () => {
      leftDivider.dispatchEvent(createPointerEvent("pointerdown", { pointerId: 41, clientX: 240 }));
    });

    expect(shell.classList.contains("dragging")).toBe(false);
    expect(leftDivider.classList.contains("on")).toBe(false);
    expect(leftDivider.hasPointerCapture(41)).toBe(false);
    expect(pointerCapture?.releaseSpy).not.toHaveBeenCalled();

    await act(async () => {
      leftDivider.dispatchEvent(createPointerEvent("pointermove", { pointerId: 41, clientX: 400 }));
    });
    expect(shell.style.getPropertyValue("--left-w")).toBe("240px");
  });
});
