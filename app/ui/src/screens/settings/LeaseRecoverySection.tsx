// The Lease recovery section of Settings: a failed lease of a running profile stays fail-closed,
// and the core tries again at a gap that doubles up to the longest retry. Settings owns the
// draft and the save.

import type { AppSettings } from "../../api/types.ts";
import { Switch } from "../../ui/controls.tsx";
import { Section, SettingList, SettingRow } from "../../ui/layout.tsx";

export type LeaseRecoveryFields = Pick<
  AppSettings,
  "leaseRecovery" | "leaseRecoverySeconds" | "leaseRecoveryMaxSeconds" | "leaseLaunchRecovery"
>;

export const RECOVERY_SECONDS = { min: 5, max: 3600 } as const;

export interface LeaseRecoveryErrors {
  leaseRecoverySeconds?: string;
  leaseRecoveryMaxSeconds?: string;
}

export function leaseRecoveryErrors(fields: LeaseRecoveryFields): LeaseRecoveryErrors {
  const errors: LeaseRecoveryErrors = {};
  const first = fields.leaseRecoverySeconds;
  const longest = fields.leaseRecoveryMaxSeconds;
  const { min, max } = RECOVERY_SECONDS;
  if (!Number.isInteger(first) || first < min || first > max) {
    errors.leaseRecoverySeconds = `Use whole seconds from ${min} to ${max}.`;
  } else if (!Number.isInteger(longest) || longest < first || longest > max) {
    errors.leaseRecoveryMaxSeconds = `Use whole seconds from ${first} to ${max}.`;
  }
  return errors;
}

export interface LeaseRecoverySectionProps {
  fields: LeaseRecoveryFields;
  onChange(patch: Partial<LeaseRecoveryFields>): void;
}

export function LeaseRecoverySection({ fields, onChange }: LeaseRecoverySectionProps) {
  const errors = leaseRecoveryErrors(fields);
  return (
    <Section title="Lease recovery" note="A failed lease stays closed, so no request goes direct, and the core tries again.">
      <SettingList>
        <SettingRow label="Recover failed leases" description="Off, a failed lease stays failed until a relaunch or Renew now.">
          <Switch
            label="Recover failed leases"
            checked={fields.leaseRecovery}
            onChange={(next) => onChange({ leaseRecovery: next })}
          />
        </SettingRow>
        <SecondsRow
          label="First retry"
          description={`The first gap after a failed renewal, ${RECOVERY_SECONDS.min} to ${RECOVERY_SECONDS.max} seconds.`}
          value={fields.leaseRecoverySeconds}
          error={errors.leaseRecoverySeconds}
          disabled={!fields.leaseRecovery}
          onChange={(seconds) => onChange({ leaseRecoverySeconds: seconds })}
        />
        <SecondsRow
          label="Longest retry"
          description={`Each failed try doubles the gap up to this, at most ${RECOVERY_SECONDS.max} seconds.`}
          value={fields.leaseRecoveryMaxSeconds}
          error={errors.leaseRecoveryMaxSeconds}
          disabled={!fields.leaseRecovery}
          onChange={(seconds) => onChange({ leaseRecoveryMaxSeconds: seconds })}
        />
        <SettingRow
          label="Recover at launch"
          description="A launch during an outage opens the browser with all traffic blocked, and recovery brings the saved address back."
        >
          <Switch
            label="Recover at launch"
            checked={fields.leaseLaunchRecovery}
            disabled={!fields.leaseRecovery}
            onChange={(next) => onChange({ leaseLaunchRecovery: next })}
          />
        </SettingRow>
      </SettingList>
    </Section>
  );
}

function SecondsRow({ label, description, value, error, disabled, onChange }: {
  label: string;
  description: string;
  value: number;
  error: string | undefined;
  disabled: boolean;
  onChange(seconds: number): void;
}) {
  return (
    <SettingRow label={label} description={description}>
      <span className="with-unit">
        <input
          className="input-num"
          aria-label={`${label} seconds`}
          type="number"
          min={RECOVERY_SECONDS.min}
          max={RECOVERY_SECONDS.max}
          value={Number.isNaN(value) ? "" : value}
          aria-invalid={error !== undefined}
          disabled={disabled}
          onChange={(event) => onChange(event.target.value === "" ? Number.NaN : Number(event.target.value))}
        />
        <span className="unit" aria-hidden="true">
          seconds
        </span>
      </span>
      {error ? <span className="field-error">{error}</span> : null}
    </SettingRow>
  );
}
