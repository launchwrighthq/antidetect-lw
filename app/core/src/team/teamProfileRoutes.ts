// The local core routes of team profiles (team-sharing spec 2.3): share,
// takeover, conflict resolve, revisions, checkout, check-in and the admin
// cancel. Each route parses the body and calls one team service; the error
// handler of httpApi.ts writes the code and fields of a refusal.

import type { FastifyInstance } from "fastify";
import { isLaunchDisplay, type LaunchDisplay } from "@antidetect/contracts";
import { HttpError, unprocessable } from "../errors.ts";
import type { LaunchAck, ProfileSummary } from "../dto.ts";
import type { TeamCheckout } from "./teamCheckout.ts";
import type { KeepSide, TeamConflicts } from "./teamConflicts.ts";
import type { TeamLaunchGate } from "./teamLaunchGate.ts";
import type { TeamProfileStore } from "./teamProfileStore.ts";
import type { TeamRevisions } from "./teamRevisions.ts";
import type { TeamSync } from "./teamSync.ts";

export interface TeamProfileRouteDeps {
  store: TeamProfileStore;
  sync: Pick<TeamSync, "share">;
  gate: Pick<TeamLaunchGate, "takeover" | "launchAfterRelease">;
  conflicts: Pick<TeamConflicts, "resolve">;
  revisions: TeamRevisions;
  checkout: TeamCheckout;
  launch(profileId: string, display: LaunchDisplay): Promise<LaunchAck>;
  summary(profileId: string): Promise<ProfileSummary>;
}

function idOf(request: { params: unknown }): string {
  return (request.params as { id: string }).id;
}

function bodyOf(request: { body: unknown }): Record<string, unknown> {
  const body = request.body;
  if (body === undefined || body === null) return {};
  if (typeof body !== "object" || Array.isArray(body)) throw unprocessable("the body is not a JSON object");
  return body as Record<string, unknown>;
}

export function registerTeamProfileRoutes(app: FastifyInstance, deps: TeamProfileRouteDeps): void {
  function requireTeam(profileId: string): void {
    if (!deps.store.get(profileId)) {
      throw new HttpError(409, `profile ${profileId} is not a team profile`, { code: "not_team_profile" });
    }
  }

  app.post("/api/profiles/:id/share", async (request, reply) => {
    const { groupId } = bodyOf(request);
    if (typeof groupId !== "string" || groupId === "") throw unprocessable('send {"groupId": "<team group id>"}');
    await deps.sync.share(idOf(request), groupId);
    reply.code(201);
    return deps.summary(idOf(request));
  });

  app.post("/api/profiles/:id/takeover", async (request) => {
    const id = idOf(request);
    requireTeam(id);
    const body = bodyOf(request);
    const display = body.display === undefined ? "visible" : body.display;
    if (!isLaunchDisplay(display)) throw unprocessable(`display ${JSON.stringify(display)} is not "visible" or "hidden"`, { code: "invalid_display" });
    await deps.gate.takeover(id, body.force === true);
    return deps.gate.launchAfterRelease(() => deps.launch(id, display));
  });

  app.post("/api/profiles/:id/sync/resolve", async (request) => {
    const id = idOf(request);
    requireTeam(id);
    const { keep } = bodyOf(request);
    if (keep !== "server" && keep !== "mine") throw unprocessable('send {"keep": "server"} or {"keep": "mine"}');
    await deps.conflicts.resolve(id, keep as KeepSide);
    return deps.summary(id);
  });

  app.get("/api/profiles/:id/revisions", async (request) => {
    requireTeam(idOf(request));
    return deps.revisions.list(idOf(request));
  });

  app.post("/api/profiles/:id/revisions/:rev/restore", async (request) => {
    const id = idOf(request);
    requireTeam(id);
    const rev = Number((request.params as { rev: string }).rev);
    if (!Number.isInteger(rev) || rev < 1) throw unprocessable("the revision is a whole number from 1");
    await deps.revisions.restore(id, rev);
    return deps.summary(id);
  });

  app.post("/api/profiles/:id/checkout", async (request) => {
    const id = idOf(request);
    requireTeam(id);
    await deps.checkout.checkout(id, bodyOf(request).days);
    return deps.summary(id);
  });

  app.post("/api/profiles/:id/checkin", async (request) => {
    const id = idOf(request);
    requireTeam(id);
    await deps.checkout.checkin(id);
    return deps.summary(id);
  });

  app.post("/api/profiles/:id/checkout/cancel", async (request, reply) => {
    const id = idOf(request);
    requireTeam(id);
    await deps.checkout.cancel(id);
    reply.code(204).send();
  });
}
