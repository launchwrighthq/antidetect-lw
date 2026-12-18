// The Sync screen (window-synchronizer spec 2.14, R2). It polls GET /api/sync once per
// second while it shows and picks the view: the setup with no sync, the run while one
// starts, runs or pauses, and the ended notice after the leader stopped. A refused
// control shows the core message in a danger banner.

import { useCallback, useEffect, useState } from "react";
import type { ProfileSummary, StartSyncRequest, SyncState } from "../api/types.ts";
import { useCoreClient } from "../app/CoreClientContext.tsx";
import { HelpPanel } from "../app/HelpPanel.tsx";
import { toError } from "../app/useAsync.ts";
import { Button } from "../ui/Button.tsx";
import { Banner } from "../ui/layout.tsx";
import { SyncRun, type SyncControl } from "./sync/SyncRun.tsx";
import { SyncSetup } from "./sync/SyncSetup.tsx";
import "./sync/sync.css";

export const SYNC_POLL_MS = 1000;
// The profile list changes less often than the sync state: every fifth poll.
const PROFILE_POLL_EVERY = 5;

export function SyncScreen() {
  const client = useCoreClient();
  const [sync, setSync] = useState<SyncState | null>(null);
  const [profiles, setProfiles] = useState<ProfileSummary[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [dismissedEnd, setDismissedEnd] = useState<string | null>(null);

  const poll = useCallback(
    async (withProfiles: boolean) => {
      try {
        const [next, list] = await Promise.all([client.getSync(), withProfiles ? client.listProfiles() : null]);
        setSync(next);
        if (list) setProfiles(list);
        setLoadError(null);
      } catch (error) {
        setLoadError(toError(error).message);
      }
    },
    [client],
  );

  useEffect(() => {
    let tick = 0;
    void poll(true);
    const timer = setInterval(() => {
      tick += 1;
      void poll(tick % PROFILE_POLL_EVERY === 0);
    }, SYNC_POLL_MS);
    return () => clearInterval(timer);
  }, [poll]);

  async function run(action: () => Promise<SyncState>) {
    setBusy(true);
    setActionError(null);
    try {
      setSync(await action());
      void poll(true);
    } catch (error) {
      setActionError(toError(error).message);
    } finally {
      setBusy(false);
    }
  }

  const control: SyncControl = {
    pause: () => run(() => client.pauseSync()),
    resume: () => run(() => client.resumeSync()),
    stop: () => run(() => client.stopSync()),
    add: (id) => run(() => client.addSyncFollower(id)),
    drop: (id) => run(() => client.dropSyncFollower(id)),
    resync: (id) => run(() => client.resyncSyncFollower(id)),
    resumeFollower: (id) => run(() => client.resumeSyncFollower(id)),
    focus: (id) => runVoid(() => client.focusProfile(id)),
    show: (id) => runVoid(() => client.showProfile(id)),
  };

  async function runVoid(action: () => Promise<unknown>) {
    setActionError(null);
    try {
      await action();
      void poll(true);
    } catch (error) {
      setActionError(toError(error).message);
    }
  }

  const errorBanner = actionError ?? loadError;
  return (
    <div className="page sync-screen">
      {sync === null ? (
        errorBanner ? <Banner tone="danger">{errorBanner}</Banner> : <p className="muted">Loading the sync</p>
      ) : sync.state !== "idle" ? (
        <SyncRun sync={sync} profiles={profiles} busy={busy} error={errorBanner} control={control} />
      ) : sync.ended?.reason === "leader_stopped" && dismissedEnd !== sync.ended.at ? (
        <EndedNotice onNewSync={() => setDismissedEnd(sync.ended?.at ?? null)} />
      ) : (
        <SyncSetup
          setup={sync.setup}
          profiles={profiles}
          busy={busy}
          error={errorBanner}
          stopped={sync.ended?.reason === "stopped"}
          onStart={(request: StartSyncRequest) => run(() => client.startSync(request))}
        />
      )}
      <HelpPanel topic="sync" />
    </div>
  );
}

function EndedNotice({ onNewSync }: { onNewSync(): void }) {
  return (
    <section className="sync-ended">
      <h1>Sync</h1>
      <Banner tone="danger">
        <span className="sync-banner-row">
          The sync ended: the leader stopped. Followers keep running.
          <Button size="sm" onClick={onNewSync}>
            New sync
          </Button>
        </span>
      </Banner>
      <p className="sync-note">The setup opens with the same leader and followers.</p>
    </section>
  );
}
