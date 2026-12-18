// The self-test results of the app database (spec section 2.8). runSelfTest here
// runs the local config-coherence check: it validates the profile's bound device
// config shape and records one result. The live detection-site trust score
// (CreepJS, browserleaks) is the L1 run (R13); it launches the profile against a
// real engine and visits real sites, and is not performed here. A run row names
// its site, so the local check is never read as a detection-site score.

import type { Db } from "@antidetect/profiles";
import type { ProfileStore } from "@antidetect/profiles";
import { validateDeviceConfig } from "@antidetect/contracts";
import type { DeviceDb } from "./deviceDb.ts";
import { newSelfTestRunId } from "./ids.ts";
import { notFound } from "./errors.ts";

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

const LOCAL_SITE = "local:config-consistency";

interface ResultRow {
  run_at: string;
  site: string;
  verdict: string;
  trust_score: number | null;
  detail_json: string | null;
}

export class SelfTestStore {
  private readonly db: Db;
  private readonly profiles: ProfileStore;
  private readonly deviceDb: DeviceDb;

  constructor(db: Db, profiles: ProfileStore, deviceDb: DeviceDb) {
    this.db = db;
    this.profiles = profiles;
    this.deviceDb = deviceDb;
  }

  async run(profileId: string): Promise<SelfTestRun> {
    const profile = await this.profiles.get(profileId);
    if (!profile) throw notFound(`no profile ${profileId}`);
    const config = this.deviceDb.getConfig(profile.deviceProfileId);
    if (!config) throw notFound(`profile ${profileId} binds device ${profile.deviceProfileId}, which is not in the device database`);

    const result = validateDeviceConfig({ ...config, noiseSeeds: profile.seeds });
    const trustScore = result.valid ? 100 : 0;
    const site: SelfTestSiteResult = {
      site: LOCAL_SITE,
      verdict: result.valid ? "pass" : "fail",
      trustScore,
      failingSignal: result.valid ? null : result.errors[0] ?? "config invalid",
    };
    const runAt = new Date().toISOString();

    this.db
      .prepare(
        `INSERT INTO self_test_results (id, profile_id, run_at, site, verdict, trust_score, detail_json)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        newSelfTestRunId(),
        profileId,
        runAt,
        site.site,
        site.verdict,
        site.trustScore,
        JSON.stringify({ failingSignal: site.failingSignal }),
      );
    await this.profiles.update(profileId, { lastSelfTestScore: trustScore });

    return { profileId, runAt, combinedScore: trustScore, sites: [site] };
  }

  latest(profileId: string): SelfTestRun | null {
    const last = this.db
      .prepare("SELECT run_at FROM self_test_results WHERE profile_id = ? ORDER BY run_at DESC LIMIT 1")
      .get(profileId) as { run_at: string } | undefined;
    if (!last) return null;
    const rows = this.db
      .prepare(
        "SELECT run_at, site, verdict, trust_score, detail_json FROM self_test_results WHERE profile_id = ? AND run_at = ?",
      )
      .all(profileId, last.run_at) as ResultRow[];
    const sites = rows.map(toSite);
    return { profileId, runAt: last.run_at, combinedScore: combinedScore(sites), sites };
  }
}

function toSite(row: ResultRow): SelfTestSiteResult {
  let failingSignal: string | null = null;
  if (row.detail_json) {
    const detail = JSON.parse(row.detail_json) as { failingSignal?: string | null };
    failingSignal = detail.failingSignal ?? null;
  }
  return { site: row.site, verdict: row.verdict, trustScore: row.trust_score, failingSignal };
}

function combinedScore(sites: SelfTestSiteResult[]): number | null {
  const scored = sites.map((site) => site.trustScore).filter((score): score is number => score !== null);
  if (scored.length === 0) return null;
  return Math.round(scored.reduce((sum, score) => sum + score, 0) / scored.length);
}
