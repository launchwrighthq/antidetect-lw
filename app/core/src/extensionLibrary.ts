// The extension library service (profile-extensions spec 2.4 to 2.13). Each
// extension route is one call here. The tables hold the shared state and the
// stage metadata lives in stage.json, so no answer depends on process memory.
// The running sessions are this process's own engines (sessionManager.ts).

import { mkdir, readdir, rename, rm } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import type { ExtensionManagedSettings, ExtensionPolicy, ProfileOptions } from "@antidetect/contracts";
import type { BrowserProfile, ProfileStore } from "@antidetect/profiles";
import { conflict, notFound, unprocessable } from "./errors.ts";
import { writeManifestKey } from "./extensionKey.ts";
import { compareChromeVersions, extensionReach, readExtensionManifest } from "./extensionManifest.ts";
import { refusals } from "./extensionRefusal.ts";
import type { ExtensionStager, StagedPackage } from "./extensionStager.ts";
import type { StagingArea } from "./extensionStaging.ts";
import { extensionFacts, type ExtensionRow, type ExtensionStore, type ProfileExtensionState } from "./extensionStore.ts";
import { createExtensionUpdates, type ExtensionUpdates } from "./extensionUpdates.ts";
import { deviceConfigForPreset } from "./hardwarePresets.ts";
import type { DeviceDb } from "./deviceDb.ts";
import { createExtensionLiveLoad, type LiveLoadScope, type RunningSession } from "./extensionLiveLoad.ts";
import { createManagedSettings } from "./extensionManagedSettings.ts";
import { loadExtensionSettingsDefaults } from "./extensionSettingsDefaults.ts";
import type { ManagedValues } from "./managedSettings.ts";
import { launchSet } from "./launchSet.ts";
import type { LaunchExtensions } from "./sessionManager.ts";
import { sharedSetWarnings, type SharedSetEntry, type SharedSetWarning } from "./sharedSetWarning.ts";
import { readPackageIcon } from "./storeCatalog/packageIcon.ts";
import type { WebStoreClient } from "./webStoreClient.ts";
import type { ExtensionLibrary, ExtensionSummary, LiveLoadEntry, ProfileExtensions, StagedExtension } from "./dto.ts";

export type { RunningSession };

export type StageRequest =
  | { source: "store"; ref: string }
  | { source: "folder"; path: string }
  | { source: "crx"; bytes: Buffer; fileName: string | null };

// groupIds turns a new entry on for those groups in the same write, and
// allProfiles for every profile. Absent, the entry lands in the library only.
// acceptRisks names each risk of the stage that a person accepted.
export interface CommitOptions {
  groupIds?: string[];
  allProfiles?: boolean;
  acceptRisks?: string[];
}

export interface ExtensionLibraryDeps {
  store: ExtensionStore;
  profiles: ProfileStore;
  deviceDb: Pick<DeviceDb, "getConfig">;
  optionsFor: (profileId: string) => ProfileOptions;
  staging: StagingArea;
  stager: ExtensionStager;
  webStore: WebStoreClient;
  // <dataDir>/extensions (spec 2.4).
  libraryDir: string;
  engineChromeVersion: () => string;
  runningSessions: () => RunningSession[];
  now?: () => Date;
  // The sink of a live load failure line. Absent, stderr.
  log?: (line: string) => void;
  // The shipped managed settings. Absent, extensionSettingsDefaults.json.
  settingsDefaults?: ExtensionPolicy;
}

export interface ExtensionIcon {
  bytes: Buffer;
  contentType: string;
}

export interface ExtensionLibraryService {
  library(): Promise<ExtensionLibrary>;
  stage(request: StageRequest): Promise<StagedExtension>;
  commit(stageId: string, options?: CommitOptions): Promise<ExtensionSummary>;
  cancel(stageId: string): Promise<void>;
  checkUpdates(options: { staleOnly: boolean }): Promise<ExtensionLibrary>;
  checkUpdate(id: string): Promise<ExtensionSummary>;
  applyUpdate(id: string, options: { acceptPermissions: boolean }): Promise<ExtensionSummary>;
  rollback(id: string): Promise<ExtensionSummary>;
  replace(id: string, request: StageRequest): Promise<StagedExtension>;
  // An absent allProfiles keeps the stored value.
  setGroups(id: string, groupIds: string[], allProfiles?: boolean): Promise<ExtensionSummary>;
  remove(id: string, options: { removeData: boolean }): Promise<void>;
  icon(id: string): Promise<ExtensionIcon>;
  profileExtensions(profileId: string): Promise<ProfileExtensions>;
  setProfileState(profileId: string, extensionId: string, state: ProfileExtensionState | null): Promise<ProfileExtensions>;
  removeData(profileId: string, extensionId: string): Promise<ProfileExtensions>;
  managedSettings(id: string): Promise<ExtensionManagedSettings>;
  // Writes the user's values, or null to reset, then sends the settings to
  // each running profile that holds the extension (extension-settings spec 2.7).
  setManagedSettings(id: string, settings: ManagedValues | null): Promise<ExtensionManagedSettings>;
  launchExtensions(profileId: string, engineChromeVersion: string): Promise<LaunchExtensions>;
  removedExtensionData(profileId: string, extensionIds: string[]): Promise<void>;
  // Loads what the launch sets of the running profiles gained (extensions-marketplace
  // spec 2.7). The routes of this service call it themselves; the profile update calls it.
  syncRunningProfiles(scope?: LiveLoadScope): Promise<LiveLoadEntry[]>;
  // Removes expired stages and unused version folders, then checks the stale entries.
  start(): Promise<void>;
}

function stagedDto(staged: StagedPackage, replacesId: string | null): StagedExtension {
  return {
    stageId: staged.stageId,
    source: staged.source,
    id: staged.id,
    name: staged.facts?.name ?? null,
    version: staged.facts?.version ?? null,
    manifestVersion: staged.facts?.manifestVersion ?? null,
    minimumChromeVersion: staged.facts?.minimumChromeVersion ?? null,
    permissions: staged.facts?.permissions ?? [],
    hostPermissions: staged.facts?.hostPermissions ?? [],
    reach: staged.reach,
    warnings: staged.warnings,
    risks: staged.risks,
    refusal: staged.refusal,
    replacesId,
  };
}

function updateState(row: ExtensionRow): ExtensionSummary["updateState"] {
  if (row.availableVersion === null) return "current";
  return row.reviewPermissions !== null && row.reviewPermissions.length > 0 ? "needs_review" : "update";
}

interface ProfileContext {
  profile: BrowserProfile;
  options: ProfileOptions;
  set: string[];
}

export function createExtensionLibrary(deps: ExtensionLibraryDeps): ExtensionLibraryService {
  const { store, libraryDir } = deps;
  const now = (): string => (deps.now ? deps.now() : new Date()).toISOString();
  // Every rm and rename of a version folder goes through here (D3). One id
  // segment and one version segment, so no name reaches outside the library.
  const versionDir = (id: string, version: string): string => {
    const idDir = resolve(libraryDir, id);
    const target = resolve(idDir, version);
    if (dirname(idDir) !== resolve(libraryDir) || dirname(target) !== idDir) {
      throw new Error(`extension ${JSON.stringify(id)} version ${JSON.stringify(version)} names a folder outside the library ${libraryDir}`);
    }
    return target;
  };

  // A removed entry with purges left is no entry: a new add of its id revives it.
  function isLive(id: string): boolean {
    const row = store.get(id);
    return row !== null && row.removedAt === null;
  }

  function liveEntry(id: string): ExtensionRow {
    const row = store.get(id);
    if (!row || row.removedAt !== null) throw notFound(`no extension ${id} in the library`);
    return row;
  }

  async function requireProfile(profileId: string): Promise<BrowserProfile> {
    const profile = await deps.profiles.get(profileId);
    if (!profile) throw notFound(`no profile ${profileId}`);
    return profile;
  }

  function profileSet(profile: BrowserProfile): string[] {
    return launchSet(store.inheritedIds(profile.groupId), store.profileRows(profile.id));
  }

  async function profileContexts(): Promise<ProfileContext[]> {
    const profiles = await deps.profiles.list();
    return profiles.map((profile) => ({ profile, options: deps.optionsFor(profile.id), set: profileSet(profile) }));
  }

  function warningsOf(contexts: ProfileContext[], rows: ExtensionRow[]): SharedSetWarning[] {
    const entries = new Map<string, SharedSetEntry>(rows.map((row) => [row.id, row]));
    return sharedSetWarnings(
      contexts.map((context) => ({
        profileId: context.profile.id,
        hideExtensions: context.options.hideExtensions,
        launchSet: context.set,
      })),
      entries,
    );
  }

  function runningProfilesOf(id: string): number {
    const prefix = join(libraryDir, id) + sep;
    return deps.runningSessions().filter((session) => session.extensionFolders.some((folder) => folder.startsWith(prefix)))
      .length;
  }

  function summaryOf(row: ExtensionRow, contexts: ProfileContext[], groupNames: Map<string, string>): ExtensionSummary {
    return {
      id: row.id,
      name: row.name,
      source: row.source,
      version: row.version,
      previousVersion: row.previousVersion,
      availableVersion: row.availableVersion,
      reviewPermissions: row.reviewPermissions,
      updateState: updateState(row),
      manifestVersion: row.manifestVersion,
      minimumChromeVersion: row.minimumChromeVersion,
      permissions: row.permissions,
      hostPermissions: row.hostPermissions,
      contentScriptMatches: row.contentScriptMatches,
      hasWebAccessibleResources: row.hasWebAccessibleResources,
      iconUrl: row.iconPath ? `/api/extensions/${row.id}/icon` : null,
      addedAt: row.addedAt,
      updatedAt: row.updatedAt,
      lastCheckedAt: row.lastCheckedAt,
      usage: {
        allProfiles: store.allProfiles(row.id),
        groups: store.groupIdsOf(row.id).map((id) => ({ id, name: groupNames.get(id) ?? id })),
        profiles: contexts
          .filter((context) => context.set.includes(row.id))
          .map((context) => ({ id: context.profile.id, name: context.profile.name })),
      },
      runningProfiles: runningProfilesOf(row.id),
    };
  }

  async function groupNameMap(): Promise<Map<string, string>> {
    return new Map((await deps.profiles.listGroups()).map((group) => [group.id, group.name]));
  }

  async function summary(id: string): Promise<ExtensionSummary> {
    return summaryOf(liveEntry(id), await profileContexts(), await groupNameMap());
  }

  const log = deps.log ?? ((line: string) => void process.stderr.write(`${line}\n`));
  const settings = createManagedSettings({
    store,
    defaults: deps.settingsDefaults ?? loadExtensionSettingsDefaults(),
    versionDir,
    log,
  });

  const liveLoad = createExtensionLiveLoad({
    libraryDir,
    runningSessions: deps.runningSessions,
    profile: (profileId) => deps.profiles.get(profileId),
    launchRows: (profile) => profileSet(profile).map(liveEntry),
    pendingPurges: (profileId) => store.pendingPurges(profileId),
    policyFor: (ids) => settings.policyFor(ids),
    log,
  });

  // The summary is read after the load, so runningProfiles counts the profiles that loaded it.
  async function summaryAfterLiveLoad(id: string): Promise<ExtensionSummary> {
    const loads = await liveLoad.syncRunningProfiles({ extensionId: id });
    return { ...(await summary(id)), liveLoad: loads };
  }

  async function requireGroups(groupIds: readonly string[]): Promise<void> {
    const known = await groupNameMap();
    const unknown = groupIds.filter((groupId) => !known.has(groupId));
    if (unknown.length > 0) throw unprocessable(`no group ${unknown.join(", ")}`, { code: "unknown_group" });
  }

  async function library(): Promise<ExtensionLibrary> {
    const rows = store.list();
    const contexts = await profileContexts();
    const groupNames = await groupNameMap();
    return {
      extensions: rows.map((row) => summaryOf(row, contexts, groupNames)),
      sharedSetWarnings: warningsOf(contexts, rows),
    };
  }

  // Moves a verified package to <id>/<version>/. A folder of the same version
  // that no row names is a leftover of a failed commit and goes first.
  async function install(id: string, version: string, packageDir: string): Promise<void> {
    const target = versionDir(id, version);
    await mkdir(dirname(target), { recursive: true });
    await rm(target, { recursive: true, force: true });
    await rename(packageDir, target);
  }

  // Keeps each entry's current, previous and available version, and every
  // folder a running session launched with (spec 2.9, R10).
  async function sweepFolders(): Promise<void> {
    const inUse = new Set(deps.runningSessions().flatMap((session) => session.extensionFolders.map((folder) => resolve(folder))));
    let ids: string[];
    try {
      ids = (await readdir(libraryDir, { withFileTypes: true }))
        .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
        .map((entry) => entry.name);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
      throw error;
    }
    for (const id of ids) {
      const row = store.get(id);
      const keep = new Set(
        row && row.removedAt === null ? [row.version, row.previousVersion, row.availableVersion].filter((v) => v !== null) : [],
      );
      const versions = await readdir(join(libraryDir, id));
      for (const version of versions) {
        const folder = resolve(versionDir(id, version));
        if (keep.has(version) || inUse.has(folder)) continue;
        await rm(folder, { recursive: true, force: true });
      }
      if ((await readdir(join(libraryDir, id))).length === 0) await rm(join(libraryDir, id), { recursive: true, force: true });
    }
  }

  async function stagePackage(request: StageRequest): Promise<StagedPackage> {
    await deps.staging.sweep();
    if (request.source === "store") return deps.stager.stageStore(request.ref);
    if (request.source === "crx") return deps.stager.stageCrx(request.bytes);
    return deps.stager.stageFolder(request.path);
  }

  async function withRefusal(staged: StagedPackage, refusal: StagedPackage["refusal"]): Promise<StagedPackage> {
    const refused = { ...staged, refusal };
    await deps.staging.writeMeta(staged.stageId, { staged: refused });
    return refused;
  }

  // A keyless folder takes the key of the entry it replaces, so the id stays (D2).
  async function adoptEntryKey(staged: StagedPackage, row: ExtensionRow, request: StageRequest): Promise<StagedPackage> {
    if (request.source !== "folder" || staged.facts === null || staged.id === row.id) return staged;
    if ((await readExtensionManifest(request.path)).key !== null) return staged;
    const entryKey = (await readExtensionManifest(versionDir(row.id, row.version))).key;
    if (entryKey === null) throw new Error(`the library copy of ${row.id} ${row.version} has no manifest key`);
    const id = await writeManifestKey(staged.packageDir, Buffer.from(entryKey, "base64"));
    const facts = await readExtensionManifest(staged.packageDir);
    const adopted = { ...staged, id, facts, reach: extensionReach(facts) };
    await deps.staging.writeMeta(staged.stageId, { staged: adopted });
    return adopted;
  }

  async function stage(request: StageRequest): Promise<StagedExtension> {
    const staged = await stagePackage(request);
    if (staged.refusal === null && staged.id !== null && isLive(staged.id)) {
      return stagedDto(await withRefusal(staged, refusals.alreadyInLibrary(staged.id)), null);
    }
    return stagedDto(staged, null);
  }

  async function replace(id: string, request: StageRequest): Promise<StagedExtension> {
    const row = liveEntry(id);
    if (row.source === "store") {
      throw conflict(`extension ${id} comes from the Chrome Web Store; it updates through Check for updates`, {
        code: "store_entry",
      });
    }
    const staged = await adoptEntryKey(await stagePackage(request), row, request);
    await deps.staging.writeMeta(staged.stageId, { replacesId: id });
    if (staged.refusal === null && staged.id !== id) {
      return stagedDto(await withRefusal(staged, refusals.idMismatch(id, staged.id ?? "unknown")), id);
    }
    return stagedDto(staged, id);
  }

  async function commit(stageId: string, options: CommitOptions = {}): Promise<ExtensionSummary> {
    const record = await deps.staging.read(stageId);
    const staged = record?.meta.staged as StagedPackage | undefined;
    if (!record || !staged) throw notFound(`no staged extension ${stageId}; a stage ends after commit, cancel or 1 hour`);
    if (staged.refusal) throw unprocessable(staged.refusal.message, { code: staged.refusal.code });
    if (staged.id === null || staged.facts === null) throw unprocessable(`stage ${stageId} holds no verified package`);
    const unaccepted = staged.risks.find((risk) => !(options.acceptRisks ?? []).includes(risk.code));
    if (unaccepted) {
      throw unprocessable(`${unaccepted.message} Accept the risk to add it.`, { code: unaccepted.code });
    }
    const replacesId = typeof record.meta.replacesId === "string" ? record.meta.replacesId : null;
    const { id, facts } = staged;
    if (options.groupIds !== undefined) {
      if (replacesId !== null) {
        throw unprocessable(`a replacement of ${replacesId} keeps the groups of its entry; send no groupIds`, {
          code: "groups_on_replace",
        });
      }
      await requireGroups(options.groupIds);
    }
    if (options.allProfiles !== undefined && replacesId !== null) {
      throw unprocessable(`a replacement of ${replacesId} keeps the All profiles choice of its entry; send no allProfiles`, {
        code: "all_profiles_on_replace",
      });
    }
    if (replacesId === null) {
      const duplicate = (): Error => conflict(refusals.alreadyInLibrary(id).message, { code: "already_in_library" });
      if (isLive(id)) throw duplicate();
      await install(id, facts.version, staged.packageDir);
      const inserted = store.insert(
        id,
        staged.source,
        facts.version,
        extensionFacts(facts),
        now(),
        options.groupIds ?? [],
        options.allProfiles ?? false,
      );
      if (!inserted) throw duplicate();
    } else {
      const row = liveEntry(replacesId);
      if (facts.version === row.version || facts.version === row.previousVersion) {
        throw conflict(`version ${facts.version} of ${id} is already in the library; raise the version in manifest.json`, {
          code: "same_version",
        });
      }
      await install(id, facts.version, staged.packageDir);
      store.setVersion(id, facts.version, row.version, extensionFacts(facts), now());
    }
    await deps.staging.remove(stageId);
    await sweepFolders();
    return summaryAfterLiveLoad(id);
  }

  async function rollback(id: string): Promise<ExtensionSummary> {
    const row = liveEntry(id);
    if (row.previousVersion === null) throw conflict(`extension ${id} has no previous version`, { code: "no_previous" });
    const facts = await readExtensionManifest(versionDir(id, row.previousVersion));
    store.setVersion(id, row.previousVersion, row.version, extensionFacts(facts), now());
    await sweepFolders();
    return summary(id);
  }

  async function setGroups(id: string, groupIds: string[], allProfiles?: boolean): Promise<ExtensionSummary> {
    liveEntry(id);
    await requireGroups(groupIds);
    store.setGroups(id, groupIds, allProfiles);
    return summaryAfterLiveLoad(id);
  }

  // With removeData, every profile that uses the entry or has a row for it gets a purge.
  async function remove(id: string, options: { removeData: boolean }): Promise<void> {
    liveEntry(id);
    const contexts = await profileContexts();
    const purge = options.removeData
      ? [
          ...new Set([
            ...contexts.filter((context) => context.set.includes(id)).map((context) => context.profile.id),
            ...store.profileRowsOf(id).map((row) => row.profileId),
          ]),
        ]
      : [];
    store.remove(id, purge, now());
    // The running profiles unload it first, so the sweep can drop its folders.
    await liveLoad.syncRunningProfiles({ extensionId: id });
    await sweepFolders();
  }

  async function icon(id: string): Promise<ExtensionIcon> {
    const row = liveEntry(id);
    return readPackageIcon(versionDir(id, row.version), row.iconPath, `extension ${id}`);
  }

  function mobileOf(profile: BrowserProfile, options: ProfileOptions): boolean {
    const preset = options.hardwarePresetId ? deviceConfigForPreset(options.hardwarePresetId) : null;
    const config = preset ?? deps.deviceDb.getConfig(profile.deviceProfileId);
    return config?.navigator.userAgentData.mobile === true;
  }

  async function profileExtensions(profileId: string): Promise<ProfileExtensions> {
    const profile = await requireProfile(profileId);
    const options = deps.optionsFor(profileId);
    const groupRows = profile.groupId ? store.groupExtensionIds(profile.groupId) : [];
    const allRows = store.allProfileExtensionIds();
    const rows = new Map(store.profileRows(profileId).map((row) => [row.extensionId, row]));
    const set = launchSet(store.inheritedIds(profile.groupId), [...rows.values()]);
    const entries = store.list();
    const byId = new Map(entries.map((entry) => [entry.id, entry]));
    const contexts = await profileContexts();
    const shared = warningsOf(contexts, entries).find((warning) => warning.profileIds.includes(profileId)) ?? null;
    return {
      profileId,
      groupId: profile.groupId ?? null,
      mobile: mobileOf(profile, options),
      running: deps.runningSessions().some((session) => session.profileId === profileId),
      hideExtensions: options.hideExtensions,
      launchSet: set.flatMap((id) => {
        const entry = byId.get(id);
        if (!entry) return [];
        const origin: ProfileExtensions["launchSet"][number]["origin"] =
          rows.get(id)?.state === "on" ? "profile" : allRows.includes(id) ? "all" : "group";
        return [{ id, name: entry.name, version: entry.version, source: entry.source, origin }];
      }),
      entries: entries.map((entry) => {
        const row = rows.get(entry.id);
        return {
          id: entry.id,
          name: entry.name,
          version: entry.version,
          source: entry.source,
          state: row?.state ?? "inherit",
          fromGroup: groupRows.includes(entry.id),
          fromAllProfiles: allRows.includes(entry.id),
          effective: set.includes(entry.id),
          purgePending: row?.purgePending ?? false,
          dataRemovedAt: row?.dataRemovedAt ?? null,
          minimumChromeVersion: entry.minimumChromeVersion,
        };
      }),
      sharedSetWarning: shared,
    };
  }

  async function setProfileState(
    profileId: string,
    extensionId: string,
    state: ProfileExtensionState | null,
  ): Promise<ProfileExtensions> {
    await requireProfile(profileId);
    liveEntry(extensionId);
    store.setProfileState(profileId, extensionId, state);
    // On loads the extension and off unloads it (extension-automation D15).
    const loads = await liveLoad.syncRunningProfiles({ profileId, extensionId });
    return { ...(await profileExtensions(profileId)), liveLoad: loads };
  }

  async function removeData(profileId: string, extensionId: string): Promise<ProfileExtensions> {
    await requireProfile(profileId);
    liveEntry(extensionId);
    store.markPurge(profileId, extensionId);
    return profileExtensions(profileId);
  }

  // An entry above the engine's Chrome stays out of the launch with a warning (R4).
  async function launchExtensions(profileId: string, engineChromeVersion: string): Promise<LaunchExtensions> {
    const profile = await requireProfile(profileId);
    const folders: string[] = [];
    const ids: string[] = [];
    const warnings: string[] = [];
    for (const id of profileSet(profile)) {
      const row = liveEntry(id);
      const minimum = row.minimumChromeVersion;
      if (minimum && compareChromeVersions(minimum, engineChromeVersion) > 0) {
        warnings.push(
          `Extension ${row.name} (${id}) needs Chrome ${minimum} or later. This profile's engine is Chrome ${engineChromeVersion}, so it launched without it.`,
        );
        continue;
      }
      folders.push(versionDir(id, row.version));
      ids.push(id);
    }
    const policy = await settings.policyFor(ids);
    const withPolicy = Object.keys(policy).length > 0 ? { policy } : {};
    return { folders, removeData: store.pendingPurges(profileId), warnings, ...withPolicy };
  }

  async function removedExtensionData(profileId: string, extensionIds: string[]): Promise<void> {
    store.clearPurges(profileId, extensionIds, now());
    await sweepFolders();
  }

  const updates: ExtensionUpdates = createExtensionUpdates({
    store,
    staging: deps.staging,
    stager: deps.stager,
    webStore: deps.webStore,
    engineChromeVersion: deps.engineChromeVersion,
    install,
    sweepFolders,
    versionDir,
    now: () => (deps.now ? deps.now() : new Date()),
  });

  return {
    library,
    stage,
    commit,
    async cancel(stageId) {
      await deps.staging.remove(stageId);
    },
    async checkUpdates(options) {
      await updates.checkAll(options);
      return library();
    },
    async checkUpdate(id) {
      liveEntry(id);
      await updates.checkOne(id, { staleOnly: false });
      return summary(id);
    },
    async applyUpdate(id, options) {
      liveEntry(id);
      await updates.apply(id, options);
      return summary(id);
    },
    rollback,
    replace,
    setGroups,
    remove,
    icon,
    profileExtensions,
    setProfileState,
    removeData,
    async managedSettings(id) {
      return settings.read(liveEntry(id));
    },
    async setManagedSettings(id, values) {
      const written = await settings.write(liveEntry(id), values);
      return { ...written, liveApply: await liveLoad.applySettings(id) };
    },
    launchExtensions,
    removedExtensionData,
    syncRunningProfiles: (scope) => liveLoad.syncRunningProfiles(scope),
    async start() {
      await deps.staging.sweep();
      await sweepFolders();
      await updates.checkAll({ staleOnly: true });
    },
  };
}
