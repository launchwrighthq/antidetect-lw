// Country names for ISO 3166-1 alpha-2 codes, in English, from the runtime's
// Intl data. A code the runtime does not know reads as the code itself.

import { countries as FLAG_CODES } from "country-flag-icons";

const names = new Intl.DisplayNames(["en"], { type: "region", fallback: "code" });

export function countryName(code: string): string {
  try {
    return names.of(code.toUpperCase()) ?? code;
  } catch (caught) {
    // Intl.DisplayNames throws a RangeError on a code that is not well formed.
    if (caught instanceof RangeError) return code;
    throw caught;
  }
}

// Codes with a flag that name no country: the EU, the reserved codes of islands
// that share a parent's ISO code, and the user-assigned X codes.
const NOT_COUNTRIES = new Set(["EU", "AC", "TA", "IC", "EA", "DG", "CP", "XC", "XO"]);

// Every country with a flag and an English name, as upper-case codes.
export const ALL_COUNTRIES: readonly string[] = FLAG_CODES.filter(
  (code) => /^[A-Z]{2}$/.test(code) && !NOT_COUNTRIES.has(code) && countryName(code) !== code,
);

// The codes that match a query, best first: the exact code, then a name that
// starts with it, then a word of the name, then a name that holds it. An empty
// query keeps every code, sorted by name.
export function searchCountries(codes: readonly string[], query: string): string[] {
  const needle = query.trim().toLowerCase();
  const ranked: { code: string; name: string; rank: number }[] = [];
  for (const code of codes) {
    const name = countryName(code);
    const rank = needle.length === 0 ? 0 : matchRank(code.toLowerCase(), name.toLowerCase(), needle);
    if (rank >= 0) ranked.push({ code, name, rank });
  }
  ranked.sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name));
  return ranked.map((entry) => entry.code);
}

function matchRank(code: string, name: string, needle: string): number {
  if (code === needle) return 0;
  if (name.startsWith(needle)) return 1;
  if (name.split(/[\s(),.-]+/).some((word) => word.startsWith(needle))) return 2;
  if (name.includes(needle)) return 3;
  return -1;
}
