// The switch keys while the bar page has the focus (one-window spec 2.9): Ctrl+Alt+1 to 9 pick
// tab 1 to 9, Ctrl+Alt+PageDown and Ctrl+Alt+PageUp step to the next and the previous tab. The
// digit comes from event.code, because Alt changes event.key on some keyboard layouts.

import { useEffect } from "react";
import type { ProfileBarStep } from "@antidetect/contracts";

export type BarKey = { action: "index"; index: number } | { action: ProfileBarStep };

export function barKeyOf(event: KeyboardEvent): BarKey | null {
  if (!event.ctrlKey || !event.altKey || event.shiftKey || event.metaKey) return null;
  if (event.code === "PageDown" || event.key === "PageDown") return { action: "next" };
  if (event.code === "PageUp" || event.key === "PageUp") return { action: "previous" };
  const digit = /^(?:Digit|Numpad)([1-9])$/.exec(event.code);
  return digit ? { action: "index", index: Number(digit[1]) } : null;
}

export function useBarKeys(onKey: (key: BarKey) => void) {
  useEffect(() => {
    const listener = (event: KeyboardEvent) => {
      const key = barKeyOf(event);
      if (key === null) return;
      event.preventDefault();
      onKey(key);
    };
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, [onKey]);
}
