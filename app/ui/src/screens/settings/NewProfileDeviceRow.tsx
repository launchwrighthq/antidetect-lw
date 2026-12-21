// New profile device: the random device kind of a profile created with no device picked. A change
// saves on its own at once, as Window mode does.

import { useId, useState } from "react";
import type { NewProfileDevice } from "@antidetect/contracts";
import { useCoreClient } from "../../app/CoreClientContext.tsx";
import { useToasts } from "../../ui/ToastProvider.tsx";

const OPTIONS: { value: NewProfileDevice; label: string; hint: string }[] = [
  { value: "random", label: "Random", hint: "Any complete device, desktop or mobile, as before." },
  { value: "random-desktop", label: "Random desktop", hint: "A device with a desktop browser." },
  { value: "random-mobile", label: "Random mobile", hint: "A device with a mobile browser." },
];

export function NewProfileDeviceRow({ initial }: { initial: NewProfileDevice }) {
  const client = useCoreClient();
  const toasts = useToasts();
  const labelId = useId();
  const [device, setDevice] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function choose(next: NewProfileDevice) {
    const previous = device;
    setDevice(next);
    setError(null);
    setSaving(true);
    try {
      const saved = await client.updateSettings({ newProfileDevice: next });
      setDevice(saved.newProfileDevice);
      toasts.show({ tone: "ok", text: "New profile device saved" });
    } catch (caught) {
      setDevice(previous);
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="setting-row window-mode-row" role="radiogroup" aria-labelledby={labelId}>
      <div className="setting-text">
        <span id={labelId} className="setting-label">
          New profile device
        </span>
        <span className="setting-help">The device a new profile gets when no device is picked.</span>
      </div>
      <div className="window-mode-options">
        {OPTIONS.map((option) => (
          <label key={option.value} className="window-mode-option">
            <input
              type="radio"
              name="new-profile-device"
              value={option.value}
              checked={device === option.value}
              disabled={saving}
              onChange={() => void choose(option.value)}
            />
            <span className="window-mode-label">{option.label}</span>
            <span className="window-mode-hint">{option.hint}</span>
          </label>
        ))}
        {error ? (
          <span className="field-error" role="alert">
            {error}
          </span>
        ) : null}
      </div>
    </div>
  );
}
