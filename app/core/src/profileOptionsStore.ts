// The profile_options rows of the app database (spec sections 2.5, 3.1). It holds
// each profile's Google-services flag, extension-hiding flag, hardware preset, exit
// country, TOR flag, automation state, locale, region source, start pages, captcha
// solver mode, form-fill flag, extension automation switch and the pinned Chrome
// major (null for Latest), keyed by profile id with a cascade delete.
// A missing row reads as the safe defaults with no locale, so
// a profile created before this table reports Google off, extensions hidden, TOR off,
// automation off, and keeps its device config's own locale. The booleans ride as 0
// or 1.

import type { Db } from "@antidetect/profiles";
import { defaultProfileOptions, isSolverMode, type AdvancedOverrides, type ProfileOptions, type SolverMode } from "@antidetect/contracts";
import { unprocessable } from "./errors.ts";

interface OptionsRow {
  google_services: number;
  hardware_preset_id: string | null;
  exit_country: string | null;
  tor: number;
  automation_allow_agents: number;
  automation_playwright: number;
  automation_google: number;
  automation_custom_http: number;
  automation_cdp: number;
  automation_cdp_human_input: number;
  advanced_overrides: string | null;
  hide_extensions: number;
  locale: string | null;
  region_source: string;
  engine_major: number | null;
  start_pages: string | null;
  solver_mode: string;
  form_fill: number;
  automation_extensions: number;
}

const COLUMNS =
  "google_services, hardware_preset_id, exit_country, tor, " +
  "automation_allow_agents, automation_playwright, automation_google, automation_custom_http, " +
  "automation_cdp, automation_cdp_human_input, " +
  "advanced_overrides, hide_extensions, locale, region_source, engine_major, start_pages, solver_mode, form_fill, " +
  "automation_extensions";

// The Advanced overrides ride as a JSON string, so a new override field needs no
// new column. A malformed value reads as no override rather than a launch crash.
function parseOverrides(value: string | null): AdvancedOverrides | null {
  if (value === null || value.length === 0) return null;
  try {
    const parsed = JSON.parse(value) as unknown;
    return typeof parsed === "object" && parsed !== null ? (parsed as AdvancedOverrides) : null;
  } catch {
    return null;
  }
}

// The start pages ride as a JSON array of URL strings; NULL means none. Only
// set writes the column, so any other value is a damaged row.
function parseStartPages(profileId: string, value: string | null): string[] {
  if (value === null) return [];
  const parsed = JSON.parse(value) as unknown;
  if (!Array.isArray(parsed) || !parsed.every((entry) => typeof entry === "string")) {
    throw new Error(`profile_options.start_pages of ${profileId} is not a JSON array of strings`);
  }
  return parsed;
}

// Only set writes the column, after isSolverMode, so any other value is a damaged row.
function parseSolverMode(profileId: string, value: string): SolverMode {
  if (!isSolverMode(value)) throw new Error(`profile_options.solver_mode of ${profileId} is ${JSON.stringify(value)}, not inherit, on or off`);
  return value;
}

// An archive or a client from before captcha solving sends no solverMode: it saves as inherit.
export function checkSolverMode(value: unknown): SolverMode {
  if (value === undefined) return "inherit";
  if (isSolverMode(value)) return value;
  throw unprocessable(`solverMode ${JSON.stringify(value)} is not inherit, on or off`, {
    code: "invalid_solver_mode",
    fields: { field: "solverMode" },
  });
}

// An archive or a client from before the option sends no formFill: it saves as on
// (agent-windows-without-frames D6).
export function checkFormFill(value: unknown): boolean {
  if (value === undefined) return true;
  if (typeof value === "boolean") return value;
  throw unprocessable(`formFill ${JSON.stringify(value)} is not true or false`, {
    code: "invalid_form_fill",
    fields: { field: "formFill" },
  });
}

// An archive or a client from before extension automation sends no extensions:
// it saves as off (extension-automation D1).
export function checkAutomationExtensions(value: unknown): boolean {
  if (value === undefined) return false;
  if (typeof value === "boolean") return value;
  throw unprocessable(`automation.extensions ${JSON.stringify(value)} is not true or false`, {
    code: "invalid_automation_extensions",
    fields: { field: "automation.extensions" },
  });
}

function rowToOptions(profileId: string, row: OptionsRow): ProfileOptions {
  return {
    googleServices: row.google_services !== 0,
    hideExtensions: row.hide_extensions !== 0,
    hardwarePresetId: row.hardware_preset_id,
    exitCountry: row.exit_country,
    tor: row.tor !== 0,
    automation: {
      allowAgents: row.automation_allow_agents !== 0,
      connectors: {
        playwright: row.automation_playwright !== 0,
        google: row.automation_google !== 0,
        customHttp: row.automation_custom_http !== 0,
      },
      cdp: {
        enabled: row.automation_cdp !== 0,
        humanInput: row.automation_cdp_human_input !== 0,
      },
      extensions: row.automation_extensions !== 0,
    },
    advancedOverrides: parseOverrides(row.advanced_overrides),
    locale: row.locale,
    regionSource: row.region_source === "proxy" ? "proxy" : "locale",
    engineMajor: row.engine_major,
    startPages: parseStartPages(profileId, row.start_pages),
    solverMode: parseSolverMode(profileId, row.solver_mode),
    formFill: row.form_fill !== 0,
  };
}

export class ProfileOptionsStore {
  constructor(private readonly db: Db) {}

  get(profileId: string): ProfileOptions {
    const row = this.db
      .prepare(`SELECT ${COLUMNS} FROM profile_options WHERE profile_id = ?`)
      .get(profileId) as OptionsRow | undefined;
    return row ? rowToOptions(profileId, row) : { ...defaultProfileOptions(), locale: null };
  }

  // Replace the whole options set for a profile. The UI editor sends the full
  // ProfileOptions on save, so set is a plain upsert, not a partial merge.
  set(profileId: string, options: ProfileOptions): ProfileOptions {
    // A client of an older release posts automation with no cdp: it saves as off (D1).
    const cdp = (options.automation.cdp as ProfileOptions["automation"]["cdp"] | undefined) ??
      defaultProfileOptions().automation.cdp;
    const solverMode = checkSolverMode((options as Partial<ProfileOptions>).solverMode);
    const formFill = checkFormFill((options as Partial<ProfileOptions>).formFill);
    const extensions = checkAutomationExtensions((options.automation as Partial<ProfileOptions["automation"]>).extensions);
    this.db
      .prepare(
        `INSERT INTO profile_options
           (profile_id, google_services, hardware_preset_id, exit_country, tor,
            automation_allow_agents, automation_playwright, automation_google, automation_custom_http,
            automation_cdp, automation_cdp_human_input,
            advanced_overrides, hide_extensions, locale, region_source, engine_major, start_pages, solver_mode, form_fill,
            automation_extensions)
         VALUES
           (@profile_id, @google_services, @hardware_preset_id, @exit_country, @tor,
            @automation_allow_agents, @automation_playwright, @automation_google, @automation_custom_http,
            @automation_cdp, @automation_cdp_human_input,
            @advanced_overrides, @hide_extensions, @locale, @region_source, @engine_major, @start_pages, @solver_mode, @form_fill,
            @automation_extensions)
         ON CONFLICT(profile_id) DO UPDATE SET
            google_services = excluded.google_services,
            hardware_preset_id = excluded.hardware_preset_id,
            exit_country = excluded.exit_country,
            tor = excluded.tor,
            automation_allow_agents = excluded.automation_allow_agents,
            automation_playwright = excluded.automation_playwright,
            automation_google = excluded.automation_google,
            automation_custom_http = excluded.automation_custom_http,
            automation_cdp = excluded.automation_cdp,
            automation_cdp_human_input = excluded.automation_cdp_human_input,
            advanced_overrides = excluded.advanced_overrides,
            hide_extensions = excluded.hide_extensions,
            locale = excluded.locale,
            region_source = excluded.region_source,
            engine_major = excluded.engine_major,
            start_pages = excluded.start_pages,
            solver_mode = excluded.solver_mode,
            form_fill = excluded.form_fill,
            automation_extensions = excluded.automation_extensions`,
      )
      .run({
        profile_id: profileId,
        google_services: options.googleServices ? 1 : 0,
        hide_extensions: options.hideExtensions ? 1 : 0,
        hardware_preset_id: options.hardwarePresetId,
        exit_country: options.exitCountry,
        tor: options.tor ? 1 : 0,
        automation_allow_agents: options.automation.allowAgents ? 1 : 0,
        automation_playwright: options.automation.connectors.playwright ? 1 : 0,
        automation_google: options.automation.connectors.google ? 1 : 0,
        automation_custom_http: options.automation.connectors.customHttp ? 1 : 0,
        automation_cdp: cdp.enabled ? 1 : 0,
        automation_cdp_human_input: cdp.humanInput ? 1 : 0,
        advanced_overrides: options.advancedOverrides ? JSON.stringify(options.advancedOverrides) : null,
        locale: options.locale,
        region_source: options.regionSource,
        engine_major: options.engineMajor ?? null,
        start_pages: options.startPages.length === 0 ? null : JSON.stringify(options.startPages),
        solver_mode: solverMode,
        form_fill: formFill ? 1 : 0,
        automation_extensions: extensions ? 1 : 0,
      });
    return this.get(profileId);
  }

  // The number of profiles that pin each Chrome major (spec D15).
  pinnedMajors(): Map<number, number> {
    const rows = this.db
      .prepare(
        "SELECT engine_major AS major, COUNT(*) AS profiles FROM profile_options WHERE engine_major IS NOT NULL GROUP BY engine_major",
      )
      .all() as { major: number; profiles: number }[];
    return new Map(rows.map((row) => [row.major, row.profiles]));
  }

  // The number of profiles on Latest. A profile with no options row is on Latest.
  latestCount(): number {
    const row = this.db
      .prepare(
        "SELECT COUNT(*) AS profiles FROM profiles p LEFT JOIN profile_options o ON o.profile_id = p.id WHERE o.engine_major IS NULL",
      )
      .get() as { profiles: number };
    return row.profiles;
  }
}
