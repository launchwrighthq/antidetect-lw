// The conflict (team-sharing spec 2.9, D11, R208, board dialogs.svg). It names both sides with
// the machine, the user, the time and the size. Keep server moves the local folder aside for
// 30 days and restores the head; keep mine uploads this machine's data as a new head.

import type { ConflictSide, ProfileSummary } from "../../api/types.ts";
import { useCoreClient } from "../../app/CoreClientContext.tsx";
import { Button } from "../../ui/Button.tsx";
import { Dialog } from "../../ui/Dialog.tsx";
import { Banner } from "../../ui/layout.tsx";
import { formatBytes, formatDateTime } from "./teamFormat.ts";
import { useWrite } from "./useWrite.ts";

export interface ConflictDialogProps {
  profile: ProfileSummary;
  onDone(message: string): void;
  onClose(): void;
}

export function ConflictDialog({ profile, onDone, onClose }: ConflictDialogProps) {
  const client = useCoreClient();
  const write = useWrite();
  const team = profile.team!;

  async function keep(side: "server" | "mine") {
    const done = await write.run(() => client.resolveSyncConflict(profile.id, side));
    if (done) onDone(side === "server" ? `Kept the server version of ${profile.name}` : `Uploaded this machine's ${profile.name}`);
  }

  return (
    <Dialog
      title={`${profile.name} has two versions`}
      wide
      onClose={onClose}
      footer={
        <>
          <Button disabled={write.busy} onClick={() => keep("server")}>
            Keep server
          </Button>
          <Button variant="primary" disabled={write.busy} onClick={() => keep("mine")}>
            Keep mine
          </Button>
        </>
      }
    >
      <p>The server did not take the last upload from this machine. Keep one version. The other stays in the revision list.</p>
      {team.conflict ? (
        <div className="conflict-sides">
          <Side title="This machine" side={team.conflict.mine} timeLabel="ended" />
          <Side title="Server" side={team.conflict.server} timeLabel={`revision ${team.sync.headRev},`} />
        </div>
      ) : (
        <p>
          This machine has revision {team.sync.localRev}; the server has revision {team.sync.headRev}.
        </p>
      )}
      {write.error ? <Banner tone="danger">{write.error.message}</Banner> : null}
    </Dialog>
  );
}

function Side({ title, side, timeLabel }: { title: string; side: ConflictSide; timeLabel: string }) {
  return (
    <section className="conflict-side" aria-label={title}>
      <h3>{title}</h3>
      <p>
        {side.machineName}, {side.userName}
      </p>
      <p>
        {timeLabel} {formatDateTime(side.at)}
      </p>
      <p>{formatBytes(side.sizeBytes)}</p>
    </section>
  );
}
