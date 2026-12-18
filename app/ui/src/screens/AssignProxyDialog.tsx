// The Assign proxies dialog (bulk-actions spec 2.7, D11, D21, board assign-proxy.svg).
// It parses every line before Confirm, lists the first 10 pairs in the shown tile
// order, warns about a shared exit and starts one assignProxy batch.

import { useState } from "react";
import { ACCEPTED_FORMATS, PROXY_ASSIGN_MODES, type ProxyAssignMode } from "@antidetect/contracts";
import type { BatchDto, LeaseProvider, ProfileSummary, ProviderEndpoint } from "../api/types.ts";
import { leaseProviders } from "../api/types.ts";
import { useCoreClient } from "../app/CoreClientContext.tsx";
import { ProxyCountryField } from "../components/ProxyCountryField.tsx";
import { ProviderImport } from "../components/ProviderImport.tsx";
import { Button } from "../ui/Button.tsx";
import { Dialog } from "../ui/Dialog.tsx";
import { Field, Segmented } from "../ui/controls.tsx";
import { Banner } from "../ui/layout.tsx";
import {
  applyPassword,
  endpointLine,
  lineLabel,
  pairProfiles,
  parseLines,
  sharedExits,
  unusedLineCount,
  type Pair,
  type ParsedLines,
} from "./assignProxy.ts";
import "./bulkDialogs.css";

export interface AssignProxyDialogProps {
  profiles: ProfileSummary[];
  onStarted(batch: BatchDto): void;
  onClose(): void;
}

const MODE_LABELS: Record<ProxyAssignMode, string> = {
  each: "One each",
  roundRobin: "Round robin",
  shared: "One shared",
  provider: "Provider lease",
  none: "Remove proxy",
};

const PAIRS_SHOWN = 10;

interface ProviderLease {
  provider: LeaseProvider;
  country: string;
  lifetimeMinutes: string;
}

export function AssignProxyDialog({ profiles, onStarted, onClose }: AssignProxyDialogProps) {
  const client = useCoreClient();
  const [mode, setMode] = useState<ProxyAssignMode>("each");
  const [listText, setListText] = useState("");
  const [sharedText, setSharedText] = useState("");
  const [imported, setImported] = useState<ReadonlySet<string>>(new Set());
  const [importPassword, setImportPassword] = useState("");
  const [lease, setLease] = useState<ProviderLease>({ provider: "iproyal", country: "", lifetimeMinutes: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const listMode = mode === "each" || mode === "roundRobin";
  const parsed = parseLines(mode === "shared" ? sharedText : listText);
  const pairs = pairsFor(mode, profiles, parsed);
  const blocked = blockReason(mode, profiles.length, parsed, lease);

  function addEndpoint(endpoint: ProviderEndpoint) {
    const line = endpointLine(endpoint);
    setListText((text) => (text.trim().length === 0 ? line : `${text.replace(/\s+$/, "")}\n${line}`));
    setImported((set) => new Set([...set, line]));
  }

  async function confirm() {
    setError(null);
    setBusy(true);
    try {
      const params = batchParams(mode, parsed, lease, (line) =>
        imported.has(line) ? applyPassword(line, importPassword) : line,
      );
      onStarted(await client.startBatch({ action: "assignProxy", profileIds: profiles.map((p) => p.id), params }));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      wide
      title={`Proxies for ${profiles.length} profiles`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={busy || blocked !== null} onClick={confirm}>
            {mode === "none" ? `Remove proxy from ${profiles.length}` : `Assign ${profiles.length} ${profiles.length === 1 ? "proxy" : "proxies"}`}
          </Button>
        </>
      }
    >
      <Segmented
        ariaLabel="Proxy mode"
        options={PROXY_ASSIGN_MODES.map((value) => ({ value, label: MODE_LABELS[value] }))}
        value={mode}
        onChange={(next) => setMode(next as ProxyAssignMode)}
      />
      {listMode ? (
        <>
          <Field label="Proxy lines" hint={`${ACCEPTED_FORMATS}. A line with no scheme is HTTP.`}>
            <textarea
              aria-label="Proxy lines"
              className="mono"
              rows={8}
              value={listText}
              onChange={(event) => setListText(event.target.value)}
            />
          </Field>
          <p className="field-hint">{countLabel(parsed.lines.length + parsed.badLineNumbers.length)}</p>
          <ProviderImport onPick={addEndpoint} />
          {imported.size > 0 ? (
            <Field label="Password for imported lines" hint="The provider list gives no password. This one applies to every imported line.">
              <input
                aria-label="Password for imported lines"
                type="password"
                value={importPassword}
                onChange={(event) => setImportPassword(event.target.value)}
              />
            </Field>
          ) : null}
        </>
      ) : null}
      {mode === "shared" ? (
        <Field label="Proxy line" hint="Every profile gets this endpoint, each in its own proxy row.">
          <input aria-label="Proxy line" className="mono" value={sharedText} onChange={(event) => setSharedText(event.target.value)} />
        </Field>
      ) : null}
      {mode === "provider" ? <LeaseFields lease={lease} onChange={setLease} /> : null}
      {mode === "none" ? <p>Every selected profile loses its proxy.</p> : null}
      {blocked ? <Banner tone="danger">{blocked}</Banner> : null}
      <PairList pairs={pairs} />
      {listMode && unusedLineCount(profiles.length, parsed.lines.length) > 0 ? (
        <p className="field-hint">{unusedLabel(unusedLineCount(profiles.length, parsed.lines.length))}</p>
      ) : null}
      <SharedExitWarning pairs={pairs} />
      <p className="field-hint">Passwords go to the keychain of this computer. The batch keeps no line.</p>
      {error ? <Banner tone="danger">{error}</Banner> : null}
    </Dialog>
  );
}

function pairsFor(mode: ProxyAssignMode, profiles: ProfileSummary[], parsed: ParsedLines): Pair<ProfileSummary>[] {
  if (parsed.badLineNumbers.length > 0) return [];
  if (mode === "each" || mode === "roundRobin") return pairProfiles(mode, profiles, parsed.lines);
  const line = parsed.lines[0];
  return mode === "shared" && line ? profiles.map((profile) => ({ profile, line })) : [];
}

function blockReason(mode: ProxyAssignMode, profileCount: number, parsed: ParsedLines, lease: ProviderLease): string | null {
  if (mode === "none") return null;
  if (mode === "provider") return lease.country === "" ? "Pick a lease country." : null;
  if (parsed.badLineNumbers.length > 0) return badLinesLabel(parsed.badLineNumbers);
  if (parsed.lines.length === 0) return mode === "shared" ? "Paste one proxy line." : "Paste one proxy per line.";
  if (mode === "shared" && parsed.lines.length > 1) return "One shared takes one proxy line.";
  if (mode === "each" && parsed.lines.length < profileCount) {
    return `${parsed.lines.length} of ${profileCount} profiles get a line. One each needs ${profileCount} lines.`;
  }
  return null;
}

function batchParams(
  mode: ProxyAssignMode,
  parsed: ParsedLines,
  lease: ProviderLease,
  lineText: (line: string) => string,
): Record<string, unknown> {
  switch (mode) {
    case "each":
    case "roundRobin":
      return { mode, lines: parsed.lines.map((line) => lineText(line.text)) };
    case "shared":
      return { mode, line: parsed.lines[0]!.text };
    case "provider": {
      const minutes = Number(lease.lifetimeMinutes);
      return {
        mode,
        provider: lease.provider,
        country: lease.country,
        ...(lease.lifetimeMinutes.trim() !== "" && minutes > 0 ? { lifetimeMinutes: minutes } : {}),
      };
    }
    case "none":
      return { mode };
  }
}

function LeaseFields({ lease, onChange }: { lease: ProviderLease; onChange(next: ProviderLease): void }) {
  return (
    <div className="grid-2">
      <Field label="Provider" hint="Every profile gets its own lease.">
        <select
          aria-label="Lease provider"
          value={lease.provider}
          onChange={(event) => onChange({ ...lease, provider: event.target.value as LeaseProvider })}
        >
          {leaseProviders.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
      </Field>
      <ProxyCountryField
        label="Lease country"
        ariaLabel="Lease country"
        value={lease.country}
        onChange={(country) => onChange({ ...lease, country })}
        query={{ provider: lease.provider }}
        allowAny={false}
      />
      <Field label="Lease lifetime" hint="Minutes. Empty keeps the provider default.">
        <input
          aria-label="Lease lifetime minutes"
          type="number"
          min={1}
          value={lease.lifetimeMinutes}
          onChange={(event) => onChange({ ...lease, lifetimeMinutes: event.target.value })}
        />
      </Field>
    </div>
  );
}

function PairList({ pairs }: { pairs: Pair<ProfileSummary>[] }) {
  if (pairs.length === 0) return null;
  return (
    <section aria-label="Who gets which proxy">
      <h3>Who gets which proxy</h3>
      <ol className="pair-list">
        {pairs.slice(0, PAIRS_SHOWN).map(({ profile, line }) => (
          <li key={profile.id}>
            <span>{profile.name}</span> <span className="mono">{lineLabel(line)}</span>
          </li>
        ))}
      </ol>
      {pairs.length > PAIRS_SHOWN ? <p className="field-hint">{`${pairs.length - PAIRS_SHOWN} more`}</p> : null}
    </section>
  );
}

function SharedExitWarning({ pairs }: { pairs: Pair<ProfileSummary>[] }) {
  const shared = sharedExits(pairs);
  if (shared.length === 0) return null;
  return (
    <Banner tone="warn">
      {shared.map(({ endpoint, profiles }) => (
        <span key={endpoint} className="shared-exit">
          {`One exit serves ${profiles.length} profiles: ${endpoint}. `}
        </span>
      ))}
      Many profiles behind one IP form a cluster that a site can link.
    </Banner>
  );
}

function countLabel(count: number): string {
  return count === 1 ? "1 line" : `${count} lines`;
}

function unusedLabel(count: number): string {
  return count === 1 ? "1 line stays unused." : `${count} lines stay unused.`;
}

function badLinesLabel(numbers: number[]): string {
  if (numbers.length === 1) return `Line ${numbers[0]} does not parse.`;
  return `Lines ${numbers.slice(0, -1).join(", ")} and ${numbers[numbers.length - 1]} do not parse.`;
}
