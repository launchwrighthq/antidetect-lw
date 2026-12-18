// The server side of the spec 2.5 role table: canDo of
// contracts/src/teamPermissions.ts, or 403 forbidden_role {action, role}.
import { canDo, type TeamAction, type TeamActionContext } from "@antidetect/contracts";
import { TeamHttpError } from "../errors.ts";
import type { Actor } from "./actor.ts";

export function forbidden(actor: Actor, action: TeamAction, message?: string): TeamHttpError {
  const role = actor.subject.role;
  return new TeamHttpError(403, "forbidden_role", message ?? `role ${role} may not ${action}`, { action, role });
}

export function authorize(actor: Actor, action: TeamAction, ctx: TeamActionContext = {}): void {
  if (!canDo(actor.subject, action, ctx)) throw forbidden(actor, action);
}

// A call that only a session of an approved machine may make, such as one
// that hands out group key wraps.
export function requireApprovedMachine(actor: Actor): void {
  if (!actor.machineApproved) {
    throw new TeamHttpError(403, "machine_not_approved", "approve this machine first");
  }
}
