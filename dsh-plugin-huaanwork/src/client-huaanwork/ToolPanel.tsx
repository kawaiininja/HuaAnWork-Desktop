import { useEffect, useRef, useState } from "react";
import type { PanelToggle, ToolEntryView, ToolPanelView } from "./logic/toolPanel.ts";
import { ANNOUNCEMENT_TEXT } from "./logic/toolSummary.ts";

function StatusDot({ status }: { status: ToolEntryView["status"] }) {
  return <span className={`tool-status-dot tool-status-${status}`} aria-hidden="true" />;
}

function Chevron({ open }: { open: boolean }) {
  return (
    <svg className={`tool-chevron${open ? " is-open" : ""}`} width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M6 3.5 10.5 8 6 12.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function SummaryText({ tool }: { tool: ToolEntryView }) {
  const { summary } = tool;
  return (
    <span className="tool-summary">
      <span className="tool-summary-verb">{summary.verb}</span>
      {summary.primary !== undefined ? (
        <span className="tool-summary-primary" title={summary.title}>{summary.primary}</span>
      ) : null}
      {summary.secondary !== undefined ? <span className="tool-summary-secondary">{summary.secondary}</span> : null}
    </span>
  );
}

function ToolDetail({ tool, id }: { tool: ToolEntryView; id: string }) {
  return (
    <div className="tool-panel-detail" id={id}>
      <h4>参数 · {tool.name}</h4>
      <pre>{tool.args?.trim() ? tool.args : "未记录参数"}</pre>
      <h4>结果</h4>
      <pre>{tool.result}</pre>
    </div>
  );
}

export default function ToolPanel({
  panel,
  onToggle,
  idPrefix,
}: {
  panel: ToolPanelView;
  onToggle: (anchorId: number, next: PanelToggle) => void;
  /** 同一锚的面板可能同时挂载于主流与右栏；右栏传入前缀避免 DOM id 与 aria-controls 重复。 */
  idPrefix?: string;
}) {
  const [expandedTools, setExpandedTools] = useState<ReadonlySet<number>>(new Set());
  const [announcement, setAnnouncement] = useState("");
  const previousStatus = useRef(panel.status);
  useEffect(() => {
    if (previousStatus.current === panel.status) return;
    previousStatus.current = panel.status;
    setAnnouncement(ANNOUNCEMENT_TEXT[panel.status]);
  }, [panel.status]);

  const toggleTool = (id: number) => {
    setExpandedTools((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const idScope = idPrefix === undefined || idPrefix === "" ? "" : `-${idPrefix}`;
  const bodyId = `tool-panel-body${idScope}-${panel.anchorId}`;
  const single = panel.count === 1 ? panel.tools[0] : undefined;

  return (
    <section
      className={`tool-panel ${panel.count === 1 ? "tool-panel-single" : "tool-panel-multi"} tool-panel-${panel.status}`}
      data-anchor-id={panel.anchorId}
      data-tool-count={panel.count}
    >
      <span className="sr-only" role="status" aria-live="polite" aria-atomic="true">{announcement}</span>
      <button
        type="button"
        className="tool-panel-title"
        aria-expanded={panel.expanded}
        aria-controls={panel.expanded ? bodyId : undefined}
        aria-label={single?.truncated ? `${panel.title} · 已截断` : panel.title}
        onClick={() => onToggle(panel.anchorId, panel.expanded ? "collapse" : "expand")}
      >
        <StatusDot status={panel.status} />
        {single ? (
          <>
            {panel.status !== "running" && panel.status !== "done" ? (
              <span className={`tool-status-word tool-entry-${panel.status}`}>{single.statusText}</span>
            ) : null}
            <SummaryText tool={single} />
            {single.truncated ? <span className="badge">已截断</span> : null}
          </>
        ) : (
          <span className="tool-board-title">{panel.title}</span>
        )}
        <Chevron open={panel.expanded} />
      </button>
      {panel.expanded ? (
        <div className="tool-panel-body" id={bodyId}>
          {single ? (
            <div
              className="tool-panel-entry"
              data-tool-name={single.name}
              data-call-id={single.callId}
              data-round-key={single.roundKey}
            >
              <ToolDetail tool={single} id={`tool-detail${idScope}-${panel.anchorId}-${single.id}`} />
            </div>
          ) : panel.tools.map((tool) => {
            const expanded = expandedTools.has(tool.id);
            const detailId = `tool-detail${idScope}-${panel.anchorId}-${tool.id}`;
            return (
              <div
                className="tool-panel-entry"
                key={tool.id}
                data-tool-name={tool.name}
                data-call-id={tool.callId}
                data-round-key={tool.roundKey}
              >
                <button
                  type="button"
                  className="tool-panel-entry-title"
                  aria-expanded={expanded}
                  aria-controls={expanded ? detailId : undefined}
                  aria-label={`${tool.summary.text} · ${tool.statusText}${tool.truncated ? " · 已截断" : ""}`}
                  onClick={() => toggleTool(tool.id)}
                >
                  <StatusDot status={tool.status} />
                  <SummaryText tool={tool} />
                  <span className={`tool-entry-status tool-entry-${tool.status}`}>{tool.statusText}</span>
                  {tool.truncated ? <span className="badge">已截断</span> : null}
                  <Chevron open={expanded} />
                </button>
                {expanded ? <ToolDetail tool={tool} id={detailId} /> : null}
              </div>
            );
          })}
        </div>
      ) : null}
    </section>
  );
}
