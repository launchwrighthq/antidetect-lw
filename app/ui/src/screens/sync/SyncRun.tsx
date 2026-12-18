// A starting, running or paused sync (window-synchronizer spec 2.9, boards sync-running.svg
// and sync-states.svg): the run controls, the Arrange menu, the banners for paused,
// lockstep, password and placement, the follower rows, Add follower and Send text.

import { useEffect, useRef, useState, type ReactNode } from "react";
import type { ArrangeLayout, ArrangeResult, ProfileSummary, SyncRunState, SyncState } from "../../api/types.ts";
import { useCoreClient } from "../../app/CoreClientContext.tsx";
import { toError } from "../../app/useAsync.ts";
import { Button } from "../../ui/Button.tsx";
import { Icon } from "../../ui/icons.tsx";
import { Banner, Chip, type Tone } from "../../ui/layout.tsx";
import { SearchSelect } from "../../ui/SearchSelect.tsx";
import { FollowerRow, type FollowerActions } from "./FollowerRow.tsx";
import { MAX_FOLLOWERS, formFactorClash } from "./FollowerPicker.tsx";
import { SendText } from "./SendText.tsx";
import { LOCKSTEP_MS, profileLine } from "./SyncSetup.tsx";

export interface SyncControl extends FollowerActions {
  pause(): void;
  resume(): void;
  stop(): void;
  add(id: string): void;
}

export interface SyncRunProps {
  sync: SyncState;
  profiles: ProfileSummary[];
  busy: boolean;
  error: string | null;
  control: SyncControl;
}

const stateTones: Record<SyncRunState, Tone> = { idle: "neutral", starting: "neutral", running: "ok", paused: "warn" };

export function SyncRun({ sync, profiles, busy, error, control }: SyncRunProps) {
  const [arrangeNote, setArrangeNote] = useState<string | null>(null);
  const { jitter } = sync.setup;
  const needsYou = sync.followers.filter((f) => f.status === "diverged" || f.status === "error").length;
  const byId = new Map(profiles.map((profile) => [profile.id, profile]));
  const paused = sync.state === "paused";

  return (
    <>
      <header className="sync-run-head">
        <div className="sync-run-title">
          <h1>Sync</h1>
          <Chip tone={stateTones[sync.state]}>{sync.state}</Chip>
          <span className="sync-note">
            {`Leader: ${sync.leader?.name ?? "none"}, delay ${ms(jitter.minMs)} to ${ms(jitter.maxMs)} ms per action`}
          </span>
        </div>
        <div className="actions" role="group" aria-label="Sync controls">
          {paused ? null : <ArrangeMenu disabled={busy} onArranged={setArrangeNote} />}
          {paused ? (
            <Button variant="primary" disabled={busy} onClick={control.resume}>
              <Icon name="play" />
              Resume
            </Button>
          ) : (
            <Button disabled={busy || sync.state === "starting"} onClick={control.pause}>
              Pause
            </Button>
          )}
          <Button variant="danger" disabled={busy} onClick={control.stop}>
            <Icon name="stop" />
            Stop
          </Button>
        </div>
      </header>
      {error ? <Banner tone="danger">{error}</Banner> : null}
      {paused ? (
        <div className="sync-stack">
          <Banner tone="warn">Sync paused. What you do in the leader is not mirrored.</Banner>
          <p className="sync-note">Resume checks that each follower is on the leader&apos;s page first.</p>
        </div>
      ) : null}
      {jitter.maxMs < LOCKSTEP_MS ? (
        <Banner tone="warn">
          <span className="sync-banner-row sync-banner-start">
            <Chip tone="warn">Lockstep</Chip>
            Followers act at nearly the same time. Sites can link the accounts.
          </span>
        </Banner>
      ) : null}
      {sync.passwordNoticeAt ? (
        <InfoBanner>Password typing is not mirrored. Type each follower&apos;s password in its own window.</InfoBanner>
      ) : null}
      {arrangeNote ? <InfoBanner>{arrangeNote}</InfoBanner> : null}
      <div className="sync-run">
        <section className="sync-run-followers" aria-label="Followers">
          <div className="sync-followers-head">
            <h2>Followers</h2>
            <span className="field-hint">
              {`${sync.followers.length} follower${sync.followers.length === 1 ? "" : "s"}, ${needsYou} need${needsYou === 1 ? "s" : ""} you`}
            </span>
          </div>
          <ul className="sync-rows">
            {sync.followers.map((follower) => (
              <FollowerRow
                key={follower.profileId}
                follower={follower}
                profile={byId.get(follower.profileId) ?? null}
                busy={busy}
                actions={control}
              />
            ))}
          </ul>
          <AddFollower sync={sync} profiles={profiles} disabled={busy} onAdd={control.add} />
        </section>
        <SendText followers={sync.followers} />
      </div>
    </>
  );
}

function InfoBanner({ children }: { children: ReactNode }) {
  return (
    <div className="sync-info">
      <Banner tone="warn">{children}</Banner>
    </div>
  );
}

function ArrangeMenu({ disabled, onArranged }: { disabled: boolean; onArranged(note: string | null): void }) {
  const client = useCoreClient();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onDown(event: MouseEvent) {
      if (!ref.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  async function arrange(layout: ArrangeLayout) {
    setOpen(false);
    try {
      onArranged(arrangeText(await client.arrangeSync(layout)));
    } catch (error) {
      onArranged(`Arrange failed: ${toError(error).message}`);
    }
  }

  return (
    <div className="menu-anchor" ref={ref}>
      <Button disabled={disabled} aria-expanded={open} onClick={() => setOpen((value) => !value)}>
        Arrange
        <Icon name="chevron" />
      </Button>
      {open ? (
        <div className="menu sync-arrange" role="menu">
          <ArrangeItem label="Grid" help="Equal cells, leader first" onClick={() => void arrange("grid")} />
          <ArrangeItem label="Leader left" help="Leader on the left half" onClick={() => void arrange("leader-left")} />
        </div>
      ) : null}
    </div>
  );
}

function ArrangeItem({ label, help, onClick }: { label: string; help: string; onClick(): void }) {
  return (
    <button type="button" role="menuitem" className="menu-item sync-arrange-item" onClick={onClick}>
      <span className="sync-arrange-label">{label}</span>
      <span className="sync-note">{help}</span>
    </button>
  );
}

// sized under positioned means a window stayed larger than its cell and overlaps another.
export function arrangeText(result: ArrangeResult): string | null {
  if (result.notice === "placement_unsupported") {
    return "This desktop does not let apps place windows. Windows were resized.";
  }
  if (result.sized < result.positioned) {
    return "Some windows cannot shrink to their place and overlap. Arrange fewer visible windows, or pick the other layout.";
  }
  return null;
}

function AddFollower(props: { sync: SyncState; profiles: ProfileSummary[]; disabled: boolean; onAdd(id: string): void }) {
  const { sync, profiles, disabled, onAdd } = props;
  const taken = new Set([sync.leader?.profileId, ...sync.followers.map((f) => f.profileId)]);
  const leader = profiles.find((profile) => profile.id === sync.leader?.profileId) ?? null;
  const options = profiles.filter((profile) => !taken.has(profile.id) && !formFactorClash(leader, profile));
  if (disabled || sync.followers.length >= MAX_FOLLOWERS) {
    return (
      <div className="actions">
        <Button disabled>
          <Icon name="plus" />
          Add follower
        </Button>
      </div>
    );
  }
  return (
    <div className="sync-add">
      <SearchSelect<ProfileSummary>
        search={(query) => options.filter((profile) => profile.name.toLowerCase().includes(query.toLowerCase()))}
        itemKey={(profile) => profile.id}
        renderItem={(profile) => profileLine(profile)}
        onPick={(profile) => onAdd(profile.id)}
        selectedKey={null}
        trigger={
          <span className="sync-add-trigger">
            <Icon name="plus" />
            Add follower
          </span>
        }
        triggerLabel="Add follower"
        searchLabel="Search profiles"
        searchPlaceholder="Search profiles"
        listLabel="Profiles to add"
        emptyText="No other profile of this form factor."
      />
    </div>
  );
}

function ms(value: number): string {
  return value.toLocaleString("en-US");
}
