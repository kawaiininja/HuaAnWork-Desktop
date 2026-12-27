// @vitest-environment jsdom
import { act, createElement } from "react";
import type { ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useChatScrollFollow } from "../../src/client-huaanwork/logic/chatScroll.ts";

let root: Root | undefined;
let container: HTMLDivElement | undefined;
let scrollSpy: ReturnType<typeof vi.fn>;

function Harness({
  revision,
  tab,
  text,
  hasContent = true,
  chatVisible = true,
  keepMountedWhenHidden = false,
}: {
  revision: number;
  tab: string;
  text: string;
  hasContent?: boolean;
  chatVisible?: boolean;
  keepMountedWhenHidden?: boolean;
}): ReactElement {
  const { chatEndRef, onChatLogScroll, scrollToBottomNow } = useChatScrollFollow({
    contentRevision: revision, activeTab: tab, hasContent, chatVisible,
  });
  if (!chatVisible && !keepMountedWhenHidden) return createElement("div", { className: "other-view" }, "away");
  return createElement("div", { className: "chat-log", onScroll: onChatLogScroll }, [
    createElement("div", { key: "content" }, text),
    createElement("div", { key: "end", ref: chatEndRef }),
    createElement("button", { key: "send", onClick: scrollToBottomNow }, "send"),
  ]);
}

async function mountHarness(revision: number, tab = "t1", text = "第一条"): Promise<HTMLElement> {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => { root!.render(createElement(Harness, { revision, tab, text, chatVisible: true })); });
  const log = container.querySelector<HTMLElement>(".chat-log")!;
  Object.defineProperty(log, "scrollHeight", { configurable: true, value: 300 });
  Object.defineProperty(log, "clientHeight", { configurable: true, value: 100 });
  log.scrollTop = 200;
  scrollSpy.mockClear(); // 挂载期切标签 effect 的一次无条件滚动不计入断言
  return log;
}

async function rerender(
  revision: number,
  tab = "t1",
  text = "更长的一条",
  hasContent = true,
  chatVisible = true,
  keepMountedWhenHidden = false,
): Promise<void> {
  await act(async () => {
    root!.render(createElement(Harness, { revision, tab, text, hasContent, chatVisible, keepMountedWhenHidden }));
  });
}

function scroll(log: HTMLElement, scrollTop: number): void {
  log.scrollTop = scrollTop;
  log.dispatchEvent(new Event("scroll", { bubbles: true }));
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  scrollSpy = vi.fn();
  Element.prototype.scrollIntoView = scrollSpy as never;
});

afterEach(async () => {
  await act(async () => { root?.unmount(); });
  root = undefined;
  container?.remove();
  container = undefined;
  vi.unstubAllGlobals();
  delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
});

it("pinned follow survives a single >48px append without re-measuring distance (R4-I8)", async () => {
  const log = await mountHarness(1);
  // 内容单次长高 200px（>48）：没有用户滚动事件，粘底 ref 不被误判。
  log.scrollTop = 0;
  await rerender(2);
  expect(scrollSpy).toHaveBeenCalledTimes(1);
});

it("scrolled-up reader is not yanked by streaming increments", async () => {
  const log = await mountHarness(1);
  scroll(log, 0); // 300-0-100=200 > 48 → 用户上滚
  await rerender(2);
  expect(scrollSpy).not.toHaveBeenCalled();
});

it("scrolling back within 48px resumes following", async () => {
  const log = await mountHarness(1);
  scroll(log, 0);
  await rerender(2);
  scroll(log, 260); // 300-260-100=-60 ≤ 48 → 恢复粘底
  await rerender(3);
  expect(scrollSpy).toHaveBeenCalledTimes(1);
});

it("pure toggles and group collapse never scroll: same revision, even when height shrinks", async () => {
  const log = await mountHarness(1);
  await rerender(1, "t1", "开合旧思考后的重渲染");
  expect(scrollSpy).not.toHaveBeenCalled();
  Object.defineProperty(log, "scrollHeight", { configurable: true, value: 120 });
  await rerender(1, "t1", "过程组收拢后骤减");
  expect(scrollSpy).not.toHaveBeenCalled();
});

it("tab switch scrolls unconditionally and resets pin", async () => {
  const log = await mountHarness(1);
  scroll(log, 0);
  await rerender(2, "t2");
  expect(scrollSpy).toHaveBeenCalledTimes(1);
  await rerender(3, "t2");
  expect(scrollSpy).toHaveBeenCalledTimes(2);
});

it("send force-scroll resets pin so the next increment follows", async () => {
  const log = await mountHarness(1);
  scroll(log, 0);
  const send = container!.querySelector<HTMLButtonElement>("button")!;
  await act(async () => { send.click(); });
  expect(scrollSpy).toHaveBeenCalledTimes(1);
  await rerender(2);
  expect(scrollSpy).toHaveBeenCalledTimes(2);
});

it("switching to an empty tab resets pin without scrolling so the next append follows", async () => {
  const log = await mountHarness(1);
  scroll(log, 0);
  await rerender(1, "t2", "", false);
  expect(scrollSpy).not.toHaveBeenCalled();
  await rerender(2, "t2", "新消息", true);
  expect(scrollSpy).toHaveBeenCalledTimes(1);
});

it("scrolled-up reader ignores multiple revision bumps before tab switch resets pin", async () => {
  const log = await mountHarness(1);
  scroll(log, 0);
  await rerender(2, "t1", "增量一");
  await rerender(3, "t1", "增量二");
  await rerender(4, "t1", "增量三");
  expect(scrollSpy).not.toHaveBeenCalled();
  await rerender(4, "t2", "目标标签");
  expect(scrollSpy).toHaveBeenCalledTimes(1);
});

it("returning to chat view remounts log, scrolls to end, and resets pin for later increments", async () => {
  const log = await mountHarness(1);
  scroll(log, 0);
  await rerender(1, "t1", "离开对话视图", true, false);
  expect(scrollSpy).not.toHaveBeenCalled();
  await rerender(1, "t1", "回到对话视图", true, true);
  expect(scrollSpy).toHaveBeenCalledTimes(1);
  expect(scrollSpy).toHaveBeenLastCalledWith({ block: "end" });
  await rerender(2, "t1", "新消息", true, true);
  expect(scrollSpy).toHaveBeenCalledTimes(2);
});

it("switching activeTab while chatVisible is false does not call scrollIntoView", async () => {
  await mountHarness(1);
  await rerender(1, "t1", "隐藏", true, false, true);
  expect(scrollSpy).not.toHaveBeenCalled();
  await rerender(1, "t2", "隐藏中切换标签", true, false, true);
  expect(scrollSpy).not.toHaveBeenCalled();
});
