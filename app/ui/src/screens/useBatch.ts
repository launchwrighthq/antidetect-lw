// The batch progress hooks (bulk-actions spec 2.2, 2.6). useBatch polls one batch
// while it runs or cancels. useActiveBatch finds an active batch after a reload,
// so the panel reattaches. The batch state lives in the core database, so the
// hooks keep only a view of it.

import { useCallback, useEffect, useState } from "react";
import type { BatchDto, BatchState } from "../api/types.ts";
import { CoreApiError } from "../api/client.ts";
import { useCoreClient } from "../app/CoreClientContext.tsx";

export const BATCH_POLL_MS = 1000;

export function isBatchLive(state: BatchState): boolean {
  return state === "running" || state === "cancelling";
}

export interface BatchView {
  batch: BatchDto | null;
  error: string | null;
  // Shows a DTO the caller got from a write, such as the cancel reply.
  replace(batch: BatchDto): void;
}

// A null id polls nothing.
export function useBatch(batchId: string | null): BatchView {
  const client = useCoreClient();
  const [batch, setBatch] = useState<BatchDto | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setBatch(null);
    setError(null);
    if (batchId === null) return;
    const id = batchId;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async (): Promise<void> => {
      try {
        const next = await client.getBatch(id);
        if (!active) return;
        setBatch(next);
        setError(null);
        if (isBatchLive(next.state)) timer = setTimeout(poll, BATCH_POLL_MS);
      } catch (caught) {
        if (!active) return;
        setError(caught instanceof Error ? caught.message : String(caught));
        // A gone batch stays gone. Any other failure, such as a core restart, retries.
        const gone = caught instanceof CoreApiError && caught.status === 404;
        if (!gone) timer = setTimeout(poll, BATCH_POLL_MS);
      }
    };
    void poll();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [client, batchId]);

  const replace = useCallback((next: BatchDto) => setBatch(next), []);
  return { batch, error, replace };
}

// The batch id the home shows. A listing adopts the newest active batch when no
// panel is open. A change of openBatchId, null on close, wins until the next listing.
export function useActiveBatch(reloadToken: unknown, openBatchId: string | null): string | null {
  const client = useCoreClient();
  const [shown, setShown] = useState<string | null>(openBatchId);

  useEffect(() => {
    setShown(openBatchId);
  }, [openBatchId]);

  useEffect(() => {
    let active = true;
    client
      .listBatches("active")
      .then((batches) => {
        if (active) setShown((current) => current ?? batches[0]?.id ?? null);
      })
      .catch(() => {
        // A failed listing reattaches nothing. The profile poll of the home already
        // reports an offline core, and the next token lists again.
      });
    return () => {
      active = false;
    };
  }, [client, reloadToken]);

  return shown;
}
