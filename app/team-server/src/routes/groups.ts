// Groups (spec 2.2, 2.6): the server keeps the id, the encrypted name and the
// key versions. Exactly one group is the default; the first group must be it.
import type { FastifyInstance } from "fastify";
import { effectiveGroupLevel, type CreateGroupRequest, type TeamGroup } from "@antidetect/contracts";
import type { ServerContext } from "../context.ts";
import type { Queryable } from "../db/pool.ts";
import { badRequest, notFound, TeamHttpError } from "../errors.ts";
import { authorize, requireApprovedMachine } from "../auth/authorize.ts";
import { requireActor } from "../auth/requestAuth.ts";
import { storeWraps } from "../auth/wraps.ts";
import { ciphertextSchema, idSchema, wrapsSchema } from "./schemas.ts";

const createBody = {
  type: "object",
  required: ["id", "nameCt", "isDefault", "wraps"],
  properties: { id: idSchema, nameCt: ciphertextSchema, isDefault: { type: "boolean" }, wraps: wrapsSchema },
} as const;

const GROUP_SELECT = `
  SELECT g.id, g.name_ct AS "nameCt", g.is_default AS "isDefault",
         k.version AS "keyVersion", k.rotation_due AS "rotationDue"
  FROM groups g
  JOIN LATERAL (SELECT version, rotation_due FROM group_keys WHERE group_id = g.id ORDER BY version DESC LIMIT 1) k ON true`;

export async function listGroups(q: Queryable): Promise<TeamGroup[]> {
  return q.query<TeamGroup>(`${GROUP_SELECT} ORDER BY g.created_at, g.id`);
}

export async function loadGroup(q: Queryable, id: string): Promise<TeamGroup> {
  const [row] = await q.query<TeamGroup>(`${GROUP_SELECT} WHERE g.id = $1`, [id]);
  if (!row) throw notFound(`group ${id}`);
  return row;
}

export function registerGroupRoutes(app: FastifyInstance, ctx: ServerContext): void {
  app.get("/v1/groups", async (request): Promise<TeamGroup[]> => {
    const actor = await requireActor(ctx, request);
    const groups = await listGroups(ctx.db);
    return groups.filter((group) => effectiveGroupLevel(actor.subject, group.id) !== null);
  });

  app.post<{ Body: CreateGroupRequest }>("/v1/groups", { schema: { body: createBody } }, async (request, reply) => {
    const actor = await requireActor(ctx, request);
    authorize(actor, "team.manage_members");
    requireApprovedMachine(actor);
    const { id, nameCt, isDefault, wraps } = request.body;
    if (wraps.some((wrap) => wrap.groupId !== id || wrap.version !== 1)) {
      throw badRequest(`every wrap of a new group targets group ${id} version 1`);
    }
    await ctx.db.tx(async (q) => {
      await q.query("LOCK TABLE groups IN SHARE ROW EXCLUSIVE MODE");
      const [known] = await q.query("SELECT 1 FROM groups WHERE id = $1", [id]);
      if (known) throw new TeamHttpError(409, "invalid_request", `group ${id} exists`);
      const [anyDefault] = await q.query("SELECT 1 FROM groups WHERE is_default");
      if (isDefault && anyDefault) throw new TeamHttpError(409, "invalid_request", "the team has a default group");
      if (!isDefault && !anyDefault) throw badRequest("the first group of a team is its default group");
      await q.query("INSERT INTO groups (id, name_ct, is_default, created_at) VALUES ($1, $2, $3, $4)", [
        id,
        nameCt,
        isDefault,
        ctx.now(),
      ]);
      await q.query("INSERT INTO group_keys (group_id, version, created_at) VALUES ($1, 1, $2)", [id, ctx.now()]);
      await storeWraps(q, wraps);
    });
    void reply.status(201);
    return loadGroup(ctx.db, id);
  });
}
