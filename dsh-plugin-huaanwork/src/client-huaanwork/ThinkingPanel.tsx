import { useEffect, useId, useRef, useState } from "react";
import { INNER_PIN_THRESHOLD_PX, isPinnedToBottom } from "./logic/chatScroll.ts";
import { thinkingChrome, thinkingPreview } from "./logic/thinkingPanel.ts";

export function ThinkingPanel({
  thought,
  live,
  interrupted = false,
  historical = false,
  userToggled = null,
  anchorId,
  onToggle,
}: {
  thought: string;
  live: boolean;
  interrupted?: boolean;
  historical?: boolean;
  userToggled?: "expand" | "collapse" | null;
  anchorId?: number | string;
  onToggle?: (next: "expand" | "collapse") => void;
}) {
  const [localToggle, setLocalToggle] = useState<"expand" | "collapse" | null>(null);
  const [copied, setCopied] = useState(false);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);
  const bodyRef = useRef<HTMLPreElement | null>(null);
  const pinnedRef = useRef(true);
  const bodyId = useId();
  const toggle = onToggle ? userToggled : (localToggle ?? userToggled);
  const effectiveLive = historical ? false : live;
  const chrome = thinkingChrome({ live: effectiveLive, userToggled: toggle });
  const preview = chrome.expanded ? "" : thinkingPreview(thought, effectiveLive);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (copyTimer.current !== null) clearTimeout(copyTimer.current);
    };
  }, []);

  useEffect(() => {
    if (chrome.expanded) pinnedRef.current = true;
  }, [chrome.expanded]);

  useEffect(() => {
    if (!effectiveLive || !chrome.expanded) return;
    const el = bodyRef.current;
    if (el && pinnedRef.current) el.scrollTop = el.scrollHeight;
  }, [thought, effectiveLive, chrome.expanded]);

  const flip = () => {
    const next = chrome.expanded ? "collapse" : "expand";
    if (onToggle) onToggle(next);
    else setLocalToggle(next);
  };

  const copy = () => {
    try {
      void navigator.clipboard?.writeText(thought)?.then(() => {
        if (!mountedRef.current) return;
        setCopied(true);
        if (copyTimer.current !== null) clearTimeout(copyTimer.current);
        copyTimer.current = setTimeout(() => {
          copyTimer.current = null;
          if (mountedRef.current) setCopied(false);
        }, 1500);
      }).catch(() => undefined);
    } catch {
      /* 剪贴板不可用或同步抛错时保持静默（规格 §9）。 */
    }
  };

  return (
    <section
      className={`thinking-panel${effectiveLive ? " thinking-panel-live" : ""}`}
      {...(anchorId === undefined ? {} : { "data-anchor-id": anchorId })}
    >
      <button
        type="button"
        className="thinking-disclosure"
        aria-expanded={chrome.expanded}
        aria-controls={chrome.expanded ? bodyId : undefined}
        onClick={flip}
      >
        <svg className="thinking-icon" width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M8 1.5a4.5 4.5 0 0 0-2.6 8.17c.4.29.6.7.6 1.13v.7h4v-.7c0-.43.2-.84.6-1.13A4.5 4.5 0 0 0 8 1.5Z" stroke="currentColor" strokeWidth="1.3" />
          <path d="M6.5 13.5h3M7 15h2" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
        </svg>
        <span className="thinking-title">思考</span>
        {interrupted ? <span className="thinking-status">已中断</span> : null}
        {!chrome.expanded && preview ? <span className="thinking-preview">· {preview}</span> : null}
        <svg className={`thinking-chevron${chrome.expanded ? " is-open" : ""}`} width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M6 3.5 10.5 8 6 12.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {chrome.expanded ? (
        <div className="thinking-body-wrap" id={bodyId}>
          <div className="thinking-body-head">
            <button type="button" className="thinking-copy-btn" onClick={copy}>{copied ? "已复制" : "复制"}</button>
          </div>
          <pre
            className="thinking-body"
            ref={bodyRef}
            onScroll={(event) => {
              const el = event.currentTarget;
              pinnedRef.current = isPinnedToBottom(el, INNER_PIN_THRESHOLD_PX);
            }}
          >{thought}</pre>
        </div>
      ) : null}
    </section>
  );
}
