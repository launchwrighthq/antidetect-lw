// The Set key dialog of a provider row (captcha-solvers spec 2.10, D8). One password field
// that opens empty, also when a key is set: the core never answers a key value. Save writes
// through the secret route, and Remove key deletes a stored key.

import { useState } from "react";
import { SOLVER_LABELS, type ProviderId } from "@antidetect/contracts";
import { useCoreClient } from "../../app/CoreClientContext.tsx";
import { toError } from "../../app/useAsync.ts";
import { Button } from "../../ui/Button.tsx";
import { Field } from "../../ui/controls.tsx";
import { Dialog } from "../../ui/Dialog.tsx";
import { Banner } from "../../ui/layout.tsx";
import { useToasts } from "../../ui/ToastProvider.tsx";

export interface SetKeyDialogProps {
  provider: ProviderId;
  keySet: boolean;
  onDone(): void;
  onClose(): void;
}

export function SetKeyDialog({ provider, keySet, onDone, onClose }: SetKeyDialogProps) {
  const client = useCoreClient();
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const toasts = useToasts();
  const key = value.trim();
  const label = SOLVER_LABELS[provider];

  async function run(action: () => Promise<void>, done: string) {
    setBusy(true);
    setError(null);
    try {
      await action();
      toasts.show({ tone: "ok", text: done });
      onDone();
    } catch (caught) {
      setError(toError(caught).message);
      setBusy(false);
    }
  }

  return (
    <Dialog
      title={`Set key for ${label}`}
      onClose={onClose}
      footer={
        <>
          {keySet ? (
            <Button variant="danger" disabled={busy} onClick={() => void run(() => client.deleteSolverKey(provider), `Removed the key for ${label}`)}>
              Remove key
            </Button>
          ) : null}
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            disabled={busy || key.length === 0}
            onClick={() => void run(() => client.setSolverKey(provider, key), `Saved the key for ${label}`)}
          >
            {busy ? "Saving" : "Save"}
          </Button>
        </>
      }
    >
      {error ? <Banner tone="danger">{error}</Banner> : null}
      <Field label="API key" hint="The key is stored on this computer and never shown again.">
        <input
          type="password"
          autoComplete="off"
          spellCheck={false}
          value={value}
          onChange={(event) => setValue(event.target.value)}
        />
      </Field>
    </Dialog>
  );
}
