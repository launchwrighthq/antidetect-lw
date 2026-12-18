// The HTTP routes of the window synchronizer (window-synchronizer spec 2.12). Each route parses
// its body, calls the sync service and answers the shapes below, which app/ui codes its client
// against. A refusal is an HttpError, so the error handler of httpApi.ts answers its code.

import type { FastifyInstance } from "fastify";
import { isLaunchDisplay, type LaunchDisplay } from "@antidetect/contracts";
import type { SyncLayout } from "./windowArrange.ts";
import type { FollowerSnapshot, SyncJitter, SyncRunState } from "./syncTypes.ts";
import { invalidSyncArgument } from "./syncRefusals.ts";

export type SyncFollowerDto = FollowerSnapshot & { display: LaunchDisplay };

export interface SyncSetupDto {
  leaderId: string | null;
  followerIds: string[];
  jitter: SyncJitter;
  launchDisplay: LaunchDisplay;
}

export interface SyncState {
  state: SyncRunState;
  leader: { profileId: string; name: string } | null;
  followers: SyncFollowerDto[];
  setup: SyncSetupDto;
  ended: { reason: "leader_stopped" | "stopped"; at: string } | null;
  passwordNoticeAt: string | null;
}

export interface StartSyncRequest {
  leaderId: string;
  followerIds: string[];
  jitter: SyncJitter;
  launchDisplay: LaunchDisplay;
}

export interface ArrangeResultDto {
  positioned: number;
  sized: number;
  notice: "placement_unsupported" | null;
}

export interface TextPreviewDto {
  variants: Array<{ profileId: string; name: string; text: string }>;
}

export interface SendTextRequest {
  variants: Array<{ profileId: string; text: string }>;
}

export interface SendTextResultDto {
  results: Array<{ profileId: string; ok: boolean; code?: string }>;
}

// The service methods the routes reach. syncService.ts implements it.
export interface SyncControls {
  state(): Promise<SyncState>;
  start(request: StartSyncRequest): Promise<SyncState>;
  pause(): Promise<SyncState>;
  resume(): Promise<SyncState>;
  stop(): Promise<SyncState>;
  addFollower(profileId: string): Promise<SyncState>;
  dropFollower(profileId: string): Promise<SyncState>;
  resyncFollower(profileId: string): Promise<SyncState>;
  resumeFollower(profileId: string): Promise<SyncState>;
  picture(profileId: string): Promise<Buffer>;
  arrange(layout: SyncLayout): Promise<ArrangeResultDto>;
  previewText(text: string): Promise<TextPreviewDto>;
  sendText(request: SendTextRequest): Promise<SendTextResultDto>;
}

function objectBody(body: unknown): Record<string, unknown> {
  if (typeof body !== "object" || body === null || Array.isArray(body)) throw invalidSyncArgument("the body is not a JSON object");
  return body as Record<string, unknown>;
}

function stringField(body: Record<string, unknown>, key: string): string {
  const value = body[key];
  if (typeof value !== "string" || value === "") throw invalidSyncArgument(`${key} must be a non-empty string`);
  return value;
}

function stringList(body: Record<string, unknown>, key: string): string[] {
  const value = body[key];
  if (!Array.isArray(value) || !value.every((item) => typeof item === "string" && item !== "")) {
    throw invalidSyncArgument(`${key} must be a list of profile ids`);
  }
  return value as string[];
}

function jitterField(body: Record<string, unknown>): SyncJitter {
  const jitter = body.jitter;
  if (typeof jitter !== "object" || jitter === null) throw invalidSyncArgument("jitter must be { minMs, maxMs }");
  const { minMs, maxMs } = jitter as Record<string, unknown>;
  if (typeof minMs !== "number" || typeof maxMs !== "number") throw invalidSyncArgument("jitter.minMs and jitter.maxMs must be numbers");
  return { minMs, maxMs };
}

function displayField(body: Record<string, unknown>): LaunchDisplay {
  const display = body.launchDisplay ?? "hidden";
  if (!isLaunchDisplay(display)) throw invalidSyncArgument(`launchDisplay ${JSON.stringify(display)} is not "visible" or "hidden"`);
  return display;
}

export function parseStart(body: unknown): StartSyncRequest {
  const fields = objectBody(body);
  return {
    leaderId: stringField(fields, "leaderId"),
    followerIds: stringList(fields, "followerIds"),
    jitter: jitterField(fields),
    launchDisplay: displayField(fields),
  };
}

function parseLayout(body: unknown): SyncLayout {
  const layout = objectBody(body).layout;
  if (layout !== "grid" && layout !== "leader-left") throw invalidSyncArgument('layout must be "grid" or "leader-left"');
  return layout;
}

function parseText(body: unknown): string {
  const text = objectBody(body).text;
  if (typeof text !== "string") throw invalidSyncArgument("text must be a string");
  return text;
}

function parseSendText(body: unknown): SendTextRequest {
  const variants = objectBody(body).variants;
  const valid =
    Array.isArray(variants) &&
    variants.every((item: unknown) => {
      const entry = item as Record<string, unknown> | null;
      return typeof entry === "object" && entry !== null && typeof entry.profileId === "string" && typeof entry.text === "string";
    });
  if (!valid) throw invalidSyncArgument("variants must be a list of { profileId, text }");
  return { variants: (variants as Array<{ profileId: string; text: string }>).map(({ profileId, text }) => ({ profileId, text })) };
}

function followerId(request: { params: unknown }): string {
  return (request.params as { id: string }).id;
}

export function registerSyncRoutes(app: FastifyInstance, sync: () => SyncControls): void {
  app.get("/api/sync", () => sync().state());
  app.post("/api/sync", (request) => sync().start(parseStart(request.body)));
  app.post("/api/sync/pause", () => sync().pause());
  app.post("/api/sync/resume", () => sync().resume());
  app.post("/api/sync/stop", () => sync().stop());
  app.post("/api/sync/followers", (request) => sync().addFollower(stringField(objectBody(request.body), "profileId")));
  app.delete("/api/sync/followers/:id", (request) => sync().dropFollower(followerId(request)));
  app.post("/api/sync/followers/:id/resync", (request) => sync().resyncFollower(followerId(request)));
  app.post("/api/sync/followers/:id/resume", (request) => sync().resumeFollower(followerId(request)));
  app.get("/api/sync/followers/:id/picture", async (request, reply) => {
    const png = await sync().picture(followerId(request));
    return reply.header("cache-control", "no-store").type("image/png").send(png);
  });
  app.post("/api/sync/arrange", (request) => sync().arrange(parseLayout(request.body)));
  app.post("/api/sync/text/preview", (request) => sync().previewText(parseText(request.body)));
  app.post("/api/sync/text", (request) => sync().sendText(parseSendText(request.body)));
}
