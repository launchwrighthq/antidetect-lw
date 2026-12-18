// The machine approval (team-sharing spec 2.6 flow 2, R105, board dialogs.svg). It shows the
// 6-group fingerprint of the new key; the new machine shows the same groups. Approve makes this
// core wrap the group keys to the machine. Refuse revokes it.

import { useEffect, useState } from "react";
import type { TeamMachineView } from "../../api/types.ts";
import { useCoreClient } from "../../app/CoreClientContext.tsx";
import { Button } from "../../ui/Button.tsx";
import { Dialog } from "../../ui/Dialog.tsx";
import { Banner } from "../../ui/layout.tsx";
import { machineFingerprint } from "./keyFingerprint.ts";
import { useWrite } from "./useWrite.ts";

export interface ApproveMachineDialogProps {
  machine: TeamMachineView;
  onDone(): void;
  onClose(): void;
}

export function ApproveMachineDialog({ machine, onDone, onClose }: ApproveMachineDialogProps) {
  const client = useCoreClient();
  const write = useWrite();
  const [fingerprint, setFingerprint] = useState<string | null>(null);
  const [fingerprintError, setFingerprintError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    machineFingerprint(machine)
      .then((value) => active && setFingerprint(value))
      .catch((caught: unknown) => active && setFingerprintError(`The key of ${machine.name} cannot be read: ${String(caught)}`));
    return () => {
      active = false;
    };
  }, [machine]);

  async function decide(approve: boolean) {
    const done = await write.run(() =>
      approve ? client.approveTeamMachine(machine.id) : client.revokeTeamMachine(machine.id),
    );
    if (done) onDone();
  }

  return (
    <Dialog
      title={`Approve ${machine.name}?`}
      onClose={onClose}
      footer={
        <>
          <Button variant="quiet" className="btn-danger-text" disabled={write.busy} onClick={() => decide(false)}>
            Refuse
          </Button>
          <Button variant="primary" disabled={fingerprint === null || write.busy} onClick={() => decide(true)}>
            Approve
          </Button>
        </>
      }
    >
      <p>
        {machine.userEmail} signed in on a new machine. Compare this key with the one on that machine's screen.
      </p>
      <div className="team-code" aria-label="Key fingerprint">
        {(fingerprint ?? "").split(" ").filter(Boolean).map((group, index) => (
          <span key={index}>{group}</span>
        ))}
      </div>
      <p>Approve only when all six groups match. The machine then gets the keys of the groups its user may read.</p>
      {fingerprintError ? <Banner tone="danger">{fingerprintError}</Banner> : null}
      {write.error ? <Banner tone="danger">{write.error.message}</Banner> : null}
    </Dialog>
  );
}
