// Loads an extension that enters the launch set of a running profile into its
// engine (extensions-marketplace spec 2.7), and unloads one that leaves it
// (extension-automation D15). It sends the managed settings before a load and
// after a settings write (extension-settings spec 2.7). A database change is final before
// this runs: a load that fails here leaves the rows, so the next launch loads
// the extension. The queue holds calls in flight to this process's own engines
// and no shared state (instance-agnostic).

import { join, sep } from "node:path";
import type { ExtensionPolicy, LoadExtensionsResult, UnloadExtensionsResult } from "@antidetect/contracts";
import { EngineCallError, isUnknownMethod } from "@antidetect/engine-host";
import type { BrowserProfile } from "@antidetect/profiles";
import { lacksEngineMethod } from "./extensionEngineGate.ts";
import { compareChromeVersions } from "./extensionManifest.ts";
import type { ExtensionRow } from "./extensionStore.ts";
import type { LiveLoadEntry } from "./dto.ts";

export interface RunningSession {
  profileId: string;
  // The version folders the engine holds: its launch folders and each later load.
  extensionFolders: readonly string[];
  // The full Chrome version of the session's engine. Absent in a test double.
  engineVersion?: string;
  // Sends the folders to the engine and records each loaded one in
  // extensionFolders. Absent, the session loads only at a launch.
  loadExtensions?: (folders: readonly string[]) => Promise<LoadExtensionsResult>;
  // Unloads the ids and drops their folders from extensionFolders. Absent, an
  // extension leaves only at the next launch.
  unloadExtensions?: (ids: readonly string[]) => Promise<UnloadExtensionsResult>;
  // Replaces the managed settings bundle of the engine. Absent, settings reach
  // the engine only at a launch.
  setExtensionPolicy?: (policy: ExtensionPolicy) => Promise<void>;
}

// The change that ran. It limits the sessions and the extensions of one sync.
export interface LiveLoadScope {
  profileId?: string;
  extensionId?: string;
}

export interface ExtensionLiveLoadDeps {
  // <dataDir>/extensions (profile-extensions spec 2.4).
  libraryDir: string;
  runningSessions: () => RunningSession[];
  profile: (profileId: string) => Promise<BrowserProfile | null>;
  // The live entries of the profile's launch set.
  launchRows: (profile: BrowserProfile) => ExtensionRow[];
  pendingPurges: (profileId: string) => string[];
  // The effective managed settings of the ids that have any.
  policyFor: (ids: readonly string[]) => Promise<ExtensionPolicy>;
  // Absent, a line goes to stderr, the service journal.
  log?: (line: string) => void;
}

export interface ExtensionLiveLoad {
  syncRunningProfiles(scope?: LiveLoadScope): Promise<LiveLoadEntry[]>;
  // Sends the settings to each running profile that holds the extension.
  applySettings(extensionId: string): Promise<LiveLoadEntry[]>;
}

export const ENGINE_WITHOUT_LIVE_LOAD = "This engine version loads new extensions at the next launch.";
export const ENGINE_WITHOUT_UNLOAD = "This engine version removes the extension at the next launch.";
export const ENGINE_WITHOUT_EXTENSION_POLICY = "This engine version applies extension settings at the next launch.";
const PURGE_FIRST = "The next launch removes the old data of this extension and then loads it.";

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// An engine that cannot unload now leaves the extension out at the next launch.
function unloadRestartReason(error: unknown): string | null {
  if (isUnknownMethod(error)) return ENGINE_WITHOUT_UNLOAD;
  if (!(error instanceof EngineCallError)) return null;
  if (error.code === "engine_without_extension_automation") return ENGINE_WITHOUT_UNLOAD;
  return null;
}

export function createExtensionLiveLoad(deps: ExtensionLiveLoadDeps): ExtensionLiveLoad {
  const log = deps.log ?? ((line: string) => void process.stderr.write(`${line}\n`));
  // The last sync of each profile. The next one starts after it, so it reads
  // the folders that the earlier answer recorded.
  const tails = new Map<string, Promise<unknown>>();

  function queued<T>(profileId: string, work: () => Promise<T>): Promise<T> {
    const run = (tails.get(profileId) ?? Promise.resolve()).then(work, work);
    const tail = run.catch(() => undefined).then(() => {
      if (tails.get(profileId) === tail) tails.delete(profileId);
    });
    tails.set(profileId, tail);
    return run;
  }

  const versionDir = (row: ExtensionRow): string => join(deps.libraryDir, row.id, row.version);

  // A session that holds any version of the id keeps it (spec 1.5, no live update).
  function holds(session: RunningSession, id: string): boolean {
    const prefix = join(deps.libraryDir, id) + sep;
    return session.extensionFolders.some((folder) => folder.startsWith(prefix));
  }

  // The ids of the library whose folders the session holds.
  function heldIds(session: RunningSession): string[] {
    const prefix = join(deps.libraryDir) + sep;
    const ids = session.extensionFolders
      .filter((folder) => folder.startsWith(prefix))
      .map((folder) => folder.slice(prefix.length).split(sep)[0]!);
    return [...new Set(ids)];
  }

  function restartReason(session: RunningSession, row: ExtensionRow, purges: ReadonlySet<string>): string | null {
    if (purges.has(row.id)) return PURGE_FIRST;
    const minimum = row.minimumChromeVersion;
    const engine = session.engineVersion;
    if (minimum && engine && compareChromeVersions(minimum, engine) > 0) {
      return `Extension ${row.name} needs Chrome ${minimum} or later. This profile's engine is Chrome ${engine}.`;
    }
    return session.loadExtensions ? null : ENGINE_WITHOUT_LIVE_LOAD;
  }

  async function syncSession(session: RunningSession, scope: LiveLoadScope): Promise<LiveLoadEntry[]> {
    const profile = await deps.profile(session.profileId);
    if (!profile) return [];
    const entryOf = (extensionId: string, status: LiveLoadEntry["status"], message: string | null): LiveLoadEntry => ({
      profileId: profile.id,
      profileName: profile.name,
      extensionId,
      status,
      message,
    });
    const entry = (row: ExtensionRow, status: LiveLoadEntry["status"], message: string | null): LiveLoadEntry =>
      entryOf(row.id, status, message);
    const inScope = (id: string): boolean => scope.extensionId === undefined || id === scope.extensionId;
    const launchRows = deps.launchRows(profile);
    const launchIds = new Set(launchRows.map((row) => row.id));
    const leaving = heldIds(session).filter((id) => inScope(id) && !launchIds.has(id));
    const unloads = leaving.length > 0 ? await unloadFrom(session, leaving, entryOf) : [];
    const missing = launchRows.filter((row) => inScope(row.id) && !holds(session, row.id));
    const purges = new Set(missing.length > 0 ? deps.pendingPurges(profile.id) : []);
    const entries: LiveLoadEntry[] = [...unloads];
    const send: ExtensionRow[] = [];
    for (const row of missing) {
      const reason = restartReason(session, row, purges);
      if (reason === null) send.push(row);
      else entries.push(entry(row, "needs_restart", reason));
    }
    if (send.length === 0) return entries;
    return [...entries, ...(await loadInto(session, send, entry))];
  }

  async function loadInto(
    session: RunningSession,
    rows: ExtensionRow[],
    entry: (row: ExtensionRow, status: LiveLoadEntry["status"], message: string | null) => LiveLoadEntry,
  ): Promise<LiveLoadEntry[]> {
    const failed = (row: ExtensionRow, message: string): LiveLoadEntry => {
      log(`profile ${session.profileId}: live load of extension ${row.id} failed: ${message}`);
      return entry(row, "failed", message);
    };
    const unsettled = await policyBeforeLoad(session, rows);
    const waiting = rows.filter((row) => unsettled.has(row.id)).map((row) => entry(row, "needs_restart", ENGINE_WITHOUT_EXTENSION_POLICY));
    rows = rows.filter((row) => !unsettled.has(row.id));
    if (rows.length === 0) return waiting;
    return [...waiting, ...(await loadRows(session, rows, entry, failed))];
  }

  async function loadRows(
    session: RunningSession,
    rows: ExtensionRow[],
    entry: (row: ExtensionRow, status: LiveLoadEntry["status"], message: string | null) => LiveLoadEntry,
    failed: (row: ExtensionRow, message: string) => LiveLoadEntry,
  ): Promise<LiveLoadEntry[]> {
    let result: LoadExtensionsResult;
    try {
      result = await session.loadExtensions!(rows.map(versionDir));
    } catch (error) {
      if (isUnknownMethod(error)) return rows.map((row) => entry(row, "needs_restart", ENGINE_WITHOUT_LIVE_LOAD));
      return rows.map((row) => failed(row, messageOf(error)));
    }
    const loaded = new Set(result.loaded.map((extension) => extension.folder));
    const refused = new Map(result.failed.map((failure) => [failure.folder, failure.message]));
    return rows.map((row) => {
      const folder = versionDir(row);
      if (loaded.has(folder)) return entry(row, "loaded", null);
      return failed(row, refused.get(folder) ?? "the engine gave no answer for this extension");
    });
  }

  // The engine holds the settings before the onInstalled of a new extension
  // runs (extension-settings spec 3.3). It answers the ids that have settings
  // the engine cannot take: those wait for a restart instead of loading bare.
  // Another failure logs, and the load goes on.
  async function policyBeforeLoad(session: RunningSession, rows: ExtensionRow[]): Promise<Set<string>> {
    const policy = await deps.policyFor([...new Set([...heldIds(session), ...rows.map((row) => row.id)])]);
    const withSettings = new Set(rows.filter((row) => Object.hasOwn(policy, row.id)).map((row) => row.id));
    if (withSettings.size === 0) return new Set();
    if (!session.setExtensionPolicy) return withSettings;
    try {
      await session.setExtensionPolicy(policy);
    } catch (error) {
      if (lacksEngineMethod(error)) return withSettings;
      log(`profile ${session.profileId}: the settings of ${[...withSettings].join(", ")} before the live load failed: ${messageOf(error)}`);
    }
    return new Set();
  }

  async function applyTo(session: RunningSession, extensionId: string): Promise<LiveLoadEntry[]> {
    const profile = await deps.profile(session.profileId);
    if (!profile) return [];
    const entry = (status: LiveLoadEntry["status"], message: string | null): LiveLoadEntry => ({
      profileId: profile.id,
      profileName: profile.name,
      extensionId,
      status,
      message,
    });
    if (!session.setExtensionPolicy) return [entry("needs_restart", ENGINE_WITHOUT_EXTENSION_POLICY)];
    try {
      await session.setExtensionPolicy(await deps.policyFor(heldIds(session)));
      return [entry("applied", null)];
    } catch (error) {
      if (lacksEngineMethod(error)) return [entry("needs_restart", ENGINE_WITHOUT_EXTENSION_POLICY)];
      log(`profile ${session.profileId}: the settings of extension ${extensionId} failed: ${messageOf(error)}`);
      return [entry("failed", messageOf(error))];
    }
  }

  // A failed unload leaves the extension running; the next launch leaves it out.
  async function unloadFrom(
    session: RunningSession,
    ids: string[],
    entry: (extensionId: string, status: LiveLoadEntry["status"], message: string | null) => LiveLoadEntry,
  ): Promise<LiveLoadEntry[]> {
    if (!session.unloadExtensions) return ids.map((id) => entry(id, "needs_restart", ENGINE_WITHOUT_UNLOAD));
    const failed = (id: string, message: string): LiveLoadEntry => {
      log(`profile ${session.profileId}: unload of extension ${id} failed: ${message}`);
      return entry(id, "unload_failed", message);
    };
    let result: UnloadExtensionsResult;
    try {
      result = await session.unloadExtensions(ids);
    } catch (error) {
      const reason = unloadRestartReason(error);
      if (reason !== null) return ids.map((id) => entry(id, "needs_restart", reason));
      return ids.map((id) => failed(id, messageOf(error)));
    }
    const unloaded = new Set(result.unloaded);
    const refused = new Map(result.failed.map((failure) => [failure.id, failure.reason]));
    return ids.map((id) => {
      if (unloaded.has(id)) return entry(id, "unloaded", null);
      return failed(id, refused.get(id) ?? "the engine gave no answer for this extension");
    });
  }

  return {
    async syncRunningProfiles(scope = {}) {
      const profileIds = deps
        .runningSessions()
        .map((session) => session.profileId)
        .filter((profileId) => scope.profileId === undefined || profileId === scope.profileId);
      // The session is read again after the wait: the profile can stop or restart meanwhile.
      const syncProfile = async (profileId: string): Promise<LiveLoadEntry[]> => {
        const session = deps.runningSessions().find((running) => running.profileId === profileId);
        return session ? syncSession(session, scope) : [];
      };
      const entries = await Promise.all(profileIds.map((profileId) => queued(profileId, () => syncProfile(profileId))));
      return entries.flat();
    },
    async applySettings(extensionId) {
      const profileIds = deps
        .runningSessions()
        .filter((session) => holds(session, extensionId))
        .map((session) => session.profileId);
      const applyProfile = async (profileId: string): Promise<LiveLoadEntry[]> => {
        const session = deps.runningSessions().find((running) => running.profileId === profileId);
        return session && holds(session, extensionId) ? applyTo(session, extensionId) : [];
      };
      const entries = await Promise.all(profileIds.map((profileId) => queued(profileId, () => applyProfile(profileId))));
      return entries.flat();
    },
  };
}
