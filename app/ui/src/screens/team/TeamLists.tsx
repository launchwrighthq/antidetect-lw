// The lists of the Team section (team-sharing spec 2.4 to 2.6, board settings-team.svg): the
// members with Invite (owner and admins only), the machines with Approve and Revoke, and the
// agent tokens with New token and Revoke.

import { useState, type ReactNode } from "react";
import type {
  AgentTokenRecord,
  TeamGroupView,
  TeamMachineView,
  TeamMember,
  TeamStatusView,
} from "../../api/types.ts";
import { useCoreClient } from "../../app/CoreClientContext.tsx";
import { useAsync } from "../../app/useAsync.ts";
import { Button } from "../../ui/Button.tsx";
import { Banner, Chip } from "../../ui/layout.tsx";
import { useToasts } from "../../ui/ToastProvider.tsx";
import { GrantsDialog, InviteDialog, RemoveMemberDialog, RevokeMachineDialog, TokenDialog } from "./AdminDialogs.tsx";
import { ApproveMachineDialog } from "./ApproveMachineDialog.tsx";
import { MembersTable } from "./MembersTable.tsx";
import { groupLabel } from "./ProfileTeamDialogs.tsx";
import { canTeam, isOwnUser, isTeamAdmin } from "./teamAccess.ts";
import { formatAgo, formatDay, roleLabel } from "./teamFormat.ts";

interface ListsData {
  members: TeamMember[];
  machines: TeamMachineView[];
  groups: TeamGroupView[];
  tokens: AgentTokenRecord[];
}

type ListDialog =
  | { kind: "none" }
  | { kind: "invite" }
  | { kind: "token" }
  | { kind: "grants"; member: TeamMember }
  | { kind: "remove"; member: TeamMember }
  | { kind: "approve"; machine: TeamMachineView }
  | { kind: "revoke"; machine: TeamMachineView };

export function TeamLists({ status }: { status: TeamStatusView }) {
  const client = useCoreClient();
  const admin = isTeamAdmin(status);
  // The lists pass through to the server, so an offline core does not ask for them.
  const offline = status.state === "offline";
  const { state, reload } = useAsync<ListsData | null>(async () => {
    if (offline) return null;
    const [members, machines, groups, tokens] = await Promise.all([
      admin ? client.listTeamMembers() : Promise.resolve([]),
      client.listTeamMachines(),
      client.listTeamGroups(),
      client.listAgentTokens(),
    ]);
    return { members, machines, groups, tokens };
  }, [client, admin, status.user?.id, offline]);
  const toasts = useToasts();
  const [dialog, setDialog] = useState<ListDialog>({ kind: "none" });

  if (state.status === "loading") return <p className="screen-status">Loading the team</p>;
  if (state.status === "error") return <Banner tone="danger">Could not read the team: {state.error.message}</Banner>;
  if (state.data === null) return <p className="team-empty">Members, machines and agent tokens show when the team server answers.</p>;
  const { members, machines, groups, tokens } = state.data;

  function done(message: string | null) {
    setDialog({ kind: "none" });
    if (message) toasts.show({ tone: "ok", text: message });
    reload();
  }

  async function runAndReload(action: () => Promise<unknown>, message: string) {
    try {
      await action();
    } catch (caught) {
      toasts.show({ tone: "danger", text: caught instanceof Error ? caught.message : String(caught) });
      return;
    }
    done(message);
  }

  return (
    <div className="team-lists">
      {admin ? (
        <>
          <SubHead title="Members">
            {canTeam(status, "team.manage_members", { targetRole: "member" }) ? (
              <Button variant="quiet" onClick={() => setDialog({ kind: "invite" })}>
                Invite
              </Button>
            ) : null}
          </SubHead>
          <MembersTable
            status={status}
            members={members}
            groups={groups}
            machines={machines}
            onRoleChange={(member, role) =>
              runAndReload(() => client.updateTeamMember(member.id, { role }), `${member.email} is now ${roleLabel(role)}`)
            }
            onEditGrants={(member) => setDialog({ kind: "grants", member })}
            onRemove={(member) => setDialog({ kind: "remove", member })}
          />
        </>
      ) : null}

      <SubHead title="Machines" />
      <MachineRows
        status={status}
        machines={machines}
        onApprove={(machine) => setDialog({ kind: "approve", machine })}
        onRevoke={(machine) => setDialog({ kind: "revoke", machine })}
      />

      <SubHead title="Agent tokens">
        <Button variant="quiet" onClick={() => setDialog({ kind: "token" })}>
          New token
        </Button>
      </SubHead>
      <TokenRows
        tokens={tokens}
        groups={groups}
        onRevoke={(token) => runAndReload(() => client.revokeAgentToken(token.id), `Revoked ${token.name}`)}
      />

      {dialog.kind === "invite" ? <InviteDialog onDone={done} onClose={() => setDialog({ kind: "none" })} /> : null}
      {dialog.kind === "token" ? (
        <TokenDialog status={status} groups={groups} onDone={done} onClose={() => setDialog({ kind: "none" })} />
      ) : null}
      {dialog.kind === "grants" ? (
        <GrantsDialog member={dialog.member} groups={groups} onDone={done} onClose={() => setDialog({ kind: "none" })} />
      ) : null}
      {dialog.kind === "remove" ? (
        <RemoveMemberDialog member={dialog.member} onDone={done} onClose={() => setDialog({ kind: "none" })} />
      ) : null}
      {dialog.kind === "revoke" ? (
        <RevokeMachineDialog machine={dialog.machine} onDone={done} onClose={() => setDialog({ kind: "none" })} />
      ) : null}
      {dialog.kind === "approve" ? (
        <ApproveMachineDialog
          machine={dialog.machine}
          onDone={() => done(`Decided on ${dialog.machine.name}`)}
          onClose={() => setDialog({ kind: "none" })}
        />
      ) : null}
    </div>
  );
}

function SubHead({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="team-sub-head">
      <h3>{title}</h3>
      {children}
    </div>
  );
}

interface MachineRowsProps {
  status: TeamStatusView;
  machines: TeamMachineView[];
  onApprove(machine: TeamMachineView): void;
  onRevoke(machine: TeamMachineView): void;
}

// A revoked machine leaves the list. This machine offers no Revoke: Sign out ends its session.
function MachineRows({ status, machines, onApprove, onRevoke }: MachineRowsProps) {
  const live = machines.filter((machine) => machine.revokedAt === null);
  return (
    <ul className="team-rows" aria-label="Machines">
      {live.map((machine) => {
        const allowed = canTeam(status, "machine.approve", { ownMachine: isOwnUser(status, null, machine.userId) });
        const waiting = machine.approvedAt === null;
        const self = machine.id === status.machine?.id;
        return (
          <li key={machine.id} className="team-row" aria-label={machine.name}>
            <strong>{machine.name}</strong>
            <span>{machine.userEmail}</span>
            {waiting ? (
              <Chip tone="warn">waiting for approval</Chip>
            ) : (
              <Chip tone="ok">approved</Chip>
            )}
            <span className="team-row-actions">
              {waiting && allowed ? (
                <Button size="sm" variant="primary" onClick={() => onApprove(machine)}>
                  Approve
                </Button>
              ) : null}
              {!waiting && !self && allowed ? (
                <Button size="sm" variant="quiet" className="btn-danger-text" onClick={() => onRevoke(machine)}>
                  Revoke
                </Button>
              ) : null}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

interface TokenRowsProps {
  tokens: AgentTokenRecord[];
  groups: TeamGroupView[];
  onRevoke(token: AgentTokenRecord): void;
}

function TokenRows({ tokens, groups, onRevoke }: TokenRowsProps) {
  const live = tokens.filter((token) => token.revokedAt === null);
  if (live.length === 0) return <p className="team-empty">No agent tokens.</p>;
  return (
    <ul className="team-rows" aria-label="Agent tokens">
      {live.map((token) => {
        const names = token.groupIds.map((id) => {
          const group = groups.find((entry) => entry.id === id);
          return group ? groupLabel(group) : id;
        });
        const used = token.lastUsedAt ? `used ${formatAgo(token.lastUsedAt)}` : "never used";
        return (
          <li key={token.id} className="team-row" aria-label={token.name}>
            <strong>{token.name}</strong>
            <span>{[roleLabel(token.roleCap), ...names].join(", ")}</span>
            <span className="team-row-meta">
              {used}, expires {formatDay(token.expiresAt)}
            </span>
            <span className="team-row-actions">
              <Button size="sm" variant="quiet" className="btn-danger-text" onClick={() => onRevoke(token)}>
                Revoke
              </Button>
            </span>
          </li>
        );
      })}
    </ul>
  );
}
