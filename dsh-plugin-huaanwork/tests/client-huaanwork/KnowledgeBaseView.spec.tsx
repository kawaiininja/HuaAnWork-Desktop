// @vitest-environment jsdom
/**
 * 知识库维护页三标签（M1-3 Task 7）。
 *
 * 覆盖：三标签与零参数占位退场、卡片第二行整理态与 `watch-failed` 文案、同步/整理
 * 进度、`quarantined-errors` 重试、文档行提取模式/整理状态/跳过原因/页数文案、四枚
 * 事件胶囊发出的精确线缆值、暂停监听文案、重建确认文案、`pickDirectoryDetailed`
 * 的取消与不可用、删除确认，以及慢响应不覆盖新选中的库。
 *
 * 宿主依赖全部经 `vi.mock` 截断：`rpcCall` 按方法分派，`pickDirectoryDetailed`
 * 由各测试注入可用性。
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../src/client-huaanwork/api.ts", () => ({
  rpcCall: vi.fn(),
  pickDirectoryDetailed: vi.fn(),
}));

import { pickDirectoryDetailed, rpcCall } from "../../src/client-huaanwork/api.ts";
import KnowledgeBaseView, {
  type KnowledgeBaseViewProps,
} from "../../src/client-huaanwork/KnowledgeBaseView.tsx";
import type {
  KnowledgeBaseSummaryWire,
  KnowledgeEventWire,
} from "../../src/client-huaanwork/rpc-types.ts";

type RpcHandler = (params?: unknown) => unknown;
type RpcStub = (method: string, params?: unknown) => Promise<unknown>;

const rpcMock = rpcCall as unknown as { mockImplementation: (fn: RpcStub) => void; mockReset: () => void; mock: { calls: unknown[][] } };

function stubRpc(handlers: Record<string, RpcHandler>): void {
  rpcMock.mockImplementation(async (method, params) => {
    const handler = handlers[method];
    if (handler === undefined) throw new Error(`unexpected rpc: ${method}`);
    return handler(params);
  });
}

function callsOf(method: string): unknown[][] {
  return rpcMock.mock.calls.filter((call) => call[0] === method).map((call) => call.slice(1));
}

function summary(overrides: Partial<KnowledgeBaseSummaryWire> = {}): KnowledgeBaseSummaryWire {
  return {
    id: "kb-1",
    name: "产品知识库",
    sourceDir: "/Users/test/knowledge",
    autoOrganize: true,
    watchPaused: false,
    createdAt: "2026-11-01T00:00:00.000Z",
    phase: "watching",
    stats: {
      totalDocs: 3,
      indexedDocs: 2,
      partialDocs: 0,
      skippedDocs: 1,
      errorDocs: 0,
      pendingOrganizeDocs: 5,
      failedOrganizeDocs: 2,
      totalChunks: 12,
    },
    ...overrides,
  };
}

function doc(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    docId: "doc-1",
    relPath: "docs/report.md",
    normPath: "docs/report.md",
    sha256: "aaa",
    size: 10,
    mtimeMs: 0,
    format: "md",
    extractMode: "text",
    extractConfigHash: "cfg",
    status: "indexed",
    statusReason: null,
    wikiNotePath: null,
    organizedSha256: null,
    organizeAttempts: 0,
    organizeRetryAfter: null,
    lastOrganizeError: null,
    updatedAt: 0,
    chunkCount: 1,
    totalPages: null,
    parsedPages: null,
    ...overrides,
  };
}

function event(overrides: Partial<KnowledgeEventWire> = {}): KnowledgeEventWire {
  return {
    id: "ev-1",
    at: "2026-11-28T10:00:00.000Z",
    kind: "sync_completed",
    level: "info",
    summary: "同步完成，共处理 2 个变更",
    ...overrides,
  };
}

let root: Root | undefined;
let container: HTMLDivElement | undefined;

/** 等待 act 内的 promise 链与零时延定时器全部结算。 */
async function flush(rounds = 5): Promise<void> {
  for (let index = 0; index < rounds; index += 1) {
    await act(async () => {
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 0);
      });
    });
  }
}

async function mount(props: Partial<KnowledgeBaseViewProps> = {}): Promise<HTMLDivElement> {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  const full: KnowledgeBaseViewProps = {
    platform: "darwin",
    knowledgeChangeSignal: 0,
    onGoToChat: () => undefined,
    ...props,
  };
  const target = root;
  await act(async () => {
    target.render(createElement(KnowledgeBaseView, full));
  });
  await flush();
  return container;
}

/** 列表页是落点：维护页断言先显式打开第一张卡片。 */
async function mountDetail(props: Partial<KnowledgeBaseViewProps> = {}): Promise<HTMLDivElement> {
  const view = await mount(props);
  const first = view.querySelector<HTMLButtonElement>("button.kb-card");
  if (first !== null) await click(first);
  return view;
}

async function unmountView(): Promise<void> {
  if (root !== undefined) {
    const target = root;
    await act(async () => {
      target.unmount();
    });
  }
  container?.remove();
  root = undefined;
  container = undefined;
}

async function rerenderView(props: Partial<KnowledgeBaseViewProps> = {}): Promise<void> {
  if (root === undefined) throw new Error("KnowledgeBaseView not mounted");
  const full: KnowledgeBaseViewProps = {
    platform: "darwin",
    knowledgeChangeSignal: 0,
    onGoToChat: () => undefined,
    ...props,
  };
  const target = root;
  await act(async () => {
    target.render(createElement(KnowledgeBaseView, full));
  });
  await flush();
}

function buttonByText(scope: ParentNode, text: string): HTMLButtonElement | null {
  const match = Array.from(scope.querySelectorAll("button")).find(
    (button) => (button.textContent ?? "").trim() === text,
  );
  return (match as HTMLButtonElement | undefined) ?? null;
}

async function click(element: Element | null): Promise<void> {
  expect(element).not.toBeNull();
  await act(async () => {
    element?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  await flush();
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  rpcMock.mockReset();
  vi.mocked(pickDirectoryDetailed).mockReset();
});

afterEach(async () => {
  if (root !== undefined) {
    const target = root;
    await act(async () => {
      target.unmount();
    });
  }
  container?.remove();
  root = undefined;
  container = undefined;
  vi.unstubAllGlobals();
});

describe("KnowledgeBaseView 三标签与占位退场", () => {
  it("renders the three maintenance tabs instead of the zero-argument placeholder", async () => {
    stubRpc({
      "knowledge.list": () => ({ knowledgeBases: [summary()] }),
      "knowledge.wikiTree": () => ({ nodes: [] }),
    });
    const view = await mount();
    expect(view.textContent).toContain("前往对话勾选提问");
    await click(cardByName(view, "产品知识库"));
    const text = view.textContent ?? "";
    expect(buttonByText(view, "知识视图")).not.toBeNull();
    expect(buttonByText(view, "文档与索引")).not.toBeNull();
    expect(buttonByText(view, "整理事件")).not.toBeNull();
    // 旧占位页的文案与输入框不再出现；列表页入口也不在维护页上。
    expect(text).not.toContain("功能开发中");
    expect(text).not.toContain("搜索知识条目");
    expect(text).not.toContain("前往对话勾选提问");
    expect(callsOf("knowledge.list")).toHaveLength(1);

    // props 契约：platform 由调用方传入，不从 status.get 读取。
    const contract: KnowledgeBaseViewProps = {
      platform: "win32",
      knowledgeChangeSignal: 0,
      onGoToChat: () => undefined,
    };
    expect(contract.platform).toBe("win32");
  });

  it("offers the empty state and the go-to-chat entry only after the first knowledge base exists", async () => {
    let list = summary({ id: "kb-created", name: "新知识库" });
    let created = false;
    stubRpc({
      "knowledge.list": () => (created ? { knowledgeBases: [list] } : { knowledgeBases: [] }),
      "knowledge.create": () => {
        created = true;
        return { knowledgeBase: { ...list } };
      },
      "knowledge.wikiTree": () => ({ nodes: [] }),
    });
    const onGoToChat = vi.fn();
    const view = await mount({ onGoToChat });
    expect(view.textContent).toContain("还没有知识库");
    expect(buttonByText(view, "前往对话勾选提问")).toBeNull();

    await click(buttonByText(view, "新建知识库"));
    const modal = view.querySelector(".confirm-modal");
    expect(modal).not.toBeNull();
    const name = modal?.querySelector<HTMLInputElement>('input[aria-label="知识库名称"]');
    expect(name).not.toBeNull();
    expect(document.activeElement).toBe(name);
    await act(async () => {
      if (name == null) return;
      const setter = Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype,
        "value",
      )?.set;
      setter?.call(name, "新知识库");
      name.dispatchEvent(new Event("input", { bubbles: true }));
    });
    vi.mocked(pickDirectoryDetailed).mockResolvedValue({ available: true, path: "/Users/test/new" });
    await click(buttonByText(modal as ParentNode, "选择文件夹"));
    expect(modal?.querySelector<HTMLInputElement>('input[aria-label="源文件夹"]')?.value).toBe("/Users/test/new");
    await click(buttonByText(modal as ParentNode, "创建"));

    expect(callsOf("knowledge.create")).toEqual([
      [{ name: "新知识库", sourceDir: "/Users/test/new", autoOrganize: true }],
    ]);
    expect(view.textContent).toContain("前往对话勾选提问");
    await click(buttonByText(view, "前往对话勾选提问"));
    expect(onGoToChat).toHaveBeenCalledTimes(1);
    list = summary();
  });

  it("keeps a rejected picker failure readable and disables the picker while choosing", async () => {
    stubRpc({
      "knowledge.list": () => ({ knowledgeBases: [summary()] }),
      "knowledge.wikiTree": () => ({ nodes: [] }),
    });
    const view = await mount();
    await click(buttonByText(view, "新建知识库"));
    const modal = view.querySelector(".confirm-modal") as ParentNode;
    expect(modal).not.toBeNull();

    let release!: (value: { available: boolean; path: string | null }) => void;
    vi.mocked(pickDirectoryDetailed).mockReturnValueOnce(
      new Promise((resolve) => {
        release = resolve;
      }),
    );
    const picker = buttonByText(modal, "选择文件夹");
    await click(picker);
    // 原生选择器在途：按钮禁用，避免叠出第二个弹窗。
    expect(picker?.disabled).toBe(true);
    await act(async () => {
      release({ available: true, path: "/Users/test/picked" });
    });
    await flush();
    expect(modal.querySelector<HTMLInputElement>('input[aria-label="源文件夹"]')?.value).toBe(
      "/Users/test/picked",
    );

    // 选择器请求本身失败：必须落成可读错误，而不是未处理的 Promise 拒绝。
    vi.mocked(pickDirectoryDetailed).mockRejectedValueOnce(new Error("picker exploded"));
    await click(buttonByText(modal, "选择文件夹"));
    expect(view.textContent).toContain("picker exploded");
  });
});

describe("KnowledgeBaseView 卡片状态行与异常", () => {
  it("shows auto-organize on/off, watch-failed copy and sync/organize progress on separate lines", async () => {
    stubRpc({
      "knowledge.list": () => ({
        knowledgeBases: [
          summary({
            id: "kb-1",
            name: "监听失败库",
            phase: "watch-failed",
            autoOrganize: false,
            stats: {
              totalDocs: 4,
              indexedDocs: 3,
              partialDocs: 0,
              skippedDocs: 1,
              errorDocs: 0,
              pendingOrganizeDocs: 5,
              failedOrganizeDocs: 2,
              totalChunks: 9,
            },
          }),
          summary({
            id: "kb-2",
            name: "同步中库",
            phase: "syncing",
            autoOrganize: true,
            syncingProgress: { completed: 3, total: 10 },
          }),
          summary({
            id: "kb-3",
            name: "整理中库",
            phase: "organizing",
            autoOrganize: true,
            stats: {
              totalDocs: 20,
              indexedDocs: 20,
              partialDocs: 0,
              skippedDocs: 0,
              errorDocs: 0,
              pendingOrganizeDocs: 12,
              failedOrganizeDocs: 0,
              totalChunks: 40,
            },
          }),
        ],
      }),
      "knowledge.wikiTree": () => ({ nodes: [] }),
    });
    const view = await mount();
    const text = view.textContent ?? "";
    expect(text).toContain("监听异常（已降级为定时同步）");
    expect(text).toContain("自动整理关");
    expect(text).toContain("自动整理开 · 整理中 · 待整理 12 · 失败 0");
    expect(text).not.toContain("整理中第 ");
    expect(text).toContain("同步中 3/10");
    expect(text).toContain("待整理 5");
    expect(text).toContain("失败 2");
  });

  it("retries failed documents through knowledge.organize with retryFailed", async () => {
    stubRpc({
      "knowledge.list": () => ({
        knowledgeBases: [summary({ phase: "quarantined-errors", stats: { ...summary().stats, failedOrganizeDocs: 3 } })],
      }),
      "knowledge.wikiTree": () => ({ nodes: [] }),
      "knowledge.organize": () => ({ accepted: true, id: "kb-1" }),
    });
    const view = await mountDetail();
    expect(view.textContent).toContain("有 3 份文档整理失败");
    await click(buttonByText(view, "重试失败文档"));
    expect(callsOf("knowledge.organize")).toEqual([[{ id: "kb-1", retryFailed: true }]]);
  });

  it("retries wiki-reset-pending and index-error through knowledge.sync", async () => {
    stubRpc({
      "knowledge.list": () => ({ knowledgeBases: [summary({ phase: "wiki-reset-pending" })] }),
      "knowledge.wikiTree": () => ({ nodes: [] }),
      "knowledge.sync": () => ({ accepted: true }),
    });
    const view = await mountDetail();
    expect(view.textContent).toContain("知识视图待重置");
    await click(buttonByText(view, "重试"));
    expect(callsOf("knowledge.sync")).toEqual([[{ id: "kb-1" }]]);
  });

  it("avoids duplicate or contradictory watch status in the detail subtitle (M-2)", async () => {
    stubRpc({
      "knowledge.list": () => ({
        knowledgeBases: [
          summary({ id: "kb-1", name: "正常库", phase: "watching", watchPaused: false }),
          summary({ id: "kb-2", name: "监听失败库", phase: "watch-failed", watchPaused: false }),
          summary({ id: "kb-3", name: "整理暂停库", phase: "organizing", watchPaused: true }),
        ],
      }),
      "knowledge.wikiTree": () => ({ nodes: [] }),
    });
    const view = await mountDetail();
    expect(view.textContent).toContain("当前状态：监听中");
    expect(view.textContent).not.toContain("监听中 · 监听中");

    await switchBase(view, "监听失败库");
    expect(view.textContent).toContain("当前状态：监听异常（已降级为定时同步）");
    expect(view.textContent).not.toContain("已降级为定时同步） · 监听中");

    await switchBase(view, "整理暂停库");
    expect(view.textContent).toContain("当前状态：整理中 · 监听已暂停");
  });
});

describe("KnowledgeBaseView 文档与索引", () => {
  it("shows extract mode, organize state, per-file reasons and page copy", async () => {
    stubRpc({
      "knowledge.list": () => ({ knowledgeBases: [summary()] }),
      "knowledge.docs": () => ({
        docs: [
          doc({ docId: "doc-a", relPath: "media/clip.mp4", status: "skipped", extractMode: "none", statusReason: "unsupported-media" }),
          doc({
            docId: "doc-b",
            relPath: "docs/scan.pdf",
            status: "partial",
            extractMode: "vision",
            statusReason: "page-cap",
            parsedPages: 50,
            totalPages: 182,
            wikiNotePath: "wiki/docs/doc-b.md",
            organizedSha256: "aaa",
          }),
          doc({ docId: "doc-c", relPath: "docs/summary.md", status: "indexed", extractMode: "text", lastOrganizeError: "模型超时" }),
          doc({ docId: "doc-d", relPath: "docs/pending.md", status: "indexed", extractMode: "text" }),
        ],
        total: 4,
      }),
    });
    const view = await mountDetail();
    await click(buttonByText(view, "文档与索引"));
    const text = view.textContent ?? "";
    expect(text).toContain("共 4 份");
    expect(text).toContain("跳过 1");
    expect(text).toContain("提取：无");
    expect(text).toContain("整理：不参与");
    expect(text).toContain("整理：待整理");
    expect(text).toContain("跳过原因：unsupported-media");
    expect(text).toContain("已解析前 50/182 页");
    expect(text).toContain("提取：视觉");
    expect(text).toContain("整理：已整理");
    expect(text).toContain("整理失败：模型超时");
    expect(text).toContain("整理：失败");
    const docRows = Array.from(view.querySelectorAll(".kb-doc"));
    expect(buttonByText(docRows[0]!, "重试整理")?.disabled).toBe(true);
    expect(buttonByText(docRows[3]!, "重试整理")?.disabled).toBe(false);
    expect(callsOf("knowledge.docs")[0]).toEqual([{ id: "kb-1", limit: 200, offset: 0 }]);
  });

  it("pages past the 200-row ceiling with offset and appends until the total is reached", async () => {
    const total = 450;
    const rows = Array.from({ length: total }, (_, index) =>
      doc({ docId: `doc-${index}`, relPath: `docs/${String(index).padStart(4, "0")}.md` }),
    );
    stubRpc({
      "knowledge.list": () => ({ knowledgeBases: [summary()] }),
      "knowledge.docs": (params) => {
        const { limit = 0, offset = 0 } = params as { limit?: number; offset?: number };
        const capped = Math.min(limit, 200);
        return { docs: rows.slice(offset, offset + capped), total };
      },
    });
    const view = await mountDetail();
    await click(buttonByText(view, "文档与索引"));
    expect(view.querySelectorAll(".kb-doc")).toHaveLength(200);
    expect(view.textContent).toContain("共 450 份");
    expect(buttonByText(view, "加载更多")).not.toBeNull();

    await click(buttonByText(view, "加载更多"));
    expect(callsOf("knowledge.docs")[1]).toEqual([{ id: "kb-1", limit: 200, offset: 200 }]);
    expect(view.querySelectorAll(".kb-doc")).toHaveLength(400);
    expect(buttonByText(view, "加载更多")).not.toBeNull();

    await click(buttonByText(view, "加载更多"));
    expect(callsOf("knowledge.docs")[2]).toEqual([{ id: "kb-1", limit: 200, offset: 400 }]);
    expect(view.querySelectorAll(".kb-doc")).toHaveLength(450);
    expect(buttonByText(view, "加载更多")).toBeNull();
  });

  it("restarts paging from the first page when the search query changes", async () => {
    const all = Array.from({ length: 450 }, (_, index) => doc({ docId: `doc-${index}`, relPath: `docs/${index}.md` }));
    const quarterly = Array.from({ length: 30 }, (_, index) =>
      doc({ docId: `doc-q-${index}`, relPath: `季度/${index}.md` }),
    );
    stubRpc({
      "knowledge.list": () => ({ knowledgeBases: [summary()] }),
      "knowledge.docs": (params) => {
        const { limit = 0, offset = 0, pathQuery } = params as {
          limit?: number;
          offset?: number;
          pathQuery?: string;
        };
        const source = pathQuery === "季度" ? quarterly : all;
        return { docs: source.slice(offset, offset + Math.min(limit, 200)), total: source.length };
      },
    });
    const view = await mountDetail();
    await click(buttonByText(view, "文档与索引"));
    await click(buttonByText(view, "加载更多"));
    expect(view.querySelectorAll(".kb-doc")).toHaveLength(400);

    const search = view.querySelector<HTMLInputElement>('input[aria-label="搜索文档"]');
    expect(search).not.toBeNull();
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set;
      setter?.call(search, "季度");
      search?.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await click(buttonByText(view, "搜索"));
    expect(callsOf("knowledge.docs").at(-1)).toEqual([{ id: "kb-1", limit: 200, offset: 0, pathQuery: "季度" }]);
    expect(view.querySelectorAll(".kb-doc")).toHaveLength(30);
    expect(buttonByText(view, "加载更多")).toBeNull();
  });

  it("drops a late load-more page when a newer filter request owns the list", async () => {
    const pending: Array<(value: unknown) => void> = [];
    const firstPage = Array.from({ length: 200 }, (_, index) =>
      doc({ docId: `doc-${index}`, relPath: `docs/${index}.md` }),
    );
    stubRpc({
      "knowledge.list": () => ({ knowledgeBases: [summary()] }),
      "knowledge.docs": (params) => {
        const { offset = 0, status } = params as { offset?: number; status?: string };
        if (status === "skipped") {
          return { docs: [doc({ docId: "doc-skip", relPath: "media/skip.mp4", status: "skipped" })], total: 1 };
        }
        if (offset === 0) return { docs: firstPage, total: 300 };
        return new Promise((resolve) => {
          pending.push(resolve);
        });
      },
    });
    const view = await mountDetail();
    await click(buttonByText(view, "文档与索引"));
    await click(buttonByText(view, "加载更多"));
    expect(callsOf("knowledge.docs")[1]).toEqual([{ id: "kb-1", limit: 200, offset: 200 }]);

    const select = view.querySelector('select[aria-label="按状态筛选"]');
    expect(select).not.toBeNull();
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set;
      setter?.call(select, "skipped");
      select?.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await flush();
    expect(view.querySelectorAll(".kb-doc")).toHaveLength(1);
    expect(view.textContent).toContain("media/skip.mp4");

    await act(async () => {
      pending[0]?.({
        docs: Array.from({ length: 100 }, (_, index) => doc({ docId: `doc-late-${index}`, relPath: `late/${index}.md` })),
        total: 300,
      });
    });
    await flush();
    expect(view.querySelectorAll(".kb-doc")).toHaveLength(1);
    expect(buttonByText(view, "加载更多")).toBeNull();
  });

  it("reveals the registered source folder directly from the right-pane header even on an empty kb", async () => {
    stubRpc({
      "knowledge.list": () => ({
        knowledgeBases: [
          summary({
            stats: {
              totalDocs: 0,
              indexedDocs: 0,
              partialDocs: 0,
              skippedDocs: 0,
              errorDocs: 0,
              pendingOrganizeDocs: 0,
              failedOrganizeDocs: 0,
              totalChunks: 0,
            },
          }),
        ],
      }),
      "knowledge.wikiTree": () => ({ nodes: [] }),
      "knowledge.reveal": () => ({ ok: true }),
    });
    const view = await mountDetail();
    const actions = view.querySelector(".kb-actions");
    await click(buttonByText(actions!, "在访达中显示"));
    expect(callsOf("knowledge.reveal")).toEqual([[{ kbId: "kb-1" }]]);
    expect(callsOf("knowledge.docs")).toEqual([]);
  });

  it("reveals a single document from its row and retries its organize run", async () => {
    stubRpc({
      "knowledge.list": () => ({ knowledgeBases: [summary()] }),
      "knowledge.docs": () => ({ docs: [doc({ docId: "doc-a", relPath: "docs/a.md" })], total: 1 }),
      "knowledge.reveal": () => ({ ok: true }),
      "knowledge.organize": () => ({ accepted: true, id: "kb-1" }),
    });
    const view = await mountDetail();
    await click(buttonByText(view, "文档与索引"));
    const docActions = view.querySelector(".kb-doc-actions");
    await click(buttonByText(docActions!, "在访达中显示"));
    expect(callsOf("knowledge.reveal")).toEqual([[{ kbId: "kb-1", docId: "doc-a" }]]);
    await click(buttonByText(docActions!, "重试整理"));
    expect(callsOf("knowledge.organize")).toEqual([[{ id: "kb-1", docId: "doc-a" }]]);
  });
});

describe("KnowledgeBaseView 整理事件", () => {
  it("maps the four capsules to the exact wire filters", async () => {
    stubRpc({
      "knowledge.list": () => ({ knowledgeBases: [summary()] }),
      "knowledge.events": () => ({ events: [] }),
    });
    const view = await mountDetail();
    await click(buttonByText(view, "整理事件"));
    expect(callsOf("knowledge.events").at(-1)).toEqual([{ id: "kb-1", filter: "all" }]);

    await click(buttonByText(view, "告警与错误"));
    expect(callsOf("knowledge.events").at(-1)).toEqual([{ id: "kb-1", filter: "alerts" }]);
    await click(buttonByText(view, "AI 整理"));
    expect(callsOf("knowledge.events").at(-1)).toEqual([{ id: "kb-1", filter: "organize" }]);
    await click(buttonByText(view, "文件同步"));
    expect(callsOf("knowledge.events").at(-1)).toEqual([{ id: "kb-1", filter: "sync" }]);
    await click(buttonByText(view, "全部"));
    expect(callsOf("knowledge.events").at(-1)).toEqual([{ id: "kb-1", filter: "all" }]);
  });

  it("folds a multi-file sync batch into one summary row", async () => {
    stubRpc({
      "knowledge.list": () => ({ knowledgeBases: [summary()] }),
      "knowledge.events": () => ({
        events: [
          event({ id: "ev-a", kind: "file_indexed", summary: "已索引 a.md", relPath: "docs/a.md" }),
          event({ id: "ev-b", kind: "file_indexed", summary: "已索引 b.md", relPath: "docs/b.md" }),
          event({ id: "ev-c", kind: "file_indexed", summary: "已索引 c.md", relPath: "docs/c.md" }),
        ],
      }),
    });
    const view = await mountDetail();
    await click(buttonByText(view, "整理事件"));
    const text = view.textContent ?? "";
    expect(text).toContain("本批新增或更新 3 个文件");
    expect(text).not.toContain("已索引 a.md");
  });

  it("merges the latest pushed event of the selected knowledge base", async () => {
    stubRpc({
      "knowledge.list": () => ({ knowledgeBases: [summary()] }),
      "knowledge.events": () => ({ events: [] }),
    });
    const view = await mountDetail({
      latestKnowledgeEvent: {
        kbId: "kb-1",
        record: event({ id: "ev-live", kind: "organize_completed", summary: "已整理 3 份文档" }),
      },
    });
    await click(buttonByText(view, "整理事件"));
    expect(view.textContent).toContain("已整理 3 份文档");
  });
});

describe("KnowledgeBaseView 右栏操作", () => {
  it("shows release-in-progress and the safe-to-move copy when pausing the watch", async () => {
    let resolveUpdate: ((value: unknown) => void) | undefined;
    const pending = new Promise<unknown>((resolve) => {
      resolveUpdate = resolve;
    });
    stubRpc({
      "knowledge.list": () => ({ knowledgeBases: [summary({ watchPaused: false })] }),
      "knowledge.wikiTree": () => ({ nodes: [] }),
      "knowledge.update": () => pending,
    });
    const view = await mountDetail();
    await click(buttonByText(view, "暂停监听"));
    expect(buttonByText(view, "释放占用中…")?.disabled).toBe(true);
    expect(callsOf("knowledge.update")).toEqual([[{ id: "kb-1", watchPaused: true }]]);

    await act(async () => {
      resolveUpdate?.({
        knowledgeBase: {
          id: "kb-1",
          name: "产品知识库",
          sourceDir: "/Users/test/knowledge",
          autoOrganize: true,
          watchPaused: true,
          createdAt: "2026-11-01T00:00:00.000Z",
        },
      });
    });
    await flush();
    expect(view.textContent).toContain("监听已暂停，可安全移动文件夹");
    expect(buttonByText(view, "恢复监听")).not.toBeNull();
  });

  it("confirms a full rebuild and disables maintenance while it runs", async () => {
    let resolveRebuild: ((value: unknown) => void) | undefined;
    const pending = new Promise<unknown>((resolve) => {
      resolveRebuild = resolve;
    });
    stubRpc({
      "knowledge.list": () => ({ knowledgeBases: [summary()] }),
      "knowledge.wikiTree": () => ({ nodes: [] }),
      "knowledge.rebuild": () => pending,
    });
    const view = await mountDetail();
    await click(buttonByText(view, "重建索引"));
    const modal = view.querySelector(".confirm-modal");
    const copy = modal?.textContent ?? "";
    expect(copy).toContain("全量重新解析");
    expect(copy).toContain("保留既有知识视图");
    expect(copy).toContain("可能调用当前模型");

    await click(buttonByText(modal as ParentNode, "确认重建"));
    expect(callsOf("knowledge.rebuild")).toEqual([[{ id: "kb-1" }]]);
    expect(buttonByText(view, "同步文件")?.disabled).toBe(true);

    await act(async () => {
      resolveRebuild?.({ accepted: true });
    });
    await flush();
    expect(buttonByText(view, "同步文件")?.disabled).toBe(false);
  });

  it("distinguishes a cancelled folder picker from an unavailable picker", async () => {
    stubRpc({
      "knowledge.list": () => ({ knowledgeBases: [summary({ phase: "source-unavailable" })] }),
      "knowledge.wikiTree": () => ({ nodes: [] }),
    });
    vi.mocked(pickDirectoryDetailed).mockResolvedValue({ available: true, path: null });
    const view = await mountDetail({ platform: "win32" });
    expect(view.textContent).toContain("先暂停监听");
    await click(buttonByText(view, "重新选择文件夹"));
    expect(view.textContent).toContain("已取消选择文件夹");
    expect(callsOf("knowledge.update")).toHaveLength(0);

    vi.mocked(pickDirectoryDetailed).mockResolvedValue({ available: false, path: null });
    await click(buttonByText(view, "重新选择文件夹"));
    expect(view.textContent).toContain("当前环境没有可用的文件夹选择器");
    expect(callsOf("knowledge.update")).toHaveLength(0);
  });

  it("rebinds the source directory after a successful picker", async () => {
    stubRpc({
      "knowledge.list": () => ({ knowledgeBases: [summary({ phase: "source-unavailable" })] }),
      "knowledge.wikiTree": () => ({ nodes: [] }),
      "knowledge.update": () => ({
        knowledgeBase: {
          id: "kb-1",
          name: "产品知识库",
          sourceDir: "/Users/test/moved",
          autoOrganize: true,
          watchPaused: false,
          createdAt: "2026-11-01T00:00:00.000Z",
        },
      }),
    });
    vi.mocked(pickDirectoryDetailed).mockResolvedValue({ available: true, path: "/Users/test/moved" });
    const view = await mountDetail();
    await click(buttonByText(view, "重新选择文件夹"));
    expect(callsOf("knowledge.update")).toEqual([[{ id: "kb-1", sourceDir: "/Users/test/moved" }]]);
    expect(view.textContent).toContain("/Users/test/moved");
  });

  it("shows the source path and unbind copy before deleting, and disables while deleting", async () => {
    let resolveRemove: ((value: unknown) => void) | undefined;
    const pending = new Promise<unknown>((resolve) => {
      resolveRemove = resolve;
    });
    let listed = 0;
    stubRpc({
      "knowledge.list": () => {
        listed += 1;
        return listed === 1 ? { knowledgeBases: [summary()] } : { knowledgeBases: [] };
      },
      "knowledge.wikiTree": () => ({ nodes: [] }),
      "knowledge.remove": () => pending,
    });
    const view = await mountDetail();
    await click(buttonByText(view, "删除知识库"));
    const modal = view.querySelector(".confirm-modal");
    const copy = modal?.textContent ?? "";
    expect(copy).toContain("/Users/test/knowledge");
    expect(copy).toContain("聊天记录");
    expect(copy).toContain("解除挂载");

    await click(buttonByText(modal as ParentNode, "确认删除"));
    expect(callsOf("knowledge.remove")).toEqual([[{ id: "kb-1" }]]);
    expect(buttonByText(view, "删除中…")?.disabled).toBe(true);
    expect(buttonByText(view, "取消")?.disabled).toBe(true);

    await act(async () => {
      resolveRemove?.({ removed: true });
    });
    await flush();
    expect(view.textContent).toContain("还没有知识库");
  });
});

describe("KnowledgeBaseView 知识视图与请求序号", () => {
  it("shows readable names without exposing docs/<docId>.md and collapses the wiki tree (I-4, I-8)", async () => {
    stubRpc({
      "knowledge.list": () => ({ knowledgeBases: [summary()] }),
      "knowledge.wikiTree": () => ({
        nodes: [
          {
            name: "docs",
            displayName: "docs",
            relPath: "docs",
            isDir: true,
            children: [
              // 真实后端格式：displayName/name 是可读源相对路径，relPath 是内部 docs/<docId>.md。
              { name: "reports/q4.md", displayName: "reports/q4.md", relPath: "docs/4f7c2a90-uuid.md", isDir: false },
            ],
          },
          {
            name: "topics",
            displayName: "topics",
            relPath: "topics",
            isDir: true,
            children: [
              { name: "arch.md", displayName: "arch.md", relPath: "topics/arch.md", isDir: false },
            ],
          },
        ],
      }),
      "knowledge.wikiFile": () => ({ wikiSha256: "sha-1", body: "# 季度总结\n\n正文内容。", title: "季度总结" }),
    });
    const view = await mountDetail();
    const text = view.textContent ?? "";
    expect(text).toContain("q4.md");
    expect(text).toContain("reports/q4.md");
    expect(text).toContain("topics/arch.md");
    expect(text).not.toContain("4f7c2a90-uuid");

    const q4Button = view.querySelector<HTMLButtonElement>('button[title="reports/q4.md"]');
    expect(q4Button).not.toBeNull();
    expect(view.querySelector('button[title="docs/4f7c2a90-uuid.md"]')).toBeNull();
    await click(q4Button);
    expect(callsOf("knowledge.wikiFile")).toEqual([[{ id: "kb-1", path: "docs/4f7c2a90-uuid.md" }]]);
    expect(view.textContent).toContain("季度总结");
    expect(view.textContent).toContain("正文内容");

    // I-8：收起目录与展开目录切换。
    const toggle = buttonByText(view, "收起目录");
    expect(toggle?.getAttribute("aria-expanded")).toBe("true");
    expect(view.querySelector(".kb-wiki-tree")).not.toBeNull();
    await click(toggle);
    expect(buttonByText(view, "展开目录")?.getAttribute("aria-expanded")).toBe("false");
    expect(view.querySelector(".kb-wiki-tree")).toBeNull();
    expect(view.querySelector(".kb-wiki.tree-collapsed")).not.toBeNull();
    await click(buttonByText(view, "展开目录"));
    expect(view.querySelector(".kb-wiki-tree")).not.toBeNull();
  });

  it("refreshes active wiki and docs tabs when knowledgeChangeSignal increments or maintenance finishes (I-7)", async () => {
    let wikiCalls = 0;
    let docsCalls = 0;
    stubRpc({
      "knowledge.list": () => ({ knowledgeBases: [summary()] }),
      "knowledge.wikiTree": () => {
        wikiCalls += 1;
        return {
          nodes: wikiCalls === 1
            ? []
            : [{ name: "INDEX.md", displayName: "INDEX.md", relPath: "INDEX.md", isDir: false }],
        };
      },
      "knowledge.docs": () => {
        docsCalls += 1;
        return {
          docs: [doc({ docId: `doc-${docsCalls}`, relPath: `docs/item-${docsCalls}.md` })],
          total: 1,
        };
      },
      "knowledge.sync": () => ({ accepted: true }),
      "knowledge.rebuild": () => ({ accepted: true }),
    });

    const view = await mountDetail({ knowledgeChangeSignal: 0 });
    expect(view.textContent).toContain("还没有生成知识视图");
    await rerenderView({ knowledgeChangeSignal: 1 });
    expect(view.textContent).toContain("INDEX.md");
    expect(wikiCalls).toBe(2);

    await click(buttonByText(view, "文档与索引"));
    expect(view.textContent).toContain("docs/item-1.md");
    await rerenderView({ knowledgeChangeSignal: 2 });
    expect(view.textContent).toContain("docs/item-2.md");
    await click(buttonByText(view, "同步文件"));
    expect(view.textContent).toContain("docs/item-3.md");
  });

  it("keeps maintenance buttons and rename locked when mounted or switched into a rebuilding KB (I-9)", async () => {
    stubRpc({
      "knowledge.list": () => ({
        knowledgeBases: [
          summary({ id: "kb-1", name: "正常库", phase: "watching" }),
          summary({
            id: "kb-2",
            name: "重建中库",
            phase: "rebuilding",
            syncingProgress: { completed: 1, total: 5 },
            stats: statsWith(2),
          }),
        ],
      }),
      "knowledge.wikiTree": () => ({ nodes: [] }),
    });
    const view = await mountDetail();
    expect(buttonByText(view, "重命名")?.disabled).toBe(false);
    expect(buttonByText(view, "同步文件")?.disabled).toBe(false);

    await switchBase(view, "重建中库");
    expect(buttonByText(view, "重命名")?.disabled).toBe(true);
    expect(buttonByText(view, "同步文件")?.disabled).toBe(true);
    expect(buttonByText(view, "重建索引")?.disabled).toBe(true);
    expect(buttonByText(view, "删除知识库")?.disabled).toBe(true);
    expect(buttonByText(view, "整理待处理")?.disabled).toBe(true);
    expect(buttonByText(view, "补全此前跳过或截断的扫描件（2 份）")?.disabled).toBe(true);
  });

  it("keeps the newer selection when an older docs response arrives late", async () => {
    const pendingFirst: Array<(value: unknown) => void> = [];
    stubRpc({
      "knowledge.list": () => ({
        knowledgeBases: [
          summary({ id: "kb-1", name: "第一知识库" }),
          summary({ id: "kb-2", name: "第二知识库" }),
        ],
      }),
      "knowledge.wikiTree": () => ({ nodes: [] }),
      "knowledge.docs": (params) => {
        const id = (params as { id: string }).id;
        if (id === "kb-1") {
          return new Promise((resolve) => {
            pendingFirst.push(resolve);
          });
        }
        return { docs: [doc({ docId: "doc-b", relPath: "docs/second.md" })], total: 1 };
      },
    });
    const view = await mountDetail();
    await click(buttonByText(view, "文档与索引"));
    await switchBase(view, "第二知识库");
    await flush();
    expect(view.textContent).toContain("docs/second.md");

    await act(async () => {
      pendingFirst[0]?.({ docs: [doc({ docId: "doc-a", relPath: "docs/first.md" })], total: 1 });
    });
    await flush();
    expect(view.textContent).toContain("docs/second.md");
    expect(view.textContent).not.toContain("docs/first.md");
  });
});

// ---------------------------------------------------------------------------
// M2-2 Task 6：视觉补跑入口与全部视觉 / 旧版 Office 原因文案
// ---------------------------------------------------------------------------

const RETRY_HINT =
  "仅补跑因未开视觉、视觉失败或超过 50 页上限跳过/截断的扫描件；超 10 MB / 500 片文本上限的文档请使用重建索引";

function statsWith(retryableSkippedDocs?: number): KnowledgeBaseSummaryWire["stats"] {
  return {
    ...summary().stats,
    ...(retryableSkippedDocs === undefined ? {} : { retryableSkippedDocs }),
  };
}

describe("KnowledgeBaseView 视觉补跑与原因文案", () => {
  it("renders the retry banner only for a positive count and wires retry + cancel", async () => {
    let retryable: number | undefined = 3;
    let running = false;
    stubRpc({
      "knowledge.list": () => ({
        knowledgeBases: [summary({ stats: statsWith(retryable), ...(running ? { retryingSkipped: true } : {}) })],
      }),
      "knowledge.wikiTree": () => ({ nodes: [] }),
      "knowledge.retrySkipped": (params) => {
        if ((params as { cancel?: boolean } | undefined)?.cancel === true) {
          running = false;
          return { accepted: true, queuedCount: 0 };
        }
        running = true;
        return { accepted: true, queuedCount: 3 };
      },
    });
    const view = await mountDetail();
    const retryButton = buttonByText(view, "补全此前跳过或截断的扫描件（3 份）");
    expect(retryButton).not.toBeNull();
    expect(view.textContent).toContain(RETRY_HINT);

    await click(retryButton);
    expect(callsOf("knowledge.retrySkipped")).toEqual([[{ id: "kb-1" }]]);
    const cancelButton = buttonByText(view, "取消补跑");
    expect(cancelButton).not.toBeNull();
    await click(cancelButton);
    expect(callsOf("knowledge.retrySkipped")).toEqual([
      [{ id: "kb-1" }],
      [{ id: "kb-1", cancel: true }],
    ]);

    // 为 0 或未提供时整个提示条与按钮都不显示。
    retryable = 0;
    await rerenderView({ knowledgeChangeSignal: 1 });
    expect(view.textContent).not.toContain("补全此前跳过或截断的扫描件");
    expect(view.textContent).not.toContain(RETRY_HINT);
    retryable = undefined;
    await rerenderView({ knowledgeChangeSignal: 2 });
    expect(view.textContent).not.toContain("补全此前跳过或截断的扫描件");
  });

  it("unlocks maintenance after a no-op cancel without any knowledge/changed push (G4-I2)", async () => {
    let running = true;
    stubRpc({
      "knowledge.list": () => ({
        knowledgeBases: [summary({ stats: statsWith(3), ...(running ? { retryingSkipped: true } : {}) })],
      }),
      "knowledge.wikiTree": () => ({ nodes: [] }),
      "knowledge.retrySkipped": (params) => {
        // 补跑恰在点击前结束：宿主走幂等 no-op，返回 200 且不发 knowledge/changed。
        expect((params as { cancel?: boolean } | undefined)?.cancel).toBe(true);
        running = false;
        return { accepted: true, queuedCount: 0 };
      },
    });
    const view = await mountDetail();
    expect(buttonByText(view, "取消补跑")).not.toBeNull();
    expect(buttonByText(view, "同步文件")?.disabled).toBe(true);
    const listCallsBefore = callsOf("knowledge.list").length;

    await click(buttonByText(view, "取消补跑"));

    // 绝不推进 knowledgeChangeSignal：解锁只能来自取消成功后的主动刷新。
    expect(callsOf("knowledge.list").length).toBeGreaterThan(listCallsBefore);
    expect(buttonByText(view, "取消补跑")).toBeNull();
    expect(buttonByText(view, "同步文件")?.disabled).toBe(false);
    expect(view.textContent).toContain("已取消补跑");
  });

  it("humanizes knowledge-vision-disabled instead of rendering the raw code", async () => {
    stubRpc({
      "knowledge.list": () => ({ knowledgeBases: [summary({ stats: statsWith(2) })] }),
      "knowledge.wikiTree": () => ({ nodes: [] }),
      "knowledge.retrySkipped": () => {
        throw Object.assign(new Error("knowledge-vision-disabled"), { code: "knowledge-vision-disabled" });
      },
    });
    const view = await mountDetail();
    await click(buttonByText(view, "补全此前跳过或截断的扫描件（2 份）"));
    expect(view.textContent).toContain("未开启视觉转写，请先在设置中启用视觉模型");
    expect(view.textContent).not.toContain("knowledge-vision-disabled");
  });

  it("renders readable copy for the 6 vision reasons and all 13 legacy Office status reasons", async () => {
    const reasons: ReadonlyArray<readonly [string, "indexed" | "partial" | "skipped", string]> = [
      ["needs-vision", "skipped", "未开启视觉转写，该图片或扫描件已跳过"],
      ["partial-needs-vision", "partial", "文字页已入库，扫描页因未开启视觉转写而跳过"],
      ["vision-page-limit", "partial", "视觉转写达到单文件页数上限，仅转写了前若干页"],
      ["vision-native-unavailable", "skipped", "视觉转写不可用：本机缺少图像缩放或 PDF 渲染能力"],
      ["vision-network-blocked", "skipped", "视觉转写请求被网络策略拦截"],
      ["vision-failed", "skipped", "视觉转写失败"],
      ["legacy-doc-file-coordinates", "indexed", "旧版 Word 文档已完整提取，引用定位到文件级"],
      ["legacy-doc-headers-footers-unsupported", "partial", "页眉页脚/文本框等辅助内容可能未完整提取，正文仍保留"],
      ["legacy-doc-fastsave-unsupported", "skipped", "旧版 Word 快速保存文件暂不支持，已跳过"],
      ["legacy-doc-version-unsupported", "skipped", "旧版 Word（Word 95 及更早版本）暂不支持，已跳过"],
      ["legacy-doc-unsupported", "skipped", "旧版 Word 文档暂不支持"],
      ["legacy-xls-biff5-unsupported", "skipped", "旧版 Excel（BIFF5）暂不支持"],
      ["legacy-xls-unsupported", "skipped", "旧版 Excel 文档暂不支持"],
      ["legacy-ppt-incremental-unsupported", "skipped", "旧版 PPT 增量保存文件暂不支持"],
      ["legacy-ppt-unsupported", "skipped", "旧版 PPT 文档暂不支持"],
      ["legacy-office-container-mismatch", "skipped", "文件扩展名与内部格式不一致"],
      ["encrypted", "skipped", "文件已加密，无法读取内容"],
      ["corrupt-ole2", "skipped", "文件结构损坏，无法读取内容"],
      ["text-truncated", "partial", "文本超过单文档提取上限，已截断保留前部内容"],
    ];
    stubRpc({
      "knowledge.list": () => ({ knowledgeBases: [summary()] }),
      "knowledge.docs": () => ({
        docs: reasons.map(([reason, docStatus], index) =>
          doc({
            docId: `doc-${String(index)}`,
            relPath: `docs/reason-${String(index)}.pdf`,
            status: docStatus,
            statusReason: reason,
          }),
        ),
        total: reasons.length,
      }),
    });
    const view = await mountDetail();
    await click(buttonByText(view, "文档与索引"));
    const text = view.textContent ?? "";
    for (const [reason, , label] of reasons) {
      expect(text, reason).toContain(label);
      expect(text, reason).not.toContain(reason);
    }
    expect(text).toContain("解析说明：旧版 Word 文档已完整提取，引用定位到文件级");
  });
});

// ---------------------------------------------------------------------------
// M2-2 final D-I2：权威 retryingSkipped 状态机（取消入口独立于候选计数）
// ---------------------------------------------------------------------------

function cardByName(scope: ParentNode, name: string): HTMLButtonElement | null {
  const match = Array.from(scope.querySelectorAll("button.kb-card")).find(
    (button) => button.querySelector(".kb-card-name")?.textContent === name,
  );
  return (match as HTMLButtonElement | undefined) ?? null;
}

/** 维护页之间切换：先返回列表，再打开另一张卡片。 */
async function switchBase(view: HTMLDivElement, name: string): Promise<void> {
  await click(buttonByText(view, "返回列表"));
  await click(cardByName(view, name));
}

describe("KnowledgeBaseView 权威补跑状态机 (D-I2)", () => {
  it("restores cancel from retryingSkipped on remount and A→B→A even with zero candidates", async () => {
    const kbA = summary({ id: "kb-1", name: "库A", retryingSkipped: true, stats: statsWith(0) });
    const kbB = summary({ id: "kb-2", name: "库B", stats: statsWith(0) });
    stubRpc({
      "knowledge.list": () => ({ knowledgeBases: [kbA, kbB] }),
      "knowledge.wikiTree": () => ({ nodes: [] }),
    });
    const view = await mountDetail();
    // 计数为 0 但权威在途：取消入口仍显示，且无重复提交按钮。
    expect(view.textContent).toContain("正在补全扫描件…");
    expect(buttonByText(view, "取消补跑")).not.toBeNull();
    expect(buttonByText(view, "补全此前跳过或截断的扫描件（0 份）")).toBeNull();
    // 切到 B 再回 A：取消入口恢复。
    await switchBase(view, "库B");
    expect(buttonByText(view, "取消补跑")).toBeNull();
    await switchBase(view, "库A");
    expect(buttonByText(view, "取消补跑")).not.toBeNull();
    // 真正卸载并重新挂载：从权威线缆恢复。
    await unmountView();
    const remounted = await mountDetail();
    expect(remounted.textContent).toContain("正在补全扫描件…");
    expect(buttonByText(remounted, "取消补跑")).not.toBeNull();
  });

  it("restores cancel across real unmount while retryPending was latched locally", async () => {
    let running = false;
    stubRpc({
      "knowledge.list": () => ({
        knowledgeBases: [summary({ id: "kb-1", name: "库A", ...(running ? { retryingSkipped: true } : {}), stats: statsWith(2) })],
      }),
      "knowledge.wikiTree": () => ({ nodes: [] }),
      "knowledge.retrySkipped": () => {
        running = true;
        return { accepted: true, queuedCount: 2 };
      },
    });
    const view = await mountDetail();
    await click(buttonByText(view, "补全此前跳过或截断的扫描件（2 份）"));
    expect(buttonByText(view, "取消补跑")).not.toBeNull();

    await unmountView();
    const remounted = await mountDetail();
    expect(buttonByText(remounted, "取消补跑")).not.toBeNull();
  });

  it("clears cancel on a failure terminal while candidates remain and re-enables submit", async () => {
    let running = true;
    stubRpc({
      "knowledge.list": () => ({
        knowledgeBases: [summary({ stats: statsWith(2), ...(running ? { retryingSkipped: true } : {}) })],
      }),
      "knowledge.wikiTree": () => ({ nodes: [] }),
    });
    const view = await mountDetail();
    expect(buttonByText(view, "取消补跑")).not.toBeNull();
    const submit = buttonByText(view, "补全此前跳过或截断的扫描件（2 份）");
    expect(submit?.disabled).toBe(true);
    // 失败终态：权威标记清除，候选仍 >0，取消消失、提交恢复可用。
    running = false;
    await rerenderView({ knowledgeChangeSignal: 1 });
    expect(buttonByText(view, "取消补跑")).toBeNull();
    expect(buttonByText(view, "补全此前跳过或截断的扫描件（2 份）")?.disabled).toBe(false);
  });

  it("keeps cancel when a settings change zeroes the candidate count mid-run", async () => {
    let count = 2;
    stubRpc({
      "knowledge.list": () => ({ knowledgeBases: [summary({ retryingSkipped: true, stats: statsWith(count) })] }),
      "knowledge.wikiTree": () => ({ nodes: [] }),
    });
    const view = await mountDetail();
    expect(buttonByText(view, "取消补跑")).not.toBeNull();
    count = 0;
    await rerenderView({ knowledgeChangeSignal: 1 });
    expect(buttonByText(view, "取消补跑")).not.toBeNull();
  });

  it("never latches running for a zero-queuedCount acceptance", async () => {
    stubRpc({
      "knowledge.list": () => ({ knowledgeBases: [summary({ stats: statsWith(2) })] }),
      "knowledge.wikiTree": () => ({ nodes: [] }),
      "knowledge.retrySkipped": () => ({ accepted: true, queuedCount: 0 }),
    });
    const view = await mountDetail();
    await click(buttonByText(view, "补全此前跳过或截断的扫描件（2 份）"));
    expect(callsOf("knowledge.retrySkipped")).toEqual([[{ id: "kb-1" }]]);
    expect(view.textContent).toContain("没有需要补全的扫描件");
    expect(buttonByText(view, "取消补跑")).toBeNull();
  });

  it("retains the running cancel entry when a cancel request fails", async () => {
    stubRpc({
      "knowledge.list": () => ({ knowledgeBases: [summary({ retryingSkipped: true, stats: statsWith(2) })] }),
      "knowledge.wikiTree": () => ({ nodes: [] }),
      "knowledge.retrySkipped": () => {
        throw Object.assign(new Error("knowledge-base-busy"), { code: "knowledge-base-busy" });
      },
    });
    const view = await mountDetail();
    await click(buttonByText(view, "取消补跑"));
    // 取消失败：权威在途不变，取消入口仍在，错误可读。
    expect(buttonByText(view, "取消补跑")).not.toBeNull();
    expect(view.textContent).toContain("知识库正在执行维护任务，请稍后重试");
  });

  it("disables duplicate submit and other maintenance controls while a retry is running", async () => {
    stubRpc({
      "knowledge.list": () => ({ knowledgeBases: [summary({ retryingSkipped: true, stats: statsWith(3) })] }),
      "knowledge.wikiTree": () => ({ nodes: [] }),
    });
    const view = await mountDetail();
    const submit = buttonByText(view, "补全此前跳过或截断的扫描件（3 份）");
    expect(submit?.disabled).toBe(true);
    expect(buttonByText(view, "重命名")?.disabled).toBe(true);
    expect(buttonByText(view, "同步文件")?.disabled).toBe(true);
    expect(buttonByText(view, "重建索引")?.disabled).toBe(true);
    expect(buttonByText(view, "取消补跑")?.disabled).toBe(false);
    await click(submit);
    expect(callsOf("knowledge.retrySkipped")).toEqual([]);
  });

  it("ignores late retrySkipped resolve/reject responses after switching bases and switching back (D2-M2)", async () => {
    let settleFirst!: { resolve: (value: { accepted: boolean; queuedCount: number }) => void; reject: (error: Error) => void };
    let settleSecond!: { resolve: (value: { accepted: boolean; queuedCount: number }) => void; reject: (error: Error) => void };
    let callIndex = 0;
    const kbA = summary({ id: "kb-1", name: "库A", stats: statsWith(2) });
    const kbB = summary({ id: "kb-2", name: "库B", stats: statsWith(1) });
    stubRpc({
      "knowledge.list": () => ({ knowledgeBases: [kbA, kbB] }),
      "knowledge.wikiTree": () => ({ nodes: [] }),
      "knowledge.retrySkipped": () => new Promise((resolve, reject) => {
        callIndex += 1;
        if (callIndex === 1) settleFirst = { resolve, reject };
        else settleSecond = { resolve, reject };
      }),
    });
    const view = await mountDetail();
    await act(async () => {
      buttonByText(view, "补全此前跳过或截断的扫描件（2 份）")?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    // 切到 库B：在 库A 晚到成功前/后均不污染 库B 的按钮或提示。
    await switchBase(view, "库B");
    await act(async () => {
      settleFirst.resolve({ accepted: true, queuedCount: 2 });
    });
    await flush();
    expect(buttonByText(view, "取消补跑")).toBeNull();
    expect(view.textContent).not.toContain("已开始补全");
    expect(buttonByText(view, "补全此前跳过或截断的扫描件（1 份）")?.disabled).toBe(false);

    // 再发起 库B 补跑，迅速 B → A → B 后让旧请求失败，断言新视图不出现错误或残留待决。
    await act(async () => {
      buttonByText(view, "补全此前跳过或截断的扫描件（1 份）")?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await switchBase(view, "库A");
    await switchBase(view, "库B");
    await act(async () => {
      settleSecond.reject(Object.assign(new Error("knowledge-vision-disabled"), { code: "knowledge-vision-disabled" }));
    });
    await flush();
    expect(view.textContent).not.toContain("未开启视觉转写");
    expect(buttonByText(view, "取消补跑")).toBeNull();
    expect(buttonByText(view, "补全此前跳过或截断的扫描件（1 份）")?.disabled).toBe(false);
  });

  it("ignores late cancel responses after switching bases (D2-M2)", async () => {
    let resolveCancel!: (value: { accepted: boolean; queuedCount: number }) => void;
    const kbA = summary({ id: "kb-1", name: "库A", retryingSkipped: true, stats: statsWith(2) });
    const kbB = summary({ id: "kb-2", name: "库B", stats: statsWith(0) });
    stubRpc({
      "knowledge.list": () => ({ knowledgeBases: [kbA, kbB] }),
      "knowledge.wikiTree": () => ({ nodes: [] }),
      "knowledge.retrySkipped": () => new Promise((resolve) => { resolveCancel = resolve; }),
    });
    const view = await mountDetail();
    await act(async () => {
      buttonByText(view, "取消补跑")?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await switchBase(view, "库B");
    await act(async () => {
      resolveCancel({ accepted: true, queuedCount: 0 });
    });
    await flush();
    expect(view.textContent).not.toContain("已取消补跑");
    expect(buttonByText(view, "取消补跑")).toBeNull();
  });

  it("disables retry submit while phase is source-unavailable while keeping reselect and cancel available", async () => {
    let retryingSkipped = false;
    stubRpc({
      "knowledge.list": () => ({
        knowledgeBases: [summary({ phase: "source-unavailable", retryingSkipped, stats: statsWith(2) })],
      }),
      "knowledge.wikiTree": () => ({ nodes: [] }),
    });
    const view = await mountDetail();
    expect(buttonByText(view, "补全此前跳过或截断的扫描件（2 份）")?.disabled).toBe(true);
    expect(buttonByText(view, "重新选择文件夹")?.disabled).toBe(false);

    retryingSkipped = true;
    await rerenderView({ knowledgeChangeSignal: 1 });
    expect(buttonByText(view, "取消补跑")?.disabled).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// 列表页 ⇄ 整页维护页（对齐专家团导航模型）
// ---------------------------------------------------------------------------

describe("KnowledgeBaseView 列表页与整页维护页", () => {
  const twoBases = {
    "knowledge.list": () => ({
      knowledgeBases: [summary(), summary({ id: "kb-2", name: "第二个库", sourceDir: "/Users/test/second" })],
    }),
    "knowledge.wikiTree": () => ({ nodes: [] }),
  };

  it("lands on the card list without opening any knowledge base", async () => {
    stubRpc(twoBases);
    const view = await mount();

    expect(view.querySelectorAll(".kb-card")).toHaveLength(2);
    expect(buttonByText(view, "新建知识库")).not.toBeNull();
    expect(buttonByText(view, "重命名")).toBeNull();
    expect(buttonByText(view, "知识视图")).toBeNull();
    expect(view.textContent).not.toContain("选择左侧知识库查看维护状态。");
  });

  it("opens a full-page maintenance view and hides the card list", async () => {
    stubRpc(twoBases);
    const view = await mount();

    await click(cardByName(view, "第二个库"));

    expect(buttonByText(view, "重命名")).not.toBeNull();
    expect(buttonByText(view, "知识视图")).not.toBeNull();
    expect(view.textContent).toContain("第二个库");
    expect(view.querySelectorAll(".kb-card")).toHaveLength(0);
    expect(buttonByText(view, "新建知识库")).toBeNull();
  });

  it("returns to the card list from the bottom action bar", async () => {
    stubRpc(twoBases);
    const view = await mount();
    await click(cardByName(view, "产品知识库"));

    await click(buttonByText(view, "返回列表"));

    expect(view.querySelectorAll(".kb-card")).toHaveLength(2);
    expect(buttonByText(view, "重命名")).toBeNull();
    expect(buttonByText(view, "返回列表")).toBeNull();
  });

  it("keeps the list landing when a knowledge change signal refreshes the list", async () => {
    stubRpc(twoBases);
    const view = await mount();

    await rerenderView({ knowledgeChangeSignal: 1 });

    expect(view.querySelectorAll(".kb-card")).toHaveLength(2);
    expect(buttonByText(view, "重命名")).toBeNull();
  });

  it("returns to the list after creating a knowledge base", async () => {
    const created = summary({ id: "kb-new", name: "新建的库", sourceDir: "/Users/test/new" });
    let exists = false;
    stubRpc({
      "knowledge.list": () => ({ knowledgeBases: exists ? [created] : [] }),
      "knowledge.create": () => {
        exists = true;
        return { knowledgeBase: { ...created } };
      },
      "knowledge.wikiTree": () => ({ nodes: [] }),
    });
    const view = await mount();
    await click(buttonByText(view, "新建知识库"));
    const modal = view.querySelector(".confirm-modal") as ParentNode;
    const name = modal.querySelector<HTMLInputElement>('input[aria-label="知识库名称"]');
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set;
      setter?.call(name, "新建的库");
      name?.dispatchEvent(new Event("input", { bubbles: true }));
    });
    vi.mocked(pickDirectoryDetailed).mockResolvedValue({ available: true, path: "/Users/test/new" });
    await click(buttonByText(modal, "选择文件夹"));
    await click(buttonByText(modal, "创建"));

    expect(view.querySelectorAll(".kb-card")).toHaveLength(1);
    expect(cardByName(view, "新建的库")).not.toBeNull();
    expect(buttonByText(view, "重命名")).toBeNull();
    expect(view.textContent).toContain("知识库已创建，前往对话勾选后即可提问");
  });

  it("returns to the list after removing the opened knowledge base", async () => {
    let removed = false;
    stubRpc({
      "knowledge.list": () => ({
        knowledgeBases: removed
          ? [summary({ id: "kb-2", name: "第二个库" })]
          : [summary(), summary({ id: "kb-2", name: "第二个库" })],
      }),
      "knowledge.remove": () => {
        removed = true;
        return { removed: true };
      },
      "knowledge.wikiTree": () => ({ nodes: [] }),
    });
    const view = await mount();
    await click(cardByName(view, "产品知识库"));

    await click(buttonByText(view, "删除知识库"));
    await click(buttonByText(view.querySelector(".confirm-modal") as ParentNode, "确认删除"));

    expect(view.querySelectorAll(".kb-card")).toHaveLength(1);
    expect(cardByName(view, "第二个库")).not.toBeNull();
    expect(buttonByText(view, "重命名")).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// 详情页骨架对齐专家团编辑器：page-head + 分组 section + 同一套按钮与说明文字
// ---------------------------------------------------------------------------

describe("KnowledgeBaseView 详情页骨架（对齐专家团）", () => {
  async function openBase(): Promise<HTMLDivElement> {
    stubRpc({
      "knowledge.list": () => ({ knowledgeBases: [summary()] }),
      "knowledge.wikiTree": () => ({ nodes: [] }),
    });
    const view = await mount();
    await click(cardByName(view, "产品知识库"));
    return view;
  }

  it("renders a page head with the base name, source path and a small rename button", async () => {
    const view = await openBase();
    const head = view.querySelector(".page-head");
    expect(head).not.toBeNull();
    expect(head?.querySelector("h1")?.textContent).toBe("产品知识库");
    expect(head?.querySelector(".hint-text")?.textContent).toBe("/Users/test/knowledge");

    const rename = buttonByText(view, "重命名");
    expect(rename).not.toBeNull();
    expect(rename?.className).toContain("btn");
    expect(rename?.className).not.toContain("filter-tab");
    expect(head?.contains(rename as Node)).toBe(true);
  });

  it("groups status and library content into labelled sections", async () => {
    const view = await openBase();
    const sections = Array.from(view.querySelectorAll(".team-editor-section"));
    expect(sections).toHaveLength(2);

    for (const section of sections) {
      const labelId = section.getAttribute("aria-labelledby");
      expect(labelId).not.toBeNull();
      expect(section.querySelector("h2")?.id).toBe(labelId);
    }
    expect(sections[0]?.querySelector("h2")?.textContent).toBe("状态与维护");
    expect(sections[1]?.querySelector("h2")?.textContent).toBe("库内容");

    const status = Array.from(sections[0]?.querySelectorAll("p") ?? []).find((p) =>
      (p.textContent ?? "").startsWith("当前状态："),
    );
    expect(status?.className).toContain("hint-text");
  });

  it("keeps the three tabs inside the content section", async () => {
    const view = await openBase();
    const sections = view.querySelectorAll(".team-editor-section");
    const content = sections[1];
    expect(content).not.toBeUndefined();
    for (const label of ["知识视图", "文档与索引", "整理事件"]) {
      expect(content?.querySelector(`button.filter-tab`) !== null).toBe(true);
      expect(Array.from(content?.querySelectorAll("button") ?? []).some((b) => b.textContent === label)).toBe(true);
    }
  });
});
