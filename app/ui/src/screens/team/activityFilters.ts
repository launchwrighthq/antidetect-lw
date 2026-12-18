// The filters of the Activity screen (team-sharing spec 2.11, R304). The user and
// machine selects show e-mails and machine names, and send the user id and the
// machine id, the values that the server compares in GET /v1/events.

import type { ActivityEventView, ActivityQuery } from "../../api/types.ts";

export interface ActivityFilters {
  search: string;
  user: string;
  machine: string;
  action: string;
  from: string;
  to: string;
}

export interface FilterOption {
  value: string;
  label: string;
}

export const NO_FILTERS: ActivityFilters = { search: "", user: "", machine: "", action: "", from: "", to: "" };

// The date fields give local days; the core takes ISO times.
export function activityQuery(filters: ActivityFilters): ActivityQuery {
  const query: ActivityQuery = {};
  if (filters.user) query.user = filters.user;
  if (filters.machine) query.machine = filters.machine;
  if (filters.action) query.action = filters.action;
  if (filters.from) query.from = new Date(`${filters.from}T00:00:00`).toISOString();
  if (filters.to) query.to = new Date(`${filters.to}T23:59:59.999`).toISOString();
  return query;
}

// known holds the team members or machines that the core lists, so a user or machine with no
// loaded event is offered too (R304). labels keeps every id seen in earlier pages, so a chosen id
// keeps its label when the filtered page holds none of its events.
export function userOptions(
  events: ActivityEventView[],
  chosen: string,
  labels: Map<string, string>,
  known: readonly FilterOption[],
): FilterOption[] {
  for (const option of known) labels.set(option.value, option.label);
  for (const event of events) labels.set(event.userId, event.user);
  return optionsOf([...known.map((option) => option.value), ...events.map((event) => event.userId)], chosen, labels);
}

export function machineOptions(
  events: ActivityEventView[],
  chosen: string,
  labels: Map<string, string>,
  known: readonly FilterOption[],
): FilterOption[] {
  const ids = known.map((option) => option.value);
  for (const option of known) labels.set(option.value, option.label);
  for (const event of events) {
    if (event.machineId === null) continue;
    labels.set(event.machineId, event.machineName ?? event.machineId);
    ids.push(event.machineId);
  }
  return optionsOf(ids, chosen, labels);
}

function optionsOf(ids: string[], chosen: string, labels: Map<string, string>): FilterOption[] {
  const unique = new Set(chosen ? [...ids, chosen] : ids);
  return [...unique].map((value) => ({ value, label: labels.get(value) ?? value })).sort((a, b) => a.label.localeCompare(b.label));
}
