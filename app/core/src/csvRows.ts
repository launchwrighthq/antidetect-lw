// The check of each CSV row against the stores (bulk-actions spec 2.9, 2.12).
// A row error makes the row invalid; a warning does not. No message holds a
// proxy line, a username or a password.

import { isAbsolute } from "node:path";
import {
  ACCEPTED_FORMATS,
  LOCALES,
  NOTES_MAX_CHARS,
  PROFILE_NAME_MAX_CHARS,
  type CsvColumn,
} from "@antidetect/contracts";
import { proxyFromLine } from "./createItem.ts";
import type { CsvRow, CsvTable } from "./csvParse.ts";
import {
  matchDevices,
  parseDeviceRule,
  ruleText,
  settingPoolMessage,
  type DeviceDealDeps,
  type DeviceRule,
} from "./deviceDeal.ts";
import type { StaticProxyInput } from "./proxyStore.ts";

export interface RowIssue {
  column: CsvColumn | null;
  code: string;
  message: string;
}

// A device id with its label, or a filter with its match count, and the
// shortfalls on this host (for a filter, those of a sample when no match fits).
export interface PreviewDevice {
  id: string | null;
  label: string | null;
  filter: string | null;
  matches: number | null;
  shortfalls: string[];
}

export interface CsvPreviewRow {
  row: number;
  name: string;
  group: { name: string; isNew: boolean } | null;
  locale: string | null;
  device: PreviewDevice | null;
  proxy: string | null;
  errors: RowIssue[];
  warnings: RowIssue[];
}

export interface CheckedRow {
  preview: CsvPreviewRow;
  rule: DeviceRule | null;
  proxy: StaticProxyInput | null;
  notes: string | null;
  tags: string[];
  startPages: string[];
  cookiesFile: string | null;
}

export interface CsvRowContext {
  existingNames: ReadonlySet<string>;
  // Lower-case names of the stored groups.
  groupNames: ReadonlySet<string>;
  devices: DeviceDealDeps;
  hasOrganisation: boolean;
  hasCookieImport: boolean;
}

const LOCALE_IDS = new Map(LOCALES.map((locale) => [locale.id.toLowerCase(), locale.id]));

function list(text: string): string[] {
  return text.split("|").map((part) => part.trim()).filter((part) => part !== "");
}

export function checkCsvRows(table: CsvTable, ctx: CsvRowContext): CheckedRow[] {
  const rows = table.rows.map((row) => checkRow(row, ctx));
  markDuplicateNames(rows, ctx.existingNames);
  markSharedExits(rows);
  return rows;
}

function checkRow(row: CsvRow, ctx: CsvRowContext): CheckedRow {
  const value = (column: CsvColumn): string => row.values[column] ?? "";
  const errors: RowIssue[] = [];
  const warnings: RowIssue[] = [];
  const name = value("name");
  if (name === "") errors.push({ column: "name", code: "name_required", message: "the row has no name" });
  if (name.length > PROFILE_NAME_MAX_CHARS) {
    errors.push({ column: "name", code: "name_too_long", message: `the name has ${name.length} characters; the limit is ${PROFILE_NAME_MAX_CHARS}` });
  }
  if (row.extraCells > 0) {
    errors.push({ column: null, code: "extra_cells", message: `the row has ${row.extraCells} cells past the last header column; quote a cell that holds the separator` });
  }
  const groupName = value("group");
  const localeText = value("locale");
  const locale = localeText === "" ? null : (LOCALE_IDS.get(localeText.toLowerCase()) ?? null);
  if (localeText !== "" && locale === null) {
    errors.push({ column: "locale", code: "unknown_locale", message: `"${localeText}" is not a locale of the app, such as en-US` });
  }
  const device = checkDevice(value("device"), ctx.devices, errors, warnings);
  const proxy = checkProxy(value("proxy"), errors);
  const notes = value("notes");
  if (notes.length > NOTES_MAX_CHARS) {
    errors.push({ column: "notes", code: "notes_too_long", message: `the notes have ${notes.length} characters; the limit is ${NOTES_MAX_CHARS}` });
  }
  for (const column of ["tags", "start_pages"] as const) {
    if (value(column) !== "" && !ctx.hasOrganisation) {
      errors.push({ column, code: "needs_profile_organisation", message: `the ${column} column needs profile organisation, which is not installed; leave it empty` });
    }
  }
  const cookiesFile = value("cookies_file");
  if (cookiesFile !== "" && !ctx.hasCookieImport) {
    errors.push({ column: "cookies_file", code: "needs_cookie_import", message: "the cookies_file column needs the cookie import, which is not installed; leave it empty" });
  } else if (cookiesFile !== "" && !isAbsolute(cookiesFile)) {
    errors.push({ column: "cookies_file", code: "cookies_file_not_absolute", message: `"${cookiesFile}" is not an absolute path; give the full path of the cookies file` });
  }
  return {
    preview: {
      row: row.line,
      name,
      group: groupName === "" ? null : { name: groupName, isNew: !ctx.groupNames.has(groupName.toLowerCase()) },
      locale,
      device: device.preview,
      proxy: proxy?.label ?? null,
      errors,
      warnings,
    },
    rule: device.rule,
    proxy: proxy?.input ?? null,
    notes: notes === "" ? null : notes,
    tags: list(value("tags")),
    startPages: list(value("start_pages")),
    cookiesFile: cookiesFile === "" ? null : cookiesFile,
  };
}

function checkDevice(
  text: string,
  deps: DeviceDealDeps,
  errors: RowIssue[],
  warnings: RowIssue[],
): { rule: DeviceRule | null; preview: PreviewDevice | null } {
  const parsed = parseDeviceRule(text);
  if (!parsed.ok) {
    errors.push({ column: "device", code: "invalid_device_rule", message: parsed.message });
    return { rule: null, preview: null };
  }
  const { rule } = parsed;
  const match = matchDevices(deps, rule);
  const all = [...match.fitting, ...match.shortfall];
  if (rule.kind === "id") {
    const found = all[0];
    if (!found) {
      errors.push({ column: "device", code: "unknown_device", message: `no device has the id ${rule.id}` });
      return { rule: null, preview: null };
    }
    if (found.shortfalls.length > 0) {
      warnings.push({ column: "device", code: "device_shortfall", message: `the device has shortfalls on this host: ${found.shortfalls.join("; ")}` });
    }
    const { row } = found;
    const label = `${row.os} ${row.deviceClass}, Chrome ${row.chromeVersion.split(".")[0]}`;
    return { rule, preview: { id: row.id, label, filter: null, matches: null, shortfalls: found.shortfalls } };
  }
  if (all.length === 0) {
    errors.push({
      column: "device",
      code: "no_device_matches",
      message: settingPoolMessage(deps, rule) ?? `no complete device matches "${ruleText(rule)}"`,
    });
    return { rule: null, preview: null };
  }
  const shortfalls = match.fitting.length === 0 ? match.shortfall[0]!.shortfalls : [];
  if (match.fitting.length === 0) {
    warnings.push({
      column: "device",
      code: "device_shortfall",
      message: `every matching device has shortfalls on this host, such as: ${shortfalls.join("; ")}`,
    });
  }
  return { rule, preview: { id: null, label: null, filter: ruleText(rule), matches: all.length, shortfalls } };
}

function checkProxy(text: string, errors: RowIssue[]): { input: StaticProxyInput; label: string } | null {
  if (text === "") return null;
  const parsed = proxyFromLine(text);
  if (parsed.ok) return parsed;
  errors.push({ column: "proxy", code: "invalid_proxy_line", message: `the proxy line does not parse; use one of: ${ACCEPTED_FORMATS}` });
  return null;
}

// A name that exists already, or that an earlier row of the file holds.
function markDuplicateNames(rows: CheckedRow[], existing: ReadonlySet<string>): void {
  const seen = new Map<string, number>();
  for (const { preview } of rows) {
    if (preview.name === "") continue;
    const earlier = seen.get(preview.name);
    if (existing.has(preview.name)) {
      preview.warnings.push({ column: "name", code: "duplicate_name", message: `a profile named "${preview.name}" exists already` });
    } else if (earlier !== undefined) {
      preview.warnings.push({ column: "name", code: "duplicate_name", message: `row ${earlier} has the same name` });
    }
    if (earlier === undefined) seen.set(preview.name, preview.row);
  }
}

// Two rows with one exit endpoint form a cluster that a site can link (D21).
function markSharedExits(rows: CheckedRow[]): void {
  const byEndpoint = new Map<string, CheckedRow[]>();
  for (const row of rows) {
    if (!row.proxy) continue;
    const key = `${row.proxy.host}:${row.proxy.port}`;
    byEndpoint.set(key, [...(byEndpoint.get(key) ?? []), row]);
  }
  for (const group of byEndpoint.values()) {
    if (group.length < 2) continue;
    for (const row of group) {
      const others = group.filter((other) => other !== row).map((other) => other.preview.row);
      const which = others.length === 1 ? `row ${others[0]} uses` : `rows ${others.join(", ")} use`;
      row.preview.warnings.push({ column: "proxy", code: "shared_exit", message: `${which} the same proxy endpoint` });
    }
  }
}
