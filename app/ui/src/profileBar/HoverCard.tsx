// The card of a tab after a 400 ms hover, in the pop page (one-window-in-engine 2.8): the group,
// the proxy with its latency, the device and the switch shortcut of tabs 1 to 9.

import type { Ref } from "react";
import type { ProfileSummary } from "../api/types.ts";
import { chromeLabel } from "../app/formatDevice.ts";
import { recoveringText } from "../app/formatLease.ts";
import { ProfileAvatar } from "../ui/ProfileAvatar.tsx";

export interface HoverCardProps {
  profile: ProfileSummary;
  // The 1-based number of the tab in the bar.
  position: number;
  ref?: Ref<HTMLDivElement>;
}

export function HoverCard({ profile, position, ref }: HoverCardProps) {
  const rows: [string, string][] = [
    ["Group", profile.groupName ?? "No group"],
    ["Proxy", proxyText(profile)],
    ["Device", `${profile.device.os}, ${chromeLabel(profile.device.chromeVersion, profile.engine)}`],
  ];
  if (position <= 9) rows.push(["Switch", `Ctrl+Alt+${position}`]);
  return (
    <div ref={ref} className="pbar-pop pbar-card" role="tooltip">
      <div className="pbar-card-head">
        <ProfileAvatar id={profile.id} name={profile.name} color={profile.color} size="sm" />
        <span className="pbar-card-name">{profile.name}</span>
      </div>
      <dl className="pbar-card-rows">
        {rows.map(([label, value]) => (
          <div key={label} className="pbar-card-row">
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function proxyText(profile: ProfileSummary): string {
  if (profile.proxyState === "none") return "No proxy";
  if (profile.proxyState === "recovering") return recoveringText(profile.proxyNextAttemptAt);
  const country = profile.exitCountry ?? "Unknown country";
  return profile.proxyLatencyMs === null ? country : `${country}, ${profile.proxyLatencyMs} ms`;
}
