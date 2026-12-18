// The extension library and the store (extensions spec 2.13, D12; marketplace spec 2.2, D1). One
// shared list: each extension is added once and turned on per group or per profile. Below it, the
// store grid shows popular extensions, or the results of the search field. A link or an id in the
// field opens the install dialog with no search. On open the screen checks the Web Store entries
// not checked in 24 hours (2.9). The shared-set warning names the profiles that sites can link
// (2.12, R16).

import { useEffect, useState } from "react";
import type {
  ExtensionLibrary,
  ExtensionManagedSettings,
  ExtensionSummary,
  LiveLoadEntry,
  SharedSetWarning,
  StoreListing,
} from "../api/types.ts";
import { CoreApiError } from "../api/client.ts";
import { useCoreClient } from "../app/CoreClientContext.tsx";
import { Button } from "../ui/Button.tsx";
import { Icon } from "../ui/icons.tsx";
import { Banner, Empty, PageHeader } from "../ui/layout.tsx";
import { useToasts } from "../ui/ToastProvider.tsx";
import { AddExtensionDialog } from "./extensions/AddExtensionDialog.tsx";
import { AssignDialog } from "./extensions/AssignDialog.tsx";
import { ExtensionRow, extensionRowId } from "./extensions/ExtensionRow.tsx";
import { InstallDialog, type InstallTarget } from "./extensions/InstallDialog.tsx";
import { LiveLoadBanners } from "./extensions/LiveLoadBanners.tsx";
import {
  installedText,
  liveLoadFailures,
  loadedText,
  settingsAppliedText,
  unloadedText,
} from "./extensions/liveLoadText.ts";
import { storeIdOf } from "./extensions/storeRef.ts";
import { StoreSection } from "./extensions/StoreSection.tsx";
import { SEARCH_MIN_LENGTH } from "./extensions/useStoreSearch.ts";
import { RemoveExtensionDialog } from "./extensions/RemoveExtensionDialog.tsx";
import { SettingsDialog } from "./extensions/SettingsDialog.tsx";
import { UpdateDialog } from "./extensions/UpdateDialog.tsx";
import { useManagedSettings } from "./extensions/useManagedSettings.ts";
import "./extensions/extensions.css";

export interface ExtensionsProps {
  onShowProfiles(profileIds: string[]): void;
}

type LibraryDialog =
  | { kind: "none" }
  | { kind: "add" }
  | { kind: "install"; target: InstallTarget }
  | { kind: "replace"; entry: ExtensionSummary }
  | { kind: "assign"; entry: ExtensionSummary }
  | { kind: "remove"; entry: ExtensionSummary }
  | { kind: "review"; entry: ExtensionSummary }
  | { kind: "rollback"; entry: ExtensionSummary }
  | { kind: "settings"; entry: ExtensionSummary; settings: ExtensionManagedSettings };

// The entries of the last install or assignment that a running profile did not load.
interface LiveLoadReport {
  extensionName: string;
  liveLoad: LiveLoadEntry[];
}

type Load = { status: "loading" } | { status: "error"; message: string } | { status: "ready"; library: ExtensionLibrary };

export function Extensions({ onShowProfiles }: ExtensionsProps) {
  const client = useCoreClient();
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [engineVersion, setEngineVersion] = useState<string | null>(null);
  const [dialog, setDialog] = useState<LibraryDialog>({ kind: "none" });
  const [busy, setBusy] = useState(false);
  const toasts = useToasts();
  const [reloadToken, setReloadToken] = useState(0);
  const [searchText, setSearchText] = useState("");
  const [liveReport, setLiveReport] = useState<LiveLoadReport | null>(null);
  const showNotice = (text: string) => toasts.show({ tone: "ok", text });
  const showError = (text: string) => toasts.show({ tone: "danger", text });
  const managed = useManagedSettings(load.status === "ready" ? load.library.extensions : null);

  useEffect(() => {
    let active = true;
    async function run() {
      const [library, settings] = await Promise.all([client.listExtensions(), client.getSettings()]);
      if (!active) return;
      setLoad({ status: "ready", library });
      setEngineVersion(settings.chromiumBaseVersion);
      if (library.extensions.some((entry) => entry.source === "store")) {
        try {
          const checked = await client.checkExtensionUpdates(true);
          if (active) setLoad({ status: "ready", library: checked });
        } catch (caught) {
          if (active) toasts.show({ tone: "danger", text: `The update check failed: ${message(caught)}` });
        }
      }
    }
    run().catch((caught: unknown) => {
      if (active) setLoad({ status: "error", message: message(caught) });
    });
    return () => {
      active = false;
    };
  }, [client, reloadToken, toasts]);

  async function refresh() {
    setLoad({ status: "ready", library: await client.listExtensions() });
  }

  async function act(run: () => Promise<string>) {
    setBusy(true);
    try {
      showNotice(await run());
    } catch (caught) {
      showError(message(caught));
    } finally {
      setBusy(false);
    }
  }

  // changed is the answer of an install or an assignment, which carries the live load.
  function finishDialog(text: string, changed?: ExtensionSummary) {
    setDialog({ kind: "none" });
    showNotice(text);
    setLiveReport(changed ? { extensionName: changed.name, liveLoad: changed.liveLoad ?? [] } : null);
    void refresh().catch((caught: unknown) => showError(message(caught)));
  }

  // The live apply result of a settings write goes to a toast (extension-settings spec 2.9).
  function settingsWritten(entry: ExtensionSummary, answer: ExtensionManagedSettings, reset: boolean) {
    managed.put(answer);
    setDialog({ kind: "none" });
    const lead = reset ? `Reset the settings of ${entry.name} to the defaults.` : `Saved the settings of ${entry.name}.`;
    const tone = liveLoadFailures(answer.liveApply).length > 0 ? "warn" : "ok";
    toasts.show({ tone, text: `${lead} ${settingsAppliedText(answer.liveApply)}` });
  }

  function dropRestarted(profileId: string) {
    setLiveReport((report) =>
      report ? { ...report, liveLoad: report.liveLoad.filter((entry) => entry.profileId !== profileId) } : null,
    );
  }

  function checkAll() {
    void act(async () => {
      const library = await client.checkExtensionUpdates(false);
      setLoad({ status: "ready", library });
      const found = library.extensions.filter((entry) => entry.updateState !== "current").length;
      return found === 0 ? "Every Web Store extension is up to date." : `${found} ${found === 1 ? "update" : "updates"} found.`;
    });
  }

  function checkOne(entry: ExtensionSummary) {
    setDialog({ kind: "none" });
    void act(async () => {
      const summary = await client.checkExtensionUpdate(entry.id);
      await refresh();
      return summary.availableVersion
        ? `${summary.name} ${summary.availableVersion} is available.`
        : `${summary.name} is up to date.`;
    });
  }

  function applyUpdate(entry: ExtensionSummary) {
    void act(async () => {
      try {
        const summary = await client.applyExtensionUpdate(entry.id, false);
        await refresh();
        return `${summary.name} ${summary.version} loads at each profile's next launch.`;
      } catch (caught) {
        if (!(caught instanceof CoreApiError) || caught.status !== 409) throw caught;
        // needs_review: the new version adds permissions since the list was read (R9).
        const library = await client.listExtensions();
        setLoad({ status: "ready", library });
        const fresh = library.extensions.find((row) => row.id === entry.id) ?? entry;
        setDialog({ kind: "review", entry: fresh });
        return `${entry.name} asks for more permissions. Review them first.`;
      }
    });
  }

  if (load.status === "loading") return <div className="screen-status">Loading extensions</div>;
  if (load.status === "error") {
    return (
      <div className="screen-status">
        <Empty
          title="Could not read the extension library."
          text={load.message}
          actions={
            <Button variant="primary" onClick={() => setReloadToken((token) => token + 1)}>
              Retry
            </Button>
          }
        />
      </div>
    );
  }

  const { extensions, sharedSetWarnings } = load.library;
  const names = new Map(extensions.map((entry) => [entry.id, entry.name]));
  const hasStore = extensions.some((entry) => entry.source === "store");
  const query = searchText.trim();

  function settingsOpener(settings: ExtensionManagedSettings | undefined) {
    if (settings === undefined) return null;
    return (row: ExtensionSummary) => setDialog({ kind: "settings", entry: row, settings });
  }

  function install(listing: StoreListing) {
    setDialog({ kind: "install", target: { id: listing.id, name: listing.name } });
  }

  // A link or an id never reaches the search (R5). The field clears, so the grid stays in place.
  function changeSearch(text: string) {
    const id = storeIdOf(text);
    if (id === null) {
      setSearchText(text);
      return;
    }
    setSearchText("");
    const held = names.get(id);
    if (held === undefined) {
      setDialog({ kind: "install", target: { id, name: null } });
      return;
    }
    toasts.show({ tone: "info", text: `${held} is in the library already.` });
    document.getElementById(extensionRowId(id))?.scrollIntoView({ block: "center" });
  }

  return (
    <div className="page extensions">
      <PageHeader
        title="Extensions"
        actions={
          <>
            {hasStore ? (
              <Button disabled={busy} onClick={checkAll}>
                <Icon name="sync" />
                Check for updates
              </Button>
            ) : null}
            <Button onClick={() => setDialog({ kind: "add" })}>
              <Icon name="plus" />
              Add from file
            </Button>
          </>
        }
      />
      <label className="search ext-search">
        <Icon name="search" />
        <input
          type="search"
          placeholder="Search the Chrome Web Store, or paste a link"
          aria-label="Search the Chrome Web Store"
          autoFocus={extensions.length === 0}
          value={searchText}
          onChange={(event) => changeSearch(event.target.value)}
        />
      </label>
      {sharedSetWarnings.map((warning) => (
        <SharedSetBanner
          key={warning.extensionIds.join(",")}
          warning={warning}
          names={names}
          onShowProfiles={onShowProfiles}
        />
      ))}
      {liveReport ? (
        <LiveLoadBanners
          extensionName={liveReport.extensionName}
          liveLoad={liveReport.liveLoad}
          onRestarted={dropRestarted}
        />
      ) : null}
      <section className="section" aria-label="Installed">
        <h2>Installed</h2>
        {extensions.length === 0 ? (
          <p className="ext-dialog-lead">No extensions yet. Pick one below.</p>
        ) : (
          <div className="ext-table" role="table" aria-label="Extension library">
            <div className="ext-row ext-head" role="row">
              <span role="columnheader">Extension</span>
              <span role="columnheader">Source</span>
              <span role="columnheader">Version</span>
              <span role="columnheader">Used in</span>
              <span role="columnheader" className="ext-actions" />
            </div>
            {extensions.map((entry) => (
              <ExtensionRow
                key={entry.id}
                entry={entry}
                busy={busy}
                onAssign={(row) => setDialog({ kind: "assign", entry: row })}
                onCheckUpdate={checkOne}
                onApplyUpdate={applyUpdate}
                onReview={(row) => setDialog({ kind: "review", entry: row })}
                onRollback={(row) => setDialog({ kind: "rollback", entry: row })}
                onReplace={(row) => setDialog({ kind: "replace", entry: row })}
                onRemove={(row) => setDialog({ kind: "remove", entry: row })}
                onSettings={settingsOpener(managed.withSchema.get(entry.id))}
              />
            ))}
          </div>
        )}
      </section>
      <StoreSection
        query={query.length >= SEARCH_MIN_LENGTH ? query : null}
        libraryIds={new Set(names.keys())}
        onInstall={install}
      />
      <LibraryDialogs
        dialog={dialog}
        library={extensions}
        engineVersion={engineVersion}
        onClose={() => setDialog({ kind: "none" })}
        onFinish={finishDialog}
        onError={showError}
        onCheckUpdate={checkOne}
        onSettingsWritten={settingsWritten}
      />
    </div>
  );
}

function LibraryDialogs(props: {
  dialog: LibraryDialog;
  library: ExtensionSummary[];
  engineVersion: string | null;
  onClose(): void;
  onFinish(text: string, changed?: ExtensionSummary): void;
  onError(text: string): void;
  onCheckUpdate(entry: ExtensionSummary): void;
  onSettingsWritten(entry: ExtensionSummary, answer: ExtensionManagedSettings, reset: boolean): void;
}) {
  const { dialog, onClose, onFinish } = props;
  switch (dialog.kind) {
    case "none":
      return null;
    case "add":
    case "replace":
      return (
        <AddExtensionDialog
          library={props.library}
          engineVersion={props.engineVersion}
          replace={dialog.kind === "replace" ? dialog.entry : null}
          onClose={onClose}
          onAdded={(summary) => onFinish(`${summary.name} ${summary.version} is in the library.`)}
          onCheckUpdate={props.onCheckUpdate}
        />
      );
    case "install":
      return (
        <InstallDialog
          target={dialog.target}
          engineVersion={props.engineVersion}
          onClose={onClose}
          onInstalled={(summary) => onFinish(installedText(summary.name, summary.liveLoad), summary)}
          onError={props.onError}
        />
      );
    case "assign":
      return (
        <AssignDialog
          entry={dialog.entry}
          onClose={onClose}
          onSaved={(summary) =>
            onFinish(`Saved the groups of ${summary.name}. ${liveChangeText(summary)}`, summary)
          }
        />
      );
    case "remove":
      return (
        <RemoveExtensionDialog
          entry={dialog.entry}
          onClose={onClose}
          onRemoved={(removeData) =>
            onFinish(
              removeData
                ? `Removed ${dialog.entry.name}. Each profile clears its data at the next launch.`
                : `Removed ${dialog.entry.name}.`,
            )
          }
        />
      );
    case "review":
    case "rollback":
      return (
        <UpdateDialog
          mode={dialog.kind}
          entry={dialog.entry}
          onClose={onClose}
          onDone={(summary) => onFinish(`${summary.name} ${summary.version} loads at each profile's next launch.`)}
        />
      );
    case "settings":
      return (
        <SettingsDialog
          entry={dialog.entry}
          settings={dialog.settings}
          onClose={onClose}
          onSaved={(answer, reset) => props.onSettingsWritten(dialog.entry, answer, reset)}
        />
      );
  }
}

function SharedSetBanner({ warning, names, onShowProfiles }: {
  warning: SharedSetWarning;
  names: Map<string, string>;
  onShowProfiles(profileIds: string[]): void;
}) {
  const listed = warning.extensionIds.map((id) => names.get(id) ?? id);
  return (
    <Banner tone="warn">
      <div className="ext-banner-line">
        <span>
          {warning.count} profiles share the same sites-visible set: {joinNames(listed)}. Sites can link them.
        </span>
        <button type="button" className="ext-link" onClick={() => onShowProfiles(warning.profileIds)}>
          Show profiles
        </button>
      </div>
    </Banner>
  );
}

function liveChangeText(summary: ExtensionSummary): string {
  const live = [loadedText(summary.liveLoad), unloadedText(summary.liveLoad)].filter((text) => text.length > 0);
  return live.length > 0 ? live.join(" ") : nextLaunchText(summary);
}

function nextLaunchText(summary: ExtensionSummary): string {
  return summary.runningProfiles > 0
    ? `${summary.runningProfiles} running ${summary.runningProfiles === 1 ? "profile gets" : "profiles get"} the change at the next launch.`
    : "Each profile gets the change at its next launch.";
}

function joinNames(names: string[]): string {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

function message(caught: unknown): string {
  return caught instanceof Error ? caught.message : String(caught);
}
