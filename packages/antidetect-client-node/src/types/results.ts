// Copies of the @antidetect/contracts result types that the client returns or takes (client-languages
// spec D7). The tarball cannot depend on the private contracts package, so each type is copied
// here with its contracts name; tests/types/results.test-d.ts checks that both accept each other.

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

// A field is absent where the state does not apply. A toggle button gives
// pressed and never checked.
export interface SnapshotState {
  checked?: boolean | "mixed";
  pressed?: boolean | "mixed";
  disabled?: true;
  expanded?: boolean;
  selected?: boolean;
}

export interface A11yNode extends SnapshotState {
  ref: string;
  role: string;
  name: string;
  value?: string;
  children: A11yNode[];
}

export interface SnapshotElement extends SnapshotState {
  ref: string;
  role: string;
  name: string;
  box: Box;
  focusable: boolean;
  editable: boolean;
}

export interface Snapshot {
  url: string;
  title: string;
  tree: A11yNode;
  elements: SnapshotElement[];
  focusedRef?: string;
}

export type ConsoleLevel = "log" | "info" | "warn" | "error" | "debug";

export interface ConsoleMessage {
  level: ConsoleLevel;
  text: string;
  timestamp: number;
}

export interface NetworkRequest {
  requestId: string;
  method: string;
  url: string;
  resourceType: string;
  startedAt: number;
  status?: number;
  endedAt?: number;
}

export type EvaluateWorld = "isolated" | "main";

export type KeyModifier = "Control" | "Alt" | "Meta" | "Shift";

export type PointerButton = "left" | "right" | "middle";

export type CookieSameSite = "Strict" | "Lax" | "None" | "Unspecified";

export interface CookiePartitionKey {
  topLevelSite: string;
  hasCrossSiteAncestor: boolean;
}

export interface Cookie {
  name: string;
  value: string;
  domain: string;
  path: string;
  expires: number;
  httpOnly: boolean;
  secure: boolean;
  sameSite: CookieSameSite;
  partitionKey?: CookiePartitionKey;
}

export interface CookieInput {
  name: string;
  value: string;
  url?: string;
  domain?: string;
  path?: string;
  expires?: number;
  httpOnly?: boolean;
  secure?: boolean;
  sameSite?: CookieSameSite;
  partitionKey?: CookiePartitionKey;
}

export interface SetCookieResult {
  name: string;
  domain: string;
  path: string;
  ok: boolean;
  reason?: string;
}

// The kind of a listTabs entry (extension-automation spec 2.3). An engine without extension
// automation sends no kind, which means "tab".
export type TabKind = "tab" | "extension_page" | "extension_window" | "extension_popup" | "side_panel";
export type ExtensionSurfaceKind = Exclude<TabKind, "tab">;

export interface TabInfo {
  id: string;
  url: string;
  title: string;
  windowId: string;
  active: boolean;
  default: boolean;
  targetId?: string;
  kind?: TabKind;
  extensionId?: string;
  // Both absent from an engine before the tab pin spec. A toolbar popup and a side panel carry
  // pinned false and no index.
  pinned?: boolean;
  index?: number;
  // The rule id and the label of the tab proxy, such as "HTTP host:port". Absent with no tab proxy.
  proxyRule?: string;
  proxy?: string;
}

export type ProxyRuleKind = "domain" | "tab";
export type ProxyRuleState = "unchecked" | "starting" | "ok" | "failed" | "missing";
export type ProxyRuleWarning = "timezone_mismatch" | "site_open_in_other_tab";

/** The proxy of a rule. It never holds a username or a password. */
export interface ProxyRuleProxy {
  source: "static" | "provider" | "script";
  label: string;
  // Static only.
  type?: string;
  host?: string;
  port?: number;
  hasLogin?: boolean;
  // Provider and script only.
  provider?: string;
  account?: string;
  lifetimeMinutes?: number;
  scriptId?: string;
  country?: string | null;
}

/** One proxy rule. domains is empty for a tab rule, tabs for a domain rule. proxy is null only for state missing. */
export interface ProxyRuleDto {
  id: string;
  kind: ProxyRuleKind;
  domains: string[];
  tabs: string[];
  proxy: ProxyRuleProxy | null;
  state: ProxyRuleState;
  reason: string | null;
  exitIp: string | null;
  exitCountry: string | null;
}

/** The answer of listProxies(). profile is null for a profile with no proxy and no TOR. */
export interface ProxyRulesDto {
  profile: { label: string; exitIp: string | null; exitCountry: string | null } | null;
  domainRules: ProxyRuleDto[];
  tabRules: ProxyRuleDto[];
}

export interface SetDomainProxyResult {
  rule: ProxyRuleDto;
  exitIp: string | null;
  exitCountry: string | null;
  warnings: ProxyRuleWarning[];
}

export type ExtensionSiteAccess = "on_click" | "on_site" | "on_all_sites";
export type ExtensionBackgroundContext = "worker" | "offscreen";

export interface ExtensionActionInfo {
  title: string;
  popup: boolean;
}

export interface ExtensionCommandInfo {
  name: string;
  description: string;
  shortcut: string;
}

/** One extensions() entry (extension-automation spec 2.8). source is null outside the launch set. */
export interface ExtensionEntry {
  id: string;
  name: string;
  version: string;
  manifestVersion: number;
  loaded: boolean;
  inLaunchSet: boolean;
  source: "group" | "profile" | null;
  action: ExtensionActionInfo | null;
  sidePanel: boolean;
  worker: boolean;
  optionsPage: boolean;
  commands: ExtensionCommandInfo[];
  siteAccess: ExtensionSiteAccess | null;
}

export interface InstallExtensionToolResult {
  entry: ExtensionEntry;
  permissions: string[];
}

export interface ExtensionPrompt {
  id: string;
  extensionId: string;
  kind: "permissions";
  permissions: string[];
  origins: string[];
  since: string;
}

export type ExtensionMenuItemType = "normal" | "checkbox" | "radio" | "separator";

export interface ExtensionMenuItem {
  extensionId: string;
  id: string;
  parentId: string | null;
  title: string;
  type: ExtensionMenuItemType;
  checked: boolean;
  enabled: boolean;
}

export type LoadPhase = "commit" | "domcontentloaded" | "load";

export type LoadWaitState = LoadPhase | "networkidle";

export interface FrameInfo {
  frameId: string;
  parentFrameId?: string;
  url: string;
  name: string;
  origin: string;
  isOOPIF: boolean;
  box?: Box;
  visible: boolean;
  loadState: LoadPhase;
}

export type FrameEventKind =
  | "attached"
  | "detached"
  | "navigationStarted"
  | "redirected"
  | "committed"
  | "failed"
  | "domContentLoaded"
  | "load";

export interface FrameEvent {
  seq: number;
  kind: FrameEventKind;
  frameId: string;
  parentFrameId?: string;
  isMainFrame: boolean;
  url?: string;
  name?: string;
  navigationId?: string;
  httpStatus?: number;
  netError?: string;
  timestamp: number;
}

export interface LoadState {
  navigationCount: number;
  url: string;
  phase: LoadPhase;
  idle: boolean;
  lastNetError?: string;
  status?: number;
}

export type CaptureSource = "navigation" | "document" | "dedicatedWorker" | "sharedWorker" | "serviceWorker" | "prefetch";

export interface HeaderEntry {
  name: string;
  value: string;
}

export type HeaderList = HeaderEntry[];

export type RequestBodyPart =
  | { type: "bytes"; size: number; truncated: boolean; dataBase64: string }
  | { type: "blob"; size: number; truncated: boolean; dataBase64: string }
  | { type: "file"; path: string; offset: number; size: number }
  | { type: "stream"; skipped: true };

export type CaptureState = "pending" | "responded" | "complete" | "failed";

export type BodyState = "none" | "capturing" | "complete" | "truncated" | "evicted" | "skipped";

export interface RedirectHop {
  url: string;
  status: number;
  responseHeaders: HeaderList;
}

export interface CapturedRequest {
  requestId: string;
  seq: number;
  state: CaptureState;
  method: string;
  url: string;
  redirects: RedirectHop[];
  resourceType: string;
  source: CaptureSource;
  frameId?: string;
  navigationId?: string;
  requestHeaders: HeaderList;
  requestBody?: RequestBodyPart[];
  rawRequestHeaders?: HeaderList;
  status?: number;
  statusText?: string;
  mimeType?: string;
  responseHeaders?: HeaderList;
  rawResponseHeaders?: HeaderList;
  fromCache?: boolean;
  bodyState: BodyState;
  bodySize: number;
  netError?: string;
  startedAt: number;
  respondedAt?: number;
  endedAt?: number;
}

export interface CapturedBody {
  requestId: string;
  bodyState: BodyState;
  offset: number;
  size: number;
  totalSize: number;
  dataBase64: string;
  eof: boolean;
}

export interface ResponseWaitOutcome {
  request: CapturedRequest;
  body: { dataBase64: string; size: number; truncated: boolean };
}

export type DownloadState = "started" | "receiving" | "complete" | "interrupted" | "canceled";

export interface DownloadRecord {
  downloadId: string;
  seq: number;
  url: string;
  suggestedFilename: string;
  mimeType: string;
  totalBytes: number | null;
  receivedBytes: number;
  state: DownloadState;
  proxyRule: string | null;
  savedPath: string | null;
  danger: string | null;
  startedAt: number;
  endedAt: number | null;
}

export interface DownloadBodyChunk {
  downloadId: string;
  offset: number;
  size: number;
  totalSize: number;
  dataBase64: string;
  eof: boolean;
}

export interface LocatorQueryResult {
  count: number;
  visible?: boolean;
  checked?: boolean;
  box?: Box;
  text?: string;
  innerText?: string;
  value?: string;
  attribute?: string | null;
}

export type DialogType = "alert" | "confirm" | "prompt" | "beforeunload";

export type DialogAction = "accept" | "dismiss" | "show";

export type DialogOutcome = "accepted" | "dismissed" | "pending";

export interface DialogRecord {
  seq: number;
  type: DialogType;
  message: string;
  defaultPrompt?: string;
  frameId?: string;
  url: string;
  action: DialogAction;
  promptText?: string;
  outcome: DialogOutcome;
  openedAt: number;
  closedAt?: number;
}

export type SolverKind =
  | "turnstile"
  | "cloudflare-challenge"
  | "recaptcha-v2"
  | "arkose"
  | "image-text"
  | "hcaptcha"
  | "recaptcha-v3"
  | "aws-waf"
  | "geetest"
  | "datadome";

export type SolverId =
  | "builtin"
  | "capsolver"
  | "capzy"
  | "2captcha"
  | "anticaptcha"
  | "claude-vision"
  | "openai-vision";

export type SolverOutcome = "solved" | "failed" | "gone" | "skipped" | "no-solver";

/** token: a service returns a token. puzzle: the profile's browser clicks the puzzle. */
export type SolverEntryMode = "token" | "puzzle";

export interface SolverEntryRef {
  id: SolverId;
  mode: SolverEntryMode;
}

export interface CaptchaStateEntry {
  kind: SolverKind;
  frameId: string | null;
  host: string;
  siteKey: string | null;
  /** The ids of the usable chain entries, each once, in chain order. */
  coveredBy: SolverId[];
  /** The usable chain entries in chain order. */
  covering: SolverEntryRef[];
}

export interface SolveCaptchaResult {
  outcome: SolverOutcome;
  kind: SolverKind | null;
  solverId: SolverId | null;
  /** The mode of the chain entry that ran; null when no solver ran. */
  mode: SolverEntryMode | null;
  attempts: number;
  errorCode: string | null;
}

export type CookieFileFormat = "json" | "netscape";

export type CookieFileFormatOption = "auto" | CookieFileFormat;

export type CookieImportMode = "merge" | "replace";

export type CookieReportStatus = "ready" | "written" | "refused" | "skipped" | "evicted";

export interface CookieReportEntry {
  index: number;
  name: string;
  domain: string;
  path: string;
  status: CookieReportStatus;
  reason?: string;
}

export interface CookieImportWarning {
  code: "expiry_clamped" | "country_mismatch" | "no_exit_country" | "ignored_fields" | "note";
  message: string;
  count?: number;
  country?: string;
}

export interface CookieImportSummary {
  ready: number;
  written: number;
  refused: number;
  skipped: number;
  evicted: number;
  warnings: CookieImportWarning[];
}

export interface CookieImportReport {
  state: "preview" | "written" | "pending" | "applied";
  format: CookieFileFormat;
  mode: CookieImportMode;
  entries: CookieReportEntry[];
  summary: CookieImportSummary;
}

export interface CookieExportLeftOut {
  partitioned: number;
  unrepresentable: number;
  sameSiteLost: number;
}

/** A job of GET /api/transfer-jobs/:id. A failed job holds its code in error. */
export interface BackupJob {
  id: string;
  kind: "export" | "backup" | "restore";
  profileId: string;
  state: "running" | "done" | "failed" | "skipped";
  bytesDone: number;
  bytesTotal: number;
  path: string | null;
  size: number | null;
  error: string | null;
  startedAt: string;
  finishedAt: string | null;
}

/** One backup of GET /api/backups. live is true for a copy of a running profile. */
export interface BackupEntry {
  id: string;
  profileId: string;
  profileName: string;
  path: string;
  size: number;
  kind: "scheduled" | "manual" | "before-restore";
  live: boolean;
  createdAt: string;
}

/** present: this install has the device or preset. carried: the archive brings it. */
export type ImportCarryState = "present" | "carried";

/** The answer of an import with preview: what the file holds, and whether its profile id is taken. */
export interface ImportPreview {
  profileId: string;
  profileName: string;
  keyKind: "passphrase" | "backup";
  device: { id: string; label: string; os: string; chromeVersion: string; targetChromeVersion: string | null; state: ImportCarryState };
  preset: { id: string; label: string; state: ImportCarryState } | null;
  sourceOs: string;
  targetOs: string;
  createdAt: string;
  totalFileSize: number;
  cookieCount: number;
  savedPasswordCount: number;
  otherInstall: boolean;
  proxy: { source: "static" | "provider" | "script"; summary: string } | null;
  secretNames: string[];
  clash: { state: "free" | "taken"; existingName: string | null; running: boolean };
  shortfalls: string[];
  engine: { archive: string; target: string; tooOld: boolean };
}

/** The answer of an import: the preview, and the id and name of the restored profile. */
export interface RestoreReport extends ImportPreview {
  restoredId: string;
  restoredName: string;
  onClash: "replace" | "copy" | null;
  safetyBackupId: string | null;
  cookiesQueued: number;
  secretsWritten: string[];
  secretsKept: string[];
  passwordsLeftBehind: number;
}

/** Where the windows of a running profile are: on the desktop, or off it. */
export type ProfileDisplay = "visible" | "hidden";

/** The result of Session.show. restarted is true when the daemon restarted the browser to show it. */
export interface ShowResult {
  id: string;
  display: ProfileDisplay;
  restarted: boolean;
}

/** The result of Session.hide. */
export interface HideResult {
  id: string;
  display: ProfileDisplay;
}
