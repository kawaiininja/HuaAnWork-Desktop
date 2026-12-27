import { isUnstartedUserItem } from "./concurrentTurn.ts";

const CLOSED_THINK = /<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>/gi;
const OPEN_THINK = /<think(?:ing)?>[\s\S]*$/i;
const THINK_TAGS = ["<think>", "<thinking>", "</think>", "</thinking>"];

function holdIncompleteThinkTag(text: string): string {
  const lt = text.lastIndexOf("<");
  if (lt < 0) return text;
  const suffix = text.slice(lt);
  if (suffix.includes(">")) return text;
  const lower = suffix.toLowerCase();
  return THINK_TAGS.some((tag) => tag.startsWith(lower)) ? text.slice(0, lt) : text;
}

export function extractThinkBlocks(text: string): { visible: string; thought: string } {
  const head = holdIncompleteThinkTag(text);
  const parts: string[] = [];
  const withoutClosed = head.replace(CLOSED_THINK, (block) => {
    parts.push(block.replace(/<\/?think(?:ing)?>/gi, "").trim());
    return "";
  });
  const open = OPEN_THINK.exec(withoutClosed);
  const visible = open ? withoutClosed.slice(0, open.index) : withoutClosed;
  if (open) parts.push(open[0].replace(/<think(?:ing)?>/i, "").trim());
  return { visible, thought: parts.filter((part) => part.length > 0).join("\n") };
}

export function resolveThinking(input: { reasoning: string; assistantText: string }): { thought: string; visible: string } {
  const extracted = extractThinkBlocks(input.assistantText);
  const reasoning = input.reasoning.trim();
  if (reasoning.length > 0) return { thought: reasoning, visible: extracted.visible };
  return extracted;
}

/** 默认开合（规格 §4.3）：手动优先，否则跟随 live；interrupted/historical 已折进 live。 */
export function thinkingChrome(input: {
  live: boolean;
  userToggled: "expand" | "collapse" | null;
}): { expanded: boolean } {
  if (input.userToggled === "expand") return { expanded: true };
  if (input.userToggled === "collapse") return { expanded: false };
  return { expanded: input.live };
}

/**
 * 用户取消或回合失败：只改当前用户消息之后的思考和正文，思考标题保持「思考」并另显状态标签「已中断」、默认收起（规格 §4.1/§4.3）。
 * 排队中、本次已抛错或宿主没启动的用户消息没有开启回合，不能把正在执行的回合截断。
 */
export function interruptTurnItems<T extends {
  kind: string;
  interrupted?: boolean;
  queueItemId?: string;
  sendRejected?: boolean;
  notStarted?: boolean;
}>(items: readonly T[]): T[] {
  let turnStart = 0;
  for (let i = items.length - 1; i >= 0; i -= 1) {
    const item = items[i];
    if (item?.kind === "user" && !isUnstartedUserItem(item)) {
      turnStart = i + 1;
      break;
    }
  }
  let changed = false;
  const next = items.map((item, index) => {
    if (index < turnStart) return item;
    if ((item.kind === "thinking" || item.kind === "assistant") && item.interrupted !== true) {
      changed = true;
      return { ...item, interrupted: true };
    }
    return item;
  });
  return changed ? next : [...items];
}

export function shouldRenderThinking(thought: string): boolean {
  return thought.trim().length > 0;
}

/** 思考与正文条目共有的切换字段；调用方与测试据此标注条目数组。 */
export type ThinkingToggleItem = { id: number; kind: string; userToggled?: "expand" | "collapse" };

/** 把展开或收起记在思考条目上，切换标签后重挂载仍读得到。 */
export function withThinkingToggle<T extends ThinkingToggleItem>(
  items: readonly T[],
  itemId: number,
  userToggled: "expand" | "collapse",
): readonly T[] {
  const index = items.findIndex((item) => (item.kind === "thinking" || item.kind === "assistant") && item.id === itemId);
  if (index < 0) return items;
  const current = items[index];
  if (!current || current.userToggled === userToggled) return items;
  const next = items.slice();
  next[index] = { ...current, userToggled };
  return next;
}

/** 一回合的思考：已定稿的各步与当前步骤的草稿。 */
export type ThinkingSteps = { settled: string; draft: string };

function joinSteps(...parts: string[]): string {
  return parts.map((part) => part.trim()).filter((part) => part.length > 0).join("\n\n");
}

/** 非 final 追加到当前步骤；final 用全文替换当前步骤并定稿，之前定稿的步骤不动。 */
export function nextThinkingSteps(steps: ThinkingSteps, text: string, final: boolean): ThinkingSteps {
  if (final) return { settled: joinSteps(steps.settled, text), draft: "" };
  return { settled: steps.settled, draft: steps.draft + text };
}

/** 各步之间空一行，与重开历史时每条消息一块思考的文字一致。 */
export function thinkingStepsText(steps: ThinkingSteps): string {
  return joinSteps(steps.settled, steps.draft);
}

/** 收尾判定消费的结构化条目形状；ChatItem 结构可赋值，logic 不反向 import App。 */
export type ThinkingContextItem = {
  id: number;
  kind: string;
  text?: string;
  thought?: string;
  sourceText?: string;
  roundKey?: number;
  interrupted?: boolean;
  historical?: boolean;
  userToggled?: "expand" | "collapse";
  queueItemId?: string;
  sendRejected?: boolean;
  notStarted?: boolean;
};

const PREVIEW_MAX_CHARS = 200;
const LINE_SPLIT = /\r?\n/;
const BLOCK_PREFIX = /^(?:#{1,6}|[-*+]|>)(?:\s+|$)/;

function denoiseLine(raw: string): string {
  return raw.trim().replace(BLOCK_PREFIX, "").replace(/\*\*|__|`/g, "").trim();
}

/** 单行去噪预览（规格 §4.2）：结束取首行；直播取最近完成行，未换行取首行。 */
export function thinkingPreview(thought: string, live: boolean): string {
  const rawLines = thought.split(LINE_SPLIT);
  const clean = rawLines.map(denoiseLine).filter((line) => line.length > 0);
  const first = clean[0];
  if (first === undefined) return "";
  if (!live) return first.slice(0, PREVIEW_MAX_CHARS);
  if (rawLines.length >= 2) {
    const completed = rawLines.slice(0, -1).map(denoiseLine).filter((line) => line.length > 0);
    const last = completed[completed.length - 1];
    if (last !== undefined) return last.slice(0, PREVIEW_MAX_CHARS);
  }
  return first.slice(0, PREVIEW_MAX_CHARS);
}

const THINKING_END_KINDS = new Set([
  "tool", "todo", "ask", "input", "subagent-run", "expert-team-run",
  "agent-confirm", "skill-confirm", "skill-success", "attachment",
  "artifact", "artifact-error",
]);

/**
 * 统一收尾判定（规格 §4.3，D9 有意变更）。必须扫原始 items：subagent-run /
 * expert-team-run 在 contentView 被剔除、确认卡被映射成空 note，扫 contentView 永远看不见。
 */
export function resolveThinkingContext(input: {
  items: readonly ThinkingContextItem[];
  index: number;
  turnFinalByUserId?: Readonly<Record<number, boolean>>;
  turnFinalWithoutUser?: boolean;
  connectionLost: boolean;
  historical?: boolean;
}): { live: boolean; interrupted: boolean; preview: string } {
  const current = input.items[input.index];
  if (!current || (current.kind !== "thinking" && current.kind !== "assistant")) {
    return { live: false, interrupted: false, preview: "" };
  }
  const interrupted = current.interrupted === true;
  const currentAssistant = current.kind === "assistant"
    ? resolveThinking({ reasoning: "", assistantText: current.text ?? "" })
    : undefined;
  const thought = current.kind === "thinking" ? current.thought ?? "" : currentAssistant!.thought;
  const historical = input.historical === true || current.historical === true;
  let live = !(historical || interrupted || input.connectionLost);
  if (live) {
    let governingUserId: number | undefined;
    for (let i = input.index - 1; i >= 0; i -= 1) {
      const item = input.items[i];
      if (item?.kind === "user" && !isUnstartedUserItem(item)) {
        governingUserId = item.id;
        break;
      }
    }
    const turnFinal = governingUserId === undefined
      ? input.turnFinalWithoutUser === true
      : input.turnFinalByUserId?.[governingUserId] === true;
    if (turnFinal) live = false;
  }
  if (live && currentAssistant && currentAssistant.visible.trim().length > 0) {
    live = false;
  }
  if (live) {
    for (let i = input.index + 1; i < input.items.length; i += 1) {
      const item = input.items[i];
      if (!item) continue;
      if (item.kind === "user") {
        if (isUnstartedUserItem(item)) continue;
        live = false;
        break;
      }
      if (THINKING_END_KINDS.has(item.kind)) {
        live = false;
        break;
      }
      if (item.kind === "assistant") {
        const visible = resolveThinking({ reasoning: "", assistantText: item.text ?? "" }).visible;
        if (visible.trim().length > 0) {
          live = false;
          break;
        }
      }
      if ((item.kind === "thinking" || item.kind === "assistant")
        && item.roundKey !== undefined && item.roundKey !== current.roundKey) {
        live = false;
        break;
      }
    }
  }
  return { live, interrupted, preview: thinkingPreview(thought, live) };
}

/**
 * 线性两遍预计算全部 thinking / assistant 条目的 live 态，与 resolveThinkingContext(...).live
 * 严格等价但避免渲染循环 O(n²) 扫描及重复调用 thinkingPreview。
 */
export function resolveThinkingLiveById(input: {
  items: readonly ThinkingContextItem[];
  turnFinalByUserId?: Readonly<Record<number, boolean>>;
  turnFinalWithoutUser?: boolean;
  connectionLost: boolean;
}): Map<number, boolean> {
  const { items } = input;
  const governingUserIds: (number | undefined)[] = new Array(items.length);
  let latestStartedUserId: number | undefined;
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    governingUserIds[i] = latestStartedUserId;
    if (item?.kind === "user" && !isUnstartedUserItem(item)) {
      latestStartedUserId = item.id;
    }
  }

  const result = new Map<number, boolean>();
  let seenHardEnd = false;
  let seenKeyA: number | undefined;
  let seenKeyB: number | undefined;

  for (let i = items.length - 1; i >= 0; i -= 1) {
    const current = items[i];
    if (!current) continue;

    if (current.kind === "thinking" || current.kind === "assistant") {
      const visible = current.kind === "assistant" && !seenHardEnd
        ? resolveThinking({ reasoning: "", assistantText: current.text ?? "" }).visible
        : "";
      const hasOwnVisible = current.kind === "assistant" && visible.trim().length > 0;
      const governingUserId = governingUserIds[i];
      const turnFinal = governingUserId === undefined
        ? input.turnFinalWithoutUser === true
        : input.turnFinalByUserId?.[governingUserId] === true;
      const live = !(
        current.historical === true
        || current.interrupted === true
        || input.connectionLost
        || turnFinal
        || hasOwnVisible
        || seenHardEnd
        || (seenKeyA !== undefined && seenKeyA !== current.roundKey)
        || (seenKeyB !== undefined && seenKeyB !== current.roundKey)
      );
      result.set(current.id, live);

      if (hasOwnVisible) seenHardEnd = true;
      if (current.roundKey !== undefined) {
        if (seenKeyA === undefined) seenKeyA = current.roundKey;
        else if (seenKeyB === undefined && current.roundKey !== seenKeyA) seenKeyB = current.roundKey;
      }
      continue;
    }

    if ((current.kind === "user" && !isUnstartedUserItem(current)) || THINKING_END_KINDS.has(current.kind)) {
      seenHardEnd = true;
    }
  }

  return result;
}
