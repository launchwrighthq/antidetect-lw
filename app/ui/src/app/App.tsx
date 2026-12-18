// The app shell (spec section 2.6). It holds the sidebar, the one navigation, the active main view,
// the status bar of the machine checks (hardware-leaks spec 2.9) and the overlays. The profile list is
// the home view; Devices, Proxy (proxy screen spec 2.2), Extensions, Solvers (captcha-solvers spec
// 2.10), Sync (window-synchronizer spec 2.14) and Settings are sections; the editor replaces the
// main view; the proxy check, the self-test, the import, the export and the backups open as
// dialogs, and so do the warm-up dialog and its progress panel. The CSV import and Create several
// dialogs start a batch, and the home screen then opens the batch panel (bulk-actions spec 2.6).
// The CoreClient comes in as a prop so a test drives the whole app with a mock daemon. In a team,
// the Activity section joins the sidebar (team-sharing spec 2.15). A profile in the tray of the
// desktop shell opens its editor (useShellOpenProfile.ts). "Proxy for this tab" in a browser opens the
// tab proxies over whatever the window shows, so no form loses its input (useTabProxyRequests.ts). One ToastProvider at the root shows every
// toast of the window (home-layout spec 2.7).

import { useState } from "react";
import type { CoreClient } from "../api/client.ts";
import type { BatchDto, ProfileSummary } from "../api/types.ts";
import type { HomeQuery } from "../screens/profileFilter.ts";
import { CoreClientProvider } from "./CoreClientContext.tsx";
import { StatusBar } from "./StatusBar.tsx";
import { Sidebar } from "./Sidebar.tsx";
import { useProfilesNav } from "./useProfilesNav.ts";
import { raiseAppWindow } from "./shellWindow.ts";
import { useShellOpenProfile } from "./useShellOpenProfile.ts";
import { useTabProxyRequests } from "./useTabProxyRequests.ts";
import { Dialog } from "../ui/Dialog.tsx";
import { ToastProvider, useToasts } from "../ui/ToastProvider.tsx";
import { ProfileList } from "../screens/ProfileList.tsx";
import { ProfileEditor } from "../screens/ProfileEditor.tsx";
import { DevicePicker } from "../screens/DevicePicker.tsx";
import { ProxyEditor } from "../screens/ProxyEditor.tsx";
import { ProxyScreen, type ProxyTab } from "../screens/Proxy.tsx";
import { SelfTestPanel } from "../screens/SelfTestPanel.tsx";
import { Settings } from "../screens/Settings.tsx";
import { SyncScreen } from "../screens/SyncScreen.tsx";
import { ImportDialog } from "../screens/ImportDialog.tsx";
import { Extensions } from "../screens/Extensions.tsx";
import { Solvers } from "../screens/Solvers.tsx";
import { WarmupDialog } from "../screens/WarmupDialog.tsx";
import { WarmupPanel } from "../screens/WarmupPanel.tsx";
import { CsvImportDialog } from "../screens/CsvImportDialog.tsx";
import { CreateSeveralDialog } from "../screens/CreateSeveralDialog.tsx";
import { ExportDialog } from "../screens/ExportDialog.tsx";
import { BackupsDialog } from "../screens/BackupsDialog.tsx";
import { TabProxiesDialog, type TabFocus } from "../screens/TabProxiesDialog.tsx";

import { Activity } from "../screens/Activity.tsx";
import { inTeam, TeamProvider, useTeam } from "../screens/team/TeamContext.tsx";

export type MainView = "profiles" | "devices" | "proxy" | "extensions" | "solvers" | "sync" | "activity" | "settings";

interface Editing {
  profileId: string | null;
  // The group of a new profile (marketplace spec 2.8).
  groupId: string | null;
}

type Overlay =
  | { kind: "none" }
  | { kind: "proxy"; profileId: string }
  | { kind: "self-test"; profileId: string }
  | { kind: "import" }
  | { kind: "warmup"; profileIds: string[] }
  | { kind: "warmup-panel"; planId: string; profileId?: string }
  | { kind: "csv" }
  | { kind: "createSeveral"; groupId: string | null }
  | { kind: "export"; profileId: string; profileName: string; running: boolean }
  | { kind: "backups"; profileId: string; profileName: string };

export interface AppProps {
  client: CoreClient;
}

export function App({ client }: AppProps) {
  return (
    <ToastProvider>
      <CoreClientProvider client={client}>
        <TeamProvider>
          <Shell />
        </TeamProvider>
      </CoreClientProvider>
    </ToastProvider>
  );
}

function Shell() {
  const [view, setView] = useState<MainView>("profiles");
  const [proxyTab, setProxyTab] = useState<ProxyTab>("config");
  const [editing, setEditing] = useState<Editing | null>(null);
  const [overlay, setOverlay] = useState<Overlay>({ kind: "none" });
  const [tabProxies, setTabProxies] = useState<{ profileId: string; focus: TabFocus | null } | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const team = useTeam();
  const toasts = useToasts();
  const teamOn = inTeam(team.status);
  // The Activity place leaves with the team; its screen then falls back to the profiles.
  const shown: MainView = view === "activity" && !teamOn ? "profiles" : view;
  // The home shows only these profiles after "Show profiles" (extensions spec 2.12).
  const [homeProfileIds, setHomeProfileIds] = useState<string[] | null>(null);

  const [openBatchId, setOpenBatchId] = useState<string | null>(null);
  const nav = useProfilesNav(reloadToken);

  function showProfiles(profileIds: string[]) {
    setEditing(null);
    setHomeProfileIds(profileIds);
    setView("profiles");
    nav.showProfiles(nav.query);
  }

  function navigate(next: MainView) {
    setEditing(null);
    setHomeProfileIds(null);
    setView(next);
    if (next === "profiles") nav.showProfiles(nav.query);
  }

  // A filter in the sidebar opens the profile list with it, from any section.
  function filterProfiles(query: HomeQuery) {
    openHome();
    nav.showProfiles(query);
  }

  function openTrash() {
    openHome();
    nav.showTrash();
  }

  function openHome() {
    setEditing(null);
    setHomeProfileIds(null);
    setView("profiles");
  }

  // A new profile and Create several take the group selected in the rail (marketplace spec 2.8).
  const railGroupId = nav.homeView === "profiles" ? nav.query.groupId : null;

  function openEditor(profileId: string | null) {
    setEditing({ profileId, groupId: profileId === null ? railGroupId : null });
  }

  useShellOpenProfile((profileId) => {
    setHomeProfileIds(null);
    openEditor(profileId);
  });

  useTabProxyRequests(({ profileId, tab, seq, activationToken }) => {
    setTabProxies({ profileId, focus: { tab, seq } });
    raiseAppWindow(activationToken);
  });

  function closeEditor(reload: boolean) {
    setEditing(null);
    setView("profiles");
    if (reload) setReloadToken((token) => token + 1);
  }

  function editorSaved(summary: ProfileSummary) {
    const created = editing?.profileId === null;
    toasts.show({ tone: "ok", text: `${created ? "Created" : "Saved"} ${summary.name}` });
    closeEditor(true);
  }

  function closeOverlay(reload: boolean) {
    setOverlay({ kind: "none" });
    if (reload) setReloadToken((token) => token + 1);
  }

  function batchStarted(batch: BatchDto) {
    setOverlay({ kind: "none" });
    setEditing(null);
    setView("profiles");
    setOpenBatchId(batch.id);
  }

  const openCsv = () => setOverlay({ kind: "csv" });
  const openCreateSeveral = () => setOverlay({ kind: "createSeveral", groupId: railGroupId });

  return (
    <div className="app">
      <Sidebar
        view={shown}
        inTeam={teamOn}
        nav={nav}
        pinned={editing !== null || homeProfileIds !== null}
        onNavigate={navigate}
        onFilter={filterProfiles}
        onTrash={openTrash}
      />
      <main className="main">
        {editing ? (
          <ProfileEditor
            profileId={editing.profileId}
            groupId={editing.groupId}
            onSaved={editorSaved}
            onCancel={closeEditor}
            onShowProfiles={showProfiles}
            onOpenLibrary={() => navigate("extensions")}
          />
        ) : shown === "profiles" ? (
          <ProfileList
            nav={nav}
            reloadToken={reloadToken}
            openBatchId={openBatchId}
            onOpenBatchShown={() => setOpenBatchId(null)}
            onNewProfile={() => openEditor(null)}
            onImport={() => setOverlay({ kind: "import" })}
            onImportCsv={openCsv}
            onCreateSeveral={openCreateSeveral}
            onEditProfile={(id) => openEditor(id)}
            onCheckProxy={(id) => setOverlay({ kind: "proxy", profileId: id })}
            onTabProxies={(id) => setTabProxies({ profileId: id, focus: null })}
            onSelfTest={(id) => setOverlay({ kind: "self-test", profileId: id })}
            profileIds={homeProfileIds}
            onClearProfileIds={() => setHomeProfileIds(null)}
            onWarmUp={(id) => setOverlay({ kind: "warmup", profileIds: [id] })}
            onWarmUpSelection={(ids) => setOverlay({ kind: "warmup", profileIds: ids })}
            onOpenWarmup={(planId, profileId) => setOverlay({ kind: "warmup-panel", planId, profileId })}
            onExport={(profile) =>
              setOverlay({ kind: "export", profileId: profile.id, profileName: profile.name, running: profile.tileStatus !== "idle" })
            }
            onBackups={(profile) => setOverlay({ kind: "backups", profileId: profile.id, profileName: profile.name })}
          />
        ) : shown === "devices" ? (
          <DevicePicker />
        ) : shown === "proxy" ? (
          <ProxyScreen tab={proxyTab} onTabChange={setProxyTab} />
        ) : shown === "extensions" ? (
          <Extensions onShowProfiles={showProfiles} />
        ) : shown === "solvers" ? (
          <Solvers />
        ) : shown === "sync" ? (
          <SyncScreen />
        ) : shown === "activity" ? (
          <Activity />
        ) : (
          <Settings />
        )}
      </main>
      <StatusBar />

      {overlay.kind === "proxy" ? (
        <Dialog title="Proxy" wide onClose={() => closeOverlay(false)}>
          <ProxyEditor
            profileId={overlay.profileId}
            onSaved={(summary) => {
              toasts.show({ tone: "ok", text: `Saved the proxy of ${summary.name}` });
              closeOverlay(true);
            }}
            onCancel={() => closeOverlay(false)}
          />
        </Dialog>
      ) : null}
      {overlay.kind === "self-test" ? (
        <Dialog title="Self-test" wide onClose={() => closeOverlay(false)}>
          <SelfTestPanel profileId={overlay.profileId} />
        </Dialog>
      ) : null}
      {overlay.kind === "warmup" ? (
        <WarmupDialog
          profileIds={overlay.profileIds}
          onClose={() => closeOverlay(false)}
          onStarted={(plan) => {
            setOverlay({ kind: "warmup-panel", planId: plan.id });
            setReloadToken((token) => token + 1);
          }}
        />
      ) : null}
      {overlay.kind === "warmup-panel" ? (
        <WarmupPanel planId={overlay.planId} profileId={overlay.profileId} onClose={() => closeOverlay(true)} />
      ) : null}
      {overlay.kind === "import" ? (
        <Dialog title="Import profile" wide onClose={() => closeOverlay(false)}>
          <ImportDialog onImported={() => closeOverlay(true)} onCancel={() => closeOverlay(false)} />
        </Dialog>
      ) : null}
      {overlay.kind === "csv" ? (
        <Dialog title="Profiles from CSV" wide onClose={() => closeOverlay(false)}>
          <CsvImportDialog onStarted={batchStarted} onCancel={() => closeOverlay(false)} />
        </Dialog>
      ) : null}
      {overlay.kind === "createSeveral" ? (
        <Dialog title="Create several" onClose={() => closeOverlay(false)}>
          <CreateSeveralDialog groupId={overlay.groupId} onStarted={batchStarted} onCancel={() => closeOverlay(false)} />
        </Dialog>
      ) : null}
      {overlay.kind === "export" ? (
        <ExportDialog
          profileId={overlay.profileId}
          profileName={overlay.profileName}
          running={overlay.running}
          onStarted={() => setReloadToken((token) => token + 1)}
          onClose={() => closeOverlay(true)}
        />
      ) : null}
      {overlay.kind === "backups" ? (
        <BackupsDialog
          profileId={overlay.profileId}
          profileName={overlay.profileName}
          onClose={() => closeOverlay(true)}
        />
      ) : null}
      {tabProxies !== null ? (
        <TabProxiesDialog
          key={tabProxies.profileId}
          profileId={tabProxies.profileId}
          focus={tabProxies.focus}
          onClose={() => setTabProxies(null)}
        />
      ) : null}
    </div>
  );
}
