// Join a browser profile, its bound device row, its proxy and its group into the
// UI read models (app/ui/src/api/types.ts). The daemon is the source of truth for
// these shapes, so a profile row carries its device label, proxy state and trust
// score without a second request (spec section 2.6).

import type { BrowserProfile, ProfileTag } from "@antidetect/profiles";
import type { CdpEndpoint, LaunchDisplay, ProfileOptions, ProfileTeamView, ProfileWarmupSummary, TileStatus } from "@antidetect/contracts";
import type { DeviceRow } from "./deviceDb.ts";
import type { ExtensionAutomationEngine } from "./extensionEngineGate.ts";
import {
  deviceLabelFromRow,
  deviceSummary,
  type DeviceLabel,
  type DeviceSummary,
} from "./deviceReadModel.ts";
import type { ProxyRecord, ProxyState } from "./proxyStore.ts";
import { isBehindStable } from "./engineStaleness.ts";
import type { InstalledEngine } from "./engineStore.ts";

// The engine of the profile's next launch (engine-version-updates spec 2.13).
// major is the pin, or the Latest major; null when no engine is installed.
// dataVersion is the Last Version file of the user-data-dir.
export interface ProfileEngine {
  mode: "latest" | "pinned";
  major: number | null;
  behindStable: boolean;
  dataVersion: string | null;
  snapshot: { version: string; takenAt: string } | null;
}

export interface ProfileEngineInputs {
  pin: number | null;
  // The runnable engine of the pin, or the Latest engine. null when none is installed.
  launchEngine: InstalledEngine | null;
  dataVersion: string | null;
  snapshot: ProfileEngine["snapshot"];
  today: Date;
}

export function profileEngine(inputs: ProfileEngineInputs): ProfileEngine {
  return {
    mode: inputs.pin === null ? "latest" : "pinned",
    major: inputs.pin ?? inputs.launchEngine?.major ?? null,
    behindStable: inputs.launchEngine ? isBehindStable(inputs.launchEngine.nextStableDate, inputs.today) : false,
    dataVersion: inputs.dataVersion,
    snapshot: inputs.snapshot,
  };
}
import type { TransferJob, TransferKind } from "./transfer/transferTypes.ts";

export type { ProfileTag };

export const NOTES_PREVIEW_LENGTH = 120;

export interface ProfileSummary {
  id: string;
  name: string;
  groupId: string | null;
  groupName: string | null;
  color: string | null;
  // The id of an entry of the status list (organisation spec 2.4).
  status: string;
  tags: ProfileTag[];
  // The first line of the notes, cut to NOTES_PREVIEW_LENGTH. The full notes stay in ProfileDetail.
  notesPreview: string | null;
  tileStatus: TileStatus;
  // The screen of the running session (hidden-display spec 2.5); null when none runs.
  display: LaunchDisplay | null;
  // The CDP endpoint of the running session, or null (automation-port D10).
  cdp: CdpEndpoint | null;
  // chromeVersion is the major of the next launch.
  device: DeviceLabel;
  engine: ProfileEngine;
  proxyState: ProxyState;
  // When a recovering lease tries next, else null.
  proxyNextAttemptAt: string | null;
  exitCountry: string | null;
  proxyLatencyMs: number | null;
  // The locale a launch uses (spec D41): the profile locale, else the device
  // config's own. The tile compares its country with exitCountry. Null only when
  // the bound device is gone from the device database.
  locale: string | null;
  trustScore: number | null;
  lastLaunchedAt: string | null;
  // The core deletes this profile with its data when it stops (python-client D4).
  ephemeral: boolean;
  // The run lock and sync state of a team profile; null for a local profile
  // (team-sharing spec 2.3).
  team: ProfileTeamView | null;
  // The active warm-up plan of this profile (profile-warmup spec 2.12), else null.
  warmup: ProfileWarmupSummary | null;
  // The role in the running sync (window-synchronizer spec 3.1); absent outside a sync.
  sync?: SyncRole;
  // The running transfer job that holds the profile (profile-backup-transfer
  // spec 2.10). The tile shows its chip and disables Launch.
  busyOperation: TransferKind | null;
  // The percent done of that job, or null before its size is known.
  busyProgress: number | null;
}

export type SyncRole = "leader" | "follower";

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
  status: string;
  tags: ProfileTag[];
  // Set while the profile is in the trash (organisation spec 2.7).
  deletedAt: string | null;
  deviceProfileId: string;
  // As in ProfileSummary.
  device: DeviceSummary;
  engine: ProfileEngine;
  proxy: ProxyRecord | null;
  options: ProfileOptions;
  // As in ProfileSummary.
  display: LaunchDisplay | null;
  cdp: CdpEndpoint | null;
  // The effective locale, as in ProfileSummary.
  locale: string | null;
  timezoneOverride: string | null;
  geoOverride: GeoOverride | null;
  createdAt: string;
  lastLaunchedAt: string | null;
  lastProxyCheckAt: string | null;
  trustScore: number | null;
  // As in ProfileSummary.
  warmup: ProfileWarmupSummary | null;
  // Whether the running engine has the extension automation methods
  // (extension-automation spec 2.2), null while the profile does not run.
  extensionAutomationEngine: ExtensionAutomationEngine | null;
}

// A device label for a row the device database no longer holds. The join keeps
// working, and the UI shows the stored device id with an unknown label.
function unknownLabel(deviceProfileId: string): DeviceLabel {
  return { os: deviceProfileId, osShort: "unknown", chromeVersion: "unknown", formFactor: "desktop" };
}

export interface SummaryInputs {
  profile: BrowserProfile;
  deviceRow: DeviceRow | null;
  groupName: string | null;
  tags: ProfileTag[];
  tileStatus: TileStatus;
  display: LaunchDisplay | null;
  cdp: CdpEndpoint | null;
  proxyState: ProxyState;
  // When a recovering lease tries next, else null.
  proxyNextAttemptAt: string | null;
  exitCountry: string | null;
  proxyLatencyMs: number | null;
  locale: string | null;
  engine: ProfileEngine;
  team?: ProfileTeamView | null;
  warmup: ProfileWarmupSummary | null;
  sync?: SyncRole;
  busyJob: TransferJob | null;
}

// No percent before the first archive byte: the cookie read before it takes seconds.
export function busyProgress(job: TransferJob | null): number | null {
  if (job === null || job.bytesTotal <= 0 || job.bytesDone <= 0) return null;
  return Math.min(100, Math.floor((job.bytesDone / job.bytesTotal) * 100));
}

export function notesPreview(notes: string | null | undefined): string | null {
  const line = (notes ?? "").split(/\r?\n/).find((entry) => entry.trim() !== "");
  return line === undefined ? null : line.trim().slice(0, NOTES_PREVIEW_LENGTH);
}

export function profileSummary(inputs: SummaryInputs): ProfileSummary {
  const { profile } = inputs;
  return {
    id: profile.id,
    name: profile.name,
    groupId: profile.groupId ?? null,
    groupName: inputs.groupName,
    color: profile.color ?? null,
    status: profile.status,
    tags: inputs.tags,
    notesPreview: notesPreview(profile.notes),
    tileStatus: inputs.tileStatus,
    display: inputs.display,
    cdp: inputs.cdp,
    device: inputs.deviceRow
      ? deviceLabelFromRow(inputs.deviceRow, inputs.engine.major)
      : unknownLabel(profile.deviceProfileId),
    engine: inputs.engine,
    proxyState: inputs.proxyState,
    proxyNextAttemptAt: inputs.proxyNextAttemptAt,
    exitCountry: inputs.exitCountry,
    proxyLatencyMs: inputs.proxyLatencyMs,
    locale: inputs.locale,
    trustScore: profile.lastSelfTestScore ?? null,
    lastLaunchedAt: profile.lastLaunchedAt ?? null,
    ephemeral: profile.ephemeral === true,
    team: inputs.team ?? null,
    warmup: inputs.warmup,
    ...(inputs.sync ? { sync: inputs.sync } : {}),
    busyOperation: inputs.busyJob?.kind ?? null,
    busyProgress: busyProgress(inputs.busyJob),
  };
}

export interface DetailInputs {
  profile: BrowserProfile;
  deviceRow: DeviceRow | null;
  proxy: ProxyRecord | null;
  options: ProfileOptions;
  display: LaunchDisplay | null;
  cdp: CdpEndpoint | null;
  locale: string | null;
  freshnessWindowDays: number;
  engine: ProfileEngine;
  tags: ProfileTag[];
  deletedAt: string | null;
  warmup: ProfileWarmupSummary | null;
  extensionAutomationEngine: ExtensionAutomationEngine | null;
}

// A placeholder device summary for a bound device the database no longer holds.
function unknownSummary(deviceProfileId: string): DeviceSummary {
  return {
    id: deviceProfileId,
    deviceClass: "unknown",
    os: "unknown",
    chromeVersion: "unknown",
    formFactor: "desktop",
    source: "generator",
    collectedAt: new Date(0).toISOString(),
    stale: true,
    needsVersionBump: false,
    complete: false,
  };
}

export function profileDetail(inputs: DetailInputs): ProfileDetail {
  const { profile } = inputs;
  return {
    id: profile.id,
    name: profile.name,
    groupId: profile.groupId ?? null,
    color: profile.color ?? null,
    notes: profile.notes ?? null,
    status: profile.status,
    tags: inputs.tags,
    deletedAt: inputs.deletedAt,
    deviceProfileId: profile.deviceProfileId,
    device: inputs.deviceRow
      ? deviceSummary(inputs.deviceRow, inputs.freshnessWindowDays, new Date(), inputs.engine.major)
      : unknownSummary(profile.deviceProfileId),
    engine: inputs.engine,
    proxy: inputs.proxy,
    options: inputs.options,
    display: inputs.display,
    cdp: inputs.cdp,
    locale: inputs.locale,
    timezoneOverride: profile.timezoneOverride ?? null,
    geoOverride: profile.geoOverride ?? null,
    createdAt: profile.createdAt,
    lastLaunchedAt: profile.lastLaunchedAt ?? null,
    lastProxyCheckAt: profile.lastProxyCheckAt ?? null,
    trustScore: profile.lastSelfTestScore ?? null,
    warmup: inputs.warmup,
    extensionAutomationEngine: inputs.extensionAutomationEngine,
  };
}
