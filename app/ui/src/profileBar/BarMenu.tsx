// The menu at the end of the bar, in the pop page (one-window-in-engine 2.8, 2.12, 2.14, 2.15):
// Open home, Stop all, Use separate windows, Dock side, then the running profiles outside the
// tabs. These are the profiles on the hidden display, in a window sync, and on an engine that
// cannot join One window.

import { useState, type Ref } from "react";
import { ONE_WINDOW_ENGINE_RELEASE, PROFILE_BAR_DOCKS, type ProfileBarDock } from "@antidetect/contracts";
import type { ProfileSummary } from "../api/types.ts";
import { Icon } from "../ui/icons.tsx";
import { ProfileAvatar } from "../ui/ProfileAvatar.tsx";
import { AgentMark } from "./AgentMark.tsx";

const DOCK_LABELS: Record<ProfileBarDock, string> = { bottom: "Bottom", top: "Top", left: "Left", right: "Right" };

export interface BarMenuProps {
  hiddenIds: readonly string[];
  syncIds: readonly string[];
  needsEngine: readonly string[];
  dock: ProfileBarDock;
  profiles: ReadonlyMap<string, ProfileSummary>;
  onOpenHome(): void;
  onStopAll(): void;
  onSeparateWindows(): void;
  onDock(side: ProfileBarDock): void;
  ref?: Ref<HTMLDivElement>;
}

export function BarMenu(props: BarMenuProps) {
  const { dock, profiles } = props;
  const [docking, setDocking] = useState(false);
  return (
    <div ref={props.ref} className="pbar-pop pbar-menu" role="menu" aria-label="Bar menu">
      <button type="button" role="menuitem" className="menu-item pbar-row" onClick={props.onOpenHome}>
        Open home
      </button>
      <button type="button" role="menuitem" className="menu-item pbar-row" onClick={props.onStopAll}>
        <span className="pbar-row-icon">
          <Icon name="stop" />
        </span>
        Stop all
      </button>
      <button type="button" role="menuitem" className="menu-item pbar-row" onClick={props.onSeparateWindows}>
        Use separate windows
      </button>
      <hr className="menu-line" />
      <button
        type="button"
        role="menuitem"
        className="menu-item pbar-row"
        aria-haspopup="menu"
        aria-expanded={docking}
        onClick={() => setDocking(!docking)}
      >
        <span className="pbar-row-name">Dock side</span>
        <span className="pbar-row-value">{DOCK_LABELS[dock]}</span>
      </button>
      {docking ? (
        <div role="group" aria-label="Dock side" className="pbar-dock-sides">
          {PROFILE_BAR_DOCKS.map((side) => (
            <button
              key={side}
              type="button"
              role="menuitemradio"
              aria-checked={side === dock}
              className="menu-item pbar-row"
              onClick={() => props.onDock(side)}
            >
              <span className="pbar-row-icon">{side === dock ? <Icon name="check" /> : null}</span>
              {DOCK_LABELS[side]}
            </button>
          ))}
        </div>
      ) : null}
      <ProfileSection label="On the hidden display" ids={props.hiddenIds} profiles={profiles} />
      <ProfileSection label="In window sync" ids={props.syncIds} profiles={profiles} />
      <ProfileSection
        label="Needs a newer engine"
        note={`These profiles stay separate windows. One window needs the engine release ${ONE_WINDOW_ENGINE_RELEASE} or a later one.`}
        ids={props.needsEngine}
        profiles={profiles}
      />
    </div>
  );
}

interface ProfileSectionProps {
  label: string;
  note?: string;
  ids: readonly string[];
  profiles: ReadonlyMap<string, ProfileSummary>;
}

function ProfileSection({ label, note, ids, profiles }: ProfileSectionProps) {
  if (ids.length === 0) return null;
  return (
    <section className="pbar-hidden" aria-label={label}>
      <hr className="menu-line" />
      <p className="pbar-pop-note">{label}</p>
      <ul>
        {ids.map((id) => (
          <ProfileRow key={id} id={id} profile={profiles.get(id)} />
        ))}
      </ul>
      {note === undefined ? null : <p className="pbar-pop-note">{note}</p>}
    </section>
  );
}

function ProfileRow({ id, profile }: { id: string; profile: ProfileSummary | undefined }) {
  const name = profile?.name ?? id;
  return (
    <li className="pbar-hidden-row">
      <ProfileAvatar id={id} name={name} color={profile?.color ?? null} size="sm" />
      <span className="pbar-row-name">{name}</span>
      {profile?.cdp ? <AgentMark /> : null}
    </li>
  );
}
