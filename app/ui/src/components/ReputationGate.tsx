// The Reputation gate group of a provider or script source (proxy exit gate spec
// 2.8, 2.9, A1). It edits the profile's own gate. A script source shows the
// meta.gate of its script until the user changes it. The core uses the profile
// gate, else the script's meta.gate; a profile gate with no probes means off.

import type { GateConfig, GateProbeName, IntelRejectFlag } from "../api/types.ts";
import { gateProbes, intelRejectFlags } from "../api/types.ts";
import { defaultGate, rejectedFlags, withProbe, withRejectFlag } from "../app/gateDraft.ts";
import { FieldGroup, Switch } from "../ui/controls.tsx";

export interface ReputationGateProps {
  // The profile's own gate. null when it has none.
  value: GateConfig | null;
  // The meta.gate of the picked script. null for a provider source.
  scriptGate: GateConfig | null;
  // Shown while the gate is on and no script gate applies, such as the Webshare plan note.
  onHint: string;
  onChange(next: GateConfig | null): void;
}

const PROBE_LABELS: Record<GateProbeName, string> = {
  ipv4: "IPv4 only",
  intel: "IP intel",
  google: "Google search",
  microsoft: "Microsoft login",
};

const FLAG_LABELS: Record<IntelRejectFlag, string> = {
  vpn: "VPN",
  proxy: "Proxy",
  tor: "Tor",
  hosting: "Hosting",
  datacenter: "Datacenter",
};

export function ReputationGate({ value, scriptGate, onHint, onChange }: ReputationGateProps) {
  const candidate = value ?? scriptGate;
  const shown = candidate && candidate.probes.length > 0 ? candidate : null;
  const fromScript = value === null && scriptGate !== null;
  const hint = fromScript
    ? "Starts from the meta.gate of the script. A change here overrides it."
    : shown === null
      ? scriptGate !== null
        ? "Off for this profile, although the script turns the gate on."
        : "Off: the lease check reads the exit IP and the country only."
      : scriptGate !== null
        ? "Overrides the meta.gate of the script."
        : onHint;

  return (
    <div className="gate-group">
      <label className="gate-switch">
        <Switch
          label="Check each new exit before use"
          checked={shown !== null}
          onChange={(on) => onChange(on ? defaultGate() : scriptGate !== null ? { probes: [] } : null)}
        />
        <span>Check each new exit before use</span>
      </label>
      <p className="field-hint">{hint}</p>
      {shown ? (
        <>
          <FieldGroup label="Probes">
            <div className="gate-checks">
              {gateProbes.map((probe) => (
                <CheckBox
                  key={probe}
                  label={PROBE_LABELS[probe]}
                  checked={shown.probes.includes(probe)}
                  onChange={(on) => onChange(withProbe(shown, probe, on))}
                />
              ))}
            </div>
          </FieldGroup>
          <FieldGroup label="Reject exits flagged as">
            <div className="gate-checks">
              {intelRejectFlags.map((flag) => (
                <CheckBox
                  key={flag}
                  label={FLAG_LABELS[flag]}
                  checked={rejectedFlags(shown).includes(flag)}
                  disabled={!shown.probes.includes("intel")}
                  onChange={(on) => onChange(withRejectFlag(shown, flag, on))}
                />
              ))}
            </div>
          </FieldGroup>
        </>
      ) : null}
    </div>
  );
}

function CheckBox({
  label,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  checked: boolean;
  disabled?: boolean;
  onChange(next: boolean): void;
}) {
  return (
    <label className="gate-check">
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span>{label}</span>
    </label>
  );
}
