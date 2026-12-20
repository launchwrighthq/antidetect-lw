// The recovery and fault fields of a provider or script source. An empty field inherits, and its
// placeholder names the inherited value and its level, such as "30 (core setting)".

import type { AppSettings, LeaseOnFault, ProxyAccountDto } from "../api/types.ts";
import { useCoreClient } from "../app/CoreClientContext.tsx";
import {
  RECOVERY_SECONDS_MAX,
  recoveryMaxFloor,
  recoverySecondsError,
  type ProxySourceDraft,
} from "../app/proxySourceDraft.ts";
import { useAsync } from "../app/useAsync.ts";
import { Field } from "../ui/controls.tsx";

const CORE = "core setting";

const ON_FAULT_LABELS: Record<LeaseOnFault, string> = { same: "Same address", next: "Next address" };

export interface RecoveryPolicyFieldsProps {
  draft: ProxySourceDraft;
  onChange(part: Partial<ProxySourceDraft>): void;
  // The picked provider account; null for a script source.
  account: ProxyAccountDto | null;
}

export function RecoveryPolicyFields({ draft, onChange, account }: RecoveryPolicyFieldsProps) {
  const client = useCoreClient();
  const { state } = useAsync<AppSettings>(() => client.getSettings(), [client]);
  const core = state.status === "ready" ? state.data : null;
  const fault = inheritedFault(draft, account);
  const launch = inheritedLaunch(account, core);
  return (
    <div className="recovery-fields" role="group" aria-label="Recovery and faults">
      <Field label="Recovery">
        <select
          aria-label="Lease recovery"
          value={draft.recovery}
          onChange={(event) => onChange({ recovery: event.target.value as ProxySourceDraft["recovery"] })}
        >
          <option value="">{inherited(core === null ? null : core.leaseRecovery ? "On" : "Off", CORE)}</option>
          <option value="on">On</option>
          <option value="off">Off</option>
        </select>
      </Field>
      <Field label="On fault">
        <select
          aria-label="Lease on fault"
          value={draft.onFault}
          onChange={(event) => onChange({ onFault: event.target.value as ProxySourceDraft["onFault"] })}
        >
          <option value="">{inherited(fault.value === null ? null : ON_FAULT_LABELS[fault.value], fault.level)}</option>
          <option value="same">{ON_FAULT_LABELS.same}</option>
          <option value="next">{ON_FAULT_LABELS.next}</option>
        </select>
      </Field>
      <Field label="Recover at launch">
        <select
          aria-label="Lease recovery at launch"
          value={draft.launchRecovery}
          onChange={(event) => onChange({ launchRecovery: event.target.value as ProxySourceDraft["launchRecovery"] })}
        >
          <option value="">{inherited(launch.value === null ? null : launch.value ? "On" : "Off", launch.level)}</option>
          <option value="on">On</option>
          <option value="off">Off</option>
        </select>
      </Field>
      <Field label="First retry (seconds)" error={recoverySecondsError(draft.recoverySeconds)}>
        <input
          aria-label="First retry seconds"
          type="number"
          min={5}
          max={RECOVERY_SECONDS_MAX}
          placeholder={inherited(core?.leaseRecoverySeconds ?? null, CORE)}
          value={draft.recoverySeconds}
          onChange={(event) => onChange({ recoverySeconds: event.target.value })}
        />
      </Field>
      <Field label="Longest retry (seconds)" error={recoverySecondsError(draft.recoveryMaxSeconds, recoveryMaxFloor(draft))}>
        <input
          aria-label="Longest retry seconds"
          type="number"
          min={recoveryMaxFloor(draft)}
          max={RECOVERY_SECONDS_MAX}
          placeholder={inherited(core?.leaseRecoveryMaxSeconds ?? null, CORE)}
          value={draft.recoveryMaxSeconds}
          onChange={(event) => onChange({ recoveryMaxSeconds: event.target.value })}
        />
      </Field>
    </div>
  );
}

// "30 (core setting)", or the level alone while the value loads.
function inherited(value: string | number | null, level: string): string {
  return value === null ? `(${level})` : `${value} (${level})`;
}

// An account value wins over the core setting. A script source has no account.
function inheritedLaunch(account: ProxyAccountDto | null, core: AppSettings | null): { value: boolean | null; level: string } {
  if (account?.launchRecovery != null) return { value: account.launchRecovery, level: "account setting" };
  return { value: core?.leaseLaunchRecovery ?? null, level: CORE };
}

// A script source has no account, and the core then reads next.
function inheritedFault(draft: ProxySourceDraft, account: ProxyAccountDto | null): { value: LeaseOnFault | null; level: string } {
  if (draft.source !== "provider") return { value: "next", level: "default" };
  return { value: account?.onFault ?? null, level: "account setting" };
}
