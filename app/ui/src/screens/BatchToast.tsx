// The body of a batch toast (home-layout spec 2.7, N5 and N7). It polls its batch, shows the head,
// the bar and one line per item, and offers Cancel while the batch runs. After the end it lists the
// failed items and offers Retry failed and Stop launched, which start a new batch through onStarted.
// The toast frame of ToastProvider draws the close button and any Undo.

import { useEffect, useRef, useState } from "react";
import { RETRYABLE_ACTIONS } from "@antidetect/contracts";
import type { BatchAction, BatchDto, BatchItemDto, BatchItemState } from "../api/types.ts";
import { useCoreClient } from "../app/CoreClientContext.tsx";
import { Button } from "../ui/Button.tsx";
import { Icon } from "../ui/icons.tsx";
import { Spinner } from "../ui/Spinner.tsx";
import { batchToastTone, runningTitle } from "./batchToastText.ts";
import { isBatchLive, useBatch } from "./useBatch.ts";
import "./batch.css";

export interface BatchToastProps {
  batchId: string;
  // The batch the caller already holds, shown until the first poll answers.
  initial: BatchDto | null;
  resultText(batch: BatchDto): string;
  // Each time an item ends or the batch changes state.
  onBatch(batch: BatchDto): void;
  onStarted(batch: BatchDto): void;
}

const ENDED_SHOWN: readonly BatchItemState[] = ["failed", "skipped", "interrupted"];
const BAR_STATES = ["done", "failed", "skipped", "cancelled", "interrupted"] as const;

// Codes that end a batch early for the host (bulk-actions spec D5, D6).
const HOST_STOP_CODES = new Set(["low_memory", "display_unavailable"]);

const NO_RETRY_NOTE: Partial<Record<BatchAction, string>> = {
  createFromCsv: "Fix these rows in the file, then import them again.",
  createMany: "Create the missing profiles again with Create several.",
  assignProxy: "Fix the proxy list, then assign proxies again.",
};

// A restore batch launches profiles, so it reads and acts as a launch batch (stop-all-restore 2.4).
function launches(action: BatchAction): boolean {
  return action === "launch" || action === "restore";
}

function endedCount(batch: BatchDto): number {
  return batch.total - batch.counts.queued - batch.counts.running;
}

function cancellingLine(batch: BatchDto): string {
  const running = batch.counts.running;
  if (launches(batch.action)) return `Cancelling, ${running === 1 ? "1 launch finishes" : `${running} launches finish`}`;
  return `Cancelling, ${running === 1 ? "1 item finishes" : `${running} items finish`}`;
}

function hostStop(batch: BatchDto): string | null {
  const item = batch.items.find((entry) => entry.state === "failed" && entry.code && HOST_STOP_CODES.has(entry.code));
  if (!item) return null;
  const prefix = `${launches(batch.action) ? "Launch" : "Batch"} stopped: `;
  const reason = item.message ?? item.code ?? "";
  // The core writes the low-memory message with the prefix already.
  return reason.startsWith(prefix) ? reason : `${prefix}${reason}`;
}

function itemError(item: BatchItemDto): string | null {
  if (item.state !== "failed") return null;
  if (item.code && item.message) return `${item.code}: ${item.message}`;
  return item.message ?? item.code;
}

function profileIdsIn(batch: BatchDto, states: readonly BatchItemState[]): string[] {
  return batch.items.flatMap((item) => (item.profileId !== null && states.includes(item.state) ? [item.profileId] : []));
}

function shownItems(batch: BatchDto): BatchItemDto[] {
  if (isBatchLive(batch.state)) return batch.items;
  return batch.items.filter((item) => ENDED_SHOWN.includes(item.state));
}

function notes(batch: BatchDto): string[] {
  const lines: string[] = [];
  if (batch.state === "cancelling") lines.push(cancellingLine(batch));
  const stop = hostStop(batch);
  if (stop) lines.push(stop);
  if (batch.state === "interrupted") lines.push("The core stopped while this batch ran.");
  const failedEnd = !isBatchLive(batch.state) && batch.counts.failed + batch.counts.interrupted > 0;
  const noRetry = failedEnd ? NO_RETRY_NOTE[batch.action] : undefined;
  if (noRetry) lines.push(noRetry);
  return lines;
}

export function BatchToast({ batchId, initial, resultText, onBatch, onStarted }: BatchToastProps) {
  const client = useCoreClient();
  const view = useBatch(batchId);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const batch = view.batch ?? initial;

  const report = useRef(onBatch);
  report.current = onBatch;
  const polled = view.batch;
  const progressKey = polled ? `${polled.state}:${endedCount(polled)}` : null;
  useEffect(() => {
    if (polled !== null) report.current(polled);
    // The key holds every batch change that the home acts on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [progressKey]);

  async function run(write: () => Promise<BatchDto>, onDone: (result: BatchDto) => void) {
    setActionError(null);
    setBusy(true);
    try {
      onDone(await write());
    } catch (caught) {
      setActionError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(false);
    }
  }

  if (batch === null) {
    return (
      <div className="batch-toast">
        <div className="batch-toast-head">
          <Spinner />
          <span className="batch-toast-title">Loading batch</span>
        </div>
        {view.error ? <p className="batch-toast-note" data-tone="danger">{view.error}</p> : null}
      </div>
    );
  }

  const live = isBatchLive(batch.state);
  // Interrupted items too: after a core restart, Retry failed is the way on (bulk-actions 3.5).
  const retryIds = profileIdsIn(batch, ["failed", "skipped", "interrupted"]);
  const launchedIds = profileIdsIn(batch, ["done"]);
  const items = shownItems(batch);

  return (
    <div className="batch-toast">
      <div className="batch-toast-head">
        <HeadMark batch={batch} />
        <span className="batch-toast-title">{live ? runningTitle(batch) : resultText(batch)}</span>
        {live ? <span className="batch-toast-count">{`${endedCount(batch)} of ${batch.total}`}</span> : null}
      </div>
      {live ? <BatchBar batch={batch} /> : null}
      {notes(batch).map((line) => (
        <p key={line} className="batch-toast-note">
          {line}
        </p>
      ))}
      {view.error ? <p className="batch-toast-note" data-tone="warn">{view.error}</p> : null}
      {actionError ? <p className="batch-toast-note" data-tone="danger">{actionError}</p> : null}
      {items.length > 0 ? (
        <ol className="batch-toast-items" aria-label="Batch items">
          {items.map((item) => (
            <ItemLine key={item.seq} item={item} />
          ))}
        </ol>
      ) : null}
      <div className="batch-toast-actions">
        {live ? (
          <Button
            size="sm"
            variant="secondary"
            disabled={busy || batch.state === "cancelling"}
            onClick={() => run(() => client.cancelBatch(batch.id), view.replace)}
          >
            Cancel
          </Button>
        ) : null}
        {!live && RETRYABLE_ACTIONS.includes(batch.action) && retryIds.length > 0 ? (
          <Button
            size="sm"
            variant="primary"
            disabled={busy}
            onClick={() =>
              run(() => client.startBatch({ action: batch.action, profileIds: retryIds, params: batch.params }), onStarted)
            }
          >
            Retry failed
          </Button>
        ) : null}
        {!live && launches(batch.action) && launchedIds.length > 0 ? (
          <Button
            size="sm"
            variant="secondary"
            disabled={busy}
            onClick={() => run(() => client.startBatch({ action: "stop", profileIds: launchedIds }), onStarted)}
          >
            Stop launched
          </Button>
        ) : null}
      </div>
    </div>
  );
}

function HeadMark({ batch }: { batch: BatchDto }) {
  if (isBatchLive(batch.state)) return <Spinner />;
  const tone = batchToastTone(batch);
  return (
    <span className="batch-toast-mark" data-tone={tone}>
      <Icon name={tone === "ok" ? "check" : "warn"} size={16} />
    </span>
  );
}

function BatchBar({ batch }: { batch: BatchDto }) {
  const share = (count: number) => `${batch.total === 0 ? 0 : (count / batch.total) * 100}%`;
  return (
    <div
      className="batch-toast-bar"
      role="progressbar"
      aria-label="Batch progress"
      aria-valuemin={0}
      aria-valuemax={batch.total}
      aria-valuenow={endedCount(batch)}
    >
      {BAR_STATES.map((state) =>
        batch.counts[state] > 0 ? <span key={state} data-state={state} style={{ width: share(batch.counts[state]) }} /> : null,
      )}
    </div>
  );
}

function ItemMark({ state }: { state: BatchItemState }) {
  if (state === "running") return <Spinner size={12} />;
  if (state === "done") return <Icon name="check" size={14} />;
  if (state === "failed") return <Icon name="close" size={14} />;
  return <span className="batch-toast-dot" />;
}

function ItemLine({ item }: { item: BatchItemDto }) {
  const message = itemError(item);
  return (
    <li className="batch-toast-item" data-state={item.state}>
      <div className="batch-toast-line">
        <span className="batch-toast-item-mark">
          <ItemMark state={item.state} />
        </span>
        <span className="batch-toast-name" title={item.label}>
          {item.row !== null ? <span className="batch-toast-row">Row {item.row}</span> : null}
          {item.label}
        </span>
        <span className="batch-toast-state">{item.state}</span>
      </div>
      {message ? <p className="batch-toast-error">{message}</p> : null}
    </li>
  );
}
