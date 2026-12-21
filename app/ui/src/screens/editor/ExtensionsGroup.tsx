// The Extensions section of the editor (extensions spec 2.5, 2.10, 2.12). One select per library
// entry: From group, On or Off. A change writes at once and applies at the next launch; a running
// profile shows Restart, which stops it and launches it with the same display. An extension that
// turns on loads into the running profile at once, and the answer says when it could not
// (marketplace spec 2.7). A phone profile shows the Android warning and asks before an extension
// turns on (R17).

import { useEffect, useRef, useState } from "react";
import type {
  LaunchDisplay,
  LiveLoadEntry,
  ProfileExtensionEntry,
  ProfileExtensionState,
  ProfileExtensions,
} from "../../api/types.ts";
import { useCoreClient } from "../../app/CoreClientContext.tsx";
import { Button } from "../../ui/Button.tsx";
import { Icon } from "../../ui/icons.tsx";
import { Banner, Empty, Section } from "../../ui/layout.tsx";
import { ExtensionIcon } from "../extensions/ExtensionIcon.tsx";
import { MenuItem } from "../extensions/ExtensionRow.tsx";
import { RELOAD_TABS_TEXT, failedText, liveLoadFailures, liveLoadWith, restartReason } from "../extensions/liveLoadText.ts";
import "../extensions/extensions.css";

export const ANDROID_WARNING =
  "Chrome on Android runs no extensions. A site that sees one here can tell this is not a phone.";

export interface ExtensionsGroupProps {
  profileId: string | null;
  profileName: string;
  groupName: string | null;
  // The display of the running session, reused by Restart.
  display: LaunchDisplay | null;
  onOpenPrivacy(): void;
  onShowProfiles?(profileIds: string[]): void;
  onOpenLibrary?(): void;
}

interface PendingTurnOn {
  entry: ProfileExtensionEntry;
  state: ProfileExtensionState;
}

export function ExtensionsGroup(props: ExtensionsGroupProps) {
  if (props.profileId === null) {
    return (
      <Section title="Extensions" note="Save the profile first to set its extensions.">
        {null}
      </Section>
    );
  }
  return <ProfileExtensionsSection {...props} profileId={props.profileId} />;
}

function ProfileExtensionsSection(props: ExtensionsGroupProps & { profileId: string }) {
  const { profileId } = props;
  const client = useCoreClient();
  const [data, setData] = useState<ProfileExtensions | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<PendingTurnOn | null>(null);
  // The live load of the last write. The next write replaces it.
  const [liveLoad, setLiveLoad] = useState<LiveLoadEntry[]>([]);

  useEffect(() => {
    let active = true;
    client
      .getProfileExtensions(profileId)
      .then((next) => active && setData(next))
      .catch((caught: unknown) => active && setLoadError(message(caught)));
    return () => {
      active = false;
    };
  }, [client, profileId]);

  async function write(run: () => Promise<ProfileExtensions>) {
    setBusy(true);
    setError(null);
    try {
      const next = await run();
      setData(next);
      setLiveLoad(next.liveLoad ?? []);
    } catch (caught) {
      setError(message(caught));
    } finally {
      setBusy(false);
    }
  }

  function choose(entry: ProfileExtensionEntry, state: ProfileExtensionState) {
    const turnsOn = state === "on" || (state === "inherit" && inherited(entry));
    if (data?.mobile && turnsOn && !entry.effective) {
      setPending({ entry, state });
      return;
    }
    void write(() => client.setProfileExtensionState(profileId, entry.id, state));
  }

  function confirmPending() {
    if (pending === null) return;
    const { entry, state } = pending;
    setPending(null);
    void write(() => client.setProfileExtensionState(profileId, entry.id, state));
  }

  function restart() {
    void write(async () => {
      await client.stopProfile(profileId);
      await client.launchProfile(profileId, props.display ?? "visible");
      return client.getProfileExtensions(profileId);
    });
  }

  if (loadError) {
    return (
      <Section title="Extensions">
        <Banner tone="danger">{loadError}</Banner>
      </Section>
    );
  }
  if (data === null) {
    return (
      <Section title="Extensions">
        <p className="eg-note">Loading extensions</p>
      </Section>
    );
  }

  const groupCount = data.entries.filter((entry) => entry.fromGroup).length;
  const nameOf = (extensionId: string) => data.entries.find((entry) => entry.id === extensionId)?.name ?? extensionId;
  const restartReasons = [...new Set(liveLoadWith(liveLoad, "needs_restart").map(restartReason))];
  const restartLine = [`${props.profileName} is running. Restart it to apply these changes.`, ...restartReasons].join(" ");
  const note = props.groupName
    ? `Group ${props.groupName} turns on ${groupCount}. Changes apply at the next launch.`
    : "Changes apply at the next launch.";

  return (
    <Section title="Extensions" note={note}>
      <div className="ext-editor">
        {data.running ? (
          <Banner tone="ok">
            <div className="ext-banner-line">
              <span>{restartLine}</span>
              <button type="button" className="ext-link" disabled={busy} onClick={restart}>
                {busy ? "Restarting" : "Restart"}
              </button>
            </div>
          </Banner>
        ) : null}
        {liveLoadWith(liveLoad, "loaded").map((entry) => (
          <Banner key={entry.extensionId} tone="ok">
            {nameOf(entry.extensionId)} loaded in the running profile. {RELOAD_TABS_TEXT}
          </Banner>
        ))}
        {liveLoadWith(liveLoad, "unloaded").map((entry) => (
          <Banner key={entry.extensionId} tone="ok">
            {nameOf(entry.extensionId)} left the running profile.
          </Banner>
        ))}
        {liveLoadFailures(liveLoad).map((entry) => (
          <Banner key={entry.extensionId} tone="warn">
            {failedText(entry, nameOf(entry.extensionId))}
          </Banner>
        ))}
        {data.mobile ? <Banner tone="warn">{ANDROID_WARNING}</Banner> : null}
        {data.sharedSetWarning ? (
          <Banner tone="warn">
            <div className="ext-banner-line">
              <span>
                {data.sharedSetWarning.count - 1} other profiles share this sites-visible set. Sites can link them.
              </span>
              {props.onShowProfiles ? (
                <button
                  type="button"
                  className="ext-link"
                  onClick={() => props.onShowProfiles?.(data.sharedSetWarning?.profileIds ?? [])}
                >
                  Show profiles
                </button>
              ) : null}
            </div>
          </Banner>
        ) : null}
        {error ? <Banner tone="danger">{error}</Banner> : null}

        {data.entries.length === 0 ? (
          <Empty
            title="The library has no extensions yet."
            text="Add an extension to the library, then turn it on here."
            actions={props.onOpenLibrary ? <Button onClick={props.onOpenLibrary}>Open the library</Button> : undefined}
          />
        ) : (
          <div className="ext-editor-list">
            {data.entries.map((entry) => (
              <div key={entry.id} className="ext-editor-item">
                <EntryRow
                  entry={entry}
                  data={data}
                  groupName={props.groupName}
                  busy={busy}
                  onChoose={choose}
                  onRemoveData={() =>
                    void write(() => client.removeProfileExtensionData(profileId, entry.id))
                  }
                />
                {pending?.entry.id === entry.id ? (
                  <div className="ext-confirm" role="alertdialog" aria-label={`Turn on ${entry.name}`}>
                    <span>Turn on {entry.name} in this phone profile? A site that sees it can tell this is not a phone.</span>
                    <div className="actions">
                      <Button size="sm" onClick={() => setPending(null)}>
                        Cancel
                      </Button>
                      <Button size="sm" variant="primary" onClick={confirmPending}>
                        Turn on
                      </Button>
                    </div>
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        )}

        <div className="ext-hide-line">
          <Icon name="lock" />
          <span>
            {data.hideExtensions
              ? "Hide extensions is on: sites cannot probe these extensions by id."
              : "Hide extensions is off: sites can probe these extensions by id."}
          </span>
          <button type="button" className="ext-link" onClick={props.onOpenPrivacy}>
            Privacy settings
          </button>
        </div>
        {props.onOpenLibrary && data.entries.length > 0 ? (
          <div>
            <Button onClick={props.onOpenLibrary}>
              <Icon name="plus" />
              Add from library
            </Button>
          </div>
        ) : null}
      </div>
    </Section>
  );
}

function EntryRow(props: {
  entry: ProfileExtensionEntry;
  data: ProfileExtensions;
  groupName: string | null;
  busy: boolean;
  onChoose(entry: ProfileExtensionEntry, state: ProfileExtensionState): void;
  onRemoveData(): void;
}) {
  const { entry, data } = props;
  const client = useCoreClient();
  const inheritLabel = entry.fromAllProfiles
    ? "From All profiles: on"
    : data.groupId === null
      ? "No group: off"
      : `From group: ${entry.fromGroup ? "on" : "off"}`;
  return (
    <div className="ext-editor-row" aria-label={entry.name}>
      <ExtensionIcon name={entry.name} src={client.extensionIconUrl(entry.id)} />
      <span className="ext-name-text">
        <span className="ext-name">{entry.name}</span>
        <span className="ext-sub">{entrySubline(entry, data.mobile, props.groupName)}</span>
      </span>
      <select
        aria-label={`State of ${entry.name}`}
        value={entry.state}
        disabled={props.busy}
        onChange={(event) => props.onChoose(entry, event.target.value as ProfileExtensionState)}
      >
        <option value="inherit">{inheritLabel}</option>
        <option value="on">On</option>
        <option value="off">Off</option>
      </select>
      <EntryMenu entry={entry} onRemoveData={props.onRemoveData} />
    </div>
  );
}

function entrySubline(entry: ProfileExtensionEntry, mobile: boolean, groupName: string | null): string {
  if (entry.purgePending) return `${entry.version}. Its data clears at the next launch.`;
  if (mobile && !entry.effective) return "Off. Turning it on asks for a confirmation.";
  if (entry.state === "on") return `${entry.version}. Set in this profile.`;
  if (entry.state === "off") return `${entry.version}. Off. Its data stays in this profile.`;
  if (entry.fromAllProfiles) return `${entry.version}. From All profiles`;
  if (entry.fromGroup) return `${entry.version}. From group ${groupName ?? ""}`.trimEnd();
  return `${entry.version}. Off.`;
}

function inherited(entry: ProfileExtensionEntry): boolean {
  return entry.fromGroup || entry.fromAllProfiles;
}

function EntryMenu({ entry, onRemoveData }: { entry: ProfileExtensionEntry; onRemoveData(): void }) {
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const anchor = useRef<HTMLDivElement>(null);

  function close() {
    setOpen(false);
    setConfirm(false);
  }

  useEffect(() => {
    if (!open) return;
    function onDown(event: MouseEvent) {
      if (!anchor.current?.contains(event.target as Node)) close();
    }
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  return (
    <div className="menu-anchor" ref={anchor}>
      <Button
        variant="quiet"
        size="sm"
        icon
        aria-label={`Actions for ${entry.name}`}
        aria-expanded={open}
        onClick={() => (open ? close() : setOpen(true))}
      >
        <Icon name="more" />
      </Button>
      {open ? (
        <div className="menu" role="menu">
          {confirm ? (
            <div className="menu-confirm">
              <span>Clear the data of {entry.name} in this profile at the next launch?</span>
              <div className="actions">
                <Button size="sm" onClick={() => setConfirm(false)}>
                  Cancel
                </Button>
                <Button
                  size="sm"
                  variant="danger"
                  onClick={() => {
                    close();
                    onRemoveData();
                  }}
                >
                  Remove data
                </Button>
              </div>
            </div>
          ) : (
            <MenuItem
              label={entry.purgePending ? "Data clears at the next launch" : "Remove data"}
              danger
              disabled={entry.purgePending}
              onClick={() => setConfirm(true)}
            />
          )}
        </div>
      ) : null}
    </div>
  );
}

function message(caught: unknown): string {
  return caught instanceof Error ? caught.message : String(caught);
}
