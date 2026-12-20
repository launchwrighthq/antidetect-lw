// The HTTP routes of the profile bar (one-window spec 2.4, 2.6, 2.12). The bar page in each member
// engine, the home screen and the desktop shell call them. The mode itself is the windowMode
// setting of /api/settings, and the dock side is the profileBarDock setting.

import type { FastifyInstance } from "fastify";
import type { ProfileBarStep } from "@antidetect/contracts";
import { unprocessable } from "../errors.ts";
import type { ProfileBarService } from "./profileBarService.ts";
import { SHELL_REQUEST_MAX_WAIT_MS } from "./shellRequests.ts";

function bodyField(body: unknown, field: string): unknown {
  return typeof body === "object" && body !== null ? (body as Record<string, unknown>)[field] : undefined;
}

function tabId(body: unknown): string {
  const id = bodyField(body, "id");
  if (typeof id !== "string" || id === "") throw unprocessable('the switch body has no id; send { "id": "<profile id>" }', { code: "invalid_tab" });
  return id;
}

function direction(body: unknown): ProfileBarStep {
  const value = bodyField(body, "direction");
  if (value === "next" || value === "previous") return value;
  throw unprocessable(`direction ${JSON.stringify(value)} is not "next" or "previous"`, { code: "invalid_direction" });
}

// Past the end is valid: the tab goes last.
function moveIndex(body: unknown): number {
  const value = bodyField(body, "index");
  if (typeof value === "number" && Number.isInteger(value) && value >= 0) return value;
  throw unprocessable(`index ${JSON.stringify(value)} is not a whole number from 0; send { "index": <0-based place> }`, { code: "invalid_index" });
}

function param(request: { params: unknown }, name: string): string {
  return (request.params as Record<string, string>)[name] ?? "";
}

// Absent waits the longest time.
function waitMs(query: unknown): number {
  const value = bodyField(query, "waitMs");
  if (value === undefined) return SHELL_REQUEST_MAX_WAIT_MS;
  const wait = typeof value === "string" && /^[0-9]{1,6}$/.test(value) ? Number(value) : Number.NaN;
  if (wait <= SHELL_REQUEST_MAX_WAIT_MS) return wait;
  throw unprocessable(`waitMs ${JSON.stringify(value)} is not a whole number from 0 to ${SHELL_REQUEST_MAX_WAIT_MS}`, { code: "invalid_wait" });
}

export function registerProfileBarRoutes(app: FastifyInstance, bar: () => ProfileBarService): void {
  app.get("/api/profile-bar", () => bar().state());
  app.post("/api/profile-bar/activation-token", (request, reply) => {
    bar().putActivationToken(bodyField(request.body, "token"));
    reply.code(204).send();
  });
  app.post("/api/profile-bar/switch", (request) => bar().switchTo(tabId(request.body)));
  app.post("/api/profile-bar/step", (request) => bar().step(direction(request.body)));
  app.post("/api/profile-bar/show", () => bar().show());
  app.delete("/api/profile-bar/tabs/:id", (request) => bar().removeTab(param(request, "id")));
  app.post("/api/profile-bar/tabs/:id/move", (request) => bar().moveTab(param(request, "id"), moveIndex(request.body)));
  app.post("/api/profile-bar/notices/:code/dismiss", (request) => bar().dismissNotice(param(request, "code")));
  // A long poll of the desktop shell. A poll that the shell drops gives back its turn.
  app.get("/api/shell/requests", (request, reply) => {
    const wait = waitMs(request.query);
    const dropped = new AbortController();
    reply.raw.on("close", () => dropped.abort());
    return bar().nextShellRequest(wait, dropped.signal);
  });
}
