// The route of one tunnel or request on a lease (programmable-proxy spec 2.3, 2.5,
// D4): the PAC targets in order, one lease renewal on an upstream failure, and
// the DIRECT guard that keeps every public host off a direct socket.

import { BlockList, connect as netConnect, isIP, type Socket } from "node:net";
import type { ProxyConfig } from "@antidetect/contracts";
import { isNetworkCode } from "./lease/networkFault.ts";
import { parsePacResult } from "./lease/pac.ts";
import { leaseToProxyConfig, type LeaseFault, type LeaseManager } from "./lease/types.ts";
import { authorityOf, UpstreamProxyError, type TunnelTarget } from "./upstreamTunnel.ts";

// Opens a socket straight to the target of a DIRECT route.
export type DirectConnect = (target: TunnelTarget) => Promise<Socket>;

// The only addresses a DIRECT route may reach (spec D4).
const DIRECT_ALLOWED = new BlockList();
DIRECT_ALLOWED.addSubnet("127.0.0.0", 8, "ipv4"); // publish-audit: allow the loopback range
DIRECT_ALLOWED.addSubnet("10.0.0.0", 8, "ipv4"); // publish-audit: allow a private range
DIRECT_ALLOWED.addSubnet("172.16.0.0", 12, "ipv4"); // publish-audit: allow a private range
DIRECT_ALLOWED.addSubnet("192.168.0.0", 16, "ipv4"); // publish-audit: allow a private range
DIRECT_ALLOWED.addAddress("::1", "ipv6");
DIRECT_ALLOWED.addSubnet("fc00::", 7, "ipv6");
DIRECT_ALLOWED.addSubnet("fe80::", 10, "ipv6");

export function isLeaseManager(upstream: ProxyConfig | LeaseManager): upstream is LeaseManager {
  return typeof (upstream as LeaseManager).current === "function";
}

// The fault of spec 2.2 for an error of the lease upstream, or null for an
// error that is not the upstream's. Only 503 and SOCKS replies 1 and 2 mean the
// proxy failed. A 502 or an unreachable-host reply is about the site, and
// renewing on it would rotate a sticky exit for a dead website. A network code
// is a failure of the host's own network, not of the address.
export function leaseFaultOf(error: unknown): LeaseFault | null {
  if (!(error instanceof UpstreamProxyError)) return null;
  if (error.status === 407 || error.code === "SOCKS_AUTH_REJECTED") return "auth_rejected";
  if (error.status === 503 || error.code === "SOCKS_REPLY_1" || error.code === "SOCKS_REPLY_2") return "unavailable";
  if (error.status !== undefined || error.code?.startsWith("SOCKS_REPLY_")) return null;
  if (isNetworkCode(error.code)) return "network";
  if (error.code === "ETIMEDOUT") return "timeout";
  return "connect_failed";
}

export function directAllowed(host: string): boolean {
  if (host.toLowerCase() === "localhost") return true;
  const family = isIP(host);
  if (family === 0) return false;
  return DIRECT_ALLOWED.check(host, family === 4 ? "ipv4" : "ipv6");
}

// Try each target of the PAC route in order (spec 2.5). attempt gets the proxy
// to use, or null for DIRECT. Nothing ever reaches a public host directly.
export async function throughRoute<T>(
  manager: LeaseManager,
  url: string,
  target: TunnelTarget,
  attempt: (proxy: ProxyConfig | null) => Promise<T>,
): Promise<T> {
  const targets = parsePacResult(await manager.route(url, target.host));
  const reasons: string[] = [];
  for (const pac of targets) {
    try {
      if (pac.kind === "upstream") return await throughLease(manager, attempt);
      if (pac.kind === "direct") {
        if (directAllowed(target.host)) return await attempt(null);
        reasons.push(`DIRECT to ${target.host} is refused: only localhost and loopback or private IP literals go direct`);
        continue;
      }
      if (pacProxyAllowed(manager.source, pac.host)) return await attempt({ type: pac.type, host: pac.host, port: pac.port });
      reasons.push(`the route names ${pac.host}, which is not in the upstreamHosts of ${manager.source.name}`);
    } catch (error) {
      reasons.push(error instanceof Error ? error.message : String(error));
    }
  }
  if (targets.length === 0) reasons.push(`the route of ${manager.source.name} names no usable target`);
  throw new UpstreamProxyError(`no route reached ${authorityOf(target)}: ${reasons.join("; ")}`);
}

// Spec 2.5 and D9. A plain PAC source with no upstreamHosts may name any proxy:
// it holds no lease and no secret, so no credential can leave through it.
function pacProxyAllowed(source: LeaseManager["source"], host: string): boolean {
  const hosts = source.upstreamHosts ?? [];
  if (source.plainPac && hosts.length === 0) return true;
  return hosts.some((listed) => listed.toLowerCase() === host.toLowerCase());
}

// One attempt on the current lease. An upstream failure renews the lease, or
// takes the lease that another request renewed to, and retries once. A request
// while recovering asks the manager for an early round and still fails closed.
async function throughLease<T>(manager: LeaseManager, attempt: (proxy: ProxyConfig) => Promise<T>): Promise<T> {
  const lease = manager.current();
  if (!lease && manager.state() === "recovering") {
    manager.wake();
    throw new UpstreamProxyError(
      `the ${manager.source.name} lease is recovering, so the relay fails closed until it recovers`,
    );
  }
  if (!lease) throw new UpstreamProxyError(`${manager.source.name} has no working lease, so the relay fails closed`);
  try {
    return await attempt(leaseToProxyConfig(lease));
  } catch (error) {
    const fault = leaseFaultOf(error);
    if (!fault) throw error;
    const message = (error as Error).message;
    const next = manager.current() === lease ? await manager.fault(fault, message) : manager.current();
    if (!next) throw new UpstreamProxyError(`${message}; the lease renewal failed, so the relay fails closed`);
    try {
      return await attempt(leaseToProxyConfig(next));
    } catch (retryError) {
      const retryFault = leaseFaultOf(retryError);
      if (retryFault && manager.current() === next) await manager.fault(retryFault, (retryError as Error).message);
      throw retryError;
    }
  }
}

export function connectDirect(target: TunnelTarget): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket = netConnect({ host: target.host, port: target.port });
    const onError = (error: Error): void => {
      socket.destroy();
      reject(new Error(`cannot reach ${authorityOf(target)} directly: ${error.message}`));
    };
    socket.once("error", onError);
    socket.once("connect", () => {
      socket.off("error", onError);
      resolve(socket);
    });
  });
}
