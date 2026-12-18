// The "Profiles from CSV" dialog (bulk-actions spec 2.9, D8, D16, D21). Step one picks a file
// and shows the columns. Step two shows the core preview of every row with its errors and
// warnings. Create starts a createFromCsv batch. The core parses the text, so the dialog only
// refuses a file over the size limit.

import { useState } from "react";
import { CSV_COLUMNS, CSV_MAX_BYTES } from "@antidetect/contracts";
import type { BatchDto, CsvPreview, CsvPreviewDevice, CsvPreviewRow } from "../api/types.ts";
import { useCoreClient } from "../app/CoreClientContext.tsx";
import { Button } from "../ui/Button.tsx";
import { Switch } from "../ui/controls.tsx";
import { Banner, Chip } from "../ui/layout.tsx";
import "./bulkDialogs.css";

export interface CsvImportDialogProps {
  onStarted(batch: BatchDto): void;
  onCancel(): void;
}

interface Picked {
  name: string;
  csv: string;
}

const HEADER = CSV_COLUMNS.join(",");
const MAX_MB = CSV_MAX_BYTES / (1024 * 1024);

export function CsvImportDialog({ onStarted, onCancel }: CsvImportDialogProps) {
  const client = useCoreClient();
  const [picked, setPicked] = useState<Picked | null>(null);
  const [preview, setPreview] = useState<CsvPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(step: () => Promise<void>) {
    setError(null);
    setBusy(true);
    try {
      await step();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(false);
    }
  }

  async function pick(file: File | null) {
    setPicked(null);
    setError(null);
    if (file === null) return;
    if (file.size > CSV_MAX_BYTES) {
      setError(`${file.name} is ${(file.size / (1024 * 1024)).toFixed(1)} MB. The limit is ${MAX_MB} MB.`);
      return;
    }
    await run(async () => setPicked({ name: file.name, csv: await file.text() }));
  }

  if (preview && picked) {
    return (
      <PreviewStep
        fileName={picked.name}
        preview={preview}
        busy={busy}
        error={error}
        onBack={() => setPreview(null)}
        onCreate={(skipInvalid) =>
          void run(async () => onStarted(await client.startBatch({ action: "createFromCsv", params: { csv: picked.csv, skipInvalid } })))
        }
      />
    );
  }

  return (
    <div className="bulk-dialog">
      <ColumnsHelp />
      <label className="csv-drop">
        <span>Choose a .csv file</span>
        <span className="field-hint">UTF-8, comma or semicolon, 1000 rows and {MAX_MB} MB at most</span>
        <input type="file" accept=".csv,text/csv" aria-label="CSV file" onChange={(event) => void pick(event.target.files?.[0] ?? null)} />
      </label>
      {picked ? <p className="muted">{picked.name}</p> : null}
      {error ? <Banner tone="danger">{error}</Banner> : null}
      <div className="bulk-actions">
        <Button onClick={onCancel}>Cancel</Button>
        <Button
          variant="primary"
          disabled={picked === null || busy}
          onClick={() => void run(async () => setPreview(await client.previewCsv(picked!.csv)))}
        >
          Preview
        </Button>
      </div>
    </div>
  );
}

function ColumnsHelp() {
  const [copied, setCopied] = useState<string | null>(null);

  async function copy() {
    try {
      await navigator.clipboard.writeText(HEADER);
      setCopied("Header copied.");
    } catch (caught) {
      setCopied(`Could not copy: ${caught instanceof Error ? caught.message : String(caught)}`);
    }
  }

  return (
    <div className="csv-help">
      <p>One profile per row. The first line names the columns.</p>
      <div className="bulk-row">
        <code className="mono csv-header">{HEADER}</code>
        <Button size="sm" onClick={() => void copy()}>
          Copy header
        </Button>
        {copied ? <span className="field-hint" role="status">{copied}</span> : null}
      </div>
      <p className="field-hint">
        name is required. device takes a device id or a filter such as os=Windows chrome=141. start_pages and tags take
        values separated by |. cookies_file takes the absolute path of a JSON or Netscape cookies file.
      </p>
    </div>
  );
}

interface PreviewStepProps {
  fileName: string;
  preview: CsvPreview;
  busy: boolean;
  error: string | null;
  onBack(): void;
  onCreate(skipInvalid: boolean): void;
}

function PreviewStep({ fileName, preview, busy, error, onBack, onCreate }: PreviewStepProps) {
  const [skipInvalid, setSkipInvalid] = useState(false);
  const invalid = preview.rows.filter((row) => row.errors.length > 0).length;
  const warnings = preview.rows.reduce((sum, row) => sum + row.warnings.length, 0);
  const valid = preview.rows.length - invalid;
  const blocked = busy || valid === 0 || (invalid > 0 && !skipInvalid);
  return (
    <div className="bulk-dialog">
      <div className="bulk-row">
        <strong>
          {fileName}, {preview.rows.length} rows
        </strong>
        <Chip tone="ok">{valid} valid</Chip>
        {invalid > 0 ? <Chip tone="danger">{invalid} with errors</Chip> : null}
        {warnings > 0 ? <Chip tone="warn">{warnings} warnings</Chip> : null}
      </div>
      <div className="table-wrap csv-preview">
        <table className="table">
          <thead>
            <tr>
              <th>Row</th>
              <th>Name</th>
              <th>Group</th>
              <th>Device</th>
              <th>Proxy</th>
              <th>Locale</th>
              <th>Check</th>
            </tr>
          </thead>
          <tbody>
            {preview.rows.map((row) => (
              <PreviewRow key={row.row} row={row} />
            ))}
          </tbody>
        </table>
      </div>
      {error ? <Banner tone="danger">{error}</Banner> : null}
      <div className="bulk-actions">
        <Button onClick={onBack}>Back</Button>
        {invalid > 0 ? (
          <span className="bulk-switch-row">
            <Switch label="Skip invalid rows" checked={skipInvalid} onChange={setSkipInvalid} />
            <span>Skip the {invalid} rows with errors</span>
          </span>
        ) : null}
        <Button variant="primary" disabled={blocked} onClick={() => onCreate(skipInvalid)}>
          {busy ? "Starting" : `Create ${valid} valid ${valid === 1 ? "row" : "rows"}`}
        </Button>
      </div>
    </div>
  );
}

function PreviewRow({ row }: { row: CsvPreviewRow }) {
  const issues = [...row.errors, ...row.warnings];
  return (
    <>
      <tr className={row.errors.length > 0 ? "csv-row-invalid" : undefined}>
        <td className="mono">{row.row}</td>
        <td>{row.name}</td>
        <td>{row.group ? `${row.group.name}${row.group.isNew ? " (new)" : ""}` : ""}</td>
        <td>
          <DeviceCell device={row.device} />
        </td>
        <td className="mono">{row.proxy ?? "none"}</td>
        <td>{row.locale ?? ""}</td>
        <td>
          <CheckChip row={row} />
        </td>
      </tr>
      {issues.length > 0 ? (
        <tr className="csv-issues">
          <td />
          <td colSpan={6}>
            {issues.map((issue, index) => (
              <div key={index} className={index < row.errors.length ? "csv-issue-error" : "csv-issue-warning"}>
                {issue.column ? `${issue.column}: ` : ""}
                {issue.message}
              </div>
            ))}
          </td>
        </tr>
      ) : null}
    </>
  );
}

function CheckChip({ row }: { row: CsvPreviewRow }) {
  if (row.errors.length > 0) {
    return <Chip tone="danger">{row.errors.length === 1 ? "1 error" : `${row.errors.length} errors`}</Chip>;
  }
  if (row.warnings.length > 0) return <Chip tone="warn">{row.warnings.map((warning) => warning.code.replace(/_/g, " ")).join(", ")}</Chip>;
  return <Chip tone="ok">ok</Chip>;
}

function DeviceCell({ device }: { device: CsvPreviewDevice | null }) {
  if (device === null) return <span className="muted">No device</span>;
  const shortfalls = device.shortfalls.length > 0 ? <Chip tone="warn">{device.shortfalls.length} shortfalls</Chip> : null;
  if (device.filter !== null) {
    const matches = device.matches ?? 0;
    return (
      <span className="cell-tags">
        {device.filter === "Random" ? "Random" : `filter ${device.filter}`}: {matches} {matches === 1 ? "match" : "matches"}
        {shortfalls}
      </span>
    );
  }
  if (device.id === null) return <span className="cell-tags">Random{shortfalls}</span>;
  return (
    <span className="cell-tags">
      {device.label ?? device.id}
      <span className="mono muted">{device.id}</span>
      {shortfalls}
    </span>
  );
}
