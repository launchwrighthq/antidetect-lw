// Group key wraps (spec 2.6 flows 3 and 4). A machine reads its own wraps. An
// admin core reads the wraps it still owes and the groups due a new version,
// posts wraps, and rotates a group to version N+1 with a recovery wrap.
import type { FastifyInstance } from "fastify";
import type {
  KeyWrap,
  MissingWrap,
  PendingKeysResponse,
  PostWrapsRequest,
  RotateGroupRequest,
  TeamGroup,
} from "@antidetect/contracts";
import type { ServerContext } from "../context.ts";
import { badRequest, TeamHttpError } from "../errors.ts";
import { authorize, requireApprovedMachine } from "../auth/authorize.ts";
import { requireActor } from "../auth/requestAuth.ts";
import { storeWraps, toKeyWrap } from "../auth/wraps.ts";
import { idParams, wrapsSchema } from "./schemas.ts";
import { loadGroup } from "./groups.ts";

const wrapsBody = { type: "object", required: ["wraps"], properties: { wraps: wrapsSchema } } as const;
const rotateBody = {
  type: "object",
  required: ["version", "wraps"],
  properties: { version: { type: "integer", minimum: 2 }, wraps: wrapsSchema },
} as const;

// A wrap is owed to each approved machine of an active user who may read the
// group, at the current version, when the asking machine holds that version.
const MISSING_SQL = `
  WITH cur AS (SELECT group_id, max(version) AS version FROM group_keys GROUP BY group_id)
  SELECT g.id AS "groupId", cur.version, m.id AS "machineId", m.public_key AS "machinePublicKey"
  FROM machines m
  JOIN users u ON u.id = m.user_id AND u.disabled_at IS NULL
  JOIN groups g ON (u.role IN ('owner', 'admin')
                    OR EXISTS (SELECT 1 FROM group_grants gg WHERE gg.group_id = g.id AND gg.user_id = u.id))
  JOIN cur ON cur.group_id = g.id
  WHERE m.approved_at IS NOT NULL AND m.revoked_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM key_wraps w WHERE w.group_id = g.id AND w.version = cur.version AND w.machine_id = m.id)
    AND EXISTS (SELECT 1 FROM key_wraps w WHERE w.group_id = g.id AND w.version = cur.version AND w.machine_id = $1)
  ORDER BY g.id, m.id`;

const ROTATIONS_SQL = `
  SELECT k.group_id AS "groupId", k.version AS "currentVersion"
  FROM group_keys k
  WHERE k.rotation_due AND k.version = (SELECT max(version) FROM group_keys WHERE group_id = k.group_id)
  ORDER BY k.group_id`;

export function registerKeyRoutes(app: FastifyInstance, ctx: ServerContext): void {
  app.get("/v1/keys", async (request): Promise<KeyWrap[]> => {
    const actor = await requireActor(ctx, request);
    const rows = await ctx.db.query<KeyWrap>(
      `SELECT group_id AS "groupId", version, machine_id AS "machineId", wrapped
       FROM key_wraps WHERE machine_id = $1 ORDER BY group_id, version`,
      [actor.machineId],
    );
    return rows.map(toKeyWrap);
  });

  app.get("/v1/keys/pending", async (request): Promise<PendingKeysResponse> => {
    const actor = await requireActor(ctx, request);
    authorize(actor, "team.manage_members");
    requireApprovedMachine(actor);
    const missing = await ctx.db.query<MissingWrap>(MISSING_SQL, [actor.machineId]);
    const rotations = await ctx.db.query<{ groupId: string; currentVersion: number }>(ROTATIONS_SQL);
    return { missing, rotations };
  });

  app.post<{ Body: PostWrapsRequest }>("/v1/keys/wraps", { schema: { body: wrapsBody } }, async (request, reply) => {
    const actor = await requireActor(ctx, request);
    authorize(actor, "team.manage_members");
    requireApprovedMachine(actor);
    await ctx.db.tx((q) => storeWraps(q, request.body.wraps));
    return reply.status(204).send();
  });

  app.post<{ Params: { id: string }; Body: RotateGroupRequest }>(
    "/v1/groups/:id/rotate",
    { schema: { params: idParams, body: rotateBody } },
    async (request): Promise<TeamGroup> => {
      const actor = await requireActor(ctx, request);
      authorize(actor, "team.manage_members");
      requireApprovedMachine(actor);
      const groupId = request.params.id;
      const { version, wraps } = request.body;
      if (wraps.some((wrap) => wrap.groupId !== groupId || wrap.version !== version)) {
        throw badRequest(`every wrap of a rotation targets group ${groupId} version ${version}`);
      }
      await ctx.db.tx(async (q) => {
        const current = await q.query<{ version: number }>(
          "SELECT version FROM group_keys WHERE group_id = $1 ORDER BY version DESC FOR UPDATE",
          [groupId],
        );
        if (current.length === 0) throw badRequest(`group ${groupId} has no key`);
        if (version !== current[0]!.version + 1) {
          throw new TeamHttpError(409, "invalid_request", `group ${groupId} rotates to version ${current[0]!.version + 1}`);
        }
        const [recovery] = await q.query("SELECT 1 FROM recovery");
        if (recovery && !wraps.some((wrap) => wrap.machineId === null)) {
          throw badRequest("a rotation includes the wrap to the recovery key");
        }
        await q.query("UPDATE group_keys SET rotation_due = false WHERE group_id = $1", [groupId]);
        await q.query("INSERT INTO group_keys (group_id, version, created_at) VALUES ($1, $2, $3)", [
          groupId,
          version,
          ctx.now(),
        ]);
        await storeWraps(q, wraps);
      });
      return loadGroup(ctx.db, groupId);
    },
  );
}
