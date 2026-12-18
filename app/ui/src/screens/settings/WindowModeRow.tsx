// Window mode (one-window spec 2.2, D1, D11): Separate windows or One window. A change saves on its
// own at once, as Launches at once does, and the core applies it to the running profiles.

import { useId, useState } from "react";
import type { WindowMode } from "@antidetect/contracts";
import { useCoreClient } from "../../app/CoreClientContext.tsx";
import { useToasts } from "../../ui/ToastProvider.tsx";

const OPTIONS: { value: WindowMode; label: string; hint: string }[] = [
  { value: "separate", label: "Separate windows", hint: "Each profile opens its own window, as before." },
  { value: "one-window", label: "One window", hint: "Profiles open as tabs of a bar inside the profile window." },
];

export function WindowModeRow({ initial }: { initial: WindowMode }) {
  const client = useCoreClient();
  const toasts = useToasts();
  const labelId = useId();
  const [mode, setMode] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function choose(next: WindowMode) {
    const previous = mode;
    setMode(next);
    setError(null);
    setSaving(true);
    try {
      const saved = await client.updateSettings({ windowMode: next });
      setMode(saved.windowMode);
      toasts.show({ tone: "ok", text: "Window mode saved" });
    } catch (caught) {
      setMode(previous);
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="setting-row window-mode-row" role="radiogroup" aria-labelledby={labelId}>
      <div className="setting-text">
        <span id={labelId} className="setting-label">
          Window mode
        </span>
        <span className="setting-help">How profile windows show on the desktop. A change applies at once.</span>
      </div>
      <div className="window-mode-options">
        {OPTIONS.map((option) => (
          <label key={option.value} className="window-mode-option">
            <input
              type="radio"
              name="window-mode"
              value={option.value}
              checked={mode === option.value}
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
