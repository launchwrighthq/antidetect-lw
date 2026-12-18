// Merge the answers of the IP intel sources into one IpIntel (spec D42).
// The country is the majority answer, ties to the earlier source. The region,
// the city and the location come from the sources that agree on that country.
// A risk flag is true when any source says true, false when a source says false
// and none says true, and null when no source answers it.

import type { IpIntel } from "@antidetect/contracts";
import type { SourceAnswer, SourceResult } from "./types.ts";

type FlagKey = "hosting" | "mobile" | "proxy" | "vpn" | "tor";

export function mergeIntel(ip: string, results: readonly SourceResult[], checkedAt: string): IpIntel {
  const answers = results.flatMap((result) => (result.ok ? [result.answer] : []));
  const country = majorityCountry(answers);
  const local = answers.filter((answer) => answer.country === country);
  const hosting = mergedFlag(answers, "hosting");
  const mobile = mergedFlag(answers, "mobile");
  const geo = first(local, "geo");

  const intel: IpIntel = {
    ip,
    country,
    region: first(local, "region") ?? null,
    city: first(local, "city") ?? null,
    isp: first(answers, "isp") ?? null,
    org: first(answers, "org") ?? null,
    asn: first(answers, "asn") ?? null,
    connection: connectionType(hosting, mobile),
    vpn: mergedFlag(answers, "vpn"),
    proxy: mergedFlag(answers, "proxy"),
    tor: mergedFlag(answers, "tor"),
    hosting,
    sources: results.map((result) =>
      result.ok ? { name: result.name, ok: true } : { name: result.name, ok: false, note: result.note },
    ),
    checkedAt,
  };
  if (geo) intel.geo = geo;
  return intel;
}

// Residential needs a source that answered the hosting question with false;
// an answer with no flags at all leaves the type unknown.
function connectionType(hosting: boolean | null, mobile: boolean | null): IpIntel["connection"] {
  if (hosting === true) return "datacenter";
  if (mobile === true) return "mobile";
  if (hosting === false) return "residential";
  return "unknown";
}

function majorityCountry(answers: readonly SourceAnswer[]): string | null {
  const counts = new Map<string, number>();
  for (const answer of answers) {
    if (answer.country) counts.set(answer.country, (counts.get(answer.country) ?? 0) + 1);
  }
  let best: string | null = null;
  for (const [country, count] of counts) {
    if (best === null || count > (counts.get(best) ?? 0)) best = country;
  }
  return best;
}

function first<K extends keyof SourceAnswer>(answers: readonly SourceAnswer[], key: K): SourceAnswer[K] {
  return answers.find((answer) => answer[key] !== undefined)?.[key];
}

function mergedFlag(answers: readonly SourceAnswer[], key: FlagKey): boolean | null {
  const said = answers.map((answer) => answer[key]).filter((value) => value !== undefined);
  if (said.includes(true)) return true;
  return said.length > 0 ? false : null;
}
