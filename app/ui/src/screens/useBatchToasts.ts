// The batch toasts of the home (home-layout spec 2.7, N4, N5 and G4). Each batch shows in one
// toast keyed by its id: info and on hold while it runs, then ok or danger. The core database
// holds the batches, so this hook keeps only which toasts this window shows.

import { createElement, useCallback, useEffect, useRef, useState } from "react";
import type { BatchDto } from "../api/types.ts";
import { CoreClientProvider, useCoreClient } from "../app/CoreClientContext.tsx";
import { POLL_MS } from "../app/useProfilesNav.ts";
import { useToasts, type ToastInput } from "../ui/ToastProvider.tsx";
import { BatchToast } from "./BatchToast.tsx";
import { batchToastTone, resultText, runningTitle } from "./batchToastText.ts";
import type { MoveUndo } from "./GroupMoveList.tsx";
import { isBatchLive, useActiveBatch } from "./useBatch.ts";

export const UNDO_MS = 10_000;

// An action that the toast offers at the end of its batch, such as Restore after Stop all
// (stop-all-restore D9). A click closes the toast first.
export interface EndAction {
  label: string;
  onClick(): void;
}

export interface BatchToasts {
  track(batch: BatchDto, undo?: MoveUndo): void;
  // A batch that the home knows only by id, such as the reply of Stop all.
  open(id: string, endAction?: EndAction): void;
  // Active batches with no shown toast, for the "1 batch running" chip.
  running: number;
  reopen(): void;
}

export interface BatchToastsArgs {
  reloadToken: unknown;
  // A batch that App started, such as a CSV import.
  openBatchId: string | null;
  // The toast of openBatchId shows. App clears the id, so a later mount of the home does not
  // show that batch again.
  onOpenBatchShown?(): void;
  onChanged(batch: BatchDto): void;
  groupName(id: string): string | undefined;
  // The end action of an ended batch that was opened with none, such as a batch adopted after a
  // reload of the window.
  endActionFor?(batch: BatchDto): EndAction | undefined;
}

interface Tracked {
  batch: BatchDto | null;
  undo?: MoveUndo;
  endAction?: EndAction;
  // The Undo or the end action shows, and the toast stays on hold, for UNDO_MS.
  undoOpen: boolean;
  // The end of the batch reached this hook once, so its Undo opens once.
  ended: boolean;
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function overlaps(plan: MoveUndo, ids: ReadonlySet<string>): boolean {
  return plan.some((entry) => entry.profileIds.some((id) => ids.has(id)));
}

export function useBatchToasts(args: BatchToastsArgs): BatchToasts {
  const client = useCoreClient();
  const toasts = useToasts();
  const argsRef = useRef(args);
  argsRef.current = args;
  const tracked = useRef(new Map<string, Tracked>());
  const [shown, setShown] = useState<readonly string[]>([]);
  const [active, setActive] = useState<BatchDto[]>([]);
  const [listNonce, setListNonce] = useState(0);
  const adopted = useActiveBatch(args.reloadToken, null);

  const syncShown = useCallback(() => setShown([...tracked.current.keys()]), []);

  const hide = useCallback(
    (id: string) => {
      tracked.current.delete(id);
      syncShown();
      setListNonce((nonce) => nonce + 1);
    },
    [syncShown],
  );

  // The functions below call each other through these refs, so each sees the latest of the others.
  const showRef = useRef<(id: string) => void>(() => undefined);
  const trackRef = useRef<(batch: BatchDto | null, id: string, undo?: MoveUndo, endAction?: EndAction) => void>(
    () => undefined,
  );

  const undoMove = useCallback(
    (id: string) => {
      const plan = tracked.current.get(id)?.undo ?? [];
      tracked.current.delete(id);
      toasts.close(id);
      syncShown();
      for (const entry of plan) {
        client.startBatch({ action: "move", profileIds: entry.profileIds, params: { groupId: entry.groupId } }).then(
          (batch) => trackRef.current(batch, batch.id),
          (error: unknown) => toasts.show({ tone: "danger", text: message(error) }),
        );
      }
    },
    [client, toasts, syncShown],
  );

  const closeUndo = useCallback((id: string) => {
    const entry = tracked.current.get(id);
    if (!entry?.undoOpen) return;
    entry.undoOpen = false;
    showRef.current(id);
  }, []);

  const changed = useCallback(
    (id: string, batch: BatchDto) => {
      const entry = tracked.current.get(id);
      argsRef.current.onChanged(batch);
      if (!entry) return;
      entry.batch = batch;
      const ending = !isBatchLive(batch.state) && !entry.ended;
      if (ending) {
        entry.ended = true;
        entry.endAction ??= argsRef.current.endActionFor?.(batch);
      }
      if (ending && ((entry.undo && batch.counts.done > 0) || entry.endAction)) {
        entry.undoOpen = true;
        // Not cleared on unmount: the toast outlives the home, and the timer drops its Undo.
        setTimeout(() => closeUndo(id), UNDO_MS);
      }
      showRef.current(id);
    },
    [closeUndo],
  );

  showRef.current = (id: string) => {
    const entry = tracked.current.get(id);
    if (!entry) return;
    const batch = entry.batch;
    const describe = (shownBatch: BatchDto) =>
      resultText(shownBatch, { groupName: argsRef.current.groupName, undo: entry.undo });
    const live = batch === null || isBatchLive(batch.state);
    const toast: ToastInput = {
      key: id,
      tone: batch === null ? "info" : batchToastTone(batch),
      text: batch === null ? "Loading batch" : live ? runningTitle(batch) : describe(batch),
      hold: live || entry.undoOpen,
      // App renders the toast stack outside its CoreClientProvider, so the body gets its own.
      content: createElement(CoreClientProvider, {
        client,
        children: createElement(BatchToast, {
          batchId: id,
          initial: batch,
          resultText: describe,
          onBatch: (next: BatchDto) => changed(id, next),
          onStarted: (next: BatchDto) => {
            hide(id);
            toasts.close(id);
            trackRef.current(next, next.id);
          },
        }),
      }),
      onClose: () => hide(id),
    };
    const endAction = entry.endAction;
    if (entry.undoOpen && entry.undo) toast.action = { label: "Undo", onClick: () => undoMove(id) };
    else if (entry.undoOpen && endAction) {
      toast.action = {
        label: endAction.label,
        onClick: () => {
          hide(id);
          toasts.close(id);
          endAction.onClick();
        },
      };
    }
    toasts.show(toast);
  };

  trackRef.current = (batch: BatchDto | null, id: string, undo?: MoveUndo, endAction?: EndAction) => {
    if (undo) {
      // A later move of the same profiles ends the Undo of an earlier one (G4).
      const moving = new Set(undo.flatMap((entry) => entry.profileIds));
      for (const [otherId, other] of tracked.current) {
        if (otherId === id || !other.undo || !overlaps(other.undo, moving)) continue;
        delete other.undo;
        closeUndo(otherId);
      }
    }
    const current = tracked.current.get(id);
    const entry: Tracked = {
      batch: batch ?? current?.batch ?? null,
      undoOpen: current?.undoOpen ?? false,
      ended: current?.ended ?? false,
    };
    const plan = undo ?? current?.undo;
    if (plan) entry.undo = plan;
    const end = endAction ?? current?.endAction;
    if (end) entry.endAction = end;
    tracked.current.set(id, entry);
    syncShown();
    showRef.current(id);
  };

  const track = useCallback((batch: BatchDto, undo?: MoveUndo) => trackRef.current(batch, batch.id, undo), []);
  const open = useCallback((id: string, endAction?: EndAction) => trackRef.current(null, id, undefined, endAction), []);

  // After a reload of the window (N5).
  useEffect(() => {
    if (adopted !== null && !tracked.current.has(adopted)) trackRef.current(null, adopted);
  }, [adopted]);

  // A batch that App starts (N5).
  useEffect(() => {
    if (args.openBatchId === null) return;
    if (!tracked.current.has(args.openBatchId)) trackRef.current(null, args.openBatchId);
    argsRef.current.onOpenBatchShown?.();
  }, [args.openBatchId]);

  useEffect(() => {
    let live = true;
    const list = () =>
      client.listBatches("active").then(
        (batches) => live && setActive(batches),
        // The profile poll of the home already reports an offline core; the chip waits for the next tick.
        () => live && setActive([]),
      );
    void list();
    const timer = setInterval(list, POLL_MS);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [client, args.reloadToken, listNonce]);

  const hidden = active.filter((batch) => !shown.includes(batch.id));
  const reopen = useCallback(() => {
    const first = hidden[0];
    if (first) trackRef.current(first, first.id);
  }, [hidden]);

  return { track, open, running: hidden.length, reopen };
}
