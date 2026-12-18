// The home query (organisation spec 2.5, 2.6). The core runs the search and the filters, so
// this module only holds the query state, turns it into GET /api/profiles parameters, names
// the active filters as chips, and keeps the query in localStorage for the viewer.

import type {
  FormFactor,
  ProfileListQuery,
  ProfileSort,
  StatusRecord,
  TagRef,
} from "../api/types.ts";

export type { ProfileSort };

export const profileSorts: readonly { value: ProfileSort; label: string }[] = [
  { value: "recent", label: "Recent" },
  { value: "name", label: "Name" },
  { value: "created", label: "Created" },
  { value: "status", label: "Status" },
  { value: "trust", label: "Trust score" },
];

// countries holds ISO alpha-2 codes and "none" for a profile with no checked exit.
export interface HomeQuery {
  search: string;
  groupId: string | null;
  running: boolean;
  hidden: boolean;
  statuses: string[];
  tags: string[];
  formFactor: FormFactor | null;
  countries: string[];
  sort: ProfileSort;
}

export const emptyHomeQuery: HomeQuery = {
  search: "",
  groupId: null,
  running: false,
  hidden: false,
  statuses: [],
  tags: [],
  formFactor: null,
  countries: [],
  sort: "recent",
};

export const NO_COUNTRY = "none";

export function toListQuery(query: HomeQuery): ProfileListQuery {
  const list: ProfileListQuery = { sort: query.sort };
  if (query.search.trim().length > 0) list.search = query.search.trim();
  if (query.groupId !== null) list.group = query.groupId;
  if (query.tags.length > 0) list.tag = query.tags;
  if (query.statuses.length > 0) list.status = query.statuses;
  if (query.running) list.running = true;
  if (query.hidden) list.display = "hidden";
  if (query.formFactor !== null) list.formFactor = query.formFactor;
  if (query.countries.length > 0) list.country = query.countries;
  return list;
}

// The count on the Filters button: one per value the Filters menu sets.
export function activeFilterCount(query: HomeQuery): number {
  return (
    query.statuses.length +
    query.tags.length +
    query.countries.length +
    (query.formFactor === null ? 0 : 1) +
    (query.running ? 1 : 0) +
    (query.hidden ? 1 : 0)
  );
}

export function hasFilters(query: HomeQuery): boolean {
  return activeFilterCount(query) > 0 || query.groupId !== null;
}

// Clear all and Clear filters remove every filter and keep the search text and the sort.
export function clearFilters(query: HomeQuery): HomeQuery {
  return { ...emptyHomeQuery, search: query.search, sort: query.sort };
}

export function toggleValue(values: string[], value: string): string[] {
  return values.includes(value) ? values.filter((entry) => entry !== value) : [...values, value];
}

export interface FilterChip {
  key: string;
  label: string;
  // The dot color of a status or tag chip.
  color: string | null;
  remove(query: HomeQuery): HomeQuery;
}

export function filterChips(query: HomeQuery, statuses: StatusRecord[], tags: TagRef[]): FilterChip[] {
  const chips: FilterChip[] = [];
  for (const id of query.statuses) {
    const status = statuses.find((entry) => entry.id === id);
    chips.push({
      key: `status:${id}`,
      label: `Status: ${status?.name ?? id}`,
      color: status?.color ?? null,
      remove: (current) => ({ ...current, statuses: current.statuses.filter((entry) => entry !== id) }),
    });
  }
  for (const id of query.tags) {
    const tag = tags.find((entry) => entry.id === id);
    chips.push({
      key: `tag:${id}`,
      label: `Tag: ${tag?.name ?? id}`,
      color: tag?.color ?? null,
      remove: (current) => ({ ...current, tags: current.tags.filter((entry) => entry !== id) }),
    });
  }
  if (query.formFactor !== null) {
    chips.push({
      key: "formFactor",
      label: `Device: ${query.formFactor === "desktop" ? "Desktop" : "Mobile"}`,
      color: null,
      remove: (current) => ({ ...current, formFactor: null }),
    });
  }
  for (const code of query.countries) {
    chips.push({
      key: `country:${code}`,
      label: `Proxy country: ${code === NO_COUNTRY ? "No proxy" : code}`,
      color: null,
      remove: (current) => ({ ...current, countries: current.countries.filter((entry) => entry !== code) }),
    });
  }
  if (query.running) {
    chips.push({ key: "running", label: "Running", color: null, remove: (current) => ({ ...current, running: false }) });
  }
  if (query.hidden) {
    chips.push({ key: "hidden", label: "Hidden", color: null, remove: (current) => ({ ...current, hidden: false }) });
  }
  return chips;
}

export const HOME_QUERY_KEY = "antidetect.home.query";

// A per-viewer convenience: storage can be absent or throw, and a broken entry gives the
// empty query.
export function loadHomeQuery(storage: () => Storage): HomeQuery {
  let text: string | null;
  try {
    text = storage().getItem(HOME_QUERY_KEY);
  } catch {
    return emptyHomeQuery;
  }
  if (text === null) return emptyHomeQuery;
  try {
    return parseHomeQuery(JSON.parse(text));
  } catch {
    return emptyHomeQuery;
  }
}

export function saveHomeQuery(storage: () => Storage, query: HomeQuery): boolean {
  try {
    storage().setItem(HOME_QUERY_KEY, JSON.stringify(query));
    return true;
  } catch {
    return false;
  }
}

const SORTS = new Set<string>(profileSorts.map((entry) => entry.value));

function parseHomeQuery(value: unknown): HomeQuery {
  if (typeof value !== "object" || value === null) throw new Error("home query is not an object");
  const raw = value as Record<string, unknown>;
  return {
    search: typeof raw.search === "string" ? raw.search : "",
    groupId: typeof raw.groupId === "string" ? raw.groupId : null,
    running: raw.running === true,
    hidden: raw.hidden === true,
    statuses: stringList(raw.statuses),
    tags: stringList(raw.tags),
    formFactor: raw.formFactor === "desktop" || raw.formFactor === "mobile" ? raw.formFactor : null,
    countries: stringList(raw.countries),
    sort: typeof raw.sort === "string" && SORTS.has(raw.sort) ? (raw.sort as ProfileSort) : "recent",
  };
}

function stringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : [];
}
