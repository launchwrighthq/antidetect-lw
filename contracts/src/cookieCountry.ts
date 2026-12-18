// The country warning of a cookie import (cookie-import-export spec 2.7, D6).
// A two-letter last label is a country-code TLD, with uk read as GB. A
// generic TLD such as .com gives no country. The warning never blocks.

import type { CookieImportWarning } from "./cookieImportPlan.ts";

function countryOf(domain: string): { label: string; country: string } | null {
  const label = domain.toLowerCase().replace(/\.+$/, "").split(".").at(-1) ?? "";
  if (!/^[a-z]{2}$/.test(label)) return null;
  return { label, country: label === "uk" ? "GB" : label.toUpperCase() };
}

export function cookieCountryWarnings(domains: string[], exitCountry: string | null): CookieImportWarning[] {
  if (exitCountry === null || exitCountry === "") {
    return [{ code: "no_exit_country", message: "No proxy exit country to compare." }];
  }
  const exit = exitCountry.toUpperCase();
  const groups = new Map<string, { label: string; count: number }>();
  for (const domain of domains) {
    const found = countryOf(domain);
    if (found === null || found.country === exit) continue;
    const group = groups.get(found.country) ?? { label: found.label, count: 0 };
    group.count += 1;
    groups.set(found.country, group);
  }
  return [...groups].map(([country, { label, count }]) => ({
    code: "country_mismatch",
    message: `${count === 1 ? "1 cookie is" : `${count} cookies are`} for .${label} sites. The proxy last exited in ${exit}.`,
    count,
    country,
  }));
}
