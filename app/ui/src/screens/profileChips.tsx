// The chip tones, the state chip, the proxy chip text and the locale flag that the tile and the table row share
// (home-layout spec 2.3 and 2.5).

import { localeById } from "@antidetect/contracts";
import type { ProfileSummary, ProxyState, TileStatus } from "../api/types.ts";
import type { ScoreBand } from "../app/formatDevice.ts";
import { recoveringText } from "../app/formatLease.ts";
import { matchLocale } from "../app/localeMatch.ts";
import { LocaleBadge } from "../components/LocaleBadge.tsx";
import { Chip, ChipButton, type Tone } from "../ui/layout.tsx";

// Green is for running only: a launch in progress is yellow.
export const statusTones: Record<TileStatus, Tone> = {
  idle: "neutral",
  launching: "warn",
  running: "ok",
  paused: "warn",
};

export interface StateChipProps {
  profile: ProfileSummary;
  // The live status to show, which may be the optimistic one of the list.
  status: TileStatus;
  onRaise(id: string): void;
}

// A running profile with a window raises it on a click. A hidden profile has no window, and its
// Show action restarts it in one.
export function StateChip({ profile, status, onRaise }: StateChipProps) {
  const text = <span className="chip-text">{status}</span>;
  if (status !== "running" || profile.display === "hidden") {
    return (
      <Chip tone={statusTones[status]} title={status}>
        {text}
      </Chip>
    );
  }
  return (
    <ChipButton
      tone={statusTones[status]}
      title="Bring the window to the front"
      label={`${status}, bring the window of ${profile.name} to the front`}
      onClick={() => onRaise(profile.id)}
    >
      {text}
    </ChipButton>
  );
}

export const proxyTones: Record<ProxyState, Tone> = {
  ok: "ok",
  warn: "warn",
  fail: "danger",
  unchecked: "neutral",
  none: "warn",
  recovering: "warn",
};

export const bandTones: Record<ScoreBand, Tone> = {
  high: "ok",
  medium: "warn",
  low: "danger",
  none: "neutral",
};

// The proxy chip (spec section 2.3, R23). A checked proxy reads its exit country
// and latency, "US 182 ms"; a failed check reads "US proxy failed" in the danger
// tone; a proxy with no check yet reads "proxy, not checked". A recovering lease reads
// "Recovering, next try 14:32".
export function proxyChipText(
  state: ProxyState,
  exitCountry: string | null,
  latencyMs: number | null,
  nextAttemptAt: string | null = null,
): string {
  const country = exitCountry ?? "";
  switch (state) {
    case "ok":
    case "warn":
      return join(country, latencyMs !== null ? `${latencyMs} ms` : "checked");
    case "fail":
      return join(country, "proxy failed");
    case "unchecked":
      return "proxy, not checked";
    case "none":
      return "no proxy";
    case "recovering":
      return recoveringText(nextAttemptAt);
  }
}

// The locale flag and the proxy match mark (spec D41). Only a passed check
// (ok or warn) gives an exit country to compare.
export function ProfileLocale({ profile }: { profile: ProfileSummary }) {
  const locale = profile.locale === null ? null : localeById(profile.locale);
  if (locale === null) return null;
  const checked = profile.proxyState === "ok" || profile.proxyState === "warn";
  const match = matchLocale(locale, profile.proxyState !== "none", checked ? profile.exitCountry : null);
  return <LocaleBadge locale={locale} match={match} />;
}

function join(country: string, label: string): string {
  return country.length > 0 ? `${country} ${label}` : label;
}
