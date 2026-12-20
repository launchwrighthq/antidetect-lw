// One tab of the profile bar (one-window spec 2.4, D3). The state decides the mark at the left:
// a spinner while launching, the red warning icon when the profile stopped by itself, else the
// avatar. The cross stops a running profile and removes a stopped tab. A press on the tab, but
// not on its cross, can start a drag.

import type { PointerEvent } from "react";
import type { ProfileBarTab } from "@antidetect/contracts";
import { profileColor } from "@antidetect/contracts";
import type { ProfileSummary } from "../api/types.ts";
import { Flag } from "../ui/Flag.tsx";
import { Icon } from "../ui/icons.tsx";
import { ProfileAvatar } from "../ui/ProfileAvatar.tsx";
import { Spinner } from "../ui/Spinner.tsx";
import { AgentMark } from "./AgentMark.tsx";
import { TAB_WIDE_MIN } from "./tabFit.ts";

export interface BarTabProps {
  tab: ProfileBarTab;
  profile: ProfileSummary | undefined;
  active: boolean;
  // null on a vertical strip, where the row takes the strip width.
  width: number | null;
  // The CSS transform of a lifted tab, from its drop place to the pointer. Undefined when the tab
  // is not lifted.
  lift?: string;
  onPress(event: PointerEvent<HTMLElement>, tab: ProfileBarTab): void;
  onSelect(tab: ProfileBarTab): void;
  onClose(tab: ProfileBarTab): void;
  onHoverStart(id: string, element: HTMLElement): void;
  onHoverEnd(): void;
}

export function BarTab(props: BarTabProps) {
  const { tab, profile, active, width, lift, onSelect, onClose, onHoverStart, onHoverEnd } = props;
  const name = profile?.name ?? tab.id;
  const wide = width === null || width >= TAB_WIDE_MIN;
  const stopped = tab.state === "stopped";
  const classes = ["pbar-tab"];
  if (active) classes.push("pbar-tab-active");
  if (stopped) classes.push("pbar-tab-stopped");
  if (lift !== undefined) classes.push("pbar-tab-lifted");

  return (
    <div
      className={classes.join(" ")}
      data-state={tab.state}
      style={{ width: width ?? undefined, transform: lift }}
      onPointerDown={(event) => props.onPress(event, tab)}
      onMouseEnter={(event) => onHoverStart(tab.id, event.currentTarget)}
      onMouseLeave={onHoverEnd}
    >
      {active ? (
        <span className="pbar-tab-line" style={{ backgroundColor: profileColor(tab.id, profile?.color ?? null) }} />
      ) : null}
      <button
        type="button"
        role="tab"
        aria-selected={active}
        aria-label={name}
        className="pbar-tab-main"
        title={stopped ? `${name} stopped. Click to launch it again.` : undefined}
        onClick={() => onSelect(tab)}
      >
        <TabMark tab={tab} profile={profile} />
        <span className="pbar-tab-name">{name}</span>
        {wide && profile?.cdp ? <AgentMark /> : null}
        {wide && profile?.exitCountry ? <Flag country={profile.exitCountry} /> : null}
      </button>
      <button
        type="button"
        className="pbar-tab-close"
        aria-label={stopped ? `Remove ${name}` : `Stop ${name}`}
        title={stopped ? "Remove the tab" : "Stop the profile"}
        onClick={() => onClose(tab)}
      >
        <Icon name="close" size={12} />
      </button>
    </div>
  );
}

function TabMark({ tab, profile }: { tab: ProfileBarTab; profile: ProfileSummary | undefined }) {
  if (tab.state === "launching") {
    return (
      <span className="pbar-tab-mark" role="img" aria-label="Launching">
        <Spinner size={12} />
      </span>
    );
  }
  if (tab.state === "stopped") {
    return (
      <span className="pbar-tab-mark pbar-tab-warn" role="img" aria-label="Stopped">
        <Icon name="warn" />
      </span>
    );
  }
  return (
    <span className="pbar-tab-mark">
      <ProfileAvatar id={tab.id} name={profile?.name ?? tab.id} color={profile?.color ?? null} size="sm" />
    </span>
  );
}
