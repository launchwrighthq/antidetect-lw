// Runs each page request through its life: start, then the response at once
// or after its latency, or a failure. Every observer hears both steps: the
// capture, the response waits and the load state. It also keeps the
// readNetwork log, and it reads and writes cookies as the browser does. Each
// request takes a proxy route, and one with a missing rule fails at once.

import type { CaptureSource, DeviceConfig, NetworkRequest } from "@antidetect/contracts";
import type { CookieJar } from "./cookieJar.ts";
import { PROXY_CONNECTION_ERROR, REROUTED_ERROR, isMissingRule, sameRoute, type TakenRoute } from "./proxyRoutes.ts";
import { failExchange, finishExchange, startExchange, type Exchange, type RequestSpec } from "./traffic.ts";

export interface TrafficObserver {
  started(exchange: Exchange): void;
  finished(exchange: Exchange): void;
}

export interface RequestContext {
  device: DeviceConfig;
  initiatorUrl?: string;
  frameId?: string;
  navigationId?: string;
}

// What picks the route of a request. initiatorUrl names the site of a worker.
export interface RouteQuery {
  url: string;
  source: CaptureSource;
  initiatorUrl?: string;
}

interface InFlight {
  exchange: Exchange;
  query: RouteQuery;
  entry: NetworkRequest;
  timer: NodeJS.Timeout;
}

export class PageTraffic {
  private readonly observers: TrafficObserver[] = [];
  private readonly log: NetworkRequest[] = [];
  private readonly inFlight = new Set<InFlight>();
  private count = 0;

  constructor(
    private readonly cookies: CookieJar,
    private readonly now: () => number,
    private readonly routeFor: (query: RouteQuery) => TakenRoute,
  ) {}

  observe(observer: TrafficObserver): void {
    this.observers.push(observer);
  }

  // The start order of the last request. A response wait armed now matches
  // only requests with a higher order.
  get lastOrder(): number {
    return this.count;
  }

  get networkLog(): NetworkRequest[] {
    return this.log.map((entry) => ({ ...entry }));
  }

  // The net error of a document whose rule is missing, or undefined.
  routeError(url: string): string | undefined {
    return isMissingRule(this.routeFor({ url, source: "navigation" })) ? PROXY_CONNECTION_ERROR : undefined;
  }

  send(request: RequestSpec, context: RequestContext): Exchange {
    this.count += 1;
    const query: RouteQuery = {
      url: request.url,
      source: request.source,
      ...(context.initiatorUrl === undefined ? {} : { initiatorUrl: context.initiatorUrl }),
    };
    const route = this.routeFor(query);
    const spec: RequestSpec = isMissingRule(route) ? { ...request, response: { netError: PROXY_CONNECTION_ERROR }, latencyMs: 0 } : request;
    const cookieHeader = this.cookies.header(spec.url);
    const exchange = startExchange(
      spec,
      { ...context, route, ...(cookieHeader === undefined ? {} : { cookieHeader }) },
      `req-${this.count}`,
      this.count,
      this.now(),
    );
    const entry: NetworkRequest = { requestId: exchange.requestId, method: spec.method, url: spec.url, resourceType: spec.resourceType, startedAt: exchange.startedAt };
    this.log.push(entry);
    for (const observer of this.observers) observer.started(exchange);
    const latency = spec.latencyMs ?? 0;
    if (latency <= 0) {
      this.finish(exchange, spec, entry);
      return exchange;
    }
    const flight: InFlight = {
      exchange,
      query,
      entry,
      timer: setTimeout(() => {
        this.inFlight.delete(flight);
        this.finish(exchange, spec, entry);
      }, latency),
    };
    this.inFlight.add(flight);
    return exchange;
  }

  // A navigation of the main frame cancels the requests of the old document.
  abortAll(netError: string): void {
    for (const flight of [...this.inFlight]) this.abort(flight, netError);
  }

  // A new route table ends each open request that now takes another route.
  abortRerouted(): void {
    for (const flight of [...this.inFlight]) {
      if (!sameRoute(flight.exchange.route, this.routeFor(flight.query))) this.abort(flight, REROUTED_ERROR);
    }
  }

  // close: drop the requests with no observer call, as the process ends.
  reset(): void {
    for (const flight of this.inFlight) clearTimeout(flight.timer);
    this.inFlight.clear();
    this.log.length = 0;
  }

  private abort(flight: InFlight, netError: string): void {
    clearTimeout(flight.timer);
    this.inFlight.delete(flight);
    failExchange(flight.exchange, netError, this.now());
    flight.entry.endedAt = flight.exchange.endedAt ?? this.now();
    this.notifyFinished(flight.exchange);
  }

  private finish(exchange: Exchange, spec: RequestSpec, entry: NetworkRequest): void {
    finishExchange(exchange, spec, this.now());
    if (!("netError" in spec.response)) {
      for (const cookie of spec.response.setCookies ?? []) this.cookies.put(cookie);
    }
    if (exchange.status !== undefined) entry.status = exchange.status;
    if (exchange.endedAt !== undefined) entry.endedAt = exchange.endedAt;
    this.notifyFinished(exchange);
  }

  private notifyFinished(exchange: Exchange): void {
    for (const observer of this.observers) observer.finished(exchange);
  }
}
