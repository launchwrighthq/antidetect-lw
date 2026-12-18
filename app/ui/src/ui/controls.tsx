// The kit form controls: a labelled field, an on/off switch and a
// segmented control. Each carries an accessible name, so a test drives it by role and label.

import { useId, type ReactNode } from "react";

export interface FieldProps {
  label: string;
  hint?: string;
  // Replaces the hint while the value is wrong.
  error?: string | null;
  children: ReactNode;
}

function FieldNote({ hint, error }: { hint?: string; error?: string | null }) {
  if (error) return <span className="field-error">{error}</span>;
  return hint ? <span className="field-hint">{hint}</span> : null;
}

// The label wraps the control, so a test finds the input by its label text.
export function Field({ label, hint, error, children }: FieldProps) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {children}
      <FieldNote hint={hint} error={error} />
    </label>
  );
}

// A field whose control holds buttons, such as a segmented control. A label would
// pass a click on its text to the first button, so a named group holds them.
export function FieldGroup({ label, hint, error, children }: FieldProps) {
  const labelId = useId();
  return (
    <div className="field" role="group" aria-labelledby={labelId}>
      <span id={labelId} className="field-label">
        {label}
      </span>
      {children}
      <FieldNote hint={hint} error={error} />
    </div>
  );
}

export interface SwitchProps {
  label: string;
  checked: boolean;
  onChange(next: boolean): void;
  disabled?: boolean;
}

export function Switch({ label, checked, onChange, disabled }: SwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-label={label}
      aria-checked={checked}
      disabled={disabled}
      className="switch"
      onClick={() => onChange(!checked)}
    />
  );
}

export interface SegmentedOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface SegmentedProps {
  ariaLabel: string;
  options: SegmentedOption[];
  value: string;
  onChange(next: string): void;
  disabled?: boolean;
}

export function Segmented({ ariaLabel, options, value, onChange, disabled }: SegmentedProps) {
  return (
    <div className="segmented" role="radiogroup" aria-label={ariaLabel}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={option.value === value}
          disabled={disabled || option.disabled}
          className="segment"
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
