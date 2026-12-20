// The lease settings of one Webshare account and its pool use per country. The settings save
// through PATCH /api/proxy-accounts/:id. Each pool read costs one provider list call.

import { useState } from "react";
import type { LeaseAssignment, LeaseOnFault, ProxyAccountDto, ProxyAccountPatch, ProxyPoolDto } from "../../api/types.ts";
import { useCoreClient } from "../../app/CoreClientContext.tsx";
import { useAsync, type AsyncState } from "../../app/useAsync.ts";
import { Button } from "../../ui/Button.tsx";
import { Icon } from "../../ui/icons.tsx";
import { Field } from "../../ui/controls.tsx";

export const MAX_PROFILES_PER_ADDRESS = 100;

const ON_FAULT_DEFAULT: Record<LeaseAssignment, LeaseOnFault> = { random: "next", unique: "same" };

export interface AccountLeaseSettingsProps {
  account: ProxyAccountDto;
  onSaved(account: ProxyAccountDto): void;
}

export function AccountLeaseSettings({ account, onSaved }: AccountLeaseSettingsProps) {
  const client = useCoreClient();
  const [assignment, setAssignment] = useState(account.assignment);
  const [cap, setCap] = useState(String(account.maxProfilesPerAddress));
  const [onFault, setOnFault] = useState(account.onFault);
  const [faultTouched, setFaultTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pool = useAsync<ProxyPoolDto | null>(
    () => (keySet(account) ? client.getProxyPool(account.id) : Promise.resolve(null)),
    [client, account.id, account.maxProfilesPerAddress, keySet(account)],
  );
  const capError = capProblem(cap);
  const patch = changes(account, assignment, Number(cap), onFault);

  function pickAssignment(next: LeaseAssignment) {
    setAssignment(next);
    if (!faultTouched) setOnFault(ON_FAULT_DEFAULT[next]);
  }

  async function save() {
    setError(null);
    setSaving(true);
    try {
      const saved = await client.updateProxyAccount(account.id, patch);
      setFaultTouched(false);
      onSaved(saved);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="account-lease">
      <div className="account-lease-fields">
        <Field label="Assignment">
          <select
            aria-label={`Assignment of ${account.label}`}
            value={assignment}
            onChange={(event) => pickAssignment(event.target.value as LeaseAssignment)}
          >
            <option value="random">Random</option>
            <option value="unique">Unique</option>
          </select>
        </Field>
        <Field label="Profiles per address" error={capError}>
          <input
            aria-label={`Profiles per address of ${account.label}`}
            type="number"
            min={1}
            max={MAX_PROFILES_PER_ADDRESS}
            value={cap}
            aria-invalid={capError !== null}
            onChange={(event) => setCap(event.target.value)}
          />
        </Field>
        <Field label="On fault">
          <select
            aria-label={`On fault of ${account.label}`}
            value={onFault}
            onChange={(event) => {
              setFaultTouched(true);
              setOnFault(event.target.value as LeaseOnFault);
            }}
          >
            <option value="same">Same address</option>
            <option value="next">Next address</option>
          </select>
        </Field>
        <Button
          size="sm"
          variant="primary"
          aria-label={`Save the lease settings of ${account.label}`}
          disabled={saving || capError !== null || Object.keys(patch).length === 0}
          onClick={save}
        >
          {saving ? "Saving" : "Save"}
        </Button>
      </div>
      {error ? <span className="field-error" role="alert">{error}</span> : null}
      <PoolLines account={account} state={pool.state} onRefresh={pool.reload} />
    </div>
  );
}

function PoolLines({ account, state, onRefresh }: {
  account: ProxyAccountDto;
  state: AsyncState<ProxyPoolDto | null>;
  onRefresh(): void;
}) {
  return (
    <div className="account-pool" role="group" aria-label={`Pool of ${account.label}`}>
      <span className="field-label">Pool</span>
      <div className="account-pool-lines">
        {state.status === "loading" ? <span className="field-hint">Loading the pool</span> : null}
        {state.status === "error" ? (
          <span className="field-error" role="alert">{`Could not read the pool: ${state.error.message}`}</span>
        ) : null}
        {state.status === "ready" ? <PoolText pool={state.data} /> : null}
      </div>
      <Button size="sm" aria-label={`Refresh the pool of ${account.label}`} disabled={state.status === "loading"} onClick={onRefresh}>
        <Icon name="sync" />
        Refresh
      </Button>
    </div>
  );
}

function PoolText({ pool }: { pool: ProxyPoolDto | null }) {
  if (pool === null) return <span className="field-hint">Set the API key to read the pool.</span>;
  if (pool.countries.length === 0) return <span className="field-hint">The account lists no address.</span>;
  return (
    <ul className="account-pool-list">
      {pool.countries.map((entry) => (
        <li key={entry.country}>{poolLine(entry)}</li>
      ))}
    </ul>
  );
}

export function poolLine(entry: ProxyPoolDto["countries"][number]): string {
  return `${entry.country}: ${entry.addresses} addresses, ${entry.held} held, ${entry.free} free`;
}

function keySet(account: ProxyAccountDto): boolean {
  return account.secrets.every((secret) => secret.set);
}

function capProblem(text: string): string | null {
  const value = Number(text);
  return text.trim().length > 0 && Number.isInteger(value) && value >= 1 && value <= MAX_PROFILES_PER_ADDRESS
    ? null
    : `Use a whole number from 1 to ${MAX_PROFILES_PER_ADDRESS}.`;
}

// Only the fields that differ from the saved account.
function changes(account: ProxyAccountDto, assignment: LeaseAssignment, cap: number, onFault: LeaseOnFault): ProxyAccountPatch {
  return {
    ...(assignment !== account.assignment ? { assignment } : {}),
    ...(cap !== account.maxProfilesPerAddress ? { maxProfilesPerAddress: cap } : {}),
    ...(onFault !== account.onFault ? { onFault } : {}),
  };
}
