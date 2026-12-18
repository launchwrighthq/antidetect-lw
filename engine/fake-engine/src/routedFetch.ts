// One real GET on the route of a tab. The pages of the fake engine open no
// socket, so a test with real relays and fake upstreams uses this request to
// see which proxy gets the traffic, and that a dead one sends none elsewhere.

import http from "node:http";
import { PROXY_CONNECTION_ERROR, isMissingRule, type TakenRoute } from "./proxyRoutes.ts";

// The test-only request. It is not in ENGINE_METHODS.
export const FAKE_TAB_FETCH_METHOD = "fakeTabFetch";

// status and body come from the relay. netError means that no answer came.
// Both are absent on the route of the launch, where the fake opens no socket.
export interface TabFetchResult extends TakenRoute {
  status?: number;
  body?: string;
  netError?: string;
}

export async function fetchOnRoute(url: string, route: TakenRoute): Promise<TabFetchResult> {
  if (isMissingRule(route)) return { ...route, netError: PROXY_CONNECTION_ERROR };
  if (route.port === null) return route;
  const { port } = route;
  return new Promise((resolve) => {
    const fail = (error: Error): void => resolve({ ...route, netError: `${PROXY_CONNECTION_ERROR}: ${error.message}` });
    const request = http.get({ host: "127.0.0.1", port, path: url, headers: { Host: new URL(url).host }, agent: false }, (response) => {
      let body = "";
      response.setEncoding("utf8");
      response.on("data", (chunk: string) => (body += chunk));
      response.on("error", fail);
      response.on("end", () => resolve({ ...route, status: response.statusCode, body }));
    });
    request.on("error", fail);
  });
}
