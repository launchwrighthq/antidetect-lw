// The relay of one proxy rule (tab-and-domain-proxy spec 2.4, 2.7). It listens
// before its proxy is ready, so the engine gets the port at launch, and it holds
// the first requests until the owner names an upstream or a failure. It fails
// closed: with no working upstream each request gets 502, and a fixed upstream
// never opens a socket to the target itself.

import { PROXY_RULE_START_HOLD_MS, type ProxyConfig } from "@antidetect/contracts";
import { isLeaseManager, type DirectConnect } from "./leaseRoute.ts";
import type { LeaseManager } from "./lease/types.ts";
import { relayableType } from "./relay.ts";
import { answerBadGateway, createUpstreamForwarder, refuseTunnel } from "./relayForwarder.ts";
import { createSocketSet, listenRelay, type RelayHandlers } from "./relayListener.ts";
import { proxyLabel } from "./upstreamTunnel.ts";

export interface RuleRelayOptions {
  // How long a request waits for the first setUpstream or fail.
  holdMs?: number;
  // A request failed on the upstream. The message holds no credentials. A 502 of
  // the hold or of fail does not call it, because the owner caused that state.
  onUpstreamError?: (error: Error) => void;
  // The upstream carried a request.
  onUpstreamOk?: () => void;
  // Opens the socket of a DIRECT route of a lease, which reaches only loopback
  // and private addresses. Tests count calls.
  directConnect?: DirectConnect;
}

export interface RuleRelay {
  port: number;
  // Takes a fixed proxy with or without a login, or a started lease manager. The
  // owner keeps the manager and stops it. A different upstream ends the open
  // connections of the one before, so a rule never shows two exits.
  setUpstream(upstream: ProxyConfig | LeaseManager): void;
  // Answers each new request with 502, until a later setUpstream.
  fail(): void;
  // Ends the open tunnels and the held requests.
  close(): Promise<void>;
}

interface Carrier {
  upstream: ProxyConfig | LeaseManager;
  handlers: RelayHandlers;
  end(): void;
}

function createCarrier(upstream: ProxyConfig | LeaseManager, options: RuleRelayOptions): Carrier {
  const sockets = createSocketSet();
  let ended = false;
  const handlers = createUpstreamForwarder(upstream, {
    track: (socket) => sockets.add(socket),
    // A request that the end itself broke is no failure of the upstream.
    onUpstreamError: (error) => {
      if (!ended) options.onUpstreamError?.(error);
    },
    onUpstreamOk: () => {
      if (!ended) options.onUpstreamOk?.();
    },
    ...(options.directConnect ? { directConnect: options.directConnect } : {}),
  });
  return {
    upstream,
    handlers,
    end() {
      ended = true;
      sockets.end();
    },
  };
}

export async function startRuleRelay(options: RuleRelayOptions = {}): Promise<RuleRelay> {
  const holdMs = options.holdMs ?? PROXY_RULE_START_HOLD_MS;
  const held = new Set<() => void>();
  let state: "starting" | "ready" | "failed" | "closed" = "starting";
  let carrier: Carrier | null = null;

  const settled = (): Promise<void> => {
    if (state !== "starting") return Promise.resolve();
    return new Promise((resolve) => {
      const release = (): void => {
        clearTimeout(timer);
        held.delete(release);
        resolve();
      };
      const timer = setTimeout(release, holdMs);
      held.add(release);
    });
  };
  const enter = (next: "ready" | "failed" | "closed"): void => {
    state = next;
    for (const release of held) release();
  };
  // null after fail, and after a hold with no upstream.
  const route = (): RelayHandlers | null => (state === "ready" && carrier ? carrier.handlers : null);

  const sockets = createSocketSet();
  const listener = await listenRelay(
    {
      request: (req, res) =>
        void settled().then(() => {
          if (req.socket.destroyed) return;
          const target = route();
          if (target) target.request(req, res);
          else answerBadGateway(res);
        }),
      tunnel: (req, client, head) => {
        client.on("error", () => client.destroy());
        void settled().then(() => {
          if (client.destroyed) return;
          const target = route();
          if (target) target.tunnel(req, client, head);
          else refuseTunnel(client);
        });
      },
    },
    sockets,
  );

  return {
    port: listener.port,
    setUpstream(upstream) {
      if (state === "closed") throw new Error("the rule relay is closed");
      if (!isLeaseManager(upstream) && !relayableType(upstream)) {
        throw new Error(`a rule relay serves an HTTP, HTTPS or SOCKS5 proxy, not ${proxyLabel(upstream)}`);
      }
      if (carrier?.upstream !== upstream) {
        carrier?.end();
        carrier = createCarrier(upstream, options);
      }
      enter("ready");
    },
    fail() {
      if (state !== "closed") enter("failed");
    },
    close() {
      const closed = listener.close();
      carrier?.end();
      enter("closed");
      return closed;
    },
  };
}
