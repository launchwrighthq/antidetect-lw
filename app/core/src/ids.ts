// Identifiers the core writes for the rows it owns: proxies, proxy rules, proxy scripts and
// self-test runs.
// The profiles store issues its own profile and group ids. A UUID keeps two
// replicas from colliding on a generated id (instance-agnostic).

import { randomUUID } from "node:crypto";

export function newProxyId(): string {
  return `proxy-${randomUUID()}`;
}

export function newProxyRuleId(): string {
  return `rule-${randomUUID()}`;
}

export function newProxyScriptId(): string {
  return `script-${randomUUID()}`;
}

export function newSelfTestRunId(): string {
  return `selftest-${randomUUID()}`;
}
