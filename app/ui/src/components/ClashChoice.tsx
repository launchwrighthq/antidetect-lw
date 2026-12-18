// The choice for a profile id that this machine already holds (profile-backup-transfer spec 2.9).
// Replace swaps the existing profile after a safety backup and needs it stopped. Keep both adds a
// second profile with the same fingerprint, so the copy warns about it.

import { useId } from "react";
import type { ClashChoice as ClashValue } from "../api/types.ts";

export interface ClashChoiceProps {
  value: ClashValue;
  onChange(value: ClashValue): void;
  profileName: string;
  running: boolean;
}

export function ClashChoice({ value, onChange, profileName, running }: ClashChoiceProps) {
  const name = useId();
  return (
    <div className="clash-choice" role="radiogroup" aria-label="When the profile is already here">
      <ClashOption
        name={name}
        value="replace"
        checked={value === "replace"}
        disabled={running}
        label="Replace"
        help={`Backs up the current ${profileName}, then replaces it.`}
        onChange={onChange}
      />
      {running ? <p className="clash-note">The profile must be stopped.</p> : null}
      <ClashOption
        name={name}
        value="copy"
        checked={value === "copy"}
        label="Keep both"
        help={`Adds ${profileName} (restored). Both share one fingerprint and one set of cookies: running both at once looks like one person in two places.`}
        onChange={onChange}
      />
    </div>
  );
}

interface ClashOptionProps {
  name: string;
  value: ClashValue;
  checked: boolean;
  disabled?: boolean;
  label: string;
  help: string;
  onChange(value: ClashValue): void;
}

function ClashOption({ name, value, checked, disabled, label, help, onChange }: ClashOptionProps) {
  return (
    <label className="clash-option" data-disabled={disabled ? "true" : undefined}>
      <input
        type="radio"
        name={name}
        value={value}
        checked={checked}
        disabled={disabled}
        onChange={() => onChange(value)}
      />
      <span className="clash-text">
        <span className="clash-label">{label}</span>
        <span className="clash-help">{help}</span>
      </span>
    </label>
  );
}
