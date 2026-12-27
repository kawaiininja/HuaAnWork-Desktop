import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, vi } from "vitest";

import { createSubagentRunRegistry } from "../../src/huaanwork-host/subagent-runs.ts";
import { createExpertTeamRunRegistry } from "../../src/huaanwork-host/expert-team/runs.ts";
import { emptyAttachments } from "../../src/huaanwork-guardrails/agent-attachments.ts";
import { apply as applyPresentAs } from "../../src/huaanwork-guardrails/present-as.ts";
import { createSystemSkillLeaseStore, type SystemSkillLeaseStore } from "../../src/huaanwork-host/system-skill-leases.ts";
import { validTeam } from "../fixtures/expert-team/team.ts";

// Transparent spawnSync wrapper: the snapshot tests below assert the blocking
// budget on the real calls; every other test still executes the real binary.
vi.mock("node:child_process", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:child_process")>();
  return { ...actual, spawnSync: vi.fn(actual.spawnSync) };
});

type StreamChunk =
  | { type: "text-delta"; index: number; text: string }
  | { type: "reasoning-delta"; index: number; text: string }
  | { type: "block-end"; index: number; block: { type: "reasoning"; text: string } }
  | { type: "finish"; reason: { kind: string } };

type ToolResult = {
  isError: boolean;
  value?: unknown;
  content: { type: string; text?: string }[];
  error?: unknown;
};

type Execute = (
  execution: {
    name: string;
    callId?: string;
    arguments?: unknown;
    agent?: { id?: string; session?: { id?: string } };
  },
  next: () => Promise<ToolResult>,
) => Promise<ToolResult>;

type Runs = ReturnType<typeof createSubagentRunRegistry>;

const PARENT_SESSION = "huaanwork-parent-session";
const CHILD_SESSION = "huaanwork-child-session";
const SNAPSHOT_OWNER = "huaanwork-diff-owner";
const parentAgent = { session: { id: PARENT_SESSION } };
const childAgent = { session: { id: CHILD_SESSION } };
const ownerAgent = { id: SNAPSHOT_OWNER };

function createRuns(): Runs {
  return createSubagentRunRegistry({ activityFlushMs: 0, emit: () => undefined });
}

/**
 * 登记一个 @ 运行并把 child 会话绑到它:此后 `ownsChild(childId)` 为真。
 * 预留与上游绑定都走真实入口,不直接改 registry 内部索引。
 */
function registerChild(runs: Runs, childId = CHILD_SESSION, parentSessionId = PARENT_SESSION): string {
  const runId = runs.begin({ parentSessionId, kind: "legacy", label: "@review" });
  runs.reserveChild(runId, childId);
  runs.bindUpstreamStart({ hostRunId: runId, upstreamRunId: `upstream-${childId}`, childId });
  return runId;
}

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

type SoleWriter = { soleCapWriterSessionId(): string | undefined };

function createCtx(workspaceRoot = "/tmp/pinned", subagentRuns?: Runs, scheduler?: SoleWriter) {
  const listeners: Record<string, ((...args: never[]) => unknown)[]> = {};
  const emitted: unknown[] = [];
  const ctx = {
    huaanworkWorkspaceRoot: { current: workspaceRoot },
    ...(subagentRuns === undefined ? {} : { huaanworkSubagentRuns: subagentRuns }),
    ...(scheduler === undefined ? {} : { huaanworkTurnScheduler: scheduler }),
    huaanworkEmit(event: unknown) {
      emitted.push(event);
    },
    on(event: string, listener: (...args: never[]) => unknown) {
      if (!listeners[event]) listeners[event] = [];
      listeners[event].push(listener);
    },
  };
  return { ctx, listeners, emitted };
}

test("bridge emits tokens from llm/stream without writing stdout", async () => {
  const { apply } = await import("../../src/huaanwork-guardrails/bridge.ts");
  const { ctx, listeners, emitted } = createCtx();
  const originalWrite = process.stdout.write;
  const writes: unknown[] = [];
  process.stdout.write = ((chunk: unknown) => {
    writes.push(chunk);
    return true;
  }) as typeof process.stdout.write;

  try {
    apply(ctx as never);
    const wrap = listeners["llm/stream"]?.[0] as (
      options: unknown,
      next: () => AsyncIterable<StreamChunk>,
    ) => AsyncIterable<StreamChunk>;
    async function* next() {
      yield { type: "text-delta" as const, index: 0, text: "Hel" };
      yield { type: "text-delta" as const, index: 0, text: "lo" };
      yield { type: "finish" as const, reason: { kind: "stop" } };
    }
    const chunks: StreamChunk[] = [];
    for await (const chunk of wrap({}, next)) chunks.push(chunk);
    assert.deepEqual(
      emitted.filter((event) => (event as { event?: string }).event === "token"),
      [
        { event: "token", text: "Hel" },
        { event: "token", text: "lo" },
      ],
    );
    assert.equal(chunks.length, 3);
    assert.equal(writes.length, 0);
  } finally {
    process.stdout.write = originalWrite;
  }
});

test("bridge caps tool output on tool/end and does not grow already truncated payloads", async () => {
  const { apply } = await import("../../src/huaanwork-guardrails/bridge.ts");
  const { ctx, listeners, emitted } = createCtx();
  apply(ctx as never);
  const execute = listeners["tools/execute"]?.[0] as Execute;

  const huge = "x".repeat(32 * 1024 + 8);
  const capped = await execute(
    { name: "bash", callId: "big" },
    async () => ({
      isError: false,
      value: { stdout: huge, stderr: "err" },
      content: [{ type: "text", text: huge + "err" }],
    }),
  );
  const cappedText = capped.content[0]?.text ?? "";
  assert.equal(cappedText.length < huge.length + 3, true);
  assert.match(cappedText, /已截断/);
  assert.equal(cappedText.endsWith("err"), true);
  assert.deepEqual(
    emitted.find((event) => (event as { event?: string }).event === "tool/start"),
    { event: "tool/start", name: "bash", callId: "big" },
  );
  const ended = emitted.find(
    (event) => (event as { event?: string; name?: string }).event === "tool/end" && (event as { name?: string }).name === "bash",
  ) as { truncated?: boolean };
  assert.equal(ended.truncated, true);

  emitted.length = 0;
  const already = await execute(
    { name: "bash", callId: "trunc" },
    async () => ({
      isError: false,
      value: { stdout: "payload", stderr: "ignored", truncated: true },
      content: [{ type: "text", text: "payload" }],
    }),
  );
  assert.equal(already.content[0]?.text, "payload");
  assert.notEqual(already.content[0]?.text, "payloadignored");
  const truncatedEnd = emitted.find((event) => (event as { event?: string }).event === "tool/end") as {
    truncated?: boolean;
  };
  assert.equal(truncatedEnd.truncated, true);
});

test("bridge emits a diff event from git_diff stdout", async () => {
  const { apply } = await import("../../src/huaanwork-guardrails/bridge.ts");
  const { ctx, listeners, emitted } = createCtx();
  apply(ctx as never);
  const execute = listeners["tools/execute"]?.[0] as Execute;
  await execute(
    { name: "git_diff", callId: "d1" },
    async () => ({
      isError: false,
      value: { stdout: "diff --git a/a.txt b/a.txt\n", stderr: "" },
      content: [{ type: "text", text: "diff --git a/a.txt b/a.txt\n" }],
    }),
  );
  assert.deepEqual(
    emitted.find((event) => (event as { event?: string }).event === "diff"),
    { event: "diff", text: "diff --git a/a.txt b/a.txt\n" },
  );
});

test("bridge diff snapshot includes untracked new files", async () => {
  const { apply } = await import("../../src/huaanwork-guardrails/bridge.ts");
  const root = mkdtempSync(join(tmpdir(), "huaanwork-bridge-diff-"));
  const originalWrite = process.stdout.write;
  const writes: unknown[] = [];
  process.stdout.write = ((chunk: unknown) => {
    writes.push(chunk);
    return true;
  }) as typeof process.stdout.write;

  try {
    assert.equal(spawnSync("git", ["init", "-q", "--template=/dev/null"], { cwd: root }).status, 0);
    writeFileSync(join(root, "brand-new.txt"), "hello from write\n");
    const { ctx, listeners, emitted } = createCtx(root);
    apply(ctx as never);
    const execute = listeners["tools/execute"]?.[0] as Execute;
    await execute(
      { name: "write", callId: "w1", agent: ownerAgent },
      async () => ({
        isError: false,
        content: [{ type: "text", text: "ok" }],
      }),
    );
    const diff = emitted.find((event) => (event as { event?: string }).event === "diff") as {
      text?: string;
      sessionId?: string;
    };
    assert.ok(diff?.text?.includes("brand-new.txt"), diff?.text);
    assert.equal(diff.sessionId, SNAPSHOT_OWNER, "an owned snapshot stays attributed to its session");
    const status = spawnSync("git", ["status", "--porcelain"], { cwd: root, encoding: "utf8" });
    assert.match(status.stdout, /\?\? brand-new\.txt/);
    assert.equal(writes.length, 0);
  } finally {
    process.stdout.write = originalWrite;
    rmSync(root, { recursive: true, force: true });
  }
});

test("a large untracked tree stays within the per-call git timeout and the untracked-diff cap", async () => {
  const { workspaceDiff } = await import("../../src/huaanwork-guardrails/bridge.ts");
  const { createGitWorkBudget, GIT_SNAPSHOT_MAX_UNTRACKED_DIFFS } = await import(
    "../../src/huaanwork-guardrails/git-budget.ts"
  );
  const root = mkdtempSync(join(tmpdir(), "huaanwork-bridge-budget-"));
  try {
    assert.equal(spawnSync("git", ["init", "-q", "--template=/dev/null"], { cwd: root }).status, 0);
    for (let index = 0; index <= GIT_SNAPSHOT_MAX_UNTRACKED_DIFFS; index += 1) {
      writeFileSync(join(root, `untracked-${index}.txt`), `body ${index}\n`);
    }
    vi.mocked(spawnSync).mockClear();
    const text = workspaceDiff(root, createGitWorkBudget(60_000));
    assert.ok(text?.includes("untracked-0.txt"), "the first untracked file still reaches the snapshot");

    const calls = vi.mocked(spawnSync).mock.calls;
    for (const [, , options] of calls) {
      assert.equal(typeof options?.timeout, "number", "every blocking git call needs a timeout");
      assert.ok((options?.timeout ?? 0) > 0 && (options?.timeout ?? 0) <= 1_500, "the timeout must stay under 1.5 s");
    }
    const untrackedDiffs = calls.filter(([command, argv]) =>
      command === "git" && Array.isArray(argv) && argv[0] === "diff" && argv[1] === "--no-index"
    );
    assert.equal(
      untrackedDiffs.length,
      GIT_SNAPSHOT_MAX_UNTRACKED_DIFFS,
      "the snapshot stops after the configured number of untracked diffs",
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a spent git budget skips spawning instead of passing timeout: 0", async () => {
  const { workspaceDiff } = await import("../../src/huaanwork-guardrails/bridge.ts");
  const { createGitWorkBudget } = await import("../../src/huaanwork-guardrails/git-budget.ts");
  vi.mocked(spawnSync).mockClear();
  assert.equal(workspaceDiff(process.cwd(), createGitWorkBudget(0)), undefined);
  assert.equal(
    vi.mocked(spawnSync).mock.calls.length,
    0,
    "spawnSync reads timeout: 0 as 'no timeout', so a spent budget must not call it at all",
  );
});

test("write lands on disk and the diff snapshot is nonempty", async () => {
  const { apply } = await import("../../src/huaanwork-guardrails/bridge.ts");
  const root = mkdtempSync(join(tmpdir(), "huaanwork-bridge-write-"));
  try {
    assert.equal(spawnSync("git", ["init", "-q", "--template=/dev/null"], { cwd: root }).status, 0);
    const { ctx, listeners, emitted } = createCtx(root);
    apply(ctx as never);
    const execute = listeners["tools/execute"]?.[0] as Execute;
    await execute({ name: "write", callId: "w-land", arguments: { path: "a.txt", content: "hi" }, agent: ownerAgent }, async () => {
      writeFileSync(join(root, "a.txt"), "hi");
      return { isError: false, content: [{ type: "text", text: "ok" }] };
    });
    assert.equal(readFileSync(join(root, "a.txt"), "utf8"), "hi");
    const diff = emitted.find((event) => (event as { event?: string }).event === "diff") as { text?: string };
    assert.ok(diff?.text && diff.text.length > 0, "diff snapshot must be nonempty");
    assert.ok(diff.text.includes("a.txt"), diff.text);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a write with no owning session skips the snapshot and emits no diff", async () => {
  const { apply } = await import("../../src/huaanwork-guardrails/bridge.ts");
  const root = mkdtempSync(join(tmpdir(), "huaanwork-bridge-ownerless-"));
  const executeWrite = async (scheduler?: SoleWriter): Promise<unknown[]> => {
    const { ctx, listeners, emitted } = createCtx(root, undefined, scheduler);
    apply(ctx as never);
    const execute = listeners["tools/execute"]?.[0] as Execute;
    await execute({ name: "write", callId: "w-ownerless" }, async () => ({
      isError: false,
      content: [{ type: "text", text: "ok" }],
    }));
    return emitted;
  };
  try {
    assert.equal(spawnSync("git", ["init", "-q", "--template=/dev/null"], { cwd: root }).status, 0);
    writeFileSync(join(root, "brand-new.txt"), "hello from an ownerless write\n");
    vi.mocked(spawnSync).mockClear();

    // 没有调度器,或调度器看不出唯一的占名额写者:都不猜归属。
    const withoutScheduler = await executeWrite();
    const withAmbiguousScheduler = await executeWrite({ soleCapWriterSessionId: () => undefined });
    for (const emitted of [withoutScheduler, withAmbiguousScheduler]) {
      assert.equal(
        emitted.some((event) => (event as { event?: string }).event === "diff"),
        false,
        "the client drops an ownerless diff, so the host must not emit one",
      );
    }
    assert.equal(vi.mocked(spawnSync).mock.calls.length, 0, "no owner means no git snapshot");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a sole capacity-holding writer still owns the snapshot without a session id", async () => {
  const { apply } = await import("../../src/huaanwork-guardrails/bridge.ts");
  const root = mkdtempSync(join(tmpdir(), "huaanwork-bridge-sole-writer-"));
  try {
    assert.equal(spawnSync("git", ["init", "-q", "--template=/dev/null"], { cwd: root }).status, 0);
    writeFileSync(join(root, "brand-new.txt"), "hello from the sole writer\n");
    const { ctx, listeners, emitted } = createCtx(root, undefined, { soleCapWriterSessionId: () => SNAPSHOT_OWNER });
    apply(ctx as never);
    const execute = listeners["tools/execute"]?.[0] as Execute;
    await execute({ name: "write", callId: "w-sole" }, async () => ({
      isError: false,
      content: [{ type: "text", text: "ok" }],
    }));
    const diff = emitted.find((event) => (event as { event?: string }).event === "diff") as {
      text?: string;
      sessionId?: string;
    };
    assert.ok(diff?.text?.includes("brand-new.txt"), diff?.text);
    assert.equal(diff.sessionId, SNAPSHOT_OWNER, "the sole writer becomes the snapshot owner");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("bridge maps idle and error agent status to session/end", async () => {
  const { apply } = await import("../../src/huaanwork-guardrails/bridge.ts");
  const { ctx, listeners, emitted } = createCtx();
  apply(ctx as never);
  const status = listeners["agent/status"]?.[0] as (payload: { status: string }) => void;
  const error = listeners["agent/error"]?.[0] as (payload: { error: unknown }) => void;
  status({ status: "idle" });
  error({ error: new Error("boom") });
  error({ error: Object.assign(new Error("HuaAnWork model request aborted by caller"), { code: "ABORTED" }) });
  assert.deepEqual(
    emitted.filter((event) => (event as { event?: string }).event === "session/end"),
    [
      { event: "session/end", ok: true },
      { event: "session/end", ok: false, error: "boom" },
      { event: "session/end", ok: true, cancelled: true },
    ],
  );
});

test("bridge skips token events for auxiliary streams (purpose compaction/session-title)", async () => {
  const { apply } = await import("../../src/huaanwork-guardrails/bridge.ts");
  const { ctx, listeners, emitted } = createCtx();
  apply(ctx as never);
  const wrap = listeners["llm/stream"]?.[0] as (
    options: unknown,
    next: () => AsyncIterable<StreamChunk>,
  ) => AsyncIterable<StreamChunk>;
  async function* auxChunks() {
    yield { type: "text-delta" as const, index: 0, text: "summary-text" };
    yield { type: "finish" as const, reason: { kind: "stop" } };
  }
  // purpose 携带的辅助流（compaction / session-title）：text-delta 仍流经管道，但不发 token 事件。
  const compacted: StreamChunk[] = [];
  for await (const chunk of wrap({ purpose: "compaction", sessionId: "huaanwork-auto-x-y" }, auxChunks)) {
    compacted.push(chunk);
  }
  assert.equal(compacted.length, 2);
  const titled: StreamChunk[] = [];
  for await (const chunk of wrap({ purpose: "session-title" }, auxChunks)) titled.push(chunk);
  assert.equal(titled.length, 2);
  assert.deepEqual(
    emitted.filter((event) => (event as { event?: string }).event === "token"),
    [],
    "auxiliary streams must not emit token events",
  );
  // 普通回合流不受影响：仍发 token。
  const normal: StreamChunk[] = [];
  for await (const chunk of wrap({}, auxChunks)) normal.push(chunk);
  assert.equal(normal.length, 2);
  assert.equal(
    emitted.filter((event) => (event as { event?: string }).event === "token").length,
    1,
  );
});

test("bridge forwards user-turn reasoning and skips purposed calls", async () => {
  const { apply } = await import("../../src/huaanwork-guardrails/bridge.ts");
  const { ctx, listeners, emitted } = createCtx();
  apply(ctx as never);
  const wrap = listeners["llm/stream"]?.[0] as (
    options: { sessionId?: string; purpose?: string },
    next: () => AsyncIterable<StreamChunk>,
  ) => AsyncIterable<StreamChunk>;
  async function* userTurn() {
    yield { type: "reasoning-delta" as const, index: 0, text: "先" };
    yield { type: "reasoning-delta" as const, index: 0, text: "看" };
    yield { type: "block-end" as const, index: 0, block: { type: "reasoning" as const, text: "先看" } };
  }
  for await (const _chunk of wrap({ sessionId: "huaanwork-0123456789abcdef" }, userTurn)) {
    // drain
  }
  async function* titled() {
    yield { type: "reasoning-delta" as const, index: 0, text: "标题思考" };
    yield { type: "text-delta" as const, index: 1, text: "标题" };
  }
  for await (const _chunk of wrap({ purpose: "session-title" }, titled)) {
    // drain
  }
  assert.deepEqual(
    emitted.filter((event) => (event as { event?: string }).event === "reasoning"),
    [
      { event: "reasoning", text: "先", sessionId: "huaanwork-0123456789abcdef" },
      { event: "reasoning", text: "看", sessionId: "huaanwork-0123456789abcdef" },
      { event: "reasoning", text: "先看", sessionId: "huaanwork-0123456789abcdef", final: true },
    ],
  );
  assert.deepEqual(
    emitted.filter((event) => (event as { event?: string }).event === "token"),
    [],
  );
});

test("compaction purpose does not emit reasoning or tokens", async () => {
  const { apply } = await import("../../src/huaanwork-guardrails/bridge.ts");
  const { ctx, listeners, emitted } = createCtx();
  apply(ctx as never);
  const wrap = listeners["llm/stream"]?.[0] as (
    options: { purpose?: string },
    next: () => AsyncIterable<{ type: "reasoning-delta" | "text-delta"; index: number; text: string }>,
  ) => AsyncIterable<unknown>;
  async function* compact() {
    yield { type: "reasoning-delta" as const, index: 0, text: "压缩思考" };
    yield { type: "text-delta" as const, index: 1, text: "摘要" };
  }
  for await (const _chunk of wrap({ purpose: "compaction" }, compact)) {
    // drain
  }
  assert.equal(emitted.length, 0);
});

test("bridge tells the client when a compaction finished, and stays silent on failed or other session events", async () => {
  const { apply } = await import("../../src/huaanwork-guardrails/bridge.ts");
  const { ctx, listeners, emitted } = createCtx();
  apply(ctx as never);
  const onSessionEvent = listeners["session/event"]?.[0] as (
    session: { id: string },
    event: { type: string; data?: { error?: string } },
  ) => void;
  assert.equal(typeof onSessionEvent, "function");
  const session = { id: "huaanwork-0123456789abcdef" };
  onSessionEvent(session, { type: "compaction/start", data: {} });
  onSessionEvent(session, { type: "compaction/summary", data: {} });
  onSessionEvent(session, { type: "compaction/end", data: { error: "summary failed" } });
  assert.deepEqual(emitted, []);
  onSessionEvent(session, { type: "compaction/end", data: {} });
  assert.deepEqual(emitted, [{ event: "compaction/done", sessionId: "huaanwork-0123456789abcdef" }]);
});

test("bridge reports goal rounds, every goal phase, and the round limit from official session events", async () => {
  const { apply } = await import("../../src/huaanwork-guardrails/bridge.ts");
  const { ctx, listeners, emitted } = createCtx();
  apply(ctx as never);
  const onSessionEvent = listeners["session/event"]?.[0] as (
    session: { id: string },
    event: { type: string; data?: unknown },
  ) => void;
  const session = { id: "huaanwork-0123456789abcdef" };
  const sessionId = "huaanwork-0123456789abcdef";
  onSessionEvent(session, { type: "user/message", data: { source: { kind: "user" } } });
  onSessionEvent(session, { type: "user/message", data: { source: { kind: "goal", goalId: "g", revision: 1, round: 0 } } });
  assert.deepEqual(emitted, []);

  // All four official phases reach the client, with the round counter when present.
  onSessionEvent(session, { type: "goal/change", data: { goal: { phase: "active" }, roundsStarted: 1 } });
  onSessionEvent(session, { type: "goal/change", data: { goal: { phase: "paused" }, roundsStarted: 1 } });
  onSessionEvent(session, {
    type: "goal/change",
    data: { goal: { phase: "blocked", blockedReason: { code: "model-reported", message: "x" } }, roundsStarted: 2 },
  });
  onSessionEvent(session, { type: "goal/change", data: { goal: { phase: "complete" }, roundsStarted: 3 } });
  assert.deepEqual(emitted, [
    { event: "goal/state", phase: "active", roundsStarted: 1, sessionId },
    { event: "goal/state", phase: "paused", roundsStarted: 1, sessionId },
    { event: "goal/state", phase: "blocked", roundsStarted: 2, sessionId },
    { event: "goal/state", phase: "complete", roundsStarted: 3, sessionId },
  ]);

  // A clear tombstone ends the tracked goal instead of leaving the client stuck on `active`.
  emitted.length = 0;
  onSessionEvent(session, {
    type: "goal/change",
    data: { kind: "goal/change", version: 1, operation: "clear", cleared: { id: "g", revision: 5 }, clearedAt: 1 },
  });
  assert.deepEqual(emitted, [{ event: "goal/state", cleared: true, sessionId }]);

  // Continuation rounds keep their labels; the cap keeps the dedicated stop plus the blocked state.
  emitted.length = 0;
  onSessionEvent(session, { type: "user/message", data: { source: { kind: "goal", goalId: "g", revision: 1, round: 2 } } });
  onSessionEvent(session, {
    type: "goal/change",
    data: { goal: { phase: "blocked", blockedReason: { code: "round-limit", message: "x" } }, roundsStarted: 4 },
  });
  assert.deepEqual(emitted, [
    { event: "goal/round", round: 2, sessionId },
    { event: "goal/round-limit", round: 4, sessionId },
    { event: "goal/state", phase: "blocked", roundsStarted: 4, sessionId },
  ]);
});

test("bridge carries todo_write todos and shell commands on tool/start, and isError on tool/end", async () => {
  const { apply } = await import("../../src/huaanwork-guardrails/bridge.ts");
  const { ctx, listeners, emitted } = createCtx();
  apply(ctx as never);
  const execute = listeners["tools/execute"]?.[0] as Execute;
  const ok = async (): Promise<ToolResult> => ({ isError: false, content: [{ type: "text", text: "ok" }] });
  const bad = async (): Promise<ToolResult> => ({ isError: true, content: [{ type: "text", text: "boom" }] });

  await execute(
    {
      name: "todo_write",
      callId: "t1",
      arguments: { todos: [{ content: "写报告", status: "in_progress" }, { content: "核对", status: "weird" }, { content: 3, status: "pending" }] },
    },
    ok,
  );
  await execute({ name: "bash", callId: "b1", arguments: { command: "pnpm test" } }, bad);

  const starts = emitted.filter((event) => (event as { event?: string }).event === "tool/start");
  assert.deepEqual(starts[0], {
    event: "tool/start",
    name: "todo_write",
    callId: "t1",
    args: '{"todos":[{"content":"写报告","status":"in_progress"},{"content":"核对","status":"weird"},{"content":3,"status":"pending"}]}',
    todos: [{ content: "写报告", status: "in_progress" }],
  });
  assert.deepEqual(starts[1], {
    event: "tool/start", name: "bash", callId: "b1", args: '{"command":"pnpm test"}', command: "pnpm test", summaryFields: { target: "pnpm test" },
  });
  const ends = emitted.filter((event) => (event as { event?: string }).event === "tool/end") as { isError?: boolean }[];
  assert.equal(ends[0]?.isError, undefined);
  assert.equal(ends[1]?.isError, true);
});

test("result_present omits args from live tool/start events", async () => {
  const { apply } = await import("../../src/huaanwork-guardrails/bridge.ts")
  const { ctx, listeners, emitted } = createCtx()
  apply(ctx as never)
  const execute = listeners["tools/execute"]?.[0] as Execute
  await execute(
    {
      name: "result_present",
      callId: "rp-live-1",
      arguments: { title: "分析报告", format: "markdown", content: "# 敏感完整正文" },
      agent: parentAgent,
    },
    async () => ({ isError: false, content: [{ type: "text", text: "已生成结果页“分析报告”。artifactId: a-1" }] }),
  )
  const start = emitted.find((event) => (event as { event?: string }).event === "tool/start") as Record<string, unknown>
  assert.equal(start.name, "result_present")
  assert.equal(start.callId, "rp-live-1")
  assert.equal(start.sessionId, PARENT_SESSION)
  assert.equal("args" in start, false)
  assert.equal("summaryFields" in start, false)
  assert.equal(JSON.stringify(start).includes("敏感完整正文"), false)
})

test("bridge sends display args and always sends capped tool result text without changing execution results", async () => {
  const { apply } = await import("../../src/huaanwork-guardrails/bridge.ts");
  const { ctx, listeners, emitted } = createCtx();
  apply(ctx as never);
  const execute = listeners["tools/execute"]?.[0] as Execute;

  const returned = await execute(
    { name: "read", callId: "r1", arguments: { path: "a.md" } },
    async () => ({ isError: false, content: [{ type: "text", text: "ordinary output" }] }),
  );
  assert.equal(returned.content[0]?.text, "ordinary output");
  assert.deepEqual(emitted[0], {
    event: "tool/start", name: "read", callId: "r1", args: '{"path":"a.md"}', summaryFields: { path: "a.md" },
  });
  assert.deepEqual(emitted[1], {
    event: "tool/end", name: "read", callId: "r1", text: "ordinary output",
  });

  emitted.length = 0;
  await execute({ name: "read", callId: "empty", arguments: undefined }, async () => ({ isError: false, content: [] }));
  const emptyEnd = emitted.find((event) => (event as { event?: string }).event === "tool/end") as { text?: unknown };
  assert.equal(Object.hasOwn(emptyEnd, "text"), true);
  assert.equal(emptyEnd.text, "");

  emitted.length = 0;
  const circular: { self?: unknown } = {};
  circular.self = circular;
  await execute({ name: "read", callId: "circular", arguments: circular }, async () => ({ isError: false, content: [] }));
  assert.deepEqual(emitted[0], { event: "tool/start", name: "read", callId: "circular" });
});

test("tool/start carries summaryFields extracted before the 200-char args truncation", async () => {
  const { apply } = await import("../../src/huaanwork-guardrails/bridge.ts");
  const { ctx, listeners, emitted } = createCtx();
  apply(ctx as never);
  const execute = listeners["tools/execute"]?.[0] as Execute;
  const longContent = "x".repeat(400);
  await execute(
    { name: "write", callId: "w1", arguments: { content: longContent, file_path: "/repo/src/deep/App.tsx" } },
    async () => ({ isError: false, content: [{ type: "text", text: "ok" }] }),
  );
  const start = emitted.find((event) => (event as { event?: string }).event === "tool/start") as Record<string, unknown>;
  assert.deepEqual(start["summaryFields"], { path: "/repo/src/deep/App.tsx" });
  assert.equal((start["args"] as string).length, 201);
  assert.equal((start["args"] as string).endsWith("…"), true);
});

test("host and client tool-start unions both declare args without duplicating tool-end truncation", () => {
  const bridge = readFileSync(new URL("../../src/huaanwork-guardrails/bridge.ts", import.meta.url), "utf8");
  const client = readFileSync(new URL("../../src/client-huaanwork/rpc-types.ts", import.meta.url), "utf8");
  for (const source of [bridge, client]) {
    const startAt = source.indexOf('event: "tool/start"');
    const endAt = source.indexOf('event: "tool/end"', startAt);
    assert.ok(startAt >= 0 && endAt > startAt);
    assert.match(source.slice(startAt, endAt), /args\?: string/);
    assert.match(source.slice(startAt, endAt), /summaryFields\?: ToolSummaryFields/);
    assert.equal((source.slice(endAt, endAt + 240).match(/truncated\?: boolean/g) ?? []).length, 1);
  }
});

test("bridge reads failure markers from the uncapped shell result, past the 32 KiB head cap", async () => {
  const { apply } = await import("../../src/huaanwork-guardrails/bridge.ts");
  const { ctx, listeners, emitted } = createCtx();
  apply(ctx as never);
  const execute = listeners["tools/execute"]?.[0] as Execute;
  const text = (body: string) => async (): Promise<ToolResult> => ({ isError: false, content: [{ type: "text", text: body }] });

  await execute({ name: "bash", callId: "f1", arguments: { command: "pnpm test" } }, text("x".repeat(40 * 1024) + "\n[exit code: 1]"));
  await execute({ name: "bash", callId: "f2", arguments: { command: "pnpm lint" } }, text("fine\n[exit code: 0]"));
  await execute({ name: "read", callId: "f3", arguments: { path: "a.md" } }, text("quoted\n[exit code: 1]"));
  const ends = emitted.filter((event) => (event as { event?: string }).event === "tool/end") as { callId?: string; isError?: boolean }[];
  assert.equal(ends[0]?.isError, true);
  assert.equal(ends[1]?.isError, undefined);
  assert.equal(ends[2]?.isError, undefined);
});

test("bridge routes a known child's reasoning and text into the run projection only", async () => {
  const { apply } = await import("../../src/huaanwork-guardrails/bridge.ts");
  const runs = createRuns();
  const runId = registerChild(runs);
  const { ctx, listeners, emitted } = createCtx("/tmp/pinned", runs);
  apply(ctx as never);
  const wrap = listeners["llm/stream"]?.[0] as (
    options: { sessionId?: string; purpose?: string },
    next: () => AsyncIterable<StreamChunk>,
  ) => AsyncIterable<StreamChunk>;

  async function* reasoning() {
    yield { type: "reasoning-delta" as const, index: 0, text: "先想" };
    yield { type: "block-end" as const, index: 0, block: { type: "reasoning" as const, text: "先想" } };
  }
  const reasoningChunks: StreamChunk[] = [];
  for await (const chunk of wrap({ sessionId: CHILD_SESSION }, reasoning)) reasoningChunks.push(chunk);
  assert.equal(reasoningChunks.length, 2, "child chunks still pass through the stream unchanged");
  assert.equal(emitted.filter((event) => (event as { event?: string }).event === "reasoning").length, 0);
  assert.equal(runs.get(runId)?.phase, "reasoning");

  async function* answer() {
    yield { type: "text-delta" as const, index: 1, text: "答" };
    yield { type: "finish" as const, reason: { kind: "stop" } };
  }
  const answerChunks: StreamChunk[] = [];
  for await (const chunk of wrap({ sessionId: CHILD_SESSION }, answer)) answerChunks.push(chunk);
  assert.equal(answerChunks.length, 2);
  assert.equal(emitted.filter((event) => (event as { event?: string }).event === "token").length, 0);
  assert.equal(runs.get(runId)?.phase, "generating");
  assert.deepEqual(emitted, [], "a known child reaches the parent stream only through run projections");
});

test("bridge ends concurrent child tools by callId and emits no tool or diff events", async () => {
  const { apply } = await import("../../src/huaanwork-guardrails/bridge.ts");
  const root = mkdtempSync(join(tmpdir(), "huaanwork-bridge-child-tools-"));
  try {
    assert.equal(spawnSync("git", ["init", "-q", "--template=/dev/null"], { cwd: root }).status, 0);
    writeFileSync(join(root, "brand-new.txt"), "hello from child\n");
    vi.mocked(spawnSync).mockClear();
    const runs = createRuns();
    const runId = registerChild(runs);
    const { ctx, listeners, emitted } = createCtx(root, runs);
    apply(ctx as never);
    const execute = listeners["tools/execute"]?.[0] as Execute;

    const first = deferred<ToolResult>();
    const second = deferred<ToolResult>();
    const firstRun = execute({ name: "git_diff", callId: "call-a", agent: childAgent }, () => first.promise);
    const secondRun = execute(
      { name: "write", callId: "call-b", arguments: { path: "x.txt", content: "y" }, agent: childAgent },
      () => second.promise,
    );
    assert.deepEqual(runs.get(runId)?.activeTools.map((tool) => tool.callId), ["call-a", "call-b"]);
    assert.equal(runs.get(runId)?.phase, "tool");

    first.resolve({
      isError: false,
      value: { stdout: "diff --git a/a.txt b/a.txt\n", stderr: "" },
      content: [{ type: "text", text: "diff --git a/a.txt b/a.txt\n" }],
    });
    const firstResult = await firstRun;
    assert.deepEqual(firstResult.content, [{ type: "text", text: "diff --git a/a.txt b/a.txt\n" }]);
    assert.deepEqual(runs.get(runId)?.activeTools.map((tool) => tool.callId), ["call-b"]);

    second.resolve({ isError: false, content: [{ type: "text", text: "ok" }] });
    const secondResult = await secondRun;
    assert.deepEqual(secondResult.content, [{ type: "text", text: "ok" }]);
    assert.deepEqual(runs.get(runId)?.activeTools, []);
    assert.equal(runs.get(runId)?.phase, "generating");

    assert.deepEqual(emitted, [], "child tools must not reach the parent stream as tool/start, tool/end or diff");
    assert.equal(vi.mocked(spawnSync).mock.calls.length, 0, "a child tool must not take a git snapshot");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a failed child tool stays a per-tool fact and does not decide the run", async () => {
  const { apply } = await import("../../src/huaanwork-guardrails/bridge.ts");
  const runs = createRuns();
  const runId = registerChild(runs);
  const { ctx, listeners, emitted } = createCtx("/tmp/pinned", runs);
  apply(ctx as never);
  const execute = listeners["tools/execute"]?.[0] as Execute;
  await execute({ name: "bash", callId: "call-fail", arguments: { command: "pnpm test" }, agent: childAgent }, async () => ({
    isError: true,
    content: [{ type: "text", text: "boom" }],
  }));
  assert.deepEqual(emitted, []);
  assert.deepEqual(runs.get(runId)?.activeTools, []);
  assert.equal(runs.get(runId)?.phase, "generating");
  assert.equal(runs.get(runId)?.failure, undefined);
  assert.equal(runs.get(runId)?.stopReason, undefined);
});

test("bridge keeps a known child's goal and compaction session events out of the parent stream", async () => {
  const { apply } = await import("../../src/huaanwork-guardrails/bridge.ts");
  const runs = createRuns();
  registerChild(runs);
  const { ctx, listeners, emitted } = createCtx("/tmp/pinned", runs);
  apply(ctx as never);
  const onSessionEvent = listeners["session/event"]?.[0] as (
    session: { id: string },
    event: { type: string; data?: unknown },
  ) => void;

  const child = { id: CHILD_SESSION };
  onSessionEvent(child, { type: "compaction/end", data: {} });
  onSessionEvent(child, { type: "user/message", data: { source: { kind: "goal", goalId: "g", revision: 1, round: 2 } } });
  onSessionEvent(child, { type: "goal/change", data: { goal: { phase: "active" }, roundsStarted: 1 } });
  onSessionEvent(child, { type: "goal/change", data: { operation: "clear" } });
  onSessionEvent(child, {
    type: "goal/change",
    data: { goal: { phase: "blocked", blockedReason: { code: "round-limit", message: "x" } }, roundsStarted: 3 },
  });
  assert.deepEqual(emitted, [], "child goal and compaction projections must not reach the parent session");

  onSessionEvent({ id: PARENT_SESSION }, { type: "goal/change", data: { goal: { phase: "active" }, roundsStarted: 1 } });
  assert.deepEqual(emitted, [{ event: "goal/state", phase: "active", roundsStarted: 1, sessionId: PARENT_SESSION }]);
});

test("bridge projects a known child's idle as finalizing while the parent idle still ends the turn", async () => {
  const { apply } = await import("../../src/huaanwork-guardrails/bridge.ts");
  const runs = createRuns();
  const runId = registerChild(runs);
  const { ctx, listeners, emitted } = createCtx("/tmp/pinned", runs);
  apply(ctx as never);
  const status = listeners["agent/status"]?.[0] as (payload: { status: string; agent?: { session?: { id?: string } } }) => void;

  status({ status: "idle", agent: childAgent });
  assert.equal(runs.get(runId)?.phase, "finalizing");
  assert.equal(emitted.filter((event) => (event as { event?: string }).event === "session/end").length, 0);

  status({ status: "idle", agent: parentAgent });
  assert.deepEqual(
    emitted.filter((event) => (event as { event?: string }).event === "session/end"),
    [{ event: "session/end", ok: true, sessionId: PARENT_SESSION }],
  );
});

test("bridge records a cleaned child error without ending the turn or failing the run", async () => {
  const { apply } = await import("../../src/huaanwork-guardrails/bridge.ts");
  const runs = createRuns();
  const runId = registerChild(runs);
  const { ctx, listeners, emitted } = createCtx("/tmp/pinned", runs);
  apply(ctx as never);
  const error = listeners["agent/error"]?.[0] as (payload: { error: unknown; agent?: { session?: { id?: string } } }) => void;

  error({
    error: Object.assign(new Error("HuaAnWork model request aborted by caller"), { code: "ABORTED" }),
    agent: childAgent,
  });
  assert.deepEqual(emitted, [], "a child abort must not end the parent turn");

  const noisy = new Error(`child failed\n    at handler (/tmp/x.ts:1:1)\n    at run (/tmp/x.ts:2:2) ${"detail ".repeat(80)}`);
  error({ error: noisy, agent: childAgent });
  assert.equal(emitted.filter((event) => (event as { event?: string }).event === "session/end").length, 0);
  assert.equal(runs.get(runId)?.phase, "starting", "a child error must not change the run phase");
  assert.equal(runs.get(runId)?.failure, undefined);

  // 只有权威 result 决定终态;错误文案此时才作为原因出现,且已折行并截断。
  runs.settleResult(runId, { stopReason: "error" });
  const failure = runs.get(runId)?.failure ?? "";
  assert.equal(failure.includes("\n"), false);
  assert.equal(failure.length, 200);
  assert.match(failure, /^child failed at handler \(\/tmp\/x\.ts:1:1\) at run \(\/tmp\/x\.ts:2:2\) detail /);
});

test("bridge keeps an unregistered session unchanged while a registry is present", async () => {
  const { apply } = await import("../../src/huaanwork-guardrails/bridge.ts");
  const runs = createRuns();
  const runId = registerChild(runs);
  const { ctx, listeners, emitted } = createCtx("/tmp/pinned", runs);
  apply(ctx as never);

  const wrap = listeners["llm/stream"]?.[0] as (
    options: { sessionId?: string },
    next: () => AsyncIterable<StreamChunk>,
  ) => AsyncIterable<StreamChunk>;
  async function* ordinary() {
    yield { type: "reasoning-delta" as const, index: 0, text: "想" };
    yield { type: "block-end" as const, index: 0, block: { type: "reasoning" as const, text: "想" } };
    yield { type: "text-delta" as const, index: 1, text: "答" };
  }
  for await (const _chunk of wrap({ sessionId: PARENT_SESSION }, ordinary)) {
    // drain
  }
  assert.deepEqual(emitted, [
    { event: "reasoning", text: "想", sessionId: PARENT_SESSION },
    { event: "reasoning", text: "想", sessionId: PARENT_SESSION, final: true },
    { event: "token", text: "答", sessionId: PARENT_SESSION },
  ]);

  emitted.length = 0;
  const execute = listeners["tools/execute"]?.[0] as Execute;
  await execute({ name: "read", callId: "call-parent", arguments: { path: "a.md" }, agent: parentAgent }, async () => ({
    isError: false,
    content: [{ type: "text", text: "ok" }],
  }));
  assert.deepEqual(emitted, [
    {
      event: "tool/start",
      name: "read",
      callId: "call-parent",
      sessionId: PARENT_SESSION,
      args: '{"path":"a.md"}',
      summaryFields: { path: "a.md" },
    },
    {
      event: "tool/end",
      name: "read",
      callId: "call-parent",
      sessionId: PARENT_SESSION,
      text: "ok",
    },
  ]);

  emitted.length = 0;
  const status = listeners["agent/status"]?.[0] as (payload: { status: string; agent?: { session?: { id?: string } } }) => void;
  status({ status: "idle", agent: parentAgent });
  assert.deepEqual(emitted, [{ event: "session/end", ok: true, sessionId: PARENT_SESSION }]);
  assert.equal(runs.get(runId)?.phase, "starting", "parent activity must not touch the child run");
});

test("bridge stamps roundKey from observed step/start onto parent session events", async () => {
  const { apply } = await import("../../src/huaanwork-guardrails/bridge.ts");
  const { ctx, listeners, emitted } = createCtx();
  apply(ctx as never);

  const sessionEvent = listeners["session/event"]?.[0] as unknown as (
    session: { id: string },
    event: { type: string; seq: number },
  ) => void;
  assert.ok(sessionEvent, "the bridge observes session/event");
  sessionEvent({ id: PARENT_SESSION }, { type: "step/start", seq: 42 });

  const execute = listeners["tools/execute"]?.[0] as Execute;
  await execute(
    { name: "read", callId: "c1", arguments: {}, agent: parentAgent },
    async () => ({ isError: false, content: [{ type: "text", text: "ok" }] }),
  );
  const start = emitted.find((e) => (e as { event?: string }).event === "tool/start") as { roundKey?: number };
  assert.equal(start?.roundKey, 42);

  const wrap = listeners["llm/stream"]?.[0] as (
    options: unknown,
    next: () => AsyncIterable<StreamChunk>,
  ) => AsyncIterable<StreamChunk>;
  async function* next() {
    yield { type: "reasoning-delta" as const, index: 0, text: "想" };
    yield { type: "text-delta" as const, index: 0, text: "答" };
    yield { type: "finish" as const, reason: { kind: "stop" } };
  }
  const chunks: StreamChunk[] = [];
  for await (const chunk of wrap({ sessionId: PARENT_SESSION }, next)) chunks.push(chunk);
  const reasoning = emitted.find((e) => (e as { event?: string }).event === "reasoning") as { roundKey?: number };
  const token = emitted.find((e) => (e as { event?: string }).event === "token") as { roundKey?: number };
  assert.equal(reasoning?.roundKey, 42);
  assert.equal(token?.roundKey, 42);
  assert.equal(chunks.length, 3, "stamping must not consume or alter chunks");
});

test("bridge updates roundKey per step, isolates sessions, and drops it on dispose", async () => {
  const { apply } = await import("../../src/huaanwork-guardrails/bridge.ts");
  const { ctx, listeners, emitted } = createCtx();
  apply(ctx as never);
  const sessionEvent = listeners["session/event"]?.[0] as unknown as (
    session: { id: string },
    event: { type: string; seq: number },
  ) => void;
  const disposed = listeners["session/disposed"]?.[0] as unknown as (session: { id: string }) => void;
  const execute = listeners["tools/execute"]?.[0] as Execute;
  const stamp = async (callId: string, sessionId = PARENT_SESSION): Promise<number | undefined> => {
    await execute(
      { name: "read", callId, arguments: {}, agent: sessionId === PARENT_SESSION ? parentAgent : { session: { id: sessionId } } },
      async () => ({ isError: false, content: [{ type: "text", text: "ok" }] }),
    );
    const event = emitted.findLast((e) => (e as { event?: string }).event === "tool/start") as { roundKey?: number };
    return event.roundKey;
  };

  sessionEvent({ id: PARENT_SESSION }, { type: "step/start", seq: 42 });
  assert.equal(await stamp("c1"), 42);
  sessionEvent({ id: PARENT_SESSION }, { type: "step/start", seq: 43 });
  assert.equal(await stamp("c2"), 43);

  sessionEvent({ id: CHILD_SESSION }, { type: "step/start", seq: 99 });
  assert.equal(await stamp("c3", CHILD_SESSION), 99, "a second session keeps its own key");
  assert.equal(await stamp("c4"), 43, "the first session is unaffected");

  disposed({ id: PARENT_SESSION });
  assert.equal(await stamp("c5"), undefined, "dispose drops the session key");
});

test("bridge leaves roundKey absent before any step/start and on non-turn streams", async () => {
  const { apply } = await import("../../src/huaanwork-guardrails/bridge.ts");
  const { ctx, listeners, emitted } = createCtx();
  apply(ctx as never);
  const execute = listeners["tools/execute"]?.[0] as Execute;
  await execute(
    { name: "read", callId: "c1", arguments: {}, agent: parentAgent },
    async () => ({ isError: false, content: [{ type: "text", text: "ok" }] }),
  );
  const start = emitted.find((e) => (e as { event?: string }).event === "tool/start") as { roundKey?: number };
  assert.equal(start?.roundKey, undefined);
  assert.equal(Object.hasOwn(start as object, "roundKey"), false);

  const wrap = listeners["llm/stream"]?.[0] as (
    options: unknown,
    next: () => AsyncIterable<StreamChunk>,
  ) => AsyncIterable<StreamChunk>;
  async function* next() {
    yield { type: "text-delta" as const, index: 0, text: "标题" };
    yield { type: "finish" as const, reason: { kind: "stop" } };
  }
  for await (const chunk of wrap({ sessionId: PARENT_SESSION, purpose: "session-title" }, next)) void chunk;
  assert.equal(emitted.filter((e) => (e as { event?: string }).event === "token").length, 0);
});

// ── Task 2: 系统技能租约的权威解挂(goal/error/turn-end/disposed/idle) ────────

const LEASE_SESSION = "huaanwork-lease-session";

function createLeaseCtx() {
  const attachments = emptyAttachments();
  const listeners: Record<string, ((...args: never[]) => unknown)[]> = {};
  const emitted: unknown[] = [];
  const ctx: Record<string, unknown> = {
    huaanworkAttachments: attachments,
    huaanworkUnattended: new Map(),
    huaanworkPackageChildAllow: new Map(),
    huaanworkTurnAnchors: {
      current: () => ({ clientMessageId: "u1", startedAt: new Date().toISOString(), origin: "advanced" }),
    },
    huaanworkEmit(event: unknown) {
      emitted.push(event);
    },
    agents: { list: () => [] },
    tools: { presentAs: () => () => undefined, schemas: () => [] },
    on(event: string, listener: (...args: never[]) => unknown) {
      (listeners[event] ??= []).push(listener);
    },
  };
  applyPresentAs(ctx as never);
  const store: SystemSkillLeaseStore = createSystemSkillLeaseStore(ctx as never);
  ctx.huaanworkSystemSkillLeases = store;
  return { ctx, store, attachments, listeners, emitted };
}

function seedLease(store: SystemSkillLeaseStore, attachments: ReturnType<typeof emptyAttachments>, sessionId = LEASE_SESSION) {
  assert.equal(store.acquireExplicit(sessionId, "explore"), true);
  assert.equal(attachments.sessionAgentTools.get(sessionId)?.has("subagent"), true);
}

function assertReleased(
  store: SystemSkillLeaseStore,
  attachments: ReturnType<typeof emptyAttachments>,
  sessionId = LEASE_SESSION,
) {
  assert.equal(store.kindOf(sessionId), undefined);
  assert.equal(attachments.sessionAgentTools.has(sessionId), false);
}

test("an active goal does not keep the lease across agent/error, while normal idle does", async () => {
  const { apply } = await import("../../src/huaanwork-guardrails/bridge.ts");
  const { ctx, store, attachments, listeners, emitted } = createLeaseCtx();
  apply(ctx as never);
  const onSessionEvent = listeners["session/event"]?.[0] as (session: { id: string }, event: { type: string; data?: unknown }) => void;
  const status = listeners["agent/status"]?.[0] as (payload: { status: string; agent?: { session?: { id?: string } } }) => void;
  const error = listeners["agent/error"]?.[0] as (payload: { error: unknown; agent?: { session?: { id?: string } } }) => void;

  onSessionEvent({ id: LEASE_SESSION }, { type: "goal/change", data: { goal: { phase: "active" }, roundsStarted: 1 } });
  seedLease(store, attachments);
  // 正常完成轮次:active goal 的轮间 idle 不得提前解挂。
  status({ status: "idle", agent: { session: { id: LEASE_SESSION } } });
  assert.equal(store.kindOf(LEASE_SESSION), "explore");
  assert.deepEqual(emitted.filter((event) => (event as { event?: string }).event === "session/end"), [
    { event: "session/end", ok: true, sessionId: LEASE_SESSION },
  ]);

  // agent/error 无条件释放(含 abort),abort 仍按 cancelled 广播。
  error({ error: new Error("boom"), agent: { session: { id: LEASE_SESSION } } });
  assertReleased(store, attachments);
  seedLease(store, attachments);
  error({
    error: Object.assign(new Error("HuaAnWork model request aborted by caller"), { code: "ABORTED" }),
    agent: { session: { id: LEASE_SESSION } },
  });
  assertReleased(store, attachments);
  assert.ok(emitted.some((event) => (event as { cancelled?: boolean }).cancelled === true));
});

test("a terminal goal phase releases the lease and its active-goal marker", async () => {
  const { apply } = await import("../../src/huaanwork-guardrails/bridge.ts");
  const { ctx, store, attachments, listeners } = createLeaseCtx();
  apply(ctx as never);
  const onSessionEvent = listeners["session/event"]?.[0] as (session: { id: string }, event: { type: string; data?: unknown }) => void;

  onSessionEvent({ id: LEASE_SESSION }, { type: "goal/change", data: { goal: { phase: "active" }, roundsStarted: 1 } });
  seedLease(store, attachments);
  onSessionEvent({ id: LEASE_SESSION }, { type: "goal/change", data: { goal: { phase: "complete" }, roundsStarted: 2 } });
  assertReleased(store, attachments);

  // 墓碑 clear 同样释放。
  onSessionEvent({ id: LEASE_SESSION }, { type: "goal/change", data: { goal: { phase: "active" }, roundsStarted: 3 } });
  seedLease(store, attachments);
  onSessionEvent({ id: LEASE_SESSION }, { type: "goal/change", data: { operation: "clear" } });
  assertReleased(store, attachments);
});

test("aborted or errored turn/end releases the lease; a completed turn keeps it", async () => {
  const { apply } = await import("../../src/huaanwork-guardrails/bridge.ts");
  const { ctx, store, attachments, listeners } = createLeaseCtx();
  apply(ctx as never);
  const onSessionEvent = listeners["session/event"]?.[0] as (session: { id: string }, event: { type: string; data?: unknown }) => void;

  seedLease(store, attachments);
  onSessionEvent({ id: LEASE_SESSION }, { type: "turn/end", data: { reason: { kind: "completed" } } });
  assert.equal(store.kindOf(LEASE_SESSION), "explore");

  onSessionEvent({ id: LEASE_SESSION }, { type: "turn/end", data: { reason: { kind: "aborted" } } });
  assertReleased(store, attachments);

  seedLease(store, attachments);
  onSessionEvent({ id: LEASE_SESSION }, { type: "turn/end", data: { reason: { kind: "error" } } });
  assertReleased(store, attachments);
});

test("session/disposed releases the lease, and a parent idle without an active goal also does", async () => {
  const { apply } = await import("../../src/huaanwork-guardrails/bridge.ts");
  const { ctx, store, attachments, listeners } = createLeaseCtx();
  apply(ctx as never);
  const disposed = listeners["session/disposed"]?.[0] as (session: { id: string }) => void;
  const status = listeners["agent/status"]?.[0] as (payload: { status: string; agent?: { session?: { id?: string } } }) => void;

  seedLease(store, attachments);
  disposed({ id: LEASE_SESSION });
  assertReleased(store, attachments);

  seedLease(store, attachments);
  status({ status: "idle", agent: { session: { id: LEASE_SESSION } } });
  assertReleased(store, attachments);
});

// ── Task 10: 团队运行与 abort/disposed 联动(设计 §13.3) ────────────────────

const TEAM_SESSION = "huaanwork-team-session";

function createTeamCtx(subagentRuns?: Runs) {
  const listeners: Record<string, ((...args: never[]) => unknown)[]> = {};
  const emitted: unknown[] = [];
  const runs = createExpertTeamRunRegistry({ generation: "g1", emit: (event) => emitted.push(event) });
  const ctx = {
    huaanworkWorkspaceRoot: { current: "/tmp/pinned" },
    huaanworkExpertTeamRuns: runs,
    ...(subagentRuns === undefined ? {} : { huaanworkSubagentRuns: subagentRuns }),
    huaanworkEmit(event: unknown) {
      emitted.push(event);
    },
    on(event: string, listener: (...args: never[]) => unknown) {
      (listeners[event] ??= []).push(listener);
    },
  };
  return { ctx, listeners, emitted, runs };
}

function startTeamRun(runs: ReturnType<typeof createExpertTeamRunRegistry>, sessionId = TEAM_SESSION) {
  const run = runs.begin({ parentSessionId: sessionId, clientMessageId: "m1", teamSnapshot: validTeam() });
  let cleanupCalls = 0;
  runs.attachCancel(run.teamRunId, async () => {
    cleanupCalls += 1;
  });
  return { run, cleanupCalls: () => cleanupCalls };
}

test("bridge cancels a parent team once across aborted turn/end and abort errors", async () => {
  const { apply } = await import("../../src/huaanwork-guardrails/bridge.ts");
  const { ctx, listeners, emitted, runs } = createTeamCtx();
  const team = startTeamRun(runs);
  apply(ctx as never);
  const onSessionEvent = listeners["session/event"]?.[0] as unknown as (
    session: { id: string },
    event: { type: string; data?: unknown },
  ) => void;
  const error = listeners["agent/error"]?.[0] as (payload: { error: unknown; agent?: { session?: { id?: string } } }) => void;

  // 两条 abort 信号(父回合被 hook 中止 + driver abort 错误)只启动一次取消闭包。
  onSessionEvent({ id: TEAM_SESSION }, { type: "turn/end", data: { reason: { kind: "aborted", reason: { kind: "hook" } } } });
  error({
    error: Object.assign(new Error("HuaAnWork model request aborted by caller"), { code: "ABORTED" }),
    agent: { session: { id: TEAM_SESSION } },
  });
  assert.equal(team.cleanupCalls(), 1);
  assert.equal(runs.get(team.run.teamRunId)?.status, "stopping");

  // 幂等:重复的 abort 信号不得再次触发清理。
  onSessionEvent({ id: TEAM_SESSION }, { type: "turn/end", data: { reason: { kind: "aborted", reason: { kind: "hook" } } } });
  assert.equal(team.cleanupCalls(), 1);

  // abort 仍按 cancelled 广播一次会话结束。
  assert.deepEqual(
    emitted.filter((event) => (event as { event?: string }).event === "session/end"),
    [{ event: "session/end", ok: true, cancelled: true, sessionId: TEAM_SESSION }],
  );
});

test("bridge never stops a team on a non-abort error or a completed turn", async () => {
  const { apply } = await import("../../src/huaanwork-guardrails/bridge.ts");
  const { ctx, listeners, emitted, runs } = createTeamCtx();
  const team = startTeamRun(runs);
  apply(ctx as never);
  const onSessionEvent = listeners["session/event"]?.[0] as unknown as (
    session: { id: string },
    event: { type: string; data?: unknown },
  ) => void;
  const error = listeners["agent/error"]?.[0] as (payload: { error: unknown; agent?: { session?: { id?: string } } }) => void;

  error({ error: new Error("boom"), agent: { session: { id: TEAM_SESSION } } });
  onSessionEvent({ id: TEAM_SESSION }, { type: "turn/end", data: { reason: { kind: "error" } } });
  onSessionEvent({ id: TEAM_SESSION }, { type: "turn/end", data: { reason: { kind: "completed" } } });
  assert.equal(runs.get(team.run.teamRunId)?.status, "running");
  assert.equal(team.cleanupCalls(), 0);
  assert.deepEqual(
    emitted.filter((event) => (event as { event?: string }).event === "session/end"),
    [{ event: "session/end", ok: false, error: "boom", sessionId: TEAM_SESSION }],
  );
});

test("bridge cancels the parent team on session/disposed but ignores a child abort", async () => {
  const { apply } = await import("../../src/huaanwork-guardrails/bridge.ts");
  const runs = createRuns();
  registerChild(runs);
  const { ctx, listeners, runs: teamRuns } = createTeamCtx(runs);
  const team = startTeamRun(teamRuns);
  apply(ctx as never);
  const disposed = listeners["session/disposed"]?.[0] as unknown as (session: { id: string }) => void;
  const error = listeners["agent/error"]?.[0] as (payload: { error: unknown; agent?: { session?: { id?: string } } }) => void;

  // 子会话 abort 只更新 run 投影,不得取消父会话团队。
  error({
    error: Object.assign(new Error("HuaAnWork model request aborted by caller"), { code: "ABORTED" }),
    agent: childAgent,
  });
  assert.equal(teamRuns.get(team.run.teamRunId)?.status, "running");
  assert.equal(team.cleanupCalls(), 0);

  disposed({ id: TEAM_SESSION });
  assert.equal(teamRuns.get(team.run.teamRunId)?.status, "stopping");
  assert.equal(team.cleanupCalls(), 1);
});
