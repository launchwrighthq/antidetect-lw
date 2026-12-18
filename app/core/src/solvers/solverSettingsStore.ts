// The app-wide solver settings as one JSON row of the settings table, key
// "solvers" (captcha-solvers spec 2.9, D8). A missing row reads as the defaults
// of 2.2 with the master switch on (A5, 3.1). The read fills an older chain and
// never writes the row; the first save writes the whole object.

import {
  defaultSolverSettings,
  isSolverEntry,
  legacyEntryMode,
  mergeSolverSettings,
  SOLVER_ENTRIES,
  SOLVER_IDS,
  solverEntryKey,
  SolverSettingsError,
  type SolverEntryRef,
  type SolverId,
  type SolverSettings,
} from "@antidetect/contracts";
import type { Db } from "@antidetect/profiles";

export const SOLVER_SETTINGS_KEY = "solvers";

type StoredEntry = Record<string, unknown>;

function isStoredEntry(entry: unknown): entry is StoredEntry {
  return typeof entry === "object" && entry !== null && !Array.isArray(entry);
}

// An entry saved before modes existed gets the legacy mode of its id (puzzle
// mode spec 2.2 step 1). Any other entry stays as stored, for the validator to judge.
function withMode(entry: unknown): unknown {
  if (!isStoredEntry(entry) || entry.mode !== undefined) return entry;
  if (!(SOLVER_IDS as readonly unknown[]).includes(entry.id)) return entry;
  return { ...entry, mode: legacyEntryMode(entry.id as SolverId) };
}

function storedKey(entry: unknown): string | null {
  return isStoredEntry(entry) && isSolverEntry(entry.id, entry.mode) ? solverEntryKey(entry as unknown as SolverEntryRef) : null;
}

// Fill a stored chain with each entry it lacks, enabled (2.2 steps 2 and 3): a
// missing puzzle entry goes right before its service's token entry, any other
// missing entry goes at the end in the default order.
export function fillStoredChain(stored: readonly unknown[]): unknown[] {
  const chain = stored.map(withMode);
  const listed = new Set(chain.map(storedKey));
  const missing = SOLVER_ENTRIES.filter((entry) => !listed.has(solverEntryKey(entry)));
  const atEnd: unknown[] = [];
  for (const { id, mode } of missing) {
    const token = solverEntryKey({ id, mode: "token" });
    const tokenIndex = mode === "puzzle" ? chain.findIndex((item) => storedKey(item) === token) : -1;
    const filled = { id, mode, enabled: true };
    if (tokenIndex >= 0) chain.splice(tokenIndex, 0, filled);
    else atEnd.push(filled);
  }
  return [...chain, ...atEnd];
}

function fillChain(stored: unknown): unknown {
  if (!isStoredEntry(stored) || !Array.isArray(stored.chain)) return stored;
  return { ...stored, chain: fillStoredChain(stored.chain) };
}

export class SolverSettingsStore {
  constructor(private readonly db: Db) {}

  read(): SolverSettings {
    const row = this.db.prepare("SELECT value FROM settings WHERE key = ?").get(SOLVER_SETTINGS_KEY) as { value: string } | undefined;
    if (!row) return defaultSolverSettings();
    const merged = mergeSolverSettings(defaultSolverSettings(), fillChain(JSON.parse(row.value) as unknown));
    if (!merged.ok) throw new Error(`settings row ${SOLVER_SETTINGS_KEY} is damaged at ${merged.field}: ${merged.message}`);
    return merged.settings;
  }

  // Throws SolverSettingsError naming the field for a value outside 2.2.
  update(patch: unknown): SolverSettings {
    const merged = mergeSolverSettings(this.read(), patch);
    if (!merged.ok) throw new SolverSettingsError(merged.field, merged.message);
    this.db
      .prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
      .run(SOLVER_SETTINGS_KEY, JSON.stringify(merged.settings));
    return merged.settings;
  }
}
