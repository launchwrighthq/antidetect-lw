// A small hook that runs an async read and tracks its state. Screens use it to
// load from the core daemon and render a loading, error or ready view. The hook
// drops a result from a superseded run, so a fast re-query never shows stale
// data. A reload counter re-runs the read after a write.

import { useCallback, useEffect, useState } from "react";

export type AsyncState<T> =
  | { status: "loading" }
  | { status: "error"; error: Error }
  | { status: "ready"; data: T };

export interface AsyncResult<T> {
  state: AsyncState<T>;
  reload(): void;
}

export function useAsync<T>(run: () => Promise<T>, deps: readonly unknown[]): AsyncResult<T> {
  const [state, setState] = useState<AsyncState<T>>({ status: "loading" });
  const [nonce, setNonce] = useState(0);
  const reload = useCallback(() => setNonce((value) => value + 1), []);

  // run changes on every render, so the effect keys on the caller deps and the
  // reload nonce, not on run itself.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const runner = useCallback(run, deps);

  useEffect(() => {
    let active = true;
    setState({ status: "loading" });
    runner()
      .then((data) => {
        if (active) setState({ status: "ready", data });
      })
      .catch((error: unknown) => {
        if (active) setState({ status: "error", error: toError(error) });
      });
    return () => {
      active = false;
    };
  }, [runner, nonce]);

  return { state, reload };
}

export function toError(value: unknown): Error {
  return value instanceof Error ? value : new Error(String(value));
}
