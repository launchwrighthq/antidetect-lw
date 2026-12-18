// The proxy and user agent a provider task may carry (captcha-solvers spec 2.7,
// D5). Only a fixed upstream proxy counts: a plain HTTP or SOCKS5 proxy with a
// host, a port and a login. The session manager stores no fixed proxy for a
// lease (provider or script source) or a TOR launch, so those give undefined. A
// page on a tab or domain proxy gives that proxy (tab-and-domain-proxy D13).

import type { ProxyConfig } from "@antidetect/contracts";
import type { LaunchedSession } from "../sessionManager.ts";
import type { SolverProxy } from "./types.ts";

const SCHEMES: Partial<Record<ProxyConfig["type"], SolverProxy["scheme"]>> = { HTTP: "http", SOCKS5: "socks5" };

export function solverProxyOf(config: ProxyConfig | null | undefined): SolverProxy | undefined {
  if (!config) return undefined;
  const scheme = SCHEMES[config.type];
  if (!scheme || !config.host || !config.username) return undefined;
  return {
    scheme,
    host: config.host,
    port: config.port,
    login: config.username,
    ...(config.password ? { password: config.password } : {}),
  };
}

export interface LaunchProxy {
  proxy: SolverProxy | undefined;
  userAgent: string;
}

// routed is the upstream of the rule that carries the page, null for a rule with a lease, and
// undefined for a page on the launch proxy.
export function launchProxyOf(
  session: Pick<LaunchedSession, "fixedProxy" | "userAgent">,
  routed?: ProxyConfig | null,
): LaunchProxy {
  return { proxy: solverProxyOf(routed === undefined ? session.fixedProxy : routed), userAgent: session.userAgent ?? "" };
}
