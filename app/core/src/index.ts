// @antidetect/core is the core service of spec section 2.6. It owns the app and
// device databases, the proxy checks, the engine launcher and the MCP server, and
// exposes the HTTP+JSON API the UI reads. buildCoreService wires the real
// subsystems from a config; createCoreService assembles a service from parts a
// test provides. This file is the package surface.

export {
  resolveConfig,
  settingsDefaults,
  DEFAULT_HTTP_PORT,
  DEFAULT_EXIT_IP_URL,
  DEFAULT_GEO_URL,
} from "./config.ts";
export type { CoreConfig, CoreConfigInput, McpConfig, SettingsDefaults } from "./config.ts";

export { HttpError, badRequest, conflict, displayHttpError, notFound, unprocessable } from "./errors.ts";
export type { HttpErrorOptions } from "./errors.ts";

export { ProfileOptionsStore } from "./profileOptionsStore.ts";
export { hardwarePresets, listPresets, deviceConfigForPreset } from "./hardwarePresets.ts";
export type { HardwarePreset, DeviceClass } from "./hardwarePresets.ts";

export { openDeviceDb } from "./deviceDb.ts";
export type { DeviceDb, DeviceRow, DeviceQuery } from "./deviceDb.ts";

export {
  deviceLabel,
  deviceSummary,
  deviceDetail,
  deviceLabelFromRow,
  formFactorOf,
} from "./deviceReadModel.ts";
export type { DeviceLabel, DeviceSummary, DeviceDetail, FormFactor } from "./deviceReadModel.ts";

export { ProxyStore } from "./proxyStore.ts";
export type { ProxyInput, ProxyRecord, ProxyState, ProxyProvider, StaticProxyInput, StoredProxyInput } from "./proxyStore.ts";
export { createProxyControl } from "./proxyControl.ts";
export { acceptLanguageOf, presetProbeIdentity, probeIdentityReader, type ProbeIdentity } from "./launchDevice.ts";
export type { ProxyControl, ProxyControlDeps } from "./proxyControl.ts";
export { ProxyLeaseService } from "./proxyLeases.ts";
export type { LeaseLaunch, ProxyLeaseServiceDeps } from "./proxyLeases.ts";
export { LeaseStore } from "./leaseStore.ts";
export type { LeaseDto, LeaseEventDto } from "./leaseStore.ts";
export { ProxyScriptStore } from "./scriptStore.ts";
export type { ProxyScriptDto, SaveScriptInput } from "./scriptStore.ts";
export { ProxySecretStore, BUILT_IN_SECRET_NAMES } from "./proxySecrets.ts";
export type { ProxySecretDto } from "./proxySecrets.ts";
export { ProxyAccountStore } from "./proxyAccounts.ts";
export type { ProxyAccountDto } from "./proxyAccounts.ts";
export { ProviderKeyStore } from "./providerKeys.ts";
export type { ProviderKeyDto } from "./providerKeys.ts";
export type { SourceConfig, ProviderProxyInput, ScriptProxyInput, PolicyInput } from "./proxySourceConfig.ts";
export type { ScriptTestDto, ScriptTestRequest } from "./scriptTest.ts";

export { profileSummary, profileDetail, notesPreview, NOTES_PREVIEW_LENGTH } from "./profileReadModel.ts";
export type { ProfileSummary, ProfileDetail, GeoOverride, ProfileTag } from "./profileReadModel.ts";
export { filterAndSort, matchesProfileQuery, parseProfileQuery, PROFILE_SORTS } from "./profileQuery.ts";
export type { ProfileQuery, ProfileRecord, ProfileSort } from "./profileQuery.ts";
export { profileFacets } from "./profileFacets.ts";
export type { ProfileFacets, IdCount } from "./profileFacets.ts";

export { SettingsStore } from "./settingsStore.ts";
export type { AppSettings, StoredSettings } from "./settingsStore.ts";

export { SelfTestStore } from "./selfTestStore.ts";
export type { SelfTestRun, SelfTestSiteResult } from "./selfTestStore.ts";

export { createSessionManager, cdpEndpointOf } from "./sessionManager.ts";
export { CdpBridge, CORE_ID_FLOOR } from "./cdpBridge.ts";
export type { CdpAnswer, CdpClientSocket, CdpInterceptor, CdpReply, CdpRequest } from "./cdpBridge.ts";
export { cdpInputRouter, type CdpInputRouterDeps } from "./cdpInputRouter.ts";
export { guardMethod, isRefusedMethod } from "./cdpMethodGuard.ts";
export { cdpSyncGuard, isSyncRefusedMethod } from "./cdpSyncGuard.ts";
export { checkCdpRequest, type CdpRefusal } from "./cdpGuards.ts";
export { registerCdpRoutes, type CdpRouteDeps, type CdpRouteSession } from "./cdpRoutes.ts";
export { resetCdpSession, type ResetFailure } from "./cdpSessionReset.ts";
export { createCdpAccess, createListenPort, newCdpToken, redactCdpPath, safeEqual } from "./cdpToken.ts";
export type { CdpAccess, ListenPort } from "./cdpToken.ts";
export { withWebdriverOff } from "./launchDevice.ts";

export { fontStoreKeyFor, osKeyFor } from "./osKey.ts";
export { fontStoreDir, fontStoreKeys, readFontManifest } from "./fontStore.ts";
export type { FontManifest, FontManifestFile } from "./fontStore.ts";
export { fontconfigXml, fontRules, launchFontSet, selectFontSet, writeFontSet } from "./fontSet.ts";
export type { FontRules, FontSet, FontSetHost } from "./fontSet.ts";
export { deviceFit, gapLine, gpuClaimGaps, launchGpu, NO_SHORTFALLS } from "./deviceFit.ts";
export type { ClaimGap, DeviceFit, HostProfile } from "./deviceFit.ts";
export { createMachineChecks } from "./machineChecks.ts";
export type { MachineCheckDeps, MachineChecks } from "./machineChecks.ts";
export { HostCapabilityStore } from "./hostCapabilityStore.ts";
export type { EngineBinaryKey, HostCapabilityRecord } from "./hostCapabilityStore.ts";
export { HOST_PROBE_VERSION, hostProbeArgs, runHostProbe } from "./hostProbe.ts";
export type { HostAdapterInfo, HostCapabilities, HostGpu, HostProbeRunner, HostWebgl, HostWebgpu, ProbeMode } from "./hostProbe.ts";
export { createEngineCompatibility, createHostCompatibility } from "./hostCompatibility.ts";
export type {
  DeviceFitter,
  EngineCompatibility,
  EngineCompatibilityDeps,
  HostCompatibility,
  HostCompatibilityDeps,
  HostState,
} from "./hostCompatibility.ts";
export {
  classifyEngines,
  fakeEngineList,
  MANIFEST_FILE,
  openEngineStore,
  readEngineVersion,
  staticEngineStore,
} from "./engineStore.ts";
export type { EngineCondition, EngineStore, EngineStoreOptions, InstalledEngine } from "./engineStore.ts";
export { CHROME_VERSION, EngineManifestError, parseEngineManifest, type EngineManifest } from "./engineManifest.ts";
export { resolveLaunchEngine } from "./engineResolve.ts";
export { applyEngineRelease, releaseFullVersion, releaseMajors } from "./engineRelease.ts";
export { assertForward, compareChromeVersions, LAST_VERSION_FILE, readLastVersion } from "./dataVersion.ts";
export {
  pruneSnapshots,
  readSnapshot,
  restoreSnapshot,
  SNAPSHOT_FOLDER,
  SNAPSHOT_SKIPPED_FOLDERS,
  takeSnapshot,
  type RestoredSnapshot,
  type SnapshotInfo,
} from "./engineSnapshot.ts";
export { ensureSocketFolder, socketFolderPath, prepareSocketPath, SocketFolderError, type SocketHost } from "./socketFolder.ts";
export type {
  SessionManager,
  LaunchedSession,
  LaunchRequest,
  MoveOutcome,
  SessionCdp,
  SessionManagerDeps,
  InjectorFactory,
  LaunchExtensions,
  TorEndpoint,
} from "./sessionManager.ts";

export { createHiddenDisplays, type HiddenDisplayFacts, type HiddenDisplays, type HiddenForm } from "./hiddenDisplays.ts";
export { LIVE_MOVE_ENGINE_VERSION, moveEngine, type EngineMoveOutcome } from "./liveMove.ts";
export { automationController } from "./automationController.ts";
export { allowAgentsGuard, profileLifecycle, sessionResolver, type LifecycleDeps, type ResolverDeps } from "./mcpTarget.ts";
export { backupToolPort, type BackupToolDeps } from "./backupToolPort.ts";
export { profileNameReader, type ProfileName } from "./profileNames.ts";
export { createProxyChecker, withIpIntel } from "./proxyChecker.ts";
export { IpIntelCache, INTEL_CLAIM_LEASE_MS, INTEL_TTL_MS, type IntelFetch } from "./ipIntelCache.ts";
export {
  applyLocaleAndRegion,
  assertValidRegionOptions,
  effectiveLocaleId,
  DERIVED_GEO_ACCURACY_M,
  MANUAL_GEO_ACCURACY_M,
  type ExitRegion,
  type RegionInputs,
} from "./localeConfig.ts";

export { ExtensionStore, extensionFacts } from "./extensionStore.ts";
export type { ExtensionFacts, ExtensionRow, ProfileExtensionRow, ProfileExtensionState } from "./extensionStore.ts";
export { createExtensionLibrary } from "./extensionLibrary.ts";
export type { ExtensionLibraryDeps, ExtensionLibraryService, ExtensionIcon, RunningSession, StageRequest } from "./extensionLibrary.ts";
export { createExtensionUpdates, STALE_CHECK_MS } from "./extensionUpdates.ts";
export type { ExtensionUpdates, ExtensionUpdatesDeps, CheckOutcome } from "./extensionUpdates.ts";
export { launchSet, type LaunchSetRow } from "./launchSet.ts";
export {
  sharedSetWarnings,
  sitesVisibleSet,
  SHARED_SET_MIN_EXTENSIONS,
  SHARED_SET_MIN_PROFILES,
  type SharedSetEntry,
  type SharedSetProfile,
} from "./sharedSetWarning.ts";
export { readMultipartFile, MULTIPART_BODY_LIMIT, type MultipartFile } from "./multipartFile.ts";
export { registerExtensionRoutes } from "./extensionRoutes.ts";

export { CoreApi, NOTES_MAX_LENGTH } from "./coreApi.ts";
export type { CoreContext, RestoredProfile, TransferContext } from "./coreApi.ts";

export { IMPORT_FILE_LIMIT_BYTES } from "./importMultipart.ts";
export type { ImportUpload } from "./importMultipart.ts";
export { TransferJobStore, INTERRUPTED_ERROR, STALE_AFTER_MS } from "./transfer/transferJobStore.ts";
export type {
  BackupIntervalHours,
  BackupKind,
  BackupSettings,
  HoldOperation,
  ProfileBackupRecord,
  TransferJob,
  TransferKind,
  TransferState,
} from "./transfer/transferTypes.ts";
export type { ClashChoice, ImportCredentials, ImportPreview, RestoreReport } from "./transfer/restoreTypes.ts";

export { buildHttpApi } from "./httpApi.ts";
export {
  removeEphemeralProfile,
  removeProfileData,
  removeTeamCopy,
  sweepEphemeralProfiles,
  type ProfileRemovalDeps,
} from "./profileRemoval.ts";

export { createCoreService, prepareCore } from "./service.ts";
export type { CoreService, CoreServiceDeps, CoreServiceOptions, CoreAddresses, HttpAddress } from "./service.ts";

export { buildCoreParts, buildCoreService, buildTeamProfiles } from "./buildCore.ts";

export { createSyncService, stopSyncFirst, SYNC_TICK_MS } from "./sync/syncService.ts";
export type { SyncService, SyncServiceDeps } from "./sync/syncService.ts";
export { SyncSetupStore, DEFAULT_SETUP } from "./sync/syncSetupStore.ts";
export type { SyncSetup } from "./sync/syncSetupStore.ts";
export { registerSyncRoutes } from "./sync/syncRoutes.ts";
export type { SyncControls } from "./sync/syncRoutes.ts";
export { BatchStore, scrubParams } from "./batchStore.ts";
export type { ItemChange, NewBatchItem } from "./batchStore.ts";
export { BatchRunner, createBatchJobs, itemFailure, lowMemoryMessage } from "./batchRunner.ts";
export type { BatchJobs, BatchJobsOptions, BatchRunnerDeps } from "./batchRunner.ts";
export type { BatchDeps, BatchPlan, CookieImportPort, ItemOutcome, OrganisationPort, PlannedItem } from "./batchPlan.ts";
export type { BatchDto, BatchItemDto, BatchSummaryDto, StartBatchRequest } from "./batchDto.ts";
export { planProfileAction } from "./batchActions.ts";
export { RunningRecordStore } from "./runningRecordStore.ts";
export type { RestoreSetRow, RunningRecord } from "./runningRecordStore.ts";
export { createRestoreSetService } from "./restoreSetService.ts";
export type { RestoreSetService } from "./restoreSetService.ts";
export { availableMemoryBytes, memAvailableBytes } from "./memoryGuard.ts";
export type { TeamProfileParts, TeamProfiles } from "./buildCore.ts";
export type { CoreTeam } from "./coreApi.ts";
export type { CoreServiceTeam } from "./service.ts";
export { currentRequestActor, type HttpTeamOptions } from "./httpApi.ts";
export { createTeamArchiver, type TeamArchiver } from "./team/teamArchive.ts";
export { createRunLock, systemClock, type LockClock, type RunLock } from "./team/runLock.ts";
export { createTeamProfileClient, teamErrorOf, type TeamProfileClient, type TeamRequester } from "./team/teamProfileClient.ts";
export { TeamProfileStore, type TeamProfileRow, type TeamSessionRow } from "./team/teamProfileStore.ts";
export { reapOrphans } from "./team/orphanReaper.ts";
export { teamProfileView } from "./team/teamProfileView.ts";
export type { LaunchGate, LaunchInfo } from "./team/teamLaunchGate.ts";
export type { TeamActivity, TeamCipher, TeamEventInput, TeamIdentity, TeamKeys, TeamRecord } from "./team/teamSync.ts";

export type {
  CreateProfileRequest,
  UpdateProfileRequest,
  DeviceFilterQuery,
  GroupRecord,
  LaunchAck,
  StartPagesOutcome,
  TrashedProfile,
  TrashEmptied,
  FocusAck,
  HideAck,
  ShowAck,
  RaiseAck,
  LaunchDisplay,
  ProfileBackup,
  ProxyCheckResult,
  ProviderEndpoint,
  ProfileOptions,
  AutomationConfig,
  AutomationConnectors,
  TileStatus,
  EngineDto,
  EngineState,
  RetentionRule,
  ProfileEngine,
  EngineRestoreAck,
  ExtensionSource,
  ExtensionSummary,
  ExtensionLibrary,
  ExtensionReach,
  StagedExtension,
  ProfileExtensions,
  SharedSetWarning,
  SyncRole,
  SyncState,
  SyncFollowerDto,
  SyncSetupDto,
  StartSyncRequest,
  ArrangeResultDto,
  TextPreviewDto,
  SendTextRequest,
  SendTextResultDto,
} from "./dto.ts";
export { engineDto, engineState, retentionRules } from "./engineStates.ts";
export { isBehindStable } from "./engineStaleness.ts";
export { profileEngine } from "./profileReadModel.ts";
