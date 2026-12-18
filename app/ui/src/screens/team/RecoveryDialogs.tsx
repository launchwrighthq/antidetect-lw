// The recovery code (team-sharing spec 2.6 flows 1 and 5, board dialogs-join.svg). The code
// shows once after team creation; the step closes only after the owner types its last 4
// characters. On a new machine the owner enters the code to unwrap every group key.

import { useState } from "react";
import type { TeamStatusView } from "../../api/types.ts";
import { useCoreClient } from "../../app/CoreClientContext.tsx";
import { Button } from "../../ui/Button.tsx";
import { Field } from "../../ui/controls.tsx";
import { Dialog } from "../../ui/Dialog.tsx";
import { Banner } from "../../ui/layout.tsx";
import { useWrite } from "./useWrite.ts";

function compact(code: string): string {
  return code.replace(/[\s-]/g, "").toUpperCase();
}

export function codeGroups(code: string): string[] {
  return compact(code).match(/.{1,4}/g) ?? [];
}

export function RecoveryCodeDialog({ code, onDone }: { code: string; onDone(): void }) {
  const [typed, setTyped] = useState("");
  const matches = compact(typed).length === 4 && compact(code).endsWith(compact(typed));
  const close = () => {
    if (matches) onDone();
  };
  return (
    <Dialog
      title="Save the recovery code"
      onClose={close}
      footer={
        <Button variant="primary" disabled={!matches} onClick={onDone}>
          I saved the code
        </Button>
      }
    >
      <p>Store this code offline, for example on paper. It is the only way to read team data if every machine is lost.</p>
      <p>The server cannot read the code and cannot show it again.</p>
      <div className="team-code" aria-label="Recovery code">
        {codeGroups(code).map((group, index) => (
          <span key={index}>{group}</span>
        ))}
      </div>
      <Field label="Type its last 4 characters" hint={matches ? "Matches. You can close this step." : undefined}>
        <input value={typed} maxLength={4} onChange={(event) => setTyped(event.target.value)} />
      </Field>
      <Banner tone="warn">Without this code or a machine, nobody can read the profiles.</Banner>
    </Dialog>
  );
}

export interface RecoveryEntryDialogProps {
  onRecovered(status: TeamStatusView): void;
  onClose(): void;
}

export function RecoveryEntryDialog({ onRecovered, onClose }: RecoveryEntryDialogProps) {
  const client = useCoreClient();
  const write = useWrite();
  const [code, setCode] = useState("");
  async function submit() {
    const result = await write.run(() => client.recoverTeam(compact(code)));
    if (result) onRecovered(result.status);
  }
  return (
    <Dialog
      title="Use the recovery code"
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={compact(code).length === 0 || write.busy} onClick={submit}>
            Recover keys
          </Button>
        </>
      }
    >
      <p>The code unlocks every group key on this machine. The owner saw it once, at team creation.</p>
      <Field label="Recovery code">
        <input value={code} onChange={(event) => setCode(event.target.value)} />
      </Field>
      {write.error ? <Banner tone="danger">{write.error.message}</Banner> : null}
    </Dialog>
  );
}
