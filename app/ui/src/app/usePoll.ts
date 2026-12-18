// Reads at once, then again `ms` after each answer, so two reads never overlap. A null read stops
// the poll. onData and onError must keep their identity across renders, as a state setter does.

import { useEffect } from "react";

export function usePoll<T>(
  read: (() => Promise<T>) | null,
  ms: number,
  onData: (data: T) => void,
  onError: (text: string | null) => void,
) {
  useEffect(() => {
    if (read === null) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      try {
        const data = await read();
        if (!live) return;
        onData(data);
        onError(null);
      } catch (caught) {
        if (!live) return;
        onError(caught instanceof Error ? caught.message : String(caught));
      }
      if (live) timer = setTimeout(tick, ms);
    };
    void tick();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [read, ms, onData, onError]);
}
