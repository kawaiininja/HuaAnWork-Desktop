// @vitest-environment jsdom
import { act, createElement } from "react";
import type { ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import ProcessGroup from "../../src/client-huaanwork/ProcessGroup.tsx";
import { projectToolPanels, type ToolPanelItem } from "../../src/client-huaanwork/logic/toolPanel.ts";
import { groupProcessRows } from "../../src/client-huaanwork/logic/processGroup.ts";

let root: Root | undefined;
let container: HTMLDivElement | undefined;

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
  vi.unstubAllGlobals();
});

function groupFixture() {
  const items: ToolPanelItem[] = [
    { id: 1, kind: "user" },
    { id: 2, kind: "thinking", thought: "想", roundKey: 10 },
    { id: 3, kind: "tool", card: { key: "k", name: "read", status: "end", hasResult: true, output: "ok", roundKey: 10 } },
  ];
  const toolRows = projectToolPanels(items, { contentItems: items, connectionLost: false, turnFinalByUserId: { 1: true } });
  const mainRows = groupProcessRows(toolRows, { items, connectionLost: false, turnFinalByUserId: { 1: true } });
  const group = mainRows.find((row) => row.kind === "process-group");
  if (group?.kind !== "process-group") throw new Error("expected group");
  return group;
}

it("renders a collapsed summary row and mounts children on expand", async () => {
  const group = groupFixture();
  const toggles: string[] = [];
  const view = await mount(createElement(ProcessGroup, {
    groupAnchorId: group.groupAnchorId,
    title: group.title,
    expanded: false,
    run: group.run,
    totalTools: group.totalTools,
    onToggleGroup: (next) => toggles.push(next),
    onToggleThinking: () => undefined,
    onToggleToolPanel: () => undefined,
  }));
  const section = view.querySelector<HTMLElement>(".process-group")!;
  expect(section.getAttribute("data-group-anchor-id")).toBe("2");
  expect(section.getAttribute("data-step-count")).toBe("2");
  expect(section.getAttribute("data-tool-count")).toBe("1");
  const button = view.querySelector<HTMLButtonElement>(".process-group-toggle")!;
  expect(button.getAttribute("aria-expanded")).toBe("false");
  expect(button.getAttribute("aria-controls")).toBeNull();
  expect(button.textContent).toContain("思考 1 次 · 读取 1 个文件");
  expect(view.querySelector(".process-group-body")).toBeNull();
  await act(async () => { button.click(); });
  expect(toggles).toEqual(["expand"]);
});

it("expanded group mounts thinking and tool children with rail body and unique ids", async () => {
  const group = groupFixture();
  const view = await mount(createElement(ProcessGroup, {
    groupAnchorId: group.groupAnchorId,
    title: group.title,
    expanded: true,
    run: group.run,
    totalTools: group.totalTools,
    onToggleGroup: () => undefined,
    onToggleThinking: () => undefined,
    onToggleToolPanel: () => undefined,
  }));
  const body = view.querySelector<HTMLElement>(".process-group-body")!;
  expect(body.id).toBeTruthy();
  expect(view.querySelector(".process-group-toggle")?.getAttribute("aria-controls")).toBe(body.id);
  expect(body.querySelectorAll(".thinking-panel")).toHaveLength(1);
  expect(body.querySelectorAll(".tool-panel")).toHaveLength(1);
});

it("virtual thinking rows use the :think key and anchor, toggling the original assistant id", async () => {
  const items: ToolPanelItem[] = [
    { id: 1, kind: "user" },
    { id: 2, kind: "tool", card: { key: "k", name: "read", status: "end", hasResult: true, output: "ok", roundKey: 10 } },
    { id: 3, kind: "assistant", text: "<think>收尾</think>答案", roundKey: 10 },
  ];
  const toolRows = projectToolPanels(items, { contentItems: items, connectionLost: false, turnFinalByUserId: { 1: true } });
  const mainRows = groupProcessRows(toolRows, { items, connectionLost: false, turnFinalByUserId: { 1: true } });
  const group = mainRows.find((row) => row.kind === "process-group");
  if (group?.kind !== "process-group") throw new Error("expected group");
  const toggled: number[] = [];
  const view = await mount(createElement(ProcessGroup, {
    groupAnchorId: group.groupAnchorId,
    title: group.title,
    expanded: true,
    run: group.run,
    totalTools: group.totalTools,
    onToggleGroup: () => undefined,
    onToggleThinking: (itemId) => toggled.push(itemId),
    onToggleToolPanel: () => undefined,
  }));
  const virtual = view.querySelector<HTMLElement>('[data-anchor-id="3:think"]');
  expect(virtual).not.toBeNull();
  const button = virtual!.querySelector<HTMLButtonElement>("button.thinking-disclosure")!;
  await act(async () => { button.click(); });
  expect(toggled).toEqual([3]);
});

it("clicking an expanded group toggle emits collapse and nested tool panels forward onToggleToolPanel", async () => {
  const group = groupFixture();
  const groupToggles: string[] = [];
  const toolToggles: Array<[number, string]> = [];
  const view = await mount(createElement(ProcessGroup, {
    groupAnchorId: group.groupAnchorId,
    title: group.title,
    expanded: true,
    run: group.run,
    totalTools: group.totalTools,
    onToggleGroup: (next) => groupToggles.push(next),
    onToggleThinking: () => undefined,
    onToggleToolPanel: (anchorId, next) => toolToggles.push([anchorId, next]),
  }));
  const groupBtn = view.querySelector<HTMLButtonElement>(".process-group-toggle")!;
  await act(async () => { groupBtn.click(); });
  expect(groupToggles).toEqual(["collapse"]);
  const toolBtn = view.querySelector<HTMLButtonElement>(".tool-panel-title")!;
  await act(async () => { toolBtn.click(); });
  expect(toolToggles).toEqual([[3, "expand"]]);
});

it("virtual thinking row with userToggled expand mounts its nested thinking body expanded", async () => {
  const items: ToolPanelItem[] = [
    { id: 1, kind: "user" },
    { id: 2, kind: "tool", card: { key: "k", name: "read", status: "end", hasResult: true, output: "ok", roundKey: 10 } },
    { id: 3, kind: "assistant", text: "<think>展开的收尾</think>答案", roundKey: 10, userToggled: "expand" },
  ];
  const toolRows = projectToolPanels(items, { contentItems: items, connectionLost: false, turnFinalByUserId: { 1: true } });
  const mainRows = groupProcessRows(toolRows, { items, connectionLost: false, turnFinalByUserId: { 1: true } });
  const group = mainRows.find((row) => row.kind === "process-group");
  if (group?.kind !== "process-group") throw new Error("expected group");
  const view = await mount(createElement(ProcessGroup, {
    groupAnchorId: group.groupAnchorId,
    title: group.title,
    expanded: group.expanded,
    run: group.run,
    totalTools: group.totalTools,
    onToggleGroup: () => undefined,
    onToggleThinking: () => undefined,
    onToggleToolPanel: () => undefined,
  }));
  expect(group.expanded).toBe(true);
  const virtual = view.querySelector<HTMLElement>('[data-anchor-id="3:think"]')!;
  expect(virtual.querySelector("button.thinking-disclosure")?.getAttribute("aria-expanded")).toBe("true");
  expect(virtual.querySelector(".thinking-body")?.textContent).toBe("展开的收尾");
});

it("renders an assistant-only inline think item row with its own id and toggle handler", async () => {
  const items: ToolPanelItem[] = [
    { id: 1, kind: "user" },
    { id: 2, kind: "tool", card: { key: "k", name: "read", status: "end", hasResult: true, output: "ok", roundKey: 10 } },
    { id: 3, kind: "assistant", text: "<think>仅思考</think>", roundKey: 10 },
  ];
  const toolRows = projectToolPanels(items, { contentItems: items, connectionLost: false, turnFinalByUserId: { 1: true } });
  const mainRows = groupProcessRows(toolRows, { items, connectionLost: false, turnFinalByUserId: { 1: true } });
  const group = mainRows.find((row) => row.kind === "process-group");
  if (group?.kind !== "process-group") throw new Error("expected group");
  const toggled: Array<[number, string]> = [];
  const view = await mount(createElement(ProcessGroup, {
    groupAnchorId: group.groupAnchorId,
    title: group.title,
    expanded: true,
    run: group.run,
    totalTools: group.totalTools,
    onToggleGroup: () => undefined,
    onToggleThinking: (itemId, next) => toggled.push([itemId, next]),
    onToggleToolPanel: () => undefined,
  }));
  const panel = view.querySelector<HTMLElement>('[data-anchor-id="3"]')!;
  expect(panel).not.toBeNull();
  const button = panel.querySelector<HTMLButtonElement>("button.thinking-disclosure")!;
  await act(async () => { button.click(); });
  expect(toggled).toEqual([[3, "expand"]]);
});
