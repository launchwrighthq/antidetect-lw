// Machines (spec 2.6 flow 2, 2.5 row "approve or revoke a machine"). Owner and
// admin act on every machine; a member or viewer on their own only. Approve
// stores the wraps of the approving core; revoke ends sessions and wraps.
import type { FastifyInstance } from "fastify";
import { canDo, type ApproveMachineRequest, type TeamMachine } from "@antidetect/contracts";
import type { ServerContext } from "../context.ts";
import type { Queryable } from "../db/pool.ts";
import { badRequest, notFound } from "../errors.ts";
import type { Actor } from "../auth/actor.ts";
import { authorize, requireApprovedMachine } from "../auth/authorize.ts";
import { removeMachineAccess } from "../auth/keyAccess.ts";
import { requireActor } from "../auth/requestAuth.ts";
import { storeWraps } from "../auth/wraps.ts";
import { uuidParams, wrapsSchema } from "./schemas.ts";

const approveBody = { type: "object", required: ["wraps"], properties: { wraps: wrapsSchema } } as const;

interface MachineRow {
  id: string;
  userId: string;
  userEmail: string;
  name: string;
  os: string;
  publicKey: string;
  approvedAt: Date | null;
  revokedAt: Date | null;
  lastSeenAt: Date | null;
}

const MACHINE_SELECT = `
  SELECT m.id, m.user_id AS "userId", u.email AS "userEmail", m.name, m.os, m.public_key AS "publicKey",
         m.approved_at AS "approvedAt", m.revoked_at AS "revokedAt", m.last_seen_at AS "lastSeenAt"
  FROM machines m JOIN users u ON u.id = m.user_id`;

function toMachine(row: MachineRow): TeamMachine {
  return {
    ...row,
    approvedAt: row.approvedAt?.toISOString() ?? null,
    revokedAt: row.revokedAt?.toISOString() ?? null,
    lastSeenAt: row.lastSeenAt?.toISOString() ?? null,
  };
}

async function loadMachine(q: Queryable, id: string): Promise<MachineRow> {
  const [row] = await q.query<MachineRow>(`${MACHINE_SELECT} WHERE m.id = $1`, [id]);
  if (!row) throw notFound(`machine ${id}`);
  return row;
}

// The owner may approve the machine they sit at without an approved machine:
// that is the recovery path of spec 2.6 flow 5, with wraps from the recovery key.
function checkApprover(actor: Actor, machine: MachineRow): void {
  if (actor.machineApproved) return;
  if (actor.subject.role === "owner" && machine.id === actor.machineId) return;
  requireApprovedMachine(actor);
}

export function registerMachineRoutes(app: FastifyInstance, ctx: ServerContext): void {
  app.get("/v1/machines", async (request): Promise<TeamMachine[]> => {
    const actor = await requireActor(ctx, request);
    const all = canDo(actor.subject, "machine.approve", { ownMachine: false });
    const rows = await ctx.db.query<MachineRow>(
      `${MACHINE_SELECT} ${all ? "" : "WHERE m.user_id = $1"} ORDER BY m.created_at`,
      all ? [] : [actor.userId],
    );
    return rows.map(toMachine);
  });

  app.post<{ Params: { id: string }; Body: ApproveMachineRequest }>(
    "/v1/machines/:id/approve",
    { schema: { params: uuidParams, body: approveBody } },
    async (request): Promise<TeamMachine> => {
      const actor = await requireActor(ctx, request);
      const machine = await loadMachine(ctx.db, request.params.id);
      authorize(actor, "machine.approve", { ownMachine: machine.userId === actor.userId });
      checkApprover(actor, machine);
      if (machine.revokedAt) throw badRequest(`machine ${machine.id} is revoked`);
      if (request.body.wraps.some((wrap) => wrap.machineId !== machine.id)) {
        throw badRequest(`every wrap of an approval targets machine ${machine.id}`);
      }
      await ctx.db.tx(async (q) => {
        await q.query(
          "UPDATE machines SET approved_at = coalesce(approved_at, $2), approved_by = coalesce(approved_by, $3) WHERE id = $1",
          [machine.id, ctx.now(), actor.userId],
        );
        await storeWraps(q, request.body.wraps);
      });
      return toMachine(await loadMachine(ctx.db, machine.id));
    },
  );

  app.post<{ Params: { id: string } }>(
    "/v1/machines/:id/revoke",
    { schema: { params: uuidParams } },
    async (request): Promise<TeamMachine> => {
      const actor = await requireActor(ctx, request);
      const machine = await loadMachine(ctx.db, request.params.id);
      authorize(actor, "machine.approve", { ownMachine: machine.userId === actor.userId });
      await ctx.db.tx(async (q) => {
        await q.query("UPDATE machines SET revoked_at = coalesce(revoked_at, $2) WHERE id = $1", [machine.id, ctx.now()]);
        await removeMachineAccess(q, [machine.id]);
      });
      return toMachine(await loadMachine(ctx.db, machine.id));
    },
  );
}
