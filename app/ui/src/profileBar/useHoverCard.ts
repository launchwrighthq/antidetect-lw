// The hover card of a tab: it shows after 400 ms over the tab and hides when the pointer leaves
// (one-window-in-engine 2.4, 2.8). The bar opens and closes the card bubble through `show` and
// `hide`, in the order of the events, so a hide never lands after the next pop opens. `show`
// answers false when it opened no card, and then the end of the hover closes nothing.

import { useCallback, useEffect, useRef } from "react";

export const HOVER_CARD_DELAY_MS = 400;

export function useHoverCard(show: (id: string, element: HTMLElement) => boolean, hide: () => void) {
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const shown = useRef(false);
  const calls = useRef({ show, hide });
  calls.current = { show, hide };

  const end = useCallback(() => {
    clearTimeout(timer.current);
    if (!shown.current) return;
    shown.current = false;
    calls.current.hide();
  }, []);

  const start = useCallback((id: string, element: HTMLElement) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      shown.current = calls.current.show(id, element);
    }, HOVER_CARD_DELAY_MS);
  }, []);

  useEffect(() => () => clearTimeout(timer.current), []);
  return { start, end };
}
