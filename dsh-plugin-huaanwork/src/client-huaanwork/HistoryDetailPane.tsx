import { useId, useMemo, useState } from "react";
import { ThinkingPanel } from "./ThinkingPanel.tsx";
import { pairHistoryDetailRecords, type HistoryDetailRow } from "./logic/historyPairing.ts";
import { todoLabel } from "./logic/outcomeCheck.ts";
import { resolveThinking, shouldRenderThinking } from "./logic/thinkingPanel.ts";
import { STATUS_TEXT, toolCallSummary } from "./logic/toolSummary.ts";
import { RESULT_PRESENT_FAILURE_NOTE } from "./logic/sessionChannel.ts";
import type { SessionDetailRecord } from "./rpc-types.ts";

/** 会话日志详情记录（与 sidecar session-view 的 detailRecords 对齐；唯一定义在 rpc-types）。 */
export type { SessionDetailRecord };

/** 历史会话详情视图模型：session.open 的 log/records/summary 组装结果。 */
export type SessionLogView = {
  sessionId: string;
  title: string;
  log: string;
  records: SessionDetailRecord[];
  createdAt?: number;
  lastTime?: number;
  cwd?: string;
  messageCount?: number;
  turnCount?: number;
  error?: string;
};

/** 历史条目时间格式化（今天/昨天/M月D日 HH:mm），App 的会话列表副行也复用。 */
export function formatSessionTime(ts: number): string {
  const date = new Date(ts);
  const hm = `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
  const now = new Date();
  if (date.toDateString() === now.toDateString()) return `今天 ${hm}`;
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (date.toDateString() === yesterday.toDateString()) return `昨天 ${hm}`;
  return `${date.getMonth() + 1}月${date.getDate()}日 ${hm}`;
}

type Props = {
  view: SessionLogView;
  busy: boolean;
  onResume: () => void;
  onClose: () => void;
  /**
   * 是否展示「继续此会话」（session.resume 恢复到主对话流）。
   * 运行记录等只读场景（如自动化运行会话）传 false。缺省 true，保持既有行为。
   */
  canResume?: boolean;
};

/** 历史会话详情（主区域内嵌）：完整上下文 + 原始日志切换 + 继续会话。 */
export default function HistoryDetailPane({ view, busy, onResume, onClose, canResume = true }: Props) {
  const [showRaw, setShowRaw] = useState(false);
  const metaParts = sessionDetailMeta(view);
  const rows = useMemo(() => pairHistoryDetailRecords(view.records), [view.records]);
  return (
    <div className="history-pane">
      <header className="pane-header">
        <h2 className="session-detail-title" title={view.sessionId}>
          {view.title}
        </h2>
        <div className="row">
          {canResume ? (
            <button
              type="button"
              className="btn primary"
              disabled={busy}
              title="恢复该会话的完整上下文，在原会话上继续对话"
              onClick={onResume}
            >
              {busy ? "恢复中…" : "继续此会话"}
            </button>
          ) : null}
          <button type="button" onClick={() => setShowRaw((prev) => !prev)}>
            {showRaw ? "会话详情" : "原始日志"}
          </button>
          <button type="button" onClick={onClose}>
            返回
          </button>
        </div>
      </header>
      {metaParts.length > 0 ? (
        <p className="detail-meta">
          {metaParts.map((part) => (
            <span key={part}>{part}</span>
          ))}
        </p>
      ) : null}
      {view.error ? (
        <p className="banner error" style={{ borderRadius: 8 }}>
          {view.error}
        </p>
      ) : null}
      {showRaw ? (
        <pre className="session-log">{view.log || "（空会话日志）"}</pre>
      ) : view.error ? null : view.records.length === 0 ? (
        <p className="panel-empty">该会话暂无消息记录。</p>
      ) : (
        <div className="session-detail">
          {rows.map((row, position) => (
            <HistoryDetailRowView
              key={`${row.index}:${rowKeyOf(row)}`}
              row={row}
              position={position}
              rows={rows}
              cwd={view.cwd}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function sessionDetailMeta(view: SessionLogView): string[] {
  const parts: string[] = [];
  const start = typeof view.createdAt === "number" ? formatSessionTime(view.createdAt) : "";
  const end = typeof view.lastTime === "number" ? formatSessionTime(view.lastTime) : "";
  if (start && end && start !== end) parts.push(`${start} – ${end}`);
  else if (start || end) parts.push(start || end);
  if (view.cwd) parts.push(view.cwd);
  if (typeof view.messageCount === "number") parts.push(`${view.messageCount} 条消息`);
  if (typeof view.turnCount === "number") parts.push(`${view.turnCount} 轮`);
  parts.push(`ID ${view.sessionId}`);
  return parts;
}

function recordKeyOf(record: SessionDetailRecord): string {
  const callId = "callId" in record && typeof record.callId === "string" ? record.callId : "";
  const size = record.kind === "tool-call" ? (record.args?.length ?? 0) : record.text.length;
  return `${record.kind}:${record.time}:${callId}:${size}`;
}

function rowKeyOf(row: HistoryDetailRow): string {
  if (row.kind === "note") return `note:${row.text}`;
  if (row.kind === "tool") return recordKeyOf(row.call);
  return recordKeyOf(row.record);
}

/** 同轮前序独立 thinking 判定（thinkingBefore 的只读等价；跳过空白 thinking 对齐 ChatRow）。 */
function hasPriorThinking(rows: readonly HistoryDetailRow[], position: number): boolean {
  const target = rows[position];
  const roundKey = target?.kind === "assistant" && target.record.kind === "assistant" ? target.record.roundKey : undefined;
  for (let i = position - 1; i >= 0; i -= 1) {
    const row = rows[i];
    if (!row) continue;
    if (row.kind === "user") return false;
    if (row.kind !== "thinking" || row.record.kind !== "thinking" || !shouldRenderThinking(row.record.text)) continue;
    const thinkingKey = row.record.roundKey;
    if (roundKey === undefined || thinkingKey === undefined || thinkingKey === roundKey) return true;
    return false;
  }
  return false;
}

function HistoryDetailRowView({ row, position, rows, cwd }: {
  row: HistoryDetailRow;
  position: number;
  rows: readonly HistoryDetailRow[];
  cwd: string | undefined;
}) {
  if (row.kind === "user" && row.record.kind === "user") {
    return (
      <div className="detail-row detail-user">
        <span className="detail-role">你</span>
        <div className="detail-bubble">{row.record.text}</div>
      </div>
    );
  }
  if (row.kind === "assistant" && row.record.kind === "assistant") {
    const resolved = resolveThinking({ reasoning: "", assistantText: row.record.text });
    const showInline = shouldRenderThinking(resolved.thought) && !hasPriorThinking(rows, position);
    if (!showInline && resolved.visible.trim().length === 0) return null;
    return (
      <div className="detail-row detail-assistant">
        <span className="detail-role">助手</span>
        <div className="detail-body">
          {showInline ? <ThinkingPanel thought={resolved.thought} live={false} historical /> : null}
          {resolved.visible.trim().length > 0 ? resolved.visible : null}
        </div>
      </div>
    );
  }
  if (row.kind === "thinking" && row.record.kind === "thinking") {
    if (!shouldRenderThinking(row.record.text)) return null;
    return <ThinkingPanel thought={row.record.text} live={false} historical />;
  }
  if (row.kind === "note") return <div className="note">{row.text}</div>;
  if (row.kind === "result-present-failure") return <div className="note">{RESULT_PRESENT_FAILURE_NOTE}</div>;
  if (row.kind === "todo" && row.record.kind === "tool-call") {
    if (!Array.isArray(row.record.todos)) return <div className="note">历史待办无法解析</div>;
    return (
      <div className="card todo-card">
        <span className="ttl">待办</span>
        {row.record.todos.map((todo, index) => (
          <div key={`${index}-${todo.content}`} className={todo.status === "completed" ? "muted" : undefined}>
            <span className="badge">{todoLabel(todo.status)}</span> {todo.content}
          </div>
        ))}
      </div>
    );
  }
  if (row.kind === "tool" && row.call.kind === "tool-call") {
    return <HistoryToolRow row={row} cwd={cwd} />;
  }
  if (row.kind === "orphan-result" && row.record.kind === "tool-result") {
    return <HistoryOrphanResult record={row.record} />;
  }
  return null;
}

function HistoryToolRow({ row, cwd }: { row: Extract<HistoryDetailRow, { kind: "tool" }>; cwd: string | undefined }) {
  const [expanded, setExpanded] = useState(false);
  const bodyId = useId();
  const call = row.call;
  if (call.kind !== "tool-call") return null;
  const name = call.name || "tool";
  const summary = toolCallSummary({
    name,
    ...(call.args === undefined ? {} : { args: call.args }),
    ...(call.command === undefined ? {} : { command: call.command }),
    ...(call.summaryFields === undefined ? {} : { summaryFields: call.summaryFields }),
    ...(cwd === undefined ? {} : { cwd }),
  });
  const abnormal = row.status !== "done";
  const baseLabel = abnormal ? `${STATUS_TEXT[row.status]} · ${summary.text}` : summary.text;
  const resultText = row.status === "interrupted"
    ? "已中断"
    : row.status === "resultMissing"
      ? "历史记录未保存结果"
      : row.result?.kind === "tool-result" ? (row.result.text || "无输出") : "无输出";
  return (
    <section className={`tool-panel tool-panel-single tool-panel-${row.status}`} data-anchor-id={row.index} data-tool-count="1">
      <button
        type="button"
        className="tool-panel-title"
        aria-expanded={expanded}
        aria-controls={expanded ? bodyId : undefined}
        aria-label={row.truncated ? `${baseLabel} · 已截断` : baseLabel}
        onClick={() => setExpanded((prev) => !prev)}
      >
        <span className={`tool-status-dot tool-status-${row.status}`} aria-hidden="true" />
        {abnormal ? <span className={`tool-status-word tool-entry-${row.status}`}>{STATUS_TEXT[row.status]}</span> : null}
        <span className="tool-summary">
          <span className="tool-summary-verb">{summary.verb}</span>
          {summary.primary !== undefined ? <span className="tool-summary-primary" title={summary.title}>{summary.primary}</span> : null}
          {summary.secondary !== undefined ? <span className="tool-summary-secondary">{summary.secondary}</span> : null}
        </span>
        {row.truncated ? <span className="badge">已截断</span> : null}
        <svg className={`tool-chevron${expanded ? " is-open" : ""}`} width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M6 3.5 10.5 8 6 12.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {expanded ? (
        <div className="tool-panel-body" id={bodyId}>
          <div className="tool-panel-entry" data-tool-name={name} data-call-id={call.callId} data-round-key={call.roundKey}>
            <div className="tool-panel-detail">
              <h4>参数 · {name}</h4>
              <pre>{call.args?.trim() ? call.args : "未记录参数"}</pre>
              <h4>结果</h4>
              <pre>{resultText}</pre>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}

function HistoryOrphanResult({ record }: { record: Extract<SessionDetailRecord, { kind: "tool-result" }> }) {
  const [expanded, setExpanded] = useState(false);
  const bodyId = useId();
  const status = record.isError ? "failed" : "done";
  const baseLabel = record.isError ? "失败 · 工具结果" : "工具结果";
  return (
    <section className={`tool-panel tool-panel-single tool-panel-${status}`} data-tool-count="1">
      <button
        type="button"
        className="tool-panel-title"
        aria-expanded={expanded}
        aria-controls={expanded ? bodyId : undefined}
        aria-label={record.truncated ? `${baseLabel} · 已截断` : baseLabel}
        onClick={() => setExpanded((prev) => !prev)}
      >
        <span className={`tool-status-dot tool-status-${status}`} aria-hidden="true" />
        {record.isError ? <span className="tool-status-word tool-entry-failed">失败</span> : null}
        <span className="tool-board-title">工具结果</span>
        {record.truncated ? <span className="badge">已截断</span> : null}
        <svg className={`tool-chevron${expanded ? " is-open" : ""}`} width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M6 3.5 10.5 8 6 12.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {expanded ? (
        <div className="tool-panel-body" id={bodyId}>
          <div className="tool-panel-detail"><pre>{record.text || "无输出"}</pre></div>
        </div>
      ) : null}
    </section>
  );
}
