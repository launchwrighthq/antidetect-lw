// The one toast stack of the app window (home-layout spec 2.7, N1 to N4). The list lives in
// React state here, so it is a view of this window only and survives a change of screen.

import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from "react";
import { Toasts, type Toast, type ToastTone } from "./Toasts.tsx";

export const MAX_TOASTS = 3;

export interface ToastInput {
  // A toast with the key of a shown toast updates it in place.
  key?: string;
  tone: ToastTone;
  text: string;
  action?: { label: string; onClick(): void };
  closable?: boolean;
  content?: ReactNode;
  // True: the auto-close timer does not run, and the stack drops this toast last.
  hold?: boolean;
  // Called when the user closes the toast, the timer ends it, or a newer toast pushes it out.
  onClose?(): void;
}

export interface ToastApi {
  show(toast: ToastInput): string;
  close(key: string): void;
}

interface Entry extends ToastInput {
  key: string;
}

const ToastContext = createContext<ToastApi | null>(null);

// The oldest toast that is not on hold, ok and info before warn and danger. With every toast on
// hold, the oldest one goes, so the stack never shows more than MAX_TOASTS.
function evictionIndex(list: Entry[]): number {
  const free = list.map((entry, index) => ({ entry, index })).filter(({ entry }) => !entry.hold);
  if (free.length === 0) return 0;
  const quiet = free.find(({ entry }) => entry.tone === "ok" || entry.tone === "info");
  return (quiet ?? free[0]!).index;
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const listRef = useRef<Entry[]>([]);
  const [list, setList] = useState<Entry[]>([]);
  const nextId = useRef(0);

  const commit = useCallback((next: Entry[]) => {
    listRef.current = next;
    setList(next);
  }, []);

  const dismiss = useCallback(
    (key: string) => {
      const entry = listRef.current.find((item) => item.key === key);
      if (!entry) return;
      commit(listRef.current.filter((item) => item !== entry));
      entry.onClose?.();
    },
    [commit],
  );

  const show = useCallback(
    (input: ToastInput) => {
      const key = input.key ?? `toast-${++nextId.current}`;
      const entry: Entry = { ...input, key };
      const current = listRef.current;
      const at = current.findIndex((item) => item.key === key);
      if (at >= 0) {
        commit(current.map((item, index) => (index === at ? entry : item)));
        return key;
      }
      const next = [...current, entry];
      const dropped: Entry[] = [];
      while (next.length > MAX_TOASTS) dropped.push(...next.splice(evictionIndex(next.slice(0, -1)), 1));
      commit(next);
      for (const item of dropped) item.onClose?.();
      return key;
    },
    [commit],
  );

  const close = useCallback(
    (key: string) => commit(listRef.current.filter((item) => item.key !== key)),
    [commit],
  );

  const api = useMemo<ToastApi>(() => ({ show, close }), [show, close]);
  const toasts: Toast[] = list.map((entry) => ({ ...entry, onClose: () => dismiss(entry.key) }));

  return (
    <ToastContext.Provider value={api}>
      {children}
      <Toasts toasts={toasts} />
    </ToastContext.Provider>
  );
}

export function useToasts(): ToastApi {
  const api = useContext(ToastContext);
  if (!api) throw new Error("useToasts needs a ToastProvider above it in the tree.");
  return api;
}
