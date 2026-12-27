/**
 * 主对话纯投影过程组（规格 §6，D8 方案 A）：只消费 projectToolPanels 的行与
 * D11 回合身份，不重算边界；右栏 selectProgressPanelModel 不受影响。
 */
import { isUnstartedUserItem } from "./concurrentTurn.ts";
import {
  resolveThinking,
  resolveThinkingLiveById,
  shouldRenderThinking,
  type ThinkingContextItem,
} from "./thinkingPanel.ts";
import type { PanelToggle, ToolPanelItem, ToolPanelRow, ToolPanelView } from "./toolPanel.ts";
import { aggregateCategoryCounts } from "./toolSummary.ts";

export type ProcessGroupRow<T extends ToolPanelItem = ToolPanelItem> =
  | ToolPanelRow<T>
  | { kind: "virtual-thinking"; assistantId: number; thought: string; userToggled?: "expand" | "collapse" };

export type MainChatRow<T extends ToolPanelItem = ToolPanelItem> =
  | { kind: "item"; index: number; item: Exclude<T, { kind: "tool" }>; suppressInlineThinking?: boolean }
  | { kind: "panel"; panel: ToolPanelView }
  | { kind: "process-group"; groupAnchorId: number; run: ProcessGroupRow<T>[];
      expanded: boolean; title: string; thinkingCount: number; panelCount: number; totalTools: number };

const INTERVENTION_KINDS = new Set(["ask", "input", "agent-confirm", "skill-confirm", "skill-success"]);

type GroupContext<T extends ToolPanelItem & ThinkingContextItem> = {
  items: readonly T[];
  turnFinalByUserId?: Readonly<Record<number, boolean>>;
  turnFinalWithoutUser?: boolean;
  connectionLost: boolean;
  liveById?: ReadonlyMap<number, boolean>;
};

function countGroup<T extends ToolPanelItem>(run: readonly ProcessGroupRow<T>[]): { thinkingCount: number; panelCount: number; totalTools: number } {
  let thinkingCount = 0;
  let panelCount = 0;
  let totalTools = 0;
  for (const row of run) {
    if (row.kind === "panel") {
      panelCount += 1;
      totalTools += row.panel.count;
    } else if (row.kind === "virtual-thinking") {
      thinkingCount += 1;
    } else if (row.item.kind === "thinking" || row.item.kind === "assistant") {
      thinkingCount += 1;
    }
  }
  return { thinkingCount, panelCount, totalTools };
}

export function processGroupTitle<T extends ToolPanelItem>(run: readonly ProcessGroupRow<T>[]): string {
  const { thinkingCount, panelCount } = countGroup(run);
  const aggregate = aggregateCategoryCounts(run.flatMap((row) => row.kind === "panel" ? row.panel.tools : []));
  if (thinkingCount > 0 && panelCount > 0) return `思考 ${thinkingCount} 次 · ${aggregate}`;
  if (panelCount > 0) return `已执行 ${panelCount} 步 · ${aggregate}`;
  return `思考 ${thinkingCount} 次`;
}

function groupExpanded<T extends ToolPanelItem & ThinkingContextItem>(
  anchor: T | undefined,
  run: readonly ProcessGroupRow<T>[],
): boolean {
  if (anchor?.groupToggled === "expand") return true;
  if (anchor?.groupToggled === "collapse") return false;
  for (const row of run) {
    if (row.kind === "panel" && row.panel.panelToggled === "expand") return true;
    if (row.kind === "item" && row.item.userToggled === "expand") return true;
    if (row.kind === "virtual-thinking" && row.userToggled === "expand") return true;
  }
  return false;
}

export function groupProcessRows<T extends ToolPanelItem & ThinkingContextItem>(
  toolRows: readonly ToolPanelRow<T>[],
  context: GroupContext<T>,
): MainChatRow<T>[] {
  // 调用方已算好 liveById 时直接复用；否则回落到 Task 5 的 O(N) live 判定。
  const liveById = context.liveById ?? resolveThinkingLiveById({
    items: context.items,
    ...(context.turnFinalByUserId === undefined ? {} : { turnFinalByUserId: context.turnFinalByUserId }),
    ...(context.turnFinalWithoutUser === undefined ? {} : { turnFinalWithoutUser: context.turnFinalWithoutUser }),
    connectionLost: context.connectionLost,
  });
  // 单遍前扫等价于原向后扫描：只在同 user 段内看最近一条非空 thinking 的 roundKey。
  const itemById = new Map<number, T>();
  const nativeReasoningBefore: boolean[] = new Array<boolean>(context.items.length).fill(false);
  let hasNonBlankThinkingInTurn = false;
  let lastNonBlankThinkingRoundKey: number | undefined;
  for (let i = 0; i < context.items.length; i += 1) {
    const item = context.items[i];
    if (!item) continue;
    itemById.set(item.id, item);
    if (item.kind === "user") {
      if (isUnstartedUserItem(item)) continue;
      hasNonBlankThinkingInTurn = false;
      lastNonBlankThinkingRoundKey = undefined;
      continue;
    }
    if (item.kind === "thinking") {
      if (shouldRenderThinking(item.thought ?? "")) {
        hasNonBlankThinkingInTurn = true;
        lastNonBlankThinkingRoundKey = item.roundKey;
      }
      continue;
    }
    if (item.kind === "assistant") {
      nativeReasoningBefore[i] = hasNonBlankThinkingInTurn
        && (item.roundKey === undefined || lastNonBlankThinkingRoundKey === undefined || lastNonBlankThinkingRoundKey === item.roundKey);
    }
  }

  // 后缀待决卡标记：同一用户回合内、run 之后任意位置出现即满足 D8 条件 2。
  const interventionAfter: boolean[] = new Array<boolean>(toolRows.length).fill(false);
  let seen = false;
  let suffixUserId: number | undefined;
  for (let i = toolRows.length - 1; i >= 0; i -= 1) {
    const row = toolRows[i];
    if (!row) continue;
    if (row.userId !== suffixUserId) {
      suffixUserId = row.userId;
      seen = false;
    }
    interventionAfter[i] = seen;
    if (row.kind === "item" && INTERVENTION_KINDS.has(row.item.kind)) seen = true;
  }

  const out: MainChatRow<T>[] = [];
  let run: ProcessGroupRow<T>[] = [];
  let runStart = -1;
  let runUserId: number | undefined;
  let pendingAssistant: { index: number; item: Exclude<T, { kind: "tool" }> } | undefined;

  const flush = (): void => {
    const first = run[0];
    if (!first) {
      run = [];
      pendingAssistant = undefined;
      return;
    }
    // virtual 行只在尾部吸收，run[0] 必为真实投影行（D11 携带 segmentFinal）。
    const segmentFinal = first.kind === "virtual-thinking" ? false : first.segmentFinal;
    const collapse = run.length >= 2 && (segmentFinal || interventionAfter[runStart] === true);
    if (collapse) {
      const anchorId = first.kind === "panel" ? first.panel.anchorId : first.kind === "item" ? first.item.id : first.assistantId;
      out.push({
        kind: "process-group",
        groupAnchorId: anchorId,
        run,
        expanded: groupExpanded(itemById.get(anchorId), run),
        title: processGroupTitle(run),
        ...countGroup(run),
      });
      if (pendingAssistant) {
        out.push({ kind: "item", index: pendingAssistant.index, item: pendingAssistant.item, suppressInlineThinking: true });
      }
    } else {
      for (const row of run) {
        if (row.kind === "virtual-thinking") continue;
        if (row.kind === "panel") out.push({ kind: "panel", panel: row.panel });
        else out.push({ kind: "item", index: row.index, item: row.item });
      }
      if (pendingAssistant) out.push({ kind: "item", index: pendingAssistant.index, item: pendingAssistant.item });
    }
    run = [];
    runStart = -1;
    pendingAssistant = undefined;
  };

  for (let i = 0; i < toolRows.length; i += 1) {
    const row = toolRows[i];
    if (!row) continue;
    if (run.length > 0 && row.userId !== runUserId) flush();
    runUserId = row.userId;

    if (row.kind === "panel") {
      if (row.panel.status === "done") {
        if (run.length === 0) runStart = i;
        run.push(row);
        continue;
      }
    } else if (row.item.kind === "thinking") {
      if (shouldRenderThinking(row.item.thought ?? "") && row.item.interrupted !== true && liveById.get(row.item.id) !== true) {
        if (run.length === 0) runStart = i;
        run.push(row);
        continue;
      }
    } else if (row.item.kind === "assistant") {
      const item = row.item;
      if (item.interrupted !== true && liveById.get(item.id) !== true && nativeReasoningBefore[row.index] !== true) {
        const resolved = resolveThinking({ reasoning: "", assistantText: item.text ?? "" });
        if (shouldRenderThinking(resolved.thought)) {
          if (resolved.visible.trim().length === 0) {
            if (run.length === 0) runStart = i;
            run.push(row);
            continue;
          }
          // 末步内联 think 吸收（§6.2）：只在有前序 run 时尝试；立即 flush 严防旁白后继步骤跨阻断归并或气泡乱序（C-1）。
          if (run.length >= 1) {
            run.push({
              kind: "virtual-thinking",
              assistantId: item.id,
              thought: resolved.thought,
              ...(item.userToggled === undefined ? {} : { userToggled: item.userToggled }),
            });
            pendingAssistant = { index: row.index, item: row.item };
            flush();
            continue;
          }
        }
      }
    }

    flush();
    if (row.kind === "panel") out.push({ kind: "panel", panel: row.panel });
    else out.push({ kind: "item", index: row.index, item: row.item });
  }
  flush();
  return out;
}

export function withProcessGroupToggle<T extends { id: number; groupToggled?: PanelToggle }>(
  items: readonly T[],
  groupAnchorId: number,
  next: PanelToggle,
): readonly T[] {
  const index = items.findIndex((item) => item.id === groupAnchorId);
  if (index < 0) return items;
  const current = items[index];
  if (!current || current.groupToggled === next) return items;
  const slice = items.slice();
  slice[index] = { ...current, groupToggled: next };
  return slice;
}
