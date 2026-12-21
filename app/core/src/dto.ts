// The HTTP request and response shapes the UI client sends and reads
// (app/ui/src/api/types.ts). The daemon and the UI each define these; they agree
// at the JSON boundary. The response read models live in their own modules and
// re-export here, so the HTTP layer reads one place.

import type { CdpEndpoint, IpIntel, LaunchDisplay, LiveLoadEntry, ProfileOptions, ProxyType } from "@antidetect/contracts";
import type { GeoOverride, ProfileSummary } from "./profileReadModel.ts";
import type { ProxyInput, ProxyProvider } from "./proxyStore.ts";
import type { ExtensionReach } from "./extensionManifest.ts";
import type { SharedSetWarning } from "./sharedSetWarning.ts";
import type { ExtensionSource } from "./extensionStore.ts";
import type { StartPagesResult } from "./startPages.ts";
import type { ProfileBackupRecord } from "./transfer/transferTypes.ts";

export type { ProfileSummary, ProfileDetail, GeoOverride, ProfileEngine, ProfileTag, SyncRole } from "./profileReadModel.ts";
export type { ProfileQuery, ProfileSort } from "./profileQuery.ts";
export type { ProfileFacets, IdCount } from "./profileFacets.ts";
export type { TagRecord, StatusRecord, CreateTagInput, UpdateTagInput, CreateStatusInput, UpdateStatusInput } from "@antidetect/profiles";
export type { EngineDto, EngineState, RetentionRule } from "./engineStates.ts";
export type {
  SyncState,
  SyncFollowerDto,
  SyncSetupDto,
  StartSyncRequest,
  ArrangeResultDto,
  TextPreviewDto,
  SendTextRequest,
  SendTextResultDto,
} from "./sync/syncRoutes.ts";
export type { DeviceSummary, DeviceDetail } from "./deviceReadModel.ts";
export type { ProxyRecord, ProxyState, ProxyInput, ProxyProvider, StaticProxyInput } from "./proxyStore.ts";
export type { SourceConfig, ProviderProxyInput, ScriptProxyInput, PolicyInput } from "./proxySourceConfig.ts";
export type { LeaseDto, LeaseEventDto } from "./leaseStore.ts";
export type { ProxyScriptDto, SaveScriptInput } from "./scriptStore.ts";
export type { ProxySecretDto } from "./proxySecrets.ts";
export type { ProxyAccountDto } from "./proxyAccounts.ts";
export type { ProviderKeyDto } from "./providerKeys.ts";
export type { ScriptTestDto, ScriptTestRequest } from "./scriptTest.ts";
export type { AppSettings } from "./settingsStore.ts";
export type { BatchDto, BatchItemDto, BatchSummaryDto, StartBatchRequest } from "./batchDto.ts";
export type {
  BackupIntervalHours,
  BackupKind,
  BackupSettings,
  TransferJob,
  TransferKind,
  TransferState,
} from "./transfer/transferTypes.ts";
export type { ClashChoice, ImportPreview, RestoreReport } from "./transfer/restoreTypes.ts";
export type { RestoredProfile } from "./coreApi.ts";
export type { SelfTestRun, SelfTestSiteResult } from "./selfTestStore.ts";
export type { HardwarePreset, DeviceClass } from "./hardwarePresets.ts";
export type { ExtensionReach } from "./extensionManifest.ts";
export type { SharedSetWarning } from "./sharedSetWarning.ts";
export type { ExtensionSource } from "./extensionStore.ts";
export type {
  ProfileOptions,
  AutomationConfig,
  AutomationConnectors,
  TileStatus,
  IpIntel,
  LaunchDisplay,
  CdpConfig,
  CdpEndpoint,
  ProfileWarmupSummary,
} from "@antidetect/contracts";

export interface GroupRecord {
  id: string;
  name: string;
  color: string | null;
  isDefault: boolean;
}

// What the launch did with the profile's start pages (organisation spec 2.9).
// A failed start page never fails the launch.
export type StartPagesOutcome = StartPagesResult;

export interface LaunchAck {
  sessionId: string;
  display: LaunchDisplay;
  // Launch notes, such as an extension left out for its minimum Chrome (profile-extensions R4).
  warnings: string[];
  startPages: StartPagesOutcome;
  // The CDP endpoint of this launch, or null (automation-port D10).
  cdp: CdpEndpoint | null;
  // Set when a team launch downloaded a revision first (team-sharing spec 2.8):
  // the saved passwords that stayed on the machine that saved them, and the
  // cookies queued as a pending import on another install.
  restore?: { revision: number; passwordsLeftBehind: number; cookiesQueued: number };
  // The full version of the engine the session runs (engine-version-updates 2.13).
  engineVersion: string;
  // Set when the profile opened while its proxy lease recovers: the relay refuses every request
  // until a round installs the lease.
  proxy?: LaunchProxyRecovery;
}

export interface LaunchProxyRecovery {
  state: "recovering";
  recoveringSince: string | null;
  nextAttemptAt: string | null;
}

// The reply of POST /api/profiles/:id/engine-snapshot/restore (spec 2.9). The
// profile now pins major. restoredFrom held the snapshot; replacedPath holds the
// user-data-dir it replaced.
export interface EngineRestoreAck {
  version: string;
  major: number;
  restoredFrom: string;
  replacedPath: string;
}

// A row of GET /api/trash (organisation spec 2.7). purgeAt is null when the
// auto-purge is off.
export type TrashedProfile = ProfileSummary & { deletedAt: string; purgeAt: string | null };

export interface TrashEmptied {
  purged: number;
  failed: Array<{ id: string; message: string }>;
}

// The focus reply (hidden-display spec 2.5). A focus never changes the display.
export interface FocusAck {
  id: string;
  display: LaunchDisplay;
}

// The show reply (agent-display spec 2.7). restarted is true when the show
// started a browser: an engine with no live move, or a profile that did not
// run. A caller then takes the new tabs.
export type ShowAck = LaunchAck & { restarted: boolean };

// The hide reply (agent-display spec 2.7).
export type HideAck = FocusAck;
// The answer of POST /api/profiles/:id/raise. raised is false when the desktop refused.
export interface RaiseAck {
  id: string;
  raised: boolean;
}

export interface ProxyCheckResult {
  reachable: boolean;
  exitIp: string | null;
  country: string | null;
  timezone: string | null;
  timezoneMismatch: boolean;
  latencyMs: number | null;
  dnsThroughProxy: boolean;
  webrtcExitOnly: boolean;
  // Why the check failed, such as rejected credentials. It never holds them.
  error: string | null;
  // The exit IP intel (spec D42). Null when the proxy was unreachable.
  intel: IpIntel | null;
}

export interface ProviderEndpoint {
  provider: ProxyProvider;
  type: ProxyType;
  host: string;
  port: number;
  username: string | null;
}

export interface CreateProfileRequest {
  // Required unless ephemeral; an ephemeral profile defaults to ephemeral-<short id>.
  name?: string;
  ephemeral?: boolean;
  // Unset assigns a random real device from the device list.
  deviceProfileId?: string;
  groupId?: string | null;
  color?: string | null;
  notes?: string | null;
  // A status id; unset takes the status at position 0.
  status?: string;
  tagIds?: string[];
  proxy?: ProxyInputDto | null;
  // An unset field takes the default; an unset regionSource follows the proxy.
  options?: Partial<ProfileOptions>;
  timezoneOverride?: string | null;
  geoOverride?: GeoOverride | null;
}

export interface UpdateProfileRequest {
  name?: string;
  groupId?: string | null;
  color?: string | null;
  notes?: string | null;
  status?: string;
  // Replaces the tag set.
  tagIds?: string[];
  proxy?: ProxyInputDto | null;
  options?: ProfileOptions;
  // A Chrome major to pin, or null for Latest (engine-version-updates D12).
  engineMajor?: number | null;
  timezoneOverride?: string | null;
  geoOverride?: GeoOverride | null;
}

// A static, provider or script proxy (spec 2026-11-19-programmable-proxy 2.9).
export type ProxyInputDto = ProxyInput;

export interface DeviceFilterQuery {
  os?: string;
  deviceClass?: string;
  chromeVersion?: string;
  freshness?: "all" | "fresh" | "stale";
  search?: string;
}

// The extension library (profile-extensions spec 2.13). app/ui/src/api/types.ts
// holds the same shapes.
export interface ExtensionSummary {
  id: string;
  name: string;
  source: ExtensionSource;
  version: string;
  previousVersion: string | null;
  availableVersion: string | null;
  reviewPermissions: string[] | null;
  updateState: "current" | "update" | "needs_review";
  manifestVersion: number;
  minimumChromeVersion: string | null;
  permissions: string[];
  hostPermissions: string[];
  contentScriptMatches: string[];
  hasWebAccessibleResources: boolean;
  iconUrl: string | null;
  addedAt: string;
  updatedAt: string;
  lastCheckedAt: string | null;
  // allProfiles: every profile inherits it, with or without a group.
  usage: { allProfiles: boolean; groups: { id: string; name: string }[]; profiles: { id: string; name: string }[] };
  runningProfiles: number;
  // In the answer of a commit and of a group assignment (extensions-marketplace spec 2.7).
  liveLoad?: LiveLoadEntry[];
}

// One running profile that a library change reached (extension-automation D15,
// extension-settings spec 2.8).
export type { LiveLoadEntry };

// The answer of a profile update. liveLoad is set when the group changed.
export type UpdatedProfile = ProfileSummary & { liveLoad?: LiveLoadEntry[] };

export interface ExtensionLibrary {
  extensions: ExtensionSummary[];
  sharedSetWarnings: SharedSetWarning[];
}

export interface StagedExtension {
  stageId: string;
  source: ExtensionSource;
  id: string | null;
  name: string | null;
  version: string | null;
  manifestVersion: number | null;
  minimumChromeVersion: string | null;
  permissions: string[];
  hostPermissions: string[];
  reach: ExtensionReach | null;
  warnings: { code: string; message: string }[];
  risks: { code: string; message: string }[];
  refusal: { code: string; message: string } | null;
  replacesId: string | null;
}

export interface ProfileExtensions {
  profileId: string;
  groupId: string | null;
  // The device config's navigator.userAgentData.mobile (spec 2.12).
  mobile: boolean;
  running: boolean;
  hideExtensions: boolean;
  launchSet: { id: string; name: string; version: string; source: ExtensionSource; origin: "all" | "group" | "profile" }[];
  entries: {
    id: string;
    name: string;
    version: string;
    source: ExtensionSource;
    state: "inherit" | "on" | "off";
    fromGroup: boolean;
    fromAllProfiles: boolean;
    effective: boolean;
    purgePending: boolean;
    dataRemovedAt: string | null;
    minimumChromeVersion: string | null;
  }[];
  sharedSetWarning: SharedSetWarning | null;
  // In the answer of a state write of on or inherit (extensions-marketplace spec 2.7).
  liveLoad?: LiveLoadEntry[];
}

// A backup in the list (profile-backup-transfer spec 2.13): the row without its
// manifest and key id.
export type ProfileBackup = Omit<ProfileBackupRecord, "manifest" | "keyId">;
