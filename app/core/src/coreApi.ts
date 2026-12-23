// The application service of the core daemon (spec section 2.6). It turns each UI
// request into calls on the subsystem stores and the session manager, and returns
// the UI read models. The HTTP layer (httpApi.ts) is a thin adapter over these
// methods, so the same operations are testable without a socket.

import { randomUUID } from "node:crypto";
import type {
  BrowserProfile,
  CreateStatusInput,
  CreateTagInput,
  ProfileGroup,
  ProfileStore,
  StatusRecord,
  TagRecord,
  UpdateProfileInput,
  UpdateStatusInput,
  UpdateTagInput,
} from "@antidetect/profiles";
import { GroupNameTakenError } from "@antidetect/profiles";
import {
  defaultProfileOptions,
  type LaunchDisplay,
  type LaunchOrigin,
  type ProfileOptions,
  type ProfileTeamView,
  type ProfileWarmupSummary,
  type ProxyConfig,
  type TeamAction,
  type WarmupEventPage,
  type WarmupPlan,
  type WarmupPlanDetail,
  type WarmupSiteList,
  type WarmupSiteListSummary,
  type WarmupVerdict,
} from "@antidetect/contracts";
import type { CookieReads } from "./transfer/cookieRead.ts";
import { toolResultJson, type ToolDispatcher } from "@antidetect/mcp";
import { BACKUP_TOOL_NAMES, PROFILE_LIFECYCLE_TOOL_NAMES, PROXY_PROFILE_TOOL_NAMES } from "@antidetect/contracts";
import { listPresets, presetConfig, type HardwarePreset } from "./hardwarePresets.ts";
import { assertValidRegionOptions, effectiveLocaleId } from "./localeConfig.ts";
import { noDeviceForSettingMessage, randomDeviceId } from "./deviceCatalog.ts";
import { presetProbeIdentity } from "./launchDevice.ts";
import { checkAutomationExtensions, checkFormFill, checkSolverMode, type ProfileOptionsStore } from "./profileOptionsStore.ts";
import {
  importProviderEndpoints,
  providerApiKeyName,
  type KeychainStore,
  type ProviderClient,
  type GateRunDeps,
  type ProxyChecker,
} from "@antidetect/proxy";
import type { DeviceDb, DeviceRow } from "./deviceDb.ts";
import { ProxyStore, type StaticProxyInput } from "./proxyStore.ts";
import { checkResultDto } from "./proxyChecker.ts";
import type { LeaseDto, LeaseEventDto } from "./leaseStore.ts";
import type { ProxyLeaseService } from "./proxyLeases.ts";
import type { ProxyScriptDto, ProxyScriptStore, SaveScriptInput } from "./scriptStore.ts";
import type { ProxyCountriesDto, ProxyCountriesQuery, ProxyCountryService } from "./proxyCountries.ts";
import { BUILT_IN_SECRET_NAMES, type ProxySecretDto, type ProxySecretStore } from "./proxySecrets.ts";
import type { AccountPool, AccountPoolDto } from "./accountPool.ts";
import type { AddressHolds } from "./addressHolds.ts";
import type { ProxyAccountDto, ProxyAccountStore } from "./proxyAccounts.ts";
import type { ProviderKeyDto, ProviderKeyStore } from "./providerKeys.ts";
import { storedProxyInput } from "./proxyInputCheck.ts";
import type { ProxyRuleService } from "./proxyRules/ruleService.ts";
import type { RuleLifecycle } from "./proxyRules/ruleLifecycle.ts";
import type { RuleRecords } from "./proxyRules/ruleRecords.ts";
import { proxyRuleActions, type ProxyRuleActions } from "./proxyRules/ruleActions.ts";
import type { TabProxyRequests } from "./proxyRules/tabProxyRequests.ts";
import { runScriptTest, type ScriptTestDto } from "./scriptTest.ts";
import { SettingsStore } from "./settingsStore.ts";
import { SelfTestStore } from "./selfTestStore.ts";
import { cdpEndpointOf, type SessionManager, type LaunchedSession, type LaunchRequest } from "./sessionManager.ts";
import type { CdpRouteSession } from "./cdpRoutes.ts";
import type { ListenPort } from "./cdpToken.ts";
import type { SyncService } from "./sync/syncService.ts";
import type { ProfileBarService } from "./profileBar/profileBarService.ts";
import { deviceDetail, deviceSummary } from "./deviceReadModel.ts";
import { NO_SHORTFALLS, type DeviceFit } from "./deviceFit.ts";
import type { DeviceFitter, HostCompatibility } from "./hostCompatibility.ts";
import {
  profileDetail,
  profileEngine,
  profileSummary,
  type ProfileDetail,
  type ProfileEngine,
  type ProfileSummary,
} from "./profileReadModel.ts";
import { badRequest, conflict, HttpError, notFound, profileInTrash, unprocessable } from "./errors.ts";
import type { HiddenDisplays } from "./hiddenDisplays.ts";
import { engineTooOld } from "./liveMove.ts";
import type { EngineStore, InstalledEngine } from "./engineStore.ts";
import { resolveLaunchEngine } from "./engineResolve.ts";
import { readLastVersion } from "./dataVersion.ts";
import { readSnapshot, restoreSnapshot } from "./engineSnapshot.ts";
import { engineDto, retentionMessage, retentionRules, type EngineDto, type EngineFacts } from "./engineStates.ts";
import { filterAndSort, type ProfileQuery, type ProfileRecord } from "./profileQuery.ts";
import { profileFacets, type ProfileFacets } from "./profileFacets.ts";
import { emptyTrash, moveToTrash, restoreFromTrash } from "./trashLifecycle.ts";
import { normalizeStartPages, openStartPages } from "./startPages.ts";
import type { MachineChecks } from "./machineChecks.ts";
import type { ExtensionLibraryService } from "./extensionLibrary.ts";
import type { MachineCheckReport } from "@antidetect/contracts";
import { removeEphemeralProfile, removeProfileData } from "./profileRemoval.ts";
import type { LaunchRestoreReport } from "./team/teamArchive.ts";
import type { TeamProfileClient } from "./team/teamProfileClient.ts";
import type { TeamProfileRow, TeamProfileStore } from "./team/teamProfileStore.ts";
import { teamProfileView } from "./team/teamProfileView.ts";
import { asTeamEdits, teamRowFor } from "./team/teamProfileAccess.ts";
import type { TransferProgress } from "./team/teamTransferProgress.ts";
import { teamCode, type TeamActivity, type TeamIdentity, type TeamKeys, type TeamSync } from "./team/teamSync.ts";
import type { CookieImportStore } from "./cookieImportStore.ts";
import type { CookieService } from "./cookieService.ts";
import type { ImportUpload } from "./importMultipart.ts";
import type { TransferJobStore } from "./transfer/transferJobStore.ts";
import type { ExportRequest, ExportService } from "./transfer/exportService.ts";
import type { BackupService } from "./transfer/backupService.ts";
import type { BackupScheduler } from "./transfer/backupScheduler.ts";
import type { RestoreService } from "./transfer/restoreService.ts";
import type { ClashChoice, ImportPreview, RestoreReport } from "./transfer/restoreTypes.ts";
import type { TransferJob } from "./transfer/transferTypes.ts";
import type { WarmupService } from "./warmup/warmupService.ts";
import type { WarmupEventsQuery } from "./warmupRoutes.ts";
import type {
  AppSettings,
  CreateProfileRequest,
  DeviceDetail,
  DeviceFilterQuery,
  DeviceSummary,
  EngineRestoreAck,
  FocusAck,
  RaiseAck,
  GroupRecord,
  HideAck,
  LaunchAck,
  ProfileBackup,
  ProviderEndpoint,
  ProxyCheckResult,
  ProxyProvider,
  ProxyRecord,
  SelfTestRun,
  ShowAck,
  StartPagesOutcome,
  TrashedProfile,
  TrashEmptied,
  UpdatedProfile,
  UpdateProfileRequest,
} from "./dto.ts";

function groupRecord(group: ProfileGroup): GroupRecord {
  return { id: group.id, name: group.name, color: group.color ?? null, isDefault: group.isDefault };
}

// The note limit (organisation spec 2.10).
export const NOTES_MAX_LENGTH = 10_000;
const NO_START_PAGES: StartPagesOutcome = { opened: [], skipped: [], failed: [] };
const DAY_MS = 86_400_000;

export interface CoreContext {
  profiles: ProfileStore;
  profileOptions: ProfileOptionsStore;
  deviceDb: DeviceDb;
  proxyStore: ProxyStore;
  settings: SettingsStore;
  selfTest: SelfTestStore;
  sessions: SessionManager;
  proxyChecker: ProxyChecker;
  providerClient: ProviderClient;
  keychain: KeychainStore;
  // Provider and script proxies (spec 2026-11-19-programmable-proxy 2.9).
  proxyLeases: ProxyLeaseService;
  proxyScripts: ProxyScriptStore;
  proxySecrets: ProxySecretStore;
  // Provider accounts and the import keys (proxy screen accounts spec D2, D6).
  proxyAccounts: ProxyAccountStore;
  providerKeys: ProviderKeyStore;
  // The address each lease slot holds, for unique assignment and the pool counts.
  addressHolds: AddressHolds;
  // The pool use of a Webshare account.
  accountPool: AccountPool;
  proxyCountries: ProxyCountryService;
  proxyGateRun: GateRunDeps;
  // The proxy per tab and per domain (tab-and-domain-proxy spec 2.9).
  proxyRules: ProxyRuleService;
  proxyRuleLifecycle: RuleLifecycle;
  proxyRuleRecords: RuleRecords;
  // The clicks of the tab menu (spec 2.10). Absent, their route answers 501.
  tabProxyRequests?: TabProxyRequests;
  // Removes a deleted profile's OS window icon (spec D37). Absent off Linux.
  removeWindowIcon?: (profileId: string) => Promise<void>;
  // What this host backs of each device claim (hardware-leaks spec D9). Absent,
  // as with the fake engine, no device has a shortfall.
  hostCompatibility?: HostCompatibility;
  // The machine checks of the status bar (hardware-leaks spec 2.9).
  machineChecks?: MachineChecks;
  // The dispatcher the MCP server shares, so both queue on one ProfileQueue.
  tools: ToolDispatcher;
  // The installed engines (engine-version-updates spec 2.7).
  engines: EngineStore;
  // The data directory, which holds the engine snapshots (spec 2.9).
  dataRoot: string;
  // The clock of the behind-stable rule (spec D16). Absent, the system clock.
  now?: () => Date;
  // The extension library (profile-extensions spec 2.13). Absent, its routes answer 501.
  extensions?: ExtensionLibraryService;
  // Cookie file import and export (cookie spec 2.5 to 2.9). Absent, the cookie
  // routes answer 501.
  cookieImports?: CookieImportStore;
  cookies?: CookieService;
  // The HTTP listen port, the same cell the session manager reads for the CDP
  // endpoints (automation-port 2.9). Absent, every CDP request gets cdp_bad_host.
  listenPort?: ListenPort;
  // Opens or closes the MCP listener of this process to match the Settings
  // switch. The service sets it at start.
  mcpEndpoint?: { apply(): Promise<void> };
  // The warm-up plans and site lists (profile-warmup spec 2.2). Absent, the
  // warm-up routes answer 501 and every profile summary carries warmup null.
  warmup?: WarmupService;
  // The window synchronizer (window-synchronizer spec 2.12). Absent, the sync routes answer 501.
  sync?: SyncService;
  // Export, backup and restore (profile-backup-transfer spec 2.13). buildCore
  // always sets it. Absent, the transfer routes answer 501.
  transfer?: TransferContext;
  // Team profiles (team-sharing spec 2.3, 2.9). Absent, every profile is local.
  team?: CoreTeam;
  // The hidden form and the display gaps of this host (agent-display spec 2.8).
  // Absent, as with the fake engine, every host has both displays.
  hiddenDisplays?: HiddenDisplays;
  // The profile bar of the one-window mode (one-window spec 2.3). Absent, its routes answer 501.
  profileBar?: ProfileBarService;
}

export interface CoreTeam {
  store: TeamProfileStore;
  identity: TeamIdentity;
  keys: Pick<TeamKeys, "groupName">;
  sync: Pick<TeamSync, "buildRecord" | "pushEdit">;
  progress: Pick<TransferProgress, "of">;
  launchReport(profileId: string): LaunchRestoreReport | null;
  activity: TeamActivity;
  client: Pick<TeamProfileClient, "remove">;
  now(): number;
}

export interface TransferContext {
  jobs: TransferJobStore;
  cookieReads: CookieReads;
  exports: ExportService;
  backups: BackupService;
  restore: RestoreService;
  scheduler: BackupScheduler;
}

export type RestoredProfile = RestoreReport & { profile: ProfileSummary };

const STOPPED_PROFILE_TOOLS: ReadonlySet<string> = new Set([
  ...PROFILE_LIFECYCLE_TOOL_NAMES,
  ...BACKUP_TOOL_NAMES,
  ...PROXY_PROFILE_TOOL_NAMES,
]);

export class CoreApi {
  constructor(private readonly ctx: CoreContext) {}

  // Search, filter and sort the live profiles (organisation spec 2.5, D4).
  async listProfiles(query: ProfileQuery = {}): Promise<ProfileSummary[]> {
    const profiles = await this.ctx.profiles.list();
    const found = filterAndSort(await this.profileRecords(profiles), query, await this.statusPositions());
    return this.withProfileData(found.map((record) => record.summary), profiles);
  }

  async profileSummaryOf(id: string): Promise<ProfileSummary> {
    return this.summaryFor(await this.requireProfile(id), await this.groupNameMap());
  }

  async profileFacets(): Promise<ProfileFacets> {
    const records = await this.profileRecords(await this.ctx.profiles.list());
    const trashed = await this.ctx.profiles.list({ trashed: true });
    return profileFacets(records, trashed.length);
  }

  // A trashed profile still answers, with deletedAt set (organisation spec 2.7).
  async getProfile(id: string): Promise<ProfileDetail> {
    const profile = await this.ctx.profiles.get(id);
    if (!profile) throw notFound(`no profile ${id}`);
    const deviceRow = this.ctx.deviceDb.getRow(profile.deviceProfileId);
    const options = this.ctx.profileOptions.get(id);
    return profileDetail({
      profile,
      deviceRow,
      proxy: this.proxyRecordFor(profile),
      options,
      display: this.ctx.sessions.get(id)?.display ?? null,
      cdp: cdpEndpointOf(this.ctx.sessions.get(id)),
      locale: launchLocale(options, deviceRow, this.ctx.deviceDb),
      freshnessWindowDays: this.ctx.settings.freshnessWindowDays(),
      engine: await this.engineBlock(profile, options),
      tags: profile.tags ?? [],
      deletedAt: profile.deletedAt ?? null,
      warmup: this.warmupSummary(id),
      extensionAutomationEngine: this.ctx.sessions.get(id)?.extensionAutomationEngine ?? null,
    });
  }

  listPresets(): HardwarePreset[] {
    return listPresets();
  }

  async createProfile(req: CreateProfileRequest): Promise<ProfileSummary> {
    const ephemeral = req.ephemeral === true;
    if (!ephemeral && (typeof req.name !== "string" || req.name === "")) {
      throw badRequest("a profile needs a name; only an ephemeral profile gets one by default");
    }
    const name = req.name || `ephemeral-${randomUUID().slice(0, 8)}`;
    // A profile created with no device gets a random complete device of the setting newProfileDevice.
    const deviceProfileId = req.deviceProfileId ?? this.randomCompleteDeviceId();
    if (!this.ctx.deviceDb.getRow(deviceProfileId)) {
      throw badRequest(`device ${deviceProfileId} is not in the device database`);
    }
    assertNotesLength(req.notes);
    // A new profile always stores its options, so it gets the default locale. It
    // starts on Latest (engine-version-updates spec 2.8). With a proxy and no region
    // source, the region comes from the proxy exit (leak-test-fixes D1).
    const regionSource = req.proxy ? "proxy" : "locale";
    const options: ProfileOptions = { ...defaultProfileOptions(), regionSource, ...req.options, engineMajor: null };
    assertValidRegionOptions(options);
    checkSolverMode(options.solverMode);
    checkFormFill(options.formFill);
    checkAutomationExtensions(options.automation.extensions);
    options.startPages = normalizeStartPages(options.startPages);
    const proxyId = req.proxy ? await this.ctx.proxyStore.create(storedProxyInput(req.proxy, this.ctx)) : undefined;
    const profile = await this.ctx.profiles
      .create({
        name,
        ephemeral,
        deviceProfileId,
        groupId: req.groupId ?? undefined,
        proxyId,
        color: req.color ?? undefined,
        notes: req.notes ?? undefined,
        status: req.status,
        tagIds: req.tagIds,
      })
      .catch(async (err: unknown) => {
        // A refused tag set or status must not leave the new proxy row behind.
        if (proxyId) await this.ctx.proxyStore.removeUnshared(proxyId, "");
        throw err;
      });
    const override: UpdateProfileInput = {};
    if (req.timezoneOverride !== undefined) override.timezoneOverride = req.timezoneOverride;
    if (req.geoOverride !== undefined) override.geoOverride = req.geoOverride;
    const final =
      Object.keys(override).length > 0 ? await this.ctx.profiles.update(profile.id, override) : profile;
    this.ctx.profileOptions.set(profile.id, options);
    return this.summaryFor(final, await this.groupNameMap());
  }

  async updateProfile(id: string, patch: UpdateProfileRequest): Promise<UpdatedProfile> {
    const current = await this.requireLiveProfile(id);
    assertNotesLength(patch.notes);
    const team = this.teamRowFor(id, "profile.edit");
    const before = team ? await this.ctx.team!.sync.buildRecord(id) : null;
    const stored = this.ctx.profileOptions.get(id);
    // A client that sends no locale, region source or engine major keeps the stored ones.
    let options = patch.options === undefined ? undefined : { ...stored, ...patch.options };
    if (patch.engineMajor !== undefined) options = { ...(options ?? stored), engineMajor: patch.engineMajor };
    if (options) {
      assertValidRegionOptions(options);
      checkSolverMode(options.solverMode);
      checkFormFill(options.formFill);
      checkAutomationExtensions(options.automation.extensions);
      options.startPages = normalizeStartPages(options.startPages);
    }
    if (options && options.engineMajor !== stored.engineMajor) await this.assertEnginePin(current, options.engineMajor);

    const input: UpdateProfileInput = {};
    if (patch.name !== undefined) input.name = patch.name;
    if (patch.groupId !== undefined) input.groupId = patch.groupId;
    if (patch.color !== undefined) input.color = patch.color;
    if (patch.notes !== undefined) input.notes = patch.notes;
    if (patch.status !== undefined) input.status = patch.status;
    if (patch.tagIds !== undefined) input.tagIds = patch.tagIds;
    if (patch.timezoneOverride !== undefined) input.timezoneOverride = patch.timezoneOverride;
    if (patch.geoOverride !== undefined) input.geoOverride = patch.geoOverride;
    if (patch.proxy !== undefined) {
      const before = this.ctx.proxyLeases.setting(current.proxyId);
      input.proxyId = await this.resolveProxy(id, current.proxyId, patch.proxy);
      const after = this.ctx.proxyLeases.setting(input.proxyId ?? undefined);
      // A lease belongs to one source. Another source or setting drops it.
      if (JSON.stringify(before) !== JSON.stringify(after)) await this.ctx.proxyLeases.forget(id, true);
    }

    const updated = await this.ctx.profiles.update(id, input);
    if (options) {
      const saved = this.ctx.profileOptions.set(id, options);
      if (saved.automation.extensions !== stored.automation.extensions) {
        await this.ctx.sessions.get(id)?.setExtensionAutomation?.(saved.automation.extensions);
      }
    }
    if (before) await this.ctx.team!.sync.pushEdit(id, before, Object.keys(patch));
    const summary = await this.summaryFor(before ? await this.requireProfile(id) : updated, await this.groupNameMap());
    // A running profile loads the extensions of its new group (extensions-marketplace spec 2.7).
    const moved = (updated.groupId ?? null) !== (current.groupId ?? null) && this.ctx.extensions !== undefined;
    return moved ? { ...summary, liveLoad: await this.ctx.extensions!.syncRunningProfiles({ profileId: id }) } : summary;
  }

  async cloneProfile(id: string): Promise<ProfileSummary> {
    await this.requireLiveProfile(id);
    const clone = await this.ctx.profiles.clone(id);
    // A clone is a new identity but keeps the source option groups (spec 2.5).
    this.ctx.profileOptions.set(clone.id, this.ctx.profileOptions.get(id));
    // A clone with a part of the rules would send a ruled site through the profile proxy.
    await this.ctx.proxyRuleRecords.copyDomainRules(id, clone.id).catch(async (error: unknown) => {
      await removeProfileData(this.ctx, clone);
      throw error;
    });
    return this.summaryFor(clone, await this.groupNameMap());
  }

  // A delete moves the profile to the trash. An ephemeral profile and a
  // permanent delete purge at once (organisation spec 2.7, D6, D8). A warm-up
  // session of the profile ends first, and its plan rows end with
  // stopped_by_user (profile-warmup spec 2.12, R6).
  // trashed is true when the profile went to the local trash.
  async deleteProfile(id: string, permanent = false): Promise<{ trashed: boolean }> {
    const found = await this.requireProfile(id);
    const team = this.teamRowFor(id, "profile.delete");
    if (team && this.ctx.sessions.get(id)) throw teamCode(409, "stop_first", `profile ${id} is running; stop it before you delete it`);
    await this.ctx.warmup?.plans.onProfileRemoved(id);
    // A team profile skips the local trash: the server keeps it 30 days (team-sharing 2.2).
    if (!team && !permanent && !found.ephemeral) {
      await moveToTrash(this.ctx, found);
      this.ctx.sync?.sessionChanged(id);
      return { trashed: true };
    }
    await this.ctx.sessions.stop(id);
    this.ctx.sync?.sessionChanged(id);
    const profile = await this.requireProfile(id);
    if (team) await this.ctx.team!.client.remove(id);
    if (!(await this.ctx.sessions.whileIdle(id, () => removeProfileData(this.ctx, profile)))) {
      throw conflict(`profile ${id} is launching or being deleted; try again when it is idle`);
    }
    if (team) {
      this.ctx.team!.activity.record({ action: "profile.deleted", profileId: id, groupId: team.teamGroupId, profileName: profile.name, detail: { revision: team.localRev } });
    }
    return { trashed: false };
  }

  // Newest deletion first. purgeAt is null when the retention is 0 (auto-purge off).
  async listTrash(): Promise<TrashedProfile[]> {
    const trashed = await this.ctx.profiles.list({ trashed: true });
    const records = await this.profileRecords(trashed);
    const summaries = await this.withProfileData(records.map((record) => record.summary), trashed);
    const retentionDays = this.ctx.settings.trashRetentionDays();
    return records
      .map((record, index): TrashedProfile => {
        const deletedAt = record.deletedAt ?? "";
        const purgeAt =
          retentionDays === 0 ? null : new Date(Date.parse(deletedAt) + retentionDays * DAY_MS).toISOString();
        return { ...summaries[index]!, deletedAt, purgeAt };
      })
      .sort((a, b) => b.deletedAt.localeCompare(a.deletedAt));
  }

  async restoreProfile(id: string): Promise<ProfileSummary> {
    const restored = await restoreFromTrash(this.ctx, id);
    return this.summaryFor(restored, await this.groupNameMap());
  }

  emptyTrash(): Promise<TrashEmptied> {
    return emptyTrash(this.ctx);
  }

  // Start pages open after the engine confirms the launch (organisation spec 2.9).
  // byAgent is a launch through the launch_profile tool: it runs with the form
  // fill off (agent-windows spec A1). origin "ui" enters the running record (stop-all-restore D10).
  async launchProfile(
    id: string,
    display: LaunchDisplay = "visible",
    startPages = true,
    byAgent = false,
    origin?: LaunchOrigin,
  ): Promise<LaunchAck> {
    return this.launchSession(
      id,
      { display, ...(byAgent ? { formFill: false as const, agent: true as const } : {}), ...(origin ? { origin } : {}) },
      startPages,
    );
  }

  private async launchSession(id: string, request: LaunchRequest, startPages: boolean): Promise<LaunchAck> {
    await this.requireLiveProfile(id);
    const session = await this.ctx.sessions.launch(id, request);
    const opened = startPages
      ? await openStartPages(session.automation, this.ctx.profileOptions.get(id).startPages)
      : NO_START_PAGES;
    const ack: LaunchAck = { ...launchAck(session), startPages: opened };
    const recovery = this.ctx.proxyLeases.launchRecovery(id);
    if (recovery) ack.proxy = recovery;
    const restore = this.ctx.team?.launchReport(id) ?? null;
    return restore ? { ...ack, restore } : ack;
  }

  // Bring a profile to the desktop (agent-display spec 2.7, 2.8). A session in
  // place moves live. A session on the private screen, or on an engine with no
  // live move, stops and the same profile folder launches visible
  // (hidden-display spec 2.6). A launching or held profile gets the 409 of a launch.
  // A warm-up session ends first with stopped_by_user (profile-warmup D13).
  // A Stop all during the stop wins: the show answers 409 stopped_by_stop_all (stop-all-restore D2).
  // A restart keeps the traits of an agent launch, as a live move does.
  // byAgent is a show through the show_profile tool: the agent may hide the profile again.
  async showProfile(id: string, origin?: LaunchOrigin, byAgent = false): Promise<ShowAck> {
    await this.requireLiveProfile(id);
    await this.ctx.warmup?.plans.endForUser(id);
    const running = this.ctx.sessions.get(id);
    if (running?.display === "visible" && !running.displayUncertain) {
      return { ...launchAck(running), startPages: NO_START_PAGES, restarted: false };
    }
    if (running) this.refuseNoDesktop();
    const stopAllEpoch = running ? this.ctx.sessions.stopAllEpoch?.() : undefined;
    const outcome = running ? await this.ctx.sessions.move?.(id, "visible", origin, byAgent) : undefined;
    // A stop during the move wins.
    if (outcome === "ended") throw notLaunched(id);
    if (running && outcome === "moved") {
      if (byAgent) running.agentShown = true;
      this.ctx.sync?.sessionChanged(id);
      return { ...launchAck(running), startPages: NO_START_PAGES, restarted: false };
    }
    if (running) await this.ctx.sessions.stop(id);
    const agent = byAgent || running?.agentSession === true;
    const request: LaunchRequest = {
      display: "visible",
      front: true,
      ...(origin ? { origin } : {}),
      ...(stopAllEpoch === undefined ? {} : { stopAllEpoch }),
      ...(agent ? { agent: true as const, formFill: false as const } : {}),
    };
    const ack = await this.launchSession(id, request, true);
    // A shown sync follower stays in the sync after its page check (window-synchronizer spec 2.9).
    this.ctx.sync?.sessionChanged(id);
    return { ...ack, restarted: true };
  }

  // Move a running profile off the desktop with no restart (agent-display spec
  // 2.7). A hidden profile stays hidden. The engine must have the live move.
  async hideProfile(id: string, origin?: LaunchOrigin): Promise<HideAck> {
    await this.requireLiveProfile(id);
    const session = this.ctx.sessions.get(id);
    if (!session) throw notLaunched(id);
    if (session.display === "hidden" && !session.displayUncertain) return { id, display: "hidden" };
    this.refuseNoDesktop();
    const outcome = this.ctx.sessions.move ? await this.ctx.sessions.move(id, "hidden", origin) : "no_live_move";
    if (outcome === "ended") throw notLaunched(id);
    if (outcome !== "moved") throw engineTooOld(id, session.engineVersion);
    this.ctx.sync?.sessionChanged(id);
    return { id, display: "hidden" };
  }

  // Why a hidden launch of the profile's engine, or of the Latest engine with
  // no profile, cannot run on this host; null when it can (agent-display spec 2.2).
  async hiddenDisplayGap(profileId?: string): Promise<string | null> {
    const displays = this.ctx.hiddenDisplays;
    if (!displays) return null;
    const engine = profileId === undefined ? this.ctx.engines.latest() : this.launchEngineFor(this.ctx.profileOptions.get(profileId).engineMajor);
    return displays.gapFor(engine ?? null);
  }

  // A move to or from the desktop needs one (agent-display spec 2.8).
  private refuseNoDesktop(): void {
    const gap = this.ctx.hiddenDisplays?.desktopGap() ?? null;
    if (gap !== null) throw unprocessable(`no window of this host can reach a desktop: ${gap}`, { code: "display_unavailable" });
  }

  // Stop a running session and return the profile with its now-idle tile status
  // (spec section 2.5, R21). The session manager closes the engine process and
  // frees the socket; a profile that is not running stops with no error. An
  // ephemeral profile is then deleted with its data (python-client D4). A
  // warm-up session ends first with stopped_by_user (profile-warmup D13).
  // Before a person's stop of the shown member of the one-window group, the tab to its left takes
  // its place (one-window spec 2.6). An agent's stop shows no window (D11).
  async stopProfile(id: string, origin?: LaunchOrigin): Promise<ProfileSummary> {
    const profile = await this.ctx.profiles.get(id);
    if (!profile) throw notFound(`no profile ${id}`);
    if (origin === "ui" && this.ctx.sessions.get(id)) await this.ctx.profileBar?.frontLeftOf(id);
    await this.ctx.warmup?.plans.endForUser(id);
    await this.ctx.sessions.stop(id);
    this.ctx.sync?.sessionChanged(id);
    const summary = await this.summaryFor(profile, await this.groupNameMap());
    if (profile.ephemeral) await removeEphemeralProfile(this.ctx, id);
    return summary;
  }

  // Run one agent tool on a launched profile (python-client spec 2.3). A
  // failure inside the tool goes up as thrown; the tool route maps its code.
  async runTool(id: string, name: string, args: Record<string, unknown>): Promise<unknown> {
    if (!this.ctx.tools.has(name)) throw new HttpError(404, `unknown tool ${name}`, { code: "unknown_tool" });
    if (!(await this.ctx.profiles.get(id))) throw new HttpError(404, `no profile ${id}`, { code: "no_such_profile" });
    // A lifecycle or backup tool takes a stopped profile and answers its own not_launched.
    if (!this.ctx.sessions.get(id) && !STOPPED_PROFILE_TOOLS.has(name)) {
      throw new HttpError(409, `profile ${id} is not running; launch it first`, { code: "not_launched" });
    }
    return toolResultJson(await this.ctx.tools.run(name, { ...args, profile: id }));
  }

  // The CDP state of a running profile with the switch on (automation-port 2.4).
  cdpSession(id: string): CdpRouteSession | undefined {
    return this.ctx.sessions.get(id)?.cdp ?? undefined;
  }

  cdpListenPort(): number | null {
    return this.ctx.listenPort?.get() ?? null;
  }

  // The HTTP listener is bound; the CDP endpoints carry its port.
  listening(port: number): void {
    this.ctx.listenPort?.set(port);
  }

  // Make a running profile the target of an MCP call that names no profile
  // (agent-control spec 2.12). The engine process keeps running, and a hidden
  // profile stays hidden (hidden-display spec D7).
  async focusProfile(id: string): Promise<FocusAck> {
    await this.requireLiveProfile(id);
    const session = this.ctx.sessions.get(id);
    if (!session) throw notLaunched(id);
    this.ctx.sessions.focus(id);
    return { id, display: session.display };
  }

  // A person's click on a running profile brings its window to the front (sidebar-layout spec A1),
  // and in one-window mode shows the group with it (one-window spec A2). focusProfile raises no
  // window, so an agent cannot take the front (D11).
  async raiseProfile(id: string): Promise<RaiseAck> {
    await this.requireLiveProfile(id);
    return { id, raised: await this.profileBar().raise(id) };
  }

  async listGroups(): Promise<GroupRecord[]> {
    const groups = await this.ctx.profiles.listGroups();
    return groups.map(groupRecord);
  }

  async createGroup(name: string): Promise<GroupRecord> {
    return groupRecord(await this.ctx.profiles.createGroup({ name }));
  }

  // The profiles of the group stay and lose the group (ON DELETE SET NULL). The group's
  // extension rows go with it (ON DELETE CASCADE).
  async deleteGroup(id: string): Promise<void> {
    await this.ctx.profiles.removeGroup(id);
  }

  async setGroupDefault(id: string, isDefault: boolean): Promise<GroupRecord> {
    return groupRecord(await this.ctx.profiles.setGroupDefault(id, isDefault));
  }

  // The other refusals of the store go up as OrganisationError, which the error
  // handler of httpApi.ts answers. A taken name also carries the field name (group-rename spec 2.2).
  async renameGroup(id: string, name: string): Promise<GroupRecord> {
    try {
      return groupRecord(await this.ctx.profiles.renameGroup(id, name));
    } catch (error) {
      if (!(error instanceof GroupNameTakenError)) throw error;
      throw conflict(error.message, { code: error.code, fields: { name: error.groupName }, cause: error });
    }
  }

  async listDevices(query: DeviceFilterQuery): Promise<Array<DeviceSummary & DeviceFit>> {
    const window = this.ctx.settings.freshnessWindowDays();
    const now = new Date();
    const rows = this.ctx.deviceDb.listRows({
      os: query.os,
      deviceClass: query.deviceClass,
      chromeVersion: query.chromeVersion,
      search: query.search,
    });
    const fit = await this.deviceFitter();
    // A device launches at the major of its engine (spec D14); the list shows the newest.
    const latestMajor = (await this.ctx.engines.latest())?.major ?? null;
    const summaries = rows.map((row) => ({ ...deviceSummary(row, window, now, latestMajor), ...fit(row.config) }));
    const freshness = query.freshness ?? "all";
    if (freshness === "fresh") return summaries.filter((device) => !device.stale);
    if (freshness === "stale") return summaries.filter((device) => device.stale);
    return summaries;
  }

  async getDevice(id: string): Promise<DeviceDetail & DeviceFit> {
    const row = this.ctx.deviceDb.getRow(id);
    if (!row) throw notFound(`no device ${id}`);
    const fit = await this.deviceFitter();
    return { ...deviceDetail(row, this.ctx.settings.freshnessWindowDays()), ...fit(row.config) };
  }

  async checkProxy(input: StaticProxyInput): Promise<ProxyCheckResult> {
    const config: ProxyConfig = { type: input.type, host: input.host, port: input.port };
    if (input.username) config.username = input.username;
    if (input.password) config.password = input.password;
    return checkResultDto(await this.ctx.proxyChecker.check(config));
  }

  // Check a saved profile's proxy with its stored credentials, through the same
  // relay a launch uses, and record the exit for the profile tile (R23). The
  // timezone mismatch compares against the profile's override, the only
  // timezone a launch does not take from the exit.
  async checkProfileProxy(id: string): Promise<ProxyCheckResult> {
    const profile = await this.requireLiveProfile(id);
    const leased = this.ctx.proxyLeases.setting(profile.proxyId) !== null;
    const config = !profile.proxyId
      ? null
      : leased
        ? await this.ctx.proxyLeases.leaseConfig(id)
        : await this.ctx.proxyStore.toProxyConfig(profile.proxyId);
    if (!profile.proxyId || !config) {
      throw unprocessable(`profile ${id} has no proxy to check${leased ? "; renew its lease first" : ""}`);
    }
    const result = await this.ctx.proxyChecker.check(config, profile.timezoneOverride);
    if (result.reachable) {
      this.ctx.proxyStore.recordCheck(
        profile.proxyId,
        result.exitIp ?? null,
        result.country ?? null,
        result.latencyMs ?? null,
        new Date().toISOString(),
        result.intel ?? null,
      );
    }
    return checkResultDto(result);
  }

  async saveProviderKey(provider: ProxyProvider, apiKey: string): Promise<void> {
    if (apiKey.length === 0) throw badRequest("an API key is required");
    await this.ctx.keychain.set(providerApiKeyName(provider), apiKey);
  }

  async importProviderEndpoints(provider: ProxyProvider, country?: string): Promise<ProviderEndpoint[]> {
    const endpoints = await importProviderEndpoints(
      provider,
      this.ctx.keychain,
      this.ctx.providerClient,
      country,
    );
    return endpoints.map((endpoint) => ({
      provider: endpoint.provider,
      type: endpoint.type,
      host: endpoint.host,
      port: endpoint.port,
      username: endpoint.username ?? null,
    }));
  }

  async getProxyLease(id: string): Promise<LeaseDto> {
    await this.requireProfile(id);
    return this.ctx.proxyLeases.lease(id);
  }

  async renewProxyLease(id: string): Promise<LeaseDto> {
    const profile = await this.requireProfile(id);
    return this.ctx.proxyLeases.renew(id, profile.proxyId, profile.timezoneOverride ?? null);
  }

  async listProxyLeaseEvents(id: string): Promise<LeaseEventDto[]> {
    await this.requireProfile(id);
    return this.ctx.proxyLeases.events(id);
  }

  proxyRuleActions(): ProxyRuleActions {
    return proxyRuleActions(() => this.ctx);
  }

  tabProxyRequests(): TabProxyRequests | undefined {
    return this.ctx.tabProxyRequests;
  }

  listProxyScripts(): ProxyScriptDto[] {
    return this.ctx.proxyScripts.list();
  }

  getProxyScript(id: string): ProxyScriptDto {
    return this.ctx.proxyScripts.get(id);
  }

  createProxyScript(input: SaveScriptInput): Promise<ProxyScriptDto> {
    return this.ctx.proxyScripts.create(input);
  }

  updateProxyScript(id: string, input: SaveScriptInput): Promise<ProxyScriptDto> {
    return this.ctx.proxyScripts.update(id, input);
  }

  deleteProxyScript(id: string): void {
    this.ctx.proxyScripts.remove(id);
  }

  duplicateProxyScript(id: string): ProxyScriptDto {
    return this.ctx.proxyScripts.duplicate(id);
  }

  testProxyScript(id: string, body: unknown): Promise<ScriptTestDto> {
    const script = this.ctx.proxyScripts.get(id);
    return runScriptTest(
      {
        scriptId: id,
        source: script.source,
        secrets: this.ctx.proxySecrets.reader(),
        checker: this.ctx.proxyChecker,
        identity: presetProbeIdentity(),
        gateRun: this.ctx.proxyGateRun,
      },
      body,
    );
  }

  listProxyCountries(query: ProxyCountriesQuery): Promise<ProxyCountriesDto> {
    return this.ctx.proxyCountries.list(query);
  }

  listProxySecrets(): Promise<ProxySecretDto[]> {
    return this.ctx.proxySecrets.list(this.ctx.proxyScripts.declaredSecrets());
  }

  setProxySecret(name: string, value: unknown): Promise<void> {
    return this.ctx.proxySecrets.set(name, value);
  }

  deleteProxySecret(name: string): Promise<void> {
    return this.ctx.proxySecrets.remove(name);
  }

  // One value of a listed secret or of an account name (proxy screen accounts D5).
  // The route runs the Host and role checks.
  async proxySecretValue(name: string): Promise<{ name: string; value: string }> {
    const names = new Set([...BUILT_IN_SECRET_NAMES, ...this.ctx.proxyScripts.declaredSecrets().keys(), ...this.ctx.proxyAccounts.secretNames()]);
    if (!names.has(name)) throw notFound(`secret ${name} is not a proxy secret of this core`);
    const value = await this.ctx.proxySecrets.value(name);
    if (value === null) throw notFound(`secret ${name} is empty`);
    return { name, value };
  }

  listProxyAccounts(): Promise<ProxyAccountDto[]> {
    return this.ctx.proxyAccounts.list();
  }

  createProxyAccount(body: unknown): Promise<ProxyAccountDto> {
    return this.ctx.proxyAccounts.create(body);
  }

  updateProxyAccount(id: string, body: unknown): Promise<ProxyAccountDto> {
    return this.ctx.proxyAccounts.update(id, body);
  }

  proxyAccountPool(id: string): Promise<AccountPoolDto> {
    return this.ctx.accountPool.pool(id, () => this.ctx.addressHolds.holderCounts());
  }

  deleteProxyAccount(id: string): Promise<void> {
    return this.ctx.proxyAccounts.remove(id);
  }

  listProviderKeys(): Promise<ProviderKeyDto[]> {
    return this.ctx.providerKeys.list();
  }

  async providerKeyValue(provider: string): Promise<{ provider: string; value: string }> {
    return { provider, value: await this.ctx.providerKeys.value(provider) };
  }

  deleteProviderKey(provider: string): Promise<void> {
    return this.ctx.providerKeys.remove(provider);
  }

  async runSelfTest(id: string): Promise<SelfTestRun> {
    await this.requireLiveProfile(id);
    return this.ctx.selfTest.run(id);
  }

  getLatestSelfTest(id: string): SelfTestRun | null {
    return this.ctx.selfTest.latest(id);
  }

  // Waits for the host probe of a new engine binary (hardware-leaks spec 2.9).
  machineChecks(): Promise<MachineCheckReport> {
    if (!this.ctx.machineChecks) throw new HttpError(501, "the machine checks are not set up in this core");
    return this.ctx.machineChecks.report();
  }

  extensionLibrary(): ExtensionLibraryService {
    if (!this.ctx.extensions) throw new HttpError(501, "the extension library is not set up in this core");
    return this.ctx.extensions;
  }

  listTags(): Promise<TagRecord[]> {
    return this.ctx.profiles.listTags();
  }

  createTag(input: CreateTagInput): Promise<TagRecord> {
    return this.ctx.profiles.createTag(input);
  }

  // A rename or delete changes the tags of each team profile that holds the
  // tag, so it is an edit of those profiles (team-sharing spec 2.6). A color
  // stays local to the install.
  async updateTag(id: string, patch: UpdateTagInput): Promise<TagRecord> {
    if (patch.name === undefined) return this.ctx.profiles.updateTag(id, patch);
    return asTeamEdits(this.ctx.team, await this.holdersOf((p) => p.tags?.some((tag) => tag.id === id)), "tags", () =>
      this.ctx.profiles.updateTag(id, patch),
    );
  }

  async removeTag(id: string): Promise<void> {
    await asTeamEdits(this.ctx.team, await this.holdersOf((p) => p.tags?.some((tag) => tag.id === id)), "tags", () =>
      this.ctx.profiles.removeTag(id),
    );
  }

  listStatuses(): Promise<StatusRecord[]> {
    return this.ctx.profiles.listStatuses();
  }

  createStatus(input: CreateStatusInput): Promise<StatusRecord> {
    return this.ctx.profiles.createStatus(input);
  }

  async updateStatus(id: string, patch: UpdateStatusInput): Promise<StatusRecord> {
    if (patch.name === undefined) return this.ctx.profiles.updateStatus(id, patch);
    return asTeamEdits(this.ctx.team, await this.holdersOf((p) => p.status === id), "status", () =>
      this.ctx.profiles.updateStatus(id, patch),
    );
  }

  reorderStatuses(ids: string[]): Promise<StatusRecord[]> {
    return this.ctx.profiles.reorderStatuses(ids);
  }

  async removeStatus(id: string, replaceWith?: string): Promise<void> {
    await asTeamEdits(this.ctx.team, await this.holdersOf((p) => p.status === id), "status", () =>
      this.ctx.profiles.removeStatus(id, replaceWith),
    );
  }

  cookieService(): CookieService {
    if (!this.ctx.cookies) throw new HttpError(501, "cookie files are not set up in this core");
    return this.ctx.cookies;
  }

  listWarmupSiteLists(): WarmupSiteListSummary[] {
    return this.warmup().siteLists.list();
  }

  getWarmupSiteList(id: string): WarmupSiteList {
    return this.warmup().siteLists.get(id);
  }

  createWarmupSiteList(body: unknown): WarmupSiteList {
    return this.warmup().siteLists.create(body);
  }

  updateWarmupSiteList(id: string, body: unknown): WarmupSiteList {
    return this.warmup().siteLists.update(id, body);
  }

  // A list of an active plan refuses the delete with in_use (spec 2.14).
  deleteWarmupSiteList(id: string): void {
    const warmup = this.warmup();
    warmup.siteLists.delete(id, (listId) => warmup.plans.list().some((plan) => plan.state === "active" && plan.siteListIds.includes(listId)));
  }

  checkWarmup(body: unknown): Promise<{ profiles: WarmupVerdict[] }> {
    return this.warmup().plans.check(body);
  }

  createWarmupPlan(body: unknown): Promise<WarmupPlan> {
    return this.warmup().plans.create(body);
  }

  listWarmupPlans(): WarmupPlan[] {
    return this.warmup().plans.list();
  }

  getWarmupPlan(id: string): WarmupPlanDetail {
    return this.warmup().plans.get(id);
  }

  pauseWarmupPlan(id: string, profileId?: string): WarmupPlanDetail {
    return this.warmup().plans.pause(id, profileId);
  }

  resumeWarmupPlan(id: string, profileId?: string): WarmupPlanDetail {
    return this.warmup().plans.resume(id, profileId);
  }

  stopWarmupPlan(id: string, profileId?: string): Promise<WarmupPlanDetail> {
    return this.warmup().plans.stop(id, profileId);
  }

  listWarmupEvents(id: string, query: WarmupEventsQuery): WarmupEventPage {
    return this.warmup().plans.events(id, query);
  }

  warmupScreenshot(eventId: string): Buffer {
    return this.warmup().plans.screenshot(eventId);
  }

  syncService(): SyncService {
    if (!this.ctx.sync) throw new HttpError(501, "the window synchronizer is not set up in this core");
    return this.ctx.sync;
  }

  profileBar(): ProfileBarService {
    if (!this.ctx.profileBar) throw new HttpError(501, "the profile bar is not set up in this core", { code: "profile_bar_unavailable" });
    return this.ctx.profileBar;
  }

  async getSettings(): Promise<AppSettings> {
    return {
      ...this.ctx.settings.get(),
      chromiumBaseVersion: (await this.ctx.engines.latest())?.version ?? null,
      hiddenDisplayGap: await this.hiddenDisplayGap(),
    };
  }

  // The update channel is gone (spec D17), so a patch that names it changes nothing.
  // A change of windowMode or profileBarDock applies at once to the running profiles (one-window
  // spec 2.12).
  async updateSettings(patch: Partial<AppSettings>): Promise<AppSettings> {
    const modeBefore = this.ctx.settings.windowMode();
    const dockBefore = this.ctx.settings.profileBarDock();
    this.ctx.settings.update(patch);
    if (patch.mcpEnabled !== undefined) await this.ctx.mcpEndpoint?.apply();
    const mode = this.ctx.settings.windowMode();
    if (mode !== modeBefore) await this.ctx.profileBar?.modeChanged(mode);
    if (this.ctx.settings.profileBarDock() !== dockBefore) await this.ctx.profileBar?.dockChanged();
    return this.getSettings();
  }

  async listEngines(): Promise<EngineDto[]> {
    const facts = await this.engineFacts();
    return facts.engines.map((engine) => engineDto(engine, facts));
  }

  async rescanEngines(): Promise<EngineDto[]> {
    await this.ctx.engines.rescan();
    return this.listEngines();
  }

  // Remove an engine folder only when no retention rule holds (spec D15).
  async removeEngine(version: string): Promise<void> {
    const facts = await this.engineFacts();
    const engine = facts.engines.find((entry) => entry.version === version);
    if (!engine) throw new HttpError(404, `no engine ${version} is installed`, { code: "no_such_engine" });
    const rules = retentionRules(engine, facts);
    if (rules.length > 0) {
      throw conflict(rules.map((rule) => retentionMessage(engine, rule, facts)).join("; "), {
        code: "engine_in_use",
        fields: { version, rule: rules[0], rules },
      });
    }
    await this.ctx.engines.remove(version);
  }

  // Put the engine snapshot back and pin its major (spec 2.9, D13). It stops
  // nothing: a running or launching profile is refused.
  async restoreEngineSnapshot(id: string): Promise<EngineRestoreAck> {
    const profile = await this.requireProfile(id);
    const running = () =>
      conflict(`profile ${id} is running or launching; stop it before the snapshot restore`, { code: "profile_running" });
    if (this.ctx.sessions.get(id)) throw running();
    if (!(await readSnapshot(this.ctx.dataRoot, id))) {
      throw new HttpError(404, `profile ${id} has no engine snapshot`, { code: "no_snapshot" });
    }
    let restored: EngineRestoreAck | undefined;
    const idle = await this.ctx.sessions.whileIdle(id, async () => {
      restored = await restoreSnapshot({ dataRoot: this.ctx.dataRoot, profileId: id, userDataDir: profile.userDataDir });
    });
    if (!idle || !restored) throw running();
    const { version, major, restoredFrom, replacedPath } = restored;
    this.ctx.profileOptions.set(id, { ...this.ctx.profileOptions.get(id), engineMajor: major });
    return { version, major, restoredFrom, replacedPath };
  }

  // A member or viewer may not export a team profile (team-sharing spec 2.5, Q2).
  async exportProfile(id: string, request: ExportRequest): Promise<{ job: TransferJob }> {
    const team = this.teamRowFor(id, "profile.export", { online: false });
    const job = await this.transfer().exports.start(id, request);
    if (team) {
      const profile = await this.requireProfile(id);
      this.ctx.team!.activity.record({ action: "profile.exported", profileId: id, groupId: team.teamGroupId, profileName: profile.name, detail: { kind: "backup" } });
    }
    return { job };
  }

  exportSize(id: string): Promise<{ totalFileSize: number }> {
    return this.transfer().exports.estimate(id);
  }

  transferJob(id: string): TransferJob {
    return this.transfer().jobs.getOrThrow(id);
  }

  exportFile(jobId: string): Promise<{ path: string; size: number }> {
    return this.transfer().exports.finishedFile(jobId);
  }

  // A preview reads the manifest only; a restore also answers the summary of
  // the restored profile, so the UI shows its tile at once.
  async importArchive(upload: ImportUpload): Promise<ImportPreview | RestoredProfile> {
    const { restore } = this.transfer();
    if (upload.preview) return restore.preview(upload.file, upload.key);
    return this.withSummary(await restore.restore(upload.file, upload.key, upload.onClash ?? undefined, "file"));
  }

  // A backup restores as a local copy, so it needs the export right of a team profile.
  async backUpNow(id: string): Promise<{ job: TransferJob }> {
    this.teamRowFor(id, "profile.export", { online: false });
    return { job: await this.transfer().backups.startManual(id) };
  }

  listBackups(profileId: string | undefined): ProfileBackup[] {
    return this.transfer()
      .backups.list(profileId)
      .map(({ manifest, keyId, ...backup }) => backup);
  }

  previewBackup(id: string): Promise<ImportPreview> {
    const { backups, restore } = this.transfer();
    return restore.previewManifest(backups.get(id).manifest);
  }

  async restoreBackup(id: string, onClash: ClashChoice): Promise<RestoredProfile> {
    const { backups, restore } = this.transfer();
    return this.withSummary(await restore.restoreBackup(backups.get(id), onClash));
  }

  deleteBackup(id: string): Promise<void> {
    return this.transfer().backups.delete(id);
  }

  async recoveryKey(): Promise<{ recoveryKey: string }> {
    return { recoveryKey: await this.transfer().backups.recoveryKey() };
  }

  private transfer(): TransferContext {
    if (!this.ctx.transfer) throw new HttpError(501, "export, backup and restore are not set up in this core");
    return this.ctx.transfer;
  }

  private async withSummary(report: RestoreReport): Promise<RestoredProfile> {
    const profile = await this.requireProfile(report.restoredId);
    return { ...report, profile: await this.summaryFor(profile, await this.groupNameMap()) };
  }

  // Create a new proxy row, or update the profile's current one. An absent proxy
  // input (null) detaches the profile and leaves the row. A row that another
  // profile uses, such as a clone's, is never edited: this profile gets a new row
  // (bulk-actions spec 2.7 rules 3 and 4).
  private async resolveProxy(
    profileId: string,
    currentProxyId: string | undefined,
    proxy: UpdateProfileRequest["proxy"],
  ): Promise<string | null> {
    if (proxy === null || proxy === undefined) return null;
    const stored = storedProxyInput(proxy, this.ctx);
    if (!currentProxyId) return this.ctx.proxyStore.create(stored);
    if (this.ctx.proxyStore.usedByOtherProfile(currentProxyId, profileId)) {
      return this.ctx.proxyStore.createFromShared(currentProxyId, stored);
    }
    await this.ctx.proxyStore.update(currentProxyId, stored);
    return currentProxyId;
  }

  private proxyRecordFor(profile: BrowserProfile): ProxyRecord | null {
    const record = profile.proxyId ? this.ctx.proxyStore.record(profile.proxyId) : null;
    return record ? this.ctx.proxyLeases.withLease(record, profile.id) : null;
  }

  private async deviceFitter(): Promise<DeviceFitter> {
    return this.ctx.hostCompatibility ? this.ctx.hostCompatibility.fitter() : () => NO_SHORTFALLS;
  }

  private randomCompleteDeviceId(): string {
    if (this.ctx.deviceDb.listRows().length === 0) {
      throw badRequest("the device list is empty, so no device can be assigned");
    }
    const kind = this.ctx.settings.newProfileDevice();
    const id = randomDeviceId(this.ctx.deviceDb, kind);
    if (id === null && kind !== "random") {
      throw unprocessable(noDeviceForSettingMessage(kind), { code: "no_device_for_setting", fields: { setting: "newProfileDevice" } });
    }
    if (id === null) {
      throw unprocessable(
        "no device in the list has measured GPU and OS data; the Device data machine check names what is missing. Pick a device instead",
      );
    }
    return id;
  }

  private warmup(): WarmupService {
    if (!this.ctx.warmup) throw new HttpError(501, "the warm-up service is not set up in this core");
    return this.ctx.warmup;
  }

  private warmupSummary(profileId: string): ProfileWarmupSummary | null {
    return this.ctx.warmup ? this.ctx.warmup.plans.summaryFor(profileId) : null;
  }

  private async requireProfile(id: string): Promise<BrowserProfile> {
    const profile = await this.ctx.profiles.get(id);
    if (!profile) throw notFound(`no profile ${id}`);
    return profile;
  }

  // The team row of a profile, after the online and role checks of action; null
  // for a local profile (team-sharing spec 2.5, 2.10, D13).
  // The ids of the live profiles that match; a team profile is never in the trash.
  private async holdersOf(match: (profile: BrowserProfile) => boolean | undefined): Promise<string[]> {
    return (await this.ctx.profiles.list()).filter((profile) => match(profile)).map((profile) => profile.id);
  }

  private teamRowFor(id: string, action: TeamAction, need: { online: boolean } = { online: true }): TeamProfileRow | null {
    return teamRowFor(this.ctx.team, id, action, need);
  }

  private teamView(id: string): ProfileTeamView | null {
    const team = this.ctx.team;
    if (!team) return null;
    return teamProfileView({
      row: team.store.get(id),
      state: team.store.cachedState(id),
      identity: team.identity,
      keys: team.keys,
      progress: team.progress.of(id),
      now: team.now(),
    });
  }

  private async requireLiveProfile(id: string): Promise<BrowserProfile> {
    const profile = await this.requireProfile(id);
    if (profile.deletedAt) throw profileInTrash(id);
    return profile;
  }

  private async statusPositions(): Promise<Map<string, number>> {
    const statuses = await this.ctx.profiles.listStatuses();
    return new Map(statuses.map((status) => [status.id, status.position]));
  }

  // One record per profile, with the fields search reads beside the summary.
  // The group names and the device rows are read once per call.
  private async profileRecords(profiles: BrowserProfile[]): Promise<ProfileRecord[]> {
    const groupNames = await this.groupNameMap();
    const deviceRows = new Map<string, DeviceRow | null>();
    const deviceRowOf = (id: string): DeviceRow | null => {
      if (!deviceRows.has(id)) deviceRows.set(id, this.ctx.deviceDb.getRow(id));
      return deviceRows.get(id) ?? null;
    };
    return profiles.map((profile) => {
      const record = profile.proxyId ? this.ctx.proxyStore.record(profile.proxyId) : null;
      return {
        summary: this.listSummary(profile, groupNames, record, deviceRowOf(profile.deviceProfileId)),
        notes: profile.notes ?? null,
        proxyHost: record ? this.ctx.proxyLeases.withLease(record, profile.id).host || null : null,
        createdAt: profile.createdAt,
        deletedAt: profile.deletedAt ?? null,
      };
    });
  }

  private async groupNameMap(): Promise<Map<string, string>> {
    const groups = await this.ctx.profiles.listGroups();
    return new Map(groups.map((group) => [group.id, group.name]));
  }

  private today(): Date {
    return this.ctx.now ? this.ctx.now() : new Date();
  }

  private async engineFacts(): Promise<EngineFacts> {
    const running = new Map<string, number>();
    for (const session of this.ctx.sessions.listActive()) {
      running.set(session.engineVersion, (running.get(session.engineVersion) ?? 0) + 1);
    }
    return {
      engines: await this.ctx.engines.list(),
      latest: (await this.ctx.engines.latest()) ?? null,
      pinnedMajors: this.ctx.profileOptions.pinnedMajors(),
      latestProfiles: this.ctx.profileOptions.latestCount(),
      running,
      today: this.today(),
    };
  }

  private launchEngineFor(pin: number | null): InstalledEngine | null {
    return (pin === null ? this.ctx.engines.latest() : this.ctx.engines.forMajor(pin)) ?? null;
  }

  // The engine block without the two file reads of the profile data.
  private launchEngineBlock(options: ProfileOptions): ProfileEngine {
    return profileEngine({
      pin: options.engineMajor,
      launchEngine: this.launchEngineFor(options.engineMajor),
      dataVersion: null,
      snapshot: null,
      today: this.today(),
    });
  }

  private async profileData(profile: BrowserProfile): Promise<Pick<ProfileEngine, "dataVersion" | "snapshot">> {
    const [dataVersion, snapshot] = await Promise.all([
      readLastVersion(profile.userDataDir),
      readSnapshot(this.ctx.dataRoot, profile.id),
    ]);
    return { dataVersion, snapshot: snapshot ? { version: snapshot.version, takenAt: snapshot.takenAt } : null };
  }

  private async engineBlock(profile: BrowserProfile, options: ProfileOptions): Promise<ProfileEngine> {
    return { ...this.launchEngineBlock(options), ...(await this.profileData(profile)) };
  }

  // A list filters on the summaries first, so only the profiles it returns read
  // their Last Version file and snapshot folder (organisation spec R2 speed).
  private withProfileData(summaries: ProfileSummary[], profiles: BrowserProfile[]): Promise<ProfileSummary[]> {
    const byId = new Map(profiles.map((profile) => [profile.id, profile]));
    return Promise.all(
      summaries.map(async (summary) => {
        const profile = byId.get(summary.id);
        if (!profile) throw new Error(`profile ${summary.id} left the list while its summary was built`);
        return { ...summary, engine: { ...summary.engine, ...(await this.profileData(profile)) } };
      }),
    );
  }

  // A pin needs an installed major no older than the profile data (spec D12, D13).
  private async assertEnginePin(profile: BrowserProfile, major: number | null): Promise<void> {
    if (major === null) return;
    if (!Number.isInteger(major) || major <= 0) {
      throw badRequest(`engineMajor ${JSON.stringify(major)} is not a Chrome major; send a whole number, or null for Latest`);
    }
    await resolveLaunchEngine(this.ctx.engines, major);
    const dataVersion = await readLastVersion(profile.userDataDir);
    if (dataVersion !== null && Number(dataVersion.split(".")[0]) > major) {
      throw conflict(
        `the profile data was last opened by Chrome ${dataVersion}, and Chrome ${major} is older; Chrome data moves forward only, so pin Chrome ${dataVersion.split(".")[0]} or newer, or restore the engine snapshot`,
        { code: "engine_downgrade", fields: { dataVersion, engineMajor: major } },
      );
    }
  }

  private async summaryFor(profile: BrowserProfile, groupNames: Map<string, string>): Promise<ProfileSummary> {
    const [summary] = await this.withProfileData([this.listSummary(profile, groupNames)], [profile]);
    return summary!;
  }

  private listSummary(
    profile: BrowserProfile,
    groupNames: Map<string, string>,
    record = profile.proxyId ? this.ctx.proxyStore.record(profile.proxyId) : null,
    deviceRow = this.ctx.deviceDb.getRow(profile.deviceProfileId),
  ): ProfileSummary {
    const leased = record !== null && record.source !== "static";
    const options = this.ctx.profileOptions.get(profile.id);
    return profileSummary({
      profile,
      deviceRow,
      groupName: profile.groupId ? (groupNames.get(profile.groupId) ?? null) : null,
      tags: profile.tags ?? [],
      tileStatus: this.ctx.sessions.tileStatus(profile.id),
      display: this.ctx.sessions.get(profile.id)?.display ?? null,
      cdp: cdpEndpointOf(this.ctx.sessions.get(profile.id)),
      proxyState: leased ? this.ctx.proxyLeases.state(profile.id) : this.ctx.proxyStore.state(profile.proxyId),
      proxyNextAttemptAt: leased ? this.ctx.proxyLeases.nextAttemptAt(profile.id) : null,
      exitCountry: record?.lastExitCountry ?? null,
      proxyLatencyMs: record?.lastLatencyMs ?? null,
      team: this.teamView(profile.id),
      locale: launchLocale(options, deviceRow, this.ctx.deviceDb),
      engine: this.launchEngineBlock(options),
      warmup: this.warmupSummary(profile.id),
      sync: this.ctx.sync?.roleOf(profile.id),
      busyJob: this.ctx.transfer?.jobs.runningJob(profile.id) ?? null,
    });
  }
}

function assertNotesLength(notes: string | null | undefined): void {
  if (typeof notes === "string" && notes.length > NOTES_MAX_LENGTH) {
    throw unprocessable(`the notes hold ${notes.length} characters; the limit is ${NOTES_MAX_LENGTH}`, {
      code: "notes_too_long",
    });
  }
}

function notLaunched(id: string): HttpError {
  return conflict(`profile ${id} is not running; launch it first`, { code: "not_launched" });
}

function launchAck(session: LaunchedSession): Omit<LaunchAck, "startPages"> {
  return { sessionId: session.sessionId, display: session.display, warnings: session.warnings, cdp: cdpEndpointOf(session), engineVersion: session.engineVersion };
}

// The locale a launch uses: the profile locale, else the locale of the config
// the launch starts from (the hardware preset, or the bound device).
function launchLocale(options: ProfileOptions, deviceRow: DeviceRow | null, deviceDb: DeviceDb): string | null {
  const preset = options.hardwarePresetId ? presetConfig(options.hardwarePresetId, deviceDb) : null;
  return effectiveLocaleId(options, preset ?? deviceRow?.config ?? null);
}
