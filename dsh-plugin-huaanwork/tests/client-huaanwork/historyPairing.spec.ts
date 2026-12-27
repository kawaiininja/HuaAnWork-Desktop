import assert from "node:assert/strict";
import { test } from "vitest";
import {
  pairHistoryDetailRecords,
  pairSessionDetailRecords,
  RESULT_PRESENT_FAILURE_NOTE as CORE_RESULT_PRESENT_FAILURE_NOTE,
  RESULT_PRESENT_TOOL as CORE_RESULT_PRESENT_TOOL,
} from "../../src/client-huaanwork/logic/historyPairing.ts";
import {
  historyItemsFromRecords,
  RESULT_PRESENT_FAILURE_NOTE,
  RESULT_PRESENT_TOOL,
} from "../../src/client-huaanwork/logic/sessionChannel.ts";
import type { SessionDetailRecord } from "../../src/client-huaanwork/rpc-types.ts";

const fixture: SessionDetailRecord[] = [
  { kind: "user", time: 1, text: "开始", clientMessageId: "m1" },
  { kind: "thinking", time: 2, text: "想", roundKey: 6 },
  { kind: "tool-call", time: 3, name: "read", callId: "r1", roundKey: 6, args: '{"path":"a.md"}' },
  { kind: "tool-result", time: 4, callId: "r1", isError: false, text: "内容" },
  { kind: "tool-call", time: 5, name: "bash", callId: "b1" },
  { kind: "tool-result", time: 6, callId: "b1", isError: true, text: "interrupted body", synthetic: "interrupted" },
  { kind: "tool-call", time: 7, name: "grep", callId: "g1" },
  { kind: "tool-result", time: 8, callId: "g1", isError: true, text: "missing body", synthetic: "resultMissing" },
  { kind: "tool-call", time: 9, name: "glob", callId: "h1" },
  { kind: "tool-result", time: 10, callId: "h1", isError: true, text: "hidden body", synthetic: "hidden" },
  { kind: "tool-call", time: 11, name: "todo_write", callId: "t1", todos: [{ content: "做", status: "pending" }] },
  { kind: "tool-result", time: 12, callId: "t1", isError: false, text: "ok" },
  { kind: "tool-call", time: 13, name: "todo_write", todos: [] },
  // 今日行为：无 callId 结果配给当前回合最早仍开放的 call——interrupted 的 bash 仍开放，
  // 先于 hidden 后仍开放的 glob；bash 被覆盖为 done（控制器已用当前实现实跑复核）。
  { kind: "tool-result", time: 14, isError: false, text: "无 callId 结果" },
  { kind: "tool-call", time: 15, name: "result_present" },
  { kind: "tool-result", time: 16, isError: true, text: "fail" },
  { kind: "user", time: 17, text: "续轮", goalRound: 1 },
  { kind: "tool-call", time: 18, name: "web_fetch", callId: "w1" },
  { kind: "tool-result", time: 19, callId: "unknown", isError: true, text: "孤儿失败" },
  { kind: "tool-result", time: 20, callId: "unknown2", isError: false, text: "孤儿成功" },
];

test("core pairs calls with synthetic states, todo absorption and result_present counters", () => {
  const { rows, orphanResults } = pairSessionDetailRecords(fixture);
  const tools = rows.filter((row) => row.kind === "tool");
  // 今日真值（当前 historyItemsFromRecords 实跑）：interrupted 的 bash 被后续无 callId
  // 真实结果再配对覆盖为 done；grep/glob/web_fetch 保持 resultMissing。
  assert.deepEqual(tools.map((row) => row.kind === "tool" ? [row.call.kind === "tool-call" ? row.call.name : "", row.status] : []), [
    ["read", "done"], ["bash", "done"], ["grep", "resultMissing"], ["glob", "resultMissing"], ["web_fetch", "resultMissing"],
  ]);
  const bash = tools[1];
  assert.equal(bash?.kind === "tool" && bash.result?.kind === "tool-result" ? bash.result.text : "", "无 callId 结果");
  assert.equal(rows.some((row) => row.kind === "result-present-failure"), true);
  assert.equal(rows.filter((row) => row.kind === "todo").length, 2);
  assert.equal(rows.filter((row) => row.kind === "note").length, 1, "goalRound note only");
  assert.deepEqual(orphanResults.map((record) => record.kind === "tool-result" ? record.text : ""), ["孤儿失败", "孤儿成功"]);
});

test("chat projection keeps today's behavior: drop success orphans, note failed orphans in place", () => {
  const items = historyItemsFromRecords(fixture);
  assert.deepEqual(items.map((item) => item.kind), [
    "user", "thinking", "tool", "tool", "tool", "tool", "todo", "todo", "note", "note", "tool", "note",
  ]);
  const notes = items.filter((item) => item.kind === "note");
  assert.equal(notes[0]?.kind === "note" ? notes[0].text : "", RESULT_PRESENT_FAILURE_NOTE);
  assert.equal(notes[1]?.kind === "note" ? notes[1].text : "", "正在按目标继续，第 1/4 轮，这还不是验收结果");
  assert.equal(notes[2]?.kind === "note" ? notes[2].text : "", "工具调用失败：孤儿失败");
  assert.equal(items.some((item) => item.kind === "note" && item.text.includes("孤儿成功")), false);
  const tools = items.filter((item) => item.kind === "tool");
  // bash 中断卡被后续真实结果再配对（今日行为钉子，B-2）：hasResult/output 覆盖，interrupted 清除。
  assert.equal(tools[1]?.kind === "tool" ? tools[1].hasResult : undefined, true);
  assert.equal(tools[1]?.kind === "tool" ? tools[1].output : undefined, "无 callId 结果");
  assert.equal(tools[1]?.kind === "tool" ? tools[1].interrupted : "x", undefined);
  assert.equal(tools[1]?.kind === "tool" ? tools[1].isError : "x", undefined);
  assert.equal(tools[2]?.kind === "tool" ? tools[2].resultMissing : undefined, true);
  assert.equal(tools[3]?.kind === "tool" ? tools[3].resultMissing : undefined, true);
  assert.equal(tools[4]?.kind === "tool" ? tools[4].resultMissing : undefined, true);
});

test("detail projection keeps every real orphan as an independent row at source order", () => {
  const rows = pairHistoryDetailRecords(fixture);
  const orphans = rows.filter((row) => row.kind === "orphan-result");
  assert.deepEqual(orphans.map((row) => row.kind === "orphan-result" && row.record.kind === "tool-result" ? row.record.text : ""), ["孤儿失败", "孤儿成功"]);
  const indexes = rows.map((row) => row.index);
  assert.deepEqual([...indexes].sort((a, b) => a - b), indexes, "rows stay in source order");
  assert.equal(new Set(indexes).size, indexes.length, "source index makes keys collision-free");
  assert.equal(rows.some((row) => row.kind === "tool" && row.status === "resultMissing"), true);
});

test("hidden results never pair; todo without callId keeps no counter (R4-I5)", () => {
  const { rows } = pairSessionDetailRecords([
    { kind: "user", time: 1, text: "u" },
    { kind: "tool-call", time: 2, name: "todo_write", todos: [] },
    { kind: "tool-call", time: 3, name: "read", callId: "r1" },
    { kind: "tool-result", time: 4, callId: "r1", isError: false, text: "hidden", synthetic: "hidden" },
    { kind: "tool-result", time: 5, isError: false, text: "later" },
  ]);
  const tools = rows.filter((row) => row.kind === "tool");
  assert.equal(tools.length, 1);
  assert.equal(tools[0]?.kind === "tool" ? tools[0].status : "", "done", "no-callId result pairs the still-open hidden call today");
});

test("historyItemsFromRecords forwards summaryFields when present and omits the key when absent", () => {
  const items = historyItemsFromRecords([
    { kind: "user", time: 1, text: "读文件" },
    {
      kind: "tool-call",
      time: 2,
      name: "read",
      callId: "r1",
      summaryFields: { path: "/repo/src/App.tsx" },
    },
    { kind: "tool-result", time: 3, callId: "r1", isError: false, text: "ok" },
    { kind: "tool-call", time: 4, name: "glob", callId: "g1" },
    { kind: "tool-result", time: 5, callId: "g1", isError: false, text: "ok" },
  ]);
  const tools = items.filter((item) => item.kind === "tool");
  assert.equal(tools.length, 2);
  assert.deepEqual(tools[0]?.kind === "tool" ? tools[0].summaryFields : undefined, { path: "/repo/src/App.tsx" });
  assert.equal(tools[1] !== undefined && Object.prototype.hasOwnProperty.call(tools[1], "summaryFields"), false);
});

test("empty-string callId is treated as absent for ordinary pairing and constants are re-exported", () => {
  assert.equal(RESULT_PRESENT_TOOL, CORE_RESULT_PRESENT_TOOL);
  assert.equal(RESULT_PRESENT_FAILURE_NOTE, CORE_RESULT_PRESENT_FAILURE_NOTE);
  const items = historyItemsFromRecords([
    { kind: "user", time: 1, text: "turn 1" },
    { kind: "tool-call", time: 2, name: "read", callId: "" },
    { kind: "user", time: 3, text: "turn 2" },
    { kind: "tool-call", time: 4, name: "grep", callId: "g1" },
    { kind: "tool-result", time: 5, callId: "", isError: false, text: "turn-2-result" },
  ]);
  const tools = items.filter((item) => item.kind === "tool");
  assert.equal(tools.length, 2);
  assert.equal(tools[0]?.kind === "tool" ? tools[0].resultMissing : undefined, true);
  assert.equal(tools[0]?.kind === "tool" && Object.prototype.hasOwnProperty.call(tools[0], "callId"), false);
  assert.equal(tools[1]?.kind === "tool" ? tools[1].output : undefined, "turn-2-result");
});

test("duplicate result object after result_present keeps distinct monotonic indexes", () => {
  const dupErr: SessionDetailRecord = { kind: "tool-result", time: 1, isError: true, text: "fail" };
  const rows = pairHistoryDetailRecords([
    { kind: "tool-call", time: 0, name: "result_present" },
    dupErr,
    dupErr,
  ]);
  assert.deepEqual(
    rows.map((row) => [row.kind, row.index]),
    [
      ["result-present-failure", 1],
      ["orphan-result", 2],
    ],
  );
  const indexes = rows.map((row) => row.index);
  assert.equal(new Set(indexes).size, indexes.length, "indexes must be unique");
});

test("duplicate result object paired then orphaned stays at its orphan source order", () => {
  const dup: SessionDetailRecord = { kind: "tool-result", time: 2, callId: "x", isError: true, text: "boom" };
  const records: SessionDetailRecord[] = [
    { kind: "tool-call", time: 1, name: "read", callId: "x" },
    dup,
    { kind: "thinking", time: 3, text: "between" },
    dup,
  ];
  const detailRows = pairHistoryDetailRecords(records);
  assert.deepEqual(
    detailRows.map((row) => [row.kind, row.index]),
    [
      ["tool", 0],
      ["thinking", 2],
      ["orphan-result", 3],
    ],
  );
  const chatItems = historyItemsFromRecords(records);
  assert.deepEqual(
    chatItems.map((item) => item.kind),
    ["tool", "thinking", "note"],
  );
  assert.equal(chatItems[2]?.kind === "note" ? chatItems[2].text : "", "工具调用失败：boom");
});
