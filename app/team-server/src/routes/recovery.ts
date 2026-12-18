// The recovery bundle of spec 2.6: the recovery public key and its private key
// sealed with a key from the recovery code. Owner only. GET /v1/recovery/wraps
// answers the group key wraps to the recovery key (flow 5). Owner only.
// GET /v1/recovery/public-key answers the public key alone to an owner or admin
// core, which wraps a new or rotated group key to recovery (flows 3 and 4).
import type { FastifyInstance } from "fastify";
import type { KeyWrap, RecoveryBundle, RecoveryKdf, RecoveryPublicKey } from "@antidetect/contracts";
import type { ServerContext } from "../context.ts";
import { notFound } from "../errors.ts";
import type { Actor } from "../auth/actor.ts";
import { authorize, forbidden } from "../auth/authorize.ts";
import { requireActor } from "../auth/requestAuth.ts";
import { toKeyWrap } from "../auth/wraps.ts";
import { ciphertextSchema } from "./schemas.ts";

const body = {
  type: "object",
  required: ["publicKey", "sealedPrivateKey", "kdf"],
  properties: {
    publicKey: { type: "string", minLength: 16, maxLength: 512 },
    sealedPrivateKey: ciphertextSchema,
    kdf: {
      type: "object",
      required: ["salt", "n", "r", "p"],
      properties: {
        salt: { type: "string", minLength: 1, maxLength: 256 },
        n: { type: "integer", minimum: 1024 },
        r: { type: "integer", minimum: 1 },
        p: { type: "integer", minimum: 1 },
      },
    },
  },
} as const;

function requireOwner(actor: Actor): void {
  if (actor.subject.role !== "owner") throw forbidden(actor, "team.transfer_owner", "only the owner holds the recovery key");
}

export function registerRecoveryRoutes(app: FastifyInstance, ctx: ServerContext): void {
  app.get("/v1/recovery", async (request): Promise<RecoveryBundle> => {
    requireOwner(await requireActor(ctx, request));
    const [row] = await ctx.db.query<{ publicKey: string; sealedPrivateKey: string; kdf: RecoveryKdf }>(
      `SELECT public_key AS "publicKey", sealed_private_key AS "sealedPrivateKey", kdf FROM recovery`,
    );
    if (!row) throw notFound("recovery bundle");
    return row;
  });

  app.get("/v1/recovery/public-key", async (request): Promise<RecoveryPublicKey> => {
    authorize(await requireActor(ctx, request), "team.manage_members");
    const [row] = await ctx.db.query<RecoveryPublicKey>(`SELECT public_key AS "publicKey" FROM recovery`);
    if (!row) throw notFound("recovery public key");
    return row;
  });

  app.post<{ Body: RecoveryBundle }>("/v1/recovery", { schema: { body } }, async (request, reply) => {
    requireOwner(await requireActor(ctx, request));
    const { publicKey, sealedPrivateKey, kdf } = request.body;
    await ctx.db.query(
      `INSERT INTO recovery (id, public_key, sealed_private_key, kdf, updated_at) VALUES (true, $1, $2, $3, $4)
       ON CONFLICT (id) DO UPDATE SET public_key = excluded.public_key, sealed_private_key = excluded.sealed_private_key,
         kdf = excluded.kdf, updated_at = excluded.updated_at`,
      [publicKey, sealedPrivateKey, JSON.stringify(kdf), ctx.now()],
    );
    return reply.status(204).send();
  });

  app.get("/v1/recovery/wraps", async (request): Promise<KeyWrap[]> => {
    requireOwner(await requireActor(ctx, request));
    const rows = await ctx.db.query<KeyWrap>(
      `SELECT group_id AS "groupId", version, machine_id AS "machineId", wrapped
       FROM key_wraps WHERE recovery ORDER BY group_id, version`,
    );
    return rows.map(toKeyWrap);
  });
}
