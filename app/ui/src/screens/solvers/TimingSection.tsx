// The Attempts and timing section (captcha-solvers spec 2.2, 2.10). Each numeric setting shows
// its range and saves when the field loses focus or on Enter. A value outside the range shows
// its message and is not sent. An empty Paid solves per day means no limit (A4).

import { useEffect, useState } from "react";
import { SOLVER_SETTING_RANGES, type SolverSettings } from "@antidetect/contracts";
import { Switch } from "../../ui/controls.tsx";
import { Section, SettingRow } from "../../ui/layout.tsx";
import { rangeHint, readNumber } from "./numberField.ts";

type RangeField = keyof typeof SOLVER_SETTING_RANGES;

export interface TimingSectionProps {
  settings: SolverSettings;
  // Field name to message, from this form or from a 400 of the core.
  errors: Partial<Record<string, string>>;
  onError(field: RangeField, message: string | null): void;
  onSave(patch: Partial<SolverSettings>): void;
}

interface NumberSetting {
  field: Exclude<RangeField, "delayMinSeconds" | "delayMaxSeconds">;
  label: string;
  help: string;
  unit?: string;
}

const BEFORE_DELAY: NumberSetting[] = [
  { field: "attemptsPerSolver", label: "Attempts per solver", help: "Tries of one solver on one captcha." },
  { field: "attemptsPerCaptcha", label: "Attempts per captcha", help: "Tries of the whole order." },
  { field: "answerTimeoutSeconds", label: "Answer timeout", help: "Wait for a provider answer.", unit: "s" },
];

const AFTER_DELAY: NumberSetting[] = [
  { field: "waitBetweenAttemptsSeconds", label: "Wait between attempts", help: "The pause after a failed attempt.", unit: "s" },
  { field: "paidSolvesPerDay", label: "Paid solves per day", help: "Empty is no limit. 0 turns paid solving off." },
  { field: "retryPauseMinutes", label: "Retry a failed page after", help: "After every attempt failed.", unit: "min" },
];

function rangeText(field: RangeField, unit: string | undefined): string {
  return `${rangeHint(SOLVER_SETTING_RANGES[field])}${unit ? ` ${unit}` : ""}.`;
}

export function TimingSection({ settings, errors, onError, onSave }: TimingSectionProps) {
  function commit(field: RangeField, text: string) {
    const read = readNumber(text, SOLVER_SETTING_RANGES[field], field === "paidSolvesPerDay");
    if (!read.ok) {
      onError(field, read.message);
      return;
    }
    const next = { ...settings, [field]: read.value };
    if (next.delayMinSeconds > next.delayMaxSeconds) {
      onError(field, "The first delay must not be greater than the second.");
      return;
    }
    onError(field, null);
    if (field === "delayMinSeconds") onError("delayMaxSeconds", null);
    if (field === "delayMaxSeconds") onError("delayMinSeconds", null);
    if (read.value !== settings[field]) onSave({ [field]: read.value });
  }

  const row = ({ field, label, help, unit }: NumberSetting) => (
    <SettingRow key={field} label={label} description={<RowNote error={errors[field]} text={`${rangeText(field, unit)} ${help}`} />}>
      <NumberInput label={label} value={settings[field]} invalid={errors[field] !== undefined} onCommit={(text) => commit(field, text)} />
      <Unit text={unit} />
    </SettingRow>
  );

  const delayError = errors.delayMinSeconds ?? errors.delayMaxSeconds;
  return (
    <Section title="Attempts and timing" note="Each value shows its range. The app refuses a value outside it.">
      <div className="solver-grid solver-grid-timing">
        {BEFORE_DELAY.map(row)}
        <SettingRow
          label="Delay before solving"
          description={<RowNote error={delayError} text={`${rangeText("delayMinSeconds", "s")} A random wait before acting.`} />}
        >
          <NumberInput
            label="Delay before solving, from"
            value={settings.delayMinSeconds}
            invalid={errors.delayMinSeconds !== undefined}
            onCommit={(text) => commit("delayMinSeconds", text)}
          />
          <span className="unit">to</span>
          <NumberInput
            label="Delay before solving, to"
            value={settings.delayMaxSeconds}
            invalid={errors.delayMaxSeconds !== undefined}
            onCommit={(text) => commit("delayMaxSeconds", text)}
          />
          <Unit text="s" />
        </SettingRow>
        {AFTER_DELAY.map(row)}
        <SettingRow label="Submit image captchas" description="Click the form's button after the answer.">
          <Switch
            label="Submit image captchas"
            checked={settings.submitImageCaptchas}
            onChange={(next) => onSave({ submitImageCaptchas: next })}
          />
        </SettingRow>
      </div>
    </Section>
  );
}

function RowNote({ error, text }: { error: string | undefined; text: string }) {
  return error ? <span className="field-error">{error}</span> : text;
}

// A fixed-width slot, so the fields of a column line up with and without a unit.
function Unit({ text }: { text: string | undefined }) {
  return <span className="unit solver-unit">{text ?? ""}</span>;
}

interface NumberInputProps {
  label: string;
  value: number | null;
  invalid: boolean;
  onCommit(text: string): void;
}

function NumberInput({ label, value, invalid, onCommit }: NumberInputProps) {
  const shown = value === null ? "" : String(value);
  const [text, setText] = useState(shown);
  useEffect(() => setText(shown), [shown]);
  return (
    <input
      className="input-num solver-num"
      inputMode="decimal"
      aria-label={label}
      aria-invalid={invalid}
      placeholder={value === null ? "No limit" : undefined}
      value={text}
      onChange={(event) => setText(event.target.value)}
      onBlur={() => onCommit(text)}
      onKeyDown={(event) => {
        if (event.key === "Enter") onCommit(text);
      }}
    />
  );
}
