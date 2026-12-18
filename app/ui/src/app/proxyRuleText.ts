// The text of a tab or domain proxy: the notice of a rule that blocks its traffic
// (tab-and-domain-proxy spec 2.7) and the warnings of a set (spec 2.6, D11).

import type { ProxyRuleDto, ProxyRuleWarning } from "../api/types.ts";
import { countryName } from "./countries.ts";

export interface NoticeText {
  head: string;
  text: string;
}

// The sites of a domain rule, or the one site of a tab.
export type Subject = "sites" | "tab";

export function blocksTraffic(rule: ProxyRuleDto): boolean {
  return rule.state === "failed" || rule.state === "missing";
}

// `what` names the domains or the tab.
export function blockedText(what: string, rule: ProxyRuleDto): NoticeText {
  const many = rule.domains.length > 1;
  const loads = `${what} ${many ? "do" : "does"} not load`;
  const reason = rule.reason ? sentence(rule.reason) : null;
  if (rule.state === "missing") {
    return { head: `${loads}, because its proxy rule is gone.`, text: reason ?? "Set a proxy again, or clear it." };
  }
  const noFallback = "It never falls back to the profile proxy.";
  return { head: `${loads} while ${many ? "their" : "its"} proxy fails.`, text: reason ? `${reason} ${noFallback}` : noFallback };
}

// A reason of the core is a clause, such as "the proxy answers 407".
function sentence(clause: string): string {
  return `${clause[0]!.toUpperCase()}${clause.slice(1).replace(/\.?$/, ".")}`;
}

// "America/New_York" reads "New York".
function timeZoneCity(timezone: string): string {
  return timezone.split("/").at(-1)!.replace(/_/g, " ");
}

// exitCountry and timezone (the time zone of the profile) are null when the caller does not know them.
export function timeZoneWarning(subject: Subject, exitCountry: string | null, timezone: string | null): NoticeText {
  const exit = exitCountry ? `The exit is in ${countryName(exitCountry)}` : "The exit is in another time zone";
  const clock = timezone ? `${timeZoneCity(timezone)} time` : exitCountry ? "another time zone" : "its own";
  return {
    head: `${exit}, and the profile runs on ${clock}.`,
    text: `${subject === "sites" ? "These sites see" : "The site sees"} a time zone that does not match the address.`,
  };
}

export function warningText(
  warning: ProxyRuleWarning,
  subject: Subject,
  exitCountry: string | null,
  timezone: string | null,
): NoticeText {
  if (warning === "timezone_mismatch") return timeZoneWarning(subject, exitCountry, timezone);
  return {
    head: "Another tab shows the same site through another proxy.",
    text: "That site sees one login from two addresses.",
  };
}
