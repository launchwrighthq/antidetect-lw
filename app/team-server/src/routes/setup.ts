// POST /v1/setup (spec 2.4 step 1): the setup token creates the owner once;
// after the first user exists the route answers 410 setup_done.
import type { FastifyInstance } from "fastify";
import type { SetupRequest, SetupResponse } from "@antidetect/contracts";
import type { ServerContext } from "../context.ts";
import { TEAM_SETUP_LOCK_KEY } from "../db/lockKeys.ts";
import { TeamHttpError } from "../errors.ts";
import { hashPassword } from "../auth/password.ts";
import { normalizeEmail, safeEqual } from "../auth/secrets.ts";
import { emailSchema, passwordSchema } from "./schemas.ts";

const body = {
  type: "object",
  required: ["setupToken", "email", "password"],
  properties: { setupToken: { type: "string", minLength: 1, maxLength: 1024 }, email: emailSchema, password: passwordSchema },
} as const;

function setupDone(): TeamHttpError {
  return new TeamHttpError(410, "setup_done", "the team already has an owner");
}

async function hasUser(ctx: ServerContext): Promise<boolean> {
  const rows = await ctx.db.query("SELECT 1 FROM users LIMIT 1");
  return rows.length > 0;
}

export function registerSetupRoutes(app: FastifyInstance, ctx: ServerContext): void {
  app.post<{ Body: SetupRequest }>("/v1/setup", { schema: { body } }, async (request, reply): Promise<SetupResponse> => {
    if (await hasUser(ctx)) throw setupDone();
    if (!safeEqual(request.body.setupToken, ctx.config.setupToken)) {
      throw new TeamHttpError(401, "unauthorized", "the setup token does not match TEAM_SETUP_TOKEN");
    }
    const passwordHash = await hashPassword(request.body.password);
    const userId = await ctx.db.tx(async (q) => {
      await q.query("SELECT pg_advisory_xact_lock($1::bigint)", [TEAM_SETUP_LOCK_KEY]);
      const [existing] = await q.query("SELECT 1 FROM users LIMIT 1");
      if (existing) throw setupDone();
      const [row] = await q.query<{ id: string }>(
        "INSERT INTO users (email, password_hash, role, created_at) VALUES ($1, $2, 'owner', $3) RETURNING id",
        [normalizeEmail(request.body.email), passwordHash, ctx.now()],
      );
      return row!.id;
    });
    void reply.status(201);
    return { userId };
  });
}
