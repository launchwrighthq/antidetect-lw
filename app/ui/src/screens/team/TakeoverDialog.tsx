// The takeover (team-sharing spec 2.7, D10, R206, R207, board dialogs.svg). A live lock gets a
// stop request: the holder stops within one heartbeat and uploads, then the profile launches
// here, 180 s at most. A stale lock is taken with force and the holder's upload is lost.

import { TEAM_TAKEOVER_WAIT_SECONDS } from "@antidetect/contracts";
import type { ProfileSummary } from "../../api/types.ts";
import { useCoreClient } from "../../app/CoreClientContext.tsx";
import { Button } from "../../ui/Button.tsx";
import { Dialog } from "../../ui/Dialog.tsx";
import { Banner } from "../../ui/layout.tsx";
import { formatClock } from "./teamFormat.ts";
import { useWrite } from "./useWrite.ts";

export interface TakeoverDialogProps {
  profile: ProfileSummary;
  onDone(message: string): void;
  onClose(): void;
}

export function TakeoverDialog({ profile, onDone, onClose }: TakeoverDialogProps) {
  const client = useCoreClient();
  const write = useWrite();
  const lock = profile.team!.lock;
  const stale = lock.state === "stale";
  const machine = lock.machineName ?? "another machine";
  const user = lock.userName ?? "another user";
  const since = lock.since ? ` since ${formatClock(lock.since)}` : "";

  async function confirm() {
    const done = await write.run(() => client.takeoverProfile(profile.id, stale));
    if (done) onDone(stale ? `Took over ${profile.name}` : `Asked ${machine} to stop ${profile.name}`);
  }

  return (
    <Dialog
      title={`Take over ${profile.name}?`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={write.busy} onClick={confirm}>
            {stale ? "Take over" : "Ask to stop"}
          </Button>
        </>
      }
    >
      {stale ? (
        <>
          <p>{machine} ran this profile for {user}{since}. Its lock expired with no upload.</p>
          <p>Take over starts this machine from the last saved version on the server.</p>
          <Banner tone="warn">A later upload from {machine} becomes a conflict. The log records the takeover.</Banner>
        </>
      ) : (
        <>
          <p>{machine} runs this profile for {user}{since}.</p>
          <p>
            Take over asks {machine} to stop the browser and upload its data. Then the profile launches here. This takes up
            to {Math.round(TEAM_TAKEOVER_WAIT_SECONDS / 60)} minutes.
          </p>
          <Banner tone="warn">{user} loses any page open there. The log records the takeover.</Banner>
        </>
      )}
      {write.error ? <Banner tone="danger">{write.error.message}</Banner> : null}
    </Dialog>
  );
}
