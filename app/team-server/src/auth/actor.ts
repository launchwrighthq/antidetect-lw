// The caller of one request, resolved from its session token (requestAuth.ts).
// subject is the permission subject of contracts/src/teamPermissions.ts; with
// an agent token it carries the token's cap.
import type { ScopedTeamSubject, TeamRole } from "@antidetect/contracts";

export interface Actor {
  userId: string;
  email: string;
  role: TeamRole;
  machineId: string;
  machineApproved: boolean;
  tokenId: string | null;
  subject: ScopedTeamSubject;
}
