// The counts of GET /api/profiles/facets (organisation spec 2.5): the rail and
// the filter menu read them. They count every live profile, with no search and
// no filter. The trash count comes from the caller.

import type { ProfileRecord } from "./profileQuery.ts";

export interface IdCount {
  id: string;
  count: number;
}

export interface ProfileFacets {
  all: number;
  running: number;
  hidden: number;
  trash: number;
  groups: IdCount[];
  tags: IdCount[];
  statuses: IdCount[];
  countries: Array<{ code: string; count: number }>;
  formFactors: { desktop: number; mobile: number };
}

function bump(counts: Map<string, number>, key: string): void {
  counts.set(key, (counts.get(key) ?? 0) + 1);
}

function idCounts(counts: Map<string, number>): IdCount[] {
  return [...counts].map(([id, count]) => ({ id, count })).sort((a, b) => a.id.localeCompare(b.id));
}

export function profileFacets(records: readonly ProfileRecord[], trash: number): ProfileFacets {
  const live = records.filter((record) => record.deletedAt === null);
  const groups = new Map<string, number>();
  const tags = new Map<string, number>();
  const statuses = new Map<string, number>();
  const countries = new Map<string, number>();
  const formFactors = { desktop: 0, mobile: 0 };
  let running = 0;
  let hidden = 0;
  for (const { summary } of live) {
    if (summary.tileStatus === "running" || summary.tileStatus === "launching") running += 1;
    if (summary.display === "hidden") hidden += 1;
    if (summary.groupId !== null) bump(groups, summary.groupId);
    for (const tag of summary.tags) bump(tags, tag.id);
    bump(statuses, summary.status);
    if (summary.exitCountry !== null) bump(countries, summary.exitCountry.toUpperCase());
    formFactors[summary.device.formFactor] += 1;
  }
  return {
    all: live.length,
    running,
    hidden,
    trash,
    groups: idCounts(groups),
    tags: idCounts(tags),
    statuses: idCounts(statuses),
    countries: idCounts(countries).map(({ id, count }) => ({ code: id, count })),
    formFactors,
  };
}
