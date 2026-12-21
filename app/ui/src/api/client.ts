// The typed client the UI uses to reach the core daemon over HTTP+JSON (spec
// section 2.6). CoreClient is the interface every screen depends on, so a test
// passes a mock and the daemon stays out of the test. HttpCoreClient is the one
// real implementation. It holds only a base URL, no session state, so two app
// windows share no client memory (instance-agnostic rule).

import type {
  ActivityPage,
  ActivityQuery,
  CommitStageOptions,
  AgentTokenRecord,
  AppSettings,
  CookieExportFile,
  CookieExportLeftOut,
  CookieExportRequest,
  CookieImportOptions,
  CookieImportReport,
  CookieState,
  CoreHealth,
  CreateInviteResponse,
  CreateTokenRequest,
  CreateTokenResponse,
  GroupGrant,
  RevisionView,
  TeamGroupView,
  TeamJoinRequest,
  TeamMachineView,
  TeamMember,
  TeamRole,
  TeamSetupRequest,
  TeamRecoverResult,
  TeamSetupResult,
  TeamSignInRequest,
  TeamStatusView,
  UpdateMemberRequest,
  ArrangeLayout,
  ArrangeResult,
  BatchDto,
  ClashChoice,
  ClearTabProxyToolResult,
  CreateProfileRequest,
  CsvPreview,
  DeviceDetail,
  DeviceFilter,
  DeviceSummary,
  DomainRuleEntry,
  EngineDto,
  EngineRestoreResult,
  ExtensionLibrary,
  ExtensionManagedSettings,
  ExtensionReplaceInput,
  ExtensionSummary,
  EmptyTrashResult,
  FocusAck,
  RaiseAck,
  GroupRecord,
  HideAck,
  HardwarePreset,
  ImportCredentials,
  ImportPreview,
  LaunchAck,
  ShowAck,
  LaunchDisplay,
  MachineCheckReport,
  LeaseDto,
  LeaseEventDto,
  ProfileBackup,
  ProfileDetail,
  ProfileExtensionState,
  ProfileExtensions,
  ProfileFacets,
  ProfileListQuery,
  PopularStoreListing,
  ProfileProxyInput,
  ProfileSummary,
  ProviderEndpoint,
  ProviderKeyDto,
  ProxyAccountDto,
  ProxyAccountInput,
  ProxyAccountPatch,
  ProxyPoolDto,
  ProxyCheckResult,
  ProxyInput,
  ProxyProvider,
  ProxyRuleDto,
  ProxyRulesDto,
  ProxyScriptDto,
  ProxyScriptInput,
  ProxyScriptTestRequest,
  ProxyScriptTestResult,
  ProxyCountriesDto,
  ProxyCountriesQuery,
  ProxySecretDto,
  RestoreReport,
  SelfTestRun,
  SetDomainRulesResult,
  SetTabProxyToolResult,
  StagedExtension,
  StatusRecord,
  StoreListing,
  TagRecord,
  TrashEntry,
  StartSyncRequest,
  SyncState,
  TabInfo,
  TabProxyRequestPage,
  TabProxyRequestQuery,
  TextSendResult,
  TextVariant,
  StartBatchRequest,
  TransferJob,
  UpdateProfileRequest,
  WarmupEventPage,
  WarmupPlan,
  WarmupPlanDetail,
  WarmupPlanRequest,
  WarmupSiteList,
  WarmupSiteListInput,
  WarmupSiteListSummary,
  WarmupVerdict,
} from "./types.ts";
import type {
  MoveProfileBarTabRequest,
  ProfileBarNotice,
  ProfileBarState,
  ProfileBarStep,
  ProviderId,
  RestoreLaunchAck,
  RestoreSet,
  SolverEventsResponse,
  SolverSettings,
  SolversResponse,
  SolverTestResponse,
  StopAllAck,
} from "@antidetect/contracts";

// The import preview sends only the head of the file (profile-backup-transfer spec 2.13): the
// 4 MiB manifest cap keeps the manifest inside it.
export const PREVIEW_SLICE_BYTES = 8 * 1024 * 1024;

export interface CoreClient {
  // The core runs the search, the filters and the sort (organisation spec D4).
  listProfiles(query?: ProfileListQuery): Promise<ProfileSummary[]>;
  profileFacets(): Promise<ProfileFacets>;
  getProfile(id: string): Promise<ProfileDetail>;
  createProfile(input: CreateProfileRequest): Promise<ProfileSummary>;
  updateProfile(id: string, patch: UpdateProfileRequest): Promise<ProfileSummary>;
  cloneProfile(id: string): Promise<ProfileSummary>;
  // Moves the profile to the trash; permanent removes its data at once (organisation spec D6, D8).
  deleteProfile(id: string, options?: { permanent?: boolean }): Promise<void>;
  restoreProfile(id: string): Promise<ProfileSummary>;
  listTrash(): Promise<TrashEntry[]>;
  emptyTrash(): Promise<EmptyTrashResult>;

  listTags(): Promise<TagRecord[]>;
  createTag(input: { name: string; color?: string }): Promise<TagRecord>;
  updateTag(id: string, patch: { name?: string; color?: string }): Promise<TagRecord>;
  deleteTag(id: string): Promise<void>;

  listStatuses(): Promise<StatusRecord[]>;
  createStatus(input: { name: string; color: string }): Promise<StatusRecord>;
  updateStatus(id: string, patch: { name?: string; color?: string }): Promise<StatusRecord>;
  reorderStatuses(ids: string[]): Promise<StatusRecord[]>;
  // replaceWith moves every profile of the status first; it is required for a status in use.
  deleteStatus(id: string, replaceWith?: string): Promise<void>;
  // No display launches visible (hidden-display spec 2.5).
  launchProfile(id: string, display?: LaunchDisplay): Promise<LaunchAck>;
  stopProfile(id: string): Promise<ProfileSummary>;
  // Moves a running profile to the desktop. An engine without the live move restarts it
  // (agent-display spec 2.7).
  showProfile(id: string): Promise<ShowAck>;
  // Moves a running profile off the desktop (agent-display spec 2.7).
  hideProfile(id: string): Promise<HideAck>;
  // Makes a running profile the target of later agent calls. It raises no window.
  focusProfile(id: string): Promise<FocusAck>;
  // Brings the window of a visible running profile to the front.
  raiseProfile(id: string): Promise<RaiseAck>;

  // Export, backup and restore (profile-backup-transfer spec 2.13).
  exportProfile(id: string, body: { passphrase: string; includeSecrets: boolean }): Promise<TransferJob>;
  // The kept files of the profile before compression, in bytes (spec 2.5).
  getExportSize(id: string): Promise<number>;
  getTransferJob(id: string): Promise<TransferJob>;
  previewImport(file: Blob, credentials: ImportCredentials): Promise<ImportPreview>;
  importProfile(file: File, credentials: ImportCredentials, onClash?: ClashChoice): Promise<RestoreReport>;
  backUpProfile(id: string): Promise<TransferJob>;
  // Newest first. Without a profile id, the backups of every profile, deleted ones too.
  listBackups(profileId?: string): Promise<ProfileBackup[]>;
  getBackupPreview(id: string): Promise<ImportPreview>;
  restoreBackup(id: string, onClash: ClashChoice): Promise<RestoreReport>;
  deleteBackup(id: string): Promise<void>;
  // Makes the backup key when none exists.
  getRecoveryKey(): Promise<string>;

  // Cookie files of one profile (cookie-import-export spec 2.8, 2.9). No call answers a value.
  importCookies(id: string, file: Blob, options: CookieImportOptions): Promise<CookieImportReport>;
  exportCookies(id: string, request: CookieExportRequest): Promise<CookieExportFile>;
  getCookieState(id: string): Promise<CookieState>;
  cancelPendingCookieImport(id: string): Promise<void>;
  clearCookies(id: string): Promise<void>;

  listGroups(): Promise<GroupRecord[]>;
  createGroup(name: string): Promise<GroupRecord>;
  setGroupDefault(id: string, isDefault: boolean): Promise<GroupRecord>;
  // A taken name throws CoreApiError with code group_name_taken (group-rename spec 2.2).
  renameGroup(id: string, name: string): Promise<GroupRecord>;
  // The profiles of the group stay, with no group.
  deleteGroup(id: string): Promise<void>;

  listDevices(filter?: DeviceFilter): Promise<DeviceSummary[]>;
  getDevice(id: string): Promise<DeviceDetail>;

  listPresets(): Promise<HardwarePreset[]>;

  checkProxy(input: ProxyInput): Promise<ProxyCheckResult>;
  // Checks the stored proxy of a profile with the stored password.
  checkProfileProxy(profileId: string): Promise<ProxyCheckResult>;
  saveProviderKey(provider: ProxyProvider, apiKey: string): Promise<void>;
  importProviderEndpoints(provider: ProxyProvider, country?: string): Promise<ProviderEndpoint[]>;
  listProviderKeys(): Promise<ProviderKeyDto[]>;
  // The value routes answer only on this computer: another Host gets 403 forbidden_host.
  getProviderKeyValue(provider: ProxyProvider): Promise<string>;
  deleteProviderKey(provider: ProxyProvider): Promise<void>;

  // The lease of a provider or script source (programmable proxy spec 2.9).
  // null when the core stores no lease for the profile (404).
  getProxyLease(profileId: string): Promise<LeaseDto | null>;
  renewProxyLease(profileId: string): Promise<LeaseDto>;
  listProxyEvents(profileId: string): Promise<LeaseEventDto[]>;

  listProxyScripts(): Promise<ProxyScriptDto[]>;
  getProxyScript(id: string): Promise<ProxyScriptDto>;
  createProxyScript(input: ProxyScriptInput): Promise<ProxyScriptDto>;
  updateProxyScript(id: string, input: ProxyScriptInput): Promise<ProxyScriptDto>;
  deleteProxyScript(id: string): Promise<void>;
  // Copies any script, a built-in too, into a new user script named "<name> (copy)".
  duplicateProxyScript(id: string): Promise<ProxyScriptDto>;
  testProxyScript(id: string, request: ProxyScriptTestRequest): Promise<ProxyScriptTestResult>;

  listProxyCountries(query: ProxyCountriesQuery): Promise<ProxyCountriesDto>;

  // Write-only named secrets: the list gives names with set or empty, never a value.
  listProxySecrets(): Promise<ProxySecretDto[]>;
  setProxySecret(name: string, value: string): Promise<void>;
  deleteProxySecret(name: string): Promise<void>;
  getProxySecretValue(name: string): Promise<string>;

  // Provider accounts (proxy screen spec 2.3). A removal of an account in use throws CoreApiError
  // with code account_in_use and fields.profiles.
  listProxyAccounts(): Promise<ProxyAccountDto[]>;
  createProxyAccount(input: ProxyAccountInput): Promise<ProxyAccountDto>;
  renameProxyAccount(id: string, label: string): Promise<ProxyAccountDto>;
  // The lease settings, also of a Default account. unique on IPRoyal throws 422.
  updateProxyAccount(id: string, patch: ProxyAccountPatch): Promise<ProxyAccountDto>;
  deleteProxyAccount(id: string): Promise<void>;
  // Reads the provider list once: a provider fault throws 502 with its message.
  getProxyPool(id: string): Promise<ProxyPoolDto>;

  // The tab and domain proxies of a profile (tab-and-domain-proxy spec 2.9). A set on a running
  // profile checks the proxy first: a dead one throws proxy_unreachable and changes nothing.
  listProxyRules(profileId: string): Promise<ProxyRulesDto>;
  // Replaces the whole list. A saved rule that the list leaves out is removed.
  setDomainRules(profileId: string, rules: DomainRuleEntry[]): Promise<SetDomainRulesResult>;
  checkProxyRule(profileId: string, ruleId: string): Promise<ProxyRuleDto>;
  renewProxyRule(profileId: string, ruleId: string): Promise<ProxyRuleDto>;
  // A stopped profile throws not_launched.
  listTabs(profileId: string): Promise<TabInfo[]>;
  setTabProxy(profileId: string, tab: string, proxy: ProfileProxyInput): Promise<SetTabProxyToolResult>;
  clearTabProxy(profileId: string, tab: string): Promise<ClearTabProxyToolResult>;
  // The core holds the answer until an event comes or waitMs ends. signal ends the wait.
  readTabProxyRequests(query?: TabProxyRequestQuery, signal?: AbortSignal): Promise<TabProxyRequestPage>;

  runSelfTest(profileId: string): Promise<SelfTestRun>;
  getLatestSelfTest(profileId: string): Promise<SelfTestRun | null>;

  getHealth(): Promise<CoreHealth>;
  getSettings(): Promise<AppSettings>;
  updateSettings(patch: Partial<AppSettings>): Promise<AppSettings>;

  // Captcha solvers (captcha-solvers spec 2.12). A refused setting throws CoreApiError with
  // the setting name in fields.field. No call answers a key value.
  getSolvers(): Promise<SolversResponse>;
  updateSolverSettings(patch: Partial<SolverSettings>): Promise<SolversResponse>;
  setSolverKey(provider: ProviderId, value: string): Promise<void>;
  deleteSolverKey(provider: ProviderId): Promise<void>;
  testSolver(provider: ProviderId): Promise<SolverTestResponse>;
  listSolverEvents(query?: SolverEventQuery): Promise<SolverEventsResponse>;

  // The machine checks of the status bar (hardware-leaks spec 2.9).
  getMachineChecks(): Promise<MachineCheckReport>;

  // The engine store (engine-version-updates 2.7, 2.11).
  listEngines(): Promise<EngineDto[]>;
  // The UI reads the new list with listEngines, so it ignores the rescan body.
  rescanEngines(): Promise<void>;
  removeEngine(version: string): Promise<void>;
  restoreEngineSnapshot(profileId: string): Promise<EngineRestoreResult>;
  // The extension library (extensions spec 2.13).
  listExtensions(): Promise<ExtensionLibrary>;
  stageExtensionFromStore(ref: string): Promise<StagedExtension>;
  stageExtensionFromCrx(file: File): Promise<StagedExtension>;
  stageExtensionFromFolder(path: string): Promise<StagedExtension>;
  commitStagedExtension(stageId: string, options?: CommitStageOptions): Promise<ExtensionSummary>;
  cancelStagedExtension(stageId: string): Promise<void>;
  stagedExtensionIconUrl(stageId: string): string;
  // The store catalog (marketplace spec 2.3 to 2.5).
  listPopularExtensions(): Promise<PopularStoreListing[]>;
  searchStore(query: string): Promise<StoreListing[]>;
  storeIconUrl(id: string): string;
  // staleOnly checks only the entries not checked in the last 24 hours.
  checkExtensionUpdates(staleOnly?: boolean): Promise<ExtensionLibrary>;
  checkExtensionUpdate(id: string): Promise<ExtensionSummary>;
  applyExtensionUpdate(id: string, acceptPermissions: boolean): Promise<ExtensionSummary>;
  rollbackExtension(id: string): Promise<ExtensionSummary>;
  replaceExtension(id: string, input: ExtensionReplaceInput): Promise<StagedExtension>;
  // allProfiles undefined keeps the stored value.
  setExtensionGroups(id: string, groupIds: string[], allProfiles?: boolean): Promise<ExtensionSummary>;
  removeExtension(id: string, removeData: boolean): Promise<void>;
  // The managed storage values of an extension (extension-settings spec 2.8). null resets them.
  getExtensionManagedSettings(id: string): Promise<ExtensionManagedSettings>;
  setExtensionManagedSettings(id: string, settings: Record<string, unknown> | null): Promise<ExtensionManagedSettings>;
  extensionIconUrl(id: string): string;
  getProfileExtensions(profileId: string): Promise<ProfileExtensions>;
  setProfileExtensionState(
    profileId: string,
    extensionId: string,
    state: ProfileExtensionState,
  ): Promise<ProfileExtensions>;
  removeProfileExtensionData(profileId: string, extensionId: string): Promise<ProfileExtensions>;
  // The window synchronizer (window-synchronizer spec 2.12).
  getSync(): Promise<SyncState>;
  startSync(request: StartSyncRequest): Promise<SyncState>;
  pauseSync(): Promise<SyncState>;
  resumeSync(): Promise<SyncState>;
  stopSync(): Promise<SyncState>;
  addSyncFollower(profileId: string): Promise<SyncState>;
  dropSyncFollower(profileId: string): Promise<SyncState>;
  resyncSyncFollower(profileId: string): Promise<SyncState>;
  resumeSyncFollower(profileId: string): Promise<SyncState>;
  // The PNG of a follower tab. stamp changes the URL, so the img reloads it.
  syncPictureUrl(profileId: string, stamp: number): string;
  arrangeSync(layout: ArrangeLayout): Promise<ArrangeResult>;
  previewSyncText(text: string): Promise<TextVariant[]>;
  sendSyncText(variants: { profileId: string; text: string }[]): Promise<TextSendResult[]>;
  // The batch jobs (bulk-actions spec 2.2).
  startBatch(request: StartBatchRequest): Promise<BatchDto>;
  getBatch(id: string): Promise<BatchDto>;
  listBatches(state?: "active"): Promise<BatchDto[]>;
  cancelBatch(id: string): Promise<BatchDto>;
  // Stop all and the restore set (stop-all-restore spec 2.2). Both act on every profile.
  stopAll(): Promise<StopAllAck>;
  restoreSet(): Promise<RestoreSet | null>;
  launchRestoreSet(): Promise<RestoreLaunchAck>;
  discardRestoreSet(): Promise<void>;
  previewCsv(csv: string): Promise<CsvPreview>;
  // The profile bar of the one-window mode (one-window spec 2.3 to 2.9). A switch to an id that
  // is no tab throws CoreApiError no_such_tab; a remove of a running tab throws tab_running.
  getProfileBar(): Promise<ProfileBarState>;
  switchProfileBarTab(id: string): Promise<ProfileBarState>;
  stepProfileBar(direction: ProfileBarStep): Promise<ProfileBarState>;
  removeProfileBarTab(id: string): Promise<ProfileBarState>;
  moveProfileBarTab(id: string, index: number): Promise<ProfileBarState>;
  dismissProfileBarNotice(code: ProfileBarNotice): Promise<ProfileBarState>;
  // Warm-up (warm-up spec 2.14). A refused plan throws CoreApiError with code
  // profiles_refused and the verdicts in fields.profiles.
  listWarmupSiteLists(): Promise<WarmupSiteListSummary[]>;
  getWarmupSiteList(id: string): Promise<WarmupSiteList>;
  createWarmupSiteList(input: WarmupSiteListInput): Promise<WarmupSiteList>;
  updateWarmupSiteList(id: string, input: WarmupSiteListInput): Promise<WarmupSiteList>;
  deleteWarmupSiteList(id: string): Promise<void>;
  checkWarmup(body: WarmupPlanRequest): Promise<{ profiles: WarmupVerdict[] }>;
  createWarmupPlan(body: WarmupPlanRequest): Promise<WarmupPlan>;
  listWarmupPlans(): Promise<WarmupPlan[]>;
  getWarmupPlan(id: string): Promise<WarmupPlanDetail>;
  pauseWarmupPlan(id: string, profileId?: string): Promise<WarmupPlan>;
  resumeWarmupPlan(id: string, profileId?: string): Promise<WarmupPlan>;
  stopWarmupPlan(id: string, profileId?: string): Promise<WarmupPlan>;
  listWarmupEvents(planId: string, query?: WarmupEventQuery): Promise<WarmupEventPage>;
  // The URL of the PNG of a stop event, for an img src.
  warmupScreenshotUrl(eventId: string): string;

  // The team of this core (team-sharing spec 2.3, 2.4, 2.6).
  getTeamStatus(): Promise<TeamStatusView>;
  connectTeam(serverUrl: string): Promise<TeamStatusView>;
  setupTeam(request: TeamSetupRequest): Promise<TeamSetupResult>;
  joinTeam(request: TeamJoinRequest): Promise<TeamStatusView>;
  signInTeam(request: TeamSignInRequest): Promise<TeamStatusView>;
  signOutTeam(): Promise<TeamStatusView>;
  recoverTeam(recoveryCode: string): Promise<TeamRecoverResult>;
  listTeamMembers(): Promise<TeamMember[]>;
  updateTeamMember(id: string, patch: UpdateMemberRequest): Promise<TeamMember>;
  removeTeamMember(id: string): Promise<void>;
  setTeamMemberGrants(id: string, grants: GroupGrant[]): Promise<TeamMember>;
  createTeamInvite(role: TeamRole): Promise<CreateInviteResponse>;
  listTeamGroups(): Promise<TeamGroupView[]>;
  createTeamGroup(name: string): Promise<TeamGroupView>;
  listTeamMachines(): Promise<TeamMachineView[]>;
  approveTeamMachine(id: string): Promise<TeamMachineView>;
  revokeTeamMachine(id: string): Promise<TeamMachineView>;
  listAgentTokens(): Promise<AgentTokenRecord[]>;
  createAgentToken(request: CreateTokenRequest): Promise<CreateTokenResponse>;
  revokeAgentToken(id: string): Promise<void>;

  // Team profiles: share, run lock, conflicts, revisions, checkout (spec 2.7 to 2.12).
  shareProfile(id: string, groupId: string): Promise<ProfileSummary>;
  takeoverProfile(id: string, force: boolean): Promise<ProfileSummary>;
  resolveSyncConflict(id: string, keep: "server" | "mine"): Promise<ProfileSummary>;
  listRevisions(id: string): Promise<RevisionView[]>;
  restoreRevision(id: string, rev: number): Promise<ProfileSummary>;
  checkoutProfile(id: string, days: number): Promise<ProfileSummary>;
  checkinProfile(id: string): Promise<ProfileSummary>;
  cancelCheckout(id: string): Promise<void>;

  // The activity log (spec 2.11). The CSV is a plain link, so it is a URL.
  listActivity(query: ActivityQuery): Promise<ActivityPage>;
  activityCsvUrl(query: ActivityQuery): string;
}

export interface SolverEventQuery {
  limit?: number;
  profileId?: string;
}

export interface WarmupEventQuery {
  profileId?: string;
  after?: string;
  limit?: number;
}

// code and fields come from the core error body `{message, code?, ...fields}`,
// such as `invalid_rows` with its row errors.
export class CoreApiError extends Error {
  readonly status: number;
  readonly code: string | null;
  readonly fields: Record<string, unknown>;
  constructor(status: number, message: string, code: string | null = null, fields: Record<string, unknown> = {}) {
    super(message);
    this.name = "CoreApiError";
    this.status = status;
    this.code = code;
    this.fields = fields;
  }
}

// Every request names its origin, so the activity log records via "ui" (spec 2.11).
const VIA_HEADER = { "x-antidetect-via": "ui" } as const;

interface ErrorBody {
  message?: string;
  code?: string;
  count?: number;
  // The HTTP status of the store, with web_store_failed.
  status?: number;
  // The Chrome major of the newest engine, with web_store_no_version.
  chromeMajor?: number;
}

// engine_not_installed also answers a launch and an export. Only a store call shows the store text.
function isStorePath(path: string): boolean {
  return path.startsWith("/store/") || path.startsWith("/extensions/");
}

// The text the UI shows for an organisation error code (organisation spec 2.3 to 2.10) and for a
// store failure (marketplace spec 2.9) and for the extension automation switch (extension-automation
// spec 2.13). path is the request path under the base URL.
function codeText(body: ErrorBody, path: string): string | null {
  switch (body.code) {
    case "invalid_store_ref":
      return "This is not a Chrome Web Store link or an extension id.";
    case "web_store_unreachable":
      return "Cannot reach the Chrome Web Store. Check this computer's connection.";
    case "web_store_timeout":
      return "The Chrome Web Store did not answer in time.";
    case "web_store_no_version":
      return typeof body.chromeMajor === "number"
        ? `The store has no version of this extension for Chrome ${body.chromeMajor}.`
        : "The store has no version of this extension for this engine's Chrome.";
    case "web_store_not_found":
      return "The store has no extension with this id.";
    case "web_store_failed":
      return typeof body.status === "number" ? `The Chrome Web Store answered HTTP ${body.status}.` : null;
    case "web_store_search_unreadable":
      return "The store search changed. Paste the extension link instead.";
    case "engine_not_installed":
      return isStorePath(path) ? "Install an engine first. The store needs the engine's Chrome version." : null;
    case "tag_exists":
      return "A tag with this name already exists.";
    case "status_exists":
      return "A status with this name already exists.";
    case "status_in_use":
      return typeof body.count === "number"
        ? `This status is set on ${body.count} ${body.count === 1 ? "profile" : "profiles"}. Pick the status they move to.`
        : "This status is in use. Pick the status its profiles move to.";
    case "last_status":
      return "The list needs at least one status.";
    case "notes_too_long":
      return "Notes can hold 10,000 characters at most.";
    case "invalid_start_page":
      return body.message
        ? `Start page refused: ${body.message}`
        : "A start page must be an http or https address of 2,048 characters at most.";
    case "unknown_tag":
      return "A tag of this profile no longer exists. Reload and try again.";
    case "too_many_tags":
      return "A profile holds 100 tags at most.";
    case "invalid_automation_extensions":
      return "The extension automation switch must be on or off.";
    case "extension_automation_off":
      return "Extension automation is off for this profile. Turn on Let agents drive extensions in the Automation group.";
    default:
      return null;
  }
}

type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export interface HttpCoreClientOptions {
  baseUrl?: string;
  fetchImpl?: typeof fetch;
}

export class HttpCoreClient implements CoreClient {
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: HttpCoreClientOptions = {}) {
    this.baseUrl = (options.baseUrl ?? "/api").replace(/\/$/, "");
    // Native fetch throws "Illegal invocation" when its this is not the global,
    // so the default is bound to globalThis. An injected fetchImpl is used as given.
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
  }

  private async request<T>(method: HttpMethod, path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
    const response = await this.fetchImpl(`${this.baseUrl}${path}`, {
      method,
      ...(signal ? { signal } : {}),
      headers: body === undefined ? { ...VIA_HEADER } : { ...VIA_HEADER, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return this.readResponse<T>(response, path);
  }

  private async readResponse<T>(response: Response, path = ""): Promise<T> {
    if (!response.ok) throw await this.errorFrom(response, path);
    if (response.status === 204) return undefined as T;
    return (await response.json()) as T;
  }

  private async errorFrom(response: Response, path = ""): Promise<CoreApiError> {
    const fallback = response.statusText || `request failed with status ${response.status}`;
    let data: unknown;
    try {
      data = await response.json();
    } catch {
      // A non-JSON error body keeps the status text and no code.
      return new CoreApiError(response.status, fallback);
    }
    if (data === null || typeof data !== "object") return new CoreApiError(response.status, fallback);
    const { message, code, ...fields } = data as Record<string, unknown>;
    const text = typeof message === "string" && message.length > 0 ? message : fallback;
    return new CoreApiError(
      response.status,
      codeText(data as ErrorBody, path) ?? text,
      typeof code === "string" ? code : null,
      fields,
    );
  }

  // One multipart part named `file`; fetch sets the boundary header itself.
  private upload<T>(path: string, file: File): Promise<T> {
    const form = new FormData();
    form.append("file", file);
    return this.postForm(path, form);
  }

  private async postForm<T>(path: string, form: FormData): Promise<T> {
    const response = await this.fetchImpl(`${this.baseUrl}${path}`, { method: "POST", headers: { ...VIA_HEADER }, body: form });
    return this.readResponse<T>(response, path);
  }

  listProfiles(query?: ProfileListQuery): Promise<ProfileSummary[]> {
    return this.request("GET", `/profiles${profileListSearch(query)}`);
  }

  profileFacets(): Promise<ProfileFacets> {
    return this.request("GET", "/profiles/facets");
  }

  getProfile(id: string): Promise<ProfileDetail> {
    return this.request("GET", `/profiles/${encodeURIComponent(id)}`);
  }

  createProfile(input: CreateProfileRequest): Promise<ProfileSummary> {
    return this.request("POST", "/profiles", input);
  }

  updateProfile(id: string, patch: UpdateProfileRequest): Promise<ProfileSummary> {
    return this.request("PATCH", `/profiles/${encodeURIComponent(id)}`, patch);
  }

  cloneProfile(id: string): Promise<ProfileSummary> {
    return this.request("POST", `/profiles/${encodeURIComponent(id)}/clone`);
  }

  deleteProfile(id: string, options: { permanent?: boolean } = {}): Promise<void> {
    const query = options.permanent ? "?permanent=true" : "";
    return this.request("DELETE", `/profiles/${encodeURIComponent(id)}${query}`);
  }

  restoreProfile(id: string): Promise<ProfileSummary> {
    return this.request("POST", `/profiles/${encodeURIComponent(id)}/restore`);
  }

  listTrash(): Promise<TrashEntry[]> {
    return this.request("GET", "/trash");
  }

  emptyTrash(): Promise<EmptyTrashResult> {
    return this.request("DELETE", "/trash");
  }

  listTags(): Promise<TagRecord[]> {
    return this.request("GET", "/tags");
  }

  createTag(input: { name: string; color?: string }): Promise<TagRecord> {
    return this.request("POST", "/tags", input);
  }

  updateTag(id: string, patch: { name?: string; color?: string }): Promise<TagRecord> {
    return this.request("PATCH", `/tags/${encodeURIComponent(id)}`, patch);
  }

  deleteTag(id: string): Promise<void> {
    return this.request("DELETE", `/tags/${encodeURIComponent(id)}`);
  }

  listStatuses(): Promise<StatusRecord[]> {
    return this.request("GET", "/statuses");
  }

  createStatus(input: { name: string; color: string }): Promise<StatusRecord> {
    return this.request("POST", "/statuses", input);
  }

  updateStatus(id: string, patch: { name?: string; color?: string }): Promise<StatusRecord> {
    return this.request("PATCH", `/statuses/${encodeURIComponent(id)}`, patch);
  }

  reorderStatuses(ids: string[]): Promise<StatusRecord[]> {
    return this.request("PUT", "/statuses/order", { ids });
  }

  deleteStatus(id: string, replaceWith?: string): Promise<void> {
    const query = replaceWith ? `?replaceWith=${encodeURIComponent(replaceWith)}` : "";
    return this.request("DELETE", `/statuses/${encodeURIComponent(id)}${query}`);
  }

  launchProfile(id: string, display?: LaunchDisplay): Promise<LaunchAck> {
    const body = display === undefined ? undefined : { display };
    return this.request("POST", `/profiles/${encodeURIComponent(id)}/launch`, body);
  }

  stopProfile(id: string): Promise<ProfileSummary> {
    return this.request("POST", `/profiles/${encodeURIComponent(id)}/stop`);
  }

  showProfile(id: string): Promise<ShowAck> {
    return this.request("POST", `/profiles/${encodeURIComponent(id)}/show`);
  }

  hideProfile(id: string): Promise<HideAck> {
    return this.request("POST", `/profiles/${encodeURIComponent(id)}/hide`);
  }

  focusProfile(id: string): Promise<FocusAck> {
    return this.request("POST", `/profiles/${encodeURIComponent(id)}/focus`);
  }

  raiseProfile(id: string): Promise<RaiseAck> {
    return this.request("POST", `/profiles/${encodeURIComponent(id)}/raise`);
  }

  async exportProfile(id: string, body: { passphrase: string; includeSecrets: boolean }): Promise<TransferJob> {
    const answer = await this.request<{ job: TransferJob }>("POST", `/profiles/${encodeURIComponent(id)}/export`, body);
    return answer.job;
  }

  async getExportSize(id: string): Promise<number> {
    const answer = await this.request<{ totalFileSize: number }>("GET", `/profiles/${encodeURIComponent(id)}/export-size`);
    return answer.totalFileSize;
  }

  getTransferJob(id: string): Promise<TransferJob> {
    return this.request("GET", `/transfer-jobs/${encodeURIComponent(id)}`);
  }

  previewImport(file: Blob, credentials: ImportCredentials): Promise<ImportPreview> {
    const form = importFields(credentials, { preview: "true" });
    form.append("file", file.slice(0, PREVIEW_SLICE_BYTES), file instanceof File ? file.name : "profile");
    return this.postForm("/profiles/import", form);
  }

  importProfile(file: File, credentials: ImportCredentials, onClash?: ClashChoice): Promise<RestoreReport> {
    const form = importFields(credentials, onClash === undefined ? {} : { onClash });
    form.append("file", file);
    return this.postForm("/profiles/import", form);
  }

  async backUpProfile(id: string): Promise<TransferJob> {
    const answer = await this.request<{ job: TransferJob }>("POST", `/profiles/${encodeURIComponent(id)}/backups`);
    return answer.job;
  }

  listBackups(profileId?: string): Promise<ProfileBackup[]> {
    const query = profileId === undefined ? "" : `?profileId=${encodeURIComponent(profileId)}`;
    return this.request("GET", `/backups${query}`);
  }

  getBackupPreview(id: string): Promise<ImportPreview> {
    return this.request("GET", `/backups/${encodeURIComponent(id)}`);
  }

  restoreBackup(id: string, onClash: ClashChoice): Promise<RestoreReport> {
    return this.request("POST", `/backups/${encodeURIComponent(id)}/restore`, { onClash });
  }

  deleteBackup(id: string): Promise<void> {
    return this.request("DELETE", `/backups/${encodeURIComponent(id)}`);
  }

  async getRecoveryKey(): Promise<string> {
    const answer = await this.request<{ recoveryKey: string }>("POST", "/backups/recovery-key");
    return answer.recoveryKey;
  }

  async importCookies(id: string, file: Blob, options: CookieImportOptions): Promise<CookieImportReport> {
    const query = new URLSearchParams({
      format: options.format,
      mode: options.mode,
      dryRun: String(options.dryRun),
    });
    const response = await this.fetchImpl(
      `${this.baseUrl}/profiles/${encodeURIComponent(id)}/cookies/import?${query.toString()}`,
      { method: "POST", headers: { "content-type": "application/octet-stream" }, body: file },
    );
    return this.readResponse<CookieImportReport>(response);
  }

  async exportCookies(id: string, request: CookieExportRequest): Promise<CookieExportFile> {
    const response = await this.fetchImpl(`${this.baseUrl}/profiles/${encodeURIComponent(id)}/cookies/export`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(request),
    });
    if (!response.ok) throw await this.errorFrom(response);
    const extension = request.format === "json" ? "json" : "txt";
    return {
      blob: await response.blob(),
      filename: attachmentName(response.headers.get("content-disposition")) ?? `cookies.${extension}`,
      count: Number(response.headers.get("x-cookie-export-count") ?? "0"),
      leftOut: leftOutHeader(response.headers.get("x-cookie-export-left-out")),
    };
  }

  getCookieState(id: string): Promise<CookieState> {
    return this.request("GET", `/profiles/${encodeURIComponent(id)}/cookies`);
  }

  cancelPendingCookieImport(id: string): Promise<void> {
    return this.request("DELETE", `/profiles/${encodeURIComponent(id)}/cookies/import/pending`);
  }

  async clearCookies(id: string): Promise<void> {
    await this.request("POST", `/profiles/${encodeURIComponent(id)}/tools/clear_cookies`, {});
  }

  listGroups(): Promise<GroupRecord[]> {
    return this.request("GET", "/groups");
  }

  createGroup(name: string): Promise<GroupRecord> {
    return this.request("POST", "/groups", { name });
  }

  deleteGroup(id: string): Promise<void> {
    return this.request("DELETE", `/groups/${encodeURIComponent(id)}`);
  }

  setGroupDefault(id: string, isDefault: boolean): Promise<GroupRecord> {
    return this.request("PUT", `/groups/${encodeURIComponent(id)}/default`, { isDefault });
  }

  renameGroup(id: string, name: string): Promise<GroupRecord> {
    return this.request("PATCH", `/groups/${encodeURIComponent(id)}`, { name });
  }

  listDevices(filter?: DeviceFilter): Promise<DeviceSummary[]> {
    return this.request("GET", `/devices${deviceQuery(filter)}`);
  }

  getDevice(id: string): Promise<DeviceDetail> {
    return this.request("GET", `/devices/${encodeURIComponent(id)}`);
  }

  listPresets(): Promise<HardwarePreset[]> {
    return this.request("GET", "/presets");
  }

  checkProxy(input: ProxyInput): Promise<ProxyCheckResult> {
    return this.request("POST", "/proxy/check", input);
  }

  checkProfileProxy(profileId: string): Promise<ProxyCheckResult> {
    return this.request("POST", `/profiles/${encodeURIComponent(profileId)}/proxy/check`);
  }

  saveProviderKey(provider: ProxyProvider, apiKey: string): Promise<void> {
    return this.request("POST", `/proxy/providers/${provider}/key`, { apiKey });
  }

  importProviderEndpoints(provider: ProxyProvider, country?: string): Promise<ProviderEndpoint[]> {
    const query = country && country.length > 0 ? `?country=${encodeURIComponent(country)}` : "";
    return this.request("POST", `/proxy/providers/${provider}/import${query}`);
  }

  listProviderKeys(): Promise<ProviderKeyDto[]> {
    return this.request("GET", "/proxy/providers/keys");
  }

  async getProviderKeyValue(provider: ProxyProvider): Promise<string> {
    const reply = await this.request<{ provider: ProxyProvider; value: string }>("GET", `/proxy/providers/${provider}/key/value`);
    return reply.value;
  }

  deleteProviderKey(provider: ProxyProvider): Promise<void> {
    return this.request("DELETE", `/proxy/providers/${provider}/key`);
  }

  async getProxyLease(profileId: string): Promise<LeaseDto | null> {
    try {
      return await this.request<LeaseDto>("GET", `/profiles/${encodeURIComponent(profileId)}/proxy/lease`);
    } catch (error) {
      if (error instanceof CoreApiError && error.status === 404) return null;
      throw error;
    }
  }

  renewProxyLease(profileId: string): Promise<LeaseDto> {
    return this.request("POST", `/profiles/${encodeURIComponent(profileId)}/proxy/renew`);
  }

  listProxyEvents(profileId: string): Promise<LeaseEventDto[]> {
    return this.request("GET", `/profiles/${encodeURIComponent(profileId)}/proxy/events`);
  }

  listProxyScripts(): Promise<ProxyScriptDto[]> {
    return this.request("GET", "/proxy-scripts");
  }

  getProxyScript(id: string): Promise<ProxyScriptDto> {
    return this.request("GET", `/proxy-scripts/${encodeURIComponent(id)}`);
  }

  createProxyScript(input: ProxyScriptInput): Promise<ProxyScriptDto> {
    return this.request("POST", "/proxy-scripts", input);
  }

  updateProxyScript(id: string, input: ProxyScriptInput): Promise<ProxyScriptDto> {
    return this.request("PUT", `/proxy-scripts/${encodeURIComponent(id)}`, input);
  }

  deleteProxyScript(id: string): Promise<void> {
    return this.request("DELETE", `/proxy-scripts/${encodeURIComponent(id)}`);
  }

  duplicateProxyScript(id: string): Promise<ProxyScriptDto> {
    return this.request("POST", `/proxy-scripts/${encodeURIComponent(id)}/duplicate`);
  }

  testProxyScript(id: string, request: ProxyScriptTestRequest): Promise<ProxyScriptTestResult> {
    return this.request("POST", `/proxy-scripts/${encodeURIComponent(id)}/test`, request);
  }

  listProxyCountries(query: ProxyCountriesQuery): Promise<ProxyCountriesDto> {
    const search =
      "provider" in query
        ? `provider=${query.provider}${query.account ? `&account=${encodeURIComponent(query.account)}` : ""}`
        : `script=${encodeURIComponent(query.script)}`;
    return this.request("GET", `/proxy/countries?${search}`);
  }

  listProxySecrets(): Promise<ProxySecretDto[]> {
    return this.request("GET", "/proxy-secrets");
  }

  setProxySecret(name: string, value: string): Promise<void> {
    return this.request("PUT", `/proxy-secrets/${encodeURIComponent(name)}`, { value });
  }

  deleteProxySecret(name: string): Promise<void> {
    return this.request("DELETE", `/proxy-secrets/${encodeURIComponent(name)}`);
  }

  async getProxySecretValue(name: string): Promise<string> {
    const reply = await this.request<{ name: string; value: string }>("GET", `/proxy-secrets/${encodeURIComponent(name)}/value`);
    return reply.value;
  }

  listProxyAccounts(): Promise<ProxyAccountDto[]> {
    return this.request("GET", "/proxy-accounts");
  }

  createProxyAccount(input: ProxyAccountInput): Promise<ProxyAccountDto> {
    return this.request("POST", "/proxy-accounts", input);
  }

  renameProxyAccount(id: string, label: string): Promise<ProxyAccountDto> {
    return this.request("PATCH", `/proxy-accounts/${encodeURIComponent(id)}`, { label });
  }

  updateProxyAccount(id: string, patch: ProxyAccountPatch): Promise<ProxyAccountDto> {
    return this.request("PATCH", `/proxy-accounts/${encodeURIComponent(id)}`, patch);
  }

  deleteProxyAccount(id: string): Promise<void> {
    return this.request("DELETE", `/proxy-accounts/${encodeURIComponent(id)}`);
  }

  getProxyPool(id: string): Promise<ProxyPoolDto> {
    return this.request("GET", `/proxy-accounts/${encodeURIComponent(id)}/pool`);
  }

  listProxyRules(profileId: string): Promise<ProxyRulesDto> {
    return this.request("GET", `/profiles/${encodeURIComponent(profileId)}/proxy/rules`);
  }

  setDomainRules(profileId: string, rules: DomainRuleEntry[]): Promise<SetDomainRulesResult> {
    return this.request("PUT", `/profiles/${encodeURIComponent(profileId)}/proxy/domain-rules`, { rules });
  }

  checkProxyRule(profileId: string, ruleId: string): Promise<ProxyRuleDto> {
    return this.request("POST", `${proxyRulePath(profileId, ruleId)}/check`);
  }

  renewProxyRule(profileId: string, ruleId: string): Promise<ProxyRuleDto> {
    return this.request("POST", `${proxyRulePath(profileId, ruleId)}/renew`);
  }

  async listTabs(profileId: string): Promise<TabInfo[]> {
    const reply = await this.request<{ tabs: TabInfo[] }>("POST", `/profiles/${encodeURIComponent(profileId)}/tools/list_tabs`, {});
    return reply.tabs;
  }

  setTabProxy(profileId: string, tab: string, proxy: ProfileProxyInput): Promise<SetTabProxyToolResult> {
    return this.request("PUT", tabProxyPath(profileId, tab), { proxy });
  }

  clearTabProxy(profileId: string, tab: string): Promise<ClearTabProxyToolResult> {
    return this.request("DELETE", tabProxyPath(profileId, tab));
  }

  readTabProxyRequests(query: TabProxyRequestQuery = {}, signal?: AbortSignal): Promise<TabProxyRequestPage> {
    const search = new URLSearchParams();
    if (query.since !== undefined) search.set("since", String(query.since));
    if (query.waitMs !== undefined) search.set("waitMs", String(query.waitMs));
    const suffix = search.toString();
    return this.request("GET", `/tab-proxy-requests${suffix ? `?${suffix}` : ""}`, undefined, signal);
  }

  runSelfTest(profileId: string): Promise<SelfTestRun> {
    return this.request("POST", `/profiles/${encodeURIComponent(profileId)}/self-test`);
  }

  getLatestSelfTest(profileId: string): Promise<SelfTestRun | null> {
    return this.request("GET", `/profiles/${encodeURIComponent(profileId)}/self-test`);
  }

  getHealth(): Promise<CoreHealth> {
    return this.request("GET", "/health");
  }

  getSettings(): Promise<AppSettings> {
    return this.request("GET", "/settings");
  }

  updateSettings(patch: Partial<AppSettings>): Promise<AppSettings> {
    return this.request("PATCH", "/settings", patch);
  }

  getSolvers(): Promise<SolversResponse> {
    return this.request("GET", "/solvers");
  }

  updateSolverSettings(patch: Partial<SolverSettings>): Promise<SolversResponse> {
    return this.request("PATCH", "/solvers", patch);
  }

  setSolverKey(provider: ProviderId, value: string): Promise<void> {
    return this.request("PUT", `/solver-keys/${encodeURIComponent(provider)}`, { value });
  }

  deleteSolverKey(provider: ProviderId): Promise<void> {
    return this.request("DELETE", `/solver-keys/${encodeURIComponent(provider)}`);
  }

  testSolver(provider: ProviderId): Promise<SolverTestResponse> {
    return this.request("POST", `/solvers/${encodeURIComponent(provider)}/test`);
  }

  listSolverEvents(query: SolverEventQuery = {}): Promise<SolverEventsResponse> {
    const params = new URLSearchParams();
    if (query.limit !== undefined) params.set("limit", String(query.limit));
    if (query.profileId) params.set("profileId", query.profileId);
    const text = params.toString();
    return this.request("GET", `/solvers/events${text.length > 0 ? `?${text}` : ""}`);
  }

  getMachineChecks(): Promise<MachineCheckReport> {
    return this.request("GET", "/machine-checks");
  }

  listEngines(): Promise<EngineDto[]> {
    return this.request("GET", "/engines");
  }

  async rescanEngines(): Promise<void> {
    await this.request("POST", "/engines/rescan");
  }

  removeEngine(version: string): Promise<void> {
    return this.request("DELETE", `/engines/${encodeURIComponent(version)}`);
  }

  restoreEngineSnapshot(profileId: string): Promise<EngineRestoreResult> {
    return this.request("POST", `/profiles/${encodeURIComponent(profileId)}/engine-snapshot/restore`);
  }
  listWarmupSiteLists(): Promise<WarmupSiteListSummary[]> {
    return this.request("GET", "/warmup/site-lists");
  }

  getWarmupSiteList(id: string): Promise<WarmupSiteList> {
    return this.request("GET", `/warmup/site-lists/${encodeURIComponent(id)}`);
  }

  createWarmupSiteList(input: WarmupSiteListInput): Promise<WarmupSiteList> {
    return this.request("POST", "/warmup/site-lists", input);
  }

  updateWarmupSiteList(id: string, input: WarmupSiteListInput): Promise<WarmupSiteList> {
    return this.request("PUT", `/warmup/site-lists/${encodeURIComponent(id)}`, input);
  }

  deleteWarmupSiteList(id: string): Promise<void> {
    return this.request("DELETE", `/warmup/site-lists/${encodeURIComponent(id)}`);
  }

  checkWarmup(body: WarmupPlanRequest): Promise<{ profiles: WarmupVerdict[] }> {
    return this.request("POST", "/warmup/check", body);
  }

  createWarmupPlan(body: WarmupPlanRequest): Promise<WarmupPlan> {
    return this.request("POST", "/warmup/plans", body);
  }

  listWarmupPlans(): Promise<WarmupPlan[]> {
    return this.request("GET", "/warmup/plans");
  }

  getWarmupPlan(id: string): Promise<WarmupPlanDetail> {
    return this.request("GET", `/warmup/plans/${encodeURIComponent(id)}`);
  }

  pauseWarmupPlan(id: string, profileId?: string): Promise<WarmupPlan> {
    return this.planAction(id, "pause", profileId);
  }

  resumeWarmupPlan(id: string, profileId?: string): Promise<WarmupPlan> {
    return this.planAction(id, "resume", profileId);
  }

  stopWarmupPlan(id: string, profileId?: string): Promise<WarmupPlan> {
    return this.planAction(id, "stop", profileId);
  }

  private planAction(id: string, action: "pause" | "resume" | "stop", profileId?: string): Promise<WarmupPlan> {
    const body = profileId === undefined ? {} : { profileId };
    return this.request("POST", `/warmup/plans/${encodeURIComponent(id)}/${action}`, body);
  }

  listWarmupEvents(planId: string, query: WarmupEventQuery = {}): Promise<WarmupEventPage> {
    const params = new URLSearchParams();
    if (query.profileId !== undefined) params.set("profileId", query.profileId);
    if (query.after !== undefined) params.set("after", query.after);
    if (query.limit !== undefined) params.set("limit", String(query.limit));
    const path = `/warmup/plans/${encodeURIComponent(planId)}/events`;
    const search = params.toString();
    return this.request("GET", search.length > 0 ? `${path}?${search}` : path);
  }

  warmupScreenshotUrl(eventId: string): string {
    return `${this.baseUrl}/warmup/events/${encodeURIComponent(eventId)}/screenshot`;
  }

  getSync(): Promise<SyncState> {
    return this.request("GET", "/sync");
  }

  startSync(request: StartSyncRequest): Promise<SyncState> {
    return this.request("POST", "/sync", request);
  }

  pauseSync(): Promise<SyncState> {
    return this.request("POST", "/sync/pause");
  }

  resumeSync(): Promise<SyncState> {
    return this.request("POST", "/sync/resume");
  }

  stopSync(): Promise<SyncState> {
    return this.request("POST", "/sync/stop");
  }

  addSyncFollower(profileId: string): Promise<SyncState> {
    return this.request("POST", "/sync/followers", { profileId });
  }

  dropSyncFollower(profileId: string): Promise<SyncState> {
    return this.request("DELETE", `/sync/followers/${encodeURIComponent(profileId)}`);
  }

  resyncSyncFollower(profileId: string): Promise<SyncState> {
    return this.request("POST", `/sync/followers/${encodeURIComponent(profileId)}/resync`);
  }

  resumeSyncFollower(profileId: string): Promise<SyncState> {
    return this.request("POST", `/sync/followers/${encodeURIComponent(profileId)}/resume`);
  }

  syncPictureUrl(profileId: string, stamp: number): string {
    return `${this.baseUrl}/sync/followers/${encodeURIComponent(profileId)}/picture?t=${stamp}`;
  }

  arrangeSync(layout: ArrangeLayout): Promise<ArrangeResult> {
    return this.request("POST", "/sync/arrange", { layout });
  }

  async previewSyncText(text: string): Promise<TextVariant[]> {
    const answer = await this.request<{ variants: TextVariant[] }>("POST", "/sync/text/preview", { text });
    return answer.variants;
  }

  async sendSyncText(variants: { profileId: string; text: string }[]): Promise<TextSendResult[]> {
    const answer = await this.request<{ results: TextSendResult[] }>("POST", "/sync/text", { variants });
    return answer.results;
  }

  startBatch(request: StartBatchRequest): Promise<BatchDto> {
    return this.request("POST", "/batches", request);
  }

  getBatch(id: string): Promise<BatchDto> {
    return this.request("GET", `/batches/${encodeURIComponent(id)}`);
  }

  listBatches(state?: "active"): Promise<BatchDto[]> {
    return this.request("GET", state === undefined ? "/batches" : `/batches?state=${state}`);
  }

  cancelBatch(id: string): Promise<BatchDto> {
    return this.request("POST", `/batches/${encodeURIComponent(id)}/cancel`);
  }

  stopAll(): Promise<StopAllAck> {
    return this.request("POST", "/running/stop");
  }

  restoreSet(): Promise<RestoreSet | null> {
    return this.request("GET", "/restore-set");
  }

  getProfileBar(): Promise<ProfileBarState> {
    return this.request("GET", "/profile-bar");
  }

  switchProfileBarTab(id: string): Promise<ProfileBarState> {
    return this.request("POST", "/profile-bar/switch", { id });
  }

  stepProfileBar(direction: ProfileBarStep): Promise<ProfileBarState> {
    return this.request("POST", "/profile-bar/step", { direction });
  }

  removeProfileBarTab(id: string): Promise<ProfileBarState> {
    return this.request("DELETE", `/profile-bar/tabs/${encodeURIComponent(id)}`);
  }

  moveProfileBarTab(id: string, index: number): Promise<ProfileBarState> {
    return this.request("POST", `/profile-bar/tabs/${encodeURIComponent(id)}/move`, { index } satisfies MoveProfileBarTabRequest);
  }

  dismissProfileBarNotice(code: ProfileBarNotice): Promise<ProfileBarState> {
    return this.request("POST", `/profile-bar/notices/${encodeURIComponent(code)}/dismiss`);
  }

  launchRestoreSet(): Promise<RestoreLaunchAck> {
    return this.request("POST", "/restore-set/launch");
  }

  discardRestoreSet(): Promise<void> {
    return this.request("DELETE", "/restore-set");
  }

  previewCsv(csv: string): Promise<CsvPreview> {
    return this.request("POST", "/profiles/csv/preview", { csv });
  }

  getTeamStatus(): Promise<TeamStatusView> {
    return this.request("GET", "/team");
  }

  connectTeam(serverUrl: string): Promise<TeamStatusView> {
    return this.request("POST", "/team/connect", { serverUrl });
  }

  setupTeam(request: TeamSetupRequest): Promise<TeamSetupResult> {
    return this.request("POST", "/team/setup", request);
  }

  joinTeam(request: TeamJoinRequest): Promise<TeamStatusView> {
    return this.request("POST", "/team/join", request);
  }

  signInTeam(request: TeamSignInRequest): Promise<TeamStatusView> {
    return this.request("POST", "/team/sign-in", request);
  }

  signOutTeam(): Promise<TeamStatusView> {
    return this.request("POST", "/team/sign-out");
  }

  recoverTeam(recoveryCode: string): Promise<TeamRecoverResult> {
    return this.request("POST", "/team/recover", { recoveryCode });
  }

  listTeamMembers(): Promise<TeamMember[]> {
    return this.request("GET", "/team/members");
  }

  updateTeamMember(id: string, patch: UpdateMemberRequest): Promise<TeamMember> {
    return this.request("PATCH", `/team/members/${encodeURIComponent(id)}`, patch);
  }

  removeTeamMember(id: string): Promise<void> {
    return this.request("DELETE", `/team/members/${encodeURIComponent(id)}`);
  }

  setTeamMemberGrants(id: string, grants: GroupGrant[]): Promise<TeamMember> {
    return this.request("PUT", `/team/members/${encodeURIComponent(id)}/grants`, { grants });
  }

  createTeamInvite(role: TeamRole): Promise<CreateInviteResponse> {
    return this.request("POST", "/team/invites", { role });
  }

  listTeamGroups(): Promise<TeamGroupView[]> {
    return this.request("GET", "/team/groups");
  }

  createTeamGroup(name: string): Promise<TeamGroupView> {
    return this.request("POST", "/team/groups", { name });
  }

  listTeamMachines(): Promise<TeamMachineView[]> {
    return this.request("GET", "/team/machines");
  }

  approveTeamMachine(id: string): Promise<TeamMachineView> {
    return this.request("POST", `/team/machines/${encodeURIComponent(id)}/approve`);
  }

  revokeTeamMachine(id: string): Promise<TeamMachineView> {
    return this.request("POST", `/team/machines/${encodeURIComponent(id)}/revoke`);
  }

  listAgentTokens(): Promise<AgentTokenRecord[]> {
    return this.request("GET", "/team/tokens");
  }

  createAgentToken(request: CreateTokenRequest): Promise<CreateTokenResponse> {
    return this.request("POST", "/team/tokens", request);
  }

  revokeAgentToken(id: string): Promise<void> {
    return this.request("DELETE", `/team/tokens/${encodeURIComponent(id)}`);
  }

  shareProfile(id: string, groupId: string): Promise<ProfileSummary> {
    return this.request("POST", `/profiles/${encodeURIComponent(id)}/share`, { groupId });
  }

  takeoverProfile(id: string, force: boolean): Promise<ProfileSummary> {
    return this.request("POST", `/profiles/${encodeURIComponent(id)}/takeover`, force ? { force: true } : {});
  }

  resolveSyncConflict(id: string, keep: "server" | "mine"): Promise<ProfileSummary> {
    return this.request("POST", `/profiles/${encodeURIComponent(id)}/sync/resolve`, { keep });
  }

  listRevisions(id: string): Promise<RevisionView[]> {
    return this.request("GET", `/profiles/${encodeURIComponent(id)}/revisions`);
  }

  restoreRevision(id: string, rev: number): Promise<ProfileSummary> {
    return this.request("POST", `/profiles/${encodeURIComponent(id)}/revisions/${rev}/restore`);
  }

  checkoutProfile(id: string, days: number): Promise<ProfileSummary> {
    return this.request("POST", `/profiles/${encodeURIComponent(id)}/checkout`, { days });
  }

  checkinProfile(id: string): Promise<ProfileSummary> {
    return this.request("POST", `/profiles/${encodeURIComponent(id)}/checkin`);
  }

  cancelCheckout(id: string): Promise<void> {
    return this.request("POST", `/profiles/${encodeURIComponent(id)}/checkout/cancel`);
  }

  listActivity(query: ActivityQuery): Promise<ActivityPage> {
    return this.request("GET", `/activity${activitySearch(query)}`);
  }

  activityCsvUrl(query: ActivityQuery): string {
    return `${this.baseUrl}/activity.csv${activitySearch(query)}`;
  }

  listExtensions(): Promise<ExtensionLibrary> {
    return this.request("GET", "/extensions");
  }

  stageExtensionFromStore(ref: string): Promise<StagedExtension> {
    return this.request("POST", "/extensions/stage", { source: "store", ref });
  }

  stageExtensionFromCrx(file: File): Promise<StagedExtension> {
    return this.upload("/extensions/stage", file);
  }

  stageExtensionFromFolder(path: string): Promise<StagedExtension> {
    return this.request("POST", "/extensions/stage", { source: "folder", path });
  }

  commitStagedExtension(stageId: string, options: CommitStageOptions = {}): Promise<ExtensionSummary> {
    const body = Object.keys(options).length === 0 ? undefined : options;
    return this.request("POST", `/extensions/stage/${encodeURIComponent(stageId)}/commit`, body);
  }

  stagedExtensionIconUrl(stageId: string): string {
    return `${this.baseUrl}/extensions/stage/${encodeURIComponent(stageId)}/icon`;
  }

  async listPopularExtensions(): Promise<PopularStoreListing[]> {
    const answer = await this.request<{ items: PopularStoreListing[] }>("GET", "/store/popular");
    return answer.items;
  }

  async searchStore(query: string): Promise<StoreListing[]> {
    const answer = await this.request<{ items: StoreListing[] }>("GET", `/store/search?q=${encodeURIComponent(query)}`);
    return answer.items;
  }

  storeIconUrl(id: string): string {
    return `${this.baseUrl}/store/icon/${encodeURIComponent(id)}`;
  }

  cancelStagedExtension(stageId: string): Promise<void> {
    return this.request("DELETE", `/extensions/stage/${encodeURIComponent(stageId)}`);
  }

  checkExtensionUpdates(staleOnly = false): Promise<ExtensionLibrary> {
    return this.request("POST", "/extensions/check-updates", { staleOnly });
  }

  checkExtensionUpdate(id: string): Promise<ExtensionSummary> {
    return this.request("POST", `${extensionPath(id)}/check-update`);
  }

  applyExtensionUpdate(id: string, acceptPermissions: boolean): Promise<ExtensionSummary> {
    return this.request("POST", `${extensionPath(id)}/update`, { acceptPermissions });
  }

  rollbackExtension(id: string): Promise<ExtensionSummary> {
    return this.request("POST", `${extensionPath(id)}/rollback`);
  }

  replaceExtension(id: string, input: ExtensionReplaceInput): Promise<StagedExtension> {
    const path = `${extensionPath(id)}/replace`;
    if ("file" in input) return this.upload(path, input.file);
    return this.request("POST", path, { source: "folder", path: input.path });
  }

  setExtensionGroups(id: string, groupIds: string[], allProfiles?: boolean): Promise<ExtensionSummary> {
    const body = allProfiles === undefined ? { groupIds } : { groupIds, allProfiles };
    return this.request("PUT", `${extensionPath(id)}/groups`, body);
  }

  removeExtension(id: string, removeData: boolean): Promise<void> {
    return this.request("DELETE", `${extensionPath(id)}${removeData ? "?removeData=true" : ""}`);
  }

  getExtensionManagedSettings(id: string): Promise<ExtensionManagedSettings> {
    return this.request("GET", `${extensionPath(id)}/managed-settings`);
  }

  setExtensionManagedSettings(id: string, settings: Record<string, unknown> | null): Promise<ExtensionManagedSettings> {
    return this.request("PUT", `${extensionPath(id)}/managed-settings`, { settings });
  }

  extensionIconUrl(id: string): string {
    return `${this.baseUrl}${extensionPath(id)}/icon`;
  }

  getProfileExtensions(profileId: string): Promise<ProfileExtensions> {
    return this.request("GET", `/profiles/${encodeURIComponent(profileId)}/extensions`);
  }

  setProfileExtensionState(
    profileId: string,
    extensionId: string,
    state: ProfileExtensionState,
  ): Promise<ProfileExtensions> {
    return this.request("PUT", profileExtensionPath(profileId, extensionId), { state });
  }

  removeProfileExtensionData(profileId: string, extensionId: string): Promise<ProfileExtensions> {
    return this.request("POST", `${profileExtensionPath(profileId, extensionId)}/remove-data`);
  }
}

function activitySearch(query: ActivityQuery): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (typeof value === "string" && value.length > 0) params.set(key, value);
  }
  const text = params.toString();
  return text.length > 0 ? `?${text}` : "";
}

// The key fields go first, so the core knows the key before the first byte of the file part.
function importFields(credentials: ImportCredentials, extra: Record<string, string>): FormData {
  const form = new FormData();
  if (credentials.passphrase !== undefined) form.append("passphrase", credentials.passphrase);
  if (credentials.recoveryKey !== undefined) form.append("recoveryKey", credentials.recoveryKey);
  for (const [name, value] of Object.entries(extra)) form.append(name, value);
  return form;
}

// The filename of a Content-Disposition attachment, with or without quotes.
function attachmentName(header: string | null): string | null {
  const found = header === null ? null : /filename="?([^";]+)"?/i.exec(header);
  return found ? found[1]!.trim() : null;
}

function leftOutHeader(header: string | null): CookieExportLeftOut {
  return header === null ? { partitioned: 0, unrepresentable: 0, sameSiteLost: 0 } : (JSON.parse(header) as CookieExportLeftOut);
}

function deviceQuery(filter?: DeviceFilter): string {
  if (!filter) return "";
  const params = new URLSearchParams();
  if (filter.os) params.set("os", filter.os);
  if (filter.deviceClass) params.set("deviceClass", filter.deviceClass);
  if (filter.chromeVersion) params.set("chromeVersion", filter.chromeVersion);
  if (filter.freshness !== "all") params.set("freshness", filter.freshness);
  if (filter.search.trim().length > 0) params.set("search", filter.search.trim());
  const query = params.toString();
  return query.length > 0 ? `?${query}` : "";
}

function extensionPath(id: string): string {
  return `/extensions/${encodeURIComponent(id)}`;
}

function profileExtensionPath(profileId: string, extensionId: string): string {
  return `/profiles/${encodeURIComponent(profileId)}/extensions/${encodeURIComponent(extensionId)}`;
}

// Repeated keys carry the OR values of one filter: tag=a&tag=b.
function profileListSearch(query?: ProfileListQuery): string {
  if (!query) return "";
  const params = new URLSearchParams();
  const search = query.search?.trim() ?? "";
  if (search.length > 0) params.set("search", search);
  if (query.group) params.set("group", query.group);
  for (const tag of query.tag ?? []) params.append("tag", tag);
  for (const status of query.status ?? []) params.append("status", status);
  if (query.running) params.set("running", "true");
  if (query.display) params.set("display", query.display);
  if (query.formFactor) params.set("formFactor", query.formFactor);
  for (const country of query.country ?? []) params.append("country", country);
  if (query.sort && query.sort !== "recent") params.set("sort", query.sort);
  const text = params.toString();
  return text.length > 0 ? `?${text}` : "";
}

function proxyRulePath(profileId: string, ruleId: string): string {
  return `/profiles/${encodeURIComponent(profileId)}/proxy/rules/${encodeURIComponent(ruleId)}`;
}

function tabProxyPath(profileId: string, tab: string): string {
  return `/profiles/${encodeURIComponent(profileId)}/tabs/${encodeURIComponent(tab)}/proxy`;
}
