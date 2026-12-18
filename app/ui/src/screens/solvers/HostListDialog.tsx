// The editor of "Never solve on these sites" (captcha-solvers spec 2.2, 2.10). One host per
// line. A pasted address keeps only its host, so https://www.paypal.com:443/signin saves as
// www.paypal.com. The core refuses a bad host with 400, and its message shows here.

import { useState } from "react";
import { toError } from "../../app/useAsync.ts";
import { Button } from "../../ui/Button.tsx";
import { Field } from "../../ui/controls.tsx";
import { Dialog } from "../../ui/Dialog.tsx";
import { Banner } from "../../ui/layout.tsx";

export interface HostListDialogProps {
  hosts: string[];
  onSave(hosts: string[]): Promise<void>;
  onClose(): void;
}

export function hostLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim().replace(/^[a-z][a-z0-9+.-]*:\/\//i, "").split(/[:/?#]/)[0]!.toLowerCase())
    .filter((host) => host.length > 0);
}

export function HostListDialog({ hosts, onSave, onClose }: HostListDialogProps) {
  const [text, setText] = useState(hosts.join("\n"));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setSaving(true);
    setError(null);
    try {
      await onSave(hostLines(text));
      onClose();
    } catch (caught) {
      setError(toError(caught).message);
      setSaving(false);
    }
  }

  return (
    <Dialog
      title="Never solve on these sites"
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={saving} onClick={() => void save()}>
            {saving ? "Saving" : "Save list"}
          </Button>
        </>
      }
    >
      {error ? <Banner tone="danger">{error}</Banner> : null}
      <Field label="Sites, one host per line" hint="A host also matches its subdomains, such as example.com for www.example.com.">
        <textarea rows={8} spellCheck={false} value={text} onChange={(event) => setText(event.target.value)} />
      </Field>
    </Dialog>
  );
}
