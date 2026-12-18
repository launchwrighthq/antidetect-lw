// Machine enrollment and session tokens (spec 2.4 steps 3 and 4, 2.6 flow 2).
// A new machine waits for approval, except the owner's first machine while
// the team has no approved machine.
import type { MachineEnrollment, TeamRole } from "@antidetect/contracts";
import type { Queryable } from "../db/pool.ts";
import { TEAM_SETUP_LOCK_KEY } from "../db/lockKeys.ts";
import { TeamHttpError } from "../errors.ts";
import { sessionExpiry } from "./requestAuth.ts";
import { newSecret, sha256Hex } from "./secrets.ts";

export interface EnrolledMachine {
  id: string;
  name: string;
  approved: boolean;
}

interface MachineRow {
  id: string;
  name: string;
  approvedAt: Date | null;
  revokedAt: Date | null;
}

// Runs inside a transaction: the advisory lock orders two first logins.
export async function enrollMachine(
  q: Queryable,
  user: { id: string; role: TeamRole },
  machine: MachineEnrollment,
  now: Date,
): Promise<EnrolledMachine> {
  await q.query("SELECT pg_advisory_xact_lock($1::bigint)", [TEAM_SETUP_LOCK_KEY]);
  const [known] = await q.query<MachineRow>(
    `SELECT id, name, approved_at AS "approvedAt", revoked_at AS "revokedAt"
     FROM machines WHERE user_id = $1 AND public_key = $2`,
    [user.id, machine.publicKey],
  );
  if (known?.revokedAt) throw new TeamHttpError(401, "unauthorized", "this machine was revoked; enroll a new key");
  if (known) {
    await q.query("UPDATE machines SET name = $2, os = $3, last_seen_at = $4 WHERE id = $1", [
      known.id,
      machine.name,
      machine.os,
      now,
    ]);
    return { id: known.id, name: machine.name, approved: known.approvedAt !== null };
  }
  let approve = false;
  if (user.role === "owner") {
    const [approved] = await q.query(
      "SELECT 1 FROM machines WHERE approved_at IS NOT NULL AND revoked_at IS NULL LIMIT 1",
    );
    approve = approved === undefined;
  }
  const [row] = await q.query<{ id: string }>(
    `INSERT INTO machines (user_id, name, public_key, os, approved_by, approved_at, last_seen_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
    [user.id, machine.name, machine.publicKey, machine.os, approve ? user.id : null, approve ? now : null, now],
  );
  return { id: row!.id, name: machine.name, approved: approve };
}

// Answers the token text; the database keeps only its sha256.
export async function createSession(q: Queryable, userId: string, machineId: string, now: Date): Promise<string> {
  const token = newSecret(32);
  await q.query(
    `INSERT INTO sessions (token_sha256, user_id, machine_id, created_at, last_used_at, expires_at)
     VALUES ($1, $2, $3, $4, $4, $5)`,
    [sha256Hex(token), userId, machineId, now, sessionExpiry(now)],
  );
  return token;
}
