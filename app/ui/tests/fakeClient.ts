// A fake CoreClient for the component tests. It serves fixed data from memory so
// a test renders a screen with no daemon. The device details reuse the reference
// fake engine's sample configs, so the device surface shows real, consistent
// data. Each method is a spy, so a test asserts what the screen sent. Profiles, the
// trash, tags and statuses live in an in-memory store per client, and listProfiles
// applies the query of organisation spec 2.5 the way the core does.

import { vi } from "vitest";
import { sampleDesktopConfig, sampleMobileConfig } from "@antidetect/fake-engine";
import { CoreApiError, type CoreClient } from "../src/api/client.ts";
import type {
  AppSettings,
  CookieExportFile,
  CookieImportOptions,
  CookieImportReport,
  CookieReportEntry,
  CookieState,
  CdpEndpoint,
  CoreHealth,
  BatchDto,
  BatchItemDto,
  BatchItemState,
  CsvPreview,
  ClashChoice,
  DeviceDetail,
  DeviceSummary,
  EngineDto,
  ExtensionLibrary,
  ExtensionManagedSettings,
  ExtensionSummary,
  GroupRecord,
  HardwarePreset,
  ImportPreview,
  LeaseDto,
  LeaseEventDto,
  IpIntel,
  MachineCheckReport,
  ProfileBackup,
  PopularStoreListing,
  ProfileDetail,
  ProfileEngine,
  ProfileExtensions,
  ProfileFacets,
  ProfileListQuery,
  ProfileSummary,
  ProviderEndpoint,
  ProviderKeyDto,
  ProxyAccountDto,
  ProxyAccountPatch,
  ProxyPoolDto,
  ProxyCheckResult,
  ProxyScriptDto,
  ProxyScriptTestResult,
  ProxySecretDto,
  RestoreReport,
  SelfTestRun,
  StagedExtension,
  StatusRecord,
  StoreListing,
  TagRecord,
  TagRef,
  TrashEntry,
  WarmupEventPage,
  WarmupPlan,
  WarmupPlanDetail,
  WarmupPlanRequest,
  WarmupSiteList,
  WarmupSiteListSummary,
  WarmupVerdict,
  SyncFollower,
  SyncState,
  TransferJob,
} from "../src/api/types.ts";
import { defaultProfileOptions, WARMUP_PLAN_DEFAULTS, WARMUP_THEMES } from "../src/api/types.ts";
import {
  type RestoreSet,
  defaultSolverSettings,
  localeById,
  mergeSolverSettings,
  SOLVER_LABELS,
  solverEntryKey,
  type ProfileBarState,
  type ProviderId,
  type SolverChainEntry,
  type SolverEvent,
  type SolverEventsResponse,
  type SolverKind,
  type SolverSettings,
  type SolversResponse,
  type SolverView,
} from "@antidetect/contracts";
import { TEAM_OFF } from "../src/screens/team/TeamContext.tsx";
import { fakeProxyRuleCore } from "./fakeProxyRules.ts";

export function sampleGroups(): GroupRecord[] {
  return [
    { id: "g-shop", name: "Shopping", color: "#4fd1a5", isDefault: false },
    { id: "g-social", name: "Social", color: "#6aa8ff", isDefault: false },
  ];
}

// A profile on Latest with Chrome 141 data and no snapshot.
export function latestEngine(): ProfileEngine {
  return { mode: "latest", major: null, behindStable: false, dataVersion: "141.0.7390.54", snapshot: null };
}

export function sampleTags(): TagRef[] {
  return [
    { id: "t-ads", name: "ads", color: "#2563EB" },
    { id: "t-aged", name: "aged-2y", color: "#0D9488" },
    { id: "t-checkout", name: "checkout", color: "#EA580C" },
    { id: "t-wallet", name: "wallet", color: "#7C3AED" },
  ];
}

// The five seeded statuses of organisation spec 2.4, with no counts.
export function sampleStatuses(): Omit<StatusRecord, "count">[] {
  return [
    { id: "new", name: "New", color: "#2563EB", position: 0 },
    { id: "warming", name: "Warming", color: "#CA8A04", position: 1 },
    { id: "active", name: "Active", color: "#16A34A", position: 2 },
    { id: "flagged", name: "Flagged", color: "#DC2626", position: 3 },
    { id: "retired", name: "Retired", color: "#6C7874", position: 4 },
  ];
}

function tagsById(...ids: string[]): TagRef[] {
  return sampleTags().filter((tag) => ids.includes(tag.id));
}

export const SHOP_NOTES = "Checkout test profile. Warmed 14 days on shop.example.com.";

export function sampleProfiles(): ProfileSummary[] {
  return [
    {
      id: "p-shop",
      name: "Shopper-US-01",
      groupId: "g-shop",
      groupName: "Shopping",
      color: "#4fd1a5",
      status: "active",
      tileStatus: "running",
      device: { os: "Windows 11", osShort: "Win11", chromeVersion: "141", formFactor: "desktop" },
      proxyState: "ok",
      exitCountry: "US",
      proxyLatencyMs: 42,
      trustScore: 98,
      lastLaunchedAt: "2026-11-15T09:30:00Z",
      locale: "en-US",
      display: "visible",
      engine: latestEngine(),
      tags: tagsById("t-ads", "t-aged", "t-checkout", "t-wallet"),
      notesPreview: SHOP_NOTES,
      cdp: null,
      busyOperation: null,
      busyProgress: null,
      warmup: null,
    },
    {
      id: "p-pixel",
      name: "Pixel-7-UK-03",
      groupId: "g-social",
      groupName: "Social",
      color: "#6aa8ff",
      status: "warming",
      tileStatus: "idle",
      device: { os: "Android 15", osShort: "Android", chromeVersion: "141", formFactor: "mobile" },
      proxyState: "ok",
      exitCountry: "GB",
      proxyLatencyMs: 58,
      trustScore: 95,
      lastLaunchedAt: null,
      locale: "en-GB",
      display: null,
      engine: latestEngine(),
      tags: tagsById("t-ads"),
      notesPreview: null,
      cdp: null,
      busyOperation: null,
      busyProgress: null,
      warmup: { planId: "plan-1", state: "scheduled", done: 2, total: 5, nextAt: "2026-11-24T10:15:00Z" },
    },
    {
      id: "p-flagged",
      name: "Reseller-DE-09",
      groupId: null,
      groupName: null,
      color: null,
      status: "flagged",
      tileStatus: "idle",
      device: { os: "Windows 11", osShort: "Win11", chromeVersion: "140", formFactor: "desktop" },
      proxyState: "fail",
      exitCountry: null,
      proxyLatencyMs: null,
      trustScore: 61,
      lastLaunchedAt: "2026-10-02T12:00:00Z",
      locale: "de-DE",
      display: null,
      engine: latestEngine(),
      tags: [],
      notesPreview: null,
      cdp: null,
      busyOperation: null,
      busyProgress: null,
      warmup: { planId: "plan-1", state: "paused", done: 1, total: 5, nextAt: null },
    },
  ];
}

// One trashed profile, purged 30 days after its deletion.
export function sampleTrash(): TrashEntry[] {
  return [
    {
      ...sampleProfiles()[1]!,
      id: "p-trashed",
      name: "Shopper-US-03",
      groupId: "g-shop",
      groupName: "Shopping",
      tileStatus: "idle",
      tags: tagsById("t-ads", "t-aged"),
      deletedAt: "2026-11-22T14:05:00Z",
      purgeAt: "2026-12-22T14:05:00Z",
    },
  ];
}

export function sampleDevices(): DeviceSummary[] {
  return [
    {
      id: "dev-win",
      deviceClass: "Windows laptop",
      os: "Windows 11",
      chromeVersion: "141.0.7390.54",
      formFactor: "desktop",
      source: "generator",
      collectedAt: "2026-09-20T10:00:00Z",
      stale: false,
      needsVersionBump: false,
    },
    {
      id: "dev-pixel",
      deviceClass: "Pixel phone",
      os: "Android 15",
      chromeVersion: "141.0.7390.54",
      formFactor: "mobile",
      source: "collector",
      collectedAt: "2026-06-01T10:00:00Z",
      stale: true,
      needsVersionBump: false,
    },
  ];
}

function deviceDetail(id: string): DeviceDetail {
  const summary = sampleDevices().find((device) => device.id === id) ?? sampleDevices()[0]!;
  const config = summary.formFactor === "mobile" ? sampleMobileConfig() : sampleDesktopConfig();
  return { ...summary, config };
}

function profileDetail(id: string): ProfileDetail {
  const summary = sampleProfiles().find((profile) => profile.id === id) ?? sampleProfiles()[0]!;
  const device = sampleDevices().find((entry) => entry.formFactor === summary.device.formFactor)!;
  return {
    id: summary.id,
    name: summary.name,
    groupId: summary.groupId,
    color: summary.color,
    notes: summary.notesPreview,
    status: summary.status,
    tags: summary.tags,
    deletedAt: null,
    deviceProfileId: device.id,
    device,
    proxy: {
      id: "px-1",
      type: "SOCKS5",
      host: "proxy.example.com",
      port: 1080,
      username: "user-01",
      provider: "iproyal",
      credentialSet: true,
      lastExitIp: "203.0.113.7",
      lastExitCountry: summary.exitCountry,
      lastLatencyMs: 42,
      lastCheckedAt: "2026-11-15T09:00:00Z",
      source: "static",
      sourceConfig: null,
      lastIntel: null,
    },
    options: { ...defaultProfileOptions(), locale: summary.locale },
    timezoneOverride: null,
    geoOverride: null,
    createdAt: "2026-09-21T08:00:00Z",
    lastLaunchedAt: summary.lastLaunchedAt,
    lastProxyCheckAt: "2026-11-15T09:00:00Z",
    trustScore: summary.trustScore,
    locale: summary.locale,
    display: summary.display,
    engine: summary.engine,
    cdp: summary.cdp,
    extensionAutomationEngine: summary.display === null ? null : "ready",
  };
}

export function samplePresets(): HardwarePreset[] {
  return [
    {
      id: "preset-xps",
      label: "Dell XPS 15",
      class: "desktop",
      platform: "Windows",
      deviceConfig: sampleDesktopConfig(),
    },
    {
      id: "preset-pixel",
      label: "Pixel 9",
      class: "mobile",
      platform: "Android",
      deviceConfig: sampleMobileConfig(),
    },
  ];
}

export function sampleSettings(): AppSettings {
  return {
    engineVersion: "0.1.0",
    chromiumBaseVersion: "158.0.8127.36",
    freshnessWindowDays: 90,
    mcpEnabled: false,
    mcpListenAddress: "127.0.0.1:0",
    agentDisplay: "hidden",
    hiddenDisplayGap: null,
    torSocksEndpoint: "",
    autostart: false,
    dataDir: "/home/user/.local/share/antidetect-lw",
    deviceDbPath: "/home/user/.local/share/antidetect-lw/devices.sqlite",
    trashRetentionDays: 30,
    backupsEnabled: true,
    backupIntervalHours: 24,
    backupKeep: 7,
    backupFolder: "/home/user/.local/share/antidetect-lw/backups",
    exportFolder: "/home/user/Downloads",
    warmupConcurrency: 2,
    bulkLaunchConcurrency: 2,
    windowMode: "separate",
    newProfileDevice: "random",
    profileBarDock: "bottom",
    leaseRecovery: true,
    leaseRecoverySeconds: 30,
    leaseRecoveryMaxSeconds: 300,
    leaseLaunchRecovery: true,
  };
}

// The bar of the one-window mode with the running sample profile as its one tab.
export function sampleProfileBar(overrides: Partial<ProfileBarState> = {}): ProfileBarState {
  return {
    mode: "one-window",
    dock: "bottom",
    hidden: false,
    open: true,
    tabs: [{ id: "p-shop", state: "running" }],
    activeId: "p-shop",
    hiddenIds: [],
    syncIds: [],
    needsEngine: [],
    notices: [],
    ...overrides,
  };
}

// The engines of board settings-engines.svg, plus an engine with no release file.
export function sampleEngines(): EngineDto[] {
  const base = { target: "linux-x64", source: "store" as const, running: 0, behindStable: false };
  return [
    { ...base, version: "158.0.8127.36", major: 158, state: "latest", profilesPinned: 0, profilesOnLatest: 14, installedAt: "2026-11-24T10:00:00Z" },
    { ...base, version: "156.0.8078.79", major: 156, state: "pinned", profilesPinned: 2, profilesOnLatest: 0, installedAt: "2026-10-27T10:00:00Z" },
    { ...base, version: "150.0.7800.10", major: 150, state: "no-device-data", profilesPinned: 0, profilesOnLatest: 0, installedAt: "2026-11-20T10:00:00Z" },
    { ...base, version: "141.0.7390.54", major: 141, state: "removable", profilesPinned: 0, profilesOnLatest: 0, behindStable: true, installedAt: "2026-11-21T10:00:00Z" },
  ];
}

function zeroCounts(): Record<BatchItemState, number> {
  return { queued: 0, running: 0, done: 0, failed: 0, skipped: 0, cancelled: 0, interrupted: 0 };
}

// A batch DTO. counts and total follow the items unless the overrides set them.
export function sampleBatch(overrides: Partial<BatchDto> = {}): BatchDto {
  const items: BatchItemDto[] = overrides.items ?? [
    { seq: 1, profileId: "p-shop", row: null, label: "Shopper-US-01", state: "running", code: null, message: null, resultProfileId: null, proxy: null },
    { seq: 2, profileId: "p-pixel", row: null, label: "Pixel-7-UK-03", state: "queued", code: null, message: null, resultProfileId: null, proxy: null },
  ];
  const counts = zeroCounts();
  for (const item of items) counts[item.state] += 1;
  return {
    id: "b-1",
    action: "launch",
    state: "running",
    createdAt: "2026-11-23T10:00:00Z",
    finishedAt: null,
    params: { display: "hidden" },
    total: items.length,
    counts,
    ...overrides,
    items,
  };
}

export function sampleHealth(engine: CoreHealth["engine"] = "real"): CoreHealth {
  return { status: "ok", engine };
}

// An open endpoint of a running launch (automation-port spec 2.9).
export function sampleCdp(connected = false): CdpEndpoint {
  const path = "127.0.0.1:4765/cdp/p-shop/q3Zk8vWb1nR0xTfakeTokenForTests0000000000";
  return { wsEndpoint: `ws://${path}`, httpEndpoint: `http://${path}`, connected };
}

function sampleSelfTest(profileId: string): SelfTestRun {
  return {
    profileId,
    runAt: "2026-11-15T10:00:00Z",
    combinedScore: 96,
    sites: [
      { site: "CreepJS", verdict: "trusted", trustScore: 97, failingSignal: null },
      { site: "browserleaks", verdict: "clean", trustScore: 95, failingSignal: null },
    ],
  };
}

export function sampleCheck(): ProxyCheckResult {
  return {
    reachable: true,
    exitIp: "203.0.113.7",
    country: "US",
    timezone: "America/New_York",
    timezoneMismatch: false,
    latencyMs: 42,
    dnsThroughProxy: true,
    webrtcExitOnly: true,
    intel: sampleIntel(),
  };
}

// A residential US exit, shaped as the free lookups answer: vpn and tor stay
// null. One lookup failed, so the sources line shows both kinds.
export function sampleIntel(): IpIntel {
  return {
    ip: "203.0.113.7",
    country: "US",
    region: "New York",
    city: "Brooklyn",
    isp: "Example Cable LLC",
    org: "Example Cable",
    asn: "AS64500",
    connection: "residential",
    vpn: null,
    proxy: false,
    tor: null,
    hosting: null,
    geo: { lat: 40.6501, lon: -73.9496 },
    sources: [
      { name: "ip-api.com", ok: true },
      { name: "ipwho.is", ok: true },
      { name: "proxycheck.io", ok: false, note: "rate limited" },
    ],
    checkedAt: "2026-11-15T09:00:00Z",
  };
}

export function sampleLease(): LeaseDto {
  return {
    source: "provider",
    type: "HTTP",
    host: "geo.iproyal.com",
    port: 12321,
    country: "US",
    exitIp: "203.0.113.9",
    acquiredAt: "2026-11-19T12:02:00Z",
    expiresAt: "2026-11-19T14:02:00Z",
    renewals: 3,
    lastFault: "expired",
    gate: null,
    recovering: false,
    recoveringSince: null,
    nextAttemptAt: null,
    pinned: false,
    assignment: null,
  };
}

export function sampleLeaseEvents(): LeaseEventDto[] {
  return [
    { at: "2026-11-19T12:02:00Z", fault: "expired", fromExit: "203.0.113.1", toExit: "203.0.113.9", message: null, reason: null },
    { at: "2026-11-19T10:02:00Z", fault: "acquired", fromExit: null, toExit: "203.0.113.1", message: null, reason: null },
  ];
}

export function sampleScripts(): ProxyScriptDto[] {
  return [
    {
      id: "s-iproyal",
      name: "IPRoyal mobile",
      source: 'var meta = { name: "IPRoyal mobile", upstreamHosts: ["geo.iproyal.com"], secrets: ["iproyal.username", "iproyal.password"], params: {} };\nfunction acquire(ctx, request) { return null; }\n',
      meta: {
        name: "IPRoyal mobile",
        upstreamHosts: ["geo.iproyal.com"],
        secrets: ["iproyal.username", "iproyal.password"],
        params: { country: "us" },
        gate: null,
      },
      plainPac: false,
      builtin: false,
      version: null,
      createdAt: "2026-11-19T12:00:00Z",
      updatedAt: "2026-11-19T13:00:00Z",
    },
    {
      id: "s-pac",
      name: "Office split",
      source: 'function FindProxyForURL(url, host) { return "DIRECT"; }\n',
      meta: null,
      plainPac: true,
      builtin: false,
      version: null,
      createdAt: "2026-11-19T12:00:00Z",
      updatedAt: "2026-11-19T12:30:00Z",
    },
    {
      id: "builtin:iproyal-sticky-gated",
      name: "IPRoyal sticky, gated",
      source: 'var meta = { name: "IPRoyal sticky, gated", upstreamHosts: ["geo.iproyal.com"], secrets: ["iproyal.username", "iproyal.password"], params: { country: "us" }, gate: { probes: ["ipv4", "intel", "google", "microsoft"] } };\n',
      meta: {
        name: "IPRoyal sticky, gated",
        upstreamHosts: ["geo.iproyal.com"],
        secrets: ["iproyal.username", "iproyal.password"],
        params: { country: "us" },
        gate: {
          probes: ["ipv4", "intel", "google", "microsoft"],
          intel: { reject: ["vpn", "proxy", "tor", "hosting", "datacenter"] },
        },
      },
      plainPac: false,
      builtin: true,
      version: 1,
      createdAt: "2026-11-20T08:00:00Z",
      updatedAt: "2026-11-20T08:00:00Z",
    },
  ];
}

export function sampleScriptTest(): ProxyScriptTestResult {
  return {
    lease: { type: "HTTP", host: "geo.iproyal.com", port: 12321, country: "US", expiresAt: "2026-11-19T14:02:00Z" },
    route: "PROXY UPSTREAM",
    logs: ["acquire country us", "session for [secret]"],
    check: null,
    gate: null,
    error: null,
  };
}

export function sampleSecrets(): ProxySecretDto[] {
  const iproyalScripts = ["IPRoyal mobile", "IPRoyal sticky, gated"];
  return [
    { name: "iproyal.username", set: true, usedBy: iproyalScripts },
    { name: "iproyal.password", set: true, usedBy: iproyalScripts },
    { name: "iproyal.apiToken", set: false, usedBy: [] },
    { name: "webshare.apiKey", set: true, usedBy: [] },
    { name: "webshare.team-b.apiKey", set: false, usedBy: [] },
    { name: "brightdata.zonePassword", set: true, usedBy: ["Bright Data zone"] },
  ];
}

// Webshare Default and Team B, then IPRoyal Default (proxy screen spec 2.3).
export function sampleAccounts(): ProxyAccountDto[] {
  return [
    {
      id: "default-webshare",
      provider: "webshare",
      slug: "default",
      label: "Default",
      builtin: true,
      profileCount: 1,
      secrets: [{ name: "webshare.apiKey", set: true }],
      assignment: "random",
      maxProfilesPerAddress: 1,
      onFault: "next",
      launchRecovery: null,
    },
    {
      id: "acc-team-b",
      provider: "webshare",
      slug: "team-b",
      label: "Team B",
      builtin: false,
      profileCount: 2,
      secrets: [{ name: "webshare.team-b.apiKey", set: false }],
      assignment: "unique",
      maxProfilesPerAddress: 2,
      onFault: "same",
      launchRecovery: null,
    },
    {
      id: "default-iproyal",
      provider: "iproyal",
      slug: "default",
      label: "Default",
      builtin: true,
      profileCount: 0,
      secrets: [
        { name: "iproyal.username", set: true },
        { name: "iproyal.password", set: true },
        { name: "iproyal.apiToken", set: false },
      ],
      assignment: "random",
      maxProfilesPerAddress: 1,
      onFault: "next",
      launchRecovery: null,
    },
  ];
}

// The pool of a Webshare account: US and DE for Default, US for Team B.
export function samplePool(id: string): ProxyPoolDto {
  const countries =
    id === "default-webshare"
      ? [
          { country: "DE", addresses: 4, held: 4, free: 0 },
          { country: "US", addresses: 20, held: 12, free: 8 },
        ]
      : [{ country: "US", addresses: 10, held: 2, free: 8 }];
  const account = sampleAccounts().find((entry) => entry.id === id);
  if (account === undefined) throw new Error(`samplePool: no sample account ${id}`);
  return { accountId: id, provider: account.provider, maxProfilesPerAddress: account.maxProfilesPerAddress, countries };
}

export function sampleProviderKeys(): ProviderKeyDto[] {
  return [
    { provider: "iproyal", set: false },
    { provider: "webshare", set: true },
    { provider: "dataimpulse", set: false },
  ];
}

// The value a fake value route returns for a name. A test checks that the DOM holds it only
// while the row shows it.
export function fakeSecretValue(name: string): string {
  return `fake-value-of-${name}`;
}

// The machine checks of the status bar (hardware-leaks spec 2.9). failed names
// the checks that fail; each failed check carries one shortfall.
export function sampleMachineChecks(failed: readonly string[] = []): MachineCheckReport {
  const checks = [
    ["engine", "Engine"],
    ["webgl-limits", "WebGL limits"],
    ["webgl-extensions", "WebGL extensions"],
    ["webgpu", "WebGPU"],
    ["fonts", "Fonts"],
    ["device-data", "Device data"],
  ] as const;
  return {
    browserVersion: "Chrome/141.0.7390.54",
    completeDevices: 47,
    checks: checks.map(([id, title]) => {
      const pass = !failed.includes(id);
      return {
        id,
        title,
        pass,
        explanation: pass ? `${title} passes on this machine.` : `${title} falls short on this machine.`,
        shortfalls: pass ? [] : [{ what: `${title} shortfall`, devices: 41, instead: `Pages read the claimed ${title} value.` }],
      };
    }),
  };
}

interface FakeStore {
  profiles: ProfileSummary[];
  trash: TrashEntry[];
  tags: TagRef[];
  statuses: Omit<StatusRecord, "count">[];
}

function take<T extends { id: string }>(rows: T[], id: string): T {
  const index = rows.findIndex((row) => row.id === id);
  if (index < 0) throw new CoreApiError(404, `no profile ${id}`, "not_found");
  return rows.splice(index, 1)[0]!;
}

function tagRecords(store: FakeStore): TagRecord[] {
  return [...store.tags]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((tag) => ({ ...tag, count: store.profiles.filter((p) => p.tags.some((t) => t.id === tag.id)).length }));
}

function statusRecords(store: FakeStore): StatusRecord[] {
  return [...store.statuses]
    .sort((a, b) => a.position - b.position)
    .map((status) => ({ ...status, count: store.profiles.filter((p) => p.status === status.id).length }));
}

function organisationMethods(store: FakeStore) {
  let nextId = 1;
  const status = (id: string) => store.statuses.find((entry) => entry.id === id)!;
  return {
    listTags: vi.fn(async () => tagRecords(store)),
    createTag: vi.fn(async (input: { name: string; color?: string }) => {
      if (store.tags.some((tag) => tag.name.toLowerCase() === input.name.toLowerCase())) {
        throw new CoreApiError(409, "A tag with this name already exists.", "tag_exists");
      }
      const tag = { id: `t-new-${nextId++}`, name: input.name, color: input.color ?? "#DB2777" };
      store.tags.push(tag);
      return { ...tag, count: 0 };
    }),
    updateTag: vi.fn(async (id: string, patch: { name?: string; color?: string }) => {
      const tag = store.tags.find((entry) => entry.id === id)!;
      Object.assign(tag, patch);
      for (const profile of store.profiles) profile.tags = profile.tags.map((t) => (t.id === id ? { ...tag } : t));
      return tagRecords(store).find((entry) => entry.id === id)!;
    }),
    deleteTag: vi.fn(async (id: string) => {
      store.tags = store.tags.filter((tag) => tag.id !== id);
      for (const profile of store.profiles) profile.tags = profile.tags.filter((tag) => tag.id !== id);
    }),
    listStatuses: vi.fn(async () => statusRecords(store)),
    createStatus: vi.fn(async (input: { name: string; color: string }) => {
      const created = { id: `s-new-${nextId++}`, ...input, position: store.statuses.length };
      store.statuses.push(created);
      return { ...created, count: 0 };
    }),
    updateStatus: vi.fn(async (id: string, patch: { name?: string; color?: string }) => {
      Object.assign(status(id), patch);
      return statusRecords(store).find((entry) => entry.id === id)!;
    }),
    reorderStatuses: vi.fn(async (ids: string[]) => {
      ids.forEach((id, position) => (status(id).position = position));
      return statusRecords(store);
    }),
    deleteStatus: vi.fn(async (id: string, replaceWith?: string) => {
      const users = store.profiles.filter((profile) => profile.status === id);
      if (users.length > 0 && !replaceWith) {
        throw new CoreApiError(409, "This status is in use.", "status_in_use");
      }
      for (const profile of users) profile.status = replaceWith!;
      store.statuses = store.statuses.filter((entry) => entry.id !== id);
    }),
  };
}

function trashMethods(store: FakeStore) {
  return {
    deleteProfile: vi.fn(async (id: string, options?: { permanent?: boolean }) => {
      if (options?.permanent) {
        if (store.trash.some((entry) => entry.id === id)) take(store.trash, id);
        else take(store.profiles, id);
        return;
      }
      const profile = take(store.profiles, id);
      store.trash.unshift({ ...profile, deletedAt: "2026-11-23T10:00:00Z", purgeAt: "2026-12-23T10:00:00Z" });
    }),
    restoreProfile: vi.fn(async (id: string) => {
      const { deletedAt: _deleted, purgeAt: _purge, ...profile } = take(store.trash, id);
      store.profiles.push(profile);
      return profile;
    }),
    listTrash: vi.fn(async () => [...store.trash]),
    emptyTrash: vi.fn(async () => {
      const purged = store.trash.length;
      store.trash = [];
      return { purged, failed: [] };
    }),
  };
}

// A scripted cookie report (cookie-import-export spec 2.6): ready written cookies, then
// skipped ones with their reasons, one refused and one evicted cookie after an apply.
export function sampleCookieReport(
  state: CookieImportReport["state"],
  options: { ready?: number; mode?: CookieImportOptions["mode"] } = {},
): CookieImportReport {
  const ready = options.ready ?? 214;
  const applied = state === "written" || state === "applied";
  const entries: CookieReportEntry[] = [];
  for (let index = 0; index < ready; index += 1) {
    entries.push({ index, name: `c${index}`, domain: index % 2 === 0 ? ".shop.example.com" : ".mail.example.de", path: "/", status: applied ? "written" : "ready" });
  }
  if (applied) {
    entries[0] = { ...entries[0]!, status: "refused", reason: "EXCLUDE_INVALID_DOMAIN" };
    entries[1] = { ...entries[1]!, status: "evicted" };
  }
  const skipped: [string, string][] = [
    ["_ga", "expired"], ["_gid", "expired"], ["_fbp", "expired"], ["ab", "expired"], ["cd", "expired"], ["ef", "expired"],
    ["cart_blob", "too_large"], ["huge", "too_large"],
  ];
  skipped.forEach(([name, reason], offset) => {
    entries.push({ index: ready + offset, name, domain: "shop.example.com", path: "/", status: "skipped", reason });
  });
  const count = (status: CookieReportEntry["status"]) => entries.filter((entry) => entry.status === status).length;
  return {
    state,
    format: "json",
    mode: options.mode ?? "merge",
    entries,
    summary: {
      ready: count("ready"),
      written: count("written"),
      refused: count("refused"),
      skipped: count("skipped"),
      evicted: count("evicted"),
      warnings: [{ code: "country_mismatch", message: "107 cookies are for .de sites. The proxy last exited in US.", count: 107, country: "DE" }],
    },
  };
}

export function sampleCookieState(running: boolean, withPending = false): CookieState {
  return {
    running,
    ...(running
      ? {
          count: 214,
          domains: [
            { domain: "mail.example.com", count: 48 },
            { domain: "google.com", count: 31 },
            { domain: "shop.example.com", count: 22 },
          ],
        }
      : {}),
    pending: withPending
      ? { id: "ci-1", createdAt: "2026-11-22T23:10:00Z", format: "json", mode: "merge", ready: 214, skipped: 8 }
      : null,
    lastImport: sampleCookieReport("applied"),
  };
}

export function sampleCookieExport(): CookieExportFile {
  return {
    blob: new Blob(["[]"], { type: "application/json" }),
    filename: "Shopper-US-01-cookies-2026-11-23.json",
    count: 214,
    leftOut: { partitioned: 0, unrepresentable: 0, sameSiteLost: 0 },
  };
}

// The backups of Shopper-US-01 as the backups board draws them, newest first.
export function sampleBackups(): ProfileBackup[] {
  const row = (id: string, createdAt: string, kind: ProfileBackup["kind"], size: number): ProfileBackup => ({
    id,
    profileId: "p-shop",
    profileName: "Shopper-US-01",
    path: `/home/user/.local/share/antidetect-lw/backups/p-shop/${createdAt}.adbackup`,
    size,
    kind,
    live: false,
    createdAt,
  });
  return [
    row("b-4", "2026-11-22T03:00:00Z", "scheduled", 58_000_000),
    row("b-3", "2026-11-21T18:42:00Z", "before-restore", 57_000_000),
    row("b-2", "2026-11-21T03:00:00Z", "scheduled", 57_000_000),
    row("b-1", "2026-11-20T11:15:00Z", "manual", 55_000_000),
  ];
}

export function sampleTransferJob(part: Partial<TransferJob> = {}): TransferJob {
  return {
    id: "job-1",
    kind: "export",
    profileId: "p-pixel",
    state: "running",
    bytesDone: 0,
    bytesTotal: 143_000_000,
    path: null,
    size: null,
    error: null,
    startedAt: "2026-11-22T10:00:00Z",
    finishedAt: null,
    ...part,
  };
}

// The preview of a file whose id this machine holds, with a carried device and two shortfalls.
export function samplePreview(part: Partial<ImportPreview> = {}): ImportPreview {
  return {
    profileId: "p-shop",
    profileName: "Shopper-US-01",
    keyKind: "passphrase",
    device: {
      id: "dev-xps",
      label: "Dell XPS 15 9530",
      os: "Windows 11",
      chromeVersion: "141",
      targetChromeVersion: null,
      state: "carried",
    },
    preset: null,
    sourceOs: "Linux",
    targetOs: "Linux",
    createdAt: "2026-11-20T14:05:00Z",
    totalFileSize: 143_000_000,
    cookieCount: 1284,
    savedPasswordCount: 3,
    otherInstall: true,
    proxy: { source: "static", summary: "SOCKS5 proxy.example.net:1080, password included" },
    secretNames: ["iproyal.username", "iproyal.password"],
    clash: { state: "taken", existingName: "Shopper-US-01", running: false },
    shortfalls: ["WebGL2 MAX_TEXTURE_SIZE: claims 32768, this machine 16384"],
    engine: { archive: "141.0.7390.54", target: "141.0.7390.54", tooOld: false },
    ...part,
  };
}

// A plan over the two sample profiles that carry a warmup summary: p-pixel
// runs on schedule, p-flagged stopped on a captcha and waits for Resume.
export function sampleWarmupPlan(): WarmupPlan {
  return {
    id: "plan-1",
    createdAt: "2026-11-22T09:00:00Z",
    state: "active",
    profileIds: ["p-pixel", "p-flagged"],
    siteListIds: [],
    settings: { ...WARMUP_PLAN_DEFAULTS, window: { ...WARMUP_PLAN_DEFAULTS.window }, themes: [...WARMUP_THEMES] },
    progress: [
      { profileId: "p-pixel", done: 2, total: 5, minutes: 41, distinctHosts: 17, cookieCount: 212, lastStopReason: null, paused: false, nextAt: "2026-11-24T10:15:00Z" },
      { profileId: "p-flagged", done: 1, total: 5, minutes: 9, distinctHosts: 4, cookieCount: 38, lastStopReason: "captcha", paused: true, nextAt: null },
    ],
  };
}

export function sampleWarmupPlanDetail(): WarmupPlanDetail {
  const session = { planId: "plan-1", budgetMs: 1_200_000, cookieCount: null, startedAt: null, endedAt: null, stopReason: null, spentMs: 0, pages: 0, hosts: [] };
  return {
    ...sampleWarmupPlan(),
    sessions: [
      { ...session, id: "s-pixel-1", profileId: "p-pixel", day: 1, state: "done", dueAt: "2026-11-22T09:00:00Z", windowEndAt: "2026-11-22T22:00:00Z", spentMs: 1_250_000, pages: 14, hosts: ["www.bbc.co.uk", "www.theguardian.com"], cookieCount: 120, startedAt: "2026-11-22T09:00:05Z", endedAt: "2026-11-22T09:20:55Z" },
      { ...session, id: "s-pixel-2", profileId: "p-pixel", day: 2, state: "done", dueAt: "2026-11-23T11:40:00Z", windowEndAt: "2026-11-23T22:00:00Z", spentMs: 1_210_000, pages: 12, hosts: ["www.metoffice.gov.uk"], cookieCount: 212, startedAt: "2026-11-23T11:40:02Z", endedAt: "2026-11-23T12:00:12Z" },
      { ...session, id: "s-pixel-3", profileId: "p-pixel", day: 3, state: "due", dueAt: "2026-11-24T10:15:00Z", windowEndAt: "2026-11-24T22:00:00Z" },
      { ...session, id: "s-flagged-1", profileId: "p-flagged", day: 1, state: "done", dueAt: "2026-11-22T09:00:00Z", windowEndAt: "2026-11-22T22:00:00Z", spentMs: 540_000, pages: 5, hosts: ["www.spiegel.de"], cookieCount: 38, startedAt: "2026-11-22T09:00:04Z", endedAt: "2026-11-22T09:09:04Z" },
      { ...session, id: "s-flagged-2", profileId: "p-flagged", day: 2, state: "stopped", dueAt: "2026-11-23T10:05:00Z", windowEndAt: "2026-11-23T22:00:00Z", stopReason: "captcha", startedAt: "2026-11-23T10:05:03Z", endedAt: "2026-11-23T10:07:40Z" },
    ],
  };
}

export function sampleWarmupEvents(): WarmupEventPage {
  const base = { planId: "plan-1", sessionId: "s-flagged-2", profileId: "p-flagged", hasScreenshot: false };
  return {
    events: [
      { ...base, id: "e-1", at: "2026-11-23T10:05:03Z", kind: "session_start", host: null, path: null, detail: null },
      { ...base, id: "e-2", at: "2026-11-23T10:05:06Z", kind: "navigate", host: "www.google.de", path: "/", detail: "search engine" },
      { ...base, id: "e-3", at: "2026-11-23T10:05:12Z", kind: "cookie_banner", host: "www.google.de", path: "/", detail: "accepted" },
      { ...base, id: "e-4", at: "2026-11-23T10:05:20Z", kind: "search", host: "www.google.de", path: "/search", detail: "wetter berlin" },
      { ...base, id: "e-5", at: "2026-11-23T10:07:38Z", kind: "stop", host: "www.google.de", path: "/sorry/index", detail: "captcha", hasScreenshot: true },
      { ...base, id: "e-6", at: "2026-11-23T10:07:40Z", kind: "session_end", host: null, path: null, detail: "stopped, captcha" },
    ],
    cursor: null,
  };
}

export function sampleSiteLists(): WarmupSiteListSummary[] {
  const builtIn = (country: string, name: string, videoThemes: WarmupSiteListSummary["videoThemes"] = []): WarmupSiteListSummary => ({
    id: `builtin:${country}`,
    name,
    country,
    builtIn: true,
    themes: ["news", "reference", "shopping", "weather", "sport"],
    videoThemes,
    siteCount: 24,
    checkedAt: "2026-11-20",
    loginWalls: [],
  });
  return [
    builtIn("global", "Global", ["video"]),
    builtIn("DE", "Germany"),
    builtIn("GB", "United Kingdom"),
    builtIn("US", "United States"),
    { id: "ul-uk-news", name: "UK news", country: "GB", builtIn: false, themes: ["news"], videoThemes: [], siteCount: 3, checkedAt: null, loginWalls: [] },
    { id: "ul-de-shops", name: "German shops", country: "DE", builtIn: false, themes: ["shopping"], videoThemes: [], siteCount: 2, checkedAt: null, loginWalls: [] },
  ];
}

export function sampleSiteList(id = "ul-uk-news"): WarmupSiteList {
  const summary = sampleSiteLists().find((list) => list.id === id) ?? sampleSiteLists()[4]!;
  return {
    id: summary.id,
    name: summary.name,
    country: summary.country,
    builtIn: summary.builtIn,
    language: summary.country === "DE" ? "de" : "en",
    searchEngine: summary.builtIn ? "https://www.google.co.uk/" : null,
    searchTerms: summary.builtIn ? ["weather tomorrow", "football scores"] : [],
    sites: [
      { url: "https://www.bbc.co.uk/news", theme: "news" },
      { url: "https://www.theguardian.com/uk", theme: "news" },
      { url: "https://news.sky.com/", theme: "news" },
    ],
    checkedAt: summary.checkedAt,
  };
}

// One passing verdict per profile: the exit country equals the locale country.
function passingVerdicts(body: WarmupPlanRequest): { profiles: WarmupVerdict[] } {
  return {
    profiles: body.profileIds.map((profileId) => {
      const locale = sampleProfiles().find((profile) => profile.id === profileId)?.locale ?? null;
      const country = locale === null ? null : (localeById(locale)?.country ?? null);
      return { profileId, ok: true, localeCountry: country, exitCountry: country };
    }),
  };
}

// The window synchronizer (window-synchronizer spec 2.12). An idle core with the default
// setup, and a running sync with one follower in each status.
export function idleSync(part: Partial<SyncState> = {}): SyncState {
  return {
    state: "idle",
    leader: null,
    followers: [],
    setup: { leaderId: null, followerIds: [], jitter: { minMs: 400, maxMs: 2500 }, launchDisplay: "hidden" },
    ended: null,
    passwordNoticeAt: null,
    ...part,
  };
}

export function sampleFollowers(): SyncFollower[] {
  return [
    {
      profileId: "p-second",
      name: "Shopper-US-02",
      status: "in_sync",
      reason: null,
      detail: 'Clicked button "Add to cart"',
      queued: 0,
      lagMs: 0,
      lastAction: { kind: "click", at: 1_795_000_000_000 },
      display: "hidden",
    },
    {
      profileId: "p-fourth",
      name: "Shopper-US-04",
      status: "lagging",
      reason: null,
      detail: 'Typing in "Search"',
      queued: 3,
      lagMs: 6200,
      lastAction: { kind: "text", at: 1_795_000_000_000 },
      display: "visible",
    },
    {
      profileId: "p-seller",
      name: "Seller-DE-01",
      status: "diverged",
      reason: "challenge",
      detail: null,
      queued: 0,
      lagMs: 0,
      lastAction: { kind: "click", at: 1_795_000_000_000 },
      display: "hidden",
    },
    {
      profileId: "p-fifth",
      name: "Shopper-US-05",
      status: "error",
      reason: "session_stopped",
      detail: null,
      queued: 0,
      lagMs: 0,
      lastAction: null,
      display: "hidden",
    },
  ];
}

// Two library entries: a store wallet with an update waiting and a folder entry whose next
// version needs review. Store ids are 32 letters of a to p.
export function sampleExtensions(): ExtensionSummary[] {
  const common = {
    previousVersion: null,
    reviewPermissions: null,
    manifestVersion: 3,
    minimumChromeVersion: null,
    hostPermissions: [],
    hasWebAccessibleResources: true,
    iconUrl: null,
    addedAt: "2026-11-22T10:00:00Z",
    updatedAt: "2026-11-22T10:00:00Z",
    lastCheckedAt: "2026-11-23T08:00:00Z",
    runningProfiles: 0,
  };
  return [
    {
      ...common,
      id: "nkbihfbeogaeaoehlefnkodbefgpgknn",
      name: "MetaMask",
      source: "store",
      version: "13.5.0",
      previousVersion: "13.4.2",
      availableVersion: "13.6.0",
      updateState: "update",
      minimumChromeVersion: "120",
      permissions: ["storage", "tabs"],
      contentScriptMatches: ["<all_urls>"],
      usage: { allProfiles: false, groups: [{ id: "g-shop", name: "Shopping" }], profiles: [{ id: "p-shop", name: "Shopper-US-01" }] },
      runningProfiles: 1,
    },
    {
      ...common,
      id: "hmjkmjkepdijhoojdojkdfohbdgmmhki",
      name: "Ops order helper",
      source: "folder",
      version: "1.3.0",
      availableVersion: "1.4.0",
      reviewPermissions: ["https://orders.example.com/*"],
      updateState: "needs_review",
      permissions: ["storage"],
      contentScriptMatches: ["https://orders.example.com/*"],
      hasWebAccessibleResources: false,
      usage: { allProfiles: false, groups: [], profiles: [] },
    },
  ];
}

// The managed settings of an extension with no storage.managed_schema (extension-settings 2.8).
export function sampleManagedSettings(overrides: Partial<ExtensionManagedSettings> = {}): ExtensionManagedSettings {
  return { extensionId: "nkbihfbeogaeaoehlefnkodbefgpgknn", schema: null, defaults: {}, user: null, effective: {}, ...overrides };
}

export function sampleLibrary(): ExtensionLibrary {
  return { extensions: sampleExtensions(), sharedSetWarnings: [] };
}

// Four popular entries, one per category. MetaMask is also in sampleExtensions.
export function samplePopular(): PopularStoreListing[] {
  const common = { rating: null, ratingCount: null, installed: false };
  return [
    {
      ...common,
      id: "nkbihfbeogaeaoehlefnkodbefgpgknn",
      name: "MetaMask",
      description: "The world's most trusted crypto wallet",
      category: "wallets",
      users: 12000000,
      installed: true,
    },
    {
      ...common,
      id: "nngceckbapebfimnlniiiahkandclblb",
      name: "Bitwarden Password Manager",
      description: "At home, at work or on the go, Bitwarden secures all your passwords",
      category: "passwords",
      users: 5000000,
    },
    {
      ...common,
      id: "ddkjiahejlhfcafbddmgiahcphecmpfh",
      name: "uBlock Origin Lite",
      description: "An efficient content blocker. Blocks ads, trackers and more",
      category: "privacy",
      users: 9000000,
    },
    {
      ...common,
      id: "eimadpbcbfnmbkopoojfekhnkhdbieeh",
      name: "Dark Reader",
      description: "Dark mode for every website. Take care of your eyes",
      category: "tools",
      users: null,
    },
  ];
}

export function sampleStoreResults(): StoreListing[] {
  return [
    {
      id: "bfnaelmomeimhlpmgjnjophhpkkoljpa",
      name: "Phantom",
      description: "A crypto wallet reimagined for DeFi and NFTs",
      users: 3000000,
      rating: 4.6,
      ratingCount: 9100,
      installed: false,
    },
    {
      id: "nkbihfbeogaeaoehlefnkodbefgpgknn",
      name: "MetaMask",
      description: "The world's most trusted crypto wallet",
      users: null,
      rating: 2.8,
      ratingCount: 4300,
      installed: true,
    },
  ];
}

export function sampleStaged(overrides: Partial<StagedExtension> = {}): StagedExtension {
  return {
    stageId: "stage-1",
    source: "store",
    id: "ddkjiahejlhfcafbddmgiahcphecmpfh",
    name: "uBlock Origin Lite",
    version: "2025.1102.1500",
    manifestVersion: 3,
    minimumChromeVersion: "122",
    permissions: ["declarativeNetRequest", "storage"],
    hostPermissions: [],
    reach: { allSites: true, contentScriptMatches: ["<all_urls>"], hostPermissions: [], webAccessibleResources: false },
    warnings: [],
    risks: [],
    refusal: null,
    replacesId: null,
    ...overrides,
  };
}

export function sampleProfileExtensions(overrides: Partial<ProfileExtensions> = {}): ProfileExtensions {
  return {
    profileId: "p-shop",
    groupId: "g-shop",
    mobile: false,
    running: false,
    hideExtensions: true,
    launchSet: [
      { id: "nkbihfbeogaeaoehlefnkodbefgpgknn", name: "MetaMask", version: "13.5.0", source: "store", origin: "group" },
    ],
    entries: [
      {
        id: "nkbihfbeogaeaoehlefnkodbefgpgknn",
        name: "MetaMask",
        version: "13.5.0",
        source: "store",
        state: "inherit",
        fromGroup: true,
        fromAllProfiles: false,
        effective: true,
        purgePending: false,
        dataRemovedAt: null,
        minimumChromeVersion: "120",
      },
      {
        id: "hmjkmjkepdijhoojdojkdfohbdgmmhki",
        name: "Ops order helper",
        version: "1.3.0",
        source: "folder",
        state: "inherit",
        fromGroup: false,
        fromAllProfiles: false,
        effective: false,
        purgePending: false,
        dataRemovedAt: null,
        minimumChromeVersion: null,
      },
    ],
    sharedSetWarning: null,
    ...overrides,
  };
}

export function runningSync(part: Partial<SyncState> = {}): SyncState {
  return {
    state: "running",
    leader: { profileId: "p-shop", name: "Shopper-US-01" },
    followers: sampleFollowers(),
    setup: {
      leaderId: "p-shop",
      followerIds: sampleFollowers().map((follower) => follower.profileId),
      jitter: { minMs: 400, maxMs: 2500 },
      launchDisplay: "hidden",
    },
    ended: null,
    passwordNoticeAt: null,
    ...part,
  };
}

export function sampleRestoreReport(onClash: ClashChoice | null = "copy", part: Partial<RestoreReport> = {}): RestoreReport {
  const copy = onClash === "copy";
  const restoredName = copy ? "Shopper-US-01 (restored)" : "Shopper-US-01";
  const restoredId = copy ? "p-restored" : "p-shop";
  return {
    ...samplePreview(),
    restoredId,
    restoredName,
    onClash,
    safetyBackupId: onClash === "replace" ? "b-safety" : null,
    cookiesQueued: 1284,
    secretsWritten: ["iproyal.password"],
    secretsKept: ["iproyal.username"],
    passwordsLeftBehind: 3,
    profile: { ...sampleProfiles()[0]!, id: restoredId, name: restoredName, tileStatus: "idle", display: null },
    ...part,
  };
}

// The transfer state the fake client serves. A test seeds it through makeFakeClient and reads it
// back after an action, such as the backups left after a delete.
export interface FakeTransferState {
  backups: ProfileBackup[];
  jobs: Map<string, TransferJob>;
  recoveryKey: string;
}

export function fakeTransferState(part: Partial<FakeTransferState> = {}): FakeTransferState {
  return {
    backups: sampleBackups(),
    jobs: new Map(),
    recoveryKey: "YYYY-YYYY-YYYY-YYYY-YYYY-YYYY-YYYY-YYYY-YYYY-YYYY-YYYY-YYYY-YYYY",
    ...part,
  };
}

// A job the fake starts reads running at half on its first poll, then done.
function startJob(state: FakeTransferState, kind: TransferJob["kind"], profileId: string): TransferJob {
  const job = sampleTransferJob({ id: `job-${state.jobs.size + 1}`, kind, profileId });
  state.jobs.set(job.id, job);
  return job;
}

function advanceJob(state: FakeTransferState, id: string): TransferJob {
  const job = state.jobs.get(id);
  if (job === undefined) throw new CoreApiError(404, `transfer job ${id} not found`, "not_found");
  const next: TransferJob =
    job.bytesDone === 0
      ? { ...job, bytesDone: job.bytesTotal / 2 }
      : { ...job, state: "done", bytesDone: job.bytesTotal, path: jobPath(job), size: 58_000_000, finishedAt: "2026-11-22T10:01:00Z" };
  state.jobs.set(id, next);
  return next;
}

function jobPath(job: TransferJob): string {
  return job.kind === "backup"
    ? `/home/user/.local/share/antidetect-lw/backups/${job.profileId}/2026-11-22T10-00-00Z.adbackup`
    : "/home/user/Downloads/pixel-7-uk-03-2026-11-22.adprofile";
}

function newestFirst(rows: ProfileBackup[]): ProfileBackup[] {
  return [...rows].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

// The sync routes over one in-memory SyncState, so a poll after a control reads what the
// control wrote.
export function fakeSyncCore(initial: SyncState = idleSync()): Pick<
  CoreClient,
  | "getSync"
  | "startSync"
  | "pauseSync"
  | "resumeSync"
  | "stopSync"
  | "addSyncFollower"
  | "dropSyncFollower"
  | "resyncSyncFollower"
  | "resumeSyncFollower"
> {
  let current = initial;
  const write = (next: () => SyncState) =>
    vi.fn(async () => {
      current = next();
      return current;
    });
  return {
    getSync: vi.fn(async () => current),
    startSync: write(() => runningSync()),
    pauseSync: write(() => ({ ...current, state: "paused" })),
    resumeSync: write(() => ({ ...current, state: "running" })),
    stopSync: write(() => idleSync({ setup: current.setup, ended: { reason: "stopped", at: "2026-11-23T10:00:00Z" } })),
    addSyncFollower: write(() => current),
    dropSyncFollower: write(() => current),
    resyncSyncFollower: write(() => current),
    resumeSyncFollower: write(() => current),
  };
}

export function makeFakeClient(
  overrides: Partial<CoreClient> = {},
  transfer: FakeTransferState = fakeTransferState(),
): CoreClient {
  const store: FakeStore = {
    profiles: sampleProfiles(),
    trash: sampleTrash(),
    tags: sampleTags(),
    statuses: sampleStatuses(),
  };
  const groups = sampleGroups();
  const base: CoreClient = {
    listProfiles: vi.fn(async (query?: ProfileListQuery) => fakeQuery(store.profiles, statusRecords(store), query)),
    profileFacets: vi.fn(async () => fakeFacets(store.profiles, store.trash.length)),
    ...organisationMethods(store),
    ...trashMethods(store),
    getProfile: vi.fn(async (id: string) => profileDetail(id)),
    createProfile: vi.fn(async () => sampleProfiles()[0]!),
    updateProfile: vi.fn(async (id: string) => profileDetail(id) as unknown as ProfileSummary),
    cloneProfile: vi.fn(async () => sampleProfiles()[0]!),
    launchProfile: vi.fn(async () => ({ sessionId: "fake-session-1", display: "visible" as const, warnings: [], cdp: null })),
    stopProfile: vi.fn(async () => ({ ...sampleProfiles()[0]!, tileStatus: "idle" as const, display: null, cdp: null })),
    showProfile: vi.fn(async () => ({
      sessionId: "fake-session-2",
      display: "visible" as const,
      warnings: [],
      cdp: null,
      restarted: false,
    })),
    hideProfile: vi.fn(async (id: string) => ({ id, display: "hidden" as const })),
    exportProfile: vi.fn(async (id: string) => startJob(transfer, "export", id)),
    getExportSize: vi.fn(async () => 143_000_000),
    getTransferJob: vi.fn(async (id: string) => advanceJob(transfer, id)),
    previewImport: vi.fn(async () => samplePreview()),
    importProfile: vi.fn(async (_file: File, _credentials, onClash?: ClashChoice) => sampleRestoreReport(onClash ?? null)),
    backUpProfile: vi.fn(async (id: string) => startJob(transfer, "backup", id)),
    listBackups: vi.fn(async (profileId?: string) =>
      newestFirst(transfer.backups.filter((row) => profileId === undefined || row.profileId === profileId)),
    ),
    getBackupPreview: vi.fn(async (id: string) => {
      const row = transfer.backups.find((entry) => entry.id === id);
      if (row === undefined) throw new CoreApiError(404, `backup ${id} not found`, "not_found");
      return samplePreview({ profileId: row.profileId, profileName: row.profileName, keyKind: "backup", otherInstall: false });
    }),
    restoreBackup: vi.fn(async (_id: string, onClash: ClashChoice) => sampleRestoreReport(onClash)),
    deleteBackup: vi.fn(async (id: string) => {
      transfer.backups = transfer.backups.filter((row) => row.id !== id);
    }),
    getRecoveryKey: vi.fn(async () => transfer.recoveryKey),
    importCookies: vi.fn(async (id: string, _file: Blob, options: CookieImportOptions) => {
      if (options.dryRun) return sampleCookieReport("preview", { mode: options.mode });
      const running = sampleProfiles().find((profile) => profile.id === id)?.tileStatus === "running";
      return sampleCookieReport(running ? "written" : "pending", { mode: options.mode });
    }),
    exportCookies: vi.fn(async () => sampleCookieExport()),
    getCookieState: vi.fn(async (id: string) =>
      sampleCookieState(sampleProfiles().find((profile) => profile.id === id)?.tileStatus === "running"),
    ),
    cancelPendingCookieImport: vi.fn(async () => undefined),
    clearCookies: vi.fn(async () => undefined),
    listGroups: vi.fn(async () => groups.map((group) => ({ ...group }))),
    createGroup: vi.fn(async (name: string) => {
      const group: GroupRecord = { id: `g-${name}`, name, color: null, isDefault: false };
      groups.push(group);
      return { ...group };
    }),
    deleteGroup: vi.fn(async (id: string) => {
      const index = groups.findIndex((group) => group.id === id);
      if (index < 0) throw new Error(`no group ${id}`);
      groups.splice(index, 1);
    }),
    setGroupDefault: vi.fn(async (id: string, isDefault: boolean) => {
      if (isDefault) for (const group of groups) group.isDefault = false;
      const target = groups.find((group) => group.id === id);
      if (target === undefined) throw new Error(`no group ${id}`);
      target.isDefault = isDefault;
      return { ...target };
    }),
    renameGroup: vi.fn(async (id: string, name: string) => {
      const target = groups.find((group) => group.id === id);
      if (target === undefined) throw new Error(`no group ${id}`);
      target.name = name;
      return { ...target };
    }),
    listDevices: vi.fn(async () => sampleDevices()),
    getDevice: vi.fn(async (id: string) => deviceDetail(id)),
    listPresets: vi.fn(async () => samplePresets()),
    checkProxy: vi.fn(async () => sampleCheck()),
    checkProfileProxy: vi.fn(async () => sampleCheck()),
    saveProviderKey: vi.fn(async () => undefined),
    listProviderKeys: vi.fn(async () => sampleProviderKeys()),
    getProviderKeyValue: vi.fn(async (provider: string) => fakeSecretValue(`proxy-provider/${provider}/api-key`)),
    deleteProviderKey: vi.fn(async () => undefined),
    importProviderEndpoints: vi.fn(
      async (): Promise<ProviderEndpoint[]> => [
        { provider: "iproyal", type: "SOCKS5", host: "us.iproyal.com", port: 12321, username: "pool" },
      ],
    ),
    getProxyLease: vi.fn(async (): Promise<LeaseDto | null> => sampleLease()),
    renewProxyLease: vi.fn(async () => ({ ...sampleLease(), exitIp: "203.0.113.4", renewals: 4, lastFault: "manual" })),
    listProxyEvents: vi.fn(async () => sampleLeaseEvents()),
    listProxyScripts: vi.fn(async () => sampleScripts()),
    getProxyScript: vi.fn(async (id: string) => sampleScripts().find((script) => script.id === id) ?? sampleScripts()[0]!),
    createProxyScript: vi.fn(async (input) => ({ ...sampleScripts()[0]!, id: "s-new", name: input.name ?? "Untitled script", source: input.source })),
    updateProxyScript: vi.fn(async (id: string, input) => ({ ...sampleScripts().find((script) => script.id === id)!, ...input })),
    deleteProxyScript: vi.fn(async () => undefined),
    duplicateProxyScript: vi.fn(async (id: string) => {
      const original = sampleScripts().find((script) => script.id === id)!;
      return { ...original, id: "s-copy", name: `${original.name} (copy)`, builtin: false, version: null };
    }),
    testProxyScript: vi.fn(async () => sampleScriptTest()),
    listProxyCountries: vi.fn(async () => ({ countries: ["DE", "GB", "US"], note: null })),
    listProxySecrets: vi.fn(async () => sampleSecrets()),
    setProxySecret: vi.fn(async () => undefined),
    deleteProxySecret: vi.fn(async () => undefined),
    getProxySecretValue: vi.fn(async (name: string) => fakeSecretValue(name)),
    listProxyAccounts: vi.fn(async () => sampleAccounts()),
    createProxyAccount: vi.fn(async (input) => ({
      id: `acc-${input.slug}`,
      provider: input.provider,
      slug: input.slug,
      label: input.label,
      builtin: false,
      profileCount: 0,
      secrets: (input.provider === "webshare" ? ["apiKey"] : ["username", "password", "apiToken"]).map((field) => ({
        name: `${input.provider}.${input.slug}.${field}`,
        set: false,
      })),
      assignment: "random" as const,
      maxProfilesPerAddress: 1,
      onFault: "next" as const,
      launchRecovery: null,
    })),
    renameProxyAccount: vi.fn(async (id: string, label: string) => ({ ...sampleAccounts().find((account) => account.id === id)!, label })),
    updateProxyAccount: vi.fn(async (id: string, patch: ProxyAccountPatch) => ({ ...sampleAccounts().find((account) => account.id === id)!, ...patch })),
    deleteProxyAccount: vi.fn(async () => undefined),
    getProxyPool: vi.fn(async (id: string) => samplePool(id)),
    ...fakeProxyRuleCore(),
    runSelfTest: vi.fn(async (id: string) => sampleSelfTest(id)),
    getLatestSelfTest: vi.fn(async (id: string) => sampleSelfTest(id)),
    getHealth: vi.fn(async () => sampleHealth()),
    getSettings: vi.fn(async () => sampleSettings()),
    updateSettings: vi.fn(async (patch) => ({ ...sampleSettings(), ...patch })),
    ...fakeSolverCore(),
    getMachineChecks: vi.fn(async () => sampleMachineChecks()),
    listEngines: vi.fn(async () => sampleEngines()),
    rescanEngines: vi.fn(async () => undefined),
    removeEngine: vi.fn(async () => undefined),
    restoreEngineSnapshot: vi.fn(async () => ({
      version: "156.0.8078.79",
      major: 156,
      restoredFrom: "/data/engine-snapshots/p-shop/156.0.8078.79",
      replacedPath: "/data/engine-snapshots/p-shop/156.0.8078.79.replaced",
    })),
    listExtensions: vi.fn(async () => sampleLibrary()),
    stageExtensionFromStore: vi.fn(async () => sampleStaged()),
    stageExtensionFromCrx: vi.fn(async () => sampleStaged({ source: "crx" })),
    stageExtensionFromFolder: vi.fn(async () => sampleStaged({ source: "folder" })),
    commitStagedExtension: vi.fn(async () => ({
      ...sampleExtensions()[0]!,
      id: "ddkjiahejlhfcafbddmgiahcphecmpfh",
      name: "uBlock Origin Lite",
      version: "2025.1102.1500",
      liveLoad: [],
    })),
    cancelStagedExtension: vi.fn(async () => undefined),
    stagedExtensionIconUrl: vi.fn((stageId: string) => `/api/extensions/stage/${stageId}/icon`),
    listPopularExtensions: vi.fn(async () => samplePopular()),
    searchStore: vi.fn(async () => sampleStoreResults()),
    storeIconUrl: vi.fn((id: string) => `/api/store/icon/${id}`),
    checkExtensionUpdates: vi.fn(async () => sampleLibrary()),
    checkExtensionUpdate: vi.fn(async (id: string) => sampleExtensions().find((entry) => entry.id === id)!),
    applyExtensionUpdate: vi.fn(async (id: string) => {
      const entry = sampleExtensions().find((row) => row.id === id)!;
      return { ...entry, version: entry.availableVersion ?? entry.version, previousVersion: entry.version };
    }),
    rollbackExtension: vi.fn(async (id: string) => sampleExtensions().find((entry) => entry.id === id)!),
    replaceExtension: vi.fn(async (id: string) => sampleStaged({ source: "folder", id, replacesId: id })),
    setExtensionGroups: vi.fn(async (id: string) => sampleExtensions().find((entry) => entry.id === id)!),
    removeExtension: vi.fn(async () => undefined),
    getExtensionManagedSettings: vi.fn(async (id: string) => sampleManagedSettings({ extensionId: id })),
    setExtensionManagedSettings: vi.fn(async (id: string, settings: Record<string, unknown> | null) =>
      sampleManagedSettings({ extensionId: id, user: settings, liveApply: [] }),
    ),
    extensionIconUrl: vi.fn((id: string) => `/api/extensions/${id}/icon`),
    getProfileExtensions: vi.fn(async (profileId: string) => sampleProfileExtensions({ profileId })),
    setProfileExtensionState: vi.fn(async (profileId: string) => sampleProfileExtensions({ profileId })),
    removeProfileExtensionData: vi.fn(async (profileId: string) => sampleProfileExtensions({ profileId })),
    listWarmupSiteLists: vi.fn(async () => sampleSiteLists()),
    getWarmupSiteList: vi.fn(async (id: string) => sampleSiteList(id)),
    createWarmupSiteList: vi.fn(async (input) => ({ ...sampleSiteList(), ...input, id: "ul-new", builtIn: false, searchTerms: input.searchTerms ?? [] })),
    updateWarmupSiteList: vi.fn(async (id: string, input) => ({ ...sampleSiteList(id), ...input, searchTerms: input.searchTerms ?? [] })),
    deleteWarmupSiteList: vi.fn(async () => undefined),
    checkWarmup: vi.fn(async (body: WarmupPlanRequest) => passingVerdicts(body)),
    createWarmupPlan: vi.fn(async (body: WarmupPlanRequest) => ({ ...sampleWarmupPlan(), id: "plan-new", profileIds: body.profileIds })),
    listWarmupPlans: vi.fn(async () => [sampleWarmupPlan()]),
    getWarmupPlan: vi.fn(async () => sampleWarmupPlanDetail()),
    pauseWarmupPlan: vi.fn(async () => sampleWarmupPlan()),
    resumeWarmupPlan: vi.fn(async () => sampleWarmupPlan()),
    stopWarmupPlan: vi.fn(async () => ({ ...sampleWarmupPlan(), state: "stopped" as const })),
    listWarmupEvents: vi.fn(async () => sampleWarmupEvents()),
    warmupScreenshotUrl: vi.fn((eventId: string) => `/api/warmup/events/${eventId}/screenshot`),
    focusProfile: vi.fn(async (id: string) => ({ id, display: "visible" as const })),
    raiseProfile: vi.fn(async (id: string) => ({ id, raised: true })),
    ...fakeSyncCore(),
    syncPictureUrl: vi.fn((profileId: string, stamp: number) => `/api/sync/followers/${profileId}/picture?t=${stamp}`),
    arrangeSync: vi.fn(async () => ({ positioned: 3, sized: 3, notice: null })),
    previewSyncText: vi.fn(async (text: string) => [
      { profileId: "p-shop", name: "Shopper-US-01", text: text.replace(/\{([^|}]*)\|[^}]*\}/g, "$1") },
      { profileId: "p-second", name: "Shopper-US-02", text: text.replace(/\{[^|}]*\|([^}]*)\}/g, "$1") },
    ]),
    sendSyncText: vi.fn(async (variants: { profileId: string; text: string }[]) =>
      variants.map((variant) => ({ profileId: variant.profileId, ok: true })),
    ),
    startBatch: vi.fn(async (request) => sampleBatch({ id: "b-new", action: request.action, params: request.params ?? {} })),
    getBatch: vi.fn(async (id: string) => sampleBatch({ id })),
    listBatches: vi.fn(async (): Promise<BatchDto[]> => []),
    cancelBatch: vi.fn(async (id: string) => sampleBatch({ id, state: "cancelling" })),
    stopAll: vi.fn(async () => ({ batchId: "b-stop-all", saved: 1 })),
    restoreSet: vi.fn(async (): Promise<RestoreSet | null> => null),
    launchRestoreSet: vi.fn(async () => ({ batchId: "b-restore" })),
    discardRestoreSet: vi.fn(async () => undefined),
    previewCsv: vi.fn(async (): Promise<CsvPreview> => ({ rows: [] })),
    getProfileBar: vi.fn(async () => sampleProfileBar()),
    switchProfileBarTab: vi.fn(async (id: string) => sampleProfileBar({ activeId: id })),
    stepProfileBar: vi.fn(async () => sampleProfileBar()),
    removeProfileBarTab: vi.fn(async (id: string) =>
      sampleProfileBar({ tabs: sampleProfileBar().tabs.filter((tab) => tab.id !== id) }),
    ),
    moveProfileBarTab: vi.fn(async () => sampleProfileBar()),
    dismissProfileBarNotice: vi.fn(async () => sampleProfileBar()),
    ...teamMethods(),
  };
  return { ...base, ...overrides };
}

// The kinds of each chain entry, keyed by solverEntryKey (puzzle mode spec 2.3).
const SOLVER_KINDS_OF: Record<string, SolverKind[]> = {
  "builtin:puzzle": ["turnstile", "cloudflare-challenge", "recaptcha-v2"],
  "claude-vision:puzzle": ["recaptcha-v2", "hcaptcha"],
  "openai-vision:puzzle": ["recaptcha-v2", "hcaptcha"],
  "capsolver:puzzle": ["recaptcha-v2"],
  "2captcha:puzzle": ["recaptcha-v2", "hcaptcha"],
  "anticaptcha:puzzle": ["recaptcha-v2", "hcaptcha"],
  "capsolver:token": ["turnstile", "cloudflare-challenge", "recaptcha-v2", "image-text"],
  "capzy:token": ["turnstile", "cloudflare-challenge", "recaptcha-v2", "image-text"],
  "2captcha:token": ["turnstile", "recaptcha-v2", "arkose", "image-text"],
  "anticaptcha:token": ["turnstile", "recaptcha-v2", "arkose", "image-text"],
};

export interface FakeSolverState {
  settings: SolverSettings;
  // Providers with a key; the fake never keeps the value.
  keys: Set<ProviderId>;
  balances: Partial<Record<ProviderId, number>>;
  noEndpointProfileIds: string[];
  events: SolverEvent[];
}

// A demo state of the Solvers screen: solving on, CapSolver with a key and a balance.
export function fakeSolverState(part: Partial<FakeSolverState> = {}): FakeSolverState {
  return {
    settings: defaultSolverSettings(),
    keys: new Set<ProviderId>(["capsolver"]),
    balances: { capsolver: 10 },
    noEndpointProfileIds: [],
    events: sampleSolverEvents(),
    ...part,
  };
}

export function sampleSolverEvents(): SolverEvent[] {
  const row = (id: number, part: Partial<SolverEvent>): SolverEvent => ({
    id,
    profileId: "p-shop",
    tabId: "t1",
    at: "2026-01-15T10:32:08Z",
    host: "shop.example.com",
    kind: "image-text",
    solverId: "capsolver",
    mode: "token",
    attempt: 1,
    outcome: "solved",
    errorCode: null,
    durationMs: 12_000,
    costCents: 0.6,
    ...part,
  });
  return [
    row(6, {}),
    row(5, { profileId: "p-pixel", at: "2026-01-15T10:05:00Z", host: "chat.example.com", kind: "hcaptcha", solverId: null, mode: null, attempt: 0, outcome: "no-solver", durationMs: 0, costCents: 0 }),
    row(4, { at: "2026-01-15T09:50:00Z", host: "demo.example.com", kind: "turnstile", solverId: "builtin", mode: "puzzle", durationMs: 3_100, costCents: 0 }),
    row(3, { profileId: "p-pixel", at: "2026-01-15T09:45:00Z", host: "forms.example.com", kind: "recaptcha-v2", attempt: 2, durationMs: 40_000, costCents: 0.4 }),
    row(2, { profileId: "p-pixel", at: "2026-01-15T09:40:00Z", host: "forms.example.com", kind: "recaptcha-v2", outcome: "failed", errorCode: "ERROR_TASK_TIMEOUT", durationMs: 120_000, costCents: 0 }),
  ];
}

function solverView(state: FakeSolverState, { id, mode, enabled }: SolverChainEntry): SolverView {
  const paid = id !== "builtin";
  const balance = paid ? state.balances[id] : undefined;
  return {
    id,
    mode,
    label: SOLVER_LABELS[id],
    paid,
    kinds: SOLVER_KINDS_OF[solverEntryKey({ id, mode })]!,
    enabled,
    keySet: paid && state.keys.has(id),
    lastBalance: balance === undefined ? null : { amount: balance, currency: "USD", checkedAt: "2026-01-15T10:00:00Z" },
    unavailable: null,
  };
}

export function solversView(state: FakeSolverState): SolversResponse {
  return {
    settings: structuredClone(state.settings),
    solvers: state.settings.chain.map((entry) => solverView(state, entry)),
    noEndpointProfileIds: [...state.noEndpointProfileIds],
  };
}

function solverEvents(state: FakeSolverState, limit: number): SolverEventsResponse {
  const paid = state.events.filter((event) => event.solverId !== null && event.solverId !== "builtin" && event.outcome === "solved");
  return {
    events: state.events.slice(0, limit),
    today: {
      solved: state.events.filter((event) => event.outcome === "solved").length,
      failed: state.events.filter((event) => event.outcome === "failed").length,
      paid: paid.length,
      costCents: paid.reduce((sum, event) => sum + event.costCents, 0),
      paidCap: state.settings.paidSolvesPerDay,
    },
  };
}

// The solver routes over one in-memory state, so a test saves a setting and reads it back.
// A patch goes through the contracts validator, so a value out of range answers 400 the way
// the core does.
export function fakeSolverCore(
  state: FakeSolverState = fakeSolverState(),
): Pick<CoreClient, "getSolvers" | "updateSolverSettings" | "setSolverKey" | "deleteSolverKey" | "testSolver" | "listSolverEvents"> {
  return {
    getSolvers: vi.fn(async () => solversView(state)),
    updateSolverSettings: vi.fn(async (patch: Partial<SolverSettings>) => {
      const merged = mergeSolverSettings(state.settings, patch);
      if (!merged.ok) throw new CoreApiError(400, merged.message, "invalid_solver_setting", { field: merged.field });
      state.settings = merged.settings;
      return solversView(state);
    }),
    setSolverKey: vi.fn(async (provider: ProviderId) => {
      state.keys.add(provider);
    }),
    deleteSolverKey: vi.fn(async (provider: ProviderId) => {
      state.keys.delete(provider);
    }),
    testSolver: vi.fn(async (provider: ProviderId) => {
      const amount = state.balances[provider];
      if (!state.keys.has(provider)) {
        return { ok: false as const, errorCode: "ERROR_KEY_DENIED_ACCESS", message: "The key is not valid." };
      }
      // A key with no balance stands for a model vendor, which answers balance null (vision spec D7).
      if (amount === undefined) return { ok: true as const, balance: null };
      return { ok: true as const, balance: { amount, currency: "USD", checkedAt: "2026-01-15T10:40:00Z" } };
    }),
    listSolverEvents: vi.fn(async (query?: { limit?: number }) => solverEvents(state, query?.limit ?? 50)),
  };
}

// The team methods of a core with no team: GET /api/team answers the state off, and every
// other team route answers empty data. A team test overrides them with tests/team/teamFixtures.ts.
function teamMethods(): Pick<
  CoreClient,
  | "getTeamStatus" | "connectTeam" | "setupTeam" | "joinTeam" | "signInTeam" | "signOutTeam" | "recoverTeam"
  | "listTeamMembers" | "updateTeamMember" | "removeTeamMember" | "setTeamMemberGrants" | "createTeamInvite"
  | "listTeamGroups" | "createTeamGroup" | "listTeamMachines" | "approveTeamMachine" | "revokeTeamMachine"
  | "listAgentTokens" | "createAgentToken" | "revokeAgentToken" | "shareProfile" | "takeoverProfile"
  | "resolveSyncConflict" | "listRevisions" | "restoreRevision" | "checkoutProfile" | "checkinProfile"
  | "cancelCheckout" | "listActivity" | "activityCsvUrl"
> {
  const profile = async () => sampleProfiles()[0]!;
  const machine = async (id: string) => ({
    id,
    userId: "u-owner",
    userEmail: "owner@example.com",
    name: "machine",
    os: "linux",
    publicKey: "",
    approvedAt: "2026-11-22T10:00:00Z",
    revokedAt: null,
    lastSeenAt: null,
  });
  return {
    getTeamStatus: vi.fn(async () => TEAM_OFF),
    connectTeam: vi.fn(async (serverUrl: string) => ({ ...TEAM_OFF, state: "signed_out" as const, serverUrl })),
    setupTeam: vi.fn(async () => ({ recoveryCode: "", status: TEAM_OFF })),
    joinTeam: vi.fn(async () => TEAM_OFF),
    signInTeam: vi.fn(async () => TEAM_OFF),
    signOutTeam: vi.fn(async () => TEAM_OFF),
    recoverTeam: vi.fn(async () => ({ groups: 0, status: TEAM_OFF })),
    listTeamMembers: vi.fn(async () => []),
    updateTeamMember: vi.fn(async (id: string, patch) => ({ id, email: "", role: patch.role ?? "member", disabledAt: null, grants: [] })),
    removeTeamMember: vi.fn(async () => undefined),
    setTeamMemberGrants: vi.fn(async (id: string, grants) => ({ id, email: "", role: "member" as const, disabledAt: null, grants })),
    createTeamInvite: vi.fn(async () => ({ code: "INVITE-CODE", expiresAt: "2026-11-30T10:00:00Z" })),
    listTeamGroups: vi.fn(async () => []),
    createTeamGroup: vi.fn(async (name: string) => ({ id: `tg-${name}`, name, isDefault: false, keyVersion: 1, rotationDue: false })),
    listTeamMachines: vi.fn(async () => []),
    approveTeamMachine: vi.fn(machine),
    revokeTeamMachine: vi.fn(machine),
    listAgentTokens: vi.fn(async () => []),
    createAgentToken: vi.fn(async (request) => ({
      token: "avp_tok1_xxxx",
      record: { id: "tok1", name: request.name, roleCap: request.roleCap, groupIds: request.groupIds, expiresAt: "2027-02-20T00:00:00Z", revokedAt: null, lastUsedAt: null },
    })),
    revokeAgentToken: vi.fn(async () => undefined),
    shareProfile: vi.fn(profile),
    takeoverProfile: vi.fn(profile),
    resolveSyncConflict: vi.fn(profile),
    listRevisions: vi.fn(async () => []),
    restoreRevision: vi.fn(profile),
    checkoutProfile: vi.fn(profile),
    checkinProfile: vi.fn(profile),
    cancelCheckout: vi.fn(async () => undefined),
    listActivity: vi.fn(async () => ({ events: [], cursor: null })),
    activityCsvUrl: vi.fn(() => "/api/activity.csv"),
  };
}

// The core query of organisation spec 2.5 over the in-memory profiles: AND across
// parameters, OR across the values of one, a case-insensitive substring per search word.
function fakeQuery(profiles: ProfileSummary[], statuses: StatusRecord[], query: ProfileListQuery = {}): ProfileSummary[] {
  const words = (query.search ?? "").toLowerCase().split(/\s+/).filter((word) => word.length > 0);
  const rows = profiles.filter((profile) => {
    if (query.group && (profile.groupId ?? "none") !== query.group) return false;
    if (query.tag?.length && !profile.tags.some((tag) => query.tag!.includes(tag.id))) return false;
    if (query.status?.length && !query.status.includes(profile.status)) return false;
    if (query.running && profile.tileStatus !== "running" && profile.tileStatus !== "launching") return false;
    if (query.display && profile.display !== query.display) return false;
    if (query.formFactor && profile.device.formFactor !== query.formFactor) return false;
    if (query.country?.length && !query.country.includes(profile.exitCountry ?? "none")) return false;
    const fields = [
      profile.name,
      profile.notesPreview ?? "",
      profile.groupName ?? "",
      profile.device.os,
      `chrome ${profile.device.chromeVersion}`,
      profile.exitCountry ?? "",
      ...profile.tags.map((tag) => tag.name),
    ].map((field) => field.toLowerCase());
    return words.every((word) => fields.some((field) => field.includes(word)));
  });
  const position = new Map(statuses.map((status) => [status.id, status.position]));
  const byName = (a: ProfileSummary, b: ProfileSummary) => a.name.localeCompare(b.name);
  switch (query.sort ?? "recent") {
    case "status":
      return rows.sort((a, b) => (position.get(a.status) ?? 99) - (position.get(b.status) ?? 99) || byName(a, b));
    case "trust":
      return rows.sort((a, b) => (b.trustScore ?? -1) - (a.trustScore ?? -1) || byName(a, b));
    case "recent":
      return rows.sort((a, b) => (b.lastLaunchedAt ?? "").localeCompare(a.lastLaunchedAt ?? "") || byName(a, b));
    default:
      return rows.sort(byName);
  }
}

export function fakeFacets(profiles: ProfileSummary[], trash: number): ProfileFacets {
  const count = (keys: string[]) => {
    const counts = new Map<string, number>();
    for (const key of keys) counts.set(key, (counts.get(key) ?? 0) + 1);
    return [...counts.entries()].map(([id, value]) => ({ id, count: value }));
  };
  return {
    all: profiles.length,
    running: profiles.filter((profile) => profile.tileStatus === "running").length,
    hidden: profiles.filter((profile) => profile.display === "hidden").length,
    trash,
    groups: count(profiles.flatMap((profile) => (profile.groupId ? [profile.groupId] : []))),
    tags: count(profiles.flatMap((profile) => profile.tags.map((tag) => tag.id))),
    statuses: count(profiles.map((profile) => profile.status)),
    countries: count(profiles.flatMap((profile) => (profile.exitCountry ? [profile.exitCountry] : []))).map(
      ({ id, count: value }) => ({ code: id, count: value }),
    ),
    formFactors: {
      desktop: profiles.filter((profile) => profile.device.formFactor === "desktop").length,
      mobile: profiles.filter((profile) => profile.device.formFactor === "mobile").length,
    },
  };
}
