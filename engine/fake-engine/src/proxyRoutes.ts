// The proxy routes of the fake engine (tab-and-domain-proxy spec 2.4,
// engine-ipc.md "Proxy routes"). It holds the route table and records the
// route of each page request, so a test can assert the order of D1, the first
// request of a tab and that a failed rule takes no other route.

import { readFileSync } from "node:fs";
import {
  UNKNOWN_METHOD_CODE,
  routeOf,
  type Ok,
  type ProxyRouteTable,
  type SetProxyRoutesParams,
  type TabId,
} from "@antidetect/contracts";
import { EngineRpcError } from "./errors.ts";
import { FAKE_ENGINE_SWITCH_PREFIX } from "./loadedExtensions.ts";

// The engine ignores the routes switch, and the three proxy methods answer
// unknown_method, as an engine build before this spec.
export const NO_PROXY_ROUTES_SWITCH = `${FAKE_ENGINE_SWITCH_PREFIX}no-proxy-routes`;

// Test-only requests. They are not in ENGINE_METHODS.
export const FAKE_PROXY_ROUTES_METHOD = "fakeProxyRoutes";
export const FAKE_PROXY_ROUTE_OF_METHOD = "fakeProxyRouteOf";

// rule null is the proxy of the launch. A rule with port null is not in the
// table: its requests fail with PROXY_CONNECTION_ERROR.
export interface TakenRoute {
  rule: string | null;
  port: number | null;
}

export interface RoutedRequest extends TakenRoute {
  seq: number;
  tab: TabId;
  url: string;
  resourceType: string;
}

export interface ProxyRoutesRecord {
  // The value of PROXY_ROUTES_SWITCH, or null with no switch.
  switchPath: string | null;
  // Each table the engine took: the one of the switch file, then one per
  // setProxyRoutes call.
  tables: ProxyRouteTable[];
  // The table that routes the requests now.
  table: ProxyRouteTable;
  // The rule of each open tab, or null.
  tabRules: Record<TabId, string | null>;
  // Each request of the session that the pages sent, in order.
  requests: RoutedRequest[];
}

export const PROXY_CONNECTION_ERROR = "ERR_PROXY_CONNECTION_FAILED";
// The end of an open request whose route changed.
export const REROUTED_ERROR = "ERR_NETWORK_CHANGED";

export function isMissingRule(route: TakenRoute): boolean {
  return route.rule !== null && route.port === null;
}

export function sameRoute(a: TakenRoute, b: TakenRoute): boolean {
  return a.rule === b.rule && a.port === b.port;
}

function isText(value: unknown): value is string {
  return typeof value === "string" && value !== "";
}

function isPort(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 65535;
}

// A copy with the fields of the contract only.
function parseTable(value: unknown): ProxyRouteTable {
  const { routes, domains } = (value ?? {}) as { routes?: unknown; domains?: unknown };
  if (!Array.isArray(routes) || !Array.isArray(domains)) throw new Error("routes and domains must be lists");
  const table: ProxyRouteTable = { routes: [], domains: [] };
  for (const route of routes as ({ rule?: unknown; port?: unknown } | null)[]) {
    if (!isText(route?.rule) || !isPort(route.port)) throw new Error(`the route ${JSON.stringify(route)} needs a rule and a port`);
    table.routes.push({ rule: route.rule, port: route.port });
  }
  for (const entry of domains as ({ domain?: unknown; rule?: unknown } | null)[]) {
    if (!isText(entry?.domain) || !isText(entry.rule)) throw new Error(`the entry ${JSON.stringify(entry)} needs a domain and a rule`);
    table.domains.push({ domain: entry.domain, rule: entry.rule });
  }
  return table;
}

// A bad file stops the start, so no tab loads on a wrong route.
function readRoutesFile(path: string): ProxyRouteTable {
  try {
    return parseTable(JSON.parse(readFileSync(path, "utf8")));
  } catch (error) {
    throw new Error(`cannot read the proxy routes of ${path}: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
}

export class ProxyRoutes {
  private readonly tables: ProxyRouteTable[] = [];
  private requests: RoutedRequest[] = [];

  constructor(
    private readonly switchPath: string | null,
    readonly available: boolean,
  ) {
    if (switchPath !== null && available) this.tables.push(readRoutesFile(switchPath));
  }

  requireMethod(method: string): void {
    if (!this.available) throw new EngineRpcError(UNKNOWN_METHOD_CODE, `unknown method ${method}`);
  }

  set(params: SetProxyRoutesParams): Ok {
    try {
      this.tables.push(parseTable(params));
    } catch (error) {
      throw new EngineRpcError("invalid_argument", error instanceof Error ? error.message : String(error));
    }
    return { ok: true };
  }

  // The route of a request to the URL from a tab with this rule.
  take(url: string, tabRule: string | null): TakenRoute {
    const { routes, domains } = this.table();
    const rule = routeOf(new URL(url).hostname, tabRule, domains);
    return { rule, port: routes.find((route) => route.rule === rule)?.port ?? null };
  }

  log(request: Omit<RoutedRequest, "seq">): void {
    this.requests.push({ seq: this.requests.length + 1, ...request });
  }

  // A new session. The table stays, as the switch belongs to the process.
  clearLog(): void {
    this.requests = [];
  }

  record(tabRules: Record<TabId, string | null>): ProxyRoutesRecord {
    return structuredClone({ switchPath: this.switchPath, tables: this.tables, table: this.table(), tabRules, requests: this.requests });
  }

  private table(): ProxyRouteTable {
    return this.tables.at(-1) ?? { routes: [], domains: [] };
  }
}
