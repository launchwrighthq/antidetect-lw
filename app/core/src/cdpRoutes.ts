// The CDP endpoint routes on the core's own listener (automation-port spec 2.4,
// D3). /json/version answers with the spoofed Browser and User-Agent of the
// launch; the bare path upgrades to the WebSocket of the bridge. Both pass the
// checks of cdpGuards.ts before anything else runs.

import websocket from "@fastify/websocket";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { CdpBridge } from "./cdpBridge.ts";
import { checkCdpRequest } from "./cdpGuards.ts";
import type { CdpAccess } from "./cdpToken.ts";

export interface CdpRouteSession {
  access: CdpAccess;
  bridge: CdpBridge;
  browser: string;
  userAgent: string;
}

export interface CdpRouteDeps {
  // The running session of a profile with the switch on, else undefined.
  cdpSession(profileId: string): CdpRouteSession | undefined;
  listenPort(): number | null;
}

interface CdpParams {
  profileId: string;
  token: string;
}

const PROTOCOL_VERSION = "1.3";
// Chrome's own DevTools server takes messages of this size (256 MiB).
const MAX_PAYLOAD = 256 * 1024 * 1024;

export function registerCdpRoutes(app: FastifyInstance, deps: CdpRouteDeps): void {
  void app.register(async (scope) => {
    await scope.register(websocket, { options: { maxPayload: MAX_PAYLOAD } });

    const guard = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
      const { profileId, token } = request.params as CdpParams;
      const session = deps.cdpSession(profileId);
      const refusal = checkCdpRequest(
        {
          peerAddress: request.socket.remoteAddress,
          host: request.headers.host,
          origin: request.headers.origin,
          profileId,
          token,
        },
        deps.listenPort(),
        session ? { access: session.access, busy: session.bridge.busy } : undefined,
      );
      if (refusal) await reply.code(refusal.status).send({ code: refusal.code, message: refusal.message });
    };

    const version = (request: FastifyRequest): Record<string, string> => {
      const { profileId } = request.params as CdpParams;
      const session = deps.cdpSession(profileId);
      if (!session) throw new Error(`profile ${profileId} stopped while its CDP version was read`);
      return {
        Browser: session.browser,
        "Protocol-Version": PROTOCOL_VERSION,
        "User-Agent": session.userAgent,
        webSocketDebuggerUrl: session.access.endpoint(session.bridge.connected).wsEndpoint,
      };
    };
    // Playwright reads <endpoint>/json/version/ with a trailing slash.
    scope.get("/cdp/:profileId/:token/json/version", { preHandler: guard }, version);
    scope.get("/cdp/:profileId/:token/json/version/", { preHandler: guard }, version);

    scope.route({
      method: "GET",
      url: "/cdp/:profileId/:token",
      preHandler: guard,
      handler: async (_request, reply) => {
        await reply.code(426).send({ code: "cdp_upgrade_required", message: "connect with a WebSocket client" });
      },
      wsHandler: (socket, request) => {
        const { profileId } = request.params as CdpParams;
        const session = deps.cdpSession(profileId);
        // Two upgrades can pass the guard at once; the bridge takes one.
        if (!session || !session.bridge.attach(socket)) socket.close(1013, "cdp_busy");
      },
    });
  });
}
