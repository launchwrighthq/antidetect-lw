// The Sync setup (window-synchronizer spec 2.14, board sync-setup.svg). The person picks a
// running visible leader, checks the followers, sets the delay range and the display of
// stopped followers, then starts. The draft opens with the last setup (D17).

import { useState } from "react";
import type { LaunchDisplay, ProfileSummary, StartSyncRequest, SyncSetup as SetupDto } from "../../api/types.ts";
import { Button } from "../../ui/Button.tsx";
import { Field, FieldGroup } from "../../ui/controls.tsx";
import { Icon } from "../../ui/icons.tsx";
import { Banner, Chip } from "../../ui/layout.tsx";
import { SearchSelect } from "../../ui/SearchSelect.tsx";
import { FollowerPicker, MAX_FOLLOWERS, formFactorClash } from "./FollowerPicker.tsx";

export interface SyncSetupProps {
  setup: SetupDto;
  profiles: ProfileSummary[];
  busy: boolean;
  error: string | null;
  // The last sync was stopped by the person.
  stopped: boolean;
  onStart(request: StartSyncRequest): void;
}

export function SyncSetup({ setup, profiles, busy, error, stopped, onStart }: SyncSetupProps) {
  const [leaderId, setLeaderId] = useState<string | null>(setup.leaderId);
  const [followerIds, setFollowerIds] = useState<string[]>(setup.followerIds);
  const [minMs, setMinMs] = useState(String(setup.jitter.minMs));
  const [maxMs, setMaxMs] = useState(String(setup.jitter.maxMs));
  const [launchDisplay, setLaunchDisplay] = useState<LaunchDisplay>(setup.launchDisplay);

  const leaders = profiles.filter((profile) => profile.tileStatus === "running" && profile.display === "visible");
  const leader = profiles.find((profile) => profile.id === leaderId) ?? null;
  const candidates = profiles.filter((profile) => profile.id !== leaderId);
  const chosen = candidates
    .filter((profile) => followerIds.includes(profile.id) && !formFactorClash(leader, profile))
    .map((profile) => profile.id);
  const errors = delayErrors(minMs, maxMs);
  const ready = leader !== null && chosen.length > 0 && errors.min === null && errors.max === null && !busy;

  function toggle(id: string) {
    setFollowerIds((ids) => (ids.includes(id) ? ids.filter((entry) => entry !== id) : [...ids, id]));
  }

  function start() {
    if (leader === null) return;
    onStart({
      leaderId: leader.id,
      followerIds: chosen,
      jitter: { minMs: Number(minMs), maxMs: Number(maxMs) },
      launchDisplay,
    });
  }

  return (
    <>
      <header className="page-head">
        <div className="page-head-text">
          <h1>Sync windows</h1>
          <p>What you do in the leader window repeats in each follower, each with its own timing.</p>
        </div>
      </header>
      {error ? <Banner tone="danger">{error}</Banner> : null}
      {stopped && !error ? <Banner tone="ok">The sync stopped. Every profile keeps running.</Banner> : null}
      <div className="sync-setup">
        <div className="sync-setup-form">
          <FieldGroup label="Leader" hint="A running profile in a visible window.">
            <SearchSelect<ProfileSummary>
              search={(query) => leaders.filter((profile) => profile.name.toLowerCase().includes(query.toLowerCase()))}
              itemKey={(profile) => profile.id}
              renderItem={(profile) => profileLine(profile)}
              onPick={(profile) => setLeaderId(profile.id)}
              selectedKey={leaderId}
              trigger={<span className="search-select-label">{leader ? profileLine(leader) : "Pick a leader"}</span>}
              triggerLabel="Leader"
              searchLabel="Search running profiles"
              searchPlaceholder="Search running profiles"
              listLabel="Running visible profiles"
              emptyText="No profile runs in a visible window."
            />
          </FieldGroup>
          <FollowerPicker
            profiles={candidates}
            selected={chosen}
            leader={leader}
            launchDisplay={launchDisplay}
            onToggle={toggle}
          />
          <div className="sync-setup-row">
            <DelayFields minMs={minMs} maxMs={maxMs} errors={errors} onMin={setMinMs} onMax={setMaxMs} />
            <Field label="Launch stopped followers" hint="Hidden followers show as pictures on this screen.">
              <select
                className="sync-display"
                value={launchDisplay}
                onChange={(event) => setLaunchDisplay(event.target.value as LaunchDisplay)}
              >
                <option value="hidden">Hidden</option>
                <option value="visible">Visible</option>
              </select>
            </Field>
          </div>
          <div className="actions">
            <Button variant="primary" disabled={!ready} onClick={start}>
              <Icon name="sync" />
              Start sync
            </Button>
          </div>
        </div>
        <aside className="sync-aside" aria-label="Before you start">
          <h3>Before you start</h3>
          <ul>
            <AsideLine text="Password typing is not mirrored." />
            <AsideLine text="A follower that meets a captcha stops and waits for you." />
            <AsideLine text="A site still sees the same steps in each account." />
            <AsideLine text="Agent tools cannot click in sync profiles." />
            <AsideLine text={`A sync holds at most ${MAX_FOLLOWERS} followers.`} />
          </ul>
        </aside>
      </div>
    </>
  );
}

function AsideLine({ text }: { text: string }) {
  return (
    <li>
      <Icon name="info" />
      {text}
    </li>
  );
}

// The delay range of spec 2.7: minimum 0 to 10,000 ms, maximum from the minimum to 30,000 ms.
export const LOCKSTEP_MS = 200;
const MIN_LIMIT_MS = 10_000;
const MAX_LIMIT_MS = 30_000;

interface DelayErrors {
  min: string | null;
  max: string | null;
}

function delayErrors(minText: string, maxText: string): DelayErrors {
  const min = Number(minText);
  const max = Number(maxText);
  const minOk = minText.trim() !== "" && Number.isInteger(min) && min >= 0 && min <= MIN_LIMIT_MS;
  const maxOk = maxText.trim() !== "" && Number.isInteger(max) && max <= MAX_LIMIT_MS && (!minOk || max >= min);
  return {
    min: minOk ? null : "The minimum is 0 to 10,000 ms.",
    max: maxOk ? null : "The maximum is the minimum to 30,000 ms.",
  };
}

interface DelayFieldsProps {
  minMs: string;
  maxMs: string;
  errors: DelayErrors;
  onMin(value: string): void;
  onMax(value: string): void;
}

function DelayFields({ minMs, maxMs, errors, onMin, onMax }: DelayFieldsProps) {
  const lockstep = errors.max === null && Number(maxMs) < LOCKSTEP_MS;
  return (
    <FieldGroup
      label="Delay per action"
      hint="Each follower waits a random time in this range before each action."
      error={errors.min ?? errors.max}
    >
      <div className="sync-delay">
        <span className="with-unit">
          <input
            type="number"
            className="input-num"
            aria-label="Minimum delay"
            min={0}
            max={MIN_LIMIT_MS}
            value={minMs}
            aria-invalid={errors.min !== null}
            onChange={(event) => onMin(event.target.value)}
          />
          <span className="unit">ms</span>
        </span>
        <span className="unit">to</span>
        <span className="with-unit">
          <input
            type="number"
            className="input-num"
            aria-label="Maximum delay"
            min={0}
            max={MAX_LIMIT_MS}
            value={maxMs}
            aria-invalid={errors.max !== null}
            onChange={(event) => onMax(event.target.value)}
          />
          <span className="unit">ms</span>
        </span>
        {lockstep ? <Chip tone="warn">Lockstep</Chip> : null}
      </div>
      {lockstep ? (
        <span className="sync-lockstep">Followers act at nearly the same time. Sites can link the accounts.</span>
      ) : null}
    </FieldGroup>
  );
}

export function profileLine(profile: ProfileSummary): string {
  return `${profile.name}, ${profile.device.os}, Chrome ${profile.device.chromeVersion}`;
}
