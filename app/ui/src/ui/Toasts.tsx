// Messages that float in the bottom-right corner, over the page, so a message
// never pushes the content down. An ok or info message closes by itself after
// TOAST_MS; the timer pauses while the pointer or the focus is on it. A warning
// or an error stays until its cause clears or the user closes it.

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Banner } from "./layout.tsx";
import { Icon } from "./icons.tsx";

export const TOAST_MS = 4000;

export type ToastTone = "ok" | "info" | "warn" | "danger";

export interface Toast {
  key: string;
  tone: ToastTone;
  text: string;
  // Absent: the toast has no close button and no timer, and stays until its owner drops it.
  onClose?: () => void;
  // False hides the close button and keeps the timer.
  closable?: boolean;
  // One button after the text, such as Undo.
  action?: { label: string; onClick(): void };
  // Drawn in place of the text banner. The text stays the accessible name.
  content?: ReactNode;
  hold?: boolean;
}

function useCloseTimer(toast: Toast, paused: boolean) {
  const { tone, text, hold, onClose } = toast;
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const remaining = useRef(TOAST_MS);
  const timed = (tone === "ok" || tone === "info") && !hold && onClose !== undefined;

  useEffect(() => {
    remaining.current = TOAST_MS;
  }, [tone, text, hold]);

  useEffect(() => {
    if (!timed || paused) return;
    const started = Date.now();
    const timer = setTimeout(() => closeRef.current?.(), remaining.current);
    return () => {
      clearTimeout(timer);
      remaining.current = Math.max(0, remaining.current - (Date.now() - started));
    };
  }, [timed, paused, tone, text]);
}

function ToastItem({ toast }: { toast: Toast }) {
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const frame = useRef<HTMLDivElement>(null);
  // A focused button that a content update removes, such as Cancel at the end of a batch, fires
  // no blur, so each render checks where the focus is.
  useEffect(() => {
    if (focused && !frame.current?.contains(document.activeElement)) setFocused(false);
  });
  useCloseTimer(toast, hovered || focused);
  const closable = toast.onClose !== undefined && toast.closable !== false;
  const className = ["toast", toast.action ? "toast-with-action" : "", toast.content ? "toast-with-content" : ""]
    .filter(Boolean)
    .join(" ");

  return (
    <div
      ref={frame}
      className={className}
      data-tone={toast.tone}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
    >
      {toast.content ? (
        <div className="toast-content" role="group" aria-label={toast.text}>
          {toast.content}
        </div>
      ) : (
        <Banner tone={toast.tone}>{toast.text}</Banner>
      )}
      {toast.action ? (
        <button type="button" className="toast-action" onClick={toast.action.onClick}>
          {toast.action.label}
        </button>
      ) : null}
      {closable ? (
        <button type="button" className="toast-close" aria-label="Close message" onClick={toast.onClose}>
          <Icon name="close" />
        </button>
      ) : null}
    </div>
  );
}

export function Toasts({ toasts }: { toasts: Toast[] }) {
  return (
    <div className="toasts" aria-live="polite">
      {toasts.map((toast) => (
        <ToastItem key={toast.key} toast={toast} />
      ))}
    </div>
  );
}
