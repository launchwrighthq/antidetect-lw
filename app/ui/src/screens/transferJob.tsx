// A transfer job in a dialog (profile-backup-transfer spec 2.13): the polling hook, the progress
// block and the error codes in words. The Export and Backups dialogs share them.

import { useEffect, useRef, useState } from "react";
import type { TransferJob } from "../api/types.ts";
import { useCoreClient } from "../app/CoreClientContext.tsx";
import { ProgressBar, formatBytes } from "../ui/ProgressBar.tsx";

const JOB_POLL_MS = 500;

// The progress block of a running job: the label, the byte count and the bar, then a note.
export function JobProgress({ label, job, children }: { label: string; job: TransferJob; children?: string }) {
  return (
    <div className="job-progress">
      <div className="job-progress-head">
        <span className="job-progress-label">{label}</span>
        <span className="job-progress-bytes">
          {formatBytes(job.bytesDone)} of {formatBytes(job.bytesTotal)}
        </span>
      </div>
      <ProgressBar value={job.bytesDone} max={job.bytesTotal} label={label} />
      {children ? <p className="job-progress-note">{children}</p> : null}
    </div>
  );
}

interface JobHandlers {
  onEnd(job: TransferJob): void;
  onError(error: Error): void;
}

// Polls GET /api/transfer-jobs/:id while the job runs and returns its latest state. onEnd gets
// the job once it leaves the running state.
export function useTransferJob(job: TransferJob | null, handlers: JobHandlers): TransferJob | null {
  const client = useCoreClient();
  const [current, setCurrent] = useState<TransferJob | null>(job);
  const latest = useRef(handlers);
  latest.current = handlers;
  const jobId = job?.id ?? null;

  useEffect(() => {
    setCurrent(job);
    if (jobId === null) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const poll = () => {
      client
        .getTransferJob(jobId)
        .then((next) => {
          if (!active) return;
          if (next.state === "running") {
            setCurrent(next);
            timer = setTimeout(poll, JOB_POLL_MS);
          } else {
            latest.current.onEnd(next);
          }
        })
        .catch((error: unknown) => {
          if (active) latest.current.onError(error instanceof Error ? error : new Error(String(error)));
        });
    };
    timer = setTimeout(poll, JOB_POLL_MS);
    return () => {
      active = false;
      clearTimeout(timer);
    };
    // The job object changes on every poll; the id names the job.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, jobId]);

  return current;
}

// The error codes of a failed job (spec 2.13, 2.15), in words.
export function jobError(job: TransferJob): string {
  switch (job.error) {
    case "disk_full":
      return "The disk is full. Free some space, or pick another folder in Settings.";
    case "interrupted":
      return "The core service stopped during the job. Start it again.";
    case null:
      return job.state === "skipped" ? "The job did not run." : "The job failed.";
    default:
      return job.error;
  }
}
