// The map between a profiles table row and a BrowserProfile. One file holds the
// column names and the shape, so the store queries and the type stay in step.

import type { Db } from "./db.ts";
import type { BrowserProfile, ProfileTag } from "./index.ts";

export interface ProfileRow {
  id: string;
  name: string;
  group_id: string | null;
  color: string | null;
  notes: string | null;
  status: string;
  device_profile_id: string;
  proxy_id: string | null;
  user_data_dir: string;
  seed_canvas: string;
  seed_audio: string;
  seed_webgl: string;
  seed_rects: string;
  timezone_override: string | null;
  geo_override_lat: number | null;
  geo_override_lon: number | null;
  created_at: string;
  last_launched_at: string | null;
  last_proxy_check_at: string | null;
  last_self_test_score: number | null;
  ephemeral: number;
  status_id: string | null;
  deleted_at: string | null;
}

// The column list every SELECT reads, in the ProfileRow order.
export const PROFILE_COLUMNS =
  "id, name, group_id, color, notes, status, device_profile_id, proxy_id, user_data_dir, " +
  "seed_canvas, seed_audio, seed_webgl, seed_rects, timezone_override, geo_override_lat, " +
  "geo_override_lon, created_at, last_launched_at, last_proxy_check_at, last_self_test_score, ephemeral, " +
  "status_id, deleted_at";

// status_id is NULL only on a row that an older core wrote after this database
// was migrated; its old status column then holds the same id, and the next
// openDatabase copies it over.
export function rowToProfile(row: ProfileRow, tags: ProfileTag[] = []): BrowserProfile {
  const profile: BrowserProfile = {
    id: row.id,
    name: row.name,
    status: row.status_id ?? row.status,
    tags,
    deviceProfileId: row.device_profile_id,
    userDataDir: row.user_data_dir,
    seeds: {
      canvas: row.seed_canvas,
      audio: row.seed_audio,
      webgl: row.seed_webgl,
      rects: row.seed_rects,
    },
    createdAt: row.created_at,
  };
  if (row.group_id !== null) profile.groupId = row.group_id;
  if (row.color !== null) profile.color = row.color;
  if (row.notes !== null) profile.notes = row.notes;
  if (row.proxy_id !== null) profile.proxyId = row.proxy_id;
  if (row.timezone_override !== null) profile.timezoneOverride = row.timezone_override;
  if (row.geo_override_lat !== null && row.geo_override_lon !== null) {
    profile.geoOverride = { lat: row.geo_override_lat, lon: row.geo_override_lon };
  }
  if (row.last_launched_at !== null) profile.lastLaunchedAt = row.last_launched_at;
  if (row.last_proxy_check_at !== null) profile.lastProxyCheckAt = row.last_proxy_check_at;
  if (row.last_self_test_score !== null) profile.lastSelfTestScore = row.last_self_test_score;
  if (row.ephemeral === 1) profile.ephemeral = true;
  if (row.deleted_at !== null) profile.deletedAt = row.deleted_at;
  return profile;
}

// The old status column keeps its default 'new'; status_id holds the status. A
// status id this install does not have, as from an archive of another install,
// becomes the status at position 0. deleted_at is not written: a new row is live.
const INSERT_SQL = `INSERT INTO profiles (
  id, name, group_id, color, notes, status_id, device_profile_id, proxy_id, user_data_dir,
  seed_canvas, seed_audio, seed_webgl, seed_rects, timezone_override, geo_override_lat,
  geo_override_lon, created_at, last_launched_at, last_proxy_check_at, last_self_test_score, ephemeral
) VALUES (
  @id, @name, @group_id, @color, @notes,
  COALESCE((SELECT id FROM profile_statuses WHERE id = @status_id),
           (SELECT id FROM profile_statuses ORDER BY position LIMIT 1)),
  @device_profile_id, @proxy_id, @user_data_dir,
  @seed_canvas, @seed_audio, @seed_webgl, @seed_rects, @timezone_override, @geo_override_lat,
  @geo_override_lon, @created_at, @last_launched_at, @last_proxy_check_at, @last_self_test_score, @ephemeral
)`;

export type InsertRow = Omit<ProfileRow, "status" | "deleted_at">;

export function profileToRow(profile: BrowserProfile): InsertRow {
  return {
    id: profile.id,
    name: profile.name,
    group_id: profile.groupId ?? null,
    color: profile.color ?? null,
    notes: profile.notes ?? null,
    status_id: profile.status,
    device_profile_id: profile.deviceProfileId,
    proxy_id: profile.proxyId ?? null,
    user_data_dir: profile.userDataDir,
    seed_canvas: profile.seeds.canvas,
    seed_audio: profile.seeds.audio,
    seed_webgl: profile.seeds.webgl,
    seed_rects: profile.seeds.rects,
    timezone_override: profile.timezoneOverride ?? null,
    geo_override_lat: profile.geoOverride?.lat ?? null,
    geo_override_lon: profile.geoOverride?.lon ?? null,
    created_at: profile.createdAt,
    last_launched_at: profile.lastLaunchedAt ?? null,
    last_proxy_check_at: profile.lastProxyCheckAt ?? null,
    last_self_test_score: profile.lastSelfTestScore ?? null,
    ephemeral: profile.ephemeral === true ? 1 : 0,
  };
}

// Synchronous, so a restore can call it inside a better-sqlite3 transaction
// with the archived id, seeds and timestamps.
export function insertProfileRow(db: Db, profile: BrowserProfile): void {
  db.prepare(INSERT_SQL).run(profileToRow(profile));
}
