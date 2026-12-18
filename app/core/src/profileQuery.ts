// Search, filters and sort of GET /api/profiles (organisation spec 2.5, D4). The
// module is pure: the core builds one ProfileRecord per profile and this file
// decides which match and in which order. The UI, HTTP clients and MCP share it.

import { isLaunchDisplay, type LaunchDisplay } from "@antidetect/contracts";
import type { FormFactor } from "./deviceReadModel.ts";
import { unprocessable, type HttpError } from "./errors.ts";
import type { ProfileSummary } from "./profileReadModel.ts";

export const PROFILE_SORTS = ["recent", "name", "created", "status", "trust"] as const;
export type ProfileSort = (typeof PROFILE_SORTS)[number];

// Every field is optional. Different fields combine with AND, the values of one
// array field with OR. group and country take "none" for a profile with none.
export interface ProfileQuery {
  search?: string;
  group?: string;
  tag?: string[];
  status?: string[];
  running?: true;
  display?: LaunchDisplay;
  formFactor?: FormFactor;
  country?: string[];
  sort?: ProfileSort;
}

// A summary with the fields that stay in the core: notes stay out of the polled list.
export interface ProfileRecord {
  summary: ProfileSummary;
  notes: string | null;
  // The static host, or the host of the current lease of a provider or script proxy.
  proxyHost: string | null;
  createdAt: string;
  deletedAt: string | null;
}

const FORM_FACTORS: readonly FormFactor[] = ["desktop", "mobile"];
const COUNTRY_CODE = /^[A-Za-z]{2}$/;

function invalidQuery(parameter: string, value: unknown, expected: string): HttpError {
  return unprocessable(`query parameter ${parameter}=${JSON.stringify(value)} is not valid; expected ${expected}`, {
    code: "invalid_query",
    fields: { parameter },
  });
}

// Fastify gives a repeated key as an array and a single key as a string.
function values(raw: unknown, parameter: string): string[] {
  const list = Array.isArray(raw) ? raw : [raw];
  for (const value of list) {
    if (typeof value !== "string" || value.trim() === "") throw invalidQuery(parameter, value, "a non-empty value");
  }
  return (list as string[]).map((value) => value.trim());
}

function single(raw: unknown, parameter: string, expected: string): string {
  if (Array.isArray(raw)) throw invalidQuery(parameter, raw, `one value, ${expected}`);
  const [value] = values(raw, parameter);
  return value!;
}

function oneOf<T extends string>(raw: unknown, parameter: string, allowed: readonly T[]): T {
  const value = single(raw, parameter, allowed.join(" or "));
  if (!(allowed as readonly string[]).includes(value)) throw invalidQuery(parameter, value, allowed.join(" or "));
  return value as T;
}

function countries(raw: unknown): string[] {
  return values(raw, "country").map((value) => {
    if (value === "none") return value;
    if (!COUNTRY_CODE.test(value)) throw invalidQuery("country", value, "an ISO 3166-1 alpha-2 code or none");
    return value.toUpperCase();
  });
}

// Parse the raw query string object. An unknown value throws 422 invalid_query
// that names the parameter. A key the spec does not name is ignored.
export function parseProfileQuery(raw: Record<string, unknown> | undefined | null): ProfileQuery {
  const input = raw ?? {};
  const query: ProfileQuery = {};
  if (input.search !== undefined) {
    if (typeof input.search !== "string") throw invalidQuery("search", input.search, "one text value");
    if (input.search.trim() !== "") query.search = input.search;
  }
  if (input.group !== undefined) query.group = single(input.group, "group", "a group id or none");
  if (input.tag !== undefined) query.tag = values(input.tag, "tag");
  if (input.status !== undefined) query.status = values(input.status, "status");
  if (input.running !== undefined) {
    oneOf(input.running, "running", ["true"]);
    query.running = true;
  }
  if (input.display !== undefined) {
    const display = single(input.display, "display", "hidden or visible");
    if (!isLaunchDisplay(display)) throw invalidQuery("display", display, "hidden or visible");
    query.display = display;
  }
  if (input.formFactor !== undefined) query.formFactor = oneOf(input.formFactor, "formFactor", FORM_FACTORS);
  if (input.country !== undefined) query.country = countries(input.country);
  if (input.sort !== undefined) query.sort = oneOf(input.sort, "sort", PROFILE_SORTS);
  return query;
}

function searchFields(record: ProfileRecord): string[] {
  const { summary } = record;
  const fields = [
    summary.name,
    record.notes,
    summary.groupName,
    record.proxyHost,
    summary.device.os,
    summary.device.osShort,
    `chrome ${summary.device.chromeVersion}`,
    summary.device.formFactor,
    summary.exitCountry,
    ...summary.tags.map((tag) => tag.name),
  ];
  return fields.filter((field): field is string => typeof field === "string" && field !== "").map((field) => field.toLowerCase());
}

// Each word must match at least one field. "chrome 141" is two words, and each
// finds the `chrome <version>` field.
function matchesSearch(record: ProfileRecord, search: string): boolean {
  const words = search.toLowerCase().split(/\s+/).filter((word) => word !== "");
  if (words.length === 0) return true;
  const fields = searchFields(record);
  return words.every((word) => fields.some((field) => field.includes(word)));
}

function matchesCountry(record: ProfileRecord, codes: string[]): boolean {
  const country = record.summary.exitCountry?.toUpperCase() ?? null;
  return codes.some((code) => (code === "none" ? country === null : country === code));
}

export function matchesProfileQuery(record: ProfileRecord, query: ProfileQuery): boolean {
  const { summary } = record;
  if (record.deletedAt !== null) return false;
  if (query.group !== undefined && (summary.groupId ?? "none") !== query.group) return false;
  if (query.tag && !summary.tags.some((tag) => query.tag!.includes(tag.id))) return false;
  if (query.status && !query.status.includes(summary.status)) return false;
  if (query.running && summary.tileStatus !== "running" && summary.tileStatus !== "launching") return false;
  if (query.display !== undefined && summary.display !== query.display) return false;
  if (query.formFactor !== undefined && summary.device.formFactor !== query.formFactor) return false;
  if (query.country && !matchesCountry(record, query.country)) return false;
  if (query.search !== undefined && !matchesSearch(record, query.search)) return false;
  return true;
}

type Compare = (a: ProfileRecord, b: ProfileRecord) => number;

// A missing value sorts last in every direction.
function nullsLast<T>(read: (record: ProfileRecord) => T | null, order: (a: T, b: T) => number): Compare {
  return (a, b) => {
    const left = read(a);
    const right = read(b);
    if (left === null || right === null) return left === right ? 0 : left === null ? 1 : -1;
    return order(left, right);
  };
}

const byName: Compare = (a, b) =>
  a.summary.name.localeCompare(b.summary.name, undefined, { sensitivity: "base" }) || a.summary.id.localeCompare(b.summary.id);

function sortOrder(sort: ProfileSort, statusPositions: ReadonlyMap<string, number>): Compare {
  const newestFirst = (a: string, b: string) => b.localeCompare(a);
  switch (sort) {
    case "recent":
      return nullsLast((record) => record.summary.lastLaunchedAt, newestFirst);
    case "created":
      return nullsLast((record) => record.createdAt, newestFirst);
    case "status":
      return nullsLast((record) => statusPositions.get(record.summary.status) ?? null, (a, b) => a - b);
    case "trust":
      return nullsLast((record) => record.summary.trustScore, (a, b) => b - a);
    case "name":
      return () => 0;
  }
}

// statusPositions maps a status id to its list position, for the status sort.
export function filterAndSort(
  records: readonly ProfileRecord[],
  query: ProfileQuery,
  statusPositions: ReadonlyMap<string, number>,
): ProfileRecord[] {
  const order = sortOrder(query.sort ?? "recent", statusPositions);
  return records.filter((record) => matchesProfileQuery(record, query)).sort((a, b) => order(a, b) || byName(a, b));
}
