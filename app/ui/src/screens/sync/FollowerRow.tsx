// One follower of a running sync (window-synchronizer spec 2.8, 2.9 and 2.14): the picture
// of its tab every 2 s, the name, the status chip, the reason and the row buttons. The
// buttons follow the status: Resume and Resync for diverged, Retry and Drop for error,
// Focus for a visible window and Show for a hidden one.

import { useEffect, useState } from "react";
import type { FollowerStatus, ProfileSummary, SyncFollower } from "../../api/types.ts";
import { useCoreClient } from "../../app/CoreClientContext.tsx";
import { Button } from "../../ui/Button.tsx";
import { Icon } from "../../ui/icons.tsx";
import { Chip, type Tone } from "../../ui/layout.tsx";
import { ProfileAvatar } from "../../ui/ProfileAvatar.tsx";

export const PICTURE_REFRESH_MS = 2000;

const statusLabels: Record<FollowerStatus, string> = {
  in_sync: "In sync",
  lagging: "Lagging",
  diverged: "Diverged",
  error: "Error",
};

const statusTones: Record<FollowerStatus, Tone> = {
  in_sync: "ok",
  lagging: "warn",
  diverged: "danger",
  error: "danger",
};

// The reason codes of spec 2.4, 2.5 and 2.8: the problem, then what the person does.
const reasonTexts: Record<string, [string, string]> = {
  target_not_found: ["The element is not on this page", "Fix it by hand, then Resume, or Resync."],
  page_mismatch: ["This follower is on another page", "Resync opens the leader page."],
  page_timeout: ["The page did not load in 30 s", "Resync opens the leader page again."],
  navigation_failed: ["The page failed to load", "Resync opens the leader page again."],
  challenge: ["Captcha on this page", "Solve it, then Resume."],
  focus_lost: ["The text field lost focus", "Click the field, then Resume."],
  tab_missing: ["The new tab did not open", "Open it by hand, then Resume, or Resync."],
  dialog_outcome: ["A dialog got another answer than in the leader", "Fix it by hand, then Resume, or Resync."],
  unsupported_action: ["The leader did a step the sync cannot copy", "Do the step by hand, then Resume."],
  session_stopped: ["The profile stopped", "Retry launches it again."],
  timeout: ["The engine did not answer in time", "Retry opens the leader page again."],
};

export interface FollowerActions {
  resync(id: string): void;
  resumeFollower(id: string): void;
  drop(id: string): void;
  focus(id: string): void;
  show(id: string): void;
}

export interface FollowerRowProps {
  follower: SyncFollower;
  profile: ProfileSummary | null;
  busy: boolean;
  actions: FollowerActions;
}

export function FollowerRow({ follower, profile, busy, actions }: FollowerRowProps) {
  const id = follower.profileId;
  const [first, second] = reasonLines(follower);
  const problem = follower.status === "diverged" || follower.status === "error";
  return (
    <li className="sync-row" aria-label={follower.name}>
      <FollowerPicture follower={follower} />
      <div className="sync-row-who">
        <ProfileAvatar id={id} name={follower.name} color={profile?.color ?? null} size="sm" />
        <span className="sync-person">
          <span className="sync-person-name">{follower.name}</span>
          {profile ? (
            <span className="sync-person-device">
              {profile.device.os}, Chrome {profile.device.chromeVersion}
            </span>
          ) : null}
          <span className="sync-picker-chips">
            <Chip tone={statusTones[follower.status]}>{statusLabels[follower.status]}</Chip>
            {follower.display === "hidden" ? <Chip>Hidden</Chip> : null}
          </span>
        </span>
      </div>
      <div className="sync-row-reason">
        <span className={problem ? "sync-reason sync-reason-problem" : "sync-reason"}>{first}</span>
        <span className="sync-note">{second}</span>
      </div>
      <div className="sync-row-actions">
        {follower.status !== "error" ? (
          follower.display === "hidden" ? (
            <Button size="sm" disabled={busy} onClick={() => actions.show(id)}>
              <Icon name="eye" />
              Show
            </Button>
          ) : (
            <Button size="sm" disabled={busy} onClick={() => actions.focus(id)}>
              Focus
            </Button>
          )
        ) : null}
        {follower.status === "diverged" ? (
          <>
            <Button size="sm" disabled={busy} onClick={() => actions.resumeFollower(id)}>
              Resume
            </Button>
            <Button size="sm" disabled={busy} onClick={() => actions.resync(id)}>
              Resync
            </Button>
          </>
        ) : null}
        {follower.status === "error" ? (
          <Button size="sm" disabled={busy} onClick={() => actions.resync(id)}>
            Retry
          </Button>
        ) : null}
        <Button size="sm" variant="quiet" disabled={busy} onClick={() => actions.drop(id)}>
          Drop
        </Button>
      </div>
    </li>
  );
}

function reasonLines(follower: SyncFollower): [string, string] {
  if (follower.status === "diverged" || follower.status === "error") {
    const known = follower.reason === null ? undefined : reasonTexts[follower.reason];
    const first = known?.[0] ?? follower.reason ?? "Unknown problem";
    const fix = follower.status === "error" ? "Retry opens the leader page again, or Drop." : "Resync opens the leader page.";
    return [first, follower.detail ?? known?.[1] ?? fix];
  }
  const last = follower.detail ?? (follower.lastAction ? `Last action: ${follower.lastAction.kind}` : "No action yet");
  if (follower.status === "lagging") return [behind(follower), last];
  return [last, waiting(follower.queued)];
}

function behind(follower: SyncFollower): string {
  if (follower.lagMs < 1000) return waiting(follower.queued);
  return `${(follower.lagMs / 1000).toFixed(1)} s behind, ${waiting(follower.queued)}`;
}

function waiting(queued: number): string {
  return queued === 1 ? "1 action waiting" : `${queued} actions waiting`;
}

// The picture URL changes every 2 s, so the img loads a new screenshot (D13). A follower
// in error has no running tab, so it shows a placeholder.
function FollowerPicture({ follower }: { follower: SyncFollower }) {
  const client = useCoreClient();
  const [stamp, setStamp] = useState(() => Date.now());
  const [failed, setFailed] = useState(false);
  const live = follower.status !== "error";

  useEffect(() => {
    if (!live) return;
    const timer = setInterval(() => {
      setStamp(Date.now());
      setFailed(false);
    }, PICTURE_REFRESH_MS);
    return () => clearInterval(timer);
  }, [live]);

  if (!live || failed) return <div className="sync-picture sync-picture-none">No picture</div>;
  return (
    <img
      className="sync-picture"
      src={client.syncPictureUrl(follower.profileId, stamp)}
      alt={`Picture of ${follower.name}`}
      onError={() => setFailed(true)}
    />
  );
}
