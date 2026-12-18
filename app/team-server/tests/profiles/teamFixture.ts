// Seeds users, machines, sessions, groups and grants straight into the
// database, and calls the server as one of those sessions. The profile, event
// and job tests share it; the account routes have their own tests.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { GroupLevel, TeamRole } from "@antidetect/contracts";
import type { Queryable } from "../../src/db/pool.ts";

export interface Member {
  userId: string;
  email: string;
  machineId: string;
  machineName: string;
  token: string;
}

export interface CallResult<T = Record<string, unknown>> {
  status: number;
  body: T;
}

const DAY_MS = 86_400_000;

export async function addGroup(q: Queryable, id: string, isDefault = false): Promise<void> {
  await q.query("INSERT INTO groups (id, name_ct, is_default) VALUES ($1, $2, $3)", [id, `ct-${id}`, isDefault]);
  await q.query("INSERT INTO group_keys (group_id, version) VALUES ($1, 1)", [id]);
}

export async function addUser(q: Queryable, role: TeamRole, label: string = role): Promise<string> {
  const email = `${label}-${randomBytes(3).toString("hex")}@team.example`;
  const [row] = await q.query<{ id: string }>(
    "INSERT INTO users (email, password_hash, role) VALUES ($1, 'test-only', $2) RETURNING id",
    [email, role],
  );
  return row!.id;
}

export async function addMachine(q: Queryable, userId: string, name: string, now: Date, approved = true): Promise<string> {
  const [row] = await q.query<{ id: string }>(
    `INSERT INTO machines (user_id, name, public_key, os, approved_by, approved_at)
     VALUES ($1, $2, $3, 'linux', $4, $5) RETURNING id`,
    [userId, name, `pk-${randomUUID()}`, approved ? userId : null, approved ? now : null],
  );
  return row!.id;
}

export async function addSession(q: Queryable, userId: string, machineId: string, now: Date): Promise<string> {
  const token = randomBytes(24).toString("base64url");
  const sha = createHash("sha256").update(token, "utf8").digest("hex");
  await q.query(
    `INSERT INTO sessions (token_sha256, user_id, machine_id, created_at, last_used_at, expires_at)
     VALUES ($1, $2, $3, $4, $4, $5)`,
    [sha, userId, machineId, now, new Date(now.getTime() + 30 * DAY_MS)],
  );
  return token;
}

export async function grant(q: Queryable, groupId: string, userId: string, level: GroupLevel): Promise<void> {
  await q.query("INSERT INTO group_grants (group_id, user_id, level) VALUES ($1, $2, $3)", [groupId, userId, level]);
}

// A user with one approved machine and a live session on it.
export async function addMember(q: Queryable, role: TeamRole, now: Date, label: string = role): Promise<Member> {
  const userId = await addUser(q, role, label);
  const [user] = await q.query<{ email: string }>("SELECT email FROM users WHERE id = $1", [userId]);
  const machineName = `${label}-machine`;
  const machineId = await addMachine(q, userId, machineName, now);
  return { userId, email: user!.email, machineId, machineName, token: await addSession(q, userId, machineId, now) };
}

// A second machine and session of the same user.
export async function secondMachine(q: Queryable, member: Member, now: Date, name: string): Promise<Member> {
  const machineId = await addMachine(q, member.userId, name, now);
  return { ...member, machineId, machineName: name, token: await addSession(q, member.userId, machineId, now) };
}

export async function call<T = Record<string, unknown>>(
  baseUrl: string,
  member: Member | null,
  method: string,
  path: string,
  body?: unknown,
): Promise<CallResult<T>> {
  const headers: Record<string, string> = {};
  if (member) headers.authorization = `Bearer ${member.token}`;
  if (body !== undefined) headers["content-type"] = "application/json";
  const answer = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const textBody = await answer.text();
  return { status: answer.status, body: (textBody === "" ? {} : JSON.parse(textBody)) as T };
}

export function sha256OfBytes(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

// A fake server clock that a test moves forward.
export class TestClock {
  constructor(private at: number = Date.parse("2026-11-23T10:00:00.000Z")) {}
  now = (): Date => new Date(this.at);
  advance(seconds: number): void {
    this.at += seconds * 1000;
  }
}
