// Compares the locale country with the proxy exit country (spec D41). A match
// gives the padlock, a mismatch the warning and, when the catalog has one, a
// locale of the exit country to switch to.

import { LOCALES } from "@antidetect/contracts";
import type { Locale } from "../api/types.ts";

export type LocaleMatch =
  | { state: "no-proxy" }
  | { state: "tor" }
  | { state: "unchecked" }
  | { state: "match"; country: string }
  | { state: "mismatch"; exitCountry: string; localeCountry: string; suggestion: Locale | null };

// exitCountry is null when the proxy has no successful check yet.
export function matchLocale(locale: Locale, hasProxy: boolean, exitCountry: string | null): LocaleMatch {
  if (!hasProxy) return { state: "no-proxy" };
  if (exitCountry === null || exitCountry.length === 0) return { state: "unchecked" };
  const exit = exitCountry.toUpperCase();
  if (exit === locale.country) return { state: "match", country: exit };
  return {
    state: "mismatch",
    exitCountry: exit,
    localeCountry: locale.country,
    suggestion: LOCALES.find((entry) => entry.country === exit) ?? null,
  };
}

export function matchText(match: LocaleMatch): string {
  switch (match.state) {
    case "no-proxy":
      return "No proxy, so there is no exit country to compare.";
    case "tor":
      return "TOR changes the exit country, so there is none to compare.";
    case "unchecked":
      return "The proxy has no passed check yet. Check it to compare its country with the locale.";
    case "match":
      return "Proxy matches locale";
    case "mismatch":
      return `Proxy in ${match.exitCountry}, locale ${match.localeCountry}`;
  }
}
