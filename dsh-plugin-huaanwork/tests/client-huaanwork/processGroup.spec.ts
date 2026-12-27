import assert from "node:assert/strict";
import { test } from "vitest";
import { groupProcessRows, processGroupTitle, withProcessGroupToggle } from "../../src/client-huaanwork/logic/processGroup.ts";
import { projectToolPanels, type ToolPanelItem } from "../../src/client-huaanwork/logic/toolPanel.ts";

const content = (items: readonly ToolPanelItem[]) => items;

function project(items: ToolPanelItem[], turnFinalByUserId?: Record<number, boolean>) {
  const toolRows = projectToolPanels(items, { contentItems: content(items), connectionLost: false, ...(turnFinalByUserId === undefined ? {} : { turnFinalByUserId }) });
  return { toolRows, mainRows: groupProcessRows(toolRows, { items, connectionLost: false, ...(turnFinalByUserId === undefined ? {} : { turnFinalByUserId }) }) };
}

const doneTool = (id: number, name: string, roundKey: number): ToolPanelItem =>
  ({ id, kind: "tool", card: { key: `k${id}`, name, status: "end", hasResult: true, output: "ok", roundKey } });
const thinking = (id: number, roundKey: number): ToolPanelItem =>
  ({ id, kind: "thinking", thought: "想", roundKey });

test("D8: consecutive finished rows collapse only on segmentFinal or a later intervention card", () => {
  const items: ToolPanelItem[] = [
    { id: 1, kind: "user" },
    thinking(2, 10), doneTool(3, "read", 10),
    thinking(4, 20), doneTool(5, "bash", 20),
  ];
  // 回合未终结、无待决卡：保持外露。
  const live = project(items);
  assert.equal(live.mainRows.some((row) => row.kind === "process-group"), false);
  // 回合终结：收拢。
  const final = project(items, { 1: true });
  const groups = final.mainRows.filter((row) => row.kind === "process-group");
  assert.equal(groups.length, 1);
  assert.equal(groups[0]?.kind === "process-group" ? groups[0].run.length : 0, 4);
  assert.equal(groups[0]?.kind === "process-group" ? groups[0].expanded : true, false);
  // 待决卡在 run 之后任意位置（旁白隔开也算，R4-M4）。
  const withAsk: ToolPanelItem[] = [...items, { id: 6, kind: "assistant", text: "旁白" }, { id: 7, kind: "ask" }];
  const asked = project(withAsk);
  assert.equal(asked.mainRows.filter((row) => row.kind === "process-group").length, 1);
  assert.equal(asked.mainRows.some((row) => row.kind === "item" && row.item.kind === "ask"), true);
});

test("D8: narration, attachment, artifact, todo, note and run cards never collapse mid-turn", () => {
  for (const breaker of [
    { id: 6, kind: "assistant", text: "旁白" },
    { id: 6, kind: "attachment", sourceText: "{}" },
    { id: 6, kind: "artifact" },
    { id: 6, kind: "todo" },
    { id: 6, kind: "note", text: "继续" },
    { id: 6, kind: "subagent-run" },
    { id: 6, kind: "expert-team-run" },
  ] as ToolPanelItem[]) {
    const items: ToolPanelItem[] = [
      { id: 1, kind: "user" },
      thinking(2, 10), doneTool(3, "read", 10),
      breaker,
      thinking(4, 20), doneTool(5, "bash", 20),
    ];
    const { mainRows } = project(items);
    assert.equal(mainRows.some((row) => row.kind === "process-group"), false, `breaker ${breaker.kind}`);
    assert.equal(mainRows.filter((row) => row.kind === "item" && row.item.id === 6).length, 1, "breaker stays top-level");
  }
});

test("failed/interrupted panels and interrupted thinking break the run; single rows never wrap", () => {
  const failed: ToolPanelItem = { id: 3, kind: "tool", card: { key: "f", name: "bash", status: "end", hasResult: true, isError: true, roundKey: 10 } };
  const items: ToolPanelItem[] = [
    { id: 1, kind: "user" },
    thinking(2, 10), failed, thinking(4, 20), doneTool(5, "read", 20),
  ];
  const { mainRows } = project(items, { 1: true });
  // failed 看板顶层外露（M-9）；其后的 thinking+done 仍会收拢，但组内绝不含 failed 看板。
  assert.equal(mainRows.some((row) => row.kind === "panel"), true, "failed panel stays top-level");
  const groups = mainRows.filter((row) => row.kind === "process-group");
  assert.equal(groups.length, 1);
  assert.equal(groups[0]?.kind === "process-group" ? groups[0].run.some((row) => row.kind === "panel" && row.panel.anchorId === 3) : true, false);
  const one: ToolPanelItem[] = [{ id: 1, kind: "user" }, doneTool(2, "read", 10)];
  assert.equal(project(one, { 1: true }).mainRows.some((row) => row.kind === "process-group"), false, "L===1 never wraps");
  const single: ToolPanelItem[] = [{ id: 1, kind: "user" }, thinking(2, 10), doneTool(3, "read", 10)];
  assert.equal(project(single, { 1: true }).mainRows.filter((row) => row.kind === "process-group").length, 1);
  const interruptedThink: ToolPanelItem[] = [
    { id: 1, kind: "user" },
    { id: 2, kind: "thinking", thought: "想", roundKey: 10, interrupted: true },
    doneTool(3, "read", 10), doneTool(4, "bash", 10),
  ];
  const broken = project(interruptedThink, { 1: true });
  assert.equal(broken.mainRows.some((row) => row.kind === "item" && row.item.id === 2), true);
});

test("manual priorities: groupToggled beats member expand; member expand opens the group", () => {
  const items: ToolPanelItem[] = [
    { id: 1, kind: "user" },
    thinking(2, 10), doneTool(3, "read", 10),
  ];
  const memberOpen = items.map((item) => item.id === 2 ? { ...item, userToggled: "expand" as const } : item);
  const { mainRows } = project(memberOpen, { 1: true });
  const group = mainRows.find((row) => row.kind === "process-group");
  assert.equal(group?.kind === "process-group" ? group.expanded : false, true);
  const collapsed = withProcessGroupToggle(memberOpen, 2, "collapse");
  const collapsedRows = groupProcessRows(
    projectToolPanels(collapsed, { contentItems: content(collapsed), connectionLost: false, turnFinalByUserId: { 1: true } }),
    { items: collapsed, connectionLost: false, turnFinalByUserId: { 1: true } },
  );
  const collapsedGroup = collapsedRows.find((row) => row.kind === "process-group");
  assert.equal(collapsedGroup?.kind === "process-group" ? collapsedGroup.expanded : true, false);
  assert.equal(withProcessGroupToggle(items, 99, "expand"), items);
});

test("last-step inline think absorbs as virtual-thinking; assistant stays top-level suppressed", () => {
  const items: ToolPanelItem[] = [
    { id: 1, kind: "user" },
    doneTool(2, "read", 10),
    { id: 3, kind: "assistant", text: "<think>收尾想</think>最终答案", roundKey: 10 },
  ];
  const { mainRows } = project(items, { 1: true });
  const group = mainRows.find((row) => row.kind === "process-group");
  assert.equal(group?.kind === "process-group" ? group.run.length : 0, 2);
  const virtual = group?.kind === "process-group" ? group.run[1] : undefined;
  assert.equal(virtual?.kind, "virtual-thinking");
  assert.equal(virtual?.kind === "virtual-thinking" ? virtual.assistantId : 0, 3);
  assert.equal(virtual?.kind === "virtual-thinking" ? virtual.thought : "", "收尾想");
  const assistantRow = mainRows.find((row) => row.kind === "item" && row.item.kind === "assistant");
  assert.equal(assistantRow?.kind === "item" ? assistantRow.suppressInlineThinking : false, true);
  assert.equal(assistantRow?.kind === "item" ? assistantRow.index : -1, 2, "item rows keep original index (R4-I2)");
  assert.equal(group?.kind === "process-group" ? group.thinkingCount : 0, 1);
  assert.equal(group?.kind === "process-group" ? group.panelCount : 0, 1);
  assert.equal(group?.kind === "process-group" ? group.totalTools : 0, 1);
  // 未收拢时不吸收：内联思考仍挂在 assistant 行上。
  const live = project(items);
  assert.equal(live.mainRows.some((row) => row.kind === "item" && row.item.kind === "assistant" && row.suppressInlineThinking === true), false);
});

test("narration with inline think flushes before later steps without reordering (C-1)", () => {
  const items: ToolPanelItem[] = [
    { id: 1, kind: "user" },
    doneTool(2, "read", 10),
    { id: 3, kind: "assistant", text: "<think>旁白想</think>先读完", roundKey: 10 },
    doneTool(4, "grep", 20),
    { id: 5, kind: "assistant", text: "终答", roundKey: 20 },
  ];
  // 未终结态：顺序严格保持，旁白不得被推到 doneTool(4) 之后。
  const live = project(items);
  assert.deepEqual(
    live.mainRows.map((row) => row.kind === "panel" ? `panel:${row.panel.anchorId}` : row.kind === "item" ? `item:${row.item.id}` : "group"),
    ["item:1", "panel:2", "item:3", "panel:4", "item:5"],
  );
  const liveNarration = live.mainRows[2];
  assert.equal(liveNarration?.kind === "item" ? liveNarration.suppressInlineThinking : undefined, undefined);
  // 终结态：panel:4 不得跨旁白并入前组；前组吸收旁白的内联思考并紧接其可见气泡。
  const final = project(items, { 1: true });
  assert.deepEqual(
    final.mainRows.map((row) => row.kind === "panel" ? `panel:${row.panel.anchorId}` : row.kind === "item" ? `item:${row.item.id}` : `group:${row.groupAnchorId}`),
    ["item:1", "group:2", "item:3", "panel:4", "item:5"],
  );
  const group = final.mainRows[1];
  assert.deepEqual(
    group?.kind === "process-group" ? group.run.map((row) => row.kind === "panel" ? `panel:${row.panel.anchorId}` : row.kind === "virtual-thinking" ? `virtual:${row.assistantId}` : "other") : [],
    ["panel:2", "virtual:3"],
  );
  const finalNarration = final.mainRows[2];
  assert.equal(finalNarration?.kind === "item" ? finalNarration.suppressInlineThinking : false, true);
});

test("native reasoning model: independent thinking absorbs without virtual rows", () => {
  const items: ToolPanelItem[] = [
    { id: 1, kind: "user" },
    thinking(2, 10), doneTool(3, "read", 10),
    { id: 4, kind: "assistant", text: "最终答案", roundKey: 10 },
  ];
  const { mainRows } = project(items, { 1: true });
  const group = mainRows.find((row) => row.kind === "process-group");
  assert.equal(group?.kind === "process-group" ? group.run.some((row) => row.kind === "virtual-thinking") : true, false);
  assert.equal(group?.kind === "process-group" ? group.title : "", "思考 1 次 · 读取 1 个文件");
});

test("processGroupTitle shapes and user-turn boundaries", () => {
  const items: ToolPanelItem[] = [
    { id: 1, kind: "user" },
    thinking(2, 10), doneTool(3, "read", 10),
    { id: 4, kind: "user" },
    thinking(5, 20), doneTool(6, "bash", 20),
  ];
  const { mainRows } = project(items, { 1: true, 4: true });
  const groups = mainRows.filter((row) => row.kind === "process-group");
  assert.equal(groups.length, 2, "never merge across started user messages");
  assert.equal(groups[0]?.kind === "process-group" ? groups[0].groupAnchorId : 0, 2);
  // 同 roundKey 的多工具会合并成一个看板（L===1 不收拢）；跨 step 的两个看板才成组。
  const toolsOnly: ToolPanelItem[] = [{ id: 1, kind: "user" }, doneTool(2, "read", 10), doneTool(3, "grep", 20)];
  const toolGroup = project(toolsOnly, { 1: true }).mainRows.find((row) => row.kind === "process-group");
  assert.equal(toolGroup?.kind === "process-group" ? toolGroup.title : "", "已执行 2 步 · 读取 1 个文件，搜索 1 次");
  const thinksOnly: ToolPanelItem[] = [{ id: 1, kind: "user" }, thinking(2, 10), thinking(3, 20)];
  const thinkGroup = project(thinksOnly, { 1: true }).mainRows.find((row) => row.kind === "process-group");
  assert.equal(thinkGroup?.kind === "process-group" ? thinkGroup.title : "", "思考 2 次");
  assert.equal(processGroupTitle([]), "思考 0 次");
});

test("live thinking never merges; finished runs collapse on turn final", () => {
  const liveItems: ToolPanelItem[] = [
    { id: 1, kind: "user" },
    { id: 2, kind: "thinking", thought: "正在想", roundKey: 10 },
  ];
  const live = project(liveItems);
  assert.equal(live.mainRows.some((row) => row.kind === "item" && row.item.id === 2), true);
  assert.equal(live.mainRows.some((row) => row.kind === "process-group"), false);
  // 工具出现即结束思考（§4.3 条件 6）；回合终结后两行收拢。
  const items: ToolPanelItem[] = [...liveItems, doneTool(3, "read", 10)];
  const final = project(items, { 1: true });
  assert.equal(final.mainRows.some((row) => row.kind === "process-group"), true);
});

test("assistant-only inline think merges directly into run unless native reasoning precedes or visible text exists", () => {
  const thinkOnly: ToolPanelItem[] = [
    { id: 1, kind: "user" },
    doneTool(2, "read", 10),
    { id: 3, kind: "assistant", text: "<think>仅思考</think>", roundKey: 10 },
  ];
  const merged = project(thinkOnly, { 1: true }).mainRows.find((row) => row.kind === "process-group");
  assert.equal(merged?.kind === "process-group" ? merged.run.length : 0, 2);
  assert.equal(merged?.kind === "process-group" ? merged.run[1]?.kind : "", "item");
  assert.equal(merged?.kind === "process-group" ? merged.thinkingCount : 0, 1);

  const withNative: ToolPanelItem[] = [
    { id: 1, kind: "user" },
    thinking(2, 10),
    doneTool(3, "read", 10),
    { id: 4, kind: "assistant", text: "<think>重复</think>", roundKey: 10 },
  ];
  const native = project(withNative, { 1: true }).mainRows;
  const nativeGroup = native.find((row) => row.kind === "process-group");
  assert.equal(nativeGroup?.kind === "process-group" ? nativeGroup.run.some((row) => row.kind === "item" && row.item.id === 4) : true, false);
  assert.equal(native.some((row) => row.kind === "item" && row.item.id === 4), true);

  // 不同轮次的原生 thinking 不阻断后续轮次的内联 <think> 并入；空白 thinking 也被忽略。
  const blankAndOtherRound: ToolPanelItem[] = [
    { id: 1, kind: "user" },
    { id: 2, kind: "thinking", thought: "   ", roundKey: 10 },
    thinking(3, 10),
    doneTool(4, "read", 20),
    { id: 5, kind: "assistant", text: "<think>第二轮</think>", roundKey: 20 },
  ];
  const otherRoundGroup = project(blankAndOtherRound, { 1: true }).mainRows.find((row) => row.kind === "process-group");
  assert.equal(otherRoundGroup?.kind === "process-group" ? otherRoundGroup.run.some((row) => row.kind === "item" && row.item.id === 5) : false, true);

  // 可见正文非空时不作为 item 并入 run，而是走 virtual-thinking 且气泡留在顶层。
  const withVisible: ToolPanelItem[] = [
    { id: 1, kind: "user" },
    doneTool(2, "read", 10),
    { id: 3, kind: "assistant", text: "<think>收尾</think>答案", roundKey: 10 },
  ];
  const visGroup = project(withVisible, { 1: true }).mainRows.find((row) => row.kind === "process-group");
  assert.equal(visGroup?.kind === "process-group" ? visGroup.run[1]?.kind : "", "virtual-thinking");
});

test("group expansion honors groupToggled expand, tool panelToggled expand, and virtual-thinking expand; toggle is idempotent", () => {
  const base: ToolPanelItem[] = [
    { id: 1, kind: "user" },
    thinking(2, 10),
    doneTool(3, "read", 10),
  ];
  // 成员收起时 groupToggled: "expand" 仍展开组。
  const forcedOpen = withProcessGroupToggle(
    base.map((item) => item.id === 2 ? { ...item, userToggled: "collapse" as const } : item),
    2,
    "expand",
  );
  const forcedGroup = groupProcessRows(
    projectToolPanels(forcedOpen, { contentItems: content(forcedOpen), connectionLost: false, turnFinalByUserId: { 1: true } }),
    { items: forcedOpen, connectionLost: false, turnFinalByUserId: { 1: true } },
  ).find((row) => row.kind === "process-group");
  assert.equal(forcedGroup?.kind === "process-group" ? forcedGroup.expanded : false, true);
  // 同值切换返回原引用。
  assert.equal(withProcessGroupToggle(forcedOpen, 2, "expand"), forcedOpen);

  // ToolPanel 成员 panelToggled: "expand" 拉开整组。
  const panelOpen = base.map((item) => item.id === 3 ? { ...item, panelToggled: "expand" as const } : item);
  const panelGroup = project(panelOpen, { 1: true }).mainRows.find((row) => row.kind === "process-group");
  assert.equal(panelGroup?.kind === "process-group" ? panelGroup.expanded : false, true);

  // virtual-thinking 成员 userToggled: "expand" 拉开整组。
  const virtualOpen: ToolPanelItem[] = [
    { id: 1, kind: "user" },
    doneTool(2, "read", 10),
    { id: 3, kind: "assistant", text: "<think>想</think>答", roundKey: 10, userToggled: "expand" },
  ];
  const virtualGroup = project(virtualOpen, { 1: true }).mainRows.find((row) => row.kind === "process-group");
  assert.equal(virtualGroup?.kind === "process-group" ? virtualGroup.expanded : false, true);
});

test("turnFinalWithoutUser collapses userless turns", () => {
  const items: ToolPanelItem[] = [thinking(1, 10), doneTool(2, "read", 10)];
  const toolRows = projectToolPanels(items, { contentItems: content(items), connectionLost: false, turnFinalWithoutUser: true });
  const mainRows = groupProcessRows(toolRows, { items, connectionLost: false, turnFinalWithoutUser: true });
  assert.equal(mainRows.filter((row) => row.kind === "process-group").length, 1);
  const liveRows = projectToolPanels(items, { contentItems: content(items), connectionLost: false });
  const liveMain = groupProcessRows(liveRows, { items, connectionLost: false });
  assert.equal(liveMain.some((row) => row.kind === "process-group"), false);
});

test("unstarted users do not split the turn segment or reset interventionAfter", () => {
  const unstartedMarkers: Partial<ToolPanelItem>[] = [
    { queueItemId: "q1" },
    { sendRejected: true },
    { notStarted: true },
  ];
  for (const marker of unstartedMarkers) {
    const label = Object.keys(marker)[0] ?? "marker";
    const queued: ToolPanelItem = { id: 4, kind: "user", ...marker } as ToolPanelItem;
    // 未启动用户消息隔在 run 与待决 ask 之间：不重置 interventionAfter，前组仍收拢。
    const withAsk: ToolPanelItem[] = [
      { id: 1, kind: "user" },
      thinking(2, 10), doneTool(3, "read", 10),
      queued,
      { id: 5, kind: "ask" },
    ];
    const asked = project(withAsk).mainRows;
    assert.equal(asked.filter((row) => row.kind === "process-group").length, 1, `${label} keeps interventionAfter`);
    assert.equal(asked.some((row) => row.kind === "item" && row.item.id === 4), true, `${label} stays top-level`);

    // 回合未终结且后续无待决卡：未启动用户消息不把前段标成 segmentFinal。
    const midTurn: ToolPanelItem[] = [
      { id: 1, kind: "user" },
      thinking(2, 10), doneTool(3, "read", 10),
      queued,
      doneTool(5, "bash", 20),
    ];
    const live = project(midTurn).mainRows;
    assert.equal(live.some((row) => row.kind === "process-group"), false, `${label} does not split segmentFinal`);
  }
});

test("unstarted users do not reset nativeReasoningBefore; started users still reset it", () => {
  const unstartedMarkers: Partial<ToolPanelItem>[] = [
    { queueItemId: "q1" },
    { sendRejected: true },
    { notStarted: true },
  ];
  for (const marker of unstartedMarkers) {
    const label = Object.keys(marker)[0] ?? "marker";
    const queued: ToolPanelItem = { id: 3, kind: "user", ...marker } as ToolPanelItem;
    const items: ToolPanelItem[] = [
      { id: 1, kind: "user" },
      thinking(2, 10),
      queued,
      doneTool(4, "read", 10),
      { id: 5, kind: "assistant", text: "<think>重复思考</think>最终答案", roundKey: 10 },
    ];
    const { mainRows } = project(items, { 1: true });
    assert.equal(
      mainRows.some((row) => row.kind === "process-group" && row.run.some((entry) => entry.kind === "virtual-thinking")),
      false,
      `${label} must not cause inline <think> double-absorption`,
    );
    const assistantRow = mainRows.find((row) => row.kind === "item" && row.item.id === 5);
    assert.equal(
      assistantRow?.kind === "item" ? assistantRow.suppressInlineThinking : undefined,
      undefined,
      `${label} must not suppress inline thinking`,
    );
  }

  // 对照：真正启动的新用户消息仍重置 nativeReasoningBefore，允许新回合吸收内联 <think>。
  const started: ToolPanelItem[] = [
    { id: 1, kind: "user" },
    thinking(2, 10),
    { id: 3, kind: "user" },
    doneTool(4, "read", 10),
    { id: 5, kind: "assistant", text: "<think>新回合思考</think>最终答案", roundKey: 10 },
  ];
  const startedRows = project(started, { 1: true, 3: true }).mainRows;
  const startedGroup = startedRows.find((row) => row.kind === "process-group");
  assert.equal(
    startedGroup?.kind === "process-group"
      ? startedGroup.run.some((entry) => entry.kind === "virtual-thinking" && entry.assistantId === 5)
      : false,
    true,
    "started user resets nativeReasoningBefore",
  );
  const startedAssistant = startedRows.find((row) => row.kind === "item" && row.item.id === 5);
  assert.equal(startedAssistant?.kind === "item" ? startedAssistant.suppressInlineThinking : false, true);
});
