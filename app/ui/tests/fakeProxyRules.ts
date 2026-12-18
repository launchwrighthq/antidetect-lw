// The proxy rule routes of the fake CoreClient (tab-and-domain-proxy spec 2.9) over one in-memory
// state, so a read after a write answers what the write did. A host that starts with "dead." does
// not answer, so a set with it fails the way the core refuses it.

import { vi } from "vitest";
import { CoreApiError, type CoreClient } from "../src/api/client.ts";
import type {
  DomainRuleEntry,
  ProfileProxyInput,
  ProxyRuleDto,
  ProxyRuleProxy,
  ProxyRulesDto,
  ProxyRuleWarning,
  TabInfo,
  TabProxyRequestEvent,
  TabProxyRequestPage,
} from "../src/api/types.ts";

export interface FakeRulesState {
  rules: ProxyRulesDto;
  // null: the profile does not run.
  tabs: TabInfo[] | null;
  // The answer of the next sets.
  exitCountry: string;
  warnings: ProxyRuleWarning[];
}

const PROFILE_ROUTE = { label: "HTTP gate.example.net:12321", exitIp: "203.0.113.7", exitCountry: "US" };

export function staticRule(id: string, patch: Partial<ProxyRuleDto> = {}): ProxyRuleDto {
  return {
    id,
    kind: "domain",
    domains: ["shop.example.com"],
    tabs: [],
    proxy: { source: "static", label: "HTTP 198.51.100.20:8080", type: "HTTP", host: "198.51.100.20", port: 8080, hasLogin: true },
    state: "ok",
    reason: null,
    exitIp: "198.51.100.20",
    exitCountry: "DE",
    ...patch,
  };
}

const IPROYAL: ProxyRuleProxy = {
  source: "provider",
  label: "IPRoyal, United States",
  provider: "iproyal",
  country: "US",
  lifetimeMinutes: 60,
};

// The three rules of the board screens.svg.
export function sampleDomainRules(): ProxyRuleDto[] {
  return [
    staticRule("r-shop"),
    staticRule("r-video", {
      domains: ["video.example.org", "cdn.example.org"],
      proxy: IPROYAL,
      exitIp: "198.51.100.31",
      exitCountry: "US",
    }),
    staticRule("r-bank", {
      domains: ["bank.example.net"],
      proxy: { source: "static", label: "SOCKS5 203.0.113.9:1080", type: "SOCKS5", host: "203.0.113.9", port: 1080, hasLogin: false },
      state: "failed",
      exitIp: null,
      exitCountry: null,
    }),
  ];
}

export function tab(id: string, title: string, patch: Partial<TabInfo> = {}): TabInfo {
  return { id, title, url: `https://www.example.com/${id}`, windowId: "w1", active: false, default: false, kind: "tab", pinned: false, ...patch };
}

// The four tabs of the board screens.svg. Two tabs share the rule r-tab.
export function boardState(): FakeRulesState {
  return {
    rules: {
      profile: PROFILE_ROUTE,
      domainRules: sampleDomainRules(),
      tabRules: [
        staticRule("r-tab", {
          kind: "tab",
          domains: [],
          tabs: ["t2", "t3"],
          proxy: { source: "static", label: "HTTP 198.51.100.44:8080", type: "HTTP", host: "198.51.100.44", port: 8080, hasLogin: true },
          exitIp: "198.51.100.44",
          exitCountry: "FR",
        }),
      ],
    },
    tabs: [
      tab("t1", "Inbox", { active: true, default: true }),
      tab("t2", "Example Shop: offers", { proxyRule: "r-tab" }),
      tab("t3", "Sign in to Example Shop", { proxyRule: "r-tab" }),
      tab("t4", "Search"),
    ],
    exitCountry: "DE",
    warnings: [],
  };
}

export function noRules(): FakeRulesState {
  return { rules: { profile: PROFILE_ROUTE, domainRules: [], tabRules: [] }, tabs: [tab("t1", "Inbox")], exitCountry: "DE", warnings: [] };
}

function answerProxy(input: ProfileProxyInput): ProxyRuleProxy {
  if (input.source === "provider") {
    return { source: "provider", label: `${input.provider}, ${input.country}`, provider: input.provider, country: input.country };
  }
  if (input.source === "script") return { source: "script", label: input.scriptId, scriptId: input.scriptId, country: input.country };
  const { type, host, port } = input;
  if (host.startsWith("dead.")) throw new CoreApiError(422, `the proxy ${host}:${port} does not answer`, "proxy_unreachable");
  return { source: "static", label: `${type} ${host}:${port}`, type, host, port, hasLogin: Boolean(input.username) };
}

export type ProxyRuleMethods = Pick<
  CoreClient,
  | "listProxyRules" | "setDomainRules" | "checkProxyRule" | "renewProxyRule"
  | "listTabs" | "setTabProxy" | "clearTabProxy" | "readTabProxyRequests"
>;

export function fakeProxyRuleCore(state: FakeRulesState = noRules()): ProxyRuleMethods {
  let made = 0;
  const all = () => [...state.rules.domainRules, ...state.rules.tabRules];
  const openTab = (id: string) => {
    if (state.tabs === null) throw new CoreApiError(409, "the profile is not running; launch it first", "not_launched");
    const found = state.tabs.find((entry) => entry.id === id);
    if (found === undefined) throw new CoreApiError(422, `no tab ${id}`, "no_such_tab");
    return found;
  };
  const answer = (rule: ProxyRuleDto) => ({ rule, exitIp: rule.exitIp, exitCountry: rule.exitCountry, warnings: state.warnings });
  const fresh = (input: ProfileProxyInput) => ({
    proxy: answerProxy(input),
    state: "ok" as const,
    reason: null,
    exitIp: "198.51.100.99",
    exitCountry: state.exitCountry,
  });
  const retry = async (_profileId: string, id: string) => {
    const rule = all().find((entry) => entry.id === id)!;
    return Object.assign(rule, { state: "ok", reason: null, exitIp: "198.51.100.99", exitCountry: state.exitCountry });
  };

  return {
    listProxyRules: vi.fn(async () => structuredClone(state.rules)),
    // All or nothing, as in the core: a throw leaves the state as it was.
    setDomainRules: vi.fn(async (_profileId: string, entries: DomainRuleEntry[]) => {
      const domains = entries.flatMap((entry) => entry.domains);
      const twice = domains.find((domain, index) => domains.indexOf(domain) !== index);
      if (twice !== undefined) throw new CoreApiError(422, `domain ${twice} is in two rules`, "domain_taken");
      const next = entries.map(({ id, domains: names, proxy }) => {
        const saved = state.rules.domainRules.find((rule) => rule.id === id);
        if (id !== undefined && saved === undefined) throw new CoreApiError(404, `no rule ${id}`, "no_such_rule");
        if (saved === undefined && proxy === undefined) throw new CoreApiError(422, "a new rule needs a proxy", "invalid_proxy");
        return { ...(saved ?? staticRule(`r-made-${++made}`)), domains: names, ...(proxy ? fresh(proxy) : {}) };
      });
      state.rules.domainRules = next;
      return { results: next.map(answer) };
    }),
    checkProxyRule: vi.fn(retry),
    renewProxyRule: vi.fn(retry),
    listTabs: vi.fn(async () => {
      if (state.tabs === null) throw new CoreApiError(409, "the profile is not running; launch it first", "not_launched");
      return structuredClone(state.tabs);
    }),
    setTabProxy: vi.fn(async (_profileId, id, proxy) => {
      const target = openTab(id);
      const rule = staticRule(`r-made-${++made}`, { kind: "tab", domains: [], tabs: [id], ...fresh(proxy) });
      state.rules.tabRules.push(rule);
      target.proxyRule = rule.id;
      return { ...answer(rule), tab: { ...target } };
    }),
    clearTabProxy: vi.fn(async (_profileId, id) => {
      const target = openTab(id);
      delete target.proxyRule;
      return { tab: { ...target } };
    }),
    // The core holds the read until a click comes.
    readTabProxyRequests: vi.fn(() => new Promise<TabProxyRequestPage>(() => undefined)),
  };
}

// A core that answers the cursor, then one page for each click() call.
export function clickSource() {
  let seq = 0;
  const waiting: ((page: TabProxyRequestPage) => void)[] = [];
  return {
    read: vi.fn<CoreClient["readTabProxyRequests"]>((query) =>
      query?.since === undefined
        ? Promise.resolve({ events: [], cursor: seq })
        : new Promise((resolve) => {
            waiting.push(resolve);
          }),
    ),
    click(event: Omit<TabProxyRequestEvent, "seq" | "at">) {
      seq += 1;
      const answer = waiting.shift();
      if (answer === undefined) throw new Error("no read waits for a click");
      answer({ events: [{ ...event, seq, at: 1_766_000_000_000 }], cursor: seq });
    },
  };
}
