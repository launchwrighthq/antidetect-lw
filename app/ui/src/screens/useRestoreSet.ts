// The restore set of the home head (stop-all-restore spec 2.5). It reads GET /api/restore-set on
// the timer of the profile list. The core database holds the set, so this is a view of it.

import { useCallback, useEffect, useRef, useState } from "react";
import type { RestoreSet } from "@antidetect/contracts";
import { useCoreClient } from "../app/CoreClientContext.tsx";
import { POLL_MS } from "../app/useProfilesNav.ts";

export interface RestoreSetView {
  set: RestoreSet | null;
  // Reads the set again now, such as after Stop all or Discard.
  reload(): void;
}

// fetch rejects with a TypeError when the core does not answer. The set shown then stays, and the
// profile poll of the home shows the offline toast. Any other error goes to onError once, until a
// read succeeds again.
export function useRestoreSet(reloadToken: unknown, onError: (text: string) => void): RestoreSetView {
  const client = useCoreClient();
  const [set, setSet] = useState<RestoreSet | null>(null);
  const [nonce, setNonce] = useState(0);
  const errorRef = useRef(onError);
  errorRef.current = onError;
  const reported = useRef(false);

  useEffect(() => {
    let active = true;
    const read = () =>
      client.restoreSet().then(
        (next) => {
          if (!active) return;
          reported.current = false;
          setSet(next);
        },
        (error: unknown) => {
          if (!active || error instanceof TypeError || reported.current) return;
          reported.current = true;
          errorRef.current(error instanceof Error ? error.message : String(error));
        },
      );
    void read();
    const timer = setInterval(read, POLL_MS);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [client, reloadToken, nonce]);

  const reload = useCallback(() => setNonce((value) => value + 1), []);
  return { set, reload };
}
