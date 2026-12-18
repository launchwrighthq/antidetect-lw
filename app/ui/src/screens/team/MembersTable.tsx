// The members table of the Team section (team-sharing spec 2.15, board settings-team.svg): the
// user, the role, the groups and the machine count. An admin changes a role in the row and
// opens the group grants from the Groups cell. The kit has no table component, so this one uses
// the kit table classes.

import type { TeamGroupView, TeamMachineView, TeamMember, TeamRole, TeamStatusView } from "../../api/types.ts";
import { Button } from "../../ui/Button.tsx";
import { groupLabel } from "./ProfileTeamDialogs.tsx";
import { canTeam } from "./teamAccess.ts";
import { roleLabel } from "./teamFormat.ts";

const ASSIGNABLE: TeamRole[] = ["admin", "member", "viewer"];

export interface MembersTableProps {
  status: TeamStatusView;
  members: TeamMember[];
  groups: TeamGroupView[];
  machines: TeamMachineView[];
  onRoleChange(member: TeamMember, role: TeamRole): void;
  onEditGrants(member: TeamMember): void;
  onRemove(member: TeamMember): void;
}

export function memberGroups(member: TeamMember, groups: TeamGroupView[]): string {
  if (member.role === "owner" || member.role === "admin") return "All groups";
  if (member.grants.length === 0) return "No groups";
  return member.grants
    .map((grant) => {
      const group = groups.find((entry) => entry.id === grant.groupId);
      return `${group ? groupLabel(group) : grant.groupId} (${grant.level})`;
    })
    .join(", ");
}

export function MembersTable(props: MembersTableProps) {
  const { status, members, groups, machines } = props;
  return (
    <div className="table-wrap">
      <table className="table members-table">
        <thead>
          <tr>
            <th>User</th>
            <th>Role</th>
            <th>Groups</th>
            <th>Machines</th>
            <th aria-label="Actions" />
          </tr>
        </thead>
        <tbody>
          {members.map((member) => {
            const manage = member.id !== status.user?.id
              && canTeam(status, "team.manage_members", { targetRole: member.role });
            const count = machines.filter((machine) => machine.userId === member.id && machine.revokedAt === null).length;
            const grantable = manage && (member.role === "member" || member.role === "viewer");
            return (
              <tr key={member.id}>
                <td>{member.email}</td>
                <td>
                  {manage && member.role !== "owner" ? (
                    <select
                      aria-label={`Role of ${member.email}`}
                      value={member.role}
                      onChange={(event) => props.onRoleChange(member, event.target.value as TeamRole)}
                    >
                      {ASSIGNABLE.map((role) => (
                        <option key={role} value={role}>
                          {roleLabel(role)}
                        </option>
                      ))}
                    </select>
                  ) : (
                    roleLabel(member.role)
                  )}
                </td>
                <td>
                  {grantable ? (
                    <button
                      type="button"
                      className="link-button"
                      aria-label={`Groups of ${member.email}`}
                      onClick={() => props.onEditGrants(member)}
                    >
                      {memberGroups(member, groups)}
                    </button>
                  ) : (
                    memberGroups(member, groups)
                  )}
                </td>
                <td>{count}</td>
                <td className="row-actions">
                  {manage ? (
                    <Button size="sm" variant="quiet" className="btn-danger-text" onClick={() => props.onRemove(member)}>
                      Remove
                    </Button>
                  ) : null}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
