// The site_open_in_other_tab warning of a set (tab-and-domain-proxy spec 2.6): another open
// tab takes another route to the same site, so the site sees one login from two addresses.

import { isIpLiteral, routeOf, type ProxyRouteDomain, type TabInfo } from "@antidetect/contracts";

// A second level that registries sell names under, such as "co" in example.co.uk. The core has
// no public suffix list, so a rare registry reads one label too short and the warning shows
// for two of its sites. A warning never blocks.
const SHARED_SECOND_LEVEL = new Set(["ac", "co", "com", "edu", "gob", "gov", "go", "mil", "ne", "net", "or", "org"]);

// The site of a host: the registrable domain, the whole IP address, or the host itself.
export function siteOf(host: string): string {
  if (isIpLiteral(host)) return host;
  const labels = host.split(".");
  const shared = labels.length > 2 && labels.at(-1)!.length === 2 && SHARED_SECOND_LEVEL.has(labels.at(-2)!);
  return labels.slice(shared ? -3 : -2).join(".");
}

// The host of a web page, or null for a page with no site, such as about:blank.
export function pageHostOf(url: string): string | null {
  if (!URL.canParse(url)) return null;
  const { protocol, hostname } = new URL(url);
  return protocol === "http:" || protocol === "https:" ? hostname.replace(/^\[|\]$/g, "") : null;
}

interface RoutedPage {
  site: string;
  rule: string | null;
}

function routedPages(tabs: readonly TabInfo[], domains: readonly ProxyRouteDomain[]): RoutedPage[] {
  return tabs.flatMap((tab) => {
    const host = pageHostOf(tab.url);
    return host === null ? [] : [{ site: siteOf(host), rule: routeOf(host, tab.proxyRule ?? null, domains) }];
  });
}

// sites is what the changed tab or domain rule covers, and rule is the route it now has.
export function openOnOtherRoute(
  sites: ReadonlySet<string>,
  rule: string | null,
  tabs: readonly TabInfo[],
  domains: readonly ProxyRouteDomain[],
): boolean {
  return routedPages(tabs, domains).some((page) => sites.has(page.site) && page.rule !== rule);
}
