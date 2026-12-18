// Stop all, Restore and Discard of the home head, and the core-stop toast (stop-all-restore spec
// D1, D9 and D11). Each acts on every profile through its core route, whatever the home shows.

import { useCallback, useEffect, useRef, useState } from "react";
import type { RestoreSet } from "@antidetect/contracts";
import type { BatchDto } from "../api/types.ts";
import { useCoreClient } from "../app/CoreClientContext.tsx";
import { useToasts } from "../ui/ToastProvider.tsx";
import { plural } from "./batchToastText.ts";
import { isBatchLive, useBatch, type BatchView } from "./useBatch.ts";
import type { BatchToasts, EndAction } from "./useBatchToasts.ts";
import { useRestoreSet } from "./useRestoreSet.ts";

// The savedAt of the last core-stop set that this window showed in a toast.
export const CORE_STOP_SHOWN_KEY = "antidetect.home.coreStopShown";

export interface RunningControls {
  restoreSet: RestoreSet | null;
  stopBusy: boolean;
  restoreBusy: boolean;
  stopAll(): void;
  restore(): void;
  discard(): void;
  // Restore for an ended Stop all batch that this window did not start, such as after a reload
  // (D9). The core marks that batch with stopAll in its params.
  endActionFor(batch: BatchDto): EndAction | undefined;
}

export interface RunningControlsArgs {
  reloadToken: unknown;
  openBatch: BatchToasts["open"];
  onError(text: string): void;
}

// Storage can be absent or throw, as for the home view (homeView.ts). The toast then shows once
// per mount, and the console names the failure.
function loadShown(): string | null {
  try {
    return window.localStorage.getItem(CORE_STOP_SHOWN_KEY);
  } catch (error) {
    console.warn(`Could not read ${CORE_STOP_SHOWN_KEY} from localStorage: ${errorText(error)}`);
    return null;
  }
}

function saveShown(savedAt: string): void {
  try {
    window.localStorage.setItem(CORE_STOP_SHOWN_KEY, savedAt);
  } catch (error) {
    console.warn(`Could not write ${CORE_STOP_SHOWN_KEY} to localStorage: ${errorText(error)}`);
  }
}

// True from the start reply until the batch ends or reads as gone.
function batchRuns(id: string | null, view: BatchView): boolean {
  if (id === null) return false;
  return view.batch ? isBatchLive(view.batch.state) : view.error === null;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function useRunningControls({ reloadToken, openBatch, onError }: RunningControlsArgs): RunningControls {
  const client = useCoreClient();
  const toasts = useToasts();
  const { set, reload } = useRestoreSet(reloadToken, onError);
  const [pending, setPending] = useState<"stop" | "restore" | null>(null);
  const [stopId, setStopId] = useState<string | null>(null);
  const [restoreId, setRestoreId] = useState<string | null>(null);
  const stopView = useBatch(stopId);
  const restoreView = useBatch(restoreId);
  const errorRef = useRef(onError);
  errorRef.current = onError;

  const restore = useCallback(() => {
    setPending("restore");
    client
      .launchRestoreSet()
      .then(
        (ack) => {
          setRestoreId(ack.batchId);
          openBatch(ack.batchId);
        },
        (error: unknown) => errorRef.current(errorText(error)),
      )
      .finally(() => {
        setPending(null);
        reload();
      });
  }, [client, openBatch, reload]);

  const stopAll = useCallback(() => {
    setPending("stop");
    client
      .stopAll()
      .then(
        (ack) => {
          setStopId(ack.batchId);
          openBatch(ack.batchId, ack.saved > 0 ? { label: "Restore", onClick: restore } : undefined);
        },
        (error: unknown) => errorRef.current(errorText(error)),
      )
      .finally(() => {
        setPending(null);
        reload();
      });
  }, [client, openBatch, restore, reload]);

  const discard = useCallback(() => {
    client.discardRestoreSet().then(
      () => {
        toasts.show({ key: "restore-discarded", tone: "ok", text: "Discarded the restore set" });
        reload();
      },
      (error: unknown) => errorRef.current(errorText(error)),
    );
  }, [client, toasts, reload]);

  // One toast per core-stop set in each window, also after a reload (D9). It closes when the set
  // is restored, discarded or replaced.
  const toastKey = useRef<string | null>(null);
  useEffect(() => {
    const key = set?.cause === "core_stop" ? `core-stop:${set.savedAt}` : null;
    if (toastKey.current !== null && toastKey.current !== key) {
      toasts.close(toastKey.current);
      toastKey.current = null;
    }
    if (set === null || key === null || toastKey.current === key || loadShown() === set.savedAt) return;
    toastKey.current = key;
    saveShown(set.savedAt);
    toasts.show({
      key,
      tone: "info",
      hold: true,
      text: `${plural(set.profiles.length, "profile", "profiles")} ran before the app stopped.`,
      action: {
        label: "Restore",
        onClick: () => {
          toasts.close(key);
          restore();
        },
      },
    });
  }, [set, toasts, restore]);

  const endActionFor = useCallback(
    (batch: BatchDto): EndAction | undefined =>
      batch.action === "stop" && batch.params.stopAll === true && set !== null
        ? { label: "Restore", onClick: restore }
        : undefined,
    [set, restore],
  );

  return {
    restoreSet: set,
    stopBusy: pending === "stop" || batchRuns(stopId, stopView),
    restoreBusy: pending === "restore" || batchRuns(restoreId, restoreView),
    stopAll,
    restore,
    discard,
    endActionFor,
  };
}
