// The HTTP+JSON data shapes the UI reads from and sends to the core daemon
// (spec section 2.6). The daemon joins the app database and the device database
// into these read models, so a profile row carries its device label, proxy
// state and trust score without a second request. DeviceConfig, ProxyConfig and
// ProxyType come from the shared contracts. A profile status is the id of an
// entry of the user status list (organisation spec D3).

import { DEFAULT_LOCALE_ID } from "@antidetect/contracts";
import type {
  ActivityEventView,
  AgentDisplay,
  CookieExportLeftOut,
  CookieFileFormatOption,
  CookieImportMode,
  BatchAction,
  BatchItemState,
  BatchState,
  DeviceConfig,
  GroupLevel,
  IpIntel as ContractIpIntel,
  ProfileBarDock,
  ProfileTeamView,
  ProfileWarmupSummary,
  ProxyType,
  SetDomainProxyResult,
  SolverMode,
  TabProxyRequest,
  TeamGroup,
  TeamMachine,
  TeamStatus,
  NewProfileDevice,
  WindowMode,
} from "@antidetect/contracts";

export type {
  CookieExportLeftOut,
  CookieExportRequest,
  CookieFileFormat,
  CookieFileFormatOption,
  CookieImportMode,
  CookieImportReport,
  CookieReportEntry,
  CookieState,
  BatchAction,
  BatchItemState,
  BatchState,
  DeviceConfig,
  ExtensionManagedSettings,
  Locale,
  MachineCheck,
  MachineCheckReport,
  MachineShortfall,
  ProxyType,
  ProfileWarmupSummary,
  SolverMode,
  WarmupCookieBanners,
  WarmupEvent,
  WarmupEventKind,
  WarmupEventPage,
  WarmupGateCode,
  WarmupPlan,
  WarmupPlanDetail,
  WarmupPlanRequest,
  WarmupPlanSettings,
  WarmupProfileProgress,
  WarmupSession,
  WarmupSessionState,
  WarmupSite,
  WarmupSiteList,
  WarmupSiteListInput,
  WarmupSiteListSummary,
  WarmupStopReason,
  WarmupTheme,
  WarmupVerdict,
  WarmupWindow,
} from "@antidetect/contracts";
export { WARMUP_PLAN_DEFAULTS, WARMUP_THEMES, validateWarmupPlan } from "@antidetect/contracts";

// The rules of the tab and domain proxies (tab-and-domain-proxy spec 2.9).
export type {
  ClearTabProxyToolResult,
  ProxyRuleDto,
  ProxyRuleProxy,
  ProxyRulesDto,
  ProxyRuleWarning,
  SetDomainProxyResult,
  SetTabProxyToolResult,
  TabInfo,
} from "@antidetect/contracts";

// The team types of the team-sharing spec (2.3, 2.11) come from the shared contract.
export type {
  ActivityAction,
  ActivityEventView,
  AgentTokenRecord,
  ConflictSide,
  ConflictView,
  CreateInviteResponse,
  CreateTokenRequest,
  CreateTokenResponse,
  GroupGrant,
  GroupLevel,
  LockState,
  ProfileTeamView,
  RevisionView,
  SyncState as TeamSyncState,
  TeamMember,
  TeamRole,
  TeamState,
  UpdateMemberRequest,
} from "@antidetect/contracts";

// The core also sends the exit coordinates of the first lookup that gave them
// (spec D42). vpn and tor stay null with the free lookups; proxy covers a
// proxy, a VPN and Tor.
export type IpIntel = ContractIpIntel & { geo?: GeoOverride };

// The id of a GET /api/statuses entry. The five seeded ids equal the old fixed values.
export type ProfileStatus = string;

// A tag as a profile carries it (organisation spec 2.3).
export interface TagRef {
  id: string;
  name: string;
  color: string;
}

// count counts live profiles only.
export interface TagRecord extends TagRef {
  count: number;
}

export interface StatusRecord {
  id: string;
  name: string;
  color: string;
  position: number;
  count: number;
}

export type ProfileSort = "recent" | "name" | "created" | "status" | "trust";

// The query parameters of GET /api/profiles (organisation spec 2.5). Different keys
// combine with AND, the values of one array with OR.
export interface ProfileListQuery {
  search?: string;
  group?: string;
  tag?: string[];
  status?: string[];
  running?: boolean;
  display?: LaunchDisplay;
  formFactor?: FormFactor;
  country?: string[];
  sort?: ProfileSort;
}

// GET /api/profiles/facets: the counts of all live profiles, with no filter.
export interface ProfileFacets {
  all: number;
  running: number;
  hidden: number;
  trash: number;
  groups: { id: string; count: number }[];
  tags: { id: string; count: number }[];
  statuses: { id: string; count: number }[];
  countries: { code: string; count: number }[];
  formFactors: { desktop: number; mobile: number };
}

export type ProxyProvider = "iproyal" | "webshare" | "dataimpulse";

export const proxyProviders: readonly ProxyProvider[] = ["iproyal", "webshare", "dataimpulse"];

export const proxyTypes: readonly ProxyType[] = ["HTTP", "HTTPS", "SOCKS5", "SSH", "WIREGUARD"];

// The proxy check never reaches the local resolver first; the daemon resolves
// and reads the exit through the proxy, then compares the exit geo with the
// profile timezone (spec section 2.5).
// recovering: the lease failed, the relay fails closed and the core keeps trying.
export type ProxyState = "ok" | "warn" | "fail" | "unchecked" | "none" | "recovering";

// The live tile state (spec section 2.4). The core reports idle and running; the
// background-service and proxy layers drive launching and paused.
export type TileStatus = "idle" | "launching" | "running" | "paused";

export type DeviceClass = "desktop" | "mobile";

// Where a session draws (hidden-display spec 2.5). A hidden session runs on a private screen
// that no person sees.
export type LaunchDisplay = "visible" | "hidden";

// The per-profile option groups the editor sets (spec section 2.5, options 1 to
// 4). Defaults: Google off, TOR off, automation off, Playwright on.
export interface AutomationConnectors {
  playwright: boolean;
  google: boolean;
  customHttp: boolean;
}

// Playwright and Puppeteer access (automation-port spec D1). Defaults: enabled false,
// humanInput true. A change applies at the next launch.
export interface CdpConfig {
  enabled: boolean;
  humanInput: boolean;
}

export interface AutomationConfig {
  allowAgents: boolean;
  connectors: AutomationConnectors;
  cdp: CdpConfig;
  // Agents and scripts drive extension surfaces (extension-automation spec 2.2, D1). Default false.
  extensions: boolean;
}

// Whether the running engine has the extension automation methods (extension-automation spec R4).
export type ExtensionAutomationEngine = "ready" | "missing";

// The CDP endpoint of a running launch (automation-port spec 2.9). Both URLs carry the
// secret of that launch. null when no endpoint is open, and always on the fake engine.
export interface CdpEndpoint {
  wsEndpoint: string;
  httpEndpoint: string;
  connected: boolean;
}

// GET /api/health. engine is the engine every launch starts.
export interface CoreHealth {
  status: "ok";
  engine: "real" | "fake";
}

// The editor's Advanced section (spec section 2.5, option 2). Each set field
// overrides one device surface on top of the preset. cpuArchitecture maps to the
// userAgentData architecture (x86-64 or ARM64).
export interface AdvancedOverrides {
  webglUnmaskedVendor?: string;
  webglUnmaskedRenderer?: string;
  cpuArchitecture?: string;
  hardwareConcurrency?: number;
  deviceMemory?: number;
  maxTouchPoints?: number;
  sensorsAvailable?: boolean;
}

export interface ProfileOptions {
  googleServices: boolean;
  hideExtensions: boolean;
  hardwarePresetId: string | null;
  exitCountry: string | null;
  tor: boolean;
  automation: AutomationConfig;
  advancedOverrides: AdvancedOverrides | null;
  // A LOCALES id (spec D41). null keeps the device's own locale.
  locale: string | null;
  // The time zone and location source when no manual override is set.
  regionSource: RegionSource;
  // The pinned Chrome major, or null for Latest (engine-version-updates D12).
  engineMajor: number | null;
  // Up to 10 http or https URLs that open in new tabs at each launch (organisation spec 2.9).
  startPages: string[];
  // Captcha solving: follow the app switch, or on or off (captcha-solvers D8).
  solverMode: SolverMode;
  // Off: no offer to save and no fill of passwords, addresses and cards (agent-windows-without-frames D5).
  formFill: boolean;
}

export type RegionSource = "locale" | "proxy";

// A hardware preset the device group lists (spec section 2.5, option 2). Picking
// one fills the whole device config. GET /api/presets returns these.
export interface HardwarePreset {
  id: string;
  label: string;
  class: DeviceClass;
  platform: string;
  deviceConfig: DeviceConfig;
}

export function defaultProfileOptions(): ProfileOptions {
  return {
    googleServices: false,
    hideExtensions: true,
    hardwarePresetId: null,
    exitCountry: null,
    tor: false,
    automation: {
      allowAgents: false,
      connectors: { playwright: true, google: false, customHttp: false },
      cdp: { enabled: false, humanInput: true },
      extensions: false,
    },
    advancedOverrides: null,
    locale: DEFAULT_LOCALE_ID,
    regionSource: "locale",
    engineMajor: null,
    startPages: [],
    solverMode: "inherit",
    formFill: true,
  };
}

export type FormFactor = "desktop" | "mobile";

export interface DeviceLabel {
  os: string;
  osShort: string;
  // The Chrome major of the next launch (engine-version-updates 2.13).
  chromeVersion: string;
  formFactor: FormFactor;
}

// The engine of a profile (engine-version-updates 2.8, 2.9, 2.13). dataVersion is the
// Chromium version in the profile's `Last Version` file; null before the first launch.
export interface ProfileEngine {
  mode: "latest" | "pinned";
  major: number | null;
  behindStable: boolean;
  dataVersion: string | null;
  snapshot: { version: string; takenAt: string } | null;
}

export type EngineState =
  | "latest"
  | "pinned"
  | "fallback"
  | "replaced"
  | "removable"
  | "broken"
  | "no-device-data";

// One installed engine of GET /api/engines (engine-version-updates 2.13).
export interface EngineDto {
  version: string;
  major: number;
  target: string;
  source: "store" | "env";
  state: EngineState;
  profilesPinned: number;
  profilesOnLatest: number;
  running: number;
  behindStable: boolean;
  installedAt: string;
}

// POST /api/profiles/:id/engine-snapshot/restore.
export interface EngineRestoreResult {
  version: string;
  major: number;
  restoredFrom: string;
  replacedPath: string;
}

export interface ProfileSummary {
  id: string;
  name: string;
  groupId: string | null;
  groupName: string | null;
  color: string | null;
  status: ProfileStatus;
  tileStatus: TileStatus;
  device: DeviceLabel;
  proxyState: ProxyState;
  exitCountry: string | null;
  proxyLatencyMs: number | null;
  // The next recovery try while proxyState is recovering. A core that does not send it leaves it out.
  proxyNextAttemptAt?: string | null;
  trustScore: number | null;
  lastLaunchedAt: string | null;
  // The effective locale id: options.locale, or the device's own locale. null
  // only when the bound device is gone.
  locale: string | null;
  // The display of the running session; null when no session runs.
  display: LaunchDisplay | null;
  engine: ProfileEngine;
  // The team binding (team-sharing spec 2.3): null for a local profile. A core
  // with no team support leaves it out.
  team?: ProfileTeamView | null;
  tags: TagRef[];
  // The first line of the notes, cut to 120 characters; null without notes.
  notesPreview: string | null;
  cdp: CdpEndpoint | null;
  // The warm-up plan of the profile (warm-up spec 2.12); null outside a plan.
  warmup: ProfileWarmupSummary | null;
  // The role of the profile in the running sync; absent outside a sync
  // (window-synchronizer spec 3.1).
  sync?: SyncRole;
  // The transfer job that holds the profile (profile-backup-transfer spec 2.10); null when none.
  busyOperation: TransferKind | null;
  // The percent done of that job; null before its size is known.
  busyProgress: number | null;
}

// A GET /api/trash entry. purgeAt is null when the auto-purge is off.
export interface TrashEntry extends ProfileSummary {
  deletedAt: string;
  purgeAt: string | null;
}

export interface EmptyTrashResult {
  purged: number;
  failed: { id: string; message: string }[];
}

export interface GroupRecord {
  id: string;
  name: string;
  color: string | null;
  isDefault: boolean;
}

export interface DeviceSummary {
  id: string;
  deviceClass: string;
  os: string;
  chromeVersion: string;
  formFactor: FormFactor;
  source: "collector" | "generator" | "import";
  collectedAt: string;
  stale: boolean;
  needsVersionBump: boolean;
  // Set in the device list (hardware-leaks spec D9): each claim this machine
  // does not back. Information only: the device still runs.
  shortfalls?: string[];
  // false when the catalog has no measured GPU or OS profile for the device
  // (hardware-leaks spec D12). Such a device stays out of the random pool.
  complete?: boolean;
}

export interface DeviceDetail extends DeviceSummary {
  config: DeviceConfig;
}

export interface DeviceFilter {
  os: string | null;
  deviceClass: string | null;
  chromeVersion: string | null;
  freshness: "all" | "fresh" | "stale";
  search: string;
}

// Where a profile proxy comes from (programmable proxy spec D1). A static proxy is
// a fixed endpoint. A provider or script source acquires and renews a lease.
export type ProxySource = "static" | "provider" | "script";

// The built-in lease sources (programmable proxy spec D5, D6).
export type LeaseProvider = "iproyal" | "webshare";

export const leaseProviders: readonly LeaseProvider[] = ["iproyal", "webshare"];

export interface LeasePolicy {
  onLaunch: "reuse" | "fresh";
  leadSeconds: number;
  maxAttempts: number;
}

export type LeaseAssignment = "random" | "unique";

// same: a fault checks the same address again while the provider lists it. next: a fault moves.
export type LeaseOnFault = "same" | "next";

// An absent field reads the account or the core setting at launch.
export interface StoredPolicy extends LeasePolicy {
  onFault?: LeaseOnFault;
  recovery?: boolean;
  recoverySeconds?: number;
  recoveryMaxSeconds?: number;
  launchRecovery?: boolean;
}

export interface ProxySourceConfig {
  provider?: LeaseProvider;
  // The slug of a provider account (proxy screen spec D3). Absent means "default".
  account?: string;
  scriptId?: string;
  country?: string;
  lifetimeMinutes?: number;
  params?: Record<string, unknown>;
  policy: StoredPolicy;
  // Absent means null: no gate of the profile's own.
  gate?: GateConfig | null;
}

// The exit gate (proxy exit gate spec 2.2 to 2.5). The core owns the shapes in
// app/proxy/src/gate/types.ts; the UI mirrors them.
export const gateProbes = ["ipv4", "intel", "google", "microsoft"] as const;
export type GateProbeName = (typeof gateProbes)[number];

export const intelRejectFlags = ["vpn", "proxy", "tor", "hosting", "datacenter"] as const;
export type IntelRejectFlag = (typeof intelRejectFlags)[number];

export interface GateConfig {
  probes: GateProbeName[];
  intel?: { reject: IntelRejectFlag[] };
  onUnknown?: Partial<Record<GateProbeName, "pass" | "fail">>;
}

export interface GateReport {
  at: string;
  exitIp: string | null;
  probes: { name: GateProbeName; result: "pass" | "fail" | "unknown"; reason: string }[];
  // null means the lease passed.
  rejected: string | null;
}

// A proxy record never carries a password. The secret lives in the core secrets file
// and the daemon returns only its presence through credentialSet (spec section
// 2.11). The UI shows set or empty, never the value. For a provider or script
// source, type, host and port mirror the stored lease, or "HTTP", "" and 0.
export interface ProxyRecord {
  id: string;
  type: ProxyType;
  host: string;
  port: number;
  username: string | null;
  provider: ProxyProvider | null;
  credentialSet: boolean;
  lastExitIp: string | null;
  lastExitCountry: string | null;
  lastLatencyMs: number | null;
  lastCheckedAt: string | null;
  source: ProxySource;
  sourceConfig: ProxySourceConfig | null;
  lastIntel: IpIntel | null;
}

// A proxy the user enters. The password reaches the daemon once and goes to the
// core secrets file; it is never read back. Leave it undefined to keep the stored one.
// An absent source means static.
export interface ProxyInput {
  source?: "static";
  type: ProxyType;
  host: string;
  port: number;
  username?: string;
  password?: string;
  provider?: ProxyProvider | null;
}

export interface ProviderProxyInput {
  source: "provider";
  provider: LeaseProvider;
  account?: string;
  country: string;
  lifetimeMinutes?: number;
  policy?: Partial<StoredPolicy>;
  gate?: GateConfig | null;
}

export interface ScriptProxyInput {
  source: "script";
  scriptId: string;
  country?: string;
  params?: Record<string, unknown>;
  policy?: Partial<StoredPolicy>;
  gate?: GateConfig | null;
}

// body.proxy of PATCH /api/profiles/:id and POST /api/profiles.
export type ProfileProxyInput = ProxyInput | ProviderProxyInput | ScriptProxyInput;

// One rule of PUT /api/profiles/:id/proxy/domain-rules. An entry with no id is a new rule. An
// absent proxy keeps the stored proxy of the id with its login.
export interface DomainRuleEntry {
  id?: string;
  domains: string[];
  proxy?: ProfileProxyInput;
}

// One result for each entry, in the order of the request.
export interface SetDomainRulesResult {
  results: SetDomainProxyResult[];
}

// A click on "Proxy for this tab" in the tab menu of a browser (tab-and-domain-proxy spec 2.10).
export interface TabProxyRequestEvent extends TabProxyRequest {
  profileId: string;
}

export interface TabProxyRequestPage {
  events: TabProxyRequestEvent[];
  cursor: number;
}

// With no since, the core answers the newest cursor and no old event.
export interface TabProxyRequestQuery {
  since?: number;
  // 0 to 25000.
  waitMs?: number;
}

// The current lease of a profile. It never holds a username or password.
export interface LeaseDto {
  source: "provider" | "script";
  type: ProxyType;
  host: string;
  port: number;
  country: string | null;
  exitIp: string | null;
  acquiredAt: string | null;
  expiresAt: string | null;
  renewals: number;
  lastFault: string | null;
  // The gate report of the installed lease; null when it ran no gate.
  gate: GateReport | null;
  // While recovering, the fields describe the recovery base.
  recovering: boolean;
  recoveringSince: string | null;
  nextAttemptAt: string | null;
  pinned: boolean;
  // null for a script source.
  assignment: LeaseAssignment | null;
}

export interface LeaseEventDto {
  at: string;
  fault: string;
  fromExit: string | null;
  toExit: string | null;
  message: string | null;
  // Why exit_changed moved the lease: reused or unique.
  reason: string | null;
}

export interface ProxyScriptMeta {
  name: string;
  upstreamHosts: string[];
  secrets: string[];
  params: Record<string, unknown>;
  gate: GateConfig | null;
}

export interface ProxyScriptDto {
  id: string;
  name: string;
  source: string;
  meta: ProxyScriptMeta | null;
  plainPac: boolean;
  // A built-in ships with the app, has an id that starts "builtin:" and is read-only.
  builtin: boolean;
  version: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface ProxyScriptInput {
  source: string;
  name?: string;
}

export interface ProxyScriptTestRequest {
  country?: string;
  params?: Record<string, unknown>;
  check?: boolean;
}

export interface ProxyScriptTestResult {
  lease: { type: ProxyType; host: string; port: number; country: string | null; expiresAt: string | null } | null;
  route: string | null;
  logs: string[];
  check: ProxyCheckResult | null;
  // Present when check is true and the script or the request has a gate.
  gate?: GateReport | null;
  error: string | null;
}

// The exit countries a provider or a script can lease (programmable proxy spec A2).
// countries null means the core cannot list them, and note says why.
export interface ProxyCountriesDto {
  countries: string[] | null;
  note: string | null;
}

export type ProxyCountriesQuery = { provider: LeaseProvider; account?: string } | { script: string };

// A named secret: its name and whether a value is stored. Never the value. usedBy names the
// saved scripts whose meta.secrets list it.
export interface ProxySecretDto {
  name: string;
  set: boolean;
  usedBy: string[];
}

// A provider account (proxy screen spec 2.3). The Default account of a provider has no row: its
// id is "default-<provider>", its slug "default", and it reads the fixed names of today.
export interface ProxyAccountDto {
  id: string;
  provider: LeaseProvider;
  slug: string;
  label: string;
  builtin: boolean;
  profileCount: number;
  secrets: { name: string; set: boolean }[];
  // The effective lease settings. unique is Webshare only.
  assignment: LeaseAssignment;
  maxProfilesPerAddress: number;
  onFault: LeaseOnFault;
  // null inherits leaseLaunchRecovery of the core settings.
  launchRecovery: boolean | null;
}

// PATCH /api/proxy-accounts/:id. The Default account refuses label.
export interface ProxyAccountPatch {
  label?: string;
  assignment?: LeaseAssignment;
  maxProfilesPerAddress?: number;
  onFault?: LeaseOnFault;
  launchRecovery?: boolean | null;
}

// GET /api/proxy-accounts/:id/pool, sorted by country. held: listed addresses with a hold.
// free: listed addresses below the holder cap.
export interface ProxyPoolDto {
  accountId: string;
  provider: LeaseProvider;
  maxProfilesPerAddress: number;
  countries: { country: string; addresses: number; held: number; free: number }[];
}

export interface ProxyAccountInput {
  provider: LeaseProvider;
  label: string;
  slug: string;
}

// The key of the static proxy-list import of a provider, set or empty (proxy screen spec 2.7).
export interface ProviderKeyDto {
  provider: ProxyProvider;
  set: boolean;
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
  // Why a check failed, such as rejected credentials; null when it passed.
  error?: string | null;
  intel: IpIntel | null;
}

export interface ProviderEndpoint {
  provider: ProxyProvider;
  type: ProxyType;
  host: string;
  port: number;
  username: string | null;
}

export interface GeoOverride {
  lat: number;
  lon: number;
}

export interface ProfileDetail {
  id: string;
  name: string;
  groupId: string | null;
  color: string | null;
  notes: string | null;
  status: ProfileStatus;
  deviceProfileId: string;
  device: DeviceSummary;
  proxy: ProxyRecord | null;
  options: ProfileOptions;
  timezoneOverride: string | null;
  geoOverride: GeoOverride | null;
  createdAt: string;
  lastLaunchedAt: string | null;
  lastProxyCheckAt: string | null;
  trustScore: number | null;
  // The effective locale id, as in ProfileSummary.
  locale: string | null;
  // As in ProfileSummary.
  display: LaunchDisplay | null;
  engine: ProfileEngine;
  tags: TagRef[];
  // Set while the profile is in the trash.
  deletedAt: string | null;
  cdp: CdpEndpoint | null;
  // null when the profile does not run.
  extensionAutomationEngine: ExtensionAutomationEngine | null;
}

export interface CreateProfileRequest {
  name: string;
  // Left out: the core assigns a random real device.
  deviceProfileId?: string;
  groupId?: string | null;
  color?: string | null;
  notes?: string | null;
  status?: ProfileStatus;
  tagIds?: string[];
  proxy?: ProfileProxyInput | null;
  options?: ProfileOptions;
  timezoneOverride?: string | null;
  geoOverride?: GeoOverride | null;
}

export interface UpdateProfileRequest {
  name?: string;
  groupId?: string | null;
  color?: string | null;
  notes?: string | null;
  status?: ProfileStatus;
  tagIds?: string[];
  proxy?: ProfileProxyInput | null;
  options?: ProfileOptions;
  timezoneOverride?: string | null;
  geoOverride?: GeoOverride | null;
  // A major to pin, or null for Latest. Left out keeps the stored choice.
  engineMajor?: number | null;
}

export interface LaunchAck {
  sessionId: string;
  display: LaunchDisplay;
  // Extensions the launch left out, each named (extensions spec 2.5, R4).
  warnings: string[];
  cdp: CdpEndpoint | null;
  // Set when the profile opened while its proxy lease recovers.
  proxy?: { state: "recovering"; recoveringSince: string | null; nextAttemptAt: string | null };
}

// POST /show (agent-display spec 2.7). restarted is true when an engine without the live move
// restarted the browser, so the page state is gone.
export interface ShowAck extends LaunchAck {
  restarted: boolean;
}

// The extension library (extensions spec 2.4 to 2.13). These shapes copy app/core/src/dto.ts.
export type ExtensionSource = "store" | "crx" | "folder";

export type ExtensionUpdateState = "current" | "update" | "needs_review";

export interface ExtensionUsageRef {
  id: string;
  name: string;
}

export interface ExtensionSummary {
  id: string;
  name: string;
  source: ExtensionSource;
  version: string;
  previousVersion: string | null;
  availableVersion: string | null;
  reviewPermissions: string[] | null;
  updateState: ExtensionUpdateState;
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
  usage: { allProfiles: boolean; groups: ExtensionUsageRef[]; profiles: ExtensionUsageRef[] };
  runningProfiles: number;
  // Present in the answer of a commit with groups and of a group assignment (marketplace spec 2.7).
  liveLoad?: LiveLoadEntry[];
}

// One running profile whose launch set gained or lost an extension (marketplace spec 2.7,
// extension-automation D15), or that got a settings write ("applied", extension-settings spec
// 2.8). message is the reason of a needs_restart or a failed entry.
export type LiveLoadStatus = "loaded" | "unloaded" | "applied" | "needs_restart" | "failed" | "unload_failed";

export interface LiveLoadEntry {
  profileId: string;
  profileName: string;
  extensionId: string;
  status: LiveLoadStatus;
  message: string | null;
}

// A Chrome Web Store listing (marketplace spec 2.4). users, rating and ratingCount are null when
// the store page does not give them.
export interface StoreListing {
  id: string;
  name: string;
  description: string;
  users: number | null;
  rating: number | null;
  ratingCount: number | null;
  installed: boolean;
}

export type StoreCategory = "wallets" | "passwords" | "privacy" | "tools";

export interface PopularStoreListing extends StoreListing {
  category: StoreCategory;
}

// 5 or more profiles share one identical sites-visible set of 2 or more extensions (2.12).
export interface SharedSetWarning {
  extensionIds: string[];
  profileIds: string[];
  count: number;
}

export interface ExtensionLibrary {
  extensions: ExtensionSummary[];
  sharedSetWarnings: SharedSetWarning[];
}

export interface ExtensionReach {
  allSites: boolean;
  contentScriptMatches: string[];
  hostPermissions: string[];
  webAccessibleResources: boolean;
}

export interface ExtensionNotice {
  code: string;
  message: string;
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
  warnings: ExtensionNotice[];
  // Each risk blocks the commit until the person accepts it (proxy_permission).
  risks: ExtensionNotice[];
  refusal: ExtensionNotice | null;
  replacesId: string | null;
}

// groupIds also turns the extension on in those groups. acceptRisks names
// each risk of the stage that the person accepted.
export interface CommitStageOptions {
  groupIds?: string[];
  allProfiles?: boolean;
  acceptRisks?: string[];
}

export type ProfileExtensionState = "inherit" | "on" | "off";

export interface ProfileLaunchSetEntry {
  id: string;
  name: string;
  version: string;
  source: ExtensionSource;
  origin: "all" | "group" | "profile";
}

export interface ProfileExtensionEntry {
  id: string;
  name: string;
  version: string;
  source: ExtensionSource;
  state: ProfileExtensionState;
  fromGroup: boolean;
  fromAllProfiles: boolean;
  effective: boolean;
  purgePending: boolean;
  dataRemovedAt: string | null;
  minimumChromeVersion: string | null;
}

export interface ProfileExtensions {
  profileId: string;
  groupId: string | null;
  // The device config has navigator.userAgentData.mobile true.
  mobile: boolean;
  running: boolean;
  hideExtensions: boolean;
  launchSet: ProfileLaunchSetEntry[];
  entries: ProfileExtensionEntry[];
  sharedSetWarning: SharedSetWarning | null;
  // Present in the answer of a state write (marketplace spec 2.7).
  liveLoad?: LiveLoadEntry[];
}

// A replacement package for a .crx or folder entry (2.9, R11).
export type ExtensionReplaceInput = { file: File } | { path: string };

export interface SelfTestSiteResult {
  site: string;
  verdict: string;
  trustScore: number | null;
  failingSignal: string | null;
}

export interface SelfTestRun {
  profileId: string;
  runAt: string;
  combinedScore: number | null;
  sites: SelfTestSiteResult[];
}

export interface AppSettings {
  engineVersion: string;
  // The version of the Latest engine; null when no usable engine is installed.
  chromiumBaseVersion: string | null;
  freshnessWindowDays: number;
  mcpEnabled: boolean;
  mcpListenAddress: string;
  // Where an agent launch with no display argument draws (agent-display spec 2.2).
  agentDisplay: AgentDisplay;
  // Read only: why this host has no hidden display, or null when it has one.
  hiddenDisplayGap: string | null;
  // The local TOR SOCKS endpoint as host:port, "" for none (spec 2.5, option 3).
  torSocksEndpoint: string;
  // Start the background service at login (spec section 2.4, D21). Defaults off.
  autostart: boolean;
  dataDir: string;
  deviceDbPath: string;
  // Days before the core purges a trashed profile, 0 to 365. 0 turns the purge off.
  trashRetentionDays: number;
  // Warm-up sessions one core runs at once, 1 to 4 (warm-up spec 2.3).
  warmupConcurrency: number;
  // Launches in flight per batch, 1 to 6 (bulk-actions spec 2.5).
  bulkLaunchConcurrency: number;
  // Scheduled backups and the export folder (profile-backup-transfer spec 2.14, 2.15).
  backupsEnabled: boolean;
  backupIntervalHours: BackupIntervalHours;
  backupKeep: number;
  backupFolder: string;
  exportFolder: string;
  // Separate windows or the profile bar (one-window spec D1). Saves on its own.
  windowMode: WindowMode;
  // The random device kind of a profile created with no device picked. Saves on its own.
  newProfileDevice: NewProfileDevice;
  // The side of the window group that the profile bar takes (one-window spec D14).
  profileBarDock: ProfileBarDock;
  // Retry a failed lease of a running profile. The gap starts at leaseRecoverySeconds (5 to 3600)
  // and doubles up to leaseRecoveryMaxSeconds (leaseRecoverySeconds to 3600).
  leaseRecovery: boolean;
  leaseRecoverySeconds: number;
  leaseRecoveryMaxSeconds: number;
  // A launch whose pinned stored lease fails only on faults that say nothing about the address
  // opens fail-closed and recovers. An account or a profile setting overrides it.
  leaseLaunchRecovery: boolean;
}

// Export, backup and restore (profile-backup-transfer spec 2.13). The core owns these shapes in
// app/core/src/transfer/transferTypes.ts and restoreTypes.ts; the UI mirrors them.
export type TransferKind = "export" | "backup" | "restore";

export type TransferState = "running" | "done" | "failed" | "skipped";

export interface TransferJob {
  id: string;
  kind: TransferKind;
  profileId: string;
  state: TransferState;
  bytesDone: number;
  bytesTotal: number;
  path: string | null;
  // The written file in bytes, once an export or a backup is done.
  size: number | null;
  error: string | null;
  startedAt: string;
  finishedAt: string | null;
}

export type BackupIntervalHours = 6 | 12 | 24 | 168;

export type BackupKind = "scheduled" | "manual" | "before-restore";

export interface ProfileBackup {
  id: string;
  profileId: string;
  // The name at backup time: a backup of a deleted profile keeps it.
  profileName: string;
  path: string;
  size: number;
  kind: BackupKind;
  // True for a copy of a running profile (live-backup spec D7).
  live: boolean;
  createdAt: string;
}

export type ClashChoice = "replace" | "copy";

export interface ImportCredentials {
  passphrase?: string;
  recoveryKey?: string;
}

// present: this machine holds the id. carried: the archive's copy applies (spec 2.7).
export type CarryState = "present" | "carried";

export interface ImportPreview {
  profileId: string;
  profileName: string;
  keyKind: "passphrase" | "backup";
  device: {
    id: string;
    label: string;
    os: string;
    chromeVersion: string;
    targetChromeVersion: string | null;
    state: CarryState;
  };
  preset: { id: string; label: string; state: CarryState } | null;
  sourceOs: string;
  targetOs: string;
  createdAt: string;
  totalFileSize: number;
  cookieCount: number;
  savedPasswordCount: number;
  otherInstall: boolean;
  proxy: { source: ProxySource; summary: string } | null;
  secretNames: string[];
  clash: { state: "free" | "taken"; existingName: string | null; running: boolean };
  shortfalls: string[];
  engine: { archive: string; target: string; tooOld: boolean };
}

export interface RestoreReport extends ImportPreview {
  restoredId: string;
  restoredName: string;
  onClash: ClashChoice | null;
  safetyBackupId: string | null;
  cookiesQueued: number;
  secretsWritten: string[];
  secretsKept: string[];
  passwordsLeftBehind: number;
  profile: ProfileSummary;
}

// The batch jobs (bulk-actions spec 2.2). proxy is `type host:port`, never a
// username or a password. row is the CSV line number, else null.
export interface BatchItemDto {
  seq: number;
  profileId: string | null;
  row: number | null;
  label: string;
  state: BatchItemState;
  code: string | null;
  message: string | null;
  resultProfileId: string | null;
  proxy: string | null;
}

export interface BatchDto {
  id: string;
  action: BatchAction;
  state: BatchState;
  createdAt: string;
  finishedAt: string | null;
  // The core leaves every secret out.
  params: Record<string, unknown>;
  total: number;
  counts: Record<BatchItemState, number>;
  // GET /api/batches leaves the items out, so the list gives an empty array.
  items: BatchItemDto[];
}

export interface StartBatchRequest {
  action: BatchAction;
  profileIds?: string[];
  params?: Record<string, unknown>;
}

// One row of POST /api/profiles/csv/preview (bulk-actions spec 2.9).
export interface CsvPreviewRow {
  row: number;
  name: string;
  group: { name: string; isNew: boolean } | null;
  locale: string | null;
  // Null when the device cell holds an error.
  device: CsvPreviewDevice | null;
  proxy: string | null;
  errors: Array<{ column: string; code: string; message: string }>;
  warnings: Array<{ column?: string; code: string; message: string }>;
}

// A device id with its label, or a filter with its match count, and the
// shortfalls of the device on this host.
export interface CsvPreviewDevice {
  id: string | null;
  label: string | null;
  filter: string | null;
  matches: number | null;
  shortfalls: string[];
}

export interface CsvPreview {
  rows: CsvPreviewRow[];
}

// The window synchronizer (window-synchronizer spec 2.12). GET /api/sync answers
// a SyncState; every control answers the new SyncState.
export type SyncRole = "leader" | "follower";
export type SyncRunState = "idle" | "starting" | "running" | "paused";
export type FollowerStatus = "in_sync" | "lagging" | "diverged" | "error";
export type ArrangeLayout = "grid" | "leader-left";

export interface SyncJitter {
  minMs: number;
  maxMs: number;
}

export interface SyncSetup {
  leaderId: string | null;
  followerIds: string[];
  jitter: SyncJitter;
  launchDisplay: LaunchDisplay;
}

export interface SyncFollower {
  profileId: string;
  name: string;
  status: FollowerStatus;
  // The divergence or error code of spec 2.8, such as "challenge".
  reason: string | null;
  detail: string | null;
  queued: number;
  // How far the oldest queued action is past its planned start, in ms.
  lagMs: number;
  // at: milliseconds since the Unix epoch.
  lastAction: { kind: string; at: number } | null;
  display: LaunchDisplay;
}

export interface SyncState {
  state: SyncRunState;
  leader: { profileId: string; name: string } | null;
  followers: SyncFollower[];
  // The running setup, or the last one when no sync runs.
  setup: SyncSetup;
  ended: { reason: "leader_stopped" | "stopped"; at: string } | null;
  passwordNoticeAt: string | null;
}

export interface StartSyncRequest {
  leaderId: string;
  followerIds: string[];
  jitter: SyncJitter;
  launchDisplay: LaunchDisplay;
}

export interface ArrangeResult {
  positioned: number;
  sized: number;
  notice: "placement_unsupported" | null;
}

export interface TextVariant {
  profileId: string;
  name: string;
  text: string;
}

export interface TextSendResult {
  profileId: string;
  ok: boolean;
  code?: string;
}

export interface FocusAck {
  id: string;
  display: LaunchDisplay;
}

// POST /hide (agent-display spec 2.7).
export interface HideAck {
  id: string;
  display: LaunchDisplay;
}

// raised is false when the desktop refused to bring the window to the front.
export interface RaiseAck {
  id: string;
  raised: boolean;
}

// GET /api/team. grants is the level per group of a member or viewer (spec 2.5);
// a core that leaves it out lets the UI assume the team role in each group it shows.
export type TeamStatusView = TeamStatus & { grants?: Record<string, GroupLevel> };

// A team group as the core shows it: the core decrypts the name with the group key.
export type TeamGroupView = Omit<TeamGroup, "nameCt"> & { name: string | null };

// A machine row. fingerprint is the 6-group key fingerprint, when the core sends it.
export type TeamMachineView = TeamMachine & { fingerprint?: string };

// The form of the sign-in, join and setup dialog (spec 2.3, 2.4).
export interface TeamSignInRequest {
  email: string;
  password: string;
  machineName: string;
}

export interface TeamJoinRequest extends TeamSignInRequest {
  serverUrl: string;
  inviteCode: string;
}

export interface TeamSetupRequest extends TeamSignInRequest {
  serverUrl: string;
  setupToken: string;
}

// POST /api/team/setup: the owner's core shows the recovery code once (spec 2.6 flow 1).
export interface TeamSetupResult {
  recoveryCode: string;
  status: TeamStatusView;
}

// POST /api/team/recover: the count of group keys recovered on this machine (spec 2.6 flow 5).
export interface TeamRecoverResult {
  groups: number;
  status: TeamStatusView;
}

// The filters of GET /api/activity and /api/activity.csv (spec 2.11).
export interface ActivityQuery {
  profile?: string;
  user?: string;
  machine?: string;
  action?: string;
  from?: string;
  to?: string;
  cursor?: string;
}

export interface ActivityPage {
  events: ActivityEventView[];
  cursor: string | null;
}

// The query of POST /api/profiles/:id/cookies/import (cookie-import-export spec 2.8).
export interface CookieImportOptions {
  format: CookieFileFormatOption;
  mode: CookieImportMode;
  dryRun: boolean;
}

// An export answer: the file, the filename of Content-Disposition, and the counts of the
// X-Cookie-Export-Count and X-Cookie-Export-Left-Out headers (spec 2.9).
export interface CookieExportFile {
  blob: Blob;
  filename: string;
  count: number;
  leftOut: CookieExportLeftOut;
}
