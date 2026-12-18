// The account half of the /v1 routes. The profile and event routes register
// next to these in app.ts.
import type { FastifyInstance } from "fastify";
import type { ServerContext } from "../context.ts";
import { registerAuthRoutes } from "./auth.ts";
import { registerGrantRoutes } from "./grants.ts";
import { registerGroupRoutes } from "./groups.ts";
import { registerHealthRoutes } from "./health.ts";
import { registerInviteRoutes } from "./invites.ts";
import { registerKeyRoutes } from "./keys.ts";
import { registerMachineRoutes } from "./machines.ts";
import { registerMemberRoutes } from "./members.ts";
import { registerRecoveryRoutes } from "./recovery.ts";
import { registerSetupRoutes } from "./setup.ts";
import { registerTokenRoutes } from "./tokens.ts";

export function registerAccountRoutes(app: FastifyInstance, ctx: ServerContext): void {
  registerHealthRoutes(app, ctx);
  registerSetupRoutes(app, ctx);
  registerAuthRoutes(app, ctx);
  registerInviteRoutes(app, ctx);
  registerMemberRoutes(app, ctx);
  registerGrantRoutes(app, ctx);
  registerMachineRoutes(app, ctx);
  registerGroupRoutes(app, ctx);
  registerKeyRoutes(app, ctx);
  registerRecoveryRoutes(app, ctx);
  registerTokenRoutes(app, ctx);
}
