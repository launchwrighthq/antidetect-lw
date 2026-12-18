// The proxy check button and its result panel (spec section 2.5, D42). An
// unchanged saved proxy runs the per-profile check, which reads the stored
// password. A draft with edits runs the check on the form values. Before a new
// check, an unchanged saved proxy shows the IP details of its last check.

import { useState } from "react";
import type { ProxyCheckResult, ProxyInput, ProxyRecord } from "../api/types.ts";
import { useCoreClient } from "../app/CoreClientContext.tsx";
import { matchesSavedProxy, proxyForSave } from "../app/proxyDraft.ts";
import { Button } from "../ui/Button.tsx";
import { Chip } from "../ui/layout.tsx";
import { IpIntelDetails, SavedIntelCard } from "./IpIntelPanel.tsx";

export interface ProxyCheckProps {
  value: ProxyInput;
  saved: ProxyRecord | null;
  profileId: string | null;
  result: ProxyCheckResult | null;
  onResult(result: ProxyCheckResult | null): void;
}

export function ProxyCheck({ value, saved, profileId, result, onResult }: ProxyCheckProps) {
  const client = useCoreClient();
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const useStored = profileId !== null && matchesSavedProxy(value, saved);
  const missingPassword = !useStored && saved?.credentialSet === true && !value.password;

  async function runCheck() {
    setError(null);
    onResult(null);
    setChecking(true);
    try {
      onResult(
        useStored && profileId !== null
          ? await client.checkProfileProxy(profileId)
          : await client.checkProxy(proxyForSave(value) as ProxyInput),
      );
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setChecking(false);
    }
  }

  return (
    <div className="proxy-check">
      <div className="proxy-check-bar">
        <Button onClick={runCheck} disabled={checking || value.host.trim().length === 0}>
          {checking ? "Checking" : "Check proxy"}
        </Button>
        <span className="field-hint">
          {useStored
            ? "Checks the saved proxy with its saved password."
            : missingPassword
              ? "Checks the unsaved values. The saved password is not sent, so type it to check them."
              : "Checks the values in the form. Nothing is saved."}
        </span>
      </div>
      {error ? (
        <div className="check-result check-fail" role="alert">
          <div className="check-head">
            <Chip tone="danger">Check failed</Chip>
          </div>
          <p className="check-note">{error}</p>
        </div>
      ) : null}
      {result ? <CheckResultPanel result={result} /> : null}
      {!result && !checking && !error && useStored && saved?.lastIntel ? (
        <SavedIntelCard intel={saved.lastIntel} />
      ) : null}
    </div>
  );
}

export function CheckResultPanel({ result }: { result: ProxyCheckResult }) {
  if (!result.reachable) {
    return (
      <div className="check-result check-fail" role="status">
        <div className="check-head">
          <Chip tone="danger">Unreachable</Chip>
        </div>
        <p className="check-note">
          {result.error ?? "The proxy did not answer. Check the host, the port, the type and the credentials."}
        </p>
      </div>
    );
  }
  const intel = result.intel ?? null;
  return (
    <div className="check-result" role="status">
      <div className="check-head">
        <Chip tone="ok">Reachable</Chip>
      </div>
      <dl className="check-grid">
        <CheckItem label="Exit IP" value={result.exitIp ?? "unknown"} mono />
        {intel ? null : <CheckItem label="Country" value={result.country ?? "unknown"} />}
        <CheckItem label="Time zone" value={result.timezone ?? "unknown"} mono />
        <CheckItem
          label="Latency"
          value={result.latencyMs !== null ? `${result.latencyMs} ms` : "unknown"}
        />
        <CheckItem label="DNS through proxy" value={yesNo(result.dnsThroughProxy)} bad={!result.dnsThroughProxy} />
        <CheckItem label="WebRTC exit only" value={yesNo(result.webrtcExitOnly)} bad={!result.webrtcExitOnly} />
      </dl>
      {result.timezoneMismatch ? (
        <p className="check-warn">The exit time zone differs from the profile time zone.</p>
      ) : null}
      {!result.dnsThroughProxy ? <p className="check-warn">DNS resolves outside the proxy.</p> : null}
      {!result.webrtcExitOnly ? <p className="check-warn">WebRTC exposes a local address.</p> : null}
      {intel ? <IpIntelDetails intel={intel} showIp={false} /> : null}
    </div>
  );
}

export function CheckItem({ label, value, mono, bad }: { label: string; value: string; mono?: boolean; bad?: boolean }) {
  const classes = [mono ? "mono" : "", bad ? "check-bad" : ""].filter(Boolean).join(" ");
  return (
    <div className="check-item">
      <dt>{label}</dt>
      <dd className={classes || undefined}>{value}</dd>
    </div>
  );
}

function yesNo(value: boolean): string {
  return value ? "yes" : "no";
}
