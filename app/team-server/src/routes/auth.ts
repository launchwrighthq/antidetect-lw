// Login, register by invite, logout and /v1/me (spec 2.4 steps 2 to 4).
import type { FastifyInstance } from "fastify";
import type {
  LoginRequest,
  LoginResponse,
  MachineEnrollment,
  MeResponse,
  RegisterRequest,
  TeamRole,
} from "@antidetect/contracts";
import type { ServerContext } from "../context.ts";
import type { Queryable } from "../db/pool.ts";
import { TeamHttpError } from "../errors.ts";
import { insertServerEvents } from "../events/eventStore.ts";
import { burnPasswordCheck, hashPassword, verifyPassword } from "../auth/password.ts";
import { loginBlockedUntil, recordLoginAttempt } from "../auth/loginThrottle.ts";
import { bearerToken, requireActor } from "../auth/requestAuth.ts";
import { createSession, enrollMachine } from "../auth/sessions.ts";
import { normalizeEmail, sha256Hex } from "../auth/secrets.ts";
import { emailSchema, machineSchema, passwordSchema } from "./schemas.ts";

const loginBody = {
  type: "object",
  required: ["email", "password", "machine"],
  properties: { email: emailSchema, password: { type: "string", maxLength: 1024 }, machine: machineSchema },
} as const;

const registerBody = {
  type: "object",
  required: ["inviteCode", "email", "password", "machine"],
  properties: {
    inviteCode: { type: "string", minLength: 1, maxLength: 256 },
    email: emailSchema,
    password: passwordSchema,
    machine: machineSchema,
  },
} as const;

interface UserRow {
  id: string;
  email: string;
  role: TeamRole;
  passwordHash: string;
  disabledAt: Date | null;
}

function invalidCredentials(): TeamHttpError {
  return new TeamHttpError(401, "invalid_credentials", "wrong e-mail or password");
}

// The server owns auth.signed_in and member.joined (spec 2.11): it writes them
// in the transaction of the session, and the core does not record them.
async function signIn(
  q: Queryable,
  ctx: ServerContext,
  user: { id: string; email: string; role: TeamRole },
  machine: MachineEnrollment,
): Promise<LoginResponse> {
  const now = ctx.now();
  const enrolled = await enrollMachine(q, user, machine, now);
  const sessionToken = await createSession(q, user.id, enrolled.id, now);
  await insertServerEvents(
    q,
    [{ action: "auth.signed_in", actorUserId: user.id, machineId: enrolled.id, detail: { machineName: enrolled.name } }],
    now,
  );
  return { sessionToken, user: { id: user.id, email: user.email, role: user.role }, machine: enrolled };
}

async function login(ctx: ServerContext, body: LoginRequest): Promise<LoginResponse> {
  const email = normalizeEmail(body.email);
  const now = ctx.now();
  const blockedUntil = await loginBlockedUntil(ctx.db, email, now);
  if (blockedUntil) {
    throw new TeamHttpError(429, "login_blocked", "too many wrong passwords; wait and try again", {
      retryAt: blockedUntil.toISOString(),
    });
  }
  const [user] = await ctx.db.query<UserRow>(
    `SELECT id, email, role, password_hash AS "passwordHash", disabled_at AS "disabledAt" FROM users WHERE email = $1`,
    [email],
  );
  const ok = user ? await verifyPassword(body.password, user.passwordHash) : (await burnPasswordCheck(body.password), false);
  if (!user || !ok || user.disabledAt) {
    await recordLoginAttempt(ctx.db, email, false, now);
    if (user) {
      await insertServerEvents(
        ctx.db,
        [{ action: "auth.sign_in_failed", actorUserId: user.id, machineId: null, detail: { machineName: body.machine.name } }],
        now,
      );
    }
    throw invalidCredentials();
  }
  return ctx.db.tx(async (q) => {
    await recordLoginAttempt(q, email, true, now);
    return signIn(q, ctx, user, body.machine);
  });
}

async function register(ctx: ServerContext, body: RegisterRequest): Promise<LoginResponse> {
  const email = normalizeEmail(body.email);
  const passwordHash = await hashPassword(body.password);
  return ctx.db.tx(async (q) => {
    const now = ctx.now();
    const [invite] = await q.query<{ role: TeamRole }>(
      `SELECT role FROM invites WHERE code_sha256 = $1 AND used_by IS NULL AND expires_at > $2 FOR UPDATE`,
      [sha256Hex(body.inviteCode.trim()), now],
    );
    if (!invite) throw new TeamHttpError(400, "invite_invalid", "the invite code is unknown, used or expired");
    const [taken] = await q.query("SELECT 1 FROM users WHERE email = $1", [email]);
    if (taken) throw new TeamHttpError(409, "email_taken", "a user with this e-mail exists");
    const [row] = await q.query<{ id: string }>(
      "INSERT INTO users (email, password_hash, role, created_at) VALUES ($1, $2, $3, $4) RETURNING id",
      [email, passwordHash, invite.role, now],
    );
    const user = { id: row!.id, email, role: invite.role };
    await q.query("UPDATE invites SET used_by = $2, used_at = $3 WHERE code_sha256 = $1", [
      sha256Hex(body.inviteCode.trim()),
      user.id,
      now,
    ]);
    const answer = await signIn(q, ctx, user, body.machine);
    await insertServerEvents(
      q,
      [{ action: "member.joined", actorUserId: user.id, machineId: answer.machine.id, detail: { targetUserId: user.id, role: user.role } }],
      now,
    );
    return answer;
  });
}

export function registerAuthRoutes(app: FastifyInstance, ctx: ServerContext): void {
  app.post<{ Body: LoginRequest }>("/v1/auth/login", { schema: { body: loginBody } }, (request) =>
    login(ctx, request.body),
  );

  app.post<{ Body: RegisterRequest }>("/v1/auth/register", { schema: { body: registerBody } }, async (request, reply) => {
    const answer = await register(ctx, request.body);
    void reply.status(201);
    return answer;
  });

  app.post("/v1/auth/logout", async (request, reply) => {
    const token = bearerToken(request);
    if (token) await ctx.db.query("DELETE FROM sessions WHERE token_sha256 = $1", [sha256Hex(token)]);
    return reply.status(204).send();
  });

  app.get("/v1/me", async (request): Promise<MeResponse> => {
    const actor = await requireActor(ctx, request);
    const [machine] = await ctx.db.query<{ name: string; revoked: boolean }>(
      `SELECT name, revoked_at IS NOT NULL AS revoked FROM machines WHERE id = $1`,
      [actor.machineId],
    );
    return {
      user: { id: actor.userId, email: actor.email, role: actor.role },
      role: actor.subject.role,
      grants: actor.subject.grants,
      machine: { id: actor.machineId, name: machine!.name, approved: actor.machineApproved, revoked: machine!.revoked },
    };
  });
}
