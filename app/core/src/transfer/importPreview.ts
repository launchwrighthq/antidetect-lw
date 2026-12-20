// What an archive holds and what this machine cannot back (profile-backup-transfer
// spec 2.7, 2.8, 2.9, 2.13). The preview resolves the device on this machine, runs
// the host fit on it, checks the engine version and the id clash, and names the
// devices that the restore must carry into transferred_devices.

import { platform } from "node:os";
import { Readable } from "node:stream";
import { normalizeRuleDomain, PROXY_RULE_KINDS, type DeviceConfig } from "@antidetect/contracts";
import type { Db } from "@antidetect/profiles";
import { ACCOUNT_SLUG_PATTERN } from "@antidetect/proxy";
import type { DeviceDb } from "../deviceDb.ts";
import { NO_SHORTFALLS } from "../deviceFit.ts";
import { unprocessable } from "../errors.ts";
import { presetConfig } from "../hardwarePresets.ts";
import { missingHostSignals } from "../storageVolume.ts";
import { ACCOUNT_LABEL_MAX, isAccountProvider, MAX_PROFILES_PER_ADDRESS } from "../proxyAccounts.ts";
import type { DeviceFitter } from "../hostCompatibility.ts";
import type { ArchivedAddressHold, ArchivedDevice, ArchivedProxy, ArchivedProxyAccount, ArchivedProxyRule, ArchiveManifest } from "./archiveManifest.ts";
import { checkEngine } from "./engineVersionCheck.ts";
import { checkArchivedExtensions } from "./extensionRestore.ts";
import { proxySummary } from "./proxyRestore.ts";
import type { ImportPreview } from "./restoreTypes.ts";

export interface PreviewContext {
  db: Db;
  deviceDb: Pick<DeviceDb, "getConfig" | "getRow">;
  installId: string;
  running: (profileId: string) => boolean;
  fitter: DeviceFitter | null;
  targetOs?: NodeJS.Platform;
  // The newest installed engine; null when none is usable.
  engine: { version: string; major: number } | null;
}

function damagedManifest(message: string): Error {
  return unprocessable(`the archive manifest ${message}`, { code: "archive_damaged" });
}

// The restore inserts an archived account row, so its fields must fit the table rules. The
// Default account carries only its settings.
function checkArchivedAccount(account: ArchivedProxyAccount | undefined): void {
  if (account === undefined) return;
  const label = typeof account.label === "string" ? account.label.trim() : "";
  const slug = String(account.slug);
  const slugValid = ACCOUNT_SLUG_PATTERN.test(slug);
  if (!isAccountProvider(account.provider) || !slugValid || label.length === 0 || label.length > ACCOUNT_LABEL_MAX) {
    throw damagedManifest("names a proxy account with no valid provider, slug or label");
  }
  const settings = account.settings;
  if (settings === undefined) return;
  const valid =
    (settings.assignment === "random" || (settings.assignment === "unique" && account.provider === "webshare")) &&
    Number.isInteger(settings.maxProfilesPerAddress) &&
    settings.maxProfilesPerAddress >= 1 &&
    settings.maxProfilesPerAddress <= MAX_PROFILES_PER_ADDRESS &&
    (settings.onFault === null || settings.onFault === "same" || settings.onFault === "next") &&
    (settings.launchRecovery === undefined || settings.launchRecovery === null || typeof settings.launchRecovery === "boolean");
  if (!valid) throw damagedManifest("names proxy account settings with no valid assignment, maxProfilesPerAddress, onFault or launchRecovery");
}

// The restore inserts the hold, so its fields must fit proxy_address_holds.
function checkArchivedHold(hold: ArchivedAddressHold | undefined): void {
  if (hold === undefined) return;
  const valid = typeof hold.host === "string" && hold.host.length > 0 && Number.isInteger(hold.port) && typeof hold.claimedAt === "string";
  if (!valid) throw damagedManifest("names an address hold with no valid host, port or claim time");
}

function checkArchivedProxy(proxy: ArchivedProxy | null | undefined): void {
  checkArchivedAccount(proxy?.account);
  checkArchivedHold(proxy?.hold);
}

// The restore inserts each rule, so its fields must fit the rule tables.
function checkArchivedRules(rules: ArchivedProxyRule[] | undefined): void {
  if (rules === undefined) return;
  if (!Array.isArray(rules)) throw damagedManifest("holds proxy rules that are not a list");
  const ids = new Set<string>();
  const seen = new Set<string>();
  for (const rule of rules) {
    const domains = Array.isArray(rule?.domains) ? rule.domains : null;
    const valid =
      domains !== null &&
      typeof rule.id === "string" &&
      rule.id !== "" &&
      !ids.has(rule.id) &&
      PROXY_RULE_KINDS.includes(rule.kind) &&
      typeof rule.proxy?.type === "string" &&
      typeof rule.proxy.host === "string" &&
      Number.isInteger(rule.proxy.port);
    if (!valid) throw damagedManifest("names a proxy rule with no valid id, kind, domains or proxy");
    ids.add(rule.id);
    for (const domain of domains) {
      const normal = typeof domain === "string" ? normalizeRuleDomain(domain) : null;
      if (!normal?.ok || normal.domain !== domain || seen.has(domain)) throw damagedManifest("names a proxy rule with a domain that is not valid or not unique");
      seen.add(domain);
    }
    checkArchivedProxy(rule.proxy);
  }
}

// The manifest sits behind authentic chunks, so a check of the fields the restore
// reads first is enough to refuse a file from a broken writer.
export function parseManifest(value: unknown): ArchiveManifest {
  const manifest = value as Partial<ArchiveManifest> | null;
  if (typeof manifest !== "object" || manifest === null) throw damagedManifest("is not an object");
  if (manifest.formatVersion !== 2) throw damagedManifest(`has format version ${String(manifest.formatVersion)}`);
  if (typeof manifest.profile?.id !== "string" || typeof manifest.profile.name !== "string") {
    throw damagedManifest("has no profile id or name");
  }
  if (typeof manifest.devices?.bound?.id !== "string" || typeof manifest.devices.bound.config !== "object") {
    throw damagedManifest("has no bound device");
  }
  if (typeof manifest.engineChromiumVersion !== "string" || typeof manifest.sourceInstallId !== "string") {
    throw damagedManifest("has no engine version or install id");
  }
  const extensions = manifest.extensions ?? null;
  checkArchivedExtensions(extensions);
  checkArchivedProxy(manifest.proxy);
  checkArchivedRules(manifest.proxyRules);
  return { ...manifest, extensions } as ArchiveManifest;
}

export function presetIdOf(manifest: ArchiveManifest): string | null {
  return manifest.devices.preset?.id ?? manifest.options.hardwarePresetId ?? null;
}

// The archived devices that resolve nowhere on this machine.
export function carriedDevices(manifest: ArchiveManifest, deviceDb: Pick<DeviceDb, "getConfig">): ArchivedDevice[] {
  const carried: ArchivedDevice[] = [];
  if (!deviceDb.getConfig(manifest.devices.bound.id)) carried.push(manifest.devices.bound);
  const preset = manifest.devices.preset;
  if (preset && !presetConfig(preset.id, deviceDb) && preset.id !== manifest.devices.bound.id) carried.push(preset);
  return carried;
}

// The archived devices that this machine holds without a storage or bluetooth block
// that the archive carries (host-signal-consistency spec 2.6, D6).
export function hostSignalFills(manifest: ArchiveManifest, deviceDb: Pick<DeviceDb, "getConfig">): ArchivedDevice[] {
  const { bound, preset } = manifest.devices;
  const lacksBlock = (device: ArchivedDevice, own: DeviceConfig | null) =>
    own !== null && Object.keys(missingHostSignals(own, device.config)).length > 0;
  const fills = lacksBlock(bound, deviceDb.getConfig(bound.id)) ? [bound] : [];
  if (preset && preset.id !== bound.id && lacksBlock(preset, presetConfig(preset.id, deviceDb))) fills.push(preset);
  return fills;
}

// The config a launch starts from on this machine: its own copy, else the archived one.
function effectiveConfig(manifest: ArchiveManifest, deviceDb: Pick<DeviceDb, "getConfig">): DeviceConfig {
  const preset = manifest.devices.preset;
  if (preset) return presetConfig(preset.id, deviceDb) ?? preset.config;
  return deviceDb.getConfig(manifest.devices.bound.id) ?? manifest.devices.bound.config;
}

function devicePreview(manifest: ArchiveManifest, deviceDb: PreviewContext["deviceDb"]): ImportPreview["device"] {
  const bound = manifest.devices.bound;
  const own = deviceDb.getRow(bound.id);
  return {
    id: bound.id,
    label: bound.label,
    os: bound.os,
    chromeVersion: bound.chromeVersion,
    targetChromeVersion: own && own.chromeVersion !== bound.chromeVersion ? own.chromeVersion : null,
    state: own ? "present" : "carried",
  };
}

function presetPreview(manifest: ArchiveManifest, deviceDb: PreviewContext["deviceDb"]): ImportPreview["preset"] {
  const preset = manifest.devices.preset;
  if (!preset) return null;
  return { id: preset.id, label: preset.label, state: presetConfig(preset.id, deviceDb) ? "present" : "carried" };
}

function clashOf(ctx: PreviewContext, profileId: string): ImportPreview["clash"] {
  const existing = ctx.db.prepare("SELECT name FROM profiles WHERE id = ?").get(profileId) as { name: string } | undefined;
  if (!existing) return { state: "free", existingName: null, running: false };
  return { state: "taken", existingName: existing.name, running: ctx.running(profileId) };
}

export function buildPreview(manifest: ArchiveManifest, ctx: PreviewContext): ImportPreview {
  const fit = ctx.fitter ? ctx.fitter(effectiveConfig(manifest, ctx.deviceDb)) : NO_SHORTFALLS;
  const engine = checkEngine(manifest.engineChromiumVersion, ctx.engine);
  return {
    profileId: manifest.profile.id,
    profileName: manifest.profile.name,
    keyKind: manifest.keyKind,
    device: devicePreview(manifest, ctx.deviceDb),
    preset: presetPreview(manifest, ctx.deviceDb),
    sourceOs: manifest.sourceOs,
    targetOs: ctx.targetOs ?? platform(),
    createdAt: manifest.createdAt,
    totalFileSize: manifest.totalFileSize,
    cookieCount: manifest.cookieCount,
    savedPasswordCount: manifest.savedPasswordCount,
    otherInstall: manifest.sourceInstallId !== ctx.installId,
    proxy: manifest.proxy ? { source: manifest.proxy.source, summary: proxySummary(manifest.proxy) } : null,
    secretNames: [...manifest.secretNames],
    clash: clashOf(ctx, manifest.profile.id),
    shortfalls: [...fit.shortfalls],
    engine,
  };
}

// A source read twice: once for the manifest, then whole for the extract. The
// bytes of the first read are kept and replayed, so a stream that cannot seek,
// such as an upload, still restores in one pass. A read the first pass left in
// flight lands in kept before the second pass pulls, so no chunk changes place.
export function replayableSource(source: Readable): { head(): Readable; whole(): Readable } {
  const upstream = source[Symbol.asyncIterator]() as AsyncIterator<Buffer>;
  const kept: Buffer[] = [];
  let inflight: Promise<IteratorResult<Buffer>> = Promise.resolve({ done: false, value: Buffer.alloc(0) });
  const pull = (): Promise<IteratorResult<Buffer>> => {
    inflight = upstream.next().then((next) => {
      if (!next.done) kept.push(next.value);
      return next;
    });
    return inflight;
  };
  return {
    head: () =>
      Readable.from(
        (async function* () {
          for (let at = 0; ; at += 1) {
            if (at >= kept.length && (await pull()).done) return;
            yield kept[at]!;
          }
        })(),
        { objectMode: false },
      ),
    whole: () =>
      Readable.from(
        (async function* () {
          try {
            await inflight;
            while (kept.length > 0) yield kept.shift()!;
            for (let next = await upstream.next(); !next.done; next = await upstream.next()) yield next.value;
          } finally {
            source.destroy();
          }
        })(),
        { objectMode: false },
      ),
  };
}
