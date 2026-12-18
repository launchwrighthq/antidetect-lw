// The smaller team dialogs of a tile: share a local profile into a group (spec 2.8), check a
// profile out for 1 to 7 days and cancel another machine's checkout (2.12), and the revision
// list with restore (2.9).

import { useState } from "react";
import { TEAM_CHECKOUT_MAX_DAYS } from "@antidetect/contracts";
import type { ProfileSummary, RevisionView, TeamGroupView } from "../../api/types.ts";
import { useCoreClient } from "../../app/CoreClientContext.tsx";
import { useAsync } from "../../app/useAsync.ts";
import { Button } from "../../ui/Button.tsx";
import { Field } from "../../ui/controls.tsx";
import { Dialog } from "../../ui/Dialog.tsx";
import { Banner } from "../../ui/layout.tsx";
import { formatBytes, formatDateTime, formatDay } from "./teamFormat.ts";
import { useWrite } from "./useWrite.ts";

export interface ProfileDialogProps {
  profile: ProfileSummary;
  onDone(message: string): void;
  onClose(): void;
}

export function groupLabel(group: TeamGroupView): string {
  return group.name ?? `Group ${group.id.slice(0, 8)}`;
}

export function ShareDialog({ profile, onDone, onClose }: ProfileDialogProps) {
  const client = useCoreClient();
  const write = useWrite();
  const groups = useAsync(() => client.listTeamGroups(), [client]);
  const [groupId, setGroupId] = useState("");
  const list = groups.state.status === "ready" ? groups.state.data : [];
  const chosen = groupId || list.find((group) => group.isDefault)?.id || list[0]?.id || "";

  async function share() {
    const done = await write.run(() => client.shareProfile(profile.id, chosen));
    if (done) onDone(`Shared ${profile.name}`);
  }

  return (
    <Dialog
      title={`Share ${profile.name}`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={chosen === "" || write.busy} onClick={share}>
            Share
          </Button>
        </>
      }
    >
      <p>The profile and its browser data go to the team server, encrypted with the group key.</p>
      <Field label="Team group">
        <select value={chosen} onChange={(event) => setGroupId(event.target.value)}>
          {list.map((group) => (
            <option key={group.id} value={group.id}>
              {groupLabel(group)}
            </option>
          ))}
        </select>
      </Field>
      {groups.state.status === "error" ? <Banner tone="danger">{groups.state.error.message}</Banner> : null}
      {write.error ? <Banner tone="danger">{write.error.message}</Banner> : null}
    </Dialog>
  );
}

export function CheckoutDialog({ profile, onDone, onClose }: ProfileDialogProps) {
  const client = useCoreClient();
  const write = useWrite();
  const [days, setDays] = useState(3);
  const valid = Number.isInteger(days) && days >= 1 && days <= TEAM_CHECKOUT_MAX_DAYS;
  const until = new Date(Date.now() + days * 86_400_000).toISOString();

  async function checkout() {
    const done = await write.run(() => client.checkoutProfile(profile.id, days));
    if (done) onDone(`Checked out ${profile.name}`);
  }

  return (
    <Dialog
      title={`Check out ${profile.name}`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!valid || write.busy} onClick={checkout}>
            Check out
          </Button>
        </>
      }
    >
      <p>The profile runs on this machine with no server until you check it in. Other machines see it locked.</p>
      <Field label="Days" hint={valid ? `Until ${formatDay(until)}.` : `1 to ${TEAM_CHECKOUT_MAX_DAYS} days.`}>
        <input
          type="number"
          min={1}
          max={TEAM_CHECKOUT_MAX_DAYS}
          value={days}
          onChange={(event) => setDays(Number(event.target.value))}
        />
      </Field>
      {write.error ? <Banner tone="danger">{write.error.message}</Banner> : null}
    </Dialog>
  );
}

export function CancelCheckoutDialog({ profile, onDone, onClose }: ProfileDialogProps) {
  const client = useCoreClient();
  const write = useWrite();
  const machine = profile.team?.lock.machineName ?? "the other machine";
  async function cancel() {
    // The core answers 204, so run returns true only after the call succeeds.
    const done = await write.run(async () => {
      await client.cancelCheckout(profile.id);
      return true;
    });
    if (done) onDone(`Cancelled the checkout of ${profile.name}`);
  }
  return (
    <Dialog
      title={`Cancel the checkout of ${profile.name}?`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Keep checkout</Button>
          <Button variant="danger" disabled={write.busy} onClick={cancel}>
            Cancel checkout
          </Button>
        </>
      }
    >
      <p>The profile becomes free for every machine. A later upload from {machine} becomes a conflict.</p>
      {write.error ? <Banner tone="danger">{write.error.message}</Banner> : null}
    </Dialog>
  );
}

export function RevisionsDialog({ profile, onDone, onClose }: ProfileDialogProps) {
  const client = useCoreClient();
  const write = useWrite();
  const revisions = useAsync<RevisionView[]>(() => client.listRevisions(profile.id), [client, profile.id]);

  async function restore(rev: number) {
    const done = await write.run(() => client.restoreRevision(profile.id, rev));
    if (done) onDone(`Restored revision ${rev} of ${profile.name}`);
  }

  return (
    <Dialog title={`Revisions of ${profile.name}`} wide onClose={onClose}>
      {revisions.state.status === "loading" ? <p>Loading revisions</p> : null}
      {revisions.state.status === "error" ? <Banner tone="danger">{revisions.state.error.message}</Banner> : null}
      {revisions.state.status === "ready" ? (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Revision</th>
                <th>Saved</th>
                <th>Machine</th>
                <th>User</th>
                <th>Size</th>
                <th aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {revisions.state.data.map((revision) => (
                <tr key={revision.rev}>
                  <td>
                    {revision.rev}
                    {revision.isHead ? " (newest)" : ""}
                  </td>
                  <td>{formatDateTime(revision.createdAt)}</td>
                  <td>{revision.machineName}</td>
                  <td>{revision.userEmail}</td>
                  <td>{formatBytes(revision.sizeBytes)}</td>
                  <td className="row-actions">
                    {revision.isHead ? null : (
                      <Button size="sm" disabled={write.busy} onClick={() => restore(revision.rev)}>
                        Restore
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {write.error ? <Banner tone="danger">{write.error.message}</Banner> : null}
    </Dialog>
  );
}
