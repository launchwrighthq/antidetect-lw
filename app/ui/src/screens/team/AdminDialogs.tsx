// The admin dialogs of the Team section (team-sharing spec 2.4, 2.5): an invite code with a
// role, valid 7 days; an agent token capped at a role and groups, whose secret shows once; the
// group grants of a member; the removal of a member; and the revoke of a machine.

import { useState } from "react";
import { GROUP_LEVELS, TEAM_INVITE_DAYS, TEAM_ROLES } from "@antidetect/contracts";
import type {
  CreateInviteResponse,
  GroupGrant,
  GroupLevel,
  TeamGroupView,
  TeamMachineView,
  TeamMember,
  TeamRole,
  TeamStatusView,
} from "../../api/types.ts";
import { useCoreClient } from "../../app/CoreClientContext.tsx";
import { Button } from "../../ui/Button.tsx";
import { Field } from "../../ui/controls.tsx";
import { Dialog } from "../../ui/Dialog.tsx";
import { Banner } from "../../ui/layout.tsx";
import { groupLabel } from "./ProfileTeamDialogs.tsx";
import { formatDay, roleLabel } from "./teamFormat.ts";
import { useWrite } from "./useWrite.ts";

const DEFAULT_TOKEN_DAYS = 90;

interface DoneProps {
  onDone(message: string | null): void;
  onClose(): void;
}

export function InviteDialog({ onDone, onClose }: DoneProps) {
  const client = useCoreClient();
  const write = useWrite();
  const [role, setRole] = useState<TeamRole>("member");
  const [invite, setInvite] = useState<CreateInviteResponse | null>(null);

  async function create() {
    const created = await write.run(() => client.createTeamInvite(role));
    if (created) setInvite(created);
  }

  return (
    <Dialog
      title="Invite a member"
      onClose={invite ? () => onDone("Invite created") : onClose}
      footer={
        invite ? (
          <Button variant="primary" onClick={() => onDone("Invite created")}>
            Done
          </Button>
        ) : (
          <>
            <Button onClick={onClose}>Cancel</Button>
            <Button variant="primary" disabled={write.busy} onClick={create}>
              Create invite
            </Button>
          </>
        )
      }
    >
      {invite ? (
        <>
          <p>Send this code to the new user out of band. It works once, until {formatDay(invite.expiresAt)}.</p>
          <code className="team-secret" aria-label="Invite code">
            {invite.code}
          </code>
        </>
      ) : (
        <Field label="Role" hint={`The code works once, for ${TEAM_INVITE_DAYS} days.`}>
          <select value={role} onChange={(event) => setRole(event.target.value as TeamRole)}>
            {(["admin", "member", "viewer"] as const).map((option) => (
              <option key={option} value={option}>
                {roleLabel(option)}
              </option>
            ))}
          </select>
        </Field>
      )}
      {write.error ? <Banner tone="danger">{write.error.message}</Banner> : null}
    </Dialog>
  );
}

export interface TokenDialogProps extends DoneProps {
  status: TeamStatusView;
  groups: TeamGroupView[];
}

export function TokenDialog({ status, groups, onDone, onClose }: TokenDialogProps) {
  const client = useCoreClient();
  const write = useWrite();
  const ownRank = TEAM_ROLES.indexOf(status.role ?? "viewer");
  const roles = TEAM_ROLES.filter((role) => TEAM_ROLES.indexOf(role) >= ownRank);
  const [name, setName] = useState("");
  const [roleCap, setRoleCap] = useState<TeamRole>(roles.includes("member") ? "member" : roles[0]!);
  const [groupIds, setGroupIds] = useState<string[]>([]);
  const [days, setDays] = useState(DEFAULT_TOKEN_DAYS);
  const [token, setToken] = useState<string | null>(null);
  const ready = name.trim().length > 0 && groupIds.length > 0 && days >= 1;

  async function create() {
    const created = await write.run(() =>
      client.createAgentToken({ name: name.trim(), roleCap, groupIds, expiresInDays: days }),
    );
    if (created) setToken(created.token);
  }

  function toggle(id: string, on: boolean) {
    setGroupIds((current) => (on ? [...current, id] : current.filter((entry) => entry !== id)));
  }

  return (
    <Dialog
      title="New agent token"
      onClose={token ? () => onDone("Token created") : onClose}
      footer={
        token ? (
          <Button variant="primary" onClick={() => onDone("Token created")}>
            Done
          </Button>
        ) : (
          <>
            <Button onClick={onClose}>Cancel</Button>
            <Button variant="primary" disabled={!ready || write.busy} onClick={create}>
              Create token
            </Button>
          </>
        )
      }
    >
      {token ? (
        <>
          <p>Copy the token now. It shows only once. The agent sends it as a Bearer token.</p>
          <code className="team-secret" aria-label="Agent token">
            {token}
          </code>
        </>
      ) : (
        <>
          <Field label="Name" hint="The log shows this name, for example worker-desktop.">
            <input value={name} onChange={(event) => setName(event.target.value)} />
          </Field>
          <Field label="Role cap">
            <select value={roleCap} onChange={(event) => setRoleCap(event.target.value as TeamRole)}>
              {roles.map((role) => (
                <option key={role} value={role}>
                  {roleLabel(role)}
                </option>
              ))}
            </select>
          </Field>
          <fieldset className="team-groups">
            <legend>Groups</legend>
            {groups.map((group) => (
              <label key={group.id} className="team-check">
                <input
                  type="checkbox"
                  checked={groupIds.includes(group.id)}
                  onChange={(event) => toggle(group.id, event.target.checked)}
                />
                {groupLabel(group)}
              </label>
            ))}
          </fieldset>
          <Field label="Expires in days">
            <input type="number" min={1} value={days} onChange={(event) => setDays(Number(event.target.value))} />
          </Field>
        </>
      )}
      {write.error ? <Banner tone="danger">{write.error.message}</Banner> : null}
    </Dialog>
  );
}

export interface GrantsDialogProps extends DoneProps {
  member: TeamMember;
  groups: TeamGroupView[];
}

export function GrantsDialog({ member, groups, onDone, onClose }: GrantsDialogProps) {
  const client = useCoreClient();
  const write = useWrite();
  const [levels, setLevels] = useState<Record<string, GroupLevel | "none">>(() =>
    Object.fromEntries(member.grants.map((grant) => [grant.groupId, grant.level])),
  );

  async function save() {
    const grants: GroupGrant[] = Object.entries(levels)
      .filter((entry): entry is [string, GroupLevel] => entry[1] !== "none")
      .map(([groupId, level]) => ({ groupId, level }));
    const saved = await write.run(() => client.setTeamMemberGrants(member.id, grants));
    if (saved) onDone(`Saved the groups of ${member.email}`);
  }

  return (
    <Dialog
      title={`Groups of ${member.email}`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={write.busy} onClick={save}>
            Save groups
          </Button>
        </>
      }
    >
      <p>A grant never lifts the user above the {roleLabel(member.role)} role.</p>
      {groups.map((group) => (
        <Field key={group.id} label={groupLabel(group)}>
          <select
            value={levels[group.id] ?? "none"}
            onChange={(event) => setLevels({ ...levels, [group.id]: event.target.value as GroupLevel | "none" })}
          >
            <option value="none">No access</option>
            {GROUP_LEVELS.map((level) => (
              <option key={level} value={level}>
                {roleLabel(level)}
              </option>
            ))}
          </select>
        </Field>
      ))}
      {write.error ? <Banner tone="danger">{write.error.message}</Banner> : null}
    </Dialog>
  );
}

export interface RemoveMemberDialogProps extends DoneProps {
  member: TeamMember;
}

export function RemoveMemberDialog({ member, onDone, onClose }: RemoveMemberDialogProps) {
  const client = useCoreClient();
  const write = useWrite();
  async function remove() {
    const done = await write.run(async () => {
      await client.removeTeamMember(member.id);
      return true;
    });
    if (done) onDone(`Removed ${member.email}`);
  }
  return (
    <Dialog
      title={`Remove ${member.email}?`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="danger" disabled={write.busy} onClick={remove}>
            Remove
          </Button>
        </>
      }
    >
      <p>Their sessions and keys end at once. The next online admin core makes new group keys.</p>
      {write.error ? <Banner tone="danger">{write.error.message}</Banner> : null}
    </Dialog>
  );
}

export interface RevokeMachineDialogProps {
  machine: TeamMachineView;
  onDone(message: string): void;
  onClose(): void;
}

export function RevokeMachineDialog({ machine, onDone, onClose }: RevokeMachineDialogProps) {
  const client = useCoreClient();
  const write = useWrite();
  async function revoke() {
    const done = await write.run(async () => {
      await client.revokeTeamMachine(machine.id);
      return true;
    });
    if (done) onDone(`Revoked ${machine.name}`);
  }
  return (
    <Dialog
      title={`Revoke ${machine.name}?`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="danger" disabled={write.busy} onClick={revoke}>
            Revoke
          </Button>
        </>
      }
    >
      <p>The machine of {machine.userEmail} signs out at once. The next online admin core makes new group keys.</p>
      {write.error ? <Banner tone="danger">{write.error.message}</Banner> : null}
    </Dialog>
  );
}
