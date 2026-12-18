// One proxy rule in use by a running profile (tab-and-domain-proxy spec 2.4, 2.7): its local
// relay, and the upstream behind it. open gives the port at once. connect then starts the
// lease or checks the proxy. A relay with no upstream holds the first requests and then
// answers 502, so a rule that fails sends nothing anywhere else.

import type { ProxyConfig } from "@antidetect/contracts";
import { leaseFaultOf, leaseToProxyConfig, startRuleRelay, untilAborted, type Lease, type LeaseManager, type ProxyChecker, type ProxyCheckResult, type RuleRelay } from "@antidetect/proxy";
import type { ProxyLeaseService } from "../proxyLeases.ts";
import type { ProxyStore } from "../proxyStore.ts";
import { messageOf, ruleError } from "./ruleErrors.ts";

export interface LiveRule {
  // connect runs under this id. A changed domain rule connects under a spare id first.
  ruleId: string;
  readonly proxyId: string;
  readonly relay: RuleRelay;
  manager: LeaseManager | null;
  // The fixed upstream of a manual proxy, for a captcha provider task. null for a lease.
  upstream: ProxyConfig | null;
  state: "starting" | "ok" | "failed";
  reason: string | null;
  exitTimezone: string | null;
  // The lease that the failed check used. Another lease ends that failure.
  failedLease: Lease | null;
  // Aborts when the rule closes, which also stops its lease and its check. The reason is an Error.
  readonly closing: AbortController;
  // Settles when the last connect has ended, with or without success.
  connecting: Promise<void>;
}

export interface RuleRuntimeDeps {
  proxyStore: ProxyStore;
  proxyLeases: Pick<ProxyLeaseService, "launch" | "lastMessage">;
  checker: ProxyChecker;
  // Shortens the hold of the first requests in a test.
  holdMs?: number;
}

export interface RuleRuntime {
  open(ruleId: string, proxyId: string): Promise<LiveRule>;
  // Starts the upstream and checks it, until limit aborts. A failure closes the rule's traffic
  // and throws proxy_unreachable.
  connect(profileId: string, rule: LiveRule, timezone: string | null, limit?: AbortSignal): Promise<void>;
  // The connect of a launch: a failure marks the rule failed and throws nothing (spec 2.7).
  connectAtLaunch(profileId: string, rule: LiveRule): void;
  // Checks the upstream in use again and records the exit. An abort of limit is a failed check.
  check(rule: LiveRule, timezone: string | null, limit: AbortSignal): Promise<void>;
  // Stops the lease and answers each new request with 502. The port stays taken, so the table
  // of the engine never names the port of another relay.
  disconnect(rule: LiveRule): void;
  close(rule: LiveRule): Promise<void>;
}

function unreachable(reason: string, cause?: unknown): Error {
  return ruleError("proxy_unreachable", `the proxy does not answer: ${reason}`, cause);
}

// The result of work, or proxy_unreachable with the reason of the signal.
export function untilUnreachable<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return untilAborted(work, signal, (reason) => unreachable(messageOf(reason), reason));
}

// The state the answers show. A lease that gave up its renewals fails the rule.
export function ruleStateOf(rule: LiveRule, lastLeaseMessage: () => string | null): Pick<LiveRule, "state" | "reason"> {
  if (rule.manager?.state() === "fail") return { state: "failed", reason: lastLeaseMessage() ?? "every lease renewal failed" };
  if (rule.state === "failed" && rule.manager && rule.manager.current() !== rule.failedLease) return { state: "ok", reason: null };
  return { state: rule.state, reason: rule.reason };
}

// Aborts controller with the reason of signal. The result ends the link.
function abortWith(controller: AbortController, signal: AbortSignal): () => void {
  const abort = (): void => controller.abort(signal.reason);
  if (signal.aborted) abort();
  else signal.addEventListener("abort", abort, { once: true });
  return () => signal.removeEventListener("abort", abort);
}

function abortClosed(rule: LiveRule): void {
  rule.closing.abort(new Error("the rule closed"));
}

export function createRuleRuntime(deps: RuleRuntimeDeps): RuleRuntime {
  function relayProxy(rule: LiveRule): ProxyConfig {
    return { type: "HTTP", host: "127.0.0.1", port: rule.relay.port };
  }

  function take(rule: LiveRule, result: ProxyCheckResult): void {
    if (!result.reachable) throw unreachable(result.error ?? "the check reached no exit");
    rule.state = "ok";
    rule.reason = null;
    rule.exitTimezone = result.timezone || null;
  }

  function record(rule: LiveRule, result: ProxyCheckResult): void {
    if (!result.reachable) return;
    const at = new Date().toISOString();
    deps.proxyStore.recordCheck(rule.proxyId, result.exitIp ?? null, result.country ?? null, result.latencyMs ?? null, at, result.intel ?? null);
  }

  async function checkUpstream(rule: LiveRule, proxy: ProxyConfig, timezone: string | null, signal: AbortSignal): Promise<void> {
    const result = await deps.checker.check(proxy, timezone ?? undefined, signal);
    signal.throwIfAborted();
    record(rule, result);
    take(rule, result);
  }

  async function startLease(profileId: string, rule: LiveRule, timezone: string | null, signal: AbortSignal): Promise<boolean> {
    const lease = await deps.proxyLeases.launch(profileId, rule.proxyId, timezone, rule.ruleId, signal).catch((error: unknown) => {
      throw unreachable(messageOf(error), error);
    });
    if (!lease) return false;
    signal.throwIfAborted();
    rule.manager = lease.manager;
    rule.relay.setUpstream(lease.manager);
    if (lease.checked) take(rule, lease.checked);
    // A plain PAC script holds no lease, so the check goes through its routes.
    else await checkUpstream(rule, relayProxy(rule), timezone, signal);
    return true;
  }

  async function start(profileId: string, rule: LiveRule, timezone: string | null, signal: AbortSignal): Promise<void> {
    if (await startLease(profileId, rule, timezone, signal)) return;
    const upstream = await deps.proxyStore.toProxyConfig(rule.proxyId);
    if (!upstream) throw unreachable("the proxy of the rule no longer exists");
    signal.throwIfAborted();
    rule.upstream = upstream;
    rule.relay.setUpstream(upstream);
    await checkUpstream(rule, upstream, timezone, signal);
  }

  // A manual proxy has no lease to renew, so its own requests show that it died or came back.
  // A lease reports through its manager, and a connect or a check sets its own result.
  function requestFailed(rule: LiveRule, error: Error): void {
    if (rule.upstream === null || rule.state === "starting" || leaseFaultOf(error) === null) return;
    rule.state = "failed";
    rule.reason = error.message;
  }

  function requestServed(rule: LiveRule): void {
    if (rule.upstream === null || rule.state !== "failed") return;
    rule.state = "ok";
    rule.reason = null;
  }

  // A manual proxy keeps its upstream after a failed check: the check service can fail while
  // the proxy works, and a dead proxy answers 502 by itself. A rule with no upstream gets 502.
  // The lease that starts here stops with the rule, and with the limit only until it is in use.
  async function connect(profileId: string, rule: LiveRule, timezone: string | null, limit?: AbortSignal): Promise<void> {
    rule.state = "starting";
    rule.reason = null;
    const attempt = new AbortController();
    abortWith(attempt, rule.closing.signal);
    const release = limit ? abortWith(attempt, limit) : undefined;
    const run = untilUnreachable(start(profileId, rule, timezone, attempt.signal), attempt.signal)
      .catch((error: unknown) => {
        rule.state = "failed";
        rule.reason = messageOf(error);
        // The abort stopped the manager for good, so a later renew starts another one.
        if (attempt.signal.aborted) rule.manager = null;
        if (rule.manager === null && rule.upstream === null) rule.relay.fail();
        throw error;
      })
      .finally(release);
    rule.connecting = run.catch(() => undefined);
    return run;
  }

  return {
    async open(ruleId, proxyId) {
      const relay = await startRuleRelay({
        ...(deps.holdMs === undefined ? {} : { holdMs: deps.holdMs }),
        onUpstreamError: (error) => requestFailed(rule, error),
        onUpstreamOk: () => requestServed(rule),
      });
      const rule: LiveRule = {
        ruleId,
        proxyId,
        relay,
        manager: null,
        upstream: null,
        state: "starting",
        reason: null,
        exitTimezone: null,
        failedLease: null,
        closing: new AbortController(),
        connecting: Promise.resolve(),
      };
      return rule;
    },
    connect,
    // The state and the reason of the rule carry the failure to list_proxies and the dialog.
    connectAtLaunch(profileId, rule) {
      connect(profileId, rule, null).catch(() => undefined);
    },
    async check(rule, timezone, limit) {
      const lease = rule.manager?.current();
      const signal = AbortSignal.any([rule.closing.signal, limit]);
      const upstream = rule.upstream ?? (lease ? leaseToProxyConfig(lease) : relayProxy(rule));
      try {
        await untilAborted(checkUpstream(rule, upstream, timezone, signal), signal);
      } catch (error) {
        rule.state = "failed";
        rule.reason = messageOf(error);
        rule.failedLease = lease ?? null;
      }
    },
    disconnect(rule) {
      abortClosed(rule);
      rule.relay.fail();
    },
    async close(rule) {
      abortClosed(rule);
      await rule.relay.close();
    },
  };
}
