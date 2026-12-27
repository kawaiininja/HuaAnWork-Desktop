// @vitest-environment jsdom
import { act, createElement } from "react";
import type { ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import HistoryDetailPane, { type SessionLogView } from "../../src/client-huaanwork/HistoryDetailPane.tsx";
import type { SessionDetailRecord } from "../../src/client-huaanwork/rpc-types.ts";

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

function viewOf(records: SessionDetailRecord[]): SessionLogView {
  return { sessionId: "s1", title: "历史", log: "", records, cwd: "/repo" };
}

const RECORDS: SessionDetailRecord[] = [
  { kind: "user", time: 1, text: "问" },
  { kind: "thinking", time: 2, text: "想" },
  { kind: "tool-call", time: 3, name: "read", callId: "r1", args: '{"file_path":"/repo/src/a.ts"}' },
  { kind: "tool-result", time: 4, callId: "r1", isError: false, text: "内容" },
  { kind: "tool-call", time: 5, name: "bash", callId: "b1", command: "sleep 20" },
  { kind: "tool-result", time: 6, callId: "b1", isError: true, text: "synthetic english", synthetic: "interrupted" },
  { kind: "tool-call", time: 7, name: "grep", callId: "g1" },
  { kind: "tool-result", time: 8, callId: "g1", isError: true, text: "hidden body", synthetic: "hidden" },
  // 无 callId 待办：今日不记计数器，快照独立渲染，不吸收后续结果（I-5）。
  { kind: "tool-call", time: 9, name: "todo_write", todos: [{ content: "核对", status: "pending" }] },
  // 非法 todo_write 参数：覆盖「历史待办无法解析」提示（M-3）。
  { kind: "tool-call", time: 9.5, name: "todo_write", args: '{"todos":"bad"}' },
  { kind: "tool-call", time: 10, name: "result_present", callId: "p1" },
  { kind: "tool-result", time: 11, callId: "p1", isError: true, text: "artifact-write-failed" },
  { kind: "tool-result", time: 12, callId: "orphan", isError: false, text: "孤儿成功正文" },
];

async function mountPane(): Promise<HTMLDivElement> {
  return mount(createElement(HistoryDetailPane, {
    view: viewOf(RECORDS), busy: false, onResume: () => undefined, onClose: () => undefined,
  }));
}

it("thinking renders collapsed with ghost disclosure; tool rows pair and expand once", async () => {
  const view = await mountPane();
  const thinking = view.querySelector<HTMLButtonElement>(".thinking-panel .thinking-disclosure")!;
  expect(thinking.getAttribute("aria-expanded")).toBe("false");
  const panels = [...view.querySelectorAll<HTMLElement>(".session-detail .tool-panel")];
  expect(panels).toHaveLength(4);
  const read = panels.find((panel) => panel.querySelector(".tool-summary-primary")?.textContent === "a.ts")!;
  const title = read.querySelector<HTMLButtonElement>(".tool-panel-title")!;
  expect(title.getAttribute("aria-expanded")).toBe("false");
  expect(title.getAttribute("aria-controls")).toBeNull();
  await act(async () => { title.click(); });
  const body = read.querySelector<HTMLElement>(".tool-panel-body")!;
  expect(body.id).not.toBe("");
  expect(title.getAttribute("aria-controls")).toBe(body.id);
  expect(read.textContent).toContain("参数 · read");
  expect(read.textContent).toContain("内容");
  expect(read.querySelector(".tool-panel-entry-title")).toBeNull();
});

it("interrupted and resultMissing stay honest, never red failed; result_present failure note exact", async () => {
  const view = await mountPane();
  const interrupted = [...view.querySelectorAll<HTMLElement>(".tool-panel")].find((panel) => panel.classList.contains("tool-panel-interrupted"))!;
  expect(interrupted.querySelector(".tool-status-word")?.textContent).toBe("已中断");
  expect(interrupted.classList.contains("tool-panel-failed")).toBe(false);
  await act(async () => { interrupted.querySelector<HTMLButtonElement>(".tool-panel-title")!.click(); });
  expect(interrupted.textContent).toContain("已中断");
  expect(interrupted.textContent).not.toContain("synthetic english");
  const missing = [...view.querySelectorAll<HTMLElement>(".tool-panel")].find((panel) => panel.classList.contains("tool-panel-resultMissing"))!;
  expect(missing.classList.contains("tool-panel-failed")).toBe(false);
  await act(async () => { missing.querySelector<HTMLButtonElement>(".tool-panel-title")!.click(); });
  expect(missing.textContent).toContain("未记录参数");
  expect(missing.textContent).toContain("历史记录未保存结果");
  expect(view.textContent).toContain("结果页提交失败");
  expect(view.textContent).not.toContain("artifact-write-failed");
});

it("no-callId todo snapshot and hidden result never cross-contaminate (I-5)", async () => {
  const view = await mountPane();
  expect(view.querySelector(".todo-card")?.textContent).toContain("核对");
  expect(view.textContent).toContain("历史待办无法解析");
  expect(view.textContent).not.toContain("hidden body");
  const missing = [...view.querySelectorAll<HTMLElement>(".tool-panel")].find((panel) => panel.classList.contains("tool-panel-resultMissing"))!;
  await act(async () => { missing.querySelector<HTMLButtonElement>(".tool-panel-title")!.click(); });
  expect(missing.textContent).toContain("历史记录未保存结果");
  expect(missing.textContent).not.toContain("hidden body");
  // result_present 失败提示只出现一次，且不与待办快照串位。
  expect(view.textContent?.match(/结果页提交失败/g)).toHaveLength(1);
});

it("real orphan results survive as independent read-only rows", async () => {
  const view = await mountPane();
  const orphan = [...view.querySelectorAll<HTMLElement>(".tool-panel")].find((panel) => panel.querySelector(".tool-board-title")?.textContent === "工具结果")!;
  expect(orphan).toBeTruthy();
  const title = orphan.querySelector<HTMLButtonElement>(".tool-panel-title")!;
  expect(title.getAttribute("aria-controls")).toBeNull();
  await act(async () => { title.click(); });
  const body = orphan.querySelector<HTMLElement>(".tool-panel-body")!;
  expect(body.id).not.toBe("");
  expect(title.getAttribute("aria-controls")).toBe(body.id);
  expect(orphan.textContent).toContain("孤儿成功正文");
});

it("duplicate-ms orphan results with identical callId and length do not collide on React keys", async () => {
  const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
  try {
    const sameMs: SessionDetailRecord[] = [
      { kind: "tool-result", time: 1, callId: "dup", isError: false, text: "aa" },
      { kind: "tool-result", time: 1, callId: "dup", isError: false, text: "bb" },
    ];
    const dup = await mount(createElement(HistoryDetailPane, {
      view: viewOf(sameMs), busy: false, onResume: () => undefined, onClose: () => undefined,
    }));
    const orphanPanels = [...dup.querySelectorAll<HTMLElement>(".tool-panel")];
    expect(orphanPanels).toHaveLength(2);
    for (const panel of orphanPanels) {
      await act(async () => { panel.querySelector<HTMLButtonElement>(".tool-panel-title")!.click(); });
    }
    expect(orphanPanels[0]!.textContent).toContain("aa");
    expect(orphanPanels[1]!.textContent).toContain("bb");
    expect(consoleError.mock.calls.flat().join(" ")).not.toMatch(/same key|duplicate/i);
  } finally {
    consoleError.mockRestore();
  }
});

it("assistant inline thinking deduplicates only against non-blank same-round prior thinking", async () => {
  const sameRound = await mount(createElement(HistoryDetailPane, {
    view: viewOf([
      { kind: "thinking", time: 1, text: "先想", roundKey: 10 },
      { kind: "assistant", time: 2, text: "<think>重复</think>答1", roundKey: 10 },
    ]),
    busy: false, onResume: () => undefined, onClose: () => undefined,
  }));
  const samePanels = [...sameRound.querySelectorAll<HTMLElement>(".thinking-panel")];
  expect(samePanels).toHaveLength(1);
  await act(async () => { samePanels[0]!.querySelector<HTMLButtonElement>(".thinking-disclosure")!.click(); });
  expect(samePanels[0]!.textContent).toContain("先想");
  expect(samePanels[0]!.textContent).not.toContain("重复");
  expect(sameRound.querySelector(".detail-assistant")?.textContent).toContain("答1");
});

it("assistant inline thinking renders when prior thinking roundKey mismatches", async () => {
  const view = await mount(createElement(HistoryDetailPane, {
    view: viewOf([
      { kind: "thinking", time: 1, text: "第一轮", roundKey: 10 },
      { kind: "assistant", time: 2, text: "<think>第二轮</think>答2", roundKey: 20 },
    ]),
    busy: false, onResume: () => undefined, onClose: () => undefined,
  }));
  const panels = [...view.querySelectorAll<HTMLElement>(".thinking-panel")];
  expect(panels).toHaveLength(2);
  for (const panel of panels) {
    await act(async () => { panel.querySelector<HTMLButtonElement>(".thinking-disclosure")!.click(); });
  }
  expect(panels[0]!.textContent).toContain("第一轮");
  expect(panels[1]!.textContent).toContain("第二轮");
});

it("blank standalone thinking is skipped and does not suppress assistant inline thinking", async () => {
  const view = await mount(createElement(HistoryDetailPane, {
    view: viewOf([
      { kind: "thinking", time: 1, text: "   " },
      { kind: "assistant", time: 2, text: "<think>保留</think>答3" },
    ]),
    busy: false, onResume: () => undefined, onClose: () => undefined,
  }));
  const panels = [...view.querySelectorAll<HTMLElement>(".thinking-panel")];
  expect(panels).toHaveLength(1);
  await act(async () => { panels[0]!.querySelector<HTMLButtonElement>(".thinking-disclosure")!.click(); });
  expect(panels[0]!.textContent).toContain("保留");
  expect(view.querySelector(".detail-assistant")?.textContent).toContain("答3");
});

it("empty-visible assistant with suppressed inline thinking renders no bubble", async () => {
  const view = await mount(createElement(HistoryDetailPane, {
    view: viewOf([
      { kind: "thinking", time: 1, text: "独立思考", roundKey: 10 },
      { kind: "assistant", time: 2, text: "<think>被抑制</think>   ", roundKey: 10 },
    ]),
    busy: false, onResume: () => undefined, onClose: () => undefined,
  }));
  expect(view.querySelectorAll(".thinking-panel")).toHaveLength(1);
  expect(view.querySelector(".detail-assistant")).toBeNull();
});

it("real failed truncated paired tool call shows failure state, truncated aria-label, and empty-output fallback", async () => {
  const view = await mount(createElement(HistoryDetailPane, {
    view: viewOf([
      { kind: "tool-call", time: 1, name: "bash", callId: "f1", command: "exit 1" },
      { kind: "tool-result", time: 2, callId: "f1", isError: true, text: "", truncated: true },
    ]),
    busy: false, onResume: () => undefined, onClose: () => undefined,
  }));
  const panel = view.querySelector<HTMLElement>(".tool-panel")!;
  expect(panel.classList.contains("tool-panel-failed")).toBe(true);
  expect(panel.querySelector(".tool-status-word")?.textContent).toBe("失败");
  expect(panel.querySelector(".badge")?.textContent).toBe("已截断");
  const title = panel.querySelector<HTMLButtonElement>(".tool-panel-title")!;
  expect(title.getAttribute("aria-label")).toMatch(/^失败 · .* · 已截断$/);
  await act(async () => { title.click(); });
  expect(panel.textContent).toContain("未记录参数");
  expect(panel.textContent).toContain("无输出");
});

it("real failed truncated orphan result shows failure state, truncated badge, and exact aria-label", async () => {
  const view = await mount(createElement(HistoryDetailPane, {
    view: viewOf([
      { kind: "tool-result", time: 1, callId: "of1", isError: true, text: "boom", truncated: true },
    ]),
    busy: false, onResume: () => undefined, onClose: () => undefined,
  }));
  const panel = view.querySelector<HTMLElement>(".tool-panel")!;
  expect(panel.classList.contains("tool-panel-failed")).toBe(true);
  expect(panel.querySelector(".tool-status-word")?.textContent).toBe("失败");
  expect(panel.querySelector(".badge")?.textContent).toBe("已截断");
  const title = panel.querySelector<HTMLButtonElement>(".tool-panel-title")!;
  expect(title.getAttribute("aria-label")).toBe("失败 · 工具结果 · 已截断");
  await act(async () => { title.click(); });
  expect(panel.textContent).toContain("boom");
});

it("uses summaryFields for truncated unparseable write args in read-only history detail", async () => {
  const view = await mount(createElement(HistoryDetailPane, {
    view: viewOf([
      {
        kind: "tool-call",
        time: 1,
        name: "write",
        callId: "w-trunc",
        args: `{"content":"${"x".repeat(200)}…`,
        summaryFields: { path: "/repo/src/deep/App.tsx" },
      },
      { kind: "tool-result", time: 2, callId: "w-trunc", isError: false, text: "ok" },
    ]),
    busy: false, onResume: () => undefined, onClose: () => undefined,
  }));
  const panel = view.querySelector<HTMLElement>(".tool-panel")!;
  expect(panel.querySelector(".tool-summary-primary")?.textContent).toBe("App.tsx");
  expect(panel.querySelector(".tool-summary-secondary")?.textContent).toBe("src/deep");
  expect(panel.querySelector<HTMLButtonElement>(".tool-panel-title")?.getAttribute("aria-label")).toBe("修改 App.tsx · src/deep");
});
