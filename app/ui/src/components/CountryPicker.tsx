// The searchable country select. It shows the English name and the flag of each
// country. The search matches a two-letter code exactly and a name by its start,
// a word or any part. "" is the "Any country" choice when allowAny is set.

import { useCallback } from "react";
import { ALL_COUNTRIES, countryName, searchCountries } from "../app/countries.ts";
import { Flag } from "../ui/Flag.tsx";
import { SearchSelect } from "../ui/SearchSelect.tsx";

export interface CountryPickerProps {
  // An upper-case ISO code, or "" for any country.
  value: string;
  onChange(code: string): void;
  // The countries to offer. null offers every country.
  available: readonly string[] | null;
  allowAny: boolean;
  // The accessible name of the control, such as "Lease country".
  label: string;
}

const ANY = "";
const ANY_KEY = "any";

export function CountryPicker({ value, onChange, available, allowAny, label }: CountryPickerProps) {
  const search = useCallback(
    (query: string): readonly string[] => {
      const codes = available ?? ALL_COUNTRIES;
      // A saved code the list no longer holds stays visible, so the user sees it.
      const offered = value !== ANY && !codes.includes(value) ? [value, ...codes] : codes;
      const found = searchCountries(offered, query);
      return allowAny && query.trim().length === 0 ? [ANY, ...found] : found;
    },
    [available, value, allowAny],
  );
  const current = value === ANY ? (allowAny ? "Any country" : "Pick a country") : countryName(value);
  return (
    <SearchSelect<string>
      search={search}
      itemKey={(code) => (code === ANY ? ANY_KEY : code)}
      selectedKey={value === ANY ? ANY_KEY : value}
      onPick={onChange}
      trigger={
        <>
          <Flag country={value === ANY ? null : value} />
          <span className="search-select-label">{current}</span>
          {value === ANY ? null : <span className="search-select-code mono">{value}</span>}
        </>
      }
      triggerLabel={`${label}: ${current}`}
      searchLabel={`Search ${label.toLowerCase()}`}
      searchPlaceholder="Search by name or code, such as US"
      listLabel="Countries"
      emptyText="No country matches this search."
      renderItem={(code) => (
        <>
          <Flag country={code === ANY ? null : code} />
          <span className="search-select-label">{code === ANY ? "Any country" : countryName(code)}</span>
          {code === ANY ? null : <span className="search-select-code mono">{code}</span>}
        </>
      )}
    />
  );
}
