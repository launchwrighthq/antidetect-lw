// The Settings dialog of a library extension (extension-settings spec 2.9, R11). Each field shows
// the schema title, the description and the shipped default. Save writes the user's values, and
// Reset to defaults writes null. The screen shows the live apply result as a toast.

import { useMemo, useState } from "react";
import type { ExtensionManagedSettings, ExtensionSummary } from "../../api/types.ts";
import { useCoreClient } from "../../app/CoreClientContext.tsx";
import { Button } from "../../ui/Button.tsx";
import { Field, FieldGroup, Segmented } from "../../ui/controls.tsx";
import { Dialog } from "../../ui/Dialog.tsx";
import { Banner } from "../../ui/layout.tsx";
import {
  defaultText,
  initialDraft,
  parseSetting,
  settingFields,
  settingsFromDraft,
  type SettingField,
  type SettingsDraft,
} from "./managedSettingsForm.ts";

const BOOLEAN_OPTIONS = [
  { value: "default", label: "Default" },
  { value: "on", label: "On" },
  { value: "off", label: "Off" },
];

export interface SettingsDialogProps {
  entry: ExtensionSummary;
  settings: ExtensionManagedSettings;
  onClose(): void;
  onSaved(answer: ExtensionManagedSettings, reset: boolean): void;
}

export function SettingsDialog({ entry, settings, onClose, onSaved }: SettingsDialogProps) {
  const client = useCoreClient();
  const fields = useMemo(() => settingFields(settings.schema ?? {}, settings.defaults), [settings]);
  const [draft, setDraft] = useState<SettingsDraft>(() => initialDraft(fields, settings.user));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const invalid = fields.some((field) => !parseSetting(field, draft[field.key] ?? "").ok);

  async function write(reset: boolean) {
    setBusy(true);
    setError(null);
    try {
      const values = reset ? null : settingsFromDraft(fields, draft, settings.user);
      onSaved(await client.setExtensionManagedSettings(entry.id, values), reset);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
      setBusy(false);
    }
  }

  return (
    <Dialog
      title={`Settings of ${entry.name}`}
      onClose={onClose}
      footer={
        <>
          <Button disabled={busy || settings.user === null} onClick={() => void write(true)}>
            Reset to defaults
          </Button>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={busy || invalid || fields.length === 0} onClick={() => void write(false)}>
            Save
          </Button>
        </>
      }
    >
      <p className="ext-dialog-lead">Every profile that runs {entry.name} gets these values.</p>
      {fields.length === 0 ? (
        <p className="ext-footnote">The managed schema of {entry.name} declares no settings.</p>
      ) : (
        fields.map((field) => (
          <SettingInput
            key={field.key}
            field={field}
            text={draft[field.key] ?? ""}
            disabled={busy}
            onChange={(text) => setDraft((current) => ({ ...current, [field.key]: text }))}
          />
        ))
      )}
      {error ? <Banner tone="danger">{error}</Banner> : null}
    </Dialog>
  );
}

function SettingInput({ field, text, disabled, onChange }: {
  field: SettingField;
  text: string;
  disabled: boolean;
  onChange(text: string): void;
}) {
  const hint = [field.description, defaultText(field)].filter((part) => part !== null).join(" ");
  if (field.kind === "boolean") {
    return (
      <FieldGroup label={field.title} hint={hint}>
        <Segmented ariaLabel={field.title} options={BOOLEAN_OPTIONS} value={text} disabled={disabled} onChange={onChange} />
      </FieldGroup>
    );
  }
  const parsed = parseSetting(field, text);
  const error = parsed.ok ? null : parsed.error;
  if (field.kind === "string" || field.kind === "number" || field.kind === "integer") {
    return (
      <Field label={field.title} hint={hint} error={error}>
        <input
          type="text"
          aria-label={field.title}
          inputMode={field.kind === "string" ? "text" : field.kind === "integer" ? "numeric" : "decimal"}
          placeholder="Default"
          value={text}
          disabled={disabled}
          onChange={(event) => onChange(event.target.value)}
        />
      </Field>
    );
  }
  return (
    <Field label={field.title} hint={hint} error={error}>
      <textarea
        className="mono"
        aria-label={field.title}
        rows={4}
        placeholder="Default"
        spellCheck={false}
        value={text}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
      />
    </Field>
  );
}
