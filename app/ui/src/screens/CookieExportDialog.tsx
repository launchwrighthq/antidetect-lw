// The cookie export dialog (cookie-import-export spec 2.9, 2.10, 2.12, D8, D9). The danger banner
// comes before the button: the file signs in as the profile. The UI saves the answer under the
// core's filename and names the file, or its full path in the desktop shell (R25). A stopped
// profile cannot export, so the dialog offers a start, and the person clicks it (Q2).

import { useState } from "react";
import type { CookieExportFile, CookieFileFormat, CookieState, LaunchDisplay } from "../api/types.ts";
import { CoreApiError } from "../api/client.ts";
import { useCoreClient } from "../app/CoreClientContext.tsx";
import { saveFile, type SavedFile } from "../app/saveFile.ts";
import { useAsync } from "../app/useAsync.ts";
import { Button } from "../ui/Button.tsx";
import { Field } from "../ui/controls.tsx";
import { Dialog } from "../ui/Dialog.tsx";
import { Banner } from "../ui/layout.tsx";
import { plural } from "./CookieImportDialog.tsx";
import "./editor/editor.css";

export interface CookieExportDialogProps {
  profileId: string;
  profileName: string;
  // started is true when the dialog launched the profile.
  onClose(started: boolean): void;
}

export function CookieExportDialog({ profileId, profileName, onClose }: CookieExportDialogProps) {
  const client = useCoreClient();
  const { state, reload } = useAsync<CookieState>(() => client.getCookieState(profileId), [client, profileId]);
  const [started, setStarted] = useState(false);
  const title = `Export cookies from ${profileName}`;
  const close = () => onClose(started);

  if (state.status === "loading") {
    return (
      <Dialog title={title} onClose={close}>
        <span className="muted">Reading the profile</span>
      </Dialog>
    );
  }
  if (state.status === "error") {
    return (
      <Dialog title={title} onClose={close}>
        <Banner tone="danger">{state.error.message}</Banner>
      </Dialog>
    );
  }
  if (!state.data.running) {
    return (
      <StartOffer
        title={title}
        profileId={profileId}
        onClose={close}
        onStarted={() => {
          setStarted(true);
          reload();
        }}
      />
    );
  }
  return <ExportForm title={title} profileId={profileId} cookieState={state.data} onClose={close} />;
}

function ExportForm(props: { title: string; profileId: string; cookieState: CookieState; onClose(): void }) {
  const client = useCoreClient();
  const [format, setFormat] = useState<CookieFileFormat>("json");
  const [filter, setFilter] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<{ file: CookieExportFile; where: SavedFile } | null>(null);
  const count = props.cookieState.count;

  async function exportFile() {
    setError(null);
    setBusy(true);
    try {
      const domains = filter.split(/[\s,]+/).filter((entry) => entry.length > 0);
      const file = await client.exportCookies(props.profileId, { format, ...(domains.length > 0 ? { domains } : {}) });
      setSaved({ file, where: await saveFile(file.blob, file.filename) });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(false);
    }
  }

  const action = count === undefined ? "Export cookies" : `Export ${count} ${plural(count, "cookie")}`;
  return (
    <Dialog
      title={props.title}
      onClose={props.onClose}
      footer={
        saved ? (
          <Button variant="primary" onClick={props.onClose}>
            Done
          </Button>
        ) : (
          <>
            <Button onClick={props.onClose}>Cancel</Button>
            <Button variant="primary" disabled={busy} onClick={() => void exportFile()}>
              {busy ? "Exporting" : action}
            </Button>
          </>
        )
      }
    >
      <div className="ck-stack">
        <Banner tone="danger">
          This file holds sign-in sessions. Anyone with it can sign in to these sites as this profile. Keep it
          private and delete it after use.
        </Banner>
        <div className="field" role="radiogroup" aria-label="Format">
          <span className="field-label">Format</span>
          <div className="ck-radios">
            <FormatRadio
              value="json"
              format={format}
              onFormat={setFormat}
              label="JSON"
              hint="The common cookie shape: expirationDate, hostOnly, sameSite."
            />
            <FormatRadio
              value="netscape"
              format={format}
              onFormat={setFormat}
              label="Netscape cookies.txt"
              hint="For curl and wget. Keeps no SameSite and no partitioned cookies."
            />
          </div>
        </div>
        <Field label="Only these sites (optional)" hint="A site keeps its subdomains. Separate sites with commas.">
          <input
            value={filter}
            placeholder="mail.example.com, shop.example.com"
            onChange={(event) => setFilter(event.target.value)}
          />
        </Field>
        {count !== undefined && saved === null ? (
          <span className="ck-headline">
            {count} {plural(count, "cookie")} in the profile
          </span>
        ) : null}
        {saved ? <SavedNote file={saved.file} where={saved.where} /> : null}
        {error ? <Banner tone="danger">{error}</Banner> : null}
      </div>
    </Dialog>
  );
}

function FormatRadio(props: {
  value: CookieFileFormat;
  format: CookieFileFormat;
  onFormat(format: CookieFileFormat): void;
  label: string;
  hint: string;
}) {
  return (
    <label className="ck-radio">
      <input
        type="radio"
        name="cookie-export-format"
        checked={props.format === props.value}
        onChange={() => props.onFormat(props.value)}
      />
      <span>{props.label}</span>
      <span className="ck-radio-hint">{props.hint}</span>
    </label>
  );
}

function SavedNote({ file, where }: { file: CookieExportFile; where: SavedFile }) {
  const notes: string[] = [];
  const { partitioned, unrepresentable, sameSiteLost } = file.leftOut;
  if (partitioned > 0) notes.push(`${partitioned} partitioned ${plural(partitioned, "cookie")} left out.`);
  if (unrepresentable > 0) {
    notes.push(`${unrepresentable} ${plural(unrepresentable, "cookie")} with a tab or a line break left out.`);
  }
  if (sameSiteLost > 0) notes.push(`${sameSiteLost} ${plural(sameSiteLost, "cookie")} lost the SameSite value.`);
  return (
    <Banner tone="ok">
      {where.path === null ? `Saved ${file.filename} as a browser download` : `Saved to ${where.path}`}, {file.count}{" "}
      {plural(file.count, "cookie")}.
      {notes.length > 0 ? ` ${notes.join(" ")}` : ""}
    </Banner>
  );
}

// "Start hidden" first where the host can have a hidden display (Linux, hidden-display spec
// 2.7). The core answers 422 display_unavailable when it cannot, and the offer turns to Start.
function StartOffer(props: { title: string; profileId: string; onClose(): void; onStarted(): void }) {
  const client = useCoreClient();
  const [display, setDisplay] = useState<LaunchDisplay>(hiddenDisplayLikely() ? "hidden" : "visible");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function start() {
    setError(null);
    setBusy(true);
    try {
      await client.launchProfile(props.profileId, display === "hidden" ? "hidden" : undefined);
      props.onStarted();
    } catch (caught) {
      if (caught instanceof CoreApiError && caught.code === "display_unavailable") setDisplay("visible");
      setError(caught instanceof Error ? caught.message : String(caught));
      setBusy(false);
    }
  }

  return (
    <Dialog
      title={props.title}
      onClose={props.onClose}
      footer={
        <>
          <Button onClick={props.onClose}>Cancel</Button>
          <Button variant="primary" disabled={busy} onClick={() => void start()}>
            {busy ? "Starting" : display === "hidden" ? "Start hidden" : "Start"}
          </Button>
        </>
      }
    >
      <div className="ck-stack">
        <div>
          <p>Start the profile to export its cookies.</p>
          <p className="muted">Only a running browser reads them.</p>
        </div>
        {error ? <Banner tone="danger">{error}</Banner> : null}
      </div>
    </Dialog>
  );
}

function hiddenDisplayLikely(): boolean {
  const agent = navigator.userAgent;
  return /Linux/i.test(agent) && !/Android/i.test(agent);
}
