// The home, the default screen (spec section 2.3, organisation spec 2.6): the tile grid or the
// table (home-layout 2.3). The sidebar filters (All, Running, the groups, the tags, Trash) drive
// it through ProfilesNav. The head holds the title, the count, Stop all and Restore (stop-all-restore
// spec 2.5), Import and New profile. The
// toolbar holds the search, the Filters menu, the sort and the view switch, with the active
// filters as chips below.
// The core runs the search and the filters (organisation D4): the home sends its query and
// draws the answer. It polls the core so each tile shows a live state (R21). A selection swaps
// the toolbar for the selection bar (bulk-actions 2.8), and each batch reports in a batch toast
// (home-layout 2.7). Every write reports through the app toasts. The profile menu opens the
// cookie import and export dialogs (cookie-import-export spec 2.12). In a team the tiles show
// the lock and sync states and open the team dialogs (team-sharing spec 2.15).

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { BatchDto, LaunchAck, ProfileSort, ProfileSummary, TileStatus } from "../api/types.ts";
import { useCoreClient } from "../app/CoreClientContext.tsx";
import { askActivationToken } from "../app/shellWindow.ts";
import { toError } from "../app/useAsync.ts";
import { POLL_MS, type ProfilesNav } from "../app/useProfilesNav.ts";
import { Button } from "../ui/Button.tsx";
import { Icon } from "../ui/icons.tsx";
import { Empty } from "../ui/layout.tsx";
import { useToasts } from "../ui/ToastProvider.tsx";
import { ViewSwitch } from "../ui/ViewSwitch.tsx";
import { CookieExportDialog } from "./CookieExportDialog.tsx";
import { CookieImportDialog } from "./CookieImportDialog.tsx";
import { AssignProxyDialog } from "./AssignProxyDialog.tsx";
import { FilterChips, FilterMenu } from "./FilterMenu.tsx";
import { moveUndoPlan, type MoveTarget, type MoveUndo } from "./GroupMoveList.tsx";
import { useHomeView } from "./homeView.ts";
import type { ProfileActions } from "./ProfileMenu.tsx";
import { ProfileTable } from "./ProfileTable.tsx";
import { ProfileTile } from "./ProfileTile.tsx";
import { ActionMenu, SelectionBar } from "./SelectionBar.tsx";
import {
  emptySelection,
  pruneSelection,
  selectAll,
  selectedInOrder,
  toggleSelection,
  type Selection,
} from "./selection.ts";
import { useBatchToasts } from "./useBatchToasts.ts";
import { RunningActions } from "./RunningActions.tsx";
import { useRunningControls } from "./useRunningControls.ts";
import "./selection.css";
import { useTeam } from "./team/TeamContext.tsx";
import { TeamTileDialog } from "./team/TeamTileDialogs.tsx";
import type { TeamTileAction } from "./team/tileTeam.ts";
import { clearFilters, hasFilters, profileSorts, toListQuery, type HomeQuery } from "./profileFilter.ts";
import { TrashView } from "./TrashView.tsx";

// A transfer job ends in seconds, so the list polls faster than POLL_MS while one holds a
// tile (profile-backup-transfer spec 2.10).
const BUSY_POLL_MS = 1000;
// The home sends the search this long after the last key (organisation 2.6).
export const SEARCH_DELAY_MS = 150;

export interface ProfileListProps {
  // The query, the list or trash view and the lookups, shared with the sidebar.
  nav: ProfilesNav;
  // reloadToken bumps when another view wrote a profile, so the list re-reads.
  reloadToken?: number;
  onNewProfile(): void;
  onImport(): void;
  onImportCsv(): void;
  onCreateSeveral(): void;
  // A batch that App started, such as a CSV import, shows its batch toast.
  openBatchId?: string | null;
  onOpenBatchShown?(): void;
  onEditProfile(id: string): void;
  onCheckProxy(id: string): void;
  onTabProxies(id: string): void;
  onSelfTest(id: string): void;
  // Shows only these profiles, such as one shared extension set (extensions spec 2.12).
  profileIds?: readonly string[] | null;
  onClearProfileIds?(): void;
  // Opens the warm-up dialog for one profile (warm-up spec 2.11).
  onWarmUp(id: string): void;
  // Opens the warm-up dialog for the selection, in the shown order (warm-up R10).
  onWarmUpSelection(ids: string[]): void;
  // Opens the progress panel of a plan at one profile.
  onOpenWarmup(planId: string, profileId: string): void;
  onExport(profile: ProfileSummary): void;
  onBackups(profile: ProfileSummary): void;
}

interface TeamDialog {
  profile: ProfileSummary;
  action: Exclude<TeamTileAction, "checkin">;
}

const OFFLINE_TEXT = "The core service does not answer. The list tries again.";
const LAUNCH_WARNINGS_KEY = "launch-warnings";

// The batch actions that can create a tag or a group by a new name (bulk-actions D16).
const NAMING_ACTIONS: ReadonlySet<BatchDto["action"]> = new Set(["tags", "move"]);

interface CookieDialog {
  kind: "import" | "export";
  profileId: string;
  profileName: string;
}

export function ProfileList(props: ProfileListProps) {
  const client = useCoreClient();
  const { nav } = props;
  const { query, lookups } = nav;
  const [sentSearch, setSentSearch] = useState(query.search);
  const [profiles, setProfiles] = useState<ProfileSummary[] | null>(null);
  const [loadError, setLoadError] = useState<Error | null>(null);
  const [nonce, setNonce] = useState(0);
  const [optimistic, setOptimistic] = useState<Record<string, TileStatus>>({});
  const [coreOnline, setCoreOnline] = useState(true);
  const [cookieDialog, setCookieDialog] = useState<CookieDialog | null>(null);
  const [idFilter, setIdFilter] = useState<readonly string[] | null>(props.profileIds ?? null);
  const [view, setView] = useHomeView();
  const toasts = useToasts();
  // An equal text updates the shown toast, so a run of equal writes shows one toast (N2).
  const notify = useCallback((text: string) => toasts.show({ key: text, tone: "ok", text }), [toasts]);
  const fail = useCallback((text: string) => toasts.show({ key: `error:${text}`, tone: "danger", text }), [toasts]);
  const team = useTeam();
  const [teamDialog, setTeamDialog] = useState<TeamDialog | null>(null);
  const reloadLookups = nav.reloadLookups;
  const refresh = useCallback(() => {
    setNonce((value) => value + 1);
    reloadLookups();
  }, [reloadLookups]);
  const [selection, setSelection] = useState<Selection>(emptySelection);
  const clearSelection = useCallback(() => setSelection(emptySelection), []);
  const [assigning, setAssigning] = useState<ProfileSummary[] | null>(null);

  const listQuery = useMemo(() => toListQuery({ ...query, search: sentSearch }), [query, sentSearch]);
  const listKey = JSON.stringify(listQuery);
  const queryRef = useRef(listQuery);
  const movingRef = useRef(new Set<string>());
  queryRef.current = listQuery;
  const loadedRef = useRef(false);

  const refreshTiles = useCallback(() => {
    client.listProfiles(queryRef.current).then(
      (rows) => {
        setProfiles(rows);
        setCoreOnline(true);
      },
      () => setCoreOnline(false),
    );
  }, [client]);

  const batches = useBatchToasts({
    reloadToken: props.reloadToken,
    openBatchId: props.openBatchId ?? null,
    onOpenBatchShown: props.onOpenBatchShown,
    // The core creates a new tag or group name with the first item, so the sidebar and the
    // menus re-read the names each time an item of such a batch ends.
    onChanged: (batch) => {
      refreshTiles();
      if (NAMING_ACTIONS.has(batch.action)) reloadLookups();
    },
    groupName: (id) => lookups?.groups.find((group) => group.id === id)?.name,
    // The hook calls it when a batch ends, after runningControls below exists.
    endActionFor: (batch) => runningControls.endActionFor(batch),
  });

  const runningControls = useRunningControls({ reloadToken: props.reloadToken, openBatch: batches.open, onError: fail });

  const offline = !coreOnline || nav.lookupsError !== null;
  useEffect(() => {
    if (!offline) return;
    toasts.show({ key: "offline", tone: "warn", text: OFFLINE_TEXT, closable: false });
    return () => toasts.close("offline");
  }, [offline, toasts]);

  useEffect(() => setIdFilter(props.profileIds ?? null), [props.profileIds]);
  const shown = useMemo(() => onlyProfiles(profiles ?? [], idFilter), [profiles, idFilter]);
  const anyBusy = shown.some((profile) => profile.busyOperation !== null);
  const shownIds = useMemo(() => shown.map((profile) => profile.id), [shown]);
  // A filter change or a poll that drops a profile drops it from the selection (bulk-actions D13).
  useEffect(() => {
    if (profiles !== null) setSelection((current) => pruneSelection(current, shownIds));
  }, [profiles, shownIds]);

  useEffect(() => {
    const timer = setTimeout(() => setSentSearch(query.search), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [query.search]);

  // A failure before the first answer shows the error screen; a later one marks the core
  // offline and keeps the tiles.
  const failed = useCallback((error: unknown) => {
    if (loadedRef.current) setCoreOnline(false);
    else setLoadError(toError(error));
  }, []);

  useEffect(() => {
    let active = true;
    client
      .listProfiles(queryRef.current)
      .then((rows) => {
        if (!active) return;
        loadedRef.current = true;
        setProfiles(rows);
        setCoreOnline(true);
      })
      .catch((error: unknown) => active && failed(error));
    return () => {
      active = false;
    };
  }, [client, listKey, props.reloadToken, nonce, failed]);

  // Poll for live tile status (R21); ProfilesNav polls the counts. An answer for an older query
  // is dropped.
  useEffect(() => {
    let active = true;
    const timer = setInterval(
      () => {
        const sent = queryRef.current;
        client
          .listProfiles(sent)
          .then((rows) => {
            if (!active || sent !== queryRef.current) return;
            setProfiles(rows);
            setCoreOnline(true);
          })
          .catch(() => {
            if (active) setCoreOnline(false);
          });
      },
      anyBusy ? BUSY_POLL_MS : POLL_MS,
    );
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [client, props.reloadToken, anyBusy]);

  const firstError = loadError ?? (lookups === null ? nav.lookupsError : null);
  if (firstError) {
    return (
      <div className="screen-status">
        <Empty
          title="Could not reach the core service."
          text={firstError.message}
          actions={
            <Button
              variant="primary"
              onClick={() => {
                setLoadError(null);
                refresh();
              }}
            >
              Retry
            </Button>
          }
        />
      </div>
    );
  }
  if (lookups === null || profiles === null) return <div className="screen-status">Loading profiles</div>;

  const { groups, statuses, tags, facets } = lookups;
  const statusById = new Map(statuses.map((status) => [status.id, status]));
  const shownSelection = pruneSelection(selection, shownIds);
  const selected = selectedInOrder(shownSelection, shown);

  function changeQuery(next: HomeQuery) {
    nav.showProfiles(next);
    clearIdFilter();
  }

  function clearIdFilter() {
    if (idFilter === null) return;
    setIdFilter(null);
    props.onClearProfileIds?.();
  }

  function openBatch(batch: BatchDto, undo?: MoveUndo) {
    batches.track(batch, undo);
    refreshTiles();
  }

  async function withReload(runWrite: () => Promise<unknown>, done?: string) {
    try {
      await runWrite();
      refresh();
      if (done) notify(done);
    } catch (error) {
      fail(errorText(error));
    }
  }

  // A launch or a stop: the tile shows `pending` until the core answers, then the list
  // re-reads the live status.
  async function sessionWrite(id: string, pending: TileStatus, runWrite: () => Promise<unknown>, done: string) {
    toasts.close(LAUNCH_WARNINGS_KEY);
    setOptimistic((prev) => ({ ...prev, [id]: pending }));
    try {
      const result = await runWrite();
      if (isLaunchAck(result) && result.warnings.length > 0) {
        toasts.show({ key: LAUNCH_WARNINGS_KEY, tone: "warn", text: result.warnings.join(" ") });
      }
      notify(done);
      setProfiles(await client.listProfiles(queryRef.current));
      setCoreOnline(true);
    } catch (error) {
      fail(errorText(error));
    } finally {
      setOptimistic((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
    }
  }

  // Show and Hide move a running profile and keep its state (agent-display spec 2.7), so the tile
  // sets no pending state. An engine without the live move restarts it, and the toast says so.
  async function showOne(profile: ProfileSummary) {
    toasts.close(LAUNCH_WARNINGS_KEY);
    await moveWrite(profile.id, async () => {
      const ack = await client.showProfile(profile.id);
      if (ack.warnings.length > 0) toasts.show({ key: LAUNCH_WARNINGS_KEY, tone: "warn", text: ack.warnings.join(" ") });
      return `${ack.restarted ? "Restarted" : "Opened"} ${profile.name} on the desktop`;
    });
  }

  async function hideOne(profile: ProfileSummary) {
    await moveWrite(profile.id, async () => {
      await client.hideProfile(profile.id);
      return `Moved ${profile.name} off the desktop`;
    });
  }

  // A second click during a move does nothing: the restart of an older engine takes seconds.
  async function moveWrite(id: string, runWrite: () => Promise<string>) {
    if (movingRef.current.has(id)) return;
    movingRef.current.add(id);
    try {
      notify(await runWrite());
      setProfiles(await client.listProfiles(queryRef.current));
      setCoreOnline(true);
    } catch (error) {
      fail(errorText(error));
    } finally {
      movingRef.current.delete(id);
    }
  }

  // A raise that works shows no toast, because the window covers the list. The token of the click
  // lets the profile window take the front on Wayland (one-window-in-engine 2.4, A2).
  async function raiseWindow(profile: ProfileSummary) {
    try {
      askActivationToken();
      const { raised } = await client.raiseProfile(profile.id);
      if (raised) return;
      const text = `The desktop did not bring the window of ${profile.name} to the front`;
      toasts.show({ key: text, tone: "warn", text });
    } catch (error) {
      fail(errorText(error));
    }
  }

  function onTeamAction(profile: ProfileSummary, action: TeamTileAction) {
    if (action === "checkin") {
      void withReload(() => client.checkinProfile(profile.id), `Checked in ${profile.name}`);
      return;
    }
    setTeamDialog({ profile, action });
  }

  async function moveToTrash(profile: ProfileSummary) {
    await withReload(async () => {
      await client.deleteProfile(profile.id);
      const key = `trashed-${profile.id}`;
      toasts.show({
        key,
        tone: "ok",
        text: `Moved ${profile.name} to the trash`,
        action: {
          label: "Undo",
          onClick: () => {
            toasts.close(key);
            void withReload(() => client.restoreProfile(profile.id), `Restored ${profile.name}`);
          },
        },
      });
    });
  }

  // One profile from the tile or row menu (G3), with the Undo plan of G4.
  function moveOne(profile: ProfileSummary, target: MoveTarget) {
    client.startBatch({ action: "move", profileIds: [profile.id], params: { ...target } }).then(
      (batch) => openBatch(batch, moveUndoPlan([profile])),
      (error: unknown) => fail(errorText(error)),
    );
  }

  // Back up now from the menu. A running profile backs up live (live-backup spec 2.8).
  async function backUp(profile: ProfileSummary) {
    try {
      await client.backUpProfile(profile.id);
      notify(`Backing up ${profile.name}`);
      setProfiles(await client.listProfiles(queryRef.current));
    } catch (error) {
      fail(errorText(error));
    }
  }

  const byId = new Map(shown.map((profile) => [profile.id, profile]));
  function profileOf(id: string): ProfileSummary {
    const profile = byId.get(id);
    if (!profile) throw new Error(`Profile ${id} is not in the shown list`);
    return profile;
  }

  const actions: ProfileActions = {
    onLaunch: (id) => sessionWrite(id, "launching", () => client.launchProfile(id), `Launched ${profileOf(id).name}`),
    onStop: (id) => sessionWrite(id, "idle", () => client.stopProfile(id), `Stopped ${profileOf(id).name}`),
    onShow: (id) => void showOne(profileOf(id)),
    onHide: (id) => void hideOne(profileOf(id)),
    onRaise: (id) => raiseWindow(profileOf(id)),
    onEdit: props.onEditProfile,
    onClone: (id) => withReload(() => client.cloneProfile(id), `Cloned ${profileOf(id).name}`),
    onCheckProxy: props.onCheckProxy,
    onTabProxies: props.onTabProxies,
    onSelfTest: props.onSelfTest,
    onImportCookies: (id) => setCookieDialog({ kind: "import", profileId: id, profileName: profileOf(id).name }),
    onExportCookies: (id) => setCookieDialog({ kind: "export", profileId: id, profileName: profileOf(id).name }),
    onWarmUp: props.onWarmUp,
    onOpenWarmup: props.onOpenWarmup,
    onExport: (id) => props.onExport(profileOf(id)),
    onBackUp: (id) => backUp(profileOf(id)),
    onBackups: (id) => props.onBackups(profileOf(id)),
    // A team profile delete is final (team-sharing 2.5); a local one goes to the trash.
    onDelete: (id) => {
      const profile = profileOf(id);
      if (profile.team) void withReload(() => client.deleteProfile(id), `Deleted ${profile.name}`);
      else void moveToTrash(profile);
    },
    onTeamAction: (id, action) => onTeamAction(profileOf(id), action),
    onMove: (id, target) => moveOne(profileOf(id), target),
  };
  const toggle = (id: string, shift: boolean) => setSelection((current) => toggleSelection(current, id, shift, shownIds));
  const allSelected = shown.length > 0 && selected.length === shown.length;

  const batchChip =
    batches.running > 0 ? (
      <button type="button" className="batch-chip" onClick={batches.reopen}>
        {batches.running === 1 ? "1 batch running" : `${batches.running} batches running`}
      </button>
    ) : null;
  const firstRun = facets.all === 0 && shown.length === 0;
  // facets.running counts every view (D11). A launch of this window adds its profile until the core
  // reports it. A profile that the filter hides has no status here, so it counts until its launch
  // answers.
  const runningCount =
    facets.running +
    Object.entries(optimistic).filter(([id, status]) => status === "launching" && (byId.get(id)?.tileStatus ?? "idle") === "idle")
      .length;
  const title = idFilter
    ? "Profiles with one extension set"
    : query.running
      ? "Running"
      : (groups.find((group) => group.id === query.groupId)?.name ?? "All profiles");

  return (
    <div className="profile-list">
      <section className="list-main">
        {nav.homeView === "trash" ? (
          <TrashView
            onChanged={(text) => {
              notify(text);
              refresh();
            }}
            onError={fail}
          />
        ) : (
          <>
            <header className="list-head">
              <h1 title={title}>{title}</h1>
              <span className="list-count">
                {shown.length === facets.all ? `${facets.all} profiles` : `${shown.length} of ${facets.all}`}
              </span>
              {idFilter ? (
                <Button size="sm" variant="quiet" onClick={clearIdFilter}>
                  Show all profiles
                </Button>
              ) : null}
              {firstRun ? null : (
                <div className="list-actions">
                  <RunningActions
                    running={runningCount}
                    restoreSet={runningControls.restoreSet}
                    stopBusy={runningControls.stopBusy}
                    restoreBusy={runningControls.restoreBusy}
                    onStopAll={runningControls.stopAll}
                    onRestore={runningControls.restore}
                    onDiscard={runningControls.discard}
                  />
                  <ImportMenu
                    label={
                      <>
                        <Icon name="download" />
                        Import
                      </>
                    }
                    onImport={props.onImport}
                    onImportCsv={props.onImportCsv}
                  />
                  <NewProfileButton
                    withIcon
                    onNewProfile={props.onNewProfile}
                    onCreateSeveral={props.onCreateSeveral}
                  />
                </div>
              )}
            </header>
            {selected.length > 0 ? (
              <SelectionBar
                selected={selected}
                shownCount={shown.length}
                groups={groups}
                currentGroupId={query.groupId}
                tags={tags}
                onSelectAll={() => setSelection(selectAll(shownIds))}
                onClear={clearSelection}
                onAssignProxy={() => setAssigning(selected)}
                onWarmUp={props.onWarmUpSelection}
                onStarted={openBatch}
                onError={fail}
                trailing={
                  <>
                    {batchChip}
                    <ViewSwitch view={view} onChange={setView} />
                  </>
                }
              />
            ) : null}
            <div className="list-toolbar-block" hidden={selected.length > 0}>
              <div className="list-toolbar">
                <label className="search">
                  <Icon name="search" />
                  <input
                    type="search"
                    placeholder="Search name, notes, tags, proxy, device"
                    aria-label="Search profiles"
                    value={query.search}
                    onChange={(event) => nav.editQuery({ ...query, search: event.target.value })}
                  />
                </label>
                <FilterMenu query={query} onQuery={changeQuery} facets={facets} statuses={statuses} tags={tags} />
                <label className="filter">
                  <span>Sort</span>
                  <select
                    aria-label="Sort profiles"
                    value={query.sort}
                    onChange={(event) => nav.editQuery({ ...query, sort: event.target.value as ProfileSort })}
                  >
                    {profileSorts.map((entry) => (
                      <option key={entry.value} value={entry.value}>
                        {entry.label}
                      </option>
                    ))}
                  </select>
                </label>
                {selected.length > 0 ? null : batchChip}
                <ViewSwitch view={view} onChange={setView} />
              </div>
              <FilterChips query={query} onQuery={changeQuery} statuses={statuses} tags={tags} />
            </div>
            {firstRun ? (
              <FirstRun
                onNewProfile={props.onNewProfile}
                onImport={props.onImport}
                onImportCsv={props.onImportCsv}
                onCreateSeveral={props.onCreateSeveral}
              />
            ) : shown.length === 0 ? (
              <Empty
                title="No profile matches the filter."
                actions={hasFilters(query) ? <Button onClick={() => changeQuery(clearFilters(query))}>Clear filters</Button> : undefined}
              />
            ) : view === "table" ? (
              <ProfileTable
                profiles={shown}
                selectedIds={shownSelection.ids}
                selecting={selected.length > 0}
                groups={groups}
                currentGroupId={query.groupId}
                sort={query.sort}
                onSort={(sort) => nav.editQuery({ ...query, sort })}
                onToggle={toggle}
                onToggleAll={() => setSelection(allSelected ? emptySelection : selectAll(shownIds))}
                optimistic={optimistic}
                team={team.status}
                {...actions}
              />
            ) : (
              <div className="tile-grid">
                {shown.map((profile) => (
                  <ProfileTile
                    key={profile.id}
                    profile={profile}
                    status={optimistic[profile.id] ?? profile.tileStatus}
                    statusLabel={statusById.get(profile.status)}
                    selected={shownSelection.ids.has(profile.id)}
                    selecting={selected.length > 0}
                    onToggle={toggle}
                    team={team.status}
                    groups={groups}
                    currentGroupId={query.groupId}
                    {...actions}
                  />
                ))}
              </div>
            )}
          </>
        )}
      </section>
      {cookieDialog?.kind === "import" ? (
        <CookieImportDialog
          profileId={cookieDialog.profileId}
          profileName={cookieDialog.profileName}
          onClose={() => setCookieDialog(null)}
        />
      ) : null}
      {cookieDialog?.kind === "export" ? (
        <CookieExportDialog
          profileId={cookieDialog.profileId}
          profileName={cookieDialog.profileName}
          onClose={(started) => {
            setCookieDialog(null);
            if (started) refresh();
          }}
        />
      ) : null}
      {assigning !== null ? (
        <AssignProxyDialog
          profiles={assigning}
          onStarted={(batch) => {
            setAssigning(null);
            openBatch(batch);
          }}
          onClose={() => setAssigning(null)}
        />
      ) : null}
      {teamDialog ? (
        <TeamTileDialog
          profile={teamDialog.profile}
          action={teamDialog.action}
          onClose={() => setTeamDialog(null)}
          onDone={(message) => {
            setTeamDialog(null);
            refresh();
            notify(message);
          }}
        />
      ) : null}
    </div>
  );
}

function onlyProfiles(profiles: ProfileSummary[], ids: readonly string[] | null): ProfileSummary[] {
  if (ids === null) return profiles;
  const wanted = new Set(ids);
  return profiles.filter((profile) => wanted.has(profile.id));
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isLaunchAck(value: unknown): value is LaunchAck {
  return typeof value === "object" && value !== null && "sessionId" in value && Array.isArray((value as LaunchAck).warnings);
}

interface FirstRunProps {
  onNewProfile(): void;
  onImport(): void;
  onImportCsv(): void;
  onCreateSeveral(): void;
}

function FirstRun({ onNewProfile, onImport, onImportCsv, onCreateSeveral }: FirstRunProps) {
  return (
    <Empty
      title="No profiles yet"
      text="A profile is one browser identity. Give it a name, then launch it."
      actions={
        <>
          <NewProfileButton onNewProfile={onNewProfile} onCreateSeveral={onCreateSeveral} />
          <ImportMenu label="Import profiles" onImport={onImport} onImportCsv={onImportCsv} />
        </>
      }
    />
  );
}

interface NewProfileButtonProps {
  withIcon?: boolean;
  onNewProfile(): void;
  onCreateSeveral(): void;
}

// New profile with a menu arrow that holds "Create several" (bulk-actions spec 2.11).
function NewProfileButton({ withIcon = false, onNewProfile, onCreateSeveral }: NewProfileButtonProps) {
  return (
    <span className="split-button">
      <Button variant="primary" onClick={onNewProfile}>
        {withIcon ? <Icon name="plus" /> : null}
        New profile
      </Button>
      <ActionMenu
        label={null}
        ariaLabel="More ways to create"
        variant="primary"
        size="md"
        items={[{ label: "Create several", onSelect: onCreateSeveral }]}
      />
    </span>
  );
}

interface ImportMenuProps {
  label: ReactNode;
  onImport(): void;
  onImportCsv(): void;
}

function ImportMenu({ label, onImport, onImportCsv }: ImportMenuProps) {
  return (
    <ActionMenu
      label={label}
      size="md"
      items={[
        { label: "Profiles from CSV", onSelect: onImportCsv },
        { label: "Profile backup", onSelect: onImport },
      ]}
    />
  );
}
