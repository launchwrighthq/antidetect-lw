// The follower list of the Sync setup (window-synchronizer spec 2.14): one checkbox row per
// profile with the avatar, the name, the device line and the status chip. A profile of
// another form factor than the leader is disabled with the reason (D4). The list holds
// at most 20 checked followers (D21).

import type { LaunchDisplay, ProfileSummary } from "../../api/types.ts";
import { Chip } from "../../ui/layout.tsx";
import { ProfileAvatar } from "../../ui/ProfileAvatar.tsx";

export const MAX_FOLLOWERS = 20;

export function formFactorClash(leader: ProfileSummary | null, profile: ProfileSummary): boolean {
  return leader !== null && leader.device.formFactor !== profile.device.formFactor;
}

export interface FollowerPickerProps {
  profiles: ProfileSummary[];
  selected: string[];
  leader: ProfileSummary | null;
  launchDisplay: LaunchDisplay;
  onToggle(id: string): void;
}

export function FollowerPicker({ profiles, selected, leader, launchDisplay, onToggle }: FollowerPickerProps) {
  const full = selected.length >= MAX_FOLLOWERS;
  return (
    <fieldset className="sync-followers">
      <legend className="sync-followers-head">
        <span className="field-label">Followers</span>
        <span className="field-hint">{`${selected.length} of ${MAX_FOLLOWERS} selected`}</span>
      </legend>
      {profiles.length === 0 ? <p className="sync-note">No other profile exists yet.</p> : null}
      <ul className="sync-picker" aria-label="Followers">
        {profiles.map((profile) => {
          const clash = formFactorClash(leader, profile);
          const checked = selected.includes(profile.id);
          return (
            <li key={profile.id} className="sync-picker-row" data-disabled={clash}>
              <label>
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={clash || (full && !checked)}
                  onChange={() => onToggle(profile.id)}
                />
                <ProfileAvatar id={profile.id} name={profile.name} color={profile.color} size="sm" />
                <span className="sync-person">
                  <span className="sync-person-name">{profile.name}</span>
                  <span className="sync-person-device">
                    {profile.device.os}, Chrome {profile.device.chromeVersion}
                  </span>
                </span>
              </label>
              <span className="sync-picker-chips">
                <Chip tone={profile.tileStatus === "running" ? "ok" : "neutral"}>{profile.tileStatus}</Chip>
                {profile.tileStatus === "running" && profile.display === "hidden" ? <Chip>Hidden</Chip> : null}
              </span>
              <RowNote clash={clash} checked={checked} profile={profile} leader={leader} launchDisplay={launchDisplay} />
            </li>
          );
        })}
      </ul>
    </fieldset>
  );
}

function RowNote(props: {
  clash: boolean;
  checked: boolean;
  profile: ProfileSummary;
  leader: ProfileSummary | null;
  launchDisplay: LaunchDisplay;
}) {
  const { clash, checked, profile, leader, launchDisplay } = props;
  if (clash && leader) {
    const kind = profile.device.formFactor === "mobile" ? "Phone profile" : "Desktop profile";
    const leaderKind = leader.device.formFactor === "mobile" ? "a phone" : "a desktop";
    return <span className="sync-row-note" data-tone="danger">{`${kind}: the leader is ${leaderKind}`}</span>;
  }
  if (checked && profile.tileStatus !== "running") {
    return (
      <span className="sync-row-note">{launchDisplay === "hidden" ? "Launches hidden" : "Launches in a window"}</span>
    );
  }
  return <span className="sync-row-note" />;
}
