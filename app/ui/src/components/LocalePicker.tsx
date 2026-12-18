// The searchable locale select (spec D41). The trigger shows the flag and the
// label of the current locale. The search filters LOCALES by label, id, country
// code and country name.

import { LOCALES, localeById } from "@antidetect/contracts";
import type { Locale } from "../api/types.ts";
import { countryName } from "../app/countries.ts";
import { Flag } from "../ui/Flag.tsx";
import { SearchSelect } from "../ui/SearchSelect.tsx";

export interface LocalePickerProps {
  // A LOCALES id, the device's own locale id when the catalog lacks it, or
  // null when the profile has no locale because its bound device is gone.
  value: string | null;
  onChange(id: string): void;
}

export function LocalePicker({ value, onChange }: LocalePickerProps) {
  const current = value === null ? null : localeById(value);
  const label = current?.label ?? (value === null ? "Not set" : `Device locale (${value})`);
  return (
    <SearchSelect<Locale>
      search={filterLocales}
      itemKey={(locale) => locale.id}
      selectedKey={value}
      onPick={(locale) => onChange(locale.id)}
      trigger={
        <>
          <Flag country={current?.country ?? null} />
          <span className="search-select-label">{label}</span>
        </>
      }
      triggerLabel={`Locale: ${label}`}
      searchLabel="Search locales"
      searchPlaceholder="Search by language or country"
      listLabel="Locales"
      emptyText="No locale matches this search."
      renderItem={(locale) => (
        <>
          <Flag country={locale.country} />
          <span className="search-select-label">{locale.label}</span>
          <span className="search-select-code mono">{locale.id}</span>
        </>
      )}
    />
  );
}

function filterLocales(query: string): readonly Locale[] {
  const needle = query.trim().toLowerCase();
  if (needle.length === 0) return LOCALES;
  return LOCALES.filter((locale) =>
    [locale.label, locale.id, locale.country, countryName(locale.country)].some((text) =>
      text.toLowerCase().includes(needle),
    ),
  );
}
