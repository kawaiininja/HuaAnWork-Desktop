import assert from "node:assert/strict";
import { test } from "vitest";
import {
  extractThinkBlocks,
  interruptTurnItems,
  withThinkingToggle,
  nextThinkingSteps,
  resolveThinking,
  resolveThinkingContext,
  resolveThinkingLiveById,
  shouldRenderThinking,
  thinkingChrome,
  thinkingPreview,
  thinkingStepsText,
  type ThinkingContextItem,
  type ThinkingToggleItem,
} from "../../src/client-huaanwork/logic/thinkingPanel.ts";

test("reasoning wins and think tags stay out of the answer", () => {
  const resolved = resolveThinking({
    reasoning: "先看文件",
    assistantText: "正文<think>不要出现</think>",
  });
  assert.equal(resolved.thought, "先看文件");
  assert.equal(resolved.visible, "正文");
});

test("think tags fill the panel only when reasoning is empty", () => {
  const resolved = resolveThinking({
    reasoning: "   ",
    assistantText: "答案<think>内部</think>结尾",
  });
  assert.equal(resolved.thought, "内部");
  assert.equal(resolved.visible, "答案结尾");
  assert.equal(extractThinkBlocks("<think>内部</think>").thought, "内部");
});

test("an unclosed think tag stays out of the answer bubble", () => {
  const resolved = resolveThinking({
    reasoning: "",
    assistantText: "答案<think>还没完",
  });
  assert.equal(resolved.visible, "答案");
  assert.equal(resolved.thought, "还没完");
  assert.equal(extractThinkBlocks("答案<thi").visible, "答案");
});

test("panel collapses when answer text arrives unless the user toggled it", () => {
  assert.deepEqual(thinkingChrome({ live: false, userToggled: null }), { expanded: false });
  assert.equal(thinkingChrome({ live: false, userToggled: "expand" }).expanded, true);
  assert.deepEqual(thinkingChrome({ live: true, userToggled: null }), { expanded: true });
  assert.equal(thinkingChrome({ live: true, userToggled: "collapse" }).expanded, false);
});

test("a user stop marks the current turn interrupted", () => {
  const items = [
    { kind: "user" as const },
    { kind: "thinking" as const, interrupted: false },
    { kind: "assistant" as const, interrupted: false },
  ];
  const next = interruptTurnItems(items);
  assert.equal(next[1]?.interrupted, true);
  assert.equal(
    thinkingChrome({ live: false, userToggled: null }).expanded,
    false,
    "interrupted thinking auto-collapses (D9)",
  );
});

test("a thinking toggle stays on the item", () => {
  const items: ThinkingToggleItem[] = [
    { id: 1, kind: "thinking" },
    { id: 2, kind: "assistant" },
    { id: 3, kind: "user" },
  ];
  const expanded = withThinkingToggle(items, 1, "expand");
  assert.equal(expanded[0]?.userToggled, "expand");
  assert.equal(withThinkingToggle(expanded, 2, "collapse")[1]?.userToggled, "collapse");
  assert.equal(withThinkingToggle(expanded, 1, "expand"), expanded);
  assert.equal(withThinkingToggle(items, 9, "collapse"), items);
});

test("blank thought does not render a panel", () => {
  assert.equal(shouldRenderThinking("  "), false);
  assert.equal(shouldRenderThinking("先看文件"), true);
});

test("a final reasoning event replaces only the current step, earlier steps stay", () => {
  let steps = { settled: "", draft: "" };
  steps = nextThinkingSteps(steps, "先读", false);
  steps = nextThinkingSteps(steps, "文件", false);
  assert.equal(thinkingStepsText(steps), "先读文件");
  steps = nextThinkingSteps(steps, "先读文件。", true);
  assert.equal(thinkingStepsText(steps), "先读文件。");
  // 工具调用之后的下一步思考
  steps = nextThinkingSteps(steps, "再写", false);
  assert.equal(thinkingStepsText(steps), "先读文件。\n\n再写");
  steps = nextThinkingSteps(steps, "再写报告。", true);
  assert.equal(thinkingStepsText(steps), "先读文件。\n\n再写报告。");
  // 与重开历史一致：每条消息一块思考，按顺序拼起来就是同一段文字
  assert.equal(thinkingStepsText(steps), ["先读文件。", "再写报告。"].join("\n\n"));
});

const think = (overrides: Partial<ThinkingContextItem> = {}): ThinkingContextItem =>
  ({ id: 1, kind: "thinking", thought: "先看文件", interrupted: false, ...overrides });

test("thinkingPreview denoises markdown and picks first/live-last-completed line (R4-M7)", () => {
  assert.equal(thinkingPreview("## 标题\n\n**正文** 第一行\n第二行", false), "标题");
  assert.equal(thinkingPreview("- 项目\n> 引用\n`code`", false), "项目");
  assert.equal(thinkingPreview("第一行\n第二行\n正在输出", true), "第二行");
  assert.equal(thinkingPreview("只有一行还没换行", true), "只有一行还没换行");
  assert.equal(thinkingPreview("\n\n第一行\n", true), "第一行");
  assert.equal(thinkingPreview("**\n#", false), "");
  assert.equal(thinkingPreview("x".repeat(300), false).length, 200);
  assert.equal(thinkingPreview("a\r\nb\r\nc", true), "b");
});

test("shouldRenderThinking keeps trim predicate; decoration-only still renders (R4-M6)", () => {
  assert.equal(shouldRenderThinking("  "), false);
  assert.equal(shouldRenderThinking("**"), true);
  assert.equal(thinkingPreview("**", false), "");
});

test("resolveThinkingContext ends live on every D9 trigger, scanning raw items", () => {
  const triggers: ThinkingContextItem[] = [
    { id: 2, kind: "tool" },
    { id: 2, kind: "todo" },
    { id: 2, kind: "ask" },
    { id: 2, kind: "input" },
    { id: 2, kind: "subagent-run" },
    { id: 2, kind: "expert-team-run" },
    { id: 2, kind: "agent-confirm" },
    { id: 2, kind: "skill-confirm" },
    { id: 2, kind: "skill-success" },
    { id: 2, kind: "attachment", sourceText: "{}" },
    { id: 2, kind: "artifact" },
    { id: 2, kind: "artifact-error" },
    { id: 2, kind: "assistant", text: "可见正文" },
    { id: 2, kind: "thinking", thought: "下一轮", roundKey: 20 },
  ];
  for (const trigger of triggers) {
    const items = [think({ roundKey: 10 }), trigger];
    const resolved = resolveThinkingContext({ items, index: 0, connectionLost: false });
    assert.equal(resolved.live, false, `trigger ${trigger.kind}`);
  }
  // 非触发项：note、artifact-group、artifact-loading、空 think 的 assistant、同轮无 key 续想。
  for (const passive of [
    { id: 2, kind: "note", text: "继续" },
    { id: 2, kind: "artifact-group" },
    { id: 2, kind: "artifact-loading" },
    { id: 2, kind: "assistant", text: "<think>还在想</think>" },
  ] as ThinkingContextItem[]) {
    assert.equal(resolveThinkingContext({ items: [think(), passive], index: 0, connectionLost: false }).live, true, `passive ${passive.kind}`);
  }
});

test("resolveThinkingContext historical/interrupted/connectionLost/turnFinal settle live", () => {
  assert.equal(resolveThinkingContext({ items: [think()], index: 0, connectionLost: false, historical: true }).live, false);
  assert.equal(resolveThinkingContext({ items: [think({ interrupted: true })], index: 0, connectionLost: false }).interrupted, true);
  assert.equal(resolveThinkingContext({ items: [think({ interrupted: true })], index: 0, connectionLost: false }).live, false);
  assert.equal(resolveThinkingContext({ items: [think()], index: 0, connectionLost: true }).live, false);
  assert.equal(resolveThinkingContext({
    items: [{ id: 9, kind: "user" }, think()], index: 1, connectionLost: false, turnFinalByUserId: { 9: true },
  }).live, false);
});

test("governing-user binding skips unstarted users and never borrows the latest turn flag (R4-I4)", () => {
  const items: ThinkingContextItem[] = [
    { id: 1, kind: "user" },
    think({ id: 2 }),
    { id: 3, kind: "user" },
    think({ id: 4 }),
    { id: 5, kind: "user", queueItemId: "q1" },
    { id: 6, kind: "user", sendRejected: true },
    { id: 7, kind: "user", notStarted: true },
  ];
  // think4 归属 user3：只给 user1 的终结标志不得误判 think4（绑定按最近已启动 user）。
  const late = resolveThinkingContext({ items, index: 3, connectionLost: false, turnFinalByUserId: { 1: true } });
  assert.equal(late.live, true);
  const settled = resolveThinkingContext({ items, index: 3, connectionLost: false, turnFinalByUserId: { 3: true } });
  assert.equal(settled.live, false);
  // think2 被新的已启动 user3 取代（等价 segment.final），与标志无关。
  const early = resolveThinkingContext({ items, index: 1, connectionLost: false, turnFinalByUserId: {} });
  assert.equal(early.live, false);
  // 无已启动 user 时用 turnFinalWithoutUser。
  assert.equal(resolveThinkingContext({ items: [think()], index: 0, connectionLost: false, turnFinalWithoutUser: true }).live, false);
  // 排队/抛错/未启动消息不是回合边界：其后的可见正文仍结束前一块思考。
  const queued: ThinkingContextItem[] = [
    think(), { id: 2, kind: "user", queueItemId: "q1" }, { id: 3, kind: "assistant", text: "答案" },
  ];
  assert.equal(resolveThinkingContext({ items: queued, index: 0, connectionLost: false }).live, false);
  // 新的已启动 user 使旧回合被取代。
  const superseded: ThinkingContextItem[] = [think(), { id: 2, kind: "user" }];
  assert.equal(resolveThinkingContext({ items: superseded, index: 0, connectionLost: false }).live, false);
});

test("assistant inline think settles on its own visible body and shares the same contract", () => {
  const items: ThinkingContextItem[] = [
    { id: 1, kind: "user" },
    { id: 2, kind: "assistant", text: "<think>内部</think>答案" },
  ];
  const resolved = resolveThinkingContext({ items, index: 1, connectionLost: false });
  assert.equal(resolved.live, false);
  assert.equal(resolved.preview, "内部");
  const streaming: ThinkingContextItem[] = [
    { id: 1, kind: "user" },
    { id: 2, kind: "assistant", text: "<think>还在想" },
  ];
  assert.equal(resolveThinkingContext({ items: streaming, index: 1, connectionLost: false }).live, true);
});

test("thinkingChrome new contract: manual wins, otherwise live; interrupted auto-collapses via live", () => {
  assert.deepEqual(thinkingChrome({ live: true, userToggled: null }), { expanded: true });
  assert.deepEqual(thinkingChrome({ live: false, userToggled: null }), { expanded: false });
  assert.deepEqual(thinkingChrome({ live: false, userToggled: "expand" }), { expanded: true });
  assert.deepEqual(thinkingChrome({ live: true, userToggled: "collapse" }), { expanded: false });
});

test("resolveThinkingLiveById matches resolveThinkingContext across mixed turns and flags", () => {
  const items: ThinkingContextItem[] = [
    think({ id: 100, thought: "无用户开局思考" }),
    { id: 101, kind: "note", text: "提示" },
    { id: 102, kind: "user" },
    think({ id: 103, thought: "历史思考", historical: true, roundKey: 1 }),
    think({ id: 104, thought: "中断思考", interrupted: true, roundKey: 1 }),
    { id: 105, kind: "assistant", text: "<think>历史内联</think>", historical: true, roundKey: 1 },
    { id: 106, kind: "user" },
    think({ id: 107, thought: "轮1想", roundKey: 10 }),
    { id: 108, kind: "assistant", text: "<think>轮1内联</think>可见", roundKey: 10 },
    think({ id: 109, thought: "轮2想", roundKey: 20 }),
    { id: 110, kind: "tool" },
    { id: 111, kind: "user" },
    think({ id: 112, thought: "最新轮想", roundKey: 30 }),
    { id: 113, kind: "user", queueItemId: "q1" },
    { id: 114, kind: "user", sendRejected: true },
    { id: 115, kind: "user", notStarted: true },
    { id: 116, kind: "artifact-group" },
    { id: 117, kind: "artifact-loading" },
    { id: 118, kind: "assistant", text: "<think>仍在想", roundKey: 30 },
  ];
  const trailingRoundSwitch: ThinkingContextItem[] = [
    { id: 200, kind: "user" },
    think({ id: 201, thought: "无 key 思考" }),
    think({ id: 202, thought: "轮1", roundKey: 1 }),
    think({ id: 203, thought: "轮2", roundKey: 2 }),
    think({ id: 204, thought: "轮2续", roundKey: 2 }),
    { id: 205, kind: "assistant", text: "<think>同轮2内联</think>", roundKey: 2 },
  ];
  const scenarios: {
    items: readonly ThinkingContextItem[];
    connectionLost: boolean;
    turnFinalByUserId: Readonly<Record<number, boolean>>;
    turnFinalWithoutUser: boolean;
  }[] = [
    { items, connectionLost: false, turnFinalByUserId: {}, turnFinalWithoutUser: false },
    { items, connectionLost: false, turnFinalByUserId: { 102: true }, turnFinalWithoutUser: false },
    { items, connectionLost: false, turnFinalByUserId: { 102: true, 111: true }, turnFinalWithoutUser: true },
    { items, connectionLost: true, turnFinalByUserId: {}, turnFinalWithoutUser: false },
    { items: trailingRoundSwitch, connectionLost: false, turnFinalByUserId: {}, turnFinalWithoutUser: false },
    { items: trailingRoundSwitch, connectionLost: false, turnFinalByUserId: { 200: true }, turnFinalWithoutUser: false },
  ];
  for (const [scenarioIndex, scenario] of scenarios.entries()) {
    const byId = resolveThinkingLiveById(scenario);
    for (let i = 0; i < scenario.items.length; i += 1) {
      const item = scenario.items[i]!;
      if (item.kind !== "thinking" && item.kind !== "assistant") continue;
      const expected = resolveThinkingContext({ ...scenario, index: i }).live;
      assert.equal(byId.get(item.id), expected, `scenario ${scenarioIndex} item ${item.id}`);
    }
  }
});
