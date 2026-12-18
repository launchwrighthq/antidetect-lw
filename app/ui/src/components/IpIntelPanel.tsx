// What the free public IP lookups say about the proxy exit (spec D42): the
// place, the network, the connection type, the VPN, proxy, Tor and hosting
// flags, and which lookups answered. A residential or mobile exit with no flag
// set looks like a normal user. A data center exit or a set flag is a warning.

import type { IpIntel } from "../api/types.ts";
import { countryName } from "../app/countries.ts";
import { formatGeo } from "../app/geo.ts";
import { Flag } from "../ui/Flag.tsx";
import { Chip, type Tone } from "../ui/layout.tsx";

const CONNECTIONS: Record<IpIntel["connection"], { label: string; tone: Tone }> = {
  residential: { label: "Residential", tone: "ok" },
  mobile: { label: "Mobile", tone: "ok" },
  datacenter: { label: "Data center", tone: "warn" },
  unknown: { label: "Connection unknown", tone: "neutral" },
};

type FlagKey = "vpn" | "proxy" | "tor" | "hosting";

// The free lookups answer proxy for a proxy, a VPN and Tor together, and
// leave vpn and tor null. A VPN or Tor chip shows only when a lookup
// answered it, so no chip says "unknown" for a value that the proxy chip holds.
const RISK_FLAGS: { key: FlagKey; label: string; tone: Tone; hideUnknown: boolean }[] = [
  { key: "proxy", label: "Proxy, VPN or Tor", tone: "warn", hideUnknown: false },
  { key: "vpn", label: "VPN", tone: "warn", hideUnknown: true },
  { key: "tor", label: "Tor", tone: "danger", hideUnknown: true },
  { key: "hosting", label: "Hosting", tone: "warn", hideUnknown: false },
];

// The intel inside a check result. showIp is false when the check result
// around it already shows the exit IP.
export function IpIntelDetails({ intel, showIp }: { intel: IpIntel; showIp: boolean }) {
  const connection = CONNECTIONS[intel.connection];
  return (
    <div className="intel" aria-label="Exit IP details">
      <div className="intel-head">
        <Flag country={intel.country} />
        <span className="intel-country">{intel.country ? countryName(intel.country) : "Country unknown"}</span>
        <Chip tone={connection.tone}>{connection.label}</Chip>
      </div>
      <dl className="check-grid">
        {showIp ? <IntelItem label="Exit IP" value={intel.ip} mono /> : null}
        <IntelItem label="Region" value={intel.region} />
        <IntelItem label="City" value={intel.city} />
        <IntelItem label="ISP" value={intel.isp} />
        <IntelItem label="Organization" value={intel.org} />
        <IntelItem label="ASN" value={intel.asn} mono />
        {intel.geo ? <IntelItem label="Coordinates" value={formatGeo(intel.geo)} mono /> : null}
      </dl>
      <div className="intel-flags">
        {RISK_FLAGS.filter((flag) => !(flag.hideUnknown && intel[flag.key] === null)).map((flag) => (
          <RiskChip key={flag.key} label={flag.label} value={intel[flag.key]} yesTone={flag.tone} />
        ))}
      </div>
      <IntelSources sources={intel.sources} />
    </div>
  );
}

// The stored intel of the last check, shown before a new check runs.
export function SavedIntelCard({ intel }: { intel: IpIntel }) {
  return (
    <div className="check-result" role="status">
      <div className="check-head">
        <Chip>Last check</Chip>
        <span className="field-hint">{formatCheckedAt(intel.checkedAt)}</span>
      </div>
      <IpIntelDetails intel={intel} showIp />
    </div>
  );
}

function IntelItem({ label, value, mono }: { label: string; value: string | null; mono?: boolean }) {
  return (
    <div className="check-item">
      <dt>{label}</dt>
      <dd className={mono && value ? "mono" : value ? undefined : "muted"}>{value ?? "unknown"}</dd>
    </div>
  );
}

function RiskChip({ label, value, yesTone }: { label: string; value: boolean | null; yesTone: Tone }) {
  if (value === null) return <Chip tone="neutral">{`${label} unknown`}</Chip>;
  return <Chip tone={value ? yesTone : "ok"}>{`${label} ${value ? "yes" : "no"}`}</Chip>;
}

function IntelSources({ sources }: { sources: IpIntel["sources"] }) {
  const answered = sources.filter((source) => source.ok).map((source) => source.name);
  const failed = sources.filter((source) => !source.ok);
  return (
    <p className="intel-sources">
      <span>Answered: {answered.length > 0 ? answered.join(", ") : "none"}.</span>
      {failed.length > 0 ? (
        <span className="intel-sources-failed">
          {" "}
          Failed:{" "}
          {failed.map((source) => (source.note ? `${source.name} (${source.note})` : source.name)).join(", ")}.
        </span>
      ) : null}
    </p>
  );
}

function formatCheckedAt(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" });
}
