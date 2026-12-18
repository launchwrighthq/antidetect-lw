// The HTTP routes of the proxy rules (tab-and-domain-proxy spec 2.9, 2.10). Every failure
// answers { code, message }, as the tool route does.

import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { HttpError, unprocessable } from "../errors.ts";
import { toolHttpError } from "../toolRoute.ts";
import type { ProxyRuleActions } from "./ruleActions.ts";
import { queryNumber, TAB_PROXY_WAIT_MS, type TabProxyRequests } from "./tabProxyRequests.ts";

export interface ProxyRuleRouteDeps {
  rules: () => ProxyRuleActions;
  // Absent in a core with no tab menu loop: the route answers 501.
  tabRequests: () => TabProxyRequests | undefined;
}

function param(request: FastifyRequest, name: "id" | "ruleId" | "tab"): string {
  return (request.params as Record<string, string>)[name] ?? "";
}

function bodyOf(request: FastifyRequest, shape: string): Record<string, unknown> {
  const body = request.body;
  if (typeof body === "object" && body !== null && !Array.isArray(body)) return body as Record<string, unknown>;
  throw unprocessable(`the body is not an object; send ${shape}`, { code: "invalid_proxy" });
}

// A 500 goes to the service journal with its stack, and the client reads "internal error".
// A body can hold a login, so no line here prints it.
function answerError(error: unknown, request: FastifyRequest, reply: FastifyReply): void {
  const mapped = error instanceof HttpError && error.statusCode < 500 && error.code === undefined
    ? new HttpError(error.statusCode, error.message, { code: "invalid_argument" })
    : toolHttpError(error);
  if (mapped.statusCode === 500) {
    process.stderr.write(`${request.method} ${request.url} failed: ${error instanceof Error && error.stack ? error.stack : String(error)}\n`);
  }
  void reply.code(mapped.statusCode).send({ ...mapped.fields, code: mapped.code, message: mapped.message });
}

// Aborts when the client goes away, so its long poll leaves no waiter behind.
function clientGone(reply: FastifyReply): AbortSignal {
  const gone = new AbortController();
  reply.raw.once("close", () => gone.abort());
  return gone.signal;
}

export function registerProxyRuleRoutes(app: FastifyInstance, deps: ProxyRuleRouteDeps): void {
  app.addHook("preClose", (done) => {
    deps.tabRequests()?.close();
    done();
  });
  void app.register(async (scope) => {
    scope.setErrorHandler(answerError);
    const rules = "/api/profiles/:id/proxy/rules";
    const domainRules = "/api/profiles/:id/proxy/domain-rules";
    const tabProxy = "/api/profiles/:id/tabs/:tab/proxy";

    scope.get(rules, (request) => deps.rules().list(param(request, "id")));
    scope.post(`${rules}/:ruleId/check`, (request) => deps.rules().check(param(request, "id"), param(request, "ruleId")));
    scope.post(`${rules}/:ruleId/renew`, (request) => deps.rules().renew(param(request, "id"), param(request, "ruleId")));

    scope.post(domainRules, (request) => {
      const { domains, proxy } = bodyOf(request, '{ "domains": ["example.com"], "proxy": "http://host:port" }');
      return deps.rules().setDomainProxy(param(request, "id"), domains, proxy);
    });
    scope.put(domainRules, (request) => {
      const { rules: list } = bodyOf(request, '{ "rules": [{ "id"?: "rule-1", "domains": ["example.com"], "proxy"?: "http://host:port" }] }');
      return deps.rules().setDomainRules(param(request, "id"), list);
    });
    scope.patch(`${domainRules}/:ruleId`, (request) => {
      const { domains, proxy } = bodyOf(request, '{ "domains"?: ["example.com"], "proxy"?: "http://host:port" }');
      return deps.rules().changeDomainRule(param(request, "id"), param(request, "ruleId"), { domains, proxy });
    });
    scope.delete(`${domainRules}/:ruleId`, async (request, reply) => {
      await deps.rules().removeDomainRule(param(request, "id"), param(request, "ruleId"));
      reply.code(204).send();
    });

    scope.put(tabProxy, (request) => {
      const { proxy } = bodyOf(request, '{ "proxy": "http://host:port" }');
      return deps.rules().setTabProxy(param(request, "id"), param(request, "tab"), proxy);
    });
    scope.delete(tabProxy, (request) => deps.rules().clearTabProxy(param(request, "id"), param(request, "tab")));

    scope.get("/api/tab-proxy-requests", (request, reply) => {
      const requests = deps.tabRequests();
      if (!requests) throw new HttpError(501, "the tab menu requests are not set up in this core", { code: "tab_requests_unavailable" });
      const query = request.query as { since?: unknown; waitMs?: unknown };
      const since = queryNumber(query.since, "since", Number.MAX_SAFE_INTEGER);
      const waitMs = queryNumber(query.waitMs, "waitMs", TAB_PROXY_WAIT_MS);
      return requests.read({ ...(since === undefined ? {} : { since }), ...(waitMs === undefined ? {} : { waitMs }) }, clientGone(reply));
    });
  });
}
