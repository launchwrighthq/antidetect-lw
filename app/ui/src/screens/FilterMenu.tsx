// The Filters button and its menu, and the chip row of the active filters (organisation
// spec 2.6, D5). The menu holds Status, Tags, Device, Proxy country and Display sections,
// each option with its facet count. Presentation only: the home owns the query.

import { useEffect, useRef, useState, type ReactNode } from "react";
import type { ProfileFacets, StatusRecord, TagRef } from "../api/types.ts";
import { Button } from "../ui/Button.tsx";
import { Flag } from "../ui/Flag.tsx";
import { Icon } from "../ui/icons.tsx";
import { Chip, Count, Dot } from "../ui/layout.tsx";
import {
  activeFilterCount,
  clearFilters,
  filterChips,
  NO_COUNTRY,
  toggleValue,
  type HomeQuery,
} from "./profileFilter.ts";

export interface FilterMenuProps {
  query: HomeQuery;
  onQuery(query: HomeQuery): void;
  facets: ProfileFacets;
  statuses: StatusRecord[];
  tags: TagRef[];
}

export function FilterMenu(props: FilterMenuProps) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLDivElement>(null);
  const count = activeFilterCount(props.query);

  useEffect(() => {
    if (!open) return;
    function onDown(event: MouseEvent) {
      if (!anchor.current?.contains(event.target as Node)) setOpen(false);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div className="menu-anchor filter-anchor" ref={anchor}>
      <Button aria-expanded={open} aria-haspopup="dialog" onClick={() => setOpen((value) => !value)}>
        <Icon name="filter" />
        {count > 0 ? `Filters ${count}` : "Filters"}
      </Button>
      {open ? <FilterPanel {...props} /> : null}
    </div>
  );
}

function FilterPanel({ query, onQuery, facets, statuses, tags }: FilterMenuProps) {
  const tagCount = countOf(facets.tags);
  const statusCount = countOf(facets.statuses);
  const countries = countryOptions(facets);
  return (
    <div className="filter-menu" role="dialog" aria-label="Filters">
      <FilterSection title="Status">
        {statuses.map((status) => (
          <CheckOption
            key={status.id}
            label={status.name}
            color={status.color}
            count={statusCount(status.id)}
            checked={query.statuses.includes(status.id)}
            onChange={() => onQuery({ ...query, statuses: toggleValue(query.statuses, status.id) })}
          />
        ))}
      </FilterSection>
      {tags.length > 0 ? (
        <FilterSection title="Tags">
          {tags.map((tag) => (
            <CheckOption
              key={tag.id}
              label={tag.name}
              color={tag.color}
              count={tagCount(tag.id)}
              checked={query.tags.includes(tag.id)}
              onChange={() => onQuery({ ...query, tags: toggleValue(query.tags, tag.id) })}
            />
          ))}
        </FilterSection>
      ) : null}
      <FilterSection title="Device">
        <div className="filter-toggles">
          {(["desktop", "mobile"] as const).map((form) => (
            <button
              key={form}
              type="button"
              className="filter-toggle"
              aria-pressed={query.formFactor === form}
              onClick={() => onQuery({ ...query, formFactor: query.formFactor === form ? null : form })}
            >
              {`${form === "desktop" ? "Desktop" : "Mobile"} ${facets.formFactors[form]}`}
            </button>
          ))}
        </div>
      </FilterSection>
      {countries.length > 0 ? (
        <FilterSection title="Proxy country">
          <div className="filter-countries">
            {countries.map((entry) => (
              <button
                key={entry.code}
                type="button"
                className="filter-country"
                aria-pressed={query.countries.includes(entry.code)}
                aria-label={`${entry.code === NO_COUNTRY ? "No proxy" : entry.code}, ${entry.count}`}
                onClick={() => onQuery({ ...query, countries: toggleValue(query.countries, entry.code) })}
              >
                {entry.code === NO_COUNTRY ? <Dot color="var(--ink-3)" /> : <Flag country={entry.code} />}
                {`${entry.code === NO_COUNTRY ? "No proxy" : entry.code} ${entry.count}`}
              </button>
            ))}
          </div>
        </FilterSection>
      ) : null}
      <FilterSection title="Display">
        <CheckOption
          label="Running"
          count={facets.running}
          checked={query.running}
          onChange={() => onQuery({ ...query, running: !query.running })}
        />
        <CheckOption
          label="Hidden"
          count={facets.hidden}
          checked={query.hidden}
          onChange={() => onQuery({ ...query, hidden: !query.hidden })}
        />
      </FilterSection>
    </div>
  );
}

function FilterSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <fieldset className="filter-section">
      <legend>{title}</legend>
      {children}
    </fieldset>
  );
}

interface CheckOptionProps {
  label: string;
  color?: string;
  count: number;
  checked: boolean;
  onChange(): void;
}

function CheckOption({ label, color, count, checked, onChange }: CheckOptionProps) {
  return (
    <label className="filter-option">
      <input type="checkbox" checked={checked} onChange={onChange} />
      {color ? <Dot color={color} /> : null}
      <span className="filter-option-label">{label}</span>{" "}
      <Count value={count} />
    </label>
  );
}

// The facets list the checked exit countries. A profile with no proxy or no check is in
// none of them, so its count is the rest of all.
function countryOptions(facets: ProfileFacets): { code: string; count: number }[] {
  const codes = facets.countries.filter((entry) => entry.code !== NO_COUNTRY);
  const none = facets.all - codes.reduce((sum, entry) => sum + entry.count, 0);
  return none > 0 ? [...codes, { code: NO_COUNTRY, count: none }] : codes;
}

function countOf(rows: { id: string; count: number }[]): (id: string) => number {
  const counts = new Map(rows.map((row) => [row.id, row.count]));
  return (id) => counts.get(id) ?? 0;
}

export interface FilterChipsProps {
  query: HomeQuery;
  onQuery(query: HomeQuery): void;
  statuses: StatusRecord[];
  tags: TagRef[];
}

export function FilterChips({ query, onQuery, statuses, tags }: FilterChipsProps) {
  const chips = filterChips(query, statuses, tags);
  if (chips.length === 0) return null;
  return (
    <div className="filter-chips" role="group" aria-label="Active filters">
      {chips.map((chip) => (
        <Chip
          key={chip.key}
          dot={chip.color}
          onRemove={() => onQuery(chip.remove(query))}
          removeLabel={`Remove ${chip.label}`}
        >
          {chip.label}
        </Chip>
      ))}
      <button type="button" className="link-button" onClick={() => onQuery(clearFilters(query))}>
        Clear all
      </button>
    </div>
  );
}
