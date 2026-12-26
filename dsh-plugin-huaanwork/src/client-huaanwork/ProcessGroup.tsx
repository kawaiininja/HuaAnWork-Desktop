import { useId } from "react";
import type { ProcessGroupRow } from "./logic/processGroup.ts";
import { resolveThinking, type ThinkingContextItem } from "./logic/thinkingPanel.ts";
import type { PanelToggle, ToolPanelItem } from "./logic/toolPanel.ts";
import ToolPanel from "./ToolPanel.tsx";
import { ThinkingPanel } from "./ThinkingPanel.tsx";

export default function ProcessGroup({
  groupAnchorId,
  title,
  expanded,
  run,
  totalTools,
  onToggleGroup,
  onToggleThinking,
  onToggleToolPanel,
}: {
  groupAnchorId: number;
  title: string;
  expanded: boolean;
  run: readonly ProcessGroupRow<ToolPanelItem & ThinkingContextItem>[];
  totalTools: number;
  onToggleGroup: (next: PanelToggle) => void;
  onToggleThinking: (itemId: number, next: "expand" | "collapse") => void;
  onToggleToolPanel: (anchorId: number, next: PanelToggle) => void;
}) {
  const bodyId = useId();
  return (
    <section
      className="process-group"
      data-group-anchor-id={groupAnchorId}
      data-step-count={run.length}
      data-tool-count={totalTools}
    >
      <button
        type="button"
        className="process-group-toggle"
        aria-expanded={expanded}
        aria-controls={expanded ? bodyId : undefined}
        onClick={() => onToggleGroup(expanded ? "collapse" : "expand")}
      >
        <span className="process-group-title" title={title}>{title}</span>
        <svg className={`tool-chevron${expanded ? " is-open" : ""}`} width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M6 3.5 10.5 8 6 12.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {expanded ? (
        <div className="process-group-body" id={bodyId}>
          {run.map((row) => {
            if (row.kind === "panel") {
              return <ToolPanel key={row.panel.anchorId} panel={row.panel} onToggle={onToggleToolPanel} />;
            }
            if (row.kind === "virtual-thinking") {
              return (
                <ThinkingPanel
                  key={`${row.assistantId}:think`}
                  anchorId={`${row.assistantId}:think`}
                  thought={row.thought}
                  live={false}
                  userToggled={row.userToggled ?? null}
                  onToggle={(next) => onToggleThinking(row.assistantId, next)}
                />
              );
            }
            const item = row.item;
            if (item.kind === "thinking") {
              return (
                <ThinkingPanel
                  key={item.id}
                  anchorId={item.id}
                  thought={item.thought ?? ""}
                  live={false}
                  interrupted={item.interrupted === true}
                  userToggled={item.userToggled ?? null}
                  onToggle={(next) => onToggleThinking(item.id, next)}
                />
              );
            }
            if (item.kind === "assistant") {
              return (
                <ThinkingPanel
                  key={item.id}
                  anchorId={item.id}
                  thought={resolveThinking({ reasoning: "", assistantText: item.text ?? "" }).thought}
                  live={false}
                  interrupted={item.interrupted === true}
                  userToggled={item.userToggled ?? null}
                  onToggle={(next) => onToggleThinking(item.id, next)}
                />
              );
            }
            return null;
          })}
        </div>
      ) : null}
    </section>
  );
}
