// A temp app database with real profile, proxy, options and self-test stores,
// a stub device database, a stubbed proxy check, stored lease countries and an
// in-memory site list port, for the warm-up gate, runner and plan tests.

import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defaultProfileOptions, type DeviceConfig, type WarmupSiteList } from "@antidetect/contracts";
import { sampleDesktopConfig } from "@antidetect/fake-engine";
import { openDatabase, SqliteProfileStore, type Db } from "@antidetect/profiles";
import { createInMemoryKeychain } from "@antidetect/proxy";
import type { DeviceDb, DeviceRow } from "../../../src/deviceDb.ts";
import type { ProxyCheckResult } from "../../../src/dto.ts";
import { notFound } from "../../../src/errors.ts";
import type { LeaseDto } from "../../../src/leaseStore.ts";
import { ProfileOptionsStore } from "../../../src/profileOptionsStore.ts";
import { readPolicy } from "../../../src/proxySourceConfig.ts";
import { ProxyStore } from "../../../src/proxyStore.ts";
import { SelfTestStore } from "../../../src/selfTestStore.ts";
import type { GateDeps } from "../../../src/warmup/gates.ts";

export const DEVICE_ID = "dev-desktop";

export type ProxySetup = "none" | "static" | "provider";

export interface ProfileSetup {
  name?: string;
  locale?: string | null;
  proxy?: ProxySetup;
  tor?: boolean;
  status?: "new" | "warming" | "active" | "flagged" | "retired";
}

function deviceRow(config: DeviceConfig): DeviceRow {
  return {
    id: DEVICE_ID,
    deviceClass: "desktop",
    os: "windows",
    chromeVersion: config.chromeVersion,
    validVersionMin: "141.0.0.0", // publish-audit: allow version string
    validVersionMax: "141.9999.0.0",
    source: "generator",
    collectedAt: "2026-11-01T00:00:00.000Z",
    needsVersionBump: false,
    complete: true,
    config,
  };
}

function reachable(country: string | null): ProxyCheckResult {
  return {
    reachable: true,
    exitIp: "203.0.113.7",
    country,
    timezone: null,
    timezoneMismatch: false,
    latencyMs: 40,
    dnsThroughProxy: true,
    webrtcExitOnly: true,
    error: null,
    intel: null,
  };
}

export function builtinList(country: string): WarmupSiteList {
  return {
    id: `builtin:${country}`,
    name: country,
    country,
    builtIn: true,
    language: "en",
    searchEngine: "https://search.example/",
    searchTerms: ["weather"],
    sites: [{ url: `https://news.${country.toLowerCase()}.example/`, theme: "news" }],
    checkedAt: "2026-11-20",
  };
}

export class WarmupWorld {
  readonly profiles: SqliteProfileStore;
  readonly proxyStore: ProxyStore;
  readonly profileOptions: ProfileOptionsStore;
  readonly selfTest: SelfTestStore;
  readonly deviceDb: DeviceDb;
  // The exit country the stubbed static proxy check reads, per profile.
  readonly exitCountries = new Map<string, string | null>();
  readonly leaseCountries = new Map<string, string | null>();
  readonly siteLists = new Map<string, WarmupSiteList>();
  readonly checkCalls: string[] = [];
  readonly activePlans = new Map<string, string>();
  displayGap: string | null = null;

  private constructor(
    readonly dir: string,
    readonly db: Db,
  ) {
    const config = sampleDesktopConfig();
    const row = deviceRow(config);
    this.deviceDb = {
      getConfig: (id) => (id === DEVICE_ID ? config : null),
      getRow: (id) => (id === DEVICE_ID ? row : null),
      listRows: () => [row],
      close: () => undefined,
    };
    this.profiles = new SqliteProfileStore({ db, dataRoot: dir });
    this.proxyStore = new ProxyStore(db, createInMemoryKeychain());
    this.profileOptions = new ProfileOptionsStore(db);
    this.selfTest = new SelfTestStore(db, this.profiles, this.deviceDb);
    for (const country of ["DE", "FR", "US"]) this.siteLists.set(`builtin:${country}`, builtinList(country));
    this.siteLists.set("builtin:global", builtinList("global"));
  }

  static async create(): Promise<WarmupWorld> {
    const dir = await mkdtemp(join(tmpdir(), "antidetect-warmup-"));
    return new WarmupWorld(dir, openDatabase(join(dir, "app.db")));
  }

  async close(): Promise<void> {
    this.db.close();
    await rm(this.dir, { recursive: true, force: true });
  }

  async addProfile(setup: ProfileSetup = {}): Promise<string> {
    const proxy = setup.proxy ?? "static";
    const proxyId =
      proxy === "none"
        ? undefined
        : proxy === "static"
          ? await this.proxyStore.create({ type: "HTTP", host: "203.0.113.9", port: 8080 })
          : await this.proxyStore.create({ source: "provider", config: { provider: "iproyal", country: "DE", policy: readPolicy(undefined) } });
    const profile = await this.profiles.create({ name: setup.name ?? "P", deviceProfileId: DEVICE_ID, proxyId });
    if (setup.status) await this.profiles.update(profile.id, { status: setup.status });
    const locale = setup.locale === undefined ? "de-DE" : setup.locale;
    this.profileOptions.set(profile.id, { ...defaultProfileOptions(), locale, tor: setup.tor ?? false });
    this.exitCountries.set(profile.id, locale === null ? null : locale.slice(3));
    return profile.id;
  }

  failSelfTest(profileId: string): void {
    this.db
      .prepare(
        `INSERT INTO self_test_results (id, profile_id, run_at, site, verdict, trust_score, detail_json)
         VALUES (?, ?, ?, 'local:config-consistency', 'fail', 0, ?)`,
      )
      .run(`selftest-${profileId}`, profileId, new Date().toISOString(), JSON.stringify({ failingSignal: "screen.width" }));
  }

  gateDeps(): GateDeps {
    return {
      profiles: this.profiles,
      profileOptions: this.profileOptions,
      deviceDb: this.deviceDb,
      proxyStore: this.proxyStore,
      proxyLeases: {
        lease: (profileId: string): LeaseDto => {
          if (!this.leaseCountries.has(profileId)) throw notFound(`profile ${profileId} has no stored proxy lease`);
          return {
            source: "provider",
            type: "HTTP",
            host: "198.51.100.4",
            port: 8000,
            country: this.leaseCountries.get(profileId) ?? null,
            exitIp: null,
            acquiredAt: null,
            expiresAt: null,
            renewals: 0,
            lastFault: null,
            gate: null,
            recovering: false,
            recoveringSince: null,
            nextAttemptAt: null,
            pinned: false,
            assignment: "random",
          };
        },
      },
      siteLists: {
        get: (id) => this.siteLists.get(id) ?? null,
        forCountry: (country) => [...this.siteLists.values()].filter((list) => list.country === country),
      },
      checkProfileProxy: async (profileId) => {
        this.checkCalls.push(profileId);
        return reachable(this.exitCountries.get(profileId) ?? null);
      },
      selfTest: this.selfTest,
      hiddenDisplayGap: () => this.displayGap,
      activePlanIdForProfile: (profileId) => this.activePlans.get(profileId) ?? null,
    };
  }
}
