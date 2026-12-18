// The proxy tools of tab-and-domain-proxy spec 2.9. They call the core functions of
// /api/profiles/:id/proxy/rules and /api/profiles/:id/tabs/:tab/proxy. No tool sets the profile
// proxy or renews a lease (spec 1.5). The domain tools and list_proxies also take a stopped
// profile, so they carry their own profile argument.

import type { McpToolDefinition } from "./mcpSchema.ts";
import { PROXY_RULE_DOMAINS_MAX } from "./proxyRules.ts";

export const PROXY_TOOL_NAMES = [
  "set_tab_proxy",
  "clear_tab_proxy",
  "set_domain_proxy",
  "clear_domain_proxy",
  "list_proxies",
] as const;

export type ProxyToolName = (typeof PROXY_TOOL_NAMES)[number];

// The proxy tools whose subject is the whole profile, launched or not.
export const PROXY_PROFILE_TOOL_NAMES = ["set_domain_proxy", "clear_domain_proxy", "list_proxies"] as const;

// A proxy line, or the source object of PATCH /api/profiles/:id, less its policy and gate.
export const proxyArgumentSchema = {
  anyOf: [
    { type: "string", description: "A proxy line, such as http://user:pass@host:port, socks5://host:port or host:port:user:pass. No scheme means HTTP." },
    {
      type: "object",
      description: "A manual proxy.",
      properties: {
        source: { type: "string", enum: ["static"] },
        type: { type: "string", enum: ["HTTP", "HTTPS", "SOCKS5"] },
        host: { type: "string" },
        port: { type: "integer", minimum: 1, maximum: 65535 },
        username: { type: "string" },
        password: { type: "string" },
      },
      required: ["type", "host", "port"],
      additionalProperties: false,
    },
    {
      type: "object",
      description: "A lease from a provider account that the core holds.",
      properties: {
        source: { type: "string", enum: ["provider"] },
        provider: { type: "string", enum: ["iproyal", "webshare"] },
        country: { type: "string", description: "A two-letter country code, such as US." },
        account: { type: "string" },
        lifetimeMinutes: { type: "integer", minimum: 1 },
      },
      required: ["source", "provider", "country"],
      additionalProperties: false,
    },
    {
      type: "object",
      description: "A proxy script of the core.",
      properties: {
        source: { type: "string", enum: ["script"] },
        scriptId: { type: "string" },
        country: { type: "string", description: "A two-letter country code, such as US." },
        params: { description: "An object with the parameters of the script." },
      },
      required: ["source", "scriptId"],
      additionalProperties: false,
    },
  ],
  description: "The proxy, as a proxy line or as an object.",
} as const;

const profileProperty = {
  profile: {
    type: "string",
    description:
      "A profile id or exact name, running or stopped. Omit it to use the focused profile. No match, or a name that two or more profiles share, fails with invalid_argument.",
  },
} as const;

const domainsProperty = {
  domains: {
    type: "array",
    items: { type: "string" },
    minItems: 1,
    maxItems: PROXY_RULE_DOMAINS_MAX,
    description: "Domains such as example.com. Each covers itself and its subdomains. A URL counts as its host.",
  },
} as const;

const tabProperty = { tab: { type: "string", description: "A tab id from list_tabs or new_tab." } } as const;

const ORDER = "The order for each request is: domain rule, tab proxy, profile proxy.";
const FAILURE =
  "The core checks the proxy first: one that does not answer fails with proxy_unreachable and changes nothing. A proxy that fails later blocks its own traffic and never falls back to another one.";
const WARNINGS =
  "warnings can hold timezone_mismatch (the exit does not match the time zone of the profile) and site_open_in_other_tab (a tab with another route shows the same site).";

export const proxyTools: readonly McpToolDefinition[] = [
  {
    name: "set_tab_proxy",
    description:
      `Give one tab its own proxy, for everything that its page loads, and reload the tab. ${ORDER} ${FAILURE} ` +
      "The tab keeps the proxy through navigation and a browser restart. A tab that its page opens takes the same proxy. Tabs still share cookies and the device. " +
      `Returns { tab, rule, exitIp, exitCountry, warnings }. ${WARNINGS} A toolbar popup or a side panel fails with not_normal_window.`,
    inputSchema: {
      type: "object",
      properties: { ...tabProperty, proxy: proxyArgumentSchema },
      required: ["tab", "proxy"],
      additionalProperties: false,
    },
  },
  {
    name: "clear_tab_proxy",
    description: "Take the proxy off a tab and reload it. The tab then uses the profile proxy. A tab with no proxy stays as it is. Returns { tab }.",
    inputSchema: { type: "object", properties: { ...tabProperty }, required: ["tab"], additionalProperties: false },
  },
  {
    name: "set_domain_proxy",
    description:
      `Send each request to these domains and their subdomains through one proxy, in every tab of the profile. ${ORDER} The longest domain wins. ` +
      "A page can load other hosts: they use the tab proxy or the profile proxy, so list them too or use set_tab_proxy for a whole page. " +
      `The rule stays with the profile until clear_domain_proxy. A call with the same domains replaces the proxy of their rule. A running profile applies it at once. ${FAILURE} A stopped profile saves it with no check. ` +
      `Returns { rule, exitIp, exitCountry, warnings }. ${WARNINGS} Fails with invalid_domain, domain_taken for a domain in another rule, and too_many_rules.`,
    inputSchema: {
      type: "object",
      properties: { ...domainsProperty, proxy: proxyArgumentSchema, ...profileProperty },
      required: ["domains", "proxy"],
      additionalProperties: false,
    },
  },
  {
    name: "clear_domain_proxy",
    description: "Take domains out of their domain rules. A rule with no domain left goes. Returns { removed }, the domains that were in a rule.",
    inputSchema: {
      type: "object",
      properties: { ...domainsProperty, ...profileProperty },
      required: ["domains"],
      additionalProperties: false,
    },
  },
  {
    name: "list_proxies",
    description:
      "List the proxies of the profile: the profile proxy, the domain rules and the tab proxies. Each has a label, the exit IP, the exit country and, for a rule, its domains or tabs and its state (unchecked, starting, ok, failed or missing) with a reason. No answer holds a username or a password.",
    inputSchema: { type: "object", properties: { ...profileProperty }, additionalProperties: false },
  },
];
