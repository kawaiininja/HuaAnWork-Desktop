// @vitest-environment jsdom
import { act, createElement } from "react";
import type { ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { ThinkingPanel } from "../../src/client-huaanwork/ThinkingPanel.tsx";

let root: Root | undefined;
let container: HTMLDivElement | undefined;
let originalClipboardDescriptor: PropertyDescriptor | undefined;

async function mount(element: ReactElement): Promise<HTMLDivElement> {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => { root!.render(element); });
  return container;
}

afterEach(async () => {
  await act(async () => { root?.unmount(); });
  root = undefined;
  container?.remove();
  container = undefined;
  if (originalClipboardDescriptor !== undefined) {
    Object.defineProperty(navigator, "clipboard", originalClipboardDescriptor);
    originalClipboardDescriptor = undefined;
  } else {
    delete (navigator as { clipboard?: unknown }).clipboard;
  }
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("collapsed live panel shows denoised preview, no copy button, no aria-controls", async () => {
  const view = await mount(createElement(ThinkingPanel, { thought: "第一行\n第二行\n正在输出", live: true, userToggled: "collapse" }));
  const button = view.querySelector<HTMLButtonElement>("button.thinking-disclosure")!;
  expect(button.getAttribute("aria-expanded")).toBe("false");
  expect(button.getAttribute("aria-controls")).toBeNull();
  expect(view.querySelector(".thinking-preview")?.textContent).toContain("第二行");
  expect(view.textContent).not.toContain("复制");
  expect(view.querySelector(".thinking-body")).toBeNull();
  expect(view.querySelector(".thinking-panel-live")).not.toBeNull();
});

it("expanded panel mounts a unique useId body, copy button gives 已复制 feedback", async () => {
  vi.useFakeTimers();
  const writeText = vi.fn(async () => undefined);
  originalClipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  const view = await mount(createElement(ThinkingPanel, { thought: "全文", live: false }));
  const button = view.querySelector<HTMLButtonElement>("button.thinking-disclosure")!;
  await act(async () => { button.click(); });
  const body = view.querySelector<HTMLElement>(".thinking-body-wrap")!;
  expect(body.id).toBeTruthy();
  expect(button.getAttribute("aria-controls")).toBe(body.id);
  const copy = view.querySelector<HTMLButtonElement>(".thinking-copy-btn")!;
  expect(copy.textContent).toBe("复制");
  await act(async () => { copy.click(); });
  expect(writeText).toHaveBeenCalledWith("全文");
  expect(view.querySelector(".thinking-copy-btn")?.textContent).toBe("已复制");
  await act(async () => { vi.advanceTimersByTime(1500); });
  expect(view.querySelector(".thinking-copy-btn")?.textContent).toBe("复制");
});

it("two panels never share a body id; interrupted defaults collapsed but manual expand wins (I-2)", async () => {
  const view = await mount(createElement("div", null, [
    createElement(ThinkingPanel, { key: "a", thought: "甲", live: false }),
    createElement(ThinkingPanel, { key: "b", thought: "乙", live: false, interrupted: true }),
  ]));
  const buttons = [...view.querySelectorAll<HTMLButtonElement>("button.thinking-disclosure")];
  // 默认收起（中断只决定默认态）；徽标在折叠态可见。
  expect(buttons[0]!.getAttribute("aria-expanded")).toBe("false");
  expect(buttons[1]!.getAttribute("aria-expanded")).toBe("false");
  expect(view.textContent).toContain("已中断");
  await act(async () => { buttons[0]!.click(); buttons[1]!.click(); });
  // 手动优先（规格 §4.3）：中断行同样可以展开，徽标仍在。
  expect(buttons[0]!.getAttribute("aria-expanded")).toBe("true");
  expect(buttons[1]!.getAttribute("aria-expanded")).toBe("true");
  expect(view.textContent).toContain("已中断");
  const ids = [...view.querySelectorAll<HTMLElement>(".thinking-body-wrap")].map((node) => node.id);
  expect(ids).toHaveLength(2);
  expect(new Set(ids).size).toBe(2);
});

it("live body follows scroll only while pinned; never calls scrollIntoView", async () => {
  const view = await mount(createElement(ThinkingPanel, { thought: "第一段", live: true }));
  const pre = view.querySelector<HTMLPreElement>(".thinking-body")!;
  Object.defineProperty(pre, "scrollHeight", { configurable: true, value: 300 });
  Object.defineProperty(pre, "clientHeight", { configurable: true, value: 100 });
  const scrollIntoView = vi.fn();
  pre.scrollIntoView = scrollIntoView;
  await act(async () => { root!.render(createElement(ThinkingPanel, { thought: "第一段\n第二段", live: true })); });
  expect(pre.scrollTop).toBe(300);
  pre.scrollTop = 0;
  await act(async () => { pre.dispatchEvent(new Event("scroll", { bubbles: true })); });
  await act(async () => { root!.render(createElement(ThinkingPanel, { thought: "第一段\n第二段\n第三段", live: true })); });
  expect(pre.scrollTop, "scrolled-up reader is not yanked").toBe(0);
  expect(scrollIntoView).not.toHaveBeenCalled();
  pre.scrollTop = 290;
  await act(async () => { pre.dispatchEvent(new Event("scroll", { bubbles: true })); });
  await act(async () => { root!.render(createElement(ThinkingPanel, { thought: "第一段\n第二段\n第三段\n第四段", live: true })); });
  expect(pre.scrollTop, "back within 24px resumes following").toBe(300);
});
