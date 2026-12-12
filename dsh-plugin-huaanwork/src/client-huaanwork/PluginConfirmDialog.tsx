import { useModalLayer } from "@deepseek-ai/dsh-client-ui-primitives";
import { useEffect, useId, useRef, type ReactNode, type RefObject } from "react";

export interface PluginConfirmDialogProps {
  title: string;
  confirmLabel: string;
  busy: boolean;
  confirmDisabled?: boolean;
  onClose: () => void;
  onConfirm: () => void;
  children: ReactNode;
  fallbackFocusRef?: RefObject<HTMLElement | null>;
}

export default function PluginConfirmDialog({
  title,
  confirmLabel,
  busy,
  confirmDisabled,
  onClose,
  onConfirm,
  children,
  fallbackFocusRef,
}: PluginConfirmDialogProps) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const cancelButtonRef = useRef<HTMLButtonElement>(null);
  const wasBusyRef = useRef(busy);
  const fallbackRef = useRef(fallbackFocusRef);
  fallbackRef.current = fallbackFocusRef;

  const close = () => {
    if (!busy) onClose();
  };

  useModalLayer(dialogRef, true, close);

  useEffect(() => {
    const wasBusy = wasBusyRef.current;
    wasBusyRef.current = busy;
    const dialog = dialogRef.current;
    if (dialog === null) return;
    const doc = dialog.ownerDocument;
    const active = doc.activeElement;
    if (!wasBusy && busy) {
      if (
        !dialog.contains(active) ||
        ((active instanceof HTMLButtonElement || active instanceof HTMLInputElement) && active.disabled)
      ) {
        dialog.focus();
      }
      return;
    }
    if (wasBusy && !busy) {
      if (!dialog.contains(active) || active === dialog) {
        (cancelButtonRef.current ?? dialog).focus();
      }
    }
  }, [busy]);

  useEffect(() => {
    const doc = dialogRef.current?.ownerDocument ?? document;
    return () => {
      queueMicrotask(() => {
        const target = fallbackRef.current?.current;
        if (!target || !target.isConnected) return;
        if (doc.querySelector('[role="dialog"][aria-modal="true"]') !== null) return;
        const active = doc.activeElement;
        if (active === null || active === doc.body || !active.isConnected) {
          target.focus();
        }
      });
    };
  }, []);

  return (
    <div className="settings-overlay">
      <div
        ref={dialogRef}
        className="confirm-modal plugin-confirm-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
      >
        <h2 id={titleId}>{title}</h2>
        {children}
        <div className="row">
          <button
            ref={cancelButtonRef}
            type="button"
            className="btn"
            data-modal-autofocus
            disabled={busy}
            onClick={close}
          >
            取消
          </button>
          <button
            type="button"
            className="btn primary"
            disabled={busy || confirmDisabled === true}
            onClick={onConfirm}
          >
            {busy ? "处理中…" : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
