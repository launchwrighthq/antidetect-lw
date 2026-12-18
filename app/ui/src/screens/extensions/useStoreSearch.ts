// The store search of the Extensions screen (marketplace spec 2.2). The call starts 400 ms after
// the last key. The answer of an older query is dropped, so the grid never shows results of a
// text that the field no longer holds.

import { useCallback, useEffect, useState } from "react";
import type { StoreListing } from "../../api/types.ts";
import { useCoreClient } from "../../app/CoreClientContext.tsx";
import { toError } from "../../app/useAsync.ts";

export const SEARCH_DELAY_MS = 400;
export const SEARCH_MIN_LENGTH = 2;

export type StoreSearch =
  | { status: "idle" }
  | { status: "loading"; query: string }
  | { status: "ready"; query: string; items: StoreListing[] }
  | { status: "error"; query: string; message: string };

// query is null when the field holds no search text.
export function useStoreSearch(query: string | null): { search: StoreSearch; retry(): void } {
  const client = useCoreClient();
  const [answer, setAnswer] = useState<StoreSearch>({ status: "idle" });
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt((value) => value + 1), []);

  useEffect(() => {
    if (query === null) return;
    let active = true;
    setAnswer({ status: "loading", query });
    const timer = setTimeout(() => {
      client.searchStore(query).then(
        (items) => active && setAnswer({ status: "ready", query, items }),
        (caught: unknown) => active && setAnswer({ status: "error", query, message: toError(caught).message }),
      );
    }, SEARCH_DELAY_MS);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [client, query, attempt]);

  if (query === null) return { search: { status: "idle" }, retry };
  // The render after a key still holds the answer of the text before it.
  const current = answer.status !== "idle" && answer.query === query;
  return { search: current ? answer : { status: "loading", query }, retry };
}
