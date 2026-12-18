// Launches in flight per batch (bulk-actions spec 2.5, D4). The row saves on its own, so
// the core range check (422) shows next to the field, and a save shows the toast "Limit saved".

import { useState } from "react";
import { BULK_LAUNCH_CONCURRENCY } from "@antidetect/contracts";
import { useCoreClient } from "../../app/CoreClientContext.tsx";
import { Button } from "../../ui/Button.tsx";
import { SettingRow } from "../../ui/layout.tsx";
import { useToasts } from "../../ui/ToastProvider.tsx";

export function BulkLaunchRow({ initial }: { initial: number }) {
  const client = useCoreClient();
  const [value, setValue] = useState(String(initial));
  const [saving, setSaving] = useState(false);
  const toasts = useToasts();
  const [error, setError] = useState<string | null>(null);
  const { min, max } = BULK_LAUNCH_CONCURRENCY;
  const parsed = Number(value);
  const inRange = Number.isInteger(parsed) && parsed >= min && parsed <= max;

  async function save() {
    setError(null);
    setSaving(true);
    try {
      const next = await client.updateSettings({ bulkLaunchConcurrency: parsed });
      setValue(String(next.bulkLaunchConcurrency));
      toasts.show({ tone: "ok", text: "Limit saved" });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setSaving(false);
    }
  }

  return (
    <SettingRow
      label="Launches at once"
      description={`Profiles a launch batch starts at the same time, ${min} to ${max}. Saves on its own.`}
    >
      <input
        className="input-num"
        aria-label="Launches at once"
        type="number"
        min={min}
        max={max}
        value={value}
        onChange={(event) => setValue(event.target.value)}
      />
      <Button disabled={saving || !inRange} onClick={save}>
        {saving ? "Saving" : "Save limit"}
      </Button>
      {!inRange ? <span className="field-error">{`Use a number from ${min} to ${max}.`}</span> : null}
      {error ? <span className="field-error" role="alert">{error}</span> : null}
    </SettingRow>
  );
}
