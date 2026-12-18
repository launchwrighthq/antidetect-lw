// The /v1/profiles routes of contracts/src/teamApi.ts. Each route resolves
// the actor, checks the spec 2.5 row for the profile's group, then calls a
// service. A member or viewer with no grant to the group gets 403.
import type { FastifyInstance, FastifyRequest } from "fastify";
import { LOCK_KINDS, type CreateRevisionRequest, type LockKind } from "@antidetect/contracts";
import type { ServerContext } from "../context.ts";
import type { Actor } from "../auth/actor.ts";
import { requireActor } from "../auth/requestAuth.ts";
import { authorize, requireApprovedMachine } from "../auth/authorize.ts";
import { badRequest } from "../errors.ts";
import { asFields, int, PROFILE_ID, profileIdParam, sha256, text } from "./bodyFields.ts";
import { readableGroups } from "./groupScope.ts";
import { isLive, loadLock, loadProfile, type ProfileRow } from "./profileRows.ts";
import { createProfile, deleteProfile, listProfiles, updateRecord } from "./profileRecords.ts";
import { acquireLock, cancelCheckout, forceTakeLock, heartbeat, releaseLock, requestStop } from "./runLocks.ts";
import { commitRevision, createRevision, downloadRevision, listRevisions } from "./revisions.ts";

interface ProfileCall {
  actor: Actor;
  profile: ProfileRow;
}

async function profileCall(ctx: ServerContext, request: FastifyRequest): Promise<ProfileCall> {
  const actor = await requireActor(ctx, request);
  const profile = await loadProfile(ctx.db, profileIdParam(request.params));
  authorize(actor, "profile.view", { groupId: profile.groupId });
  return { actor, profile };
}

function revParam(request: FastifyRequest): number {
  return int(asFields(request.params, "params"), "rev", 1);
}

function isLockKind(value: unknown): value is LockKind {
  return typeof value === "string" && (LOCK_KINDS as readonly string[]).includes(value);
}

function holder(actor: Actor) {
  return { userId: actor.userId, machineId: actor.machineId };
}

function registerRecordRoutes(app: FastifyInstance, ctx: ServerContext): void {
  app.get("/v1/profiles", async (request) => {
    const actor = await requireActor(ctx, request);
    return listProfiles(ctx, readableGroups(actor.subject));
  });

  app.post("/v1/profiles", async (request, reply) => {
    const actor = await requireActor(ctx, request);
    const body = asFields(request.body, "body");
    const groupId = text(body, "groupId");
    authorize(actor, "profile.create", { groupId });
    const created = await createProfile(
      ctx,
      { id: text(body, "id", PROFILE_ID), groupId, recordCt: text(body, "recordCt"), keyVersion: int(body, "keyVersion", 1) },
      actor.userId,
    );
    return reply.status(201).send(created);
  });

  app.patch("/v1/profiles/:id/record", async (request) => {
    const { actor, profile } = await profileCall(ctx, request);
    authorize(actor, "profile.edit", { groupId: profile.groupId });
    const body = asFields(request.body, "body");
    return updateRecord(ctx, profile.id, {
      recordCt: text(body, "recordCt"),
      expectedRecordVersion: int(body, "expectedRecordVersion", 1),
      keyVersion: int(body, "keyVersion", 1),
    });
  });

  app.delete("/v1/profiles/:id", async (request, reply) => {
    const { actor, profile } = await profileCall(ctx, request);
    authorize(actor, "profile.delete", { groupId: profile.groupId });
    await deleteProfile(ctx, profile.id);
    return reply.status(204).send();
  });
}

function registerLockRoutes(app: FastifyInstance, ctx: ServerContext): void {
  app.post("/v1/profiles/:id/lock", async (request) => {
    const { actor, profile } = await profileCall(ctx, request);
    authorize(actor, "profile.launch", { groupId: profile.groupId });
    requireApprovedMachine(actor);
    const body = asFields(request.body ?? {}, "body");
    const kind = body.kind ?? "run";
    if (!isLockKind(kind)) throw badRequest("kind must be run or checkout", { field: "kind" });
    const days = typeof body.days === "number" ? body.days : undefined;
    return acquireLock(ctx, profile.id, holder(actor), kind, days);
  });

  app.post("/v1/profiles/:id/lock/heartbeat", async (request) => {
    const { actor, profile } = await profileCall(ctx, request);
    return heartbeat(ctx, profile.id, actor.machineId, int(asFields(request.body, "body"), "fence", 0));
  });

  app.delete("/v1/profiles/:id/lock", async (request, reply) => {
    const { actor, profile } = await profileCall(ctx, request);
    const source = request.body ?? request.query;
    await releaseLock(ctx, profile.id, actor.machineId, int(asFields(source, "body"), "fence", 0));
    return reply.status(204).send();
  });

  app.post("/v1/profiles/:id/lock/takeover", async (request, reply) => {
    const { actor, profile } = await profileCall(ctx, request);
    const force = asFields(request.body ?? {}, "body").force === true;
    const lock = await loadLock(ctx.db, profile.id);
    const ownLock = lock !== null && lock.userId === actor.userId;
    if (force) {
      authorize(actor, lock === null ? "profile.launch" : "lock.take_stale", { groupId: profile.groupId, ownLock });
      requireApprovedMachine(actor);
      return forceTakeLock(ctx, profile.id, holder(actor));
    }
    authorize(actor, "lock.takeover", { groupId: profile.groupId, ownLock });
    if (!isLive(lock, ctx.now())) throw badRequest("no live lock; a stale lock takes force: true");
    await requestStop(ctx, lock, profile.id, actor.userId);
    return reply.status(202).send({});
  });

  app.delete("/v1/profiles/:id/checkout", async (request, reply) => {
    const { actor, profile } = await profileCall(ctx, request);
    authorize(actor, "lock.takeover", { groupId: profile.groupId, ownLock: false });
    await cancelCheckout(ctx, profile.id);
    return reply.status(204).send();
  });
}

function readRevisionBody(value: unknown): CreateRevisionRequest {
  const body = asFields(value, "body");
  return {
    parentRev: int(body, "parentRev", 0),
    fence: int(body, "fence", 0),
    sizeBytes: int(body, "sizeBytes", 0),
    sha256: sha256(body, "sha256"),
    keyVersion: int(body, "keyVersion", 1),
  };
}

function registerRevisionRoutes(app: FastifyInstance, ctx: ServerContext): void {
  app.post("/v1/profiles/:id/revisions", async (request, reply) => {
    const { actor, profile } = await profileCall(ctx, request);
    authorize(actor, "profile.launch", { groupId: profile.groupId });
    requireApprovedMachine(actor);
    return reply.status(201).send(await createRevision(ctx, profile.id, holder(actor), readRevisionBody(request.body)));
  });

  app.post("/v1/profiles/:id/revisions/:rev/commit", async (request) => {
    const { actor, profile } = await profileCall(ctx, request);
    authorize(actor, "profile.launch", { groupId: profile.groupId });
    const fence = int(asFields(request.body, "body"), "fence", 0);
    return commitRevision(ctx, profile.id, revParam(request), actor.machineId, fence);
  });

  app.get("/v1/profiles/:id/revisions", async (request) => {
    const { profile } = await profileCall(ctx, request);
    return listRevisions(ctx.db, profile.id);
  });

  app.get("/v1/profiles/:id/revisions/:rev/download", async (request) => {
    const { profile } = await profileCall(ctx, request);
    return downloadRevision(ctx, profile.id, revParam(request));
  });
}

export function registerProfileRoutes(app: FastifyInstance, ctx: ServerContext): void {
  registerRecordRoutes(app, ctx);
  registerLockRoutes(app, ctx);
  registerRevisionRoutes(app, ctx);
}
