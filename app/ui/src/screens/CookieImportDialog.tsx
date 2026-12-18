// The cookie import dialog (cookie-import-export spec 2.12, D7, D11). Pick sends a dry run of
// the file, Preview shows the counts and warnings, and the apply sends the file again, so the
// core keeps no upload between the two calls. A stopped profile queues the cookies for its next
// start. No step shows a cookie value: the report holds none.

import { useState } from "react";
import type {
  CookieImportMode,
  CookieImportReport,
  CookieReportEntry,
  CookieState,
} from "../api/types.ts";
import { useCoreClient } from "../app/CoreClientContext.tsx";
import { useAsync } from "../app/useAsync.ts";
import { Button } from "../ui/Button.tsx";
import { Switch } from "../ui/controls.tsx";
import { Dialog } from "../ui/Dialog.tsx";
import { Icon } from "../ui/icons.tsx";
import { Banner, Chip, type Tone } from "../ui/layout.tsx";
import "./editor/editor.css";

export interface CookieImportDialogProps {
  profileId: string;
  profileName: string;
  // changed is true when the import wrote or queued cookies.
  onClose(changed: boolean): void;
}

type Step =
  | { kind: "pick" }
  | { kind: "preview"; report: CookieImportReport; confirmReplace: boolean }
  | { kind: "result"; report: CookieImportReport };

export function CookieImportDialog({ profileId, profileName, onClose }: CookieImportDialogProps) {
  const client = useCoreClient();
  const { state } = useAsync<CookieState>(() => client.getCookieState(profileId), [client, profileId]);
  const [file, setFile] = useState<File | null>(null);
  const [mode, setMode] = useState<CookieImportMode>("merge");
  const [step, setStep] = useState<Step>({ kind: "pick" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const title = `Import cookies into ${profileName}`;
  const cookieState = state.status === "ready" ? state.data : null;

  async function send(dryRun: boolean) {
    if (file === null) return;
    setError(null);
    setBusy(true);
    try {
      const report = await client.importCookies(profileId, file, { format: "auto", mode, dryRun });
      setStep(dryRun ? { kind: "preview", report, confirmReplace: false } : { kind: "result", report });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(false);
    }
  }

  const close = () => onClose(step.kind === "result");

  if (step.kind === "result") {
    return (
      <Dialog
        title={title}
        wide={step.report.state !== "pending"}
        onClose={close}
        footer={<Button variant="primary" onClick={close}>Done</Button>}
      >
        <ImportResult report={step.report} />
      </Dialog>
    );
  }

  if (step.kind === "preview") {
    const ready = step.report.summary.ready;
    const stopped = cookieState !== null && !cookieState.running;
    const action = `${stopped ? "Queue" : "Import"} ${ready} ${plural(ready, "cookie")}`;
    return (
      <Dialog
        title={title}
        onClose={close}
        footer={
          step.confirmReplace ? null : (
            <>
              <Button onClick={() => setStep({ kind: "pick" })}>Back</Button>
              <Button
                variant="primary"
                disabled={busy || ready === 0}
                onClick={() =>
                  mode === "replace" ? setStep({ ...step, confirmReplace: true }) : void send(false)
                }
              >
                {action}
              </Button>
            </>
          )
        }
      >
        <div className="ck-stack">
          <PreviewCounts report={step.report} />
          {step.report.summary.warnings.map((warning) => (
            <Banner key={`${warning.code}:${warning.message}`} tone="warn">
              {warning.message}
            </Banner>
          ))}
          {stopped ? (
            <Banner tone="ok">
              The profile is stopped. The cookies go in at its next start, before any page loads.
            </Banner>
          ) : null}
          {stopped && cookieState?.pending ? (
            <Banner tone="warn">
              A queued import of {cookieState.pending.ready} {plural(cookieState.pending.ready, "cookie")} waits for
              the next start. This import replaces it.
            </Banner>
          ) : null}
          {step.confirmReplace ? (
            <div className="ck-confirm" role="group" aria-label="Confirm replace">
              <span>Replace deletes every cookie of the profile first. Replace all cookies?</span>
              <div className="actions">
                <Button size="sm" onClick={() => setStep({ ...step, confirmReplace: false })}>
                  Cancel
                </Button>
                <Button size="sm" variant="danger" disabled={busy} onClick={() => void send(false)}>
                  Replace all cookies
                </Button>
              </div>
            </div>
          ) : null}
          {error ? <Banner tone="danger">{error}</Banner> : null}
        </div>
      </Dialog>
    );
  }

  return (
    <Dialog
      title={title}
      onClose={close}
      footer={
        <>
          <Button onClick={close}>Cancel</Button>
          <Button variant="primary" disabled={file === null || busy} onClick={() => void send(true)}>
            {busy ? "Checking" : "Check file"}
          </Button>
        </>
      }
    >
      <div className="ck-stack">
        <label className="field ck-file">
          <span className="field-label">Cookie file</span>
          <span className="ck-file-row">
            <input
              type="file"
              className="sr-only"
              accept=".json,.txt,application/json,text/plain"
              onChange={(event) => setFile(event.target.files?.[0] ?? null)}
            />
            <span className="btn btn-secondary" aria-hidden="true">
              <Icon name="download" />
              Choose file
            </span>
            <span>{file?.name ?? "No file chosen"}</span>
          </span>
          <span className="field-hint">JSON or Netscape cookies.txt, up to 4 MB.</span>
        </label>
        <div className="field" role="radiogroup" aria-label="Mode">
          <span className="field-label">Mode</span>
          <div className="ck-radios">
            <ModeRadio value="merge" mode={mode} onMode={setMode} label="Merge with the current cookies" />
            <ModeRadio
              value="replace"
              mode={mode}
              onMode={setMode}
              label="Replace all cookies"
              hint="Deletes every cookie of the profile first."
            />
          </div>
        </div>
        {error ? <Banner tone="danger">{error}</Banner> : null}
      </div>
    </Dialog>
  );
}

function ModeRadio(props: {
  value: CookieImportMode;
  mode: CookieImportMode;
  onMode(mode: CookieImportMode): void;
  label: string;
  hint?: string;
}) {
  return (
    <label className="ck-radio">
      <input
        type="radio"
        name="cookie-import-mode"
        checked={props.mode === props.value}
        onChange={() => props.onMode(props.value)}
      />
      <span>{props.label}</span>
      {props.hint ? <span className="ck-radio-hint">{props.hint}</span> : null}
    </label>
  );
}

function PreviewCounts({ report }: { report: CookieImportReport }) {
  const readyEntries = report.entries.filter((entry) => entry.status === "ready");
  const sites = new Set(readyEntries.map((entry) => entry.domain.replace(/^\./, ""))).size;
  return (
    <>
      <span className="ck-headline">
        {readyEntries.length} {plural(readyEntries.length, "cookie")} ready, from {sites} {plural(sites, "site")}
      </span>
      <div className="ck-chips">
        <Chip tone="ok">{readyEntries.length} ready</Chip>
        {skipReasons(report.entries).map(([reason, count]) => (
          <Chip key={reason}>{`${count} ${reasonLabel(reason)}`}</Chip>
        ))}
      </div>
      {readyEntries.length < report.entries.length ? (
        <span className="ck-meta">Skipped cookies stay out. The result lists each one with its reason.</span>
      ) : null}
    </>
  );
}

function ImportResult({ report }: { report: CookieImportReport }) {
  const [problemsOnly, setProblemsOnly] = useState(true);
  if (report.state === "pending") {
    const ready = report.summary.ready;
    return (
      <div className="ck-stack">
        <Banner tone="ok">
          {ready} {plural(ready, "cookie")} wait for the next start. The profile gets them before any page loads.
        </Banner>
        <span className="ck-meta">Cancel the queued import in the editor, group Cookies.</span>
      </div>
    );
  }
  const rows = problemsOnly ? report.entries.filter((entry) => entry.status !== "written") : report.entries;
  return (
    <div className="ck-stack">
      <Banner tone="ok">{resultSentence(report)}</Banner>
      <div className="ck-filter">
        <Switch label="Show problems only" checked={problemsOnly} onChange={setProblemsOnly} />
        <span>Show problems only</span>
      </div>
      <div className="table-wrap ck-table">
        <table className="table">
          <thead>
            <tr>
              <th>Status</th>
              <th>Name</th>
              <th>Domain</th>
              <th>Reason</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((entry) => (
              <tr key={entry.index}>
                <td>
                  <Chip tone={statusTones[entry.status]}>{entry.status}</Chip>
                </td>
                <td>{entry.name}</td>
                <td className="muted">{entry.domain}</td>
                <td className="muted">{entryReason(entry)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length === 0 ? <span className="ck-meta">No problems. Every cookie was written.</span> : null}
    </div>
  );
}

const statusTones: Record<CookieReportEntry["status"], Tone> = {
  ready: "ok",
  written: "ok",
  refused: "danger",
  evicted: "warn",
  skipped: "neutral",
};

// "210 written, 3 refused, 1 evicted, 8 left out." Zero counts other than written stay out.
export function resultSentence(report: CookieImportReport): string {
  const { summary } = report;
  const parts = [`${summary.written} written`];
  const others: [number, string][] = [
    [summary.refused, "refused"],
    [summary.evicted, "evicted"],
    [summary.skipped, "left out"],
  ];
  for (const [count, label] of others) {
    if (count > 0) parts.push(`${count} ${label}`);
  }
  return `${parts.join(", ")}.`;
}

function skipReasons(entries: readonly CookieReportEntry[]): [string, number][] {
  const counts = new Map<string, number>();
  for (const entry of entries) {
    if (entry.status !== "skipped") continue;
    const reason = entry.reason ?? "skipped";
    counts.set(reason, (counts.get(reason) ?? 0) + 1);
  }
  return [...counts.entries()];
}

function entryReason(entry: CookieReportEntry): string {
  if (entry.reason !== undefined) return reasonLabel(entry.reason);
  return entry.status === "evicted" ? "dropped by the cookie store" : "";
}

// Our skip reasons read as words; an engine EXCLUDE_* name passes through as it is.
function reasonLabel(reason: string): string {
  return /^[a-z_]+$/.test(reason) ? reason.replace(/_/g, " ") : reason;
}

export function plural(count: number, word: string): string {
  return count === 1 ? word : `${word}s`;
}
