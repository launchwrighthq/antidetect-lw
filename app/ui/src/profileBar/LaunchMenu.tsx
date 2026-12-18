// The launch menu of the + button, in the pop page (one-window-in-engine 2.8, D8): the stopped
// profiles, last used first, with a search field. It shows 8 rows at most and counts the rest.

import { useState, type Ref } from "react";
import type { ProfileSummary } from "../api/types.ts";
import { Flag } from "../ui/Flag.tsx";
import { ProfileAvatar } from "../ui/ProfileAvatar.tsx";

export const LAUNCH_MENU_ROWS = 8;

export interface LaunchMenuProps {
  profiles: readonly ProfileSummary[];
  onLaunch(id: string): void;
  ref?: Ref<HTMLDivElement>;
}

export function LaunchMenu({ profiles, onLaunch, ref }: LaunchMenuProps) {
  const [search, setSearch] = useState("");
  const matches = stoppedProfiles(profiles, search);
  const rows = matches.slice(0, LAUNCH_MENU_ROWS);
  const rest = matches.length - rows.length;

  return (
    <div ref={ref} className="pbar-pop pbar-launch" role="menu" aria-label="Launch a profile">
      <div className="pbar-launch-search">
        <input
          aria-label="Search stopped profiles"
          placeholder="Search stopped profiles"
          value={search}
          autoFocus
          onChange={(event) => setSearch(event.target.value)}
        />
      </div>
      {rows.map((profile) => (
        <button key={profile.id} type="button" role="menuitem" className="menu-item pbar-row" onClick={() => onLaunch(profile.id)}>
          <ProfileAvatar id={profile.id} name={profile.name} color={profile.color} size="sm" />
          <span className="pbar-row-name">{profile.name}</span>
          <Flag country={profile.exitCountry} />
        </button>
      ))}
      {rows.length === 0 ? <p className="pbar-pop-note">No stopped profile matches.</p> : null}
      {rest > 0 ? <p className="pbar-pop-note pbar-pop-foot">{`${rest} more in the app`}</p> : null}
    </div>
  );
}

// Idle profiles whose name holds the search, newest launch first, then by name.
export function stoppedProfiles(profiles: readonly ProfileSummary[], search: string): ProfileSummary[] {
  const needle = search.trim().toLowerCase();
  return profiles
    .filter((profile) => profile.tileStatus === "idle" && profile.name.toLowerCase().includes(needle))
    .sort((a, b) => (b.lastLaunchedAt ?? "").localeCompare(a.lastLaunchedAt ?? "") || a.name.localeCompare(b.name));
}
