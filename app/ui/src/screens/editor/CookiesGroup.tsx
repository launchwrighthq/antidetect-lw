// The Cookies group of the profile editor (cookie-import-export spec 2.12, R21). A running
// profile shows the cookie count and the top sites from the browser, with Import, Export and
// "Delete all cookies". A stopped profile shows a queued import with its cancel. Both show the
// last import. The group reads counts and site names only, never a cookie value.

import { useState } from "react";
import type { CookieState } from "../../api/types.ts";
import { useCoreClient } from "../../app/CoreClientContext.tsx";
import { useAsync } from "../../app/useAsync.ts";
import { Button } from "../../ui/Button.tsx";
import { Dialog } from "../../ui/Dialog.tsx";
import { Icon } from "../../ui/icons.tsx";
import { Banner, Count, Section } from "../../ui/layout.tsx";
import { CookieExportDialog } from "../CookieExportDialog.tsx";
import { CookieImportDialog, plural, resultSentence } from "../CookieImportDialog.tsx";

export interface CookiesGroupProps {
  profileId: string;
  profileName: string;
}

type Open = "none" | "import" | "export" | "delete";

export function CookiesGroup({ profileId, profileName }: CookiesGroupProps) {
  const client = useCoreClient();
  const { state, reload } = useAsync<CookieState>(() => client.getCookieState(profileId), [client, profileId]);
  const [open, setOpen] = useState<Open>("none");
  const [error, setError] = useState<string | null>(null);

  async function write(run: () => Promise<void>) {
    setError(null);
    try {
      await run();
      reload();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    }
  }

  function closeDialog(changed: boolean) {
    setOpen("none");
    if (changed) reload();
  }

  return (
    <Section title="Cookies">
      {state.status === "loading" ? <span className="muted">Reading the cookies</span> : null}
      {state.status === "error" ? <Banner tone="danger">{state.error.message}</Banner> : null}
      {state.status === "ready" ? (
        <div className="ck-stack">
          {state.data.running ? <RunningView state={state.data} /> : <StoppedView state={state.data} onCancel={() => void write(() => client.cancelPendingCookieImport(profileId))} />}
          <div className="actions">
            <Button onClick={() => setOpen("import")}>
              <Icon name="download" />
              Import
            </Button>
            <Button disabled={!state.data.running} onClick={() => setOpen("export")}>
              Export
            </Button>
            {state.data.running ? (
              <Button variant="danger" onClick={() => setOpen("delete")}>
                Delete all cookies
              </Button>
            ) : null}
          </div>
          {state.data.lastImport ? (
            <span className="ck-meta">Last import: {resultSentence(state.data.lastImport)}</span>
          ) : null}
          {error ? <Banner tone="danger">{error}</Banner> : null}
        </div>
      ) : null}

      {open === "import" ? (
        <CookieImportDialog profileId={profileId} profileName={profileName} onClose={closeDialog} />
      ) : null}
      {open === "export" ? (
        <CookieExportDialog profileId={profileId} profileName={profileName} onClose={closeDialog} />
      ) : null}
      {open === "delete" ? (
        <Dialog
          title="Delete all cookies?"
          onClose={() => setOpen("none")}
          footer={
            <>
              <Button onClick={() => setOpen("none")}>Cancel</Button>
              <Button
                variant="danger"
                onClick={() => {
                  setOpen("none");
                  void write(() => client.clearCookies(profileId));
                }}
              >
                Delete all cookies
              </Button>
            </>
          }
        >
          <p>The profile signs out of every site. This cannot be undone.</p>
        </Dialog>
      ) : null}
    </Section>
  );
}

function RunningView({ state }: { state: CookieState }) {
  const count = state.count ?? 0;
  const domains = state.domains ?? [];
  return (
    <>
      <div>
        <p className="ck-headline">
          {count} {plural(count, "cookie")}
        </p>
        <p className="ck-meta">Read from the running browser. The top sites by cookie count:</p>
      </div>
      {domains.length > 0 ? (
        <ul className="ck-sites" aria-label="Top sites">
          {domains.map((entry) => (
            <li key={entry.domain}>
              <span>{entry.domain}</span>
              <Count value={entry.count} />
            </li>
          ))}
        </ul>
      ) : null}
    </>
  );
}

function StoppedView({ state, onCancel }: { state: CookieState; onCancel(): void }) {
  const { pending } = state;
  return (
    <>
      <p className="muted">Start the profile to see its cookies.</p>
      {pending ? (
        <div className="ck-pending">
          <span className="ck-headline">
            {pending.ready} {plural(pending.ready, "cookie")} wait for the next start.
          </span>
          <span className="ck-meta">
            {pending.mode === "replace" ? "Replace" : "Merge"}, {pending.format === "json" ? "JSON" : "Netscape"} file,
            queued {formatWhen(pending.createdAt)}.
          </span>
          <Button size="sm" onClick={onCancel}>
            Cancel queued import
          </Button>
        </div>
      ) : null}
    </>
  );
}

function formatWhen(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}
