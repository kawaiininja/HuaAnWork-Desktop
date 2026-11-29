// @vitest-environment jsdom
/**
 * 对话挂载、引用芯片与右侧引用预览（M1-3 Task 8）。
 *
 * 覆盖：空标签（已有 `sessionId`）改选不写会话默认表、有对话后立即写、回合进行中提示下一条
 * 生效；首条发送冻结 `kbIds`、会话默认表未知时不显式清空；排队项取消 / queue-fail 回滚；
 * 引用条挂在该用户回合最后一条可见助手气泡下（未开始与无锚点历史不挂）；早到的
 * `knowledge/citation` 进入早到缓冲、`knowledge/changed` 不被会话门丢掉；预览与 Artifact /
 * 附件预览互斥；切片成功路径的目标片/相邻片、`stale`/`sourceUnavailable`/`searchMode` 与
 * `knowledge.reveal({ kbId, docId })`；`version-mismatch` / `kb-removed` / `chunk-missing` /
 * `file-missing` 回落摘录；wiki `versionMismatch` 的「查看最新知识视图」不带 `expectedSha256`。
 *
 * App 很大，界面行为按仓库既有做法拆成两类证据：导出的纯函数/组件直接用真实数据驱动，
 * App 接线只钉调用点与订阅顺序（`artifactWindow.spec.ts` / `appWiring.spec.ts` 同款）。
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../../src/client-huaanwork/api.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/client-huaanwork/api.ts")>();
  return { ...actual, rpcCall: vi.fn() };
});

import { rpcCall } from "../../src/client-huaanwork/api.ts";
import {
  KnowledgeCitationBar,
  KnowledgeCitationPreview,
  KnowledgeMountChip,
  citationBarAnchors,
  citationChipLabel,
  executeKnowledgeMountSet,
  kbIdsForSend,
  kbPickWithSelection,
  knowledgeMountAction,
  pruneKbIdsToLive,
  resolveTabKbIds,
  restoreQueuedKbPick,
  sameKbIds,
  withTabPreview,
  type QueuedModelOwner,
} from "../../src/client-huaanwork/App.tsx";
import {
  buildSessionSendParams,
  takeEarlyPendingEvents,
} from "../../src/client-huaanwork/logic/sessionChannel.ts";
import type { RpcEvent } from "../../src/client-huaanwork/rpc-types.ts";
import { toolDescription } from "../../src/client-huaanwork/logic/toolPanel.ts";
import type { ResultAttachmentFile } from "../../src/client-huaanwork/logic/runResultAttachments.ts";
import type {
  KnowledgeBaseSummaryWire,
  KnowledgeChunkCitationWire,
  KnowledgeWikiCitationWire,
} from "../../src/client-huaanwork/rpc-types.ts";

const APP_SOURCE = readFileSync(join(process.cwd(), "src/client-huaanwork", "App.tsx"), "utf8");

function appSourceSection(startMarker: string, endMarker: string): string {
  const start = APP_SOURCE.indexOf(startMarker);
  const end = APP_SOURCE.indexOf(endMarker);
  expect(start, `missing start marker: ${startMarker}`).toBeGreaterThanOrEqual(0);
  expect(end, `missing or misplaced end marker: ${endMarker}`).toBeGreaterThan(start);
  return APP_SOURCE.slice(start, end);
}

vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);

type RpcStub = (method: string, params?: unknown) => Promise<unknown>;
const rpcMock = rpcCall as unknown as {
  mockImplementation: (fn: RpcStub) => void;
  mockReset: () => void;
  mock: { calls: unknown[][] };
};

function stubRpc(handlers: Record<string, (params?: unknown) => unknown>): void {
  rpcMock.mockImplementation(async (method, params) => {
    const handler = handlers[method];
    if (handler === undefined) throw new Error(`unexpected rpc: ${method}`);
    return handler(params);
  });
}

function callsOf(method: string): unknown[][] {
  return rpcMock.mock.calls.filter((call) => call[0] === method).map((call) => call.slice(1));
}

function chunkCitation(overrides: Partial<KnowledgeChunkCitationWire> = {}): KnowledgeChunkCitationWire {
  return {
    kind: "chunk",
    clientMessageId: "cm-1",
    kbId: "kb-1",
    kbName: "产品知识库",
    docId: "doc-1",
    relPath: "docs/report.md",
    sha256: "aaa",
    extractConfigHash: "cfg",
    ordinal: 2,
    locator: { kind: "line", startLine: 10, endLine: 20 },
    excerpt: "保存时的摘录：收入同比增长 12%。",
    searchMode: "hybrid",
    stale: false,
    sourceUnavailable: false,
    ...overrides,
  };
}

function wikiCitation(overrides: Partial<KnowledgeWikiCitationWire> = {}): KnowledgeWikiCitationWire {
  return {
    kind: "wiki",
    clientMessageId: "cm-1",
    kbId: "kb-1",
    kbName: "产品知识库",
    wikiPath: "docs/report.md",
    wikiSha256: "w1",
    title: "安全报告",
    excerpt: "保存时的 Wiki 摘录：安全基线。",
    sourceUnavailable: false,
    ...overrides,
  };
}

function knowledgeBase(overrides: Partial<KnowledgeBaseSummaryWire> = {}): KnowledgeBaseSummaryWire {
  return {
    id: "kb-1",
    name: "产品知识库",
    sourceDir: "/Users/test/knowledge",
    autoOrganize: true,
    watchPaused: false,
    createdAt: "2026-11-01T00:00:00.000Z",
    phase: "watching",
    stats: {
      totalDocs: 12,
      indexedDocs: 12,
      partialDocs: 0,
      skippedDocs: 0,
      errorDocs: 0,
      pendingOrganizeDocs: 0,
      failedOrganizeDocs: 0,
      totalChunks: 40,
    },
    ...overrides,
  };
}

let root: Root | undefined;
let container: HTMLDivElement | undefined;

async function flush(rounds = 5): Promise<void> {
  for (let index = 0; index < rounds; index += 1) {
    await act(async () => {
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 0);
      });
    });
  }
}

async function mount(element: ReactElement): Promise<HTMLDivElement> {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(element);
  });
  await flush();
  return container;
}

async function rerender(element: ReactElement): Promise<void> {
  await act(async () => {
    root!.render(element);
  });
  await flush();
}

afterEach(async () => {
  await act(async () => {
    root?.unmount();
  });
  root = undefined;
  container?.remove();
  container = undefined;
  rpcMock.mockReset();
});

function buttonByText(scope: HTMLElement, text: string): HTMLButtonElement | undefined {
  return [...scope.querySelectorAll("button")].find((button) => (button.textContent ?? "").includes(text));
}

describe("挂载选择何时落盘", () => {
  it("空标签已有 sessionId 时只留在本地，不写会话默认表", () => {
    expect(knowledgeMountAction({ items: [], sessionId: "s-empty" }, false)).toEqual({ kind: "local" });
    expect(knowledgeMountAction(undefined, false)).toEqual({ kind: "local" });
  });

  it("有对话后改选立即写会话默认表，回合进行中提示下一条生效", () => {
    expect(knowledgeMountAction({ items: [{ kind: "user" }], sessionId: "s-1" }, false)).toEqual({
      kind: "session",
      sessionId: "s-1",
      nextTurnNotice: false,
    });
    expect(knowledgeMountAction({ items: [{ kind: "assistant" }], sessionId: "s-1" }, true)).toEqual({
      kind: "session",
      sessionId: "s-1",
      nextTurnNotice: true,
    });
  });

  it("标签选择优先于会话默认表；本地显式空列表也是选择", () => {
    const tab = { id: "t1", sessionId: "s-1" };
    expect(resolveTabKbIds({}, { "s-1": ["kb-1"] }, tab)).toEqual(["kb-1"]);
    expect(resolveTabKbIds({ t1: ["kb-2"] }, { "s-1": ["kb-1"] }, tab)).toEqual(["kb-2"]);
    expect(resolveTabKbIds({ t1: [] }, { "s-1": ["kb-1"] }, tab)).toEqual([]);
    expect(resolveTabKbIds({}, {}, { id: "t2" })).toEqual([]);
  });

  it("首条发送冻结 kbIds；会话默认表未知时不显式清空", () => {
    expect(kbIdsForSend({}, {}, { id: "t1", sessionId: "s-1" })).toBeUndefined();
    expect(kbIdsForSend({}, { "s-1": ["kb-1"] }, { id: "t1", sessionId: "s-1" })).toEqual(["kb-1"]);
    expect(kbIdsForSend({ t1: ["kb-2"] }, {}, { id: "t1", sessionId: "s-1" })).toEqual(["kb-2"]);
    expect(kbIdsForSend({ t1: [] }, { "s-1": ["kb-1"] }, { id: "t1", sessionId: "s-1" })).toEqual([]);
  });

  it("buildSessionSendParams 只在给出选择时携带 kbIds", () => {
    const withKb = buildSessionSendParams({
      text: "解释这份报告",
      tabId: "t1",
      clientMessageId: "cm-1",
      userItemId: 1,
      sessionId: "s-1",
      kbIds: ["kb-1", "kb-2"],
    });
    expect(withKb.kbIds).toEqual(["kb-1", "kb-2"]);
    const withoutKb = buildSessionSendParams({
      text: "解释这份报告",
      tabId: "t1",
      clientMessageId: "cm-1",
      userItemId: 1,
      sessionId: "s-1",
    });
    expect("kbIds" in withoutKb).toBe(false);
  });

  it("选择写入是集合比较：同一组库不制造新的状态", () => {
    const picks = { t1: ["kb-1", "kb-2"] };
    expect(sameKbIds(["kb-2", "kb-1"], ["kb-1", "kb-2"])).toBe(true);
    expect(kbPickWithSelection(picks, "t1", ["kb-2", "kb-1"])).toBe(picks);
    expect(kbPickWithSelection(picks, "t1", ["kb-1"])).toEqual({ t1: ["kb-1"] });
  });

  it("写会话默认表前与实时目录求交：已删除的库不复活", () => {
    expect(pruneKbIdsToLive(["kb-1", "kb-gone"], [{ id: "kb-1" }])).toEqual(["kb-1"]);
    expect(pruneKbIdsToLive([], [{ id: "kb-1" }])).toEqual([]);
    expect(pruneKbIdsToLive(["kb-1"], [])).toEqual([]);
  });
});

describe("排队项取消与失败回滚", () => {
  function ownersWith(entries: Array<[string, QueuedModelOwner]>): ReadonlyMap<string, QueuedModelOwner> {
    return new Map(entries);
  }

  it("回到发送前的落点：没有本地记录时删除键，芯片回落会话默认表", () => {
    const owners = ownersWith([["q1", { tabId: "t1", userId: 1, kbIds: ["kb-1"] }]]);
    expect(restoreQueuedKbPick({ t1: ["kb-1"] }, owners, "q1")).toEqual({});
  });

  it("还原发送前的本地选择", () => {
    const owners = ownersWith([
      ["q1", { tabId: "t1", userId: 1, kbIds: ["kb-1"], previousKbPick: ["kb-0"] }],
    ]);
    expect(restoreQueuedKbPick({ t1: ["kb-1"] }, owners, "q1")).toEqual({ t1: ["kb-0"] });
  });

  it("用户在等待期间改过选择或后面还有排队项时不覆盖新状态", () => {
    const owners = ownersWith([["q1", { tabId: "t1", userId: 1, kbIds: ["kb-1"] }]]);
    expect(restoreQueuedKbPick({ t1: ["kb-1", "kb-2"] }, owners, "q1")).toEqual({ t1: ["kb-1", "kb-2"] });
    const later = ownersWith([
      ["q1", { tabId: "t1", userId: 1, kbIds: ["kb-1"] }],
      ["q2", { tabId: "t1", userId: 2, kbIds: ["kb-9"] }],
    ]);
    expect(restoreQueuedKbPick({ t1: ["kb-1"] }, later, "q1")).toEqual({ t1: ["kb-1"] });
    // 没有冻结快照（发送时没有显式选择）的排队项不回滚任何东西。
    expect(restoreQueuedKbPick({ t1: ["kb-1"] }, ownersWith([["q3", { tabId: "t1", userId: 3 }]]), "q3")).toEqual({
      t1: ["kb-1"],
    });
  });

  it("App 的取消与 queue-fail 都走同一回滚，关标签清掉记录", () => {
    const rollback = appSourceSection("function rollbackQueuedModelPick", "function beginQueuedTurn");
    expect(rollback).toContain("restoreQueuedKbPick");
    expect(APP_SOURCE).toContain("setKbPickByTab((prev) => restoreQueuedKbPick(prev, owners, queueItemId))");
    const prune = appSourceSection("function pruneTabBookkeeping", "function pendingSendOfTab");
    expect(prune).toContain("delete next[tabId];");
    expect(prune).toContain("knowledgeMountSeqByTabRef.current.delete(tabId);");
  });

  it("changeKnowledgeMount 用按标签序号守卫并递增 session epoch，防并发覆写或误回滚 (I-10b)", async () => {
    const slow1 = deferred<void>();
    const slow2 = deferred<void>();
    let seq = 0;
    let mounts: Readonly<Record<string, readonly string[]>> = { "s-1": [] };
    let picks: Readonly<Record<string, readonly string[]>> = { "t-1": ["kb-1"] };
    let notice: { tabId: string; text: string } | null = null;
    const epochBySession = new Map<string, number>();

    seq = 1;
    const req1 = executeKnowledgeMountSet({
      tabId: "t-1",
      sessionId: "s-1",
      kbIds: ["kb-1"],
      previous: [],
      isCurrentSeq: () => seq === 1,
      bumpSessionEpoch: (id) => epochBySession.set(id, (epochBySession.get(id) ?? 0) + 1),
      setMount: (id, ids) => { mounts = { ...mounts, [id]: [...ids] }; },
      rollbackPick: (id, prev) => { picks = { ...picks, [id]: prev ?? [] }; },
      setNotice: (next) => { notice = next; },
      persistMount: () => slow1.promise,
    });
    expect(epochBySession.get("s-1")).toBe(1);

    // 连续勾选 kb-2 发起第二次改选（序号推进到 2，epoch 同步推进到 2）。
    seq = 2;
    picks = { "t-1": ["kb-1", "kb-2"] };
    const req2 = executeKnowledgeMountSet({
      tabId: "t-1",
      sessionId: "s-1",
      kbIds: ["kb-1", "kb-2"],
      previous: ["kb-1"],
      isCurrentSeq: () => seq === 2,
      bumpSessionEpoch: (id) => epochBySession.set(id, (epochBySession.get(id) ?? 0) + 1),
      setMount: (id, ids) => { mounts = { ...mounts, [id]: [...ids] }; },
      rollbackPick: (id, prev) => { picks = { ...picks, [id]: prev ?? [] }; },
      setNotice: (next) => { notice = next; },
      persistMount: () => slow2.promise,
    });
    expect(epochBySession.get("s-1")).toBe(2);

    slow2.resolve();
    await req2;
    expect(mounts["s-1"]).toEqual(["kb-1", "kb-2"]);

    // 较慢的 #1 报错也不得把选择回滚回 [] 或覆盖 notice。
    slow1.reject(new Error("stale failure"));
    await req1;
    expect(picks["t-1"]).toEqual(["kb-1", "kb-2"]);
    expect(mounts["s-1"]).toEqual(["kb-1", "kb-2"]);
    expect(notice).toBeNull();
  });
});

describe("会话删除的知识库记账", () => {
  it("removeSession 同时清掉挂载、引用和回合 epoch", () => {
    const removal = appSourceSection("async function removeSession", "const blocked = sidecarDead");
    expect(removal).toContain("setSessionKnowledgeBySession");
    expect(removal).toContain("setCitationsBySession");
    expect(removal).toContain("knowledgeEpochBySessionRef.current.delete(sessionId)");
  });
});

describe("引用条挂点", () => {
  it("挂在该用户回合最后一条可见助手气泡下", () => {
    const citation = chunkCitation();
    const anchors = citationBarAnchors(
      [
        { id: 1, kind: "user", text: "解释报告", clientMessageId: "cm-1" },
        { id: 2, kind: "assistant", text: "第一段正文" },
        { id: 3, kind: "tool" },
        { id: 4, kind: "thinking", text: "思考中" },
        { id: 5, kind: "assistant", text: "第二段正文" },
        { id: 6, kind: "assistant", text: "<thinking>只有思考没有正文</thinking>" },
      ],
      [citation],
    );
    expect([...anchors.keys()]).toEqual([5]);
    expect(anchors.get(5)).toEqual([citation]);
  });

  it("未开始的用户消息不切分回合；无锚点的历史消息不挂引用条", () => {
    const previousTurn = chunkCitation({ clientMessageId: "cm-1" });
    const queuedTurn = chunkCitation({ clientMessageId: "cm-2" });
    const items = [
      { id: 1, kind: "user", text: "上一问", clientMessageId: "cm-1" },
      { id: 2, kind: "assistant", text: "上一回合正文" },
      { id: 3, kind: "user", text: "排队中的下一问", clientMessageId: "cm-2", queueItemId: "q1" },
      { id: 4, kind: "assistant", text: "仍属于上一回合的正文" },
    ];
    const anchors = citationBarAnchors(items, [previousTurn, queuedTurn]);
    expect([...anchors.keys()]).toEqual([4]);
    expect(anchors.get(4)).toEqual([previousTurn]);

    const history = citationBarAnchors(
      [
        { id: 1, kind: "user", text: "旧消息没有持久锚点" },
        { id: 2, kind: "assistant", text: "旧回复" },
      ],
      [chunkCitation({ clientMessageId: "missing" })],
    );
    expect(history.size).toBe(0);
  });

  it("芯片按库名+相对路径（Wiki 按 wiki 路径）区分同名文件", () => {
    expect(citationChipLabel(chunkCitation())).toBe("产品知识库 · docs/report.md · 第 3 片");
    expect(citationChipLabel(wikiCitation())).toBe("产品知识库 · docs/report.md");
    const otherKb = citationChipLabel(chunkCitation({ kbName: "另一个库" }));
    expect(otherKb).not.toBe(citationChipLabel(chunkCitation()));
    expect(citationChipLabel(chunkCitation({ ordinal: 4 }))).not.toBe(citationChipLabel(chunkCitation()));
  });

  it("渲染「引用来源 (N)」并按芯片打开对应引用", async () => {
    const chunk = chunkCitation();
    const wiki = wikiCitation({ clientMessageId: "cm-1", wikiPath: "wiki/INDEX.md" });
    const onOpen = vi.fn();
    const view = await mount(
      createElement(KnowledgeCitationBar, { citations: [chunk, wiki], onOpen }),
    );
    expect(view.textContent).toContain("引用来源 (2)");
    expect(view.textContent).toContain("产品知识库 · docs/report.md · 第 3 片");
    expect(view.textContent).toContain("产品知识库 · wiki/INDEX.md");
    const chip = buttonByText(view, "docs/report.md");
    expect(chip).toBeDefined();
    await act(async () => {
      chip!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(onOpen).toHaveBeenCalledWith(chunk);
  });
});

describe("事件接线", () => {
  it("knowledge/changed 与 knowledge/event 的订阅在自动化会话门之前", () => {
    const changed = APP_SOURCE.indexOf('event.event === "knowledge/changed"');
    const event = APP_SOURCE.indexOf('event.event === "knowledge/event"');
    const gate = APP_SOURCE.indexOf("automationActiveRef.current && !isUserSessionId(eventSessionId)");
    expect(changed).toBeGreaterThan(-1);
    expect(event).toBeGreaterThan(-1);
    expect(gate).toBeGreaterThan(-1);
    expect(changed).toBeLessThan(gate);
    expect(event).toBeLessThan(gate);
  });

  it("早到的 knowledge/citation 进入缓冲，确认后按 clientMessageId 合并", () => {
    const holdStart = APP_SOURCE.indexOf("const holdEarlyEvent");
    const holdEnd = APP_SOURCE.indexOf("if (holdEarlyEvent(event)) return;");
    expect(holdStart).toBeGreaterThan(-1);
    expect(holdEnd).toBeGreaterThan(holdStart);
    const holdBody = APP_SOURCE.slice(holdStart, holdEnd);
    expect(holdBody).toContain('incoming.event === "knowledge/citation"');
    expect(holdBody).toContain("findPendingSendByClientMessageId");
    expect(APP_SOURCE).toContain("mergeTurnCitations(prev[event.sessionId], citation)");
  });

  it("takeEarlyPendingEvents 在排队/D1 抢占出队窗口保留匹配 clientMessageId 的 citation 并过滤过期与失败 (I-5)", () => {
    const isQueueControl = (event: RpcEvent): boolean =>
      event.event.startsWith("session/queue-") && "queueItemId" in event && event.queueItemId === "q-1";
    const startEvent: RpcEvent = {
      event: "session/queue-start",
      sessionId: "s-1",
      tabId: "t-1",
      queueItemId: "q-1",
    };
    const nextTurnStart: RpcEvent = {
      event: "session/queue-start",
      sessionId: "s-1",
      tabId: "t-1",
      queueItemId: "q-2",
    };
    const earlyCitation: RpcEvent = {
      event: "knowledge/citation",
      sessionId: "s-1",
      citation: chunkCitation({ clientMessageId: "cm-1", docId: "doc-early" }),
    };
    const lateWindowCitation: RpcEvent = {
      event: "knowledge/citation",
      sessionId: "s-1",
      citation: chunkCitation({ clientMessageId: "cm-1", docId: "doc-window" }),
    };
    const otherTurnCitation: RpcEvent = {
      event: "knowledge/citation",
      sessionId: "s-1",
      citation: chunkCitation({ clientMessageId: "cm-other", docId: "doc-other" }),
    };
    const afterNextTurnCitation: RpcEvent = {
      event: "knowledge/citation",
      sessionId: "s-1",
      citation: chunkCitation({ clientMessageId: "cm-1", docId: "doc-after" }),
    };

    const replayed = takeEarlyPendingEvents(
      { waiting: false, started: false, queueItemId: "q-1" },
      [earlyCitation, otherTurnCitation, startEvent, lateWindowCitation, nextTurnStart, afterNextTurnCitation],
      "cm-1",
      isQueueControl,
    );
    expect(replayed).toEqual([startEvent, earlyCitation, lateWindowCitation]);

    // queue-fail 未开出任何回合时丢弃 citation，只保留队列控制事件。
    const failEvent: RpcEvent = {
      event: "session/queue-fail",
      sessionId: "s-1",
      tabId: "t-1",
      queueItemId: "q-1",
      reason: "boom",
    };
    const failed = takeEarlyPendingEvents(
      { waiting: true, started: false, queueItemId: "q-1" },
      [earlyCitation, failEvent],
      "cm-1",
      isQueueControl,
    );
    expect(failed).toEqual([failEvent]);
  });

  it("历史重开、运行回填与重连都重新读取会话知识状态（带递增序号）", () => {
    const references = APP_SOURCE.split("restoreSessionKnowledge(").length - 1;
    // 定义 + selectSubtask + resumeFromView + 运行回填 + send 开始后 + beginQueuedTurn + 重连对账
    expect(references).toBeGreaterThanOrEqual(6);
    expect(APP_SOURCE).toContain("restoreBoundSessionKnowledge()");
    expect(APP_SOURCE).toContain("knowledgeEpochBySessionRef.current.get(sessionId) !== epoch");
  });
});

describe("预览互斥与右栏接线", () => {
  it("打开任一预览都清掉另外两项", () => {
    const tab = {
      previewFile: "结果.md" as ResultAttachmentFile,
      previewArtifactId: "artifact-1",
      previewKnowledge: wikiCitation(),
    };
    const citation = chunkCitation();
    const knowledge = withTabPreview(tab, { kind: "knowledge", citation });
    expect(knowledge.previewKnowledge).toEqual(citation);
    expect(knowledge.previewArtifactId).toBeUndefined();
    expect(knowledge.previewFile).toBeUndefined();
    const artifact = withTabPreview(tab, { kind: "artifact", artifactId: "artifact-2" });
    expect(artifact.previewArtifactId).toBe("artifact-2");
    expect(artifact.previewKnowledge).toBeUndefined();
    expect(artifact.previewFile).toBeUndefined();
    const attachment = withTabPreview(tab, { kind: "attachment", file: "结果.html" });
    expect(attachment.previewFile).toBe("结果.html");
    expect(attachment.previewKnowledge).toBeUndefined();
    expect(attachment.previewArtifactId).toBeUndefined();
  });

  it("App 用互斥助手打开知识预览并切到预览页", () => {
    expect(APP_SOURCE).toContain('withTabPreview(tab, { kind: "knowledge", citation })');
    expect(APP_SOURCE).toContain('withTabPreview(item, { kind: "artifact", artifactId })');
    expect(APP_SOURCE).toContain("withTabPreview(tab, { kind: \"attachment\", file })");
    expect(APP_SOURCE).toContain("previewKnowledge ? (");
    expect(APP_SOURCE).toContain("<KnowledgeCitationPreview");
  });
});

describe("切片引用预览", () => {
  const okResult = {
    status: "ok",
    kbId: "kb-1",
    docId: "doc-1",
    kbName: "产品知识库",
    relPath: "docs/report.md",
    sha256: "aaa",
    extractConfigHash: "cfg",
    stale: true,
    sourceUnavailable: true,
    targetOrdinal: 2,
    chunks: [
      { chunkId: "c1", ordinal: 1, headingPath: "上一节", content: "相邻切片上下文（前）" },
      { chunkId: "c2", ordinal: 2, headingPath: "收入", content: "目标切片：收入同比增长 12%。" },
      { chunkId: "c3", ordinal: 3, headingPath: "下一节", content: "相邻切片上下文（后）" },
    ],
  };

  it("status ok 渲染目标片与相邻片，标注状态并调用 knowledge.reveal({ kbId, docId })", async () => {
    stubRpc({
      "knowledge.chunk": () => okResult,
      "knowledge.reveal": () => ({ ok: true }),
    });
    const citation = chunkCitation();
    const view = await mount(createElement(KnowledgeCitationPreview, { citation, platform: "darwin" }));

    const chunkCalls = callsOf("knowledge.chunk");
    expect(chunkCalls).toHaveLength(1);
    expect(chunkCalls[0]?.[0]).toEqual({
      id: "kb-1",
      docId: "doc-1",
      ordinal: 2,
      expectedSha256: "aaa",
      expectedExtractConfigHash: "cfg",
    });

    expect(view.textContent).toContain("目标切片：收入同比增长 12%");
    expect(view.textContent).toContain("相邻切片上下文（前）");
    expect(view.textContent).toContain("相邻切片上下文（后）");
    expect(view.querySelector(".kb-chunk-target")?.textContent).toContain("命中切片");
    expect(view.querySelectorAll(".kb-chunk")).toHaveLength(3);
    expect(view.textContent).toContain("源文件已变更，索引可能过期");
    expect(view.textContent).toContain("知识库源文件夹不可用");
    expect(view.textContent).toContain("混合检索");

    const reveal = buttonByText(view, "在访达中显示");
    expect(reveal).toBeDefined();
    await act(async () => {
      reveal!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await flush(2);
    const revealCalls = callsOf("knowledge.reveal");
    expect(revealCalls).toHaveLength(1);
    expect(revealCalls[0]?.[0]).toEqual({ kbId: "kb-1", docId: "doc-1" });
    // 不使用 `id`，也不带 relPath。
    expect(Object.keys(revealCalls[0]?.[0] as Record<string, unknown>).sort()).toEqual(["docId", "kbId"]);
  });

  it("version-mismatch 回落摘录且仍可定位当前源文件", async () => {
    stubRpc({
      "knowledge.chunk": () => ({
        status: "version-mismatch",
        kbId: "kb-1",
        docId: "doc-1",
        currentSha256: "bbb",
        currentExtractConfigHash: "cfg2",
      }),
      "knowledge.reveal": () => ({ ok: true }),
    });
    const view = await mount(
      createElement(KnowledgeCitationPreview, { citation: chunkCitation(), platform: "win32" }),
    );
    expect(view.textContent).toContain("内容已更新，已回落显示保存时的摘录");
    expect(view.textContent).toContain("保存时的摘录：收入同比增长 12%。");
    expect(view.textContent).toContain("保存时的摘录");
    const reveal = buttonByText(view, "在资源管理器中显示");
    expect(reveal).toBeDefined();
    await act(async () => {
      reveal!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await flush(2);
    expect(callsOf("knowledge.reveal")[0]?.[0]).toEqual({ kbId: "kb-1", docId: "doc-1" });
  });

  it("kb-removed 与 chunk-missing 只回落摘录，不提供定位", async () => {
    stubRpc({
      "knowledge.chunk": () => ({ status: "kb-removed", kbId: "kb-1", docId: "doc-1" }),
    });
    const removed = await mount(
      createElement(KnowledgeCitationPreview, { citation: chunkCitation(), platform: "darwin" }),
    );
    expect(removed.textContent).toContain("知识库已删除，请刷新列表");
    expect(removed.textContent).toContain("保存时的摘录：收入同比增长 12%。");
    expect(buttonByText(removed, "在访达中显示")).toBeUndefined();

    rpcMock.mockReset();
    stubRpc({
      "knowledge.chunk": () => ({ status: "chunk-missing", kbId: "kb-1", docId: "doc-1" }),
    });
    await rerender(createElement(KnowledgeCitationPreview, { citation: chunkCitation(), platform: "darwin" }));
    expect(removed.textContent).toContain("切片已不存在，已回落显示保存时的摘录");
    expect(buttonByText(removed, "在访达中显示")).toBeUndefined();
  });

  it("切换引用后丢弃迟到的读取应答", async () => {
    const first = deferred<unknown>();
    const second = deferred<unknown>();
    let calls = 0;
    rpcMock.mockImplementation(async (method: string) => {
      if (method !== "knowledge.chunk") throw new Error(`unexpected rpc: ${method}`);
      calls += 1;
      return calls === 1 ? first.promise : second.promise;
    });
    const citation = chunkCitation();
    await mount(createElement(KnowledgeCitationPreview, { citation, platform: "other" }));
    await rerender(
      createElement(KnowledgeCitationPreview, { citation: chunkCitation({ ordinal: 7 }), platform: "other" }),
    );
    await act(async () => {
      second.resolve({
        status: "ok",
        targetOrdinal: 7,
        chunks: [{ chunkId: "c7", ordinal: 7, headingPath: "新目标", content: "新引用的正文" }],
      });
    });
    await flush(2);
    expect(container?.textContent).toContain("新引用的正文");
    await act(async () => {
      first.resolve({
        status: "ok",
        targetOrdinal: 2,
        chunks: [{ chunkId: "c2", ordinal: 2, headingPath: "旧目标", content: "旧应答的正文" }],
      });
    });
    await flush(2);
    expect(container?.textContent).toContain("新引用的正文");
    expect(container?.textContent).not.toContain("旧应答的正文");
  });
});

describe("Wiki 引用预览", () => {
  it("渲染正文、剥掉 frontmatter，并带 expectedSha256 读取", async () => {
    stubRpc({
      "knowledge.wikiFile": () => ({
        wikiSha256: "w1",
        body: "---\ndoc_id: doc-1\nrel_path: docs/report.md\n---\n# 安全报告\n\n正文第一段。",
        title: "安全报告",
        sourceUnavailable: false,
      }),
    });
    const view = await mount(
      createElement(KnowledgeCitationPreview, { citation: wikiCitation(), platform: "darwin" }),
    );
    expect(callsOf("knowledge.wikiFile")[0]?.[0]).toEqual({ id: "kb-1", path: "docs/report.md", expectedSha256: "w1" });
    expect(view.textContent).toContain("安全报告");
    expect(view.textContent).toContain("正文第一段");
    expect(view.textContent).not.toContain("doc_id:");
  });

  it("versionMismatch 回落摘录，「查看最新知识视图」不带 expectedSha256 并渲染新正文", async () => {
    const latestBody = "# 最新知识视图\n\n最新正文。";
    let calls = 0;
    stubRpc({
      "knowledge.wikiFile": (params) => {
        calls += 1;
        const query = (params ?? {}) as Record<string, unknown>;
        if (query["expectedSha256"] !== undefined) return { wikiSha256: "w2", versionMismatch: true };
        return { wikiSha256: "w2", body: latestBody, title: "最新" };
      },
    });
    const view = await mount(
      createElement(KnowledgeCitationPreview, { citation: wikiCitation(), platform: "darwin" }),
    );
    expect(view.textContent).toContain("内容已更新，已回落显示保存时的摘录");
    expect(view.textContent).toContain("保存时的 Wiki 摘录：安全基线。");
    const latest = buttonByText(view, "查看最新知识视图");
    expect(latest).toBeDefined();
    expect(calls).toBe(1);
    await act(async () => {
      latest!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await flush(3);
    const wikiCalls = callsOf("knowledge.wikiFile");
    expect(wikiCalls).toHaveLength(2);
    expect(wikiCalls[1]?.[0]).toEqual({ id: "kb-1", path: "docs/report.md" });
    expect(view.textContent).toContain("最新正文。");
    expect(view.textContent).toContain("已切换到最新知识视图");
  });

  it("切换 Wiki 引用时立即隐藏上一条正文", async () => {
    const pending = deferred<unknown>();
    rpcMock.mockImplementation(async (method: string, params?: unknown) => {
      if (method !== "knowledge.wikiFile") throw new Error(`unexpected rpc: ${method}`);
      const path = (params as { path?: string }).path;
      if (path === "docs/report.md") return { wikiSha256: "w1", body: "旧 Wiki 正文" };
      return pending.promise;
    });
    const view = await mount(
      createElement(KnowledgeCitationPreview, { citation: wikiCitation(), platform: "darwin" }),
    );
    expect(view.textContent).toContain("旧 Wiki 正文");

    await rerender(
      createElement(KnowledgeCitationPreview, {
        citation: wikiCitation({ wikiPath: "docs/next.md", wikiSha256: "w2" }),
        platform: "darwin",
      }),
    );
    expect(view.textContent).toContain("正在读取引用…");
    expect(view.textContent).not.toContain("旧 Wiki 正文");

    await act(async () => {
      pending.resolve({ wikiSha256: "w2", body: "新 Wiki 正文" });
    });
    await flush(2);
    expect(view.textContent).toContain("新 Wiki 正文");
  });

  it("file-missing 回落摘录并说明原因", async () => {
    stubRpc({
      "knowledge.wikiFile": () => {
        const error = new Error("wiki file docs/report.md does not exist");
        (error as Error & { code?: string }).code = "file-missing";
        throw error;
      },
    });
    const view = await mount(
      createElement(KnowledgeCitationPreview, { citation: wikiCitation(), platform: "darwin" }),
    );
    expect(view.textContent).toContain("文件已不存在，已回落显示保存时的摘录");
    expect(view.textContent).toContain("保存时的 Wiki 摘录：安全基线。");
    expect(buttonByText(view, "查看最新知识视图")).toBeUndefined();
  });
});

describe("composer 知识库选择器", () => {
  it("0 个库时引导去创建", async () => {
    const onCreate = vi.fn();
    const view = await mount(
      createElement(KnowledgeMountChip, {
        bases: [],
        selected: [],
        loading: false,
        error: "",
        onChange: vi.fn(),
        onRefresh: vi.fn(),
        onCreate,
      }),
    );
    const chip = buttonByText(view, "知识库 (0)");
    expect(chip).toBeDefined();
    await act(async () => {
      chip!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(view.textContent).toContain("还没有知识库");
    const create = buttonByText(view, "去创建知识库");
    await act(async () => {
      create!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(onCreate).toHaveBeenCalledTimes(1);
  });

  it("芯片计数只算仍在目录里的库", async () => {
    const view = await mount(
      createElement(KnowledgeMountChip, {
        bases: [knowledgeBase()],
        selected: ["kb-1", "kb-gone"],
        loading: false,
        error: "",
        onChange: vi.fn(),
        onRefresh: vi.fn(),
        onCreate: vi.fn(),
      }),
    );
    // 已删除的 kb-gone 不再计入，也不会出现在勾选列表里。
    expect(buttonByText(view, "知识库 (1)")).toBeDefined();
    expect(buttonByText(view, "知识库 (2)")).toBeUndefined();
    await act(async () => {
      buttonByText(view, "知识库 (1)")!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    const boxes = [...view.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
    expect(boxes).toHaveLength(1);
    expect(boxes[0]?.checked).toBe(true);
  });

  it("弹层说明只读透传给 @智能体 与专家团，勾选按整组回传", async () => {
    const onChange = vi.fn();
    const view = await mount(
      createElement(KnowledgeMountChip, {
        bases: [knowledgeBase(), knowledgeBase({ id: "kb-2", name: "工程知识库" })],
        selected: ["kb-1"],
        loading: false,
        error: "",
        onChange,
        onRefresh: vi.fn(),
        onCreate: vi.fn(),
      }),
    );
    expect(buttonByText(view, "知识库 (1)")).toBeDefined();
    await act(async () => {
      buttonByText(view, "知识库 (1)")!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(view.textContent).toContain("@智能体");
    expect(view.textContent).toContain("专家团");
    expect(view.textContent).toContain("只读");
    const boxes = [...view.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
    expect(boxes).toHaveLength(2);
    expect(boxes[0]?.checked).toBe(true);
    await act(async () => {
      boxes[1]!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(onChange).toHaveBeenCalledWith(["kb-1", "kb-2"]);
    // 受控组件：把新选择回填后再取消勾选，下一次回传只保留仍然勾选的库。
    await rerender(
      createElement(KnowledgeMountChip, {
        bases: [knowledgeBase(), knowledgeBase({ id: "kb-2", name: "工程知识库" })],
        selected: ["kb-1", "kb-2"],
        loading: false,
        error: "",
        onChange,
        onRefresh: vi.fn(),
        onCreate: vi.fn(),
      }),
    );
    const reopened = [...container!.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
    expect(reopened[0]?.checked).toBe(true);
    expect(reopened[1]?.checked).toBe(true);
    await act(async () => {
      reopened[0]!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(onChange).toHaveBeenLastCalledWith(["kb-2"]);
  });
});

describe("四个 kb_* 工具的中文名", () => {
  it("给出明确中文说明而不是通用兜底", () => {
    expect(toolDescription("kb_list_docs")).toBe("正在列出知识库文档");
    expect(toolDescription("kb_search")).toBe("正在检索知识库");
    expect(toolDescription("kb_read_chunk")).toBe("正在读取知识库切片");
    expect(toolDescription("kb_read_wiki")).toBe("正在读取知识视图");
  });
});

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void; reject: (error: unknown) => void } {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}
